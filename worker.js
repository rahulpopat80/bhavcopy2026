import ibjaHandler from './api/ibja.js';
import indicesHandler from './api/indices.js';
import yahooHandler from './api/yahoo.js';
import corporateHandler from './api/corporate.js';
import mmiHandler from './api/mmi.js';
import optionChainHandler from './api/option-chain.js';
import liveMarketHandler, { getLiveMarketSnapshot } from './api/live-market.js';
import optionTipsHandler from './api/option-tips.js';
import samcoProxyHandler from './api/samco-proxy.js';
import waProxyHandler from './api/wa-proxy.js';

const API_ROUTES = {
  '/api/ibja': ibjaHandler,
  '/api/indices': indicesHandler,
  '/api/yahoo': yahooHandler,
  '/api/corporate': corporateHandler,
  '/api/mmi': mmiHandler,
  '/api/option-chain': optionChainHandler,
  '/api/live-market': liveMarketHandler,
  '/api/option-tips': optionTipsHandler,
  '/api/samco-proxy': samcoProxyHandler,
  '/api/wa-proxy': waProxyHandler,
};

const JSON_NO_STORE_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  'Pragma': 'no-cache',
  'Expires': '0',
};

/**
 * Adapts a Cloudflare Workers Request into an Express/Vercel-style (req, res)
 * pair and resolves with a standard Response once the handler ends.
 */
async function runNodeStyleHandler(handler, request, url) {
  const headersObj = {};
  for (const [k, v] of request.headers.entries()) {
    headersObj[k.toLowerCase()] = v;
  }

  const query = {};
  for (const [k, v] of url.searchParams.entries()) {
    if (Object.prototype.hasOwnProperty.call(query, k)) {
      query[k] = Array.isArray(query[k]) ? [...query[k], v] : [query[k], v];
    } else {
      query[k] = v;
    }
  }

  let parsedBody = undefined;
  let rawBodyBuffer = null;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    try {
      const ab = await request.arrayBuffer();
      if (ab && ab.byteLength > 0) {
        rawBodyBuffer = Buffer.from(ab);
        const ct = (headersObj['content-type'] || '').toLowerCase();
        if (ct.includes('application/json')) {
          try {
            parsedBody = JSON.parse(rawBodyBuffer.toString('utf8'));
          } catch {
            parsedBody = rawBodyBuffer;
          }
        } else {
          parsedBody = rawBodyBuffer;
        }
      }
    } catch (_) {}
  }

  const req = {
    method: request.method,
    url: url.pathname + url.search,
    path: url.pathname,
    query,
    headers: headersObj,
    body: parsedBody,
    rawBody: rawBodyBuffer,
    socket: { remoteAddress: headersObj['cf-connecting-ip'] || '' },
  };

  return new Promise((resolve) => {
    let statusCode = 200;
    const resHeaders = new Headers();
    const chunks = [];
    let finished = false;

    const finalize = () => {
      if (finished) return;
      finished = true;
      res.headersSent = true;
      let body = null;
      if (request.method !== 'HEAD' && chunks.length > 0) {
        if (chunks.length === 1 && (typeof chunks[0] === 'string' || chunks[0] instanceof Uint8Array)) {
          body = chunks[0];
        } else {
          body = Buffer.concat(chunks.map((c) => (Buffer.isBuffer(c) ? c : Buffer.from(String(c)))));
        }
      }
      resolve(new Response(body, { status: statusCode, headers: resHeaders }));
    };

    const res = {
      headersSent: false,
      status(code) {
        statusCode = Number(code) || 200;
        return res;
      },
      setHeader(name, value) {
        if (Array.isArray(value)) {
          resHeaders.delete(name);
          for (const v of value) resHeaders.append(name, String(v));
        } else if (value !== undefined && value !== null) {
          resHeaders.set(name, String(value));
        }
        return res;
      },
      getHeader(name) {
        return resHeaders.get(name);
      },
      type(ct) {
        resHeaders.set('Content-Type', ct);
        return res;
      },
      write(chunk) {
        if (chunk !== undefined && chunk !== null) chunks.push(chunk);
        return true;
      },
      json(obj) {
        if (!resHeaders.has('Content-Type')) {
          resHeaders.set('Content-Type', 'application/json; charset=utf-8');
        }
        chunks.push(JSON.stringify(obj));
        finalize();
        return res;
      },
      send(data) {
        if (data !== undefined && data !== null) {
          if (typeof data === 'object' && !(data instanceof Uint8Array) && !Buffer.isBuffer(data)) {
            return res.json(data);
          }
          chunks.push(data);
        }
        finalize();
        return res;
      },
      end(data) {
        if (data !== undefined && data !== null) chunks.push(data);
        finalize();
        return res;
      },
    };

    Promise.resolve()
      .then(() => handler(req, res))
      .then(() => {
        if (!finished) finalize();
      })
      .catch((err) => {
        console.error(`[Worker API] ${url.pathname} error:`, err?.message || err);
        if (!finished) {
          statusCode = 500;
          resHeaders.set('Content-Type', 'application/json; charset=utf-8');
          chunks.length = 0;
          chunks.push(JSON.stringify({ error: 'Internal server error' }));
          finalize();
        }
      });
  });
}

function handleMarketStreamWs() {
  const pair = new WebSocketPair();
  const [client, server] = Object.values(pair);
  server.accept();

  let closed = false;
  let inFlight = false;

  const pushTick = async () => {
    if (closed || inFlight) return;
    inFlight = true;
    try {
      const snapshot = await getLiveMarketSnapshot();
      if (!closed) {
        server.send(JSON.stringify({ type: 'market_tick', data: snapshot }));
      }
    } catch (_) {
    } finally {
      inFlight = false;
    }
  };

  const timer = setInterval(pushTick, 500);
  const cleanup = () => {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    try { server.close(); } catch (_) {}
  };

  server.addEventListener('close', cleanup);
  server.addEventListener('error', cleanup);
  pushTick();

  return new Response(null, { status: 101, webSocket: client });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const pathname = url.pathname;

    if (pathname === '/api/health') {
      return new Response(JSON.stringify({ ok: true, ts: Date.now() }), {
        status: 200,
        headers: JSON_NO_STORE_HEADERS,
      });
    }

    if (pathname === '/api/market-stream' && request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      return handleMarketStreamWs();
    }

    const handler = API_ROUTES[pathname];
    if (handler) {
      return runNodeStyleHandler(handler, request, url);
    }

    if (pathname === '/admin') {
      const adminUrl = new URL('/index.html', url.origin);
      return env.ASSETS.fetch(new Request(adminUrl, request));
    }

    return env.ASSETS.fetch(request);
  },
};

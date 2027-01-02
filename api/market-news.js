import { GoogleGenAI } from '@google/genai';

const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes cache to keep ticker crisp and avoid excess API calls
const FORCE_COOLDOWN_MS = 15 * 1000; // 15s cooldown on manual refresh button
const FEED_TIMEOUT_MS = 5500;
const MAX_NEWS_ITEMS = 12;

// Fixed allowlist of trusted domestic (India) & global financial news RSS feeds (no user-supplied URLs)
const FEED_SOURCES = [
  {
    id: 'et-markets',
    scope: 'india',
    source: 'Economic Times',
    url: 'https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms',
    maxItems: 5,
  },
  {
    id: 'livemint-markets',
    scope: 'india',
    source: 'Mint',
    url: 'https://www.livemint.com/rss/markets',
    maxItems: 4,
  },
  {
    id: 'mc-marketreports',
    scope: 'india',
    source: 'Moneycontrol',
    url: 'https://www.moneycontrol.com/rss/marketreports.xml',
    maxItems: 4,
  },
  {
    id: 'gnews-global-macro',
    scope: 'global',
    source: 'Global Markets',
    url: 'https://news.google.com/rss/search?q=(%22US+Fed%22+OR+%22Federal+Reserve%22+OR+%22crude+oil%22+OR+gold+OR+silver+OR+Nasdaq+OR+%22S%26P+500%22+OR+geopolitics)+stock+market+when:2d&hl=en-IN&gl=IN&ceid=IN:en',
    maxItems: 5,
  },
  {
    id: 'gnews-india-macro',
    scope: 'india',
    source: 'India Macro',
    url: 'https://news.google.com/rss/search?q=(RBI+OR+SEBI+OR+NIFTY+OR+SENSEX+OR+%22earnings%22+India)+stock+market+when:2d&hl=en-IN&gl=IN&ceid=IN:en',
    maxItems: 4,
  },
];

let aiClient = null;
let cachedPayload = null;
let cachedAt = 0;
let lastForcedAt = 0;
let inFlightPromise = null;

function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !String(apiKey).trim()) {
    return null;
  }
  if (!aiClient) {
    aiClient = new GoogleGenAI({
      apiKey: String(apiKey).trim(),
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return aiClient;
}

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number(num);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    })
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeHttpUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

function extractTag(block, tagName) {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const m = block.match(re);
  return m ? decodeXmlEntities(m[1]) : '';
}

function parseRssFeed(xmlText, feedMeta) {
  if (!xmlText || typeof xmlText !== 'string') return [];
  const items = [];
  const itemMatches = xmlText.match(/<item\b[\s\S]*?<\/item>/gi) || [];
  for (const rawBlock of itemMatches) {
    if (items.length >= feedMeta.maxItems) break;
    let title = extractTag(rawBlock, 'title');
    if (!title || title.length < 18) continue;

    // Google News titles often end with " - Source Name"
    let source = feedMeta.source;
    const srcTag = extractTag(rawBlock, 'source');
    if (srcTag && srcTag.length <= 40) {
      source = srcTag;
    } else if (feedMeta.id.startsWith('gnews-') && title.includes(' - ')) {
      const parts = title.split(' - ');
      const tail = parts[parts.length - 1].trim();
      if (tail.length > 2 && tail.length <= 32) {
        source = tail;
        title = parts.slice(0, -1).join(' - ').trim();
      }
    }

    const link = sanitizeHttpUrl(extractTag(rawBlock, 'link'));
    const pubDateRaw = extractTag(rawBlock, 'pubDate');
    const pubTs = pubDateRaw ? Date.parse(pubDateRaw) : Date.now();
    const publishedAt = Number.isFinite(pubTs) ? new Date(pubTs).toISOString() : new Date().toISOString();

    items.push({
      title: title.slice(0, 220),
      source: String(source || feedMeta.source).slice(0, 40),
      scope: feedMeta.scope,
      url: link,
      publishedAt,
    });
  }
  return items;
}

async function fetchSingleFeed(feedMeta) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FEED_TIMEOUT_MS);
  try {
    const res = await fetch(feedMeta.url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; RahulFinanceTerminal/1.0)',
        Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
      },
    });
    if (!res.ok) return [];
    const text = await res.text();
    return parseRssFeed(text, feedMeta);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

function normalizeTitleKey(title) {
  return String(title || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .slice(0, 56);
}

async function fetchRawMarketNews() {
  const results = await Promise.all(FEED_SOURCES.map((f) => fetchSingleFeed(f)));
  const flatIndia = [];
  const flatGlobal = [];
  const seen = new Set();

  for (const list of results) {
    for (const item of list) {
      const key = normalizeTitleKey(item.title);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      if (item.scope === 'global') flatGlobal.push(item);
      else flatIndia.push(item);
    }
  }

  flatIndia.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  flatGlobal.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));

  // Balance domestic (up to 7) & global (up to 5) market-moving headlines
  const picked = [
    ...flatIndia.slice(0, 7),
    ...flatGlobal.slice(0, 5),
  ];

  if (picked.length < MAX_NEWS_ITEMS) {
    for (const extra of [...flatIndia.slice(7), ...flatGlobal.slice(5)]) {
      if (picked.length >= MAX_NEWS_ITEMS) break;
      picked.push(extra);
    }
  }
  return picked.slice(0, MAX_NEWS_ITEMS);
}

function normalizeImpactedStocks(rawList) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  const seen = new Set();
  for (const entry of rawList) {
    if (!entry || typeof entry !== 'object') continue;
    const rawSym = String(entry.symbol || '').toUpperCase().replace(/[^A-Z0-9&_-]/g, '').slice(0, 18);
    if (!rawSym || seen.has(rawSym)) continue;
    seen.add(rawSym);
    const dir = String(entry.direction || '').toLowerCase() === 'down' ? 'down' : 'up';
    out.push({ symbol: rawSym, direction: dir });
    if (out.length >= 4) break;
  }
  return out;
}

function sanitizeAnalyzedItems(parsedArray, sourceItems) {
  if (!Array.isArray(parsedArray)) return [];
  const out = [];
  for (const row of parsedArray) {
    if (!row || typeof row !== 'object') continue;
    const idx = Number.isInteger(row.index) ? row.index : -1;
    const ref = idx >= 0 && idx < sourceItems.length ? sourceItems[idx] : null;
    const headlineGu = String(row.headlineGu || '').trim().slice(0, 220);
    if (!headlineGu) continue;

    const rawSent = String(row.sentiment || 'neutral').toLowerCase().trim();
    const sentiment = rawSent === 'bullish' || rawSent === 'bearish' ? rawSent : 'neutral';
    const rawScope = String(row.scope || (ref ? ref.scope : 'india')).toLowerCase().trim();
    const scope = rawScope === 'global' ? 'global' : 'india';
    const impactedStocks = normalizeImpactedStocks(row.impactedStocks);

    const safeUrl = sanitizeHttpUrl(ref?.url || row.url || '');
    out.push({
      id: `news-${out.length + 1}-${Date.now()}`,
      headlineGu,
      sentiment,
      scope,
      source: String(ref?.source || row.source || (scope === 'global' ? 'Global Markets' : 'Market News')).slice(0, 40),
      url: safeUrl,
      publishedAt: ref?.publishedAt || new Date().toISOString(),
      impactedStocks,
    });
    if (out.length >= MAX_NEWS_ITEMS) break;
  }
  return out;
}

const NEWS_RESPONSE_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      index: {
        type: 'integer',
        description: 'Zero-based index matching the provided headline list.',
      },
      headlineGu: {
        type: 'string',
        description: 'Short, crisp, natural Gujarati news headline (no leading arrows, no "સારા સમાચાર:" prefix, keep numbers/tickers in standard digits/English symbols).',
      },
      sentiment: {
        type: 'string',
        description: 'Strictly one of: bullish, bearish, or neutral for the Indian stock market.',
      },
      scope: {
        type: 'string',
        description: 'Strictly one of: india or global.',
      },
      impactedStocks: {
        type: 'array',
        description: 'Top 2 to 4 directly impacted Indian NSE stocks or indices (e.g., NIFTY, BANKNIFTY, HDFCBANK, ICICIBANK, SBIN, RELIANCE, TCS, INFY, BPCL, IOC, INDIGO, ONGC, GOLDM, SILVERM).',
        items: {
          type: 'object',
          properties: {
            symbol: {
              type: 'string',
              description: 'Uppercase NSE stock or index symbol (e.g., HDFCBANK, RELIANCE, NIFTY).',
            },
            direction: {
              type: 'string',
              description: 'Expected short-term price direction: strictly up or down.',
            },
          },
          required: ['symbol', 'direction'],
        },
      },
    },
    required: ['index', 'headlineGu', 'sentiment', 'scope', 'impactedStocks'],
  },
};

function parseJsonSafe(rawText) {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!cleaned) return null;
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('[');
    const end = cleaned.lastIndexOf(']');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

async function analyzeHeadlinesWithGemini(ai, rawItems) {
  const numbered = rawItems.map((it, idx) => (
    `${idx}. [${it.scope.toUpperCase()} | ${it.source}] ${it.title}`
  )).join('\n');

  const systemInstruction = [
    'You are an institutional Indian stock market analyst.',
    'Analyze each provided financial news headline for its impact on the Indian stock market (NSE/BSE/MCX).',
    'Rules:',
    '1. Translate each headline into crisp, natural, easy-to-read Gujarati (ગુજરાતી). Keep standard digits (0-9) and company/index abbreviations (RBI, SEBI, Fed, NIFTY, GDP, CPI) readable.',
    '2. Do NOT add emoji, arrow symbols, or prefixes like "સારા સમાચાર:" inside headlineGu — the UI adds those automatically.',
    '3. Classify sentiment strictly as "bullish" (positive for Indian market), "bearish" (negative for Indian market), or "neutral".',
    '4. For each item, list 2 to 4 directly impacted Indian NSE stocks or indices (e.g., NIFTY, BANKNIFTY, HDFCBANK, ICICIBANK, SBIN, RELIANCE, TCS, INFY, BPCL, IOC, INDIGO, ONGC, TATAMOTORS, SUNPHARMA, GOLDM, SILVERM) with expected short-term direction "up" or "down".',
    '5. Preserve the exact zero-based index for every item.',
  ].join('\n');

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction: systemInstruction,
    input: `Analyze these latest market-moving headlines:\n\n${numbered}`,
    generation_config: { thinking_level: 'low' },
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: NEWS_RESPONSE_SCHEMA,
    },
    store: false,
  });

  const jsonText = interaction.output_text?.trim() || '[]';
  const parsed = parseJsonSafe(jsonText);
  if (!parsed) {
    throw new Error('Could not parse structured JSON from Gemini sentiment engine.');
  }
  return sanitizeAnalyzedItems(parsed, rawItems);
}

async function fetchAndAnalyzeWithSearchGrounding(ai) {
  const systemInstruction = [
    'You are an institutional Indian stock market news analyst.',
    'Use Google Search to gather 8 to 10 real, latest market-moving headlines covering BOTH domestic Indian market news (NSE, BSE, RBI, SEBI, Indian Economy, Corporate Earnings) and global cues (US Fed, Global Indices, Crude Oil, Gold/Silver, Geopolitics).',
    'Return ONLY a valid JSON array (no markdown commentary) where each object has:',
    '{ "index": number, "headlineGu": string (natural concise Gujarati, no arrow prefixes), "sentiment": "bullish" | "bearish" | "neutral", "scope": "india" | "global", "source": string, "impactedStocks": [{ "symbol": "NSE_SYMBOL", "direction": "up" | "down" }] }.',
    'Each item must include 2 to 4 realistic impacted Indian NSE stocks or indices.',
  ].join('\n');

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction: systemInstruction,
    input: 'Find the latest real-time Indian stock market (NSE, BSE, RBI, SEBI, earnings) and global macro (US Fed, Nasdaq, crude oil, gold, silver, geopolitics) news affecting Indian equities today, translate each into Gujarati, classify sentiment, and map impacted NSE stocks.',
    tools: [{ type: 'google_search' }],
    generation_config: { thinking_level: 'low' },
    store: false,
  });

  const citations = [];
  for (const step of interaction.steps ?? []) {
    if (step.type === 'model_output') {
      for (const block of step.content ?? []) {
        if (block.type === 'text') {
          for (const ann of block.annotations ?? []) {
            if (ann.type === 'url_citation' && ann.url) {
              const safe = sanitizeHttpUrl(ann.url);
              if (safe) citations.push({ url: safe, title: String(ann.title || '').slice(0, 60) });
            }
          }
        }
      }
    }
  }

  const parsed = parseJsonSafe(interaction.output_text?.trim() || '[]');
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error('Search-grounded market news query returned no structured items.');
  }

  const syntheticRefs = parsed.map((it, idx) => ({
    scope: it.scope === 'global' ? 'global' : 'india',
    source: String(it.source || citations[idx]?.title || 'Market News').slice(0, 40),
    url: citations[idx]?.url || '',
    publishedAt: new Date().toISOString(),
  }));

  return sanitizeAnalyzedItems(
    parsed.map((it, idx) => ({ ...it, index: idx })),
    syntheticRefs
  );
}

async function buildFreshNewsPayload() {
  const ai = getGeminiClient();
  if (!ai) {
    const err = new Error('GEMINI_API_KEY is not configured on the server.');
    err.statusCode = 503;
    err.code = 'MISSING_GEMINI_KEY';
    throw err;
  }

  const rawItems = await fetchRawMarketNews();
  let items = [];
  let mode = 'rss+gemini';

  if (rawItems.length >= 4) {
    items = await analyzeHeadlinesWithGemini(ai, rawItems);
  } else {
    mode = 'search_grounding+gemini';
    items = await fetchAndAnalyzeWithSearchGrounding(ai);
  }

  if (!items.length) {
    const err = new Error('No market-moving news items could be prepared.');
    err.statusCode = 502;
    err.code = 'EMPTY_NEWS';
    throw err;
  }

  // Always order breaking / most-recent news first
  items.sort((a, b) => {
    const ta = Date.parse(a.publishedAt || '') || 0;
    const tb = Date.parse(b.publishedAt || '') || 0;
    return tb - ta;
  });

  const now = new Date();
  const istTime = now.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).toUpperCase();

  return {
    ok: true,
    mode,
    count: items.length,
    updatedAt: now.toISOString(),
    updatedAtIst: istTime,
    items,
  };
}

export default async function marketNewsHandler(req, res) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

  if (req.method !== 'GET') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const force = req.query?.force === '1' || req.query?.force === 'true';
  const now = Date.now();

  if (!force && cachedPayload && now - cachedAt < CACHE_TTL_MS) {
    return res.status(200).json({ ...cachedPayload, cached: true });
  }

  if (force && cachedPayload && now - lastForcedAt < FORCE_COOLDOWN_MS) {
    const waitSec = Math.ceil((FORCE_COOLDOWN_MS - (now - lastForcedAt)) / 1000);
    return res.status(200).json({ ...cachedPayload, cached: true, cooldownSec: waitSec });
  }

  try {
    if (!inFlightPromise) {
      if (force) lastForcedAt = now;
      inFlightPromise = buildFreshNewsPayload()
        .then((payload) => {
          cachedPayload = payload;
          cachedAt = Date.now();
          return payload;
        })
        .finally(() => {
          inFlightPromise = null;
        });
    }
    const result = await inFlightPromise;
    return res.status(200).json({ ...result, cached: false });
  } catch (err) {
    const status = Number(err?.statusCode || err?.status) || 502;
    const rawMsg = String(err?.message || 'Failed to fetch live market news');
    let userMsg = rawMsg;
    if (status === 403 || status === 400 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(rawMsg)) {
      userMsg = 'AI કી ચકાસો (Settings > Secrets).';
    } else if (status === 429 || /RESOURCE_EXHAUSTED/i.test(rawMsg)) {
      userMsg = 'AI ક્વોટા પૂર્ણ થયો છે — થોડી વાર પછી રિફ્રેશ કરો.';
    } else if (err?.code === 'MISSING_GEMINI_KEY') {
      userMsg = 'સર્વર પર GEMINI_API_KEY ઉપલબ્ધ નથી.';
    }
    console.error('[/api/market-news]', status, rawMsg);

    // If we have a previously cached real response, surface it with a non-fatal warning
    if (cachedPayload && status !== 503) {
      return res.status(200).json({
        ...cachedPayload,
        cached: true,
        stale: true,
        warning: userMsg,
      });
    }
    return res.status(status).json({
      ok: false,
      code: err?.code || 'NEWS_FETCH_ERROR',
      error: userMsg,
    });
  }
}

// Shared high-performance HTTP proxy utilities:
// - Fast gzip response compression (respecting Accept-Encoding)
// - Bounded in-memory LRU cache for immutable public CDN assets (pre-gzipped + raw + ETag)
// - Isolated per-portal cookie serialization/parsing so upstream cookies never collide with host auth cookies

import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { promisify } from 'node:util';

const gzipAsync = promisify(zlib.gzip);

const MAX_CACHE_BYTES = 120 * 1024 * 1024; // 120 MB total RAM cap
const MAX_ENTRY_BYTES = 12 * 1024 * 1024;  // Max 12 MB single asset
const CACHE_TTL_MS = 30 * 60 * 1000;       // 30 minutes

class BoundedAssetCache {
    constructor() {
        this.map = new Map();
        this.totalBytes = 0;
    }

    get(key) {
        const entry = this.map.get(key);
        if (!entry) return null;
        if (Date.now() > entry.expiresAt) {
            this.delete(key);
            return null;
        }
        // Refresh LRU position
        this.map.delete(key);
        this.map.set(key, entry);
        return entry;
    }

    set(key, rawBuf, gzBuf, contentType, status) {
        const size = rawBuf.length + (gzBuf ? gzBuf.length : 0);
        if (size > MAX_ENTRY_BYTES * 2) return;
        if (this.map.has(key)) this.delete(key);

        while (this.totalBytes + size > MAX_CACHE_BYTES && this.map.size > 0) {
            const oldestKey = this.map.keys().next().value;
            this.delete(oldestKey);
        }
        if (this.totalBytes + size > MAX_CACHE_BYTES) return;

        const etag = `"rf-${crypto.createHash('sha1').update(rawBuf).digest('base64url').slice(0, 16)}"`;
        const entry = {
            raw: rawBuf,
            gzip: gzBuf,
            preEncoded: null,
            encoding: null,
            contentType,
            status,
            etag,
            size,
            expiresAt: Date.now() + CACHE_TTL_MS
        };
        this.map.set(key, entry);
        this.totalBytes += size;
        return entry;
    }

    setPreEncoded(key, encodedBuf, encoding, contentType, status, upstreamEtag = '') {
        const size = encodedBuf.length;
        if (size > MAX_ENTRY_BYTES) return null;
        if (this.map.has(key)) this.delete(key);

        while (this.totalBytes + size > MAX_CACHE_BYTES && this.map.size > 0) {
            const oldestKey = this.map.keys().next().value;
            this.delete(oldestKey);
        }
        if (this.totalBytes + size > MAX_CACHE_BYTES) return null;

        const cleanEtag = upstreamEtag
            ? String(upstreamEtag).replace(/^W\//i, '')
            : `"rf-${crypto.createHash('sha1').update(encodedBuf).digest('base64url').slice(0, 16)}"`;
        const entry = {
            raw: null,
            gzip: null,
            preEncoded: encodedBuf,
            encoding: String(encoding || '').toLowerCase().trim(),
            contentType,
            status,
            etag: cleanEtag,
            size,
            expiresAt: Date.now() + CACHE_TTL_MS
        };
        this.map.set(key, entry);
        this.totalBytes += size;
        return entry;
    }

    delete(key) {
        const entry = this.map.get(key);
        if (!entry) return;
        this.totalBytes = Math.max(0, this.totalBytes - entry.size);
        this.map.delete(key);
    }
}

export const sharedAssetCache = new BoundedAssetCache();

export function isCompressibleContentType(lowerCt) {
    return (
        lowerCt.includes('text/') ||
        lowerCt.includes('javascript') ||
        lowerCt.includes('ecmascript') ||
        lowerCt.includes('json') ||
        lowerCt.includes('xml') ||
        lowerCt.includes('svg') ||
        lowerCt.includes('wasm')
    );
}

export function acceptsGzip(req) {
    const ae = String(req?.headers?.['accept-encoding'] || '').toLowerCase();
    return ae.includes('gzip');
}

export async function sendOptimizedBuffer(req, res, buf, contentType, options = {}) {
    const lowerCt = String(contentType || '').toLowerCase();
    const minBytes = options.preGzipped ? 1024 : 2048;
    const canGzip = acceptsGzip(req) && buf.length >= minBytes && isCompressibleContentType(lowerCt);

    if (options.etag) {
        res.setHeader('ETag', options.etag);
        const inm = req?.headers?.['if-none-match'];
        if (inm && inm === options.etag) {
            res.status(304);
            return res.end();
        }
    }

    res.setHeader('Vary', 'Accept-Encoding');

    if (canGzip) {
        const gz = options.preGzipped || await gzipAsync(buf, { level: 1 });
        res.setHeader('Content-Encoding', 'gzip');
        res.removeHeader('Content-Length');
        return res.send(gz);
    }

    return res.send(buf);
}

export async function maybeCompressBuffer(buf, contentType) {
    const lowerCt = String(contentType || '').toLowerCase();
    if (buf.length >= 1024 && isCompressibleContentType(lowerCt)) {
        return gzipAsync(buf, { level: 1 });
    }
    return null;
}

export function clientAcceptsEncoding(req, encoding) {
    const enc = String(encoding || '').toLowerCase().trim();
    if (!enc) return true;
    const ae = String(req?.headers?.['accept-encoding'] || '').toLowerCase();
    return ae.includes(enc);
}

export function sendPreEncodedBuffer(req, res, encodedBuf, encoding, contentType, etag = '') {
    if (etag) {
        res.setHeader('ETag', etag);
        const inm = req?.headers?.['if-none-match'];
        if (inm && (inm === etag || inm === `W/${etag}`)) {
            res.status(304);
            return res.end();
        }
    }
    res.setHeader('Vary', 'Accept-Encoding');
    if (encoding && encoding !== 'identity') {
        res.setHeader('Content-Encoding', encoding);
    }
    res.setHeader('Content-Length', String(encodedBuf.length));
    return res.send(encodedBuf);
}

const VALID_COOKIE_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

export function extractPrefixedCookies(cookieHeader, prefix, extraHeader = '') {
    const pairs = new Map();

    if (typeof cookieHeader === 'string' && cookieHeader.trim()) {
        for (const part of cookieHeader.split(';')) {
            const trimmed = part.trim();
            if (!trimmed) continue;
            const eq = trimmed.indexOf('=');
            if (eq <= 0) continue;
            const name = trimmed.slice(0, eq).trim();
            const val = trimmed.slice(eq + 1).trim();
            if (!name.startsWith(prefix)) continue;
            const origName = name.slice(prefix.length);
            if (!VALID_COOKIE_NAME_RE.test(origName)) continue;
            if (/[\r\n\x00-\x1f\x7f]/.test(val)) continue;
            pairs.set(origName, val);
        }
    }

    if (typeof extraHeader === 'string' && extraHeader.trim()) {
        for (const part of extraHeader.split(';')) {
            const trimmed = part.trim();
            if (!trimmed) continue;
            const eq = trimmed.indexOf('=');
            if (eq <= 0) continue;
            const name = trimmed.slice(0, eq).trim();
            const val = trimmed.slice(eq + 1).trim();
            if (!VALID_COOKIE_NAME_RE.test(name)) continue;
            if (/[\r\n\x00-\x1f\x7f]/.test(val)) continue;
            if (!pairs.has(name)) {
                pairs.set(name, val);
            }
        }
    }

    if (pairs.size === 0) return '';
    return Array.from(pairs.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
}

export function rewritePrefixedSetCookies(setCookieList, prefix, isHttps, scopePath = '/api/') {
    const out = [];
    for (const raw of setCookieList || []) {
        const str = String(raw || '').trim();
        if (!str || /[\r\n\x00-\x1f\x7f]/.test(str)) continue;
        const segments = str.split(';');
        const nv = segments[0] || '';
        const eq = nv.indexOf('=');
        if (eq <= 0) continue;
        const origName = nv.slice(0, eq).trim();
        const val = nv.slice(eq + 1).trim();
        if (!VALID_COOKIE_NAME_RE.test(origName)) continue;

        const keptAttrs = [];
        for (let i = 1; i < segments.length; i++) {
            const attr = segments[i].trim();
            if (!attr) continue;
            const lattr = attr.toLowerCase();
            if (
                lattr.startsWith('domain=') ||
                lattr.startsWith('path=') ||
                lattr.startsWith('samesite=') ||
                lattr === 'secure' ||
                lattr === 'partitioned'
            ) {
                continue;
            }
            keptAttrs.push(attr);
        }
        keptAttrs.push(`Path=${scopePath}`);
        if (isHttps) {
            keptAttrs.push('Secure');
            keptAttrs.push('SameSite=None');
            keptAttrs.push('Partitioned');
        } else {
            keptAttrs.push('SameSite=Lax');
        }
        out.push(`${prefix}${origName}=${val}; ${keptAttrs.join('; ')}`);
    }
    return out;
}

export function buildVirtualCookieJarSnippet(storageKey) {
    return `
  var __ckJarKey=${JSON.stringify(storageKey)};
  var __ckMem={};
  var __ckHeaderCache='';
  var __ckDirty=true;
  var __ckNextExp=0;
  try{
    var __rawJar=localStorage.getItem(__ckJarKey);
    if(__rawJar){
      var __parsed=JSON.parse(__rawJar);
      if(__parsed&&typeof __parsed==='object')__ckMem=__parsed;
    }
  }catch(e){}
  function __rebuildCookieCache(){
    var now=Date.now(),changed=false,nextExp=0,arr=[];
    for(var k in __ckMem){
      if(Object.prototype.hasOwnProperty.call(__ckMem,k)){
        var rec=__ckMem[k];
        if(!rec||typeof rec.v!=='string'||(rec.exp&&now>rec.exp)){
          delete __ckMem[k];
          changed=true;
        }else{
          if(rec.exp&&(!nextExp||rec.exp<nextExp))nextExp=rec.exp;
          arr.push(k+'='+rec.v);
        }
      }
    }
    if(changed){try{localStorage.setItem(__ckJarKey,JSON.stringify(__ckMem));}catch(e){}}
    __ckHeaderCache=arr.join('; ');
    __ckNextExp=nextExp;
    __ckDirty=false;
    return __ckHeaderCache;
  }
  function __readVirtualCookies(){
    if(!__ckDirty&&(!__ckNextExp||Date.now()<=__ckNextExp))return __ckHeaderCache;
    return __rebuildCookieCache();
  }
  function __writeVirtualCookie(raw){
    try{
      var parts=String(raw||'').split(';');
      var nv=(parts[0]||'').trim();
      var eq=nv.indexOf('=');
      if(eq<=0)return;
      var name=nv.slice(0,eq).trim();
      var val=nv.slice(eq+1).trim();
      if(!name||/[\\r\\n\\x00-\\x1f\\x7f]/.test(name)||/[\\r\\n\\x00-\\x1f\\x7f]/.test(val))return;
      var exp=0;
      for(var i=1;i<parts.length;i++){
        var a=parts[i].trim(),la=a.toLowerCase();
        if(la.indexOf('max-age=')===0){
          var sec=Number(a.slice(8).trim());
          if(!isNaN(sec))exp=sec<=0?1:Date.now()+sec*1000;
        }else if(la.indexOf('expires=')===0){
          var ts=Date.parse(a.slice(8).trim());
          if(!isNaN(ts))exp=ts;
        }
      }
      var prev=__ckMem[name];
      if(exp&&exp<=Date.now()){
        if(!prev)return;
        delete __ckMem[name];
      }else{
        if(prev&&prev.v===val&&prev.exp===exp)return;
        __ckMem[name]={v:val,exp:exp};
      }
      __ckDirty=true;
      try{localStorage.setItem(__ckJarKey,JSON.stringify(__ckMem));}catch(e){}
    }catch(e){}
  }
  try{
    Object.defineProperty(document,'cookie',{
      configurable:true,
      get:function(){return __readVirtualCookies();},
      set:function(v){__writeVirtualCookie(v);}
    });
  }catch(e){}`;
}

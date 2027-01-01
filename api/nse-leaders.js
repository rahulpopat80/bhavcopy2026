// =========================================================================
// /api/nse-leaders.js
// Fetches official NSE EQ-series Bhavcopy data (last 30+ trading days)
// + live prices from Yahoo Finance to compute:
//   - 1-Day, 2-Day, 3-Day, 5-Day, 30-Day Top Gainers across ALL NSE EQ stocks
//   - Common Leaders appearing across multiple timeframes (5/5, 4/5, 3/5, 2/5)
// Caches compact parsed day maps in server memory & /tmp (0 bytes in Firebase/browser).
// =========================================================================
import fs from 'fs';
import path from 'path';
import os from 'os';
import { extractFirstCsvFromZip, extractAllCsvsFromZip, getIstTodayIso } from './bhavcopy.js';

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const MONTHS_SHORT = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const DISK_CACHE_DIR = path.join(os.tmpdir(), 'rf-nse-leaders-cache-v1');
const MAX_ZIP_BYTES = 10 * 1024 * 1024;
const TARGET_TRADING_DAYS = 31;
const MAX_CALENDAR_LOOKBACK = 62;
const TOP_PER_LIST = 100;
const LIVE_PRICE_CACHE_TTL_MS = 15 * 1000;
const LEADERS_CACHE_TTL_MS = 2 * 60 * 1000;
const HOLIDAY_RETRY_MS = 30 * 60 * 1000;

const dayCache = new Map();       // isoDate -> { isoDate, displayDate, source, count, rows: Map<sym, [close, prevClose, vol, name]> }
const missCache = new Map();      // isoDate -> failedAtMs
const livePriceCache = new Map(); // sym -> { price, prevClose, ts, marketTimeMs, isLive }
let lastLeadersPayload = null;
let lastLeadersBuildMs = 0;
let inFlightBuild = null;
let nseBlockedUntilMs = 0;

function ensureDiskCacheDir() {
    try {
        if (!fs.existsSync(DISK_CACHE_DIR)) fs.mkdirSync(DISK_CACHE_DIR, { recursive: true });
    } catch (_) {}
}

function isoToDisplay(iso) {
    const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? `${m[3]}-${m[2]}-${m[1]}` : String(iso || '');
}

function parseCsvLine(line) {
    const out = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
            if (inQuotes && line[i + 1] === '"') {
                cur += '"';
                i++;
            } else {
                inQuotes = !inQuotes;
            }
        } else if (ch === ',' && !inQuotes) {
            out.push(cur);
            cur = '';
        } else {
            cur += ch;
        }
    }
    out.push(cur);
    return out;
}

export function parseBhavcopyEqRows(csvText, fallbackIso = '') {
    const lines = String(csvText || '').split(/\r?\n/);
    if (lines.length < 5) return null;
    const header = parseCsvLine(lines[0]).map(h => h.replace(/^\uFEFF/, '').trim().toUpperCase());

    const idxSym = header.findIndex(h => h === 'TCKRSYMB' || h === 'SYMBOL');
    const idxSrs = header.findIndex(h => h === 'SCTYSRS' || h === 'SERIES');
    const idxClose = header.findIndex(h => h === 'CLSPRIC' || h === 'CLOSE' || h === 'CLSGPRIC');
    const idxPrev = header.findIndex(h => h === 'PRVSCLSGPRIC' || h === 'PREVCLOSE' || h === 'PRVS_CLS_PRIC');
    const idxVol = header.findIndex(h => h === 'TTLTRADGVOL' || h === 'TOTTRDQTY' || h === 'VOLUME');
    const idxName = header.findIndex(h => h === 'FININSTRMNM' || h === 'SYMBOL');
    const idxDate = header.findIndex(h => h === 'TRADDT' || h === 'TIMESTAMP' || h === 'BIZDT');

    if (idxSym === -1 || idxClose === -1) return null;

    let isoDate = fallbackIso;
    const rows = {};
    let count = 0;

    for (let i = 1; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        // Fast pre-filter before full CSV parse for speed on ~3800-row files
        if (idxSrs !== -1 && !line.includes(',EQ,') && !line.includes(',"EQ",')) continue;

        const cols = parseCsvLine(line);
        const srs = idxSrs !== -1 ? String(cols[idxSrs] || '').trim().toUpperCase() : 'EQ';
        if (srs !== 'EQ') continue;

        const sym = String(cols[idxSym] || '').trim().toUpperCase();
        if (!sym || sym.length > 24 || /[^A-Z0-9&_-]/.test(sym)) continue;

        const close = Number(cols[idxClose]);
        if (!Number.isFinite(close) || close <= 0) continue;

        const prevRaw = idxPrev !== -1 ? Number(cols[idxPrev]) : 0;
        const prevClose = (Number.isFinite(prevRaw) && prevRaw > 0) ? prevRaw : 0;
        const volRaw = idxVol !== -1 ? Number(cols[idxVol]) : 0;
        const vol = (Number.isFinite(volRaw) && volRaw > 0) ? Math.round(volRaw) : 0;
        const name = (idxName !== -1 ? String(cols[idxName] || '').trim() : sym) || sym;

        if (!isoDate && idxDate !== -1 && cols[idxDate]) {
            const rawDt = String(cols[idxDate]).trim().slice(0, 10);
            if (/^\d{4}-\d{2}-\d{2}$/.test(rawDt)) isoDate = rawDt;
        }

        rows[sym] = [
            Math.round(close * 100) / 100,
            Math.round(prevClose * 100) / 100,
            vol,
            name.slice(0, 48)
        ];
        count++;
    }

    if (count < 200) return null;
    return {
        isoDate,
        displayDate: isoToDisplay(isoDate),
        count,
        rows
    };
}

function readDayFromDisk(isoDate) {
    try {
        const fp = path.join(DISK_CACHE_DIR, `${isoDate}.json`);
        if (!fs.existsSync(fp)) return null;
        const parsed = JSON.parse(fs.readFileSync(fp, 'utf8'));
        if (parsed && parsed.isoDate === isoDate && parsed.count >= 200 && parsed.rows) {
            return parsed;
        }
    } catch (_) {}
    return null;
}

function writeDayToDisk(dayObj) {
    try {
        ensureDiskCacheDir();
        const fp = path.join(DISK_CACHE_DIR, `${dayObj.isoDate}.json`);
        fs.writeFileSync(fp, JSON.stringify(dayObj), 'utf8');
    } catch (_) {}
}

async function fetchNseUdiffDay(isoDate) {
    const [yyyy, mm, dd] = isoDate.split('-');
    const url = `https://nsearchives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_${yyyy}${mm}${dd}_F_0000.csv.zip`;
    const res = await fetch(url, {
        method: 'GET',
        headers: {
            'User-Agent': BROWSER_UA,
            'Accept': 'application/zip,application/octet-stream,*/*',
            'Referer': 'https://www.nseindia.com/all-reports'
        },
        signal: AbortSignal.timeout(7000)
    });
    if (!res.ok) {
        if (res.status === 403) nseBlockedUntilMs = Date.now() + 15 * 60 * 1000;
        throw new Error(`HTTP ${res.status}`);
    }
    const ab = await res.arrayBuffer();
    const buf = Buffer.from(ab);
    if (buf.length > MAX_ZIP_BYTES) throw new Error('ZIP too large');
    const { csvText } = extractFirstCsvFromZip(buf);
    const parsed = parseBhavcopyEqRows(csvText, isoDate);
    if (!parsed) throw new Error('Empty EQ rows');
    return { ...parsed, source: 'NSE UDiFF' };
}

async function fetchNseLegacyDay(isoDate) {
    const [yyyy, mm, dd] = isoDate.split('-');
    const mon = MONTHS_SHORT[Number(mm) - 1] || 'JAN';
    const url = `https://nsearchives.nseindia.com/content/historical/EQUITIES/${yyyy}/${mon}/cm${dd}${mon}${yyyy}bhav.csv.zip`;
    const res = await fetch(url, {
        method: 'GET',
        headers: {
            'User-Agent': BROWSER_UA,
            'Accept': 'application/zip,application/octet-stream,*/*',
            'Referer': 'https://www.nseindia.com/all-reports'
        },
        signal: AbortSignal.timeout(7000)
    });
    if (!res.ok) {
        if (res.status === 403) nseBlockedUntilMs = Date.now() + 15 * 60 * 1000;
        throw new Error(`HTTP ${res.status}`);
    }
    const ab = await res.arrayBuffer();
    const buf = Buffer.from(ab);
    if (buf.length > MAX_ZIP_BYTES) throw new Error('ZIP too large');
    const { csvText } = extractFirstCsvFromZip(buf);
    const parsed = parseBhavcopyEqRows(csvText, isoDate);
    if (!parsed) throw new Error('Empty EQ rows');
    return { ...parsed, source: 'NSE Legacy' };
}

async function loadBhavcopyDay(isoDate, todayIso) {
    const mem = dayCache.get(isoDate);
    if (mem) return mem;

    const disk = readDayFromDisk(isoDate);
    if (disk) {
        dayCache.set(isoDate, disk);
        return disk;
    }

    const missedAt = missCache.get(isoDate) || 0;
    const isToday = isoDate === todayIso;
    if (missedAt > 0 && (Date.now() - missedAt) < (isToday ? 10 * 60 * 1000 : HOLIDAY_RETRY_MS)) {
        return null;
    }

    try {
        const udiff = await fetchNseUdiffDay(isoDate);
        dayCache.set(isoDate, udiff);
        if (!isToday || udiff.count >= 1500) writeDayToDisk(udiff);
        return udiff;
    } catch (_) {
        if (Date.now() < nseBlockedUntilMs) return null;
        try {
            const legacy = await fetchNseLegacyDay(isoDate);
            dayCache.set(isoDate, legacy);
            writeDayToDisk(legacy);
            return legacy;
        } catch (__) {
            if (Date.now() >= nseBlockedUntilMs) missCache.set(isoDate, Date.now());
            return null;
        }
    }
}

function getCandidateWeekdays(todayIso, count = MAX_CALENDAR_LOOKBACK) {
    const [y, m, d] = todayIso.split('-').map(Number);
    let ms = Date.UTC(y, m - 1, d);
    const dayMs = 24 * 60 * 60 * 1000;
    const out = [];
    for (let i = 0; i < count; i++) {
        const dt = new Date(ms - i * dayMs);
        const dow = dt.getUTCDay();
        if (dow === 0 || dow === 6) continue;
        const yy = dt.getUTCFullYear();
        const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
        const dd = String(dt.getUTCDate()).padStart(2, '0');
        out.push(`${yy}-${mm}-${dd}`);
    }
    return out;
}

function shiftIsoDate(isoDate, deltaDays) {
    const [y, m, d] = String(isoDate || '').split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d) + deltaDays * 24 * 60 * 60 * 1000);
    const yy = dt.getUTCFullYear();
    const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(dt.getUTCDate()).padStart(2, '0');
    return `${yy}-${mm}-${dd}`;
}

async function fetchSamcoBhavcopyRange(startIso, endIso) {
    const body = new URLSearchParams();
    body.append('start_date', startIso);
    body.append('end_date', endIso);
    body.append('bhavcopy_data[]', 'NSE');
    body.append('show_or_down', '2');

    const res = await fetch('https://www.samco.in/bse_nse_mcx/getBhavcopy', {
        method: 'POST',
        headers: {
            'User-Agent': BROWSER_UA,
            'Content-Type': 'application/x-www-form-urlencoded',
            'Accept': 'application/zip,application/octet-stream,*/*',
            'Origin': 'https://www.samco.in',
            'Referer': 'https://www.samco.in/bhavcopy-nse-bse-mcx'
        },
        body: body.toString(),
        signal: AbortSignal.timeout(15000)
    });
    if (!res.ok) throw new Error(`Samco HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 300) throw new Error('Samco returned empty/no-data response');
    const files = extractAllCsvsFromZip(buf, { maxZipBytes: 15 * 1024 * 1024 });
    const days = [];
    for (const f of files) {
        const m = String(f.filename || '').match(/^(\d{4})(\d{2})(\d{2})_NSE\.csv$/i);
        const isoDate = m ? `${m[1]}-${m[2]}-${m[3]}` : '';
        const parsed = parseBhavcopyEqRows(f.csvText, isoDate);
        if (parsed && parsed.isoDate && parsed.count >= 200) {
            const entry = { ...parsed, source: 'NSE Bhavcopy (Samco Mirror)' };
            dayCache.set(entry.isoDate, entry);
            writeDayToDisk(entry);
            days.push(entry);
        }
    }
    return days;
}

async function fetchRecentTradingDays(targetDays = TARGET_TRADING_DAYS) {
    const todayIso = getIstTodayIso();
    const candidates = getCandidateWeekdays(todayIso, MAX_CALENDAR_LOOKBACK);
    const loadedMap = new Map();

    const addDay = (d) => {
        if (d && d.isoDate && d.count >= 200 && !loadedMap.has(d.isoDate)) {
            loadedMap.set(d.isoDate, d);
        }
    };

    // 1. Load any already-cached days from memory/disk first (zero network)
    for (const iso of candidates) {
        const mem = dayCache.get(iso);
        if (mem) {
            addDay(mem);
            continue;
        }
        const disk = readDayFromDisk(iso);
        if (disk) {
            dayCache.set(iso, disk);
            addDay(disk);
        }
    }

    // 2. If more days are needed and direct NSE archive isn't in 403 cooldown, probe newest missing weekday
    if (loadedMap.size < targetDays && Date.now() >= nseBlockedUntilMs) {
        const missing = candidates.filter(iso => !loadedMap.has(iso));
        if (missing.length > 0) {
            const probeDay = await loadBhavcopyDay(missing[0], todayIso);
            if (probeDay) addDay(probeDay);
        }

        // Only fan out to NSE direct archive if probe succeeded / NSE is not blocked
        if (Date.now() >= nseBlockedUntilMs && loadedMap.size < targetDays) {
            const batchSize = 8;
            const remaining = candidates.filter(iso => !loadedMap.has(iso));
            for (let i = 0; i < remaining.length && loadedMap.size < targetDays; i += batchSize) {
                if (Date.now() < nseBlockedUntilMs) break;
                const batch = remaining.slice(i, i + batchSize);
                const results = await Promise.all(batch.map(iso => loadBhavcopyDay(iso, todayIso)));
                for (const r of results) addDay(r);
            }
        }
    }

    // 3. Official NSE Bhavcopy fallback via Samco multi-day ZIP ranges (fast: 2 requests = ~40 trading days)
    if (loadedMap.size < targetDays) {
        const ranges = [
            [shiftIsoDate(todayIso, -29), todayIso],
            [shiftIsoDate(todayIso, -59), shiftIsoDate(todayIso, -30)],
            [shiftIsoDate(todayIso, -89), shiftIsoDate(todayIso, -60)]
        ];
        for (const [startIso, endIso] of ranges) {
            if (loadedMap.size >= targetDays) break;
            try {
                const days = await fetchSamcoBhavcopyRange(startIso, endIso);
                for (const d of days) addDay(d);
            } catch (_) {
                // Continue to older range if one fails
            }
        }
    }

    const unique = Array.from(loadedMap.values())
        .sort((a, b) => (a.isoDate < b.isoDate ? 1 : (a.isoDate > b.isoDate ? -1 : 0)));
    return unique.slice(0, targetDays);
}

async function fetchYahooLiveQuote(symbol, force = false) {
    const sym = String(symbol || '').trim().toUpperCase();
    if (!sym) return null;
    const cached = livePriceCache.get(sym);
    if (!force && cached && (Date.now() - cached.ts) < LIVE_PRICE_CACHE_TTL_MS) {
        return cached;
    }
    try {
        const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}.NS?range=1d&interval=5m`;
        const res = await fetch(url, {
            method: 'GET',
            headers: { 'User-Agent': BROWSER_UA, 'Accept': 'application/json' },
            signal: AbortSignal.timeout(4000)
        });
        if (!res.ok) return cached || null;
        const json = await res.json();
        const meta = json?.chart?.result?.[0]?.meta;
        const price = Number(meta?.regularMarketPrice);
        const prevClose = Number(meta?.chartPreviousClose || meta?.previousClose);
        const marketTimeMs = Number(meta?.regularMarketTime) ? Number(meta.regularMarketTime) * 1000 : Date.now();
        if (!Number.isFinite(price) || price <= 0) return cached || null;
        const entry = {
            price: Math.round(price * 100) / 100,
            prevClose: Number.isFinite(prevClose) && prevClose > 0 ? Math.round(prevClose * 100) / 100 : 0,
            marketTimeMs,
            ts: Date.now(),
            isLive: true
        };
        livePriceCache.set(sym, entry);
        return entry;
    } catch (_) {
        return cached || null;
    }
}

async function fetchLivePricesBatch(symbols, force = false, concurrency = 12) {
    const uniq = Array.from(new Set(symbols.map(s => String(s || '').trim().toUpperCase()).filter(Boolean)));
    const out = new Map();
    let idx = 0;
    async function worker() {
        while (idx < uniq.length) {
            const sym = uniq[idx++];
            const q = await fetchYahooLiveQuote(sym, force);
            if (q && q.price > 0) out.set(sym, q);
        }
    }
    const workers = [];
    for (let i = 0; i < Math.min(concurrency, uniq.length); i++) workers.push(worker());
    await Promise.all(workers);
    return out;
}

export function computeNseLeaders(days, { topN = TOP_PER_LIST, liveQuotesMap = new Map(), liveSessionIso = '' } = {}) {
    if (!Array.isArray(days) || days.length === 0) {
        return {
            ok: false,
            error: 'No NSE bhavcopy days available',
            lists: { '1d': [], '2d': [], '3d': [], '5d': [], '30d': [], 'common': [] }
        };
    }

    const d0 = days[0]; // newest bhavcopy day
    const pickDay = (idx) => days[Math.min(Math.max(0, idx), days.length - 1)];

    // Detect if today's live market is newer than the latest published bhavcopy (e.g. during market hours before 6 PM IST)
    let detectedLiveIso = liveSessionIso;
    if (!detectedLiveIso && liveQuotesMap && liveQuotesMap.size > 0) {
        for (const q of liveQuotesMap.values()) {
            if (q && q.marketTimeMs > 0) {
                const iso = getIstTodayIso(q.marketTimeMs);
                if (!detectedLiveIso || iso > detectedLiveIso) detectedLiveIso = iso;
            }
        }
    }
    const isLiveNewer = Boolean(detectedLiveIso && detectedLiveIso > d0.isoDate);

    // Distinct trading-day base indices:
    //   When live session > d0: 1D = d0.close, 2D = d1.close, 3D = d2.close, 5D = d4.close, 30D = d29.close
    //   When live session == d0 (after EOD bhavcopy): 1D = d0.prevClose (d1), 2D = d2.close, 3D = d3.close, 5D = d5.close, 30D = d30.close
    const dBase1 = isLiveNewer ? d0 : pickDay(1);
    const dBase2 = isLiveNewer ? pickDay(1) : pickDay(2);
    const dBase3 = isLiveNewer ? pickDay(2) : pickDay(3);
    const dBase5 = isLiveNewer ? pickDay(4) : pickDay(5);
    const dBase30 = isLiveNewer ? pickDay(29) : pickDay(30);

    const keys = Object.keys(d0.rows || {});
    const allItems = [];

    for (const sym of keys) {
        const r0 = d0.rows[sym];
        if (!r0) continue;
        const close0 = Number(r0[0]) || 0;
        const prev0 = Number(r0[1]) || 0;
        const vol0 = Number(r0[2]) || 0;
        const name = String(r0[3] || sym);
        if (close0 <= 0) continue;

        const q = liveQuotesMap.get(sym);
        const livePrice = (q && q.price > 0) ? q.price : close0;
        const isLive = Boolean(q && q.price > 0);

        const base1d = isLiveNewer ? close0 : (prev0 > 0 ? prev0 : (dBase1?.rows?.[sym]?.[0] || 0));
        const base2d = (dBase2?.rows?.[sym]?.[0]) || 0;
        const base3d = (dBase3?.rows?.[sym]?.[0]) || 0;
        const base5d = (dBase5?.rows?.[sym]?.[0]) || 0;
        const base30d = (dBase30?.rows?.[sym]?.[0]) || 0;

        const calc = (base) => {
            if (!Number.isFinite(base) || base <= 0) return null;
            const gain = Math.round((livePrice - base) * 100) / 100;
            const pct = Math.round(((livePrice - base) / base) * 10000) / 100;
            // Guard against obvious corporate-action split artifacts (> 500% in 1-5d)
            return { base: Math.round(base * 100) / 100, gain, pct };
        };

        const m1 = calc(base1d);
        const m2 = calc(base2d);
        const m3 = calc(base3d);
        const m5 = calc(base5d);
        const m30 = calc(base30d);

        allItems.push({
            symbol: sym,
            name,
            volume: vol0,
            bhavClose: close0,
            livePrice,
            isLive,
            p1d: m1?.base || null, g1d: m1?.gain ?? null, pct1d: m1?.pct ?? null,
            p2d: m2?.base || null, g2d: m2?.gain ?? null, pct2d: m2?.pct ?? null,
            p3d: m3?.base || null, g3d: m3?.gain ?? null, pct3d: m3?.pct ?? null,
            p5d: m5?.base || null, g5d: m5?.gain ?? null, pct5d: m5?.pct ?? null,
            p30d: m30?.base || null, g30d: m30?.gain ?? null, pct30d: m30?.pct ?? null
        });
    }

    const pickTop = (pctKey, baseKey, gainKey, maxPctSanity) => {
        return allItems
            .filter(it => Number.isFinite(it[pctKey]) && Number.isFinite(it[baseKey]) && it[baseKey] > 0 && it[pctKey] > 0 && it[pctKey] <= maxPctSanity)
            .sort((a, b) => b[pctKey] - a[pctKey])
            .slice(0, topN)
            .map((it, idx) => ({
                rank: idx + 1,
                symbol: it.symbol,
                name: it.name,
                basePrice: it[baseKey],
                bhavClose: it.bhavClose,
                livePrice: it.livePrice,
                isLive: it.isLive,
                gain: it[gainKey],
                gainPct: it[pctKey],
                volume: it.volume,
                p1d: it.p1d, p2d: it.p2d, p3d: it.p3d, p5d: it.p5d, p30d: it.p30d,
                pct1d: it.pct1d, pct2d: it.pct2d, pct3d: it.pct3d, pct5d: it.pct5d, pct30d: it.pct30d
            }));
    };

    const list1dBase = pickTop('pct1d', 'p1d', 'g1d', 35);
    // When today's live session is newer than the latest published Bhavcopy, live quotes for all 2,837 EQ stocks
    // haven't been fetched yet during this initial pass. Seed 1-Day candidates using latest Bhavcopy momentum
    // (close0 vs prev0) + high-momentum multi-day leaders so applyLiveQuotesToPayload can fetch real live prices
    // and rank true 1-Day (livePrice - latestBhavClose) leaders without ever returning an empty list.
    let list1d = list1dBase;
    if (isLiveNewer && list1dBase.length < 25) {
        const seedCandidates = allItems
            .filter(it => Number.isFinite(it.p1d) && it.p1d > 0)
            .map(it => {
                const r0 = d0.rows[it.symbol];
                const prev0 = r0 ? (Number(r0[1]) || 0) : 0;
                const mom1d = (prev0 > 0 && it.bhavClose > 0) ? ((it.bhavClose - prev0) / prev0) * 100 : -999;
                return { it, mom1d };
            })
            .filter(x => x.mom1d > 0 && x.mom1d <= 35)
            .sort((a, b) => b.mom1d - a.mom1d)
            .slice(0, topN)
            .map(({ it }, idx) => ({
                rank: idx + 1,
                symbol: it.symbol,
                name: it.name,
                basePrice: it.p1d,
                bhavClose: it.bhavClose,
                livePrice: it.livePrice,
                isLive: it.isLive,
                gain: it.g1d ?? 0,
                gainPct: it.pct1d ?? 0,
                volume: it.volume,
                p1d: it.p1d, p2d: it.p2d, p3d: it.p3d, p5d: it.p5d, p30d: it.p30d,
                pct1d: it.pct1d, pct2d: it.pct2d, pct3d: it.pct3d, pct5d: it.pct5d, pct30d: it.pct30d
            }));
        list1d = seedCandidates;
    }
    const list2d = pickTop('pct2d', 'p2d', 'g2d', 60);
    const list3d = pickTop('pct3d', 'p3d', 'g3d', 90);
    const list5d = pickTop('pct5d', 'p5d', 'g5d', 150);
    const list30d = pickTop('pct30d', 'p30d', 'g30d', 400);

    const common = buildCommonLeaders({ '1d': list1d, '2d': list2d, '3d': list3d, '5d': list5d, '30d': list30d }, topN);

    return {
        ok: true,
        source: d0.source || 'NSE UDiFF Bhavcopy',
        latestDate: d0.displayDate,
        latestIso: d0.isoDate,
        tradingDaysLoaded: days.length,
        eqCount: d0.count,
        latestBhavDate: d0.displayDate,
        liveSessionDate: detectedLiveIso ? isoToDisplay(detectedLiveIso) : d0.displayDate,
        isLiveNewer,
        baseDates: {
            '1d': dBase1?.displayDate || d0.displayDate,
            '2d': dBase2?.displayDate || d0.displayDate,
            '3d': dBase3?.displayDate || d0.displayDate,
            '5d': dBase5?.displayDate || d0.displayDate,
            '30d': dBase30?.displayDate || d0.displayDate
        },
        lists: {
            '1d': list1d,
            '2d': list2d,
            '3d': list3d,
            '5d': list5d,
            '30d': list30d,
            common
        }
    };
}

function buildCommonLeaders(listsByKey, topN = TOP_PER_LIST) {
    const mapBySym = new Map();
    const bucketDefs = [
        { tag: '1D', list: listsByKey['1d'] || [] },
        { tag: '2D', list: listsByKey['2d'] || [] },
        { tag: '3D', list: listsByKey['3d'] || [] },
        { tag: '5D', list: listsByKey['5d'] || [] },
        { tag: '30D', list: listsByKey['30d'] || [] }
    ];
    for (const b of bucketDefs) {
        for (const row of b.list) {
            // Only count 1D match if it's actually positive (avoid counting negative live movers seeded from yesterday)
            if (b.tag === '1D' && !(Number(row.gainPct) > 0)) continue;
            let entry = mapBySym.get(row.symbol);
            if (!entry) {
                entry = {
                    symbol: row.symbol,
                    name: row.name,
                    bhavClose: row.bhavClose,
                    livePrice: row.livePrice,
                    isLive: row.isLive,
                    volume: row.volume,
                    p1d: row.p1d, p2d: row.p2d, p3d: row.p3d, p5d: row.p5d, p30d: row.p30d,
                    pct1d: row.pct1d, pct2d: row.pct2d, pct3d: row.pct3d, pct5d: row.pct5d, pct30d: row.pct30d,
                    matchedTags: [],
                    pctSum: 0
                };
                mapBySym.set(row.symbol, entry);
            }
            entry.matchedTags.push(b.tag);
            entry.pctSum += Number(row.gainPct) || 0;
        }
    }

    return Array.from(mapBySym.values())
        .filter(it => it.matchedTags.length >= 2)
        .map(it => {
            const gain1d = (it.p1d && it.p1d > 0) ? Math.round((it.livePrice - it.p1d) * 100) / 100 : 0;
            const pct1d = (it.p1d && it.p1d > 0) ? Math.round(((it.livePrice - it.p1d) / it.p1d) * 10000) / 100 : 0;
            return {
                symbol: it.symbol,
                name: it.name,
                matches: it.matchedTags.length,
                matchedTags: it.matchedTags,
                avgGainPct: Math.round((it.pctSum / it.matchedTags.length) * 100) / 100,
                bhavClose: it.bhavClose,
                livePrice: it.livePrice,
                isLive: it.isLive,
                volume: it.volume,
                p1d: it.p1d, p2d: it.p2d, p3d: it.p3d, p5d: it.p5d, p30d: it.p30d,
                pct1d: it.pct1d, pct2d: it.pct2d, pct3d: it.pct3d, pct5d: it.pct5d, pct30d: it.pct30d,
                gain: gain1d,
                gainPct: pct1d
            };
        })
        .sort((a, b) => (b.matches - a.matches) || (b.avgGainPct - a.avgGainPct) || ((b.pct1d || 0) - (a.pct1d || 0)))
        .slice(0, topN)
        .map((it, idx) => ({ ...it, rank: idx + 1 }));
}

function applyLiveQuotesToPayload(payload, liveMap) {
    if (!payload || !payload.lists || !liveMap || liveMap.size === 0) return payload;
    let updatedCount = 0;

    const patchRow = (row, basePrice) => {
        const q = liveMap.get(row.symbol);
        if (!q || !(q.price > 0)) return row;
        updatedCount++;
        const livePrice = q.price;
        const bp = Number(basePrice) || Number(row.basePrice) || 0;
        const gain = bp > 0 ? Math.round((livePrice - bp) * 100) / 100 : row.gain;
        const gainPct = bp > 0 ? Math.round(((livePrice - bp) / bp) * 10000) / 100 : row.gainPct;
        const pct = (b) => (Number(b) > 0 ? Math.round(((livePrice - Number(b)) / Number(b)) * 10000) / 100 : null);
        return {
            ...row,
            livePrice,
            isLive: true,
            gain,
            gainPct,
            pct1d: pct(row.p1d),
            pct2d: pct(row.p2d),
            pct3d: pct(row.p3d),
            pct5d: pct(row.p5d),
            pct30d: pct(row.p30d)
        };
    };

    const reSort = (rows, key = 'gainPct') => rows
        .slice()
        .sort((a, b) => (Number(b[key]) || -999) - (Number(a[key]) || -999))
        .map((r, i) => ({ ...r, rank: i + 1 }));

    const next1dPatched = payload.lists['1d'].map(r => patchRow(r, r.basePrice));
    const next1dPos = next1dPatched.filter(r => Number(r.gainPct) > 0);
    // Keep all seeded rows if fewer than 10 are positive yet, otherwise show live positive movers cleanly at top
    const next1d = reSort(next1dPos.length >= 10 ? next1dPos : next1dPatched);

    const nextListsCore = {
        '1d': next1d,
        '2d': reSort(payload.lists['2d'].map(r => patchRow(r, r.basePrice))),
        '3d': reSort(payload.lists['3d'].map(r => patchRow(r, r.basePrice))),
        '5d': reSort(payload.lists['5d'].map(r => patchRow(r, r.basePrice))),
        '30d': reSort(payload.lists['30d'].map(r => patchRow(r, r.basePrice)))
    };

    return {
        ...payload,
        liveUpdatedCount: updatedCount,
        liveMarketUpdatedAt: new Date().toISOString(),
        lists: {
            ...nextListsCore,
            common: buildCommonLeaders(nextListsCore, TOP_PER_LIST)
        }
    };
}

async function buildLeadersResponse(forceLive = false) {
    const now = Date.now();
    if (!forceLive && lastLeadersPayload && (now - lastLeadersBuildMs) < LEADERS_CACHE_TTL_MS) {
        return lastLeadersPayload;
    }
    if (inFlightBuild && !forceLive) return inFlightBuild;

    const job = (async () => {
        const [days, probeQuote] = await Promise.all([
            fetchRecentTradingDays(TARGET_TRADING_DAYS),
            fetchYahooLiveQuote('RELIANCE', forceLive)
        ]);
        const liveSessionIso = (probeQuote && probeQuote.marketTimeMs > 0)
            ? getIstTodayIso(probeQuote.marketTimeMs)
            : '';
        const basePayload = computeNseLeaders(days, { topN: TOP_PER_LIST, liveSessionIso });
        if (!basePayload.ok) return basePayload;

        // Fetch real live prices for top visible leader candidates across all 6 lists (including seeded 1D!)
        const prioritySyms = new Set();
        for (const r of (basePayload.lists.common || []).slice(0, 60)) prioritySyms.add(r.symbol);
        for (const r of (basePayload.lists['1d'] || []).slice(0, 60)) prioritySyms.add(r.symbol);
        for (const key of ['2d', '3d', '5d', '30d']) {
            for (const r of (basePayload.lists[key] || []).slice(0, 35)) prioritySyms.add(r.symbol);
        }
        const liveMap = await fetchLivePricesBatch(Array.from(prioritySyms).slice(0, 180), forceLive, 16);
        const enriched = applyLiveQuotesToPayload(basePayload, liveMap);
        lastLeadersPayload = enriched;
        lastLeadersBuildMs = Date.now();
        return enriched;
    })();

    inFlightBuild = job;
    try {
        return await job;
    } finally {
        if (inFlightBuild === job) inFlightBuild = null;
    }
}

export default async function nseLeadersHandler(req, res) {
    if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET');
        return res.status(405).json({ ok: false, error: 'Method not allowed' });
    }
    res.setHeader('Cache-Control', 'no-store');

    // Fast live-price-only batch refresh for visible rows
    const rawSyms = String(req.query?.symbols || '').trim();
    if (rawSyms) {
        const syms = rawSyms.split(',').map(s => s.trim().toUpperCase()).filter(s => s && /^[A-Z0-9&_-]{1,24}$/.test(s)).slice(0, 120);
        const liveMap = await fetchLivePricesBatch(syms, req.query?.force === '1', 12);
        const quotes = {};
        for (const [k, v] of liveMap.entries()) quotes[k] = v;
        return res.status(200).json({ ok: true, quotes, updatedAt: new Date().toISOString() });
    }

    const forceLive = req.query?.refreshLive === '1' || req.query?.force === '1';
    const payload = await buildLeadersResponse(forceLive);
    if (!payload.ok) {
        return res.status(503).json(payload);
    }
    return res.status(200).json(payload);
}

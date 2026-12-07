// Vercel Serverless Function: /api/live-market.js
// Unified ultra-fast live feed (150ms micro-cache) for 2x/second (500ms) polling:
// - NIFTY 50, SENSEX, BANK NIFTY (Groww + NSE/BSE + Moneycontrol)
// - GOLD / 10g (INR) & SILVER / 1kg (INR) (MCX Live + real-time FX/Bullion parity fallback)
// - GOLD ($ USD) & SILVER ($ USD) (COMEX GC1!/SI1! + Yahoo GC=F/SI=F)
// - DOLLAR ($ - ₹ USD/INR) (FX_IDC:USDINR + Yahoo INR=X)
// - NASDAQ (^IXIC), HANG SENG (^HSI), GIFT NIFTY (NSEIX) + Global Indices
// - Market Advance & Decline (NSE breadth runs strictly in non-blocking background every 2.5s)

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

let cachedPayload = null;
let cachedAt = 0;

let cachedBreadth = { nseMarket: null, nifty50Breadth: null, nifty50Index: null, ts: 0, inFlight: null };
let cachedExtraGlobal = {
    twii: null, sse3: null, nasdaq: null, hangseng: null, banknifty: null,
    dji: null, gspc: null, gdaxi: null, n225: null, sse1: null, ks11: null,
    ts: 0, inFlight: null
};
const tvScannerCache = new Map(); // market -> { map, ts, backoffUntil }

const metalPrevCache = {
    'GC=F': { prevClose: null, ts: 0 },
    'SI=F': { prevClose: null, ts: 0 }
};

// Track last official MCX snapshot + concurrent (spotUsd * usdInr) parity for seamless 2x/s real ticks
const mcxParityState = {
    GOLD: { basePrice: null, prevClose: null, lastUpd: '', baseFactor: null, updatedAt: 0 },
    SILVER: { basePrice: null, prevClose: null, lastUpd: '', baseFactor: null, updatedAt: 0 }
};

const mcxExpiryCache = {
    GOLD: { expiry: '', list: [], listTs: 0, ts: 0 },
    SILVER: { expiry: '', list: [], listTs: 0, ts: 0 }
};

const mcxMultiCache = {
    GOLD: { contracts: [], ts: 0 },
    SILVER: { contracts: [], ts: 0 }
};

const growwFuturesCache = new Map(); // slug -> { list, ts }
const yahooFuturesContractsCache = new Map(); // cacheKey -> { contracts, ts }

async function fetchWithTimeout(url, options = {}, timeoutMs = 2500) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, { ...options, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

function toNum(val) {
    if (val === null || val === undefined || val === '') return NaN;
    return parseFloat(String(val).replace(/,/g, '').trim());
}

function round2(n) {
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : n;
}

function getTzClock(timeZone) {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone,
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
    }).formatToParts(new Date());
    const map = {};
    for (const p of parts) map[p.type] = p.value;
    const wd = map.weekday;
    const isWeekend = wd === 'Sat' || wd === 'Sun';
    const hour = Number(map.hour === '24' ? 0 : map.hour);
    const minute = Number(map.minute);
    const mins = hour * 60 + minute;
    return { wd, isWeekend, mins };
}

function isUsDstActive() {
    try {
        const tzPart = new Intl.DateTimeFormat('en-US', {
            timeZone: 'America/New_York',
            timeZoneName: 'short'
        }).formatToParts(new Date()).find(p => p.type === 'timeZoneName')?.value || '';
        return tzPart.includes('EDT');
    } catch {
        return true;
    }
}

export function getExchangeScheduleState(exchangeCode) {
    const code = String(exchangeCode || '').toUpperCase();
    if (code === 'FX_SPOT' || code === 'COMEX' || code === 'FX') {
        const et = getTzClock('America/New_York');
        if (et.wd === 'Sat') return 'CLOSED';
        if (et.wd === 'Fri' && et.mins >= 17 * 60) return 'CLOSED';
        if (et.wd === 'Sun' && et.mins < 17 * 60) return 'CLOSED';
        return 'OPEN';
    }
    if (code === 'NSE' || code === 'BSE') {
        const ist = getTzClock('Asia/Kolkata');
        if (ist.isWeekend) return 'CLOSED';
        if (ist.mins >= 9 * 60 && ist.mins < 9 * 60 + 15) return 'PRE';
        if (ist.mins >= 9 * 60 + 15 && ist.mins <= 15 * 60 + 30) return 'OPEN';
        return 'CLOSED';
    }
    if (code === 'GIFT_NIFTY' || code === 'NSEIX') {
        const ist = getTzClock('Asia/Kolkata');
        // NSEIX GIFT Nifty operates Mon-Fri Session 1 (06:30-15:40 IST) & Session 2 (16:35-02:45 IST next morning)
        if (ist.wd === 'Sun') return 'CLOSED';
        if (ist.wd === 'Sat') {
            return ist.mins <= (2 * 60 + 45) ? 'OPEN' : 'CLOSED';
        }
        if (ist.wd === 'Mon' && ist.mins < 6 * 60 + 30) return 'CLOSED';
        if ((ist.mins >= 6 * 60 + 30 && ist.mins <= 15 * 60 + 40) || ist.mins >= 16 * 60 + 35 || ist.mins <= 2 * 60 + 45) {
            return 'OPEN';
        }
        return 'CLOSED';
    }
    if (code === 'MCX') {
        const ist = getTzClock('Asia/Kolkata');
        if (ist.isWeekend) return 'CLOSED';
        const mcxCloseMins = isUsDstActive() ? (23 * 60 + 30) : (23 * 60 + 55);
        if (ist.mins >= 9 * 60 && ist.mins <= mcxCloseMins) return 'OPEN';
        return 'CLOSED';
    }
    if (code === 'NASDAQ' || code === 'US') {
        const et = getTzClock('America/New_York');
        if (et.isWeekend) return 'CLOSED';
        if (et.mins >= 4 * 60 && et.mins < 9 * 60 + 30) return 'PRE';
        if (et.mins >= 9 * 60 + 30 && et.mins <= 16 * 60) return 'OPEN';
        if (et.mins > 16 * 60 && et.mins <= 20 * 60) return 'POST';
        return 'CLOSED';
    }
    if (code === 'HKEX') {
        const hk = getTzClock('Asia/Hong_Kong');
        if (hk.isWeekend) return 'CLOSED';
        if ((hk.mins >= 9 * 60 + 30 && hk.mins <= 12 * 60) || (hk.mins >= 13 * 60 && hk.mins <= 16 * 60)) return 'OPEN';
        if (hk.mins > 12 * 60 && hk.mins < 13 * 60) return 'BREAK';
        return 'CLOSED';
    }
    if (code === 'XETRA') {
        const de = getTzClock('Europe/Berlin');
        if (de.isWeekend) return 'CLOSED';
        return (de.mins >= 9 * 60 && de.mins <= 17 * 60 + 30) ? 'OPEN' : 'CLOSED';
    }
    if (code === 'TSE') {
        const jp = getTzClock('Asia/Tokyo');
        if (jp.isWeekend) return 'CLOSED';
        return ((jp.mins >= 9 * 60 && jp.mins <= 11 * 60 + 30) || (jp.mins >= 12 * 60 + 30 && jp.mins <= 15 * 60 + 30)) ? 'OPEN' : 'CLOSED';
    }
    if (code === 'SSE') {
        const cn = getTzClock('Asia/Shanghai');
        if (cn.isWeekend) return 'CLOSED';
        return ((cn.mins >= 9 * 60 + 30 && cn.mins <= 11 * 60 + 30) || (cn.mins >= 13 * 60 && cn.mins <= 15 * 60)) ? 'OPEN' : 'CLOSED';
    }
    if (code === 'TWSE') {
        const tw = getTzClock('Asia/Taipei');
        if (tw.isWeekend) return 'CLOSED';
        return (tw.mins >= 9 * 60 && tw.mins <= 13 * 60 + 30) ? 'OPEN' : 'CLOSED';
    }
    if (code === 'KRX') {
        const kr = getTzClock('Asia/Seoul');
        if (kr.isWeekend) return 'CLOSED';
        return (kr.mins >= 9 * 60 && kr.mins <= 15 * 60 + 30) ? 'OPEN' : 'CLOSED';
    }
    return 'CLOSED';
}

function getIstTodayIso() {
    return new Date(Date.now() + 19800000).toISOString().slice(0, 10);
}

const MONTH_NAMES_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_CODE_MAP = {
    F: 1, G: 2, H: 3, J: 4, K: 5, M: 6, N: 7, Q: 8, U: 9, V: 10, X: 11, Z: 12
};
const MONTH_TO_CODE = {
    1: 'F', 2: 'G', 3: 'H', 4: 'J', 5: 'K', 6: 'M', 7: 'N', 8: 'Q', 9: 'U', 10: 'V', 11: 'X', 12: 'Z'
};

function formatIsoExpiryLabel(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim());
    if (!m) return String(iso || '');
    const yr = m[1].slice(-2);
    const mo = MONTH_NAMES_SHORT[Number(m[2]) - 1] || m[2];
    return `${m[3]} ${mo} '${yr}`;
}

function parseGrowwExpiryMs(expStr) {
    const clean = String(expStr || '').replace(/'/g, '').trim();
    const parts = clean.split(/\s+/);
    if (parts.length < 3) return Number.MAX_SAFE_INTEGER;
    const day = Number(parts[0]);
    const moIdx = MONTH_NAMES_SHORT.findIndex(m => m.toLowerCase() === parts[1].toLowerCase());
    const yr = Number(parts[2].length === 2 ? `20${parts[2]}` : parts[2]);
    if (!Number.isFinite(day) || moIdx < 0 || !Number.isFinite(yr)) return Number.MAX_SAFE_INTEGER;
    return Date.UTC(yr, moIdx, day);
}

function growwExpiryToIso(expStr) {
    const ms = parseGrowwExpiryMs(expStr);
    if (!Number.isFinite(ms) || ms === Number.MAX_SAFE_INTEGER) return '';
    return new Date(ms).toISOString().slice(0, 10);
}

function getThirdFridayIso(year, month1Based) {
    const firstDow = new Date(Date.UTC(year, month1Based - 1, 1)).getUTCDay();
    const firstFri = 1 + ((5 - firstDow + 7) % 7);
    const thirdFri = firstFri + 14;
    return `${year}-${String(month1Based).padStart(2, '0')}-${String(thirdFri).padStart(2, '0')}`;
}

function getNthLastWeekdayIso(year, month1Based, nthFromEnd) {
    const lastDay = new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
    let count = 0;
    for (let d = lastDay; d >= 1; d--) {
        const dow = new Date(Date.UTC(year, month1Based - 1, d)).getUTCDay();
        if (dow !== 0 && dow !== 6) {
            count++;
            if (count === nthFromEnd) {
                return `${year}-${String(month1Based).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
            }
        }
    }
    return `${year}-${String(month1Based).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
}

function getUpcomingHkexExpiries(count = 4) {
    const todayIso = getIstTodayIso();
    const now = new Date();
    const curY = now.getUTCFullYear();
    const curM = now.getUTCMonth() + 1;
    const list = [];
    for (let i = 0; i <= 6 && list.length < count; i++) {
        const totalM = (curM - 1) + i;
        const y = curY + Math.floor(totalM / 12);
        const m = (totalM % 12) + 1;
        const iso = getNthLastWeekdayIso(y, m, 2);
        if (iso >= todayIso && !list.includes(iso)) list.push(iso);
    }
    return list;
}

function getMcxCandidateExpiries(preferredList = []) {
    const todayIso = getIstTodayIso();
    const candidates = [];
    const addCandidate = (iso) => {
        if (iso && iso >= todayIso && !candidates.includes(iso)) candidates.push(iso);
    };
    (Array.isArray(preferredList) ? preferredList : [preferredList]).forEach(addCandidate);

    const now = new Date();
    // Cover both early-month MCX contracts (01..07) and end-of-month MCX Mini/Micro contracts (e.g. 26 Feb, 30 Apr, 31 Dec)
    for (let mOffset = 0; mOffset <= 9; mOffset++) {
        const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + mOffset, 1));
        const yr = d.getUTCFullYear();
        const moNum = d.getUTCMonth() + 1;
        const mo = String(moNum).padStart(2, '0');
        for (const day of ['05', '04', '03', '06', '07', '02', '01']) {
            addCandidate(`${yr}-${mo}-${day}`);
        }
        for (let nth = 1; nth <= 4; nth++) {
            addCandidate(getNthLastWeekdayIso(yr, moNum, nth));
        }
    }
    return candidates;
}

async function fetchSingleMcxExpiry(symbol, exp) {
    const url = `https://priceapi.moneycontrol.com/pricefeed/mcx/commodityfutures/${symbol}?expiry=${encodeURIComponent(exp)}`;
    const r = await fetchWithTimeout(url, {
        headers: { 'User-Agent': UA, Accept: 'application/json', 'Cache-Control': 'no-cache' }
    }, 1800);
    if (!r.ok) return null;
    const j = await r.json();
    if (j?.code === '200' && j?.data && toNum(j.data.lastPrice) > 0) {
        const price = toNum(j.data.lastPrice);
        const prev = toNum(j.data.prevClose);
        const chg = Number.isFinite(toNum(j.data.change)) ? toNum(j.data.change) : (Number.isFinite(prev) ? price - prev : 0);
        const pct = Number.isFinite(toNum(j.data.perChange)) ? toNum(j.data.perChange) : (prev > 0 ? (chg / prev) * 100 : 0);
        const expiryIso = String(j.data.EXPIRY || exp).trim();
        const isMini = symbol.endsWith('M');
        return {
            id: expiryIso,
            label: isMini ? `${expiryIso} (Mini)` : expiryIso,
            contractSymbol: symbol,
            price: round2(price),
            prevClose: round2(Number.isFinite(prev) && prev > 0 ? prev : price),
            change: round2(chg),
            changePercent: round2(pct),
            expiry: expiryIso,
            updatedTime: j.data.lastupdTime || '',
            lastUpdRaw: String(j.data.lastupd || j.data.lastupdEpoch || ''),
            unit: symbol.startsWith('GOLD') ? '₹/10g' : '₹/kg',
            exchange: 'MCX',
            marketState: getExchangeScheduleState('MCX'),
            source: isMini ? 'MCX Mini Live' : 'MCX Live'
        };
    }
    return null;
}

async function fetchMcxAllContracts(symbol) {
    const todayIso = getIstTodayIso();
    const now = Date.now();
    const cachedMulti = mcxMultiCache[symbol];
    if (cachedMulti?.contracts?.length > 0 && (now - cachedMulti.ts) < 380) {
        return cachedMulti.contracts;
    }

    // Query both benchmark (GOLD/SILVER) and mini (GOLDM/SILVERM) so current running front expiries (e.g. SILVERM 2027-02-26, GOLDM 2027-01-05) are always included
    const feedSymbols = symbol === 'SILVER'
        ? ['SILVER', 'SILVERM']
        : (symbol === 'GOLD' ? ['GOLD', 'GOLDM'] : [symbol]);

    const expState = mcxExpiryCache[symbol];
    let activeItems = Array.isArray(expState?.items)
        ? expState.items.filter(it => it && it.expiry >= todayIso)
        : [];

    // Discover all active expiries across benchmark + mini contracts once every 30 minutes
    if (activeItems.length === 0 || (now - (expState?.listTs || 0)) > 1800000) {
        const candidates = getMcxCandidateExpiries(expState?.list || []);
        const probeTasks = [];
        for (const symVariant of feedSymbols) {
            for (const exp of candidates) {
                probeTasks.push({ symVariant, exp });
            }
        }

        const byExpiry = new Map();
        for (let i = 0; i < probeTasks.length; i += 18) {
            const batch = probeTasks.slice(i, i + 18);
            const settled = await Promise.allSettled(batch.map(t => fetchSingleMcxExpiry(t.symVariant, t.exp)));
            settled.forEach((res, idx) => {
                if (res.status === 'fulfilled' && res.value) {
                    const c = res.value;
                    const symUsed = batch[idx].symVariant;
                    const existing = byExpiry.get(c.expiry);
                    // Prefer standard benchmark (GOLD / SILVER) if both standard and mini share the exact same expiry date
                    if (!existing || symUsed === symbol) {
                        byExpiry.set(c.expiry, c);
                    }
                }
            });
        }

        const contracts = Array.from(byExpiry.values()).sort((a, b) => a.expiry.localeCompare(b.expiry));
        if (contracts.length > 0) {
            const items = contracts.map(c => ({ expiry: c.expiry, fetchSym: c.contractSymbol || symbol }));
            mcxExpiryCache[symbol] = {
                expiry: contracts[0].expiry,
                list: contracts.map(c => c.expiry),
                items,
                listTs: now,
                ts: now
            };
            mcxMultiCache[symbol] = { contracts, ts: now };
            return contracts;
        }
    }

    if (activeItems.length > 0) {
        const settled = await Promise.allSettled(activeItems.map(it => fetchSingleMcxExpiry(it.fetchSym || symbol, it.expiry)));
        const contracts = settled
            .filter(r => r.status === 'fulfilled' && r.value)
            .map(r => r.value)
            .sort((a, b) => a.expiry.localeCompare(b.expiry));
        if (contracts.length > 0) {
            mcxMultiCache[symbol] = { contracts, ts: now };
            return contracts;
        }
    }

    return cachedMulti?.contracts || [];
}

async function fetchGrowwIndexFutures(slug, exchange) {
    const now = Date.now();
    const cached = growwFuturesCache.get(slug);
    if (cached && (now - cached.ts) < 400) {
        return cached.data;
    }
    try {
        const url = `https://groww.in/v1/api/option_chain_service/v1/option_chain/derivatives/${encodeURIComponent(slug)}`;
        const r = await fetchWithTimeout(url, {
            headers: { 'User-Agent': UA, Accept: 'application/json', 'Cache-Control': 'no-cache' }
        }, 1800);
        if (!r.ok) return cached?.data || { futures: [], expiryDates: [] };
        const j = await r.json();
        const rawFutures = Array.isArray(j?.futures) ? j.futures : [];
        const expiryDates = Array.isArray(j?.optionChain?.expiryDetailsDto?.expiryDates)
            ? j.optionChain.expiryDetailsDto.expiryDates.map(x => String(x).trim()).filter(Boolean)
            : [];
        const mState = getExchangeScheduleState(exchange);
        const futures = rawFutures
            .map(f => {
                const lp = f?.livePrice || {};
                const price = toNum(lp.ltp ?? lp.close);
                if (!Number.isFinite(price) || price <= 0) return null;
                const prev = toNum(lp.close);
                const validPrev = Number.isFinite(prev) && prev > 0 ? prev : price;
                const chg = Number.isFinite(toNum(lp.dayChange)) ? toNum(lp.dayChange) : (price - validPrev);
                const pct = Number.isFinite(toNum(lp.dayChangePerc))
                    ? toNum(lp.dayChangePerc)
                    : (validPrev > 0 ? (chg / validPrev) * 100 : 0);
                const expText = String(f.expiry || '').trim();
                const isoExpiry = growwExpiryToIso(expText);
                return {
                    id: isoExpiry || String(f.contract || expText),
                    contractCode: String(f.contract || ''),
                    label: isoExpiry ? `${isoExpiry} (Fut)` : (expText ? `Fut ${expText}` : String(f.contract || 'Futures')),
                    expiry: isoExpiry || expText,
                    _sortMs: parseGrowwExpiryMs(expText),
                    price: round2(price),
                    prevClose: round2(validPrev),
                    change: round2(chg),
                    changePercent: round2(pct),
                    exchange,
                    marketState: mState,
                    source: `${exchange} Futures`
                };
            })
            .filter(Boolean)
            .sort((a, b) => a._sortMs - b._sortMs)
            .map(({ _sortMs, ...rest }) => rest);

        if (futures.length > 0 || expiryDates.length > 0) {
            const data = { futures, expiryDates };
            growwFuturesCache.set(slug, { data, ts: now });
            return data;
        }
    } catch {
        // fallback to last known cached futures
    }
    return cached?.data || { futures: [], expiryDates: [] };
}

function getUpcomingYahooFutureSymbols(root, deliveryMonths, suffix, count = 6) {
    const todayIso = getIstTodayIso();
    const now = new Date();
    const curYear = now.getUTCFullYear();
    const curMonth = now.getUTCMonth() + 1;
    const out = [];
    for (let yOff = 0; yOff <= 2 && out.length < count; yOff++) {
        const y = curYear + yOff;
        const yr2 = String(y).slice(-2);
        for (const m of deliveryMonths) {
            if (yOff === 0 && m < curMonth) continue;
            const code = MONTH_TO_CODE[m];
            const isoDate = root === 'NQ'
                ? getThirdFridayIso(y, m)
                : getNthLastWeekdayIso(y, m, 3);
            if (isoDate < todayIso) continue;
            out.push({
                yahooSym: `${root}${code}${yr2}.${suffix}`,
                tvCode: `${root}${code}${y}`,
                id: isoDate,
                label: isoDate
            });
            if (out.length >= count) break;
        }
    }
    return out;
}

function mergeFrontIntoYahooContracts(frontItem, futuresList, root, exchange, decimalsUnit) {
    const contracts = [];
    const sortedFutures = [...(Array.isArray(futuresList) ? futuresList : [])].sort((a, b) => String(a.id).localeCompare(String(b.id)));
    if (frontItem && Number.isFinite(Number(frontItem.price)) && Number(frontItem.price) > 0) {
        const frontLabel = root === 'NQ' ? 'Spot (Auto)' : 'Front Month';
        contracts.push({
            id: 'FRONT',
            label: frontLabel,
            price: Number(frontItem.price),
            prevClose: Number(frontItem.prevClose || frontItem.price),
            change: Number(frontItem.change || 0),
            changePercent: Number(frontItem.changePercent || 0),
            exchange: frontItem.exchange || exchange,
            marketState: frontItem.marketState || getExchangeScheduleState(exchange),
            unit: decimalsUnit,
            source: frontItem.source || exchange
        });
    }

    for (const f of sortedFutures) {
        if (root !== 'NQ' && contracts.length > 0 && contracts[0].id === 'FRONT'
            && Math.abs(f.price - contracts[0].price) < 0.0001
            && Math.abs(f.prevClose - contracts[0].prevClose) < 0.0001
            && sortedFutures[0]?.id === f.id) {
            contracts[0].label = f.label;
            contracts[0].id = f.id;
            continue;
        }
        contracts.push(f);
    }
    return contracts;
}

async function fetchYahooFuturesList(cacheKey, root, deliveryMonths, suffix, exchange, decimalsUnit, extraPrefixLabel = '', maxContracts = 6) {
    const now = Date.now();
    const cached = yahooFuturesContractsCache.get(cacheKey);
    if (cached && (now - cached.ts) < 420) {
        return cached.contracts;
    }

    const specs = getUpcomingYahooFutureSymbols(root, deliveryMonths, suffix, maxContracts);
    const settled = await Promise.allSettled(
        specs.map(async spec => {
            const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(spec.yahooSym)}?interval=1m&range=1d`;
            const r = await fetchWithTimeout(url, {
                headers: { 'User-Agent': UA, Accept: 'application/json' }
            }, 1500);
            if (!r.ok) return null;
            const j = await r.json();
            const meta = j?.chart?.result?.[0]?.meta;
            const price = Number(meta?.regularMarketPrice);
            if (!Number.isFinite(price) || price <= 0) return null;
            const prev = Number(meta.previousClose !== undefined ? meta.previousClose : meta.chartPreviousClose);
            const validPrev = Number.isFinite(prev) && prev > 0 ? prev : price;
            const chg = price - validPrev;
            const pct = validPrev > 0 ? (chg / validPrev) * 100 : 0;
            const mState = getExchangeScheduleState(exchange);
            return {
                id: spec.id,
                label: extraPrefixLabel ? `${spec.label} ${extraPrefixLabel}` : spec.label,
                price,
                prevClose: validPrev,
                change: chg,
                changePercent: pct,
                exchange,
                marketState: mState,
                unit: decimalsUnit,
                source: `${exchange} Futures`
            };
        })
    );

    const futuresList = settled
        .filter(r => r.status === 'fulfilled' && r.value)
        .map(r => r.value);

    if (futuresList.length > 0) {
        yahooFuturesContractsCache.set(cacheKey, { contracts: futuresList, ts: now });
        return futuresList;
    }
    return cached?.contracts || futuresList;
}

async function fetchYahooChart(symbol) {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1m&range=1d`;
    const r = await fetchWithTimeout(url, {
        headers: { 'User-Agent': UA, Accept: 'application/json' }
    }, 2500);
    if (!r.ok) throw new Error(`Yahoo HTTP ${r.status}`);
    const j = await r.json();
    const meta = j?.chart?.result?.[0]?.meta;
    if (!meta || !Number.isFinite(Number(meta.regularMarketPrice))) {
        throw new Error(`No Yahoo meta for ${symbol}`);
    }
    const price = Number(meta.regularMarketPrice);
    const prev = Number(meta.previousClose !== undefined ? meta.previousClose : meta.chartPreviousClose);
    const validPrev = Number.isFinite(prev) && prev > 0 ? prev : price;
    if (metalPrevCache[symbol]) {
        metalPrevCache[symbol] = { prevClose: validPrev, ts: Date.now() };
    }
    const change = price - validPrev;
    const changePercent = validPrev > 0 ? (change / validPrev) * 100 : 0;
    return { price, prevClose: validPrev, change, changePercent };
}

async function fetchTradingViewScanner(market, tickers, columns = ['close', 'change', 'change_abs', 'Bid', 'Ask']) {
    const cacheKey = `${market}:${tickers.length}`;
    const entry = tvScannerCache.get(cacheKey) || { map: new Map(), ts: 0, backoffUntil: 0 };
    const now = Date.now();
    const minIntervalMs = 450;
    if (now < entry.backoffUntil) {
        return entry.map;
    }
    if (entry.map.size > 0 && (now - entry.ts) < minIntervalMs) {
        return entry.map;
    }

    const r = await fetchWithTimeout(`https://scanner.tradingview.com/${market}/scan`, {
        method: 'POST',
        headers: { 'User-Agent': UA, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
            symbols: { tickers, query: { types: [] } },
            columns
        })
    }, 1500);
    if (r.status === 429 || r.status === 403) {
        entry.backoffUntil = now + 30000;
        tvScannerCache.set(cacheKey, entry);
        return entry.map;
    }
    if (!r.ok) throw new Error(`TV ${market} HTTP ${r.status}`);
    const j = await r.json();
    const map = new Map();
    for (const row of (j?.data || [])) {
        const d = row?.d;
        if (!Array.isArray(d)) continue;
        const close = Number(d[0]);
        const pct = Number(d[1]);
        const chgAbs = Number(d[2]);
        const bid = Number(d[3]);
        const ask = Number(d[4]);
        const price = (Number.isFinite(bid) && Number.isFinite(ask) && bid > 0 && ask > 0)
            ? (bid + ask) / 2
            : close;
        if (!Number.isFinite(price) || price <= 0) continue;
        const prevClose = Number.isFinite(close - chgAbs) && (close - chgAbs) > 0 ? (close - chgAbs) : null;
        const change = Number.isFinite(chgAbs) ? (prevClose ? price - prevClose : chgAbs) : (prevClose ? price - prevClose : null);
        const finalPct = (prevClose && change !== null) ? (change / prevClose) * 100 : (Number.isFinite(pct) ? pct : null);
        map.set(row.s, {
            price,
            prevClose,
            change,
            changePercent: finalPct
        });
    }
    if (map.size > 0) {
        tvScannerCache.set(cacheKey, { map, ts: now, backoffUntil: 0 });
        return map;
    }
    return entry.map;
}

async function fetchSwissquoteBbo(instrument) {
    const r = await fetchWithTimeout(`https://forex-data-feed.swissquote.com/public-quotes/bboquotes/instrument/${instrument}`, {
        headers: { 'User-Agent': UA, Accept: 'application/json', 'Cache-Control': 'no-cache' }
    }, 600);
    if (!r.ok) return null;
    const arr = await r.json();
    const prices = arr?.[0]?.spreadProfilePrices?.[0];
    const bid = Number(prices?.bid);
    const ask = Number(prices?.ask);
    if (Number.isFinite(bid) && Number.isFinite(ask) && bid > 0 && ask > 0) {
        return (bid + ask) / 2;
    }
    return null;
}

async function fetchGrowwIndex(exchange, segment, symbol) {
    const url = `https://groww.in/v1/api/stocks_data/v1/tr_live_indices/exchange/${exchange}/segment/${segment}/${encodeURIComponent(symbol)}/latest`;
    const r = await fetchWithTimeout(url, {
        headers: { 'User-Agent': UA, Accept: 'application/json' }
    }, 1800);
    if (!r.ok) throw new Error(`Groww index HTTP ${r.status}`);
    const d = await r.json();
    const price = toNum(d.value ?? d.indexIndicativePrice ?? d.close);
    if (!Number.isFinite(price) || price <= 0) throw new Error(`Invalid Groww price for ${symbol}`);
    const prevClose = Number.isFinite(toNum(d.close)) && toNum(d.close) > 0 ? toNum(d.close) : null;
    const change = Number.isFinite(toNum(d.dayChange)) ? toNum(d.dayChange) : (prevClose ? price - prevClose : null);
    const changePercent = Number.isFinite(toNum(d.dayChangePerc)) ? toNum(d.dayChangePerc) : (prevClose && change !== null ? (change / prevClose) * 100 : null);
    return {
        price,
        change,
        changePercent,
        prevClose,
        exchange,
        marketState: getExchangeScheduleState(exchange),
        source: exchange === 'BSE' ? 'BSE Feed' : 'NSE Feed'
    };
}

async function fetchBseOfficialSensex() {
    try {
        const r = await fetchWithTimeout('https://api.bseindia.com/RealTimeBseIndiaAPI/api/GetSensexData/w', {
            headers: {
                'User-Agent': UA,
                Accept: 'application/json',
                Referer: 'https://www.bseindia.com/',
                Origin: 'https://www.bseindia.com'
            }
        }, 1600);
        if (!r.ok) return null;
        const j = await r.json();
        const item = Array.isArray(j) ? j[0] : null;
        if (!item) return null;
        const price = toNum(item.ltp);
        if (!Number.isFinite(price) || price <= 0) return null;
        const prevClose = Number.isFinite(toNum(item.Prev_Close)) && toNum(item.Prev_Close) > 0 ? toNum(item.Prev_Close) : null;
        const change = Number.isFinite(toNum(item.chg)) ? toNum(item.chg) : (prevClose ? price - prevClose : 0);
        const changePercent = Number.isFinite(toNum(item.perchg)) ? toNum(item.perchg) : (prevClose ? (change / prevClose) * 100 : 0);
        return {
            price,
            change,
            changePercent,
            prevClose,
            exchange: 'BSE',
            marketState: getExchangeScheduleState('BSE'),
            source: 'BSE Official'
        };
    } catch {
        return null;
    }
}

async function fetchMcSensex() {
    const r = await fetchWithTimeout('https://priceapi.moneycontrol.com/pricefeed/notapplicable/inidicesindia/in%3BSEN', {
        headers: { 'User-Agent': UA, Accept: 'application/json' }
    }, 1800);
    if (!r.ok) throw new Error(`MC Sensex HTTP ${r.status}`);
    const j = await r.json();
    const d = j?.data;
    if (!d) throw new Error('Empty MC Sensex data');
    const price = toNum(d.pricecurrent);
    const prevClose = Number.isFinite(toNum(d.priceprevclose)) && toNum(d.priceprevclose) > 0 ? toNum(d.priceprevclose) : null;
    const change = Number.isFinite(toNum(d.pricechange)) ? toNum(d.pricechange) : (prevClose && Number.isFinite(price) ? price - prevClose : null);
    const changePercent = Number.isFinite(toNum(d.pricepercentchange)) ? toNum(d.pricepercentchange) : (prevClose && change !== null ? (change / prevClose) * 100 : null);
    const advances = Number.isFinite(toNum(d.adv)) ? Math.round(toNum(d.adv)) : null;
    const declines = Number.isFinite(toNum(d.decl)) ? Math.round(toNum(d.decl)) : null;
    return {
        index: Number.isFinite(price) && price > 0 ? {
            price,
            change,
            changePercent,
            prevClose,
            exchange: 'BSE',
            marketState: getExchangeScheduleState('BSE'),
            source: 'BSE Feed'
        } : null,
        breadth: (advances !== null && declines !== null) ? {
            advances,
            declines,
            unchanged: Math.max(0, 30 - advances - declines),
            total: 30,
            source: 'BSE SENSEX 30'
        } : null
    };
}

let cachedGiftNifty = { data: null, ts: 0 };
async function fetchGiftNifty() {
    const now = Date.now();
    if (cachedGiftNifty.data && (now - cachedGiftNifty.ts) < 350) {
        return cachedGiftNifty.data;
    }
    try {
        const r = await fetchWithTimeout(
            'https://appfeeds.moneycontrol.com/jsonapi/market/indices&format=json&ind_id=in;gsx',
            { headers: { 'User-Agent': UA, Accept: 'application/json', 'Cache-Control': 'no-cache' } },
            1800
        );
        if (!r.ok) return cachedGiftNifty.data;
        const j = await r.json();
        const idx = j?.indices;
        const price = toNum(idx?.lastprice);
        if (!Number.isFinite(price) || price <= 0) return cachedGiftNifty.data;
        const prevClose = Number.isFinite(toNum(idx?.prevclose)) && toNum(idx?.prevclose) > 0 ? toNum(idx.prevclose) : price;
        const change = Number.isFinite(toNum(idx?.change)) ? toNum(idx.change) : (price - prevClose);
        const changePercent = Number.isFinite(toNum(idx?.percentchange))
            ? toNum(idx.percentchange)
            : (prevClose > 0 ? (change / prevClose) * 100 : 0);
        const rawState = String(idx?.market_state || '').toUpperCase();
        const marketState = rawState === 'OPEN' || rawState === 'CLOSED'
            ? rawState
            : getExchangeScheduleState('GIFT_NIFTY');
        const result = {
            price,
            prevClose,
            change,
            changePercent,
            updatedTime: idx?.lastupdated || '',
            exchange: 'NSEIX',
            marketState,
            source: 'NSEIX GIFT Nifty'
        };
        cachedGiftNifty = { data: result, ts: now };
        return result;
    } catch {
        return cachedGiftNifty.data;
    }
}

// Non-blocking background fetcher for NSE Advance/Decline & Official NSE indices (never stalls 500ms live stream)
function triggerBackgroundNseBreadth() {
    const now = Date.now();
    if (cachedBreadth.inFlight || (now - cachedBreadth.ts) < 2500) return;

    cachedBreadth.inFlight = (async () => {
        try {
            const headers = {
                'User-Agent': UA,
                Accept: 'application/json',
                Referer: 'https://www.nseindia.com/market-data/decline'
            };
            const [decRes, idxRes] = await Promise.allSettled([
                fetchWithTimeout('https://www.nseindia.com/api/live-analysis-decline', { headers }, 3500),
                fetchWithTimeout('https://www.nseindia.com/api/allIndices', { headers }, 3500)
            ]);

            if (decRes.status === 'fulfilled' && decRes.value.ok) {
                const decJson = await decRes.value.json();
                const cnt = decJson?.decline?.count || decJson?.advance?.count;
                if (cnt) {
                    cachedBreadth.nseMarket = {
                        advances: Number(cnt.Advances ?? cnt.advances ?? 0),
                        declines: Number(cnt.Declines ?? cnt.declines ?? 0),
                        unchanged: Number(cnt.Unchange ?? cnt.unchanged ?? 0),
                        total: Number(cnt.Total ?? cnt.total ?? 0),
                        timestamp: decJson.timestamp || '',
                        source: 'nseindia.com/market-data/decline'
                    };
                }
            }
            if (idxRes.status === 'fulfilled' && idxRes.value.ok) {
                const idxJson = await idxRes.value.json();
                const nItem = Array.isArray(idxJson?.data) ? idxJson.data.find(x => x.index === 'NIFTY 50') : null;
                if (nItem) {
                    const p = toNum(nItem.last);
                    if (Number.isFinite(p)) {
                        cachedBreadth.nifty50Index = {
                            price: p,
                            change: toNum(nItem.variation) || 0,
                            changePercent: toNum(nItem.percentChange) || 0,
                            prevClose: toNum(nItem.previousClose),
                            source: 'NSE Live'
                        };
                    }
                    const adv = toNum(nItem.advances);
                    const dec = toNum(nItem.declines);
                    const unc = toNum(nItem.unchanged);
                    if (Number.isFinite(adv) && Number.isFinite(dec)) {
                        cachedBreadth.nifty50Breadth = {
                            advances: adv,
                            declines: dec,
                            unchanged: Number.isFinite(unc) ? unc : 0,
                            total: adv + dec + (Number.isFinite(unc) ? unc : 0),
                            source: 'NSE NIFTY 50'
                        };
                    }
                }
            }
        } catch {
            // keep last cached values
        } finally {
            cachedBreadth.ts = Date.now();
            cachedBreadth.inFlight = null;
        }
    })();
}

// Background fetcher for Global Indices (covers Yahoo fallback when TradingView global/scan rate-limits)
function triggerBackgroundExtraGlobal() {
    const now = Date.now();
    if (cachedExtraGlobal.inFlight || (now - cachedExtraGlobal.ts) < 1500) return;

    cachedExtraGlobal.inFlight = (async () => {
        try {
            const pairs = [
                ['gc', 'GC=F'],
                ['si', 'SI=F'],
                ['usdinr', 'INR=X'],
                ['twii', '^TWII'],
                ['sse3', '000003.SS'],
                ['nasdaq', '^IXIC'],
                ['hangseng', '^HSI'],
                ['banknifty', '^NSEBANK'],
                ['dji', '^DJI'],
                ['gspc', '^GSPC'],
                ['gdaxi', '^GDAXI'],
                ['n225', '^N225'],
                ['sse1', '000001.SS'],
                ['ks11', '^KS11']
            ];
            const settled = await Promise.allSettled(pairs.map(([, sym]) => fetchYahooChart(sym)));
            settled.forEach((res, idx) => {
                if (res.status === 'fulfilled' && res.value) {
                    const key = pairs[idx][0];
                    cachedExtraGlobal[key] = { ...res.value, source: 'Yahoo Finance' };
                }
            });
        } catch {
            // ignore
        } finally {
            cachedExtraGlobal.ts = Date.now();
            cachedExtraGlobal.inFlight = null;
        }
    })();
}

function applyMcxLiveParity(symKey, mcxItem, spotUsdItem, usdInrItem) {
    const mcxState = getExchangeScheduleState('MCX');
    const fxState = getExchangeScheduleState('FX_SPOT');
    const unit = symKey === 'GOLD' ? '₹/10g' : '₹/kg';
    const currentFactor = (spotUsdItem?.price > 0 && usdInrItem?.price > 0)
        ? (spotUsdItem.price * usdInrItem.price)
        : null;
    const state = mcxParityState[symKey];

    if (mcxItem && Number.isFinite(mcxItem.price) && mcxItem.price > 0) {
        const mcxChanged = !state.basePrice
            || Math.abs(mcxItem.price - state.basePrice) >= 0.01
            || (mcxItem.lastUpdRaw && mcxItem.lastUpdRaw !== state.lastUpd);

        if (mcxChanged) {
            state.basePrice = mcxItem.price;
            state.prevClose = mcxItem.prevClose;
            state.lastUpd = mcxItem.lastUpdRaw || '';
            state.baseFactor = currentFactor;
            state.updatedAt = Date.now();
        }

        // Serve official live MCX futures price & change directly when MCX is open
        if (mcxState === 'OPEN') {
            return {
                price: round2(mcxItem.price),
                prevClose: round2(mcxItem.prevClose),
                change: round2(mcxItem.change),
                changePercent: round2(mcxItem.changePercent),
                expiry: mcxItem.expiry,
                updatedTime: mcxItem.updatedTime,
                unit,
                exchange: 'MCX',
                marketState: 'OPEN',
                source: 'MCX Live'
            };
        }

        // MCX is closed: show exact MCX last traded close
        return {
            price: round2(mcxItem.price),
            prevClose: round2(mcxItem.prevClose),
            change: round2(mcxItem.change),
            changePercent: round2(mcxItem.changePercent),
            expiry: mcxItem.expiry,
            updatedTime: mcxItem.updatedTime,
            unit,
            exchange: 'MCX',
            marketState: 'CLOSED',
            source: 'MCX Closed (Last Traded)'
        };
    }

    // Fallback ONLY if MCX endpoint temporarily drops AND we have a calibrated MCX anchor
    if (state.basePrice && state.baseFactor && currentFactor) {
        const ratio = currentFactor / state.baseFactor;
        if (Number.isFinite(ratio) && Math.abs(ratio - 1) < 0.05) {
            const livePrice = round2(state.basePrice * ratio);
            const prevClose = round2(state.prevClose || state.basePrice);
            const change = round2(livePrice - prevClose);
            const changePercent = prevClose > 0 ? round2((change / prevClose) * 100) : null;
            return {
                price: livePrice,
                prevClose,
                change,
                changePercent,
                unit,
                exchange: 'MCX (Parity)',
                marketState: mcxState === 'OPEN' ? 'OPEN' : fxState,
                source: 'MCX Calibrated Parity'
            };
        }
    }

    // Cold-start fallback if MCX was completely unreachable: apply India customs + GST parity (~1.092)
    if (spotUsdItem?.price > 0 && usdInrItem?.price > 0) {
        const gramsFactor = symKey === 'GOLD' ? (10 / 31.1034768) : (1000 / 31.1034768);
        const indiaDutyMultiplier = 1.092;
        const price = round2(spotUsdItem.price * usdInrItem.price * gramsFactor * indiaDutyMultiplier);
        const prev = round2((spotUsdItem.prevClose || spotUsdItem.price) * (usdInrItem.prevClose || usdInrItem.price) * gramsFactor * indiaDutyMultiplier);
        const change = round2(price - prev);
        const changePercent = prev > 0 ? round2((change / prev) * 100) : null;
        return {
            price,
            prevClose: prev,
            change,
            changePercent,
            unit,
            exchange: 'COMEX/INR Parity',
            marketState: fxState,
            source: 'COMEX Landed Parity'
        };
    }

    return null;
}

function decorateWithExchange(item, exchangeCode, fallbackSource = '') {
    if (!item || !Number.isFinite(Number(item.price)) || Number(item.price) <= 0) return null;
    return {
        ...item,
        exchange: item.exchange || exchangeCode,
        marketState: item.marketState || getExchangeScheduleState(exchangeCode),
        source: item.source || fallbackSource
    };
}

export async function getLiveMarketSnapshot() {
    if (cachedPayload && (Date.now() - cachedAt) < 150) {
        return cachedPayload;
    }

    triggerBackgroundNseBreadth();
    triggerBackgroundExtraGlobal();

    const [
        growwNiftyRes,
        growwBankNiftyRes,
        growwSensexRes,
        niftyFutRes,
        bankNiftyFutRes,
        sensexFutRes,
        bseOfficialRes,
        mcSensexRes,
        mcGiftNiftyRes,
        mcxGoldAllRes,
        mcxSilverAllRes,
        tvForexRes,
        tvFuturesRes,
        tvGlobalRes,
        comexGoldFutRes,
        comexSilverFutRes,
        nqFutRes
    ] = await Promise.allSettled([
        fetchGrowwIndex('NSE', 'CASH', 'NIFTY'),
        fetchGrowwIndex('NSE', 'CASH', 'BANKNIFTY'),
        fetchGrowwIndex('BSE', 'CASH', '1'),
        fetchGrowwIndexFutures('nifty', 'NSE'),
        fetchGrowwIndexFutures('nifty-bank', 'NSE'),
        fetchGrowwIndexFutures('sp-bse-sensex', 'BSE'),
        fetchBseOfficialSensex(),
        fetchMcSensex(),
        fetchGiftNifty(),
        fetchMcxAllContracts('GOLD'),
        fetchMcxAllContracts('SILVER'),
        fetchTradingViewScanner('forex', ['FX_IDC:USDINR']),
        fetchTradingViewScanner('futures', ['COMEX:GC1!', 'COMEX:SI1!'], ['close', 'change', 'change_abs']),
        fetchTradingViewScanner('global', [
            'NSE:NIFTY', 'BSE:SENSEX', 'NSE:BANKNIFTY',
            'NASDAQ:IXIC', 'DJ:DJI', 'SP:SPX', 'XETR:DAX',
            'TVC:NI225', 'HSI:HSI', 'SSE:000001', 'KRX:KOSPI'
        ], ['close', 'change', 'change_abs']),
        fetchYahooFuturesList('comex_gold', 'GC', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 'CMX', 'COMEX', '$/oz', '', 6),
        fetchYahooFuturesList('comex_silver', 'SI', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 'CMX', 'COMEX', '$/oz', '', 6),
        fetchYahooFuturesList('cme_nq', 'NQ', [3, 6, 9, 12], 'CME', 'NASDAQ', '', 'Fut', 4)
    ]);

    const tvForex = tvForexRes.status === 'fulfilled' ? tvForexRes.value : new Map();
    const tvFutures = tvFuturesRes.status === 'fulfilled' ? tvFuturesRes.value : new Map();
    const tvGlobal = tvGlobalRes.status === 'fulfilled' ? tvGlobalRes.value : new Map();
    const bseOfficial = bseOfficialRes.status === 'fulfilled' ? bseOfficialRes.value : null;
    const mcSensexData = mcSensexRes.status === 'fulfilled' ? mcSensexRes.value : {};
    const giftnifty = mcGiftNiftyRes.status === 'fulfilled'
        ? (mcGiftNiftyRes.value || cachedPayload?.giftnifty || null)
        : (cachedPayload?.giftnifty || null);
    const fxMarketState = getExchangeScheduleState('FX_SPOT');

    // 1. USD / INR (DOLLAR) — Official FX_IDC Interbank Rate + Yahoo INR=X fallback
    const fxRate = tvForex.get('FX_IDC:USDINR') || cachedExtraGlobal.usdinr || null;
    let usdInr = fxRate
        ? { ...fxRate, symbol: 'INR=X', currency: 'INR', exchange: 'FX', marketState: fxMarketState, source: tvForex.get('FX_IDC:USDINR') ? 'FX Interbank' : 'Yahoo FX' }
        : (cachedPayload?.usdInr || null);

    // 2. GOLD ($ USD) & SILVER ($ USD) — Official COMEX Futures (COMEX:GC1! / Yahoo GC=F, SI1! / SI=F)
    const comexGc = tvFutures.get('COMEX:GC1!') || null;
    const comexSi = tvFutures.get('COMEX:SI1!') || null;

    let goldUsd = null;
    if (comexGc) {
        goldUsd = { ...comexGc, currency: 'USD', symbol: 'GC=F', unit: '$/oz', exchange: 'COMEX', marketState: fxMarketState, source: 'COMEX Live' };
    } else if (cachedExtraGlobal.gc) {
        goldUsd = { ...cachedExtraGlobal.gc, currency: 'USD', symbol: 'GC=F', unit: '$/oz', exchange: 'COMEX', marketState: fxMarketState, source: 'COMEX Yahoo' };
    } else if (cachedPayload?.goldUsd?.symbol === 'GC=F' && String(cachedPayload?.goldUsd?.source || '').includes('COMEX')) {
        goldUsd = cachedPayload.goldUsd;
    }

    let silverUsd = null;
    if (comexSi) {
        silverUsd = { ...comexSi, currency: 'USD', symbol: 'SI=F', unit: '$/oz', exchange: 'COMEX', marketState: fxMarketState, source: 'COMEX Live' };
    } else if (cachedExtraGlobal.si) {
        silverUsd = { ...cachedExtraGlobal.si, currency: 'USD', symbol: 'SI=F', unit: '$/oz', exchange: 'COMEX', marketState: fxMarketState, source: 'COMEX Yahoo' };
    } else if (cachedPayload?.silverUsd?.symbol === 'SI=F' && String(cachedPayload?.silverUsd?.source || '').includes('COMEX')) {
        silverUsd = cachedPayload.silverUsd;
    }

    // 3. NIFTY 50 & SENSEX (Groww real-time primary, Official NSE / BSE / Moneycontrol fallbacks before delayed feeds)
    let nifty = growwNiftyRes.status === 'fulfilled'
        ? growwNiftyRes.value
        : (cachedBreadth.nifty50Index
            ? decorateWithExchange(cachedBreadth.nifty50Index, 'NSE', 'NSE Feed')
            : (tvGlobal.get('NSE:NIFTY') ? decorateWithExchange(tvGlobal.get('NSE:NIFTY'), 'NSE', 'TradingView NSE') : null));

    let sensex = growwSensexRes.status === 'fulfilled'
        ? growwSensexRes.value
        : (bseOfficial || mcSensexData.index || (tvGlobal.get('BSE:SENSEX') ? decorateWithExchange(tvGlobal.get('BSE:SENSEX'), 'BSE', 'TradingView BSE') : null));

    // 4. NASDAQ, HANG SENG & BANK NIFTY (TradingView primary + Yahoo background/cold-start fallback)
    let nasdaq = tvGlobal.get('NASDAQ:IXIC')
        ? decorateWithExchange(tvGlobal.get('NASDAQ:IXIC'), 'NASDAQ', 'NASDAQ Feed')
        : (cachedExtraGlobal.nasdaq
            ? decorateWithExchange(cachedExtraGlobal.nasdaq, 'NASDAQ', 'Yahoo NASDAQ')
            : (cachedPayload?.nasdaq || null));
    let hangseng = tvGlobal.get('HSI:HSI')
        ? decorateWithExchange(tvGlobal.get('HSI:HSI'), 'HKEX', 'HKEX Feed')
        : (cachedExtraGlobal.hangseng
            ? decorateWithExchange(cachedExtraGlobal.hangseng, 'HKEX', 'Yahoo HKEX')
            : (cachedPayload?.hangseng || null));
    let banknifty = growwBankNiftyRes.status === 'fulfilled'
        ? growwBankNiftyRes.value
        : (tvGlobal.get('NSE:BANKNIFTY')
            ? decorateWithExchange(tvGlobal.get('NSE:BANKNIFTY'), 'NSE', 'NSE Feed')
            : (cachedExtraGlobal.banknifty
                ? decorateWithExchange(cachedExtraGlobal.banknifty, 'NSE', 'Yahoo NSE')
                : (cachedPayload?.banknifty || cachedPayload?.globalIndices?.['^NSEBANK'] || null)));

    // Last-resort Yahoo fallbacks ONLY on cold start if primary sources failed
    const fallbacks = [];
    if (!usdInr) {
        fallbacks.push(fetchYahooChart('INR=X').then(d => { usdInr = { ...d, symbol: 'INR=X', currency: 'INR', exchange: 'FX', marketState: fxMarketState, source: 'Yahoo FX' }; }).catch(() => {}));
    }
    if (!goldUsd) {
        fallbacks.push(fetchYahooChart('GC=F').then(d => { goldUsd = { ...d, currency: 'USD', symbol: 'GC=F', unit: '$/oz', exchange: 'COMEX', marketState: fxMarketState, source: 'COMEX Yahoo' }; }).catch(() => {}));
    }
    if (!silverUsd) {
        fallbacks.push(fetchYahooChart('SI=F').then(d => { silverUsd = { ...d, currency: 'USD', symbol: 'SI=F', unit: '$/oz', exchange: 'COMEX', marketState: fxMarketState, source: 'COMEX Yahoo' }; }).catch(() => {}));
    }
    if (!nifty) {
        fallbacks.push(fetchYahooChart('^NSEI').then(d => { nifty = decorateWithExchange(d, 'NSE', 'Yahoo NSE'); }).catch(() => {}));
    }
    if (!sensex) {
        fallbacks.push(fetchYahooChart('^BSESN').then(d => { sensex = decorateWithExchange(d, 'BSE', 'Yahoo BSE'); }).catch(() => {}));
    }
    if (!nasdaq) {
        fallbacks.push(fetchYahooChart('^IXIC').then(d => {
            cachedExtraGlobal.nasdaq = d;
            nasdaq = decorateWithExchange(d, 'NASDAQ', 'Yahoo NASDAQ');
        }).catch(() => {}));
    }
    if (!hangseng) {
        fallbacks.push(fetchYahooChart('^HSI').then(d => {
            cachedExtraGlobal.hangseng = d;
            hangseng = decorateWithExchange(d, 'HKEX', 'Yahoo HKEX');
        }).catch(() => {}));
    }
    if (!banknifty) {
        fallbacks.push(fetchYahooChart('^NSEBANK').then(d => {
            cachedExtraGlobal.banknifty = d;
            banknifty = decorateWithExchange(d, 'NSE', 'Yahoo NSE');
        }).catch(() => {}));
    }
    if (fallbacks.length > 0) {
        await Promise.allSettled(fallbacks);
    }

    // 5. GOLD /10g (INR) & SILVER /1kg (INR) + Multi-Expiry Contracts
    const mcxGoldContracts = mcxGoldAllRes.status === 'fulfilled' ? mcxGoldAllRes.value : [];
    const mcxSilverContracts = mcxSilverAllRes.status === 'fulfilled' ? mcxSilverAllRes.value : [];
    const mcxGold = mcxGoldContracts[0] || null;
    const mcxSilver = mcxSilverContracts[0] || null;

    let gold = applyMcxLiveParity('GOLD', mcxGold, goldUsd, usdInr);
    let silver = applyMcxLiveParity('SILVER', mcxSilver, silverUsd, usdInr);

    // Build COMEX Gold/Silver & NASDAQ Futures contracts cleanly from parallel fetches
    const comexGoldContracts = mergeFrontIntoYahooContracts(
        goldUsd,
        comexGoldFutRes.status === 'fulfilled' ? comexGoldFutRes.value : [],
        'GC', 'COMEX', '$/oz'
    );
    const comexSilverContracts = mergeFrontIntoYahooContracts(
        silverUsd,
        comexSilverFutRes.status === 'fulfilled' ? comexSilverFutRes.value : [],
        'SI', 'COMEX', '$/oz'
    );
    const nqContracts = mergeFrontIntoYahooContracts(
        nasdaq,
        nqFutRes.status === 'fulfilled' ? nqFutRes.value : [],
        'NQ', 'NASDAQ', ''
    );

    if (goldUsd && comexGoldContracts.length > 0) {
        goldUsd = { ...goldUsd, contracts: comexGoldContracts };
    }
    if (silverUsd && comexSilverContracts.length > 0) {
        silverUsd = { ...silverUsd, contracts: comexSilverContracts };
    }
    if (nasdaq && nqContracts.length > 0) {
        nasdaq = { ...nasdaq, contracts: nqContracts };
    }

    if (gold) {
        gold = {
            ...gold,
            ...(mcxGoldContracts.length > 0 ? { contracts: mcxGoldContracts } : {}),
            ...(goldUsd ? { usd: goldUsd } : {})
        };
    }
    if (silver) {
        silver = {
            ...silver,
            ...(mcxSilverContracts.length > 0 ? { contracts: mcxSilverContracts } : {}),
            ...(silverUsd ? { usd: silverUsd } : {})
        };
    }

    const buildIndexWithFutures = (spotItem, futuresRes) => {
        if (!spotItem) return null;
        const todayIso = getIstTodayIso();
        const deriv = futuresRes?.status === 'fulfilled' && futuresRes.value && typeof futuresRes.value === 'object'
            ? futuresRes.value
            : { futures: [], expiryDates: [] };
        const futList = Array.isArray(deriv.futures) ? deriv.futures : [];
        const expDates = (Array.isArray(deriv.expiryDates) ? deriv.expiryDates : [])
            .filter(iso => String(iso) >= todayIso)
            .sort((a, b) => String(a).localeCompare(String(b)));
        if (futList.length === 0 && expDates.length === 0) return spotItem;

        const futByIso = new Map();
        futList.forEach(f => {
            const key = f.expiry || f.id;
            if (key) futByIso.set(key, f);
        });

        const contracts = [
            {
                id: 'SPOT',
                label: 'Spot (Auto)',
                price: spotItem.price,
                prevClose: spotItem.prevClose,
                change: spotItem.change,
                changePercent: spotItem.changePercent,
                exchange: spotItem.exchange,
                marketState: spotItem.marketState,
                source: spotItem.source
            }
        ];

        const seenDates = new Set();
        expDates.forEach(iso => {
            seenDates.add(iso);
            const fut = futByIso.get(iso);
            if (fut) {
                contracts.push(fut);
            } else {
                contracts.push({
                    id: iso,
                    label: iso,
                    expiry: iso,
                    price: spotItem.price,
                    prevClose: spotItem.prevClose,
                    change: spotItem.change,
                    changePercent: spotItem.changePercent,
                    exchange: spotItem.exchange,
                    marketState: spotItem.marketState,
                    source: spotItem.source
                });
            }
        });

        futList.forEach(f => {
            const key = f.expiry || f.id;
            if (!seenDates.has(key)) contracts.push(f);
        });

        return { ...spotItem, contracts };
    };

    nifty = buildIndexWithFutures(nifty, niftyFutRes);
    sensex = buildIndexWithFutures(sensex, sensexFutRes);
    banknifty = buildIndexWithFutures(banknifty, bankNiftyFutRes);

    const todayIsoGift = getIstTodayIso();
    const niftyExpDates = (niftyFutRes?.status === 'fulfilled' && Array.isArray(niftyFutRes.value?.expiryDates))
        ? niftyFutRes.value.expiryDates.filter(iso => String(iso) >= todayIsoGift).sort((a, b) => String(a).localeCompare(String(b)))
        : [];
    let giftNiftyFinal = giftnifty;
    if (giftNiftyFinal && niftyExpDates.length > 0) {
        giftNiftyFinal = {
            ...giftNiftyFinal,
            contracts: [
                {
                    id: 'SPOT',
                    label: 'Spot (Auto)',
                    price: giftNiftyFinal.price,
                    prevClose: giftNiftyFinal.prevClose,
                    change: giftNiftyFinal.change,
                    changePercent: giftNiftyFinal.changePercent,
                    exchange: giftNiftyFinal.exchange,
                    marketState: giftNiftyFinal.marketState,
                    source: giftNiftyFinal.source
                },
                ...niftyExpDates.map(iso => ({
                    id: iso,
                    label: iso,
                    expiry: iso,
                    price: giftNiftyFinal.price,
                    prevClose: giftNiftyFinal.prevClose,
                    change: giftNiftyFinal.change,
                    changePercent: giftNiftyFinal.changePercent,
                    exchange: giftNiftyFinal.exchange,
                    marketState: giftNiftyFinal.marketState,
                    source: giftNiftyFinal.source
                }))
            ]
        };
    }

    const hkexExps = getUpcomingHkexExpiries(4);
    if (hangseng && hkexExps.length > 0) {
        hangseng = {
            ...hangseng,
            contracts: [
                {
                    id: 'SPOT',
                    label: 'Spot (Auto)',
                    price: hangseng.price,
                    prevClose: hangseng.prevClose,
                    change: hangseng.change,
                    changePercent: hangseng.changePercent,
                    exchange: hangseng.exchange,
                    marketState: hangseng.marketState,
                    source: hangseng.source
                },
                ...hkexExps.map(iso => ({
                    id: iso,
                    label: iso,
                    expiry: iso,
                    price: hangseng.price,
                    prevClose: hangseng.prevClose,
                    change: hangseng.change,
                    changePercent: hangseng.changePercent,
                    exchange: hangseng.exchange,
                    marketState: hangseng.marketState,
                    source: hangseng.source
                }))
            ]
        };
    }

    // 6. All Global Indices Live Map
    const globalIndices = {
        '^NSEBANK': banknifty,
        'GIFTNIFTY': giftNiftyFinal,
        '^DJI': decorateWithExchange(tvGlobal.get('DJ:DJI') || cachedExtraGlobal.dji, 'US', 'NYSE/US Feed'),
        '^GSPC': decorateWithExchange(tvGlobal.get('SP:SPX') || cachedExtraGlobal.gspc, 'US', 'US Feed'),
        '^IXIC': nasdaq,
        '^GDAXI': decorateWithExchange(tvGlobal.get('XETR:DAX') || cachedExtraGlobal.gdaxi, 'XETRA', 'XETRA Feed'),
        '^N225': decorateWithExchange(tvGlobal.get('TVC:NI225') || cachedExtraGlobal.n225, 'TSE', 'TSE Feed'),
        '^HSI': hangseng,
        '000001.SS': decorateWithExchange(tvGlobal.get('SSE:000001') || cachedExtraGlobal.sse1, 'SSE', 'SSE Feed'),
        '000003.SS': decorateWithExchange(cachedExtraGlobal.sse3, 'SSE', 'Yahoo SSE'),
        '^TWII': decorateWithExchange(cachedExtraGlobal.twii, 'TWSE', 'Yahoo TWSE'),
        '^KS11': decorateWithExchange(tvGlobal.get('KRX:KOSPI') || cachedExtraGlobal.ks11, 'KRX', 'KRX Feed')
    };

    const payload = {
        nifty,
        sensex,
        banknifty,
        giftnifty: giftNiftyFinal,
        gold,
        silver,
        goldUsd,
        silverUsd,
        usdInr,
        nasdaq,
        hangseng,
        globalIndices,
        exchangeStates: {
            NSE: getExchangeScheduleState('NSE'),
            BSE: getExchangeScheduleState('BSE'),
            GIFT_NIFTY: getExchangeScheduleState('GIFT_NIFTY'),
            MCX: getExchangeScheduleState('MCX'),
            FX: fxMarketState,
            NASDAQ: getExchangeScheduleState('NASDAQ'),
            HKEX: getExchangeScheduleState('HKEX')
        },
        breadth: {
            nseMarket: cachedBreadth.nseMarket || null,
            sensex30: mcSensexData.breadth || cachedPayload?.breadth?.sensex30 || null,
            nifty50: cachedBreadth.nifty50Breadth || null
        },
        updatedAt: new Date().toISOString()
    };

    cachedPayload = payload;
    cachedAt = Date.now();
    return payload;
}

export default async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Cache-Control', 'no-store, max-age=0');

    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }

    const payload = await getLiveMarketSnapshot();
    return res.status(200).json(payload);
}

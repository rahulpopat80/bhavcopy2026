// Serverless Endpoint: /api/option-chain
// Live Option Chain (400ms cache for 2x/s UI polling) for:
// - Indices: NIFTY, BANKNIFTY, SENSEX, GIFTNIFTY, FINNIFTY, MIDCPNIFTY, BANKEX
// - Commodities: GOLD (GLD + MCX INR), SILVER (SLV + MCX INR)
// - All NSE F&O Stocks & Custom Stock Search via Groww Search + Live Quotes

import { getLiveMarketSnapshot } from './live-market.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const GROWW_INDEX_SLUGS = {
    NIFTY: 'nifty',
    BANKNIFTY: 'nifty-bank',
    FINNIFTY: 'nifty-financial-services',
    MIDCPNIFTY: 'nifty-midcap-select',
    SENSEX: 'sp-bse-sensex',
    BANKEX: 'sp-bse-bankex'
};

const CORE_INDICES = [
    { symbol: 'NIFTY', name: 'NIFTY 50 Index', category: 'INDEX' },
    { symbol: 'BANKNIFTY', name: 'BANK NIFTY Index', category: 'INDEX' },
    { symbol: 'SENSEX', name: 'BSE SENSEX Index', category: 'INDEX' },
    { symbol: 'GIFTNIFTY', name: 'GIFT NIFTY (NSEIX)', category: 'INDEX' },
    { symbol: 'FINNIFTY', name: 'FINNIFTY Index', category: 'INDEX' },
    { symbol: 'MIDCPNIFTY', name: 'MIDCAP NIFTY Index', category: 'INDEX' },
    { symbol: 'BANKEX', name: 'BSE BANKEX Index', category: 'INDEX' },
    { symbol: 'NASDAQ', name: 'NASDAQ 100 Options (^NDX)', category: 'INDEX' },
    { symbol: 'HANGSENG', name: 'HANG SENG Proxy Options (EWH)', category: 'INDEX' }
];

const CORE_COMMODITIES = [
    { symbol: 'GOLD', name: 'GOLD Options (COMEX/GLD + MCX ₹)', category: 'COMMODITY' },
    { symbol: 'SILVER', name: 'SILVER Options (COMEX/SLV + MCX ₹)', category: 'COMMODITY' }
];

// Complete active NSE F&O Stock Universe
const FNO_STOCKS = [
    'AARTIIND', 'ABB', 'ABBOTINDIA', 'ABCAPITAL', 'ABFRL', 'ACC', 'ADANIENSOL', 'ADANIENT',
    'ADANIGREEN', 'ADANIPORTS', 'ALKEM', 'AMBUJACEM', 'ANGELONE', 'APLAPOLLO', 'APOLLOHOSP',
    'APOLLOTYRE', 'ASHOKLEY', 'ASIANPAINT', 'ASTRAL', 'ATGL', 'AUBANK', 'AUROPHARMA', 'AXISBANK',
    'BAJAJ-AUTO', 'BAJAJFINSV', 'BAJFINANCE', 'BALKRISIND', 'BANDHANBNK', 'BANKBARODA', 'BANKINDIA',
    'BEL', 'BERGEPAINT', 'BHARATFORG', 'BHARTIARTL', 'BHEL', 'BIOCON', 'BOSCHLTD', 'BPCL',
    'BRITANNIA', 'BSE', 'BSOFT', 'CAMS', 'CANBK', 'CANFINHOME', 'CDSL', 'CESC', 'CGPOWER',
    'CHAMBLFERT', 'CHOLAFIN', 'CIPLA', 'COALINDIA', 'COFORGE', 'COLPAL', 'CONCOR', 'COROMANDEL',
    'CROMPTON', 'CUB', 'CUMMINSIND', 'CYIENT', 'DABUR', 'DALBHARAT', 'DEEPAKNTR', 'DELHIVERY',
    'DIVISLAB', 'DIXON', 'DLF', 'DMART', 'DRREDDY', 'EICHERMOT', 'ESCORTS', 'EXIDEIND',
    'FEDERALBNK', 'GAIL', 'GLENMARK', 'GMRAIRPORT', 'GNFC', 'GODREJCP', 'GODREJPROP', 'GRANULES',
    'GRASIM', 'GUJGASLTD', 'HAL', 'HAVELLS', 'HCLTECH', 'HDFCAMC', 'HDFCBANK', 'HDFCLIFE',
    'HEROMOTOCO', 'HFCL', 'HINDALCO', 'HINDCOPPER', 'HINDPETRO', 'HINDUNILVR', 'HUDCO',
    'ICICIBANK', 'ICICIGI', 'ICICIPRULI', 'IDEA', 'IDFCFIRSTB', 'IEX', 'IGL', 'IIFL', 'INDHOTEL',
    'INDIAMART', 'INDIANB', 'INDIGO', 'INDUSINDBK', 'INDUSTOWER', 'INFY', 'IOC', 'IPCALAB',
    'IRB', 'IRCTC', 'IREDA', 'IRFC', 'ITC', 'JINDALSTEL', 'JIOFIN', 'JKCEMENT', 'JSL',
    'JSWENERGY', 'JSWSTEEL', 'JUBLFOOD', 'KALYANKJIL', 'KEI', 'KOTAKBANK', 'KPITTECH',
    'LALPATHLAB', 'LAURUSLABS', 'LICHSGFIN', 'LICI', 'LODHA', 'LT', 'LTF', 'LTIM', 'LTTS',
    'LUPIN', 'M&M', 'M&MFIN', 'MANAPPURAM', 'MARICO', 'MARUTI', 'MAXHEALTH', 'MCX', 'METROPOLIS',
    'MFSL', 'MGL', 'MOTHERSON', 'MPHASIS', 'MRF', 'MUTHOOTFIN', 'NATIONALUM', 'NAUKRI',
    'NAVINFLUOR', 'NBCC', 'NCC', 'NESTLEIND', 'NHPC', 'NMDC', 'NTPC', 'NYKAA', 'OBEROIRLTY',
    'OFSS', 'OIL', 'ONGC', 'PAGEIND', 'PATANJALI', 'PAYTM', 'PEL', 'PERSISTENT', 'PETRONET',
    'PFC', 'PIDILITIND', 'PIIND', 'PNB', 'POLYCAB', 'POONAWALLA', 'POWERGRID', 'PRESTIGE',
    'PVRINOX', 'RAMCOCEM', 'RBLBANK', 'RECLTD', 'RELIANCE', 'SAIL', 'SBICARD', 'SBILIFE',
    'SBIN', 'SHREECEM', 'SHRIRAMFIN', 'SIEMENS', 'SJVN', 'SOLARINDS', 'SONACOMS', 'SRF',
    'SUNPHARMA', 'SUNTV', 'SUPREMEIND', 'SYNGENE', 'TATACHEM', 'TATACOMM', 'TATACONSUM',
    'TATAELXSI', 'TATAMOTORS', 'TATAPOWER', 'TATASTEEL', 'TATATECH', 'TCS', 'TECHM', 'TIINDIA',
    'TITAGARH', 'TITAN', 'TORNTPHARM', 'TORNTPOWER', 'TRENT', 'TVSMOTOR', 'UBL', 'ULTRACEMCO',
    'UNIONBANK', 'UNITDSPR', 'UPL', 'VBL', 'VEDL', 'VOLTAS', 'WIPRO', 'YESBANK', 'ZOMATO', 'ZYDUSLIFE'
].map(sym => ({ symbol: sym, name: `${sym} (NSE F&O)`, category: 'STOCK' }));

// Pre-seeded popular stock slugs + dynamic runtime cache
const stockSlugCache = new Map([
    ['RELIANCE', { searchId: 'reliance-industries-ltd', title: 'Reliance Industries Ltd' }],
    ['TCS', { searchId: 'tata-consultancy-services-ltd', title: 'Tata Consultancy Services Ltd' }],
    ['HDFCBANK', { searchId: 'hdfc-bank-ltd', title: 'HDFC Bank Ltd' }],
    ['INFY', { searchId: 'infosys-ltd', title: 'Infosys Ltd' }],
    ['SBIN', { searchId: 'state-bank-of-india', title: 'State Bank of India' }],
    ['ICICIBANK', { searchId: 'icici-bank-ltd', title: 'ICICI Bank Ltd' }],
    ['TATAMOTORS', { searchId: 'tata-motors-ltd', title: 'Tata Motors Ltd' }],
    ['TATASTEEL', { searchId: 'tata-steel-ltd', title: 'Tata Steel Ltd' }],
    ['ITC', { searchId: 'itc-ltd', title: 'ITC Ltd' }],
    ['BHARTIARTL', { searchId: 'bharti-airtel-ltd', title: 'Bharti Airtel Ltd' }],
    ['BAJFINANCE', { searchId: 'bajaj-finance-ltd', title: 'Bajaj Finance Ltd' }],
    ['ADANIENT', { searchId: 'adani-enterprises-ltd', title: 'Adani Enterprises Ltd' }],
    ['LT', { searchId: 'larsen-toubro-ltd', title: 'Larsen & Toubro Ltd' }],
    ['AXISBANK', { searchId: 'axis-bank-ltd', title: 'Axis Bank Ltd' }],
    ['KOTAKBANK', { searchId: 'kotak-mahindra-bank-ltd', title: 'Kotak Mahindra Bank Ltd' }],
    ['SUNPHARMA', { searchId: 'sun-pharmaceutical-industries-ltd', title: 'Sun Pharmaceutical Industries Ltd' }]
]);

// Short-lived per-symbol/expiry/mode micro-cache (400ms) for 2x/s (500ms) polling
const chainCache = new Map();

// Cached Yahoo Finance Session (Cookie + Crumb)
let yahooSession = { cookie: '', crumb: '', ts: 0 };

async function fetchWithTimeout(url, options = {}, timeoutMs = 4500) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, { ...options, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

function toNum(val) {
    if (val === null || val === undefined || val === '') return 0;
    const n = parseFloat(String(val).replace(/,/g, ''));
    return Number.isFinite(n) ? n : 0;
}

function normCdf(x) {
    const a1 = 0.254829592, a2 = -0.284496736, a3 = 1.421413741, a4 = -1.453152027, a5 = 1.061405429, p = 0.3275911;
    const sign = x < 0 ? -1 : 1;
    const ax = Math.abs(x) / Math.SQRT2;
    const t = 1 / (1 + p * ax);
    const y = 1 - (((((a5 * t + a4) * t) + a3) * t + a2) * t + a1) * t * Math.exp(-ax * ax);
    return 0.5 * (1 + sign * y);
}

function bsPrice(S, K, T, r, sigma, isCall) {
    if (S <= 0 || K <= 0 || T <= 0 || sigma <= 0) return 0;
    const sqrtT = Math.sqrt(T);
    const d1 = (Math.log(S / K) + (r + 0.5 * sigma * sigma) * T) / (sigma * sqrtT);
    const d2 = d1 - sigma * sqrtT;
    if (isCall) return S * normCdf(d1) - K * Math.exp(-r * T) * normCdf(d2);
    return K * Math.exp(-r * T) * normCdf(-d2) - S * normCdf(-d1);
}

function approxImpliedVol(S, K, T, marketPrice, isCall) {
    if (!Number.isFinite(S) || !Number.isFinite(K) || !Number.isFinite(marketPrice) || S <= 0 || K <= 0 || marketPrice <= 0) {
        return 0;
    }
    const r = 0.068;
    const timeYr = Math.max(1 / 365, T);
    const intrinsic = isCall ? Math.max(0, S - K * Math.exp(-r * timeYr)) : Math.max(0, K * Math.exp(-r * timeYr) - S);
    if (marketPrice <= intrinsic * 1.001) return 0;

    let lo = 0.02;
    let hi = 2.5;
    for (let iter = 0; iter < 18; iter++) {
        const mid = 0.5 * (lo + hi);
        const val = bsPrice(S, K, timeYr, r, mid, isCall);
        if (val > marketPrice) hi = mid;
        else lo = mid;
    }
    return Number((0.5 * (lo + hi) * 100).toFixed(1));
}

function getDaysToExpiryYr(expiryStr) {
    const ts = Date.parse(expiryStr);
    if (!Number.isFinite(ts)) return 7 / 365;
    const diffMs = Math.max(86400000 * 0.5, ts - Date.now());
    return diffMs / (365 * 86400000);
}

function buildOptionSummaryAndRows(sortedRows, spotPrice, fullChain = false) {
    if (!sortedRows || sortedRows.length === 0) {
        throw new Error('Empty option chain rows');
    }

    let atmIdx = 0;
    if (Number.isFinite(spotPrice) && spotPrice > 0) {
        let bestDiff = Infinity;
        for (let i = 0; i < sortedRows.length; i++) {
            const diff = Math.abs(sortedRows[i].strike - spotPrice);
            if (diff < bestDiff) {
                bestDiff = diff;
                atmIdx = i;
            }
        }
    } else {
        let bestDiff = Infinity;
        for (let i = 0; i < sortedRows.length; i++) {
            const row = sortedRows[i];
            if (row.ceLtp > 0 && row.peLtp > 0) {
                const diff = Math.abs(row.ceLtp - row.peLtp);
                if (diff < bestDiff) {
                    bestDiff = diff;
                    atmIdx = i;
                }
            }
        }
    }

    const atmRow = sortedRows[atmIdx];
    const belowAtm = sortedRows.slice(Math.max(0, atmIdx - 5), atmIdx);
    const aboveAtm = sortedRows.slice(atmIdx + 1, atmIdx + 6);

    const callItm5Vol = belowAtm.reduce((sum, r) => sum + r.ceVolume, 0);
    const callOtm5Vol = aboveAtm.reduce((sum, r) => sum + r.ceVolume, 0);
    const putItm5Vol = aboveAtm.reduce((sum, r) => sum + r.peVolume, 0);
    const putOtm5Vol = belowAtm.reduce((sum, r) => sum + r.peVolume, 0);

    const callItm5Oi = belowAtm.reduce((sum, r) => sum + r.ceOi, 0);
    const callOtm5Oi = aboveAtm.reduce((sum, r) => sum + r.ceOi, 0);
    const putItm5Oi = aboveAtm.reduce((sum, r) => sum + r.peOi, 0);
    const putOtm5Oi = belowAtm.reduce((sum, r) => sum + r.peOi, 0);

    const annotatedAll = sortedRows.map((r, i) => ({
        ...r,
        levelLabel: i === atmIdx ? 'ATM' : (i < atmIdx ? `${i - atmIdx}` : `+${i - atmIdx}`),
        callMoneyness: i === atmIdx ? 'ATM' : (i < atmIdx ? 'ITM' : 'OTM'),
        putMoneyness: i === atmIdx ? 'ATM' : (i > atmIdx ? 'ITM' : 'OTM'),
        isAtm: i === atmIdx
    }));

    const windowRows = [
        ...belowAtm.map((r, i) => ({
            ...r,
            levelLabel: `-${belowAtm.length - i}`,
            callMoneyness: 'ITM',
            putMoneyness: 'OTM',
            isAtm: false
        })),
        {
            ...atmRow,
            levelLabel: 'ATM',
            callMoneyness: 'ATM',
            putMoneyness: 'ATM',
            isAtm: true
        },
        ...aboveAtm.map((r, i) => ({
            ...r,
            levelLabel: `+${i + 1}`,
            callMoneyness: 'OTM',
            putMoneyness: 'ITM',
            isAtm: false
        }))
    ];

    const callWindowTotalVol = callItm5Vol + atmRow.ceVolume + callOtm5Vol;
    const putWindowTotalVol = putOtm5Vol + atmRow.peVolume + putItm5Vol;
    const totalCeOiAll = sortedRows.reduce((s, r) => s + r.ceOi, 0);
    const totalPeOiAll = sortedRows.reduce((s, r) => s + r.peOi, 0);
    const totalCeVolAll = sortedRows.reduce((s, r) => s + r.ceVolume, 0);
    const totalPeVolAll = sortedRows.reduce((s, r) => s + r.peVolume, 0);

    return {
        atmStrike: atmRow.strike,
        summary: {
            callItm5Vol,
            callOtm5Vol,
            callAtmVol: atmRow.ceVolume,
            putItm5Vol,
            putOtm5Vol,
            putAtmVol: atmRow.peVolume,
            totalItm5Vol: callItm5Vol + putItm5Vol,
            totalOtm5Vol: callOtm5Vol + putOtm5Vol,
            callItm5Oi,
            callOtm5Oi,
            putItm5Oi,
            putOtm5Oi,
            callWindowTotalVol,
            putWindowTotalVol,
            totalCeOiAll,
            totalPeOiAll,
            totalCeVolAll,
            totalPeVolAll,
            itmRange: belowAtm.length ? `${belowAtm[0].strike} – ${belowAtm[belowAtm.length - 1].strike}` : '-',
            otmRange: aboveAtm.length ? `${aboveAtm[0].strike} – ${aboveAtm[aboveAtm.length - 1].strike}` : '-',
            belowCount: belowAtm.length,
            aboveCount: aboveAtm.length
        },
        rows: fullChain ? annotatedAll : windowRows
    };
}

async function resolveGrowwStockSlug(symbol) {
    const clean = String(symbol || '').trim().toUpperCase().replace(/[^A-Z0-9&.-]/g, '');
    if (!clean) throw new Error('Invalid stock symbol');
    if (stockSlugCache.has(clean)) {
        return stockSlugCache.get(clean);
    }

    const searchUrl = `https://groww.in/v1/api/search/v3/query/global/st_p_query?page=0&query=${encodeURIComponent(clean)}&size=10&web=true`;
    const res = await fetchWithTimeout(searchUrl, { headers: { 'User-Agent': UA, 'Accept': 'application/json' } }, 4500);
    if (!res.ok) {
        throw new Error(`Search failed for ${clean}`);
    }
    const json = await res.json();
    const list = json?.data?.content || [];
    const exact = list.find(x => String(x.nse_scrip_code || '').toUpperCase() === clean && x.entity_type === 'Stocks')
        || list.find(x => String(x.bse_scrip_code || '').toUpperCase() === clean && x.entity_type === 'Stocks')
        || list.find(x => x.entity_type === 'Stocks' && x.search_id);

    if (!exact || !exact.search_id) {
        throw new Error(`Script "${clean}" not found`);
    }

    const info = {
        searchId: exact.search_id,
        title: exact.title || clean,
        nseCode: String(exact.nse_scrip_code || clean).toUpperCase()
    };
    stockSlugCache.set(clean, info);
    if (info.nseCode) stockSlugCache.set(info.nseCode, info);
    return info;
}

async function fetchGrowwOptionChain(symbol, requestedExpiry, fullChain = false) {
    const cleanSym = String(symbol || 'NIFTY').trim().toUpperCase();
    const isIndex = Boolean(GROWW_INDEX_SLUGS[cleanSym]);
    let slug = GROWW_INDEX_SLUGS[cleanSym];
    let displayTitle = CORE_INDICES.find(x => x.symbol === cleanSym)?.name || cleanSym;
    let spotUrl = '';

    if (isIndex) {
        if (cleanSym === 'SENSEX') {
            spotUrl = 'https://groww.in/v1/api/stocks_data/v1/tr_live_indices/exchange/BSE/segment/CASH/1/latest';
        } else if (cleanSym === 'BANKEX') {
            spotUrl = 'https://groww.in/v1/api/stocks_data/v1/tr_live_indices/exchange/BSE/segment/CASH/14/latest';
        } else {
            spotUrl = `https://groww.in/v1/api/stocks_data/v1/tr_live_indices/exchange/NSE/segment/CASH/${cleanSym}/latest`;
        }
    } else {
        const resolved = await resolveGrowwStockSlug(cleanSym);
        slug = resolved.searchId;
        displayTitle = resolved.title || cleanSym;
        const nseSym = resolved.nseCode || cleanSym;
        spotUrl = `https://groww.in/v1/api/stocks_data/v1/tr_live_prices/exchange/NSE/segment/CASH/${encodeURIComponent(nseSym)}/latest`;
    }

    const expiryQuery = requestedExpiry ? `?expiry=${encodeURIComponent(requestedExpiry)}` : '';
    const ocUrl = `https://groww.in/v1/api/option_chain_service/v1/option_chain/derivatives/${encodeURIComponent(slug)}${expiryQuery}`;
    const legacyOcUrl = `https://groww.in/v1/api/option_chain_service/v1/option_chain/${encodeURIComponent(slug)}${expiryQuery}`;
    const headers = { 'User-Agent': UA, 'Accept': 'application/json' };

    const [ocResRaw, spotRes] = await Promise.allSettled([
        fetchWithTimeout(ocUrl, { headers }).then(async r => (r.ok ? r : fetchWithTimeout(legacyOcUrl, { headers }))),
        spotUrl ? fetchWithTimeout(spotUrl, { headers }) : Promise.reject(new Error('No spot URL'))
    ]);
    const ocRes = ocResRaw;

    let spotPrice = null;
    let spotChange = null;
    let spotChangePct = null;
    if (spotRes.status === 'fulfilled' && spotRes.value.ok) {
        const spotJson = await spotRes.value.json();
        spotPrice = toNum(spotJson.ltp ?? spotJson.value ?? spotJson.indexIndicativePrice ?? spotJson.close);
        spotChange = spotJson.dayChange !== undefined ? Number(spotJson.dayChange) : null;
        spotChangePct = spotJson.dayChangePerc !== undefined ? Number(spotJson.dayChangePerc) : null;
    }

    if (ocRes.status !== 'fulfilled' || !ocRes.value.ok) {
        if (!isIndex) {
            return {
                symbol: cleanSym,
                displayName: displayTitle,
                currency: 'INR',
                source: 'NSE Equity Cash (No Active F&O Contracts)',
                noFno: true,
                spotPrice,
                spotChange,
                spotChangePct,
                atmStrike: spotPrice || 0,
                expiry: '-',
                expiries: [],
                summary: {},
                rows: [],
                message: `${cleanSym} (${displayTitle}) હાલમાં F&O (Options) સેગમેન્ટમાં લિસ્ટેડ નથી.`,
                updatedAt: new Date().toISOString()
            };
        }
        throw new Error(`Option chain fetch failed for ${cleanSym}`);
    }

    const ocJson = await ocRes.value.json();
    if (!spotPrice && ocJson?.livePrice) {
        spotPrice = toNum(ocJson.livePrice.ltp ?? ocJson.livePrice.value ?? ocJson.livePrice.close);
        if (spotChange === null && ocJson.livePrice.dayChange !== undefined) spotChange = Number(ocJson.livePrice.dayChange);
        if (spotChangePct === null && ocJson.livePrice.dayChangePerc !== undefined) spotChangePct = Number(ocJson.livePrice.dayChangePerc);
    }
    const optionChain = ocJson?.optionChain;
    const rawList = optionChain?.optionChains || [];
    if (rawList.length === 0) {
        if (!isIndex) {
            return {
                symbol: cleanSym,
                displayName: displayTitle,
                currency: 'INR',
                source: 'NSE Equity Cash (No Active F&O Contracts)',
                noFno: true,
                spotPrice,
                spotChange,
                spotChangePct,
                atmStrike: spotPrice || 0,
                expiry: '-',
                expiries: [],
                summary: {},
                rows: [],
                message: `${cleanSym} (${displayTitle}) માટે કોઈ સક્રિય Option Chain કોન્ટ્રાક્ટ્સ મળ્યા નથી.`,
                updatedAt: new Date().toISOString()
            };
        }
        throw new Error(`No option chain strikes returned for ${cleanSym}`);
    }

    const rawExpiries = Array.isArray(optionChain?.expiryDetailsDto?.expiryDates)
        ? optionChain.expiryDetailsDto.expiryDates.map(x => String(x).trim()).filter(Boolean)
        : [];
    const curExpiryDto = String(optionChain?.expiryDetailsDto?.currentExpiry || '').trim();
    if (curExpiryDto && !rawExpiries.includes(curExpiryDto)) {
        rawExpiries.unshift(curExpiryDto);
    }
    const expiries = Array.from(new Set(rawExpiries)).sort((a, b) => a.localeCompare(b));
    const activeExpiry = curExpiryDto || requestedExpiry || expiries[0] || '-';
    const T = getDaysToExpiryYr(activeExpiry);

    const strikeMap = new Map();
    for (const item of rawList) {
        const strike = Number((toNum(item.strikePrice) / 100).toFixed(2));
        if (!strike) continue;
        const ce = item.callOption || {};
        const pe = item.putOption || {};
        const ceOi = toNum(ce.openInterest);
        const cePrevOi = toNum(ce.prevOpenInterest);
        const peOi = toNum(pe.openInterest);
        const pePrevOi = toNum(pe.prevOpenInterest);
        const ceLtp = toNum(ce.ltp);
        const peLtp = toNum(pe.ltp);
        const refSpot = spotPrice || strike;

        strikeMap.set(strike, {
            strike,
            ceVolume: toNum(ce.volume),
            ceOi,
            ceChgOi: ce.prevOpenInterest !== undefined && ce.prevOpenInterest !== null ? ceOi - cePrevOi : 0,
            ceIv: ce.iv ? toNum(ce.iv) : approxImpliedVol(refSpot, strike, T, ceLtp, true),
            ceLtp,
            ceChange: toNum(ce.dayChange),
            peVolume: toNum(pe.volume),
            peOi,
            peChgOi: pe.prevOpenInterest !== undefined && pe.prevOpenInterest !== null ? peOi - pePrevOi : 0,
            peIv: pe.iv ? toNum(pe.iv) : approxImpliedVol(refSpot, strike, T, peLtp, false),
            peLtp,
            peChange: toNum(pe.dayChange)
        });
    }

    const sortedRows = Array.from(strikeMap.values()).sort((a, b) => a.strike - b.strike);
    const { atmStrike, summary, rows } = buildOptionSummaryAndRows(sortedRows, spotPrice, fullChain);

    return {
        symbol: cleanSym,
        displayName: displayTitle,
        currency: 'INR',
        source: (cleanSym === 'SENSEX' || cleanSym === 'BANKEX') ? 'BSE Live Option Chain Feed' : 'NSE Live Option Chain Feed',
        spotPrice: spotPrice || atmStrike,
        spotChange,
        spotChangePct,
        atmStrike,
        expiry: activeExpiry,
        expiries,
        totalStrikes: sortedRows.length,
        summary,
        rows,
        updatedAt: new Date().toISOString()
    };
}

async function fetchBseSensexOptionChain(requestedExpiry, fullChain = false) {
    const bseUrl = 'https://api.bseindia.com/BseIndiaAPI/api/DerivOptionChain_New/w?Expiry=&scrip_cd=1&strprice=0';
    const res = await fetchWithTimeout(bseUrl, {
        headers: {
            'User-Agent': UA,
            'Accept': 'application/json',
            'Referer': 'https://www.bseindia.com/',
            'Origin': 'https://www.bseindia.com'
        }
    });
    if (!res.ok) throw new Error(`BSE Option Chain returned HTTP ${res.status}`);

    const json = await res.json();
    const table = Array.isArray(json?.Table) ? json.Table : [];
    if (table.length === 0) throw new Error('BSE Option Chain returned empty table');

    const uniqueExpiries = Array.from(new Set(table.map(r => String(r.End_TimeStamp || '').trim()).filter(Boolean)));
    uniqueExpiries.sort((a, b) => Date.parse(a) - Date.parse(b));
    const activeExpiry = requestedExpiry && uniqueExpiries.includes(requestedExpiry) ? requestedExpiry : uniqueExpiries[0];

    const filtered = table.filter(r => String(r.End_TimeStamp || '').trim() === activeExpiry);
    let spotPrice = null;
    const T = getDaysToExpiryYr(activeExpiry);

    const strikeMap = new Map();
    for (const r of filtered) {
        const strike = toNum(r.Strike_Price1 || r.Strike_Price);
        if (!strike) continue;
        if (!spotPrice) {
            const ula = toNum(r.UlaValue);
            if (ula > 0) spotPrice = ula;
        }
        const ceLtp = toNum(r.C_Last_Trd_Price);
        const peLtp = toNum(r.Last_Trd_Price);
        const refSpot = spotPrice || strike;
        strikeMap.set(strike, {
            strike,
            ceVolume: toNum(r.C_Vol_Traded),
            ceOi: toNum(r.C_Open_Interest),
            ceChgOi: toNum(r.C_Absolute_Change_OI || 0),
            ceIv: approxImpliedVol(refSpot, strike, T, ceLtp, true),
            ceLtp,
            ceChange: toNum(r.C_NetChange),
            peVolume: toNum(r.Vol_Traded),
            peOi: toNum(r.Open_Interest),
            peChgOi: toNum(r.Absolute_Change_OI || 0),
            peIv: approxImpliedVol(refSpot, strike, T, peLtp, false),
            peLtp,
            peChange: toNum(r.NetChange)
        });
    }

    const sortedRows = Array.from(strikeMap.values()).sort((a, b) => a.strike - b.strike);
    const { atmStrike, summary, rows } = buildOptionSummaryAndRows(sortedRows, spotPrice, fullChain);

    return {
        symbol: 'SENSEX',
        displayName: 'BSE SENSEX Index',
        currency: 'INR',
        source: 'BSE Live Option Chain',
        spotPrice: spotPrice || atmStrike,
        spotChange: null,
        spotChangePct: null,
        atmStrike,
        expiry: activeExpiry || '-',
        expiries: uniqueExpiries,
        totalStrikes: sortedRows.length,
        summary,
        rows,
        updatedAt: new Date().toISOString()
    };
}

async function getYahooCrumbSession(force = false) {
    if (!force && yahooSession.crumb && yahooSession.cookie && (Date.now() - yahooSession.ts) < 15 * 60 * 1000) {
        return yahooSession;
    }

    const fcRes = await fetchWithTimeout('https://fc.yahoo.com', {
        headers: { 'User-Agent': UA }
    }, 4500);

    const setCookies = typeof fcRes.headers.getSetCookie === 'function'
        ? fcRes.headers.getSetCookie()
        : [fcRes.headers.get('set-cookie')].filter(Boolean);
    const cookieHeader = setCookies.map(c => String(c).split(';')[0]).filter(Boolean).join('; ');
    if (!cookieHeader) throw new Error('Yahoo cookie missing');

    const crumbRes = await fetchWithTimeout('https://query1.finance.yahoo.com/v1/test/getcrumb', {
        headers: { 'User-Agent': UA, 'Cookie': cookieHeader }
    }, 4500);
    if (!crumbRes.ok) throw new Error(`Yahoo crumb HTTP ${crumbRes.status}`);
    const crumb = (await crumbRes.text()).trim();
    if (!crumb) throw new Error('Empty Yahoo crumb');

    yahooSession = { cookie: cookieHeader, crumb, ts: Date.now() };
    return yahooSession;
}

async function fetchYahooOptionChain(symbol, requestedExpiry, fullChain = false) {
    const isGold = symbol === 'GOLD';
    const isSilver = symbol === 'SILVER';
    const isNasdaq = symbol === 'NASDAQ';
    const isHangSeng = symbol === 'HANGSENG';

    const yahooSym = isGold ? 'GLD' : (isSilver ? 'SLV' : (isNasdaq ? '^NDX' : (isHangSeng ? 'EWH' : symbol)));
    const displayName = isGold
        ? 'GOLD Options (GLD ETF $ + MCX ₹/10g)'
        : (isSilver
            ? 'SILVER Options (SLV ETF $ + MCX ₹/1kg)'
            : (isNasdaq
                ? 'NASDAQ-100 Options (^NDX Live)'
                : 'HANG SENG Hong Kong Options (EWH ETF $)'));

    const fetchWithCrumb = async (forceRefreshSession = false) => {
        const sess = await getYahooCrumbSession(forceRefreshSession);
        let dateParam = '';
        if (requestedExpiry) {
            if (/^\d{8,12}$/.test(requestedExpiry)) {
                dateParam = `&date=${encodeURIComponent(requestedExpiry)}`;
            } else {
                const parsed = Date.parse(`${requestedExpiry}T00:00:00Z`);
                if (Number.isFinite(parsed)) {
                    dateParam = `&date=${Math.floor(parsed / 1000)}`;
                }
            }
        }
        const url = `https://query2.finance.yahoo.com/v7/finance/options/${encodeURIComponent(yahooSym)}?crumb=${encodeURIComponent(sess.crumb)}${dateParam}`;
        return fetchWithTimeout(url, {
            headers: { 'User-Agent': UA, 'Cookie': sess.cookie, 'Accept': 'application/json' }
        }, 5000);
    };

    const [yResSettled, mcxSnapSettled] = await Promise.allSettled([
        fetchWithCrumb(false).then(async r => (r.status === 401 || r.status === 403) ? fetchWithCrumb(true) : r),
        (isGold || isSilver) ? getLiveMarketSnapshot() : Promise.resolve(null)
    ]);

    if (yResSettled.status !== 'fulfilled' || !yResSettled.value.ok) {
        const status = yResSettled.status === 'fulfilled' ? yResSettled.value.status : 'timeout';
        throw new Error(`Options feed error (${status}) for ${symbol}`);
    }

    const json = await yResSettled.value.json();
    const res0 = json?.optionChain?.result?.[0];
    const opt0 = res0?.options?.[0];
    if (!res0 || !opt0) throw new Error(`No option contracts available for ${symbol}`);

    const quote = res0.quote || {};
    const spotPrice = toNum(quote.regularMarketPrice);
    const spotChange = quote.regularMarketChange !== undefined ? Number(quote.regularMarketChange) : null;
    const spotChangePct = quote.regularMarketChangePercent !== undefined ? Number(quote.regularMarketChangePercent) : null;

    const rawDates = Array.isArray(res0.expirationDates) ? res0.expirationDates : [];
    const expiries = rawDates.map(ts => new Date(Number(ts) * 1000).toISOString().slice(0, 10));
    const activeExpTs = Number(opt0.expirationDate || rawDates[0] || 0);
    const activeExpiry = activeExpTs ? new Date(activeExpTs * 1000).toISOString().slice(0, 10) : (expiries[0] || '-');

    const strikeMap = new Map();
    const ensureRow = (strike) => {
        if (!strikeMap.has(strike)) {
            strikeMap.set(strike, {
                strike,
                ceVolume: 0, ceOi: 0, ceChgOi: 0, ceIv: 0, ceLtp: 0, ceChange: 0,
                peVolume: 0, peOi: 0, peChgOi: 0, peIv: 0, peLtp: 0, peChange: 0
            });
        }
        return strikeMap.get(strike);
    };

    for (const c of (opt0.calls || [])) {
        const strike = Number(toNum(c.strike).toFixed(2));
        if (!strike) continue;
        const row = ensureRow(strike);
        row.ceVolume = toNum(c.volume);
        row.ceOi = toNum(c.openInterest);
        row.ceLtp = toNum(c.lastPrice || c.ask || c.bid);
        row.ceChange = toNum(c.change);
        row.ceIv = c.impliedVolatility ? Number((toNum(c.impliedVolatility) * 100).toFixed(1)) : 0;
    }

    for (const p of (opt0.puts || [])) {
        const strike = Number(toNum(p.strike).toFixed(2));
        if (!strike) continue;
        const row = ensureRow(strike);
        row.peVolume = toNum(p.volume);
        row.peOi = toNum(p.openInterest);
        row.peLtp = toNum(p.lastPrice || p.ask || p.bid);
        row.peChange = toNum(p.change);
        row.peIv = p.impliedVolatility ? Number((toNum(p.impliedVolatility) * 100).toFixed(1)) : 0;
    }

    const sortedRows = Array.from(strikeMap.values()).sort((a, b) => a.strike - b.strike);
    const { atmStrike, summary, rows } = buildOptionSummaryAndRows(sortedRows, spotPrice, fullChain);

    const mcxSnap = mcxSnapSettled.status === 'fulfilled' ? mcxSnapSettled.value : null;
    const mcxItem = (isGold || isSilver) && mcxSnap ? (isGold ? mcxSnap.gold : mcxSnap.silver) : null;

    return {
        symbol,
        displayName,
        underlyingTicker: yahooSym,
        currency: 'USD',
        mcxInr: mcxItem && mcxItem.price ? {
            price: mcxItem.price,
            change: mcxItem.change,
            changePct: mcxItem.changePercent,
            expiry: mcxItem.expiry || '',
            unit: isGold ? '10g' : '1kg'
        } : null,
        source: (isGold || isSilver) ? `${yahooSym} Live Options + MCX Live` : `${yahooSym} Live Options`,
        spotPrice: spotPrice || atmStrike,
        spotChange,
        spotChangePct,
        atmStrike,
        expiry: activeExpiry,
        expiries,
        totalStrikes: sortedRows.length,
        summary,
        rows,
        updatedAt: new Date().toISOString()
    };
}

async function fetchGiftNiftyOptionChain(requestedExpiry, fullChain = false) {
    const [niftyRes, mktSnap] = await Promise.allSettled([
        fetchGrowwOptionChain('NIFTY', requestedExpiry, fullChain),
        getLiveMarketSnapshot()
    ]);

    if (niftyRes.status !== 'fulfilled') {
        throw new Error('GIFT NIFTY underlying option chain unavailable');
    }

    const data = niftyRes.value;
    const snap = mktSnap.status === 'fulfilled' ? mktSnap.value : null;
    const giftSpot = snap?.giftnifty;

    const effectiveSpot = (giftSpot && Number.isFinite(Number(giftSpot.price)) && Number(giftSpot.price) > 0)
        ? Number(giftSpot.price)
        : data.spotPrice;

    // Recompute ATM strike centered around live GIFT NIFTY spot if full rows are present
    let atmStrike = data.atmStrike;
    let rows = data.rows;
    if (Array.isArray(rows) && rows.length > 0 && effectiveSpot > 0) {
        let bestIdx = 0;
        let bestDiff = Infinity;
        rows.forEach((r, idx) => {
            const d = Math.abs(r.strike - effectiveSpot);
            if (d < bestDiff) {
                bestDiff = d;
                bestIdx = idx;
            }
        });
        atmStrike = rows[bestIdx].strike;
        if (fullChain) {
            rows = rows.map((r, i) => ({
                ...r,
                isAtm: i === bestIdx,
                callMoneyness: i === bestIdx ? 'ATM' : (i < bestIdx ? 'ITM' : 'OTM'),
                putMoneyness: i === bestIdx ? 'ATM' : (i > bestIdx ? 'ITM' : 'OTM')
            }));
        }
    }

    return {
        ...data,
        symbol: 'GIFTNIFTY',
        displayName: 'GIFT NIFTY (NSEIX Live + NIFTY Chain)',
        source: 'NSEIX GIFT NIFTY Spot + Live NIFTY Chain',
        spotPrice: effectiveSpot,
        spotChange: giftSpot?.change ?? data.spotChange,
        spotChangePct: giftSpot?.changePct ?? data.spotChangePct,
        atmStrike,
        rows
    };
}

export default async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Cache-Control', 'no-store, max-age=0');

    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }

    // Script Catalog + Custom Share Live Search endpoint
    if (req.query?.action === 'scripts') {
        const qRaw = String(req.query?.q || '').trim();
        let remoteMatches = [];
        if (qRaw.length >= 2) {
            const safeQ = qRaw.replace(/[^a-zA-Z0-9 .&-]/g, '');
            if (safeQ.length >= 2) {
                try {
                    const searchUrl = `https://groww.in/v1/api/search/v3/query/global/st_p_query?page=0&query=${encodeURIComponent(safeQ)}&size=12&web=true`;
                    const sRes = await fetchWithTimeout(searchUrl, { headers: { 'User-Agent': UA, 'Accept': 'application/json' } }, 3500);
                    if (sRes.ok) {
                        const sJson = await sRes.json();
                        const items = sJson?.data?.content || [];
                        for (const it of items) {
                            if (it.entity_type === 'Stocks' && it.nse_scrip_code && it.search_id) {
                                const code = String(it.nse_scrip_code).toUpperCase();
                                stockSlugCache.set(code, { searchId: it.search_id, title: it.title || code, nseCode: code });
                                remoteMatches.push({
                                    symbol: code,
                                    name: it.title || code,
                                    category: 'STOCK'
                                });
                            }
                        }
                    }
                } catch (_) {}
            }
        }

        const seen = new Set();
        const combinedStocks = [];
        for (const it of [...remoteMatches, ...FNO_STOCKS]) {
            if (!seen.has(it.symbol)) {
                seen.add(it.symbol);
                combinedStocks.push(it);
            }
        }

        return res.status(200).json({
            indices: CORE_INDICES,
            commodities: CORE_COMMODITIES,
            stocks: combinedStocks,
            remoteMatches
        });
    }

    const rawSymbol = String(req.query?.symbol || 'NIFTY').trim().toUpperCase().replace(/[^A-Z0-9&.-]/g, '');
    const symbolAlias = rawSymbol === '^NSEI' || rawSymbol === 'NIFTY50' ? 'NIFTY'
        : (rawSymbol === '^NSEBANK' ? 'BANKNIFTY'
            : (rawSymbol === '^BSESN' ? 'SENSEX'
                : (rawSymbol === '^IXIC' || rawSymbol === '^NDX' || rawSymbol === 'NDX' ? 'NASDAQ'
                    : (rawSymbol === '^HSI' || rawSymbol === 'HSI' ? 'HANGSENG'
                        : (rawSymbol === 'GOLD_INR' || rawSymbol === 'GC=F' ? 'GOLD'
                            : (rawSymbol === 'SILVER_INR' || rawSymbol === 'SI=F' ? 'SILVER' : (rawSymbol || 'NIFTY')))))));

    const expiry = req.query?.expiry ? String(req.query.expiry).trim() : '';
    const fullChain = req.query?.full === '1' || req.query?.full === 'true';
    const cacheKey = `${symbolAlias}:${expiry}:${fullChain ? 'full' : 'win'}`;

    const cached = chainCache.get(cacheKey);
    if (cached && (Date.now() - cached.ts) < 350) {
        return res.status(200).json(cached.data);
    }

    try {
        let data;
        if (symbolAlias === 'GOLD' || symbolAlias === 'SILVER' || symbolAlias === 'NASDAQ' || symbolAlias === 'HANGSENG') {
            data = await fetchYahooOptionChain(symbolAlias, expiry, fullChain);
        } else if (symbolAlias === 'GIFTNIFTY') {
            data = await fetchGiftNiftyOptionChain(expiry, fullChain);
        } else if (symbolAlias === 'SENSEX') {
            try {
                data = await fetchGrowwOptionChain('SENSEX', expiry, fullChain);
            } catch (growwErr) {
                console.warn('[API /option-chain] Groww SENSEX failed, trying BSE fallback:', growwErr.message);
                data = await fetchBseSensexOptionChain(expiry, fullChain);
            }
        } else {
            data = await fetchGrowwOptionChain(symbolAlias, expiry, fullChain);
        }

        chainCache.set(cacheKey, { data, ts: Date.now() });
        return res.status(200).json(data);
    } catch (err) {
        console.warn(`[API /option-chain] Error for ${symbolAlias}:`, err.message);
        if (cached) {
            return res.status(200).json({ ...cached.data, stale: true });
        }
        return res.status(502).json({ error: err.message || 'Option chain unavailable' });
    }
}

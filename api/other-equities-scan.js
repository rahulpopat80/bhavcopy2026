// =========================================================================
// Rahul Finance — Server-Side 5-Second Full-Universe Other Equities Scanner
// Dynamically loads ALL official NSE F&O equities from NSE fo_mktlots.csv
// (strictly excluding ONLY the 12 core SPECIAL EQUITY stocks + indices/MCX).
// Runs the EXACT same EQUITY indicator rules as Master Command Hub
// (SpecialEquityEngine: 5/5 confluence, Chance >= 85%, active IST window),
// resolves live option-chain ATM strike/expiry/LTP via optionChainHandler,
// and emits ONLY contracts with Target Points strictly > 30!
// =========================================================================
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import optionChainHandler from './option-chain.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function loadUmdModule(filename) {
    const code = fs.readFileSync(path.join(ROOT_DIR, filename), 'utf8');
    const sandbox = { module: { exports: {} }, exports: {} };
    vm.runInNewContext(code, sandbox);
    return sandbox.module.exports;
}

const OtherEqEngine = loadUmdModule('other-equities-engine.js');
const SpecialEqEngine = loadUmdModule('special-equity-engine.js');
const MasterHubEngine = loadUmdModule('master-hub-engine.js');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const FO_MKTLOTS_URL = 'https://nsearchives.nseindia.com/content/fo/fo_mktlots.csv';
const NSE_EQUITY_L_URL = 'https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv';
const BSE_SCRIP_LIST_URL = 'https://api.bseindia.com/BseIndiaAPI/api/ListofScripData/w?Group=&Scripcode=&industry=&segment=Equity&status=Active';
const UNIVERSE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const SCAN_INTERVAL_MS = 5000;              // Auto-sweep every 5 seconds
const CONCURRENCY = 25;                     // ~210 NSE F&O stocks in ~1.4-2.5s!
const BSE_BATCH_PER_TICK = 25;              // Rolling slice of deduplicated BSE-only stocks each 5s tick
const MIN_PROBABILITY = 85;
const MIN_TARGET_POINTS = OtherEqEngine.MIN_TARGET_POINTS || 30;
const FETCH_TIMEOUT_MS = 3500;
const OC_CACHE_TTL_MS = 10000;

const scannerState = {
    universe: [...OtherEqEngine.OTHER_EQUITIES_UNIVERSE],
    nseStocks: [...OtherEqEngine.OTHER_EQUITIES_UNIVERSE],
    bseStocks: [],
    nseCount: OtherEqEngine.OTHER_EQUITIES_UNIVERSE.length,
    bseUniqueCount: 0,
    duplicatesRemovedCount: 0,
    bseCursor: 0,
    universeSource: 'fallback',
    universeUpdatedAt: 0,
    universeLoading: null,
    scanning: false,
    timer: null,
    lastScanAt: 0,
    lastScanDurationMs: 0,
    scannedCount: 0,
    bseBatchScanned: 0,
    alignedWaitingCount: 0,
    signals: new Map(), // key -> normalized signal object (current IST day)
    lastDateKey: '',
    lastError: '',
    ocCache: new Map()
};

async function fetchTextTimeout(url, timeoutMs = FETCH_TIMEOUT_MS) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
        const res = await fetch(url, {
            signal: ctrl.signal,
            headers: {
                'User-Agent': UA,
                'Accept': 'text/csv,application/json,text/plain,*/*'
            }
        });
        if (!res.ok) return null;
        return await res.text();
    } catch (_) {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

async function fetchJsonTimeout(url, timeoutMs = FETCH_TIMEOUT_MS, extraHeaders = {}) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
        const res = await fetch(url, {
            signal: ctrl.signal,
            headers: {
                'User-Agent': UA,
                'Accept': 'application/json, text/plain, */*',
                ...extraHeaders
            }
        });
        if (!res.ok) return null;
        return await res.json();
    } catch (_) {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

async function refreshUniverse(force = false) {
    const now = Date.now();
    if (!force && scannerState.universeUpdatedAt > 0 && (now - scannerState.universeUpdatedAt) < UNIVERSE_TTL_MS) {
        return scannerState.universe;
    }
    if (scannerState.universeLoading) return scannerState.universeLoading;
    scannerState.universeLoading = (async () => {
        try {
            const [foCsv, nseEqCsv, bseJson] = await Promise.all([
                fetchTextTimeout(FO_MKTLOTS_URL, 7000),
                fetchTextTimeout(NSE_EQUITY_L_URL, 8000),
                fetchJsonTimeout(BSE_SCRIP_LIST_URL, 10000, {
                    'Referer': 'https://www.bseindia.com/',
                    'Origin': 'https://www.bseindia.com'
                })
            ]);
            const parsedFo = foCsv ? OtherEqEngine.parseFoMktLotsCsv(foCsv) : [];
            const foBase = parsedFo.length >= 100 ? parsedFo : scannerState.nseStocks;
            const bseList = Array.isArray(bseJson) ? bseJson : [];
            const merged = OtherEqEngine.mergeDeduplicatedNseBseUniverse(foBase, nseEqCsv || '', bseList);
            if (merged.nseCount >= 40) {
                scannerState.nseStocks = merged.nseStocks;
                scannerState.bseStocks = merged.bseStocks;
                scannerState.universe = merged.allStocks;
                scannerState.nseCount = merged.nseCount;
                scannerState.bseUniqueCount = merged.bseUniqueCount;
                scannerState.duplicatesRemovedCount = merged.duplicatesRemovedCount;
                scannerState.universeSource = bseList.length > 0
                    ? 'nse-fo+bse-deduped-live'
                    : (parsedFo.length >= 100 ? 'nse-fo-mktlots-live' : 'fallback');
                scannerState.universeUpdatedAt = Date.now();
                return scannerState.universe;
            }
        } catch (err) {
            scannerState.lastError = String(err?.message || err);
        } finally {
            scannerState.universeLoading = null;
        }
        if (scannerState.universeUpdatedAt === 0) {
            scannerState.universeUpdatedAt = Date.now() - (UNIVERSE_TTL_MS - 10 * 60 * 1000);
        }
        return scannerState.universe;
    })();
    return scannerState.universeLoading;
}

async function fetchYahoo5mCandles(yahooSymbol) {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?interval=5m&range=2d`;
    const json = await fetchJsonTimeout(url, FETCH_TIMEOUT_MS);
    const res0 = json?.chart?.result?.[0];
    const ts = res0?.timestamp;
    const quote = res0?.indicators?.quote?.[0];
    if (!Array.isArray(ts) || !quote || ts.length < 22) return null;
    const candles = [];
    for (let i = 0; i < ts.length; i++) {
        const time = Number(ts[i]);
        const open = Number(quote.open?.[i]);
        const high = Number(quote.high?.[i]);
        const low = Number(quote.low?.[i]);
        const close = Number(quote.close?.[i]);
        const volume = Math.max(0, Number(quote.volume?.[i]) || 0);
        if (
            Number.isFinite(time) &&
            Number.isFinite(open) && open > 0 &&
            Number.isFinite(high) && high > 0 &&
            Number.isFinite(low) && low > 0 &&
            Number.isFinite(close) && close > 0
        ) {
            candles.push({ time, open, high, low, close, volume });
        }
    }
    return candles.length >= 22 ? candles : null;
}

async function fetchOptionChainInProcess(symbol) {
    const now = Date.now();
    const cached = scannerState.ocCache.get(symbol);
    if (cached && (now - cached.ts) < OC_CACHE_TTL_MS) {
        return cached.data;
    }
    return new Promise((resolve) => {
        let settled = false;
        const done = (val) => {
            if (settled) return;
            settled = true;
            if (val) scannerState.ocCache.set(symbol, { ts: Date.now(), data: val });
            resolve(val);
        };
        const timer = setTimeout(() => done(cached ? cached.data : null), 5500);
        const mockReq = {
            method: 'GET',
            query: { symbol, full: '1' },
            url: `/api/option-chain?symbol=${encodeURIComponent(symbol)}&full=1`,
            headers: {}
        };
        let statusCode = 200;
        const mockRes = {
            setHeader() {},
            status(code) { statusCode = code; return this; },
            json(payload) {
                clearTimeout(timer);
                done(statusCode >= 200 && statusCode < 300 ? payload : null);
                return this;
            },
            send(payload) {
                clearTimeout(timer);
                try {
                    const obj = typeof payload === 'string' ? JSON.parse(payload) : payload;
                    done(statusCode >= 200 && statusCode < 300 ? obj : null);
                } catch (_) {
                    done(null);
                }
                return this;
            },
            end() {
                clearTimeout(timer);
                done(null);
            }
        };
        Promise.resolve(optionChainHandler(mockReq, mockRes)).catch(() => {
            clearTimeout(timer);
            done(null);
        });
    });
}

async function evaluateOneStock(stock, nowMs, { requireSessionOpen = true } = {}) {
    const candles = await fetchYahoo5mCandles(stock.yahoo);
    if (!candles) return { evaluated: false, signal: null, alignedWaiting: false };

    const evalRes = SpecialEqEngine.evaluateStockSetup(candles, { symbol: stock.symbol, nowMs });
    if (!evalRes || !evalRes.ready) return { evaluated: true, signal: null, alignedWaiting: false };

    const rawSide = evalRes.rawAlignedSignal;
    const isAligned = Boolean(evalRes.allFivePositive && rawSide && Number(evalRes.chancePct) >= MIN_PROBABILITY);
    if (!isAligned) return { evaluated: true, signal: null, alignedWaiting: false };

    if (requireSessionOpen) {
        const oeSession = OtherEqEngine.evaluateOtherEquitySessionWindow(nowMs);
        if (!oeSession.allowed) {
            return { evaluated: true, signal: null, alignedWaiting: true };
        }
    }

    const side = rawSide;
    const chain = await fetchOptionChainInProcess(stock.oc || stock.symbol);
    if (!chain || chain.noFno || !Array.isArray(chain.rows) || chain.rows.length === 0) {
        return { evaluated: true, signal: null, alignedWaiting: false };
    }

    const contract = SpecialEqEngine.resolveAtmOptionContract(chain, side);
    if (!contract || !(contract.ltp > 0)) {
        return { evaluated: true, signal: null, alignedWaiting: false };
    }

    const levels = SpecialEqEngine.computeOptionLevels(contract.ltp, evalRes.atr14 || (contract.spotPrice * 0.008));
    if (!levels || !(levels.target1 > 0)) {
        return { evaluated: true, signal: null, alignedWaiting: false };
    }

    // Strict Other Equities rule: Target Points (profit points) strictly > 30!
    if (!OtherEqEngine.passesOtherEquityTargetRule({ entry: contract.ltp, target1: levels.target1, target2: levels.target2 }, MIN_TARGET_POINTS)) {
        return { evaluated: true, signal: null, alignedWaiting: false };
    }

    const ist = MasterHubEngine.getIstParts(nowMs);
    const lotSize = Number(contract.lotSize) > 0 ? Number(contract.lotSize) : (Number(stock.lotSize || stock.defaultLot) || 1);
    const rawSig = {
        id: `oe_${stock.symbol}_${side}_${contract.strike}_${contract.expiryTag}_${ist.dateKey}`,
        symbol: stock.symbol,
        exchange: stock.exchange || 'NSE',
        isin: stock.isin || '',
        segment: 'OTHER_EQUITY',
        module: 'OTHER EQUITIES',
        moduleLabel: 'OTHER EQUITIES',
        optionType: side,
        strike: String(contract.strike),
        expiry: contract.expiry || '',
        expiryTag: contract.expiryTag || '--',
        lotSize,
        entry: contract.ltp,
        liveLtp: contract.ltp,
        target1: levels.target1,
        target2: levels.target2,
        sl: levels.sl,
        chancePct: Number(evalRes.chancePct) || 85,
        status: 'OPEN',
        isLiveOcLtp: true,
        optOutcomeConfirmed: false,
        timestampMs: nowMs,
        dateKey: ist.dateKey,
        dateStr: ist.dateShort,
        timeStr: ist.time12,
        indicators: {
            vwap: evalRes.vwap,
            ema9: evalRes.ema9,
            ema21: evalRes.ema21,
            rvol: evalRes.rvol,
            superTrendDir: evalRes.superTrendDir,
            orbHigh: evalRes.orbHigh,
            orbLow: evalRes.orbLow,
            atr14: evalRes.atr14,
            ceAligned: evalRes.ceAligned,
            peAligned: evalRes.peAligned
        }
    };

    if (!MasterHubEngine.hasMinTargetPoints(rawSig, MIN_TARGET_POINTS)) {
        return { evaluated: true, signal: null, alignedWaiting: false };
    }
    return { evaluated: true, signal: rawSig, alignedWaiting: false };
}

async function runFullScan({ force = false } = {}) {
    if (scannerState.scanning) return buildPayload();
    const nowMs = Date.now();
    const ist = MasterHubEngine.getIstParts(nowMs);
    if (scannerState.lastDateKey && scannerState.lastDateKey !== ist.dateKey) {
        scannerState.signals.clear();
    }
    scannerState.lastDateKey = ist.dateKey;

    await refreshUniverse(force);
    const session = OtherEqEngine.evaluateOtherEquitySessionWindow(nowMs);
    // Avoid hammering Yahoo unnecessarily on weekends or late night unless forced
    if (!force && !session.allowed && scannerState.lastScanAt > 0 && (nowMs - scannerState.lastScanAt) < 60000) {
        return buildPayload();
    }

    scannerState.scanning = true;
    const t0 = Date.now();
    let scannedCount = 0;
    let alignedWaitingCount = 0;
    let bseBatchScanned = 0;
    try {
        // Sweep ALL live non-core NSE F&O stocks every 5s + a rolling batch of deduplicated BSE-only stocks
        const bsePool = scannerState.bseStocks;
        let bseSlice = [];
        if (bsePool.length > 0) {
            const start = scannerState.bseCursor % bsePool.length;
            const end = start + BSE_BATCH_PER_TICK;
            if (end <= bsePool.length) {
                bseSlice = bsePool.slice(start, end);
            } else {
                bseSlice = [...bsePool.slice(start), ...bsePool.slice(0, end - bsePool.length)];
            }
            scannerState.bseCursor = (start + bseSlice.length) % bsePool.length;
            bseBatchScanned = bseSlice.length;
        }
        const sweepList = [...scannerState.nseStocks, ...bseSlice];
        for (let i = 0; i < sweepList.length; i += CONCURRENCY) {
            const batch = sweepList.slice(i, i + CONCURRENCY);
            const results = await Promise.all(
                batch.map(st => evaluateOneStock(st, nowMs, { requireSessionOpen: true }).catch(() => ({ evaluated: false, signal: null, alignedWaiting: false })))
            );
            for (const r of results) {
                if (r.evaluated) scannedCount += 1;
                if (r.alignedWaiting) alignedWaitingCount += 1;
                if (r.signal) {
                    // Deduplicate emitted signals across NSE & BSE by ISIN/symbol + side + expiry + date
                    const uniqId = r.signal.isin || r.signal.symbol;
                    const key = `${uniqId}|${r.signal.optionType}|${r.signal.expiryTag}|${r.signal.dateKey}`;
                    if (!scannerState.signals.has(key)) {
                        scannerState.signals.set(key, r.signal);
                    }
                }
            }
        }
        scannerState.scannedCount = scannedCount;
        scannerState.bseBatchScanned = bseBatchScanned;
        scannerState.alignedWaitingCount = alignedWaitingCount;
        scannerState.lastScanAt = Date.now();
        scannerState.lastScanDurationMs = scannerState.lastScanAt - t0;
        scannerState.lastError = '';
    } catch (err) {
        scannerState.lastError = String(err?.message || err);
    } finally {
        scannerState.scanning = false;
    }
    return buildPayload();
}

function buildPayload(extra = {}) {
    const nowMs = Date.now();
    const session = OtherEqEngine.evaluateOtherEquitySessionWindow(nowMs);
    return {
        ok: true,
        universeCount: scannerState.universe.length,
        nseCount: scannerState.nseCount,
        bseUniqueCount: scannerState.bseUniqueCount,
        duplicatesRemovedCount: scannerState.duplicatesRemovedCount,
        bseBatchScanned: scannerState.bseBatchScanned,
        universeSource: scannerState.universeSource,
        scannedCount: scannerState.scannedCount,
        alignedWaitingCount: scannerState.alignedWaitingCount,
        scanDurationMs: scannerState.lastScanDurationMs,
        scanning: scannerState.scanning,
        lastScanAt: scannerState.lastScanAt,
        minProbability: MIN_PROBABILITY,
        minTargetPoints: MIN_TARGET_POINTS,
        session,
        signals: Array.from(scannerState.signals.values()).sort((a, b) => (b.timestampMs || 0) - (a.timestampMs || 0)),
        ...extra
    };
}

export function startOtherEquitiesScanner() {
    if (scannerState.timer) return;
    // Warm up live official NSE F&O universe immediately on boot
    refreshUniverse(true).catch(() => {});
    // Run an initial sweep right after startup
    setTimeout(() => { runFullScan({ force: true }).catch(() => {}); }, 2000);
    // Keep scanning every 5 seconds continuously
    scannerState.timer = setInterval(() => {
        runFullScan({ force: false }).catch(() => {});
    }, SCAN_INTERVAL_MS);
    if (typeof scannerState.timer.unref === 'function') scannerState.timer.unref();
}

export default async function otherEquitiesScanHandler(req, res) {
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    const symRaw = String(req.query?.symbol || '').trim();
    const force = String(req.query?.force || '') === '1';

    if (symRaw) {
        const sym = OtherEqEngine.normalizeSymbol(symRaw);
        if (OtherEqEngine.isCoreSpecialEquity(sym)) {
            return res.status(200).json({
                ok: true,
                symbol: sym,
                excludedReason: 'CORE_SPECIAL_EQUITY',
                signals: [],
                minTargetPoints: MIN_TARGET_POINTS
            });
        }
        const desc = scannerState.universe.find(u => u.symbol === sym) || OtherEqEngine.buildStockDescriptor(sym);
        if (!desc) {
            return res.status(400).json({ ok: false, error: 'Invalid NSE equity symbol' });
        }
        const nowMs = Date.now();
        const result = await evaluateOneStock(desc, nowMs, { requireSessionOpen: true });
        if (result.signal) {
            const key = `${result.signal.symbol}|${result.signal.optionType}|${result.signal.expiryTag}|${result.signal.dateKey}`;
            if (!scannerState.signals.has(key)) scannerState.signals.set(key, result.signal);
        }
        return res.status(200).json(buildPayload({
            singleSymbol: sym,
            singleFound: Boolean(result.signal),
            singleAlignedWaiting: Boolean(result.alignedWaiting),
            singleSignal: result.signal || null
        }));
    }

    if (force || scannerState.lastScanAt === 0) {
        await runFullScan({ force: true });
    }
    return res.status(200).json(buildPayload());
}

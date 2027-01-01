// =========================================================================
// Rahul Finance — Unified AI Expert Composite Indicator & Outcome Tracker
// Combines AI Expert Structure + EMA Cross (20, 60) + Supertrend (7, 2) +
// Session VWAP ((H+L+C)/3) + Bollinger Bands (20, 2, SMA) + Volume on 5M.
// Classifies setups into Strong Buy / Mid Buy / Avg Buy /
// Strong Sell / Mid Sell / Avg Sell with locked Entry, Tgt 1 / Tgt 2,
// SL 1 / SL 2 and chronological Result (Tgt Hit / SL Hit).
// =========================================================================
(function (root) {
    'use strict';

    const STORAGE_KEY_PREFIX = 'rf_ai_charts_locked_signals_v6::';
    const LEGACY_STORAGE_PREFIXES = ['rf_ai_charts_locked_signals_v5::', 'rf_ai_charts_locked_signals_v4::', 'rf_ai_charts_locked_signals_v3::'];
    const CANDLE_STAMP_STORAGE_PREFIX = 'rf_ai_charts_candle_opt_stamps_v1::';
    const GRID_DEFAULT_SYMBOLS = Object.freeze(['SENSEX', 'NIFTY', 'SILVERM', 'GOLDM']);
    const memoryLockStore = new Map(); // cacheKey -> Map<signalId, frozenSignal>
    const memoryCandleStampStore = new Map(); // stampCacheKey -> Map<timeSec, stampedOhlc>
    let legacyLocksCleaned = false;

    function computeEMA(values, period) {
        const out = new Array(values.length).fill(null);
        const p = Math.max(1, Math.floor(Number(period) || 20));
        if (!Array.isArray(values) || values.length < p) return out;
        let sum = 0;
        for (let i = 0; i < p; i++) sum += Number(values[i]) || 0;
        let ema = sum / p;
        out[p - 1] = ema;
        const k = 2 / (p + 1);
        for (let i = p; i < values.length; i++) {
            ema = (Number(values[i]) - ema) * k + ema;
            out[i] = ema;
        }
        return out;
    }

    function computeATR(candles, period = 14) {
        const n = candles.length;
        const atr = new Array(n).fill(null);
        if (n === 0) return atr;
        const tr = new Array(n).fill(0);
        for (let i = 0; i < n; i++) {
            const c = candles[i];
            if (i === 0) {
                tr[i] = Math.max(0, c.high - c.low);
            } else {
                const prevClose = candles[i - 1].close;
                tr[i] = Math.max(
                    c.high - c.low,
                    Math.abs(c.high - prevClose),
                    Math.abs(c.low - prevClose)
                );
            }
        }
        const p = Math.max(1, Math.min(period, n));
        let acc = 0;
        for (let i = 0; i < n; i++) {
            if (i < p) {
                acc += tr[i];
                if (i === p - 1) atr[i] = acc / p;
            } else {
                atr[i] = ((atr[i - 1] * (p - 1)) + tr[i]) / p;
            }
        }
        return atr;
    }

    function computeRSI(closes, period = 14) {
        const n = closes.length;
        const rsi = new Array(n).fill(null);
        const p = Math.max(2, Math.floor(period));
        if (n <= p) return rsi;
        let gainSum = 0;
        let lossSum = 0;
        for (let i = 1; i <= p; i++) {
            const diff = closes[i] - closes[i - 1];
            if (diff >= 0) gainSum += diff;
            else lossSum -= diff;
        }
        let avgGain = gainSum / p;
        let avgLoss = lossSum / p;
        rsi[p] = avgLoss === 0 ? 100 : (100 - 100 / (1 + avgGain / avgLoss));
        for (let i = p + 1; i < n; i++) {
            const diff = closes[i] - closes[i - 1];
            const gain = diff > 0 ? diff : 0;
            const loss = diff < 0 ? -diff : 0;
            avgGain = (avgGain * (p - 1) + gain) / p;
            avgLoss = (avgLoss * (p - 1) + loss) / p;
            rsi[i] = avgLoss === 0 ? 100 : (100 - 100 / (1 + avgGain / avgLoss));
        }
        return rsi;
    }

    function computeEfficiencyRatio(closes, period = 10) {
        const n = closes.length;
        const er = new Array(n).fill(null);
        const p = Math.max(2, Math.floor(period));
        if (n <= p) return er;
        for (let i = p; i < n; i++) {
            const netChange = Math.abs(closes[i] - closes[i - p]);
            let volatility = 0;
            for (let j = i - p + 1; j <= i; j++) {
                volatility += Math.abs(closes[j] - closes[j - 1]);
            }
            er[i] = volatility > 0 ? (netChange / volatility) : 0;
        }
        return er;
    }

    function computeSupertrend(candles, length = 7, factor = 2) {
        const n = candles.length;
        const line = new Array(n).fill(null);
        const dir = new Array(n).fill(1);
        if (n < 2) return { line, dir };

        const atr = computeATR(candles, Math.max(2, length));
        const finalUpper = new Array(n).fill(null);
        const finalLower = new Array(n).fill(null);

        for (let i = 0; i < n; i++) {
            if (!Number.isFinite(atr[i])) continue;
            const hl2 = (candles[i].high + candles[i].low) / 2;
            const basicUpper = hl2 + factor * atr[i];
            const basicLower = hl2 - factor * atr[i];

            if (i === 0 || !Number.isFinite(finalUpper[i - 1])) {
                finalUpper[i] = basicUpper;
                finalLower[i] = basicLower;
                dir[i] = candles[i].close >= hl2 ? 1 : -1;
                line[i] = dir[i] === 1 ? finalLower[i] : finalUpper[i];
                continue;
            }

            const prevClose = candles[i - 1].close;
            finalUpper[i] = (basicUpper < finalUpper[i - 1] || prevClose > finalUpper[i - 1])
                ? basicUpper : finalUpper[i - 1];
            finalLower[i] = (basicLower > finalLower[i - 1] || prevClose < finalLower[i - 1])
                ? basicLower : finalLower[i - 1];

            if (dir[i - 1] === 1) {
                dir[i] = candles[i].close < finalLower[i] ? -1 : 1;
            } else {
                dir[i] = candles[i].close > finalUpper[i] ? 1 : -1;
            }
            line[i] = dir[i] === 1 ? finalLower[i] : finalUpper[i];
        }
        return { line, dir };
    }

    function computeSessionVWAP(candles) {
        const out = new Array(candles.length).fill(null);
        let cumPV = 0;
        let cumVol = 0;
        let lastDayKey = '';
        for (let i = 0; i < candles.length; i++) {
            const c = candles[i];
            const d = new Date((Number(c.time) || 0) * 1000);
            const dayKey = `${d.getUTCFullYear()}-${d.getUTCMonth()}-${d.getUTCDate()}`;
            if (dayKey !== lastDayKey) {
                cumPV = 0;
                cumVol = 0;
                lastDayKey = dayKey;
            }
            const tp = (c.high + c.low + c.close) / 3;
            const vol = Math.max(1, Number(c.volume) || 1);
            cumPV += tp * vol;
            cumVol += vol;
            out[i] = cumVol > 0 ? (cumPV / cumVol) : tp;
        }
        return out;
    }

    function computeBollingerBands(candles, length = 20, mult = 2) {
        const n = candles.length;
        const upper = new Array(n).fill(null);
        const middle = new Array(n).fill(null);
        const lower = new Array(n).fill(null);
        const p = Math.max(2, Math.floor(length));
        if (n < p) return { upper, middle, lower };

        for (let i = p - 1; i < n; i++) {
            let sum = 0;
            for (let j = i - p + 1; j <= i; j++) sum += candles[j].close;
            const sma = sum / p;
            let sq = 0;
            for (let j = i - p + 1; j <= i; j++) {
                const d = candles[j].close - sma;
                sq += d * d;
            }
            const sd = Math.sqrt(sq / p);
            middle[i] = sma;
            upper[i] = sma + mult * sd;
            lower[i] = sma - mult * sd;
        }
        return { upper, middle, lower };
    }

    function computeVolumeSMA(candles, period = 20) {
        const n = candles.length;
        const out = new Array(n).fill(null);
        const p = Math.max(2, Math.floor(period));
        if (n < p) return out;
        let sum = 0;
        for (let i = 0; i < n; i++) {
            sum += Math.max(0, Number(candles[i].volume) || 0);
            if (i >= p) sum -= Math.max(0, Number(candles[i - p].volume) || 0);
            if (i >= p - 1) out[i] = sum / p;
        }
        return out;
    }

    function computeStandardPivots(candles) {
        if (!Array.isArray(candles) || candles.length === 0) return null;
        const dayBuckets = new Map();
        for (let i = 0; i < candles.length; i++) {
            const c = candles[i];
            const d = new Date((Number(c.time) || 0) * 1000);
            const k = `${d.getUTCFullYear()}-${d.getUTCMonth()}-${d.getUTCDate()}`;
            let b = dayBuckets.get(k);
            if (!b) {
                b = { high: c.high, low: c.low, close: c.close };
                dayBuckets.set(k, b);
            } else {
                if (c.high > b.high) b.high = c.high;
                if (c.low < b.low) b.low = c.low;
                b.close = c.close;
            }
        }
        const keys = Array.from(dayBuckets.keys());
        const src = keys.length >= 2 ? dayBuckets.get(keys[keys.length - 2]) : dayBuckets.get(keys[0]);
        if (!src) return null;
        const H = src.high;
        const L = src.low;
        const C = src.close;
        const P = (H + L + C) / 3;
        const R1 = 2 * P - L;
        const S1 = 2 * P - H;
        const R2 = P + (H - L);
        const S2 = P - (H - L);
        const R3 = H + 2 * (P - L);
        const S3 = L - 2 * (H - P);
        return { P, R1, R2, R3, S1, S2, S3 };
    }

    function roundPrice(val, decimals = 2) {
        const n = Number(val);
        if (!Number.isFinite(n)) return 0;
        const factor = Math.pow(10, decimals);
        return Math.round(n * factor) / factor;
    }

    function getPrecisionForSymbol(symbol) {
        const s = String(symbol || '').toUpperCase();
        if (s === 'SI=F' || s === 'INR=X') return 3;
        if (s === 'GOLD_INR' || s === 'SILVER_INR' || s === 'GOLDM_INR' || s === 'SILVERM_INR') return 0;
        return 2;
    }

    function classifyStrengthTier(direction, score) {
        const s = Math.max(0, Math.min(100, Math.round(Number(score) || 0)));
        if (direction === 'BUY') {
            if (s >= 82) return { strengthTier: 'Strong Buy', strengthCode: 'STRONG_BUY', tierLevel: 'strong' };
            if (s >= 70) return { strengthTier: 'Mid Buy', strengthCode: 'MID_BUY', tierLevel: 'mid' };
            return { strengthTier: 'Low Buy', strengthCode: 'LOW_BUY', tierLevel: 'low' };
        }
        if (s >= 82) return { strengthTier: 'Strong Sell', strengthCode: 'STRONG_SELL', tierLevel: 'strong' };
        if (s >= 70) return { strengthTier: 'Mid Sell', strengthCode: 'MID_SELL', tierLevel: 'mid' };
        return { strengthTier: 'Low Sell', strengthCode: 'LOW_SELL', tierLevel: 'low' };
    }

    function getLockCacheKey(symbol, interval, minProfitPts, maxProfitPts) {
        return `${String(symbol || '^NSEI').toUpperCase()}|${String(interval || '5m')}|${Number(minProfitPts) || 25}|${Number(maxProfitPts) || 50}`;
    }

    function cleanupLegacyLockStorage() {
        if (legacyLocksCleaned || typeof localStorage === 'undefined') return;
        legacyLocksCleaned = true;
        try {
            const toRemove = [];
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i);
                if (k && LEGACY_STORAGE_PREFIXES.some(p => k.startsWith(p))) {
                    toRemove.push(k);
                }
            }
            toRemove.forEach(k => localStorage.removeItem(k));
        } catch (_) {}
    }

    function isLockedSignalConsistentWithCandle(locked, candle) {
        if (!locked || !candle) return false;
        const entry = Number(locked.entry);
        const close = Number(candle.close);
        const high = Number(candle.high);
        const low = Number(candle.low);
        if (!Number.isFinite(entry) || entry <= 0 || !Number.isFinite(close) || close <= 0) {
            return false;
        }
        // Preserve strict immutability across normal intraday bar updates while rejecting stale/mismatched
        // locks from prior contracts or rescaled feeds (e.g., 174,000 lock on a 161,589 Silver Mini bar).
        const relDiff = Math.abs(entry - close) / close;
        if (relDiff <= 0.015) return true;
        if (Number.isFinite(low) && Number.isFinite(high) && entry >= low * 0.995 && entry <= high * 1.005) {
            return true;
        }
        return false;
    }

    function loadLockMap(cacheKey, useLocalStorage = true) {
        if (useLocalStorage) cleanupLegacyLockStorage();
        let map = memoryLockStore.get(cacheKey);
        if (map) return map;
        map = new Map();
        if (useLocalStorage && typeof localStorage !== 'undefined') {
            try {
                const raw = localStorage.getItem(STORAGE_KEY_PREFIX + cacheKey);
                if (raw) {
                    const parsed = JSON.parse(raw);
                    if (Array.isArray(parsed)) {
                        for (const item of parsed) {
                            if (item && item.id) {
                                map.set(item.id, Object.freeze({ ...item }));
                            }
                        }
                    }
                }
            } catch (_) {}
        }
        memoryLockStore.set(cacheKey, map);
        return map;
    }

    function persistLockMap(cacheKey, map, useLocalStorage = true) {
        if (!useLocalStorage || typeof localStorage === 'undefined') return;
        try {
            const arr = Array.from(map.values()).slice(-120);
            localStorage.setItem(STORAGE_KEY_PREFIX + cacheKey, JSON.stringify(arr));
        } catch (_) {}
    }

    function clearLockedSignals(symbol, interval, minProfitPts = 25, maxProfitPts = 50) {
        const key = getLockCacheKey(symbol, interval, minProfitPts, maxProfitPts);
        memoryLockStore.delete(key);
        if (typeof localStorage !== 'undefined') {
            try { localStorage.removeItem(STORAGE_KEY_PREFIX + key); } catch (_) {}
        }
    }

    /**
     * Unified AI Expert Composite Scoring at bar index `i`:
     * Combines Supertrend(7,2) + EMA Cross(20,60) + VWAP(HLC3) +
     * Bollinger(20,2,SMA) + Volume + AI Expert Anti-Chop/Structure.
     */
    function scoreBarComposite(candles, i, ind) {
        const c = candles[i];
        const prev = i > 0 ? candles[i - 1] : c;
        const stDir = ind.supertrend.dir[i];
        const prevStDir = i > 0 ? ind.supertrend.dir[i - 1] : stDir;
        const stVal = ind.supertrend.line[i];
        const e20 = ind.ema20[i];
        const e20Prev = i >= 2 ? ind.ema20[i - 2] : ind.ema20[Math.max(0, i - 1)];
        const e60 = ind.ema60[i];
        const vw = ind.vwap[i];
        const vwPrev = i >= 2 ? ind.vwap[i - 2] : ind.vwap[Math.max(0, i - 1)];
        const bbUp = ind.bb.upper[i];
        const bbMid = ind.bb.middle[i];
        const bbLo = ind.bb.lower[i];
        const vAvg = ind.volAvg[i];
        const curAtr = ind.atr[i];
        const curRsi = ind.rsi[i];
        const curEr = ind.er[i];

        const barRange = Math.max(1e-6, c.high - c.low);
        const effAtr = Number.isFinite(curAtr) && curAtr > 0 ? curAtr : barRange;
        const body = Math.abs(c.close - c.open);
        const bodyRatio = body / barRange;
        const closePos = (c.close - c.low) / barRange; // 1 = top of bar, 0 = bottom of bar
        const upperWickRatio = (c.high - Math.max(c.open, c.close)) / barRange;
        const lowerWickRatio = (Math.min(c.open, c.close) - c.low) / barRange;

        const isBullFlip = (prevStDir === -1 && stDir === 1);
        const isBearFlip = (prevStDir === 1 && stDir === -1);
        let recentBullFlip = isBullFlip;
        let recentBearFlip = isBearFlip;
        for (let k = Math.max(1, i - 3); k < i; k++) {
            if (ind.supertrend.dir[k - 1] === -1 && ind.supertrend.dir[k] === 1) recentBullFlip = true;
            if (ind.supertrend.dir[k - 1] === 1 && ind.supertrend.dir[k] === -1) recentBearFlip = true;
        }

        const hasRealVol = Number.isFinite(vAvg) && vAvg > 0 && Number(c.volume) > 0;
        const volRatio = hasRealVol ? (c.volume / vAvg) : 1.0;

        let bullScore = 0;
        let bearScore = 0;
        const bullReasons = [];
        const bearReasons = [];

        // 1. Supertrend (7, 2) [up to 20 pts]
        if (Number.isFinite(stVal)) {
            if (stDir === 1 && c.close > stVal) {
                bullScore += 14;
                if (recentBullFlip) { bullScore += 6; bullReasons.push('ST(7,2) Flip↑'); }
                else bullReasons.push('ST(7,2)↑');
            }
            if (stDir === -1 && c.close < stVal) {
                bearScore += 14;
                if (recentBearFlip) { bearScore += 6; bearReasons.push('ST(7,2) Flip↓'); }
                else bearReasons.push('ST(7,2)↓');
            }
        }

        // 2. EMA Cross (20, 60) [up to 22 pts]
        if (Number.isFinite(e20) && Number.isFinite(e60)) {
            const e20Rising = Number.isFinite(e20Prev) ? (e20 >= e20Prev) : true;
            const e20Falling = Number.isFinite(e20Prev) ? (e20 <= e20Prev) : true;

            if (e20 > e60 && c.close > e20 && e20Rising) {
                bullScore += 22; bullReasons.push('EMA 20>60↑');
            } else if (e20 > e60 && c.close > e60) {
                bullScore += 15; bullReasons.push('EMA 20>60');
            } else if (c.close > e20 && e20Rising) {
                bullScore += 10; bullReasons.push('EMA20↑');
            } else if (e20 < e60 && c.close < e60) {
                bullScore -= 14;
            }

            if (e20 < e60 && c.close < e20 && e20Falling) {
                bearScore += 22; bearReasons.push('EMA 20<60↓');
            } else if (e20 < e60 && c.close < e60) {
                bearScore += 15; bearReasons.push('EMA 20<60');
            } else if (c.close < e20 && e20Falling) {
                bearScore += 10; bearReasons.push('EMA20↓');
            } else if (e20 > e60 && c.close > e60) {
                bearScore -= 14;
            }
        } else if (Number.isFinite(e20)) {
            if (c.close > e20) { bullScore += 14; bullReasons.push('EMA20↑'); }
            if (c.close < e20) { bearScore += 14; bearReasons.push('EMA20↓'); }
        }

        // 3. VWAP ((H+L+C)/3) [up to 16 pts]
        if (Number.isFinite(vw)) {
            const vwRising = Number.isFinite(vwPrev) ? (vw >= vwPrev) : true;
            const vwFalling = Number.isFinite(vwPrev) ? (vw <= vwPrev) : true;
            if (c.close > vw) {
                bullScore += 11 + (vwRising ? 5 : 0);
                bullReasons.push('VWAP↑');
            } else {
                bullScore -= 10;
            }
            if (c.close < vw) {
                bearScore += 11 + (vwFalling ? 5 : 0);
                bearReasons.push('VWAP↓');
            } else {
                bearScore -= 10;
            }
        }

        // 4. Bollinger Bands (20, 2, SMA) [up to 14 pts]
        let bbPos = 0.5;
        if (Number.isFinite(bbUp) && Number.isFinite(bbLo) && Number.isFinite(bbMid) && bbUp > bbLo) {
            bbPos = (c.close - bbLo) / (bbUp - bbLo);
            if (bbPos >= 0.52 && bbPos <= 0.88) {
                bullScore += 14; bullReasons.push('BB Zone↑');
            } else if (bbPos > 0.88 && bbPos <= 1.0) {
                bullScore += 6; bullReasons.push('BB Upper');
            } else if (bbPos > 1.03) {
                bullScore -= 14; // avoid chasing overextended upper band snapback
            }

            if (bbPos <= 0.48 && bbPos >= 0.12) {
                bearScore += 14; bearReasons.push('BB Zone↓');
            } else if (bbPos >= 0.0 && bbPos < 0.12) {
                bearScore += 6; bearReasons.push('BB Lower');
            } else if (bbPos < -0.03) {
                bearScore -= 14; // avoid chasing overextended lower band snapback
            }
        }

        // 5. Volume / Institutional Momentum [up to 12 pts]
        if (hasRealVol) {
            if (c.close > c.open) {
                if (volRatio >= 1.30) { bullScore += 12; bullReasons.push(`Vol ${volRatio.toFixed(1)}x`); }
                else if (volRatio >= 1.02) { bullScore += 8; bullReasons.push('Vol+'); }
                else if (volRatio >= 0.80) { bullScore += 4; }
            }
            if (c.close < c.open) {
                if (volRatio >= 1.30) { bearScore += 12; bearReasons.push(`Vol ${volRatio.toFixed(1)}x`); }
                else if (volRatio >= 1.02) { bearScore += 8; bearReasons.push('Vol+'); }
                else if (volRatio >= 0.80) { bearScore += 4; }
            }
        } else {
            if (c.close > c.open && bodyRatio >= 0.48 && closePos >= 0.65) {
                bullScore += 12; bullReasons.push('Strong Impulse↑');
            } else if (c.close > c.open && closePos >= 0.55) {
                bullScore += 7;
            }
            if (c.close < c.open && bodyRatio >= 0.48 && closePos <= 0.35) {
                bearScore += 12; bearReasons.push('Strong Impulse↓');
            } else if (c.close < c.open && closePos <= 0.45) {
                bearScore += 7;
            }
        }

        // 6. AI Expert Structure, Trend Efficiency & Exhaustion Guardrails [up to 16 pts]
        if (Number.isFinite(curEr)) {
            if (curEr >= 0.36) {
                bullScore += 8;
                bearScore += 8;
            } else if (curEr >= 0.24) {
                bullScore += 4;
                bearScore += 4;
            } else if (curEr < 0.18) {
                // Sideways chop filter — strongly suppress whipsaw signals
                bullScore -= 16;
                bearScore -= 16;
            }
        }

        // Clean higher-low / lower-high continuation check
        if (c.close > prev.close && c.low >= prev.low - effAtr * 0.25) bullScore += 5;
        if (c.close < prev.close && c.high <= prev.high + effAtr * 0.25) bearScore += 5;

        // RSI momentum sweet spot vs overbought/oversold trap
        if (Number.isFinite(curRsi)) {
            if (curRsi >= 50 && curRsi <= 69) bullScore += 3;
            else if (curRsi > 75) bullScore -= 16;

            if (curRsi >= 31 && curRsi <= 50) bearScore += 3;
            else if (curRsi < 25) bearScore -= 16;
        }

        // Candle rejection / exhaustion spike veto
        const isExhaustionSpike = barRange > effAtr * 2.35;
        const bullCandleClean = (c.close > c.open) && (upperWickRatio <= 0.42) && (closePos >= 0.55) && !isExhaustionSpike;
        const bearCandleClean = (c.close < c.open) && (lowerWickRatio <= 0.42) && (closePos <= 0.45) && !isExhaustionSpike;

        // Distance from Supertrend check (avoid late chasing when price already ran far away)
        const stDistAtr = Number.isFinite(stVal) ? Math.abs(c.close - stVal) / effAtr : 0;
        if (stDistAtr > 3.2) {
            bullScore -= 10;
            bearScore -= 10;
        }

        // 7. Strict 3-Category Confluence (Trend + Momentum + Volume) & ATM Gamma Breakout Gate (No Reversal)
        const hasE20 = Number.isFinite(e20);
        const hasE60 = Number.isFinite(e60);
        const hasVw = Number.isFinite(vw);
        const hasRsi = Number.isFinite(curRsi);

        const trendBull = stDir === 1 &&
            (!Number.isFinite(stVal) || c.close > stVal) &&
            (!hasVw || c.close > vw) &&
            (!hasE20 || c.close >= e20) &&
            (!hasE60 || c.close > e60);
        const trendBear = stDir === -1 &&
            (!Number.isFinite(stVal) || c.close < stVal) &&
            (!hasVw || c.close < vw) &&
            (!hasE20 || c.close <= e20) &&
            (!hasE60 || c.close < e60);

        const momentumBull = (!hasRsi || curRsi >= 52) &&
            (c.close > c.open) &&
            (closePos >= 0.55) &&
            (c.close > prev.close) &&
            (!Number.isFinite(bbUp) || bbPos >= 0.48);
        const momentumBear = (!hasRsi || curRsi <= 48) &&
            (c.close < c.open) &&
            (closePos <= 0.45) &&
            (c.close < prev.close) &&
            (!Number.isFinite(bbLo) || bbPos <= 0.52);

        const volumeBull = hasRealVol
            ? (c.close > c.open && volRatio >= 1.0)
            : (c.close > c.open && bodyRatio >= 0.45 && barRange >= effAtr * 0.80 && closePos >= 0.58);
        const volumeBear = hasRealVol
            ? (c.close < c.open && volRatio >= 1.0)
            : (c.close < c.open && bodyRatio >= 0.45 && barRange >= effAtr * 0.80 && closePos <= 0.42);

        const breakoutBull = checkBreakoutClose(candles, i, 'BUY', 5) && (!(hasE20 && hasE60) || e20 >= e60 || c.close > e60);
        const breakoutBear = checkBreakoutClose(candles, i, 'SELL', 5) && (!(hasE20 && hasE60) || e20 <= e60 || c.close < e60);

        const confluenceBull = trendBull && momentumBull && volumeBull && breakoutBull;
        const confluenceBear = trendBear && momentumBear && volumeBear && breakoutBear;

        return {
            bullScore: Math.max(0, Math.min(100, Math.round(bullScore))),
            bearScore: Math.max(0, Math.min(100, Math.round(bearScore))),
            bullReasons,
            bearReasons,
            stDir,
            stVal,
            effAtr,
            bbPos,
            curEr,
            curRsi,
            bodyRatio,
            closePos,
            upperWickRatio,
            lowerWickRatio,
            hasRealVol,
            volRatio,
            stDistAtr,
            bullCandleClean,
            bearCandleClean,
            isBullFlip,
            isBearFlip,
            trendBull,
            trendBear,
            momentumBull,
            momentumBear,
            volumeBull,
            volumeBear,
            breakoutBull,
            breakoutBear,
            confluenceBull,
            confluenceBear
        };
    }

    function clampNum(v, lo, hi) {
        return Math.max(lo, Math.min(hi, v));
    }

    /**
     * Dynamically estimates realistic Tgt 1 & Tgt 2 move potential (within [minProfitPts, maxProfitPts])
     * from actual candle condition (body, close position, wick balance, ATR range), relative volume
     * momentum, and full-indicator alignment/runway (composite score, trend ER, RSI room, Pivot/BB headroom).
     */
    function computeDynamicTargetPlan({
        candle,
        direction,
        scored,
        bestScore,
        effAtr,
        bbUp,
        bbLo,
        bbRoom,
        pivotRoom,
        minProfitPts,
        maxProfitPts,
        decimals = 2
    } = {}) {
        const c = candle || {};
        const isBuy = direction === 'BUY';
        const minP = Math.max(1, Number(minProfitPts) || 25);
        const maxP = Math.max(minP, Number(maxProfitPts) || minP);
        const span = Math.max(0, maxP - minP);
        const rawBarRange = Math.max(1e-6, (Number(c.high) || 0) - (Number(c.low) || 0));
        const atr = Math.max(1e-6, Number(effAtr) || Number(scored?.effAtr) || rawBarRange || minP * 0.4);

        // 1. Candle condition factor (body strength, directional close conviction, expansion vs ATR, opposing wick safety)
        const body = Math.abs((Number(c.close) || 0) - (Number(c.open) || 0));
        const bodyRatio = Number.isFinite(scored?.bodyRatio) ? scored.bodyRatio : clampNum(body / rawBarRange, 0, 1);
        const rawClosePos = Number.isFinite(scored?.closePos)
            ? scored.closePos
            : clampNum(((Number(c.close) || 0) - (Number(c.low) || 0)) / rawBarRange, 0, 1);
        const dirClosePos = isBuy ? rawClosePos : (1 - rawClosePos);
        const rangeVsAtrNorm = clampNum(((rawBarRange / atr) - 0.45) / 1.15, 0, 1);
        const opposingWick = isBuy
            ? (Number.isFinite(scored?.upperWickRatio)
                ? scored.upperWickRatio
                : Math.max(0, (Number(c.high) || 0) - Math.max(Number(c.open) || 0, Number(c.close) || 0)) / rawBarRange)
            : (Number.isFinite(scored?.lowerWickRatio)
                ? scored.lowerWickRatio
                : Math.max(0, Math.min(Number(c.open) || 0, Number(c.close) || 0) - (Number(c.low) || 0)) / rawBarRange);
        const wickSafety = clampNum(1 - opposingWick * 1.45, 0.2, 1);
        const candleFactor = clampNum(
            0.34 * bodyRatio + 0.30 * dirClosePos + 0.20 * rangeVsAtrNorm + 0.16 * wickSafety,
            0.06,
            1
        );

        // 2. Volume strength factor (volume surge vs 20-bar average when available, else candle impulse proxy)
        const hasRealVol = Boolean(scored?.hasRealVol);
        const volRatio = Number.isFinite(scored?.volRatio) ? scored.volRatio : 1.0;
        const volumeFactor = hasRealVol
            ? clampNum((volRatio - 0.72) / 1.38, 0.05, 1)
            : clampNum((bodyRatio * 0.58 + dirClosePos * 0.42 - 0.32) / 0.58, 0.12, 0.85);

        // 3. Full-indicator alignment & runway factor (score, ER smoothness, RSI runway, ATR/Pivot/BB headroom)
        const scoreVal = Number.isFinite(Number(bestScore))
            ? Number(bestScore)
            : (isBuy ? (Number(scored?.bullScore) || 70) : (Number(scored?.bearScore) || 70));
        const scoreFactor = clampNum((scoreVal - 60) / 36, 0.05, 1);

        const curEr = Number.isFinite(scored?.curEr) ? scored.curEr : 0.32;
        const erFactor = clampNum((curEr - 0.20) / 0.44, 0.05, 1);

        const curRsi = Number.isFinite(scored?.curRsi) ? scored.curRsi : (isBuy ? 56 : 44);
        const rsiRoom = isBuy
            ? clampNum((76 - curRsi) / 28, 0.08, 1)
            : clampNum((curRsi - 24) / 28, 0.08, 1);

        const atrRoomNorm = clampNum((atr - minP * 0.26) / Math.max(1e-6, minP * 0.85), 0.08, 1);
        const hasBb = Number.isFinite(bbUp) && Number.isFinite(bbLo) && bbUp > bbLo;
        const bbRoomVal = Math.max(0, Number(bbRoom) || 0);
        const bbRoomNorm = hasBb ? clampNum(bbRoomVal / Math.max(1e-6, maxP * 0.72), 0.10, 1) : 0.52;
        const pivotVal = Math.max(0, Number(pivotRoom) || 0);
        const pivotRoomNorm = pivotVal > 0 ? clampNum(pivotVal / Math.max(1e-6, maxP * 0.82), 0.10, 1) : 0.56;
        const headroomFactor = clampNum(0.42 * atrRoomNorm + 0.30 * pivotRoomNorm + 0.28 * bbRoomNorm, 0.08, 1);

        const flipBonus = (isBuy ? Boolean(scored?.isBullFlip) : Boolean(scored?.isBearFlip)) ? 0.08 : 0;
        const stDistAtr = Number.isFinite(scored?.stDistAtr) ? scored.stDistAtr : 0;
        const lateStretchPenalty = stDistAtr > 2.2 ? clampNum((stDistAtr - 2.2) * 0.12, 0, 0.22) : 0;

        const indicatorFactor = clampNum(
            0.30 * scoreFactor + 0.26 * headroomFactor + 0.22 * rsiRoom + 0.22 * erFactor + flipBonus - lateStretchPenalty,
            0.06,
            1
        );

        // Combine into setup-specific Tgt 1 & extended Tgt 2 points
        const movePotential = clampNum(
            0.30 * candleFactor + 0.28 * volumeFactor + 0.42 * indicatorFactor,
            0.04,
            1
        );
        const rawTgt1 = minP + span * clampNum(0.03 + movePotential * 0.68, 0.03, 0.74);
        let tgt1Pts = roundPrice(Math.min(maxP, Math.max(minP, rawTgt1)), decimals);
        if (tgt1Pts < minP) tgt1Pts = minP;
        if (tgt1Pts > maxP) tgt1Pts = maxP;

        const extPotential = clampNum(
            0.34 * indicatorFactor + 0.34 * volumeFactor + 0.32 * headroomFactor,
            0.06,
            1
        );
        let tgt2Pts;
        if (span > (decimals === 0 ? 1 : 0.5)) {
            const minStep = decimals === 0 ? Math.max(8, Math.round(span * 0.10)) : Math.max(2, roundPrice(span * 0.10, decimals));
            const remSpan = Math.max(0, maxP - tgt1Pts);
            const extShare = clampNum(0.24 + extPotential * 0.72, 0.24, 0.96);
            const rawTgt2 = tgt1Pts + Math.max(minStep, remSpan * extShare);
            tgt2Pts = roundPrice(Math.min(maxP, rawTgt2), decimals);
            if (tgt2Pts <= tgt1Pts) tgt2Pts = roundPrice(maxP, decimals);
        } else {
            tgt2Pts = roundPrice(Math.min(maxP, tgt1Pts + Math.max(5, Math.round(atr * 0.5))), decimals);
        }

        return {
            tgt1Pts,
            tgt2Pts,
            candleFactor: Number(candleFactor.toFixed(3)),
            volumeFactor: Number(volumeFactor.toFixed(3)),
            indicatorFactor: Number(indicatorFactor.toFixed(3)),
            movePotential: Number(movePotential.toFixed(3)),
            extPotential: Number(extPotential.toFixed(3))
        };
    }

    /**
     * Evaluate whether a locked immutable signal has hit Target (Tgt 1 / Tgt 2)
     * or Stop-Loss (SL 2 hard invalidation) chronologically across subsequent candles
     * and optional livePrice. Once TARGET_HIT or SL_HIT triggers, outcome stays permanently locked.
     */
    function evaluateSignalOutcome(signal, candles, signalIdx, livePrice = null) {
        if (!signal) return signal;
        const initTargetLevel = Number.isFinite(Number(signal.targetHitLevel))
            ? Number(signal.targetHitLevel)
            : (signal.tgt2Hit ? 2 : (signal.status === 'TARGET_HIT' ? 1 : 0));

        const hasOutcomeCoords = Number.isFinite(Number(signal.outcomeTime)) && Number.isFinite(Number(signal.outcomePrice));
        // Once SL_HIT or Target 2 is achieved (and outcome coordinates are recorded), outcome is permanently final.
        // If Target 1 was achieved earlier, still allow chronological scan to upgrade to Target 2 Achieved
        // (and NEVER downgrade a locked Target 1 back to SL_HIT).
        if ((signal.status === 'SL_HIT' || (signal.status === 'TARGET_HIT' && initTargetLevel >= 2)) && hasOutcomeCoords) {
            return signal;
        }

        const hasOptPrices = Number.isFinite(Number(signal.optTgt1)) && Number.isFinite(Number(signal.optSl2));
        const isBuy = signal.direction === 'BUY';
        const tgt1 = hasOptPrices ? Number(signal.optTgt1) : (Number.isFinite(Number(signal.tgt1)) ? Number(signal.tgt1) : Number(signal.target));
        const tgt2 = hasOptPrices ? Number(signal.optTgt2) : (Number.isFinite(Number(signal.tgt2)) ? Number(signal.tgt2) : tgt1);
        const hardSl = hasOptPrices ? Number(signal.optSl2) : (Number.isFinite(Number(signal.sl2)) ? Number(signal.sl2) : Number(signal.sl));

        let status = signal.status || 'ACTIVE';
        let targetHitLevel = initTargetLevel;
        let outcomeTime = signal.outcomeTime ?? null;
        let outcomePrice = signal.outcomePrice ?? null;
        let tgt2Hit = Boolean(signal.tgt2Hit || targetHitLevel >= 2);

        const startIdx = Number.isFinite(signalIdx) && signalIdx >= 0
            ? signalIdx + 1
            : candles.findIndex(c => c.time > signal.signalTime);

        let stoppedAfterT1 = false;
        if (startIdx >= 0 && startIdx < candles.length) {
            for (let i = startIdx; i < candles.length; i++) {
                const c = candles[i];
                if (!c || c.time <= signal.signalTime) continue;

                let hitTarget1 = false;
                let hitTarget2 = false;
                let hitSl = false;

                if (hasOptPrices) {
                    const optOhlc = computeCandleAtmOptionOhlc(c, null, signal.symbol || '^NSEI', c.close, '');
                    if (optOhlc) {
                        const leg = isBuy ? optOhlc.ce : optOhlc.pe;
                        const legHigh = leg.high;
                        const legLow = leg.low;
                        hitTarget1 = legHigh >= tgt1;
                        hitTarget2 = legHigh >= tgt2;
                        hitSl = legLow <= hardSl;
                    } else {
                        hitTarget1 = isBuy ? (c.close >= tgt1) : (c.close <= tgt1);
                        hitTarget2 = isBuy ? (c.close >= tgt2) : (c.close <= tgt2);
                        hitSl = isBuy ? (c.close <= hardSl) : (c.close >= hardSl);
                    }
                } else {
                    hitTarget1 = isBuy ? (c.high >= tgt1) : (c.low <= tgt1);
                    hitTarget2 = isBuy ? (c.high >= tgt2) : (c.low <= tgt2);
                    hitSl = isBuy ? (c.low <= hardSl) : (c.high >= hardSl);
                }

                if (status === 'ACTIVE') {
                    if (hitTarget1 && hitSl) {
                        const openOptPrice = hasOptPrices ? (() => {
                            const ohlcO = computeCandleAtmOptionOhlc(c, null, signal.symbol || '^NSEI', c.open, '');
                            return ohlcO ? (isBuy ? ohlcO.ce.open : ohlcO.pe.open) : c.open;
                        })() : c.open;
                        const distTarget = Math.abs(openOptPrice - tgt1);
                        const distSl = Math.abs(openOptPrice - hardSl);
                        if (distTarget <= distSl) {
                            status = 'TARGET_HIT';
                            targetHitLevel = hitTarget2 ? 2 : 1;
                            tgt2Hit = targetHitLevel === 2;
                            outcomeTime = c.time;
                            outcomePrice = tgt2Hit ? tgt2 : tgt1;
                            if (tgt2Hit) break;
                            stoppedAfterT1 = true;
                            break;
                        } else {
                            status = 'SL_HIT';
                            targetHitLevel = 0;
                            tgt2Hit = false;
                            outcomeTime = c.time;
                            outcomePrice = hardSl;
                            break;
                        }
                    } else if (hitTarget1) {
                        status = 'TARGET_HIT';
                        targetHitLevel = hitTarget2 ? 2 : 1;
                        tgt2Hit = targetHitLevel === 2;
                        outcomeTime = c.time;
                        outcomePrice = tgt2Hit ? tgt2 : tgt1;
                        if (tgt2Hit) break;
                    } else if (hitSl) {
                        status = 'SL_HIT';
                        targetHitLevel = 0;
                        tgt2Hit = false;
                        outcomeTime = c.time;
                        outcomePrice = hardSl;
                        break;
                    }
                } else if (status === 'TARGET_HIT' && targetHitLevel === 1) {
                    if (outcomeTime !== null && c.time <= outcomeTime) continue;
                    if (hitTarget2 && hitSl) {
                        const openOptPrice = hasOptPrices ? (() => {
                            const ohlcO = computeCandleAtmOptionOhlc(c, null, signal.symbol || '^NSEI', c.open, '');
                            return ohlcO ? (isBuy ? ohlcO.ce.open : ohlcO.pe.open) : c.open;
                        })() : c.open;
                        const distT2 = Math.abs(openOptPrice - tgt2);
                        const distSl = Math.abs(openOptPrice - hardSl);
                        if (distT2 <= distSl) {
                            targetHitLevel = 2;
                            tgt2Hit = true;
                            outcomeTime = c.time;
                            outcomePrice = tgt2;
                        }
                        stoppedAfterT1 = true;
                        break;
                    } else if (hitTarget2) {
                        targetHitLevel = 2;
                        tgt2Hit = true;
                        outcomeTime = c.time;
                        outcomePrice = tgt2;
                        break;
                    } else if (hitSl) {
                        stoppedAfterT1 = true;
                        break;
                    }
                }
            }
        }

        if (!stoppedAfterT1 && Number.isFinite(Number(livePrice)) && Number(livePrice) > 0) {
            const lp = Number(livePrice);
            const lastBarTime = candles.length ? candles[candles.length - 1].time : signal.signalTime;
            const evalPrice = hasOptPrices ? (() => {
                const ohlcLive = computeCandleAtmOptionOhlc({ open: lp, high: lp, low: lp, close: lp }, null, signal.symbol || '^NSEI', lp, '');
                return ohlcLive ? (isBuy ? ohlcLive.ce.close : ohlcLive.pe.close) : lp;
            })() : lp;

            if (status === 'ACTIVE') {
                if ((isBuy && evalPrice >= tgt1) || (!isBuy && evalPrice <= tgt1)) {
                    status = 'TARGET_HIT';
                    const hitT2 = (isBuy && evalPrice >= tgt2) || (!isBuy && evalPrice <= tgt2);
                    targetHitLevel = hitT2 ? 2 : 1;
                    tgt2Hit = hitT2;
                    outcomeTime = lastBarTime;
                    outcomePrice = hitT2 ? tgt2 : tgt1;
                } else if ((isBuy && evalPrice <= hardSl) || (!isBuy && evalPrice >= hardSl)) {
                    status = 'SL_HIT';
                    targetHitLevel = 0;
                    tgt2Hit = false;
                    outcomeTime = lastBarTime;
                    outcomePrice = hardSl;
                }
            } else if (status === 'TARGET_HIT' && targetHitLevel === 1) {
                if ((isBuy && evalPrice >= tgt2) || (!isBuy && evalPrice <= tgt2)) {
                    targetHitLevel = 2;
                    tgt2Hit = true;
                    outcomeTime = lastBarTime;
                    outcomePrice = tgt2;
                }
            }
        }

        if (status === signal.status && targetHitLevel === initTargetLevel && tgt2Hit === Boolean(signal.tgt2Hit)) {
            return signal;
        }
        return Object.freeze({
            ...signal,
            status,
            targetHitLevel,
            outcomeTime,
            outcomePrice,
            tgt2Hit
        });
    }

    /**
     * Unified High-Accuracy AI Expert Composite Signal Generator:
     * Synthesizes AI Expert + EMA(20,60) + Supertrend(7,2) + VWAP(HLC3) +
     * Bollinger(20,2,SMA) + Volume on 5m timeframe into ONE clean indicator.
     * Emits Strong / Mid / Avg Buy & Sell signals with locked Entry, Tgt 1/2, SL 1/2.
     */
    function generateAiChartSignals(candles, options = {}) {
        const emptyResult = {
            signals: [],
            markers: [],
            compositeBias: {
                direction: 'NEUTRAL',
                strengthTier: 'Neutral',
                strengthCode: 'NEUTRAL',
                tierLevel: 'neutral',
                score: 0
            },
            indicators: {
                ema20: [],
                ema60: [],
                supertrend: { line: [], dir: [] },
                vwap: [],
                bb: { upper: [], middle: [], lower: [] },
                volAvg: [],
                pivots: null,
                atr: [],
                rsi: [],
                er: []
            },
            stats: { total: 0, targetHit: 0, slHit: 0, active: 0, winRate: 0, netPts: 0 }
        };

        if (!Array.isArray(candles) || candles.length < 15) {
            return emptyResult;
        }

        const symbol = String(options.symbol || '^NSEI').toUpperCase();
        const interval = String(options.interval || '5m');
        const effectiveBand = getEffectiveProfitBand(symbol, options.minProfitPts, options.maxProfitPts);
        const minProfitPts = effectiveBand.minProfitPts;
        const maxProfitPts = effectiveBand.maxProfitPts;
        const isCommodityBand = effectiveBand.isCommodityBand;
        const isSensexBand = isSensexSymbol(symbol);
        const isNiftyBankBand = isNiftyOrBankNiftySymbol(symbol);
        const decimals = Number.isFinite(Number(options.decimals))
            ? Number(options.decimals)
            : getPrecisionForSymbol(symbol);
        const livePrice = Number.isFinite(Number(options.livePrice)) ? Number(options.livePrice) : null;
        const excludeLastBar = options.excludeLastBar !== false;
        const useLocalStorage = options.useLocalStorage !== false;

        const closes = candles.map(c => c.close);
        const atrArr = computeATR(candles, 14);
        const ind = {
            ema20: computeEMA(closes, 20),
            ema60: computeEMA(closes, 60),
            supertrend: computeSupertrend(candles, 7, 2),
            vwap: computeSessionVWAP(candles),
            bb: computeBollingerBands(candles, 20, 2),
            volAvg: computeVolumeSMA(candles, 20),
            pivots: computeStandardPivots(candles),
            atr: atrArr,
            atrAvg20: computeATRBaseline(atrArr, 20),
            rsi: computeRSI(closes, 14),
            er: computeEfficiencyRatio(closes, 10)
        };

        const cacheKey = getLockCacheKey(symbol, interval, minProfitPts, maxProfitPts);
        const lockMap = loadLockMap(cacheKey, useLocalStorage);
        let lockMutated = false;

        // Rule 4: Zero Repainting — signals fire strictly on Candle Close (never active forming candle)
        const maxSignalIdx = excludeLastBar ? candles.length - 2 : candles.length - 1;
        const minCooldownBars = isCommodityBand ? 14 : (isSensexBand ? 12 : (isNiftyBankBand ? 10 : 9));
        let lastEmittedIdx = -999;

        const idxByTime = new Map();
        for (let i = 0; i < candles.length; i++) {
            idxByTime.set(candles[i].time, i);
        }

        const rawSignals = [];
        let activeOpenSig = null;

        for (let i = 15; i <= maxSignalIdx; i++) {
            const c = candles[i];
            const stVal = ind.supertrend.line[i];
            if (!c || !Number.isFinite(stVal)) continue;

            // Track if previous open signal has already resolved by bar i
            if (activeOpenSig) {
                const isB = activeOpenSig.direction === 'BUY';
                const t1 = activeOpenSig.tgt1 ?? activeOpenSig.target;
                const s2 = activeOpenSig.sl2 ?? activeOpenSig.sl;
                if ((isB && (c.high >= t1 || c.low <= s2)) || (!isB && (c.low <= t1 || c.high >= s2))) {
                    activeOpenSig = null;
                }
            }

            // Preserve any previously locked immutable signal ONLY if it matches the actual candle scale
            const buyId = `AI_BUY_${c.time}`;
            const sellId = `AI_SELL_${c.time}`;
            if (lockMap.has(buyId)) {
                const locked = lockMap.get(buyId);
                if (isLockedSignalConsistentWithCandle(locked, c)) {
                    rawSignals.push(locked);
                    activeOpenSig = locked;
                    lastEmittedIdx = i;
                    continue;
                }
                lockMap.delete(buyId);
                lockMutated = true;
            }
            if (lockMap.has(sellId)) {
                const locked = lockMap.get(sellId);
                if (isLockedSignalConsistentWithCandle(locked, c)) {
                    rawSignals.push(locked);
                    activeOpenSig = locked;
                    lastEmittedIdx = i;
                    continue;
                }
                lockMap.delete(sellId);
                lockMutated = true;
            }

            if (i - lastEmittedIdx < minCooldownBars) continue;

            // Rule 1: Time & Volatility Filter — block Indian Index midday chop (11:30 AM – 1:30 PM IST)
            if (isIndexMiddayChopBlocked(c.time, symbol, interval)) continue;

            const scored = scoreBarComposite(candles, i, ind);
            // Skip sideways low-efficiency or volatility-contracted regimes
            const minErGate = (isCommodityBand || isSensexBand) ? 0.28 : (isNiftyBankBand ? 0.25 : 0.22);
            if (Number.isFinite(scored.curEr) && scored.curEr < minErGate) continue;
            const atrBase = ind.atrAvg20[i];
            if (Number.isFinite(atrBase) && atrBase > 0 && scored.effAtr < atrBase * 0.72) continue;

            const minScoreGate = isCommodityBand ? 68 : (isSensexBand ? 66 : (isNiftyBankBand ? 64 : 62));
            const curE20 = ind.ema20[i];
            let direction = null;
            let bestScore = 0;
            let reasons = [];

            // Rule 2 & 3: Require ALL 3 categories (Trend + Momentum + Volume) AND ATM Gamma Breakout (no counter-trend reversal)
            if (
                scored.confluenceBull &&
                scored.bullCandleClean &&
                (!Number.isFinite(curE20) || c.close >= curE20) &&
                scored.bullScore >= minScoreGate &&
                scored.bearScore <= 35
            ) {
                direction = 'BUY';
                bestScore = scored.bullScore;
                reasons = scored.bullReasons.concat(['Breakout↑', '3/3 Confluence']);
            } else if (
                scored.confluenceBear &&
                scored.bearCandleClean &&
                (!Number.isFinite(curE20) || c.close <= curE20) &&
                scored.bearScore >= minScoreGate &&
                scored.bullScore <= 35
            ) {
                direction = 'SELL';
                bestScore = scored.bearScore;
                reasons = scored.bearReasons.concat(['Breakout↓', '3/3 Confluence']);
            }

            if (!direction) continue;

            // Avoid stacking duplicate same-direction signals while previous trade is still open
            if (activeOpenSig && activeOpenSig.direction === direction) {
                continue;
            }

            const entry = roundPrice(c.close, decimals);
            const effAtr = scored.effAtr;
            const bbUp = ind.bb.upper[i];
            const bbLo = ind.bb.lower[i];

            const bbRoom = (Number.isFinite(bbUp) && Number.isFinite(bbLo))
                ? (direction === 'BUY' ? Math.max(0, bbUp - entry) : Math.max(0, entry - bbLo))
                : 0;
            let pivotRoom = 0;
            if (ind.pivots) {
                const levels = direction === 'BUY'
                    ? [ind.pivots.P, ind.pivots.R1, ind.pivots.R2, ind.pivots.R3].filter(v => Number.isFinite(v) && v > entry)
                    : [ind.pivots.P, ind.pivots.S1, ind.pivots.S2, ind.pivots.S3].filter(v => Number.isFinite(v) && v < entry);
                if (levels.length > 0) {
                    pivotRoom = Math.min(...levels.map(v => Math.abs(v - entry)));
                }
            }

            // Strict strong-movement profit potential filter:
            // - SENSEX: MUST support 300–500 pts strong movement
            // - NIFTY 50 / BANK NIFTY: MUST support 50–100 pts strong movement
            // - MCX Gold, Silver, Gold Mini & Silver Mini (₹): MUST support 500–1000 pts strong movement
            if (isCommodityBand && effAtr < 160) {
                continue;
            }
            if (isSensexBand && effAtr < 75) {
                continue;
            }
            if (isNiftyBankBand && effAtr < 15) {
                continue;
            }
            const swingPotential = Math.max(effAtr * 2.6, bbRoom * 1.15, pivotRoom * 0.85);
            if (swingPotential < minProfitPts) {
                continue;
            }

            // Compute Dynamic Dual Targets from candle structure, volume thrust, and all-indicator headroom
            const targetPlan = computeDynamicTargetPlan({
                candle: c,
                direction,
                scored,
                bestScore,
                effAtr,
                bbUp,
                bbLo,
                bbRoom,
                pivotRoom,
                minProfitPts,
                maxProfitPts,
                decimals
            });
            const tgt1Pts = targetPlan.tgt1Pts;
            const tgt2Pts = targetPlan.tgt2Pts;

            // Compute Structure-Buffered Dual Stop-Losses (SL 1 = trail/structure, SL 2 = hard invalidation)
            // Uses recent 5-bar swing extreme + Supertrend(7,2) + ATR buffer so normal noise doesn't wick out!
            let swingLow = c.low;
            let swingHigh = c.high;
            for (let k = Math.max(0, i - 5); k <= i; k++) {
                if (candles[k].low < swingLow) swingLow = candles[k].low;
                if (candles[k].high > swingHigh) swingHigh = candles[k].high;
            }

            const rawStructDist = direction === 'BUY'
                ? Math.max(entry - swingLow, entry - stVal, 0)
                : Math.max(swingHigh - entry, stVal - entry, 0);

            const sl1PtsRaw = Math.max(effAtr * 1.15, tgt1Pts * 0.85, Math.min(rawStructDist * 0.78, effAtr * 1.65));
            const sl1Pts = roundPrice(Math.min(sl1PtsRaw, Math.max(effAtr * 1.9, maxProfitPts * 1.5)), decimals);
            const sl2Step = Math.max(effAtr * 0.72, tgt1Pts * 0.45, decimals === 0 ? 5 : 2);
            const sl2PtsRaw = Math.max(sl1Pts + sl2Step, rawStructDist + effAtr * 0.4, effAtr * 2.05);
            const sl2Pts = roundPrice(Math.min(sl2PtsRaw, Math.max(effAtr * 2.85, maxProfitPts * 2.4)), decimals);
            if (sl1Pts <= 0 || sl2Pts <= sl1Pts) continue;

            const tgt1 = roundPrice(direction === 'BUY' ? (entry + tgt1Pts) : (entry - tgt1Pts), decimals);
            const tgt2 = roundPrice(direction === 'BUY' ? (entry + tgt2Pts) : (entry - tgt2Pts), decimals);
            const sl1 = roundPrice(direction === 'BUY' ? (entry - sl1Pts) : (entry + sl1Pts), decimals);
            const sl2 = roundPrice(direction === 'BUY' ? (entry - sl2Pts) : (entry + sl2Pts), decimals);
            if (tgt1 <= 0 || tgt2 <= 0 || sl1 <= 0 || sl2 <= 0) continue;

            const actualProfitPts = roundPrice(Math.abs(tgt1 - entry), decimals);
            if (actualProfitPts < minProfitPts - 0.01 || actualProfitPts > maxProfitPts + 0.01) {
                continue;
            }

            const tier = classifyStrengthTier(direction, bestScore);
            const sigId = direction === 'BUY' ? buyId : sellId;

            const stubSigForPlan = {
                direction,
                entry,
                tgt1,
                tgt2,
                sl1,
                sl2,
                profitPts: actualProfitPts,
                profitPts2: roundPrice(Math.abs(tgt2 - entry), decimals),
                riskPts: roundPrice(Math.abs(entry - sl2), decimals),
                riskPts1: roundPrice(Math.abs(entry - sl1), decimals),
                movePotential: targetPlan.movePotential,
                strengthScore: bestScore
            };
            const optPlan = buildOptionSuggestionPlan(stubSigForPlan, null, symbol, '', null, c.close);

            const frozenSig = Object.freeze({
                id: sigId,
                symbol,
                interval,
                time: c.time,
                signalTime: c.time,
                direction,
                type: tier.strengthTier,
                strengthTier: tier.strengthTier,
                strengthCode: tier.strengthCode,
                tierLevel: tier.tierLevel,
                strengthScore: bestScore,
                entry,
                tgt1,
                tgt2,
                sl1,
                sl2,
                optEntry: optPlan ? optPlan.optEntry : entry,
                optTgt1: optPlan ? optPlan.optTgt1 : tgt1,
                optTgt2: optPlan ? optPlan.optTgt2 : tgt2,
                optSl1: optPlan ? optPlan.optSl1 : sl1,
                optSl2: optPlan ? optPlan.optSl2 : sl2,
                // Backward-compatible aliases
                target: tgt1,
                sl: sl2,
                profitPts: actualProfitPts,
                profitPts2: roundPrice(Math.abs(tgt2 - entry), decimals),
                riskPts: roundPrice(Math.abs(entry - sl2), decimals),
                riskPts1: roundPrice(Math.abs(entry - sl1), decimals),
                movePotential: targetPlan.movePotential,
                confidence: bestScore,
                reasons: Object.freeze(reasons.slice(0, 4)),
                status: 'ACTIVE',
                targetHitLevel: 0,
                outcomeTime: null,
                outcomePrice: null,
                tgt2Hit: false
            });

            lockMap.set(sigId, frozenSig);
            lockMutated = true;
            rawSignals.push(frozenSig);
            activeOpenSig = frozenSig;
            lastEmittedIdx = i;
        }

        // Chronologically evaluate every locked signal for Tgt Hit vs SL Hit
        const evaluatedSignals = [];
        let targetHit = 0;
        let slHit = 0;
        let active = 0;
        let netPts = 0;

        for (let i = 0; i < rawSignals.length; i++) {
            const sig = rawSignals[i];
            const sIdx = idxByTime.has(sig.signalTime) ? idxByTime.get(sig.signalTime) : -1;
            const updated = evaluateSignalOutcome(sig, candles, sIdx, livePrice);
            if (updated !== sig) {
                lockMap.set(updated.id, updated);
                lockMutated = true;
            }
            evaluatedSignals.push(updated);

            if (updated.status === 'TARGET_HIT') {
                targetHit++;
                netPts += updated.tgt2Hit ? (updated.profitPts2 || updated.profitPts) : updated.profitPts;
            } else if (updated.status === 'SL_HIT') {
                slHit++;
                netPts -= updated.riskPts;
            } else {
                active++;
            }
        }

        if (lockMutated) {
            persistLockMap(cacheKey, lockMap, useLocalStorage);
        }

        // Latest CLOSED bar unified AI Expert Composite Bias (Zero Repainting)
        const latestClosedIdx = excludeLastBar ? Math.max(0, candles.length - 2) : (candles.length - 1);
        const latestClosedBar = candles[latestClosedIdx];
        const latestTimeBlocked = Boolean(latestClosedBar && isIndexMiddayChopBlocked(latestClosedBar.time, symbol, interval));
        const latestScored = scoreBarComposite(candles, latestClosedIdx, ind);
        let compositeBias = {
            direction: 'NEUTRAL',
            strengthTier: latestTimeBlocked ? 'Lunch Chop Block (11:30–13:30)' : 'Neutral',
            strengthCode: 'NEUTRAL',
            tierLevel: 'neutral',
            score: Math.max(latestScored.bullScore, latestScored.bearScore),
            timeBlocked: latestTimeBlocked,
            confluenceBull: latestScored.confluenceBull,
            confluenceBear: latestScored.confluenceBear
        };
        if (!latestTimeBlocked) {
            if (latestScored.confluenceBull && latestScored.bullScore >= 60 && latestScored.bullScore > latestScored.bearScore) {
                const t = classifyStrengthTier('BUY', latestScored.bullScore);
                compositeBias = { direction: 'BUY', ...t, score: latestScored.bullScore, timeBlocked: false, confluenceBull: true, confluenceBear: false };
            } else if (latestScored.confluenceBear && latestScored.bearScore >= 60 && latestScored.bearScore > latestScored.bullScore) {
                const t = classifyStrengthTier('SELL', latestScored.bearScore);
                compositeBias = { direction: 'SELL', ...t, score: latestScored.bearScore, timeBlocked: false, confluenceBull: false, confluenceBear: true };
            }
        }

        const resolvedCount = targetHit + slHit;
        const winRate = resolvedCount > 0 ? Math.round((targetHit / resolvedCount) * 100) : 0;

        return {
            signals: evaluatedSignals,
            markers: [], // Keep candlestick chart completely clean of arrow clutter
            compositeBias,
            indicators: ind,
            effectiveBand,
            stats: {
                total: evaluatedSignals.length,
                targetHit,
                slHit,
                active,
                winRate,
                netPts: roundPrice(netPts, decimals)
            }
        };
    }

    function isGoldOrSilverInrSymbol(symbol) {
        const s = String(symbol || '').trim().toUpperCase();
        return s === 'GOLD' || s === 'GOLD_INR' || s === 'MCX GOLD' || s === 'GOLD /10G' || s === 'GOLD (₹)' || s === 'GOLD (RS.)' || s === 'GOLD /10G (₹)' ||
            s === 'GOLDM' || s === 'GOLDM_INR' || s === 'GOLD MINI' || s === 'MCX GOLD MINI' || s === 'GOLD MINI (₹)' || s === 'GOLD MINI (RS.)' ||
            s === 'SILVER' || s === 'SILVER_INR' || s === 'MCX SILVER' || s === 'SILVER /KG' || s === 'SILVER (₹)' || s === 'SILVER (RS.)' || s === 'SILVER /KG (₹)' ||
            s === 'SILVERM' || s === 'SILVERM_INR' || s === 'SILVER MINI' || s === 'MCX SILVER MINI' || s === 'SILVER MINI (₹)' || s === 'SILVER MINI (RS.)';
    }

    function isSensexSymbol(symbol) {
        const s = String(symbol || '').trim().toUpperCase();
        return s === '^BSESN' || s === 'SENSEX';
    }

    function isNiftyOrBankNiftySymbol(symbol) {
        const s = String(symbol || '').trim().toUpperCase();
        return s === '^NSEI' || s === 'NIFTY' || s === 'NIFTY 50' || s === 'NIFTY50' ||
            s === '^NSEBANK' || s === 'BANKNIFTY' || s === 'BANK NIFTY';
    }

    function isIndianIndexSymbol(symbol) {
        return isSensexSymbol(symbol) || isNiftyOrBankNiftySymbol(symbol);
    }

    function getEffectiveProfitBand(symbol, requestedMinPts = 50, requestedMaxPts = 100) {
        const reqMin = Number(requestedMinPts);
        const reqMax = Number(requestedMaxPts);
        if (isGoldOrSilverInrSymbol(symbol)) {
            if (Number.isFinite(reqMin) && Number.isFinite(reqMax) && reqMin >= 500 && reqMax <= 1000 && reqMax > reqMin) {
                return { minProfitPts: reqMin, maxProfitPts: reqMax, isCommodityBand: true };
            }
            return { minProfitPts: 500, maxProfitPts: 1000, isCommodityBand: true };
        }
        if (isSensexSymbol(symbol)) {
            if (Number.isFinite(reqMin) && Number.isFinite(reqMax) && reqMin >= 300 && reqMax <= 500 && reqMax > reqMin) {
                return { minProfitPts: reqMin, maxProfitPts: reqMax, isCommodityBand: false };
            }
            return { minProfitPts: 300, maxProfitPts: 500, isCommodityBand: false };
        }
        if (isNiftyOrBankNiftySymbol(symbol)) {
            if (Number.isFinite(reqMin) && Number.isFinite(reqMax) && reqMin >= 50 && reqMax <= 100 && reqMax > reqMin) {
                return { minProfitPts: reqMin, maxProfitPts: reqMax, isCommodityBand: false };
            }
            return { minProfitPts: 50, maxProfitPts: 100, isCommodityBand: false };
        }
        const minPts = Math.max(1, Number(requestedMinPts ?? 50));
        const maxPts = Math.max(minPts, Number(requestedMaxPts ?? 100));
        return { minProfitPts: minPts, maxProfitPts: maxPts, isCommodityBand: false };
    }

    function getBucketSecondsForInterval(interval) {
        const tf = String(interval || '5m').toLowerCase();
        if (tf === '1m') return 60;
        if (tf === '3m') return 180;
        if (tf === '5m') return 300;
        if (tf === '10m') return 600;
        if (tf === '15m') return 900;
        if (tf === '30m') return 1800;
        if (tf === '1h') return 3600;
        if (tf === '4h') return 14400;
        if (tf === '1d' || tf === '1y' || tf === '1wk' || tf === '1mo') return 86400;
        return 300;
    }

    const istHourMinFormatter = new Intl.DateTimeFormat('en-US', {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
    });

    function getIstMinutesOfDay(unixSec) {
        const d = new Date(Number(unixSec) * 1000);
        if (!Number.isFinite(d.getTime())) return -1;
        const parts = istHourMinFormatter.formatToParts(d);
        let h = 0;
        let m = 0;
        for (let i = 0; i < parts.length; i++) {
            if (parts[i].type === 'hour') h = Number(parts[i].value);
            else if (parts[i].type === 'minute') m = Number(parts[i].value);
        }
        if (h === 24) h = 0;
        return h * 60 + m;
    }

    function isIntradayInterval(interval) {
        return getBucketSecondsForInterval(interval) < 86400;
    }

    /**
     * Blocks sideways lunch chop for Indian Indices between 11:30 AM and 1:30 PM IST (690..809 mins).
     */
    function isIndexMiddayChopBlocked(unixSec, symbol, interval = '5m') {
        if (!isIndianIndexSymbol(symbol) || !isIntradayInterval(interval)) return false;
        const mins = getIstMinutesOfDay(unixSec);
        return mins >= 690 && mins < 810;
    }

    function computeATRBaseline(atrArr, period = 20) {
        const n = Array.isArray(atrArr) ? atrArr.length : 0;
        const out = new Array(n).fill(null);
        const p = Math.max(2, Math.floor(period));
        for (let i = 0; i < n; i++) {
            let sum = 0;
            let cnt = 0;
            const start = Math.max(0, i - p + 1);
            for (let j = start; j <= i; j++) {
                if (Number.isFinite(atrArr[j]) && atrArr[j] > 0) {
                    sum += atrArr[j];
                    cnt++;
                }
            }
            if (cnt >= Math.min(8, p)) out[i] = sum / cnt;
        }
        return out;
    }

    function checkBreakoutClose(candles, idx, direction, lookback = 5) {
        if (!Array.isArray(candles) || idx < 2 || !candles[idx]) return false;
        const cur = candles[idx];
        const start = Math.max(0, idx - Math.max(2, lookback));
        let maxClose = -Infinity;
        let minClose = Infinity;
        for (let k = start; k < idx; k++) {
            const cl = Number(candles[k]?.close);
            if (Number.isFinite(cl)) {
                if (cl > maxClose) maxClose = cl;
                if (cl < minClose) minClose = cl;
            }
        }
        if (!Number.isFinite(maxClose) || !Number.isFinite(minClose) || maxClose <= minClose) {
            return true;
        }
        if (direction === 'BUY') return cur.close > maxClose;
        if (direction === 'SELL') return cur.close < minClose;
        return false;
    }

    function computeNumericMedian(arr) {
        const nums = arr.filter(v => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
        if (nums.length === 0) return NaN;
        const mid = Math.floor(nums.length / 2);
        return nums.length % 2 === 1 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
    }

    /**
     * Removes isolated impossible intraday glitch bodies & wicks (e.g. a freak 8.5% solid bar
     * or +1% vertical needle on Gold/Silver caused by transient upstream prints) while keeping
     * genuine market trends and breakouts intact.
     */
    function sanitizeAiCandleWicks(candles, interval) {
        if (!Array.isArray(candles) || candles.length < 5) return candles || [];
        const bucketSec = getBucketSecondsForInterval(interval);
        if (bucketSec >= 86400) return candles;

        const m = candles.length;
        const maxContGap = Math.max(600, bucketSec * 4);

        // Pass 1: Repair impossible giant intraday candle bodies / disconnected opens & closes
        for (let i = 0; i < m; i++) {
            const cur = candles[i];
            if (!cur || !Number.isFinite(cur.close) || cur.close <= 0) continue;
            const prev = i > 0 ? candles[i - 1] : null;
            const next = i + 1 < m ? candles[i + 1] : null;

            const winStart = Math.max(0, i - 10);
            const winEnd = Math.min(m - 1, i + 10);
            const ranges = [];
            for (let j = winStart; j <= winEnd; j++) {
                if (j === i) continue;
                const r = candles[j].high - candles[j].low;
                if (Number.isFinite(r) && r > 0) ranges.push(r);
            }
            const refPrice = (prev && prev.close > 0) ? prev.close : ((cur.open + cur.close) / 2);
            const rawMed = computeNumericMedian(ranges);
            const medRange = Number.isFinite(rawMed) && rawMed > 0
                ? Math.max(rawMed, refPrice * 0.0004)
                : refPrice * 0.0012;
            if (medRange / refPrice > 0.025) continue;

            const isPrevCont = Boolean(prev && (cur.time - prev.time) > 0 && (cur.time - prev.time) <= maxContGap);
            const isNextCont = Boolean(next && (next.time - cur.time) > 0 && (next.time - cur.time) <= maxContGap);
            const maxOpenGap = Math.max(medRange * 3.2, refPrice * 0.0045);
            const maxBodyJump = Math.max(medRange * 4.8, refPrice * 0.009);

            if (isPrevCont) {
                const openJump = Math.abs(cur.open - prev.close);
                const closeJump = Math.abs(cur.close - prev.close);
                if (openJump > maxOpenGap && closeJump <= Math.max(medRange * 3.0, refPrice * 0.0045)) {
                    const openWasLow = cur.open < cur.close;
                    cur.open = prev.close;
                    if (openWasLow && cur.low < Math.min(cur.open, cur.close) - medRange * 1.5) {
                        cur.low = Math.min(cur.open, cur.close);
                    }
                    if (!openWasLow && cur.high > Math.max(cur.open, cur.close) + medRange * 1.5) {
                        cur.high = Math.max(cur.open, cur.close);
                    }
                } else if (closeJump > maxBodyJump && openJump <= maxOpenGap) {
                    const nextReverted = isNextCont && Math.abs(next.close - prev.close) <= maxOpenGap;
                    const extremeLastBar = (i === m - 1) && closeJump > Math.max(medRange * 6.0, refPrice * 0.015);
                    if (nextReverted || extremeLastBar) {
                        const closeWasHigh = cur.close > cur.open;
                        cur.close = cur.open;
                        if (closeWasHigh) cur.high = Math.max(cur.open, cur.close);
                        else cur.low = Math.min(cur.open, cur.close);
                    }
                } else if (openJump > maxBodyJump && closeJump > maxBodyJump && isNextCont) {
                    if (Math.abs(next.close - prev.close) <= maxOpenGap) {
                        cur.open = prev.close;
                        cur.close = (prev.close + next.open) / 2;
                        cur.high = Math.max(cur.open, cur.close);
                        cur.low = Math.min(cur.open, cur.close);
                    }
                }
            }
            cur.high = Math.max(cur.high, cur.open, cur.close);
            cur.low = Math.min(cur.low, cur.open, cur.close);
        }

        // Pass 2: Clamp freak intraday upper/lower wicks (using neighbor BODY confirmation)
        for (let i = 0; i < m; i++) {
            const cur = candles[i];
            if (!cur || !Number.isFinite(cur.close) || cur.close <= 0) continue;
            cur.high = Math.max(cur.high, cur.open, cur.close);
            cur.low = Math.min(cur.low, cur.open, cur.close);

            const prev = i > 0 ? candles[i - 1] : null;
            const next = i + 1 < m ? candles[i + 1] : null;
            const bodyTop = Math.max(cur.open, cur.close);
            const bodyBot = Math.min(cur.open, cur.close);
            const bodyRef = (cur.open + cur.close) / 2;
            const body = Math.max(0, bodyTop - bodyBot);

            const winStart = Math.max(0, i - 10);
            const winEnd = Math.min(m - 1, i + 10);
            const ranges = [];
            for (let j = winStart; j <= winEnd; j++) {
                if (j === i) continue;
                const r = candles[j].high - candles[j].low;
                if (Number.isFinite(r) && r > 0) ranges.push(r);
            }
            const rawMed = computeNumericMedian(ranges);
            const medRange = Number.isFinite(rawMed) && rawMed > 0
                ? Math.max(rawMed, bodyRef * 0.0004)
                : bodyRef * 0.0012;
            if (medRange / bodyRef > 0.025) continue;

            const maxNormalWick = Math.max(medRange * 3.0, body * 3.5, bodyRef * 0.0025);
            const clampCap = Math.max(medRange * 1.25, body * 1.0, bodyRef * 0.001);

            const upperWick = cur.high - bodyTop;
            if (upperWick > maxNormalWick) {
                const confirmLvl = bodyTop + upperWick * 0.40;
                const prevConfirmed = prev && Math.max(prev.open, prev.close) >= confirmLvl;
                const nextConfirmed = next && Math.max(next.open, next.close) >= confirmLvl;
                if (!prevConfirmed && !nextConfirmed) {
                    cur.high = bodyTop + Math.min(upperWick, clampCap);
                }
            }
            const lowerWick = bodyBot - cur.low;
            if (lowerWick > maxNormalWick) {
                const confirmLvl = bodyBot - lowerWick * 0.40;
                const prevConfirmed = prev && Math.min(prev.open, prev.close) <= confirmLvl;
                const nextConfirmed = next && Math.min(next.open, next.close) <= confirmLvl;
                if (!prevConfirmed && !nextConfirmed) {
                    cur.low = Math.max(bodyRef * 0.5, bodyBot - Math.min(lowerWick, clampCap));
                }
            }
        }
        return candles;
    }

    /**
     * Reconcile refreshed historical bars with live-accumulated real-time candles so
     * background history polls never erase live forming highs/lows or newly rolled bars,
     * and scale shifts between delayed history & live MCX ticks never stretch giant bars.
     */
    function reconcileHistoryWithLiveCandles(fetchedCandles, existingCandles, interval) {
        const src = Array.isArray(fetchedCandles) ? fetchedCandles : [];
        const bucketSec = getBucketSecondsForInterval(interval);
        const byTime = new Map();

        const alignBucket = (t) => {
            const sec = Math.floor(Number(t));
            if (!Number.isFinite(sec) || sec <= 0) return null;
            if (bucketSec >= 86400) return sec;
            return Math.floor(sec / bucketSec) * bucketSec;
        };

        for (let i = 0; i < src.length; i++) {
            const c = src[i];
            if (!c || !Number.isFinite(Number(c.close)) || Number(c.close) <= 0) continue;
            const bt = alignBucket(c.time);
            if (!bt) continue;
            const prev = byTime.get(bt);
            if (!prev) {
                byTime.set(bt, {
                    time: bt,
                    open: Number(c.open),
                    high: Number(c.high),
                    low: Number(c.low),
                    close: Number(c.close),
                    volume: Math.max(0, Number(c.volume) || 0)
                });
            } else {
                prev.high = Math.max(prev.high, Number(c.high));
                prev.low = Math.min(prev.low, Number(c.low));
                prev.close = Number(c.close);
                prev.volume = Math.max(prev.volume, Number(c.volume) || 0);
            }
        }

        const fetchedList = sanitizeAiCandleWicks(Array.from(byTime.values()).sort((a, b) => a.time - b.time), interval);
        if (!Array.isArray(existingCandles) || existingCandles.length === 0 || fetchedList.length === 0) {
            return fetchedList;
        }

        const lastFetched = fetchedList[fetchedList.length - 1];
        const tailRanges = [];
        for (let i = Math.max(0, fetchedList.length - 16); i < fetchedList.length; i++) {
            const r = fetchedList[i].high - fetchedList[i].low;
            if (Number.isFinite(r) && r > 0) tailRanges.push(r);
        }
        const tailMedRange = computeNumericMedian(tailRanges) || (lastFetched.close * 0.0012);
        const maxLiveStep = bucketSec < 86400
            ? Math.max(tailMedRange * 3.5, lastFetched.close * 0.008)
            : lastFetched.close * 0.08;
        const maxTailBand = bucketSec < 86400
            ? Math.max(tailMedRange * 6.0, lastFetched.close * 0.015)
            : lastFetched.close * 0.08;

        let anchorClose = lastFetched.close;
        const sortedExisting = existingCandles
            .filter(ex => ex && Number.isFinite(Number(ex.close)) && Number(ex.close) > 0)
            .slice()
            .sort((a, b) => Number(a.time) - Number(b.time));

        for (let i = 0; i < sortedExisting.length; i++) {
            const ex = sortedExisting[i];
            const bt = alignBucket(ex.time);
            if (!bt || bt < lastFetched.time) continue;
            const exClose = Number(ex.close);
            if (Math.abs(exClose - lastFetched.close) > maxTailBand) continue;

            const existingSlot = byTime.get(bt);
            if (existingSlot) {
                // Only merge highs/lows when tightly aligned to avoid stretching a giant bar across two scales
                if (Math.abs(exClose - existingSlot.close) <= maxLiveStep) {
                    const exHigh = Number(ex.high);
                    const exLow = Number(ex.low);
                    if (Number.isFinite(exHigh) && Math.abs(exHigh - existingSlot.close) <= maxLiveStep) {
                        existingSlot.high = Math.max(existingSlot.high, exHigh);
                    }
                    if (Number.isFinite(exLow) && Math.abs(exLow - existingSlot.close) <= maxLiveStep) {
                        existingSlot.low = Math.min(existingSlot.low, exLow);
                    }
                    existingSlot.close = exClose;
                    existingSlot.high = Math.max(existingSlot.high, existingSlot.open, existingSlot.close);
                    existingSlot.low = Math.min(existingSlot.low, existingSlot.open, existingSlot.close);
                    existingSlot.volume = Math.max(existingSlot.volume, Number(ex.volume) || 0);
                    anchorClose = existingSlot.close;
                }
            } else {
                const exOpenRaw = Number(ex.open);
                const safeOpen = (Number.isFinite(exOpenRaw) && Math.abs(exOpenRaw - anchorClose) <= maxLiveStep)
                    ? exOpenRaw
                    : anchorClose;
                const bodyTop = Math.max(safeOpen, exClose);
                const bodyBot = Math.min(safeOpen, exClose);
                const exHighRaw = Number(ex.high);
                const exLowRaw = Number(ex.low);
                const safeHigh = (Number.isFinite(exHighRaw) && (exHighRaw - bodyTop) <= maxLiveStep)
                    ? Math.max(exHighRaw, bodyTop)
                    : bodyTop;
                const safeLow = (Number.isFinite(exLowRaw) && (bodyBot - exLowRaw) <= maxLiveStep)
                    ? Math.min(exLowRaw, bodyBot)
                    : bodyBot;

                byTime.set(bt, {
                    time: bt,
                    open: safeOpen,
                    high: safeHigh,
                    low: safeLow,
                    close: exClose,
                    volume: Math.max(0, Number(ex.volume) || 0)
                });
                anchorClose = exClose;
            }
        }

        return sanitizeAiCandleWicks(Array.from(byTime.values()).sort((a, b) => a.time - b.time), interval);
    }

    /**
     * Pure real-time tick merger for AI Charts (mirrors Candle Chart live 2x/s engine).
     * Mutates/appends the live bar cleanly while rejecting impossible intraday jumps
     * (e.g. contract/parity glitches) and requiring multi-tick confirmation on sudden >0.45% moves.
     */
    function mergeLiveTickIntoAiCandles(candles, interval, tickData) {
        if (!Array.isArray(candles) || candles.length === 0 || !tickData) {
            return { changed: false, rolledNewBar: false, bar: null };
        }
        const livePrice = Number(tickData.livePrice);
        if (!Number.isFinite(livePrice) || livePrice <= 0) {
            return { changed: false, rolledNewBar: false, bar: null };
        }
        const last = candles[candles.length - 1];
        if (!last || !Number.isFinite(Number(last.close)) || last.close <= 0) {
            return { changed: false, rolledNewBar: false, bar: null };
        }

        // Strict scale-consistency guard (rejects corrupted USD vs INR unit mismatches on Gold/Silver)
        const ratio = livePrice / last.close;
        if (!Number.isFinite(ratio) || ratio < 0.5 || ratio > 2.0) {
            return { changed: false, rolledNewBar: false, bar: null };
        }

        const bucketSec = getBucketSecondsForInterval(interval);
        const liveTime = Number.isFinite(Number(tickData.liveTime)) && Number(tickData.liveTime) > 1e8
            ? Math.floor(Number(tickData.liveTime))
            : Math.floor(Date.now() / 1000);

        // Compute recent local median candle range to calibrate spike protection dynamically per script
        let recentMedRange = last.close * 0.0012;
        if (candles.length >= 5) {
            const recentRanges = [];
            for (let i = Math.max(0, candles.length - 13); i < candles.length - 1; i++) {
                const r = candles[i].high - candles[i].low;
                if (Number.isFinite(r) && r > 0) recentRanges.push(r);
            }
            const m = computeNumericMedian(recentRanges);
            if (Number.isFinite(m) && m > 0) recentMedRange = m;
        }

        // Hard intraday glitch wall: reject impossible single-tick jumps immediately
        const singleTickJumpPct = Math.abs(livePrice - last.close) / last.close;
        const hardWallPct = Math.min(0.015, Math.max(0.009, (recentMedRange * 5.0) / last.close));
        if (bucketSec < 3600 && singleTickJumpPct > hardWallPct) {
            candles._pendingSpikeTick = null;
            return { changed: false, rolledNewBar: false, bar: null, spikeSuppressed: true };
        }

        // Intraday spike confirmation guard: if a tick jumps >0.45% (or >2.8x median bar range)
        // away from last.close, require 2 confirming ticks (3 total, or 1 confirmation if gap >= 400ms)
        // before stamping a giant false wick/body onto the candle!
        const confirmWallPct = Math.max(0.0045, Math.min(0.0065, (recentMedRange * 2.8) / last.close));
        if (bucketSec < 3600 && singleTickJumpPct > confirmWallPct) {
            const nowMs = Date.now();
            const pending = candles._pendingSpikeTick;
            const matchesPending = Boolean(
                pending &&
                (nowMs - pending.firstTs) <= 8000 &&
                Math.abs(livePrice - pending.price) / pending.price <= 0.003
            );
            if (!matchesPending) {
                candles._pendingSpikeTick = { price: livePrice, firstTs: nowMs, firstLiveTime: liveTime, count: 1 };
                return { changed: false, rolledNewBar: false, bar: null, spikeSuppressed: true };
            }
            pending.count = (pending.count || 1) + 1;
            const liveElapsedSec = Math.abs(liveTime - (Number.isFinite(pending.firstLiveTime) ? pending.firstLiveTime : liveTime));
            const sustained = pending.count >= 3 || (pending.count >= 2 && ((nowMs - pending.firstTs) >= 400 || liveElapsedSec >= 1));
            if (!sustained) {
                return { changed: false, rolledNewBar: false, bar: null, spikeSuppressed: true };
            }
            candles._pendingSpikeTick = null;
        } else if (candles._pendingSpikeTick) {
            candles._pendingSpikeTick = null;
        }

        let targetBucket;
        if (bucketSec >= 86400) {
            const istOffset = 19800;
            const dayKey = Math.floor((liveTime + istOffset) / 86400);
            targetBucket = dayKey * 86400 - istOffset;
        } else {
            targetBucket = Math.floor(liveTime / bucketSec) * bucketSec;
        }

        const mState = String(tickData.marketState || '').toUpperCase();
        const marketOpen = mState === 'OPEN';
        const marketClosed = mState === 'CLOSED';
        const priceDelta = Math.abs(livePrice - last.close);
        const isUnchangedStaleGap = !marketOpen && priceDelta < 1e-9 && (liveTime > last.time + bucketSec * 2);

        if (
            targetBucket <= last.time ||
            liveTime < last.time + bucketSec ||
            marketClosed ||
            isUnchangedStaleGap
        ) {
            const nextHigh = Math.max(last.high, livePrice);
            const nextLow = Math.min(last.low, livePrice);
            const changed = nextHigh !== last.high || nextLow !== last.low || livePrice !== last.close;
            last.high = nextHigh;
            last.low = nextLow;
            last.close = livePrice;
            if (Number.isFinite(Number(tickData.liveVolume)) && Number(tickData.liveVolume) > 0 && bucketSec >= 86400) {
                last.volume = Math.max(Number(last.volume) || 0, Number(tickData.liveVolume));
            }
            return { changed, rolledNewBar: false, bar: last };
        }

        // Roll forward a brand-new live candle bar in real time
        const newBar = {
            time: targetBucket,
            open: last.close,
            high: Math.max(last.close, livePrice),
            low: Math.min(last.close, livePrice),
            close: livePrice,
            volume: Math.max(0, Number(tickData.liveVolume) || 0)
        };
        candles.push(newBar);
        return { changed: true, rolledNewBar: true, bar: newBar };
    }

    const DEFAULT_OPTIONAL_INDICATORS = Object.freeze({
        emaCross: false,
        supertrend: false,
        vwap: false,
        bb: false,
        volume: false
    });

    const ALL_OPTIONAL_IND_KEYS = Object.freeze(['emaCross', 'supertrend', 'vwap', 'bb', 'pivot', 'volume']);

    function normalizeOptionalIndicators(flags, fallback = null) {
        const fb = fallback && typeof fallback === 'object' ? fallback : {};
        const src = flags && typeof flags === 'object' ? flags : {};
        const out = {};
        for (let i = 0; i < ALL_OPTIONAL_IND_KEYS.length; i++) {
            const k = ALL_OPTIONAL_IND_KEYS[i];
            if (typeof src[k] === 'boolean') {
                out[k] = src[k];
            } else if (typeof fb[k] === 'boolean') {
                out[k] = fb[k];
            } else {
                out[k] = false;
            }
        }
        return out;
    }

    function resolvePaneIndicators(globalIndicators, paneCustomIndicators = null) {
        const base = normalizeOptionalIndicators(globalIndicators);
        if (paneCustomIndicators && typeof paneCustomIndicators === 'object') {
            return normalizeOptionalIndicators(paneCustomIndicators, base);
        }
        return base;
    }

    function extractSavedCandleIndicatorSelection(candleConfigOrFlags) {
        if (!candleConfigOrFlags || typeof candleConfigOrFlags !== 'object') {
            return normalizeOptionalIndicators({});
        }
        const readFlag = (key) => {
            const entry = candleConfigOrFlags[key];
            if (typeof entry === 'boolean') return entry;
            if (entry && typeof entry === 'object' && typeof entry.enabled === 'boolean') {
                return entry.enabled;
            }
            return false;
        };
        return {
            emaCross: readFlag('emaCross'),
            supertrend: readFlag('supertrend'),
            vwap: readFlag('vwap'),
            bb: readFlag('bb'),
            pivot: readFlag('pivot'),
            volume: typeof candleConfigOrFlags.volume === 'boolean'
                ? candleConfigOrFlags.volume
                : readFlag('vol')
        };
    }

    function buildPivotPriceLinesData(pivots, enabled = false) {
        if (!enabled || !pivots || typeof pivots !== 'object') return [];
        const defs = [
            { key: 'R3', title: 'R3', color: '#ef4444', style: 'dashed', width: 1 },
            { key: 'R2', title: 'R2', color: '#f87171', style: 'dashed', width: 1 },
            { key: 'R1', title: 'R1', color: '#fca5a5', style: 'dashed', width: 1 },
            { key: 'P',  title: 'P',  color: '#eab308', style: 'solid',  width: 1.5 },
            { key: 'S1', title: 'S1', color: '#86efac', style: 'dashed', width: 1 },
            { key: 'S2', title: 'S2', color: '#4ade80', style: 'dashed', width: 1 },
            { key: 'S3', title: 'S3', color: '#22c55e', style: 'dashed', width: 1 }
        ];
        const out = [];
        for (let i = 0; i < defs.length; i++) {
            const d = defs[i];
            const val = Number(pivots[d.key]);
            if (Number.isFinite(val) && val > 0) {
                out.push({
                    key: d.key,
                    title: d.title,
                    price: val,
                    color: d.color,
                    style: d.style,
                    width: d.width
                });
            }
        }
        return out;
    }

    function toLinePoints(candles, values) {
        const out = [];
        if (!Array.isArray(candles) || !Array.isArray(values)) return out;
        const n = Math.min(candles.length, values.length);
        for (let i = 0; i < n; i++) {
            const val = values[i];
            if (val !== null && val !== undefined && Number.isFinite(Number(val))) {
                out.push({ time: candles[i].time, value: Number(val) });
            }
        }
        return out;
    }

    function toSupertrendSplitPoints(candles, st) {
        const upData = [];
        const downData = [];
        if (!Array.isArray(candles) || !st) return { upData, downData };
        const lines = Array.isArray(st.line) ? st.line : [];
        const dirs = Array.isArray(st.dir) ? st.dir : [];
        for (let i = 0; i < candles.length; i++) {
            const t = candles[i].time;
            const v = lines[i];
            if (v === null || v === undefined || !Number.isFinite(Number(v))) {
                upData.push({ time: t });
                downData.push({ time: t });
            } else if (dirs[i] === 1) {
                upData.push({ time: t, value: Number(v) });
                downData.push({ time: t });
            } else {
                upData.push({ time: t });
                downData.push({ time: t, value: Number(v) });
            }
        }
        return { upData, downData };
    }

    /**
     * Pure builder for optional AI Charts visual indicator series:
     * EMA Cross (20,60), Supertrend (7,2), VWAP ((H+L+C)/3), Bollinger (20,2,SMA),
     * Pivot Levels (P/R1-R3/S1-S3), and Volume.
     * Disabled indicators return empty arrays so hidden series never distort price scaling.
     */
    function buildOptionalIndicatorSeriesData(candles, indicators, activeFlags = {}) {
        const flags = normalizeOptionalIndicators(activeFlags);

        if (!Array.isArray(candles) || candles.length === 0) {
            return {
                ema20: [],
                ema60: [],
                stUp: [],
                stDown: [],
                vwap: [],
                bbUpper: [],
                bbMiddle: [],
                bbLower: [],
                pivots: [],
                volume: []
            };
        }

        const closes = (!indicators && (flags.emaCross || flags.bb)) ? candles.map(c => c.close) : null;
        const ind = indicators || {};

        let ema20 = [];
        let ema60 = [];
        if (flags.emaCross) {
            const e20Arr = Array.isArray(ind.ema20) && ind.ema20.length === candles.length
                ? ind.ema20
                : computeEMA(closes || candles.map(c => c.close), 20);
            const e60Arr = Array.isArray(ind.ema60) && ind.ema60.length === candles.length
                ? ind.ema60
                : computeEMA(closes || candles.map(c => c.close), 60);
            ema20 = toLinePoints(candles, e20Arr);
            ema60 = toLinePoints(candles, e60Arr);
        }

        let stUp = [];
        let stDown = [];
        if (flags.supertrend) {
            const stObj = (ind.supertrend && Array.isArray(ind.supertrend.line) && ind.supertrend.line.length === candles.length)
                ? ind.supertrend
                : computeSupertrend(candles, 7, 2);
            const split = toSupertrendSplitPoints(candles, stObj);
            stUp = split.upData;
            stDown = split.downData;
        }

        let vwap = [];
        if (flags.vwap) {
            const vwapArr = Array.isArray(ind.vwap) && ind.vwap.length === candles.length
                ? ind.vwap
                : computeSessionVWAP(candles);
            vwap = toLinePoints(candles, vwapArr);
        }

        let bbUpper = [];
        let bbMiddle = [];
        let bbLower = [];
        if (flags.bb) {
            const bbObj = (ind.bb && Array.isArray(ind.bb.middle) && ind.bb.middle.length === candles.length)
                ? ind.bb
                : computeBollingerBands(candles, 20, 2);
            bbUpper = toLinePoints(candles, bbObj.upper);
            bbMiddle = toLinePoints(candles, bbObj.middle);
            bbLower = toLinePoints(candles, bbObj.lower);
        }

        let pivots = [];
        if (flags.pivot) {
            const pivotObj = ind.pivots && typeof ind.pivots === 'object'
                ? ind.pivots
                : computeStandardPivots(candles);
            pivots = buildPivotPriceLinesData(pivotObj, true);
        }

        let volume = [];
        if (flags.volume) {
            volume = candles.map(c => ({
                time: c.time,
                value: Math.max(0, Number(c.volume) || 0),
                color: c.close >= c.open ? 'rgba(34, 197, 94, 0.55)' : 'rgba(239, 68, 68, 0.55)'
            }));
        }

        return {
            ema20,
            ema60,
            stUp,
            stDown,
            vwap,
            bbUpper,
            bbMiddle,
            bbLower,
            pivots,
            volume
        };
    }

    function formatOptionExpiryTag(expiryStr) {
        const s = String(expiryStr || '').trim();
        if (!s || s === '-') return '';
        const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
        if (isoMatch) {
            const yr = isoMatch[1];
            const mo = MONTHS[Math.max(0, Math.min(11, Number(isoMatch[2]) - 1))] || '';
            const dd = isoMatch[3];
            return `${dd}${mo}${yr}`;
        }
        const parsed = Date.parse(s);
        if (Number.isFinite(parsed)) {
            const d = new Date(parsed);
            const dd = String(d.getUTCDate()).padStart(2, '0');
            const mo = MONTHS[d.getUTCMonth()] || '';
            const yr = d.getUTCFullYear();
            return `${dd}${mo}${yr}`;
        }
        return s.toUpperCase();
    }

    function getOptionStrikeStep(chartSymbol, ocData, referenceSpot) {
        // Infer live exchange strike step from INR option chain rows around ATM FIRST
        // (works accurately for NIFTY, BANKNIFTY, SENSEX, GOLD, GOLDM, SILVER, SILVERM & F&O stocks!)
        if (ocData && String(ocData.currency || '').toUpperCase() !== 'USD' && Array.isArray(ocData.rows) && ocData.rows.length >= 2) {
            const spot = Number(ocData.spotPrice || referenceSpot || 0);
            const strikes = ocData.rows
                .map(r => Number(r.strike))
                .filter(n => Number.isFinite(n) && n > 0)
                .sort((a, b) => a - b);
            if (strikes.length >= 2) {
                let bestIdx = 0;
                if (spot > 0) {
                    let bestDiff = Infinity;
                    for (let i = 0; i < strikes.length; i++) {
                        const d = Math.abs(strikes[i] - spot);
                        if (d < bestDiff) { bestDiff = d; bestIdx = i; }
                    }
                } else {
                    bestIdx = Math.floor(strikes.length / 2);
                }
                let minStep = Infinity;
                const lo = Math.max(1, bestIdx - 4);
                const hi = Math.min(strikes.length - 1, bestIdx + 4);
                for (let i = lo; i <= hi; i++) {
                    const gap = Number((strikes[i] - strikes[i - 1]).toFixed(4));
                    if (gap > 0 && gap < minStep) minStep = gap;
                }
                if (Number.isFinite(minStep) && minStep > 0) return minStep;
            }
        }

        const s = String(chartSymbol || '').toUpperCase();
        if (s === 'GOLD_INR' || s === 'GOLDM_INR' || s.includes('GOLD')) return 500;
        if (s === 'SILVER_INR' || s === 'SILVERM_INR' || s.includes('SILVER')) return 1000;
        if (s === '^NSEI' || s === 'NIFTY' || s === 'NIFTY 50' || s === 'NIFTY50') return 50;
        if (s === '^NSEBANK' || s === 'BANKNIFTY' || s === 'BANK NIFTY') return 100;
        if (s === '^BSESN' || s === 'SENSEX') return 100;
        const ref = Number(referenceSpot) || 0;
        if (ref >= 5000) return 100;
        if (ref >= 2000) return 50;
        if (ref >= 500) return 10;
        return 5;
    }

    function resolveOptionBaseTicker(chartSymbol, ocSymbol) {
        const oc = String(ocSymbol || '').trim().toUpperCase();
        if (oc) return oc;
        const s = String(chartSymbol || '').trim().toUpperCase();
        if (s === '^NSEI') return 'NIFTY';
        if (s === '^NSEBANK') return 'BANKNIFTY';
        if (s === '^BSESN') return 'SENSEX';
        if (s === 'GOLD_INR') return 'GOLD';
        if (s === 'GOLDM_INR') return 'GOLDM';
        if (s === 'SILVER_INR') return 'SILVER';
        if (s === 'SILVERM_INR') return 'SILVERM';
        return s.replace(/\.NS$|\.BO$/i, '') || 'NIFTY';
    }

    /**
     * Converts an underlying strong-movement AI signal into a live ATM Call (CE)
     * or Put (PE) Option suggestion plan priced directly from that segment's
     * active current-expiry Option Chain (NIFTY, BANKNIFTY, SENSEX, GOLD, GOLD MINI,
     * SILVER, SILVER MINI, and NSE F&O stocks).
     *
     * BUY underlying signal  -> BUY ATM Call (CE): Entry < Tgt 1 < Tgt 2, SL 2 < SL 1 < Entry
     * SELL underlying signal -> BUY ATM Put  (PE): Entry < Tgt 1 < Tgt 2, SL 2 < SL 1 < Entry
     */
    function buildOptionSuggestionPlan(sig, ocData, chartSymbol, ocSymbol, lockedOptEntry, candleRefPrice, forcedAtmStrike = null) {
        if (!sig || !Number.isFinite(Number(sig.entry))) return null;

        const isBuySignal = sig.direction === 'BUY';
        const optType = isBuySignal ? 'CE' : 'PE';
        const isCall = optType === 'CE';
        const rawSpotEntry = Number(sig.entry);
        const refCandle = Number(candleRefPrice);
        // Guard against stale signal entries drifting away from actual candle close
        let spotEntry = (Number.isFinite(refCandle) && refCandle > 0 && Math.abs(rawSpotEntry - refCandle) / refCandle > 0.015)
            ? refCandle
            : rawSpotEntry;

        const isInrMetal = isGoldOrSilverInrSymbol(chartSymbol);
        const optDecimals = isInrMetal ? 0 : 2;
        const isUsdChain = Boolean(ocData && String(ocData.currency || '').toUpperCase() === 'USD');
        const hasLiveRows = Boolean(ocData && Array.isArray(ocData.rows) && ocData.rows.length > 0);

        // If a far-month futures chart diverges >5% from the current-month live INR Option Chain spot,
        // anchor the strike to the live Option Chain spot so the strike & live option premium always match.
        const liveOcSpot = (!isUsdChain && Number.isFinite(Number(ocData?.spotPrice)) && Number(ocData.spotPrice) > 0)
            ? Number(ocData.spotPrice)
            : 0;
        if (liveOcSpot > 0 && Math.abs(spotEntry - liveOcSpot) / liveOcSpot > 0.05) {
            spotEntry = liveOcSpot;
        }

        const strikeStep = getOptionStrikeStep(chartSymbol, ocData, spotEntry);
        const optBaseName = resolveOptionBaseTicker(chartSymbol, ocSymbol);

        // Snap ATM strike to an actual exchange-listed strike whenever live INR Option Chain rows exist
        const parsedForcedStrike = Number(forcedAtmStrike);
        let atmStrike = (Number.isFinite(parsedForcedStrike) && parsedForcedStrike > 0)
            ? parsedForcedStrike
            : Math.round(spotEntry / strikeStep) * strikeStep;
        let exactRow = null;
        if (hasLiveRows && !isUsdChain) {
            let bestDiff = Infinity;
            const lookupSpot = (Number.isFinite(parsedForcedStrike) && parsedForcedStrike > 0) ? parsedForcedStrike : spotEntry;
            for (let i = 0; i < ocData.rows.length; i++) {
                const r = ocData.rows[i];
                const st = Number(r?.strike);
                if (!Number.isFinite(st) || st <= 0) continue;
                const d = Math.abs(st - lookupSpot);
                if (d < bestDiff) {
                    bestDiff = d;
                    exactRow = r;
                }
            }
            if (!(Number.isFinite(parsedForcedStrike) && parsedForcedStrike > 0) && exactRow && bestDiff <= strikeStep * 1.5) {
                atmStrike = Number(exactRow.strike);
            }
        }

        const rawStrike = Math.round(atmStrike);
        const strikeFormatted = rawStrike.toLocaleString('en-IN');
        const resolvedExpiryIso = resolveCurrentMonthOptionExpiry(ocData, chartSymbol, ocSymbol) || String(ocData?.expiry || '').trim();
        const expiryIso = resolvedExpiryIso;
        const expiryTag = formatOptionExpiryTag(expiryIso);
        const lotSize = getLotSizeForSymbol(optBaseName || chartSymbol, Number(ocData?.lotSize) || 0);
        const expiringToday = isExpiringTodayIst(expiryIso);
        const contractLabel = `${optBaseName} ${strikeFormatted} ${optType}`;
        const unifiedContractLabel = formatUnifiedScriptName({
            symbol: optBaseName,
            expiryTag,
            strike: rawStrike,
            optType,
            lotSize,
            pipeMode: false
        });

        let isLiveOc = false;
        let liveAtmLtp = null;

        if (hasLiveRows) {
            const ocSpot = Number(ocData.spotPrice) || spotEntry;
            let chainAtmRow = ocData.rows.find(r => r && r.isAtm);
            if (!chainAtmRow) {
                let bestD = Infinity;
                for (let i = 0; i < ocData.rows.length; i++) {
                    const r = ocData.rows[i];
                    const d = Math.abs(Number(r.strike) - ocSpot);
                    if (d < bestD) { bestD = d; chainAtmRow = r; }
                }
            }

            if (isInrMetal && isUsdChain) {
                // Evaluate MCX INR parity cleanly at the signal candle's spotPrice & strike
                const mcxRef = Number(ocData.mcxInr?.price) || spotEntry;
                const usdSpot = Number(ocData.spotPrice) || Number(chainAtmRow?.strike) || 0;
                const parity = (usdSpot > 0 && mcxRef > 0) ? (mcxRef / usdSpot) : 0;
                if (parity > 0 && Math.abs(mcxRef - spotEntry) > strikeStep * 1.5) {
                    const ctx = buildOptionCurveContext({ ocData, chartSymbol, liveSpot: mcxRef, customStrike: atmStrike });
                    const atEntry = ctx.evalAtSpot(spotEntry);
                    const curveVal = isCall ? atEntry.ce : atEntry.pe;
                    if (Number.isFinite(curveVal) && curveVal > 0) {
                        liveAtmLtp = curveVal;
                        isLiveOc = true;
                    }
                }
                if (!isLiveOc) {
                    const rawLeg = isCall ? Number(chainAtmRow?.ceLtp) : Number(chainAtmRow?.peLtp);
                    const oppLeg = isCall ? Number(chainAtmRow?.peLtp) : Number(chainAtmRow?.ceLtp);
                    const chosenUsd = rawLeg > 0.05 ? rawLeg : (oppLeg > 0.05 ? oppLeg : 0);
                    if (parity > 0 && chosenUsd > 0) {
                        liveAtmLtp = chosenUsd * parity;
                        isLiveOc = true;
                    }
                }
            } else {
                const rawAtm = isCall ? Number(chainAtmRow?.ceLtp) : Number(chainAtmRow?.peLtp);
                const oppAtm = isCall ? Number(chainAtmRow?.peLtp) : Number(chainAtmRow?.ceLtp);
                const baseAtm = rawAtm >= 5 ? rawAtm : (oppAtm >= 5 ? oppAtm : (rawAtm > 0 ? rawAtm : oppAtm));
                const exactLtp = exactRow ? (isCall ? Number(exactRow.ceLtp) : Number(exactRow.peLtp)) : 0;

                if (exactLtp >= 5 && Math.abs(ocSpot - spotEntry) <= strikeStep * 0.6) {
                    liveAtmLtp = exactLtp;
                    isLiveOc = true;
                } else if (Math.abs(ocSpot - spotEntry) <= strikeStep * 2.5 && exactLtp < 5 && baseAtm >= 5) {
                    liveAtmLtp = baseAtm;
                    isLiveOc = true;
                } else {
                    const curveAnchor = liveOcSpot > 0 ? liveOcSpot : spotEntry;
                    const ctx = buildOptionCurveContext({ ocData, chartSymbol, liveSpot: curveAnchor, customStrike: atmStrike });
                    const atEntry = ctx.evalAtSpot(spotEntry);
                    const curveLtp = isCall ? atEntry.ce : atEntry.pe;
                    const curveDiverged = exactLtp >= 5
                        && Math.abs(ocSpot - spotEntry) <= spotEntry * 0.025
                        && Number.isFinite(curveLtp)
                        && (curveLtp > exactLtp * 2.5 || curveLtp < exactLtp * 0.35);
                    if (curveDiverged) {
                        liveAtmLtp = exactLtp;
                        isLiveOc = true;
                    } else if (Number.isFinite(curveLtp) && curveLtp > 0) {
                        liveAtmLtp = curveLtp;
                        isLiveOc = true;
                    } else if (baseAtm > 0) {
                        liveAtmLtp = baseAtm;
                        isLiveOc = true;
                    }
                }
            }
        }

        let optEntry;
        if (Number.isFinite(Number(lockedOptEntry)) && Number(lockedOptEntry) > 0) {
            optEntry = Number(lockedOptEntry);
        } else if (Number.isFinite(liveAtmLtp) && liveAtmLtp > 0) {
            optEntry = liveAtmLtp;
        } else {
            const symUp = String(chartSymbol || '').toUpperCase();
            let pct = 0.015;
            if (symUp === '^NSEI' || symUp === '^BSESN') pct = 0.0075;
            else if (symUp === '^NSEBANK') pct = 0.014;
            else if (symUp === 'GOLD_INR' || symUp === 'GOLDM_INR') pct = 0.026;
            else if (symUp === 'SILVER_INR' || symUp === 'SILVERM_INR') pct = 0.042;
            optEntry = Math.max(15, spotEntry * pct);
        }

        const spotDistT1 = Math.max(
            1,
            Number.isFinite(Number(sig.profitPts)) && Number(sig.profitPts) > 0
                ? Number(sig.profitPts)
                : Math.abs(Number(sig.tgt1 ?? sig.target) - rawSpotEntry)
        );
        const spotDistT2 = Math.max(
            spotDistT1,
            Number.isFinite(Number(sig.profitPts2)) && Number(sig.profitPts2) > 0
                ? Number(sig.profitPts2)
                : Math.abs(Number(sig.tgt2 ?? sig.target) - rawSpotEntry)
        );
        const spotDistSl1 = Math.max(
            1,
            Number.isFinite(Number(sig.riskPts1)) && Number(sig.riskPts1) > 0
                ? Number(sig.riskPts1)
                : Math.abs(rawSpotEntry - Number(sig.sl1 ?? sig.sl))
        );
        const spotDistSl2 = Math.max(
            spotDistSl1,
            Number.isFinite(Number(sig.riskPts)) && Number(sig.riskPts) > 0
                ? Number(sig.riskPts)
                : Math.abs(rawSpotEntry - Number(sig.sl2 ?? sig.sl))
        );

        const stepSafe = Math.max(1, strikeStep);
        const signedItmSteps = isCall ? ((spotEntry - atmStrike) / stepSafe) : ((atmStrike - spotEntry) / stepSafe);
        const baseDelta = clampNum(0.52 + clampNum(signedItmSteps * 0.14, -0.08, 0.09), 0.44, 0.61);
        const sigConviction = Number.isFinite(Number(sig.strengthScore))
            ? clampNum((Number(sig.strengthScore) - 62) / 36, 0, 1)
            : 0.45;
        const sigMovePot = Number.isFinite(Number(sig.movePotential))
            ? clampNum(Number(sig.movePotential), 0, 1)
            : sigConviction;
        const charMoveScale = Math.max(stepSafe * 2, spotEntry * 0.008);
        const gammaT1 = clampNum((spotDistT1 / charMoveScale) * 0.032 + sigMovePot * 0.028, 0, 0.075);
        const gammaT2 = clampNum((spotDistT2 / charMoveScale) * 0.042 + sigMovePot * 0.045, gammaT1 + 0.025, 0.16);
        const deltaT1 = clampNum(baseDelta + gammaT1, 0.45, 0.69);
        const deltaT2 = clampNum(baseDelta + gammaT2, deltaT1 + 0.025, 0.79);
        const deltaSl1 = clampNum(baseDelta - 0.065, 0.36, 0.50);
        const deltaSl2 = clampNum(baseDelta - 0.105, 0.31, 0.46);

        const optGain1 = Math.max(optDecimals === 0 ? 10 : 2, spotDistT1 * deltaT1);
        const optGain2 = Math.max(optGain1 + (optDecimals === 0 ? 10 : 2), spotDistT2 * deltaT2);

        const rawLoss1 = Math.max(optDecimals === 0 ? 8 : 2, spotDistSl1 * deltaSl1);
        const rawLoss2 = Math.max(rawLoss1 + (optDecimals === 0 ? 8 : 2), spotDistSl2 * deltaSl2);

        // Floor SL 2 cleanly above zero and guarantee strict ordering: optSl2 < optSl1 < optEntry < optTgt1 < optTgt2
        const minSl2 = Math.max(optDecimals === 0 ? 5 : 1, optEntry * 0.18);
        const rawSl2 = Math.max(minSl2, optEntry - rawLoss2);
        const maxSl1 = optEntry - Math.max(optDecimals === 0 ? 2 : 0.5, (optEntry - rawSl2) * 0.45);
        const rawSl1 = Math.min(maxSl1, Math.max(rawSl2 + Math.max(optDecimals === 0 ? 2 : 0.5, (optEntry - rawSl2) * 0.35), optEntry - rawLoss1));

        const rOptEntry = roundPrice(optEntry, optDecimals);
        const rOptEntry010 = roundEntryPrice010(rOptEntry);
        const rOptTgt1 = roundPrice(optEntry + optGain1, optDecimals);
        const rOptTgt2 = roundPrice(Math.max(rOptTgt1 + (optDecimals === 0 ? 5 : 1), optEntry + optGain2), optDecimals);
        const rOptSl2 = roundPrice(Math.min(rOptEntry - (optDecimals === 0 ? 4 : 1), rawSl2), optDecimals);
        const rOptSl1 = roundPrice(Math.min(rOptEntry - (optDecimals === 0 ? 2 : 0.5), Math.max(rOptSl2 + (optDecimals === 0 ? 2 : 0.5), rawSl1)), optDecimals);
        const rOptSlSingle = Math.max(1, Math.min(Math.floor(rOptEntry010) - 1 > 0 ? Math.floor(rOptEntry010) - 1 : 1, roundStopLossInt(rOptSl1)));

        const optPts1 = Math.max(1, Math.round(rOptTgt1 - rOptEntry));
        const optPts2 = Math.max(optPts1, Math.round(rOptTgt2 - rOptEntry));

        return {
            optType,
            atmStrike: rawStrike,
            strikeStep,
            optBaseName,
            contractLabel,
            unifiedContractLabel,
            lotSize,
            expiry: expiryIso,
            expiryTag,
            expiringToday,
            isLiveOc,
            optDecimals,
            optEntry: rOptEntry,
            optEntryRounded010: rOptEntry010,
            optTgt1: rOptTgt1,
            optTgt2: rOptTgt2,
            optSl: rOptSlSingle,
            optSl1: rOptSl1,
            optSl2: rOptSl2,
            optPts1,
            optPts2,
            spotPts1: Math.round(spotDistT1),
            spotPts2: Math.round(spotDistT2),
            liveAtmPrice: Number.isFinite(liveAtmLtp) && liveAtmLtp > 0 ? roundPrice(liveAtmLtp, optDecimals) : rOptEntry
        };
    }

    /**
     * Pure 3-tier AI Signal Window Placement Resolver.
     * Guarantees suggestion windows remain cleanly visible across ALL screen sizes
     * and layout modes (1x1 Single, Split 2, Grid 2x2, Cascade, Fullscreen Grid,
     * with or without Option Chain open, and even when candles trend diagonally
     * or the latest signal candle is scrolled near/outside the visible viewport).
     */
    function resolveAiSignalCardPlacements({
        items = [],
        paneW = 600,
        paneH = 380,
        candleObstacles = [],
        solver = null
    } = {}) {
        const list = Array.isArray(items) ? items : [];
        if (list.length === 0 || !Number.isFinite(paneW) || !Number.isFinite(paneH) || paneW < 80 || paneH < 80) {
            return [];
        }

        const safeMarginX = 6;
        const safeMarginY = 6;
        const obstacles = Array.isArray(candleObstacles) ? candleObstacles : [];
        const placedBoxes = [];
        const placementsByIndex = new Map();

        const computeSafeScale = (cardW, cardH) => {
            const cw = Math.max(1, Number(cardW) || 184);
            const ch = Math.max(1, Number(cardH) || 120);
            const maxW = Math.max(60, paneW - safeMarginX * 2);
            const maxH = Math.max(60, paneH - safeMarginY * 2);
            const raw = Math.min(1, maxW / cw, maxH / ch);
            return raw < 0.995 ? Math.max(0.56, Number(raw.toFixed(3))) : 1;
        };

        const isInView = (it) =>
            Number.isFinite(it.x) &&
            Number.isFinite(it.entryY) &&
            it.x >= -16 &&
            it.x <= paneW + 16;

        const clampAnchorX = (x) => Math.max(8, Math.min(paneW - 8, x));

        // Pass 1: Strict candle-avoiding placement (newest to oldest) for all in-view signals
        if (typeof solver === 'function') {
            for (let i = list.length - 1; i >= 0; i--) {
                const it = list[i];
                if (!isInView(it)) continue;
                const cardW = Math.max(1, Number(it.cardW) || 184);
                const cardH = Math.max(1, Number(it.cardH) || 120);
                const anchorX = clampAnchorX(it.x);
                const placed = solver({
                    x: anchorX,
                    highY: Number.isFinite(it.highY) ? it.highY : it.entryY,
                    lowY: Number.isFinite(it.lowY) ? it.lowY : it.entryY,
                    entryY: it.entryY,
                    anchorIdx: Number.isFinite(it.anchorIdx) ? it.anchorIdx : -1,
                    cardW,
                    cardH,
                    paneW,
                    paneH,
                    isCall: Boolean(it.isCall),
                    placedBoxes,
                    candleObstacles: obstacles,
                    markerClearGap: 8
                });
                if (placed) {
                    placedBoxes.push({ left: placed.left, top: placed.top, w: cardW, h: cardH });
                    placementsByIndex.set(i, {
                        index: i,
                        left: placed.left,
                        top: placed.top,
                        scale: 1,
                        effW: cardW,
                        effH: cardH,
                        line: placed.line || null,
                        transformOrigin: placed.transformOrigin || 'center center',
                        isPinnedFallback: false
                    });
                }
            }

            // Pass 2: Candle-relaxed guarantee for ALL layouts (Single, Split, Grid 2x2, Cascade, Fullscreen)
            // Ensures at least 2 recent signals on wide panes (or 1 on compact panes) are visible without card-to-card overlap
            const minGuaranteed = (paneW >= 460 && paneH >= 220) ? 2 : 1;
            if (placementsByIndex.size < minGuaranteed) {
                for (let i = list.length - 1; i >= 0 && placementsByIndex.size < minGuaranteed; i--) {
                    if (placementsByIndex.has(i)) continue;
                    const it = list[i];
                    if (!isInView(it)) continue;
                    const cardW = Math.max(1, Number(it.cardW) || 184);
                    const cardH = Math.max(1, Number(it.cardH) || 120);
                    const scale = computeSafeScale(cardW, cardH);
                    const effW = Math.max(1, Math.round(cardW * scale));
                    const effH = Math.max(1, Math.round(cardH * scale));
                    const anchorX = clampAnchorX(it.x);
                    const placed = solver({
                        x: anchorX,
                        highY: Number.isFinite(it.highY) ? it.highY : it.entryY,
                        lowY: Number.isFinite(it.lowY) ? it.lowY : it.entryY,
                        entryY: it.entryY,
                        anchorIdx: Number.isFinite(it.anchorIdx) ? it.anchorIdx : -1,
                        cardW: effW,
                        cardH: effH,
                        paneW,
                        paneH,
                        isCall: Boolean(it.isCall),
                        placedBoxes,
                        candleObstacles: [],
                        markerClearGap: 4
                    });
                    if (placed) {
                        placedBoxes.push({ left: placed.left, top: placed.top, w: effW, h: effH });
                        placementsByIndex.set(i, {
                            index: i,
                            left: placed.left,
                            top: placed.top,
                            scale,
                            effW,
                            effH,
                            line: placed.line || null,
                            transformOrigin: scale < 0.995 ? 'top left' : (placed.transformOrigin || 'center center'),
                            isPinnedFallback: false
                        });
                    }
                }
            }
        }

        // Pass 3: 100% Zero-Blank-Screen Safety Net
        // If NO card could be placed (e.g. signal candles scrolled off-screen, or ultra-small pane),
        // always display the most recent signal cleanly docked in the least-occupied corner inside the chart.
        if (placementsByIndex.size === 0) {
            let bestIdx = list.length - 1;
            let bestDist = Infinity;
            for (let i = list.length - 1; i >= 0; i--) {
                const it = list[i];
                if (Number.isFinite(it.x) && Number.isFinite(it.entryY)) {
                    const dist = it.x < 0 ? -it.x : (it.x > paneW ? it.x - paneW : 0);
                    if (dist === 0) {
                        bestIdx = i;
                        break;
                    }
                    if (dist < bestDist) {
                        bestDist = dist;
                        bestIdx = i;
                    }
                }
            }

            const it = list[bestIdx];
            const cardW = Math.max(1, Number(it.cardW) || 184);
            const cardH = Math.max(1, Number(it.cardH) || 120);
            const scale = computeSafeScale(cardW, cardH);
            const effW = Math.max(1, Math.round(cardW * scale));
            const effH = Math.max(1, Math.round(cardH * scale));
            const maxLeft = Math.max(safeMarginX, Math.round(paneW - effW - safeMarginX));
            const maxTop = Math.max(safeMarginY, Math.round(paneH - effH - safeMarginY));

            let left = maxLeft;
            if (Number.isFinite(it.x)) {
                if (it.x < 0) left = safeMarginX;
                else if (it.x > paneW) left = maxLeft;
                else left = Math.max(safeMarginX, Math.min(maxLeft, Math.round(it.x - effW / 2)));
            }

            // Pick top vs bottom slot with fewer candle overlaps
            const topCandidate = safeMarginY;
            const botCandidate = maxTop;
            const countCandleHits = (cx, cy) => {
                let hits = 0;
                for (let k = 0; k < obstacles.length; k++) {
                    const ob = obstacles[k];
                    const hw = (ob.halfW || 4) + 4;
                    if (cx < ob.x + hw && cx + effW > ob.x - hw && cy < ob.bottomY + 4 && cy + effH > ob.topY - 4) {
                        hits++;
                    }
                }
                return hits;
            };
            const topHits = countCandleHits(left, topCandidate);
            const botHits = countCandleHits(left, botCandidate);
            let top;
            if (topHits !== botHits) {
                top = topHits < botHits ? topCandidate : botCandidate;
            } else if (Number.isFinite(it.entryY)) {
                top = it.entryY > paneH * 0.52 ? topCandidate : botCandidate;
            } else {
                top = topCandidate;
            }

            let line = null;
            if (Number.isFinite(it.x) && Number.isFinite(it.entryY) && it.x >= 4 && it.x <= paneW - 4) {
                const isCardBelow = (top + effH / 2) >= it.entryY;
                const targetY = isCardBelow
                    ? Math.max(safeMarginY + 2, Math.min(paneH - safeMarginY - 2, (Number.isFinite(it.lowY) ? it.lowY : it.entryY) + 2))
                    : Math.max(safeMarginY + 2, Math.min(paneH - safeMarginY - 2, (Number.isFinite(it.highY) ? it.highY : it.entryY) - 2));
                const edgeX = Math.max(left + 12, Math.min(left + effW - 12, it.x));
                const edgeY = isCardBelow ? top : top + effH;
                line = {
                    x1: Number(edgeX.toFixed(1)),
                    y1: Number(edgeY.toFixed(1)),
                    x2: Number(it.x.toFixed(1)),
                    y2: Number(targetY.toFixed(1))
                };
            }

            placementsByIndex.set(bestIdx, {
                index: bestIdx,
                left,
                top,
                scale,
                effW,
                effH,
                line,
                transformOrigin: 'top left',
                isPinnedFallback: true
            });
        }

        return Array.from(placementsByIndex.values());
    }

    /**
     * Computes a clean non-overlapping leader connector line linking an outcome candle
     * (Target 1 / Target 2 Achieved or Stop Loss Triggered) directly back to its
     * placed Suggestion Window edge.
     */
    function computeOutcomeLeaderConnector({
        boxLeft,
        boxTop,
        boxW,
        boxH,
        outX,
        outHighY = null,
        outLowY = null,
        outPriceY = null,
        entryX = null,
        paneW = 600,
        paneH = 380
    } = {}) {
        const bL = Number(boxLeft);
        const bT = Number(boxTop);
        const bW = Number(boxW);
        const bH = Number(boxH);
        const rawOutX = Number(outX);
        const pW = Number(paneW);
        const pH = Number(paneH);

        if (
            !Number.isFinite(bL) || !Number.isFinite(bT) ||
            !Number.isFinite(bW) || bW <= 0 ||
            !Number.isFinite(bH) || bH <= 0 ||
            !Number.isFinite(rawOutX) ||
            !Number.isFinite(pW) || pW < 60 ||
            !Number.isFinite(pH) || pH < 60
        ) {
            return null;
        }

        // Skip outcome arrows when the outcome candle itself is scrolled off-screen
        if (rawOutX < -10 || rawOutX > pW + 10) {
            return null;
        }

        const pY = Number.isFinite(Number(outPriceY)) ? Number(outPriceY) : null;
        const hY = Number.isFinite(Number(outHighY)) ? Number(outHighY) : pY;
        const lY = Number.isFinite(Number(outLowY)) ? Number(outLowY) : pY;
        if (!Number.isFinite(pY) && !Number.isFinite(hY) && !Number.isFinite(lY)) {
            return null;
        }

        const topCandleY = Math.min(
            Number.isFinite(hY) ? hY : pY,
            Number.isFinite(lY) ? lY : pY
        );
        const botCandleY = Math.max(
            Number.isFinite(hY) ? hY : pY,
            Number.isFinite(lY) ? lY : pY
        );
        const exactPriceY = Number.isFinite(pY) ? pY : (topCandleY + botCandleY) / 2;

        const targetX = clampNum(rawOutX, 4, pW - 4);
        const boxRight = bL + bW;
        const boxBottom = bT + bH;
        const cardMidY = bT + bH / 2;

        // Target point (x2, y2) on the outcome candle facing the card (without burying the arrowhead inside candle wicks)
        let rawTargetY;
        if (boxBottom < topCandleY - 4) {
            rawTargetY = topCandleY - 2;
        } else if (bT > botCandleY + 4) {
            rawTargetY = botCandleY + 2;
        } else {
            rawTargetY = clampNum(exactPriceY, topCandleY - 2, botCandleY + 2);
        }
        const targetY = clampNum(rawTargetY, 4, pH - 4);

        // Anchor point (x1, y1) on the nearest edge of the Suggestion Window card
        let fromX;
        let fromY;
        if (boxBottom < targetY - 6) {
            fromY = boxBottom;
            fromX = clampNum(targetX, bL + 14, boxRight - 14);
        } else if (bT > targetY + 6) {
            fromY = bT;
            fromX = clampNum(targetX, bL + 14, boxRight - 14);
        } else if (targetX >= boxRight) {
            fromX = boxRight;
            fromY = clampNum(targetY, bT + 14, boxBottom - 14);
        } else if (targetX <= bL) {
            fromX = bL;
            fromY = clampNum(targetY, bT + 14, boxBottom - 14);
        } else {
            // Card overlaps vertically & horizontally near outcome bar -> attach to top/bottom facing card side
            const aboveCard = cardMidY <= exactPriceY;
            fromY = aboveCard ? boxBottom : bT;
            fromX = clampNum(targetX, bL + 14, boxRight - 14);
        }

        // Prevent horizontal card-edge anchor from landing right on top of the Entry leader anchor
        if ((fromY === bT || fromY === boxBottom) && Number.isFinite(Number(entryX)) && bW > 36) {
            const entryEdgeX = clampNum(Number(entryX), bL + 12, boxRight - 12);
            if (Math.abs(fromX - entryEdgeX) < 12) {
                const shiftDir = targetX >= entryEdgeX ? 1 : -1;
                const alt = clampNum(entryEdgeX + shiftDir * 14, bL + 14, boxRight - 14);
                if (Math.abs(alt - entryEdgeX) >= 8) {
                    fromX = alt;
                } else {
                    fromX = clampNum(entryEdgeX - shiftDir * 14, bL + 14, boxRight - 14);
                }
            }
        }

        const dist = Math.hypot(targetX - fromX, targetY - fromY);
        if (dist < 4) return null;

        return {
            x1: Number(fromX.toFixed(1)),
            y1: Number(fromY.toFixed(1)),
            x2: Number(targetX.toFixed(1)),
            y2: Number(targetY.toFixed(1))
        };
    }

    /**
     * Builds a normalized live INR Option Chain pricing context for a chart segment
     * so the side-by-side CE & PE Price Scales align pixel-for-pixel with the chart's
     * right price axis (live ATM LTP at current price, real Delta/Gamma across Y levels).
     */
    function buildOptionCurveContext({ ocData, chartSymbol, liveSpot, customStrike = null }) {
        const isInrMetal = isGoldOrSilverInrSymbol(chartSymbol);
        const optDecimals = isInrMetal ? 0 : 2;
        const isUsdChain = Boolean(ocData && String(ocData.currency || '').toUpperCase() === 'USD');
        const hasLiveRows = Boolean(ocData && Array.isArray(ocData.rows) && ocData.rows.length > 0);
        const refChartSpot = Number.isFinite(Number(liveSpot)) && Number(liveSpot) > 0
            ? Number(liveSpot)
            : ((!isUsdChain && Number.isFinite(Number(ocData?.spotPrice)) && Number(ocData.spotPrice) > 0)
                ? Number(ocData.spotPrice)
                : 0);

        const strikeStep = getOptionStrikeStep(chartSymbol, ocData, refChartSpot);
        const expiryIso = String(ocData?.expiry || ocData?.activeExpiry || '').trim();
        const expiryTag = formatOptionExpiryTag(expiryIso);

        const cePoints = [];
        const pePoints = [];
        const allStrikes = [];
        let isLiveOc = false;
        let ocSpot = refChartSpot;

        if (hasLiveRows) {
            let parity = 1;
            if (isInrMetal && isUsdChain) {
                const usdSpot = Number(ocData.spotPrice) || 0;
                const mcxRef = Number(ocData.mcxInr?.price) || refChartSpot;
                if (usdSpot > 0 && mcxRef > 0) {
                    parity = mcxRef / usdSpot;
                    ocSpot = mcxRef;
                }
            } else if (Number.isFinite(Number(ocData.spotPrice)) && Number(ocData.spotPrice) > 0) {
                ocSpot = Number(ocData.spotPrice);
            }

            const sortedRows = ocData.rows
                .filter(r => r && Number.isFinite(Number(r.strike)) && Number(r.strike) > 0)
                .map(r => ({
                    strike: Number(r.strike) * parity,
                    ce: Number(r.ceLtp) * parity,
                    pe: Number(r.peLtp) * parity,
                    isAtm: Boolean(r.isAtm)
                }))
                .sort((a, b) => a.strike - b.strike);

            for (let i = 0; i < sortedRows.length; i++) {
                const row = sortedRows[i];
                allStrikes.push(row.strike);
                if (Number.isFinite(row.ce) && row.ce > 0) {
                    cePoints.push({ k: row.strike, v: row.ce });
                }
                if (Number.isFinite(row.pe) && row.pe > 0) {
                    pePoints.push({ k: row.strike, v: row.pe });
                }
            }

            // Repair stale/illiquid deep-ITM or OTM prints (common on BSE SENSEX / MCX illiquid strikes)
            // by sweeping outward from the liquid ATM anchor while preserving every valid live LTP verbatim.
            const cleanCurveFromAtm = (pts, isCall) => {
                if (pts.length < 2) return;
                let aIdx = 0;
                let bestD = Infinity;
                for (let i = 0; i < pts.length; i++) {
                    const d = Math.abs(pts[i].k - ocSpot);
                    if (d < bestD) { bestD = d; aIdx = i; }
                }
                const stepUnit = Math.max(1, strikeStep || 50);
                if (isCall) {
                    // Sweep LEFT (ITM Calls: lower strikes MUST have higher price, rising ~0.52..0.90 per point)
                    for (let i = aIdx - 1; i >= 0; i--) {
                        const dk = Math.max(0, pts[i + 1].k - pts[i].k);
                        const stepsOut = Math.max(1, (pts[aIdx].k - pts[i].k) / stepUnit);
                        const expDelta = Math.min(0.90, 0.52 + 0.06 * stepsOut);
                        const minVal = pts[i + 1].v + dk * Math.min(0.45, expDelta * 0.8);
                        const maxVal = pts[i + 1].v + dk * 1.02;
                        if (pts[i].v < minVal || pts[i].v > maxVal) {
                            pts[i].v = pts[i + 1].v + dk * expDelta;
                        }
                    }
                    // Sweep RIGHT (OTM Calls: higher strikes MUST have lower price)
                    for (let i = aIdx + 1; i < pts.length; i++) {
                        const dk = Math.max(0, pts[i].k - pts[i - 1].k);
                        if (pts[i].v >= pts[i - 1].v) {
                            const scale = Math.max(stepUnit * 2.5, pts[i - 1].v * 2.0, 10);
                            pts[i].v = Math.max(0.05, pts[i - 1].v * Math.exp(-dk / scale));
                        }
                    }
                } else {
                    // Sweep RIGHT (ITM Puts: higher strikes MUST have higher price, rising ~0.52..0.90 per point)
                    for (let i = aIdx + 1; i < pts.length; i++) {
                        const dk = Math.max(0, pts[i].k - pts[i - 1].k);
                        const stepsOut = Math.max(1, (pts[i].k - pts[aIdx].k) / stepUnit);
                        const expDelta = Math.min(0.90, 0.52 + 0.06 * stepsOut);
                        const minVal = pts[i - 1].v + dk * Math.min(0.45, expDelta * 0.8);
                        const maxVal = pts[i - 1].v + dk * 1.02;
                        if (pts[i].v < minVal || pts[i].v > maxVal) {
                            pts[i].v = pts[i - 1].v + dk * expDelta;
                        }
                    }
                    // Sweep LEFT (OTM Puts: lower strikes MUST have lower price)
                    for (let i = aIdx - 1; i >= 0; i--) {
                        const dk = Math.max(0, pts[i + 1].k - pts[i].k);
                        if (pts[i].v >= pts[i + 1].v) {
                            const scale = Math.max(stepUnit * 2.5, pts[i + 1].v * 2.0, 10);
                            pts[i].v = Math.max(0.05, pts[i + 1].v * Math.exp(-dk / scale));
                        }
                    }
                }
            };
            cleanCurveFromAtm(cePoints, true);
            cleanCurveFromAtm(pePoints, false);
            isLiveOc = cePoints.length > 0 || pePoints.length > 0;
        }

        // Resolve active strike (custom strike if chosen, else live ATM strike from Option Chain)
        let atmStrike = refChartSpot > 0 ? (Math.round(refChartSpot / strikeStep) * strikeStep) : 0;
        if (allStrikes.length > 0 && ocSpot > 0) {
            let bestDiff = Infinity;
            let bestStrike = atmStrike;
            for (let i = 0; i < allStrikes.length; i++) {
                const d = Math.abs(allStrikes[i] - ocSpot);
                if (d < bestDiff) {
                    bestDiff = d;
                    bestStrike = allStrikes[i];
                }
            }
            if (bestStrike > 0) atmStrike = bestStrike;
        }

        const parsedCustom = Number(customStrike);
        const activeStrike = (Number.isFinite(parsedCustom) && parsedCustom > 0) ? parsedCustom : atmStrike;

        // Nearby strikes around ATM for optional quick strike selector (-5 to +5)
        let nearbyStrikes = [];
        if (allStrikes.length > 0) {
            let atmIdx = 0;
            let minD = Infinity;
            for (let i = 0; i < allStrikes.length; i++) {
                const d = Math.abs(allStrikes[i] - atmStrike);
                if (d < minD) { minD = d; atmIdx = i; }
            }
            const lo = Math.max(0, atmIdx - 5);
            const hi = Math.min(allStrikes.length - 1, atmIdx + 5);
            nearbyStrikes = allStrikes.slice(lo, hi + 1);
        } else if (atmStrike > 0 && strikeStep > 0) {
            for (let k = -4; k <= 4; k++) {
                const st = atmStrike + k * strikeStep;
                if (st > 0) nearbyStrikes.push(st);
            }
        }

        const symUp = String(chartSymbol || '').toUpperCase();
        let fallbackPct = 0.015;
        if (symUp === '^NSEI' || symUp === '^BSESN') fallbackPct = 0.0075;
        else if (symUp === '^NSEBANK') fallbackPct = 0.014;
        else if (symUp === 'GOLD_INR' || symUp === 'GOLDM_INR') fallbackPct = 0.026;
        else if (symUp === 'SILVER_INR' || symUp === 'SILVERM_INR') fallbackPct = 0.042;
        const fallbackAtmVal = Math.max(12, (refChartSpot || ocSpot || 1000) * fallbackPct);

        const anchorSpot = refChartSpot > 0 ? refChartSpot : ocSpot;
        const minFloor = optDecimals === 0 ? 1 : 0.05;

        const evalSide = (points, targetSpot, isCall) => {
            const spotNum = Number(targetSpot);
            if (!Number.isFinite(spotNum) || spotNum <= 0 || !Number.isFinite(anchorSpot) || anchorSpot <= 0) {
                return null;
            }
            // Moneyness shift: when spot moves by dS = targetSpot - anchorSpot, our option at activeStrike
            // behaves like an option at effectiveStrike = activeStrike - dS on today's live curve.
            // At targetSpot === anchorSpot, effK === activeStrike -> exact live Option Chain LTP!
            const effK = activeStrike - (spotNum - anchorSpot);

            if (points.length === 0) {
                const moneyness = isCall ? (spotNum - activeStrike) : (activeStrike - spotNum);
                const val = 0.5 * (moneyness + Math.sqrt(moneyness * moneyness + 4 * fallbackAtmVal * fallbackAtmVal));
                return roundPrice(Math.max(minFloor, val), optDecimals);
            }

            if (points.length === 1) {
                const p = points[0];
                const dk = isCall ? (p.k - effK) : (effK - p.k);
                const val = Math.max(minFloor, p.v + dk * 0.52);
                return roundPrice(val, optDecimals);
            }

            const first = points[0];
            const last = points[points.length - 1];
            let raw;
            if (effK <= first.k) {
                const dk = first.k - effK;
                if (isCall) {
                    raw = first.v + dk * 0.90;
                } else {
                    const scale = Math.max(strikeStep * 2.5, first.v * 2.2, 10);
                    raw = Math.max(minFloor, first.v * Math.exp(-dk / scale));
                }
            } else if (effK >= last.k) {
                const dk = effK - last.k;
                if (isCall) {
                    const scale = Math.max(strikeStep * 2.5, last.v * 2.2, 10);
                    raw = Math.max(minFloor, last.v * Math.exp(-dk / scale));
                } else {
                    raw = last.v + dk * 0.90;
                }
            } else {
                // Binary search bracketing strikes in live Option Chain
                let lo = 0;
                let hi = points.length - 1;
                while (hi - lo > 1) {
                    const mid = (lo + hi) >> 1;
                    if (points[mid].k <= effK) lo = mid;
                    else hi = mid;
                }
                const p0 = points[lo];
                const p1 = points[hi];
                const span = Math.max(1e-6, p1.k - p0.k);
                const t = Math.max(0, Math.min(1, (effK - p0.k) / span));
                raw = p0.v + (p1.v - p0.v) * t;
            }
            return roundPrice(Math.max(minFloor, raw), optDecimals);
        };

        return {
            activeStrike,
            atmStrike,
            strikeStep,
            expiry: expiryIso,
            expiryTag,
            isLiveOc,
            optDecimals,
            anchorSpot,
            nearbyStrikes,
            cePoints,
            pePoints,
            evalAtSpot(targetSpot) {
                return {
                    ce: evalSide(cePoints, targetSpot, true),
                    pe: evalSide(pePoints, targetSpot, false)
                };
            }
        };
    }

    /**
     * Pure evaluator: maps a given underlying chart price level to its live-calibrated
     * Call (CE) and Put (PE) option prices for the segment's active expiry & strike.
     */
    function computeOptionPricesForSpotLevel(targetSpot, ocData, chartSymbol, liveSpot, customStrike = null) {
        const ctx = buildOptionCurveContext({ ocData, chartSymbol, liveSpot, customStrike });
        const vals = ctx.evalAtSpot(targetSpot);
        return {
            activeStrike: ctx.activeStrike,
            atmStrike: ctx.atmStrike,
            expiryTag: ctx.expiryTag,
            isLiveOc: ctx.isLiveOc,
            optDecimals: ctx.optDecimals,
            ce: vals.ce,
            pe: vals.pe
        };
    }

    /**
     * Pure evaluator: calculates the ATM Call (CE) and Put (PE) Open, High, Low,
     * and Close prices for any hovered candle at the time that candle formed.
     * - Snaps the ATM strike directly from that candle's close price (matching Suggestion Windows)
     * - Maps spot High -> CE High / PE Low and spot Low -> CE Low / PE High cleanly
     * - Anchors intraday pricing to live Option Chain spot (with >5% far-month basis adjustment)
     */
    function computeCandleAtmOptionOhlc(bar, ocData, chartSymbol, liveSpot = null, ocSymbol = '') {
        if (!bar) return null;
        const rawO = Number(bar.open);
        const rawH = Number(bar.high);
        const rawL = Number(bar.low);
        const rawC = Number(bar.close);
        if (
            !Number.isFinite(rawO) || rawO <= 0 ||
            !Number.isFinite(rawH) || rawH <= 0 ||
            !Number.isFinite(rawL) || rawL <= 0 ||
            !Number.isFinite(rawC) || rawC <= 0
        ) {
            return null;
        }

        const effHigh = Math.max(rawH, rawO, rawC);
        const effLow = Math.min(rawL, rawO, rawC);
        const isInrMetal = isGoldOrSilverInrSymbol(chartSymbol);
        const isUsdChain = Boolean(ocData && String(ocData.currency || '').toUpperCase() === 'USD');
        const hasLiveRows = Boolean(ocData && Array.isArray(ocData.rows) && ocData.rows.length > 0);
        const ocSpot = (!isUsdChain && Number.isFinite(Number(ocData?.spotPrice)) && Number(ocData.spotPrice) > 0)
            ? Number(ocData.spotPrice)
            : 0;
        const chartRefSpot = Number.isFinite(Number(liveSpot)) && Number(liveSpot) > 0 ? Number(liveSpot) : 0;

        // If hovering a far-month futures chart that diverges >5% from the active INR Option Chain spot,
        // translate bar OHLC by the live futures-to-OC basis so ATM strike & option OHLC match the option chain.
        const basisOffset = (ocSpot > 0 && chartRefSpot > 0 && Math.abs(chartRefSpot - ocSpot) / ocSpot > 0.05)
            ? (chartRefSpot - ocSpot)
            : 0;

        const mO = Math.max(1e-4, rawO - basisOffset);
        const mH = Math.max(1e-4, effHigh - basisOffset);
        const mL = Math.max(1e-4, effLow - basisOffset);
        const mC = Math.max(1e-4, rawC - basisOffset);

        const strikeStep = getOptionStrikeStep(chartSymbol, ocData, mC);
        let candleAtmStrike = Math.round(mC / strikeStep) * strikeStep;
        if (hasLiveRows && !isUsdChain) {
            let bestDiff = Infinity;
            let bestRowStrike = null;
            for (let i = 0; i < ocData.rows.length; i++) {
                const st = Number(ocData.rows[i]?.strike);
                if (!Number.isFinite(st) || st <= 0) continue;
                const d = Math.abs(st - mC);
                if (d < bestDiff) {
                    bestDiff = d;
                    bestRowStrike = st;
                }
            }
            if (bestRowStrike !== null && bestDiff <= strikeStep * 1.5) {
                candleAtmStrike = bestRowStrike;
            }
        }
        if (!Number.isFinite(candleAtmStrike) || candleAtmStrike <= 0) return null;

        // Anchor volatility/LTP curve at live Option Chain spot when available, else at candle close
        const curveAnchorSpot = (isInrMetal && isUsdChain && Number(ocData?.mcxInr?.price) > 0)
            ? Number(ocData.mcxInr.price)
            : (ocSpot > 0 ? ocSpot : mC);

        const ctx = buildOptionCurveContext({
            ocData,
            chartSymbol,
            liveSpot: curveAnchorSpot,
            customStrike: candleAtmStrike
        });

        const atO = ctx.evalAtSpot(mO);
        const atH = ctx.evalAtSpot(mH);
        const atL = ctx.evalAtSpot(mL);
        const atC = ctx.evalAtSpot(mC);

        if (atO.ce === null || atH.ce === null || atL.ce === null || atC.ce === null ||
            atO.pe === null || atH.pe === null || atL.pe === null || atC.pe === null) {
            return null;
        }

        const ceOpen = atO.ce;
        const ceClose = atC.ce;
        const ceHigh = Math.max(atH.ce, ceOpen, ceClose);
        const ceLow = Math.min(atL.ce, ceOpen, ceClose);

        // Put (PE) moves inversely with spot: candle Low produces Put High, candle High produces Put Low
        const peOpen = atO.pe;
        const peClose = atC.pe;
        const peHigh = Math.max(atL.pe, peOpen, peClose);
        const peLow = Math.min(atH.pe, peOpen, peClose);

        const optBaseName = resolveOptionBaseTicker(chartSymbol, ocSymbol);
        const strikeFormatted = Math.round(candleAtmStrike).toLocaleString('en-IN');

        return {
            atmStrike: candleAtmStrike,
            strikeStep,
            strikeFormatted,
            optBaseName,
            ceLabel: `${optBaseName} ${strikeFormatted} CE`,
            peLabel: `${optBaseName} ${strikeFormatted} PE`,
            expiry: ctx.expiry,
            expiryTag: ctx.expiryTag,
            isLiveOc: ctx.isLiveOc,
            optDecimals: ctx.optDecimals,
            ce: {
                open: ceOpen,
                high: ceHigh,
                low: ceLow,
                close: ceClose,
                diff: roundPrice(ceClose - ceOpen, ctx.optDecimals)
            },
            pe: {
                open: peOpen,
                high: peHigh,
                low: peLow,
                close: peClose,
                diff: roundPrice(peClose - peOpen, ctx.optDecimals)
            }
        };
    }

    /**
     * Pure vertical price-ladder generator for the parallel Call (CE) & Put (PE) price series
     * aligned pixel-for-pixel beside the chart's right-hand price scale.
     */
    function buildOptionPriceScaleTicks({
        paneHeight = 320,
        priceToY = null,
        yToPrice = null,
        liveSpot = null,
        crosshairY = null,
        crosshairPrice = null,
        ocData = null,
        chartSymbol = '^NSEI',
        customStrike = null
    } = {}) {
        const h = Math.max(80, Math.floor(Number(paneHeight) || 0));
        const ctx = buildOptionCurveContext({ ocData, chartSymbol, liveSpot, customStrike });

        const topPad = 24;
        const botPad = 14;
        const usableH = Math.max(40, h - topPad - botPad);

        let topPrice = null;
        let botPrice = null;
        if (typeof yToPrice === 'function') {
            try {
                topPrice = Number(yToPrice(topPad));
                botPrice = Number(yToPrice(h - botPad));
            } catch (_) {}
        }

        const ticks = [];
        if (Number.isFinite(topPrice) && Number.isFinite(botPrice) && topPrice > botPrice && topPrice > 0) {
            const targetCount = Math.max(4, Math.min(11, Math.floor(usableH / 38)));
            const priceSpan = topPrice - botPrice;
            const rawStep = priceSpan / targetCount;
            const pow10 = Math.pow(10, Math.floor(Math.log10(Math.max(1e-6, rawStep))));
            const norm = rawStep / pow10;
            let niceFactor = 1;
            if (norm <= 1.2) niceFactor = 1;
            else if (norm <= 2.4) niceFactor = 2;
            else if (norm <= 5.5) niceFactor = 5;
            else niceFactor = 10;
            const niceStep = niceFactor * pow10;

            const startP = Math.ceil(botPrice / niceStep) * niceStep;
            const maxLoops = 24;
            let count = 0;
            for (let p = startP; p <= topPrice + niceStep * 0.001 && count < maxLoops; p += niceStep, count++) {
                let y = null;
                if (typeof priceToY === 'function') {
                    try { y = Number(priceToY(p)); } catch (_) {}
                } else {
                    y = topPad + ((topPrice - p) / priceSpan) * usableH;
                }
                if (!Number.isFinite(y) || y < topPad - 6 || y > h - botPad + 6) continue;
                const vals = ctx.evalAtSpot(p);
                if (vals.ce !== null && vals.pe !== null) {
                    ticks.push({
                        y: Number(y.toFixed(1)),
                        spotPrice: p,
                        ce: vals.ce,
                        pe: vals.pe
                    });
                }
            }
            // Sort top-to-bottom (higher spot first) and guarantee strict visual monotonicity
            ticks.sort((a, b) => a.y - b.y);
            for (let i = 1; i < ticks.length; i++) {
                if (ticks[i].ce > ticks[i - 1].ce) ticks[i].ce = ticks[i - 1].ce;
                if (ticks[i].pe < ticks[i - 1].pe) ticks[i].pe = ticks[i - 1].pe;
            }
        }

        // Exact live current-price badge row aligned to chart's live price line
        let liveRow = null;
        if (Number.isFinite(Number(liveSpot)) && Number(liveSpot) > 0) {
            let liveY = null;
            if (typeof priceToY === 'function') {
                try { liveY = Number(priceToY(Number(liveSpot))); } catch (_) {}
            }
            const vals = ctx.evalAtSpot(Number(liveSpot));
            if (vals.ce !== null && vals.pe !== null) {
                const clampedY = Number.isFinite(liveY)
                    ? Math.max(topPad - 4, Math.min(h - botPad + 4, liveY))
                    : Math.round(h / 2);
                liveRow = {
                    y: Number(clampedY.toFixed(1)),
                    spotPrice: Number(liveSpot),
                    ce: vals.ce,
                    pe: vals.pe,
                    inView: Number.isFinite(liveY) && liveY >= 6 && liveY <= h - 6
                };
            }
        }

        // Synchronized crosshair badge row
        let crosshairRow = null;
        const chY = Number(crosshairY);
        if (Number.isFinite(chY) && chY >= 4 && chY <= h - 4) {
            let chP = Number(crosshairPrice);
            if ((!Number.isFinite(chP) || chP <= 0) && typeof yToPrice === 'function') {
                try { chP = Number(yToPrice(chY)); } catch (_) {}
            }
            if (Number.isFinite(chP) && chP > 0) {
                const vals = ctx.evalAtSpot(chP);
                if (vals.ce !== null && vals.pe !== null) {
                    crosshairRow = {
                        y: Number(chY.toFixed(1)),
                        spotPrice: chP,
                        ce: vals.ce,
                        pe: vals.pe
                    };
                }
            }
        }

        return {
            activeStrike: ctx.activeStrike,
            atmStrike: ctx.atmStrike,
            strikeStep: ctx.strikeStep,
            expiry: ctx.expiry,
            expiryTag: ctx.expiryTag,
            isLiveOc: ctx.isLiveOc,
            optDecimals: ctx.optDecimals,
            nearbyStrikes: ctx.nearbyStrikes,
            ticks,
            liveRow,
            crosshairRow
        };
    }

    function buildCandleOptStampCacheKey({ chartSymbol = '^NSEI', interval = '5m', expiry = '' } = {}) {
        const sym = String(chartSymbol || '^NSEI').trim().toUpperCase();
        const tf = String(interval || '5m').trim().toLowerCase();
        const exp = String(expiry || 'auto').trim().toUpperCase() || 'AUTO';
        return `${sym}::${tf}::${exp}`;
    }

    function cloneStampedCandleOhlc(src) {
        if (!src || !src.ce || !src.pe) return null;
        return {
            ...src,
            ce: { ...src.ce },
            pe: { ...src.pe }
        };
    }

    function loadCandleOptionStampMap(cacheKey) {
        const cleanKey = String(cacheKey || '').trim();
        if (!cleanKey) return new Map();
        if (memoryCandleStampStore.has(cleanKey)) {
            return memoryCandleStampStore.get(cleanKey);
        }
        const map = new Map();
        try {
            if (typeof localStorage !== 'undefined') {
                const raw = localStorage.getItem(CANDLE_STAMP_STORAGE_PREFIX + cleanKey);
                if (raw) {
                    const parsed = JSON.parse(raw);
                    if (Array.isArray(parsed)) {
                        for (let i = 0; i < parsed.length; i++) {
                            const rec = parsed[i];
                            const t = Number(rec?.barTimeSec);
                            if (Number.isFinite(t) && t > 0 && rec?.ce && rec?.pe) {
                                map.set(t, rec);
                            }
                        }
                    }
                }
            }
        } catch (_) {}
        memoryCandleStampStore.set(cleanKey, map);
        return map;
    }

    function saveCandleOptionStampMap(cacheKey, stampMap) {
        const cleanKey = String(cacheKey || '').trim();
        if (!cleanKey || !(stampMap instanceof Map)) return;
        memoryCandleStampStore.set(cleanKey, stampMap);
        try {
            if (typeof localStorage === 'undefined') return;
            const entries = Array.from(stampMap.values())
                .filter(rec => rec && Number.isFinite(rec.barTimeSec) && rec.ce && rec.pe)
                .sort((a, b) => a.barTimeSec - b.barTimeSec);
            const trimmed = entries.length > 150 ? entries.slice(-150) : entries;
            if (trimmed.length < stampMap.size) {
                const keepSet = new Set(trimmed.map(r => r.barTimeSec));
                for (const k of stampMap.keys()) {
                    if (!keepSet.has(k)) stampMap.delete(k);
                }
            }
            const targetKey = CANDLE_STAMP_STORAGE_PREFIX + cleanKey;
            const payload = JSON.stringify(trimmed);
            try {
                localStorage.setItem(targetKey, payload);
            } catch (_) {
                // Evict oldest candle stamp keys to keep total localStorage healthy
                const stampKeys = [];
                for (let i = 0; i < localStorage.length; i++) {
                    const k = localStorage.key(i);
                    if (k && k.startsWith(CANDLE_STAMP_STORAGE_PREFIX) && k !== targetKey) {
                        stampKeys.push(k);
                    }
                }
                for (let j = 0; j < stampKeys.length; j++) {
                    try { localStorage.removeItem(stampKeys[j]); } catch (__e) {}
                    try {
                        localStorage.setItem(targetKey, payload);
                        return;
                    } catch (__retryErr) {}
                }
            }
        } catch (_) {}
    }

    function clearCandleOptionStamps(cacheKey) {
        if (!cacheKey) {
            memoryCandleStampStore.clear();
            try {
                if (typeof localStorage !== 'undefined') {
                    const toRemove = [];
                    for (let i = 0; i < localStorage.length; i++) {
                        const k = localStorage.key(i);
                        if (k && k.startsWith(CANDLE_STAMP_STORAGE_PREFIX)) toRemove.push(k);
                    }
                    toRemove.forEach(k => localStorage.removeItem(k));
                }
            } catch (_) {}
            return;
        }
        const cleanKey = String(cacheKey).trim();
        memoryCandleStampStore.delete(cleanKey);
        try {
            if (typeof localStorage !== 'undefined') {
                localStorage.removeItem(CANDLE_STAMP_STORAGE_PREFIX + cleanKey);
            }
        } catch (_) {}
    }

    /**
     * Resolves and permanently stamps (freezes) ATM Call & Put Open/High/Low/Close prices
     * for each candle at the time that candle formed so hovered candle option OHLC never
     * fluctuates with subsequent live market ticks.
     */
    function resolveStampedCandleAtmOptionOhlc({
        bar = null,
        barTimeSec = null,
        stampMap = null,
        stampStorageKey = '',
        ocData = null,
        chartSymbol = '^NSEI',
        liveSpot = null,
        ocSymbol = '',
        isClosedBar = true,
        persist = true
    } = {}) {
        if (!bar) return { stampedOhlc: null, didStamp: false };
        const tSec = Number(barTimeSec ?? bar.time);
        const o = Number(bar.open);
        const h = Number(bar.high);
        const l = Number(bar.low);
        const c = Number(bar.close);
        if (!Number.isFinite(tSec) || tSec <= 0 || !Number.isFinite(o) || o <= 0 || !Number.isFinite(c) || c <= 0) {
            return { stampedOhlc: null, didStamp: false };
        }

        const activeMap = (stampMap instanceof Map)
            ? stampMap
            : (stampStorageKey ? loadCandleOptionStampMap(stampStorageKey) : new Map());
        const existing = activeMap.get(tSec) || null;
        const nearPrice = (a, b) => Math.abs(Number(a) - Number(b)) <= Math.max(0.01, Math.abs(Number(b)) * 0.0005);
        const sameOpen = Boolean(existing && nearPrice(existing.barO, o));
        const sameFullBar = Boolean(
            existing &&
            sameOpen &&
            nearPrice(existing.barH, Math.max(h, o, c)) &&
            nearPrice(existing.barL, Math.min(l, o, c)) &&
            nearPrice(existing.barC, c)
        );

        const candidateIsLiveOc = Boolean(ocData && Array.isArray(ocData.rows) && ocData.rows.length > 0 && String(ocData.currency || '').toUpperCase() !== 'USD');
        const liveStep = candidateIsLiveOc ? getOptionStrikeStep(chartSymbol, ocData, c) : 0;
        const stepMismatch = Boolean(
            candidateIsLiveOc &&
            isGoldOrSilverInrSymbol(chartSymbol) &&
            liveStep === 500 &&
            existing &&
            (!existing.strikeStep || existing.strikeStep !== 500)
        );

        // 1. Closed candle already stamped cleanly: NEVER recompute from later live ticks or later OC snapshots
        if (isClosedBar && existing && sameFullBar && !stepMismatch && (existing.locked || existing.wasTrackedLive || !candidateIsLiveOc || existing.isLiveOc)) {
            if (!existing.locked && (existing.wasTrackedLive || existing.isLiveOc)) {
                existing.locked = true;
                existing.isClosed = true;
                if (persist && stampStorageKey) saveCandleOptionStampMap(stampStorageKey, activeMap);
            }
            return { stampedOhlc: cloneStampedCandleOhlc(existing), didStamp: false };
        }

        // Compute fresh ATM Call/Put O/H/L/C evaluation
        const computed = computeCandleAtmOptionOhlc(
            { open: o, high: h, low: l, close: c },
            ocData,
            chartSymbol,
            liveSpot,
            ocSymbol
        );
        if (!computed) {
            return { stampedOhlc: existing ? cloneStampedCandleOhlc(existing) : null, didStamp: false };
        }

        const effH = Math.max(h, o, c);
        const effL = Math.min(l, o, c);
        const od = computed.optDecimals;

        // 2. Closed candle that previously had synthetic (non-live-OC) estimate -> lock cleanly now
        if (isClosedBar) {
            // If candle was tracked live while forming on the same bar shape (e.g. just closed),
            // preserve its observed intraday Open/High/Low and lock forever!
            let nextRecord;
            if (existing && sameOpen && existing.wasTrackedLive && existing.atmStrike === computed.atmStrike && (!candidateIsLiveOc || existing.isLiveOc)) {
                nextRecord = {
                    ...cloneStampedCandleOhlc(existing),
                    barO: o,
                    barH: effH,
                    barL: effL,
                    barC: c,
                    locked: true,
                    isClosed: true
                };
            } else {
                nextRecord = {
                    ...cloneStampedCandleOhlc(computed),
                    barTimeSec: tSec,
                    barO: o,
                    barH: effH,
                    barL: effL,
                    barC: c,
                    locked: Boolean(computed.isLiveOc),
                    isClosed: true,
                    wasTrackedLive: false
                };
            }
            activeMap.set(tSec, nextRecord);
            if (persist && stampStorageKey) saveCandleOptionStampMap(stampStorageKey, activeMap);
            return { stampedOhlc: cloneStampedCandleOhlc(nextRecord), didStamp: true };
        }

        // 3. Currently forming active candle: stamp Open & ATM strike permanently on start,
        // track High/Low monotonically from ticks without drifting prior prints
        if (existing && sameOpen && (existing.isLiveOc || !computed.isLiveOc)) {
            const ceOpen = existing.ce.open;
            const peOpen = existing.pe.open;
            const ceClose = computed.ce.close;
            const peClose = computed.pe.close;
            const ceHigh = Math.max(existing.ce.high, computed.ce.high, ceOpen, ceClose);
            const ceLow = Math.min(existing.ce.low, computed.ce.low, ceOpen, ceClose);
            const peHigh = Math.max(existing.pe.high, computed.pe.high, peOpen, peClose);
            const peLow = Math.min(existing.pe.low, computed.pe.low, peOpen, peClose);
            const updatedRecord = {
                ...cloneStampedCandleOhlc(existing),
                barTimeSec: tSec,
                barO: o,
                barH: effH,
                barL: effL,
                barC: c,
                ce: {
                    open: ceOpen,
                    high: ceHigh,
                    low: ceLow,
                    close: ceClose,
                    diff: roundPrice(ceClose - ceOpen, od)
                },
                pe: {
                    open: peOpen,
                    high: peHigh,
                    low: peLow,
                    close: peClose,
                    diff: roundPrice(peClose - peOpen, od)
                },
                locked: false,
                isClosed: false,
                wasTrackedLive: Boolean(existing.wasTrackedLive || computed.isLiveOc)
            };
            activeMap.set(tSec, updatedRecord);
            return { stampedOhlc: cloneStampedCandleOhlc(updatedRecord), didStamp: true };
        }

        const freshLive = {
            ...cloneStampedCandleOhlc(computed),
            barTimeSec: tSec,
            barO: o,
            barH: effH,
            barL: effL,
            barC: c,
            locked: false,
            isClosed: false,
            wasTrackedLive: Boolean(computed.isLiveOc)
        };
        activeMap.set(tSec, freshLive);
        return { stampedOhlc: cloneStampedCandleOhlc(freshLive), didStamp: true };
    }

    // =========================================================================
    // Unified Expiry, Lot Size, Rounding, Segment SuperTrend & CCB Strategy Helpers
    // =========================================================================
    const SEGMENT_LOT_SIZES = Object.freeze({
        NIFTY: 75, NIFTY50: 75, '^NSEI': 75,
        BANKNIFTY: 30, 'BANK NIFTY': 30, '^NSEBANK': 30,
        FINNIFTY: 65, MIDCPNIFTY: 120,
        SENSEX: 20, '^BSESN': 20, BANKEX: 30,
        GOLD: 100, GOLD_INR: 100, GOLDM: 10, GOLDM_INR: 10,
        SILVER: 30, SILVER_INR: 30, SILVERM: 5, SILVERM_INR: 5,
        RELIANCE: 500, TCS: 175, INFY: 400, HDFCBANK: 550, ICICIBANK: 700,
        SBIN: 750, LT: 150, ITC: 1725, HCLTECH: 400, MARUTI: 100,
        AXISBANK: 625, BAJFINANCE: 125, BHARTIARTL: 475, KOTAKBANK: 400,
        TATAMOTORS: 550, TMPV: 550, TATASTEEL: 5500, WIPRO: 3000,
        SUNPHARMA: 350, M_M: 350, 'M&M': 350, HINDUNILVR: 300,
        ADANIENT: 300, BEL: 2850, INDUSINDBK: 500, ETERNAL: 2000,
        IRFC: 5000, SUZLON: 10000
    });

    function getLotSizeForSymbol(symbol, fallbackLot = 0) {
        const fb = Number(fallbackLot);
        if (Number.isFinite(fb) && fb > 0) return Math.round(fb);
        const s = String(symbol || '').toUpperCase().replace(/\.NS$|\.BO$/i, '').replace(/\s+/g, '');
        if (SEGMENT_LOT_SIZES[s]) return SEGMENT_LOT_SIZES[s];
        if (s.includes('BANKNIFTY')) return 30;
        if (s.includes('SENSEX')) return 20;
        if (s.includes('NIFTY')) return 75;
        if (s.includes('GOLDM')) return 10;
        if (s.includes('GOLD')) return 100;
        if (s.includes('SILVERM')) return 5;
        if (s.includes('SILVER')) return 30;
        return 100;
    }

    function roundEntryPrice010(val) {
        const n = Number(val);
        if (!Number.isFinite(n) || n <= 0) return 0;
        return Math.round(n * 10) / 10;
    }

    function roundStopLossInt(val) {
        const n = Number(val);
        if (!Number.isFinite(n) || n <= 0) return 0;
        return Math.round(n);
    }

    function getIstDateParts(nowMs = Date.now()) {
        const d = new Date(nowMs + 19800000);
        return {
            year: d.getUTCFullYear(),
            month: d.getUTCMonth() + 1,
            day: d.getUTCDate(),
            dayOfWeek: d.getUTCDay(),
            minutesOfDay: d.getUTCHours() * 60 + d.getUTCMinutes(),
            iso: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
        };
    }

    function parseIsoExpiry(raw) {
        const s = String(raw || '').replace(/[★*]/g, '').trim();
        if (!s) return '';
        let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (m) return `${m[1]}-${m[2]}-${m[3]}`;
        m = s.match(/^(\d{2})([A-Za-z]{3})(\d{4})$/);
        if (m) {
            const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
            const mi = months.indexOf(m[2].toUpperCase());
            if (mi >= 0) return `${m[3]}-${String(mi + 1).padStart(2, '0')}-${m[1]}`;
        }
        return '';
    }

    const NSE_FIXED_HOLIDAYS_MMDD = new Set(['01-26', '08-15', '10-02', '12-25']);

    function adjustForNseHolidayIso(iso) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) return iso;
        const d = new Date(`${iso}T00:00:00Z`);
        for (let i = 0; i < 6; i++) {
            const cur = d.toISOString().slice(0, 10);
            const dow = d.getUTCDay();
            if (dow !== 0 && dow !== 6 && !NSE_FIXED_HOLIDAYS_MMDD.has(cur.slice(5))) {
                return cur;
            }
            d.setUTCDate(d.getUTCDate() - 1);
        }
        return iso;
    }

    function getLastWeekdayIso(year, month1, targetDow) {
        const d = new Date(Date.UTC(year, month1, 0));
        while (d.getUTCDay() !== targetDow) d.setUTCDate(d.getUTCDate() - 1);
        return adjustForNseHolidayIso(d.toISOString().slice(0, 10));
    }

    function isExpiryActiveForNow(iso, isMcx, nowMs = Date.now()) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) return false;
        const ist = getIstDateParts(nowMs);
        if (iso > ist.iso) return true;
        if (iso < ist.iso) return false;
        return ist.minutesOfDay <= (isMcx ? 1410 : 930);
    }

    function isExpiringTodayIst(expiryRaw, nowMs = Date.now()) {
        const iso = parseIsoExpiry(expiryRaw);
        if (!iso) return false;
        return iso === getIstDateParts(nowMs).iso;
    }

    function resolveCurrentMonthOptionExpiry(ocData, chartSymbol = '', ocSymbol = '', nowMs = Date.now()) {
        const sym = String(ocSymbol || chartSymbol || '').toUpperCase().replace(/\.NS$|\.BO$/i, '').replace(/\s+/g, '');
        const isMcx = sym.includes('GOLD') || sym.includes('SILVER');
        const isSensex = sym.includes('SENSEX') || sym.includes('BSESN');
        const isBankNifty = sym.includes('BANKNIFTY') || sym.includes('NSEBANK');
        const isNifty = !isBankNifty && !isSensex && (sym.includes('NIFTY') || sym.includes('NSEI'));
        const isUsdChain = Boolean(ocData && String(ocData.currency || '').toUpperCase() === 'USD');
        const ist = getIstDateParts(nowMs);
        const curYm = `${ist.year}-${String(ist.month).padStart(2, '0')}`;

        const pool = [];
        if (ocData && !isUsdChain) {
            if (Array.isArray(ocData.expiries)) {
                for (const ex of ocData.expiries) {
                    const iso = parseIsoExpiry(ex);
                    if (iso && isExpiryActiveForNow(iso, isMcx, nowMs)) pool.push(iso);
                }
            }
            const topIso = parseIsoExpiry(ocData.expiry);
            if (topIso && isExpiryActiveForNow(topIso, isMcx, nowMs)) pool.push(topIso);
        }
        const uniqueSorted = Array.from(new Set(pool)).sort();
        if (uniqueSorted.length > 0) {
            if (isMcx) {
                const sameMonth = uniqueSorted.find(d => d.startsWith(curYm));
                if (sameMonth) return sameMonth;
                const nearest = uniqueSorted[0];
                const daysAway = (Date.parse(nearest + 'T00:00:00Z') - Date.parse(ist.iso + 'T00:00:00Z')) / 86400000;
                if (daysAway <= 45) return nearest;
            } else {
                // Weekly NIFTY/SENSEX or monthly BANKNIFTY/stocks: always pick earliest active expiry!
                return uniqueSorted[0];
            }
        }

        // Authentic schedule fallback (never far-month like 30JUN2027 / 05JAN2027 when current month is active)
        if (isMcx) {
            const mcxDay = sym.includes('SILVER') ? 28 : 29;
            const lastDayOfMonth = new Date(Date.UTC(ist.year, ist.month, 0)).getUTCDate();
            const dNum = Math.min(mcxDay, lastDayOfMonth);
            const curIso = `${curYm}-${String(dNum).padStart(2, '0')}`;
            if (isExpiryActiveForNow(curIso, true, nowMs)) return curIso;
            const nm = ist.month === 12 ? 1 : ist.month + 1;
            const ny = ist.month === 12 ? ist.year + 1 : ist.year;
            return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(mcxDay, new Date(Date.UTC(ny, nm, 0)).getUTCDate())).padStart(2, '0')}`;
        }
        if (isNifty || isSensex) {
            const targetDow = isSensex ? 4 : 2;
            const d = new Date(Date.UTC(ist.year, ist.month - 1, ist.day));
            let addDays = (targetDow - ist.dayOfWeek + 7) % 7;
            if (addDays === 0 && ist.minutesOfDay > 930) addDays = 7;
            d.setUTCDate(d.getUTCDate() + addDays);
            return adjustForNseHolidayIso(d.toISOString().slice(0, 10));
        }
        const thisMonthLastTue = getLastWeekdayIso(ist.year, ist.month, 2);
        if (isExpiryActiveForNow(thisMonthLastTue, false, nowMs)) return thisMonthLastTue;
        const nm = ist.month === 12 ? 1 : ist.month + 1;
        const ny = ist.month === 12 ? ist.year + 1 : ist.year;
        return getLastWeekdayIso(ny, nm, 2);
    }

    function getSuperTrendParamsForSegment(symbol = '') {
        const s = String(symbol || '').toUpperCase().replace(/\s+/g, '');
        if (s.includes('BANKNIFTY') || s.includes('NSEBANK') || s.includes('SENSEX') || s.includes('BSESN')) {
            return { period: 10, mult: 2, segment: 'BANKNIFTY_SENSEX' };
        }
        if (s.includes('NIFTY') || s.includes('NSEI')) {
            return { period: 7, mult: 2, segment: 'NIFTY50' };
        }
        if (s.includes('GOLD') || s.includes('SILVER')) {
            return { period: 7, mult: 2, segment: 'MCX_BULLION' };
        }
        return { period: 10, mult: 2, segment: 'NSE_STOCK' };
    }

    function computeADX(candles, period = 14) {
        const n = Array.isArray(candles) ? candles.length : 0;
        const adx = new Array(n).fill(null);
        const plusDi = new Array(n).fill(null);
        const minusDi = new Array(n).fill(null);
        const p = Math.max(2, Math.floor(Number(period) || 14));
        if (n <= p * 2) return { adx, plusDi, minusDi };
        const tr = new Array(n).fill(0);
        const pDm = new Array(n).fill(0);
        const mDm = new Array(n).fill(0);
        for (let i = 1; i < n; i++) {
            const c = candles[i];
            const prev = candles[i - 1];
            tr[i] = Math.max(c.high - c.low, Math.abs(c.high - prev.close), Math.abs(c.low - prev.close));
            const up = c.high - prev.high;
            const dn = prev.low - c.low;
            pDm[i] = (up > dn && up > 0) ? up : 0;
            mDm[i] = (dn > up && dn > 0) ? dn : 0;
        }
        let sTr = 0, sP = 0, sM = 0;
        for (let i = 1; i <= p; i++) { sTr += tr[i]; sP += pDm[i]; sM += mDm[i]; }
        const dxArr = new Array(n).fill(null);
        for (let i = p; i < n; i++) {
            if (i > p) {
                sTr = sTr - sTr / p + tr[i];
                sP = sP - sP / p + pDm[i];
                sM = sM - sM / p + mDm[i];
            }
            const pdi = sTr > 0 ? (100 * sP / sTr) : 0;
            const mdi = sTr > 0 ? (100 * sM / sTr) : 0;
            plusDi[i] = pdi;
            minusDi[i] = mdi;
            dxArr[i] = (pdi + mdi) > 0 ? (100 * Math.abs(pdi - mdi) / (pdi + mdi)) : 0;
        }
        let dxSum = 0;
        let start = p;
        for (let i = start; i < start + p && i < n; i++) dxSum += dxArr[i] || 0;
        const firstAdxIdx = start + p - 1;
        if (firstAdxIdx < n) {
            adx[firstAdxIdx] = dxSum / p;
            for (let i = firstAdxIdx + 1; i < n; i++) {
                adx[i] = ((adx[i - 1] * (p - 1)) + (dxArr[i] || 0)) / p;
            }
        }
        return { adx, plusDi, minusDi };
    }

    function formatUnifiedScriptName({
        direction = '',
        symbol = '',
        expiryTag = '',
        strike = '',
        optType = '',
        lotSize = 0,
        pipeMode = false,
        isExpiringToday = false
    } = {}) {
        const cleanSym = String(symbol || '').toUpperCase().replace(/\.NS$|\.BO$/i, '').replace(/\s+/g, '') || 'NIFTY50';
        const displaySym = cleanSym === 'NIFTY' ? 'NIFTY50' : cleanSym;
        const exp = String(expiryTag || '').toUpperCase().replace(/[★*]/g, '').trim();
        const st = String(strike || '').replace(/,/g, '').trim();
        const sideRaw = String(optType || '').toUpperCase();
        const isCall = sideRaw === 'CE' || sideRaw === 'CALL' || String(direction || '').toUpperCase() === 'BUY';
        const cpWord = isCall ? 'CALL' : 'PUT';
        const cpCode = isCall ? 'CE' : 'PE';
        const lot = getLotSizeForSymbol(displaySym, lotSize);
        if (pipeMode) {
            const parts = [cpWord, displaySym];
            if (exp) parts.push(exp);
            if (st) parts.push(st);
            parts.push(`Lot = ${lot}`);
            if (isExpiringToday) parts.push('Exp. Today');
            return parts.join(' | ');
        }
        const core = [displaySym, exp, st, cpCode].filter(Boolean).join(' ');
        return `${core} (Lot = ${lot})`;
    }

    function validateOptionEntryWithinCandle(entry, ohlc) {
        const e = Number(entry);
        if (!Number.isFinite(e) || e <= 0) return false;
        if (!ohlc) return true;
        const lo = Number(ohlc.low);
        const hi = Number(ohlc.high);
        if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= 0) return true;
        const tol = Math.max(0.05, (hi - lo) * 0.02);
        return e >= (lo - tol) && e <= (hi + tol);
    }

    function generateCandleChartBasicSignals(candles, options = {}) {
        const emptyRes = { signals: [], markers: [], superTrend: null, vwap: [], adx: null, segmentParams: getSuperTrendParamsForSegment(options.symbol || '^NSEI') };
        if (!Array.isArray(candles) || candles.length < 32) return emptyRes;

        const symbol = String(options.symbol || '^NSEI').toUpperCase();
        const interval = String(options.interval || '5m').toLowerCase();
        const seg = getSuperTrendParamsForSegment(symbol);
        const stPeriod = Number(options.stPeriod) || seg.period;
        const stMult = Number(options.stMult) || seg.mult;
        const adxThreshold = Number(options.adxThreshold) || 22;
        const decimals = Number.isFinite(Number(options.decimals)) ? Number(options.decimals) : getPrecisionForSymbol(symbol);
        const isCommodity = seg.segment === 'MCX_BULLION';
        const excludeLastBar = options.excludeLastBar !== false;
        const maxIdx = excludeLastBar ? candles.length - 2 : candles.length - 1;

        const st = computeSupertrend(candles, stPeriod, stMult);
        const vwap = computeSessionVWAP(candles);
        const adxData = computeADX(candles, 14);
        const atr14 = computeATR(candles, 14);

        const signals = [];
        const markers = [];
        let lastSigIdx = -99;

        for (let i = 20; i <= maxIdx; i++) {
            const c = candles[i];
            const prevStDir = st.dir[i - 1];
            const curStDir = st.dir[i];
            const stLine = st.line[i];
            const vw = vwap[i];
            const adxVal = adxData.adx[i];
            const effAtr = Number(atr14[i]) || Math.max(0.5, c.high - c.low);
            if (!Number.isFinite(stLine) || !Number.isFinite(vw) || !Number.isFinite(adxVal)) continue;

            // Sideways filter: ADX(14) must be strictly > 22 (blocks sideways < 20)
            if (adxVal <= adxThreshold) continue;

            const isBullFlip = prevStDir !== 1 && curStDir === 1;
            const isBearFlip = prevStDir !== -1 && curStDir === -1;
            if (!isBullFlip && !isBearFlip) continue;
            if (i - lastSigIdx < 4) continue;

            // First green/red candle close confirmation with VWAP filter
            const isCall = isBullFlip && c.close > c.open && c.close > stLine && c.close > vw;
            const isPut = isBearFlip && c.close < c.open && c.close < stLine && c.close < vw;
            if (!isCall && !isPut) continue;

            const entry = roundPrice(c.close, decimals);
            let slRaw = isCall ? Math.min(c.low, stLine) : Math.max(c.high, stLine);
            let sl = isCall ? Math.min(entry - (isCommodity ? 150 : 1), slRaw) : Math.max(entry + (isCommodity ? 150 : 1), slRaw);
            sl = roundStopLossInt(sl);
            if (isCall && sl >= entry) sl = Math.max(1, Math.floor(entry - 1));
            if (isPut && sl <= entry) sl = Math.ceil(entry + 1);
            const slPts = roundPrice(Math.abs(entry - sl), decimals);
            if (slPts <= 0) continue;

            const baseRisk = Math.max(slPts, effAtr * 0.65);
            let tgt1Pts = roundPrice(baseRisk * 2, decimals);
            let tgt2Pts = roundPrice(baseRisk * 3, decimals);
            if (isCommodity) {
                tgt1Pts = roundPrice(clampNum(tgt1Pts, 500, 780), decimals);
                tgt2Pts = roundPrice(clampNum(Math.max(tgt2Pts, tgt1Pts + 120), 650, 1000), decimals);
            } else if (seg.segment === 'BANKNIFTY_SENSEX') {
                const minT1 = symbol.includes('BSESN') || symbol.includes('SENSEX') ? 120 : 110;
                const maxT2 = symbol.includes('BSESN') || symbol.includes('SENSEX') ? 240 : 210;
                tgt1Pts = roundPrice(clampNum(tgt1Pts, minT1, Math.round(maxT2 * 0.72)), decimals);
                tgt2Pts = roundPrice(clampNum(Math.max(tgt2Pts, tgt1Pts * 1.35), tgt1Pts + 25, maxT2), decimals);
            } else if (seg.segment === 'NIFTY50') {
                tgt1Pts = roundPrice(clampNum(tgt1Pts, 76, 94), decimals);
                tgt2Pts = roundPrice(clampNum(Math.max(tgt2Pts, tgt1Pts * 1.32), tgt1Pts + 16, 120), decimals);
            }

            const tgt1 = roundPrice(isCall ? (entry + tgt1Pts) : (entry - tgt1Pts), decimals);
            const tgt2 = roundPrice(isCall ? (entry + tgt2Pts) : (entry - tgt2Pts), decimals);
            const actualProfitPts = roundPrice(Math.abs(tgt1 - entry), decimals);
            const actualProfitPts2 = roundPrice(Math.abs(tgt2 - entry), decimals);
            const minSpotPts = seg.segment === 'NSE_STOCK' ? 4 : 30;
            if (!Number.isFinite(actualProfitPts) || actualProfitPts < minSpotPts) continue;

            const direction = isCall ? 'BUY' : 'SELL';
            const evalRes = evaluateSignalOutcome(
                { direction, signalTime: c.time, symbol, entry, tgt1, tgt2, sl, sl1: sl, sl2: sl, status: 'ACTIVE' },
                candles,
                i
            );
            const score = Math.max(70, Math.min(95, Math.round(70 + (adxVal - 22) * 1.4)));
            const tier = classifyStrengthTier(direction, score);
            const sigId = `CCB_${symbol}_${c.time}_${direction}`;

            markers.push({
                time: c.time,
                position: isCall ? 'belowBar' : 'aboveBar',
                color: isCall ? '#22c55e' : '#ef4444',
                shape: isCall ? 'arrowUp' : 'arrowDown',
                size: 3,
                text: isCall ? 'CE BUY' : 'PE BUY'
            });

            signals.push(Object.freeze({
                id: sigId,
                source: 'candle_chart_basic',
                symbol,
                interval,
                time: c.time,
                signalTime: c.time,
                direction,
                type: tier.strengthTier,
                strengthTier: tier.strengthTier,
                strengthCode: tier.strengthCode,
                tierLevel: tier.tierLevel,
                strengthScore: score,
                entry,
                tgt1,
                tgt2,
                target: tgt1,
                sl,
                sl1: sl,
                sl2: sl,
                profitPts: actualProfitPts,
                profitPts2: actualProfitPts2,
                riskPts: slPts,
                riskPts1: slPts,
                adxValue: Math.round(adxVal * 10) / 10,
                stPeriod,
                stMult,
                status: evalRes.status,
                targetHitLevel: evalRes.targetHitLevel || 0,
                statusLabel: evalRes.statusLabel || evalRes.resultText || evalRes.status,
                outcomeTime: evalRes.outcomeTime,
                outcomePrice: evalRes.outcomePrice,
                outcomeBarIdx: evalRes.outcomeBarIdx ?? null
            }));
            lastSigIdx = i;
        }

        return { signals, markers, superTrend: st, vwap, adx: adxData, segmentParams: seg };
    }

    const api = {
        DEFAULT_OPTIONAL_INDICATORS,
        ALL_OPTIONAL_IND_KEYS,
        GRID_DEFAULT_SYMBOLS,
        SEGMENT_LOT_SIZES,
        getLotSizeForSymbol,
        roundEntryPrice010,
        roundStopLossInt,
        isExpiringTodayIst,
        resolveCurrentMonthOptionExpiry,
        getSuperTrendParamsForSegment,
        computeADX,
        formatUnifiedScriptName,
        validateOptionEntryWithinCandle,
        generateCandleChartBasicSignals,
        normalizeOptionalIndicators,
        resolvePaneIndicators,
        extractSavedCandleIndicatorSelection,
        buildPivotPriceLinesData,
        computeEMA,
        computeATR,
        computeRSI,
        computeEfficiencyRatio,
        computeSupertrend,
        computeSessionVWAP,
        computeBollingerBands,
        computeVolumeSMA,
        computeStandardPivots,
        classifyStrengthTier,
        computeDynamicTargetPlan,
        evaluateSignalOutcome,
        generateAiChartSignals,
        buildOptionalIndicatorSeriesData,
        formatOptionExpiryTag,
        getOptionStrikeStep,
        isLockedSignalConsistentWithCandle,
        buildOptionSuggestionPlan,
        computeOptionPricesForSpotLevel,
        computeCandleAtmOptionOhlc,
        buildCandleOptStampCacheKey,
        loadCandleOptionStampMap,
        saveCandleOptionStampMap,
        clearCandleOptionStamps,
        resolveStampedCandleAtmOptionOhlc,
        buildOptionPriceScaleTicks,
        resolveAiSignalCardPlacements,
        computeOutcomeLeaderConnector,
        clearLockedSignals,
        getPrecisionForSymbol,
        isGoldOrSilverInrSymbol,
        isSensexSymbol,
        isNiftyOrBankNiftySymbol,
        isIndianIndexSymbol,
        getEffectiveProfitBand,
        getBucketSecondsForInterval,
        getIstMinutesOfDay,
        isIndexMiddayChopBlocked,
        computeATRBaseline,
        checkBreakoutClose,
        sanitizeAiCandleWicks,
        reconcileHistoryWithLiveCandles,
        mergeLiveTickIntoAiCandles
    };

    if (root && typeof root === 'object') {
        root.RfAiChartsEngine = api;
    }
})(typeof window !== 'undefined' ? window : globalThis);

// =========================================================================
// Special MCX Engine — Pure 5m Super AI Confluence Engine
// Exclusively for GOLD MINI (MCX) and SILVER MINI (MCX) CE/PE Options
// Indicators: CPR & PDH/PDL (14%), Futures VWAP (12%), 9/21 EMA (12%),
//   SuperTrend (7,2) (14%), MACD (12,26,9) (10%), ADX(14)>25 (12%),
//   RVOL>=1.8x (10%), RSI(14) (>60 CE / <40 PE, 10%),
//   MCX Prime Window 5:00 PM - 10:30 PM IST (6%).
// =========================================================================
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.SpecialMcxEngine = factory();
    }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
    'use strict';

    const SPECIAL_MCX_ASSETS = [
        {
            id: 'GOLDM',
            label: 'GOLD MINI',
            shortLabel: 'GOLDM',
            exchange: 'MCX',
            yahooSymbol: 'GOLDM_INR',
            ocSymbol: 'GOLDM',
            strikeStep: 100,
            lotSize: 10,
            minTarget1Pts: 60,
            maxTarget1Pts: 120,
            minTarget2Pts: 150,
            maxTarget2Pts: 300,
            fallbackOptRatio: 0.012
        },
        {
            id: 'SILVERM',
            label: 'SILVER MINI',
            shortLabel: 'SILVERM',
            exchange: 'MCX',
            yahooSymbol: 'SILVERM_INR',
            ocSymbol: 'SILVERM',
            strikeStep: 1000,
            lotSize: 5,
            minTarget1Pts: 80,
            maxTarget1Pts: 180,
            minTarget2Pts: 200,
            maxTarget2Pts: 420,
            fallbackOptRatio: 0.018
        }
    ];

    const ASSET_BY_ID = Object.fromEntries(SPECIAL_MCX_ASSETS.map(a => [a.id, a]));

    function round2(v) {
        const n = Number(v);
        return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
    }

    function normalizeCandles(raw) {
        if (!Array.isArray(raw)) return [];
        const out = [];
        for (const c of raw) {
            if (!c) continue;
            const time = Number(c.time);
            const open = Number(c.open);
            const high = Number(c.high);
            const low = Number(c.low);
            const close = Number(c.close);
            const volume = Number(c.volume || 0);
            if (!Number.isFinite(time) || !Number.isFinite(close) || close <= 0) continue;
            out.push({
                time,
                open: Number.isFinite(open) && open > 0 ? open : close,
                high: Number.isFinite(high) && high > 0 ? Math.max(high, close) : close,
                low: Number.isFinite(low) && low > 0 ? Math.min(low, close) : close,
                close,
                volume: Number.isFinite(volume) && volume >= 0 ? volume : 0
            });
        }
        out.sort((a, b) => a.time - b.time);
        const dedup = [];
        for (const c of out) {
            if (dedup.length && dedup[dedup.length - 1].time === c.time) {
                dedup[dedup.length - 1] = c;
            } else {
                dedup.push(c);
            }
        }
        return dedup;
    }

    function selectConfirmedClosedCandles(rawCandles, nowMs, barIntervalSec = 300) {
        if (!Array.isArray(rawCandles) || rawCandles.length < 2) return rawCandles || [];
        const last = rawCandles[rawCandles.length - 1];
        const lastStartMs = Number(last?.time) * 1000;
        const lastCloseMs = lastStartMs + barIntervalSec * 1000;
        if (Number.isFinite(lastStartMs) && nowMs >= lastStartMs && nowMs < lastCloseMs) {
            return rawCandles.slice(0, -1);
        }
        return rawCandles;
    }

    function computeEmaSeries(values, period) {
        const out = new Array(values.length).fill(null);
        if (values.length < period) return out;
        let sum = 0;
        for (let i = 0; i < period; i++) sum += values[i];
        let ema = sum / period;
        out[period - 1] = ema;
        const k = 2 / (period + 1);
        for (let i = period; i < values.length; i++) {
            ema = values[i] * k + ema * (1 - k);
            out[i] = ema;
        }
        return out;
    }

    function computeRsiSeries(closes, period = 14) {
        const out = new Array(closes.length).fill(null);
        if (closes.length <= period) return out;
        let gains = 0;
        let losses = 0;
        for (let i = 1; i <= period; i++) {
            const diff = closes[i] - closes[i - 1];
            if (diff >= 0) gains += diff;
            else losses -= diff;
        }
        let avgGain = gains / period;
        let avgLoss = losses / period;
        out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
        for (let i = period + 1; i < closes.length; i++) {
            const diff = closes[i] - closes[i - 1];
            const g = diff > 0 ? diff : 0;
            const l = diff < 0 ? -diff : 0;
            avgGain = (avgGain * (period - 1) + g) / period;
            avgLoss = (avgLoss * (period - 1) + l) / period;
            out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
        }
        return out;
    }

    function computeAtrSeries(candles, period = 14) {
        const n = candles.length;
        const tr = new Array(n).fill(0);
        const atr = new Array(n).fill(null);
        if (n === 0) return atr;
        tr[0] = candles[0].high - candles[0].low;
        for (let i = 1; i < n; i++) {
            const c = candles[i];
            const pc = candles[i - 1].close;
            tr[i] = Math.max(c.high - c.low, Math.abs(c.high - pc), Math.abs(c.low - pc));
        }
        if (n < period) return atr;
        let sum = 0;
        for (let i = 0; i < period; i++) sum += tr[i];
        let val = sum / period;
        atr[period - 1] = val;
        for (let i = period; i < n; i++) {
            val = (val * (period - 1) + tr[i]) / period;
            atr[i] = val;
        }
        return atr;
    }

    function computeAdxSeries(candles, period = 14) {
        const n = candles.length;
        const adx = new Array(n).fill(null);
        const plusDi = new Array(n).fill(null);
        const minusDi = new Array(n).fill(null);
        if (n < period * 2) return { adx, plusDi, minusDi };

        const tr = new Array(n).fill(0);
        const pdm = new Array(n).fill(0);
        const mdm = new Array(n).fill(0);
        for (let i = 1; i < n; i++) {
            const up = candles[i].high - candles[i - 1].high;
            const dn = candles[i - 1].low - candles[i].low;
            pdm[i] = (up > dn && up > 0) ? up : 0;
            mdm[i] = (dn > up && dn > 0) ? dn : 0;
            tr[i] = Math.max(
                candles[i].high - candles[i].low,
                Math.abs(candles[i].high - candles[i - 1].close),
                Math.abs(candles[i].low - candles[i - 1].close)
            );
        }

        let trS = 0, pS = 0, mS = 0;
        for (let i = 1; i <= period; i++) { trS += tr[i]; pS += pdm[i]; mS += mdm[i]; }
        const dx = new Array(n).fill(0);
        for (let i = period; i < n; i++) {
            if (i > period) {
                trS = trS - trS / period + tr[i];
                pS = pS - pS / period + pdm[i];
                mS = mS - mS / period + mdm[i];
            }
            const pdi = trS > 0 ? (100 * pS) / trS : 0;
            const mdi = trS > 0 ? (100 * mS) / trS : 0;
            plusDi[i] = pdi;
            minusDi[i] = mdi;
            const sum = pdi + mdi;
            dx[i] = sum > 0 ? (100 * Math.abs(pdi - mdi)) / sum : 0;
        }
        let dxSum = 0;
        const start = period * 2 - 1;
        for (let i = period; i <= start; i++) dxSum += dx[i];
        let val = dxSum / period;
        adx[start] = val;
        for (let i = start + 1; i < n; i++) {
            val = (val * (period - 1) + dx[i]) / period;
            adx[i] = val;
        }
        return { adx, plusDi, minusDi };
    }

    function computeMacd(closes, fast = 12, slow = 26, signal = 9) {
        const emaF = computeEmaSeries(closes, fast);
        const emaS = computeEmaSeries(closes, slow);
        const macdLine = closes.map((_, i) => (emaF[i] != null && emaS[i] != null) ? emaF[i] - emaS[i] : null);
        const valid = [];
        const idxs = [];
        for (let i = 0; i < macdLine.length; i++) {
            if (macdLine[i] != null) { valid.push(macdLine[i]); idxs.push(i); }
        }
        const sigValid = computeEmaSeries(valid, signal);
        const histLine = new Array(closes.length).fill(null);
        for (let k = 0; k < valid.length; k++) {
            const idx = idxs[k];
            if (sigValid[k] != null) histLine[idx] = macdLine[idx] - sigValid[k];
        }
        return { macdLine, histLine };
    }

    function computeSuperTrend(candles, period = 7, multiplier = 2) {
        const n = candles.length;
        const atr = computeAtrSeries(candles, period);
        const dir = new Array(n).fill(0);
        const line = new Array(n).fill(null);
        let finalUpper = 0, finalLower = 0, prevDir = 1;
        for (let i = 0; i < n; i++) {
            if (atr[i] == null) continue;
            const hl2 = (candles[i].high + candles[i].low) / 2;
            const basicUpper = hl2 + multiplier * atr[i];
            const basicLower = hl2 - multiplier * atr[i];
            if (i === 0 || line[i - 1] == null) {
                finalUpper = basicUpper;
                finalLower = basicLower;
                prevDir = candles[i].close >= hl2 ? 1 : -1;
            } else {
                finalUpper = (basicUpper < finalUpper || candles[i - 1].close > finalUpper) ? basicUpper : finalUpper;
                finalLower = (basicLower > finalLower || candles[i - 1].close < finalLower) ? basicLower : finalLower;
                if (prevDir === -1 && candles[i].close > finalUpper) prevDir = 1;
                else if (prevDir === 1 && candles[i].close < finalLower) prevDir = -1;
            }
            dir[i] = prevDir;
            line[i] = prevDir === 1 ? finalLower : finalUpper;
        }
        return { dir, line };
    }

    function getIstDateKey(sec) {
        const d = new Date((Number(sec) || 0) * 1000 + 5.5 * 3600 * 1000);
        return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
    }

    function computeDailyCprAndPdhPdl(candles) {
        if (!candles.length) return { pivot: 0, bc: 0, tc: 0, pdh: 0, pdl: 0 };
        const byDay = new Map();
        for (const c of candles) {
            const dk = getIstDateKey(c.time);
            if (!byDay.has(dk)) byDay.set(dk, []);
            byDay.get(dk).push(c);
        }
        const days = Array.from(byDay.keys()).sort();
        const refBars = days.length >= 2 ? byDay.get(days[days.length - 2]) : byDay.get(days[0]).slice(0, Math.max(1, Math.floor(candles.length * 0.5)));
        const pdh = Math.max(...refBars.map(b => b.high));
        const pdl = Math.min(...refBars.map(b => b.low));
        const pdc = refBars[refBars.length - 1].close;
        const pivot = (pdh + pdl + pdc) / 3;
        const bcRaw = (pdh + pdl) / 2;
        const tcRaw = pivot * 2 - bcRaw;
        return {
            pivot: round2(pivot),
            bc: round2(Math.min(bcRaw, tcRaw)),
            tc: round2(Math.max(bcRaw, tcRaw)),
            pdh: round2(pdh),
            pdl: round2(pdl)
        };
    }

    function computeSessionVwap(candles) {
        if (!candles.length) return 0;
        const latestDay = getIstDateKey(candles[candles.length - 1].time);
        const dayBars = candles.filter(c => getIstDateKey(c.time) === latestDay);
        const src = dayBars.length ? dayBars : candles.slice(-30);
        let pv = 0, vv = 0;
        for (const b of src) {
            const hlc3 = (b.high + b.low + b.close) / 3;
            const w = b.volume > 0 ? b.volume : Math.max(1, b.high - b.low);
            pv += hlc3 * w;
            vv += w;
        }
        return vv > 0 ? round2(pv / vv) : round2(src[src.length - 1].close);
    }

    function computeRvol(candles, lookback = 20) {
        if (candles.length < 3) return { rvol: 1, mode: 'none' };
        const last = candles[candles.length - 1];
        const prev = candles.slice(Math.max(0, candles.length - 1 - lookback), candles.length - 1);
        const hasRealVol = last.volume > 0 && prev.some(b => b.volume > 0);
        if (hasRealVol) {
            const valid = prev.filter(b => b.volume > 0);
            const avg = valid.reduce((a, b) => a + b.volume, 0) / Math.max(1, valid.length);
            return { rvol: avg > 0 ? round2(last.volume / avg) : 1, mode: 'volume' };
        }
        const lastRange = Math.max(0.01, last.high - last.low);
        const avgRange = prev.reduce((a, b) => a + Math.max(0.01, b.high - b.low), 0) / Math.max(1, prev.length);
        return { rvol: avgRange > 0 ? round2(lastRange / avgRange) : 1, mode: 'range_proxy' };
    }

    function evaluateMcxSession(nowMs) {
        const d = new Date(nowMs + 5.5 * 3600 * 1000);
        const dow = d.getUTCDay();
        const isWeekend = dow === 0 || dow === 6;
        const h = d.getUTCHours();
        const mi = d.getUTCMinutes();
        const mins = h * 60 + mi;
        const h12 = ((h + 11) % 12) + 1;
        const ampm = h >= 12 ? 'PM' : 'AM';
        const istTime = `${String(h12).padStart(2, '0')}:${String(mi).padStart(2, '0')} ${ampm}`;
        // MCX trading hours: 9:00 AM - 11:30 PM IST; Prime US/Comex overlap: 5:00 PM - 10:30 PM IST
        const isOpen = !isWeekend && mins >= 540 && mins <= 1410;
        const isPrime = !isWeekend && mins >= 1020 && mins <= 1350; // 17:00 - 22:30 IST
        return {
            istTime,
            isWeekend,
            isMarketOpen: isOpen,
            isHighMomentum: isPrime,
            tone: isPrime ? 'prime' : (isOpen ? 'normal' : 'closed'),
            windowLabel: isPrime
                ? 'MCX Prime US/Comex Overlap (5:00 PM – 10:30 PM IST)'
                : (isOpen ? 'MCX Regular Session (Prime: 5:00 PM – 10:30 PM IST)' : 'MCX Closed (Opens 9:00 AM IST)')
        };
    }

    function selectAtmStrike(spot, meta, optionChain) {
        if (optionChain && Number(optionChain.atmStrike) > 0) return Number(optionChain.atmStrike);
        const step = meta.strikeStep || 100;
        return Math.round(spot / step) * step;
    }

    function computePrecisionLevels({ spot, atr14, side, assetMeta, optionChain, recentSwingLow, recentSwingHigh }) {
        const atmStrike = selectAtmStrike(spot, assetMeta, optionChain);
        let liveOptLtp = 0;
        if (optionChain && Array.isArray(optionChain.rows)) {
            const match = optionChain.rows.find(r => Number(r.strike) === Number(atmStrike));
            if (match) {
                const rawLeg = side === 'PUT' ? (match.pe?.ltp ?? match.peLtp) : (match.ce?.ltp ?? match.ceLtp);
                if (Number(rawLeg) > 0) liveOptLtp = Number(rawLeg);
            }
        }
        const isLiveOption = liveOptLtp > 0;
        const entry = round2(isLiveOption ? liveOptLtp : Math.max(50, spot * assetMeta.fallbackOptRatio));
        const optAtr = Math.max(15, atr14 * 0.55);
        const rawT1Pts = Math.round(Math.max(assetMeta.minTarget1Pts, Math.min(assetMeta.maxTarget1Pts, optAtr * 1.45)));
        const rawT2Pts = Math.round(Math.max(assetMeta.minTarget2Pts, Math.min(assetMeta.maxTarget2Pts, rawT1Pts * 2.25)));
        const swingDist = side === 'PUT'
            ? Math.max(0, (recentSwingHigh || spot) - spot)
            : Math.max(0, spot - (recentSwingLow || spot));
        const atrSlPts = Math.max(10, Math.round(Math.max(atr14 * 0.8 * 0.52, swingDist * 0.25)));
        const maxSlFor2RR = Math.max(8, Math.floor(rawT1Pts / 2));
        const slPts = Math.min(atrSlPts, maxSlFor2RR, Math.max(8, Math.floor(entry * 0.35)));
        const target1 = round2(entry + rawT1Pts);
        const target2 = round2(entry + rawT2Pts);
        const sl = Math.max(1, Math.round(entry - slPts));
        const actualSlPts = Math.max(1, Math.round(entry - sl));
        return {
            atmStrike,
            isLiveOption,
            entry,
            target1,
            target2,
            sl,
            target1Pts: rawT1Pts,
            target2Pts: rawT2Pts,
            slPts: actualSlPts,
            rrRatio1: round2(rawT1Pts / actualSlPts),
            rrRatio2: round2(rawT2Pts / actualSlPts)
        };
    }

    function analyzeMcxConfluence(input) {
        const meta = ASSET_BY_ID[String(input?.assetId || 'GOLDM').toUpperCase()] || SPECIAL_MCX_ASSETS[0];
        const rawCandles = normalizeCandles(input?.candles || []);
        const optionChain = input?.optionChain || null;
        const nowMs = Number(input?.nowMs) || Date.now();
        const session = evaluateMcxSession(nowMs);
        const closedCandles = selectConfirmedClosedCandles(rawCandles, nowMs, 300);
        const evalCandles = closedCandles.length >= 35 ? closedCandles : rawCandles;
        const confirmedClosedCandle = closedCandles.length !== rawCandles.length || (() => {
            if (!rawCandles.length) return false;
            const lastMs = Number(rawCandles[rawCandles.length - 1]?.time) * 1000;
            return !Number.isFinite(lastMs) || nowMs >= lastMs + 300 * 1000 || nowMs < lastMs;
        })();

        if (rawCandles.length < 35) {
            const spot = Number(optionChain?.spotPrice || rawCandles[rawCandles.length - 1]?.close || 0);
            return {
                assetId: meta.id, meta, ready: false,
                reason: `Waiting for 5m candles (${rawCandles.length}/35 loaded)`,
                spot: round2(spot), score: 0, bullScore: 0, bearScore: 0,
                direction: 'NEUTRAL', signal: null, session, checks: [], indicators: {}
            };
        }

        const closes = evalCandles.map(c => c.close);
        const n = evalCandles.length;
        const last = evalCandles[n - 1];
        const spot = Number(optionChain?.spotPrice) > 0 ? Number(optionChain.spotPrice) : last.close;

        const ema9Arr = computeEmaSeries(closes, 9);
        const ema21Arr = computeEmaSeries(closes, 21);
        const rsiArr = computeRsiSeries(closes, 14);
        const atrArr = computeAtrSeries(evalCandles, 14);
        const { adx: adxArr, plusDi: pdiArr, minusDi: mdiArr } = computeAdxSeries(evalCandles, 14);
        const { histLine } = computeMacd(closes, 12, 26, 9);
        const { dir: stDirArr, line: stLineArr } = computeSuperTrend(evalCandles, 7, 2); // SuperTrend (7, 2)
        const cpr = computeDailyCprAndPdhPdl(evalCandles);
        const vwap = computeSessionVwap(evalCandles);
        const rvolInfo = computeRvol(evalCandles, 20);

        const ema9 = ema9Arr[n - 1] ?? spot;
        const ema21 = ema21Arr[n - 1] ?? spot;
        const rsi = rsiArr[n - 1] ?? 50;
        const atr14 = atrArr[n - 1] ?? Math.max(20, spot * 0.002);
        const adx = adxArr[n - 1] ?? 0;
        const plusDi = pdiArr[n - 1] ?? 0;
        const minusDi = mdiArr[n - 1] ?? 0;
        const macdHist = histLine[n - 1] ?? 0;
        const prevMacdHist = histLine[n - 2] ?? 0;
        const stDir = stDirArr[n - 1] ?? 0;
        const stLine = stLineArr[n - 1] ?? spot;

        const cprBull = spot > cpr.tc || (spot > cpr.pivot && spot > cpr.pdh);
        const cprBear = spot < cpr.bc || (spot < cpr.pivot && spot < cpr.pdl);
        const vwapBull = spot > vwap;
        const vwapBear = spot < vwap;
        const emaBull = ema9 > ema21 && spot >= ema9 * 0.999;
        const emaBear = ema9 < ema21 && spot <= ema9 * 1.001;
        const stBull = stDir === 1;
        const stBear = stDir === -1;
        const macdBull = macdHist > 0 && macdHist >= prevMacdHist;
        const macdBear = macdHist < 0 && macdHist <= prevMacdHist;
        const adxBull = adx > 25 && plusDi >= minusDi;
        const adxBear = adx > 25 && minusDi > plusDi;
        const rvolPass = rvolInfo.rvol >= 1.8;
        const rsiBull = rsi > 60;
        const rsiBear = rsi < 40;
        const sessionPass = session.isHighMomentum;

        // Weighted Checklist (Total = 100%)
        const weights = { cpr: 14, vwap: 12, ema: 12, st: 14, macd: 10, adx: 12, rvol: 10, rsi: 10, session: 6 };
        const bullScore =
            (cprBull ? weights.cpr : 0) + (vwapBull ? weights.vwap : 0) + (emaBull ? weights.ema : 0) +
            (stBull ? weights.st : 0) + (macdBull ? weights.macd : 0) + (adxBull ? weights.adx : 0) +
            (rvolPass ? weights.rvol : 0) + (rsiBull ? weights.rsi : 0) + (sessionPass ? weights.session : 0);
        const bearScore =
            (cprBear ? weights.cpr : 0) + (vwapBear ? weights.vwap : 0) + (emaBear ? weights.ema : 0) +
            (stBear ? weights.st : 0) + (macdBear ? weights.macd : 0) + (adxBear ? weights.adx : 0) +
            (rvolPass ? weights.rvol : 0) + (rsiBear ? weights.rsi : 0) + (sessionPass ? weights.session : 0);

        const direction = bullScore > bearScore ? 'CALL' : (bearScore > bullScore ? 'PUT' : 'NEUTRAL');
        const score = Math.max(bullScore, bearScore);
        const isBull = direction !== 'PUT';

        const checks = [
            { key: 'cpr', label: 'CPR & PDH/PDL', weight: weights.cpr, pass: isBull ? cprBull : cprBear, value: `P:${Math.round(cpr.pivot)} TC:${Math.round(cpr.tc)} BC:${Math.round(cpr.bc)}` },
            { key: 'vwap', label: 'Futures VWAP', weight: weights.vwap, pass: isBull ? vwapBull : vwapBear, value: `${round2(vwap)}` },
            { key: 'ema', label: 'EMA 9 / 21', weight: weights.ema, pass: isBull ? emaBull : emaBear, value: `${round2(ema9)} / ${round2(ema21)}` },
            { key: 'st', label: 'SuperTrend (7,2)', weight: weights.st, pass: isBull ? stBull : stBear, value: stDir === 1 ? `BULL (${round2(stLine)})` : `BEAR (${round2(stLine)})` },
            { key: 'macd', label: 'MACD (12,26,9)', weight: weights.macd, pass: isBull ? macdBull : macdBear, value: `${round2(macdHist)} (prev ${round2(prevMacdHist)})` },
            { key: 'adx', label: 'ADX (14) > 25', weight: weights.adx, pass: isBull ? adxBull : adxBear, value: `${round2(adx)} (+DI ${round2(plusDi)} / -DI ${round2(minusDi)})` },
            { key: 'rvol', label: 'RVOL ≥ 1.8x', weight: weights.rvol, pass: rvolPass, value: `${rvolInfo.rvol}x${rvolInfo.mode === 'range_proxy' ? '*' : ''}` },
            { key: 'rsi', label: isBull ? 'RSI (14) > 60' : 'RSI (14) < 40', weight: weights.rsi, pass: isBull ? rsiBull : rsiBear, value: `${round2(rsi)}` },
            { key: 'session', label: 'MCX Prime (5–10:30 PM)', weight: weights.session, pass: sessionPass, value: session.istTime }
        ];

        const swingSlice = evalCandles.slice(Math.max(0, n - 6));
        const sideForLevels = direction === 'PUT' ? 'PUT' : 'CALL';
        const levels = computePrecisionLevels({
            spot, atr14, side: sideForLevels, assetMeta: meta, optionChain,
            recentSwingLow: Math.min(...swingSlice.map(c => c.low)),
            recentSwingHigh: Math.max(...swingSlice.map(c => c.high))
        });

        const coreBull = cprBull && vwapBull && emaBull && stBull && adxBull && rvolPass && rsiBull;
        const coreBear = cprBear && vwapBear && emaBear && stBear && adxBear && rvolPass && rsiBear;
        const qualified = confirmedClosedCandle && ((direction === 'CALL' && bullScore >= 85 && coreBull) || (direction === 'PUT' && bearScore >= 85 && coreBear));
        const clampedScore = Math.min(95, score);

        const signal = qualified ? {
            id: `spmcx_${meta.id}_${sideForLevels}_${levels.atmStrike}_${last.time}`,
            assetId: meta.id,
            symbol: meta.ocSymbol,
            symbolBase: meta.ocSymbol,
            displayName: meta.label,
            side: sideForLevels,
            optionType: sideForLevels === 'PUT' ? 'PE' : 'CE',
            strike: String(levels.atmStrike),
            lotSize: meta.lotSize,
            expiry: optionChain?.expiry || '',
            spot: round2(spot),
            entry: levels.entry,
            target1: levels.target1,
            target2: levels.target2,
            sl: levels.sl,
            target1Pts: levels.target1Pts,
            target2Pts: levels.target2Pts,
            slPts: levels.slPts,
            rrRatio1: levels.rrRatio1,
            rrRatio2: levels.rrRatio2,
            isLiveOption: levels.isLiveOption,
            chancePct: clampedScore,
            confluenceScore: clampedScore,
            rawScore: score,
            adx: round2(adx),
            rsi: round2(rsi),
            rvol: rvolInfo.rvol,
            atr14: round2(atr14),
            interval: '5m',
            signalTimeSec: last.time,
            confirmedClosedCandle: true,
            createdMs: nowMs,
            isSpecialIndex: true,
            isSpecialMcx: true,
            specialGroup: 'mcx',
            specialTag: '★ SPECIAL MCX'
        } : null;

        return {
            assetId: meta.id, meta, ready: true, confirmedClosedCandle, candleTimeSec: last.time,
            spot: round2(spot), score, bullScore, bearScore, direction, signal, levels, session, checks,
            indicators: { cpr, vwap, ema9: round2(ema9), ema21: round2(ema21), superTrendDir: stDir, superTrendLine: round2(stLine), macdHist: round2(macdHist), adx: round2(adx), rsi: round2(rsi), atr14: round2(atr14), rvol: rvolInfo.rvol }
        };
    }

    return {
        SPECIAL_MCX_ASSETS,
        selectConfirmedClosedCandles,
        computeSuperTrend,
        evaluateMcxSession,
        analyzeMcxConfluence
    };
});

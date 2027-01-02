// =========================================================================
// Rahul Finance — Super-Aggressive Intraday Scalping Engine
// Pure UMD module: works in browser (window.IntradayScalpingEngine) & Node.
//
// Dual-timeframe (3m & 5m) ultra-fast indicator suite:
//   1. Session VWAP (hlc3, IST Session Anchor)
//   2. Micro-Momentum EMA (5 EMA & 13 EMA, Close)
//   3. Aggressive SuperTrend (Length: 7, Multiplier: 1.5)
//   4. ADX(14) > 24 + Segment Trigger:
//        - INDEX / EQUITY: Volume >= 2.0x of 20-SMA (RVOL >= 2.0)
//        - MCX: Breakout beyond Daily CPR (TC/BC) OR 15-Min ORB High/Low
//   5. ATR(14) tight quick-hit scalping targets & SL
//
// Segment Cutoffs & Auto Square-Off (IST):
//   - INDEX & EQUITY: Cutoff 14:55 IST | Auto Sq-Off 15:15 IST
//   - MCX (GOLDM/SILVERM): Cutoff 22:45 IST | Auto Sq-Off 23:15 IST
// =========================================================================
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.IntradayScalpingEngine = factory();
    }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    const IST_OFFSET_MS = 5.5 * 3600 * 1000;
    const MIN_MOMENTUM_SCORE = 80;

    const INDEX_UNIVERSE = Object.freeze([
        { symbol: 'NIFTY', chartSymbol: '^NSEI', lotSize: 75, strikeStep: 50, segment: 'INDEX', minBurstPts: 20, maxBurstPts: 45 },
        { symbol: 'BANKNIFTY', chartSymbol: '^NSEBANK', lotSize: 30, strikeStep: 100, segment: 'INDEX', minBurstPts: 20, maxBurstPts: 45 },
        { symbol: 'SENSEX', chartSymbol: '^BSESN', lotSize: 20, strikeStep: 100, segment: 'INDEX', minBurstPts: 20, maxBurstPts: 45 }
    ]);

    const EQUITY_UNIVERSE = Object.freeze([
        { symbol: 'RELIANCE', chartSymbol: 'RELIANCE.NS', lotSize: 500, strikeStep: 20, segment: 'EQUITY' },
        { symbol: 'HDFCBANK', chartSymbol: 'HDFCBANK.NS', lotSize: 550, strikeStep: 20, segment: 'EQUITY' },
        { symbol: 'ICICIBANK', chartSymbol: 'ICICIBANK.NS', lotSize: 700, strikeStep: 20, segment: 'EQUITY' },
        { symbol: 'SBIN', chartSymbol: 'SBIN.NS', lotSize: 750, strikeStep: 10, segment: 'EQUITY' },
        { symbol: 'HCLTECH', chartSymbol: 'HCLTECH.NS', lotSize: 350, strikeStep: 20, segment: 'EQUITY' },
        { symbol: 'INFY', chartSymbol: 'INFY.NS', lotSize: 400, strikeStep: 20, segment: 'EQUITY' },
        { symbol: 'LT', chartSymbol: 'LT.NS', lotSize: 150, strikeStep: 50, segment: 'EQUITY' },
        { symbol: 'TATAMOTORS', chartSymbol: 'TMPV.NS', lotSize: 550, strikeStep: 10, segment: 'EQUITY' },
        { symbol: 'TRENT', chartSymbol: 'TRENT.NS', lotSize: 100, strikeStep: 100, segment: 'EQUITY' },
        { symbol: 'BAJFINANCE', chartSymbol: 'BAJFINANCE.NS', lotSize: 125, strikeStep: 100, segment: 'EQUITY' }
    ]);

    const MCX_UNIVERSE = Object.freeze([
        { symbol: 'GOLDM', chartSymbol: 'GOLDM_INR', lotSize: 10, strikeStep: 100, segment: 'MCX' },
        { symbol: 'SILVERM', chartSymbol: 'SILVERM_INR', lotSize: 5, strikeStep: 1000, segment: 'MCX' }
    ]);

    const ALL_UNIVERSE = Object.freeze([...INDEX_UNIVERSE, ...EQUITY_UNIVERSE, ...MCX_UNIVERSE]);

    const SEGMENT_ATR_FACTORS = Object.freeze({
        INDEX: Object.freeze({ sl: 0.35, t1: 0.60, t2: 1.10 }),
        EQUITY: Object.freeze({ sl: 0.40, t1: 0.65, t2: 1.15 }),
        MCX: Object.freeze({ sl: 0.40, t1: 0.70, t2: 1.20 })
    });

    const SESSION_LIMITS_IST = Object.freeze({
        INDEX: Object.freeze({ startMin: 9 * 60 + 15, cutoffMin: 14 * 60 + 55, sqOffMin: 15 * 60 + 15, cutoffLabel: '02:55 PM IST', sqOffLabel: '03:15 PM IST' }),
        EQUITY: Object.freeze({ startMin: 9 * 60 + 15, cutoffMin: 14 * 60 + 55, sqOffMin: 15 * 60 + 15, cutoffLabel: '02:55 PM IST', sqOffLabel: '03:15 PM IST' }),
        MCX: Object.freeze({
            windows: Object.freeze([
                Object.freeze({ startMin: 9 * 60 + 15, endMin: 11 * 60 + 30 }),
                Object.freeze({ startMin: 17 * 60, endMin: 22 * 60 + 30 })
            ]),
            cutoffMin: 22 * 60 + 45,
            sqOffMin: 23 * 60 + 15,
            cutoffLabel: '10:45 PM IST',
            sqOffLabel: '11:15 PM IST'
        })
    });

    function round2(v) {
        const n = Number(v);
        if (!Number.isFinite(n)) return 0;
        return Math.round((n + Number.EPSILON) * 100) / 100;
    }

    function getIstClock(epochMs = Date.now()) {
        const ms = Number.isFinite(Number(epochMs)) ? Number(epochMs) : Date.now();
        const d = new Date(ms + IST_OFFSET_MS);
        const yyyy = d.getUTCFullYear();
        const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
        const dd = String(d.getUTCDate()).padStart(2, '0');
        const hour = d.getUTCHours();
        const minute = d.getUTCMinutes();
        const second = d.getUTCSeconds();
        const minsOfDay = hour * 60 + minute;
        const dayOfWeek = d.getUTCDay(); // 0=Sun, 6=Sat
        return { dateKey: `${yyyy}-${mm}-${dd}`, hour, minute, second, minsOfDay, dayOfWeek };
    }

    function sanitizeBars(bars) {
        if (!Array.isArray(bars)) return [];
        const out = [];
        for (const b of bars) {
            if (!b || typeof b !== 'object') continue;
            const c = Number(b.close);
            const t = Number(b.time);
            if (!Number.isFinite(c) || c <= 0 || !Number.isFinite(t) || t <= 0) continue;
            const o = Number.isFinite(Number(b.open)) && Number(b.open) > 0 ? Number(b.open) : c;
            const h = Number.isFinite(Number(b.high)) && Number(b.high) > 0 ? Math.max(Number(b.high), o, c) : Math.max(o, c);
            const l = Number.isFinite(Number(b.low)) && Number(b.low) > 0 ? Math.min(Number(b.low), o, c) : Math.min(o, c);
            const v = Number.isFinite(Number(b.volume)) && Number(b.volume) >= 0 ? Number(b.volume) : 0;
            out.push({ time: t, open: o, high: h, low: l, close: c, volume: v });
        }
        out.sort((a, b) => a.time - b.time);
        return out;
    }

    // ---------------------------------------------------------------------
    // Core Low-Lag Indicators
    // ---------------------------------------------------------------------
    function calcEMA(values, period) {
        const n = values.length;
        const out = new Array(n).fill(null);
        if (n < period || period <= 0) return out;
        const k = 2 / (period + 1);
        let sum = 0;
        for (let i = 0; i < period; i++) sum += values[i];
        let prev = sum / period;
        out[period - 1] = prev;
        for (let i = period; i < n; i++) {
            prev = values[i] * k + prev * (1 - k);
            out[i] = prev;
        }
        return out;
    }

    function calcSessionVWAP(bars) {
        const out = new Array(bars.length).fill(null);
        let curDay = '';
        let cumPV = 0;
        let cumV = 0;
        let cumP = 0;
        let cnt = 0;
        for (let i = 0; i < bars.length; i++) {
            const b = bars[i];
            const dk = getIstClock(b.time * 1000).dateKey;
            if (dk !== curDay) {
                curDay = dk;
                cumPV = 0;
                cumV = 0;
                cumP = 0;
                cnt = 0;
            }
            const hlc3 = (b.high + b.low + b.close) / 3;
            if (b.volume > 0) {
                cumPV += hlc3 * b.volume;
                cumV += b.volume;
            }
            cumP += hlc3;
            cnt += 1;
            out[i] = cumV > 0 ? (cumPV / cumV) : (cumP / cnt);
        }
        return out;
    }

    function calcATR(bars, period = 14) {
        const n = bars.length;
        const out = new Array(n).fill(null);
        if (n < 2) return out;
        const tr = new Array(n).fill(0);
        tr[0] = bars[0].high - bars[0].low;
        for (let i = 1; i < n; i++) {
            const h = bars[i].high;
            const l = bars[i].low;
            const pc = bars[i - 1].close;
            tr[i] = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
        }
        if (n < period) return out;
        let sum = 0;
        for (let i = 0; i < period; i++) sum += tr[i];
        let prev = sum / period;
        out[period - 1] = prev;
        for (let i = period; i < n; i++) {
            prev = (prev * (period - 1) + tr[i]) / period;
            out[i] = prev;
        }
        return out;
    }

    // Aggressive SuperTrend (Length: 7, Multiplier: 1.5)
    function calcSuperTrend(bars, length = 7, multiplier = 1.5) {
        const n = bars.length;
        const atr = calcATR(bars, length);
        const dir = new Array(n).fill(0);
        const line = new Array(n).fill(null);
        let finalUpper = 0;
        let finalLower = 0;
        let prevDir = 1;
        for (let i = 0; i < n; i++) {
            if (atr[i] === null) continue;
            const hl2 = (bars[i].high + bars[i].low) / 2;
            const basicUpper = hl2 + multiplier * atr[i];
            const basicLower = hl2 - multiplier * atr[i];
            if (i === 0 || atr[i - 1] === null) {
                finalUpper = basicUpper;
                finalLower = basicLower;
                prevDir = bars[i].close >= hl2 ? 1 : -1;
            } else {
                const prevClose = bars[i - 1].close;
                finalUpper = (basicUpper < finalUpper || prevClose > finalUpper) ? basicUpper : finalUpper;
                finalLower = (basicLower > finalLower || prevClose < finalLower) ? basicLower : finalLower;
                if (prevDir === -1 && bars[i].close > finalUpper) prevDir = 1;
                else if (prevDir === 1 && bars[i].close < finalLower) prevDir = -1;
            }
            dir[i] = prevDir;
            line[i] = prevDir === 1 ? finalLower : finalUpper;
        }
        return { dir, line };
    }

    // Wilder's ADX(14)
    function calcADX(bars, period = 14) {
        const n = bars.length;
        const out = new Array(n).fill(null);
        if (n < period * 2) return out;
        const tr = new Array(n).fill(0);
        const plusDM = new Array(n).fill(0);
        const minusDM = new Array(n).fill(0);
        for (let i = 1; i < n; i++) {
            const upMove = bars[i].high - bars[i - 1].high;
            const downMove = bars[i - 1].low - bars[i].low;
            plusDM[i] = (upMove > downMove && upMove > 0) ? upMove : 0;
            minusDM[i] = (downMove > upMove && downMove > 0) ? downMove : 0;
            tr[i] = Math.max(
                bars[i].high - bars[i].low,
                Math.abs(bars[i].high - bars[i - 1].close),
                Math.abs(bars[i].low - bars[i - 1].close)
            );
        }
        let trS = 0, pS = 0, mS = 0;
        for (let i = 1; i <= period; i++) {
            trS += tr[i];
            pS += plusDM[i];
            mS += minusDM[i];
        }
        const dxArr = [];
        for (let i = period; i < n; i++) {
            if (i > period) {
                trS = trS - trS / period + tr[i];
                pS = pS - pS / period + plusDM[i];
                mS = mS - mS / period + minusDM[i];
            }
            const pDI = trS > 0 ? (100 * pS / trS) : 0;
            const mDI = trS > 0 ? (100 * mS / trS) : 0;
            const sumDI = pDI + mDI;
            dxArr.push({ idx: i, dx: sumDI > 0 ? (100 * Math.abs(pDI - mDI) / sumDI) : 0 });
        }
        if (dxArr.length < period) return out;
        let adx = 0;
        for (let j = 0; j < period; j++) adx += dxArr[j].dx;
        adx /= period;
        out[dxArr[period - 1].idx] = adx;
        for (let j = period; j < dxArr.length; j++) {
            adx = ((adx * (period - 1)) + dxArr[j].dx) / period;
            out[dxArr[j].idx] = adx;
        }
        return out;
    }

    function calcRVOL(bars, period = 20) {
        const n = bars.length;
        if (n === 0) return { rvol: 0, vol: 0, sma: 0 };
        let idx = n - 1;
        // Step back past zero-volume auction tick if prior bar had real volume
        if (bars[idx].volume === 0 && idx > 0 && bars[idx - 1].volume > 0) idx -= 1;
        const vol = bars[idx].volume;
        const start = Math.max(0, idx - period);
        const slice = bars.slice(start, idx).filter(b => b.volume > 0);
        if (slice.length === 0) return { rvol: vol > 0 ? 1 : 0, vol, sma: vol };
        const sma = slice.reduce((acc, b) => acc + b.volume, 0) / slice.length;
        return { rvol: sma > 0 ? round2(vol / sma) : 0, vol, sma: round2(sma) };
    }

    // 15-Min ORB High/Low (first 15 mins of current IST session)
    function calc15MinORB(bars) {
        if (!bars || bars.length === 0) return null;
        const lastDay = getIstClock(bars[bars.length - 1].time * 1000).dateKey;
        const dayBars = bars.filter(b => getIstClock(b.time * 1000).dateKey === lastDay);
        if (dayBars.length === 0) return null;
        const firstTs = dayBars[0].time;
        const orbBars = dayBars.filter(b => (b.time - firstTs) < 15 * 60);
        if (orbBars.length === 0) return null;
        return {
            high: Math.max(...orbBars.map(b => b.high)),
            low: Math.min(...orbBars.map(b => b.low)),
            dateKey: lastDay
        };
    }

    // Daily CPR (Central Pivot Range: P, BC, TC) from previous IST session
    function calcDailyCPR(bars) {
        if (!bars || bars.length === 0) return null;
        const lastDay = getIstClock(bars[bars.length - 1].time * 1000).dateKey;
        const prevBars = bars.filter(b => getIstClock(b.time * 1000).dateKey < lastDay);
        if (prevBars.length === 0) return null;
        const prevDay = getIstClock(prevBars[prevBars.length - 1].time * 1000).dateKey;
        const dayBars = prevBars.filter(b => getIstClock(b.time * 1000).dateKey === prevDay);
        if (dayBars.length === 0) return null;
        const H = Math.max(...dayBars.map(b => b.high));
        const L = Math.min(...dayBars.map(b => b.low));
        const C = dayBars[dayBars.length - 1].close;
        const P = (H + L + C) / 3;
        const rawBC = (H + L) / 2;
        const rawTC = (P - rawBC) + P;
        return {
            pivot: round2(P),
            tc: round2(Math.max(rawTC, rawBC)),
            bc: round2(Math.min(rawTC, rawBC)),
            prevDay
        };
    }

    // ---------------------------------------------------------------------
    // IST Session Cutoff & Auto Square-Off Engine
    // ---------------------------------------------------------------------
    function isNewIntradaySignalAllowed(segment, epochMs = Date.now(), { bypassWeekend = false } = {}) {
        const seg = String(segment || 'EQUITY').toUpperCase();
        const clk = getIstClock(epochMs);
        if (!bypassWeekend && (clk.dayOfWeek === 0 || clk.dayOfWeek === 6)) {
            return { allowed: false, reason: 'Weekend — market closed', minsOfDay: clk.minsOfDay };
        }
        const lim = SESSION_LIMITS_IST[seg] || SESSION_LIMITS_IST.EQUITY;
        if (seg === 'MCX') {
            if (clk.minsOfDay >= lim.cutoffMin) {
                return { allowed: false, reason: `MCX intraday cutoff reached (${lim.cutoffLabel})`, minsOfDay: clk.minsOfDay };
            }
            const inWindow = lim.windows.some(w => clk.minsOfDay >= w.startMin && clk.minsOfDay <= w.endMin);
            if (!inWindow) {
                return { allowed: false, reason: 'Outside MCX momentum windows (09:15–11:30 & 17:00–22:30 IST)', minsOfDay: clk.minsOfDay };
            }
            return { allowed: true, reason: 'MCX active intraday window', minsOfDay: clk.minsOfDay };
        }
        if (clk.minsOfDay < lim.startMin) {
            return { allowed: false, reason: 'Before market open (09:15 AM IST)', minsOfDay: clk.minsOfDay };
        }
        if (clk.minsOfDay >= lim.cutoffMin) {
            return { allowed: false, reason: `${seg} intraday cutoff reached (${lim.cutoffLabel})`, minsOfDay: clk.minsOfDay };
        }
        return { allowed: true, reason: `${seg} active intraday session`, minsOfDay: clk.minsOfDay };
    }

    function shouldAutoSquareOff(signal, epochMs = Date.now()) {
        if (!signal || !signal.isIntraday) return false;
        const st = String(signal.status || '').toUpperCase();
        if (st === 'TGT_2_HIT' || st === 'SL_HIT' || st === 'AUTO_SQ_OFF') return false;
        const seg = String(signal.segment || 'EQUITY').toUpperCase();
        const lim = SESSION_LIMITS_IST[seg] || SESSION_LIMITS_IST.EQUITY;
        const clk = getIstClock(epochMs);
        const sigDay = String(signal.dateKey || getIstClock(signal.timestampMs || epochMs).dateKey);
        // Any prior-day leftover intraday trade must square off immediately; same-day closes at sqOffMin IST
        if (sigDay < clk.dateKey) return true;
        return clk.minsOfDay >= lim.sqOffMin;
    }

    function formatAutoSqOffLabel(liveRate) {
        const px = round2(Number(liveRate) || 0);
        return `AUTO SQ-OFF @ ₹${px.toFixed(2)}`;
    }

    // ---------------------------------------------------------------------
    // ATM / 1-Step ITM Strike Selection & Exact ATR Target/SL Math
    // ---------------------------------------------------------------------
    function selectIntradayStrike(spotPrice, strikeStep, optionType, segment, momentumScore = 80) {
        const spot = Number(spotPrice);
        const step = Math.max(1, Number(strikeStep) || 50);
        if (!(spot > 0)) return 0;
        const atm = Math.round(spot / step) * step;
        // For INDEX with strong momentum (>=88%), pick 1-Step ITM for faster delta capture (20-45 pt burst)
        if (segment === 'INDEX' && Number(momentumScore) >= 88) {
            return optionType === 'CE' ? atm - step : atm + step;
        }
        return atm;
    }

    function computeIntradayLevels(entryPrice, atrValue, segment) {
        const entry = round2(entryPrice);
        const rawAtr = Number(atrValue);
        const factors = SEGMENT_ATR_FACTORS[segment] || SEGMENT_ATR_FACTORS.EQUITY;
        // Scale ATR safely onto the option premium scale so raw spot ATR never blows up low-premium options
        const safeAtr = (Number.isFinite(rawAtr) && rawAtr > 0)
            ? Math.min(entry * 0.45, Math.max(entry * 0.08, rawAtr * 0.50))
            : Math.max(0.5, entry * 0.14);
        const slDist = Math.min(entry * 0.25, Math.max(0.5, factors.sl * safeAtr));
        const t1Dist = Math.min(entry * 0.60, Math.max(entry * 0.15, factors.t1 * safeAtr));
        const t2Dist = Math.min(entry * 1.10, Math.max(t1Dist + Math.max(0.5, entry * 0.10), factors.t2 * safeAtr));
        const sl = round2(Math.max(0.05, entry - slDist));
        const target1 = round2(entry + t1Dist);
        const target2 = round2(entry + t2Dist);
        return { entry, sl, target1, target2, factors };
    }

    // ---------------------------------------------------------------------
    // Single-Timeframe & Dual-Timeframe (3m & 5m) Confluence Evaluation
    // ---------------------------------------------------------------------
    function evaluateTimeframe(rawBars, { segment = 'EQUITY', adxThreshold = 24, rvolThreshold = 2.0 } = {}) {
        const bars = sanitizeBars(rawBars);
        if (bars.length < 30) return { ok: false, reason: 'Insufficient bars (<30)', direction: '' };
        const lastIdx = bars.length - 1;
        const last = bars[lastIdx];
        const prev = bars[lastIdx - 1];
        const closes = bars.map(b => b.close);

        const vwapArr = calcSessionVWAP(bars);
        const ema5Arr = calcEMA(closes, 5);
        const ema13Arr = calcEMA(closes, 13);
        const st = calcSuperTrend(bars, 7, 1.5);
        const adxArr = calcADX(bars, 14);
        const atrArr = calcATR(bars, 14);
        const rvolObj = calcRVOL(bars, 20);
        const orb = calc15MinORB(bars);
        const cpr = calcDailyCPR(bars);

        const vwap = vwapArr[lastIdx];
        const ema5 = ema5Arr[lastIdx];
        const ema13 = ema13Arr[lastIdx];
        const stDir = st.dir[lastIdx];
        const adx = adxArr[lastIdx];
        const atr = atrArr[lastIdx];

        if ([vwap, ema5, ema13, adx, atr].some(v => v === null || !Number.isFinite(v))) {
            return { ok: false, reason: 'Indicators warming up', direction: '' };
        }

        const bullVwap = last.close > vwap;
        const bearVwap = last.close < vwap;
        const bullEma = ema5 > ema13;
        const bearEma = ema5 < ema13;
        const bullSt = stDir === 1;
        const bearSt = stDir === -1;
        const adxOk = adx > adxThreshold;

        let bullBreakout = false;
        let bearBreakout = false;
        let breakoutReason = '';

        if (segment === 'MCX') {
            const cprBull = Boolean(cpr && last.close > cpr.tc);
            const cprBear = Boolean(cpr && last.close < cpr.bc);
            const orbBull = Boolean(orb && last.close > orb.high);
            const orbBear = Boolean(orb && last.close < orb.low);
            bullBreakout = cprBull || orbBull;
            bearBreakout = cprBear || orbBear;
            breakoutReason = cprBull ? 'CPR TC Breakout' : (orbBull ? '15m ORB High Breakout' : (cprBear ? 'CPR BC Breakdown' : (orbBear ? '15m ORB Low Breakdown' : 'No CPR/ORB Breakout')));
        } else {
            const volSurge = rvolObj.rvol >= rvolThreshold;
            bullBreakout = volSurge;
            bearBreakout = volSurge;
            breakoutReason = `RVOL ${rvolObj.rvol.toFixed(2)}x`;
        }

        const bullAll = bullVwap && bullEma && bullSt && adxOk && bullBreakout;
        const bearAll = bearVwap && bearEma && bearSt && adxOk && bearBreakout;
        const direction = bullAll ? 'CE' : (bearAll ? 'PE' : '');

        // Momentum Score (0–100): 5 weighted pillars + strength bonus
        let score = 0;
        const checkBull = bullVwap || (bullEma && bullSt);
        const dirBull = checkBull && !(bearVwap && bearEma);
        if (dirBull ? bullVwap : bearVwap) score += 20;
        if (dirBull ? bullEma : bearEma) score += 20;
        if (dirBull ? bullSt : bearSt) score += 20;
        if (adxOk) score += Math.min(20, Math.round(14 + Math.max(0, adx - adxThreshold) * 0.6));
        if (dirBull ? bullBreakout : bearBreakout) {
            score += segment === 'MCX' ? 20 : Math.min(20, Math.round(14 + Math.max(0, rvolObj.rvol - rvolThreshold) * 3));
        }
        // Micro-bonus for fresh EMA crossover or candle momentum
        const prevEma5 = ema5Arr[lastIdx - 1];
        const prevEma13 = ema13Arr[lastIdx - 1];
        if (prevEma5 !== null && prevEma13 !== null) {
            const freshCross = dirBull ? (prevEma5 <= prevEma13 && ema5 > ema13) : (prevEma5 >= prevEma13 && ema5 < ema13);
            if (freshCross && (bullAll || bearAll)) score = Math.min(99, score + 4);
        }
        if (dirBull ? (last.close > prev.high) : (last.close < prev.low)) {
            if (bullAll || bearAll) score = Math.min(99, score + 2);
        }
        score = Math.min(99, score);

        return {
            ok: Boolean(direction && score >= MIN_MOMENTUM_SCORE),
            direction,
            momentumScore: score,
            close: round2(last.close),
            vwap: round2(vwap),
            ema5: round2(ema5),
            ema13: round2(ema13),
            superTrendDir: stDir,
            superTrendLine: round2(st.line[lastIdx]),
            adx: round2(adx),
            atr: round2(atr),
            rvol: rvolObj.rvol,
            orb,
            cpr,
            breakoutReason,
            candleTimeSec: last.time
        };
    }

    function evaluateDualTimeframeIntraday(bars3m, bars5m, cfg = {}, opts = {}) {
        const segment = String(cfg.segment || 'EQUITY').toUpperCase();
        const symbol = String(cfg.symbol || '').toUpperCase();
        const nowMs = Number(opts.nowMs) || Date.now();
        const bypassTimeCheck = Boolean(opts.bypassTimeCheck);

        if (!bypassTimeCheck) {
            const gate = isNewIntradaySignalAllowed(segment, nowMs, { bypassWeekend: Boolean(opts.bypassWeekend) });
            if (!gate.allowed) {
                return { triggered: false, reason: gate.reason, segment, symbol };
            }
        }

        const tf3 = evaluateTimeframe(bars3m, { segment, adxThreshold: 24, rvolThreshold: 2.0 });
        const tf5 = evaluateTimeframe(bars5m, { segment, adxThreshold: 24, rvolThreshold: 2.0 });

        if (!tf5.ok || !tf3.ok) {
            return { triggered: false, reason: 'Dual-TF indicators not aligned', segment, symbol, tf3, tf5 };
        }
        if (tf3.direction !== tf5.direction) {
            return { triggered: false, reason: '3m/5m bias mismatch', segment, symbol, tf3, tf5 };
        }

        const momentumScore = Math.min(99, Math.round(tf3.momentumScore * 0.45 + tf5.momentumScore * 0.55));
        if (momentumScore < MIN_MOMENTUM_SCORE) {
            return { triggered: false, reason: `Momentum score ${momentumScore}% < 80%`, segment, symbol, momentumScore };
        }

        const optionType = tf5.direction;
        const spotPrice = tf5.close;
        const spotAtr = Math.max(tf5.atr, tf3.atr);
        const strike = selectIntradayStrike(spotPrice, cfg.strikeStep || 50, optionType, segment, momentumScore);
        const entryRaw = Number(opts.optionEntry) > 0 ? Number(opts.optionEntry) : round2(Math.max(10, spotAtr * (segment === 'INDEX' ? 1.8 : 2.1)));
        const levels = computeIntradayLevels(entryRaw, spotAtr, segment);
        const ist = getIstClock(nowMs);

        return {
            triggered: true,
            signal: {
                id: `intra_${segment}_${symbol}_${optionType}_${ist.dateKey}_${strike}`,
                segment,
                module: `SPECIAL ${segment}`,
                moduleLabel: `SPECIAL ${segment}`,
                tradeType: 'INTRADAY',
                isIntraday: true,
                symbol,
                optionType,
                strike: String(strike),
                lotSize: Number(cfg.lotSize) || 1,
                expiryTag: String(opts.expiryTag || ''),
                entry: levels.entry,
                liveLtp: levels.entry,
                target1: levels.target1,
                target2: levels.target2,
                sl: levels.sl,
                status: 'OPEN',
                resultText: 'OPEN',
                chancePct: momentumScore,
                momentumScore,
                adx: tf5.adx,
                rvol: tf5.rvol,
                spotAtr: round2(spotAtr),
                spotPrice,
                timestampMs: nowMs,
                dateKey: ist.dateKey,
                interval: '3m/5m',
                breakoutReason: tf5.breakoutReason
            },
            tf3,
            tf5
        };
    }

    return {
        MIN_MOMENTUM_SCORE,
        INDEX_UNIVERSE,
        EQUITY_UNIVERSE,
        MCX_UNIVERSE,
        ALL_UNIVERSE,
        SEGMENT_ATR_FACTORS,
        SESSION_LIMITS_IST,
        getIstClock,
        sanitizeBars,
        calcEMA,
        calcSessionVWAP,
        calcATR,
        calcSuperTrend,
        calcADX,
        calcRVOL,
        calc15MinORB,
        calcDailyCPR,
        isNewIntradaySignalAllowed,
        shouldAutoSquareOff,
        formatAutoSqOffLabel,
        selectIntradayStrike,
        computeIntradayLevels,
        evaluateTimeframe,
        evaluateDualTimeframeIntraday
    };
});

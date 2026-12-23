// =========================================================================
// Special Equities Engine — Pure 5m Super AI Confluence Engine
// Exclusively for High-Momentum Liquid NSE F&O Stocks
// Indicators: 15-Min ORB Breakout 9:15-9:30 AM (14%), Daily CPR & PDH/PDL (12%),
//   VWAP (12%), 9/21 EMA (12%), SuperTrend (10,2) (12%), ADX(14)>25 (12%),
//   Volume Spike RVOL>=2.0x (12%), RSI(14) (>60 CE / <40 PE, 8%),
//   NSE Prime Window 9:30-11:30 AM & 1:30-3:00 PM IST (6%).
// =========================================================================
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.SpecialEquitiesEngine = factory();
    }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
    'use strict';

    const DEFAULT_EQUITIES = [
        { id: 'RELIANCE', label: 'RELIANCE', yahooSymbol: 'RELIANCE.NS', ocSymbol: 'RELIANCE', strikeStep: 10, lotSize: 500 },
        { id: 'HDFCBANK', label: 'HDFCBANK', yahooSymbol: 'HDFCBANK.NS', ocSymbol: 'HDFCBANK', strikeStep: 10, lotSize: 550 },
        { id: 'ICICIBANK', label: 'ICICIBANK', yahooSymbol: 'ICICIBANK.NS', ocSymbol: 'ICICIBANK', strikeStep: 10, lotSize: 700 },
        { id: 'SBIN', label: 'SBIN', yahooSymbol: 'SBIN.NS', ocSymbol: 'SBIN', strikeStep: 10, lotSize: 750 },
        { id: 'INFY', label: 'INFY', yahooSymbol: 'INFY.NS', ocSymbol: 'INFY', strikeStep: 20, lotSize: 400 },
        { id: 'TCS', label: 'TCS', yahooSymbol: 'TCS.NS', ocSymbol: 'TCS', strikeStep: 20, lotSize: 175 },
        { id: 'LT', label: 'LT', yahooSymbol: 'LT.NS', ocSymbol: 'LT', strikeStep: 20, lotSize: 150 },
        { id: 'TRENT', label: 'TRENT', yahooSymbol: 'TRENT.NS', ocSymbol: 'TRENT', strikeStep: 50, lotSize: 100 },
        { id: 'TATAMOTORS', label: 'TATAMOTORS', yahooSymbol: 'TMPV.NS', ocSymbol: 'TATAMOTORS', strikeStep: 10, lotSize: 550 },
        { id: 'AXISBANK', label: 'AXISBANK', yahooSymbol: 'AXISBANK.NS', ocSymbol: 'AXISBANK', strikeStep: 10, lotSize: 625 },
        { id: 'BAJFINANCE', label: 'BAJFINANCE', yahooSymbol: 'BAJFINANCE.NS', ocSymbol: 'BAJFINANCE', strikeStep: 50, lotSize: 125 },
        { id: 'HCLTECH', label: 'HCLTECH', yahooSymbol: 'HCLTECH.NS', ocSymbol: 'HCLTECH', strikeStep: 20, lotSize: 350 }
    ];

    const EQUITY_BY_ID = Object.fromEntries(DEFAULT_EQUITIES.map(s => [s.id, s]));

    function buildStockMeta(symbol) {
        const clean = String(symbol || 'RELIANCE').trim().toUpperCase().replace(/\.NS$/i, '').replace(/[^A-Z0-9&-]/g, '');
        if (EQUITY_BY_ID[clean]) return EQUITY_BY_ID[clean];
        return {
            id: clean || 'RELIANCE',
            label: clean || 'RELIANCE',
            yahooSymbol: `${clean || 'RELIANCE'}.NS`,
            ocSymbol: clean || 'RELIANCE',
            strikeStep: 10,
            lotSize: 250
        };
    }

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
            if (dedup.length && dedup[dedup.length - 1].time === c.time) dedup[dedup.length - 1] = c;
            else dedup.push(c);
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

    function getIstInfo(sec) {
        const d = new Date((Number(sec) || 0) * 1000 + 5.5 * 3600 * 1000);
        return {
            dayKey: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`,
            mins: d.getUTCHours() * 60 + d.getUTCMinutes()
        };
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
        let gSum = 0, lSum = 0;
        for (let i = 1; i <= period; i++) {
            const diff = closes[i] - closes[i - 1];
            if (diff >= 0) gSum += diff; else lSum -= diff;
        }
        let ag = gSum / period, al = lSum / period;
        out[period] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
        for (let i = period + 1; i < closes.length; i++) {
            const diff = closes[i] - closes[i - 1];
            ag = (ag * (period - 1) + (diff > 0 ? diff : 0)) / period;
            al = (al * (period - 1) + (diff < 0 ? -diff : 0)) / period;
            out[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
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
            const c = candles[i], pc = candles[i - 1].close;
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
        const tr = new Array(n).fill(0), pdm = new Array(n).fill(0), mdm = new Array(n).fill(0);
        for (let i = 1; i < n; i++) {
            const up = candles[i].high - candles[i - 1].high;
            const dn = candles[i - 1].low - candles[i].low;
            pdm[i] = (up > dn && up > 0) ? up : 0;
            mdm[i] = (dn > up && dn > 0) ? dn : 0;
            tr[i] = Math.max(candles[i].high - candles[i].low, Math.abs(candles[i].high - candles[i - 1].close), Math.abs(candles[i].low - candles[i - 1].close));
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
            plusDi[i] = pdi; minusDi[i] = mdi;
            dx[i] = (pdi + mdi) > 0 ? (100 * Math.abs(pdi - mdi)) / (pdi + mdi) : 0;
        }
        const start = period * 2 - 1;
        let dxSum = 0;
        for (let i = period; i <= start; i++) dxSum += dx[i];
        let val = dxSum / period;
        adx[start] = val;
        for (let i = start + 1; i < n; i++) {
            val = (val * (period - 1) + dx[i]) / period;
            adx[i] = val;
        }
        return { adx, plusDi, minusDi };
    }

    function computeSuperTrend(candles, period = 10, multiplier = 2) {
        const n = candles.length;
        const atr = computeAtrSeries(candles, period);
        const dir = new Array(n).fill(0);
        const line = new Array(n).fill(null);
        let fu = 0, fl = 0, prev = 1;
        for (let i = 0; i < n; i++) {
            if (atr[i] == null) continue;
            const hl2 = (candles[i].high + candles[i].low) / 2;
            const bu = hl2 + multiplier * atr[i], bl = hl2 - multiplier * atr[i];
            if (i === 0 || line[i - 1] == null) {
                fu = bu; fl = bl; prev = candles[i].close >= hl2 ? 1 : -1;
            } else {
                fu = (bu < fu || candles[i - 1].close > fu) ? bu : fu;
                fl = (bl > fl || candles[i - 1].close < fl) ? bl : fl;
                if (prev === -1 && candles[i].close > fu) prev = 1;
                else if (prev === 1 && candles[i].close < fl) prev = -1;
            }
            dir[i] = prev;
            line[i] = prev === 1 ? fl : fu;
        }
        return { dir, line };
    }

    function computeOrb15m(candles) {
        if (!candles.length) return { high: 0, low: 0, valid: false };
        const latestDay = getIstInfo(candles[candles.length - 1].time).dayKey;
        const dayBars = candles.filter(c => getIstInfo(c.time).dayKey === latestDay);
        // 9:15 AM (555 min) to 9:30 AM (570 min) IST = first three 5m candles (555, 560, 565)
        const orbBars = dayBars.filter(c => {
            const m = getIstInfo(c.time).mins;
            return m >= 555 && m < 570;
        });
        const src = orbBars.length >= 1 ? orbBars : dayBars.slice(0, Math.min(3, dayBars.length));
        if (!src.length) return { high: 0, low: 0, valid: false };
        return {
            high: round2(Math.max(...src.map(b => b.high))),
            low: round2(Math.min(...src.map(b => b.low))),
            valid: orbBars.length >= 1
        };
    }

    function computeDailyCprAndPdhPdl(candles) {
        if (!candles.length) return { pivot: 0, bc: 0, tc: 0, pdh: 0, pdl: 0 };
        const byDay = new Map();
        for (const c of candles) {
            const dk = getIstInfo(c.time).dayKey;
            if (!byDay.has(dk)) byDay.set(dk, []);
            byDay.get(dk).push(c);
        }
        const days = Array.from(byDay.keys()).sort();
        const ref = days.length >= 2 ? byDay.get(days[days.length - 2]) : byDay.get(days[0]).slice(0, Math.max(1, Math.floor(candles.length * 0.5)));
        const pdh = Math.max(...ref.map(b => b.high));
        const pdl = Math.min(...ref.map(b => b.low));
        const pdc = ref[ref.length - 1].close;
        const pivot = (pdh + pdl + pdc) / 3;
        const bcRaw = (pdh + pdl) / 2;
        const tcRaw = pivot * 2 - bcRaw;
        return { pivot: round2(pivot), bc: round2(Math.min(bcRaw, tcRaw)), tc: round2(Math.max(bcRaw, tcRaw)), pdh: round2(pdh), pdl: round2(pdl) };
    }

    function computeSessionVwap(candles) {
        if (!candles.length) return 0;
        const latestDay = getIstInfo(candles[candles.length - 1].time).dayKey;
        const src = candles.filter(c => getIstInfo(c.time).dayKey === latestDay);
        const bars = src.length ? src : candles.slice(-30);
        let pv = 0, vv = 0;
        for (const b of bars) {
            const hlc3 = (b.high + b.low + b.close) / 3;
            const w = b.volume > 0 ? b.volume : Math.max(1, b.high - b.low);
            pv += hlc3 * w; vv += w;
        }
        return vv > 0 ? round2(pv / vv) : round2(bars[bars.length - 1].close);
    }

    function computeRvol(candles, lookback = 20) {
        if (candles.length < 3) return { rvol: 1, mode: 'none' };
        const last = candles[candles.length - 1];
        const prev = candles.slice(Math.max(0, candles.length - 1 - lookback), candles.length - 1);
        const hasVol = last.volume > 0 && prev.some(b => b.volume > 0);
        if (hasVol) {
            const valid = prev.filter(b => b.volume > 0);
            const avg = valid.reduce((a, b) => a + b.volume, 0) / Math.max(1, valid.length);
            return { rvol: avg > 0 ? round2(last.volume / avg) : 1, mode: 'volume' };
        }
        const lr = Math.max(0.01, last.high - last.low);
        const ar = prev.reduce((a, b) => a + Math.max(0.01, b.high - b.low), 0) / Math.max(1, prev.length);
        return { rvol: ar > 0 ? round2(lr / ar) : 1, mode: 'range_proxy' };
    }

    function evaluateNseSession(nowMs) {
        const d = new Date(nowMs + 5.5 * 3600 * 1000);
        const dow = d.getUTCDay();
        const isWeekend = dow === 0 || dow === 6;
        const h = d.getUTCHours(), mi = d.getUTCMinutes();
        const mins = h * 60 + mi;
        const h12 = ((h + 11) % 12) + 1;
        const ampm = h >= 12 ? 'PM' : 'AM';
        const istTime = `${String(h12).padStart(2, '0')}:${String(mi).padStart(2, '0')} ${ampm}`;
        const isOpen = !isWeekend && mins >= 555 && mins <= 930; // 9:15 - 15:30 IST
        const inPrime1 = !isWeekend && mins >= 570 && mins <= 690; // 9:30 - 11:30 IST
        const inPrime2 = !isWeekend && mins >= 810 && mins <= 900; // 13:30 - 15:00 IST
        const isPrime = inPrime1 || inPrime2;
        return {
            istTime, isWeekend, isMarketOpen: isOpen, isHighMomentum: isPrime,
            tone: isPrime ? 'prime' : (isOpen ? 'normal' : 'closed'),
            windowLabel: inPrime1
                ? 'NSE Prime Morning Window (9:30 AM – 11:30 AM IST)'
                : (inPrime2 ? 'NSE Prime Afternoon Window (1:30 PM – 3:00 PM IST)'
                    : (isOpen ? 'NSE Regular Session (Prime: 9:30–11:30 AM & 1:30–3:00 PM)' : 'NSE Closed (Opens 9:15 AM IST)'))
        };
    }

    function selectAtmStrike(spot, meta, optionChain) {
        if (optionChain && Number(optionChain.atmStrike) > 0) return Number(optionChain.atmStrike);
        const step = meta.strikeStep || (spot >= 2000 ? 50 : (spot >= 1000 ? 20 : 10));
        return Math.round(spot / step) * step;
    }

    function computePrecisionLevels({ spot, atr14, side, meta, optionChain }) {
        const atmStrike = selectAtmStrike(spot, meta, optionChain);
        let liveOptLtp = 0;
        if (optionChain && Array.isArray(optionChain.rows)) {
            const match = optionChain.rows.find(r => Number(r.strike) === Number(atmStrike));
            if (match) {
                const rawLeg = side === 'PUT' ? (match.pe?.ltp ?? match.peLtp) : (match.ce?.ltp ?? match.ceLtp);
                if (Number(rawLeg) > 0) liveOptLtp = Number(rawLeg);
            }
        }
        const isLiveOption = liveOptLtp > 0;
        const estOptionPremium = Math.min(120, Math.max(15, spot * 0.022));
        const entry = round2(isLiveOption ? liveOptLtp : estOptionPremium);
        const optionAtr14 = round2(Math.max(0.5, (Number(atr14) || 0) * 0.50));

        // Inward clamp rounding ensures percentages never overshoot [18,25], [35,50], or [10,12]
        const floor2 = v => Math.floor(v * 100 + 1e-9) / 100;
        const ceil2 = v => Math.ceil(v * 100 - 1e-9) / 100;

        // Stop Loss: -10% to -12% of Option Premium (blending 0.8x Option ATR)
        const minSlPts = ceil2(entry * 0.10);
        const maxSlPts = floor2(entry * 0.12);
        const slPtsRaw = round2(Math.min(maxSlPts, Math.max(minSlPts, optionAtr14 * 0.8)));
        const sl = round2(Math.max(1, entry - slPtsRaw));
        const actualSlPts = round2(Math.max(0.05, entry - sl));

        // Target-1: +18% to +25% of Option Premium (blending 1.5x Option ATR), guaranteeing min 1:2 R:R vs SL
        const minT1Pts = ceil2(entry * 0.18);
        const maxT1Pts = floor2(entry * 0.25);
        const rawT1Pts = optionAtr14 * 1.5;
        const target1PtsRaw = round2(Math.min(maxT1Pts, Math.max(minT1Pts, rawT1Pts, actualSlPts * 2)));
        const target1 = round2(entry + target1PtsRaw);
        const actualT1Pts = round2(target1 - entry);

        // Target-2: +35% to +50% of Option Premium (blending 3.0x Option ATR)
        const minT2Pts = ceil2(entry * 0.35);
        const maxT2Pts = floor2(entry * 0.50);
        const rawT2Pts = optionAtr14 * 3.0;
        const target2PtsRaw = round2(Math.min(maxT2Pts, Math.max(minT2Pts, rawT2Pts)));
        const target2 = round2(entry + target2PtsRaw);
        const actualT2Pts = round2(target2 - entry);

        const target1Pct = round2(entry > 0 ? (actualT1Pts / entry) * 100 : 0);
        const target2Pct = round2(entry > 0 ? (actualT2Pts / entry) * 100 : 0);
        const slPct = round2(entry > 0 ? (actualSlPts / entry) * 100 : 0);

        return {
            atmStrike, isLiveOption, entry, target1, target2, sl,
            optionAtr14,
            target1Pts: actualT1Pts, target2Pts: actualT2Pts, slPts: actualSlPts,
            target1Pct, target2Pct, slPct,
            rrRatio1: round2(actualT1Pts / actualSlPts),
            rrRatio2: round2(actualT2Pts / actualSlPts)
        };
    }

    function analyzeEquityConfluence(input) {
        const meta = buildStockMeta(input?.symbol || input?.assetId || 'RELIANCE');
        const rawCandles = normalizeCandles(input?.candles || []);
        const optionChain = input?.optionChain || null;
        const nowMs = Number(input?.nowMs) || Date.now();
        const session = evaluateNseSession(nowMs);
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

        const orb = computeOrb15m(evalCandles);
        const cpr = computeDailyCprAndPdhPdl(evalCandles);
        const vwap = computeSessionVwap(evalCandles);
        const ema9Arr = computeEmaSeries(closes, 9);
        const ema21Arr = computeEmaSeries(closes, 21);
        const { dir: stDirArr, line: stLineArr } = computeSuperTrend(evalCandles, 10, 2);
        const { adx: adxArr, plusDi: pdiArr, minusDi: mdiArr } = computeAdxSeries(evalCandles, 14);
        const rvolInfo = computeRvol(evalCandles, 20);
        const rsiArr = computeRsiSeries(closes, 14);
        const atrArr = computeAtrSeries(evalCandles, 14);

        const ema9 = ema9Arr[n - 1] ?? spot;
        const ema21 = ema21Arr[n - 1] ?? spot;
        const stDir = stDirArr[n - 1] ?? 0;
        const stLine = stLineArr[n - 1] ?? spot;
        const adx = adxArr[n - 1] ?? 0;
        const plusDi = pdiArr[n - 1] ?? 0;
        const minusDi = mdiArr[n - 1] ?? 0;
        const rsi = rsiArr[n - 1] ?? 50;
        const atr14 = atrArr[n - 1] ?? Math.max(2, spot * 0.004);

        const orbBull = orb.high > 0 && spot > orb.high;
        const orbBear = orb.low > 0 && spot < orb.low;
        const cprBull = spot > cpr.tc || (spot > cpr.pivot && spot > cpr.pdh);
        const cprBear = spot < cpr.bc || (spot < cpr.pivot && spot < cpr.pdl);
        const vwapBull = spot > vwap;
        const vwapBear = spot < vwap;
        const emaBull = ema9 > ema21 && spot >= ema9 * 0.999;
        const emaBear = ema9 < ema21 && spot <= ema9 * 1.001;
        const stBull = stDir === 1;
        const stBear = stDir === -1;
        const adxBull = adx > 25 && plusDi >= minusDi;
        const adxBear = adx > 25 && minusDi > plusDi;
        const rvolPass = rvolInfo.rvol >= 2.0; // Strict >= 2.0x volume spike for NSE equities
        const rsiBull = rsi > 60;
        const rsiBear = rsi < 40;
        const sessionPass = session.isHighMomentum;

        // Weighted Checklist (Total = 100%)
        const weights = { orb: 14, cpr: 12, vwap: 12, ema: 12, st: 12, adx: 12, rvol: 12, rsi: 8, session: 6 };
        const bullScore =
            (orbBull ? weights.orb : 0) + (cprBull ? weights.cpr : 0) + (vwapBull ? weights.vwap : 0) +
            (emaBull ? weights.ema : 0) + (stBull ? weights.st : 0) + (adxBull ? weights.adx : 0) +
            (rvolPass ? weights.rvol : 0) + (rsiBull ? weights.rsi : 0) + (sessionPass ? weights.session : 0);
        const bearScore =
            (orbBear ? weights.orb : 0) + (cprBear ? weights.cpr : 0) + (vwapBear ? weights.vwap : 0) +
            (emaBear ? weights.ema : 0) + (stBear ? weights.st : 0) + (adxBear ? weights.adx : 0) +
            (rvolPass ? weights.rvol : 0) + (rsiBear ? weights.rsi : 0) + (sessionPass ? weights.session : 0);

        const direction = bullScore > bearScore ? 'CALL' : (bearScore > bullScore ? 'PUT' : 'NEUTRAL');
        const score = Math.max(bullScore, bearScore);
        const isBull = direction !== 'PUT';

        const checks = [
            { key: 'orb', label: '15m ORB (9:15–9:30)', weight: weights.orb, pass: isBull ? orbBull : orbBear, value: `H:${orb.high} L:${orb.low}` },
            { key: 'cpr', label: 'CPR & PDH/PDL', weight: weights.cpr, pass: isBull ? cprBull : cprBear, value: `P:${round2(cpr.pivot)} TC:${round2(cpr.tc)}` },
            { key: 'vwap', label: 'VWAP (hlc3)', weight: weights.vwap, pass: isBull ? vwapBull : vwapBear, value: `${round2(vwap)}` },
            { key: 'ema', label: 'EMA 9 / 21', weight: weights.ema, pass: isBull ? emaBull : emaBear, value: `${round2(ema9)} / ${round2(ema21)}` },
            { key: 'st', label: 'SuperTrend (10,2)', weight: weights.st, pass: isBull ? stBull : stBear, value: stDir === 1 ? `BULL (${round2(stLine)})` : `BEAR (${round2(stLine)})` },
            { key: 'adx', label: 'ADX (14) > 25', weight: weights.adx, pass: isBull ? adxBull : adxBear, value: `${round2(adx)} (+DI ${round2(plusDi)} / -DI ${round2(minusDi)})` },
            { key: 'rvol', label: 'RVOL ≥ 2.0x', weight: weights.rvol, pass: rvolPass, value: `${rvolInfo.rvol}x${rvolInfo.mode === 'range_proxy' ? '*' : ''}` },
            { key: 'rsi', label: isBull ? 'RSI (14) > 60' : 'RSI (14) < 40', weight: weights.rsi, pass: isBull ? rsiBull : rsiBear, value: `${round2(rsi)}` },
            { key: 'session', label: 'NSE Prime Window', weight: weights.session, pass: sessionPass, value: session.istTime }
        ];

        const swingSlice = evalCandles.slice(Math.max(0, n - 6));
        const sideForLevels = direction === 'PUT' ? 'PUT' : 'CALL';
        const levels = computePrecisionLevels({
            spot, atr14, side: sideForLevels, meta, optionChain,
            recentSwingLow: Math.min(...swingSlice.map(c => c.low)),
            recentSwingHigh: Math.max(...swingSlice.map(c => c.high))
        });

        const coreBull = orbBull && cprBull && vwapBull && emaBull && stBull && adxBull && rvolPass && rsiBull;
        const coreBear = orbBear && cprBear && vwapBear && emaBear && stBear && adxBear && rvolPass && rsiBear;
        const qualified = confirmedClosedCandle && ((direction === 'CALL' && bullScore >= 85 && coreBull) || (direction === 'PUT' && bearScore >= 85 && coreBear));
        const clampedScore = Math.min(95, score);

        const signal = qualified ? {
            id: `speq_${meta.id}_${sideForLevels}_${levels.atmStrike}_${last.time}`,
            assetId: meta.id,
            symbol: meta.ocSymbol,
            symbolBase: meta.ocSymbol,
            displayName: meta.label,
            side: sideForLevels,
            optionType: sideForLevels === 'PUT' ? 'PE' : 'CE',
            strike: String(levels.atmStrike),
            lotSize: optionChain?.lotSize || meta.lotSize,
            expiry: optionChain?.expiry || '',
            spot: round2(spot),
            entry: levels.entry,
            target1: levels.target1,
            target2: levels.target2,
            sl: levels.sl,
            target1Pts: levels.target1Pts,
            target2Pts: levels.target2Pts,
            slPts: levels.slPts,
            target1Pct: levels.target1Pct,
            target2Pct: levels.target2Pct,
            slPct: levels.slPct,
            optionAtr14: levels.optionAtr14,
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
            isSpecialEquities: true,
            specialGroup: 'equities',
            specialTag: '★ SPECIAL EQUITIES'
        } : null;

        return {
            assetId: meta.id, meta, ready: true, confirmedClosedCandle, candleTimeSec: last.time,
            spot: round2(spot), score, bullScore, bearScore, direction, signal, levels, session, checks,
            indicators: { orb, cpr, vwap, ema9: round2(ema9), ema21: round2(ema21), superTrendDir: stDir, superTrendLine: round2(stLine), adx: round2(adx), rsi: round2(rsi), atr14: round2(atr14), optionAtr14: levels.optionAtr14, rvol: rvolInfo.rvol }
        };
    }

    return {
        DEFAULT_EQUITIES,
        buildStockMeta,
        selectConfirmedClosedCandles,
        computeOrb15m,
        evaluateNseSession,
        computePrecisionLevels,
        analyzeEquityConfluence
    };
});

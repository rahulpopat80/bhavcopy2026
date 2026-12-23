// =========================================================================
// Special Index — Multi-Layered Super AI Confluence Engine (5m Timeframe)
// Exclusively for SENSEX, NIFTY 50, and BANK NIFTY CE/PE Option Trading
// Pure, deterministic quantitative engine (works in Browser & Node.js)
// =========================================================================
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) {
        module.exports = api;
    }
    if (root) {
        root.SpecialIndexEngine = api;
    }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null), function () {
    'use strict';

    const IST_OFFSET_SEC = 19800; // UTC+5:30

    const SPECIAL_INDICES = [
        {
            id: 'SENSEX',
            label: 'SENSEX',
            fullName: 'BSE SENSEX',
            yahooSymbol: '^BSESN',
            ocSymbol: 'SENSEX',
            exchange: 'BSE',
            strikeStep: 100,
            lotSize: 20,
            defaultDelta: 0.54,
            typicalOptPremium: 360
        },
        {
            id: 'NIFTY',
            label: 'NIFTY 50',
            fullName: 'NSE NIFTY 50',
            yahooSymbol: '^NSEI',
            ocSymbol: 'NIFTY',
            exchange: 'NSE',
            strikeStep: 50,
            lotSize: 75,
            defaultDelta: 0.52,
            typicalOptPremium: 165
        },
        {
            id: 'BANKNIFTY',
            label: 'BANK NIFTY',
            fullName: 'NSE BANK NIFTY',
            yahooSymbol: '^NSEBANK',
            ocSymbol: 'BANKNIFTY',
            exchange: 'NSE',
            strikeStep: 100,
            lotSize: 35,
            defaultDelta: 0.55,
            typicalOptPremium: 320
        }
    ];

    const INDEX_BY_ID = Object.create(null);
    SPECIAL_INDICES.forEach(idx => { INDEX_BY_ID[idx.id] = idx; });

    function clamp(v, min, max) {
        return Math.min(max, Math.max(min, v));
    }

    function round2(v) {
        return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
    }

    function getIstParts(epochMs) {
        const ms = Number(epochMs) || Date.now();
        const shifted = new Date(ms + IST_OFFSET_SEC * 1000);
        const y = shifted.getUTCFullYear();
        const m = shifted.getUTCMonth() + 1;
        const d = shifted.getUTCDate();
        const hh = shifted.getUTCHours();
        const mm = shifted.getUTCMinutes();
        const dow = shifted.getUTCDay(); // 0=Sun..6=Sat
        const pad = n => (n < 10 ? '0' + n : String(n));
        return {
            isoDate: `${y}-${pad(m)}-${pad(d)}`,
            hh,
            mm,
            dow,
            minutesOfDay: hh * 60 + mm,
            time24: `${pad(hh)}:${pad(mm)}`
        };
    }

    function getIstDateKeyFromSec(epochSec) {
        return getIstParts(epochSec * 1000).isoDate;
    }

    function normalizeCandles(rawList) {
        if (!Array.isArray(rawList)) return [];
        const out = [];
        for (const c of rawList) {
            if (!c) continue;
            const time = Number(c.time ?? c.t ?? 0);
            const open = Number(c.open ?? c.o);
            const high = Number(c.high ?? c.h);
            const low = Number(c.low ?? c.l);
            const close = Number(c.close ?? c.c);
            const volume = Math.max(0, Number(c.volume ?? c.v ?? 0) || 0);
            if (!Number.isFinite(open) || !Number.isFinite(high) || !Number.isFinite(low) || !Number.isFinite(close)) continue;
            if (high <= 0 || low <= 0 || close <= 0) continue;
            out.push({
                time: Number.isFinite(time) && time > 0 ? time : out.length + 1,
                open,
                high: Math.max(high, open, close),
                low: Math.min(low, open, close),
                close,
                volume
            });
        }
        out.sort((a, b) => a.time - b.time);
        return out;
    }

    function computeEmaSeries(values, period) {
        const out = new Array(values.length).fill(null);
        if (values.length < period || period <= 0) return out;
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
        let gainSum = 0;
        let lossSum = 0;
        for (let i = 1; i <= period; i++) {
            const diff = closes[i] - closes[i - 1];
            if (diff >= 0) gainSum += diff;
            else lossSum -= diff;
        }
        let avgGain = gainSum / period;
        let avgLoss = lossSum / period;
        out[period] = avgLoss === 0 ? 100 : 100 - (100 / (1 + avgGain / avgLoss));
        for (let i = period + 1; i < closes.length; i++) {
            const diff = closes[i] - closes[i - 1];
            const gain = diff >= 0 ? diff : 0;
            const loss = diff < 0 ? -diff : 0;
            avgGain = (avgGain * (period - 1) + gain) / period;
            avgLoss = (avgLoss * (period - 1) + loss) / period;
            out[i] = avgLoss === 0 ? 100 : 100 - (100 / (1 + avgGain / avgLoss));
        }
        return out;
    }

    function computeTrueRange(candles) {
        const tr = new Array(candles.length).fill(0);
        for (let i = 0; i < candles.length; i++) {
            if (i === 0) {
                tr[i] = candles[i].high - candles[i].low;
            } else {
                const prevClose = candles[i - 1].close;
                tr[i] = Math.max(
                    candles[i].high - candles[i].low,
                    Math.abs(candles[i].high - prevClose),
                    Math.abs(candles[i].low - prevClose)
                );
            }
        }
        return tr;
    }

    function computeAtrSeries(candles, period = 14) {
        const out = new Array(candles.length).fill(null);
        if (candles.length < period) return out;
        const tr = computeTrueRange(candles);
        let sum = 0;
        for (let i = 0; i < period; i++) sum += tr[i];
        let atr = sum / period;
        out[period - 1] = atr;
        for (let i = period; i < candles.length; i++) {
            atr = (atr * (period - 1) + tr[i]) / period;
            out[i] = atr;
        }
        return out;
    }

    function computeAdxSeries(candles, period = 14) {
        const adx = new Array(candles.length).fill(null);
        const plusDi = new Array(candles.length).fill(null);
        const minusDi = new Array(candles.length).fill(null);
        if (candles.length < period * 2) return { adx, plusDi, minusDi };

        const tr = computeTrueRange(candles);
        const plusDm = new Array(candles.length).fill(0);
        const minusDm = new Array(candles.length).fill(0);
        for (let i = 1; i < candles.length; i++) {
            const upMove = candles[i].high - candles[i - 1].high;
            const downMove = candles[i - 1].low - candles[i].low;
            plusDm[i] = (upMove > downMove && upMove > 0) ? upMove : 0;
            minusDm[i] = (downMove > upMove && downMove > 0) ? downMove : 0;
        }

        let smTr = 0, smPlus = 0, smMinus = 0;
        for (let i = 1; i <= period; i++) {
            smTr += tr[i];
            smPlus += plusDm[i];
            smMinus += minusDm[i];
        }

        const dxArr = new Array(candles.length).fill(null);
        for (let i = period; i < candles.length; i++) {
            if (i > period) {
                smTr = smTr - (smTr / period) + tr[i];
                smPlus = smPlus - (smPlus / period) + plusDm[i];
                smMinus = smMinus - (smMinus / period) + minusDm[i];
            }
            const pdi = smTr > 0 ? (100 * smPlus) / smTr : 0;
            const mdi = smTr > 0 ? (100 * smMinus) / smTr : 0;
            plusDi[i] = pdi;
            minusDi[i] = mdi;
            const denom = pdi + mdi;
            dxArr[i] = denom > 0 ? (100 * Math.abs(pdi - mdi)) / denom : 0;
        }

        const startAdx = period * 2 - 1;
        let dxSum = 0;
        for (let i = period; i <= startAdx; i++) dxSum += dxArr[i] || 0;
        let curAdx = dxSum / period;
        adx[startAdx] = curAdx;
        for (let i = startAdx + 1; i < candles.length; i++) {
            curAdx = (curAdx * (period - 1) + (dxArr[i] || 0)) / period;
            adx[i] = curAdx;
        }
        return { adx, plusDi, minusDi };
    }

    function computeMacd(closes, fast = 12, slow = 26, signalPeriod = 9) {
        const emaFast = computeEmaSeries(closes, fast);
        const emaSlow = computeEmaSeries(closes, slow);
        const macdLine = new Array(closes.length).fill(null);
        const validMacd = [];
        const validIdx = [];
        for (let i = 0; i < closes.length; i++) {
            if (emaFast[i] !== null && emaSlow[i] !== null) {
                const v = emaFast[i] - emaSlow[i];
                macdLine[i] = v;
                validMacd.push(v);
                validIdx.push(i);
            }
        }
        const sigCompact = computeEmaSeries(validMacd, signalPeriod);
        const signalLine = new Array(closes.length).fill(null);
        const histLine = new Array(closes.length).fill(null);
        for (let j = 0; j < validIdx.length; j++) {
            const idx = validIdx[j];
            if (sigCompact[j] !== null) {
                signalLine[idx] = sigCompact[j];
                histLine[idx] = macdLine[idx] - sigCompact[j];
            }
        }
        return { macdLine, signalLine, histLine };
    }

    function computeSuperTrend(candles, period = 10, multiplier = 2) {
        const n = candles.length;
        const dir = new Array(n).fill(0);
        const line = new Array(n).fill(null);
        const atr = computeAtrSeries(candles, period);
        const finalUpper = new Array(n).fill(null);
        const finalLower = new Array(n).fill(null);

        for (let i = period - 1; i < n; i++) {
            const hl2 = (candles[i].high + candles[i].low) / 2;
            const basicUpper = hl2 + multiplier * atr[i];
            const basicLower = hl2 - multiplier * atr[i];

            if (i === period - 1) {
                finalUpper[i] = basicUpper;
                finalLower[i] = basicLower;
                dir[i] = candles[i].close >= hl2 ? 1 : -1;
                line[i] = dir[i] === 1 ? finalLower[i] : finalUpper[i];
                continue;
            }

            const prevClose = candles[i - 1].close;
            finalUpper[i] = (basicUpper < finalUpper[i - 1] || prevClose > finalUpper[i - 1])
                ? basicUpper
                : finalUpper[i - 1];
            finalLower[i] = (basicLower > finalLower[i - 1] || prevClose < finalLower[i - 1])
                ? basicLower
                : finalLower[i - 1];

            if (dir[i - 1] === 1) {
                dir[i] = candles[i].close < finalLower[i] ? -1 : 1;
            } else {
                dir[i] = candles[i].close > finalUpper[i] ? 1 : -1;
            }
            line[i] = dir[i] === 1 ? finalLower[i] : finalUpper[i];
        }
        return { dir, line };
    }

    function computeDailyCprAndPdhPdl(candles) {
        if (!candles.length) {
            return { pivot: 0, bc: 0, tc: 0, pdh: 0, pdl: 0, prevClose: 0, hasPrevDay: false };
        }
        const byDay = new Map();
        for (const c of candles) {
            const key = getIstDateKeyFromSec(c.time);
            let bucket = byDay.get(key);
            if (!bucket) {
                bucket = { high: c.high, low: c.low, close: c.close };
                byDay.set(key, bucket);
            } else {
                if (c.high > bucket.high) bucket.high = c.high;
                if (c.low < bucket.low) bucket.low = c.low;
                bucket.close = c.close;
            }
        }
        const days = Array.from(byDay.keys()).sort();
        let ref = null;
        let hasPrevDay = false;
        if (days.length >= 2) {
            ref = byDay.get(days[days.length - 2]);
            hasPrevDay = true;
        } else {
            // Single-day fallback: use earlier 60% of bars as structural reference
            const cutoff = Math.max(1, Math.floor(candles.length * 0.6));
            let h = -Infinity, l = Infinity, cl = candles[cutoff - 1].close;
            for (let i = 0; i < cutoff; i++) {
                if (candles[i].high > h) h = candles[i].high;
                if (candles[i].low < l) l = candles[i].low;
            }
            ref = { high: h, low: l, close: cl };
        }
        const pivot = (ref.high + ref.low + ref.close) / 3;
        const bcRaw = (ref.high + ref.low) / 2;
        const tcRaw = 2 * pivot - bcRaw;
        return {
            pivot: round2(pivot),
            bc: round2(Math.min(bcRaw, tcRaw)),
            tc: round2(Math.max(bcRaw, tcRaw)),
            pdh: round2(ref.high),
            pdl: round2(ref.low),
            prevClose: round2(ref.close),
            hasPrevDay
        };
    }

    function computeSessionVwap(candles) {
        if (!candles.length) return 0;
        const lastDay = getIstDateKeyFromSec(candles[candles.length - 1].time);
        const dayBars = candles.filter(c => getIstDateKeyFromSec(c.time) === lastDay);
        const bars = dayBars.length ? dayBars : candles.slice(-20);
        let pvSum = 0;
        let vSum = 0;
        let tpSum = 0;
        for (const c of bars) {
            const hlc3 = (c.high + c.low + c.close) / 3;
            tpSum += hlc3;
            if (c.volume > 0) {
                pvSum += hlc3 * c.volume;
                vSum += c.volume;
            }
        }
        return round2(vSum > 0 ? pvSum / vSum : tpSum / bars.length);
    }

    function computeRvol(candles, lookback = 20) {
        if (candles.length < 2) return { rvol: 1, mode: 'volume' };
        const last = candles[candles.length - 1];
        const prevSlice = candles.slice(Math.max(0, candles.length - 1 - lookback), candles.length - 1);
        const avgVol = prevSlice.reduce((a, c) => a + c.volume, 0) / Math.max(1, prevSlice.length);
        if (avgVol > 0 && last.volume > 0) {
            return { rvol: round2(last.volume / avgVol), mode: 'volume' };
        }
        // Index cash feeds often report volume=0; fall back transparently to bar-range activity ratio
        const lastRange = Math.max(0.01, last.high - last.low);
        const avgRange = prevSlice.reduce((a, c) => a + Math.max(0.01, c.high - c.low), 0) / Math.max(1, prevSlice.length);
        return { rvol: round2(lastRange / Math.max(0.01, avgRange)), mode: 'range_proxy' };
    }

    function evaluateIstSession(epochMs, expiryIso) {
        const ist = getIstParts(epochMs);
        const isWeekend = ist.dow === 0 || ist.dow === 6;
        const m = ist.minutesOfDay;
        const marketOpen = !isWeekend && m >= 555 && m <= 930; // 09:15 - 15:30 IST
        const inMorningWindow = !isWeekend && m >= 565 && m <= 690; // 09:25 - 11:30 IST
        const inAfternoonWindow = !isWeekend && m >= 810 && m <= 900; // 13:30 - 15:00 IST
        const isHighMomentum = inMorningWindow || inAfternoonWindow;
        const isOpeningNoise = !isWeekend && m >= 555 && m < 565;
        const isMiddayChop = !isWeekend && m > 690 && m < 810;
        const isClosingGamma = !isWeekend && m > 900 && m <= 930;

        let normalizedExpIso = '';
        if (expiryIso) {
            const raw = String(expiryIso).trim();
            if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
                normalizedExpIso = raw;
            } else {
                const parsed = Date.parse(raw);
                if (Number.isFinite(parsed)) {
                    normalizedExpIso = getIstParts(parsed).isoDate;
                }
            }
        }
        const isExpiryDay = Boolean(normalizedExpIso && normalizedExpIso === ist.isoDate);

        let windowLabel = 'Market Closed';
        let tone = 'closed';
        if (isHighMomentum) {
            windowLabel = inMorningWindow ? 'High-Momentum Window (9:25 AM – 11:30 AM IST)' : 'High-Momentum Window (1:30 PM – 3:00 PM IST)';
            tone = 'prime';
        } else if (isOpeningNoise) {
            windowLabel = 'Opening Volatility (9:15 – 9:25 AM IST)';
            tone = 'caution';
        } else if (isMiddayChop) {
            windowLabel = 'Midday Consolidation Zone (11:30 AM – 1:30 PM IST)';
            tone = 'caution';
        } else if (isClosingGamma) {
            windowLabel = 'Closing Gamma Zone (3:00 – 3:30 PM IST)';
            tone = 'caution';
        }

        return {
            istTime: ist.time24,
            istDate: ist.isoDate,
            marketOpen,
            isHighMomentum,
            isExpiryDay,
            windowLabel,
            tone,
            thetaWarning: isExpiryDay
                ? 'Expiry Day Theta Decay Warning: Option premiums erode rapidly — keep strict SL & trail profits quickly.'
                : ''
        };
    }

    function selectAtmStrike(spot, indexMeta, optionChain) {
        if (optionChain && Number.isFinite(Number(optionChain.atmStrike)) && Number(optionChain.atmStrike) > 0) {
            return Number(optionChain.atmStrike);
        }
        const step = indexMeta.strikeStep || 50;
        return Math.round(spot / step) * step;
    }

    function lookupOptionLtp(optionChain, strike, side) {
        if (!optionChain || !Array.isArray(optionChain.rows)) return 0;
        const row = optionChain.rows.find(r => Math.abs(Number(r.strike) - Number(strike)) < 0.5);
        if (!row) return 0;
        const raw = side === 'PUT'
            ? (row.pe?.ltp ?? row.PE?.ltp ?? row.peLtp ?? row.putLtp)
            : (row.ce?.ltp ?? row.CE?.ltp ?? row.ceLtp ?? row.callLtp);
        const n = Number(raw);
        return Number.isFinite(n) && n > 0 ? round2(n) : 0;
    }

    function computePrecisionLevels({ spot, atr14, side, indexMeta, optionChain, recentSwingLow, recentSwingHigh }) {
        const atmStrike = selectAtmStrike(spot, indexMeta, optionChain);
        const liveOptLtp = lookupOptionLtp(optionChain, atmStrike, side);
        const isLiveOption = liveOptLtp > 0;
        const delta = indexMeta.defaultDelta || 0.53;
        const optAtr = Math.max(12, atr14 * delta);

        // Target-1 strictly in +50 to +80 option points
        const target1Pts = Math.round(clamp(optAtr * 2.1, 50, 80));
        // Target-2 strictly in +120 to +200 option points based on ATR(14)
        const target2Pts = Math.round(clamp(optAtr * 4.2, 120, 200));

        // 0.8x ATR risk against swing structure, strictly capped for min 1:2 R:R vs Target-1
        const swingDistIdx = side === 'PUT'
            ? Math.max(0, (recentSwingHigh || spot) - spot)
            : Math.max(0, spot - (recentSwingLow || spot));
        const structRiskOpt = swingDistIdx > 0 ? Math.min(optAtr * 0.8, swingDistIdx * delta) : (optAtr * 0.8);
        const maxSlFor1To2 = Math.floor(target1Pts / 2);
        const rawSlPts = Math.round(clamp(structRiskOpt, 15, maxSlFor1To2));
        const slPts = Math.min(rawSlPts, maxSlFor1To2);

        const entry = isLiveOption
            ? liveOptLtp
            : round2(Math.max(slPts + 25, indexMeta.typicalOptPremium || 180));
        const target1 = round2(entry + target1Pts);
        const target2 = round2(entry + target2Pts);
        const sl = Math.max(1, Math.round(entry - slPts));
        const effectiveRisk = Math.max(1, entry - sl);
        const rrRatio1 = round2(target1Pts / effectiveRisk);
        const rrRatio2 = round2(target2Pts / effectiveRisk);

        return {
            atmStrike,
            entry,
            target1,
            target2,
            sl,
            target1Pts,
            target2Pts,
            slPts: Math.round(effectiveRisk),
            rrRatio1,
            rrRatio2,
            isLiveOption
        };
    }

    function selectConfirmedClosedCandles(rawCandles, nowMs, barIntervalSec = 300) {
        if (!Array.isArray(rawCandles) || rawCandles.length < 2) return rawCandles || [];
        const last = rawCandles[rawCandles.length - 1];
        const lastStartMs = Number(last?.time) * 1000;
        const lastCloseMs = lastStartMs + barIntervalSec * 1000;
        // Drop the trailing candle ONLY when it is actively forming right now (prevent mid-candle tick noise)
        if (Number.isFinite(lastStartMs) && nowMs >= lastStartMs && nowMs < lastCloseMs) {
            return rawCandles.slice(0, -1);
        }
        return rawCandles;
    }

    function analyzeIndexConfluence(input) {
        const meta = INDEX_BY_ID[String(input?.indexId || 'NIFTY').toUpperCase()] || SPECIAL_INDICES[1];
        const candles = normalizeCandles(input?.candles || []);
        const optionChain = input?.optionChain || null;
        const nowMs = Number(input?.nowMs) || Date.now();
        const expiryIso = optionChain?.expiry || input?.expiryIso || '';
        const session = evaluateIstSession(nowMs, expiryIso);
        const closedCandles = selectConfirmedClosedCandles(candles, nowMs, 300);
        const evalCandles = closedCandles.length >= 35 ? closedCandles : candles;
        const confirmedClosedCandle = closedCandles.length !== candles.length || (() => {
            if (!candles.length) return false;
            const lastMs = Number(candles[candles.length - 1]?.time) * 1000;
            return !Number.isFinite(lastMs) || nowMs >= lastMs + 300 * 1000 || nowMs < lastMs;
        })();

        if (candles.length < 35) {
            const spot = Number(optionChain?.spotPrice || candles[candles.length - 1]?.close || 0);
            return {
                indexId: meta.id,
                meta,
                ready: false,
                reason: `Waiting for 5m candles (${candles.length}/35 loaded)`,
                spot: round2(spot),
                score: 0,
                bullScore: 0,
                bearScore: 0,
                direction: 'NEUTRAL',
                signal: null,
                session,
                checks: [],
                indicators: {}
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
        const { dir: stDirArr, line: stLineArr } = computeSuperTrend(evalCandles, 10, 2);
        const cpr = computeDailyCprAndPdhPdl(evalCandles);
        const vwap = computeSessionVwap(evalCandles);
        const rvolInfo = computeRvol(evalCandles, 20);

        const ema9 = ema9Arr[n - 1] ?? spot;
        const ema21 = ema21Arr[n - 1] ?? spot;
        const rsi = rsiArr[n - 1] ?? 50;
        const atr14 = atrArr[n - 1] ?? Math.max(10, spot * 0.0025);
        const adx = adxArr[n - 1] ?? 0;
        const plusDi = pdiArr[n - 1] ?? 0;
        const minusDi = mdiArr[n - 1] ?? 0;
        const macdHist = histLine[n - 1] ?? 0;
        const prevMacdHist = histLine[n - 2] ?? 0;
        const stDir = stDirArr[n - 1] ?? 0;
        const stLine = stLineArr[n - 1] ?? spot;

        // Weighted indicator evaluation (Total = 100%)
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
        const adxPass = adx > 25;
        const adxBull = adxPass && plusDi >= minusDi;
        const adxBear = adxPass && minusDi > plusDi;
        const rvolPass = rvolInfo.rvol >= 1.8;
        const rsiBull = rsi > 60;
        const rsiBear = rsi < 40;
        const sessionPass = session.isHighMomentum;

        const weights = {
            cpr: 14,
            vwap: 12,
            ema: 12,
            st: 14,
            macd: 10,
            adx: 12,
            rvol: 10,
            rsi: 10,
            session: 6
        };

        const bullScore =
            (cprBull ? weights.cpr : 0) +
            (vwapBull ? weights.vwap : 0) +
            (emaBull ? weights.ema : 0) +
            (stBull ? weights.st : 0) +
            (macdBull ? weights.macd : 0) +
            (adxBull ? weights.adx : 0) +
            (rvolPass ? weights.rvol : 0) +
            (rsiBull ? weights.rsi : 0) +
            (sessionPass ? weights.session : 0);

        const bearScore =
            (cprBear ? weights.cpr : 0) +
            (vwapBear ? weights.vwap : 0) +
            (emaBear ? weights.ema : 0) +
            (stBear ? weights.st : 0) +
            (macdBear ? weights.macd : 0) +
            (adxBear ? weights.adx : 0) +
            (rvolPass ? weights.rvol : 0) +
            (rsiBear ? weights.rsi : 0) +
            (sessionPass ? weights.session : 0);

        const direction = bullScore > bearScore ? 'CALL' : (bearScore > bullScore ? 'PUT' : 'NEUTRAL');
        const score = Math.max(bullScore, bearScore);

        const swingSlice = evalCandles.slice(Math.max(0, n - 6));
        const recentSwingLow = Math.min(...swingSlice.map(c => c.low));
        const recentSwingHigh = Math.max(...swingSlice.map(c => c.high));

        const isBullChecks = direction !== 'PUT';
        const checks = [
            {
                key: 'cpr',
                label: 'CPR & PDH/PDL',
                weight: weights.cpr,
                pass: isBullChecks ? cprBull : cprBear,
                value: `P:${Math.round(cpr.pivot)} TC:${Math.round(cpr.tc)} BC:${Math.round(cpr.bc)}`
            },
            {
                key: 'vwap',
                label: 'VWAP (hlc3)',
                weight: weights.vwap,
                pass: isBullChecks ? vwapBull : vwapBear,
                value: `${round2(vwap)}`
            },
            {
                key: 'ema',
                label: 'EMA 9 / 21',
                weight: weights.ema,
                pass: isBullChecks ? emaBull : emaBear,
                value: `${round2(ema9)} / ${round2(ema21)}`
            },
            {
                key: 'st',
                label: 'SuperTrend (10,2)',
                weight: weights.st,
                pass: isBullChecks ? stBull : stBear,
                value: stDir === 1 ? `BULL (${round2(stLine)})` : `BEAR (${round2(stLine)})`
            },
            {
                key: 'macd',
                label: 'MACD (12,26,9)',
                weight: weights.macd,
                pass: isBullChecks ? macdBull : macdBear,
                value: `${round2(macdHist)} (prev ${round2(prevMacdHist)})`
            },
            {
                key: 'adx',
                label: 'ADX (14) > 25',
                weight: weights.adx,
                pass: isBullChecks ? adxBull : adxBear,
                value: `${round2(adx)} (+DI ${round2(plusDi)} / -DI ${round2(minusDi)})`
            },
            {
                key: 'rvol',
                label: `RVOL ≥ 1.8x`,
                weight: weights.rvol,
                pass: rvolPass,
                value: `${rvolInfo.rvol}x${rvolInfo.mode === 'range_proxy' ? '*' : ''}`
            },
            {
                key: 'rsi',
                label: isBullChecks ? 'RSI (14) > 60' : 'RSI (14) < 40',
                weight: weights.rsi,
                pass: isBullChecks ? rsiBull : rsiBear,
                value: `${round2(rsi)}`
            },
            {
                key: 'session',
                label: 'IST Prime Window',
                weight: weights.session,
                pass: sessionPass,
                value: session.istTime
            }
        ];

        const sideForLevels = direction === 'PUT' ? 'PUT' : 'CALL';
        const levels = computePrecisionLevels({
            spot,
            atr14,
            side: sideForLevels,
            indexMeta: meta,
            optionChain,
            recentSwingLow,
            recentSwingHigh
        });

        // STRICT >= 85% CONFLUENCE GATE ON CONFIRMED 5M CANDLE CLOSE
        // Requires CPR + VWAP + 9/21 EMA + SuperTrend + ADX > 25 + RVOL >= 1.8x + RSI momentum zone
        const coreBullPass = cprBull && vwapBull && emaBull && stBull && adxBull && rvolPass && rsiBull;
        const coreBearPass = cprBear && vwapBear && emaBear && stBear && adxBear && rvolPass && rsiBear;
        const strictCallQualified = confirmedClosedCandle && direction === 'CALL' && bullScore >= 85 && coreBullPass;
        const strictPutQualified = confirmedClosedCandle && direction === 'PUT' && bearScore >= 85 && coreBearPass;
        const signal = (strictCallQualified || strictPutQualified)
            ? {
                id: `spidx_${meta.id}_${sideForLevels}_${levels.atmStrike}_${last.time}`,
                indexId: meta.id,
                symbol: meta.ocSymbol,
                symbolBase: meta.label.replace(/\s+/g, ''),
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
                chancePct: score,
                confluenceScore: score,
                adx: round2(adx),
                rsi: round2(rsi),
                rvol: rvolInfo.rvol,
                atr14: round2(atr14),
                interval: '5m',
                signalTimeSec: last.time,
                candleTimeSec: last.time,
                confirmedClosedCandle: true,
                createdMs: nowMs,
                isSpecialIndex: true,
                specialTag: '★ SPECIAL INDEX',
                expiryWarning: session.isExpiryDay
            }
            : null;

        return {
            indexId: meta.id,
            meta,
            ready: true,
            confirmedClosedCandle,
            candleTimeSec: last.time,
            spot: round2(spot),
            score,
            bullScore,
            bearScore,
            direction,
            signal,
            levels,
            session,
            checks,
            indicators: {
                cpr,
                vwap,
                ema9: round2(ema9),
                ema21: round2(ema21),
                superTrendDir: stDir,
                superTrendLine: round2(stLine),
                macdHist: round2(macdHist),
                prevMacdHist: round2(prevMacdHist),
                adx: round2(adx),
                plusDi: round2(plusDi),
                minusDi: round2(minusDi),
                rsi: round2(rsi),
                atr14: round2(atr14),
                rvol: rvolInfo.rvol,
                rvolMode: rvolInfo.mode
            }
        };
    }

    return {
        SPECIAL_INDICES,
        computeEmaSeries,
        computeRsiSeries,
        computeAtrSeries,
        computeAdxSeries,
        computeMacd,
        computeSuperTrend,
        computeDailyCprAndPdhPdl,
        computeSessionVwap,
        computeRvol,
        evaluateIstSession,
        selectAtmStrike,
        selectConfirmedClosedCandles,
        computePrecisionLevels,
        analyzeIndexConfluence
    };
});

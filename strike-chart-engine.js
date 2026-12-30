// =========================================================================
// Strike Chart Pure Logic Engine
// Converts real underlying OHLCV candles into exact CE/PE strike-rate
// option premium candles (Black-Scholes anchored to real option LTP/IV)
// and computes VWAP, EMA 5/9/13/21, SuperTrend (7,2 / 7,1.5) + UP/DOWN
// arrow markers, 15-Min ORB, Volume 20-SMA, and RSI(14).
// Pure UMD module: works in browser (window.StrikeChartEngine) & Node tests.
// =========================================================================
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.StrikeChartEngine = factory();
    }
}(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const IST_OFFSET_SEC = 5.5 * 3600;
    const MONTHS = {
        JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5,
        JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11
    };

    function round2(n) {
        const v = Number(n);
        if (!Number.isFinite(v)) return 0;
        return Math.round(v * 100) / 100;
    }

    function mapSignalToYahooSymbol(rawSymbol, segment) {
        const s = String(rawSymbol || '').trim().toUpperCase();
        const seg = String(segment || '').trim().toUpperCase();
        if (!s) return 'NIFTY';
        if (s === 'NIFTY' || s === 'NIFTY 50' || s === 'NIFTY50' || s === '^NSEI') return 'NIFTY';
        if (s === 'BANKNIFTY' || s === 'BANK NIFTY' || s === '^NSEBANK') return 'BANKNIFTY';
        if (s === 'SENSEX' || s === 'BSE SENSEX' || s === '^BSESN') return 'SENSEX';
        if (s === 'GOLDM' || s === 'GOLDM_INR' || s === 'GOLD MINI' || s === 'GOLDMINI') return 'GOLDM_INR';
        if (s === 'SILVERM' || s === 'SILVERM_INR' || s === 'SILVER MINI' || s === 'SILVERMINI') return 'SILVERM_INR';
        if (s === 'GOLD' || s === 'GOLD_INR') return 'GOLD_INR';
        if (s === 'SILVER' || s === 'SILVER_INR') return 'SILVER_INR';
        if (s === 'TATAMOTORS' || s === 'TATAMOTORS.NS') return 'TMPV.NS';
        if (seg === 'MCX' && !s.endsWith('_INR')) return `${s}_INR`;
        return s.replace(/\.NS$/i, '').replace(/\.BO$/i, '');
    }

    function parseExpiryToMs(expiryTag) {
        const raw = String(expiryTag || '').trim().toUpperCase();
        if (!raw) return NaN;
        const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (iso) {
            return Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]), 10, 0, 0);
        }
        const tag = raw.match(/^(\d{2})([A-Z]{3})(\d{4})$/);
        if (tag && MONTHS[tag[2]] !== undefined) {
            return Date.UTC(Number(tag[3]), MONTHS[tag[2]], Number(tag[1]), 10, 0, 0);
        }
        return NaN;
    }

    function estimateTimeToExpiryYears(expiryTag, refMs) {
        const nowMs = Number.isFinite(Number(refMs)) ? Number(refMs) : Date.now();
        const expMs = parseExpiryToMs(expiryTag);
        if (!Number.isFinite(expMs)) return 7 / 365;
        const diffDays = (expMs - nowMs) / (24 * 3600 * 1000);
        // Clamp to a realistic positive window so near-expiry/expired contracts remain smooth
        return Math.max(0.4, Math.min(90, diffDays)) / 365;
    }

    // Standard normal CDF (Abramowitz & Stegun approximation)
    function normCdf(x) {
        const t = 1 / (1 + 0.2316419 * Math.abs(x));
        const d = 0.3989422804014327 * Math.exp(-x * x / 2);
        const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
        return x >= 0 ? 1 - p : p;
    }

    function blackScholesPrice(spot, strike, T, r, sigma, optionType) {
        const S = Math.max(0.01, Number(spot) || 0);
        const K = Math.max(0.01, Number(strike) || 0);
        const t = Math.max(1 / (365 * 24), Number(T) || (1 / 365));
        const sig = Math.max(0.05, Math.min(2.5, Number(sigma) || 0.22));
        const isPut = String(optionType || 'CE').toUpperCase() === 'PE';
        const sqrtT = Math.sqrt(t);
        const d1 = (Math.log(S / K) + (r + 0.5 * sig * sig) * t) / (sig * sqrtT);
        const d2 = d1 - sig * sqrtT;
        const price = isPut
            ? K * Math.exp(-r * t) * normCdf(-d2) - S * normCdf(-d1)
            : S * normCdf(d1) - K * Math.exp(-r * t) * normCdf(d2);
        return Math.max(0.05, price);
    }

    function impliedVolatility(spot, strike, T, r, targetPrice, optionType) {
        const S = Number(spot) || 0;
        const K = Number(strike) || 0;
        const target = Number(targetPrice) || 0;
        if (S <= 0 || K <= 0 || target <= 0.05) return 0.22;
        const isPut = String(optionType || 'CE').toUpperCase() === 'PE';
        const intrinsic = isPut ? Math.max(0, K - S) : Math.max(0, S - K);
        const clampedTarget = Math.max(target, intrinsic + 0.05);
        let lo = 0.05;
        let hi = 2.0;
        for (let i = 0; i < 32; i++) {
            const mid = (lo + hi) * 0.5;
            const p = blackScholesPrice(S, K, T, r, mid, optionType);
            if (p < clampedTarget) lo = mid;
            else hi = mid;
        }
        return Math.max(0.08, Math.min(1.6, (lo + hi) * 0.5));
    }

    /**
     * Converts real underlying OHLCV candles into CE/PE strike-rate option candles
     * anchored to the real contract's live LTP (or entry price) and real IV.
     */
    function deriveOptionCandles(spotCandles, opts) {
        if (!Array.isArray(spotCandles) || spotCandles.length === 0) return [];
        const cfg = opts || {};
        const strike = Number(cfg.strike) || 0;
        const optionType = String(cfg.optionType || 'CE').toUpperCase() === 'PE' ? 'PE' : 'CE';
        const isPut = optionType === 'PE';
        const anchorLtp = Number(cfg.liveLtp) > 0 ? Number(cfg.liveLtp) : (Number(cfg.entry) > 0 ? Number(cfg.entry) : 0);
        const lastSpot = spotCandles[spotCandles.length - 1];
        const refSpot = Number(lastSpot.close) || strike || 100;
        const effectiveStrike = strike > 0 ? strike : refSpot;
        const r = 0.065;
        const baseT = estimateTimeToExpiryYears(cfg.expiryTag, lastSpot.time * 1000);
        const rawIv = Number(cfg.iv);
        let sigma = (Number.isFinite(rawIv) && rawIv > 2 && rawIv < 200)
            ? rawIv / 100
            : (anchorLtp > 0 ? impliedVolatility(refSpot, effectiveStrike, baseT, r, anchorLtp, optionType) : 0.22);

        const lastTime = lastSpot.time;
        const rawBsSeries = spotCandles.map(c => {
            const dtYears = Math.max(0, (lastTime - c.time) / (365 * 24 * 3600));
            const candleT = Math.max(baseT, baseT + dtYears);
            const o = blackScholesPrice(c.open, effectiveStrike, candleT, r, sigma, optionType);
            const cl = blackScholesPrice(c.close, effectiveStrike, candleT, r, sigma, optionType);
            const hSpot = blackScholesPrice(c.high, effectiveStrike, candleT, r, sigma, optionType);
            const lSpot = blackScholesPrice(c.low, effectiveStrike, candleT, r, sigma, optionType);
            // For PUTs, spot high maps to option low and spot low maps to option high
            const hiRaw = isPut ? Math.max(o, cl, lSpot, hSpot) : Math.max(o, cl, hSpot, lSpot);
            const loRaw = isPut ? Math.min(o, cl, hSpot, lSpot) : Math.min(o, cl, lSpot, hSpot);
            return {
                time: c.time,
                open: o,
                high: hiRaw,
                low: loRaw,
                close: cl,
                volume: Math.max(0, Number(c.volume) || 0)
            };
        });

        // Anchor the last bar close smoothly onto the exact real option LTP if available
        const rawLastClose = rawBsSeries[rawBsSeries.length - 1].close;
        const scale = (anchorLtp > 0 && rawLastClose > 0.05)
            ? Math.max(0.25, Math.min(4.0, anchorLtp / rawLastClose))
            : 1;

        const out = rawBsSeries.map((b, idx) => {
            const isLast = idx === rawBsSeries.length - 1;
            const o = Math.max(0.05, round2(b.open * scale));
            const cl = isLast && anchorLtp > 0 ? Math.max(0.05, round2(anchorLtp)) : Math.max(0.05, round2(b.close * scale));
            const hi = Math.max(o, cl, Math.max(0.05, round2(b.high * scale)));
            const lo = Math.max(0.05, Math.min(o, cl, round2(b.low * scale)));
            return {
                time: b.time,
                open: o,
                high: round2(hi),
                low: round2(lo),
                close: cl,
                volume: b.volume
            };
        });
        return out;
    }

    function getIstDayKey(unixSec) {
        const d = new Date((Number(unixSec) + IST_OFFSET_SEC) * 1000);
        return d.toISOString().slice(0, 10);
    }

    function computeEma(values, period) {
        const p = Math.max(1, Math.round(Number(period) || 9));
        const out = new Array(values.length).fill(null);
        if (values.length < p) return out;
        let sum = 0;
        for (let i = 0; i < p; i++) sum += Number(values[i]) || 0;
        let ema = sum / p;
        out[p - 1] = round2(ema);
        const k = 2 / (p + 1);
        for (let i = p; i < values.length; i++) {
            ema = (Number(values[i]) - ema) * k + ema;
            out[i] = round2(ema);
        }
        return out;
    }

    function computeSma(values, period) {
        const p = Math.max(1, Math.round(Number(period) || 20));
        const out = new Array(values.length).fill(null);
        let sum = 0;
        for (let i = 0; i < values.length; i++) {
            sum += Number(values[i]) || 0;
            if (i >= p) sum -= Number(values[i - p]) || 0;
            if (i >= p - 1) out[i] = round2(sum / p);
        }
        return out;
    }

    function computeVwap(candles) {
        const out = new Array(candles.length).fill(null);
        let lastDay = '';
        let cumPV = 0;
        let cumV = 0;
        for (let i = 0; i < candles.length; i++) {
            const c = candles[i];
            const dayKey = getIstDayKey(c.time);
            if (dayKey !== lastDay) {
                lastDay = dayKey;
                cumPV = 0;
                cumV = 0;
            }
            const typical = (c.high + c.low + c.close) / 3;
            const vol = Math.max(1, Number(c.volume) || 0);
            cumPV += typical * vol;
            cumV += vol;
            out[i] = round2(cumPV / cumV);
        }
        return out;
    }

    function computeRsi(closes, period = 14) {
        const p = Math.max(2, Math.round(Number(period) || 14));
        const out = new Array(closes.length).fill(null);
        if (closes.length <= p) return out;
        let avgGain = 0;
        let avgLoss = 0;
        for (let i = 1; i <= p; i++) {
            const diff = closes[i] - closes[i - 1];
            if (diff >= 0) avgGain += diff;
            else avgLoss += Math.abs(diff);
        }
        avgGain /= p;
        avgLoss /= p;
        out[p] = avgLoss === 0 ? 100 : round2(100 - 100 / (1 + avgGain / avgLoss));
        for (let i = p + 1; i < closes.length; i++) {
            const diff = closes[i] - closes[i - 1];
            const gain = diff > 0 ? diff : 0;
            const loss = diff < 0 ? Math.abs(diff) : 0;
            avgGain = (avgGain * (p - 1) + gain) / p;
            avgLoss = (avgLoss * (p - 1) + loss) / p;
            out[i] = avgLoss === 0 ? 100 : round2(100 - 100 / (1 + avgGain / avgLoss));
        }
        return out;
    }

    function computeSupertrend(candles, length = 7, multiplier = 2) {
        const n = candles.length;
        const line = new Array(n).fill(null);
        const dir = new Array(n).fill(1);
        const signals = [];
        if (n === 0) return { line, dir, signals };

        const len = Math.max(2, Math.round(Number(length) || 7));
        const mult = Math.max(0.5, Number(multiplier) || 2);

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

        const atr = new Array(n).fill(null);
        let sumTr = 0;
        for (let i = 0; i < n; i++) {
            if (i < len) {
                sumTr += tr[i];
                if (i === len - 1) atr[i] = sumTr / len;
            } else {
                atr[i] = (atr[i - 1] * (len - 1) + tr[i]) / len;
            }
        }

        let prevFinalUpper = null;
        let prevFinalLower = null;
        let prevDir = 1;

        for (let i = 0; i < n; i++) {
            if (atr[i] === null) continue;
            const c = candles[i];
            const hl2 = (c.high + c.low) * 0.5;
            const basicUpper = hl2 + mult * atr[i];
            const basicLower = hl2 - mult * atr[i];

            let finalUpper = basicUpper;
            let finalLower = basicLower;
            if (prevFinalUpper !== null) {
                const prevClose = candles[i - 1].close;
                finalUpper = (basicUpper < prevFinalUpper || prevClose > prevFinalUpper) ? basicUpper : prevFinalUpper;
                finalLower = (basicLower > prevFinalLower || prevClose < prevFinalLower) ? basicLower : prevFinalLower;
            }

            let curDir = prevDir;
            if (prevFinalUpper === null) {
                curDir = c.close >= hl2 ? 1 : -1;
            } else if (prevDir === -1 && c.close > finalUpper) {
                curDir = 1;
            } else if (prevDir === 1 && c.close < finalLower) {
                curDir = -1;
            }

            line[i] = round2(curDir === 1 ? finalLower : finalUpper);
            dir[i] = curDir;

            if (prevFinalUpper !== null && curDir !== prevDir) {
                signals.push({
                    index: i,
                    time: c.time,
                    type: curDir === 1 ? 'BUY' : 'SELL',
                    price: round2(c.close)
                });
            }

            prevFinalUpper = finalUpper;
            prevFinalLower = finalLower;
            prevDir = curDir;
        }

        return { line, dir, signals };
    }

    function computeOrbLevels(candles) {
        if (!Array.isArray(candles) || candles.length === 0) {
            return { high: null, low: null, dayKey: '' };
        }
        const lastDay = getIstDayKey(candles[candles.length - 1].time);
        const sessionBars = candles.filter(c => getIstDayKey(c.time) === lastDay);
        const orbBars = sessionBars.slice(0, Math.min(3, sessionBars.length));
        if (!orbBars.length) return { high: null, low: null, dayKey: lastDay };
        let high = -Infinity;
        let low = Infinity;
        for (const b of orbBars) {
            if (b.high > high) high = b.high;
            if (b.low < low) low = b.low;
        }
        return {
            high: Number.isFinite(high) ? round2(high) : null,
            low: Number.isFinite(low) ? round2(low) : null,
            dayKey: lastDay
        };
    }

    function computeAllIndicators(candles, opts) {
        const cfg = opts || {};
        const stLength = Number(cfg.stLength) || 7;
        const stMult = Number(cfg.stMultiplier) || (cfg.isIntraday ? 1.5 : 2);
        const closes = candles.map(c => Number(c.close) || 0);
        const volumes = candles.map(c => Number(c.volume) || 0);
        const supertrend = computeSupertrend(candles, stLength, stMult);
        return {
            stLength,
            stMult,
            ema5: computeEma(closes, 5),
            ema9: computeEma(closes, 9),
            ema13: computeEma(closes, 13),
            ema21: computeEma(closes, 21),
            vwap: computeVwap(candles),
            supertrend,
            orb: computeOrbLevels(candles),
            volSma20: computeSma(volumes, 20),
            rsi14: computeRsi(closes, 14)
        };
    }

    function buildSupertrendArrowMarkers(signals, opts) {
        if (!Array.isArray(signals) || signals.length === 0) return [];
        const cfg = opts || {};
        const upColor = cfg.upColor || '#22c55e';
        const downColor = cfg.downColor || '#ef4444';
        const showLabels = cfg.showLabels === true;
        const seen = new Set();
        const markers = [];
        const sorted = [...signals].sort((a, b) => (Number(a.time) || 0) - (Number(b.time) || 0));
        for (const s of sorted) {
            const t = Number(s.time);
            if (!Number.isFinite(t) || seen.has(t)) continue;
            seen.add(t);
            const isBuy = String(s.type || '').toUpperCase() === 'BUY';
            markers.push({
                time: t,
                position: isBuy ? 'belowBar' : 'aboveBar',
                color: isBuy ? upColor : downColor,
                shape: isBuy ? 'arrowUp' : 'arrowDown',
                size: 2,
                text: showLabels ? (isBuy ? '▲' : '▼') : ''
            });
        }
        return markers;
    }

    function formatIstDateParts(unixSec) {
        const s = Number(unixSec);
        if (!Number.isFinite(s) || s <= 0) return { dateText: '', timeOnlyText: '', fullText: '' };
        const d = new Date((s + IST_OFFSET_SEC) * 1000);
        const day = String(d.getUTCDate()).padStart(2, '0');
        const monNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        const mon = monNames[d.getUTCMonth()] || '';
        const yr = d.getUTCFullYear();
        const h24 = d.getUTCHours();
        const ampm = h24 >= 12 ? 'PM' : 'AM';
        const h12 = String(h24 % 12 || 12).padStart(2, '0');
        const mm = String(d.getUTCMinutes()).padStart(2, '0');
        const hh24 = String(h24).padStart(2, '0');
        return {
            dateText: `${day} ${mon} ${yr}`,
            timeOnlyText: `${h12}:${mm} ${ampm}`,
            fullText: `${day} ${mon} ${hh24}:${mm}`
        };
    }

    function formatIstShortTime(unixSec) {
        return formatIstDateParts(unixSec).fullText;
    }

    function formatElapsedLabel(diffMs) {
        const ms = Number(diffMs);
        if (!Number.isFinite(ms) || ms < 0) return '';
        const totalMin = Math.round(ms / 60000);
        if (totalMin < 1) return '<1 Min';
        if (totalMin < 60) return `${totalMin} Min`;
        const hrs = Math.floor(totalMin / 60);
        const rem = totalMin % 60;
        return rem > 0 ? `${hrs} H ${rem} M` : `${hrs} H`;
    }

    function findClosestBarIndex(candles, targetSec) {
        if (!candles.length) return -1;
        if (!Number.isFinite(targetSec)) return 0;
        if (targetSec <= candles[0].time) return 0;
        if (targetSec >= candles[candles.length - 1].time) return candles.length - 1;
        let idx = 0;
        for (let i = 0; i < candles.length; i++) {
            if (candles[i].time <= targetSec) idx = i;
            else break;
        }
        return idx;
    }

    /**
     * Resolves which candle created the trade entry and which candle hit Target-1,
     * Target-2, Stop-Loss, or Auto Square-Off so the fullscreen chart can draw
     * anchored dots, connecting lines, and draggable suggestion boxes.
     */
    function resolveTradeMarkers(candles, signal, opts) {
        if (!Array.isArray(candles) || candles.length === 0 || !signal) return null;
        const cfg = opts || {};
        const isSpot = cfg.mode === 'spot';
        const hasEntryOverride = Number.isInteger(cfg.entryBarIdxOverride) && cfg.entryBarIdxOverride >= 0 && cfg.entryBarIdxOverride < candles.length;
        const hasExitOverride = Number.isInteger(cfg.exitBarIdxOverride) && cfg.exitBarIdxOverride >= 0 && cfg.exitBarIdxOverride < candles.length;

        const entryMs = Number(signal.timestampMs || signal.createdAtMs || signal.createdMs || signal.createdAt);
        const entrySec = Number.isFinite(entryMs) && entryMs > 0 ? Math.floor(entryMs / 1000) : NaN;
        const entryIdx = hasEntryOverride
            ? cfg.entryBarIdxOverride
            : (Number.isFinite(entrySec)
                ? findClosestBarIndex(candles, entrySec)
                : Math.max(0, Math.floor(candles.length * 0.25)));
        const entryBar = candles[entryIdx];
        const rawEntryPrice = Number(signal.entry);
        const entryDisplayPrice = hasEntryOverride
            ? round2(entryBar.close)
            : (rawEntryPrice > 0 ? round2(rawEntryPrice) : round2(entryBar.close));
        // Keep dot visibly attached to the candle even if signal entry differs from derived curve
        const entryAnchorPrice = (isSpot || hasEntryOverride)
            ? round2(entryBar.close)
            : (rawEntryPrice > 0 && rawEntryPrice >= entryBar.low * 0.85 && rawEntryPrice <= entryBar.high * 1.15
                ? round2(rawEntryPrice)
                : round2(entryBar.close));

        const entryDt = formatIstDateParts((!hasEntryOverride && Number.isFinite(entrySec)) ? entrySec : entryBar.time);
        const entry = {
            index: entryIdx,
            time: entryBar.time,
            price: entryAnchorPrice,
            displayPrice: entryDisplayPrice,
            candleClose: round2(entryBar.close),
            label: 'ENTRY CREATED',
            dateText: entryDt.dateText,
            timeOnlyText: entryDt.timeOnlyText,
            timeText: entryDt.fullText,
            priceText: `₹${entryDisplayPrice.toFixed(2)}`,
            isMoved: hasEntryOverride
        };

        const status = String(signal.status || 'OPEN').toUpperCase().trim();
        const isT2 = status.includes('TGT_2') || status.includes('TGT 2') || status.includes('TARGET 2') || status === 'TARGET_2_HIT';
        const isT1 = !isT2 && (status.includes('TGT_1') || status.includes('TGT 1') || status.includes('TARGET 1') || status === 'TARGET_1_HIT');
        const isSl = status.includes('SL_HIT') || status.includes('SL HIT') || status === 'STOP_LOSS_HIT' || status === 'SL';
        const isSq = status.includes('AUTO_SQ') || status.includes('SQ_OFF') || status.includes('SQUARED') || status.includes('EOD');

        if (!isT2 && !isT1 && !isSl && !isSq && !hasExitOverride) {
            const lastBar = candles[candles.length - 1];
            const openElapsedMs = (Number.isFinite(entryMs) && lastBar.time * 1000 > entryMs)
                ? (lastBar.time * 1000 - entryMs)
                : Math.max(0, (lastBar.time - entryBar.time) * 1000);
            entry.durationText = formatElapsedLabel(openElapsedMs);
            return { entry, exit: null, tone: 'open', color: '#f59e0b' };
        }

        const t1 = Number(signal.target1);
        const t2 = Number(signal.target2);
        const sl = Number(signal.sl);
        const settledMs = Number(signal.settledAtMs || signal.closedAtMs || signal.closedAt);
        const settledSec = Number.isFinite(settledMs) && settledMs > 0 ? Math.floor(settledMs / 1000) : NaN;

        let exitIdx = -1;
        if (hasExitOverride) {
            exitIdx = cfg.exitBarIdxOverride;
        } else {
            if (Number.isFinite(settledSec) && (!Number.isFinite(entrySec) || settledSec >= entrySec)) {
                exitIdx = findClosestBarIndex(candles, settledSec);
            }
            if (exitIdx < 0 && !isSpot) {
                for (let i = entryIdx; i < candles.length; i++) {
                    const b = candles[i];
                    if (isT2 && t2 > 0 && b.high >= t2) { exitIdx = i; break; }
                    if (isT1 && t1 > 0 && b.high >= t1) { exitIdx = i; break; }
                    if (isSl && sl > 0 && b.low <= sl) { exitIdx = i; break; }
                }
            }
            if (exitIdx < 0) exitIdx = candles.length - 1;
            if (exitIdx < entryIdx) exitIdx = entryIdx;
        }

        const exitBar = candles[exitIdx];
        let label = 'TARGET HIT';
        let tone = 'win';
        let color = '#22c55e';
        let targetDisplay = exitBar.close;
        let preferredAnchor = exitBar.close;

        if (isT2) {
            label = 'TARGET-2 HIT';
            tone = 'win';
            color = '#22c55e';
            targetDisplay = t2 > 0 ? t2 : exitBar.high;
            preferredAnchor = exitBar.high;
        } else if (isT1) {
            label = 'TARGET-1 HIT';
            tone = 'win';
            color = '#22c55e';
            targetDisplay = t1 > 0 ? t1 : exitBar.high;
            preferredAnchor = exitBar.high;
        } else if (isSl) {
            label = 'STOP LOSS HIT';
            tone = 'loss';
            color = '#ef4444';
            targetDisplay = sl > 0 ? sl : exitBar.low;
            preferredAnchor = exitBar.low;
        } else if (isSq) {
            label = 'AUTO SQ-OFF';
            tone = 'sqoff';
            color = '#f59e0b';
            targetDisplay = Number(signal.liveLtp) > 0 ? Number(signal.liveLtp) : exitBar.close;
            preferredAnchor = exitBar.close;
        } else {
            label = 'CHECKPOINT';
            tone = exitBar.close >= entryBar.close ? 'win' : 'loss';
            color = tone === 'win' ? '#22c55e' : '#ef4444';
            targetDisplay = exitBar.close;
            preferredAnchor = exitBar.close;
        }

        const exitDisplayPrice = hasExitOverride ? round2(exitBar.close) : round2(targetDisplay);
        const exitAnchorPrice = (isSpot || hasExitOverride)
            ? round2(preferredAnchor)
            : (targetDisplay > 0 && targetDisplay >= exitBar.low * 0.85 && targetDisplay <= exitBar.high * 1.15
                ? round2(targetDisplay)
                : round2(preferredAnchor));

        const durMs = (!hasEntryOverride && !hasExitOverride && Number.isFinite(entryMs) && Number.isFinite(settledMs) && settledMs > entryMs)
            ? (settledMs - entryMs)
            : Math.abs((exitBar.time - entryBar.time) * 1000);

        const exitDt = formatIstDateParts((!hasExitOverride && Number.isFinite(settledSec)) ? settledSec : exitBar.time);
        const exit = {
            index: exitIdx,
            time: exitBar.time,
            price: exitAnchorPrice,
            displayPrice: exitDisplayPrice,
            candleClose: round2(exitBar.close),
            status,
            label,
            tone,
            color,
            dateText: exitDt.dateText,
            timeOnlyText: exitDt.timeOnlyText,
            timeText: exitDt.fullText,
            priceText: `₹${exitDisplayPrice.toFixed(2)}`,
            durationText: formatElapsedLabel(durMs),
            isMoved: hasExitOverride
        };

        return { entry, exit, tone, color };
    }

    return {
        mapSignalToYahooSymbol,
        parseExpiryToMs,
        estimateTimeToExpiryYears,
        blackScholesPrice,
        impliedVolatility,
        deriveOptionCandles,
        computeEma,
        computeSma,
        computeVwap,
        computeRsi,
        computeSupertrend,
        computeOrbLevels,
        computeAllIndicators,
        buildSupertrendArrowMarkers,
        resolveTradeMarkers
    };
}));

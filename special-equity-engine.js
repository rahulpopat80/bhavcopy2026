// =========================================================================
// Rahul Finance — Special Equity (NSE EQUITY CE-PE) Quantitative Engine
// Exact 5-Indicator Confluence + ATR(14) Option Premium Sizing (5m Spot)
// Pure UMD module: works in browser (window.SpecialEquityEngine) & Node tests.
// =========================================================================
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.SpecialEquityEngine = factory();
    }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    const IST_OFFSET_MS = 5.5 * 3600 * 1000;
    const MONTHS_SHORT = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

    // Target High-Liquidity NSE F&O Equity Universe (exact 12 stocks)
    const TARGET_UNIVERSE = [
        { symbol: 'RELIANCE', name: 'Reliance Industries', yahoo: 'RELIANCE.NS', oc: 'RELIANCE', defaultLot: 500, strikeStep: 20 },
        { symbol: 'HDFCBANK', name: 'HDFC Bank', yahoo: 'HDFCBANK.NS', oc: 'HDFCBANK', defaultLot: 550, strikeStep: 20 },
        { symbol: 'ICICIBANK', name: 'ICICI Bank', yahoo: 'ICICIBANK.NS', oc: 'ICICIBANK', defaultLot: 700, strikeStep: 20 },
        { symbol: 'SBIN', name: 'State Bank of India', yahoo: 'SBIN.NS', oc: 'SBIN', defaultLot: 750, strikeStep: 10 },
        { symbol: 'HCLTECH', name: 'HCL Technologies', yahoo: 'HCLTECH.NS', oc: 'HCLTECH', defaultLot: 350, strikeStep: 20 },
        { symbol: 'INFY', name: 'Infosys', yahoo: 'INFY.NS', oc: 'INFY', defaultLot: 400, strikeStep: 20 },
        { symbol: 'LT', name: 'Larsen & Toubro', yahoo: 'LT.NS', oc: 'LT', defaultLot: 150, strikeStep: 50 },
        { symbol: 'TATAMOTORS', name: 'Tata Motors', yahoo: 'TMPV.NS', oc: 'TATAMOTORS', defaultLot: 550, strikeStep: 10 },
        { symbol: 'TRENT', name: 'Trent Ltd', yahoo: 'TRENT.NS', oc: 'TRENT', defaultLot: 100, strikeStep: 100 },
        { symbol: 'AXISBANK', name: 'Axis Bank', yahoo: 'AXISBANK.NS', oc: 'AXISBANK', defaultLot: 625, strikeStep: 20 },
        { symbol: 'TCS', name: 'Tata Consultancy Services', yahoo: 'TCS.NS', oc: 'TCS', defaultLot: 175, strikeStep: 50 },
        { symbol: 'BAJFINANCE', name: 'Bajaj Finance', yahoo: 'BAJFINANCE.NS', oc: 'BAJFINANCE', defaultLot: 125, strikeStep: 100 }
    ];

    const TARGET_MAP = new Map(TARGET_UNIVERSE.map(s => [s.symbol, s]));

    function round2(v) {
        const n = Number(v);
        if (!Number.isFinite(n)) return 0;
        return Math.round((n + Number.EPSILON) * 100) / 100;
    }

    function getIstParts(epochMs) {
        const d = new Date(Number(epochMs) + IST_OFFSET_MS);
        const yyyy = d.getUTCFullYear();
        const mm = d.getUTCMonth();
        const dd = d.getUTCDate();
        const hh = d.getUTCHours();
        const min = d.getUTCMinutes();
        const sec = d.getUTCSeconds();
        const dateKey = `${yyyy}-${String(mm + 1).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
        const dateShort = `${String(dd).padStart(2, '0')}-${MONTHS_SHORT[mm]}-${yyyy}`;
        const h12 = ((hh + 11) % 12) + 1;
        const ampm = hh >= 12 ? 'PM' : 'AM';
        const time12 = `${String(h12).padStart(2, '0')}:${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')} ${ampm}`;
        return {
            yyyy,
            monthIndex: mm,
            dd,
            hh,
            min,
            sec,
            minutesOfDay: hh * 60 + min,
            dayOfWeek: d.getUTCDay(), // 0=Sun, 6=Sat
            dateKey,
            dateShort,
            time12
        };
    }

    function formatExpiryTag(expiryStr) {
        const raw = String(expiryStr || '').trim();
        if (!raw) return '--';
        const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (iso) {
            const m = Number(iso[2]) - 1;
            if (m >= 0 && m < 12) return `${iso[3]}${MONTHS_SHORT[m]}${iso[1]}`;
        }
        return raw.toUpperCase().replace(/[^A-Z0-9-]/g, '');
    }

    /**
     * Exact Active IST Trading Windows:
     *   - Morning Active Window:  09:30 AM – 11:30 AM IST (570..690)
     *   - Afternoon Active Window: 01:45 PM – 03:00 PM IST (825..900)
     *   - Lunch Sideways Block:   12:00 PM – 01:30 PM IST (720..810)
     *   - Post-Close Block:       After 03:05 PM IST (> 905)
     */
    function evaluateSessionWindow(epochMs, opts = {}) {
        const p = getIstParts(epochMs);
        const mins = p.minutesOfDay;
        const skipWeekend = opts.ignoreWeekend === true;
        if (!skipWeekend && (p.dayOfWeek === 0 || p.dayOfWeek === 6)) {
            return { allowed: false, code: 'WEEKEND', label: 'Weekend Closed (NSE)', istTime: p.time12, minutesOfDay: mins };
        }
        if (mins < 570) {
            return { allowed: false, code: 'PRE_ORB', label: 'ORB Forming (Before 09:30 AM IST)', istTime: p.time12, minutesOfDay: mins };
        }
        if (mins >= 570 && mins <= 690) {
            return { allowed: true, code: 'MORNING_WINDOW', label: 'Active Window (09:30–11:30 AM IST)', istTime: p.time12, minutesOfDay: mins };
        }
        if (mins >= 720 && mins <= 810) {
            return { allowed: false, code: 'LUNCH_ZONE', label: 'Lunch Block (12:00–01:30 PM IST)', istTime: p.time12, minutesOfDay: mins };
        }
        if (mins >= 825 && mins <= 900) {
            return { allowed: true, code: 'AFTERNOON_WINDOW', label: 'Active Window (01:45–03:00 PM IST)', istTime: p.time12, minutesOfDay: mins };
        }
        if (mins > 905) {
            return { allowed: false, code: 'AFTER_CLOSE', label: 'Closed (After 03:05 PM IST)', istTime: p.time12, minutesOfDay: mins };
        }
        return { allowed: false, code: 'BUFFER', label: 'Transition Buffer (No New Entries)', istTime: p.time12, minutesOfDay: mins };
    }

    function computeEmaSeries(values, period) {
        const n = values.length;
        const out = new Array(n).fill(NaN);
        if (n === 0 || period <= 0) return out;
        const k = 2 / (period + 1);
        let ema = NaN;
        let sum = 0;
        let count = 0;
        for (let i = 0; i < n; i++) {
            const v = Number(values[i]);
            if (!Number.isFinite(v)) continue;
            if (Number.isNaN(ema)) {
                sum += v;
                count += 1;
                if (count === period) {
                    ema = sum / period;
                    out[i] = ema;
                }
            } else {
                ema = v * k + ema * (1 - k);
                out[i] = ema;
            }
        }
        return out;
    }

    function computeAtrWilder(candles, period) {
        const n = candles.length;
        const atr = new Array(n).fill(NaN);
        if (n < 2 || period <= 0) return atr;
        const tr = new Array(n).fill(0);
        tr[0] = Math.max(0, candles[0].high - candles[0].low);
        for (let i = 1; i < n; i++) {
            const h = candles[i].high;
            const l = candles[i].low;
            const pc = candles[i - 1].close;
            tr[i] = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
        }
        let sum = 0;
        for (let i = 0; i < n; i++) {
            if (i < period) {
                sum += tr[i];
                if (i === period - 1) {
                    atr[i] = sum / period;
                }
            } else {
                atr[i] = (atr[i - 1] * (period - 1) + tr[i]) / period;
            }
        }
        return atr;
    }

    function computeSuperTrend(candles, atrLen = 7, multiplier = 2) {
        const n = candles.length;
        const atr = computeAtrWilder(candles, atrLen);
        const finalUpper = new Array(n).fill(NaN);
        const finalLower = new Array(n).fill(NaN);
        const dir = new Array(n).fill(0); // 1 = Bullish (Green), -1 = Bearish (Red)
        const value = new Array(n).fill(NaN);

        for (let i = 0; i < n; i++) {
            if (!Number.isFinite(atr[i])) continue;
            const hl2 = (candles[i].high + candles[i].low) / 2;
            const basicUpper = hl2 + multiplier * atr[i];
            const basicLower = hl2 - multiplier * atr[i];

            if (i === 0 || !Number.isFinite(finalUpper[i - 1])) {
                finalUpper[i] = basicUpper;
                finalLower[i] = basicLower;
                dir[i] = candles[i].close >= hl2 ? 1 : -1;
                value[i] = dir[i] === 1 ? finalLower[i] : finalUpper[i];
                continue;
            }

            finalUpper[i] = (basicUpper < finalUpper[i - 1] || candles[i - 1].close > finalUpper[i - 1])
                ? basicUpper
                : finalUpper[i - 1];
            finalLower[i] = (basicLower > finalLower[i - 1] || candles[i - 1].close < finalLower[i - 1])
                ? basicLower
                : finalLower[i - 1];

            const prevDir = dir[i - 1] || 1;
            if (prevDir === -1 && candles[i].close > finalUpper[i - 1]) {
                dir[i] = 1;
            } else if (prevDir === 1 && candles[i].close < finalLower[i - 1]) {
                dir[i] = -1;
            } else {
                dir[i] = prevDir;
            }
            value[i] = dir[i] === 1 ? finalLower[i] : finalUpper[i];
        }

        return { dir, value, atr };
    }

    function computeSessionVwapSeries(candles) {
        const n = candles.length;
        const vwap = new Array(n).fill(NaN);
        let curSession = '';
        let cumPv = 0;
        let cumVol = 0;
        for (let i = 0; i < n; i++) {
            const c = candles[i];
            const sessionKey = getIstParts(c.time * 1000).dateKey;
            if (sessionKey !== curSession) {
                curSession = sessionKey;
                cumPv = 0;
                cumVol = 0;
            }
            const hlc3 = (c.high + c.low + c.close) / 3;
            const vol = Math.max(0, Number(c.volume) || 0);
            cumPv += hlc3 * vol;
            cumVol += vol;
            vwap[i] = cumVol > 0 ? (cumPv / cumVol) : hlc3;
        }
        return vwap;
    }

    function computeSmaVolumeSeries(candles, period = 20) {
        const n = candles.length;
        const out = new Array(n).fill(NaN);
        let rolling = 0;
        for (let i = 0; i < n; i++) {
            rolling += Math.max(0, Number(candles[i].volume) || 0);
            if (i >= period) {
                rolling -= Math.max(0, Number(candles[i - period].volume) || 0);
            }
            if (i >= period - 1) {
                out[i] = rolling / period;
            }
        }
        return out;
    }

    /**
     * 15-Min ORB (Opening Range Breakout) from the first three 5-minute candles
     * of the target IST session (09:15, 09:20, 09:25 IST -> 09:15 AM to 09:30 AM IST).
     */
    function computeOrbLevels(candles, sessionDateKey) {
        const sessionBars = candles.filter(c => getIstParts(c.time * 1000).dateKey === sessionDateKey);
        if (sessionBars.length === 0) {
            return { ready: false, high: NaN, low: NaN, barCount: 0, sessionKey: sessionDateKey };
        }
        const orbBars = sessionBars.filter(c => {
            const m = getIstParts(c.time * 1000).minutesOfDay;
            return m >= 555 && m < 570; // 09:15 <= t < 09:30 IST
        });
        const picked = orbBars.length >= 3 ? orbBars.slice(0, 3) : sessionBars.slice(0, 3);
        const ready = picked.length >= 3 && sessionBars.length >= 4;
        let high = -Infinity;
        let low = Infinity;
        for (const b of picked) {
            if (b.high > high) high = b.high;
            if (b.low < low) low = b.low;
        }
        return {
            ready,
            high: Number.isFinite(high) ? round2(high) : NaN,
            low: Number.isFinite(low) ? round2(low) : NaN,
            barCount: picked.length,
            sessionKey: sessionDateKey
        };
    }

    function computeOptionLevels(entryLtp, spotAtr14) {
        const entry = Number(entryLtp);
        const atr = Number(spotAtr14);
        if (!Number.isFinite(entry) || entry <= 0) {
            return { entry: 0, sl: 0, target1: 0, target2: 0 };
        }
        // Keep ATM Delta (~0.50) risk/reward strictly on the option premium scale so large spot ATR
        // never blows up low-premium option targets or crushes SL to ₹0.05.
        const fallbackOptAtr = entry * 0.16;
        const rawOptMove = Number.isFinite(atr) && atr > 0 ? (atr * 0.50) : fallbackOptAtr;
        const optStep = Math.max(entry * 0.08, Math.min(entry * 0.30, rawOptMove));
        const slDist = Math.min(entry * 0.28, optStep);
        const t1Dist = Math.min(entry * 0.65, Math.max(entry * 0.18, optStep * 1.50));
        const t2Dist = Math.min(entry * 1.15, Math.max(t1Dist + Math.max(0.5, entry * 0.10), optStep * 2.50));
        const sl = Math.max(0.05, entry - slDist);
        const target1 = entry + t1Dist;
        const target2 = entry + t2Dist;
        return {
            entry: round2(entry),
            sl: round2(sl),
            target1: round2(target1),
            target2: round2(target2)
        };
    }

    function computeChancePct(alignedCount, rvol, spotClose, vwap, atr14) {
        if (alignedCount < 5) {
            // Strict filter: anything short of all 5 conditions stays <= 75%
            return Math.min(75, Math.max(0, Math.round((alignedCount / 5) * 75)));
        }
        // RVOL spike boost (1.5x -> 0 pts, >= 2.2x -> +5 pts)
        const rvolBoost = Math.max(0, Math.min(5, ((Number(rvol) - 1.5) / 0.7) * 5));
        // Distance from VWAP normalized by ATR(14) (0 -> 0 pts, >= 1.5 ATR -> +5 pts)
        const dist = Number(atr14) > 0 ? Math.abs(Number(spotClose) - Number(vwap)) / Number(atr14) : 0;
        const vwapBoost = Math.max(0, Math.min(5, (dist / 1.5) * 5));
        return Math.max(85, Math.min(95, Math.round(85 + rvolBoost + vwapBoost)));
    }

    /**
     * Evaluate all 5 indicators + ATR(14) on 5-min spot candles for one NSE F&O stock.
     * Note: Uses the last completed (or current latest) bar passed in `candles`.
     */
    function evaluateStockSetup(rawCandles, opts = {}) {
        const candles = (Array.isArray(rawCandles) ? rawCandles : [])
            .map(c => ({
                time: Number(c.time),
                open: Number(c.open),
                high: Number(c.high),
                low: Number(c.low),
                close: Number(c.close),
                volume: Math.max(0, Number(c.volume) || 0)
            }))
            .filter(c => Number.isFinite(c.time) && Number.isFinite(c.close) && c.close > 0)
            .sort((a, b) => a.time - b.time);

        if (candles.length < 22) {
            return {
                ready: false,
                reason: 'Insufficient 5-min candle history (need >= 22 bars)',
                signal: null,
                ceAligned: 0,
                peAligned: 0,
                chancePct: 0,
                checks: { ce: {}, pe: {} }
            };
        }

        const closes = candles.map(c => c.close);
        const vwapSeries = computeSessionVwapSeries(candles);
        const ema9Series = computeEmaSeries(closes, 9);
        const ema21Series = computeEmaSeries(closes, 21);
        const sma20VolSeries = computeSmaVolumeSeries(candles, 20);
        const st7_2 = computeSuperTrend(candles, 7, 2);
        const atr14Series = computeAtrWilder(candles, 14);

        const idx = candles.length - 1;
        const bar = candles[idx];
        const barIst = getIstParts(bar.time * 1000);
        const orb = computeOrbLevels(candles, barIst.dateKey);

        const spotClose = bar.close;
        const vwap = vwapSeries[idx];
        const ema9 = ema9Series[idx];
        const ema21 = ema21Series[idx];
        let volIdx = idx;
        if (candles[volIdx].volume === 0) {
            for (let k = idx - 1; k >= 0; k--) {
                if (candles[k].volume > 0) { volIdx = k; break; }
            }
        }
        const volSma20 = sma20VolSeries[volIdx];
        const rvol = Number.isFinite(volSma20) && volSma20 > 0 ? (candles[volIdx].volume / volSma20) : 0;
        const stDir = st7_2.dir[idx] || 0;
        const stVal = st7_2.value[idx];
        const atr14 = atr14Series[idx];

        const volOk = rvol >= 1.5;
        const afterOrbTime = barIst.minutesOfDay >= 570; // >= 09:30 AM IST

        // Exact 5 BUY CALL (CE) checks
        const ceChecks = {
            vwap: Number.isFinite(vwap) && spotClose > vwap,
            ema: Number.isFinite(ema9) && Number.isFinite(ema21) && spotClose > ema9 && ema9 > ema21,
            supertrend: stDir === 1,
            rvol: volOk,
            orb: orb.ready && afterOrbTime && Number.isFinite(orb.high) && spotClose > orb.high
        };

        // Exact 5 BUY PUT (PE) checks
        const peChecks = {
            vwap: Number.isFinite(vwap) && spotClose < vwap,
            ema: Number.isFinite(ema9) && Number.isFinite(ema21) && spotClose < ema9 && ema9 < ema21,
            supertrend: stDir === -1,
            rvol: volOk,
            orb: orb.ready && afterOrbTime && Number.isFinite(orb.low) && spotClose < orb.low
        };

        const ceAligned = Object.values(ceChecks).filter(Boolean).length;
        const peAligned = Object.values(peChecks).filter(Boolean).length;

        const nowMs = Number(opts.nowMs) || (bar.time * 1000);
        const session = evaluateSessionWindow(nowMs, { ignoreWeekend: Boolean(opts.ignoreWeekend) });

        let bias = 'NEUTRAL';
        let signalSide = null;
        let chancePct = 0;

        if (ceAligned === 5 && peAligned < 5) {
            bias = 'CE';
            signalSide = 'CE';
            chancePct = computeChancePct(5, rvol, spotClose, vwap, atr14);
        } else if (peAligned === 5 && ceAligned < 5) {
            bias = 'PE';
            signalSide = 'PE';
            chancePct = computeChancePct(5, rvol, spotClose, vwap, atr14);
        } else if (ceAligned > peAligned) {
            bias = 'CE';
            chancePct = computeChancePct(ceAligned, rvol, spotClose, vwap, atr14);
        } else if (peAligned > ceAligned) {
            bias = 'PE';
            chancePct = computeChancePct(peAligned, rvol, spotClose, vwap, atr14);
        } else {
            chancePct = computeChancePct(ceAligned, rvol, spotClose, vwap, atr14);
        }

        const hasValidIndicators = Number.isFinite(vwap) && vwap > 0
            && Number.isFinite(ema9) && Number.isFinite(ema21)
            && Number.isFinite(atr14) && atr14 > 0
            && orb.ready;
        const allFivePositive = Boolean(
            hasValidIndicators &&
            ((signalSide === 'CE' && ceAligned === 5 && peAligned < 5) ||
             (signalSide === 'PE' && peAligned === 5 && ceAligned < 5))
        );
        // Strict rule: ALL 5/5 indicators positive AND profit chance strictly > 75% (85%–95%) AND active IST session
        const canEmitSignal = Boolean(allFivePositive && chancePct > 75 && chancePct >= 85 && session.allowed);

        return {
            ready: true,
            symbol: opts.symbol || '',
            barTimeSec: bar.time,
            barDateKey: barIst.dateKey,
            barTime12: barIst.time12,
            spotClose: round2(spotClose),
            vwap: Number.isFinite(vwap) ? round2(vwap) : 0,
            ema9: Number.isFinite(ema9) ? round2(ema9) : 0,
            ema21: Number.isFinite(ema21) ? round2(ema21) : 0,
            volume: Math.round(bar.volume),
            volSma20: Number.isFinite(volSma20) ? Math.round(volSma20) : 0,
            rvol: round2(rvol),
            superTrendDir: stDir, // 1 = Bullish Green, -1 = Bearish Red
            superTrendVal: Number.isFinite(stVal) ? round2(stVal) : 0,
            orbHigh: Number.isFinite(orb.high) ? round2(orb.high) : 0,
            orbLow: Number.isFinite(orb.low) ? round2(orb.low) : 0,
            orbReady: orb.ready,
            atr14: Number.isFinite(atr14) ? round2(atr14) : 0,
            ceAligned,
            peAligned,
            allFivePositive,
            checks: { ce: ceChecks, pe: peChecks },
            bias,
            signal: canEmitSignal ? signalSide : null,
            rawAlignedSignal: allFivePositive ? signalSide : null,
            chancePct,
            session
        };
    }

    /**
     * Strict Duplicate Lock (Anti-Spam):
     * Blocks duplicate signals for the same stock and direction (CE/PE)
     * until the existing OPEN trade hits Target-1, Target-2, or Stop Loss (SL).
     */
    function canTriggerSignal(existingSignals, symbol, side) {
        const sym = String(symbol || '').trim().toUpperCase();
        const dir = String(side || '').trim().toUpperCase();
        if (!sym || (dir !== 'CE' && dir !== 'PE')) return false;
        const list = Array.isArray(existingSignals) ? existingSignals : [];
        for (const s of list) {
            if (!s) continue;
            const sSym = String(s.symbol || '').trim().toUpperCase();
            const sDir = String(s.optionType || s.side || '').trim().toUpperCase();
            const status = String(s.status || 'OPEN').trim().toUpperCase();
            if (sSym === sym && sDir === dir && status === 'OPEN') {
                return false;
            }
        }
        return true;
    }

    function reconcileTradeMetrics(sig, liveOptionLtp) {
        const entry = Number(sig.entry) || 0;
        const live = Number(liveOptionLtp) > 0 ? Number(liveOptionLtp) : (Number(sig.liveLtp) || entry);
        let t1 = Number(sig.target1) || 0;
        let t2 = Number(sig.target2) || 0;
        let sl = Number(sig.sl) || 0;
        const lotSize = Math.max(1, Number(sig.lotSize) || 1);

        const levelsCorrupt = entry > 0 && (
            (t1 > 0 && (t1 <= entry || t1 > entry * 2.2)) ||
            (t2 > 0 && (t2 <= entry || t2 > entry * 3.0)) ||
            (t1 > 0 && t2 > 0 && t2 < t1) ||
            (sl <= 0 || sl >= entry)
        );
        if (levelsCorrupt) {
            const fixed = computeOptionLevels(entry, 0);
            t1 = fixed.target1;
            t2 = fixed.target2;
            sl = fixed.sl;
        }

        const optPeak = Math.max(live, (Number(sig.optPeakLtp) > 0 && Number(sig.optPeakLtp) <= entry * 3.5) ? Number(sig.optPeakLtp) : 0);
        let status = String(sig.status || 'OPEN').toUpperCase();
        if (levelsCorrupt || (status === 'TGT_1_HIT' && !(t1 > entry && optPeak >= t1))) {
            status = 'OPEN';
        }
        if (status === 'OPEN' || status === 'TGT_1_HIT') {
            if (t2 > entry && live >= t2) status = 'TGT_2_HIT';
            else if (t1 > entry && live >= t1) status = 'TGT_1_HIT';
            else if (status === 'OPEN' && sl > 0 && live <= sl && live < entry) status = 'SL_HIT';
        }

        const resultText = status === 'TGT_2_HIT'
            ? 'Tgt 2 Hit'
            : (status === 'TGT_1_HIT' ? 'Tgt 1 Hit' : (status === 'SL_HIT' ? 'SL Hit' : 'OPEN'));

        const pnl = entry > 0 && live > 0 ? Math.round((live - entry) * lotSize) : 0;
        const changePct = entry > 0 && live > 0 ? round2(((live - entry) / entry) * 100) : 0;

        return {
            liveLtp: round2(live),
            target1: round2(t1),
            target2: round2(t2),
            sl: round2(sl),
            optPeakLtp: round2(optPeak),
            status,
            resultText,
            pnl,
            changePct
        };
    }

    function sortSignalsPinnedFirst(signals) {
        return (Array.isArray(signals) ? signals.slice() : []).sort((a, b) => {
            const pa = a && a.pinned ? 1 : 0;
            const pb = b && b.pinned ? 1 : 0;
            if (pa !== pb) return pb - pa;
            return (Number(b && b.timestampMs) || 0) - (Number(a && a.timestampMs) || 0);
        });
    }

    function resolveAtmOptionContract(chainData, preferredSide) {
        if (!chainData || chainData.noFno || !Array.isArray(chainData.rows) || chainData.rows.length === 0) {
            return null;
        }
        const atmStrike = Number(chainData.atmStrike) || Number(chainData.rows[Math.floor(chainData.rows.length / 2)].strike);
        let bestRow = null;
        let bestDiff = Infinity;
        for (const r of chainData.rows) {
            const diff = Math.abs(Number(r.strike) - atmStrike);
            if (diff < bestDiff) {
                bestDiff = diff;
                bestRow = r;
            }
        }
        if (!bestRow) return null;
        const side = String(preferredSide || 'CE').toUpperCase() === 'PE' ? 'PE' : 'CE';
        const ltp = Number(side === 'CE' ? bestRow.ceLtp : bestRow.peLtp);
        const chg = Number(side === 'CE' ? bestRow.ceChange : bestRow.peChange);
        return {
            strike: Number(bestRow.strike),
            optionType: side,
            expiry: chainData.expiry || (Array.isArray(chainData.expiries) ? chainData.expiries[0] : ''),
            expiryTag: formatExpiryTag(chainData.expiry || (Array.isArray(chainData.expiries) ? chainData.expiries[0] : '')),
            lotSize: Number(chainData.lotSize) > 0 ? Number(chainData.lotSize) : 0,
            spotPrice: Number(chainData.spotPrice) || 0,
            ltp: Number.isFinite(ltp) && ltp > 0 ? round2(ltp) : 0,
            change: Number.isFinite(chg) ? round2(chg) : 0
        };
    }

    return {
        TARGET_UNIVERSE,
        TARGET_MAP,
        round2,
        getIstParts,
        formatExpiryTag,
        evaluateSessionWindow,
        computeEmaSeries,
        computeAtrWilder,
        computeSuperTrend,
        computeSessionVwapSeries,
        computeSmaVolumeSeries,
        computeOrbLevels,
        computeOptionLevels,
        computeChancePct,
        evaluateStockSetup,
        canTriggerSignal,
        reconcileTradeMetrics,
        sortSignalsPinnedFirst,
        resolveAtmOptionContract
    };
});

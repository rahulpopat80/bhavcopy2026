// =========================================================================
// Rahul Finance — TradingView Lightweight Charts v5 + Apache ECharts Engine
// Custom Indicators: EMA Cross (20/60), Supertrend (7,2 + Big BUY/SELL),
// VWAP (H+L+C)/3, Bollinger Bands (20,2,SMA/EMA), Volume, Pivot Table,
// Interactive 2-Point Trend Line Drawing Tool.
// =========================================================================
(function () {
    'use strict';

    const tvChartInstances = new Map();   // containerId -> stateObj
    const echartsInstances = new Map();   // containerId -> rec
    const TRENDLINES_STORAGE_KEY = 'rf_chart_trendlines_v1';

    function isLightTheme() {
        return document.documentElement.getAttribute('data-theme') === 'light';
    }

    function getThemePalette() {
        const light = isLightTheme();
        return {
            light,
            bg: light ? '#ffffff' : '#090f1d',
            surface: light ? '#f8fafc' : '#0d1526',
            text: light ? '#0f172a' : '#e2e8f0',
            textMuted: light ? '#64748b' : '#94a3b8',
            grid: light ? 'rgba(15, 23, 42, 0.06)' : 'rgba(148, 163, 184, 0.08)',
            border: light ? 'rgba(15, 23, 42, 0.12)' : 'rgba(148, 163, 184, 0.18)',
            crosshair: light ? '#2563eb' : '#38bdf8',
            up: '#16a34a',
            upFill: '#22c55e',
            down: '#dc2626',
            downFill: '#ef4444'
        };
    }

    function hexToRgba(hex, alpha = 0.55) {
        const h = String(hex || '').replace('#', '').trim();
        if (h.length === 3) {
            const r = parseInt(h[0] + h[0], 16);
            const g = parseInt(h[1] + h[1], 16);
            const b = parseInt(h[2] + h[2], 16);
            return `rgba(${r}, ${g}, ${b}, ${alpha})`;
        }
        if (h.length === 6) {
            const r = parseInt(h.slice(0, 2), 16);
            const g = parseInt(h.slice(2, 4), 16);
            const b = parseInt(h.slice(4, 6), 16);
            return `rgba(${r}, ${g}, ${b}, ${alpha})`;
        }
        return hex || `rgba(34, 197, 94, ${alpha})`;
    }

    function getDefaultConfig(rawCfg = null, legacyInd = null) {
        const defaults = {
            emaCross: {
                enabled: true,
                shortLength: 20,
                longLength: 60,
                shortColor: '#22c55e',
                shortWidth: 2,
                longColor: '#ef4444',
                longWidth: 2
            },
            supertrend: {
                enabled: true,
                length: 7,
                factor: 2,
                upColor: '#22c55e',
                downColor: '#ef4444',
                width: 2,
                showSignals: true
            },
            vwap: {
                enabled: true,
                source: 'hlc3',
                color: '#facc15',
                width: 2
            },
            bb: {
                enabled: true,
                length: 20,
                mult: 2,
                maType: 'SMA',
                upperColor: '#38bdf8',
                upperWidth: 1.5,
                basisColor: '#f59e0b',
                basisWidth: 1.5,
                lowerColor: '#38bdf8',
                lowerWidth: 1.5
            },
            vol: {
                enabled: true,
                upColor: '#22c55e',
                downColor: '#ef4444',
                heightPct: 16
            },
            pivot: {
                enabled: true,
                type: 'Standard',
                timeframe: 'Auto',
                pColor: '#facc15',
                rColor: '#ef4444',
                sColor: '#22c55e',
                width: 1
            }
        };

        const src = rawCfg && typeof rawCfg === 'object' ? rawCfg : {};
        const merged = {
            emaCross: { ...defaults.emaCross, ...(src.emaCross || {}) },
            supertrend: { ...defaults.supertrend, ...(src.supertrend || {}) },
            vwap: { ...defaults.vwap, ...(src.vwap || {}) },
            bb: { ...defaults.bb, ...(src.bb || {}) },
            vol: { ...defaults.vol, ...(src.vol || {}) },
            pivot: { ...defaults.pivot, ...(src.pivot || {}) }
        };

        if (legacyInd && typeof legacyInd === 'object') {
            if (legacyInd.emaCross !== undefined) merged.emaCross.enabled = Boolean(legacyInd.emaCross);
            if (legacyInd.supertrend !== undefined) merged.supertrend.enabled = Boolean(legacyInd.supertrend);
            if (legacyInd.vwap !== undefined) merged.vwap.enabled = Boolean(legacyInd.vwap);
            if (legacyInd.bb !== undefined) merged.bb.enabled = Boolean(legacyInd.bb);
            if (legacyInd.vol !== undefined) merged.vol.enabled = Boolean(legacyInd.vol);
            if (legacyInd.pivot !== undefined) merged.pivot.enabled = Boolean(legacyInd.pivot);
        }

        // Clamp numeric inputs safely
        merged.emaCross.shortLength = Math.max(2, Math.min(200, Math.round(Number(merged.emaCross.shortLength) || 20)));
        merged.emaCross.longLength = Math.max(3, Math.min(400, Math.round(Number(merged.emaCross.longLength) || 60)));
        merged.emaCross.shortWidth = Math.max(1, Math.min(6, Number(merged.emaCross.shortWidth) || 2));
        merged.emaCross.longWidth = Math.max(1, Math.min(6, Number(merged.emaCross.longWidth) || 2));

        merged.supertrend.length = Math.max(2, Math.min(100, Math.round(Number(merged.supertrend.length) || 7)));
        merged.supertrend.factor = Math.max(0.5, Math.min(15, Number(merged.supertrend.factor) || 2));
        merged.supertrend.width = Math.max(1, Math.min(6, Number(merged.supertrend.width) || 2));

        merged.vwap.source = ['hlc3', 'hl2', 'ohlc4', 'close'].includes(merged.vwap.source) ? merged.vwap.source : 'hlc3';
        merged.vwap.width = Math.max(1, Math.min(6, Number(merged.vwap.width) || 2));

        merged.bb.length = Math.max(2, Math.min(200, Math.round(Number(merged.bb.length) || 20)));
        merged.bb.mult = Math.max(0.5, Math.min(6, Number(merged.bb.mult) || 2));
        merged.bb.maType = merged.bb.maType === 'EMA' ? 'EMA' : 'SMA';
        merged.bb.upperWidth = Math.max(1, Math.min(6, Number(merged.bb.upperWidth) || 1.5));
        merged.bb.basisWidth = Math.max(1, Math.min(6, Number(merged.bb.basisWidth) || 1.5));
        merged.bb.lowerWidth = Math.max(1, Math.min(6, Number(merged.bb.lowerWidth) || 1.5));

        merged.vol.heightPct = Math.max(8, Math.min(35, Math.round(Number(merged.vol.heightPct) || 16)));

        merged.pivot.type = ['Standard', 'Fibonacci', 'Camarilla'].includes(merged.pivot.type) ? merged.pivot.type : 'Standard';
        merged.pivot.timeframe = ['Auto', 'Daily', 'Weekly'].includes(merged.pivot.timeframe) ? merged.pivot.timeframe : 'Auto';
        merged.pivot.width = Math.max(1, Math.min(5, Number(merged.pivot.width) || 1));

        return merged;
    }

    function buildStructureKey(options, cfg, showVol, light) {
        return JSON.stringify([
            options.symbol || '^NSEI',
            options.interval || '5m',
            light,
            showVol,
            cfg
        ]);
    }

    function sanitizeCandlesForTv(rawCandles) {
        if (!Array.isArray(rawCandles) || rawCandles.length === 0) return [];
        const byTime = new Map();
        for (let i = 0; i < rawCandles.length; i++) {
            const c = rawCandles[i];
            if (!c) continue;
            const t = Math.floor(Number(c.time));
            const o = Number(c.open);
            const h = Number(c.high);
            const l = Number(c.low);
            const cl = Number(c.close);
            const v = Number(c.volume || 0);
            if (!Number.isFinite(t) || t <= 0 || !Number.isFinite(o) || !Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(cl)) {
                continue;
            }
            byTime.set(t, {
                time: t,
                open: o,
                high: Math.max(h, o, cl),
                low: Math.min(l, o, cl),
                close: cl,
                volume: Number.isFinite(v) && v >= 0 ? v : 0,
                label: c.label || ''
            });
        }
        return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
    }

    // Fallback Math Implementations if app.js globals aren't ready yet
    function localEma(values, period) {
        const out = new Array(values.length).fill(null);
        if (values.length < period || period <= 0) return out;
        const k = 2 / (period + 1);
        let sum = 0;
        for (let i = 0; i < period; i++) sum += values[i];
        let ema = sum / period;
        out[period - 1] = ema;
        for (let i = period; i < values.length; i++) {
            ema = (values[i] - ema) * k + ema;
            out[i] = ema;
        }
        return out;
    }

    function localBB(candles, period = 20, mult = 2, maType = 'SMA') {
        const upper = new Array(candles.length).fill(null);
        const middle = new Array(candles.length).fill(null);
        const lower = new Array(candles.length).fill(null);
        const closes = candles.map(c => c.close);
        const emaArr = maType === 'EMA' ? localEma(closes, period) : null;
        for (let i = period - 1; i < candles.length; i++) {
            let sum = 0;
            for (let j = i - period + 1; j <= i; j++) sum += candles[j].close;
            const sma = sum / period;
            const basis = maType === 'EMA' && emaArr && emaArr[i] !== null ? emaArr[i] : sma;
            let sq = 0;
            for (let j = i - period + 1; j <= i; j++) {
                const d = candles[j].close - basis;
                sq += d * d;
            }
            const std = Math.sqrt(sq / period);
            middle[i] = basis;
            upper[i] = basis + mult * std;
            lower[i] = basis - mult * std;
        }
        return { upper, middle, lower };
    }

    function localSupertrend(candles, length = 7, factor = 2) {
        const n = candles.length;
        const line = new Array(n).fill(null);
        const dir = new Array(n).fill(1);
        const signals = [];
        if (n < 2) return { line, dir, signals };

        const tr = new Array(n).fill(0);
        for (let i = 0; i < n; i++) {
            const c = candles[i];
            const prevClose = i > 0 ? candles[i - 1].close : c.close;
            tr[i] = Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose));
        }

        // Wilder ATR
        const atr = new Array(n).fill(null);
        const p = Math.max(1, Math.min(length, n));
        let sum = 0;
        for (let i = 0; i < p; i++) sum += tr[i];
        atr[p - 1] = sum / p;
        for (let i = p; i < n; i++) {
            atr[i] = ((atr[i - 1] * (p - 1)) + tr[i]) / p;
        }

        const fUpper = new Array(n).fill(0);
        const fLower = new Array(n).fill(0);

        for (let i = p - 1; i < n; i++) {
            const hl2 = (candles[i].high + candles[i].low) / 2;
            const basicUpper = hl2 + factor * atr[i];
            const basicLower = hl2 - factor * atr[i];

            if (i === p - 1) {
                fUpper[i] = basicUpper;
                fLower[i] = basicLower;
                dir[i] = candles[i].close >= hl2 ? 1 : -1;
                line[i] = dir[i] === 1 ? fLower[i] : fUpper[i];
                continue;
            }

            fUpper[i] = (basicUpper < fUpper[i - 1] || candles[i - 1].close > fUpper[i - 1]) ? basicUpper : fUpper[i - 1];
            fLower[i] = (basicLower > fLower[i - 1] || candles[i - 1].close < fLower[i - 1]) ? basicLower : fLower[i - 1];

            let curDir = dir[i - 1];
            if (curDir === 1) {
                if (candles[i].close < fLower[i]) curDir = -1;
            } else {
                if (candles[i].close > fUpper[i]) curDir = 1;
            }

            dir[i] = curDir;
            line[i] = curDir === 1 ? fLower[i] : fUpper[i];

            if (curDir !== dir[i - 1]) {
                signals.push({
                    index: i,
                    time: candles[i].time,
                    type: curDir === 1 ? 'BUY' : 'SELL',
                    price: candles[i].close,
                    stopLevel: line[i],
                    label: candles[i].label || ''
                });
            }
        }
        return { line, dir, signals };
    }

    function localVwap(candles, source = 'hlc3') {
        const out = new Array(candles.length).fill(null);
        let curDayKey = null;
        let cumPV = 0;
        let cumV = 0;
        let cumP = 0;
        let count = 0;
        for (let i = 0; i < candles.length; i++) {
            const c = candles[i];
            const dayKey = Math.floor((c.time + 19800) / 86400);
            if (dayKey !== curDayKey) {
                curDayKey = dayKey;
                cumPV = 0;
                cumV = 0;
                cumP = 0;
                count = 0;
            }
            let srcPrice;
            if (source === 'hl2') srcPrice = (c.high + c.low) / 2;
            else if (source === 'ohlc4') srcPrice = (c.open + c.high + c.low + c.close) / 4;
            else if (source === 'close') srcPrice = c.close;
            else srcPrice = (c.high + c.low + c.close) / 3;

            const vol = Number(c.volume || 0);
            cumP += srcPrice;
            count += 1;
            if (vol > 0) {
                cumPV += srcPrice * vol;
                cumV += vol;
            }
            out[i] = cumV > 0 ? cumPV / cumV : cumP / Math.max(1, count);
        }
        return out;
    }

    function localPivots(candles, type = 'Standard', timeframe = 'Auto') {
        if (!candles || candles.length === 0) return null;
        const last = candles[candles.length - 1];
        const curDay = Math.floor((last.time + 19800) / 86400);
        const prevCandles = timeframe === 'Weekly'
            ? candles.slice(Math.max(0, candles.length - 60), Math.max(1, candles.length - 12))
            : candles.filter(c => Math.floor((c.time + 19800) / 86400) < curDay);

        let srcBars = prevCandles;
        if (srcBars.length > 0 && timeframe !== 'Weekly') {
            const prevDay = Math.floor((srcBars[srcBars.length - 1].time + 19800) / 86400);
            const oneDayBars = srcBars.filter(c => Math.floor((c.time + 19800) / 86400) === prevDay);
            if (oneDayBars.length > 0) srcBars = oneDayBars;
        }
        if (srcBars.length === 0) {
            srcBars = candles.slice(0, Math.max(1, candles.length - 1));
        }

        let H = -Infinity, L = Infinity, C = srcBars[srcBars.length - 1].close;
        for (const b of srcBars) {
            if (b.high > H) H = b.high;
            if (b.low < L) L = b.low;
        }
        if (!Number.isFinite(H) || !Number.isFinite(L)) return null;
        const R = Math.max(0.0001, H - L);
        const P = (H + L + C) / 3;

        if (type === 'Fibonacci') {
            return {
                type, P,
                R1: P + 0.382 * R, R2: P + 0.618 * R, R3: P + 1.0 * R,
                S1: P - 0.382 * R, S2: P - 0.618 * R, S3: P - 1.0 * R
            };
        }
        if (type === 'Camarilla') {
            return {
                type, P,
                R1: C + R * 1.1 / 12, R2: C + R * 1.1 / 6, R3: C + R * 1.1 / 4,
                S1: C - R * 1.1 / 12, S2: C - R * 1.1 / 6, S3: C - R * 1.1 / 4
            };
        }
        return {
            type: 'Standard', P,
            R1: 2 * P - L, R2: P + R, R3: H + 2 * (P - L),
            S1: 2 * P - H, S2: P - R, S3: L - 2 * (H - P)
        };
    }

    function computeChartAnalysisAndSeries(candles, options = {}) {
        const cfg = getDefaultConfig(options.indicatorConfig, options.indicators);
        const closes = candles.map(c => c.close);

        const emaShort = typeof window.computeEMAValues === 'function'
            ? window.computeEMAValues(closes, cfg.emaCross.shortLength)
            : localEma(closes, cfg.emaCross.shortLength);
        const emaLong = typeof window.computeEMAValues === 'function'
            ? window.computeEMAValues(closes, cfg.emaCross.longLength)
            : localEma(closes, cfg.emaCross.longLength);

        const supertrend = typeof window.computeSupertrend === 'function'
            ? window.computeSupertrend(candles, cfg.supertrend.length, cfg.supertrend.factor)
            : localSupertrend(candles, cfg.supertrend.length, cfg.supertrend.factor);

        const vwap = typeof window.computeSessionVWAP === 'function'
            ? window.computeSessionVWAP(candles, cfg.vwap.source)
            : localVwap(candles, cfg.vwap.source);

        const bb = typeof window.computeBollingerBands === 'function'
            ? window.computeBollingerBands(candles, cfg.bb.length, cfg.bb.mult, cfg.bb.maType)
            : localBB(candles, cfg.bb.length, cfg.bb.mult, cfg.bb.maType);

        const pivots = typeof window.computePivotPoints === 'function'
            ? window.computePivotPoints(candles, cfg.pivot.type, cfg.pivot.timeframe)
            : localPivots(candles, cfg.pivot.type, cfg.pivot.timeframe);

        const volAvg = typeof window.computeVolumeSma === 'function'
            ? window.computeVolumeSma(candles, 20)
            : [];

        let patternAnalysis = null;
        if (typeof window.detectCandlestickPatterns === 'function') {
            patternAnalysis = window.detectCandlestickPatterns(candles, bb, volAvg);
        }

        let tradeSignal = null;
        if (typeof window.computeTechnicalTradeSignal === 'function') {
            tradeSignal = window.computeTechnicalTradeSignal(
                candles,
                bb,
                emaShort,
                emaLong,
                vwap,
                supertrend,
                volAvg,
                pivots,
                patternAnalysis,
                cfg
            );
        }

        const lastIdx = candles.length - 1;
        const hasRealVolume = candles.some(c => Number(c.volume) > 0);
        const lastStDir = supertrend.dir?.[lastIdx] ?? 1;
        const lastStVal = supertrend.line?.[lastIdx] ?? null;
        const lastSignal = supertrend.signals?.length ? supertrend.signals[supertrend.signals.length - 1] : null;

        const analysis = {
            ...(patternAnalysis || {}),
            tradeSignal,
            pivotLevels: pivots,
            supertrendSignals: supertrend.signals || [],
            config: cfg,
            indicators: {
                emaShort: emaShort[lastIdx] ?? null,
                emaLong: emaLong[lastIdx] ?? null,
                emaShortLength: cfg.emaCross.shortLength,
                emaLongLength: cfg.emaCross.longLength,
                supertrendVal: lastStVal,
                supertrendDir: lastStDir,
                supertrendLastSignal: lastSignal,
                vwap: vwap[lastIdx] ?? null,
                vwapSource: cfg.vwap.source,
                bbUpper: bb.upper?.[lastIdx] ?? null,
                bbMid: bb.middle?.[lastIdx] ?? null,
                bbLower: bb.lower?.[lastIdx] ?? null,
                bbLength: cfg.bb.length,
                bbMult: cfg.bb.mult,
                bbMaType: cfg.bb.maType,
                hasRealVolume
            }
        };

        return { cfg, bb, emaShort, emaLong, supertrend, vwap, pivots, volAvg, patternAnalysis, tradeSignal, analysis };
    }

    function toLinePoints(candles, values) {
        const out = [];
        for (let i = 0; i < candles.length; i++) {
            const val = values[i];
            if (val !== null && val !== undefined && Number.isFinite(Number(val))) {
                out.push({ time: candles[i].time, value: Number(val) });
            }
        }
        return out;
    }

    function toSupertrendSplitData(candles, st) {
        const upData = [];
        const downData = [];
        const lines = st?.line || [];
        const dirs = st?.dir || [];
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

    function buildSupertrendMarkers(st, cfg) {
        if (!cfg.supertrend.enabled || !cfg.supertrend.showSignals) return [];
        const sigs = Array.isArray(st?.signals) ? st.signals : [];
        return sigs.map(s => ({
            time: s.time,
            position: s.type === 'BUY' ? 'belowBar' : 'aboveBar',
            color: s.type === 'BUY' ? (cfg.supertrend.upColor || '#22c55e') : (cfg.supertrend.downColor || '#ef4444'),
            shape: s.type === 'BUY' ? 'arrowUp' : 'arrowDown',
            size: 3, // Prominent large marker arrow on the exact reversal candle
            text: s.type === 'BUY' ? 'BUY' : 'SELL'
        }));
    }

    function destroyTvChart(containerId) {
        const entry = tvChartInstances.get(containerId);
        if (!entry) return;
        try { entry.cancelResizeRaf?.(); } catch (_) {}
        try { entry.resizeObserver?.disconnect(); } catch (_) {}
        try { entry.chart?.remove(); } catch (_) {}
        tvChartInstances.delete(containerId);
    }

    function getPrecisionForSymbol(symbol) {
        const s = String(symbol || '').toUpperCase();
        if (s === 'SI=F' || s === 'INR=X') return { precision: 3, minMove: 0.001 };
        if (s === 'GOLD_INR' || s === 'SILVER_INR') return { precision: 0, minMove: 1 };
        return { precision: 2, minMove: 0.01 };
    }

    function formatReadoutPrice(val, symbol) {
        if (typeof window.fmtCandlePrice === 'function') {
            return window.fmtCandlePrice(val, symbol);
        }
        const n = Number(val);
        if (!Number.isFinite(n)) return '--';
        return n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    // =========================================================================
    // Persistent Per-Symbol Trend Line Storage & Rendering
    // =========================================================================
    function loadAllTrendLinesMap() {
        try {
            const raw = localStorage.getItem(TRENDLINES_STORAGE_KEY);
            const parsed = raw ? JSON.parse(raw) : {};
            return parsed && typeof parsed === 'object' ? parsed : {};
        } catch (_) {
            return {};
        }
    }

    function getTrendLinesForSymbol(symbol) {
        const key = String(symbol || '^NSEI').trim().toUpperCase();
        const map = loadAllTrendLinesMap();
        const arr = map[key];
        return Array.isArray(arr) ? arr : [];
    }

    function saveTrendLinesForSymbol(symbol, list) {
        const key = String(symbol || '^NSEI').trim().toUpperCase();
        try {
            const map = loadAllTrendLinesMap();
            map[key] = Array.isArray(list) ? list : [];
            localStorage.setItem(TRENDLINES_STORAGE_KEY, JSON.stringify(map));
        } catch (_) {}
    }

    function syncTrendLinesOnEntry(entry) {
        if (!entry || !entry.chart || typeof window.LightweightCharts === 'undefined') return;
        const LWC = window.LightweightCharts;

        // Clear existing trend line series
        if (Array.isArray(entry.trendLineSeries)) {
            entry.trendLineSeries.forEach(s => {
                try { entry.chart.removeSeries(s); } catch (_) {}
            });
        }
        entry.trendLineSeries = [];

        const sym = entry.options?.symbol || '^NSEI';
        const list = getTrendLinesForSymbol(sym);

        list.forEach(tl => {
            if (!tl || !tl.p1 || !tl.p2) return;
            const pts = [
                { time: Number(tl.p1.time), value: Number(tl.p1.value) },
                { time: Number(tl.p2.time), value: Number(tl.p2.value) }
            ].filter(p => Number.isFinite(p.time) && Number.isFinite(p.value));
            if (pts.length !== 2) return;

            pts.sort((a, b) => a.time - b.time);
            if (pts[0].time === pts[1].time) {
                pts[1].time = pts[0].time + 300;
            }

            try {
                const lineSeries = entry.chart.addSeries(LWC.LineSeries, {
                    color: tl.color || '#38bdf8',
                    lineWidth: Math.max(1, Math.min(6, Number(tl.width) || 2)),
                    priceLineVisible: false,
                    lastValueVisible: false,
                    crosshairMarkerVisible: true,
                    crosshairMarkerRadius: 4
                }, 0);
                lineSeries.setData(pts);
                entry.trendLineSeries.push(lineSeries);
            } catch (_) {}
        });

        if (entry.options && typeof entry.options.onTrendLinesChange === 'function') {
            entry.options.onTrendLinesChange(list.length, entry.drawMode, entry.pendingPoint);
        }
    }

    function setTrendLineDrawMode(containerId, active, style = {}) {
        const entry = tvChartInstances.get(containerId);
        if (!entry) return;
        entry.drawMode = Boolean(active);
        entry.pendingPoint = null;
        entry.drawStyle = {
            color: style.color || entry.drawStyle?.color || '#38bdf8',
            width: Math.max(1, Math.min(6, Number(style.width || entry.drawStyle?.width || 2)))
        };
        if (entry.container) {
            entry.container.style.cursor = entry.drawMode ? 'crosshair' : '';
        }
        if (entry.options && typeof entry.options.onTrendLinesChange === 'function') {
            const count = getTrendLinesForSymbol(entry.options.symbol).length;
            entry.options.onTrendLinesChange(count, entry.drawMode, entry.pendingPoint);
        }
    }

    function setTrendLineStyle(containerId, style = {}) {
        const entry = tvChartInstances.get(containerId);
        if (!entry) return;
        entry.drawStyle = {
            color: style.color || entry.drawStyle?.color || '#38bdf8',
            width: Math.max(1, Math.min(6, Number(style.width || entry.drawStyle?.width || 2)))
        };
    }

    function undoTrendLine(containerId, symbolOverride = null) {
        const entry = tvChartInstances.get(containerId);
        const sym = symbolOverride || entry?.options?.symbol || '^NSEI';
        const list = getTrendLinesForSymbol(sym);
        if (list.length > 0) {
            list.pop();
            saveTrendLinesForSymbol(sym, list);
        }
        if (entry) {
            entry.pendingPoint = null;
            syncTrendLinesOnEntry(entry);
        }
        return list.length;
    }

    function clearTrendLines(containerId, symbolOverride = null) {
        const entry = tvChartInstances.get(containerId);
        const sym = symbolOverride || entry?.options?.symbol || '^NSEI';
        saveTrendLinesForSymbol(sym, []);
        if (entry) {
            entry.pendingPoint = null;
            syncTrendLinesOnEntry(entry);
        }
        return 0;
    }

    function createTvChartInstance(container, candles, options, computed) {
        const LWC = window.LightweightCharts;
        if (!LWC || !container) return null;

        const pal = getThemePalette();
        const cfg = computed.cfg;
        const width = Math.max(320, container.clientWidth || 720);
        const height = Math.max(380, container.clientHeight || 560);
        const hasRealVolume = candles.some(c => Number(c.volume) > 0);
        const showVol = Boolean(cfg.vol.enabled) && hasRealVolume;

        container.innerHTML = '';

        const chart = LWC.createChart(container, {
            width,
            height,
            layout: {
                background: { type: LWC.ColorType.Solid, color: pal.bg },
                textColor: pal.textMuted,
                fontFamily: "'JetBrains Mono', 'Plus Jakarta Sans', monospace",
                fontSize: 12,
                panes: {
                    separatorColor: pal.border,
                    separatorHoverColor: pal.crosshair,
                    enableResize: true
                }
            },
            grid: {
                vertLines: { color: pal.grid },
                horzLines: { color: pal.grid }
            },
            crosshair: {
                mode: LWC.CrosshairMode.Normal,
                vertLine: { color: pal.crosshair, width: 1, style: LWC.LineStyle.Dashed, labelBackgroundColor: pal.crosshair },
                horzLine: { color: pal.crosshair, width: 1, style: LWC.LineStyle.Dashed, labelBackgroundColor: pal.crosshair }
            },
            rightPriceScale: {
                borderColor: pal.border,
                scaleMargins: { top: 0.08, bottom: 0.08 }
            },
            timeScale: {
                borderColor: pal.border,
                timeVisible: true,
                secondsVisible: false,
                rightOffset: 6,
                barSpacing: 8,
                minBarSpacing: 2.5
            },
            localization: {
                timeFormatter: (unixSec) => {
                    const d = new Date(unixSec * 1000);
                    const tf = options.interval || '5m';
                    if (tf === '1y' || tf === '5y') {
                        return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: '2-digit' });
                    }
                    return `${d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })} ${d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false })}`;
                }
            }
        });

        const priceFmt = getPrecisionForSymbol(options.symbol);
        const seriesMap = {};

        // Pane 0: Main Candlesticks
        const candleSeries = chart.addSeries(LWC.CandlestickSeries, {
            upColor: pal.upFill,
            downColor: pal.downFill,
            wickUpColor: pal.up,
            wickDownColor: pal.down,
            borderVisible: false,
            priceFormat: { type: 'price', precision: priceFmt.precision, minMove: priceFmt.minMove }
        }, 0);
        candleSeries.setData(candles.map(c => ({ time: c.time, open: c.open, high: c.high, low: c.low, close: c.close })));
        seriesMap.candles = candleSeries;

        // 1. EMA Cross (Default Short 20 & Long 60)
        if (cfg.emaCross.enabled) {
            seriesMap.emaShort = chart.addSeries(LWC.LineSeries, {
                color: cfg.emaCross.shortColor,
                lineWidth: cfg.emaCross.shortWidth,
                priceLineVisible: false,
                lastValueVisible: true,
                title: `EMA ${cfg.emaCross.shortLength}`
            }, 0);
            seriesMap.emaLong = chart.addSeries(LWC.LineSeries, {
                color: cfg.emaCross.longColor,
                lineWidth: cfg.emaCross.longWidth,
                priceLineVisible: false,
                lastValueVisible: true,
                title: `EMA ${cfg.emaCross.longLength}`
            }, 0);
            seriesMap.emaShort.setData(toLinePoints(candles, computed.emaShort));
            seriesMap.emaLong.setData(toLinePoints(candles, computed.emaLong));
        }

        // 2. Supertrend (Default Length 7, Factor 2) + Large BUY/SELL Markers on Exact Candle
        let markersPlugin = null;
        if (cfg.supertrend.enabled) {
            seriesMap.stUp = chart.addSeries(LWC.LineSeries, {
                color: cfg.supertrend.upColor,
                lineWidth: cfg.supertrend.width,
                priceLineVisible: false,
                lastValueVisible: false
            }, 0);
            seriesMap.stDown = chart.addSeries(LWC.LineSeries, {
                color: cfg.supertrend.downColor,
                lineWidth: cfg.supertrend.width,
                priceLineVisible: false,
                lastValueVisible: false
            }, 0);
            const split = toSupertrendSplitData(candles, computed.supertrend);
            seriesMap.stUp.setData(split.upData);
            seriesMap.stDown.setData(split.downData);

            try {
                if (typeof LWC.createSeriesMarkers === 'function') {
                    markersPlugin = LWC.createSeriesMarkers(candleSeries, buildSupertrendMarkers(computed.supertrend, cfg), { autoScale: true });
                }
            } catch (_) {}
        }

        // 3. VWAP (Default Source: (H+L+C)/3)
        if (cfg.vwap.enabled) {
            seriesMap.vwap = chart.addSeries(LWC.LineSeries, {
                color: cfg.vwap.color,
                lineWidth: cfg.vwap.width,
                lineStyle: LWC.LineStyle.Solid,
                priceLineVisible: false,
                lastValueVisible: true,
                title: 'VWAP'
            }, 0);
            seriesMap.vwap.setData(toLinePoints(candles, computed.vwap));
        }

        // 4. Bollinger Bands (Default Length 20, Mult 2, MA Type SMA)
        if (cfg.bb.enabled) {
            seriesMap.bbUpper = chart.addSeries(LWC.LineSeries, {
                color: cfg.bb.upperColor,
                lineWidth: cfg.bb.upperWidth,
                priceLineVisible: false,
                lastValueVisible: false
            }, 0);
            seriesMap.bbMid = chart.addSeries(LWC.LineSeries, {
                color: cfg.bb.basisColor,
                lineWidth: cfg.bb.basisWidth,
                lineStyle: LWC.LineStyle.Dashed,
                priceLineVisible: false,
                lastValueVisible: false
            }, 0);
            seriesMap.bbLower = chart.addSeries(LWC.LineSeries, {
                color: cfg.bb.lowerColor,
                lineWidth: cfg.bb.lowerWidth,
                priceLineVisible: false,
                lastValueVisible: false
            }, 0);
            seriesMap.bbUpper.setData(toLinePoints(candles, computed.bb.upper));
            seriesMap.bbMid.setData(toLinePoints(candles, computed.bb.middle));
            seriesMap.bbLower.setData(toLinePoints(candles, computed.bb.lower));
        }

        // 5. Pivot Table Levels (P, R1-R3, S1-S3 Horizontal Lines)
        const pivotPriceLines = [];
        const applyPivotPriceLines = (pivots, curCfg) => {
            while (pivotPriceLines.length) {
                const pl = pivotPriceLines.pop();
                try { candleSeries.removePriceLine(pl); } catch (_) {}
            }
            if (!curCfg.pivot.enabled || !pivots) return;
            const lw = curCfg.pivot.width || 1;
            const levels = [
                { key: 'P', price: pivots.P, color: curCfg.pivot.pColor || '#facc15', style: LWC.LineStyle.Solid },
                { key: 'R1', price: pivots.R1, color: curCfg.pivot.rColor || '#ef4444', style: LWC.LineStyle.Dashed },
                { key: 'R2', price: pivots.R2, color: curCfg.pivot.rColor || '#ef4444', style: LWC.LineStyle.Dotted },
                { key: 'R3', price: pivots.R3, color: curCfg.pivot.rColor || '#ef4444', style: LWC.LineStyle.Dotted },
                { key: 'S1', price: pivots.S1, color: curCfg.pivot.sColor || '#22c55e', style: LWC.LineStyle.Dashed },
                { key: 'S2', price: pivots.S2, color: curCfg.pivot.sColor || '#22c55e', style: LWC.LineStyle.Dotted },
                { key: 'S3', price: pivots.S3, color: curCfg.pivot.sColor || '#22c55e', style: LWC.LineStyle.Dotted }
            ];
            levels.forEach(lv => {
                if (!Number.isFinite(lv.price) || lv.price <= 0) return;
                try {
                    pivotPriceLines.push(candleSeries.createPriceLine({
                        price: lv.price,
                        color: lv.color,
                        lineWidth: lw,
                        lineStyle: lv.style,
                        axisLabelVisible: true,
                        title: lv.key
                    }));
                } catch (_) {}
            });
        };
        applyPivotPriceLines(computed.pivots, cfg);

        // 6. Sub-pane 1: Volume Histogram
        if (showVol) {
            const volPane = chart.addPane();
            try { volPane.setHeight(Math.max(56, Math.round(height * (cfg.vol.heightPct / 100)))); } catch (_) {}
            seriesMap.volume = volPane.addSeries(LWC.HistogramSeries, {
                priceFormat: { type: 'volume' },
                priceLineVisible: false,
                lastValueVisible: false
            });
            const upFill = hexToRgba(cfg.vol.upColor, 0.58);
            const downFill = hexToRgba(cfg.vol.downColor, 0.58);
            seriesMap.volume.setData(candles.map(c => ({
                time: c.time,
                value: c.volume,
                color: c.close >= c.open ? upFill : downFill
            })));
        }

        // Fit initial visible range
        if (options.visibleStartTime && candles.length > 5) {
            const fromTs = Number(options.visibleStartTime);
            const toTs = candles[candles.length - 1].time;
            if (Number.isFinite(fromTs) && fromTs < toTs) {
                try { chart.timeScale().setVisibleRange({ from: fromTs, to: toTs }); } catch (_) { chart.timeScale().fitContent(); }
            } else {
                chart.timeScale().fitContent();
            }
        } else {
            const maxBars = options.maxBars || 85;
            if (candles.length > maxBars) {
                try {
                    chart.timeScale().setVisibleRange({
                        from: candles[candles.length - maxBars].time,
                        to: candles[candles.length - 1].time
                    });
                } catch (_) {
                    chart.timeScale().fitContent();
                }
            } else {
                chart.timeScale().fitContent();
            }
        }

        // Crosshair hover OHLCV readout
        let hovering = false;
        const readoutEl = options.readoutId ? document.getElementById(options.readoutId) : null;
        chart.subscribeCrosshairMove((param) => {
            if (!readoutEl) return;
            if (!param || !param.time || !param.seriesData) {
                hovering = false;
                return;
            }
            const bar = param.seriesData.get(candleSeries);
            if (!bar) {
                hovering = false;
                return;
            }
            hovering = true;
            const d = new Date(Number(param.time) * 1000);
            const tStr = `${d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })} ${d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false })}`;
            const stUpPt = seriesMap.stUp ? param.seriesData.get(seriesMap.stUp) : null;
            const stDnPt = seriesMap.stDown ? param.seriesData.get(seriesMap.stDown) : null;
            const stStr = stUpPt && Number.isFinite(stUpPt.value)
                ? ` · ST BUY ${formatReadoutPrice(stUpPt.value, options.symbol)}`
                : (stDnPt && Number.isFinite(stDnPt.value) ? ` · ST SELL ${formatReadoutPrice(stDnPt.value, options.symbol)}` : '');
            readoutEl.textContent = `${tStr} · O ${formatReadoutPrice(bar.open, options.symbol)} · H ${formatReadoutPrice(bar.high, options.symbol)} · L ${formatReadoutPrice(bar.low, options.symbol)} · C ${formatReadoutPrice(bar.close, options.symbol)}${stStr}`;
        });

        // Double click toggles responsive in-app fullscreen
        if (!container.dataset.tvDblWired) {
            container.dataset.tvDblWired = '1';
            container.addEventListener('dblclick', (e) => {
                const cur = tvChartInstances.get(container.id);
                if (cur && cur.drawMode) return;
                e.preventDefault();
                if (typeof window.toggleInAppCandleFullscreen === 'function') {
                    window.toggleInAppCandleFullscreen();
                } else if (typeof window.openCandleChartFullscreenTab === 'function' && window.candleTabState) {
                    window.openCandleChartFullscreenTab(
                        window.candleTabState.symbol,
                        window.candleTabState.interval,
                        window.candleTabState.indicators
                    );
                }
            });
        }

        let roRaf = 0;
        let lastObservedW = width;
        let lastObservedH = height;
        const cancelResizeRaf = () => {
            if (roRaf) {
                cancelAnimationFrame(roRaf);
                roRaf = 0;
            }
        };
        const resizeObserver = new ResizeObserver((entries) => {
            const ent = entries[entries.length - 1];
            if (!ent) return;
            const w = Math.floor(ent.contentRect.width);
            const h = Math.floor(ent.contentRect.height);
            if (w <= 100 || h <= 140 || (w === lastObservedW && h === lastObservedH)) return;
            cancelResizeRaf();
            roRaf = requestAnimationFrame(() => {
                roRaf = 0;
                if (!container.isConnected) return;
                const curW = Math.floor(container.clientWidth || w);
                const curH = Math.floor(container.clientHeight || h);
                if (curW > 100 && curH > 140 && (curW !== lastObservedW || curH !== lastObservedH)) {
                    lastObservedW = curW;
                    lastObservedH = curH;
                    try { chart.applyOptions({ width: curW, height: curH }); } catch (_) {}
                }
            });
        });
        resizeObserver.observe(container);

        const structureKey = buildStructureKey(options, cfg, showVol, pal.light);
        const stateObj = {
            chart,
            container,
            candleSeries,
            seriesMap,
            candles,
            options,
            cfg,
            markersPlugin,
            resizeObserver,
            cancelResizeRaf,
            structureKey,
            applyPivotPriceLines,
            trendLineSeries: [],
            drawMode: Boolean(options.trendLineDrawMode),
            drawStyle: options.trendLineStyle || { color: '#38bdf8', width: 2 },
            pendingPoint: null,
            isHovering: () => hovering
        };

        // 7. Trend Line Interactive 2-Click Drawing Handler
        chart.subscribeClick((param) => {
            if (!stateObj.drawMode || !param || !param.point) return;
            const price = candleSeries.coordinateToPrice(param.point.y);
            if (!Number.isFinite(price)) return;

            let clickTime = Number(param.time);
            const arr = stateObj.candles;
            if (!Number.isFinite(clickTime) || clickTime <= 0) {
                const logical = chart.timeScale().coordinateToLogical(param.point.x);
                if (logical !== null && arr.length >= 2) {
                    const idx = Math.round(Number(logical));
                    const barStep = Math.max(60, arr[arr.length - 1].time - arr[arr.length - 2].time);
                    if (idx >= 0 && idx < arr.length) {
                        clickTime = arr[idx].time;
                    } else if (idx >= arr.length) {
                        clickTime = arr[arr.length - 1].time + (idx - (arr.length - 1)) * barStep;
                    } else {
                        clickTime = arr[0].time + idx * barStep;
                    }
                } else if (arr.length > 0) {
                    clickTime = arr[arr.length - 1].time;
                }
            }
            if (!Number.isFinite(clickTime) || clickTime <= 0) return;

            if (!stateObj.pendingPoint) {
                stateObj.pendingPoint = { time: clickTime, value: Number(price.toFixed(4)) };
                if (stateObj.options && typeof stateObj.options.onTrendLinesChange === 'function') {
                    const count = getTrendLinesForSymbol(stateObj.options.symbol).length;
                    stateObj.options.onTrendLinesChange(count, stateObj.drawMode, stateObj.pendingPoint);
                }
                return;
            }

            const p1 = stateObj.pendingPoint;
            const p2 = { time: clickTime, value: Number(price.toFixed(4)) };
            stateObj.pendingPoint = null;

            const sym = stateObj.options?.symbol || '^NSEI';
            const list = getTrendLinesForSymbol(sym);
            list.push({
                id: `tl_${Date.now()}`,
                p1,
                p2,
                color: stateObj.drawStyle?.color || '#38bdf8',
                width: stateObj.drawStyle?.width || 2
            });
            saveTrendLinesForSymbol(sym, list);
            stateObj.drawMode = false;
            container.style.cursor = '';
            syncTrendLinesOnEntry(stateObj);
        });

        container.style.cursor = stateObj.drawMode ? 'crosshair' : '';
        tvChartInstances.set(container.id, stateObj);
        syncTrendLinesOnEntry(stateObj);
        return stateObj;
    }

    function renderOrUpdateMainChart(containerId, rawCandles, options = {}) {
        const container = document.getElementById(containerId);
        if (!container || typeof window.LightweightCharts === 'undefined') return null;

        const candles = sanitizeCandlesForTv(rawCandles);
        if (candles.length === 0) return null;

        const computed = computeChartAnalysisAndSeries(candles, options);
        const cfg = computed.cfg;
        const hasRealVolume = candles.some(c => Number(c.volume) > 0);
        const showVol = Boolean(cfg.vol.enabled) && hasRealVolume;
        const structureKey = buildStructureKey(options, cfg, showVol, isLightTheme());

        const existing = tvChartInstances.get(containerId);
        if (!existing || existing.structureKey !== structureKey || Math.abs(candles.length - existing.candles.length) > 3) {
            const prevDrawMode = existing ? existing.drawMode : Boolean(options.trendLineDrawMode);
            const prevDrawStyle = existing ? existing.drawStyle : options.trendLineStyle;
            destroyTvChart(containerId);
            createTvChartInstance(container, candles, {
                ...options,
                trendLineDrawMode: prevDrawMode,
                trendLineStyle: prevDrawStyle
            }, computed);
        } else {
            const last = candles[candles.length - 1];
            const prevLen = existing.candles.length;
            let incrementalOk = false;
            if (candles.length === prevLen && last) {
                try {
                    existing.seriesMap.candles.update({ time: last.time, open: last.open, high: last.high, low: last.low, close: last.close });
                    const li = candles.length - 1;
                    if (existing.seriesMap.emaShort && Number.isFinite(computed.emaShort[li])) {
                        existing.seriesMap.emaShort.update({ time: last.time, value: computed.emaShort[li] });
                    }
                    if (existing.seriesMap.emaLong && Number.isFinite(computed.emaLong[li])) {
                        existing.seriesMap.emaLong.update({ time: last.time, value: computed.emaLong[li] });
                    }
                    if (existing.seriesMap.vwap && Number.isFinite(computed.vwap[li])) {
                        existing.seriesMap.vwap.update({ time: last.time, value: computed.vwap[li] });
                    }
                    if (existing.seriesMap.bbUpper && Number.isFinite(computed.bb.upper[li])) {
                        existing.seriesMap.bbUpper.update({ time: last.time, value: computed.bb.upper[li] });
                    }
                    if (existing.seriesMap.bbMid && Number.isFinite(computed.bb.middle[li])) {
                        existing.seriesMap.bbMid.update({ time: last.time, value: computed.bb.middle[li] });
                    }
                    if (existing.seriesMap.bbLower && Number.isFinite(computed.bb.lower[li])) {
                        existing.seriesMap.bbLower.update({ time: last.time, value: computed.bb.lower[li] });
                    }
                    if (existing.seriesMap.stUp && existing.seriesMap.stDown) {
                        const split = toSupertrendSplitData(candles, computed.supertrend);
                        existing.seriesMap.stUp.setData(split.upData);
                        existing.seriesMap.stDown.setData(split.downData);
                    }
                    if (existing.markersPlugin) {
                        existing.markersPlugin.setMarkers(buildSupertrendMarkers(computed.supertrend, cfg));
                    }
                    if (existing.seriesMap.volume) {
                        const upFill = hexToRgba(cfg.vol.upColor, 0.58);
                        const downFill = hexToRgba(cfg.vol.downColor, 0.58);
                        existing.seriesMap.volume.update({
                            time: last.time,
                            value: last.volume,
                            color: last.close >= last.open ? upFill : downFill
                        });
                    }
                    incrementalOk = true;
                } catch (_) {
                    incrementalOk = false;
                }
            }
            if (!incrementalOk) {
                existing.seriesMap.candles.setData(candles.map(c => ({ time: c.time, open: c.open, high: c.high, low: c.low, close: c.close })));
                if (existing.seriesMap.emaShort) existing.seriesMap.emaShort.setData(toLinePoints(candles, computed.emaShort));
                if (existing.seriesMap.emaLong) existing.seriesMap.emaLong.setData(toLinePoints(candles, computed.emaLong));
                if (existing.seriesMap.vwap) existing.seriesMap.vwap.setData(toLinePoints(candles, computed.vwap));
                if (existing.seriesMap.bbUpper) existing.seriesMap.bbUpper.setData(toLinePoints(candles, computed.bb.upper));
                if (existing.seriesMap.bbMid) existing.seriesMap.bbMid.setData(toLinePoints(candles, computed.bb.middle));
                if (existing.seriesMap.bbLower) existing.seriesMap.bbLower.setData(toLinePoints(candles, computed.bb.lower));
                if (existing.seriesMap.stUp && existing.seriesMap.stDown) {
                    const split = toSupertrendSplitData(candles, computed.supertrend);
                    existing.seriesMap.stUp.setData(split.upData);
                    existing.seriesMap.stDown.setData(split.downData);
                }
                if (existing.markersPlugin) {
                    existing.markersPlugin.setMarkers(buildSupertrendMarkers(computed.supertrend, cfg));
                }
                if (existing.seriesMap.volume) {
                    const upFill = hexToRgba(cfg.vol.upColor, 0.58);
                    const downFill = hexToRgba(cfg.vol.downColor, 0.58);
                    existing.seriesMap.volume.setData(candles.map(c => ({
                        time: c.time,
                        value: c.volume,
                        color: c.close >= c.open ? upFill : downFill
                    })));
                }
            }
            existing.candles = candles;
            existing.options = { ...existing.options, ...options };
            existing.cfg = cfg;
            existing.applyPivotPriceLines(computed.pivots, cfg);
        }

        return computed.analysis;
    }

    function zoomChart(containerId, action) {
        const entry = tvChartInstances.get(containerId);
        if (!entry) return;
        const ts = entry.chart.timeScale();
        if (action === 'reset') {
            ts.fitContent();
            return;
        }
        const range = ts.getVisibleLogicalRange();
        if (!range) return;
        const span = Math.max(8, range.to - range.from);
        if (action === 'zoom-in') {
            const shrink = span * 0.18;
            ts.setVisibleLogicalRange({ from: range.from + shrink, to: range.to });
        } else if (action === 'zoom-out') {
            const grow = span * 0.22;
            ts.setVisibleLogicalRange({ from: range.from - grow, to: range.to });
        } else if (action === 'pan-left') {
            const step = span * 0.25;
            ts.setVisibleLogicalRange({ from: range.from - step, to: range.to - step });
        } else if (action === 'pan-right') {
            const step = span * 0.25;
            ts.setVisibleLogicalRange({ from: range.from + step, to: range.to + step });
        }
    }

    function isChartHovering(containerId) {
        const entry = tvChartInstances.get(containerId);
        return entry ? entry.isHovering() : false;
    }

    // =====================================================================
    // APACHE ECHARTS v6 — Market Mood Index Gauge & Portfolio Analytics
    // =====================================================================
    function getOrCreateEChart(containerId) {
        const el = document.getElementById(containerId);
        if (!el || typeof window.echarts === 'undefined') return null;
        let rec = echartsInstances.get(containerId);
        if (!rec || rec.el !== el) {
            if (rec) {
                try { rec.cancelResizeRaf?.(); } catch (_) {}
                try { rec.resizeObserver?.disconnect(); } catch (_) {}
                try { rec.instance?.dispose(); } catch (_) {}
            }
            const instance = window.echarts.init(el, null, { renderer: 'canvas' });
            let roRaf = 0;
            const cancelResizeRaf = () => {
                if (roRaf) {
                    cancelAnimationFrame(roRaf);
                    roRaf = 0;
                }
            };
            const ro = new ResizeObserver(() => {
                cancelResizeRaf();
                roRaf = requestAnimationFrame(() => {
                    roRaf = 0;
                    if (!el.isConnected) return;
                    try { instance.resize(); } catch (_) {}
                });
            });
            ro.observe(el);
            rec = { el, instance, resizeObserver: ro, cancelResizeRaf, lastKind: null, lastPayload: null };
            echartsInstances.set(containerId, rec);
        }
        return rec;
    }

    function renderEChartsMmiGauge(containerId, mmi) {
        if (!mmi || !Number.isFinite(Number(mmi.value))) return;
        const rec = getOrCreateEChart(containerId);
        if (!rec) return;

        const val = Math.max(0, Math.min(100, Number(mmi.value)));
        const light = isLightTheme();
        const zoneLabel = val < 30 ? 'EXTREME FEAR' : (val < 50 ? 'FEAR' : (val < 70 ? 'GREED' : 'EXTREME GREED'));
        const zoneColor = val < 30 ? '#16a34a' : (val < 50 ? '#f59e0b' : (val < 70 ? '#f97316' : '#dc2626'));

        rec.lastKind = 'mmi';
        rec.lastPayload = mmi;

        rec.instance.setOption({
            backgroundColor: 'transparent',
            series: [{
                type: 'gauge',
                startAngle: 215,
                endAngle: -35,
                min: 0,
                max: 100,
                splitNumber: 4,
                radius: '92%',
                center: ['50%', '58%'],
                axisLine: {
                    lineStyle: {
                        width: 14,
                        color: [
                            [0.3, '#16a34a'],
                            [0.5, '#f59e0b'],
                            [0.7, '#f97316'],
                            [1.0, '#dc2626']
                        ]
                    }
                },
                pointer: {
                    icon: 'path://M12.8,0.7l12,40.1H0.7L12.8,0.7z',
                    length: '56%',
                    width: 8,
                    offsetCenter: [0, '-10%'],
                    itemStyle: { color: light ? '#0f172a' : '#f8fafc' }
                },
                axisTick: { length: 6, lineStyle: { color: 'auto', width: 1.5 } },
                splitLine: { length: 12, lineStyle: { color: 'auto', width: 2 } },
                axisLabel: {
                    color: light ? '#475569' : '#94a3b8',
                    fontSize: 10,
                    distance: 18,
                    formatter: (v) => (v === 0 || v === 50 || v === 100 ? String(v) : '')
                },
                title: {
                    offsetCenter: [0, '36%'],
                    fontSize: 11,
                    fontWeight: 700,
                    color: zoneColor
                },
                detail: {
                    valueAnimation: true,
                    fontSize: 28,
                    fontWeight: 800,
                    fontFamily: "'JetBrains Mono', monospace",
                    offsetCenter: [0, '14%'],
                    color: zoneColor,
                    formatter: (v) => v.toFixed(1)
                },
                data: [{ value: val, name: zoneLabel }]
            }]
        }, true);
    }

    function renderPortfolioAnalyticsCharts(portfolioItems, livePricesMap) {
        const allocEl = document.getElementById('port-echarts-allocation');
        const pnlEl = document.getElementById('port-echarts-pnl');
        if (!allocEl && !pnlEl) return;

        const light = isLightTheme();
        const textMuted = light ? '#64748b' : '#94a3b8';
        const textMain = light ? '#0f172a' : '#f8fafc';
        const gridColor = light ? 'rgba(15,23,42,0.08)' : 'rgba(148,163,184,0.12)';

        const bySymbol = new Map();
        (portfolioItems || []).forEach(item => {
            const sym = String(item.companySymbol || '').trim().toUpperCase();
            if (!sym) return;
            const qty = parseInt(item.quantity, 10) || 0;
            const buyRate = parseFloat(item.buyRate) || 0;
            const buyAmt = qty * buyRate;
            const hasSold = Boolean(item.sellRate && item.sellDate);
            const livePrice = livePricesMap && typeof livePricesMap.get === 'function' ? livePricesMap.get(item.companySymbol) : null;
            const refPrice = hasSold ? parseFloat(item.sellRate) : (Number.isFinite(livePrice) ? livePrice : buyRate);
            const pnl = (qty * refPrice) - buyAmt;
            const prev = bySymbol.get(sym) || { sym, invested: 0, pnl: 0, activeAmt: 0 };
            prev.invested += buyAmt;
            if (!hasSold) prev.activeAmt += buyAmt;
            prev.pnl += pnl;
            bySymbol.set(sym, prev);
        });

        const entries = Array.from(bySymbol.values());
        const allocList = entries
            .filter(e => e.activeAmt > 0 || e.invested > 0)
            .sort((a, b) => (b.activeAmt || b.invested) - (a.activeAmt || a.invested))
            .slice(0, 8);

        if (allocEl) {
            const rec = getOrCreateEChart('port-echarts-allocation');
            if (rec) {
                rec.lastKind = 'port-alloc';
                rec.lastPayload = { portfolioItems, livePricesMap };
                if (allocList.length === 0) {
                    rec.instance.setOption({
                        backgroundColor: 'transparent',
                        title: { text: 'No Holdings Yet', left: 'center', top: 'center', textStyle: { color: textMuted, fontSize: 13, fontWeight: 500 } },
                        series: []
                    }, true);
                } else {
                    rec.instance.setOption({
                        backgroundColor: 'transparent',
                        tooltip: { trigger: 'item', formatter: '{b}: ₹{c} ({d}%)' },
                        legend: { orient: 'vertical', right: 8, top: 'center', textStyle: { color: textMuted, fontSize: 11 } },
                        series: [{
                            type: 'pie',
                            radius: ['52%', '78%'],
                            center: ['36%', '50%'],
                            avoidLabelOverlap: true,
                            itemStyle: { borderRadius: 5, borderColor: light ? '#ffffff' : '#0d1526', borderWidth: 2 },
                            label: { show: false },
                            data: allocList.map(x => ({
                                name: x.sym,
                                value: Math.round(x.activeAmt > 0 ? x.activeAmt : x.invested)
                            }))
                        }]
                    }, true);
                }
            }
        }

        if (pnlEl) {
            const rec = getOrCreateEChart('port-echarts-pnl');
            if (rec) {
                rec.lastKind = 'port-pnl';
                rec.lastPayload = { portfolioItems, livePricesMap };
                const pnlTop = [...entries].sort((a, b) => Math.abs(b.pnl) - Math.abs(a.pnl)).slice(0, 8);
                if (pnlTop.length === 0) {
                    rec.instance.setOption({
                        backgroundColor: 'transparent',
                        title: { text: 'No P&L Data Yet', left: 'center', top: 'center', textStyle: { color: textMuted, fontSize: 13, fontWeight: 500 } },
                        series: []
                    }, true);
                } else {
                    rec.instance.setOption({
                        backgroundColor: 'transparent',
                        tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
                        grid: { left: 82, right: 24, top: 14, bottom: 26 },
                        xAxis: {
                            type: 'value',
                            axisLabel: { color: textMuted, fontSize: 10, formatter: (v) => (v >= 1000 || v <= -1000 ? `${(v / 1000).toFixed(1)}k` : v) },
                            splitLine: { lineStyle: { color: gridColor } }
                        },
                        yAxis: {
                            type: 'category',
                            data: pnlTop.map(x => x.sym).reverse(),
                            axisLabel: { color: textMain, fontSize: 11, fontWeight: 600 },
                            axisLine: { lineStyle: { color: gridColor } }
                        },
                        series: [{
                            type: 'bar',
                            barMaxWidth: 18,
                            data: pnlTop.map(x => ({
                                value: Number(x.pnl.toFixed(2)),
                                itemStyle: { color: x.pnl >= 0 ? '#22c55e' : '#ef4444', borderRadius: x.pnl >= 0 ? [0, 4, 4, 0] : [4, 0, 0, 4] }
                            })).reverse()
                        }]
                    }, true);
                }
            }
        }
    }

    function refreshThemes() {
        tvChartInstances.forEach((entry, containerId) => {
            if (entry.candles && entry.candles.length > 0) {
                renderOrUpdateMainChart(containerId, entry.candles, entry.options);
            }
        });
        echartsInstances.forEach((rec, containerId) => {
            if (rec.lastKind === 'mmi' && rec.lastPayload) {
                renderEChartsMmiGauge(containerId, rec.lastPayload);
            } else if (rec.lastKind === 'port-alloc' && rec.lastPayload) {
                renderPortfolioAnalyticsCharts(rec.lastPayload.portfolioItems, rec.lastPayload.livePricesMap);
            }
        });
    }

    window.RfTvCharts = {
        renderOrUpdateMainChart,
        zoomChart,
        isChartHovering,
        destroyTvChart,
        renderEChartsMmiGauge,
        renderPortfolioAnalyticsCharts,
        refreshThemes,
        getDefaultConfig,
        getTrendLinesForSymbol,
        setTrendLineDrawMode,
        setTrendLineStyle,
        undoTrendLine,
        clearTrendLines
    };
})();

// =========================================================================
// Rahul Finance — Super-Aggressive Intraday Engine Controller
// Runs dual-timeframe (3m & 5m) ultra-fast scans across:
//   - SPECIAL INDEX  (NIFTY, BANKNIFTY, SENSEX)
//   - SPECIAL EQUITY (10 High-Liquidity NSE F&O Stocks)
//   - SPECIAL MCX    (GOLDM, SILVERM)
// Pushes every qualifying signal (Momentum >= 80%) at 0ms into both
// Unified Live Signals & Notification Msg Feed with an INTRADAY badge,
// and executes strict IST Market-Close Auto Square-Off (15:15 / 23:15 IST).
// =========================================================================
(function () {
    'use strict';

    const SCAN_INTERVAL_MS = 45000;
    const SQOFF_CHECK_MS = 1000;
    const STORAGE_KEY = 'rf_intraday_scalp_signals_v1';

    const state = {
        signals: [],
        scanning: false,
        lastScanAt: 0,
        scanTimer: null,
        sqOffTimer: null,
        lastStatusText: 'ARMED · 3m/5m Dual-TF',
        lastError: ''
    };

    const getEngine = () => window.IntradayScalpingEngine;

    function isSignalNotExpired(sig) {
        if (!sig) return false;
        const expTag = sig.expiryTag || sig.expiry || '';
        if (!expTag || expTag === '--') return true;
        const mhEng = window.MasterHubEngine;
        if (mhEng && typeof mhEng.isContractExpired === 'function') {
            return !mhEng.isContractExpired(expTag);
        }
        return true;
    }

    function passesMinTargetPoints(sig) {
        if (!sig) return false;
        const mhEng = window.MasterHubEngine;
        if (mhEng && typeof mhEng.hasMinTargetPoints === 'function') {
            return mhEng.hasMinTargetPoints(sig, 15);
        }
        const entry = Number(sig.entry) || 0;
        const t1 = Number(sig.target1 ?? sig.tgt1) || 0;
        const t2 = Number(sig.target2 ?? sig.tgt2) || 0;
        if (entry <= 0) return false;
        const pts = t1 > 0 ? (t1 - entry) : (t2 > 0 ? (t2 - entry) : NaN);
        return Number.isFinite(pts) && pts > 15;
    }

    function loadLocal() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (!raw) return;
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) state.signals = parsed.filter(s => isSignalNotExpired(s) && passesMinTargetPoints(s)).slice(0, 120);
        } catch (_) {}
    }

    function saveLocal() {
        state.signals = state.signals.filter(s => isSignalNotExpired(s) && passesMinTargetPoints(s));
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(state.signals.slice(0, 120)));
        } catch (_) {}
    }

    function parseYahooBars(json) {
        if (Array.isArray(json?.candles) && json.candles.length > 0) {
            return json.candles
                .map(c => ({
                    time: Number(c.time),
                    open: Number(c.open),
                    high: Number(c.high),
                    low: Number(c.low),
                    close: Number(c.close),
                    volume: Number(c.volume) || 0
                }))
                .filter(b => Number.isFinite(b.time) && b.time > 0 && Number.isFinite(b.close) && b.close > 0);
        }
        const res = json?.chart?.result?.[0];
        const ts = res?.timestamp;
        const q = res?.indicators?.quote?.[0];
        if (!Array.isArray(ts) || !q || !Array.isArray(q.close)) return [];
        const bars = [];
        for (let i = 0; i < ts.length; i++) {
            const c = Number(q.close[i]);
            if (!Number.isFinite(c) || c <= 0) continue;
            bars.push({
                time: Number(ts[i]),
                open: Number(q.open?.[i] ?? c),
                high: Number(q.high?.[i] ?? c),
                low: Number(q.low?.[i] ?? c),
                close: c,
                volume: Number(q.volume?.[i]) || 0
            });
        }
        return bars;
    }

    function extractOptionQuote(chain, targetStrike, optType) {
        if (!chain || !Array.isArray(chain.rows) || chain.rows.length === 0) return null;
        const tStrike = Number(targetStrike);
        let best = null;
        let minDiff = Infinity;
        for (const r of chain.rows) {
            const s = Number(r.strike);
            if (!(s > 0)) continue;
            const d = Math.abs(s - tStrike);
            if (d < minDiff) { minDiff = d; best = r; }
        }
        if (!best) return null;
        const ltp = Number(optType === 'PE' ? best.peLtp : best.ceLtp);
        return {
            strike: String(best.strike),
            expiryTag: String(chain.expiryTag || chain.expiry || (Array.isArray(chain.expiries) && chain.expiries[0]) || ''),
            ltp: Number.isFinite(ltp) && ltp > 0 ? ltp : 0
        };
    }

    function pushSignalZeroDelay(sig, silent = false) {
        if (!sig) return;
        const payload = {
            ...sig,
            isIntraday: true,
            tradeType: 'INTRADAY',
            module: sig.module || `SPECIAL ${sig.segment}`,
            moduleLabel: sig.moduleLabel || `SPECIAL ${sig.segment}`
        };
        try {
            if (window.RfNotifHub && typeof window.RfNotifHub.upsertSignal === 'function') {
                window.RfNotifHub.upsertSignal(payload, { silent });
            }
        } catch (_) {}
        try {
            if (window.RfMasterHub && typeof window.RfMasterHub.onHubSignalUpdate === 'function') {
                window.RfMasterHub.onHubSignalUpdate(payload, {
                    isBrandNew: !silent && payload.status === 'OPEN',
                    silent
                });
            }
        } catch (_) {}
    }

    function updateStatusUi() {
        const el = document.getElementById('mh-intra-status');
        if (!el) return;
        const eng = getEngine();
        if (!eng) return;
        const nowMs = Date.now();
        const eqGate = eng.isNewIntradaySignalAllowed('INDEX', nowMs);
        const mcxGate = eng.isNewIntradaySignalAllowed('MCX', nowMs);
        if (state.scanning) {
            el.textContent = 'Scanning 3m/5m…';
            el.className = 'mh-intra-status is-scanning';
        } else if (eqGate.allowed || mcxGate.allowed) {
            const active = [eqGate.allowed ? 'IDX/EQ' : '', mcxGate.allowed ? 'MCX' : ''].filter(Boolean).join(' + ');
            el.textContent = `ACTIVE (${active})`;
            el.className = 'mh-intra-status is-active';
        } else {
            el.textContent = 'CUTOFF / STANDBY';
            el.className = 'mh-intra-status is-standby';
        }
    }

    async function scanInstrument(cfg) {
        const eng = getEngine();
        if (!eng) return null;
        const gate = eng.isNewIntradaySignalAllowed(cfg.segment, Date.now());
        if (!gate.allowed) return null;

        // Deduplicate: skip if an open intraday signal already exists for same symbol today
        const todayKey = eng.getIstClock(Date.now()).dateKey;
        const alreadyOpen = state.signals.some(s =>
            s.segment === cfg.segment &&
            s.symbol === cfg.symbol &&
            s.dateKey === todayKey &&
            s.status !== 'TGT_2_HIT' &&
            s.status !== 'SL_HIT' &&
            s.status !== 'AUTO_SQ_OFF'
        );
        if (alreadyOpen) return null;

        try {
            const [res3m, res5m, resOc] = await Promise.all([
                fetch(`/api/yahoo?symbol=${encodeURIComponent(cfg.chartSymbol)}&interval=3m&range=5d`, { cache: 'no-store' }),
                fetch(`/api/yahoo?symbol=${encodeURIComponent(cfg.chartSymbol)}&interval=5m&range=5d`, { cache: 'no-store' }),
                fetch(`/api/option-chain?symbol=${encodeURIComponent(cfg.symbol)}&full=1`, { cache: 'no-store' })
            ]);
            if (!res5m.ok) return null;
            const bars5m = parseYahooBars(await res5m.json());
            let bars3m = res3m.ok ? parseYahooBars(await res3m.json()) : [];
            if (bars3m.length < 30) bars3m = bars5m; // fallback if provider omits 3m bars

            const evalRes = eng.evaluateDualTimeframeIntraday(bars3m, bars5m, cfg, {
                nowMs: Date.now(),
                bypassWeekend: false
            });
            if (!evalRes || !evalRes.triggered || !evalRes.signal) return null;

            const sig = evalRes.signal;
            if (resOc && resOc.ok) {
                try {
                    const ocData = await resOc.json();
                    const q = extractOptionQuote(ocData, sig.strike, sig.optionType);
                    if (q) {
                        sig.strike = q.strike;
                        if (q.expiryTag) sig.expiryTag = q.expiryTag;
                        if (q.ltp > 0) {
                            const levels = eng.computeIntradayLevels(q.ltp, sig.spotAtr, sig.segment);
                            sig.entry = levels.entry;
                            sig.liveLtp = levels.entry;
                            sig.target1 = levels.target1;
                            sig.target2 = levels.target2;
                            sig.sl = levels.sl;
                            sig.isLiveOcLtp = true;
                        }
                    }
                } catch (_) {}
            }

            if (!passesMinTargetPoints(sig)) return null;

            if (window.RfMasterHub && typeof window.RfMasterHub.shouldBlockNewSignal === 'function' && window.RfMasterHub.shouldBlockNewSignal(sig)) {
                return null;
            }

            state.signals.unshift(sig);
            if (state.signals.length > 120) state.signals.length = 120;
            saveLocal();
            pushSignalZeroDelay(sig, false);
            return sig;
        } catch (_) {
            return null;
        }
    }

    async function scanAllSegments() {
        const eng = getEngine();
        if (!eng || state.scanning) return [];
        state.scanning = true;
        updateStatusUi();
        const found = [];
        try {
            const batchSize = 4;
            for (let i = 0; i < eng.ALL_UNIVERSE.length; i += batchSize) {
                const slice = eng.ALL_UNIVERSE.slice(i, i + batchSize);
                const results = await Promise.all(slice.map(scanInstrument));
                for (const r of results) {
                    if (r) found.push(r);
                }
            }
            state.lastScanAt = Date.now();
            return found;
        } finally {
            state.scanning = false;
            updateStatusUi();
        }
    }

    // Strict IST Market-Close Auto Square-Off Enforcer (15:15 INDEX/EQUITY, 23:15 MCX)
    function checkAutoSquareOff(nowMs = Date.now()) {
        const eng = getEngine();
        if (!eng) return 0;
        let closedCount = 0;
        try {
            if (window.RfMasterHub && typeof window.RfMasterHub.autoSquareOffIntraday === 'function') {
                closedCount = window.RfMasterHub.autoSquareOffIntraday(nowMs);
            }
        } catch (_) {}

        let localChanged = false;
        for (let i = 0; i < state.signals.length; i++) {
            const s = state.signals[i];
            if (!eng.shouldAutoSquareOff(s, nowMs)) continue;
            const livePx = Number(s.liveLtp || s.entry || 0);
            const updated = {
                ...s,
                status: 'AUTO_SQ_OFF',
                resultText: eng.formatAutoSqOffLabel(livePx),
                settledAtMs: nowMs
            };
            state.signals[i] = updated;
            localChanged = true;
            pushSignalZeroDelay(updated, false);
        }
        const beforeLen = state.signals.length;
        state.signals = state.signals.filter(isSignalNotExpired);
        if (localChanged || state.signals.length !== beforeLen) saveLocal();
        updateStatusUi();
        return closedCount;
    }

    function wireUi() {
        const btn = document.getElementById('mh-intra-scan-btn');
        if (btn && !btn.dataset.bound) {
            btn.dataset.bound = '1';
            btn.addEventListener('click', () => {
                scanAllSegments();
            });
        }
    }

    function init() {
        loadLocal();
        wireUi();
        updateStatusUi();
        checkAutoSquareOff(Date.now());
        if (!state.sqOffTimer) {
            state.sqOffTimer = setInterval(() => checkAutoSquareOff(Date.now()), SQOFF_CHECK_MS);
        }
        if (!state.scanTimer) {
            state.scanTimer = setInterval(() => scanAllSegments(), SCAN_INTERVAL_MS);
        }
        setTimeout(() => scanAllSegments(), 1200);
    }

    window.RfIntradayEngine = {
        scanNow: scanAllSegments,
        checkAutoSquareOff,
        getSignals: () => [...state.signals],
        getStatus: () => ({
            scanning: state.scanning,
            lastScanAt: state.lastScanAt,
            signalCount: state.signals.length
        })
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();

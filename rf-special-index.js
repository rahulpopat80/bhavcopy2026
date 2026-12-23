// =========================================================================
// Special Index — Standalone AI Scanner UI & Notification Hub Sync
// Exclusively for SENSEX, NIFTY 50, and BANK NIFTY (5m Super AI Confluence)
// Zero alterations to existing 4 segments, indicators, formulas, or columns.
// =========================================================================
(function () {
    'use strict';

    const STORAGE_KEY = 'rf_special_index_signals_v1';
    const SCAN_INTERVAL_MS = 15000;
    const MAX_HISTORY = 80;
    const MIN_CONFLUENCE_SCORE = 85;
    const COOLDOWN_MS = 15 * 60 * 1000;

    const state = {
        scanning: false,
        lastScanMs: 0,
        lastResults: [],
        history: [],
        emittedKeys: new Set(),
        timerId: null
    };

    function escapeHtml(s) {
        return String(s ?? '').replace(/[&<>"']/g, ch => (
            ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '"' ? '&quot;' : '&#39;'
        ));
    }

    function fmtNum(v, dec = 2) {
        const n = Number(v);
        if (!Number.isFinite(n)) return '--';
        return n.toLocaleString('en-IN', { minimumFractionDigits: dec, maximumFractionDigits: dec });
    }

    function loadHistory() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (!raw) return;
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
                state.history = parsed.slice(0, MAX_HISTORY);
                state.history.forEach(s => { if (s && s.id) state.emittedKeys.add(String(s.id)); });
            }
        } catch (_) {}
    }

    function saveHistory() {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(state.history.slice(0, MAX_HISTORY)));
        } catch (_) {}
    }

    function buildGaugeSvg(score, direction, isQualified) {
        const pct = Math.max(0, Math.min(100, Number(score) || 0));
        const r = 46;
        const circ = Math.PI * r; // semicircle
        const offset = circ * (1 - pct / 100);
        let stroke = '#475569';
        if (isQualified && direction === 'CALL') stroke = '#00D09C';
        else if (isQualified && direction === 'PUT') stroke = '#F23645';
        else if (pct >= 75) stroke = '#f59e0b';
        else if (pct >= 50) stroke = '#38bdf8';

        const statusLabel = isQualified
            ? (direction === 'CALL' ? 'STRONG CALL' : 'STRONG PUT')
            : (pct >= 75 ? 'BUILDING' : 'WAIT / FILTER');

        return `
            <div class="spi-gauge-wrap">
                <svg viewBox="0 0 120 72" class="spi-gauge-svg" aria-label="AI Confluence Score ${pct}%">
                    <path d="M 14 60 A 46 46 0 0 1 106 60" fill="none" stroke="#1e293b" stroke-width="10" stroke-linecap="round"></path>
                    <path d="M 14 60 A 46 46 0 0 1 106 60" fill="none" stroke="${stroke}" stroke-width="10" stroke-linecap="round"
                        stroke-dasharray="${circ.toFixed(2)}" stroke-dashoffset="${offset.toFixed(2)}"></path>
                </svg>
                <div class="spi-gauge-center">
                    <strong class="spi-gauge-pct" style="color:${stroke}">${pct}%</strong>
                    <span class="spi-gauge-tag">${escapeHtml(statusLabel)}</span>
                </div>
            </div>
        `;
    }

    function normalizeYahooCandles(json) {
        if (!json) return [];
        if (Array.isArray(json.candles) && json.candles.length) {
            return json.candles;
        }
        const res = json.chart?.result?.[0];
        if (!res) return [];
        const ts = res.timestamp || [];
        const q = res.indicators?.quote?.[0] || {};
        const out = [];
        for (let i = 0; i < ts.length; i++) {
            const o = q.open?.[i];
            const h = q.high?.[i];
            const l = q.low?.[i];
            const c = q.close?.[i];
            if (o == null || h == null || l == null || c == null) continue;
            out.push({
                time: ts[i],
                open: Number(o),
                high: Number(h),
                low: Number(l),
                close: Number(c),
                volume: Number(q.volume?.[i] || 0)
            });
        }
        return out;
    }

    function canonicalIdxBase(raw) {
        const s = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (s === 'NIFTY50' || s === 'NIFTY' || s === 'NSEI') return 'NIFTY';
        if (s === 'BANKNIFTY' || s === 'NSEBANK') return 'BANKNIFTY';
        if (s === 'SENSEX' || s === 'BSESN') return 'SENSEX';
        return s;
    }

    function canEmitSpecialSignal(sig, nowMs = Date.now()) {
        if (!sig) return false;
        const score = Number(sig.confluenceScore ?? sig.chancePct ?? 0);
        if (!Number.isFinite(score) || score < MIN_CONFLUENCE_SCORE) return false;
        const sigBase = canonicalIdxBase(sig.symbolBase || sig.symbol || sig.indexId);
        const sigStrike = String(sig.strike || '--').trim();
        const sigTs = Number(sig.createdMs) || nowMs;

        // 1. Check local Special Index history cooldown (15 min)
        for (const h of state.history) {
            if (!h) continue;
            const hBase = canonicalIdxBase(h.symbolBase || h.symbol || h.indexId);
            const hStrike = String(h.strike || '--').trim();
            const sameIdx = sigBase && hBase && sigBase === hBase;
            const sameStrike = sameIdx && sigStrike !== '--' && hStrike === sigStrike;
            if ((sameIdx || sameStrike) && Math.abs(sigTs - (Number(h.createdMs) || 0)) < COOLDOWN_MS) {
                return false;
            }
        }

        // 2. Check Master Notification Hub for OPEN active trade lock or 15-min cooldown
        try {
            const hub = window.RfNotifHub;
            if (hub && typeof hub.getEntries === 'function') {
                const entries = hub.getEntries() || [];
                for (const r of entries) {
                    if (!r) continue;
                    const rBase = canonicalIdxBase(r.symbolBase || r.symbol);
                    if (!sigBase || rBase !== sigBase) continue;
                    if (String(r.status || 'OPEN').toUpperCase() === 'OPEN') {
                        return false;
                    }
                    if (Math.abs(sigTs - (Number(r.createdMs) || 0)) < COOLDOWN_MS) {
                        return false;
                    }
                }
                const archive = (typeof hub.getArchive === 'function' ? hub.getArchive() : []) || [];
                for (const r of archive) {
                    if (!r) continue;
                    const rBase = canonicalIdxBase(r.symbolBase || r.symbol);
                    if (!sigBase || rBase !== sigBase) continue;
                    if (Math.abs(sigTs - (Number(r.createdMs) || 0)) < COOLDOWN_MS) {
                        return false;
                    }
                }
            }
        } catch (_) {}

        return true;
    }

    function pushSignalToMasterAndAlerts(sig) {
        if (!sig) return false;
        const dedupKey = String(sig.id);
        if (state.emittedKeys.has(dedupKey)) return false;
        if (!canEmitSpecialSignal(sig, Date.now())) return false;

        const rawScore = Math.round(Number(sig.confluenceScore ?? sig.chancePct ?? 0));
        const score = Math.min(95, rawScore);
        // Sync seamlessly into Regular Master Table & Notification Tab with glowing gold ★ SPECIAL INDEX badge
        // Uses existing moduleId='ai_charts' so all 4 existing modules & columns stay 100% untouched.
        let pushedRecord = null;
        try {
            if (window.RfNotifHub && typeof window.RfNotifHub.upsertSignal === 'function') {
                pushedRecord = window.RfNotifHub.upsertSignal({
                    id: sig.id,
                    moduleId: 'ai_charts',
                    symbol: sig.symbol,
                    symbolCode: sig.symbol,
                    symbolBase: sig.symbolBase,
                    side: sig.side,
                    optionType: sig.optionType,
                    strike: sig.strike,
                    expiry: sig.expiry,
                    lotSize: sig.lotSize,
                    entry: sig.entry,
                    liveLtp: sig.entry,
                    target1: sig.target1,
                    target2: sig.target2,
                    sl: sig.sl,
                    chancePct: score,
                    confluenceScore: score,
                    signalStrengthPct: score,
                    status: 'OPEN',
                    interval: '5m',
                    signalTimeSec: sig.signalTimeSec,
                    createdMs: sig.createdMs,
                    isLiveOcLtp: Boolean(sig.isLiveOption),
                    isSpecialIndex: true,
                    specialTag: '★ SPECIAL INDEX'
                });
            }
        } catch (_) {}

        // If Notification Hub rejected it via active-trade lock, cooldown, or < 85% filter, do not log or relay
        if (window.RfNotifHub && typeof window.RfNotifHub.upsertSignal === 'function' && !pushedRecord) {
            return false;
        }

        state.emittedKeys.add(dedupKey);
        state.history.unshift(sig);
        if (state.history.length > MAX_HISTORY) state.history.length = MAX_HISTORY;
        saveHistory();

        // Trigger existing Push / Telegram alert relay if configured
        try {
            if (window.RfPush && typeof window.RfPush.relayLiveSignal === 'function') {
                window.RfPush.relayLiveSignal({
                    id: sig.id,
                    title: `★ SPECIAL INDEX — ${sig.displayName} ${sig.strike} ${sig.optionType}`,
                    body: `${sig.side} (${sig.confluenceScore}% AI Confluence) | Entry ₹${fmtNum(sig.entry, 2)} | T1 ₹${fmtNum(sig.target1, 2)} (+${sig.target1Pts}) | T2 ₹${fmtNum(sig.target2, 2)} (+${sig.target2Pts}) | SL ₹${fmtNum(sig.sl, 0)}`,
                    symbol: sig.symbol,
                    side: sig.side,
                    strike: sig.strike,
                    entry: sig.entry,
                    target1: sig.target1,
                    target2: sig.target2,
                    sl: sig.sl,
                    module: '★ SPECIAL INDEX',
                    specialIndex: true
                });
            }
        } catch (_) {}

        return true;
    }

    function renderSessionBanner(results) {
        const banner = document.getElementById('spi-session-banner');
        if (!banner || !window.SpecialIndexEngine) return;
        const firstSession = results.find(r => r && r.session)?.session
            || window.SpecialIndexEngine.evaluateIstSession(Date.now(), '');
        const anyExpiry = results.some(r => r?.session?.isExpiryDay);

        banner.className = `spi-session-banner is-${firstSession.tone}`;
        banner.innerHTML = `
            <div class="spi-session-main">
                <i class="fa-solid ${firstSession.isHighMomentum ? 'fa-bolt' : 'fa-clock'}" aria-hidden="true"></i>
                <strong>${escapeHtml(firstSession.windowLabel)}</strong>
                <span class="spi-session-time">IST ${escapeHtml(firstSession.istTime)}</span>
            </div>
            <div class="spi-session-windows">
                <span class="spi-win-pill${firstSession.isHighMomentum ? ' is-live' : ''}">Prime 1: 9:25–11:30 AM</span>
                <span class="spi-win-pill${firstSession.isHighMomentum ? ' is-live' : ''}">Prime 2: 1:30–3:00 PM</span>
                ${anyExpiry ? `<span class="spi-theta-warn"><i class="fa-solid fa-triangle-exclamation"></i> Expiry Theta Decay Warning</span>` : ''}
            </div>
        `;
    }

    function renderScannerCards(results) {
        const grid = document.getElementById('spi-scanner-grid');
        if (!grid) return;

        grid.innerHTML = results.map(r => {
            const meta = r.meta || { id: r.indexId, label: r.indexId, exchange: '', lotSize: 0 };
            const isQual = Boolean(r.signal);
            const cardTone = isQual
                ? (r.direction === 'CALL' ? 'is-qual-call' : 'is-qual-put')
                : (r.score >= 75 ? 'is-building' : 'is-idle');

            if (!r.ready) {
                return `
                    <article class="spi-card is-idle">
                        <div class="spi-card-head">
                            <div>
                                <div class="spi-idx-name">${escapeHtml(meta.label)} <span class="spi-exch">${escapeHtml(meta.exchange)}</span></div>
                                <div class="spi-spot">Spot: <strong>${r.spot > 0 ? '₹' + fmtNum(r.spot, 2) : '--'}</strong></div>
                            </div>
                            <span class="spi-lot-tag">Lot ${meta.lotSize}</span>
                        </div>
                        <div class="spi-loading-msg">${escapeHtml(r.reason || 'Scanning 5m data...')}</div>
                    </article>
                `;
            }

            const lv = r.levels;
            const sideBadge = r.direction === 'CALL'
                ? '<span class="spi-side-pill is-call">CALL (CE)</span>'
                : (r.direction === 'PUT' ? '<span class="spi-side-pill is-put">PUT (PE)</span>' : '<span class="spi-side-pill is-neutral">NEUTRAL</span>');

            const checksHtml = (r.checks || []).map(ch => `
                <div class="spi-check ${ch.pass ? 'is-pass' : 'is-fail'}">
                    <span class="spi-check-lbl"><i class="fa-solid ${ch.pass ? 'fa-check' : 'fa-xmark'}"></i> ${escapeHtml(ch.label)} <em>${ch.weight}%</em></span>
                    <strong class="spi-check-val">${escapeHtml(ch.value)}</strong>
                </div>
            `).join('');

            const expiryNotice = r.session?.isExpiryDay
                ? `<div class="spi-card-expiry-warn"><i class="fa-solid fa-triangle-exclamation"></i> Expiry Day Today — Watch Theta Decay</div>`
                : '';

            const signalBanner = isQual
                ? `<div class="spi-signal-fire ${r.direction === 'CALL' ? 'is-call' : 'is-put'}">
                        <i class="fa-solid fa-star"></i> ★ SPECIAL INDEX ${escapeHtml(r.direction)} (${escapeHtml(r.signal.optionType)}) ACTIVE — ${r.score}% CONFLUENCE
                   </div>`
                : `<div class="spi-signal-wait">
                        Strict Filter: Signal fires ONLY at <strong>≥ 85%</strong> on confirmed 5m candle close with ADX &gt; 25 &amp; RSI Momentum
                   </div>`;

            return `
                <article class="spi-card ${cardTone}" data-spi-idx="${escapeHtml(meta.id)}">
                    <div class="spi-card-head">
                        <div>
                            <div class="spi-idx-name">${escapeHtml(meta.label)} <span class="spi-exch">${escapeHtml(meta.exchange)} · 5M</span></div>
                            <div class="spi-spot">Spot: <strong>${fmtNum(r.spot, 2)}</strong> · ATM: <strong>${escapeHtml(String(lv.atmStrike))}</strong></div>
                        </div>
                        <div class="spi-head-right">
                            ${sideBadge}
                            <span class="spi-lot-tag">Lot ${meta.lotSize}</span>
                        </div>
                    </div>

                    ${buildGaugeSvg(r.score, r.direction, isQual)}
                    ${signalBanner}
                    ${expiryNotice}

                    <div class="spi-levels-grid">
                        <div class="spi-lv"><span>Entry ${lv.isLiveOption ? '(Live OC)' : '(Est.)'}</span><strong>₹${fmtNum(lv.entry, 2)}</strong></div>
                        <div class="spi-lv is-tgt"><span>Target 1 (+${lv.target1Pts})</span><strong>₹${fmtNum(lv.target1, 2)}</strong></div>
                        <div class="spi-lv is-tgt"><span>Target 2 (+${lv.target2Pts})</span><strong>₹${fmtNum(lv.target2, 2)}</strong></div>
                        <div class="spi-lv is-sl"><span>SL (-${lv.slPts} | 0.8×ATR)</span><strong>₹${fmtNum(lv.sl, 0)}</strong></div>
                        <div class="spi-lv is-rr"><span>R:R (T1 / T2)</span><strong>1:${lv.rrRatio1} / 1:${lv.rrRatio2}</strong></div>
                        <div class="spi-lv"><span>ATR (14)</span><strong>${fmtNum(r.indicators.atr14, 1)}</strong></div>
                    </div>

                    <div class="spi-checks-list">
                        ${checksHtml}
                    </div>
                    ${r.indicators.rvolMode === 'range_proxy'
                        ? `<div class="spi-proxy-note">*Cash index feed reports 0 volume; RVOL uses 20-bar range-activity ratio proxy.</div>`
                        : ''}
                </article>
            `;
        }).join('');
    }

    function renderHistoryTable() {
        const tbody = document.getElementById('spi-history-tbody');
        const cntEl = document.getElementById('spi-history-count');
        if (cntEl) cntEl.textContent = String(state.history.length);
        if (!tbody) return;

        if (state.history.length === 0) {
            tbody.innerHTML = `<tr><td colspan="10" class="spi-empty-row">No ≥ 85% Special Index signals triggered yet. The scanner monitors SENSEX, NIFTY 50 &amp; BANK NIFTY on confirmed 5m candle closes and pushes qualifying setups to the Master Table &amp; Notification Tab.</td></tr>`;
            return;
        }

        tbody.innerHTML = state.history.map(s => {
            const dt = new Date(s.createdMs || Date.now());
            const timeStr = dt.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
            const sideCls = s.side === 'PUT' ? 'is-put' : 'is-call';
            return `
                <tr>
                    <td>${escapeHtml(timeStr)}</td>
                    <td><span class="notif-special-idx-badge">★ SPECIAL INDEX</span></td>
                    <td><strong>${escapeHtml(s.displayName)}</strong> ${escapeHtml(String(s.strike))}</td>
                    <td><span class="spi-side-pill ${sideCls}">${escapeHtml(s.side)} (${escapeHtml(s.optionType)})</span></td>
                    <td><strong>${s.confluenceScore}%</strong></td>
                    <td>₹${fmtNum(s.entry, 2)}</td>
                    <td class="is-pos">₹${fmtNum(s.target1, 2)} (+${s.target1Pts})</td>
                    <td class="is-pos">₹${fmtNum(s.target2, 2)} (+${s.target2Pts})</td>
                    <td class="is-neg">₹${fmtNum(s.sl, 0)} (-${s.slPts})</td>
                    <td>1:${s.rrRatio1}</td>
                </tr>
            `;
        }).join('');
    }

    async function fetchIndexBundle(meta) {
        const [candleRes, ocRes] = await Promise.allSettled([
            fetch(`/api/yahoo?symbol=${encodeURIComponent(meta.yahooSymbol)}&interval=5m`, { cache: 'no-store' }),
            fetch(`/api/option-chain?symbol=${encodeURIComponent(meta.ocSymbol)}&full=1`, { cache: 'no-store' })
        ]);

        let candles = [];
        if (candleRes.status === 'fulfilled' && candleRes.value.ok) {
            try { candles = normalizeYahooCandles(await candleRes.value.json()); } catch (_) {}
        }

        let optionChain = null;
        if (ocRes.status === 'fulfilled' && ocRes.value.ok) {
            try { optionChain = await ocRes.value.json(); } catch (_) {}
        }

        return window.SpecialIndexEngine.analyzeIndexConfluence({
            indexId: meta.id,
            candles,
            optionChain,
            nowMs: Date.now()
        });
    }

    async function runScan(manual = false) {
        if (!window.SpecialIndexEngine || state.scanning) return state.lastResults;
        state.scanning = true;
        const scanBtn = document.getElementById('spi-scan-now-btn');
        const statusEl = document.getElementById('spi-last-scan-label');
        if (scanBtn) scanBtn.classList.add('is-spinning');

        try {
            const results = await Promise.all(
                window.SpecialIndexEngine.SPECIAL_INDICES.map(meta => fetchIndexBundle(meta))
            );
            state.lastResults = results;
            state.lastScanMs = Date.now();

            let triggeredAny = false;
            for (const r of results) {
                if (r && r.signal) {
                    const pushed = pushSignalToMasterAndAlerts(r.signal);
                    if (pushed) triggeredAny = true;
                }
            }

            renderSessionBanner(results);
            renderScannerCards(results);
            renderHistoryTable();

            if (statusEl) {
                const tStr = new Date(state.lastScanMs).toLocaleTimeString('en-IN', {
                    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true, timeZone: 'Asia/Kolkata'
                });
                statusEl.textContent = manual
                    ? `Scanned at ${tStr} IST${triggeredAny ? ' — New ★ Signal!' : ''}`
                    : `Live · Last scan ${tStr} IST`;
            }
            return results;
        } finally {
            state.scanning = false;
            if (scanBtn) scanBtn.classList.remove('is-spinning');
        }
    }

    function openSpecialIndexTab() {
        document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('#main-app div[id$="-tab-content"], #main-app section[id$="-tab-content"]').forEach(el => el.classList.add('hidden'));
        const tabBtn = document.getElementById('tab-special-index');
        const pane = document.getElementById('special-index-tab-content');
        if (tabBtn) tabBtn.classList.add('active');
        if (pane) pane.classList.remove('hidden');
        window.RfTerminalUI?.updateActiveWorkspaceTitle?.();
        // Close mobile drawer if open
        document.body.classList.remove('sidebar-open');
        runScan(false);
    }

    function init() {
        loadHistory();
        const tabBtn = document.getElementById('tab-special-index');
        if (tabBtn && !tabBtn.dataset.bound) {
            tabBtn.dataset.bound = '1';
            tabBtn.addEventListener('click', openSpecialIndexTab);
        }
        const scanBtn = document.getElementById('spi-scan-now-btn');
        if (scanBtn && !scanBtn.dataset.bound) {
            scanBtn.dataset.bound = '1';
            scanBtn.addEventListener('click', () => runScan(true));
        }
        const clearBtn = document.getElementById('spi-clear-history-btn');
        if (clearBtn && !clearBtn.dataset.bound) {
            clearBtn.dataset.bound = '1';
            clearBtn.addEventListener('click', () => {
                state.history = [];
                saveHistory();
                renderHistoryTable();
            });
        }

        renderHistoryTable();
        if (window.SpecialIndexEngine) {
            renderSessionBanner([]);
        }
        // Start light background scan after app loads so >= 90% setups auto-alert even from other tabs
        setTimeout(() => runScan(false), 3500);
        if (!state.timerId) {
            state.timerId = setInterval(() => runScan(false), SCAN_INTERVAL_MS);
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

    window.RfSpecialIndex = {
        openTab: openSpecialIndexTab,
        runScan,
        pushSignalToMasterAndAlerts,
        getHistory: () => state.history.slice(),
        getLastResults: () => state.lastResults.slice()
    };
})();

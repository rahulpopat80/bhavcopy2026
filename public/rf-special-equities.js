// =========================================================================
// Special Equities — Standalone AI Scanner UI & Notification Hub Sync
// Exclusively for High-Momentum Liquid NSE F&O Stocks (5m Confluence)
// Strict Tab Isolation: renders ONLY inside #special-equities-tab-content
// =========================================================================
(function () {
    'use strict';

    const STORAGE_KEY = 'rf_special_equities_signals_v1';
    const CUSTOM_STOCKS_KEY = 'rf_special_equities_custom_v1';
    const SCAN_INTERVAL_MS = 15000;
    const BATCH_SIZE = 4;
    const MAX_HISTORY = 100;
    const MIN_CONFLUENCE_SCORE = 85;
    const COOLDOWN_MS = 15 * 60 * 1000;

    const state = {
        scanning: false,
        lastScanMs: 0,
        lastResults: [],
        history: [],
        customSymbols: [],
        emittedKeys: new Set(),
        filterText: '',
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

    function loadState() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed)) {
                    state.history = parsed.slice(0, MAX_HISTORY);
                    state.history.forEach(s => { if (s && s.id) state.emittedKeys.add(String(s.id)); });
                }
            }
        } catch (_) {}
        try {
            const rawCust = localStorage.getItem(CUSTOM_STOCKS_KEY);
            if (rawCust) {
                const parsed = JSON.parse(rawCust);
                if (Array.isArray(parsed)) {
                    state.customSymbols = parsed
                        .map(x => String(x || '').trim().toUpperCase().replace(/\.NS$/i, '').replace(/[^A-Z0-9&-]/g, ''))
                        .filter(Boolean)
                        .slice(0, 12);
                }
            }
        } catch (_) {}
    }

    function saveHistory() {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(state.history.slice(0, MAX_HISTORY)));
        } catch (_) {}
    }

    function saveCustomStocks() {
        try {
            localStorage.setItem(CUSTOM_STOCKS_KEY, JSON.stringify(state.customSymbols.slice(0, 12)));
        } catch (_) {}
    }

    function getActiveEquitiesList() {
        if (!window.SpecialEquitiesEngine) return [];
        const base = window.SpecialEquitiesEngine.DEFAULT_EQUITIES.slice();
        const seen = new Set(base.map(s => s.id));
        for (const sym of state.customSymbols) {
            if (!seen.has(sym)) {
                seen.add(sym);
                base.unshift(window.SpecialEquitiesEngine.buildStockMeta(sym));
            }
        }
        return base;
    }

    function canonicalEqBase(raw) {
        return String(raw || '').trim().toUpperCase().replace(/\.NS$/i, '').replace(/[^A-Z0-9&-]/g, '');
    }

    function buildGaugeSvg(score, direction, isQualified) {
        const pct = Math.max(0, Math.min(100, Number(score) || 0));
        const r = 46;
        const circ = Math.PI * r;
        const offset = circ * (1 - pct / 100);
        let stroke = '#475569';
        if (isQualified && direction === 'CALL') stroke = '#00D09C';
        else if (isQualified && direction === 'PUT') stroke = '#F23645';
        else if (pct >= 75) stroke = '#10b981';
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

    function canEmitSpecialEqSignal(sig, nowMs = Date.now()) {
        if (!sig) return false;
        const score = Number(sig.confluenceScore ?? sig.chancePct ?? 0);
        if (!Number.isFinite(score) || score < MIN_CONFLUENCE_SCORE) return false;
        const sigBase = canonicalEqBase(sig.symbolBase || sig.symbol || sig.assetId);
        const sigTs = Number(sig.createdMs) || nowMs;

        // 1. Check local Equities cooldown (15 min per stock)
        for (const h of state.history) {
            if (!h) continue;
            const hBase = canonicalEqBase(h.symbolBase || h.symbol || h.assetId);
            if (sigBase && hBase === sigBase && Math.abs(sigTs - (Number(h.createdMs) || 0)) < COOLDOWN_MS) {
                return false;
            }
        }

        // 2. Check Master Notification Hub Active Trade Lock & 15m cooldown
        try {
            const hub = window.RfNotifHub;
            if (hub && typeof hub.getEntries === 'function') {
                const entries = hub.getEntries() || [];
                for (const r of entries) {
                    if (!r) continue;
                    const rBase = canonicalEqBase(r.symbolBase || r.symbol);
                    if (!sigBase || rBase !== sigBase) continue;
                    if (String(r.status || 'OPEN').toUpperCase() === 'OPEN') return false;
                    if (Math.abs(sigTs - (Number(r.createdMs) || 0)) < COOLDOWN_MS) return false;
                }
                const archive = (typeof hub.getArchive === 'function' ? hub.getArchive() : []) || [];
                for (const r of archive) {
                    if (!r) continue;
                    const rBase = canonicalEqBase(r.symbolBase || r.symbol);
                    if (!sigBase || rBase !== sigBase) continue;
                    if (Math.abs(sigTs - (Number(r.createdMs) || 0)) < COOLDOWN_MS) return false;
                }
            }
        } catch (_) {}

        return true;
    }

    function pushSignalToMasterAndAlerts(sig) {
        if (!sig) return false;
        const dedupKey = String(sig.id);
        if (state.emittedKeys.has(dedupKey)) return false;
        if (!canEmitSpecialEqSignal(sig, Date.now())) return false;

        const rawScore = Math.round(Number(sig.confluenceScore ?? sig.chancePct ?? 0));
        const score = Math.min(95, rawScore);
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
                    target1Pts: sig.target1Pts,
                    target2Pts: sig.target2Pts,
                    slPts: sig.slPts,
                    target1Pct: sig.target1Pct,
                    target2Pct: sig.target2Pct,
                    slPct: sig.slPct,
                    optionAtr14: sig.optionAtr14,
                    chancePct: score,
                    confluenceScore: score,
                    signalStrengthPct: score,
                    status: 'OPEN',
                    interval: '5m',
                    signalTimeSec: sig.signalTimeSec,
                    createdMs: sig.createdMs,
                    confirmedClosedCandle: true,
                    isLiveOcLtp: Boolean(sig.isLiveOption),
                    isSpecialIndex: true,
                    isSpecialEquities: true,
                    specialGroup: 'equities',
                    specialTag: '★ SPECIAL EQUITIES'
                });
            }
        } catch (_) {}

        if (window.RfNotifHub && typeof window.RfNotifHub.upsertSignal === 'function' && !pushedRecord) {
            return false;
        }

        const mergedRec = {
            ...sig,
            confluenceScore: score,
            chancePct: score,
            status: pushedRecord?.status || 'OPEN',
            resultText: pushedRecord?.resultText || 'OPEN',
            liveLtp: Number(pushedRecord?.liveLtp) > 0 ? Number(pushedRecord.liveLtp) : sig.entry,
            pnl: Number.isFinite(Number(pushedRecord?.pnl)) ? Number(pushedRecord.pnl) : 0,
            pinned: Boolean(pushedRecord?.pinned)
        };
        state.emittedKeys.add(dedupKey);
        const existingIdx = state.history.findIndex(h => h && String(h.id) === dedupKey);
        if (existingIdx !== -1) state.history[existingIdx] = { ...state.history[existingIdx], ...mergedRec };
        else state.history.unshift(mergedRec);
        if (state.history.length > MAX_HISTORY) state.history.length = MAX_HISTORY;
        saveHistory();
        renderHistoryTable();

        try {
            if (window.RfPush && typeof window.RfPush.relayLiveSignal === 'function') {
                window.RfPush.relayLiveSignal({
                    id: sig.id,
                    title: `★ SPECIAL EQUITIES — ${sig.displayName} ${sig.strike} ${sig.optionType}`,
                    body: `${sig.side} (${score}% AI Confluence) | Entry ₹${fmtNum(sig.entry, 2)} | T1 ₹${fmtNum(sig.target1, 2)} (+${sig.target1Pts} pts / +${sig.target1Pct}%) | T2 ₹${fmtNum(sig.target2, 2)} (+${sig.target2Pts} pts / +${sig.target2Pct}%) | SL ₹${fmtNum(sig.sl, 2)} (-${sig.slPts} pts / -${sig.slPct}%)`,
                    symbol: sig.symbol,
                    side: sig.side,
                    strike: sig.strike,
                    entry: sig.entry,
                    target1: sig.target1,
                    target2: sig.target2,
                    sl: sig.sl,
                    module: '★ SPECIAL EQUITIES',
                    specialIndex: true,
                    specialEquities: true
                });
            }
        } catch (_) {}

        return true;
    }

    function renderSessionBanner(results) {
        const banner = document.getElementById('spe-session-banner');
        if (!banner || !window.SpecialEquitiesEngine) return;
        const firstSession = results.find(r => r && r.session)?.session
            || window.SpecialEquitiesEngine.evaluateNseSession(Date.now());

        banner.className = `spi-session-banner is-${firstSession.tone || 'closed'}`;
        banner.innerHTML = `
            <div class="spi-session-main">
                <i class="fa-solid ${firstSession.isHighMomentum ? 'fa-bolt' : 'fa-clock'}" aria-hidden="true"></i>
                <strong>${escapeHtml(firstSession.windowLabel || 'NSE Session')}</strong>
                <span class="spi-session-time">IST ${escapeHtml(firstSession.istTime || '--')}</span>
            </div>
            <div class="spi-session-windows">
                <span class="spi-win-pill${firstSession.isHighMomentum ? ' is-live' : ''}">Prime 1: 9:30–11:30 AM</span>
                <span class="spi-win-pill${firstSession.isHighMomentum ? ' is-live' : ''}">Prime 2: 1:30–3:00 PM</span>
            </div>
        `;
    }

    function renderScannerCards(results) {
        const grid = document.getElementById('spe-scanner-grid');
        if (!grid) return;

        const q = String(state.filterText || '').trim().toUpperCase();
        const visible = q
            ? results.filter(r => String(r.meta?.label || r.assetId || '').toUpperCase().includes(q))
            : results;

        if (!visible.length) {
            grid.innerHTML = `<div class="spi-card is-idle"><div class="spi-loading-msg">No matching NSE stock cards. Click <strong>+ Add &amp; Scan</strong> to scan any NSE symbol dynamically.</div></div>`;
            return;
        }

        grid.innerHTML = visible.map(r => {
            const meta = r.meta || { id: r.assetId, label: r.assetId, lotSize: 0 };
            const isCustom = state.customSymbols.includes(meta.id);
            const isQual = Boolean(r.signal);
            const cardTone = isQual
                ? (r.direction === 'CALL' ? 'is-qual-call' : 'is-qual-put')
                : (r.score >= 75 ? 'is-building' : 'is-idle');

            const removeBtn = isCustom
                ? `<button type="button" class="spe-remove-btn" data-spe-remove="${escapeHtml(meta.id)}" title="Remove custom stock">×</button>`
                : '';

            if (!r.ready) {
                return `
                    <article class="spi-card is-idle is-eq-card">
                        <div class="spi-card-head">
                            <div>
                                <div class="spi-idx-name">${escapeHtml(meta.label)} <span class="spi-exch">NSE F&amp;O</span></div>
                                <div class="spi-spot">Spot: <strong>${r.spot > 0 ? '₹' + fmtNum(r.spot, 2) : '--'}</strong></div>
                            </div>
                            <div class="spi-head-right">
                                <span class="spi-lot-tag">Lot ${meta.lotSize}</span>
                                ${removeBtn}
                            </div>
                        </div>
                        <div class="spi-loading-msg">${escapeHtml(r.reason || 'Scanning 5m NSE data...')}</div>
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

            const signalBanner = isQual
                ? `<div class="spi-signal-fire ${r.direction === 'CALL' ? 'is-call' : 'is-put'}">
                        <i class="fa-solid fa-star"></i> ★ SPECIAL EQUITIES ${escapeHtml(r.direction)} (${escapeHtml(r.signal.optionType)}) ACTIVE — ${Math.min(95, r.score)}% CONFLUENCE
                   </div>`
                : `<div class="spi-signal-wait">
                        Strict Filter: Fires ONLY at <strong>≥ 85%–95%</strong> on confirmed 5m close with 15m ORB, ADX &gt; 25 &amp; RVOL ≥ 2.0x
                   </div>`;

            return `
                <article class="spi-card is-eq-card ${cardTone}" data-spe-stock="${escapeHtml(meta.id)}">
                    <div class="spi-card-head">
                        <div>
                            <div class="spi-idx-name">${escapeHtml(meta.label)} <span class="spi-exch">NSE · 5M</span></div>
                            <div class="spi-spot">Spot: <strong>₹${fmtNum(r.spot, 2)}</strong> · ATM: <strong>${escapeHtml(String(lv.atmStrike))}</strong></div>
                        </div>
                        <div class="spi-head-right">
                            ${sideBadge}
                            <span class="spi-lot-tag">Lot ${lv.lotSize || meta.lotSize}</span>
                            ${removeBtn}
                        </div>
                    </div>

                    ${buildGaugeSvg(r.score, r.direction, isQual)}
                    ${signalBanner}

                    <div class="spi-levels-grid">
                        <div class="spi-lv"><span>Entry ${lv.isLiveOption ? '(Live OC)' : '(Est. Prem)'}</span><strong>₹${fmtNum(lv.entry, 2)}</strong></div>
                        <div class="spi-lv is-tgt"><span>Target 1 (+${lv.target1Pts} pts / +${lv.target1Pct}%)</span><strong>₹${fmtNum(lv.target1, 2)}</strong></div>
                        <div class="spi-lv is-tgt"><span>Target 2 (+${lv.target2Pts} pts / +${lv.target2Pct}%)</span><strong>₹${fmtNum(lv.target2, 2)}</strong></div>
                        <div class="spi-lv is-sl"><span>SL (-${lv.slPts} pts / -${lv.slPct}%)</span><strong>₹${fmtNum(lv.sl, 2)}</strong></div>
                        <div class="spi-lv is-rr"><span>R:R (T1 / T2)</span><strong>1:${lv.rrRatio1} / 1:${lv.rrRatio2}</strong></div>
                        <div class="spi-lv"><span>Opt ATR (14)</span><strong>₹${fmtNum(lv.optionAtr14, 2)}</strong></div>
                    </div>

                    <div class="spi-checks-list">
                        ${checksHtml}
                    </div>
                </article>
            `;
        }).join('');
    }

    function buildHistoryItemFromHub(r) {
        const entry = Number(r.entry) || 0;
        const t1 = Number(r.target1) || 0;
        const t2 = Number(r.target2) || 0;
        const sl = Number(r.sl) || 0;
        const t1Pts = Number(r.target1Pts) || (entry > 0 && t1 > 0 ? Math.round((t1 - entry) * 100) / 100 : 0);
        const t2Pts = Number(r.target2Pts) || (entry > 0 && t2 > 0 ? Math.round((t2 - entry) * 100) / 100 : 0);
        const slPts = Number(r.slPts) || (entry > 0 && sl > 0 ? Math.round((entry - sl) * 100) / 100 : 0);
        const t1Pct = Number(r.target1Pct) || (entry > 0 && t1Pts > 0 ? Math.round((t1Pts / entry) * 10000) / 100 : 0);
        const t2Pct = Number(r.target2Pct) || (entry > 0 && t2Pts > 0 ? Math.round((t2Pts / entry) * 10000) / 100 : 0);
        const slPct = Number(r.slPct) || (entry > 0 && slPts > 0 ? Math.round((slPts / entry) * 10000) / 100 : 0);
        const rr1 = slPts > 0 ? Math.round((t1Pts / slPts) * 100) / 100 : 0;
        return {
            id: String(r.id),
            symbol: r.symbol || r.symbolBase,
            symbolBase: r.symbolBase || r.symbol,
            displayName: r.symbolBase || r.symbol,
            side: r.side || 'CALL',
            optionType: r.optionType || (r.side === 'PUT' ? 'PE' : 'CE'),
            strike: String(r.strike || '--'),
            lotSize: Number(r.lotSize) || 0,
            entry,
            liveLtp: Number(r.liveLtp) > 0 ? Number(r.liveLtp) : entry,
            target1: t1,
            target2: t2,
            sl,
            target1Pts: t1Pts,
            target2Pts: t2Pts,
            slPts,
            target1Pct: t1Pct,
            target2Pct: t2Pct,
            slPct,
            optionAtr14: Number(r.optionAtr14) || 0,
            rrRatio1: Number(r.rrRatio1) || rr1,
            chancePct: Math.round(Number(r.chancePct ?? r.confluenceScore ?? 0)),
            confluenceScore: Math.round(Number(r.confluenceScore ?? r.chancePct ?? 0)),
            status: String(r.status || 'OPEN').toUpperCase(),
            resultText: r.resultText || String(r.status || 'OPEN'),
            pnl: Number.isFinite(Number(r.pnl)) ? Number(r.pnl) : 0,
            pinned: Boolean(r.pinned),
            createdMs: Number(r.createdMs) || Date.now(),
            isSpecialIndex: true,
            isSpecialEquities: true,
            specialGroup: 'equities',
            specialTag: '★ SPECIAL EQUITIES'
        };
    }

    function syncFromNotifHub(detail) {
        const hub = window.RfNotifHub;
        if (!hub || typeof hub.getSpecialEntries !== 'function') return;
        const reason = String(detail?.reason || 'sync');
        let changed = false;

        if ((reason === 'delete' || reason === 'clear') && Array.isArray(detail?.deletedIds) && detail.deletedIds.length) {
            const delSet = new Set(detail.deletedIds.map(String));
            const before = state.history.length;
            state.history = state.history.filter(h => h && !delSet.has(String(h.id)));
            detail.deletedIds.forEach(id => state.emittedKeys.delete(String(id)));
            if (state.history.length !== before) changed = true;
        }

        const hubEntries = hub.getSpecialEntries('equities') || [];
        const hubById = new Map(hubEntries.map(r => [String(r.id), r]));

        for (let i = 0; i < state.history.length; i++) {
            const h = state.history[i];
            if (!h) continue;
            const live = hubById.get(String(h.id));
            if (!live) {
                if (typeof hub.isDeletedRecord === 'function' && hub.isDeletedRecord(h)) {
                    state.history.splice(i, 1);
                    state.emittedKeys.delete(String(h.id));
                    i--;
                    changed = true;
                }
                continue;
            }
            const nextStatus = String(live.status || 'OPEN').toUpperCase();
            const nextLtp = Number(live.liveLtp) > 0 ? Number(live.liveLtp) : h.entry;
            const nextPnl = Number.isFinite(Number(live.pnl)) ? Number(live.pnl) : 0;
            const nextRes = live.resultText || nextStatus;
            const nextPin = Boolean(live.pinned);
            if (h.status !== nextStatus || Math.abs((Number(h.liveLtp) || 0) - nextLtp) > 0.005 || h.pnl !== nextPnl || h.resultText !== nextRes || Boolean(h.pinned) !== nextPin) {
                state.history[i] = { ...h, status: nextStatus, resultText: nextRes, liveLtp: nextLtp, pnl: nextPnl, pinned: nextPin, chancePct: Math.round(Number(live.chancePct ?? h.chancePct ?? 0)) };
                changed = true;
            }
            hubById.delete(String(h.id));
        }

        for (const r of hubById.values()) {
            const item = buildHistoryItemFromHub(r);
            state.history.push(item);
            state.emittedKeys.add(item.id);
            changed = true;
        }

        if (changed) {
            state.history.sort((a, b) => (Number(b.createdMs) || 0) - (Number(a.createdMs) || 0));
            if (state.history.length > MAX_HISTORY) state.history.length = MAX_HISTORY;
            saveHistory();
        }
        renderHistoryTable();
    }

    function fmtPnlMini(val) {
        const n = Math.round(Number(val) || 0);
        if (n === 0) return '₹0';
        return `${n > 0 ? '+' : '-'}₹${Math.abs(n).toLocaleString('en-IN')}`;
    }

    function renderHistoryTable() {
        const tbody = document.getElementById('spe-history-tbody');
        const cntEl = document.getElementById('spe-history-count');
        if (cntEl) cntEl.textContent = String(state.history.length);
        if (!tbody) return;

        if (state.history.length === 0) {
            tbody.innerHTML = `<tr><td colspan="10" class="spi-empty-row">No ≥ 85% Special Equities signals triggered yet. The scanner monitors 12 liquid NSE F&amp;O stocks (+ any custom added stock) on confirmed 5m candle closes and pushes qualifying setups to ALL &amp; Special Msg.</td></tr>`;
            return;
        }

        tbody.innerHTML = state.history.map(s => {
            const dt = new Date(s.createdMs || Date.now());
            const timeStr = dt.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
            const sideCls = s.side === 'PUT' ? 'is-put' : 'is-call';
            const st = String(s.status || 'OPEN').toUpperCase();
            const stLabel = s.resultText || (st === 'TGT_2_HIT' ? 'Tgt 2 Hit' : (st === 'TGT_1_HIT' ? 'Tgt 1 Hit' : (st === 'SL_HIT' ? 'SL Hit' : 'OPEN')));
            const stCls = (st === 'TGT_1_HIT' || st === 'TGT_2_HIT') ? 'is-tgt' : (st === 'SL_HIT' ? 'is-sl' : 'is-open');
            const ltpVal = Number(s.liveLtp) > 0 ? Number(s.liveLtp) : Number(s.entry) || 0;
            const pnlVal = Number(s.pnl) || 0;
            const pnlCls = pnlVal > 0 ? 'is-pos' : (pnlVal < 0 ? 'is-neg' : '');
            return `
                <tr data-sp-row-id="${escapeHtml(String(s.id || ''))}">
                    <td>${escapeHtml(timeStr)}</td>
                    <td><span class="notif-special-idx-badge is-equities">★ SPECIAL EQUITIES</span></td>
                    <td><strong>${escapeHtml(s.displayName)}</strong> ${escapeHtml(String(s.strike))}</td>
                    <td><span class="spi-side-pill ${sideCls}">${escapeHtml(s.side)} (${escapeHtml(s.optionType)})</span></td>
                    <td><strong>${s.confluenceScore || s.chancePct}%</strong></td>
                    <td>₹${fmtNum(s.entry, 2)}<span class="spi-live-sub">LTP ₹${fmtNum(ltpVal, 2)}</span></td>
                    <td class="is-pos">₹${fmtNum(s.target1, 2)} (+${s.target1Pts} pts / +${s.target1Pct}%)</td>
                    <td class="is-pos">₹${fmtNum(s.target2, 2)} (+${s.target2Pts} pts / +${s.target2Pct}%)</td>
                    <td class="is-neg">₹${fmtNum(s.sl, 2)} (-${s.slPts} pts / -${s.slPct}%)</td>
                    <td><div class="spi-rr-sync"><span>1:${s.rrRatio1}</span><button type="button" class="spi-row-del-btn" data-spe-del="${escapeHtml(String(s.id || ''))}" title="Delete from Special Equities & NOTIFICATION MSG" aria-label="Delete ${escapeHtml(s.displayName)}">×</button></div><span class="spi-status-mini ${stCls}">${escapeHtml(stLabel)}</span> <span class="spi-pnl-mini ${pnlCls}">${escapeHtml(fmtPnlMini(pnlVal))}</span></td>
                </tr>
            `;
        }).join('');
    }

    async function fetchEquityBundle(meta) {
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

        return window.SpecialEquitiesEngine.analyzeEquityConfluence({
            symbol: meta.id,
            meta,
            candles,
            optionChain,
            nowMs: Date.now()
        });
    }

    async function runScan(manual = false) {
        if (!window.SpecialEquitiesEngine || state.scanning) return state.lastResults;
        state.scanning = true;
        const scanBtn = document.getElementById('spe-scan-now-btn');
        const statusEl = document.getElementById('spe-last-scan-label');
        if (scanBtn) scanBtn.classList.add('is-spinning');

        try {
            const stocks = getActiveEquitiesList();
            const results = [];
            for (let i = 0; i < stocks.length; i += BATCH_SIZE) {
                const slice = stocks.slice(i, i + BATCH_SIZE);
                const chunk = await Promise.all(slice.map(meta => fetchEquityBundle(meta)));
                results.push(...chunk);
            }
            // Sort highest AI confluence score first so strongest setups sit at the top
            results.sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0));

            state.lastResults = results;
            state.lastScanMs = Date.now();

            let triggeredAny = false;
            for (const r of results) {
                if (r && r.signal) {
                    if (pushSignalToMasterAndAlerts(r.signal)) triggeredAny = true;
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
                    ? `Scanned ${stocks.length} stocks at ${tStr} IST${triggeredAny ? ' — New ★ Signal!' : ''}`
                    : `Live (${stocks.length} stocks) · ${tStr} IST`;
            }
            return results;
        } finally {
            state.scanning = false;
            if (scanBtn) scanBtn.classList.remove('is-spinning');
        }
    }

    function addCustomStock(rawSym) {
        const clean = canonicalEqBase(rawSym);
        if (!clean) return;
        if (!window.SpecialEquitiesEngine) return;
        const isDefault = window.SpecialEquitiesEngine.DEFAULT_EQUITIES.some(s => s.id === clean);
        if (!isDefault && !state.customSymbols.includes(clean)) {
            state.customSymbols.unshift(clean);
            if (state.customSymbols.length > 12) state.customSymbols.length = 12;
            saveCustomStocks();
        }
        state.filterText = '';
        const input = document.getElementById('spe-stock-search');
        if (input) input.value = '';
        runScan(true);
    }

    function removeCustomStock(sym) {
        const clean = canonicalEqBase(sym);
        state.customSymbols = state.customSymbols.filter(s => s !== clean);
        saveCustomStocks();
        state.lastResults = state.lastResults.filter(r => r.assetId !== clean);
        renderScannerCards(state.lastResults);
    }

    function openSpecialEquitiesTab() {
        document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('#main-app div[id$="-tab-content"], #main-app section[id$="-tab-content"]').forEach(el => el.classList.add('hidden'));
        const tabBtn = document.getElementById('tab-special-equities');
        const pane = document.getElementById('special-equities-tab-content');
        if (tabBtn) tabBtn.classList.add('active');
        if (pane) pane.classList.remove('hidden');
        window.RfTerminalUI?.updateActiveWorkspaceTitle?.();
        document.body.classList.remove('sidebar-open');
        runScan(false);
    }

    function init() {
        loadState();
        const tabBtn = document.getElementById('tab-special-equities');
        if (tabBtn && !tabBtn.dataset.bound) {
            tabBtn.dataset.bound = '1';
            tabBtn.addEventListener('click', openSpecialEquitiesTab);
        }
        const scanBtn = document.getElementById('spe-scan-now-btn');
        if (scanBtn && !scanBtn.dataset.bound) {
            scanBtn.dataset.bound = '1';
            scanBtn.addEventListener('click', () => runScan(true));
        }
        const clearBtn = document.getElementById('spe-clear-history-btn');
        if (clearBtn && !clearBtn.dataset.bound) {
            clearBtn.dataset.bound = '1';
            clearBtn.addEventListener('click', () => {
                if (window.RfNotifHub && typeof window.RfNotifHub.deleteSpecialGroupEntries === 'function') {
                    window.RfNotifHub.deleteSpecialGroupEntries('equities');
                }
                state.history = state.history.filter(h => h && h.pinned);
                saveHistory();
                renderHistoryTable();
            });
        }
        const tbody = document.getElementById('spe-history-tbody');
        if (tbody && !tbody.dataset.bound) {
            tbody.dataset.bound = '1';
            tbody.addEventListener('click', ev => {
                const delBtn = ev.target.closest('button[data-spe-del]');
                if (!delBtn) return;
                const id = delBtn.dataset.speDel;
                if (!id) return;
                if (window.RfNotifHub && typeof window.RfNotifHub.deleteEntriesByIds === 'function') {
                    window.RfNotifHub.deleteEntriesByIds([id], { allowPinned: true, group: 'equities' });
                }
                state.history = state.history.filter(h => h && String(h.id) !== String(id));
                state.emittedKeys.delete(String(id));
                saveHistory();
                renderHistoryTable();
            });
        }
        if (!window.__rfSpeSyncBound) {
            window.__rfSpeSyncBound = true;
            window.addEventListener('rf:special-sync', ev => syncFromNotifHub(ev?.detail));
        }
        const searchInput = document.getElementById('spe-stock-search');
        if (searchInput && !searchInput.dataset.bound) {
            searchInput.dataset.bound = '1';
            searchInput.addEventListener('input', () => {
                state.filterText = searchInput.value || '';
                renderScannerCards(state.lastResults);
            });
            searchInput.addEventListener('keydown', ev => {
                if (ev.key === 'Enter') {
                    ev.preventDefault();
                    addCustomStock(searchInput.value);
                }
            });
        }
        const addBtn = document.getElementById('spe-add-stock-btn');
        if (addBtn && !addBtn.dataset.bound) {
            addBtn.dataset.bound = '1';
            addBtn.addEventListener('click', () => {
                addCustomStock(searchInput ? searchInput.value : '');
            });
        }
        const grid = document.getElementById('spe-scanner-grid');
        if (grid && !grid.dataset.bound) {
            grid.dataset.bound = '1';
            grid.addEventListener('click', ev => {
                const rm = ev.target.closest('button[data-spe-remove]');
                if (rm) removeCustomStock(rm.dataset.speRemove);
            });
        }

        syncFromNotifHub({ reason: 'init' });
        if (window.SpecialEquitiesEngine) {
            renderSessionBanner([]);
            // Render initial placeholder cards immediately so the 12 core F&O stocks show instantly
            const placeholders = getActiveEquitiesList().map(meta => ({
                assetId: meta.id, meta, ready: false, score: 0, spot: 0, reason: 'Fetching live 5m NSE data...'
            }));
            state.lastResults = placeholders;
            renderScannerCards(placeholders);
        }
        setTimeout(() => runScan(false), 5500);
        if (!state.timerId) {
            state.timerId = setInterval(() => runScan(false), SCAN_INTERVAL_MS);
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

    window.RfSpecialEquities = {
        openTab: openSpecialEquitiesTab,
        runScan,
        addCustomStock,
        pushSignalToMasterAndAlerts,
        syncFromNotifHub,
        getHistory: () => state.history.slice(),
        getLastResults: () => state.lastResults.slice()
    };
})();

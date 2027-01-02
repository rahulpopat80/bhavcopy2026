// =========================================================================
// Rahul Finance — Other Equities Tab Controller
// Scans broad NSE-listed F&O equities (excluding the core 12 SPECIAL EQUITY
// stocks, explicitly including POWERINDIA + any user-added NSE symbol).
// - Strictly isolated: entries appear ONLY in Other Equities (never Master Hub).
// - Exact 19-column table layout matching Unified Live Signals & Notification Feed.
// - Live Signals + Contract Over sub-views with permanent TGT-2 LTP freeze.
// - Double-click any row -> Fullscreen Strike Chart (Escape returns here!).
// =========================================================================
(function () {
    'use strict';

    const STORAGE_KEY = 'rf_other_equities_state_v1';
    const CLOUD_DOC_ID = 'other_equities_v1';
    const SCAN_INTERVAL_MS = 5000;
    const LTP_POLL_MS = 3500;
    const MIN_PROBABILITY = 85;
    const MIN_TGT_POINTS = 30;
    const SCAN_BATCH_SIZE = 12;

    const state = {
        activeView: 'live', // 'live' | 'contract_over'
        signals: [],
        seenIds: new Set(),
        tombstones: {},
        pinnedKeys: {},
        customSymbols: [],
        scanning: false,
        ltpPolling: false,
        scanCursor: 0,
        ocCache: new Map(),
        confirmClearArmed: false,
        confirmClearTimer: null,
        scanTimer: null,
        ltpTimer: null,
        cloudUid: '',
        lastScanText: 'Ready'
    };

    const getMh = () => window.MasterHubEngine;
    const getOe = () => window.OtherEquitiesEngine;
    const getSe = () => window.SpecialEquityEngine;

    function esc(s) {
        return String(s ?? '').replace(/[&<>"']/g, ch => (
            ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '"' ? '&quot;' : '&#39;'
        ));
    }

    function fmtNum(v, dec = 2) {
        const n = Number(v);
        if (!Number.isFinite(n)) return '--';
        return n.toLocaleString('en-IN', { minimumFractionDigits: dec, maximumFractionDigits: dec });
    }

    function fmtSignedInr(v) {
        const n = Math.round(Number(v) || 0);
        return `${n < 0 ? '-' : (n > 0 ? '+' : '')}₹${Math.abs(n).toLocaleString('en-IN')}`;
    }

    function isTabVisible() {
        const pane = document.getElementById('other-equities-tab-content');
        return Boolean(pane && !pane.classList.contains('hidden'));
    }

    function isFrozen(sig) {
        const mh = getMh();
        if (mh && typeof mh.isLtpFrozen === 'function') return mh.isLtpFrozen(sig);
        return Boolean(sig && sig.status === 'TGT_2_HIT' && sig.optOutcomeConfirmed && Number(sig.frozenLtp || sig.liveLtp) > 0);
    }

    function normalizeOeSignal(raw) {
        const mh = getMh();
        const oe = getOe();
        if (!mh || !oe || !raw || typeof raw !== 'object') return null;
        const sym = oe.normalizeSymbol(raw.symbol || raw.script);
        if (!oe.isOtherEquitySymbol(sym)) return null;
        const norm = mh.normalizeMasterSignal({ ...raw, symbol: sym, segment: 'EQUITY', moduleLabel: 'OTHER EQUITIES' });
        if (!norm) return null;
        return {
            ...norm,
            exchange: String(raw.exchange || 'NSE').toUpperCase() === 'BSE' ? 'BSE' : 'NSE',
            isin: String(raw.isin || '').trim().toUpperCase(),
            segment: 'OTHER_EQUITY',
            module: 'OTHER EQUITIES',
            moduleLabel: 'OTHER EQUITIES',
            dedupKey: `OE|${String(raw.isin || sym).trim().toUpperCase()}|${norm.optionType}|${norm.expiryTag || '--'}|${norm.dateKey || ''}`
        };
    }

    function loadLocal() {
        const mh = getMh();
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (!raw) return;
            const parsed = JSON.parse(raw);
            if (!parsed || typeof parsed !== 'object') return;
            if (parsed.tombstones && typeof parsed.tombstones === 'object') state.tombstones = parsed.tombstones;
            if (parsed.pinnedKeys && typeof parsed.pinnedKeys === 'object') state.pinnedKeys = parsed.pinnedKeys;
            if (Array.isArray(parsed.seenIds)) state.seenIds = new Set(parsed.seenIds.map(String));
            if (Array.isArray(parsed.customSymbols)) state.customSymbols = parsed.customSymbols.filter(Boolean).slice(0, 120);
            if (Array.isArray(parsed.signals) && mh) {
                state.signals = parsed.signals
                    .map(normalizeOeSignal)
                    .filter(s => s && !mh.isContractExpired(s.expiryTag) && !mh.isTombstoned(s, state.tombstones, 0))
                    .map(s => ({ ...s, pinned: Boolean(s.pinned || state.pinnedKeys[s.id] || state.pinnedKeys[s.dedupKey]) }));
            }
        } catch (_) {}
    }

    function saveLocal() {
        const payload = {
            updatedAt: Date.now(),
            signals: state.signals.slice(0, 250),
            seenIds: Array.from(state.seenIds).slice(-1500),
            tombstones: state.tombstones,
            pinnedKeys: state.pinnedKeys,
            customSymbols: state.customSymbols.slice(0, 120)
        };
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
        } catch (_) {}
        try {
            window.dispatchEvent(new CustomEvent('rf:badges-refresh'));
        } catch (_) {}
        scheduleCloudSave(payload);
    }

    let cloudTimer = null;
    function scheduleCloudSave(payload) {
        if (cloudTimer) clearTimeout(cloudTimer);
        cloudTimer = setTimeout(() => {
            cloudTimer = null;
            try {
                if (!window.firebase || !window.firebase.auth || !window.firebase.firestore) return;
                const user = window.firebase.auth().currentUser;
                if (!user || !user.uid) return;
                window.firebase.firestore()
                    .collection('users').doc(user.uid)
                    .collection('appData').doc(CLOUD_DOC_ID)
                    .set(payload, { merge: true }).catch(() => {});
            } catch (_) {}
        }, 1200);
    }

    function markAllSeen() {
        let changed = false;
        for (const s of state.signals) {
            if (s?.id && !state.seenIds.has(s.id)) {
                state.seenIds.add(s.id);
                changed = true;
            }
        }
        if (changed) saveLocal();
    }

    function getUnseenCount() {
        let cnt = 0;
        for (const s of state.signals) {
            if (s?.id && !state.seenIds.has(s.id)) cnt += 1;
        }
        return cnt;
    }

    function upsertSignal(raw, { silent = false } = {}) {
        const mh = getMh();
        if (!mh) return null;
        const norm = normalizeOeSignal(raw);
        if (!norm) return null;
        if (mh.isContractExpired(norm.expiryTag)) return null;
        if (Number(norm.chancePct) < MIN_PROBABILITY) return null;
        const oe = getOe();
        if (oe && typeof oe.passesOtherEquityTargetRule === 'function') {
            if (!oe.passesOtherEquityTargetRule(norm, MIN_TGT_POINTS)) return null;
        } else if (!mh.hasMinTargetPoints(norm, MIN_TGT_POINTS)) {
            return null;
        }
        if (mh.isTombstoned(norm, state.tombstones, 0)) return null;

        const idx = state.signals.findIndex(s => s.id === norm.id || s.dedupKey === norm.dedupKey);
        if (idx !== -1) {
            const ex = state.signals[idx];
            if (isFrozen(ex)) return ex; // Never mutate confirmed TGT_2_HIT frozen LTP
            const nextLtp = norm.isLiveOcLtp && norm.liveLtp > 0 ? norm.liveLtp : (ex.liveLtp || norm.liveLtp);
            const updated = mh.reconcileMasterStatus(
                { ...ex, ...norm, id: ex.id, pinned: Boolean(ex.pinned || norm.pinned || state.pinnedKeys[ex.id]) },
                nextLtp,
                { fromLiveOc: Boolean(norm.isLiveOcLtp) }
            );
            state.signals[idx] = { ...updated, segment: 'OTHER_EQUITY', module: 'OTHER EQUITIES', moduleLabel: 'OTHER EQUITIES' };
            saveLocal();
            if (isTabVisible()) renderTable();
            return state.signals[idx];
        }

        state.signals.unshift(norm);
        saveLocal();
        if (!silent) {
            try { window.RfMasterAudio?.playCallBeep?.(false); } catch (_) {}
            try { window.dispatchEvent(new CustomEvent('rf:other-equity-signal', { detail: norm })); } catch (_) {}
        }
        if (isTabVisible()) renderTable();
        return norm;
    }

    async function fetchChainCached(sym, expiryIso = '') {
        const now = Date.now();
        const key = `${sym}::${expiryIso || 'NEAR'}`;
        const cached = state.ocCache.get(key);
        if (cached && (now - cached.ts) < 5000) return cached.data;
        try {
            const qs = new URLSearchParams({ symbol: sym, full: '1' });
            if (expiryIso) qs.set('expiry', expiryIso);
            const res = await fetch(`/api/option-chain?${qs.toString()}`, { cache: 'no-store' });
            if (!res.ok) return cached ? cached.data : null;
            const data = await res.json();
            state.ocCache.set(key, { ts: now, data });
            return data;
        } catch (_) {
            return cached ? cached.data : null;
        }
    }

    async function scanSingleStock(stock, { forceReport = false } = {}) {
        const se = getSe();
        const mh = getMh();
        if (!se || !mh || !stock) return null;
        try {
            const [candleRes, chain] = await Promise.all([
                fetch(`/api/yahoo?symbol=${encodeURIComponent(stock.yahoo)}&interval=5m&range=5d`, { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null),
                fetchChainCached(stock.oc)
            ]);
            if (!candleRes || !Array.isArray(candleRes.candles) || candleRes.candles.length < 30) return null;
            if (!chain || chain.noFno || !Array.isArray(chain.rows) || chain.rows.length === 0) return null;
            const candles = candleRes.candles
                .map(c => ({
                    time: Number(c.time),
                    open: Number(c.open),
                    high: Number(c.high),
                    low: Number(c.low),
                    close: Number(c.close),
                    volume: Math.max(0, Number(c.volume) || 0)
                }))
                .filter(c => Number.isFinite(c.time) && c.open > 0 && c.close > 0);
            if (candles.length < 30) return null;

            const now = Date.now();
            const oe = getOe();
            if (oe && typeof oe.evaluateOtherEquitySessionWindow === 'function' && !oe.evaluateOtherEquitySessionWindow(now).allowed) {
                return null;
            }
            const evalRes = se.evaluateStockSetup(candles, { symbol: stock.symbol, nowMs: now });
            if (!evalRes || !evalRes.allFivePositive || !evalRes.rawAlignedSignal) return null;
            const chance = Number(evalRes.chancePct ?? 0);
            if (!forceReport && chance < MIN_PROBABILITY) return null;
            if (chance < MIN_PROBABILITY) return null;

            const side = evalRes.rawAlignedSignal === 'PE' ? 'PE' : 'CE';
            const contract = se.resolveAtmOptionContract(chain, side);
            if (!contract || !(contract.ltp > 0)) return null;
            const levels = se.computeOptionLevels(contract.ltp, evalRes.atr14 || (contract.spotPrice * 0.008));
            if (!levels || !(levels.target1 > contract.ltp + MIN_TGT_POINTS)) return null;

            const ist = mh.getIstParts(now);
            const sig = {
                id: `oe_${stock.symbol}_${side}_${contract.strike}_${contract.expiryTag}_${ist.dateKey}`,
                symbol: stock.symbol,
                segment: 'OTHER_EQUITY',
                moduleLabel: 'OTHER EQUITIES',
                optionType: side,
                strike: String(contract.strike),
                expiry: contract.expiry || '',
                expiryTag: contract.expiryTag || '--',
                lotSize: contract.lotSize || stock.defaultLot || 1,
                entry: contract.ltp,
                liveLtp: contract.ltp,
                target1: levels.target1,
                target2: levels.target2,
                sl: levels.sl,
                chancePct: chance,
                status: 'OPEN',
                isLiveOcLtp: true,
                optOutcomeConfirmed: false,
                timestampMs: now,
                dateKey: ist.dateKey,
                dateStr: ist.dateShort,
                timeStr: ist.time12
            };
            return upsertSignal(sig, { silent: false });
        } catch (_) {
            return null;
        }
    }

    function getFullUniverse() {
        const oe = getOe();
        if (!oe) return [];
        const list = [...oe.OTHER_EQUITIES_UNIVERSE];
        const seen = new Set(list.map(x => x.symbol));
        for (const sym of state.customSymbols) {
            const desc = oe.buildStockDescriptor(sym);
            if (desc && !seen.has(desc.symbol)) {
                seen.add(desc.symbol);
                list.unshift(desc);
            }
        }
        return list;
    }

    async function runUniverseScan({ full = false } = {}) {
        if (state.scanning) return;
        const mh = getMh();
        state.scanning = true;
        if (full) updateStatusUi();
        try {
            const url = full ? '/api/other-equities-scan?force=1' : '/api/other-equities-scan';
            const res = await fetch(url, { cache: 'no-store' });
            if (res.ok) {
                const data = await res.json();
                if (data && data.ok) {
                    let added = 0;
                    const incoming = Array.isArray(data.signals) ? data.signals : [];
                    for (const raw of incoming) {
                        const before = state.signals.length;
                        const saved = upsertSignal(raw, { silent: false });
                        if (saved && state.signals.length > before) added += 1;
                    }
                    const ist = mh ? mh.getIstParts(Date.now()) : { time12: '' };
                    const nseCnt = Number(data.nseCount) || Number(data.universeCount) || 0;
                    const bseCnt = Number(data.bseUniqueCount) || 0;
                    const dupCnt = Number(data.duplicatesRemovedCount) || 0;
                    const durSec = data.scanDurationMs ? `${(data.scanDurationMs / 1000).toFixed(1)}s` : 'live';
                    const sessLabel = data.session && !data.session.allowed ? ` · ${data.session.label}` : '';
                    const waitTxt = Number(data.alignedWaitingCount) > 0 ? ` · ${data.alignedWaitingCount} queued` : '';
                    const uTxt = bseCnt > 0 ? `NSE ${nseCnt} + BSE ${bseCnt} (${dupCnt} dupes removed)` : `ALL ${nseCnt} NSE F&O`;
                    state.lastScanText = `${uTxt} · ${durSec} · ${incoming.length} (>30 pts)${added ? ` +${added}` : ''}${waitTxt}${sessLabel} · ${ist.time12}`;
                    return;
                }
            }
            const ist = mh ? mh.getIstParts(Date.now()) : { time12: '' };
            state.lastScanText = `Scanner reconnecting… ${ist.time12}`;
        } catch (_) {
            const ist = mh ? mh.getIstParts(Date.now()) : { time12: '' };
            state.lastScanText = `Scanner offline · ${ist.time12}`;
        } finally {
            state.scanning = false;
            updateStatusUi();
        }
    }

    async function pollLiveLtps() {
        const mh = getMh();
        if (!mh || state.ltpPolling || !state.signals.length) return;
        const now = Date.now();
        const eligible = state.signals.filter(s => s && !isFrozen(s) && !mh.isContractExpired(s.expiryTag, now));
        if (!eligible.length) return;
        if (!mh.isSegmentMarketOpen('EQUITY', now)) return;

        state.ltpPolling = true;
        try {
            const targets = new Map();
            for (const s of eligible) {
                const expIso = mh.expiryTagToIso(s.expiryTag);
                const key = `${s.symbol}::${expIso || 'NEAR'}`;
                if (!targets.has(key)) targets.set(key, { sym: s.symbol, expIso });
            }
            const chains = new Map();
            await Promise.all(Array.from(targets.entries()).map(async ([k, t]) => {
                const c = await fetchChainCached(t.sym, t.expIso);
                if (c) chains.set(k, c);
            }));

            let mutated = false;
            for (let i = 0; i < state.signals.length; i++) {
                const sig = state.signals[i];
                if (!sig || isFrozen(sig) || mh.isContractExpired(sig.expiryTag, now)) continue;
                const expIso = mh.expiryTagToIso(sig.expiryTag);
                const chain = chains.get(`${sig.symbol}::${expIso || 'NEAR'}`);
                if (!chain) continue;
                const ltp = mh.extractExactStrikeLtp(chain, sig.strike, sig.optionType, sig.expiryTag, { allowHolidayShift: true });
                if (!(ltp > 0)) continue;
                const isHolidayHealed = Boolean(
                    chain.resolvedHolidayExpiry === true
                    && !mh.doesExpiryMatch(sig.expiryTag, chain.expiry || chain.expiryTag)
                    && mh.isHolidayShiftedExpiryMatch(sig.expiryTag, chain.expiry || chain.expiryTag, 3)
                );
                const resolvedExpiryTag = isHolidayHealed ? mh.isoToExpiryTag(chain.expiry || chain.expiryTag) : '';
                const updated = mh.reconcileMasterStatus(sig, ltp, { fromLiveOc: true, resolvedExpiryTag });
                state.signals[i] = { ...updated, segment: 'OTHER_EQUITY', module: 'OTHER EQUITIES', moduleLabel: 'OTHER EQUITIES' };
                mutated = true;
            }
            if (mutated) {
                saveLocal();
                if (isTabVisible()) renderTable();
            }
        } finally {
            state.ltpPolling = false;
        }
    }

    function updateStatusUi() {
        const el = document.getElementById('oe-status-pill');
        if (!el) return;
        el.textContent = state.scanning ? 'SCANNING NSE+BSE…' : state.lastScanText;
        el.classList.toggle('is-live', !state.scanning);
    }

    function getRowsForView(view) {
        const mh = getMh();
        if (!mh) return [];
        const v = view || state.activeView;
        const rows = v === 'contract_over'
            ? state.signals.filter(s => mh.isContractOver(s))
            : state.signals.filter(s => !mh.isContractOver(s));
        return mh.sortMasterRows(rows);
    }

    function getResBadgeClass(status) {
        if (status === 'TGT_2_HIT' || status === 'TGT_1_HIT') return 'is-win';
        if (status === 'SL_HIT') return 'is-loss';
        if (status === 'AUTO_SQ_OFF') return 'is-sqoff';
        return 'is-open';
    }

    function renderTable() {
        const mh = getMh();
        const tbody = document.getElementById('oe-table-tbody');
        if (!tbody) return;

        const liveRows = getRowsForView('live');
        const overRows = getRowsForView('contract_over');
        const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = String(v); };
        setTxt('oe-cnt-live', liveRows.length);
        setTxt('oe-cnt-over', overRows.length);

        const rows = state.activeView === 'contract_over' ? overRows : liveRows;
        setTxt('oe-table-count', `${rows.length} ${state.activeView === 'contract_over' ? 'Over' : 'Open'}`);

        if (!rows.length) {
            const msg = state.activeView === 'contract_over'
                ? 'No settled Other Equities trades yet. Confirmed <strong>TGT 2 HIT</strong> (with permanently frozen LTP), <strong>SL HIT</strong>, and <strong>AUTO SQ-OFF</strong> rows appear here.'
                : 'No active Other Equities suggestions yet. Auto-scans <strong>ALL NSE + BSE equities</strong> (deduplicated, excl. core 12) every <strong>5s</strong> with Master Hub Equity indicators (5/5, <strong>≥ 85%</strong>) &amp; Target Points <strong>&gt; 30</strong>.';
            tbody.innerHTML = `<tr><td colspan="19" class="mh-empty-row">${msg}</td></tr>`;
            return;
        }

        const fmtPts = (val) => {
            const n = Number(val);
            if (!Number.isFinite(n)) return '--';
            const r = Math.round(n * 10) / 10;
            return `${r > 0 ? '+' : ''}${Number.isInteger(r) ? r : r.toFixed(1)}`;
        };
        const now = Date.now();
        tbody.innerHTML = rows.map(sig => {
            const shortSide = sig.optionType === 'PE' ? 'PE' : 'CE';
            const sideCls = shortSide === 'PE' ? 'is-pe' : 'is-ce';
            const resCls = getResBadgeClass(sig.status);
            const pnlCls = sig.pnl > 0 ? 'is-pos' : (sig.pnl < 0 ? 'is-neg' : '');
            const chgCls = sig.changePct > 0 ? 'is-pos' : (sig.changePct < 0 ? 'is-neg' : '');
            const isOver = Boolean(mh && mh.isContractOver(sig));
            const frozen = isFrozen(sig);
            const durText = (isOver && mh) ? mh.formatDurationLabel(sig.timestampMs, sig.settledAtMs) : '';
            const agoText = (!isOver && mh) ? mh.formatMinAgoSuffix(sig.timestampMs, now) : '';
            const narration = (mh && typeof mh.formatNarration === 'function')
                ? mh.formatNarration(sig)
                : `${sig.symbol} ${shortSide} ${sig.strike || ''}`.trim();
            const entry = Number(sig.entry) || 0;
            const p1 = Number(sig.target1) > 0 && entry > 0 ? (Number(sig.target1) - entry) : NaN;
            const p2 = Number(sig.target2) > 0 && entry > 0 ? (Number(sig.target2) - entry) : NaN;
            const tgtPtsTxt = (Number.isFinite(p1) && Number.isFinite(p2))
                ? `${fmtPts(p1)} / ${fmtPts(p2)}`
                : (Number.isFinite(p1) ? `${fmtPts(p1)} pts` : '--');

            return `
                <tr data-oe-id="${esc(sig.id)}" class="${sig.pinned ? 'is-pinned' : ''}" title="Double-click to open Strike Chart (${esc(sig.symbol)} ${esc(sig.strike)} ${shortSide}) — ESC returns to Other Equities">
                    <td class="mh-num">${esc(sig.dateStr || '--')}</td>
                    <td class="mh-num mh-time-cell">
                        <span class="mh-time-main">${esc(sig.timeStr || '--')}</span>
                        ${durText ? `<span class="mh-dur-badge" data-f="dur" title="Completed in ${esc(durText)}">⏱ ${esc(durText)}</span>` : (agoText ? `<span class="mh-min-ago" data-f="ago" data-ts="${Number(sig.timestampMs) || 0}">${esc(agoText)}</span>` : '')}
                    </td>
                    <td class="mh-tab-cell"><span class="mh-seg-badge is-other-eq">${esc(sig.exchange === 'BSE' ? 'BSE EQ' : 'NSE EQ')}</span></td>
                    <td class="mh-side-cell"><span class="mh-side-pill ${sideCls}">${shortSide}</span></td>
                    <td class="mh-sym-cell"><strong>${esc(sig.symbol)}</strong></td>
                    <td class="mh-num">${esc(sig.expiryTag || '--')}</td>
                    <td class="mh-num">${esc(sig.strike || '--')}</td>
                    <td class="mh-narration-cell">
                        <div class="mh-narr-wrap">
                            <span class="mh-narr-txt" title="${esc(narration)}">${esc(narration)}</span>
                            ${narration !== '--' ? `<button type="button" class="mh-copy-narr-btn" data-mh-copy="${esc(narration)}" title="Copy Narration" aria-label="Copy ${esc(narration)}"><i class="fa-regular fa-copy" aria-hidden="true"></i></button>` : ''}
                        </div>
                    </td>
                    <td class="mh-num">${esc(sig.lotSize || '--')}</td>
                    <td class="mh-chk-cell">
                        <input type="checkbox" class="mh-pin-chk" data-oe-pin="${esc(sig.id)}" ${sig.pinned ? 'checked' : ''} aria-label="Pin ${esc(sig.symbol)}">
                    </td>
                    <td class="mh-num mh-entry-cell"><span class="rf-entry-val">₹${fmtNum(sig.entry, 2)}</span>${window.SamcoOrderBridge ? window.SamcoOrderBridge.renderTradeButtons({ symbol: sig.symbol, exchange: sig.exchange === 'BSE' ? 'BFO' : 'NFO', strike: sig.strike, optionType: shortSide, expiry: sig.expiryTag || sig.expiry || '', entry: sig.entry, sl: sig.sl, target1: sig.target1, target2: sig.target2, liveLtp: sig.liveLtp, lotSize: sig.lotSize, source: 'Other Equities' }) : ''}</td>
                    <td class="mh-num${frozen ? ' mh-ltp-frozen' : ''}" data-f="ltp"${frozen ? ' title="LTP permanently frozen at Target-2 hit price"' : ''}>₹${fmtNum(sig.liveLtp, 2)}${frozen ? ' 🔒' : ''}</td>
                    <td class="mh-num mh-td-pnl ${pnlCls}" data-f="pnl">${fmtSignedInr(sig.pnl)}</td>
                    <td class="mh-num is-t1">₹${fmtNum(sig.target1, 2)}</td>
                    <td class="mh-num is-t2">₹${fmtNum(sig.target2, 2)}</td>
                    <td class="mh-num is-sl">₹${fmtNum(sig.sl, 2)}</td>
                    <td class="mh-num mh-td-tgtpts ${p1 > 0 || p2 > 0 ? 'is-pos' : ''}">${esc(tgtPtsTxt)}</td>
                    <td><span class="mh-res-badge ${resCls}" data-f="res">${esc(sig.resultText || 'OPEN')}</span></td>
                    <td class="mh-num mh-chg-del-cell">
                        <span class="${chgCls}" data-f="chg">${sig.changePct > 0 ? '+' : ''}${Number(sig.changePct || 0).toFixed(2)}%</span>
                        <button type="button" class="mh-del-row-btn" data-oe-del="${esc(sig.id)}" title="Delete row" aria-label="Delete ${esc(sig.symbol)} row">
                            <i class="fa-solid fa-xmark" aria-hidden="true"></i>
                        </button>
                    </td>
                </tr>
            `;
        }).join('');
    }

    function openTab() {
        if (typeof window.__rfHideAllTabs === 'function') window.__rfHideAllTabs();
        document.querySelectorAll('#main-app div[id$="-tab-content"], #main-app section[id$="-tab-content"]').forEach(el => el.classList.add('hidden'));
        document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
        document.getElementById('tab-other-equities')?.classList.add('active');
        document.getElementById('other-equities-tab-content')?.classList.remove('hidden');
        const wsTitle = document.getElementById('workspace-title');
        if (wsTitle) wsTitle.textContent = 'Other Equities — NSE + BSE Scanner';
        const topTitle = document.getElementById('topbar-active-title');
        if (topTitle) topTitle.textContent = 'Other Equities — NSE + BSE Scanner';
        window.RfTerminalUI?.updateActiveWorkspaceTitle?.();
        markAllSeen();
        renderTable();
        updateStatusUi();
    }

    function togglePin(id) {
        const sig = state.signals.find(s => s.id === id);
        if (!sig) return;
        sig.pinned = !sig.pinned;
        if (sig.pinned) state.pinnedKeys[sig.id] = true;
        else delete state.pinnedKeys[sig.id];
        saveLocal();
        renderTable();
    }

    function deleteRow(id) {
        const sig = state.signals.find(s => s.id === id);
        const now = Date.now();
        state.tombstones[id] = now;
        if (sig?.dedupKey) state.tombstones[sig.dedupKey] = now;
        state.signals = state.signals.filter(s => s.id !== id);
        saveLocal();
        renderTable();
    }

    function clearAll() {
        const btn = document.getElementById('oe-clear-all-btn');
        if (!state.confirmClearArmed) {
            state.confirmClearArmed = true;
            if (btn) {
                btn.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i> Confirm Clear?';
                btn.classList.add('is-confirming');
            }
            if (state.confirmClearTimer) clearTimeout(state.confirmClearTimer);
            state.confirmClearTimer = setTimeout(() => {
                state.confirmClearArmed = false;
                if (btn) {
                    btn.innerHTML = '<i class="fa-solid fa-trash-can"></i> Clear All';
                    btn.classList.remove('is-confirming');
                }
            }, 4000);
            return;
        }
        state.confirmClearArmed = false;
        const now = Date.now();
        for (const s of state.signals) {
            state.tombstones[s.id] = now;
            if (s.dedupKey) state.tombstones[s.dedupKey] = now;
        }
        state.signals = [];
        state.pinnedKeys = {};
        if (btn) {
            btn.innerHTML = '<i class="fa-solid fa-trash-can"></i> Clear All';
            btn.classList.remove('is-confirming');
        }
        saveLocal();
        renderTable();
    }

    function wireEvents() {
        document.getElementById('tab-other-equities')?.addEventListener('click', openTab);
        document.addEventListener('click', ev => {
            const navBtn = ev.target.closest?.('.nav-btn');
            if (navBtn && navBtn.id && navBtn.id !== 'tab-other-equities') {
                document.getElementById('other-equities-tab-content')?.classList.add('hidden');
                document.getElementById('tab-other-equities')?.classList.remove('active');
            }
        });

        document.getElementById('oe-view-tabs')?.addEventListener('click', ev => {
            const btn = ev.target.closest('button[data-oe-view]');
            if (!btn) return;
            state.activeView = btn.dataset.oeView || 'live';
            document.querySelectorAll('#oe-view-tabs button[data-oe-view]').forEach(b => b.classList.toggle('active', b === btn));
            renderTable();
        });

        document.getElementById('oe-scan-btn')?.addEventListener('click', () => runUniverseScan({ full: true }));
        document.getElementById('oe-clear-all-btn')?.addEventListener('click', clearAll);

        const addSymForm = document.getElementById('oe-add-sym-form');
        addSymForm?.addEventListener('submit', async ev => {
            ev.preventDefault();
            const inp = document.getElementById('oe-add-sym-input');
            const oe = getOe();
            const raw = inp ? inp.value : '';
            const sym = oe ? oe.normalizeSymbol(raw) : String(raw || '').trim().toUpperCase();
            if (!sym) return;
            if (oe && oe.isCoreSpecialEquity(sym)) {
                state.lastScanText = `${sym} belongs to Special Equity`;
                updateStatusUi();
                return;
            }
            const desc = oe ? oe.buildStockDescriptor(sym) : null;
            if (!desc) return;
            if (!state.customSymbols.includes(sym)) state.customSymbols.unshift(sym);
            saveLocal();
            if (inp) inp.value = '';
            state.lastScanText = `Scanning ${sym}…`;
            updateStatusUi();
            let hit = null;
            let waiting = false;
            try {
                const sRes = await fetch(`/api/other-equities-scan?symbol=${encodeURIComponent(sym)}`, { cache: 'no-store' });
                if (sRes.ok) {
                    const sData = await sRes.json();
                    if (sData?.singleSignal) hit = upsertSignal(sData.singleSignal, { silent: false });
                    waiting = Boolean(sData?.singleAlignedWaiting);
                }
            } catch (_) {}
            if (!hit && !waiting) hit = await scanSingleStock(desc);
            state.lastScanText = hit
                ? `Found >30 pts setup on ${sym}!`
                : (waiting ? `${sym} 5/5 aligned (outside 09:30 AM–03:00 PM IST)` : `No ≥85% & >30 pts setup on ${sym} right now`);
            updateStatusUi();
        });

        const tbody = document.getElementById('oe-table-tbody');
        tbody?.addEventListener('change', ev => {
            const chk = ev.target.closest('input[data-oe-pin]');
            if (chk) togglePin(chk.dataset.oePin);
        });
        tbody?.addEventListener('click', ev => {
            const del = ev.target.closest('button[data-oe-del]');
            if (del) deleteRow(del.dataset.oeDel);
        });
        tbody?.addEventListener('dblclick', ev => {
            if (ev.target.closest('input[data-oe-pin], button[data-oe-del], button[data-mh-copy], .mh-chk-cell')) return;
            const tr = ev.target.closest('tr[data-oe-id]');
            if (!tr) return;
            const sig = state.signals.find(s => s.id === tr.dataset.oeId);
            if (sig && window.RfStrikeChart && typeof window.RfStrikeChart.open === 'function') {
                // Passing returnTab ensures pressing Escape brings the user straight back to Other Equities!
                window.RfStrikeChart.open(sig, { returnTab: 'other-equities' });
            }
        });
    }

    function init() {
        loadLocal();
        wireEvents();
        renderTable();
        updateStatusUi();
        if (!state.ltpTimer) {
            state.ltpTimer = setInterval(pollLiveLtps, LTP_POLL_MS);
        }
        if (!state.scanTimer) {
            setTimeout(() => runUniverseScan({ full: false }), 1200);
            state.scanTimer = setInterval(() => runUniverseScan({ full: false }), SCAN_INTERVAL_MS);
        }
    }

    window.RfOtherEquities = {
        openTab,
        upsertSignal,
        runUniverseScan,
        pollLiveLtps,
        getSignals: () => [...state.signals],
        getUnseenCount,
        markAllSeen,
        deleteRow,
        clearAll
    };

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else setTimeout(init, 60);
})();

// =========================================================================
// Rahul Finance — Special Equity (NSE EQUITY CE-PE) Scanner & Signals Tab
// Dedicated standalone tab + zero-delay real-time sync to NOTIFICATION MSG.
// =========================================================================
(function () {
    'use strict';

    const STORAGE_KEY = 'rf_special_equity_signals_v1';
    const CLOUD_DOC_ID = 'special_equity_v1';
    const SCAN_INTERVAL_MS = 15000;
    const LTP_POLL_MS = 900; // sub-second live LTP updates

    const state = {
        signals: [],          // persisted tips created by this engine
        scansBySym: new Map(), // symbol -> { eval, chain, contract, levels, updatedAt }
        ocCache: new Map(),    // symbol -> { ts, data }
        filterMode: 'all',     // 'all' | 'aligned' | 'ce' | 'pe' | 'locked'
        autoScan: true,
        scanning: false,
        ltpPolling: false,
        scanTimer: null,
        ltpTimer: null,
        cloudLoadedUid: ''
    };

    const getEngine = () => window.SpecialEquityEngine;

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
        const abs = Math.abs(n).toLocaleString('en-IN');
        return `${n < 0 ? '-' : (n > 0 ? '+' : '')}₹${abs}`;
    }

    function isTabVisible() {
        const pane = document.getElementById('special-equity-tab-content');
        return Boolean(pane && !pane.classList.contains('hidden'));
    }

    // ---------------------------------------------------------------------
    // Persistence: localStorage + optional Firestore sync
    // ---------------------------------------------------------------------
    function isQualifiedSignal(s) {
        if (!s || !s.id || !s.symbol) return false;
        const ch = Number(s.chancePct);
        if (!Number.isFinite(ch) || ch <= 75) return false;
        if (s.indicatorsAligned !== undefined && Number(s.indicatorsAligned) !== 5) return false;
        const mhEng = window.MasterHubEngine;
        if (mhEng && typeof mhEng.hasMinTargetPoints === 'function') {
            if (!mhEng.hasMinTargetPoints(s, 15)) return false;
        } else {
            const entry = Number(s.entry) || 0;
            const t1 = Number(s.target1 ?? s.tgt1) || 0;
            if (entry <= 0 || (t1 - entry) <= 15) return false;
        }
        return true;
    }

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

    function loadLocal() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (!raw) return;
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
                state.signals = parsed.filter(s => isQualifiedSignal(s) && isSignalNotExpired(s));
            }
        } catch (_) {}
    }

    function saveLocal() {
        state.signals = state.signals.filter(isSignalNotExpired);
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(state.signals.slice(0, 250)));
        } catch (_) {}
        scheduleCloudSave();
    }

    let cloudTimer = null;
    function scheduleCloudSave() {
        if (cloudTimer) clearTimeout(cloudTimer);
        cloudTimer = setTimeout(() => {
            cloudTimer = null;
            pushCloud();
        }, 900);
    }

    async function pushCloud() {
        try {
            if (!window.firebase || !window.firebase.auth || !window.firebase.firestore) return;
            const user = window.firebase.auth().currentUser;
            if (!user || !user.uid) return;
            await window.firebase.firestore()
                .collection('users').doc(user.uid)
                .collection('appData').doc(CLOUD_DOC_ID)
                .set({ signals: state.signals.slice(0, 200), updatedAt: Date.now() }, { merge: true });
        } catch (_) {}
    }

    async function pullCloud() {
        try {
            if (!window.firebase || !window.firebase.auth || !window.firebase.firestore) return;
            const user = window.firebase.auth().currentUser;
            if (!user || !user.uid || state.cloudLoadedUid === user.uid) return;
            state.cloudLoadedUid = user.uid;
            const doc = await window.firebase.firestore()
                .collection('users').doc(user.uid)
                .collection('appData').doc(CLOUD_DOC_ID)
                .get();
            if (doc && doc.exists) {
                const data = doc.data();
                if (data && Array.isArray(data.signals) && data.signals.length > 0 && state.signals.length === 0) {
                    state.signals = data.signals.filter(s => isQualifiedSignal(s) && isSignalNotExpired(s));
                    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state.signals)); } catch (_) {}
                    renderSignalsTable();
                    updateStatsStrip();
                }
            }
        } catch (_) {}
    }

    // ---------------------------------------------------------------------
    // Zero-Delay Push to Central NOTIFICATION MSG (RfNotifHub)
    // ---------------------------------------------------------------------
    function pushToNotifHub(sig, silent = false) {
        try {
            if (!window.RfNotifHub || typeof window.RfNotifHub.upsertSignal !== 'function') return;
            window.RfNotifHub.upsertSignal({
                id: sig.id,
                sigId: sig.id,
                module: 'SPECIAL EQUITY',
                symbol: sig.symbol,
                symbolCode: sig.symbol,
                contractLabel: `${sig.symbol} ${sig.strike} ${sig.optionType}`,
                direction: sig.optionType === 'PE' ? 'BUY PUT (PE)' : 'BUY CALL (CE)',
                optionType: sig.optionType,
                expiryTag: sig.expiryTag,
                strike: sig.strike,
                lotSize: sig.lotSize,
                entry: sig.entry,
                liveLtp: sig.liveLtp,
                target1: sig.target1,
                target2: sig.target2,
                sl: sig.sl,
                status: sig.status,
                resultText: sig.resultText,
                chancePct: sig.chancePct,
                timestampMs: sig.timestampMs,
                isLiveOcLtp: true,
                lastLtpAt: Date.now()
            }, { silent });
            if (window.RfMasterHub && typeof window.RfMasterHub.onHubSignalUpdate === 'function') {
                window.RfMasterHub.onHubSignalUpdate({ ...sig, segment: 'EQUITY', module: 'SPECIAL EQUITY' }, { isBrandNew: !silent && sig.status === 'OPEN', silent });
            }
        } catch (_) {}
    }

    function syncAllPersistedToNotifHub() {
        for (const sig of state.signals) {
            pushToNotifHub(sig, true);
        }
    }

    // ---------------------------------------------------------------------
    // Live Market Fetchers (5m Spot Candles + ATM Option Chain)
    // ---------------------------------------------------------------------
    function parseYahooBars(json) {
        if (Array.isArray(json?.candles) && json.candles.length > 0) {
            return json.candles
                .map(c => ({
                    time: Number(c.time),
                    open: Number(c.open),
                    high: Number(c.high),
                    low: Number(c.low),
                    close: Number(c.close),
                    volume: Math.max(0, Number(c.volume) || 0)
                }))
                .filter(c => Number.isFinite(c.time) && Number.isFinite(c.close) && c.close > 0);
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
                open: Number.isFinite(Number(q.open?.[i])) ? Number(q.open[i]) : c,
                high: Number.isFinite(Number(q.high?.[i])) ? Number(q.high[i]) : c,
                low: Number.isFinite(Number(q.low?.[i])) ? Number(q.low[i]) : c,
                close: c,
                volume: Math.max(0, Number(q.volume?.[i]) || 0)
            });
        }
        return bars;
    }

    async function fetchChainCached(symbol, maxAgeMs = 1500) {
        const hit = state.ocCache.get(symbol);
        if (hit && (Date.now() - hit.ts) < maxAgeMs && hit.data) return hit.data;
        const res = await fetch(`/api/option-chain?symbol=${encodeURIComponent(symbol)}&full=1`, { cache: 'no-store' });
        if (!res.ok) return null;
        const json = await res.json();
        if (json && typeof json === 'object') {
            state.ocCache.set(symbol, { ts: Date.now(), data: json });
            return json;
        }
        return null;
    }

    async function scanOneStock(stock, eng) {
        try {
            const [yRes, chain] = await Promise.all([
                fetch(`/api/yahoo?symbol=${encodeURIComponent(stock.yahoo)}&interval=5m`, { cache: 'no-store' }),
                fetchChainCached(stock.oc, 3000)
            ]);
            const yJson = yRes && yRes.ok ? await yRes.json() : null;
            const bars = parseYahooBars(yJson);
            const ev = eng.evaluateStockSetup(bars, { symbol: stock.symbol, nowMs: Date.now() });

            const preferredSide = ev.bias === 'PE' ? 'PE' : 'CE';
            const contract = eng.resolveAtmOptionContract(chain, preferredSide) || {
                strike: 0,
                optionType: preferredSide,
                expiry: '',
                expiryTag: '--',
                lotSize: stock.defaultLot,
                spotPrice: ev.spotClose || 0,
                ltp: 0,
                change: 0
            };
            const lotSize = contract.lotSize > 0 ? contract.lotSize : stock.defaultLot;
            const levels = contract.ltp > 0 ? eng.computeOptionLevels(contract.ltp, ev.atr14) : { entry: 0, sl: 0, target1: 0, target2: 0 };

            const scanObj = {
                stock,
                eval: ev,
                chain,
                contract: { ...contract, lotSize },
                levels,
                updatedAt: Date.now()
            };
            state.scansBySym.set(stock.symbol, scanObj);

            // Auto-emit signal ONLY if ALL 5/5 indicators are positive, Chance > 75% (85%–95%), active IST window, not paused by Daily Risk Guard, AND not duplicate-locked
            const riskPaused = Boolean(window.RfMasterHub && typeof window.RfMasterHub.isNewSignalsPaused === 'function' && window.RfMasterHub.isNewSignalsPaused());
            if (!riskPaused && ev.signal && ev.allFivePositive && ev.chancePct > 75 && ev.chancePct >= 85 && contract.strike > 0 && contract.ltp > 0) {
                if (eng.canTriggerSignal(state.signals, stock.symbol, ev.signal)) {
                    const nowMs = Date.now();
                    const ist = eng.getIstParts(nowMs);
                    const newSig = {
                        id: `seq_${stock.symbol}_${ev.signal}_${contract.strike}_${ist.dateKey}_${ev.barTimeSec}`,
                        timestampMs: nowMs,
                        dateStr: ist.dateShort,
                        timeStr: ist.time12,
                        symbol: stock.symbol,
                        optionType: ev.signal,
                        expiry: contract.expiry,
                        expiryTag: contract.expiryTag,
                        strike: contract.strike,
                        lotSize,
                        pinned: false,
                        entry: levels.entry,
                        liveLtp: levels.entry,
                        target1: levels.target1,
                        target2: levels.target2,
                        sl: levels.sl,
                        status: 'OPEN',
                        resultText: 'OPEN',
                        pnl: 0,
                        changePct: 0,
                        chancePct: ev.chancePct,
                        indicatorsAligned: 5,
                        rvol: ev.rvol,
                        atr14: ev.atr14
                    };
                    if (!isQualifiedSignal(newSig)) return;
                    state.signals.unshift(newSig);
                    saveLocal();
                    pushToNotifHub(newSig, false);
                    renderSignalsTable();
                }
            }
        } catch (_) {}
    }

    async function runFullScan() {
        const eng = getEngine();
        if (!eng || state.scanning) return;
        state.scanning = true;
        const btn = document.getElementById('seq-scan-now-btn');
        if (btn) {
            btn.disabled = true;
            btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Scanning 12...';
        }
        try {
            const batchSize = 4;
            for (let i = 0; i < eng.TARGET_UNIVERSE.length; i += batchSize) {
                const slice = eng.TARGET_UNIVERSE.slice(i, i + batchSize);
                await Promise.all(slice.map(stock => scanOneStock(stock, eng)));
                if (isTabVisible()) {
                    renderScannerCards();
                    updateStatsStrip();
                }
            }
            const syncEl = document.getElementById('seq-last-scan');
            if (syncEl) {
                syncEl.textContent = `Scanned · ${new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true })}`;
            }
            renderScannerCards();
            renderSignalsTable();
            updateStatsStrip();
        } finally {
            state.scanning = false;
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = '<i class="fa-solid fa-bolt"></i> Scan Now';
            }
        }
    }

    // ---------------------------------------------------------------------
    // Sub-Second Live Option LTP Updates (In-Place DOM Patching)
    // ---------------------------------------------------------------------
    function extractStrikeLtp(chain, strike, optType) {
        if (!chain || !Array.isArray(chain.rows)) return 0;
        const target = Number(strike);
        let best = null;
        let diffMin = Infinity;
        for (const r of chain.rows) {
            const d = Math.abs(Number(r.strike) - target);
            if (d < diffMin) { diffMin = d; best = r; }
        }
        if (!best || diffMin > Math.max(0.5, target * 0.005)) return 0;
        const v = Number(optType === 'CE' ? best.ceLtp : best.peLtp);
        return Number.isFinite(v) && v > 0 ? v : 0;
    }

    function patchSignalRowDom(sig, prevLtp) {
        const tr = document.querySelector(`#seq-signals-tbody tr[data-seq-id="${CSS.escape(sig.id)}"]`);
        if (!tr) return false;

        const ltpEl = tr.querySelector('[data-f="ltp"]');
        if (ltpEl) {
            const txt = `₹${fmtNum(sig.liveLtp, 2)}`;
            if (ltpEl.textContent !== txt) {
                ltpEl.textContent = txt;
                if (prevLtp > 0 && Math.abs(sig.liveLtp - prevLtp) > 0.005) {
                    const cls = sig.liveLtp > prevLtp ? 'seq-flash-up' : 'seq-flash-down';
                    ltpEl.classList.remove('seq-flash-up', 'seq-flash-down');
                    requestAnimationFrame(() => ltpEl.classList.add(cls));
                }
            }
        }
        const pnlEl = tr.querySelector('[data-f="pnl"]');
        if (pnlEl) {
            pnlEl.textContent = fmtSignedInr(sig.pnl);
            pnlEl.className = `seq-num ${sig.pnl > 0 ? 'is-pos' : (sig.pnl < 0 ? 'is-neg' : '')}`;
        }
        const chgEl = tr.querySelector('[data-f="chg"]');
        if (chgEl) {
            chgEl.textContent = `${sig.changePct > 0 ? '+' : ''}${Number(sig.changePct).toFixed(2)}%`;
            chgEl.className = `seq-num ${sig.changePct > 0 ? 'is-pos' : (sig.changePct < 0 ? 'is-neg' : '')}`;
        }
        const resEl = tr.querySelector('[data-f="res"]');
        if (resEl) {
            resEl.textContent = sig.resultText;
            resEl.className = `seq-res-badge ${sig.status === 'TGT_2_HIT' || sig.status === 'TGT_1_HIT' ? 'is-win' : (sig.status === 'SL_HIT' ? 'is-loss' : 'is-open')}`;
        }
        return true;
    }

    async function pollLiveLtps() {
        const eng = getEngine();
        if (!eng || state.ltpPolling || state.signals.length === 0) return;
        state.ltpPolling = true;
        try {
            const activeSyms = Array.from(new Set(
                state.signals
                    .filter(s => s.status === 'OPEN' || s.status === 'TGT_1_HIT')
                    .map(s => s.symbol)
            ));
            if (activeSyms.length === 0) return;

            const chains = new Map();
            await Promise.all(activeSyms.map(async sym => {
                const c = await fetchChainCached(sym, 800);
                if (c) chains.set(sym, c);
            }));

            let statusMutated = false;
            for (const sig of state.signals) {
                if (sig.status === 'TGT_2_HIT' || sig.status === 'SL_HIT') continue;
                const chain = chains.get(sig.symbol);
                if (!chain) continue;
                const ltp = extractStrikeLtp(chain, sig.strike, sig.optionType);
                if (!(ltp > 0)) continue;
                const prevLtp = Number(sig.liveLtp) || 0;
                const prevStatus = sig.status;
                const rec = eng.reconcileTradeMetrics(sig, ltp);
                sig.liveLtp = rec.liveLtp;
                sig.status = rec.status;
                sig.resultText = rec.resultText;
                sig.pnl = rec.pnl;
                sig.changePct = rec.changePct;
                if (sig.status !== prevStatus) {
                    statusMutated = true;
                    pushToNotifHub(sig, false);
                } else if (Math.abs(sig.liveLtp - prevLtp) > 0.005) {
                    pushToNotifHub(sig, true);
                }
                if (isTabVisible()) {
                    patchSignalRowDom(sig, prevLtp);
                }
            }
            if (statusMutated) {
                saveLocal();
                renderScannerCards();
            }
            updateStatsStrip();
        } finally {
            state.ltpPolling = false;
        }
    }

    // ---------------------------------------------------------------------
    // UI Rendering
    // ---------------------------------------------------------------------
    function updateSessionBadge() {
        const eng = getEngine();
        const badge = document.getElementById('seq-session-badge');
        if (!eng || !badge) return;
        const sess = eng.evaluateSessionWindow(Date.now());
        badge.textContent = sess.label;
        badge.className = `seq-session-pill ${sess.allowed ? 'is-live' : (sess.code === 'LUNCH_ZONE' ? 'is-lunch' : 'is-closed')}`;
    }

    function updateStatsStrip() {
        const eng = getEngine();
        if (!eng) return;
        updateSessionBadge();

        let alignedCount = 0;
        for (const sc of state.scansBySym.values()) {
            if (sc?.eval?.ceAligned === 5 || sc?.eval?.peAligned === 5) alignedCount++;
        }
        const openCount = state.signals.filter(s => s.status === 'OPEN').length;
        const winCount = state.signals.filter(s => s.status === 'TGT_1_HIT' || s.status === 'TGT_2_HIT').length;
        const slCount = state.signals.filter(s => s.status === 'SL_HIT').length;
        const netPnl = state.signals.reduce((acc, s) => acc + (Number(s.pnl) || 0), 0);

        const setText = (id, v, cls) => {
            const el = document.getElementById(id);
            if (!el) return;
            el.textContent = v;
            if (cls !== undefined) el.className = cls;
        };

        setText('seq-stat-universe', String(eng.TARGET_UNIVERSE.length));
        setText('seq-stat-aligned', String(alignedCount));
        setText('seq-stat-open', String(openCount));
        setText('seq-stat-hits', `${winCount} / ${slCount}`);
        setText('seq-stat-pnl', fmtSignedInr(netPnl), `seq-stat-val ${netPnl > 0 ? 'is-pos' : (netPnl < 0 ? 'is-neg' : '')}`);
    }

    function buildCheckPill(label, val, ok) {
        return `<div class="seq-chk ${ok ? 'is-ok' : 'is-wait'}">
            <span class="seq-chk-name">${ok ? '✓' : '·'} ${esc(label)}</span>
            <span class="seq-chk-val">${esc(val)}</span>
        </div>`;
    }

    function renderScannerCards() {
        const grid = document.getElementById('seq-scanner-grid');
        const eng = getEngine();
        if (!grid || !eng) return;

        const cards = eng.TARGET_UNIVERSE.map(stock => {
            const sc = state.scansBySym.get(stock.symbol);
            const ev = sc?.eval;
            const c = sc?.contract;
            const lv = sc?.levels;
            const openCe = !eng.canTriggerSignal(state.signals, stock.symbol, 'CE');
            const openPe = !eng.canTriggerSignal(state.signals, stock.symbol, 'PE');
            const isLocked = openCe || openPe;

            const side = ev ? ev.bias : 'NEUTRAL';
            const usePe = side === 'PE';
            const checks = ev ? (usePe ? ev.checks.pe : ev.checks.ce) : {};
            const aligned = ev ? (usePe ? ev.peAligned : ev.ceAligned) : 0;
            const chance = ev ? ev.chancePct : 0;

            return { stock, ev, c, lv, isLocked, openCe, openPe, side, usePe, checks, aligned, chance };
        }).filter(item => {
            if (state.filterMode === 'aligned') return item.aligned >= 4;
            if (state.filterMode === 'ce') return item.side === 'CE';
            if (state.filterMode === 'pe') return item.side === 'PE';
            if (state.filterMode === 'locked') return item.isLocked;
            return true;
        });

        if (cards.length === 0) {
            grid.innerHTML = `<div class="seq-empty-cards">No stocks match the selected filter right now. Click <strong>ALL (12)</strong> or <strong>Scan Now</strong>.</div>`;
            return;
        }

        grid.innerHTML = cards.map(item => {
            const { stock, ev, c, lv, isLocked, openCe, openPe, usePe, checks, aligned, chance } = item;
            const dirBadge = isLocked
                ? `<span class="seq-verdict is-locked">LOCKED ${openCe ? 'CE' : 'PE'}</span>`
                : (aligned === 5 && chance > 75
                    ? `<span class="seq-verdict ${usePe ? 'is-pe' : 'is-ce'}">${ev?.session?.allowed ? `BUY ${usePe ? 'PUT (PE)' : 'CALL (CE)'}` : `5/5 ${usePe ? 'PE' : 'CE'} · WAIT`}</span>`
                    : `<span class="seq-verdict is-watch">${aligned}/5 ${ev ? (usePe ? 'PE' : 'CE') : 'WAIT'}</span>`);

            const chanceCls = chance > 75 ? 'is-high' : (chance >= 55 ? 'is-mid' : 'is-low');
            const spotStr = ev?.spotClose > 0 ? `₹${fmtNum(ev.spotClose, 2)}` : '--';
            const stText = ev?.ready
                ? (ev.superTrendDir === 1 ? `BULL ₹${fmtNum(ev.superTrendVal, 1)}` : `BEAR ₹${fmtNum(ev.superTrendVal, 1)}`)
                : '--';
            const orbText = ev?.ready && ev.orbReady
                ? `${fmtNum(ev.orbHigh, 0)} / ${fmtNum(ev.orbLow, 0)}`
                : 'Forming';

            return `
                <article class="seq-card ${aligned === 5 ? (usePe ? 'is-hot-pe' : 'is-hot-ce') : ''}">
                    <header class="seq-card-head">
                        <div>
                            <div class="seq-card-sym">${esc(stock.symbol)} <span class="seq-card-spot">${spotStr}</span></div>
                            <div class="seq-card-sub">ATM ${c?.strike ? `${c.strike} ${c.optionType}` : '--'} · ${esc(c?.expiryTag || '--')} · Lot ${c?.lotSize || stock.defaultLot}</div>
                        </div>
                        <div class="seq-card-badges">
                            ${dirBadge}
                            <span class="seq-chance ${chanceCls}">${chance}%</span>
                        </div>
                    </header>

                    <div class="seq-gauge-track" aria-label="Confluence score ${aligned} of 5">
                        <div class="seq-gauge-fill ${usePe ? 'is-pe' : 'is-ce'}" style="width:${Math.round((aligned / 5) * 100)}%"></div>
                    </div>

                    <div class="seq-chk-grid">
                        ${buildCheckPill('VWAP', ev?.vwap > 0 ? `₹${fmtNum(ev.vwap, 1)}` : '--', Boolean(checks.vwap))}
                        ${buildCheckPill('EMA 9/21', ev?.ema9 > 0 ? `${fmtNum(ev.ema9, 1)}/${fmtNum(ev.ema21, 1)}` : '--', Boolean(checks.ema))}
                        ${buildCheckPill('ST (7,2)', stText, Boolean(checks.supertrend))}
                        ${buildCheckPill('RVOL 20', ev?.ready ? `${ev.rvol.toFixed(2)}x` : '--', Boolean(checks.rvol))}
                        ${buildCheckPill('15m ORB', orbText, Boolean(checks.orb))}
                        ${buildCheckPill('ATR (14)', ev?.atr14 > 0 ? `${fmtNum(ev.atr14, 2)}` : '--', ev?.atr14 > 0)}
                    </div>

                    <div class="seq-levels-row">
                        <div class="rf-entry-has-btns"><span>ENTRY</span><strong>${lv?.entry > 0 ? `₹${fmtNum(lv.entry, 2)}` : '--'}</strong>${(lv?.entry > 0 && window.SamcoOrderBridge) ? window.SamcoOrderBridge.renderTradeButtons({ symbol: stock.symbol, exchange: 'NFO', strike: c?.strike, optionType: c?.optionType || (usePe ? 'PE' : 'CE'), expiry: c?.expiryTag || '', entry: lv.entry, sl: lv.sl, target1: lv.target1, target2: lv.target2, liveLtp: c?.ltp || lv.entry, lotSize: c?.lotSize || stock.defaultLot, source: 'Special Equities' }) : ''}</div>
                        <div class="is-t1"><span>TARGET-1</span><strong>${lv?.target1 > 0 ? `₹${fmtNum(lv.target1, 2)}` : '--'}</strong></div>
                        <div class="is-t2"><span>TARGET-2</span><strong>${lv?.target2 > 0 ? `₹${fmtNum(lv.target2, 2)}` : '--'}</strong></div>
                        <div class="is-sl"><span>SL</span><strong>${lv?.sl > 0 ? `₹${fmtNum(lv.sl, 2)}` : '--'}</strong></div>
                    </div>
                </article>
            `;
        }).join('');
    }

    function renderSignalsTable() {
        const tbody = document.getElementById('seq-signals-tbody');
        const eng = getEngine();
        if (!tbody || !eng) return;

        state.signals = state.signals.filter(isSignalNotExpired);
        const ordered = eng.sortSignalsPinnedFirst(state.signals);
        const countBadge = document.getElementById('seq-table-count');
        if (countBadge) countBadge.textContent = `${ordered.length} Tips`;

        if (ordered.length === 0) {
            tbody.innerHTML = `<tr><td colspan="17" class="seq-empty-row">No confirmed entries yet. Entry appears <strong>ONLY</strong> when <strong>ALL 5/5 indicators are positive</strong> AND <strong>profit chance &gt; 75% (85%–95%)</strong> during active IST windows (<strong>09:30–11:30 AM</strong> &amp; <strong>01:45–03:00 PM IST</strong>).</td></tr>`;
            return;
        }

        tbody.innerHTML = ordered.map(sig => {
            const sideCls = sig.optionType === 'PE' ? 'is-pe' : 'is-ce';
            const resCls = (sig.status === 'TGT_2_HIT' || sig.status === 'TGT_1_HIT') ? 'is-win' : (sig.status === 'SL_HIT' ? 'is-loss' : 'is-open');
            const pnlCls = sig.pnl > 0 ? 'is-pos' : (sig.pnl < 0 ? 'is-neg' : '');
            const chgCls = sig.changePct > 0 ? 'is-pos' : (sig.changePct < 0 ? 'is-neg' : '');
            const seqNarr = (window.MasterHubEngine && typeof window.MasterHubEngine.formatNarration === 'function')
                ? window.MasterHubEngine.formatNarration(sig)
                : [sig.symbol, sig.optionType === 'PE' ? 'PE' : 'CE', sig.strike].filter(Boolean).join(' ') || '--';
            return `
                <tr data-seq-id="${esc(sig.id)}" class="${sig.pinned ? 'is-pinned' : ''}">
                    <td class="seq-num">${esc(sig.dateStr || '--')}</td>
                    <td class="seq-num">${esc(sig.timeStr || '--')}</td>
                    <td><span class="seq-side-pill ${sideCls}">${esc(sig.optionType === 'PE' ? 'PUT (PE)' : 'CALL (CE)')}</span></td>
                    <td class="seq-sym-cell">${esc(sig.symbol)}</td>
                    <td class="seq-num">${esc(sig.expiryTag || '--')}</td>
                    <td class="seq-num">${esc(sig.strike || '--')}</td>
                    <td class="mh-narration-cell">
                        <div class="mh-narr-wrap">
                            <span class="mh-narr-txt" title="${esc(seqNarr)}">${esc(seqNarr)}</span>
                            ${seqNarr !== '--' ? `<button type="button" class="mh-copy-narr-btn" data-mh-copy="${esc(seqNarr)}" title="Copy Narration" aria-label="Copy ${esc(seqNarr)}"><i class="fa-regular fa-copy" aria-hidden="true"></i></button>` : ''}
                        </div>
                    </td>
                    <td class="seq-num">${esc(sig.lotSize || '--')}</td>
                    <td class="seq-chk-cell">
                        <input type="checkbox" class="seq-pin-chk" data-seq-pin="${esc(sig.id)}" ${sig.pinned ? 'checked' : ''} aria-label="Pin ${esc(sig.symbol)} ${esc(sig.strike)} ${esc(sig.optionType)} to top">
                    </td>
                    <td class="seq-num mh-entry-cell"><span class="rf-entry-val">₹${fmtNum(sig.entry, 2)}</span>${window.SamcoOrderBridge ? window.SamcoOrderBridge.renderTradeButtons({ symbol: sig.symbol, exchange: 'NFO', strike: sig.strike, optionType: sig.optionType === 'PE' ? 'PE' : 'CE', expiry: sig.expiryTag || '', entry: sig.entry, sl: sig.sl, target1: sig.target1, target2: sig.target2, liveLtp: sig.liveLtp, lotSize: sig.lotSize, source: 'Special Equities' }) : ''}</td>
                    <td class="seq-num seq-ltp-cell" data-f="ltp">₹${fmtNum(sig.liveLtp, 2)}</td>
                    <td class="seq-num ${pnlCls}" data-f="pnl">${fmtSignedInr(sig.pnl)}</td>
                    <td class="seq-num is-t1">₹${fmtNum(sig.target1, 2)}</td>
                    <td class="seq-num is-t2">₹${fmtNum(sig.target2, 2)}</td>
                    <td class="seq-num is-sl">₹${fmtNum(sig.sl, 2)}</td>
                    <td><span class="seq-res-badge ${resCls}" data-f="res">${esc(sig.resultText || 'OPEN')}</span></td>
                    <td class="seq-num ${chgCls}" data-f="chg">${sig.changePct > 0 ? '+' : ''}${Number(sig.changePct || 0).toFixed(2)}%</td>
                </tr>
            `;
        }).join('');
    }

    // ---------------------------------------------------------------------
    // Timers & Tab Navigation
    // ---------------------------------------------------------------------
    function ensureTimers() {
        if (!state.scanTimer) {
            state.scanTimer = setInterval(() => {
                if (!state.autoScan) return;
                updateSessionBadge();
                runFullScan();
            }, SCAN_INTERVAL_MS);
        }
        if (!state.ltpTimer) {
            state.ltpTimer = setInterval(() => {
                if (state.signals.some(s => s.status === 'OPEN' || s.status === 'TGT_1_HIT')) {
                    pollLiveLtps();
                }
            }, LTP_POLL_MS);
        }
    }

    function openSpecialEquityTab() {
        document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
        document.getElementById('tab-special-equity')?.classList.add('active');
        document.querySelectorAll('#main-app div[id$="-tab-content"], #main-app section[id$="-tab-content"]').forEach(el => {
            el.classList.add('hidden');
        });
        document.getElementById('special-equity-tab-content')?.classList.remove('hidden');

        const wsTitle = document.getElementById('workspace-title');
        if (wsTitle) wsTitle.textContent = 'Special Equity — NSE EQUITY CE-PE';
        document.body.classList.remove('sidebar-open', 'sidebar-mobile-open');

        pullCloud();
        updateSessionBadge();
        renderScannerCards();
        renderSignalsTable();
        updateStatsStrip();
        if (state.scansBySym.size === 0) {
            runFullScan();
        }
        ensureTimers();
    }

    function hideSpecialEquityTab() {
        document.getElementById('special-equity-tab-content')?.classList.add('hidden');
        document.getElementById('tab-special-equity')?.classList.remove('active');
    }

    function bindEvents() {
        const tabBtn = document.getElementById('tab-special-equity');
        if (tabBtn && !tabBtn.dataset.bound) {
            tabBtn.dataset.bound = '1';
            tabBtn.addEventListener('click', openSpecialEquityTab);
        }

        if (!document.body.dataset.seqNavGuard) {
            document.body.dataset.seqNavGuard = '1';
            document.addEventListener('click', ev => {
                const other = ev.target.closest?.('.nav-btn');
                if (other && other.id !== 'tab-special-equity') {
                    hideSpecialEquityTab();
                }
            });
        }

        document.getElementById('seq-scan-now-btn')?.addEventListener('click', runFullScan);

        const autoBtn = document.getElementById('seq-autoscan-btn');
        if (autoBtn && !autoBtn.dataset.bound) {
            autoBtn.dataset.bound = '1';
            autoBtn.addEventListener('click', () => {
                state.autoScan = !state.autoScan;
                autoBtn.classList.toggle('is-active', state.autoScan);
                autoBtn.innerHTML = state.autoScan
                    ? '<i class="fa-solid fa-radar"></i> Auto: ON'
                    : '<i class="fa-solid fa-pause"></i> Auto: OFF';
            });
        }

        const clrBtn = document.getElementById('seq-clear-unlocked-btn');
        if (clrBtn && !clrBtn.dataset.bound) {
            clrBtn.dataset.bound = '1';
            clrBtn.addEventListener('click', () => {
                state.signals = state.signals.filter(s => s.pinned);
                saveLocal();
                renderSignalsTable();
                renderScannerCards();
                updateStatsStrip();
            });
        }

        const filters = document.getElementById('seq-filter-bar');
        if (filters && !filters.dataset.bound) {
            filters.dataset.bound = '1';
            filters.addEventListener('click', ev => {
                const b = ev.target.closest('button[data-seq-filter]');
                if (!b) return;
                state.filterMode = b.dataset.seqFilter || 'all';
                filters.querySelectorAll('button[data-seq-filter]').forEach(x => x.classList.toggle('active', x === b));
                renderScannerCards();
            });
        }

        const tbody = document.getElementById('seq-signals-tbody');
        if (tbody && !tbody.dataset.bound) {
            tbody.dataset.bound = '1';
            tbody.addEventListener('change', ev => {
                const chk = ev.target.closest('input.seq-pin-chk');
                if (!chk) return;
                const id = chk.dataset.seqPin;
                const sig = state.signals.find(s => s.id === id);
                if (!sig) return;
                sig.pinned = Boolean(chk.checked);
                saveLocal();
                if (window.RfNotifHub && typeof window.RfNotifHub.setRecordPinned === 'function') {
                    try { window.RfNotifHub.setRecordPinned(sig, sig.pinned); } catch (_) {}
                }
                renderSignalsTable();
            });
        }
    }

    function init() {
        loadLocal();
        bindEvents();
        syncAllPersistedToNotifHub();
        renderScannerCards();
        renderSignalsTable();
        updateStatsStrip();
        ensureTimers();
        // Run initial silent background scan shortly after startup so Master Hub stays fed without a separate tab
        setTimeout(() => {
            pullCloud();
            if (state.autoScan) runFullScan();
        }, 4500);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

    window.RfSpecialEquity = {
        open: openSpecialEquityTab,
        scanNow: runFullScan,
        getSignals: () => state.signals.slice(),
        getScans: () => Array.from(state.scansBySym.values())
    };
})();

// =========================================================================
// Rahul Finance — Demo Trading Terminal Tab
// Replicates the clean Dhan/Groww position card from DEMO_63fbbb6e.jpg
// while fetching live LTP, Day Change, Day Change%, Expiry, Strikes, & P/L
// online for NIFTY 50, BANK NIFTY, SENSEX, GOLD MINI, SILVER MINI & ALL NSE stocks.
// =========================================================================
(function () {
    'use strict';

    const STORAGE_KEY = 'rf_demo_trading_positions_v1';
    const LIVE_POLL_MS = 2000;
    const CLOUD_DOC_ID = 'demo_trading_v1';

    const state = {
        positions: [],
        quotesByPosId: new Map(), // id -> { ltp, change, prevClose, updatedAt }
        ocCache: new Map(),       // `${ocSym}|${expiry}` -> { ts, data }
        formChain: null,          // currently loaded option chain for the entry form
        formChainSym: '',
        formChainExpiry: '',
        formLiveQuote: null,
        editingId: null,
        pollTimer: null,
        polling: false,
        loadingChain: false,
        cloudLoadedUid: ''
    };

    const getEngine = () => window.DemoTradingEngine;

    function escapeHtml(s) {
        return String(s ?? '').replace(/[&<>"']/g, ch => (
            ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '"' ? '&quot;' : '&#39;'
        ));
    }

    function fmtNum(v, dec = 2) {
        const eng = getEngine();
        if (eng) return eng.fmtInrNumber(v, dec);
        const n = Number(v);
        if (!Number.isFinite(n)) return '0.00';
        return Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: dec, maximumFractionDigits: dec });
    }

    function formatSignedPnl(v) {
        const n = Number(v) || 0;
        const abs = fmtNum(Math.abs(n), 2);
        return {
            isNeg: n < 0,
            isPos: n > 0,
            text: `₹${abs}`,
            signedText: `${n < 0 ? '-' : ''}₹${abs}`,
            arrow: n < 0 ? '▼' : '▲'
        };
    }

    function formatDayChange(chg, pct) {
        const c = Number(chg) || 0;
        const p = Number(pct) || 0;
        const isNeg = c < 0;
        return {
            isNeg,
            isPos: c > 0,
            arrow: isNeg ? '▼' : '▲',
            text: `${fmtNum(Math.abs(c), 2)} (${Math.abs(p).toFixed(2)}%)`
        };
    }

    // ---------------------------------------------------------------------
    // Persistence: localStorage + optional Firestore sync (reusing existing app)
    // ---------------------------------------------------------------------
    function loadLocalPositions() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (!raw) {
                state.positions = [];
                return;
            }
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
                state.positions = parsed.filter(p => p && p.id && p.symbol);
            }
        } catch (_) {
            state.positions = [];
        }
    }

    function saveLocalPositions() {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(state.positions));
        } catch (_) {}
        scheduleCloudSave();
    }

    let cloudSaveTimer = null;
    function scheduleCloudSave() {
        if (cloudSaveTimer) clearTimeout(cloudSaveTimer);
        cloudSaveTimer = setTimeout(() => {
            cloudSaveTimer = null;
            pushPositionsToCloud();
        }, 800);
    }

    async function pushPositionsToCloud() {
        try {
            if (!window.firebase || !window.firebase.auth || !window.firebase.firestore) return;
            const user = window.firebase.auth().currentUser;
            if (!user || !user.uid) return;
            const db = window.firebase.firestore();
            await db.collection('users').doc(user.uid).collection('appData').doc(CLOUD_DOC_ID).set({
                positions: state.positions,
                updatedAt: Date.now()
            }, { merge: true });
        } catch (_) {}
    }

    async function loadPositionsFromCloud() {
        try {
            if (!window.firebase || !window.firebase.auth || !window.firebase.firestore) return;
            const user = window.firebase.auth().currentUser;
            if (!user || !user.uid || state.cloudLoadedUid === user.uid) return;
            state.cloudLoadedUid = user.uid;
            const db = window.firebase.firestore();
            const doc = await db.collection('users').doc(user.uid).collection('appData').doc(CLOUD_DOC_ID).get();
            if (doc && doc.exists) {
                const data = doc.data();
                if (data && Array.isArray(data.positions) && data.positions.length > 0 && state.positions.length === 0) {
                    state.positions = data.positions.filter(p => p && p.id && p.symbol);
                    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state.positions)); } catch (_) {}
                    renderPositionsList();
                    refreshAllPositionQuotes(false);
                }
            }
        } catch (_) {}
    }

    // ---------------------------------------------------------------------
    // Symbol Datalist (Indices + MCX + All 3,017+ NSE Listed Companies)
    // ---------------------------------------------------------------------
    function populateSymbolDatalist() {
        const dl = document.getElementById('demo-symbol-datalist');
        if (!dl) return;
        const eng = getEngine();
        const seen = new Set();
        const frag = document.createDocumentFragment();

        const addOpt = (val, label) => {
            const key = String(val || '').trim().toUpperCase();
            if (!key || seen.has(key)) return;
            seen.add(key);
            const opt = document.createElement('option');
            opt.value = key;
            if (label && label !== key) opt.textContent = label;
            frag.appendChild(opt);
        };

        // Presets first so NIFTY50, BANKNIFTY, SENSEX, GOLDM, SILVERM are always at the top
        if (eng && Array.isArray(eng.PRESET_SCRIPTS)) {
            eng.PRESET_SCRIPTS.forEach(p => {
                addOpt(p.symbol, `${p.label} (${p.exchangeFno})`);
            });
        }
        addOpt('NIFTY50', 'NIFTY 50 Index (NFO)');
        addOpt('GOLD MINI', 'GOLD MINI (MCX)');
        addOpt('SILVER MINI', 'SILVER MINI (MCX)');

        // Mirror all 3,017+ NSE listed companies and 240+ F&O scripts from existing datalists
        ['oc-scripts-datalist', 'company-suggestions', 'cc-symbol-datalist'].forEach(dlId => {
            const srcDl = document.getElementById(dlId);
            if (srcDl && srcDl.options) {
                for (let i = 0; i < srcDl.options.length; i++) {
                    const o = srcDl.options[i];
                    if (o && o.value) addOpt(o.value, o.textContent || o.value);
                }
            }
        });

        if (Array.isArray(window.allMasterCompanies)) {
            for (const c of window.allMasterCompanies) {
                const sym = c && (c.symbol || c.Symbol || c.nseSymbol);
                const name = c && (c.companyName || c.name || c.Company);
                if (sym) addOpt(sym, name || sym);
            }
        }

        dl.replaceChildren(frag);
    }

    // ---------------------------------------------------------------------
    // Online Live Data Fetchers
    // ---------------------------------------------------------------------
    async function fetchOptionChainCached(ocSymbol, expiry = '', maxAgeMs = 1500) {
        const key = `${ocSymbol}|${expiry || 'AUTO'}`;
        const hit = state.ocCache.get(key);
        if (hit && (Date.now() - hit.ts) < maxAgeMs && hit.data) {
            return hit.data;
        }
        const qs = new URLSearchParams({ symbol: ocSymbol, full: '1' });
        if (expiry) qs.set('expiry', expiry);
        const res = await fetch(`/api/option-chain?${qs.toString()}`, { cache: 'no-store' });
        if (!res.ok) return null;
        const json = await res.json();
        if (json && typeof json === 'object') {
            state.ocCache.set(key, { ts: Date.now(), data: json });
            return json;
        }
        return null;
    }

    async function fetchEquityQuote(meta) {
        if (!meta) return null;
        // Fast path for benchmark indices / MCX from global live market snapshot
        const snap = window.__rfLiveMarketSnapshot;
        if (snap && snap[meta.yahooSymbol] && Number(snap[meta.yahooSymbol].price) > 0) {
            const it = snap[meta.yahooSymbol];
            const ltp = Number(it.price);
            const chg = Number(it.change || 0);
            const prev = Number(it.prevClose) > 0 ? Number(it.prevClose) : (ltp - chg);
            return { ltp, change: chg, prevClose: prev > 0 ? prev : 0 };
        }
        const res = await fetch(`/api/yahoo?symbol=${encodeURIComponent(meta.yahooSymbol)}&tick=1`, { cache: 'no-store' });
        if (!res.ok) return null;
        const json = await res.json();
        const ltp = Number(json?.livePrice ?? json?.chart?.result?.[0]?.meta?.regularMarketPrice);
        const prev = Number(json?.prevClose ?? json?.chart?.result?.[0]?.meta?.chartPreviousClose ?? 0);
        if (!Number.isFinite(ltp) || ltp <= 0) return null;
        return {
            ltp,
            prevClose: prev > 0 ? prev : 0,
            change: prev > 0 ? (ltp - prev) : 0
        };
    }

    async function fetchLiveQuoteForPosition(pos, maxAgeMs = 1500) {
        const eng = getEngine();
        if (!eng || !pos) return null;
        const meta = eng.resolveScriptMeta(pos.symbol);
        if (!meta) return null;
        const inst = String(pos.instrumentType || 'OPTION').toUpperCase();
        if (inst === 'OPTION') {
            const chain = await fetchOptionChainCached(meta.ocSymbol, pos.expiry || '', maxAgeMs);
            if (!chain || chain.noFno || !Array.isArray(chain.rows) || chain.rows.length === 0) {
                return null;
            }
            return eng.extractQuoteFromOptionChain(chain, pos.strike, pos.optionType);
        }
        return fetchEquityQuote(meta);
    }

    // ---------------------------------------------------------------------
    // Exact Screenshot-Style Card HTML Builder (matches DEMO_63fbbb6e.jpg)
    // ---------------------------------------------------------------------
    function buildDemoCardHtml(pos, metrics, opts = {}) {
        const eng = getEngine();
        const chgInfo = formatDayChange(metrics.dayChange, metrics.dayChangePct);
        const totInfo = formatSignedPnl(metrics.totalPnl);
        const dayInfo = formatSignedPnl(metrics.dayPnl);
        const isPreview = Boolean(opts.isPreview);

        const badgeCls = metrics.side === 'SELL' ? 'is-sell' : 'is-buy';
        const chgCls = chgInfo.isNeg ? 'is-neg' : 'is-pos';
        const totCls = totInfo.isNeg ? 'is-neg' : 'is-pos';
        const dayCls = dayInfo.isNeg ? 'is-neg' : 'is-pos';

        const statusChip = metrics.isClosed
            ? '<span class="demo-pos-closed-tag">CLOSED</span>'
            : '';

        const actionsHtml = isPreview ? '' : `
            <div class="demo-pos-actions">
                <button type="button" class="demo-act-btn" data-demo-act="edit" data-demo-id="${escapeHtml(pos.id)}" title="Edit Buy / Sell Price or Lots">
                    <i class="fa-solid fa-pen"></i> Edit
                </button>
                ${!metrics.isClosed ? `
                <button type="button" class="demo-act-btn is-close" data-demo-act="close" data-demo-id="${escapeHtml(pos.id)}" title="Book exit at current live LTP">
                    <i class="fa-solid fa-flag-checkered"></i> Exit @ LTP
                </button>` : ''}
                <button type="button" class="demo-act-btn is-del" data-demo-act="del" data-demo-id="${escapeHtml(pos.id)}" title="Remove Demo Position">
                    <i class="fa-solid fa-trash-can"></i>
                </button>
            </div>
        `;

        return `
            <div class="demo-pos-wrapper ${isPreview ? 'is-preview' : ''}" data-demo-card-id="${escapeHtml(isPreview ? '__preview__' : pos.id)}">
                <article class="demo-pos-card" aria-label="${escapeHtml(metrics.displaySymbol)} ${escapeHtml(metrics.subtitle)}">
                    <div class="demo-pos-row demo-pos-top">
                        <div class="demo-pos-title-wrap">
                            <span class="demo-pos-badge ${badgeCls}">${escapeHtml(metrics.badgeChar)}</span>
                            <span class="demo-pos-sym">${escapeHtml(metrics.displaySymbol)}</span>
                            <span class="demo-pos-dot">•</span>
                            <span class="demo-pos-exch">${escapeHtml(metrics.exchange)}</span>
                            ${statusChip}
                        </div>
                        <div class="demo-pos-ltp" data-demo-field="ltp">₹${fmtNum(metrics.ltp, 2)}</div>
                    </div>

                    <div class="demo-pos-row demo-pos-mid">
                        <div class="demo-pos-contract">${escapeHtml(metrics.subtitle || (eng ? eng.formatContractSubtitle(pos) : ''))}</div>
                        <div class="demo-pos-chg ${chgCls}" data-demo-field="chg">
                            <span class="demo-tri">${chgInfo.arrow}</span>${escapeHtml(chgInfo.text)}
                        </div>
                    </div>

                    <div class="demo-pos-row demo-pos-meta">
                        <span class="demo-pos-qty">${escapeHtml(metrics.positionLine)}</span>
                        ${!metrics.hasLiveQuote && !metrics.isClosed ? '<span class="demo-pos-loading">Fetching live...</span>' : ''}
                    </div>

                    <div class="demo-pos-divider"></div>

                    <div class="demo-pos-row demo-pos-bottom">
                        <div class="demo-pos-pnl-group">
                            <span class="demo-pos-pnl-label">Total P/L</span>
                            <span class="demo-pos-pnl-val ${totCls}" data-demo-field="totalPnl">
                                <span class="demo-tri">${totInfo.arrow}</span>${escapeHtml(totInfo.text)}
                            </span>
                        </div>
                        <div class="demo-pos-pnl-group is-right">
                            <span class="demo-pos-pnl-label">Day P/L</span>
                            <span class="demo-pos-pnl-val ${dayCls}" data-demo-field="dayPnl">
                                <span class="demo-tri">${dayInfo.arrow}</span>${escapeHtml(dayInfo.text)}
                            </span>
                        </div>
                    </div>
                </article>
                ${actionsHtml}
            </div>
        `;
    }

    function patchCardInPlace(pos, metrics) {
        const wrapper = document.querySelector(`[data-demo-card-id="${CSS.escape(pos.id)}"]`);
        if (!wrapper) return false;

        const chgInfo = formatDayChange(metrics.dayChange, metrics.dayChangePct);
        const totInfo = formatSignedPnl(metrics.totalPnl);
        const dayInfo = formatSignedPnl(metrics.dayPnl);

        const ltpEl = wrapper.querySelector('[data-demo-field="ltp"]');
        if (ltpEl) {
            const nextLtp = `₹${fmtNum(metrics.ltp, 2)}`;
            if (ltpEl.textContent !== nextLtp) {
                const prev = Number(ltpEl.dataset.prevVal || 0);
                ltpEl.textContent = nextLtp;
                ltpEl.dataset.prevVal = String(metrics.ltp);
                if (prev > 0 && Math.abs(metrics.ltp - prev) > 1e-6) {
                    const cls = metrics.ltp > prev ? 'is-flash-up' : 'is-flash-down';
                    ltpEl.classList.remove('is-flash-up', 'is-flash-down');
                    requestAnimationFrame(() => ltpEl.classList.add(cls));
                }
            }
        }
        const chgEl = wrapper.querySelector('[data-demo-field="chg"]');
        if (chgEl) {
            chgEl.className = `demo-pos-chg ${chgInfo.isNeg ? 'is-neg' : 'is-pos'}`;
            chgEl.innerHTML = `<span class="demo-tri">${chgInfo.arrow}</span>${escapeHtml(chgInfo.text)}`;
        }
        const totEl = wrapper.querySelector('[data-demo-field="totalPnl"]');
        if (totEl) {
            totEl.className = `demo-pos-pnl-val ${totInfo.isNeg ? 'is-neg' : 'is-pos'}`;
            totEl.innerHTML = `<span class="demo-tri">${totInfo.arrow}</span>${escapeHtml(totInfo.text)}`;
        }
        const dayEl = wrapper.querySelector('[data-demo-field="dayPnl"]');
        if (dayEl) {
            dayEl.className = `demo-pos-pnl-val ${dayInfo.isNeg ? 'is-neg' : 'is-pos'}`;
            dayEl.innerHTML = `<span class="demo-tri">${dayInfo.arrow}</span>${escapeHtml(dayInfo.text)}`;
        }
        const loadingEl = wrapper.querySelector('.demo-pos-loading');
        if (loadingEl && metrics.hasLiveQuote) loadingEl.remove();
        return true;
    }

    function updateSummaryBar(metricsList) {
        const eng = getEngine();
        if (!eng) return;
        const sum = eng.computePortfolioSummary(metricsList);
        const totInfo = formatSignedPnl(sum.totalPnl);
        const dayInfo = formatSignedPnl(sum.dayPnl);

        const cntEl = document.getElementById('demo-sum-count');
        const openEl = document.getElementById('demo-sum-open');
        const closedEl = document.getElementById('demo-sum-closed');
        const totEl = document.getElementById('demo-sum-total-pnl');
        const dayEl = document.getElementById('demo-sum-day-pnl');
        const invEl = document.getElementById('demo-sum-invested');

        if (cntEl) cntEl.textContent = String(sum.count);
        if (openEl) openEl.textContent = String(sum.openCount);
        if (closedEl) closedEl.textContent = String(sum.closedCount);
        if (invEl) invEl.textContent = `₹${fmtNum(sum.investedValue, 0)}`;
        if (totEl) {
            totEl.textContent = `${totInfo.isNeg ? '-' : (totInfo.isPos ? '+' : '')}₹${fmtNum(Math.abs(sum.totalPnl), 2)}`;
            totEl.className = `demo-sum-val ${totInfo.isNeg ? 'is-neg' : (totInfo.isPos ? 'is-pos' : '')}`;
        }
        if (dayEl) {
            dayEl.textContent = `${dayInfo.isNeg ? '-' : (dayInfo.isPos ? '+' : '')}₹${fmtNum(Math.abs(sum.dayPnl), 2)}`;
            dayEl.className = `demo-sum-val ${dayInfo.isNeg ? 'is-neg' : (dayInfo.isPos ? 'is-pos' : '')}`;
        }
    }

    function renderPositionsList() {
        const container = document.getElementById('demo-positions-grid');
        const eng = getEngine();
        if (!container || !eng) return;

        const metricsList = state.positions.map(pos => {
            const q = state.quotesByPosId.get(pos.id) || null;
            return eng.computeDemoPositionMetrics(pos, q);
        });
        updateSummaryBar(metricsList);

        if (state.positions.length === 0) {
            container.innerHTML = `
                <div class="demo-empty-state">
                    <i class="fa-solid fa-wallet"></i>
                    <h4>કોઈ Demo Position નથી</h4>
                    <p>ઉપરના ફોર્મમાંથી સ્ક્રીપ્ટ (NIFTY 50, BANKNIFTY, SENSEX, GOLD MINI, SILVER MINI, અથવા કોઈપણ NSE સ્ટોક), Buy/Sell ભાવ અને લોટ નાંખીને <strong>Add Demo Position</strong> ક્લિક કરો.</p>
                </div>
            `;
            return;
        }

        container.innerHTML = state.positions.map((pos, idx) =>
            buildDemoCardHtml(pos, metricsList[idx], { isPreview: false })
        ).join('');
    }

    // ---------------------------------------------------------------------
    // Entry Form Logic + Live Preview Card
    // ---------------------------------------------------------------------
    function getFormValues() {
        const eng = getEngine();
        const rawSym = document.getElementById('demo-sym-input')?.value || '';
        const meta = eng ? eng.resolveScriptMeta(rawSym) : null;
        const instType = document.getElementById('demo-inst-type')?.value || 'OPTION';
        const optType = document.getElementById('demo-opt-type')?.value || 'PE';
        const expiry = document.getElementById('demo-expiry-select')?.value || '';
        const strike = document.getElementById('demo-strike-select')?.value || document.getElementById('demo-strike-manual')?.value || '';
        const product = document.getElementById('demo-product-select')?.value || 'Overnight';
        const side = document.getElementById('demo-side-select')?.value || 'BUY';
        const buyPrice = document.getElementById('demo-buy-price')?.value ?? '';
        const sellPrice = document.getElementById('demo-sell-price')?.value ?? '';
        const lots = Number(document.getElementById('demo-lots-input')?.value || 1);
        const lotSize = Number(document.getElementById('demo-lotsize-input')?.value || (eng ? eng.getDefaultLotSize(rawSym, instType) : 1));
        return {
            symbol: meta ? meta.symbol : rawSym.trim().toUpperCase(),
            instrumentType: instType,
            optionType: optType,
            expiry,
            strike,
            product,
            side,
            buyPrice,
            sellPrice,
            lots: lots > 0 ? lots : 1,
            lotSize: lotSize > 0 ? lotSize : 1
        };
    }

    function updateFormLivePreview() {
        const eng = getEngine();
        const previewHost = document.getElementById('demo-live-preview-host');
        const qtyEl = document.getElementById('demo-total-qty-readout');
        const exchEl = document.getElementById('demo-exch-badge');
        const v = getFormValues();
        const qty = Math.round(v.lots * v.lotSize * 100) / 100;
        if (qtyEl) qtyEl.textContent = `${qty.toLocaleString('en-IN')} Qty`;
        if (exchEl && eng) exchEl.textContent = eng.resolveExchange(v.symbol || 'NIFTY', v.instrumentType);

        if (!previewHost || !eng) return;
        const samplePos = {
            ...v,
            symbol: v.symbol || 'BANKNIFTY',
            strike: v.instrumentType === 'OPTION' ? (v.strike || 62500) : ''
        };
        const metrics = eng.computeDemoPositionMetrics(samplePos, state.formLiveQuote);
        previewHost.innerHTML = buildDemoCardHtml(samplePos, metrics, { isPreview: true });
    }

    function updateFormContractQuote() {
        const eng = getEngine();
        const hintEl = document.getElementById('demo-live-ltp-readout');
        if (!eng) return;
        const v = getFormValues();

        if (v.instrumentType === 'OPTION' && state.formChain && Array.isArray(state.formChain.rows)) {
            const q = eng.extractQuoteFromOptionChain(state.formChain, v.strike, v.optionType);
            state.formLiveQuote = q;
            if (hintEl) {
                if (q && q.ltp > 0) {
                    const chgInfo = formatDayChange(q.change, q.prevClose > 0 ? (q.change / q.prevClose) * 100 : 0);
                    hintEl.textContent = `Live LTP: ₹${fmtNum(q.ltp, 2)} (${chgInfo.arrow}${chgInfo.text})`;
                    hintEl.className = `demo-ltp-hint ${chgInfo.isNeg ? 'is-neg' : 'is-pos'}`;
                } else {
                    hintEl.textContent = 'Select a strike with active LTP';
                    hintEl.className = 'demo-ltp-hint';
                }
            }
        } else if (v.instrumentType === 'EQUITY' && state.formLiveQuote) {
            const q = state.formLiveQuote;
            if (hintEl) {
                const chgInfo = formatDayChange(q.change, q.prevClose > 0 ? (q.change / q.prevClose) * 100 : 0);
                hintEl.textContent = `Live Spot: ₹${fmtNum(q.ltp, 2)} (${chgInfo.arrow}${chgInfo.text})`;
                hintEl.className = `demo-ltp-hint ${chgInfo.isNeg ? 'is-neg' : 'is-pos'}`;
            }
        } else if (hintEl) {
            hintEl.textContent = state.loadingChain ? 'Fetching live online...' : 'Live quote ready on select';
            hintEl.className = 'demo-ltp-hint';
        }
        updateFormLivePreview();
    }

    function toggleOptionFieldsVisibility() {
        const inst = document.getElementById('demo-inst-type')?.value || 'OPTION';
        const showOpt = inst === 'OPTION';
        document.querySelectorAll('.demo-opt-only-field').forEach(el => {
            el.classList.toggle('hidden', !showOpt);
        });
    }

    async function loadFormScriptDetails(keepStrike = '', keepExpiry = '') {
        const eng = getEngine();
        if (!eng) return;
        const rawSym = document.getElementById('demo-sym-input')?.value || '';
        const meta = eng.resolveScriptMeta(rawSym);
        const statusEl = document.getElementById('demo-form-status');
        if (!meta) return;

        // Highlight matching quick pill
        document.querySelectorAll('.demo-quick-pill').forEach(b => {
            b.classList.toggle('active', eng.normalizeScriptInput(b.dataset.demoSym) === meta.symbol);
        });

        const instSel = document.getElementById('demo-inst-type');
        const lotSizeInput = document.getElementById('demo-lotsize-input');
        const expSel = document.getElementById('demo-expiry-select');
        const strikeSel = document.getElementById('demo-strike-select');
        const strikeManual = document.getElementById('demo-strike-manual');

        state.loadingChain = true;
        if (statusEl) statusEl.textContent = `Fetching live ${meta.display} data online...`;

        try {
            if (instSel?.value === 'EQUITY') {
                state.formChain = null;
                if (lotSizeInput && !state.editingId) lotSizeInput.value = '1';
                const eqQ = await fetchEquityQuote(meta);
                state.formLiveQuote = eqQ;
                if (statusEl) {
                    statusEl.textContent = eqQ ? `Live ${meta.display} spot loaded` : `${meta.display} quote unavailable right now`;
                }
                updateFormContractQuote();
                return;
            }

            // Try Option Chain
            const chain = await fetchOptionChainCached(meta.ocSymbol, keepExpiry || '', 1500);
            if (!chain || chain.noFno || !Array.isArray(chain.rows) || chain.rows.length === 0) {
                // Smooth automatic fallback to Cash Equity for non-F&O NSE companies
                if (instSel) instSel.value = 'EQUITY';
                toggleOptionFieldsVisibility();
                if (lotSizeInput && !state.editingId) lotSizeInput.value = '1';
                state.formChain = null;
                const eqQ = await fetchEquityQuote(meta);
                state.formLiveQuote = eqQ;
                if (statusEl) statusEl.textContent = `${meta.display} has no F&O chain — switched to Equity Cash live`;
                updateFormContractQuote();
                return;
            }

            state.formChain = chain;
            state.formChainSym = meta.ocSymbol;
            state.formChainExpiry = chain.expiry || '';

            if (lotSizeInput && !state.editingId) {
                const defaultLot = Number(chain.lotSize) > 0 ? Number(chain.lotSize) : eng.getDefaultLotSize(meta.symbol, 'OPTION');
                lotSizeInput.value = String(defaultLot);
            }

            // Populate Expiries dropdown
            if (expSel) {
                const expiries = Array.isArray(chain.expiries) && chain.expiries.length
                    ? chain.expiries
                    : (chain.expiry ? [chain.expiry] : []);
                expSel.innerHTML = expiries.map(ex => {
                    const lbl = eng.formatExpiryTag(ex);
                    return `<option value="${escapeHtml(ex)}">${escapeHtml(lbl || ex)}</option>`;
                }).join('');
                const targetExp = (keepExpiry && expiries.includes(keepExpiry)) ? keepExpiry : (chain.expiry || expiries[0] || '');
                if (targetExp) expSel.value = targetExp;
            }

            // Populate Strikes dropdown sorted cleanly around ATM
            if (strikeSel) {
                const rows = chain.rows.filter(r => Number(r.strike) > 0);
                strikeSel.innerHTML = rows.map(r => {
                    const s = Number(r.strike);
                    return `<option value="${s}">${s}</option>`;
                }).join('');
                strikeSel.classList.remove('hidden');
                if (strikeManual) strikeManual.classList.add('hidden');

                let chosenStrike = '';
                if (keepStrike && rows.some(r => Math.abs(Number(r.strike) - Number(keepStrike)) < 0.5)) {
                    const match = rows.find(r => Math.abs(Number(r.strike) - Number(keepStrike)) < 0.5);
                    chosenStrike = String(match.strike);
                } else if (chain.atmStrike) {
                    const nearest = rows.reduce((best, r) => (
                        Math.abs(Number(r.strike) - Number(chain.atmStrike)) < Math.abs(Number(best.strike) - Number(chain.atmStrike)) ? r : best
                    ), rows[0]);
                    chosenStrike = String(nearest.strike);
                } else if (rows.length) {
                    chosenStrike = String(rows[Math.floor(rows.length / 2)].strike);
                }
                if (chosenStrike) strikeSel.value = chosenStrike;
            }

            if (statusEl) {
                statusEl.textContent = `Live ${meta.display} • Spot ₹${fmtNum(chain.spotPrice || chain.atmStrike || 0, 2)} • ${chain.rows.length} strikes`;
            }
            updateFormContractQuote();
        } catch (err) {
            if (statusEl) statusEl.textContent = `Could not fetch ${meta.display}: ${err?.message || 'network error'}`;
        } finally {
            state.loadingChain = false;
        }
    }

    function resetFormAfterSubmit() {
        state.editingId = null;
        const submitBtn = document.getElementById('demo-submit-btn');
        const cancelBtn = document.getElementById('demo-cancel-edit-btn');
        const buyInput = document.getElementById('demo-buy-price');
        const sellInput = document.getElementById('demo-sell-price');
        if (submitBtn) submitBtn.innerHTML = '<i class="fa-solid fa-plus"></i> Add Demo Position';
        if (cancelBtn) cancelBtn.classList.add('hidden');
        if (buyInput) buyInput.value = '';
        if (sellInput) sellInput.value = '';
        updateFormLivePreview();
    }

    async function handleFormSubmit(ev) {
        if (ev) ev.preventDefault();
        const eng = getEngine();
        if (!eng) return;
        const v = getFormValues();
        if (!v.symbol) {
            window.showNotification?.('Please select a script (e.g. BANKNIFTY, NIFTY, SENSEX, RELIANCE).', 'warning');
            return;
        }
        const hasBuy = v.buyPrice !== '' && Number(v.buyPrice) > 0;
        const hasSell = v.sellPrice !== '' && Number(v.sellPrice) > 0;
        if (!hasBuy && !hasSell) {
            window.showNotification?.('Please enter Buy Price (ખરીદીનો ભાવ) or Sell Price (વેચાણનો ભાવ).', 'warning');
            return;
        }

        const exchange = eng.resolveExchange(v.symbol, v.instrumentType);
        const nowMs = Date.now();

        if (state.editingId) {
            const idx = state.positions.findIndex(p => p.id === state.editingId);
            if (idx !== -1) {
                state.positions[idx] = {
                    ...state.positions[idx],
                    ...v,
                    exchange,
                    updatedAt: nowMs
                };
                if (state.formLiveQuote) {
                    state.quotesByPosId.set(state.editingId, { ...state.formLiveQuote, updatedAt: nowMs });
                }
            }
            window.showNotification?.(`Updated ${v.symbol} demo position.`, 'success');
        } else {
            const newId = `demo_${nowMs}_${Math.random().toString(36).slice(2, 7)}`;
            const pos = {
                id: newId,
                ...v,
                exchange,
                createdAt: nowMs,
                updatedAt: nowMs
            };
            state.positions.unshift(pos);
            if (state.formLiveQuote) {
                state.quotesByPosId.set(newId, { ...state.formLiveQuote, updatedAt: nowMs });
            }
            window.showNotification?.(`Added ${v.symbol} to Demo Trading!`, 'success');
        }

        saveLocalPositions();
        resetFormAfterSubmit();
        renderPositionsList();
        refreshAllPositionQuotes(true);
    }

    function startEditPosition(id) {
        const pos = state.positions.find(p => p.id === id);
        if (!pos) return;
        state.editingId = id;

        const symEl = document.getElementById('demo-sym-input');
        const instEl = document.getElementById('demo-inst-type');
        const optEl = document.getElementById('demo-opt-type');
        const prodEl = document.getElementById('demo-product-select');
        const sideEl = document.getElementById('demo-side-select');
        const buyEl = document.getElementById('demo-buy-price');
        const sellEl = document.getElementById('demo-sell-price');
        const lotsEl = document.getElementById('demo-lots-input');
        const lotSizeEl = document.getElementById('demo-lotsize-input');
        const submitBtn = document.getElementById('demo-submit-btn');
        const cancelBtn = document.getElementById('demo-cancel-edit-btn');

        if (symEl) symEl.value = pos.symbol;
        if (instEl) instEl.value = pos.instrumentType || 'OPTION';
        if (optEl) optEl.value = pos.optionType || 'PE';
        if (prodEl) prodEl.value = pos.product || 'Overnight';
        if (sideEl) sideEl.value = pos.side || 'BUY';
        if (buyEl) buyEl.value = pos.buyPrice !== '' && pos.buyPrice != null ? String(pos.buyPrice) : '';
        if (sellEl) sellEl.value = pos.sellPrice !== '' && pos.sellPrice != null ? String(pos.sellPrice) : '';
        if (lotsEl) lotsEl.value = String(pos.lots || 1);
        if (lotSizeEl) lotSizeEl.value = String(pos.lotSize || 1);
        if (submitBtn) submitBtn.innerHTML = '<i class="fa-solid fa-check"></i> Update Position';
        if (cancelBtn) cancelBtn.classList.remove('hidden');

        toggleOptionFieldsVisibility();
        loadFormScriptDetails(pos.strike, pos.expiry);
        document.getElementById('demo-entry-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    async function closePositionAtLiveLtp(id) {
        const pos = state.positions.find(p => p.id === id);
        if (!pos) return;
        let q = state.quotesByPosId.get(id);
        if (!q || !(q.ltp > 0)) {
            q = await fetchLiveQuoteForPosition(pos, 0);
            if (q) state.quotesByPosId.set(id, { ...q, updatedAt: Date.now() });
        }
        if (!q || !(q.ltp > 0)) {
            window.showNotification?.('Live LTP not available yet. Please try Refresh first.', 'warning');
            return;
        }
        if (pos.buyPrice !== '' && Number(pos.buyPrice) > 0 && !(Number(pos.sellPrice) > 0)) {
            pos.sellPrice = q.ltp;
        } else if (pos.sellPrice !== '' && Number(pos.sellPrice) > 0 && !(Number(pos.buyPrice) > 0)) {
            pos.buyPrice = q.ltp;
        }
        pos.updatedAt = Date.now();
        saveLocalPositions();
        renderPositionsList();
        window.showNotification?.(`Booked exit for ${pos.symbol} @ ₹${fmtNum(q.ltp, 2)}`, 'success');
    }

    function deletePosition(id) {
        state.positions = state.positions.filter(p => p.id !== id);
        state.quotesByPosId.delete(id);
        if (state.editingId === id) resetFormAfterSubmit();
        saveLocalPositions();
        renderPositionsList();
    }

    // ---------------------------------------------------------------------
    // Real-Time Polling Loop (runs only when Demo Trading tab is visible)
    // ---------------------------------------------------------------------
    async function refreshAllPositionQuotes(force = false) {
        const eng = getEngine();
        if (!eng || state.polling || state.positions.length === 0) return;
        state.polling = true;
        const maxAge = force ? 0 : 1400;
        const refreshEl = document.getElementById('demo-last-sync');
        try {
            await Promise.allSettled(state.positions.map(async (pos) => {
                const q = await fetchLiveQuoteForPosition(pos, maxAge);
                if (q && q.ltp > 0) {
                    state.quotesByPosId.set(pos.id, { ...q, updatedAt: Date.now() });
                }
            }));

            const metricsList = state.positions.map(pos =>
                eng.computeDemoPositionMetrics(pos, state.quotesByPosId.get(pos.id) || null)
            );
            state.positions.forEach((pos, idx) => {
                patchCardInPlace(pos, metricsList[idx]);
            });
            updateSummaryBar(metricsList);

            if (refreshEl) {
                const tStr = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
                refreshEl.textContent = `Live · ${tStr}`;
            }
        } finally {
            state.polling = false;
        }
    }

    function isTabVisible() {
        const pane = document.getElementById('demo-trading-tab-content');
        return Boolean(pane && !pane.classList.contains('hidden'));
    }

    function ensurePollTimer() {
        if (state.pollTimer) return;
        state.pollTimer = setInterval(() => {
            if (!isTabVisible()) return;
            refreshAllPositionQuotes(false);
        }, LIVE_POLL_MS);
    }

    function openDemoTradingTab() {
        document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('#main-app div[id$="-tab-content"], #main-app section[id$="-tab-content"]').forEach(el => el.classList.add('hidden'));
        const tabBtn = document.getElementById('tab-demo-trading');
        const pane = document.getElementById('demo-trading-tab-content');
        if (tabBtn) tabBtn.classList.add('active');
        if (pane) pane.classList.remove('hidden');
        window.RfTerminalUI?.updateActiveWorkspaceTitle?.();
        document.body.classList.remove('sidebar-open', 'sidebar-mobile-open');

        populateSymbolDatalist();
        loadPositionsFromCloud();
        renderPositionsList();
        if (!state.formChain) {
            loadFormScriptDetails();
        }
        refreshAllPositionQuotes(true);
        ensurePollTimer();
    }

    function bindEvents() {
        const tabBtn = document.getElementById('tab-demo-trading');
        if (tabBtn && !tabBtn.dataset.bound) {
            tabBtn.dataset.bound = '1';
            tabBtn.addEventListener('click', openDemoTradingTab);
        }

        const form = document.getElementById('demo-trade-form');
        if (form && !form.dataset.bound) {
            form.dataset.bound = '1';
            form.addEventListener('submit', handleFormSubmit);
        }

        const quickWrap = document.getElementById('demo-quick-scripts');
        if (quickWrap && !quickWrap.dataset.bound) {
            quickWrap.dataset.bound = '1';
            quickWrap.addEventListener('click', ev => {
                const pill = ev.target.closest('.demo-quick-pill');
                if (!pill) return;
                const symEl = document.getElementById('demo-sym-input');
                const instEl = document.getElementById('demo-inst-type');
                if (symEl) symEl.value = pill.dataset.demoSym || 'BANKNIFTY';
                if (instEl && pill.dataset.demoInst) instEl.value = pill.dataset.demoInst;
                state.editingId = null;
                toggleOptionFieldsVisibility();
                loadFormScriptDetails();
            });
        }

        const symInput = document.getElementById('demo-sym-input');
        if (symInput && !symInput.dataset.bound) {
            symInput.dataset.bound = '1';
            symInput.addEventListener('focus', () => {
                const dl = document.getElementById('demo-symbol-datalist');
                if (!dl || dl.options.length < 1000) populateSymbolDatalist();
            });
            symInput.addEventListener('change', () => {
                state.editingId = null;
                loadFormScriptDetails();
            });
        }

        const loadSymBtn = document.getElementById('demo-load-sym-btn');
        if (loadSymBtn && !loadSymBtn.dataset.bound) {
            loadSymBtn.dataset.bound = '1';
            loadSymBtn.addEventListener('click', () => loadFormScriptDetails());
        }

        const instSel = document.getElementById('demo-inst-type');
        if (instSel && !instSel.dataset.bound) {
            instSel.dataset.bound = '1';
            instSel.addEventListener('change', () => {
                toggleOptionFieldsVisibility();
                loadFormScriptDetails();
            });
        }

        const expSel = document.getElementById('demo-expiry-select');
        if (expSel && !expSel.dataset.bound) {
            expSel.dataset.bound = '1';
            expSel.addEventListener('change', () => {
                const keepStrike = document.getElementById('demo-strike-select')?.value || '';
                loadFormScriptDetails(keepStrike, expSel.value);
            });
        }

        ['demo-opt-type', 'demo-strike-select'].forEach(id => {
            const el = document.getElementById(id);
            if (el && !el.dataset.bound) {
                el.dataset.bound = '1';
                el.addEventListener('change', updateFormContractQuote);
            }
        });

        ['demo-product-select', 'demo-side-select', 'demo-buy-price', 'demo-sell-price', 'demo-lots-input', 'demo-lotsize-input'].forEach(id => {
            const el = document.getElementById(id);
            if (el && !el.dataset.bound) {
                el.dataset.bound = '1';
                el.addEventListener('input', updateFormLivePreview);
                el.addEventListener('change', updateFormLivePreview);
            }
        });

        const fillBuyBtn = document.getElementById('demo-fill-buy-ltp');
        if (fillBuyBtn && !fillBuyBtn.dataset.bound) {
            fillBuyBtn.dataset.bound = '1';
            fillBuyBtn.addEventListener('click', () => {
                if (state.formLiveQuote?.ltp > 0) {
                    const el = document.getElementById('demo-buy-price');
                    if (el) { el.value = String(state.formLiveQuote.ltp); updateFormLivePreview(); }
                }
            });
        }

        const fillSellBtn = document.getElementById('demo-fill-sell-ltp');
        if (fillSellBtn && !fillSellBtn.dataset.bound) {
            fillSellBtn.dataset.bound = '1';
            fillSellBtn.addEventListener('click', () => {
                if (state.formLiveQuote?.ltp > 0) {
                    const el = document.getElementById('demo-sell-price');
                    if (el) { el.value = String(state.formLiveQuote.ltp); updateFormLivePreview(); }
                }
            });
        }

        const cancelBtn = document.getElementById('demo-cancel-edit-btn');
        if (cancelBtn && !cancelBtn.dataset.bound) {
            cancelBtn.dataset.bound = '1';
            cancelBtn.addEventListener('click', resetFormAfterSubmit);
        }

        const refreshBtn = document.getElementById('demo-refresh-all-btn');
        if (refreshBtn && !refreshBtn.dataset.bound) {
            refreshBtn.dataset.bound = '1';
            refreshBtn.addEventListener('click', () => refreshAllPositionQuotes(true));
        }

        const clearBtn = document.getElementById('demo-clear-all-btn');
        if (clearBtn && !clearBtn.dataset.bound) {
            clearBtn.dataset.bound = '1';
            clearBtn.addEventListener('click', () => {
                if (state.positions.length === 0) return;
                state.positions = [];
                state.quotesByPosId.clear();
                resetFormAfterSubmit();
                saveLocalPositions();
                renderPositionsList();
                window.showNotification?.('All Demo Trading positions cleared.', 'success');
            });
        }

        const grid = document.getElementById('demo-positions-grid');
        if (grid && !grid.dataset.bound) {
            grid.dataset.bound = '1';
            grid.addEventListener('click', ev => {
                const btn = ev.target.closest('button[data-demo-act]');
                if (!btn) return;
                const act = btn.dataset.demoAct;
                const id = btn.dataset.demoId;
                if (act === 'edit') startEditPosition(id);
                else if (act === 'close') closePositionAtLiveLtp(id);
                else if (act === 'del') deletePosition(id);
            });
        }
    }

    function init() {
        loadLocalPositions();
        bindEvents();
        toggleOptionFieldsVisibility();
        populateSymbolDatalist();
        renderPositionsList();
        updateFormLivePreview();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

    window.RfDemoTrading = {
        open: openDemoTradingTab,
        refreshAll: () => refreshAllPositionQuotes(true),
        getPositions: () => state.positions.slice()
    };
})();

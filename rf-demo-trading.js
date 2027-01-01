// =========================================================================
// Rahul Finance — Demo Trading Terminal Tab
// Replicates the clean Dhan/Groww position card from DEMO_63fbbb6e.jpg
// while fetching live LTP, Day Change, Day Change%, Expiry, Strikes, & P/L
// online for NIFTY 50, BANK NIFTY, SENSEX, GOLD, GOLD MINI, SILVER, SILVER MINI
// & ALL NSE stocks (Futures, Call/Put Options & Cash Equity).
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
        liveMarketCache: { ts: 0, data: null },
        formChain: null,          // currently loaded option chain for the entry form
        formChainSym: '',
        formChainExpiry: '',
        formFutureContracts: [],  // MCX live futures contracts for the active form symbol
        formFutureSym: '',
        formLiveQuote: null,
        loadSeq: 0,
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
    function isNotExpiredPosition(pos) {
        if (!pos || !pos.id || !pos.symbol) return false;
        const expTag = pos.expiry || pos.expiryTag || '';
        if (!expTag || pos.instrumentType === 'EQUITY' || pos.instrumentType === 'CASH') return true;
        const mhEng = window.MasterHubEngine;
        if (mhEng && typeof mhEng.isContractExpired === 'function') {
            return !mhEng.isContractExpired(expTag);
        }
        return true;
    }

    function loadLocalPositions() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (!raw) {
                state.positions = [];
                return;
            }
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
                state.positions = parsed.filter(isNotExpiredPosition);
            }
        } catch (_) {
            state.positions = [];
        }
    }

    function saveLocalPositions() {
        state.positions = state.positions.filter(isNotExpiredPosition);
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
                    state.positions = data.positions.filter(isNotExpiredPosition);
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

        if (eng && Array.isArray(eng.PRESET_SCRIPTS)) {
            eng.PRESET_SCRIPTS.forEach(p => {
                addOpt(p.symbol, `${p.label} (${p.exchangeFno})`);
            });
        }
        addOpt('NIFTY50', 'NIFTY 50 Index (NFO)');
        addOpt('GOLD', 'GOLD (MCX)');
        addOpt('GOLD MINI', 'GOLD MINI (MCX)');
        addOpt('SILVER', 'SILVER (MCX)');
        addOpt('SILVER MINI', 'SILVER MINI (MCX)');

        // Mirror all 240+ F&O scripts and all 3,017+ NSE listed companies from app datalists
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

    async function fetchLiveMarketCached(maxAgeMs = 1500) {
        if (state.liveMarketCache.data && (Date.now() - state.liveMarketCache.ts) < maxAgeMs) {
            return state.liveMarketCache.data;
        }
        const res = await fetch('/api/live-market', { cache: 'no-store' });
        if (!res.ok) return state.liveMarketCache.data || null;
        const json = await res.json();
        if (json && typeof json === 'object') {
            state.liveMarketCache = { ts: Date.now(), data: json };
            return json;
        }
        return state.liveMarketCache.data || null;
    }

    function extractUnderlyingQuoteFromChain(chain) {
        if (!chain || typeof chain !== 'object') return null;
        const ltp = Number(chain.spotPrice);
        if (!Number.isFinite(ltp) || ltp <= 0) return null;
        let change = Number(chain.spotChange);
        const pct = Number(chain.spotChangePct);
        let prevClose = 0;
        if (Number.isFinite(change)) {
            prevClose = ltp - change;
        } else if (Number.isFinite(pct) && pct !== -100) {
            prevClose = ltp / (1 + pct / 100);
            change = ltp - prevClose;
        } else {
            change = 0;
        }
        return {
            ltp: Math.round(ltp * 100) / 100,
            change: Math.round(change * 100) / 100,
            prevClose: prevClose > 0 ? Math.round(prevClose * 100) / 100 : 0,
            expiry: chain.expiry || '',
            expiries: Array.isArray(chain.expiries) ? chain.expiries : []
        };
    }

    async function fetchYahooQuoteBySymbol(yahooSymbol) {
        if (!yahooSymbol) return null;
        const res = await fetch(`/api/yahoo?symbol=${encodeURIComponent(yahooSymbol)}&tick=1`, { cache: 'no-store' });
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

    async function fetchEquityQuote(meta) {
        if (!meta) return null;
        const snap = window.__rfLiveMarketSnapshot;
        if (snap && snap[meta.yahooSymbol] && Number(snap[meta.yahooSymbol].price) > 0) {
            const it = snap[meta.yahooSymbol];
            const ltp = Number(it.price);
            const chg = Number(it.change || 0);
            const prev = Number(it.prevClose) > 0 ? Number(it.prevClose) : (ltp - chg);
            return { ltp, change: chg, prevClose: prev > 0 ? prev : 0 };
        }
        const primary = await fetchYahooQuoteBySymbol(meta.yahooSymbol);
        if (primary && primary.ltp > 0) return primary;
        if (meta.yahooFallback) {
            return fetchYahooQuoteBySymbol(meta.yahooFallback);
        }
        return null;
    }

    async function fetchLiveQuoteForPosition(pos, maxAgeMs = 1500) {
        const eng = getEngine();
        if (!eng || !pos) return null;
        const meta = eng.resolveScriptMeta(pos.symbol);
        if (!meta) return null;
        const inst = eng.normalizeInstrumentType(pos.instrumentType);
        if (inst === 'OPTION') {
            const chain = await fetchOptionChainCached(meta.ocSymbol, pos.expiry || '', maxAgeMs);
            if (!chain || chain.noFno || !Array.isArray(chain.rows) || chain.rows.length === 0) {
                return null;
            }
            return eng.extractQuoteFromOptionChain(chain, pos.strike, pos.optionType);
        }
        if (inst === 'FUTURE') {
            if (meta.liveMarketKey) {
                const lm = await fetchLiveMarketCached(maxAgeMs);
                return eng.extractFutureQuoteFromLiveMarket(lm, meta.symbol, pos.expiry || '');
            }
            const chain = await fetchOptionChainCached(meta.ocSymbol, pos.expiry || '', maxAgeMs);
            const spotQ = extractUnderlyingQuoteFromChain(chain);
            if (spotQ && spotQ.ltp > 0) return spotQ;
            return fetchEquityQuote(meta);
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

        const beforeLen = state.positions.length;
        state.positions = state.positions.filter(isNotExpiredPosition);
        if (state.positions.length !== beforeLen) saveLocalPositions();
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
                    <p>ઉપરના ફોર્મમાંથી સ્ક્રીપ્ટ (GOLD, GOLD MINI, SILVER, SILVER MINI, NIFTY 50, BANKNIFTY, SENSEX અથવા કોઈપણ ઇક્વીટી સ્ટોક), Futures / Call-Put / Cash, Expiry, Buy/Sell ભાવ અને લોટ નાંખીને <strong>Add Demo Position</strong> ક્લિક કરો.</p>
                </div>
            `;
            return;
        }

        container.innerHTML = state.positions
            .map((pos, idx) => buildDemoCardHtml(pos, metricsList[idx], { isPreview: false }))
            .join('');
    }

    // ---------------------------------------------------------------------
    // Entry Form: Live Option Chain / Equity Resolution & Live Preview Card
    // ---------------------------------------------------------------------
    function getFormValues() {
        const eng = getEngine();
        const rawSym = document.getElementById('demo-sym-input')?.value || 'BANKNIFTY';
        const symbol = eng ? eng.normalizeScriptInput(rawSym) : rawSym.trim().toUpperCase();
        const instrumentType = document.getElementById('demo-inst-type')?.value || 'OPTION';
        const optionType = document.getElementById('demo-opt-type')?.value || 'PE';
        const expiry = document.getElementById('demo-expiry-select')?.value || '';
        const strikeSelect = document.getElementById('demo-strike-select');
        const strikeManual = document.getElementById('demo-strike-manual');
        const strikeVal = (strikeSelect && !strikeSelect.classList.contains('hidden') && strikeSelect.value)
            ? strikeSelect.value
            : (strikeManual?.value || '');
        const product = document.getElementById('demo-product-select')?.value || 'Overnight';
        const side = document.getElementById('demo-side-select')?.value || 'BUY';
        const buyPrice = document.getElementById('demo-buy-price')?.value ?? '';
        const sellPrice = document.getElementById('demo-sell-price')?.value ?? '';
        const lots = Number(document.getElementById('demo-lots-input')?.value) || 0;
        const lotSize = Number(document.getElementById('demo-lotsize-input')?.value) || 1;
        return {
            symbol,
            instrumentType,
            optionType,
            expiry,
            strike: strikeVal ? Number(strikeVal) : '',
            product,
            side,
            buyPrice,
            sellPrice,
            lots,
            lotSize
        };
    }

    function toggleInstrumentFieldsVisibility() {
        const eng = getEngine();
        const inst = eng
            ? eng.normalizeInstrumentType(document.getElementById('demo-inst-type')?.value || 'OPTION')
            : (document.getElementById('demo-inst-type')?.value || 'OPTION');
        const isOpt = inst === 'OPTION';
        const isFno = inst === 'OPTION' || inst === 'FUTURE';
        document.querySelectorAll('.demo-opt-only-field').forEach(el => {
            el.classList.toggle('hidden', !isOpt);
        });
        document.querySelectorAll('.demo-fno-only-field').forEach(el => {
            el.classList.toggle('hidden', !isFno);
        });
    }

    function setFormStatus(msg, tone = '') {
        const el = document.getElementById('demo-form-status');
        if (!el) return;
        el.textContent = msg;
        el.dataset.tone = tone;
    }

    function updateFormLivePreview() {
        const eng = getEngine();
        const host = document.getElementById('demo-live-preview-host');
        if (!eng || !host) return;
        const fv = getFormValues();
        const metrics = eng.computeDemoPositionMetrics(fv, state.formLiveQuote);

        const exchEl = document.getElementById('demo-exch-badge');
        const qtyEl = document.getElementById('demo-total-qty-readout');
        const ltpHintEl = document.getElementById('demo-live-ltp-readout');

        if (exchEl) exchEl.textContent = metrics.exchange;
        if (qtyEl) qtyEl.textContent = `${fmtNum(metrics.qty, 0)} Qty`;
        if (ltpHintEl) {
            if (state.formLiveQuote?.ltp > 0) {
                const c = formatDayChange(metrics.dayChange, metrics.dayChangePct);
                ltpHintEl.textContent = `Live LTP: ₹${fmtNum(metrics.ltp, 2)} (${c.arrow}${c.text})`;
                ltpHintEl.className = `demo-ltp-hint ${c.isNeg ? 'is-neg' : 'is-pos'}`;
            } else {
                ltpHintEl.textContent = state.loadingChain ? 'Fetching live quote...' : 'Enter Buy/Sell & Lots';
                ltpHintEl.className = 'demo-ltp-hint';
            }
        }

        host.innerHTML = buildDemoCardHtml({ id: '__preview__', ...fv }, metrics, { isPreview: true });
    }

    function populateExpirySelect(expSel, expiries, targetExp, eng) {
        if (!expSel) return;
        if (Array.isArray(expiries) && expiries.length > 0) {
            const chosen = targetExp && expiries.includes(targetExp) ? targetExp : expiries[0];
            expSel.innerHTML = expiries
                .map(exp => `<option value="${escapeHtml(exp)}" ${exp === chosen ? 'selected' : ''}>${escapeHtml(eng.formatExpiryTag(exp) || exp)}</option>`)
                .join('');
        } else {
            expSel.innerHTML = '<option value="">Auto Live</option>';
        }
    }

    function updateFormContractQuote() {
        const eng = getEngine();
        if (!eng) return;
        const fv = getFormValues();
        const inst = eng.normalizeInstrumentType(fv.instrumentType);
        if (inst === 'OPTION' && state.formChain && fv.strike) {
            const q = eng.extractQuoteFromOptionChain(state.formChain, fv.strike, fv.optionType);
            if (q) state.formLiveQuote = q;
        } else if (inst === 'FUTURE' && state.formFutureContracts.length > 0 && state.formFutureSym === fv.symbol) {
            const chosen = state.formFutureContracts.find(c => c.expiry === fv.expiry) || state.formFutureContracts[0];
            if (chosen) {
                state.formLiveQuote = { ltp: chosen.ltp, change: chosen.change, prevClose: chosen.prevClose, expiry: chosen.expiry };
            }
        }
        updateFormLivePreview();
    }

    function syncQuickScriptPills(symbol) {
        document.querySelectorAll('#demo-quick-scripts .demo-quick-pill').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.demoSym === symbol);
        });
    }

    async function loadFormScriptDetails(preferredStrike = '', preferredExpiry = '') {
        const eng = getEngine();
        if (!eng) return;
        const fv = getFormValues();
        const meta = eng.resolveScriptMeta(fv.symbol);
        if (!meta) {
            setFormStatus('કૃપા કરીને માન્ય સ્ક્રીપ્ટ પસંદ કરો.', 'warn');
            return;
        }

        const seq = ++state.loadSeq;
        const inst = eng.normalizeInstrumentType(fv.instrumentType);

        syncQuickScriptPills(meta.symbol);
        const symInput = document.getElementById('demo-sym-input');
        if (symInput && symInput.value.trim().toUpperCase() !== meta.symbol) {
            symInput.value = meta.symbol;
        }

        const lotsEl = document.getElementById('demo-lots-input');
        const lotSizeEl = document.getElementById('demo-lotsize-input');
        const instSel = document.getElementById('demo-inst-type');
        const expSel = document.getElementById('demo-expiry-select');
        const strikeSel = document.getElementById('demo-strike-select');
        const strikeManual = document.getElementById('demo-strike-manual');

        if (!state.editingId) {
            if (lotSizeEl) lotSizeEl.value = String(resolveAutoLotSize(meta.symbol, inst, 0));
            if (lotsEl && (!(Number(lotsEl.value) > 0))) lotsEl.value = '1';
        }

        state.loadingChain = true;
        state.formLiveQuote = null;
        setFormStatus(`Loading live ${meta.display} (${inst === 'FUTURE' ? 'FUT' : inst})...`);
        updateFormLivePreview();

        try {
            if (inst === 'OPTION') {
                state.formFutureContracts = [];
                state.formFutureSym = '';
                const chain = await fetchOptionChainCached(meta.ocSymbol, preferredExpiry || '', 1500);
                if (seq !== state.loadSeq) return;
                if (chain && !chain.noFno && Array.isArray(chain.rows) && chain.rows.length > 0) {
                    state.formChain = chain;
                    state.formChainSym = meta.symbol;
                    state.formChainExpiry = chain.expiry || '';

                    const targetExp = preferredExpiry && Array.isArray(chain.expiries) && chain.expiries.includes(preferredExpiry)
                        ? preferredExpiry
                        : (chain.expiry || (chain.expiries && chain.expiries[0]) || '');
                    populateExpirySelect(expSel, chain.expiries, targetExp, eng);

                    const atm = Number(chain.atmStrike) || Number(chain.rows[Math.floor(chain.rows.length / 2)].strike);
                    let chosenStrike = Number(preferredStrike) || atm;
                    if (!chain.rows.some(r => Math.abs(Number(r.strike) - chosenStrike) < 0.01)) {
                        chosenStrike = atm;
                    }
                    if (strikeSel) {
                        strikeSel.classList.remove('hidden');
                        strikeSel.innerHTML = chain.rows
                            .map(r => `<option value="${escapeHtml(r.strike)}" ${Math.abs(Number(r.strike) - chosenStrike) < 0.01 ? 'selected' : ''}>${escapeHtml(r.strike)}${Math.abs(Number(r.strike) - atm) < 0.01 ? ' (ATM)' : ''}</option>`)
                            .join('');
                    }
                    if (strikeManual) strikeManual.classList.add('hidden');

                    const chainLot = resolveAutoLotSize(meta.symbol, 'OPTION', chain.lotSize);
                    if (lotSizeEl && !state.editingId) lotSizeEl.value = String(chainLot);

                    const optType = document.getElementById('demo-opt-type')?.value || 'PE';
                    const q = eng.extractQuoteFromOptionChain(chain, chosenStrike, optType);
                    state.formLiveQuote = q;
                    const spotTxt = Number(chain.spotPrice) > 0 ? ` • Spot ₹${fmtNum(chain.spotPrice, 2)}` : '';
                    const optLtpTxt = q?.ltp > 0 ? ` • ${chosenStrike} ${optType} ₹${fmtNum(q.ltp, 2)}` : '';
                    setFormStatus(`Live ${meta.display}${spotTxt}${optLtpTxt} • ${chain.rows.length} strikes`, 'ok');
                } else {
                    if (instSel) instSel.value = 'EQUITY';
                    toggleInstrumentFieldsVisibility();
                    if (lotSizeEl && !state.editingId) lotSizeEl.value = '1';
                    const eqQuote = await fetchEquityQuote(meta);
                    if (seq !== state.loadSeq) return;
                    state.formChain = null;
                    state.formLiveQuote = eqQuote;
                    if (eqQuote && eqQuote.ltp > 0) {
                        setFormStatus(`${meta.display} is Cash Equity (NSE) • Live ₹${fmtNum(eqQuote.ltp, 2)}`, 'ok');
                    } else {
                        setFormStatus(`${meta.display} switched to Equity Cash. Live price unavailable right now.`, 'warn');
                    }
                }
            } else if (inst === 'FUTURE') {
                state.formChain = null;
                state.formChainSym = '';
                state.formChainExpiry = '';
                if (meta.liveMarketKey) {
                    const lm = await fetchLiveMarketCached(1200);
                    if (seq !== state.loadSeq) return;
                    const fut = eng.extractFutureQuoteFromLiveMarket(lm, meta.symbol, preferredExpiry || '');
                    if (fut && fut.ltp > 0) {
                        state.formFutureContracts = Array.isArray(fut.contracts) ? fut.contracts : [];
                        state.formFutureSym = meta.symbol;
                        populateExpirySelect(expSel, fut.expiries, fut.expiry, eng);
                        if (lotSizeEl && !state.editingId) lotSizeEl.value = String(eng.getDefaultLotSize(meta.symbol, 'FUTURE'));
                        state.formLiveQuote = { ltp: fut.ltp, change: fut.change, prevClose: fut.prevClose, expiry: fut.expiry };
                        setFormStatus(`Live ${meta.display} FUT (${eng.formatExpiryTag(fut.expiry) || fut.expiry}) • ₹${fmtNum(fut.ltp, 2)} • ${fut.expiries.length} expiries`, 'ok');
                    } else {
                        state.formFutureContracts = [];
                        state.formFutureSym = '';
                        setFormStatus(`Live MCX Futures quote unavailable for ${meta.display}.`, 'warn');
                    }
                } else {
                    state.formFutureContracts = [];
                    state.formFutureSym = '';
                    const chain = await fetchOptionChainCached(meta.ocSymbol, preferredExpiry || '', 1500);
                    if (seq !== state.loadSeq) return;
                    if (chain && !chain.noFno) {
                        const expiries = Array.isArray(chain.expiries) ? chain.expiries : [];
                        const targetExp = preferredExpiry && expiries.includes(preferredExpiry)
                            ? preferredExpiry
                            : (chain.expiry || expiries[0] || '');
                        populateExpirySelect(expSel, expiries, targetExp, eng);
                        const chainLot = resolveAutoLotSize(meta.symbol, 'FUTURE', chain.lotSize);
                        if (lotSizeEl && !state.editingId) lotSizeEl.value = String(chainLot);
                        let q = extractUnderlyingQuoteFromChain(chain);
                        if (!q || !(q.ltp > 0)) {
                            q = await fetchEquityQuote(meta);
                            if (seq !== state.loadSeq) return;
                        }
                        state.formLiveQuote = q;
                        if (q && q.ltp > 0) {
                            const expLabel = targetExp ? ` (${eng.formatExpiryTag(targetExp)})` : '';
                            setFormStatus(`Live ${meta.display} FUT${expLabel} • Spot ₹${fmtNum(q.ltp, 2)} • ${expiries.length} expiries`, 'ok');
                        } else {
                            setFormStatus(`Live price unavailable for ${meta.display} Futures.`, 'warn');
                        }
                    } else {
                        if (instSel) instSel.value = 'EQUITY';
                        toggleInstrumentFieldsVisibility();
                        if (lotSizeEl && !state.editingId) lotSizeEl.value = '1';
                        const eqQuote = await fetchEquityQuote(meta);
                        if (seq !== state.loadSeq) return;
                        state.formLiveQuote = eqQuote;
                        if (eqQuote && eqQuote.ltp > 0) {
                            setFormStatus(`${meta.display} has no F&O — switched to Cash Equity • ₹${fmtNum(eqQuote.ltp, 2)}`, 'ok');
                        } else {
                            setFormStatus(`${meta.display} switched to Cash Equity. Live price unavailable.`, 'warn');
                        }
                    }
                }
            } else {
                state.formChain = null;
                state.formFutureContracts = [];
                state.formFutureSym = '';
                if (lotSizeEl && !state.editingId) lotSizeEl.value = '1';
                const eqQuote = await fetchEquityQuote(meta);
                if (seq !== state.loadSeq) return;
                state.formLiveQuote = eqQuote;
                if (eqQuote && eqQuote.ltp > 0) {
                    setFormStatus(`Live ${meta.display} (Cash) • ₹${fmtNum(eqQuote.ltp, 2)}`, 'ok');
                } else {
                    setFormStatus(`Could not load live quote for ${meta.display}.`, 'warn');
                }
            }
        } catch (_) {
            if (seq === state.loadSeq) {
                setFormStatus(`Live fetch failed for ${meta.display}. Please retry.`, 'err');
            }
        } finally {
            if (seq === state.loadSeq) {
                state.loadingChain = false;
                updateFormLivePreview();
            }
        }
    }

    function resolveAutoLotSize(rawSymbol, instrumentType, chainLot) {
        const eng = getEngine();
        const inst = eng ? eng.normalizeInstrumentType(instrumentType) : String(instrumentType || 'OPTION').toUpperCase();
        if (inst === 'EQUITY') return 1;
        const apiLot = Number(chainLot);
        if (Number.isFinite(apiLot) && apiLot > 1) return Math.round(apiLot);
        const sym = eng ? eng.normalizeScriptInput(rawSymbol) : String(rawSymbol || '').trim().toUpperCase();
        const aiLots = window.RfAiChartsEngine && window.RfAiChartsEngine.SEGMENT_LOT_SIZES;
        const defLot = eng ? eng.getDefaultLotSize(sym, inst) : 0;
        if (aiLots && aiLots[sym] && !(eng && eng.resolveScriptMeta(sym) && defLot !== 250)) {
            return Math.round(Number(aiLots[sym]));
        }
        return defLot > 0 ? Math.round(defLot) : 1;
    }

    function resetFormAfterSubmit() {
        state.editingId = null;
        const submitBtn = document.getElementById('demo-submit-btn');
        const cancelBtn = document.getElementById('demo-cancel-edit-btn');
        if (submitBtn) submitBtn.innerHTML = '<i class="fa-solid fa-plus"></i> Add Demo Position';
        if (cancelBtn) cancelBtn.classList.add('hidden');
        const buyEl = document.getElementById('demo-buy-price');
        const sellEl = document.getElementById('demo-sell-price');
        const lotsEl = document.getElementById('demo-lots-input');
        if (buyEl) buyEl.value = '';
        if (sellEl) sellEl.value = '';
        if (lotsEl) lotsEl.value = '1';
        updateFormLivePreview();
    }

    function handleFormSubmit(ev) {
        ev.preventDefault();
        const eng = getEngine();
        if (!eng) return;
        const fv = getFormValues();
        if (!fv.symbol) {
            setFormStatus('કૃપા કરીને સ્ક્રીપ્ટ પસંદ કરો.', 'warn');
            return;
        }
        const hasBuy = fv.buyPrice !== '' && Number(fv.buyPrice) > 0;
        const hasSell = fv.sellPrice !== '' && Number(fv.sellPrice) > 0;
        if (!hasBuy && !hasSell) {
            setFormStatus('કૃપા કરીને Buy Price અથવા Sell Price દાખલ કરો.', 'warn');
            return;
        }
        if (fv.lots <= 0 || fv.lotSize <= 0) {
            setFormStatus('Lots અને Lot Size 1 કે તેથી વધુ હોવા જોઈએ.', 'warn');
            return;
        }
        if (fv.instrumentType === 'OPTION' && !(Number(fv.strike) > 0)) {
            setFormStatus('કૃપા કરીને Option Strike પસંદ કરો.', 'warn');
            return;
        }

        const normInst = eng.normalizeInstrumentType(fv.instrumentType);
        const record = {
            id: state.editingId || `demo_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            symbol: fv.symbol,
            instrumentType: normInst,
            optionType: normInst === 'OPTION' ? fv.optionType : '',
            strike: normInst === 'OPTION' ? Number(fv.strike) : '',
            expiry: (normInst === 'OPTION' || normInst === 'FUTURE') ? fv.expiry : '',
            product: fv.product,
            side: (hasBuy && !hasSell) ? 'BUY' : (!hasBuy && hasSell ? 'SELL' : fv.side),
            buyPrice: hasBuy ? Number(fv.buyPrice) : '',
            sellPrice: hasSell ? Number(fv.sellPrice) : '',
            lots: fv.lots,
            lotSize: fv.lotSize,
            updatedAt: Date.now()
        };

        if (state.editingId) {
            const idx = state.positions.findIndex(p => p.id === state.editingId);
            if (idx >= 0) state.positions[idx] = record;
            else state.positions.unshift(record);
        } else {
            state.positions.unshift(record);
        }

        if (state.formLiveQuote?.ltp > 0) {
            state.quotesByPosId.set(record.id, { ...state.formLiveQuote, updatedAt: Date.now() });
        }

        saveLocalPositions();
        renderPositionsList();
        resetFormAfterSubmit();
        const savedLabel = record.instrumentType === 'OPTION'
            ? `${record.strike} ${record.optionType} ${eng.formatExpiryTag(record.expiry)}`.trim()
            : (record.instrumentType === 'FUTURE' ? `FUT ${eng.formatExpiryTag(record.expiry)}`.trim() : 'CASH');
        setFormStatus(`Saved ${record.symbol} ${savedLabel} live!`, 'ok');
        refreshAllPositionQuotes(true);
    }

    function startEditPosition(id) {
        const pos = state.positions.find(p => p.id === id);
        if (!pos) return;
        state.editingId = pos.id;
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
        toggleInstrumentFieldsVisibility();
        if (optEl && pos.optionType) optEl.value = pos.optionType;
        if (prodEl && pos.product) prodEl.value = pos.product;
        if (sideEl && pos.side) sideEl.value = pos.side;
        if (buyEl) buyEl.value = pos.buyPrice !== '' ? String(pos.buyPrice) : '';
        if (sellEl) sellEl.value = pos.sellPrice !== '' ? String(pos.sellPrice) : '';
        if (lotsEl) lotsEl.value = String(pos.lots || 1);
        if (lotSizeEl) lotSizeEl.value = String(pos.lotSize || 1);
        if (submitBtn) submitBtn.innerHTML = '<i class="fa-solid fa-check"></i> Update Position';
        if (cancelBtn) cancelBtn.classList.remove('hidden');

        loadFormScriptDetails(pos.strike || '', pos.expiry || '');
        document.getElementById('demo-entry-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    function deletePosition(id) {
        state.positions = state.positions.filter(p => p.id !== id);
        state.quotesByPosId.delete(id);
        if (state.editingId === id) resetFormAfterSubmit();
        saveLocalPositions();
        renderPositionsList();
    }

    async function closePositionAtLiveLtp(id) {
        const pos = state.positions.find(p => p.id === id);
        if (!pos) return;
        const q = state.quotesByPosId.get(id) || await fetchLiveQuoteForPosition(pos, 1000);
        const exitPrice = q?.ltp > 0 ? q.ltp : 0;
        if (!(exitPrice > 0)) {
            window.showNotification?.('Live LTP unavailable right now — use Edit to enter Sell Price manually.', 'warning');
            return;
        }
        if (pos.buyPrice !== '' && Number(pos.buyPrice) > 0 && !(Number(pos.sellPrice) > 0)) {
            pos.sellPrice = exitPrice;
        } else if (pos.sellPrice !== '' && Number(pos.sellPrice) > 0 && !(Number(pos.buyPrice) > 0)) {
            pos.buyPrice = exitPrice;
        }
        pos.updatedAt = Date.now();
        saveLocalPositions();
        renderPositionsList();
    }

    // ---------------------------------------------------------------------
    // Live Polling Loop (active ONLY when Demo Trading tab is visible)
    // ---------------------------------------------------------------------
    function isDemoTabVisible() {
        const pane = document.getElementById('demo-trading-tab-content');
        return Boolean(pane && !pane.classList.contains('hidden'));
    }

    async function refreshAllPositionQuotes(forceFresh = false) {
        const eng = getEngine();
        if (!eng || state.polling) return;
        state.polling = true;
        try {
            const maxAge = forceFresh ? 400 : 1400;
            const openPositions = state.positions.filter(p => !(Number(p.buyPrice) > 0 && Number(p.sellPrice) > 0));
            const uniqueTasks = new Map();

            for (const pos of openPositions) {
                const inst = eng.normalizeInstrumentType(pos.instrumentType);
                const sym = eng.normalizeScriptInput(pos.symbol);
                const meta = eng.resolveScriptMeta(sym);
                let key;
                if (inst === 'OPTION') {
                    key = `OPT|${sym}|${pos.expiry || ''}`;
                } else if (inst === 'FUTURE' && meta?.liveMarketKey) {
                    key = 'FUT|MCX';
                } else if (inst === 'FUTURE') {
                    key = `FUT|EQ|${sym}`;
                } else {
                    key = `EQ|${sym}`;
                }
                if (!uniqueTasks.has(key)) uniqueTasks.set(key, []);
                uniqueTasks.get(key).push(pos);
            }

            await Promise.all(Array.from(uniqueTasks.entries()).map(async ([key, group]) => {
                if (key === 'FUT|MCX') {
                    const lm = await fetchLiveMarketCached(maxAge);
                    if (!lm) return;
                    for (const p of group) {
                        const q = eng.extractFutureQuoteFromLiveMarket(lm, p.symbol, p.expiry || '');
                        if (q && q.ltp > 0) {
                            state.quotesByPosId.set(p.id, { ltp: q.ltp, change: q.change, prevClose: q.prevClose, expiry: q.expiry, updatedAt: Date.now() });
                            const m = eng.computeDemoPositionMetrics(p, q);
                            if (!patchCardInPlace(p, m)) renderPositionsList();
                        }
                    }
                    return;
                }
                const sample = group[0];
                const meta = eng.resolveScriptMeta(sample.symbol);
                if (!meta) return;
                const inst = eng.normalizeInstrumentType(sample.instrumentType);
                if (inst === 'OPTION') {
                    const chain = await fetchOptionChainCached(meta.ocSymbol, sample.expiry || '', maxAge);
                    if (!chain || chain.noFno || !Array.isArray(chain.rows)) return;
                    for (const p of group) {
                        const q = eng.extractQuoteFromOptionChain(chain, p.strike, p.optionType);
                        if (q) {
                            state.quotesByPosId.set(p.id, { ...q, updatedAt: Date.now() });
                            const m = eng.computeDemoPositionMetrics(p, q);
                            if (!patchCardInPlace(p, m)) renderPositionsList();
                        }
                    }
                } else if (inst === 'FUTURE') {
                    const chain = await fetchOptionChainCached(meta.ocSymbol, sample.expiry || '', maxAge);
                    const q = extractUnderlyingQuoteFromChain(chain) || await fetchEquityQuote(meta);
                    if (q && q.ltp > 0) {
                        for (const p of group) {
                            state.quotesByPosId.set(p.id, { ...q, updatedAt: Date.now() });
                            const m = eng.computeDemoPositionMetrics(p, q);
                            if (!patchCardInPlace(p, m)) renderPositionsList();
                        }
                    }
                } else {
                    const q = await fetchEquityQuote(meta);
                    if (q) {
                        for (const p of group) {
                            state.quotesByPosId.set(p.id, { ...q, updatedAt: Date.now() });
                            const m = eng.computeDemoPositionMetrics(p, q);
                            if (!patchCardInPlace(p, m)) renderPositionsList();
                        }
                    }
                }
            }));

            const fv = getFormValues();
            if (isDemoTabVisible() && fv.symbol && !state.loadingChain) {
                const meta = eng.resolveScriptMeta(fv.symbol);
                const inst = eng.normalizeInstrumentType(fv.instrumentType);
                if (meta && inst === 'OPTION' && state.formChainSym === meta.symbol) {
                    const chain = await fetchOptionChainCached(meta.ocSymbol, fv.expiry || '', maxAge);
                    if (chain && !chain.noFno && Array.isArray(chain.rows) && chain.rows.length > 0) {
                        state.formChain = chain;
                        const q = eng.extractQuoteFromOptionChain(chain, fv.strike, fv.optionType);
                        if (q) {
                            state.formLiveQuote = q;
                            updateFormLivePreview();
                        }
                    }
                } else if (meta && inst === 'FUTURE' && meta.liveMarketKey) {
                    const lm = await fetchLiveMarketCached(maxAge);
                    const fut = eng.extractFutureQuoteFromLiveMarket(lm, meta.symbol, fv.expiry || '');
                    if (fut && fut.ltp > 0) {
                        state.formFutureContracts = Array.isArray(fut.contracts) ? fut.contracts : [];
                        state.formFutureSym = meta.symbol;
                        state.formLiveQuote = { ltp: fut.ltp, change: fut.change, prevClose: fut.prevClose, expiry: fut.expiry };
                        updateFormLivePreview();
                    }
                } else if (meta && inst === 'FUTURE') {
                    const chain = await fetchOptionChainCached(meta.ocSymbol, fv.expiry || '', maxAge);
                    const q = extractUnderlyingQuoteFromChain(chain) || await fetchEquityQuote(meta);
                    if (q && q.ltp > 0) {
                        state.formLiveQuote = q;
                        updateFormLivePreview();
                    }
                } else if (meta && inst === 'EQUITY') {
                    const q = await fetchEquityQuote(meta);
                    if (q) {
                        state.formLiveQuote = q;
                        updateFormLivePreview();
                    }
                }
            }

            const metricsList = state.positions.map(p => eng.computeDemoPositionMetrics(p, state.quotesByPosId.get(p.id) || null));
            updateSummaryBar(metricsList);

            const syncEl = document.getElementById('demo-last-sync');
            if (syncEl) {
                syncEl.textContent = `Live · ${new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true })}`;
            }
        } catch (_) {
        } finally {
            state.polling = false;
        }
    }

    function ensurePollTimer() {
        if (state.pollTimer) return;
        state.pollTimer = setInterval(() => {
            if (!isDemoTabVisible()) return;
            refreshAllPositionQuotes(false);
        }, LIVE_POLL_MS);
    }

    function hideDemoTab() {
        const demoPane = document.getElementById('demo-trading-tab-content');
        if (demoPane) demoPane.classList.add('hidden');
        document.getElementById('tab-demo-trading')?.classList.remove('active');
    }

    // ---------------------------------------------------------------------
    // Tab Switching & DOM Event Wiring
    // ---------------------------------------------------------------------
    function openDemoTradingTab() {
        document.body.classList.remove('rf-leader-focus-mode', 'samco-fullscreen-mode', 'wa-fullscreen-mode');
        document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
        document.getElementById('tab-demo-trading')?.classList.add('active');

        document.querySelectorAll('#main-app div[id$="-tab-content"], #main-app section[id$="-tab-content"]').forEach(el => {
            el.classList.add('hidden');
        });
        const demoPane = document.getElementById('demo-trading-tab-content');
        if (demoPane) demoPane.classList.remove('hidden');

        const wsTitle = document.getElementById('workspace-title');
        if (wsTitle) wsTitle.textContent = 'Demo Trading — Live Positions';
        document.body.classList.remove('sidebar-open', 'sidebar-mobile-open');

        const dl = document.getElementById('demo-symbol-datalist');
        if (!dl || dl.options.length < 1000) populateSymbolDatalist();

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

        // Ensure switching to any other sidebar tab hides Demo Trading cleanly
        if (!document.body.dataset.demoNavGuard) {
            document.body.dataset.demoNavGuard = '1';
            document.addEventListener('click', ev => {
                const otherBtn = ev.target.closest?.('.nav-btn');
                if (otherBtn && otherBtn.id !== 'tab-demo-trading') {
                    hideDemoTab();
                }
            });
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
                if (instEl && pill.dataset.demoInst) {
                    instEl.value = pill.dataset.demoInst;
                } else if (instEl && instEl.value === 'EQUITY') {
                    instEl.value = 'OPTION';
                }
                const lotsEl = document.getElementById('demo-lots-input');
                if (lotsEl) lotsEl.value = '1';
                state.editingId = null;
                toggleInstrumentFieldsVisibility();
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
                const lotsEl = document.getElementById('demo-lots-input');
                if (lotsEl) lotsEl.value = '1';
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
                toggleInstrumentFieldsVisibility();
                loadFormScriptDetails();
            });
        }

        const expSel = document.getElementById('demo-expiry-select');
        if (expSel && !expSel.dataset.bound) {
            expSel.dataset.bound = '1';
            expSel.addEventListener('change', () => {
                const eng = getEngine();
                const fv = getFormValues();
                const inst = eng ? eng.normalizeInstrumentType(fv.instrumentType) : fv.instrumentType;
                if (inst === 'FUTURE' && state.formFutureContracts.length > 0 && state.formFutureSym === fv.symbol) {
                    updateFormContractQuote();
                    const chosen = state.formFutureContracts.find(c => c.expiry === expSel.value);
                    if (chosen) {
                        setFormStatus(`Live ${fv.symbol} FUT (${eng ? eng.formatExpiryTag(chosen.expiry) : chosen.expiry}) • ₹${fmtNum(chosen.ltp, 2)}`, 'ok');
                    }
                    return;
                }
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
        toggleInstrumentFieldsVisibility();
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

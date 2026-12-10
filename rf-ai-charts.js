// =========================================================================
// Rahul Finance — AI Charts Multi-Screen / Cascade Terminal & Option Chain
// Supports NIFTY 50, BANK NIFTY, SENSEX, SILVER, GOLD & All NSE Scripts
// with Expiry Selection, Full Call/Put Option Chain, 25-50 Pt AI Confluence
// Signals (Immutable Entry/Target/SL), Target Hit (Dark Green) / SL Hit
// (Dark Red) Color States, Zero-Candle Overlap, Leader Lines & Hover Zoom.
// =========================================================================
(function () {
    'use strict';

    const DEFAULT_SCRIPTS = [
        { oc: 'NIFTY', chart: '^NSEI', label: 'NIFTY 50' },
        { oc: 'BANKNIFTY', chart: '^NSEBANK', label: 'BANK NIFTY' },
        { oc: 'SENSEX', chart: '^BSESN', label: 'SENSEX' },
        { oc: 'GOLD', chart: 'GOLD_INR', label: 'GOLD (₹/10g)' },
        { oc: 'GOLDM', chart: 'GOLDM_INR', label: 'GOLD MINI (₹/10g)' },
        { oc: 'SILVER', chart: 'SILVER_INR', label: 'SILVER (₹/kg)' },
        { oc: 'SILVERM', chart: 'SILVERM_INR', label: 'SILVER MINI (₹/kg)' },
        { oc: 'RELIANCE', chart: 'RELIANCE.NS', label: 'RELIANCE' },
        { oc: 'HDFCBANK', chart: 'HDFCBANK.NS', label: 'HDFCBANK' },
        { oc: 'TCS', chart: 'TCS.NS', label: 'TCS' },
        { oc: 'ICICIBANK', chart: 'ICICIBANK.NS', label: 'ICICIBANK' },
        { oc: 'SBIN', chart: 'SBIN.NS', label: 'SBIN' },
        { oc: 'INFY', chart: 'INFY.NS', label: 'INFY' }
    ];

    const VALID_TFS = ['1m', '3m', '5m', '10m', '15m', '1h', '1d'];
    const INDICATORS_STORAGE_KEY = 'rf_ai_charts_indicators_v1';
    const PANE_INDICATORS_STORAGE_KEY = 'rf_ai_charts_pane_inds_v1';
    const CANDLE_CFG_STORAGE_KEY = 'rf_candle_ind_cfg_v2';
    const OPTIONAL_IND_KEYS = ['emaCross', 'supertrend', 'vwap', 'bb', 'pivot', 'volume'];

    const INDICATOR_META = [
        { key: 'emaCross', labelKey: 'aic_ind_ema', shortLabel: 'EMA(20,60)', colors: ['#22c55e', '#ef4444'] },
        { key: 'supertrend', labelKey: 'aic_ind_st', shortLabel: 'ST(7,2)', colors: ['#10b981', '#f43f5e'] },
        { key: 'vwap', labelKey: 'aic_ind_vwap', shortLabel: 'VWAP', colors: ['#facc15'] },
        { key: 'bb', labelKey: 'aic_ind_bb', shortLabel: 'BB(20,2)', colors: ['#38bdf8', '#f59e0b'] },
        { key: 'pivot', labelKey: 'aic_ind_pivot', shortLabel: 'Pivot', colors: ['#eab308'] },
        { key: 'volume', labelKey: 'aic_ind_vol', shortLabel: 'Vol', colors: ['#22c55e', '#ef4444'] }
    ];

    function loadOptionalIndicators() {
        const defaults = {
            emaCross: false,
            supertrend: false,
            vwap: false,
            bb: false,
            pivot: false,
            volume: false
        };
        try {
            const raw = localStorage.getItem(INDICATORS_STORAGE_KEY);
            if (!raw) return defaults;
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') {
                OPTIONAL_IND_KEYS.forEach(k => {
                    if (typeof parsed[k] === 'boolean') defaults[k] = parsed[k];
                });
            }
        } catch (_) {}
        return defaults;
    }

    function saveOptionalIndicators(indMap) {
        try {
            const payload = {};
            OPTIONAL_IND_KEYS.forEach(k => {
                payload[k] = Boolean(indMap && indMap[k]);
            });
            localStorage.setItem(INDICATORS_STORAGE_KEY, JSON.stringify(payload));
        } catch (_) {}
    }

    function loadPaneCustomIndicatorsMap() {
        try {
            const raw = localStorage.getItem(PANE_INDICATORS_STORAGE_KEY);
            if (!raw) return {};
            const parsed = JSON.parse(raw);
            return (parsed && typeof parsed === 'object') ? parsed : {};
        } catch (_) {
            return {};
        }
    }

    function savePaneCustomIndicatorsMap() {
        try {
            const out = {};
            state.panes.forEach((p, idx) => {
                if (p && p.customIndicators && typeof p.customIndicators === 'object') {
                    const clean = {};
                    OPTIONAL_IND_KEYS.forEach(k => {
                        clean[k] = Boolean(p.customIndicators[k]);
                    });
                    out[String(p.slotIndex ?? idx)] = clean;
                }
            });
            localStorage.setItem(PANE_INDICATORS_STORAGE_KEY, JSON.stringify(out));
        } catch (_) {}
    }

    function readSavedCandleIndicators() {
        const fallbackAll = { emaCross: true, supertrend: true, vwap: true, bb: true, pivot: true, volume: true };
        try {
            const Engine = window.RfAiChartsEngine;
            if (Engine?.extractSavedCandleIndicatorSelection) {
                const liveState = window.candleTabState?.indicators;
                const liveCfg = window.candleTabState?.indicatorConfig;
                if (window.candleTabState?.initialized && liveState && typeof liveState === 'object') {
                    return Engine.extractSavedCandleIndicatorSelection(liveState);
                }
                const raw = localStorage.getItem(CANDLE_CFG_STORAGE_KEY);
                if (raw) {
                    const parsed = JSON.parse(raw);
                    if (parsed && typeof parsed === 'object') {
                        return Engine.extractSavedCandleIndicatorSelection(parsed);
                    }
                }
                if (liveState && typeof liveState === 'object') {
                    return Engine.extractSavedCandleIndicatorSelection(liveState);
                }
                if (liveCfg && typeof liveCfg === 'object') {
                    return Engine.extractSavedCandleIndicatorSelection(liveCfg);
                }
            }
        } catch (_) {}
        return fallbackAll;
    }

    const state = {
        initialized: false,
        active: false,
        layout: 'single', // 'single' | 'split' | 'grid' | 'cascade'
        showOptionChain: true,
        minProfitPts: 50,
        maxProfitPts: 100,
        indicators: loadOptionalIndicators(),
        catalog: [],
        catalogLoaded: false,
        ocSymbol: 'NIFTY',
        ocExpiry: '',
        ocRange: '12',
        ocLastData: null,
        ocCacheBySymbol: new Map(), // ocSym -> latest Option Chain API payload
        ocInFlightBySymbol: new Map(), // ocSym -> Promise
        ocFetchInFlight: false,
        ocSeq: 0,
        ocPollTimer: null,
        chartTickTimer: null,
        chartHistoryTimer: null,
        tickPollInFlight: false,
        latestStreamMap: null,
        gridFullscreen: false,
        panes: [], // Array of PaneState
        activePaneId: null,
        maximizedPaneId: null,
        nextPaneSeq: 1,
        topZIndex: 20,
        pinnedOptionByPane: new Map() // paneId -> { symbol, expiry, strike, optType, ltp, iv, oi }
    };

    function escapeHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function tr(key, params) {
        if (window.RfI18n && typeof window.RfI18n.t === 'function') {
            return window.RfI18n.t(key, params);
        }
        return key;
    }

    function ocToChartSymbol(ocSym) {
        const clean = String(ocSym || 'NIFTY').trim().toUpperCase();
        if (clean === 'NIFTY' || clean === 'NIFTY50' || clean === '^NSEI') return '^NSEI';
        if (clean === 'BANKNIFTY' || clean === '^NSEBANK') return '^NSEBANK';
        if (clean === 'SENSEX' || clean === '^BSESN') return '^BSESN';
        if (clean === 'GOLD' || clean === 'GOLD_INR') return 'GOLD_INR';
        if (clean === 'GOLDM' || clean === 'GOLDM_INR' || clean === 'GOLDMINI' || clean === 'GOLD MINI') return 'GOLDM_INR';
        if (clean === 'SILVER' || clean === 'SILVER_INR') return 'SILVER_INR';
        if (clean === 'SILVERM' || clean === 'SILVERM_INR' || clean === 'SILVERMINI' || clean === 'SILVER MINI') return 'SILVERM_INR';
        if (clean === 'FINNIFTY') return 'NIFTY_FIN_SERVICE.NS';
        if (clean === 'MIDCPNIFTY') return 'NIFTY_MID_SELECT.NS';
        if (clean === 'NASDAQ' || clean === '^IXIC') return '^IXIC';
        if (clean === 'HANGSENG' || clean === '^HSI') return '^HSI';
        if (clean.endsWith('.NS') || clean.endsWith('.BO') || clean.startsWith('^') || clean.includes('=')) {
            return clean;
        }
        return `${clean}.NS`;
    }

    function chartToOcSymbol(chartSym) {
        const clean = String(chartSym || '^NSEI').trim().toUpperCase();
        if (clean === '^NSEI' || clean === 'NIFTY50') return 'NIFTY';
        if (clean === '^NSEBANK') return 'BANKNIFTY';
        if (clean === '^BSESN') return 'SENSEX';
        if (clean === 'GOLD_INR' || clean === 'GC=F') return 'GOLD';
        if (clean === 'GOLDM_INR' || clean === 'GOLDM') return 'GOLDM';
        if (clean === 'SILVER_INR' || clean === 'SI=F') return 'SILVER';
        if (clean === 'SILVERM_INR' || clean === 'SILVERM') return 'SILVERM';
        if (clean === '^IXIC') return 'NASDAQ';
        if (clean === '^HSI') return 'HANGSENG';
        return clean.replace(/\.(NS|BO)$/i, '');
    }

    function getMcxExpiryKeyForChartSym(chartSym) {
        const s = String(chartSym || '').toUpperCase();
        if (s === 'GOLD_INR') return 'gold';
        if (s === 'GOLDM_INR') return 'goldMini';
        if (s === 'SILVER_INR') return 'silver';
        if (s === 'SILVERM_INR') return 'silverMini';
        return '';
    }

    function getScriptDisplayLabel(ocSym) {
        const clean = String(ocSym || 'NIFTY').toUpperCase();
        const found = DEFAULT_SCRIPTS.find(s => s.oc === clean);
        if (found) return found.label;
        const cat = state.catalog.find(c => String(c.symbol).toUpperCase() === clean);
        return cat ? `${clean}` : clean;
    }

    function isLightTheme() {
        return document.documentElement.getAttribute('data-theme') === 'light';
    }

    function getDecimalsForChart(chartSym) {
        if (window.RfAiChartsEngine?.getPrecisionForSymbol) {
            return window.RfAiChartsEngine.getPrecisionForSymbol(chartSym);
        }
        const s = String(chartSym || '').toUpperCase();
        if (s === 'GOLD_INR' || s === 'GOLDM_INR' || s === 'SILVER_INR' || s === 'SILVERM_INR') return 0;
        return 2;
    }

    function fmtNum(val, decimals = 2) {
        const n = Number(val);
        if (!Number.isFinite(n)) return '--';
        return n.toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
    }

    function fmtCompactOi(val) {
        const n = Number(val);
        if (!Number.isFinite(n) || n === 0) return '-';
        if (Math.abs(n) >= 1e5) return `${(n / 1e5).toFixed(2)}L`;
        if (Math.abs(n) >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
        return String(Math.round(n));
    }

    function fmtTimeShort(unixSec) {
        const sec = Number(unixSec);
        if (!Number.isFinite(sec) || sec <= 0) return '--';
        const d = new Date(sec * 1000);
        return d.toLocaleTimeString('en-US', {
            hour: '2-digit',
            minute: '2-digit',
            hour12: true,
            timeZone: 'Asia/Kolkata'
        }).toUpperCase();
    }

    function fmtHoverDateTime(unixSec, interval) {
        const sec = Number(unixSec);
        if (!Number.isFinite(sec) || sec <= 0) return '--';
        const d = new Date(sec * 1000);
        const datePart = d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'Asia/Kolkata' });
        if (interval === '1d') return datePart;
        const timePart = d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' });
        return `${datePart} ${timePart}`;
    }

    function formatSignalResultLabel(sig) {
        if (!sig) return tr('aic_res_active');
        if (sig.status === 'TARGET_HIT') {
            const lvl = Number(sig.targetHitLevel) || (sig.tgt2Hit ? 2 : 1);
            return lvl >= 2 ? tr('aic_res_tgt2_achieved') : tr('aic_res_tgt1_achieved');
        }
        if (sig.status === 'SL_HIT') return tr('aic_res_sl_triggered');
        return tr('aic_res_active');
    }

    function syncToolbarProfitBandInputs(chartSymbol) {
        const Engine = window.RfAiChartsEngine;
        if (!Engine || typeof Engine.getEffectiveProfitBand !== 'function') return;
        const band = Engine.getEffectiveProfitBand(chartSymbol, state.minProfitPts, state.maxProfitPts);
        const minInp = document.getElementById('aic-min-pts');
        const maxInp = document.getElementById('aic-max-pts');
        if (minInp && Number.isFinite(band?.minProfitPts)) minInp.value = String(band.minProfitPts);
        if (maxInp && Number.isFinite(band?.maxProfitPts)) maxInp.value = String(band.maxProfitPts);
    }

    // =========================================================================
    // Catalog Loading & Universal Script Search (NIFTY, BANKNIFTY, SENSEX,
    // GOLD, SILVER + All NSE Stocks)
    // =========================================================================
    async function loadScriptsCatalog(query = '') {
        try {
            const url = query
                ? `/api/option-chain?action=scripts&q=${encodeURIComponent(query)}`
                : '/api/option-chain?action=scripts';
            const res = await fetch(url);
            if (!res.ok) return;
            const data = await res.json();
            const indices = Array.isArray(data.indices) ? data.indices : [];
            const commodities = Array.isArray(data.commodities) ? data.commodities : [];
            const stocks = Array.isArray(data.stocks) ? data.stocks : [];
            state.catalog = [...indices, ...commodities, ...stocks];

            const datalist = document.getElementById('aic-scripts-datalist');
            if (datalist) {
                datalist.innerHTML = state.catalog.map(item =>
                    `<option value="${escapeHtml(item.symbol)}">${escapeHtml(item.name || item.symbol)}</option>`
                ).join('');
            }

            const sel = document.getElementById('aic-oc-symbol-select');
            if (sel && !state.catalogLoaded) {
                state.catalogLoaded = true;
                const cur = state.ocSymbol || 'NIFTY';
                let html = '';
                if (indices.length) {
                    html += '<optgroup label="Indices (સૂચકાંક)">' +
                        indices.map(i => `<option value="${escapeHtml(i.symbol)}">${escapeHtml(i.symbol)} — ${escapeHtml(i.name || i.symbol)}</option>`).join('') +
                        '</optgroup>';
                }
                if (commodities.length) {
                    html += '<optgroup label="Commodities (સોનું / ચાંદી)">' +
                        commodities.map(c => `<option value="${escapeHtml(c.symbol)}">${escapeHtml(c.symbol)} — ${escapeHtml(c.name || c.symbol)}</option>`).join('') +
                        '</optgroup>';
                }
                if (stocks.length) {
                    html += '<optgroup label="All NSE Scripts (તમામ NSE સ્ક્રીપ્ટ)">' +
                        stocks.map(s => `<option value="${escapeHtml(s.symbol)}">${escapeHtml(s.symbol)} — ${escapeHtml(s.name || s.symbol)}</option>`).join('') +
                        '</optgroup>';
                }
                if (html) {
                    sel.innerHTML = html;
                    ensureSelectOption(sel, cur);
                }
                // Refresh per-pane dropdowns too
                state.panes.forEach(p => syncPaneSymbolSelect(p));
            }
        } catch (err) {
            console.warn('[AI Charts] Catalog fetch error:', err?.message || err);
        }
    }

    function ensureSelectOption(selectEl, sym) {
        if (!selectEl || !sym) return;
        const clean = String(sym).trim().toUpperCase();
        const exists = Array.from(selectEl.options).some(o => o.value.toUpperCase() === clean);
        if (!exists) {
            const opt = document.createElement('option');
            opt.value = clean;
            opt.textContent = clean;
            selectEl.insertBefore(opt, selectEl.firstChild);
        }
        selectEl.value = clean;
    }

    function buildPaneSelectOptionsHtml(selectedOcSym) {
        const clean = String(selectedOcSym || 'NIFTY').toUpperCase();
        const seen = new Set();
        const opts = [];
        const add = (val, label) => {
            const k = String(val).toUpperCase();
            if (seen.has(k)) return;
            seen.add(k);
            opts.push(`<option value="${escapeHtml(k)}"${k === clean ? ' selected' : ''}>${escapeHtml(label)}</option>`);
        };
        DEFAULT_SCRIPTS.forEach(s => add(s.oc, `${s.label} (${s.oc})`));
        state.catalog.forEach(item => add(item.symbol, `${item.symbol}`));
        if (!seen.has(clean)) add(clean, clean);
        return opts.join('');
    }

    function syncPaneSymbolSelect(pane) {
        if (!pane || !pane.el) return;
        const sel = pane.el.querySelector('.aic-pane-sym-select');
        if (!sel) return;
        sel.innerHTML = buildPaneSelectOptionsHtml(pane.ocSymbol);
        ensureSelectOption(sel, pane.ocSymbol);
    }

    function getPaneOptionChainData(pane) {
        if (!pane) return null;
        const sym = String(pane.ocSymbol || '').trim().toUpperCase();
        if (!sym) return null;
        const cached = state.ocCacheBySymbol.get(sym);
        if (cached && Array.isArray(cached.rows) && cached.rows.length > 0) return cached;
        if (state.ocLastData && String(state.ocLastData.symbol || '').toUpperCase() === sym) {
            return state.ocLastData;
        }
        return null;
    }

    function refreshPanesAfterOptionChainUpdate(sym, data) {
        if (!sym || !data) return;
        const cleanSym = String(sym).trim().toUpperCase();
        const nextExp = String(data.expiry || data.activeExpiry || '');
        state.panes.forEach(p => {
            if (!p || p.ocSymbol !== cleanSym) return;
            const expiryChanged = Boolean(p.ocSyncedExpiry && nextExp && p.ocSyncedExpiry !== nextExp);
            const firstSync = !p.ocSyncedExpiry;
            if (expiryChanged) {
                p.lockedOptEntryBySigId?.clear();
                p.customOptionStrike = null;
            }
            p.ocSyncedExpiry = nextExp || 'live';
            if (firstSync || expiryChanged) {
                p.ocReadyVersion = (p.ocReadyVersion || 0) + 1;
                p.lastSignalSig = '';
                if (p.lastAnalysis) {
                    const dec = getDecimalsForChart(p.chartSymbol);
                    updatePaneHeaderAndStrip(p, p.lastAnalysis, dec);
                    syncPaneSignalWindowsDom(p, p.lastAnalysis.signals, dec);
                }
            }
            // Always tick the side-by-side Call/Put price series axis live on every Option Chain update
            schedulePaneOptionAxisRender(p);
        });
    }

    async function ensurePaneOptionChain(pane, forceRefresh = false) {
        if (!pane) return null;
        const sym = String(pane.ocSymbol || '').trim().toUpperCase();
        if (!sym) return null;
        const existing = state.ocCacheBySymbol.get(sym);
        if (!forceRefresh && existing && Array.isArray(existing.rows) && existing.rows.length > 0) {
            if (!pane.ocSyncedExpiry) {
                refreshPanesAfterOptionChainUpdate(sym, existing);
            }
            return existing;
        }
        if (state.ocInFlightBySymbol.has(sym)) {
            return state.ocInFlightBySymbol.get(sym);
        }
        const promise = (async () => {
            try {
                const exp = (sym === state.ocSymbol && state.ocExpiry) ? state.ocExpiry : '';
                const url = `/api/option-chain?symbol=${encodeURIComponent(sym)}&expiry=${encodeURIComponent(exp)}&full=1`;
                const res = await fetch(url, { cache: 'no-store' });
                if (!res.ok) return null;
                const data = await res.json();
                if (data && Array.isArray(data.rows) && data.rows.length > 0) {
                    state.ocCacheBySymbol.set(sym, data);
                    refreshPanesAfterOptionChainUpdate(sym, data);
                    return data;
                }
            } catch (_) {
                return null;
            } finally {
                state.ocInFlightBySymbol.delete(sym);
            }
            return null;
        })();
        state.ocInFlightBySymbol.set(sym, promise);
        return promise;
    }

    function getSignalOptionPlan(pane, sig) {
        const Engine = window.RfAiChartsEngine;
        if (!Engine || typeof Engine.buildOptionSuggestionPlan !== 'function' || !sig) {
            return null;
        }
        const ocData = getPaneOptionChainData(pane);
        const lockedEntry = pane?.lockedOptEntryBySigId?.get(sig.id);
        const sigCandle = pane?.candleByTime?.get(sig.signalTime);
        const candleClose = sigCandle ? Number(sigCandle.close) : null;
        const plan = Engine.buildOptionSuggestionPlan(
            sig,
            ocData,
            pane?.chartSymbol || sig.symbol || '^NSEI',
            pane?.ocSymbol || '',
            lockedEntry,
            candleClose
        );
        if (plan && plan.isLiveOc && pane?.lockedOptEntryBySigId && !pane.lockedOptEntryBySigId.has(sig.id)) {
            pane.lockedOptEntryBySigId.set(sig.id, plan.optEntry);
        }
        return plan;
    }

    // =========================================================================
    // Live Call / Put Option Chain Panel with Expiry Date Selection
    // =========================================================================
    async function fetchAiOptionChain(forceSym, forceExpiry) {
        const isExplicit = forceSym !== undefined || forceExpiry !== undefined;
        if (state.ocFetchInFlight && !isExplicit) return;
        const sym = String(forceSym ?? state.ocSymbol ?? 'NIFTY').trim().toUpperCase();
        const exp = forceExpiry !== undefined ? String(forceExpiry || '') : String(state.ocExpiry || '');

        const mySeq = ++state.ocSeq;
        state.ocFetchInFlight = true;
        const statusEl = document.getElementById('aic-oc-status');
        if (isExplicit && statusEl) {
            statusEl.textContent = tr('aic_oc_loading', { sym });
        }

        try {
            const url = `/api/option-chain?symbol=${encodeURIComponent(sym)}&expiry=${encodeURIComponent(exp)}&full=1`;
            const res = await fetch(url, { cache: 'no-store' });
            const data = await res.json();
            if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
            if (mySeq !== state.ocSeq) return;
            state.ocLastData = data;
            if (data && Array.isArray(data.rows) && data.rows.length > 0) {
                state.ocCacheBySymbol.set(sym, data);
                refreshPanesAfterOptionChainUpdate(sym, data);
            }
            renderAiOptionChain(data);
        } catch (err) {
            if (mySeq !== state.ocSeq) return;
            if (statusEl) {
                statusEl.textContent = `${sym} Option Chain unavailable (${err?.message || 'retrying'})`;
            }
        } finally {
            if (mySeq === state.ocSeq) state.ocFetchInFlight = false;
        }
    }

    function renderAiOptionChain(data) {
        if (!data) return;
        const expirySel = document.getElementById('aic-expiry-select');
        const rawExpiries = Array.isArray(data.expiries)
            ? data.expiries
            : (Array.isArray(data.expiryDates) ? data.expiryDates : []);
        const activeExpiry = data.expiry || data.activeExpiry || rawExpiries[0] || '';
        const expiries = rawExpiries.length > 0
            ? rawExpiries
            : (activeExpiry ? [activeExpiry] : []);

        if (expirySel && expiries.length > 0) {
            const sig = `${data.symbol}|${expiries.join(',')}`;
            if (expirySel.dataset.sig !== sig) {
                expirySel.dataset.sig = sig;
                expirySel.innerHTML = expiries.map(d =>
                    `<option value="${escapeHtml(d)}"${d === activeExpiry ? ' selected' : ''}>${escapeHtml(d)}</option>`
                ).join('');
            }
            if (activeExpiry) {
                expirySel.value = activeExpiry;
                state.ocExpiry = activeExpiry;
            }
        }

        const spotEl = document.getElementById('aic-oc-spot');
        const atmEl = document.getElementById('aic-oc-atm');
        const pcrEl = document.getElementById('aic-oc-pcr');
        const statusEl = document.getElementById('aic-oc-status');
        const currencyPrefix = data.currency === 'USD' ? '$' : '₹';
        const mcxInr = data.mcxInr && Number.isFinite(Number(data.mcxInr.price)) && Number(data.mcxInr.price) > 0
            ? data.mcxInr
            : null;

        const isUsdEtfFallback = data.currency === 'USD' && Boolean(mcxInr);

        if (spotEl) {
            if (isUsdEtfFallback) {
                spotEl.textContent = `₹${fmtNum(mcxInr.price, 0)}`;
                spotEl.title = `MCX ${mcxInr.contractSymbol || data.symbol} Exp ${mcxInr.expiry || '--'} (/${mcxInr.unit || '10g'}) · ETF Ref ${currencyPrefix}${fmtNum(data.spotPrice, 2)}`;
            } else if (mcxInr) {
                spotEl.textContent = `₹${fmtNum(data.spotPrice, 0)}`;
                spotEl.title = `MCX ${mcxInr.contractSymbol || data.symbol} Exp ${activeExpiry || mcxInr.expiry || '--'} (/${mcxInr.unit || 'kg'})`;
            } else {
                spotEl.textContent = `${currencyPrefix}${fmtNum(data.spotPrice, 2)}`;
                spotEl.title = '';
            }
        }
        if (atmEl) atmEl.textContent = fmtNum(data.atmStrike, 0);

        let pcrVal = Number(data.pcr ?? data.summary?.pcr);
        if (!Number.isFinite(pcrVal) || pcrVal <= 0) {
            const ceOiAll = Number(data.summary?.totalCeOiAll || 0);
            const peOiAll = Number(data.summary?.totalPeOiAll || 0);
            if (ceOiAll > 0 && peOiAll > 0) {
                pcrVal = peOiAll / ceOiAll;
            }
        }
        if (pcrEl) {
            pcrEl.textContent = Number.isFinite(pcrVal) && pcrVal > 0 ? pcrVal.toFixed(2) : '--';
            pcrEl.className = 'aic-oc-metric-val ' + (pcrVal >= 1.1 ? 'is-bull' : (pcrVal > 0 && pcrVal <= 0.8 ? 'is-bear' : ''));
        }
        if (statusEl) {
            if (isUsdEtfFallback) {
                statusEl.textContent = `${data.symbol} MCX Exp ${mcxInr.expiry || '--'} · ETF ${currencyPrefix}${fmtNum(data.spotPrice, 2)} (Opt Exp ${activeExpiry || '--'})`;
            } else {
                statusEl.textContent = `${data.symbol} · Exp ${activeExpiry || '--'} · ${data.source || 'Live'}`;
            }
        }

        const rows = Array.isArray(data.rows) ? data.rows : [];
        const tbody = document.getElementById('aic-oc-tbody');
        if (!tbody) return;

        if (rows.length === 0) {
            tbody.innerHTML = `<tr><td colspan="9" class="aic-oc-empty">${escapeHtml(tr('aic_oc_empty'))}</td></tr>`;
            return;
        }

        // Slice rows around ATM based on selected strike window
        let displayRows = rows;
        const rangeMode = state.ocRange || '12';
        if (rangeMode !== 'all') {
            const half = Math.max(6, Number(rangeMode) || 12);
            const atmIdx = rows.findIndex(r => r.isAtm);
            const center = atmIdx >= 0 ? atmIdx : Math.floor(rows.length / 2);
            displayRows = rows.slice(Math.max(0, center - half), Math.min(rows.length, center + half + 1));
        }

        const symUpper = String(data.symbol || state.ocSymbol || 'NIFTY').toUpperCase();
        const html = displayRows.map(r => {
            const isAtm = Boolean(r.isAtm);
            const ceItm = r.callMoneyness === 'ITM';
            const peItm = r.putMoneyness === 'ITM';
            return `<tr class="${isAtm ? 'aic-atm-row' : ''}">` +
                `<td class="aic-num ${ceItm ? 'aic-itm-ce' : ''}">${fmtCompactOi(r.ceOi)}</td>` +
                `<td class="aic-num ${ceItm ? 'aic-itm-ce' : ''}">${fmtCompactOi(r.ceVolume)}</td>` +
                `<td class="aic-num ${ceItm ? 'aic-itm-ce' : ''}">${r.ceIv > 0 ? r.ceIv.toFixed(1) + '%' : '-'}</td>` +
                `<td class="aic-num aic-ltp-cell is-ce ${ceItm ? 'aic-itm-ce' : ''}" data-aic-opt="CE" data-sym="${escapeHtml(symUpper)}" data-strike="${r.strike}" data-ltp="${r.ceLtp}" data-iv="${r.ceIv || 0}" data-oi="${r.ceOi || 0}" title="Click to pin ${symUpper} ${r.strike} CE on AI Chart">` +
                    `<button type="button" class="aic-ltp-btn is-ce">${fmtNum(r.ceLtp, 2)}</button>` +
                `</td>` +
                `<td class="aic-strike-cell ${isAtm ? 'is-atm' : ''}">${fmtNum(r.strike, 0)}${isAtm ? '<span class="aic-atm-tag">ATM</span>' : ''}</td>` +
                `<td class="aic-num aic-ltp-cell is-pe ${peItm ? 'aic-itm-pe' : ''}" data-aic-opt="PE" data-sym="${escapeHtml(symUpper)}" data-strike="${r.strike}" data-ltp="${r.peLtp}" data-iv="${r.peIv || 0}" data-oi="${r.peOi || 0}" title="Click to pin ${symUpper} ${r.strike} PE on AI Chart">` +
                    `<button type="button" class="aic-ltp-btn is-pe">${fmtNum(r.peLtp, 2)}</button>` +
                `</td>` +
                `<td class="aic-num ${peItm ? 'aic-itm-pe' : ''}">${r.peIv > 0 ? r.peIv.toFixed(1) + '%' : '-'}</td>` +
                `<td class="aic-num ${peItm ? 'aic-itm-pe' : ''}">${fmtCompactOi(r.peVolume)}</td>` +
                `<td class="aic-num ${peItm ? 'aic-itm-pe' : ''}">${fmtCompactOi(r.peOi)}</td>` +
                `</tr>`;
        }).join('');

        tbody.innerHTML = html;

        // Also update pinned strike LTP on any open pane if matching
        state.panes.forEach(pane => {
            const pinned = state.pinnedOptionByPane.get(pane.id);
            if (!pinned || pinned.symbol !== symUpper) return;
            const matchRow = rows.find(r => Number(r.strike) === Number(pinned.strike));
            if (matchRow) {
                pinned.ltp = pinned.optType === 'CE' ? matchRow.ceLtp : matchRow.peLtp;
                pinned.iv = pinned.optType === 'CE' ? matchRow.ceIv : matchRow.peIv;
                pinned.oi = pinned.optType === 'CE' ? matchRow.ceOi : matchRow.peOi;
                updatePanePinnedStrikeBadge(pane);
            }
        });
    }

    function selectOptionChainScript(rawSym, syncActivePane = false) {
        const clean = String(rawSym || '').trim().toUpperCase().replace(/[^A-Z0-9&.-]/g, '');
        if (!clean) return;
        state.ocSymbol = clean;
        state.ocExpiry = '';
        const sel = document.getElementById('aic-oc-symbol-select');
        if (sel) ensureSelectOption(sel, clean);
        const expSel = document.getElementById('aic-expiry-select');
        if (expSel) expSel.dataset.sig = '';

        document.querySelectorAll('.aic-quick-chip').forEach(btn => {
            btn.classList.toggle('active', String(btn.dataset.aicSym || '').toUpperCase() === clean);
        });

        fetchAiOptionChain(clean, '');

        if (syncActivePane) {
            const activePane = getActivePane();
            if (activePane && activePane.ocSymbol !== clean) {
                changePaneSymbol(activePane, clean);
            }
        }
    }

    // =========================================================================
    // Multi-Screen / Cascade Chart Pane Management
    // =========================================================================
    function getActivePane() {
        if (state.activePaneId) {
            const found = state.panes.find(p => p.id === state.activePaneId);
            if (found) return found;
        }
        return state.panes[0] || null;
    }

    function focusPane(pane) {
        if (!pane) return;
        state.activePaneId = pane.id;
        state.topZIndex += 1;
        state.panes.forEach(p => {
            if (!p.el) return;
            p.el.classList.toggle('is-focused', p.id === pane.id);
        });
        if (state.layout === 'cascade' && pane.el) {
            pane.el.style.zIndex = String(state.topZIndex);
        }
        syncToolbarProfitBandInputs(pane.chartSymbol);
    }

    function getEffectivePaneIndicators(pane) {
        const Engine = window.RfAiChartsEngine;
        if (Engine && typeof Engine.resolvePaneIndicators === 'function') {
            return Engine.resolvePaneIndicators(state.indicators, pane?.customIndicators || null);
        }
        const src = (pane?.customIndicators && typeof pane.customIndicators === 'object')
            ? pane.customIndicators
            : state.indicators;
        const out = {};
        OPTIONAL_IND_KEYS.forEach(k => { out[k] = Boolean(src && src[k]); });
        return out;
    }

    function buildPaneIndPopoverRowsHtml(flags) {
        return INDICATOR_META.map(item => {
            const checked = Boolean(flags && flags[item.key]);
            const swatchCls = item.colors.length > 1 ? 'aic-ind-swatch is-dual' : 'aic-ind-swatch';
            const dots = item.colors.map(c => `<i style="background:${c}"></i>`).join('');
            return `<label class="aic-pane-ind-item${checked ? ' is-active' : ''}">` +
                `<input type="checkbox" class="aic-pane-ind-cb" data-pane-ind="${item.key}"${checked ? ' checked' : ''}>` +
                `<span class="${swatchCls}">${dots}</span>` +
                `<span class="aic-pane-ind-name">${escapeHtml(tr(item.labelKey))}</span>` +
                `</label>`;
        }).join('');
    }

    function syncPaneIndicatorControlsUi(pane) {
        if (!pane || !pane.el) return;
        const flags = getEffectivePaneIndicators(pane);
        const activeList = INDICATOR_META.filter(m => flags[m.key]);
        const count = activeList.length;

        const btn = pane.el.querySelector('.aic-btn-ind');
        if (btn) {
            btn.classList.toggle('active', count > 0);
            const lbl = btn.querySelector('.aic-btn-ind-lbl');
            if (lbl) lbl.textContent = tr('aic_ind_btn');
            const badge = btn.querySelector('.aic-ind-count');
            if (badge) {
                badge.textContent = String(count);
                badge.classList.toggle('hidden', count === 0);
            }
        }

        const stripEl = pane.el.querySelector('.aic-ind-chip.is-ai-formula');
        if (stripEl) {
            stripEl.textContent = count > 0
                ? activeList.map(m => m.shortLabel).join(' · ')
                : tr('aic_ind_none_active');
            stripEl.classList.toggle('has-active', count > 0);
        }

        const pop = pane.el.querySelector('.aic-pane-ind-popover');
        if (pop) {
            const titleEl = pop.querySelector('.aic-pane-ind-title');
            if (titleEl) titleEl.textContent = tr('aic_ind_pane_title');
            const modeTag = pop.querySelector('.aic-pane-ind-mode');
            if (modeTag) {
                const isCustom = Boolean(pane.customIndicators);
                modeTag.textContent = tr(isCustom ? 'aic_ind_custom_tag' : 'aic_ind_global_tag');
                modeTag.classList.toggle('is-custom', isCustom);
            }
            pop.querySelectorAll('.aic-pane-ind-cb[data-pane-ind]').forEach(cb => {
                const key = cb.dataset.paneInd;
                const on = Boolean(flags[key]);
                cb.checked = on;
                const row = cb.closest('.aic-pane-ind-item');
                if (row) row.classList.toggle('is-active', on);
                const nameEl = row?.querySelector('.aic-pane-ind-name');
                const meta = INDICATOR_META.find(m => m.key === key);
                if (nameEl && meta) nameEl.textContent = tr(meta.labelKey);
            });
            const myBtn = pop.querySelector('.aic-pane-ind-mypicks');
            if (myBtn) myBtn.textContent = tr('aic_ind_my_picks');
            const allBtn = pop.querySelector('.aic-pane-ind-all');
            if (allBtn) {
                const allOn = count === OPTIONAL_IND_KEYS.length;
                allBtn.textContent = tr(allOn ? 'aic_ind_all_off' : 'aic_ind_all_on');
                allBtn.classList.toggle('is-clear', allOn);
            }
            const applyBtn = pop.querySelector('.aic-pane-ind-apply-all');
            if (applyBtn) applyBtn.textContent = tr('aic_ind_apply_all');
        }
    }

    function createPane(ocSymbol = 'NIFTY', interval = '5m') {
        const slotIndex = state.panes.length;
        const id = `aic-pane-${state.nextPaneSeq++}`;
        const cleanOc = String(ocSymbol || 'NIFTY').toUpperCase();
        const chartSymbol = ocToChartSymbol(cleanOc);
        const savedPaneMap = loadPaneCustomIndicatorsMap();
        const savedSlot = savedPaneMap[String(slotIndex)];
        const initialCustom = (savedSlot && typeof savedSlot === 'object')
            ? (window.RfAiChartsEngine?.normalizeOptionalIndicators
                ? window.RfAiChartsEngine.normalizeOptionalIndicators(savedSlot, state.indicators)
                : { ...state.indicators, ...savedSlot })
            : null;

        const pane = {
            id,
            slotIndex,
            ocSymbol: cleanOc,
            chartSymbol,
            interval: VALID_TFS.includes(interval) ? interval : '5m',
            candles: [],
            candleByTime: new Map(),
            livePrice: null,
            prevClose: null,
            lastAnalysis: null,
            customIndicators: initialCustom,
            el: null,
            chartHost: null,
            chart: null,
            series: {},
            markersPlugin: null,
            pivotLines: [],
            overlayLayer: null,
            ohlcHud: null,
            leaderSvg: null,
            signalRecords: [],
            lastSignalSig: '',
            hoveredSigId: '',
            repositionRaf: 0,
            resizeObserver: null,
            loading: false,
            loadSeq: 0,
            didInitialFit: false,
            lastTickAt: 0,
            lastWsTickAt: 0,
            cascadePos: null,
            lockedOptEntryBySigId: new Map(),
            ocReadyVersion: 0,
            ocSyncedExpiry: '',
            showOptionAxis: true,
            customOptionStrike: null,
            optAxisEl: null,
            optAxisPlotEl: null,
            optAxisTicksEl: null,
            optAxisLiveRowEl: null,
            optAxisLiveCeEl: null,
            optAxisLivePeEl: null,
            optAxisChRowEl: null,
            optAxisChCeEl: null,
            optAxisChPeEl: null,
            optAxisFootEl: null,
            optAxisStrikeSel: null,
            optAxisStrikeSig: '',
            optAxisRaf: 0,
            lastCrosshairY: null,
            lastCrosshairPrice: null
        };

        const stage = document.getElementById('aic-workspace-stage');
        if (!stage) return pane;

        const initFlags = getEffectivePaneIndicators(pane);

        const el = document.createElement('article');
        el.className = 'aic-chart-window';
        el.id = id;
        el.dataset.paneId = id;
        el.innerHTML = `
            <header class="aic-win-header">
                <div class="aic-win-header-left">
                    <span class="aic-win-drag-grip" title="Drag window in Cascade mode">⋮⋮</span>
                    <select class="aic-pane-sym-select" aria-label="Select Script">${buildPaneSelectOptionsHtml(cleanOc)}</select>
                    <select class="aic-pane-tf-select" aria-label="Select Timeframe">
                        ${VALID_TFS.map(tf => `<option value="${tf}"${tf === pane.interval ? ' selected' : ''}>${tf.toUpperCase()}</option>`).join('')}
                    </select>
                    <div class="aic-win-price-group">
                        <strong class="aic-win-ltp">--</strong>
                        <span class="aic-win-chg">--</span>
                        <span class="aic-win-live-pulse" title="Real-time Live Feed">● LIVE</span>
                    </div>
                </div>
                <div class="aic-win-header-right">
                    <span class="aic-win-pinned-opt hidden"></span>
                    <div class="aic-win-score-strip" title="AI Signals Outcome Summary">
                        <span class="aic-sc-hit">✓ 0</span>
                        <span class="aic-sc-sl">✕ 0</span>
                        <span class="aic-sc-act">● 0</span>
                    </div>
                    <button type="button" class="aic-win-btn aic-btn-ind" title="Select Indicators on this Chart Screen" aria-expanded="false">
                        <span class="aic-btn-ind-lbl">${escapeHtml(tr('aic_ind_btn'))}</span>
                        <em class="aic-ind-count hidden">0</em>
                    </button>
                    <button type="button" class="aic-win-btn aic-btn-opt-axis active" title="Toggle live Call (CE) & Put (PE) price series beside price axis">CE/PE</button>
                    <button type="button" class="aic-win-btn aic-btn-oc-sync" title="Load Option Chain for this script">OC</button>
                    <button type="button" class="aic-win-btn aic-btn-fit" title="Reset Zoom">⟲</button>
                    <button type="button" class="aic-win-btn aic-btn-max" title="Maximize / Restore">□</button>
                    <button type="button" class="aic-win-btn aic-btn-close" title="Close Chart">×</button>
                </div>
            </header>
            <div class="aic-win-ind-strip">
                <span class="aic-ind-chip is-ai-master">AI Expert (5M): --</span>
                <button type="button" class="aic-ind-chip is-ai-formula" title="Click to add or customize indicators on this chart">${escapeHtml(tr('aic_ind_none_active'))}</button>
                <span class="aic-ind-chip is-ai-winrate">Win: --</span>
                <span class="aic-ind-chip is-rule">${escapeHtml(tr('aic_rule_target', { min: state.minProfitPts, max: state.maxProfitPts }))}</span>
            </div>
            <div class="aic-win-chart-body">
                <div class="aic-pane-ind-popover hidden" role="dialog" aria-label="Chart Screen Indicators">
                    <div class="aic-pane-ind-head">
                        <div class="aic-pane-ind-head-l">
                            <strong class="aic-pane-ind-title">${escapeHtml(tr('aic_ind_pane_title'))}</strong>
                            <span class="aic-pane-ind-mode">${escapeHtml(tr(initialCustom ? 'aic_ind_custom_tag' : 'aic_ind_global_tag'))}</span>
                        </div>
                        <button type="button" class="aic-pane-ind-close" title="Close">×</button>
                    </div>
                    <div class="aic-pane-ind-list">${buildPaneIndPopoverRowsHtml(initFlags)}</div>
                    <div class="aic-pane-ind-foot">
                        <button type="button" class="aic-pane-ind-act aic-pane-ind-mypicks">${escapeHtml(tr('aic_ind_my_picks'))}</button>
                        <button type="button" class="aic-pane-ind-act aic-pane-ind-all">${escapeHtml(tr('aic_ind_all_on'))}</button>
                        <button type="button" class="aic-pane-ind-act is-primary aic-pane-ind-apply-all">${escapeHtml(tr('aic_ind_apply_all'))}</button>
                    </div>
                </div>
                <div class="aic-win-chart-host">
                    <div class="aic-win-loading">${escapeHtml(tr('aic_chart_loading', { sym: getScriptDisplayLabel(cleanOc), tf: pane.interval.toUpperCase() }))}</div>
                </div>
                <aside class="aic-opt-axis" data-testid="aic-opt-axis" aria-label="Call and Put Live Price Series">
                    <div class="aic-opt-axis-plot">
                        <div class="aic-opt-axis-cols">
                            <span class="aic-opt-col-h is-ce">CE</span>
                            <span class="aic-opt-col-h is-pe">PE</span>
                        </div>
                        <div class="aic-opt-axis-ticks"></div>
                        <div class="aic-opt-live-row hidden">
                            <span class="aic-opt-badge is-ce">--</span>
                            <span class="aic-opt-badge is-pe">--</span>
                        </div>
                        <div class="aic-opt-ch-row hidden">
                            <span class="aic-opt-ch-badge is-ce">--</span>
                            <span class="aic-opt-ch-badge is-pe">--</span>
                        </div>
                    </div>
                    <div class="aic-opt-axis-foot">
                        <select class="aic-opt-strike-select" aria-label="Option Strike for CE/PE Price Series" title="Select Strike (Auto ATM)">
                            <option value="">ATM</option>
                        </select>
                    </div>
                </aside>
            </div>
            <footer class="aic-win-ledger">
                <span class="aic-ledger-empty">${escapeHtml(tr('aic_ledger_scanning', { min: state.minProfitPts, max: state.maxProfitPts }))}</span>
            </footer>
        `;

        pane.el = el;
        pane.chartHost = el.querySelector('.aic-win-chart-host');
        pane.optAxisEl = el.querySelector('.aic-opt-axis');
        pane.optAxisPlotEl = el.querySelector('.aic-opt-axis-plot');
        pane.optAxisTicksEl = el.querySelector('.aic-opt-axis-ticks');
        pane.optAxisLiveRowEl = el.querySelector('.aic-opt-live-row');
        pane.optAxisLiveCeEl = el.querySelector('.aic-opt-live-row .aic-opt-badge.is-ce');
        pane.optAxisLivePeEl = el.querySelector('.aic-opt-live-row .aic-opt-badge.is-pe');
        pane.optAxisChRowEl = el.querySelector('.aic-opt-ch-row');
        pane.optAxisChCeEl = el.querySelector('.aic-opt-ch-row .aic-opt-ch-badge.is-ce');
        pane.optAxisChPeEl = el.querySelector('.aic-opt-ch-row .aic-opt-ch-badge.is-pe');
        pane.optAxisFootEl = el.querySelector('.aic-opt-axis-foot');
        pane.optAxisStrikeSel = el.querySelector('.aic-opt-strike-select');
        stage.appendChild(el);
        state.panes.push(pane);

        wirePaneEvents(pane);
        syncPaneIndicatorControlsUi(pane);
        focusPane(pane);
        applyLayoutGeometry();
        loadPaneData(pane, true);
        ensurePaneOptionChain(pane);
        return pane;
    }

    function wirePaneEvents(pane) {
        const el = pane.el;
        if (!el) return;

        el.addEventListener('mousedown', () => focusPane(pane));

        const symSel = el.querySelector('.aic-pane-sym-select');
        if (symSel) {
            symSel.addEventListener('change', () => {
                changePaneSymbol(pane, symSel.value);
            });
        }

        const tfSel = el.querySelector('.aic-pane-tf-select');
        if (tfSel) {
            tfSel.addEventListener('change', () => {
                pane.interval = VALID_TFS.includes(tfSel.value) ? tfSel.value : '5m';
                pane.lastSignalSig = '';
                pane.didInitialFit = false;
                loadPaneData(pane, true);
            });
        }

        const closeAllOtherPopovers = (exceptPaneId = null) => {
            state.panes.forEach(other => {
                if (!other || !other.el || other.id === exceptPaneId) return;
                const p = other.el.querySelector('.aic-pane-ind-popover');
                const b = other.el.querySelector('.aic-btn-ind');
                if (p) p.classList.add('hidden');
                if (b) b.setAttribute('aria-expanded', 'false');
            });
        };

        const togglePaneIndPopover = (forceOpen) => {
            const pop = el.querySelector('.aic-pane-ind-popover');
            const indBtn = el.querySelector('.aic-btn-ind');
            if (!pop) return;
            const willOpen = typeof forceOpen === 'boolean' ? forceOpen : pop.classList.contains('hidden');
            if (willOpen) closeAllOtherPopovers(pane.id);
            pop.classList.toggle('hidden', !willOpen);
            if (indBtn) indBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
        };

        el.querySelector('.aic-btn-ind')?.addEventListener('click', (e) => {
            e.stopPropagation();
            focusPane(pane);
            togglePaneIndPopover();
        });

        el.querySelector('.aic-ind-chip.is-ai-formula')?.addEventListener('click', (e) => {
            e.stopPropagation();
            focusPane(pane);
            togglePaneIndPopover();
        });

        const pop = el.querySelector('.aic-pane-ind-popover');
        if (pop) {
            pop.addEventListener('click', (e) => e.stopPropagation());
            pop.addEventListener('dblclick', (e) => e.stopPropagation());
            pop.querySelector('.aic-pane-ind-close')?.addEventListener('click', () => {
                togglePaneIndPopover(false);
            });
            pop.querySelectorAll('.aic-pane-ind-cb[data-pane-ind]').forEach(cb => {
                cb.addEventListener('change', () => {
                    setPaneIndicator(pane, cb.dataset.paneInd, cb.checked);
                });
            });
            pop.querySelector('.aic-pane-ind-mypicks')?.addEventListener('click', () => {
                const picked = readSavedCandleIndicators();
                pane.customIndicators = { ...picked };
                savePaneCustomIndicatorsMap();
                syncPaneIndicatorControlsUi(pane);
                if (pane.chart && pane.candles.length > 0) {
                    syncPaneOptionalOverlays(pane, pane.lastAnalysis || null);
                    schedulePaneOverlayReposition(pane);
                }
            });
            pop.querySelector('.aic-pane-ind-all')?.addEventListener('click', () => {
                const cur = getEffectivePaneIndicators(pane);
                const allOn = OPTIONAL_IND_KEYS.every(k => Boolean(cur[k]));
                const nextMap = {};
                OPTIONAL_IND_KEYS.forEach(k => { nextMap[k] = !allOn; });
                pane.customIndicators = nextMap;
                savePaneCustomIndicatorsMap();
                syncPaneIndicatorControlsUi(pane);
                if (pane.chart && pane.candles.length > 0) {
                    syncPaneOptionalOverlays(pane, pane.lastAnalysis || null);
                    schedulePaneOverlayReposition(pane);
                }
            });
            pop.querySelector('.aic-pane-ind-apply-all')?.addEventListener('click', () => {
                const cur = getEffectivePaneIndicators(pane);
                OPTIONAL_IND_KEYS.forEach(k => { state.indicators[k] = Boolean(cur[k]); });
                state.panes.forEach(p => { p.customIndicators = null; });
                savePaneCustomIndicatorsMap();
                applyOptionalIndicatorsToAllPanes();
                togglePaneIndPopover(false);
            });
        }

        const optAxisBtn = el.querySelector('.aic-btn-opt-axis');
        if (optAxisBtn) {
            optAxisBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                pane.showOptionAxis = !pane.showOptionAxis;
                optAxisBtn.classList.toggle('active', pane.showOptionAxis);
                if (pane.optAxisEl) pane.optAxisEl.classList.toggle('hidden', !pane.showOptionAxis);
                setTimeout(() => {
                    resizeAllPaneCharts();
                    schedulePaneOptionAxisRender(pane);
                }, 20);
            });
        }

        if (pane.optAxisStrikeSel) {
            pane.optAxisStrikeSel.addEventListener('change', (e) => {
                e.stopPropagation();
                const val = Number(pane.optAxisStrikeSel.value);
                pane.customOptionStrike = (Number.isFinite(val) && val > 0) ? val : null;
                renderPaneOptionPriceAxis(pane);
            });
        }

        el.querySelector('.aic-btn-oc-sync')?.addEventListener('click', (e) => {
            e.stopPropagation();
            if (!state.showOptionChain) {
                state.showOptionChain = true;
                syncOptionChainDrawerState();
            }
            selectOptionChainScript(pane.ocSymbol, false);
        });

        el.querySelector('.aic-btn-fit')?.addEventListener('click', (e) => {
            e.stopPropagation();
            try { pane.chart?.timeScale()?.fitContent(); } catch (_) {}
            schedulePaneOverlayReposition(pane);
        });

        el.querySelector('.aic-btn-max')?.addEventListener('click', (e) => {
            e.stopPropagation();
            state.maximizedPaneId = (state.maximizedPaneId === pane.id) ? null : pane.id;
            applyLayoutGeometry();
            setTimeout(() => resizeAllPaneCharts(), 80);
            setTimeout(() => resizeAllPaneCharts(), 240);
        });

        el.querySelector('.aic-btn-close')?.addEventListener('click', (e) => {
            e.stopPropagation();
            if (state.panes.length <= 1) return;
            closePane(pane.id);
        });

        // Cascade Dragging via Header Bar
        const header = el.querySelector('.aic-win-header');
        if (header) {
            header.addEventListener('pointerdown', (ev) => {
                if (state.layout !== 'cascade' || state.maximizedPaneId) return;
                if (ev.target.closest('select, button, input')) return;
                ev.preventDefault();
                focusPane(pane);
                const stage = document.getElementById('aic-workspace-stage');
                if (!stage) return;
                const stageRect = stage.getBoundingClientRect();
                const startX = ev.clientX;
                const startY = ev.clientY;
                const initLeft = el.offsetLeft;
                const initTop = el.offsetTop;
                el.classList.add('is-dragging');

                const onMove = (mEv) => {
                    const dx = mEv.clientX - startX;
                    const dy = mEv.clientY - startY;
                    const maxLeft = Math.max(0, stageRect.width - 180);
                    const maxTop = Math.max(0, stageRect.height - 90);
                    const nextLeft = Math.max(0, Math.min(maxLeft, initLeft + dx));
                    const nextTop = Math.max(0, Math.min(maxTop, initTop + dy));
                    el.style.left = `${Math.round(nextLeft)}px`;
                    el.style.top = `${Math.round(nextTop)}px`;
                    pane.cascadePos = { left: Math.round(nextLeft), top: Math.round(nextTop) };
                };
                const onUp = () => {
                    el.classList.remove('is-dragging');
                    window.removeEventListener('pointermove', onMove);
                    window.removeEventListener('pointerup', onUp);
                };
                window.addEventListener('pointermove', onMove);
                window.addEventListener('pointerup', onUp);
            });
        }
    }

    function changePaneSymbol(pane, newOcSym) {
        if (!pane) return;
        const cleanOc = String(newOcSym || 'NIFTY').trim().toUpperCase();
        pane.ocSymbol = cleanOc;
        pane.chartSymbol = ocToChartSymbol(cleanOc);
        pane.lastSignalSig = '';
        pane.didInitialFit = false;
        pane.lastTickAt = 0;
        pane.lastWsTickAt = 0;
        pane.candles = [];
        pane.candleByTime = new Map();
        pane.lockedOptEntryBySigId?.clear();
        pane.ocSyncedExpiry = '';
        pane.ocReadyVersion = (pane.ocReadyVersion || 0) + 1;
        pane.customOptionStrike = null;
        pane.optAxisStrikeSig = '';
        pane.lastCrosshairY = null;
        pane.lastCrosshairPrice = null;
        if (pane.optAxisTicksEl) pane.optAxisTicksEl.innerHTML = '';
        if (pane.optAxisLiveRowEl) pane.optAxisLiveRowEl.classList.add('hidden');
        if (pane.optAxisChRowEl) pane.optAxisChRowEl.classList.add('hidden');
        state.pinnedOptionByPane.delete(pane.id);
        updatePanePinnedStrikeBadge(pane);
        syncPaneSymbolSelect(pane);
        if (pane.id === state.activePaneId) {
            syncToolbarProfitBandInputs(pane.chartSymbol);
        }
        destroyPaneChart(pane);
        loadPaneData(pane, true);
        ensurePaneOptionChain(pane);
    }

    function updatePanePinnedStrikeBadge(pane) {
        if (!pane?.el) return;
        const badge = pane.el.querySelector('.aic-win-pinned-opt');
        if (!badge) return;
        const p = state.pinnedOptionByPane.get(pane.id);
        if (!p) {
            badge.classList.add('hidden');
            badge.textContent = '';
            return;
        }
        badge.classList.remove('hidden');
        badge.className = `aic-win-pinned-opt ${p.optType === 'CE' ? 'is-ce' : 'is-pe'}`;
        badge.innerHTML = `${escapeHtml(p.symbol)} ${fmtNum(p.strike, 0)} ${p.optType} · ₹${fmtNum(p.ltp, 2)} <button type="button" class="aic-unpin-btn" title="Unpin">×</button>`;
        badge.querySelector('.aic-unpin-btn')?.addEventListener('click', (e) => {
            e.stopPropagation();
            state.pinnedOptionByPane.delete(pane.id);
            pane.customOptionStrike = null;
            updatePanePinnedStrikeBadge(pane);
            schedulePaneOptionAxisRender(pane);
        });
    }

    function destroyPaneChart(pane) {
        if (!pane) return;
        try { if (pane.repositionRaf) cancelAnimationFrame(pane.repositionRaf); } catch (_) {}
        pane.repositionRaf = 0;
        try { if (pane.optAxisRaf) cancelAnimationFrame(pane.optAxisRaf); } catch (_) {}
        pane.optAxisRaf = 0;
        try { if (pane.resizeRaf) cancelAnimationFrame(pane.resizeRaf); } catch (_) {}
        pane.resizeRaf = 0;
        try { pane.resizeObserver?.disconnect(); } catch (_) {}
        pane.resizeObserver = null;
        try { pane.chart?.remove(); } catch (_) {}
        pane.chart = null;
        pane.series = {};
        pane.markersPlugin = null;
        pane.pivotLines = [];
        pane.overlayLayer = null;
        pane.ohlcHud = null;
        pane.leaderSvg = null;
        pane.signalRecords = [];
        pane.lastSignalSig = '';
        pane.didInitialFit = false;
    }

    function closePane(paneId) {
        const idx = state.panes.findIndex(p => p.id === paneId);
        if (idx < 0) return;
        const pane = state.panes[idx];
        destroyPaneChart(pane);
        state.pinnedOptionByPane.delete(pane.id);
        try { pane.el?.remove(); } catch (_) {}
        state.panes.splice(idx, 1);
        if (state.maximizedPaneId === paneId) state.maximizedPaneId = null;
        if (state.activePaneId === paneId) {
            state.activePaneId = state.panes[0]?.id || null;
        }
        applyLayoutGeometry();
    }

    function arrangeCascadeWindows() {
        const stage = document.getElementById('aic-workspace-stage');
        if (!stage) return;
        const stageW = Math.max(820, stage.clientWidth || 1140);
        const stageH = Math.max(640, stage.clientHeight || 700);
        const count = state.panes.length;
        const stepX = Math.min(54, Math.max(36, Math.floor((stageW * 0.24) / Math.max(1, count - 1))));
        const stepY = Math.min(46, Math.max(36, Math.floor((stageH * 0.24) / Math.max(1, count - 1))));
        const winW = Math.max(560, Math.round(stageW - stepX * Math.max(1, count - 1) - 24));
        const winH = Math.max(430, Math.round(stageH - stepY * Math.max(1, count - 1) - 24));

        state.panes.forEach((p, i) => {
            const left = 12 + i * stepX;
            const top = 12 + i * stepY;
            p.cascadePos = { left, top, width: winW, height: winH };
            if (p.el) {
                p.el.style.left = `${left}px`;
                p.el.style.top = `${top}px`;
                p.el.style.width = `${winW}px`;
                p.el.style.height = `${winH}px`;
                p.el.style.zIndex = String(10 + i);
            }
        });
        state.topZIndex = 10 + count;
        if (state.panes.length > 0) {
            focusPane(state.panes[state.panes.length - 1]);
        }
        requestAnimationFrame(() => resizeAllPaneCharts());
        setTimeout(() => resizeAllPaneCharts(), 140);
    }

    function updateFullscreenUiLabels() {
        const btnKeyMap = {
            single: 'aic_single_fs_btn',
            split: 'aic_split_fs_btn',
            grid: 'aic_grid_fs_btn',
            cascade: 'aic_cascade_fs_btn'
        };
        const titleKeyMap = {
            single: 'aic_single_fs_title',
            split: 'aic_split_fs_title',
            grid: 'aic_grid_fs_title',
            cascade: 'aic_cascade_fs_title'
        };
        const mode = btnKeyMap[state.layout] ? state.layout : 'single';
        const fsBtn = document.getElementById('aic-grid-fs-btn');
        if (fsBtn) {
            const key = btnKeyMap[mode];
            fsBtn.setAttribute('data-i18n', key);
            fsBtn.textContent = tr(key);
            fsBtn.classList.remove('hidden');
            fsBtn.classList.toggle('active', state.gridFullscreen);
        }
        const fsTitle = document.querySelector('#aic-grid-fs-bar .aic-grid-fs-title');
        if (fsTitle) {
            const titleKey = titleKeyMap[mode];
            fsTitle.setAttribute('data-i18n', titleKey);
            fsTitle.textContent = tr(titleKey);
        }
    }

    function toggleGridFullscreen(forceState) {
        const next = typeof forceState === 'boolean' ? forceState : !state.gridFullscreen;
        state.gridFullscreen = next;
        state.maximizedPaneId = null;

        if (typeof document !== 'undefined') {
            document.body.classList.toggle('aic-grid-fullscreen', next);
            const fsBar = document.getElementById('aic-grid-fs-bar');
            if (fsBar) fsBar.classList.toggle('hidden', !next);
            updateFullscreenUiLabels();

            try {
                if (next && !document.fullscreenElement && document.documentElement.requestFullscreen) {
                    const p = document.documentElement.requestFullscreen();
                    if (p && typeof p.then === 'function') {
                        p.then(() => { state.nativeFullscreenEntered = true; }).catch(() => { state.nativeFullscreenEntered = false; });
                    }
                } else if (!next) {
                    state.nativeFullscreenEntered = false;
                    if (document.fullscreenElement && document.exitFullscreen) {
                        const p = document.exitFullscreen();
                        if (p && typeof p.catch === 'function') p.catch(() => {});
                    }
                }
            } catch (_) {
                state.nativeFullscreenEntered = false;
            }
        }

        applyLayoutGeometry();
        if (state.layout === 'cascade') {
            requestAnimationFrame(() => arrangeCascadeWindows());
            setTimeout(() => arrangeCascadeWindows(), 140);
            setTimeout(() => arrangeCascadeWindows(), 320);
        } else {
            requestAnimationFrame(() => resizeAllPaneCharts());
            setTimeout(() => resizeAllPaneCharts(), 120);
            setTimeout(() => resizeAllPaneCharts(), 320);
        }
    }

    function setLayout(mode) {
        const valid = ['single', 'split', 'grid', 'cascade'];
        if (!valid.includes(mode)) return;
        state.layout = mode;
        state.maximizedPaneId = null;

        // Give multi-screen & cascade full display width by collapsing Option Chain drawer (can be toggled back anytime)
        if (mode === 'grid' || mode === 'cascade') {
            state.showOptionChain = false;
            syncOptionChainDrawerState();
        } else if (mode === 'single') {
            state.showOptionChain = true;
            syncOptionChainDrawerState();
        }

        // Auto-populate additional popular scripts when entering Multi-Screen / Cascade
        const desiredMin = mode === 'single' ? 1 : (mode === 'split' ? 2 : 4);
        const presets = ['NIFTY', 'BANKNIFTY', 'SENSEX', 'SILVER', 'GOLD', 'RELIANCE'];
        while (state.panes.length < desiredMin) {
            const used = new Set(state.panes.map(p => p.ocSymbol));
            const nextSym = presets.find(s => !used.has(s)) || presets[state.panes.length % presets.length];
            createPane(nextSym, '5m');
        }

        document.querySelectorAll('.aic-layout-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.aicLayout === mode);
        });
        const arrangeBtn = document.getElementById('aic-arrange-cascade-btn');
        if (arrangeBtn) arrangeBtn.classList.toggle('hidden', mode !== 'cascade');
        updateFullscreenUiLabels();

        applyLayoutGeometry();
        if (mode === 'cascade') {
            requestAnimationFrame(() => arrangeCascadeWindows());
        }
    }

    function applyLayoutGeometry() {
        const stage = document.getElementById('aic-workspace-stage');
        if (!stage) return;
        stage.dataset.layout = state.maximizedPaneId ? 'single' : state.layout;

        // Determine the exact 2 visible panes when in Split (2) layout so extra panes from Grid/Cascade never crowd Split
        let splitVisibleIds = null;
        if (!state.maximizedPaneId && state.layout === 'split' && state.panes.length > 2) {
            const active = getActivePane() || state.panes[0];
            const companion = state.panes.find(p => p.id !== active.id) || state.panes[1];
            splitVisibleIds = new Set([active.id, companion?.id].filter(Boolean));
        }

        state.panes.forEach((p, idx) => {
            if (!p.el) return;
            const isMax = state.maximizedPaneId === p.id;
            const hideOther = Boolean(state.maximizedPaneId && !isMax);
            const hideInSingle = !state.maximizedPaneId && state.layout === 'single' && idx > 0 && p.id !== state.activePaneId;
            const hideInSplit = Boolean(splitVisibleIds && !splitVisibleIds.has(p.id));
            p.el.classList.toggle('hidden', hideOther || hideInSingle || hideInSplit);
            p.el.classList.toggle('is-maximized', isMax);

            const closeBtn = p.el.querySelector('.aic-btn-close');
            if (closeBtn) closeBtn.disabled = state.panes.length <= 1;

            if (state.layout !== 'cascade' || isMax) {
                p.el.style.left = '';
                p.el.style.top = '';
                p.el.style.width = '';
                p.el.style.height = '';
                p.el.style.zIndex = '';
            } else if (!p.cascadePos) {
                arrangeCascadeWindows();
            } else {
                p.el.style.left = `${p.cascadePos.left}px`;
                p.el.style.top = `${p.cascadePos.top}px`;
                if (p.cascadePos.width) p.el.style.width = `${p.cascadePos.width}px`;
                if (p.cascadePos.height) p.el.style.height = `${p.cascadePos.height}px`;
            }
        });

        // If single mode and activePaneId was hidden, ensure at least active pane is visible
        if (!state.maximizedPaneId && state.layout === 'single') {
            const active = getActivePane();
            state.panes.forEach(p => {
                if (p.el) p.el.classList.toggle('hidden', p.id !== active?.id);
            });
        }

        requestAnimationFrame(() => resizeAllPaneCharts());
        setTimeout(() => resizeAllPaneCharts(), 120);
        setTimeout(() => resizeAllPaneCharts(), 320);
    }

    function resizeAllPaneCharts() {
        state.panes.forEach(p => {
            if (!p.chart || !p.chartHost || p.el?.classList.contains('hidden')) return;
            const w = Math.floor(p.chartHost.clientWidth || 0);
            const h = Math.floor(p.chartHost.clientHeight || 0);
            if (w > 80 && h > 80) {
                try { p.chart.applyOptions({ width: w, height: h }); } catch (_) {}
                // Reposition after Lightweight Charts finishes its internal async canvas & price-scale layout
                requestAnimationFrame(() => {
                    schedulePaneOverlayReposition(p);
                });
            }
        });
    }

    function syncOptionChainDrawerState() {
        const body = document.getElementById('aic-main-grid');
        const btn = document.getElementById('aic-toggle-oc-btn');
        if (body) body.classList.toggle('is-oc-hidden', !state.showOptionChain);
        if (btn) btn.classList.toggle('active', state.showOptionChain);
        setTimeout(resizeAllPaneCharts, 40);
        setTimeout(resizeAllPaneCharts, 180);
    }

    // =========================================================================
    // Fetching Live Candles & Rendering AI Chart + Immutable Signal Windows
    // =========================================================================
    async function loadPaneData(pane, isFullLoad = false) {
        if (!pane || (!isFullLoad && pane.loading)) return;
        const mySeq = ++pane.loadSeq;
        pane.loading = true;
        const loadEl = pane.chartHost?.querySelector('.aic-win-loading');
        if (isFullLoad && loadEl) {
            loadEl.textContent = tr('aic_chart_loading', { sym: getScriptDisplayLabel(pane.ocSymbol), tf: pane.interval.toUpperCase() });
            loadEl.classList.remove('hidden');
        }

        try {
            const expKey = getMcxExpiryKeyForChartSym(pane.chartSymbol);
            const selExp = expKey ? String(window.__rfHeaderSelectedExpiries?.[expKey] || '').trim() : '';
            const todayIstIso = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
            const expQs = (/^\d{4}-\d{2}-\d{2}$/.test(selExp) && selExp >= todayIstIso) ? `&expiry=${encodeURIComponent(selExp)}` : '';
            const url = `/api/yahoo?symbol=${encodeURIComponent(pane.chartSymbol)}&interval=${encodeURIComponent(pane.interval)}${expQs}`;
            const res = await fetch(url, { cache: 'no-store' });
            const data = await res.json();
            if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
            if (mySeq !== pane.loadSeq) return;

            const rawCandles = Array.isArray(data.candles) ? data.candles : [];
            const baseSanitized = (window.RfTvCharts && typeof window.RfTvCharts.sanitizeCandlesForTv === 'function')
                ? window.RfTvCharts.sanitizeCandlesForTv(rawCandles)
                : rawCandles.filter(c => c && Number.isFinite(c.time) && c.close > 0);

            if (baseSanitized.length === 0) {
                if (loadEl) {
                    loadEl.textContent = tr('aic_chart_no_data', { sym: pane.ocSymbol });
                    loadEl.classList.remove('hidden');
                }
                return;
            }

            // Reconcile fetched historical bars with live-accumulated real-time candles so
            // 25s background sync NEVER erases real-time forming highs/lows or newly rolled bars!
            const sanitized = (window.RfAiChartsEngine?.reconcileHistoryWithLiveCandles)
                ? window.RfAiChartsEngine.reconcileHistoryWithLiveCandles(
                    baseSanitized,
                    (!isFullLoad && Array.isArray(pane.candles)) ? pane.candles : [],
                    pane.interval
                )
                : baseSanitized;

            const wasNearRightEdge = isPaneNearRealtimeEdge(pane);

            // Patch latest real-time live tick (from WS stream or data.livePrice) so Gold/Silver never lag behind MCX Live
            const streamItem = state.latestStreamMap?.[pane.chartSymbol];
            const streamPrice = Number(streamItem?.price);
            const apiLivePrice = Number(data.livePrice);
            const effectiveLive = (Number.isFinite(streamPrice) && streamPrice > 0)
                ? streamPrice
                : (Number.isFinite(apiLivePrice) && apiLivePrice > 0 ? apiLivePrice : sanitized[sanitized.length - 1].close);
            const streamPrev = Number(streamItem?.prevClose);
            const streamChg = Number(streamItem?.change);
            const apiPrev = Number(data.prevClose);
            const effectivePrev = (Number.isFinite(streamPrev) && streamPrev > 0)
                ? streamPrev
                : ((Number.isFinite(streamPrice) && streamPrice > 0 && Number.isFinite(streamChg))
                    ? (streamPrice - streamChg)
                    : (Number.isFinite(apiPrev) && apiPrev > 0 ? apiPrev : sanitized[0].open));

            if (window.RfAiChartsEngine?.mergeLiveTickIntoAiCandles && Number.isFinite(effectiveLive) && effectiveLive > 0) {
                const mState = streamItem?.marketState || data.marketState || null;
                const liveEpoch = String(mState || '').toUpperCase() === 'OPEN'
                    ? Math.floor(Date.now() / 1000)
                    : (Number(streamItem?.epoch || streamItem?.liveTime || data.liveTime) || Math.floor(Date.now() / 1000));
                window.RfAiChartsEngine.mergeLiveTickIntoAiCandles(sanitized, pane.interval, {
                    livePrice: effectiveLive,
                    liveTime: liveEpoch,
                    marketState: mState
                });
            }

            pane.candles = sanitized;
            pane.candleByTime = new Map();
            for (let i = 0; i < sanitized.length; i++) {
                pane.candleByTime.set(sanitized[i].time, sanitized[i]);
            }
            pane.livePrice = effectiveLive;
            pane.prevClose = effectivePrev;
            pane.expiry = streamItem?.expiry || data.expiry || pane.expiry || '';
            pane.lastTickAt = Date.now();

            if (loadEl) loadEl.classList.add('hidden');
            renderOrUpdatePaneChart(pane);
            if (!isFullLoad && wasNearRightEdge && pane.chart) {
                try { pane.chart.timeScale().scrollToRealTime(); } catch (_) {}
            }
        } catch (err) {
            if (mySeq !== pane.loadSeq) return;
            if (loadEl && !pane.chart) {
                loadEl.textContent = `Chart error: ${err?.message || 'retrying...'}`;
                loadEl.classList.remove('hidden');
            }
        } finally {
            if (mySeq === pane.loadSeq) pane.loading = false;
        }
    }

    function updatePanePriceReadout(pane) {
        if (!pane?.el) return;
        const decimals = getDecimalsForChart(pane.chartSymbol);
        const ltpEl = pane.el.querySelector('.aic-win-ltp');
        const chgEl = pane.el.querySelector('.aic-win-chg');
        const pulseEl = pane.el.querySelector('.aic-win-live-pulse');
        const lp = pane.livePrice;
        const pc = pane.prevClose;
        const curPrefix = (pane.chartSymbol === 'GC=F' || pane.chartSymbol === 'SI=F') ? '$' : '₹';

        if (ltpEl && Number.isFinite(lp) && lp > 0) {
            ltpEl.textContent = `${curPrefix}${fmtNum(lp, decimals)}`;
        }
        if (chgEl && Number.isFinite(lp) && Number.isFinite(pc) && pc > 0) {
            const diff = lp - pc;
            const pct = (diff / pc) * 100;
            chgEl.textContent = `${diff >= 0 ? '+' : ''}${fmtNum(diff, decimals)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)`;
            chgEl.className = `aic-win-chg ${diff >= 0 ? 'is-up' : 'is-down'}`;
        }
        if (pulseEl) {
            const nowStr = new Date().toLocaleTimeString('en-IN', { hour12: false, timeZone: 'Asia/Kolkata' });
            const isMcxMetal = Boolean(getMcxExpiryKeyForChartSym(pane.chartSymbol));
            const expPrefix = (isMcxMetal && pane.expiry) ? `Exp ${pane.expiry} · ` : '';
            pulseEl.textContent = `${expPrefix}● ${nowStr}`;
        }
    }

    function isPaneNearRealtimeEdge(pane) {
        if (!pane || !pane.chart) return true;
        try {
            const pos = pane.chart.timeScale().scrollPosition();
            return !Number.isFinite(pos) || pos >= -2.5;
        } catch (_) {
            return true;
        }
    }

    function applyLiveTickToPane(pane, tickData, isWsSource = false) {
        const Engine = window.RfAiChartsEngine;
        if (!pane || !Engine || !pane.chart || !pane.series?.candles || !Array.isArray(pane.candles) || pane.candles.length === 0) {
            return;
        }
        const livePrice = Number(tickData?.livePrice);
        if (!Number.isFinite(livePrice) || livePrice <= 0) return;

        const prevClose = Number(tickData?.prevClose);
        pane.livePrice = livePrice;
        if (Number.isFinite(prevClose) && prevClose > 0) {
            pane.prevClose = prevClose;
        }
        pane.lastTickAt = Date.now();
        if (isWsSource) pane.lastWsTickAt = pane.lastTickAt;

        const wasNearRightEdge = isPaneNearRealtimeEdge(pane);
        const merged = Engine.mergeLiveTickIntoAiCandles(pane.candles, pane.interval, tickData);
        updatePanePriceReadout(pane);

        if (!merged || !merged.bar) return;

        const bar = merged.bar;
        pane.candleByTime.set(bar.time, bar);

        const paneIndFlags = getEffectivePaneIndicators(pane);
        try {
            pane.series.candles.update({
                time: bar.time,
                open: bar.open,
                high: bar.high,
                low: bar.low,
                close: bar.close
            });
            if (paneIndFlags.volume && pane.series.volume) {
                pane.series.volume.update({
                    time: bar.time,
                    value: Math.max(0, Number(bar.volume) || 0),
                    color: bar.close >= bar.open ? 'rgba(34, 197, 94, 0.55)' : 'rgba(239, 68, 68, 0.55)'
                });
            }
        } catch (_) {
            // Fallback full redraw if upstream timestamp ever shifted out of order
            try {
                pane.series.candles.setData(pane.candles.map(c => ({ time: c.time, open: c.open, high: c.high, low: c.low, close: c.close })));
            } catch (_e2) {}
        }

        // Check if any ACTIVE signal just crossed Tgt 1 or SL 2, or if a Tgt 1 signal just crossed Tgt 2 live on this tick
        let liveOutcomeChanged = false;
        const activeSigs = pane.lastAnalysis?.signals;
        if (Array.isArray(activeSigs)) {
            for (let i = 0; i < activeSigs.length; i++) {
                const s = activeSigs[i];
                const isBuy = s.direction === 'BUY';
                if (s.status === 'ACTIVE') {
                    const t1 = Number(s.tgt1 ?? s.target);
                    const s2 = Number(s.sl2 ?? s.sl);
                    if ((isBuy && (livePrice >= t1 || livePrice <= s2)) || (!isBuy && (livePrice <= t1 || livePrice >= s2))) {
                        liveOutcomeChanged = true;
                        break;
                    }
                } else if (s.status === 'TARGET_HIT' && !s.tgt2Hit && Number(s.targetHitLevel) < 2) {
                    const t2 = Number(s.tgt2 ?? s.target);
                    if ((isBuy && livePrice >= t2) || (!isBuy && livePrice <= t2)) {
                        liveOutcomeChanged = true;
                        break;
                    }
                }
            }
        }

        if (merged.rolledNewBar || liveOutcomeChanged) {
            renderOrUpdatePaneChart(pane);
            if (merged.rolledNewBar && wasNearRightEdge) {
                try { pane.chart.timeScale().scrollToRealTime(); } catch (_) {}
            }
        } else {
            const hasPriceOverlay = paneIndFlags.emaCross || paneIndFlags.supertrend || paneIndFlags.vwap || paneIndFlags.bb || paneIndFlags.pivot;
            if (hasPriceOverlay && merged.changed) {
                const nowMs = Date.now();
                if (!pane.lastOverlayTickRefreshAt || (nowMs - pane.lastOverlayTickRefreshAt >= 2000)) {
                    pane.lastOverlayTickRefreshAt = nowMs;
                    syncPaneOptionalOverlays(pane, null);
                }
            }
            schedulePaneOverlayReposition(pane);
        }
    }

    function applyLiveMarketStream(d, streamMap) {
        if (!streamMap || typeof streamMap !== 'object') return;
        state.latestStreamMap = streamMap;
        if (!state.active) return;

        const nowSec = Math.floor(Date.now() / 1000);
        // Live-sync AI Option Chain spot readout every 500ms/1s with the exact stream price
        const ocSpotEl = document.getElementById('aic-oc-spot');
        if (ocSpotEl && state.ocSymbol) {
            const ocChartSym = ocToChartSymbol(state.ocSymbol);
            const ocItem = streamMap[ocChartSym];
            if (ocItem && Number.isFinite(Number(ocItem.price)) && Number(ocItem.price) > 0) {
                const isMcx = Boolean(getMcxExpiryKeyForChartSym(ocChartSym));
                const dec = isMcx ? 0 : 2;
                const pfx = (ocChartSym === 'GC=F' || ocChartSym === 'SI=F') ? '$' : '₹';
                ocSpotEl.textContent = `${pfx}${fmtNum(Number(ocItem.price), dec)}`;
            }
        }

        for (let i = 0; i < state.panes.length; i++) {
            const pane = state.panes[i];
            if (!pane || pane.loading || !pane.el || pane.el.classList.contains('hidden')) continue;
            const item = streamMap[pane.chartSymbol];
            if (!item || !Number.isFinite(Number(item.price)) || Number(item.price) <= 0) continue;

            if (item.expiry) pane.expiry = item.expiry;
            const price = Number(item.price);
            const chg = Number(item.change || 0);
            const prevClose = Number.isFinite(Number(item.prevClose)) && Number(item.prevClose) > 0
                ? Number(item.prevClose)
                : (price - chg);
            const itemEpoch = Number(item.epoch || item.liveTime);

            applyLiveTickToPane(pane, {
                livePrice: price,
                prevClose,
                liveTime: (Number.isFinite(itemEpoch) && itemEpoch > 1e8) ? Math.floor(itemEpoch) : nowSec,
                marketState: item.marketState || null
            }, true);
        }
    }

    async function pollVisiblePanesFastTicks1s() {
        if (!state.active || state.tickPollInFlight) return;
        const now = Date.now();
        const eligiblePanes = state.panes.filter(p =>
            p && !p.loading && p.chart && p.candles.length > 0 &&
            p.el && !p.el.classList.contains('hidden') &&
            (now - (p.lastWsTickAt || 0) >= 1200)
        );
        if (eligiblePanes.length === 0) return;

        state.tickPollInFlight = true;
        try {
            const uniqueSyms = Array.from(new Set(eligiblePanes.map(p => p.chartSymbol)));
            const results = new Map();
            await Promise.allSettled(uniqueSyms.map(async (sym) => {
                const expKey = getMcxExpiryKeyForChartSym(sym);
                const selExp = expKey ? String(window.__rfHeaderSelectedExpiries?.[expKey] || '').trim() : '';
                const todayIstIso = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
                const expQs = (/^\d{4}-\d{2}-\d{2}$/.test(selExp) && selExp >= todayIstIso) ? `&expiry=${encodeURIComponent(selExp)}` : '';
                const res = await fetch(`/api/yahoo?symbol=${encodeURIComponent(sym)}&tick=1${expQs}`, { cache: 'no-store' });
                if (res.ok) {
                    const tickJson = await res.json();
                    if (tickJson && Number.isFinite(Number(tickJson.livePrice)) && Number(tickJson.livePrice) > 0) {
                        results.set(sym, tickJson);
                    }
                }
            }));

            for (let i = 0; i < eligiblePanes.length; i++) {
                const pane = eligiblePanes[i];
                const tick = results.get(pane.chartSymbol);
                if (tick && !pane.loading) {
                    applyLiveTickToPane(pane, tick, false);
                }
            }
        } catch (_) {
        } finally {
            state.tickPollInFlight = false;
        }
    }

    function renderOrUpdatePaneChart(pane) {
        const LWC = window.LightweightCharts;
        const Engine = window.RfAiChartsEngine;
        if (!LWC || !Engine || !pane.chartHost || pane.candles.length === 0) return;

        const decimals = getDecimalsForChart(pane.chartSymbol);
        const minMove = decimals === 0 ? 1 : (decimals === 3 ? 0.001 : 0.01);
        const analysis = Engine.generateAiChartSignals(pane.candles, {
            symbol: pane.chartSymbol,
            interval: pane.interval,
            minProfitPts: state.minProfitPts,
            maxProfitPts: state.maxProfitPts,
            decimals,
            livePrice: pane.livePrice,
            excludeLastBar: true
        });
        pane.lastAnalysis = analysis;

        updatePaneHeaderAndStrip(pane, analysis, decimals);

        const candles = pane.candles;
        const light = isLightTheme();

        if (!pane.chart) {
            const w = Math.max(300, pane.chartHost.clientWidth || 640);
            const h = Math.max(260, pane.chartHost.clientHeight || 420);
            pane.chartHost.innerHTML = '';

            const chart = LWC.createChart(pane.chartHost, {
                width: w,
                height: h,
                layout: {
                    background: { type: LWC.ColorType.Solid, color: light ? '#ffffff' : '#090f1d' },
                    textColor: light ? '#64748b' : '#94a3b8',
                    fontFamily: "'JetBrains Mono', 'Plus Jakarta Sans', monospace",
                    fontSize: 11,
                    panes: {
                        separatorColor: light ? 'rgba(15,23,42,0.12)' : 'rgba(148,163,184,0.16)',
                        enableResize: true
                    }
                },
                grid: {
                    vertLines: { color: light ? 'rgba(15,23,42,0.06)' : 'rgba(148,163,184,0.07)' },
                    horzLines: { color: light ? 'rgba(15,23,42,0.06)' : 'rgba(148,163,184,0.07)' }
                },
                crosshair: {
                    mode: LWC.CrosshairMode.Normal,
                    vertLine: { color: '#38bdf8', width: 1, style: LWC.LineStyle.Dashed },
                    horzLine: { color: '#38bdf8', width: 1, style: LWC.LineStyle.Dashed }
                },
                rightPriceScale: {
                    borderColor: light ? 'rgba(15,23,42,0.12)' : 'rgba(148,163,184,0.18)',
                    scaleMargins: { top: 0.30, bottom: 0.30 }
                },
                timeScale: {
                    borderColor: light ? 'rgba(15,23,42,0.12)' : 'rgba(148,163,184,0.18)',
                    timeVisible: true,
                    secondsVisible: false,
                    rightOffset: 6,
                    barSpacing: 8,
                    minBarSpacing: 2.5,
                    tickMarkFormatter: (time, tickMarkType) => {
                        const sec = typeof time === 'number' ? time : Number(time);
                        if (!Number.isFinite(sec)) return '';
                        const d = new Date(sec * 1000);
                        // Show IST Indian Standard Time on X-axis (matching live header clock)
                        if (pane.interval === '1d' || tickMarkType <= 2) {
                            return d.toLocaleDateString('en-IN', {
                                timeZone: 'Asia/Kolkata',
                                day: '2-digit',
                                month: 'short'
                            });
                        }
                        return d.toLocaleTimeString('en-IN', {
                            timeZone: 'Asia/Kolkata',
                            hour: '2-digit',
                            minute: '2-digit',
                            hour12: false
                        });
                    }
                },
                localization: {
                    timeFormatter: (unixSec) => {
                        const d = new Date(Number(unixSec) * 1000);
                        if (pane.interval === '1d') {
                            return d.toLocaleDateString('en-IN', {
                                timeZone: 'Asia/Kolkata',
                                day: '2-digit',
                                month: 'short',
                                year: '2-digit'
                            });
                        }
                        const dt = d.toLocaleDateString('en-IN', {
                            timeZone: 'Asia/Kolkata',
                            day: '2-digit',
                            month: 'short'
                        });
                        const tm = d.toLocaleTimeString('en-IN', {
                            timeZone: 'Asia/Kolkata',
                            hour: '2-digit',
                            minute: '2-digit',
                            hour12: false
                        });
                        return `${dt} ${tm}`;
                    }
                }
            });

            const candleSeries = chart.addSeries(LWC.CandlestickSeries, {
                upColor: '#22c55e',
                downColor: '#ef4444',
                wickUpColor: '#16a34a',
                wickDownColor: '#dc2626',
                borderVisible: false,
                priceFormat: { type: 'price', precision: decimals, minMove }
            }, 0);

            const paneFlags = getEffectivePaneIndicators(pane);

            // Optional Indicator Overlays (toggled via Global, Full Screen, or Per-Pane Indicator Selector)
            const ema20Series = chart.addSeries(LWC.LineSeries, {
                color: '#22c55e',
                lineWidth: 2,
                priceLineVisible: false,
                lastValueVisible: false,
                crosshairMarkerVisible: false,
                visible: Boolean(paneFlags.emaCross)
            }, 0);
            const ema60Series = chart.addSeries(LWC.LineSeries, {
                color: '#ef4444',
                lineWidth: 2,
                priceLineVisible: false,
                lastValueVisible: false,
                crosshairMarkerVisible: false,
                visible: Boolean(paneFlags.emaCross)
            }, 0);
            const stUpSeries = chart.addSeries(LWC.LineSeries, {
                color: '#10b981',
                lineWidth: 2,
                priceLineVisible: false,
                lastValueVisible: false,
                crosshairMarkerVisible: false,
                visible: Boolean(paneFlags.supertrend)
            }, 0);
            const stDownSeries = chart.addSeries(LWC.LineSeries, {
                color: '#f43f5e',
                lineWidth: 2,
                priceLineVisible: false,
                lastValueVisible: false,
                crosshairMarkerVisible: false,
                visible: Boolean(paneFlags.supertrend)
            }, 0);
            const vwapSeries = chart.addSeries(LWC.LineSeries, {
                color: light ? '#d97706' : '#facc15',
                lineWidth: 2,
                lineStyle: LWC.LineStyle.Solid,
                priceLineVisible: false,
                lastValueVisible: false,
                crosshairMarkerVisible: false,
                visible: Boolean(paneFlags.vwap)
            }, 0);
            const bbUpperSeries = chart.addSeries(LWC.LineSeries, {
                color: light ? '#0284c7' : '#38bdf8',
                lineWidth: 1.5,
                priceLineVisible: false,
                lastValueVisible: false,
                crosshairMarkerVisible: false,
                visible: Boolean(paneFlags.bb)
            }, 0);
            const bbMiddleSeries = chart.addSeries(LWC.LineSeries, {
                color: '#f59e0b',
                lineWidth: 1.5,
                lineStyle: LWC.LineStyle.Dashed,
                priceLineVisible: false,
                lastValueVisible: false,
                crosshairMarkerVisible: false,
                visible: Boolean(paneFlags.bb)
            }, 0);
            const bbLowerSeries = chart.addSeries(LWC.LineSeries, {
                color: light ? '#0284c7' : '#38bdf8',
                lineWidth: 1.5,
                priceLineVisible: false,
                lastValueVisible: false,
                crosshairMarkerVisible: false,
                visible: Boolean(paneFlags.bb)
            }, 0);

            const overlayLayer = document.createElement('div');
            overlayLayer.className = 'rf-ai-win-layer';
            pane.chartHost.appendChild(overlayLayer);

            const ohlcHud = document.createElement('div');
            ohlcHud.className = 'aic-ohlc-hud';
            ohlcHud.setAttribute('aria-live', 'off');
            pane.chartHost.appendChild(ohlcHud);

            pane.chart = chart;
            pane.volPane = null;
            pane.series = {
                candles: candleSeries,
                ema20: ema20Series,
                ema60: ema60Series,
                stUp: stUpSeries,
                stDown: stDownSeries,
                vwap: vwapSeries,
                bbUpper: bbUpperSeries,
                bbMiddle: bbMiddleSeries,
                bbLower: bbLowerSeries,
                volume: null
            };
            pane.markersPlugin = null;
            pane.pivotLines = [];
            pane.overlayLayer = overlayLayer;
            pane.ohlcHud = ohlcHud;

            try {
                chart.timeScale().subscribeVisibleTimeRangeChange(() => schedulePaneOverlayReposition(pane));
                chart.timeScale().subscribeVisibleLogicalRangeChange(() => schedulePaneOverlayReposition(pane));
                chart.subscribeCrosshairMove((param) => {
                    updatePaneOhlcHud(pane, param);
                    updatePaneOptionAxisCrosshair(pane, param);
                });
            } catch (_) {}

            pane.chartHost.addEventListener('mouseleave', () => {
                if (pane.ohlcHud) pane.ohlcHud.classList.remove('is-visible');
                pane.lastCrosshairY = null;
                pane.lastCrosshairPrice = null;
                if (pane.optAxisChRowEl) pane.optAxisChRowEl.classList.add('hidden');
            });

            // Keep parallel CE/PE price axis locked pixel-for-pixel during vertical price-scale drag, wheel zoom, or reset
            const syncOptAxisOnInteract = () => schedulePaneOptionAxisRender(pane);
            pane.chartHost.addEventListener('wheel', syncOptAxisOnInteract, { passive: true });
            pane.chartHost.addEventListener('pointerup', syncOptAxisOnInteract);
            pane.chartHost.addEventListener('dblclick', syncOptAxisOnInteract);
            pane.chartHost.addEventListener('pointermove', (ev) => {
                if (ev.buttons > 0) schedulePaneOptionAxisRender(pane);
            }, { passive: true });

            const ro = new ResizeObserver(() => {
                if (!pane.chart || !pane.chartHost || pane.resizeRaf) return;
                pane.resizeRaf = requestAnimationFrame(() => {
                    pane.resizeRaf = 0;
                    if (!pane.chart || !pane.chartHost) return;
                    const cw = Math.floor(pane.chartHost.clientWidth || 0);
                    const ch = Math.floor(pane.chartHost.clientHeight || 0);
                    if (cw > 120 && ch > 120) {
                        try { pane.chart.applyOptions({ width: cw, height: ch }); } catch (_) {}
                        requestAnimationFrame(() => schedulePaneOverlayReposition(pane));
                    }
                });
            });
            ro.observe(pane.chartHost);
            pane.resizeObserver = ro;
        }

        // Apply candlestick data + optional indicator overlays
        pane.series.candles.setData(candles.map(c => ({ time: c.time, open: c.open, high: c.high, low: c.low, close: c.close })));
        syncPaneOptionalOverlays(pane, analysis);

        if (!pane.didInitialFit) {
            pane.didInitialFit = true;
            const maxBars = 85;
            if (candles.length > maxBars) {
                try {
                    // Use logical range with +6 rightOffset so real-time candles stay visible and never clip off-screen!
                    pane.chart.timeScale().setVisibleLogicalRange({
                        from: Math.max(0, candles.length - maxBars),
                        to: candles.length - 1 + 6
                    });
                } catch (_) {
                    pane.chart.timeScale().fitContent();
                }
            } else {
                pane.chart.timeScale().fitContent();
            }
        }

        syncPaneSignalWindowsDom(pane, analysis.signals, decimals);
    }

    function updatePaneOhlcHud(pane, param) {
        const hud = pane?.ohlcHud;
        if (!hud) return;
        if (!param || !param.time || !param.point || param.point.x < 0 || param.point.y < 0) {
            hud.classList.remove('is-visible');
            return;
        }
        const seriesBar = param.seriesData && pane.series?.candles ? param.seriesData.get(pane.series.candles) : null;
        const tSec = typeof param.time === 'number' ? param.time : Number(param.time);
        const bar = (seriesBar && Number.isFinite(Number(seriesBar.open)) && Number.isFinite(Number(seriesBar.close)))
            ? seriesBar
            : (Number.isFinite(tSec) && pane.candleByTime ? pane.candleByTime.get(tSec) : null);

        if (!bar || !Number.isFinite(Number(bar.open)) || !Number.isFinite(Number(bar.high)) || !Number.isFinite(Number(bar.low)) || !Number.isFinite(Number(bar.close))) {
            hud.classList.remove('is-visible');
            return;
        }

        const decimals = getDecimalsForChart(pane.chartSymbol);
        const o = Number(bar.open);
        const h = Number(bar.high);
        const l = Number(bar.low);
        const c = Number(bar.close);
        const diff = c - o;
        const pct = o > 0 ? (diff / o) * 100 : 0;
        const upCls = diff >= 0 ? 'is-up' : 'is-down';
        const sign = diff >= 0 ? '+' : '';
        const timeStr = fmtHoverDateTime(tSec, pane.interval);

        hud.innerHTML = `
            <span class="aic-ohlc-time">${escapeHtml(timeStr)}</span>
            <span class="aic-ohlc-item"><em>O</em><strong>${fmtNum(o, decimals)}</strong></span>
            <span class="aic-ohlc-item"><em>H</em><strong>${fmtNum(h, decimals)}</strong></span>
            <span class="aic-ohlc-item"><em>L</em><strong>${fmtNum(l, decimals)}</strong></span>
            <span class="aic-ohlc-item"><em>C</em><strong class="${upCls}">${fmtNum(c, decimals)}</strong></span>
            <span class="aic-ohlc-chg ${upCls}">${sign}${fmtNum(diff, decimals)} (${sign}${pct.toFixed(2)}%)</span>
        `;
        hud.classList.add('is-visible');
    }

    function syncPaneOptionalOverlays(pane, analysis = null) {
        const LWC = window.LightweightCharts;
        const Engine = window.RfAiChartsEngine;
        if (!LWC || !Engine || !pane || !pane.chart || !pane.series || !Array.isArray(pane.candles) || pane.candles.length === 0) {
            return;
        }

        const flags = getEffectivePaneIndicators(pane);
        const data = typeof Engine.buildOptionalIndicatorSeriesData === 'function'
            ? Engine.buildOptionalIndicatorSeriesData(pane.candles, analysis?.indicators || null, flags)
            : null;
        if (!data) return;

        const applyLine = (series, visible, points) => {
            if (!series) return;
            try {
                series.applyOptions({ visible: Boolean(visible) });
                series.setData(visible ? points : []);
            } catch (_) {}
        };

        applyLine(pane.series.ema20, flags.emaCross, data.ema20);
        applyLine(pane.series.ema60, flags.emaCross, data.ema60);
        applyLine(pane.series.stUp, flags.supertrend, data.stUp);
        applyLine(pane.series.stDown, flags.supertrend, data.stDown);
        applyLine(pane.series.vwap, flags.vwap, data.vwap);
        applyLine(pane.series.bbUpper, flags.bb, data.bbUpper);
        applyLine(pane.series.bbMiddle, flags.bb, data.bbMiddle);
        applyLine(pane.series.bbLower, flags.bb, data.bbLower);

        // Sync Pivot Table price lines (P / R1-R3 / S1-S3) on candle series
        if (Array.isArray(pane.pivotLines) && pane.pivotLines.length > 0 && pane.series.candles) {
            pane.pivotLines.forEach(pl => {
                try { pane.series.candles.removePriceLine(pl); } catch (_) {}
            });
            pane.pivotLines = [];
        }
        if (flags.pivot && Array.isArray(data.pivots) && data.pivots.length > 0 && pane.series.candles) {
            data.pivots.forEach(pDef => {
                try {
                    const pl = pane.series.candles.createPriceLine({
                        price: pDef.price,
                        color: pDef.color,
                        lineWidth: pDef.width || 1,
                        lineStyle: pDef.style === 'solid' ? LWC.LineStyle.Solid : LWC.LineStyle.Dashed,
                        axisLabelVisible: true,
                        title: pDef.title
                    });
                    pane.pivotLines.push(pl);
                } catch (_) {}
            });
        }

        // Dynamic Volume sub-pane (created ONLY when Volume is ON; cleanly removed when OFF so candles get full height)
        const hasVol = pane.candles.some(c => Number(c.volume) > 0);
        const wantVolPane = Boolean(flags.volume && hasVol);
        let volumePaneToggled = false;

        if (wantVolPane && !pane.series.volume) {
            try {
                const volPane = pane.chart.addPane();
                const ch = pane.chartHost ? Math.max(260, pane.chartHost.clientHeight || 380) : 380;
                try { volPane.setHeight(Math.max(46, Math.round(ch * 0.16))); } catch (_) {}
                pane.series.volume = volPane.addSeries(LWC.HistogramSeries, {
                    priceFormat: { type: 'volume' },
                    priceLineVisible: false,
                    lastValueVisible: false
                });
                pane.volPane = volPane;
                volumePaneToggled = true;
            } catch (_) {}
        } else if (!wantVolPane && pane.series.volume) {
            try {
                const prevRange = pane.chart.timeScale().getVisibleLogicalRange();
                try { pane.chart.removeSeries(pane.series.volume); } catch (_) {}
                if (typeof pane.chart.removePane === 'function') {
                    const panes = typeof pane.chart.panes === 'function' ? pane.chart.panes() : [];
                    if (panes.length > 1) {
                        pane.chart.removePane(panes.length - 1);
                    }
                }
                pane.series.volume = null;
                pane.volPane = null;
                volumePaneToggled = true;
                if (prevRange) {
                    try { pane.chart.timeScale().setVisibleLogicalRange(prevRange); } catch (_) {}
                }
            } catch (_) {}
        }

        if (wantVolPane && pane.series.volume) {
            try {
                pane.series.volume.setData(data.volume);
            } catch (_) {}
        }

        syncPaneIndicatorControlsUi(pane);

        if (volumePaneToggled) {
            requestAnimationFrame(() => schedulePaneOverlayReposition(pane));
        }
    }

    function syncOptionalIndicatorControlsUi() {
        document.querySelectorAll('.aic-ind-toggle[data-aic-ind]').forEach(cb => {
            const key = cb.dataset.aicInd;
            const enabled = Boolean(state.indicators[key]);
            cb.checked = enabled;
            const wrap = cb.closest('.aic-ind-toggle-chip');
            if (wrap) wrap.classList.toggle('is-active', enabled);
        });
        const allOn = OPTIONAL_IND_KEYS.every(k => Boolean(state.indicators[k]));
        ['aic-ind-toggle-all-btn', 'aic-fs-toggle-all-btn'].forEach(btnId => {
            const allBtn = document.getElementById(btnId);
            if (!allBtn) return;
            allBtn.classList.toggle('is-clear', allOn);
            allBtn.dataset.i18n = allOn ? 'aic_ind_all_off' : 'aic_ind_all_on';
            allBtn.textContent = tr(allOn ? 'aic_ind_all_off' : 'aic_ind_all_on');
        });
        ['aic-ind-my-picks-btn', 'aic-fs-my-picks-btn'].forEach(btnId => {
            const mpBtn = document.getElementById(btnId);
            if (mpBtn) mpBtn.textContent = tr('aic_ind_my_picks');
        });
        state.panes.forEach(p => syncPaneIndicatorControlsUi(p));
    }

    function applyOptionalIndicatorsToAllPanes() {
        saveOptionalIndicators(state.indicators);
        savePaneCustomIndicatorsMap();
        syncOptionalIndicatorControlsUi();
        state.panes.forEach(p => {
            if (p && p.chart && p.candles.length > 0) {
                syncPaneOptionalOverlays(p, p.lastAnalysis || null);
                schedulePaneOverlayReposition(p);
            }
        });
    }

    function setOptionalIndicator(key, enabled) {
        if (!OPTIONAL_IND_KEYS.includes(key)) return;
        const val = Boolean(enabled);
        state.indicators[key] = val;
        // Keep customized panes responsive to global / fullscreen indicator toggles too
        state.panes.forEach(p => {
            if (p && p.customIndicators && typeof p.customIndicators === 'object') {
                p.customIndicators[key] = val;
            }
        });
        applyOptionalIndicatorsToAllPanes();
    }

    function setPaneIndicator(pane, key, enabled) {
        if (!pane || !OPTIONAL_IND_KEYS.includes(key)) return;
        if (!pane.customIndicators || typeof pane.customIndicators !== 'object') {
            pane.customIndicators = getEffectivePaneIndicators(pane);
        }
        pane.customIndicators[key] = Boolean(enabled);
        savePaneCustomIndicatorsMap();
        syncPaneIndicatorControlsUi(pane);
        if (pane.chart && pane.candles.length > 0) {
            syncPaneOptionalOverlays(pane, pane.lastAnalysis || null);
            schedulePaneOverlayReposition(pane);
        }
    }

    function setAllOptionalIndicators(enabled) {
        const val = Boolean(enabled);
        OPTIONAL_IND_KEYS.forEach(k => { state.indicators[k] = val; });
        state.panes.forEach(p => { p.customIndicators = null; });
        applyOptionalIndicatorsToAllPanes();
    }

    function applyMySavedIndicators() {
        const picked = readSavedCandleIndicators();
        OPTIONAL_IND_KEYS.forEach(k => { state.indicators[k] = Boolean(picked[k]); });
        state.panes.forEach(p => { p.customIndicators = null; });
        applyOptionalIndicatorsToAllPanes();
    }

    function updatePaneHeaderAndStrip(pane, analysis, decimals) {
        if (!pane?.el) return;
        updatePanePriceReadout(pane);

        const st = analysis.stats;
        const hitEl = pane.el.querySelector('.aic-sc-hit');
        const slEl = pane.el.querySelector('.aic-sc-sl');
        const actEl = pane.el.querySelector('.aic-sc-act');
        if (hitEl) hitEl.textContent = `✓ ${st.targetHit}`;
        if (slEl) slEl.textContent = `✕ ${st.slHit}`;
        if (actEl) actEl.textContent = `● ${st.active}`;

        const bias = analysis.compositeBias || { direction: 'NEUTRAL', strengthTier: 'Neutral', score: 0 };
        const masterEl = pane.el.querySelector('.aic-ind-chip.is-ai-master');
        const winRateEl = pane.el.querySelector('.aic-ind-chip.is-ai-winrate');
        const ruleEl = pane.el.querySelector('.aic-ind-chip.is-rule');

        if (masterEl) {
            masterEl.textContent = `AI Expert (${pane.interval.toUpperCase()}): ${bias.strengthTier}`;
            masterEl.className = 'aic-ind-chip is-ai-master ' +
                (bias.direction === 'BUY' ? 'is-bull' : (bias.direction === 'SELL' ? 'is-bear' : 'is-neutral'));
        }
        if (winRateEl) {
            const resolved = st.targetHit + st.slHit;
            winRateEl.textContent = resolved > 0 ? `Win: ${st.winRate}% (${st.targetHit}/${resolved})` : 'Win: --';
            winRateEl.className = 'aic-ind-chip is-ai-winrate ' + (resolved > 0 && st.winRate >= 65 ? 'is-bull' : '');
        }
        const bandMin = analysis.effectiveBand?.minProfitPts ?? state.minProfitPts;
        const bandMax = analysis.effectiveBand?.maxProfitPts ?? state.maxProfitPts;
        if (ruleEl) ruleEl.textContent = tr('aic_rule_target', { min: bandMin, max: bandMax });

        // Update bottom signal ledger
        const ledger = pane.el.querySelector('.aic-win-ledger');
        if (ledger) {
            const sigs = analysis.signals || [];
            if (sigs.length === 0) {
                ledger.innerHTML = `<span class="aic-ledger-empty">${escapeHtml(tr('aic_ledger_empty', { min: bandMin, max: bandMax }))}</span>`;
            } else {
                const recent = sigs.slice(-4).reverse();
                ledger.innerHTML = recent.map(s => {
                    const cls = s.status === 'TARGET_HIT' ? 'is-target-hit' : (s.status === 'SL_HIT' ? 'is-sl-hit' : 'is-active');
                    const resultText = formatSignalResultLabel(s);
                    let tierLabel = s.strengthTier || (s.direction === 'BUY' ? 'Mid Buy' : 'Mid Sell');
                    if (tierLabel === 'Avg Buy') tierLabel = 'Low Buy';
                    if (tierLabel === 'Avg Sell') tierLabel = 'Low Sell';
                    const plan = getSignalOptionPlan(pane, s);
                    const pDec = plan ? plan.optDecimals : decimals;
                    const pfx = plan ? '₹' : '';
                    const optBadge = plan
                        ? ` · <b>${escapeHtml(plan.contractLabel)}${plan.expiryTag ? ' ' + escapeHtml(plan.expiryTag) : ''}</b>`
                        : '';
                    const entryV = plan ? plan.optEntry : s.entry;
                    const t1 = plan ? plan.optTgt1 : (s.tgt1 ?? s.target);
                    const t2 = plan ? plan.optTgt2 : (s.tgt2 ?? s.target);
                    const s1 = plan ? plan.optSl1 : (s.sl1 ?? s.sl);
                    const s2 = plan ? plan.optSl2 : (s.sl2 ?? s.sl);
                    return `<span class="aic-ledger-item ${cls}">` +
                        `<b>${escapeHtml(tierLabel)}</b>${optBadge} ${fmtTimeShort(s.signalTime)} · Entry: ${pfx}${fmtNum(entryV, pDec)} · Tgt 1/2: ${pfx}${fmtNum(t1, pDec)}/${pfx}${fmtNum(t2, pDec)} · SL 1/2: ${pfx}${fmtNum(s1, pDec)}/${pfx}${fmtNum(s2, pDec)} · Result: <em>${escapeHtml(resultText)}</em>` +
                        `</span>`;
                }).join('');
            }
        }
    }

    // =========================================================================
    // Immutable Signal Windows (Strong/Mid/Low Buy/Sell + ATM Call/Put Option
    // Contract from Segment Option Chain + Large Green Up / Red Down Arrow +
    // AM/PM Time + Option Entry Price + Standout Points Targeted + Tgt 1/2 +
    // Sl 1/2 + Results: Target 1 / Target 2 Achieved [Green] / SL [Red])
    // =========================================================================
    function createAiSignalCardElement(pane, sig, decimals) {
        const card = document.createElement('div');
        const isBuy = sig.direction === 'BUY';
        const statusCls = sig.status === 'TARGET_HIT'
            ? 'is-target-hit'
            : (sig.status === 'SL_HIT' ? 'is-sl-hit' : 'is-active');
        const tierCls = sig.tierLevel ? `is-tier-${sig.tierLevel}` : 'is-tier-mid';

        card.className = `rf-ai-win-card ${isBuy ? 'is-buy' : 'is-sell'} ${statusCls} ${tierCls}`;
        card.dataset.sigId = String(sig.id || '');

        let tierLabel = sig.strengthTier || (isBuy ? 'Mid Buy' : 'Mid Sell');
        if (tierLabel === 'Avg Buy') tierLabel = 'Low Buy';
        if (tierLabel === 'Avg Sell') tierLabel = 'Low Sell';
        if (window.RfI18n && typeof window.RfI18n.translateText === 'function') {
            tierLabel = window.RfI18n.translateText(tierLabel);
        }

        const plan = getSignalOptionPlan(pane, sig);
        const pDec = plan ? plan.optDecimals : decimals;
        const pfx = plan ? '₹' : '';

        const entry = plan ? plan.optEntry : Number(sig.entry);
        const t1 = plan ? plan.optTgt1 : Number(sig.tgt1 ?? sig.target);
        const t2 = plan ? plan.optTgt2 : Number(sig.tgt2 ?? sig.target);
        const s1 = plan ? plan.optSl1 : Number(sig.sl1 ?? sig.sl);
        const s2 = plan ? plan.optSl2 : Number(sig.sl2 ?? sig.sl);
        const pts1 = plan ? plan.optPts1 : (Number.isFinite(sig.profitPts) ? Math.round(sig.profitPts) : Math.round(Math.abs(t1 - entry)));
        const pts2 = plan ? plan.optPts2 : (Number.isFinite(sig.profitPts2) ? Math.round(sig.profitPts2) : Math.round(Math.abs(t2 - entry)));
        const ptsText = pts2 > pts1
            ? `${pts1}–${pts2} ${tr('aic_pts_unit')}`
            : `${pts1} ${tr('aic_pts_unit')}`;

        if (plan) {
            card.dataset.optContract = plan.contractLabel;
            card.dataset.optType = plan.optType;
            card.dataset.optExpiry = plan.expiryTag || plan.expiry || '';
            card.dataset.optLive = plan.isLiveOc ? '1' : '0';
        }

        const resultLabel = formatSignalResultLabel(sig);
        const sigTimeStr = fmtTimeShort(sig.signalTime);

        const arrowSvg = isBuy
            ? `<svg class="rf-ai-dir-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3L21 14H15.5V21H8.5V14H3L12 3Z" fill="currentColor"/></svg>`
            : `<svg class="rf-ai-dir-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21L3 10H8.5V3H15.5V10H21L12 21Z" fill="currentColor"/></svg>`;

        const optBarHtml = plan
            ? `<div class="rf-ai-win-optbar">` +
                `<span class="rf-ai-opt-tag ${isBuy ? 'is-ce' : 'is-pe'}">${escapeHtml(isBuy ? tr('aic_sig_atm_call') : tr('aic_sig_atm_put'))}${plan.expiryTag ? `<em class="rf-ai-opt-exp">${escapeHtml(plan.expiryTag)}</em>` : ''}</span>` +
                `<strong class="rf-ai-opt-contract">${escapeHtml(plan.contractLabel)}</strong>` +
              `</div>`
            : '';

        const inner = document.createElement('div');
        inner.className = 'rf-ai-win-inner';
        inner.innerHTML = `
            <div class="rf-ai-win-head">
                <span class="rf-ai-win-dir">
                    <span class="rf-ai-dir-arrow ${isBuy ? 'is-buy' : 'is-sell'}" data-arrow-dir="${isBuy ? 'up' : 'down'}" aria-hidden="true">${arrowSvg}</span>
                    <span class="rf-ai-win-title">${escapeHtml(tierLabel)}</span>
                </span>
                <span class="rf-ai-win-head-meta">
                    <span class="rf-ai-win-time" title="${escapeHtml(tr('aic_sig_time'))}">${escapeHtml(sigTimeStr)}</span>
                    <span class="rf-ai-win-status">${sig.strengthScore || sig.confidence || 75}%</span>
                </span>
            </div>
            ${optBarHtml}
            <div class="rf-ai-win-sec is-entry-sec rf-ai-win-pair-flex">
                <div class="rf-ai-win-row is-entry"><span>${escapeHtml(tr('aic_sig_entry_price'))}:</span><strong>${pfx}${fmtNum(entry, pDec)}</strong></div>
                <div class="rf-ai-win-row is-pts"><span>${escapeHtml(tr('aic_sig_pts_targeted'))}:</span><strong>${escapeHtml(ptsText)}</strong></div>
            </div>
            <div class="rf-ai-win-sec is-target-sec rf-ai-win-pair-grid">
                <div class="rf-ai-win-row is-target"><span>${escapeHtml(tr('aic_sig_tgt1'))}:</span><strong>${pfx}${fmtNum(t1, pDec)}</strong></div>
                <div class="rf-ai-win-row is-target is-col2"><span>${escapeHtml(tr('aic_sig_tgt2'))}:</span><strong>${pfx}${fmtNum(t2, pDec)}</strong></div>
            </div>
            <div class="rf-ai-win-sec is-sl-sec rf-ai-win-pair-grid">
                <div class="rf-ai-win-row is-sl"><span>${escapeHtml(tr('aic_sig_sl1'))}:</span><strong>${pfx}${fmtNum(s1, pDec)}</strong></div>
                <div class="rf-ai-win-row is-sl is-col2"><span>${escapeHtml(tr('aic_sig_sl2'))}:</span><strong>${pfx}${fmtNum(s2, pDec)}</strong></div>
            </div>
            <div class="rf-ai-win-sec is-result-sec">
                <div class="rf-ai-win-row is-result"><span>${escapeHtml(tr('aic_sig_results'))}:</span><strong class="rf-ai-win-res-val">${escapeHtml(resultLabel)}</strong></div>
            </div>
        `;
        card.appendChild(inner);
        return card;
    }

    function syncPaneSignalWindowsDom(pane, signals, decimals) {
        if (!pane || !pane.overlayLayer) return;
        const list = Array.isArray(signals) ? signals : [];
        const lang = window.RfI18n?.getLang?.() || 'en';
        const ocVer = pane.ocReadyVersion || 0;
        const sigHash = `${lang}||oc${ocVer}||` + list.map(s => `${s.id}:${s.status}:${s.targetHitLevel || (s.tgt2Hit ? 2 : 0)}`).join('|');

        if (pane.lastSignalSig === sigHash) {
            schedulePaneOverlayReposition(pane);
            return;
        }
        pane.lastSignalSig = sigHash;
        pane.overlayLayer.innerHTML = '';
        pane.signalRecords = [];

        const svgNS = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(svgNS, 'svg');
        svg.setAttribute('class', 'rf-rahul-leader-svg rf-ai-leader-svg');
        svg.setAttribute('aria-hidden', 'true');
        pane.overlayLayer.appendChild(svg);
        pane.leaderSvg = svg;

        const visible = list.length > 60 ? list.slice(-60) : list;
        const frag = document.createDocumentFragment();
        visible.forEach(s => {
            const el = createAiSignalCardElement(pane, s, decimals);
            const sid = String(s.id || '');
            el.addEventListener('mouseenter', () => {
                pane.hoveredSigId = sid;
                if (pane.leaderSvg && sid) {
                    pane.leaderSvg.querySelectorAll('.rf-leader-group').forEach(g => {
                        g.classList.toggle('is-active', g.getAttribute('data-stamp-id') === sid);
                    });
                }
            });
            el.addEventListener('mouseleave', () => {
                if (pane.hoveredSigId === sid) pane.hoveredSigId = '';
                if (pane.leaderSvg) {
                    pane.leaderSvg.querySelectorAll('.rf-leader-group.is-active').forEach(g => g.classList.remove('is-active'));
                }
            });
            frag.appendChild(el);
            pane.signalRecords.push({ sig: s, el });
        });
        pane.overlayLayer.appendChild(frag);
        schedulePaneOverlayReposition(pane);
    }

    function formatOptAxisPrice(val, optDecimals) {
        const n = Number(val);
        if (!Number.isFinite(n) || n < 0) return '--';
        if (optDecimals === 0) return String(Math.round(n));
        if (n >= 1000) return String(Math.round(n));
        if (n >= 100) return n.toFixed(1);
        return n.toFixed(2);
    }

    function schedulePaneOptionAxisRender(pane) {
        if (!pane || !pane.showOptionAxis || pane.optAxisRaf) return;
        pane.optAxisRaf = requestAnimationFrame(() => {
            pane.optAxisRaf = 0;
            renderPaneOptionPriceAxis(pane);
        });
    }

    function renderPaneOptionPriceAxis(pane) {
        const Engine = window.RfAiChartsEngine;
        if (!pane || !pane.optAxisEl || !pane.optAxisPlotEl || !pane.optAxisTicksEl || !pane.chart || !pane.series?.candles) {
            return;
        }
        if (!pane.showOptionAxis || pane.el?.classList.contains('hidden')) return;
        if (!Engine || typeof Engine.buildOptionPriceScaleTicks !== 'function') return;

        const hostH = Math.max(120, Math.floor(pane.chartHost?.clientHeight || 360));
        let paneH = Math.max(100, hostH - 28);
        try {
            if (typeof pane.chart.paneSize === 'function') {
                const ps = pane.chart.paneSize(0);
                if (ps && ps.height > 80) paneH = Math.floor(ps.height);
            }
        } catch (_) {}

        pane.optAxisPlotEl.style.height = `${paneH}px`;
        if (pane.optAxisFootEl) {
            const footH = Math.max(24, hostH - paneH);
            pane.optAxisFootEl.style.height = `${footH}px`;
        }

        const cs = pane.series.candles;
        const ocData = getPaneOptionChainData(pane);
        const liveSpot = (Number.isFinite(Number(pane.livePrice)) && Number(pane.livePrice) > 0)
            ? Number(pane.livePrice)
            : (pane.candles.length > 0 ? Number(pane.candles[pane.candles.length - 1].close) : null);

        const scaleData = Engine.buildOptionPriceScaleTicks({
            paneHeight: paneH,
            priceToY: (p) => cs.priceToCoordinate(p),
            yToPrice: (y) => cs.coordinateToPrice(y),
            liveSpot,
            crosshairY: pane.lastCrosshairY,
            crosshairPrice: pane.lastCrosshairPrice,
            ocData,
            chartSymbol: pane.chartSymbol,
            customStrike: pane.customOptionStrike
        });

        const dec = scaleData.optDecimals;
        const expTag = scaleData.expiryTag || '';
        const atmLabel = scaleData.atmStrike > 0 ? Math.round(scaleData.atmStrike).toLocaleString('en-IN') : '--';
        const activeLabel = scaleData.activeStrike > 0 ? Math.round(scaleData.activeStrike).toLocaleString('en-IN') : atmLabel;

        // Populate bottom strike selector cleanly (only rebuild DOM when strike list or expiry changes)
        if (pane.optAxisStrikeSel) {
            const strikes = Array.isArray(scaleData.nearbyStrikes) ? scaleData.nearbyStrikes : [];
            const sig = `${pane.ocSymbol}|${expTag}|${scaleData.atmStrike}|${strikes.join(',')}`;
            if (pane.optAxisStrikeSig !== sig) {
                pane.optAxisStrikeSig = sig;
                const autoOpt = `<option value="">ATM ${escapeHtml(atmLabel)}</option>`;
                const strikeOpts = strikes.map(st => {
                    const stNum = Math.round(st);
                    const isAtm = stNum === Math.round(scaleData.atmStrike);
                    return `<option value="${stNum}">${stNum.toLocaleString('en-IN')}${isAtm ? ' ATM' : ''}</option>`;
                }).join('');
                pane.optAxisStrikeSel.innerHTML = autoOpt + strikeOpts;
            }
            const wantVal = (pane.customOptionStrike && strikes.some(s => Math.round(s) === Math.round(pane.customOptionStrike)))
                ? String(Math.round(pane.customOptionStrike))
                : '';
            if (pane.optAxisStrikeSel.value !== wantVal) {
                pane.optAxisStrikeSel.value = wantVal;
            }
            pane.optAxisStrikeSel.title = `${pane.ocSymbol} ${activeLabel} CE / PE${expTag ? ' · Exp ' + expTag : ''}`;
        }

        // Render aligned horizontal CE | PE price ladder rows (hide ticks occluded by live/crosshair badges, matching TradingView)
        const liveY = scaleData.liveRow ? Number(scaleData.liveRow.y) : null;
        const chY = scaleData.crosshairRow ? Number(scaleData.crosshairRow.y) : null;
        const visibleTicks = scaleData.ticks.filter(t => {
            if (liveY !== null && Math.abs(t.y - liveY) < 16) return false;
            if (chY !== null && Math.abs(t.y - chY) < 16) return false;
            return true;
        });
        const ticksHtml = visibleTicks.map(t =>
            `<div class="aic-opt-tick-row" style="top:${t.y}px">` +
                `<span class="aic-opt-tick-ce">${formatOptAxisPrice(t.ce, dec)}</span>` +
                `<span class="aic-opt-tick-pe">${formatOptAxisPrice(t.pe, dec)}</span>` +
            `</div>`
        ).join('');
        pane.optAxisTicksEl.innerHTML = ticksHtml;

        // Render live CE (green) & PE (red) badges aligned horizontally with Lightweight Charts' live price badge
        if (pane.optAxisLiveRowEl && pane.optAxisLiveCeEl && pane.optAxisLivePeEl) {
            if (scaleData.liveRow) {
                pane.optAxisLiveRowEl.classList.remove('hidden');
                pane.optAxisLiveRowEl.style.top = `${scaleData.liveRow.y}px`;
                pane.optAxisLiveCeEl.textContent = formatOptAxisPrice(scaleData.liveRow.ce, dec);
                pane.optAxisLivePeEl.textContent = formatOptAxisPrice(scaleData.liveRow.pe, dec);
                pane.optAxisLiveRowEl.title = `Live ${pane.ocSymbol} ${activeLabel}${expTag ? ' (' + expTag + ')' : ''} — CE: ₹${fmtNum(scaleData.liveRow.ce, dec)} | PE: ₹${fmtNum(scaleData.liveRow.pe, dec)}`;
            } else {
                pane.optAxisLiveRowEl.classList.add('hidden');
            }
        }

        // Render synchronized crosshair CE & PE badges if pointer is over chart
        if (pane.optAxisChRowEl && pane.optAxisChCeEl && pane.optAxisChPeEl) {
            if (scaleData.crosshairRow) {
                pane.optAxisChRowEl.classList.remove('hidden');
                pane.optAxisChRowEl.style.top = `${scaleData.crosshairRow.y}px`;
                pane.optAxisChCeEl.textContent = formatOptAxisPrice(scaleData.crosshairRow.ce, dec);
                pane.optAxisChPeEl.textContent = formatOptAxisPrice(scaleData.crosshairRow.pe, dec);
            } else {
                pane.optAxisChRowEl.classList.add('hidden');
            }
        }
    }

    function updatePaneOptionAxisCrosshair(pane, param) {
        if (!pane || !pane.optAxisChRowEl || !pane.showOptionAxis || !pane.series?.candles) return;
        const Engine = window.RfAiChartsEngine;
        if (!Engine || typeof Engine.computeOptionPricesForSpotLevel !== 'function') return;

        if (!param || !param.point || !Number.isFinite(param.point.y) || param.point.x < 0 || param.point.y < 0) {
            pane.lastCrosshairY = null;
            pane.lastCrosshairPrice = null;
            pane.optAxisChRowEl.classList.add('hidden');
            return;
        }

        let paneH = Math.max(100, (pane.chartHost?.clientHeight || 360) - 28);
        try {
            if (typeof pane.chart?.paneSize === 'function') {
                const ps = pane.chart.paneSize(0);
                if (ps && ps.height > 80) paneH = Math.floor(ps.height);
            }
        } catch (_) {}

        const y = Number(param.point.y);
        if (y < 4 || y > paneH - 4) {
            pane.lastCrosshairY = null;
            pane.lastCrosshairPrice = null;
            pane.optAxisChRowEl.classList.add('hidden');
            return;
        }

        let priceAtY = null;
        try {
            priceAtY = Number(pane.series.candles.coordinateToPrice(y));
        } catch (_) {}

        if (!Number.isFinite(priceAtY) || priceAtY <= 0) {
            pane.optAxisChRowEl.classList.add('hidden');
            return;
        }

        pane.lastCrosshairY = y;
        pane.lastCrosshairPrice = priceAtY;

        const ocData = getPaneOptionChainData(pane);
        const liveSpot = (Number.isFinite(Number(pane.livePrice)) && Number(pane.livePrice) > 0)
            ? Number(pane.livePrice)
            : (pane.candles.length > 0 ? Number(pane.candles[pane.candles.length - 1].close) : priceAtY);

        const res = Engine.computeOptionPricesForSpotLevel(
            priceAtY,
            ocData,
            pane.chartSymbol,
            liveSpot,
            pane.customOptionStrike
        );

        if (res && res.ce !== null && res.pe !== null) {
            pane.optAxisChRowEl.classList.remove('hidden');
            pane.optAxisChRowEl.style.top = `${y.toFixed(1)}px`;
            if (pane.optAxisChCeEl) pane.optAxisChCeEl.textContent = formatOptAxisPrice(res.ce, res.optDecimals);
            if (pane.optAxisChPeEl) pane.optAxisChPeEl.textContent = formatOptAxisPrice(res.pe, res.optDecimals);
        } else {
            pane.optAxisChRowEl.classList.add('hidden');
        }
    }

    function schedulePaneOverlayReposition(pane) {
        if (!pane || pane.repositionRaf) return;
        pane.repositionRaf = requestAnimationFrame(() => {
            pane.repositionRaf = 0;
            repositionPaneSignalWindows(pane);
            renderPaneOptionPriceAxis(pane);
        });
    }

    function buildAiLeaderSvg(connectors) {
        if (!Array.isArray(connectors) || connectors.length === 0) return '';
        const halo = isLightTheme() ? 'rgba(248, 250, 252, 0.88)' : 'rgba(9, 15, 29, 0.80)';
        let out = '';
        for (let i = 0; i < connectors.length; i++) {
            const c = connectors[i];
            const dx = c.x2 - c.x1;
            const dy = c.y2 - c.y1;
            const dist = Math.hypot(dx, dy);
            if (dist < 4) continue;
            const ux = dx / dist;
            const uy = dy / dist;
            const tipBack = Math.min(6.2, dist * 0.45);
            const endX = (c.x2 - ux * tipBack).toFixed(1);
            const endY = (c.y2 - uy * tipBack).toFixed(1);
            const arrowLen = 7.2;
            const arrowHalfW = 3.4;
            const baseX = c.x2 - ux * arrowLen;
            const baseY = c.y2 - uy * arrowLen;
            const px = -uy;
            const py = ux;
            const p1x = c.x2.toFixed(1);
            const p1y = c.y2.toFixed(1);
            const p2x = (baseX + px * arrowHalfW).toFixed(1);
            const p2y = (baseY + py * arrowHalfW).toFixed(1);
            const p3x = (baseX - px * arrowHalfW).toFixed(1);
            const p3y = (baseY - py * arrowHalfW).toFixed(1);
            const sidAttr = c.stampId ? ` data-stamp-id="${escapeHtml(c.stampId)}"` : '';

            out += `<g class="rf-leader-group"${sidAttr}>` +
                `<line class="rf-leader-halo" x1="${c.x1}" y1="${c.y1}" x2="${endX}" y2="${endY}" stroke="${halo}" stroke-width="3.2" stroke-linecap="round" />` +
                `<line class="rf-leader-shaft" x1="${c.x1}" y1="${c.y1}" x2="${endX}" y2="${endY}" stroke="${c.color}" stroke-width="1.5" stroke-opacity="0.96" stroke-linecap="round" />` +
                `<polygon class="rf-leader-tip" points="${p1x},${p1y} ${p2x},${p2y} ${p3x},${p3y}" fill="${c.color}" stroke="${halo}" stroke-width="0.7" stroke-linejoin="round" />` +
                `<circle cx="${c.x1}" cy="${c.y1}" r="2.5" fill="${c.color}" stroke="${halo}" stroke-width="0.9" />` +
                `<circle cx="${p1x}" cy="${p1y}" r="3.4" fill="none" stroke="${c.color}" stroke-width="1.1" stroke-opacity="0.72" />` +
                `</g>`;
        }
        return out;
    }

    function repositionPaneSignalWindows(pane) {
        if (!pane || !pane.overlayLayer || !pane.chart || !pane.series?.candles) return;
        const recs = pane.signalRecords;
        if (!Array.isArray(recs) || recs.length === 0) {
            if (pane.leaderSvg) pane.leaderSvg.innerHTML = '';
            return;
        }

        const hostW = Math.max(200, pane.chartHost?.clientWidth || 600);
        let paneW = hostW - 60;
        let paneH = Math.max(160, (pane.chartHost?.clientHeight || 380) - 30);
        try {
            if (typeof pane.chart.paneSize === 'function') {
                const ps = pane.chart.paneSize(0);
                if (ps && ps.width > 80 && ps.height > 80) {
                    paneW = ps.width;
                    paneH = ps.height;
                }
            }
        } catch (_) {}

        pane.overlayLayer.style.width = `${paneW}px`;
        pane.overlayLayer.style.height = `${paneH}px`;
        pane.overlayLayer.classList.toggle('is-compact-pane', paneH < 340 || paneW < 460);
        pane.overlayLayer.classList.toggle('is-ultra-compact-pane', paneH < 230 || paneW < 340);
        if (pane.leaderSvg) {
            pane.leaderSvg.setAttribute('width', String(paneW));
            pane.leaderSvg.setAttribute('height', String(paneH));
            pane.leaderSvg.setAttribute('viewBox', `0 0 ${paneW} ${paneH}`);
        }

        const ts = pane.chart.timeScale();
        const cs = pane.series.candles;
        const allCandles = pane.candles || [];

        // Build screen-space candle obstacles so cards avoid candles whenever space allows
        const candleObstacles = [];
        const idxByTime = new Map();
        const visXs = [];
        for (let i = 0; i < allCandles.length; i++) {
            const c = allCandles[i];
            idxByTime.set(c.time, i);
            let cx = null;
            let topY = null;
            let botY = null;
            try {
                cx = ts.timeToCoordinate(c.time);
                if (cx === null || !Number.isFinite(cx) || cx < -30 || cx > paneW + 30) continue;
                topY = cs.priceToCoordinate(c.high);
                botY = cs.priceToCoordinate(c.low);
            } catch (_) {
                continue;
            }
            if (!Number.isFinite(topY) || !Number.isFinite(botY)) continue;
            visXs.push(cx);
            candleObstacles.push({
                idx: i,
                time: c.time,
                x: cx,
                topY: Math.min(topY, botY),
                bottomY: Math.max(topY, botY),
                halfW: 4
            });
        }
        if (visXs.length >= 2) {
            const diffs = [];
            for (let i = 1; i < visXs.length; i++) {
                const d = Math.abs(visXs[i] - visXs[i - 1]);
                if (d > 0.5 && d < 80) diffs.push(d);
            }
            if (diffs.length > 0) {
                diffs.sort((a, b) => a - b);
                const halfW = Math.max(3, Math.min(12, diffs[Math.floor(diffs.length / 2)] * 0.44));
                for (let i = 0; i < candleObstacles.length; i++) candleObstacles[i].halfW = halfW;
            }
        }

        const solver = window.RfTvCharts?.computeStampCardPlacement;
        const resolver = window.RfAiChartsEngine?.resolveAiSignalCardPlacements;

        // Measure all candidate cards cleanly in one batch (without flash) so placement has exact dimensions
        const items = recs.map((rec) => {
            const el = rec.el;
            const s = rec.sig;
            const candle = pane.candleByTime.get(s.signalTime);
            const anchorIdx = idxByTime.has(s.signalTime) ? idxByTime.get(s.signalTime) : -1;

            let x = null;
            let entryY = null;
            let highY = null;
            let lowY = null;
            try {
                x = ts.timeToCoordinate(s.signalTime);
                entryY = cs.priceToCoordinate(s.entry);
                highY = candle ? cs.priceToCoordinate(candle.high) : entryY;
                lowY = candle ? cs.priceToCoordinate(candle.low) : entryY;
            } catch (_) {
                x = null;
            }

            el.style.visibility = 'hidden';
            el.style.display = 'block';
            const cardW = el.offsetWidth || 184;
            const cardH = el.offsetHeight || 120;

            return {
                id: s.id || '',
                isCall: s.direction === 'BUY',
                x,
                highY,
                lowY,
                entryY,
                anchorIdx,
                cardW,
                cardH
            };
        });

        const placements = typeof resolver === 'function'
            ? resolver({ items, paneW, paneH, candleObstacles, solver })
            : [];

        const placedMap = new Map();
        placements.forEach(p => placedMap.set(p.index, p));

        const connectors = [];
        for (let i = 0; i < recs.length; i++) {
            const rec = recs[i];
            const el = rec.el;
            const s = rec.sig;
            const placed = placedMap.get(i);

            if (!placed) {
                el.style.display = 'none';
                el.style.visibility = '';
                delete el.dataset.pinnedFallback;
                continue;
            }

            el.style.display = 'block';
            el.style.visibility = '';
            const scaleStr = placed.scale < 0.995 ? ` scale(${placed.scale})` : '';
            el.style.transformOrigin = placed.scale < 0.995 ? 'top left' : '';
            el.style.transform = `translate3d(${placed.left}px, ${placed.top}px, 0)${scaleStr}`;
            if (el.firstElementChild && placed.transformOrigin) {
                el.firstElementChild.style.transformOrigin = placed.transformOrigin;
            }
            if (placed.isPinnedFallback) {
                el.dataset.pinnedFallback = '1';
            } else {
                delete el.dataset.pinnedFallback;
            }

            if (placed.line) {
                const isCall = s.direction === 'BUY';
                let lineColor = isCall ? '#10b981' : '#ef4444';
                if (s.status === 'TARGET_HIT') lineColor = '#10b981';
                else if (s.status === 'SL_HIT') lineColor = '#ef4444';
                connectors.push({
                    ...placed.line,
                    stampId: s.id || '',
                    color: lineColor
                });
            }
        }

        if (pane.leaderSvg) {
            pane.leaderSvg.innerHTML = buildAiLeaderSvg(connectors);
            if (pane.hoveredSigId) {
                const esc = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(pane.hoveredSigId) : pane.hoveredSigId;
                const activeG = pane.leaderSvg.querySelector(`.rf-leader-group[data-stamp-id="${esc}"]`);
                if (activeG) activeG.classList.add('is-active');
            }
        }
    }

    // =========================================================================
    // Polling Lifecycle & Tab Initialization
    // =========================================================================
    function startPolling() {
        stopPolling();
        let ocAxisCycle = 0;
        state.ocPollTimer = setInterval(() => {
            if (!state.active) return;
            ocAxisCycle += 1;
            if (state.showOptionChain && !state.gridFullscreen) {
                fetchAiOptionChain();
            }
            // Keep every visible pane's side-by-side CE/PE Option Price Axis synced with live Option Chain every 3s
            if (ocAxisCycle % 3 === 0) {
                const seen = new Set();
                if (state.showOptionChain && !state.gridFullscreen && state.ocSymbol) {
                    seen.add(String(state.ocSymbol).toUpperCase());
                }
                state.panes.forEach(p => {
                    if (!p || !p.showOptionAxis || !p.el || p.el.classList.contains('hidden')) return;
                    const sym = String(p.ocSymbol || '').trim().toUpperCase();
                    if (!sym || seen.has(sym)) return;
                    seen.add(sym);
                    ensurePaneOptionChain(p, true);
                });
            }
        }, 1000);
        // 1-second real-time tick polling for stocks & fallback for any pane not ticking via 2x/s WS
        state.chartTickTimer = setInterval(() => {
            if (!state.active) return;
            pollVisiblePanesFastTicks1s();
        }, 1000);
        // Calm 25-second full-bar & Option Chain expiry rollover synchronization
        state.chartHistoryTimer = setInterval(() => {
            if (!state.active) return;
            const refreshedOcSyms = new Set();
            state.panes.forEach(p => {
                if (p.el && !p.el.classList.contains('hidden')) {
                    loadPaneData(p, false);
                    const ocSym = String(p.ocSymbol || '').trim().toUpperCase();
                    if (ocSym && !refreshedOcSyms.has(ocSym)) {
                        refreshedOcSyms.add(ocSym);
                        ensurePaneOptionChain(p, true);
                    }
                }
            });
        }, 25000);
    }

    function stopPolling() {
        if (state.ocPollTimer) { clearInterval(state.ocPollTimer); state.ocPollTimer = null; }
        if (state.chartTickTimer) { clearInterval(state.chartTickTimer); state.chartTickTimer = null; }
        if (state.chartHistoryTimer) { clearInterval(state.chartHistoryTimer); state.chartHistoryTimer = null; }
    }

    function wireTopControls() {
        // Quick script buttons
        document.querySelectorAll('.aic-quick-chip').forEach(btn => {
            btn.addEventListener('click', () => {
                const sym = btn.dataset.aicSym;
                if (sym) selectOptionChainScript(sym, true);
            });
        });

        // Script select dropdown
        document.getElementById('aic-oc-symbol-select')?.addEventListener('change', (e) => {
            selectOptionChainScript(e.target.value, true);
        });

        // Custom NSE search input
        let searchTimer = null;
        const searchInput = document.getElementById('aic-script-search');
        if (searchInput) {
            searchInput.addEventListener('input', () => {
                const q = searchInput.value.trim();
                clearTimeout(searchTimer);
                if (q.length >= 2) {
                    searchTimer = setTimeout(() => loadScriptsCatalog(q), 240);
                }
            });
            searchInput.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    const q = searchInput.value.trim().toUpperCase();
                    if (q) {
                        selectOptionChainScript(q, true);
                        searchInput.value = '';
                    }
                }
            });
        }
        document.getElementById('aic-script-go-btn')?.addEventListener('click', () => {
            const q = searchInput?.value?.trim().toUpperCase();
            if (q) {
                selectOptionChainScript(q, true);
                searchInput.value = '';
            }
        });

        // Expiry date select
        document.getElementById('aic-expiry-select')?.addEventListener('change', (e) => {
            state.ocExpiry = e.target.value || '';
            state.panes.forEach(p => {
                if (p && p.ocSymbol === state.ocSymbol) {
                    p.lockedOptEntryBySigId?.clear();
                    p.ocSyncedExpiry = '';
                }
            });
            fetchAiOptionChain(state.ocSymbol, state.ocExpiry);
        });

        // Strike window range select
        document.getElementById('aic-oc-range-select')?.addEventListener('change', (e) => {
            state.ocRange = e.target.value || '12';
            if (state.ocLastData) renderAiOptionChain(state.ocLastData);
        });

        // Profit filter Min / Max points (Default 50 to 100 pts; locked per script: Sensex 300-500, Gold/Silver 500-1000)
        const minInp = document.getElementById('aic-min-pts');
        const maxInp = document.getElementById('aic-max-pts');
        const applyPtsFilter = () => {
            const minV = Math.max(5, Math.min(1000, Number(minInp?.value) || 50));
            const maxV = Math.max(minV, Math.min(1000, Number(maxInp?.value) || 100));
            state.minProfitPts = minV;
            state.maxProfitPts = maxV;
            if (minInp) minInp.value = String(minV);
            if (maxInp) maxInp.value = String(maxV);
            state.panes.forEach(p => {
                p.lastSignalSig = '';
                renderOrUpdatePaneChart(p);
            });
        };
        minInp?.addEventListener('change', applyPtsFilter);
        maxInp?.addEventListener('change', applyPtsFilter);

        // Layout mode buttons: Single / Split / Grid / Cascade
        document.querySelectorAll('.aic-layout-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                setLayout(btn.dataset.aicLayout);
            });
            // Double-clicking any layout button (Single / Split / Grid / Cascade) opens full-screen directly in that layout
            btn.addEventListener('dblclick', (e) => {
                e.preventDefault();
                e.stopPropagation();
                setLayout(btn.dataset.aicLayout);
                toggleGridFullscreen(true);
            });
        });

        // Double-click anywhere on ANY AI Chart layout (1×1 Single, Split 2, Grid 2×2, Cascade) -> Full Screen!
        document.getElementById('aic-workspace-stage')?.addEventListener('dblclick', (e) => {
            if (e.target.closest('select, button, input, option')) return;
            e.preventDefault();
            toggleGridFullscreen();
        });

        // Fullscreen toolbar & exit buttons + ESC key handler
        document.getElementById('aic-grid-fs-btn')?.addEventListener('click', () => {
            toggleGridFullscreen();
        });
        document.getElementById('aic-grid-fs-exit-btn')?.addEventListener('click', () => {
            toggleGridFullscreen(false);
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && state.gridFullscreen) {
                toggleGridFullscreen(false);
            }
        });
        document.addEventListener('fullscreenchange', () => {
            if (!document.fullscreenElement && state.gridFullscreen) {
                if (state.nativeFullscreenEntered) {
                    toggleGridFullscreen(false);
                } else {
                    setTimeout(resizeAllPaneCharts, 80);
                }
            }
        });

        // Add Chart Screen button
        document.getElementById('aic-add-chart-btn')?.addEventListener('click', () => {
            if (state.panes.length >= 6) return;
            const presets = ['NIFTY', 'BANKNIFTY', 'SENSEX', 'SILVER', 'GOLD', 'RELIANCE'];
            const used = new Set(state.panes.map(p => p.ocSymbol));
            const nextSym = presets.find(s => !used.has(s)) || state.ocSymbol || 'NIFTY';
            if (state.layout === 'single') {
                state.layout = 'split';
                document.querySelectorAll('.aic-layout-btn').forEach(btn => {
                    btn.classList.toggle('active', btn.dataset.aicLayout === 'split');
                });
                updateFullscreenUiLabels();
            } else if (state.layout === 'split' && state.panes.length >= 2) {
                state.layout = 'grid';
                document.querySelectorAll('.aic-layout-btn').forEach(btn => {
                    btn.classList.toggle('active', btn.dataset.aicLayout === 'grid');
                });
                updateFullscreenUiLabels();
            }
            createPane(nextSym, '5m');
            if (state.layout === 'cascade') arrangeCascadeWindows();
        });

        // Arrange Cascade button
        document.getElementById('aic-arrange-cascade-btn')?.addEventListener('click', () => {
            arrangeCascadeWindows();
        });

        // Toggle Option Chain Drawer
        document.getElementById('aic-toggle-oc-btn')?.addEventListener('click', () => {
            state.showOptionChain = !state.showOptionChain;
            syncOptionChainDrawerState();
            if (state.showOptionChain) fetchAiOptionChain();
        });

        // Optional Indicator Checkboxes (Top bar + Full Screen bar: EMA Cross, Supertrend, VWAP, Bollinger, Pivot, Volume)
        document.querySelectorAll('.aic-ind-toggle[data-aic-ind]').forEach(cb => {
            cb.addEventListener('change', () => {
                setOptionalIndicator(cb.dataset.aicInd, cb.checked);
            });
        });
        ['aic-ind-toggle-all-btn', 'aic-fs-toggle-all-btn'].forEach(btnId => {
            document.getElementById(btnId)?.addEventListener('click', () => {
                const allCurrentlyOn = OPTIONAL_IND_KEYS.every(k => Boolean(state.indicators[k]));
                setAllOptionalIndicators(!allCurrentlyOn);
            });
        });
        ['aic-ind-my-picks-btn', 'aic-fs-my-picks-btn'].forEach(btnId => {
            document.getElementById(btnId)?.addEventListener('click', () => {
                applyMySavedIndicators();
            });
        });
        document.addEventListener('click', (e) => {
            if (!state.active) return;
            if (e.target.closest('.aic-pane-ind-popover, .aic-btn-ind, .aic-ind-chip.is-ai-formula')) return;
            state.panes.forEach(p => {
                const pop = p.el?.querySelector('.aic-pane-ind-popover');
                const btn = p.el?.querySelector('.aic-btn-ind');
                if (pop && !pop.classList.contains('hidden')) {
                    pop.classList.add('hidden');
                    if (btn) btn.setAttribute('aria-expanded', 'false');
                }
            });
        });
        syncOptionalIndicatorControlsUi();

        // Click on CE/PE LTP inside Option Chain table -> pin strike on active AI chart & sync script
        document.getElementById('aic-oc-tbody')?.addEventListener('click', (e) => {
            const cell = e.target.closest('.aic-ltp-cell');
            if (!cell) return;
            const sym = String(cell.dataset.sym || state.ocSymbol || 'NIFTY').toUpperCase();
            const strike = Number(cell.dataset.strike);
            const optType = cell.dataset.aicOpt === 'PE' ? 'PE' : 'CE';
            const ltp = Number(cell.dataset.ltp) || 0;
            const iv = Number(cell.dataset.iv) || 0;
            const oi = Number(cell.dataset.oi) || 0;

            const activePane = getActivePane();
            if (activePane) {
                if (activePane.ocSymbol !== sym) {
                    changePaneSymbol(activePane, sym);
                }
                state.pinnedOptionByPane.set(activePane.id, {
                    symbol: sym,
                    expiry: state.ocExpiry,
                    strike,
                    optType,
                    ltp,
                    iv,
                    oi
                });
                if (Number.isFinite(strike) && strike > 0) {
                    activePane.customOptionStrike = strike;
                }
                updatePanePinnedStrikeBadge(activePane);
                schedulePaneOptionAxisRender(activePane);
                focusPane(activePane);
            }
        });
    }

    function initAiChartsTab() {
        state.active = true;
        if (!state.initialized) {
            state.initialized = true;
            wireTopControls();
            loadScriptsCatalog();
            if (state.panes.length === 0) {
                createPane('NIFTY', '5m');
            }
            syncOptionChainDrawerState();
            updateFullscreenUiLabels();
            if (window.RfI18n && typeof window.RfI18n.onChange === 'function') {
                window.RfI18n.onChange(() => {
                    updateFullscreenUiLabels();
                    syncOptionalIndicatorControlsUi();
                    state.panes.forEach(p => {
                        if (p.candles.length > 0) {
                            p.lastSignalSig = '';
                            renderOrUpdatePaneChart(p);
                        }
                    });
                    if (state.ocLastData) renderAiOptionChain(state.ocLastData);
                });
            }
        }
        fetchAiOptionChain();
        state.panes.forEach(p => {
            if (p.candles.length === 0) loadPaneData(p, true);
        });
        startPolling();
        setTimeout(resizeAllPaneCharts, 80);
    }

    function pauseAiChartsTab() {
        state.active = false;
        if (state.gridFullscreen) toggleGridFullscreen(false);
        stopPolling();
    }

    function syncSelectedMcxExpiry(key, expiry) {
        const keyMap = {
            gold: 'GOLD_INR',
            goldMini: 'GOLDM_INR',
            silver: 'SILVER_INR',
            silverMini: 'SILVERM_INR'
        };
        const targetChartSym = keyMap[key] || '';
        if (!targetChartSym || !state.active) return;
        for (let i = 0; i < state.panes.length; i++) {
            const pane = state.panes[i];
            if (!pane || pane.chartSymbol !== targetChartSym) continue;
            if (expiry) pane.expiry = String(expiry);
            if (pane.el && !pane.el.classList.contains('hidden')) {
                loadPaneData(pane, true);
            }
        }
    }

    window.RfAiCharts = {
        init: initAiChartsTab,
        pause: pauseAiChartsTab,
        setLayout,
        toggleGridFullscreen,
        setOptionalIndicator,
        setPaneIndicator,
        setAllOptionalIndicators,
        applyMySavedIndicators,
        applyLiveMarketStream,
        syncSelectedMcxExpiry,
        createPane,
        arrangeCascadeWindows,
        selectOptionChainScript,
        getState: () => state
    };
    window.initAiChartsTab = initAiChartsTab;
})();

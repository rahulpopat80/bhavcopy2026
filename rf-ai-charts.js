// =========================================================================
// Rahul Finance — AI Charts Multi-Screen / Cascade Terminal & Option Chain
// Supports NIFTY 50, BANK NIFTY, SENSEX, SILVER, GOLD & All NSE Scripts
// with Expiry Selection, Full Call/Put Option Chain, 25-50 Pt AI Confluence
// Signals (Immutable Entry/Target/SL), Target Hit (Dark Green) / SL Hit
// (Dark Red) Color States, Zero-Candle Overlap, Leader Lines & Hover Zoom.
// =========================================================================
(function () {
    'use strict';

    function escapeHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function fmtNum(val, decimals = 2) {
        const n = Number(val);
        if (!Number.isFinite(n)) return '--';
        return n.toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
    }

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
    const CANDLE_CFG_STORAGE_KEY = 'rf_candle_ind_cfg_v2';

    const STANDARD_INDICATOR_META = [
        { key: 'emaCross', labelKey: 'aic_ind_ema', shortLabel: 'EMA(20,60)', colors: ['#22c55e', '#ef4444'] },
        { key: 'supertrend', labelKey: 'aic_ind_st', shortLabel: 'ST(7,2)', colors: ['#10b981', '#f43f5e'] },
        { key: 'vwap', labelKey: 'aic_ind_vwap', shortLabel: 'VWAP', colors: ['#facc15'] },
        { key: 'bb', labelKey: 'aic_ind_bb', shortLabel: 'BB(20,2)', colors: ['#38bdf8', '#f59e0b'] },
        { key: 'pivot', labelKey: 'aic_ind_pivot', shortLabel: 'Pivot', colors: ['#eab308'] },
        { key: 'volume', labelKey: 'aic_ind_vol', shortLabel: 'Vol', colors: ['#22c55e', '#ef4444'] }
    ];

    const DIGITAL_INDICATOR_META = [
        { key: 'vwap', labelKey: 'aid_ind_vwap', shortLabel: 'VWAP', colors: ['#facc15'] },
        { key: 'ema921', labelKey: 'aid_ind_ema921', shortLabel: 'EMA(9,21)', colors: ['#22d3ee', '#c084fc'] },
        { key: 'squeeze', labelKey: 'aid_ind_squeeze', shortLabel: 'BB+KC Squeeze', colors: ['#38bdf8', '#f472b6'] },
        { key: 'adxRsi', labelKey: 'aid_ind_adx_rsi', shortLabel: 'ADX(14)+RSI(14)', colors: ['#fbbf24', '#a855f7'] },
        { key: 'volume', labelKey: 'aid_ind_vol', shortLabel: 'VOL(1.5x)', colors: ['#22d3ee', '#f59e0b'] }
    ];

    function createAiWorkspace(wsConfig = {}) {
    const idPrefix = String(wsConfig.idPrefix || 'aic');
    const tabContentId = String(wsConfig.tabContentId || 'ai-charts-tab-content');
    const bodyFsClass = String(wsConfig.bodyFsClass || `${idPrefix}-grid-fullscreen`);
    const isDigital = wsConfig.mode === 'digital';
    const INDICATORS_STORAGE_KEY = isDigital ? 'rf_ai_digital_indicators_v1' : 'rf_ai_charts_indicators_v1';
    const PANE_INDICATORS_STORAGE_KEY = isDigital ? 'rf_ai_digital_pane_inds_v1' : 'rf_ai_charts_pane_inds_v1';
    const INDICATOR_META = isDigital ? DIGITAL_INDICATOR_META : STANDARD_INDICATOR_META;
    const OPTIONAL_IND_KEYS = INDICATOR_META.map(m => m.key);

    function elId(suffix) {
        return `${idPrefix}-${suffix}`;
    }

    function getRootEl() {
        return document.getElementById(tabContentId);
    }

    function scopeQueryAll(selector) {
        const rootEl = getRootEl();
        return rootEl ? rootEl.querySelectorAll(selector) : [];
    }

    function loadOptionalIndicators() {
        const defaults = {};
        OPTIONAL_IND_KEYS.forEach(k => { defaults[k] = isDigital; });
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
        if (isDigital) {
            return { vwap: true, ema921: true, squeeze: true, adxRsi: true, volume: true };
        }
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
        showOptionChain: false,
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
        marketStatesBySym: {},
        gridFullscreen: false,
        gridInitializedOnce: false,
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
        if (!sig) return isDigital ? 'OPEN' : tr('aic_res_active');
        if (sig.status === 'TARGET_HIT') {
            const lvl = Number(sig.targetHitLevel) || (sig.tgt2Hit ? 2 : 1);
            return lvl >= 2 ? tr('aic_res_tgt2_achieved') : tr('aic_res_tgt1_achieved');
        }
        if (sig.status === 'SL_HIT') return tr('aic_res_sl_triggered');
        return isDigital ? 'OPEN' : tr('aic_res_active');
    }

    function syncToolbarProfitBandInputs(chartSymbol) {
        const Engine = window.RfAiChartsEngine;
        if (!Engine || typeof Engine.getEffectiveProfitBand !== 'function') return;
        const band = Engine.getEffectiveProfitBand(chartSymbol, state.minProfitPts, state.maxProfitPts);
        const minInp = document.getElementById(elId('min-pts'));
        const maxInp = document.getElementById(elId('max-pts'));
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

            const datalist = document.getElementById(elId('scripts-datalist'));
            if (datalist) {
                datalist.innerHTML = state.catalog.map(item =>
                    `<option value="${escapeHtml(item.symbol)}">${escapeHtml(item.name || item.symbol)}</option>`
                ).join('');
            }

            const sel = document.getElementById(elId('oc-symbol-select'));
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
            // Always pre-stamp closed candles FIRST with this Option Chain snapshot so signal windows read the exact same stamped OHLC as Hover HUD
            preStampPaneClosedCandles(p, data);
            const hasStalePreOcCard = Array.isArray(p.signalRecords) && p.signalRecords.some(rec => rec?.el?.dataset?.optLive === '0');
            if (firstSync || expiryChanged || hasStalePreOcCard) {
                p.ocReadyVersion = (p.ocReadyVersion || 0) + 1;
                p.lastSignalSig = '';
                p.lastHudRenderKey = '';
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
                    if (typeof window.__rfPublishLiveOptionChain === 'function') {
                        window.__rfPublishLiveOptionChain(sym, data);
                    }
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
        const isBuySignal = sig.direction === 'BUY';
        const sigCandle = pane?.candleByTime?.get(sig.signalTime);
        const candleClose = sigCandle ? Number(sigCandle.close) : null;
        const chartSym = pane?.chartSymbol || sig.symbol || '^NSEI';
        const ocSym = pane?.ocSymbol || '';

        // Ensure the signal candle's exact ATM Option OHLC is resolved/stamped identically to Hover HUD
        // using the exact same shared pane.stampedCandleOptByTime store & liveSpot/isClosedBar logic.
        let stampedOhlc = null;
        if (sigCandle && pane && typeof Engine.resolveStampedCandleAtmOptionOhlc === 'function') {
            const stampCtx = getPaneCandleStampContext(pane, ocData);
            const lastBar = pane.candles?.length > 0 ? pane.candles[pane.candles.length - 1] : null;
            const mState = String(pane.marketState || state.marketStatesBySym?.[chartSym] || '').toUpperCase();
            const isClosedBar = mState === 'CLOSED' || !lastBar || Number(sig.signalTime) < Number(lastBar.time);
            const liveSpot = (Number.isFinite(Number(pane.livePrice)) && Number(pane.livePrice) > 0)
                ? Number(pane.livePrice)
                : (lastBar ? Number(lastBar.close) : candleClose);
            const resolved = Engine.resolveStampedCandleAtmOptionOhlc({
                bar: sigCandle,
                barTimeSec: sig.signalTime,
                stampMap: stampCtx?.map || null,
                stampStorageKey: stampCtx?.key || '',
                ocData,
                chartSymbol: chartSym,
                liveSpot,
                ocSymbol: ocSym,
                isClosedBar,
                persist: isClosedBar
            });
            stampedOhlc = resolved?.stampedOhlc || null;
        }

        const candLeg = stampedOhlc ? (isBuySignal ? stampedOhlc.ce : stampedOhlc.pe) : null;
        const rawLocked = pane?.lockedOptEntryBySigId?.get(sig.id);
        const lockedMeta = rawLocked && typeof rawLocked === 'object'
            ? rawLocked
            : (Number.isFinite(Number(rawLocked)) ? { entry: Number(rawLocked), atmStrike: 0, isLiveOc: true, fromStamped: false } : null);

        let lockedEntry = lockedMeta?.entry;
        const forcedAtmStrike = stampedOhlc?.atmStrike || null;

        // Guarantee 100% parity: Suggestion Window Entry Price & Strike ALWAYS equal the stamped candle Close & ATM strike!
        if (candLeg && Number.isFinite(Number(candLeg.close)) && Number(candLeg.close) > 0) {
            lockedEntry = candLeg.close;
        }

        const plan = Engine.buildOptionSuggestionPlan(
            sig,
            ocData,
            chartSym,
            ocSym,
            lockedEntry,
            candleClose,
            forcedAtmStrike
        );
        if (plan && pane?.lockedOptEntryBySigId) {
            const shouldLock = Boolean(stampedOhlc ? stampedOhlc.isLiveOc : plan.isLiveOc);
            if (shouldLock) {
                pane.lockedOptEntryBySigId.set(sig.id, {
                    entry: plan.optEntry,
                    atmStrike: plan.atmStrike,
                    isLiveOc: Boolean(stampedOhlc ? stampedOhlc.isLiveOc : plan.isLiveOc),
                    fromStamped: Boolean(stampedOhlc)
                });
            }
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
        const statusEl = document.getElementById(elId('oc-status'));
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
                if (typeof window.__rfPublishLiveOptionChain === 'function') {
                    window.__rfPublishLiveOptionChain(sym, data);
                }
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
        const expirySel = document.getElementById(elId('expiry-select'));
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

        const spotEl = document.getElementById(elId('oc-spot'));
        const atmEl = document.getElementById(elId('oc-atm'));
        const pcrEl = document.getElementById(elId('oc-pcr'));
        const statusEl = document.getElementById(elId('oc-status'));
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
        const tbody = document.getElementById(elId('oc-tbody'));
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
        const sel = document.getElementById(elId('oc-symbol-select'));
        if (sel) ensureSelectOption(sel, clean);
        const expSel = document.getElementById(elId('expiry-select'));
        if (expSel) expSel.dataset.sig = '';

        scopeQueryAll('.aic-quick-chip').forEach(btn => {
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
        if (isDigital) {
            const DigitalEngine = window.RfAiDigitalEngine;
            if (DigitalEngine && typeof DigitalEngine.normalizeDigitalIndicators === 'function') {
                return DigitalEngine.normalizeDigitalIndicators(pane?.customIndicators || null, state.indicators);
            }
            const src = (pane?.customIndicators && typeof pane.customIndicators === 'object')
                ? pane.customIndicators
                : state.indicators;
            const out = {};
            OPTIONAL_IND_KEYS.forEach(k => { out[k] = src[k] !== false; });
            return out;
        }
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
        const id = `${idPrefix}-pane-${state.nextPaneSeq++}`;
        const cleanOc = String(ocSymbol || 'NIFTY').toUpperCase();
        const chartSymbol = ocToChartSymbol(cleanOc);
        const savedPaneMap = loadPaneCustomIndicatorsMap();
        const savedSlot = savedPaneMap[String(slotIndex)];
        const initialCustom = (savedSlot && typeof savedSlot === 'object')
            ? (isDigital
                ? (window.RfAiDigitalEngine?.normalizeDigitalIndicators
                    ? window.RfAiDigitalEngine.normalizeDigitalIndicators(savedSlot, state.indicators)
                    : { ...state.indicators, ...savedSlot })
                : (window.RfAiChartsEngine?.normalizeOptionalIndicators
                    ? window.RfAiChartsEngine.normalizeOptionalIndicators(savedSlot, state.indicators)
                    : { ...state.indicators, ...savedSlot }))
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
            lastCrosshairPrice: null,
            stampedCandleOptKey: '',
            stampedCandleOptByTime: new Map(),
            lastHudRenderKey: '',
            marketState: ''
        };

        const stage = document.getElementById(elId('workspace-stage'));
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
                <span class="aic-ind-chip is-ai-master">${isDigital ? 'AI DIGITAL (5M): --' : 'AI Expert (5M): --'}</span>
                <button type="button" class="aic-ind-chip is-ai-formula" title="Click to add or customize indicators on this chart">${escapeHtml(tr('aic_ind_none_active'))}</button>
                ${isDigital ? '<span class="aic-ind-chip aid-gate-strip">VWAP · EMA9/21 · TTM SQZ · ADX>22 · RSI</span>' : ''}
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
                pane.lastLedgerSyncSig = '';
                pane.hasRecordedInitialLedger = false;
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

        // Double-click any chart in Grid (2x2) — normal OR fullscreen — to open that single chart in fullscreen (1x1)
        el.addEventListener('dblclick', (e) => {
            if (e.target.closest('button, select, input, a, .aic-pane-ind-popover, .rf-ai-win-card, .aic-opt-axis-foot')) return;
            if (state.layout !== 'grid') return;
            e.preventDefault();
            e.stopPropagation();
            focusPane(pane);
            if (state.gridFullscreen && state.maximizedPaneId === pane.id) {
                state.maximizedPaneId = null;
                if (!state.wasGridFsBeforeDblClick) {
                    toggleGridFullscreen(false);
                } else {
                    updateFullscreenUiLabels();
                    applyLayoutGeometry();
                }
                return;
            }
            state.wasGridFsBeforeDblClick = Boolean(state.gridFullscreen);
            state.maximizedPaneId = pane.id;
            if (!state.gridFullscreen) {
                toggleGridFullscreen(true, { preserveMaximized: true });
            } else {
                updateFullscreenUiLabels();
                applyLayoutGeometry();
            }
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
                const stage = document.getElementById(elId('workspace-stage'));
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
        pane.hasRecordedInitialLedger = false;
        pane.lastLedgerSyncSig = '';
        pane.customOptionStrike = null;
        pane.optAxisStrikeSig = '';
        pane.lastCrosshairY = null;
        pane.lastCrosshairPrice = null;
        pane.stampedCandleOptKey = '';
        pane.stampedCandleOptByTime = new Map();
        pane.lastHudRenderKey = '';
        pane.marketState = '';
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
        const stage = document.getElementById(elId('workspace-stage'));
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
        const prefix = isDigital ? 'aid' : 'aic';
        const btnKeyMap = {
            single: 'aic_single_fs_btn',
            split: 'aic_split_fs_btn',
            grid: 'aic_grid_fs_btn',
            cascade: 'aic_cascade_fs_btn'
        };
        const titleKeyMap = {
            single: `${prefix}_single_fs_title`,
            split: `${prefix}_split_fs_title`,
            grid: `${prefix}_grid_fs_title`,
            cascade: `${prefix}_cascade_fs_title`
        };
        const mode = btnKeyMap[state.layout] ? state.layout : 'single';
        const fsBtn = document.getElementById(elId('grid-fs-btn'));
        if (fsBtn) {
            const key = btnKeyMap[mode];
            fsBtn.setAttribute('data-i18n', key);
            fsBtn.textContent = tr(key);
            fsBtn.classList.remove('hidden');
            fsBtn.classList.toggle('active', state.gridFullscreen);
        }
        const fsBar = document.getElementById(elId('grid-fs-bar'));
        const fsTitle = fsBar ? fsBar.querySelector('.aic-grid-fs-title') : null;
        if (fsTitle) {
            if (state.gridFullscreen && state.maximizedPaneId) {
                const maxPane = state.panes.find(p => p && p.id === state.maximizedPaneId);
                const symLabel = maxPane ? (maxPane.label || maxPane.ocSymbol || '') : '';
                fsTitle.textContent = symLabel ? `${symLabel} — Full Screen (Double-click for 2×2 Grid)` : tr(titleKeyMap.single);
            } else {
                const titleKey = titleKeyMap[mode];
                fsTitle.setAttribute('data-i18n', titleKey);
                fsTitle.textContent = tr(titleKey);
            }
        }
    }

    function toggleGridFullscreen(forceState, opts = {}) {
        const next = typeof forceState === 'boolean' ? forceState : !state.gridFullscreen;
        state.gridFullscreen = next;
        if (!next || !opts.preserveMaximized) {
            state.maximizedPaneId = null;
        }
        if (!next) {
            state.wasGridFsBeforeDblClick = false;
        }

        if (!next && window.__aioReturnToNotificationOnExit) {
            window.__aioReturnToNotificationOnExit = false;
            window.__aidReturnToListOnExit = false;
            const tabNotif = document.getElementById('tab-notification-msg');
            if (tabNotif) tabNotif.click();
        } else if (!next && window.__aidReturnToListOnExit) {
            window.__aidReturnToListOnExit = false;
            const tabList = document.getElementById('tab-ai-digital-list');
            if (tabList) tabList.click();
        }

        if (typeof document !== 'undefined') {
            document.body.classList.toggle(bodyFsClass, next);
            const fsBar = document.getElementById(elId('grid-fs-bar'));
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

        // Keep Option Chain collapsed in multi-screen & cascade; in single mode keep user's choice (OFF by default)
        if (mode === 'grid' || mode === 'cascade') {
            state.showOptionChain = false;
        }
        syncOptionChainDrawerState();

        // Auto-populate Grid (2x2) with Sensex (Top-Left), Nifty 50 (Top-Right), Silver Mini (Bottom-Left), Gold Mini (Bottom-Right)
        const stage = document.getElementById(elId('workspace-stage'));
        const gridDefaultSyms = window.RfAiChartsEngine?.GRID_DEFAULT_SYMBOLS || ['SENSEX', 'NIFTY', 'SILVERM', 'GOLDM'];
        const presets = ['SENSEX', 'NIFTY', 'SILVERM', 'GOLDM', 'BANKNIFTY', 'SILVER', 'GOLD', 'RELIANCE'];

        if (mode === 'grid' && !state.gridInitializedOnce && state.panes.length < 4) {
            state.gridInitializedOnce = true;
            const pool = [...state.panes];
            const ordered = [];
            for (let i = 0; i < gridDefaultSyms.length; i++) {
                const targetSym = gridDefaultSyms[i];
                const matchIdx = pool.findIndex(p => p && p.ocSymbol === targetSym);
                if (matchIdx >= 0) {
                    ordered.push(pool.splice(matchIdx, 1)[0]);
                } else {
                    ordered.push(null);
                }
            }
            // Remove leftover single/split panes that are not part of the 4-card default quad
            for (let j = 0; j < pool.length; j++) {
                const extra = pool[j];
                if (!extra) continue;
                destroyPaneChart(extra);
                state.pinnedOptionByPane.delete(extra.id);
                try { extra.el?.remove(); } catch (_) {}
            }
            for (let i = 0; i < gridDefaultSyms.length; i++) {
                if (!ordered[i]) {
                    ordered[i] = createPane(gridDefaultSyms[i], '5m');
                }
            }
            state.panes = ordered;
            if (stage) {
                ordered.forEach((p, idx) => {
                    if (!p) return;
                    p.slotIndex = idx;
                    if (p.el) stage.appendChild(p.el);
                });
            }
            if (!ordered.some(p => p && p.id === state.activePaneId) && ordered[0]) {
                focusPane(ordered[0]);
            }
            ordered.forEach(p => {
                if (p && p.candles.length === 0 && !p.loading) {
                    loadPaneData(p, true);
                    ensurePaneOptionChain(p);
                }
            });
        } else {
            if (mode === 'grid') state.gridInitializedOnce = true;
            const desiredMin = mode === 'single' ? 1 : (mode === 'split' ? 2 : 4);
            while (state.panes.length < desiredMin) {
                const used = new Set(state.panes.map(p => p.ocSymbol));
                const nextSym = presets.find(s => !used.has(s)) || presets[state.panes.length % presets.length];
                createPane(nextSym, '5m');
            }
        }

        scopeQueryAll('.aic-layout-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.aicLayout === mode);
        });
        const arrangeBtn = document.getElementById(elId('arrange-cascade-btn'));
        if (arrangeBtn) arrangeBtn.classList.toggle('hidden', mode !== 'cascade');
        updateFullscreenUiLabels();

        applyLayoutGeometry();
        if (mode === 'cascade') {
            requestAnimationFrame(() => arrangeCascadeWindows());
        }
    }

    function applyLayoutGeometry() {
        const stage = document.getElementById(elId('workspace-stage'));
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
        const body = document.getElementById(elId('main-grid'));
        const btn = document.getElementById(elId('toggle-oc-btn'));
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
            pane.marketState = String(streamItem?.marketState || data.marketState || pane.marketState || '').toUpperCase();
            if (pane.marketState) state.marketStatesBySym[pane.chartSymbol] = pane.marketState;
            pane.lastTickAt = Date.now();

            if (loadEl) loadEl.classList.add('hidden');
            preStampPaneClosedCandles(pane);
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

        // Track & lock live bar ATM CE/PE OHLC monotonically without altering already closed candle stamps
        if (typeof Engine.resolveStampedCandleAtmOptionOhlc === 'function') {
            const chainData = getPaneOptionChainData(pane);
            const ctx = getPaneCandleStampContext(pane, chainData);
            if (ctx) {
                if (merged.rolledNewBar && pane.candles.length >= 2) {
                    const prevClosedBar = pane.candles[pane.candles.length - 2];
                    if (prevClosedBar) {
                        Engine.resolveStampedCandleAtmOptionOhlc({
                            bar: prevClosedBar,
                            barTimeSec: prevClosedBar.time,
                            stampMap: ctx.map,
                            stampStorageKey: ctx.key,
                            ocData: chainData,
                            chartSymbol: pane.chartSymbol,
                            liveSpot: livePrice,
                            ocSymbol: pane.ocSymbol,
                            isClosedBar: true,
                            persist: true
                        });
                    }
                }
                Engine.resolveStampedCandleAtmOptionOhlc({
                    bar,
                    barTimeSec: bar.time,
                    stampMap: ctx.map,
                    stampStorageKey: ctx.key,
                    ocData: chainData,
                    chartSymbol: pane.chartSymbol,
                    liveSpot: livePrice,
                    ocSymbol: pane.ocSymbol,
                    isClosedBar: String(tickData?.marketState || pane.marketState || '').toUpperCase() === 'CLOSED',
                    persist: false
                });
            }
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
            const hasPriceOverlay = isDigital
                ? (paneIndFlags.vwap || paneIndFlags.ema921 || paneIndFlags.squeeze || paneIndFlags.adxRsi)
                : (paneIndFlags.emaCross || paneIndFlags.supertrend || paneIndFlags.vwap || paneIndFlags.bb || paneIndFlags.pivot);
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
        const ocSpotEl = document.getElementById(elId('oc-spot'));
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
            if (item.marketState) {
                pane.marketState = String(item.marketState).toUpperCase();
                state.marketStatesBySym[pane.chartSymbol] = pane.marketState;
            }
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
        const Engine = isDigital ? window.RfAiDigitalEngine : window.RfAiChartsEngine;
        if (!LWC || !Engine || !pane.chartHost || pane.candles.length === 0) return;

        const decimals = getDecimalsForChart(pane.chartSymbol);
        const minMove = decimals === 0 ? 1 : (decimals === 3 ? 0.001 : 0.01);
        const analysis = isDigital
            ? Engine.generateAiDigitalSignals(pane.candles, {
                symbol: pane.chartSymbol,
                interval: pane.interval,
                minProfitPts: state.minProfitPts,
                maxProfitPts: state.maxProfitPts,
                decimals,
                livePrice: pane.livePrice,
                excludeLastBar: true
            })
            : Engine.generateAiChartSignals(pane.candles, {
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
                    background: { type: LWC.ColorType.Solid, color: light ? '#ffffff' : '#0B0F19' },
                    textColor: light ? '#64748b' : '#94a3b8',
                    fontFamily: "'JetBrains Mono', 'Plus Jakarta Sans', monospace",
                    fontSize: 11,
                    panes: {
                        separatorColor: light ? 'rgba(15,23,42,0.12)' : '#1E293B',
                        enableResize: true
                    }
                },
                grid: {
                    vertLines: { color: light ? 'rgba(15,23,42,0.06)' : 'rgba(148,163,184,0.06)' },
                    horzLines: { color: light ? 'rgba(15,23,42,0.06)' : 'rgba(148,163,184,0.06)' }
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
                upColor: '#10B981',
                downColor: '#EF4444',
                wickUpColor: '#10B981',
                wickDownColor: '#EF4444',
                borderVisible: false,
                priceFormat: { type: 'price', precision: decimals, minMove }
            }, 0);

            const paneFlags = getEffectivePaneIndicators(pane);

            // Indicator Overlays (Strict 5 Strategy Indicators in AI DIGITAL vs Optional Indicators in AI Charts)
            let createdSeries = { candles: candleSeries, volume: null };
            if (isDigital) {
                const vwapSeries = chart.addSeries(LWC.LineSeries, {
                    color: light ? '#d97706' : '#facc15',
                    lineWidth: 2,
                    priceLineVisible: false,
                    lastValueVisible: false,
                    crosshairMarkerVisible: false,
                    visible: Boolean(paneFlags.vwap)
                }, 0);
                const ema9Series = chart.addSeries(LWC.LineSeries, {
                    color: '#22d3ee',
                    lineWidth: 2,
                    priceLineVisible: false,
                    lastValueVisible: false,
                    crosshairMarkerVisible: false,
                    visible: Boolean(paneFlags.ema921)
                }, 0);
                const ema21Series = chart.addSeries(LWC.LineSeries, {
                    color: '#c084fc',
                    lineWidth: 2,
                    priceLineVisible: false,
                    lastValueVisible: false,
                    crosshairMarkerVisible: false,
                    visible: Boolean(paneFlags.ema921)
                }, 0);
                const bbUpperSeries = chart.addSeries(LWC.LineSeries, {
                    color: light ? '#0284c7' : '#38bdf8',
                    lineWidth: 1.5,
                    priceLineVisible: false,
                    lastValueVisible: false,
                    crosshairMarkerVisible: false,
                    visible: Boolean(paneFlags.squeeze)
                }, 0);
                const bbMiddleSeries = chart.addSeries(LWC.LineSeries, {
                    color: '#f59e0b',
                    lineWidth: 1,
                    lineStyle: LWC.LineStyle.Dashed,
                    priceLineVisible: false,
                    lastValueVisible: false,
                    crosshairMarkerVisible: false,
                    visible: Boolean(paneFlags.squeeze)
                }, 0);
                const bbLowerSeries = chart.addSeries(LWC.LineSeries, {
                    color: light ? '#0284c7' : '#38bdf8',
                    lineWidth: 1.5,
                    priceLineVisible: false,
                    lastValueVisible: false,
                    crosshairMarkerVisible: false,
                    visible: Boolean(paneFlags.squeeze)
                }, 0);
                const kcUpperSeries = chart.addSeries(LWC.LineSeries, {
                    color: '#f472b6',
                    lineWidth: 1.5,
                    lineStyle: LWC.LineStyle.Dotted,
                    priceLineVisible: false,
                    lastValueVisible: false,
                    crosshairMarkerVisible: false,
                    visible: Boolean(paneFlags.squeeze)
                }, 0);
                const kcLowerSeries = chart.addSeries(LWC.LineSeries, {
                    color: '#f472b6',
                    lineWidth: 1.5,
                    lineStyle: LWC.LineStyle.Dotted,
                    priceLineVisible: false,
                    lastValueVisible: false,
                    crosshairMarkerVisible: false,
                    visible: Boolean(paneFlags.squeeze)
                }, 0);
                createdSeries = {
                    candles: candleSeries,
                    vwap: vwapSeries,
                    ema9: ema9Series,
                    ema21: ema21Series,
                    bbUpper: bbUpperSeries,
                    bbMiddle: bbMiddleSeries,
                    bbLower: bbLowerSeries,
                    kcUpper: kcUpperSeries,
                    kcLower: kcLowerSeries,
                    adx: null,
                    rsi: null,
                    volume: null
                };
            } else {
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
                createdSeries = {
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
            }

            const overlayLayer = document.createElement('div');
            overlayLayer.className = 'rf-ai-win-layer';
            pane.chartHost.appendChild(overlayLayer);

            const ohlcHud = document.createElement('div');
            ohlcHud.className = 'aic-ohlc-hud';
            ohlcHud.setAttribute('aria-live', 'off');
            pane.chartHost.appendChild(ohlcHud);

            pane.chart = chart;
            pane.volPane = null;
            pane.adxRsiPane = null;
            pane.series = createdSeries;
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
                pane.lastHudRenderKey = '';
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

    function getPaneCandleStampContext(pane, ocData) {
        const Engine = window.RfAiChartsEngine;
        if (!pane || !Engine || typeof Engine.buildCandleOptStampCacheKey !== 'function') return null;
        const exp = String(ocData?.expiry || ocData?.activeExpiry || pane.ocSyncedExpiry || pane.expiry || '').trim();
        const key = Engine.buildCandleOptStampCacheKey({
            chartSymbol: pane.chartSymbol,
            interval: pane.interval,
            expiry: exp
        });
        if (!pane.stampedCandleOptByTime || pane.stampedCandleOptKey !== key) {
            pane.stampedCandleOptKey = key;
            pane.stampedCandleOptByTime = Engine.loadCandleOptionStampMap(key);
        }
        return { key, map: pane.stampedCandleOptByTime };
    }

    function preStampPaneClosedCandles(pane, ocData = null) {
        const Engine = window.RfAiChartsEngine;
        if (!pane || !Engine || typeof Engine.resolveStampedCandleAtmOptionOhlc !== 'function') return;
        const bars = Array.isArray(pane.candles) ? pane.candles : [];
        if (bars.length === 0) return;
        const chainData = ocData || getPaneOptionChainData(pane);
        const ctx = getPaneCandleStampContext(pane, chainData);
        if (!ctx) return;
        const lastBar = bars[bars.length - 1];
        const lastBarTime = Number(lastBar?.time);
        const mState = String(pane.marketState || state.marketStatesBySym?.[pane.chartSymbol] || '').toUpperCase();
        const isMarketClosed = mState === 'CLOSED';
        const liveSpot = (Number.isFinite(Number(pane.livePrice)) && Number(pane.livePrice) > 0)
            ? Number(pane.livePrice)
            : Number(lastBar?.close);
        let didAny = false;
        for (let i = 0; i < bars.length; i++) {
            const b = bars[i];
            const bTime = Number(b?.time);
            const isClosedBar = isMarketClosed || (Number.isFinite(lastBarTime) && bTime < lastBarTime);
            const res = Engine.resolveStampedCandleAtmOptionOhlc({
                bar: b,
                barTimeSec: bTime,
                stampMap: ctx.map,
                stampStorageKey: ctx.key,
                ocData: chainData,
                chartSymbol: pane.chartSymbol,
                liveSpot,
                ocSymbol: pane.ocSymbol,
                isClosedBar,
                persist: false
            });
            if (res && res.didStamp) didAny = true;
        }
        if (didAny && typeof Engine.saveCandleOptionStampMap === 'function') {
            Engine.saveCandleOptionStampMap(ctx.key, ctx.map);
        }
    }

    function updatePaneOhlcHud(pane, param) {
        const hud = pane?.ohlcHud;
        if (!hud) return;
        if (!param || !param.time || !param.point || param.point.x < 0 || param.point.y < 0) {
            hud.classList.remove('is-visible');
            pane.lastHudRenderKey = '';
            return;
        }
        const seriesBar = param.seriesData && pane.series?.candles ? param.seriesData.get(pane.series.candles) : null;
        const tSec = typeof param.time === 'number' ? param.time : Number(param.time);
        const storedBar = Number.isFinite(tSec) && pane.candleByTime ? pane.candleByTime.get(tSec) : null;
        const bar = storedBar || (
            (seriesBar && Number.isFinite(Number(seriesBar.open)) && Number.isFinite(Number(seriesBar.close)))
                ? seriesBar
                : null
        );

        if (!bar || !Number.isFinite(Number(bar.open)) || !Number.isFinite(Number(bar.high)) || !Number.isFinite(Number(bar.low)) || !Number.isFinite(Number(bar.close))) {
            hud.classList.remove('is-visible');
            pane.lastHudRenderKey = '';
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

        const Engine = window.RfAiChartsEngine;
        let atmOhlc = null;
        if (Engine && (typeof Engine.resolveStampedCandleAtmOptionOhlc === 'function' || typeof Engine.computeCandleAtmOptionOhlc === 'function')) {
            const ocData = getPaneOptionChainData(pane);
            const lastBar = Array.isArray(pane.candles) && pane.candles.length ? pane.candles[pane.candles.length - 1] : null;
            const mState = String(pane.marketState || state.marketStatesBySym?.[pane.chartSymbol] || '').toUpperCase();
            const isClosedBar = mState === 'CLOSED' || !lastBar || tSec < Number(lastBar.time);
            const liveSpot = (Number.isFinite(Number(pane.livePrice)) && Number(pane.livePrice) > 0)
                ? Number(pane.livePrice)
                : (lastBar ? Number(lastBar.close) : null);

            if (typeof Engine.resolveStampedCandleAtmOptionOhlc === 'function') {
                const ctx = getPaneCandleStampContext(pane, ocData);
                const resolved = Engine.resolveStampedCandleAtmOptionOhlc({
                    bar: { open: o, high: h, low: l, close: c },
                    barTimeSec: tSec,
                    stampMap: ctx?.map || null,
                    stampStorageKey: ctx?.key || '',
                    ocData,
                    chartSymbol: pane.chartSymbol,
                    liveSpot,
                    ocSymbol: pane.ocSymbol,
                    isClosedBar,
                    persist: isClosedBar
                });
                atmOhlc = resolved?.stampedOhlc || null;
            } else {
                atmOhlc = Engine.computeCandleAtmOptionOhlc(
                    { open: o, high: h, low: l, close: c },
                    ocData,
                    pane.chartSymbol,
                    liveSpot,
                    pane.ocSymbol
                );
            }
        }

        const renderKey = `${tSec}|${o}|${h}|${l}|${c}|${atmOhlc ? `${atmOhlc.atmStrike}|${atmOhlc.ce.open}|${atmOhlc.ce.high}|${atmOhlc.ce.low}|${atmOhlc.ce.close}|${atmOhlc.pe.open}|${atmOhlc.pe.high}|${atmOhlc.pe.low}|${atmOhlc.pe.close}` : 'noopt'}`;
        if (pane.lastHudRenderKey === renderKey && hud.classList.contains('is-visible')) {
            return;
        }
        pane.lastHudRenderKey = renderKey;

        let atmOptHtml = '';
        if (atmOhlc && atmOhlc.ce && atmOhlc.pe) {
            const od = atmOhlc.optDecimals;
            const ceCls = atmOhlc.ce.diff >= 0 ? 'is-up' : 'is-down';
            const peCls = atmOhlc.pe.diff >= 0 ? 'is-up' : 'is-down';
            const ceSign = atmOhlc.ce.diff >= 0 ? '+' : '';
            const peSign = atmOhlc.pe.diff >= 0 ? '+' : '';
            const expTag = atmOhlc.expiryTag ? `<span class="aic-ohlc-exp-badge">${escapeHtml(atmOhlc.expiryTag)}</span>` : '';
            atmOptHtml = `
                <div class="aic-ohlc-opt-block">
                    <div class="aic-ohlc-opt-row is-ce">
                        <span class="aic-ohlc-opt-tag is-ce">ATM ${escapeHtml(atmOhlc.strikeFormatted)} CE</span>
                        <span class="aic-ohlc-item"><em>O</em><strong>₹${fmtNum(atmOhlc.ce.open, od)}</strong></span>
                        <span class="aic-ohlc-item"><em>H</em><strong>₹${fmtNum(atmOhlc.ce.high, od)}</strong></span>
                        <span class="aic-ohlc-item"><em>L</em><strong>₹${fmtNum(atmOhlc.ce.low, od)}</strong></span>
                        <span class="aic-ohlc-item"><em>C</em><strong class="${ceCls}">₹${fmtNum(atmOhlc.ce.close, od)}</strong></span>
                        <span class="aic-ohlc-chg ${ceCls}">${ceSign}${fmtNum(atmOhlc.ce.diff, od)}</span>
                        ${expTag}
                    </div>
                    <div class="aic-ohlc-opt-row is-pe">
                        <span class="aic-ohlc-opt-tag is-pe">ATM ${escapeHtml(atmOhlc.strikeFormatted)} PE</span>
                        <span class="aic-ohlc-item"><em>O</em><strong>₹${fmtNum(atmOhlc.pe.open, od)}</strong></span>
                        <span class="aic-ohlc-item"><em>H</em><strong>₹${fmtNum(atmOhlc.pe.high, od)}</strong></span>
                        <span class="aic-ohlc-item"><em>L</em><strong>₹${fmtNum(atmOhlc.pe.low, od)}</strong></span>
                        <span class="aic-ohlc-item"><em>C</em><strong class="${peCls}">₹${fmtNum(atmOhlc.pe.close, od)}</strong></span>
                        <span class="aic-ohlc-chg ${peCls}">${peSign}${fmtNum(atmOhlc.pe.diff, od)}</span>
                    </div>
                </div>
            `;
        }

        hud.innerHTML = `
            <div class="aic-ohlc-spot-row">
                <span class="aic-ohlc-time">${escapeHtml(timeStr)}</span>
                <span class="aic-ohlc-item"><em>O</em><strong>${fmtNum(o, decimals)}</strong></span>
                <span class="aic-ohlc-item"><em>H</em><strong>${fmtNum(h, decimals)}</strong></span>
                <span class="aic-ohlc-item"><em>L</em><strong>${fmtNum(l, decimals)}</strong></span>
                <span class="aic-ohlc-item"><em>C</em><strong class="${upCls}">${fmtNum(c, decimals)}</strong></span>
                <span class="aic-ohlc-chg ${upCls}">${sign}${fmtNum(diff, decimals)} <span class="aic-ohlc-pct">(${sign}${pct.toFixed(2)}%)</span></span>
            </div>
            ${atmOptHtml}
        `;
        hud.classList.add('is-visible');
    }

    function syncPaneOptionalOverlays(pane, analysis = null) {
        const LWC = window.LightweightCharts;
        const Engine = isDigital ? window.RfAiDigitalEngine : window.RfAiChartsEngine;
        if (!LWC || !Engine || !pane || !pane.chart || !pane.series || !Array.isArray(pane.candles) || pane.candles.length === 0) {
            return;
        }

        const flags = getEffectivePaneIndicators(pane);
        const data = isDigital
            ? (typeof Engine.buildDigitalIndicatorSeriesData === 'function'
                ? Engine.buildDigitalIndicatorSeriesData(pane.candles, analysis?.indicators || null, flags)
                : null)
            : (typeof Engine.buildOptionalIndicatorSeriesData === 'function'
                ? Engine.buildOptionalIndicatorSeriesData(pane.candles, analysis?.indicators || null, flags)
                : null);
        if (!data) return;

        const applyLine = (series, visible, points) => {
            if (!series) return;
            try {
                series.applyOptions({ visible: Boolean(visible) });
                series.setData(visible ? points : []);
            } catch (_) {}
        };

        let subPaneToggled = false;
        const removeSubPaneSafely = (targetPaneObj) => {
            if (!targetPaneObj || typeof pane.chart.removePane !== 'function') return;
            try {
                const panes = typeof pane.chart.panes === 'function' ? pane.chart.panes() : [];
                const idx = panes.indexOf(targetPaneObj);
                if (idx > 0) pane.chart.removePane(idx);
            } catch (_) {}
        };

        if (isDigital) {
            applyLine(pane.series.vwap, flags.vwap, data.vwap);
            applyLine(pane.series.ema9, flags.ema921, data.ema9);
            applyLine(pane.series.ema21, flags.ema921, data.ema21);
            applyLine(pane.series.bbUpper, flags.squeeze, data.bbUpper);
            applyLine(pane.series.bbMiddle, flags.squeeze, data.bbMiddle);
            applyLine(pane.series.bbLower, flags.squeeze, data.bbLower);
            applyLine(pane.series.kcUpper, flags.squeeze, data.kcUpper);
            applyLine(pane.series.kcLower, flags.squeeze, data.kcLower);

            // Dynamic ADX(14) + RSI(14) oscillator sub-pane
            const wantOscPane = Boolean(flags.adxRsi);
            if (wantOscPane && !pane.adxRsiPane) {
                try {
                    const oscPane = pane.chart.addPane();
                    const ch = pane.chartHost ? Math.max(260, pane.chartHost.clientHeight || 380) : 380;
                    try { oscPane.setHeight(Math.max(54, Math.round(ch * 0.16))); } catch (_) {}
                    const adxSeries = oscPane.addSeries(LWC.LineSeries, {
                        color: '#fbbf24',
                        lineWidth: 2,
                        priceLineVisible: false,
                        lastValueVisible: true,
                        title: 'ADX'
                    });
                    const rsiSeries = oscPane.addSeries(LWC.LineSeries, {
                        color: '#a855f7',
                        lineWidth: 1.5,
                        priceLineVisible: false,
                        lastValueVisible: true,
                        title: 'RSI'
                    });
                    try {
                        adxSeries.createPriceLine({ price: 22, color: 'rgba(251,191,36,0.55)', lineWidth: 1, lineStyle: LWC.LineStyle.Dashed, axisLabelVisible: false, title: 'ADX 22' });
                        rsiSeries.createPriceLine({ price: 60, color: 'rgba(34,197,94,0.45)', lineWidth: 1, lineStyle: LWC.LineStyle.Dotted, axisLabelVisible: false, title: '60' });
                        rsiSeries.createPriceLine({ price: 40, color: 'rgba(239,68,68,0.45)', lineWidth: 1, lineStyle: LWC.LineStyle.Dotted, axisLabelVisible: false, title: '40' });
                    } catch (_) {}
                    pane.series.adx = adxSeries;
                    pane.series.rsi = rsiSeries;
                    pane.adxRsiPane = oscPane;
                    subPaneToggled = true;
                } catch (_) {}
            } else if (!wantOscPane && pane.adxRsiPane) {
                try {
                    const prevRange = pane.chart.timeScale().getVisibleLogicalRange();
                    try { if (pane.series.adx) pane.chart.removeSeries(pane.series.adx); } catch (_) {}
                    try { if (pane.series.rsi) pane.chart.removeSeries(pane.series.rsi); } catch (_) {}
                    removeSubPaneSafely(pane.adxRsiPane);
                    pane.series.adx = null;
                    pane.series.rsi = null;
                    pane.adxRsiPane = null;
                    subPaneToggled = true;
                    if (prevRange) {
                        try { pane.chart.timeScale().setVisibleLogicalRange(prevRange); } catch (_) {}
                    }
                } catch (_) {}
            }
            if (wantOscPane && pane.series.adx && pane.series.rsi) {
                try {
                    pane.series.adx.setData(data.adx);
                    pane.series.rsi.setData(data.rsi);
                } catch (_) {}
            }
        } else {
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
        }

        // Dynamic Volume sub-pane (created ONLY when Volume is ON; cleanly removed when OFF so candles get full height)
        const hasVol = pane.candles.some(c => Number(c.volume) > 0);
        const wantVolPane = Boolean(flags.volume && hasVol);

        if (wantVolPane && !pane.series.volume) {
            try {
                const volPane = pane.chart.addPane();
                const ch = pane.chartHost ? Math.max(260, pane.chartHost.clientHeight || 380) : 380;
                try { volPane.setHeight(Math.max(44, Math.round(ch * 0.14))); } catch (_) {}
                pane.series.volume = volPane.addSeries(LWC.HistogramSeries, {
                    priceFormat: { type: 'volume' },
                    priceLineVisible: false,
                    lastValueVisible: false
                });
                pane.volPane = volPane;
                subPaneToggled = true;
            } catch (_) {}
        } else if (!wantVolPane && pane.series.volume) {
            try {
                const prevRange = pane.chart.timeScale().getVisibleLogicalRange();
                try { pane.chart.removeSeries(pane.series.volume); } catch (_) {}
                removeSubPaneSafely(pane.volPane);
                pane.series.volume = null;
                pane.volPane = null;
                subPaneToggled = true;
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

        if (subPaneToggled) {
            requestAnimationFrame(() => schedulePaneOverlayReposition(pane));
        }
    }

    function syncOptionalIndicatorControlsUi() {
        scopeQueryAll('.aic-ind-toggle[data-aic-ind]').forEach(cb => {
            const key = cb.dataset.aicInd;
            const enabled = Boolean(state.indicators[key]);
            cb.checked = enabled;
            const wrap = cb.closest('.aic-ind-toggle-chip');
            if (wrap) wrap.classList.toggle('is-active', enabled);
        });
        const allOn = OPTIONAL_IND_KEYS.every(k => Boolean(state.indicators[k]));
        [elId('ind-toggle-all-btn'), elId('fs-toggle-all-btn')].forEach(btnId => {
            const allBtn = document.getElementById(btnId);
            if (!allBtn) return;
            allBtn.classList.toggle('is-clear', allOn);
            allBtn.dataset.i18n = allOn ? 'aic_ind_all_off' : 'aic_ind_all_on';
            allBtn.textContent = tr(allOn ? 'aic_ind_all_off' : 'aic_ind_all_on');
        });
        [elId('ind-my-picks-btn'), elId('fs-my-picks-btn')].forEach(btnId => {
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
        const gateEl = pane.el.querySelector('.aid-gate-strip');

        if (masterEl) {
            masterEl.textContent = isDigital
                ? `AI DIGITAL (${pane.interval.toUpperCase()}): ${bias.strengthTier}`
                : `AI Expert (${pane.interval.toUpperCase()}): ${bias.strengthTier}`;
            masterEl.className = 'aic-ind-chip is-ai-master ' +
                (bias.direction === 'BUY' ? 'is-bull' : (bias.direction === 'SELL' ? 'is-bear' : 'is-neutral'));
        }
        if (isDigital && gateEl && analysis.snapshot) {
            const sn = analysis.snapshot;
            const adxTxt = sn.adx !== null ? `ADX ${sn.adx}${sn.adxRising ? '↑' : ''}` : 'ADX --';
            const rsiTxt = sn.rsi !== null ? `RSI ${sn.rsi}` : 'RSI --';
            const sqzTxt = sn.squeezeState === 'UP' ? 'SQZ↑' : (sn.squeezeState === 'DOWN' ? 'SQZ↓' : (sn.squeezeState === 'SQUEEZE' ? 'SQZ ON' : 'SQZ'));
            const extraTxt = sn.volSpikeRequired
                ? (sn.volRatio !== null ? `Vol ${sn.volRatio}x(≥1.5x)` : 'Vol≥1.5x')
                : (sn.isIndex ? 'ATR SL' : '');
            gateEl.textContent = `VWAP ${sn.vwapBias} · EMA ${sn.emaBias} · ${sqzTxt} · ${adxTxt} · ${rsiTxt}${extraTxt ? ' · ' + extraTxt : ''}`;
            gateEl.className = 'aic-ind-chip aid-gate-strip ' + (sn.allPassed ? 'is-pass' : '');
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
                const emptyKey = isDigital ? 'aid_ledger_empty' : 'aic_ledger_empty';
                ledger.innerHTML = `<span class="aic-ledger-empty">${escapeHtml(tr(emptyKey, { min: bandMin, max: bandMax }))}</span>`;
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
    function createAiSignalCardElement(pane, sig, decimals, precomputedPlan = null) {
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

        const plan = precomputedPlan || getSignalOptionPlan(pane, sig);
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
        const sigDateStr = (() => {
            const t = Number(sig.signalTime);
            if (!Number.isFinite(t) || t <= 0) return '';
            const ms = t > 1e12 ? t : t * 1000;
            try {
                return new Date(ms).toLocaleDateString('en-IN', {
                    timeZone: 'Asia/Kolkata',
                    day: '2-digit',
                    month: 'short'
                }).toUpperCase();
            } catch (_) { return ''; }
        })();
        const sigDateTimeDisplay = sigDateStr ? `${sigDateStr} · ${sigTimeStr}` : sigTimeStr;

        const arrowSvg = isBuy
            ? `<svg class="rf-ai-dir-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3L21 14H15.5V21H8.5V14H3L12 3Z" fill="currentColor"/></svg>`
            : `<svg class="rf-ai-dir-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21L3 10H8.5V3H15.5V10H21L12 21Z" fill="currentColor"/></svg>`;

        const sigIdStr = String(sig.id || '');
        const aicMasterId = sigIdStr.startsWith('AIC_') ? sigIdStr : `AIC_${sigIdStr}`;
        const isMasterCard = Boolean(
            sig.isMasterCall ||
            (window.__aidMasterCallIds && (
                window.__aidMasterCallIds.has(sigIdStr) ||
                (!isDigital && window.__aidMasterCallIds.has(aicMasterId))
            ))
        );
        if (isMasterCard) {
            card.classList.add('is-master-call');
        }
        const masterChipHtml = isMasterCard
            ? `<span class="rf-ai-master-chip" title="Master Call — Highest Profit Point Potential & AI Charts All-Indicators Confluence">★ MASTER CALL</span>`
            : '';
        const possVal = Number.isFinite(Number(sig.possibilityPct)) ? Math.round(Number(sig.possibilityPct)) : (sig.strengthScore || sig.confidence || 75);
        const fallbackSym = String(pane.ocSymbol || pane.chartSymbol || '').replace(/\.NS$/i, '').toUpperCase();

        const optBarHtml = plan
            ? `<div class="rf-ai-win-optbar">` +
                `<span class="rf-ai-opt-tag ${isBuy ? 'is-ce' : 'is-pe'}">${escapeHtml(isBuy ? tr('aic_sig_atm_call') : tr('aic_sig_atm_put'))}${plan.expiryTag ? `<em class="rf-ai-opt-exp">${escapeHtml(plan.expiryTag)}</em>` : ''}</span>` +
                `<strong class="rf-ai-opt-contract">${escapeHtml(plan.contractLabel)}</strong>` +
                `${masterChipHtml}` +
              `</div>`
            : `<div class="rf-ai-win-optbar"><span class="rf-ai-opt-tag ${isBuy ? 'is-ce' : 'is-pe'}">${escapeHtml(isBuy ? 'CE' : 'PE')}</span><strong class="rf-ai-opt-contract">${escapeHtml(fallbackSym)}</strong>${masterChipHtml}</div>`;

        const fmtWinRounded = (v) => {
            const n = Number(v);
            return Number.isFinite(n) ? fmtNum(Math.round(n), 2) : fmtNum(v, pDec);
        };
        const inner = document.createElement('div');
        inner.className = 'rf-ai-win-inner';
        inner.innerHTML = `
            <div class="rf-ai-win-head">
                <span class="rf-ai-win-dir">
                    <span class="rf-ai-dir-arrow ${isBuy ? 'is-buy' : 'is-sell'}" data-arrow-dir="${isBuy ? 'up' : 'down'}" aria-hidden="true">${arrowSvg}</span>
                    <span class="rf-ai-win-title">${escapeHtml(tierLabel)}</span>
                </span>
                <span class="rf-ai-win-head-meta">
                    <span class="rf-ai-win-time" title="${escapeHtml(tr('aic_sig_time'))}">${escapeHtml(sigDateTimeDisplay)}</span>
                    <span class="rf-ai-win-status" title="Target Possibility (%)">${possVal}%</span>
                </span>
            </div>
            ${optBarHtml}
            <div class="rf-ai-win-sec is-entry-sec rf-ai-win-pair-flex">
                <div class="rf-ai-win-row is-entry"><span>${escapeHtml(tr('aic_sig_entry_price'))}:</span><strong class="rf-entry-inline">${pfx}${fmtWinRounded(entry)}${window.SamcoOrderBridge ? window.SamcoOrderBridge.renderTradeButtons({ symbol: fallbackSym, exchange: pane.exchange || (/(GOLD|SILVER|CRUDE|NATURAL|COPPER|ZINC)/i.test(fallbackSym) ? 'MCX' : (fallbackSym.includes('SENSEX') ? 'BFO' : 'NFO')), strike: plan?.atmStrike || plan?.strike || '', optionType: plan?.optType || (isBuy ? 'CE' : 'PE'), expiry: plan?.expiryTag || plan?.expiry || '', entry, sl: s1, target1: t1, target2: t2, liveLtp: plan?.liveAtmPrice || entry, lotSize: plan?.lotSize || 0, source: isDigital ? 'AI Digital' : 'AI Charts' }) : ''}</strong></div>
                <div class="rf-ai-win-row is-pts"><span>${escapeHtml(tr('aic_sig_pts_targeted'))}:</span><strong>${escapeHtml(ptsText)}</strong></div>
            </div>
            <div class="rf-ai-win-sec rf-ai-win-tgt-sl-grid">
                <div class="rf-ai-win-col is-tgt-col">
                    <div class="rf-ai-win-row is-target"><span>${escapeHtml(tr('aic_sig_tgt1'))}:</span><strong>${pfx}${fmtWinRounded(t1)}</strong></div>
                    <div class="rf-ai-win-row is-target"><span>${escapeHtml(tr('aic_sig_tgt2'))}:</span><strong>${pfx}${fmtWinRounded(t2)}</strong></div>
                </div>
                <div class="rf-ai-win-col is-sl-col">
                    <div class="rf-ai-win-row is-sl"><span>${escapeHtml(tr('aic_sig_sl1'))}:</span><strong>${pfx}${fmtWinRounded(s1)}</strong></div>
                    <div class="rf-ai-win-row is-sl"><span>${escapeHtml(tr('aic_sig_sl2'))}:</span><strong>${pfx}${fmtWinRounded(s2)}</strong></div>
                </div>
            </div>
            <div class="rf-ai-win-sec is-result-sec">
                <div class="rf-ai-win-row is-result"><span>${escapeHtml(tr('aic_sig_results'))}:</span><strong class="rf-ai-win-res-val">${escapeHtml(resultLabel)}</strong></div>
            </div>
        `;
        card.appendChild(inner);

        // Enable moving/dragging suggestion cards by clicking and dragging anywhere on the card
        card.addEventListener('pointerdown', (ev) => {
            if (ev.target.closest('select, button, input')) return;
            ev.stopPropagation();
            const startX = ev.clientX;
            const startY = ev.clientY;
            const currentTransform = card.style.transform;
            const match = currentTransform.match(/translate3d\(([-\d.]+)px,\s*([-\d.]+)px/);
            const initLeft = match ? parseFloat(match[1]) : card.offsetLeft;
            const initTop = match ? parseFloat(match[2]) : card.offsetTop;
            card.classList.add('is-dragging');

            const onMove = (mEv) => {
                const dx = mEv.clientX - startX;
                const dy = mEv.clientY - startY;
                const nextLeft = initLeft + dx;
                const nextTop = initTop + dy;
                card.style.transform = `translate3d(${Math.round(nextLeft)}px, ${Math.round(nextTop)}px, 0)`;
                if (!pane.customCardPosBySigId) pane.customCardPosBySigId = new Map();
                pane.customCardPosBySigId.set(sig.id, { left: nextLeft, top: nextTop });
                schedulePaneOverlayReposition(pane);
            };
            const onUp = () => {
                card.classList.remove('is-dragging');
                window.removeEventListener('pointermove', onMove);
                window.removeEventListener('pointerup', onUp);
            };
            window.addEventListener('pointermove', onMove);
            window.addEventListener('pointerup', onUp);
        });

        return card;
    }

    function syncPaneSignalWindowsDom(pane, signals, decimals) {
        if (!pane || !pane.overlayLayer) return;
        const list = Array.isArray(signals) ? signals : [];
        let visible = list.length > 60 ? list.slice(-60) : list;
        const lang = window.RfI18n?.getLang?.() || 'en';
        const ocVer = pane.ocReadyVersion || 0;

        const planBySigId = new Map();
        const sigHashParts = [];
        for (let i = 0; i < visible.length; i++) {
            const s = visible[i];
            const plan = getSignalOptionPlan(pane, s);
            if (plan) planBySigId.set(s.id, plan);
            const planKey = plan
                ? `${plan.contractLabel}|${plan.optEntry}|${plan.expiryTag || ''}|${plan.isLiveOc ? 1 : 0}`
                : 'noplan';
            sigHashParts.push(`${s.id}:${s.status}:${s.targetHitLevel || (s.tgt2Hit ? 2 : 0)}:${s.outcomeTime || ''}:${planKey}`);
        }
        const sigHash = `${lang}||e${aidLedgerResetEpoch}||tf${pane.interval || '5m'}||oc${ocVer}||${list.length}||` + sigHashParts.join('|');

        // Enrich AI Charts signals with live Possibility (%) & AI CHARTS indicator score for unified ledger parity
        // Note: generateAiChartSignals returns Object.freeze() signal objects — clone instead of mutating in place.
        const DigitalApi = window.RfAiDigitalEngine;
        if (!isDigital && visible.length > 0 && DigitalApi && typeof DigitalApi.computeSignalTargetPossibility === 'function' && pane.candles.length > 0) {
            const aiInd = typeof DigitalApi.computeAiChartsIndicatorArrays === 'function'
                ? DigitalApi.computeAiChartsIndicatorArrays(pane.candles)
                : null;
            const curSpot = (Number.isFinite(Number(pane.livePrice)) && Number(pane.livePrice) > 0)
                ? Number(pane.livePrice)
                : Number(pane.candles[pane.candles.length - 1]?.close || 0);
            visible = visible.map(s => {
                const conf = typeof DigitalApi.evaluateAiChartsConfluenceForSignal === 'function'
                    ? DigitalApi.evaluateAiChartsConfluenceForSignal(s, pane.candles, aiInd, curSpot)
                    : { score: 70, alignedCount: 5, totalCount: 8 };
                const pRes = DigitalApi.computeSignalTargetPossibility({
                    sig: s,
                    candles: pane.candles,
                    ind: null,
                    aiChartsConfluence: conf,
                    currentPrice: curSpot
                });
                return {
                    ...s,
                    possibilityPct: pRes.possibilityPct,
                    aiChartsScore: conf.score,
                    aiChartsAligned: conf.alignedCount,
                    aiChartsTotal: conf.totalCount
                };
            });
        }

        // Always keep AI DIGITAL LIST synced with BOTH AI DIGITAL and AI CHARTS Suggestion Windows
        if (visible.length > 0 && pane.lastLedgerSyncSig !== sigHash) {
            pane.lastLedgerSyncSig = sigHash;
            recordAiDigitalSignalsForLedger(
                pane.ocSymbol || pane.chartSymbol,
                visible,
                planBySigId,
                {
                    source: isDigital ? 'ai_digital' : 'ai_charts',
                    interval: pane.interval || '5m',
                    decimals,
                    silent: !pane.hasRecordedInitialLedger
                }
            );
            pane.hasRecordedInitialLedger = true;
        }

        if (pane.lastSignalSig === sigHash) {
            schedulePaneOverlayReposition(pane);
            if (pane.pendingFocusSignal) applyPendingFocusSignal(pane);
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

        const frag = document.createDocumentFragment();
        visible.forEach(s => {
            const el = createAiSignalCardElement(pane, s, decimals, planBySigId.get(s.id) || null);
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
        if (pane.pendingFocusSignal) {
            applyPendingFocusSignal(pane);
        }
    }

    function applyPendingFocusSignal(pane) {
        const req = pane?.pendingFocusSignal;
        if (!req || !pane.chart || !Array.isArray(pane.candles) || pane.candles.length === 0) return;
        if (Date.now() - (req.requestedAt || 0) > 15000) {
            pane.pendingFocusSignal = null;
            return;
        }
        const targetSigId = String(req.sigId || '').replace(/^AIC_/, '');
        const targetSec = Number(req.signalTimeSec) || 0;

        // Find matching signal record in this pane
        let matchedRec = null;
        const recs = Array.isArray(pane.signalRecords) ? pane.signalRecords : [];
        if (targetSigId) {
            matchedRec = recs.find(r => String(r?.sig?.id || '') === targetSigId) || null;
        }
        if (!matchedRec && targetSec > 0) {
            let bestDiff = Infinity;
            for (let i = 0; i < recs.length; i++) {
                const diff = Math.abs((Number(recs[i]?.sig?.signalTime) || 0) - targetSec);
                if (diff <= 300 && diff < bestDiff) {
                    bestDiff = diff;
                    matchedRec = recs[i];
                }
            }
        }

        const focusTime = Number(matchedRec?.sig?.signalTime) || targetSec;
        if (focusTime > 0) {
            let candleIdx = -1;
            let bestCandleDiff = Infinity;
            for (let i = 0; i < pane.candles.length; i++) {
                const d = Math.abs((Number(pane.candles[i]?.time) || 0) - focusTime);
                if (d < bestCandleDiff) {
                    bestCandleDiff = d;
                    candleIdx = i;
                }
            }
            if (candleIdx >= 0 && bestCandleDiff <= 1800) {
                try {
                    const total = pane.candles.length;
                    const from = Math.max(0, candleIdx - 30);
                    const to = Math.min(total + 6, Math.max(from + 65, candleIdx + 38));
                    pane.chart.timeScale().setVisibleLogicalRange({ from, to });
                } catch (_) {}
            }
        }

        if (matchedRec && matchedRec.el) {
            pane.overlayLayer?.querySelectorAll('.rf-ai-win-card.is-focused-sig').forEach(c => c.classList.remove('is-focused-sig'));
            matchedRec.el.classList.add('is-focused-sig');
            const focusedEl = matchedRec.el;
            setTimeout(() => focusedEl.classList.remove('is-focused-sig'), 4200);
            pane.pendingFocusSignal = null;
            schedulePaneOverlayReposition(pane);
        } else if (recs.length > 0 && focusTime > 0) {
            pane.pendingFocusSignal = null;
            schedulePaneOverlayReposition(pane);
        }
    }

    function focusSignalOnPane(pane, opts = {}) {
        if (!pane) return;
        const sigId = String(opts.sigId || '').trim();
        const signalTimeSec = Number(opts.signalTimeSec) || 0;
        if (!sigId && !signalTimeSec) return;
        pane.pendingFocusSignal = { sigId, signalTimeSec, requestedAt: Date.now() };
        applyPendingFocusSignal(pane);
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
        const light = isLightTheme();
        const halo = light ? 'rgba(248, 250, 252, 0.90)' : 'rgba(9, 15, 29, 0.84)';
        const badgeBg = light ? '#f8fafc' : '#0b1120';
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
            const arrowLen = 7.4;
            const arrowHalfW = 3.5;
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

            const isOutcome = c.role === 'outcome';
            const dashAttr = isOutcome ? ' stroke-dasharray="5 3"' : '';
            const roleClass = isOutcome ? ' is-outcome-leader' : ' is-entry-leader';
            const outerR = isOutcome ? 4.8 : 3.4;

            let badgeMarkup = '';
            if (isOutcome && c.tagLabel && dist >= 40) {
                const mx = (c.x1 + c.x2) / 2;
                const my = (c.y1 + c.y2) / 2;
                const tw = c.tagLabel.length > 2 ? 22 : 18;
                const bx = (mx - tw / 2).toFixed(1);
                const by = (my - 6.5).toFixed(1);
                badgeMarkup =
                    `<rect class="rf-leader-pill" x="${bx}" y="${by}" width="${tw}" height="13" rx="3.5" fill="${badgeBg}" stroke="${c.color}" stroke-width="1" />` +
                    `<text x="${mx.toFixed(1)}" y="${(my + 3).toFixed(1)}" text-anchor="middle" font-family="'JetBrains Mono', monospace" font-size="8.5" font-weight="800" fill="${c.color}">${escapeHtml(c.tagLabel)}</text>`;
            }

            out += `<g class="rf-leader-group${roleClass}"${sidAttr}>` +
                `<line class="rf-leader-halo" x1="${c.x1}" y1="${c.y1}" x2="${endX}" y2="${endY}" stroke="${halo}" stroke-width="3.4" stroke-linecap="round"${dashAttr} />` +
                `<line class="rf-leader-shaft" x1="${c.x1}" y1="${c.y1}" x2="${endX}" y2="${endY}" stroke="${c.color}" stroke-width="${isOutcome ? '1.7' : '1.5'}" stroke-opacity="0.96" stroke-linecap="round"${dashAttr} />` +
                `<polygon class="rf-leader-tip" points="${p1x},${p1y} ${p2x},${p2y} ${p3x},${p3y}" fill="${c.color}" stroke="${halo}" stroke-width="0.7" stroke-linejoin="round" />` +
                `<circle cx="${c.x1}" cy="${c.y1}" r="2.6" fill="${c.color}" stroke="${halo}" stroke-width="0.9" />` +
                `<circle cx="${p1x}" cy="${p1y}" r="${outerR}" fill="none" stroke="${c.color}" stroke-width="1.25" stroke-opacity="0.86" />` +
                (isOutcome ? `<circle cx="${p1x}" cy="${p1y}" r="2.1" fill="${c.color}" />` : '') +
                badgeMarkup +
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
            const customPos = pane.customCardPosBySigId?.get(s.id);
            const finalLeft = customPos ? customPos.left : placed.left;
            const finalTop = customPos ? customPos.top : placed.top;
            const scaleStr = placed.scale < 0.995 ? ` scale(${placed.scale})` : '';
            el.style.transformOrigin = placed.scale < 0.995 ? 'top left' : '';
            el.style.transform = `translate3d(${Math.round(finalLeft)}px, ${Math.round(finalTop)}px, 0)${scaleStr}`;
            if (el.firstElementChild && placed.transformOrigin) {
                el.firstElementChild.style.transformOrigin = placed.transformOrigin;
            }
            if (placed.isPinnedFallback) {
                el.dataset.pinnedFallback = '1';
            } else {
                delete el.dataset.pinnedFallback;
            }

            const dx = finalLeft - placed.left;
            const dy = finalTop - placed.top;

            if (placed.line) {
                const isCall = s.direction === 'BUY';
                const entryColor = isCall ? '#38bdf8' : '#f59e0b';
                connectors.push({
                    x1: placed.line.x1 + dx,
                    y1: placed.line.y1 + dy,
                    x2: placed.line.x2,
                    y2: placed.line.y2,
                    role: 'entry',
                    stampId: s.id || '',
                    color: (s.status === 'ACTIVE') ? (isCall ? '#10b981' : '#ef4444') : entryColor
                });
            }

            // Second connector line linking the Target-Achieved or SL-Triggered candle directly to this Suggestion Window
            if ((s.status === 'TARGET_HIT' || s.status === 'SL_HIT') && Number.isFinite(Number(s.outcomeTime))) {
                const outcomeBuilder = window.RfAiChartsEngine?.computeOutcomeLeaderConnector;
                if (typeof outcomeBuilder === 'function') {
                    let outX = null;
                    let outHighY = null;
                    let outLowY = null;
                    let outPriceY = null;
                    let entryX = null;
                    try {
                        outX = ts.timeToCoordinate(s.outcomeTime);
                        entryX = ts.timeToCoordinate(s.signalTime);
                        const outCandle = pane.candleByTime.get(s.outcomeTime);
                        const outPrice = Number.isFinite(Number(s.outcomePrice))
                            ? Number(s.outcomePrice)
                            : (outCandle ? Number(outCandle.close) : null);
                        outPriceY = Number.isFinite(outPrice) ? cs.priceToCoordinate(outPrice) : null;
                        outHighY = outCandle ? cs.priceToCoordinate(outCandle.high) : outPriceY;
                        outLowY = outCandle ? cs.priceToCoordinate(outCandle.low) : outPriceY;
                    } catch (_) {
                        outX = null;
                    }
                    const outConn = outcomeBuilder({
                        boxLeft: finalLeft,
                        boxTop: finalTop,
                        boxW: placed.effW || 184,
                        boxH: placed.effH || 120,
                        outX,
                        outHighY,
                        outLowY,
                        outPriceY,
                        entryX,
                        paneW,
                        paneH
                    });
                    if (outConn) {
                        const isT2 = s.status === 'TARGET_HIT' && (s.tgt2Hit || Number(s.targetHitLevel) >= 2);
                        const tagLabel = s.status === 'TARGET_HIT' ? (isT2 ? 'T2' : 'T1') : 'SL';
                        const lightMode = isLightTheme();
                        const outColor = s.status === 'TARGET_HIT'
                            ? (lightMode ? '#16a34a' : '#22c55e')
                            : (lightMode ? '#dc2626' : '#f87171');
                        connectors.push({
                            ...outConn,
                            role: 'outcome',
                            tagLabel,
                            stampId: s.id || '',
                            color: outColor
                        });
                    }
                }
            }
        }

        if (pane.leaderSvg) {
            pane.leaderSvg.innerHTML = buildAiLeaderSvg(connectors);
            if (pane.hoveredSigId) {
                const esc = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(pane.hoveredSigId) : pane.hoveredSigId;
                pane.leaderSvg.querySelectorAll(`.rf-leader-group[data-stamp-id="${esc}"]`).forEach(g => g.classList.add('is-active'));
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
        scopeQueryAll('.aic-quick-chip').forEach(btn => {
            btn.addEventListener('click', () => {
                const sym = btn.dataset.aicSym;
                if (sym) selectOptionChainScript(sym, true);
            });
        });

        // Script select dropdown
        document.getElementById(elId('oc-symbol-select'))?.addEventListener('change', (e) => {
            selectOptionChainScript(e.target.value, true);
        });

        // Custom NSE search input
        let searchTimer = null;
        const searchInput = document.getElementById(elId('script-search'));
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
        document.getElementById(elId('script-go-btn'))?.addEventListener('click', () => {
            const q = searchInput?.value?.trim().toUpperCase();
            if (q) {
                selectOptionChainScript(q, true);
                searchInput.value = '';
            }
        });

        // Expiry date select
        document.getElementById(elId('expiry-select'))?.addEventListener('change', (e) => {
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
        document.getElementById(elId('oc-range-select'))?.addEventListener('change', (e) => {
            state.ocRange = e.target.value || '12';
            if (state.ocLastData) renderAiOptionChain(state.ocLastData);
        });

        // Profit filter Min / Max points
        const minInp = document.getElementById(elId('min-pts'));
        const maxInp = document.getElementById(elId('max-pts'));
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
        scopeQueryAll('.aic-layout-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                setLayout(btn.dataset.aicLayout);
            });
            btn.addEventListener('dblclick', (e) => {
                e.preventDefault();
                e.stopPropagation();
                setLayout(btn.dataset.aicLayout);
                toggleGridFullscreen(true);
            });
        });

        // Double-click anywhere on ANY AI Chart layout -> Full Screen
        document.getElementById(elId('workspace-stage'))?.addEventListener('dblclick', (e) => {
            if (e.target.closest('select, button, input, option')) return;
            e.preventDefault();
            toggleGridFullscreen();
        });

        // Fullscreen toolbar & exit buttons + ESC key handler
        document.getElementById(elId('grid-fs-btn'))?.addEventListener('click', () => {
            toggleGridFullscreen();
        });
        document.getElementById(elId('grid-fs-exit-btn'))?.addEventListener('click', () => {
            toggleGridFullscreen(false);
        });
        document.getElementById(elId('grid-fs-close-btn'))?.addEventListener('click', () => {
            closeCurrentAidFullscreenTab(isDigital ? 'ai_digital' : 'ai_charts');
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && state.active && state.gridFullscreen) {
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
        document.getElementById(elId('add-chart-btn'))?.addEventListener('click', () => {
            if (state.panes.length >= 6) return;
            const presets = ['SENSEX', 'NIFTY', 'SILVERM', 'GOLDM', 'BANKNIFTY', 'SILVER', 'GOLD', 'RELIANCE'];
            const used = new Set(state.panes.map(p => p.ocSymbol));
            const nextSym = presets.find(s => !used.has(s)) || state.ocSymbol || 'NIFTY';
            if (state.layout === 'single') {
                state.layout = 'split';
                scopeQueryAll('.aic-layout-btn').forEach(btn => {
                    btn.classList.toggle('active', btn.dataset.aicLayout === 'split');
                });
                updateFullscreenUiLabels();
            } else if (state.layout === 'split' && state.panes.length >= 2) {
                state.layout = 'grid';
                scopeQueryAll('.aic-layout-btn').forEach(btn => {
                    btn.classList.toggle('active', btn.dataset.aicLayout === 'grid');
                });
                updateFullscreenUiLabels();
            }
            createPane(nextSym, '5m');
            if (state.layout === 'cascade') arrangeCascadeWindows();
        });

        // Arrange Cascade button
        document.getElementById(elId('arrange-cascade-btn'))?.addEventListener('click', () => {
            arrangeCascadeWindows();
        });

        // Toggle Option Chain Drawer
        document.getElementById(elId('toggle-oc-btn'))?.addEventListener('click', () => {
            state.showOptionChain = !state.showOptionChain;
            syncOptionChainDrawerState();
            if (state.showOptionChain) fetchAiOptionChain();
        });

        // Indicator Checkboxes
        scopeQueryAll('.aic-ind-toggle[data-aic-ind]').forEach(cb => {
            cb.addEventListener('change', () => {
                setOptionalIndicator(cb.dataset.aicInd, cb.checked);
            });
        });
        [elId('ind-toggle-all-btn'), elId('fs-toggle-all-btn')].forEach(btnId => {
            document.getElementById(btnId)?.addEventListener('click', () => {
                const allCurrentlyOn = OPTIONAL_IND_KEYS.every(k => Boolean(state.indicators[k]));
                setAllOptionalIndicators(!allCurrentlyOn);
            });
        });
        [elId('ind-my-picks-btn'), elId('fs-my-picks-btn')].forEach(btnId => {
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

        // Click on CE/PE LTP inside Option Chain table -> pin strike on active chart & sync script
        document.getElementById(elId('oc-tbody'))?.addEventListener('click', (e) => {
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

    function initTab() {
        state.active = true;
        if (!state.initialized) {
            state.initialized = true;
            wireTopControls();
            loadScriptsCatalog();
            if (state.panes.length === 0) {
                if (isDigital) {
                    setLayout('grid');
                } else {
                    createPane('NIFTY', '5m');
                }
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

    function pauseTab() {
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

    function primeOptionChainCache(sym, data) {
        const cleanSym = String(sym || '').trim().toUpperCase();
        if (!cleanSym || !data || !Array.isArray(data.rows) || data.rows.length === 0) return;
        state.ocCacheBySymbol.set(cleanSym, data);
    }

    function syncPanesToLedger(silent = true) {
        const src = isDigital ? 'ai_digital' : 'ai_charts';
        const DigitalApi = window.RfAiDigitalEngine;
        for (let i = 0; i < state.panes.length; i++) {
            const p = state.panes[i];
            if (!p || !Array.isArray(p.candles) || p.candles.length === 0) continue;
            const rawSigs = Array.isArray(p.lastAnalysis?.signals) ? p.lastAnalysis.signals : [];
            if (rawSigs.length === 0) continue;
            let visible = rawSigs.length > 60 ? rawSigs.slice(-60) : rawSigs;
            const planMap = new Map();
            for (let j = 0; j < visible.length; j++) {
                const s = visible[j];
                const plan = getSignalOptionPlan(p, s);
                if (plan) planMap.set(s.id, plan);
            }
            if (!isDigital && DigitalApi && typeof DigitalApi.computeSignalTargetPossibility === 'function') {
                const aiInd = typeof DigitalApi.computeAiChartsIndicatorArrays === 'function'
                    ? DigitalApi.computeAiChartsIndicatorArrays(p.candles)
                    : null;
                const curSpot = (Number.isFinite(Number(p.livePrice)) && Number(p.livePrice) > 0)
                    ? Number(p.livePrice)
                    : Number(p.candles[p.candles.length - 1]?.close || 0);
                visible = visible.map(s => {
                    const conf = typeof DigitalApi.evaluateAiChartsConfluenceForSignal === 'function'
                        ? DigitalApi.evaluateAiChartsConfluenceForSignal(s, p.candles, aiInd, curSpot)
                        : { score: 70, alignedCount: 5, totalCount: 8 };
                    const pRes = DigitalApi.computeSignalTargetPossibility({
                        sig: s,
                        candles: p.candles,
                        ind: null,
                        aiChartsConfluence: conf,
                        currentPrice: curSpot
                    });
                    return {
                        ...s,
                        possibilityPct: pRes.possibilityPct,
                        aiChartsScore: conf.score,
                        aiChartsAligned: conf.alignedCount,
                        aiChartsTotal: conf.totalCount
                    };
                });
            }
            recordAiDigitalSignalsForLedger(p.ocSymbol || p.chartSymbol, visible, planMap, {
                source: src,
                interval: p.interval || '5m',
                decimals: getDecimalsForChart(p.chartSymbol),
                silent,
                skipRender: true
            });
        }
    }

    return {
        init: initTab,
        pause: pauseTab,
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
        changePaneSymbol,
        ensurePaneOptionChain,
        primeOptionChainCache,
        focusPane,
        focusSignalOnPane,
        syncPanesToLedger,
        getActivePane,
        getState: () => state
    };
    }

    // =========================================================================
    // AI DIGITAL LIST Master Ledger & Real-Time Live OC Sync / Alerts
    // =========================================================================
    const AID_LIST_STORAGE_KEY = 'rf_ai_digital_master_ledger_v2';
    const AID_LIST_LEGACY_KEY = 'rf_ai_digital_master_ledger_v1';
    const APP_SESSION_OPENED_MS = Date.now();
    const APP_SESSION_OPENED_SEC = Math.floor(APP_SESSION_OPENED_MS / 1000);
    window.__rfAppOpenedAtSec = APP_SESSION_OPENED_SEC;
    let aidLedgerResetEpoch = 0;
    const notifiedAidEventKeys = new Set();
    const aidLiveOcCache = new Map();
    const aidLiveOcFetchedAt = new Map();
    const aidLiveSpotCache = new Map();
    let aidLiveLtpRefreshInFlight = false;

    function aidNormalizeExpIso(raw) {
        const s = String(raw || '').trim().toUpperCase();
        if (!s || s === '--') return '';
        if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
        const m = s.match(/^(\d{1,2})([A-Z]{3})(\d{2,4})$/);
        if (!m) return '';
        const mons = { JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' };
        const mo = mons[m[2]];
        if (!mo) return '';
        const yr = m[3].length === 2 ? `20${m[3]}` : m[3];
        return `${yr}-${mo}-${m[1].padStart(2, '0')}`;
    }

    function setAidLiveOcEntry(rawSym, data) {
        if (!data || !Array.isArray(data.rows) || data.rows.length === 0) return '';
        const code = getScriptCodeForChart(rawSym || data.symbol);
        if (!code) return '';
        const expIso = aidNormalizeExpIso(data.expiry);
        const now = Date.now();
        if (expIso) {
            aidLiveOcCache.set(`${code}::${expIso}`, data);
            aidLiveOcFetchedAt.set(`${code}::${expIso}`, now);
        }
        aidLiveOcCache.set(code, data);
        aidLiveOcFetchedAt.set(code, now);
        return code;
    }

    function getLiveOcForLedgerScript(scriptCode, expiryHint = '') {
        const code = getScriptCodeForChart(scriptCode);
        const expIso = aidNormalizeExpIso(expiryHint);
        if (expIso) {
            const byExp = aidLiveOcCache.get(`${code}::${expIso}`);
            if (byExp && Array.isArray(byExp.rows) && byExp.rows.length > 0) return byExp;
        }
        const matchesExp = (oc) => {
            if (!oc || !Array.isArray(oc.rows) || oc.rows.length === 0) return false;
            if (!expIso) return true;
            const ocExp = aidNormalizeExpIso(oc.expiry);
            return !ocExp || ocExp === expIso;
        };
        const direct = aidLiveOcCache.get(code);
        if (matchesExp(direct)) return direct;
        const digOc = window.RfAiDigital?.getState?.()?.ocCacheBySymbol?.get(code);
        if (matchesExp(digOc)) return digOc;
        const chtOc = window.RfAiCharts?.getState?.()?.ocCacheBySymbol?.get(code);
        if (matchesExp(chtOc)) return chtOc;
        return null;
    }

    function applyLiveOcPricesToAidListRows(onlyCode = null, onlyExpiryIso = '') {
        const tbody = document.getElementById('aid-list-tbody');
        if (!tbody) return;
        const api = aidLedgerApi();
        if (!api || typeof api.resolveLedgerItemLiveLtp !== 'function') return;
        const selector = onlyCode
            ? `tr[data-aid-sym="${String(onlyCode).replace(/"/g, '\\"')}"]`
            : 'tr[data-aid-sym]';
        const targetExpFilter = aidNormalizeExpIso(onlyExpiryIso);
        tbody.querySelectorAll(selector).forEach(tr => {
            const code = tr.getAttribute('data-aid-sym');
            const rowExp = tr.getAttribute('data-aid-expiry') || '';
            const rowExpIso = aidNormalizeExpIso(rowExp);
            if (targetExpFilter && rowExpIso && rowExpIso !== targetExpFilter) return;
            const ocData = getLiveOcForLedgerScript(code, rowExp);
            if (!ocData) return;
            const spotVal = aidLiveSpotCache.get(code) || null;
            const itemProxy = {
                symbol: code,
                entry: tr.getAttribute('data-aid-entry') || '',
                contractLabel: tr.getAttribute('data-aid-contract') || '',
                expiryTag: rowExp,
                direction: tr.getAttribute('data-aid-dir') || 'BUY',
                optStrike: Number(tr.getAttribute('data-aid-strike')) || 0,
                optType: tr.getAttribute('data-aid-opttype') || 'CE',
                optDecimals: Number(tr.getAttribute('data-aid-optdec'))
            };
            const resolved = api.resolveLedgerItemLiveLtp(itemProxy, ocData, spotVal);
            if (!resolved || !resolved.fromOc) return;
            const valEl = tr.querySelector('.aid-ltp-val');
            if (valEl && resolved.text) {
                const ltpCell = tr.querySelector('.aid-ltp-cell');
                if (ltpCell && resolved.fromOc && resolved.matchedStrike) {
                    ltpCell.title = `${code} ${resolved.matchedStrike} ${resolved.optType} · Live Option Chain LTP`;
                }
                if (valEl.textContent !== resolved.text) {
                    valEl.textContent = resolved.text;
                    valEl.classList.remove('is-tick');
                    if (typeof requestAnimationFrame === 'function') {
                        requestAnimationFrame(() => valEl.classList.add('is-tick'));
                    } else {
                        valEl.classList.add('is-tick');
                    }
                }
            }
        });
    }

    window.__rfPublishLiveOptionChain = function publishLiveOptionChain(rawSym, data) {
        if (!data || !Array.isArray(data.rows) || data.rows.length === 0) return;
        const code = setAidLiveOcEntry(rawSym || data.symbol, data);
        if (!code) return;
        if (Number.isFinite(Number(data.spotPrice)) && Number(data.spotPrice) > 0) {
            aidLiveSpotCache.set(code, Number(data.spotPrice));
        }
        const listPane = document.getElementById('ai-digital-list-tab-content');
        if (listPane && !listPane.classList.contains('hidden')) {
            applyLiveOcPricesToAidListRows(code, data.expiry || '');
        }
    };

    const AID_SCAN_INDICES = ['NIFTY', 'SENSEX', 'BANKNIFTY', 'GOLDM', 'SILVERM'];
    const AID_SCAN_STOCKS = [
        'RELIANCE', 'HDFCBANK', 'ICICIBANK', 'SBIN', 'TCS', 'INFY',
        'AXISBANK', 'KOTAKBANK', 'BAJFINANCE', 'BHARTIARTL', 'LT',
        'ITC', 'MARUTI', 'SUNPHARMA', 'HCLTECH', 'M&M'
    ];

    function aidLedgerApi() {
        return window.RfAiDigitalEngine || null;
    }

    function parseEntryTimestamp(item) {
        const api = aidLedgerApi();
        if (api && typeof api.parseLedgerEntryTimestamp === 'function') {
            return api.parseLedgerEntryTimestamp(item);
        }
        if (!item) return 0;
        if (Number.isFinite(Number(item.signalTimeSec)) && Number(item.signalTimeSec) > 1e8) {
            return Math.round(Number(item.signalTimeSec) * 1000);
        }
        if (item.dateStr && item.timeStr) {
            const cleanTime = String(item.timeStr).replace(/\s*(am|pm)$/i, (_, ap) => ` ${ap.toUpperCase()}`).trim();
            const parsed = Date.parse(`${item.dateStr} ${cleanTime} GMT+0530`);
            if (Number.isFinite(parsed) && parsed > 0) return parsed;
        }
        if (Number.isFinite(item.createdAt) && item.createdAt > 0) return item.createdAt;
        if (Number.isFinite(item.timestamp) && item.timestamp > 0) return item.timestamp;
        return 0;
    }

    function getStandardDisplaySymbol(rawSym) {
        const api = aidLedgerApi();
        if (api && typeof api.getStandardDisplaySymbol === 'function') {
            return api.getStandardDisplaySymbol(rawSym);
        }
        const s = String(rawSym || '').toUpperCase().trim();
        if (s === '^NSEI' || s === 'NSEI' || s === 'NIFTY' || s === 'NIFTY50' || s === 'NIFTY 50') return 'NIFTY 50';
        if (s === '^BSESN' || s === 'BSESN' || s === 'SENSEX') return 'SENSEX';
        if (s === '^NSEBANK' || s === 'NSEBANK' || s === 'BANKNIFTY' || s === 'BANK NIFTY') return 'BANK NIFTY';
        if (s === 'GOLD_INR' || s === 'GOLD') return 'GOLD';
        if (s === 'GOLDM_INR' || s === 'GOLDM' || s === 'GOLD MINI') return 'GOLD MINI';
        if (s === 'SILVER_INR' || s === 'SILVER') return 'SILVER';
        if (s === 'SILVERM_INR' || s === 'SILVERM' || s === 'SILVER MINI') return 'SILVER MINI';
        return s.replace(/\.NS$|\.BO$/i, '').replace(/^\^/, '').trim();
    }

    function getScriptCodeForChart(rawSym) {
        const api = aidLedgerApi();
        if (api && typeof api.getScriptCodeForChart === 'function') {
            return api.getScriptCodeForChart(rawSym);
        }
        const s = String(rawSym || '').toUpperCase().trim();
        if (s === '^NSEI' || s === 'NSEI' || s === 'NIFTY' || s === 'NIFTY50' || s === 'NIFTY 50') return 'NIFTY';
        if (s === '^BSESN' || s === 'BSESN' || s === 'SENSEX') return 'SENSEX';
        if (s === '^NSEBANK' || s === 'NSEBANK' || s === 'BANKNIFTY' || s === 'BANK NIFTY') return 'BANKNIFTY';
        if (s === 'GOLD_INR' || s === 'GOLD') return 'GOLD';
        if (s === 'GOLDM_INR' || s === 'GOLDM' || s === 'GOLD MINI') return 'GOLDM';
        if (s === 'SILVER_INR' || s === 'SILVER') return 'SILVER';
        if (s === 'SILVERM_INR' || s === 'SILVERM' || s === 'SILVER MINI') return 'SILVERM';
        return s.replace(/\.NS$|\.BO$/i, '').replace(/^\^/, '').trim();
    }

    function isStockSymbol(sym) {
        const api = aidLedgerApi();
        if (api && typeof api.isStockSymbol === 'function') {
            return api.isStockSymbol(sym);
        }
        const code = getScriptCodeForChart(sym);
        return !['NIFTY', 'BANKNIFTY', 'SENSEX', 'GOLD', 'GOLDM', 'SILVER', 'SILVERM'].includes(code);
    }

    function aidOcToChartSymbol(ocSym) {
        const clean = String(ocSym || 'NIFTY').trim().toUpperCase();
        const found = DEFAULT_SCRIPTS.find(s => s.oc === clean);
        if (found) return found.chart;
        if (clean.startsWith('^') || clean.endsWith('.NS') || clean.endsWith('.BO') || clean.endsWith('_INR')) return clean;
        return `${clean}.NS`;
    }

    function aidMcxExpiryKey(chartSym) {
        const s = String(chartSym || '').toUpperCase();
        if (s === 'GOLD_INR') return 'gold';
        if (s === 'GOLDM_INR') return 'goldMini';
        if (s === 'SILVER_INR') return 'silver';
        if (s === 'SILVERM_INR') return 'silverMini';
        return '';
    }

    function getAiDigitalMasterLedger() {
        if (typeof localStorage === 'undefined') return [];
        try {
            // Remove legacy v1 cache that contained hardcoded fake seeds & pre-OC synthetic prices
            if (localStorage.getItem(AID_LIST_LEGACY_KEY)) {
                try { localStorage.removeItem(AID_LIST_LEGACY_KEY); } catch (_) {}
            }
            const raw = localStorage.getItem(AID_LIST_STORAGE_KEY);
            if (!raw) return [];
            let parsed = [];
            try { parsed = JSON.parse(raw); } catch (_) { parsed = []; }
            if (!Array.isArray(parsed) || parsed.length === 0) return [];

            const api = aidLedgerApi();
            if (api && typeof api.mergeAiDigitalLedgerRecords === 'function') {
                const { ledger, mutated } = api.mergeAiDigitalLedgerRecords(parsed, []);
                if (mutated) {
                    localStorage.setItem(AID_LIST_STORAGE_KEY, JSON.stringify(ledger));
                }
                return ledger;
            }
            const now = Date.now();
            const maxAgeMs = 100 * 24 * 60 * 60 * 1000;
            return parsed
                .filter(it => it && !String(it.id || '').startsWith('seed_aid_') && (now - parseEntryTimestamp(it) <= maxAgeMs))
                .sort((a, b) => parseEntryTimestamp(b) - parseEntryTimestamp(a));
        } catch (_) {
            return [];
        }
    }

    function saveAiDigitalMasterLedger(items, opts = {}) {
        if (typeof localStorage === 'undefined') return;
        try {
            const now = Date.now();
            const maxAgeMs = 100 * 24 * 60 * 60 * 1000;
            const isDelFn = typeof window !== 'undefined' && window.RfNotifHub && typeof window.RfNotifHub.isDeletedRecord === 'function'
                ? window.RfNotifHub.isDeletedRecord
                : null;
            const valid = (Array.isArray(items) ? items : [])
                .filter(item => {
                    if (!item || String(item.id || '').startsWith('seed_aid_') || (now - parseEntryTimestamp(item) > maxAgeMs)) return false;
                    if (isDelFn) {
                        const srcRaw = String(item.source || '').toLowerCase();
                        const aidId = `aid_${srcRaw || 'ai'}_${item.id || item.sigId || ''}`;
                        if (isDelFn({ id: aidId, sigId: item.sigId || item.id, symbol: item.scriptCode || item.symbol, entry: item.entry })) {
                            return false;
                        }
                    }
                    return true;
                });
            valid.sort((a, b) => parseEntryTimestamp(b) - parseEntryTimestamp(a));
            localStorage.setItem(AID_LIST_STORAGE_KEY, JSON.stringify(valid.slice(0, 3000)));
            if (!opts.skipHubSync && typeof window.syncAidLedgerToNotifHub === 'function') {
                window.syncAidLedgerToNotifHub(valid.slice(0, 600));
            }
        } catch (_) {}
    }

    function playAidBeep() {
        try {
            const soundEnabled = window.RfSound && typeof window.RfSound.isEnabled === 'function'
                ? window.RfSound.isEnabled()
                : localStorage.getItem('rf_aio_sound_enabled_v1') !== '0';
            if (!soundEnabled) return;
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (!AudioCtx) return;
            const ctx = new AudioCtx();
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(880, ctx.currentTime);
            osc.frequency.exponentialRampToValueAtTime(1760, ctx.currentTime + 0.12);
            gain.gain.setValueAtTime(0.25, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start();
            osc.stop(ctx.currentTime + 0.25);
        } catch (_) {}
    }

    const openAidChartTabs = []; // [{ key: 'ai_charts:RELIANCE', code: 'RELIANCE', source: 'ai_charts', label: 'RELIANCE', sigId: '', signalTimeSec: 0 }]
    let activeAidChartTabKey = null;

    function normalizeChartTabSource(src) {
        const s = String(src || '').trim().toLowerCase();
        if (s === 'candle_chart_basic' || s === 'candle chart basic' || s === 'candle_basic' || s === 'ccb') {
            return 'candle_chart_basic';
        }
        return (s === 'ai_charts' || s === 'aicharts' || s === 'ai charts' || s === 'standard' || s === 'aic')
            ? 'ai_charts'
            : 'ai_digital';
    }

    function makeChartTabKey(code, source) {
        return `${normalizeChartTabSource(source)}:${getScriptCodeForChart(code)}`;
    }

    function renderAidChartTabsUi() {
        const fsStrips = [
            document.getElementById('aid-fs-tab-strip'),
            document.getElementById('aic-fs-tab-strip')
        ].filter(Boolean);
        const listBar = document.getElementById('aid-open-tabs-bar');

        fsStrips.forEach(fsStrip => {
            const listChip = `<button type="button" class="aid-fs-tab-chip is-list-btn" data-aid-go-list="1" title="Switch directly to AI DIGITAL LIST (Alt+Shift)"><i class="fa-solid fa-list-ul"></i> AI DIGITAL LIST <span class="aid-fs-tab-kbd">Alt+Shift</span></button>`;
            const chartChips = openAidChartTabs.map(tab => {
                const isAct = tab.key === activeAidChartTabKey;
                const srcTag = tab.source === 'ai_charts' ? 'CHARTS' : 'DIGITAL';
                return `<div class="aid-fs-tab-chip ${isAct ? 'is-active' : ''}" role="tab" aria-selected="${isAct ? 'true' : 'false'}" data-aid-tab-key="${escapeHtml(tab.key)}" data-aid-tab-code="${escapeHtml(tab.code)}">` +
                    `<span class="aid-fs-tab-label">${escapeHtml(tab.label)}</span>` +
                    `<span class="aid-fs-tab-src">${srcTag}</span>` +
                    `<button type="button" class="aid-fs-tab-x" data-aid-tab-close="${escapeHtml(tab.key)}" aria-label="Close ${escapeHtml(tab.label)} chart" title="Close tab">×</button>` +
                    `</div>`;
            }).join('');
            fsStrip.innerHTML = listChip + chartChips;

            fsStrip.querySelector('[data-aid-go-list]')?.addEventListener('click', () => {
                switchDirectlyToAiDigitalList();
            });
            fsStrip.querySelectorAll('[data-aid-tab-key]').forEach(el => {
                el.addEventListener('click', (ev) => {
                    if (ev.target.closest('[data-aid-tab-close]')) return;
                    const key = el.getAttribute('data-aid-tab-key');
                    const tab = openAidChartTabs.find(t => t.key === key);
                    if (tab) {
                        openAidChartFullscreenForScript(tab.code, {
                            source: tab.source,
                            sigId: tab.sigId,
                            signalTimeSec: tab.signalTimeSec
                        });
                    }
                });
            });
            fsStrip.querySelectorAll('[data-aid-tab-close]').forEach(btn => {
                btn.addEventListener('click', (ev) => {
                    ev.stopPropagation();
                    const key = btn.getAttribute('data-aid-tab-close');
                    if (key) closeAidFullscreenTab(key);
                });
            });
        });

        if (listBar) {
            if (openAidChartTabs.length === 0) {
                listBar.classList.add('hidden');
                listBar.innerHTML = '';
            } else {
                listBar.classList.remove('hidden');
                const chips = openAidChartTabs.map(tab => {
                    const isAct = tab.key === activeAidChartTabKey;
                    const srcTag = tab.source === 'ai_charts' ? 'CHARTS' : 'DIGITAL';
                    return `<div class="aid-fs-tab-chip ${isAct ? 'is-active' : ''}" role="tab" data-aid-tab-key="${escapeHtml(tab.key)}" data-aid-tab-code="${escapeHtml(tab.code)}">` +
                        `<i class="fa-solid fa-chart-line"></i>` +
                        `<span class="aid-fs-tab-label">${escapeHtml(tab.label)}</span>` +
                        `<span class="aid-fs-tab-src">${srcTag}</span>` +
                        `<button type="button" class="aid-fs-tab-x" data-aid-tab-close="${escapeHtml(tab.key)}" aria-label="Close ${escapeHtml(tab.label)} chart" title="Close tab">×</button>` +
                        `</div>`;
                }).join('');
                listBar.innerHTML = `<span class="aid-open-tabs-label"><i class="fa-solid fa-window-restore"></i> Open Chart Tabs:</span>${chips}`;

                listBar.querySelectorAll('[data-aid-tab-key]').forEach(el => {
                    el.addEventListener('click', (ev) => {
                        if (ev.target.closest('[data-aid-tab-close]')) return;
                        const key = el.getAttribute('data-aid-tab-key');
                        const tab = openAidChartTabs.find(t => t.key === key);
                        if (tab) {
                            openAidChartFullscreenForScript(tab.code, {
                                source: tab.source,
                                sigId: tab.sigId,
                                signalTimeSec: tab.signalTimeSec
                            });
                        }
                    });
                });
                listBar.querySelectorAll('[data-aid-tab-close]').forEach(btn => {
                    btn.addEventListener('click', (ev) => {
                        ev.stopPropagation();
                        const key = btn.getAttribute('data-aid-tab-close');
                        if (key) closeAidFullscreenTab(key, { stayOnList: true });
                    });
                });
            }
        }
    }

    function switchDirectlyToAiDigitalList() {
        const aid = window.RfAiDigital;
        const aic = window.RfAiCharts;
        window.__aidReturnToListOnExit = false;
        if (aid && typeof aid.getState === 'function' && aid.getState()?.gridFullscreen) {
            aid.toggleGridFullscreen(false);
        }
        if (aic && typeof aic.getState === 'function' && aic.getState()?.gridFullscreen) {
            aic.toggleGridFullscreen(false);
        }
        const tabList = document.getElementById('tab-ai-digital-list');
        if (tabList) tabList.click();
        renderAidChartTabsUi();
    }
    window.switchDirectlyToAiDigitalList = switchDirectlyToAiDigitalList;

    function closeAidFullscreenTab(keyOrCode, opts = {}) {
        let idx = openAidChartTabs.findIndex(t => t.key === keyOrCode);
        if (idx < 0) {
            const clean = getScriptCodeForChart(keyOrCode);
            idx = openAidChartTabs.findIndex(t => t.code === clean);
        }
        const removed = idx >= 0 ? openAidChartTabs.splice(idx, 1)[0] : null;

        if (opts.stayOnList) {
            if (removed && activeAidChartTabKey === removed.key) {
                activeAidChartTabKey = openAidChartTabs[openAidChartTabs.length - 1]?.key || null;
            }
            renderAidChartTabsUi();
            return;
        }

        if (openAidChartTabs.length > 0) {
            const nextTab = openAidChartTabs[Math.min(Math.max(0, idx), openAidChartTabs.length - 1)] || openAidChartTabs[0];
            activeAidChartTabKey = nextTab.key;
            renderAidChartTabsUi();
            openAidChartFullscreenForScript(nextTab.code, {
                source: nextTab.source,
                sigId: nextTab.sigId,
                signalTimeSec: nextTab.signalTimeSec
            });
        } else {
            activeAidChartTabKey = null;
            renderAidChartTabsUi();
            const ws = removed?.source === 'ai_charts' ? window.RfAiCharts : window.RfAiDigital;
            if (ws && typeof ws.toggleGridFullscreen === 'function' && ws.getState?.()?.gridFullscreen) {
                if (!window.__aioReturnToNotificationOnExit) {
                    window.__aidReturnToListOnExit = true;
                }
                ws.toggleGridFullscreen(false);
            } else if (window.__aioReturnToNotificationOnExit) {
                window.__aioReturnToNotificationOnExit = false;
                window.__aidReturnToListOnExit = false;
                const tabNotif = document.getElementById('tab-notification-msg');
                if (tabNotif) tabNotif.click();
            } else {
                switchDirectlyToAiDigitalList();
            }
        }
    }

    function closeCurrentAidFullscreenTab(currentSource = 'ai_digital') {
        const normSrc = normalizeChartTabSource(currentSource);
        const ws = normSrc === 'ai_charts' ? window.RfAiCharts : window.RfAiDigital;
        const activePane = ws?.getActivePane ? ws.getActivePane() : null;
        const paneKey = activePane ? makeChartTabKey(activePane.ocSymbol, normSrc) : null;
        const targetKey = (activeAidChartTabKey && openAidChartTabs.some(t => t.key === activeAidChartTabKey))
            ? activeAidChartTabKey
            : (paneKey && openAidChartTabs.some(t => t.key === paneKey) ? paneKey : null);
        if (targetKey) {
            closeAidFullscreenTab(targetKey);
        } else {
            activeAidChartTabKey = null;
            renderAidChartTabsUi();
            if (ws && typeof ws.toggleGridFullscreen === 'function') {
                ws.toggleGridFullscreen(false);
            }
        }
    }

    function openAidChartFullscreenForScript(rawSymbol, opts = {}) {
        const source = normalizeChartTabSource(opts.source);
        const targetCode = getScriptCodeForChart(rawSymbol || 'NIFTY');
        const displayLabel = getStandardDisplaySymbol(targetCode);
        const tabKey = makeChartTabKey(targetCode, source);
        const sigId = String(opts.sigId || '').trim();
        const signalTimeSec = Number(opts.signalTimeSec) || 0;

        const existingTab = openAidChartTabs.find(t => t.key === tabKey);
        if (existingTab) {
            if (sigId) existingTab.sigId = sigId;
            if (signalTimeSec) existingTab.signalTimeSec = signalTimeSec;
        } else {
            openAidChartTabs.push({ key: tabKey, code: targetCode, source, label: displayLabel, sigId, signalTimeSec });
            if (openAidChartTabs.length > 8) openAidChartTabs.shift();
        }
        activeAidChartTabKey = tabKey;
        renderAidChartTabsUi();

        // Exit fullscreen on the opposite workspace before switching if needed
        const otherWs = source === 'ai_charts' ? window.RfAiDigital : window.RfAiCharts;
        const returnToNotif = Boolean(opts.returnToNotification);
        window.__aioReturnToNotificationOnExit = false;
        window.__aidReturnToListOnExit = false;
        if (otherWs && typeof otherWs.getState === 'function' && otherWs.getState()?.gridFullscreen) {
            otherWs.toggleGridFullscreen(false);
        }

        if (returnToNotif) {
            window.__aioReturnToNotificationOnExit = true;
            window.__aidReturnToListOnExit = false;
        } else {
            window.__aidReturnToListOnExit = true;
        }
        const tabEl = document.getElementById(source === 'ai_charts' ? 'tab-ai-charts' : 'tab-ai-digital');
        if (tabEl) tabEl.click();

        setTimeout(() => {
            const ws = source === 'ai_charts' ? window.RfAiCharts : window.RfAiDigital;
            if (!ws) return;
            const wsState = typeof ws.getState === 'function' ? ws.getState() : null;
            const panes = Array.isArray(wsState?.panes) ? wsState.panes : [];
            const matching = panes.find(pane => pane && pane.ocSymbol === targetCode);
            const p = matching || panes[0] || (typeof ws.getActivePane === 'function' ? ws.getActivePane() : null);
            if (p && typeof ws.focusPane === 'function') {
                ws.focusPane(p);
            }
            if (typeof ws.setLayout === 'function') {
                ws.setLayout('single');
            }
            if (typeof ws.selectOptionChainScript === 'function') {
                ws.selectOptionChainScript(targetCode, false);
            }
            if (p && typeof ws.focusSignalOnPane === 'function' && (sigId || signalTimeSec)) {
                ws.focusSignalOnPane(p, { sigId, signalTimeSec });
            }
            const reqInterval = opts.interval && VALID_TFS.includes(String(opts.interval).toLowerCase())
                ? String(opts.interval).toLowerCase()
                : '';
            if (p && reqInterval && p.interval !== reqInterval) {
                p.interval = reqInterval;
                const tfSel = p.el?.querySelector('.aic-pane-tf-select');
                if (tfSel) tfSel.value = reqInterval;
                p.lastSignalSig = '';
                p.didInitialFit = false;
            }
            if (p && typeof ws.changePaneSymbol === 'function') {
                if (p.ocSymbol !== targetCode || !p.candles || p.candles.length === 0 || (reqInterval && p.interval === reqInterval && p.lastSignalSig === '')) {
                    ws.changePaneSymbol(p, targetCode);
                } else {
                    if (typeof ws.ensurePaneOptionChain === 'function') ws.ensurePaneOptionChain(p);
                    if (typeof ws.focusSignalOnPane === 'function' && (sigId || signalTimeSec)) {
                        setTimeout(() => ws.focusSignalOnPane(p, { sigId, signalTimeSec }), 220);
                    }
                }
            }
            if (typeof ws.toggleGridFullscreen === 'function') {
                ws.toggleGridFullscreen(true);
            }
            renderAidChartTabsUi();
        }, 180);
    }
    window.openAidChartFullscreenForScript = openAidChartFullscreenForScript;

    function requestAidNotificationPermissionOnce() {
        try {
            if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
                Notification.requestPermission().catch(() => {});
            }
        } catch (_) {}
    }

    function formatToastIstDateTime(secOrMs) {
        const n = Number(secOrMs);
        const ms = Number.isFinite(n) && n > 1e10 ? n : (Number.isFinite(n) && n > 1e8 ? n * 1000 : Date.now());
        const d = new Date(ms);
        const fmt = new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Asia/Kolkata',
            year: 'numeric',
            month: 'short',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            hour12: true
        });
        const parts = {};
        for (const p of fmt.formatToParts(d)) parts[p.type] = p.value;
        const hh = String(parts.hour || '12').padStart(2, '0');
        const mm = String(parts.minute || '00').padStart(2, '0');
        const ap = String(parts.dayPeriod || 'AM').toUpperCase();
        return `${parts.day} ${parts.month} ${parts.year} · ${hh}:${mm} ${ap}`;
    }

    function showAidNotificationToast() {
        // On-screen suggestion pop-up toasts & browser Notification popups are intentionally disabled
        // for smooth mobile/tablet performance. All suggestions route immediately to NOTIFICATION MSG -> ALL.
        try {
            const container = document.getElementById('aid-toast-container');
            if (container) container.innerHTML = '';
        } catch (_) {}
        return false;
    }
    window.showAidNotificationToast = showAidNotificationToast;

    function recordAiDigitalSignalsForLedger(symbol, signals, planMap, opts = {}) {
        if (!Array.isArray(signals) || signals.length === 0) return;
        const api = aidLedgerApi();
        const existingLedger = getAiDigitalMasterLedger();
        const silent = Boolean(opts.silent);
        const source = normalizeChartTabSource(opts.source);
        const interval = String(opts.interval || '5m').toLowerCase();

        const incomingRecords = [];
        const scriptCodeForOc = getScriptCodeForChart(symbol);
        for (const s of signals) {
            const plan = planMap?.get(s.id) || null;
            if (api && typeof api.buildAiDigitalLedgerRecord === 'function') {
                const liveOc = opts.ocData || (typeof getLiveOcForLedgerScript === 'function'
                    ? getLiveOcForLedgerScript(scriptCodeForOc, plan?.expiryTag || plan?.expiry || '')
                    : null);
                const rec = api.buildAiDigitalLedgerRecord(symbol, s, plan, {
                    source,
                    interval,
                    decimals: opts.decimals,
                    ocData: liveOc
                });
                if (rec) incomingRecords.push(rec);
            }
        }
        if (incomingRecords.length === 0) return;

        const merged = (api && typeof api.mergeAiDigitalLedgerRecords === 'function')
            ? api.mergeAiDigitalLedgerRecords(existingLedger, incomingRecords)
            : { ledger: existingLedger, mutated: false, notifications: [] };

        if (merged.mutated) {
            saveAiDigitalMasterLedger(merged.ledger, { skipHubSync: Array.isArray(merged.notifications) && merged.notifications.length > 0 });
            if (!opts.skipRender && typeof window.renderAiDigitalListTable === 'function') {
                window.renderAiDigitalListTable({ skipAutoScan: true, skipPaneSync: true });
            }
        }

        if (Array.isArray(merged.notifications) && merged.notifications.length > 0) {
            const nowSec = Math.floor(Date.now() / 1000);
            for (const notif of merged.notifications) {
                const rec = notif.record;
                if (!rec) continue;
                const recSrc = normalizeChartTabSource(rec.source || source);
                const recTf = String(rec.interval || interval || '5m').toLowerCase();
                const srcLabel = recSrc === 'candle_chart_basic' ? 'CANDLE CHART BASIC' : (recSrc === 'ai_charts' ? 'AI CHARTS' : 'AI DIGITAL');

                // ALWAYS reflect every new/updated signal immediately in NOTIFICATION MSG -> ALL tab
                if (typeof window.appendNotificationMsgLog === 'function') {
                    window.appendNotificationMsgLog({
                        id: `aid_${recSrc}_${rec.id}`,
                        module: srcLabel,
                        symbol: rec.scriptCode || rec.symbol,
                        symbolCode: rec.scriptCode || rec.symbol,
                        contractLabel: rec.contractLabel || rec.pipeLabel || rec.symbol,
                        direction: rec.direction,
                        optionType: rec.optType || rec.optionType || rec.direction,
                        expiryTag: rec.expiryTag,
                        strike: rec.optStrike || rec.strike,
                        lotSize: rec.lotSize,
                        entry: rec.entry,
                        liveLtp: rec.liveLtp ?? rec.entry,
                        target1: rec.tgt1 ?? rec.target1 ?? rec.entry,
                        target2: rec.tgt2 ?? rec.target2 ?? rec.entry,
                        sl: rec.sl ?? rec.sl1 ?? rec.entry,
                        status: rec.status === 'TARGET_HIT' ? (rec.targetHitLevel >= 2 ? 'TGT 2 HIT' : 'TGT 1 HIT') : (rec.status === 'SL_HIT' ? 'SL HIT' : String(rec.status || 'OPEN')),
                        resultText: rec.resultText,
                        isLiveOcLtp: Boolean(rec.isLiveOc && Number(rec.liveLtp) > 0),
                        optOutcomeConfirmed: Boolean(rec.optOutcomeConfirmed),
                        chancePct: rec.possibilityPct,
                        signalTimeSec: rec.signalTimeSec,
                        timestampMs: Number(rec.timestamp || rec.createdAt) || 0,
                        interval: recTf,
                        sigId: rec.sigId
                    });
                }

                // STRICT RULE: Only pop up toast/push alerts for NEW suggestions (or Target/SL hits) formed AFTER the app was opened.
                // Pre-existing / historical entries from earlier today or previous days NEVER burst as popups!
                if (silent) continue;
                const allowNotify = (api && typeof api.shouldEmitLiveLedgerNotification === 'function')
                    ? api.shouldEmitLiveLedgerNotification(notif, {
                        appOpenedAtSec: APP_SESSION_OPENED_SEC,
                        nowSec,
                        interval: recTf,
                        source: recSrc,
                        silent,
                        forceNotify: Boolean(opts.forceNotify)
                    })
                    : Boolean(opts.forceNotify);
                if (!allowNotify) continue;

                const evKey = `${notif.type}|${recSrc}|${rec.id}|${rec.status}`;
                if (!opts.forceNotify && notifiedAidEventKeys.has(evKey)) continue;
                notifiedAidEventKeys.add(evKey);
                if (notif.type === 'NEW') {
                    if (window.RfPush && typeof window.RfPush.relayLiveSignal === 'function') {
                        window.RfPush.relayLiveSignal({
                            id: `aid_${recSrc}_${rec.id}`,
                            module: srcLabel,
                            segmentLabel: srcLabel,
                            tabId: 'log',
                            symbolCode: rec.symbol,
                            scriptName: rec.contractLabel || rec.symbol,
                            actionLabel: rec.direction,
                            direction: rec.direction,
                            entry: rec.entry,
                            tgt1: rec.target1 ?? rec.tgt1 ?? rec.entry,
                            tgt2: rec.target2 ?? rec.tgt2 ?? rec.entry,
                            sl1: rec.sl ?? rec.sl1 ?? rec.entry,
                            status: 'RUNNING',
                            possibilityPct: rec.possibilityPct,
                            timestampMs: (Number(rec.signalTimeSec) || Math.floor(Date.now() / 1000)) * 1000
                        }, 'NEW');
                    }
                } else if (notif.type === 'STATUS') {
                    if (window.RfPush && typeof window.RfPush.relayLiveSignal === 'function') {
                        window.RfPush.relayLiveSignal({
                            id: `aid_${recSrc}_${rec.id}`,
                            module: srcLabel,
                            segmentLabel: srcLabel,
                            tabId: 'log',
                            symbolCode: rec.symbol,
                            scriptName: rec.contractLabel || rec.symbol,
                            actionLabel: rec.direction,
                            direction: rec.direction,
                            entry: rec.entry,
                            liveLtp: rec.liveLtp ?? rec.entry,
                            tgt1: rec.target1 ?? rec.tgt1 ?? rec.entry,
                            tgt2: rec.target2 ?? rec.tgt2 ?? rec.entry,
                            sl1: rec.sl ?? rec.sl1 ?? rec.entry,
                            status: rec.status === 'TARGET_HIT' ? (rec.targetHitLevel >= 2 ? 'TGT 2 HIT' : 'TGT 1 HIT') : (rec.status === 'SL_HIT' ? 'SL HIT' : String(rec.status || 'UPDATED')),
                            timestampMs: Date.now()
                        }, 'STATUS');
                    }
                }
            }
        }
    }
    window.recordAiDigitalSignalsForLedger = recordAiDigitalSignalsForLedger;

    const aidScanState = {
        indices: { inFlight: false, lastCompletedAt: 0, baselineDone: false },
        stocks: { inFlight: false, lastCompletedAt: 0, baselineDone: false }
    };

    function buildPlansMapForSignals(signals, {
        sanitized,
        candleByTime,
        lastBar,
        mState,
        stampMap,
        stampKey,
        ocData,
        chartSym,
        effectiveLive,
        cleanOc,
        SharedEngine
    }) {
        const planMap = new Map();
        for (let i = 0; i < signals.length; i++) {
            const sig = signals[i];
            const sigCandle = candleByTime.get(sig.signalTime) || null;
            let stampedOhlc = null;
            if (sigCandle && typeof SharedEngine.resolveStampedCandleAtmOptionOhlc === 'function') {
                const isClosedBar = mState === 'CLOSED' || !lastBar || Number(sig.signalTime) < Number(lastBar.time);
                const resolved = SharedEngine.resolveStampedCandleAtmOptionOhlc({
                    bar: sigCandle,
                    barTimeSec: sig.signalTime,
                    stampMap,
                    stampStorageKey: stampKey,
                    ocData,
                    chartSymbol: chartSym,
                    liveSpot: effectiveLive,
                    ocSymbol: cleanOc,
                    isClosedBar,
                    persist: isClosedBar
                });
                stampedOhlc = resolved?.stampedOhlc || null;
            }
            const candLeg = stampedOhlc ? (sig.direction === 'BUY' ? stampedOhlc.ce : stampedOhlc.pe) : null;
            const lockedEntry = (candLeg && Number.isFinite(Number(candLeg.close)) && Number(candLeg.close) > 0)
                ? candLeg.close
                : undefined;
            const forcedAtmStrike = stampedOhlc?.atmStrike || null;
            const plan = SharedEngine.buildOptionSuggestionPlan(
                sig,
                ocData,
                chartSym,
                cleanOc,
                lockedEntry,
                sigCandle ? Number(sigCandle.close) : null,
                forcedAtmStrike
            );
            if (plan) planMap.set(sig.id, plan);
        }
        return planMap;
    }

    async function scanSingleScriptForAidLedger(ocSym, scanOpts = {}) {
        const DigitalEngine = window.RfAiDigitalEngine;
        const SharedEngine = window.RfAiChartsEngine;
        if (!DigitalEngine || !SharedEngine) return;

        const cleanOc = String(ocSym || '').trim().toUpperCase();
        const chartSym = aidOcToChartSymbol(cleanOc);
        const expKey = aidMcxExpiryKey(chartSym);
        const selExp = expKey ? String(window.__rfHeaderSelectedExpiries?.[expKey] || '').trim() : '';
        const todayIstIso = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
        const expQs = (/^\d{4}-\d{2}-\d{2}$/.test(selExp) && selExp >= todayIstIso) ? `&expiry=${encodeURIComponent(selExp)}` : '';

        const [yRes, oRes] = await Promise.all([
            fetch(`/api/yahoo?symbol=${encodeURIComponent(chartSym)}&interval=5m${expQs}`, { cache: 'no-store' }),
            fetch(`/api/option-chain?symbol=${encodeURIComponent(cleanOc)}&full=1`, { cache: 'no-store' })
        ]);
        if (!yRes.ok) return;
        const yData = await yRes.json();
        let ocData = null;
        if (oRes.ok) {
            try {
                const parsedOc = await oRes.json();
                if (parsedOc && Array.isArray(parsedOc.rows) && parsedOc.rows.length > 0) {
                    ocData = parsedOc;
                    setAidLiveOcEntry(cleanOc, ocData);
                    if (Number.isFinite(Number(ocData.spotPrice)) && Number(ocData.spotPrice) > 0) {
                        aidLiveSpotCache.set(cleanOc, Number(ocData.spotPrice));
                    }
                    if (window.RfAiDigital && typeof window.RfAiDigital.primeOptionChainCache === 'function') {
                        window.RfAiDigital.primeOptionChainCache(cleanOc, ocData);
                    }
                    if (window.RfAiCharts && typeof window.RfAiCharts.primeOptionChainCache === 'function') {
                        window.RfAiCharts.primeOptionChainCache(cleanOc, ocData);
                    }
                }
            } catch (_) {}
        }

        const rawCandles = Array.isArray(yData?.candles) ? yData.candles : [];
        const sanitized = (window.RfTvCharts && typeof window.RfTvCharts.sanitizeCandlesForTv === 'function')
            ? window.RfTvCharts.sanitizeCandlesForTv(rawCandles)
            : rawCandles.filter(c => c && Number.isFinite(c.time) && c.close > 0);
        if (sanitized.length === 0) return;

        const apiLive = Number(yData?.livePrice);
        const effectiveLive = (Number.isFinite(apiLive) && apiLive > 0)
            ? apiLive
            : Number(sanitized[sanitized.length - 1].close);
        const mState = String(yData?.marketState || '').toUpperCase();

        if (typeof SharedEngine.mergeLiveTickIntoAiCandles === 'function' && Number.isFinite(effectiveLive) && effectiveLive > 0) {
            const liveEpoch = mState === 'OPEN'
                ? Math.floor(Date.now() / 1000)
                : (Number(yData?.liveTime) || Math.floor(Date.now() / 1000));
            SharedEngine.mergeLiveTickIntoAiCandles(sanitized, '5m', {
                livePrice: effectiveLive,
                liveTime: liveEpoch,
                marketState: mState || null
            });
        }

        const decimals = typeof SharedEngine.getPrecisionForSymbol === 'function'
            ? SharedEngine.getPrecisionForSymbol(chartSym)
            : ((chartSym === 'GOLD_INR' || chartSym === 'GOLDM_INR' || chartSym === 'SILVER_INR' || chartSym === 'SILVERM_INR') ? 0 : 2);

        const aidState = window.RfAiDigital?.getState ? window.RfAiDigital.getState() : null;
        const aicState = window.RfAiCharts?.getState ? window.RfAiCharts.getState() : null;
        const minProfitPts = aidState?.minProfitPts || 50;
        const maxProfitPts = aidState?.maxProfitPts || 100;
        const aicMinPts = aicState?.minProfitPts || 50;
        const aicMaxPts = aicState?.maxProfitPts || 100;

        // Pre-stamp closed candles identically to preStampPaneClosedCandles so chart Suggestion Windows match 100%
        const exp = String(ocData?.expiry || ocData?.activeExpiry || yData?.expiry || '').trim();
        let stampKey = '';
        let stampMap = null;
        if (typeof SharedEngine.buildCandleOptStampCacheKey === 'function' && typeof SharedEngine.resolveStampedCandleAtmOptionOhlc === 'function') {
            stampKey = SharedEngine.buildCandleOptStampCacheKey({ chartSymbol: chartSym, interval: '5m', expiry: exp });
            stampMap = SharedEngine.loadCandleOptionStampMap(stampKey);
            const lastBar = sanitized[sanitized.length - 1];
            const lastBarTime = Number(lastBar?.time);
            const isMarketClosed = mState === 'CLOSED';
            let didAny = false;
            for (let i = 0; i < sanitized.length; i++) {
                const b = sanitized[i];
                const bTime = Number(b?.time);
                const isClosedBar = isMarketClosed || (Number.isFinite(lastBarTime) && bTime < lastBarTime);
                const res = SharedEngine.resolveStampedCandleAtmOptionOhlc({
                    bar: b,
                    barTimeSec: bTime,
                    stampMap,
                    stampStorageKey: stampKey,
                    ocData,
                    chartSymbol: chartSym,
                    liveSpot: effectiveLive,
                    ocSymbol: cleanOc,
                    isClosedBar,
                    persist: false
                });
                if (res && res.didStamp) didAny = true;
            }
            if (didAny && typeof SharedEngine.saveCandleOptionStampMap === 'function') {
                SharedEngine.saveCandleOptionStampMap(stampKey, stampMap);
            }
        }

        const candleByTime = new Map();
        for (let i = 0; i < sanitized.length; i++) candleByTime.set(sanitized[i].time, sanitized[i]);
        const lastBar = sanitized[sanitized.length - 1];
        const planCtx = {
            sanitized,
            candleByTime,
            lastBar,
            mState,
            stampMap,
            stampKey,
            ocData,
            chartSym,
            effectiveLive,
            cleanOc,
            SharedEngine
        };
        const silent = scanOpts.silent !== undefined ? Boolean(scanOpts.silent) : true;

        // 1) Scan & Record AI DIGITAL signals
        try {
            const digitalAnalysis = DigitalEngine.generateAiDigitalSignals(sanitized, {
                symbol: chartSym,
                interval: '5m',
                minProfitPts,
                maxProfitPts,
                decimals,
                livePrice: effectiveLive,
                excludeLastBar: true
            });
            const digitalSignals = Array.isArray(digitalAnalysis?.signals) ? digitalAnalysis.signals : [];
            if (digitalSignals.length > 0) {
                const digitalPlanMap = buildPlansMapForSignals(digitalSignals, planCtx);
                recordAiDigitalSignalsForLedger(cleanOc, digitalSignals, digitalPlanMap, {
                    source: 'ai_digital',
                    decimals,
                    silent
                });
            }
        } catch (err) {
            console.warn('[AID Ledger] AI DIGITAL scan skipped for', cleanOc, err);
        }

        // 2) Scan & Record AI CHARTS signals on the exact same live candles & OC
        // Note: generateAiChartSignals returns Object.freeze() signal objects — clone instead of mutating in place.
        if (typeof SharedEngine.generateAiChartSignals === 'function') {
            try {
                const chartsAnalysis = SharedEngine.generateAiChartSignals(sanitized, {
                    symbol: chartSym,
                    interval: '5m',
                    minProfitPts: aicMinPts,
                    maxProfitPts: aicMaxPts,
                    decimals,
                    livePrice: effectiveLive,
                    excludeLastBar: true
                });
                const rawChartSignals = Array.isArray(chartsAnalysis?.signals) ? chartsAnalysis.signals : [];
                const slicedChartSignals = rawChartSignals.length > 60 ? rawChartSignals.slice(-60) : rawChartSignals;
                if (slicedChartSignals.length > 0) {
                    const aiInd = typeof DigitalEngine.computeAiChartsIndicatorArrays === 'function'
                        ? DigitalEngine.computeAiChartsIndicatorArrays(sanitized)
                        : null;
                    const chartSignals = slicedChartSignals.map(s => {
                        const conf = typeof DigitalEngine.evaluateAiChartsConfluenceForSignal === 'function'
                            ? DigitalEngine.evaluateAiChartsConfluenceForSignal(s, sanitized, aiInd, effectiveLive)
                            : { score: 70, alignedCount: 5, totalCount: 8 };
                        const pRes = typeof DigitalEngine.computeSignalTargetPossibility === 'function'
                            ? DigitalEngine.computeSignalTargetPossibility({
                                sig: s,
                                candles: sanitized,
                                ind: null,
                                aiChartsConfluence: conf,
                                currentPrice: effectiveLive
                            })
                            : { possibilityPct: s.status === 'TARGET_HIT' ? 100 : (s.status === 'SL_HIT' ? 0 : 72) };
                        return {
                            ...s,
                            possibilityPct: pRes.possibilityPct,
                            aiChartsScore: conf.score,
                            aiChartsAligned: conf.alignedCount,
                            aiChartsTotal: conf.totalCount
                        };
                    });
                    const chartPlanMap = buildPlansMapForSignals(chartSignals, planCtx);
                    recordAiDigitalSignalsForLedger(cleanOc, chartSignals, chartPlanMap, {
                        source: 'ai_charts',
                        decimals,
                        silent
                    });
                }
            } catch (err) {
                console.warn('[AID Ledger] AI CHARTS scan skipped for', cleanOc, err);
            }
        }
    }

    async function scanAiDigitalScriptsForLedger(category = 'indices', force = false, scanOpts = {}) {
        const cat = category === 'stocks' ? 'stocks' : 'indices';
        const st = aidScanState[cat];
        if (!st || st.inFlight) return;
        const now = Date.now();
        if (!force && st.lastCompletedAt > 0 && (now - st.lastCompletedAt) < 60000) return;

        st.inFlight = true;
        renderAiDigitalListTable({ skipAutoScan: true });

        // First scan after page load is silent (historical backfill); subsequent live scans notify on NEW/STATUS
        const silent = scanOpts.silent !== undefined ? Boolean(scanOpts.silent) : !st.baselineDone;
        const list = cat === 'stocks' ? AID_SCAN_STOCKS : AID_SCAN_INDICES;
        const batchSize = 4;
        try {
            for (let i = 0; i < list.length; i += batchSize) {
                const batch = list.slice(i, i + batchSize);
                await Promise.allSettled(batch.map(sym => scanSingleScriptForAidLedger(sym, { silent })));
            }
            st.lastCompletedAt = Date.now();
            st.baselineDone = true;
        } finally {
            st.inFlight = false;
            renderAiDigitalListTable({ skipAutoScan: true });
        }
    }
    window.scanAiDigitalScriptsForLedger = scanAiDigitalScriptsForLedger;

    let activeAidCategory = 'indices'; // 'indices' or 'stocks'
    let activeAidSourceFilter = 'all'; // 'all' | 'ai_digital' | 'ai_charts'

    function renderAiDigitalListTable(opts = {}) {
        const tbody = document.getElementById('aid-list-tbody');
        const statsBanner = document.getElementById('aid-stats-banner');
        if (!tbody) return;

        // Immediately sync any currently loaded AI Charts / AI DIGITAL workspace panes (silently)
        // so suggestions visible on open AI Charts screens are guaranteed to appear in AI DIGITAL LIST.
        if (!opts.skipPaneSync) {
            try { window.RfAiCharts?.syncPanesToLedger?.(true); } catch (_) {}
            try { window.RfAiDigital?.syncPanesToLedger?.(true); } catch (_) {}
        }

        const api = aidLedgerApi();
        const passesAidTarget = (item) => {
            if (!item) return false;
            const mhEng = window.MasterHubEngine;
            if (mhEng && typeof mhEng.hasMinTargetPoints === 'function') {
                return mhEng.hasMinTargetPoints(item, 15);
            }
            const e = Number(String(item.entry ?? '').replace(/[^0-9.-]/g, '')) || 0;
            const t1 = Number(String(item.tgt1 ?? item.target1 ?? '').replace(/[^0-9.-]/g, '')) || 0;
            const t2 = Number(String(item.tgt2 ?? item.target2 ?? '').replace(/[^0-9.-]/g, '')) || 0;
            if (e <= 0) return false;
            const pts = t1 > 0 ? (t1 - e) : (t2 > 0 ? (t2 - e) : NaN);
            return Number.isFinite(pts) && pts > 15;
        };
        const ledger = getAiDigitalMasterLedger().filter(passesAidTarget);
        const catItems = ledger.filter(item => {
            const isStock = item.category === 'stock' || isStockSymbol(item.symbol);
            if (activeAidCategory === 'stocks' ? !isStock : isStock) return false;
            const tsSec = Math.floor(parseEntryTimestamp(item) / 1000);
            const itemSrc = normalizeChartTabSource(item.source);
            const itemTf = String(item.interval || '5m').toLowerCase();
            if (api && typeof api.isWithinLedgerSessionWindow === 'function') {
                return api.isWithinLedgerSessionWindow(tsSec, item.symbol, itemSrc, itemTf);
            }
            if (api && typeof api.isWithinAiDigitalSessionWindow === 'function') {
                return api.isWithinAiDigitalSessionWindow(tsSec, item.symbol, itemTf);
            }
            return true;
        }).sort((a, b) => parseEntryTimestamp(b) - parseEntryTimestamp(a));

        // Update source filter counts (All / AI DIGITAL / AI CHARTS / Candle Chart Basic)
        const countAll = catItems.length;
        const countDigital = catItems.filter(i => normalizeChartTabSource(i.source) === 'ai_digital').length;
        const countCharts = catItems.filter(i => normalizeChartTabSource(i.source) === 'ai_charts').length;
        const countCandle = catItems.filter(i => normalizeChartTabSource(i.source) === 'candle_chart_basic').length;
        const cntAllEl = document.getElementById('aid-src-cnt-all');
        const cntDigEl = document.getElementById('aid-src-cnt-digital');
        const cntChtEl = document.getElementById('aid-src-cnt-charts');
        const cntCdlEl = document.getElementById('aid-src-cnt-candle');
        if (cntAllEl) cntAllEl.textContent = String(countAll);
        if (cntDigEl) cntDigEl.textContent = String(countDigital);
        if (cntChtEl) cntChtEl.textContent = String(countCharts);
        if (cntCdlEl) cntCdlEl.textContent = String(countCandle);

        const filteredRaw = activeAidSourceFilter === 'all'
            ? catItems
            : catItems.filter(item => normalizeChartTabSource(item.source) === activeAidSourceFilter);

        // Guarantee every entry shown in AI DIGITAL LIST -> All Signals (indices + stocks) appears immediately in NOTIFICATION MSG -> ALL tab
        if (typeof window.syncAidLedgerToNotifHub === 'function' && ledger.length > 0) {
            window.syncAidLedgerToNotifHub(ledger);
        }

        // Rank Master Call(s) within the active category using AI CHARTS all-indicator confluence + profit potential + market movement
        const filtered = (api && typeof api.applyMasterCallRanking === 'function')
            ? api.applyMasterCallRanking(filteredRaw)
            : filteredRaw;

        // Share Master Call IDs globally so full-screen chart suggestion cards show the ★ MASTER CALL ribbon too
        if (!window.__aidMasterCallIds) window.__aidMasterCallIds = new Set();
        filtered.forEach(item => {
            const idKey = String(item.id || '');
            const rawIdKey = String(item.sigId || '');
            if (item.isMasterCall) {
                if (idKey) window.__aidMasterCallIds.add(idKey);
                if (rawIdKey) window.__aidMasterCallIds.add(rawIdKey);
            } else {
                if (idKey) window.__aidMasterCallIds.delete(idKey);
                if (rawIdKey) window.__aidMasterCallIds.delete(rawIdKey);
            }
        });

        const nowMs = Date.now();
        const staleOcRequests = new Map();
        const ocFreshLimitMs = 2500;

        const preparedRows = filtered.map(item => {
            const scriptCode = getScriptCodeForChart(item.symbol);
            const itemExpIso = aidNormalizeExpIso(item.expiryTag || item.expiry);
            const cacheLookupKey = itemExpIso ? `${scriptCode}::${itemExpIso}` : scriptCode;
            const ocData = getLiveOcForLedgerScript(scriptCode, item.expiryTag || item.expiry || '');
            const fetchedAt = aidLiveOcFetchedAt.get(cacheLookupKey) || 0;
            if (!ocData || (nowMs - fetchedAt) > ocFreshLimitMs) {
                staleOcRequests.set(cacheLookupKey, { code: scriptCode, expIso: itemExpIso });
            }
            const spotVal = aidLiveSpotCache.get(scriptCode) || null;
            const ltpRes = (api && typeof api.resolveLedgerItemLiveLtp === 'function')
                ? api.resolveLedgerItemLiveLtp(item, ocData, spotVal)
                : { text: item.entry || '--', isLive: false };

            const eNum = Number(String(item.entry ?? '').replace(/[^0-9.-]/g, '')) || 0;
            const t1Num = Number(String(item.tgt1 ?? '').replace(/[^0-9.-]/g, '')) || 0;
            const t2Num = Number(String(item.tgt2 ?? '').replace(/[^0-9.-]/g, '')) || 0;
            const slNum = Number(String(item.sl ?? item.sl1 ?? '').replace(/[^0-9.-]/g, '')) || 0;
            const liveNum = (ltpRes.isLive && Number(ltpRes.ltp) > 0) ? Number(ltpRes.ltp) : (Number(item.liveLtp) > 0 ? Number(item.liveLtp) : eNum);

            let dispStatus = item.status || 'ACTIVE';
            let resText = dispStatus === 'ACTIVE' ? 'OPEN' : String(item.resultText || 'OPEN');
            let resBadgeCls = dispStatus === 'ACTIVE' ? 'is-open' : String(item.badgeClass || 'is-open');
            let poss = Number.isFinite(Number(item.possibilityPct))
                ? Math.max(0, Math.min(100, Math.round(Number(item.possibilityPct))))
                : (dispStatus === 'TARGET_HIT' ? 100 : (dispStatus === 'SL_HIT' ? 0 : 72));

            if (!item.optOutcomeConfirmed && eNum > 0 && liveNum > 0) {
                if (t2Num > eNum && liveNum >= t2Num) {
                    dispStatus = 'TARGET_HIT';
                    resText = 'Tgt 2 Hit';
                    resBadgeCls = 'is-target';
                    poss = 100;
                } else if (t1Num > eNum && liveNum >= t1Num) {
                    dispStatus = 'TARGET_HIT';
                    resText = 'Tgt 1 Hit';
                    resBadgeCls = 'is-target';
                    poss = 100;
                } else if (slNum > 0 && liveNum <= slNum && liveNum < eNum) {
                    dispStatus = 'SL_HIT';
                    resText = 'SL Hit';
                    resBadgeCls = 'is-sl';
                    poss = 0;
                } else {
                    dispStatus = 'ACTIVE';
                    resText = 'OPEN';
                    resBadgeCls = 'is-open';
                    if (t1Num > slNum) {
                        poss = Math.round(Math.max(8, Math.min(95, 10 + ((liveNum - slNum) / Math.max(0.01, t1Num - slNum)) * 84)));
                    } else if (poss === 100 || poss === 0) {
                        poss = 65;
                    }
                }
            }
            return { item, scriptCode, ltpRes, eNum, t1Num, t2Num, slNum, dispStatus, resText, resBadgeCls, poss };
        });

        const total = preparedRows.length;
        const openCount = preparedRows.filter(r => r.dispStatus === 'ACTIVE').length;
        const wins = preparedRows.filter(r => r.dispStatus === 'TARGET_HIT').length;
        const losses = preparedRows.filter(r => r.dispStatus === 'SL_HIT').length;
        const masterCount = preparedRows.filter(r => r.item.isMasterCall).length;
        const winRate = (total > 0 && (wins + losses) > 0) ? ((wins / (wins + losses)) * 100).toFixed(1) : '0.0';

        if (statsBanner) {
            statsBanner.innerHTML = `
                <div class="aid-stat-item"><span>Total Signals:</span> <strong class="aid-stat-val">${total}</strong></div>
                <div class="aid-stat-item"><span>Open:</span> <strong class="aid-stat-val is-open">${openCount}</strong></div>
                <div class="aid-stat-item"><span>Target Success (Wins):</span> <strong class="aid-stat-val is-win">${wins}</strong></div>
                <div class="aid-stat-item"><span>Stop Loss (Failures):</span> <strong class="aid-stat-val is-loss">${losses}</strong></div>
                <div class="aid-stat-item"><span>Success Ratio (Win Rate):</span> <strong class="aid-stat-val">${winRate}%</strong></div>
                <div class="aid-stat-item"><span>★ Master Call:</span> <strong class="aid-stat-val is-master">${masterCount}</strong></div>
            `;
        }

        const catState = aidScanState[activeAidCategory];
        const hasChartsInCat = countCharts > 0;
        if (!opts.skipAutoScan && catState && !catState.inFlight && (countAll === 0 || !hasChartsInCat || (Date.now() - catState.lastCompletedAt) >= 60000)) {
            scanAiDigitalScriptsForLedger(activeAidCategory, !hasChartsInCat);
        }

        const aidCountPill = document.getElementById('aid-table-count');
        if (aidCountPill) aidCountPill.textContent = `${preparedRows.length} Signals`;

        if (preparedRows.length === 0) {
            const aidHeaderSeenBtn = document.getElementById('aid-toggle-all-seen-btn');
            if (aidHeaderSeenBtn && window.RfNotifHub?.syncHeaderSeenButtonState) {
                window.RfNotifHub.syncHeaderSeenButtonState(aidHeaderSeenBtn, []);
            }
            const msg = catState?.inFlight
                ? `Scanning live AI DIGITAL & AI CHARTS signals & Option Chain prices for ${activeAidCategory === 'stocks' ? 'NSE Equities / Stocks' : 'Indices & Bullions'}...`
                : `No ${activeAidSourceFilter === 'ai_charts' ? 'AI CHARTS' : (activeAidSourceFilter === 'ai_digital' ? 'AI DIGITAL' : 'AI DIGITAL / AI CHARTS')} signals recorded yet for ${activeAidCategory === 'stocks' ? 'NSE Equities / Stocks' : 'Indices & Bullions'}. Click Refresh to scan live Option Chain signals.`;
            tbody.innerHTML = `<tr><td colspan="19" class="mh-empty-row">${escapeHtml(msg)}</td></tr>`;
            return;
        }

        renderAidChartTabsUi();
        const isFresh24h = (item) => {
            if (api && typeof api.isLedgerEntryFresh24h === 'function') {
                return api.isLedgerEntryFresh24h(item, nowMs);
            }
            const ts = parseEntryTimestamp(item);
            return Number.isFinite(ts) && ts > 0 && (nowMs - ts) < 24 * 60 * 60 * 1000;
        };
        const buildAidHubObj = (item) => {
            const srcRaw = String(item?.source || '').toLowerCase();
            const rawId = String(item?.id || item?.sigId || '');
            const modLabel = srcRaw.includes('candle')
                ? 'CANDLE CHART BASIC'
                : (srcRaw.includes('chart') ? 'AI CHARTS' : 'AI DIGITAL');
            return {
                id: `aid_${srcRaw || 'ai'}_${rawId}`,
                sigId: String(item?.sigId || item?.id || ''),
                module: modLabel,
                symbol: item?.scriptCode || item?.symbol,
                symbolCode: item?.scriptCode || item?.symbol,
                contractLabel: item?.contractLabel || item?.pipeLabel || item?.symbol,
                side: (item?.optType === 'PE' || String(item?.direction || '').toUpperCase() === 'SELL') ? 'PUT' : 'CALL',
                optionType: item?.optType || item?.optionType || item?.direction,
                expiryTag: item?.expiryTag,
                strike: item?.optStrike || item?.strike,
                lotSize: item?.lotSize,
                entry: item?.entry,
                liveLtp: item?.liveLtp,
                target1: item?.tgt1 ?? item?.target1,
                target2: item?.tgt2 ?? item?.target2,
                sl: item?.sl ?? item?.sl1,
                status: item?.status,
                createdMs: Number(item?.timestamp || item?.createdAt) || Date.now()
            };
        };

        // Keep locked rows pinned at the very top of AI DIGITAL LIST too
        preparedRows.sort((a, b) => {
            const aLocked = Boolean(window.RfNotifHub?.isRecordLocked?.(buildAidHubObj(a.item)));
            const bLocked = Boolean(window.RfNotifHub?.isRecordLocked?.(buildAidHubObj(b.item)));
            if (aLocked !== bLocked) return aLocked ? -1 : 1;
            return 0;
        });

        const aidHeaderSeenBtn = document.getElementById('aid-toggle-all-seen-btn');
        if (aidHeaderSeenBtn && window.RfNotifHub?.syncHeaderSeenButtonState) {
            window.RfNotifHub.syncHeaderSeenButtonState(aidHeaderSeenBtn, preparedRows.map(p => buildAidHubObj(p.item)));
        }
        window.__rfAidVisibleHubObjects = preparedRows.map(p => buildAidHubObj(p.item));

        const fmtAidMoney = (val) => {
            const n = Number(val);
            if (!Number.isFinite(n) || n <= 0) return '--';
            return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
        };
        const fmtAidMinAgo = (tsMs) => {
            if (!Number.isFinite(tsMs) || tsMs <= 0) return '';
            const diffSec = Math.max(0, Math.floor((nowMs - tsMs) / 1000));
            const totalMins = Math.floor(diffSec / 60);
            if (totalMins < 1) return '(Just Now)';
            if (totalMins < 60) return `(${totalMins} Min Ago)`;
            const hrs = Math.floor(totalMins / 60);
            const rem = totalMins % 60;
            if (hrs < 24) return rem > 0 ? `(${hrs} H ${rem} M Ago)` : `(${hrs} H Ago)`;
            const days = Math.floor(hrs / 24);
            const remH = hrs % 24;
            return remH > 0 ? `(${days} D ${remH} H Ago)` : `(${days} D Ago)`;
        };

        tbody.innerHTML = preparedRows.map(({ item, scriptCode, ltpRes, eNum, t1Num, t2Num, slNum, dispStatus, resText }) => {
            const displaySym = getStandardDisplaySymbol(item.symbol);
            const itemSource = normalizeChartTabSource(item.source);
            const itemInterval = String(item.interval || '5m').toLowerCase();
            const segBadgeCls = itemSource === 'candle_chart_basic' ? 'is-mcx' : (itemSource === 'ai_charts' ? 'is-equity' : 'is-index');
            const srcBadgeText = itemSource === 'candle_chart_basic' ? 'CANDLE BASIC' : (itemSource === 'ai_charts' ? 'AI CHARTS' : 'AI DIGITAL');
            const sigIdAttr = String(item.sigId || item.id || '');
            const tsMs = parseEntryTimestamp(item);
            const sigSecAttr = String(Math.floor(tsMs / 1000));

            const parsedContract = (api && typeof api.parseContractStrikeAndType === 'function')
                ? api.parseContractStrikeAndType(item.contractLabel, item.direction)
                : { strike: item.optStrike || null, optType: item.optType || (item.direction === 'SELL' ? 'PE' : 'CE') };
            const cpMeta = (api && typeof api.resolveLedgerCallPutMeta === 'function')
                ? api.resolveLedgerCallPutMeta(item)
                : ((parsedContract.optType === 'PE' || String(item.direction || '').toUpperCase() === 'SELL')
                    ? { isPut: true, optType: 'PE', side: 'PUT', arrow: '▼', cls: 'is-put' }
                    : { isPut: false, optType: 'CE', side: 'CALL', arrow: '▲', cls: 'is-call' });
            const rowStrike = Number(item.optStrike) || parsedContract.strike || 0;
            const rowOptType = (item.optType || cpMeta.optType || 'CE').toUpperCase() === 'PE' ? 'PE' : 'CE';
            const sidePillCls = rowOptType === 'PE' ? 'is-pe' : 'is-ce';
            const rowOptDec = Number.isFinite(Number(item.optDecimals)) ? Number(item.optDecimals) : (String(item.entry || '').includes('.') ? 2 : 0);
            const ltpTitle = (ltpRes.fromOc && ltpRes.matchedStrike)
                ? `${scriptCode} ${ltpRes.matchedStrike} ${ltpRes.optType || rowOptType} · Live Option Chain LTP`
                : (item.contractLabel
                    ? `Live Option Chain LTP for ${item.contractLabel}`
                    : `Live Option Chain LTP for ${displaySym} (${rowOptType})`);

            const hubObj = buildAidHubObj(item);
            const isLocked = Boolean(window.RfNotifHub?.isRecordLocked?.(hubObj));
            const isSeen = Boolean(window.RfNotifHub?.isRecordSeen?.(hubObj));
            const isFresh = isFresh24h(item);
            const isMaster = Boolean(item.isMasterCall);
            const rowClasses = [];
            if (isLocked) rowClasses.push('is-pinned');
            if (!isSeen) rowClasses.push('is-unseen');
            if (!isSeen && isFresh) rowClasses.push('mh-row-new');
            const newTag = (!isSeen && isFresh) ? '<span class="mh-new-badge">NEW</span>' : '';
            const masterTag = isMaster
                ? ' <span class="mh-intraday-badge" title="Master Call">★</span>'
                : '';

            const fmtAidPt = v => {
                if (!Number.isFinite(v)) return '--';
                const r = Math.round(v * 10) / 10;
                return `${r > 0 ? '+' : ''}${Number.isInteger(r) ? r : r.toFixed(1)}`;
            };
            const p1Val = (eNum > 0 && t1Num > 0) ? (t1Num - eNum) : NaN;
            const p2Val = (eNum > 0 && t2Num > 0) ? (t2Num - eNum) : NaN;
            const aidTgtPtsText = (Number.isFinite(p1Val) && Number.isFinite(p2Val))
                ? `${fmtAidPt(p1Val)} / ${fmtAidPt(p2Val)}`
                : (Number.isFinite(p1Val) ? `${fmtAidPt(p1Val)} pts` : '--');
            const aidTgtPtsPos = (Number.isFinite(p1Val) && p1Val > 0) || (Number.isFinite(p2Val) && p2Val > 0);
            const rawAidKey = String(item.id || item.sigId || '');
            const aidNarration = ((window.MasterHubEngine && typeof window.MasterHubEngine.formatNarration === 'function')
                ? window.MasterHubEngine.formatNarration({
                    symbol: displaySym,
                    optionType: rowOptType,
                    strike: rowStrike > 0 ? rowStrike : '',
                    contractLabel: item.contractLabel || '',
                    direction: item.direction || ''
                })
                : [displaySym, rowOptType, rowStrike > 0 ? rowStrike : ''].filter(Boolean).join(' ') || '--')
                .replace(/\bPUT\b/g, 'PE').replace(/\bCALL\b/g, 'CE');

            const liveNumVal = (ltpRes.isLive && Number(ltpRes.ltp) > 0)
                ? Number(ltpRes.ltp)
                : (Number(item.liveLtp) > 0 ? Number(item.liveLtp) : eNum);
            const lotNum = Number(item.lotSize) > 0 ? Number(item.lotSize) : 0;
            const pnlVal = (eNum > 0 && liveNumVal > 0) ? ((liveNumVal - eNum) * (lotNum > 0 ? lotNum : 1)) : NaN;
            const pnlText = Number.isFinite(pnlVal)
                ? `${pnlVal > 0 ? '+' : (pnlVal < 0 ? '-' : '')}₹${Math.abs(Math.round(pnlVal)).toLocaleString('en-IN')}`
                : '--';
            const pnlCls = Number.isFinite(pnlVal) ? (pnlVal > 0 ? 'is-pos' : (pnlVal < 0 ? 'is-neg' : '')) : '';
            const chgPct = (eNum > 0 && liveNumVal > 0) ? (((liveNumVal - eNum) / eNum) * 100) : NaN;
            const chgText = Number.isFinite(chgPct) ? `${chgPct > 0 ? '+' : ''}${chgPct.toFixed(2)}%` : '--';
            const chgCls = Number.isFinite(chgPct) ? (chgPct > 0 ? 'is-pos' : (chgPct < 0 ? 'is-neg' : '')) : '';
            const mhResCls = dispStatus === 'TARGET_HIT' ? 'is-win' : (dispStatus === 'SL_HIT' ? 'is-loss' : 'is-open');
            const expText = String(item.expiryTag || item.expiry || '').trim() || '--';
            const agoText = fmtAidMinAgo(tsMs);

            return `
            <tr class="${rowClasses.join(' ')}" title="Double-click to open chart with this suggestion box" data-aid-sym="${escapeHtml(scriptCode)}" data-aid-expiry="${escapeHtml(String(item.expiryTag || item.expiry || ''))}" data-aid-source="${escapeHtml(itemSource)}" data-aid-interval="${escapeHtml(itemInterval)}" data-aid-sig-id="${escapeHtml(sigIdAttr)}" data-aid-raw-id="${escapeHtml(rawAidKey)}" data-aid-sec="${escapeHtml(sigSecAttr)}" data-aid-ts="${escapeHtml(String(tsMs))}" data-aid-master="${isMaster ? '1' : '0'}" data-aid-strike="${escapeHtml(String(rowStrike))}" data-aid-opttype="${escapeHtml(rowOptType)}" data-aid-optdec="${escapeHtml(String(rowOptDec))}" data-aid-contract="${escapeHtml(String(item.contractLabel || ''))}" data-aid-entry="${escapeHtml(String(item.entry || ''))}" data-aid-dir="${escapeHtml(String(item.direction || 'BUY'))}">
                <td class="mh-num">${escapeHtml(item.dateStr || '--')}</td>
                <td class="mh-num mh-time-cell">
                    <span class="mh-time-main">${escapeHtml(item.timeStr || '--')}</span>
                    ${agoText ? `<span class="mh-min-ago">${escapeHtml(agoText)}</span>` : ''}
                </td>
                <td class="mh-tab-cell"><span class="mh-seg-badge ${segBadgeCls}">${escapeHtml(srcBadgeText)}</span>${masterTag}</td>
                <td class="mh-side-cell"><span class="mh-side-pill ${sidePillCls}">${rowOptType}</span></td>
                <td class="mh-sym-cell"><strong>${escapeHtml(displaySym)}</strong>${newTag}</td>
                <td class="mh-num">${escapeHtml(expText)}</td>
                <td class="mh-num">${rowStrike > 0 ? escapeHtml(String(rowStrike)) : '--'}</td>
                <td class="mh-narration-cell">
                    <div class="mh-narr-wrap">
                        <span class="mh-narr-txt" title="${escapeHtml(aidNarration)}">${escapeHtml(aidNarration)}</span>
                        ${aidNarration !== '--' ? `<button type="button" class="mh-copy-narr-btn" data-mh-copy="${escapeHtml(aidNarration)}" title="Copy Narration" aria-label="Copy ${escapeHtml(aidNarration)}"><i class="fa-regular fa-copy" aria-hidden="true"></i></button>` : ''}
                    </div>
                </td>
                <td class="mh-num">${lotNum > 0 ? escapeHtml(String(lotNum)) : '--'}</td>
                <td class="mh-chk-cell">
                    <input type="checkbox" class="mh-pin-chk" data-aid-lock-key="${escapeHtml(rawAidKey)}" ${isLocked ? 'checked' : ''} title="${isLocked ? 'Locked at top (uncheck to unlock)' : 'Check to pin on top'}" aria-label="Pin ${escapeHtml(displaySym)} to top">
                </td>
                <td class="mh-num mh-entry-cell"><span class="rf-entry-val">${escapeHtml(fmtAidMoney(eNum))}</span>${window.SamcoOrderBridge ? window.SamcoOrderBridge.renderTradeButtons({ symbol: scriptCode || displaySym, exchange: item.exchange || (/(GOLD|SILVER|CRUDE|NATURAL|COPPER|ZINC)/i.test(scriptCode) ? 'MCX' : (String(scriptCode).includes('SENSEX') ? 'BFO' : 'NFO')), strike: rowStrike > 0 ? rowStrike : '', optionType: rowOptType, expiry: expText !== '--' ? expText : '', entry: eNum, sl: slNum, target1: t1Num, target2: t2Num, liveLtp: liveNumVal, lotSize: lotNum, source: srcBadgeText || 'AI Digital' }) : ''}</td>
                <td class="mh-num aid-ltp-cell" title="${escapeHtml(ltpTitle)}"><span class="aid-ltp-val">${escapeHtml(String(ltpRes.text || '--').startsWith('₹') ? ltpRes.text : (Number(ltpRes.ltp) > 0 ? fmtAidMoney(ltpRes.ltp) : (ltpRes.text || '--')))}</span></td>
                <td class="mh-num mh-td-pnl ${pnlCls}">${escapeHtml(pnlText)}</td>
                <td class="mh-num is-t1">${escapeHtml(fmtAidMoney(t1Num))}</td>
                <td class="mh-num is-t2">${escapeHtml(fmtAidMoney(t2Num))}</td>
                <td class="mh-num is-sl">${escapeHtml(fmtAidMoney(slNum))}</td>
                <td class="mh-num mh-td-tgtpts ${aidTgtPtsPos ? 'is-pos' : ''}">${escapeHtml(aidTgtPtsText)}</td>
                <td><span class="mh-res-badge ${mhResCls}">${escapeHtml(String(resText || 'OPEN').toUpperCase())}</span></td>
                <td class="mh-num mh-chg-del-cell">
                    <span class="${chgCls}">${escapeHtml(chgText)}</span>
                    <button type="button" class="mh-del-row-btn aid-seen-btn ${isSeen ? 'is-seen' : 'is-unseen'}" data-aid-seen-key="${escapeHtml(rawAidKey)}" title="${isSeen ? 'Seen (click to mark as new)' : 'Mark as seen'}" aria-pressed="${isSeen ? 'true' : 'false'}" aria-label="Mark ${escapeHtml(displaySym)} as seen">
                        <i class="fa-solid ${isSeen ? 'fa-eye-slash' : 'fa-eye'}" aria-hidden="true"></i>
                    </button>
                </td>
            </tr>
        `;
        }).join('');

        const findPreparedByKey = (key) => preparedRows.find(p => String(p.item?.id || p.item?.sigId || '') === key)?.item;

        tbody.querySelectorAll('input[data-aid-lock-key]').forEach(chk => {
            chk.addEventListener('click', e => e.stopPropagation());
            chk.addEventListener('dblclick', e => e.stopPropagation());
            chk.addEventListener('change', e => {
                const key = chk.getAttribute('data-aid-lock-key') || '';
                const item = findPreparedByKey(key);
                if (!item || !window.RfNotifHub?.setRecordLocked) return;
                const hubObj = buildAidHubObj(item);
                window.RfNotifHub.setRecordLocked(hubObj, Boolean(e.target.checked));
                renderAiDigitalListTable({ skipAutoScan: true, skipPaneSync: true });
            });
        });

        tbody.querySelectorAll('.aid-seen-btn').forEach(btn => {
            btn.addEventListener('dblclick', e => e.stopPropagation());
            btn.addEventListener('click', e => {
                e.stopPropagation();
                const key = btn.getAttribute('data-aid-seen-key') || '';
                const item = findPreparedByKey(key);
                if (!item || !window.RfNotifHub?.setRecordSeen) return;
                const hubObj = buildAidHubObj(item);
                const curSeen = Boolean(window.RfNotifHub.isRecordSeen?.(hubObj));
                window.RfNotifHub.setRecordSeen(hubObj, !curSeen);
                renderAiDigitalListTable({ skipAutoScan: true, skipPaneSync: true });
            });
        });

        tbody.querySelectorAll('tr[data-aid-sym]').forEach(tr => {
            tr.addEventListener('dblclick', () => {
                requestAidNotificationPermissionOnce();
                const scriptCode = tr.getAttribute('data-aid-sym') || 'NIFTY';
                const source = tr.getAttribute('data-aid-source') || 'ai_digital';
                const interval = tr.getAttribute('data-aid-interval') || '5m';
                const sigId = tr.getAttribute('data-aid-sig-id') || '';
                const signalTimeSec = Number(tr.getAttribute('data-aid-sec')) || 0;
                openAidChartFullscreenForScript(scriptCode, { source, interval, sigId, signalTimeSec });
            });
        });

        if (staleOcRequests.size > 0) {
            refreshVisibleAidListLivePrices(Array.from(staleOcRequests.values()));
        }
    }
    window.renderAiDigitalListTable = renderAiDigitalListTable;

    async function refreshVisibleAidListLivePrices(explicitTargets = null) {
        if (aidLiveLtpRefreshInFlight) return;
        const tbody = document.getElementById('aid-list-tbody');
        if (!tbody) return;
        const rows = Array.from(tbody.querySelectorAll('tr[data-aid-sym]'));
        if (rows.length === 0) return;

        const targetMap = new Map();
        if (Array.isArray(explicitTargets) && explicitTargets.length > 0) {
            for (const entry of explicitTargets) {
                if (typeof entry === 'string') {
                    targetMap.set(entry, { code: entry, expIso: '' });
                } else if (entry && entry.code) {
                    const eIso = aidNormalizeExpIso(entry.expIso || '');
                    targetMap.set(eIso ? `${entry.code}::${eIso}` : entry.code, { code: entry.code, expIso: eIso });
                }
            }
        } else {
            for (const r of rows) {
                const c = r.getAttribute('data-aid-sym');
                if (!c) continue;
                const eIso = aidNormalizeExpIso(r.getAttribute('data-aid-expiry') || '');
                targetMap.set(eIso ? `${c}::${eIso}` : c, { code: c, expIso: eIso });
            }
        }
        const targets = Array.from(targetMap.values());
        if (targets.length === 0) return;

        aidLiveLtpRefreshInFlight = true;
        try {
            const batchSize = 6;
            const bust = Date.now();
            for (let i = 0; i < targets.length; i += batchSize) {
                const batch = targets.slice(i, i + batchSize);
                await Promise.allSettled(batch.map(async ({ code, expIso }) => {
                    try {
                        const expParam = expIso ? `&expiry=${encodeURIComponent(expIso)}` : '';
                        const res = await fetch(`/api/option-chain?symbol=${encodeURIComponent(code)}${expParam}&full=1&_t=${bust}`, { cache: 'no-store' });
                        if (!res.ok) return;
                        const data = await res.json();
                        if (data && Array.isArray(data.rows) && data.rows.length > 0) {
                            setAidLiveOcEntry(code, data);
                            if (Number.isFinite(Number(data.spotPrice)) && Number(data.spotPrice) > 0) {
                                aidLiveSpotCache.set(code, Number(data.spotPrice));
                            }
                            window.RfAiDigital?.primeOptionChainCache?.(code, data);
                            window.RfAiCharts?.primeOptionChainCache?.(code, data);
                            applyLiveOcPricesToAidListRows(code, data.expiry || expIso);
                        }
                    } catch (_) {}
                }));
            }
        } finally {
            aidLiveLtpRefreshInFlight = false;
        }
    }
    window.refreshVisibleAidListLivePrices = refreshVisibleAidListLivePrices;

    // Fast Live Option Chain LTP ticker for AI DIGITAL LIST while tab is open (refreshes every 2.5s in place)
    setInterval(() => {
        if (document.hidden) return;
        const listPane = document.getElementById('ai-digital-list-tab-content');
        if (!listPane || listPane.classList.contains('hidden')) return;
        if (sessionStorage.getItem('isLoggedIn') !== 'true') return;
        refreshVisibleAidListLivePrices();
    }, 2500);

    // Global ALT+SHIFT shortcut -> jump directly to AI DIGITAL LIST (keeping fullscreen chart tabs open)
    window.addEventListener('keydown', (e) => {
        if (e.repeat || e.ctrlKey || e.metaKey) return;
        const isAltShift = (e.key === 'Shift' && e.altKey) || (e.key === 'Alt' && e.shiftKey);
        if (!isAltShift) return;
        e.preventDefault();
        switchDirectlyToAiDigitalList();
    });

    // Auto-expire 24h highlight background without requiring a manual page reload
    setInterval(() => {
        if (document.hidden) return;
        const listPane = document.getElementById('ai-digital-list-tab-content');
        if (!listPane || listPane.classList.contains('hidden')) return;
        const nowMs = Date.now();
        document.querySelectorAll('#aid-list-tbody tr.aid-row-new[data-aid-ts]').forEach(tr => {
            const ts = Number(tr.getAttribute('data-aid-ts'));
            if (Number.isFinite(ts) && ts > 0 && (nowMs - ts) >= 24 * 60 * 60 * 1000) {
                tr.classList.remove('aid-row-new');
                tr.querySelector('.aid-new-dot')?.remove();
            }
        });
    }, 60000);

    // Background live watcher: polls both AI DIGITAL & AI CHARTS every 75s so genuinely NEW suggestions land immediately in NOTIFICATION MSG -> ALL
    setInterval(() => {
        if (document.hidden) return;
        try {
            if (sessionStorage.getItem('isLoggedIn') !== 'true') return;
            const api = aidLedgerApi();
            const nowSec = Math.floor(Date.now() / 1000);
            if (api && typeof api.isWithinLedgerSessionWindow === 'function') {
                if (api.isWithinLedgerSessionWindow(nowSec, 'NIFTY', 'ai_charts', '5m')) {
                    scanAiDigitalScriptsForLedger('indices', true, { silent: !aidScanState.indices.baselineDone });
                }
                if (api.isWithinLedgerSessionWindow(nowSec, 'RELIANCE', 'ai_charts', '5m')) {
                    scanAiDigitalScriptsForLedger('stocks', true, { silent: !aidScanState.stocks.baselineDone });
                }
            }
        } catch (_) {}
    }, 75000);

    document.addEventListener('DOMContentLoaded', () => {
        renderAiDigitalListTable();
        ['tab-ai-charts', 'tab-ai-digital', 'tab-ai-digital-list'].forEach(id => {
            document.getElementById(id)?.addEventListener('click', () => {
                requestAidNotificationPermissionOnce();
            });
        });
        document.querySelectorAll('.aid-list-tab-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                requestAidNotificationPermissionOnce();
                document.querySelectorAll('.aid-list-tab-btn').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                activeAidCategory = btn.dataset.aidCat === 'stocks' ? 'stocks' : 'indices';
                renderAiDigitalListTable();
            });
        });
        document.querySelectorAll('.aid-src-filter-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                document.querySelectorAll('.aid-src-filter-btn').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                const val = String(btn.dataset.aidSrc || 'all');
                activeAidSourceFilter = (val === 'ai_digital' || val === 'ai_charts' || val === 'candle_chart_basic') ? val : 'all';
                renderAiDigitalListTable({ skipAutoScan: true, skipPaneSync: true });
            });
        });
        document.getElementById('aid-toggle-all-seen-btn')?.addEventListener('click', e => {
            e.stopPropagation();
            const list = Array.isArray(window.__rfAidVisibleHubObjects) ? window.__rfAidVisibleHubObjects : [];
            if (!list.length || !window.RfNotifHub?.toggleVisibleSeen) return;
            window.RfNotifHub.toggleVisibleSeen(list);
            renderAiDigitalListTable({ skipAutoScan: true, skipPaneSync: true });
        });
        document.getElementById('aid-list-refresh-btn')?.addEventListener('click', () => {
            requestAidNotificationPermissionOnce();
            scanAiDigitalScriptsForLedger(activeAidCategory, true, { silent: false });
        });
        document.getElementById('aid-list-clear-btn')?.addEventListener('click', () => {
            localStorage.removeItem(AID_LIST_STORAGE_KEY);
            localStorage.removeItem(AID_LIST_LEGACY_KEY);
            aidLedgerResetEpoch += 1;
            aidScanState.indices.lastCompletedAt = 0;
            aidScanState.indices.baselineDone = false;
            aidScanState.stocks.lastCompletedAt = 0;
            aidScanState.stocks.baselineDone = false;
            renderAiDigitalListTable({ skipAutoScan: true, skipPaneSync: true });
        });
        setTimeout(() => {
            try {
                if (typeof scanAiDigitalScriptsForLedger === 'function') {
                    scanAiDigitalScriptsForLedger('indices', true, { silent: true });
                    scanAiDigitalScriptsForLedger('stocks', true, { silent: true });
                }
            } catch (_) {}
        }, 400);
    });

    window.RfAiCharts = createAiWorkspace({
        idPrefix: 'aic',
        tabContentId: 'ai-charts-tab-content',
        bodyFsClass: 'aic-grid-fullscreen',
        mode: 'standard'
    });
    window.RfAiDigital = createAiWorkspace({
        idPrefix: 'aid',
        tabContentId: 'ai-digital-tab-content',
        bodyFsClass: 'aid-grid-fullscreen',
        mode: 'digital'
    });
    window.initAiChartsTab = window.RfAiCharts.init;
    window.initAiDigitalTab = window.RfAiDigital.init;
})();

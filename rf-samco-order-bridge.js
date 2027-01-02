// =========================================================================
// Rahul Finance — Unified SAMCO Quick-Order Bridge
// Connects every Entry Signal (Suggestion Boxes & Signal Tables across all
// tabs) directly to the SAMCO tab's Quick-Order Execution Form without
// altering existing /api/samco-proxy, /api/samco-ws, or trading logic.
// =========================================================================
(function initSamcoOrderBridge() {
    'use strict';

    const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

    const SYMBOL_ALIAS_MAP = {
        'NIFTY 50': 'NIFTY',
        'NIFTY50': 'NIFTY',
        '^NSEI': 'NIFTY',
        'BANK NIFTY': 'BANKNIFTY',
        '^NSEBANK': 'BANKNIFTY',
        'FIN NIFTY': 'FINNIFTY',
        'NIFTY_FIN_SERVICE': 'FINNIFTY',
        'MIDCAP NIFTY': 'MIDCPNIFTY',
        'MIDCP NIFTY': 'MIDCPNIFTY',
        '^NSEMDCP50': 'MIDCPNIFTY',
        '^BSESN': 'SENSEX',
        'BSE SENSEX': 'SENSEX',
        'GOLD MINI': 'GOLDM',
        'GOLD_INR': 'GOLD',
        'GOLDM_INR': 'GOLDM',
        'SILVER MINI': 'SILVERM',
        'SILVER_INR': 'SILVER',
        'SILVERM_INR': 'SILVERM',
        'CRUDE OIL': 'CRUDEOIL',
        'CRUDE': 'CRUDEOIL',
        'NATURAL GAS': 'NATURALGAS',
        'NATGAS': 'NATURALGAS'
    };

    const MCX_ROOTS = new Set([
        'GOLD', 'GOLDM', 'GOLDGUINEA', 'GOLDPETAL', 'SILVER', 'SILVERM', 'SILVERMIC',
        'CRUDEOIL', 'CRUDEOILM', 'NATURALGAS', 'NATGASMINI', 'COPPER', 'ZINC', 'ZINCMINI',
        'ALUMINIUM', 'LEAD', 'NICKEL', 'MENTHAOIL', 'COTTON'
    ]);

    const BFO_ROOTS = new Set(['SENSEX', 'BANKEX', 'SENSEX50']);

    const DEFAULT_LOT_SIZES = {
        NIFTY: 75,
        BANKNIFTY: 30,
        FINNIFTY: 65,
        MIDCPNIFTY: 120,
        SENSEX: 20,
        BANKEX: 30,
        GOLD: 100,
        GOLDM: 10,
        SILVER: 30,
        SILVERM: 5,
        CRUDEOIL: 100,
        CRUDEOILM: 10,
        NATURALGAS: 1250,
        NATGASMINI: 250,
        COPPER: 2500,
        ZINC: 5000,
        ALUMINIUM: 5000,
        LEAD: 5000,
        RELIANCE: 500,
        TCS: 175,
        HDFCBANK: 550,
        INFY: 400,
        ICICIBANK: 700,
        SBIN: 750,
        TATAMOTORS: 800,
        LT: 175,
        BHARTIARTL: 475,
        AXISBANK: 625,
        KOTAKBANK: 400,
        ITC: 1600,
        MARUTI: 100,
        BAJFINANCE: 125
    };

    function escapeAttr(val) {
        return String(val ?? '')
            .replace(/&/g, '&amp;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
    }

    function escapeHtml(val) {
        return String(val ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
    }

    function toPositiveNum(val) {
        if (val === null || val === undefined || val === '') return 0;
        const n = Number(String(val).replace(/[^0-9.-]/g, ''));
        return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
    }

    function normalizeBaseSymbol(raw) {
        let s = String(raw || '').trim().toUpperCase();
        if (!s) return '';
        s = s.replace(/\.(NS|BO)$/i, '').replace(/\s+(CALL|PUT|CE|PE|FUT)\b.*$/i, '').trim();
        if (SYMBOL_ALIAS_MAP[s]) return SYMBOL_ALIAS_MAP[s];
        // Strip trailing strike digits if someone passed "NIFTY 25200"
        const m = s.match(/^([A-Z&_-]+(?:\s+[A-Z]+)?)\s+\d{2,6}(?:\.\d+)?$/);
        if (m) {
            const head = m[1].trim();
            if (SYMBOL_ALIAS_MAP[head]) return SYMBOL_ALIAS_MAP[head];
            return head.replace(/\s+/g, '');
        }
        return s.replace(/\s+/g, '');
    }

    function parseExpiry(raw) {
        const s = String(raw || '').trim().toUpperCase();
        if (!s || s === '--') return { day: '', mon: '', yy: '', yyyy: '', display: '' };

        // 25JAN2027 or 05JAN27 or 25-JAN-2027 or 25 JAN 2027
        let m = s.match(/^(\d{1,2})[\s\-/]*([A-Z]{3})[\s\-/]*(\d{2}|\d{4})?$/);
        if (m) {
            const day = String(m[1]).padStart(2, '0');
            const mon = m[2];
            const rawYr = m[3] || '';
            const yyyy = rawYr.length === 4 ? rawYr : (rawYr.length === 2 ? `20${rawYr}` : '');
            const yy = yyyy ? yyyy.slice(-2) : '';
            const display = `${day}${mon}${yyyy}`;
            return { day, mon, yy, yyyy, display };
        }

        // 2027-01-25
        m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (m) {
            const yyyy = m[1];
            const mi = Math.max(0, Math.min(11, parseInt(m[2], 10) - 1));
            const day = m[3];
            const mon = MONTHS[mi] || '';
            const yy = yyyy.slice(-2);
            return { day, mon, yy, yyyy, display: `${day}${mon}${yyyy}` };
        }

        // JAN 2027 / 27JAN
        m = s.match(/^([A-Z]{3})[\s\-]*(\d{2}|\d{4})$/);
        if (m) {
            const mon = m[1];
            const yyyy = m[2].length === 4 ? m[2] : `20${m[2]}`;
            return { day: '', mon, yy: yyyy.slice(-2), yyyy, display: `${mon}${yyyy}` };
        }

        return { day: '', mon: '', yy: '', yyyy: '', display: s };
    }

    function resolveOptionType(raw) {
        const s = String(raw || '').trim().toUpperCase();
        if (s === 'PE' || s === 'PUT' || s.includes('PUT')) return 'PE';
        if (s === 'CE' || s === 'CALL' || s.includes('CALL')) return 'CE';
        if (s === 'FUT' || s.includes('FUT')) return 'FUT';
        if (s === 'EQ' || s === 'CASH' || s === 'STOCK') return 'EQ';
        return '';
    }

    function resolveExchangeSegment(payload) {
        const rawEx = String(payload.exchange || payload.segment || payload.tab || '').trim().toUpperCase();
        const root = normalizeBaseSymbol(payload.symbol || payload.symbolBase || payload.scriptCode || '');
        const optType = resolveOptionType(payload.optionType || payload.optType || payload.contractLabel || '');
        const hasDerivative = optType === 'CE' || optType === 'PE' || optType === 'FUT' || toPositiveNum(payload.strike) > 0;

        if (rawEx === 'MCX' || rawEx.includes('MCX') || rawEx.includes('COMMOD') || MCX_ROOTS.has(root)) {
            return 'MCX';
        }
        if (rawEx === 'BFO' || BFO_ROOTS.has(root)) {
            return hasDerivative ? 'BFO' : 'BSE';
        }
        if (rawEx === 'BSE' && !hasDerivative) return 'BSE';
        if (rawEx === 'NSE' && !hasDerivative) return 'NSE';
        if (rawEx === 'NFO') return 'NFO';
        return hasDerivative ? 'NFO' : 'NSE';
    }

    function resolveDefaultLotSize(symbol, exchange, providedLot) {
        const n = Math.round(Number(providedLot) || 0);
        if (n > 0) return n;
        const root = normalizeBaseSymbol(symbol);
        if (!root) return 1;
        if (exchange === 'NSE' || exchange === 'BSE') return 1;
        try {
            const engLot = window.DemoTradingEngine?.getDefaultLotSize?.(root, 'OPTION');
            if (Number(engLot) > 0) return Math.round(Number(engLot));
        } catch (_) { /* ignore */ }
        try {
            const aiLots = window.RfAiChartsEngine?.SEGMENT_LOT_SIZES;
            if (aiLots && Number(aiLots[root]) > 0) return Math.round(Number(aiLots[root]));
        } catch (_) { /* ignore */ }
        return DEFAULT_LOT_SIZES[root] || 1;
    }

    function formatStrikeToken(strike) {
        const n = Number(String(strike ?? '').replace(/[^0-9.]/g, ''));
        if (!Number.isFinite(n) || n <= 0) return '';
        return Number.isInteger(n) ? String(n) : String(n).replace(/\.0+$/, '');
    }

    function formatSamcoSymbol(payload) {
        const root = normalizeBaseSymbol(payload.symbol || payload.symbolBase || payload.scriptCode || payload.contractLabel || '');
        if (!root) return '';
        const optType = resolveOptionType(payload.optionType || payload.optType || '');
        const strikeTok = formatStrikeToken(payload.strike || payload.optStrike || '');
        const exp = parseExpiry(payload.expiry || payload.expiryTag || '');

        if ((optType === 'CE' || optType === 'PE') && strikeTok) {
            if (exp.yy && exp.mon) {
                return `${root}${exp.yy}${exp.mon}${strikeTok}${optType}`;
            }
            if (exp.mon) {
                return `${root}${exp.day || ''}${exp.mon}${strikeTok}${optType}`;
            }
            return `${root}${strikeTok}${optType}`;
        }
        if (optType === 'FUT') {
            if (exp.yy && exp.mon) return `${root}${exp.yy}${exp.mon}FUT`;
            return `${root}FUT`;
        }
        return `${root}-EQ`;
    }

    function normalizePayload(raw, overrideSide) {
        const src = raw && typeof raw === 'object' ? raw : {};
        const baseSymbol = normalizeBaseSymbol(src.symbol || src.symbolBase || src.scriptCode || src.contractLabel || '');
        const exchange = resolveExchangeSegment({ ...src, symbol: baseSymbol });
        const strikeNum = Number(String(src.strike ?? src.optStrike ?? '').replace(/[^0-9.]/g, ''));
        const strike = Number.isFinite(strikeNum) && strikeNum > 0 ? formatStrikeToken(strikeNum) : '';
        const optType = resolveOptionType(src.optionType || src.optType || (strike ? 'CE' : 'EQ'));
        const exp = parseExpiry(src.expiry || src.expiryTag || '');
        const transactionType = String(overrideSide || src.transactionType || src.side || 'BUY').toUpperCase() === 'SELL' ? 'SELL' : 'BUY';
        const entryPrice = toPositiveNum(src.entryPrice ?? src.entry ?? src.optEntry);
        const stopLoss = toPositiveNum(src.stopLoss ?? src.sl ?? src.sl1);
        const target1 = toPositiveNum(src.target1 ?? src.tgt1);
        const target2 = toPositiveNum(src.target2 ?? src.tgt2);
        const liveLtp = toPositiveNum(src.liveLtp ?? src.ltp ?? entryPrice);
        const lotSize = resolveDefaultLotSize(baseSymbol, exchange, src.lotSize);
        const tradingSymbol = formatSamcoSymbol({
            symbol: baseSymbol,
            strike,
            optionType: optType,
            expiry: exp.display || src.expiry || src.expiryTag || ''
        });

        return {
            exchange,
            segment: exchange,
            tradingSymbol,
            baseSymbol,
            strike,
            optionType: optType || 'EQ',
            expiry: exp.display || String(src.expiry || src.expiryTag || '').trim(),
            transactionType,
            entryPrice,
            stopLoss,
            target1,
            target2,
            liveLtp,
            lotSize,
            lots: Math.max(1, Math.round(Number(src.lots) || 1)),
            source: String(src.source || src.tab || '').trim(),
            selectedAt: Date.now()
        };
    }

    function renderTradeButtons(payload, opts) {
        const o = opts || {};
        const compact = o.compact !== false;
        const clean = {
            symbol: normalizeBaseSymbol(payload.symbol || payload.symbolBase || payload.scriptCode || payload.contractLabel || ''),
            exchange: payload.exchange || payload.segment || payload.tab || '',
            strike: formatStrikeToken(payload.strike ?? payload.optStrike ?? ''),
            optionType: resolveOptionType(payload.optionType || payload.optType || '') || (toPositiveNum(payload.strike ?? payload.optStrike) > 0 ? 'CE' : 'EQ'),
            expiry: String(payload.expiry || payload.expiryTag || '').trim(),
            entry: toPositiveNum(payload.entry ?? payload.entryPrice ?? payload.optEntry),
            sl: toPositiveNum(payload.sl ?? payload.sl1 ?? payload.stopLoss),
            target1: toPositiveNum(payload.target1 ?? payload.tgt1),
            target2: toPositiveNum(payload.target2 ?? payload.tgt2),
            liveLtp: toPositiveNum(payload.liveLtp ?? payload.ltp),
            lotSize: Math.round(Number(payload.lotSize) || 0),
            source: String(payload.source || '').trim()
        };
        if (!clean.symbol) return '';
        const jsonAttr = escapeAttr(JSON.stringify(clean));
        const cls = compact ? 'rf-entry-trade-btns is-compact' : 'rf-entry-trade-btns';
        return `<span class="${cls}" data-rf-stop-dbl="1">` +
            `<button type="button" class="rf-qo-btn is-buy" data-rf-qo-side="BUY" data-rf-qo="${jsonAttr}" title="Pre-fill BUY ${escapeAttr(clean.symbol)} in SAMCO">BUY</button>` +
            `<button type="button" class="rf-qo-btn is-sell" data-rf-qo-side="SELL" data-rf-qo="${jsonAttr}" title="Pre-fill SELL ${escapeAttr(clean.symbol)} in SAMCO">SELL</button>` +
            `</span>`;
    }

    // ---------------------------------------------------------------------
    // SAMCO Quick-Order Panel DOM Binding & Live Quantity Calculation
    // ---------------------------------------------------------------------
    const panelState = {
        activeOrder: null,
        side: 'BUY',
        collapsed: false,
        submitting: false
    };

    function qs(id) {
        return document.getElementById(id);
    }

    function fmtInr(v) {
        const n = Number(v);
        if (!Number.isFinite(n)) return '₹0';
        return `₹${Math.round(n).toLocaleString('en-IN')}`;
    }

    function setPanelStatus(msg, tone) {
        const el = qs('samco-qo-status');
        if (!el) return;
        if (!msg) {
            el.textContent = '';
            el.className = 'samco-qo-status hidden';
            return;
        }
        el.textContent = msg;
        el.className = `samco-qo-status is-${tone || 'info'}`;
    }

    function syncSideButtons(side) {
        panelState.side = side === 'SELL' ? 'SELL' : 'BUY';
        const buyBtn = qs('samco-qo-side-buy');
        const sellBtn = qs('samco-qo-side-sell');
        const placeBtn = qs('samco-qo-place-btn');
        const panel = qs('samco-qo-panel');
        if (buyBtn) buyBtn.classList.toggle('active', panelState.side === 'BUY');
        if (sellBtn) sellBtn.classList.toggle('active', panelState.side === 'SELL');
        if (panel) {
            panel.classList.toggle('is-side-buy', panelState.side === 'BUY');
            panel.classList.toggle('is-side-sell', panelState.side === 'SELL');
        }
        if (placeBtn) {
            const sym = (qs('samco-qo-symbol')?.value || '').trim() || 'ORDER';
            placeBtn.className = `samco-qo-place-btn ${panelState.side === 'BUY' ? 'is-buy' : 'is-sell'}`;
            placeBtn.innerHTML = `<i class="fa-solid fa-bolt" aria-hidden="true"></i> Place ${panelState.side} · ${escapeHtml(sym)}`;
        }
    }

    function recalcQty() {
        const lotsEl = qs('samco-qo-lots');
        const lotSizeEl = qs('samco-qo-lotsize');
        const qtyEl = qs('samco-qo-total-qty');
        const valEl = qs('samco-qo-est-value');
        const priceEl = qs('samco-qo-price');
        const lots = Math.max(0, Math.floor(Number(lotsEl?.value) || 0));
        const lotSize = Math.max(1, Math.floor(Number(lotSizeEl?.value) || 1));
        const totalQty = lots * lotSize;
        if (qtyEl) qtyEl.textContent = totalQty.toLocaleString('en-IN');
        const px = Number(priceEl?.value) || 0;
        if (valEl) valEl.textContent = px > 0 && totalQty > 0 ? fmtInr(totalQty * px) : '--';
        syncSideButtons(panelState.side);
    }

    function syncOrderTypeFields() {
        const typeEl = qs('samco-qo-order-type');
        const priceEl = qs('samco-qo-price');
        const orderType = String(typeEl?.value || 'LIMIT').toUpperCase();
        if (priceEl) {
            priceEl.disabled = orderType === 'MARKET' || orderType === 'SL-M';
            priceEl.title = priceEl.disabled ? 'Price is determined by market execution' : 'Order Entry Price';
        }
        recalcQty();
    }

    function setCollapsed(collapsed) {
        panelState.collapsed = Boolean(collapsed);
        const body = qs('samco-qo-body');
        const btn = qs('samco-qo-toggle-btn');
        if (body) body.classList.toggle('hidden', panelState.collapsed);
        if (btn) {
            btn.innerHTML = panelState.collapsed
                ? '<i class="fa-solid fa-chevron-down" aria-hidden="true"></i> Show Order Form'
                : '<i class="fa-solid fa-chevron-up" aria-hidden="true"></i> Hide';
        }
    }

    function populateOrderForm(order) {
        const exEl = qs('samco-qo-exchange');
        const symEl = qs('samco-qo-symbol');
        const baseEl = qs('samco-qo-base');
        const strikeEl = qs('samco-qo-strike');
        const optEl = qs('samco-qo-opttype');
        const expEl = qs('samco-qo-expiry');
        const priceEl = qs('samco-qo-price');
        const slEl = qs('samco-qo-sl');
        const lotSizeEl = qs('samco-qo-lotsize');
        const lotsEl = qs('samco-qo-lots');
        const prodEl = qs('samco-qo-product');
        const srcBadge = qs('samco-qo-source-badge');

        if (exEl) exEl.value = order.exchange || 'NFO';
        if (symEl) symEl.value = order.tradingSymbol || '';
        if (baseEl) baseEl.value = order.baseSymbol || '';
        if (strikeEl) strikeEl.value = order.strike || '';
        if (optEl) optEl.value = order.optionType || 'EQ';
        if (expEl) expEl.value = order.expiry || '';
        if (priceEl) priceEl.value = order.entryPrice > 0 ? order.entryPrice.toFixed(2) : '';
        if (slEl) slEl.value = order.stopLoss > 0 ? order.stopLoss.toFixed(2) : '';
        if (lotSizeEl) lotSizeEl.value = String(Math.max(1, order.lotSize || 1));
        if (lotsEl) lotsEl.value = String(Math.max(1, order.lots || 1));
        if (prodEl) {
            prodEl.value = (order.exchange === 'NSE' || order.exchange === 'BSE') ? 'CNC' : 'NRML';
        }
        if (srcBadge) {
            if (order.source) {
                srcBadge.textContent = order.source;
                srcBadge.classList.remove('hidden');
            } else {
                srcBadge.classList.add('hidden');
            }
        }

        syncSideButtons(order.transactionType);
        syncOrderTypeFields();
        recalcQty();
        setPanelStatus('', 'info');
    }

    function focusLotsInput() {
        const doFocus = () => {
            const lotsEl = qs('samco-qo-lots');
            if (!lotsEl) return;
            try {
                lotsEl.focus({ preventScroll: false });
                lotsEl.select();
            } catch (_) {
                try { lotsEl.focus(); } catch (__) {}
            }
        };
        requestAnimationFrame(() => {
            doFocus();
            setTimeout(doFocus, 90);
            setTimeout(doFocus, 220);
        });
    }

    function copyText(text) {
        if (!text) return Promise.resolve(false);
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            return navigator.clipboard.writeText(text).then(() => true).catch(() => false);
        }
        try {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.focus();
            ta.select();
            const ok = document.execCommand('copy');
            document.body.removeChild(ta);
            return Promise.resolve(ok);
        } catch (_) {
            return Promise.resolve(false);
        }
    }

    async function handlePlaceOrder() {
        if (panelState.submitting) return;
        const exchange = String(qs('samco-qo-exchange')?.value || 'NFO').trim();
        const tradingSymbol = String(qs('samco-qo-symbol')?.value || '').trim().toUpperCase();
        const baseSymbol = String(qs('samco-qo-base')?.value || '').trim().toUpperCase();
        const strike = String(qs('samco-qo-strike')?.value || '').trim();
        const optionType = String(qs('samco-qo-opttype')?.value || 'EQ').trim().toUpperCase();
        const expiry = String(qs('samco-qo-expiry')?.value || '').trim().toUpperCase();
        const orderType = String(qs('samco-qo-order-type')?.value || 'LIMIT').trim().toUpperCase();
        const productType = String(qs('samco-qo-product')?.value || 'NRML').trim().toUpperCase();
        const lots = Math.max(0, Math.floor(Number(qs('samco-qo-lots')?.value) || 0));
        const lotSize = Math.max(1, Math.floor(Number(qs('samco-qo-lotsize')?.value) || 1));
        const quantity = lots * lotSize;
        const price = Number(qs('samco-qo-price')?.value) || 0;
        const stopLoss = Number(qs('samco-qo-sl')?.value) || 0;

        if (!tradingSymbol) {
            setPanelStatus('Please select a valid Entry Signal or enter a SAMCO Trading Symbol.', 'error');
            return;
        }
        if (lots < 1 || quantity < 1) {
            setPanelStatus('Number of Lots must be at least 1.', 'error');
            focusLotsInput();
            return;
        }

        const payload = {
            exchange,
            tradingSymbol,
            symbol: baseSymbol || tradingSymbol,
            strike,
            optionType,
            expiry,
            transactionType: panelState.side,
            orderType,
            productType,
            lots,
            lotSize,
            quantity,
            price: (orderType === 'MARKET' || orderType === 'SL-M') ? 0 : price,
            triggerPrice: (orderType === 'SL' || orderType === 'SL-M') ? (stopLoss || price) : 0,
            stopLoss,
            source: panelState.activeOrder?.source || ''
        };

        const endpoint = String(window.__RF_SAMCO_ORDER_ENDPOINT__ || '/api/samco-order');
        const placeBtn = qs('samco-qo-place-btn');
        panelState.submitting = true;
        if (placeBtn) placeBtn.disabled = true;
        setPanelStatus(`Sending ${payload.transactionType} ${payload.tradingSymbol} (Qty ${quantity})...`, 'info');

        try {
            const res = await fetch(endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            const data = await res.json().catch(() => ({}));
            if (res.ok && data && (data.status === 'Success' || data.ok === true || data.orderNumber)) {
                const oid = data.orderNumber || data.orderId || 'OK';
                setPanelStatus(`Order placed: ${payload.transactionType} ${payload.tradingSymbol} × ${quantity} (ID: ${oid})`, 'success');
                window.showNotification?.(`SAMCO ${payload.transactionType} order placed: ${payload.tradingSymbol} (${quantity})`, 'success');
            } else if (res.status === 404 || res.status === 405 || res.status === 501 || res.status === 503) {
                await copyText(tradingSymbol);
                setPanelStatus(
                    `Ready: ${payload.transactionType} ${tradingSymbol} · ${lots} lot(s) = ${quantity} qty. Symbol copied — SAMCO Trade API / Static IP backend (${endpoint}) is not connected yet, so place directly in SAMCO Web below.`,
                    'warn'
                );
            } else {
                const errMsg = data?.error || data?.message || data?.statusMessage || `HTTP ${res.status}`;
                setPanelStatus(`Order rejected: ${errMsg}`, 'error');
            }
        } catch (_) {
            await copyText(tradingSymbol);
            setPanelStatus(
                `Ready: ${payload.transactionType} ${tradingSymbol} · Qty ${quantity}. Symbol copied — connect your SAMCO Trade API backend (${endpoint}) or execute directly in SAMCO Web below.`,
                'warn'
            );
        } finally {
            panelState.submitting = false;
            if (placeBtn) placeBtn.disabled = false;
        }
    }

    function bindPanelEvents() {
        const panel = qs('samco-qo-panel');
        if (!panel || panel.dataset.qoWired === '1') return;
        panel.dataset.qoWired = '1';

        qs('samco-qo-side-buy')?.addEventListener('click', () => syncSideButtons('BUY'));
        qs('samco-qo-side-sell')?.addEventListener('click', () => syncSideButtons('SELL'));
        qs('samco-qo-toggle-btn')?.addEventListener('click', () => setCollapsed(!panelState.collapsed));
        qs('samco-qo-order-type')?.addEventListener('change', syncOrderTypeFields);
        qs('samco-qo-lots')?.addEventListener('input', recalcQty);
        qs('samco-qo-lotsize')?.addEventListener('input', recalcQty);
        qs('samco-qo-price')?.addEventListener('input', recalcQty);
        qs('samco-qo-symbol')?.addEventListener('input', () => syncSideButtons(panelState.side));

        qs('samco-qo-copy-btn')?.addEventListener('click', async () => {
            const sym = String(qs('samco-qo-symbol')?.value || '').trim();
            if (!sym) return;
            const ok = await copyText(sym);
            setPanelStatus(ok ? `Copied SAMCO symbol: ${sym}` : `Symbol: ${sym}`, ok ? 'success' : 'info');
        });

        qs('samco-qo-place-btn')?.addEventListener('click', handlePlaceOrder);

        // Allow pressing Enter inside Lots input to immediately trigger Place Order
        qs('samco-qo-lots')?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                handlePlaceOrder();
            }
        });

        // Recompute trading symbol when base/strike/opttype/expiry are edited manually
        ['samco-qo-base', 'samco-qo-strike', 'samco-qo-opttype', 'samco-qo-expiry'].forEach(id => {
            qs(id)?.addEventListener('input', () => {
                const sym = formatSamcoSymbol({
                    symbol: qs('samco-qo-base')?.value || '',
                    strike: qs('samco-qo-strike')?.value || '',
                    optionType: qs('samco-qo-opttype')?.value || '',
                    expiry: qs('samco-qo-expiry')?.value || ''
                });
                if (sym && qs('samco-qo-symbol')) qs('samco-qo-symbol').value = sym;
                syncSideButtons(panelState.side);
            });
        });

        recalcQty();
    }

    function openOrder(rawPayload, overrideSide) {
        bindPanelEvents();
        const order = normalizePayload(rawPayload, overrideSide);
        panelState.activeOrder = order;
        window.__rfSamcoPendingOrder = order;

        // Exit any fullscreen overlay modals cleanly before switching to SAMCO tab
        document.body.classList.remove('rf-leader-focus-mode', 'wa-fullscreen-mode');
        const strikeClose = document.getElementById('mh-sc-close-btn');
        const strikeModal = document.getElementById('mh-strike-chart-modal');
        if (strikeModal && !strikeModal.classList.contains('hidden') && strikeClose) {
            strikeClose.click();
        }

        // Switch to SAMCO tab (in Normal Mode so Quick-Order panel sits right above the portal)
        window.__rfSamcoOpenFullscreenOnce = false;
        const tabSamco = document.getElementById('tab-samco-web');
        if (tabSamco) tabSamco.click();

        setCollapsed(false);
        populateOrderForm(order);
        focusLotsInput();

        try {
            window.dispatchEvent(new CustomEvent('rf:samco-order-selected', { detail: order }));
        } catch (_) { /* ignore */ }

        return order;
    }

    // Single delegated listener so BUY / SELL buttons work everywhere without
    // interfering with row double-click (chart open) or card dragging.
    function installGlobalDelegation() {
        if (document.body?.dataset?.samcoQoDelegated === '1') return;
        if (document.body) document.body.dataset.samcoQoDelegated = '1';

        const stopOnly = (e) => {
            if (e.target && e.target.closest('.rf-qo-btn, .rf-entry-trade-btns')) {
                e.stopPropagation();
            }
        };
        document.addEventListener('pointerdown', stopOnly, true);
        document.addEventListener('mousedown', stopOnly, true);
        document.addEventListener('dblclick', (e) => {
            const hit = e.target && e.target.closest('.rf-qo-btn, .rf-entry-trade-btns');
            if (hit) {
                e.preventDefault();
                e.stopPropagation();
            }
        }, true);

        document.addEventListener('click', (e) => {
            const btn = e.target && e.target.closest('.rf-qo-btn[data-rf-qo-side]');
            if (!btn) return;
            e.preventDefault();
            e.stopPropagation();
            const side = btn.getAttribute('data-rf-qo-side') === 'SELL' ? 'SELL' : 'BUY';
            let payload = {};
            try {
                payload = JSON.parse(btn.getAttribute('data-rf-qo') || '{}');
            } catch (_) {
                payload = {};
            }
            openOrder(payload, side);
        }, true);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => {
            bindPanelEvents();
            installGlobalDelegation();
        });
    } else {
        bindPanelEvents();
        installGlobalDelegation();
    }

    window.SamcoOrderBridge = {
        formatSamcoSymbol,
        resolveExchangeSegment,
        resolveDefaultLotSize,
        normalizePayload,
        renderTradeButtons,
        openOrder,
        focusLotsInput,
        getActiveOrder: () => panelState.activeOrder
    };
})();

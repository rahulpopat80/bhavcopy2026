// =========================================================================
// Rahul Finance — Demo Trading Engine (Pure Calculation & Symbol Helpers)
// Supports NIFTY 50, BANK NIFTY, SENSEX, GOLD MINI, SILVER MINI,
// all NSE F&O stocks, and all NSE listed cash equities.
// Works identically in browser (window.DemoTradingEngine) and Node tests.
// =========================================================================
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.DemoTradingEngine = factory();
    }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    const MONTHS_SHORT = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

    const PRESET_SCRIPTS = [
        { symbol: 'NIFTY', display: 'NIFTY', label: 'NIFTY 50', yahooSymbol: '^NSEI', ocSymbol: 'NIFTY', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 75, strikeStep: 50, isIndex: true },
        { symbol: 'BANKNIFTY', display: 'BANKNIFTY', label: 'BANK NIFTY', yahooSymbol: '^NSEBANK', ocSymbol: 'BANKNIFTY', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 30, strikeStep: 100, isIndex: true },
        { symbol: 'SENSEX', display: 'SENSEX', label: 'SENSEX', yahooSymbol: '^BSESN', ocSymbol: 'SENSEX', exchangeFno: 'BFO', exchangeCash: 'BSE', lotSize: 20, strikeStep: 100, isIndex: true },
        { symbol: 'GOLDM', display: 'GOLDM', label: 'GOLD MINI', yahooSymbol: 'GOLDM_INR', ocSymbol: 'GOLDM', exchangeFno: 'MCX', exchangeCash: 'MCX', lotSize: 10, strikeStep: 100, isMcx: true },
        { symbol: 'SILVERM', display: 'SILVERM', label: 'SILVER MINI', yahooSymbol: 'SILVERM_INR', ocSymbol: 'SILVERM', exchangeFno: 'MCX', exchangeCash: 'MCX', lotSize: 5, strikeStep: 250, isMcx: true },
        { symbol: 'FINNIFTY', display: 'FINNIFTY', label: 'FIN NIFTY', yahooSymbol: 'NIFTY_FIN_SERVICE.NS', ocSymbol: 'FINNIFTY', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 65, strikeStep: 50, isIndex: true },
        { symbol: 'MIDCPNIFTY', display: 'MIDCPNIFTY', label: 'MIDCAP NIFTY', yahooSymbol: '^NSEMDCP50', ocSymbol: 'MIDCPNIFTY', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 120, strikeStep: 25, isIndex: true },
        { symbol: 'RELIANCE', display: 'RELIANCE', label: 'RELIANCE', yahooSymbol: 'RELIANCE.NS', ocSymbol: 'RELIANCE', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 500, strikeStep: 10 },
        { symbol: 'TCS', display: 'TCS', label: 'TCS', yahooSymbol: 'TCS.NS', ocSymbol: 'TCS', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 175, strikeStep: 20 },
        { symbol: 'HDFCBANK', display: 'HDFCBANK', label: 'HDFCBANK', yahooSymbol: 'HDFCBANK.NS', ocSymbol: 'HDFCBANK', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 550, strikeStep: 10 },
        { symbol: 'ICICIBANK', display: 'ICICIBANK', label: 'ICICIBANK', yahooSymbol: 'ICICIBANK.NS', ocSymbol: 'ICICIBANK', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 700, strikeStep: 10 },
        { symbol: 'SBIN', display: 'SBIN', label: 'SBIN', yahooSymbol: 'SBIN.NS', ocSymbol: 'SBIN', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 750, strikeStep: 10 },
        { symbol: 'INFY', display: 'INFY', label: 'INFY', yahooSymbol: 'INFY.NS', ocSymbol: 'INFY', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 400, strikeStep: 20 },
        { symbol: 'LT', display: 'LT', label: 'LT', yahooSymbol: 'LT.NS', ocSymbol: 'LT', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 150, strikeStep: 20 },
        { symbol: 'TRENT', display: 'TRENT', label: 'TRENT', yahooSymbol: 'TRENT.NS', ocSymbol: 'TRENT', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 100, strikeStep: 50 },
        { symbol: 'TATAMOTORS', display: 'TATAMOTORS', label: 'TATAMOTORS', yahooSymbol: 'TMPV.NS', ocSymbol: 'TATAMOTORS', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 550, strikeStep: 10 },
        { symbol: 'AXISBANK', display: 'AXISBANK', label: 'AXISBANK', yahooSymbol: 'AXISBANK.NS', ocSymbol: 'AXISBANK', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 625, strikeStep: 10 },
        { symbol: 'BAJFINANCE', display: 'BAJFINANCE', label: 'BAJFINANCE', yahooSymbol: 'BAJFINANCE.NS', ocSymbol: 'BAJFINANCE', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 125, strikeStep: 50 },
        { symbol: 'HCLTECH', display: 'HCLTECH', label: 'HCLTECH', yahooSymbol: 'HCLTECH.NS', ocSymbol: 'HCLTECH', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 350, strikeStep: 20 }
    ];

    const PRESET_MAP = new Map();
    PRESET_SCRIPTS.forEach(p => {
        PRESET_MAP.set(p.symbol, p);
    });

    function normalizeScriptInput(raw) {
        const cleaned = String(raw || '')
            .trim()
            .toUpperCase()
            .replace(/\.NS$/i, '')
            .replace(/\.BO$/i, '');
        const compact = cleaned.replace(/[^A-Z0-9]/g, '');
        if (!compact) return '';
        if (compact === 'NIFTY50' || compact === 'NIFTY' || compact === 'NSEI') return 'NIFTY';
        if (compact === 'BANKNIFTY' || compact === 'NIFTYBANK' || compact === 'NSEBANK') return 'BANKNIFTY';
        if (compact === 'SENSEX' || compact === 'BSESENSEX' || compact === 'BSESN') return 'SENSEX';
        if (compact === 'GOLDMINI' || compact === 'GOLDM' || compact === 'GOLDMINR') return 'GOLDM';
        if (compact === 'SILVERMINI' || compact === 'SILVERM' || compact === 'SILVERMINR') return 'SILVERM';
        if (compact === 'FINNIFTY' || compact === 'NIFTYFIN' || compact === 'NIFTYFINSERVICE') return 'FINNIFTY';
        if (compact === 'MIDCPNIFTY' || compact === 'MIDCAPNIFTY') return 'MIDCPNIFTY';
        return cleaned.replace(/\s+/g, '');
    }

    function resolveScriptMeta(rawSymbol) {
        const sym = normalizeScriptInput(rawSymbol);
        if (!sym) return null;
        if (PRESET_MAP.has(sym)) {
            return { ...PRESET_MAP.get(sym) };
        }
        // Any other NSE listed company from master database
        return {
            symbol: sym,
            display: sym,
            label: sym,
            yahooSymbol: `${sym}.NS`,
            ocSymbol: sym,
            exchangeFno: 'NFO',
            exchangeCash: 'NSE',
            lotSize: 250,
            strikeStep: 10,
            isCustomCashOrFno: true
        };
    }

    function getDefaultLotSize(symbol, instrumentType = 'OPTION') {
        const meta = resolveScriptMeta(symbol);
        if (!meta) return 1;
        if (String(instrumentType).toUpperCase() === 'EQUITY') return 1;
        return Number(meta.lotSize) > 0 ? Number(meta.lotSize) : 1;
    }

    function resolveExchange(symbol, instrumentType = 'OPTION') {
        const meta = resolveScriptMeta(symbol);
        if (!meta) return 'NSE';
        const isEq = String(instrumentType).toUpperCase() === 'EQUITY';
        if (meta.isMcx) return 'MCX';
        return isEq ? (meta.exchangeCash || 'NSE') : (meta.exchangeFno || 'NFO');
    }

    function formatExpiryTag(rawExpiry) {
        const s = String(rawExpiry || '').trim().toUpperCase();
        if (!s || s === '-') return '';
        const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (iso) {
            const yr = iso[1];
            const mIdx = parseInt(iso[2], 10) - 1;
            const day = iso[3];
            if (mIdx >= 0 && mIdx < 12) {
                return `${day}${MONTHS_SHORT[mIdx]}${yr}`;
            }
        }
        const already = s.match(/^(\d{1,2})([A-Z]{3})(\d{2,4})$/);
        if (already) {
            const yr = already[3].length === 2 ? `20${already[3]}` : already[3];
            return `${already[1].padStart(2, '0')}${already[2]}${yr}`;
        }
        return s;
    }

    function formatContractSubtitle(pos) {
        if (!pos) return '';
        const inst = String(pos.instrumentType || 'OPTION').toUpperCase();
        if (inst === 'EQUITY') {
            return 'EQUITY CASH';
        }
        const parts = [];
        const strike = Number(pos.strike);
        if (Number.isFinite(strike) && strike > 0) {
            parts.push(Number.isInteger(strike) ? String(strike) : String(strike));
        }
        const optType = String(pos.optionType || '').toUpperCase();
        if (optType === 'CE' || optType === 'PE' || optType === 'FUT') {
            parts.push(optType);
        }
        const expTag = formatExpiryTag(pos.expiry);
        if (expTag) parts.push(expTag);
        return parts.join(' ');
    }

    function round2(v) {
        const n = Number(v);
        if (!Number.isFinite(n)) return 0;
        return Math.round(n * 100) / 100;
    }

    function fmtInrNumber(v, dec = 2) {
        const n = Number(v);
        if (!Number.isFinite(n)) return '0.00';
        return Math.abs(n).toLocaleString('en-IN', {
            minimumFractionDigits: dec,
            maximumFractionDigits: dec
        });
    }

    /**
     * Pure P/L & card metrics calculation matching the exact Dhan/Groww position card.
     * Verified against user screenshot:
     *   BANKNIFTY • NFO | 62500 PE 25JAN2027 | Overnight • 300 @ ₹860.31
     *   LTP ₹872.60 | Day Change +42.35 (5.10%)
     *   Total P/L = (872.60 - 860.31) * 300 = ₹3,687.00
     *   Day P/L   = 42.35 * 300 = ₹12,705.00
     */
    function computeDemoPositionMetrics(pos, liveQuote = null) {
        const meta = resolveScriptMeta(pos?.symbol || '');
        const instType = String(pos?.instrumentType || 'OPTION').toUpperCase();
        const exchange = String(pos?.exchange || resolveExchange(pos?.symbol, instType)).toUpperCase();
        const product = String(pos?.product || 'Overnight').trim() || 'Overnight';

        const lots = Math.max(0.01, Number(pos?.lots) || 1);
        const lotSize = Math.max(1, Number(pos?.lotSize) || getDefaultLotSize(pos?.symbol, instType));
        const qty = Math.round(lots * lotSize * 100) / 100;

        const buyRaw = pos?.buyPrice !== '' && pos?.buyPrice !== null && pos?.buyPrice !== undefined ? Number(pos.buyPrice) : NaN;
        const sellRaw = pos?.sellPrice !== '' && pos?.sellPrice !== null && pos?.sellPrice !== undefined ? Number(pos.sellPrice) : NaN;
        const hasBuy = Number.isFinite(buyRaw) && buyRaw > 0;
        const hasSell = Number.isFinite(sellRaw) && sellRaw > 0;

        const isClosed = hasBuy && hasSell;
        const explicitSide = String(pos?.side || '').toUpperCase();
        const side = (!hasBuy && hasSell)
            ? 'SELL'
            : (hasBuy && !hasSell ? 'BUY' : (explicitSide === 'SELL' ? 'SELL' : 'BUY'));

        const avgPrice = side === 'SELL' && !hasBuy ? round2(sellRaw) : (hasBuy ? round2(buyRaw) : (hasSell ? round2(sellRaw) : 0));

        const qLtp = Number(liveQuote?.ltp ?? liveQuote?.price);
        const hasLiveQuote = Number.isFinite(qLtp) && qLtp > 0;
        const ltp = hasLiveQuote
            ? round2(qLtp)
            : (hasSell && isClosed ? round2(sellRaw) : avgPrice);

        let dayChange = 0;
        let prevClose = 0;
        if (hasLiveQuote) {
            const rawChg = Number(liveQuote?.change);
            const rawPrev = Number(liveQuote?.prevClose);
            if (Number.isFinite(rawChg) && rawChg !== 0) {
                dayChange = round2(rawChg);
                prevClose = round2(ltp - dayChange);
            } else if (Number.isFinite(rawPrev) && rawPrev > 0) {
                prevClose = round2(rawPrev);
                dayChange = round2(ltp - prevClose);
            } else if (Number.isFinite(rawChg)) {
                dayChange = round2(rawChg);
                prevClose = round2(ltp - dayChange);
            }
        }
        const dayChangePct = prevClose > 0 ? round2((dayChange / prevClose) * 100) : 0;

        let totalPnl = 0;
        let dayPnl = 0;
        if (isClosed) {
            totalPnl = round2((sellRaw - buyRaw) * qty);
            dayPnl = totalPnl;
        } else if (side === 'SELL' && hasSell) {
            totalPnl = round2((sellRaw - ltp) * qty);
            dayPnl = prevClose > 0 ? round2((prevClose - ltp) * qty) : totalPnl;
        } else if (hasBuy) {
            totalPnl = round2((ltp - buyRaw) * qty);
            dayPnl = prevClose > 0 ? round2((ltp - prevClose) * qty) : totalPnl;
        }

        const positionLine = isClosed
            ? `${product} • ${qty} @ ₹${fmtInrNumber(buyRaw, 2)} → ₹${fmtInrNumber(sellRaw, 2)}`
            : `${product} • ${qty} @ ₹${fmtInrNumber(avgPrice, 2)}`;

        return {
            displaySymbol: meta ? meta.display : String(pos?.symbol || '').toUpperCase(),
            exchange,
            badgeChar: side === 'SELL' ? 'S' : 'B',
            side,
            isClosed,
            product,
            lots,
            lotSize,
            qty,
            avgPrice,
            buyPrice: hasBuy ? round2(buyRaw) : null,
            sellPrice: hasSell ? round2(sellRaw) : null,
            subtitle: formatContractSubtitle(pos),
            positionLine,
            ltp,
            hasLiveQuote,
            prevClose,
            dayChange,
            dayChangePct,
            totalPnl,
            dayPnl
        };
    }

    function computePortfolioSummary(metricsList) {
        let totalPnl = 0;
        let dayPnl = 0;
        let openCount = 0;
        let closedCount = 0;
        let investedValue = 0;
        for (const m of (Array.isArray(metricsList) ? metricsList : [])) {
            if (!m) continue;
            totalPnl += Number(m.totalPnl) || 0;
            dayPnl += Number(m.dayPnl) || 0;
            if (m.isClosed) closedCount++;
            else openCount++;
            if (!m.isClosed && m.avgPrice > 0 && m.qty > 0) {
                investedValue += m.avgPrice * m.qty;
            }
        }
        return {
            count: openCount + closedCount,
            openCount,
            closedCount,
            totalPnl: round2(totalPnl),
            dayPnl: round2(dayPnl),
            investedValue: round2(investedValue)
        };
    }

    function extractQuoteFromOptionChain(chainData, strike, optionType) {
        if (!chainData || !Array.isArray(chainData.rows)) return null;
        const targetStrike = Number(strike);
        if (!Number.isFinite(targetStrike) || targetStrike <= 0) return null;
        const opt = String(optionType || 'PE').toUpperCase();
        const isCe = opt === 'CE';

        let matched = null;
        let bestDiff = Infinity;
        for (const r of chainData.rows) {
            const diff = Math.abs(Number(r.strike) - targetStrike);
            if (diff < bestDiff) {
                bestDiff = diff;
                matched = r;
            }
        }
        if (!matched || bestDiff > Math.max(0.5, targetStrike * 0.002)) return null;

        const ltp = Number(isCe ? matched.ceLtp : matched.peLtp);
        const change = Number(isCe ? matched.ceChange : matched.peChange);
        if (!Number.isFinite(ltp) || ltp <= 0) return null;
        const chg = Number.isFinite(change) ? change : 0;
        const prevClose = ltp - chg;
        return {
            ltp: round2(ltp),
            change: round2(chg),
            prevClose: prevClose > 0 ? round2(prevClose) : 0,
            strike: Number(matched.strike),
            expiry: chainData.expiry || ''
        };
    }

    return {
        PRESET_SCRIPTS,
        normalizeScriptInput,
        resolveScriptMeta,
        getDefaultLotSize,
        resolveExchange,
        formatExpiryTag,
        formatContractSubtitle,
        round2,
        fmtInrNumber,
        computeDemoPositionMetrics,
        computePortfolioSummary,
        extractQuoteFromOptionChain
    };
});

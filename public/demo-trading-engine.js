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
        { symbol: 'RELIANCE', display: 'RELIANCE', label: 'RELIANCE', yahooSymbol: 'RELIANCE.NS', ocSymbol: 'RELIANCE', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 500, strikeStep: 20 },
        { symbol: 'TCS', display: 'TCS', label: 'TCS', yahooSymbol: 'TCS.NS', ocSymbol: 'TCS', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 175, strikeStep: 50 },
        { symbol: 'HDFCBANK', display: 'HDFCBANK', label: 'HDFCBANK', yahooSymbol: 'HDFCBANK.NS', ocSymbol: 'HDFCBANK', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 550, strikeStep: 20 },
        { symbol: 'INFY', display: 'INFY', label: 'INFY', yahooSymbol: 'INFY.NS', ocSymbol: 'INFY', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 400, strikeStep: 20 },
        { symbol: 'ICICIBANK', display: 'ICICIBANK', label: 'ICICIBANK', yahooSymbol: 'ICICIBANK.NS', ocSymbol: 'ICICIBANK', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 700, strikeStep: 20 },
        { symbol: 'SBIN', display: 'SBIN', label: 'SBIN', yahooSymbol: 'SBIN.NS', ocSymbol: 'SBIN', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 750, strikeStep: 10 },
        { symbol: 'TATAMOTORS', display: 'TATAMOTORS', label: 'TATAMOTORS', yahooSymbol: 'TATAMOTORS.NS', ocSymbol: 'TATAMOTORS', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 800, strikeStep: 10 },
        { symbol: 'LT', display: 'LT', label: 'LT', yahooSymbol: 'LT.NS', ocSymbol: 'LT', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 175, strikeStep: 50 },
        { symbol: 'BHARTIARTL', display: 'BHARTIARTL', label: 'BHARTIARTL', yahooSymbol: 'BHARTIARTL.NS', ocSymbol: 'BHARTIARTL', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 475, strikeStep: 20 },
        { symbol: 'AXISBANK', display: 'AXISBANK', label: 'AXISBANK', yahooSymbol: 'AXISBANK.NS', ocSymbol: 'AXISBANK', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 625, strikeStep: 20 },
        { symbol: 'KOTAKBANK', display: 'KOTAKBANK', label: 'KOTAKBANK', yahooSymbol: 'KOTAKBANK.NS', ocSymbol: 'KOTAKBANK', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 400, strikeStep: 20 },
        { symbol: 'ITC', display: 'ITC', label: 'ITC', yahooSymbol: 'ITC.NS', ocSymbol: 'ITC', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 1600, strikeStep: 5 }
    ];

    const PRESET_MAP = new Map(PRESET_SCRIPTS.map(item => [item.symbol, item]));

    function normalizeScriptInput(raw) {
        const cleaned = String(raw || '')
            .trim()
            .toUpperCase()
            .replace(/\.(NS|BO)$/i, '')
            .replace(/\s+/g, ' ');
        if (!cleaned) return '';
        if (cleaned === 'NIFTY 50' || cleaned === 'NIFTY50' || cleaned === '^NSEI') return 'NIFTY';
        if (cleaned === 'BANK NIFTY' || cleaned === 'BANKNIFTY' || cleaned === '^NSEBANK') return 'BANKNIFTY';
        if (cleaned === 'BSE SENSEX' || cleaned === 'SENSEX' || cleaned === '^BSESN') return 'SENSEX';
        if (cleaned === 'GOLD MINI' || cleaned === 'GOLDMINI' || cleaned === 'GOLDM' || cleaned === 'GOLDM_INR' || cleaned === 'GOLD') return 'GOLDM';
        if (cleaned === 'SILVER MINI' || cleaned === 'SILVERMINI' || cleaned === 'SILVERM' || cleaned === 'SILVERM_INR' || cleaned === 'SILVER') return 'SILVERM';
        if (cleaned === 'FIN NIFTY' || cleaned === 'FINNIFTY' || cleaned === 'NIFTY FIN SERVICE') return 'FINNIFTY';
        if (cleaned === 'MIDCAP NIFTY' || cleaned === 'MIDCPNIFTY') return 'MIDCPNIFTY';
        return cleaned.replace(/[^A-Z0-9&-]/g, '');
    }

    function resolveScriptMeta(rawSymbol) {
        const symbol = normalizeScriptInput(rawSymbol);
        if (!symbol) return null;
        if (PRESET_MAP.has(symbol)) {
            return { ...PRESET_MAP.get(symbol) };
        }
        return {
            symbol,
            display: symbol,
            label: symbol,
            yahooSymbol: `${symbol}.NS`,
            ocSymbol: symbol,
            exchangeFno: 'NFO',
            exchangeCash: 'NSE',
            lotSize: 250,
            strikeStep: 10,
            isIndex: false,
            isMcx: false
        };
    }

    function getDefaultLotSize(rawSymbol, instrumentType) {
        const inst = String(instrumentType || 'OPTION').toUpperCase();
        if (inst === 'EQUITY' || inst === 'CASH') return 1;
        const meta = resolveScriptMeta(rawSymbol);
        return meta ? meta.lotSize : 1;
    }

    function resolveExchange(rawSymbol, instrumentType) {
        const meta = resolveScriptMeta(rawSymbol);
        if (!meta) return 'NSE';
        const inst = String(instrumentType || 'OPTION').toUpperCase();
        if (meta.isMcx) return 'MCX';
        return (inst === 'EQUITY' || inst === 'CASH') ? meta.exchangeCash : meta.exchangeFno;
    }

    function formatExpiryTag(expiryStr) {
        const raw = String(expiryStr || '').trim();
        if (!raw) return '';
        // ISO YYYY-MM-DD -> 25JAN2027
        const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (iso) {
            const yy = iso[1];
            const mm = Number(iso[2]) - 1;
            const dd = iso[3];
            if (mm >= 0 && mm < 12) return `${dd}${MONTHS_SHORT[mm]}${yy}`;
        }
        // DD-MMM-YYYY -> 25JAN2027
        const dmy = raw.match(/^(\d{1,2})[-/\s]([A-Za-z]{3})[-/\s](\d{4})$/);
        if (dmy) {
            return `${dmy[1].padStart(2, '0')}${dmy[2].toUpperCase()}${dmy[3]}`;
        }
        return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
    }

    function formatContractSubtitle(pos) {
        if (!pos) return '';
        const inst = String(pos.instrumentType || 'OPTION').toUpperCase();
        if (inst === 'EQUITY' || inst === 'CASH') return 'EQUITY CASH';
        const strikeNum = Number(pos.strike);
        const strikeStr = Number.isFinite(strikeNum) && strikeNum > 0
            ? (Number.isInteger(strikeNum) ? String(strikeNum) : String(strikeNum))
            : '';
        const optType = String(pos.optionType || 'PE').toUpperCase();
        const expTag = formatExpiryTag(pos.expiry);
        return [strikeStr, optType, expTag].filter(Boolean).join(' ');
    }

    function round2(val) {
        const n = Number(val);
        if (!Number.isFinite(n)) return 0;
        return Math.round((n + Number.EPSILON) * 100) / 100;
    }

    function fmtInrNumber(val, decimals = 2) {
        const n = Number(val);
        if (!Number.isFinite(n)) return (0).toFixed(decimals);
        return Math.abs(n).toLocaleString('en-IN', {
            minimumFractionDigits: decimals,
            maximumFractionDigits: decimals
        });
    }

    /**
     * Exact formula matching screenshot (DEMO_63fbbb6e.jpg):
     *   BANKNIFTY • NFO | 62500 PE 25JAN2027
     *   Overnight • 300 @ ₹860.31   (10 lots × 30 lot size = 300)
     *   LTP = ₹872.60, Day Change = +42.35 (+5.10%) => prevClose = 830.25
     *   Total P/L = (872.60 - 860.31) * 300 = ₹3,687.00
     *   Day P/L   = 42.35 * 300             = ₹12,705.00
     * Also supports:
     *   - Open SELL short (only sellPrice provided)
     *   - Closed round-trip trade (both buyPrice & sellPrice provided)
     */
    function computeDemoPositionMetrics(pos, liveQuote) {
        const meta = resolveScriptMeta(pos && pos.symbol) || {
            display: String((pos && pos.symbol) || 'NIFTY').toUpperCase(),
            exchangeFno: 'NFO',
            exchangeCash: 'NSE',
            lotSize: 1
        };
        const inst = String((pos && pos.instrumentType) || 'OPTION').toUpperCase();
        const exchange = resolveExchange(meta.display, inst);
        const product = String((pos && pos.product) || 'Overnight');
        const lots = Math.max(0, Number(pos && pos.lots) || 0);
        const lotSize = Math.max(1, Number(pos && pos.lotSize) || getDefaultLotSize(meta.display, inst));
        const qty = lots * lotSize;

        const hasBuy = pos && pos.buyPrice !== '' && pos.buyPrice !== null && pos.buyPrice !== undefined && Number(pos.buyPrice) > 0;
        const hasSell = pos && pos.sellPrice !== '' && pos.sellPrice !== null && pos.sellPrice !== undefined && Number(pos.sellPrice) > 0;
        const buyPrice = hasBuy ? Number(pos.buyPrice) : 0;
        const sellPrice = hasSell ? Number(pos.sellPrice) : 0;

        const isClosed = hasBuy && hasSell;
        const explicitSide = String((pos && pos.side) || '').toUpperCase();
        const side = explicitSide === 'SELL' ? 'SELL' : (!hasBuy && hasSell ? 'SELL' : 'BUY');
        const badgeChar = side === 'SELL' ? 'S' : 'B';

        const qLtp = liveQuote && Number(liveQuote.ltp) > 0 ? Number(liveQuote.ltp) : 0;
        const qHasChg = liveQuote && liveQuote.change !== undefined && liveQuote.change !== null && Number.isFinite(Number(liveQuote.change));
        const qPrev = liveQuote && Number(liveQuote.prevClose) > 0 ? Number(liveQuote.prevClose) : 0;

        let ltp = qLtp;
        let prevClose = qPrev;
        let dayChange = 0;

        if (ltp > 0) {
            if (qHasChg) {
                dayChange = Number(liveQuote.change);
                if (!(prevClose > 0)) prevClose = ltp - dayChange;
            } else if (prevClose > 0) {
                dayChange = ltp - prevClose;
            }
        } else if (isClosed) {
            ltp = sellPrice;
            dayChange = 0;
        } else {
            ltp = side === 'SELL' ? sellPrice : buyPrice;
        }

        const dayChangePct = prevClose > 0 ? (dayChange / prevClose) * 100 : 0;

        let avgPrice = side === 'SELL' ? sellPrice : buyPrice;
        let totalPnl = 0;
        let dayPnl = 0;

        if (isClosed) {
            avgPrice = buyPrice;
            totalPnl = (sellPrice - buyPrice) * qty;
            dayPnl = totalPnl;
        } else if (side === 'SELL') {
            avgPrice = sellPrice;
            totalPnl = avgPrice > 0 ? (sellPrice - ltp) * qty : 0;
            dayPnl = (prevClose > 0 ? (prevClose - ltp) : -dayChange) * qty;
        } else {
            avgPrice = buyPrice;
            totalPnl = avgPrice > 0 ? (ltp - buyPrice) * qty : 0;
            dayPnl = dayChange * qty;
        }

        const positionLine = isClosed
            ? `${product} • ${qty} • ₹${fmtInrNumber(buyPrice, 2)} → ₹${fmtInrNumber(sellPrice, 2)}`
            : `${product} • ${qty} @ ₹${fmtInrNumber(avgPrice, 2)}`;

        return {
            displaySymbol: meta.display,
            exchange,
            instrumentType: inst,
            product,
            side,
            badgeChar,
            isClosed,
            lots,
            lotSize,
            qty,
            buyPrice: round2(buyPrice),
            sellPrice: round2(sellPrice),
            avgPrice: round2(avgPrice),
            ltp: round2(ltp),
            prevClose: round2(prevClose),
            dayChange: round2(dayChange),
            dayChangePct: round2(dayChangePct),
            totalPnl: round2(totalPnl),
            dayPnl: round2(dayPnl),
            subtitle: formatContractSubtitle(pos),
            positionLine,
            hasLiveQuote: qLtp > 0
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

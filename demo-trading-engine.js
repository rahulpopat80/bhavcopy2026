// =========================================================================
// Rahul Finance — Demo Trading Engine (Pure Calculation & Symbol Helpers)
// Supports NIFTY 50, BANK NIFTY, SENSEX, GOLD, GOLD MINI, SILVER, SILVER MINI,
// all NSE F&O stocks (Futures & Options), and all NSE listed cash equities.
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
        { symbol: 'GOLD', display: 'GOLD', label: 'GOLD', yahooSymbol: 'GOLD_INR', ocSymbol: 'GOLD', liveMarketKey: 'gold', exchangeFno: 'MCX', exchangeCash: 'MCX', lotSize: 100, strikeStep: 100, isMcx: true },
        { symbol: 'GOLDM', display: 'GOLDM', label: 'GOLD MINI', yahooSymbol: 'GOLDM_INR', ocSymbol: 'GOLDM', liveMarketKey: 'goldMini', exchangeFno: 'MCX', exchangeCash: 'MCX', lotSize: 10, strikeStep: 100, isMcx: true },
        { symbol: 'SILVER', display: 'SILVER', label: 'SILVER', yahooSymbol: 'SILVER_INR', ocSymbol: 'SILVER', liveMarketKey: 'silver', exchangeFno: 'MCX', exchangeCash: 'MCX', lotSize: 30, strikeStep: 500, isMcx: true },
        { symbol: 'SILVERM', display: 'SILVERM', label: 'SILVER MINI', yahooSymbol: 'SILVERM_INR', ocSymbol: 'SILVERM', liveMarketKey: 'silverMini', exchangeFno: 'MCX', exchangeCash: 'MCX', lotSize: 5, strikeStep: 250, isMcx: true },
        { symbol: 'FINNIFTY', display: 'FINNIFTY', label: 'FIN NIFTY', yahooSymbol: 'NIFTY_FIN_SERVICE.NS', ocSymbol: 'FINNIFTY', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 65, strikeStep: 50, isIndex: true },
        { symbol: 'MIDCPNIFTY', display: 'MIDCPNIFTY', label: 'MIDCAP NIFTY', yahooSymbol: '^NSEMDCP50', ocSymbol: 'MIDCPNIFTY', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 120, strikeStep: 25, isIndex: true },
        { symbol: 'RELIANCE', display: 'RELIANCE', label: 'RELIANCE', yahooSymbol: 'RELIANCE.NS', ocSymbol: 'RELIANCE', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 500, strikeStep: 20 },
        { symbol: 'TCS', display: 'TCS', label: 'TCS', yahooSymbol: 'TCS.NS', ocSymbol: 'TCS', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 175, strikeStep: 50 },
        { symbol: 'HDFCBANK', display: 'HDFCBANK', label: 'HDFCBANK', yahooSymbol: 'HDFCBANK.NS', ocSymbol: 'HDFCBANK', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 550, strikeStep: 20 },
        { symbol: 'INFY', display: 'INFY', label: 'INFY', yahooSymbol: 'INFY.NS', ocSymbol: 'INFY', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 400, strikeStep: 20 },
        { symbol: 'ICICIBANK', display: 'ICICIBANK', label: 'ICICIBANK', yahooSymbol: 'ICICIBANK.NS', ocSymbol: 'ICICIBANK', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 700, strikeStep: 20 },
        { symbol: 'SBIN', display: 'SBIN', label: 'SBIN', yahooSymbol: 'SBIN.NS', ocSymbol: 'SBIN', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 750, strikeStep: 10 },
        { symbol: 'TATAMOTORS', display: 'TATAMOTORS', label: 'TATAMOTORS', yahooSymbol: 'TATAMOTORS.NS', yahooFallback: 'TMPV.NS', ocSymbol: 'TATAMOTORS', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 800, strikeStep: 10 },
        { symbol: 'LT', display: 'LT', label: 'LT', yahooSymbol: 'LT.NS', ocSymbol: 'LT', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 175, strikeStep: 50 },
        { symbol: 'BHARTIARTL', display: 'BHARTIARTL', label: 'BHARTIARTL', yahooSymbol: 'BHARTIARTL.NS', ocSymbol: 'BHARTIARTL', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 475, strikeStep: 20 },
        { symbol: 'AXISBANK', display: 'AXISBANK', label: 'AXISBANK', yahooSymbol: 'AXISBANK.NS', ocSymbol: 'AXISBANK', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 625, strikeStep: 20 },
        { symbol: 'KOTAKBANK', display: 'KOTAKBANK', label: 'KOTAKBANK', yahooSymbol: 'KOTAKBANK.NS', ocSymbol: 'KOTAKBANK', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 400, strikeStep: 20 },
        { symbol: 'ITC', display: 'ITC', label: 'ITC', yahooSymbol: 'ITC.NS', ocSymbol: 'ITC', exchangeFno: 'NFO', exchangeCash: 'NSE', lotSize: 1600, strikeStep: 5 }
    ];

    const PRESET_MAP = new Map(PRESET_SCRIPTS.map(item => [item.symbol, item]));

    function normalizeInstrumentType(raw) {
        const up = String(raw || 'OPTION').trim().toUpperCase();
        if (up === 'FUT' || up === 'FUTURE' || up === 'FUTURES') return 'FUTURE';
        if (up === 'EQ' || up === 'EQUITY' || up === 'CASH') return 'EQUITY';
        return 'OPTION';
    }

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
        if (cleaned === 'GOLD MINI' || cleaned === 'GOLDMINI' || cleaned === 'GOLDM' || cleaned === 'GOLDM_INR' || cleaned === 'MCX GOLDM') return 'GOLDM';
        if (cleaned === 'GOLD' || cleaned === 'GOLD_INR' || cleaned === 'MCX GOLD' || cleaned === 'GC=F') return 'GOLD';
        if (cleaned === 'SILVER MINI' || cleaned === 'SILVERMINI' || cleaned === 'SILVERM' || cleaned === 'SILVERM_INR' || cleaned === 'MCX SILVERM') return 'SILVERM';
        if (cleaned === 'SILVER' || cleaned === 'SILVER_INR' || cleaned === 'MCX SILVER' || cleaned === 'SI=F') return 'SILVER';
        if (cleaned === 'FIN NIFTY' || cleaned === 'FINNIFTY' || cleaned === 'NIFTY FIN SERVICE') return 'FINNIFTY';
        if (cleaned === 'MIDCAP NIFTY' || cleaned === 'MIDCPNIFTY') return 'MIDCPNIFTY';
        return cleaned.replace(/[^A-Z0-9&-]/g, '');
    }

    const EXTRA_FNO_LOT_SIZES = Object.freeze({
        BANKEX: 30,
        HCLTECH: 400,
        MARUTI: 100,
        BAJFINANCE: 125,
        TATASTEEL: 5500,
        WIPRO: 3000,
        SUNPHARMA: 350,
        'M&M': 350,
        M_M: 350,
        HINDUNILVR: 300,
        ADANIENT: 300,
        BEL: 2850,
        INDUSINDBK: 500,
        ETERNAL: 2000,
        IRFC: 5000,
        SUZLON: 10000,
        TMPV: 550
    });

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
            lotSize: EXTRA_FNO_LOT_SIZES[symbol] || 250,
            strikeStep: 10,
            isIndex: false,
            isMcx: false
        };
    }

    function getDefaultLotSize(rawSymbol, instrumentType) {
        const inst = normalizeInstrumentType(instrumentType);
        if (inst === 'EQUITY') return 1;
        const meta = resolveScriptMeta(rawSymbol);
        return meta ? meta.lotSize : 1;
    }

    function resolveExchange(rawSymbol, instrumentType) {
        const meta = resolveScriptMeta(rawSymbol);
        if (!meta) return 'NSE';
        const inst = normalizeInstrumentType(instrumentType);
        if (meta.isMcx) return 'MCX';
        return inst === 'EQUITY' ? meta.exchangeCash : meta.exchangeFno;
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
        const inst = normalizeInstrumentType(pos.instrumentType);
        if (inst === 'EQUITY') return 'EQUITY CASH';
        const expTag = formatExpiryTag(pos.expiry);
        if (inst === 'FUTURE') return ['FUT', expTag].filter(Boolean).join(' ');
        const strikeNum = Number(pos.strike);
        const strikeStr = Number.isFinite(strikeNum) && strikeNum > 0
            ? (Number.isInteger(strikeNum) ? String(strikeNum) : String(strikeNum))
            : '';
        const optType = String(pos.optionType || 'PE').toUpperCase();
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
     *   Day P/L   = Total P/L               = ₹3,687.00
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
        const inst = normalizeInstrumentType(pos && pos.instrumentType);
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
            dayPnl = totalPnl;
        } else {
            avgPrice = buyPrice;
            totalPnl = avgPrice > 0 ? (ltp - buyPrice) * qty : 0;
            dayPnl = totalPnl;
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

    function extractFutureQuoteFromLiveMarket(liveMarketJson, rawSymbol, preferredExpiry = '') {
        if (!liveMarketJson || typeof liveMarketJson !== 'object') return null;
        const meta = resolveScriptMeta(rawSymbol);
        if (!meta || !meta.liveMarketKey) return null;
        const bucket = liveMarketJson[meta.liveMarketKey];
        if (!bucket || typeof bucket !== 'object') return null;

        const rawContracts = Array.isArray(bucket.contracts) ? bucket.contracts : [];
        const contracts = rawContracts
            .filter(c => c && Number(c.price) > 0 && c.expiry)
            .map(c => {
                const ltp = round2(Number(c.price));
                const prev = Number(c.prevClose) > 0 ? round2(Number(c.prevClose)) : 0;
                const chg = Number.isFinite(Number(c.change)) ? round2(Number(c.change)) : (prev > 0 ? round2(ltp - prev) : 0);
                return {
                    expiry: String(c.expiry).trim(),
                    ltp,
                    change: chg,
                    prevClose: prev > 0 ? prev : (ltp - chg > 0 ? round2(ltp - chg) : 0),
                    isCurrentBenchmark: Boolean(c.isCurrentBenchmark),
                    unit: c.unit || ''
                };
            });

        const expiries = [];
        const seen = new Set();
        for (const c of contracts) {
            if (!seen.has(c.expiry)) {
                seen.add(c.expiry);
                expiries.push(c.expiry);
            }
        }

        const pref = String(preferredExpiry || '').trim();
        let chosen = pref ? contracts.find(c => c.expiry === pref) : null;
        if (!chosen) chosen = contracts.find(c => c.isCurrentBenchmark) || contracts[0] || null;

        if (!chosen) {
            const ltp = Number(bucket.price);
            if (!Number.isFinite(ltp) || ltp <= 0) return null;
            const prev = Number(bucket.prevClose) > 0 ? round2(Number(bucket.prevClose)) : 0;
            const chg = Number.isFinite(Number(bucket.change)) ? round2(Number(bucket.change)) : (prev > 0 ? round2(ltp - prev) : 0);
            return {
                ltp: round2(ltp),
                change: chg,
                prevClose: prev > 0 ? prev : (ltp - chg > 0 ? round2(ltp - chg) : 0),
                expiry: String(bucket.expiry || '').trim(),
                expiries: bucket.expiry ? [String(bucket.expiry).trim()] : [],
                contracts: []
            };
        }

        return {
            ltp: chosen.ltp,
            change: chosen.change,
            prevClose: chosen.prevClose,
            expiry: chosen.expiry,
            expiries,
            contracts
        };
    }

    return {
        PRESET_SCRIPTS,
        normalizeInstrumentType,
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
        extractQuoteFromOptionChain,
        extractFutureQuoteFromLiveMarket
    };
});

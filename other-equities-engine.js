// =========================================================================
// Rahul Finance — Other Equities Engine
// Pure UMD module: works in browser (window.OtherEquitiesEngine) & Node tests.
// Tracks strong Call/Put suggestion boxes across broad NSE-listed F&O equities
// strictly EXCLUDING the 12 core SPECIAL EQUITY stocks (explicitly including
// POWERINDIA and any other NSE F&O company scanned/added by the user).
// =========================================================================
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.OtherEquitiesEngine = factory();
    }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    // Exact 12 core SPECIAL EQUITY symbols excluded from Other Equities
    const CORE_SPECIAL_EQUITY_SYMBOLS = new Set([
        'RELIANCE', 'HDFCBANK', 'ICICIBANK', 'SBIN',
        'HCLTECH', 'INFY', 'LT', 'TATAMOTORS',
        'TRENT', 'AXISBANK', 'TCS', 'BAJFINANCE'
    ]);

    const EXCLUDED_NON_EQUITY = new Set([
        'NIFTY', 'NIFTY50', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX',
        'GOLD', 'GOLDM', 'SILVER', 'SILVERM', 'CRUDEOIL', 'NATURALGAS', 'COPPER', 'ZINC'
    ]);

    // Broad high-conviction NSE-listed F&O universe outside the core 12 stocks
    const OTHER_EQUITIES_UNIVERSE = [
        { symbol: 'POWERINDIA', name: 'Hitachi Energy India', yahoo: 'POWERINDIA.NS', oc: 'POWERINDIA', defaultLot: 50, strikeStep: 500 },
        { symbol: 'HAL', name: 'Hindustan Aeronautics', yahoo: 'HAL.NS', oc: 'HAL', defaultLot: 150, strikeStep: 50 },
        { symbol: 'BEL', name: 'Bharat Electronics', yahoo: 'BEL.NS', oc: 'BEL', defaultLot: 1425, strikeStep: 5 },
        { symbol: 'DIXON', name: 'Dixon Technologies', yahoo: 'DIXON.NS', oc: 'DIXON', defaultLot: 50, strikeStep: 200 },
        { symbol: 'PERSISTENT', name: 'Persistent Systems', yahoo: 'PERSISTENT.NS', oc: 'PERSISTENT', defaultLot: 100, strikeStep: 100 },
        { symbol: 'COFORGE', name: 'Coforge Ltd', yahoo: 'COFORGE.NS', oc: 'COFORGE', defaultLot: 375, strikeStep: 50 },
        { symbol: 'POLYCAB', name: 'Polycab India', yahoo: 'POLYCAB.NS', oc: 'POLYCAB', defaultLot: 125, strikeStep: 100 },
        { symbol: 'SIEMENS', name: 'Siemens Ltd', yahoo: 'SIEMENS.NS', oc: 'SIEMENS', defaultLot: 125, strikeStep: 100 },
        { symbol: 'ABB', name: 'ABB India', yahoo: 'ABB.NS', oc: 'ABB', defaultLot: 125, strikeStep: 100 },
        { symbol: 'CGPOWER', name: 'CG Power & Industrial', yahoo: 'CGPOWER.NS', oc: 'CGPOWER', defaultLot: 850, strikeStep: 10 },
        { symbol: 'CUMMINSIND', name: 'Cummins India', yahoo: 'CUMMINSIND.NS', oc: 'CUMMINSIND', defaultLot: 200, strikeStep: 50 },
        { symbol: 'TITAN', name: 'Titan Company', yahoo: 'TITAN.NS', oc: 'TITAN', defaultLot: 175, strikeStep: 50 },
        { symbol: 'BHARTIARTL', name: 'Bharti Airtel', yahoo: 'BHARTIARTL.NS', oc: 'BHARTIARTL', defaultLot: 475, strikeStep: 20 },
        { symbol: 'KOTAKBANK', name: 'Kotak Mahindra Bank', yahoo: 'KOTAKBANK.NS', oc: 'KOTAKBANK', defaultLot: 400, strikeStep: 20 },
        { symbol: 'ITC', name: 'ITC Ltd', yahoo: 'ITC.NS', oc: 'ITC', defaultLot: 1600, strikeStep: 5 },
        { symbol: 'MARUTI', name: 'Maruti Suzuki', yahoo: 'MARUTI.NS', oc: 'MARUTI', defaultLot: 50, strikeStep: 200 },
        { symbol: 'M&M', name: 'Mahindra & Mahindra', yahoo: 'M&M.NS', oc: 'M&M', defaultLot: 200, strikeStep: 50 },
        { symbol: 'SUNPHARMA', name: 'Sun Pharma', yahoo: 'SUNPHARMA.NS', oc: 'SUNPHARMA', defaultLot: 350, strikeStep: 20 },
        { symbol: 'BAJAJFINSV', name: 'Bajaj Finserv', yahoo: 'BAJAJFINSV.NS', oc: 'BAJAJFINSV', defaultLot: 500, strikeStep: 20 },
        { symbol: 'INDIGO', name: 'InterGlobe Aviation', yahoo: 'INDIGO.NS', oc: 'INDIGO', defaultLot: 150, strikeStep: 100 },
        { symbol: 'CHOLAFIN', name: 'Cholamandalam Inv.', yahoo: 'CHOLAFIN.NS', oc: 'CHOLAFIN', defaultLot: 625, strikeStep: 20 },
        { symbol: 'MUTHOOTFIN', name: 'Muthoot Finance', yahoo: 'MUTHOOTFIN.NS', oc: 'MUTHOOTFIN', defaultLot: 275, strikeStep: 50 },
        { symbol: 'TVSMOTOR', name: 'TVS Motor', yahoo: 'TVSMOTOR.NS', oc: 'TVSMOTOR', defaultLot: 175, strikeStep: 50 },
        { symbol: 'EICHERMOT', name: 'Eicher Motors', yahoo: 'EICHERMOT.NS', oc: 'EICHERMOT', defaultLot: 100, strikeStep: 100 },
        { symbol: 'APOLLOHOSP', name: 'Apollo Hospitals', yahoo: 'APOLLOHOSP.NS', oc: 'APOLLOHOSP', defaultLot: 125, strikeStep: 100 },
        { symbol: 'ADANIENT', name: 'Adani Enterprises', yahoo: 'ADANIENT.NS', oc: 'ADANIENT', defaultLot: 300, strikeStep: 50 },
        { symbol: 'ADANIPORTS', name: 'Adani Ports', yahoo: 'ADANIPORTS.NS', oc: 'ADANIPORTS', defaultLot: 475, strikeStep: 20 },
        { symbol: 'JSWSTEEL', name: 'JSW Steel', yahoo: 'JSWSTEEL.NS', oc: 'JSWSTEEL', defaultLot: 675, strikeStep: 10 },
        { symbol: 'TATASTEEL', name: 'Tata Steel', yahoo: 'TATASTEEL.NS', oc: 'TATASTEEL', defaultLot: 5500, strikeStep: 2 },
        { symbol: 'HINDALCO', name: 'Hindalco Industries', yahoo: 'HINDALCO.NS', oc: 'HINDALCO', defaultLot: 700, strikeStep: 10 },
        { symbol: 'VEDL', name: 'Vedanta Ltd', yahoo: 'VEDL.NS', oc: 'VEDL', defaultLot: 1150, strikeStep: 5 },
        { symbol: 'NTPC', name: 'NTPC Ltd', yahoo: 'NTPC.NS', oc: 'NTPC', defaultLot: 1500, strikeStep: 5 },
        { symbol: 'POWERGRID', name: 'Power Grid Corp', yahoo: 'POWERGRID.NS', oc: 'POWERGRID', defaultLot: 1900, strikeStep: 5 },
        { symbol: 'COALINDIA', name: 'Coal India', yahoo: 'COALINDIA.NS', oc: 'COALINDIA', defaultLot: 1350, strikeStep: 5 },
        { symbol: 'ONGC', name: 'ONGC Ltd', yahoo: 'ONGC.NS', oc: 'ONGC', defaultLot: 2250, strikeStep: 5 },
        { symbol: 'CIPLA', name: 'Cipla Ltd', yahoo: 'CIPLA.NS', oc: 'CIPLA', defaultLot: 375, strikeStep: 20 },
        { symbol: 'LUPIN', name: 'Lupin Ltd', yahoo: 'LUPIN.NS', oc: 'LUPIN', defaultLot: 425, strikeStep: 20 },
        { symbol: 'DRREDDY', name: 'Dr Reddys Labs', yahoo: 'DRREDDY.NS', oc: 'DRREDDY', defaultLot: 625, strikeStep: 20 },
        { symbol: 'DIVISLAB', name: 'Divis Labs', yahoo: 'DIVISLAB.NS', oc: 'DIVISLAB', defaultLot: 100, strikeStep: 100 },
        { symbol: 'DLF', name: 'DLF Ltd', yahoo: 'DLF.NS', oc: 'DLF', defaultLot: 825, strikeStep: 10 },
        { symbol: 'GODREJPROP', name: 'Godrej Properties', yahoo: 'GODREJPROP.NS', oc: 'GODREJPROP', defaultLot: 275, strikeStep: 50 },
        { symbol: 'MAXHEALTH', name: 'Max Healthcare', yahoo: 'MAXHEALTH.NS', oc: 'MAXHEALTH', defaultLot: 525, strikeStep: 20 },
        { symbol: 'BSE', name: 'BSE Ltd', yahoo: 'BSE.NS', oc: 'BSE', defaultLot: 375, strikeStep: 50 },
        { symbol: 'CDSL', name: 'CDSL India', yahoo: 'CDSL.NS', oc: 'CDSL', defaultLot: 475, strikeStep: 20 },
        { symbol: 'MCX', name: 'Multi Commodity Exch', yahoo: 'MCX.NS', oc: 'MCX', defaultLot: 125, strikeStep: 100 },
        { symbol: 'ANGELONE', name: 'Angel One', yahoo: 'ANGELONE.NS', oc: 'ANGELONE', defaultLot: 250, strikeStep: 50 },
        { symbol: 'HDFCAMC', name: 'HDFC AMC', yahoo: 'HDFCAMC.NS', oc: 'HDFCAMC', defaultLot: 150, strikeStep: 50 },
        { symbol: 'JIOFIN', name: 'Jio Financial', yahoo: 'JIOFIN.NS', oc: 'JIOFIN', defaultLot: 2350, strikeStep: 5 }
    ];

    const UNIVERSE_MAP = new Map(OTHER_EQUITIES_UNIVERSE.map(item => [item.symbol, item]));

    function normalizeSymbol(raw) {
        return String(raw || '').trim().toUpperCase().replace(/\.NS$/i, '').replace(/\.BO$/i, '');
    }

    function isCoreSpecialEquity(raw) {
        const sym = normalizeSymbol(raw);
        return CORE_SPECIAL_EQUITY_SYMBOLS.has(sym);
    }

    function isOtherEquitySymbol(raw) {
        const sym = normalizeSymbol(raw);
        if (!sym) return false;
        if (EXCLUDED_NON_EQUITY.has(sym)) return false;
        if (CORE_SPECIAL_EQUITY_SYMBOLS.has(sym)) return false;
        return /^[A-Z0-9&-]{2,20}$/.test(sym);
    }

    function buildStockDescriptor(rawSymbol) {
        const sym = normalizeSymbol(rawSymbol);
        if (!isOtherEquitySymbol(sym)) return null;
        if (UNIVERSE_MAP.has(sym)) return UNIVERSE_MAP.get(sym);
        return {
            symbol: sym,
            name: sym,
            yahoo: `${sym}.NS`,
            oc: sym,
            defaultLot: 100,
            strikeStep: 50
        };
    }

    const MIN_TARGET_POINTS = 30;

    function parseFoMktLotsCsv(csvText) {
        if (!csvText || typeof csvText !== 'string') return [];
        const lines = csvText.split(/\r?\n/);
        const results = [];
        const seen = new Set();
        let inStockSection = false;
        for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line) continue;
            if (/^derivatives on individual securities/i.test(line)) {
                inStockSection = true;
                continue;
            }
            if (!inStockSection) continue;
            const parts = line.split(',').map(p => p.trim());
            if (parts.length < 3) continue;
            const name = parts[0].replace(/\s+/g, ' ');
            const sym = normalizeSymbol(parts[1]);
            if (!sym || sym === 'SYMBOL' || !isOtherEquitySymbol(sym) || seen.has(sym)) continue;
            let lotSize = 0;
            for (let i = 2; i < parts.length; i++) {
                const n = Number(String(parts[i]).replace(/[^0-9]/g, ''));
                if (Number.isFinite(n) && n > 0) {
                    lotSize = n;
                    break;
                }
            }
            if (lotSize <= 0) {
                const fallback = UNIVERSE_MAP.get(sym);
                lotSize = fallback ? fallback.defaultLot : 100;
            }
            seen.add(sym);
            const fallback = UNIVERSE_MAP.get(sym);
            results.push({
                symbol: sym,
                name: name || (fallback ? fallback.name : sym),
                yahoo: sym === 'TATAMOTORS' ? 'TMPV.NS' : `${sym}.NS`,
                oc: sym,
                defaultLot: lotSize,
                lotSize,
                strikeStep: fallback ? fallback.strikeStep : 50
            });
        }
        return results;
    }

    function passesOtherEquityTargetRule(sig, minPts = MIN_TARGET_POINTS) {
        if (!sig || typeof sig !== 'object') return false;
        const entry = Number(sig.entry);
        const t1 = Number(sig.target1);
        const t2 = Number(sig.target2);
        if (!Number.isFinite(entry) || entry <= 0) return false;
        const pts1 = Number.isFinite(t1) && t1 > 0 ? (t1 - entry) : NaN;
        const pts2 = Number.isFinite(t2) && t2 > 0 ? (t2 - entry) : NaN;
        const primaryPts = Number.isFinite(pts1) ? pts1 : pts2;
        return Number.isFinite(primaryPts) && primaryPts > Number(minPts);
    }

    function evaluateOtherEquitySessionWindow(epochMs, opts = {}) {
        const IST_OFFSET_MS = 5.5 * 3600 * 1000;
        const d = new Date(Number(epochMs) + IST_OFFSET_MS);
        const hh = d.getUTCHours();
        const min = d.getUTCMinutes();
        const sec = d.getUTCSeconds();
        const dayOfWeek = d.getUTCDay();
        const minutesOfDay = hh * 60 + min;
        const h12 = ((hh + 11) % 12) + 1;
        const ampm = hh >= 12 ? 'PM' : 'AM';
        const istTime = `${String(h12).padStart(2, '0')}:${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')} ${ampm}`;
        const skipWeekend = opts.ignoreWeekend === true;
        if (!skipWeekend && (dayOfWeek === 0 || dayOfWeek === 6)) {
            return { allowed: false, code: 'WEEKEND', label: 'Weekend Closed (NSE)', istTime, minutesOfDay };
        }
        if (minutesOfDay < 570) {
            return { allowed: false, code: 'PRE_ORB', label: 'ORB Forming (Before 09:30 AM IST)', istTime, minutesOfDay };
        }
        if (minutesOfDay <= 900) {
            return { allowed: true, code: 'CONTINUOUS_WINDOW', label: 'Active Window (09:30 AM–03:00 PM IST)', istTime, minutesOfDay };
        }
        return { allowed: false, code: 'AFTER_CLOSE', label: 'Closed (After 03:00 PM IST)', istTime, minutesOfDay };
    }

    function normalizeCompanyName(raw) {
        return String(raw || '')
            .toUpperCase()
            .replace(/-\$|\$/g, '')
            .replace(/\b(LIMITED|LTD|PRIVATE|PVT|INDIA|HOLDINGS|HOLDING|CORP|CORPORATION|INDUSTRIES|INDS|ENTERPRISES|INC|PLC|CO|COMPANY)\b\.?/g, ' ')
            .replace(/[^A-Z0-9]+/g, ' ')
            .trim()
            .replace(/\s+/g, ' ');
    }

    function parseNseEquityCsv(csvText) {
        const symbols = new Set();
        const isins = new Set();
        const names = new Set();
        if (!csvText || typeof csvText !== 'string') return { symbols, isins, names };
        const lines = csvText.split(/\r?\n/);
        for (let i = 1; i < lines.length; i++) {
            const line = lines[i].trim();
            if (!line) continue;
            const cols = line.split(',').map(c => c.trim());
            const sym = normalizeSymbol(cols[0]);
            const rawName = cols[1] || '';
            const isin = String(cols[6] || '').trim().toUpperCase();
            if (sym) symbols.add(sym);
            if (/^IN[EF][A-Z0-9]{9}$/.test(isin)) isins.add(isin);
            const normName = normalizeCompanyName(rawName);
            if (normName && normName.length >= 4) names.add(normName);
        }
        return { symbols, isins, names };
    }

    function mergeDeduplicatedNseBseUniverse(foStocks, nseEqCsv, bseScripList) {
        const nseIdx = parseNseEquityCsv(nseEqCsv);
        const nseStocks = [];
        const seenSyms = new Set(nseIdx.symbols);
        const seenIsins = new Set(nseIdx.isins);
        const seenNames = new Set(nseIdx.names);
        const addedNseSyms = new Set();

        const baseFo = Array.isArray(foStocks) ? foStocks : [];
        for (const st of baseFo) {
            const sym = normalizeSymbol(st && st.symbol);
            if (!sym || !isOtherEquitySymbol(sym) || addedNseSyms.has(sym)) continue;
            addedNseSyms.add(sym);
            seenSyms.add(sym);
            const nName = normalizeCompanyName(st.name);
            if (nName && nName.length >= 4) seenNames.add(nName);
            nseStocks.push({
                ...st,
                symbol: sym,
                exchange: 'NSE',
                yahoo: st.yahoo || `${sym}.NS`,
                oc: st.oc || sym
            });
        }

        // Also seed core 12 names/symbols so BSE can never re-introduce a core Special Equity stock
        for (const coreSym of CORE_SPECIAL_EQUITY_SYMBOLS) {
            seenSyms.add(coreSym);
        }

        const bseStocks = [];
        let duplicatesRemovedCount = 0;
        const rawBse = Array.isArray(bseScripList) ? bseScripList : [];
        for (const row of rawBse) {
            if (!row || typeof row !== 'object') continue;
            const status = String(row.Status || row.status || 'Active').trim().toUpperCase();
            if (status && status !== 'ACTIVE') continue;
            const seg = String(row.Segment || row.segment || 'Equity').trim().toUpperCase();
            if (seg && seg !== 'EQUITY') continue;
            const sym = normalizeSymbol(row.scrip_id || row.symbol);
            if (!sym || !isOtherEquitySymbol(sym)) continue;

            const isin = String(row.ISIN_NUMBER || row.isin || '').trim().toUpperCase();
            const rawName = String(row.Scrip_Name || row.Issuer_Name || row.name || sym).trim();
            const normName = normalizeCompanyName(rawName);
            const validIsin = /^IN[EF][A-Z0-9]{9}$/.test(isin);

            // Strict 3-layer deduplication: ISIN (primary) -> Symbol -> Normalized Company Name
            if ((validIsin && seenIsins.has(isin)) || seenSyms.has(sym) || (normName && normName.length >= 6 && seenNames.has(normName))) {
                duplicatesRemovedCount += 1;
                continue;
            }
            if (validIsin) seenIsins.add(isin);
            seenSyms.add(sym);
            if (normName && normName.length >= 6) seenNames.add(normName);

            const mktcap = Number(row.Mktcap) || 0;
            const group = String(row.GROUP || row.group || '').trim().toUpperCase();
            bseStocks.push({
                symbol: sym,
                name: rawName,
                isin: validIsin ? isin : '',
                scripCode: String(row.SCRIP_CD || '').trim(),
                group,
                mktcap,
                exchange: 'BSE',
                yahoo: `${sym}.BO`,
                oc: sym,
                defaultLot: 1,
                lotSize: 1,
                strikeStep: 50
            });
        }

        // Prioritize BSE Group A/B and higher market cap stocks for faster rolling sweep coverage
        bseStocks.sort((a, b) => {
            const rankGrp = (g) => (g === 'A' ? 0 : (g === 'B' ? 1 : 2));
            const gd = rankGrp(a.group) - rankGrp(b.group);
            if (gd !== 0) return gd;
            return (b.mktcap || 0) - (a.mktcap || 0);
        });

        return {
            nseCount: nseStocks.length,
            bseUniqueCount: bseStocks.length,
            duplicatesRemovedCount,
            totalCount: nseStocks.length + bseStocks.length,
            nseStocks,
            bseStocks,
            allStocks: [...nseStocks, ...bseStocks]
        };
    }

    function tagOtherEquitySignal(sig) {
        if (!sig || typeof sig !== 'object') return null;
        const sym = normalizeSymbol(sig.symbol || sig.script);
        if (!isOtherEquitySymbol(sym)) return null;
        return {
            ...sig,
            symbol: sym,
            segment: 'OTHER_EQUITY',
            module: 'OTHER EQUITIES',
            moduleLabel: 'OTHER EQUITIES'
        };
    }

    return {
        MIN_TARGET_POINTS,
        CORE_SPECIAL_EQUITY_SYMBOLS,
        OTHER_EQUITIES_UNIVERSE,
        UNIVERSE_MAP,
        normalizeSymbol,
        normalizeCompanyName,
        isCoreSpecialEquity,
        isOtherEquitySymbol,
        buildStockDescriptor,
        parseFoMktLotsCsv,
        parseNseEquityCsv,
        mergeDeduplicatedNseBseUniverse,
        passesOtherEquityTargetRule,
        evaluateOtherEquitySessionWindow,
        tagOtherEquitySignal
    };
});

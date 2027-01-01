import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function loadUmd(relPath) {
    const code = fs.readFileSync(new URL(relPath, import.meta.url), 'utf8');
    const sandbox = { module: { exports: {} }, exports: {} };
    vm.runInNewContext(code, sandbox);
    return sandbox.module.exports;
}

const OtherEq = loadUmd('../other-equities-engine.js');
const MasterHub = loadUmd('../master-hub-engine.js');
const SpecialEq = loadUmd('../special-equity-engine.js');

test('Other Equities includes POWERINDIA and strictly excludes all 12 core Special Equity stocks', () => {
    assert.equal(OtherEq.isOtherEquitySymbol('POWERINDIA'), true);
    assert.equal(OtherEq.UNIVERSE_MAP.has('POWERINDIA'), true);
    assert.equal(OtherEq.isOtherEquitySymbol('HAL'), true);
    assert.equal(OtherEq.isOtherEquitySymbol('DIXON'), true);
    assert.equal(OtherEq.isOtherEquitySymbol('NIFTY'), false);
    assert.equal(OtherEq.isOtherEquitySymbol('GOLDM'), false);

    for (const core of SpecialEq.TARGET_UNIVERSE) {
        assert.equal(
            OtherEq.isOtherEquitySymbol(core.symbol),
            false,
            `Core Special Equity symbol ${core.symbol} must NOT appear in Other Equities`
        );
        assert.equal(OtherEq.UNIVERSE_MAP.has(core.symbol), false);
    }
});

test('tagOtherEquitySignal isolates Other Equities entries from Master Hub', () => {
    const tagged = OtherEq.tagOtherEquitySignal({
        symbol: 'POWERINDIA',
        optionType: 'CE',
        strike: '30500',
        entry: 820,
        target1: 910,
        target2: 980,
        sl: 760
    });
    assert.ok(tagged);
    assert.equal(tagged.segment, 'OTHER_EQUITY');
    assert.equal(tagged.moduleLabel, 'OTHER EQUITIES');
    assert.equal(MasterHub.isOtherEquitySignal(tagged), true);

    assert.equal(OtherEq.tagOtherEquitySignal({ symbol: 'RELIANCE', optionType: 'CE' }), null);
    assert.equal(MasterHub.isOtherEquitySignal({ segment: 'EQUITY', moduleLabel: 'SPECIAL EQUITY' }), false);
});

test('parseFoMktLotsCsv dynamically loads ALL NSE F&O stocks with live lot sizes while excluding indices and core 12', () => {
    const sampleCsv = [
        'UNDERLYING                          ,SYMBOL    ,JAN-27     ,FEB-27',
        'NIFTY 50                            ,NIFTY     ,65         ,65',
        'NIFTY BANK                          ,BANKNIFTY ,30         ,30',
        'Derivatives on Individual Securities,Symbol    ,JAN-27     ,FEB-27',
        'RELIANCE INDUSTRIES LTD             ,RELIANCE  ,500        ,500',
        'HITACHI ENERGY INDIA LTD            ,POWERINDIA,25         ,25',
        'HINDUSTAN AERONAUTICS LTD           ,HAL       ,150        ,150',
        'TATA CONSULTANCY SERV LT            ,TCS       ,175        ,175',
        'DIXON TECHNO (INDIA) LTD            ,DIXON     ,50         ,50'
    ].join('\n');

    const parsed = OtherEq.parseFoMktLotsCsv(sampleCsv);
    const syms = Array.from(parsed, x => x.symbol);
    assert.deepEqual(syms, ['POWERINDIA', 'HAL', 'DIXON']);
    const powerIndia = parsed.find(x => x.symbol === 'POWERINDIA');
    assert.equal(powerIndia.lotSize, 25);
    assert.equal(powerIndia.yahoo, 'POWERINDIA.NS');
});

test('Other Equities strictly enforces Target Points > 30 while Master Hub stays > 15', () => {
    assert.equal(OtherEq.MIN_TARGET_POINTS, 30);
    assert.equal(OtherEq.passesOtherEquityTargetRule({ entry: 100, target1: 120, target2: 140 }), false);
    assert.equal(OtherEq.passesOtherEquityTargetRule({ entry: 100, target1: 130, target2: 150 }), false);
    assert.equal(OtherEq.passesOtherEquityTargetRule({ entry: 100, target1: 130.5, target2: 155 }), true);
    assert.equal(OtherEq.passesOtherEquityTargetRule({ entry: 820, target1: 910, target2: 980 }), true);

    // Master Hub continues to enforce > 15 independently
    assert.equal(MasterHub.hasMinTargetPoints({ optionType: 'CE', entry: 100, target1: 120, target2: 140 }, 15), true);
    assert.equal(MasterHub.hasMinTargetPoints({ optionType: 'CE', entry: 100, target1: 120, target2: 140 }, 30), false);
});

test('Other Equities allows continuous 09:30–15:00 IST (NO Lunch Block) while Special Equity keeps Lunch Block', () => {
    // 2027-01-01 is Friday
    const istToMs = (hh, mm) => Date.UTC(2027, 0, 1, hh, mm, 0) - (5.5 * 3600 * 1000);

    // Before 09:30 IST -> blocked
    assert.equal(OtherEq.evaluateOtherEquitySessionWindow(istToMs(9, 25)).allowed, false);
    // Morning 09:30 IST -> allowed
    assert.equal(OtherEq.evaluateOtherEquitySessionWindow(istToMs(9, 30)).allowed, true);
    // Transition 11:45 IST -> allowed ONLY in Other Equities
    assert.equal(OtherEq.evaluateOtherEquitySessionWindow(istToMs(11, 45)).allowed, true);
    assert.equal(SpecialEq.evaluateSessionWindow(istToMs(11, 45)).allowed, false);
    // Lunch Block 12:30 IST -> allowed in Other Equities, blocked in Special Equity / Master Hub
    assert.equal(OtherEq.evaluateOtherEquitySessionWindow(istToMs(12, 30)).allowed, true);
    assert.equal(SpecialEq.evaluateSessionWindow(istToMs(12, 30)).allowed, false);
    // 13:35 IST -> allowed in Other Equities, blocked in Special Equity
    assert.equal(OtherEq.evaluateOtherEquitySessionWindow(istToMs(13, 35)).allowed, true);
    assert.equal(SpecialEq.evaluateSessionWindow(istToMs(13, 35)).allowed, false);
    // 15:00 IST -> allowed; 15:01 IST -> closed
    assert.equal(OtherEq.evaluateOtherEquitySessionWindow(istToMs(15, 0)).allowed, true);
    assert.equal(OtherEq.evaluateOtherEquitySessionWindow(istToMs(15, 1)).allowed, false);
    // Weekend (Saturday 2027-01-02 11:00 IST) -> closed
    const satMs = Date.UTC(2027, 0, 2, 11, 0, 0) - (5.5 * 3600 * 1000);
    assert.equal(OtherEq.evaluateOtherEquitySessionWindow(satMs).allowed, false);
});

test('mergeDeduplicatedNseBseUniverse adds unique BSE-listed stocks and removes all NSE/BSE duplicates', () => {
    const foStocks = [
        { symbol: 'POWERINDIA', name: 'Hitachi Energy India Ltd', yahoo: 'POWERINDIA.NS', oc: 'POWERINDIA', lotSize: 25 },
        { symbol: 'HAL', name: 'Hindustan Aeronautics Ltd', yahoo: 'HAL.NS', oc: 'HAL', lotSize: 150 }
    ];
    const nseEqCsv = [
        'SYMBOL,NAME OF COMPANY,SERIES,DATE OF LISTING,PAID UP VALUE,MARKET LOT,ISIN NUMBER,FACE VALUE',
        'POWERINDIA,Hitachi Energy India Limited,EQ,30-MAR-2020,2,1,INE07Y701011,2',
        'HAL,Hindustan Aeronautics Limited,EQ,28-MAR-2018,5,1,INE066F01020,5',
        'RELIANCE,Reliance Industries Limited,EQ,29-NOV-1995,10,1,INE002A01018,10',
        'SWIGGY,Swiggy Limited,EQ,13-NOV-2024,1,1,INE00H001014,1'
    ].join('\n');
    const bseScripList = [
        // Duplicate by ISIN + Symbol (must be removed)
        { scrip_id: 'POWERINDIA', SCRIP_CD: '543187', Scrip_Name: 'Hitachi Energy India Ltd', ISIN_NUMBER: 'INE07Y701011', GROUP: 'A', Status: 'Active', Segment: 'Equity', Mktcap: '50000' },
        // Duplicate of core 12 stock RELIANCE (must be removed)
        { scrip_id: 'RELIANCE', SCRIP_CD: '500325', Scrip_Name: 'Reliance Industries Ltd', ISIN_NUMBER: 'INE002A01018', GROUP: 'A', Status: 'Active', Segment: 'Equity', Mktcap: '1800000' },
        // Duplicate of NSE cash stock by ISIN even if different symbol!
        { scrip_id: 'SWIGGYBSE', SCRIP_CD: '544285', Scrip_Name: 'Swiggy Ltd', ISIN_NUMBER: 'INE00H001014', GROUP: 'A', Status: 'Active', Segment: 'Equity', Mktcap: '90000' },
        // Genuine BSE-only Group B active equity (must be included!)
        { scrip_id: 'ANDHRAPET', SCRIP_CD: '500012', Scrip_Name: 'Andhra Petrochemicals Ltd', ISIN_NUMBER: 'INE714B01016', GROUP: 'X', Status: 'Active', Segment: 'Equity', Mktcap: '265' },
        // Genuine BSE-only Group B active equity (higher mktcap should sort first!)
        { scrip_id: 'GHVINFRA', SCRIP_CD: '505504', Scrip_Name: 'GHV Infra Projects Ltd', ISIN_NUMBER: 'INE809Q01020', GROUP: 'B', Status: 'Active', Segment: 'Equity', Mktcap: '1200' },
        // Duplicate within BSE itself by ISIN (second row must be dropped)
        { scrip_id: 'GHVINFRA2', SCRIP_CD: '505505', Scrip_Name: 'GHV Infra Projects Ltd', ISIN_NUMBER: 'INE809Q01020', GROUP: 'B', Status: 'Active', Segment: 'Equity', Mktcap: '1200' },
        // Inactive row (must be ignored)
        { scrip_id: 'DEADCO', SCRIP_CD: '599999', Scrip_Name: 'Dead Company Ltd', ISIN_NUMBER: 'INE999Z01099', GROUP: 'Z', Status: 'Delisted', Segment: 'Equity', Mktcap: '0' }
    ];

    const merged = OtherEq.mergeDeduplicatedNseBseUniverse(foStocks, nseEqCsv, bseScripList);
    assert.equal(merged.nseCount, 2);
    assert.equal(merged.bseUniqueCount, 2);
    // POWERINDIA, SWIGGYBSE, GHVINFRA2 are deduped (3); RELIANCE is excluded by core-12 gate first
    assert.equal(merged.duplicatesRemovedCount, 3);
    assert.equal(merged.totalCount, 4);

    const bseSyms = Array.from(merged.bseStocks, x => x.symbol);
    assert.deepEqual(bseSyms, ['GHVINFRA', 'ANDHRAPET']);
    assert.equal(merged.bseStocks[0].exchange, 'BSE');
    assert.equal(merged.bseStocks[0].yahoo, 'GHVINFRA.BO');
    assert.equal(merged.bseStocks[1].exchange, 'BSE');
    assert.equal(merged.bseStocks[1].yahoo, 'ANDHRAPET.BO');
});


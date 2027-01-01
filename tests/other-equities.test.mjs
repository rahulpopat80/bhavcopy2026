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

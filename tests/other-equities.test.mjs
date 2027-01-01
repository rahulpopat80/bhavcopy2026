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

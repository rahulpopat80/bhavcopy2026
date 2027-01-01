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

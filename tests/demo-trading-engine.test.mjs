import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const src = fs.readFileSync(new URL('../demo-trading-engine.js', import.meta.url), 'utf8');
const sandbox = { window: {}, globalThis: {}, console, Date, Math, Array, Object, Map, Set, Number, String, Boolean, RegExp, parseInt, parseFloat, isNaN, isFinite };
sandbox.globalThis = sandbox;
sandbox.window = sandbox;
vm.runInNewContext(src, sandbox, { filename: 'demo-trading-engine.js' });
const Engine = sandbox.DemoTradingEngine;

test('exact screenshot math: BANKNIFTY 62500 PE 25JAN2027 reproduces Total P/L ₹3,687.00 and Day P/L ₹12,705.00', () => {
    const pos = {
        symbol: 'BANKNIFTY',
        instrumentType: 'OPTION',
        optionType: 'PE',
        strike: 62500,
        expiry: '2027-01-25',
        product: 'Overnight',
        side: 'BUY',
        lots: 10,
        lotSize: 30,
        buyPrice: 860.31,
        sellPrice: ''
    };
    const liveQuote = {
        ltp: 872.60,
        change: 42.35,
        prevClose: 830.25
    };
    const m = Engine.computeDemoPositionMetrics(pos, liveQuote);

    assert.equal(m.displaySymbol, 'BANKNIFTY');
    assert.equal(m.exchange, 'NFO');
    assert.equal(m.badgeChar, 'B');
    assert.equal(m.isClosed, false);
    assert.equal(m.qty, 300);
    assert.equal(m.subtitle, '62500 PE 25JAN2027');
    assert.equal(m.positionLine, 'Overnight • 300 @ ₹860.31');
    assert.equal(m.ltp, 872.60);
    assert.equal(m.dayChange, 42.35);
    assert.equal(m.dayChangePct, 5.10);
    assert.equal(m.totalPnl, 3687.00);
    assert.equal(m.dayPnl, 12705.00);
});

test('supports open SELL short positions, closed round-trip trades, and NSE cash equities', () => {
    const shortM = Engine.computeDemoPositionMetrics({
        symbol: 'SENSEX',
        instrumentType: 'OPTION',
        optionType: 'CE',
        strike: 83000,
        expiry: '2026-12-30',
        product: 'Intraday',
        lots: 2,
        lotSize: 20,
        buyPrice: '',
        sellPrice: 300
    }, { ltp: 250, change: -20, prevClose: 270 });
    assert.equal(shortM.exchange, 'BFO');
    assert.equal(shortM.badgeChar, 'S');
    assert.equal(shortM.side, 'SELL');
    assert.equal(shortM.qty, 40);
    assert.equal(shortM.totalPnl, 2000);
    assert.equal(shortM.dayPnl, 800);

    const closedM = Engine.computeDemoPositionMetrics({
        symbol: 'GOLD MINI',
        instrumentType: 'OPTION',
        optionType: 'CE',
        strike: 123500,
        expiry: '2027-01-25',
        product: 'Overnight',
        lots: 1,
        lotSize: 10,
        buyPrice: 1200,
        sellPrice: 1350
    }, { ltp: 1400, change: 100, prevClose: 1300 });
    assert.equal(closedM.exchange, 'MCX');
    assert.equal(closedM.isClosed, true);
    assert.equal(closedM.totalPnl, 1500);
    assert.equal(closedM.dayPnl, 1500);
    assert.ok(closedM.positionLine.includes('→'));

    const eqM = Engine.computeDemoPositionMetrics({
        symbol: 'TCS',
        instrumentType: 'EQUITY',
        product: 'Overnight',
        lots: 10,
        lotSize: 1,
        buyPrice: 3500,
        sellPrice: ''
    }, { ltp: 3560, change: 40, prevClose: 3520 });
    assert.equal(eqM.exchange, 'NSE');
    assert.equal(eqM.subtitle, 'EQUITY CASH');
    assert.equal(eqM.totalPnl, 600);
    assert.equal(eqM.dayPnl, 400);

    const sum = Engine.computePortfolioSummary([shortM, closedM, eqM]);
    assert.equal(sum.count, 3);
    assert.equal(sum.openCount, 2);
    assert.equal(sum.closedCount, 1);
    assert.equal(sum.totalPnl, 4100);
    assert.equal(sum.dayPnl, 2700);
});

test('extractQuoteFromOptionChain matches exact strike & option type', () => {
    const chain = {
        expiry: '2027-01-25',
        rows: [
            { strike: 62400, ceLtp: 950, ceChange: 10, peLtp: 780, peChange: -15 },
            { strike: 62500, ceLtp: 890, ceChange: 22, peLtp: 872.6, peChange: 42.35 },
            { strike: 62600, ceLtp: 820, ceChange: -5, peLtp: 960, peChange: 60 }
        ]
    };
    const pe = Engine.extractQuoteFromOptionChain(chain, 62500, 'PE');
    assert.equal(pe.ltp, 872.6);
    assert.equal(pe.change, 42.35);
    assert.equal(pe.prevClose, 830.25);

    const ce = Engine.extractQuoteFromOptionChain(chain, 62500, 'CE');
    assert.equal(ce.ltp, 890);
    assert.equal(ce.change, 22);
    assert.equal(ce.prevClose, 868);

    assert.equal(Engine.extractQuoteFromOptionChain(chain, 99999, 'PE'), null);
});

test('normalizeScriptInput & formatExpiryTag handle aliases and ISO dates', () => {
    assert.equal(Engine.normalizeScriptInput('NIFTY 50'), 'NIFTY');
    assert.equal(Engine.normalizeScriptInput('BANK NIFTY'), 'BANKNIFTY');
    assert.equal(Engine.normalizeScriptInput('GOLD MINI'), 'GOLDM');
    assert.equal(Engine.normalizeScriptInput('SILVER MINI'), 'SILVERM');
    assert.equal(Engine.normalizeScriptInput('RELIANCE.NS'), 'RELIANCE');
    assert.equal(Engine.formatExpiryTag('2027-01-25'), '25JAN2027');
    assert.equal(Engine.formatExpiryTag('28DEC2026'), '28DEC2026');
});

test('preview with empty buy/sell price shows 0 Total P/L instead of ltp * qty', () => {
    const m = Engine.computeDemoPositionMetrics({
        symbol: 'BANKNIFTY',
        instrumentType: 'OPTION',
        optionType: 'PE',
        strike: 62500,
        expiry: '2027-01-25',
        product: 'Overnight',
        lots: 10,
        lotSize: 30,
        buyPrice: '',
        sellPrice: ''
    }, { ltp: 758.35, change: -71.90, prevClose: 830.25 });
    assert.equal(m.totalPnl, 0);
    assert.equal(m.dayPnl, -21570.00);
});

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

test('exact math: BANKNIFTY 62500 PE 25JAN2027 sets both Total P/L and Day P/L to actual ₹3,687.00', () => {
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
    assert.equal(m.dayPnl, 3687.00);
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
    assert.equal(shortM.dayPnl, 2000);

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
    assert.equal(eqM.dayPnl, 600);

    const sum = Engine.computePortfolioSummary([shortM, closedM, eqM]);
    assert.equal(sum.count, 3);
    assert.equal(sum.openCount, 2);
    assert.equal(sum.closedCount, 1);
    assert.equal(sum.totalPnl, 4100);
    assert.equal(sum.dayPnl, 4100);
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
    assert.equal(m.dayPnl, 0);
});

test('GOLDM 125500 PE example matches actual P/L ₹18,140.00 in both Total P/L and Day P/L', () => {
    const m = Engine.computeDemoPositionMetrics({
        symbol: 'GOLDM',
        instrumentType: 'OPTION',
        optionType: 'PE',
        strike: 125500,
        expiry: '2027-01-29',
        product: 'Intraday',
        side: 'BUY',
        lots: 2,
        lotSize: 10,
        buyPrice: 2962.50,
        sellPrice: ''
    }, { ltp: 3869.50, change: -476.50, prevClose: 4346.00 });
    assert.equal(m.qty, 20);
    assert.equal(m.totalPnl, 18140.00);
    assert.equal(m.dayPnl, 18140.00);
});

test('keeps GOLD, GOLDM, SILVER, and SILVERM distinct with exact MCX lot sizes and exchanges', () => {
    assert.equal(Engine.normalizeScriptInput('GOLD'), 'GOLD');
    assert.equal(Engine.normalizeScriptInput('GOLD_INR'), 'GOLD');
    assert.equal(Engine.normalizeScriptInput('GOLDM'), 'GOLDM');
    assert.equal(Engine.normalizeScriptInput('GOLD MINI'), 'GOLDM');
    assert.equal(Engine.normalizeScriptInput('SILVER'), 'SILVER');
    assert.equal(Engine.normalizeScriptInput('SILVER_INR'), 'SILVER');
    assert.equal(Engine.normalizeScriptInput('SILVERM'), 'SILVERM');
    assert.equal(Engine.normalizeScriptInput('SILVER MINI'), 'SILVERM');

    assert.equal(Engine.getDefaultLotSize('GOLD', 'FUTURE'), 100);
    assert.equal(Engine.getDefaultLotSize('GOLDM', 'FUTURE'), 10);
    assert.equal(Engine.getDefaultLotSize('SILVER', 'OPTION'), 30);
    assert.equal(Engine.getDefaultLotSize('SILVERM', 'OPTION'), 5);

    assert.equal(Engine.resolveExchange('GOLD', 'FUTURE'), 'MCX');
    assert.equal(Engine.resolveExchange('SILVER', 'OPTION'), 'MCX');
    assert.equal(Engine.resolveExchange('RELIANCE', 'FUTURE'), 'NFO');
    assert.equal(Engine.resolveExchange('SENSEX', 'FUTURE'), 'BFO');
    assert.equal(Engine.resolveExchange('RELIANCE', 'EQUITY'), 'NSE');
});

test('computes MCX and Equity Futures subtitles and long/short P/L accurately', () => {
    const goldFut = Engine.computeDemoPositionMetrics({
        symbol: 'GOLD',
        instrumentType: 'FUTURE',
        expiry: '2027-02-05',
        product: 'Overnight',
        side: 'BUY',
        lots: 1,
        lotSize: 100,
        buyPrice: 125000,
        sellPrice: ''
    }, { ltp: 125580, change: 989, prevClose: 124591 });

    assert.equal(goldFut.displaySymbol, 'GOLD');
    assert.equal(goldFut.exchange, 'MCX');
    assert.equal(goldFut.subtitle, 'FUT 05FEB2027');
    assert.equal(goldFut.qty, 100);
    assert.equal(goldFut.totalPnl, 58000);
    assert.equal(goldFut.dayPnl, 58000);

    const relFutShort = Engine.computeDemoPositionMetrics({
        symbol: 'RELIANCE',
        instrumentType: 'FUT',
        expiry: '2027-01-25',
        product: 'Intraday',
        lots: 1,
        lotSize: 500,
        buyPrice: '',
        sellPrice: 1230
    }, { ltp: 1215.5, change: -10, prevClose: 1225.5 });

    assert.equal(relFutShort.exchange, 'NFO');
    assert.equal(relFutShort.subtitle, 'FUT 25JAN2027');
    assert.equal(relFutShort.side, 'SELL');
    assert.equal(relFutShort.totalPnl, 7250);
    assert.equal(relFutShort.dayPnl, 7250);
});

test('extractFutureQuoteFromLiveMarket selects benchmark or preferred expiry cleanly', () => {
    const lm = {
        gold: {
            price: 125580,
            prevClose: 124591,
            change: 989,
            contracts: [
                { expiry: '2027-02-05', price: 125580, prevClose: 124591, change: 989, isCurrentBenchmark: true },
                { expiry: '2027-04-05', price: 127044, prevClose: 126156, change: 888, isCurrentBenchmark: false }
            ]
        },
        silverMini: {
            price: 152570,
            prevClose: 150112,
            change: 2458,
            contracts: []
        }
    };

    const gDefault = Engine.extractFutureQuoteFromLiveMarket(lm, 'GOLD');
    assert.equal(gDefault.expiry, '2027-02-05');
    assert.equal(gDefault.ltp, 125580);
    assert.deepEqual(Array.from(gDefault.expiries), ['2027-02-05', '2027-04-05']);

    const gApr = Engine.extractFutureQuoteFromLiveMarket(lm, 'GOLD', '2027-04-05');
    assert.equal(gApr.expiry, '2027-04-05');
    assert.equal(gApr.ltp, 127044);
    assert.equal(gApr.change, 888);

    const smFallback = Engine.extractFutureQuoteFromLiveMarket(lm, 'SILVERM');
    assert.equal(smFallback.ltp, 152570);
    assert.equal(smFallback.change, 2458);

    assert.equal(Engine.extractFutureQuoteFromLiveMarket(lm, 'RELIANCE'), null);
});

test('auto lot size lookup resolves INDEX, MCX, and extra NSE F&O Call/Put scripts accurately', () => {
    assert.equal(Engine.getDefaultLotSize('NIFTY', 'OPTION'), 75);
    assert.equal(Engine.getDefaultLotSize('BANKNIFTY', 'OPTION'), 30);
    assert.equal(Engine.getDefaultLotSize('SENSEX', 'OPTION'), 20);
    assert.equal(Engine.getDefaultLotSize('GOLDM', 'OPTION'), 10);
    assert.equal(Engine.getDefaultLotSize('SILVERM', 'OPTION'), 5);
    assert.equal(Engine.getDefaultLotSize('MARUTI', 'OPTION'), 100);
    assert.equal(Engine.getDefaultLotSize('BAJFINANCE', 'OPTION'), 125);
    assert.equal(Engine.getDefaultLotSize('TATASTEEL', 'OPTION'), 5500);
    assert.equal(Engine.getDefaultLotSize('RELIANCE', 'OPTION'), 500);
    assert.equal(Engine.getDefaultLotSize('RELIANCE', 'EQUITY'), 1);
});

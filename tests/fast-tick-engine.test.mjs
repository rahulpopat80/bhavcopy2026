import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function loadTerminalUi() {
    const store = new Map();
    const listeners = new Map();
    const sandbox = {
        console, Math, Date, Number, String, Array, Object, Boolean, Set, Map, JSON, RegExp, URL, isNaN, isFinite,
        setTimeout: () => 0,
        clearTimeout() {},
        setInterval: () => 0,
        clearInterval() {},
        requestAnimationFrame: cb => cb(),
        location: { protocol: 'https:', host: 'example.com' },
        localStorage: {
            getItem: k => (store.has(k) ? store.get(k) : null),
            setItem: (k, v) => store.set(k, String(v)),
            removeItem: k => store.delete(k)
        },
        document: {
            hidden: false,
            documentElement: { setAttribute() {}, removeAttribute() {}, getAttribute: () => null },
            body: { classList: { add() {}, remove() {}, toggle() {}, contains: () => false } },
            getElementById: () => null,
            querySelector: () => null,
            querySelectorAll: () => [],
            addEventListener(type, fn) {
                if (!listeners.has(type)) listeners.set(type, []);
                listeners.get(type).push(fn);
            }
        },
        addEventListener() {},
        dispatchEvent() { return true; },
        CustomEvent: class CustomEvent { constructor(t, init = {}) { this.type = t; this.detail = init.detail; } },
        WebSocket: class WebSocket { static OPEN = 1; static CONNECTING = 0; constructor() {} close() {} }
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    const code = fs.readFileSync('./rf-terminal-ui.js', 'utf8');
    vm.runInNewContext(code, sandbox, { filename: 'rf-terminal-ui.js' });
    return sandbox.RfTerminalUI;
}

test('validateCustomWsUrl accepts only ws:// and wss:// URLs', () => {
    const ui = loadTerminalUi();
    assert.equal(ui.validateCustomWsUrl('wss://feed.example.com/ticks'), 'wss://feed.example.com/ticks');
    assert.equal(ui.validateCustomWsUrl('ws://localhost:8080/live'), 'ws://localhost:8080/live');
    assert.equal(ui.validateCustomWsUrl(''), '');
    assert.equal(ui.validateCustomWsUrl('https://feed.example.com/ticks'), '');
    assert.equal(ui.validateCustomWsUrl('javascript:alert(1)'), '');
    assert.equal(ui.validateCustomWsUrl('not-a-url'), '');
});

test('parseExternalTickMessage normalizes snapshots, single ticks, arrays, and rejects garbage', () => {
    const ui = loadTerminalUi();

    const snap = ui.parseExternalTickMessage(JSON.stringify({ type: 'market_tick', data: { nifty: { price: 25100 } } }));
    assert.equal(snap.kind, 'snapshot');
    assert.equal(snap.data.nifty.price, 25100);

    const single = ui.parseExternalTickMessage(JSON.stringify({ symbol: 'nifty', ltp: 25200, prevClose: 25000 }));
    assert.equal(single.kind, 'ticks');
    assert.equal(single.ticks.length, 1);
    assert.equal(single.ticks[0].symbol, 'NIFTY');
    assert.equal(single.ticks[0].price, 25200);
    assert.equal(single.ticks[0].change, 200);
    assert.ok(Math.abs(single.ticks[0].changePercent - 0.8) < 1e-6);

    const batch = ui.parseExternalTickMessage({ ticks: [{ sym: 'goldm', close: 124000 }, { bad: true }] });
    assert.equal(batch.kind, 'ticks');
    assert.equal(batch.ticks.length, 1);
    assert.equal(batch.ticks[0].symbol, 'GOLDM');

    assert.equal(ui.parseExternalTickMessage('{bad json'), null);
    assert.equal(ui.parseExternalTickMessage({ foo: 'bar' }), null);
});

test('rfFlashPriceElement alternates -a/-b classes with zero offsetWidth layout reflow', () => {
    let offsetWidthReads = 0;
    const classes = new Set();
    const el = {
        dataset: {},
        get offsetWidth() { offsetWidthReads++; return 100; },
        classList: {
            add: (...xs) => xs.forEach(x => classes.add(x)),
            remove: (...xs) => xs.forEach(x => classes.delete(x)),
            contains: x => classes.has(x)
        }
    };
    const appSrc = fs.readFileSync('./app.js', 'utf8');
    const match = appSrc.match(/window\.rfFlashPriceElement = function\([\s\S]*?\n\};/);
    assert.ok(match, 'window.rfFlashPriceElement should exist in app.js');
    const sandbox = { window: {} };
    vm.runInNewContext(match[0], sandbox);
    const flash = sandbox.window.rfFlashPriceElement;

    assert.equal(flash(el, 1, 'rf-ribbon-tick-up', 'rf-ribbon-tick-down'), 'rf-ribbon-tick-up-a');
    assert.ok(classes.has('rf-ribbon-tick-up-a'));
    assert.equal(flash(el, 1, 'rf-ribbon-tick-up', 'rf-ribbon-tick-down'), 'rf-ribbon-tick-up-b');
    assert.ok(classes.has('rf-ribbon-tick-up-b'));
    assert.ok(!classes.has('rf-ribbon-tick-up-a'));
    assert.equal(flash(el, -1, 'rf-ribbon-tick-up', 'rf-ribbon-tick-down'), 'rf-ribbon-tick-down-a');
    assert.ok(classes.has('rf-ribbon-tick-down-a'));
    assert.equal(offsetWidthReads, 0);
});

test('app.js live ticker updater has zero offsetWidth layout reflows', () => {
    const appSrc = fs.readFileSync('./app.js', 'utf8');
    assert.equal(appSrc.includes('void valEl.offsetWidth'), false);
    assert.equal(appSrc.includes('void priceCell.offsetWidth'), false);
});

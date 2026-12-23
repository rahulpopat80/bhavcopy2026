import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function createHubEnv() {
    const store = new Map();
    const events = [];
    const localStorage = {
        getItem: k => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: k => store.delete(k),
        get length() { return store.size; },
        key: i => Array.from(store.keys())[i] ?? null
    };
    const makeEl = () => ({
        textContent: '',
        innerHTML: '',
        value: '',
        title: '',
        dataset: {},
        style: {},
        classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener() {},
        appendChild() {},
        setAttribute() {}
    });
    const document = {
        readyState: 'complete',
        body: makeEl(),
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: makeEl,
        createDocumentFragment: () => ({ appendChild() {} }),
        addEventListener() {}
    };
    class CustomEvent {
        constructor(type, init = {}) {
            this.type = type;
            this.detail = init.detail;
        }
    }
    const sandbox = {
        console, Math, Date, Number, String, Array, Object, Boolean, Set, Map, JSON, RegExp, isNaN, isFinite,
        setTimeout: () => 0,
        clearTimeout() {},
        setInterval: () => 0,
        clearInterval() {},
        requestAnimationFrame: cb => cb(),
        CustomEvent,
        localStorage,
        document,
        dispatchEvent: ev => { events.push(ev); return true; },
        addEventListener() {},
        fetch: async () => ({ ok: false, json: async () => ({}) })
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    sandbox.self = sandbox;
    const code = fs.readFileSync('./rf-notif-hub.js', 'utf8');
    vm.runInNewContext(code, sandbox, { filename: 'rf-notif-hub.js' });
    return { hub: sandbox.RfNotifHub, store, events, localStorage };
}

test('RfNotifHub provides 0ms dual sync, live status lookup, and bidirectional delete/clear across all 3 Special modules', () => {
    const { hub, store, events, localStorage } = createHubEnv();
    const now = Date.now();
    const closedSec = Math.floor((now - 600_000) / 1000);

    const idxSig = {
        id: 'spi_test_1', moduleId: 'ai_charts', symbol: 'NIFTY', symbolBase: 'NIFTY50',
        side: 'CALL', optionType: 'CE', strike: '25500', lotSize: 75,
        entry: 150, liveLtp: 150, target1: 210, target2: 270, sl: 115,
        chancePct: 90, confluenceScore: 90, signalStrengthPct: 90, status: 'OPEN',
        interval: '5m', signalTimeSec: closedSec, createdMs: now, confirmedClosedCandle: true,
        isSpecialIndex: true, specialGroup: 'index', specialTag: '★ SPECIAL INDEX'
    };
    const mcxSig = {
        id: 'spm_test_1', moduleId: 'ai_charts', symbol: 'GOLDM', symbolBase: 'GOLDM',
        side: 'CALL', optionType: 'CE', strike: '123500', lotSize: 10,
        entry: 1300, liveLtp: 1300, target1: 1400, target2: 1500, sl: 1250,
        chancePct: 88, confluenceScore: 88, signalStrengthPct: 88, status: 'OPEN',
        interval: '5m', signalTimeSec: closedSec, createdMs: now, confirmedClosedCandle: true,
        isSpecialIndex: true, isSpecialMcx: true, specialGroup: 'mcx', specialTag: '★ SPECIAL MCX'
    };
    const eqSig = {
        id: 'spe_test_1', moduleId: 'ai_charts', symbol: 'RELIANCE', symbolBase: 'RELIANCE',
        side: 'CALL', optionType: 'CE', strike: '1250', lotSize: 500,
        entry: 40, liveLtp: 40, target1: 48.8, target2: 56.5, sl: 35.6,
        target1Pts: 8.8, target2Pts: 16.5, slPts: 4.4, target1Pct: 22, target2Pct: 41.25, slPct: 11, optionAtr14: 5.5,
        chancePct: 92, confluenceScore: 92, signalStrengthPct: 92, status: 'OPEN',
        interval: '5m', signalTimeSec: closedSec, createdMs: now, confirmedClosedCandle: true,
        isSpecialIndex: true, isSpecialEquities: true, specialGroup: 'equities', specialTag: '★ SPECIAL EQUITIES'
    };

    // Seed local module ledgers to verify purge sync
    localStorage.setItem('rf_special_index_signals_v1', JSON.stringify([idxSig]));
    localStorage.setItem('rf_special_mcx_signals_v1', JSON.stringify([mcxSig]));
    localStorage.setItem('rf_special_equities_signals_v1', JSON.stringify([eqSig]));

    // 1. 0ms synchronous upsert + rf:special-sync event emitted immediately
    assert.ok(hub.upsertSignal(idxSig, { silent: true }));
    assert.ok(hub.upsertSignal(mcxSig, { silent: true }));
    assert.ok(hub.upsertSignal(eqSig, { silent: true }));

    const upsertSyncs = events.filter(e => e.type === 'rf:special-sync' && e.detail.reason === 'upsert');
    assert.equal(upsertSyncs.length, 3);
    assert.deepEqual(Array.from(upsertSyncs.map(e => e.detail.group)).sort(), ['equities', 'index', 'mcx']);

    // 2. Live status + LTP update reflects in getSpecialEntries immediately
    const liveUpd = hub.upsertSignal({ ...eqSig, liveLtp: 50, isLiveOcLtp: true }, { silent: true });
    assert.ok(liveUpd);
    const eqEntries = hub.getSpecialEntries('equities');
    assert.equal(eqEntries.length, 1);
    assert.equal(eqEntries[0].sl, 35.6);
    assert.equal(eqEntries[0].status, 'TGT_1_HIT');
    assert.equal(eqEntries[0].liveLtp, 50);
    assert.equal(eqEntries[0].pnl, 5000); // (50 - 40) * 500

    // 3. Clearing Special MCX removes ONLY MCX entries from hub & localStorage
    const deletedMcx = hub.deleteSpecialGroupEntries('mcx');
    assert.ok(deletedMcx >= 1);
    assert.equal(hub.getSpecialEntries('mcx').length, 0);
    assert.equal(hub.getSpecialEntries('index').length, 1);
    assert.equal(hub.getSpecialEntries('equities').length, 1);
    assert.equal(JSON.parse(store.get('rf_special_mcx_signals_v1')).length, 0);
    assert.equal(JSON.parse(store.get('rf_special_index_signals_v1')).length, 1);

    // 4. Deleting a single Special Equities row removes it from both hub & localStorage
    hub.deleteEntriesByIds(['spe_test_1'], { allowPinned: true, group: 'equities' });
    assert.equal(hub.getSpecialEntries('equities').length, 0);
    assert.equal(JSON.parse(store.get('rf_special_equities_signals_v1')).length, 0);
    assert.equal(hub.getSpecialEntries('index').length, 1);

    // 5. clearAllNotifications clears remaining non-pinned Special Index row & purges its ledger
    hub.clearAllNotifications();
    assert.equal(hub.getSpecialEntries('index').length, 0);
    assert.equal(JSON.parse(store.get('rf_special_index_signals_v1')).length, 0);
});

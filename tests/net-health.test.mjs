import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

function loadNetHealth() {
    const code = fs.readFileSync(path.resolve('rf-net-health.js'), 'utf8');
    const mod = { exports: {} };
    const ctx = { module: mod, exports: mod.exports, console };
    vm.runInNewContext(code, ctx);
    return mod.exports;
}

test('evaluateConnectivityHealth returns good (green) when online and latency is fast', () => {
    const { evaluateConnectivityHealth } = loadNetHealth();
    const res = evaluateConnectivityHealth({
        online: true,
        lastProbeOk: true,
        lastRttMs: 65,
        consecutiveFailures: 0,
        effectiveType: '4g',
        connectionRttMs: 50
    });
    assert.equal(res.status, 'good');
    assert.equal(res.reason, 'ONLINE');
    assert.equal(res.label, 'LIVE');
    assert.equal(res.rttText, '65ms');
});

test('evaluateConnectivityHealth returns bad (red) immediately when offline', () => {
    const { evaluateConnectivityHealth } = loadNetHealth();
    const res = evaluateConnectivityHealth({
        online: false,
        lastProbeOk: true,
        lastRttMs: 40
    });
    assert.equal(res.status, 'bad');
    assert.equal(res.reason, 'OFFLINE');
    assert.equal(res.label, 'OFFLINE');
});

test('evaluateConnectivityHealth returns bad (red) when health probe fails', () => {
    const { evaluateConnectivityHealth } = loadNetHealth();
    const res = evaluateConnectivityHealth({
        online: true,
        lastProbeOk: false,
        consecutiveFailures: 1,
        lastRttMs: 3000
    });
    assert.equal(res.status, 'bad');
    assert.equal(res.reason, 'PROBE_FAILED');
});

test('evaluateConnectivityHealth returns bad (red) when latency is slow (>= 1500ms) or 2g/slow-2g', () => {
    const { evaluateConnectivityHealth } = loadNetHealth();

    const slowRtt = evaluateConnectivityHealth({
        online: true,
        lastProbeOk: true,
        lastRttMs: 1850,
        consecutiveFailures: 0
    });
    assert.equal(slowRtt.status, 'bad');
    assert.equal(slowRtt.reason, 'SLOW_LATENCY');
    assert.equal(slowRtt.label, 'SLOW');
    assert.equal(slowRtt.rttText, '1850ms');

    const slowNet = evaluateConnectivityHealth({
        online: true,
        lastProbeOk: true,
        lastRttMs: 400,
        effectiveType: '2g',
        connectionRttMs: 1800
    });
    assert.equal(slowNet.status, 'bad');
    assert.equal(slowNet.reason, 'SLOW_NETWORK');
});

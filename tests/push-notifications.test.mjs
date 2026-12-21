import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  DEFAULT_VAPID_PUBLIC_KEY,
  parseServiceAccountFromEnv,
  hashDeviceToken,
  validatePushRegistrationPayload,
  buildSignalPushPayload,
  shouldDispatchSignalPush,
  isStaleTokenError
} from '../api/push-service.js';

test('parseServiceAccountFromEnv parses full JSON secret and normalizes escaped newlines', () => {
  const sampleJson = JSON.stringify({
    type: 'service_account',
    project_id: 'bhavcopy-e4acc',
    client_email: 'firebase-adminsdk-fbsvc@bhavcopy-e4acc.iam.gserviceaccount.com',
    private_key: '-----BEGIN PRIVATE KEY-----\\nABC123\\n-----END PRIVATE KEY-----\\n'
  });
  const sa = parseServiceAccountFromEnv({ FIREBASE_SERVICE_ACCOUNT_JSON: sampleJson });
  assert.ok(sa);
  assert.equal(sa.project_id, 'bhavcopy-e4acc');
  assert.equal(sa.private_key.includes('\nABC123\n'), true);
});

test('parseServiceAccountFromEnv supports split env vars and rejects incomplete credentials', () => {
  const sa = parseServiceAccountFromEnv({
    FIREBASE_PROJECT_ID: 'bhavcopy-e4acc',
    FIREBASE_CLIENT_EMAIL: 'svc@bhavcopy-e4acc.iam.gserviceaccount.com',
    FIREBASE_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\\nXYZ\\n-----END PRIVATE KEY-----'
  });
  assert.ok(sa);
  assert.equal(sa.client_email, 'svc@bhavcopy-e4acc.iam.gserviceaccount.com');
  assert.equal(parseServiceAccountFromEnv({}), null);
  assert.equal(parseServiceAccountFromEnv({ FIREBASE_SERVICE_ACCOUNT_JSON: '{bad json' }), null);
});

test('validatePushRegistrationPayload accepts valid FCM tokens and rejects malformed inputs', () => {
  const goodToken = 'fcm_token_' + 'a1B2c3D4e5F6'.repeat(10);
  const res = validatePushRegistrationPayload({
    token: goodToken,
    authMode: 'google',
    email: 'RahulJComBank@gmail.com',
    uid: 'uid_123',
    deviceLabel: 'Android Chrome (PWA)',
    platform: 'Android'
  });
  assert.equal(res.valid, true);
  assert.equal(res.record.email, 'rahuljcombank@gmail.com');
  assert.equal(res.record.tokenHash, hashDeviceToken(goodToken));
  assert.equal(res.record.tokenHash.length, 40);

  assert.equal(validatePushRegistrationPayload({ token: 'short' }).valid, false);
  assert.equal(validatePushRegistrationPayload({ token: 'has whitespace ' + 'a'.repeat(40) }).valid, false);
  assert.equal(validatePushRegistrationPayload(null).valid, false);
});

test('buildSignalPushPayload builds high-priority FCM payloads for NEW signals and Target/SL hits', () => {
  const newPayload = buildSignalPushPayload({
    id: 'MCX_GOLDM_1734190000',
    module: 'MCX',
    tabId: 'mcx',
    symbolCode: 'GOLDM',
    scriptName: 'GOLDM 29DEC2026 126000 PE',
    optType: 'PE',
    entry: 2822.04,
    tgt1: 3054.86,
    tgt2: 3210.07,
    sl1: 2705.63,
    status: 'RUNNING',
    possibilityPct: 86
  }, 'NEW', 'https://example.app');

  assert.equal(newPayload.title, 'BUY PUT (PE) : GOLDM 29DEC2026 126000 PE (MCX)');
  assert.equal(newPayload.webpush.headers.Urgency, 'high');
  assert.equal(newPayload.android.priority, 'high');
  assert.equal(newPayload.apns.headers['apns-priority'], '10');
  assert.equal(newPayload.webpush.fcmOptions.link, 'https://example.app/?tab=all-in-one&aioTab=mcx&sym=GOLDM');
  assert.equal(newPayload.data.signalId, 'MCX_GOLDM_1734190000');

  const tgtPayload = buildSignalPushPayload({
    id: 'MCX_GOLDM_1734190000',
    module: 'MCX',
    tabId: 'mcx',
    symbolCode: 'GOLDM',
    scriptName: 'GOLDM 29DEC2026 126000 PE',
    optType: 'PE',
    entry: 2822,
    liveLtp: 3060,
    status: 'TGT 1 HIT'
  }, 'STATUS');

  assert.equal(tgtPayload.title, 'TGT 1 HIT : GOLDM 29DEC2026 126000 PE (MCX)');
  assert.ok(tgtPayload.body.includes('3,060'));
});

test('shouldDispatchSignalPush skips historical pre-boot signals, prevents duplicates, and allows TGT/SL updates', () => {
  const bootMs = Date.UTC(2026, 11, 14, 10, 0, 0);
  const dispatchedSet = new Set();

  // Historical signal from 2 hours before boot -> skipped
  const oldCheck = shouldDispatchSignalPush(
    { id: 'SIG_OLD', timestampMs: bootMs - 2 * 3600 * 1000, status: 'RUNNING' },
    'NEW',
    { bootTimestampMs: bootMs, dispatchedSet }
  );
  assert.equal(oldCheck.shouldSend, false);

  // Fresh post-boot signal -> dispatched once
  const freshSig = { id: 'SIG_NEW', timestampMs: bootMs + 60 * 1000, status: 'RUNNING' };
  const firstCheck = shouldDispatchSignalPush(freshSig, 'NEW', { bootTimestampMs: bootMs, dispatchedSet });
  assert.equal(firstCheck.shouldSend, true);
  dispatchedSet.add(firstCheck.key);

  // Duplicate relay of same signal -> skipped
  const dupCheck = shouldDispatchSignalPush(freshSig, 'NEW', { bootTimestampMs: bootMs, dispatchedSet });
  assert.equal(dupCheck.shouldSend, false);

  // Target hit transition on same signal -> dispatched
  const tgtCheck = shouldDispatchSignalPush(
    { ...freshSig, status: 'TGT 1 HIT' },
    'STATUS',
    { bootTimestampMs: bootMs, dispatchedSet }
  );
  assert.equal(tgtCheck.shouldSend, true);
});

test('isStaleTokenError identifies unregistered/invalid FCM tokens for automatic pruning', () => {
  assert.equal(isStaleTokenError('messaging/registration-token-not-registered'), true);
  assert.equal(isStaleTokenError('messaging/invalid-registration-token'), true);
  assert.equal(isStaleTokenError('messaging/internal-error'), false);
});

test('security guard: public VAPID key is set and zero private keys exist in source files', () => {
  assert.equal(DEFAULT_VAPID_PUBLIC_KEY.length > 60, true);
  const filesToCheck = [
    '../api/push-service.js',
    '../rf-push.js',
    '../sw.js',
    '../firebase-messaging-sw.js',
    '../server.js',
    '../.env.example'
  ];
  for (const rel of filesToCheck) {
    const content = fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
    assert.equal(content.includes('BEGIN PRIVATE KEY'), false, `Private key must NEVER exist in ${rel}`);
    assert.equal(content.includes('fee72afdf4c52be2054cd0a3e932df7a055ea1f1'), false, `Private key ID must NEVER exist in ${rel}`);
  }
});

test('firebase-admin v14 modular cert() and getFirestore/getMessaging/getAuth initialize cleanly', async () => {
  const { generateKeyPairSync } = await import('node:crypto');
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

  const { initializeApp, getApps, deleteApp, cert } = await import('firebase-admin/app');
  const { getFirestore } = await import('firebase-admin/firestore');
  const { getMessaging } = await import('firebase-admin/messaging');
  const { getAuth } = await import('firebase-admin/auth');

  const testAppName = `rf-unit-test-${Date.now()}`;
  const app = initializeApp(
    {
      credential: cert({
        project_id: 'bhavcopy-e4acc',
        client_email: 'unit-test@bhavcopy-e4acc.iam.gserviceaccount.com',
        private_key: pem
      }),
      projectId: 'bhavcopy-e4acc'
    },
    testAppName
  );
  try {
    assert.ok(getApps().some((a) => a.name === testAppName));
    const db = getFirestore(app);
    const msg = getMessaging(app);
    const auth = getAuth(app);
    assert.equal(typeof db.collection, 'function');
    assert.equal(typeof msg.sendEachForMulticast, 'function');
    assert.equal(typeof auth.verifyIdToken, 'function');
  } finally {
    await deleteApp(app);
  }
});


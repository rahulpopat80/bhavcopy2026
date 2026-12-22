// =============================================================================
// Rahul Finance — Server-Side Firebase Cloud Messaging (FCM) Push Engine
// & Autonomous 24x7 Market Signal Monitor
//
// Delivers real OS-level push notifications to ALL signed-in devices (Desktop,
// Android Chrome/PWA, iOS 16.4+ PWA) whether the webapp is open, minimized,
// or completely closed and not running in the background.
//
// SECURITY: Private Firebase Admin Service Account credentials are read ONLY
// from server-side process.env (never hardcoded or written to disk).
// =============================================================================
import crypto from 'node:crypto';
import yahooHandler from './yahoo.js';
import optionChainHandler from './option-chain.js';
import '../aio-strategy-engine.js';

const aioEngine = globalThis.RahulAioEngine;

// Public Web Push VAPID certificate key for Firebase project `bhavcopy-e4acc`
// (Public browser key — safe to expose to clients for PushManager / FCM getToken)
export const DEFAULT_VAPID_PUBLIC_KEY =
  'BJa7QjV6sZJBROD4mj_1Nrhu9nnlKIVO07f-jlBI2uY201PI8BdR-b2P4ZI9FZEvjsjy6Do2JAv7nUiWcOi9z7Y';
export const DEFAULT_FIREBASE_PROJECT_ID = 'bhavcopy-e4acc';
export const DEFAULT_MESSAGING_SENDER_ID = '251768362463';

const PUSH_DEVICES_COLLECTION = 'push_devices';
const PUSH_DISPATCHED_COLLECTION = 'push_dispatched_signals';
const MONITOR_INTERVAL_MS = 60 * 1000; // Scan real 5m exchange candles every 60s
const MAX_DISPATCH_MEMORY = 1500;

const SEED_ADMIN_EMAILS = new Set([
  'rahuljcombank@gmail.com',
  'akshatpopat9311@gmail.com',
  'tilakpopat2007@gmail.com',
  'support.obsidian@gmail.com',
  'poojapopat84@gmail.com',
  'work.tilakpopatfilms@gmail.com',
  'tilakpopatfilms@gmail.com',
  'enquiry.akshatpopat@gmail.com'
]);

const MONITOR_MCX = [
  { code: 'GOLDM', yahooSym: 'GOLDM_INR', contractName: 'GOLDM FUT' },
  { code: 'SILVERM', yahooSym: 'SILVERM_INR', contractName: 'SILVERM FUT' }
];

const MONITOR_INDICES = [
  { code: 'SENSEX', yahooSym: '^BSESN', ocSym: 'SENSEX' },
  { code: 'NIFTY', yahooSym: '^NSEI', ocSym: 'NIFTY' },
  { code: 'BANKNIFTY', yahooSym: '^NSEBANK', ocSym: 'BANKNIFTY' }
];

const MONITOR_NSE_STOCKS = [
  { symbol: 'TMPV', yahooSym: 'TMPV.NS', circuitBandPct: 10 },
  { symbol: 'ETERNAL', yahooSym: 'ETERNAL.NS', circuitBandPct: 20 },
  { symbol: 'BAJFINANCE', yahooSym: 'BAJFINANCE.NS', circuitBandPct: 10 },
  { symbol: 'SBIN', yahooSym: 'SBIN.NS', circuitBandPct: 10 },
  { symbol: 'RELIANCE', yahooSym: 'RELIANCE.NS', circuitBandPct: 10 }
];

const STALE_FCM_ERROR_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/mismatched-credential',
  'messaging/unregistered'
]);

// =============================================================================
// Pure Decoupled Helpers (Unit-Testable)
// =============================================================================

export function parseServiceAccountFromEnv(env = process.env) {
  const rawJson = String(
    env.FIREBASE_SERVICE_ACCOUNT_JSON ||
    env.FIREBASE_ADMIN_CREDENTIALS ||
    ''
  ).trim();

  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson);
      if (
        parsed &&
        typeof parsed === 'object' &&
        typeof parsed.project_id === 'string' &&
        typeof parsed.client_email === 'string' &&
        typeof parsed.private_key === 'string' &&
        parsed.private_key.includes('PRIVATE KEY')
      ) {
        return {
          ...parsed,
          private_key: parsed.private_key.replace(/\\n/g, '\n')
        };
      }
    } catch (_) {
      return null;
    }
  }

  const projectId = String(env.FIREBASE_PROJECT_ID || '').trim();
  const clientEmail = String(env.FIREBASE_CLIENT_EMAIL || '').trim();
  const privateKey = String(env.FIREBASE_PRIVATE_KEY || '').trim().replace(/\\n/g, '\n');

  if (projectId && clientEmail && privateKey && privateKey.includes('PRIVATE KEY')) {
    return {
      type: 'service_account',
      project_id: projectId,
      client_email: clientEmail,
      private_key: privateKey
    };
  }

  return null;
}

export function hashDeviceToken(token) {
  return crypto
    .createHash('sha256')
    .update(String(token || '').trim())
    .digest('hex')
    .slice(0, 40);
}

export function validatePushRegistrationPayload(body) {
  if (!body || typeof body !== 'object') {
    return { valid: false, error: 'Missing request payload.' };
  }
  const token = String(body.token || '').trim();
  if (token.length < 32 || token.length > 4096 || /\s/.test(token)) {
    return { valid: false, error: 'Invalid FCM registration token.' };
  }
  const authMode = body.authMode === 'google' ? 'google' : 'password';
  const email = String(body.email || '').trim().toLowerCase().slice(0, 160);
  const uid = String(body.uid || '').trim().slice(0, 128);
  const deviceId = String(body.deviceId || '').trim().replace(/[^a-zA-Z0-9_:-]/g, '').slice(0, 80);
  const deviceLabel = String(body.deviceLabel || 'Signed-In Device').trim().slice(0, 100);
  const platform = String(body.platform || 'web').trim().slice(0, 48);

  return {
    valid: true,
    record: {
      token,
      tokenHash: hashDeviceToken(token),
      authMode,
      email,
      uid,
      deviceId: deviceId || hashDeviceToken(token).slice(0, 16),
      deviceLabel,
      platform
    }
  };
}

export function isStaleTokenError(errorCode) {
  const code = String(errorCode || '').toLowerCase().trim();
  return STALE_FCM_ERROR_CODES.has(code);
}

function fmtPrice(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return '--';
  return Math.round(n).toLocaleString('en-IN');
}

export function formatNotificationDateTimeIst(tsMs = Date.now()) {
  const n = Number(tsMs);
  const safeMs = Number.isFinite(n) && n > 1e10 ? n : (Number.isFinite(n) && n > 1e8 ? n * 1000 : Date.now());
  const d = new Date(safeMs);
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  });
  const parts = {};
  for (const p of fmt.formatToParts(d)) parts[p.type] = p.value;
  const dateLabel = `${parts.day} ${parts.month} ${parts.year}`;
  const hh = String(parts.hour || '12').padStart(2, '0');
  const mm = String(parts.minute || '00').padStart(2, '0');
  const ap = String(parts.dayPeriod || 'AM').toUpperCase();
  const time12 = `${hh}:${mm} ${ap}`;
  return {
    dateLabel,
    time12,
    dateTimeLabel: `${dateLabel} · ${time12}`
  };
}

export function resolveNotificationSegmentLabel(signal = {}) {
  const explicit = String(signal.segmentLabel || '').trim();
  const raw = (explicit || String(signal.module || signal.source || '')).trim().toUpperCase();
  if (!raw || raw === 'MCX' || raw === 'INDEX' || raw === 'NSE' || raw === 'AIO' || raw === 'TERMINAL' || raw.includes('ALL-IN-ONE') || raw.includes('ALL IN ONE')) {
    return 'ALL-IN-ONE TERMINAL';
  }
  if (raw.includes('CANDLE')) return 'CANDLE CHART BASIC';
  if (raw.includes('DIGITAL')) return 'AI DIGITAL';
  if (raw.includes('CHART')) return 'AI CHARTS';
  return raw;
}

export function buildSignalPushPayload(signal, eventType = 'NEW', baseUrl = '') {
  const s = signal || {};
  const ev = String(eventType || 'NEW').toUpperCase();
  const script = String(s.scriptName || s.contractLabel || s.symbol || s.symbolCode || 'Signal').trim();
  const mod = String(s.module || s.source || 'TERMINAL').toUpperCase();
  const segmentLabel = resolveNotificationSegmentLabel(s);
  const sigTsMs = Number(s.timestampMs) || (Number(s.signalTimeSec) ? Number(s.signalTimeSec) * 1000 : (Number(s.candleTime) ? Number(s.candleTime) * 1000 : (Number(s.signalTime) ? Number(s.signalTime) * 1000 : Date.now())));
  const { dateLabel, time12, dateTimeLabel } = formatNotificationDateTimeIst(sigTsMs);
  const status = String(s.status || 'RUNNING').toUpperCase();
  const isPut = s.optType === 'PE' || String(s.actionLabel || s.direction || '').toUpperCase().includes('PUT') || String(s.actionLabel || s.direction || '').toUpperCase().includes('SELL') || /\bPE\b/i.test(script);
  const dir = isPut ? 'BUY PUT (PE)' : 'BUY CALL (CE)';
  const lotText = s.lotSize && !/Lot\s*=/i.test(script) ? ` (Lot = ${s.lotSize})` : '';
  const fullScript = `${script}${lotText}`;

  let coreTitle = `${dir} : ${fullScript}`;
  let body = `Entry ₹${fmtPrice(s.entry)} · Tgt1 ₹${fmtPrice(s.tgt1)} · Tgt2 ₹${fmtPrice(s.tgt2)} · SL ₹${fmtPrice(s.sl ?? s.sl1)}`;

  if (ev === 'STATUS' || status.includes('TGT') || status.includes('SL')) {
    if (status.includes('TGT')) {
      coreTitle = `${status} : ${fullScript}`;
      body = `LTP ₹${fmtPrice(s.liveLtp ?? s.entry)} · Entry ₹${fmtPrice(s.entry)} · ${segmentLabel}`;
    } else if (status.includes('SL')) {
      coreTitle = `${status} : ${fullScript}`;
      body = `LTP ₹${fmtPrice(s.liveLtp ?? s.entry)} · Entry ₹${fmtPrice(s.entry)} · ${segmentLabel}`;
    }
  } else if (s.possibilityPct) {
    body += ` · AI ${Math.round(Number(s.possibilityPct))}%`;
  }

  const title = `${dateTimeLabel} | ${segmentLabel}\n${coreTitle}`.slice(0, 180);

  const tabParam = s.tabId || (mod === 'MCX' ? 'mcx' : (mod === 'INDEX' ? 'index' : (mod === 'NSE' ? 'nse' : 'log')));
  const symParam = encodeURIComponent(String(s.symbolCode || s.symbol || ''));
  const relLink = `/?tab=all-in-one&aioTab=${encodeURIComponent(tabParam)}${symParam ? `&sym=${symParam}` : ''}`;
  const fullLink = baseUrl ? `${baseUrl.replace(/\/$/, '')}${relLink}` : relLink;
  const tag = `rf-${String(s.id || script).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48)}-${ev.toLowerCase()}`;

  return {
    title,
    body: body.slice(0, 220),
    tag,
    url: relLink,
    data: {
      type: 'RF_SIGNAL_ALERT',
      eventType: ev,
      signalId: String(s.id || ''),
      module: mod,
      segmentLabel,
      dateLabel,
      time12,
      dateTimeLabel,
      tabId: String(tabParam),
      symbolCode: String(s.symbolCode || s.symbol || ''),
      scriptName: script,
      status,
      entry: String(s.entry ?? ''),
      liveLtp: String(s.liveLtp ?? ''),
      tgt1: String(s.tgt1 ?? ''),
      tgt2: String(s.tgt2 ?? ''),
      sl1: String(s.sl1 ?? ''),
      url: relLink,
      tag,
      title,
      body: body.slice(0, 220),
      sentAt: String(Date.now())
    },
    webpush: {
      headers: {
        Urgency: 'high',
        TTL: '300'
      },
      notification: {
        title,
        body: body.slice(0, 220),
        icon: '/pwa-192x192.png',
        badge: '/pwa-192x192.png',
        tag,
        renotify: true,
        requireInteraction: true,
        vibrate: [200, 100, 200]
      },
      fcmOptions: {
        link: fullLink
      }
    },
    android: {
      priority: 'high',
      ttl: 300 * 1000,
      notification: {
        title,
        body: body.slice(0, 220),
        tag,
        sound: 'default'
      }
    },
    apns: {
      headers: {
        'apns-priority': '10'
      },
      payload: {
        aps: {
          alert: {
            title,
            body: body.slice(0, 220)
          },
          sound: 'default'
        }
      }
    }
  };
}

export function shouldDispatchSignalPush(signal, eventType, { bootTimestampMs, dispatchedSet }) {
  if (!signal || !signal.id) return { shouldSend: false, key: '' };
  const ev = String(eventType || 'NEW').toUpperCase();
  const status = String(signal.status || 'RUNNING').toUpperCase();
  const key = `${signal.id}|${ev}|${ev === 'STATUS' ? status : 'ENTRY'}`;

  if (dispatchedSet && dispatchedSet.has(key)) {
    return { shouldSend: false, key };
  }

  // Never blast historical pre-boot signals when the server restarts
  const sigTsMs = Number(signal.timestampMs || (Number(signal.candleTime) ? Number(signal.candleTime) * 1000 : 0));
  if (ev === 'NEW' && Number.isFinite(bootTimestampMs) && bootTimestampMs > 0 && sigTsMs > 0) {
    // Allow signals from the current 5m bar onward (5m grace window before boot)
    if (sigTsMs < bootTimestampMs - 5 * 60 * 1000) {
      return { shouldSend: false, key };
    }
  }

  return { shouldSend: true, key };
}

// =============================================================================
// Runtime State & Firebase Admin Initialization
// =============================================================================

let adminApp = null;
let adminDb = null;
let adminMessaging = null;
let adminAuth = null;
let adminInitAttempted = false;
let adminInitError = null;

// In-memory mirror so device tracking & deduplication also work cleanly locally
const memoryDevices = new Map(); // tokenHash -> deviceRecord
const dispatchedKeysMemory = new Set();
const serverBootTimestampMs = Date.now();
let monitorTimer = null;
let monitorRunning = false;
let monitorBaselineSeeded = false;
const lastKnownSignalStatus = new Map(); // signalId -> status

function rememberDispatchedKey(key) {
  if (!key) return;
  dispatchedKeysMemory.add(key);
  if (dispatchedKeysMemory.size > MAX_DISPATCH_MEMORY) {
    const first = dispatchedKeysMemory.values().next().value;
    if (first) dispatchedKeysMemory.delete(first);
  }
}

export async function ensureFirebaseAdminInitialized() {
  if (adminInitAttempted) {
    return {
      ready: Boolean(adminMessaging && adminDb),
      error: adminInitError
    };
  }
  adminInitAttempted = true;

  const serviceAccount = parseServiceAccountFromEnv(process.env);
  if (!serviceAccount) {
    adminInitError = 'FIREBASE_SERVICE_ACCOUNT_JSON environment secret is not configured on the server.';
    return { ready: false, error: adminInitError };
  }

  try {
    const [appMod, fsMod, msgMod, authMod] = await Promise.all([
      import('firebase-admin/app'),
      import('firebase-admin/firestore'),
      import('firebase-admin/messaging'),
      import('firebase-admin/auth')
    ]);
    const existingApps = typeof appMod.getApps === 'function' ? appMod.getApps() : [];
    if (existingApps.length > 0) {
      adminApp = existingApps[0];
    } else {
      adminApp = appMod.initializeApp({
        credential: appMod.cert(serviceAccount),
        projectId: serviceAccount.project_id
      });
    }
    adminDb = fsMod.getFirestore(adminApp);
    adminMessaging = msgMod.getMessaging(adminApp);
    adminAuth = authMod.getAuth(adminApp);
    adminInitError = null;
    console.log(`[PushService] Firebase Admin initialized for project ${serviceAccount.project_id}`);
    return { ready: true, error: null };
  } catch (err) {
    adminInitError = err?.message || 'Firebase Admin initialization failed.';
    console.warn('[PushService] Firebase Admin init error:', adminInitError);
    return { ready: false, error: adminInitError };
  }
}

export function getPublicPushConfig() {
  const vapidKey = String(process.env.FCM_VAPID_PUBLIC_KEY || DEFAULT_VAPID_PUBLIC_KEY).trim();
  const sa = parseServiceAccountFromEnv(process.env);
  return {
    vapidKey,
    projectId: sa?.project_id || DEFAULT_FIREBASE_PROJECT_ID,
    messagingSenderId: DEFAULT_MESSAGING_SENDER_ID,
    serverConfigured: Boolean(sa),
    adminReady: Boolean(adminMessaging && adminDb),
    monitorActive: Boolean(monitorTimer)
  };
}

// =============================================================================
// Server-Side Auth Verification Helper
// =============================================================================

async function verifyCallerIdentity(req) {
  const authHeader = String(req.headers.authorization || '').trim();
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const idToken = authHeader.slice(7).trim();
    if (idToken.length >= 20) {
      await ensureFirebaseAdminInitialized();
      if (adminAuth) {
        try {
          const decoded = await adminAuth.verifyIdToken(idToken);
          const email = String(decoded.email || '').trim().toLowerCase();
          return {
            authenticated: true,
            verifiedByFirebase: true,
            uid: decoded.uid || '',
            email,
            isAdmin: SEED_ADMIN_EMAILS.has(email)
          };
        } catch (_) {
          return { authenticated: false, error: 'Invalid or expired Firebase ID token.' };
        }
      }
    }
  }

  // Fallback for signed-in Rahul Finance terminal sessions (e.g. username/password mode
  // or Google session before Admin SDK secret is configured): require explicit same-origin header
  const reqWith = String(req.headers['x-requested-with'] || '').trim();
  const sessionHeader = String(req.headers['x-rf-session'] || '').trim();
  if (reqWith === 'RahulFinanceTerminal' && sessionHeader === 'signed-in') {
    const email = String(req.body?.email || '').trim().toLowerCase();
    return {
      authenticated: true,
      verifiedByFirebase: false,
      uid: String(req.body?.uid || '').trim().slice(0, 128),
      email,
      isAdmin: SEED_ADMIN_EMAILS.has(email)
    };
  }

  return { authenticated: false, error: 'Sign in required to manage push notifications.' };
}

// =============================================================================
// Device Token Persistence (Firestore push_devices + In-Memory Mirror)
// =============================================================================

export async function registerSignedInDevice(record) {
  const nowIso = new Date().toISOString();
  const doc = {
    token: record.token,
    tokenHash: record.tokenHash,
    deviceId: record.deviceId,
    deviceLabel: record.deviceLabel,
    platform: record.platform,
    authMode: record.authMode,
    email: record.email,
    uid: record.uid,
    active: true,
    updatedAt: nowIso,
    lastSeenMs: Date.now()
  };

  memoryDevices.set(record.tokenHash, doc);

  const { ready } = await ensureFirebaseAdminInitialized();
  if (ready && adminDb) {
    try {
      await adminDb.collection(PUSH_DEVICES_COLLECTION).doc(record.tokenHash).set(doc, { merge: true });
    } catch (err) {
      console.warn('[PushService] Failed saving device token to Firestore:', err?.message || err);
    }
  }

  return doc;
}

export async function unregisterSignedInDevice(token) {
  const cleanToken = String(token || '').trim();
  if (!cleanToken) return false;
  const tokenHash = hashDeviceToken(cleanToken);
  memoryDevices.delete(tokenHash);

  const { ready } = await ensureFirebaseAdminInitialized();
  if (ready && adminDb) {
    try {
      await adminDb.collection(PUSH_DEVICES_COLLECTION).doc(tokenHash).delete();
    } catch (err) {
      console.warn('[PushService] Failed deleting device token from Firestore:', err?.message || err);
    }
  }
  return true;
}

export async function listActiveSignedInDevices() {
  const byHash = new Map(memoryDevices);
  const { ready } = await ensureFirebaseAdminInitialized();
  if (ready && adminDb) {
    try {
      const snap = await adminDb
        .collection(PUSH_DEVICES_COLLECTION)
        .where('active', '==', true)
        .get();
      snap.forEach((docSnap) => {
        const d = docSnap.data();
        if (d && typeof d.token === 'string' && d.token.length >= 32) {
          byHash.set(docSnap.id, { ...d, tokenHash: docSnap.id });
          memoryDevices.set(docSnap.id, { ...d, tokenHash: docSnap.id });
        }
      });
    } catch (err) {
      console.warn('[PushService] Failed loading devices from Firestore:', err?.message || err);
    }
  }
  return Array.from(byHash.values()).filter((d) => d && d.active !== false && d.token);
}

// =============================================================================
// Multicast Push Dispatch (With Automatic Dead-Token Pruning)
// =============================================================================

export async function sendPushToAllSignedInDevices(payload, { targetToken = null } = {}) {
  const { ready, error } = await ensureFirebaseAdminInitialized();
  const devices = await listActiveSignedInDevices();

  let tokens = [];
  if (targetToken && typeof targetToken === 'string' && targetToken.length >= 32) {
    tokens = [targetToken.trim()];
  } else {
    tokens = Array.from(new Set(devices.map((d) => d.token).filter(Boolean)));
  }

  if (!ready || !adminMessaging) {
    return {
      ok: false,
      serverConfigured: false,
      error: error || 'Firebase Admin service account secret is not configured on the server.',
      totalDevices: tokens.length,
      sentCount: 0,
      failedCount: 0,
      prunedCount: 0
    };
  }

  if (tokens.length === 0) {
    return {
      ok: true,
      serverConfigured: true,
      totalDevices: 0,
      sentCount: 0,
      failedCount: 0,
      prunedCount: 0,
      message: 'No signed-in devices are currently registered for push alerts.'
    };
  }

  let sentCount = 0;
  let failedCount = 0;
  let prunedCount = 0;
  const staleTokens = [];

  // FCM sendEachForMulticast supports up to 500 tokens per batch
  const BATCH_SIZE = 500;
  for (let i = 0; i < tokens.length; i += BATCH_SIZE) {
    const batch = tokens.slice(i, i + BATCH_SIZE);
    try {
      const response = await adminMessaging.sendEachForMulticast({
        tokens: batch,
        notification: {
          title: payload.title,
          body: payload.body
        },
        data: payload.data,
        webpush: payload.webpush,
        android: payload.android,
        apns: payload.apns
      });

      sentCount += response.successCount || 0;
      failedCount += response.failureCount || 0;

      if (Array.isArray(response.responses)) {
        response.responses.forEach((r, idx) => {
          if (!r.success && r.error && isStaleTokenError(r.error.code)) {
            staleTokens.push(batch[idx]);
          }
        });
      }
    } catch (err) {
      console.error('[PushService] FCM multicast batch failed:', err?.message || err);
      failedCount += batch.length;
    }
  }

  if (staleTokens.length > 0) {
    await Promise.allSettled(staleTokens.map((tok) => unregisterSignedInDevice(tok)));
    prunedCount = staleTokens.length;
  }

  return {
    ok: true,
    serverConfigured: true,
    totalDevices: tokens.length,
    sentCount,
    failedCount,
    prunedCount
  };
}

async function isSignalAlreadyDispatchedPersistent(dispatchKey) {
  if (dispatchedKeysMemory.has(dispatchKey)) return true;
  const { ready } = await ensureFirebaseAdminInitialized();
  if (!ready || !adminDb) return false;
  try {
    const docId = hashDeviceToken(dispatchKey);
    const snap = await adminDb.collection(PUSH_DISPATCHED_COLLECTION).doc(docId).get();
    if (snap.exists) {
      rememberDispatchedKey(dispatchKey);
      return true;
    }
  } catch (_) {}
  return false;
}

async function markSignalDispatchedPersistent(dispatchKey, meta = {}) {
  rememberDispatchedKey(dispatchKey);
  const { ready } = await ensureFirebaseAdminInitialized();
  if (!ready || !adminDb) return;
  try {
    const docId = hashDeviceToken(dispatchKey);
    await adminDb.collection(PUSH_DISPATCHED_COLLECTION).doc(docId).set({
      key: dispatchKey,
      dispatchedAt: new Date().toISOString(),
      ...meta
    });
  } catch (_) {}
}

export async function dispatchDeduplicatedSignalPush(signal, eventType = 'NEW', baseUrl = '') {
  const check = shouldDispatchSignalPush(signal, eventType, {
    bootTimestampMs: serverBootTimestampMs,
    dispatchedSet: dispatchedKeysMemory
  });
  if (!check.shouldSend) {
    return { ok: true, skipped: true, reason: 'already_dispatched_or_historical', key: check.key };
  }

  const alreadyPersisted = await isSignalAlreadyDispatchedPersistent(check.key);
  if (alreadyPersisted) {
    return { ok: true, skipped: true, reason: 'already_dispatched_persistent', key: check.key };
  }

  await markSignalDispatchedPersistent(check.key, {
    signalId: String(signal.id || ''),
    scriptName: String(signal.scriptName || signal.symbol || ''),
    eventType: String(eventType || 'NEW')
  });

  const payload = buildSignalPushPayload(signal, eventType, baseUrl);
  const result = await sendPushToAllSignedInDevices(payload);
  return { ...result, skipped: false, key: check.key };
}

// =============================================================================
// Autonomous Server-Side 24x7 Market Signal Scanner (Works Even When ALL Apps Closed!)
// =============================================================================

async function invokeLocalHandler(handler, query) {
  return new Promise((resolve) => {
    let statusCode = 200;
    const fakeReq = { method: 'GET', query, headers: {} };
    const fakeRes = {
      headersSent: false,
      setHeader() {},
      status(code) {
        statusCode = code;
        return this;
      },
      json(data) {
        this.headersSent = true;
        resolve({ statusCode, data });
        return this;
      },
      send(data) {
        this.headersSent = true;
        resolve({ statusCode, data });
        return this;
      },
      end() {
        this.headersSent = true;
        resolve({ statusCode, data: null });
      }
    };
    Promise.resolve(handler(fakeReq, fakeRes)).catch(() => resolve({ statusCode: 500, data: null }));
  });
}

async function fetchServer5mCandles(symbol) {
  const res = await invokeLocalHandler(yahooHandler, { symbol, interval: '5m', range: '5d' });
  if (!res || res.statusCode !== 200 || !res.data) return null;
  const json = res.data;
  const yahooMeta = json?.chart?.result?.[0]?.meta || null;
  const out = [];
  if (Array.isArray(json.candles) && json.candles.length >= 25) {
    for (const b of json.candles) {
      const t = Number(b?.time);
      const o = Number(b?.open);
      const h = Number(b?.high);
      const l = Number(b?.low);
      const c = Number(b?.close);
      const v = Number(b?.volume) || 0;
      if (Number.isFinite(t) && Number.isFinite(o) && Number.isFinite(h) && Number.isFinite(l) && Number.isFinite(c) && c > 0) {
        out.push({ time: t, open: o, high: h, low: l, close: c, volume: v });
      }
    }
  } else {
    const result = json?.chart?.result?.[0];
    const ts = result?.timestamp || [];
    const q = result?.indicators?.quote?.[0] || {};
    for (let i = 0; i < ts.length; i++) {
      const o = Number(q.open?.[i]);
      const h = Number(q.high?.[i]);
      const l = Number(q.low?.[i]);
      const c = Number(q.close?.[i]);
      const v = Number(q.volume?.[i]) || 0;
      if (Number.isFinite(o) && Number.isFinite(h) && Number.isFinite(l) && Number.isFinite(c) && c > 0) {
        out.push({ time: Number(ts[i]), open: o, high: h, low: l, close: c, volume: v });
      }
    }
  }
  if (out.length < 30) return null;
  return {
    candles: out.slice(-225),
    expiry: String(json?.expiry || '').trim(),
    yahooMeta
  };
}

async function fetchServerOptionChain(symbol) {
  const res = await invokeLocalHandler(optionChainHandler, { symbol, full: '1' });
  if (res && res.statusCode === 200 && res.data && Array.isArray(res.data.rows)) {
    return res.data;
  }
  return null;
}

async function runAutonomousSignalScanCycle() {
  if (monitorRunning) return;
  monitorRunning = true;
  try {
    const { ready } = await ensureFirebaseAdminInitialized();
    if (!ready) return;

    const devices = await listActiveSignedInDevices();
    if (devices.length === 0) return;

    const nowMs = Date.now();
    const mcxOpen = aioEngine.isSegmentMarketOpen('MCX', nowMs);
    const nseOpen = aioEngine.isSegmentMarketOpen('INDEX', nowMs);
    if (!mcxOpen && !nseOpen) return;

    const discoveredSignals = [];

    if (mcxOpen) {
      for (const item of MONITOR_MCX) {
        const [fetched, ocData] = await Promise.all([
          fetchServer5mCandles(item.yahooSym),
          fetchServerOptionChain(item.code)
        ]);
        if (!fetched) continue;
        const analysis = aioEngine.analyzeMcxIntraday(item.code, fetched.candles, {
          contractName: item.contractName,
          expiry: fetched.expiry,
          ocData
        });
        const latestSig = analysis?.signals?.[analysis.signals.length - 1];
        if (latestSig) discoveredSignals.push(latestSig);
      }
    }

    if (nseOpen) {
      for (const item of MONITOR_INDICES) {
        const [fetched, ocData] = await Promise.all([
          fetchServer5mCandles(item.yahooSym),
          fetchServerOptionChain(item.ocSym)
        ]);
        if (!fetched) continue;
        const analysis = aioEngine.analyzeIndexIntradayCePe(item.code, fetched.candles, { ocData });
        const latestSig = analysis?.signals?.[analysis.signals.length - 1];
        if (latestSig) discoveredSignals.push(latestSig);
      }

      for (const item of MONITOR_NSE_STOCKS) {
        const fetched = await fetchServer5mCandles(item.yahooSym);
        if (!fetched) continue;
        const liveMeta = aioEngine.deriveNseStockMetricsFromCandles(item, fetched.candles, fetched.yahooMeta);
        const analysis = aioEngine.analyzeNseStockIntraday(liveMeta, fetched.candles, {});
        const latestSig = analysis?.signals?.[analysis.signals.length - 1];
        if (latestSig) discoveredSignals.push(latestSig);
      }
    }

    const baseUrl = String(process.env.APP_URL || '').trim();

    // First scan after server start establishes baseline silently so restarts never spam old signals
    if (!monitorBaselineSeeded) {
      for (const sig of discoveredSignals) {
        lastKnownSignalStatus.set(sig.id, sig.status);
        rememberDispatchedKey(`${sig.id}|NEW|ENTRY`);
        if (sig.status && sig.status !== 'RUNNING') {
          rememberDispatchedKey(`${sig.id}|STATUS|${sig.status}`);
        }
      }
      monitorBaselineSeeded = true;
      return;
    }

    for (const sig of discoveredSignals) {
      const prevStatus = lastKnownSignalStatus.get(sig.id);
      if (!prevStatus) {
        lastKnownSignalStatus.set(sig.id, sig.status);
        await dispatchDeduplicatedSignalPush(sig, 'NEW', baseUrl);
      } else if (prevStatus !== sig.status && sig.status !== 'RUNNING') {
        lastKnownSignalStatus.set(sig.id, sig.status);
        await dispatchDeduplicatedSignalPush(sig, 'STATUS', baseUrl);
      }
    }
  } catch (err) {
    console.warn('[PushService] Autonomous monitor error:', err?.message || err);
  } finally {
    monitorRunning = false;
  }
}

export function startBackgroundSignalMonitor() {
  if (monitorTimer) return;
  // Delay initial baseline seed by 12s so HTTP startup stays instantaneous
  setTimeout(() => {
    runAutonomousSignalScanCycle().catch(() => {});
  }, 12000);
  monitorTimer = setInterval(() => {
    runAutonomousSignalScanCycle().catch(() => {});
  }, MONITOR_INTERVAL_MS);
  if (typeof monitorTimer.unref === 'function') {
    monitorTimer.unref();
  }
}

// =============================================================================
// Express Route Registration
// =============================================================================

export function mountPushRoutes(app) {
  // 1) Public Push Config (VAPID public key + server readiness + active count)
  app.get('/api/push/config', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    await ensureFirebaseAdminInitialized();
    const cfg = getPublicPushConfig();
    const devices = await listActiveSignedInDevices();
    res.status(200).json({
      ...cfg,
      activeDevices: devices.length
    });
  });

  // 2) Register / Refresh Signed-In Device Token
  app.post('/api/push/register', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const authCheck = await verifyCallerIdentity(req);
    if (!authCheck.authenticated) {
      return res.status(401).json({ ok: false, error: authCheck.error || 'Unauthorized' });
    }

    const parsed = validatePushRegistrationPayload(req.body);
    if (!parsed.valid) {
      return res.status(400).json({ ok: false, error: parsed.error });
    }

    const mergedRecord = {
      ...parsed.record,
      email: authCheck.email || parsed.record.email,
      uid: authCheck.uid || parsed.record.uid
    };

    const saved = await registerSignedInDevice(mergedRecord);
    const devices = await listActiveSignedInDevices();
    const cfg = getPublicPushConfig();
    res.status(200).json({
      ok: true,
      tokenHash: saved.tokenHash,
      activeDevices: devices.length,
      serverConfigured: cfg.serverConfigured
    });
  });

  // 3) Unregister Device Token on Explicit Sign Out
  app.post('/api/push/unregister', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const token = String(req.body?.token || '').trim();
    if (!token || token.length < 32) {
      return res.status(400).json({ ok: false, error: 'Invalid token.' });
    }
    await unregisterSignedInDevice(token);
    const devices = await listActiveSignedInDevices();
    res.status(200).json({ ok: true, activeDevices: devices.length });
  });

  // 4) Send Real Test Push Notification (To ALL Signed-In Devices or Current Device)
  app.post('/api/push/test', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const authCheck = await verifyCallerIdentity(req);
    if (!authCheck.authenticated) {
      return res.status(401).json({ ok: false, error: authCheck.error || 'Unauthorized' });
    }

    const scope = req.body?.scope === 'self' ? 'self' : 'all';
    const selfToken = scope === 'self' ? String(req.body?.token || '').trim() : null;
    const baseUrl = String(process.env.APP_URL || '').trim();
    const nowTime = aioEngine.getIstParts(Date.now()).timeStr;

    const payload = buildSignalPushPayload(
      {
        id: `test-${Date.now()}`,
        module: 'TERMINAL',
        tabId: 'log',
        symbolCode: 'TEST',
        scriptName: 'Rahul Finance Live Alerts',
        actionLabel: 'TEST ALERT',
        entry: 100,
        tgt1: 120,
        tgt2: 145,
        sl1: 85,
        status: 'RUNNING'
      },
      'NEW',
      baseUrl
    );
    const nowDt = formatNotificationDateTimeIst(Date.now());
    payload.title = `${nowDt.dateTimeLabel} | ALL-IN-ONE TERMINAL\nRahul Finance — Background Push Active`;
    payload.body = `Delivered to all signed-in devices at ${nowTime}. Works even when app is closed.`;
    payload.webpush.notification.title = payload.title;
    payload.webpush.notification.body = payload.body;
    payload.android.notification.title = payload.title;
    payload.android.notification.body = payload.body;
    payload.apns.payload.aps.alert.title = payload.title;
    payload.apns.payload.aps.alert.body = payload.body;
    payload.data.title = payload.title;
    payload.data.body = payload.body;
    payload.data.type = 'RF_TEST_PUSH';

    const result = await sendPushToAllSignedInDevices(payload, { targetToken: selfToken });
    const statusCode = result.serverConfigured ? 200 : 503;
    res.status(statusCode).json(result);
  });

  // 5) Deduplicated Live Signal Relay from Open Terminals -> All Signed-In Devices
  app.post('/api/push/notify-signal', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const authCheck = await verifyCallerIdentity(req);
    if (!authCheck.authenticated) {
      return res.status(401).json({ ok: false, error: authCheck.error || 'Unauthorized' });
    }

    const signal = req.body?.signal;
    const eventType = String(req.body?.eventType || 'NEW').toUpperCase();
    if (!signal || typeof signal !== 'object' || !signal.id) {
      return res.status(400).json({ ok: false, error: 'Missing signal payload or signal.id.' });
    }

    const baseUrl = String(process.env.APP_URL || '').trim();
    const result = await dispatchDeduplicatedSignalPush(signal, eventType, baseUrl);
    res.status(200).json(result);
  });
}

/* LifeOS Zero-Touch Automatic Cross-Device Sync (AES-GCM-256 + Smart Merge)
 * - Default mode ('auto'): sign in with Google once per device; syncs & merges automatically
 *   in real time with no passphrase prompts using an account-bound AES-256 key.
 * - Optional advanced mode ('custom'): user may set a separate Zero-Knowledge passphrase
 *   (optionally remembered on trusted personal devices, wiped on sign-out/lock).
 */
import {
  GoogleAuthProvider,
  deleteDoc,
  doc,
  getAuth,
  getDoc,
  getFirestore,
  initializeApp,
  onAuthStateChanged,
  onSnapshot,
  serverTimestamp,
  setDoc,
  signInWithPopup,
  signOut,
  updateDoc
} from '../vendor/firebase-sdk.js';
import {
  CLOUD_MIN_PASS_LEN,
  decryptCloudVault,
  deriveAutoSyncSecret,
  encryptCloudVault,
  mergeWorkspaceStates,
  sanitizeWorkspaceState
} from './security.js';
import {
  getState,
  hasUserContent,
  replaceWorkspace,
  subscribe as subscribeStore
} from './storage.js';
import { clearAccessToken } from './google-calendar.js';

const DEVICE_ID_KEY = 'lifeos.sync.device.v1';
const SESSION_PASS_KEY = 'lifeos.sync.pass.v1';
const REMEMBERED_PASS_KEY = 'lifeos.sync.remembered.v1';
const SYNC_META_KEY = 'lifeos.sync.meta.v1';
const PUSH_DEBOUNCE_MS = 450;
const MAX_COLLISION_RETRIES = 2;
const IGNORED_SYNC_REASONS = new Set(['filter', 'select-page', 'sidebar']);

export const OperationType = Object.freeze({
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write'
});

let app = null;
let auth = null;
let db = null;
let initialized = false;
let initPromise = null;
let configAvailable = false;

let unsubAuth = null;
let unsubVault = null;
let unsubStore = null;
let lifecycleBound = false;

let currentUser = null;
let sessionPassphrase = '';
let syncMode = 'auto'; // 'auto' | 'custom'
let cloudVaultExists = false;
let cloudVaultDoc = null;
let lastCloudRevision = 0;
let lastAppliedRevision = 0;
let firstSnapHandled = false;
let hasReceivedInitialSnap = false;
let localDirty = false;

let syncStatus = 'idle'; // idle | unavailable | signed-out | locked | syncing | synced | error | offline
let lastError = '';
let lastSyncedAt = null;
let needsStandaloneBrowser = false;
let standaloneUrl = '';

let pushTimer = null;
let isPushing = false;
let pendingPush = false;
let lastRemoteToastAt = 0;

const syncListeners = new Set();
let onRemoteApplied = null;

function isEmbeddedIframe() {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function getStandaloneUrl() {
  const url = new URL(window.location.href);
  if (url.hostname === '127.0.0.1') {
    url.hostname = 'localhost';
  }
  return url.toString();
}

function getOrCreateDeviceId() {
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing && /^[A-Za-z0-9_-]{4,64}$/.test(existing)) {
      return existing;
    }
  } catch {}

  let raw = '';
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    raw = crypto.randomUUID().replaceAll('-', '').slice(0, 20);
  } else {
    const bytes = new Uint8Array(10);
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    }
    raw = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  const id = `dev_${raw}`;
  try {
    localStorage.setItem(DEVICE_ID_KEY, id);
  } catch {}
  return id;
}

const deviceId = getOrCreateDeviceId();

function readSyncMeta(ownerId) {
  try {
    const raw = localStorage.getItem(SYNC_META_KEY);
    if (!raw) return { ownerId: ownerId || '', lastSyncedRevision: 0, localDirty: false };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return { ownerId: ownerId || '', lastSyncedRevision: 0, localDirty: false };
    }
    if (ownerId && parsed.ownerId && parsed.ownerId !== ownerId) {
      return { ownerId, lastSyncedRevision: 0, localDirty: hasUserContent(getState()) };
    }
    return {
      ownerId: parsed.ownerId || ownerId || '',
      lastSyncedRevision: Number(parsed.lastSyncedRevision) || 0,
      localDirty: Boolean(parsed.localDirty)
    };
  } catch {
    return { ownerId: ownerId || '', lastSyncedRevision: 0, localDirty: false };
  }
}

function writeSyncMeta(patch = {}) {
  try {
    const ownerId = patch.ownerId !== undefined ? patch.ownerId : (currentUser?.uid || '');
    const rev = patch.lastSyncedRevision !== undefined ? patch.lastSyncedRevision : lastAppliedRevision;
    const dirty = patch.localDirty !== undefined ? Boolean(patch.localDirty) : localDirty;
    if (!ownerId) {
      localStorage.removeItem(SYNC_META_KEY);
      return;
    }
    localStorage.setItem(SYNC_META_KEY, JSON.stringify({
      ownerId,
      lastSyncedRevision: Number(rev) || 0,
      localDirty: dirty
    }));
  } catch {}
}

function clearSyncMeta() {
  localDirty = false;
  try {
    localStorage.removeItem(SYNC_META_KEY);
  } catch {}
}

function readSessionPassphrase() {
  try {
    return sessionStorage.getItem(SESSION_PASS_KEY) || '';
  } catch {
    return '';
  }
}

function writeSessionPassphrase(pass) {
  sessionPassphrase = pass || '';
  try {
    if (sessionPassphrase) sessionStorage.setItem(SESSION_PASS_KEY, sessionPassphrase);
    else sessionStorage.removeItem(SESSION_PASS_KEY);
  } catch {}
}

function readRememberedPassphrase(ownerId) {
  if (!ownerId) return '';
  try {
    const raw = localStorage.getItem(REMEMBERED_PASS_KEY);
    if (!raw) return '';
    const parsed = JSON.parse(raw);
    if (parsed && parsed.ownerId === ownerId && typeof parsed.pass === 'string' && parsed.pass.length >= CLOUD_MIN_PASS_LEN) {
      return parsed.pass;
    }
  } catch {}
  return '';
}

function writeRememberedPassphrase(ownerId, pass) {
  try {
    if (ownerId && pass) {
      localStorage.setItem(REMEMBERED_PASS_KEY, JSON.stringify({ ownerId, pass }));
    } else {
      localStorage.removeItem(REMEMBERED_PASS_KEY);
    }
  } catch {}
}

function clearRememberedPassphrase() {
  try {
    localStorage.removeItem(REMEMBERED_PASS_KEY);
  } catch {}
}

function clearAllPassphrases() {
  writeSessionPassphrase('');
  clearRememberedPassphrase();
}

function emitSync() {
  const snap = getSyncSnapshot();
  for (const fn of syncListeners) fn(snap);
}

export function subscribeSync(fn) {
  syncListeners.add(fn);
  fn(getSyncSnapshot());
  return () => syncListeners.delete(fn);
}

export function getSyncSnapshot() {
  return {
    configAvailable,
    status: syncStatus,
    syncMode,
    user: currentUser
      ? {
          uid: currentUser.uid,
          email: currentUser.email || '',
          displayName: currentUser.displayName || ''
        }
      : null,
    isUnlocked: Boolean(currentUser && sessionPassphrase && syncStatus !== 'locked'),
    cloudVaultExists,
    lastSyncedAt,
    lastError,
    needsStandaloneBrowser,
    standaloneUrl: standaloneUrl || getStandaloneUrl(),
    revision: lastCloudRevision,
    minPassLength: CLOUD_MIN_PASS_LEN
  };
}

export function handleFirestoreError(error, operationType, path) {
  const u = auth?.currentUser || null;
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: u?.uid,
      email: u?.email,
      emailVerified: u?.emailVerified,
      isAnonymous: u?.isAnonymous,
      tenantId: u?.tenantId,
      providerInfo:
        u?.providerData?.map((p) => ({
          providerId: p.providerId,
          email: p.email
        })) || []
    }
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

function summarizeState(st) {
  const pages = Array.isArray(st?.pages) ? st.pages : [];
  const cards = pages.reduce((acc, p) => acc + (Array.isArray(p.blocks) ? p.blocks.length : 0), 0);
  const events = Array.isArray(st?.calendarEvents) ? st.calendarEvents.length : 0;
  return { pageCount: 1, cardCount: cards, eventCount: events };
}

function canonicalJson(st) {
  return JSON.stringify(sanitizeWorkspaceState(st));
}

function clearPushTimer() {
  if (pushTimer) {
    clearTimeout(pushTimer);
    pushTimer = null;
  }
}

function detachVaultListener() {
  if (unsubVault) {
    try {
      unsubVault();
    } catch {}
    unsubVault = null;
  }
}

function formatFriendlyError(err) {
  const code = err?.code || '';
  const msg = err?.message || '';
  if (code === 'permission-denied' || msg.includes('Missing or insufficient permissions')) {
    return 'Không có quyền truy cập bản đồng bộ này. Hãy thử đăng xuất rồi đăng nhập lại.';
  }
  if (code === 'unavailable' || msg.toLowerCase().includes('offline')) {
    return 'Đang mất kết nối mạng. Dữ liệu vẫn an toàn trên máy và sẽ tự đồng bộ lại khi có mạng.';
  }
  if (code === 'resource-exhausted') {
    return 'Đã chạm hạn mức đồng bộ miễn phí trong ngày. Vui lòng thử lại sau.';
  }
  if (code === 'failed-precondition') {
    return 'Bản đồng bộ vừa thay đổi trên thiết bị khác. Đang tự động hợp nhất...';
  }
  return msg || 'Không thể đồng bộ lúc này.';
}

async function tryDecryptWithCandidates(data, uid) {
  const autoSecret = deriveAutoSyncSecret(uid);
  const candidates = [];
  const seen = new Set();
  const pushCandidate = (pass, mode) => {
    if (pass && !seen.has(pass)) {
      seen.add(pass);
      candidates.push({ pass, mode });
    }
  };

  pushCandidate(sessionPassphrase, sessionPassphrase === autoSecret ? 'auto' : 'custom');
  const sess = readSessionPassphrase();
  pushCandidate(sess, sess === autoSecret ? 'auto' : 'custom');
  const rem = readRememberedPassphrase(uid);
  pushCandidate(rem, rem === autoSecret ? 'auto' : 'custom');
  pushCandidate(autoSecret, 'auto');

  for (const c of candidates) {
    try {
      const decrypted = await decryptCloudVault(data, c.pass, uid);
      return { decrypted, pass: c.pass, mode: c.mode };
    } catch {}
  }
  return null;
}

async function applyCloudWithSmartMerge(decrypted, incomingRev, sourceDeviceId, notifyToast = false) {
  const localState = getState();
  const localJson = canonicalJson(localState);
  const cloudJson = canonicalJson(decrypted);
  const localHas = hasUserContent(localState);
  const cloudHas = hasUserContent(decrypted);

  lastAppliedRevision = incomingRev;

  if (localJson === cloudJson) {
    localDirty = false;
    writeSyncMeta({ lastSyncedRevision: incomingRev, localDirty: false });
    lastSyncedAt = Date.now();
    syncStatus = 'synced';
    lastError = '';
    emitSync();
    return;
  }

  // Remote is authoritative when local has no un-synced edits or is empty
  if (!localDirty || !localHas) {
    if (cloudHas || !localHas) {
      replaceWorkspace(decrypted, { recordUndo: false, source: 'cloud', reason: 'cloud-sync' });
      localDirty = false;
      writeSyncMeta({ lastSyncedRevision: incomingRev, localDirty: false });
      lastSyncedAt = Date.now();
      syncStatus = 'synced';
      lastError = '';
      emitSync();
      if (notifyToast && sourceDeviceId !== deviceId && typeof onRemoteApplied === 'function' && Date.now() - lastRemoteToastAt > 4000) {
        lastRemoteToastAt = Date.now();
        onRemoteApplied();
      }
      return;
    }
  }

  // Both devices changed: smart conflict-free merge and push unified result back!
  const merged = mergeWorkspaceStates(localState, decrypted);
  const mergedJson = canonicalJson(merged);
  if (mergedJson !== localJson) {
    replaceWorkspace(merged, { recordUndo: false, source: 'cloud', reason: 'cloud-sync' });
    if (notifyToast && sourceDeviceId !== deviceId && typeof onRemoteApplied === 'function' && Date.now() - lastRemoteToastAt > 4000) {
      lastRemoteToastAt = Date.now();
      onRemoteApplied();
    }
  }

  if (mergedJson === cloudJson) {
    localDirty = false;
    writeSyncMeta({ lastSyncedRevision: incomingRev, localDirty: false });
    lastSyncedAt = Date.now();
    syncStatus = 'synced';
    lastError = '';
    emitSync();
  } else {
    localDirty = true;
    writeSyncMeta({ lastSyncedRevision: incomingRev, localDirty: true });
    await pushCurrentState(false);
  }
}

async function handleIncomingSnapshot(user, snap) {
  hasReceivedInitialSnap = true;
  if (!snap.exists()) {
    cloudVaultExists = false;
    cloudVaultDoc = null;
    lastCloudRevision = 0;
    lastAppliedRevision = 0;
    firstSnapHandled = true;

    // Zero-touch automatic vault creation using account-bound AES-256 key
    const autoSecret = deriveAutoSyncSecret(user.uid);
    sessionPassphrase = autoSecret;
    writeSessionPassphrase(autoSecret);
    syncMode = 'auto';
    localDirty = true;
    writeSyncMeta({ ownerId: user.uid, lastSyncedRevision: 0, localDirty: true });
    await pushCurrentState(false);
    return;
  }

  const data = snap.data();
  cloudVaultExists = true;
  cloudVaultDoc = data;
  const incomingRev = Number(data?.revision) || 0;
  lastCloudRevision = Math.max(lastCloudRevision, incomingRev);

  if (!firstSnapHandled) {
    firstSnapHandled = true;
    const match = await tryDecryptWithCandidates(data, user.uid);
    if (!match) {
      // Cloud vault uses a custom Zero-Knowledge passphrase not yet remembered on this device
      clearAllPassphrases();
      syncMode = 'custom';
      syncStatus = 'locked';
      lastError = '';
      emitSync();
      return;
    }

    sessionPassphrase = match.pass;
    writeSessionPassphrase(match.pass);
    syncMode = match.mode;
    const meta = readSyncMeta(user.uid);
    localDirty = Boolean(meta.localDirty || (hasUserContent(getState()) && meta.lastSyncedRevision === 0));
    await applyCloudWithSmartMerge(match.decrypted, incomingRev, data.deviceId, false);
    return;
  }

  if (!sessionPassphrase) {
    syncStatus = 'locked';
    emitSync();
    return;
  }

  if (data.deviceId === deviceId && incomingRev <= lastAppliedRevision) {
    return;
  }

  if (incomingRev <= lastAppliedRevision) {
    return;
  }

  try {
    const decrypted = await decryptCloudVault(data, sessionPassphrase, user.uid);
    await applyCloudWithSmartMerge(decrypted, incomingRev, data.deviceId, true);
  } catch {
    const fallback = await tryDecryptWithCandidates(data, user.uid);
    if (fallback) {
      sessionPassphrase = fallback.pass;
      writeSessionPassphrase(fallback.pass);
      syncMode = fallback.mode;
      await applyCloudWithSmartMerge(fallback.decrypted, incomingRev, data.deviceId, true);
      return;
    }
    clearAllPassphrases();
    syncMode = 'custom';
    syncStatus = 'locked';
    lastError = 'Khóa đồng bộ trên thiết bị khác đã đổi. Hãy nhập khóa mới để tiếp tục tự động đồng bộ.';
    emitSync();
  }
}

function attachVaultListener(user) {
  detachVaultListener();
  firstSnapHandled = false;
  hasReceivedInitialSnap = false;
  const path = `vaults/${user.uid}`;
  const ref = doc(db, 'vaults', user.uid);

  unsubVault = onSnapshot(
    ref,
    (snap) => {
      handleIncomingSnapshot(user, snap).catch((err) => {
        syncStatus = navigator.onLine === false ? 'offline' : 'error';
        lastError = formatFriendlyError(err);
        emitSync();
      });
    },
    (err) => {
      if (err?.code === 'permission-denied' || String(err?.message || '').includes('Missing or insufficient permissions')) {
        try {
          handleFirestoreError(err, OperationType.GET, path);
        } catch {}
      }
      syncStatus = navigator.onLine === false ? 'offline' : 'error';
      lastError = formatFriendlyError(err);
      emitSync();
    }
  );
}

async function pushCurrentState(forceFetchLatest = false, retryCount = 0) {
  if (!currentUser || !sessionPassphrase || !db) return;
  if (isPushing && retryCount === 0) {
    pendingPush = true;
    return;
  }

  isPushing = true;
  if (retryCount === 0) pendingPush = false;
  syncStatus = 'syncing';
  lastError = '';
  emitSync();

  const uid = currentUser.uid;
  const path = `vaults/${uid}`;
  const ref = doc(db, 'vaults', uid);

  try {
    if (forceFetchLatest || !hasReceivedInitialSnap) {
      try {
        const snap = await getDoc(ref);
        hasReceivedInitialSnap = true;
        if (snap.exists()) {
          cloudVaultExists = true;
          cloudVaultDoc = snap.data();
          lastCloudRevision = Number(cloudVaultDoc?.revision) || 0;
        } else {
          cloudVaultExists = false;
          cloudVaultDoc = null;
          lastCloudRevision = 0;
        }
      } catch (err) {
        if (err?.code === 'permission-denied') {
          handleFirestoreError(err, OperationType.GET, path);
        }
        throw err;
      }
    }

    const encrypted = await encryptCloudVault(getState(), sessionPassphrase, uid);
    if (!cloudVaultExists) {
      try {
        await setDoc(ref, {
          ownerId: uid,
          ...encrypted,
          deviceId,
          revision: 1,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
      } catch (err) {
        if (err?.code === 'permission-denied' && retryCount < MAX_COLLISION_RETRIES) {
          // Another device created the vault simultaneously -> fetch, merge, and retry automatically
          isPushing = false;
          const latestSnap = await getDoc(ref);
          if (latestSnap.exists()) {
            const latestData = latestSnap.data();
            cloudVaultExists = true;
            cloudVaultDoc = latestData;
            lastCloudRevision = Number(latestData?.revision) || 0;
            const match = await tryDecryptWithCandidates(latestData, uid);
            if (match) {
              sessionPassphrase = match.pass;
              writeSessionPassphrase(match.pass);
              syncMode = match.mode;
              const merged = mergeWorkspaceStates(getState(), match.decrypted);
              if (canonicalJson(merged) !== canonicalJson(getState())) {
                replaceWorkspace(merged, { recordUndo: false, source: 'cloud', reason: 'cloud-sync' });
              }
              return await pushCurrentState(false, retryCount + 1);
            }
          }
        }
        if (err?.code === 'permission-denied') {
          handleFirestoreError(err, OperationType.CREATE, path);
        }
        throw err;
      }
      cloudVaultExists = true;
      lastCloudRevision = 1;
      lastAppliedRevision = 1;
    } else {
      const nextRevision = lastCloudRevision + 1;
      try {
        await updateDoc(ref, {
          ...encrypted,
          deviceId,
          revision: nextRevision,
          updatedAt: serverTimestamp()
        });
      } catch (err) {
        const isCollision = err?.code === 'permission-denied' || err?.code === 'failed-precondition';
        if (isCollision && retryCount < MAX_COLLISION_RETRIES) {
          isPushing = false;
          const latestSnap = await getDoc(ref);
          if (latestSnap.exists()) {
            const latestData = latestSnap.data();
            cloudVaultExists = true;
            cloudVaultDoc = latestData;
            const latestRev = Number(latestData?.revision) || 0;
            if (latestRev > lastCloudRevision) {
              lastCloudRevision = latestRev;
              const match = await tryDecryptWithCandidates(latestData, uid);
              if (match) {
                const merged = mergeWorkspaceStates(getState(), match.decrypted);
                if (canonicalJson(merged) !== canonicalJson(getState())) {
                  replaceWorkspace(merged, { recordUndo: false, source: 'cloud', reason: 'cloud-sync' });
                }
                return await pushCurrentState(false, retryCount + 1);
              }
            }
          }
        }
        if (err?.code === 'permission-denied') {
          handleFirestoreError(err, OperationType.UPDATE, path);
        }
        throw err;
      }
      lastCloudRevision = nextRevision;
      lastAppliedRevision = nextRevision;
    }

    cloudVaultDoc = {
      ...(cloudVaultDoc || {}),
      ownerId: uid,
      ...encrypted,
      deviceId,
      revision: lastCloudRevision
    };
    localDirty = false;
    writeSyncMeta({ ownerId: uid, lastSyncedRevision: lastAppliedRevision, localDirty: false });
    lastSyncedAt = Date.now();
    syncStatus = 'synced';
    lastError = '';
  } catch (err) {
    syncStatus = navigator.onLine === false ? 'offline' : 'error';
    lastError = formatFriendlyError(err);
  } finally {
    isPushing = false;
    emitSync();
    if (pendingPush && currentUser && sessionPassphrase) {
      pendingPush = false;
      schedulePush();
    }
  }
}

function schedulePush() {
  if (!currentUser || !sessionPassphrase || syncStatus === 'locked') return;
  clearPushTimer();
  pushTimer = setTimeout(() => {
    pushTimer = null;
    pushCurrentState(false);
  }, PUSH_DEBOUNCE_MS);
}

function flushPendingPush() {
  if (!currentUser || !sessionPassphrase || syncStatus === 'locked') return;
  if (pushTimer) {
    clearPushTimer();
    pushCurrentState(false);
  } else if (localDirty) {
    pushCurrentState(false);
  }
}

function bindLifecycleAutoSync() {
  if (lifecycleBound || typeof window === 'undefined') return;
  lifecycleBound = true;

  window.addEventListener('online', () => {
    if (currentUser && sessionPassphrase && syncStatus !== 'locked') {
      syncNow().catch(() => {});
    }
  });
  window.addEventListener('offline', () => {
    if (currentUser && sessionPassphrase) {
      syncStatus = 'offline';
      emitSync();
    }
  });
  window.addEventListener('pagehide', () => {
    flushPendingPush();
  });
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        flushPendingPush();
      } else if (document.visibilityState === 'visible' && currentUser && sessionPassphrase && syncStatus !== 'locked') {
        syncNow().catch(() => {});
      }
    });
  }
}

export async function initCloudSync(options = {}) {
  if (typeof options.onRemoteApplied === 'function') {
    onRemoteApplied = options.onRemoteApplied;
  }
  if (initialized) return getSyncSnapshot();
  if (initPromise) return initPromise;

  initPromise = (async () => {
    standaloneUrl = getStandaloneUrl();
    needsStandaloneBrowser = isEmbeddedIframe();

    let cfg = null;
    try {
      const resp = await fetch('./firebase-applet-config.json', { cache: 'no-store' });
      if (resp.ok) cfg = await resp.json();
    } catch {
      cfg = null;
    }

    if (!cfg || !cfg.apiKey || !cfg.projectId || !cfg.firestoreDatabaseId) {
      configAvailable = false;
      syncStatus = 'unavailable';
      initialized = true;
      emitSync();
      return getSyncSnapshot();
    }

    try {
      app = initializeApp(cfg);
      auth = getAuth(app);
      db = getFirestore(app, cfg.firestoreDatabaseId);
      configAvailable = true;
    } catch (err) {
      configAvailable = false;
      syncStatus = 'error';
      lastError = formatFriendlyError(err);
      initialized = true;
      emitSync();
      return getSyncSnapshot();
    }

    if (!unsubStore) {
      unsubStore = subscribeStore((_st, meta = {}) => {
        if (meta.source === 'cloud') return;
        if (IGNORED_SYNC_REASONS.has(meta.reason)) return;
        if (currentUser) {
          localDirty = true;
          writeSyncMeta({ ownerId: currentUser.uid, localDirty: true });
        }
        schedulePush();
      });
    }

    bindLifecycleAutoSync();

    if (unsubAuth) unsubAuth();
    unsubAuth = onAuthStateChanged(auth, (user) => {
      detachVaultListener();
      clearPushTimer();
      currentUser = user || null;
      cloudVaultExists = false;
      cloudVaultDoc = null;
      lastCloudRevision = 0;
      lastAppliedRevision = 0;
      firstSnapHandled = false;
      hasReceivedInitialSnap = false;
      lastError = '';

      if (!currentUser) {
        clearAllPassphrases();
        clearSyncMeta();
        clearAccessToken();
        syncMode = 'auto';
        syncStatus = 'signed-out';
        emitSync();
        return;
      }

      const meta = readSyncMeta(currentUser.uid);
      lastAppliedRevision = meta.lastSyncedRevision;
      localDirty = meta.localDirty;
      needsStandaloneBrowser = false;
      syncStatus = 'syncing';
      emitSync();
      attachVaultListener(currentUser);
    });

    initialized = true;
    return getSyncSnapshot();
  })();

  return initPromise;
}

export async function signInWithGoogle() {
  if (!configAvailable || !auth) {
    throw new Error('Tính năng đồng bộ chưa được cấu hình trên phiên bản này.');
  }

  const currentUrl = new URL(window.location.href);
  if (currentUrl.hostname === '127.0.0.1') {
    currentUrl.hostname = 'localhost';
    window.location.replace(currentUrl.toString());
    return { ok: false, redirecting: true };
  }

  standaloneUrl = getStandaloneUrl();
  if (isEmbeddedIframe()) {
    needsStandaloneBrowser = true;
    lastError = 'Cửa sổ xem trước nhúng không hỗ trợ đăng nhập Google. Hãy mở trang trên trình duyệt riêng.';
    emitSync();
    return {
      ok: false,
      needsStandaloneBrowser: true,
      standaloneUrl,
      message: lastError
    };
  }

  try {
    lastError = '';
    const provider = new GoogleAuthProvider();
    await signInWithPopup(auth, provider);
    needsStandaloneBrowser = false;
    emitSync();
    return { ok: true };
  } catch (err) {
    const code = err?.code || '';
    const popupFallbackCodes = new Set([
      'auth/popup-blocked',
      'auth/popup-closed-by-user',
      'auth/cancelled-popup-request',
      'auth/unauthorized-domain'
    ]);
    if (popupFallbackCodes.has(code)) {
      needsStandaloneBrowser = true;
      lastError =
        code === 'auth/unauthorized-domain'
          ? 'Tên miền hiện tại chưa được cấp phép đăng nhập. Hãy mở trang bằng liên kết chính thức hoặc chờ khoảng 1 phút rồi tải lại.'
          : 'Cửa sổ đăng nhập Google bị chặn hoặc đã đóng. Hãy bấm "Mở trên trình duyệt để đăng nhập" nếu đang dùng khung xem trước.';
      emitSync();
      return {
        ok: false,
        needsStandaloneBrowser: true,
        standaloneUrl,
        message: lastError
      };
    }
    lastError = formatFriendlyError(err);
    emitSync();
    return { ok: false, message: lastError };
  }
}

export async function unlockAndEnableSync(passphrase, conflictStrategy = 'merge', rememberOnDevice = true) {
  if (!currentUser || !db) {
    throw new Error('Vui lòng đăng nhập bằng Google trước.');
  }
  if (typeof passphrase !== 'string' || passphrase.length < CLOUD_MIN_PASS_LEN) {
    throw new Error(`Khóa đồng bộ cần tối thiểu ${CLOUD_MIN_PASS_LEN} ký tự.`);
  }

  const uid = currentUser.uid;
  const path = `vaults/${uid}`;
  const ref = doc(db, 'vaults', uid);

  try {
    const snap = await getDoc(ref);
    hasReceivedInitialSnap = true;
    if (snap.exists()) {
      cloudVaultExists = true;
      cloudVaultDoc = snap.data();
      lastCloudRevision = Number(cloudVaultDoc?.revision) || 0;
    } else {
      cloudVaultExists = false;
      cloudVaultDoc = null;
      lastCloudRevision = 0;
    }
  } catch (err) {
    if (err?.code === 'permission-denied') {
      handleFirestoreError(err, OperationType.GET, path);
    }
    throw new Error(formatFriendlyError(err));
  }

  const autoSecret = deriveAutoSyncSecret(uid);
  const mode = passphrase === autoSecret ? 'auto' : 'custom';

  if (!cloudVaultExists) {
    writeSessionPassphrase(passphrase);
    if (rememberOnDevice && mode === 'custom') writeRememberedPassphrase(uid, passphrase);
    else clearRememberedPassphrase();
    syncMode = mode;
    firstSnapHandled = true;
    localDirty = true;
    await pushCurrentState(false);
    if (syncStatus === 'error' || syncStatus === 'offline') {
      throw new Error(lastError || 'Không thể tạo bản đồng bộ.');
    }
    return { status: 'created' };
  }

  const cloudState = await decryptCloudVault(cloudVaultDoc, passphrase, uid);
  const localState = getState();
  const localHas = hasUserContent(localState);
  const cloudHas = hasUserContent(cloudState);
  const same = canonicalJson(localState) === canonicalJson(cloudState);

  if (conflictStrategy === 'auto' && localHas && cloudHas && !same) {
    return {
      status: 'conflict',
      localSummary: summarizeState(localState),
      cloudSummary: summarizeState(cloudState)
    };
  }

  writeSessionPassphrase(passphrase);
  if (rememberOnDevice && mode === 'custom') writeRememberedPassphrase(uid, passphrase);
  else clearRememberedPassphrase();
  syncMode = mode;
  firstSnapHandled = true;

  if (conflictStrategy === 'push' || (conflictStrategy === 'auto' && localHas && !cloudHas)) {
    localDirty = true;
    await pushCurrentState(false);
    if (syncStatus === 'error' || syncStatus === 'offline') {
      throw new Error(lastError || 'Không thể cập nhật lên đám mây.');
    }
    return { status: 'pushed' };
  }

  if (conflictStrategy === 'merge' && localHas && cloudHas && !same) {
    const merged = mergeWorkspaceStates(localState, cloudState);
    if (canonicalJson(merged) !== canonicalJson(localState)) {
      replaceWorkspace(merged, { recordUndo: false, source: 'cloud', reason: 'cloud-sync' });
    }
    if (canonicalJson(merged) !== canonicalJson(cloudState)) {
      localDirty = true;
      await pushCurrentState(false);
      return { status: 'merged' };
    }
  } else if (!same) {
    replaceWorkspace(cloudState, { recordUndo: false, source: 'cloud', reason: 'cloud-sync' });
  }

  lastAppliedRevision = lastCloudRevision;
  localDirty = false;
  writeSyncMeta({ ownerId: uid, lastSyncedRevision: lastAppliedRevision, localDirty: false });
  lastSyncedAt = Date.now();
  syncStatus = 'synced';
  lastError = '';
  emitSync();
  return { status: 'pulled' };
}

export async function syncNow() {
  if (!currentUser || !sessionPassphrase || !db) return;
  const uid = currentUser.uid;
  const path = `vaults/${uid}`;
  const ref = doc(db, 'vaults', uid);

  syncStatus = 'syncing';
  lastError = '';
  emitSync();

  try {
    const snap = await getDoc(ref);
    hasReceivedInitialSnap = true;
    if (snap.exists()) {
      const data = snap.data();
      cloudVaultExists = true;
      cloudVaultDoc = data;
      const rev = Number(data?.revision) || 0;
      lastCloudRevision = Math.max(lastCloudRevision, rev);
      if (rev > lastAppliedRevision) {
        const match = await tryDecryptWithCandidates(data, uid);
        if (match) {
          sessionPassphrase = match.pass;
          writeSessionPassphrase(match.pass);
          syncMode = match.mode;
          await applyCloudWithSmartMerge(match.decrypted, rev, data.deviceId, true);
          return { action: 'pulled' };
        }
      }
    } else {
      cloudVaultExists = false;
      cloudVaultDoc = null;
      lastCloudRevision = 0;
      localDirty = true;
    }
  } catch (err) {
    if (err?.code === 'permission-denied') {
      try {
        handleFirestoreError(err, OperationType.GET, path);
      } catch {}
    }
    syncStatus = navigator.onLine === false ? 'offline' : 'error';
    lastError = formatFriendlyError(err);
    emitSync();
    throw new Error(lastError);
  }

  if (localDirty || !cloudVaultExists) {
    await pushCurrentState(false);
    return { action: 'pushed' };
  }

  lastSyncedAt = Date.now();
  syncStatus = 'synced';
  emitSync();
  return { action: 'noop' };
}

export async function changeSyncPassphrase(oldPassphrase, newPassphrase, rememberOnDevice = true) {
  if (!currentUser || !db) {
    throw new Error('Vui lòng đăng nhập trước.');
  }
  if (typeof newPassphrase !== 'string' || newPassphrase.length < CLOUD_MIN_PASS_LEN) {
    throw new Error(`Khóa đồng bộ mới cần tối thiểu ${CLOUD_MIN_PASS_LEN} ký tự.`);
  }
  const verifyPass = syncMode === 'auto' ? (sessionPassphrase || deriveAutoSyncSecret(currentUser.uid)) : oldPassphrase;
  if (cloudVaultExists && cloudVaultDoc) {
    await decryptCloudVault(cloudVaultDoc, verifyPass, currentUser.uid);
  }
  const prevPass = sessionPassphrase;
  const prevMode = syncMode;
  const nextMode = newPassphrase === deriveAutoSyncSecret(currentUser.uid) ? 'auto' : 'custom';
  writeSessionPassphrase(newPassphrase);
  syncMode = nextMode;
  await pushCurrentState(true);
  if (syncStatus === 'error' || syncStatus === 'offline') {
    writeSessionPassphrase(prevPass);
    syncMode = prevMode;
    throw new Error(lastError || 'Không thể đổi khóa đồng bộ.');
  }
  if (rememberOnDevice && nextMode === 'custom') {
    writeRememberedPassphrase(currentUser.uid, newPassphrase);
  } else {
    clearRememberedPassphrase();
  }
  emitSync();
  return true;
}

export async function switchToAutoSync(currentCustomPassphrase = '') {
  if (!currentUser || !db) {
    throw new Error('Vui lòng đăng nhập trước.');
  }
  const verifyPass = sessionPassphrase || currentCustomPassphrase;
  if (!verifyPass) {
    throw new Error('Vui lòng nhập khóa hiện tại trước.');
  }
  const autoSecret = deriveAutoSyncSecret(currentUser.uid);
  return changeSyncPassphrase(verifyPass, autoSecret, false);
}

export function lockCloudSession() {
  clearPushTimer();
  clearAllPassphrases();
  if (currentUser) {
    syncStatus = 'locked';
    lastError = '';
  }
  emitSync();
}

export async function signOutCloud() {
  clearPushTimer();
  detachVaultListener();
  clearAllPassphrases();
  clearSyncMeta();
  clearAccessToken();
  if (auth) {
    try {
      await signOut(auth);
    } catch {}
  }
  currentUser = null;
  syncMode = 'auto';
  cloudVaultExists = false;
  cloudVaultDoc = null;
  lastCloudRevision = 0;
  lastAppliedRevision = 0;
  lastSyncedAt = null;
  lastError = '';
  syncStatus = configAvailable ? 'signed-out' : 'unavailable';
  emitSync();
}

export async function deleteCloudVault() {
  if (!currentUser || !db) {
    throw new Error('Vui lòng đăng nhập trước.');
  }
  clearPushTimer();
  const uid = currentUser.uid;
  const path = `vaults/${uid}`;
  const ref = doc(db, 'vaults', uid);
  try {
    await deleteDoc(ref);
  } catch (err) {
    if (err?.code === 'permission-denied') {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
    throw new Error(formatFriendlyError(err));
  }
  cloudVaultExists = false;
  cloudVaultDoc = null;
  lastCloudRevision = 0;
  lastAppliedRevision = 0;
  lastSyncedAt = null;
  clearAllPassphrases();
  clearSyncMeta();
  syncMode = 'auto';
  syncStatus = 'locked';
  lastError = '';
  emitSync();
}

/* LifeOS Zero-Knowledge E2EE Cross-Device Sync */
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
  encryptCloudVault,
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
const PUSH_DEBOUNCE_MS = 750;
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

let currentUser = null;
let sessionPassphrase = '';
let cloudVaultExists = false;
let cloudVaultDoc = null;
let lastCloudRevision = 0;
let lastAppliedRevision = 0;
let firstSnapHandled = false;
let hasReceivedInitialSnap = false;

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

function clearSessionPassphrase() {
  writeSessionPassphrase('');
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
    return 'Đang mất kết nối mạng. Dữ liệu vẫn an toàn trên máy và sẽ đồng bộ lại khi có mạng.';
  }
  if (code === 'resource-exhausted') {
    return 'Đã chạm hạn mức đồng bộ miễn phí trong ngày. Vui lòng thử lại sau.';
  }
  if (code === 'failed-precondition') {
    return 'Bản đồng bộ vừa thay đổi trên thiết bị khác. Hãy bấm "Đồng bộ ngay".';
  }
  return msg || 'Không thể đồng bộ lúc này.';
}

async function handleIncomingSnapshot(user, snap) {
  hasReceivedInitialSnap = true;
  if (!snap.exists()) {
    cloudVaultExists = false;
    cloudVaultDoc = null;
    lastCloudRevision = 0;
    lastAppliedRevision = 0;
    firstSnapHandled = true;

    if (sessionPassphrase) {
      // Unlocked session exists but remote vault was deleted or not yet created
      syncStatus = 'locked';
      clearSessionPassphrase();
      lastError = 'Chưa tìm thấy bản sao trên đám mây. Hãy tạo khóa đồng bộ để bắt đầu.';
    } else {
      syncStatus = 'locked';
      lastError = '';
    }
    emitSync();
    return;
  }

  const data = snap.data();
  cloudVaultExists = true;
  cloudVaultDoc = data;
  const incomingRev = Number(data?.revision) || 0;
  lastCloudRevision = Math.max(lastCloudRevision, incomingRev);

  const savedPass = sessionPassphrase || readSessionPassphrase();
  if (!savedPass) {
    syncStatus = 'locked';
    firstSnapHandled = true;
    emitSync();
    return;
  }

  // First snapshot after reload when passphrase is held in sessionStorage
  if (!firstSnapHandled) {
    firstSnapHandled = true;
    try {
      const decrypted = await decryptCloudVault(data, savedPass, user.uid);
      const localJson = canonicalJson(getState());
      const cloudJson = canonicalJson(decrypted);
      if (localJson !== cloudJson && hasUserContent(getState()) && hasUserContent(decrypted)) {
        // Keep locked so user can resolve conflict safely without silently overwriting edits
        clearSessionPassphrase();
        syncStatus = 'locked';
        lastError = 'Có khác biệt giữa bản trên máy này và đám mây. Vui lòng mở khóa để chọn bản giữ lại.';
        emitSync();
        return;
      }
      sessionPassphrase = savedPass;
      if (!hasUserContent(getState()) && hasUserContent(decrypted)) {
        replaceWorkspace(decrypted, { recordUndo: false, source: 'cloud', reason: 'cloud-sync' });
      }
      lastAppliedRevision = incomingRev;
      lastSyncedAt = Date.now();
      syncStatus = 'synced';
      lastError = '';
      emitSync();
      return;
    } catch {
      clearSessionPassphrase();
      syncStatus = 'locked';
      lastError = 'Khóa đồng bộ đã thay đổi trên thiết bị khác. Vui lòng nhập khóa mới.';
      emitSync();
      return;
    }
  }

  // Subsequent realtime updates from another device
  if (!sessionPassphrase) {
    syncStatus = 'locked';
    emitSync();
    return;
  }

  if (data.deviceId === deviceId || incomingRev <= lastAppliedRevision) {
    return;
  }

  try {
    const decrypted = await decryptCloudVault(data, sessionPassphrase, user.uid);
    lastAppliedRevision = incomingRev;
    if (canonicalJson(decrypted) !== canonicalJson(getState())) {
      replaceWorkspace(decrypted, { recordUndo: false, source: 'cloud', reason: 'cloud-sync' });
      if (typeof onRemoteApplied === 'function' && Date.now() - lastRemoteToastAt > 4000) {
        lastRemoteToastAt = Date.now();
        onRemoteApplied();
      }
    }
    lastSyncedAt = Date.now();
    syncStatus = 'synced';
    lastError = '';
    emitSync();
  } catch {
    clearSessionPassphrase();
    syncStatus = 'locked';
    lastError = 'Khóa đồng bộ trên thiết bị khác đã đổi. Hãy nhập khóa mới để tiếp tục đồng bộ.';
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
        syncStatus = 'error';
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

async function pushCurrentState(forceFetchLatest = false) {
  if (!currentUser || !sessionPassphrase || !db) return;
  if (isPushing) {
    pendingPush = true;
    return;
  }

  isPushing = true;
  pendingPush = false;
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
        schedulePush();
      });
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        if (currentUser && sessionPassphrase && syncStatus === 'offline') {
          pushCurrentState(true);
        }
      });
      window.addEventListener('offline', () => {
        if (currentUser && sessionPassphrase) {
          syncStatus = 'offline';
          emitSync();
        }
      });
    }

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
        clearSessionPassphrase();
        clearAccessToken();
        syncStatus = 'signed-out';
        emitSync();
        return;
      }

      needsStandaloneBrowser = false;
      syncStatus = 'locked';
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

  // Firebase Auth pre-authorizes localhost, not 127.0.0.1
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

export async function unlockAndEnableSync(passphrase, conflictStrategy = 'auto') {
  if (!currentUser || !db) {
    throw new Error('Vui lòng đăng nhập bằng Google trước.');
  }
  if (typeof passphrase !== 'string' || passphrase.length < CLOUD_MIN_PASS_LEN) {
    throw new Error(`Khóa đồng bộ cần tối thiểu ${CLOUD_MIN_PASS_LEN} ký tự.`);
  }

  const uid = currentUser.uid;
  const path = `vaults/${uid}`;
  const ref = doc(db, 'vaults', uid);

  // Always check authoritative state on unlock before deciding create vs pull vs push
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

  if (!cloudVaultExists) {
    writeSessionPassphrase(passphrase);
    firstSnapHandled = true;
    await pushCurrentState(false);
    if (syncStatus === 'error' || syncStatus === 'offline') {
      throw new Error(lastError || 'Không thể tạo bản đồng bộ.');
    }
    return { status: 'created' };
  }

  // Decrypt first — wrong passphrase throws BEFORE touching cloud or local state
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
  firstSnapHandled = true;

  if (conflictStrategy === 'push' || (conflictStrategy === 'auto' && localHas && !cloudHas)) {
    await pushCurrentState(false);
    if (syncStatus === 'error' || syncStatus === 'offline') {
      throw new Error(lastError || 'Không thể cập nhật lên đám mây.');
    }
    return { status: 'pushed' };
  }

  if (!same) {
    replaceWorkspace(cloudState, { recordUndo: false, source: 'cloud', reason: 'cloud-sync' });
  }
  lastAppliedRevision = lastCloudRevision;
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
      if (data.deviceId !== deviceId && rev > lastAppliedRevision) {
        const decrypted = await decryptCloudVault(data, sessionPassphrase, uid);
        lastAppliedRevision = rev;
        if (canonicalJson(decrypted) !== canonicalJson(getState())) {
          replaceWorkspace(decrypted, { recordUndo: false, source: 'cloud', reason: 'cloud-sync' });
          lastSyncedAt = Date.now();
          syncStatus = 'synced';
          emitSync();
          return { action: 'pulled' };
        }
      }
    } else {
      cloudVaultExists = false;
      cloudVaultDoc = null;
      lastCloudRevision = 0;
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

  await pushCurrentState(false);
  return { action: 'pushed' };
}

export async function changeSyncPassphrase(oldPassphrase, newPassphrase) {
  if (!currentUser || !db) {
    throw new Error('Vui lòng đăng nhập trước.');
  }
  if (typeof newPassphrase !== 'string' || newPassphrase.length < CLOUD_MIN_PASS_LEN) {
    throw new Error(`Khóa đồng bộ mới cần tối thiểu ${CLOUD_MIN_PASS_LEN} ký tự.`);
  }
  if (cloudVaultExists && cloudVaultDoc) {
    await decryptCloudVault(cloudVaultDoc, oldPassphrase, currentUser.uid);
  }
  const previous = sessionPassphrase;
  writeSessionPassphrase(newPassphrase);
  await pushCurrentState(true);
  if (syncStatus === 'error' || syncStatus === 'offline') {
    writeSessionPassphrase(previous);
    throw new Error(lastError || 'Không thể đổi khóa đồng bộ.');
  }
  return true;
}

export function lockCloudSession() {
  clearPushTimer();
  clearSessionPassphrase();
  if (currentUser) {
    syncStatus = 'locked';
    lastError = '';
  }
  emitSync();
}

export async function signOutCloud() {
  clearPushTimer();
  detachVaultListener();
  clearSessionPassphrase();
  clearAccessToken();
  if (auth) {
    try {
      await signOut(auth);
    } catch {}
  }
  currentUser = null;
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
  clearSessionPassphrase();
  syncStatus = 'locked';
  lastError = '';
  emitSync();
}

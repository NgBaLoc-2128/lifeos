/* LifeOS Google Calendar API v3 Integration (Client-Side GSI OAuth 2.0)
 * - Strictly least-privilege scope: calendar.events
 * - Access tokens live strictly in memory (NEVER localStorage, sessionStorage, or IndexedDB).
 * - Public OAuth Web Client ID only (never client secret).
 */
import { clampInt, el, svgEl } from './security.js';

export const SCOPES = ['https://www.googleapis.com/auth/calendar.events'];
export const GCP_PROJECT_ID = 'fluid-transducer-p4flp';
export const CONSOLE_CLIENTS_URL = `https://console.cloud.google.com/auth/clients?project=${GCP_PROJECT_ID}&utm_source=antigravity`;
export const CONSOLE_AUDIENCE_URL = `https://console.cloud.google.com/auth/audience?project=${GCP_PROJECT_ID}&utm_source=antigravity`;

const CUSTOM_CLIENT_ID_KEY = 'lifeos.gcal.clientId.v1';
const CLIENT_ID_PATTERN = /^[0-9]+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/;
const DEFAULT_EXPIRY_S = 3599;
const EXPIRY_BUFFER_S = 300;
const AUTH_TIMEOUT_MS = 60_000;
const GCAL_API_BASE = 'https://www.googleapis.com/calendar/v3';

let tokenClient = null;
let tokenClientForId = '';
let inFlightRequest = null;
let authInitialized = false;
// Strictly in-memory token cache — NEVER persisted to localStorage, sessionStorage, or IndexedDB.
let cachedAccessToken = null;
let tokenExpiryTime = null;
let pendingResolve = null;
let pendingReject = null;

let configLoaded = false;
let serverClientId = '';
let lastAuthError = '';
let lastAuthNeedsReauth = false;
const gcalListeners = new Set();

function emitGcal() {
  const snap = getGcalStatusSnapshot();
  for (const fn of gcalListeners) fn(snap);
}

export function subscribeGcal(fn) {
  gcalListeners.add(fn);
  fn(getGcalStatusSnapshot());
  return () => gcalListeners.delete(fn);
}

function isValidClientId(raw) {
  return typeof raw === 'string' && CLIENT_ID_PATTERN.test(raw.trim());
}

function readCustomClientId() {
  try {
    const val = localStorage.getItem(CUSTOM_CLIENT_ID_KEY) || '';
    return isValidClientId(val) ? val.trim() : '';
  } catch {
    return '';
  }
}

export function getConfiguredClientId() {
  const custom = readCustomClientId();
  if (custom) return custom;
  return isValidClientId(serverClientId) ? serverClientId.trim() : '';
}

export function saveCustomClientId(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    clearCustomClientId();
    return '';
  }
  if (!isValidClientId(trimmed)) {
    throw new Error('OAuth Client ID không đúng định dạng (cần kết thúc bằng .apps.googleusercontent.com).');
  }
  try {
    localStorage.setItem(CUSTOM_CLIENT_ID_KEY, trimmed);
  } catch {}
  if (tokenClientForId && tokenClientForId !== trimmed) {
    authInitialized = false;
    tokenClient = null;
    clearAccessToken();
  }
  lastAuthError = '';
  emitGcal();
  return trimmed;
}

export function clearCustomClientId() {
  try {
    localStorage.removeItem(CUSTOM_CLIENT_ID_KEY);
  } catch {}
  authInitialized = false;
  tokenClient = null;
  tokenClientForId = '';
  clearAccessToken();
  emitGcal();
}

export function isGsiScriptLoaded() {
  return typeof window !== 'undefined' && Boolean(window.google?.accounts?.oauth2);
}

export function getGcalStatusSnapshot() {
  const clientId = getConfiguredClientId();
  return {
    configLoaded,
    hasClientId: Boolean(clientId),
    clientId,
    usingCustomClientId: Boolean(readCustomClientId()),
    gsiLoaded: isGsiScriptLoaded(),
    connected: hasValidAccessToken(),
    lastError: lastAuthError,
    needsReauth: lastAuthNeedsReauth,
    projectId: GCP_PROJECT_ID,
    clientsUrl: CONSOLE_CLIENTS_URL,
    audienceUrl: CONSOLE_AUDIENCE_URL
  };
}

export async function loadGoogleCalendarConfig() {
  try {
    const resp = await fetch('./google-calendar-config.json', { cache: 'no-store' });
    if (resp.ok) {
      const data = await resp.json();
      if (data && isValidClientId(data.clientId)) {
        serverClientId = data.clientId.trim();
      }
    }
  } catch {}
  configLoaded = true;
  const tryInit = () => {
    const cid = getConfiguredClientId();
    if (cid && isGsiScriptLoaded()) {
      initGoogleAuth(cid);
    }
  };
  if (getConfiguredClientId()) {
    if (isGsiScriptLoaded()) {
      tryInit();
    } else if (typeof window !== 'undefined') {
      window.addEventListener('load', tryInit, { once: true });
      window.setTimeout(tryInit, 1500);
    }
  }
  emitGcal();
  return getGcalStatusSnapshot();
}

export function setAccessToken(token, expiresInSeconds = DEFAULT_EXPIRY_S) {
  cachedAccessToken = token || null;
  tokenExpiryTime = token
    ? Date.now() + Math.max(60, Number(expiresInSeconds) - EXPIRY_BUFFER_S) * 1000
    : null;
  if (token) {
    lastAuthError = '';
    lastAuthNeedsReauth = false;
  }
  emitGcal();
}

export function hasValidAccessToken() {
  return Boolean(cachedAccessToken && tokenExpiryTime && Date.now() < tokenExpiryTime);
}

export function clearAccessToken() {
  cachedAccessToken = null;
  tokenExpiryTime = null;
  const reject = pendingReject;
  pendingResolve = null;
  pendingReject = null;
  inFlightRequest = null;
  if (reject) reject(new Error('Authentication cleared'));
  emitGcal();
}

export function revokeAccessToken() {
  const token = cachedAccessToken;
  clearAccessToken();
  lastAuthError = '';
  lastAuthNeedsReauth = false;
  if (token && isGsiScriptLoaded()) {
    try {
      window.google.accounts.oauth2.revoke(token, () => {});
    } catch {}
  }
  emitGcal();
}

export function initGoogleAuth(clientId = getConfiguredClientId()) {
  if (!isGsiScriptLoaded()) return false;
  if (!isValidClientId(clientId)) return false;
  const cleanId = clientId.trim();
  if (authInitialized && tokenClientForId === cleanId && tokenClient) return true;

  tokenClient = window.google.accounts.oauth2.initTokenClient({
    client_id: cleanId,
    scope: SCOPES.join(' '),
    callback: (res) => {
      const resolve = pendingResolve;
      const reject = pendingReject;
      pendingResolve = null;
      pendingReject = null;
      if (res.error) {
        lastAuthError = res.error_description || res.error;
        emitGcal();
        reject?.(new Error(lastAuthError));
        return;
      }
      if (!res.access_token) {
        lastAuthError = 'Google không trả về mã truy cập.';
        emitGcal();
        reject?.(new Error(lastAuthError));
        return;
      }
      if (!resolve) return;
      setAccessToken(res.access_token, res.expires_in || DEFAULT_EXPIRY_S);
      resolve(res.access_token);
    },
    error_callback: (err) => {
      const reject = pendingReject;
      pendingResolve = null;
      pendingReject = null;
      const rawType = err?.message || err?.type || 'popup_closed_or_blocked';
      lastAuthError =
        rawType === 'popup_closed'
          ? 'Đã đóng cửa sổ cấp quyền Google Calendar.'
          : rawType === 'popup_failed_to_open'
            ? 'Trình duyệt đã chặn cửa sổ bật lên. Hãy cho phép popup rồi thử lại.'
            : String(rawType);
      emitGcal();
      reject?.(new Error(lastAuthError));
    }
  });
  tokenClientForId = cleanId;
  authInitialized = true;
  emitGcal();
  return true;
}

export async function getAccessToken(options = { interactive: true }) {
  if (hasValidAccessToken() && cachedAccessToken) return cachedAccessToken;
  if (!options.interactive) throw new Error('Not authenticated');

  const clientId = getConfiguredClientId();
  if (!clientId) {
    throw new Error('Chưa có Google OAuth Client ID. Hãy mở "Thông báo & Google Calendar" để dán Client ID công khai.');
  }
  if (!isGsiScriptLoaded()) {
    throw new Error('Chưa tải xong thư viện đăng nhập Google. Vui lòng kiểm tra mạng và tải lại trang.');
  }
  if (!authInitialized || tokenClientForId !== clientId) {
    initGoogleAuth(clientId);
  }
  if (!tokenClient) {
    throw new Error('Không thể khởi tạo kết nối Google Calendar.');
  }
  if (inFlightRequest) return inFlightRequest;

  const client = tokenClient;
  inFlightRequest = new Promise((resolve, reject) => {
    const tid = window.setTimeout(() => {
      if (!pendingReject) return;
      pendingResolve = null;
      pendingReject = null;
      inFlightRequest = null;
      reject(new Error('Quá thời gian chờ xác thực Google Calendar.'));
    }, AUTH_TIMEOUT_MS);

    pendingResolve = (t) => {
      window.clearTimeout(tid);
      inFlightRequest = null;
      resolve(t);
    };
    pendingReject = (e) => {
      window.clearTimeout(tid);
      inFlightRequest = null;
      reject(e);
    };

    try {
      client.requestAccessToken(options.prompt !== undefined ? { prompt: options.prompt } : {});
    } catch (err) {
      window.clearTimeout(tid);
      pendingResolve = null;
      pendingReject = null;
      inFlightRequest = null;
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });

  return inFlightRequest;
}

export async function fetchWorkspaceApi(url, init = {}, options = { interactive: true }) {
  const token = await getAccessToken({ interactive: options.interactive });
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, { ...init, headers });
  if (res.status === 401) {
    lastAuthNeedsReauth = true;
    lastAuthError = 'Phiên kết nối Google Calendar đã hết hạn. Vui lòng cấp quyền lại.';
    clearAccessToken();
    const err = new Error('401 Unauthorized: Phiên Google Calendar đã hết hạn. Vui lòng kết nối lại.');
    err.status = 401;
    throw err;
  }
  if (!res.ok) {
    let detail = res.statusText || '';
    try {
      detail = await res.text();
    } catch {}
    const err = new Error(`Lỗi Google Calendar API (${res.status}): ${detail.slice(0, 220)}`);
    err.status = res.status;
    throw err;
  }
  if (res.status === 204) return undefined;
  const txt = await res.text();
  return txt ? JSON.parse(txt) : undefined;
}

/* =========================================================
 * Pure Reminder Math Builders (unit-tested!)
 * ========================================================= */
export function formatLocalRfc3339(dateObj) {
  const d = dateObj instanceof Date ? dateObj : new Date(dateObj);
  const pad = (n) => String(n).padStart(2, '0');
  const offsetMin = -d.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const absOff = Math.abs(offsetMin);
  const offH = pad(Math.floor(absOff / 60));
  const offM = pad(absOff % 60);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${offH}:${offM}`;
}

export function formatMinutesVi(rawMin) {
  const min = clampInt(rawMin, 0, 0, 40320);
  if (min === 0) return 'Đúng giờ';
  if (min % 1440 === 0) {
    const days = min / 1440;
    return `${days} ngày`;
  }
  if (min % 60 === 0) {
    const hrs = min / 60;
    return `${hrs} giờ`;
  }
  if (min >= 60) {
    const hrs = Math.floor(min / 60);
    const rem = min % 60;
    return `${hrs} giờ ${rem} phút`;
  }
  return `${min} phút`;
}

export function parseEventDueDate(ev) {
  const [y, m, d] = String(ev?.date || '').split('-').map(Number);
  const [hh, mm] = String(ev?.time || '09:00').split(':').map(Number);
  return new Date(y || 2026, (m || 1) - 1, d || 1, Number.isFinite(hh) ? hh : 9, Number.isFinite(mm) ? mm : 0, 0, 0);
}

/**
 * Google Calendar API v3 allows max 5 unique popup overrides in [0, 40320].
 */
export function buildPreDeadlineOverrides(remindBeforeMin, nagEnabled = true) {
  const lead = clampInt(remindBeforeMin, 30, 0, 40320);
  if (lead === 0) {
    return [{ method: 'popup', minutes: 0 }];
  }

  const chosen = new Set([lead, 0]);
  if (nagEnabled) {
    const candidates = [
      Math.round(lead / 2),
      lead > 240 ? 120 : -1,
      lead > 60 ? 30 : -1,
      lead > 25 ? 15 : -1,
      lead > 10 ? 5 : -1
    ];
    for (const c of candidates) {
      if (chosen.size >= 5) break;
      if (c > 0 && c < lead) chosen.add(c);
    }
  }

  return Array.from(chosen)
    .filter((m) => Number.isInteger(m) && m >= 0 && m <= 40320)
    .sort((a, b) => b - a)
    .slice(0, 5)
    .map((minutes) => ({ method: 'popup', minutes }));
}

/**
 * Google Calendar API v3 RRULE supports DAILY/WEEKLY/MONTHLY/YEARLY only (no HOURLY/MINUTELY).
 * Maps short nagging intervals into a daily recurring event carrying up to 5 popup offsets.
 */
export function buildNagRecurrenceSpec(dueDateObj, nagEveryMin = 60) {
  const baseMs = (dueDateObj instanceof Date ? dueDateObj : new Date(dueDateObj)).getTime();
  const cadence = clampInt(nagEveryMin, 60, 15, 1440);

  let anchorOffsetMin = 240;
  let overrideMinutes = [180, 120, 60, 0];
  if (cadence <= 15) {
    anchorOffsetMin = 75;
    overrideMinutes = [60, 45, 30, 15, 0];
  } else if (cadence <= 30) {
    anchorOffsetMin = 150;
    overrideMinutes = [120, 90, 60, 30, 0];
  } else if (cadence <= 60) {
    anchorOffsetMin = 240;
    overrideMinutes = [180, 120, 60, 0];
  } else if (cadence <= 120) {
    anchorOffsetMin = 360;
    overrideMinutes = [240, 120, 0];
  } else {
    anchorOffsetMin = 1440;
    overrideMinutes = [0];
  }

  const startDate = new Date(baseMs + anchorOffsetMin * 60_000);
  const endDate = new Date(startDate.getTime() + 15 * 60_000);
  return {
    startDate,
    endDate,
    recurrence: ['RRULE:FREQ=DAILY;COUNT=30'],
    overrides: overrideMinutes.slice(0, 5).map((minutes) => ({ method: 'popup', minutes }))
  };
}

function getLocalTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Ho_Chi_Minh';
  } catch {
    return 'Asia/Ho_Chi_Minh';
  }
}

function priorityToGcalColorId(priority) {
  if (priority === 'high') return '11'; // Tomato
  if (priority === 'medium') return '5'; // Banana
  if (priority === 'low') return '7'; // Peacock
  return '2'; // Sage
}

function formatGcalTemplateDate(dateObj) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${dateObj.getUTCFullYear()}${pad(dateObj.getUTCMonth() + 1)}${pad(dateObj.getUTCDate())}` +
    `T${pad(dateObj.getUTCHours())}${pad(dateObj.getUTCMinutes())}00Z`
  );
}

export function buildGoogleCalendarQuickLink(ev) {
  const start = parseEventDueDate(ev);
  const end = new Date(start.getTime() + 30 * 60_000);
  const details = [
    `Nhắc từ LifeOS · Báo trước ${formatMinutesVi(ev.remindBeforeMin)}`,
    ev.nagEnabled ? `Lặp mỗi ${formatMinutesVi(ev.nagEveryMin)} cho tới khi bấm Hoàn thành trong LifeOS.` : '',
    ev.place ? `Ghi chú: ${ev.place}` : ''
  ].filter(Boolean).join('\n');
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: ev.title || 'Công việc LifeOS',
    dates: `${formatGcalTemplateDate(start)}/${formatGcalTemplateDate(end)}`,
    details
  });
  if (ev.place) params.set('location', ev.place);
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

/* =========================================================
 * Google Calendar API v3 Mutations (call ONLY from Confirm modal!)
 * ========================================================= */
async function upsertGcalEvent(existingId, payload) {
  if (existingId) {
    try {
      const updated = await fetchWorkspaceApi(
        `${GCAL_API_BASE}/calendars/primary/events/${encodeURIComponent(existingId)}`,
        { method: 'PATCH', body: JSON.stringify(payload) }
      );
      if (updated?.id) return updated.id;
    } catch (err) {
      if (err?.status !== 404 && err?.status !== 410) throw err;
    }
  }
  const created = await fetchWorkspaceApi(
    `${GCAL_API_BASE}/calendars/primary/events`,
    { method: 'POST', body: JSON.stringify(payload) }
  );
  return created?.id || null;
}

async function deleteGcalEventQuiet(existingId) {
  if (!existingId) return;
  try {
    await fetchWorkspaceApi(
      `${GCAL_API_BASE}/calendars/primary/events/${encodeURIComponent(existingId)}`,
      { method: 'DELETE' }
    );
  } catch (err) {
    if (err?.status !== 404 && err?.status !== 410) throw err;
  }
}

export async function syncEventToGoogleCalendar(ev) {
  const tz = getLocalTimeZone();
  const dueStart = parseEventDueDate(ev);
  const dueEnd = new Date(dueStart.getTime() + 30 * 60_000);
  const descLines = [
    `Tạo từ LifeOS · Báo trước ${formatMinutesVi(ev.remindBeforeMin)}.`,
    ev.nagEnabled
      ? `Chế độ nhắc dai: lặp lại mỗi ${formatMinutesVi(ev.nagEveryMin)} cho đến khi bạn bấm "Hoàn thành" trong LifeOS.`
      : 'Chỉ báo trước hạn.',
    'Mở LifeOS và nhấn Hoàn thành để ngừng thông báo.'
  ];

  const mainPayload = {
    summary: ev.done ? `✅ [Đã xong] ${ev.title}` : `⏳ [LifeOS] ${ev.title}`,
    location: ev.place || '',
    description: descLines.join('\n'),
    colorId: ev.done ? '10' : priorityToGcalColorId(ev.priority),
    start: { dateTime: formatLocalRfc3339(dueStart), timeZone: tz },
    end: { dateTime: formatLocalRfc3339(dueEnd), timeZone: tz },
    reminders: {
      useDefault: false,
      overrides: ev.done ? [] : buildPreDeadlineOverrides(ev.remindBeforeMin, ev.nagEnabled)
    }
  };

  const gcalEventId = await upsertGcalEvent(ev.gcalEventId, mainPayload);
  let gcalNagEventId = ev.gcalNagEventId || null;

  if (!ev.done && ev.nagEnabled) {
    const nagSpec = buildNagRecurrenceSpec(dueStart, ev.nagEveryMin);
    const nagPayload = {
      summary: `🔔 [Chưa hoàn thành · LifeOS] ${ev.title}`,
      location: ev.place || '',
      description: `Bạn chưa bấm "Hoàn thành" trong LifeOS cho công việc này (hạn ${ev.time} ngày ${ev.date}). Mở LifeOS và đánh dấu hoàn thành để ngừng nhắc.`,
      colorId: '11',
      transparency: 'transparent',
      start: { dateTime: formatLocalRfc3339(nagSpec.startDate), timeZone: tz },
      end: { dateTime: formatLocalRfc3339(nagSpec.endDate), timeZone: tz },
      recurrence: nagSpec.recurrence,
      reminders: {
        useDefault: false,
        overrides: nagSpec.overrides
      }
    };
    gcalNagEventId = await upsertGcalEvent(ev.gcalNagEventId, nagPayload);
  } else if (gcalNagEventId) {
    await deleteGcalEventQuiet(gcalNagEventId);
    gcalNagEventId = null;
  }

  return {
    gcalEventId,
    gcalNagEventId,
    gcalSyncedAt: Date.now(),
    gcalNeedsStop: false
  };
}

export async function stopEventNotificationsOnGoogleCalendar(ev) {
  if (ev.gcalNagEventId) {
    await deleteGcalEventQuiet(ev.gcalNagEventId);
  }
  if (ev.gcalEventId) {
    try {
      await fetchWorkspaceApi(
        `${GCAL_API_BASE}/calendars/primary/events/${encodeURIComponent(ev.gcalEventId)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            summary: `✅ [Đã xong] ${ev.title}`,
            colorId: '10',
            reminders: { useDefault: false, overrides: [] }
          })
        }
      );
    } catch (err) {
      if (err?.status !== 404 && err?.status !== 410) throw err;
    }
  }
  return {
    gcalEventId: ev.gcalEventId || null,
    gcalNagEventId: null,
    gcalSyncedAt: Date.now(),
    gcalNeedsStop: false
  };
}

export async function deleteEventFromGoogleCalendar(ev) {
  await deleteGcalEventQuiet(ev.gcalNagEventId);
  await deleteGcalEventQuiet(ev.gcalEventId);
  return {
    gcalEventId: null,
    gcalNagEventId: null,
    gcalSyncedAt: null,
    gcalNeedsStop: false
  };
}

/* =========================================================
 * Official Google Branding Button (Safe DOM — ZERO innerHTML)
 * ========================================================= */
export function createGsiButton(label = 'Kết nối Google Calendar', onClick) {
  const gIcon = svgEl('svg', {
    version: '1.1',
    viewBox: '0 0 48 48',
    class: 'gsi-material-button-icon',
    'aria-hidden': 'true'
  }, [
    svgEl('path', {
      fill: '#EA4335',
      d: 'M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z'
    }),
    svgEl('path', {
      fill: '#4285F4',
      d: 'M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z'
    }),
    svgEl('path', {
      fill: '#FBBC05',
      d: 'M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z'
    }),
    svgEl('path', {
      fill: '#34A853',
      d: 'M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l7.98 6.19C6.51 42.62 14.62 48 24 48z'
    })
  ]);

  return el('button', {
    type: 'button',
    className: 'gsi-material-button',
    onClick
  }, [gIcon, el('span', { text: label })]);
}

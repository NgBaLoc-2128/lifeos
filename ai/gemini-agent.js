/* LifeOS v3 AI Command Agent ("Gemini con")
 * - Latest Gemini app model: gemini-helium (with gemini-3.5-flash-lite ultra-light option).
 * - 5-layer token minimization:
 *   1. Hybrid local-first Vietnamese NLU router (0 tokens for routine commands & Q&A).
 *   2. Interactions API (/v1beta/interactions) with thinking_level: "minimal" & store: false.
 *   3. Compact constrained JSON Schema ({ r, a: [{ op, ... }] }) + minimal system prompt.
 *   4. Minified active-page context snapshot (strict privacy mode sends ~15 tokens).
 *   5. In-memory session memo cache (0 tokens on repeated identical queries/state).
 * - Proxy URL & Session API Key live strictly in sessionStorage (cleared on tab close).
 * - Non-secret preferences (model, smartRouting) live in localStorage under lifeos.* prefix.
 */
import {
  clampInt,
  clampNum,
  clampStr,
  extractDomain,
  getLocalDateKey,
  sanitizeDateKey,
  sanitizeHttpsUrl,
  sanitizeTime,
  sanitizeUrl,
  uid
} from '../core/security.js';
import {
  applyGoalDelta,
  computeGoalStats,
  formatGoalNum,
  getCycleMeta,
  setGoalValue
} from '../core/goal-tracker.js';
import {
  addBlock,
  addCalendarEvent,
  getActiveBlocks,
  getActiveFilter,
  getActivePage,
  getState,
  redo,
  removeBlock,
  removeCalendarEvent,
  setActiveFilter,
  setBlockPriority,
  setBlockSpan,
  setLayoutMode,
  setTheme,
  toggleCalendarEventDone,
  undo,
  updateBlock,
  updateCalendarEvent,
  updatePageMeta
} from '../core/storage.js';

const AI_SESSION_KEY = 'lifeos.ai.session.v1';
const AI_PREFS_KEY = 'lifeos.ai.prefs.v1';
const MAX_CACHE_ENTRIES = 24;

export const DEFAULT_GEMINI_MODEL = 'gemini-helium';

export const GEMINI_MODELS = [
  {
    id: 'gemini-helium',
    label: 'Gemini Helium — Mới nhất trên app Gemini (Nhanh & Chuẩn)',
    shortLabel: 'Helium',
    thinking: 'minimal'
  },
  {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash-Lite — Siêu nhẹ, ít tốn token nhất',
    shortLabel: '3.5 Lite',
    thinking: 'minimal'
  },
  {
    id: 'gemini-3.8-flash',
    label: 'Gemini 3.8 Flash — Ổn định',
    shortLabel: '3.8 Flash',
    thinking: 'low'
  },
  {
    id: 'gemini-4-neon',
    label: 'Gemini 4 Neon — Suy luận sâu (Gói Pro / Trả phí)',
    shortLabel: '4 Neon',
    thinking: 'low'
  },
  {
    id: 'gemini-4-carbon',
    label: 'Gemini 4 Carbon — Mạnh nhất (Gói Ultra / Trả phí)',
    shortLabel: '4 Carbon',
    thinking: 'low'
  }
];

const LEGACY_MODELS = new Set([
  'gemini-2.5-flash',
  'gemini-2.5-pro',
  'gemini-2.5-flash-lite',
  'gemini-3.5-flash',
  'gemini-3.7-flash',
  'gemini-3-flash-preview'
]);

const VALID_OPS = [
  'rename_page',
  'create_block', 'rename_block', 'resize_block', 'set_priority', 'delete_block', 'set_icon',
  'update_note',
  'add_todo', 'toggle_todo', 'edit_todo', 'delete_todo', 'clear_done',
  'add_schedule', 'update_schedule', 'toggle_schedule', 'delete_schedule',
  'adjust_counter', 'set_counter',
  'add_link', 'delete_link',
  'set_theme', 'set_layout', 'set_filter',
  'undo', 'redo'
];

const NON_CACHEABLE_OPS = new Set([
  'undo', 'redo', 'delete_block',
  'delete_todo', 'delete_schedule', 'delete_link', 'clear_done'
]);

const COMPACT_SYSTEM_PROMPT =
  'Bạn là Gemini con của LifeOS (1 trang duy nhất, Thời gian biểu tích hợp trong Lịch). Trả lời tiếng Việt ngắn gọn ở "r", thao tác ở "a" (rỗng nếu chỉ hỏi/tóm tắt). ' +
  'Dùng id có sẵn trong Ctx.b khi sửa thẻ hoặc Ctx.ev khi sửa/xong/xóa lịch. add_schedule nhận tm="HH:MM", t="Tên", pl="Nơi", dt="YYYY-MM-DD" (mặc định hôm nay), rmin=phút báo trước. ' +
  'create_block/set_counter cho mục tiêu nhận g=mục tiêu, u=đơn vị, cy=once|daily|weekly|monthly, dl="YYYY-MM-DD"; adjust_counter nhận n=số cộng/trừ, nt=ghi chú ngắn. ' +
  'set_theme: sand-moss|warm-wood; resize_block: t=sm|md|lg; set_priority: t=none|low|medium|high; update_note: m="replace" hoặc bỏ trống để nối thêm; toggle_todo/toggle_schedule: d=true|false.';

const COMPACT_PLAN_SCHEMA = {
  type: 'object',
  properties: {
    r: { type: 'string', description: 'Short Vietnamese reply' },
    a: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          op: { type: 'string', enum: VALID_OPS },
          id: { type: ['string', 'null'] },
          bt: { type: ['string', 'null'], enum: ['note', 'todo', 'counter', 'links', null] },
          t: { type: ['string', 'null'] },
          m: { type: ['string', 'null'] },
          tm: { type: ['string', 'null'] },
          dt: { type: ['string', 'null'] },
          rmin: { type: ['number', 'null'] },
          pl: { type: ['string', 'null'] },
          u: { type: ['string', 'null'] },
          n: { type: ['number', 'null'] },
          g: { type: ['number', 'null'] },
          cy: { type: ['string', 'null'], enum: ['once', 'daily', 'weekly', 'monthly', null] },
          dl: { type: ['string', 'null'] },
          nt: { type: ['string', 'null'] },
          d: { type: ['boolean', 'null'] },
          it: { type: ['array', 'null'], items: { type: 'string' } }
        },
        required: ['op']
      }
    }
  },
  required: ['r', 'a']
};

const responseCache = new Map();

function getModelMeta(modelId) {
  return GEMINI_MODELS.find((m) => m.id === modelId) || GEMINI_MODELS[0];
}

function normalizeModelId(rawModel) {
  const s = typeof rawModel === 'string' ? rawModel.trim() : '';
  if (!s || LEGACY_MODELS.has(s)) return DEFAULT_GEMINI_MODEL;
  return GEMINI_MODELS.some((m) => m.id === s) ? s : DEFAULT_GEMINI_MODEL;
}

function modelSupportsMinimal(modelId) {
  return getModelMeta(modelId).thinking === 'minimal';
}

function readPrefs() {
  try {
    const raw = localStorage.getItem(AI_PREFS_KEY);
    if (!raw) return { model: DEFAULT_GEMINI_MODEL, smartRouting: true };
    const parsed = JSON.parse(raw);
    return {
      model: normalizeModelId(parsed?.model),
      smartRouting: parsed?.smartRouting === undefined ? true : Boolean(parsed.smartRouting)
    };
  } catch {
    return { model: DEFAULT_GEMINI_MODEL, smartRouting: true };
  }
}

function writePrefs(prefs) {
  try {
    localStorage.setItem(AI_PREFS_KEY, JSON.stringify({
      model: normalizeModelId(prefs.model),
      smartRouting: prefs.smartRouting === undefined ? true : Boolean(prefs.smartRouting)
    }));
  } catch {}
}

export function getAiConfig() {
  const prefs = readPrefs();
  try {
    const raw = sessionStorage.getItem(AI_SESSION_KEY);
    if (!raw) {
      return { proxyUrl: '', sessionKey: '', model: prefs.model, smartRouting: prefs.smartRouting };
    }
    const parsed = JSON.parse(raw);
    const hasSessionModel = parsed && typeof parsed.model === 'string' && parsed.model.trim().length > 0;
    const rawModel = prefs.model !== DEFAULT_GEMINI_MODEL || !hasSessionModel ? prefs.model : parsed.model;
    return {
      proxyUrl: typeof parsed.proxyUrl === 'string' ? parsed.proxyUrl : '',
      sessionKey: typeof parsed.sessionKey === 'string' ? parsed.sessionKey : '',
      model: normalizeModelId(rawModel),
      smartRouting: prefs.smartRouting
    };
  } catch {
    return { proxyUrl: '', sessionKey: '', model: prefs.model, smartRouting: prefs.smartRouting };
  }
}

export function saveAiConfig(patch = {}) {
  const current = getAiConfig();
  const nextProxyRaw = patch.proxyUrl !== undefined ? String(patch.proxyUrl || '') : current.proxyUrl;
  const safeProxy = nextProxyRaw.trim() ? sanitizeHttpsUrl(nextProxyRaw.trim()) : '';
  if (nextProxyRaw.trim() && !safeProxy) {
    throw new Error('Proxy URL phải bắt đầu bằng https:// (hoặc localhost khi thử nghiệm).');
  }
  const nextSessionKey = patch.sessionKey !== undefined
    ? clampStr(String(patch.sessionKey || '').trim(), 200, '')
    : current.sessionKey;
  const nextModel = patch.model !== undefined ? normalizeModelId(patch.model) : current.model;
  const nextSmartRouting = patch.smartRouting !== undefined ? Boolean(patch.smartRouting) : current.smartRouting;

  writePrefs({ model: nextModel, smartRouting: nextSmartRouting });

  const sessionPayload = {
    proxyUrl: safeProxy || '',
    sessionKey: nextSessionKey
  };
  try {
    if (sessionPayload.proxyUrl || sessionPayload.sessionKey) {
      sessionStorage.setItem(AI_SESSION_KEY, JSON.stringify(sessionPayload));
    } else {
      sessionStorage.removeItem(AI_SESSION_KEY);
    }
  } catch {}

  responseCache.clear();
  return { ...sessionPayload, model: nextModel, smartRouting: nextSmartRouting };
}

export function clearAiConfig() {
  try {
    sessionStorage.removeItem(AI_SESSION_KEY);
  } catch {}
  responseCache.clear();
}

export function getAiModeLabel() {
  const cfg = getAiConfig();
  if (cfg.proxyUrl) return 'Qua máy chủ AI';
  if (cfg.sessionKey) return `${getModelMeta(cfg.model).shortLabel} · Tiết kiệm`;
  return 'Trên máy';
}

function norm(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/\s+/g, ' ')
    .trim();
}

function findBlockByHint(blocks, hint, preferredType = null) {
  const pool = preferredType ? blocks.filter((b) => b.type === preferredType) : blocks;
  const h = norm(hint);
  if (!h) {
    return preferredType ? pool[0] || null : null;
  }
  return (
    pool.find((b) => norm(b.title) === h) ||
    pool.find((b) => norm(b.title).includes(h) || h.includes(norm(b.title))) ||
    blocks.find((b) => norm(b.title) === h) ||
    blocks.find((b) => norm(b.title).includes(h) || h.includes(norm(b.title))) ||
    (preferredType ? pool[0] || null : null)
  );
}

function findPageByHint(pages, hint) {
  const h = norm(hint);
  if (!h) return null;
  return (
    pages.find((p) => p.id === hint) ||
    pages.find((p) => norm(p.title) === h) ||
    pages.find((p) => norm(p.title).includes(h) || h.includes(norm(p.title))) ||
    null
  );
}

function findItemByHint(items, hint, getText) {
  const h = norm(hint);
  if (!h) return null;
  return (
    items.find((it) => norm(getText(it)) === h) ||
    items.find((it) => norm(getText(it)).includes(h) || h.includes(norm(getText(it)))) ||
    null
  );
}

function extractTimeFromText(raw) {
  const m1 = raw.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  if (m1) return { time: sanitizeTime(`${m1[1]}:${m1[2]}`), token: m1[0], index: m1.index ?? 0 };
  const m2 = raw.match(/\b([01]?\d|2[0-3])\s*h\s*([0-5]\d)?\b/i);
  if (m2) return { time: sanitizeTime(`${m2[1]}:${m2[2] || '00'}`), token: m2[0], index: m2.index ?? 0 };
  return null;
}

function parseScheduleLine(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  const pipeIdx = s.indexOf('|');
  let timeStr = '';
  let rest = s;
  if (pipeIdx !== -1) {
    const maybeTime = extractTimeFromText(s.slice(0, pipeIdx));
    if (maybeTime) {
      timeStr = maybeTime.time;
      rest = s.slice(pipeIdx + 1).trim();
    }
  }
  if (!timeStr) {
    const tInfo = extractTimeFromText(s);
    timeStr = tInfo ? tInfo.time : '08:00';
    rest = tInfo ? s.replace(tInfo.token, '').replace(/^\s*[-:|]\s*/, '').trim() : s;
  }
  let title = rest;
  let place = '';
  const atIdx = rest.indexOf('@');
  if (atIdx !== -1) {
    title = rest.slice(0, atIdx).trim();
    place = rest.slice(atIdx + 1).trim();
  }
  title = clampStr(title, 300, '').trim();
  if (!title) return null;
  return { id: uid('sc'), time: sanitizeTime(timeStr), title, place: clampStr(place, 160, '').trim() };
}

function parseLinkLine(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  const pipeIdx = s.indexOf('|');
  if (pipeIdx !== -1) {
    const left = s.slice(0, pipeIdx).trim();
    const right = s.slice(pipeIdx + 1).trim();
    const safeRight = sanitizeUrl(right);
    if (safeRight) {
      return { id: uid('lk'), label: clampStr(left, 140, '').trim() || extractDomain(safeRight), url: safeRight };
    }
    const safeLeft = sanitizeUrl(left);
    if (safeLeft) {
      return { id: uid('lk'), label: clampStr(right, 140, '').trim() || extractDomain(safeLeft), url: safeLeft };
    }
  }
  const safeHref = sanitizeUrl(s);
  if (!safeHref) return null;
  return { id: uid('lk'), label: extractDomain(safeHref), url: safeHref };
}

function extractLeadMinutesFromText(raw) {
  const m = String(raw || '').match(/(?:nhắc|nhac|báo|bao)\s+(?:trước|truoc)\s+(\d+)\s*(phút|phut|p|giờ|gio|g|h|ngày|ngay)\b/i);
  if (!m) return null;
  const val = Number(m[1]);
  if (!Number.isFinite(val) || val < 0) return null;
  const unit = norm(m[2]);
  if (unit === 'ngay') return clampInt(val * 1440, 30, 0, 40320);
  if (unit === 'gio' || unit === 'g' || unit === 'h') return clampInt(val * 60, 30, 0, 40320);
  return clampInt(val, 30, 0, 40320);
}

function buildWorkspaceSummary(kind = 'all', opts = {}) {
  const st = getState();
  const blocks = getActiveBlocks(st);
  const page = getActivePage(st);
  const todayKey = getLocalDateKey(new Date());
  const allEvents = Array.isArray(st?.calendarEvents) ? st.calendarEvents : [];
  const todayEvents = allEvents
    .filter((ev) => ev.date === todayKey)
    .sort((a, b) => String(a.time || '').localeCompare(String(b.time || '')));
  const pendingToday = todayEvents.filter((ev) => !ev.done);
  const pendingAll = allEvents.filter((ev) => !ev.done);

  const now = new Date();
  const nowHHMM = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const nextSched = pendingToday.find((it) => String(it.time || '') >= nowHHMM) || pendingToday[0] || null;

  if (blocks.length === 0 && allEvents.length === 0) {
    return `Trang "${page?.title || 'Trang hôm nay'}" hiện đang trống, chưa có thẻ hay lịch nào.`;
  }

  const todoBlocks = blocks.filter((b) => b.type === 'todo');
  const allTodos = todoBlocks.flatMap((b) => Array.isArray(b.data?.items) ? b.data.items : []);
  const pendingTodos = allTodos.filter((it) => !it.done);

  const counters = blocks.filter((b) => b.type === 'counter' && b.data);

  if (kind === 'todo') {
    if (allTodos.length === 0) return 'Chưa có việc nào trong thẻ Danh sách việc.';
    if (pendingTodos.length === 0) return `Bạn đã hoàn thành toàn bộ ${allTodos.length} việc.`;
    const preview = pendingTodos.slice(0, 4).map((it) => it.text).join(', ');
    const more = pendingTodos.length > 4 ? ` (+${pendingTodos.length - 4})` : '';
    return `Còn ${pendingTodos.length}/${allTodos.length} việc chưa xong: ${preview}${more}.`;
  }

  if (kind === 'schedule') {
    if (allEvents.length === 0) return 'Lịch & Thời gian biểu hiện chưa có mục nào.';
    if (pendingToday.length === 0 && todayEvents.length > 0) {
      return `Bạn đã hoàn thành toàn bộ ${todayEvents.length} lịch hôm nay.`;
    }
    if (nextSched) {
      return `Lịch tiếp theo hôm nay: ${nextSched.time} · ${nextSched.title}${nextSched.place ? ` (${nextSched.place})` : ''} (còn ${pendingAll.length} việc chưa xong trong Lịch).`;
    }
    return `Hiện có ${pendingAll.length} việc chưa xong trong Lịch & Thời gian biểu.`;
  }

  if (kind === 'counter') {
    if (counters.length === 0) return 'Chưa có thẻ Theo dõi mục tiêu nào.';
    const detailed = counters.map((c) => ({ c, stats: computeGoalStats(c.data) }));
    const slowList = detailed.filter((x) => x.stats.deadlineInfo && ['behind', 'at-risk', 'overdue'].includes(x.stats.deadlineInfo.status));
    if (opts.onlySlow) {
      if (slowList.length === 0) {
        return 'Hiện không có mục tiêu nào bị chậm tiến độ hoặc quá hạn.';
      }
      const parts = slowList.slice(0, 5).map(({ c, stats }) => `${c.title}: ${stats.deadlineInfo.label}`);
      return `Mục tiêu cần chú ý (${slowList.length}) — ${parts.join(' · ')}.`;
    }
    const parts = detailed.slice(0, 5).map(({ c, stats }) => {
      const u = stats.data.unit ? ` ${stats.data.unit}` : '';
      const ratio = stats.target > 0
        ? `${formatGoalNum(stats.effectiveValue)}/${formatGoalNum(stats.target)}${u} (${Math.round(stats.pct)}%)`
        : `${formatGoalNum(stats.effectiveValue)}${u}`;
      const cy = stats.data.cycle && stats.data.cycle !== 'once' ? ` [${getCycleMeta(stats.data.cycle).short}]` : '';
      const stStr = stats.currentStreak > 0 ? ` · chuỗi ${stats.currentStreak} ${stats.streakUnit}` : '';
      const dlStr = stats.deadlineInfo ? ` · ${stats.deadlineInfo.label}` : '';
      return `${c.title}${cy}: ${ratio}${stStr}${dlStr}`;
    });
    return `Tiến độ mục tiêu — ${parts.join(' | ')}.`;
  }

  const segs = [];
  if (blocks.length > 0) segs.push(`${blocks.length} thẻ`);
  if (allTodos.length > 0) {
    segs.push(pendingTodos.length === 0 ? `xong hết ${allTodos.length} việc` : `còn ${pendingTodos.length}/${allTodos.length} việc`);
  }
  if (allEvents.length > 0) {
    segs.push(nextSched ? `lịch tiếp ${nextSched.time} (${nextSched.title})` : `${pendingAll.length} lịch chưa xong`);
  }
  if (counters.length > 0) {
    const c = counters[0];
    const stats = computeGoalStats(c.data);
    const u = stats.data.unit ? ` ${stats.data.unit}` : '';
    segs.push(`${c.title} ${stats.target > 0 ? `${formatGoalNum(stats.effectiveValue)}/${formatGoalNum(stats.target)}${u}` : `${formatGoalNum(stats.effectiveValue)}${u}`}`);
  }
  return `Tóm tắt "${page?.title || 'Trang hôm nay'}": ${segs.join(' · ')}.`;
}

function parseSingleOfflineClause(rawText) {
  const text = rawText.trim();
  const n = norm(text);
  const st = getState();
  const blocks = getActiveBlocks(st);
  const activePage = getActivePage(st);

  if (!text) {
    return { reply: 'Bạn hãy nhập một câu lệnh tiếng Việt ngắn.', actions: [], confidence: 'high' };
  }

  // Undo / Redo
  if (/^(lam lai|redo)\b/.test(n)) {
    return { reply: 'Đã làm lại thao tác vừa hoàn tác.', actions: [{ type: 'redo' }], confidence: 'high' };
  }
  if (/^(hoan tac|undo|khoi phuc|quay lai)\b/.test(n)) {
    return { reply: 'Đã hoàn tác thao tác gần nhất.', actions: [{ type: 'undo' }], confidence: 'high' };
  }

  // Workspace Q&A (0 tokens)
  if (/(tom tat|hom nay co gi|co gi hom nay|tinh hinh|tong quan)/.test(n) && !/(tao|them|xoa|sua|doi|ghi chu)/.test(n)) {
    return { reply: buildWorkspaceSummary('all'), actions: [], confidence: 'high' };
  }
  if (/(con may viec|may viec chua xong|viec chua xong|viec nao chua|con bao nhieu viec)/.test(n)) {
    return { reply: buildWorkspaceSummary('todo'), actions: [], confidence: 'high' };
  }
  if (/(lich tiep theo|lich sap toi|co lich gi|may gio co lich|lich hom nay)/.test(n) && !/(them|tao|xoa|doi|sua)/.test(n)) {
    return { reply: buildWorkspaceSummary('schedule'), actions: [], confidence: 'high' };
  }
  if (/(muc tieu nao.*cham|cham tien do|qua han|chuoi muc tieu|streak|tien do muc tieu|muc tieu den dau|doc duoc bao nhieu|kiem tra muc tieu)/.test(n) && !/^(tao|them)\s+muc tieu/.test(n)) {
    const onlySlow = /(cham|tre|qua han|can tang toc)/.test(n);
    return { reply: buildWorkspaceSummary('counter', { onlySlow }), actions: [], confidence: 'high' };
  }

  // Layout & filter controls
  if (/(bo cuc|xep|chuyen sang|hien thi)\s*(1 cot|mot cot|doc|stack)/.test(n) || n === '1 cot') {
    return { reply: 'Đã chuyển sang bố cục 1 cột dọc.', actions: [{ type: 'set_layout', t: 'stack' }], confidence: 'high' };
  }
  if (/(bo cuc|chia|chuyen sang|hien thi)\s*(2 cot|hai cot|luoi|grid)/.test(n) || n === '2 cot') {
    return { reply: 'Đã chuyển sang bố cục 2 cột.', actions: [{ type: 'set_layout', t: 'grid' }], confidence: 'high' };
  }
  const filterMatch = n.match(/^(?:loc|chi xem|hien)(?:\s+theo)?\s+(.+)$/);
  if (filterMatch && !/(tao|them)/.test(n)) {
    const fHint = filterMatch[1].trim();
    const map = [
      { k: 'all', re: /(tat ca|het|bo loc|toan bo)/ },
      { k: 'note', re: /(ghi chu|note)/ },
      { k: 'todo', re: /(viec|todo|checklist)/ },
      { k: 'schedule', re: /(thoi gian bieu|lich|khung gio)/ },
      { k: 'counter', re: /(muc tieu|bo dem|tien do)/ },
      { k: 'links', re: /(trang web|lien ket|link)/ }
    ];
    const hit = map.find((x) => x.re.test(fHint));
    if (hit) {
      return { reply: hit.k === 'all' ? 'Đã hiện tất cả thẻ.' : `Đã lọc xem nhóm ${fHint}.`, actions: [{ type: 'set_filter', t: hit.k }], confidence: 'high' };
    }
  }

  // Page management: rename / delete / create / switch
  const renamePageMatch = text.match(/^(?:đổi|doi|sửa|sua)\s+tên\s+(?:trang|không gian|khong gian)(?:\s+này|\s+nay|\s+hiện tại|\s+hien tai)?\s+(?:thành|thanh|sang|làm|lam)\s+(.+)$/i);
  if (renamePageMatch) {
    const nextTitle = renamePageMatch[1].trim();
    return {
      reply: `Đã đổi tên trang thành "${nextTitle}".`,
      actions: [{ type: 'rename_page', id: activePage?.id || '', t: nextTitle }],
      confidence: 'high'
    };
  }

  if (/^(?:tạo|tao|thêm|them|xóa|xoa|gỡ|go|chuyển|chuyen|qua|sang|mở|mo)\s+(?:trang|không gian|khong gian)\s+/i.test(text)) {
    return {
      reply: 'LifeOS đang dùng cố định 1 trang duy nhất ("Trang của tôi"). Bạn có thể đổi tên trang hoặc tạo thẻ ngay trên trang này.',
      actions: [],
      confidence: 'high'
    };
  }

  // Theme switch (Day / Night)
  if (/(theme|bang mau|mau nen|che do|giao dien|doi mau|chuyen sang|ban ngay|ban dem|buoi sang|buoi toi)/.test(n) ||
      ['ngay', 'dem', 'sang', 'toi', 'cat am', 'dem go'].some((k) => n === k)) {
    if (/(ban dem|che do dem|che do toi|giao dien toi|buoi toi|dark|night|dem go|go am|xam da)/.test(n) || n === 'dem' || n === 'toi') {
      return { reply: 'Đã chuyển sang chế độ Ban đêm.', actions: [{ type: 'set_theme', t: 'warm-wood' }], confidence: 'high' };
    }
    if (/(ban ngay|che do ngay|che do sang|giao dien sang|buoi sang|light|day|cat am|reu|xanh khoi)/.test(n) || n === 'ngay' || n === 'sang') {
      return { reply: 'Đã chuyển sang chế độ Ban ngày.', actions: [{ type: 'set_theme', t: 'sand-moss' }], confidence: 'high' };
    }
  }

  // Change icon
  const iconMatch = text.match(/^(?:đổi|doi)\s+(?:icon|biểu tượng|bieu tuong)\s+(?:thẻ\s+|the\s+)?(.+?)\s+(?:thành|thanh|sang)\s+(\S+)$/i);
  if (iconMatch) {
    const target = findBlockByHint(blocks, iconMatch[1]);
    return target
      ? { reply: `Đã đổi biểu tượng cho thẻ "${target.title}".`, actions: [{ type: 'set_icon', id: target.id, pl: iconMatch[2].slice(0, 8) }], confidence: 'high' }
      : { reply: `Không tìm thấy thẻ nào khớp "${iconMatch[1]}".`, actions: [], confidence: 'high' };
  }

  // Clear completed todos
  if (/(don|xoa)\s+(?:het\s+|tat ca\s+|cac\s+)?(?:viec|muc)\s+(?:da\s+)?(?:xong|hoan thanh)/.test(n)) {
    return { reply: 'Đã dọn các việc đã hoàn thành.', actions: [{ type: 'clear_done' }], confidence: 'high' };
  }

  // Rename block
  const renameBlockMatch = text.match(/^(?:đổi|doi|sửa|sua)\s+tên\s+(?:thẻ\s+|the\s+)?(.+?)\s+(?:thành|thanh|sang)\s+(.+)$/i);
  if (renameBlockMatch && !/^(việc|viec|mục|muc)\b/i.test(renameBlockMatch[1].trim())) {
    const target = findBlockByHint(blocks, renameBlockMatch[1].trim());
    if (target) {
      return {
        reply: `Đã đổi tên thẻ "${target.title}" thành "${renameBlockMatch[2].trim()}".`,
        actions: [{ type: 'rename_block', id: target.id, t: renameBlockMatch[2].trim() }],
        confidence: 'high'
      };
    }
  }

  // Resize block
  const resizeMatch = n.match(/^(?:thu nho|phong to|doi co|kich thuoc)\s+(?:the\s+)?(.+?)\s+(nho|vua|rong|lon|sm|md|lg)$/);
  if (resizeMatch) {
    const target = findBlockByHint(blocks, resizeMatch[1]);
    const spanMap = { nho: 'sm', sm: 'sm', vua: 'md', md: 'md', rong: 'lg', lon: 'lg', lg: 'lg' };
    if (target && spanMap[resizeMatch[2]]) {
      return {
        reply: `Đã đổi kích thước thẻ "${target.title}".`,
        actions: [{ type: 'resize_block', id: target.id, t: spanMap[resizeMatch[2]] }],
        confidence: 'high'
      };
    }
  }

  // Untick todo item (MUST run before tick/done)
  if (/^(bo tick|bo danh dau|chua xong|hoan tac viec|bo chon)\s+/.test(n)) {
    const matchText = text.replace(/^(?:bỏ tick|bo tick|bỏ đánh dấu|bo danh dau|chưa xong|chua xong|hoàn tác việc|hoan tac viec|bỏ chọn|bo chon)\s+(?:mục\s+|việc\s+|muc\s+|viec\s+)?/i, '').trim();
    for (const blk of blocks.filter((b) => b.type === 'todo')) {
      const item = findItemByHint(blk.data.items, matchText, (it) => it.text);
      if (item) {
        return {
          reply: `Đã bỏ đánh dấu "${item.text}".`,
          actions: [{ type: 'toggle_todo', id: blk.id, m: item.id, d: false }],
          confidence: 'high'
        };
      }
    }
    return { reply: `Không tìm thấy mục việc khớp "${matchText}".`, actions: [], confidence: 'high' };
  }

  // Edit todo item text
  const editTodoMatch = text.match(/^(?:sửa|sua|đổi|doi)\s+(?:việc|viec|mục|muc)\s+(.+?)\s+(?:thành|thanh|sang)\s+(.+)$/i);
  if (editTodoMatch) {
    const oldHint = editTodoMatch[1].trim();
    const newText = editTodoMatch[2].trim();
    for (const blk of blocks.filter((b) => b.type === 'todo')) {
      const item = findItemByHint(blk.data.items, oldHint, (it) => it.text);
      if (item) {
        return {
          reply: `Đã sửa việc thành "${newText}".`,
          actions: [{ type: 'edit_todo', id: blk.id, m: item.id, t: newText }],
          confidence: 'high'
        };
      }
    }
    return { reply: `Không tìm thấy việc "${oldHint}" để sửa.`, actions: [], confidence: 'high' };
  }

  // Reschedule / change time of integrated calendarEvent
  const rescheduleMatch = text.match(/^(?:dời|doi|đổi giờ|doi gio|chuyển giờ|chuyen gio|sửa lịch|sua lich)\s+(?:lịch\s+|lich\s+)?(.+?)\s+(?:sang|thành|thanh|lúc|luc|về|ve)\s+(.+)$/i);
  if (rescheduleMatch) {
    const hint = rescheduleMatch[1].trim();
    const targetTimeInfo = extractTimeFromText(rescheduleMatch[2]);
    const oldTimeInfo = extractTimeFromText(hint);
    if (targetTimeInfo) {
      const events = Array.isArray(st.calendarEvents) ? st.calendarEvents : [];
      const item = oldTimeInfo
        ? events.find((it) => it.time === oldTimeInfo.time && !it.done) || events.find((it) => it.time === oldTimeInfo.time)
        : findItemByHint(events, hint, (it) => it.title);
      if (item) {
        return {
          reply: `Đã dời "${item.title}" sang ${targetTimeInfo.time}.`,
          actions: [{ type: 'update_schedule', id: item.id, tm: targetTimeInfo.time }],
          confidence: 'high'
        };
      }
      return { reply: `Chưa tìm thấy lịch "${hint}" để dời giờ.`, actions: [], confidence: 'high' };
    }
  }

  // Set card priority color (0-token local Vietnamese NLU)
  const prioMap = (rawP) => {
    const p = norm(rawP);
    if (/(khan cap|rat quan trong|gap|do|cao|high|urgent)/.test(p)) return { id: 'high', label: 'Khẩn cấp' };
    if (/(quan trong|vang|trung binh|uu tien|medium)/.test(p)) return { id: 'medium', label: 'Quan trọng' };
    if (/(thap|xanh|nhe|low)/.test(p)) return { id: 'low', label: 'Thấp' };
    if (/(mac dinh|binh thuong|xoa mau|bo mau|none|trung tinh)/.test(p)) return { id: 'none', label: 'Mặc định' };
    return null;
  };
  const prioMatch = text.match(/^(?:đánh dấu|danh dau|đổi màu|doi mau|đặt màu|dat mau|đặt mức|dat muc|chuyển màu|chuyen mau)\s+(?:ưu tiên\s+|uu tien\s+|quan trọng\s+|quan trong\s+)?(?:cho\s+|của\s+|cua\s+)?(?:thẻ\s+|the\s+)?(.+?)\s+(?:là|la|sang|thành|thanh|màu|mau|:)\s+(.+)$/i);
  if (prioMatch) {
    const chosen = prioMap(prioMatch[2].trim());
    if (chosen) {
      const hint = prioMatch[1].trim();
      const target = findBlockByHint(blocks, hint);
      if (target) {
        return {
          reply: `Đã đặt mức độ "${chosen.label}" cho thẻ "${target.title}".`,
          actions: [{ type: 'set_priority', id: target.id, t: chosen.id }],
          confidence: 'high'
        };
      }
      return { reply: `Chưa tìm thấy thẻ "${hint}" để đổi màu.`, actions: [], confidence: 'high' };
    }
  }

  // Delete specific todo / calendarEvent / link item (before generic delete_block)
  const delItemMatch = text.match(/^(?:xóa|xoa|gỡ|go|bỏ|bo)\s+(việc|viec|mục|muc|lịch|lich|link|liên kết|lien ket|trang web)\s+(.+)$/i);
  if (delItemMatch) {
    const kind = norm(delItemMatch[1]);
    const hint = delItemMatch[2].trim();
    if (kind === 'viec' || kind === 'muc') {
      for (const blk of blocks.filter((b) => b.type === 'todo')) {
        const item = findItemByHint(blk.data.items, hint, (it) => it.text);
        if (item) {
          return { reply: `Đã xóa việc "${item.text}".`, actions: [{ type: 'delete_todo', id: blk.id, m: item.id }], confidence: 'high' };
        }
      }
    } else if (kind === 'lich') {
      const tInfo = extractTimeFromText(hint);
      const events = Array.isArray(st.calendarEvents) ? st.calendarEvents : [];
      const item = tInfo
        ? events.find((it) => it.time === tInfo.time)
        : findItemByHint(events, hint, (it) => it.title);
      if (item) {
        return { reply: `Đã xóa lịch ${item.time} "${item.title}".`, actions: [{ type: 'delete_schedule', id: item.id }], confidence: 'high' };
      }
    } else {
      for (const blk of blocks.filter((b) => b.type === 'links')) {
        const item = findItemByHint(blk.data.items, hint, (it) => `${it.label} ${extractDomain(it.url)}`);
        if (item) {
          return { reply: `Đã xóa liên kết "${item.label}".`, actions: [{ type: 'delete_link', id: blk.id, m: item.id }], confidence: 'high' };
        }
      }
    }
  }

  // Delete block
  if (/^(xoa|go|bo)\s+(the\s+)?/.test(n)) {
    const targetHint = text.replace(/^(xóa|xoa|gỡ|go|bỏ|bo)\s+(thẻ\s+|the\s+)?/i, '').trim();
    const target = findBlockByHint(blocks, targetHint);
    return target
      ? { reply: `Đã xóa thẻ "${target.title}". Nhấn Hoàn tác nếu lỡ tay.`, actions: [{ type: 'delete_block', id: target.id }], confidence: 'high' }
      : { reply: `Chưa tìm thấy thẻ "${targetHint}" để xóa.`, actions: [], confidence: 'high' };
  }

  // Complete calendarEvent or todo item
  if (/^(tick|danh dau|xong|hoan thanh)\s+/.test(n)) {
    const isExplicitSched = /^(?:tick|đánh dấu|danh dau|xong|hoàn thành|hoan thanh)\s+(?:lịch|lich)\s+/i.test(text);
    const matchText = text.replace(/^(tick|đánh dấu|danh dau|xong|hoàn thành|hoan thanh)\s+(?:mục|việc|lịch|muc|viec|lich)?\s*/i, '').trim();
    if (isExplicitSched) {
      const events = Array.isArray(st.calendarEvents) ? st.calendarEvents : [];
      const ev = findItemByHint(events, matchText, (it) => it.title);
      if (ev) {
        return { reply: `Đã đánh dấu hoàn thành lịch "${ev.title}" và ngừng nhắc nhở.`, actions: [{ type: 'toggle_schedule', id: ev.id, d: true }], confidence: 'high' };
      }
      return { reply: `Không tìm thấy lịch khớp "${matchText}".`, actions: [], confidence: 'high' };
    }
    for (const blk of blocks.filter((b) => b.type === 'todo')) {
      const item = findItemByHint(blk.data.items, matchText, (it) => it.text);
      if (item) {
        return { reply: `Đã hoàn thành "${item.text}".`, actions: [{ type: 'toggle_todo', id: blk.id, m: item.id, d: true }], confidence: 'high' };
      }
    }
    const events = Array.isArray(st.calendarEvents) ? st.calendarEvents : [];
    const evFallback = findItemByHint(events, matchText, (it) => it.title);
    if (evFallback) {
      return { reply: `Đã đánh dấu hoàn thành lịch "${evFallback.title}" và ngừng nhắc nhở.`, actions: [{ type: 'toggle_schedule', id: evFallback.id, d: true }], confidence: 'high' };
    }
    return { reply: `Không tìm thấy mục việc hoặc lịch khớp "${matchText}".`, actions: [], confidence: 'high' };
  }

  // Reset / set counter value or target
  const resetCounterMatch = text.match(/^(?:đặt lại|dat lai|reset)\s+(?:mục tiêu\s+|muc tieu\s+|bộ đếm\s+|bo dem\s+)?(.*)$/i);
  if (resetCounterMatch) {
    const blk = findBlockByHint(blocks, resetCounterMatch[1].trim(), 'counter');
    if (blk) {
      return { reply: `Đã đặt lại "${blk.title}" về 0.`, actions: [{ type: 'set_counter', id: blk.id, n: 0 }], confidence: 'high' };
    }
  }

  // Create goal naturally: "Tạo mục tiêu tập gym 4 buổi/tuần", "Tạo mục tiêu đọc sách 20 trang mỗi ngày", "Tạo mục tiêu khóa học 40 bài hạn 30/06"
  const createGoalMatch = text.match(/^(?:tạo|tao|thêm|them)\s+(?:thẻ\s+|the\s+)?(?:mục tiêu|muc tieu)\s+(.+?)\s+(\d+(?:[.,]\d+)?)\s*([^\d,;\/]+?)?(?:\s*(?:\/|mỗi\s+|moi\s+|hàng\s+|hang\s+|hằng\s+)(ngày|ngay|tuần|tuan|tháng|thang))?(?:\s+(?:hạn|han|trước|truoc|deadline)\s+(\d{4}-\d{2}-\d{2}|\d{1,2}[\/-]\d{1,2}(?:[\/-]\d{2,4})?))?$/i);
  if (createGoalMatch) {
    const rawGoalTitle = createGoalMatch[1].trim().replace(/^(là|la|:|-)\s*/i, '').slice(0, 100);
    const goalTitle = rawGoalTitle ? rawGoalTitle.charAt(0).toUpperCase() + rawGoalTitle.slice(1) : '';
    const goalTarget = clampNum(createGoalMatch[2].replace(',', '.'), 0, 0, 1e8);
    let unitRaw = (createGoalMatch[3] || '').trim();
    const cycleToken = norm(createGoalMatch[4] || '');
    let cycle = 'once';
    if (/^(ngay)$/.test(cycleToken)) cycle = 'daily';
    else if (/^(tuan)$/.test(cycleToken)) cycle = 'weekly';
    else if (/^(thang)$/.test(cycleToken)) cycle = 'monthly';
    else if (/(moi ngay|hang ngay|\/ngay)$/.test(norm(unitRaw))) {
      cycle = 'daily';
      unitRaw = unitRaw.replace(/\s*(?:\/|mỗi|moi|hằng|hang)\s*(?:ngày|ngay)$/i, '').trim();
    } else if (/(moi tuan|hang tuan|\/tuan)$/.test(norm(unitRaw))) {
      cycle = 'weekly';
      unitRaw = unitRaw.replace(/\s*(?:\/|mỗi|moi|hằng|hang)\s*(?:tuần|tuan)$/i, '').trim();
    } else if (/(moi thang|hang thang|\/thang)$/.test(norm(unitRaw))) {
      cycle = 'monthly';
      unitRaw = unitRaw.replace(/\s*(?:\/|mỗi|moi|hằng|hang)\s*(?:tháng|thang)$/i, '').trim();
    }

    let deadline = null;
    const rawDl = (createGoalMatch[5] || '').trim();
    if (rawDl) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(rawDl)) {
        deadline = sanitizeDateKey(rawDl);
      } else {
        const dm = rawDl.match(/^(\d{1,2})[\/-](\d{1,2})(?:[\/-](\d{2,4}))?$/);
        if (dm) {
          const nowD = new Date();
          const day = String(Number(dm[1])).padStart(2, '0');
          const mon = String(Number(dm[2])).padStart(2, '0');
          let yr = dm[3] ? Number(dm[3]) : nowD.getFullYear();
          if (yr < 100) yr += 2000;
          const candidate = sanitizeDateKey(`${yr}-${mon}-${day}`);
          if (candidate) {
            if (!dm[3] && candidate < getLocalDateKey(nowD)) {
              deadline = sanitizeDateKey(`${yr + 1}-${mon}-${day}`) || candidate;
            } else {
              deadline = candidate;
            }
          }
        }
      }
    }

    if (goalTitle && goalTarget > 0) {
      const cyLabel = cycle !== 'once' ? ` (${getCycleMeta(cycle).label.toLowerCase()})` : '';
      const dlLabel = deadline ? `, hạn ${deadline}` : '';
      return {
        reply: `Đã tạo mục tiêu "${goalTitle}": ${formatGoalNum(goalTarget)}${unitRaw ? ` ${unitRaw}` : ''}${cyLabel}${dlLabel}.`,
        actions: [{
          type: 'create_block',
          bt: 'counter',
          t: goalTitle,
          g: goalTarget,
          u: unitRaw || undefined,
          cy: cycle !== 'once' ? cycle : undefined,
          dl: deadline || undefined,
          m: 'md'
        }],
        confidence: 'high'
      };
    }
  }

  const setTargetMatch = text.match(/^(?:đặt|dat|sửa|sua|đổi|doi)\s+(?:mục tiêu|muc tieu)\s+(?:cho\s+|của\s+|cua\s+)?(.*?)\s*(?:thành|thanh|là|la|:|=)\s*(\d+(?:[.,]\d+)?)\s*([^\d,;]*)$/i);
  if (setTargetMatch) {
    const hint = setTargetMatch[1].trim();
    const targetVal = clampNum(setTargetMatch[2].replace(',', '.'), 0, 0, 1e8);
    const unit = setTargetMatch[3].trim();
    const blk = findBlockByHint(blocks, hint, 'counter');
    if (blk) {
      return {
        reply: `Đã đặt mục tiêu "${blk.title}" là ${targetVal}${unit ? ` ${unit}` : ''}.`,
        actions: [{ type: 'set_counter', id: blk.id, g: targetVal, u: unit || undefined }],
        confidence: 'high'
      };
    }
  }

  // Adjust counter (+ / -) or natural Vietnamese logging ("Hôm nay đọc thêm 15 trang sách", "Thêm 2 buổi tập gym")
  const natLogMatch = text.match(/^(?:hôm nay|hom nay)?\s*(?:đọc thêm|doc them|học thêm|hoc them|uống thêm|uong them|chạy thêm|chay them|tập thêm|tap them|làm thêm|lam them|hoàn thành thêm|hoan thanh them|thêm|them|đã làm|da lam|ghi nhận|ghi nhan)\s+(\d+(?:[.,]\d+)?)\s*(.*)$/i);
  if (natLogMatch) {
    const amount = Number(natLogMatch[1].replace(',', '.'));
    const fullHint = `${text.replace(/^(?:hôm nay|hom nay)\s*/i, '')}`.replace(/(\d+(?:[.,]\d+)?)/, '').replace(/\b(them|thêm|da lam|đã làm|ghi nhan|ghi nhận|vao|vào|cho|don vi|đơn vị)\b/gi, '').trim();
    const counterBlk = findBlockByHint(blocks, fullHint || natLogMatch[2].trim(), 'counter');
    if (counterBlk && Number.isFinite(amount) && amount > 0) {
      return {
        reply: `Đã cộng +${formatGoalNum(amount)} cho "${counterBlk.title}".`,
        actions: [{ type: 'adjust_counter', id: counterBlk.id, n: amount, nt: text.slice(0, 80) }],
        confidence: 'high'
      };
    }
  }

  const incMatch = text.match(/^(tăng|tang|cộng|cong|giảm|giam|trừ|tru|\+|-)\s+(.+)$/i);
  if (incMatch) {
    const isMinus = /^(giảm|giam|trừ|tru|-)$/i.test(incMatch[1]);
    const rest = incMatch[2].trim();
    const numMatch = rest.match(/(\d+(?:[.,]\d+)?)/);
    const amount = numMatch ? Number(numMatch[1].replace(',', '.')) : 1;
    const nameHint = rest.replace(/(\d+(?:[.,]\d+)?)/, '').replace(/\b(vao|vào|cho|don vi|đơn vị)\b/gi, '').trim();
    const counterBlk = findBlockByHint(blocks, nameHint, 'counter');
    if (counterBlk) {
      return {
        reply: `Đã ${isMinus ? 'giảm' : 'tăng'} ${Math.abs(amount)} cho "${counterBlk.title}".`,
        actions: [{ type: 'adjust_counter', id: counterBlk.id, n: isMinus ? -Math.abs(amount) : Math.abs(amount) }],
        confidence: 'high'
      };
    }
  }

  // Link creation / addition
  const urlMatch = text.match(/((?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(?:com|vn|org|net|io|dev|edu|app|google|me)(?:\/\S*)?)/i);
  if (urlMatch && /(link|lien ket|url|trang|web|luu|mo)/.test(n)) {
    const safeUrl = sanitizeUrl(urlMatch[1]);
    if (safeUrl) {
      const label = text
        .replace(urlMatch[1], '')
        .replace(/^(?:(?:tạo|tao|thêm|them|lưu|luu)\s+)?(?:thẻ\s+|the\s+)?(?:trang web hay dùng|trang web hay dung|trang web|liên kết|lien ket|link|url)\s*:?\s*/i, '')
        .trim();
      const existingLinks = blocks.find((b) => b.type === 'links');
      if (existingLinks && !/^(tạo|tao)\s+(thẻ|the)/i.test(text)) {
        return {
          reply: `Đã thêm trang web vào "${existingLinks.title}".`,
          actions: [{ type: 'add_link', id: existingLinks.id, t: label, u: safeUrl }],
          confidence: 'high'
        };
      }
      return {
        reply: 'Đã tạo thẻ Trang web hay dùng mới.',
        actions: [{
          type: 'create_block',
          bt: 'links',
          t: 'Trang web hay dùng',
          pl: '⌁',
          it: [`${label || extractDomain(safeUrl)}|${safeUrl}`]
        }],
        confidence: 'high'
      };
    }
  }

  // Counter / goal tracker creation
  if (/(bo dem|counter|theo doi muc tieu|theo doi)/.test(n)) {
    let body = text.replace(/^(?:(?:tạo|tao|thêm|them)\s+)?(?:thẻ\s+|the\s+)?(?:theo dõi mục tiêu|theo doi muc tieu|bộ đếm|bo dem|counter)\s*:?\s*/i, '').trim();
    let target = 0;
    let unit = '';
    const goalMatch = body.match(/(?:mục tiêu|muc tieu|goal|đích|dich)\s+(\d+(?:[.,]\d+)?)\s*([^\d,;]*)/i);
    if (goalMatch) {
      target = clampNum(goalMatch[1].replace(',', '.'), 0, 0, 1e8);
      unit = goalMatch[2].trim();
      body = body.replace(goalMatch[0], '').trim();
    }
    const title = body.replace(/[-:]+$/, '').trim() || 'Theo dõi mục tiêu';
    return {
      reply: `Đã tạo thẻ "${title}"${target > 0 ? ` (mục tiêu ${target}${unit ? ` ${unit}` : ''})` : ''}.`,
      actions: [{
        type: 'create_block',
        bt: 'counter',
        t: title,
        pl: '№',
        m: 'sm',
        n: 0,
        g: target,
        u: unit
      }],
      confidence: 'high'
    };
  }

  // Schedule / calendar event creation (integrated into Monthly Calendar & Timeline)
  const timeInfo = extractTimeFromText(text);
  if (timeInfo && (/(thoi gian bieu|lich|moc gio|nhac|gio|luc|tao|them)/.test(n) || /^\d{1,2}[:h]/i.test(text))) {
    const leadMin = extractLeadMinutesFromText(text);
    const cleanedTitle = text
      .replace(/^(?:(?:tạo|tao|thêm|them|đặt|dat)\s+)?(?:thẻ\s+|the\s+)?(?:thời gian biểu|thoi gian bieu|mốc giờ|moc gio|lịch|lich|nhắc|nhac)\s*:?\s*/i, '')
      .replace(/(?:nhắc|nhac|báo|bao)\s+(?:trước|truoc)\s+\d+\s*(?:phút|phut|p|giờ|gio|g|h|ngày|ngay)\b/i, '')
      .replace(timeInfo.token, '')
      .replace(/^\s*(?:lúc|luc|vào|vao|[-:,])\s*/i, '')
      .replace(/\s{2,}/g, ' ')
      .trim() || 'Lịch mới';
    const todayKey = getLocalDateKey(new Date());
    const leadLabel = leadMin !== null ? ` (báo trước ${leadMin} phút)` : '';
    return {
      reply: `Đã thêm lịch ${timeInfo.time} "${cleanedTitle}"${leadLabel} vào Lịch hôm nay.`,
      actions: [{
        type: 'add_schedule',
        tm: timeInfo.time,
        dt: todayKey,
        rmin: leadMin !== null ? leadMin : undefined,
        t: cleanedTitle,
        pl: ''
      }],
      confidence: 'high'
    };
  }

  // Todo list creation or add item
  if (/^(?:(?:tao|them|lap)\s+)?(?:the\s+)?(?:danh sach viec|viec can lam|todo|checklist)/.test(n) ||
      /^(them)\s+(viec|muc)\s+/.test(n)) {
    const rawBody = text
      .replace(/^(?:(?:tạo|tao|thêm|them|lập|lap)\s+)?(?:thẻ\s+|the\s+)?(?:danh sách việc|danh sach viec|danh sách\s+|danh sach\s+)?(?:việc cần làm|viec can lam|việc|viec|mục|muc|todo|checklist|cần làm|can lam)\s*:?\s*/i, '')
      .trim();

    if (/^(them|thêm)\s+(viec|việc|muc|mục)\s+/i.test(text) && rawBody && !rawBody.includes(',') && !rawBody.includes(';')) {
      const existingTodo = blocks.find((b) => b.type === 'todo');
      if (existingTodo) {
        return {
          reply: `Đã thêm "${rawBody}" vào "${existingTodo.title}".`,
          actions: [{ type: 'add_todo', id: existingTodo.id, t: rawBody }],
          confidence: 'high'
        };
      }
    }

    const parts = rawBody ? rawBody.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean) : [];
    return {
      reply: parts.length > 0 ? `Đã tạo Danh sách việc (${parts.length} việc).` : 'Đã tạo Danh sách việc trống.',
      actions: [{
        type: 'create_block',
        bt: 'todo',
        t: 'Danh sách việc',
        pl: '○',
        it: parts
      }],
      confidence: 'high'
    };
  }

  // Note creation / append
  if (/^(ghi them|viet them|noi them)\s+/.test(n)) {
    const body = text.replace(/^(?:ghi thêm|ghi them|viết thêm|viet them|nối thêm|noi them)\s+(?:vào\s+|vao\s+)?(?:ghi chú\s+|ghi chu\s+|sổ ghi chú\s+|so ghi chu\s+)?:?\s*/i, '').trim();
    if (body) {
      const existingNote = blocks.find((b) => b.type === 'note');
      return {
        reply: existingNote ? `Đã nối thêm vào "${existingNote.title}".` : 'Đã tạo Sổ ghi chú mới.',
        actions: [{ type: 'update_note', id: existingNote?.id || '', t: body, m: 'append' }],
        confidence: 'high'
      };
    }
  }

  if (/^(?:(?:tao|them|viet|luu)\s+)?(?:the\s+)?(?:so ghi chu|ghi chu|note|luu y)(?:\s*:|\s+|$)/.test(n)) {
    const body = text
      .replace(/^(?:(?:tạo|tao|thêm|them|viết|viet|lưu|luu)\s+)?(?:thẻ\s+|the\s+)?(?:sổ ghi chú|so ghi chu|ghi chú|ghi chu|note|lưu ý|luu y)\s*:?\s*/i, '')
      .trim();
    return {
      reply: 'Đã tạo Sổ ghi chú mới.',
      actions: [{
        type: 'create_block',
        bt: 'note',
        t: 'Sổ ghi chú',
        pl: '§',
        it: body ? [body] : []
      }],
      confidence: 'high'
    };
  }

  // Unrecognized freeform text -> low confidence (routed to Gemini Helium when connected!)
  return {
    reply: 'Đã lưu vào một thẻ Sổ ghi chú nhanh (chạy trên máy).',
    actions: [{
      type: 'create_block',
      bt: 'note',
      t: 'Sổ ghi chú',
      pl: '§',
      it: [text]
    }],
    confidence: 'low'
  };
}

function parseOfflineCommand(rawText) {
  const text = rawText.trim();
  if (!text) return { reply: 'Bạn hãy nhập một câu lệnh tiếng Việt ngắn.', actions: [], confidence: 'high' };

  const clauseSplitRe = /\s+(?:rồi|sau đó|sau do|;\s*hoặc|&&)\s+|\s+và\s+(?=(?:tạo|tao|thêm|them|xóa|xoa|gỡ|go|đổi|doi|sửa|sua|chuyển|chuyen|sang|tick|đánh dấu|danh dau|bỏ tick|bo tick|bỏ đánh dấu|bo danh dau|xong|dời|tăng|tang|giảm|giam|cộng|cong|trừ|tru|đặt|dat|dọn|don|lọc|loc|hoàn tác|hoan tac|làm lại|lam lai|mở|mo)\b)/i;
  const parts = text.split(clauseSplitRe).map((s) => s.trim()).filter(Boolean);

  if (parts.length > 1 && parts.length <= 5) {
    const parsedParts = parts.map((p) => parseSingleOfflineClause(p));
    if (parsedParts.every((p) => p.confidence === 'high')) {
      return {
        reply: parsedParts.map((p) => p.reply).join(' '),
        actions: parsedParts.flatMap((p) => p.actions),
        confidence: 'high'
      };
    }
    // Partial match across multi-clause -> let cloud AI handle holistically
    return {
      reply: parsedParts[0].reply,
      actions: [{
        type: 'create_block',
        bt: 'note',
        t: 'Sổ ghi chú',
        pl: '§',
        it: [text]
      }],
      confidence: 'low'
    };
  }

  return parseSingleOfflineClause(text);
}

function buildCompactContext(state) {
  const page = getActivePage(state);
  if (state.aiPrivacyStrict) {
    return {
      p: page?.title || 'Trang hôm nay',
      th: state.theme === 'warm-wood' ? 'night' : 'day',
      strict: 1
    };
  }

  const now = new Date();
  const nowHHMM = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const todayKey = getLocalDateKey(now);
  const blocks = getActiveBlocks(state).slice(0, 30);
  const events = (Array.isArray(state.calendarEvents) ? state.calendarEvents : [])
    .filter((ev) => !ev.done || ev.date === todayKey)
    .slice(0, 20);

  return {
    now: nowHHMM,
    dt: todayKey,
    p: page?.title || '',
    ev: events.map((ev) => `${ev.id}|${ev.date}|${ev.time}|${ev.done ? 1 : 0}|${ev.title}`),
    b: blocks.map((b) => {
      const entry = { i: b.id, k: b.type, t: b.title };
      if (b.type === 'note' && b.data?.text) {
        entry.v = String(b.data.text).slice(0, 140);
      } else if (b.type === 'todo' && Array.isArray(b.data?.items)) {
        entry.it = b.data.items.slice(0, 20).map((x) => `${x.done ? 1 : 0}:${x.text}`);
      } else if (b.type === 'counter' && b.data) {
        const stats = computeGoalStats(b.data);
        entry.v = {
          v: stats.effectiveValue,
          g: stats.target,
          u: stats.data.unit,
          ...(stats.data.cycle && stats.data.cycle !== 'once' ? { cy: stats.data.cycle } : {}),
          ...(stats.data.deadline ? { dl: stats.data.deadline } : {}),
          ...(stats.currentStreak > 0 ? { st: stats.currentStreak } : {}),
          ...(stats.deadlineInfo ? { pace: stats.deadlineInfo.status } : {})
        };
      } else if (b.type === 'links' && Array.isArray(b.data?.items)) {
        entry.it = b.data.items.slice(0, 15).map((x) => `${x.label}|${extractDomain(x.url)}`);
      }
      return entry;
    })
  };
}

function extractJsonObject(rawText) {
  const trimmed = String(rawText || '').trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start !== -1 && end > start) return JSON.parse(candidate.slice(start, end + 1));
    throw new Error('Phản hồi AI không phải JSON hợp lệ.');
  }
}

function extractInteractionsText(payload) {
  if (typeof payload?.output_text === 'string' && payload.output_text.trim()) {
    return payload.output_text;
  }
  const steps = Array.isArray(payload?.steps)
    ? payload.steps
    : (Array.isArray(payload?.interaction?.steps) ? payload.interaction.steps : []);
  const chunks = [];
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    const step = steps[i];
    if (step?.type === 'model_output' && Array.isArray(step.content)) {
      const text = step.content
        .filter((c) => c?.type === 'text' && typeof c.text === 'string')
        .map((c) => c.text)
        .join('');
      if (text) chunks.unshift(text);
    } else if (chunks.length > 0) {
      break;
    }
  }
  return chunks.join('');
}

function extractUsageTokens(usageObj) {
  if (!usageObj || typeof usageObj !== 'object') return 0;
  const total = usageObj.total_tokens ?? usageObj.totalTokenCount;
  if (Number.isFinite(Number(total)) && Number(total) > 0) return Number(total);
  const sum =
    Number(usageObj.input_tokens ?? usageObj.promptTokenCount ?? 0) +
    Number(usageObj.output_tokens ?? usageObj.candidatesTokenCount ?? 0) +
    Number(usageObj.thought_tokens ?? usageObj.thoughtsTokenCount ?? 0);
  return Number.isFinite(sum) && sum > 0 ? sum : 0;
}

function normalizeAction(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const op = raw.op || raw.type;
  if (typeof op !== 'string' || !VALID_OPS.includes(op)) return null;
  return {
    type: op,
    id: raw.id ?? raw.blockId ?? raw.pageId ?? '',
    bt: raw.bt ?? raw.blockType ?? '',
    t: raw.t ?? raw.title ?? raw.text ?? raw.label ?? raw.theme ?? raw.span ?? raw.layout ?? raw.filter ?? '',
    m: raw.m ?? raw.match ?? raw.itemId ?? raw.mode ?? raw.span ?? '',
    tm: raw.tm ?? raw.time ?? '',
    dt: raw.dt ?? raw.date ?? '',
    rmin: raw.rmin,
    pl: raw.pl ?? raw.place ?? raw.icon ?? '',
    u: raw.u ?? raw.url ?? raw.unit ?? '',
    n: raw.n ?? raw.delta ?? raw.value,
    g: raw.g ?? raw.target,
    cy: raw.cy ?? raw.cycle ?? '',
    dl: raw.dl ?? raw.deadline ?? '',
    nt: raw.nt ?? raw.note ?? '',
    d: raw.d !== undefined ? raw.d : raw.done,
    it: Array.isArray(raw.it) ? raw.it : (Array.isArray(raw.items) ? raw.items : null),
    rawData: raw.data && typeof raw.data === 'object' ? raw.data : null
  };
}

function normalizePlan(raw) {
  if (!raw || typeof raw !== 'object') return { reply: '', actions: [] };
  const reply = typeof raw.r === 'string'
    ? raw.r
    : (typeof raw.reply === 'string' ? raw.reply : '');
  const list = Array.isArray(raw.a)
    ? raw.a
    : (Array.isArray(raw.actions) ? raw.actions : []);
  return {
    reply,
    actions: list.map(normalizeAction).filter(Boolean)
  };
}

function looksLikeReadOrEditExisting(text) {
  const n = norm(text);
  return /(viec|lich|the|muc tieu|ghi chu|sua|doi|tom tat|xoa|tim|con |chua xong|danh sach)/.test(n);
}

async function callLegacyGenerateContent(promptText, context, model, sessionKey) {
  const fallbackSys =
    `${COMPACT_SYSTEM_PROMPT}\nTrả về JSON duy nhất: {"r":"...","a":[{"op":"${VALID_OPS.join('|')}","id":"","bt":"","t":"","m":"","tm":"","pl":"","u":"","n":0,"g":0,"d":true,"it":[]}]}`;
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': sessionKey
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: fallbackSys }] },
      contents: [{ role: 'user', parts: [{ text: `Ctx:${JSON.stringify(context)}\nCmd:${promptText}` }] }],
      generationConfig: { responseMimeType: 'application/json' }
    })
  });
  if (!res.ok) throw new Error(`Gemini API trả về lỗi HTTP ${res.status}.`);
  const payload = await res.json();
  const rawText = (payload?.candidates?.[0]?.content?.parts || [])
    .filter((p) => typeof p?.text === 'string')
    .map((p) => p.text)
    .join('');
  return {
    plan: normalizePlan(extractJsonObject(rawText)),
    tokensUsed: extractUsageTokens(payload?.usageMetadata)
  };
}

async function callRemoteAi(promptText, cfg) {
  const state = getState();
  const context = buildCompactContext(state);
  const model = normalizeModelId(cfg.model);
  const cacheKey = `${model}|${JSON.stringify(context)}|${norm(promptText)}`;

  if (responseCache.has(cacheKey)) {
    return {
      plan: responseCache.get(cacheKey),
      tokensUsed: 0,
      cached: true
    };
  }

  let result;
  if (cfg.proxyUrl) {
    const safeProxy = sanitizeHttpsUrl(cfg.proxyUrl);
    if (!safeProxy) throw new Error('Proxy URL không hợp lệ.');
    const res = await fetch(safeProxy, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        prompt: promptText,
        context,
        system_instruction: COMPACT_SYSTEM_PROMPT,
        schema: COMPACT_PLAN_SCHEMA
      })
    });
    if (!res.ok) throw new Error(`Proxy trả về lỗi HTTP ${res.status}.`);
    const data = await res.json();
    const rawPlan = (data && typeof data === 'object' && (Array.isArray(data.a) || Array.isArray(data.actions)))
      ? data
      : (typeof data?.text === 'string' ? extractJsonObject(data.text) : null);
    if (!rawPlan) throw new Error('Dữ liệu từ Proxy không đúng định dạng.');
    result = {
      plan: normalizePlan(rawPlan),
      tokensUsed: extractUsageTokens(data?.usage || data?.usageMetadata)
    };
  } else {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': cfg.sessionKey
      },
      body: JSON.stringify({
        model,
        store: false,
        system_instruction: COMPACT_SYSTEM_PROMPT,
        input: `Ctx:${JSON.stringify(context)}\nCmd:${promptText}`,
        generation_config: {
          thinking_level: modelSupportsMinimal(model) ? 'minimal' : 'low',
          thinking_summaries: 'none'
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: COMPACT_PLAN_SCHEMA
        }
      })
    });

    if (res.status === 400 || res.status === 404) {
      result = await callLegacyGenerateContent(promptText, context, model, cfg.sessionKey);
    } else {
      if (!res.ok) throw new Error(`Gemini API trả về lỗi HTTP ${res.status}.`);
      const payload = await res.json();
      const rawText = extractInteractionsText(payload);
      result = {
        plan: normalizePlan(extractJsonObject(rawText)),
        tokensUsed: extractUsageTokens(payload?.usage || payload?.interaction?.usage)
      };
    }
  }

  const hasNonCacheable = result.plan.actions.some((a) => NON_CACHEABLE_OPS.has(a.type));
  if (!hasNonCacheable) {
    if (responseCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = responseCache.keys().next().value;
      responseCache.delete(oldestKey);
    }
    responseCache.set(cacheKey, result.plan);
  }

  return { ...result, cached: false };
}

function resolveTargetBlock(act, preferredType = null) {
  const blocks = getActiveBlocks();
  if (act.id) {
    const byId = blocks.find((b) => b.id === act.id && (!preferredType || b.type === preferredType));
    if (byId) return byId;
  }
  if (act.m) {
    const byMatch = findBlockByHint(blocks, act.m, preferredType);
    if (byMatch && (!preferredType || byMatch.type === preferredType)) return byMatch;
  }
  return preferredType ? blocks.find((b) => b.type === preferredType) || null : null;
}

function executeValidatedActions(actions) {
  if (!Array.isArray(actions)) return 0;
  let count = 0;

  for (const rawAct of actions.slice(0, 12)) {
    const act = normalizeAction(rawAct);
    if (!act) continue;

    switch (act.type) {
      case 'rename_page': {
        const target = getActivePage();
        const nextTitle = clampStr(act.t, 80, '').trim();
        if (target && nextTitle) {
          updatePageMeta(target.id, { title: nextTitle }, { render: true, recordUndo: true });
          count += 1;
        }
        break;
      }
      case 'create_block': {
        const type = ['note', 'todo', 'counter', 'links'].includes(act.bt) ? act.bt : null;
        if (!type) break;
        let data = act.rawData ? { ...act.rawData } : {};
        if (type === 'note' && !data.text) {
          data.text = act.it ? act.it.map((s) => String(s)).join('\n') : '';
        } else if (type === 'todo' && !Array.isArray(data.items) && act.it) {
          data.items = act.it
            .map((s) => clampStr(String(s), 400, '').trim())
            .filter(Boolean)
            .map((text) => ({ id: uid('td'), text, done: false }));
        } else if (type === 'links' && !Array.isArray(data.items) && act.it) {
          data.items = act.it.map(parseLinkLine).filter(Boolean);
        } else if (type === 'counter') {
          if (act.n !== undefined && act.n !== null && data.value === undefined) data.value = clampNum(act.n, 0, -1e8, 1e8);
          if (act.g !== undefined && act.g !== null && data.target === undefined) data.target = clampNum(act.g, 0, 0, 1e8);
          if (act.u && data.unit === undefined) data.unit = clampStr(act.u, 32, '').trim();
          if (['daily', 'weekly', 'monthly'].includes(act.cy)) data.cycle = act.cy;
          const safeDl = sanitizeDateKey(act.dl);
          if (safeDl) data.deadline = safeDl;
        }
        const validSpan = ['sm', 'md', 'lg'].includes(act.m) ? act.m : 'md';
        const defaultIcon = { note: '§', todo: '○', counter: '№', links: '⌁' }[type];
        addBlock(type, {
          title: clampStr(act.t, 100, ''),
          icon: clampStr(act.pl, 24, '').trim() || defaultIcon,
          span: validSpan,
          data
        });
        count += 1;
        break;
      }
      case 'rename_block': {
        const target = resolveTargetBlock(act);
        const nextTitle = clampStr(act.t, 100, '').trim();
        if (target && nextTitle) {
          updateBlock(target.id, (blk) => {
            blk.title = nextTitle;
            return blk;
          });
          count += 1;
        }
        break;
      }
      case 'resize_block': {
        const target = resolveTargetBlock(act);
        const candidate = String(act.t || act.m || '').trim();
        if (target && ['sm', 'md', 'lg'].includes(candidate)) {
          setBlockSpan(target.id, candidate);
          count += 1;
        }
        break;
      }
      case 'set_priority': {
        const target = resolveTargetBlock(act) || getActiveBlocks()[0] || null;
        const rawP = norm(act.t || act.m || '');
        let prio = '';
        if (['high', 'khan cap', 'gap', 'do', 'cao', 'urgent'].includes(rawP)) prio = 'high';
        else if (['medium', 'quan trong', 'vang', 'trung binh', 'uu tien'].includes(rawP)) prio = 'medium';
        else if (['low', 'thap', 'xanh', 'nhe'].includes(rawP)) prio = 'low';
        else if (['none', 'mac dinh', 'binh thuong', 'trung tinh', 'xoa mau', 'bo mau'].includes(rawP)) prio = 'none';
        if (target && prio) {
          setBlockPriority(target.id, prio);
          count += 1;
        }
        break;
      }
      case 'delete_block': {
        const target = resolveTargetBlock(act);
        if (target && removeBlock(target.id)) count += 1;
        break;
      }
      case 'set_icon': {
        const icon = clampStr(act.pl || act.t, 24, '').trim();
        const target = resolveTargetBlock(act);
        if (icon && target) {
          updateBlock(target.id, (blk) => {
            blk.icon = icon;
            return blk;
          });
          count += 1;
        }
        break;
      }
      case 'update_note': {
        const content = act.it ? act.it.map((s) => String(s)).join('\n') : clampStr(act.t, 10000, '');
        if (!content.trim()) break;
        const target = resolveTargetBlock(act, 'note');
        if (target) {
          const replaceMode = norm(act.m) === 'replace';
          updateBlock(target.id, (blk) => {
            const prev = String(blk.data?.text || '');
            blk.data.text = replaceMode || !prev.trim() ? content.trim() : `${prev.trimEnd()}\n${content.trim()}`;
            return blk;
          });
        } else {
          addBlock('note', { title: 'Sổ ghi chú', icon: '§', data: { text: content.trim() } });
        }
        count += 1;
        break;
      }
      case 'add_todo': {
        const additions = [];
        if (act.t && String(act.t).trim()) additions.push(clampStr(String(act.t), 400, '').trim());
        if (act.it) {
          for (const s of act.it) {
            const v = clampStr(String(s), 400, '').trim();
            if (v) additions.push(v);
          }
        }
        if (additions.length === 0) break;
        const target = resolveTargetBlock(act, 'todo');
        if (target) {
          updateBlock(target.id, (blk) => {
            for (const text of additions) blk.data.items.push({ id: uid('td'), text, done: false });
            return blk;
          });
        } else {
          addBlock('todo', {
            title: 'Danh sách việc',
            icon: '○',
            data: { items: additions.map((text) => ({ id: uid('td'), text, done: false })) }
          });
        }
        count += 1;
        break;
      }
      case 'toggle_todo': {
        const target = resolveTargetBlock(act, 'todo');
        if (target) {
          let changed = false;
          updateBlock(target.id, (blk) => {
            let item = act.m ? blk.data.items.find((x) => x.id === act.m) : null;
            if (!item && (act.m || act.t)) item = findItemByHint(blk.data.items, act.m || act.t, (x) => x.text);
            if (item) {
              item.done = act.d !== undefined && act.d !== null ? Boolean(act.d) : !item.done;
              changed = true;
            }
            return blk;
          });
          if (changed) count += 1;
        }
        break;
      }
      case 'edit_todo': {
        const nextText = clampStr(act.t, 400, '').trim();
        const target = resolveTargetBlock(act, 'todo');
        if (target && nextText) {
          let changed = false;
          updateBlock(target.id, (blk) => {
            let item = act.m ? blk.data.items.find((x) => x.id === act.m) : null;
            if (!item && act.m) item = findItemByHint(blk.data.items, act.m, (x) => x.text);
            if (item) {
              item.text = nextText;
              changed = true;
            }
            return blk;
          });
          if (changed) count += 1;
        }
        break;
      }
      case 'delete_todo': {
        const hint = act.m || act.t;
        const pools = act.id
          ? getActiveBlocks().filter((b) => b.id === act.id && b.type === 'todo')
          : getActiveBlocks().filter((b) => b.type === 'todo');
        for (const target of pools) {
          const item = target.data.items.find((x) => x.id === hint) || findItemByHint(target.data.items, hint, (x) => x.text);
          if (item) {
            updateBlock(target.id, (blk) => {
              blk.data.items = blk.data.items.filter((x) => x.id !== item.id);
              return blk;
            });
            count += 1;
            break;
          }
        }
        break;
      }
      case 'clear_done': {
        const pools = act.id
          ? getActiveBlocks().filter((b) => b.id === act.id && b.type === 'todo')
          : getActiveBlocks().filter((b) => b.type === 'todo');
        for (const target of pools) {
          if (target.data.items.some((x) => x.done)) {
            updateBlock(target.id, (blk) => {
              blk.data.items = blk.data.items.filter((x) => !x.done);
              return blk;
            });
            count += 1;
          }
        }
        break;
      }
      case 'add_schedule': {
        const title = clampStr(act.t, 200, '').trim();
        if (!title) break;
        const todayKey = getLocalDateKey(new Date());
        const time = sanitizeTime(act.tm || '09:00');
        const place = clampStr(act.pl, 120, '').trim();
        const evPayload = {
          date: act.dt || todayKey,
          time,
          title,
          place,
          priority: 'medium'
        };
        if (act.rmin !== undefined && act.rmin !== null && Number.isFinite(Number(act.rmin))) {
          evPayload.remindBeforeMin = clampInt(act.rmin, 30, 0, 40320);
        }
        if (addCalendarEvent(evPayload)) count += 1;
        break;
      }
      case 'update_schedule': {
        const events = Array.isArray(getState().calendarEvents) ? getState().calendarEvents : [];
        const hint = act.m || act.t;
        const mTime = extractTimeFromText(act.m || '');
        const item = (act.id ? events.find((x) => x.id === act.id) : null)
          || (mTime ? events.find((x) => x.time === mTime.time) : null)
          || (hint ? findItemByHint(events, hint, (x) => x.title) : null);
        if (item) {
          const patch = {};
          if (act.tm) patch.time = sanitizeTime(act.tm);
          if (act.dt) patch.date = act.dt;
          if (act.t && String(act.t).trim()) patch.title = clampStr(String(act.t), 200, '').trim();
          if (act.pl) patch.place = clampStr(String(act.pl), 120, '').trim();
          if (act.rmin !== undefined && act.rmin !== null && Number.isFinite(Number(act.rmin))) {
            patch.remindBeforeMin = clampInt(act.rmin, item.remindBeforeMin, 0, 40320);
          }
          if (updateCalendarEvent(item.id, patch)) count += 1;
        }
        break;
      }
      case 'toggle_schedule': {
        const events = Array.isArray(getState().calendarEvents) ? getState().calendarEvents : [];
        const hint = act.m || act.t;
        const item = (act.id ? events.find((x) => x.id === act.id) : null)
          || (hint ? findItemByHint(events, hint, (x) => x.title) : null);
        if (item) {
          const forceDone = act.d !== undefined && act.d !== null ? Boolean(act.d) : undefined;
          if (toggleCalendarEventDone(item.id, forceDone)) count += 1;
        }
        break;
      }
      case 'delete_schedule': {
        const events = Array.isArray(getState().calendarEvents) ? getState().calendarEvents : [];
        const hint = act.m || act.t;
        const tInfo = extractTimeFromText(act.tm || hint);
        const item = (act.id ? events.find((x) => x.id === act.id) : null)
          || (tInfo ? events.find((x) => x.time === tInfo.time) : null)
          || (hint ? findItemByHint(events, hint, (x) => x.title) : null);
        if (item && removeCalendarEvent(item.id)) count += 1;
        break;
      }
      case 'adjust_counter': {
        const target = resolveTargetBlock(act, 'counter');
        if (target) {
          const delta = clampNum(act.n, 0, -1e6, 1e6);
          updateBlock(target.id, (blk) => {
            blk.data = applyGoalDelta(blk.data, delta, { note: act.nt || '' });
            return blk;
          });
          count += 1;
        }
        break;
      }
      case 'set_counter': {
        const target = resolveTargetBlock(act, 'counter');
        if (target) {
          updateBlock(target.id, (blk) => {
            let nextData = blk.data && typeof blk.data === 'object' ? { ...blk.data } : { value: 0, step: 1, target: 0, unit: '' };
            if (act.g !== undefined && act.g !== null && act.g !== '') {
              nextData.target = clampNum(act.g, nextData.target, 0, 1e8);
            }
            const nextUnit = act.u || act.pl;
            if (typeof nextUnit === 'string' && nextUnit.trim()) {
              nextData.unit = clampStr(nextUnit, 32, '').trim();
            }
            if (['once', 'daily', 'weekly', 'monthly'].includes(act.cy)) {
              if (act.cy === 'once') {
                delete nextData.cycle;
                delete nextData.periodKey;
              } else {
                nextData.cycle = act.cy;
              }
            }
            if (act.dl !== undefined && act.dl !== null) {
              const safeDl = sanitizeDateKey(act.dl);
              if (safeDl) nextData.deadline = safeDl;
              else if (act.dl === '') delete nextData.deadline;
            }
            if (act.n !== undefined && act.n !== null && act.n !== '') {
              nextData = setGoalValue(nextData, act.n, {
                note: act.nt || '',
                isReset: Number(act.n) === 0
              });
            }
            blk.data = nextData;
            return blk;
          });
          count += 1;
        }
        break;
      }
      case 'add_link': {
        const safeHref = sanitizeUrl(act.u);
        if (!safeHref) break;
        const label = clampStr(act.t, 140, '').trim() || extractDomain(safeHref);
        const target = resolveTargetBlock(act, 'links');
        if (target) {
          updateBlock(target.id, (blk) => {
            blk.data.items.push({ id: uid('lk'), label, url: safeHref });
            return blk;
          });
        } else {
          addBlock('links', { title: 'Trang web hay dùng', icon: '⌁', data: { items: [{ id: uid('lk'), label, url: safeHref }] } });
        }
        count += 1;
        break;
      }
      case 'delete_link': {
        const hint = act.m || act.t;
        const pools = act.id
          ? getActiveBlocks().filter((b) => b.id === act.id && b.type === 'links')
          : getActiveBlocks().filter((b) => b.type === 'links');
        for (const target of pools) {
          const item = target.data.items.find((x) => x.id === hint)
            || findItemByHint(target.data.items, hint, (x) => `${x.label} ${extractDomain(x.url)}`);
          if (item) {
            updateBlock(target.id, (blk) => {
              blk.data.items = blk.data.items.filter((x) => x.id !== item.id);
              return blk;
            });
            count += 1;
            break;
          }
        }
        break;
      }
      case 'set_theme': {
        const val = String(act.t || '').trim();
        if (val) {
          setTheme(val);
          count += 1;
        }
        break;
      }
      case 'set_layout': {
        const val = String(act.t || act.m || '').trim();
        if (val === 'grid' || val === 'stack') {
          setLayoutMode(val);
          count += 1;
        }
        break;
      }
      case 'set_filter': {
        const val = String(act.t || act.m || 'all').trim();
        if (['all', 'note', 'todo', 'schedule', 'counter', 'links'].includes(val)) {
          setActiveFilter(val);
          count += 1;
        }
        break;
      }
      case 'undo': {
        if (undo()) count += 1;
        break;
      }
      case 'redo': {
        if (redo()) count += 1;
        break;
      }
      default:
        break;
    }
  }

  return count;
}

export async function runAgentCommand(inputText) {
  const raw = String(inputText || '').trim();
  if (!raw) return { reply: '', mode: getAiModeLabel(), executed: 0, tokensUsed: 0 };

  const cfg = getAiConfig();
  const isConnected = Boolean(cfg.proxyUrl || cfg.sessionKey);
  const shortLabel = getModelMeta(cfg.model).shortLabel;
  const forceCloud = /^(?:ai:\s*|\?)/i.test(raw);
  const cleanedPrompt = raw.replace(/^ai:\s*/i, '').trim() || raw;

  // Layer 1: Hybrid Local-First Router (0 tokens for high-confidence Vietnamese commands & Q&A)
  if (!forceCloud) {
    const localPlan = parseOfflineCommand(cleanedPrompt);
    if (!isConnected || (cfg.smartRouting !== false && localPlan.confidence === 'high')) {
      const executed = executeValidatedActions(localPlan.actions);
      return {
        reply: clampStr(localPlan.reply, 360, executed > 0 ? 'Đã thực hiện.' : 'Chưa có thay đổi nào.'),
        mode: isConnected ? `${shortLabel} · 0 tok` : 'Trên máy',
        executed,
        tokensUsed: 0
      };
    }
  }

  // Cloud call via latest Gemini Interactions API (thinking_level: minimal, store: false)
  try {
    const { plan, tokensUsed, cached } = await callRemoteAi(cleanedPrompt, cfg);
    const executed = executeValidatedActions(plan.actions);
    let reply = clampStr(plan.reply, 400, executed > 0 ? 'Đã thực hiện.' : 'Chưa có thay đổi nào.');
    if (executed === 0 && getState().aiPrivacyStrict && looksLikeReadOrEditExisting(cleanedPrompt)) {
      reply += ' (Gợi ý: tắt "Bảo mật tối đa" trong Cài đặt nếu muốn AI đọc các thẻ đang có.)';
    }
    const mode = cfg.proxyUrl
      ? (tokensUsed > 0 ? `Máy chủ AI · ${tokensUsed} tok` : 'Qua máy chủ AI')
      : (cached ? `${shortLabel} · 0 tok` : (tokensUsed > 0 ? `${shortLabel} · ${tokensUsed} tok` : `${shortLabel} · Tiết kiệm`));
    return { reply, mode, executed, tokensUsed };
  } catch (err) {
    const fallback = parseOfflineCommand(cleanedPrompt);
    const executed = executeValidatedActions(fallback.actions);
    return {
      reply: `${err.message} Đã xử lý tạm trên máy: ${fallback.reply}`,
      mode: 'Trên máy',
      executed,
      tokensUsed: 0
    };
  }
}

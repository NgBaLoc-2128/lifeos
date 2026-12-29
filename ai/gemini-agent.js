/* LifeOS v2 AI Command Agent ("Gemini con")
 * - Offline Vietnamese parser runs 100% locally (0 bytes sent out).
 * - Supports pages ("tạo trang ...", "chuyển sang trang ...") and all 5 block types.
 * - Optional Proxy URL / Session API Key stored strictly in sessionStorage (cleared on tab close).
 */
import {
  clampNum,
  clampStr,
  sanitizeHttpsUrl,
  sanitizeTime,
  sanitizeUrl,
  uid
} from '../core/security.js';
import {
  THEMES,
  addBlock,
  addPage,
  getActiveBlocks,
  getState,
  removeBlock,
  selectPage,
  setTheme,
  undo,
  updateBlock
} from '../core/storage.js';

const AI_SESSION_KEY = 'lifeos.ai.session.v1';

const ACTION_SCHEMA_GUIDE = `Chỉ trả về JSON hợp lệ theo cấu trúc:
{
  "reply": "Câu phản hồi tiếng Việt ngắn gọn, tự nhiên",
  "actions": [
    { "type": "create_page", "title": "...", "icon": "◇" },
    { "type": "select_page", "pageId": "..." },
    { "type": "create_block", "blockType": "note|todo|schedule|counter|links", "title": "...", "icon": "§|○|◷|№|⌁", "data": {} },
    { "type": "add_todo", "blockId": "...", "text": "..." },
    { "type": "toggle_todo", "blockId": "...", "match": "...", "done": true },
    { "type": "add_schedule", "blockId": "...", "time": "HH:MM", "title": "...", "place": "" },
    { "type": "adjust_counter", "blockId": "...", "delta": 1 },
    { "type": "add_link", "blockId": "...", "label": "...", "url": "https://..." },
    { "type": "delete_block", "blockId": "..." },
    { "type": "set_icon", "blockId": "...", "icon": "◈" },
    { "type": "set_theme", "theme": "sand-moss|smoke-blue|warm-wood|quiet-stone" },
    { "type": "undo" }
  ]
}`;

export function getAiConfig() {
  try {
    const raw = sessionStorage.getItem(AI_SESSION_KEY);
    if (!raw) return { proxyUrl: '', sessionKey: '', model: 'gemini-2.5-flash' };
    const parsed = JSON.parse(raw);
    return {
      proxyUrl: typeof parsed.proxyUrl === 'string' ? parsed.proxyUrl : '',
      sessionKey: typeof parsed.sessionKey === 'string' ? parsed.sessionKey : '',
      model: typeof parsed.model === 'string' && parsed.model.trim() ? parsed.model.trim() : 'gemini-2.5-flash'
    };
  } catch {
    return { proxyUrl: '', sessionKey: '', model: 'gemini-2.5-flash' };
  }
}

export function saveAiConfig({ proxyUrl = '', sessionKey = '', model = 'gemini-2.5-flash' }) {
  const safeProxy = proxyUrl.trim() ? sanitizeHttpsUrl(proxyUrl.trim()) : '';
  if (proxyUrl.trim() && !safeProxy) {
    throw new Error('Proxy URL phải bắt đầu bằng https:// (hoặc localhost khi thử nghiệm).');
  }
  const clean = {
    proxyUrl: safeProxy || '',
    sessionKey: clampStr(sessionKey.trim(), 200, ''),
    model: clampStr(model.trim(), 60, 'gemini-2.5-flash') || 'gemini-2.5-flash'
  };
  try {
    sessionStorage.setItem(AI_SESSION_KEY, JSON.stringify(clean));
  } catch {}
  return clean;
}

export function clearAiConfig() {
  try {
    sessionStorage.removeItem(AI_SESSION_KEY);
  } catch {}
}

export function getAiModeLabel() {
  const cfg = getAiConfig();
  if (cfg.proxyUrl) return 'Qua máy chủ AI';
  if (cfg.sessionKey) return 'Đã nối AI';
  return 'Trên máy';
}

function norm(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .trim();
}

function findBlockByHint(blocks, hint, preferredType = null) {
  const h = norm(hint);
  if (!h) {
    return preferredType ? blocks.find((b) => b.type === preferredType) || null : null;
  }
  return (
    blocks.find((b) => norm(b.title) === h) ||
    blocks.find((b) => norm(b.title).includes(h) || h.includes(norm(b.title))) ||
    (preferredType ? blocks.find((b) => b.type === preferredType) || null : null)
  );
}

function extractTimeFromText(raw) {
  const m1 = raw.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  if (m1) return { time: sanitizeTime(`${m1[1]}:${m1[2]}`), token: m1[0] };
  const m2 = raw.match(/\b([01]?\d|2[0-3])\s*h\s*([0-5]\d)?\b/i);
  if (m2) return { time: sanitizeTime(`${m2[1]}:${m2[2] || '00'}`), token: m2[0] };
  return null;
}

function parseOfflineCommand(rawText) {
  const text = rawText.trim();
  const n = norm(text);
  const st = getState();
  const blocks = getActiveBlocks(st);

  if (!text) return { reply: 'Bạn hãy nhập một câu lệnh tiếng Việt ngắn.', actions: [] };

  // Undo
  if (/^(hoan tac|undo|khoi phuc|quay lai)\b/.test(n)) {
    return { reply: 'Đã hoàn tác thao tác gần nhất.', actions: [{ type: 'undo' }] };
  }

  // Create page / switch page
  const createPageMatch = text.match(/^(?:tạo|tao|thêm|them|mở|mo)\s+(?:trang|không gian|khong gian)\s+(?:mới\s+|moi\s+)?:?\s*(.+)$/i);
  if (createPageMatch) {
    const title = createPageMatch[1].trim();
    const existing = st.pages.find((p) => norm(p.title) === norm(title));
    if (existing) {
      return {
        reply: `Đã chuyển sang trang "${existing.title}".`,
        actions: [{ type: 'select_page', pageId: existing.id }]
      };
    }
    return {
      reply: `Đã tạo trang mới "${title}".`,
      actions: [{ type: 'create_page', title, icon: '◇' }]
    };
  }

  const switchPageMatch = text.match(/^(?:chuyển|chuyen|qua|về|ve|sang)\s+(?:trang|không gian|khong gian)\s+(.+)$/i);
  if (switchPageMatch) {
    const hint = norm(switchPageMatch[1]);
    const target = st.pages.find((p) => norm(p.title).includes(hint) || hint.includes(norm(p.title)));
    if (target) {
      return {
        reply: `Đã chuyển sang trang "${target.title}".`,
        actions: [{ type: 'select_page', pageId: target.id }]
      };
    }
    return { reply: `Chưa tìm thấy trang "${switchPageMatch[1]}".`, actions: [] };
  }

  // Theme switch
  if (/(theme|bang mau|mau nen|che do|giao dien|doi mau|chuyen sang|sang |toi )/.test(n) ||
      ['cat am', 'xanh khoi', 'dem go', 'xam da'].some((k) => n === k)) {
    if (/(cat am|reu|sand|che do sang|light mode)/.test(n)) {
      return { reply: 'Đã chuyển sang bảng màu Cát ấm & Rêu.', actions: [{ type: 'set_theme', theme: 'sand-moss' }] };
    }
    if (/(xanh khoi|smoke|xanh diu)/.test(n)) {
      return { reply: 'Đã chuyển sang bảng màu Xanh khói dịu.', actions: [{ type: 'set_theme', theme: 'smoke-blue' }] };
    }
    if (/(dem go|go am|warm wood|che do toi|dark mode|ban dem)/.test(n)) {
      return { reply: 'Đã chuyển sang bảng màu Đêm gỗ ấm.', actions: [{ type: 'set_theme', theme: 'warm-wood' }] };
    }
    if (/(xam da|stone|toi gian)/.test(n)) {
      return { reply: 'Đã chuyển sang bảng màu Xám đá tĩnh.', actions: [{ type: 'set_theme', theme: 'quiet-stone' }] };
    }
  }

  // Change icon
  const iconMatch = text.match(/^(?:đổi|doi)\s+(?:icon|biểu tượng|bieu tuong)\s+(.+?)\s+(?:thành|thanh|sang)\s+(\S+)$/i);
  if (iconMatch) {
    const target = findBlockByHint(blocks, iconMatch[1]);
    return target
      ? { reply: `Đã đổi biểu tượng cho thẻ "${target.title}".`, actions: [{ type: 'set_icon', blockId: target.id, icon: iconMatch[2].slice(0, 8) }] }
      : { reply: `Không tìm thấy thẻ nào khớp "${iconMatch[1]}".`, actions: [] };
  }

  // Delete block
  if (/^(xoa|go|bo)\s+(the\s+)?/.test(n)) {
    const targetHint = text.replace(/^(xóa|xoa|gỡ|go|bỏ|bo)\s+(thẻ\s+|the\s+)?/i, '').trim();
    const target = findBlockByHint(blocks, targetHint);
    return target
      ? { reply: `Đã xóa thẻ "${target.title}". Nhấn Hoàn tác nếu lỡ tay.`, actions: [{ type: 'delete_block', blockId: target.id }] }
      : { reply: `Chưa tìm thấy thẻ "${targetHint}" để xóa.`, actions: [] };
  }

  // Toggle todo item done
  if (/^(tick|danh dau|xong|hoan thanh)\s+/.test(n)) {
    const matchText = text.replace(/^(tick|đánh dấu|danh dau|xong|hoàn thành|hoan thanh)\s+(mục\s+|việc\s+|muc\s+|viec\s+)?/i, '').trim();
    for (const blk of blocks.filter((b) => b.type === 'todo')) {
      const item = blk.data.items.find((it) => norm(it.text).includes(norm(matchText)) || norm(matchText).includes(norm(it.text)));
      if (item) {
        return { reply: `Đã hoàn thành "${item.text}".`, actions: [{ type: 'toggle_todo', blockId: blk.id, itemId: item.id, done: true }] };
      }
    }
    return { reply: `Không tìm thấy mục việc khớp "${matchText}".`, actions: [] };
  }

  // Adjust counter (+ / -)
  const incMatch = text.match(/^(tăng|tang|cộng|cong|thêm|them|\+|giảm|giam|trừ|tru|-)\s+(.+)$/i);
  if (incMatch && /(tăng|tang|cộng|cong|giảm|giam|trừ|tru|\+|-)/i.test(incMatch[1])) {
    const isMinus = /^(giảm|giam|trừ|tru|-)$/i.test(incMatch[1]);
    const rest = incMatch[2].trim();
    const numMatch = rest.match(/(\d+(?:[.,]\d+)?)/);
    const amount = numMatch ? Number(numMatch[1].replace(',', '.')) : 1;
    const nameHint = rest.replace(/(\d+(?:[.,]\d+)?)/, '').replace(/\b(vao|vào|cho|don vi|đơn vị)\b/gi, '').trim();
    const counterBlk = findBlockByHint(blocks, nameHint, 'counter');
    if (counterBlk) {
      return {
        reply: `Đã ${isMinus ? 'giảm' : 'tăng'} ${Math.abs(amount)} cho "${counterBlk.title}".`,
        actions: [{ type: 'adjust_counter', blockId: counterBlk.id, delta: isMinus ? -Math.abs(amount) : Math.abs(amount) }]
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
          actions: [{ type: 'add_link', blockId: existingLinks.id, label, url: safeUrl }]
        };
      }
      return {
        reply: 'Đã tạo thẻ Trang web hay dùng mới.',
        actions: [{
          type: 'create_block',
          blockType: 'links',
          title: 'Trang web hay dùng',
          icon: '⌁',
          data: { items: [{ id: uid('lk'), label, url: safeUrl }] }
        }]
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
        blockType: 'counter',
        title,
        icon: '№',
        span: 'sm',
        data: { value: 0, step: 1, target, unit }
      }]
    };
  }

  // Schedule creation / slot addition
  const timeInfo = extractTimeFromText(text);
  if (timeInfo && (/(thoi gian bieu|lich|moc gio|nhac|gio|luc|tao|them)/.test(n) || /^\d{1,2}[:h]/i.test(text))) {
    const cleanedTitle = text
      .replace(/^(?:(?:tạo|tao|thêm|them|đặt|dat)\s+)?(?:thẻ\s+|the\s+)?(?:thời gian biểu|thoi gian bieu|mốc giờ|moc gio|lịch|lich|nhắc|nhac)\s*:?\s*/i, '')
      .replace(timeInfo.token, '')
      .replace(/^\s*(?:lúc|luc|vào|vao|[-:,])\s*/i, '')
      .replace(/\s{2,}/g, ' ')
      .trim() || 'Lịch mới';
    const existingSched = blocks.find((b) => b.type === 'schedule');
    if (existingSched && !/^(tạo|tao)\s+(thẻ|the)/i.test(text)) {
      return {
        reply: `Đã thêm lịch ${timeInfo.time} vào "${existingSched.title}".`,
        actions: [{ type: 'add_schedule', blockId: existingSched.id, time: timeInfo.time, title: cleanedTitle, place: '' }]
      };
    }
    return {
      reply: `Đã tạo Thời gian biểu với lịch lúc ${timeInfo.time}.`,
      actions: [{
        type: 'create_block',
        blockType: 'schedule',
        title: 'Thời gian biểu',
        icon: '◷',
        data: { items: [{ id: uid('sc'), time: timeInfo.time, title: cleanedTitle, place: '' }] }
      }]
    };
  }

  // Todo list creation or add item
  if (/(danh sach viec|viec can lam|viec|todo|checklist|danh sach|can lam)/.test(n)) {
    const rawBody = text
      .replace(/^(?:(?:tạo|tao|thêm|them|lập|lap)\s+)?(?:thẻ\s+|the\s+)?(?:danh sách việc|danh sach viec|danh sách\s+|danh sach\s+)?(?:việc cần làm|viec can lam|việc|viec|todo|checklist|cần làm|can lam)\s*:?\s*/i, '')
      .trim();

    if (/^(them|thêm)\s+(viec|việc|muc|mục)\s+/i.test(text) && rawBody && !rawBody.includes(',') && !rawBody.includes(';')) {
      const existingTodo = blocks.find((b) => b.type === 'todo');
      if (existingTodo) {
        return {
          reply: `Đã thêm "${rawBody}" vào "${existingTodo.title}".`,
          actions: [{ type: 'add_todo', blockId: existingTodo.id, text: rawBody }]
        };
      }
    }

    const parts = rawBody ? rawBody.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean) : [];
    return {
      reply: parts.length > 0 ? `Đã tạo Danh sách việc (${parts.length} việc).` : 'Đã tạo Danh sách việc trống.',
      actions: [{
        type: 'create_block',
        blockType: 'todo',
        title: 'Danh sách việc',
        icon: '○',
        data: { items: parts.map((p) => ({ id: uid('td'), text: p, done: false })) }
      }]
    };
  }

  // Note creation
  if (/(so ghi chu|ghi chu|note|luu y|viet)/.test(n)) {
    const body = text
      .replace(/^(?:(?:tạo|tao|thêm|them|viết|viet|lưu|luu)\s+)?(?:thẻ\s+|the\s+)?(?:sổ ghi chú|so ghi chu|ghi chú|ghi chu|note|lưu ý|luu y)\s*:?\s*/i, '')
      .trim();
    return {
      reply: 'Đã tạo Sổ ghi chú mới.',
      actions: [{
        type: 'create_block',
        blockType: 'note',
        title: 'Sổ ghi chú',
        icon: '§',
        data: { text: body }
      }]
    };
  }

  return {
    reply: 'Đã lưu vào một thẻ Sổ ghi chú nhanh (chạy trên máy).',
    actions: [{
      type: 'create_block',
      blockType: 'note',
      title: 'Sổ ghi chú',
      icon: '§',
      data: { text }
    }]
  };
}

function buildMinimalContext(state) {
  if (state.aiPrivacyStrict) {
    return {
      privacy: 'strict',
      currentTheme: state.theme,
      note: 'Người dùng bật chế độ riêng tư tối đa; nội dung thẻ hiện có được giữ kín trên thiết bị.'
    };
  }
  const activeBlocks = getActiveBlocks(state);
  return {
    privacy: 'standard',
    currentTheme: state.theme,
    pages: state.pages.slice(0, 20).map((p) => ({ id: p.id, title: p.title })),
    blocks: activeBlocks.slice(0, 40).map((b) => ({
      id: b.id,
      type: b.type,
      title: b.title,
      items: Array.isArray(b.data?.items)
        ? b.data.items.slice(0, 20).map((it) => it.text || it.title || it.label || '').filter(Boolean)
        : undefined
    }))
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

async function callRemoteAi(promptText, cfg) {
  const state = getState();
  const context = buildMinimalContext(state);
  const systemInstruction = `Bạn là "Gemini con", trợ lý tiếng Việt cho ứng dụng không gian làm việc tối giản LifeOS.\n${ACTION_SCHEMA_GUIDE}`;

  if (cfg.proxyUrl) {
    const safeProxy = sanitizeHttpsUrl(cfg.proxyUrl);
    if (!safeProxy) throw new Error('Proxy URL không hợp lệ.');
    const res = await fetch(safeProxy, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: promptText, context, schema: ACTION_SCHEMA_GUIDE })
    });
    if (!res.ok) throw new Error(`Proxy trả về lỗi HTTP ${res.status}.`);
    const data = await res.json();
    if (data && typeof data === 'object' && Array.isArray(data.actions)) return data;
    if (typeof data?.text === 'string') return extractJsonObject(data.text);
    throw new Error('Dữ liệu từ Proxy không đúng định dạng.');
  }

  const model = encodeURIComponent(cfg.model || 'gemini-2.5-flash');
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': cfg.sessionKey
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents: [{ role: 'user', parts: [{ text: `Ngữ cảnh: ${JSON.stringify(context)}\nLệnh: ${promptText}` }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.2 }
    })
  });
  if (!res.ok) throw new Error(`Gemini API trả về lỗi HTTP ${res.status}.`);
  const payload = await res.json();
  return extractJsonObject(payload?.candidates?.[0]?.content?.parts?.[0]?.text || '');
}

function executeValidatedActions(actions) {
  if (!Array.isArray(actions)) return 0;
  let count = 0;

  for (const act of actions.slice(0, 12)) {
    if (!act || typeof act !== 'object') continue;
    switch (act.type) {
      case 'create_page': {
        const title = clampStr(act.title, 80, '').trim() || 'Trang mới';
        addPage(title, clampStr(act.icon, 24, '◇').trim() || '◇');
        count += 1;
        break;
      }
      case 'select_page': {
        if (selectPage(act.pageId)) count += 1;
        break;
      }
      case 'create_block': {
        const type = ['note', 'todo', 'schedule', 'counter', 'links'].includes(act.blockType) ? act.blockType : null;
        if (!type) break;
        addBlock(type, {
          title: clampStr(act.title, 100, ''),
          icon: clampStr(act.icon, 24, ''),
          span: ['sm', 'md', 'lg'].includes(act.span) ? act.span : undefined,
          data: act.data
        });
        count += 1;
        break;
      }
      case 'add_todo': {
        const text = clampStr(act.text, 400, '').trim();
        const target = getActiveBlocks().find((b) => b.id === act.blockId && b.type === 'todo');
        if (text && target) {
          updateBlock(target.id, (blk) => {
            blk.data.items.push({ id: uid('td'), text, done: false });
            return blk;
          });
          count += 1;
        }
        break;
      }
      case 'toggle_todo': {
        const target = getActiveBlocks().find((b) => b.id === act.blockId && b.type === 'todo');
        if (target) {
          updateBlock(target.id, (blk) => {
            let item = act.itemId ? blk.data.items.find((x) => x.id === act.itemId) : null;
            if (!item && act.match) {
              const m = norm(act.match);
              item = blk.data.items.find((x) => norm(x.text).includes(m));
            }
            if (item) item.done = act.done !== undefined ? Boolean(act.done) : !item.done;
            return blk;
          });
          count += 1;
        }
        break;
      }
      case 'add_schedule': {
        const title = clampStr(act.title, 300, '').trim();
        const target = getActiveBlocks().find((b) => b.id === act.blockId && b.type === 'schedule');
        if (title && target) {
          updateBlock(target.id, (blk) => {
            blk.data.items.push({
              id: uid('sc'),
              time: sanitizeTime(act.time),
              title,
              place: clampStr(act.place, 160, '').trim()
            });
            blk.data.items.sort((a, b) => a.time.localeCompare(b.time));
            return blk;
          });
          count += 1;
        }
        break;
      }
      case 'adjust_counter': {
        const target = getActiveBlocks().find((b) => b.id === act.blockId && b.type === 'counter');
        if (target) {
          const delta = clampNum(act.delta, 0, -1e6, 1e6);
          updateBlock(target.id, (blk) => {
            blk.data.value = clampNum(Number((blk.data.value + delta).toFixed(4)), 0, -1e8, 1e8);
            return blk;
          });
          count += 1;
        }
        break;
      }
      case 'add_link': {
        const safeHref = sanitizeUrl(act.url);
        const target = getActiveBlocks().find((b) => b.id === act.blockId && b.type === 'links');
        if (safeHref && target) {
          updateBlock(target.id, (blk) => {
            blk.data.items.push({
              id: uid('lk'),
              label: clampStr(act.label, 140, '').trim(),
              url: safeHref
            });
            return blk;
          });
          count += 1;
        }
        break;
      }
      case 'delete_block': {
        if (removeBlock(act.blockId)) count += 1;
        break;
      }
      case 'set_icon': {
        const icon = clampStr(act.icon, 24, '').trim();
        const target = getActiveBlocks().find((b) => b.id === act.blockId);
        if (icon && target) {
          updateBlock(target.id, (blk) => {
            blk.icon = icon;
            return blk;
          });
          count += 1;
        }
        break;
      }
      case 'set_theme': {
        if (THEMES.some((t) => t.id === act.theme)) {
          setTheme(act.theme);
          count += 1;
        }
        break;
      }
      case 'undo': {
        if (undo()) count += 1;
        break;
      }
      default:
        break;
    }
  }

  return count;
}

export async function runAgentCommand(inputText) {
  const text = String(inputText || '').trim();
  if (!text) return { reply: '', mode: getAiModeLabel(), executed: 0 };

  const cfg = getAiConfig();
  let plan;
  let mode = 'Trên máy';

  if (cfg.proxyUrl || cfg.sessionKey) {
    try {
      plan = await callRemoteAi(text, cfg);
      mode = cfg.proxyUrl ? 'Qua máy chủ AI' : 'Đã nối AI';
    } catch (err) {
      const fallback = parseOfflineCommand(text);
      const executed = executeValidatedActions(fallback.actions);
      return {
        reply: `${err.message} Đã chuyển sang xử lý trên máy: ${fallback.reply}`,
        mode: 'Trên máy',
        executed
      };
    }
  } else {
    plan = parseOfflineCommand(text);
  }

  const executed = executeValidatedActions(plan?.actions || []);
  const reply = clampStr(plan?.reply, 300, executed > 0 ? 'Đã thực hiện.' : 'Chưa có thay đổi nào.');
  return { reply, mode, executed };
}

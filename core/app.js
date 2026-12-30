/* LifeOS v2 App Shell — Craft × Things 3 × Apple UI */
import {
  clearNode,
  decryptBackupData,
  el,
  encryptBackupData,
  sanitizeWorkspaceState,
  wipeDeviceData
} from './security.js';
import {
  closeActivePopover,
  createIconNode,
  createUiIcon,
  openIconPicker,
  openMenuPopover
} from './icons.js';
import {
  THEMES,
  addBlock,
  addPage,
  canUndo,
  getActiveBlocks,
  getActiveFilter,
  getActivePage,
  getState,
  removeBlock,
  removePage,
  replaceWorkspace,
  resetWorkspaceEmpty,
  resolveEffectiveTheme,
  selectPage,
  setActiveFilter,
  setLayoutMode,
  setTheme,
  subscribe,
  toggleSidebar,
  undo,
  updatePageMeta,
  updateSettings
} from './storage.js';
import { WIDGET_META, createCardElement } from '../widgets/registry.js';
import {
  GEMINI_MODELS,
  clearAiConfig,
  getAiConfig,
  getAiModeLabel,
  runAgentCommand,
  saveAiConfig
} from '../ai/gemini-agent.js';

const rootEl = document.getElementById('app');
const overlayRoot = document.getElementById('overlay-root');
const toastRoot = document.getElementById('toast-root');

let clockTimer = null;
let aiReplyTimer = null;
let currentReply = null;
let isLocked = false;
let mobileDrawerOpen = false;
let shellBuilt = false;

// Stable DOM references to avoid losing focus while typing
let shellEl = null;
let sbPagesHost = null;
let sbLensHost = null;
let sbSwatchHost = null;
let crumbTitleNode = null;
let layoutGridBtn = null;
let layoutStackBtn = null;
let scrollHost = null;
let pageHost = null;
let heroDateNode = null;
let aiModeNode = null;
let aiReplyHost = null;
let aiInputEl = null;
let aiSendBtn = null;
let privacyOverlay = null;

const LENS_ITEMS = [
  { key: 'all', label: 'Tất cả thẻ', glyph: '◈' },
  { key: 'note', label: 'Sổ ghi chú', glyph: '§' },
  { key: 'todo', label: 'Danh sách việc', glyph: '○' },
  { key: 'schedule', label: 'Thời gian biểu', glyph: '◷' },
  { key: 'counter', label: 'Theo dõi mục tiêu', glyph: '№' },
  { key: 'links', label: 'Trang web hay dùng', glyph: '⌁' }
];

function isMobileViewport() {
  return window.innerWidth <= 860;
}

function getVietnameseGreeting(date = new Date()) {
  const hour = date.getHours();
  if (hour >= 5 && hour < 12) return 'Chào buổi sáng';
  if (hour >= 12 && hour < 18) return 'Chào buổi chiều';
  return 'Chào buổi tối';
}

function formatVietnameseDateClock(date = new Date()) {
  const days = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  return `${getVietnameseGreeting(date)} · ${days[date.getDay()]}, ${dd} Tháng ${mm}`;
}

function buildTodayGlancePills(blocks, now = new Date()) {
  if (!Array.isArray(blocks) || blocks.length === 0) return [];
  const pills = [];

  // 1. Todo count pill (strictly from real user items)
  let totalTodos = 0;
  let doneTodos = 0;
  for (const blk of blocks) {
    if (blk.type === 'todo' && Array.isArray(blk.data?.items)) {
      totalTodos += blk.data.items.length;
      doneTodos += blk.data.items.filter((it) => it.done).length;
    }
  }
  if (totalTodos > 0) {
    const remaining = totalTodos - doneTodos;
    pills.push({
      iconNode: createUiIcon('checkCircle'),
      text: remaining === 0 ? `Đã xong hết ${totalTodos} việc` : `Còn ${remaining} việc cần làm`,
      accent: remaining === 0,
      filterKey: 'todo'
    });
  }

  // 2. Next schedule slot pill
  const schedItems = [];
  for (const blk of blocks) {
    if (blk.type === 'schedule' && Array.isArray(blk.data?.items)) {
      for (const it of blk.data.items) {
        if (it && it.title) schedItems.push(it);
      }
    }
  }
  if (schedItems.length > 0) {
    schedItems.sort((a, b) => String(a.time || '').localeCompare(String(b.time || '')));
    const nowHHMM = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const nextItem = schedItems.find((it) => String(it.time || '') >= nowHHMM);
    pills.push({
      iconNode: createIconNode('svg:clock'),
      text: nextItem
        ? `Tiếp theo ${nextItem.time} · ${nextItem.title}`
        : `Hôm nay có ${schedItems.length} lịch`,
      accent: Boolean(nextItem),
      filterKey: 'schedule'
    });
  }

  // 3. Primary goal tracker pill
  const counters = blocks.filter((b) => b.type === 'counter' && b.data);
  const featuredCounter = counters.find((c) => Number(c.data.target) > 0) || counters.find((c) => Number(c.data.value) !== 0);
  if (featuredCounter) {
    const { value = 0, target = 0, unit = '' } = featuredCounter.data;
    const unitSuffix = unit ? ` ${unit}` : '';
    const ratio = target > 0 ? `${value}/${target}${unitSuffix}` : `${value}${unitSuffix}`;
    pills.push({
      iconNode: createIconNode('svg:book'),
      text: `${featuredCounter.title} ${ratio}`,
      accent: target > 0 && value >= target,
      filterKey: 'counter'
    });
  }

  return pills;
}

function applyThemeToDocument(st) {
  const effective = resolveEffectiveTheme(st);
  document.documentElement.setAttribute('data-theme', effective);
  const themeObj = THEMES.find((t) => t.id === effective) || THEMES[0];
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', themeObj.canvas);
}

function showToast(message, actionLabel = null, onAction = null, duration = 5000) {
  clearNode(toastRoot);
  const children = [el('span', { text: message })];
  if (actionLabel && typeof onAction === 'function') {
    children.push(
      el('button', {
        type: 'button',
        className: 'lo-toast-action',
        text: actionLabel,
        onClick: () => {
          onAction();
          clearNode(toastRoot);
        }
      })
    );
  }
  const toast = el('div', { className: 'lo-toast', role: 'status' }, children);
  toastRoot.appendChild(toast);
  setTimeout(() => {
    if (toastRoot.contains(toast)) toast.remove();
  }, duration);
}

function handleDeleteBlock(blockId) {
  const removed = removeBlock(blockId);
  if (removed) showToast(`Đã xóa "${removed.title}"`, 'Hoàn tác', () => undo());
}

function handleDeletePage(pageId) {
  const st = getState();
  if (st.pages.length <= 1) {
    showToast('Cần giữ lại ít nhất 1 trang.');
    return;
  }
  const removed = removePage(pageId);
  if (removed) showToast(`Đã xóa trang "${removed.title}"`, 'Hoàn tác', () => undo());
}

function syncSidebarClasses(st) {
  if (!shellEl) return;
  shellEl.classList.toggle('is-sidebar-collapsed', Boolean(st.sidebarCollapsed));
  shellEl.classList.toggle('is-mobile-drawer-open', mobileDrawerOpen);
}

function handleToggleSidebar() {
  if (isMobileViewport()) {
    mobileDrawerOpen = !mobileDrawerOpen;
    syncSidebarClasses(getState());
  } else {
    toggleSidebar();
    syncSidebarClasses(getState());
  }
}

function closeMobileDrawer() {
  if (mobileDrawerOpen) {
    mobileDrawerOpen = false;
    syncSidebarClasses(getState());
  }
}

function renderAiReply() {
  if (!aiReplyHost) return;
  clearNode(aiReplyHost);
  if (!currentReply) return;
  aiReplyHost.appendChild(
    el('div', { className: 'lo-ai-reply', role: 'status' }, [
      el('div', { className: 'lo-ai-reply-text' }, [
        el('span', { className: 'lo-ai-reply-glyph', text: '✦', 'aria-hidden': 'true' }),
        el('span', { text: currentReply })
      ]),
      el('button', {
        type: 'button',
        className: 'lo-ghost-btn lo-ghost-icon',
        style: { width: '24px', height: '24px' },
        'aria-label': 'Đóng phản hồi',
        onClick: () => {
          currentReply = null;
          renderAiReply();
        }
      }, [createUiIcon('close')])
    ])
  );
}

function setAiReply(msg) {
  currentReply = msg;
  renderAiReply();
  if (aiReplyTimer) clearTimeout(aiReplyTimer);
  if (msg) {
    aiReplyTimer = setTimeout(() => {
      currentReply = null;
      renderAiReply();
    }, 6000);
  }
}

function closeModal() {
  clearNode(overlayRoot);
}

function openModalShell(title, bodyContent) {
  closeActivePopover();
  clearNode(overlayRoot);
  const backdrop = el('div', {
    className: 'lo-modal-backdrop',
    onClick: (e) => {
      if (e.target === backdrop) closeModal();
    }
  }, [
    el('div', { className: 'lo-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, [
      el('header', { className: 'lo-modal-head' }, [
        el('h2', { className: 'lo-modal-title', text: title }),
        el('button', {
          type: 'button',
          className: 'lo-ghost-btn lo-ghost-icon',
          'aria-label': 'Đóng',
          onClick: closeModal
        }, [createUiIcon('close')])
      ]),
      el('div', { className: 'lo-modal-body' }, Array.isArray(bodyContent) ? bodyContent : [bodyContent])
    ])
  ]);
  overlayRoot.appendChild(backdrop);
}

function openAddBlockMenu(anchorEl) {
  openMenuPopover(
    anchorEl,
    [
      { type: 'label', label: 'Chọn loại thẻ muốn tạo' },
      ...WIDGET_META.map((m) => ({
        label: m.name,
        icon: m.glyph,
        onClick: () => addBlock(m.type)
      }))
    ],
    { align: 'end', ariaLabel: 'Tạo thẻ mới' }
  );
}

function openCommandPalette() {
  closeActivePopover();
  clearNode(overlayRoot);

  const st = getState();
  const blocks = getActiveBlocks(st);
  const baseCommands = [
    ...WIDGET_META.map((m) => ({
      glyph: m.glyph,
      label: `Tạo ${m.name}`,
      group: 'Tạo thẻ',
      run: () => addBlock(m.type)
    })),
    {
      glyph: '◇',
      label: 'Tạo trang mới',
      group: 'Trang của tôi',
      run: () => addPage('Trang mới', '◇')
    },
    ...st.pages.map((p) => ({
      glyph: p.icon && !p.icon.startsWith('svg:') ? p.icon : '◇',
      label: `Mở trang: ${p.title}`,
      group: 'Trang của tôi',
      run: () => {
        selectPage(p.id);
        closeMobileDrawer();
      }
    })),
    ...THEMES.map((t) => ({
      glyph: t.mode === 'dark' ? '☾' : '☀',
      label: `Chế độ ${t.name}`,
      group: 'Giao diện',
      run: () => setTheme(t.id)
    })),
    ...blocks.map((b) => ({
      glyph: b.icon && !b.icon.startsWith('svg:') ? b.icon : '◇',
      label: `Đi tới: ${b.title}`,
      group: 'Thẻ đang có',
      run: () => {
        const card = pageHost?.querySelector(`[data-block-id="${b.id}"]`);
        if (card) {
          card.scrollIntoView({ behavior: 'smooth', block: 'center' });
          const inp = card.querySelector('textarea, input.lo-card-title');
          if (inp) inp.focus();
        }
      }
    })),
    {
      glyph: '◧',
      label: 'Đóng / Mở thanh bên (Ctrl+\\)',
      group: 'Bố cục',
      run: handleToggleSidebar
    },
    {
      glyph: '↶',
      label: 'Hoàn tác thao tác gần nhất',
      group: 'Khác',
      run: () => {
        if (!undo()) showToast('Không có thao tác nào để hoàn tác.');
      }
    },
    {
      glyph: '⌘',
      label: 'Khóa màn hình (Alt+L)',
      group: 'Bảo mật',
      run: () => togglePrivacyLock(true)
    },
    {
      glyph: '⚙',
      label: 'Mở Cài đặt & Sao lưu',
      group: 'Khác',
      run: openSettingsModal
    }
  ];

  const searchInput = el('input', {
    type: 'text',
    className: 'lo-palette-input',
    placeholder: 'Tìm nhanh thẻ, trang, lệnh hoặc đổi Ngày / Đêm...',
    'aria-label': 'Tìm nhanh'
  });

  const listEl = el('div', { className: 'lo-palette-list' });
  let selectedIdx = 0;
  let filtered = baseCommands;

  const renderList = () => {
    clearNode(listEl);
    const q = searchInput.value.trim().toLowerCase();
    filtered = q
      ? baseCommands.filter((c) => `${c.label} ${c.group}`.toLowerCase().includes(q))
      : baseCommands;
    if (selectedIdx >= filtered.length) selectedIdx = 0;
    if (filtered.length === 0) {
      listEl.appendChild(el('div', { className: 'lo-subtle-empty', style: { padding: '14px' }, text: 'Không tìm thấy lệnh phù hợp.' }));
      return;
    }
    filtered.forEach((cmd, idx) => {
      listEl.appendChild(
        el('button', {
          type: 'button',
          className: `lo-palette-item${idx === selectedIdx ? ' is-selected' : ''}`,
          onClick: () => {
            closeModal();
            cmd.run();
          }
        }, [
          el('span', { className: 'lo-palette-left' }, [
            el('span', { className: 'lo-palette-icon', text: cmd.glyph, 'aria-hidden': 'true' }),
            el('span', { text: cmd.label })
          ]),
          el('span', { className: 'lo-palette-group', text: cmd.group })
        ])
      );
    });
  };

  searchInput.addEventListener('input', () => {
    selectedIdx = 0;
    renderList();
  });
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && filtered.length > 0) {
      e.preventDefault();
      selectedIdx = (selectedIdx + 1) % filtered.length;
      renderList();
    } else if (e.key === 'ArrowUp' && filtered.length > 0) {
      e.preventDefault();
      selectedIdx = (selectedIdx - 1 + filtered.length) % filtered.length;
      renderList();
    } else if (e.key === 'Enter' && filtered[selectedIdx]) {
      e.preventDefault();
      const chosen = filtered[selectedIdx];
      closeModal();
      chosen.run();
    }
  });

  const backdrop = el('div', {
    className: 'lo-modal-backdrop',
    onClick: (e) => {
      if (e.target === backdrop) closeModal();
    }
  }, [
    el('div', { className: 'lo-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Tìm nhanh' }, [
      el('div', { className: 'lo-palette-search' }, [
        createUiIcon('search'),
        searchInput,
        el('span', { className: 'lo-kbd', text: 'Esc' })
      ]),
      listEl
    ])
  ]);

  overlayRoot.appendChild(backdrop);
  renderList();
  requestAnimationFrame(() => searchInput.focus());
}

function triggerDownloadJson(obj, filename) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function openSettingsModal() {
  const st = getState();
  const aiCfg = getAiConfig();
  const effectiveNow = resolveEffectiveTheme(st);

  const dayModeBtn = el('button', {
    type: 'button',
    className: `lo-btn lo-btn-soft${effectiveNow === 'sand-moss' ? ' is-selected-mode' : ''}`,
    onClick: () => {
      setTheme('sand-moss');
      dayModeBtn.classList.add('is-selected-mode');
      nightModeBtn.classList.remove('is-selected-mode');
      autoNightToggle.classList.remove('is-on');
      autoNightToggle.setAttribute('aria-checked', 'false');
    }
  }, [createUiIcon('sun'), el('span', { text: 'Ban ngày' })]);

  const nightModeBtn = el('button', {
    type: 'button',
    className: `lo-btn lo-btn-soft${effectiveNow === 'warm-wood' ? ' is-selected-mode' : ''}`,
    onClick: () => {
      setTheme('warm-wood');
      nightModeBtn.classList.add('is-selected-mode');
      dayModeBtn.classList.remove('is-selected-mode');
      autoNightToggle.classList.remove('is-on');
      autoNightToggle.setAttribute('aria-checked', 'false');
    }
  }, [createUiIcon('moon'), el('span', { text: 'Ban đêm' })]);

  const autoNightToggle = el('button', {
    type: 'button',
    className: `lo-toggle${st.autoNight ? ' is-on' : ''}`,
    role: 'switch',
    'aria-checked': st.autoNight ? 'true' : 'false',
    'aria-label': 'Tự chuyển chế độ Ngày và Đêm theo giờ',
    onClick: () => {
      const next = !getState().autoNight;
      updateSettings({ autoNight: next });
      autoNightToggle.classList.toggle('is-on', next);
      autoNightToggle.setAttribute('aria-checked', next ? 'true' : 'false');
      const eff = resolveEffectiveTheme(getState());
      dayModeBtn.classList.toggle('is-selected-mode', eff === 'sand-moss');
      nightModeBtn.classList.toggle('is-selected-mode', eff === 'warm-wood');
    }
  });

  const strictToggle = el('button', {
    type: 'button',
    className: `lo-toggle${st.aiPrivacyStrict ? ' is-on' : ''}`,
    role: 'switch',
    'aria-checked': st.aiPrivacyStrict ? 'true' : 'false',
    'aria-label': 'Chế độ riêng tư tối đa cho Gemini con',
    onClick: () => {
      const next = !getState().aiPrivacyStrict;
      updateSettings({ aiPrivacyStrict: next }, { render: false });
      strictToggle.classList.toggle('is-on', next);
      strictToggle.setAttribute('aria-checked', next ? 'true' : 'false');
    }
  });

  const modelSelect = el('select', {
    className: 'lo-input',
    'aria-label': 'Mô hình Gemini',
    onChange: () => {
      try {
        saveAiConfig({ model: modelSelect.value });
        const label = getAiModeLabel();
        if (aiModeNode) aiModeNode.textContent = label;
        aiStatusNote.style.color = 'var(--lo-accent)';
        aiStatusNote.textContent = `Đã đổi sang mô hình: ${modelSelect.options[modelSelect.selectedIndex]?.text || modelSelect.value}.`;
      } catch (err) {
        aiStatusNote.style.color = 'var(--lo-danger)';
        aiStatusNote.textContent = err.message;
      }
    }
  }, GEMINI_MODELS.map((m) =>
    el('option', {
      value: m.id,
      text: m.label,
      selected: aiCfg.model === m.id
    })
  ));

  let currentSmartRouting = aiCfg.smartRouting !== false;
  const smartRoutingToggle = el('button', {
    type: 'button',
    className: `lo-toggle${currentSmartRouting ? ' is-on' : ''}`,
    role: 'switch',
    'aria-checked': currentSmartRouting ? 'true' : 'false',
    'aria-label': 'Tiết kiệm token thông minh cho Gemini con',
    onClick: () => {
      currentSmartRouting = !currentSmartRouting;
      saveAiConfig({ smartRouting: currentSmartRouting });
      smartRoutingToggle.classList.toggle('is-on', currentSmartRouting);
      smartRoutingToggle.setAttribute('aria-checked', currentSmartRouting ? 'true' : 'false');
    }
  });

  const proxyInput = el('input', {
    type: 'url',
    className: 'lo-input',
    placeholder: 'https://your-proxy.example/gemini',
    value: aiCfg.proxyUrl,
    autocomplete: 'off'
  });

  const keyInput = el('input', {
    type: 'password',
    className: 'lo-input',
    placeholder: 'Chỉ giữ trong tab đang mở (tự xóa khi đóng)',
    value: aiCfg.sessionKey,
    autocomplete: 'off'
  });

  const aiStatusNote = el('div', { className: 'lo-section-desc', text: `Chế độ hiện tại: ${getAiModeLabel()}.` });

  const backupPassInput = el('input', {
    type: 'password',
    className: 'lo-input',
    placeholder: 'Nhập mật khẩu bảo vệ (tối thiểu 4 ký tự)',
    autocomplete: 'new-password'
  });
  const backupStatus = el('div', { className: 'lo-section-desc' });

  const fileInput = el('input', {
    type: 'file',
    accept: '.json,application/json',
    hidden: true,
    onChange: async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      fileInput.value = '';
      try {
        const parsed = JSON.parse(await file.text());
        let dataToImport = parsed;
        if (parsed && parsed.format === 'lifeos-backup-encrypted') {
          if (!backupPassInput.value) {
            backupStatus.style.color = 'var(--lo-danger)';
            backupStatus.textContent = 'Nhập mật khẩu vào ô trên trước khi mở tệp sao lưu đã mã hóa.';
            return;
          }
          dataToImport = await decryptBackupData(parsed, backupPassInput.value);
        }
        replaceWorkspace(sanitizeWorkspaceState(dataToImport));
        backupStatus.style.color = 'var(--lo-accent)';
        backupStatus.textContent = 'Đã nhập dữ liệu an toàn.';
        showToast('Đã khôi phục dữ liệu từ tệp sao lưu.');
      } catch (err) {
        backupStatus.style.color = 'var(--lo-danger)';
        backupStatus.textContent = err.message || 'Không thể đọc tệp JSON này.';
      }
    }
  });

  const dangerConfirmWrap = el('div', { className: 'lo-btn-row', hidden: true });
  const wipeInitBtn = el('button', {
    type: 'button',
    className: 'lo-btn lo-btn-danger',
    text: 'Xóa toàn bộ dữ liệu trên máy này',
    onClick: () => {
      wipeInitBtn.hidden = true;
      dangerConfirmWrap.hidden = false;
    }
  });
  dangerConfirmWrap.appendChild(el('button', {
    type: 'button',
    className: 'lo-btn lo-btn-danger',
    text: 'Xác nhận xóa vĩnh viễn',
    onClick: async () => {
      clearAiConfig();
      await wipeDeviceData();
      resetWorkspaceEmpty();
      if (aiModeNode) aiModeNode.textContent = getAiModeLabel();
      closeModal();
      showToast('Đã xóa sạch toàn bộ dữ liệu trên máy này.');
    }
  }));
  dangerConfirmWrap.appendChild(el('button', {
    type: 'button',
    className: 'lo-btn lo-btn-soft',
    text: 'Hủy',
    onClick: () => {
      dangerConfirmWrap.hidden = true;
      wipeInitBtn.hidden = false;
    }
  }));

  openModalShell('Cài đặt & Sao lưu', [
    el('section', { className: 'lo-section' }, [
      el('div', { className: 'lo-section-title', text: 'Chế độ Ngày & Đêm' }),
      el('div', { className: 'lo-btn-row' }, [dayModeBtn, nightModeBtn]),
      el('div', { className: 'lo-field-row' }, [
        el('div', null, [
          el('div', { className: 'lo-label', text: 'Tự chuyển sang chế độ Đêm (19:00–06:00)' }),
          el('div', { className: 'lo-section-desc', text: 'Ban ngày dùng nền sáng ấm, buổi tối tự chuyển sang nền tối dịu mắt.' })
        ]),
        autoNightToggle
      ])
    ]),
    el('section', { className: 'lo-section' }, [
      el('div', { className: 'lo-section-title', text: 'Trợ lý "Gemini con" & Quyền riêng tư' }),
      el('div', { className: 'lo-security-note', text: 'Mặc định chạy ngay trên máy (không gửi dữ liệu ra mạng). Khóa kết nối tạm chỉ giữ trong tab đang mở và tự xóa khi đóng trình duyệt.' }),
      el('div', { className: 'lo-field-row' }, [
        el('div', null, [
          el('div', { className: 'lo-label', text: 'Bảo mật tối đa khi dùng trợ lý' }),
          el('div', { className: 'lo-section-desc', text: 'Không gửi kèm nội dung các thẻ đang có lên mạng.' })
        ]),
        strictToggle
      ]),
      el('div', { className: 'lo-field-stack' }, [
        el('label', { className: 'lo-label', text: 'Mô hình Gemini' }),
        modelSelect
      ]),
      el('div', { className: 'lo-field-row' }, [
        el('div', null, [
          el('div', { className: 'lo-label', text: 'Tiết kiệm token thông minh' }),
          el('div', { className: 'lo-section-desc', text: 'Lệnh quen thuộc chạy ngay trên máy (0 token); câu phức tạp mới gọi Gemini ở mức suy luận tối giản (minimal).' })
        ]),
        smartRoutingToggle
      ]),
      el('div', { className: 'lo-field-stack' }, [el('label', { className: 'lo-label', text: 'Địa chỉ máy chủ AI trung gian (Khuyến nghị — không lộ khóa)' }), proxyInput]),
      el('div', { className: 'lo-field-stack' }, [el('label', { className: 'lo-label', text: 'Hoặc mã API tạm thời (tự xóa khi đóng tab)' }), keyInput]),
      el('div', { className: 'lo-btn-row' }, [
        el('button', {
          type: 'button',
          className: 'lo-btn lo-btn-primary',
          text: 'Lưu cho phiên này',
          onClick: () => {
            try {
              saveAiConfig({
                proxyUrl: proxyInput.value,
                sessionKey: keyInput.value,
                model: modelSelect.value,
                smartRouting: currentSmartRouting
              });
              const label = getAiModeLabel();
              aiStatusNote.style.color = 'var(--lo-accent)';
              aiStatusNote.textContent = `Đã lưu cho tab hiện tại: ${label}.`;
              if (aiModeNode) aiModeNode.textContent = label;
            } catch (err) {
              aiStatusNote.style.color = 'var(--lo-danger)';
              aiStatusNote.textContent = err.message;
            }
          }
        }),
        el('button', {
          type: 'button',
          className: 'lo-btn lo-btn-soft',
          text: 'Gỡ kết nối AI',
          onClick: () => {
            clearAiConfig();
            proxyInput.value = '';
            keyInput.value = '';
            aiStatusNote.style.color = '';
            aiStatusNote.textContent = 'Đã gỡ kết nối. Trợ lý đang chạy trên máy.';
            if (aiModeNode) aiModeNode.textContent = getAiModeLabel();
          }
        })
      ]),
      aiStatusNote
    ]),
    el('section', { className: 'lo-section' }, [
      el('div', { className: 'lo-section-title', text: 'Sao lưu & Khôi phục dữ liệu' }),
      el('div', { className: 'lo-section-desc', text: 'Tệp có mật khẩu được mã hóa an toàn ngay trên trình duyệt trước khi tải về máy.' }),
      el('div', { className: 'lo-field-stack' }, [el('label', { className: 'lo-label', text: 'Mật khẩu bảo vệ bản sao lưu' }), backupPassInput]),
      el('div', { className: 'lo-btn-row' }, [
        el('button', {
          type: 'button',
          className: 'lo-btn lo-btn-soft',
          text: 'Tải bản sao lưu có mật khẩu',
          onClick: async () => {
            try {
              const env = await encryptBackupData(getState(), backupPassInput.value);
              triggerDownloadJson(env, `lifeos-encrypted-${new Date().toISOString().slice(0, 10)}.json`);
              backupStatus.style.color = 'var(--lo-accent)';
              backupStatus.textContent = 'Đã tải bản sao lưu có mật khẩu.';
            } catch (err) {
              backupStatus.style.color = 'var(--lo-danger)';
              backupStatus.textContent = err.message;
            }
          }
        }),
        el('button', {
          type: 'button',
          className: 'lo-btn lo-btn-soft',
          text: 'Tải bản sao lưu thường',
          onClick: () => {
            triggerDownloadJson(getState(), `lifeos-backup-${new Date().toISOString().slice(0, 10)}.json`);
            backupStatus.style.color = 'var(--lo-ink-secondary)';
            backupStatus.textContent = 'Đã tải bản sao lưu thường (hãy cất giữ riêng tư).';
          }
        }),
        el('button', {
          type: 'button',
          className: 'lo-btn lo-btn-soft',
          text: 'Khôi phục từ tệp sao lưu',
          onClick: () => fileInput.click()
        }),
        fileInput
      ]),
      backupStatus
    ]),
    el('section', { className: 'lo-section' }, [
      el('div', { className: 'lo-section-title', text: 'Khi dùng máy lạ' }),
      el('div', { className: 'lo-section-desc', text: 'Xóa sạch mọi trang, thẻ và bộ nhớ tạm để đưa giao diện về khung trống ban đầu.' }),
      el('div', { className: 'lo-btn-row' }, [wipeInitBtn, dangerConfirmWrap])
    ])
  ]);
}

function togglePrivacyLock(forceState) {
  isLocked = typeof forceState === 'boolean' ? forceState : !isLocked;
  if (isLocked) {
    closeActivePopover();
    closeModal();
    if (!privacyOverlay) {
      privacyOverlay = el('div', { className: 'lo-privacy-shield', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Màn hình đang khóa' }, [
        el('div', { className: 'lo-privacy-glyph', text: '◇', 'aria-hidden': 'true' }),
        el('div', { className: 'lo-privacy-title', text: 'Màn hình đang được khóa tạm' }),
        el('div', { className: 'lo-privacy-sub', text: 'Nội dung của bạn được ẩn đi khi rời bàn. Bấm nút bên dưới hoặc nhấn Alt+L để mở lại.' }),
        el('button', {
          type: 'button',
          className: 'lo-btn lo-btn-primary',
          text: 'Mở khóa màn hình',
          onClick: () => togglePrivacyLock(false)
        })
      ]);
      document.body.appendChild(privacyOverlay);
    }
    privacyOverlay.hidden = false;
  } else if (privacyOverlay) {
    privacyOverlay.hidden = true;
  }
}

function renderSidebar(st) {
  const activePage = getActivePage(st);
  const activeFilter = getActiveFilter();
  const blocks = activePage?.blocks || [];

  // Pages list
  clearNode(sbPagesHost);
  for (const p of st.pages) {
    const isActive = p.id === activePage.id;
    const moreBtn = el('button', {
      type: 'button',
      className: 'lo-sb-row-more',
      title: 'Tùy chọn trang',
      'aria-label': `Tùy chọn cho trang ${p.title}`,
      onClick: (e) => {
        e.stopPropagation();
        openMenuPopover(moreBtn, [
          {
            label: 'Đổi biểu tượng...',
            icon: p.icon || '◇',
            onClick: () => openIconPicker(moreBtn, p.icon, (k) => updatePageMeta(p.id, { icon: k }))
          },
          {
            label: 'Xóa trang',
            icon: 'ui:trash',
            danger: true,
            disabled: st.pages.length <= 1,
            onClick: () => handleDeletePage(p.id)
          }
        ], { align: 'auto' });
      }
    }, [createUiIcon('more')]);

    const wrap = el('div', { className: `lo-sb-page-wrap${isActive ? ' is-active' : ''}` }, [
      el('button', {
        type: 'button',
        className: 'lo-sb-item lo-sb-page-btn',
        onClick: () => {
          selectPage(p.id);
          closeMobileDrawer();
        }
      }, [
        el('span', { className: 'lo-sb-icon' }, [createIconNode(p.icon)]),
        el('span', { className: 'lo-sb-text', text: p.title }),
        p.blocks.length > 0 ? el('span', { className: 'lo-sb-count', text: String(p.blocks.length) }) : null
      ]),
      moreBtn
    ]);
    sbPagesHost.appendChild(wrap);
  }

  // Lens filters scoped to active page
  clearNode(sbLensHost);
  for (const lens of LENS_ITEMS) {
    const count = lens.key === 'all'
      ? blocks.length
      : blocks.filter((b) => b.type === lens.key).length;

    sbLensHost.appendChild(
      el('button', {
        type: 'button',
        className: `lo-sb-item${activeFilter === lens.key ? ' is-active' : ''}`,
        onClick: () => {
          setActiveFilter(lens.key);
          closeMobileDrawer();
        }
      }, [
        el('span', { className: 'lo-sb-icon', text: lens.glyph, 'aria-hidden': 'true' }),
        el('span', { className: 'lo-sb-text', text: lens.label }),
        el('span', { className: 'lo-sb-count', text: String(count) })
      ])
    );
  }

  // Day / Night (Sun & Moon) segmented switcher
  const effective = resolveEffectiveTheme(st);
  clearNode(sbSwatchHost);
  for (const t of THEMES) {
    const isActive = effective === t.id;
    const modeBtn = el('button', {
      type: 'button',
      className: `lo-mode-btn${isActive ? ' is-active' : ''}`,
      title: `Chế độ ${t.name}`,
      'aria-label': `Chuyển sang chế độ ${t.name}`,
      'aria-pressed': isActive ? 'true' : 'false',
      onClick: () => setTheme(t.id)
    }, [
      createUiIcon(t.icon || (t.mode === 'dark' ? 'moon' : 'sun')),
      el('span', { text: t.shortLabel || t.name })
    ]);
    sbSwatchHost.appendChild(modeBtn);
  }
}

function buildAppShell() {
  const st = getState();

  sbPagesHost = el('div', { className: 'lo-sb-group' });
  sbLensHost = el('div', { className: 'lo-sb-group' });
  sbSwatchHost = el('div', { className: 'lo-mode-seg', role: 'group', 'aria-label': 'Chế độ Ngày và Đêm' });

  const sidebar = el('aside', { className: 'lo-sidebar', 'aria-label': 'Thanh điều hướng' }, [
    el('div', { className: 'lo-sb-brand' }, [
      el('div', { className: 'lo-sb-mark' }, [
        el('span', { className: 'lo-sb-diamond', text: '◈', 'aria-hidden': 'true' }),
        el('span', { text: 'LifeOS' })
      ]),
      el('button', {
        type: 'button',
        className: 'lo-ghost-btn lo-ghost-icon lo-sb-close-mobile',
        'aria-label': 'Đóng thanh bên',
        onClick: closeMobileDrawer
      }, [createUiIcon('close')])
    ]),
    el('div', { className: 'lo-sb-scroll' }, [
      el('div', null, [
        el('div', { className: 'lo-sb-head' }, [
          el('span', { className: 'lo-sb-label', text: 'Trang của tôi' }),
          el('button', {
            type: 'button',
            className: 'lo-sb-mini-add',
            title: 'Tạo trang mới',
            'aria-label': 'Tạo trang mới',
            onClick: () => {
              addPage('Trang mới', '◇');
              closeMobileDrawer();
            }
          }, [createUiIcon('plus')])
        ]),
        sbPagesHost
      ]),
      el('div', null, [
        el('div', { className: 'lo-sb-head' }, [
          el('span', { className: 'lo-sb-label', text: 'Lọc theo loại' })
        ]),
        sbLensHost
      ])
    ]),
    el('div', { className: 'lo-sb-foot' }, [
      el('div', { className: 'lo-swatch-bar' }, [
        el('span', { className: 'lo-swatch-title', text: 'Giao diện' }),
        sbSwatchHost
      ]),
      el('div', { className: 'lo-sb-foot-actions' }, [
        el('button', {
          type: 'button',
          className: 'lo-sb-foot-btn',
          title: 'Khóa màn hình (Alt+L)',
          onClick: () => {
            closeMobileDrawer();
            togglePrivacyLock(true);
          }
        }, [createUiIcon('lock'), el('span', { text: 'Khóa màn hình' })]),
        el('button', {
          type: 'button',
          className: 'lo-sb-foot-btn',
          title: 'Cài đặt & Sao lưu',
          onClick: () => {
            closeMobileDrawer();
            openSettingsModal();
          }
        }, [createUiIcon('settings'), el('span', { text: 'Cài đặt' })])
      ])
    ])
  ]);

  const backdrop = el('div', { className: 'lo-sidebar-backdrop', onClick: closeMobileDrawer });

  crumbTitleNode = el('span', { className: 'lo-crumb-cur' });
  layoutGridBtn = el('button', {
    type: 'button',
    className: 'lo-seg-btn',
    title: 'Chia 2 cột',
    'aria-label': 'Chia 2 cột',
    onClick: () => setLayoutMode('grid')
  }, [createUiIcon('grid')]);
  layoutStackBtn = el('button', {
    type: 'button',
    className: 'lo-seg-btn',
    title: 'Xếp 1 cột dọc',
    'aria-label': 'Xếp 1 cột dọc',
    onClick: () => setLayoutMode('stack')
  }, [createUiIcon('stack')]);

  const addBlockBtn = el('button', {
    type: 'button',
    className: 'lo-ghost-btn lo-ghost-add',
    onClick: () => openAddBlockMenu(addBlockBtn)
  }, [createUiIcon('plus'), el('span', { text: 'Tạo thẻ' })]);

  const topbar = el('header', { className: 'lo-topbar' }, [
    el('div', { className: 'lo-topbar-left' }, [
      el('button', {
        type: 'button',
        className: 'lo-ghost-btn lo-ghost-icon',
        title: 'Đóng / Mở thanh bên (Ctrl+\\)',
        'aria-label': 'Đóng hoặc mở thanh bên',
        onClick: handleToggleSidebar
      }, [createUiIcon('sidebar')]),
      el('div', { className: 'lo-crumb' }, [
        el('span', { className: 'lo-crumb-root', text: 'Trang của tôi' }),
        el('span', { className: 'lo-crumb-sep', text: '/', 'aria-hidden': 'true' }),
        crumbTitleNode
      ])
    ]),
    el('nav', { className: 'lo-topbar-right', 'aria-label': 'Công cụ trang' }, [
      el('div', { className: 'lo-seg lo-hide-sm', role: 'group', 'aria-label': 'Bố cục hiển thị' }, [
        layoutGridBtn,
        layoutStackBtn
      ]),
      addBlockBtn,
      el('button', {
        type: 'button',
        className: 'lo-ghost-btn',
        title: 'Tìm nhanh (Ctrl+K)',
        'aria-label': 'Tìm nhanh',
        onClick: openCommandPalette
      }, [
        createUiIcon('search'),
        el('span', { className: 'lo-hide-sm', text: 'Tìm nhanh' }),
        el('span', { className: 'lo-kbd lo-hide-sm', text: 'Ctrl+K' })
      ])
    ])
  ]);

  pageHost = el('main', { className: 'lo-page' });
  scrollHost = el('div', { className: 'lo-scroll' }, [pageHost]);

  // Spotlight-style Gemini con Pill scoped inside elevated sheet
  aiInputEl = el('input', {
    type: 'text',
    className: 'lo-ai-input',
    placeholder: 'Nhắn lệnh cho Gemini con (sửa việc, dời lịch, tóm tắt, lập kế hoạch...)...',
    'aria-label': 'Ô nhập yêu cầu trợ lý'
  });
  aiSendBtn = el('button', {
    type: 'submit',
    className: 'lo-ai-send',
    'aria-label': 'Gửi lệnh',
    title: 'Thực hiện lệnh'
  }, [createUiIcon('arrowUp')]);

  aiInputEl.addEventListener('input', () => {
    aiSendBtn.classList.toggle('is-ready', aiInputEl.value.trim().length > 0);
  });

  aiModeNode = el('span', { className: 'lo-ai-mode', text: getAiModeLabel() });
  aiReplyHost = el('div', { style: { width: '100%', display: 'flex', justifyContent: 'center' } });

  const aiForm = el('form', {
    className: 'lo-ai-bar',
    onSubmit: async (e) => {
      e.preventDefault();
      const cmd = aiInputEl.value.trim();
      if (!cmd) return;
      aiInputEl.value = '';
      aiSendBtn.classList.remove('is-ready');
      aiInputEl.disabled = true;
      try {
        const res = await runAgentCommand(cmd);
        if (aiModeNode) aiModeNode.textContent = res.mode;
        setAiReply(res.reply);
      } catch (err) {
        setAiReply(err.message || 'Không thể xử lý lệnh.');
      } finally {
        aiInputEl.disabled = false;
        aiInputEl.focus();
      }
    }
  }, [
    el('span', { className: 'lo-ai-mark', text: '✦', 'aria-hidden': 'true' }),
    aiInputEl,
    aiModeNode,
    aiSendBtn
  ]);

  const dock = el('div', { className: 'lo-dock' }, [aiReplyHost, aiForm]);
  const sheet = el('section', { className: 'lo-sheet', 'aria-label': 'Trang làm việc' }, [topbar, scrollHost, dock]);

  shellEl = el('div', { className: 'lo-shell' }, [backdrop, sidebar, sheet]);
  clearNode(rootEl);
  rootEl.appendChild(shellEl);
  syncSidebarClasses(st);
  shellBuilt = true;
}

function renderPage(st, meta = {}) {
  const page = getActivePage(st);
  const filter = getActiveFilter();
  const visibleBlocks = filter === 'all'
    ? page.blocks
    : page.blocks.filter((b) => b.type === filter);
  const staggerAll = !meta.reason || ['select-page', 'add-page', 'filter', 'layout', 'replace', 'reset'].includes(meta.reason);

  if (crumbTitleNode) crumbTitleNode.textContent = page.title;
  if (layoutGridBtn) layoutGridBtn.classList.toggle('is-active', st.layoutMode !== 'stack');
  if (layoutStackBtn) layoutStackBtn.classList.toggle('is-active', st.layoutMode === 'stack');

  clearNode(pageHost);

  // Editorial "Today" Glance Hero
  const pageIconBtn = el('button', {
    type: 'button',
    className: 'lo-page-icon-btn',
    title: 'Đổi biểu tượng trang',
    'aria-label': 'Đổi biểu tượng trang',
    onClick: () => openIconPicker(pageIconBtn, page.icon, (k) => updatePageMeta(page.id, { icon: k }))
  }, [createIconNode(page.icon)]);

  const pageTitleInput = el('input', {
    type: 'text',
    className: 'lo-page-title-input',
    value: page.title,
    spellcheck: 'false',
    'aria-label': 'Tiêu đề trang',
    placeholder: 'Tiêu đề trang'
  });

  pageTitleInput.addEventListener('input', () => {
    const val = pageTitleInput.value;
    if (crumbTitleNode) crumbTitleNode.textContent = val || 'Trang mới';
    updatePageMeta(page.id, { title: val }, { render: false });
    const activeSbText = sbPagesHost?.querySelector('.lo-sb-page-wrap.is-active .lo-sb-text');
    if (activeSbText) activeSbText.textContent = val || 'Trang mới';
  });

  pageTitleInput.addEventListener('blur', () => {
    if (!pageTitleInput.value.trim()) {
      pageTitleInput.value = 'Trang mới';
      updatePageMeta(page.id, { title: 'Trang mới' }, { render: true });
    }
  });

  heroDateNode = el('span', { text: formatVietnameseDateClock() });
  const heroPillsNode = el('div', { className: 'lo-hero-pills', 'aria-label': 'Tóm tắt nhanh hôm nay' });
  const hero = el('div', { className: 'lo-hero' }, [
    el('div', { className: 'lo-hero-meta' }, [
      el('h1', { className: 'sr-only', text: `LifeOS — ${page.title}` }),
      heroDateNode
    ]),
    el('div', { className: 'lo-hero-row' }, [pageIconBtn, pageTitleInput]),
    heroPillsNode
  ]);
  pageHost.appendChild(hero);
  syncHeroPills(st);

  if (filter !== 'all') {
    const lensObj = LENS_ITEMS.find((l) => l.key === filter);
    pageHost.appendChild(
      el('div', { className: 'lo-filter-banner' }, [
        el('span', { text: `Đang lọc theo: ${lensObj?.label || filter} (${visibleBlocks.length})` }),
        el('button', {
          type: 'button',
          className: 'lo-composer-submit',
          text: 'Hiện tất cả',
          onClick: () => setActiveFilter('all')
        })
      ])
    );
  }

  // Empty state (elevated tool tiles, staggered on page open)
  if (visibleBlocks.length === 0) {
    const isFiltered = filter !== 'all';
    pageHost.appendChild(
      el('section', { className: 'lo-empty', 'aria-label': 'Trang đang trống' }, [
        el('p', {
          className: 'lo-empty-lead',
          text: isFiltered
            ? 'Trang này chưa có thẻ nào thuộc loại đang lọc.'
            : 'Trang này đang trống. Bấm chọn một công cụ bên dưới để tạo thẻ đầu tiên, hoặc gõ yêu cầu vào ô trợ lý ở cuối màn hình.'
        }),
        el('div', { className: 'lo-empty-list' },
          (isFiltered ? WIDGET_META.filter((m) => m.type === filter) : WIDGET_META).map((m, idx) => {
            const tile = el('button', {
              type: 'button',
              className: `lo-empty-row${staggerAll ? ' is-stagger-in' : ''}`,
              onClick: () => addBlock(m.type)
            }, [
              el('span', { className: 'lo-empty-row-glyph', text: m.glyph, 'aria-hidden': 'true' }),
              el('div', { className: 'lo-empty-row-main' }, [
                el('div', { className: 'lo-empty-row-name', text: m.name }),
                el('div', { className: 'lo-empty-row-desc', text: m.desc })
              ]),
              el('span', { className: 'lo-empty-row-plus', text: '+ Tạo thẻ', 'aria-hidden': 'true' })
            ]);
            if (staggerAll) tile.style.setProperty('--stagger-i', String(Math.min(idx, 8)));
            return tile;
          })
        )
      ])
    );
  } else {
    const grid = el('div', { className: `lo-grid${st.layoutMode === 'stack' ? ' is-stack' : ''}` });
    visibleBlocks.forEach((blk, idx) => {
      const card = createCardElement(blk, { onDelete: handleDeleteBlock });
      if (!card) return;
      if (staggerAll) {
        card.classList.add('is-stagger-in');
        card.style.setProperty('--stagger-i', String(Math.min(idx, 8)));
      } else if (meta.reason === 'add-block' && meta.focusBlockId === blk.id) {
        card.classList.add('is-stagger-in');
        card.style.setProperty('--stagger-i', '0');
      }
      grid.appendChild(card);
    });
    pageHost.appendChild(grid);
  }

  if (meta.focusPageTitle) {
    requestAnimationFrame(() => {
      pageTitleInput.focus();
      pageTitleInput.select();
    });
  } else if (meta.focusBlockId) {
    requestAnimationFrame(() => {
      const card = pageHost.querySelector(`[data-block-id="${meta.focusBlockId}"]`);
      const target = card?.querySelector('textarea, input.lo-card-title');
      if (target) target.focus();
    });
  }
}

function syncHeroPills(st = getState()) {
  const host = pageHost?.querySelector('.lo-hero-pills');
  if (!host) return;
  const page = getActivePage(st);
  const filter = getActiveFilter();
  const glancePills = buildTodayGlancePills(page?.blocks || []);
  clearNode(host);
  host.hidden = glancePills.length === 0;
  for (const p of glancePills) {
    host.appendChild(
      el('button', {
        type: 'button',
        className: `lo-hero-pill${p.accent ? ' is-accent' : ''}`,
        title: 'Bấm để lọc nhanh',
        onClick: () => setActiveFilter(filter === p.filterKey ? 'all' : p.filterKey)
      }, [
        p.iconNode,
        el('span', { className: 'lo-hero-pill-text', text: p.text })
      ])
    );
  }
}

function render(st, meta = { render: true }) {
  applyThemeToDocument(st);
  if (!shellBuilt) buildAppShell();
  syncSidebarClasses(st);
  renderSidebar(st);
  if (meta.render !== false) renderPage(st, meta);
  else syncHeroPills(st);
}

function bindGlobalShortcuts() {
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (overlayRoot.firstChild) closeModal();
      else openCommandPalette();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key === '\\') {
      e.preventDefault();
      handleToggleSidebar();
      return;
    }
    if (e.altKey && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      togglePrivacyLock();
      return;
    }
    if (e.key === 'Escape') {
      closeActivePopover();
      closeModal();
      closeMobileDrawer();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (canUndo()) {
        e.preventDefault();
        undo();
        showToast('Đã hoàn tác thao tác gần nhất.');
      }
    }
  });
}

function startClock() {
  const tick = () => {
    if (heroDateNode) heroDateNode.textContent = formatVietnameseDateClock();
    applyThemeToDocument(getState());
  };
  if (clockTimer) clearInterval(clockTimer);
  clockTimer = setInterval(tick, 30000);
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator && window.location.protocol !== 'file:') {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }
}

subscribe(render);
bindGlobalShortcuts();
render(getState(), { render: true });
startClock();
registerServiceWorker();

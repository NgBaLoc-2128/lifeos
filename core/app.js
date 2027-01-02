/* LifeOS v2 App Shell — Craft × Things 3 × Apple UI */
import {
  clearNode,
  decryptBackupData,
  el,
  encryptBackupData,
  sanitizeOwnerName,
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
  canUndo,
  getActiveBlocks,
  getActiveFilter,
  getActivePage,
  getState,
  removeBlock,
  removeCalendarEvent,
  replaceWorkspace,
  resetWorkspaceEmpty,
  resolveEffectiveTheme,
  rolloverGoalBlocks,
  setActiveFilter,
  setLayoutMode,
  setTheme,
  subscribe,
  toggleBoardCollapsed,
  toggleCalendarCollapsed,
  toggleCalendarEventDone,
  toggleSidebar,
  undo,
  updateCalendarEvent,
  updatePageMeta,
  updateSettings
} from './storage.js';
import { computeGoalStats, formatGoalNum } from './goal-tracker.js';
import {
  createMonthlyCalendarElement,
  focusCalendarDate,
  startReminderEngine,
  toDateKey
} from './calendar-widget.js';
import {
  clearCustomClientId,
  createGsiButton,
  deleteEventFromGoogleCalendar,
  formatMinutesVi,
  getAccessToken,
  getGcalStatusSnapshot,
  loadGoogleCalendarConfig,
  revokeAccessToken,
  saveCustomClientId,
  stopEventNotificationsOnGoogleCalendar,
  subscribeGcal,
  syncEventToGoogleCalendar
} from './google-calendar.js';
import { createNoteBoardElement, openStickyNoteModal } from './note-board.js';
import { pruneOrphanAttachmentBlobs } from './note-attachments.js';
import { isWelcomeIntroActive, mountWelcomeIntro } from './welcome-intro.js';
import { WIDGET_META, createCardElement } from '../widgets/registry.js';
import {
  GEMINI_MODELS,
  clearAiConfig,
  getAiConfig,
  getAiModeLabel,
  runAgentCommand,
  saveAiConfig
} from '../ai/gemini-agent.js';
import {
  changeSyncPassphrase,
  deleteCloudVault,
  getSyncSnapshot,
  initCloudSync,
  lockCloudSession,
  signInWithGoogle,
  signOutCloud,
  subscribeSync,
  switchToAutoSync,
  syncNow,
  unlockAndEnableSync
} from './cloud-sync.js';

const rootEl = document.getElementById('app');
const overlayRoot = document.getElementById('overlay-root');
const toastRoot = document.getElementById('toast-root');

let clockTimer = null;
let aiReplyTimer = null;
let currentReply = null;
let isLocked = false;
let mobileDrawerOpen = false;
let shellBuilt = false;
let syncModalCleanup = null;
let gcalModalCleanup = null;
let localSavePromptShown = false;

// Stable DOM references to avoid losing focus while typing
let shellEl = null;
let sbPagesHost = null;
let sbLensHost = null;
let sbSwatchHost = null;
let crumbTitleNode = null;
let layoutGridBtn = null;
let layoutStackBtn = null;
let syncChipBtn = null;
let syncChipDot = null;
let syncChipText = null;
let syncChipIconHost = null;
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
  { key: 'schedule', label: 'Lịch & Thời gian biểu', glyph: '◷' },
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

function buildTodayGlancePills(st, now = new Date()) {
  const blocks = getActiveBlocks(st);
  const events = Array.isArray(st?.calendarEvents) ? st.calendarEvents : [];
  const pills = [];

  // 1. Todo count pill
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

  // 2. Integrated Calendar & Schedule pill
  const todayKey = toDateKey(now);
  const pendingToday = events
    .filter((ev) => ev.date === todayKey && !ev.done)
    .sort((a, b) => String(a.time || '').localeCompare(String(b.time || '')));
  if (pendingToday.length > 0) {
    const nowHHMM = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const overdueCount = pendingToday.filter((it) => String(it.time || '') < nowHHMM).length;
    const nextItem = pendingToday.find((it) => String(it.time || '') >= nowHHMM) || pendingToday[0];
    pills.push({
      iconNode: createIconNode('svg:clock'),
      text: overdueCount > 0
        ? `${overdueCount} lịch đến hạn · ${nextItem.title}`
        : `Tiếp theo ${nextItem.time} · ${nextItem.title}`,
      accent: true,
      filterKey: 'schedule'
    });
  }

  // 3. Primary goal tracker pill
  const counters = blocks.filter((b) => b.type === 'counter' && b.data);
  const featuredCounter = counters.find((c) => Number(c.data.target) > 0) || counters.find((c) => Number(c.data.value) !== 0);
  if (featuredCounter) {
    const stats = computeGoalStats(featuredCounter.data);
    const unitSuffix = stats.data.unit ? ` ${stats.data.unit}` : '';
    const ratio = stats.target > 0
      ? `${formatGoalNum(stats.effectiveValue)}/${formatGoalNum(stats.target)}${unitSuffix}`
      : `${formatGoalNum(stats.effectiveValue)}${unitSuffix}`;
    const streakSuffix = stats.currentStreak >= 2 ? ` · ${stats.currentStreak} ${stats.streakUnit}` : '';
    pills.push({
      iconNode: createIconNode('svg:book'),
      text: `${featuredCounter.title} ${ratio}${streakSuffix}`,
      accent: stats.isCompleted,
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
  if (syncModalCleanup) {
    syncModalCleanup();
    syncModalCleanup = null;
  }
  if (gcalModalCleanup) {
    gcalModalCleanup();
    gcalModalCleanup = null;
  }
  clearNode(overlayRoot);
}

function openModalShell(title, bodyContent) {
  if (syncModalCleanup) {
    syncModalCleanup();
    syncModalCleanup = null;
  }
  if (gcalModalCleanup) {
    gcalModalCleanup();
    gcalModalCleanup = null;
  }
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

function openNoteById(blockId) {
  openStickyNoteModal(blockId, {
    onBeforeOpen: closeModal,
    onDeleteNote: handleDeleteBlock,
    onToast: (msg) => showToast(msg),
    onClosed: () => render(getState(), { render: true, reason: 'note-board-refresh' })
  });
}

function createAndOpenStickyNote() {
  const blk = addBlock('note');
  if (blk) {
    if (getState().boardCollapsed) toggleBoardCollapsed(false);
    openNoteById(blk.id);
  }
}

function openAddBlockMenu(anchorEl) {
  openMenuPopover(
    anchorEl,
    [
      { type: 'label', label: 'Chọn loại thẻ muốn tạo' },
      ...WIDGET_META.map((m) => ({
        label: m.name,
        icon: m.glyph,
        onClick: () => (m.type === 'note' ? createAndOpenStickyNote() : addBlock(m.type))
      }))
    ],
    { align: 'end', ariaLabel: 'Tạo thẻ mới' }
  );
}

function openCommandPalette() {
  closeModal();
  closeActivePopover();
  clearNode(overlayRoot);

  const st = getState();
  const blocks = getActiveBlocks(st);
  const baseCommands = [
    {
      glyph: '§',
      label: 'Dán giấy note mới lên bảng',
      group: 'Tạo thẻ',
      run: createAndOpenStickyNote
    },
    ...WIDGET_META.filter((m) => m.type !== 'note').map((m) => ({
      glyph: m.glyph,
      label: `Tạo ${m.name}`,
      group: 'Tạo thẻ',
      run: () => addBlock(m.type)
    })),
    {
      glyph: '◷',
      label: 'Cài đặt Thông báo & Google Calendar',
      group: 'Lịch & Nhắc nhở',
      run: openGoogleCalendarModal
    },
    {
      glyph: '◷',
      label: 'Mở Lịch & Thời gian biểu',
      group: 'Lịch & Nhắc nhở',
      run: () => {
        if (getState().calendarCollapsed) toggleCalendarCollapsed(false);
        setActiveFilter('schedule');
      }
    },
    ...THEMES.map((t) => ({
      glyph: t.mode === 'dark' ? '☾' : '☀',
      label: `Chế độ ${t.name}`,
      group: 'Giao diện',
      run: () => setTheme(t.id)
    })),
    ...blocks.map((b) => ({
      glyph: b.icon && !b.icon.startsWith('svg:') ? b.icon : '◇',
      label: b.type === 'note' ? `Mở giấy note: ${b.title}` : `Đi tới: ${b.title}`,
      group: 'Thẻ đang có',
      run: () => {
        if (b.type === 'note') {
          openNoteById(b.id);
          return;
        }
        const card = pageHost?.querySelector(`[data-block-id="${b.id}"]`);
        if (card) {
          card.scrollIntoView({ behavior: 'smooth', block: 'center' });
          const inp = card.querySelector('textarea, input.lo-card-title');
          if (inp) inp.focus();
        }
      }
    })),
    {
      glyph: '✦',
      label: 'Mở màn hình chào (Intro)',
      group: 'Giao diện',
      run: showWelcomeIntro
    },
    {
      glyph: '◫',
      label: 'Mở / Thu gọn Bảng ghi chú',
      group: 'Bố cục',
      run: () => toggleBoardCollapsed()
    },
    {
      glyph: '◷',
      label: 'Mở / Thu gọn Lịch & Thời gian biểu',
      group: 'Bố cục',
      run: () => toggleCalendarCollapsed()
    },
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
      glyph: '☁',
      label: 'Đồng bộ đa thiết bị (Mã hóa đầu cuối)',
      group: 'Bảo mật',
      run: openCloudSyncModal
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
    placeholder: 'Tìm nhanh thẻ, lịch, lệnh hoặc đổi Ngày / Đêm...',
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

function formatSyncTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function getSyncChipInfo(snap) {
  switch (snap?.status) {
    case 'synced':
      return {
        label: 'Tự đồng bộ',
        dotClass: 'is-synced',
        icon: 'cloudCheck',
        title: snap.lastSyncedAt
          ? `Tự động đồng bộ lúc ${formatSyncTime(snap.lastSyncedAt)} · laptop ↔ điện thoại`
          : 'Tự động đồng bộ thời gian thực laptop ↔ điện thoại'
      };
    case 'syncing':
      return {
        label: 'Đang đồng bộ…',
        dotClass: 'is-syncing',
        icon: 'cloud',
        title: 'Đang mã hóa và tự động đồng bộ dữ liệu'
      };
    case 'locked':
      return {
        label: 'Mở khóa',
        dotClass: 'is-locked',
        icon: 'lock',
        title: 'Đã đăng nhập — bấm để nhập khóa đồng bộ riêng'
      };
    case 'error':
      return {
        label: 'Lỗi đồng bộ',
        dotClass: 'is-error',
        icon: 'cloud',
        title: snap.lastError || 'Có lỗi khi đồng bộ'
      };
    case 'offline':
      return {
        label: 'Ngoại tuyến',
        dotClass: 'is-offline',
        icon: 'cloud',
        title: 'Mất kết nối mạng — sẽ tự đồng bộ khi có mạng lại'
      };
    case 'unavailable':
      return {
        label: 'Chỉ lưu trên máy',
        dotClass: '',
        icon: 'cloud',
        title: 'Chế độ lưu riêng trên thiết bị'
      };
    default:
      return {
        label: 'Đồng bộ',
        dotClass: '',
        icon: 'cloud',
        title: 'Đăng nhập Google 1 lần để tự động đồng bộ laptop & điện thoại'
      };
  }
}

function updateSyncChip(snap = getSyncSnapshot()) {
  if (!syncChipBtn) return;
  const info = getSyncChipInfo(snap);
  syncChipBtn.title = info.title;
  syncChipBtn.setAttribute('aria-label', info.title);
  if (syncChipDot) {
    syncChipDot.className = `lo-sync-dot${info.dotClass ? ` ${info.dotClass}` : ''}`;
  }
  if (syncChipText) {
    syncChipText.textContent = info.label;
  }
  if (syncChipIconHost) {
    clearNode(syncChipIconHost);
    syncChipIconHost.appendChild(createUiIcon(info.icon));
  }
}

function openCloudSyncModal() {
  const bodyHost = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '16px' } });
  let lastRenderKey = '';

  const buildAccountCard = (snap, subtitleText) =>
    el('div', { className: 'lo-sync-account' }, [
      el('div', { className: 'lo-sync-account-info' }, [
        el('div', { className: 'lo-sync-email', text: snap.user?.email || snap.user?.displayName || 'Tài khoản Google' }),
        el('div', { className: 'lo-sync-meta', text: subtitleText })
      ]),
      el('button', {
        type: 'button',
        className: 'lo-btn lo-btn-soft',
        text: 'Đăng xuất',
        onClick: async () => {
          await signOutCloud();
          showToast('Đã đăng xuất đồng bộ. Dữ liệu trên máy vẫn được giữ nguyên.');
        }
      })
    ]);

  const renderModalBody = (snap) => {
    clearNode(bodyHost);

    if (snap.status === 'unavailable') {
      bodyHost.appendChild(
        el('div', { className: 'lo-security-note', text: 'Phiên bản này hiện chạy hoàn toàn trên thiết bị của bạn (chưa kết nối đồng bộ đám mây).' })
      );
      return;
    }

    if (!snap.user) {
      const statusEl = el('div', {
        className: `lo-sync-status${snap.lastError ? ' is-error' : ''}`,
        text: snap.lastError || 'Chỉ cần đăng nhập Google 1 lần trên laptop và 1 lần trên điện thoại — mọi ghi chú, việc cần làm và lịch sẽ tự động đồng bộ tức thì mà bạn không cần bấm gì thêm (mã hóa AES-256 trên thiết bị).'
      });
      const signInBtn = el('button', {
        type: 'button',
        className: 'lo-btn lo-btn-primary',
        onClick: async () => {
          signInBtn.disabled = true;
          statusEl.className = 'lo-sync-status';
          statusEl.textContent = 'Đang mở cửa sổ đăng nhập Google...';
          try {
            const res = await signInWithGoogle();
            if (res && res.ok === false && !res.redirecting) {
              statusEl.className = 'lo-sync-status is-error';
              statusEl.textContent = res.message || 'Không thể đăng nhập lúc này.';
              renderModalBody(getSyncSnapshot());
            }
          } catch (err) {
            statusEl.className = 'lo-sync-status is-error';
            statusEl.textContent = err.message || 'Không thể đăng nhập lúc này.';
          } finally {
            signInBtn.disabled = false;
          }
        }
      }, [createUiIcon('shield'), el('span', { text: 'Đăng nhập bằng Google' })]);

      const btnRowChildren = [signInBtn];
      if (snap.needsStandaloneBrowser && snap.standaloneUrl) {
        btnRowChildren.push(
          el('a', {
            href: snap.standaloneUrl,
            target: '_blank',
            rel: 'noopener noreferrer',
            className: 'lo-btn lo-btn-soft lo-sync-link',
            text: 'Mở trên trình duyệt để đăng nhập'
          })
        );
      }

      bodyHost.appendChild(
        el('section', { className: 'lo-section' }, [
          el('div', {
            className: 'lo-security-note',
            text: 'Tự động đồng bộ & hợp nhất thông minh: Dữ liệu được mã hóa AES-256 ngay trên thiết bị trước khi gửi đi. Bạn không cần nhớ mật khẩu đồng bộ phụ hay bấm đồng bộ thủ công.'
          }),
          el('div', { className: 'lo-btn-row' }, btnRowChildren),
          statusEl,
          el('div', { className: 'lo-sync-warn', text: 'Bạn vẫn có thể dùng LifeOS bình thường mà không cần đăng nhập.' })
        ])
      );
      return;
    }

    if (!snap.isUnlocked) {
      const passInput = el('input', {
        type: 'password',
        className: 'lo-input',
        placeholder: 'Nhập khóa đồng bộ riêng của bạn',
        autocomplete: 'current-password'
      });
      const rememberChk = el('input', {
        type: 'checkbox',
        id: 'lo-sync-remember-chk',
        checked: true
      });
      const statusEl = el('div', {
        className: `lo-sync-status${snap.lastError ? ' is-error' : ''}`,
        text: snap.lastError || 'Tài khoản này đang dùng khóa đồng bộ riêng (Zero-Knowledge). Nhập 1 lần để tự động đồng bộ trên thiết bị này.'
      });

      const submitBtn = el('button', {
        type: 'submit',
        className: 'lo-btn lo-btn-primary',
        text: 'Mở khóa & Tự động đồng bộ'
      });

      const form = el('form', {
        style: { display: 'flex', flexDirection: 'column', gap: '10px' },
        onSubmit: async (e) => {
          e.preventDefault();
          const p = passInput.value;
          if (p.length < snap.minPassLength) {
            statusEl.className = 'lo-sync-status is-error';
            statusEl.textContent = `Khóa đồng bộ cần tối thiểu ${snap.minPassLength} ký tự.`;
            return;
          }
          submitBtn.disabled = true;
          statusEl.className = 'lo-sync-status';
          statusEl.textContent = 'Đang xác minh khóa và tự động hợp nhất dữ liệu...';
          try {
            const res = await unlockAndEnableSync(p, 'merge', rememberChk.checked);
            if (res?.status === 'merged') {
              showToast('Đã mở khóa và tự động hợp nhất dữ liệu giữa các thiết bị.');
            } else {
              showToast('Đã mở khóa và bật tự động đồng bộ.');
            }
          } catch (err) {
            statusEl.className = 'lo-sync-status is-error';
            statusEl.textContent = err.message || 'Không thể mở khóa đồng bộ.';
          } finally {
            submitBtn.disabled = false;
          }
        }
      }, [
        el('div', { className: 'lo-field-stack' }, [
          el('label', { className: 'lo-label', text: 'Khóa đồng bộ riêng' }),
          passInput
        ]),
        el('label', { className: 'lo-tl-sync-row', for: 'lo-sync-remember-chk' }, [
          rememberChk,
          el('span', { text: 'Tự động mở khóa trên thiết bị này (không cần nhập lại mỗi lần mở)' })
        ]),
        el('div', { className: 'lo-btn-row' }, [submitBtn])
      ]);

      bodyHost.appendChild(buildAccountCard(snap, 'Đang bảo vệ bằng khóa riêng (Zero-Knowledge)'));
      bodyHost.appendChild(
        el('section', { className: 'lo-section' }, [
          form,
          statusEl
        ])
      );
      return;
    }

    // Signed in & actively auto-syncing!
    const liveStatusText =
      snap.status === 'syncing'
        ? 'Đang mã hóa và tự động đồng bộ...'
        : snap.status === 'offline'
          ? 'Đang ngoại tuyến — mọi thay đổi sẽ tự động gửi khi có mạng lại'
          : snap.status === 'error'
            ? (snap.lastError || 'Có lỗi khi đồng bộ')
            : snap.lastSyncedAt
              ? `Đang tự động đồng bộ giữa laptop & điện thoại · Cập nhật lúc ${formatSyncTime(snap.lastSyncedAt)}`
              : 'Đang tự động đồng bộ giữa laptop & điện thoại';

    const modeDesc = snap.syncMode === 'custom'
      ? 'Đang bảo vệ thêm bằng khóa đồng bộ riêng (Zero-Knowledge)'
      : 'Tự động mã hóa AES-256 theo tài khoản Google';

    const actionStatus = el('div', {
      className: `lo-sync-status${snap.status === 'error' ? ' is-error' : (snap.status === 'synced' ? ' is-ok' : '')}`,
      text: liveStatusText
    });

    const advancedWrap = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '12px' }, hidden: true });
    const oldPassInp = el('input', { type: 'password', className: 'lo-input', placeholder: 'Khóa hiện tại', autocomplete: 'current-password' });
    const newPassInp = el('input', { type: 'password', className: 'lo-input', placeholder: `Khóa riêng mới (tối thiểu ${snap.minPassLength} ký tự)`, autocomplete: 'new-password' });
    const newPassConfirmInp = el('input', { type: 'password', className: 'lo-input', placeholder: 'Nhập lại khóa mới', autocomplete: 'new-password' });
    const rememberNewChk = el('input', { type: 'checkbox', id: 'lo-sync-remember-new', checked: true });
    const changeStatus = el('div', { className: 'lo-sync-status' });

    const changeWrap = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' }, hidden: true });
    if (snap.syncMode === 'custom') changeWrap.appendChild(oldPassInp);
    changeWrap.appendChild(newPassInp);
    changeWrap.appendChild(newPassConfirmInp);
    changeWrap.appendChild(
      el('label', { className: 'lo-tl-sync-row', for: 'lo-sync-remember-new' }, [
        rememberNewChk,
        el('span', { text: 'Nhớ khóa trên thiết bị này để tự động đồng bộ' })
      ])
    );
    changeWrap.appendChild(
      el('div', { className: 'lo-btn-row' }, [
        el('button', {
          type: 'button',
          className: 'lo-btn lo-btn-primary',
          text: snap.syncMode === 'custom' ? 'Lưu khóa mới' : 'Bật khóa riêng (Zero-Knowledge)',
          onClick: async () => {
            if (newPassInp.value.length < snap.minPassLength) {
              changeStatus.className = 'lo-sync-status is-error';
              changeStatus.textContent = `Khóa mới cần tối thiểu ${snap.minPassLength} ký tự.`;
              return;
            }
            if (newPassInp.value !== newPassConfirmInp.value) {
              changeStatus.className = 'lo-sync-status is-error';
              changeStatus.textContent = 'Hai ô khóa mới chưa khớp.';
              return;
            }
            try {
              await changeSyncPassphrase(oldPassInp.value, newPassInp.value, rememberNewChk.checked);
              oldPassInp.value = '';
              newPassInp.value = '';
              newPassConfirmInp.value = '';
              changeStatus.className = 'lo-sync-status is-ok';
              changeStatus.textContent = 'Đã cập nhật khóa riêng thành công.';
            } catch (err) {
              changeStatus.className = 'lo-sync-status is-error';
              changeStatus.textContent = err.message;
            }
          }
        })
      ])
    );
    changeWrap.appendChild(changeStatus);

    const deleteConfirmRow = el('div', { className: 'lo-btn-row', hidden: true });
    const deleteInitBtn = el('button', {
      type: 'button',
      className: 'lo-btn lo-btn-danger',
      text: 'Xóa bản sao trên đám mây',
      onClick: () => {
        deleteInitBtn.hidden = true;
        deleteConfirmRow.hidden = false;
      }
    });
    deleteConfirmRow.appendChild(
      el('button', {
        type: 'button',
        className: 'lo-btn lo-btn-danger',
        text: 'Xác nhận xóa bản đám mây',
        onClick: async () => {
          try {
            await deleteCloudVault();
            showToast('Đã xóa bản sao trên đám mây. Dữ liệu trên máy này vẫn giữ nguyên.');
          } catch (err) {
            actionStatus.className = 'lo-sync-status is-error';
            actionStatus.textContent = err.message;
          }
        }
      })
    );
    deleteConfirmRow.appendChild(
      el('button', {
        type: 'button',
        className: 'lo-btn lo-btn-soft',
        text: 'Hủy',
        onClick: () => {
          deleteConfirmRow.hidden = true;
          deleteInitBtn.hidden = false;
        }
      })
    );

    const advButtons = [
      el('button', {
        type: 'button',
        className: 'lo-btn lo-btn-soft',
        text: snap.syncMode === 'custom' ? 'Đổi khóa riêng' : 'Thêm khóa riêng (Zero-Knowledge)',
        onClick: () => {
          changeWrap.hidden = !changeWrap.hidden;
        }
      }),
      snap.syncMode === 'custom'
        ? el('button', {
            type: 'button',
            className: 'lo-btn lo-btn-soft',
            text: 'Chuyển về tự động hoàn toàn',
            onClick: async () => {
              try {
                await switchToAutoSync();
                showToast('Đã chuyển về đồng bộ tự động theo tài khoản Google.');
              } catch (err) {
                actionStatus.className = 'lo-sync-status is-error';
                actionStatus.textContent = err.message;
              }
            }
          })
        : null,
      snap.syncMode === 'custom'
        ? el('button', {
            type: 'button',
            className: 'lo-btn lo-btn-soft',
            text: 'Khóa tạm trên máy này',
            onClick: () => {
              lockCloudSession();
              showToast('Đã khóa phiên đồng bộ trên thiết bị này.');
            }
          })
        : null
    ];

    advancedWrap.appendChild(el('div', { className: 'lo-btn-row' }, advButtons));
    advancedWrap.appendChild(changeWrap);
    advancedWrap.appendChild(
      el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px', paddingTop: '6px', borderTop: '1px solid var(--lo-border)' } }, [
        el('div', { className: 'lo-section-desc', text: 'Xóa bản mã hóa trên đám mây nếu bạn muốn ngưng đồng bộ. Dữ liệu đang lưu trên máy này sẽ không bị xóa.' }),
        el('div', { className: 'lo-btn-row' }, [deleteInitBtn, deleteConfirmRow])
      ])
    );

    bodyHost.appendChild(buildAccountCard(snap, modeDesc));
    bodyHost.appendChild(
      el('section', { className: 'lo-section' }, [
        el('div', { className: 'lo-security-note', text: 'Tự động cập nhật khi bạn sửa hoặc mở lại trang trên laptop và điện thoại. Mọi thay đổi được hợp nhất thông minh nên không bị mất dữ liệu khi sửa ngoại tuyến.' }),
        actionStatus,
        el('div', { className: 'lo-btn-row' }, [
          el('button', {
            type: 'button',
            className: 'lo-btn lo-btn-primary',
            text: 'Kiểm tra ngay',
            onClick: async () => {
              try {
                const res = await syncNow();
                if (res?.action === 'pulled') showToast('Đã tải bản mới nhất từ thiết bị khác.');
                else showToast('Mọi dữ liệu đã được đồng bộ mới nhất.');
              } catch (err) {
                actionStatus.className = 'lo-sync-status is-error';
                actionStatus.textContent = err.message;
              }
            }
          }),
          el('button', {
            type: 'button',
            className: 'lo-btn lo-btn-soft',
            text: 'Tùy chọn nâng cao',
            onClick: () => {
              advancedWrap.hidden = !advancedWrap.hidden;
            }
          })
        ]),
        advancedWrap
      ])
    );
  };

  openModalShell('Đồng bộ đa thiết bị', bodyHost);

  const initialSnap = getSyncSnapshot();
  lastRenderKey = `${initialSnap.status}|${initialSnap.syncMode}|${initialSnap.user?.uid || ''}|${initialSnap.isUnlocked}|${initialSnap.cloudVaultExists}|${initialSnap.needsStandaloneBrowser}`;
  renderModalBody(initialSnap);

  syncModalCleanup = subscribeSync((nextSnap) => {
    const nextKey = `${nextSnap.status}|${nextSnap.syncMode}|${nextSnap.user?.uid || ''}|${nextSnap.isUnlocked}|${nextSnap.cloudVaultExists}|${nextSnap.needsStandaloneBrowser}`;
    if (nextKey !== lastRenderKey) {
      lastRenderKey = nextKey;
      renderModalBody(nextSnap);
    }
  });
}

function openGcalConfirmModal({
  title = 'Xác nhận thao tác Google Calendar',
  actionLabel,
  targetTitle,
  details = '',
  itemCount = 1,
  confirmLabel = 'Xác nhận',
  danger = false,
  onConfirm
}) {
  closeModal();
  closeActivePopover();
  clearNode(overlayRoot);

  const errorBox = el('div', { className: 'lo-gcal-alert', role: 'alert', hidden: true });
  const confirmBtn = el('button', {
    type: 'button',
    className: `lo-btn ${danger ? 'lo-btn-danger' : 'lo-btn-primary'}`,
    text: confirmLabel
  });
  const cancelBtn = el('button', {
    type: 'button',
    className: 'lo-btn lo-btn-soft',
    text: 'Hủy',
    onClick: closeModal
  });

  const showError = (err) => {
    clearNode(errorBox);
    errorBox.hidden = false;
    const msg = err?.message || 'Không thể thực hiện thao tác Google Calendar lúc này.';
    errorBox.appendChild(el('span', { text: msg }));
    if (err?.status === 401 || msg.includes('401')) {
      errorBox.appendChild(
        createGsiButton('Kết nối lại Google Calendar', async () => {
          try {
            await getAccessToken({ interactive: true, prompt: 'consent' });
            errorBox.hidden = true;
            confirmBtn.click();
          } catch (reErr) {
            showError(reErr);
          }
        })
      );
    }
  };

  confirmBtn.addEventListener('click', async () => {
    confirmBtn.disabled = true;
    cancelBtn.disabled = true;
    errorBox.hidden = true;
    try {
      await onConfirm();
      closeModal();
    } catch (err) {
      showError(err);
      confirmBtn.disabled = false;
      cancelBtn.disabled = false;
    }
  });

  const backdrop = el('div', {
    className: 'lo-modal-backdrop',
    onClick: (e) => {
      if (e.target === backdrop && !confirmBtn.disabled) closeModal();
    }
  }, [
    el('div', { className: 'lo-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, [
      el('header', { className: 'lo-modal-head' }, [
        el('h2', { className: 'lo-modal-title', text: title }),
        el('button', {
          type: 'button',
          className: 'lo-ghost-btn lo-ghost-icon',
          'aria-label': 'Đóng',
          onClick: () => {
            if (!confirmBtn.disabled) closeModal();
          }
        }, [createUiIcon('close')])
      ]),
      el('div', { className: 'lo-modal-body' }, [
        el('div', { className: 'lo-gcal-confirm-box' }, [
          el('div', null, [
            el('strong', { text: 'Hành động: ' }),
            el('span', { text: actionLabel })
          ]),
          el('div', null, [
            el('strong', { text: 'Mục tiêu: ' }),
            el('span', { text: targetTitle })
          ]),
          el('div', { className: 'lo-gcal-confirm-meta', text: `Số mục ảnh hưởng trên Google Calendar: ${itemCount} mục` }),
          details ? el('div', { className: 'lo-gcal-confirm-meta', text: details }) : null
        ]),
        errorBox,
        el('div', { className: 'lo-btn-row', style: { justifyContent: 'flex-end' } }, [cancelBtn, confirmBtn])
      ])
    ])
  ]);
  overlayRoot.appendChild(backdrop);
}

function handleSyncEventGcal(ev) {
  if (!ev) return;
  const gcalSnap = getGcalStatusSnapshot();
  if (!gcalSnap.hasClientId) {
    openGoogleCalendarModal();
    showToast('Vui lòng cấu hình OAuth Client ID trước khi đồng bộ Google Calendar.');
    return;
  }
  const itemCount = !ev.done && ev.nagEnabled ? 2 : 1;
  const actionLabel = ev.gcalEventId
    ? 'Cập nhật lịch nhắc trên Google Calendar'
    : 'Tạo sự kiện & lịch nhắc lặp lại trên Google Calendar';
  const details = ev.done
    ? 'Đánh dấu hoàn thành và tắt toàn bộ nhắc nhở.'
    : (ev.nagEnabled
        ? `Báo trước ${formatMinutesVi(ev.remindBeforeMin)} · Nhắc lại mỗi ${formatMinutesVi(ev.nagEveryMin)} cho tới khi bấm Hoàn thành trong LifeOS.`
        : `Báo trước ${formatMinutesVi(ev.remindBeforeMin)} (không lặp lại).`);

  openGcalConfirmModal({
    title: 'Đồng bộ Google Calendar',
    actionLabel,
    targetTitle: `${ev.time} (${ev.date}) · ${ev.title}`,
    details,
    itemCount,
    confirmLabel: 'Xác nhận đồng bộ',
    onConfirm: async () => {
      const result = await syncEventToGoogleCalendar(ev);
      updateCalendarEvent(ev.id, result, { recordUndo: false, render: true });
      showToast(`Đã bật nhắc Google Calendar cho "${ev.title}".`);
    }
  });
}

function handleStopEventGcal(ev) {
  if (!ev || (!ev.gcalEventId && !ev.gcalNagEventId)) return;
  const gcalSnap = getGcalStatusSnapshot();
  if (!gcalSnap.hasClientId) {
    openGoogleCalendarModal();
    return;
  }
  const itemCount = (ev.gcalEventId ? 1 : 0) + (ev.gcalNagEventId ? 1 : 0);
  openGcalConfirmModal({
    title: 'Ngừng thông báo Google Calendar',
    actionLabel: 'Đánh dấu ✅ Đã xong & xóa chuỗi nhắc lặp lại trên Google Calendar',
    targetTitle: `${ev.time} (${ev.date}) · ${ev.title}`,
    details: 'Toàn bộ thông báo popup và nhắc lại cho công việc này sẽ ngừng ngay.',
    itemCount: Math.max(1, itemCount),
    confirmLabel: 'Xác nhận ngừng nhắc',
    onConfirm: async () => {
      const result = await stopEventNotificationsOnGoogleCalendar(ev);
      updateCalendarEvent(ev.id, result, { recordUndo: false, render: true });
      showToast(`Đã ngừng toàn bộ thông báo Google Calendar cho "${ev.title}".`);
    }
  });
}

function handleToggleCalendarDone(ev) {
  if (!ev) return;
  const updated = toggleCalendarEventDone(ev.id);
  if (!updated) return;
  if (updated.done) {
    if (updated.gcalNeedsStop) {
      showToast(`Đã hoàn thành "${updated.title}". Đang mở xác nhận tắt nhắc Google Calendar.`);
      handleStopEventGcal(updated);
    } else {
      showToast(`Đã hoàn thành "${updated.title}" — đã ngừng nhắc nhở.`, 'Hoàn tác', () => undo());
    }
  } else {
    showToast(`Đã mở lại lịch "${updated.title}".`);
    if (updated.gcalEventId) {
      handleSyncEventGcal(updated);
    }
  }
}

function handleDeleteCalendarEvent(ev) {
  if (!ev) return;
  if (ev.gcalEventId || ev.gcalNagEventId) {
    const itemCount = (ev.gcalEventId ? 1 : 0) + (ev.gcalNagEventId ? 1 : 0);
    openGcalConfirmModal({
      title: 'Xóa lịch khỏi LifeOS & Google Calendar',
      actionLabel: 'Xóa sự kiện và chuỗi nhắc lặp lại trên Google Calendar',
      targetTitle: `${ev.time} (${ev.date}) · ${ev.title}`,
      details: 'Sự kiện cũng sẽ được gỡ khỏi trang lịch trong LifeOS.',
      itemCount: Math.max(1, itemCount),
      confirmLabel: 'Xác nhận xóa',
      danger: true,
      onConfirm: async () => {
        await deleteEventFromGoogleCalendar(ev);
        removeCalendarEvent(ev.id);
        showToast(`Đã xóa "${ev.title}" khỏi LifeOS và Google Calendar.`);
      }
    });
    return;
  }
  const removed = removeCalendarEvent(ev.id);
  if (removed) {
    showToast(`Đã xóa lịch "${removed.title}"`, 'Hoàn tác', () => undo());
  }
}

function openGoogleCalendarModal() {
  const bodyHost = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '16px' } });

  const renderBody = (snap) => {
    clearNode(bodyHost);
    const st = getState();
    const events = Array.isArray(st?.calendarEvents) ? st.calendarEvents : [];
    const needStopList = events.filter((ev) => ev.done && ev.gcalNeedsStop);
    const unsyncedList = events.filter((ev) => !ev.done && !ev.gcalEventId);

    // Connection card
    const connChildren = [];
    if (snap.connected) {
      connChildren.push(
        el('div', { className: 'lo-security-note', text: 'Đã kết nối Google Calendar thành công. Quyền truy cập chỉ lưu tạm trong bộ nhớ tab hiện tại (tự xóa khi đóng tab hoặc đăng xuất).' }),
        el('div', { className: 'lo-btn-row' }, [
          el('button', {
            type: 'button',
            className: 'lo-btn lo-btn-soft',
            text: 'Ngắt kết nối Google Calendar',
            onClick: () => {
              revokeAccessToken();
              showToast('Đã ngắt kết nối Google Calendar.');
            }
          })
        ])
      );
    } else if (snap.hasClientId) {
      const authStatus = el('div', {
        className: `lo-sync-status${snap.lastError ? ' is-error' : ''}`,
        text: snap.lastError || 'Kết nối để đẩy công việc sang Google Calendar và tự động nhắc lặp lại tới khi bạn bấm Hoàn thành.'
      });
      const showAudienceHelp = /access_denied|403/i.test(String(snap.lastError || ''));
      connChildren.push(
        el('div', { className: 'lo-security-note', text: 'Bảo mật tối đa: Chỉ xin quyền quản lý sự kiện (calendar.events). Mã truy cập OAuth chỉ giữ trong RAM của trình duyệt, tuyệt đối không lưu ổ cứng.' }),
        el('div', { className: 'lo-btn-row' }, [
          createGsiButton('Kết nối Google Calendar', async () => {
            try {
              await getAccessToken({ interactive: true });
              showToast('Đã kết nối Google Calendar.');
            } catch (err) {
              authStatus.className = 'lo-sync-status is-error';
              authStatus.textContent = err.message || 'Không thể kết nối Google Calendar.';
            }
          })
        ]),
        authStatus,
        showAudienceHelp
          ? el('div', { className: 'lo-gcal-links' }, [
              el('a', {
                href: snap.audienceUrl,
                target: '_blank',
                rel: 'noopener noreferrer',
                text: 'Thêm email vào Test Users nếu Google báo lỗi 403'
              })
            ])
          : null
      );
    } else {
      connChildren.push(
        el('div', { className: 'lo-security-note', text: 'Chưa cấu hình OAuth Web Client ID công khai cho Google Calendar. Bạn vẫn dùng đầy đủ nhắc nhở trong LifeOS + nút mở nhanh Google Calendar ngay trên từng dòng lịch.' }),
        el('div', { className: 'lo-gcal-links' }, [
          el('a', { href: snap.clientsUrl, target: '_blank', rel: 'noopener noreferrer', text: '1. Mở trang tạo OAuth Client ID (Google Cloud)' }),
          el('a', { href: snap.audienceUrl, target: '_blank', rel: 'noopener noreferrer', text: '2. Thêm email dùng thử (nếu gặp lỗi 403)' })
        ])
      );
    }

    // Client ID input (always visible if missing, collapsible if already configured)
    const cidInput = el('input', {
      type: 'text',
      className: 'lo-input',
      placeholder: '123456789-abc.apps.googleusercontent.com',
      value: snap.usingCustomClientId ? snap.clientId : '',
      autocomplete: 'off',
      'aria-label': 'Google OAuth Web Client ID'
    });
    const cidStatus = el('div', { className: 'lo-section-desc' });
    const cidWrap = el('div', { className: 'lo-field-stack', hidden: snap.hasClientId && !snap.usingCustomClientId }, [
      el('label', { className: 'lo-label', text: 'Google OAuth Web Client ID (công khai — không nhập Client Secret)' }),
      cidInput,
      el('div', { className: 'lo-btn-row' }, [
        el('button', {
          type: 'button',
          className: 'lo-btn lo-btn-primary',
          text: 'Lưu Client ID',
          onClick: () => {
            try {
              saveCustomClientId(cidInput.value);
              cidStatus.style.color = 'var(--lo-accent)';
              cidStatus.textContent = 'Đã lưu Client ID công khai.';
            } catch (err) {
              cidStatus.style.color = 'var(--lo-danger)';
              cidStatus.textContent = err.message;
            }
          }
        }),
        snap.usingCustomClientId
          ? el('button', {
              type: 'button',
              className: 'lo-btn lo-btn-soft',
              text: 'Xóa',
              onClick: () => {
                clearCustomClientId();
                cidInput.value = '';
                cidStatus.textContent = 'Đã gỡ Client ID tùy chỉnh.';
              }
            })
          : null
      ]),
      cidStatus
    ]);
    if (snap.hasClientId && !snap.usingCustomClientId) {
      connChildren.push(
        el('button', {
          type: 'button',
          className: 'lo-btn lo-btn-soft',
          text: 'Cấu hình nâng cao (Client ID)',
          onClick: () => { cidWrap.hidden = !cidWrap.hidden; }
        })
      );
    }
    connChildren.push(cidWrap);

    bodyHost.appendChild(el('section', { className: 'lo-section' }, [
      el('div', { className: 'lo-section-title', text: 'Kết nối Google Calendar' }),
      ...connChildren
    ]));

    // Default reminder settings
    const defaultLeadSel = el('select', {
      className: 'lo-input',
      'aria-label': 'Thời gian báo trước mặc định',
      onChange: () => updateSettings({ defaultRemindBeforeMin: Number(defaultLeadSel.value) || 30 }, { render: false })
    }, [
      [5, '5 phút trước hạn'],
      [15, '15 phút trước hạn'],
      [30, '30 phút trước hạn'],
      [60, '1 giờ trước hạn'],
      [120, '2 giờ trước hạn'],
      [1440, '1 ngày trước hạn']
    ].map(([val, lbl]) => el('option', { value: String(val), text: lbl, selected: (st.defaultRemindBeforeMin ?? 30) === val })));

    const defaultNagSel = el('select', {
      className: 'lo-input',
      'aria-label': 'Tần suất nhắc lại mặc định',
      onChange: () => updateSettings({ defaultNagEveryMin: Number(defaultNagSel.value) || 60 }, { render: false })
    }, [
      [15, 'Lặp mỗi 15 phút'],
      [30, 'Lặp mỗi 30 phút'],
      [60, 'Lặp mỗi 1 giờ'],
      [120, 'Lặp mỗi 2 giờ'],
      [1440, 'Lặp mỗi ngày']
    ].map(([val, lbl]) => el('option', { value: String(val), text: lbl, selected: (st.defaultNagEveryMin ?? 60) === val })));

    const notifToggle = el('button', {
      type: 'button',
      className: `lo-toggle${st.browserNotifications ? ' is-on' : ''}`,
      role: 'switch',
      'aria-checked': st.browserNotifications ? 'true' : 'false',
      'aria-label': 'Bật thông báo trên trình duyệt',
      onClick: async () => {
        const next = !getState().browserNotifications;
        if (next && typeof Notification !== 'undefined' && Notification.permission === 'default') {
          try {
            const perm = await Notification.requestPermission();
            if (perm !== 'granted') {
              showToast('Trình duyệt chưa cấp quyền thông báo. Bạn vẫn sẽ thấy băng nhắc ngay trong trang.');
              return;
            }
          } catch {}
        }
        updateSettings({ browserNotifications: next }, { render: false });
        notifToggle.classList.toggle('is-on', next);
        notifToggle.setAttribute('aria-checked', next ? 'true' : 'false');
      }
    });

    bodyHost.appendChild(el('section', { className: 'lo-section' }, [
      el('div', { className: 'lo-section-title', text: 'Tùy chỉnh nhắc nhở mặc định' }),
      el('div', { className: 'lo-field-stack' }, [
        el('label', { className: 'lo-label', text: 'Báo trước khi gần hạn' }),
        defaultLeadSel
      ]),
      el('div', { className: 'lo-field-stack' }, [
        el('label', { className: 'lo-label', text: 'Nhắc lại cho đến khi bấm Hoàn thành' }),
        defaultNagSel
      ]),
      el('div', { className: 'lo-field-row' }, [
        el('div', null, [
          el('div', { className: 'lo-label', text: 'Thông báo nổi của trình duyệt' }),
          el('div', { className: 'lo-section-desc', text: 'Hiện thông báo khi gần hạn hoặc quá hạn mà chưa bấm Hoàn thành.' })
        ]),
        notifToggle
      ])
    ]));

    // Pending actions queue
    if (needStopList.length > 0) {
      bodyHost.appendChild(el('section', { className: 'lo-section' }, [
        el('div', { className: 'lo-section-title', text: `Đã xong — cần tắt nhắc GCal (${needStopList.length})` }),
        ...needStopList.slice(0, 6).map((ev) =>
          el('div', { className: 'lo-gcal-item-row' }, [
            el('div', { className: 'lo-gcal-item-main' }, [
              el('div', { className: 'lo-gcal-item-title', text: ev.title }),
              el('div', { className: 'lo-gcal-item-sub', text: `${ev.date} · ${ev.time}` })
            ]),
            el('button', {
              type: 'button',
              className: 'lo-btn lo-btn-danger',
              text: 'Tắt nhắc',
              onClick: () => handleStopEventGcal(ev)
            })
          ])
        )
      ]));
    }

    if (unsyncedList.length > 0) {
      bodyHost.appendChild(el('section', { className: 'lo-section' }, [
        el('div', { className: 'lo-section-title', text: `Chưa đồng bộ Google Calendar (${unsyncedList.length})` }),
        ...unsyncedList.slice(0, 6).map((ev) =>
          el('div', { className: 'lo-gcal-item-row' }, [
            el('div', { className: 'lo-gcal-item-main' }, [
              el('div', { className: 'lo-gcal-item-title', text: ev.title }),
              el('div', { className: 'lo-gcal-item-sub', text: `${ev.date} · ${ev.time} · Trước ${formatMinutesVi(ev.remindBeforeMin)}` })
            ]),
            el('button', {
              type: 'button',
              className: 'lo-btn lo-btn-soft',
              text: 'Đồng bộ',
              onClick: () => handleSyncEventGcal(ev)
            })
          ])
        )
      ]));
    }
  };

  openModalShell('Thông báo & Google Calendar', bodyHost);
  renderBody(getGcalStatusSnapshot());
  gcalModalCleanup = subscribeGcal((nextSnap) => {
    renderBody(nextSnap);
  });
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
      await signOutCloud();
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

  const syncSnap = getSyncSnapshot();
  const syncSummaryText = syncSnap.isUnlocked
    ? `Đang bật cho ${syncSnap.user?.email || 'tài khoản Google'} · Mã hóa AES-256 trên thiết bị.`
    : syncSnap.user
      ? `Đã đăng nhập (${syncSnap.user.email || 'Google'}) — cần nhập khóa đồng bộ.`
      : 'Chưa bật. Dữ liệu hiện chỉ lưu riêng trên máy này.';

  const ownerInput = el('input', {
    type: 'text',
    id: 'settings-owner-name',
    className: 'lo-input',
    maxlength: 60,
    placeholder: 'Ví dụ: Bá Lộc',
    value: sanitizeOwnerName(st.ownerName),
    'aria-label': 'Tên hiển thị trên màn hình chào'
  });
  const saveOwnerName = () => {
    const clean = sanitizeOwnerName(ownerInput.value);
    ownerInput.value = clean;
    updateSettings({ ownerName: clean }, { render: false });
  };
  ownerInput.addEventListener('change', saveOwnerName);
  ownerInput.addEventListener('blur', saveOwnerName);

  const introToggle = el('button', {
    type: 'button',
    className: `lo-toggle${st.showWelcomeIntro !== false ? ' is-on' : ''}`,
    role: 'switch',
    'aria-checked': st.showWelcomeIntro !== false ? 'true' : 'false',
    'aria-label': 'Hiện màn hình chào mỗi lần mở trang',
    onClick: () => {
      const next = getState().showWelcomeIntro === false;
      updateSettings({ showWelcomeIntro: next }, { render: false });
      introToggle.classList.toggle('is-on', next);
      introToggle.setAttribute('aria-checked', next ? 'true' : 'false');
    }
  });

  openModalShell('Cài đặt & Sao lưu', [
    el('section', { className: 'lo-section' }, [
      el('div', { className: 'lo-section-title', text: 'Đồng bộ đa thiết bị (Mã hóa đầu cuối)' }),
      el('div', { className: 'lo-section-desc', text: syncSummaryText }),
      el('div', { className: 'lo-btn-row' }, [
        el('button', {
          type: 'button',
          className: 'lo-btn lo-btn-primary',
          onClick: openCloudSyncModal
        }, [createUiIcon('shield'), el('span', { text: 'Quản lý đồng bộ bảo mật' })])
      ])
    ]),
    el('section', { className: 'lo-section' }, [
      el('div', { className: 'lo-section-title', text: 'Thông báo & Google Calendar' }),
      el('div', {
        className: 'lo-section-desc',
        text: getGcalStatusSnapshot().connected
          ? 'Đã kết nối Google Calendar. Nhắc nhở sẽ lặp lại cho tới khi bạn bấm Hoàn thành trong LifeOS.'
          : 'Tùy chỉnh thời gian báo trước, nhắc lại liên tục và kết nối Google Calendar.'
      }),
      el('div', { className: 'lo-btn-row' }, [
        el('button', {
          type: 'button',
          className: 'lo-btn lo-btn-soft',
          onClick: openGoogleCalendarModal
        }, [createUiIcon('bell'), el('span', { text: 'Mở cài đặt thông báo & Google Calendar' })])
      ])
    ]),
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
      el('div', { className: 'lo-section-title', text: 'Lời chào & Chủ nhân' }),
      el('div', { className: 'lo-field-stack' }, [
        el('label', { className: 'lo-label', for: 'settings-owner-name', text: 'Tên hiển thị trên màn hình chào' }),
        ownerInput
      ]),
      el('div', { className: 'lo-field-row' }, [
        el('div', null, [
          el('div', { className: 'lo-label', text: 'Hiện màn hình chào mỗi lần mở trang' }),
          el('div', { className: 'lo-section-desc', text: 'Bấm "Bắt đầu" hoặc nhấn Enter để vào không gian làm việc.' })
        ]),
        introToggle
      ]),
      el('div', { className: 'lo-btn-row' }, [
        el('button', {
          type: 'button',
          className: 'lo-btn lo-btn-soft',
          text: 'Xem lại màn hình chào',
          onClick: () => {
            saveOwnerName();
            showWelcomeIntro();
          }
        })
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
  const allEvents = Array.isArray(st?.calendarEvents) ? st.calendarEvents : [];
  const unfinishedEventsCount = allEvents.filter((ev) => !ev.done).length;

  // Single page strictly ("Trang của tôi")
  clearNode(sbPagesHost);
  if (activePage) {
    const moreBtn = el('button', {
      type: 'button',
      className: 'lo-sb-row-more',
      title: 'Đổi biểu tượng trang',
      'aria-label': `Tùy chọn cho trang ${activePage.title}`,
      onClick: (e) => {
        e.stopPropagation();
        openMenuPopover(moreBtn, [
          {
            label: 'Đổi biểu tượng...',
            icon: activePage.icon || '◈',
            onClick: () => openIconPicker(moreBtn, activePage.icon, (k) => updatePageMeta(activePage.id, { icon: k }))
          }
        ], { align: 'auto' });
      }
    }, [createUiIcon('more')]);

    const wrap = el('div', { className: 'lo-sb-page-wrap is-active' }, [
      el('button', {
        type: 'button',
        className: 'lo-sb-item lo-sb-page-btn',
        onClick: () => {
          setActiveFilter('all');
          closeMobileDrawer();
        }
      }, [
        el('span', { className: 'lo-sb-icon' }, [createIconNode(activePage.icon)]),
        el('span', { className: 'lo-sb-text', text: activePage.title }),
        blocks.length > 0 ? el('span', { className: 'lo-sb-count', text: String(blocks.length) }) : null
      ]),
      moreBtn
    ]);
    sbPagesHost.appendChild(wrap);
  }

  // Lens filters scoped to the single workspace page
  clearNode(sbLensHost);
  for (const lens of LENS_ITEMS) {
    const count = lens.key === 'all'
      ? blocks.length
      : (lens.key === 'schedule'
          ? unfinishedEventsCount
          : blocks.filter((b) => b.type === lens.key).length);

    sbLensHost.appendChild(
      el('button', {
        type: 'button',
        className: `lo-sb-item${activeFilter === lens.key ? ' is-active' : ''}`,
        onClick: () => {
          if (lens.key === 'schedule' && getState().calendarCollapsed) {
            toggleCalendarCollapsed(false);
          }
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
          el('span', { className: 'lo-sb-label', text: 'Trang của tôi' })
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

  syncChipDot = el('span', { className: 'lo-sync-dot', 'aria-hidden': 'true' });
  syncChipIconHost = el('span', { className: 'lo-sync-icon', 'aria-hidden': 'true' }, [createUiIcon('cloud')]);
  syncChipText = el('span', { className: 'lo-sync-label', text: 'Đồng bộ' });
  syncChipBtn = el('button', {
    type: 'button',
    className: 'lo-sync-pill',
    title: 'Bật đồng bộ đa thiết bị (mã hóa đầu cuối)',
    'aria-label': 'Đồng bộ đa thiết bị',
    onClick: openCloudSyncModal
  }, [syncChipDot, syncChipIconHost, syncChipText]);
  updateSyncChip(getSyncSnapshot());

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
      syncChipBtn,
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
    placeholder: 'Nhắn lệnh cho Gemini con (thêm lịch, sửa việc, ghi chú, tóm tắt...)...',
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
    : (filter === 'schedule' ? [] : page.blocks.filter((b) => b.type === filter));
  const staggerAll = !meta.reason || ['select-page', 'filter', 'layout', 'replace', 'reset'].includes(meta.reason);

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
    if (crumbTitleNode) crumbTitleNode.textContent = val || 'Trang hôm nay';
    updatePageMeta(page.id, { title: val }, { render: false });
    const activeSbText = sbPagesHost?.querySelector('.lo-sb-page-wrap.is-active .lo-sb-text');
    if (activeSbText) activeSbText.textContent = val || 'Trang hôm nay';
  });

  pageTitleInput.addEventListener('blur', () => {
    if (!pageTitleInput.value.trim()) {
      pageTitleInput.value = 'Trang hôm nay';
      updatePageMeta(page.id, { title: 'Trang hôm nay' }, { render: true });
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

  if (filter === 'schedule') {
    const unfinishedCount = (Array.isArray(st.calendarEvents) ? st.calendarEvents : []).filter((e) => !e.done).length;
    pageHost.appendChild(
      el('div', { className: 'lo-filter-banner' }, [
        el('span', { text: `Đang xem: Lịch & Thời gian biểu (${unfinishedCount} việc chưa xong)` }),
        el('button', {
          type: 'button',
          className: 'lo-composer-submit',
          text: 'Hiện tất cả',
          onClick: () => setActiveFilter('all')
        })
      ])
    );
  }

  // Real-Time Monthly Calendar & Integrated Schedule (always live every second)
  const calendarNode = createMonthlyCalendarElement(st, {
    onDeleteEvent: handleDeleteCalendarEvent,
    onToggleDone: handleToggleCalendarDone,
    onSyncGcal: handleSyncEventGcal,
    onStopGcal: handleStopEventGcal,
    onOpenGcalModal: openGoogleCalendarModal
  });
  pageHost.appendChild(calendarNode);

  if (filter === 'schedule') {
    return;
  }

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

  const noteBlocks = page.blocks.filter((b) => b.type === 'note');
  const otherBlocks = visibleBlocks.filter((b) => b.type !== 'note');

  // Prominent Photorealistic Bulletin Board ("Bảng ghi chú")
  if (filter === 'all' || filter === 'note') {
    pageHost.appendChild(
      createNoteBoardElement(st, {
        onAddNote: createAndOpenStickyNote,
        onOpenNote: openNoteById
      })
    );
  }

  if (filter === 'note') {
    // Board already displays all sticky notes (or its empty prompt)
  } else if (filter === 'all' && page.blocks.length === 0) {
    // Empty state (elevated tool tiles, staggered on page open)
    pageHost.appendChild(
      el('section', { className: 'lo-empty', 'aria-label': 'Chọn công cụ thêm thẻ' }, [
        el('p', {
          className: 'lo-empty-lead',
          text: 'Trang này đang trống. Thêm lịch & việc có nhắc nhở ở bảng Lịch bên trên, dán giấy note lên bảng gỗ, hoặc chọn thẻ công cụ bên dưới.'
        }),
        el('div', { className: 'lo-empty-list' },
          WIDGET_META.map((m, idx) => {
            const tile = el('button', {
              type: 'button',
              className: `lo-empty-row${staggerAll ? ' is-stagger-in' : ''}`,
              onClick: () => (m.type === 'note' ? createAndOpenStickyNote() : addBlock(m.type))
            }, [
              el('span', { className: 'lo-empty-row-glyph', text: m.glyph, 'aria-hidden': 'true' }),
              el('div', { className: 'lo-empty-row-main' }, [
                el('div', { className: 'lo-empty-row-name', text: m.name }),
                el('div', { className: 'lo-empty-row-desc', text: m.desc })
              ]),
              el('span', { className: 'lo-empty-row-plus', text: m.type === 'note' ? '+ Dán giấy note' : '+ Tạo thẻ', 'aria-hidden': 'true' })
            ]);
            if (staggerAll) tile.style.setProperty('--stagger-i', String(Math.min(idx, 8)));
            return tile;
          })
        )
      ])
    );
  } else if (filter === 'all' && otherBlocks.length === 0 && noteBlocks.length > 0) {
    pageHost.appendChild(
      el('div', { className: 'lo-quick-tools', 'aria-label': 'Thêm công cụ khác' }, [
        el('span', { className: 'lo-quick-tools-label', text: 'Thêm thẻ khác:' }),
        ...WIDGET_META.filter((m) => m.type !== 'note').map((m) =>
          el('button', {
            type: 'button',
            className: 'lo-quick-tool-pill',
            onClick: () => addBlock(m.type)
          }, [
            el('span', { text: m.glyph, 'aria-hidden': 'true' }),
            el('span', { text: m.name })
          ])
        )
      ])
    );
  } else if (otherBlocks.length === 0) {
    pageHost.appendChild(
      el('section', { className: 'lo-empty', 'aria-label': 'Trang đang trống' }, [
        el('p', {
          className: 'lo-empty-lead',
          text: 'Trang này chưa có thẻ nào thuộc loại đang lọc.'
        }),
        el('div', { className: 'lo-empty-list' },
          WIDGET_META.filter((m) => m.type === filter).map((m, idx) => {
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
    otherBlocks.forEach((blk, idx) => {
      const card = createCardElement(blk, {
        onDelete: handleDeleteBlock,
        onToast: (msg, actionLabel, onAction, duration) => showToast(msg, actionLabel, onAction, duration),
        onJumpCalendar: (dateKey) => {
          if (dateKey) focusCalendarDate(dateKey);
          if (getState().calendarCollapsed) toggleCalendarCollapsed(false);
          setActiveFilter('schedule');
          requestAnimationFrame(() => {
            const calEl = document.querySelector('.lo-cal-card');
            if (calEl) calEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
          });
        }
      });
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
  const filter = getActiveFilter();
  const glancePills = buildTodayGlancePills(st);
  clearNode(host);
  host.hidden = glancePills.length === 0;
  for (const p of glancePills) {
    host.appendChild(
      el('button', {
        type: 'button',
        className: `lo-hero-pill${p.accent ? ' is-accent' : ''}`,
        title: 'Bấm để lọc nhanh',
        onClick: () => {
          if (p.filterKey === 'schedule' && getState().calendarCollapsed) {
            toggleCalendarCollapsed(false);
          }
          setActiveFilter(filter === p.filterKey ? 'all' : p.filterKey);
        }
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

  if (
    !localSavePromptShown &&
    !isLocked &&
    meta.source !== 'cloud' &&
    ['add-block', 'update-block', 'add-calendar-event', 'toggle-calendar-event'].includes(meta.reason)
  ) {
    const snap = getSyncSnapshot();
    if (snap.configAvailable && snap.status === 'signed-out') {
      localSavePromptShown = true;
      showToast(
        'Dữ liệu đang lưu trên máy này. Bật tự động đồng bộ laptop & điện thoại chỉ với 1 chạm.',
        'Bật ngay',
        openCloudSyncModal,
        6500
      );
    }
  }
}

function showWelcomeIntro() {
  closeActivePopover();
  closeModal();
  closeMobileDrawer();
  mountWelcomeIntro(getState(), {
    onEnter: () => {}
  });
}

function bindGlobalShortcuts() {
  document.addEventListener('keydown', (e) => {
    if (isWelcomeIntroActive()) return;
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
  let lastDayKey = toDateKey(new Date());
  const tick = () => {
    const now = new Date();
    const curDayKey = toDateKey(now);
    if (curDayKey !== lastDayKey) {
      lastDayKey = curDayKey;
      const rolled = rolloverGoalBlocks(now);
      if (rolled > 0) render(getState(), { render: true, reason: 'midnight-rollover' });
    }
    if (heroDateNode) heroDateNode.textContent = formatVietnameseDateClock();
    applyThemeToDocument(getState());
  };
  if (clockTimer) clearInterval(clockTimer);
  clockTimer = setInterval(tick, 30000);
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator && window.location.protocol !== 'file:') {
    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloadingForSw = false;
    let lastCheckAt = Date.now();

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloadingForSw) return;
      reloadingForSw = true;
      window.location.reload();
    });

    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then((reg) => {
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState !== 'visible') return;
          if (Date.now() - lastCheckAt < 5 * 60_000) return;
          lastCheckAt = Date.now();
          reg.update().catch(() => {});
        });
      }).catch(() => {});
    });
  }
}

function handleReminderNotify(ev, info) {
  if (isLocked || isWelcomeIntroActive()) return;
  const label = info.kind === 'overdue'
    ? `Quá hạn: ${ev.title} (${ev.time})`
    : (info.kind === 'due'
        ? `Đến hạn ngay: ${ev.title} (${ev.time})`
        : `Sắp hạn (${info.minsDiff}p nữa): ${ev.title} (${ev.time})`);

  showToast(
    label,
    '✓ Hoàn thành',
    () => handleToggleCalendarDone(ev),
    10_000
  );

  if (
    getState().browserNotifications &&
    typeof Notification !== 'undefined' &&
    Notification.permission === 'granted'
  ) {
    try {
      const n = new Notification('LifeOS — Nhắc lịch', {
        body: `${label} · Chỉ ngừng khi bạn bấm Hoàn thành trong LifeOS.`,
        tag: `lifeos-ev-${ev.id}`,
        requireInteraction: true
      });
      n.onclick = () => {
        try { window.focus(); } catch {}
        focusCalendarDate(ev.date);
        if (getState().calendarCollapsed) toggleCalendarCollapsed(false);
        setActiveFilter('schedule');
        n.close();
      };
    } catch {}
  }
}

subscribe(render);
bindGlobalShortcuts();
rolloverGoalBlocks();
render(getState(), { render: true });
if (getState().showWelcomeIntro !== false) {
  showWelcomeIntro();
}
subscribeSync(updateSyncChip);
subscribeGcal(() => {
  // Keep header GCal button status crisp if auth changes without triggering full page re-renders during typing
  const gcalBtn = pageHost?.querySelector('.lo-cal-gcal-btn');
  if (gcalBtn) {
    const connected = getGcalStatusSnapshot().connected;
    gcalBtn.classList.toggle('is-connected', connected);
    const lbl = gcalBtn.querySelector('span');
    if (lbl) lbl.textContent = connected ? 'GCal · Đã kết nối' : 'Google Calendar';
  }
});
loadGoogleCalendarConfig();
initCloudSync({
  onRemoteApplied: () => showToast('Đã cập nhật dữ liệu mới từ thiết bị khác.')
});
startReminderEngine({ onNotifyDue: handleReminderNotify });
startClock();
registerServiceWorker();
setTimeout(() => {
  pruneOrphanAttachmentBlobs(getState()).catch(() => {});
}, 1500);


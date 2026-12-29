/* LifeOS Application Shell & Orchestrator */
import {
  clearNode,
  decryptBackupData,
  el,
  encryptBackupData,
  sanitizeWorkspaceState,
  wipeDeviceData
} from './security.js';
import {
  attachPopover,
  closeActivePopover,
  createIconNode,
  createUiIcon,
  openIconPicker
} from './icons.js';
import {
  THEMES,
  addBlock,
  canUndo,
  getState,
  removeBlock,
  replaceWorkspace,
  resetWorkspaceEmpty,
  resolveEffectiveTheme,
  setTheme,
  subscribe,
  undo,
  updateSettings
} from './storage.js';
import { WIDGET_META, createCardElement } from '../widgets/registry.js';
import {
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
let lastFocusedBlockId = null;

// Static shell references updated cleanly without losing header input focus
let clockNode = null;
let workspaceIconBtn = null;
let workspaceTitleInput = null;
let themeLabelNode = null;
let aiModePill = null;
let aiReplyHost = null;
let mainRegion = null;
let privacyOverlay = null;
let headerBuilt = false;

function formatVietnameseDateClock(date = new Date()) {
  const days = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];
  const dName = days[date.getDay()];
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mi = String(date.getMinutes()).padStart(2, '0');
  return { dateStr: `${dName}, ${dd}/${mm}`, timeStr: `${hh}:${mi}` };
}

function applyThemeToDocument(st) {
  const effective = resolveEffectiveTheme(st);
  document.documentElement.setAttribute('data-theme', effective);
  const themeObj = THEMES.find((t) => t.id === effective) || THEMES[0];
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', themeObj.bg);
  if (themeLabelNode) {
    themeLabelNode.textContent = st.autoNight ? `${themeObj.name} · Tự động` : themeObj.name;
  }
}

function showToast(message, actionLabel = null, onAction = null, duration = 5500) {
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
  if (removed) {
    showToast(`Đã xóa "${removed.title}"`, 'Hoàn tác', () => undo());
  }
}

function renderAiReply() {
  if (!aiReplyHost) return;
  clearNode(aiReplyHost);
  if (!currentReply) return;
  const bar = el('div', { className: 'lo-ai-reply', role: 'status' }, [
    el('div', { className: 'lo-ai-reply-text' }, [
      el('span', { className: 'lo-ai-reply-glyph', text: '✦', 'aria-hidden': 'true' }),
      el('span', { text: currentReply })
    ]),
    el('button', {
      type: 'button',
      className: 'lo-card-ctrl',
      'aria-label': 'Đóng phản hồi',
      onClick: () => {
        currentReply = null;
        renderAiReply();
      }
    }, [createUiIcon('close')])
  ]);
  aiReplyHost.appendChild(bar);
}

function setAiReply(msg) {
  currentReply = msg;
  renderAiReply();
  if (aiReplyTimer) clearTimeout(aiReplyTimer);
  if (msg) {
    aiReplyTimer = setTimeout(() => {
      currentReply = null;
      renderAiReply();
    }, 6500);
  }
}

function closeModal() {
  clearNode(overlayRoot);
}

function openModalShell(title, bodyContent, onClose = null) {
  closeActivePopover();
  clearNode(overlayRoot);
  const closeFn = () => {
    closeModal();
    if (typeof onClose === 'function') onClose();
  };

  const backdrop = el('div', {
    className: 'lo-modal-backdrop',
    onClick: (e) => {
      if (e.target === backdrop) closeFn();
    }
  }, [
    el('div', { className: 'lo-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, [
      el('header', { className: 'lo-modal-head' }, [
        el('h2', { className: 'lo-modal-title', text: title }),
        el('button', {
          type: 'button',
          className: 'lo-icon-btn',
          'aria-label': 'Đóng',
          onClick: closeFn
        }, [createUiIcon('close')])
      ]),
      el('div', { className: 'lo-modal-body' }, Array.isArray(bodyContent) ? bodyContent : [bodyContent])
    ])
  ]);

  overlayRoot.appendChild(backdrop);
  return closeFn;
}

function openThemePopover(anchorEl) {
  const st = getState();
  const effective = resolveEffectiveTheme(st);

  const options = THEMES.map((t) =>
    el('button', {
      type: 'button',
      className: `lo-theme-option${effective === t.id ? ' is-active' : ''}`,
      onClick: () => {
        setTheme(t.id);
        closeActivePopover();
      }
    }, [
      el('span', {
        className: 'lo-theme-preview',
        style: { backgroundColor: t.bg }
      }, [
        el('span', {
          className: 'lo-theme-preview-dot',
          style: { backgroundColor: t.accent }
        })
      ]),
      el('div', null, [
        el('div', { className: 'lo-theme-name', text: t.name }),
        el('div', { className: 'lo-theme-sub', text: t.desc })
      ]),
      effective === t.id ? el('span', { className: 'lo-theme-check', text: '✓', 'aria-hidden': 'true' }) : null
    ])
  );

  const pop = el('div', { className: 'lo-popover', role: 'dialog', 'aria-label': 'Chọn bảng màu' }, [
    el('div', { className: 'lo-pop-title', text: 'Bảng màu không gian' }),
    el('div', { className: 'lo-theme-list' }, options)
  ]);

  attachPopover(pop, anchorEl);
}

function openCreateModal() {
  const grid = el('div', { className: 'lo-create-grid' },
    WIDGET_META.map((m) =>
      el('button', {
        type: 'button',
        className: 'lo-create-tile',
        onClick: () => {
          closeModal();
          addBlock(m.type);
        }
      }, [
        el('span', { className: 'lo-create-glyph', text: m.glyph, 'aria-hidden': 'true' }),
        el('div', null, [
          el('div', { className: 'lo-create-name', text: m.name }),
          el('div', { className: 'lo-create-desc', text: m.desc })
        ])
      ])
    )
  );
  openModalShell('Tạo thẻ mới', [grid]);
}

function openCommandPalette() {
  closeActivePopover();
  clearNode(overlayRoot);

  const st = getState();
  const baseCommands = [
    ...WIDGET_META.map((m) => ({
      glyph: m.glyph,
      label: `Tạo thẻ ${m.name}`,
      group: 'Tạo mới',
      run: () => addBlock(m.type)
    })),
    ...THEMES.map((t) => ({
      glyph: '◈',
      label: `Đổi màu: ${t.name}`,
      group: 'Giao diện',
      run: () => setTheme(t.id)
    })),
    ...st.blocks.map((b) => ({
      glyph: b.icon && !b.icon.startsWith('svg:') ? b.icon : '◇',
      label: `Tới thẻ: ${b.title}`,
      group: 'Thẻ hiện có',
      run: () => {
        const card = document.querySelector(`[data-block-id="${b.id}"]`);
        if (card) {
          card.scrollIntoView({ behavior: 'smooth', block: 'center' });
          const inp = card.querySelector('textarea, input.lo-inline-input, input.lo-card-title');
          if (inp) inp.focus();
        }
      }
    })),
    {
      glyph: '↶',
      label: 'Hoàn tác thao tác gần nhất',
      group: 'Hệ thống',
      run: () => {
        if (!undo()) showToast('Không có thao tác nào để hoàn tác.');
      }
    },
    {
      glyph: '⌘',
      label: 'Khóa màn hình riêng tư (Alt+L)',
      group: 'Bảo mật',
      run: () => togglePrivacyLock(true)
    },
    {
      glyph: '⚙',
      label: 'Mở Cài đặt & Bảo mật',
      group: 'Hệ thống',
      run: () => openSettingsModal()
    }
  ];

  const searchInput = el('input', {
    type: 'text',
    className: 'lo-palette-input',
    placeholder: 'Tìm lệnh, tạo thẻ, đổi bảng màu...',
    'aria-label': 'Tìm lệnh nhanh'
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
      listEl.appendChild(el('div', { className: 'lo-subtle-empty', style: { padding: '12px' }, text: 'Không có lệnh phù hợp.' }));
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
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filtered.length > 0) {
        selectedIdx = (selectedIdx + 1) % filtered.length;
        renderList();
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filtered.length > 0) {
        selectedIdx = (selectedIdx - 1 + filtered.length) % filtered.length;
        renderList();
      }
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
    el('div', { className: 'lo-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Bảng lệnh nhanh' }, [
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

  // Auto-night toggle
  const autoNightToggle = el('button', {
    type: 'button',
    className: `lo-toggle${st.autoNight ? ' is-on' : ''}`,
    role: 'switch',
    'aria-checked': st.autoNight ? 'true' : 'false',
    'aria-label': 'Tự chuyển giao diện tối ban đêm',
    onClick: () => {
      const next = !getState().autoNight;
      updateSettings({ autoNight: next });
      autoNightToggle.classList.toggle('is-on', next);
      autoNightToggle.setAttribute('aria-checked', next ? 'true' : 'false');
    }
  });

  const nightSelect = el('select', {
    className: 'lo-input',
    'aria-label': 'Bảng màu ban đêm',
    onChange: () => {
      updateSettings({ nightTheme: nightSelect.value });
    }
  }, [
    el('option', { value: 'warm-wood', text: 'Đêm gỗ ấm', selected: st.nightTheme === 'warm-wood' }),
    el('option', { value: 'quiet-stone', text: 'Xám đá tĩnh', selected: st.nightTheme === 'quiet-stone' })
  ]);

  // Privacy toggle for Gemini con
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

  // AI Proxy / Session key inputs
  const proxyInput = el('input', {
    type: 'url',
    className: 'lo-input',
    placeholder: 'https://your-proxy.example/gemini',
    value: aiCfg.proxyUrl,
    autocomplete: 'off',
    'aria-label': 'Proxy URL cho Gemini con'
  });

  const keyInput = el('input', {
    type: 'password',
    className: 'lo-input',
    placeholder: 'Chỉ giữ trong RAM phiên này (tùy chọn)',
    value: aiCfg.sessionKey,
    autocomplete: 'off',
    'aria-label': 'API key phiên tạm thời'
  });

  const aiStatusNote = el('div', { className: 'lo-section-desc', text: `Chế độ hiện tại: ${getAiModeLabel()}.` });

  // Encrypted backup password input
  const backupPassInput = el('input', {
    type: 'password',
    className: 'lo-input',
    placeholder: 'Mật khẩu mã hóa (tối thiểu 4 ký tự)',
    autocomplete: 'new-password',
    'aria-label': 'Mật khẩu sao lưu AES-GCM'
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
        const text = await file.text();
        const parsed = JSON.parse(text);
        let dataToImport = parsed;
        if (parsed && parsed.format === 'lifeos-backup-encrypted') {
          const pass = backupPassInput.value;
          if (!pass) {
            backupStatus.textContent = 'Nhập mật khẩu vào ô trên trước khi mở tệp sao lưu đã mã hóa.';
            backupStatus.style.color = 'var(--lo-danger)';
            return;
          }
          dataToImport = await decryptBackupData(parsed, pass);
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
    text: 'Xóa sạch dữ liệu thiết bị',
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
      if (aiModePill) aiModePill.textContent = getAiModeLabel();
      closeModal();
      showToast('Đã xóa sạch toàn bộ dữ liệu trên thiết bị này.');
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

  const sections = [
    el('section', { className: 'lo-section' }, [
      el('div', { className: 'lo-section-title', text: 'Giao diện & Nhịp ngày đêm' }),
      el('div', { className: 'lo-field-row' }, [
        el('div', null, [
          el('div', { className: 'lo-label', text: 'Tự chuyển sang giao diện tối (19:00–06:00)' }),
          el('div', { className: 'lo-section-desc', text: 'Bảo vệ mắt buổi tối theo giờ trên thiết bị.' })
        ]),
        autoNightToggle
      ]),
      el('div', { className: 'lo-field-stack' }, [
        el('label', { className: 'lo-label', text: 'Bảng màu buổi tối' }),
        nightSelect
      ])
    ]),

    el('section', { className: 'lo-section' }, [
      el('div', { className: 'lo-section-title', text: 'Trợ lý "Gemini con" & Quyền riêng tư' }),
      el('div', { className: 'lo-security-note', text: 'Mặc định chạy cục bộ 100% (không gửi dữ liệu ra mạng). Khóa phiên chỉ lưu trong RAM của tab hiện tại và tự xóa khi đóng trình duyệt.' }),
      el('div', { className: 'lo-field-row' }, [
        el('div', null, [
          el('div', { className: 'lo-label', text: 'Chế độ riêng tư tối đa' }),
          el('div', { className: 'lo-section-desc', text: 'Không đính kèm nội dung các thẻ đang có khi gọi AI.' })
        ]),
        strictToggle
      ]),
      el('div', { className: 'lo-field-stack' }, [
        el('label', { className: 'lo-label', text: 'Proxy URL (Khuyến nghị — không lộ API key)' }),
        proxyInput
      ]),
      el('div', { className: 'lo-field-stack' }, [
        el('label', { className: 'lo-label', text: 'Hoặc API key tạm thời (chỉ sessionStorage)' }),
        keyInput
      ]),
      el('div', { className: 'lo-btn-row' }, [
        el('button', {
          type: 'button',
          className: 'lo-btn lo-btn-primary',
          text: 'Lưu cấu hình phiên',
          onClick: () => {
            try {
              saveAiConfig({ proxyUrl: proxyInput.value, sessionKey: keyInput.value });
              const label = getAiModeLabel();
              aiStatusNote.style.color = 'var(--lo-accent)';
              aiStatusNote.textContent = `Đã lưu cho phiên hiện tại: ${label}.`;
              if (aiModePill) aiModePill.textContent = label;
            } catch (err) {
              aiStatusNote.style.color = 'var(--lo-danger)';
              aiStatusNote.textContent = err.message;
            }
          }
        }),
        el('button', {
          type: 'button',
          className: 'lo-btn lo-btn-soft',
          text: 'Xóa khóa phiên',
          onClick: () => {
            clearAiConfig();
            proxyInput.value = '';
            keyInput.value = '';
            aiStatusNote.style.color = '';
            aiStatusNote.textContent = 'Đã xóa cấu hình phiên. Đang ở chế độ Cục bộ.';
            if (aiModePill) aiModePill.textContent = getAiModeLabel();
          }
        })
      ]),
      aiStatusNote
    ]),

    el('section', { className: 'lo-section' }, [
      el('div', { className: 'lo-section-title', text: 'Sao lưu & Khôi phục an toàn' }),
      el('div', { className: 'lo-section-desc', text: 'Tệp sao lưu mã hóa dùng AES-GCM 256-bit (PBKDF2 210.000 vòng) trực tiếp trên trình duyệt.' }),
      el('div', { className: 'lo-field-stack' }, [
        el('label', { className: 'lo-label', text: 'Mật khẩu mã hóa / giải mã tệp' }),
        backupPassInput
      ]),
      el('div', { className: 'lo-btn-row' }, [
        el('button', {
          type: 'button',
          className: 'lo-btn lo-btn-soft',
          text: 'Xuất JSON mã hóa',
          onClick: async () => {
            try {
              const envelope = await encryptBackupData(getState(), backupPassInput.value);
              const dateTag = new Date().toISOString().slice(0, 10);
              triggerDownloadJson(envelope, `lifeos-encrypted-${dateTag}.json`);
              backupStatus.style.color = 'var(--lo-accent)';
              backupStatus.textContent = 'Đã tải tệp sao lưu mã hóa AES-GCM.';
            } catch (err) {
              backupStatus.style.color = 'var(--lo-danger)';
              backupStatus.textContent = err.message;
            }
          }
        }),
        el('button', {
          type: 'button',
          className: 'lo-btn lo-btn-soft',
          text: 'Xuất JSON thường',
          onClick: () => {
            const dateTag = new Date().toISOString().slice(0, 10);
            triggerDownloadJson(getState(), `lifeos-backup-${dateTag}.json`);
            backupStatus.style.color = 'var(--lo-ink-secondary)';
            backupStatus.textContent = 'Đã tải tệp JSON thường (hãy bảo quản riêng tư).';
          }
        }),
        el('button', {
          type: 'button',
          className: 'lo-btn lo-btn-soft',
          text: 'Nhập tệp JSON',
          onClick: () => fileInput.click()
        }),
        fileInput
      ]),
      backupStatus
    ]),

    el('section', { className: 'lo-section' }, [
      el('div', { className: 'lo-section-title', text: 'Đăng xuất thiết bị lạ' }),
      el('div', { className: 'lo-section-desc', text: 'Xóa sạch thẻ, cấu hình phiên, cache cục bộ và đưa màn hình về khung trống ban đầu.' }),
      el('div', { className: 'lo-btn-row' }, [wipeInitBtn, dangerConfirmWrap])
    ])
  ];

  openModalShell('Cài đặt & Bảo mật', sections);
}

function togglePrivacyLock(forceState) {
  isLocked = typeof forceState === 'boolean' ? forceState : !isLocked;
  if (isLocked) {
    closeActivePopover();
    closeModal();
    if (!privacyOverlay) {
      privacyOverlay = el('div', { className: 'lo-privacy-shield', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Màn hình riêng tư' }, [
        el('div', { className: 'lo-privacy-glyph', text: '◇', 'aria-hidden': 'true' }),
        el('div', { className: 'lo-privacy-title', text: 'Không gian đang được che tạm' }),
        el('div', { className: 'lo-privacy-sub', text: 'Dữ liệu cá nhân của bạn được ẩn khi rời bàn. Nhấn mở lại hoặc phím Alt+L.' }),
        el('button', {
          type: 'button',
          className: 'lo-btn lo-btn-primary',
          text: 'Mở lại không gian',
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

function buildAppShell() {
  const st = getState();
  const { dateStr, timeStr } = formatVietnameseDateClock();

  workspaceIconBtn = el('button', {
    type: 'button',
    className: 'lo-workspace-icon',
    title: 'Đổi biểu tượng không gian',
    'aria-label': 'Đổi biểu tượng không gian',
    onClick: () => {
      openIconPicker(workspaceIconBtn, getState().workspaceIcon, (newKey) => {
        updateSettings({ workspaceIcon: newKey });
      });
    }
  }, [createIconNode(st.workspaceIcon)]);

  workspaceTitleInput = el('input', {
    type: 'text',
    className: 'lo-title-input',
    value: st.workspaceTitle,
    'aria-label': 'Tên không gian làm việc',
    placeholder: 'Không gian hôm nay'
  });

  workspaceTitleInput.addEventListener('input', () => {
    updateSettings({ workspaceTitle: workspaceTitleInput.value }, { render: false });
  });

  workspaceTitleInput.addEventListener('blur', () => {
    if (!workspaceTitleInput.value.trim()) {
      workspaceTitleInput.value = 'Không gian hôm nay';
      updateSettings({ workspaceTitle: 'Không gian hôm nay' }, { render: false });
    }
  });

  clockNode = el('span', { className: 'tabular', text: `${dateStr} · ${timeStr}` });
  const modeHint = el('span', { text: 'Lưu cục bộ' });

  themeLabelNode = el('span', { className: 'lo-theme-label', text: THEMES[0].name });
  const themeBtn = el('button', {
    type: 'button',
    className: 'lo-theme-trigger',
    title: 'Đổi bảng màu',
    'aria-label': 'Đổi bảng màu',
    onClick: () => openThemePopover(themeBtn)
  }, [
    el('span', { className: 'lo-swatch-mini', 'aria-hidden': 'true' }),
    themeLabelNode
  ]);

  const cmdBtn = el('button', {
    type: 'button',
    className: 'lo-btn lo-btn-soft',
    title: 'Bảng lệnh nhanh (Ctrl+K)',
    'aria-label': 'Mở bảng lệnh nhanh',
    onClick: openCommandPalette
  }, [
    createUiIcon('search'),
    el('span', { className: 'lo-kbd lo-kbd-hide-sm', text: '⌘K' })
  ]);

  const lockBtn = el('button', {
    type: 'button',
    className: 'lo-icon-btn',
    title: 'Che màn hình riêng tư (Alt+L)',
    'aria-label': 'Che màn hình riêng tư',
    onClick: () => togglePrivacyLock(true)
  }, [createUiIcon('lock')]);

  const settingsBtn = el('button', {
    type: 'button',
    className: 'lo-icon-btn',
    title: 'Cài đặt & Bảo mật',
    'aria-label': 'Cài đặt & Bảo mật',
    onClick: openSettingsModal
  }, [createUiIcon('settings')]);

  const createBtn = el('button', {
    type: 'button',
    className: 'lo-btn lo-btn-primary',
    onClick: openCreateModal
  }, [
    createUiIcon('plus'),
    el('span', { text: 'Tạo thẻ' })
  ]);

  const header = el('header', { className: 'lo-header' }, [
    el('div', { className: 'lo-brand' }, [
      workspaceIconBtn,
      el('div', { className: 'lo-title-wrap' }, [
        el('h1', { className: 'sr-only', text: 'LifeOS — Không gian hằng ngày' }),
        workspaceTitleInput,
        el('div', { className: 'lo-meta-line' }, [
          clockNode,
          el('span', { className: 'lo-meta-dot', 'aria-hidden': 'true' }),
          modeHint
        ])
      ])
    ]),
    el('nav', { className: 'lo-actions', 'aria-label': 'Công cụ nhanh' }, [
      themeBtn,
      createBtn,
      cmdBtn,
      lockBtn,
      settingsBtn
    ])
  ]);

  mainRegion = el('main', { className: 'lo-main' });

  // Floating "Gemini con" AI Command Bar
  const aiInput = el('input', {
    type: 'text',
    className: 'lo-ai-input',
    placeholder: 'Nhắn lệnh tiếng Việt cho Gemini con...',
    'aria-label': 'Thanh lệnh trợ lý Gemini con'
  });

  aiModePill = el('span', { className: 'lo-ai-mode-pill', text: getAiModeLabel() });
  aiReplyHost = el('div', { style: { width: '100%', display: 'flex', justifyContent: 'center' } });

  const aiForm = el('form', {
    className: 'lo-ai-bar',
    onSubmit: async (e) => {
      e.preventDefault();
      const cmd = aiInput.value.trim();
      if (!cmd) return;
      aiInput.value = '';
      aiInput.disabled = true;
      try {
        const res = await runAgentCommand(cmd);
        if (aiModePill) aiModePill.textContent = res.mode;
        setAiReply(res.reply);
      } catch (err) {
        setAiReply(err.message || 'Không thể xử lý lệnh.');
      } finally {
        aiInput.disabled = false;
        aiInput.focus();
      }
    }
  }, [
    el('span', { className: 'lo-ai-mark', text: '✦', 'aria-hidden': 'true' }),
    aiInput,
    aiModePill,
    el('button', {
      type: 'submit',
      className: 'lo-ai-send',
      'aria-label': 'Gửi lệnh',
      title: 'Thực hiện lệnh'
    }, [createUiIcon('send')])
  ]);

  const dock = el('div', { className: 'lo-dock' }, [aiReplyHost, aiForm]);

  const shell = el('div', { className: 'lo-app' }, [header, mainRegion]);
  clearNode(rootEl);
  rootEl.appendChild(shell);
  document.body.appendChild(dock);

  headerBuilt = true;
}

function renderMainContent(st, meta = {}) {
  clearNode(mainRegion);

  if (st.blocks.length === 0) {
    const chips = el('div', { className: 'lo-quick-chips' },
      WIDGET_META.map((m) =>
        el('button', {
          type: 'button',
          className: 'lo-chip',
          onClick: () => addBlock(m.type)
        }, [
          el('span', { className: 'lo-chip-glyph', text: m.glyph, 'aria-hidden': 'true' }),
          el('span', { text: m.name })
        ])
      )
    );

    const empty = el('section', { className: 'lo-empty', 'aria-label': 'Không gian trống' }, [
      el('div', { className: 'lo-empty-glyph', text: '◇', 'aria-hidden': 'true' }),
      el('h2', { className: 'lo-empty-title', text: 'Trang giấy hôm nay đang trống' }),
      el('p', {
        className: 'lo-empty-desc',
        text: 'Chọn một khối bên dưới để bắt đầu, hoặc gõ lệnh tiếng Việt vào thanh Gemini con ở đáy màn hình.'
      }),
      chips,
      el('div', { className: 'lo-empty-hint' }, [
        el('span', { className: 'lo-kbd', text: 'Ctrl+K' }),
        el('span', { text: 'mở nhanh bảng lệnh' })
      ])
    ]);
    mainRegion.appendChild(empty);
    return;
  }

  const grid = el('div', { className: 'lo-grid' });
  for (const blk of st.blocks) {
    const card = createCardElement(blk, { onDelete: handleDeleteBlock });
    if (card) grid.appendChild(card);
  }
  mainRegion.appendChild(grid);

  if (meta.focusBlockId) {
    lastFocusedBlockId = meta.focusBlockId;
    requestAnimationFrame(() => {
      const card = mainRegion.querySelector(`[data-block-id="${lastFocusedBlockId}"]`);
      if (!card) return;
      const focusTarget = card.querySelector('textarea, input.lo-inline-input, input.lo-counter-num');
      if (focusTarget) focusTarget.focus();
    });
  }
}

function render(st, meta = { render: true }) {
  applyThemeToDocument(st);
  if (!headerBuilt) buildAppShell();

  if (workspaceIconBtn) {
    clearNode(workspaceIconBtn);
    workspaceIconBtn.appendChild(createIconNode(st.workspaceIcon));
  }
  if (workspaceTitleInput && document.activeElement !== workspaceTitleInput) {
    workspaceTitleInput.value = st.workspaceTitle;
  }
  if (meta.render !== false) {
    renderMainContent(st, meta);
  }
}

function bindGlobalShortcuts() {
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (overlayRoot.firstChild) {
        closeModal();
      } else {
        openCommandPalette();
      }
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
    const { dateStr, timeStr } = formatVietnameseDateClock();
    if (clockNode) clockNode.textContent = `${dateStr} · ${timeStr}`;
    applyThemeToDocument(getState());
  };
  if (clockTimer) clearInterval(clockTimer);
  clockTimer = setInterval(tick, 30000);
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator && window.location.protocol !== 'file:') {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {
        // Ignore SW errors in preview iframes or restricted contexts
      });
    });
  }
}

// Boot
subscribe(render);
bindGlobalShortcuts();
render(getState(), { render: true });
startClock();
registerServiceWorker();

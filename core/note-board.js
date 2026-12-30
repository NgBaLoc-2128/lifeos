/* LifeOS Photorealistic Bulletin Board ("Bảng ghi chú") with Pinned Sticky Notes */
import { PRIORITY_META, clearNode, el, sanitizePriority } from './security.js';
import { closeActivePopover, createUiIcon } from './icons.js';
import { getActiveBlocks, toggleBoardCollapsed, updateBlock } from './storage.js';

export function countWords(text) {
  const trimmed = String(text || '').trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

export function getStickyTiltDeg(id) {
  const str = String(id || 'note');
  let hash = 0;
  for (let i = 0; i < str.length; i += 1) {
    hash = ((hash << 5) - hash + str.charCodeAt(i)) | 0;
  }
  const normalized = (Math.abs(hash) % 361) / 100; // 0.00 .. 3.60
  return Number((normalized - 1.8).toFixed(2)); // -1.80 .. +1.80 deg
}

function autoResizeNoteArea(textarea) {
  textarea.style.height = 'auto';
  textarea.style.height = `${Math.max(220, textarea.scrollHeight)}px`;
}

export function openStickyNoteModal(blockId, callbacks = {}) {
  const block = getActiveBlocks().find((b) => b.id === blockId && b.type === 'note');
  if (!block) return false;

  const overlayRoot = document.getElementById('overlay-root');
  if (!overlayRoot) return false;

  if (typeof callbacks.onBeforeOpen === 'function') callbacks.onBeforeOpen();
  closeActivePopover();
  clearNode(overlayRoot);

  let currentPriority = sanitizePriority(block.priority);
  let titleTimer = null;
  let bodyTimer = null;
  let closed = false;

  const titleInput = el('input', {
    type: 'text',
    className: 'lo-sticky-modal-title',
    value: block.title || 'Sổ ghi chú',
    spellcheck: 'false',
    placeholder: 'Tiêu đề ghi chú...',
    'aria-label': 'Tiêu đề ghi chú'
  });

  const bodyArea = el('textarea', {
    className: 'lo-sticky-modal-area',
    placeholder: 'Viết nội dung chú thích chi tiết tại đây...',
    'aria-label': 'Nội dung chú thích',
    rows: 8
  });
  bodyArea.value = block.data?.text || '';

  const metaNode = el('span', {
    className: 'lo-sticky-modal-meta',
    text: `${countWords(bodyArea.value)} từ · Tự động lưu`
  });

  const sheet = el('div', {
    className: 'lo-sticky-modal',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': `Ghi chú: ${block.title || 'Sổ ghi chú'}`,
    dataset: { priority: currentPriority }
  });

  const persistTitle = () => {
    const nextTitle = titleInput.value.trim() || 'Sổ ghi chú';
    updateBlock(
      blockId,
      (blk) => {
        blk.title = nextTitle;
        return blk;
      },
      { recordUndo: false, render: false }
    );
  };

  const persistBody = () => {
    const nextText = bodyArea.value;
    updateBlock(
      blockId,
      (blk) => {
        blk.data.text = nextText;
        return blk;
      },
      { recordUndo: false, render: false }
    );
  };

  const flushPending = () => {
    if (titleTimer) {
      clearTimeout(titleTimer);
      titleTimer = null;
    }
    if (bodyTimer) {
      clearTimeout(bodyTimer);
      bodyTimer = null;
    }
    persistTitle();
    persistBody();
  };

  const closeNoteModal = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onEscKey);
    flushPending();
    clearNode(overlayRoot);
    if (typeof callbacks.onClosed === 'function') callbacks.onClosed();
  };

  const onEscKey = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeNoteModal();
    }
  };
  document.addEventListener('keydown', onEscKey);

  titleInput.addEventListener('input', () => {
    if (titleTimer) clearTimeout(titleTimer);
    titleTimer = setTimeout(persistTitle, 200);
  });
  titleInput.addEventListener('blur', persistTitle);

  bodyArea.addEventListener('input', () => {
    autoResizeNoteArea(bodyArea);
    metaNode.textContent = `${countWords(bodyArea.value)} từ · Tự động lưu`;
    if (bodyTimer) clearTimeout(bodyTimer);
    bodyTimer = setTimeout(persistBody, 200);
  });
  bodyArea.addEventListener('blur', persistBody);

  const prioRow = el('div', { className: 'lo-sticky-prio-row', role: 'group', 'aria-label': 'Màu giấy note' });
  const renderPrioChips = () => {
    clearNode(prioRow);
    for (const p of PRIORITY_META) {
      const isActive = currentPriority === p.id;
      prioRow.appendChild(
        el('button', {
          type: 'button',
          className: `lo-sticky-prio-chip${isActive ? ' is-active' : ''}`,
          title: `${p.label} — ${p.desc}`,
          'aria-pressed': isActive ? 'true' : 'false',
          onClick: () => {
            currentPriority = p.id;
            sheet.dataset.priority = currentPriority;
            updateBlock(
              blockId,
              (blk) => {
                blk.priority = currentPriority;
                return blk;
              },
              { recordUndo: true, render: false }
            );
            renderPrioChips();
          }
        }, [
          el('span', { className: 'lo-sticky-chip-dot', dataset: { priority: p.id }, 'aria-hidden': 'true' }),
          el('span', { text: p.label })
        ])
      );
    }
  };
  renderPrioChips();

  const header = el('div', { className: 'lo-sticky-modal-head' }, [
    prioRow,
    el('button', {
      type: 'button',
      className: 'lo-sticky-close-btn',
      'aria-label': 'Đóng ghi chú',
      title: 'Đóng',
      onClick: closeNoteModal
    }, [createUiIcon('close')])
  ]);

  const footer = el('footer', { className: 'lo-sticky-modal-foot' }, [
    metaNode,
    el('div', { className: 'lo-btn-row' }, [
      el('button', {
        type: 'button',
        className: 'lo-sticky-del-btn',
        text: 'Gỡ khỏi bảng',
        onClick: () => {
          closed = true;
          document.removeEventListener('keydown', onEscKey);
          if (titleTimer) clearTimeout(titleTimer);
          if (bodyTimer) clearTimeout(bodyTimer);
          clearNode(overlayRoot);
          if (typeof callbacks.onDeleteNote === 'function') callbacks.onDeleteNote(blockId);
        }
      }),
      el('button', {
        type: 'button',
        className: 'lo-sticky-done-btn',
        text: 'Xong',
        onClick: closeNoteModal
      })
    ])
  ]);

  sheet.appendChild(el('span', { className: 'lo-sticky-modal-pin', dataset: { priority: currentPriority }, 'aria-hidden': 'true' }));
  sheet.appendChild(header);
  sheet.appendChild(titleInput);
  sheet.appendChild(bodyArea);
  sheet.appendChild(footer);

  // Sync pin color with priority selection live
  const origRenderChips = renderPrioChips;
  const pinEl = sheet.querySelector('.lo-sticky-modal-pin');
  const syncPinObserver = () => {
    if (pinEl) pinEl.dataset.priority = currentPriority;
  };
  prioRow.addEventListener('click', () => requestAnimationFrame(syncPinObserver));
  void origRenderChips;

  const backdrop = el('div', {
    className: 'lo-modal-backdrop lo-sticky-backdrop',
    onClick: (e) => {
      if (e.target === backdrop) closeNoteModal();
    }
  }, [sheet]);

  overlayRoot.appendChild(backdrop);
  requestAnimationFrame(() => {
    autoResizeNoteArea(bodyArea);
    if (!bodyArea.value.trim()) {
      bodyArea.focus();
    }
  });
  return true;
}

export function createNoteBoardElement(st, callbacks = {}) {
  const noteBlocks = getActiveBlocks(st).filter((b) => b.type === 'note');
  const collapsed = Boolean(st?.boardCollapsed);
  const countLabel = noteBlocks.length > 0 ? `${noteBlocks.length} giấy note` : 'Trống';

  const head = el('header', { className: 'lo-board-head' }, [
    el('div', { className: 'lo-board-head-left' }, [
      el('span', { className: 'lo-board-head-icon', 'aria-hidden': 'true' }, [createUiIcon('pin')]),
      el('h2', { className: 'lo-board-title', text: 'Bảng ghi chú' }),
      el('span', { className: 'lo-board-count tabular', text: countLabel })
    ]),
    el('div', { className: 'lo-board-head-right' }, [
      el('button', {
        type: 'button',
        id: 'board-add-note-btn',
        className: 'lo-btn lo-btn-primary lo-board-add-btn',
        onClick: () => {
          if (typeof callbacks.onAddNote === 'function') callbacks.onAddNote();
        }
      }, [createUiIcon('plus'), el('span', { text: 'Dán giấy note' })]),
      el('button', {
        type: 'button',
        className: `lo-cal-toggle-btn${collapsed ? ' is-collapsed' : ''}`,
        'aria-label': collapsed ? 'Mở bảng ghi chú' : 'Thu gọn bảng ghi chú',
        'aria-expanded': collapsed ? 'false' : 'true',
        title: collapsed ? 'Mở bảng ghi chú' : 'Thu gọn bảng ghi chú',
        onClick: () => toggleBoardCollapsed(!collapsed)
      }, [
        el('span', { className: 'lo-cal-toggle-text lo-hide-sm', text: collapsed ? 'Mở bảng' : 'Thu gọn' }),
        createUiIcon('chevronDown')
      ])
    ])
  ]);

  const section = el('section', {
    className: `lo-board-section${collapsed ? ' is-collapsed' : ''}`,
    'aria-label': 'Bảng ghi chú'
  }, [head]);

  if (collapsed) return section;

  const surface = el('div', { className: 'lo-board-surface' });

  if (noteBlocks.length === 0) {
    surface.appendChild(
      el('div', { className: 'lo-board-empty' }, [
        el('div', { className: 'lo-board-empty-title', text: 'Bảng ghi chú đang trống' }),
        el('p', {
          className: 'lo-board-empty-desc',
          text: 'Dán các mẩu giấy note lên bảng — nhấn vào từng giấy để mở xem và chỉnh sửa nội dung.'
        }),
        el('button', {
          type: 'button',
          className: 'lo-btn lo-btn-primary',
          onClick: () => {
            if (typeof callbacks.onAddNote === 'function') callbacks.onAddNote();
          }
        }, [createUiIcon('plus'), el('span', { text: 'Dán giấy note đầu tiên' })])
      ])
    );
  } else {
    const grid = el('div', { className: 'lo-sticky-grid' });
    noteBlocks.forEach((blk, idx) => {
      const priority = sanitizePriority(blk.priority);
      const prioMeta = PRIORITY_META.find((p) => p.id === priority) || PRIORITY_META[0];
      const text = String(blk.data?.text || '');
      const words = countWords(text);
      const preview = text.trim();

      const sticky = el('button', {
        type: 'button',
        className: 'lo-sticky',
        dataset: { blockId: blk.id, priority },
        'aria-label': `Mở ghi chú ${blk.title || 'Sổ ghi chú'}${priority !== 'none' ? ` (${prioMeta.label})` : ''}`,
        onClick: () => {
          if (typeof callbacks.onOpenNote === 'function') callbacks.onOpenNote(blk.id);
        }
      }, [
        el('span', { className: 'lo-sticky-pin', dataset: { priority }, 'aria-hidden': 'true' }),
        priority !== 'none' ? el('span', { className: 'lo-sticky-prio', text: prioMeta.label }) : null,
        el('span', { className: 'lo-sticky-title', text: blk.title || 'Sổ ghi chú' }),
        el('span', {
          className: `lo-sticky-preview${preview ? '' : ' is-empty'}`,
          text: preview || 'Nhấn để viết nội dung...'
        }),
        el('span', { className: 'lo-sticky-foot' }, [
          el('span', { className: 'tabular', text: `${words} từ` }),
          el('span', { className: 'lo-sticky-open-hint', text: 'Nhấn để mở' })
        ])
      ]);

      sticky.style.setProperty('--note-rot', `${getStickyTiltDeg(blk.id)}deg`);
      sticky.style.setProperty('--stagger-i', String(Math.min(idx, 8)));
      grid.appendChild(sticky);
    });
    surface.appendChild(grid);
  }

  section.appendChild(el('div', { className: 'lo-board-frame' }, [surface]));
  return section;
}

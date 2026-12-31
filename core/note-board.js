/* LifeOS Photorealistic Bulletin Board ("Bảng ghi chú") with Pinned Sticky Notes & Attachments */
import { PRIORITY_META, clearNode, el, sanitizePriority } from './security.js';
import { closeActivePopover, createUiIcon } from './icons.js';
import { getActiveBlocks, toggleBoardCollapsed, updateBlock } from './storage.js';
import {
  closeActiveAttachmentViewer,
  collectAttachmentBlobIds,
  deleteAttachmentBlobs,
  extractDroppedEntries,
  formatFileSize,
  getAttachmentBlob,
  getFileBadgeLabel,
  openAttachmentItem,
  processFilesAsAttachments,
  processFolderFilesAsAttachment,
  summarizeAttachments
} from './note-attachments.js';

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
  textarea.style.height = `${Math.max(180, textarea.scrollHeight)}px`;
}

function supportsDirectoryPicker() {
  if (typeof document === 'undefined') return false;
  const probe = document.createElement('input');
  return 'webkitdirectory' in probe || 'directory' in probe;
}

export function createAttachmentControls({ blockId, initialAttachments, onChange, onToast, idPrefix = 'sticky', compact = false }) {
  let attachments = Array.isArray(initialAttachments) ? initialAttachments.map((a) => ({ ...a })) : [];
  const tempObjectUrls = new Set();

  const cleanupUrls = () => {
    for (const url of tempObjectUrls) {
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        try {
          URL.revokeObjectURL(url);
        } catch {}
      }
    }
    tempObjectUrls.clear();
  };

  const imgInput = el('input', {
    type: 'file',
    accept: 'image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif',
    multiple: true,
    className: 'lo-sr-file-input',
    tabindex: '-1',
    'aria-hidden': 'true'
  });

  const fileInput = el('input', {
    type: 'file',
    multiple: true,
    className: 'lo-sr-file-input',
    tabindex: '-1',
    'aria-hidden': 'true'
  });

  const folderInput = el('input', {
    type: 'file',
    multiple: true,
    className: 'lo-sr-file-input',
    tabindex: '-1',
    'aria-hidden': 'true'
  });
  const canPickFolder = supportsDirectoryPicker();
  if (canPickFolder) {
    folderInput.setAttribute('webkitdirectory', '');
    folderInput.setAttribute('directory', '');
  }

  const imgRow = el('div', { className: 'lo-attach-img-row' });
  const chipList = el('div', { className: 'lo-attach-chip-list' });
  const trayEl = el('div', { className: 'lo-attach-tray' }, [imgRow, chipList]);

  const notifyChange = () => {
    if (typeof onChange === 'function') onChange(attachments);
  };

  const persistAttachments = (nextList) => {
    attachments = nextList;
    updateBlock(
      blockId,
      (blk) => {
        if (!blk.data || typeof blk.data !== 'object') blk.data = { text: '' };
        if (nextList.length > 0) blk.data.attachments = nextList;
        else delete blk.data.attachments;
        return blk;
      },
      { recordUndo: true, render: false }
    );
    renderTray();
    notifyChange();
  };

  const handleRemove = (attId) => {
    const target = attachments.find((a) => a.id === attId);
    if (!target) return;
    const nextList = attachments.filter((a) => a.id !== attId);
    persistAttachments(nextList);
    const blobIds = collectAttachmentBlobIds(target);
    if (blobIds.length > 0) {
      deleteAttachmentBlobs(blobIds).catch(() => {});
    }
    onToast?.(`Đã gỡ "${target.name}".`);
  };

  const renderTray = () => {
    cleanupUrls();
    clearNode(imgRow);
    clearNode(chipList);

    const imgAtts = attachments.filter((a) => a.kind === 'image');
    const otherAtts = attachments.filter((a) => a.kind !== 'image');

    imgRow.style.display = imgAtts.length > 0 ? 'flex' : 'none';
    chipList.style.display = otherAtts.length > 0 ? 'flex' : 'none';
    trayEl.style.display = attachments.length > 0 ? 'flex' : 'none';

    for (const att of imgAtts) {
      const thumbImg = el('img', {
        className: 'lo-attach-thumb-img',
        alt: att.name || 'Ảnh đính kèm',
        decoding: 'async'
      });
      const fallbackIcon = el('span', { className: 'lo-attach-thumb-fallback', 'aria-hidden': 'true' }, [
        createUiIcon('image')
      ]);

      if (att.thumb) {
        thumbImg.src = att.thumb;
        fallbackIcon.style.display = 'none';
      } else {
        thumbImg.style.display = 'none';
        getAttachmentBlob(att.id).then((rec) => {
          if (!rec?.blob || !thumbImg.isConnected) return;
          if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
            const url = URL.createObjectURL(rec.blob);
            tempObjectUrls.add(url);
            thumbImg.src = url;
            thumbImg.style.display = 'block';
            fallbackIcon.style.display = 'none';
          }
        }).catch(() => {});
      }

      const openBtn = el('button', {
        type: 'button',
        className: 'lo-attach-thumb-btn',
        title: `${att.name || 'Ảnh'} — nhấn để xem lớn`,
        'aria-label': `Xem ảnh lớn: ${att.name || 'Ảnh đính kèm'}`,
        onClick: () => openAttachmentItem(att, attachments, { onToast })
      }, [thumbImg, fallbackIcon]);

      const rmBtn = el('button', {
        type: 'button',
        className: 'lo-attach-remove-btn',
        title: `Gỡ ảnh ${att.name || ''}`,
        'aria-label': `Gỡ ảnh ${att.name || ''}`,
        onClick: (e) => {
          e.stopPropagation();
          handleRemove(att.id);
        }
      }, [createUiIcon('close')]);

      imgRow.appendChild(el('div', { className: 'lo-attach-thumb-wrap' }, [openBtn, rmBtn]));
    }

    for (const att of otherAtts) {
      const isFolder = att.kind === 'folder';
      const metaText = isFolder
        ? `${att.fileCount ?? (Array.isArray(att.entries) ? att.entries.length : 0)} tệp · ${formatFileSize(att.size)}`
        : `${formatFileSize(att.size)}${att.stored === false ? ' · Chỉ lưu tên' : ''}`;

      const badge = isFolder
        ? el('span', { className: 'lo-attach-chip-badge is-folder', 'aria-hidden': 'true' }, [createUiIcon('folder')])
        : el('span', { className: 'lo-attach-chip-badge', text: getFileBadgeLabel(att.name, att.mime) });

      const mainBtn = el('button', {
        type: 'button',
        className: 'lo-attach-chip-main',
        title: isFolder ? `Mở xem thư mục ${att.name}` : `Mở / tải tệp ${att.name}`,
        onClick: () => openAttachmentItem(att, attachments, { onToast })
      }, [
        badge,
        el('span', { className: 'lo-attach-chip-text' }, [
          el('span', { className: 'lo-attach-chip-name', text: att.name }),
          el('span', { className: 'lo-attach-chip-meta tabular', text: metaText })
        ])
      ]);

      const rmBtn = el('button', {
        type: 'button',
        className: 'lo-attach-chip-remove',
        title: `Gỡ ${isFolder ? 'thư mục' : 'tệp'} ${att.name}`,
        'aria-label': `Gỡ ${att.name}`,
        onClick: (e) => {
          e.stopPropagation();
          handleRemove(att.id);
        }
      }, [createUiIcon('close')]);

      chipList.appendChild(
        el('div', { className: `lo-attach-chip${isFolder ? ' is-folder' : ''}` }, [mainBtn, rmBtn])
      );
    }
  };

  let busy = false;
  const runBusy = async (fn) => {
    if (busy) return;
    busy = true;
    barEl.classList.add('is-busy');
    try {
      await fn();
    } finally {
      busy = false;
      barEl.classList.remove('is-busy');
    }
  };

  const addLooseFiles = async (files) => {
    const list = Array.from(files || []).filter(Boolean);
    if (list.length === 0) return;
    await runBusy(async () => {
      const { attachments: added, notices } = await processFilesAsAttachments(list, blockId, attachments.length);
      if (added.length > 0) {
        persistAttachments([...attachments, ...added]);
        const sum = summarizeAttachments(added);
        onToast?.(`Đã đính kèm ${sum.label}.`);
      }
      for (const msg of notices) onToast?.(msg);
    });
  };

  const addFolderFiles = async (files, fallbackName) => {
    const list = Array.from(files || []).filter(Boolean);
    if (list.length === 0) return;
    if (attachments.length >= 24) {
      onToast?.('Mỗi ghi chú hỗ trợ tối đa 24 mục đính kèm.');
      return;
    }
    await runBusy(async () => {
      const { attachment, notices } = await processFolderFilesAsAttachment(list, blockId, fallbackName);
      if (attachment) {
        persistAttachments([...attachments, attachment]);
        onToast?.(`Đã đính kèm thư mục "${attachment.name}" (${attachment.fileCount} tệp).`);
      }
      for (const msg of notices) onToast?.(msg);
    });
  };

  imgInput.addEventListener('change', () => {
    const files = Array.from(imgInput.files || []);
    imgInput.value = '';
    addLooseFiles(files);
  });

  fileInput.addEventListener('change', () => {
    const files = Array.from(fileInput.files || []);
    fileInput.value = '';
    addLooseFiles(files);
  });

  folderInput.addEventListener('change', () => {
    const files = Array.from(folderInput.files || []);
    folderInput.value = '';
    addFolderFiles(files);
  });

  const barEl = el('div', { className: `lo-attach-bar${compact ? ' is-compact' : ''}`, role: 'group', 'aria-label': 'Đính kèm vào ghi chú' }, [
    el('button', {
      type: 'button',
      id: idPrefix === 'sticky' ? 'sticky-attach-img-btn' : null,
      className: 'lo-attach-btn',
      title: 'Chèn ảnh (hiện ảnh thu nhỏ, bấm để xem lớn)',
      onClick: () => imgInput.click()
    }, [createUiIcon('image'), el('span', { text: 'Ảnh' })]),
    el('button', {
      type: 'button',
      id: idPrefix === 'sticky' ? 'sticky-attach-file-btn' : null,
      className: 'lo-attach-btn',
      title: 'Chèn tệp (PDF, Word, Excel, TXT, ZIP...)',
      onClick: () => fileInput.click()
    }, [createUiIcon('paperclip'), el('span', { text: 'Tệp' })]),
    el('button', {
      type: 'button',
      id: idPrefix === 'sticky' ? 'sticky-attach-folder-btn' : null,
      className: 'lo-attach-btn',
      title: canPickFolder ? 'Chèn nguyên thư mục' : 'Chọn nhiều tệp gom thành thư mục',
      onClick: () => folderInput.click()
    }, [createUiIcon('folder'), el('span', { text: 'Thư mục' })]),
    compact ? null : el('span', { className: 'lo-attach-hint lo-hide-sm', text: 'hoặc kéo thả / dán ảnh' }),
    imgInput,
    fileInput,
    folderInput
  ]);

  const handleDropEvent = async (dataTransfer) => {
    const { files, folders } = await extractDroppedEntries(dataTransfer);
    for (const folder of folders) {
      await addFolderFiles(folder.files, folder.name);
    }
    if (files.length > 0) {
      await addLooseFiles(files);
    }
  };

  renderTray();

  return {
    barEl,
    trayEl,
    getAttachments: () => attachments,
    addLooseFiles,
    addFolderFiles,
    handleDropEvent,
    cleanup: cleanupUrls
  };
}

export function openStickyNoteModal(blockId, callbacks = {}) {
  const block = getActiveBlocks().find((b) => b.id === blockId && b.type === 'note');
  if (!block) return false;

  const overlayRoot = document.getElementById('overlay-root');
  if (!overlayRoot) return false;

  if (typeof callbacks.onBeforeOpen === 'function') callbacks.onBeforeOpen();
  closeActivePopover();
  closeActiveAttachmentViewer();
  clearNode(overlayRoot);

  let currentPriority = sanitizePriority(block.priority);
  let titleTimer = null;
  let bodyTimer = null;
  let closed = false;
  let attachCtrl = null;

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
    rows: 7
  });
  bodyArea.value = block.data?.text || '';

  const metaNode = el('span', { className: 'lo-sticky-modal-meta' });
  const refreshMeta = () => {
    const words = countWords(bodyArea.value);
    const sum = summarizeAttachments(attachCtrl ? attachCtrl.getAttachments() : block.data?.attachments);
    metaNode.textContent = sum.total > 0
      ? `${words} từ · ${sum.label} · Tự động lưu`
      : `${words} từ · Tự động lưu`;
  };

  attachCtrl = createAttachmentControls({
    blockId,
    initialAttachments: block.data?.attachments,
    onChange: refreshMeta,
    onToast: callbacks.onToast,
    idPrefix: 'sticky'
  });
  refreshMeta();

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
        if (!blk.data || typeof blk.data !== 'object') blk.data = { text: '' };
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
    closeActiveAttachmentViewer();
    attachCtrl.cleanup();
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
    refreshMeta();
    if (bodyTimer) clearTimeout(bodyTimer);
    bodyTimer = setTimeout(persistBody, 200);
  });
  bodyArea.addEventListener('blur', persistBody);

  // Paste image / files directly into the note
  sheet.addEventListener('paste', (e) => {
    const items = e.clipboardData?.items ? Array.from(e.clipboardData.items) : [];
    const pastedFiles = items
      .filter((it) => it.kind === 'file')
      .map((it) => it.getAsFile())
      .filter(Boolean);
    if (pastedFiles.length > 0) {
      e.preventDefault();
      attachCtrl.addLooseFiles(pastedFiles);
    }
  });

  // Drag & drop images, files, or entire folders onto the sticky note sheet
  let dragDepth = 0;
  sheet.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragDepth += 1;
    sheet.classList.add('is-drag-over');
  });
  sheet.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  });
  sheet.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) sheet.classList.remove('is-drag-over');
  });
  sheet.addEventListener('drop', (e) => {
    if (!e.dataTransfer?.types?.includes('Files') && !(e.dataTransfer?.files?.length > 0)) return;
    e.preventDefault();
    dragDepth = 0;
    sheet.classList.remove('is-drag-over');
    attachCtrl.handleDropEvent(e.dataTransfer);
  });

  const prioRow = el('div', { className: 'lo-sticky-prio-row', role: 'group', 'aria-label': 'Màu giấy note' });
  const pinEl = el('span', { className: 'lo-sticky-modal-pin', dataset: { priority: currentPriority }, 'aria-hidden': 'true' });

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
            pinEl.dataset.priority = currentPriority;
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
          closeActiveAttachmentViewer();
          attachCtrl.cleanup();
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

  const scrollBody = el('div', { className: 'lo-sticky-modal-scroll' }, [
    bodyArea,
    attachCtrl.trayEl
  ]);

  sheet.appendChild(pinEl);
  sheet.appendChild(header);
  sheet.appendChild(titleInput);
  sheet.appendChild(scrollBody);
  sheet.appendChild(attachCtrl.barEl);
  sheet.appendChild(footer);

  const backdrop = el('div', {
    className: 'lo-modal-backdrop lo-sticky-backdrop',
    onClick: (e) => {
      if (e.target === backdrop) closeNoteModal();
    }
  }, [sheet]);

  overlayRoot.appendChild(backdrop);
  requestAnimationFrame(() => {
    autoResizeNoteArea(bodyArea);
    if (!bodyArea.value.trim() && attachCtrl.getAttachments().length === 0) {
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
          text: 'Dán giấy note kèm ảnh, tệp hoặc thư mục lên bảng — nhấn vào từng giấy để mở xem chi tiết.'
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
      const attachments = Array.isArray(blk.data?.attachments) ? blk.data.attachments : [];
      const sum = summarizeAttachments(attachments);
      const imgAtts = attachments.filter((a) => a.kind === 'image');
      const preview = text.trim();

      const thumbsEl = imgAtts.length > 0
        ? el('span', { className: 'lo-sticky-thumbs', 'aria-hidden': 'true' }, [
            ...imgAtts.slice(0, 3).map((imgAtt) => (
              imgAtt.thumb
                ? el('img', { className: 'lo-sticky-thumb', src: imgAtt.thumb, alt: '', decoding: 'async' })
                : el('span', { className: 'lo-sticky-thumb is-placeholder' }, [createUiIcon('image')])
            )),
            imgAtts.length > 3
              ? el('span', { className: 'lo-sticky-thumb-more tabular', text: `+${imgAtts.length - 3}` })
              : null
          ])
        : null;

      const attBadge = sum.total > 0
        ? el('span', { className: 'lo-sticky-att-badge tabular', title: sum.label }, [
            createUiIcon('paperclip'),
            el('span', { text: String(sum.total) })
          ])
        : null;

      const sticky = el('button', {
        type: 'button',
        className: 'lo-sticky',
        dataset: { blockId: blk.id, priority },
        'aria-label': `Mở ghi chú ${blk.title || 'Sổ ghi chú'}${sum.total > 0 ? ` (${sum.label})` : ''}${priority !== 'none' ? ` (${prioMeta.label})` : ''}`,
        onClick: () => {
          if (typeof callbacks.onOpenNote === 'function') callbacks.onOpenNote(blk.id);
        }
      }, [
        el('span', { className: 'lo-sticky-pin', dataset: { priority }, 'aria-hidden': 'true' }),
        priority !== 'none' ? el('span', { className: 'lo-sticky-prio', text: prioMeta.label }) : null,
        el('span', { className: 'lo-sticky-title', text: blk.title || 'Sổ ghi chú' }),
        el('span', {
          className: `lo-sticky-preview${preview || sum.total > 0 ? '' : ' is-empty'}`,
          text: preview || (sum.total > 0 ? sum.label : 'Nhấn để viết nội dung...')
        }),
        thumbsEl,
        el('span', { className: 'lo-sticky-foot' }, [
          el('span', { className: 'lo-sticky-foot-left tabular' }, [
            el('span', { text: `${words} từ` }),
            attBadge
          ]),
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

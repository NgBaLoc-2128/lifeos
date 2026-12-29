/* Widget Registry & Shared Card Frame with Drag-and-Drop */
import { el } from '../core/security.js';
import { createIconNode, createUiIcon, openIconPicker } from '../core/icons.js';
import { cycleBlockSpan, reorderBlocks, updateBlock } from '../core/storage.js';
import { renderNoteWidget } from './note.js';
import { renderTodoWidget } from './todo.js';
import { renderScheduleWidget } from './schedule.js';
import { renderCounterWidget } from './counter.js';
import { renderLinksWidget } from './links.js';

export const WIDGET_META = [
  { type: 'note', glyph: '§', name: 'Ghi chú', desc: 'Soạn nhanh, tự lưu cục bộ' },
  { type: 'todo', glyph: '○', name: 'Việc cần làm', desc: 'Danh sách tick & tiến độ' },
  { type: 'schedule', glyph: '◷', name: 'Mốc giờ', desc: 'Sắp xếp tự động theo giờ' },
  { type: 'counter', glyph: '№', name: 'Bộ đếm', desc: 'Số liệu & mục tiêu tùy chọn' },
  { type: 'links', glyph: '⌁', name: 'Liên kết', desc: 'Trang hay dùng, lọc URL an toàn' }
];

const RENDERERS = {
  note: renderNoteWidget,
  todo: renderTodoWidget,
  schedule: renderScheduleWidget,
  counter: renderCounterWidget,
  links: renderLinksWidget
};

const SPAN_LABELS = {
  sm: 'Cỡ nhỏ (1/3)',
  md: 'Cỡ vừa (1/2)',
  lg: 'Cỡ rộng (1/1)'
};

let draggingBlockId = null;

export function createCardElement(block, callbacks = {}) {
  const renderer = RENDERERS[block.type];
  if (!renderer) return null;

  const { badge, body } = renderer(block);

  const iconBtn = el('button', {
    type: 'button',
    className: 'lo-card-icon-btn',
    title: 'Đổi icon hoặc kí tự',
    'aria-label': `Đổi icon cho ${block.title}`,
    onClick: () => {
      openIconPicker(iconBtn, block.icon, (newKey) => {
        updateBlock(block.id, (blk) => {
          blk.icon = newKey;
          return blk;
        });
      });
    }
  }, [createIconNode(block.icon)]);

  const titleInput = el('input', {
    type: 'text',
    className: 'lo-card-title',
    value: block.title,
    'aria-label': 'Tiêu đề thẻ',
    placeholder: 'Tiêu đề thẻ'
  });

  titleInput.addEventListener('input', () => {
    const nextTitle = titleInput.value;
    updateBlock(
      block.id,
      (blk) => {
        blk.title = nextTitle;
        return blk;
      },
      { recordUndo: false, render: false }
    );
  });

  titleInput.addEventListener('blur', () => {
    if (!titleInput.value.trim()) {
      const meta = WIDGET_META.find((m) => m.type === block.type);
      const fallback = meta ? meta.name : 'Thẻ mới';
      titleInput.value = fallback;
      updateBlock(
        block.id,
        (blk) => {
          blk.title = fallback;
          return blk;
        },
        { recordUndo: false, render: false }
      );
    }
  });

  const dragBtn = el('button', {
    type: 'button',
    className: 'lo-card-ctrl lo-card-ctrl-drag',
    title: 'Kéo để sắp xếp lại',
    'aria-label': `Kéo di chuyển ${block.title}`
  }, [createUiIcon('grip')]);

  const resizeBtn = el('button', {
    type: 'button',
    className: 'lo-card-ctrl',
    title: SPAN_LABELS[block.span] || 'Đổi cỡ thẻ',
    'aria-label': `Đổi cỡ thẻ ${block.title}`,
    onClick: () => cycleBlockSpan(block.id)
  }, [createUiIcon('resize')]);

  const delBtn = el('button', {
    type: 'button',
    className: 'lo-card-ctrl lo-card-ctrl-danger',
    title: 'Xóa thẻ',
    'aria-label': `Xóa thẻ ${block.title}`,
    onClick: () => {
      if (typeof callbacks.onDelete === 'function') {
        callbacks.onDelete(block.id);
      }
    }
  }, [createUiIcon('trash')]);

  const headChildren = [iconBtn, titleInput];
  if (badge) {
    headChildren.push(el('span', { className: 'lo-card-badge', text: badge }));
  }
  headChildren.push(el('div', { className: 'lo-card-controls' }, [resizeBtn, dragBtn, delBtn]));

  const card = el('article', {
    className: 'lo-card',
    dataset: { blockId: block.id, span: block.span, type: block.type }
  }, [
    el('header', { className: 'lo-card-head' }, headChildren),
    body
  ]);

  // Drag-and-drop initiated from the grip handle to avoid blocking text selection
  dragBtn.addEventListener('pointerdown', () => {
    card.setAttribute('draggable', 'true');
  });
  dragBtn.addEventListener('pointerup', () => {
    card.removeAttribute('draggable');
  });

  card.addEventListener('dragstart', (e) => {
    draggingBlockId = block.id;
    card.classList.add('is-dragging');
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', block.id);
    }
  });

  card.addEventListener('dragend', () => {
    draggingBlockId = null;
    card.removeAttribute('draggable');
    card.classList.remove('is-dragging');
    document.querySelectorAll('.lo-card.is-drop-target').forEach((node) => {
      node.classList.remove('is-drop-target');
    });
  });

  card.addEventListener('dragover', (e) => {
    if (!draggingBlockId || draggingBlockId === block.id) return;
    e.preventDefault();
    card.classList.add('is-drop-target');
  });

  card.addEventListener('dragleave', () => {
    card.classList.remove('is-drop-target');
  });

  card.addEventListener('drop', (e) => {
    e.preventDefault();
    card.classList.remove('is-drop-target');
    const sourceId = draggingBlockId || e.dataTransfer?.getData('text/plain');
    if (sourceId && sourceId !== block.id) {
      reorderBlocks(sourceId, block.id);
    }
  });

  return card;
}

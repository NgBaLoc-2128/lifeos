/* Widget Registry & Zero-Chrome Card Frame with Single Context Menu */
import { PRIORITY_META, el, sanitizePriority } from '../core/security.js';
import {
  attachPopover,
  closeActivePopover,
  createIconNode,
  createUiIcon,
  openIconPicker,
  openMenuPopover
} from '../core/icons.js';
import {
  getActiveBlocks,
  moveBlockStep,
  reorderBlocks,
  setBlockPriority,
  setBlockSpan,
  updateBlock
} from '../core/storage.js';
import { renderNoteWidget } from './note.js';
import { renderTodoWidget } from './todo.js';
import { renderScheduleWidget } from './schedule.js';
import { renderCounterWidget } from './counter.js';
import { renderLinksWidget } from './links.js';

export const WIDGET_META = [
  { type: 'note', glyph: '§', name: 'Sổ ghi chú', desc: 'Viết nháp, lưu ý tưởng hoặc kiến thức nhanh' },
  { type: 'todo', glyph: '○', name: 'Danh sách việc', desc: 'Các việc cần làm, bấm đánh dấu khi hoàn thành' },
  { type: 'schedule', glyph: '◷', name: 'Thời gian biểu', desc: 'Lịch học, lịch hẹn sắp xếp theo khung giờ' },
  { type: 'counter', glyph: '№', name: 'Theo dõi mục tiêu', desc: 'Đếm tiến độ hằng ngày (trang sách, buổi tập, ly nước...)' },
  { type: 'links', glyph: '⌁', name: 'Trang web hay dùng', desc: 'Lưu các đường dẫn thường mở để bấm vào nhanh' }
];

const RENDERERS = {
  note: renderNoteWidget,
  todo: renderTodoWidget,
  schedule: renderScheduleWidget,
  counter: renderCounterWidget,
  links: renderLinksWidget
};

let draggingBlockId = null;

function openPriorityPicker(anchorEl, block) {
  const currentPriority = sanitizePriority(block.priority);
  const pop = el('div', {
    className: 'lo-popover lo-prio-popover',
    role: 'dialog',
    'aria-label': 'Mức độ quan trọng'
  }, [
    el('div', { className: 'lo-pop-title', text: 'Mức độ quan trọng' }),
    ...PRIORITY_META.map((p) => {
      const isActive = currentPriority === p.id;
      return el('button', {
        type: 'button',
        className: `lo-prio-option${isActive ? ' is-active' : ''}`,
        onClick: () => {
          setBlockPriority(block.id, p.id);
          closeActivePopover();
        }
      }, [
        el('span', { className: 'lo-prio-swatch', dataset: { priority: p.id }, 'aria-hidden': 'true' }),
        el('span', { className: 'lo-prio-option-main' }, [
          el('span', { className: 'lo-prio-option-label', text: p.label }),
          el('span', { className: 'lo-prio-option-desc', text: p.desc })
        ]),
        isActive ? el('span', { className: 'lo-menu-check', text: '✓', 'aria-hidden': 'true' }) : null
      ]);
    })
  ]);
  attachPopover(pop, anchorEl, 'end');
}

export function createCardElement(block, callbacks = {}) {
  const renderer = RENDERERS[block.type];
  if (!renderer) return null;

  const { badge, body, menuExtras = [] } = renderer(block);
  const allBlocks = getActiveBlocks();
  const idx = allBlocks.findIndex((b) => b.id === block.id);
  const isFirst = idx <= 0;
  const isLast = idx === -1 || idx >= allBlocks.length - 1;
  const priority = sanitizePriority(block.priority);
  const priorityMeta = PRIORITY_META.find((p) => p.id === priority) || PRIORITY_META[0];

  const iconBtn = el('button', {
    type: 'button',
    className: 'lo-card-icon-btn',
    title: 'Đổi biểu tượng',
    'aria-label': `Đổi biểu tượng cho ${block.title}`,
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
    spellcheck: 'false',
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

  const prioBtn = el('button', {
    type: 'button',
    className: `lo-prio-btn${priority !== 'none' ? ' is-labeled' : ''}`,
    dataset: { priority },
    title: 'Đổi màu theo mức độ quan trọng',
    'aria-label': `Mức độ quan trọng của ${block.title}: ${priorityMeta.label}`,
    onClick: () => openPriorityPicker(prioBtn, block)
  }, priority !== 'none'
    ? [
        el('span', { className: 'lo-prio-swatch', dataset: { priority }, 'aria-hidden': 'true' }),
        el('span', { text: priorityMeta.label })
      ]
    : [createUiIcon('flag')]
  );

  const moreBtn = el('button', {
    type: 'button',
    className: 'lo-card-more',
    title: 'Tùy chọn thẻ',
    'aria-label': `Tùy chọn cho ${block.title}`,
    onClick: () => {
      const items = [
        { type: 'label', label: 'Kích thước thẻ' },
        { label: 'Nhỏ (1/3 hàng)', active: block.span === 'sm', onClick: () => setBlockSpan(block.id, 'sm') },
        { label: 'Vừa (nửa hàng)', active: block.span === 'md', onClick: () => setBlockSpan(block.id, 'md') },
        { label: 'Rộng (cả hàng)', active: block.span === 'lg', onClick: () => setBlockSpan(block.id, 'lg') },
        { type: 'separator' },
        { type: 'label', label: 'Mức độ quan trọng' },
        ...PRIORITY_META.map((p) => ({
          label: p.label,
          active: priority === p.id,
          onClick: () => setBlockPriority(block.id, p.id)
        })),
        { type: 'separator' },
        { label: 'Đổi biểu tượng thẻ...', icon: block.icon || '◈', onClick: () => openIconPicker(iconBtn, block.icon, (k) => updateBlock(block.id, (b) => { b.icon = k; return b; })) },
        { label: 'Chuyển lên trên', icon: 'ui:moveUp', disabled: isFirst, onClick: () => moveBlockStep(block.id, -1) },
        { label: 'Chuyển xuống dưới', icon: 'ui:moveDown', disabled: isLast, onClick: () => moveBlockStep(block.id, 1) }
      ];

      if (menuExtras.length > 0) {
        items.push({ type: 'separator' });
        for (const extra of menuExtras) items.push(extra);
      }

      items.push(
        { type: 'separator' },
        {
          label: 'Xóa thẻ này',
          icon: 'ui:trash',
          danger: true,
          onClick: () => {
            if (typeof callbacks.onDelete === 'function') callbacks.onDelete(block.id);
          }
        }
      );

      openMenuPopover(moreBtn, items, { align: 'end', ariaLabel: `Tùy chọn cho ${block.title}` });
    }
  }, [createUiIcon('more')]);

  const headChildren = [iconBtn, titleInput];
  if (badge) {
    headChildren.push(el('span', { className: 'lo-card-badge', text: badge }));
  }
  headChildren.push(prioBtn, moreBtn);

  const headEl = el('header', { className: 'lo-card-head' }, headChildren);
  const card = el('article', {
    className: 'lo-card',
    dataset: { blockId: block.id, span: block.span, type: block.type, priority }
  }, [headEl, body]);

  // Allow dragging from the card header background (not from inputs/buttons)
  headEl.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button, input')) return;
    card.setAttribute('draggable', 'true');
  });
  headEl.addEventListener('pointerup', () => {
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
    document.querySelectorAll('.lo-card.is-drop-target').forEach((n) => n.classList.remove('is-drop-target'));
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

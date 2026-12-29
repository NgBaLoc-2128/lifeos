/* Widget: Todo — Things 3 Minimal Checkboxes + Ghost Inline Composer */
import { el, uid } from '../core/security.js';
import { createUiIcon } from '../core/icons.js';
import { updateBlock } from '../core/storage.js';

const activeTodoComposers = new Set();
let lastPoppedTodoId = null;

export function renderTodoWidget(block) {
  const items = Array.isArray(block.data?.items) ? block.data.items : [];
  const doneCount = items.filter((it) => it.done).length;
  const badge = items.length > 0 ? `${doneCount}/${items.length}` : null;
  const poppedId = lastPoppedTodoId;
  lastPoppedTodoId = null;

  const listNode = el('div', { className: 'lo-list' },
    items.map((item) => {
      const isPopping = item.done && poppedId === item.id;
      const checkBtn = el('button', {
        type: 'button',
        className: `lo-check${item.done ? ' is-done' : ''}${isPopping ? ' is-popping' : ''}`,
        'aria-label': item.done ? `Bỏ đánh dấu ${item.text}` : `Hoàn thành ${item.text}`,
        'aria-pressed': item.done ? 'true' : 'false',
        onClick: () => {
          lastPoppedTodoId = !item.done ? item.id : null;
          updateBlock(block.id, (blk) => {
            const target = blk.data.items.find((x) => x.id === item.id);
            if (target) target.done = !target.done;
            return blk;
          });
        }
      }, [createUiIcon('tick')]);

      const textSpan = el('span', {
        className: `lo-todo-text${item.done ? ' is-done' : ''}`,
        text: item.text
      });

      const delBtn = el('button', {
        type: 'button',
        className: 'lo-row-del',
        'aria-label': `Xóa mục ${item.text}`,
        title: 'Xóa mục',
        onClick: () => {
          updateBlock(block.id, (blk) => {
            blk.data.items = blk.data.items.filter((x) => x.id !== item.id);
            return blk;
          });
        }
      }, [createUiIcon('close')]);

      return el('div', { className: 'lo-todo-row' }, [checkBtn, textSpan, delBtn]);
    })
  );

  const composerHost = el('div');

  const showTrigger = () => {
    activeTodoComposers.delete(block.id);
    composerHost.replaceChildren(
      el('button', {
        type: 'button',
        className: 'lo-ghost-add-row',
        text: '+ Thêm việc cần làm...',
        onClick: () => showComposer(true)
      })
    );
  };

  const showComposer = (shouldFocus = true) => {
    activeTodoComposers.add(block.id);
    const input = el('input', {
      type: 'text',
      className: 'lo-ghost-input',
      placeholder: 'Nhập việc cần làm rồi nhấn Enter...',
      'aria-label': `Thêm việc vào ${block.title}`
    });

    const submitValue = () => {
      const text = input.value.trim();
      if (!text) return false;
      updateBlock(block.id, (blk) => {
        blk.data.items.push({ id: uid('td'), text, done: false });
        return blk;
      });
      return true;
    };

    const form = el('form', {
      className: 'lo-ghost-composer',
      onSubmit: (e) => {
        e.preventDefault();
        if (!submitValue()) showTrigger();
      }
    }, [
      input,
      el('button', { type: 'submit', className: 'lo-composer-submit', text: 'Lưu' })
    ]);

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        showTrigger();
      }
    });

    input.addEventListener('blur', () => {
      setTimeout(() => {
        if (!form.contains(document.activeElement) && !input.value.trim()) {
          showTrigger();
        }
      }, 120);
    });

    composerHost.replaceChildren(form);
    if (shouldFocus) requestAnimationFrame(() => input.focus());
  };

  if (activeTodoComposers.has(block.id)) {
    showComposer(true);
  } else {
    showTrigger();
  }

  const menuExtras = doneCount > 0 ? [
    {
      label: `Xóa ${doneCount} việc đã xong`,
      icon: 'ui:checkCircle',
      onClick: () => {
        updateBlock(block.id, (blk) => {
          blk.data.items = blk.data.items.filter((x) => !x.done);
          return blk;
        });
      }
    }
  ] : [];

  return {
    badge,
    menuExtras,
    body: el('div', { className: 'lo-card-body' }, [listNode, composerHost])
  };
}

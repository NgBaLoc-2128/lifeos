/* Widget: Todo */
import { el, uid } from '../core/security.js';
import { createUiIcon } from '../core/icons.js';
import { updateBlock } from '../core/storage.js';

export function renderTodoWidget(block) {
  const items = Array.isArray(block.data?.items) ? block.data.items : [];
  const doneCount = items.filter((it) => it.done).length;
  const badge = items.length > 0 ? `${doneCount}/${items.length}` : null;

  const listNode = el('div', { className: 'lo-list' },
    items.length === 0
      ? [el('div', { className: 'lo-subtle-empty', text: 'Chưa có mục nào.' })]
      : items.map((item) => {
          const checkBtn = el('button', {
            type: 'button',
            className: `lo-check${item.done ? ' is-done' : ''}`,
            'aria-label': item.done ? `Bỏ đánh dấu ${item.text}` : `Hoàn thành ${item.text}`,
            'aria-pressed': item.done ? 'true' : 'false',
            onClick: () => {
              updateBlock(block.id, (blk) => {
                const target = blk.data.items.find((x) => x.id === item.id);
                if (target) target.done = !target.done;
                return blk;
              });
            }
          }, item.done ? [createUiIcon('tick')] : []);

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

  const input = el('input', {
    type: 'text',
    className: 'lo-inline-input',
    placeholder: 'Thêm mục mới...',
    'aria-label': `Thêm việc vào ${block.title}`
  });

  const form = el('form', {
    className: 'lo-inline-form',
    onSubmit: (e) => {
      e.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      input.value = '';
      updateBlock(block.id, (blk) => {
        blk.data.items.push({ id: uid('td'), text, done: false });
        return blk;
      });
    }
  }, [
    input,
    el('button', { type: 'submit', className: 'lo-inline-add', text: 'Thêm' })
  ]);

  return {
    badge,
    body: el('div', { className: 'lo-card-body' }, [listNode, form])
  };
}

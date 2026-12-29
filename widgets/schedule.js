/* Widget: Schedule */
import { el, sanitizeTime, uid } from '../core/security.js';
import { createUiIcon } from '../core/icons.js';
import { updateBlock } from '../core/storage.js';

export function renderScheduleWidget(block) {
  const items = Array.isArray(block.data?.items) ? block.data.items : [];
  const badge = items.length > 0 ? `${items.length} mốc` : null;

  const listNode = el('div', { className: 'lo-list' },
    items.length === 0
      ? [el('div', { className: 'lo-subtle-empty', text: 'Chưa có mốc giờ nào.' })]
      : items.map((item) => {
          const delBtn = el('button', {
            type: 'button',
            className: 'lo-row-del',
            'aria-label': `Xóa mốc ${item.time} ${item.title}`,
            title: 'Xóa mốc',
            onClick: () => {
              updateBlock(block.id, (blk) => {
                blk.data.items = blk.data.items.filter((x) => x.id !== item.id);
                return blk;
              });
            }
          }, [createUiIcon('close')]);

          const infoNodes = [el('div', { className: 'lo-sched-title', text: item.title })];
          if (item.place) {
            infoNodes.push(el('div', { className: 'lo-sched-place', text: item.place }));
          }

          return el('div', { className: 'lo-sched-row' }, [
            el('div', { className: 'lo-sched-time', text: item.time }),
            el('div', { className: 'lo-sched-main' }, infoNodes),
            delBtn
          ]);
        })
  );

  const timeInput = el('input', {
    type: 'time',
    className: 'lo-inline-input lo-inline-time',
    value: '08:00',
    'aria-label': 'Giờ bắt đầu'
  });

  const titleInput = el('input', {
    type: 'text',
    className: 'lo-inline-input',
    placeholder: 'Nội dung mốc giờ...',
    'aria-label': 'Nội dung mốc giờ'
  });

  const placeInput = el('input', {
    type: 'text',
    className: 'lo-inline-input',
    placeholder: 'Ghi chú / địa điểm (tùy chọn)',
    'aria-label': 'Địa điểm hoặc ghi chú ngắn'
  });

  const form = el('form', {
    className: 'lo-inline-form lo-inline-form-wrap',
    onSubmit: (e) => {
      e.preventDefault();
      const title = titleInput.value.trim();
      if (!title) return;
      const time = sanitizeTime(timeInput.value || '08:00');
      const place = placeInput.value.trim();
      titleInput.value = '';
      placeInput.value = '';
      updateBlock(block.id, (blk) => {
        blk.data.items.push({ id: uid('sc'), time, title, place });
        blk.data.items.sort((a, b) => a.time.localeCompare(b.time));
        return blk;
      });
    }
  }, [
    timeInput,
    titleInput,
    el('button', { type: 'submit', className: 'lo-inline-add', text: 'Thêm' }),
    placeInput
  ]);
  placeInput.style.flexBasis = '100%';

  return {
    badge,
    body: el('div', { className: 'lo-card-body' }, [listNode, form])
  };
}

/* Widget: Schedule — Editorial Timeline Hairline + Ghost Composer */
import { el, sanitizeTime, uid } from '../core/security.js';
import { createUiIcon } from '../core/icons.js';
import { updateBlock } from '../core/storage.js';

export function renderScheduleWidget(block) {
  const items = Array.isArray(block.data?.items) ? block.data.items : [];
  const badge = items.length > 0 ? `${items.length} lịch` : null;
  const now = new Date();
  const nowHHMM = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const upcomingItem = items.find((it) => typeof it.time === 'string' && it.time >= nowHHMM) || null;

  const listNode = el('div', { className: 'lo-list' },
    items.map((item) => {
      const isUpcoming = upcomingItem && upcomingItem.id === item.id;
      const infoNodes = [el('div', { className: 'lo-sched-title', text: item.title })];
      if (item.place) {
        infoNodes.push(el('div', { className: 'lo-sched-place', text: item.place }));
      }
      return el('div', { className: `lo-sched-row${isUpcoming ? ' is-upcoming' : ''}` }, [
        el('div', { className: 'lo-sched-time', text: item.time }),
        el('div', { className: 'lo-sched-main' }, infoNodes),
        el('button', {
          type: 'button',
          className: 'lo-row-del',
          'aria-label': `Xóa lịch ${item.time} ${item.title}`,
          title: 'Xóa lịch',
          onClick: () => {
            updateBlock(block.id, (blk) => {
              blk.data.items = blk.data.items.filter((x) => x.id !== item.id);
              return blk;
            });
          }
        }, [createUiIcon('close')])
      ]);
    })
  );

  const composerHost = el('div');

  const showTrigger = () => {
    composerHost.replaceChildren(
      el('button', {
        type: 'button',
        className: 'lo-ghost-add-row',
        text: '+ Thêm lịch / khung giờ...',
        onClick: showComposer
      })
    );
  };

  const showComposer = () => {
    const timeInput = el('input', {
      type: 'time',
      className: 'lo-ghost-input lo-ghost-time',
      value: '08:00',
      'aria-label': 'Giờ bắt đầu'
    });
    const titleInput = el('input', {
      type: 'text',
      className: 'lo-ghost-input',
      placeholder: 'Tên môn học, lịch hẹn...',
      'aria-label': 'Nội dung lịch'
    });
    const placeInput = el('input', {
      type: 'text',
      className: 'lo-ghost-input',
      placeholder: 'Địa điểm hoặc ghi chú ngắn (tùy chọn)',
      'aria-label': 'Địa điểm hoặc ghi chú ngắn'
    });
    placeInput.style.flexBasis = '100%';

    const form = el('form', {
      className: 'lo-ghost-composer lo-ghost-composer-wrap',
      onSubmit: (e) => {
        e.preventDefault();
        const title = titleInput.value.trim();
        if (!title) {
          showTrigger();
          return;
        }
        const time = sanitizeTime(timeInput.value || '08:00');
        const place = placeInput.value.trim();
        updateBlock(block.id, (blk) => {
          blk.data.items.push({ id: uid('sc'), time, title, place });
          blk.data.items.sort((a, b) => a.time.localeCompare(b.time));
          return blk;
        });
      }
    }, [
      timeInput,
      titleInput,
      el('button', { type: 'submit', className: 'lo-composer-submit', text: 'Lưu' }),
      placeInput
    ]);

    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        showTrigger();
      }
    };
    titleInput.addEventListener('keydown', onKey);
    placeInput.addEventListener('keydown', onKey);
    timeInput.addEventListener('keydown', onKey);

    composerHost.replaceChildren(form);
    requestAnimationFrame(() => titleInput.focus());
  };

  showTrigger();

  return {
    badge,
    menuExtras: [],
    body: el('div', { className: 'lo-card-body' }, [listNode, composerHost])
  };
}

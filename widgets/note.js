/* Widget: Note */
import { el } from '../core/security.js';
import { updateBlock } from '../core/storage.js';

function countWords(text) {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function autoResize(textarea) {
  textarea.style.height = 'auto';
  textarea.style.height = `${Math.max(108, textarea.scrollHeight)}px`;
}

export function renderNoteWidget(block) {
  const initialText = block.data?.text || '';
  const wordLabel = el('span', {
    className: 'tabular',
    text: `${countWords(initialText)} từ`
  });
  const savedLabel = el('span', { text: 'Lưu cục bộ' });

  let saveTimer = null;

  const textarea = el('textarea', {
    className: 'lo-note-area',
    placeholder: 'Viết ghi chú...',
    'aria-label': `Nội dung ${block.title}`,
    rows: 4
  });
  textarea.value = initialText;

  const commitText = () => {
    const val = textarea.value;
    updateBlock(
      block.id,
      (blk) => {
        blk.data.text = val;
        return blk;
      },
      { recordUndo: false, render: false }
    );
    savedLabel.textContent = 'Đã lưu';
  };

  textarea.addEventListener('input', () => {
    autoResize(textarea);
    wordLabel.textContent = `${countWords(textarea.value)} từ`;
    savedLabel.textContent = 'Đang lưu...';
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(commitText, 240);
  });

  textarea.addEventListener('blur', () => {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    commitText();
  });

  requestAnimationFrame(() => autoResize(textarea));

  return {
    badge: null,
    body: el('div', { className: 'lo-card-body' }, [
      textarea,
      el('div', { className: 'lo-note-foot' }, [wordLabel, savedLabel])
    ])
  };
}

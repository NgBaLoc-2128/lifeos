/* Widget: Note — Pure Paper Zero-Chrome */
import { el } from '../core/security.js';
import { updateBlock } from '../core/storage.js';

function countWords(text) {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

function autoResize(textarea) {
  textarea.style.height = 'auto';
  textarea.style.height = `${Math.max(76, textarea.scrollHeight)}px`;
}

export function renderNoteWidget(block) {
  const initialText = block.data?.text || '';
  const metaLabel = el('div', {
    className: 'lo-note-meta',
    text: `${countWords(initialText)} từ`
  });

  let saveTimer = null;
  const textarea = el('textarea', {
    className: 'lo-note-area',
    placeholder: 'Viết nháp, ý tưởng hoặc ghi nhớ...',
    'aria-label': `Nội dung ${block.title}`,
    rows: 3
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
  };

  textarea.addEventListener('input', () => {
    autoResize(textarea);
    metaLabel.textContent = `${countWords(textarea.value)} từ`;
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
    menuExtras: [],
    body: el('div', { className: 'lo-card-body' }, [textarea, metaLabel])
  };
}

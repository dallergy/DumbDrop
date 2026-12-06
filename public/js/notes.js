/**
 * Text drops: turn a snippet, a pasted block of text or a dragged selection
 * into a .txt (or any named) file and hand it to the upload queue.
 */

function stamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

/** A sensible default name: links become link-*.txt, everything else note-*.txt. */
export function defaultNoteName(text = '') {
  const trimmed = text.trim();
  if (/^https?:\/\/\S+$/i.test(trimmed)) return `link-${stamp()}.txt`;
  if (/^[[{]/.test(trimmed)) {
    try {
      JSON.parse(trimmed);
      return `snippet-${stamp()}.json`;
    } catch {
      /* not JSON */
    }
  }
  return `note-${stamp()}.txt`;
}

export class NoteComposer {
  /**
   * @param {(files: File[]) => void} onSubmit receives the new file
   */
  constructor(onSubmit) {
    this.onSubmit = onSubmit;
    this.dialog = document.getElementById('noteModal');
    this.form = document.getElementById('noteForm');
    this.name = document.getElementById('noteName');
    this.body = document.getElementById('noteBody');
    this.count = document.getElementById('noteCount');
    if (!this.dialog) return;

    document.getElementById('cancelNoteBtn')?.addEventListener('click', () => this.dialog.close());
    this.dialog.addEventListener('click', (event) => {
      if (event.target === this.dialog) this.dialog.close();
    });
    this.body.addEventListener('input', () => this.updateCount());
    this.body.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        this.form.requestSubmit();
      }
    });
    this.form.addEventListener('submit', (event) => {
      event.preventDefault();
      this.submit();
    });
  }

  updateCount() {
    const text = this.body.value;
    const bytes = new TextEncoder().encode(text).length;
    const lines = text ? text.split('\n').length : 0;
    this.count.textContent = `${lines} line${lines === 1 ? '' : 's'} · ${bytes.toLocaleString()} bytes`;
  }

  open(text = '') {
    if (!this.dialog) return;
    this.body.value = text;
    this.name.value = defaultNoteName(text);
    this.updateCount();
    this.dialog.showModal();
    if (text) {
      this.name.focus();
      const dot = this.name.value.lastIndexOf('.');
      this.name.setSelectionRange(0, dot > 0 ? dot : this.name.value.length);
    } else this.body.focus();
  }

  submit() {
    const text = this.body.value;
    if (!text.trim()) {
      this.body.focus();
      return;
    }
    let name = this.name.value.trim().replace(/[/\\]/g, '-') || defaultNoteName(text);
    if (!/\.[a-z0-9]{1,8}$/i.test(name)) name += '.txt';
    const type = name.endsWith('.json') ? 'application/json' : 'text/plain';
    const file = new File([text], name, { type, lastModified: Date.now() });
    this.dialog.close();
    this.onSubmit([file]);
  }
}

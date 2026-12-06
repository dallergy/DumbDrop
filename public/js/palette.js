/**
 * Command palette (Ctrl/⌘ K) and keyboard shortcut sheet (?).
 * The palette fuzzy-matches app actions and every file in the library, so any
 * file is a few keystrokes away no matter how deep it is nested.
 */

import { formatFileSize } from './utils.js';
import { fileGlyph } from './icons.js';

const spriteIcon = (id) => `<svg class="icon" aria-hidden="true"><use href="#${id}"></use></svg>`;
const MAX_FILE_RESULTS = 40;
const RECENT_FILES = 6;

export const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const modKey = isMac ? '⌘' : 'Ctrl';

/**
 * Subsequence match with bonuses for consecutive letters, word starts and a
 * plain substring hit. Returns null when not every query letter is found.
 * @returns {{score: number, positions: number[]}|null}
 */
export function fuzzyMatch(query, text) {
  // Spaces in the query match nothing in particular, so "demo loop" still finds
  // "demo-loop.mp3"; for the substring bonus they stand for any separator.
  const spaced = query.toLowerCase().trim().replace(/\s+/g, ' ');
  const q = spaced.replace(/ /g, '');
  const t = text.toLowerCase();
  if (!q) return { score: 0, positions: [] };
  const positions = [];
  let score = 0;
  let qi = 0;
  let last = -2;
  for (let i = 0; i < t.length && qi < q.length; i += 1) {
    if (t[i] !== q[qi]) continue;
    let s = 1;
    if (i === last + 1) s += 4;
    if (i === 0 || /[\s\-_./()[\]]/.test(t[i - 1])) s += 6;
    score += s;
    positions.push(i);
    last = i;
    qi += 1;
  }
  if (qi < q.length) return null;
  // Same length as t, so indexes line up with the original text.
  const loose = t.replace(/[-_./]/g, ' ');
  const sub = loose.indexOf(spaced);
  if (sub >= 0) {
    score += 12 + (sub === 0 ? 10 : 0);
    // Prefer the contiguous run for highlighting when there is one.
    positions.length = 0;
    for (let k = 0; k < spaced.length; k += 1) if (spaced[k] !== ' ') positions.push(sub + k);
  }
  score -= (t.length - q.length) * 0.03;
  // Letters scattered across unrelated words are noise, not a match.
  if (score < q.length * 1.8) return null;
  return { score, positions };
}

function highlight(text, positions) {
  const frag = document.createDocumentFragment();
  const set = new Set(positions);
  let run = '';
  let marked = false;
  const flush = () => {
    if (!run) return;
    if (marked) {
      const mark = document.createElement('mark');
      mark.textContent = run;
      frag.appendChild(mark);
    } else frag.appendChild(document.createTextNode(run));
    run = '';
  };
  for (let i = 0; i < text.length; i += 1) {
    const isMarked = set.has(i);
    if (isMarked !== marked) {
      flush();
      marked = isMarked;
    }
    run += text[i];
  }
  flush();
  return frag;
}

function keyChips(keys) {
  const wrap = document.createElement('span');
  wrap.className = 'palette-keys';
  keys.split(' ').forEach((key) => {
    const kbd = document.createElement('kbd');
    kbd.textContent = key;
    wrap.appendChild(kbd);
  });
  return wrap;
}

export class CommandPalette {
  /**
   * @param {{
   *   commands: () => Array<{id: string, title: string, icon: string, run: Function,
   *     keys?: string, keywords?: string, hint?: string}>,
   *   files: () => Array<object>,
   *   onFile: (item: object, siblings: object[]) => void,
   * }} sources
   */
  constructor(sources) {
    this.sources = sources;
    this.results = [];
    this.active = 0;
  }

  build() {
    if (this.dialog) return;
    const dialog = document.createElement('dialog');
    dialog.className = 'palette';
    dialog.setAttribute('aria-label', 'Command palette');
    dialog.innerHTML = `
      <div class="palette-box">
        <label class="palette-input">
          ${spriteIcon('i-search')}
          <input type="text" role="combobox" aria-expanded="true" aria-controls="paletteList"
            aria-autocomplete="list" autocomplete="off" spellcheck="false"
            placeholder="Search files and actions…" />
          <kbd>Esc</kbd>
        </label>
        <ul class="palette-list" id="paletteList" role="listbox"></ul>
        <footer class="palette-foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> move</span>
          <span><kbd>↵</kbd> open</span>
          <span><kbd>${modKey}</kbd><kbd>K</kbd> toggle</span>
        </footer>
      </div>`;
    document.body.appendChild(dialog);
    this.dialog = dialog;
    this.input = dialog.querySelector('input');
    this.list = dialog.querySelector('.palette-list');

    this.input.addEventListener('input', () => this.update());
    this.input.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown') this.move(1);
      else if (event.key === 'ArrowUp') this.move(-1);
      else if (event.key === 'Enter') this.choose(this.active);
      else if (event.key === 'Tab') this.move(event.shiftKey ? -1 : 1);
      else return;
      event.preventDefault();
    });
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog.close();
    });
    this.list.addEventListener('click', (event) => {
      const option = event.target.closest('[data-index]');
      if (option) this.choose(Number(option.dataset.index));
    });
    this.list.addEventListener('pointermove', (event) => {
      const option = event.target.closest('[data-index]');
      if (option && Number(option.dataset.index) !== this.active) {
        this.setActive(Number(option.dataset.index), false);
      }
    });
  }

  toggle() {
    if (this.dialog?.open) this.dialog.close();
    else this.open();
  }

  open(query = '') {
    this.build();
    this.input.value = query;
    this.update();
    if (!this.dialog.open) this.dialog.showModal();
    this.input.focus();
    this.input.select();
  }

  update() {
    const query = this.input.value.trim();
    const commands = this.sources.commands();
    const files = this.sources.files();
    const results = [];

    if (!query) {
      commands.forEach((cmd) => results.push({ kind: 'command', cmd, positions: [] }));
      const recent = [...files]
        .sort((a, b) => new Date(b.uploadDate) - new Date(a.uploadDate))
        .slice(0, RECENT_FILES);
      recent.forEach((item) => results.push({ kind: 'file', item, positions: [], recent: true }));
    } else {
      const scoredCommands = [];
      for (const cmd of commands) {
        const m = fuzzyMatch(query, cmd.title);
        const k = cmd.keywords ? fuzzyMatch(query, cmd.keywords) : null;
        if (m || k) {
          scoredCommands.push({
            kind: 'command',
            cmd,
            positions: m?.positions || [],
            score: Math.max(m?.score ?? -Infinity, (k?.score ?? -Infinity) - 4),
          });
        }
      }
      scoredCommands.sort((a, b) => b.score - a.score);

      const scoredFiles = [];
      for (const item of files) {
        const byName = fuzzyMatch(query, item.name);
        const byPath = byName ? null : fuzzyMatch(query, item.path);
        if (!byName && !byPath) continue;
        scoredFiles.push({
          kind: 'file',
          item,
          positions: byName?.positions || [],
          score: byName ? byName.score + 5 : byPath.score - 5,
        });
      }
      scoredFiles.sort((a, b) => b.score - a.score);

      // Strong file hits outrank weak command hits.
      const topFile = scoredFiles[0]?.score ?? -Infinity;
      const strongCommands = scoredCommands.filter((r) => r.score >= topFile - 8).slice(0, 5);
      const weakCommands = scoredCommands.filter((r) => !strongCommands.includes(r)).slice(0, 3);
      results.push(...strongCommands, ...scoredFiles.slice(0, MAX_FILE_RESULTS), ...weakCommands);
    }

    this.results = results;
    this.render(query);
    this.setActive(0);
  }

  render(query) {
    this.list.replaceChildren();
    if (!this.results.length) {
      const empty = document.createElement('li');
      empty.className = 'palette-empty';
      empty.textContent = `Nothing matches “${query}”`;
      this.list.appendChild(empty);
      return;
    }
    let lastSection = '';
    const frag = document.createDocumentFragment();
    this.results.forEach((result, index) => {
      const section =
        result.kind === 'command' ? 'Actions' : result.recent ? 'Recent files' : 'Files';
      if (section !== lastSection) {
        const head = document.createElement('li');
        head.className = 'palette-section';
        head.setAttribute('role', 'presentation');
        head.textContent = section;
        frag.appendChild(head);
        lastSection = section;
      }
      const li = document.createElement('li');
      li.className = 'palette-item';
      li.id = `palette-opt-${index}`;
      li.setAttribute('role', 'option');
      li.dataset.index = String(index);
      const icon = document.createElement('span');
      icon.className = 'palette-icon';
      const text = document.createElement('span');
      text.className = 'palette-text';
      const title = document.createElement('span');
      title.className = 'palette-title';
      const sub = document.createElement('span');
      sub.className = 'palette-sub';

      if (result.kind === 'command') {
        icon.innerHTML = spriteIcon(result.cmd.icon);
        title.appendChild(highlight(result.cmd.title, result.positions));
        if (result.cmd.hint) sub.textContent = result.cmd.hint;
        text.append(title, sub);
        li.append(icon, text);
        if (result.cmd.keys) li.appendChild(keyChips(result.cmd.keys));
      } else {
        const { item } = result;
        icon.innerHTML = fileGlyph(item);
        icon.dataset.file = 'true';
        title.appendChild(highlight(item.name, result.positions));
        const folder = item.path.includes('/')
          ? item.path.slice(0, item.path.lastIndexOf('/'))
          : '';
        sub.textContent = [folder, formatFileSize(item.size)].filter(Boolean).join(' · ');
        text.append(title, sub);
        li.append(icon, text);
      }
      frag.appendChild(li);
    });
    this.list.appendChild(frag);
  }

  setActive(index, scroll = true) {
    if (!this.results.length) {
      this.input.removeAttribute('aria-activedescendant');
      return;
    }
    this.active = (index + this.results.length) % this.results.length;
    this.list.querySelectorAll('.palette-item').forEach((li) => {
      const on = Number(li.dataset.index) === this.active;
      li.classList.toggle('is-active', on);
      li.setAttribute('aria-selected', String(on));
      if (on && scroll) li.scrollIntoView({ block: 'nearest' });
    });
    this.input.setAttribute('aria-activedescendant', `palette-opt-${this.active}`);
  }

  move(step) {
    this.setActive(this.active + step);
  }

  choose(index) {
    const result = this.results[index];
    if (!result) return;
    this.dialog.close();
    // Run after the current click finishes bubbling, so a document-level
    // "click outside closes it" handler cannot undo what the command opens.
    setTimeout(() => {
      if (result.kind === 'command') result.cmd.run();
      else {
        const siblings = this.results.filter((r) => r.kind === 'file').map((r) => r.item);
        this.sources.onFile(result.item, siblings);
      }
    }, 0);
  }
}

/**
 * Modal listing keyboard shortcuts, grouped. Built lazily on first open.
 * @param {Array<{title: string, keys: Array<[string, string]>}>} groups
 */
export function openShortcutSheet(groups) {
  let dialog = document.getElementById('shortcutSheet');
  if (!dialog) {
    dialog = document.createElement('dialog');
    dialog.id = 'shortcutSheet';
    dialog.className = 'dialog shortcut-sheet';
    dialog.setAttribute('aria-labelledby', 'shortcutTitle');
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog || event.target.closest('[data-close]')) dialog.close();
    });
    document.body.appendChild(dialog);
  }
  const body = document.createElement('div');
  body.className = 'dialog-body';
  const title = document.createElement('h2');
  title.className = 'dialog-title';
  title.id = 'shortcutTitle';
  title.textContent = 'Keyboard shortcuts';
  body.appendChild(title);
  const grid = document.createElement('div');
  grid.className = 'shortcut-grid';
  groups.forEach((group) => {
    const section = document.createElement('section');
    const h = document.createElement('h3');
    h.textContent = group.title;
    section.appendChild(h);
    const dl = document.createElement('dl');
    group.keys.forEach(([keys, label]) => {
      const row = document.createElement('div');
      const dt = document.createElement('dt');
      dt.textContent = label;
      const dd = document.createElement('dd');
      dd.appendChild(keyChips(keys));
      row.append(dt, dd);
      dl.appendChild(row);
    });
    section.appendChild(dl);
    grid.appendChild(section);
  });
  body.appendChild(grid);
  const actions = document.createElement('div');
  actions.className = 'dialog-actions';
  actions.innerHTML = '<button type="button" class="btn btn-primary" data-close>Got it</button>';
  body.appendChild(actions);
  dialog.replaceChildren(body);
  if (!dialog.open) dialog.showModal();
}

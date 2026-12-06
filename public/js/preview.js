/**
 * Full-screen file viewer for the library.
 * Images (click to zoom), video, audio with a live visualizer, PDFs, and text
 * or code with line numbers (CSV as a table, JSON pretty-printed). Arrow keys,
 * swipes and the filmstrip move between files in the current listing.
 */

import { apiUrl, formatFileSize } from './utils.js';
import { fileGlyph, previewMode, extensionOf } from './icons.js';

const TEXT_LIMIT = 512 * 1024;
const MAX_LINES = 20000;
const MAX_TABLE_ROWS = 500;

const spriteIcon = (id) => `<svg class="icon" aria-hidden="true"><use href="#${id}"></use></svg>`;

function encodePath(itemPath) {
  return itemPath.split('/').map(encodeURIComponent).join('/');
}

export function previewUrl(item) {
  return apiUrl(`/api/files/preview/${encodePath(item.path)}`);
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function formatWhen(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/**
 * Split CSV/TSV text into rows. Handles quoted fields with embedded
 * delimiters, doubled quotes and newlines; good enough for a preview.
 */
function parseDelimited(text, delimiter) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      if (rows.length > MAX_TABLE_ROWS) break;
    } else field += ch;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

let sharedAudioContext = null;

export class Viewer {
  /**
   * @param {{onDownload: Function, onShare: Function, onDelete: Function}} actions
   *   onDelete resolves true when the file was deleted.
   */
  constructor(actions) {
    this.actions = actions;
    this.items = [];
    this.index = 0;
    this.cleanup = [];
    this.loadToken = 0;
  }

  build() {
    if (this.dialog) return;
    const dialog = el('dialog', 'viewer');
    dialog.setAttribute('aria-labelledby', 'viewerName');
    // Focus lands on the dialog itself so arrow keys work at once and no
    // toolbar button shows a focus ring on open.
    dialog.tabIndex = -1;
    dialog.innerHTML = `
      <div class="viewer-shell">
        <header class="viewer-bar">
          <div class="viewer-id">
            <span class="file-glyph" data-ref="glyph"></span>
            <div class="viewer-id-text">
              <p class="viewer-name" id="viewerName" data-ref="name"></p>
              <p class="viewer-meta" data-ref="meta"></p>
            </div>
          </div>
          <div class="viewer-actions">
            <span class="viewer-count" data-ref="count"></span>
            <button type="button" class="btn btn-ghost btn-icon" data-act="download" title="Download (D)" aria-label="Download">${spriteIcon('i-download')}</button>
            <button type="button" class="btn btn-ghost btn-icon" data-act="share" title="Share" aria-label="Share">${spriteIcon('i-link')}</button>
            <button type="button" class="btn btn-ghost btn-icon" data-act="delete" title="Delete" aria-label="Delete">${spriteIcon('i-trash')}</button>
            <button type="button" class="btn btn-ghost btn-icon" data-act="close" title="Close (Esc)" aria-label="Close">${spriteIcon('i-x')}</button>
          </div>
        </header>
        <div class="viewer-main">
          <button type="button" class="viewer-nav is-prev" data-act="prev" aria-label="Previous file" title="Previous (←)">${spriteIcon('i-chevron')}</button>
          <div class="viewer-stage" data-ref="stage"></div>
          <button type="button" class="viewer-nav is-next" data-act="next" aria-label="Next file" title="Next (→)">${spriteIcon('i-chevron')}</button>
        </div>
        <nav class="viewer-strip" data-ref="strip" aria-label="Files in this folder"></nav>
      </div>`;
    document.body.appendChild(dialog);
    this.dialog = dialog;
    this.ref = Object.fromEntries(
      [...dialog.querySelectorAll('[data-ref]')].map((node) => [node.dataset.ref, node])
    );

    dialog.addEventListener('click', (event) => {
      const act = event.target.closest('[data-act]')?.dataset.act;
      if (act) this.run(act);
      else if (
        event.target === dialog ||
        event.target === this.ref.stage ||
        event.target.classList.contains('viewer-img-wrap')
      ) {
        this.close();
      }
    });
    dialog.addEventListener('close', () => this.teardown());
    dialog.addEventListener('keydown', (event) => this.onKey(event));
    this.bindSwipe();
  }

  run(act) {
    const item = this.items[this.index];
    if (act === 'close') this.close();
    else if (act === 'prev') this.go(-1);
    else if (act === 'next') this.go(1);
    else if (act === 'download') this.actions.onDownload?.(item);
    else if (act === 'share') this.actions.onShare?.(item);
    else if (act === 'delete') this.deleteCurrent();
  }

  onKey(event) {
    if (event.target.closest?.('input, textarea, select')) return;
    const inMedia = event.target.closest?.('video, audio');
    if (event.key === 'ArrowLeft' && !inMedia) this.go(-1);
    else if (event.key === 'ArrowRight' && !inMedia) this.go(1);
    else if (event.key === 'Home') this.show(0);
    else if (event.key === 'End') this.show(this.items.length - 1);
    else if (event.key === 'd' || event.key === 'D') this.run('download');
    else if (event.key === 'Delete') this.deleteCurrent();
    else return;
    event.preventDefault();
  }

  /** Horizontal swipe on touch screens moves between files. */
  bindSwipe() {
    let start = null;
    this.ref.stage.addEventListener('pointerdown', (event) => {
      if (event.pointerType !== 'touch') return;
      start = { x: event.clientX, y: event.clientY };
    });
    this.ref.stage.addEventListener('pointerup', (event) => {
      if (!start || event.pointerType !== 'touch') return;
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      start = null;
      if (this.ref.stage.querySelector('.is-zoomed')) return;
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) this.go(dx < 0 ? 1 : -1);
    });
  }

  /**
   * Open the viewer on items[index]. Folders in the list are skipped.
   */
  open(items, index = 0) {
    this.build();
    const target = items[index];
    this.items = items.filter((item) => item.type !== 'directory');
    this.index = Math.max(0, this.items.indexOf(target));
    if (!this.items.length) return;
    this.renderStrip();
    if (!this.dialog.open) {
      this.dialog.showModal();
      this.dialog.focus({ preventScroll: true });
    }
    this.show(this.index);
  }

  close() {
    if (this.dialog?.open) this.dialog.close();
  }

  go(step) {
    if (this.items.length < 2) return;
    this.show((this.index + step + this.items.length) % this.items.length);
  }

  async deleteCurrent() {
    const item = this.items[this.index];
    if (!item || !this.actions.onDelete) return;
    const deleted = await this.actions.onDelete(item);
    if (!deleted) return;
    this.items.splice(this.index, 1);
    if (!this.items.length) {
      this.close();
      return;
    }
    this.renderStrip();
    this.show(Math.min(this.index, this.items.length - 1));
  }

  renderStrip() {
    const strip = this.ref.strip;
    strip.replaceChildren();
    strip.hidden = this.items.length < 2;
    if (strip.hidden) return;
    const frag = document.createDocumentFragment();
    this.items.forEach((item, i) => {
      const btn = el('button', 'strip-item');
      btn.type = 'button';
      btn.title = item.name;
      btn.setAttribute('aria-label', item.name);
      if (previewMode(item) === 'image') {
        const img = el('img');
        img.loading = 'lazy';
        img.decoding = 'async';
        img.alt = '';
        img.src = previewUrl(item);
        btn.appendChild(img);
      } else {
        btn.innerHTML = `<span class="strip-glyph" data-kind="${previewMode(item) || 'file'}">${fileGlyph(item)}</span>`;
      }
      btn.addEventListener('click', () => this.show(i));
      frag.appendChild(btn);
    });
    strip.appendChild(frag);
  }

  show(index) {
    this.teardown();
    this.index = index;
    const item = this.items[index];
    const token = ++this.loadToken;
    const { glyph, name, meta, count, stage, strip } = this.ref;

    glyph.innerHTML = fileGlyph(item);
    name.textContent = item.name;
    name.title = item.path;
    this.baseMeta = [formatFileSize(item.size), formatWhen(item.uploadDate)]
      .filter(Boolean)
      .join(' · ');
    meta.textContent = this.baseMeta;
    count.textContent = this.items.length > 1 ? `${index + 1} / ${this.items.length}` : '';
    this.dialog.querySelectorAll('.viewer-nav').forEach((btn) => {
      btn.hidden = this.items.length < 2;
    });

    strip.querySelectorAll('.strip-item').forEach((btn, i) => {
      btn.classList.toggle('is-active', i === index);
      if (i === index) btn.setAttribute('aria-current', 'true');
      else btn.removeAttribute('aria-current');
    });
    strip.children[index]?.scrollIntoView({ block: 'nearest', inline: 'center' });

    stage.replaceChildren();
    stage.dataset.mode = previewMode(item) || 'none';
    const mode = previewMode(item);
    if (mode === 'image') this.showImage(item, token);
    else if (mode === 'video') this.showVideo(item);
    else if (mode === 'audio') this.showAudio(item);
    else if (mode === 'pdf') this.showPdf(item);
    else if (mode === 'text') this.showText(item, token);
    else this.showFallback(item);

    this.preloadNeighbour(1);
  }

  addMeta(text) {
    this.ref.meta.textContent = `${this.baseMeta} · ${text}`;
  }

  preloadNeighbour(step) {
    const next = this.items[(this.index + step + this.items.length) % this.items.length];
    if (next && previewMode(next) === 'image') new Image().src = previewUrl(next);
  }

  showImage(item, token) {
    const wrap = el('div', 'viewer-img-wrap');
    const img = el('img', 'viewer-img');
    img.alt = item.name;
    img.decoding = 'async';
    img.src = previewUrl(item);
    img.addEventListener('load', () => {
      if (token !== this.loadToken) return;
      this.addMeta(`${img.naturalWidth} × ${img.naturalHeight}`);
      wrap.classList.add('is-loaded');
    });
    img.addEventListener('error', () => {
      if (token === this.loadToken)
        this.showFallback(item, 'This image format cannot be shown here.');
    });
    // Click toggles between fit-to-screen and actual size.
    img.addEventListener('click', (event) => {
      event.stopPropagation();
      if (img.naturalWidth <= wrap.clientWidth && img.naturalHeight <= wrap.clientHeight) return;
      const zooming = !wrap.classList.contains('is-zoomed');
      const rect = img.getBoundingClientRect();
      const fx = (event.clientX - rect.left) / rect.width;
      const fy = (event.clientY - rect.top) / rect.height;
      wrap.classList.toggle('is-zoomed', zooming);
      if (zooming) {
        // Keep the clicked point under the cursor after zooming in.
        wrap.scrollLeft = fx * img.naturalWidth - wrap.clientWidth / 2;
        wrap.scrollTop = fy * img.naturalHeight - wrap.clientHeight / 2;
      }
    });
    wrap.appendChild(img);
    this.ref.stage.appendChild(wrap);
  }

  showVideo(item) {
    const video = el('video', 'viewer-video');
    video.controls = true;
    video.autoplay = true;
    video.playsInline = true;
    video.preload = 'metadata';
    video.src = previewUrl(item);
    video.addEventListener('loadedmetadata', () => {
      if (video.videoWidth) this.addMeta(`${video.videoWidth} × ${video.videoHeight}`);
    });
    video.addEventListener('error', () =>
      this.showFallback(item, 'This browser cannot play this video format.')
    );
    this.cleanup.push(() => {
      video.pause();
      video.removeAttribute('src');
      video.load();
    });
    this.ref.stage.appendChild(video);
  }

  showAudio(item) {
    const card = el('div', 'viewer-audio');
    const canvas = el('canvas', 'viewer-viz');
    canvas.setAttribute('aria-hidden', 'true');
    const title = el('p', 'viewer-audio-title', item.name);
    const audio = el('audio');
    audio.controls = true;
    audio.autoplay = true;
    audio.preload = 'metadata';
    audio.src = previewUrl(item);
    card.append(canvas, title, audio);
    this.ref.stage.appendChild(card);
    audio.addEventListener('error', () =>
      this.showFallback(item, 'This browser cannot play this audio format.')
    );

    let raf = 0;
    let source = null;
    let analyser = null;
    try {
      sharedAudioContext ??= new AudioContext();
      const ctx = sharedAudioContext;
      if (ctx.state === 'suspended') ctx.resume();
      source = ctx.createMediaElementSource(audio);
      analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.82;
      source.connect(analyser);
      analyser.connect(ctx.destination);
    } catch {
      analyser = null;
    }

    const bins = analyser ? new Uint8Array(analyser.frequencyBinCount) : null;
    const draw = (now) => {
      const g = canvas.getContext('2d');
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const size = canvas.clientWidth;
      if (canvas.width !== size * dpr) {
        canvas.width = size * dpr;
        canvas.height = size * dpr;
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, size, size);
      const c = size / 2;
      const inner = size * 0.24;
      const bars = 72;
      if (analyser && !audio.paused) analyser.getByteFrequencyData(bins);
      let energy = 0;
      for (let i = 0; i < bars; i += 1) {
        // Idle shimmer when paused or analysis is unavailable.
        const v =
          bins && !audio.paused
            ? bins[Math.floor((i / bars) * bins.length * 0.72)] / 255
            : 0.08 + 0.05 * Math.sin(now / 600 + i * 0.5);
        energy += v;
        const angle = (i / bars) * Math.PI * 2 - Math.PI / 2;
        const len = inner * 0.15 + v * size * 0.24;
        const hue = 163 + (i / bars) * 120;
        g.strokeStyle = `hsl(${hue} 85% ${55 + v * 15}%)`;
        g.lineWidth = Math.max(2, (Math.PI * 2 * inner) / bars - 2.5);
        g.lineCap = 'round';
        g.beginPath();
        g.moveTo(c + Math.cos(angle) * inner, c + Math.sin(angle) * inner);
        g.lineTo(c + Math.cos(angle) * (inner + len), c + Math.sin(angle) * (inner + len));
        g.stroke();
      }
      const pulse = energy / bars;
      const grad = g.createRadialGradient(c, c, 0, c, c, inner * 0.95);
      grad.addColorStop(0, `hsla(163, 85%, 65%, ${0.35 + pulse * 0.6})`);
      grad.addColorStop(1, 'hsla(163, 85%, 50%, 0)');
      g.fillStyle = grad;
      g.beginPath();
      g.arc(c, c, inner * (0.9 + pulse * 0.25), 0, Math.PI * 2);
      g.fill();
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);

    this.cleanup.push(() => {
      cancelAnimationFrame(raf);
      audio.pause();
      try {
        source?.disconnect();
        analyser?.disconnect();
      } catch {
        /* already disconnected */
      }
    });
  }

  showPdf(item) {
    const frame = el('iframe', 'viewer-pdf');
    frame.title = item.name;
    frame.src = previewUrl(item);
    this.ref.stage.appendChild(frame);
  }

  async showText(item, token) {
    const stage = this.ref.stage;
    stage.appendChild(el('div', 'viewer-loading', 'Loading…'));
    let text;
    let truncated;
    try {
      const response = await fetch(previewUrl(item), {
        headers: { Range: `bytes=0-${TEXT_LIMIT - 1}` },
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const buffer = await response.arrayBuffer();
      truncated = response.status === 206 && item.size > TEXT_LIMIT;
      text = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
    } catch {
      if (token === this.loadToken) this.showFallback(item, 'Could not load this file.');
      return;
    }
    if (token !== this.loadToken) return;
    stage.replaceChildren();

    const ext = extensionOf(item);
    if ((ext === '.csv' || ext === '.tsv') && text.trim()) {
      this.renderTable(text, ext === '.tsv' ? '\t' : ',', truncated);
      return;
    }
    if (ext === '.json' && !truncated) {
      try {
        text = JSON.stringify(JSON.parse(text), null, 2);
      } catch {
        /* show it as written */
      }
    }
    this.renderCode(text, truncated);
  }

  renderCode(text, truncated) {
    let lines = text.replace(/\r\n?/g, '\n').split('\n');
    if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
    const clipped = lines.length > MAX_LINES;
    if (clipped) lines = lines.slice(0, MAX_LINES);
    this.addMeta(`${lines.length.toLocaleString()}${clipped || truncated ? '+' : ''} lines`);

    const scroller = el('div', 'viewer-code');
    const gutter = el('pre', 'code-gutter');
    gutter.setAttribute('aria-hidden', 'true');
    gutter.textContent = lines.map((_, i) => i + 1).join('\n');
    const code = el('pre', 'code-body');
    code.textContent = lines.join('\n');
    code.tabIndex = 0;
    scroller.append(gutter, code);
    this.ref.stage.appendChild(scroller);
    if (truncated || clipped) this.ref.stage.appendChild(this.truncatedNote());
  }

  renderTable(text, delimiter, truncated) {
    const rows = parseDelimited(text, delimiter);
    const shown = rows.slice(0, MAX_TABLE_ROWS + 1);
    this.addMeta(
      `${rows.length > MAX_TABLE_ROWS || truncated ? `${MAX_TABLE_ROWS}+` : rows.length - 1} rows`
    );
    const scroller = el('div', 'viewer-table-wrap');
    const table = el('table', 'viewer-table');
    const [head, ...body] = shown;
    const thead = el('thead');
    const htr = el('tr');
    htr.appendChild(el('th', 'row-num', '#'));
    head.forEach((cell) => htr.appendChild(el('th', '', cell)));
    thead.appendChild(htr);
    const tbody = el('tbody');
    body.forEach((row, i) => {
      const tr = el('tr');
      tr.appendChild(el('td', 'row-num', String(i + 1)));
      row.forEach((cell) => tr.appendChild(el('td', '', cell)));
      tbody.appendChild(tr);
    });
    table.append(thead, tbody);
    scroller.appendChild(table);
    this.ref.stage.appendChild(scroller);
    if (truncated || rows.length > MAX_TABLE_ROWS) this.ref.stage.appendChild(this.truncatedNote());
  }

  truncatedNote() {
    const note = el('p', 'viewer-note');
    note.textContent = 'Preview shows the beginning of this file. ';
    const link = el('button', 'link-btn', 'Download the full file');
    link.type = 'button';
    link.addEventListener('click', () => this.run('download'));
    note.appendChild(link);
    return note;
  }

  showFallback(item, reason) {
    const stage = this.ref.stage;
    stage.replaceChildren();
    stage.dataset.mode = 'none';
    const card = el('div', 'viewer-fallback');
    const glyph = el('span', 'file-glyph file-glyph-xl');
    glyph.innerHTML = fileGlyph(item);
    const ext = extensionOf(item);
    const title = el('p', 'viewer-fallback-title', item.name);
    const sub = el(
      'p',
      'muted small',
      reason || `No preview for ${ext ? `${ext.slice(1).toUpperCase()} files` : 'this file'}.`
    );
    const btn = el('button', 'btn btn-primary');
    btn.type = 'button';
    btn.innerHTML = `${spriteIcon('i-download')}<span>Download · ${formatFileSize(item.size)}</span>`;
    btn.addEventListener('click', () => this.run('download'));
    card.append(glyph, title, sub, btn);
    stage.appendChild(card);
  }

  teardown() {
    this.cleanup.splice(0).forEach((fn) => {
      try {
        fn();
      } catch {
        /* ignore */
      }
    });
  }
}

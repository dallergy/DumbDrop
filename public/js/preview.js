/**
 * Inline file preview for the library: images, video, audio, PDF and text.
 * The server decides what is safe to show (GET /api/files/preview/*);
 * this list only decides which files get a Preview action.
 */

import { apiUrl, openDialog, closeDialog, formatFileSize } from './utils.js';

const KINDS = {
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp'],
  video: ['mp4', 'm4v', 'webm', 'mov'],
  audio: ['mp3', 'm4a', 'aac', 'wav', 'ogg', 'oga', 'opus', 'flac'],
  pdf: ['pdf'],
  text: [
    'txt',
    'md',
    'markdown',
    'log',
    'csv',
    'tsv',
    'json',
    'yaml',
    'yml',
    'toml',
    'ini',
    'conf',
    'cfg',
    'env',
    'sh',
    'bash',
    'zsh',
    'ps1',
    'bat',
    'py',
    'rb',
    'go',
    'rs',
    'java',
    'kt',
    'c',
    'h',
    'cpp',
    'hpp',
    'cs',
    'js',
    'mjs',
    'cjs',
    'ts',
    'tsx',
    'jsx',
    'css',
    'scss',
    'sql',
    'diff',
    'patch',
    'srt',
    'vtt',
    'nfo',
  ],
};
const KIND_BY_EXT = new Map(
  Object.entries(KINDS).flatMap(([kind, exts]) => exts.map((ext) => [ext, kind]))
);

/** Only the start of large text files is shown. */
const TEXT_PREVIEW_BYTES = 256 * 1024;

/**
 * @param {string} name
 * @returns {'image'|'video'|'audio'|'pdf'|'text'|null}
 */
export function previewKind(name) {
  const dot = name.lastIndexOf('.');
  if (dot < 0) return null;
  return KIND_BY_EXT.get(name.slice(dot + 1).toLowerCase()) || null;
}

function previewUrl(filePath) {
  return apiUrl(`/api/files/preview/${filePath.split('/').map(encodeURIComponent).join('/')}`);
}

export class FilePreview {
  /**
   * @param {{ onDownload: (path: string) => void }} options
   */
  constructor({ onDownload }) {
    this.dialog = document.getElementById('previewModal');
    this.stage = document.getElementById('previewStage');
    this.title = document.getElementById('previewTitle');
    this.meta = document.getElementById('previewMeta');
    this.prevBtn = document.getElementById('previewPrev');
    this.nextBtn = document.getElementById('previewNext');
    this.onDownload = onDownload;
    this.items = [];
    this.index = 0;
    this.loadId = 0;
    if (!this.dialog) return;

    document.getElementById('previewClose').addEventListener('click', () => this.close());
    document
      .getElementById('previewDownload')
      .addEventListener('click', () => this.onDownload(this.items[this.index].path));
    this.prevBtn.addEventListener('click', () => this.step(-1));
    this.nextBtn.addEventListener('click', () => this.step(1));
    this.dialog.addEventListener('keydown', (event) => {
      if (event.target.closest('video, audio')) return;
      if (event.key === 'ArrowLeft') this.step(-1);
      else if (event.key === 'ArrowRight') this.step(1);
    });
    // Stop playback and free memory when the dialog closes.
    this.dialog.addEventListener('close', () => this.stage.replaceChildren());
  }

  /**
   * @param {{ path: string, name: string, size?: number }} item
   * @param {Array<{ path: string, name: string, size?: number }>} siblings files in view
   */
  open(item, siblings = [item]) {
    if (!this.dialog) return;
    this.items = siblings.filter((entry) => previewKind(entry.name));
    this.index = Math.max(
      0,
      this.items.findIndex((entry) => entry.path === item.path)
    );
    if (!this.items.length) this.items = [item];
    this.show();
    openDialog(this.dialog);
  }

  close() {
    closeDialog(this.dialog);
  }

  step(delta) {
    if (this.items.length < 2) return;
    this.index = (this.index + delta + this.items.length) % this.items.length;
    this.show();
  }

  show() {
    const item = this.items[this.index];
    const kind = previewKind(item.name);
    const url = previewUrl(item.path);
    const loadId = ++this.loadId;
    this.title.textContent = item.name;
    this.title.title = item.path;
    const position = this.items.length > 1 ? `${this.index + 1} of ${this.items.length}` : '';
    this.meta.textContent = [position, item.size != null ? formatFileSize(item.size) : '']
      .filter(Boolean)
      .join(' · ');
    this.prevBtn.hidden = this.nextBtn.hidden = this.items.length < 2;

    let el;
    if (kind === 'image') {
      el = document.createElement('img');
      el.alt = item.name;
      el.src = url;
    } else if (kind === 'video' || kind === 'audio') {
      el = document.createElement(kind);
      el.controls = true;
      el.preload = 'metadata';
      el.src = url;
    } else if (kind === 'pdf') {
      el = document.createElement('iframe');
      el.title = item.name;
      el.src = url;
    } else {
      el = document.createElement('pre');
      el.className = 'preview-text';
      el.textContent = 'Loading…';
      this.loadText(url, el, loadId, item.size);
    }
    el.classList.add('preview-media', `preview-${kind}`);
    this.stage.replaceChildren(el);
  }

  async loadText(url, el, loadId, size) {
    try {
      const response = await fetch(url, {
        credentials: 'include',
        headers: { Range: `bytes=0-${TEXT_PREVIEW_BYTES - 1}` },
      });
      if (!response.ok) throw new Error((await response.json()).error || 'Preview failed');
      const text = await response.text();
      if (loadId !== this.loadId) return;
      const truncated = size > TEXT_PREVIEW_BYTES;
      el.textContent = truncated
        ? `${text}\n\n… Showing the first ${formatFileSize(TEXT_PREVIEW_BYTES)}. Download for the full file.`
        : text;
    } catch (error) {
      if (loadId === this.loadId) el.textContent = error.message;
    }
  }
}

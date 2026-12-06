/**
 * File library, share links, rename/share dialogs.
 * Folder navigation, sortable table or gallery grid, multi-select with bulk
 * ZIP download and delete, a storage breakdown, and the file viewer.
 */

import {
  apiUrl,
  formatFileSize,
  toast,
  askConfirm,
  openDialog,
  closeDialog,
  readSetting,
  writeSetting,
  runPool,
} from './utils.js';
import { fileGlyph, fileKind, previewMode, extensionOf } from './icons.js';
import { Viewer, previewUrl } from './preview.js';

// Storage breakdown categories, in display order.
const KINDS = [
  ['image', 'Images'],
  ['video', 'Video'],
  ['audio', 'Audio'],
  ['document', 'Documents'],
  ['code', 'Code'],
  ['archive', 'Archives'],
  ['other', 'Other'],
];
const KIND_LABEL = Object.fromEntries(KINDS);

// Node's default header limit is 16 KB; stay well under it for ZIP URLs.
const MAX_ZIP_URL = 12000;

const spriteIcon = (id) => `<svg class="icon" aria-hidden="true"><use href="#${id}"></use></svg>`;

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

function parentPath(itemPath) {
  const parts = itemPath.split('/').filter(Boolean);
  parts.pop();
  return parts;
}

function encodePath(itemPath) {
  return itemPath.split('/').map(encodeURIComponent).join('/');
}

function emptyRow(title, detail = '', isError = false) {
  const tr = document.createElement('tr');
  tr.className = `empty-row${isError ? ' error' : ''}`;
  const td = document.createElement('td');
  td.colSpan = 5;
  const box = document.createElement('div');
  box.className = 'empty-state';
  const strong = document.createElement('strong');
  strong.textContent = title;
  box.appendChild(strong);
  if (detail) {
    const p = document.createElement('span');
    p.textContent = detail;
    box.appendChild(p);
  }
  td.appendChild(box);
  tr.appendChild(td);
  return tr;
}

function iconButton(icon, label, handler, extraClass = '') {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `btn btn-ghost btn-icon btn-sm ${extraClass}`.trim();
  btn.setAttribute('aria-label', label);
  btn.title = label;
  btn.innerHTML = spriteIcon(icon);
  btn.addEventListener('click', (event) => {
    event.stopPropagation();
    handler(btn);
  });
  return btn;
}

/**
 * Shared overflow menu. Only one is open at a time.
 */
function closeMenus() {
  document.querySelectorAll('.menu').forEach((el) => el.remove());
}

function openMenu(anchor, entries) {
  closeMenus();
  const menu = document.createElement('div');
  menu.className = 'menu';
  menu.setAttribute('role', 'menu');
  entries.forEach((entry) => {
    if (entry === 'sep') {
      const sep = document.createElement('div');
      sep.className = 'menu-sep';
      menu.appendChild(sep);
      return;
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('role', 'menuitem');
    btn.innerHTML = spriteIcon(entry.icon);
    btn.append(entry.label);
    if (entry.danger) btn.classList.add('is-danger');
    btn.addEventListener('click', (event) => {
      event.stopPropagation();
      closeMenus();
      entry.run();
    });
    menu.appendChild(btn);
  });
  menu.addEventListener('keydown', (event) => {
    const items = [...menu.querySelectorAll('button')];
    const index = items.indexOf(document.activeElement);
    if (event.key === 'ArrowDown') items[(index + 1) % items.length].focus();
    else if (event.key === 'ArrowUp') items[(index - 1 + items.length) % items.length].focus();
    else if (event.key === 'Escape') {
      closeMenus();
      anchor.focus();
    } else return;
    event.preventDefault();
  });
  document.body.appendChild(menu);
  const rect = anchor.getBoundingClientRect();
  const below = rect.bottom + 4 + menu.offsetHeight <= window.innerHeight - 8;
  const top = below ? rect.bottom + 4 : rect.top - menu.offsetHeight - 4;
  const left = Math.min(rect.right - menu.offsetWidth, window.innerWidth - menu.offsetWidth - 8);
  menu.style.top = `${Math.max(8, top)}px`;
  menu.style.left = `${Math.max(8, left)}px`;
  menu.querySelector('button')?.focus({ preventScroll: true });
}

document.addEventListener('click', closeMenus);
window.addEventListener('resize', closeMenus);
window.addEventListener('scroll', closeMenus, { passive: true });

export class FileListManager {
  constructor() {
    this.uploadedFilesContent = document.getElementById('uploadedFilesContent');
    this.totalFilesSpan = document.getElementById('totalFiles');
    this.totalSizeSpan = document.getElementById('totalSize');
    this.refreshBtn = document.getElementById('refreshFilesBtn');
    this.searchInput = document.getElementById('fileSearch');
    this.breadcrumb = document.getElementById('fileBreadcrumb');
    this.renameModal = document.getElementById('renameModal');
    this.renameInput = document.getElementById('renameInput');
    this.shareModal = document.getElementById('shareModal');
    this.currentRenameData = null;
    this.cwd = [];
    this.items = [];
    this.loaded = false;
    this.filter = '';
    this.sortKey = 'name';
    this.sortDir = 'asc';
    this.grid = document.getElementById('fileGrid');
    this.tableCard = document.getElementById('fileTableCard');
    this.layoutBtn = document.getElementById('layoutToggle');
    this.bulkBar = document.getElementById('bulkBar');
    this.breakdown = document.getElementById('storageBreakdown');
    this.selectAllBox = document.getElementById('selectAll');
    this.layout = readSetting('layout', 'list') === 'grid' ? 'grid' : 'list';
    this.selected = new Set();
    this.anchorPath = null;
    this.kindFilter = '';
    this.rows = [];
    this.viewer = new Viewer({
      onDownload: (item) => this.downloadFile(item.path),
      onShare: (item) => this.openShare(item.path),
      onDelete: (item) => this.deleteItem(item.path, item.type),
    });

    if (!window.APP_CONFIG?.showFileList) return;
    this.init();
  }

  init() {
    this.refreshBtn.addEventListener('click', () => this.loadFiles());
    this.searchInput?.addEventListener('input', (e) => {
      this.filter = e.target.value.trim().toLowerCase();
      if (this.filter) this.cwd = [];
      this.render();
    });
    this.searchInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.searchInput.value) {
        e.preventDefault();
        this.searchInput.value = '';
        this.filter = '';
        this.render();
      }
    });
    this.renameModal.addEventListener('close', () => {
      this.currentRenameData = null;
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === '/' && e.target === document.body && document.body.dataset.view === 'files') {
        e.preventDefault();
        this.searchInput?.focus();
      }
    });
    document.querySelectorAll('.th-sort').forEach((btn) => {
      btn.addEventListener('click', () => this.setSort(btn.dataset.sort));
    });
    this.layoutBtn?.addEventListener('click', () => this.toggleLayout());
    this.syncLayoutButton();
    this.selectAllBox?.addEventListener('click', (event) => {
      event.preventDefault();
      this.selectAllVisible();
    });
    this.bulkBar?.addEventListener('click', (event) => {
      const act = event.target.closest('[data-bulk]')?.dataset.bulk;
      if (act === 'download') this.downloadSelected();
      else if (act === 'delete') this.deleteSelected();
      else if (act === 'clear') this.clearSelection();
      else if (act === 'all') this.selectAllVisible();
    });
    document.addEventListener('keydown', (event) => this.onLibraryKey(event));
    this.loadFiles();
  }

  /** Library-only shortcuts; app-wide ones live in app.js. */
  onLibraryKey(event) {
    if (document.body.dataset.view !== 'files') return;
    if (document.querySelector('dialog[open]')) return;
    if (event.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
    const mod = event.metaKey || event.ctrlKey;
    if (mod && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      this.selectAllVisible(true);
    } else if (event.key === 'Escape' && this.selected.size) {
      this.clearSelection();
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && this.selected.size) {
      event.preventDefault();
      this.deleteSelected();
    }
  }

  // ----- layout -----

  toggleLayout() {
    this.layout = this.layout === 'grid' ? 'list' : 'grid';
    writeSetting('layout', this.layout);
    this.syncLayoutButton();
    this.render();
  }

  syncLayoutButton() {
    if (!this.layoutBtn) return;
    const toGrid = this.layout !== 'grid';
    this.layoutBtn.querySelector('use')?.setAttribute('href', toGrid ? '#i-grid' : '#i-list');
    const label = toGrid ? 'Gallery view (V)' : 'List view (V)';
    this.layoutBtn.setAttribute('aria-label', label);
    this.layoutBtn.title = label;
  }

  // ----- selection -----

  /** Select or toggle an item; with range, select everything from the last anchor. */
  toggleSelect(item, range = false) {
    const paths = this.rows.map((row) => row.path);
    const from = paths.indexOf(this.anchorPath);
    const to = paths.indexOf(item.path);
    if (range && from >= 0 && to >= 0) {
      const [lo, hi] = from < to ? [from, to] : [to, from];
      for (let i = lo; i <= hi; i += 1) this.selected.add(paths[i]);
    } else {
      if (this.selected.has(item.path)) this.selected.delete(item.path);
      else this.selected.add(item.path);
      this.anchorPath = item.path;
    }
    this.syncSelection();
  }

  /** Select every visible item, or clear when they are all selected already. */
  selectAllVisible(forceSelect = false) {
    const all = this.rows.length && this.rows.every((row) => this.selected.has(row.path));
    if (all && !forceSelect) this.selected.clear();
    else this.rows.forEach((row) => this.selected.add(row.path));
    this.syncSelection();
  }

  clearSelection() {
    this.selected.clear();
    this.anchorPath = null;
    this.syncSelection();
  }

  selectedItems() {
    const byPath = new Map(this.flatten(this.items).map((item) => [item.path, item]));
    return [...this.selected].map((p) => byPath.get(p)).filter(Boolean);
  }

  /** Reflect the selection on rows, tiles, the header checkbox and the bulk bar. */
  syncSelection() {
    document
      .querySelectorAll('#uploadedFilesContent [data-path], #fileGrid [data-path]')
      .forEach((node) => {
        const on = this.selected.has(node.dataset.path);
        node.classList.toggle('is-selected', on);
        const box = node.querySelector('.check');
        if (box) box.checked = on;
        if (node.matches('tr')) node.setAttribute('aria-selected', String(on));
      });
    const visibleSelected = this.rows.filter((row) => this.selected.has(row.path)).length;
    if (this.selectAllBox) {
      this.selectAllBox.checked = this.rows.length > 0 && visibleSelected === this.rows.length;
      this.selectAllBox.indeterminate = visibleSelected > 0 && visibleSelected < this.rows.length;
    }
    const count = this.selected.size;
    document.body.classList.toggle('has-selection', count > 0);
    if (!this.bulkBar) return;
    this.bulkBar.hidden = count === 0;
    if (!count) return;
    const items = this.selectedItems();
    const bytes = items.reduce((sum, item) => sum + (item.size || 0), 0);
    this.bulkBar.querySelector('[data-ref="count"]').textContent = `${count} selected`;
    this.bulkBar.querySelector('[data-ref="size"]').textContent = formatFileSize(bytes);
    const single = items.length === 1 && items[0].type === 'file';
    this.bulkBar.querySelector('[data-ref="download-label"]').textContent = single
      ? 'Download'
      : 'Download .zip';
  }

  /** Selected paths minus any whose parent folder is also selected. */
  topLevelSelection() {
    const paths = [...this.selected].sort();
    return paths.filter((p) => !paths.some((other) => other !== p && p.startsWith(`${other}/`)));
  }

  downloadSelected() {
    const items = this.selectedItems();
    if (items.length === 1 && items[0].type === 'file') {
      this.downloadFile(items[0].path);
      return;
    }
    const query = this.topLevelSelection()
      .map((p) => `path=${encodeURIComponent(p)}`)
      .join('&');
    const url = apiUrl(`/api/files/zip?${query}`);
    if (url.length > MAX_ZIP_URL) {
      toast('Too many items for one archive. Select their folder instead.', false);
      return;
    }
    const link = document.createElement('a');
    link.href = url;
    link.download = '';
    link.click();
    toast(`Preparing ZIP of ${items.length} item${items.length === 1 ? '' : 's'}…`);
  }

  async deleteSelected() {
    const paths = this.topLevelSelection();
    if (!paths.length) return;
    const ok = await askConfirm({
      title: `Delete ${paths.length} item${paths.length === 1 ? '' : 's'}?`,
      message:
        'Selected files and folders, with everything inside them, will be permanently deleted.',
      ok: 'Delete',
    });
    if (!ok) return;
    let failed = 0;
    await runPool(paths, 4, async (itemPath) => {
      try {
        const response = await fetch(apiUrl(`/api/files/${encodePath(itemPath)}`), {
          method: 'DELETE',
        });
        if (!response.ok && response.status !== 404) failed += 1;
      } catch {
        failed += 1;
      }
    });
    const done = paths.length - failed;
    toast(
      failed ? `${done} deleted, ${failed} failed` : `Deleted ${done} item${done === 1 ? '' : 's'}`,
      !failed
    );
    this.clearSelection();
    window.dispatchEvent(new CustomEvent('dumbdrop:files-changed'));
    this.loadFiles();
  }

  // ----- viewer -----

  /** Every file in the library, flattened, for the command palette. */
  allFiles() {
    return this.flatten(this.items).filter((item) => item.type === 'file');
  }

  openPreview(item, list = this.rows) {
    const files = list.filter((entry) => entry.type === 'file');
    this.viewer.open(files, Math.max(0, files.indexOf(item)));
  }

  /** Go to the file's folder, then open it in the viewer among its siblings. */
  reveal(item) {
    this.filter = '';
    this.kindFilter = '';
    if (this.searchInput) this.searchInput.value = '';
    this.cwd = parentPath(item.path);
    this.render();
    const match = this.rows.find((row) => row.path === item.path) || item;
    this.openPreview(match);
  }

  closeMenu() {
    closeMenus();
  }

  setSort(key) {
    if (this.sortKey === key) this.sortDir = this.sortDir === 'asc' ? 'desc' : 'asc';
    else {
      this.sortKey = key;
      this.sortDir = key === 'name' ? 'asc' : 'desc';
    }
    document.querySelectorAll('.th-sort').forEach((btn) => {
      btn.dataset.dir = btn.dataset.sort === this.sortKey ? this.sortDir : '';
    });
    this.render();
  }

  async loadFiles() {
    try {
      if (!this.loaded) this.uploadedFilesContent.replaceChildren(emptyRow('Loading…'));
      this.refreshBtn.disabled = true;
      const response = await fetch(apiUrl('/api/files'));
      if (response.status === 401) {
        // Session ended (logout elsewhere, PIN changed, or expired).
        window.location.href = apiUrl('/login.html');
        return;
      }
      if (!response.ok) throw new Error(`Could not load files (HTTP ${response.status})`);
      const data = await response.json();
      this.items = data.items || [];
      this.totalFiles = data.totalFiles;
      this.totalSize = data.totalSize;
      this.loaded = true;
      this.render();
    } catch (error) {
      this.uploadedFilesContent.replaceChildren(emptyRow(error.message, '', true));
    } finally {
      this.refreshBtn.disabled = false;
    }
  }

  flatten(items, acc = []) {
    for (const item of items) {
      acc.push(item);
      if (item.children?.length) this.flatten(item.children, acc);
    }
    return acc;
  }

  itemsAtCwd() {
    let current = this.items;
    for (const segment of this.cwd) {
      const folder = current.find((item) => item.type === 'directory' && item.name === segment);
      if (!folder) {
        this.cwd = [];
        return this.items;
      }
      current = folder.children || [];
    }
    return current;
  }

  sortItems(items) {
    const dir = this.sortDir === 'asc' ? 1 : -1;
    return [...items].sort((a, b) => {
      if (this.sortKey === 'name' && a.type !== b.type) {
        return a.type === 'directory' ? -1 : 1;
      }
      if (this.sortKey === 'size') return (a.size - b.size) * dir;
      if (this.sortKey === 'date') {
        return (new Date(a.uploadDate) - new Date(b.uploadDate)) * dir;
      }
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) * dir;
    });
  }

  render() {
    const count = this.totalFiles ?? 0;
    this.totalFilesSpan.textContent = String(count);
    this.totalFilesSpan.nextSibling.textContent = count === 1 ? ' file · ' : ' files · ';
    this.totalSizeSpan.textContent = formatFileSize(this.totalSize);
    this.renderBreadcrumb();
    this.renderBreakdown();

    let rows;
    if (this.filter || this.kindFilter) {
      rows = this.flatten(this.items).filter(
        (item) =>
          (!this.filter || item.name.toLowerCase().includes(this.filter)) &&
          (!this.kindFilter || fileKind(item) === this.kindFilter)
      );
    } else {
      rows = this.itemsAtCwd();
    }
    rows = this.sortItems(rows);
    this.rows = rows;

    // Drop selections for items that were deleted or renamed elsewhere.
    const existing = new Set(this.flatten(this.items).map((item) => item.path));
    for (const p of this.selected) if (!existing.has(p)) this.selected.delete(p);

    const grid = this.layout === 'grid';
    document.body.dataset.layout = this.layout;
    if (this.tableCard) this.tableCard.hidden = grid;
    if (this.grid) this.grid.hidden = !grid;

    if (!rows.length) {
      const [title, detail] = this.filter
        ? ['No matches', `Nothing named “${this.filter}”.`]
        : this.kindFilter
          ? [`No ${KIND_LABEL[this.kindFilter].toLowerCase()}`, '']
          : this.cwd.length
            ? ['This folder is empty', '']
            : ['No files yet', 'Drop files anywhere on this page to upload.'];
      this.uploadedFilesContent.replaceChildren(emptyRow(title, detail));
      if (this.grid) {
        const box = emptyRow(title, detail).querySelector('.empty-state');
        box.classList.add('grid-empty');
        this.grid.replaceChildren(box);
      }
      this.syncSelection();
      return;
    }

    const frag = document.createDocumentFragment();
    if (grid) {
      rows.forEach((item) => frag.appendChild(this.createTile(item)));
      this.grid.replaceChildren(frag);
      this.uploadedFilesContent.replaceChildren();
      this.observeTiles();
    } else {
      rows.forEach((item) => frag.appendChild(this.createRow(item)));
      this.uploadedFilesContent.replaceChildren(frag);
      this.grid?.replaceChildren();
    }
    this.syncSelection();
  }

  /** Stacked bar of storage by file kind; each legend entry filters the library. */
  renderBreakdown() {
    if (!this.breakdown) return;
    const totals = Object.fromEntries(KINDS.map(([kind]) => [kind, { bytes: 0, count: 0 }]));
    for (const item of this.flatten(this.items)) {
      if (item.type !== 'file') continue;
      const bucket = totals[fileKind(item)];
      bucket.bytes += item.size;
      bucket.count += 1;
    }
    const total = Object.values(totals).reduce((sum, t) => sum + t.bytes, 0);
    const files = Object.values(totals).reduce((sum, t) => sum + t.count, 0);
    this.breakdown.hidden = files === 0;
    if (!files) return;

    const bar = document.createElement('div');
    bar.className = 'breakdown-bar';
    bar.setAttribute('role', 'img');
    const legend = document.createElement('div');
    legend.className = 'breakdown-legend';
    const described = [];
    for (const [kind, label] of KINDS) {
      const { bytes, count } = totals[kind];
      if (!count) continue;
      const share = total ? bytes / total : 0;
      const seg = document.createElement('span');
      seg.className = 'breakdown-seg';
      seg.dataset.kind = kind;
      seg.style.flexGrow = String(Math.max(share, 0.004));
      seg.title = `${label}: ${formatFileSize(bytes)} (${Math.round(share * 100)}%)`;
      if (this.kindFilter && this.kindFilter !== kind) seg.classList.add('is-dim');
      bar.appendChild(seg);
      described.push(`${label} ${formatFileSize(bytes)}`);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'breakdown-key';
      btn.dataset.kind = kind;
      btn.setAttribute('aria-pressed', String(this.kindFilter === kind));
      btn.title = `Show only ${label.toLowerCase()}`;
      const dot = document.createElement('span');
      dot.className = 'breakdown-dot';
      const name = document.createElement('span');
      name.textContent = label;
      const size = document.createElement('span');
      size.className = 'breakdown-size';
      size.textContent = `${count} · ${formatFileSize(bytes)}`;
      btn.append(dot, name, size);
      btn.addEventListener('click', () => this.setKindFilter(kind));
      legend.appendChild(btn);
    }
    bar.setAttribute('aria-label', `Storage by type: ${described.join(', ')}`);
    this.breakdown.replaceChildren(bar, legend);
  }

  setKindFilter(kind) {
    this.kindFilter = this.kindFilter === kind ? '' : kind;
    if (this.kindFilter) this.cwd = [];
    this.render();
  }

  renderBreadcrumb() {
    if (!this.breadcrumb) return;
    this.breadcrumb.replaceChildren();
    const root = this.crumbButton('Files', []);
    if (!this.cwd.length && !this.filter && !this.kindFilter) {
      root.setAttribute('aria-current', 'location');
    }
    this.breadcrumb.appendChild(root);
    if (this.filter || this.kindFilter) {
      const kind = this.kindFilter ? KIND_LABEL[this.kindFilter] : '';
      const label = this.filter
        ? `${kind ? `${kind} matching` : 'Results for'} “${this.filter}”`
        : `All ${kind.toLowerCase()}`;
      this.breadcrumb.append(this.crumbSep(), this.crumbLabel(label));
      return;
    }
    this.cwd.forEach((segment, index) => {
      this.breadcrumb.appendChild(this.crumbSep());
      const path = this.cwd.slice(0, index + 1);
      const btn = this.crumbButton(segment, path);
      if (index === this.cwd.length - 1) btn.setAttribute('aria-current', 'location');
      this.breadcrumb.appendChild(btn);
    });
  }

  crumbButton(label, path) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'crumb';
    btn.textContent = label;
    btn.title = label;
    btn.addEventListener('click', () => {
      this.filter = '';
      this.kindFilter = '';
      if (this.searchInput) this.searchInput.value = '';
      this.cwd = path;
      this.render();
    });
    return btn;
  }

  crumbSep() {
    const sep = document.createElement('span');
    sep.className = 'crumb-sep';
    sep.setAttribute('aria-hidden', 'true');
    sep.innerHTML = spriteIcon('i-chevron');
    return sep;
  }

  crumbLabel(text) {
    const span = document.createElement('span');
    span.className = 'crumb';
    span.setAttribute('aria-current', 'location');
    span.textContent = text;
    return span;
  }

  /** Click handling shared by table rows and gallery tiles. */
  activate(item, event) {
    if (event.shiftKey || event.metaKey || event.ctrlKey || this.selected.size) {
      this.toggleSelect(item, event.shiftKey);
      return;
    }
    if (item.type === 'directory') this.openFolder(item);
    else this.openPreview(item);
  }

  selectBox(item) {
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.className = 'check';
    box.checked = this.selected.has(item.path);
    box.setAttribute('aria-label', `Select ${item.name}`);
    box.addEventListener('click', (event) => {
      event.stopPropagation();
      // The selection set is the source of truth; syncSelection sets .checked.
      this.toggleSelect(item, event.shiftKey);
    });
    return box;
  }

  bindActivation(node, item) {
    node.tabIndex = 0;
    node.dataset.path = item.path;
    node.addEventListener('click', (event) => {
      if (event.target.closest('button, input, a')) return;
      this.activate(item, event);
    });
    node.addEventListener('keydown', (event) => {
      if (event.target !== node) return;
      if (event.key === 'Enter') this.activate(item, event);
      else if (event.key === ' ') this.toggleSelect(item, event.shiftKey);
      else return;
      event.preventDefault();
    });
  }

  createRow(item) {
    const isDir = item.type === 'directory';
    const tr = document.createElement('tr');
    if (isDir) tr.className = 'is-dir';
    const checkTd = document.createElement('td');
    checkTd.className = 'col-check';
    checkTd.appendChild(this.selectBox(item));

    const nameTd = document.createElement('td');
    const cell = document.createElement('div');
    cell.className = 'file-cell';
    const glyph = document.createElement('span');
    glyph.className = `file-glyph${isDir ? ' is-dir' : ''}`;
    glyph.innerHTML = fileGlyph(item);
    const text = document.createElement('div');
    text.className = 'file-text';
    const name = document.createElement('div');
    name.className = 'file-name';
    name.textContent = item.name;
    name.title = item.name;
    text.appendChild(name);
    if (this.filter && item.path.includes('/')) {
      const path = document.createElement('div');
      path.className = 'file-path';
      path.textContent = parentPath(item.path).join(' / ');
      text.appendChild(path);
    }
    const sizeLabel = formatFileSize(item.size);
    const detail = isDir ? this.folderSummary(item) : formatDate(item.uploadDate);
    const meta = document.createElement('div');
    meta.className = 'file-meta';
    meta.textContent = `${sizeLabel} · ${detail}`;
    text.appendChild(meta);
    cell.append(glyph, text);
    nameTd.appendChild(cell);

    const sizeTd = document.createElement('td');
    sizeTd.className = 'col-size';
    sizeTd.textContent = sizeLabel;

    const dateTd = document.createElement('td');
    dateTd.className = 'col-date';
    dateTd.textContent = detail;

    const actionTd = document.createElement('td');
    actionTd.className = 'col-actions';
    const actions = document.createElement('div');
    actions.className = 'row-actions';
    if (!isDir) {
      actions.appendChild(
        iconButton(
          'i-download',
          `Download ${item.name}`,
          () => this.downloadFile(item.path),
          'row-quick'
        )
      );
    }
    actions.appendChild(
      iconButton('i-link', `Share ${item.name}`, () => this.openShare(item.path), 'row-quick')
    );
    actions.appendChild(
      iconButton('i-more', `More actions for ${item.name}`, (btn) => this.openMenu(btn, item))
    );
    actionTd.appendChild(actions);

    tr.append(checkTd, nameTd, sizeTd, dateTd, actionTd);
    this.bindActivation(tr, item);
    return tr;
  }

  createTile(item) {
    const isDir = item.type === 'directory';
    const kind = fileKind(item);
    const mode = previewMode(item);
    const tile = document.createElement('div');
    tile.className = `tile${isDir ? ' is-dir' : ''}`;
    tile.setAttribute('role', 'button');
    tile.setAttribute('aria-label', isDir ? `Open folder ${item.name}` : `Preview ${item.name}`);

    const thumb = document.createElement('div');
    thumb.className = 'tile-thumb';
    thumb.dataset.kind = kind;
    const glyph = document.createElement('span');
    glyph.className = 'tile-glyph';
    glyph.innerHTML = fileGlyph(item);
    thumb.appendChild(glyph);
    if (mode === 'image') {
      const img = document.createElement('img');
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.addEventListener('load', () => thumb.classList.add('has-media'));
      img.addEventListener('error', () => img.remove());
      img.src = previewUrl(item);
      thumb.appendChild(img);
    } else if (mode === 'video') {
      // Loaded when the tile scrolls into view; plays muted on hover.
      const video = document.createElement('video');
      video.muted = true;
      video.loop = true;
      video.playsInline = true;
      video.preload = 'none';
      video.dataset.src = `${previewUrl(item)}#t=0.5`;
      video.addEventListener('loadeddata', () => thumb.classList.add('has-media'));
      video.addEventListener('error', () => video.remove());
      thumb.appendChild(video);
      tile.addEventListener('pointerenter', () => {
        if (video.src) video.play().catch(() => {});
      });
      tile.addEventListener('pointerleave', () => video.pause());
    }
    if (mode === 'video' || mode === 'audio') {
      const badge = document.createElement('span');
      badge.className = 'tile-play';
      badge.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-play"></use></svg>';
      thumb.appendChild(badge);
    }
    const ext = extensionOf(item);
    if (!isDir && ext && mode !== 'image') {
      const tag = document.createElement('span');
      tag.className = 'tile-ext';
      tag.textContent = ext.slice(1, 6).toUpperCase();
      thumb.appendChild(tag);
    }

    const info = document.createElement('div');
    info.className = 'tile-info';
    const name = document.createElement('div');
    name.className = 'tile-name';
    name.textContent = item.name;
    name.title = item.path;
    const meta = document.createElement('div');
    meta.className = 'tile-meta';
    meta.textContent = isDir
      ? `${this.folderSummary(item)} · ${formatFileSize(item.size)}`
      : `${formatFileSize(item.size)} · ${formatDate(item.uploadDate)}`;
    info.append(name, meta);

    const check = this.selectBox(item);
    check.classList.add('tile-check');
    const more = iconButton(
      'i-more',
      `More actions for ${item.name}`,
      (btn) => this.openMenu(btn, item),
      'tile-more'
    );
    tile.append(thumb, check, more, info);
    this.bindActivation(tile, item);
    return tile;
  }

  /** Start loading video thumbnails only when their tiles are on screen. */
  observeTiles() {
    this.tileObserver?.disconnect();
    const videos = this.grid.querySelectorAll('video[data-src]');
    if (!videos.length) return;
    this.tileObserver = new IntersectionObserver(
      (entries, observer) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const video = entry.target;
          video.preload = 'metadata';
          video.src = video.dataset.src;
          delete video.dataset.src;
          observer.unobserve(video);
        }
      },
      { rootMargin: '200px' }
    );
    videos.forEach((video) => this.tileObserver.observe(video));
  }

  folderSummary(dir) {
    const files = this.countFilesInDirectory(dir);
    return `${files} file${files === 1 ? '' : 's'}`;
  }

  openFolder(item) {
    this.filter = '';
    this.kindFilter = '';
    if (this.searchInput) this.searchInput.value = '';
    this.cwd = item.path.split('/').filter(Boolean);
    this.render();
  }

  openMenu(anchor, item) {
    const entries = [];
    if (item.type === 'file') {
      entries.push(
        { icon: 'i-eye', label: 'Preview', run: () => this.openPreview(item) },
        { icon: 'i-download', label: 'Download', run: () => this.downloadFile(item.path) }
      );
    } else {
      entries.push(
        { icon: 'i-folder', label: 'Open', run: () => this.openFolder(item) },
        {
          icon: 'i-download',
          label: 'Download as .zip',
          run: () => {
            const link = document.createElement('a');
            link.href = apiUrl(`/api/files/zip?path=${encodeURIComponent(item.path)}`);
            link.download = '';
            link.click();
          },
        }
      );
    }
    entries.push({
      icon: 'i-check-square',
      label: this.selected.has(item.path) ? 'Deselect' : 'Select',
      run: () => this.toggleSelect(item),
    });
    entries.push(
      { icon: 'i-link', label: 'Share…', run: () => this.openShare(item.path) },
      {
        icon: 'i-pencil',
        label: 'Rename…',
        run: () => this.renameItem(item.path, item.type, item.name),
      },
      'sep',
      {
        icon: 'i-trash',
        label: 'Delete',
        danger: true,
        run: () => this.deleteItem(item.path, item.type),
      }
    );
    openMenu(anchor, entries);
  }

  countFilesInDirectory(dir) {
    if (!dir.children) return 0;
    return dir.children.reduce(
      (count, child) => count + (child.type === 'file' ? 1 : this.countFilesInDirectory(child)),
      0
    );
  }

  downloadFile(filePath) {
    const link = document.createElement('a');
    link.href = apiUrl(`/api/files/download/${encodePath(filePath)}`);
    link.download = filePath.split('/').pop();
    link.click();
  }

  openShare(itemPath) {
    this.currentSharePath = itemPath;
    this.currentShareToken = null;
    document.getElementById('shareItemName').textContent = itemPath;
    document.getElementById('shareForm').hidden = false;
    document.getElementById('shareResult').hidden = true;
    document.getElementById('createShareBtn').hidden = false;
    document.getElementById('copyShareBtn').hidden = true;
    document.getElementById('downloadQrBtn').hidden = true;
    document.getElementById('closeShareBtn').textContent = 'Cancel';
    document.getElementById('shareAuth').checked = false;
    document.getElementById('shareAuth').disabled = !window.APP_CONFIG?.pinEnabled;
    document.getElementById('shareExpiry').value = '0';
    openDialog(this.shareModal);
  }

  closeShare() {
    closeDialog(this.shareModal);
  }

  async createShare() {
    const createBtn = document.getElementById('createShareBtn');
    createBtn.disabled = true;
    createBtn.textContent = 'Creating…';
    try {
      const response = await fetch(apiUrl('/api/files/share'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: this.currentSharePath,
          authRequired: document.getElementById('shareAuth').checked,
          expiresIn: Number(document.getElementById('shareExpiry').value),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not create share');
      this.currentShareToken = data.token;
      document.getElementById('shareLink').value = data.url;
      document.getElementById('shareQrImage').src = `${data.qrUrl}?t=${Date.now()}`;
      document.getElementById('shareForm').hidden = true;
      document.getElementById('shareResult').hidden = false;
      document.getElementById('createShareBtn').hidden = true;
      document.getElementById('copyShareBtn').hidden = false;
      document.getElementById('downloadQrBtn').hidden = false;
      document.getElementById('closeShareBtn').textContent = 'Done';
      document.getElementById('copyShareBtn').focus();
      window.dispatchEvent(new CustomEvent('dumbdrop:shares-changed'));
    } catch (error) {
      toast(error.message, false);
    } finally {
      createBtn.disabled = false;
      createBtn.textContent = 'Create link';
    }
  }

  async copyShare() {
    const value = document.getElementById('shareLink').value;
    try {
      await navigator.clipboard.writeText(value);
      toast('Link copied');
    } catch {
      document.getElementById('shareLink').select();
      toast('Press Ctrl+C to copy', false);
    }
  }

  downloadShareQr() {
    if (!this.currentShareToken) return;
    const link = document.createElement('a');
    link.href = apiUrl(`/api/shares/${encodeURIComponent(this.currentShareToken)}/qr.png`);
    link.download = `dumbdrop-share-${this.currentShareToken.slice(0, 8)}.png`;
    link.click();
  }

  async deleteItem(itemPath, itemType) {
    const itemName = itemPath.split('/').pop();
    const ok = await askConfirm({
      title: itemType === 'directory' ? 'Delete folder?' : 'Delete file?',
      message:
        itemType === 'directory'
          ? `“${itemName}” and everything inside it will be permanently deleted.`
          : `“${itemName}” will be permanently deleted.`,
      ok: 'Delete',
    });
    if (!ok) return false;
    try {
      const response = await fetch(apiUrl(`/api/files/${encodePath(itemPath)}`), {
        method: 'DELETE',
      });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || 'Delete failed');
      }
      toast(`${itemType === 'directory' ? 'Folder' : 'File'} deleted`);
      this.selected.delete(itemPath);
      window.dispatchEvent(new CustomEvent('dumbdrop:files-changed'));
      this.loadFiles();
      return true;
    } catch (error) {
      toast(error.message, false);
      return false;
    }
  }

  renameItem(itemPath, itemType, currentName) {
    this.currentRenameData = { itemPath, itemType, currentName };
    document.getElementById('renameTitle').textContent =
      itemType === 'directory' ? 'Rename folder' : 'Rename file';
    this.renameInput.value = currentName;
    openDialog(this.renameModal);
    this.renameInput.focus();
    // Select the name without its extension, like desktop file managers do.
    const dot = currentName.lastIndexOf('.');
    const end = itemType === 'file' && dot > 0 ? dot : currentName.length;
    this.renameInput.setSelectionRange(0, end);
  }

  cancelRename() {
    closeDialog(this.renameModal);
  }

  async confirmRename() {
    if (!this.currentRenameData) return;
    const newName = this.renameInput.value.trim();
    if (!newName) return;
    if (newName === this.currentRenameData.currentName) {
      this.cancelRename();
      return;
    }
    try {
      const response = await fetch(
        apiUrl(`/api/files/rename/${encodePath(this.currentRenameData.itemPath)}`),
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ newName }),
        }
      );
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || 'Rename failed');
      }
      const result = await response.json();
      toast(result.message || 'Renamed');
      this.cancelRename();
      this.loadFiles();
    } catch (error) {
      toast(error.message, false);
    }
  }
}

export class ShareLinksManager {
  constructor() {
    this.content = document.getElementById('shareLinksContent');
    this.totalSharesSpan = document.getElementById('totalShares');
    this.refreshBtn = document.getElementById('refreshSharesBtn');
    this.editModal = document.getElementById('editShareModal');
    this.editing = null;
    if (!window.APP_CONFIG?.showFileList) return;

    this.refreshBtn.addEventListener('click', () => this.loadShares());
    window.addEventListener('dumbdrop:shares-changed', () => this.loadShares());
    document
      .getElementById('cancelEditShareBtn')
      ?.addEventListener('click', () => this.closeEdit());
    document.getElementById('saveEditShareBtn')?.addEventListener('click', () => this.saveEdit());
    this.editModal?.addEventListener('close', () => {
      this.editing = null;
    });
    this.loadShares();
  }

  async loadShares() {
    try {
      if (!this.loaded) this.content.replaceChildren(emptyRow('Loading…'));
      const response = await fetch(apiUrl('/api/files/shares/manage'));
      if (!response.ok) throw new Error('Could not load share links');
      const data = await response.json();
      this.loaded = true;
      this.renderShares(data.shares || []);
    } catch (error) {
      this.content.replaceChildren(emptyRow(error.message, '', true));
    }
  }

  renderShares(shares) {
    const active = shares.filter((share) => !share.expired).length;
    this.totalSharesSpan.textContent = String(active);
    this.totalSharesSpan.toggleAttribute('data-zero', active === 0);
    if (!shares.length) {
      this.content.replaceChildren(
        emptyRow('No share links', 'Use the link icon on any file or folder to create one.')
      );
      return;
    }
    const frag = document.createDocumentFragment();
    shares.forEach((share) => frag.appendChild(this.createShareRow(share)));
    this.content.replaceChildren(frag);
  }

  createShareRow(share) {
    const tr = document.createElement('tr');
    const nameTd = document.createElement('td');
    const cell = document.createElement('div');
    cell.className = 'file-cell';
    const glyph = document.createElement('span');
    glyph.className = `file-glyph${share.type === 'directory' ? ' is-dir' : ''}`;
    glyph.innerHTML = fileGlyph({ type: share.type, name: share.name, extension: '' });
    const text = document.createElement('div');
    text.className = 'file-text';
    const title = document.createElement('div');
    title.className = 'file-name';
    title.textContent = share.name;
    title.title = share.name;
    const url = document.createElement('div');
    url.className = 'file-path';
    url.textContent = share.url;
    text.append(title, url);
    cell.append(glyph, text);
    nameTd.appendChild(cell);

    const statusTd = document.createElement('td');
    statusTd.className = 'col-status';
    const badge = document.createElement('span');
    if (share.expired) {
      badge.className = 'badge badge-muted';
      badge.textContent = 'Expired';
    } else if (share.authRequired) {
      badge.className = 'badge badge-pin';
      badge.textContent = 'PIN';
    } else {
      badge.className = 'badge';
      badge.textContent = 'Public';
    }
    statusTd.appendChild(badge);

    const expTd = document.createElement('td');
    expTd.className = 'col-date';
    expTd.textContent = share.expiresAt ? formatDate(share.expiresAt) : 'Never';

    const actionTd = document.createElement('td');
    actionTd.className = 'col-actions';
    const actions = document.createElement('div');
    actions.className = 'row-actions';
    if (!share.expired) {
      actions.appendChild(
        iconButton('i-link', `Copy link for ${share.name}`, () => this.copyLink(share), 'row-quick')
      );
    }
    actions.appendChild(
      iconButton('i-more', `More actions for ${share.name}`, (btn) => this.openMenu(btn, share))
    );
    actionTd.appendChild(actions);
    tr.append(nameTd, statusTd, expTd, actionTd);
    return tr;
  }

  async copyLink(share) {
    try {
      await navigator.clipboard.writeText(share.url);
      toast('Link copied');
    } catch {
      toast('Could not access the clipboard', false);
    }
  }

  openMenu(anchor, share) {
    openMenu(anchor, [
      { icon: 'i-link', label: 'Copy link', run: () => this.copyLink(share) },
      {
        icon: 'i-download',
        label: 'Download QR code',
        run: () => {
          const link = document.createElement('a');
          link.href = share.qrUrl;
          link.download = `dumbdrop-share-${share.token.slice(0, 8)}.png`;
          link.click();
        },
      },
      { icon: 'i-pencil', label: 'Edit…', run: () => this.editShare(share) },
      'sep',
      { icon: 'i-trash', label: 'Delete link', danger: true, run: () => this.deleteShare(share) },
    ]);
  }

  editShare(share) {
    this.editing = share;
    document.getElementById('editShareName').textContent = share.name;
    document.getElementById('editShareAuth').checked = Boolean(share.authRequired);
    document.getElementById('editShareAuth').disabled = !window.APP_CONFIG?.pinEnabled;
    const expiry = document.getElementById('editShareExpiry');
    expiry.querySelector('option[value="keep"]')?.remove();
    if (share.expiresAt && !share.expired) {
      const keep = document.createElement('option');
      keep.value = 'keep';
      keep.textContent = `Keep (${formatDate(share.expiresAt)})`;
      expiry.prepend(keep);
      expiry.value = 'keep';
    } else {
      expiry.value = '0';
    }
    openDialog(this.editModal);
  }

  closeEdit() {
    closeDialog(this.editModal);
  }

  async saveEdit() {
    if (!this.editing) return;
    const expiryValue = document.getElementById('editShareExpiry').value;
    const response = await fetch(
      apiUrl(`/api/files/shares/${encodeURIComponent(this.editing.token)}`),
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          authRequired: document.getElementById('editShareAuth').checked,
          // Omitting expiresIn keeps the current expiry on the server.
          ...(expiryValue === 'keep' ? {} : { expiresIn: Number(expiryValue) }),
        }),
      }
    );
    if (!response.ok) {
      const error = await response.json();
      toast(error.error || 'Update failed', false);
      return;
    }
    toast('Link updated');
    this.closeEdit();
    this.loadShares();
  }

  async deleteShare(share) {
    const ok = await askConfirm({
      title: 'Delete share link?',
      message: `Anyone with the link to “${share.name}” will lose access. The file itself is kept.`,
      ok: 'Delete link',
    });
    if (!ok) return;
    const response = await fetch(apiUrl(`/api/files/shares/${encodeURIComponent(share.token)}`), {
      method: 'DELETE',
    });
    if (!response.ok) {
      const error = await response.json();
      toast(error.error || 'Delete failed', false);
      return;
    }
    toast('Link deleted');
    this.loadShares();
  }
}

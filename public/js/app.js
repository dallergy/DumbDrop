/**
 * DumbDrop client bootstrap: shell navigation, dropzone, paste, camera, queue,
 * command palette, keyboard shortcuts, text notes and upload effects.
 */

import { loadAppConfig, apiUrl, toast, initConfirmDialog, formatFileSize } from './utils.js';
import { initTheme, cycleTheme, getThemePreference } from './theme.js';
import { UploadQueue } from './upload.js';
import { FileListManager, ShareLinksManager } from './file-list.js';
import { initUploadFx, setBaseTitle, fxPrefs, enableNotifications, confetti } from './fx.js';
import { CommandPalette, openShortcutSheet, modKey, isMac } from './palette.js';
import { NoteComposer } from './notes.js';

window.APP_CONFIG = {
  autoUpload: false,
  maxRetries: 5,
  showFileList: false,
  pinEnabled: false,
  basePath: '/',
  ...loadAppConfig(),
};

initTheme();
initConfirmDialog();

const queue = new UploadQueue();
const fileListManager = new FileListManager();
new ShareLinksManager();

window.fileListManager = fileListManager;

const dropZone = document.getElementById('dropZone');
const fileInput = document.getElementById('fileInput');
const folderInput = document.getElementById('folderInput');
const cameraInput = document.getElementById('cameraInput');
const overlay = document.getElementById('dropOverlay');
const settingsToggle = document.getElementById('settingsToggle');
const settingsPopover = document.getElementById('settingsPopover');
const themeToggle = document.getElementById('themeToggle');
const siteTitle = document.title;
const VIEWS = ['upload', 'files', 'shares'];
const VIEW_TITLES = {
  upload: siteTitle,
  files: `Files · ${siteTitle}`,
  shares: `Share links · ${siteTitle}`,
};

export function setView(view) {
  const libraryEnabled = Boolean(window.APP_CONFIG.showFileList);
  const next = libraryEnabled && VIEWS.includes(view) ? view : 'upload';
  document.body.dataset.view = next;
  document.querySelectorAll('.tab[data-view]').forEach((tab) => {
    if (tab.dataset.view === next) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  });
  document.querySelectorAll('.view[data-pane]').forEach((pane) => {
    pane.hidden = pane.dataset.pane !== next;
  });
  setBaseTitle(VIEW_TITLES[next]);
  fileListManager.closeMenu?.();
}

if (window.APP_CONFIG.showFileList) {
  document.getElementById('viewTabs').hidden = false;
  setView('files');
} else {
  setView('upload');
}

document.querySelectorAll('.tab[data-view]').forEach((tab) => {
  tab.addEventListener('click', () => setView(tab.dataset.view));
});

const THEME_META = {
  light: { icon: 'i-sun', label: 'Light' },
  dark: { icon: 'i-moon', label: 'Dark' },
  system: { icon: 'i-monitor', label: 'System' },
};

function syncThemeButton(preference) {
  const meta = THEME_META[preference] || THEME_META.system;
  themeToggle?.querySelector('use')?.setAttribute('href', `#${meta.icon}`);
  themeToggle?.setAttribute('aria-label', `Theme: ${meta.label}. Click to change.`);
  themeToggle?.setAttribute('title', `Theme: ${meta.label}`);
}

syncThemeButton(getThemePreference());
themeToggle?.addEventListener('click', () => {
  const preference = cycleTheme();
  syncThemeButton(preference);
  toast(`Theme: ${THEME_META[preference].label}`);
});

function setSettingsOpen(open) {
  settingsPopover.hidden = !open;
  settingsToggle.setAttribute('aria-expanded', String(open));
}
settingsToggle?.addEventListener('click', () => setSettingsOpen(settingsPopover.hidden));
document.addEventListener('click', (e) => {
  if (
    !settingsPopover.hidden &&
    !settingsPopover.contains(e.target) &&
    !settingsToggle.contains(e.target)
  ) {
    setSettingsOpen(false);
  }
});

const openFiles = () => fileInput.click();
const openFolders = () => folderInput.click();
const openCamera = () => cameraInput.click();

document.getElementById('browseFilesBtn')?.addEventListener('click', openFiles);
document.getElementById('browseFoldersBtn')?.addEventListener('click', openFolders);
document.getElementById('cameraBtn')?.addEventListener('click', openCamera);
document.getElementById('browseFilesBtnLibrary')?.addEventListener('click', openFiles);
document.getElementById('browseFoldersBtnLibrary')?.addEventListener('click', openFolders);
document.getElementById('uploadButton')?.addEventListener('click', () => queue.start());
document.getElementById('clearQueueBtn')?.addEventListener('click', () => queue.clear());
document
  .getElementById('createShareBtn')
  ?.addEventListener('click', () => fileListManager.createShare());
document
  .getElementById('copyShareBtn')
  ?.addEventListener('click', () => fileListManager.copyShare());
document
  .getElementById('downloadQrBtn')
  ?.addEventListener('click', () => fileListManager.downloadShareQr());
document
  .getElementById('closeShareBtn')
  ?.addEventListener('click', () => fileListManager.closeShare());
document
  .getElementById('cancelRenameBtn')
  ?.addEventListener('click', () => fileListManager.cancelRename());
document.getElementById('renameForm')?.addEventListener('submit', (e) => {
  e.preventDefault();
  fileListManager.confirmRename();
});

const dropHint = document.getElementById('dropHint');
let storageText = '';

function renderDropHint() {
  if (!dropHint) return;
  const limit = Number(window.APP_CONFIG.maxFileSize);
  const parts = [];
  if (Number.isFinite(limit) && limit > 0) parts.push(`Up to ${formatFileSize(limit)} per file`);
  if (storageText) parts.push(storageText);
  if (window.APP_CONFIG.uploadOnly) parts.push('Upload only');
  if (window.APP_CONFIG.autoUpload) parts.push('Uploads start immediately');
  dropHint.textContent = parts.join(' · ');
}

/** Show "X free of Y" when the server has a storage quota. */
async function refreshStorage() {
  if (!(Number(window.APP_CONFIG.maxStorageBytes) > 0)) return;
  try {
    const response = await fetch(apiUrl('/api/upload/storage'), { credentials: 'include' });
    if (!response.ok) return;
    const { quota } = await response.json();
    if (quota) storageText = `${formatFileSize(quota.free)} free of ${formatFileSize(quota.limit)}`;
  } catch {
    // The hint is a convenience; uploads still report quota errors themselves.
  }
  renderDropHint();
}

renderDropHint();
refreshStorage();
window.addEventListener('dumbdrop:uploads-finished', refreshStorage);
window.addEventListener('dumbdrop:files-changed', refreshStorage);

const logoutBtn = document.getElementById('logoutBtn');
if (window.APP_CONFIG.signedIn && logoutBtn) {
  logoutBtn.hidden = false;
  logoutBtn.addEventListener('click', async () => {
    await fetch(apiUrl('/api/auth/logout'), { method: 'POST', credentials: 'include' });
    window.location.href = apiUrl('/login.html');
  });
}

const adminBtn = document.getElementById('adminBtn');
if (window.APP_CONFIG.adminSignIn && adminBtn) {
  adminBtn.hidden = false;
  adminBtn.href = apiUrl('/login.html');
}

function preventDefaults(e) {
  e.preventDefault();
  e.stopPropagation();
}

['dragenter', 'dragover', 'dragleave', 'drop'].forEach((eventName) => {
  document.body.addEventListener(eventName, preventDefaults);
});

let dragDepth = 0;
document.body.addEventListener('dragenter', () => {
  dragDepth += 1;
  overlay.hidden = false;
  dropZone.classList.add('highlight');
});
document.body.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) {
    overlay.hidden = true;
    dropZone.classList.remove('highlight');
  }
});
document.body.addEventListener('drop', (e) => {
  dragDepth = 0;
  overlay.hidden = true;
  dropZone.classList.remove('highlight');
  handleDrop(e);
});

fileInput.addEventListener('change', (e) => {
  queue.setFiles(e.target.files);
  e.target.value = '';
});
folderInput.addEventListener('change', (e) => {
  const files = [...e.target.files];
  if (files.some((f) => !f.webkitRelativePath)) {
    toast('This browser cannot preserve folder structure.', false);
    e.target.value = '';
    return;
  }
  queue.setFiles(files);
  e.target.value = '';
});
cameraInput.addEventListener('change', (e) => {
  queue.addFiles(e.target.files);
  e.target.value = '';
});

const notes = new NoteComposer((files) => queue.addFiles(files));
document.getElementById('noteBtn')?.addEventListener('click', () => notes.open());

/** True when keystrokes or pastes are meant for a text field, not the app. */
function isEditable(target) {
  return Boolean(target?.closest?.('input, textarea, select, [contenteditable="true"]'));
}

document.addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.files || [])];
  if (files.length) {
    e.preventDefault();
    queue.addFiles(files);
    return;
  }
  // Plain text pasted onto the page (not into a field) becomes a note.
  if (isEditable(e.target) || document.querySelector('dialog[open]')) return;
  const text = e.clipboardData?.getData('text/plain');
  if (text?.trim()) {
    e.preventDefault();
    notes.open(text);
  }
});

window.addEventListener('dumbdrop:uploads-finished', () => {
  if (window.APP_CONFIG?.showFileList) fileListManager.loadFiles();
});
window.addEventListener('dumbdrop:upload-started', () => {
  if (window.APP_CONFIG?.showFileList) setView('files');
});
// Staged files live in the Upload view; show them wherever they were added from.
window.addEventListener('dumbdrop:files-staged', () => setView('upload'));

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') setSettingsOpen(false);
});

// ---------- Upload effects ----------

const transferPanel = document.getElementById('transferPanel');
initUploadFx({ anchor: () => (transferPanel.hidden ? null : transferPanel) });

const celebrateToggle = document.getElementById('settingCelebrate');
const soundToggle = document.getElementById('settingSound');
const notifyToggle = document.getElementById('settingNotify');
if (celebrateToggle) {
  celebrateToggle.checked = fxPrefs.celebrate;
  celebrateToggle.addEventListener('change', () => {
    fxPrefs.celebrate = celebrateToggle.checked;
    if (celebrateToggle.checked) {
      const rect = celebrateToggle.getBoundingClientRect();
      confetti({ x: rect.left + rect.width / 2, y: rect.top, count: 60 });
    }
  });
}
if (soundToggle) {
  soundToggle.checked = fxPrefs.sound;
  soundToggle.addEventListener('change', () => {
    fxPrefs.sound = soundToggle.checked;
  });
}
if (notifyToggle) {
  if (!('Notification' in window)) {
    document.getElementById('settingNotifyRow').hidden = true;
  } else {
    notifyToggle.checked = fxPrefs.notify && Notification.permission === 'granted';
    notifyToggle.addEventListener('change', async () => {
      if (!notifyToggle.checked) {
        fxPrefs.notify = false;
        return;
      }
      const on = await enableNotifications();
      notifyToggle.checked = on;
      if (!on) toast('Notifications are blocked for this site in your browser', false);
    });
  }
}

// ---------- Command palette and shortcuts ----------

const libraryEnabled = () => Boolean(window.APP_CONFIG.showFileList);

function changeTheme() {
  const preference = cycleTheme();
  syncThemeButton(preference);
  toast(`Theme: ${THEME_META[preference].label}`);
}

function showShortcuts() {
  const groups = [
    {
      title: 'Anywhere',
      keys: [
        [`${modKey} K`, 'Search files and actions'],
        ['U', 'Choose files to upload'],
        ['N', 'Upload text'],
        ['T', 'Change theme'],
        ['?', 'This list'],
      ],
    },
  ];
  if (libraryEnabled()) {
    groups[0].keys.splice(3, 0, ['1 2 3', 'Upload, Files, Share links']);
    groups.push(
      {
        title: 'Files',
        keys: [
          ['/', 'Filter by name'],
          ['V', 'Gallery or list view'],
          [`${modKey} A`, 'Select everything shown'],
          ['Shift Click', 'Select a range'],
          ['Space', 'Select the focused item'],
          ['Del', 'Delete selection'],
          ['Esc', 'Clear selection'],
        ],
      },
      {
        title: 'Viewer',
        keys: [
          ['← →', 'Previous or next file'],
          ['D', 'Download'],
          ['Del', 'Delete'],
          ['Esc', 'Close'],
        ],
      }
    );
  }
  openShortcutSheet(groups);
}

function paletteCommands() {
  const lib = libraryEnabled();
  const commands = [
    { id: 'upload', title: 'Upload files', icon: 'i-upload', keys: 'U', run: openFiles },
    { id: 'folder', title: 'Upload a folder', icon: 'i-folder-up', run: openFolders },
    {
      id: 'note',
      title: 'Upload text',
      hint: 'Write or paste a note, link or snippet',
      icon: 'i-note',
      keys: 'N',
      keywords: 'note paste snippet clipboard new',
      run: () => notes.open(),
    },
  ];
  if (lib) {
    commands.push(
      {
        id: 'view-files',
        title: 'Go to Files',
        icon: 'i-folder',
        keys: '2',
        run: () => setView('files'),
      },
      {
        id: 'view-shares',
        title: 'Go to Share links',
        icon: 'i-link',
        keys: '3',
        run: () => setView('shares'),
      },
      {
        id: 'view-upload',
        title: 'Go to Upload',
        icon: 'i-upload',
        keys: '1',
        run: () => setView('upload'),
      },
      {
        id: 'layout',
        title: fileListManager.layout === 'grid' ? 'Switch to list view' : 'Switch to gallery view',
        icon: fileListManager.layout === 'grid' ? 'i-list' : 'i-grid',
        keys: 'V',
        keywords: 'grid gallery thumbnails list layout',
        run: () => {
          setView('files');
          fileListManager.toggleLayout();
        },
      },
      {
        id: 'refresh',
        title: 'Refresh files',
        icon: 'i-refresh',
        keywords: 'reload',
        run: () => fileListManager.loadFiles(),
      }
    );
  }
  commands.push(
    {
      id: 'theme',
      title: 'Change theme',
      hint: `Now: ${THEME_META[getThemePreference()].label}`,
      icon: 'i-moon',
      keys: 'T',
      keywords: 'dark light mode appearance',
      run: changeTheme,
    },
    {
      id: 'settings',
      title: 'Transfer settings',
      icon: 'i-sliders',
      keywords: 'streams chunk speed confetti sound notifications',
      run: () => setSettingsOpen(true),
    },
    {
      id: 'party',
      title: 'Celebrate',
      hint: 'You earned it',
      icon: 'i-sparkles',
      keywords: 'confetti party goat',
      run: () => confetti({ x: window.innerWidth / 2, y: window.innerHeight / 3, count: 220 }),
    },
    {
      id: 'shortcuts',
      title: 'Keyboard shortcuts',
      icon: 'i-keyboard',
      keys: '?',
      keywords: 'help keys hotkeys',
      run: showShortcuts,
    }
  );
  if (window.APP_CONFIG.signedIn) {
    commands.push({
      id: 'logout',
      title: 'Log out',
      icon: 'i-logout',
      keywords: 'sign out',
      run: () => logoutBtn?.click(),
    });
  }
  if (window.APP_CONFIG.adminSignIn) {
    commands.push({
      id: 'admin',
      title: 'Admin sign in',
      icon: 'i-logout',
      keywords: 'login manage pin',
      run: () => {
        window.location.href = apiUrl('/login.html');
      },
    });
  }
  return commands;
}

const palette = new CommandPalette({
  commands: paletteCommands,
  files: () => (libraryEnabled() ? fileListManager.allFiles() : []),
  onFile: (item) => {
    setView('files');
    fileListManager.reveal(item);
  },
});

const paletteBtn = document.getElementById('paletteBtn');
const paletteKey = document.getElementById('paletteKey');
if (paletteKey) paletteKey.textContent = isMac ? '⌘K' : 'Ctrl K';
paletteBtn?.addEventListener('click', () => palette.open());

document.addEventListener('keydown', (e) => {
  const mod = e.metaKey || e.ctrlKey;
  if (mod && !e.altKey && e.key.toLowerCase() === 'k') {
    // Works from anywhere, including text fields, like most apps.
    if (document.querySelector('dialog[open]:not(.palette)')) return;
    e.preventDefault();
    palette.toggle();
    return;
  }
  if (mod || e.altKey || e.defaultPrevented) return;
  if (isEditable(e.target) || document.querySelector('dialog[open]')) return;
  const lib = libraryEnabled();
  const key = e.key;
  if (key === '?') showShortcuts();
  else if (key === 'u' || key === 'U') openFiles();
  else if (key === 'n' || key === 'N') notes.open();
  else if (key === 't' || key === 'T') changeTheme();
  else if (lib && (key === 'v' || key === 'V')) {
    setView('files');
    fileListManager.toggleLayout();
  } else if (lib && ['1', '2', '3'].includes(key)) setView(VIEWS[Number(key) - 1]);
  else return;
  e.preventDefault();
});

async function handleDrop(e) {
  const types = [...(e.dataTransfer.types || [])];
  if (!types.includes('Files')) {
    // A dragged text selection or link: offer it as a note.
    const text = e.dataTransfer.getData('text/plain');
    if (text?.trim()) notes.open(text);
    return;
  }
  const items = e.dataTransfer.items;
  if (items?.[0]?.webkitGetAsEntry) {
    try {
      const files = await getAllFileEntries(items);
      if (files.length) queue.setFiles(files);
    } catch (error) {
      toast(error.message, false);
    }
    return;
  }
  queue.setFiles(e.dataTransfer.files);
}

async function getAllFileEntries(dataTransferItems) {
  const fileEntries = [];
  let rootFolderName = null;

  async function traverseEntry(entry, path = '') {
    if (entry.isFile) {
      const file = await new Promise((resolve, reject) => {
        entry.file((raw) => {
          if (!rootFolderName && path) rootFolderName = path.split('/')[0];
          const fullPath = path ? `${path}/${entry.name}` : entry.name;
          const fileWithPath = new File([raw], entry.name, {
            type: raw.type,
            lastModified: raw.lastModified,
          });
          const relativePath =
            rootFolderName && !fullPath.startsWith(rootFolderName)
              ? `${rootFolderName}/${fullPath}`
              : fullPath;
          Object.defineProperty(fileWithPath, 'webkitRelativePath', {
            value: relativePath,
            writable: false,
          });
          resolve(fileWithPath);
        }, reject);
      });
      fileEntries.push(file);
    } else if (entry.isDirectory) {
      if (!path && !rootFolderName) rootFolderName = entry.name;
      const dirReader = entry.createReader();
      const entries = [];
      const readNextBatch = () =>
        new Promise((resolve, reject) => {
          dirReader.readEntries((batch) => {
            if (batch.length) {
              entries.push(...batch);
              readNextBatch().then(resolve, reject);
            } else resolve();
          }, reject);
        });
      await readNextBatch();
      const dirPath = path ? `${path}/${entry.name}` : entry.name;
      for (const child of entries) {
        await traverseEntry(child, dirPath);
      }
    }
  }

  for (const item of dataTransferItems) {
    const entry = item.webkitGetAsEntry();
    if (entry) await traverseEntry(entry);
  }
  fileEntries.sort((a, b) => a.webkitRelativePath.localeCompare(b.webkitRelativePath));
  return fileEntries;
}

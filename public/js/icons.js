/**
 * Inline SVG glyphs for file types. Kept as strings so table rows stay light.
 */

const SVG = (paths) =>
  `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

const ICONS = {
  folder: SVG(
    '<path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>'
  ),
  file: SVG(
    '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/>'
  ),
  image: SVG(
    '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/>'
  ),
  video: SVG('<rect x="2" y="6" width="14" height="12" rx="2"/><path d="m16 10 6-3v10l-6-3Z"/>'),
  audio: SVG(
    '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>'
  ),
  archive: SVG(
    '<path d="M10 12h4"/><path d="M10 6h4"/><path d="M6 2h12v20H6Z"/><path d="M12 2v20"/>'
  ),
  code: SVG('<path d="m16 18 6-6-6-6"/><path d="m8 6-6 6 6 6"/>'),
  text: SVG(
    '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/><path d="M8 13h8M8 17h6"/>'
  ),
};

const IMAGE = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.svg',
  '.avif',
  '.bmp',
  '.heic',
  '.ico',
]);
const VIDEO = new Set(['.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v', '.ogv']);
const AUDIO = new Set(['.mp3', '.wav', '.flac', '.aac', '.ogg', '.oga', '.opus', '.m4a']);
const ARCHIVE = new Set(['.zip', '.tar', '.gz', '.tgz', '.7z', '.rar']);
const CODE = new Set([
  '.js',
  '.ts',
  '.json',
  '.py',
  '.go',
  '.rs',
  '.java',
  '.c',
  '.css',
  '.html',
  '.htm',
  '.sh',
  '.mjs',
  '.cjs',
  '.tsx',
  '.jsx',
  '.rb',
  '.php',
  '.kt',
  '.swift',
  '.cpp',
  '.h',
  '.hpp',
  '.cs',
  '.sql',
  '.yml',
  '.yaml',
  '.toml',
  '.xml',
  '.scss',
  '.lua',
  '.vue',
  '.svelte',
]);
const TEXT = new Set(['.txt', '.md', '.pdf', '.csv', '.doc', '.docx', '.rtf']);

// What the viewer can show. Must stay in step with the server's preview
// allowlist in src/routes/files.js; anything else falls back to a download card.
const PREVIEW_IMAGE = new Set([...IMAGE]);
const PREVIEW_VIDEO = new Set(['.mp4', '.m4v', '.webm', '.mov', '.ogv']);
const PREVIEW_AUDIO = new Set(['.mp3', '.wav', '.ogg', '.oga', '.opus', '.m4a', '.aac', '.flac']);
const PREVIEW_TEXT = new Set(
  (
    '.txt .md .markdown .csv .tsv .log .json .jsonl .ndjson .xml .yml .yaml .toml .ini .conf ' +
    '.cfg .properties .js .mjs .cjs .ts .tsx .jsx .py .rb .go .rs .java .kt .kts .swift .c .h ' +
    '.cpp .hpp .cc .cs .php .pl .lua .r .sql .sh .bash .zsh .fish .ps1 .bat .css .scss .less ' +
    '.html .htm .vue .svelte .graphql .proto .dockerfile .tf .nix .diff .patch .srt .vtt .tex'
  ).split(' ')
);

/** Lower-case extension with the dot, or '' when there is none. */
export function extensionOf(item) {
  if (item.extension) return item.extension.toLowerCase();
  const dot = item.name.lastIndexOf('.');
  return dot > 0 ? item.name.slice(dot).toLowerCase() : '';
}

/**
 * Broad category used for the storage breakdown and gallery tiles.
 * @returns {'folder'|'image'|'video'|'audio'|'document'|'code'|'archive'|'other'}
 */
export function fileKind(item) {
  if (item.type === 'directory') return 'folder';
  const ext = extensionOf(item);
  if (IMAGE.has(ext)) return 'image';
  if (VIDEO.has(ext)) return 'video';
  if (AUDIO.has(ext)) return 'audio';
  if (ARCHIVE.has(ext)) return 'archive';
  if (CODE.has(ext)) return 'code';
  if (TEXT.has(ext) || PREVIEW_TEXT.has(ext)) return 'document';
  return 'other';
}

/**
 * How the viewer should render a file, or null when it has no preview.
 * @returns {'image'|'video'|'audio'|'pdf'|'text'|null}
 */
export function previewMode(item) {
  if (item.type === 'directory') return null;
  const ext = extensionOf(item);
  if (PREVIEW_IMAGE.has(ext)) return 'image';
  if (PREVIEW_VIDEO.has(ext)) return 'video';
  if (PREVIEW_AUDIO.has(ext)) return 'audio';
  if (ext === '.pdf') return 'pdf';
  if (PREVIEW_TEXT.has(ext)) return 'text';
  return null;
}

export function fileGlyph(item) {
  if (item.type === 'directory') return ICONS.folder;
  const ext = (item.extension || item.name.slice(item.name.lastIndexOf('.'))).toLowerCase();
  if (IMAGE.has(ext)) return ICONS.image;
  if (VIDEO.has(ext)) return ICONS.video;
  if (AUDIO.has(ext)) return ICONS.audio;
  if (ARCHIVE.has(ext)) return ICONS.archive;
  if (CODE.has(ext)) return ICONS.code;
  if (TEXT.has(ext)) return ICONS.text;
  return ICONS.file;
}

export { ICONS };

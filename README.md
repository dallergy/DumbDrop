# DumbDrop+

A stupid simple file upload application that provides a clean, modern interface for dragging and dropping files. Built with Node.js and vanilla JavaScript.

DumbDrop+ is a fork of [DumbDrop](https://github.com/dumbwareio/dumbdrop) by DumbWare.io that adds features (share links with QR codes, folder browsing, parallel uploads) and a refreshed, minimal UI.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/files-dark.png">
  <img alt="DumbDrop+ file library" src="docs/images/files-light.png">
</picture>

No auth (unless you want it now!), no storage, no nothing. Just a simple file uploader to drop dumb files into a dumb folder.

### Screenshots

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/upload-dark.png">
  <img alt="Uploading with the live transfer tray" src="docs/images/upload-light.png">
</picture>

<p align="center">
  <img alt="File library on mobile" src="docs/images/mobile-dark.png" width="280">
  &nbsp;&nbsp;
  <img alt="Public share page" src="docs/images/share-mobile-dark.png" width="280">
</p>

## Table of Contents

- [Quick Start](#quick-start)
- [Publish your Docker image](#publish-your-docker-image)
- [Local Development (Recommended Quick Start)](LOCAL_DEVELOPMENT.md)
- [Features](#features)
- [Configuration](#configuration)
- [Security](#security)
- [Technical Details](#technical-details)
- [Demo Mode](demo.md)
- [Contributing](#contributing)
- [Ideas & Feedback](#ideas--feedback)
- [License](#license)

## Quick Start

### Option 1: Docker (For Dummies)

```bash
# Pull and run with one command (pick your own 4-10 digit PIN)
docker run -p 127.0.0.1:3000:3000 -e DUMBDROP_PIN=246810 -v ./uploads:/app/uploads dumbwareio/dumbdrop:latest
```

The image runs in production mode, which refuses to start without a PIN.

1. Go to http://localhost:3000 and enter your PIN
2. Upload a File - It'll show up in ./uploads
3. Celebrate on how dumb easy this was

### Option 2: Docker Compose (For Dummies who like customizing)

Create a `docker-compose.yml` file:

```yaml
services:
  dumbdrop:
    image: YOUR_DOCKERHUB_USER/dumbdrop:1.5.0
    ports:
      # Loopback only. A reverse proxy on the host should be the public entry.
      - 127.0.0.1:3000:3000
    volumes:
      # Where your uploaded files will land
      - ./uploads:/app/uploads
    environment:
      # Explicitly set upload directory inside the container
      UPLOAD_DIR: /app/uploads
      NODE_ENV: production
      # The title shown in the web interface
      DUMBDROP_TITLE: DumbDrop
      # Maximum file size in MB
      MAX_FILE_SIZE: 1024
      # Required in production (4-10 digits). Do not ship an empty PIN.
      DUMBDROP_PIN: ${DUMBDROP_PIN:?Set DUMBDROP_PIN to a 4-10 digit PIN}
      # Upload without clicking button
      AUTO_UPLOAD: false
      # File library is off unless you want list/download/rename/delete/shares
      SHOW_FILE_LIST: false
      # The base URL for the application
      # You must update this to the url you use to access your site
      BASE_URL: http://localhost:3000
```

Then run:

```bash
docker compose up -d
```

1. Go to http://localhost:3000
2. Upload a File - It'll show up in ./uploads
3. Rejoice in the glory of your dumb uploads

> **Note:** The `UPLOAD_DIR` environment variable is now explicitly set to `/app/uploads` in the container. The Dockerfile only creates the `uploads` directory, not `local_uploads`. The host directory `./uploads` is mounted to `/app/uploads` for persistent storage.

### Option 2b: Portainer stack (copy/paste)

Use the ready-made stack in [`portainer-stack.yml`](portainer-stack.yml):

1. Publish your image first (see **Publish your Docker image** below)
2. Replace `YOUR_DOCKERHUB_USER` in the stack file with your Docker Hub username
3. In Portainer: **Stacks → Add stack → Web editor**
4. Paste the contents of `portainer-stack.yml`
5. Set `BASE_URL` to the URL you use to open DumbDrop
6. Deploy

### Publish your Docker image

Portainer and most compose setups need a published image (`image: you/dumbdrop:latest`), not a local `build:` block.

#### One-time: Docker Hub account

1. Create a free account at [hub.docker.com](https://hub.docker.com)
2. Create a repository named `dumbdrop` (public is fine)

#### Option A — Build and push from your PC (fastest)

On any machine with Docker installed, in your project folder:

```bash
# Log in to Docker Hub
docker login

# Build the production image (use your Docker Hub username)
docker build --target production -t YOUR_DOCKERHUB_USER/dumbdrop:latest .

# Push it
docker push YOUR_DOCKERHUB_USER/dumbdrop:latest
```

Example if your username is `dallergy`:

```bash
docker build --target production -t dallergy/dumbdrop:latest .
docker push dallergy/dumbdrop:latest
```

Then in Portainer / compose:

```yaml
image: dallergy/dumbdrop:latest
```

After you change code, rebuild and push again — Portainer will pull the new image on stack update (enable **Pull latest image** / recreate container).

#### Option B — Auto-publish with GitHub Actions

The repo already has `.github/workflows/docker-publish.yml`. To publish **your** image on every push to `main`:

1. GitHub repo → **Settings → Secrets and variables → Actions**
2. Add secrets:
   - `DOCKER_USERNAME` = your Docker Hub username
   - `DOCKER_PASSWORD` = a [Docker Hub access token](https://hub.docker.com/settings/security)
3. Merge your branch to `main`. GitHub builds a multi-arch (amd64/arm64) image, scans it with
   Trivy, and pushes `DOCKER_USERNAME/dumbdrop:latest` only if no fixable HIGH/CRITICAL
   vulnerabilities are found. Pushing a `v1.2.3` tag also publishes `1.2.3`, `1.2` and `1`.

Pull requests run the same build and scan (plus lint, tests and `npm audit`) in `.github/workflows/ci.yml`.

#### Option C — GitHub Container Registry (no Docker Hub)

```bash
docker build --target production -t ghcr.io/YOUR_GITHUB_USER/dumbdrop:latest .
echo $GITHUB_TOKEN | docker login ghcr.io -u YOUR_GITHUB_USER --password-stdin
docker push ghcr.io/YOUR_GITHUB_USER/dumbdrop:latest
```

Compose image line:

```yaml
image: ghcr.io/YOUR_GITHUB_USER/dumbdrop:latest
```

### Option 3: Running Locally (For Developers)

For local development setup, troubleshooting, and advanced usage, see the dedicated guide:

👉 [Local Development Guide](LOCAL_DEVELOPMENT.md)

## Features

- **File and folder sharing** – create unguessable links directly from the file list, with optional PIN protection and automatic expiry.
- **Private QR sharing** – every share link gets a scannable QR code PNG generated on the server (no external QR services).
- **Folder downloads** – shared folders download as a single `.zip` (built once and cached); files retain their original names.

- 🚀 Drag and drop file uploads, clipboard paste, and mobile camera capture
- ⚡ Parallel chunked uploads that saturate the line (up to 6 streams per file, adaptive 2–32MB chunks, streamed to disk)
- 📊 Live transfer dashboard: MB/s and Mbps, ETA, throughput sparkline, per-file progress, pause/cancel/retry
- 📁 Multiple file and folder selection
- 🎨 Minimal, keyboard-friendly UI (`/` to search, native dialogs) with light/dark/system theme and no first-paint flash
- 📦 Hardened Docker image: non-root user, healthcheck, tini, no npm/pip at runtime, scanned for CVEs on every build
- 🔒 Optional PIN protection
- 📱 Mobile-friendly interface
- 🔔 Configurable notifications via Apprise
- 🛡️ Built-in security features (CSP, rate limits, path checks)
- 💾 Configurable file size limits
- 🎯 File extension filtering
- 📋 Optional file listing with search, share, download, rename, and delete
- 👀 Built-in viewer: photos (click to zoom), video, audio with a live visualizer, PDFs, code and text with line numbers, CSV as a table, JSON pretty-printed. Arrow keys, swipe and a filmstrip move between files
- 🖼️ Gallery view with photo and video thumbnails (videos play on hover), next to the classic list
- ✅ Multi-select (checkboxes, Shift-click ranges, `Ctrl/⌘ A`) with one-click **Download .zip** and bulk delete
- 📊 Storage breakdown by type (images, video, audio, documents, code, archives); click a type to see all of it
- ⌘ Command palette (`Ctrl/⌘ K`): fuzzy-find any file in the library, or jump to any action. Press `?` for every shortcut
- 📝 Text drops: paste or drag text onto the page (or press `N`) to upload it as a `.txt`, link or JSON file
- 🎉 Upload progress in the tab title and favicon, confetti when a batch lands, optional chime and background notification

## Configuration

### Environment Variables

| Variable                                                 | Description                                                                                                                           | Default                                                       | Required |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | -------- |
| PORT                                                     | Server port                                                                                                                           | 3000                                                          | No       |
| BASE_URL                                                 | Base URL for the application                                                                                                          | http://localhost:PORT                                         | No       |
| MAX_FILE_SIZE                                            | Maximum file size in MB                                                                                                               | 1024                                                          | No       |
| DUMBDROP_PIN                                             | PIN protection (4-10 digits). Required when `NODE_ENV=production` unless `ALLOW_INSECURE_NO_PIN=true`                                | None                                                          | Yes, in production |
| DUMBDROP_ADMIN_PIN                                       | Optional second PIN (4-10 digits, different from `DUMBDROP_PIN`). When set, only it unlocks list, download, rename, delete and shares; `DUMBDROP_PIN` then only uploads | None                                                          | No       |
| ALLOW_INSECURE_NO_PIN                                    | Allow production to boot with no `DUMBDROP_PIN` (anyone can upload; with `DUMBDROP_ADMIN_PIN` set, management still needs it)        | false                                                         | No       |
| UPLOAD_ONLY                                              | Drop-box mode: 404 for list, download, rename, delete, and shares. Uploads, auth, and health stay available. Ignored when `DUMBDROP_ADMIN_PIN` is set (the admin can still manage) | false                                                         | No       |
| MAX_STORAGE_MB                                           | Total quota in MB for uploaded files, including uploads in progress. `0` or unset is unlimited                                       | unlimited                                                     | No       |
| DUMBDROP_TITLE                                           | Site title displayed in header                                                                                                        | DumbDrop                                                      | No       |
| APPRISE_URL                                              | Apprise URL for notifications                                                                                                         | None                                                          | No       |
| APPRISE_MESSAGE                                          | Notification message template                                                                                                         | New file uploaded {filename} ({size}), Storage used {storage} | No       |
| APPRISE_SIZE_UNIT                                        | Size unit for notifications (B, KB, MB, GB, TB, or Auto)                                                                              | Auto                                                          | No       |
| AUTO_UPLOAD                                              | Enable automatic upload on file selection                                                                                             | false                                                         | No       |
| SHOW_FILE_LIST                                           | Enable file listing with download and delete functionality                                                                            | false                                                         | No       |
| ALLOWED_EXTENSIONS                                       | Comma-separated list of allowed file extensions                                                                                       | None                                                          | No       |
| ALLOWED_IFRAME_ORIGINS (deprecated: see ALLOWED_ORIGINS) | Comma-separated list of origins allowed to embed the app in an iframe                                                                 | None                                                          | No       |
| ALLOWED_ORIGINS                                          | You can restrict CORS to your BASE_URL or a comma-separated list of specified origins, which will automatically include your base_url | '\*'                                                          | No       |
| UPLOAD_DIR                                               | Directory for uploads (Docker/production; should be `/app/uploads` in container)                                                      | None (see LOCAL_UPLOAD_DIR fallback)                          | No       |
| LOCAL_UPLOAD_DIR                                         | Directory for uploads (local dev, fallback: './local_uploads')                                                                        | ./local_uploads                                               | No       |
| TRUST_PROXY                                              | Trust proxy headers (X-Forwarded-For). Required behind a reverse proxy so each client has its own lockout and rate limit             | false                                                         | No       |
| TRUSTED_PROXY_IPS                                        | Comma-separated trusted proxy IPs. Set this together with `TRUST_PROXY=true` so clients cannot spoof `X-Forwarded-For`                 | None                                                          | No       |
| UPLOAD_CONCURRENCY                                       | Default number of parallel upload streams the browser uses (1–6; users can override in the UI)                                       | 4                                                             | No       |
| UPLOAD_CHUNK_MB                                          | Fixed upload chunk size in MB (0 = adaptive 2–32MB based on measured speed)                                                           | 0                                                             | No       |
| UPLOAD_INIT_RATE_LIMIT                                   | Max new upload sessions per minute per IP (raise for folders with thousands of files)                                                 | 600                                                           | No       |
| UPLOAD_CHUNK_RATE_LIMIT                                  | Max chunk requests per minute per IP                                                                                                  | 3000                                                          | No       |
| PREVIEW_RATE_LIMIT                                       | Max viewer and gallery thumbnail requests per minute per IP (downloads keep their own, stricter limit)                                | 1200                                                          | No       |

- **UPLOAD_DIR** is used in Docker/production. If not set, LOCAL_UPLOAD_DIR is used for local development. If neither is set, the default is `./local_uploads`.
- **Docker Note:** The Dockerfile now only creates the `uploads` directory inside the container. The host's `./local_uploads` is mounted to `/app/uploads` and should be managed on the host system.
- **BASE_URL**: If you are deploying DumbDrop under a subpath (e.g., `https://example.com/watchfolder/`), you **must** set `BASE_URL` to the full path including the trailing slash (e.g., `https://example.com/watchfolder/`). All API and asset requests will be prefixed with this value. If you deploy at the root, use `https://example.com/`.
- **BASE_URL** must end with a trailing slash. The app will fail to start if this is not the case.

See `.env.example` for a template and more details.

<details>
<summary>Reverse Proxy Configuration (TRUST_PROXY)</summary>

### Important Security Notice

By default, DumbDrop **does not** trust proxy headers like `X-Forwarded-For`. This prevents attackers from spoofing IP addresses to bypass rate limiting and PIN brute-force protection.

### When to Enable TRUST_PROXY

Only enable `TRUST_PROXY=true` if you are deploying DumbDrop behind a **trusted reverse proxy** such as:
- Nginx
- Apache
- Caddy
- Traefik
- Cloudflare
- Other CDN or load balancer

### Basic Configuration

If behind a single reverse proxy:

```env
TRUST_PROXY=true
```

### Advanced Configuration (Recommended)

For additional security, specify the exact IP addresses of your trusted proxies:

```env
TRUST_PROXY=true
TRUSTED_PROXY_IPS=172.17.0.1,10.0.0.1
```

**Common proxy IPs:**
- Docker default bridge: `172.17.0.1`
- Docker Compose networks: Check with `docker network inspect <network_name>`
- Nginx/Apache on same host: `127.0.0.1` or `::1`
- External proxy: Use the actual IP of your proxy server

### Security Warnings

⚠️ **DO NOT enable `TRUST_PROXY` if:**
- DumbDrop is directly accessible from the internet
- You are unsure whether you have a reverse proxy
- You cannot verify the proxy IP addresses

⚠️ **Enabling proxy trust without a properly configured reverse proxy allows attackers to bypass security measures by spoofing headers.**

### Examples for Common Setups

**Nginx Reverse Proxy:**
```env
TRUST_PROXY=true
TRUSTED_PROXY_IPS=172.17.0.1
```

**Cloudflare:**
```env
TRUST_PROXY=true
# List Cloudflare IPs or use their published IP ranges
```

**Direct Access (No Proxy):**
```env
# TRUST_PROXY=false (default - no need to set)
```

</details>

<details>
<summary>ALLOWED_IFRAME_ORIGINS (DEPRECATED: see ALLOWED_ORIGINS)</summary>

- This is now deprecated but still works for backwards compatibility
- ALLOWED_IFRAME_ORIGINS will be used as a fallback if ALLOWED_ORIGINS is not set
- Please update to ALLOWED_ORIGINS for future compatibility

~~To allow this app to be embedded in an iframe on specific origins (such as Organizr), set the `ALLOWED_IFRAME_ORIGINS` environment variable. For example:~~

```env
ALLOWED_IFRAME_ORIGINS=https://organizr.example.com,https://myportal.com
```

- ~~If not set, the app will only allow itself to be embedded in an iframe on the same origin (default security).~~
- ~~If set, the app will allow embedding in iframes on the specified origins and itself.~~
- ~~**Security Note:** Only add trusted origins. Allowing arbitrary origins can expose your app to clickjacking and other attacks.~~
</details>

<details>
<summary>ALLOWED_ORIGINS</summary>

By default `ALLOWED_ORIGINS` is set to '\*'

```env
ALLOWED_ORIGINS=https://organizr.example.com,https://myportal.com,http://internalip:port
```

- If you would like to restrict CORS to your BASE_URL, you can set it like this: `ALLOWED_ORIGINS=http://localhost:3000`
- If you would like to allow multiple origins, you can set it like this: `ALLOWED_ORIGINS=http://internalip:port,https://subdomain.domain.tld`
  - This will automatically include your BASE_URL in the list of allowed origins.
  </details>

<details>
<summary>File Extension Filtering</summary>

To restrict which file types can be uploaded, set the `ALLOWED_EXTENSIONS` environment variable. For example:

```env
ALLOWED_EXTENSIONS=.jpg,.jpeg,.png,.pdf,.doc,.docx,.txt
```

If not set, all file extensions will be allowed.

</details>

<details>
<summary>File Listing and Management</summary>

To enable the file listing feature that shows uploaded files with download and delete functionality, set the `SHOW_FILE_LIST` environment variable:

```env
SHOW_FILE_LIST=true
```

When enabled, this feature provides:

- **File Listing**: Displays all uploaded files and folders in a hierarchical structure
- **Download**: Direct download links for individual files
- **Share**: Create expiring links for files and folders, with optional PIN protection and QR codes
- **Delete**: Ability to delete files and entire folders (including all contents)
- **Statistics**: Shows total number of files and total storage used
- **Refresh**: Manual refresh button to update the file list
- **Folder Support**: Properly displays folder structures with nested files

**Security Note:** The file listing respects the same security measures as the upload functionality. If a PIN is configured, users must authenticate before accessing file management features.

The file list automatically refreshes after successful uploads to keep the display current.

### Who can do what

| Setup | Uploading | Library, downloads, rename, delete, shares |
| --- | --- | --- |
| `DUMBDROP_PIN` only | PIN holders | PIN holders |
| `DUMBDROP_PIN` + `UPLOAD_ONLY=true` | PIN holders | Nobody (routes return 404) |
| `DUMBDROP_PIN` + `DUMBDROP_ADMIN_PIN` | PIN or admin PIN holders | Admin PIN holders only |
| `DUMBDROP_ADMIN_PIN` + `ALLOW_INSECURE_NO_PIN=true` | Anyone (public drop box) | Admin PIN holders only |

Both PINs are entered on the same login page; the server works out which one it was. When an admin PIN exists, the upload page shows an **Admin** button that leads to the login page.

### Upload-only mode

Set `UPLOAD_ONLY=true` when the instance is a drop box and nobody needs to manage files through the web. `/api/files/*`, `/api/shares/*`, and `/share/:token` return 404, and the file library is hidden even if `SHOW_FILE_LIST=true`. `/api/upload/*`, `/api/auth/*`, `/health`, and the upload page keep working. To keep a way in for yourself, set `DUMBDROP_ADMIN_PIN` instead.

### Storage quota

Set `MAX_STORAGE_MB` to cap the space uploaded files can use. `POST /api/upload/init` returns **507** with a message like *"Not enough storage space: 120 MB left, this file needs 300 MB"* when stored files plus uploads in progress plus the new file would pass the cap. Space held by an upload in progress is released on cancel, completion, or stale-session cleanup. The upload page shows the free space, and `GET /api/upload/storage` returns `{ quota: { limit, used, reserved, free } }`. App data under `.metadata` (upload state, share list, cached share ZIPs) is not counted. `0` or unset means no cap.

### Scripts and the `X-Pin` header

Scripts can skip the login page by sending the PIN in an `X-Pin` header (for example `curl -H "X-Pin: 123456" https://drop.example.com/api/files`). Wrong PINs sent this way count toward the same lockout as the login page (5 tries, then 15 minutes), and a right one returns a session cookie the script can reuse.

</details>

<details>
<summary>Notification Setup</summary>

#### Message Templates

The notification message supports the following placeholders:

- `{filename}`: Name of the uploaded file
- `{size}`: Size of the file (formatted according to APPRISE_SIZE_UNIT)
- `{storage}`: Total size of all files in upload directory

Example message template:

```env
APPRISE_MESSAGE: New file uploaded {filename} ({size}), Storage used {storage}
```

Size formatting examples:

- Auto (default): Chooses nearest unit (e.g., "1.44MB", "256KB")
- Fixed unit: Set APPRISE_SIZE_UNIT to B, KB, MB, GB, or TB

Both {size} and {storage} use the same formatting rules based on APPRISE_SIZE_UNIT.

#### Notification Support

- Integration with [Apprise](https://github.com/caronc/apprise?tab=readme-ov-file#supported-notifications) for flexible notifications
- Support for all Apprise notification services
- Customizable notification messages with filename templating
- Optional - disabled if no APPRISE_URL is set
</details>

## Security

### Features

- Variable-length PIN support (4-10 digits), plus an optional separate admin PIN
- Signed session cookies: after login the browser holds an expiring, HMAC-signed token, never the PIN. Changing a PIN signs everyone out; logging out ends the session on the server
- One lockout for every PIN entry point (login page, `X-Pin` header, share PIN): 5 wrong PINs lock the IP for 15 minutes. Signed-in sessions keep working during someone else's lockout, and successful logins are never throttled
- Constant-time PIN comparison
- Public share links and share management are separate routers; management is only mounted behind the PIN
- Share links to protected items use random, revocable grants
- File routes refuse the upload root and app data (`.metadata`), and never follow symlinks out of the upload directory; the library, share pages and share ZIPs leave symlinks out
- Library previews only serve an allowlist of types. Text-like files (HTML and SVG source included) are served as `text/plain`, and every preview carries a sandboxing CSP and `nosniff`, so an uploaded file never runs script on the app's origin, even when opened directly
- Rate limiting with IP-based tracking and protection against `X-Forwarded-For` spoofing
- Configurable proxy trust for reverse proxy deployments
- File extension filtering and filename sanitization

### Security Best Practices

1. **PIN Protection**: Production will not start without `DUMBDROP_PIN` unless you set `ALLOW_INSECURE_NO_PIN=true`
2. **Proxy Trust**: Behind a reverse proxy set `TRUST_PROXY=true` and `TRUSTED_PROXY_IPS` to that proxy. Leaving trust off makes every client share the proxy IP, so one lockout blocks everyone
3. **HTTPS**: Use HTTPS in production (handled by your reverse proxy). Share and PIN cookies are marked `Secure` when `BASE_URL` is `https` in production
4. **Drop box**: Set `DUMBDROP_ADMIN_PIN` (or `UPLOAD_ONLY=true`) if holders of the upload PIN should not list, download, rename, delete, or share
5. **Quota**: Set `MAX_STORAGE_MB` so a leaked PIN cannot fill the disk
6. **File Extensions**: Restrict allowed file types using `ALLOWED_EXTENSIONS` if possible
7. **Bind address**: Publish `127.0.0.1:3000:3000`, or no host port when the proxy shares a Docker network
8. **Regular Updates**: Keep DumbDrop and its dependencies up to date

See [SECURITY.md](SECURITY.md) for how to report a vulnerability.

## Technical Details

### Stack

- **Backend**: Node.js (>=22.13.0, image uses Node 26 LTS Alpine) with Express 5
- **Frontend**: Vanilla JavaScript modules and plain CSS (no build step, no runtime dependencies)
- **Container**: Docker multi-stage build, non-root user, `/health` check
- **Security**: Helmet CSP, rate limiting, httpOnly PIN cookies
- **Upload**: Parallel out-of-order chunks streamed from socket to disk (see below)
- **Notifications**: Apprise integration

### Upload Performance

Earlier versions moved one chunk at a time per file and buffered each chunk in
RAM before writing, which capped a 100 Mbps line at roughly 30–40 Mbps. The
upload path was rebuilt around a shared connection pool:

- **One pool, many streams.** The browser keeps `UPLOAD_CONCURRENCY` (default 4,
  max 6) requests in flight at all times, fed by chunk tasks from every queued
  file. A single 10 GB file uses all streams; a folder of 5,000 tiny files also
  keeps every stream busy. Parallel streams defeat per-connection TCP window
  limits and hide round-trip latency, which is what actually saturates a WAN
  uplink.
- **Any order, no gaps.** The server writes each chunk at its byte offset as it
  arrives (positional writes on an open handle, socket reads coalesced into 1 MB
  writes) and tracks coverage as merged byte ranges. A file is finalized when the
  ranges cover it, regardless of arrival order. Nothing is buffered whole in
  memory, so 32 MB chunks cost the server almost nothing.
- **Adaptive chunks.** Chunk size targets ~2.5 s per stream and floats between
  2 MB and 32 MB, so slow links keep retries cheap and fast links amortize
  request overhead. Set `UPLOAD_CHUNK_MB` to pin it.
- **Cheap retries, self-healing.** Failed chunks are retried with backoff
  without holding a stream. If the client and server ever disagree,
  `GET /api/upload/status/:id` returns the exact missing ranges and only those
  are re-sent. Just-finished uploads are remembered briefly so a late duplicate
  chunk gets a clean "complete" answer.
- **Real progress.** XHR upload progress events drive the dashboard, so speed,
  ETA and the sparkline reflect bytes on the wire rather than acknowledged
  chunks.

In a Chrome network-emulation test (100 Mbps uplink, 25 ms RTT) a 150 MB file
uploads at ~99 Mbps sustained. On a real WAN, expect the gain from parallel
streams to be larger than the emulator shows, because the emulator does not
model per-connection congestion control.

### Dependencies

- express: Web framework
- multer: File upload handling
- archiver: ZIP downloads for shared folders
- qrcode: Server-side QR codes for share links
- helmet, cors, cookie-parser: HTTP security headers, CORS, PIN cookie
- dotenv: Environment configuration
- express-rate-limit: Rate limiting
- Apprise (Python, installed in the Docker image): Notifications

## Contributing

1. Fork the repository
2. Create your feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes using conventional commits
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

See [Local Development (Recommended Quick Start)](LOCAL_DEVELOPMENT.md) for local setup and guidelines.

## Ideas & Feedback

Got an idea? [Open an issue](https://github.com/dallergy/DumbDrop/issues) or [submit a PR](https://github.com/dallergy/DumbDrop/pulls).

## License

[GPL-3.0](LICENSE)

---

Maintained fork of [DumbDrop](https://github.com/dumbwareio/dumbdrop) by [DumbWare.io](https://dumbware.io), built to add extra features and a refreshed UI.

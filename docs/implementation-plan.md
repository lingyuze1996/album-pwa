# Target Architecture & Implementation Plan: `album-pwa`

## Goal Description

Re-architect `album-pwa` from its current prototype (AWS Cognito + public Cloudflare R2 URLs + single-user D1 table) into a private **shared family photo & video album** backed by a **2 TB Google AI Pro storage** pool via the **Google Drive API**, while maximizing **Cloudflare Free Tier** (`Workers`, `D1`, `R2`) for **$0/month** operating cost and reserving the **$10/month GCP credit** for optional future enhancements.

- **Phase 1**: Clean, fast-to-test **normal web app** (Service Worker disabled) where **original files upload directly from the browser to Google Drive** via a Worker-initiated single-upload session URI (no chunking or upload proxy yet), while viewing serves thumbnails/previews from R2 and streams originals through the Worker.
- **Phase 2**: **Worker-proxied chunked uploads** (for mainland China uploaders), **PWA activation**, and an owner-only **Google Photos Picker → Google Drive** import flow.
- **Phase 3**: **Named Albums** and optional GCP-powered enhancements (e.g., Cloud Run HEIC/video transcoding or Gemini smart search).

---

## Key Architectural Decisions

| Area | Decision | Rationale |
| :--- | :--- | :--- |
| **Users & Storage Pool** | Shared family/group album backed by 1 owner Google account (2 TB Google AI Pro) | Single server-side OAuth refresh token; all family members share the 2 TB pool |
| **Primary Storage** | **Google Drive API** (`drive.file` least-privilege scope) behind a `StorageProvider` abstraction | Lossless originals, full CRUD/trash delete, high API quotas, no 60-min `baseUrl` expiry, 1-command `rclone` exit if Google AI Pro expires |
| **Upload Strategy (Phase 1)** | **Direct browser `PUT` to Google Drive** using a Worker-initiated resumable session URI (`Origin`-bound CORS, no OAuth token exposed to browser) | Zero chunking complexity in Phase 1, supports >100 MB videos immediately, zero Worker upload bandwidth, mirrors an S3 presigned-PUT flow |
| **Fast Viewing Cache** | **Cloudflare R2 Free Tier (10 GB)** storing client-generated WebP thumbnails (`400px`, ~35 KB) & web previews (`1600px`, ~200 KB) | 10 GB holds ~40,000 photos' thumbs + previews at $0 egress; instant gallery/lightbox viewing via your Cloudflare domain (works globally & in mainland China) |
| **Authentication** | Replace AWS Cognito with lightweight **Worker + D1 auth** (PBKDF2 + `HttpOnly` session cookies + invite codes + `admin`/`member` roles) | Works reliably globally & in China, removes heavy AWS Amplify / S3 SDK bundles, natively authenticates `<img>` & `<video>` tags via cookie |
| **v1 Scope** | Flat shared chronological timeline (photos + videos), lightbox viewer, delete, admin invites | Fast to build and verify; D1 schema designed so named Albums plug in cleanly later |
| **Phasing** | Phase 1: Web app + Direct Drive upload → Phase 2: China Worker-proxied chunked upload + PWA + Google Photos Picker import → Phase 3: Named Albums & optional GCP features | Ships and validates the core Drive + R2 + Auth architecture cleanly first |

---

## System Architecture (Phase 1)

```mermaid
flowchart TB
    subgraph Client["Browser / Future PWA"]
        UI["React 19 SPA"]
        ThumbGen["Client Thumb & Preview Generator (WebP)"]
        Uploader["Direct XHR PUT Uploader (Progress Bar)"]
    end

    subgraph CF["Cloudflare Free Tier (Your Custom Domain)"]
        Worker["Cloudflare Worker (Hono API & Media Proxy)"]
        D1[("Cloudflare D1 (Metadata, Users, Sessions, Invites)")]
        R2[("Cloudflare R2 10 GB Free (Thumbnails & Previews)")]
    end

    subgraph Google["Google (Owner 2 TB AI Pro Account)"]
        OAuth["Google OAuth2 (drive.file refresh token)"]
        Drive[("Google Drive API v3 (/album-pwa/YYYY-MM/...)")]
        Picker["Google Photos Picker API (Phase 2 Owner Import)"]
    end

    UI -->|"HTTPS + HttpOnly Cookie"| Worker
    ThumbGen -->|"PUT /api/upload/:id/derivatives"| Worker
    Uploader -->|"Phase 1: Direct PUT to CORS session URI (no OAuth token)"| Drive

    Worker -->|"SQL Metadata & Auth"| D1
    Worker -->|"Native R2 Binding (0 egress)"| R2
    Worker -->|"Server-side Token Refresh"| OAuth
    Worker -->|"Init Upload Session, Verify, Range Stream, Trash"| Drive
    Worker -.->|"Phase 2: Copy Picked Media & China Upload Proxy"| Picker
```

### Direct-to-Drive Upload & Viewing Sequence (Phase 1)

```mermaid
sequenceDiagram
    participant B as Browser
    participant W as Cloudflare Worker
    participant D1 as Cloudflare D1
    participant R2 as Cloudflare R2
    participant GD as Google Drive API

    Note over B,GD: Phase 1 Upload Flow (Direct to Google Drive, No Chunking)
    B->>B: Generate 400px thumb & 1600px preview (WebP) + extract EXIF taken_at
    B->>W: POST /api/upload/init {name, size, mimeType, width, height, takenAt}
    W->>GD: POST /upload/drive/v3/files?uploadType=resumable (Bearer token + forwarded Origin header)
    GD-->>W: Location: pre-authenticated CORS session URI
    W->>D1: Insert media (status='pending')
    W-->>B: {id, uploadUrl}

    par Direct Original Upload & R2 Derivatives
        B->>GD: PUT uploadUrl (raw File via XHR with progress; no Authorization header needed)
        GD-->>B: 200 OK {id: driveFileId}
    and
        B->>W: PUT /api/upload/:id/derivatives (multipart: thumb + preview WebP)
        W->>R2: env.R2.put(thumbKey, ...), env.R2.put(previewKey, ...)
        W->>D1: Update r2_thumb_key, r2_preview_key
    end

    B->>W: POST /api/upload/:id/complete {providerFileId: driveFileId}
    W->>GD: GET /drive/v3/files/{driveFileId}?fields=id,size,trashed (verify ownership & size)
    GD-->>W: 200 OK
    W->>D1: Update media status='complete', provider_file_id=driveFileId
    W-->>B: {status: 'complete', media}
```

> [!NOTE]
> **Why Direct Drive `PUT` Is Secure Without Exposing Your Google Token**
> When the Worker initiates a Google Drive resumable upload session with your server-side Bearer token and forwards the browser's `Origin` header, Google returns a single-use `Location` session URI that acts as a scoped capability URL (similar to an S3 presigned PUT URL). The browser `PUT`s the file directly to that URI **without** any Google OAuth token, while `GOOGLE_REFRESH_TOKEN` and `access_token` stay strictly inside the Cloudflare Worker. On `/complete`, the Worker verifies the uploaded `driveFileId` against Google Drive before marking the item `complete`.

---

## Prerequisites & Operational Notes

> [!IMPORTANT]
> **One-Time Google Cloud Console Setup**
> 1. Enable **Google Drive API** (and in Phase 2, **Google Photos Picker API**) in a Google Cloud project.
> 2. Configure the **OAuth consent screen** as **External** and switch Publishing Status from **Testing** → **In production** (otherwise Google expires refresh tokens every **7 days**). Formal verification review is not required for personal/owner single-account use — click through the "Unverified app" warning once during initial setup.
> 3. Create a **Web application** OAuth 2.0 Client ID with an authorized redirect URI for one-time token bootstrapping (e.g., `http://localhost:5173/api/admin/google/callback` and your production domain).
> 4. Store `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_REFRESH_TOKEN` as Wrangler secrets (`wrangler secret put ...`), and locally in `.dev.vars` (gitignored).

> [!WARNING]
> **Prototype Data Reset & R2 Privacy**
> Phase 1 resets the existing D1 `media` table via formal Wrangler D1 migrations (`migrations/0001_init.sql`) and removes legacy Cognito/S3/R2-presigner code paths. Also disable or restrict public custom-domain access on the `album-pwa` R2 bucket (`album.storage.daydayhealth.click`) so cached family thumbnails/previews are only accessible through authenticated Worker routes.

> [!NOTE]
> **Cost & Free-Tier Headroom Summary**
> - **Cloudflare Workers Free**: 100k req/day, 10 ms CPU/req (streaming I/O wait does not count as CPU time; PBKDF2 100k iterations runs in native Web Crypto).
> - **Cloudflare D1 Free**: 5 GB storage, 5M reads/day, 100k writes/day.
> - **Cloudflare R2 Free**: 10 GB storage (~40k thumbs + previews), 10M Class B reads/mo, 1M Class A writes/mo, **$0 egress**.
> - **Google Drive API**: Free (~1,000 req/100s, 750 GB/day upload) using your **2 TB Google AI Pro** storage.
> - **Total Phase 1 Monthly Cost**: **$0.00/month** ($10/mo GCP credit kept untouched for Phase 3).

---

## Proposed Changes (Phase 1 — Core Web App)

### 1. Project Configuration & Dependencies

#### [MODIFY] [`package.json`](../package.json)
- **Remove**: `@aws-amplify/ui-react`, `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`, `aws-amplify`, `axios`.
- **Add**: `exifr` (client-side EXIF `DateTimeOriginal` extraction) and `vitest` (devDependency for Worker/unit tests).
- **Add scripts**:
  - `"db:migrate:local": "wrangler d1 migrations apply album-pwa --local"`
  - `"db:migrate:remote": "wrangler d1 migrations apply album-pwa --remote"`
  - `"test": "vitest run"`

#### [MODIFY] [`wrangler.jsonc`](../wrangler.jsonc)
- Remove `COGNITO_USER_POOL_ID` and `COGNITO_REGION` from `vars`.
- Uncomment `"run_worker_first": ["/api/*"]` under `assets` so API calls always hit Hono before SPA fallback.
- Add `"migrations_dir": "migrations"` to the `d1_databases` binding.
- Add non-secret `vars`: `"GOOGLE_DRIVE_ROOT_FOLDER_NAME": "album-pwa"`.

#### [NEW] `.dev.vars.example`
- Template documenting local secrets (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`, `BOOTSTRAP_ADMIN_KEY`), with `.dev.vars` kept gitignored.

---

### 2. Database Schema & Shared Types

#### [NEW] `migrations/0001_init.sql`
```sql
DROP TABLE IF EXISTS media;

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'member')) DEFAULT 'member',
  created_at INTEGER NOT NULL
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions(user_id);
CREATE INDEX idx_sessions_expires ON sessions(expires_at);

CREATE TABLE invites (
  code TEXT PRIMARY KEY,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  max_uses INTEGER NOT NULL DEFAULT 1,
  uses_count INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE media (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  size INTEGER NOT NULL,
  mime_type TEXT NOT NULL,
  media_kind TEXT NOT NULL CHECK (media_kind IN ('image', 'video')),
  width INTEGER,
  height INTEGER,
  duration_ms INTEGER,
  taken_at INTEGER NOT NULL,
  storage_provider TEXT NOT NULL DEFAULT 'google_drive',
  provider_file_id TEXT,
  r2_thumb_key TEXT,
  r2_preview_key TEXT,
  uploaded_by TEXT NOT NULL REFERENCES users(id),
  status TEXT NOT NULL CHECK (status IN ('pending', 'complete', 'failed')) DEFAULT 'pending',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_media_timeline ON media(status, taken_at DESC, created_at DESC);
CREATE INDEX idx_media_uploader ON media(uploaded_by);

CREATE TABLE kv_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  expires_at INTEGER
);
```
> *Note*: `kv_state` caches the short-lived Google OAuth `access_token` (~50 min) and Drive folder IDs (`/album-pwa` and `/album-pwa/YYYY-MM`) in D1 so Worker isolates avoid redundant Google lookups without needing an extra KV binding.

#### [MODIFY] [`types/metadata.ts`](../types/metadata.ts)
- Update `Metadata` → `MediaItem` (`id`, `name`, `size`, `mimeType`, `mediaKind`, `width`, `height`, `durationMs`, `takenAt`, `uploadedBy`, `uploaderName`, `hasThumb`, `hasPreview`, `createdAt`, `canDelete`).

#### [MODIFY] [`types/user.ts`](../types/user.ts)
- Update `User`: `{ id: string; username: string; displayName: string; role: 'admin' | 'member'; createdAt: number }`.

---

### 3. Worker Auth & User Management (Replacing Cognito)

#### [NEW] `worker/utils/crypto.ts`
- Pure Web Crypto API helpers (zero external dependencies):
  - `hashPassword(password, salt?)`: PBKDF2-SHA256 (`100_000` iterations, 16-byte random salt, 32-byte derived key).
  - `verifyPassword(password, hash, salt)`: Constant-time comparison.
  - `generateToken(bytes = 32)` and `sha256Hex(input)` for session tokens and invite codes.

#### [MODIFY] [`worker/middleware/auth.ts`](../worker/middleware/auth.ts)
- Replace `cognitoAuth` with `sessionAuth` and `requireAdmin`:
  - Reads `album_session` `HttpOnly` cookie, hashes with SHA-256, joins `sessions` + `users` in D1, validates `expires_at > Date.now()`.
  - Sets `c.set('user', user)`; returns `401` if unauthenticated; `requireAdmin` returns `403` for non-admin users.

#### [NEW] `worker/routes/auth.ts`
- `GET /api/auth/me`: Returns `{ user, needsBootstrap }`.
- `POST /api/auth/bootstrap`: One-time creation of initial `admin` user when `users` count is `0` (verified against `BOOTSTRAP_ADMIN_KEY` secret).
- `POST /api/auth/login`: Verifies credentials, creates D1 session, sets `HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000` cookie (`Secure` on HTTPS).
- `POST /api/auth/register`: Validates invite code (`uses_count < max_uses` and not expired), creates `member` account, increments invite `uses_count`, sets session cookie.
- `POST /api/auth/logout`: Deletes session row and clears cookie.

#### [NEW] `worker/routes/admin.ts`
- Protected by `sessionAuth` + `requireAdmin`:
  - `GET /api/admin/invites` / `POST /api/admin/invites` / `DELETE /api/admin/invites/:code`: Manage family invite codes.
  - `GET /api/admin/google/status`: Verifies `GOOGLE_REFRESH_TOKEN` and returns Drive 2 TB storage quota (`drive/v3/about?fields=storageQuota`).
  - `GET /api/admin/google/connect` & `GET /api/admin/google/callback`: One-time OAuth helper to obtain the `drive.file` refresh token during setup.

#### [DELETE] [`worker/utils/jwks.ts`](../worker/utils/jwks.ts)
- No longer needed after removing Cognito JWT verification.

---

### 4. Storage Abstraction, Google Drive Provider & R2 Derivatives

#### [NEW] `worker/services/storage/types.ts`
```ts
export interface UploadInitParams {
  filename: string;
  mimeType: string;
  totalBytes: number;
  takenAt: number;
  mediaId: string;
  origin?: string | null;
}

export interface VerifiedFile {
  providerFileId: string;
  size: number;
  mimeType?: string;
}

export interface StorageProvider {
  readonly name: 'google_drive' | 'r2';
  initDirectUpload(env: Env, params: UploadInitParams): Promise<{ uploadUrl: string }>;
  verifyUploadedFile(env: Env, providerFileId: string): Promise<VerifiedFile | null>;
  fetchStream(env: Env, providerFileId: string, rangeHeader?: string | null): Promise<Response>;
  deleteFile(env: Env, providerFileId: string): Promise<void>;
}
```

#### [NEW] `worker/services/googleAuth.ts`
- Exchanges `env.GOOGLE_REFRESH_TOKEN` via `https://oauth2.googleapis.com/token` for an `access_token`.
- Caches `access_token` in isolate memory + D1 `kv_state` (TTL ~50 min).

#### [NEW] `worker/services/storage/googleDrive.ts`
- Implements `StorageProvider` for Google Drive API v3 (`drive.file`):
  - **Folder Organization**: Lazily creates & caches `/album-pwa` and monthly subfolders `/album-pwa/YYYY-MM` in `kv_state`, naming files `${mediaId}_${sanitizedFilename}` so future `rclone` migrations stay clean and collision-free.
  - **`initDirectUpload`**: Calls `POST https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable` with `X-Upload-Content-Type`, `X-Upload-Content-Length`, and forwarded `Origin` header (enabling browser CORS `PUT`), returning the `Location` session URI.
  - **`verifyUploadedFile`**: Calls `GET https://www.googleapis.com/drive/v3/files/${fileId}?fields=id,size,mimeType,trashed` to confirm the browser's direct upload succeeded and isn't trashed.
  - **`fetchStream`**: Calls `GET https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, forwarding the browser's `Range` header for smooth `<video>` seeking, and returns the upstream stream directly.
  - **`deleteFile`**: Sends `PATCH /drive/v3/files/${fileId}` with `{ trashed: true }` (30-day Drive Trash safety net while removing immediately from the app).

#### [NEW] `worker/services/storage/index.ts`
- Factory `getStorageProvider(name)` returning the matching provider (default `'google_drive'`).

#### [DELETE] [`worker/services/storage.ts`](../worker/services/storage.ts)
- Replaced by `worker/services/storage/*` + native `env.R2` binding.

---

### 5. Worker API Routes (Upload, Timeline List, Media Proxy, Delete)

#### [MODIFY] [`worker/services/database.ts`](../worker/services/database.ts)
- Clean, parameterized D1 queries for:
  - `insertPendingMedia`, `attachDerivatives`, `completeMediaUpload`, `markMediaFailed`
  - `listSharedTimeline(env, { page, pageSize })` (filters `status = 'complete'`, joins `users.display_name`, orders by `taken_at DESC, created_at DESC`)
  - `getMediaById(env, id)` and `deleteMediaRow(env, id)`
  - Remove dynamic SQL column interpolation (`UPDATE media SET ${key}`) and `ensureInit()`.

#### [MODIFY] [`worker/routes/upload.ts`](../worker/routes/upload.ts)
- `POST /api/upload/init`: Validates metadata (`image/*` or `video/*`), calls `storageProvider.initDirectUpload(env, { ..., origin: c.req.header('Origin') })`, inserts `pending` `media` row, returns `{ id, uploadUrl }`.
- `PUT /api/upload/:id/derivatives`: Verifies media ownership, accepts `multipart/form-data` with optional `thumb` (≤512 KB) and `preview` (≤2 MB) WebP blobs; writes them via `env.R2.put(\`thumbs/${id}.webp\`, ...)` and `env.R2.put(\`previews/${id}.webp\`, ...)`, updating D1 keys.
- `POST /api/upload/:id/complete`: Verifies media ownership, accepts `{ providerFileId }`, calls `storageProvider.verifyUploadedFile(env, providerFileId)` to confirm file existence in Drive, and updates D1 `status = 'complete'`, `provider_file_id = providerFileId`.
- `DELETE /api/upload/:id/abort`: Cleans up an aborted/failed `pending` upload and any R2 derivatives.

#### [MODIFY] [`worker/routes/list.ts`](../worker/routes/list.ts)
- `GET /api/list`: Returns shared family timeline (`status = 'complete'`), paginated (`page`, `pageSize`), including `uploaderName` and `canDelete` (`media.uploaded_by === user.id || user.role === 'admin'`).

#### [MODIFY] [`worker/routes/get.ts`](../worker/routes/get.ts)
- Implement media streaming & delete routes mounted at `/api/media`:
  - `GET /api/media/:id/thumb`: Serves `env.R2.get(media.r2_thumb_key)` with `Cache-Control: private, max-age=31536000, immutable` and `ETag` (`304 Not Modified`).
  - `GET /api/media/:id/preview`: Serves `env.R2.get(media.r2_preview_key)` (falls back to streaming original from Google Drive if absent).
  - `GET /api/media/:id/original`: Streams from `storageProvider.fetchStream(env, media.provider_file_id, c.req.header('Range'))`, forwarding `200`/`206`, `Content-Type`, `Content-Length`, `Content-Range`, `Accept-Ranges: bytes`. If `?download=1`, sets `Content-Disposition: attachment; filename="..."`.
  - `DELETE /api/media/:id`: Verifies `uploaded_by === user.id || user.role === 'admin'`, moves file to Drive Trash via `storageProvider.deleteFile`, deletes R2 `thumb`/`preview` via `env.R2.delete`, and deletes D1 row.

#### [MODIFY] [`worker/index.ts`](../worker/index.ts)
- Mount public auth routes (`/api/auth/*`) and `sessionAuth`-protected routes (`/api/list`, `/api/upload`, `/api/media`, `/api/admin`) with uniform JSON error handling.

---

### 6. Frontend (Normal Web App — Phase 1)

#### [DELETE] [`src/authConfig.ts`](../src/authConfig.ts)
- Remove AWS Amplify configuration.

#### [MODIFY] [`src/components/Login.tsx`](../src/components/Login.tsx)
- Replace Amplify `<Authenticator>` with lightweight Auth context & views:
  - Initial **Admin Bootstrap** form (when `needsBootstrap` is true), **Sign In**, and **Register with Invite Code**.
  - Top bar with user display name, Admin Panel button (for `admin`), and Sign Out button.

#### [NEW] `src/utils/mediaProcessor.ts`
- Client-side preprocessing before upload:
  - Extracts EXIF `DateTimeOriginal` via `exifr` (falls back to `file.lastModified`).
  - For images: decodes via `createImageBitmap` (with graceful fallback for formats like HEIC on non-Safari browsers), generates `thumb` (`400px` max side, WebP) and `preview` (`1600px` max side, WebP) via `<canvas>`, plus `{ width, height }`.
  - For videos: loads metadata into an offscreen `<video>` element to capture `{ width, height, durationMs }` and seeks to ~0.5s to render a `400px` WebP poster frame `thumb`.

#### [MODIFY] [`src/actions/api.ts`](../src/actions/api.ts)
- Replace Amplify token fetches & Axios PUTs with native `fetch(..., { credentials: 'include' })` and `XMLHttpRequest` for upload progress:
  - Auth APIs (`getMe`, `bootstrapAdmin`, `login`, `register`, `logout`)
  - Admin APIs (`listInvites`, `createInvite`, `deleteInvite`, `getGoogleStatus`)
  - Direct-to-Drive uploader (`uploadFileWithProgress(file, onProgress)`):
    1. Processes derivatives (`mediaProcessor`)
    2. Calls `POST /api/upload/init` → gets `{ id, uploadUrl }`
    3. Runs in parallel: direct `PUT` of raw `file` to `uploadUrl` via `XMLHttpRequest` (reporting live percentage progress & returning Drive's JSON `{ id: providerFileId }`) + `PUT /api/upload/:id/derivatives` for WebP `thumb`/`preview`
    4. Calls `POST /api/upload/:id/complete` with `{ providerFileId }` (or `DELETE /api/upload/:id/abort` on failure)
  - `listMedia({ page, pageSize })` and `deleteMedia(id)`.

#### [MODIFY] [`src/utils/assetsUrlMapper.ts`](../src/utils/assetsUrlMapper.ts)
- Same-origin authenticated routes (zero hardcoded external R2 or Google URLs for viewing):
  - `getThumbnailUrl(id)` → `/api/media/${id}/thumb`
  - `getPreviewUrl(id)` → `/api/media/${id}/preview`
  - `getOriginalUrl(id, download = false)` → `/api/media/${id}/original${download ? '?download=1' : ''}`

#### [NEW] `src/components/Lightbox.tsx`
- Full-screen modal viewer for photos (`/preview`) and videos (`<video controls src="/original">`), keyboard/button navigation, metadata panel, Download Original button, and Delete button (when `canDelete`).

#### [NEW] `src/components/AdminPanel.tsx`
- Admin drawer/modal for creating/revoking invite codes and checking Google Drive connection + 2 TB quota bar (plus one-time "Connect Google Drive" button).

#### [MODIFY] [`src/App.tsx`](../src/App.tsx), [`src/App.css`](../src/App.css), [`src/index.css`](../src/index.css)
- Responsive shared timeline grid (`accept="image/*,video/*"`), multi-file upload queue with live progress bars, pagination controls, video duration badges, `Lightbox`, and `AdminPanel`.
- Keep Service Worker registration commented out in [`src/main.tsx`](../src/main.tsx) during Phase 1 for cache-free testing.

---

## Future Phases (Roadmap — Not Implemented in Phase 1)

### Phase 2: Mainland China Upload Proxy, PWA Activation & Google Photos Picker Import
1. **Worker-Proxied Chunked Upload (for Mainland China Uploaders)**:
   - Add `upload_sessions` D1 migration (`migrations/0002_chunked_uploads.sql`) and `PUT /api/upload/:id/chunk` (8 MiB, 256 KiB-aligned chunks streamed through the Worker to Google Drive).
   - Frontend automatically falls back to Worker-proxied chunked upload if direct upload to `googleapis.com` fails/times out (or via a user "China / Proxy Upload Mode" toggle), enabling 100% blocked-network-safe uploads >100 MB.
2. **PWA Upgrade (`vite-plugin-pwa`)**:
   - Replace commented-out [`public/sw.js`](../public/sw.js) with Workbox via `vite-plugin-pwa`: precached app shell, CacheFirst (bounded LRU) for `/api/media/*/thumb`, NetworkOnly for `/api/auth/*`, `/api/upload/*`, and `/api/media/*/original`, plus Web Share Target support in [`public/manifest.json`](../public/manifest.json).
3. **Google Photos Picker → Google Drive Import (Owner-Only)**:
   - Add `https://www.googleapis.com/auth/photospicker.mediaitems.readonly` scope to owner OAuth.
   - Admin UI to launch Picker sessions and stream selected existing Google Photos into Google Drive (with Picker-resized `=w400-h400-c` & `=w1600` thumbnails/previews saved to R2).

### Phase 3: Named Albums & Optional $10/mo GCP Credit Enhancements
1. **Named Albums**: Add `albums` + `album_media` D1 tables and album organization UI.
2. **Optional GCP Cloud Run Helper** (covered by $10/mo credit + Cloud Run free tier):
   - Server-side HEIC/RAW thumbnail generation & video transcoding.
   - Optional Gemini API auto-tagging and natural-language family photo search.

---

## Verification Plan

### Automated Tests
1. **Type-check, Build & Lint**:
   - `npm run cf-typegen`
   - `npm run build` (`tsc -b && vite build`)
   - `npm run lint`
2. **Unit Tests (`npm test` via Vitest)**:
   - `worker/utils/crypto.test.ts`: PBKDF2 hash/verify roundtrip, wrong-password rejection, token hashing.
   - `worker/services/storage/googleDrive.test.ts`: Mocked `fetch` tests verifying `initDirectUpload` forwards `Origin` + returns `Location`, `verifyUploadedFile` checks file metadata/trashed status, `fetchStream` forwards `Range` header, and `deleteFile` sends `{ trashed: true }`.
   - `worker/routes/auth.test.ts`: Bootstrap once-only lock, invite code consumption/expiry limits, login/logout `HttpOnly` cookie flags, unauthenticated `401` enforcement.

### Manual Verification (Local & Deployed)
1. **Local D1 Migration & Auth Flow**:
   - Run `npm run db:migrate:local` and `npm run dev`.
   - Create initial admin via Bootstrap form → verify reload stays logged in via `HttpOnly` cookie.
   - Generate an invite code in Admin Panel → register a `member` account in incognito → verify member cannot access `/api/admin/*` and unauthenticated `curl /api/media/<id>/thumb` returns `401`.
2. **Direct-to-Drive Upload & R2 Serving End-to-End**:
   - Configure `.dev.vars` with Google OAuth credentials (`drive.file` refresh token) → verify Admin Panel shows Drive connected + 2 TB quota.
   - Upload photos (JPEG/PNG) and a video (including a larger video >20 MB) → verify live progress bar, direct `PUT` to `www.googleapis.com` succeeds with CORS, R2 `thumb`/`preview` are stored, and original file appears in `/album-pwa/YYYY-MM/` in Google Drive.
   - Open Lightbox: verify image preview loads from R2, video seeks smoothly via `206 Partial Content` Range requests through `/api/media/:id/original`, and "Download Original" downloads the exact file.
   - Test Delete: verify member can delete own upload (not admin's), admin can delete any upload, R2 derivatives are deleted, and Drive file moves to Trash.

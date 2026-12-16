# sixfilmz

Portfolio site for SIX STUDIO (React 19 + Vite + Tailwind 4), with portfolio content managed from a private admin
dashboard and stored in Cloudflare R2. Deployed on Vercel.

- Public site: `/`, `/gallery`, `/about`
- Admin dashboard: `/admin`

## How content works

The whole app (static site and API) runs on **Vercel**. Cloudflare R2 is used only as storage, through its
S3-compatible API.

```
Browser ──GET /api/content──▶ Vercel Function ──S3 API──▶ R2 metadata bucket (private)
   │                          (api/router.ts)              metadata/manifest.json, metadata/backups/*.json
   │
   └──── images / videos (direct) ─────────────────────▶ R2 media bucket (public URL)
                                                           media/videos/<id>/<file>
Admin ──1. "may I upload?"──▶ Vercel Function              media/photos/<id>/<file>
  │   ◀── short-lived presigned URL(s) ──┘                 media/thumbnails/<id>/<file>  (covers)
  └──2. PUT file / parts (direct) ─────────────────────▶ R2 media bucket
  └──3. "done" ──▶ Vercel Function verifies the object in R2, then saves the JSON metadata
```

- **No database.** All metadata lives in one JSON manifest (`metadata/manifest.json`) in a private R2 bucket. The
  schema is in `src/content/types.ts`. Each project has an id, title, description, category, tags, disciplines,
  media type, media key/URL, cover image, placements (page, section, slot or position), dimensions/aspect, publication
  status and timestamps.
- **Placements drive the layout.** Every place that renders portfolio media is registered in
  `src/content/destinations.ts`:
  | Page | Section | How it is filled |
  | --- | --- | --- |
  | Landing | Hero background | 1 video |
  | Landing | Services cards | cover image for Cinematography / Photography / Videography |
  | Landing | Selected Works | 4 slots: Featured, Left pair, Right pair, Closing wide |
  | Gallery | Gallery grid | ordered list; disciplines decide the filter tabs |
  | About | Spotlight reel | 1 video |

  Slots are exclusive: assigning a project to an occupied slot replaces the previous one, and the dashboard says so
  before you save.
- **Components are unchanged visually.** They read from `ContentProvider` (`src/content/ContentProvider.tsx`), which
  loads `/api/content` once. If the API is unreachable, R2 is not configured, or R2 has not been initialised, the site
  falls back to the original built-in portfolio (`src/content/seed.ts`), so it never renders empty by accident.
- **Safe writes.** Every manifest change first copies the current manifest to `metadata/backups/` (newest 50 kept)
  and is written conditionally (S3 `If-Match` on the ETag that was read, `If-None-Match: *` for the very first
  write), so concurrent edits are retried instead of overwriting each other. Backups can be restored from the
  dashboard.
- **Direct uploads; media never passes through Vercel.** The API only authorises uploads (presigned URLs valid for
  15 minutes, one object or one part each) and handles small JSON requests. Files of 64 MB and larger use multipart
  uploads: 16 MB parts, 4 in parallel, each retried with a fresh URL if needed, cancellable, and **resumable**: if
  the connection drops or the tab is closed, choosing the same file again continues from the parts already in R2
  (for up to 6 days). Before any metadata is saved, the API checks that each new file exists in R2 with the declared
  size and type. Photos, videos and cover images all use this path.
- **Credentials stay on the server.** R2 keys, the admin password and the session secret are read only by the Vercel
  Function (`server/`). The browser bundle cannot import server modules (enforced by ESLint).

## One-time setup

### 1. Cloudflare R2 (storage only)

1. **Create two R2 buckets**, for example `sixfilmz-media` and `sixfilmz-metadata`.
2. **Give the media bucket a public URL**: R2 › `sixfilmz-media` › Settings › Public access › enable the
   **r2.dev development URL** and copy it (looks like `https://pub-xxxxxxxx.r2.dev`). Keep the metadata bucket
   private (no public access). See *Media delivery* below for what this means.
3. **Add this CORS policy to the media bucket** (R2 › `sixfilmz-media` › Settings › CORS policy › Edit), replacing
   `your-project.vercel.app` with your Vercel production domain:
   ```json
   [
     {
       "AllowedOrigins": ["https://your-project.vercel.app", "http://localhost:5173"],
       "AllowedMethods": ["PUT", "GET", "HEAD"],
       "AllowedHeaders": ["content-type", "cache-control"],
       "ExposeHeaders": ["ETag"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```
   - `PUT` + `content-type` / `cache-control` are what the browser sends with presigned uploads.
   - `ExposeHeaders: ["ETag"]` is **required**: the dashboard reads each part's ETag to complete multipart uploads.
   - Origins must match exactly (scheme + host, no trailing slash). To upload from a Vercel *preview* deployment, add
     its URL too. The metadata bucket needs no CORS policy.
4. **Create an R2 API token**: R2 › Manage API tokens › Create API token › *Object Read & Write*, applied to **both**
   buckets. Note the Access Key ID, Secret Access Key and your Account ID (shown on the R2 overview page).

### 2. Vercel

1. **Import the repository** in Vercel (Add New › Project). The included `vercel.json` sets everything: Vite build to
   `dist`, the `/api/*` function, SPA routing and security headers for `/admin`.
2. **Set the environment variables** from `.env.example` under Project › Settings › Environment Variables (all are
   server-side; none use the `VITE_` prefix, so none reach the browser):

   | Variable | Value |
   | --- | --- |
   | `ADMIN_PASSWORD` | dashboard password, 12+ characters |
   | `SESSION_SECRET` | random string, 32+ characters (e.g. `openssl rand -base64 48`) |
   | `R2_ACCOUNT_ID` | Cloudflare account ID |
   | `R2_ACCESS_KEY_ID` | from the R2 API token |
   | `R2_SECRET_ACCESS_KEY` | from the R2 API token |
   | `R2_MEDIA_BUCKET_NAME` | e.g. `sixfilmz-media` |
   | `R2_METADATA_BUCKET_NAME` | e.g. `sixfilmz-metadata` |
   | `R2_PUBLIC_BASE_URL` | the media bucket's public URL, e.g. `https://pub-xxxxxxxx.r2.dev` (no trailing slash) |

3. **Deploy**, then put the production URL into the bucket's CORS `AllowedOrigins` if you have not already.
4. Open `/admin`, sign in and click **Import current portfolio** to move the existing content list into R2. The site
   looks identical afterwards, and every item becomes editable.

## Media delivery

- Photos and videos uploaded through the dashboard are loaded by visitors **directly from the R2 public URL**
  (`R2_PUBLIC_BASE_URL`); Vercel never proxies them. R2 serves HTTP range requests, so video seeking works, and each
  upload is stored with `Cache-Control: public, max-age=31536000, immutable` (keys are unique per upload).
- **Limitation of the r2.dev URL** (used because no custom domain is assumed): Cloudflare intends it for development.
  It is rate-limited, does not use Cloudflare's cache, and offers no custom caching, analytics or WAF features. It is
  fine for a portfolio with modest traffic, but heavy traffic can be throttled. When a domain is available, connect it
  to the media bucket (R2 › Settings › Custom Domains; the domain must be on Cloudflare DNS), set
  `R2_PUBLIC_BASE_URL` to it, and add nothing else: existing content keeps working because the manifest stores
  storage keys, not full URLs.
- The original built-in portfolio (formerly bundled in `public/`) has been migrated to R2 as well, so Vercel no longer
  hosts or serves any portfolio media. `src/content/legacyMedia.ts` maps the old `/public` paths to their R2 objects;
  the built-in fallback content uses it together with `R2_PUBLIC_BASE_URL`, which is therefore also read at **build
  time** (Vercel exposes environment variables to the build by default). Interface assets (logo, favicon, UI sounds)
  stay in `public/`.
- `/api/content` is cached for 30 seconds (browser and Vercel CDN), so published changes reach visitors within about
  30 seconds.

## Media migration (`npm run migrate:media`)

A reusable script that imports local media into R2 exactly as if it had been uploaded through the dashboard:

```bash
npm run migrate:media -- --dry-run   # preview: imports, placements, duplicates, storage estimate; changes nothing
npm run migrate:media                # upload, verify, write metadata, verify again
```

- **Plan**: `scripts/media-migration/plan.json` holds the editorial decisions (title, description, category, tags,
  disciplines, cover frame, destination and order for each video, the hero loop, and known duplicates). Source videos
  are read from `media-import/` (git-ignored); generated covers and the hero loop go to `.migration-cache/`
  (git-ignored). No media is ever committed.
- **Direct to R2**: files go from this machine to the media bucket with presigned URLs (multipart from 64 MB, 3 parts
  in parallel, retried). Nothing passes through Vercel.
- **Integrity**: each part's ETag must equal its local MD5 and single uploads must match the file MD5; size and
  content type are checked with `HEAD` before any metadata references an object.
- **Idempotent and resumable**: keys are derived from SHA-256 content hashes, objects already in R2 are verified
  instead of re-uploaded, interrupted multipart uploads resume from `metadata/migrations/media-import-state.json`, and
  projects that already exist are left untouched (dashboard edits always win). Re-running never creates duplicates.
- **Safe metadata**: one conditional manifest write through the same code path as the dashboard (validation,
  exclusive slots, gallery ordering), with an explicit pre-migration backup plus the automatic per-write backup.
  Projects are published only after all of their files verified.
- **Report**: `.migration-cache/report.json` (statuses, storage before/after, verification results).

## Using the dashboard

- **Projects**: create, edit, publish/unpublish and delete. Uploading a file detects its type, dimensions, duration
  and display shape, and captures a cover frame for videos automatically (you can replace it).
- **Where it appears**: pick every destination for the item. Each option describes exactly where it shows on the
  public site, which item it would replace, and (for the gallery) the grid position and filter tabs.
- **Site layout**: a live map of each page showing what fills every slot, with up/down ordering for the gallery.
- **Backups**: restore any of the last 50 versions of the content list.

## Development

```bash
npm install
cp .env.example .env.local   # fill in values (optional: without them the site uses its built-in content)
npm run dev                  # site + /admin + /api on http://localhost:5173 (same handler as on Vercel)
```

Checks (all run on GitHub Actions for every push and pull request, see `.github/workflows/ci.yml`):

```bash
npm run lint
npm run typecheck   # site, admin, API and tests
npm test            # Vitest unit tests in tests/
npx vite build
npm run check:api   # compiles the API and loads it as native Node ESM, like Vercel, then exercises the routes
```

CI also runs a full offline `vercel build` to confirm the deployment output (static site + function).

## Project layout

```
api/router.ts       the Vercel Function: every /api/* request (rewritten in vercel.json) lands here
server/             server-only code: router, auth, R2 client (server/r2.ts), manifest store with backups,
                    upload verification, route handlers (server/routes/)
src/content/        shared schema, destinations, validation, seed data, site builders, ContentProvider
src/admin/          admin dashboard (lazy-loaded at /admin), direct-to-R2 upload client (src/admin/upload.ts)
src/components/     public site components (unchanged design)
tests/              unit tests
scripts/            migrate-media.ts + media-migration/plan.json (npm run migrate:media), API smoke test
```

# sixfilmz

Portfolio site for SIX STUDIO (React 19 + Vite + Tailwind 4), with portfolio content managed from a private admin
dashboard and stored in Cloudflare R2.

- Public site: `/`, `/gallery`, `/about`
- Admin dashboard: `/admin`

## How content works

```
Browser ──GET /api/content──▶ Pages Function ──▶ R2 (metadata bucket)  metadata/manifest.json
   │                                                                   metadata/backups/*.json
   └──── images / videos ───────────────────────▶ R2 (media bucket, public URL)
                                                                       media/videos/<id>/<file>
Admin ──presigned PUT / multipart──▶ R2 media bucket                   media/photos/<id>/<file>
                                                                       media/thumbnails/<id>/<file>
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
  loads `/api/content` once. If the API is unreachable or R2 has not been initialised, the site falls back to the
  original built-in portfolio (`src/content/seed.ts`), so it never renders empty by accident.
- **Safe writes.** Every manifest change first copies the current manifest to `metadata/backups/` (newest 50 kept)
  and is written with an ETag precondition, so concurrent edits are retried instead of overwriting each other. Backups
  can be restored from the dashboard.
- **Direct uploads.** Files go straight from the browser to R2 using short-lived presigned URLs. Videos of 64 MB and
  larger use multipart uploads (16 MB parts, 4 in parallel, retried). File bytes never pass through the server, and R2
  credentials never reach the browser.

## One-time Cloudflare setup

1. **Create two R2 buckets**, for example `sixfilmz-media` and `sixfilmz-metadata`. Update the bucket names in
   `wrangler.toml` if you choose different ones.
2. **Make the media bucket public**: R2 › `sixfilmz-media` › Settings › Custom Domains (recommended, e.g.
   `media.yourdomain.com`) or enable the r2.dev URL. Keep the metadata bucket private.
3. **Add a CORS policy to the media bucket** (Settings › CORS policy) so the dashboard can upload directly:
   ```json
   [
     {
       "AllowedOrigins": ["https://yourdomain.com", "http://localhost:8788"],
       "AllowedMethods": ["PUT", "GET", "HEAD"],
       "AllowedHeaders": ["*"],
       "ExposeHeaders": ["ETag"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```
4. **Create an R2 API token** (R2 › Manage API tokens) with *Object Read & Write* on the media bucket. Note the
   Access Key ID, Secret Access Key and your Account ID.
5. **Create the Cloudflare Pages project** from this repository: build command `npm run build`, output directory
   `dist`. The R2 bindings are read from `wrangler.toml`.
6. **Set the variables** listed in `.env.example` under Pages › Settings › Variables and Secrets (mark the password,
   session secret and R2 secret as *Secret*).
7. Optional but recommended: add a Cloudflare rate-limiting rule for `POST /api/auth/login`.
8. Open `/admin`, sign in and click **Import current portfolio** to move the existing content into R2. The site looks
   identical afterwards, and every item becomes editable.

## Using the dashboard

- **Projects**: create, edit, publish/unpublish and delete. Uploading a file detects its type, dimensions, duration
  and display shape, and captures a cover frame for videos automatically (you can replace it).
- **Where it appears**: pick every destination for the item. Each option describes exactly where it shows on the
  public site, which item it would replace, and (for the gallery) the grid position and filter tabs.
- **Site layout**: a live map of each page showing what fills every slot, with up/down ordering for the gallery.
- **Backups**: restore any of the last 50 versions of the content list.

Changes reach visitors within about 30 seconds (API cache).

## Development

```bash
npm install
npm run dev        # Vite only: the site uses its built-in fallback content, /admin is unavailable
cp .env.example .dev.vars   # then fill in values
npm run dev:full   # build + `wrangler pages dev` with Functions and R2 bindings on http://localhost:8788
```

Checks (all run on GitHub Actions for every push and pull request, see `.github/workflows/ci.yml`):

```bash
npm run lint
npm run typecheck   # site, admin and Pages Functions
npm test            # Vitest unit tests in tests/
npm run build
npm run check:functions
```

## Project layout

```
src/content/        shared schema, destinations, validation, seed data, site builders, ContentProvider
src/admin/          admin dashboard (lazy-loaded at /admin)
src/components/     public site components (unchanged design)
functions/api/      Cloudflare Pages Functions (public content, auth, admin API, uploads)
server/             server-side helpers: auth, R2 store with backups, presigning, media cleanup
tests/              unit tests
```

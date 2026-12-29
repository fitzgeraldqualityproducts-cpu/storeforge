# StoreForge

Turn a product (a supplier or competitor URL, or just your own photos) into a ready-to-launch
Shopify store: product analysis with risk flags, a brand kit with logo, an original listing with
pricing and variants, cleaned images, homepage and policy content, and either a ZIP bundle for
Shopify's importers or a direct push through the Shopify Admin API.

StoreForge drafts; you decide. Nothing is published to a live store automatically, it never
invents reviews, ratings, urgency or medical claims, and it doesn't verify supplier reliability,
product safety, or regulatory compliance.

## Quick start

Requirements: Node.js 22.12 or newer.

```bash
npm install
npm run dev          # http://localhost:3000
```

`npm install` generates the Prisma client; `npm run dev` creates the SQLite database in `data/`
on first run. npm 12 and newer only run dependency install scripts listed under `allowScripts` in
`package.json`; the native SQLite driver and Prisma's engines are approved there. Without an API key the app still opens, and tells you AI steps need
`ANTHROPIC_API_KEY`. To try every step offline with deterministic sample output:

```bash
AI_MODE=fixture npm run dev
```

Copy `.env.example` to `.env.local` to configure it (see below).

### Other commands

| Command                                   | What it does                                                     |
| ----------------------------------------- | ---------------------------------------------------------------- |
| `npm run build` / `npm start`             | Production build and server                                      |
| `npm run lint`                            | ESLint                                                           |
| `npm run typecheck`                       | `tsc --noEmit` (after `next typegen`)                            |
| `npm test`                                | Unit and integration tests (Vitest, fixture AI mode, temp DB)    |
| `npm run test:e2e`                        | Browser test: fixture product page and photos → ZIP (Playwright) |
| `npx tsx tests/support/fixture-server.ts` | Serve the fixture product site on http://127.0.0.1:4555          |

For the end-to-end test, Playwright needs a Chromium. If one is installed somewhere other than
Playwright's default location, point at it: `CHROMIUM_PATH=/path/to/chromium npm run test:e2e`.

## Environment variables

| Variable                     | Default                        | Purpose                                                                                                              |
| ---------------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| `ANTHROPIC_API_KEY`          | (none)                         | Claude API key for analysis, branding, copy and vision. Without it (and without fixture mode) AI steps are disabled. |
| `ANTHROPIC_MODEL`            | `claude-sonnet-5-5`            | Model used for generation.                                                                                           |
| `AI_MODE`                    | `live`                         | `claude-code` writes with Claude Code on this computer (your Claude plan, no key); `fixture` fills in templates.     |
| `CLAUDE_CODE_PATH`           | found automatically            | Path of the `claude` command for `AI_MODE=claude-code`; `off` never uses it. `CLAUDE_CODE_MODEL` picks its model.    |
| `APP_BASE_URL`               | `http://localhost:3000`        | Public address of the app; used for public image links.                                                              |
| `PUBLIC_IMAGE_BASE_URL`      | (none)                         | Where you host exported images yourself for "Public URL mode" CSVs.                                                  |
| `SHOPIFY_STORE_DOMAIN`       | (none)                         | Optional default store for "Push to Shopify", e.g. `my-store.myshopify.com`.                                         |
| `SHOPIFY_CLIENT_ID`          | (none)                         | Optional Client ID of your Dev Dashboard app for that store. StoreForge fetches and renews the 24-hour token itself. |
| `SHOPIFY_CLIENT_SECRET`      | (none)                         | Client secret that goes with it. You can instead enter both in the app for the current session only.                 |
| `SHOPIFY_ADMIN_ACCESS_TOKEN` | (none)                         | Optional `shpat_` token from an older custom app, used when no Client ID and secret are set.                         |
| `SHOPIFY_API_VERSION`        | `2026-10`                      | Admin GraphQL API version.                                                                                           |
| `SHOPIFY_THEME_SOURCE_URL`   | Dawn v16.0.0 archive on GitHub | Dawn ZIP that the ready-to-upload theme (and the optional API theme install) is built on.                            |
| `SESSION_SECRET`             | random per process             | 32+ characters; encrypts the session-only Shopify token cookie. Unset means tokens are forgotten on restart.         |
| `APP_PASSWORD`               | (none)                         | When set, the browser asks for this password (any username) before opening the app. Set it on any public deploy.     |
| `REMOVE_BG_PROVIDER`         | `none`                         | `removebg` or `photoroom` for optional background removal.                                                           |
| `REMOVE_BG_API_KEY`          | (none)                         | Key for that provider.                                                                                               |
| `MAX_UPLOAD_MB`              | `15`                           | Per-image upload limit.                                                                                              |
| `DATABASE_URL`               | `file:./data/storeforge.db`    | SQLite database.                                                                                                     |
| `DATA_DIR`                   | `data`                         | Uploaded images, processed images and exports.                                                                       |
| `DATA_RETENTION_DAYS`        | `30`                           | Projects older than this are deleted (at startup and daily).                                                         |
| `SCRAPE_ALLOWLIST`           | (empty)                        | `host:port` pairs the scraper may fetch even though they're private. For local fixtures only.                        |
| `FONT_DOWNLOADS`             | `on`                           | Download Google Fonts to draw the logo wordmark as outlines; `off` uses live SVG text.                               |

## AI writing without an API key

On your own computer StoreForge can write through [Claude Code](https://code.claude.com/docs)
instead of an API key. Install Claude Code, run `claude` once and sign in with your Claude plan,
then put `AI_MODE=claude-code` in `.env.local` and restart. Every AI step, including reading
screenshots, then runs as a one-off `claude -p` call that counts against the plan you already
have, with no separate bill (heavy use can reach the plan's usage limits). With no key and
`AI_MODE` unset, an installed Claude Code is picked up automatically. This is for a copy you run
yourself; a shared server should use an API key or `AI_MODE=fixture`, which builds the store
from templates using the product's real details.

## When a site won't let the app in

Product pages are opened like an ordinary browser would open them, robots.txt is still
followed, and if a plain request gets a "checking your browser" page the app opens the page in
a real browser (Chrome, Edge or Brave already on the computer, or Playwright's Chromium) and
waits for the check to clear. Checks that need a person (CAPTCHAs, sliders, logins) are never
worked around. When one appears, the app asks for a **screenshot of the product page**: drop or
paste it, the AI reads the name, price and details from it, cuts out the product photo, and the
build carries on.

## Deploy to a web link

StoreForge needs a host that keeps files between restarts (SQLite, uploads and exports live in
`data/`) and runs one long-lived Node process (the job runner). Serverless hosts like Vercel
don't fit. The repo ships a `Dockerfile` and a Render Blueprint (`render.yaml`):

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/fitzgeraldqualityproducts-cpu/storeforge)

1. Click the button (or in Render: **New → Blueprint** and pick this repo), and connect GitHub.
2. Enter an `APP_PASSWORD` when asked. Leave `ANTHROPIC_API_KEY` empty to start with the offline
   demo (`AI_MODE=fixture`).
3. Apply. Render builds the image and gives you a `https://….onrender.com` address; the browser
   asks for the password (any username).
4. To use real AI, set `ANTHROPIC_API_KEY` and change `AI_MODE` to `live` under the service's
   **Environment** tab.

The Blueprint uses Render's **free** plan. Free instances have no persistent disk and go to sleep
after about 15 minutes without visits, so projects, uploads and exports are wiped whenever the
service sleeps or restarts. Finish a store in one sitting and download the ZIP or push to
Shopify before you leave. The first visit after a sleep takes up to a minute to wake up, and the
free instance's 512 MB of memory can be tight for scraping JS-heavy pages. To keep data, change
the plan to Starter and add a disk mounted at `/app/data` (see the comment in `render.yaml`).
`APP_BASE_URL` defaults to Render's public address, so "Public URL mode" image links work
without extra setup. Any Docker host works the same way: mount persistent storage at
`/app/data` and set `APP_PASSWORD`.

## How it works

The short route is three actions: paste a product link on the home page and press **Build my
store**, answer one short form of store details (support email, shipping and return terms) when
the finished store opens, then **Push to Shopify** or download the bundle.

Behind that sit seven steps you can open and edit at any time: **Input → Product analysis →
Brand kit → Product listing → Images → Store content → Export**. Each step runs as a background
job with live progress over Server-Sent Events, and the build runs them all in order. "Start
with photos or more options instead" on the home page opens Step 1 for photo uploads, reference
links and extra context.

```mermaid
flowchart LR
  subgraph Browser
    UI[Wizard UI<br/>React + TanStack Query]
  end
  subgraph Server["Next.js server"]
    API[Route handlers<br/>Zod validation, rate limits]
    Jobs[In-process job runner<br/>resumable, SSE progress]
    Scrape[Scraper<br/>static fetch → Playwright fallback<br/>SSRF guard]
    Images[Image pipeline<br/>sharp: dedupe, score, square, WebP]
    AI[AI layer<br/>callStructured + Zod, retries,<br/>fixture mode, guardrails]
    Export[Export<br/>CSV + validator, Dawn theme JSON,<br/>pages, README, ZIP]
    Shopify[Shopify push<br/>Admin GraphQL, dry run,<br/>idempotent GIDs]
    DB[(SQLite via Prisma)]
    Files[(data/ folder<br/>images, exports)]
  end
  Claude[(Claude API)]
  Store[(Shopify store)]
  Web[(Product pages)]

  UI -- REST + SSE --> API
  API --> Jobs
  Jobs --> Scrape --> Web
  Jobs --> Images --> Files
  Jobs --> AI --> Claude
  Jobs --> Export --> Files
  Jobs --> Shopify --> Store
  Jobs --> DB
  API --> DB
```

- **Schemas first:** Zod schemas in `src/lib/schemas` are the source of truth for data, API
  bodies and AI output; Prisma stores them as JSON columns.
- **The model writes words, code decides structure:** handles, menus, variant matrices, SEO
  lengths, prices and Shopify formats are produced in code; model output is validated and sent
  back with the errors when it doesn't fit.
- **Guardrails:** every generated text is scanned for fabricated reviews or ratings, urgency,
  medical claims, unverifiable credentials and supplier mentions before it's saved.
- See `DECISIONS.md` for every non-obvious choice.

## Exporting to Shopify

### ZIP bundle

The export step builds a ZIP with the product CSV (Shopify's current column names, or the
classic ones), images, image mapping, pages and policies as HTML, collections, menus, brand kit,
a placeholders list, a validation report and `README-IMPORT-STEPS.md`, which walks through the
import click by click.

It also holds **`<store>-theme.zip`: the complete theme as one file**. Upload it under **Online
Store → Themes → Add theme → Upload zip file** and the store has your colours, fonts, logo,
homepage and product page. It is Dawn with StoreForge's files laid over it: a homepage ordered
for selling (hero with the product photo, trust badges, benefits, featured product, FAQ,
newsletter), a product page template (trust icons under the buy button, shipping and returns
tabs, benefits, FAQ, related products) and a small hero section that shows the product's own
photo. The same files are in `theme/` if you would rather paste them into a theme you have.

### Push to Shopify (Admin API)

The push creates the product as a **draft** (with images, variants and inventory), smart
collections, hidden pages, store policies and menus. One button checks everything with a dry run
(read-only), shows the plan and asks you to confirm the store. Re-pushing updates what it
created before instead of duplicating it. A failed step can be retried on its own.

**The theme is uploaded by hand, not pushed.** Shopify only lets apps it has approved create
themes or write theme files (`themeCreate` and `themeFilesUpsert` need an exemption on top of
`write_themes`), so after a push, download the bundle and upload its theme ZIP. The API route is
still there under "Advanced" for apps that have the exemption.

#### Connect your store (Dev Dashboard app)

Shopify no longer lets you create custom apps with a permanent token inside the store admin. New
apps are made in the Dev Dashboard and sign in with a Client ID and secret:

1. Open the [Dev Dashboard](https://dev.shopify.com/dashboard) and click **Create app**. Name it
   (e.g. "StoreForge").
2. Under **Versions**, paste these into **Access scopes** and release the version:
   `read_products, write_products, read_files, write_files, read_content, write_content,
read_online_store_navigation, write_online_store_navigation, read_themes, write_themes,
write_inventory, read_legal_policies, write_legal_policies`. Without the two policy scopes,
   policies are created as hidden pages instead.
3. On the app's home page click **Install app** and pick your store. The app and the store must
   belong to the same Shopify organization.
4. Open **Settings** and copy the **Client ID** and **Client secret**.
5. In StoreForge's export step, enter your `*.myshopify.com` address, the Client ID and the
   secret (kept for this browser session only), or set `SHOPIFY_STORE_DOMAIN`,
   `SHOPIFY_CLIENT_ID` and `SHOPIFY_CLIENT_SECRET`.

StoreForge exchanges them for a 24-hour access token (the client credentials grant) and renews
it when needed. If you still have an older custom app with a `shpat_` token, the connect form
accepts that too. Secrets and tokens are never written to disk in plain text or logged: what you
type lives in an AES-256-GCM encrypted, httpOnly cookie and in server memory while a push runs.

## Known limitations

- **Shopify CSV template:** Shopify renamed its product CSV columns; the current names come from
  the Help Center's "Using CSV files" page (checked 2026-10-15) because the template file itself
  couldn't be downloaded while building this. Shopify says the classic names still import, and
  the export step offers both. If an import asks you to choose column headings, switch format.
- **API version:** `2026-10` was the newest stable Admin API version on 2026-10-15 and the push
  was written against its schema. Shopify retires versions after about a year; update
  `SHOPIFY_API_VERSION` and re-run the tests when you move.
- **The push was tested against a mock of the Admin API**, not a live store. Mutation names and
  input shapes were checked against Shopify's published schema.
- **The Dev Dashboard sign-in** follows Shopify's documented client credentials grant and is
  tested against a mock; it hasn't been run against a live store either.
- **Theme ZIP:** building it downloads Dawn (about 1 MB) from GitHub once and caches it. If the
  server can't reach GitHub the bundle still builds, with a warning and the loose theme files.
  Image settings can't be set from theme files, so the hero shows the product's main photo and
  richer imagery is added in the theme editor.
- **Public URL mode on localhost** can't work: Shopify must reach the image URLs. Deploy the app,
  use a tunnel, set `PUBLIC_IMAGE_BASE_URL`, upload images after import, or push directly.
- **Smart collections** pick up the product only if its tags or type match their rules; the push
  says when they don't.
- **Policies are templates, not legal advice.** Fill every placeholder and have counsel review.
- **Scraping:** sites behind bot protection, CAPTCHAs, logins or paywalls aren't scraped; upload
  photos and details instead.
- **Single process:** the job runner, rate limiter and token hand-off live in one Node process.
  Running several instances needs a shared queue and store.
- StoreForge doesn't verify supplier reliability, product safety, or regulatory compliance.

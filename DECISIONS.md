# Decisions and defaults

Choices made where the spec left room, or where reality differed from the spec. Newest at the bottom
of each section.

## Stack and versions

- **Next.js 16.4 (App Router, Turbopack), React 19.3, TypeScript strict, Tailwind CSS 4.** Latest
  stable at build time (2026-10-15). `cacheComponents`/`partialPrefetching` from the scaffold were
  turned off: every screen here is per-project dynamic data, so opt-in caching adds risk and no value.
- **Prisma 7.10 with the `better-sqlite3` driver adapter.** Prisma 7 requires a driver adapter and
  `prisma.config.ts`. npm's `latest` tag for `prisma` pointed at an 8.0 release candidate, so the
  last stable 7.x was pinned.
- **shadcn/ui components are vendored by hand** in `src/components/ui` (new-york style, Radix
  primitives via the `radix-ui` package). The shadcn registry was unreachable from the build
  environment; the files follow the registry versions and `components.json` is present so
  `npx shadcn add …` works later.
- **Zod 4** native `z.toJSONSchema()` produces tool input schemas (no `zod-to-json-schema`).
- **Vitest 5** for unit/integration tests; each test file gets its own temp SQLite DB + data dir.
- **ESLint 9 flat config** (`eslint-config-next` + `eslint-config-prettier`), Prettier 3.

## Database and storage

- Nested documents (inputs, analysis, brand kit, listing, content…) are JSON text columns parsed
  through the Zod schemas on read. Assets, jobs, AI calls, exports and the scrape cache are tables.
- Default DB path `./data/storeforge.db`; files under `./data/projects/<projectId>/` and ZIPs under
  `./data/exports/`. `npm run dev|build|start` run `scripts/prepare-db.mjs` first, which creates
  the folders and applies migrations, so `npm install && npm run dev` works with no `.env`.
- Data retention defaults to 30 days (`DATA_RETENTION_DAYS`); cleanup runs at startup and daily.

## Jobs

- One job per project runs at a time (max 3 concurrently overall) so writes to a project's JSON
  columns stay ordered. Enqueueing a job type that is already queued/running returns the existing
  job (idempotent POSTs).
- Jobs interrupted by a restart are re-queued on startup (via `instrumentation.ts`); after 3
  attempts they fail with a "retry this step" message.

## Shopify API version

- Default `SHOPIFY_API_VERSION=2026-10` (the spec's example was `2025-07`). Shopify releases
  quarterly; on 2026-10-15 the docs list `2026-10` as the newest stable version (`2027-01` is a
  release candidate). Configurable through the env var.

## Scraping (M3)

- **SSRF guard**: http/https only, no credentials, blocks localhost/.local/.internal names and every non-unicast range (loopback, RFC1918, link-local incl. 169.254.169.254, CGNAT incl. 100.100.100.200, ULA incl. fd00:ec2::254, IPv4-mapped). Checked before each request, on every redirect hop, and again at socket connect time (guarded DNS lookup) to defeat DNS rebinding. The headless browser routes every sub-request through the same check and re-checks the redirect chain.
- **`SCRAPE_ALLOWLIST`** (comma-separated `host:port`) is the only way to fetch a private address. It exists so tests and the local verification run can scrape the fixture site on `127.0.0.1`. Leave it empty in normal use.
- **Robots.txt**: user-agent token `StoreForgeBot`; disallowed pages are not fetched (warning `robots_disallowed`). 4xx/missing robots → allowed; 5xx → treated as disallow (RFC 9309).
- **Walls**: CAPTCHA / anti-bot / login pages produce a warning and empty product data; nothing is solved or bypassed.
- **Field priority**: JSON-LD → microdata → OpenGraph → DOM. So JSON-LD `material` wins over a spec-table row.
- **Browser**: Playwright Chromium, launched from `CHROMIUM_PATH` when set (useful where the Playwright-managed browser revision is unavailable), otherwise Playwright's default. If no browser is installed the scraper degrades with a `browser_unavailable` warning.
- **Images**: only the primary URL's images are downloaded (competitor URLs are for positioning only). Max 10 scraped images, all flagged `third_party_source`.

## Images (M4)

- **Perceptual hash**: 64-bit DCT pHash computed after smoothing at 128px (blur σ=2), duplicates at Hamming ≤ 6 as the spec requires. A plain 9×8 dHash put two genuinely different angles of the same product on the same backdrop only 5 bits apart, which would have discarded real gallery shots. On the fixtures, re-encoded/resized copies (300–1000px, JPEG q40–85, WebP q50) stayed ≤ 6 bits and different shots ≥ 30 bits apart.
- **Duplicate winner**: highest pixel count; ties go to uploads over scraped images, then earlier position.
- **Quality score** (0–100): 35% resolution (short side 300→1600px), 35% sharpness (variance of the 4-neighbour Laplacian at 512px), 20% exposure (mean luma / clipped shadows; bright white backgrounds are not penalised), 10% aspect ratio; minus 35 for a watermark, 15 for text overlay, 40 for "product not visible" (vision flags). Images under 30 are set aside automatically, but never so that fewer than 3 remain.
- **Processing**: EXIF auto-rotate → flatten transparency on the canvas colour → trim uniform borders (skipped if it would remove more than 60% of a side) → fit within 2048px (never upscale) → optional square canvas with an 8% margin on white or the brand background → WebP q85 + JPEG q85 (mozjpeg). sharp writes no metadata unless asked, so EXIF/GPS/XMP are stripped (tested).
- **Ordering**: a hero you pick by hand stays first; otherwise vision roles order the gallery hero → angle → lifestyle → detail → infographic, then quality. Watermarked/text-overlay images are never the hero when a clean image exists.
- **Background removal**: remove.bg or Photoroom via `REMOVE_BG_PROVIDER`/`REMOVE_BG_API_KEY`; the toggle is disabled when unconfigured.
- Processed file names include a content digest, which doubles as the browser cache-buster. Export names (`<handle>-<position>.webp`) are assigned when the bundle is built.

## AI layer (M5)

- **Structured output**: one tool per task whose `input_schema` is generated from the Zod schema (`z.toJSONSchema`, input side). Current Claude models reject forced `tool_choice` ("any"/"tool"), so the tool is offered with `tool_choice: auto` (+ `disable_parallel_tool_use`) and the system prompt says to call it; a reply without the call counts as a failed attempt. Output is validated with Zod plus task-specific checks (guardrails, lengths); failures are sent back as an `is_error` tool_result, max 2 retries, then a user-visible error.
- **Streaming**: requests use `messages.stream(...).finalMessage()` so long generations never hit HTTP timeouts.
- **Effort**: `output_config.effort` = medium for generation, low for alt text and the scrape fallback.
- **Refusals** (`stop_reason: "refusal"`) stop immediately with a clear message; they aren't retried. No server-side refusal fallback is configured (it is a beta, and the categories it retries don't apply to store copy).
- **Fixture mode** (`AI_MODE=fixture`): each task has a deterministic generator built from the project's real inputs, so tests and offline demos exercise the full pipeline. The scrape fallback reports nothing in fixture mode rather than invent page data.
- **Logging**: every call (live or fixture) writes an `AiCall` row with tokens, latency, attempts and error; shown on `/admin/runs` in dev.
- **Guardrails** are deterministic regexes (`src/lib/guardrails`) for fake reviews/ratings, urgency, medical claims, unverifiable superlatives, credentials and supplier mentions. They run on AI output (violations trigger a retry) and on source text as rule-based risk flags. Rule flags are kept even if the AI disagrees; AI flags duplicating a rule's category+severity are dropped. Risk acknowledgements survive re-runs (stable ids) and don't mark downstream steps stale.
- **Prompt injection**: scraped text and merchant notes are wrapped in `<source>` tags and every prompt says to treat them as data.
- **Vision**: up to 8 images per call, downscaled to 1568px JPEG. Images added after the analysis get alt text from a lighter `describeImages` call during image processing.

## Brand kit (M6)

- **Two jobs**: `brand_names` (6 candidates) and `brand_details` (tagline, voice, palette, fonts, logo for one name), both started from `POST /api/projects/:id/brand` with `{action: "names" | "details", name?}`. The pipeline runs names (if none) then details for the selected name, the merchant's own name from Step 1, or the first candidate. A merchant-supplied brand name is listed first and used by default.
- **Name checks** run in code on every candidate: length (≤ 14 preferred), digits/symbols, a pronounceability heuristic (vowel ratio ≥ 20%, no 4-consonant clusters, no triple letters), watched trademarks, and similarity to the brand on the source page. Failing candidates are sent back to the model. Domain suggestions are normalized to `name.tld` and are never described as available; the UI links to ICANN's registration lookup labelled "Check availability" and says it wasn't checked.
- **Contrast** is enforced in code after generation, not trusted from the model: text vs background and surface, and the button label (background colour) on primary, all ≥ 4.5:1. Colours are adjusted by shifting HSL lightness (hue kept); the background is never changed. Accent on background is an advisory 3:1 check. Merchants can edit freely; failing required checks are shown live and will block export (M11 pre-flight).
- **Fonts**: a table of Google Fonts families whose Shopify `font_picker` handles were verified on shopify.dev (e.g. `playfair_display_n4`, and the irregular `ebgaramond_n4`). Anything not in the table is marked "requires a theme upload" with a named library fallback, rather than guessing a handle. The prompt lists only verified families.
- **Logo**: the name is set in the heading font and converted to SVG outlines with opentype.js, laid out glyph by glyph with pair kerning (opentype.js's shaping throws on some GSUB formats used by popular fonts, e.g. Karla, DM Sans, Rubik). The TTF comes from the Google Fonts CSS API (which serves TrueType to clients that don't ask for WOFF2) and is cached under `data/cache/fonts`. Colour: primary if it reaches 3:1 on the background, else the text colour. PNG: 1200px wide, transparent, via sharp. Offline or with `FONT_DOWNLOADS=off`, the SVG falls back to live `<text>` with a generic stack and the UI says so.
- **Edits** (PATCH): fonts are re-resolved server-side, hex colours normalized, and the logo redrawn when the name, heading font or palette changes. Logo SVG/paths sent by the client are ignored. The logo route serves the SVG with a restrictive CSP.

## Product listing (M7)

- **Originality check uses max(containment, Jaccard) on 5-word shingles.** Jaccard alone under-reports when our section is short and copies a slice of a long source page; containment (share of our shingles found in the source) catches that. Each description section (split on `h2`/`h3`) is scored separately against the whole source text; anything above 20% is rewritten once by the model with the overlap as context, re-scored, and the result recorded as a finding the merchant sees.
- **Tables are excluded from the similarity score.** Spec tables (material, dimensions, weight) are facts that should match the source; counting them would force pointless rewrites of numbers.
- **Pricing priority is target price, then cost ÷ (1 − margin), then market price.** Default margin is 60%. Only the cost-plus-margin result is charm-rounded up to the next `.99`; a target price or market price is used as given. Every suggestion shows its arithmetic so the merchant can check it. Market price is the median of reference stores, falling back to the price on the source page.
- **Compare-at prices only come from a regular price the merchant enters.** We never invent a "was" price; the toggle is off by default and shows a reference-pricing warning (FTC 16 CFR 233, EU Omnibus Directive, UK CMA guidance).
- **Variants are built in code, not by the model.** The model proposes options and values; `buildMatrix` builds the cartesian product (capped at 2,048, warning above 100), generates SKUs from a brand/type prefix, and preserves edits to existing combinations when options change. `validateVariants` runs in the UI and again at export.
- **SEO lengths are enforced in code** (title 60, meta description 155, handle 60, alt text 125) after the model answers, so a long answer is truncated at a word boundary instead of failing the step.
- **Field-level AI actions** (regenerate, make shorter, change tone) go through one `regenerate` job type. The job runner allows one job of a type per project at a time, so double-clicks are idempotent. Rewrites must keep every `[CONFIRM: …]` marker and pass the guardrail scan or they retry.
- **Dev note:** a stale Turbopack cache in `.next/dev` can put the dev server into a reload loop; `rm -rf .next/dev` and restart fixes it.

## Store content (M8)

- **The model writes words; code decides structure.** Page handles, policy URLs (`/policies/shipping-policy` etc.), the "All Products" collection (handle `all`), the main and footer menus, the hero button link (`/products/<handle>`), store name and currency are built in `src/lib/content/structure.ts`. Menus are rebuilt from the saved pages and collections on every save, so a link can never point at a page that doesn't exist. Rename menu items in Shopify.
- **Social proof is always a fixed placeholder.** The model only writes the section heading; the note is a constant ("Add real customer reviews here once you have them…"), restored on every save even if the client sends something else.
- **Policies are templates with `[BRACKETED PLACEHOLDERS]`.** The "not legal advice; have counsel review" notice is shown in the app only. Generated page text containing a legal-advice disclaimer is sent back to the model. Placeholders are listed with where they appear; "Fill everywhere" replaces one across all content (escaped in HTML). Pre-flight accepts either no placeholders left or the merchant's acknowledgement.
- **Validation fed back to the model:** all seven homepage section types, 8–10 FAQ items, all seven required pages, no "all" collection from the model, no other brands, and the guardrail scan. Payment providers and carriers aren't named in copy (prompted), because brand checks would otherwise reject "Apple Pay".
- **Field rewrites** (`content_page`): `pages.<handle>`, `announcementBar`, `hero.headline`, `hero.subheadline`. Rewrites must keep every placeholder.
- **Storefront preview** is a React mock styled with the brand palette and Google Fonts, labelled as an approximation. It uses CSS container queries, so the Mobile toggle (390 px frame) shows the real mobile layout rather than a scaled desktop.
- **"Generate everything"** now ends with the content stage, and a project is "ready" only when analysis, brand, listing, images and content are all ready.

## Export bundle (M9)

- **Two CSV header sets, both single constants with tests** (`src/lib/export/csv-format.ts`). Shopify's Help Center ("Using CSV files", checked 2026-10-15) now documents renamed columns ("URL handle", "Description", "Price", "Barcodes", "Option1 LinkedTo"…) and says older names stay backward compatible. The spec's column list is the classic template. The current names are the default; the classic set is one click away in the export step for importers that ask to "choose column headings". The template file itself (`product_template.csv`) couldn't be downloaded from this environment (blocked by the network proxy and robots.txt), so the current names come from the Help Center table, and Option2/Option3 names follow its Option1 pattern. Market-specific, Google Shopping and metafield columns are left out because their names depend on the store.
- **Row layout:** one row per variant; the first carries product fields, option names and image 1; images 2…n follow as rows with only the handle and image columns. Booleans are `TRUE`/`FALSE`, prices plain decimals, weights whole grams, files UTF-8 without a BOM, cells quoted per RFC 4180.
- **The validator re-parses the written CSV with Papa Parse** (not the builder's own data) and checks header equality, cell counts, handle contiguity and validity, option name/value alignment and duplicate combinations, decimal prices above 0, compare-at above price, unique SKUs, boolean/enum values, contiguous image positions with public URLs, and description size and unsafe tags. Results go to `validation-report.json` and the export screen.
- **Images:** "Upload images after import" (default) leaves image columns empty and ships `image-mapping.csv`. "Public URL mode" links to `PUBLIC_IMAGE_BASE_URL/<file>` when set; otherwise to `/api/public/<exportId>/<file>?token=…`, which serves only that export's images, compares the random token in constant time and returns 410 after 24 hours. Localhost URLs produce a warning in the UI, the report and the README. Files are named `<handle>-<position>.webp`.
- **Dawn theme files are checked against Dawn's own schemas.** Section, block and theme-setting definitions from Dawn 16.0.0 are vendored as compact JSON (`src/lib/export/dawn/`, with Dawn's licence). The validator checks every setting id, select option, range (min/max/step), colour scheme, block type and limit, rich-text shape and font handle. It caught that Dawn's own preset uses `animations_hover_elements: "none"`, which isn't in its schema; we write `"default"`.
- **No reviews section in the theme.** The social-proof placeholder is a note for the merchant, so it isn't exported as customer-facing text; the README says to add a reviews app once real reviews exist.
- **Colour schemes:** scheme 1 = page, 2 = surface, 3 = primary band, 4 = inverse, 5 = accent. Button labels use whichever of background/text contrasts more with the button colour.
- **Exports are snapshots** stored under the project's data folder, so the retention cleanup removes them with the project.

## Shopify push (M10)

- **Mutations were checked against the Admin API schema (2026-10) before writing** with Shopify's schema and docs search tools: `productSet` (current recommended way to create a product with options, variants and files in one call), `stagedUploadsCreate`, `inventorySetQuantities`, `collectionCreate`/`collectionUpdate` with `ruleSet`, `pageCreate`/`pageUpdate`, `shopPolicyUpdate`, `menuCreate`/`menuUpdate`, `themeCreate`, `themeFilesUpsert`. Since 2026-04 `inventorySetQuantities` requires an `@idempotent(key:)` directive and an explicit `changeFromQuantity` (we pass `null`, because StoreForge sets the starting quantity), so both are sent.
- **Steps run in order and keep going after a failure.** Each step's result (status, detail, Shopify's `userErrors`) is saved after it runs, so the table is live and a failed step can be retried alone. Retrying the product re-runs the image upload it depends on; inventory needs a product.
- **Idempotency:** every created GID (product, media per image, collections, pages, policies, menus, theme) is stored on one `ExportRecord` per project and store. A re-push looks each one up and updates it; a deleted resource is recreated. Images already on the product aren't uploaded again.
- **We never overwrite what we didn't create.** If a product with the same handle exists and isn't in the record, the product step fails with an explanation. Existing pages and collections with our handles are kept unchanged and linked from the menus. Menus `main-menu` and `footer` are the exception: their items are replaced (the dry run says so).
- **Nothing goes live by accident:** the product is created as `DRAFT` and later pushes leave its status alone; pages are created hidden. Shop policies have no draft state, so the dry run and the results say they're public once saved.
- **Policies need two scopes the spec's list doesn't include** (`read_legal_policies`, `write_legal_policies`). If the token lacks them, policies are saved as hidden pages instead (the spec's fallback) and the footer links to those pages.
- **Menu links:** pages, collections and policies link by resource ID when known; "All Products" is an `HTTP` item to `/collections/all` (that collection is built into Shopify, so it isn't created); Home and Search use `FRONTPAGE` and `SEARCH`.
- **Smart collections can't have products added by hand,** so the product joins through the rules. The push checks the rules against the listing and says when the product won't match.
- **Theme (opt-in):** files go into an unpublished theme the merchant picks from the dry run, or into a new unpublished copy of Dawn installed with `themeCreate` from `SHOPIFY_THEME_SOURCE_URL` (default: Dawn v16.0.0's GitHub archive). The push refuses any theme whose role is `MAIN`. Whether Shopify accepts the GitHub archive layout (one top-level folder) couldn't be tested here; if install fails, the error says to duplicate Dawn and pick that copy.
- **Throttling:** the client reads `extensions.cost.throttleStatus`, waits for the missing points (`(requested − available) / restoreRate`) on `THROTTLED`, paces itself when fewer than 100 points remain, and retries 429/5xx/network errors with jittered backoff. Requests time out after 30 s. 401/402/403/404/423 and `ACCESS_DENIED` become specific messages (bad token, frozen store, missing scope…).
- **Tokens:** a token typed into the app is checked with a `shop` query, then sealed with AES-256-GCM into an httpOnly, SameSite=Strict cookie (8 hours; key from `SESSION_SECRET`, or random per process). The push job gets it through an in-memory hand-off keyed by project and store; job rows store only the options and the domain, so a restart mid-push asks for the token again unless env credentials cover that store. Store addresses must be `*.myshopify.com`, so a typed domain can't point the server elsewhere. The logger redacts token-like keys and errors never include the token.
- **Dry-run** sends only read queries (shop, location, unpublished themes, lookups) and lists every planned operation; the "Push" button needs a successful dry run for the connected store and opens a confirmation dialog showing the store address and that plan.
- **Tests** run the push against an in-memory mock of the Admin API (`tests/support/shopify-mock.ts`) through an injected `fetch`: dry-run makes no mutations, a live push creates a draft with images, variant images, inventory, collections, hidden pages, policies and menus, a second push duplicates nothing, conflicts and missing scopes are handled, `userErrors` fail one step and a retry fixes it, and the live theme is never written.

## Pre-flight, completion and next steps (M11)

- **One pre-flight definition** (`src/lib/export/preflight.ts`, pure) runs on the server for the project view and again in the push route. Items: required fields, at least 3 images, alt text on every image (≤ 125 characters), SEO lengths (title 60, meta description 155, handle 60), WCAG AA palette, no unacknowledged blocking risk flags, policy placeholders filled or acknowledged, price above cost, a valid variant matrix, unique handles, and `[CONFIRM]` markers left in the description.
- **Failures block a live Shopify push** (button disabled and the route returns 422 naming the failed items); dry runs and the ZIP download stay available, because the merchant may want to fix things inside Shopify.
- **Warnings don't block:** no cost entered (margin can't be checked), `[CONFIRM]` markers, and another StoreForge project using the same product handle (fine for different stores, a clash for the same one).
- **Completion screen** appears once a bundle exists or a push created the product. It shows the checklist as badges and a "Next steps in Shopify" list tailored to the path: bundle (import CSV, paste pages, apply theme files) or push (review the draft, publish hidden pages and collections, preview the unpublished theme). Both cover theme, domain, payments, shipping profiles, taxes, legal review, a test order and removing the password; after a push each step links to that page of the store's admin.
- **The "doesn't verify supplier reliability, product safety, or regulatory compliance" disclaimer** sits in the export step above the export options, and is repeated at the end of the bundle README.

## End-to-end tests, docs and cleanup (M12)

- **E2E against a production build**: Playwright runs `next build && next start` in fixture AI
  mode with a throwaway database and data folder in the OS temp directory. A dev server with its
  data inside the project kept full-reloading the page whenever the watcher saw SQLite writes,
  and a production build is also what merchants run.
- **What it covers**: the fixture URL goes through the real UI (the home page's "Build my store") to a
  downloaded ZIP with every Section 8 file, a CSV that re-validates and valid Dawn JSON; three
  photos and no URL give a store with `[CONFIRM]` markers; every step at 375/768/1440 px with no
  sideways scroll; and keyboard-only project creation and step navigation.
- **No invented prices**: a photos-only product with no cost, target or market price keeps a
  price of 0, so the pre-flight's "Required fields" now fails on a missing price and the bundle's
  validation report flags it. The e2e test enters a price the way a merchant would.
- **Generated-output lint**: a unit test runs the full fixture pipeline for a URL project and a
  photos-only project, builds both bundles, and scans the listing, brand kit, content and every
  text file in the ZIPs with the guardrail checker. The "#1" claim pattern no longer matches
  Markdown headings like `## 1. Import the product`.

## Fewer steps, Dev Dashboard sign-in and an uploadable theme (2026-12-29)

- **Connect with a Client ID and secret.** Shopify stopped letting merchants create custom apps
  with a permanent `shpat_` token in the store admin; new apps come from the Dev Dashboard and
  use the client credentials grant (`POST /admin/oauth/access_token`, 24-hour token). The
  connect form asks for those, `src/lib/shopify/oauth.ts` does the exchange, the sealed cookie
  never outlives the token, and env-configured credentials renew themselves in memory. Old
  `shpat_` tokens still work.
- **The theme ships as a ZIP to upload.** `themeCreate` and `themeFilesUpsert` need an exemption
  from Shopify on top of `write_themes`, so the API theme step fails for ordinary merchants. The
  bundle now contains `<store>-theme.zip` (Dawn with our files laid over it, built by
  `src/lib/export/theme-zip.ts`), which Shopify's "Upload zip file" accepts. The API route moved
  behind "Advanced" and is off by default; its failure message points at the ZIP.
- **Product page template and a hero that shows the product.** `templates/product.json` adds
  trust icons under the buy button, shipping and returns tabs from the FAQ, benefits, FAQ and
  related products. `image_picker` settings can't be set from theme files, so Dawn's image
  banner exported as an empty grey box; `sections/storeforge-hero.liquid` takes a product
  setting and shows its featured photo instead. The generated theme passes Shopify's Theme
  Check over real Dawn 16.0.0 with no offenses in our files.
- **Homepage order for selling:** hero, trust badges, benefits, featured product, brand story,
  FAQ, newsletter. Prompts ask for outcome-led headlines, benefit-first bullets and
  objection-handling FAQs, still under the same honesty guardrails.
- **Store details once.** The 28 or so `[PLACEHOLDERS]` across pages and policies mostly repeat
  ten facts. One form on the export step (`StoreDetails` in the project inputs) fills them
  everywhere, survives regeneration, and is passed to the model as confirmed facts. "Use common
  terms" offers 1–2 day processing, 5–8 day delivery and 30-day returns as an explicit choice,
  never a silent default.
- **Build from the home page.** `POST /api/projects` accepts a link plus the rights confirmation
  and starts the pipeline; the wizard shows one progress panel and opens the export step when
  the build ends. Project names default to "Store from <host>". The push is one button: it runs
  the dry run itself and then asks for confirmation.
- **The app's default model is unchanged** (`ANTHROPIC_MODEL`), because a more capable model
  costs more per store; set the variable to change it.

## Blocked sites, screenshots and AI without a key (2026-12-29)

- **Why a link failed:** Alibaba answered a plain request with its human-check page. The reader
  marked the page blocked and skipped the browser step, and the Mac had no Playwright browser
  anyway.
- **Pages are requested like a browser.** An unknown bot name is turned away by most shops, and
  each page is opened once because the merchant pasted its link. robots.txt is still fetched and
  obeyed under StoreForge's own name.
- **A wall is a reason to open a browser.** The browser step now also runs after an anti-bot or
  CAPTCHA response, prefers a full browser already on the computer, and waits up to 12 seconds
  for an automatic check to clear. Nothing that needs a person is solved or bypassed.
- **Screenshot route.** When nothing can be read, the build panel asks for a screenshot (click,
  drop or paste). `src/lib/pipeline/screenshot.ts` has the AI read the details and locate the
  product photo, crops it with sharp, stores the result as a `screenshot` extraction that
  survives re-reads, and the pipeline restarts. Without AI the screenshot is kept as the photo.
- **`AI_MODE=claude-code`.** `claude -p --output-format json --json-schema` returns schema-shaped
  output and, signed in with a Claude plan, draws on the plan instead of an API bill (checked
  against Anthropic's docs on 2026-12-29). Images go over as temp files read with the Read tool,
  the only tool allowed. `ANTHROPIC_API_KEY` is removed from the child's environment so the call
  can never be billed to a key by accident.
- **Cleaner screens.** Flatter cards, Step 1's optional context folded away, one failure panel
  instead of a toast plus an alert plus the whole form, and the domain caveat said once.

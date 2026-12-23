# wardrobe-assistants.ch

Landing page for a Swiss wardrobe crew. Built with Next.js 16 (App Router) and Tailwind v4. Deployed as a fully static export to bunny.net Storage + Pull Zone.

## Stack

- **npm workspaces** monorepo (`apps/*`, `packages/*`)
- **Next.js 16** (`output: "export"`) with React 19 and the React Compiler
- **Tailwind CSS v4** via `@tailwindcss/postcss`
- **Vitest** + Testing Library (happy-dom) — verify gate in CI
- **Biome** for linting and formatting
- **TypeScript**
- Static deploy to **bunny.net Storage Zone** (origin) + **Pull Zone** (edge) via GitHub Actions

## Getting started

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

### Admin app

```bash
npm install
npm run db:reset:admin    # creates apps/admin/dev.db + seeds admin@localhost / dev-only-not-secure
npm run dev:admin         # starts http://localhost:3000 (stop the homepage dev server first — both bind 3000)
```

`db:reset:admin` is dev-only — it refuses to run when `NODE_ENV=production`, and `apps/admin/.env.local` is auto-generated on first run from `apps/admin/.env.example`.

## Admin PWA — installing for push notifications

The admin app at `admin.wardrobe-assistants.ch` is an installable PWA. **Installing it is a hard prerequisite for receiving push notifications on iOS** — Safari only delivers Web Push to apps that have been added to the home screen and launched in standalone mode. On Android and desktop, install is optional but recommended (push works in-browser too).

### iOS / iPadOS (Safari only)

Chrome and Firefox on iOS cannot install PWAs — they share the WebKit engine but do not expose the install flow. You must use Safari.

1. Open `https://admin.wardrobe-assistants.ch` in **Safari**.
2. Sign in.
3. Tap the **Share** button (square with an up-arrow, in the bottom toolbar on iPhone, top-right on iPad).
4. Scroll the share sheet and tap **Add to Home Screen**.
5. Confirm the name (default "Admin") and tap **Add**.
6. Close Safari. **Launch the app from its new home-screen icon** — it must run standalone (no Safari chrome) for push to work.
7. The app will prompt for **Notifications permission** on first launch in standalone mode. Tap **Allow**. If you miss the prompt, you can grant it later from the in-app notification settings or from iOS Settings → Notifications → Admin.

If you tap "Allow" while still in Safari (before adding to home screen), iOS records a per-site decision that does **not** carry over to the installed PWA. You will need to install first, then grant from the standalone app.

### Android (Chrome / Edge / Firefox)

Chrome and Edge show an automatic "Install app" prompt on first visit. If you dismiss it, you can re-trigger via the browser menu → **Install app** (Chrome/Edge) or **Install** (Firefox). After install, launch from the home-screen icon and grant push permission when prompted.

### Desktop (Chrome / Edge / Safari 17+ on macOS)

Chrome and Edge show an install icon in the address bar (a monitor with a down-arrow). Safari on macOS Sonoma+ exposes the same flow via **File → Add to Dock**. Once installed, the app runs in its own window and can receive push notifications even when the browser is closed.

### Notifications

Push and email both fire for every notifying trigger — push for immediacy, email for durability. If push fails to deliver (permission revoked, subscription expired, browser uninstalled the SW), email still arrives. There is no offline mode — closing the app or losing connectivity means no in-app data, only the OS-level push banner.

## Scripts (root)

- `npm run dev` — start the homepage dev server
- `npm run dev:admin` — start the admin dev server (Next.js, port 3000)
- `npm run db:reset:admin` — wipe + remigrate + reseed `apps/admin/dev.db` (dev only)
- `npm run build` — production build (static export to `apps/homepage/out/`). Fetches the `/booking-request` service catalog from the prod admin (`NEXT_PUBLIC_ADMIN_ORIGIN` overrides) and **fails** if it can't; set `HOMEPAGE_ALLOW_EMPTY_CATALOG=1` to build offline with an empty catalog. `next dev` just logs the error and renders the empty-catalog fallback. The build script deletes `.next/cache/fetch-cache` first so a cached catalog response from an earlier build can't mask an outage or stale data; don't persist `.next/cache` in CI.
- `npm run typecheck` — workspace-wide TypeScript check
- `npm test` — run Vitest across the workspace
- `npm run test:watch` — Vitest in watch mode
- `npm run lint` — `biome check`
- `npm run format` — `biome format --write`
- `npm run verify` — quality gate: `lint && typecheck && test`. Run before any commit.
- `npm run verify:tf` — Terraform gate: `tofu fmt -check && tofu validate` (requires `tofu init` first; only relevant when `infra/terraform/**` changed)
- `npm run smoke:public` — post-deploy smokes against prod (admin public paths + non-empty `/booking-request` catalog). The catalog check also runs offline against a built page: `HOMEPAGE_HTML_FILE=apps/homepage/out/booking-request/index.html scripts/smoke/homepage-catalog-non-empty.sh`
- `npm run lighthouse:homepage` / `npm run lighthouse:services` — headless Lighthouse audit (see [Performance auditing](#performance-auditing))

Scripts are mirrored as workspace scripts in `apps/homepage/`; run them directly with `npm -w @wardrobe-assistants/homepage run <script>`.

## Project layout

- `apps/homepage/` — Next.js homepage (App Router), the public-facing landing site. Deploys via `build-homepage` to `wardrobe-assistants.ch` / `www.wardrobe-assistants.ch`.
  - `src/app/` — routes (`/`, `/services`, `/impressum`, `/datenschutz`), `layout.tsx`, `sitemap.ts`, `robots.ts`, `site-config.ts`
  - `src/components/` — shared React components. Icons are inlined as SVG in [`icons.tsx`](apps/homepage/src/components/icons.tsx) (no `lucide-react` runtime in the homepage bundle); the file's header comment documents how to add a new one.
  - `public/` — static assets
- `apps/admin/` — Next.js admin app (App Router) with Better Auth (email/password + TOTP). Deploys via `build-admin` as a Docker image to a bunny.net Magic Container at `admin.wardrobe-assistants.ch`.
  - `src/app/` — routes (`/login`, `/(dashboard)/*`)
  - `src/lib/` — cross-cutting infra: `auth.ts`, `db.ts`, `email.ts`, `env.ts`, `permissions.ts`, `utils.ts`
  - `src/components/` — cross-feature React; shadcn/ui primitives in `src/components/ui/`
  - `src/hooks/` — cross-feature React hooks (e.g. `use-has-permission.ts`)
  - `src/features/<f>/` — feature-vertical slices (populated by iter-15+)
  - Shared schema lives in `packages/db/src/schema/{auth,users,…}.ts`, re-exported by `packages/db/src/schema.ts`.
- `kb/admin-architecture/` — architectural rules + decision log for the admin app. Read [`kb/admin-architecture/overview.md`](kb/admin-architecture/overview.md) before non-trivial work in `apps/admin/`.
- `packages/db/` — shared libSQL/Drizzle schema and client used by `apps/admin/`
- `tests/setup.ts` — Vitest shared setup (`@testing-library/jest-dom` matchers)
- `vitest.config.ts` — root Vitest workspace config
- `kb/` — internal knowledgebase (iteration plans, notes); markdown with YAML frontmatter, queryable via the `hyalo` CLI
- `wardrobe-assistants.pen` — design source of truth (Pencil); see `AGENTS.md`
- `infra/terraform/` — OpenTofu config managing the bunny.net account (DNS, pull zones, storage zones, container app, image registry, libSQL database). See [Infrastructure (OpenTofu)](#infrastructure-opentofu) below.
- `.github/workflows/deploy.yml` — verify gate (typecheck + tests) followed by static deploy to bunny.net

## Deployment

Pushes to `main` first run `verify` (typecheck + Vitest + both Next builds). Only on green do the deploy jobs run:

- `build-homepage` — builds the static export, uploads `apps/homepage/out/` to the bunny Storage Zone, and purges the Pull Zone. Public origin: `wardrobe-assistants.ch` / `www.wardrobe-assistants.ch`. If the admin's `/api/public/services` is unreachable or returns a bad response, the build fails before upload and the previous homepage stays live (the `verify` job's homepage build fails the same way on PRs). Re-run once the admin is healthy.
- `build-admin` — builds the admin Next.js app as a Docker image, pushes to bunny's container registry, and rolls the Magic Container deployment. Public origin: `admin.wardrobe-assistants.ch`.

Markdown, design source, and `.claude/` changes are skipped from the deploy steps via paths-filter (verify still runs).

The two-origin split is deliberate: an XSS on the public homepage cannot read admin session cookies because they live on a different origin.

Required CI secrets:

- `secrets.GITHUB_TOKEN` — provided automatically
- `secrets.BUNNY_DEPLOY_KEY` — scoped bunny API key: purge the homepage pull zone, update the admin app
- `secrets.BUNNY_TOFU_READ_KEY` — scoped, read-only bunny API key, OpenTofu workflows only
- `secrets.BUNNY_STORAGE_ZONE_NAME`, `secrets.BUNNY_STORAGE_PASSWORD`, `secrets.BUNNY_PULL_ZONE_ID` — homepage upload
- `secrets.BUNNY_REGISTRY`, `secrets.BUNNY_REGISTRY_USERNAME`, `secrets.BUNNY_REGISTRY_PASSWORD` — admin Docker push
- `secrets.DATABASE_URL`, `secrets.DATABASE_AUTH_TOKEN_FULL`, `secrets.BETTER_AUTH_SECRET`, `secrets.RESEND_API_KEY` — admin runtime

Required CI variables:

- `vars.ADMIN_APP_ID` — bunny Magic Container app id used in the registry tag and the deploy POST

The infrastructure-provisioning playbook (Storage Zones, Pull Zones, Magic Container, DNS, TLS, decommission of the legacy container) lives in [`kb/runbook-go-live.md`](kb/runbook-go-live.md). Pre-cutover state snapshot: [`kb/runbook-go-live-pre-state.json`](kb/runbook-go-live-pre-state.json).

## Infrastructure (OpenTofu)

The bunny.net account backing this site is managed declaratively from `infra/terraform/`. 18 resources are imported and tracked: DNS zone + 7 records, 2 storage zones (`wardrobe-assistants-ch-homepage`, `wardrobe-assistants-terraform-state`), 2 pull zones + 3 hostnames, the admin Magic Container app + image registry, and the `wa-admin-prod` libSQL database.

State lives in the bunny `wardrobe-assistants-terraform-state` storage zone via OpenTofu's `http` backend; bunny returns HTTP 201 on PUT (vs. the 200 the backend expects), so every command runs with `-lock=false`. Single-operator project — safe.

### Your role

Apply runs on **your laptop**, not in CI. CI only plans and reports drift. The flow is:

1. Edit `infra/terraform/*.tf`, open a PR. CI runs `tofu plan` and posts the diff as a PR comment (once iter-12 lands).
2. Review the plan. If it's what you want, merge.
3. Pull `main` locally, `cd infra/terraform`, run `tofu apply -lock=false`. **You** are the gate that turns a merged config diff into a live change.
4. The scheduled drift-check (also iter-12) opens an issue if anyone edits config from the bunny dashboard out-of-band.

Until iter-12 ships, every step above is purely manual.

### Local setup (one-time)

```bash
brew install opentofu                                                  # 1.9+
cd infra/terraform
TF_VAR_bunny_api_key="$BUNNY_API_KEY" tofu init \
  -backend-config=<(printf 'headers = { AccessKey = "%s" }\n' "$TERRAFORM_STATE_STORAGE_KEY")
```

`BUNNY_API_KEY` and `TERRAFORM_STATE_STORAGE_KEY` come from `.env.local` (gitignored). The full per-shell init recipe is in [`kb/iac-runbook.md`](kb/iac-runbook.md) — that's the canonical operations doc.

### Day-to-day commands

```bash
# Verify TF (fmt check + validate, no live calls)
npm run verify:tf

# See what would change
TF_VAR_bunny_api_key="$BUNNY_API_KEY" tofu plan -lock=false -detailed-exitcode
# exit 0 = no drift. exit 2 = drift; review and act.

# Apply (only after a clean plan)
TF_VAR_bunny_api_key="$BUNNY_API_KEY" tofu apply -lock=false
```

### Safety belts

- `prevent_destroy = true` on **every** managed resource — DNS zone + 7 records, both storage zones, both pull zones, all 3 hostnames, container app + image registry, database. A `tofu destroy` (or stray `terraform destroy` in the wrong directory) hard-fails without a deliberate `lifecycle` edit in the same PR.
- `ignore_changes = [container]` on the admin app — env vars + image tag are owned by the deploy pipeline, never enter state.
- `ignore_changes = all` on the Resend-managed DNS records (DKIM, legacy `send` SPF and MX); DMARC and the Forge `mail` CNAME are tofu-managed.
- Snapshot of the live config at iter-11 lives in [`kb/bunny-snapshot-2026-05-07/`](kb/bunny-snapshot-2026-05-07/) as a manual rebuild reference if state is ever lost.

### Disaster recovery

If the state file is lost, every resource has documented import commands in [`kb/iac-runbook.md`](kb/iac-runbook.md) under "Re-importing resources." Database snapshots are bunny-built-in: `hoppy db versions` lists them, `hoppy db restore` rolls back.

## Admin theme

The admin app uses a shadcn-style design-token system anchored on a bordeaux primary (chosen in iter-32 via [TweakCN](https://tweakcn.com)). The full palette lives in `apps/admin/src/app/globals.css` as two blocks of OKLCH CSS variables: `:root` (light mode) and `.dark` (dark mode). Tokens follow the shadcn theming contract — see [`https://ui.shadcn.com/docs/theming`](https://ui.shadcn.com/docs/theming) for the catalog. The brand identity is pinned in [`kb/admin-architecture/design-system/tokens.md`](kb/admin-architecture/design-system/tokens.md).

To change the theme:

1. Open [TweakCN](https://tweakcn.com) and either start from the pinned bordeaux variant ([cmnjexv1n000304jse9nq2jra](https://tweakcn.com/themes/cmnjexv1n000304jse9nq2jra)) or pick a new starting preset.
2. Dial in primary / radius / dark mode visually. Keep `--radius` at `0.625rem` so existing components stay consistent.
3. Export both the `:root { … }` and `.dark { … }` blocks.
4. Replace the two blocks in `apps/admin/src/app/globals.css`. Don't touch `@import "tailwindcss"`, `@custom-variant dark (&:is(.dark *));`, `@theme inline { … }`, or `@layer base { … }` — only the token values.
5. **Update the email-template hex bridge**: `apps/admin/src/lib/email-templates/_tokens.ts` exports the same brand as sRGB hex (CSS variables don't work in email; OKLCH isn't safe either). Convert the new OKLCH primary, primary-foreground, muted-foreground, border, and background to hex and update `_tokens.ts`. This is a maintenance convention — no compile-time guarantee — so eyeball-match both sides.
6. Run `npm run verify` and visually smoke-check every page in both light and dark mode (focus rings, destructive buttons, status badges, sidebar).
7. Optionally update the PWA manifest's `theme_color` and `background_color` in `apps/admin/src/app/manifest.ts` to match the new brand.

The list of CSS tokens (`--primary`, `--secondary`, `--muted`, `--accent`, `--destructive`, `--border`, `--input`, `--ring`, `--card`, `--popover`, `--sidebar*`, `--chart-1..5`) is the shadcn standard — don't add bespoke ones; if you need a new color slot, propose extending the design system in [`kb/admin-architecture/design-system/tokens.md`](kb/admin-architecture/design-system/tokens.md) first.

## Performance auditing

Two-browser flow: Lighthouse for the Chromium numbers, `ff-rdp` for Firefox parity.

**Lighthouse (Chromium, headless):**

```bash
npm run lighthouse:homepage    # audits https://wardrobe-assistants.ch/
npm run lighthouse:services    # audits https://wardrobe-assistants.ch/services/
```

Reports land in `kb/perf-reports/<page>-<timestamp>.report.{json,html}` (gitignored — Lighthouse appends a `.report.` infix when emitting both JSON and HTML).

To audit a local build, export the static site and serve `apps/homepage/out/` on `http://localhost:4173`, then set `LH_TARGET=local`:

```bash
npm -w @wardrobe-assistants/homepage run build
npx serve apps/homepage/out -l 4173 &
LH_TARGET=local npm run lighthouse:homepage
```

The current invariant is **Performance ≥95, Accessibility 100, Best Practices 100, SEO 100** on the desktop preset. Any regression below that bar should be triaged before merge.

**Firefox cross-check (`ff-rdp`):**

```bash
ff-rdp launch
ff-rdp perf audit > kb/perf-reports/firefox-homepage-$(date +%Y%m%d-%H%M).json
ff-rdp perf compare https://wardrobe-assistants.ch/ https://wardrobe-assistants.ch/services/
ff-rdp a11y    # contrast + a11y inspector findings
```

Meaningful divergence between Chromium and Firefox (>20% on LCP/FCP/TTFB) goes into `kb/perf-reports/cross-browser-notes.md` (the only file in that directory committed to git) so the next iteration has a baseline.

## Legal pages

`/impressum` and `/datenschutz` are required by Swiss law (UWG Art. 3(1)(s) and revFADP). The operator's legal name, address and registration details live in `apps/homepage/src/app/site-config.ts` under the `operator` constant — placeholder strings prefixed with `TODO:` must be replaced with real values before going to production. A Vitest unit test (`site-config.test.ts`) plus the `assertOperatorReady` production guard fail the build if any placeholder slips through. See `kb/iteration-06-legal-compliance.md` for the legal context and `kb/no-tracking-note.md` for the consent state.

## Working with this repo

See [`AGENTS.md`](AGENTS.md) for conventions (browser debugging via `ff-rdp`, Next.js 16 caveats, the `.pen` design workflow). Knowledgebase queries should go through `hyalo` rather than raw grep.

# Organic Traffic Engine

A self-hosted internal platform for growing **genuine human visitors** to a website through
legitimate discovery: SEO, content distribution, referral research, internal linking and
content planning, measured with privacy-conscious first-party analytics.

Open the platform, enter a domain, select the pages to promote and click **Start Campaign**.
Crawling, SEO analysis, distribution drafts, referral research, internal-link recommendations
and content ideas are prepared immediately. There is no registration, login, payment or
onboarding, and no paid API is required.

> **What this platform does not do.** It never generates visits. There are no bots, simulated
> or headless visits, refresh loops, proxy/IP rotation, fake referrals, artificial search
> clicks, traffic exchanges, hidden iframes or ad-click manipulation. It never posts, submits
> or messages anywhere on your behalf: every draft and opportunity waits for you to approve it
> and share it yourself. Visitor numbers come only from the first-party tracking snippet, with
> automated traffic excluded and reported separately. Targets are objectives, never projections
> shown as actuals.

---

## Contents

- [Quick start](#quick-start)
- [Hosting from GitHub](#hosting-from-github)
- [How it works](#how-it-works)
- [Modules](#modules)
- [Analytics and privacy](#analytics-and-privacy)
- [Configuration](#configuration)
- [Security model](#security-model)
- [Testing](#testing)
- [Project layout](#project-layout)
- [Deployment](docs/DEPLOYMENT.md)
- [Limitations](#limitations)

## Quick start

Requirements: **Node.js 22.13 or newer** (22 LTS or 24 LTS recommended). Nothing else: the
database is Node's built-in SQLite, so there are no native modules and no build tools to
install, on Windows, macOS or Linux.

Open a terminal in the project folder (on Windows: PowerShell or Command Prompt) and run:

```bash
npm install
```

```bash
npm run build
```

```bash
npm start
```

Open <http://localhost:8080>. Data is stored in `./data/ote.sqlite`.

If `npm run build` says `'tsc' is not recognized`, the `npm install` step did not finish;
run it again and check its output for errors.

For development with hot reload (API on :8080, Vite UI on :5173):

```bash
npm run dev
```

With Docker:

```bash
docker compose up -d --build
```

## Hosting from GitHub

Push this folder to a GitHub repository, then connect the repository to a host that can run a
**long-lived Node.js server with a persistent disk**. The platform needs both: the SQLite
database lives on disk, and crawls and campaign preparation run in a background worker
process.

| Host | Works? | How |
|---|---|---|
| **Render** | Yes (recommended) | New → Blueprint → select the repo. `render.yaml` configures the build, a 1 GB persistent disk, health checks and a generated `ADMIN_PASSWORD`. Needs the Starter plan or above (the free plan has no disk). |
| **Railway** | Yes | New project → Deploy from GitHub repo (uses the `Dockerfile` via `railway.json`). Add a volume mounted at `/data`, then set `ADMIN_ALLOWED_CIDRS=none`, `ADMIN_PASSWORD`, `TRUST_PROXY=1`. |
| **Fly.io, any VPS, a home/office server** | Yes | Use the `Dockerfile` or plain Node; see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). |
| **Cloudflare** | As DNS/CDN in front | Point your domain through Cloudflare (proxied) at the Render/Railway service. Cloudflare then supplies HTTPS, caching and the `CF-IPCountry` header for visitor countries. |
| Vercel, Cloudflare Workers/Pages | **No** | Serverless functions have no persistent disk and stop after each request, so the database would be lost and crawls would be cut off. Running there would need a different database service and job system: a rewrite, not a configuration change. |

On a public host the admin UI is protected by `ADMIN_PASSWORD` (your browser asks for it;
any username). The tracking script, collector and tracking links stay public, as they must.
The public URL used in the snippet and tracking links is detected automatically on
Render, Railway and Fly; set `PUBLIC_BASE_URL` when you use a custom domain.

GitHub Actions (`.github/workflows/ci.yml`) runs the typecheck, tests and build on Linux and
Windows with Node 22 and 24 for every push.

### Try it on the bundled test website

A local demo site ("Spice Route Kitchen") ships with robots.txt, a sitemap index, blog,
product and orphan pages, duplicate titles, thin content and a broken link, so every feature
can be exercised offline. Private targets have to be allowed explicitly, and only for local
testing:

On macOS/Linux:

```bash
ALLOW_PRIVATE_TARGETS=true npm start
```

On Windows PowerShell:

```powershell
$env:ALLOW_PRIVATE_TARGETS="true"; npm start
```

```bash
npm run test-site
```

Enter `localhost:4100` on the Overview page. To see analytics working, copy the website's
site key from **Websites → localhost:4100 → Tracking** and restart the test site with the
snippet installed:

```bash
OTE_URL=http://localhost:8080 OTE_SITE_KEY=<site key> npm run test-site
```

(On Windows PowerShell: `$env:OTE_URL="http://localhost:8080"; $env:OTE_SITE_KEY="<site key>"; npm run test-site`.)
Then browse <http://localhost:4100> in a normal browser.

## How it works

1. **Enter a domain.** It is normalised and validated (public DNS only, standard web ports).
2. **Discovery.** A background job checks availability (with an https→http fallback), reads
   robots.txt, discovers sitemaps (including sitemap indexes) and crawls within limits. It
   extracts titles, meta descriptions, canonicals, headings, internal and outbound links,
   structured data and performance hints. It then detects broken links, missing metadata,
   duplicate titles and descriptions, thin content, orphan pages and noindex pages. Every page
   is classified (homepage, landing, category, blog, product, utility) and scored for promotion
   suitability. Pages disallowed by robots.txt are listed but never fetched.
3. **Select pages.** Filter by type, search, or add custom URLs on the same site. Each page
   can carry its own country, language, audience, daily goal, priority and status.
4. **Start Campaign.** The campaign is created and a job immediately prepares every module.
   Starting the same page set twice returns the existing campaign instead of a duplicate.
5. **Measure.** Install the snippet. The campaign page shows target vs actual per day, the
   gap, and ranked, legitimate next actions.

Jobs run in a separate worker process with a SQLite-backed queue. Job status streams live to
the UI over Server-Sent Events. Interrupted jobs are recovered automatically after a crash or
restart and retried up to three times. Recent crawls are cached, so a site is not re-crawled
inside `CRAWL_CACHE_HOURS` unless you force it.

## Modules

| Module | What you get |
|---|---|
| **SEO Discovery** | Search intent, primary and secondary keywords (local TF-IDF over your own pages), related queries, content gaps, title and meta suggestions, FAQ ideas, JSON-LD structured-data templates, internal-link suggestions, plus freshness, mobile and performance checks. No search volumes or rankings are shown, because none are measured. |
| **Content Distribution** | Drafts for LinkedIn, Facebook, Instagram, Reddit, Pinterest, X (post and thread) and online communities, plus short-video scripts, community and forum plans, newsletter blurbs, article summaries, Q&A answers and shareable descriptions. Each draft has a unique tracking link with UTM parameters. You edit, approve, copy or open the platform's share dialog, then mark it as posted. |
| **Referral Opportunities** | Curated legitimate listings (search-engine webmaster tools, business listings, directories, communities, editorial/PR) matched to your topics; sites you already link to; and manual discovery queries that **you** open in a search engine (results are never scraped). Each has instructions and a suggested message, and moves through a status workflow (todo → in progress → submitted → live / rejected). Nothing is submitted automatically. |
| **Internal Optimisation** | Orphan pages, weak inbound linking, cross-link and related-content suggestions with anchor text, navigation and topic-cluster recommendations, and broken internal links. |
| **Content Generator** | Supporting article ideas (how-to, explainer, listicle, checklist, examples, comparisons) with headings, FAQs, supporting topics, internal links and a priority score. Ideas are briefs: nothing is published without your approval. |
| **Social workspace** | The social drafts above, with per-channel filters, character counts, creative direction and UTM links for manual copying. |

Every module output can be exported as CSV.

## Analytics and privacy

Install one script tag per website (shown on the website's page):

```html
<script defer src="https://ote.example.com/t/ote.js" data-site="SITE_KEY"></script>
```

- **Cookieless by default.** Without consent, visitors are counted with a daily-rotating
  hash of salt, site, IP and user agent. The salt is deleted after two days and **IP addresses
  are never stored**. The same person visiting on two days therefore counts as two daily
  visitors, and is never claimed as "returning".
- **Consent.** `data-consent="required"` (the default) stores a random first-party ID in
  localStorage only after `window.ote.consent(true)` is called from your consent banner.
  `window.ote.consent(false)` removes it. Use `data-consent="not-required"` only where that is
  lawful for you, and `data-consent="none"` to never store an ID. Do Not Track and Global
  Privacy Control are always honoured.
- **Events.** `window.ote.track('signup', { plan: 'pro' })`. SPA navigation is tracked
  automatically.
- **Automated traffic is excluded.** Known bots and crawlers, monitoring and HTTP tools,
  headless browsers, `navigator.webdriver`, zero-width screens and abusive rates are recorded
  only in the *Excluded automated traffic* report, never as visitors.
- **Clear attribution.** Reports separate actual visitors, campaign visits (via this
  platform's tracking links), campaign link clicks, referral and social visits, search traffic,
  other tagged traffic (email/paid), unattributed visits, and excluded automated traffic.
- **Country** comes from a trusted reverse proxy's GeoIP header (`CF-IPCountry`,
  `X-Country-Code`, …) when `TRUST_PROXY` is set, and otherwise from the browser language region.
- **Retention** defaults to 395 days (Settings) and is enforced by a daily maintenance job.
- **CSV export** covers daily figures, pages, sources, countries, devices, sessions, campaigns
  and excluded traffic.

Tracking links (`/r/<code>`) redirect with `302` to the destination with
`utm_source`, `utm_medium`, `utm_campaign=ote-<id>-<slug>` and `utm_content=<code>`. Clicks
from bots and duplicate clicks within 30 seconds are not counted.

## Configuration

All settings are environment variables (see [`.env.example`](.env.example)). Locally you can
copy `.env.example` to `.env`; it is read at start-up, and real environment variables win. Crawl limits
and analytics retention can also be changed at runtime under **Settings**.

| Variable | Default | Purpose |
|---|---|---|
| `PORT` / `HOST` | `8080` / `0.0.0.0` | Listen address |
| `DATA_DIR` | `./data` | SQLite database and backups |
| `PUBLIC_BASE_URL` | auto on Render/Railway/Fly, else `http://localhost:PORT` | URL browsers use for `/t/ote.js` and `/r/` links |
| `ADMIN_ALLOWED_CIDRS` | loopback + private ranges | Networks allowed to use the admin UI and API (`none` = no networks) |
| `ADMIN_PASSWORD` | (unset) | Shared password for the admin UI (HTTP Basic); required on public hosts |
| `TRUST_PROXY` | `0` | Reverse-proxy hops trusted for `X-Forwarded-For` |
| `CRAWL_MAX_PAGES` | `500` | Pages per crawl |
| `CRAWL_CONCURRENCY` | `2` | Parallel requests (max 8; lowered by robots.txt crawl-delay) |
| `CRAWL_DELAY_MS` | `500` | Delay between requests |
| `REQUEST_TIMEOUT_MS` | `15000` | Per-request timeout |
| `MAX_RESPONSE_BYTES` | `5242880` | Responses are truncated beyond this size |
| `CRAWL_CACHE_HOURS` | `24` | Crawl reuse window |
| `CRAWLER_USER_AGENT` | `OrganicTrafficEngineBot/1.0 …` | Identifies the crawler honestly |
| `BACKUP_INTERVAL_HOURS` / `BACKUP_KEEP` | `24` / `7` | Automatic online backups |
| `FORK_WORKER` | `true` | Run jobs in a separate process |
| `ALLOW_PRIVATE_TARGETS` | `false` | **Local testing only**: allows localhost/private targets |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` |

## Security model

- **Deployment boundary.** The admin UI and `/api` only answer clients in
  `ADMIN_ALLOWED_CIDRS` (default: loopback and private networks) or, when `ADMIN_PASSWORD` is
  set, clients that present it (timing-safe comparison, lockout after 10 wrong attempts).
  Everyone else gets `403`/`401`.
  Only `/health`, `/t/ote.js`, `/t/collect` and `/r/<code>` are public. There is no
  unrestricted public crawler.
- **SSRF protection.** Domain validation, port allowlist (80/443/8080/8443), no IP literals
  or credentials, no `localhost`/`.local`/`.internal`. DNS is validated **at connect time**
  (which defeats DNS rebinding) against private, loopback, link-local, CGNAT, multicast and
  reserved ranges, for IPv4 and IPv6, including IPv4-mapped forms. Every redirect hop is
  re-validated, with timeouts, a maximum response size and a redirect limit.
- **Polite crawling.** robots.txt is honoured (RFC 9309), along with crawl-delay, a
  concurrency cap and an honest user agent. No authentication is bypassed, and pages behind
  logins or disallowed paths are not fetched.
- **Input handling.** Every request body is validated with zod, extracted HTML is treated
  strictly as text (React escapes all output), CSV exports are protected against formula
  injection, and the API applies rate limits.
- **Headers.** Helmet with a strict Content-Security-Policy; tracking endpoints get
  CORS/CORP headers.
- **Operations.** Automatic SQLite online backups, an error log (Settings), job recovery,
  graceful shutdown, and duplicate-campaign prevention.

## Testing

```bash
npm test
```

```bash
npm run typecheck
```

The suite (Vitest + Supertest) runs against the bundled test website, with no network
access needed:

- `tests/e2e.test.ts`: the complete workflow (domain → crawl → robots/sitemaps → audit →
  custom URLs → campaign → every module → duplicate prevention → snippet → collect → bot
  exclusion → dashboard distinctions → progress → CSV → re-run keeps approved drafts).
- `tests/security.test.ts`: domain validation, private-IP detection, SSRF (including DNS
  rebinding and redirect re-validation), size and time limits, the admin boundary, proxy
  trust and admin password, API refusal of private targets, security headers and CSV injection.
- `tests/analytics-unit.test.ts`: source classification, bot detection, sessionisation,
  returning visitors with and without consent, host/key rejection, and no IP storage.
- `tests/crawler-and-recovery.test.ts`: HTML extraction, the page limit, origin migration,
  job deduplication, crash recovery across a restart, and the retry limit.

## Project layout

```
server/            Express API, worker, crawler, analysis modules (TypeScript, ESM)
  security/        URL validation, SSRF-safe fetch, CIDR matcher
  crawler/         robots.txt, sitemaps, extraction, crawl orchestration
  analysis/        TF-IDF text analysis, site audit
  modules/         SEO, distribution, referral, internal links, ideas, campaign runner
  analytics/       tracker script, collection, classification, reports
  jobs/            SQLite job queue, handlers, worker loop
  routes/          REST API
web/               React + TypeScript + Tailwind UI (Vite)
test-site/         Local demo website used by the tests
tests/             Automated tests
docs/              Deployment guide
deploy/            Docker entrypoint
render.yaml        Render Blueprint (GitHub → Render)
railway.json       Railway config
.github/workflows/ CI (Linux + Windows)
```

## Limitations

- Keyword analysis is computed locally from your own pages. There are no search volumes,
  rankings or competitor metrics, and the UI says so rather than inventing them.
- Gzipped sitemaps (`.xml.gz`) are not read; plain XML sitemaps and indexes are.
- The crawler does not execute JavaScript, so content rendered only client-side is not seen.
- Without consent, cookieless counting cannot identify returning visitors across days.
- Reaching a daily target depends on the work you do with the drafts and opportunities.
  The platform measures and guides; it does not guarantee volume.

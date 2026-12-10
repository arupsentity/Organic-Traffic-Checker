# Vercel + Supabase backend

This deployment path replaces the original persistent Express/SQLite runtime with Vercel Node.js Functions and Supabase Postgres. Do not deploy the old `server/index.ts` process or use SQLite on Vercel.

## Current backend slice

The first serverless slice is implemented in `api/[...path].ts`:

- `GET /api/health`: checks Supabase connectivity.
- `POST /api/websites`: registers a website and creates its homepage record.
- `GET /api/websites/:id`: reads the website.
- `GET /api/websites/:id/pages`: reads selectable pages.
- `POST /api/campaigns`: validates selected pages and creates a campaign, its page rows, and a queued campaign job through one Postgres RPC transaction.
- `GET /api/campaigns/:id`: reads campaign details.
- `GET /api/overview`: supplies the dashboard's initial overview response.

This is a backend foundation, not a complete port of the original engine. The crawler, analytics collector, tracking redirects, campaign-generation handlers, remaining campaign subresources, settings, and job processor still need to be migrated before all original features are operational. The current website registration creates a homepage placeholder; it does not yet crawl a sitemap or discover all pages.

## Supabase setup

1. In Supabase, open **SQL Editor** and run the complete file:
   `supabase/migrations/202612100001_vercel_backend_core.sql`.
2. In **Project Settings → API**, copy the Project URL and the service-role key.
3. In Vercel → Project → Settings → Environment Variables, add these server-only variables for Production, Preview, and Development:
   - `SUPABASE_URL`: the Supabase Project URL.
   - `SUPABASE_SERVICE_ROLE_KEY`: the Supabase service-role key. Never prefix this with `VITE_` and never expose it in browser code.
   - `ADMIN_PASSWORD`: a strong password of at least 16 characters.
4. Redeploy the Vercel project.
5. Open `/api/health`. A successful response is `{"ok":true,"database":"connected"}`. The browser will prompt for the admin password on protected API calls.

This uses Supabase's HTTPS Data API and a Postgres RPC for atomic campaign creation. It does not require a Transaction Pooler connection string or a `DATABASE_URL`.

## Important operational boundary

A campaign is currently recorded and queued in Postgres, but it is not processed yet. Do not treat a queued campaign as traffic generation. The next backend stage must add a bounded worker endpoint and scheduled invocation, then port the existing crawl and campaign handlers with retry, deduplication, timeouts, and SSRF protections. Tracking and analytics tables/endpoints must also be migrated before installing the tracking snippet on production sites.

## Rollout order

1. Apply the core migration and configure the three Vercel environment variables.
2. Verify the health endpoint and website registration.
3. Verify campaign creation, duplicate prevention, and campaign detail reads.
4. Port crawler/discovery and page audit data.
5. Port the durable worker and campaign generation pipeline.
6. Port tracking collection, redirect, analytics, reporting, and remaining dashboard APIs.

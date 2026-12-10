# Deployment guide

Organic Traffic Engine is a single Node.js service (the API, UI and analytics collector)
plus a forked worker process, storing everything in one SQLite file. It is designed for a
private deployment: the admin UI and API stay inside your network, and only the small set of
tracking endpoints is published.

## 1. Choose how to run it

### From GitHub on Render (managed, recommended)

1. Push the project to a GitHub repository.
2. In Render: **New → Blueprint**, choose the repository. Render reads `render.yaml`.
3. Approve the plan (Starter or above, needed for the persistent disk). Render builds,
   starts the service and redeploys on every push.
4. Open the service's **Environment** tab and copy the generated `ADMIN_PASSWORD`.
5. Open the `https://<service>.onrender.com` URL. Your browser asks for a username (anything)
   and the password.
6. Optional custom domain: add it in Render, set `PUBLIC_BASE_URL=https://your-domain`, and if
   the domain is on Cloudflare, proxy it (orange cloud) with SSL mode "Full (strict)" and set
   `TRUST_PROXY=2` (Cloudflare plus Render's own proxy).

### From GitHub on Railway

1. **New Project → Deploy from GitHub repo**. Railway builds the `Dockerfile` (`railway.json`).
2. Add a **Volume** to the service mounted at `/data`.
3. Variables: `ADMIN_ALLOWED_CIDRS=none`, `ADMIN_PASSWORD=<16+ random characters>`,
   `TRUST_PROXY=1`. Generate a public domain under **Settings → Networking**.

### Why not Vercel or Cloudflare Workers/Pages

Those platforms run short-lived serverless functions without a persistent disk. The SQLite
database would be wiped, and multi-minute crawls and the background worker cannot run.
Cloudflare works well **in front of** Render or Railway as DNS, CDN and TLS, and its
`CF-IPCountry` header gives visitor countries when `TRUST_PROXY` is set.

### Docker (self-hosted)

```bash
cp .env.example .env
```

Edit `.env` and set at least `PUBLIC_BASE_URL`, then:

```bash
docker compose up -d --build
```

- Data lives in the `ote-data` volume (`/data` in the container).
- The compose file publishes the port on **127.0.0.1 only**. Docker's port forwarding makes
  external clients appear to come from the bridge gateway (a private address, which the
  default `ADMIN_ALLOWED_CIDRS` allows), so never publish the port on `0.0.0.0` without a
  reverse proxy and a tightened `ADMIN_ALLOWED_CIDRS` (or `ADMIN_PASSWORD`).
- The image has a `HEALTHCHECK` against `/health`.
- The container starts as root only long enough to make the data volume writable, then runs
  as the unprivileged `node` user.

### Plain Node.js

Requires Node 22.13+ (22 or 24 LTS recommended). No native modules or build tools are needed.

```bash
npm ci
```

```bash
npm run build
```

```bash
NODE_ENV=production PUBLIC_BASE_URL=https://ote.example.com node dist/server/index.js
```

Example systemd unit (`/etc/systemd/system/ote.service`):

```ini
[Unit]
Description=Organic Traffic Engine
After=network.target

[Service]
User=ote
WorkingDirectory=/opt/organic-traffic-engine
EnvironmentFile=/opt/organic-traffic-engine/.env
ExecStart=/usr/bin/node dist/server/index.js
Restart=on-failure
# Graceful shutdown lets running jobs checkpoint; interrupted jobs are recovered on start.
KillSignal=SIGTERM
TimeoutStopSec=20

[Install]
WantedBy=multi-user.target
```

## 2. Decide what is public

| Path | Who needs it | Expose publicly? |
|---|---|---|
| `/t/ote.js`, `/t/collect` | Visitors' browsers on your website (tracking snippet) | Yes |
| `/r/<code>` | People clicking your campaign tracking links | Yes |
| `/health` | Load balancer / monitoring | Optional |
| `/`, `/api/*` (admin UI and API) | You and your team | **No**: private network or VPN only |

The application enforces this itself with `ADMIN_ALLOWED_CIDRS`, but expose only the public
paths at the proxy as well, as defence in depth.

### nginx example

```nginx
server {
    listen 443 ssl http2;
    server_name ote.example.com;
    # ssl_certificate ...; ssl_certificate_key ...;

    # Public: tracking script, collector, tracking-link redirects
    location ~ ^/(t/|r/|health$) {
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;   # overwrite, do not append client-supplied values
        proxy_set_header X-Forwarded-Proto $scheme;
        # Optional GeoIP country (e.g. from the GeoIP2 module or your CDN):
        # proxy_set_header X-Country-Code $geoip2_data_country_iso_code;
    }

    # Admin UI: only from the office/VPN network
    location / {
        allow 10.8.0.0/24;   # your VPN
        deny all;
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
    }
}
```

With exactly one proxy in front, set:

```
TRUST_PROXY=1
PUBLIC_BASE_URL=https://ote.example.com
ADMIN_ALLOWED_CIDRS=10.8.0.0/24,127.0.0.1/32
```

`TRUST_PROXY` is the number of proxy hops whose `X-Forwarded-For` is believed. Leave it at `0`
when there is no proxy, otherwise clients could spoof their address past the admin boundary.
When it is set, a trusted country header (`CF-IPCountry`, `X-Country-Code`,
`CloudFront-Viewer-Country`, `X-Vercel-IP-Country`) is used for visitor countries.

### Caddy example

```caddy
ote.example.com {
    @public path /t/* /r/* /health
    handle @public {
        reverse_proxy 127.0.0.1:8080
    }
    @admin remote_ip 10.8.0.0/24
    handle @admin {
        reverse_proxy 127.0.0.1:8080
    }
    respond 403
}
```

## 3. Install the tracking snippet

On each website, open **Websites → your site → Tracking**, copy the snippet and add it to every
page (or your site template). If your site requires consent for analytics storage, call
`window.ote.consent(true)` from your consent banner when the visitor accepts. Until then,
visits are counted cookielessly. The Tracking tab shows the first and last event time once the first genuine
pageview arrives.

If your site sends a Content-Security-Policy, allow the Organic Traffic Engine origin in
`script-src` and `connect-src`.

## 4. Backups and restore

- Automatic online backups are written to `DATA_DIR/backups` every `BACKUP_INTERVAL_HOURS`,
  keeping the newest `BACKUP_KEEP`. You can also create one under **Settings → Backups**, or
  from the command line:

  ```bash
  npm run backup
  ```

- Copy `DATA_DIR/backups` off the host regularly.
- To restore, stop the service, replace `DATA_DIR/ote.sqlite` with a backup file (and remove
  any `ote.sqlite-wal` / `ote.sqlite-shm` files next to it), then start the service.

## 5. Upgrades

Pull the new version and rebuild (`docker compose up -d --build`, or `npm ci && npm run build`
and restart). Database migrations run automatically at start-up. Take a backup first.

## 6. Operations checklist

- [ ] `PUBLIC_BASE_URL` is the HTTPS URL that browsers reach
- [ ] The admin UI is reachable only from your private network or VPN, or `ADMIN_PASSWORD`
      (16+ random characters) is set on a public host
- [ ] `TRUST_PROXY` matches the number of proxies (0 if none)
- [ ] `ALLOW_PRIVATE_TARGETS` is **false**
- [ ] Backups are copied off the host
- [ ] **Settings → Error log** reviewed occasionally
- [ ] Crawl limits suit the sites you audit (Settings), and the crawler user agent identifies
      your organisation if you want site owners to be able to contact you

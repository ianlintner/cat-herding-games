# Cloudflare R2 + Worker Hosting

Cat Herding Games is hosted on **Cloudflare R2 + Cloudflare Worker** (`cloudflare/worker.mjs`) on the Cloudflare Free plan (**$0/mo**, 10 GB R2 storage, **$0 egress**, global edge caching, HTTP/3, and Brotli):

- **Atomic zero-downtime deploys**: `scripts/deploy-r2.mjs` uploads `dist/` to `releases/<timestamp>-<sha>/`, verifies `index.html` and `versions.json`, flips `_meta/current.txt`, and prunes releases beyond the newest 3.
- **Fast edge delivery**: `cloudflare/worker.mjs` caches objects in Cloudflare Edge Cache (`caches.default`) keyed by release prefix (0 R2 reads on cache hits, zero manual purges). Pre-gzipped Godot payloads (`.wasm.gz`, `.pck.gz`) are stored raw in Edge Cache and served with `Content-Encoding: gzip` + `encodeBody: 'manual'` so Cloudflare never double-compresses them on cache hits.
- **Security & legacy redirects**: Exact CSP and security-header parity with `staticwebapp.config.json`, plus native HTTP `301` redirects for `dinosaur.cat-herding.net`, `space-tycoon.cat-herding.net`, and `astrolog.cat-herding.net`.

## Production resources

- **Account ID**: `b6fe0d070e58b9cfb1d67413ed1beb39`
- **Zone**: `cat-herding.net` (`780968ab5b6cc1f2f372e87fd3c230ac`, active on `lochlan.ns.cloudflare.com` / `vivienne.ns.cloudflare.com`, SSL `strict`, `always_use_https=on`).
  - Zone-level RUM/Web Analytics is disabled, and an `http_config_settings` Configuration Rule disables RUM, Zaraz, Email Obfuscation, Automatic HTTPS Rewrites, and Rocket Loader on `games.cat-herding.net` so Cloudflare never injects scripts that violate the strict CSP.
  - Non-games Azure hosts (`@`, `www`, `blog`, `portfolio`, `authcase`, `cdn`, `roauth2`) remain DNS-only (gray cloud) so Azure managed TLS certificates continue renewing normally.
- **R2 Bucket**: `cat-herding-games` (private binding `SITE_BUCKET` on the Worker).
- **Worker**: `cat-herding-games` with Custom Domains:
  - `games.cat-herding.net`
  - `dinosaur.cat-herding.net` → `https://games.cat-herding.net/primordial-swamp/`
  - `space-tycoon.cat-herding.net` → `https://games.cat-herding.net/space-tycoon/`
  - `astrolog.cat-herding.net` → `https://games.cat-herding.net/astrolog/`
- **GitHub Actions Secrets** (`ianlintner/cat-herding-games`):
  - `CLOUDFLARE_ACCOUNT_ID`
  - `CLOUDFLARE_API_TOKEN` (`cat-herding-games-ci-deploy`)
  - `R2_ACCESS_KEY_ID` & `R2_SECRET_ACCESS_KEY` (`cat-herding-games-r2-upload`, bucket-scoped)

## Instant rollback

Roll back to any of the 3 retained releases in <15 seconds without rebuilding:

```sh
npx --yes wrangler@4 r2 object put cat-herding-games/_meta/current.txt --remote --pipe <<< "releases/<previous-release-id>"
```

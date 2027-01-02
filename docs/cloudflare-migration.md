# Cloudflare R2 + Worker Hosting & Migration Guide

Cat Herding Games is prepared to run entirely on **Cloudflare R2 + a tiny Cloudflare Worker** (`cloudflare/worker.mjs`) at **\$0/mo** on the Cloudflare Free plan:

- **No 250 MiB site limit**: R2 Free tier provides 10 GB storage, 5 TB max object size, and **\$0 egress**.
- **Atomic zero-downtime deploys**: `scripts/deploy-r2.mjs` uploads `dist/` to `releases/<timestamp>-<sha>/`, verifies `index.html` and `versions.json`, flips `_meta/current.txt`, and prunes releases beyond the newest 3.
- **Fast global edge delivery**: `cloudflare/worker.mjs` caches objects in Cloudflare Edge Cache (`caches.default`) keyed by release prefix (0 R2 reads on cache hits, zero manual purges), serves pre-gzipped Godot payloads (`.wasm.gz`, `.pck.gz`) with `Content-Encoding: gzip` + `encodeBody: 'manual'`, fixes long-lived caching for `.wasm`, `.pck`, `.gz`, and `/void-relic/assets/*`, and supports HTTP `Range` (`206`) and `ETag` (`304`).
- **Retires both legacy redirect SWAs**: the same Worker serves 301 redirects for `dinosaur.cat-herding.net`, `space-tycoon.cat-herding.net`, and `astrolog.cat-herding.net`.

## Provisioned Cloudflare resources

- **Account ID**: `b6fe0d070e58b9cfb1d67413ed1beb39`
- **Zone**: `cat-herding.net` (`780968ab5b6cc1f2f372e87fd3c230ac`, Free plan, SSL `strict`, `always_use_https=on`, all 21 Azure DNS records imported as DNS-only / gray cloud).
- **Assigned Cloudflare nameservers**:
  - `lochlan.ns.cloudflare.com`
  - `vivienne.ns.cloudflare.com`
- **Workers subdomain**: `cat-herding` (staging URL `https://cat-herding-games.cat-herding.workers.dev`).
- **Scoped API tokens** (stored in GitHub Actions Secrets on `ianlintner/cat-herding-games`):
  - `CLOUDFLARE_ACCOUNT_ID`
  - `CLOUDFLARE_API_TOKEN` (`cat-herding-games-ci-deploy`)
  - `R2_ACCESS_KEY_ID` & `R2_SECRET_ACCESS_KEY` (`cat-herding-games-r2-upload`, bucket-scoped to `cat-herding-games`)

## Cutover steps

1. **Enable R2 once in Cloudflare Dashboard** (`https://dash.cloudflare.com/b6fe0d070e58b9cfb1d67413ed1beb39/r2/overview`).
2. **Create bucket `cat-herding-games`**, set repo variable `CLOUDFLARE_DEPLOY_ENABLED=true`, and run the workflow to deploy and smoke-test `https://cat-herding-games.cat-herding.workers.dev`.
3. **Swap nameservers at Squarespace Domains** for `cat-herding.net` to `lochlan.ns.cloudflare.com` and `vivienne.ns.cloudflare.com` (keep all non-games Azure records DNS-only / gray cloud).
4. **Attach production custom domains** once Cloudflare shows `cat-herding.net` as Active: delete the 4 legacy CNAMEs (`games`, `dinosaur`, `space-tycoon`, `astrolog`), set repo variables `CLOUDFLARE_PRODUCTION_DOMAINS=true` and `CLOUDFLARE_SMOKE_URL=https://games.cat-herding.net`, and trigger deploy.
5. **Retire Azure SWAs after soak**: remove the Azure SWA jobs, set `SKIP_SWA_LIMIT_CHECK=1`, and delete `cat-herding-games`, `cat-herding-redirects`, and `cat-herding-redirects-2` in RG `nekoc`.

## Instant rollback

```sh
npx --yes wrangler@4 r2 object put cat-herding-games/_meta/current.txt --pipe <<< "releases/<previous-release-id>"
```

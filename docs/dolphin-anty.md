# Running Greenway inside Dolphin Anty

The live site: **https://unknown-xyz-1.github.io/greenway/**

This document records why the site needed changes to work inside an
anti-detect browser, and how to verify it.

## The failure this fixes

Dolphin Anty (and other hardened / anti-detect profiles) can deny Web
Storage per profile. When they do, `window.localStorage` is an **accessor
property that throws `SecurityError` on read** — it does not return `null`.

The original code read it inside a `useState` initializer:

```tsx
const [hasAgeConsent, setHasAgeConsent] = useState<boolean>(
  () =>
    typeof window !== "undefined" &&
    window.localStorage.getItem("greenway-age-consent") === "true",
);
```

A `useState` initializer runs **during render**. The throw propagated out of
the render, React unmounted the whole tree, and the user got a blank page —
no age gate, no videos, nothing. The page looked broken in a way that has
nothing to do with the site itself.

Two other anti-detect hazards were handled at the same time:

| Hazard | Symptom | Fix |
| --- | --- | --- |
| Storage denied | Blank page (render-time `SecurityError`) | `src/safe-storage.ts` — probes once, falls back to an in-memory map that survives for the tab's lifetime |
| Strict autoplay policy | `play()` promise rejects, control state desyncs | `togglePlay` catches the rejection and reflects the real state back |
| Any other render-time throw | Whole page blanks | `src/ErrorBoundary.tsx` — keeps the rest of the site alive and offers a reload |

### `safe-storage`

Every storage access goes through `readKey` / `writeKey` / `removeKey`. The
module probes `localStorage` once — a **write** probe, not just a read,
because Safari private mode and quota-exhausted profiles expose the object
but throw on write — and then either uses the real store or an in-memory
`Map`. The memory fallback deliberately persists for the tab's lifetime so
the age gate does not reappear on every render.

## Verifying it

### Automated (no account needed)

```bash
pnpm --filter @workspace/greenways run build   # BASE_PATH=/greenway/ in CI
pnpm run test:dolphin                          # local build, fault injected
pnpm run test:live                             # the deployed site
```

`tests/dolphin-anty.spec.ts` replaces `window.localStorage` with an object
whose accessors throw — the exact fault a storage-denied profile produces —
*before any app script runs*, then asserts the page renders, the age gate can
be accepted, and the tabs still switch.

`tests/live-pages.spec.ts` does the same against the deployed URL and also
checks that every asset resolves under the `/greenway/` subpath.

Both run in CI (`.github/workflows/pages.yml`, job `test`). The suite was
verified to have teeth: restoring the original `useState` initializer makes
3 of the 4 tests fail against the old code, and all 4 pass with the fix.

### Manually, in a real Dolphin Anty profile

1. Open the site in any Dolphin Anty profile: **https://unknown-xyz-1.github.io/greenway/**
2. Accept the age gate. Consent is stored in Web Storage when the profile
   allows it, and in memory for the session when it does not.
3. Play a video. The player resolves `/greenway/assets/...` relative to the
   site root, so it works from the Pages subpath without extra configuration.

> The fingerprint engine itself (Zubre) is applied by the Anty core and
> needs no site-side configuration. The site has no bot detection and never
> inspects the fingerprint — it only has to not crash when a profile is
> hardened.

## Likes and comments

GitHub Pages serves static files only, so the Express/Mongo API cannot run
there. The front end calls `VITE_API_ORIGIN` when it is set and the relative
`/api` path otherwise (which the Vite dev server proxies to `localhost:8080`).
When neither is reachable the widgets degrade to **0 likes / no comments**
instead of breaking the page — that is the current state of the live site.

To enable them, deploy the API (see `render.yaml`) and set `VITE_API_ORIGIN`
in the Pages workflow, plus `ALLOWED_ORIGINS` on the API so the cross-origin
`POST` is accepted:

```yaml
env:
  VITE_API_ORIGIN: https://<your-api-host>
```

## Deploying

Pushes to `slay-work` on `unknown-xyz-1/greenway` trigger the Pages
workflow. `BASE_PATH` must match the repository name, because the site is
served from `/greenway/`:

```yaml
env:
  BASE_PATH: /greenway/
```

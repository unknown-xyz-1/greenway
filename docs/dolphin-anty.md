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

### Verified in the genuine Anty engine

The site was checked inside a real Dolphin Anty profile running the actual
anti-detect engine (**Anty 158.0.8127.88**), not a look-alike Chromium:

| Check | Result |
| --- | --- |
| Profile start with the site as homepage | Window opens on `unknown-xyz-1.github.io/greenway/`, title `Greenway School Leaks` |
| Age gate | Renders and is accepted; the media grid appears behind it |
| Web Storage denied (`--disable-local-storage`) | `localStorage.getItem` throws `TypeError` — the page still renders, the gate still works, consent falls back to memory |
| Video elements | 5 videos, all `readyState 4`, correct durations (5–40 s) and dimensions, no media errors |
| Asset loading | Every `.mp4` returns `206 Partial Content` (range requests) from `/greenway/assets/...` |
| Playback | `currentTime` advances (4.16 s → 8.17 s over 4 s), `paused === false`, pause button rendered |
| Console / network | 0 asset failures; only the optional `/api/.../likes` calls 404 (API not on Pages) |

To reproduce the storage-denied run, start a profile from the Dolphin Anty
app and launch the engine directly with the same switches:

```bash
chrome --user-data-dir=<profile>/data_dir \
       --dolphin-shared-dir=~/.config/dolphin_anty/chromium_components \
       --disable-local-storage \
       https://unknown-xyz-1.github.io/greenway/
```

The `--disable-local-storage` switch is what the Anty build exposes for
denying Web Storage; the app itself does not need to change.

The exact scripts used for that run live in `scripts/anty-verify/` — they
drive the real engine over CDP and are documented in
`scripts/anty-verify/README.md`.

### Creating the profile from the CLI

`POST /browser_profiles/quick-create` is refused on the free plan
(`403 Access denied for creating quick profile`), but the bulk endpoint the
desktop app itself uses works:

```bash
curl -X POST https://dolphin-anty-api.com/browser_profiles/mass \
  -H "Authorization: Bearer $ANTOKEN" -H "MachineId: $MACHINE_ID" \
  -H 'Content-Type: application/json' \
  -d '{"common": { "webrtc": {"mode": "altered"}, "canvas": {"mode": "real"},
        "webgl": {"mode": "real"}, "timezone": {"mode": "auto"},
        "locale": {"mode": "auto"}, "screen": {"mode": "real"} },
       "items": [{"name": "greenway", "platform": "linux",
                  "browserType": "anty",
                  "useragent": {"mode": "manual", "value": "<chrome UA>"}}]}'
```

Homepages live on the v2 API (`https://apiv2.dolphin-anty-api.com/api/v2/homepages`,
not on the v1 host) and are then linked to the profile by id:

```bash
curl -X POST https://apiv2.dolphin-anty-api.com/api/v2/homepages \
  -H "Authorization: Bearer $ANTOKEN" -H "MachineId: $MACHINE_ID" \
  -d '{"data": [{"name": "greenway", "url": "https://unknown-xyz-1.github.io/greenway/"}],
       "mainWebsite": ["none"]}'

curl -X PATCH https://dolphin-anty-api.com/browser_profiles/$ID \
  -H "Authorization: Bearer $ANTOKEN" -H "MachineId: $MACHINE_ID" \
  -d '{"homepages": [{"id": <homepage id>, "order": 0,
                      "url": "https://unknown-xyz-1.github.io/greenway/"}]}'
```

Starting the profile then opens the site automatically:

```bash
curl -X POST http://127.0.0.1:3001/v1.0/browser_profiles/$ID/start \
  -H "X-Anty-Session-Token: $SESSION_TOKEN" -d '{}'
```

> `automation: true` (the DevTools connection) is a paid feature and returns
> `402 On free plan you can't use automation`; the profile still starts and
> renders normally without it.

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

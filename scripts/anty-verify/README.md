# Verifying the site inside the genuine Dolphin Anty engine

These scripts drive the **real** anti-detect engine (Anty 158.0.8127.88)
over the Chrome DevTools Protocol. They are the manual counterpart to
`pnpm run test:dolphin`, which injects a storage-denied fault into plain
Chromium instead of using a real profile.

They are not part of the Playwright suite (the suite has no dependency on
Dolphin Anty being installed), so run them manually.

## 1. Start a profile with the site as its homepage

Follow `docs/dolphin-anty.md` — either from the Dolphin Anty app, or via
the local API:

```bash
curl -X POST http://127.0.0.1:3001/v1.0/browser_profiles/$ID/start \
  -H "X-Anty-Session-Token: $SESSION_TOKEN" -d '{}'
```

## 2. (optional) Deny Web Storage

To reproduce the worst case, launch the engine directly with the same
fingerprint config but with storage denied:

```bash
chrome --user-data-dir=<profile>/data_dir \
       --dolphin-shared-dir=~/.config/dolphin_anty/chromium_components \
       --disable-local-storage \
       --remote-debugging-port=9400 \
       https://unknown-xyz-1.github.io/greenway/
```

> The datadir holds an encrypted fingerprint config that the Anty core
> writes at start-up and wipes on stop. Copy `<profile>/data_dir` while the
> profile is running if you want to launch the engine yourself.

## 3. Run the checks

```bash
node scripts/anty-verify/verify-anty.mjs     # storage denied? page rendered?
node scripts/anty-verify/verify-network.mjs   # which requests failed?
node scripts/anty-verify/verify-playback.mjs  # does the video actually play?
```

Pass a different DevTools port as the first argument if you did not use
`9400`.

### Expected results

| Script | Expected |
| --- | --- |
| `verify-anty` | `storage.accessible === false`, `render.rootExists === true`, `afterAgree.agreed === true`, `media.videos === 5`, `media.sourcesOutsideBasePath === []`, `playback.error === null` |
| `verify-network` | `PASS` — 0 asset failures; only `/api/.../likes` 404 because the API is not deployed on Pages |
| `verify-playback` | `PASS` — `advanced === true` and `paused === false` |

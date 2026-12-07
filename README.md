# My IP — Firefox extension

A small Manifest V3 extension that shows your public IP address in the toolbar
popup, with independent IPv4 / IPv6 detection, explicit partial/stale states and
one-click copy.

![globe icon](icons/ip-128.png)

## What it does

- Click the globe icon to see your public IP address.
- **IPv4** comes from `https://api.ipify.org`; **IPv6** comes from
  `https://api64.ipify.org`. The IPv6 row only appears when an IPv6 address is
  available.
- Results are cached for **60 seconds**; failures are retried after **10
  seconds** instead of being cached as if they were fresh.
- **Refresh** always performs a new lookup, even when the cache is fresh.
- **Copy** reports success or failure; a denied clipboard permission falls back
  to a hidden textarea and, if that also fails, tells you so.
- If a refresh fails, the last known addresses stay visible but are clearly
  labelled **last known** — they are never presented as fresh.
- Partial failures are explicit: one family failing does not hide the other.
- Light and dark themes follow the OS setting.

No accounts, no tracking, no analytics. The only network requests are the two
IP lookups above.

## Architecture

```
manifest.json                 MV3, module background, minimum Firefox 112
background/
  background.js               entry: wires network, storage, manager, messaging
  message-handler.js          sender/protocol validation + response envelopes
  request-manager.js          in-flight dedupe, force bypass, generation guard
modules/
  ip/
    validation.js             strict IPv4/IPv6 and payload validation
    ipv4.js                   IPv4 provider (api.ipify.org)
    ipv6.js                   IPv6 provider (api64.ipify.org, IPv4 fallback)
    lookup.js                 independent lookups + per-family status
  storage/
    cache.js                  cache schema, freshness, TTL, v1 migration
    storage.js                safe browser.storage.local wrapper
  utils/
    errors.js                 coded AppError + safe serialization
    network.js                JSON fetch with timeout and size guard
popup/
  popup.html                  popup markup
  popup.css                   light/dark styles
  popup.js                    controller (messaging, rendering, copy, timers)
  format.js                   pure formatting (status, age, notices)
  clipboard.js                verified copy with legacy fallback
tools/
  gen-icons.mjs               dependency-free PNG icon generator
  build-xpi.mjs               dependency-free XPI packager with validation
tests/                        node:test unit + integration tests
```

Logic is separated from browser globals: storage, network, clock and IDs are
injected, so the whole pipeline runs under Node without a browser.

### Message protocol

Request:

```js
{ type: "ip:get", payload: { force: false } }
```

Success / failure envelopes:

```js
{ ok: true, data: IpResult, meta: { cached, requestId, durationMs, protocolVersion } }
{ ok: false, error: { code, message } }
```

Codes: `TIMEOUT`, `NETWORK`, `HTTP_ERROR`, `INVALID_RESPONSE`, `INVALID_IP`,
`STORAGE_ERROR`, `UNKNOWN_MESSAGE`, `INVALID_MESSAGE`, `INTERNAL`.

Rules:

- Only messages whose `sender.id` matches this extension are handled.
- Unknown or malformed messages get a structured error, not silence.
- Handler exceptions become `INTERNAL`; stacks never cross the boundary.
- `force: true` bypasses the cache; simultaneous requests share one in-flight
  lookup, so a burst of popups still produces at most one request per family.

### Cache and storage

`storage.local` keys:

| Key | State |
| --- | --- |
| `ipCache` | active v2 cache entry |
| `lastResult` | legacy v1 key, read once and removed after migration |
| `settings` | **reserved** for future network/user preferences; not written yet |
| `ipHistory` | **reserved** for future IP history; not written yet |

A cache entry stores the latest attempt (`result`), the last successful values
(`lastSuccess`), its completion time and a recomputed expiry:

- 60 s TTL when at least one address was resolved;
- 10 s retry window for failed attempts;
- future-dated, corrupted, or wrong-schema entries are discarded;
- expiry is recomputed from `completedAt`, so stored `expiresAt` cannot be
  abused to keep stale data alive;
- storage read/write failures are non-fatal.

## Development

Requires Node 20+ (tested on Node 24) and Firefox 112+ to load the extension.

```sh
npm test        # node:test suite (unit + integration, no dependencies)
npm run lint    # web-ext lint (npx web-ext)
npm run build   # dist/my-ip-1.1.0.xpi
npm run icons   # regenerate icons (only if the generator changes)
```

The test suite covers:

- IPv4/IPv6 validation edge cases (`::`, compression, IPv4-mapped, zone IDs,
  leading zeros, octet bounds, whitespace, payload shapes)
- dual-stack, IPv4-only, IPv6-only, offline, timeout, malformed responses
- cache freshness boundaries, clock skew, legacy migration, corrupted storage
- simultaneous requests, forced refresh, stale last-known results
- cache write failure, storage read failure, unexpected lookup exceptions
- message envelopes, unknown types, untrusted senders, error serialization
- popup formatting, notices, and clipboard success/failure paths
- manifest integrity (version sync, permissions, referenced files, no inline
  scripts)

### Manual Firefox checks

These need a real browser and are not run in Termux:

1. Load `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on…** →
   select `manifest.json`.
2. IPv4-only network: one row, status "IPv4".
3. Dual-stack: both rows, status "IPv4 + IPv6".
4. Offline: error notice, no invented addresses.
5. Reconnect and click **Refresh**: values update, cache label resets.
6. Wait 60 s and reopen the popup: a fresh lookup runs.
7. Deny clipboard access (or call from a context without user activation):
   the button reports "Copy failed" rather than "Copied".
8. Open two popups quickly: only one pair of network requests appears in the
   Network panel.

## Install and distribution

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…** and select `manifest.json` or the `.xpi`.
3. The add-on is removed when Firefox restarts.

For a permanent install the `.xpi` must be signed. Submit the packaged file at
<https://addons.mozilla.org/developers/> as an **unlisted** add-on (free) and
install the signed file, or use `npx web-ext run --source-dir .` for
auto-reloading during development.

## Permissions

| Permission | Why |
| --- | --- |
| `storage` | cache the last lookup and migrate v1 data |
| `https://api.ipify.org/*` | IPv4 lookup |
| `https://api64.ipify.org/*` | IPv6 lookup |

No clipboard permission is required: the popup copies in response to a click.

## Notes

- Firefox MV3 uses a background **event page**, not a service worker. Module
  background scripts require Firefox 112, hence `strict_min_version: "112.0"`.
- The `data_collection_permissions` key declares `"none"` for AMO.
- No runtime dependencies and no build dependencies.

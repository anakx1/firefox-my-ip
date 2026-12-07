# My IP — Firefox extension

A small Manifest V3 extension that shows your public IP address and a network
identity dashboard in the toolbar popup. Address detection remains independent
for IPv4 and IPv6, and the dashboard adds provider-sourced location, timezone,
ISP, organization and ASN details with explicit unavailable and stale states.

![globe icon](icons/ip-128.png)

## What it does

- Click the globe icon to see your public IP address and network intelligence.
- **IPv4** comes from `https://api.ipify.org`; **IPv6** comes from
  `https://api64.ipify.org`. The IPv6 row is always visible and says
  **Not available** when the network has no IPv6 address.
- Intelligence is resolved for one primary address: **IPv4 if available,
  otherwise IPv6**. The source address and family are shown in the dashboard.
- **IPWhois** (`https://ipwho.is`) is the primary intelligence provider.
  **IPQuery** (`https://api.ipquery.io`) is the fallback. Both are no-key
  services.
- Intelligence fields: country, country code, region, region code, city, postal
  code, coordinates, timezone, ISP, organization, ASN and ASN organization.
  Missing values are always displayed as **Not available**; nothing is guessed.
- **Copy** works for IPv4, IPv6, ISP, ASN and the complete plain-text report.
  A denied clipboard permission falls back to a hidden textarea and, if that
  also fails, reports the failure.
- **Refresh** bypasses the address and intelligence result caches. Provider
  rate-limit cooldowns are still respected.
- Address results are cached for **60 seconds** and failures retry after
  **10 seconds**. Intelligence results are cached for **1 hour**, failed
  intelligence attempts for **5 minutes**, and a rate-limited provider is
  cooled down using `Retry-After` (default **15 minutes**, capped at
  **24 hours**).
- If a refresh fails, the last known addresses and intelligence stay visible but
  are clearly labelled **last known**. They are never presented as fresh.
- Partial failures are explicit: one address family failing does not hide the
  other, and an intelligence failure does not hide the addresses.
- Light and dark themes follow the OS setting. The 380 px popup scrolls when
  the dashboard is taller than the window.

No accounts, no tracking, no analytics, no remote assets. The only network
requests are the address lookups and the selected intelligence provider.

## Privacy

- Location data is **approximate** and comes directly from the third-party
  provider named in the dashboard and report. It is not device GPS data.
- To fetch intelligence, the extension sends your **public IP address** directly
  to the listed provider. It does not send browsing history, page contents,
  form data, cookies or identifiers.
- The primary request asks IPWhois only for the fields shown in the dashboard.
- Results are stored locally in `browser.storage.local` and are not uploaded by
  the extension.
- No browsing history is collected, and no analytics or telemetry are used.
- IPv4 and IPv6 can resolve to different locations or providers. The dashboard
  labels the single address used for the intelligence profile; it does not
  combine two profiles.

## Architecture

```
manifest.json                 MV3, module background, minimum Firefox 112
background/
  background.js               entry: wires network, caches, providers, manager
  message-handler.js          sender/protocol validation + response envelopes
  request-manager.js          in-flight dedupe, force bypass, address + intelligence
modules/
  ip/
    validation.js             strict IPv4/IPv6, canonical comparison, payloads
    ipv4.js                   IPv4 provider (api.ipify.org)
    ipv6.js                   IPv6 provider (api64.ipify.org, IPv4 fallback)
    lookup.js                 independent lookups + per-family status
  intelligence/
    constants.js              provider timeout, TTL and cooldown limits
    normalize.js              canonical fields + provider response mapping
    result.js                 public intelligence shape and unavailable states
    engine.js                 provider order, fallback, cache and cooldowns
    providers/
      index.js                default provider registry
      ipwhois.js              primary provider
      ipquery.js              fallback provider
  storage/
    cache.js                  address cache schema, freshness, TTL, v1 migration
    intelligence.js           intelligence cache + provider cooldowns
    storage.js                safe browser.storage.local wrapper
  utils/
    errors.js                 coded AppError + safe serialization
    network.js                JSON fetch, timeout, size guard, Retry-After
popup/
  popup.html                  dashboard markup
  popup.css                   380 px scrollable light/dark styles
  popup.js                    controller (messaging, rendering, copy, timers)
  format.js                   pure formatting, labels, notices, validation
  report.js                   complete plain-text report builder
  clipboard.js                verified copy with legacy fallback
tools/
  gen-icons.mjs               dependency-free PNG icon generator
  build-xpi.mjs               dependency-free XPI packager with validation
tests/                        node:test unit + integration tests and fixtures
```

Logic is separated from browser globals: storage, network, clock and IDs are
injected, so the whole pipeline runs under Node without a browser. Intelligence
providers are ordinary objects with an `id`, `name`, `homepage` and `lookup`
function; adding a provider only requires appending it to the registry.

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

`protocolVersion` is now **2**. Version 2 adds an `intelligence` object to
`IpResult`; the existing address fields and `ip:get` request are unchanged.

```js
intelligence: {
  status: "ok" | "error" | "unavailable",
  ip: "203.0.113.7" | null,
  family: "ipv4" | "ipv6" | null,
  cached: true,
  stale: false,
  fetchedAt: 1700000000000,
  provider: { id, name, homepage } | null,
  data: {
    country, countryCode, region, regionCode, city, postalCode,
    latitude, longitude, timezone, isp, organization, asn, asnOrganization
  },
  errors: [{ provider, code, message }],
  retryAfterMs: null
}
```

`data` always contains every field; unavailable values are `null`. `stale`
means the values came from the last successful lookup after a failed refresh.
`errors` keeps independent provider failures even when a fallback succeeded.

Codes: `TIMEOUT`, `NETWORK`, `HTTP_ERROR`, `RATE_LIMIT`, `INVALID_RESPONSE`,
`INVALID_IP`, `STORAGE_ERROR`, `UNKNOWN_MESSAGE`, `INVALID_MESSAGE`,
`INTERNAL`.

Rules:

- Only messages whose `sender.id` matches this extension are handled.
- Unknown or malformed messages get a structured error, not silence.
- Handler exceptions become `INTERNAL`; stacks never cross the boundary.
- `force: true` bypasses both result caches; simultaneous requests share one
  in-flight lookup, so a burst of popups still produces at most one request per
  address family and one intelligence profile.
- No fields are merged between providers, so every displayed value has a single
  attribution.

### Cache and storage

`storage.local` keys:

| Key | State |
| --- | --- |
| `ipCache` | active address cache entry |
| `lastResult` | legacy v1 address key, read once and removed after migration |
| `ipIntel` | latest intelligence attempt + last successful intelligence |
| `intelProviderCooldowns` | provider id → cooldown expiry timestamp |
| `settings` | **reserved** for future network/user preferences; not written yet |
| `ipHistory` | **reserved** for future IP history; not written yet |

Address cache:

- 60 s TTL when at least one address was resolved;
- 10 s retry window for failed attempts;
- future-dated, corrupted, or wrong-schema entries are discarded;
- expiry is recomputed from `completedAt`;
- storage read/write failures are non-fatal.

Intelligence cache:

- 1 h TTL for a successful provider response;
- 5 min failure window to avoid hammering providers;
- last success is reusable only for the same address and family;
- rate limits set a provider cooldown from `Retry-After`, defaulting to 15 min
  and capped at 24 h;
- expiry and status are recomputed from stored trusted fields.

## Development

Requires Node 20+ (tested on Node 24) and Firefox 112+ to load the extension.

```sh
npm test        # node:test suite (unit + integration, no dependencies)
npm run lint    # web-ext lint (npx web-ext)
npm run build   # dist/my-ip-1.2.0.xpi
npm run icons   # regenerate icons (only if the generator changes)
```

The test suite covers:

- IPv4/IPv6 validation edge cases and canonical IPv6 comparison
- dual-stack, IPv4-only, IPv6-only, offline, timeout, malformed responses
- real IPWhois / IPQuery IPv4 and IPv6 response fixtures
- missing intelligence fields, provider-reported failures, IP mismatches
- provider order, fallback attribution, no field merging
- intelligence cache success/failure TTLs, force refresh, stale last success
- rate-limit parsing, default/capped cooldowns, skipping cooled providers
- address cache freshness boundaries, clock skew, legacy migration
- simultaneous requests, forced refresh, stale last-known results
- storage failure paths, message envelopes, untrusted senders
- popup formatting, notices, dashboard validation, report content
- clipboard success/failure paths
- manifest integrity (version sync, permissions, referenced files, no inline
  scripts)

### Manual Firefox checks

These need a real browser and are not run in Termux:

1. Load `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on…** →
   select `manifest.json`.
2. IPv4-only network: IPv4 is shown, IPv6 says **Not available**, status is
   "IPv4".
3. Dual-stack: both addresses are shown, status is "IPv4 + IPv6".
4. Confirm the Location and Network Provider sections match the primary address
   and show **Not available** for fields the provider omits.
5. Offline: error notice, no invented addresses or intelligence.
6. Reconnect and click **Refresh**: both address and intelligence values update.
7. Wait 60 s and reopen the popup: a new address check runs while the 1 h
   intelligence cache may still be used (the Information section shows cached).
8. Click **Copy** on IPv4, IPv6, ISP and ASN, then **Copy report** and paste the
   report. Confirm unavailable fields are written as "Not available".
9. Deny clipboard access (or call from a context without user activation): the
   button reports "Copy failed" rather than "Copied".
10. Open two popups quickly: only one address pair and one intelligence request
    appear in the Network panel.
11. If a provider is rate-limited, confirm the cooldown notice/retry time and
    that the fallback source is named.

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
| `storage` | cache addresses and intelligence locally |
| `https://api.ipify.org/*` | IPv4 lookup |
| `https://api64.ipify.org/*` | IPv6 lookup |
| `https://ipwho.is/*` | primary intelligence lookup |
| `https://api.ipquery.io/*` | fallback intelligence lookup |

No clipboard permission is required: the popup copies in response to a click.

## Limits and notes

- Geolocation is approximate and provider-dependent. City-level results can be
  wrong, and coordinates are not device coordinates.
- One intelligence profile is shown: IPv4 when present, otherwise IPv6. A
  dual-stack network can have different details for each family.
- Providers can change their response shape or rate limits. The extension treats
  malformed, mismatched or unavailable data as an explicit error instead of
  inventing values.
- Firefox MV3 uses a background **event page**, not a service worker. Module
  background scripts require Firefox 112, hence `strict_min_version: "112.0"`.
- The `data_collection_permissions` key declares `"none"` for AMO. The extension
  transmits only the public IP needed for the requested lookup; it stores data
  locally and collects no browsing history.
- No runtime dependencies and no build dependencies.

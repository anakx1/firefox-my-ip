# Release Report

PROJECT: My IP — Firefox MV3 extension (`my-ip@local.example`)

VERSION: 1.8.1

RELEASE DATE: 2026-12-14

BUILD STATUS: PASS — `npm run build` packaged **116 runtime files** into
`dist/my-ip-1.8.1.xpi` (**232,474 bytes**, SHA-256
`ff5d953fb3b64e2544f02ec9aa2ca7130ab9e507c075165964949b3b20aabce9`). ZIP
integrity passed and the packaged `manifest.json` reports version `1.8.1`. No
tests, tools, dist files or documentation are inside the XPI.

LINT STATUS: PASS — `web-ext lint` reported **0 errors, 0 notices, 0 warnings**.

TEST STATUS: PASS (automated) / MANUAL BROWSER MATRIX NOT RUN — `npm test`
completed with **505 passed, 0 failed, 0 cancelled, 0 skipped, 0 todo**. Tests
use fixtures and fakes for network, WebRTC, storage, permissions, notifications
and browser events. No Firefox desktop or Android binary is available here, so
browser-only behavior remains unverified rather than marked as passed.

## Release contents

This release packages the completed Phase 0–7 work on top of the 1.8.0 feature
set:

- Reliable IPv4/IPv6 change detection. Failed families stay unknown and
  removals require two confirmations.
- Fresh forced refresh after an in-flight request, and queued cooldown
  notification delivery through alarms.
- Address-only scheduled monitoring with a 20-address LRU intelligence cache.
- Four-stream download diagnostics with an 8-second target and a hard 40 MB cap.
- Firefox 140 desktop / 142 Android minimums and correctly separated optional
  host permissions.
- Expected-network watchdog with country/ASN checks, badge state, notifications
  and popup/settings controls.
- ASN/CIDR network labels in the popup and history, included in JSON
  backup/restore.
- History insights: changes-per-week SVG chart, per-address observed spans and a
  DOM timeline. The page explicitly states that check gaps are not measured.
- Context-menu **Look up in My IP** for links and selected text, with Network
  Tools prefilled but not submitted.
- `Alt+Shift+C` command to copy the preferred current IP.
- Optional HTTPS change webhook with payload preview, single-host permission
  request, bounded retries, token redaction and a test button.

## Security audit

PASS with documented residual risks.

- **Manifest and permissions:** required API permissions are `storage`, `alarms`,
  `contextMenus` and `clipboardWrite`. The `copy-current-ip` command is declared.
  Optional API permission: `notifications`. The 15 required hosts remain limited
  to address, intelligence, diagnostics and RDAP services. Optional hosts are
  `https://bash.ws/*`, `https://*.bash.ws/*`, `https://dns.google/*` and
  `https://*/*` for user-entered endpoint/webhook hosts. The user grants a
  specific hostname at runtime; Firefox match patterns cover all ports.
- **Webhook gate:** delivery is disabled by `WEBHOOK_SENDING_APPROVED = false`
  until the data-collection permission proposal is approved. The test button and
  background service both enforce the gate. The URL and token are never included
  in the payload, preview, history exports or returned diagnostics; delivery
  errors log only a generic message.
- **External requests:** fixed endpoints are limited to ipify, IPWhois, IPQuery,
  optional ipapi.is, Cloudflare speed/DoH, Google DoH by opt-in, bash.ws by
  opt-in, RDAP.org and registry RDAP hosts. HTTPS endpoint checks and the webhook
  use user-granted optional host permissions. The webhook is inactive pending
  approval.
- **API key/token handling:** the optional ipapi.is key remains page-memory only.
  The webhook bearer token is stored locally in preferences and sent only in an
  Authorization header to the configured endpoint. Neither is exported or logged.
- **Input validation:** addresses, CIDR/subnet values, DoH names, RDAP targets,
  endpoint URLs, message payloads, webhook URLs and history imports are validated
  before use. History import remains bounded and merge-only.
- **DOM/XSS:** no runtime `innerHTML`, `outerHTML`, `insertAdjacentHTML`,
  `document.write`, `eval`, `new Function`, inline event handlers or inline
  styles were added. Pages use external module scripts and `textContent`/DOM
  construction. Imported text is never interpreted as HTML.
- **Response safety:** JSON/text clients enforce bounded streaming reads.
  Download diagnostics enforce the hard byte cap and cancel streams that exceed
  it.
- **Storage safety:** caches, history, preferences, activity summaries, labels
  and watchlist state are bounded. Storage failures are surfaced without
  throwing or fabricating values.
- **Dependencies:** no runtime npm dependencies and no build dependencies.
  `npm ls --omit=dev` is empty; the XPI is built by a zero-dependency ZIP writer.
- **Privacy disclosures:** README documents local history, labels, provider
  requests, notification exposure, optional keys, endpoint scope, history gaps,
  webhook behavior, Android limitations and the pending data-collection
  proposal.

## Functional and failure matrix

| Area | Automated evidence | Browser-only status |
| --- | --- | --- |
| IPv4/IPv6 lookup, dual-stack fallback, stale cache | lookup, cache and integration tests pass | Unverified live network |
| Intelligence providers, fallback, LRU cache, cooldowns | engine, provider and storage tests pass | Unverified live providers |
| Connectivity, latency, speed and data accounting | diagnostics tests pass | Unverified real endpoints |
| WebRTC exposure, DNS observation, exposure and baseline | privacy tests pass with fakes | Unverified real browser/STUN/permission behavior |
| History recording, retention, monitoring, notifications | history/notification tests pass | Unverified suspension and OS notifications |
| History import/export and labels | import/export/schema tests pass | Unverified file picker/download |
| Network tools, DNS/RDAP, endpoint checks | tools tests pass | Unverified live DoH/RDAP and permission prompts |
| Settings, copy, theme/density, labels, watchdog | preference and HTML tests pass | Unverified Android layout and restart |
| Context menu and keyboard shortcut | target/action tests pass with fakes | Unverified real Firefox and Android |
| Webhook validation, preview, retries and gate | webhook tests pass with fakes | Delivery intentionally untested live; gate closed |
| Offline, timeout, rate limit, permission denial, storage failure | failure-path tests pass | Unverified live browser prompts |

## Incomplete features and known limitations

- No code-level Phase 0–7 feature is intentionally unfinished except webhook
  delivery, which is deliberately inoperable pending data-collection approval.
- Manual Firefox desktop and Firefox Android validation is incomplete because no
  Firefox binary is installed. Permission prompts, real WebRTC, DNS observation,
  notifications, alarms during suspension, browser restart, clipboard/download
  dialogs, context-menu behavior, shortcut conflicts, storage events and Android
  layout remain unverified.
- The webhook has not sent a live request. Host permission, retry behavior,
  timeout handling and token-header delivery need a disposable HTTPS receiver
  after approval.
- DNS observation is limited to the browser path through bash.ws; it is not a
  system-wide DNS leak test.
- WebRTC exposure depends on browser policy, mDNS, STUN reachability and firewalls.
- Endpoint and webhook host permissions cover the granted hostname on all ports.
- Notifications can expose IP/ISP details on lock screens when enabled.
- Optional ipapi.is reputation requires a user-supplied key and coverage is
  provider-dependent.
- History import is a merge, not a destructive restore.
- Monitoring alarms may be delayed or skipped while Firefox is suspended or
  closed; missed checks are not backfilled.
- Speed results are approximate and are not a guaranteed line rate.
- History observations are not continuous uptime; gaps between checks are not
  measured.
- `data_collection_permissions` still declares `["none"]`. Proposed:
  `["locationInfo", "personallyIdentifyingInfo"]`, with `["locationInfo"]` as the
  possible minimum. This remains unapplied pending approval and blocks webhook
  delivery.

## External API dependencies

- Address lookup: `api.ipify.org`, `api64.ipify.org`, `api6.ipify.org`.
- Network intelligence: `ipwho.is`, `api.ipquery.io`; optional keyed reputation:
  `api.ipapi.is`.
- Diagnostics/speed and connectivity: `speed.cloudflare.com`.
- DNS-over-HTTPS: `cloudflare-dns.com` by default; `dns.google` only after
  optional permission.
- DNS resolver observation: `bash.ws` and `*.bash.ws`, only after optional
  permission.
- RDAP: `rdap.org` plus `rdap.arin.net`, `rdap.db.ripe.net`, `rdap.apnic.net`,
  `rdap.lacnic.net`, `rdap.afrinic.net`, `rdap.registro.br`.
- WebRTC STUN: `stun.cloudflare.com:3478`, `stun.l.google.com:19302`.
- User-entered HTTPS endpoints and webhooks, only with optional per-host
  permission.
- Webhook delivery is currently disabled.

## Required permissions

- Required API permissions: `storage`, `alarms`, `contextMenus`, `clipboardWrite`.
- Required host permissions: `https://api.ipify.org/*`,
  `https://api64.ipify.org/*`, `https://api6.ipify.org/*`,
  `https://ipwho.is/*`, `https://api.ipquery.io/*`,
  `https://speed.cloudflare.com/*`, `https://api.ipapi.is/*`,
  `https://cloudflare-dns.com/*`, `https://rdap.org/*`,
  `https://rdap.arin.net/*`, `https://rdap.db.ripe.net/*`,
  `https://rdap.apnic.net/*`, `https://rdap.lacnic.net/*`,
  `https://rdap.afrinic.net/*`, `https://rdap.registro.br/*`.
- Optional API permission: `notifications`.
- Optional host permissions: `https://bash.ws/*`, `https://*.bash.ws/*`,
  `https://dns.google/*`, `https://*/*`.
- Command: `copy-current-ip`, suggested key `Alt+Shift+C`.

PACKAGE LOCATION: `/data/data/com.termux/files/home/firefox-my-ip/dist/my-ip-1.8.1.xpi`

RELEASE READINESS: **CONDITIONAL — automated release candidate.** All automated
gates pass and the package is structurally valid. Complete the README manual
checklist on real Firefox desktop and Android before calling the build
production-ready. Do not enable webhook delivery until the data-collection
permission proposal is approved and tested against a disposable endpoint.

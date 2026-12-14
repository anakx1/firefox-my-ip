# Release Report

> **Updated 2026-12-14:** The existing GitHub `v1.8.0` release asset was replaced
> with a package built from `main` at commit `171388c`. Current verification is
> **505/505 tests passed**, `web-ext lint` **0 errors / 0 warnings**, **116
> runtime files**, **232,474 bytes**, SHA-256
> `05dd51b4e1773cf6f08e1527290d680ef2544c039d5da8d440bdfedbc2fe9509`.
> The release now includes Phases 0–7. The webhook remains disabled pending
> data-collection approval. The original 2026-12-09 report below is retained as
> the historical release audit; the published `v1.8.0` tag itself was not moved.

PROJECT: My IP — Firefox MV3 extension (`my-ip@local.example`)

VERSION: 1.8.0

BUILD STATUS: PASS — `npm run build` packaged 107 runtime files into `dist/my-ip-1.8.0.xpi` (202,963 bytes; SHA-256 `55758cadcd7435da2ed4f915ca3094a8281a7fb33f4fa32c319ec3616e06ae31`). ZIP integrity passed, `manifest.json` reports version `1.8.0`, MV3 module background, 15 required host permissions, 5 optional permissions, and all five icon sizes. No tests, tools, dist files or documentation are inside the XPI.

LINT STATUS: PASS — `npm run lint` (`web-ext lint`) reported **0 errors, 0 notices, 2 warnings**. Both warnings are expected: `KEY_FIREFOX_UNSUPPORTED_BY_MIN_VERSION` and `KEY_FIREFOX_ANDROID_UNSUPPORTED_BY_MIN_VERSION` for `data_collection_permissions`, which requires Firefox 140/142 while `strict_min_version` remains `112.0` for MV3 module background support.

TEST STATUS: PASS (automated) / MANUAL BROWSER MATRIX NOT RUN — `npm test` completed with **446 passed, 0 failed, 0 cancelled, 0 skipped, 0 todo** in the Node `node:test` suite. Tests use fixtures and fakes for network, WebRTC, storage, permissions, notifications and browser events. No Firefox desktop or Firefox Android binary is available in this environment, so the browser-only checklist below is explicitly unverified rather than marked as passed.

SECURITY AUDIT: PASS with documented residual risks.

- **Manifest and permissions:** required permissions remain only `storage` and `alarms`. The 15 host permissions are used by address lookup, intelligence/reputation, diagnostics and RDAP. Optional permissions remain `https://bash.ws/*`, `https://*.bash.ws/*`, `https://dns.google/*`, `https://*/*` and `notifications`. No new host permission was added in 1.8.0. All declared host patterns were checked against runtime URLs.
- **External requests:** fixed endpoints are limited to ipify, IPWhois, IPQuery, optional ipapi.is, Cloudflare speed/DoH, Google DoH by opt-in, bash.ws by opt-in, RDAP.org and registry RDAP hosts. The endpoint checker can contact a user-entered host only through a per-host optional permission prompt; Firefox grants that host on all ports, which is now documented.
- **API key handling:** the optional ipapi.is key is sent only to `api.ipapi.is` in an Authorization header. It is not written to `storage.local`, history, diagnostics summaries, privacy summaries or exported reports. The password input is cleared after each run and on page unload.
- **Input validation:** IP, CIDR, subnet, DoH names, RDAP targets, endpoint URLs, message payloads and history imports are validated before use. History import is capped at 5,000,000 characters and 2,000 records, normalizes every record with the existing strict schema, deduplicates IDs and merges only.
- **DOM/XSS:** no runtime `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `new Function`, inline event handlers or inline styles were found. Pages use external module scripts, local assets and `textContent`/DOM construction. Imported text is never interpreted as HTML.
- **Response safety:** JSON/text clients now enforce bounded streaming reads and cancel oversized bodies. The speed download test has a hard 5 MB cap, rejects an oversized Content-Length before reading, and cancels streams that exceed the cap.
- **Clipboard and downloads:** copy success is reported only after the Clipboard API or fallback actually succeeds. Export downloads are user-initiated, object URLs are revoked, and no automatic file is written.
- **Storage safety:** local records are bounded. Address cache TTL is 60 s (10 s failure); intelligence is one address-specific cache with 1 h/5 min TTLs and provider cooldowns capped at 24 h; history defaults to 500 records/90 days with a hard 2,000 records/3,650 days limit; preferences, baseline and activity summaries are single bounded records. Storage failures are surfaced without throwing or fabricating values.
- **Dependencies:** no runtime npm dependencies and no build dependencies. `npm ls --omit=dev` is empty; the XPI is built by a zero-dependency custom ZIP writer.
- **Privacy disclosures:** README documents local history, third-party services, notification lock-screen exposure, optional key handling, endpoint host scope, DNS-test limits and no-security-score behavior.

### Functional and failure matrix

| Area | Automated evidence | Browser-only status |
| --- | --- | --- |
| IPv4/IPv6 lookup, dual-stack fallback, stale cache | lookup, cache, background integration tests pass | Unverified live network |
| Network intelligence, providers, fallback, caching, cooldowns | engine, provider, normalization, storage tests pass | Unverified live providers |
| Connectivity and latency diagnostics | diagnostics connectivity/latency tests pass | Unverified real endpoints |
| Download/upload speed, cancellation, timeout, byte limits | speed tests pass, including oversized Content-Length and stream cancellation | Unverified real download measurement |
| WebRTC exposure | WebRTC unit tests with fake RTC/fixtures pass | Unverified real browser/STUN behavior |
| DNS resolver observation | DNS leak tests pass with simulated service | Unverified bash.ws and permission prompt |
| IP exposure, VPN/proxy indicators, reputation, baseline | privacy unit/report tests pass | Unverified live providers and UI |
| History recording, change detection, retention, store failures | history recorder/store/schema tests pass | Unverified real storage events |
| Monitoring, alarms, notifications, restart reconciliation | monitoring/notification/service tests pass | Unverified suspension and OS notifications |
| History export/import | export/import/store/message tests pass | Unverified file picker and real download |
| Subnet/CIDR, validator, DNS lookup, reverse DNS, RDAP | network-tools tests pass | Unverified live DoH/RDAP |
| HTTPS endpoint checks and host permission | endpoint/http tests pass; direct request gesture preserved | Unverified real permission prompt/CORS behavior |
| Settings, preferences, dashboard sections, theme/density | preference and HTML tests pass | Unverified Android layout and browser restart |
| Clipboard, report/export downloads | clipboard/report tests pass with fakes | Unverified clipboard and download prompts |
| Offline, slow network, timeout, unavailable API, rate limits, malformed responses | offline, network, provider, diagnostics and privacy tests pass | Unverified live failure conditions |
| Invalid input, permission denial, storage failure, cancellation | validation, permission-denial, storage-failure and cancellation tests pass | Unverified browser prompts |
| Background suspension, browser restart, monitoring interruption | restart/reconciliation/overlap tests pass with fakes | Unverified real Firefox lifecycle |
| Side-effect-free Tools/Privacy lookups | message, request-manager, integration and HTML tests pass | Unverified in-page behavior |
| Protocol and package | protocol version 4, manifest/package version, packaging tests pass | XPI loads not verified |

IMPLEMENTED FEATURES:

- Public IPv4/IPv6 detection with explicit partial, stale, offline and error states.
- Provider-sourced network intelligence with fallback, caching, cooldowns and attribution.
- Connectivity, HTTP latency and optional download/upload diagnostics with data accounting and plain-text reports.
- Privacy dashboard with WebRTC candidates, limited DNS observation, IPv4/IPv6 exposure, VPN/proxy indicators, optional reputation and saved baseline.
- Local IP history with change summaries, search/filter, retention, monitoring alarms, optional notifications, CSV/JSON export and merge-only validated JSON import.
- Network tools: arbitrary IP lookup, IPv4 subnet/CIDR math, IP validation/classification, DoH lookups, reverse DNS, RDAP and HTTPS endpoint checks.
- Customizable dashboard, theme/density, copy format, preferred IP family, providers, refresh interval and section visibility.
- Shared message protocol version 4 with `history:import`, `recordHistory` and `includeIntelligence` options.
- Bounded response reading, bounded download testing, API-key clearing and gesture-safe DNS permission prompting.

INCOMPLETE FEATURES:

- No code-level Phase 1–8 feature is intentionally unfinished or silently disabled.
- Manual Firefox desktop and Firefox Android validation is incomplete because no Firefox binary is installed. Permission prompts, real WebRTC, DNS observation, notifications, alarms during suspension, browser restart, clipboard/download dialogs, storage events and Android layout remain unverified.
- Live third-party API availability and live response shapes were not re-tested against the real services in this phase; fixtures and fakes were used.

KNOWN LIMITATIONS:

- DNS observation is limited to the browser path through bash.ws; it is not a system-wide DNS leak test.
- WebRTC exposure depends on browser policy, mDNS, STUN reachability and firewalls; missing candidates do not prove safety.
- Endpoint host permission covers the entered hostname on all ports, not only the typed port.
- Notifications can expose IP/ISP details on lock screens when enabled.
- Optional ipapi.is reputation requires a user-supplied key and coverage is provider-dependent.
- History import is a merge, not a destructive restore; duplicate IDs and invalid/retention-excluded records are skipped.
- History rendering is bounded by the 2,000-record cap and search is debounced, but very large histories may still be slower on low-end Android devices.
- Monitoring alarms may be delayed or skipped while Firefox is suspended or closed; missed checks are not backfilled.
- Speed results are approximate and not a guaranteed line rate.
- Firefox 112–139 do not understand `data_collection_permissions`, producing the two documented lint warnings.

EXTERNAL API DEPENDENCIES:

- Address lookup: `api.ipify.org`, `api64.ipify.org`, `api6.ipify.org`.
- Network intelligence: `ipwho.is`, `api.ipquery.io`; optional keyed reputation: `api.ipapi.is`.
- Diagnostics/speed and connectivity: `speed.cloudflare.com`.
- DNS-over-HTTPS: `cloudflare-dns.com` by default; `dns.google` only after optional permission.
- DNS resolver observation: `bash.ws` and `*.bash.ws`, only after optional permission.
- RDAP: `rdap.org` plus `rdap.arin.net`, `rdap.db.ripe.net`, `rdap.apnic.net`, `rdap.lacnic.net`, `rdap.afrinic.net`, `rdap.registro.br`.
- WebRTC STUN: `stun.cloudflare.com:3478`, `stun.l.google.com:19302`.
- User-entered HTTPS endpoints, only with per-host optional permission.

REQUIRED PERMISSIONS:

- Required API permissions: `storage`, `alarms`.
- Required host permissions: `https://api.ipify.org/*`, `https://api64.ipify.org/*`, `https://api6.ipify.org/*`, `https://ipwho.is/*`, `https://api.ipquery.io/*`, `https://speed.cloudflare.com/*`, `https://api.ipapi.is/*`, `https://cloudflare-dns.com/*`, `https://rdap.org/*`, `https://rdap.arin.net/*`, `https://rdap.db.ripe.net/*`, `https://rdap.apnic.net/*`, `https://rdap.lacnic.net/*`, `https://rdap.afrinic.net/*`, `https://rdap.registro.br/*`.
- Optional permissions: `https://bash.ws/*`, `https://*.bash.ws/*`, `https://dns.google/*`, `https://*/*` (per-host endpoint checks), `notifications`.

FILES CHANGED:

- Runtime: `manifest.json`, `background/history-service.js`, `background/message-handler.js`, `background/request-manager.js`, `history/history.html`, `history/history.js`, `modules/diagnostics/format.js`, `modules/diagnostics/runner.js`, `modules/diagnostics/speed.js`, `modules/history/store.js`, `modules/history/import.js` (new), `modules/network-tools/http.js`, `modules/privacy/http.js`, `modules/utils/body.js` (new), `modules/utils/network.js`, `network-tools/network-tools.html`, `network-tools/network-tools.js`, `privacy/privacy.html`, `privacy/privacy.js`, `package.json`.
- Documentation: `README.md`, `CHANGELOG.md` (new), `RELEASE_REPORT.md` (new).
- Tests: `tests/background.integration.test.mjs`, `tests/body.test.mjs` (new), `tests/dashboard-html.test.mjs`, `tests/diagnostics.speed.test.mjs`, `tests/history-html.test.mjs`, `tests/history.import.test.mjs` (new), `tests/history.message.test.mjs`, `tests/history.service.test.mjs`, `tests/message-handler.test.mjs`, `tests/network-tools-html.test.mjs`, `tests/privacy-html.test.mjs`, `tests/request-manager.test.mjs`.
- Package: `dist/my-ip-1.8.0.xpi` (generated).

PACKAGE LOCATION: `/data/data/com.termux/files/home/firefox-my-ip/dist/my-ip-1.8.0.xpi`

RELEASE READINESS: **CONDITIONAL — automated release candidate, not production-ready yet.** All automated gates pass and the package is structurally valid, but critical Firefox desktop/Android behaviors were not manually verified in this environment. Do not publish as production-ready until the README manual checklist is completed on real Firefox desktop and Android, especially permission prompts, WebRTC, DNS observation, alarms during suspension, browser restart, notifications, clipboard/download dialogs and Android layout.

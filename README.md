# My IP — Firefox extension

A small Manifest V3 extension that shows your public IP address and a complete
network dashboard. The compact toolbar popup links to dedicated overview,
network identity, diagnostics, privacy, history, network tools and settings
pages with shared navigation, reusable cards, persisted appearance and provider
preferences. Diagnostics cover connectivity, HTTP latency and optional speed
tests. The privacy dashboard covers WebRTC candidate exposure, a limited DNS
resolver observation, IPv4/IPv6 exposure comparison, VPN/proxy indicators and
optional IP reputation. Address detection remains independent for IPv4 and IPv6,
and the dashboard adds provider-sourced location, timezone, ISP, organization and
ASN details with explicit unavailable and stale states. Local IP history records
real address changes, preserves ISP/ASN context, and supports optional
alarm-based monitoring, notifications, retention limits and CSV/JSON export with
validated JSON restore. The network tools page adds arbitrary IP lookup, IPv4
subnet/CIDR math, IP
classification, DNS-over-HTTPS, reverse DNS, RDAP registration data and HTTPS
endpoint checks.

![globe icon](icons/ip-128.png)

## What it does

- Click the globe icon to see your public IP address and network intelligence.
- **IPv4** comes from `https://api.ipify.org`; **IPv6** comes from the
  IPv6-only `https://api6.ipify.org`. The IPv6 row is always visible and says
  **Not available** when the network has no IPv6 address. A failed IPv6 lookup
  is treated as an unknown family, not as a warning about the whole connection.
- Intelligence is resolved for one primary address: **IPv4 if available,
  otherwise IPv6**. The source address and family are shown in the dashboard.
- **IPWhois** (`https://ipwho.is`) is the default primary intelligence provider.
  **IPQuery** (`https://api.ipquery.io`) is the default fallback. Both are
  no-key services. Settings can keep automatic fallback or pin either provider;
  the dashboard and tools then contact only the selected provider.
- Intelligence fields: country, country code, region, region code, city, postal
  code, coordinates, timezone, ISP, organization, ASN and ASN organization.
  Missing values are always displayed as **Not available**; nothing is guessed.
- **Copy** works for IPv4, IPv6, ISP, ASN, tool results and the complete
  plain-text report. Settings choose value-only, labeled or small-JSON copy text
  and can hide copy buttons. A denied clipboard permission falls back to a hidden
  textarea and, if that also fails, reports the failure.
- **Dashboard** opens a responsive network overview with reusable cards for
  public IP, ISP, location, ASN, IPv4/IPv6 status, latency and the privacy-safe
  summaries of the last diagnostics and privacy runs. **Network Identity** opens
  the full address, location, provider and ASN detail page.
- **Settings** controls system/light/dark theme, compact/expanded density,
  automatic refresh interval, preferred address order, copy behavior, visible
  dashboard sections, intelligence and DNS providers, network labels, the
  expected country/ASN watchdog, an optional change webhook, monitoring,
  notifications, retention and local data management. General preferences save
  automatically.
- **Diagnostics** opens a dedicated page with internet, IPv4 and IPv6 checks,
  endpoint availability, five-sample HTTP latency, and optional download/upload
  speed tests. Every measurement uses actual bytes and elapsed time; failures
  and cancellations are shown explicitly.
- **Privacy** opens a dedicated dashboard with WebRTC candidate analysis, a
  limited DNS resolver observation, IPv4/IPv6 exposure comparison, VPN/proxy
  indicators, an explicit saved-IP baseline, and optional IP reputation. Each
  check reports Passed, Warning, Failed, Not tested, or Inconclusive. No
  aggregate security score is calculated.
- **History** opens a local timeline of real observations: current and previous
  IP addresses, ISP/ASN, timestamps, change status, labels and details. It also
  shows a DOM/SVG timeline, changes per week and the first-to-last observed time
  for each address. Search, filters, selected/full CSV and JSON export, validated
  JSON import, selected-record deletion, and clearing all history are available.
  Imports merge into the existing local history and labels, skip invalid records
  and existing IDs, and never replace the current history. Monitoring,
  notification and retention controls live on the Settings page so all
  preferences are in one place. Observed time is not continuous uptime: checks
  can be missing between records, and gaps are not measured.
- **Network labels** are local rules for Home, Office, VPN or any other name.
  Each label matches one ASN or one IPv4/IPv6 CIDR. The popup shows matching
  labels, the history table and timeline show them per record, and JSON history
  exports include the label definitions for restore. Label rules are never sent
  to a provider.
- **Tools** opens a searchable page with eight independent utilities: arbitrary
  IP lookup, IPv4 subnet calculator, IPv4 CIDR calculator and breakdown, IP
  validator/classifier, DNS-over-HTTPS lookup, reverse DNS/PTR, WHOIS/RDAP, and an
  HTTPS endpoint checker. Each tool validates input, shows real results, has
  loading/error states, usage instructions and a copy action.
- The Tools page is **stateless**. Tool results are not written to the address
  cache, intelligence cache, history or storage. The current-IP card reuses the
  existing `ip:get` message with `recordHistory: false` and
  `includeIntelligence: false`, so it does not create history, send a
  notification or contact an intelligence provider. Arbitrary lookups never
  replace the popup profile.
- History is **manual by default**. Optional monitoring can run every 5, 15, 30
  or 60 minutes through Firefox alarms and is configured in Settings. It is
  opt-in, is best-effort while Firefox is suspended or closed, and never uses an
  in-memory timer.
- Optional notifications cover IP changes, IPv4 becoming unavailable, IPv6
  becoming available, and ISP changes. They are off by default, requested only
  when enabled, combined per observation, deduplicated, and rate-limited. Changes
  during the 10-minute cooldown are persisted and delivered as one summary by an
  alarm after the cooldown.
- **Expected network watchdog** is off by default. It compares successful,
  non-stale intelligence with an optional expected two-letter country code
  and/or ASN. A mismatch adds a warning to the popup and sends at most one
  notification per distinct mismatch; the toolbar badge shows the current
  country code and turns red on a mismatch. Unknown or failed intelligence is
  never treated as a mismatch. This is an interval check, not a kill switch: it
  cannot block traffic or disconnect a VPN, and it only runs on refreshes and
  monitoring checks.
- **Quick actions** add a right-click **Look up in My IP** item for links and
  selected text, plus a keyboard shortcut to copy the current address. Links and
  hostnames open the DNS tool; IP selections open the IP lookup tool. The value
  is prefilled only and is never submitted automatically. Both actions are
  skipped on Firefox for Android, where `contextMenus` and `commands` are not
  available.
- **Change webhook** is an off-by-default HTTPS POST after a confirmed IP
  address change. The payload contains the previous and current addresses,
  ISP/ASN and the change summary. The URL and bearer token are local settings,
  are never included in exports or logs, and are not part of the payload. A test
  button and payload preview are provided. Delivery is currently **disabled
  pending data-collection permission approval**; configuring an endpoint does
  not start sending.
- **Refresh** bypasses the address and intelligence result caches. Provider
  rate-limit cooldowns are still respected.
- Address results are cached for **60 seconds** and failures retry after
  **10 seconds**. Intelligence results are cached for **1 hour**, failed
  intelligence attempts for **5 minutes**, and a rate-limited provider is
  cooled down using `Retry-After` (default **15 minutes**, capped at
  **24 hours**).
- History is stored locally with a default cap of **500 records** and **90 days**
  of retention. Both limits are configurable. Only successful, non-stale
  observations are recorded; unchanged values do not create duplicate rows.
- If a refresh fails, the last known addresses and intelligence stay visible but
  are clearly labelled **last known**. They are never presented as fresh.
- Partial failures are explicit: one address family failing does not hide the
  other, and an intelligence failure does not hide the addresses.
- Theme can follow the OS or be forced to light or dark. The same setting and
  compact density apply to the popup and every full-page dashboard. The 380 px
  popup scrolls when its content is taller than the window.

No accounts, no tracking, no analytics, no remote assets. Network requests are
limited to address lookups, the selected intelligence provider, user-initiated
diagnostics, privacy checks or network tools, and the opt-in change webhook
(which remains disabled pending approval).

## Privacy

- Location data is **approximate** and comes directly from the third-party
  provider named in the dashboard and report. It is not device GPS data.
- To fetch intelligence, the extension sends your **public IP address** directly
  to the listed provider. It does not send browsing history, page contents,
  form data, cookies or identifiers.
- The primary request asks IPWhois only for the fields shown in the dashboard.
- Results are stored locally in `browser.storage.local` and are not uploaded by
  the extension.
- IP history is local-only. It stores addresses, ISP/ASN, timestamps, change
  metadata and any matching network labels in `storage.local`; it does not record
  browsing activity and is never sent anywhere. History exports are generated in
  the page and downloaded only when the user requests them. JSON imports are
  parsed and validated locally; no imported record or label is uploaded or used
  to contact a provider.
- Notifications use Firefox's local notification API and contain only the
  address/ISP change details shown in the history page, or the expected-network
  mismatch values when that check is enabled. Notification permission is
  optional and requested only when the user enables notifications or the
  watchdog.
- The optional change webhook would send the previous and current public
  addresses, ISP/ASN and a short change summary to the exact HTTPS host chosen by
  the user. Firefox requests optional host access for that one hostname only.
  The endpoint URL and bearer token are not included in the payload, history
  exports or logs. Delivery is disabled until the proposed data-collection
  permission change is approved; see `PROGRESS.md`.
- No browsing history is collected, and no analytics or telemetry are used.
- IPv4 and IPv6 can resolve to different locations or providers. The dashboard
  labels the single address used for the intelligence profile; it does not
  combine two profiles.
- Diagnostics contact ipify and Cloudflare directly. The optional download test
  uses **4 parallel streams** for up to **8 seconds** with a hard **40 MB** cap;
  the upload test sends **1,000,000 bytes of generated test data**. Both are off
  by default, are never run automatically, and never read or upload personal
  files. The expected data use is shown before the test starts.
- Full diagnostics results stay in page memory until exported. The dashboard
  stores only a privacy-safe last-run summary: overall status, connectivity
  statuses, latency statistics, byte totals, an error count and timestamps. No
  endpoint URLs, IP addresses, payloads or report text are included.
- Privacy checks contact the listed services only when selected and run:
  Cloudflare/Google STUN, bash.ws, IPQuery, and optionally ipapi.is. The privacy
  page stores the explicit IP baseline plus a privacy-safe last-run summary
  containing only check statuses, an error count and a timestamp. Full results
  and the optional API key stay in memory; the key is cleared after each run and
  is never saved or exported.
- The DNS test observes resolvers reached by this browser through bash.ws. It is
  not a complete system-wide DNS leak test, and browser DoH, cached answers,
  split DNS, VPN configuration and other applications are outside its scope.
- Network tools send only the values entered into the active tool: the IP
  address to the selected intelligence provider and RDAP, the DNS name to the
  selected Cloudflare or Google DoH endpoint, or the HTTPS URL to the endpoint
  origin. Google DoH requires an optional host permission that is requested when
  selected. Tool results stay in page memory and are never stored or exported
  automatically.
- The endpoint checker requests an optional host permission for the HTTPS
  hostname entered. Firefox match patterns do not restrict ports, so the grant
  covers that hostname on all ports. No request is made when the permission is
  denied. It performs HEAD or GET requests only; it does not perform raw TCP
  scans, SYN probes or port crawling.

## Architecture

```
manifest.json                 MV3, module background, minimum Firefox 140 (Android 142)
background/
  background.js               entry: wires network, caches, providers, manager, history
  message-handler.js          sender/protocol validation + response envelopes
  request-manager.js          in-flight dedupe, force bypass, address + intelligence
  history-service.js          history recording, alarms, notifications and settings
  quick-actions.js            guarded context menu, Network Tools link and copy command
  webhook-service.js          gated confirmed-change delivery and test requests
modules/
  ip/
    validation.js             strict IPv4/IPv6, canonical comparison, payloads
    ipv4.js                   IPv4 provider (api.ipify.org)
    ipv6.js                   IPv6 provider (api6.ipify.org, IPv6-only)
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
  history/
    constants.js              storage keys, defaults, limits and alarm name
    changes.js                observation comparison and change statuses
    schema.js                 strict history/settings/record validation
    store.js                  serialized local storage, pruning and deletion
    recorder.js               duplicate prevention and record construction
    insights.js               weekly changes, observed spans and timeline data
    monitoring.js             alarm reconciliation and lifecycle
    notifications.js          event selection, cooldown and notification service
    export.js                 CSV/JSON serialization
    import.js                 bounded JSON backup validation and normalization
    format.js                 history labels, filters and time formatting
  labels/
    schema.js                 ASN/CIDR label validation, matching and merging
  quick-actions/
    targets.js                selection/link parsing and Network Tools prefill URLs
  webhook/
    webhook.js                HTTPS validation, payload, preview, retries and gate
  network-tools/
    constants.js              tool limits, provider metadata and error codes
    ip-math.js                IPv4/IPv6 numeric helpers, masks and PTR names
    classify.js               public/private/loopback/link-local/reserved logic
    subnet.js                 IPv4 subnet calculation and input validation
    cidr.js                   CIDR parsing, prefix conversion and breakdown
    http.js                   timed JSON/endpoint fetch with bounded headers
    lookup.js                 stateless arbitrary-IP provider + RDAP lookup
    dns.js                    Cloudflare/Google DoH record and PTR lookup
    rdap.js                   RDAP routing, normalization and field extraction
    endpoint.js               HTTPS URL validation and endpoint checks
    format.js                 plain-text summaries for every tool
  storage/
    cache.js                  address cache schema, freshness, TTL, v1 migration
    intelligence.js           intelligence cache + provider cooldowns
    storage.js                safe browser.storage.local wrapper
  utils/
    body.js                   bounded streaming/text response reader
    errors.js                 coded AppError + safe serialization
    network.js                JSON fetch, timeout, size guard, Retry-After
  diagnostics/
    endpoints.js              fixed no-key endpoints, timeouts and payload sizes
    probe.js                  timeout/cancel-aware HTTP probe and classification
    connectivity.js           independent internet/IPv4/IPv6/endpoint checks
    latency.js                five-sample HTTP latency statistics
    speed.js                  streamed download and generated upload tests
    runner.js                 orchestration, overall status and data usage
    report.js                 exportable plain-text diagnostics report
    format.js                 diagnostic labels and measurement formatting
  privacy/
    constants.js              endpoints, timeouts, baseline key and status labels
    http.js                   abort-aware text/JSON requests for privacy providers
    ip-scope.js               public/private/special IPv4 and IPv6 classification
    candidates.js             ICE candidate parsing, deduplication and display
    webrtc.js                 RTCPeerConnection gathering, timeout and cleanup
    dns-leak.js               bash.ws resolver observation and cautious analysis
    baseline.js               explicit saved-IP baseline storage
    reputation.js             IPQuery and optional keyed ipapi.is normalization
    indicators.js             VPN/proxy, baseline and reputation status logic
    exposure.js               public candidate vs primary IP comparison
    runner.js                 privacy orchestration without an aggregate score
    report.js                 exportable plain-text privacy report
    format.js                 privacy labels, candidate and provider formatting
  settings/
    preferences.js            versioned preferences, copy format, provider mappings
    store.js                  read/write/reset preferences + appearance mirror
    activity.js               privacy-safe last diagnostics/privacy summaries
  ui/
    copy.js                   preference-aware clipboard formatting and buttons
ui/
  theme-init.js               pre-paint theme and density bootstrap
  tokens.css                  shared light/dark/compact design tokens
  base.css                    shell, navigation, cards, forms, toasts, dialogs
  icons.js                    inline SVG icons
  toast.js                    accessible notification region
  dialog.js                   accessible confirmation dialog
  shell.js                    shared navigation injection and preference wiring
dashboard/
  overview.html               reusable network summary cards
  overview.js                 live address, intelligence and activity summary
  identity.html               full network identity details
  identity.js                 detailed address/location/provider rendering
  shared.js                   dashboard preference, copy and activity helpers
  dashboard.css               dashboard-only responsive styles
settings/
  settings.html               appearance, display, copy, provider and data controls
  settings.js                 auto-save, provider permissions, monitoring and data
  settings.css                settings-only responsive styles
popup/
  popup.html                  dashboard markup
  popup.css                   380 px scrollable light/dark styles
  popup.js                    controller (messaging, rendering, copy, timers)
  format.js                   pure formatting, labels, notices, validation
  report.js                   complete plain-text report builder
  clipboard.js                verified copy with legacy fallback
diagnostics/
  diagnostics.html            dedicated diagnostics page
  diagnostics.css             responsive light/dark page styles
  diagnostics.js              controls, progress, rendering and export
privacy/
  privacy.html                dedicated privacy dashboard page
  privacy.css                 responsive light/dark dashboard styles
  privacy.js                  controls, optional permission, rendering and export
history/
  history.html                local change timeline (settings link)
  history.css                 responsive light/dark history styles
  history.js                  history loading, filtering, export/import and deletion
network-tools/
  network-tools.html          searchable utilities page
  network-tools.css           responsive light/dark tool styles
  network-tools.js            validation, requests, rendering, copy and permissions
tools/
  gen-icons.mjs               dependency-free PNG icon generator
  build-xpi.mjs               dependency-free XPI packager with validation
tests/                        node:test unit + integration tests and fixtures
```

Logic is separated from browser globals: storage, network, clock and IDs are
injected, so the whole pipeline runs under Node without a browser. Intelligence
providers are ordinary objects with an `id`, `name`, `homepage` and `lookup`
function; adding a provider only requires appending it to the registry.

### Diagnostics

The popup footer links to a dedicated extension page. Diagnostics do not use the
background message protocol and do not read or write the Phase 2 caches.

- **Connectivity:** four independent probes:
  - `https://speed.cloudflare.com/__down?bytes=0` (dual-stack)
  - `https://api64.ipify.org?format=json` (dual-stack)
  - `https://api.ipify.org?format=json` (IPv4-only hostname)
  - `https://api6.ipify.org?format=json` (IPv6-only hostname)
- **Offline classification:** the internet is reported offline only when no
  endpoint responds. HTTP errors still prove the network reached an endpoint;
  they are reported as endpoint failures, not a disconnection.
- **HTTP latency:** five samples against
  `https://speed.cloudflare.com/__down?bytes=1`, with minimum, maximum, average,
  median, successful and failed counts. This is HTTP round-trip time, not ICMP.
- **Download (optional):** opens four parallel streams to
  `https://speed.cloudflare.com/__down`, targets about 8 seconds, enforces a
  shared hard cap of 40 MB, counts actual received bytes, reports progress and
  supports cancellation. A fast link can finish at the cap before 8 seconds.

- **Download data use:** up to 40 MB, shown in the page before the test starts.
  The cap is checked while reading so parallel streams cannot exceed it.
- **Upload (optional):** sends 1,000,000 bytes of generated data to
  `https://speed.cloudflare.com/__up` using XMLHttpRequest upload progress.
  The endpoint was verified to support POST and CORS. No personal file is read.
- **Overall status:** `ok`, `degraded`, `offline`, `cancelled` or `error`.
  Speed tests left unchecked are shown as **Not run (optional)**.
- **Export:** a plain-text report with timestamps, endpoint results, latency
  statistics, speed measurements, data usage and errors. No report is stored
  unless the user exports it.

### Privacy dashboard

The popup footer also links to the privacy dashboard. It does not use the
background message protocol for its checks; it reads the current address result
with the existing `ip:get` message and keeps its own results in memory.

- **WebRTC exposure:** creates a short-lived `RTCPeerConnection` with public
  Cloudflare and Google STUN servers, gathers ICE candidates without requesting
  camera or microphone access, separates public, private and mDNS candidates,
  and closes the connection in all paths. Unsupported APIs, timeouts and
  partial candidates are explicit. A public address that differs from the
  primary lookup is **Failed**; a matching public address is **Warning** because
  it is still exposed.
- **DNS resolver observation (limited):** requests a test ID from bash.ws,
  resolves unique subdomains, then reads the resolver addresses reported by the
  service. Provider attribution (organization, ASN and country when available)
  is displayed. A leak conclusion is a **Warning**, not proof; missing or
  uninterpretable data is **Inconclusive**. This test does not inspect other
  applications, DoH, caches or split DNS, and a normal DoH lookup is never
  presented as a complete DNS leak test.
- **IPv4/IPv6 exposure:** compares public ICE candidates by family with the
  primary address lookup. A missing family on either side is a mismatch, not a
  silent pass.
- **VPN/proxy indicators:** uses IPQuery risk fields (VPN, proxy, Tor,
  hosting/datacenter) and optional keyed ipapi.is data, plus the explicit saved
  baseline. Hosting/datacenter classification is **Warning**, not proof of VPN
  use, and a changed baseline can be normal on dynamic networks.
- **IP reputation:** optional and off by default. IPQuery is the no-key default;
  ipapi.is requires a user-supplied API key. Provider values, attribution,
  errors and false-positive limitations are shown. The key is sent only as a
  `Bearer` Authorization header, is kept in page memory, and is never persisted,
  exported or logged.
- **Statuses:** `passed`, `warning`, `failed`, `not_tested`, `inconclusive`, and
  `cancelled` for interrupted checks. Overall status is `ok`, `degraded`,
  `offline`, `cancelled` or `error`. No security score is calculated.
- **Saved baseline:** the user explicitly saves the current public IP to
  `privacyBaseline` in `storage.local`. It is never updated automatically and is
  cleared only by the user.

### History and monitoring

The popup footer links to a local history page. History records are built from
the same address and intelligence results used by the dashboard; no separate
network request is made just to create a record.

- **Recorded fields:** IPv4, IPv6, ISP, ASN, observation timestamp, change
  status, structured per-field changes and a readable summary.
- **Recording rules:** only successful, non-stale results with at least one valid
  address are recorded. The first result is marked initial. Unchanged results do
  not create duplicate rows. A result older than the newest row is ignored, so a
  cached popup response cannot rewind the timeline.
- **Provider failures:** a missing ISP/ASN is never interpreted as a removal.
  The last known history row remains the comparison baseline; a value becoming
  known is recorded as `added`, not as an ISP change notification.
- **Change detection:** IPv4-only, IPv6-only, simultaneous IPv4+IPv6, ISP, ASN
  and multiple-field changes are distinguished. `deriveChangeStatus` is a pure
  function and is covered separately from storage.
- **Monitoring:** manual by default. The 5/15/30/60 minute modes are configured
  in Settings and create one stable `my-ip-monitor` alarm with both
  `delayInMinutes` and `periodInMinutes`. The background reconciles the alarm on
  startup/install, settings changes and event-page wakeups. There is no
  `setInterval` fallback.
- **Notifications:** opt-in and permission-gated. One observation produces at
  most one notification containing all applicable events. Initial observations
  are silent; a stored record signature and 10-minute cooldown suppress repeats.
  Changes observed during the cooldown are queued in `ipHistory`, merged, and
  delivered once by the `my-ip-notification` alarm when the cooldown ends.
- **Retention:** default 500 records / 90 days. The store prunes by age and count
  on append, settings changes and initialization. Two thousand records is the
  hard safety cap. Manual delete and clear are separate from settings.
- **Export:** selected records or the complete history can be downloaded as CSV
  or JSON. CSV cells are escaped and formula-prefixed fields are neutralized;
  JSON includes schema version, export time, selection and count.

### Network tools

The popup footer links to a searchable tools page. Every tool validates its input
before making a request, reports loading and error states, shows only values
returned by the named service, and has a copy action. Tool results are not stored.

- **IP lookup:** accepts any IPv4 or IPv6 address, queries the same IPWhois/IPQuery
  fallback chain as the popup, and queries RDAP in parallel. It shows country,
  region, city, ISP, organization, ASN, network range and RDAP registration
  details. The separate **Check my current IP** action uses the existing
  `ip:get` message; arbitrary lookups do not change the popup profile or caches.
- **Subnet calculator (IPv4):** accepts an address with a dotted mask, a prefix,
  or an embedded CIDR suffix. It shows network and broadcast addresses, first and
  last usable hosts, total/usable counts, subnet mask and wildcard mask. `/31` is
  treated as a point-to-point link (RFC 3021) and `/32` as a single host route.
- **CIDR calculator (IPv4):** validates a CIDR block, clears host bits, converts
  the prefix to a mask/wildcard, and can enumerate a split to a larger prefix.
  At most 256 rows are displayed; the total subnet count and truncation state are
  always shown. IPv6 subnetting is not offered.
- **IP validator:** validates IPv4/IPv6 syntax and classifies the address as
  public, private, loopback, link-local or reserved, with a reason and source
  range. IPv4-mapped IPv6 addresses classify using their embedded IPv4 address.
- **DNS lookup:** queries Cloudflare or Google Public DNS-over-HTTPS, as selected
  in Settings, for A, AAAA, MX, TXT, NS, CNAME, SOA and PTR records. It displays
  the question, provider, RCODE, records and TTL when supplied. NXDOMAIN,
  malformed responses and HTTP/rate-limit errors are explicit. DoH results can
  differ from the system resolver because of caches, split DNS, filtering or
  resolver policy.
- **Reverse DNS:** converts a valid IPv4 or IPv6 address to its `in-addr.arpa` or
  `ip6.arpa` name and queries PTR records through the same DoH provider.
- **WHOIS/RDAP:** validates the address, routes through `rdap.org`, follows the
  registry redirect, and displays network name, handle, IP range/CIDRs, version,
  type, country, registration and change dates, status, organization, abuse
  contact and ASN values that the registry actually returned. It is RDAP, not
  port-43 WHOIS.
- **Endpoint checker:** accepts an absolute HTTPS URL, including an optional port
  and path, and sends HEAD or GET. It displays the HTTP status, latency, final URL,
  redirect flag, content type and bounded response headers. A HEAD rejection
  suggests trying GET. The GET response body is cancelled immediately. This is
  not a TCP port scanner, and only HTTPS is supported.

### Quick actions and change webhook

The background registers quick actions only when the browser exposes the
corresponding APIs.

- **Context menu:** **Look up in My IP** appears for links and selected text.
  A selected URL is reduced to its hostname, a selected IP opens **IP lookup**,
  and a hostname opens **DNS lookup**. Unknown selected text is placed in the IP
  lookup field as-is. The Network Tools page reads `tool` and `value` query
  parameters, selects the tool, fills the field and focuses it. It does not run
  the lookup or make any request until the user presses the tool button.
- **Keyboard shortcut:** `Alt+Shift+C` copies the preferred current address. The
  shortcut uses `navigator.clipboard.writeText` with the `clipboardWrite`
  permission and reports nothing when the clipboard API is unavailable.
- **Android:** `contextMenus` and `commands` are not available. Installation and
  all other features continue normally; unsupported action code is never called.
- **Webhook:** the URL must be HTTPS with no embedded credentials. The browser
  requests an optional host permission for exactly that hostname when the user
  enables the webhook. Delivery is attempted only for a confirmed IPv4/IPv6
  change, never for an initial record or a provider-only change. It uses a
  bounded timeout and at most three attempts, retrying only network failures,
  408, 425, 429 and 5xx responses. The bearer token is sent in an `Authorization`
  header. The payload has schema version `1`, event `ip_changed`, the observed
  time, previous/current address snapshots, per-family change values and a short
  summary. The browser intercepts the request, so this is not a hidden channel
  and it remains disabled until the proposed data-collection permission is
  approved.
- The Settings page shows a payload preview generated from example data. It
  never includes the endpoint or token. A **Send test** button uses the stored
  endpoint but remains disabled while the approval gate is closed.

### Message protocol

Phase 8 adds `history:import` and the optional side-effect flags on `ip:get`;
the protocol is now version 4. The network tools page performs its own
user-initiated DoH, RDAP and endpoint requests and uses only the existing
`ip:get` message for the current-address card, with history recording and
intelligence disabled. Dashboard and Settings pages use the existing `ip:get`
and `history:settings:get` / `history:settings:set` messages and read general
preferences directly from `storage.local`.

Request:

```js
{ type: "ip:get", payload: { force: false } }
{ type: "ip:get", payload: { recordHistory: false, includeIntelligence: false } }
```

`recordHistory: false` skips history recording and notifications. It is used by
the Tools current-IP card and the Privacy baseline lookup. The
`includeIntelligence: false` option skips intelligence provider requests and
returns an explicit unavailable intelligence object. Both flags default to
`true` when omitted.

History requests:

```js
{ type: "history:list" }
{ type: "history:clear" }
{ type: "history:delete", payload: { ids: ["hist-..."] } }
{ type: "history:import", payload: { records: HistoryRecord[] } }
{ type: "history:settings:get" }
{ type: "history:settings:set", payload: { settings: HistorySettings } }
{ type: "webhook:test" }
```

`webhook:test` sends the stored example payload only when the webhook approval
gate is open and the one-host permission is already granted. It takes no
payload and never returns the endpoint or token.

`history:import` accepts at most 2,000 records and merges them into local
history. Invalid records and existing IDs are skipped; existing records are
never replaced or deleted by an import.

Success / failure envelopes:

```js
{ ok: true, data: IpResult | HistoryList, meta: { cached, requestId, durationMs, protocolVersion } }
{ ok: false, error: { code, message } }
```

`protocolVersion` is now **4**. Version 4 adds `history:import` and the
`recordHistory` / `includeIntelligence` request flags. Version 3 added the
history message types and `meta.history` on `ip:get` responses. Version 2 added
the `intelligence` object to `IpResult`; the address fields and basic `ip:get`
request are unchanged.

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

`history:list` data:

```js
{
  records: [
    {
      id, recordedAt, ipv4, ipv6, isp, asn,
      initial, changes: { ipv4, ipv6, isp, asn },
      changeStatus, changeSummary: []
    }
  ],
  settings: HistorySettings,
  monitoringSupported: true,
  initialized: true,
  error: null
}
```

`changeStatus` is one of `initial`, `ipv4_changed`, `ipv6_changed`,
`ip_both_changed`, `ipv4_unavailable`, `ipv6_unavailable`, `ipv6_available`,
`isp_changed`, `asn_changed`, `multiple_changes` or `unchanged`. `changes`
values for IP fields are `unchanged`, `added`, `removed` or `changed`; provider
fields are `unchanged`, `added` or `changed`. A provider value becoming known is
recorded but is not an ISP-change notification.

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
- History writes are serialized around comparison and storage, so concurrent
  popup/alarm checks cannot create duplicate initial rows.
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
| `settings` | versioned theme, density, dashboard, copy, provider and watchdog preferences |
| `vpnWatchdogState` | last mismatch signature already notified, with its timestamp |
| `lastDiagnosticsSummary` | privacy-safe summary of the last diagnostics run |
| `lastPrivacySummary` | privacy-safe summary of the last privacy run |
| `privacyBaseline` | explicit saved IPv4/IPv6 privacy baseline |
| `ipHistory` | local history records + notification dedupe/cooldown/queued-summary state |
| `historySettings` | monitoring, notifications and retention preferences |

General preference record:

```js
{
  schemaVersion: 1,
  theme: "system" | "light" | "dark",
  density: "expanded" | "compact",
  refreshInterval: 0 | 30 | 60 | 300 | 900,
  preferredIp: "auto" | "ipv4" | "ipv6",
  sections: { publicIp, isp, location, asn, connectivity, latency, diagnostics, privacy },
  copy: { showButtons: true, format: "value" | "labeled" | "json" },
  intelligenceProvider: "auto" | "ipwhois" | "ipquery",
  dnsProvider: "cloudflare" | "google",
  networkLabels: [
    { id: "label-home", name: "Home", type: "asn", value: "AS64500" },
    { id: "label-office", name: "Office", type: "prefix", value: "203.0.113.0/24" }
  ],
  watchdog: {
    enabled: false,
    expectedCountry: "" | "US",
    expectedAsn: "" | "AS64500"
  },
  updatedAt: 1700000000000
}
```

History settings:

```js
{
  schemaVersion: 1,
  monitoring: "manual" | "5" | "15" | "30" | "60",
  notifications: {
    enabled: false,
    ipChanged: true,
    ipv4Unavailable: true,
    ipv6BecameAvailable: true,
    ispChanged: true
  },
  retention: { maxRecords: 500, maxAgeDays: 90 },
  updatedAt: 1700000000000
}
```

Resetting settings restores general, provider, watchdog, monitoring,
notification and retention defaults. It deliberately preserves IP history and
the privacy baseline. Clearing local data is a separate, destructive action with
its own confirmation.

History:

- only successful, non-stale observations are stored;
- the first observation is marked `initial` and never notifies;
- unchanged IPv4, IPv6, ISP and ASN values do not create a row;
- a provider failure does not look like an ISP/ASN removal;
- records are sorted newest first, capped at 2,000 absolute maximum, and pruned
  on append, settings changes and background initialization;
- default retention is 500 records / 90 days; the UI allows 1–2,000 records and
  1–3,650 days;
- deletion and clearing are local and do not change the retention settings;
- JSON imports are limited to 5,000,000 characters and 2,000 records, are
  validated record by record, merge rather than replace, skip IDs already in
  history, and are pruned by the same retention settings;
- history JSON exports include normalized network labels; imports merge labels
  without replacing existing label definitions;
- observed time per address is the first-to-last span in recorded checks, not
  continuous uptime; gaps between checks are not measured or filled;
- changes per week count non-initial history records in the last eight weeks;
  only checks that actually ran are counted;
- storage failures are reported to the page and never prevent an IP result from
  being displayed.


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

Requires Node 20+ (tested on Node 24) and Firefox 140+ (Firefox for Android 142+) to load the extension.

```sh
npm test        # node:test suite (unit + integration, no dependencies)
npm run lint    # web-ext lint (npx web-ext)
npm run build   # dist/my-ip-1.8.1.xpi
npm run icons   # regenerate icons (only if the generator changes)
```

Release history is recorded in `CHANGELOG.md`.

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
- diagnostics connectivity classification, endpoint HTTP errors and timeouts
- latency statistics, partial failures, cancellation and missing statistics
- download byte counting, Content-Length mismatch, progress and cancellation
- upload generated payloads, progress, HTTP errors, timeouts and cancellation
- runner status aggregation, offline short-circuit and data-usage totals
- diagnostics report content, timestamps, limitations and no fabricated values
- diagnostics page structure, controls, IDs and no inline scripts
- WebRTC candidate parsing, public/private/mDNS separation, timeout, cleanup
- DNS resolver observation, failed probes, permission denial and cancellation
- IPv4/IPv6 exposure comparison, missing-family mismatches and unsupported APIs
- IPQuery/ipapi.is normalization, keyed headers, missing-key and HTTP failures
- privacy baseline validation, explicit saving and comparison
- privacy runner offline, cancellation, incomplete and provider-failure paths
- privacy status labels, no aggregate score, report content and no key leakage
- privacy page structure, controls, disclosures and no inline scripts
- history schema validation, duplicate prevention, retention and storage failures
- alarm reconciliation, monitoring lifecycle and manual/interval modes
- notification event selection, cooldowns, permission denial and payloads
- CSV/JSON export escaping, selection metadata and stable filenames
- bounded JSON import parsing, schema/shape rejection, duplicate and invalid
  record skipping, merge-only storage and retention after import
- side-effect-free `ip:get` flags for tools/privacy, including shared address
  lookups with intelligence resolved only for full requests
- streamed response limits for HTTP clients and the diagnostics download test
- history page structure, import controls, IDs, local assets and no inline scripts
- IPv4/IPv6 math, mask continuity, CIDR ranges, PTR names and classification
- subnet `/0`, `/31`, `/32`, boundary counts and input conflicts
- CIDR prefix conversion, breakdown rows, target-prefix validation and truncation
- DoH names, URLs, record/TTL normalization, NXDOMAIN and malformed responses
- RDAP normalization, registry redirects, missing fields, 404 and rate limits
- HTTPS endpoint validation, permissions, HEAD/GET, status and header capture
- HTTP timeouts, cancellation, malformed JSON, oversized bodies and rate limits
- arbitrary-IP provider fallback, RDAP-only success and total failure
- network tools page structure, all field IDs, local assets, no inline scripts,
  search/loading/error/copy controls and packaging
- preference schema validation, nested merging, copy formats, provider mappings,
  appearance mirrors, storage failures and change subscriptions
- privacy-safe diagnostics/privacy summaries, sensitive-field exclusion, save,
  read and clear paths
- dashboard overview/identity structure, reusable cards, shared navigation,
  settings controls, theme/density tokens, focus styles and responsive rules
- intelligence provider filtering, selected-provider cache reuse and safe
  fallback when preferences are unavailable
- Cloudflare/Google DoH provider selection and custom endpoint compatibility
- context-menu target extraction, Network Tools prefill URLs, guarded install
  without Android APIs and clipboard command copying
- webhook HTTPS validation, credential rejection, payload/preview redaction,
  permission checks, bounded retries, permanent-error handling and the approval
  gate
- manifest integrity (version sync, permissions, commands, referenced files, no
  inline scripts) and diagnostics/privacy/history/network-tools packaging

### Manual Firefox checks

These need a real browser and are not run in Termux:

1. Load `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on…** →
   select `manifest.json`.
2. Open **Dashboard**. Confirm every section uses the shared navigation and
   that the Overview and Network Identity pages show different levels of detail.
3. In **Settings**, switch between system, light and dark themes, toggle compact
   density, hide a dashboard card, change the preferred address order and copy
   format. Reload all pages and confirm the choices persist.
4. Confirm the popup remains compact at 380 px and that its Dashboard and
   Settings links open the correct pages. Check a narrow desktop window and
   Firefox Android. Android may expose fewer page/tab APIs; anchor navigation
   must remain usable when the tabs API is absent.
5. Return to the overview after a diagnostics or privacy run and confirm the
   Latency, Diagnostics and Privacy cards show the saved summary without storing
   addresses, resolvers, keys or report text.
6. IPv4-only network: IPv4 is shown, IPv6 says **Not available**, status is
   "IPv4".
7. Dual-stack: both addresses are shown, status is "IPv4 + IPv6".
8. Confirm the Location and Network Provider sections match the primary address
   and show **Not available** for fields the provider omits.
9. Offline: error notice, no invented addresses or intelligence.
10. Reconnect and click **Refresh**: both address and intelligence values update.
11. Wait 60 s and reopen the popup: a new address check runs while the 1 h
   intelligence cache may still be used (the Information section shows cached).
12. Click **Copy** on IPv4, IPv6, ISP and ASN, then **Copy report** and paste the
   report. Confirm unavailable fields are written as "Not available".
13. Deny clipboard access (or call from a context without user activation): the
   button reports "Copy failed" rather than "Copied".
14. Open two popups quickly: only one address pair and one intelligence request
    appear in the Network panel.
15. If a provider is rate-limited, confirm the cooldown notice/retry time and
    that the fallback source is named.
16. Open **Diagnostics** from the popup footer. Confirm it opens in a new tab
    and that **Run Diagnostics** completes connectivity and HTTP latency.
17. On an IPv4-only network, confirm IPv6 is **Unavailable**, the internet is
    still reachable, and the overall status is **Degraded**, not offline.
18. Disconnect the network and run diagnostics: confirm **Offline**, no latency
    or speed values are invented, and the report includes endpoint errors.
19. Enable the optional download and/or upload test. Confirm progress, actual
    byte counts, Mbps values, data usage, and that **Cancel Test** stops the
    active transfer.
20. Export the report and confirm timestamps, endpoint results, latency
    statistics, speed results or **Not run (optional)**, and error details.
21. In Firefox's Network panel, confirm the diagnostics page makes only the
    listed ipify/Cloudflare requests and does not request personal files.
22. Open **Privacy** from the popup footer. Confirm it opens in a new tab and
    **Run Privacy Check** asks for the optional bash.ws host permission.
23. On a browser with working WebRTC, confirm public and private ICE candidates
    are distinguished and a public address that differs from the primary lookup
    is **Failed**. On a browser without `RTCPeerConnection`, confirm WebRTC is
    **Not tested**, not a fabricated pass.
24. Allow the optional DNS permission and confirm resolver organization/ASN
    attribution and the limited-test disclosure. Deny it and confirm the DNS
    card says **Not tested** with no request to bash.ws.
25. Disconnect the network and run the privacy check: confirm **Offline**, no
    candidate or resolver data is invented, and the other cards are explicit.
26. Save a baseline, change networks if possible, and confirm the indicator card
    reports a changed baseline without claiming that a VPN is active.
27. Select ipapi.is without a key and confirm the reputation result is
    **Inconclusive** and no keyless request is sent. Add a key, run again, and
    confirm the request uses an Authorization header while the exported report
    contains no key.
28. Trigger a provider failure (for example, block IPQuery) and confirm the
    other checks remain visible and the affected result is **Inconclusive**.
29. Export the privacy report and confirm statuses, provider attribution,
    timestamps, limitations and **No security score is calculated**.
30. Open **History** from the popup footer. Confirm the current record, previous
    addresses, ISP/ASN and timestamps are shown. Click **Check now** twice
    without changing networks and confirm no duplicate row is added.
31. Change networks or use a VPN endpoint, click **Check now**, and confirm the
    new row has the correct change status and details. Test search and each
    filter, including ISP/ASN/IPv4/IPv6 changes.
32. Select one or more rows and export selected CSV/JSON; then export the full
    history. Confirm real values, timestamps, change summaries and record IDs,
    and that no key or unrelated browsing data appears. Clear history, import
    the JSON export, and confirm the records return. Import the same file again
    and confirm existing IDs are skipped. Tamper with one record and confirm it
    is skipped, then confirm malformed JSON and a file over the 5,000,000
    character limit are rejected without changing history.
33. In **Settings**, set monitoring to 5 minutes and confirm the state shows an
    alarm-backed interval. Reload or reopen the extension and confirm the alarm
    is reconciled. In manual mode confirm the alarm is removed.
34. In **Settings**, enable notifications, grant the optional permission, and
    trigger an IP or ISP change. Confirm one combined notification appears.
    Trigger another change during the cooldown and confirm it is queued, then
    delivered as one summary after the cooldown; disable notifications and
    confirm no further alerts.
35. In **Settings**, set a low record cap and short retention, then confirm old
    records are pruned without breaking the History page. Delete selected
    records and clear all history from History; confirm Settings and monitoring
    remain unchanged. Test **Reset settings** and confirm it preserves history
    and the privacy baseline, while **Clear all local data** removes both.
36. Simulate a storage failure (for example, block extension storage or use a
    constrained quota) and confirm the page reports a storage warning while
    still showing any available records and the live IP dashboard still works.
37. Open **Tools** from the popup footer. Confirm the page opens in a new tab,
    search filters the tool tabs, clearing search restores them, and every tool
    has **How to use**, loading, error and copy states.
38. In **IP lookup**, click **Check my current IP** and confirm the current IPv4
    and IPv6 values are shown separately. Confirm the action adds no History row,
    sends no notification and makes no intelligence-provider request. Use each
    available address button and confirm the lookup marks whether it matches the
    current connection.
39. Look up `8.8.8.8` and `2001:4860:4860::8888`. Confirm location, ISP/ASN,
    network range, RDAP organization/registration fields and copy output. Confirm
    missing fields say **Not available** and the popup profile is unchanged.
40. In **Subnet calculator**, test `192.168.1.10` with `255.255.255.0`,
    `192.168.1.10/24`, `/31`, `/32`, `/0`, an invalid mask and conflicting CIDR
    and mask inputs. Confirm the arithmetic, notes and validation errors.
41. In **CIDR calculator**, test `10.20.30.40/22`, convert the prefix to mask and
    wildcard, split `10.0.0.0/8` to `/10`, and split `0.0.0.0/0` to `/32`.
    Confirm only 256 rows are shown and the truncation note appears.
42. In **IP validator**, test public, private, loopback, link-local and reserved
    IPv4 and IPv6 addresses, including `::ffff:192.168.1.1`. Confirm invalid input
    is rejected without a classification.
43. In **DNS lookup**, test A, AAAA, MX, TXT, NS, CNAME, SOA and PTR for real
    names. Confirm the query, provider, records and TTLs are shown. Test an
    NXDOMAIN name and an invalid name; confirm the errors are explicit. Select
    Google Public DNS in Settings, confirm the optional permission request, and
    repeat a lookup; deny it once and confirm Cloudflare remains selected.
44. In **Reverse DNS**, test `8.8.8.8`, an IPv6 address and an address without a
    PTR record. Confirm the generated PTR name and no-record state are correct.
45. In **WHOIS/RDAP**, test `8.8.8.8`, `1.1.1.1`, `193.0.0.1` and
    `200.160.2.3`. Confirm registry routing, range, organization, dates, status,
    CIDRs and copy output. Confirm an address without registration data reports a
    not-found error, not fabricated fields.
46. In **Endpoint checker**, test `https://example.com`, an endpoint with a
    non-default port and path, a 404 endpoint and a HEAD-rejecting endpoint.
    Confirm the host-permission prompt names the entered hostname, status,
    latency, final URL and headers are shown, and GET is suggested when needed.
    Remember that Firefox grants the host on all ports, not only the entered port.
47. Deny the endpoint host permission and confirm no request is made. Confirm
    `http://` input is rejected and the page states that this is not a TCP port
    scanner.
48. In Firefox's Network panel, confirm tool requests go only to the listed
    services/endpoint; confirm tool results do not appear in storage or history.
    Test copy success and clipboard denial for at least one tool.
49. Right-click a normal link and choose **Look up in My IP**. Confirm Network
    Tools opens on the DNS tab with the link hostname filled in and no request
    has started. Press the tool button explicitly and confirm the lookup runs.
50. Select an IPv4 and IPv6 address, use the same context menu, and confirm the
    IP lookup tab is prefilled. Select a URL and a hostname and confirm they open
    DNS. Confirm a link with a non-HTTP scheme is ignored.
51. Press `Alt+Shift+C` in Firefox and paste into an editor. Confirm the preferred
    current address was copied. Change the preferred family in Settings and
    repeat. Check `about:addons` → gear → **Manage Extension Shortcuts** to change
    the key if it conflicts with another shortcut.
52. On Firefox Android, confirm the extension still starts, the popup and pages
    work, and no context-menu or command error appears in the console.
53. In **Settings**, open **Change webhook**. Confirm the enable checkbox and
    **Send test** are disabled and the section says approval is required. Enter a
    valid HTTPS endpoint and token, leave the field, reload Settings, and confirm
    they persist locally.
54. Press **Preview payload** and confirm the JSON shows previous/current
    addresses, ISP/ASN and change values, but no endpoint URL or token. Confirm
    previewing starts no request. Try an HTTP URL and a URL with embedded
    credentials; both must be rejected.
55. While delivery is gated, confirm no webhook request occurs after an IP
    change, history export, settings export/log or test click. Do not flip the
    approval constant until the data-collection permission proposal is accepted.

### Expected network watchdog

- In **Settings**, enable the watchdog, grant the optional notifications
  permission, set an expected country code and ASN that match the current
  connection, then refresh. Confirm the popup has no mismatch warning, the
  toolbar badge shows the current country code, and no mismatch notification
  is sent.
- Use a VPN or another network so the country or ASN differs. Confirm the popup
  shows the expected and actual values, the badge turns red, and one mismatch
  notification appears. Refresh again with the same mismatch and confirm no
  duplicate notification. Return to a matching network and confirm the warning
  clears; switch away again and confirm a new mismatch notifies once.
- Disable or block the intelligence provider and confirm a failed lookup is
  shown as unavailable/last known, never as a mismatch, and does not turn the
  badge red. Confirm the page states that this is an interval check, not a kill
  switch.
- On Firefox Android, confirm the popup warning still appears if the badge is
  not visible and that no unsupported badge API error breaks the lookup.

## Install and distribution

56. Open `about:debugging#/runtime/this-firefox`.
57. Click **Load Temporary Add-on…** and select `manifest.json` or the `.xpi`.
58. The add-on is removed when Firefox restarts.

For a permanent install the `.xpi` must be signed. Submit the packaged file at
<https://addons.mozilla.org/developers/> as an **unlisted** add-on (free) and
install the signed file, or use `npx web-ext run --source-dir .` for
auto-reloading during development.

## Permissions

| Permission | Why |
| --- | --- |
| `storage` | cache addresses/intelligence and store local IP history/settings |
| `alarms` | opt-in 5/15/30/60 minute monitoring; no in-memory timer |
| `contextMenus` | right-click **Look up in My IP** for links and selected text |
| `clipboardWrite` | keyboard shortcut copies the current address without a page gesture |
| `notifications` (optional) | user-enabled IP/ISP change and expected-network mismatch notifications |
| `https://api.ipify.org/*` | IPv4 lookup and IPv4 connectivity probe |
| `https://api64.ipify.org/*` | dual-stack connectivity probe |
| `https://api6.ipify.org/*` | IPv6 lookup and IPv6-only connectivity probe |
| `https://ipwho.is/*` | primary intelligence lookup |
| `https://api.ipquery.io/*` | fallback intelligence and privacy risk lookup |
| `https://api.ipapi.is/*` | optional keyed privacy reputation lookup |
| `https://speed.cloudflare.com/*` | endpoint availability, HTTP latency, optional download/upload tests |
| `https://cloudflare-dns.com/*` | user-initiated DNS-over-HTTPS and reverse DNS lookups |
| `https://rdap.org/*` | RDAP bootstrap routing for user-initiated registration lookups |
| `https://rdap.arin.net/*`, `https://rdap.db.ripe.net/*`, `https://rdap.apnic.net/*`, `https://rdap.lacnic.net/*`, `https://rdap.afrinic.net/*`, `https://rdap.registro.br/*` | RDAP registry redirects |
| `https://bash.ws/*`, `https://*.bash.ws/*` | optional, user-granted DNS resolver observation |
| `https://*/*` (optional) | endpoint checker and change webhook; permission is requested for the entered/configured hostname (all ports) |

`clipboardWrite` is used by the keyboard shortcut and is not requested at
runtime; the popup's click-triggered copy still uses `navigator.clipboard` with
its hidden-textarea fallback. The popup opens
diagnostics/privacy/history/tools with `tabs.create` for URLs inside the
extension, so no `tabs` permission is required. The bash.ws host permission and
`notifications` are optional and requested from the user when their features are
enabled. Optional hosts are declared with `optional_host_permissions`, which
Firefox supports from version 128. The endpoint checker and webhook share the
`https://*/*` optional entry; each requests only the hostname entered or
configured, although Firefox match patterns grant that hostname on all ports.
Access is not granted until the user approves that request. WebRTC STUN traffic
uses the browser's built-in STUN client and needs no host permission. Firefox
does not allow `alarms` to be optional, so it is a required permission.

## Limits and notes

- Geolocation is approximate and provider-dependent. City-level results can be
  wrong, and coordinates are not device coordinates.
- One intelligence profile is shown: IPv4 when present, otherwise IPv6. A
  dual-stack network can have different details for each family.
- Providers can change their response shape or rate limits. The extension treats
  malformed, mismatched or unavailable data as an explicit error instead of
  inventing values.
- Firefox MV3 uses a background **event page**, not a service worker. The
  manifest's compatibility floor is driven by the newest required keys:
  `host_permissions` needs Firefox 101, `optional_host_permissions` needs 128,
  and `data_collection_permissions` needs Firefox 140 on desktop and Firefox for
  Android 142. The manifest therefore declares 140 desktop and 142 Android.
- The `data_collection_permissions` key currently declares `"none"` for AMO.
  The extension transmits the public IP needed for the requested lookup and
  user-initiated diagnostics or privacy checks; it stores data locally and
  collects no browsing history. A proposed replacement value is recorded in
  `PROGRESS.md` and is not applied without maintainer approval. The change
  webhook would additionally transmit the same address/ISP/ASN change data to a
  user-chosen endpoint, but delivery remains disabled pending that approval.
- Firefox for Android 142+ is declared. `contextMenus` and keyboard `commands`
  are not available on Firefox for Android, so quick actions are skipped there.
  Action badges may not be displayed on every Android build; badge updates are
  best-effort. All other core pages use APIs available on Android.
- Webhook delivery is best-effort. A closed browser, a failed host-permission
  grant or an endpoint outage can miss a change; the extension does not queue
  webhooks or retry after the bounded attempts. Endpoint certificates must be
  valid because plain HTTP and certificate bypasses are not offered.
- HTTP latency is not an ICMP ping. The browser does not expose ICMP, and the
  four connectivity hostnames are used to test address families indirectly.
- Speed results are approximate and include TCP/TLS, server and protocol
  overhead. They are not a guaranteed line rate, and endpoint availability can
  change the result.
- Optional speed tests consume up to about 41,000,000 bytes per run when both
  are selected: the download test has a hard 40 MB cap and the upload test sends
  1 MB. They are off by default and can be cancelled.
- WebRTC exposure depends on browser policy, mDNS protection, STUN reachability
  and network firewalls. A missing public candidate does not prove that WebRTC
  is safe; it only means none was observed by this test.
- The DNS observation is limited to the browser path through bash.ws and is not
  a complete system-wide DNS leak test. Bash.ws is a third-party service.
- VPN/proxy and reputation coverage is incomplete and can produce false
  positives or false negatives, especially for residential proxies,
  self-hosted VPNs, shared addresses and carrier-grade NAT.
- The saved baseline compares public addresses only. A changed address can be
  normal on mobile or dynamic networks and is not proof of VPN use.
- IP history is a local observation log, not a complete network audit. It only
  stores checks that actually ran through this extension, so gaps are expected
  in manual mode or while Firefox is closed/suspended.
- Monitoring uses `browser.alarms`; Firefox may delay or skip an alarm when the
  browser is closed, sleeping or under load. A missed check is not backfilled or
  invented. Files are not downloaded until the user clicks an export button.
- History JSON import is a merge, not a destructive restore. Duplicate IDs,
  invalid records and records excluded by current retention settings are
  skipped, and existing history is never overwritten.
- Notifications are best-effort and permission-dependent. A 10-minute cooldown
  and per-record signature suppress repeated alerts; changes during the cooldown
  are persisted and sent as one alarm-driven summary afterward. If alarms are
  unavailable, the summary is sent on the next eligible notification. Notification
  text can include IP and ISP details, which may be visible on the operating
  system lock screen; disable notifications when that exposure is unacceptable.
- Subnet and CIDR breakdown are IPv4-only. IPv6 is supported by the validator,
  reverse DNS and lookup tools but not by IPv4 subnet arithmetic.
- DNS results come from Cloudflare DoH and are not a system resolver query. They
  can differ because of caches, split DNS, DoH policy, filtering and resolver
  location. TXT/SOA data is displayed as returned by the service. DNS names must
  be ASCII; use punycode for internationalized names.
- RDAP availability and field completeness depend on the responsible registry.
  `rdap.org` routes to that registry, and the extension does not infer missing
  organization, registration, status or ASN fields. Some registries may rate-limit
  or block automated requests.
- The endpoint checker performs HTTPS HEAD/GET requests only. It cannot scan
  arbitrary TCP ports, run raw sockets, send SYN packets or prove that a service is
  safe. HTTPS-only means plain HTTP endpoints cannot be tested. Redirects are
  followed, the GET body is cancelled after headers, and response headers are
  bounded for display.
- Endpoint requests require the optional host permission for the entered
  hostname. Firefox grants that hostname on all ports. A denied permission
  prevents the request. A granted permission allows the extension to inspect the
  HTTP response even when the endpoint does not send CORS headers; this does not
  remove the server's own authorization rules.
- Network tool requests and results are ephemeral. They are not stored in
  `storage.local`, added to history, or included in any diagnostic/privacy report.
- No runtime dependencies and no build dependencies.

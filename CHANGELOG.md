# Changelog

All notable changes to the My IP Firefox extension are recorded here. Versions
follow a simple local release sequence; the extension is not published to AMO by
this repository.

## 1.8.0 — 2026-12-09

### Added

- Validated JSON history import with merge-only restore. Imports are limited to
  5,000,000 characters and 2,000 records, skip invalid records and existing IDs,
  and apply the current retention settings.
- Import controls on the History page with an explicit confirmation step and
  imported/skipped counts.
- `history:import` message support and protocol version 4.
- Side-effect-free `ip:get` options: `recordHistory` and
  `includeIntelligence`. Tools' current-IP check and the Privacy baseline lookup
  no longer create history, send notifications or contact intelligence providers.
- Bounded streaming response reader for JSON/text HTTP clients. Oversized bodies
  are cancelled instead of being fully buffered.
- A hard byte limit for the optional diagnostics download test, including
  Content-Length rejection and stream cancellation.
- Additional tests for import validation, side-effect-free lookups, bounded
  bodies, download limits and protocol version 4.

### Changed

- The Privacy page now requests the DNS host permission directly from the click
  flow, preserving the Firefox user gesture.
- The ipapi.is API key input is cleared after every privacy run as well as on
  page unload.
- Endpoint-check documentation now states that Firefox grants the entered
  hostname on all ports, not only the port in the URL.
- README manual checks and limitations updated for import/restore, stateless
  lookups, download limits, notification lock-screen exposure and permission
  scope.

### Security and privacy

- History imports never replace or delete existing records.
- Imported records are normalized with the same strict address, timestamp,
  change and text validation used by local history storage.
- The extension still declares no runtime npm dependencies and requests no new
  host permissions.

## 1.7.0 — 2026-12-09

- Added the customizable network dashboard, shared navigation and Settings page.
- Added appearance, density, copy-format, provider, dashboard-section,
  monitoring, notification and retention preferences.
- Added privacy-safe last diagnostics and privacy summaries to the dashboard.

## 1.6.0 — 2026-12-09

- Added IPv4 subnet/CIDR tools, IP classification, DNS-over-HTTPS, reverse DNS,
  RDAP registration lookup and HTTPS endpoint checks.

## 1.5.0 — 2026-12-09

- Added local IP history, change detection, retention, CSV/JSON export, optional
  alarms-based monitoring and notifications.

## 1.4.0 — 2026-12-09

- Added the privacy dashboard: WebRTC candidates, DNS resolver observation,
  IPv4/IPv6 exposure, VPN/proxy indicators, saved baseline and optional keyed
  reputation.

## 1.3.0 — 2026-12-09

- Added the diagnostics page: connectivity, HTTP latency, optional speed tests,
  data usage and plain-text report export.

## 1.2.0 — 2026-12-09

- Added network intelligence with provider fallback, caching and cooldowns.

## 1.1.0 — 2026-12-09

- Added the full dashboard, identity page, report export and copy formatting.

## 1.0.0 — 2026-12-09

- Initial public-IP popup with IPv4/IPv6 detection, caching and manual refresh.

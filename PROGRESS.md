# Progress

Source baseline: version 1.8.0. Work proceeds in the order defined by the user's Phase 0-7 request.

## Phase 0: Rules and tests

Status: complete.

- Added `AGENTS.md` with the required project rules.
- Confirmed `package.json` already uses `"type": "module"` and the `node:test` runner.
- Confirmed existing `tests/` coverage for `modules/ip`, `modules/history`, and `background/request-manager.js`, including mocked network clients and storage areas. No extension code was changed.
- Verification: 446 tests passed; `web-ext lint` reported 0 errors and 2 version-related warnings to address in Phase 4.

## Phase 1: False IP changes

Status: complete.

- A failed IPv4/IPv6 request is now an unknown family. It cannot create a removal or notification.
- Removals require two consecutive confirmed absences. The confirmation counters persist in the history object without changing the history schema version, so existing data remains readable.
- Cached results are explicitly skipped and cannot advance a removal counter.
- IPv6 now uses `https://api6.ipify.org`. An IPv6-only endpoint failure with a healthy IPv4 result is informational, not a partial-warning state, while the family remains unknown to history.
- Updated lookup, cache, integration, recorder, notification-service tests and the privacy/report and README text.
- Verification: 451 tests passed; `web-ext lint` reported 0 errors and the same 2 Phase 4 version warnings.

## Phase 2: Refresh and notifications

Status: complete.

- A forced refresh now waits for any unforced request, then starts one fresh forced address + intelligence lookup. Multiple forced callers share that request, and address-only forced callers behave the same way.
- Notification cooldown changes are persisted in `ipHistory` notification state and merged with deduplication. A `my-ip-notification` alarm sends one summary after the cooldown; a missed alarm is folded into the next eligible notification or flushed during initialization.
- Added tests for forced address/intelligence refreshes, queued cooldown summaries, alarm scheduling/flush, and persisted queued state.
- Verification: 455 tests passed; `web-ext lint` reported 0 errors and the same 2 Phase 4 version warnings.

## Phase 3: Efficiency

Status: complete.

- Scheduled monitoring now uses `forceAddress: true`, so the address refreshes but intelligence uses the IP-keyed cache until it expires or the address changes. The manual Refresh button still forces both.
- Intelligence storage is a v2 container with at most 20 IP entries and LRU promotion on read. The old single-entry `ipIntel` schema is migrated on read; malformed or oversized data is discarded safely.
- The optional download test now uses four parallel streams, an 8-second target and a shared hard cap of 40 MB. Cancellation aborts every stream, progress is aggregated, and the expected data use is disclosed before starting.
- Added tests for address-only forcing, the 20-IP LRU and migration, parallel stream requests, the hard cap, runner data usage, and the diagnostics disclosure.
- Verification: 460 tests passed; `web-ext lint` reported 0 errors and the same 2 Phase 4 version warnings.


## Phase 4: Compatibility

Status: complete.

- Raised `browser_specific_settings.gecko.strict_min_version` from `112.0` to `140.0`. The newest required manifest key is `data_collection_permissions`, introduced in Firefox 140. Other floors are MV3 `host_permissions` (Firefox 101), module background scripts (Firefox 112), and `optional_host_permissions` (Firefox 128).
- Declared Firefox for Android 142+ with `browser_specific_settings.gecko_android.strict_min_version`, because Android gained `data_collection_permissions` in 142. Lint no longer warns about either target.
- Moved optional origin patterns from `optional_permissions` to `optional_host_permissions`. `optional_permissions` now contains only `notifications`; no origin remains in the wrong key.
- Android compatibility review for APIs used or planned: `contextMenus` and keyboard `commands` are unsupported on Firefox for Android, so Phase 7 quick actions must be skipped there. `action` is mirrored to Android but badges may not be visible on every build, so Phase 5 badge updates must be best-effort. `notifications`, `alarms`, `tabs`, `permissions`, `storage`, WebRTC STUN, and `optional_host_permissions` are available on the declared Android floor.
- Data collection review: `data_collection_permissions.required` still says `["none"]`, which does not match the core IP/location flow. The extension automatically sends the public IP to lookup providers and receives approximate location, ISP/ASN, and reputation data; user-initiated DNS/RDAP/diagnostics also send the queried address or hostname to third parties. Proposed value for approval: `required: ["locationInfo", "personallyIdentifyingInfo"]`. Rationale: location is returned by the intelligence providers, and the public IP is transmitted as identifying network data. If Mozilla classifies an IP address as technical rather than identifying data, `["locationInfo"]` is the minimum. **Not applied pending approval.**
- Updated manifest tests and the privacy/network-tools manifest assertions to enforce the new key separation and version floors. Updated the README compatibility, Android limitation, and speed data-use notes.

## Phase 5: VPN watchdog and badge

Status: complete.

- Added an off-by-default expected-network watchdog to general preferences: `watchdog.enabled`, an optional two-letter `expectedCountry`, and an optional `expectedAsn`. Country and ASN inputs are normalized and validated; both can be used together or independently.
- Added a pure evaluator that compares only successful, non-stale intelligence. Failed, stale, missing or incomplete intelligence is `unknown` and never becomes a mismatch. A known difference still counts if another expected field is unavailable.
- The popup now shows an inline warning naming the expected and actual country/ASN, and repeats that this is an interval check, not a kill switch. Settings contains the same disclosure and requests the optional notifications permission when the watchdog is enabled.
- The background watchdog service publishes the country code to the toolbar badge and uses red only for a mismatch. Missing badge APIs or failed badge calls are non-fatal. It sends at most one mismatch notification per distinct expected/actual mismatch, persists the notified signature in `vpnWatchdogState`, and clears it after a match. A provider outage leaves the previous signature intact so the same mismatch does not notify again.
- Added `vpnWatchdogState` to clear-all/reset cleanup, and documented the feature, storage key, permissions and manual checks.
- Android: badge updates remain best-effort because Android may not display them; the popup warning and notifications do not depend on a visible badge.
- Verification: 474 tests passed; `web-ext lint` reported 0 errors and 0 warnings.

## Phase 6: Labels and history insights

Status: complete.

- Added local network labels to general preferences. Each label has a name and one ASN or IPv4/IPv6 CIDR matcher; values are normalized (`AS64500`, network-aligned CIDR) and limited to 50 labels.
- Settings now manages labels with add/remove controls and validation. Matching rules are evaluated in the popup and per history record; the history table, current-IP card and timeline show the labels.
- History JSON exports include the normalized label definitions and label count. JSON import validates and merges labels without replacing existing IDs; old exports without labels remain valid.
- Added a pure history-insights module and a history page section with an SVG changes-per-week chart, per-address first-to-last observed spans, and a DOM timeline. The page states that gaps between checks are not measured and that observed time is not continuous uptime.
- Search includes matched label names. Labels reset with general settings and are removed by Clear all local data.
- Verification: 488 tests passed; `web-ext lint` reported 0 errors and 0 warnings.

## Phase 7: Quick actions and webhook

Status: complete, with webhook delivery intentionally inoperable pending approval.

- Added a `contextMenus` quick action for links and selected text. A selected IP opens the IP lookup tool, a hostname or URL opens DNS, and unknown text is placed in the lookup field without being submitted. The Network Tools page reads `tool` and `value` query parameters, selects the matching tab, fills (and focuses) the field, and shows that nothing was sent until the user presses the tool action.
- Added the `copy-current-ip` command with suggested key `Alt+Shift+C`. It copies the preferred current address through `navigator.clipboard.writeText` and adds the `clipboardWrite` permission. Clipboard failure is non-fatal.
- All context-menu and command setup is feature-detected. Firefox Android, where `contextMenus` and `commands` are unavailable, installs the rest of the extension normally and never calls the unsupported APIs.
- Added webhook preferences: HTTPS-only endpoint, optional bearer token, enabled intent, and a Settings section with URL/token fields, payload preview, test button and approval notice. URL credentials are rejected; the test button does not bypass the gate.
- Webhook delivery is gated by `WEBHOOK_SENDING_APPROVED = false`. While closed, configuration can be stored locally but no send path, including the test button, can run.
- When enabled after approval, delivery runs only after a recorded, confirmed IPv4/IPv6 change. It checks the single-host optional permission, uses a 5-second timeout, and makes at most three attempts, retrying only network failures, 408, 425, 429 and 5xx. Initial records and provider-only changes are skipped.
- Payload schema version 1 contains the observed time, previous/current address snapshots, per-family changes and a bounded summary. The URL and token are never in the payload, history exports, preview or return values; delivery errors log only a generic message.
- Added `contextMenus` and `clipboardWrite` to required permissions, the `copy-current-ip` command to the manifest, and documentation/manual checks. `data_collection_permissions` remains `["none"]`.
- Verification: 505 tests passed; `web-ext lint` reported 0 errors and 0 warnings.

## Approval queue

- Proposed `data_collection_permissions` change remains unapplied: `required: ["locationInfo", "personallyIdentifyingInfo"]`, with `["locationInfo"]` as the minimum if Mozilla does not classify an IP address as identifying data. This blocks webhook delivery, which is already implemented but gated off. Phase 7 permissions (`contextMenus`, `clipboardWrite`, the keyboard command and optional single-host webhook access) were pre-approved by the user.
- Manual Firefox checks still need a real desktop browser, an Android build, and (after approval) a disposable HTTPS webhook receiver. These are listed in `README.md`; no live webhook request was made in Termux.

## Verification log

- Phase 0: `npm test` 446/446 passed. `npx web-ext lint` 0 errors, 2 warnings.
- Phase 1: `npm test` 451/451 passed. `npx web-ext lint` 0 errors, 2 warnings.
- Phase 2: `npm test` 455/455 passed. `npx web-ext lint` 0 errors, 2 warnings.
- Phase 3: `npm test` 460/460 passed. `npx web-ext lint` 0 errors, 2 warnings.
- Phase 4: `npm test` 460/460 passed. `npx web-ext lint` 0 errors, 0 warnings.
- Phase 5: `npm test` 474/474 passed. `npx web-ext lint` 0 errors, 0 warnings.
- Phase 6: `npm test` 488/488 passed. `npx web-ext lint` 0 errors, 0 warnings.
- Phase 7: `npm test` 505/505 passed. `npx web-ext lint` 0 errors, 0 warnings.

## Release packaging

- Version 1.8.1 packages the completed Phase 0–7 work. Tests remain 505/505 and `web-ext lint` remains 0 errors/0 warnings.
- Package: `dist/my-ip-1.8.1.xpi`, 116 runtime files, 232,474 bytes, SHA-256 `ff5d953fb3b64e2544f02ec9aa2ca7130ab9e507c075165964949b3b20aabce9`.
- Published as tag/release `v1.8.1`: https://github.com/anakx1/firefox-my-ip/releases/tag/v1.8.1
- The original `v1.8.0` tag remains unchanged. Its release asset was previously refreshed, but `v1.8.1` is the current package.

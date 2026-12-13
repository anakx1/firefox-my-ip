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
- Verification: 460 tests passed; `web-ext lint` reported 0 errors and the same 2 Phase 4 version warnings."})


## Phase 4: Compatibility

Status: pending.

## Phase 5: VPN watchdog and badge

Status: pending.

## Phase 6: Labels and history insights

Status: pending.

## Phase 7: Quick actions and webhook

Status: pending.

## Approval queue

Nothing yet.

## Verification log

- Phase 0: `npm test` 446/446 passed. `npx web-ext lint` 0 errors, 2 warnings.
- Phase 1: `npm test` 451/451 passed. `npx web-ext lint` 0 errors, 2 warnings.
- Phase 2: `npm test` 455/455 passed. `npx web-ext lint` 0 errors, 2 warnings.
- Phase 3: `npm test` 460/460 passed. `npx web-ext lint` 0 errors, 2 warnings.

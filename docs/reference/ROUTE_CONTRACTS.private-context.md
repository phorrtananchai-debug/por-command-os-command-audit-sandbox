# Legacy Command Route Contracts

## `GET /api/commands`

Returns HTTP 200 JSON directly from `commandsQueue`. Current seed order is low, medium, high. New non-duplicate submissions are inserted with `unshift`. There are no query parameters, pagination controls, limit, or cursor.

## `POST /api/commands`

| Case | Status | Shape/observed details |
| --- | --- | --- |
| Valid accepted envelope | 201 | `{ success: true, command, validationErrors: [] }`; accepted `add_watchlist_item` fixture returns `Draft`, `LOW`, `approvalRequired: false`, and a 64-character lowercase SHA-256 hash. |
| Invalid/minimal `{ action }` | 422 | `{ success: false, command, validationErrors }`; command is still prepended/audited with `Failed`, generated `cmd-*` ID, default schema version, `requestedBy: 'unknown'`, payload `{}`, and empty hash. |
| Truthy duplicate idempotency key | 400 | `{ success: false, error: "Duplicate idempotency key detected: '<key>'", code: 'DUPLICATE_IDEMPOTENCY' }`; no new command/audit append. |

The validator requires truthy command ID, schema version, requested timestamp, requested-by, originating agent, domain, action, idempotency key, and payload. Accepted action-specific payload validation runs after those checks. Defaults are applied only when constructing the stored legacy queue record, not before the validator.

## `POST /api/commands/:id/approve`

| Case | Status | Shape/observed details |
| --- | --- | --- |
| Missing ID | 404 | `{ success: false, error: 'Command not found' }` |
| Reachable non-HIGH command | 200 | `{ success: true, dryRun: true, persisted: false, externalWritePerformed: false, writeAccessRequired: true, message, command }`; command status becomes `Blocked - Write Access Required`. |
| HIGH command wrong/missing phrase | 400 | `{ success: false, error }`, where error embeds the generated exact phrase. |
| Repeated approval | 200 | No status guard; state remains `Blocked - Write Access Required` and another audit is appended. |

## `POST /api/commands/:id/reject`

| Case | Status | Shape/observed details |
| --- | --- | --- |
| Missing ID | 404 | `{ success: false, error: 'Command not found' }` |
| Any reachable command | 200 | `{ success: true, message: 'Command rejected successfully.', command }`; status becomes `Rejected`. |
| Repeated rejection | 200 | No terminal-state guard; another audit is appended with prior status `Rejected`. |

## Legacy audit append contract

`appendAuditEntry` is a separate process-global append. Create writes `COMMAND_SUBMITTED`, approve writes `COMMAND_APPROVED_DRY_RUN`, and reject writes `COMMAND_REJECTED`. It generates audit ID and timestamp, but there is no HTTP audit read route or transaction boundary.

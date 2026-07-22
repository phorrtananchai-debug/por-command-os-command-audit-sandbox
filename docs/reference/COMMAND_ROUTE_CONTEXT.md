# Private Command route context (sanitized)

The private server currently registers the following four protected Express routes inline, after `express.json()` and a protected middleware mounted on `/api/commands`:

- `GET /api/commands`: returns the process-local `commandsQueue` array as JSON.
- `POST /api/commands`: validates an incoming legacy envelope, rejects duplicate queue idempotency keys with `400` and `{ success: false, error, code: "DUPLICATE_IDEMPOTENCY" }`, appends a legacy audit entry, pushes onto the queue, then returns `201` or `422` with `{ success, command, validationErrors }`.
- `POST /api/commands/:id/approve`: returns `404` for a missing command; requires a case-insensitive phrase for HIGH-risk commands; sets `Blocked - Write Access Required`; appends a dry-run audit; returns `{ success: true, dryRun: true, persisted: false, externalWritePerformed: false, writeAccessRequired: true, message, command }`.
- `POST /api/commands/:id/reject`: returns `404` for a missing command; sets `Rejected`; appends a legacy audit; returns `{ success: true, message: "Command rejected successfully.", command }`.

This legacy ownership is intentionally not presented as a persistent implementation. The typed `CommandService` uses server-derived `CommandServiceContext` and is separately documented in `COMMAND_AUDIT_CONTRACT.md`. Integration must preserve externally characterized route shapes while removing `commandsQueue` and direct `appendAuditEntry` ownership only after route parity tests pass.

The private server’s middleware order is: JSON parser, protected middleware for `/api/commands`, then the four Command handlers. Client-supplied actor and partition values must never be used as authoritative inputs during the cutover.

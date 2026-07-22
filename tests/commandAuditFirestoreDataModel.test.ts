import assert from 'node:assert/strict';
import test from 'node:test';
import { commandAuditPaths, idempotencyKeyHash } from '../src/server/firestore/commandAuditPaths';
import { deserializeIdempotencyClaim, deserializeStoredAuditEvent, deserializeStoredCommand, serializeIdempotencyClaim, serializeStoredAuditEvent, serializeStoredCommand } from '../src/server/firestore/commandAuditSerialization';

const partition = { environment: 'development' as const, workspaceAccount: 'por@example.com', workspaceMode: 'Demo' as const };
const command = { commandId: 'cmd-1', schemaVersion: '1', requestedAt: '2026-07-23T00:00:00.000Z', requestedBy: 'por@example.com', requestedByUid: 'por', originatingAgent: 'test', domain: 'Portfolio', action: 'add_watchlist_item', idempotencyKey: 'unsafe/key', payload: { symbol: 'VTI' }, partition, status: 'Draft' as const, riskLevel: 'LOW' as const, approvalRequired: false, validationErrors: [], auditLog: [], proposedChange: { hash: 'a'.repeat(64), preview: 'VTI' } };
const audit = { auditId: 'audit-1', occurredAt: '2026-07-23T00:00:00.000Z', partition, commandId: command.commandId, eventType: 'COMMAND_SUBMITTED' as const, previousStatus: 'None', nextStatus: 'Draft', actor: 'por@example.com', proposedChangeHash: command.proposedChange.hash, reason: 'test', evidenceReferences: [] };

test('Firestore data model paths are deterministic, partitioned, and safe', () => {
  const first = commandAuditPaths(partition); assert.equal(first.command('cmd/1'), commandAuditPaths(partition).command('cmd/1')); assert.notEqual(first.root, commandAuditPaths({ ...partition, workspaceMode: 'Live' }).root); assert.notEqual(first.root, commandAuditPaths({ ...partition, workspaceAccount: 'อื่น@example.com' }).root); assert.equal(first.idempotencyClaim('unsafe/key'), `${first.idempotency}/${idempotencyKeyHash('unsafe/key')}`); assert.match(first.idempotencyClaim('unsafe/key'), /[a-f0-9]{64}$/); assert.throws(() => commandAuditPaths({ ...partition, workspaceAccount: '   ' }));
});

test('Firestore Command, Audit, and idempotency serializers round trip and reject corruption', () => {
  const stored = serializeStoredCommand(command); const roundTrip = deserializeStoredCommand(stored, command.commandId); assert.deepEqual(roundTrip, command); stored.proposedChange.preview = 'mutated'; assert.equal(command.proposedChange.preview, 'VTI'); assert.throws(() => deserializeStoredCommand({ ...stored, status: 'bad' })); assert.throws(() => deserializeStoredCommand({ ...stored, requestedAt: 'invalid' })); assert.throws(() => deserializeStoredCommand({ ...stored, partition: { ...partition, workspaceMode: 'bad' } })); assert.throws(() => deserializeStoredCommand(stored, 'other'));
  const storedAudit = serializeStoredAuditEvent(audit); assert.deepEqual(deserializeStoredAuditEvent(storedAudit, audit.auditId), audit); assert.throws(() => deserializeStoredAuditEvent({ ...storedAudit, eventType: 'bad' })); assert.throws(() => deserializeStoredAuditEvent({ ...storedAudit, occurredAt: 'invalid' })); assert.throws(() => deserializeStoredAuditEvent(storedAudit, 'other'));
  const claim = serializeIdempotencyClaim(command, audit.occurredAt); assert.deepEqual(deserializeIdempotencyClaim(claim), claim); assert.throws(() => deserializeIdempotencyClaim({ ...claim, keyHash: 'bad' }));
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { InMemoryAuditRepository } from '../src/server/audit/inMemoryAuditRepository';
import type { AuditRepository, StoredAuditEvent } from '../src/server/audit/repository';
import { InMemoryCommandRepository } from '../src/server/commands/inMemoryCommandRepository';
import { InMemoryCommandTransactions, type CoordinatorProofHooks } from '../src/server/commands/inMemoryCommandTransactions';
import type { CommandRepository } from '../src/server/commands/repository';
import { CommandService, type CommandServiceContext } from '../src/server/commands/service';
import { buildTransition, type CommandTransitionIntent } from '../src/server/commands/transactions';
import { createDeterministicBarrier } from './support/deterministicBarrier';

const context: CommandServiceContext = { partition: { environment: 'development', workspaceAccount: 'por@example.com', workspaceMode: 'Demo' }, actor: { uid: 'por', email: 'por@example.com' } };
const request = (id: string) => ({ commandId: `cmd-${id}`, schemaVersion: '1', requestedAt: '2026-07-23T00:00:00.000Z', originatingAgent: 'test', domain: 'Portfolio', action: 'add_watchlist_item', idempotencyKey: `idem-${id}`, payload: { symbol: 'VTI' } });

function idFactory() { let sequence = 0; return () => `audit-${++sequence}`; }
function service(commands: CommandRepository = new InMemoryCommandRepository(), audits: AuditRepository = new InMemoryAuditRepository(), hooks?: CoordinatorProofHooks) {
  return { commands, audits, service: new CommandService(commands, new InMemoryCommandTransactions(commands, audits, hooks), () => new Date('2026-07-23T00:00:00.000Z'), idFactory()) };
}
const resultStatus = (transition: 'approve' | 'reject') => transition === 'approve' ? 'Blocked - Write Access Required' : 'Rejected';
const auditType = (transition: 'approve' | 'reject') => transition === 'approve' ? 'COMMAND_APPROVED_DRY_RUN' : 'COMMAND_REJECTED';

test('controlled lifecycle matrix serializes every approve/reject acquisition order without stale overwrite', async () => {
  for (const [first, second] of [['approve', 'approve'], ['reject', 'reject'], ['approve', 'reject'], ['reject', 'approve']] as const) {
    for (const [queuedFirst, queuedSecond] of [[first, second], [second, first]] as const) {
      const commands = new InMemoryCommandRepository(); const audits = new InMemoryAuditRepository(); const reads: string[] = [];
      const traced: CommandRepository = { create: command => commands.create(command), get: async (partition, commandId) => { const latest = await commands.get(partition, commandId); reads.push(latest?.status ?? 'missing'); return latest; }, findByIdempotencyKey: (partition, key) => commands.findByIdempotencyKey(partition, key), list: (partition, options) => commands.list(partition, options), replace: command => commands.replace(command) };
      const app = service(traced, audits);
      const created = await app.service.create(context, request(`${first}-${second}-${queuedFirst}-${queuedSecond}`)); reads.length = 0;
      const [one, two] = await Promise.all([app.service.transition(context, { partition: context.partition, commandId: created.commandId, transition: queuedFirst }), app.service.transition(context, { partition: context.partition, commandId: created.commandId, transition: queuedSecond })]);
      const final = (await commands.get(context.partition, created.commandId))!; const audit = await audits.list(context.partition, { limit: 50 });

      assert.deepEqual(reads, ['Draft', resultStatus(queuedFirst)]);
      assert.equal(one.status, resultStatus(queuedFirst)); assert.equal(two.status, resultStatus(queuedSecond)); assert.equal(final.status, resultStatus(queuedSecond));
      assert.equal(audit.length, 3); assert.deepEqual(audit.map(entry => entry.eventType), [auditType(queuedSecond), auditType(queuedFirst), 'COMMAND_SUBMITTED']);
      assert.equal(final.proposedChange.hash, created.proposedChange.hash); assert.equal(final.requestedAt, created.requestedAt); assert.deepEqual(final.partition, created.partition); assert.equal(final.requestedBy, context.actor.email); assert.equal(final.requestedByUid, context.actor.uid);
      if (queuedSecond === 'approve') assert.equal(final.acceptedBy, context.actor.email); else assert.equal(final.rejectedBy, context.actor.email);
      assert.equal('createdAt' in final, false); assert.equal('updatedAt' in final, false);
    }
  }
});

test('preconstructed transition intents read the committed result after a deterministic stale-read barrier', { timeout: 1_000 }, async () => {
  const commands = new InMemoryCommandRepository(); const audits = new InMemoryAuditRepository(); const initial = service(commands, audits); const created = await initial.service.create(context, request('stale'));
  const pauseA = createDeterministicBarrier(); const aRead = createDeterministicBarrier(); const bQueued = createDeterministicBarrier(); const reads: string[] = []; let firstRead = true;
  const traced: CommandRepository = { create: command => commands.create(command), get: async (partition, commandId) => { const latest = await commands.get(partition, commandId); reads.push(latest?.status ?? 'missing'); return latest; }, findByIdempotencyKey: (partition, key) => commands.findByIdempotencyKey(partition, key), list: (partition, options) => commands.list(partition, options), replace: command => commands.replace(command) };
  const hooks: CoordinatorProofHooks = { at: async stage => { if (stage === 'afterLatestRead' && firstRead) { firstRead = false; aRead.release(); await pauseA.wait(); } if (stage === 'beforeLock' && !firstRead) bQueued.release(); } };
  const transactions = new InMemoryCommandTransactions(traced, audits, hooks);
  const approve: CommandTransitionIntent = { partition: context.partition, commandId: created.commandId, transition: 'approve', actor: context.actor, occurredAt: '2026-07-23T00:01:00.000Z', auditId: 'audit-approve' };
  const reject: CommandTransitionIntent = { partition: context.partition, commandId: created.commandId, transition: 'reject', actor: context.actor, occurredAt: '2026-07-23T00:02:00.000Z', auditId: 'audit-reject' };
  const transitionA = transactions.transition(approve); await aRead.wait(); const transitionB = transactions.transition(reject); await bQueued.wait();
  assert.deepEqual(reads, ['Draft']);
  pauseA.release(); await Promise.all([transitionA, transitionB]);
  assert.deepEqual(reads, ['Draft', 'Blocked - Write Access Required']); assert.equal((await commands.get(context.partition, created.commandId))!.status, 'Rejected');
});

test('all semantic failure stages preserve approve and reject state before retry', async () => {
  for (const transition of ['approve', 'reject'] as const) for (const stage of ['beforeLatestRead', 'afterLatestRead', 'afterTransitionBuilt', 'beforePublish'] as const) {
    const baseline = service(); const created = await baseline.service.create(context, request(`${transition}-${stage}`)); const before = (await baseline.commands.get(context.partition, created.commandId))!; const auditCount = (await baseline.audits.list(context.partition)).length;
    const failing = new CommandService(baseline.commands, new InMemoryCommandTransactions(baseline.commands, baseline.audits, { at() {}, failAt: current => current === stage }), () => new Date('2026-07-23T00:01:00.000Z'), () => 'failed-audit');
    await assert.rejects(() => failing.transition(context, { partition: context.partition, commandId: created.commandId, transition }), /atomic/i);
    const after = (await baseline.commands.get(context.partition, created.commandId))!;
    assert.deepEqual(after, before); assert.equal(after.proposedChange.hash, before.proposedChange.hash); assert.equal(after.acceptedAt, before.acceptedAt); assert.equal(after.rejectedAt, before.rejectedAt); assert.equal((await baseline.audits.list(context.partition)).length, auditCount);
    assert.equal((await baseline.service.transition(context, { partition: context.partition, commandId: created.commandId, transition })).status, resultStatus(transition));
  }
});

test('buildTransition is retry-stable, intent-sourced, and leaves both inputs unchanged', async () => {
  const baseline = service(); const latest = await baseline.service.create(context, request('pure')); const latestBefore = structuredClone(latest);
  const intent: CommandTransitionIntent = { partition: context.partition, commandId: latest.commandId, transition: 'approve', actor: context.actor, occurredAt: '2026-07-23T01:02:03.000Z', auditId: 'audit-from-intent' }; const intentBefore = structuredClone(intent);
  const first = buildTransition(latest, intent); const second = buildTransition(latest, intent);
  assert.deepEqual(first, second); assert.equal(first.audit.auditId, intent.auditId); assert.equal(first.audit.occurredAt, intent.occurredAt); assert.deepEqual(latest, latestBefore); assert.deepEqual(intent, intentBefore); assert.equal(first.command.proposedChange.hash, latest.proposedChange.hash); assert.equal(first.command.requestedAt, latest.requestedAt); assert.deepEqual(first.command.partition, latest.partition);
});

class FailingInMemoryAuditRepository extends InMemoryAuditRepository { override async append(_event: StoredAuditEvent): Promise<void> { throw new Error('audit append unavailable'); } }

test('creation stages Command and Audit so an Audit append failure leaves no retry poison', async () => {
  const commands = new InMemoryCommandRepository(); const failingAudits: AuditRepository = new FailingInMemoryAuditRepository();
  const app = service(commands, failingAudits);
  await assert.rejects(() => app.service.create(context, request('create-append-failure')), /audit append unavailable/);
  assert.equal((await commands.list(context.partition, { limit: 50 })).length, 0); assert.equal((await failingAudits.list(context.partition, { limit: 50 })).length, 0);
  const recovered = service(commands, new InMemoryAuditRepository()); await recovered.service.create(context, request('create-append-failure'));
  assert.equal((await commands.list(context.partition, { limit: 50 })).length, 1);
});

test('creation failure stages leave zero live records and release the lock for retry', async () => {
  for (const stage of ['beforeIdempotencyRead', 'afterIdempotencyRead', 'afterCreationBuilt', 'afterCommandStaged', 'afterAuditStaged', 'beforePublish'] as const) {
    const commands = new InMemoryCommandRepository(); const audits = new InMemoryAuditRepository(); const failing = service(commands, audits, { at() {}, failAt: current => current === stage });
    await assert.rejects(() => failing.service.create(context, request(`stage-${stage}`)), /atomic/i);
    assert.equal((await commands.list(context.partition, { limit: 50 })).length, 0); assert.equal((await audits.list(context.partition, { limit: 50 })).length, 0);
    await service(commands, audits).service.create(context, request(`retry-${stage}`)); assert.equal((await commands.list(context.partition, { limit: 50 })).length, 1); assert.equal((await audits.list(context.partition, { limit: 50 })).length, 1);
  }
});

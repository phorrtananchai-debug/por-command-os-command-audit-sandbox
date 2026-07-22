import assert from 'node:assert/strict';
import test from 'node:test';
import { InMemoryAuditRepository } from '../src/server/audit/inMemoryAuditRepository';
import { InMemoryCommandRepository } from '../src/server/commands/inMemoryCommandRepository';
import { InMemoryCommandTransactions } from '../src/server/commands/inMemoryCommandTransactions';
import type { CommandRepository } from '../src/server/commands/repository';
import { CommandService, type CommandServiceContext } from '../src/server/commands/service';
import { CommandTransactionError } from '../src/server/commands/errors';
import { buildTransition, type CommandTransitionIntent } from '../src/server/commands/transactions';
import type { CoordinatorProofHooks, CoordinatorProofStage } from '../src/server/commands/inMemoryCommandTransactions';
import { createDeterministicBarrier } from './support/deterministicBarrier';

const context: CommandServiceContext = { partition: { environment: 'development', workspaceAccount: 'por@example.com', workspaceMode: 'Demo' }, actor: { uid: 'por', email: 'por@example.com' } };
const request = (id = 'one') => ({ commandId: `cmd-${id}`, schemaVersion: '1', requestedAt: `2026-07-22T00:00:0${id === 'one' ? '1' : '2'}.000Z`, originatingAgent: 'test', domain: 'Portfolio', action: 'add_watchlist_item', idempotencyKey: `idem-${id}`, payload: { symbol: 'VTI' }, requestedBy: 'forged@example.com', actorUid: 'forged' });
function foundation(fail?: () => boolean) { const commands = new InMemoryCommandRepository(); const audits = new InMemoryAuditRepository(); const hooks = fail ? { at() {}, failAt: () => fail() } : undefined; return { commands, audits, service: new CommandService(commands, new InMemoryCommandTransactions(commands, audits, hooks), () => new Date('2026-07-22T00:00:00.000Z'), (() => { let n = 0; return () => `id-${++n}`; })()) }; }

test('all persistence-facing command audit contracts return thenables and preserve typed rejections', async () => {
  const f = foundation(); const command = await f.service.create(context, request('thenable'));
  const calls = [f.commands.get(context.partition, command.commandId), f.commands.findByIdempotencyKey(context.partition, command.idempotencyKey), f.commands.list(context.partition), f.audits.list(context.partition), f.service.get(context, command.commandId), f.service.list(context), f.service.transition(context, { partition: context.partition, commandId: command.commandId, transition: 'approve' })];
  for (const value of calls) assert.equal(typeof value.then, 'function');
  await Promise.all(calls); await assert.rejects(() => f.service.transition(context, { partition: context.partition, commandId: 'missing', transition: 'reject' }), (error: unknown) => error instanceof CommandTransactionError && error.code === 'NOT_FOUND');
});

test('transition intent is retry-stable and buildTransition is pure', async () => {
  const f = foundation(); const latest = await f.service.create(context, request('intent')); const intent: CommandTransitionIntent = { partition: context.partition, commandId: latest.commandId, transition: 'approve', actor: context.actor, occurredAt: '2026-07-22T01:00:00.000Z', auditId: 'audit-retry-stable' };
  const first = buildTransition(latest, intent); const second = buildTransition(latest, intent);
  assert.deepEqual(first, second); assert.equal(latest.status, 'Draft'); assert.equal(intent.auditId, 'audit-retry-stable'); assert.equal(first.audit.occurredAt, intent.occurredAt);
});

test('memory foundation creates one partitioned immutable command and one audit with server-derived authority', async () => {
  const { commands, audits, service } = foundation(); const created = await service.create(context, request());
  assert.equal(created.requestedBy, 'por@example.com'); assert.equal(created.requestedByUid, 'por'); assert.equal(created.status, 'Draft'); assert.match(created.proposedChange.hash, /^[a-f0-9]{64}$/); assert.equal((await audits.list(context.partition)).length, 1);
  const escaped = (await commands.get(context.partition, created.commandId))!; escaped.auditLog.push('mutated'); assert.equal((await commands.get(context.partition, created.commandId))!.auditLog.includes('mutated'), false);
  assert.equal(await commands.get({ ...context.partition, workspaceMode: 'Live' }, created.commandId), null);
});

test('memory foundation bounds deterministic lists and rejects invalid bounds', async () => {
  const { service } = foundation(); await service.create(context, request('one')); await service.create(context, request('two'));
  assert.deepEqual((await service.list(context, 1)).map(command => command.commandId), ['cmd-two']); await assert.rejects(() => service.list(context, 0), /limit/i); await assert.rejects(() => service.list(context, 51), /limit/i);
});

test('atomic create rejects duplicate, failure, and concurrent duplicate without false audits', async () => {
  const f = foundation(); await f.service.create(context, request()); await assert.rejects(() => f.service.create(context, request()), (error: unknown) => error instanceof CommandTransactionError && error.code === 'DUPLICATE'); assert.equal((await f.audits.list(context.partition)).length, 1);
  const failing = foundation(() => true); await assert.rejects(() => failing.service.create(context, request()), /atomic/i); assert.equal((await failing.commands.list(context.partition)).length, 0); assert.equal((await failing.audits.list(context.partition)).length, 0);
  const concurrent = foundation(); const results = await Promise.allSettled([concurrent.service.create(context, request()), concurrent.service.create(context, request())]); assert.equal(results.filter(result => result.status === 'fulfilled').length, 1); assert.equal((await concurrent.audits.list(context.partition)).length, 1);
});

test('atomic transitions preserve legacy repetition quirks, immutable fields, and zero audit on failure', async () => {
  const { audits, service } = foundation(); const created = await service.create(context, request()); const approved = await service.transition(context, { partition: context.partition, commandId: created.commandId, transition: 'approve' }); assert.equal(approved.status, 'Blocked - Write Access Required'); assert.equal(approved.acceptedBy, context.actor.email); assert.equal((await audits.list(context.partition)).length, 2);
  const repeatedApproval = await service.transition(context, { partition: context.partition, commandId: created.commandId, transition: 'approve' }); assert.equal(repeatedApproval.status, 'Blocked - Write Access Required'); const rejected = await service.transition(context, { partition: context.partition, commandId: created.commandId, transition: 'reject' }); assert.equal(rejected.status, 'Rejected'); const reapproved = await service.transition(context, { partition: context.partition, commandId: created.commandId, transition: 'approve' }); assert.equal(reapproved.status, 'Blocked - Write Access Required'); assert.equal(reapproved.proposedChange.hash, created.proposedChange.hash);
  const before = (await audits.list(context.partition)).length; await assert.rejects(() => service.transition(context, { partition: context.partition, commandId: 'missing', transition: 'reject' }), /not found/i); assert.equal((await audits.list(context.partition)).length, before);
});

test('repositories apply default 20, maximum 50, and reject every invalid runtime limit category', async () => {
  const f = foundation(); for (let index = 0; index < 55; index++) await f.service.create(context, request(`bulk-${index}`));
  assert.equal((await f.commands.list(context.partition)).length, 20); assert.equal((await f.commands.list(context.partition, { limit: 50 })).length, 50); assert.equal((await f.audits.list(context.partition)).length, 20); assert.equal((await f.audits.list(context.partition, { limit: 50 })).length, 50);
  for (const invalid of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 51, 'bad'] as unknown[]) {
    await assert.rejects(() => f.commands.list(context.partition, { limit: invalid as number }), /limit/i); await assert.rejects(() => f.audits.list(context.partition, { limit: invalid as number }), /limit/i);
  }
});

test('staged failure points publish neither partial command nor audit and preserve transition state', async () => {
  for (const stage of ['beforeLatestRead', 'afterLatestRead', 'afterTransitionBuilt', 'beforePublish'] as const) {
    const f = foundation(); const created = await f.service.create(context, request(`failure-${stage}`)); const before = (await f.commands.get(context.partition, created.commandId))!; const auditCount = (await f.audits.list(context.partition)).length;
    const failed = new CommandService(f.commands, new InMemoryCommandTransactions(f.commands, f.audits, { at() {}, failAt: current => current === stage }));
    await assert.rejects(() => failed.transition(context, { partition: context.partition, commandId: created.commandId, transition: 'reject' }), /atomic/i);
    assert.deepEqual(await f.commands.get(context.partition, created.commandId), before); assert.equal((await f.audits.list(context.partition)).length, auditCount);
    const retried = await f.service.transition(context, { partition: context.partition, commandId: created.commandId, transition: 'reject' }); assert.equal(retried.status, 'Rejected');
  }
});

test('coordinator trace orders latest read, build, publish, and unlock inside the lock', async () => {
  const f = foundation(); const created = await f.service.create(context, request('trace'));
  const trace: string[] = [];
  const tracedRepository: CommandRepository = {
    create: command => f.commands.create(command),
    get: async (partition, commandId) => { trace.push('latestRead'); return f.commands.get(partition, commandId); },
    findByIdempotencyKey: (partition, key) => f.commands.findByIdempotencyKey(partition, key),
    list: (partition, options) => f.commands.list(partition, options),
    replace: command => f.commands.replace(command),
  };
  const hooks: CoordinatorProofHooks = { at: stage => { trace.push(stage); } };
  const service = new CommandService(tracedRepository, new InMemoryCommandTransactions(tracedRepository, f.audits, hooks));
  await service.transition(context, { partition: context.partition, commandId: created.commandId, transition: 'reject' });
  assert.deepEqual(trace, ['beforeLock', 'afterLock', 'beforeLatestRead', 'latestRead', 'afterLatestRead', 'beforeBuildTransition', 'afterBuildTransition', 'beforePublish', 'afterPublish', 'afterUnlock']);
});

test('transition B cannot read while transition A is paused in the critical section', { timeout: 1_000 }, async () => {
  const f = foundation(); const created = await f.service.create(context, request('barrier'));
  const pauseA = createDeterministicBarrier(); const aPaused = createDeterministicBarrier(); const bQueued = createDeterministicBarrier();
  let latestReads = 0; let pauseFirstTransition = true;
  const tracedRepository: CommandRepository = {
    create: command => f.commands.create(command),
    get: async (partition, commandId) => { latestReads++; return f.commands.get(partition, commandId); },
    findByIdempotencyKey: (partition, key) => f.commands.findByIdempotencyKey(partition, key),
    list: (partition, options) => f.commands.list(partition, options),
    replace: command => f.commands.replace(command),
  };
  const hooks: CoordinatorProofHooks = { at: async (stage: CoordinatorProofStage) => {
    if (stage === 'afterLatestRead' && pauseFirstTransition) { pauseFirstTransition = false; aPaused.release(); await pauseA.wait(); }
    if (stage === 'beforeLock' && !pauseFirstTransition) bQueued.release();
  } };
  const service = new CommandService(tracedRepository, new InMemoryCommandTransactions(tracedRepository, f.audits, hooks));
  const transitionA = service.transition(context, { partition: context.partition, commandId: created.commandId, transition: 'approve' });
  await aPaused.wait();
  const transitionB = service.transition(context, { partition: context.partition, commandId: created.commandId, transition: 'reject' });
  await bQueued.wait();
  assert.equal(latestReads, 1);
  pauseA.release();
  await Promise.all([transitionA, transitionB]);
  assert.equal(latestReads, 2);
  assert.equal((await f.service.get(context, created.commandId))!.status, 'Rejected');
});

test('omitted hooks and separately constructed hooks remain isolated from request data', async () => {
  const first = foundation(); const second = foundation(); const trace: CoordinatorProofStage[] = [];
  const hooked = new CommandService(second.commands, new InMemoryCommandTransactions(second.commands, second.audits, { at: stage => { trace.push(stage); } }));
  const one = await first.service.create(context, { ...request('unhooked'), payload: { proofHook: 'beforePublish' } });
  const two = await hooked.create(context, request('hooked'));
  await first.service.transition(context, { partition: context.partition, commandId: one.commandId, transition: 'reject' });
  await hooked.transition(context, { partition: context.partition, commandId: two.commandId, transition: 'reject' });
  assert.equal(trace.includes('beforeLatestRead'), true);
  assert.equal((await first.audits.list(context.partition)).length, 2);
  assert.equal((await second.audits.list(context.partition)).length, 2);
});

test('concurrent transition orders are serialized with one audit per successful mutation and immutable creation data', async () => {
  for (const pair of [['approve', 'approve'], ['reject', 'reject'], ['approve', 'reject'], ['reject', 'approve']] as const) {
    const f = foundation(); const created = await f.service.create(context, request(`concurrent-${pair.join('-')}`)); const results = await Promise.all([f.service.transition(context, { partition: context.partition, commandId: created.commandId, transition: pair[0] }), f.service.transition(context, { partition: context.partition, commandId: created.commandId, transition: pair[1] })]); const final = (await f.service.get(context, created.commandId))!;
    assert.equal(results.length, 2); assert.equal((await f.audits.list(context.partition)).length, 3); assert.equal(final.status, pair[1] === 'approve' ? 'Blocked - Write Access Required' : 'Rejected'); assert.equal(final.proposedChange.hash, created.proposedChange.hash); assert.equal(final.requestedByUid, created.requestedByUid); assert.deepEqual(final.partition, created.partition);
  }
});

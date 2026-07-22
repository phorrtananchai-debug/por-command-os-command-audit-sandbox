import assert from 'node:assert/strict';
import test from 'node:test';
import type { CommandRepository } from '../src/server/commands/repository';
import type { CommandTransactions, CommandTransitionIntent } from '../src/server/commands/transactions';
import { CommandService, type CommandServiceContext } from '../src/server/commands/service';

const context: CommandServiceContext = { partition: { environment: 'development', workspaceAccount: 'por@example.com', workspaceMode: 'Demo' }, actor: { uid: 'por', email: 'por@example.com' } };

test('service supplies only trusted transition intent and never pre-reads persisted command state', async () => {
  let reads = 0; let captured: CommandTransitionIntent | undefined;
  const repository: CommandRepository = {
    async create() {}, async get() { reads++; throw new Error('service must not read before coordinator'); }, async findByIdempotencyKey() { return null; }, async list() { return []; }, async replace() {},
  };
  const transactions: CommandTransactions = {
    async create() { throw new Error('not used'); },
    async transition(intent) { captured = intent; throw new Error('coordinator test stop'); },
  };
  const service = new CommandService(repository, transactions, () => new Date('2026-07-22T01:00:00.000Z'), () => 'audit-stable');
  await assert.rejects(() => service.transition(context, { partition: { environment: 'production', workspaceAccount: 'forged@example.com', workspaceMode: 'Live' }, commandId: 'cmd-1', transition: 'reject' }), /coordinator test stop/);
  assert.equal(reads, 0); assert.deepEqual(captured, { partition: context.partition, commandId: 'cmd-1', transition: 'reject', actor: context.actor, confirmationText: undefined, occurredAt: '2026-07-22T01:00:00.000Z', auditId: 'audit-stable' });
});

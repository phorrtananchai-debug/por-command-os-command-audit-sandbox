import type { AuditRepository, StoredAuditEvent } from '../audit/repository';
import { InMemoryAuditRepository } from '../audit/inMemoryAuditRepository';
import type { StoredCommand } from '../domain/commandAudit';
import { CommandTransactionError } from './errors';
import type { CommandRepository } from './repository';
import { InMemoryCommandRepository } from './inMemoryCommandRepository';
import { buildTransition, type CommandTransitionIntent, type CommandTransactions } from './transactions';

export type CoordinatorProofStage = 'beforeLock' | 'afterLock' | 'beforeIdempotencyRead' | 'afterIdempotencyRead' | 'afterCreationBuilt' | 'afterCommandStaged' | 'afterAuditStaged' | 'beforeLatestRead' | 'afterLatestRead' | 'beforeBuildTransition' | 'afterBuildTransition' | 'beforePublish' | 'afterPublish' | 'afterUnlock';
export type CoordinatorProofHooks = { at(stage: CoordinatorProofStage): Promise<void> | void; failAt?: (stage: 'beforeIdempotencyRead' | 'afterIdempotencyRead' | 'afterCreationBuilt' | 'afterCommandStaged' | 'afterAuditStaged' | 'beforeLatestRead' | 'afterLatestRead' | 'afterTransitionBuilt' | 'beforePublish') => boolean };

export class InMemoryCommandTransactions implements CommandTransactions {
  private pending: Promise<void> = Promise.resolve();
  constructor(private readonly commands: CommandRepository, private readonly audits: AuditRepository, private readonly hooks?: CoordinatorProofHooks) {}
  private async stage(stage: CoordinatorProofStage): Promise<void> { await this.hooks?.at(stage); }
  private fail(stage: 'beforeIdempotencyRead' | 'afterIdempotencyRead' | 'afterCreationBuilt' | 'afterCommandStaged' | 'afterAuditStaged' | 'beforeLatestRead' | 'afterLatestRead' | 'afterTransitionBuilt' | 'beforePublish'): void { if (this.hooks?.failAt?.(stage)) throw new CommandTransactionError('ATOMIC_FAILURE', `Simulated atomic failure at ${stage}.`); }
  private async exclusive<T>(operation: () => Promise<T>): Promise<T> {
    let release!: () => void; const previous = this.pending; this.pending = new Promise<void>(resolve => { release = resolve; }); await this.stage('beforeLock'); await previous;
    await this.stage('afterLock'); try { return await operation(); } finally { release(); await this.stage('afterUnlock'); }
  }
  create(command: StoredCommand, audit: StoredAuditEvent): Promise<StoredCommand> { return this.exclusive(async () => {
    await this.stage('beforeIdempotencyRead'); this.fail('beforeIdempotencyRead');
    if (await this.commands.findByIdempotencyKey(command.partition, command.idempotencyKey)) throw new CommandTransactionError('DUPLICATE', 'Duplicate idempotency key.');
    await this.stage('afterIdempotencyRead'); this.fail('afterIdempotencyRead'); await this.stage('afterCreationBuilt'); this.fail('afterCreationBuilt');
    if (this.commands instanceof InMemoryCommandRepository && this.audits instanceof InMemoryAuditRepository) {
      const stagedCommands = this.commands.fork(); const stagedAudits = this.audits.fork();
      await stagedCommands.create(command); await this.stage('afterCommandStaged'); this.fail('afterCommandStaged'); await stagedAudits.append(audit); await this.stage('afterAuditStaged'); this.fail('afterAuditStaged'); await this.stage('beforePublish'); this.fail('beforePublish'); this.commands.commitFrom(stagedCommands); this.audits.commitFrom(stagedAudits); await this.stage('afterPublish'); return structuredClone(command);
    }
    await this.commands.create(command); await this.audits.append(audit); return structuredClone(command);
  }); }
  transition(intent: CommandTransitionIntent): Promise<StoredCommand> { return this.exclusive(async () => {
    await this.stage('beforeLatestRead'); this.fail('beforeLatestRead'); const latest = await this.commands.get(intent.partition, intent.commandId); await this.stage('afterLatestRead'); if (!latest) throw new CommandTransactionError('NOT_FOUND', 'Command not found.'); this.fail('afterLatestRead'); await this.stage('beforeBuildTransition');
    let result: { command: StoredCommand; audit: StoredAuditEvent }; try { result = buildTransition(latest, intent); } catch (error) { throw new CommandTransactionError('INVALID_TRANSITION', error instanceof Error ? error.message : 'Invalid transition.'); }
    await this.stage('afterBuildTransition'); this.fail('afterTransitionBuilt'); await this.stage('beforePublish'); this.fail('beforePublish'); await this.commands.replace(result.command); await this.audits.append(result.audit); await this.stage('afterPublish'); return structuredClone(result.command);
  }); }
}

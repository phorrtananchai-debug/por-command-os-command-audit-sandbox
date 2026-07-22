import crypto from 'node:crypto';
import type { StoredAuditEvent } from '../audit/repository';
import type { AuditEventType, CommandCreateInput, CommandEnvelope, CommandPartition, CommandTransitionInput, StoredCommand } from '../domain/commandAudit';
import { CommandTransactionError } from './errors';
import type { CommandRepository } from './repository';
import type { CommandTransactions, CommandTransitionIntent } from './transactions';

export type CommandActor = { uid: string; email: string };
export type CommandServiceContext = { partition: CommandPartition; actor: CommandActor };
export type CommandCreateRequest = Omit<CommandEnvelope, 'requestedBy'> & { requestedBy?: string; actorUid?: string; actorEmail?: string; workspaceAccount?: string; workspaceMode?: string; environment?: string };
const hash = (envelope: Pick<CommandEnvelope, 'action' | 'targetSourceId' | 'targetContractId' | 'payload' | 'schemaVersion'>, actorEmail: string) => crypto.createHash('sha256').update([envelope.action, envelope.targetSourceId ?? '', envelope.targetContractId ?? '', JSON.stringify(envelope.payload), actorEmail, envelope.schemaVersion].join('|')).digest('hex');
const risk = (action: string, domain: string): 'LOW' | 'MEDIUM' | 'HIGH' => /delete|remove|destroy|payment_approve|approve_payment|correction|boq_change|revise_boq_item|allocation_change|allocation_drift_override/.test(action.toLowerCase()) || /access|sharing/.test(domain.toLowerCase()) ? 'HIGH' : /transaction|dca|family_ratio|task|calendar_event|procurement/.test(action.toLowerCase()) ? 'MEDIUM' : 'LOW';
const eventType = (transition: 'create' | 'approve' | 'reject'): AuditEventType => transition === 'create' ? 'COMMAND_SUBMITTED' : transition === 'approve' ? 'COMMAND_APPROVED_DRY_RUN' : 'COMMAND_REJECTED';

export class CommandService {
  constructor(private readonly commands: CommandRepository, private readonly transactions: CommandTransactions, private readonly now: () => Date = () => new Date(), private readonly nextId: () => string = () => crypto.randomUUID()) {}
  private audit(command: StoredCommand, actor: CommandActor, previousStatus: string, nextStatus: string, type: 'create' | 'approve' | 'reject'): StoredAuditEvent { return { auditId: this.nextId(), occurredAt: this.now().toISOString(), partition: command.partition, commandId: command.commandId, eventType: eventType(type), previousStatus, nextStatus, actor: actor.email, proposedChangeHash: command.proposedChange.hash, reason: type === 'create' ? command.reason ?? 'No reason specified.' : type === 'approve' ? 'Dry-run approval validated under phrase verification.' : 'User manually rejected the command.', evidenceReferences: command.evidenceReferences ?? [] }; }
  async create(context: CommandServiceContext, raw: CommandCreateRequest): Promise<StoredCommand> {
    const required = ['schemaVersion', 'requestedAt', 'originatingAgent', 'domain', 'action', 'idempotencyKey'] as const;
    if (required.some(field => !raw[field]) || raw.payload === undefined) throw new CommandTransactionError('VALIDATION', 'Missing required command envelope field.');
    const level = risk(raw.action, raw.domain); const commandId = raw.commandId || `cmd-${this.nextId()}`; const requestedAt = raw.requestedAt || this.now().toISOString();
    const envelope: CommandEnvelope = { ...raw, commandId, requestedAt, requestedBy: context.actor.email };
    const command: StoredCommand = { ...envelope, partition: context.partition, requestedBy: context.actor.email, requestedByUid: context.actor.uid, status: level === 'LOW' ? 'Draft' : 'Awaiting Approval', riskLevel: level, approvalRequired: level !== 'LOW', validationErrors: [], auditLog: ['Command envelope received.', 'Write permission status: READ-ONLY (Write OFF). Execution remains dry-run.'], proposedChange: { hash: hash(envelope, context.actor.email) } };
    return this.transactions.create(command, this.audit(command, context.actor, 'None', command.status, 'create'));
  }
  async transition(context: CommandServiceContext, input: CommandTransitionInput): Promise<StoredCommand> {
    const intent: CommandTransitionIntent = { partition: context.partition, commandId: input.commandId, transition: input.transition, actor: context.actor, confirmationText: input.confirmationText, occurredAt: this.now().toISOString(), auditId: this.nextId() };
    return this.transactions.transition(intent);
  }
  get(context: CommandServiceContext, commandId: string): Promise<StoredCommand | null> { return this.commands.get(context.partition, commandId); }
  list(context: CommandServiceContext, limit?: number): Promise<StoredCommand[]> { return this.commands.list(context.partition, { limit }); }
}

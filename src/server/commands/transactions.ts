import type { StoredAuditEvent } from '../audit/repository';
import type { CommandPartition, CommandTransition, StoredCommand } from '../domain/commandAudit';

export type CommandTransitionIntent = { partition: CommandPartition; commandId: string; transition: CommandTransition; actor: { uid: string; email: string }; confirmationText?: string; occurredAt: string; auditId: string };
export function buildTransition(latest: StoredCommand, intent: CommandTransitionIntent): { command: StoredCommand; audit: StoredAuditEvent } {
  if (latest.partition.environment !== intent.partition.environment || latest.partition.workspaceAccount !== intent.partition.workspaceAccount || latest.partition.workspaceMode !== intent.partition.workspaceMode) throw new Error('Command partition mismatch.');
  if (intent.transition === 'approve' && latest.riskLevel === 'HIGH' && (!intent.confirmationText || intent.confirmationText.trim().toLowerCase() !== (latest.confirmationPhrase ?? `CONFIRM ACTION ${latest.action.toUpperCase()}`).trim().toLowerCase())) throw new Error('High risk command confirmation is required.');
  const command = structuredClone(latest); const previousStatus = command.status;
  if (intent.transition === 'approve') { command.status = 'Blocked - Write Access Required'; command.acceptedBy = intent.actor.email; command.acceptedAt = intent.occurredAt; command.auditLog.push('Dry-run approval recorded.'); }
  else { command.status = 'Rejected'; command.rejectedBy = intent.actor.email; command.rejectedAt = intent.occurredAt; command.auditLog.push('User explicitly rejected the command request.'); }
  return { command, audit: { auditId: intent.auditId, occurredAt: intent.occurredAt, partition: intent.partition, commandId: command.commandId, eventType: intent.transition === 'approve' ? 'COMMAND_APPROVED_DRY_RUN' : 'COMMAND_REJECTED', previousStatus, nextStatus: command.status, actor: intent.actor.email, proposedChangeHash: command.proposedChange.hash, reason: intent.transition === 'approve' ? 'Dry-run approval validated under phrase verification.' : 'User manually rejected the command.', evidenceReferences: command.evidenceReferences ?? [] } };
}

export interface CommandTransactions {
  create(command: StoredCommand, audit: StoredAuditEvent): Promise<StoredCommand>;
  transition(intent: CommandTransitionIntent): Promise<StoredCommand>;
}

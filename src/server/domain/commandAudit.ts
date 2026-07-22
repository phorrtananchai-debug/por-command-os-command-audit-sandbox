export type CommandEnvironment = 'development' | 'production';

export type CommandWorkspaceMode = 'Demo' | 'Live';

/** Partition values are an application boundary; a future service must derive them server-side. */
export type CommandPartition = {
  environment: CommandEnvironment;
  workspaceAccount: string;
  workspaceMode: CommandWorkspaceMode;
};

/** All statuses observed in the legacy command queue. This is not a transition policy. */
export type CommandStatus =
  | 'Draft'
  | 'Awaiting Approval'
  | 'Failed'
  | 'Blocked - Write Access Required'
  | 'Rejected'
  | 'Completed';

export type CommandRiskLevel = 'LOW' | 'MEDIUM' | 'HIGH';

export type CommandEnvelope = {
  commandId: string;
  schemaVersion: string;
  requestedAt: string;
  requestedBy: string;
  originatingAgent: string;
  domain: string;
  action: string;
  idempotencyKey: string;
  payload: unknown;
  contextType?: string;
  projectCode?: string;
  targetSourceId?: string;
  targetContractId?: string;
  reason?: string;
  evidenceReferences?: string[];
};

export type ProposedChange = {
  hash: string;
  preview?: string;
};

export type StoredCommand = Omit<CommandEnvelope, 'requestedBy'> & {
  partition: CommandPartition;
  /** Server-derived at the future service boundary; never copied from a raw envelope. */
  requestedBy: string;
  requestedByUid: string;
  status: CommandStatus;
  riskLevel: CommandRiskLevel;
  approvalRequired: boolean;
  validationErrors: string[];
  auditLog: string[];
  proposedChange: ProposedChange;
  confirmationPhrase?: string;
  acceptedBy?: string;
  acceptedAt?: string;
  rejectedBy?: string;
  rejectedAt?: string;
};

export type CommandCreateInput = {
  partition: CommandPartition;
  envelope: CommandEnvelope;
};

export type CommandTransition = 'approve' | 'reject';

export type CommandTransitionInput = {
  commandId: string;
  partition: CommandPartition;
  transition: CommandTransition;
  confirmationText?: string;
};

export type AuditEventType =
  | 'COMMAND_SUBMITTED'
  | 'COMMAND_APPROVED_DRY_RUN'
  | 'COMMAND_REJECTED';

export type AuditEvent = {
  commandId: string;
  eventType: AuditEventType;
  previousStatus: string;
  nextStatus: string;
  actor: string;
  proposedChangeHash: string;
  reason: string;
  evidenceReferences: string[];
};

export type CommandDomainErrorCode =
  | 'COMMAND_NOT_FOUND'
  | 'DUPLICATE_IDEMPOTENCY'
  | 'INVALID_TRANSITION'
  | 'PARTITION_MISMATCH';

export class CommandDomainError extends Error {
  readonly name = 'CommandDomainError';

  constructor(readonly code: CommandDomainErrorCode, message: string) {
    super(message);
  }
}

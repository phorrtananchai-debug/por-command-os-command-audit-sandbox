import type { AuditEvent, CommandPartition } from '../domain/commandAudit';

export const DEFAULT_AUDIT_LIST_LIMIT = 20;
export const MAX_AUDIT_LIST_LIMIT = 50;

export type StoredAuditEvent = AuditEvent & { auditId: string; occurredAt: string; partition: CommandPartition };
export interface AuditRepository {
  append(event: StoredAuditEvent): Promise<void>;
  list(partition: CommandPartition, options?: { limit?: number }): Promise<StoredAuditEvent[]>;
}

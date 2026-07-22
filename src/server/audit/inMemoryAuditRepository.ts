import type { CommandPartition } from '../domain/commandAudit';
import { DEFAULT_AUDIT_LIST_LIMIT, MAX_AUDIT_LIST_LIMIT, type AuditRepository, type StoredAuditEvent } from './repository';

const clone = <T>(value: T): T => structuredClone(value);
const partitionKey = (partition: CommandPartition) => `${partition.environment}|${partition.workspaceAccount.toLowerCase()}|${partition.workspaceMode}`;
const limit = (value: number | undefined) => { const result = value ?? DEFAULT_AUDIT_LIST_LIMIT; if (!Number.isInteger(result) || result < 1 || result > MAX_AUDIT_LIST_LIMIT) throw new RangeError(`limit must be an integer from 1 to ${MAX_AUDIT_LIST_LIMIT}`); return result; };

export class InMemoryAuditRepository implements AuditRepository {
  protected records = new Map<string, StoredAuditEvent[]>();
  fork(): this { const copy = Object.create(Object.getPrototypeOf(this)) as this; copy.records = new Map([...this.records].map(([recordKey, events]) => [recordKey, clone(events)])); return copy; }
  commitFrom(snapshot: this): void { this.records = new Map([...snapshot.records].map(([recordKey, events]) => [recordKey, clone(events)])); }
  async append(event: StoredAuditEvent): Promise<void> { const partition = partitionKey(event.partition); this.records.set(partition, [clone(event), ...(this.records.get(partition) ?? [])]); }
  async list(partition: CommandPartition, options: { limit?: number } = {}): Promise<StoredAuditEvent[]> { return (this.records.get(partitionKey(partition)) ?? []).slice().sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || b.auditId.localeCompare(a.auditId)).slice(0, limit(options.limit)).map(clone); }
}

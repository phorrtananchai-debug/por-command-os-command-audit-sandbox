import type { CommandPartition, StoredCommand } from '../domain/commandAudit';
import { DEFAULT_COMMAND_LIST_LIMIT, MAX_COMMAND_LIST_LIMIT, type CommandListOptions, type CommandRepository } from './repository';

const clone = <T>(value: T): T => structuredClone(value);
const partitionKey = (partition: CommandPartition) => `${partition.environment}|${partition.workspaceAccount.toLowerCase()}|${partition.workspaceMode}`;
const key = (partition: CommandPartition, commandId: string) => `${partitionKey(partition)}|${commandId}`;
const limit = (value: number | undefined) => {
  const result = value ?? DEFAULT_COMMAND_LIST_LIMIT;
  if (!Number.isInteger(result) || result < 1 || result > MAX_COMMAND_LIST_LIMIT) throw new RangeError(`limit must be an integer from 1 to ${MAX_COMMAND_LIST_LIMIT}`);
  return result;
};

export class InMemoryCommandRepository implements CommandRepository {
  protected records = new Map<string, StoredCommand>();
  fork(): this { const copy = Object.create(Object.getPrototypeOf(this)) as this; copy.records = new Map([...this.records].map(([recordKey, record]) => [recordKey, clone(record)])); return copy; }
  commitFrom(snapshot: this): void { this.records = new Map([...snapshot.records].map(([recordKey, record]) => [recordKey, clone(record)])); }
  async create(command: StoredCommand): Promise<void> {
    const recordKey = key(command.partition, command.commandId);
    if (this.records.has(recordKey)) throw new Error('Command already exists.');
    this.records.set(recordKey, clone(command));
  }
  async get(partition: CommandPartition, commandId: string): Promise<StoredCommand | null> { const record = this.records.get(key(partition, commandId)); return record ? clone(record) : null; }
  async findByIdempotencyKey(partition: CommandPartition, idempotencyKey: string): Promise<StoredCommand | null> {
    const prefix = `${partitionKey(partition)}|`;
    for (const [recordKey, record] of this.records) if (recordKey.startsWith(prefix) && record.idempotencyKey === idempotencyKey) return clone(record);
    return null;
  }
  async list(partition: CommandPartition, options: CommandListOptions = {}): Promise<StoredCommand[]> {
    const prefix = `${partitionKey(partition)}|`;
    return [...this.records.entries()].filter(([recordKey]) => recordKey.startsWith(prefix)).map(([, record]) => clone(record)).sort((a, b) => b.requestedAt.localeCompare(a.requestedAt) || b.commandId.localeCompare(a.commandId)).slice(0, limit(options.limit));
  }
  async replace(command: StoredCommand): Promise<void> {
    const existing = this.records.get(key(command.partition, command.commandId));
    if (!existing) throw new Error('Command not found.');
    if (existing.partition.environment !== command.partition.environment || existing.partition.workspaceAccount !== command.partition.workspaceAccount || existing.partition.workspaceMode !== command.partition.workspaceMode || existing.requestedBy !== command.requestedBy || existing.proposedChange.hash !== command.proposedChange.hash || existing.requestedAt !== command.requestedAt) throw new Error('Immutable command fields changed.');
    this.records.set(key(command.partition, command.commandId), clone(command));
  }
}

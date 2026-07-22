import type { CommandPartition, StoredCommand } from '../domain/commandAudit';

export const DEFAULT_COMMAND_LIST_LIMIT = 20;
export const MAX_COMMAND_LIST_LIMIT = 50;

export type CommandListOptions = { limit?: number };

export interface CommandRepository {
  create(command: StoredCommand): Promise<void>;
  get(partition: CommandPartition, commandId: string): Promise<StoredCommand | null>;
  findByIdempotencyKey(partition: CommandPartition, idempotencyKey: string): Promise<StoredCommand | null>;
  list(partition: CommandPartition, options?: CommandListOptions): Promise<StoredCommand[]>;
  replace(command: StoredCommand): Promise<void>;
}

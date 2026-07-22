import crypto from 'node:crypto';
import type { CommandPartition } from '../domain/commandAudit';

const segment = (value: string, name: string) => { if (!value || !value.trim() || value.length > 512) throw new Error(`Invalid ${name}.`); return encodeURIComponent(value.normalize('NFC').toLowerCase()); };
export const idempotencyKeyHash = (key: string) => { if (!key) throw new Error('Invalid idempotency key.'); return crypto.createHash('sha256').update(key, 'utf8').digest('hex'); };
export const commandAuditPartitionPath = (partition: CommandPartition) => `persistentIntelligence/environments/${segment(partition.environment, 'environment')}/workspaces/${segment(partition.workspaceAccount, 'workspace account')}/modes/${segment(partition.workspaceMode, 'workspace mode')}`;
export const commandAuditPaths = (partition: CommandPartition) => {
  const root = commandAuditPartitionPath(partition);
  return { root, commands: `${root}/commands`, command: (id: string) => `${root}/commands/${segment(id, 'command ID')}`, audits: `${root}/audits`, audit: (id: string) => `${root}/audits/${segment(id, 'audit ID')}`, idempotency: `${root}/commandIdempotency`, idempotencyClaim: (key: string) => `${root}/commandIdempotency/${idempotencyKeyHash(key)}` };
};

import crypto from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';

export type WorkspaceMode = 'Demo' | 'Live';
export type PersistenceContext = { environment: 'development' | 'production'; workspaceAccount: string; workspaceMode: WorkspaceMode };
export type ListResult<T> = { items: T[]; nextCursor: string | null };
export type IntelligenceRecord = { id: string; contentHash: string; title: string; createdAt: string };
export type DailyBriefRecord = { id: string; briefDate: string; payload: unknown; contentHash: string; status: 'Draft' | 'Accepted' | 'Superseded'; createdAt: string };
export type CommandStatus = 'Draft' | 'AwaitingApproval' | 'BlockedWriteScope' | 'Rejected';
export type CommandRecord = { id: string; idempotencyKey: string; proposedChangeHash: string; status: CommandStatus; approver: string | null; approvedAt: string | null; dryRun: boolean };
export type AuditRecord = { id: string; domain: string; action: string; recordId: string; actorUid: string; createdAt: string; contentHash: string };

export const QUERY_LIMIT = 50;
export function contentHash(value: unknown): string { return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex'); }

function partition(context: PersistenceContext): string {
  return `${context.environment}|${context.workspaceAccount.toLowerCase()}|${context.workspaceMode}`;
}

export class InMemoryPersistentRepositories {
  private intelligence = new Map<string, IntelligenceRecord>();
  private briefs = new Map<string, DailyBriefRecord>();
  private commands = new Map<string, CommandRecord>();
  private audits = new Map<string, AuditRecord[]>();

  async createIntelligence(context: PersistenceContext, input: Omit<IntelligenceRecord, 'createdAt'>): Promise<IntelligenceRecord> {
    const record = { ...input, createdAt: new Date().toISOString() };
    this.intelligence.set(`${partition(context)}|${record.id}`, record);
    return record;
  }
  async listIntelligence(context: PersistenceContext, limit = QUERY_LIMIT): Promise<ListResult<IntelligenceRecord>> {
    const prefix = `${partition(context)}|`;
    return { items: [...this.intelligence.entries()].filter(([key]) => key.startsWith(prefix)).map(([, value]) => value).slice(0, Math.min(limit, QUERY_LIMIT)), nextCursor: null };
  }
  async createDailyBriefDraft(context: PersistenceContext, input: { id: string; briefDate: string; payload: unknown }): Promise<DailyBriefRecord> {
    const record: DailyBriefRecord = { ...input, contentHash: contentHash(input.payload), status: 'Draft', createdAt: new Date().toISOString() };
    this.briefs.set(`${partition(context)}|${record.id}`, record);
    return record;
  }
  async getDailyBrief(context: PersistenceContext, id: string): Promise<DailyBriefRecord | null> { return this.briefs.get(`${partition(context)}|${id}`) ?? null; }
  async acceptDailyBrief(context: PersistenceContext, id: string, hash: string, actorUid: string): Promise<DailyBriefRecord> {
    const record = await this.getDailyBrief(context, id);
    if (!record || record.contentHash !== hash) throw new Error('Daily Brief content hash mismatch.');
    for (const [key, existing] of this.briefs) if (key.startsWith(`${partition(context)}|`) && existing.briefDate === record.briefDate && existing.status === 'Accepted') this.briefs.set(key, { ...existing, status: 'Superseded' });
    const accepted = { ...record, status: 'Accepted' as const };
    this.briefs.set(`${partition(context)}|${id}`, accepted);
    this.appendAudit(context, 'dailyBrief', 'accepted', id, actorUid, accepted.contentHash);
    return accepted;
  }
  async getAcceptedDailyBrief(context: PersistenceContext, date: string): Promise<DailyBriefRecord | null> {
    return [...this.briefs.entries()].find(([key, value]) => key.startsWith(`${partition(context)}|`) && value.briefDate === date && value.status === 'Accepted')?.[1] ?? null;
  }
  async createCommand(context: PersistenceContext, input: { id: string; idempotencyKey: string; proposedChangeHash: string }): Promise<CommandRecord> {
    const key = `${partition(context)}|${input.id}`;
    if ([...this.commands.values()].some(command => command.idempotencyKey === input.idempotencyKey)) throw new Error('Duplicate command idempotency key.');
    const record: CommandRecord = { ...input, status: 'Draft', approver: null, approvedAt: null, dryRun: true };
    this.commands.set(key, record); return record;
  }
  async transitionCommand(context: PersistenceContext, id: string, status: CommandStatus | 'Completed', actorUid: string): Promise<CommandRecord> {
    if (status === 'Completed') throw new Error('Dry-run commands cannot become Completed.');
    const key = `${partition(context)}|${id}`; const record = this.commands.get(key); if (!record) throw new Error('Command not found.');
    const updated = { ...record, status, approver: actorUid, approvedAt: new Date().toISOString(), dryRun: true } as CommandRecord;
    this.commands.set(key, updated); this.appendAudit(context, 'command', status, id, actorUid, updated.proposedChangeHash); return updated;
  }
  async listAudit(context: PersistenceContext, limit = QUERY_LIMIT): Promise<ListResult<AuditRecord>> { return { items: (this.audits.get(partition(context)) ?? []).slice(0, Math.min(limit, QUERY_LIMIT)), nextCursor: null }; }
  private appendAudit(context: PersistenceContext, domain: string, action: string, recordId: string, actorUid: string, hash: string): void {
    const audit: AuditRecord = { id: crypto.randomUUID(), domain, action, recordId, actorUid, createdAt: new Date().toISOString(), contentHash: hash };
    this.audits.set(partition(context), [audit, ...(this.audits.get(partition(context)) ?? [])]);
  }
}

export class FirestorePersistentRepositories {
  constructor(private readonly db: Firestore) {}
  private collection(context: PersistenceContext, domain: string) { return this.db.collection('persistentIntelligence').doc(context.environment).collection('workspaces').doc(context.workspaceAccount.toLowerCase()).collection('modes').doc(context.workspaceMode).collection(domain); }
  async createIntelligence(context: PersistenceContext, input: Omit<IntelligenceRecord, 'createdAt'>): Promise<IntelligenceRecord> { const record = { ...input, createdAt: new Date().toISOString(), ...context }; await this.collection(context, 'intelligence').doc(record.id).create(record); return record; }
  async listIntelligence(context: PersistenceContext, limit = QUERY_LIMIT): Promise<ListResult<IntelligenceRecord>> { const snapshot = await this.collection(context, 'intelligence').orderBy('createdAt', 'desc').limit(Math.min(limit, QUERY_LIMIT)).get(); return { items: snapshot.docs.map(doc => doc.data() as IntelligenceRecord), nextCursor: snapshot.docs.at(-1)?.id ?? null }; }
  async createDailyBriefDraft(context: PersistenceContext, input: { id: string; briefDate: string; payload: unknown }): Promise<DailyBriefRecord> { const record: DailyBriefRecord = { ...input, contentHash: contentHash(input.payload), status: 'Draft', createdAt: new Date().toISOString() }; await this.collection(context, 'dailyBriefs').doc(record.id).create({ ...record, ...context }); return record; }
  async acceptDailyBrief(context: PersistenceContext, id: string, hash: string, actorUid: string): Promise<DailyBriefRecord> { const briefs = this.collection(context, 'dailyBriefs'); const index = this.collection(context, 'dailyBriefAcceptances').doc('pending'); return this.db.runTransaction(async tx => { const draft = await tx.get(briefs.doc(id)); if (!draft.exists) throw new Error('Daily Brief not found.'); const record = draft.data() as DailyBriefRecord; if (record.contentHash !== hash) throw new Error('Daily Brief content hash mismatch.'); const acceptance = this.collection(context, 'dailyBriefAcceptances').doc(record.briefDate); const accepted = await tx.get(acceptance); if (accepted.exists) tx.update(briefs.doc(accepted.data()?.briefId), { status: 'Superseded' }); tx.update(briefs.doc(id), { status: 'Accepted' }); tx.set(acceptance, { briefId: id, contentHash: hash, actorUid, acceptedAt: new Date().toISOString() }); tx.create(this.collection(context, 'audits').doc(), { domain: 'dailyBrief', action: 'accepted', recordId: id, actorUid, contentHash: hash, createdAt: new Date().toISOString(), ...context }); return { ...record, status: 'Accepted' }; }); }
}

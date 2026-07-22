import crypto from 'node:crypto';
import type { AuthenticatedIdentity } from './auth';
import type { PersistenceContext } from './persistence';

export type AuthenticatedRequestContext = PersistenceContext & { uid: string; authenticatedEmail: string; repositoryAdapter: 'memory' | 'firestore'; requestId: string };

export function buildRequestContext(identity: AuthenticatedIdentity, runtime: PersistenceContext & { adapter: 'memory' | 'firestore' }): AuthenticatedRequestContext {
  if (identity.email.toLowerCase() !== runtime.workspaceAccount.toLowerCase()) throw new Error('Authenticated workspace does not match server workspace.');
  return { ...runtime, uid: identity.uid, authenticatedEmail: identity.email, repositoryAdapter: runtime.adapter, requestId: crypto.randomUUID() };
}

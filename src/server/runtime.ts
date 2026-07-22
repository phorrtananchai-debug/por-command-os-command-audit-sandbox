import { applicationDefault, cert, deleteApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { createFirebaseAdminAuthVerifier, type AuthVerifier } from './auth';
import { FirestorePersistentRepositories, InMemoryPersistentRepositories, type PersistenceContext } from './persistence';
import { FirestoreFeedbackRepository, FirestorePreferenceProfileRepository, InMemoryFeedbackRepository, InMemoryPreferenceProfileRepository, type FeedbackRepository, type PreferenceProfileRepository } from './feedbackPersistence';

export type PersistentRepositoryContainer = { intelligence: InMemoryPersistentRepositories | FirestorePersistentRepositories; feedback: FeedbackRepository; preferences: PreferenceProfileRepository; dailyBriefs: { unavailable: true }; snapshots: { unavailable: true }; commands: { unavailable: true }; audits: { unavailable: true }; newsDeduplication: { unavailable: true } };

export type PersistentRuntime = {
  adapter: 'memory' | 'firestore';
  persistenceEnabled: boolean;
  context: PersistenceContext;
  repositories: PersistentRepositoryContainer;
  authVerifier: AuthVerifier;
  diagnostics: { collectionPrefix: string; emulator: boolean; queryLimit: number };
  dispose(): Promise<void>;
};

function required(name: string): string { const value = process.env[name]; if (!value) throw new Error(`${name} is required when PERSISTENCE_ADAPTER=firestore.`); return value; }

export function createMemoryPersistentRuntime(options: { authVerifier?: AuthVerifier; context?: PersistenceContext } = {}): PersistentRuntime {
  const expectedWorkspaceEmail = process.env.EXPECTED_WORKSPACE_EMAIL || 'workspace@example.invalid';
  const context: PersistenceContext = options.context ?? { environment: process.env.NODE_ENV === 'production' ? 'production' : 'development', workspaceAccount: expectedWorkspaceEmail, workspaceMode: process.env.PERSISTENCE_WORKSPACE_MODE === 'Live' ? 'Live' : 'Demo' };
  const authVerifier = options.authVerifier ?? { async verifyIdToken() { throw new Error('Firebase Admin authentication is not configured.'); } };
  const emulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
  return { adapter: 'memory', persistenceEnabled: false, context, repositories: { intelligence:new InMemoryPersistentRepositories(),feedback:new InMemoryFeedbackRepository(),preferences:new InMemoryPreferenceProfileRepository(),dailyBriefs:{unavailable:true},snapshots:{unavailable:true},commands:{unavailable:true},audits:{unavailable:true},newsDeduplication:{unavailable:true} }, authVerifier, diagnostics: { collectionPrefix: 'persistentIntelligence', emulator, queryLimit: 50 }, async dispose() {} };
}

export function createPersistentRuntime(): PersistentRuntime {
  const expectedWorkspaceEmail = process.env.EXPECTED_WORKSPACE_EMAIL || 'workspace@example.invalid';
  const context: PersistenceContext = { environment: process.env.NODE_ENV === 'production' ? 'production' : 'development', workspaceAccount: expectedWorkspaceEmail, workspaceMode: process.env.PERSISTENCE_WORKSPACE_MODE === 'Live' ? 'Live' : 'Demo' };
  const adapter = process.env.PERSISTENCE_ADAPTER === 'firestore' ? 'firestore' : 'memory';
  const emulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
  if (adapter === 'memory') return createMemoryPersistentRuntime({ context });
  if (context.environment === 'production' && process.env.ALLOW_PRODUCTION_FIRESTORE !== 'true') throw new Error('Production Firestore is disabled. Set ALLOW_PRODUCTION_FIRESTORE=true only after deployment review.');
  const projectId = required('FIREBASE_PROJECT_ID');
  const existingApp = getApps()[0];
  const app = existingApp ?? initializeApp(emulator ? { projectId } : process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY ? { credential: cert({ projectId, clientEmail: required('FIREBASE_CLIENT_EMAIL'), privateKey: required('FIREBASE_PRIVATE_KEY').replace(/\\n/g, '\n') }) } : { credential: applicationDefault(), projectId });
  const db=getFirestore(app); return { adapter, persistenceEnabled: true, context, repositories: { intelligence:new FirestorePersistentRepositories(db),feedback:new FirestoreFeedbackRepository(db),preferences:new FirestorePreferenceProfileRepository(db),dailyBriefs:{unavailable:true},snapshots:{unavailable:true},commands:{unavailable:true},audits:{unavailable:true},newsDeduplication:{unavailable:true} }, authVerifier: createFirebaseAdminAuthVerifier(getAuth(app)), diagnostics: { collectionPrefix: 'persistentIntelligence', emulator, queryLimit: 50 }, async dispose() { if (!existingApp) await deleteApp(app); } };
}

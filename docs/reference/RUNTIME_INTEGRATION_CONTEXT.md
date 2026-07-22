# Runtime and composition context (sanitized)

`PersistentRuntime` currently selects `memory` unless `PERSISTENCE_ADAPTER=firestore`. Firestore selection is explicit, requires `FIREBASE_PROJECT_ID`, has no memory fallback, and refuses production Firestore unless an additional deployment-review guard is enabled. The runtime owns Firebase Admin disposal when it created the app.

The current container exposes unavailable placeholders for `commands` and `audits`. Packet 4 must replace only those placeholders with Firestore or explicit-memory implementations, add a `CommandService`, and expose truthful adapter diagnostics. The copied `applicationDependencies.private-context.ts.txt` and `applicationComposition.private-context.ts.txt` show the private type/container shape. Imports from the omitted legacy `server_intelligence` subsystem are intentionally unresolved reference-only context; they must not be copied into the public sandbox.

Authentication is represented by `AuthVerifier`, `createProtectedRouteMiddleware`, and `buildRequestContext`. The production verifier is Firebase Admin only. Test verifiers belong only in tests and must not be added to production composition.

# Public export security report

Status: PASS — sanitized context export.

Included: Command/Audit typed domain, service, memory repositories/coordinator, Packet 3A Firestore paths/serialization, runtime/auth/request-context sources, emulator configuration, focused tests, and sanitized architecture references.

Excluded: Git history, secrets, `.env`, credentials, production Firebase configuration, operational datasets, Google Workspace/Gemini integrations, frontend assets, unrelated routes, `node_modules`, build output, logs, and emulator state.

Replacements: private workspace defaults and administrator identities were replaced with `workspace@example.invalid`; the emulator project is `demo-persistent-intelligence`. Private application-composition files are retained only as `.txt` reference context, with omitted legacy imports explicitly called out.

Validation before publication: fresh `npm install` completed; 22/22 tests passed; TypeScript lint passed; TypeScript build passed. `npm install` reported 11 moderate transitive dependency vulnerabilities and four deprecation notices. No automated upgrades were applied.

The secret/identity scan found no credentials, private keys, API keys, production project IDs, real email addresses, absolute local paths, or private repository URLs in publishable files. Matches in `.git` were excluded from the publishable scan, and interface parameter names such as `token` were reviewed as non-secret code.

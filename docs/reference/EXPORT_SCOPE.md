# Export scope

This branch is a history-free, sanitized integration context for the Command/Audit migration. It is not a deployable Por Command OS application.

Executable source contains only the typed persistence foundation and its direct support modules. Reference-only private composition context is stored as `.txt`, preventing omitted legacy dependencies from being built or executed.

The Firestore rules deliberately deny browser access because the private runtime uses Firebase Admin and this public export must not imply a client security policy for unrelated private collections.

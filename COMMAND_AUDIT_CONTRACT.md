# Command/Audit Contract

Partition is authoritative environment/workspace/mode; actor identity is server-derived. Repository APIs are async; list limit is 20 default and 50 maximum. Audit is append-only. Transitions use intent and read latest state inside the coordinator. Creation must atomically publish Command and Audit. Firestore must add durable partition-scoped idempotency. Packet 3A defines paths/schemas. All work remains dry-run; Workspace writes and external execution are disabled.

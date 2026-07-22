# Query Inventory

| Repository operation | Bound | Ordering | Partition |
| --- | --- | --- | --- |
| Command get/find idempotency | single record | n/a | environment/workspace/mode |
| Command list | default 20, maximum 50 | requestedAt desc, ID desc | environment/workspace/mode |
| Audit list | default 20, maximum 50 | occurredAt desc, ID desc | environment/workspace/mode |

There is no unbounded foundation list operation. Packet 3 must preserve these bounds and ordering with Firestore queries/indexes and emulator proof.

The invalid runtime categories `0`, negative integer, non-integer, NaN, Infinity, above maximum, and a string passed through an unsafe boundary all throw `RangeError`.

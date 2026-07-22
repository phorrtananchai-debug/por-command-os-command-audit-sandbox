export type CommandTransactionErrorCode = 'DUPLICATE' | 'NOT_FOUND' | 'INVALID_TRANSITION' | 'VALIDATION' | 'ATOMIC_FAILURE';
export class CommandTransactionError extends Error { readonly name = 'CommandTransactionError'; constructor(readonly code: CommandTransactionErrorCode, message: string) { super(message); } }

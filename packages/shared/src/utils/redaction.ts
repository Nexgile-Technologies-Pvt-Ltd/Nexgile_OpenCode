/**
 * The redaction of secrets, as it always was here. The code is in `packages/redaction`, which imports nothing, so that
 * a program without `@nexgile/shared` (the Runtime of ADR 0033, through `@nexgile/db`) uses the same rules.
 */
export * from '@nexgile/redaction';

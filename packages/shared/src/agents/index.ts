/**
 * Agents a session can run as. The registry (./builtin.ts) is renderer-safe;
 * prompt sections live in ./prompt.ts (`@nexgile/shared/agents/prompt`, Node only).
 */

export * from './builtin.ts';

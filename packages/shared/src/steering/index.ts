/**
 * Steering files (E6-1): Kiro-style project rules in `.nexgile/steering/`
 * (workspace) and `~/.nexgile-opencode/steering/` (global), with inclusion modes
 * always / fileMatch / manual (#name) / auto (description match), plus
 * AGENTS.md (global, root, nested) and the agent-maintained folder instructions.
 */
export * from './types.ts';
export * from './storage.ts';
export * from './inclusion.ts';
export * from './file-references.ts';

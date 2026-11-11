/**
 * Hooks (E7): `.nexgile/hooks/<id>.json` files that run a shell command or ask
 * the agent when a trigger fires. See types.ts for the file format.
 */

export * from './types.ts';
export * from './schema.ts';
export * from './matcher.ts';
export * from './storage.ts';
export * from './runner.ts';
export * from './automations-compat.ts';
export * from './gallery.ts';
// hooks.json (MSH-12): the file format, the 39 events, the engine and a session's runtime
export * from './events.ts';
export * from './hooks-file.ts';
export * from './engine.ts';
export * from './session.ts';
export * from './file-changes.ts';
export * from './payload-helpers.ts';
export * from './trust.ts';
// Claude Code hooks and hooks in skills (MSH-16)
export * from './claude-format.ts';
export * from './skill-hooks.ts';
export * from './list.ts';
export * from './settings.ts';
export * from './starter.ts';
// One-time migration of the older hook files into hooks.json (MSH-20)
export * from './migration.ts';
export * from './legacy-convert.ts';
export * from './jsonc-edit.ts';

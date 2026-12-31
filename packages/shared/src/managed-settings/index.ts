/**
 * Managed settings (issue #79): organization policies from MDM (macOS), Group
 * Policy (Windows) or a policy file (Linux). Node only; the renderer imports
 * `@nexgile/shared/managed-settings/types` and `.../match`.
 */

export * from './types.ts';
export * from './parse.ts';
export * from './match.ts';
export * from './sources.ts';
export * from './runtime.ts';
export * from './loader.ts';
export * from './for-person.ts';

/**
 * Agent ignore files (E6-4): `.nexgileignore`, the global `nexgileignore` and
 * the `agentIgnoreFiles` setting. See `matcher.ts` (gitignore semantics),
 * `checker.ts` (path rules and exemptions), `settings.ts` (the setting) and
 * `loader.ts` (loading and caching). `scope.ts` (RPO-7.2) keeps one session to
 * some places of one folder.
 */
export * from './matcher.ts';
export * from './checker.ts';
export * from './settings.ts';
export * from './loader.ts';
export * from './scope.ts';

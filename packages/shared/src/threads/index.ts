/**
 * Threads in OpenCode Projects (THR-01, issue #142 and the THR issues after it, epic #100).
 *
 * A Project runs threads: its page gains Chat (the project chat with its coordinator), Threads
 * and Overview while the `threads.enabled` setting is on. Records live in the project's folder
 * (`projects/{slug}/threads/`). Browser-safe parts: `@nexgile/shared/threads/settings`,
 * `@nexgile/shared/threads/types`.
 */

export * from './settings.ts'
export * from './types.ts'
export * from './state.ts'
export * from './overview.ts'
export * from './storage.ts'
export * from './wake.ts'
export * from './thread-prompt.ts'
export * from './worktrees.ts'

/**
 * Source Control view (gap analysis E2-4): git status, staging, commits, branches, sync and AI
 * commit messages for the repository a session works in. RPCs: handlers/rpc/source-control.ts.
 */

export * from './operations'
export { parsePorcelainV2 } from './status'
export { buildCommitMessagePrompt, collectCommitContext, normalizeCommitMessage, CONVENTIONAL_HEADER } from './commit-message'

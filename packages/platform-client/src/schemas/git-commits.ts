/**
 * PRQ-6: the last commits that the agents of an organisation made and pushed, with whose name stands on each, for Settings, Git
 * (docs/security/person-git-tokens.md). Kept while the organisation chose names of people or signs its commits (PRQ-7): 90 days, the newest 1,000.
 *
 * GET /api/v1/orgs/:orgId/git/commits   git.commits.list   git.installation.manage (owners, admins)
 *
 * The workspaces tell of them (the runner event `session.committed`). Who may not open a workspace reads its name, and not what the
 * chat is called.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { COMMIT_SIGNATURES, SIGNATURE_DOUBTS } from './git-signing.ts'

/** Whose name: the person's, our bot's, or our bot's with the person beside it. */
export const COMMIT_NAMES = ['person', 'bot', 'bot_with_person'] as const
export type CommitName = (typeof COMMIT_NAMES)[number]

/**
 * Why our bot did it although the organisation asked for the person: nobody known asked, a schedule, an event or a service token started
 * it, several people asked together, or whoever asked linked no account, was not in the workspace, or cannot link one at this server.
 */
export const COMMIT_BOT_REASONS = ['no_person', 'schedule', 'event', 'service', 'several', 'not_linked', 'away', 'no_sign_in'] as const
export type CommitBotReason = (typeof COMMIT_BOT_REASONS)[number]

export const AGENT_COMMITS_PAGE = 50

export const AgentCommit = z.strictObject({
  id: Id,
  sha: z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/),
  /** Its page at the Git server; null for a server whose pages we do not know. */
  url: z.string().max(4096).nullable(),
  repository: z.string().max(512),
  committedAt: Timestamp,
  as: z.enum(COMMIT_NAMES),
  why: z.enum(COMMIT_BOT_REASONS).nullable(),
  /** Whose name it is, or who stands beside our bot; null: nobody, or their account here is gone. */
  person: z.strictObject({ id: Id, name: z.string().max(500) }).nullable(),
  /** Whether it is signed, and what the Git server says of that (PRQ-7); null: it is not. Left out while signing is switched off. */
  signature: z.enum(COMMIT_SIGNATURES).nullable().optional(),
  /** With `unverified`: why. */
  doubt: z.enum(SIGNATURE_DOUBTS).nullable().optional(),
  workspace: z.strictObject({ id: Id, name: z.string().max(500) }),
  /** The chat it was made in; null for whoever may not open the workspace. `title` null: it has none. */
  chat: z.strictObject({ sessionId: z.string().max(200), title: z.string().max(200).nullable() }).nullable(),
})
export type AgentCommit = z.infer<typeof AgentCommit>

export const AgentCommits = z.strictObject({ items: z.array(AgentCommit).max(AGENT_COMMITS_PAGE), nextCursor: z.string().nullable() })
export type AgentCommits = z.infer<typeof AgentCommits>

export const GIT_COMMIT_ROUTES = {
  'git.commits.list': defineRoute({
    id: 'git.commits.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/git/commits',
    params: z.strictObject({ orgId: Id }),
    query: z.strictObject({ cursor: z.string().max(200).optional() }),
    response: AgentCommits,
    auth: 'session',
    scope: 'org',
  }),
} as const

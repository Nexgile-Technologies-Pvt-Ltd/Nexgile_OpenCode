/**
 * BRN-4: a person's own Git host account, and the organisation setting that makes agents read only what that account
 * can open (docs/cloud/github-app.md "A person's GitHub account", docs/specs/ask-the-agent.md "Whose access the agent
 * reads with").
 *
 * GET    /api/v1/me/git-identities                 me.gitIdentities.list    the signed-in person
 * POST   /api/v1/me/git-identities/github          me.gitIdentities.link    the signed-in person
 * DELETE /api/v1/me/git-identities/github          me.gitIdentities.unlink  the signed-in person
 * GET    /api/v1/orgs/:orgId/git/settings          git.settings.get         repo.list (every member)
 * PUT    /api/v1/orgs/:orgId/git/settings          git.settings.update      git.installation.manage (owners, admins)
 *
 * Linking answers the GitHub URL of the GitHub App's own user authorization; GitHub sends the person back to PLT-05's
 * callback (`/api/v1/git/github/callback`, the App's one callback URL), which tells a link from an install by its
 * `state`, keeps GitHub's user id and login (never a token) and redirects to `/account/git-accounts?linked=github`, or
 * `?error=<GIT_LINK_ERRORS code>`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

export const GIT_IDENTITY_PROVIDERS = ['github'] as const
export type GitIdentityProvider = (typeof GIT_IDENTITY_PROVIDERS)[number]

/**
 * The codes of `/account/git-accounts?error=<code>`: `cancelled` (the person did not authorize the App on GitHub),
 * `state_invalid` (the link was not this person's, was used, or is older than 15 minutes; or GitHub refused the code),
 * `github_unavailable` (GitHub did not answer), `already_linked` (that GitHub account is linked to another Nexgile
 * account).
 */
export const GIT_LINK_ERRORS = ['cancelled', 'state_invalid', 'github_unavailable', 'already_linked'] as const
export type GitLinkError = (typeof GIT_LINK_ERRORS)[number]

/** How long a link the person started stays usable. */
export const GIT_LINK_ATTEMPT_MINUTES = 15

export const GitIdentity = z.strictObject({
  provider: z.enum(GIT_IDENTITY_PROVIDERS),
  /** The account's login on the host (GitHub's, as GitHub last gave it). */
  login: z.string().max(100),
  linkedAt: Timestamp,
})
export type GitIdentity = z.infer<typeof GitIdentity>

export const GitIdentitiesAnswer = z.strictObject({
  identities: z.array(GitIdentity).max(GIT_IDENTITY_PROVIDERS.length),
  /** Whether this deployment's GitHub App is set up, so a GitHub account can be linked. */
  github: z.strictObject({ available: z.boolean() }),
})
export type GitIdentitiesAnswer = z.infer<typeof GitIdentitiesAnswer>

export const StartGitLinkAnswer = z.strictObject({
  /** `<GITHUB_WEB_URL>/login/oauth/authorize?client_id=…&state=…`: send the person's browser there. */
  url: z.string().max(4096),
})

/** The organisation's Git settings. */
export const OrgGitSettings = z.strictObject({
  /**
   * "Agents read only repositories the person can open on the Git host": off (the default), the project agent reads
   * every repository connected to the project for anyone with a role on it; on, a person's chats, jobs and test runs
   * read only the GitHub repositories their linked account can open (public ones for everyone), and no GitLab or other
   * repository.
   */
  agentReadsPersonAccess: z.boolean(),
  /** The last change, or null while it was never changed. */
  updatedAt: Timestamp.nullable(),
})
export type OrgGitSettings = z.infer<typeof OrgGitSettings>

/**
 * Why the agent did not read a repository for a person while the setting is on: `not_linked` (a private GitHub
 * repository, and the person linked no GitHub account), `no_access` (GitHub says their account cannot open it),
 * `not_github` (a GitLab or other repository: no person's access is known there), `github_unavailable` (GitHub did not
 * answer; nothing is read until it does).
 */
export const REPOSITORY_NOT_READ_REASONS = ['not_linked', 'no_access', 'not_github', 'github_unavailable'] as const
export type RepositoryNotReadReason = (typeof REPOSITORY_NOT_READ_REASONS)[number]

/** A repository of the project the agent did not read for the person (an answer's note). */
export const RepositoryNotRead = z.strictObject({
  id: Id,
  fullName: z.string().max(300),
  reason: z.enum(REPOSITORY_NOT_READ_REASONS),
})
export type RepositoryNotRead = z.infer<typeof RepositoryNotRead>

export const OrgGitSettingsBody = z.strictObject({ agentReadsPersonAccess: z.boolean() })
export type OrgGitSettingsBody = z.infer<typeof OrgGitSettingsBody>

export const GIT_IDENTITY_ROUTES = {
  'me.gitIdentities.list': defineRoute({
    id: 'me.gitIdentities.list',
    method: 'GET',
    path: '/api/v1/me/git-identities',
    response: GitIdentitiesAnswer,
    auth: 'session',
    scope: 'user',
  }),
  'me.gitIdentities.link': defineRoute({
    id: 'me.gitIdentities.link',
    method: 'POST',
    path: '/api/v1/me/git-identities/github',
    response: StartGitLinkAnswer,
    auth: 'session',
    scope: 'user',
  }),
  'me.gitIdentities.unlink': defineRoute({
    id: 'me.gitIdentities.unlink',
    method: 'DELETE',
    path: '/api/v1/me/git-identities/github',
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'user',
  }),
  'git.settings.get': defineRoute({
    id: 'git.settings.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/git/settings',
    params: z.strictObject({ orgId: Id }),
    response: OrgGitSettings,
    auth: 'session',
    scope: 'org',
  }),
  'git.settings.update': defineRoute({
    id: 'git.settings.update',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/git/settings',
    params: z.strictObject({ orgId: Id }),
    body: OrgGitSettingsBody,
    response: OrgGitSettings,
    auth: 'session',
    scope: 'org',
  }),
} as const

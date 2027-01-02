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
 *
 * PRQ-6: commits and pull requests in the person's name (docs/security/person-git-tokens.md). An organisation chooses whose name
 * stands there (`OrgGitSettings.commits`), and a person links their account at each of its Git servers:
 *
 * POST   /api/v1/me/git-identities/accounts                     me.gitAccounts.link    the signed-in person
 * DELETE /api/v1/me/git-identities/accounts/:orgId/:accountId   me.gitAccounts.unlink  the signed-in person
 *
 * POST   /api/v1/orgs/:orgId/git/settings/remind                git.settings.remind    git.installation.manage (owners, admins)
 *
 * Without the switch `cloud.person_commits` no answer has any of it.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Slug, Timestamp } from './common.ts'
import { GIT_PROVIDERS, PULL_REQUEST_HOSTS } from './git.ts'
import { SigningCheck, SigningKeys } from './git-signing.ts'
import { REPOSITORIES_BY } from './repository-rights.ts'

export const GIT_IDENTITY_PROVIDERS = ['github'] as const
export type GitIdentityProvider = (typeof GIT_IDENTITY_PROVIDERS)[number]

/**
 * The codes of `/account/git-accounts?error=<code>`: `cancelled` (the person did not authorize the App on GitHub),
 * `state_invalid` (the link was not this person's, was used, or is older than 15 minutes; or GitHub refused the code),
 * `github_unavailable` (GitHub did not answer), `already_linked` (that GitHub account is linked to another Nexgile
 * account). PRQ-6: `host_unavailable` (the Git server did not answer, or does not know Nexgile any more), `turned_off` (the
 * organisation does not keep anything of its people's accounts any more), `no_access` (the account may do nothing at the server, or
 * has no confirmed address there).
 */
export const GIT_LINK_ERRORS = ['cancelled', 'state_invalid', 'github_unavailable', 'already_linked', 'host_unavailable', 'turned_off', 'no_access'] as const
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

/**
 * Whose name stands on what the agents commit and on the pull requests that they open: our bot's; our bot's, with the person beside
 * it (`Co-authored-by`); or the person's, who needs a linked account for it.
 */
export const COMMIT_IDENTITIES = ['bot', 'bot_with_person', 'person'] as const
export type CommitIdentity = (typeof COMMIT_IDENTITIES)[number]

/**
 * What is kept of a person's account: name and address (`identity`); also their access, which works (`valid`), which the server
 * took back (`ended`), or which waits for the sign-in that an organisation wants at the server itself (`sso`).
 */
export const PERSON_GIT_STATES = ['identity', 'valid', 'ended', 'sso'] as const
export type PersonGitState = (typeof PERSON_GIT_STATES)[number]

/** A Git server of an organisation, and the person's account there. */
export const PersonGitPlace = z.strictObject({
  provider: z.enum(PULL_REQUEST_HOSTS),
  baseUrl: z.url().max(500),
  /** Its name as people know it: `github.com`. */
  host: z.string().max(300),
  /** Whether people can sign in there: GitHub's App is set up, or an Admin entered how. */
  canSignIn: z.boolean(),
  /** Name and address of the commits; null while nothing is linked. */
  person: z.strictObject({ login: z.string().max(320), name: z.string().max(200), email: z.string().max(320) }).nullable(),
  /** The account as this organisation keeps it; null: it keeps nothing (a GitHub account may be linked for what agents read). */
  accountId: Id.nullable(),
  state: z.enum(PERSON_GIT_STATES).nullable(),
  linkedAt: Timestamp.nullable(),
  /** What the server said of the newest commit with the person's own signature (PRQ-7); left out where they can have no key of their own. */
  signature: SigningCheck.nullable().optional(),
  /** Where they enter their key there; null: the server does not check signatures. */
  keyPage: z.url().max(2048).nullable().optional(),
})
export type PersonGitPlace = z.infer<typeof PersonGitPlace>

export const PersonGitOrganisation = z.strictObject({
  id: Id,
  slug: Slug,
  name: z.string().max(200),
  /** The person's personal space (ADR 0014). */
  personal: z.boolean(),
  identity: z.enum(COMMIT_IDENTITIES),
  required: z.boolean(),
  /** CTL-5: people see here what their own account may read, so an account counts for that too. */
  repositoriesByPerson: z.literal(true).optional(),
  places: z.array(PersonGitPlace).max(100),
  /** The person's own keys for signing what is in their name (PRQ-7); left out where commits are not in their name, or while signing is switched off. */
  signing: SigningKeys.optional(),
})
export type PersonGitOrganisation = z.infer<typeof PersonGitOrganisation>

export const GitIdentitiesAnswer = z.strictObject({
  identities: z.array(GitIdentity).max(GIT_IDENTITY_PROVIDERS.length),
  /** Whether this deployment's GitHub App is set up, so a GitHub account can be linked. */
  github: z.strictObject({ available: z.boolean() }),
  /** The person's organisations that put their people's names on commits, with their Git servers. Left out when there is none. */
  organisations: z.array(PersonGitOrganisation).max(1000).optional(),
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
  /** Whose name stands on commits and pull requests (PRQ-6); left out while the feature is switched off. */
  commits: z
    .strictObject({
      identity: z.enum(COMMIT_IDENTITIES),
      /** With `person`: no pull request in another name. Somebody without a linked account is asked for it first. */
      required: z.boolean(),
      /** How many of those who may work in a workspace have linked an account; only for who may change it. */
      people: z.strictObject({ linked: z.number().int().min(0), total: z.number().int().min(0) }).nullable(),
    })
    .optional(),
  /**
   * Whether people may approve a pull request of their own in Nexgile, or one that an agent opened for them (PRQ-5); not by default. Left out while the pages of
   * pull requests are switched off.
   */
  approveOwn: z.boolean().optional(),
  /** CTL-5: which repositories a person sees; left out while that is switched off. The numbers are only for who may change it. */
  repositories: z
    .strictObject({
      by: z.enum(REPOSITORIES_BY),
      /** Workspaces that are closed for somebody on their list, because of a repository that the person may not read. */
      closedWorkspaces: z.number().int().min(0).nullable(),
      /** How many of those who may work in a workspace have linked an account whose rights can be asked for. */
      people: z.strictObject({ linked: z.number().int().min(0), total: z.number().int().min(0) }).nullable(),
      /** Git servers where nobody can say what a person may read: their private repositories are closed, unless an owner allows somebody one by name. */
      silent: z.array(z.strictObject({ provider: z.enum(GIT_PROVIDERS), host: z.string().max(500), repositories: z.number().int().min(1), why: z.enum(['no_sign_in', 'no_rights']) })).max(100).nullable(),
    })
    .optional(),
  /** The last change, or null while it was never changed. */
  updatedAt: Timestamp.nullable(),
})
export type OrgGitSettings = z.infer<typeof OrgGitSettings>

/**
 * Why the agent did not read a repository for a person while the setting is on: `not_linked` (a private GitHub
 * repository, and the person linked no GitHub account), `no_access` (GitHub says their account cannot open it),
 * `not_github` (a GitLab or other repository: no person's access is known there), `github_unavailable` (GitHub did not
 * answer; nothing is read until it does).
 *
 * Where each person sees what they may read at the Git host (CTL-5), every host is asked, and then also: `account_needed` (the person
 * has no linked account there that works), `account_no_access` (their account at a host other than GitHub cannot open it),
 * `host_unavailable` (that host did not answer), `no_sign_in` (nobody can say it at this host).
 */
export const REPOSITORY_NOT_READ_REASONS = ['not_linked', 'no_access', 'not_github', 'github_unavailable', 'account_needed', 'account_no_access', 'host_unavailable', 'no_sign_in'] as const
export type RepositoryNotReadReason = (typeof REPOSITORY_NOT_READ_REASONS)[number]

/** A repository of the project the agent did not read for the person (an answer's note). */
export const RepositoryNotRead = z.strictObject({
  id: Id,
  fullName: z.string().max(300),
  reason: z.enum(REPOSITORY_NOT_READ_REASONS),
})
export type RepositoryNotRead = z.infer<typeof RepositoryNotRead>

/** What is left out stays as it is. */
export const OrgGitSettingsBody = z
  .strictObject({
    agentReadsPersonAccess: z.boolean().optional(),
    commits: z.strictObject({ identity: z.enum(COMMIT_IDENTITIES), required: z.boolean().default(false) }).optional(),
    approveOwn: z.boolean().optional(),
    repositories: z.strictObject({ by: z.enum(REPOSITORIES_BY) }).optional(),
  })
  .refine((b) => b.agentReadsPersonAccess !== undefined || b.commits !== undefined || b.approveOwn !== undefined || b.repositories !== undefined, { message: 'nothing to change' })
  .refine((b) => !b.commits?.required || b.commits.identity === 'person', { path: ['commits', 'required'], message: 'only with the name of the person' })
export type OrgGitSettingsBody = z.input<typeof OrgGitSettingsBody>

export const LinkGitAccountBody = z.strictObject({ orgId: Id, baseUrl: z.url().max(500) })

/** How many people were asked now to link an account: those who have none, and were not asked today yet. */
export const RemindedPeople = z.strictObject({ people: z.number().int().min(0) })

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
  'me.gitAccounts.link': defineRoute({
    id: 'me.gitAccounts.link',
    method: 'POST',
    path: '/api/v1/me/git-identities/accounts',
    body: LinkGitAccountBody,
    response: StartGitLinkAnswer,
    auth: 'session',
    scope: 'user',
  }),
  'me.gitAccounts.unlink': defineRoute({
    id: 'me.gitAccounts.unlink',
    method: 'DELETE',
    path: '/api/v1/me/git-identities/accounts/:orgId/:accountId',
    params: z.strictObject({ orgId: Id, accountId: Id }),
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
  'git.settings.remind': defineRoute({
    id: 'git.settings.remind',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/git/settings/remind',
    params: z.strictObject({ orgId: Id }),
    response: RemindedPeople,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
} as const

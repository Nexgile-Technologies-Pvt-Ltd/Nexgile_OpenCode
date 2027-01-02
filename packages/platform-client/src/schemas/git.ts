/**
 * GitHub App installations of an organisation (PLT-05 steps 4, 7 and 8). docs/cloud/github-app.md has the flow.
 *
 * POST   /api/v1/orgs/:orgId/git/github/install          git.install               git.installation.manage
 * GET    /api/v1/git/github/callback                     git.callback              the signed-in person who started it
 * GET    /api/v1/orgs/:orgId/git/installations           git.installations.list    repo.list
 * DELETE /api/v1/orgs/:orgId/git/installations/:id       git.installations.detach  git.installation.manage
 * POST   /api/v1/webhooks/github                         webhooks.github           signed by GitHub (HMAC)
 *
 * The install answers the GitHub URL to send the person to. GitHub sends them back to the callback, which proves the
 * person can see the installation (their own `GET /user/installations`) before attaching it, then redirects to
 * `/o/<orgSlug>/settings/git?installed=1`, or `?error=<GIT_INSTALL_ERRORS code>`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

/** The codes of `/o/<orgSlug>/settings/git?error=<code>` (WEB-07 and WEB-04 word them). */
export const GIT_INSTALL_ERRORS = ['cancelled', 'approval_requested', 'not_owner', 'personal_not_installed', 'already_attached', 'state_invalid', 'github_unavailable'] as const
export type GitInstallError = (typeof GIT_INSTALL_ERRORS)[number]

export const GIT_PROVIDERS = ['github', 'gitlab', 'generic', 'azure_devops', 'bitbucket'] as const
export type GitProvider = (typeof GIT_PROVIDERS)[number]
/** The hosts whose pull requests (or merge requests) the platform reads and opens: not a generic server, which has no API for it. */
export const PULL_REQUEST_HOSTS = ['github', 'gitlab', 'azure_devops', 'bitbucket'] as const
export type PullRequestHost = (typeof PULL_REQUEST_HOSTS)[number]
/** What a repository connected to a spec project can come from: a Git host, or an imported database export (DBR-1.2), which nobody pushes to. */
export const SPECS_REPOSITORY_PROVIDERS = [...GIT_PROVIDERS, 'import'] as const
export type SpecsRepositoryProvider = (typeof SPECS_REPOSITORY_PROVIDERS)[number]

/**
 * Whether an installation's credentials work (PLT-06): `invalid` (the host refused the token), `expired`, or
 * `suspended` (a GitHub installation suspended on GitHub).
 */
export const GIT_CREDENTIAL_STATES = ['valid', 'invalid', 'expired', 'suspended'] as const
export type GitCredentialState = (typeof GIT_CREDENTIAL_STATES)[number]

/**
 * Why Nexgile cannot read a repository that a project has: `removed` (the app was uninstalled or taken away from it, its connection was
 * removed, or it is gone from the host), `suspended` (the GitHub App is suspended on GitHub), `refused` (the host refuses the token, or it
 * has run out). It stays connected to the project until a person takes it out, and everything known of it stays.
 */
export const REPOSITORY_UNREAD_REASONS = ['removed', 'suspended', 'refused'] as const
export type RepositoryUnreadReason = (typeof REPOSITORY_UNREAD_REASONS)[number]
/** `since` null: Nexgile does not know when it began. */
export const RepositoryUnread = z.strictObject({ why: z.enum(REPOSITORY_UNREAD_REASONS), since: Timestamp.nullable() })
export type RepositoryUnread = z.infer<typeof RepositoryUnread>

/** What a connection signs in with: a token, or a service principal of Microsoft Entra ID (Azure DevOps, RPO-3.1). */
export const GIT_SIGN_INS = ['token', 'client_secret', 'certificate'] as const
export type GitSignIn = (typeof GIT_SIGN_INS)[number]

/**
 * RPO-9: whether requests come through to a Git server behind a relay. `problem`: `relay_away` (nothing was heard since
 * `lastSeenAt`), `relay_missing` (removed or not paired), `source_not_listed` (its file does not name the server any more), or what the
 * relay says is wrong with the server: `unreachable`, `address_unknown`, `credential_refused`, `host_not_listed`, `wrong_answer`. An open list.
 */
export const GitRelayState = z.strictObject({ name: z.string().max(255).nullable(), lastSeenAt: Timestamp.nullable(), problem: z.string().max(60).nullable() })
export type GitRelayState = z.infer<typeof GitRelayState>

/** As many repositories as one connection lists, at every host. */
export const GIT_CONNECTION_REPOSITORIES_MAX = 2000

/** A GitLab, generic, Azure DevOps or Bitbucket connection's credential, as owners and admins see it (never the credential itself; PLT-06). */
export const GitConnection = z.strictObject({
  baseUrl: z.string().max(2048),
  /** `hostname`, or `hostname:port` when the port is not 443. */
  host: z.string().max(261),
  label: z.string().max(80),
  scopes: z.array(z.string().max(64)).max(50),
  canPush: z.boolean(),
  signIn: z.enum(GIT_SIGN_INS),
  /** Of a service principal: its Entra tenant (id or domain name) and its application id. */
  tenant: z.string().max(253).nullable(),
  clientId: z.string().max(36).nullable(),
  credentialState: z.enum(GIT_CREDENTIAL_STATES),
  /** When the token, the client secret or the certificate ends; null when nobody said or it does not end. */
  tokenExpiresAt: Timestamp.nullable(),
  validatedAt: Timestamp,
  /** When another credential was given last (CLI-11); null while it has its first one. The daily validation does not change it. */
  rotatedAt: Timestamp.nullable().optional(),
  /** Why the last daily validation could not reach the host (the state stays). */
  lastError: z.string().max(2000).nullable(),
  /** A GitLab webhook is set up (PLT-06 step 9). */
  webhook: z.boolean(),
  /** It lists `GIT_CONNECTION_REPOSITORIES_MAX` repositories: its host may have more. */
  limitReached: z.literal(true).optional(),
  /** RPO-9: the server is inside a network, and a relay there reaches it. */
  relay: GitRelayState.extend({
    /** The knowledge connection of the relay; null when it was removed. */
    connectionId: Id.nullable(),
    /** The relay's own word for the server. */
    source: z.string().max(40),
    /** The relay takes the server's webhooks. */
    webhooks: z.boolean(),
  }).optional(),
})
export type GitConnection = z.infer<typeof GitConnection>

/** How long an install the person started stays usable (step 4). */
export const GIT_INSTALL_ATTEMPT_MINUTES = 15

/** A GitHub login, never a repository, URL or installation id supplied as a callback parameter. */
export const GitHubTeamAccount = z.string().regex(/^[A-Za-z0-9-]{1,100}$/)

export const StartInstallAnswer = z.strictObject({
  /** GitHub's installation page or its OAuth authorization page for an existing installation. */
  url: z.string().max(4096),
})

/**
 * GitHub's redirect after the installation and its user authorization. Not a strict object: GitHub may add
 * parameters of its own, which are dropped. None of these values is trusted (step 4).
 */
export const GitHubCallbackQuery = z.object({
  code: z.string().min(1).max(512).optional(),
  installation_id: z.string().max(64).optional(),
  setup_action: z.string().max(64).optional(),
  state: z.string().max(512).optional(),
  error: z.string().max(256).optional(),
  error_description: z.string().max(2048).optional(),
})

export const GitInstallation = z.strictObject({
  id: Id,
  provider: z.enum(GIT_PROVIDERS),
  /** The GitHub account (organisation or user) the App is installed on. */
  accountLogin: z.string().max(255),
  accountType: z.string().max(32),
  /** `all` or `selected` repositories of the account, as chosen on GitHub. */
  repositorySelection: z.enum(['all', 'selected']).nullable(),
  /** Suspended on GitHub: no tokens until it is unsuspended. */
  suspended: z.boolean(),
  createdAt: Timestamp,
  /** A GitLab or generic connection's token (null for GitHub). */
  connection: GitConnection.nullable(),
})

export const GitInstallationsList = z.strictObject({ items: z.array(GitInstallation).max(1000) })

export const GitInstallationParams = z.strictObject({ orgId: Id, id: Id })

export const DetachInstallationBody = z.strictObject({
  /** The installation's `accountLogin`, typed again (400 `confirm_mismatch` otherwise). */
  confirm: z.string().min(1).max(255),
})

export const DetachInstallationAnswer = z.strictObject({
  /** Where an owner of the GitHub account uninstalls the App (detaching does not uninstall it). */
  uninstallUrl: z.string().max(4096),
  /** Repositories of the installation that are now marked removed. */
  repositoriesRemoved: z.number().int().min(0),
})

export const WebhookAnswer = z.strictObject({})

/** Largest webhook body GitHub sends (25 MB, "Webhook events and payloads"). */
export const GITHUB_WEBHOOK_MAX_BYTES = 26_214_400

export type GitInstallation = z.infer<typeof GitInstallation>

export const GIT_ROUTES = {
  'git.install': defineRoute({
    id: 'git.install',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/git/github/install',
    params: z.strictObject({ orgId: Id }),
    query: z.strictObject({
      existing: z.literal('personal').optional(),
      teamAccount: GitHubTeamAccount.optional(),
    }).refine(q => !(q.existing && q.teamAccount)),
    response: StartInstallAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'git.callback': defineRoute({
    id: 'git.callback',
    method: 'GET',
    path: '/api/v1/git/github/callback',
    query: GitHubCallbackQuery,
    response: { kind: 'redirect' },
    status: 302,
    auth: 'session',
    scope: 'user',
  }),
  'git.installations.list': defineRoute({
    id: 'git.installations.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/git/installations',
    params: z.strictObject({ orgId: Id }),
    response: GitInstallationsList,
    auth: 'session',
    scope: 'org',
  }),
  'git.installations.detach': defineRoute({
    id: 'git.installations.detach',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/git/installations/:id',
    params: GitInstallationParams,
    body: DetachInstallationBody,
    response: DetachInstallationAnswer,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'webhooks.github': defineRoute({
    id: 'webhooks.github',
    method: 'POST',
    path: '/api/v1/webhooks/github',
    response: WebhookAnswer,
    status: 202,
    idempotency: { refuse: 'GitHub deduplicates by X-GitHub-Delivery, which the handler stores; an Idempotency-Key adds nothing' },
    maxBodyBytes: GITHUB_WEBHOOK_MAX_BYTES,
    auth: 'webhook',
    scope: 'none',
  }),
} as const

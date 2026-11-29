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
export const GIT_INSTALL_ERRORS = ['not_owner', 'already_attached', 'state_invalid', 'github_unavailable'] as const
export type GitInstallError = (typeof GIT_INSTALL_ERRORS)[number]

export const GIT_PROVIDERS = ['github', 'gitlab', 'generic'] as const
export type GitProvider = (typeof GIT_PROVIDERS)[number]

/** How long an install the person started stays usable (step 4). */
export const GIT_INSTALL_ATTEMPT_MINUTES = 15

export const StartInstallAnswer = z.strictObject({
  /** `<GITHUB_WEB_URL>/apps/<slug>/installations/new?state=<state>`: send the person's browser there. */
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

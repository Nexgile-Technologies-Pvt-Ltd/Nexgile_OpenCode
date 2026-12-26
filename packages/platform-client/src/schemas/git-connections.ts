/**
 * GitLab and other Git hosts through access tokens (PLT-06, docs/cloud/git-hosts.md), and an Azure DevOps organisation
 * through a service principal (RPO-3.1, docs/cloud/azure-devops.md), and Bitbucket through an access token (RPO-4,
 * docs/cloud/bitbucket.md), for owners and admins (`git.installation.manage`):
 *
 * POST   /api/v1/orgs/:orgId/git/connections                                              git.connections.create
 * PUT    /api/v1/orgs/:orgId/git/connections/:installationId/token                        git.connections.rotate
 * POST   /api/v1/orgs/:orgId/git/connections/:installationId/repositories                 git.connections.repositories.add
 * DELETE /api/v1/orgs/:orgId/git/connections/:installationId/repositories/:repositoryId   git.connections.repositories.remove
 * POST   /api/v1/orgs/:orgId/git/connections/:installationId/webhook                      git.connections.webhook
 * GET    /api/v1/orgs/:orgId/git/relays                                                   git.relays.list
 * POST   /api/v1/webhooks/gitlab/:installationId                                          webhooks.gitlab (GitLab calls it)
 * POST   /api/v1/webhooks/azure-devops/:installationId                                    webhooks.azure_devops (Azure DevOps calls it)
 * POST   /api/v1/webhooks/bitbucket/:installationId                                       webhooks.bitbucket (Bitbucket calls it)
 *
 * A connection is validated before anything is stored: a refused token, a missing scope or a host that may not be
 * called answers 400 `validation_failed` with the path (`baseUrl`, `token`, `username`, `cloneUrls`), a message and a
 * `reason`, for GitLab and other Git servers one of `GIT_HOST_PROBLEMS`. The
 * token is never in an answer. Removal is `git.installations.detach`; the list is `repositories.list`.
 *
 * Azure DevOps: `baseUrl` is the organisation (`https://dev.azure.com/<organisation>`, its older
 * `https://<organisation>.visualstudio.com`, or its name alone) and `signIn` what Nexgile signs in with. The refusal's
 * path is the part to change (`signIn.tenant`, `signIn.secret`, …) and its `reason` one of `AZURE_DEVOPS_PROBLEMS`.
 *
 * Bitbucket: `baseUrl` is the address of a workspace, a project or one repository, as the browser shows it or as it is
 * cloned from; it says how much is connected. The refusal's `reason` is one of `BITBUCKET_PROBLEMS`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { EntraClientId, EntraPem, EntraSecret, EntraTenant } from './entra.ts'
import { GitInstallation } from './git.ts'
import { RelayGitHost, RelaySourceRef } from './relay.ts'
import { Repository } from './repositories.ts'

const Token = z.string().min(8).max(512).regex(/^[\x21-\x7e]+$/, 'printable characters without spaces')
const CloneUrls = z.array(z.string().min(1).max(2048)).min(1).max(50)

/** Warnings a create or a sync may answer with. */
export const GIT_CONNECTION_WARNINGS = ['project_limit_reached', 'cannot_push', 'clone_url_skipped'] as const

/**
 * Why an Azure DevOps organisation could not be connected, or no longer answers. Open list: a client shows one it does
 * not know with the message.
 */
export const AZURE_DEVOPS_PROBLEMS = [
  // the sign-in at Microsoft Entra ID
  'tenant_unknown',
  'app_unknown',
  'credential_refused',
  'credential_expired',
  'certificate_unknown',
  'certificate_invalid',
  'key_invalid',
  'key_mismatch',
  'sign_in_blocked',
  'not_in_tenant',
  // the organisation at Azure DevOps
  'organisation_invalid',
  'organisation_unknown',
  'not_in_organisation',
  'token_refused',
  'access_level',
  'no_project',
  // its list of repositories is too long to read
  'too_large',
  // the network
  'address_blocked',
  'too_many_requests',
  'unreachable',
] as const
export type AzureDevOpsProblem = (typeof AZURE_DEVOPS_PROBLEMS)[number]

/** Why a workspace, project or repository of Bitbucket could not be connected, or no longer answers. An open list, as the one above. */
export const BITBUCKET_PROBLEMS = [
  // the address
  'address_invalid',
  'workspace_unknown',
  'project_unknown',
  'repository_unknown',
  'no_repository',
  // the token
  'token_refused',
  'scope_missing',
  'token_for_repository',
  'credential_expired',
  // the server: it is no Bitbucket Data Center, it is too old, or its list of repositories is too long to read
  'not_bitbucket',
  'version_old',
  'too_large',
  // the network
  'address_blocked',
  'too_many_requests',
  'unreachable',
] as const
export type BitbucketProblem = (typeof BITBUCKET_PROBLEMS)[number]

/** Why a GitLab or another Git server could not be connected. An open list, as the ones above. A refusal of one of several repositories has its address as `url`. */
export const GIT_HOST_PROBLEMS = [
  // the address
  'address_invalid',
  'address_unknown',
  'redirect',
  'not_gitlab',
  // the token
  'token_refused',
  'scope_missing',
  'personal_token',
  'no_project',
  // a new token for a connection of another project or group
  'other_target',
  // the project or group of the token, or a repository, that another connection has
  'already_connected',
  'username_missing',
  // a repository of a server that lists none itself
  'repository_invalid',
  'repository_unknown',
  'not_git',
  // the network
  'address_blocked',
  'too_many_requests',
  'unreachable',
] as const
export type GitHostProblem = (typeof GIT_HOST_PROBLEMS)[number]

/**
 * What an Azure DevOps connection signs in with. A service principal of the customer's Microsoft Entra tenant, by its
 * certificate (which says itself when it ends) or its client secret, or a person's own access token.
 */
export const AzureDevOpsSignIn = z.discriminatedUnion('method', [
  z.strictObject({ method: z.literal('certificate'), tenant: EntraTenant, clientId: EntraClientId, certificate: EntraPem, privateKey: EntraPem }),
  z.strictObject({ method: z.literal('client_secret'), tenant: EntraTenant, clientId: EntraClientId, secret: EntraSecret, expiresAt: Timestamp.nullable().optional() }),
  z.strictObject({ method: z.literal('token'), token: Token, expiresAt: Timestamp.nullable().optional() }),
])
export type AzureDevOpsSignIn = z.infer<typeof AzureDevOpsSignIn>

/** What people call a connection (SEC-013: nothing in it turns text around). */
const ConnectionLabel = z.string().min(1).max(80).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })

const TokenConnectionBody = z.strictObject({
  provider: z.enum(['gitlab', 'generic']),
  /** `https://gitlab.com`, a self-managed GitLab (a sub-path is kept), or the generic server. */
  baseUrl: z.string().min(1).max(2048),
  token: Token,
  /** Generic only (GitLab uses `nexgile`). */
  username: z.string().min(1).max(100).regex(/^[^\s:]+$/, 'no spaces or colons').optional(),
  label: ConnectionLabel,
  /** Generic: the repositories, on the base URL's host. */
  cloneUrls: CloneUrls.optional(),
})
const AzureDevOpsConnectionBody = z.strictObject({
  provider: z.literal('azure_devops'),
  /** The organisation: its address, or its name alone. */
  baseUrl: z.string().min(1).max(2048),
  label: ConnectionLabel,
  signIn: AzureDevOpsSignIn,
})
/** Bitbucket does not say when a token ends, so a person may give the day: `expiresAt`. */
const BitbucketConnectionBody = z.strictObject({
  provider: z.literal('bitbucket'),
  /** The address of the workspace, the project or the repository. */
  baseUrl: z.string().min(1).max(2048),
  label: ConnectionLabel,
  token: Token,
  expiresAt: Timestamp.nullable().optional(),
})
/** RPO-9: a Git server inside a network, which a relay there reaches. The relay has the credential, and says what kind of server it is. */
const RelayedConnection = { connectionId: Id, source: RelaySourceRef }
const RelayConnectionBody = z.strictObject({ provider: z.literal('relay'), ...RelayedConnection, label: ConnectionLabel })
export const CreateConnectionBody = z.discriminatedUnion('provider', [TokenConnectionBody, AzureDevOpsConnectionBody, BitbucketConnectionBody, RelayConnectionBody])
export type CreateConnectionBody = z.infer<typeof CreateConnectionBody>

/**
 * GitLab, generic and Bitbucket: the new `token`, and for Bitbucket the day it ends. Azure DevOps: the new `signIn`, which may be of
 * another method. Behind a relay (RPO-9): the `relay` that reaches the same server from now on.
 */
export const RotateTokenBody = z
  .strictObject({ token: Token.optional(), username: z.string().min(1).max(100).regex(/^[^\s:]+$/, 'no spaces or colons').optional(), expiresAt: Timestamp.nullable().optional(), signIn: AzureDevOpsSignIn.optional(), relay: z.strictObject(RelayedConnection).optional() })
  .refine((b) => [b.token, b.signIn, b.relay].filter((v) => v !== undefined).length === 1, { message: 'either token, signIn or relay', path: ['token'] })
export type RotateTokenBody = z.infer<typeof RotateTokenBody>
export const AddRepositoriesBody = z.strictObject({ cloneUrls: CloneUrls })

export const ConnectionParams = z.strictObject({ orgId: Id, installationId: Id })
export const ConnectionRepositoryParams = z.strictObject({ orgId: Id, installationId: Id, repositoryId: Id })

/**
 * A GitLab webhook (step 9): the signing token GitLab shows (`whsec_` and base64; preferred), or nothing, and
 * Nexgile makes a secret token for GitLab's "Secret token" field, answered once. Calling it again replaces the stored
 * key or secret: the previous one stops working at once.
 *
 * RPO-3.3: the service hooks of an Azure DevOps connection take no signing token. The secret is the password of their Basic
 * authentication. RPO-4: nor do Bitbucket's webhooks, which sign with the secret that is made here.
 */
export const WebhookSetupBody = z.strictObject({
  signingToken: z.string().min(10).max(200).regex(/^whsec_[A-Za-z0-9+/=]+$/, 'whsec_ followed by base64').optional(),
})
export const WebhookSetupAnswer = z.strictObject({
  /** What to paste as the webhook's URL in GitLab, Azure DevOps or Bitbucket. */
  url: z.string().max(2048),
  /** Only when no signing token was given: paste it as the webhook's secret token (GitLab), password (Azure DevOps) or secret (Bitbucket). Never shown again. */
  secretToken: z.string().max(100).optional(),
  /** Azure DevOps only: the user name that goes with the password. */
  username: z.string().max(100).optional(),
})

/** GitLab webhook bodies are at most this many bytes (413 past it, before any of it is stored). */
export const GITLAB_WEBHOOK_MAX_BYTES = 1_048_576
/** The same for Azure DevOps' service hooks, whose body has the whole pull request or the push with its newest commits. */
export const AZURE_DEVOPS_WEBHOOK_MAX_BYTES = 5_242_880
/** And for Bitbucket's, which are read whole before their signature is checked. */
export const BITBUCKET_WEBHOOK_MAX_BYTES = 1_048_576

export const ConnectionAnswer = z.strictObject({
  installation: GitInstallation,
  repositories: z.array(Repository).max(2000),
  warnings: z.array(z.enum(GIT_CONNECTION_WARNINGS)).max(10),
  /** A new token cannot read this many repositories that the old one could: they left the list. */
  repositoriesRemoved: z.number().int().min(1).optional(),
})

/** RPO-9: the relays of the organisation with the Git servers that their files name, for choosing one to connect. */
export const GitRelay = z.strictObject({
  connectionId: Id,
  name: z.string().max(255),
  lastSeenAt: Timestamp.nullable(),
  /** Nothing was heard of it for a while, or it was never paired. */
  isAway: z.boolean(),
  servers: z.array(RelayGitHost.pick({ ref: true, kind: true, name: true, address: true, problem: true }).extend({ /** The connection that goes to it already. */ installationId: Id.nullable() })).max(20),
})
export type GitRelay = z.infer<typeof GitRelay>
export const GitRelaysList = z.strictObject({ items: z.array(GitRelay).max(100) })

export const GIT_CONNECTION_ROUTES = {
  'git.relays.list': defineRoute({
    id: 'git.relays.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/git/relays',
    params: z.strictObject({ orgId: Id }),
    response: GitRelaysList,
    auth: 'session',
    scope: 'org',
  }),
  'git.connections.create': defineRoute({
    id: 'git.connections.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/git/connections',
    params: z.strictObject({ orgId: Id }),
    body: CreateConnectionBody,
    response: ConnectionAnswer,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'git.connections.rotate': defineRoute({
    id: 'git.connections.rotate',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/git/connections/:installationId/token',
    params: ConnectionParams,
    body: RotateTokenBody,
    response: ConnectionAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'git.connections.repositories.add': defineRoute({
    id: 'git.connections.repositories.add',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/git/connections/:installationId/repositories',
    params: ConnectionParams,
    body: AddRepositoriesBody,
    response: ConnectionAnswer,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'git.connections.webhook': defineRoute({
    id: 'git.connections.webhook',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/git/connections/:installationId/webhook',
    params: ConnectionParams,
    body: WebhookSetupBody,
    response: WebhookSetupAnswer,
    idempotency: { refuse: 'the answer holds a secret token, which is never stored to be answered again' },
    auth: 'session',
    scope: 'org',
  }),
  'webhooks.gitlab': defineRoute({
    id: 'webhooks.gitlab',
    method: 'POST',
    path: '/api/v1/webhooks/gitlab/:installationId',
    params: z.strictObject({ installationId: Id }),
    response: z.strictObject({}),
    status: 202,
    // GitLab sends Idempotency-Key with every delivery: the handler deduplicates by webhook-id (or that key)
    idempotency: { byHandler: 'deduplicated by webhook-id (or Idempotency-Key) in webhook_deliveries' },
    maxBodyBytes: GITLAB_WEBHOOK_MAX_BYTES,
    rawBody: { contentTypes: ['application/json'], timeoutSeconds: 30 },
    auth: 'webhook',
    scope: 'none',
  }),
  'webhooks.azure_devops': defineRoute({
    id: 'webhooks.azure_devops',
    method: 'POST',
    path: '/api/v1/webhooks/azure-devops/:installationId',
    params: z.strictObject({ installationId: Id }),
    response: z.strictObject({}),
    status: 202,
    idempotency: { byHandler: "deduplicated by the event's id in webhook_deliveries" },
    maxBodyBytes: AZURE_DEVOPS_WEBHOOK_MAX_BYTES,
    rawBody: { contentTypes: ['application/json'], timeoutSeconds: 30 },
    auth: 'webhook',
    scope: 'none',
  }),
  'webhooks.bitbucket': defineRoute({
    id: 'webhooks.bitbucket',
    method: 'POST',
    path: '/api/v1/webhooks/bitbucket/:installationId',
    params: z.strictObject({ installationId: Id }),
    response: z.strictObject({}),
    status: 202,
    idempotency: { byHandler: 'deduplicated by X-Request-UUID in webhook_deliveries' },
    maxBodyBytes: BITBUCKET_WEBHOOK_MAX_BYTES,
    rawBody: { contentTypes: ['application/json'], timeoutSeconds: 30 },
    auth: 'webhook',
    scope: 'none',
  }),
  'git.connections.repositories.remove': defineRoute({
    id: 'git.connections.repositories.remove',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/git/connections/:installationId/repositories/:repositoryId',
    params: ConnectionRepositoryParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
} as const

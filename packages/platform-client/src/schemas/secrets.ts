/**
 * Secrets of an organisation and of a workspace (PLT-09 step 4). Values are write-only: every answer carries metadata
 * and a `valueHint` (the last 4 characters of a value of at least 16) at most, never the value.
 *
 * GET    /api/v1/orgs/:orgId/secrets                                    secrets.org.list         secret.org.read; the last signs of a value only with secret.org.manage
 * PUT    /api/v1/orgs/:orgId/secrets/:name                              secrets.org.put          secret.org.manage
 * DELETE /api/v1/orgs/:orgId/secrets/:name                              secrets.org.delete       secret.org.manage
 * GET    /api/v1/orgs/:orgId/workspaces/:workspaceId/secrets            secrets.workspace.list   workspace.secret.manage
 * PUT    /api/v1/orgs/:orgId/workspaces/:workspaceId/secrets/:name      secrets.workspace.put    workspace.secret.manage
 * DELETE /api/v1/orgs/:orgId/workspaces/:workspaceId/secrets/:name      secrets.workspace.delete workspace.secret.manage
 *
 * `PUT` creates (201) or replaces (200). With `If-None-Match: *` (the client's `ifNoneMatch: '*'`) it only creates and
 * answers 412 `precondition_failed` when the name exists. A replace keeps `shareWithWorkspaces` and `expiresAt` when
 * they are left out; `expiresAt: null` removes the expiry. `forBuilds` is kept too, unless the secret is no `env` secret any more.
 *
 * Name rules (also checked by the server, `secretNameProblem`): `env` secrets are environment variable names
 * (`^[A-Z_][A-Z0-9_]{0,127}$`), other kinds `^[a-z0-9][a-z0-9._-]{0,127}$`; names the platform sets for runners are
 * refused in any case (`NEXGILE_*`, `GH_*`, `GITHUB_*`, `GIT_*`, `BUN_*`, `LD_*`, `PATH`, `HOME`, `NODE_OPTIONS`).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

export const SECRET_KINDS = ['env', 'git_token', 'provider_key', 'mcp_secret', 'webhook_secret'] as const
export type SecretKind = (typeof SECRET_KINDS)[number]
export const SecretKindSchema = z.enum(SECRET_KINDS)

/** Largest value, in UTF-8 bytes (64 KiB). */
export const SECRET_VALUE_MAX_BYTES = 65_536
/** A value at least this long (in characters) shows its last 4 characters as `valueHint`. */
export const SECRET_HINT_MIN_LENGTH = 16
/** Secrets one workspace may hold, and secrets of an organisation's own scope. */
export const SECRETS_PER_WORKSPACE = 200
export const SECRETS_PER_ORG = 500

/** `env` secrets: environment variable names. */
export const ENV_SECRET_NAME = /^[A-Z_][A-Z0-9_]{0,127}$/
/** Every other kind. */
export const OTHER_SECRET_NAME = /^[a-z0-9][a-z0-9._-]{0,127}$/
/** What a `:name` path segment may hold before the kind is known (the union of both rules). */
export const SECRET_NAME_PATH = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/

/** Name prefixes and names the platform sets in runners; refused (compared without case). */
export const RESERVED_SECRET_NAME_PREFIXES = ['NEXGILE_', 'GH_', 'GITHUB_', 'GIT_', 'BUN_', 'LD_'] as const
export const RESERVED_SECRET_NAMES = ['PATH', 'HOME', 'NODE_OPTIONS'] as const

/** Why `name` cannot be a secret of `kind`, or null when it can. */
export function secretNameProblem(name: string, kind: SecretKind): string | null {
  if (kind === 'env') {
    if (!ENV_SECRET_NAME.test(name)) return 'must be an environment variable name: capital letters, digits and _, not starting with a digit, at most 128 characters'
  } else if (!OTHER_SECRET_NAME.test(name)) {
    return 'must be lower-case letters, digits, ., _ or -, starting with a letter or digit, at most 128 characters'
  }
  const upper = name.toUpperCase()
  if ((RESERVED_SECRET_NAMES as readonly string[]).includes(upper)) return `is reserved for the platform (${upper})`
  const prefix = RESERVED_SECRET_NAME_PREFIXES.find((p) => upper.startsWith(p))
  if (prefix) return `is reserved for the platform (names starting with ${prefix})`
  return null
}

/** Size of a string in UTF-8 bytes. */
export function utf8Length(value: string): number {
  return new TextEncoder().encode(value).length
}

export const SecretMeta = z.strictObject({
  id: Id,
  name: z.string().max(128),
  kind: SecretKindSchema,
  shareWithWorkspaces: z.boolean(),
  /**
   * MCH-3: the machines that build environments get it too (`env` secrets of an organisation only). A platform of before does not say it, and while a
   * release is rolled out a new page may be answered by one: then it is not for builds, which is what it is there.
   */
  forBuilds: z.boolean().default(false),
  /** The last 4 characters of a value of at least 16 characters; null otherwise. */
  valueHint: z.string().max(16).nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  lastUsedAt: Timestamp.nullable(),
  /** In the past for an expired secret, which runners no longer receive. */
  expiresAt: Timestamp.nullable(),
})

export const SecretsList = z.strictObject({ items: z.array(SecretMeta).max(SECRETS_PER_ORG) })

export const PutSecretBody = z.strictObject({
  value: z
    .string()
    .min(1)
    // An environment variable cannot hold one: with such a value no command of the workspace would start
    .refine((v) => !v.includes('\0'), { message: 'must not contain a NUL character' })
    .refine((v) => utf8Length(v) <= SECRET_VALUE_MAX_BYTES, { message: `must be at most ${SECRET_VALUE_MAX_BYTES} bytes (64 KiB) in UTF-8` }),
  kind: SecretKindSchema,
  /** Organisation secrets only: give it to every workspace's runner too. */
  shareWithWorkspaces: z.boolean().optional(),
  /**
   * `env` secrets of an organisation only (MCH-3): give it to the machines that build environments too. A build gets no other secret, uses it for
   * its steps, and fails when it stands on the disk at the end.
   */
  forBuilds: z.boolean().optional(),
  /** When runners stop receiving it; must be in the future. Null removes the expiry. */
  expiresAt: z.iso.datetime({ offset: true }).nullable().optional(),
})

export const PutSecretAnswer = z.strictObject({ secret: SecretMeta })

const SecretName = z.string().regex(SECRET_NAME_PATH, 'is not a secret name')

export const OrgSecretParams = z.strictObject({ orgId: Id, name: SecretName })
export const WorkspaceSecretsParams = z.strictObject({ orgId: Id, workspaceId: Id })
export const WorkspaceSecretParams = z.strictObject({ orgId: Id, workspaceId: Id, name: SecretName })

export type SecretMeta = z.infer<typeof SecretMeta>
export type PutSecretBody = z.input<typeof PutSecretBody>

/** Request bodies of `PUT` secrets carry up to 64 KiB of value, escaped as JSON. */
const PUT_BODY_LIMIT = 512 * 1024

export const SECRET_ROUTES = {
  'secrets.org.list': defineRoute({
    id: 'secrets.org.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/secrets',
    params: z.strictObject({ orgId: Id }),
    response: SecretsList,
    auth: 'session',
    scope: 'org',
  }),
  'secrets.org.put': defineRoute({
    id: 'secrets.org.put',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/secrets/:name',
    params: OrgSecretParams,
    body: PutSecretBody,
    response: PutSecretAnswer,
    maxBodyBytes: PUT_BODY_LIMIT,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'secrets.org.delete': defineRoute({
    id: 'secrets.org.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/secrets/:name',
    params: OrgSecretParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'secrets.workspace.list': defineRoute({
    id: 'secrets.workspace.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/secrets',
    params: WorkspaceSecretsParams,
    response: SecretsList,
    auth: 'session',
    scope: 'org',
  }),
  'secrets.workspace.put': defineRoute({
    id: 'secrets.workspace.put',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/secrets/:name',
    params: WorkspaceSecretParams,
    body: PutSecretBody,
    response: PutSecretAnswer,
    maxBodyBytes: PUT_BODY_LIMIT,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'secrets.workspace.delete': defineRoute({
    id: 'secrets.workspace.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/secrets/:name',
    params: WorkspaceSecretParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
} as const

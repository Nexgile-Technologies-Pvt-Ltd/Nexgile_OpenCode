/**
 * CTL-8 (#2388): secrets of one person in a workspace that several people share (docs/cloud/personal-secrets.md). The person's own chats, threads and
 * terminal get them as environment variables, and nobody else's do.
 *
 * GET    /api/v1/orgs/:orgId/me/secrets               me.secrets.list          the person themselves (org.read)
 * PUT    /api/v1/orgs/:orgId/me/secrets/:name         me.secrets.put           the person themselves, who may work in workspaces
 * DELETE /api/v1/orgs/:orgId/me/secrets/:name         me.secrets.delete        the person themselves (org.read)
 * GET    /api/v1/orgs/:orgId/personal-secrets         personalSecrets.list     secret.org.read
 * DELETE /api/v1/orgs/:orgId/personal-secrets/:id     personalSecrets.end      secret.org.manage
 * GET    /api/v1/orgs/:orgId/personal-secret-rules    personalSecrets.rules    secret.org.read
 * PUT    /api/v1/orgs/:orgId/personal-secret-rules    personalSecrets.setRules secret.org.manage
 *
 * No answer has a value, or a part of one. A person's own routes and those that name other people take a browser session only, no API token.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, NAME_CURSOR_CHARS, Timestamp } from './common.ts'
import { ENV_SECRET_NAME, SECRET_VALUE_MAX_BYTES, secretNameProblem, utf8Length } from './secrets.ts'

export const PERSONAL_SECRETS_FLAG = 'cloud.personal_secrets' as const

export const PERSONAL_SECRET_LIMITS = {
  /** Secrets of one person in one organisation. */
  perPerson: 100,
  /** All their values together: Linux gives a command about 2 MiB for its environment, and the organisation's secrets need room too. */
  bytesPerPerson: 512 * 1024,
  /** Workspaces and repositories that one secret is for. */
  places: 50,
  /** Patterns for names that an organisation allows. */
  patterns: 50,
  patternChars: 128,
  searchChars: 200,
} as const
const L = PERSONAL_SECRET_LIMITS

/**
 * What an own secret cannot be called besides `secretNameProblem`: names that change how a shell starts, or by which way a command leaves the workspace. (Those of the AI connection are no danger here: an
 * own secret reaches the commands that an agent starts, never the agent's own program.)
 */
export const SHELL_NAMES = ['ALL_PROXY', 'BASHOPTS', 'BASH_ENV', 'BASH_XTRACEFD', 'CDPATH', 'ENV', 'EUID', 'FTP_PROXY', 'GLOBIGNORE', 'HTTP_PROXY', 'HTTPS_PROXY', 'IFS', 'NO_PROXY', 'POSIXLY_CORRECT', 'PPID', 'PROMPT_COMMAND', 'PS4', 'PWD', 'OLDPWD', 'SHELL', 'SHELLOPTS', 'SHLVL', 'TMPDIR', 'UID', 'USER', 'ZDOTDIR', '_'] as const

/** Why an own secret cannot be called so, or null when it can. */
export function personalSecretNameProblem(name: string): string | null {
  const problem = secretNameProblem(name, 'env')
  if (problem) return problem
  return (SHELL_NAMES as readonly string[]).includes(name) || name.startsWith('BASH_FUNC_') ? `is reserved for the shell (${name})` : null
}

/** A name, or a pattern for names: `*` stands for any signs, `?` for one. */
export const PersonalSecretPattern = z.string().min(1).max(L.patternChars).regex(/^[A-Z0-9_*?]+$/, 'capital letters, digits, _, * and ? only')

/** Whose value a command gets when the person and the organisation have the same name. */
export const PERSONAL_SECRET_WINNERS = ['person', 'organization'] as const
export type PersonalSecretWinner = (typeof PERSONAL_SECRET_WINNERS)[number]

const Rules = {
  /** False: nobody's own secrets reach a command. They stay, and their people can delete them. */
  allowed: z.boolean(),
  /** Only names that one of these matches; empty: every name. */
  names: z.array(PersonalSecretPattern).max(L.patterns),
  wins: z.enum(PERSONAL_SECRET_WINNERS),
}
export const PersonalSecretRules = z.strictObject({
  ...Rules,
  /** Goes up with each change; 0: nobody chose anything yet. */
  version: z.number().int().min(0),
  updatedAt: Timestamp.nullable(),
  updatedBy: z.strictObject({ id: Id, name: z.string().max(200) }).nullable(),
})
export type PersonalSecretRules = z.infer<typeof PersonalSecretRules>
export const DEFAULT_PERSONAL_SECRET_RULES: PersonalSecretRules = { allowed: true, names: [], wins: 'person', version: 0, updatedAt: null, updatedBy: null }

export const SetPersonalSecretRulesBody = z.strictObject({
  ...Rules,
  /** The `version` that the person looked at; another one by now: 409 `conflict`. */
  expectedVersion: z.number().int().min(0),
})
export type SetPersonalSecretRulesBody = z.infer<typeof SetPersonalSecretRulesBody>

/**
 * Whether commands get it. `ended`: its last day is over. `nowhere`: every workspace and repository that it was for is gone. `name_not_allowed`: the
 * organisation allows other names only. `organization_wins`: the organisation has the name too, and its value counts.
 */
export const PERSONAL_SECRET_STATES = ['counts', 'ended', 'nowhere', 'name_not_allowed', 'organization_wins'] as const
export type PersonalSecretState = (typeof PERSONAL_SECRET_STATES)[number]

const SecretPlace = z.strictObject({ id: Id, name: z.string().max(600) })

export const PersonalSecret = z.strictObject({
  id: Id,
  name: z.string().regex(ENV_SECRET_NAME),
  /** For every workspace that the person works in; else for the ones below, and those with one of the repositories. */
  everywhere: z.boolean(),
  workspaces: z.array(SecretPlace).max(L.places),
  repositories: z.array(SecretPlace).max(L.places),
  /** From then on no command gets it. */
  endsAt: Timestamp.nullable(),
  state: z.enum(PERSONAL_SECRET_STATES),
  /** The organisation gives a secret of this name to its workspaces too. */
  alsoOfOrganization: z.boolean(),
  version: z.number().int().min(1),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  lastUsedAt: Timestamp.nullable(),
})
export type PersonalSecret = z.infer<typeof PersonalSecret>

export const MyPersonalSecrets = z.strictObject({
  items: z.array(PersonalSecret).max(L.perPerson),
  rules: z.strictObject(Rules),
  /** False: the person works in no workspace of the organisation, so they can only delete. */
  mayAdd: z.boolean(),
  limit: z.number().int(),
})
export type MyPersonalSecrets = z.infer<typeof MyPersonalSecrets>

const Value = z
  .string()
  .min(1)
  .refine((v) => !v.includes('\0'), { message: 'must not contain a NUL character' })
  .refine((v) => utf8Length(v) <= SECRET_VALUE_MAX_BYTES, { message: `must be at most ${SECRET_VALUE_MAX_BYTES} bytes (64 KiB) in UTF-8` })

export const PutPersonalSecretBody = z
  .strictObject({
    /** Left out: the value that is there stays. */
    value: Value.optional(),
    everywhere: z.boolean(),
    workspaceIds: z.array(Id).max(L.places).default([]),
    repositoryIds: z.array(Id).max(L.places).default([]),
    endsAt: z.iso.datetime({ offset: true }).nullable(),
    /** The `version` that the person looked at, null for a new one; another one by now: 409 `conflict`. */
    expectedVersion: z.number().int().min(1).nullable(),
  })
  .refine((b) => b.expectedVersion !== null || b.value !== undefined, { path: ['value'], message: 'is needed for a new secret' })
  .refine((b) => !b.everywhere || b.workspaceIds.length + b.repositoryIds.length === 0, { path: ['everywhere'], message: 'names no workspace and no repository' })
  .refine((b) => b.everywhere || b.workspaceIds.length + b.repositoryIds.length > 0, { path: ['workspaceIds'], message: 'at least one workspace or repository' })
export type PutPersonalSecretBody = z.input<typeof PutPersonalSecretBody>

/** One in the list of the administrators. */
export const PersonalSecretOfPerson = z.strictObject({
  id: Id,
  name: z.string().regex(ENV_SECRET_NAME),
  person: z.strictObject({ id: Id, name: z.string().max(200), email: z.string().max(320) }),
  everywhere: z.boolean(),
  /** For how many. */
  workspaces: z.number().int().min(0),
  repositories: z.number().int().min(0),
  endsAt: Timestamp.nullable(),
  state: z.enum(PERSONAL_SECRET_STATES),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  lastUsedAt: Timestamp.nullable(),
})
export type PersonalSecretOfPerson = z.infer<typeof PersonalSecretOfPerson>

export const PersonalSecretList = z.strictObject({
  items: z.array(PersonalSecretOfPerson).max(100),
  nextCursor: z.string().max(NAME_CURSOR_CHARS).nullable(),
  /** How many match in all. */
  total: z.number().int().min(0),
})
export type PersonalSecretList = z.infer<typeof PersonalSecretList>

const Org = z.strictObject({ orgId: Id })
const Mine = Org.extend({ name: z.string().regex(ENV_SECRET_NAME, 'is not the name of an environment variable') })
const person = { auth: 'session', scope: 'org' } as const
/** 64 KiB of value, escaped as JSON. */
const PUT_BODY = 512 * 1024

export const PERSONAL_SECRET_ROUTES = {
  'me.secrets.list': defineRoute({ id: 'me.secrets.list', method: 'GET', path: '/api/v1/orgs/:orgId/me/secrets', params: Org, response: MyPersonalSecrets, ...person }),
  'me.secrets.put': defineRoute({
    id: 'me.secrets.put', method: 'PUT', path: '/api/v1/orgs/:orgId/me/secrets/:name', params: Mine, body: PutPersonalSecretBody, response: z.strictObject({ secret: PersonalSecret }), maxBodyBytes: PUT_BODY, ...person,
    idempotency: 'supported',
  }),
  'me.secrets.delete': defineRoute({ id: 'me.secrets.delete', method: 'DELETE', path: '/api/v1/orgs/:orgId/me/secrets/:name', params: Mine, response: z.undefined(), status: 204, ...person }),
  'personalSecrets.list': defineRoute({
    id: 'personalSecrets.list', method: 'GET', path: '/api/v1/orgs/:orgId/personal-secrets', params: Org,
    /** `q`: a part of a name, or of the name or address of a person. */
    query: z.strictObject({ q: z.string().trim().max(L.searchChars).optional(), limit: z.coerce.number().int().min(1).max(100).default(50), cursor: z.string().min(1).max(NAME_CURSOR_CHARS).optional() }),
    response: PersonalSecretList, ...person,
  }),
  'personalSecrets.end': defineRoute({ id: 'personalSecrets.end', method: 'DELETE', path: '/api/v1/orgs/:orgId/personal-secrets/:secretId', params: Org.extend({ secretId: Id }), response: z.undefined(), status: 204, ...person }),
  'personalSecrets.rules': defineRoute({ id: 'personalSecrets.rules', method: 'GET', path: '/api/v1/orgs/:orgId/personal-secret-rules', params: Org, response: PersonalSecretRules, ...person }),
  'personalSecrets.setRules': defineRoute({ id: 'personalSecrets.setRules', method: 'PUT', path: '/api/v1/orgs/:orgId/personal-secret-rules', params: Org, body: SetPersonalSecretRulesBody, response: PersonalSecretRules, ...person, idempotency: 'supported' }),
} as const

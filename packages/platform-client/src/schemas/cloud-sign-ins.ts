/**
 * MCH-13 (#2338): commands in a workspace sign in to the organisation's own cloud account with a token that lasts minutes, so that no key has to be saved
 * (docs/cloud/cloud-sign-in.md). The cloud checks the token with the public keys at the platform's address:
 *
 * GET /.well-known/openid-configuration   identity.configuration   where the keys are (OpenID Connect Discovery 1.0)
 * GET /.well-known/jwks.json              identity.keys            the public keys
 *
 * A **sign-in** is what an administrator allows: tokens for one audience, for the work of these repositories or under these sets of rules. `settings` are the
 * names that the cloud gave (a role, a pool, an application), none of them is a secret.
 *
 * What a token says of a piece of work, and above all its subject, is a promise: a policy that a customer wrote stays right. The format is `identitySubject`,
 * docs/adr says why it is so, and `test/cloud-sign-ins.test.ts` holds examples that may never change.
 *
 * Browser-safe: zod and Web Crypto only.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, isOneLine, noBidiControls, ONE_LINE_MESSAGE, Timestamp } from './common.ts'

export const CLOUDS = ['aws', 'google', 'azure', 'vault', 'other'] as const
export type Cloud = (typeof CLOUDS)[number]

export const CLOUD_SIGN_IN_LIMITS = {
  /** Of an organisation. */
  signIns: 1_000,
  name: 60,
  /** Repositories and sets of rules of one sign-in, each. */
  places: 200,
  /** Microsoft takes no longer one: https://learn.microsoft.com/en-us/entra/workload-id/workload-identity-federation-considerations */
  audience: 600,
  minutes: { least: 5, usual: 15, most: 60 },
  /** Google takes at most 127 bytes as the subject. */
  subject: 127,
  /** So many tokens one piece of work has at once, by the names of the sign-ins. */
  atOnce: 50,
  /** After so many days without a token, a sign-in says that it is not used. */
  usedDays: 30,
} as const

// ─── The subject ─────────────────────────────────────────────────────────────

/** In front of the subject of work that something outside started, so that a policy for `org:…` never lets it in. */
export const OUTSIDE_PREFIX = 'outside:'
/** `outside:` always fits in front, and is then the only difference. */
const CORE = CLOUD_SIGN_IN_LIMITS.subject - OUTSIDE_PREFIX.length
/** A part that is cut has a `~` and so many characters of the SHA-256 of the whole part at its end. */
const CUT_HASH = 20
/** The branch is cut first, but not to less than this. */
const BRANCH_LEAST = 30

/** What clouds take as it is. Everything else is written as `%` and its bytes in UTF-8, as in an address: `*`, `?` and `$` have a meaning in policies. */
const PLAIN = /[A-Za-z0-9._/@-]/
export const subjectPart = (text: string): string =>
  [...text.normalize('NFC')].map((c) => (PLAIN.test(c) ? c : [...new TextEncoder().encode(c)].map((b) => `%${b.toString(16).toUpperCase().padStart(2, '0')}`).join(''))).join('')

async function cut(part: string, most: number): Promise<string> {
  if (part.length <= most) return part
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(part)))
  return `${part.slice(0, most - CUT_HASH - 1)}~${[...hash].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, CUT_HASH)}`
}

export interface SubjectOf {
  /** The organisation's fixed name (`IdentityName.name`). */
  organization: string
  /** Null: the work belongs to no repository. */
  repository: { name: string; branch: string } | null
  /** The workspace's id, for work without a repository. */
  workspaceId: string | null
  isOutside: boolean
}

/**
 * `org:<name>:repo:<repository>:branch:<branch>`, for work without a repository `org:<name>:workspace:<id>`, and with `outside:` in front for what something
 * outside started. At most 127 characters: a name that is too long is cut, always in the same way.
 */
export async function identitySubject({ organization, repository, workspaceId, isOutside }: SubjectOf): Promise<string> {
  const org = `org:${subjectPart(organization)}`
  const before = isOutside ? OUTSIDE_PREFIX : ''
  if (!repository) return `${before}${org}:workspace:${workspaceId ?? 'none'}`
  const room = CORE - org.length - ':repo:'.length - ':branch:'.length
  let repo = subjectPart(repository.name)
  let branch = subjectPart(repository.branch)
  if (repo.length + branch.length > room) {
    branch = await cut(branch, Math.max(BRANCH_LEAST, room - repo.length))
    repo = await cut(repo, room - branch.length)
  }
  return `${before}${org}:repo:${repo}:branch:${branch}`
}

// ─── What a token says ───────────────────────────────────────────────────────

/** In capitals, as https://www.rfc-editor.org/rfc/rfc7519#section-5.1 asks. */
export const IDENTITY_TOKEN_TYPE = 'JWT'
export const STARTED_BY = ['person', 'schedule', 'automation', 'outside'] as const
export type StartedBy = (typeof STARTED_BY)[number]

/**
 * Names that anybody can choose for themselves (a person's, a workspace's, a thread's title) are not in it: whoever wrote a rule for one of them would let in
 * whoever takes that name next.
 */
export const IdentityClaims = z.strictObject({
  iss: z.string().max(2048),
  sub: z.string().min(1).max(CLOUD_SIGN_IN_LIMITS.subject),
  aud: z.string().min(1).max(CLOUD_SIGN_IN_LIMITS.audience),
  iat: z.number().int(),
  nbf: z.number().int(),
  exp: z.number().int(),
  jti: Id,
  organization: z.string().max(40),
  organization_id: Id,
  workspace_id: Id.optional(),
  /** The chat or thread, as the workspace names it. Left out: a command of none. */
  thread_id: z.string().max(200).optional(),
  repository: z.string().max(600).optional(),
  repository_id: Id.optional(),
  /** The branch from which the work began. */
  branch: z.string().max(255).optional(),
  started_by: z.enum(STARTED_BY),
  /** Whoever asked for the work, by their ids. */
  people: z.array(Id).max(200).optional(),
  automation_id: Id.optional(),
  /** The scheduled task, by its id in the workspace. */
  task_id: z.string().max(200).optional(),
  /** What something outside came through, such as `slack` or `api`. */
  door: z.string().max(40).optional(),
  /** The sets of rules that hold for the work. */
  rule_sets: z.array(z.string().max(200)).max(200).optional(),
  /** Made by **Check** on the page, for no work at all. */
  check: z.literal(true).optional(),
})
export type IdentityClaims = z.infer<typeof IdentityClaims>

// ─── The two public documents ────────────────────────────────────────────────

/** https://openid.net/specs/openid-connect-discovery-1_0.html#ProviderMetadata. Nobody signs in with a browser here, so there is no page for it. */
export const IdentityConfiguration = z.strictObject({
  issuer: z.string().max(2048),
  jwks_uri: z.string().max(2048),
  response_types_supported: z.array(z.literal('id_token')),
  subject_types_supported: z.array(z.literal('public')),
  id_token_signing_alg_values_supported: z.array(z.literal('RS256')),
  claims_supported: z.array(z.string()),
  scopes_supported: z.array(z.literal('openid')),
})
export type IdentityConfiguration = z.infer<typeof IdentityConfiguration>

const Base64Url = z.string().regex(/^[A-Za-z0-9_-]+$/)
export const IdentityKey = z.strictObject({ kty: z.literal('RSA'), use: z.literal('sig'), alg: z.literal('RS256'), kid: Base64Url.min(16).max(64), n: Base64Url.max(1_400), e: Base64Url.max(16) })
export type IdentityKey = z.infer<typeof IdentityKey>
export const IdentityKeys = z.strictObject({ keys: z.array(IdentityKey) })
export type IdentityKeys = z.infer<typeof IdentityKeys>

// ─── Sign-ins ────────────────────────────────────────────────────────────────

const Line = (most: number) => z.string().trim().max(most).refine(isOneLine, { message: ONE_LINE_MESSAGE }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
/** Small letters, digits and hyphens: it is typed in commands and names the file. */
export const CloudSignInName = z
  .string()
  .min(1)
  .max(CLOUD_SIGN_IN_LIMITS.name)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, { message: 'must be small letters, digits and single hyphens' })

const fill = <T extends z.ZodType<string>>(schema: T) => z.union([z.literal(''), schema]).default('')
/** What the cloud gave. A field that is not filled in yet is empty. */
export const CloudSettings = z.discriminatedUnion('cloud', [
  z.strictObject({
    cloud: z.literal('aws'),
    role: fill(z.string().max(2048).regex(/^arn:aws[a-z-]*:iam::\d{12}:role\/[\w+=,.@/-]{1,576}$/, { message: 'must be the ARN of a role, such as arn:aws:iam::123456789012:role/nexgile-readonly' })),
    region: fill(z.string().max(40).regex(/^[a-z]{2}(?:-[a-z]+)+-\d$/, { message: 'must be a region, such as eu-central-1' })),
  }),
  z.strictObject({
    cloud: z.literal('google'),
    provider: fill(
      z
        .string()
        .max(300)
        .regex(/^projects\/\d{1,20}\/locations\/global\/workloadIdentityPools\/[a-z0-9-]{4,32}\/providers\/[a-z0-9-]{4,32}$/, {
          message: 'must be the full name of a provider, such as projects/123456789012/locations/global/workloadIdentityPools/nexgile/providers/nexgile',
        }),
    ),
    /** Left empty: the subject itself has the rights. */
    account: fill(z.string().max(254).regex(/^[a-z0-9-]+@[a-z0-9.-]+\.iam\.gserviceaccount\.com$/, { message: 'must be the address of a service account' })),
    project: fill(z.string().max(100).regex(/^[a-z0-9][a-z0-9.:-]*$/, { message: 'must be the id of a project' })),
  }),
  z.strictObject({
    cloud: z.literal('azure'),
    tenant: fill(z.string().max(200).regex(/^(?:[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}|[a-z0-9-]+(?:\.[a-z0-9-]+)+)$/, { message: 'must be the id of a tenant or its domain' })),
    client: fill(z.string().regex(/^[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$/, { message: 'must be the client id of an application or a managed identity' })),
    subscription: fill(z.string().regex(/^[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$/, { message: 'must be the id of a subscription' })),
  }),
  z.strictObject({
    cloud: z.literal('vault'),
    address: fill(z.string().max(500).regex(/^https?:\/\/[^\s/?#@]+(?:\/[^\s?#]*)?$/, { message: 'must be the address of Vault, such as https://vault.example.com:8200' })),
    role: fill(z.string().max(200).regex(/^[\w.-]+$/, { message: 'must be the name of a role' })),
    mount: z.string().max(200).regex(/^[\w-]+(?:\/[\w-]+)*$/, { message: 'must be the path of the sign-in method' }).default('jwt'),
    namespace: fill(z.string().max(200).regex(/^[\w-]+(?:\/[\w-]+)*\/?$/, { message: 'must be a namespace' })),
  }),
  z.strictObject({ cloud: z.literal('other') }),
])
export type CloudSettings = z.infer<typeof CloudSettings>
export type SettingsOf<C extends Cloud> = Extract<CloudSettings, { cloud: C }>

const AUDIENCES = { aws: 'sts.amazonaws.com', azure: 'api://AzureADTokenExchange' } as const
/** What the cloud wants to read as the audience, or null while a name that belongs to it is missing. */
export function usualAudience(settings: CloudSettings): string | null {
  switch (settings.cloud) {
    case 'aws':
    case 'azure':
      return AUDIENCES[settings.cloud]
    case 'google':
      return settings.provider ? `https://iam.googleapis.com/${settings.provider}` : null
    case 'vault':
      return settings.address ? settings.address.replace(/\/+$/, '') : null
    case 'other':
      return null
  }
}

/** The audience of a sign-in, or null while there is none, and so no token. */
export const audienceOf = (signIn: { audience: string; settings: CloudSettings }): string | null => signIn.audience || usualAudience(signIn.settings)

/** Every name that the tools of the cloud need is there. */
export function isFilledIn(settings: CloudSettings): boolean {
  switch (settings.cloud) {
    case 'aws':
      return settings.role !== ''
    case 'google':
      return settings.provider !== ''
    case 'azure':
      return settings.tenant !== '' && settings.client !== ''
    case 'vault':
      return settings.address !== '' && settings.role !== ''
    case 'other':
      return false
  }
}

const Audience = Line(CLOUD_SIGN_IN_LIMITS.audience).refine((v) => !/\s/.test(v), { message: 'must not contain spaces' })
const Minutes = z.number().int().min(CLOUD_SIGN_IN_LIMITS.minutes.least).max(CLOUD_SIGN_IN_LIMITS.minutes.most)
const Places = z.array(Id).max(CLOUD_SIGN_IN_LIMITS.places)
const PersonName = z.strictObject({ id: Id, name: z.string().max(200) })
const Version = z.number().int().min(1).max(2_147_483_647)

export const CloudSignIn = z.strictObject({
  id: Id,
  name: CloudSignInName,
  settings: CloudSettings,
  /** Empty: what the cloud usually wants (`usualAudience`). */
  audience: z.string().max(CLOUD_SIGN_IN_LIMITS.audience),
  /** So long a token is good. */
  minutes: Minutes,
  /** Also for work that something outside started. */
  outside: z.boolean(),
  repositories: z.array(z.strictObject({ id: Id, name: z.string().max(600), branch: z.string().max(255) })).max(CLOUD_SIGN_IN_LIMITS.places),
  ruleSets: z.array(z.strictObject({ id: Id, name: z.string().max(200) })).max(CLOUD_SIGN_IN_LIMITS.places),
  version: Version,
  updatedAt: Timestamp,
  updatedBy: PersonName.nullable(),
  /** The last token, and for how many chats and threads there was one in the last 30 days. Null: none in this time. */
  lastUsedAt: Timestamp.nullable(),
  threads: z.number().int().min(0),
})
export type CloudSignIn = z.infer<typeof CloudSignIn>

export const CloudSignInList = z.strictObject({
  /** The address that a cloud has to trust. */
  issuer: z.string().max(2048),
  /** Whether a cloud can read it: not from a machine of a developer, for example. */
  isPublic: z.boolean(),
  /** How tokens name the organisation. Before the first sign-in it can still change; from then on it stays, whatever the organisation is called. */
  organization: z.strictObject({ name: z.string().max(40), isFixed: z.boolean() }),
  items: z.array(CloudSignIn).max(CLOUD_SIGN_IN_LIMITS.signIns),
  limit: z.number().int().min(1),
})
export type CloudSignInList = z.infer<typeof CloudSignInList>

/** `audience` left out or empty: what the cloud usually wants. At least one repository or set of rules: a sign-in is never for everything. */
const Change = {
  name: CloudSignInName,
  settings: CloudSettings,
  audience: Audience.default(''),
  minutes: Minutes.default(CLOUD_SIGN_IN_LIMITS.minutes.usual),
  outside: z.boolean().default(false),
  repositoryIds: Places.default([]),
  ruleSetIds: Places.default([]),
}
/**
 * Which sets of rules hold stands in a token, and not in its subject. Google and Vault can look at it. Amazon cannot: there the audience has to say it, so it is
 * the sign-in's own. Azure takes one exact subject at a time, and no other word of the token.
 */
const fits = (body: { settings: CloudSettings; audience: string; repositoryIds: readonly string[]; ruleSetIds: readonly string[] }, ctx: z.core.$RefinementCtx): void => {
  const no = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message })
  if (body.repositoryIds.length + body.ruleSetIds.length === 0) no('repositoryIds', 'must name at least one repository or set of rules')
  if (body.ruleSetIds.length === 0) return
  if (body.settings.cloud === 'azure') no('ruleSetIds', 'must be empty for Azure, which takes one exact subject at a time: name the repositories')
  if (body.settings.cloud === 'aws' && (body.audience === '' || body.audience === AUDIENCES.aws)) no('audience', 'must be one of its own when sets of rules are named, such as nexgile-payments: Amazon cannot look at the rules')
}
export const CreateCloudSignInBody = z.strictObject(Change).superRefine(fits)
export type CreateCloudSignInBody = z.input<typeof CreateCloudSignInBody>
export const UpdateCloudSignInBody = z.strictObject({ expectedVersion: Version, ...Change }).superRefine(fits)
export type UpdateCloudSignInBody = z.input<typeof UpdateCloudSignInBody>
export const DeleteCloudSignInQuery = z.strictObject({ expectedVersion: z.coerce.number().int().min(1).max(2_147_483_647) })

export const CheckCloudSignInBody = z.strictObject({ repositoryId: Id.nullable().default(null) })
/**
 * `works`: the cloud took the token. `made`: there is a token and it proves itself, and nobody asked the cloud (`why`). `refused`: the cloud did not take it,
 * with its own words. `away`: the cloud did not answer.
 */
export const CLOUD_CHECKS = ['works', 'made', 'refused', 'away'] as const
export const NOT_ASKED = ['not_filled_in', 'not_public', 'private_address', 'other_cloud'] as const
export const CloudSignInCheck = z.strictObject({
  result: z.enum(CLOUD_CHECKS),
  why: z.enum(NOT_ASKED).nullable(),
  /** What the cloud said, or as whom it knows the token now. */
  said: z.string().max(1_000).nullable(),
  person: PersonName,
  /** Everything that the token says. The token itself is in no answer. */
  claims: IdentityClaims,
})
export type CloudSignInCheck = z.infer<typeof CloudSignInCheck>

const Org = z.strictObject({ orgId: Id })
const One = z.strictObject({ orgId: Id, signInId: Id })
const reads = { auth: 'session_or_token', scope: 'org', scopes: ['settings_secrets:read'] } as const
const writes = { auth: 'session_or_token', scope: 'org', scopes: ['settings_secrets:write'] } as const
const PUBLIC_DOCUMENT = { auth: 'public', scope: 'none', cors: 'any' } as const

export const IDENTITY_PATHS = { configuration: '/.well-known/openid-configuration', keys: '/.well-known/jwks.json' } as const

/** Gated by the switch `cloud.identity_tokens` of the organisation. */
export const CLOUD_SIGN_IN_ROUTES = {
  'cloudSignIns.list': defineRoute({ id: 'cloudSignIns.list', method: 'GET', path: '/api/v1/orgs/:orgId/cloud-sign-ins', params: Org, response: CloudSignInList, ...reads }),
  'cloudSignIns.create': defineRoute({ id: 'cloudSignIns.create', method: 'POST', path: '/api/v1/orgs/:orgId/cloud-sign-ins', params: Org, body: CreateCloudSignInBody, response: CloudSignIn, status: 201, idempotency: 'supported', ...writes }),
  'cloudSignIns.update': defineRoute({ id: 'cloudSignIns.update', method: 'PUT', path: '/api/v1/orgs/:orgId/cloud-sign-ins/:signInId', params: One, body: UpdateCloudSignInBody, response: CloudSignIn, ...writes, idempotency: 'supported' }),
  'cloudSignIns.delete': defineRoute({ id: 'cloudSignIns.delete', method: 'DELETE', path: '/api/v1/orgs/:orgId/cloud-sign-ins/:signInId', params: One, query: DeleteCloudSignInQuery, response: z.undefined(), status: 204, ...writes }),
  'cloudSignIns.check': defineRoute({ id: 'cloudSignIns.check', method: 'POST', path: '/api/v1/orgs/:orgId/cloud-sign-ins/:signInId/check', params: One, body: CheckCloudSignInBody, response: CloudSignInCheck, ...writes }),
} as const

export const IDENTITY_ROUTES = {
  'identity.configuration': defineRoute({ id: 'identity.configuration', method: 'GET', path: IDENTITY_PATHS.configuration, response: IdentityConfiguration, ...PUBLIC_DOCUMENT }),
  'identity.keys': defineRoute({ id: 'identity.keys', method: 'GET', path: IDENTITY_PATHS.keys, response: IdentityKeys, ...PUBLIC_DOCUMENT }),
} as const

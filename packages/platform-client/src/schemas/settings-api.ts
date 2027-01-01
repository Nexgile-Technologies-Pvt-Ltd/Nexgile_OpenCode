/**
 * CLI-10: the settings of an organisation through the API (docs/cloud/settings-api.md). One shape for all of them: a **kind** of setting (`network`,
 * `groups`, `secrets`) has items, each with an id that stays, a `value`, and an `etag` that keeps two changes from writing over each other. What a value
 * looks like is in `settings-kinds.ts`; what a kind does is in apps/platform-api/src/modules/settings-api/, which calls the route of the page.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import type { ApiTokenScope } from './api-tokens.ts'
import { Id, Timestamp } from './common.ts'

/**
 * The parts of the settings that a token can read or write, each with two scopes: `settings_<area>:read` and `settings_<area>:write`. The company map has its own two, `company_map:read` and
 * `company_map:write`: a token that may set rules is not one that may write in the map.
 */
export const SETTINGS_AREAS = ['general', 'people', 'git', 'secrets', 'network', 'tools', 'budgets', 'rules', 'workspaces', 'company_map'] as const
export type SettingsArea = (typeof SETTINGS_AREAS)[number]
/** For what the page asks a person to sign in again for: besides the scope of the area, and only for a day. */
export const SETTINGS_PROTECTED_SCOPE = 'settings_protected:write' satisfies ApiTokenScope
export const SETTINGS_PROTECTED_DAYS = 1

/**
 * Every kind, in the order in which an empty organisation is set up: what a kind points at stands before it. What each of them is stands in `SETTINGS_KINDS`
 * (`settings-kinds.ts`), which only the server reads: a page asks `settingsApi.kinds`.
 */
export const SETTINGS_KIND_NAMES = [
  'organization', 'time-zone', 'language', 'messages', 'invitations', 'members', 'groups', 'roles', 'role-holders', 'guests', 'company-domain', 'single-sign-on', 'git',
  'git-connections', 'git-sign-ins', 'repositories', 'signing-keys', 'comment-commands', 'reviews', 'approval-rules', 'wiki', 'repository-wikis',
  'repository-templates', 'repository-names', 'secrets', 'network', 'network-systems', 'containers', 'file-limit', 'previews', 'published-pages', 'shared-chats', 'own-computers', 'ssh-access', 'addresses', 'ai-connections',
  'ai-use', 'ai-policy', 'ai-models', 'ai-hosted-model', 'dictation', 'talk', 'helpers', 'cowork-specs', 'web-search', 'pictures', 'skills-library',
  'knowledge-connections', 'knowledge-sources', 'person-sources', 'outside-actions', 'publish-targets', 'data-connections', 'company-map-entries', 'chat-programs',
  'chat-rooms', 'ticket-answers', 'ticket-starts', 'budgets', 'group-budgets', 'budget-raises', 'group-choices', 'agent-limits', 'rule-sets',
  'rule-places', 'message-rules', 'message-rules-for-all', 'plugin-rules', 'plugins', 'plugin-marketplaces', 'cloud-sign-ins', 'personal-secrets', 'personal-data', 'secret-files', 'recordings', 'real-test-data',
  'accept-one-by-one', 'labels', 'label-defaults', 'approval-templates', 'spec-templates', 'requirement-cases', 'spec-terms', 'spec-topics', 'quality-entries',
  'standards', 'security', 'security-sources', 'security-projects', 'public-code', 'security-searches', 'environments', 'machine-pools',
  'automation-pause', 'automations', 'incident-agents',
] as const
export type SettingsKind = (typeof SETTINGS_KIND_NAMES)[number]

/** The id of a setting that an organisation has once. */
export const SETTINGS_ONE = 'org'
export const SETTINGS_LIMITS = {
  /** Items on a page. */
  page: 100,
  /** Settings in one question about what would change. */
  check: 500,
} as const

const Kind = z.enum(SETTINGS_KIND_NAMES)
const ItemId = z.string().min(1).max(100).regex(/^[A-Za-z0-9_-]+$/, 'is not the id of a setting')
/** What the kind says, by the schema of its kind (`settings-kinds.ts`). */
const Value = z.record(z.string().max(100), z.unknown())
const TokenName = z.strictObject({ id: Id, name: z.string().max(80) })

/** Who keeps a setting in code: the token that said so, and when it last wrote or confirmed it. */
export const SettingsMark = z.strictObject({ token: TokenName, at: Timestamp })
export type SettingsMark = z.infer<typeof SettingsMark>

export const SettingsItem = z.strictObject({
  kind: Kind,
  id: ItemId,
  /** What it is set to. A field that can only be written is not here. */
  value: Value,
  /** What the page says about it besides, and nobody sets. */
  about: Value,
  /** For `If-Match`: another one as soon as the value is another one. */
  etag: z.string().max(80),
  managedByCode: SettingsMark.nullable(),
})
export type SettingsItem = z.infer<typeof SettingsItem>

export const SettingsItems = z.strictObject({ items: z.array(SettingsItem).max(SETTINGS_LIMITS.page), nextCursor: z.string().max(1_000).nullable() })

export const SETTINGS_WHAT = ['create', 'change', 'delete'] as const

/** What a token can do with a kind, and who may not do the rest: for the page and for a program that asks before it starts. */
export const SettingsKindRow = z.strictObject({
  kind: Kind,
  area: z.enum(SETTINGS_AREAS),
  page: z.string().max(60),
  /** What it is, in one English sentence, as in the guide. */
  title: z.string().max(300),
  one: z.boolean(),
  /** Its ids are names, the same in every organisation. */
  named: z.boolean(),
  may: z.array(z.enum(SETTINGS_WHAT)),
  /** Why something of it cannot be done through the API. */
  why: z.string().max(400).nullable(),
  key: z.string().max(60).nullable(),
  fixed: z.array(z.string().max(60)),
  writeOnly: z.array(z.string().max(60)),
  refs: z.record(z.string().max(60), z.string().max(60)),
  scopes: z.strictObject({ read: z.string().max(40), write: z.string().max(40), protected: z.string().max(40).nullable() }),
  /** The switch of what it is about is on for this organisation. Off: reading and writing it answer 403 `feature_disabled`. */
  isOn: z.boolean(),
})
export type SettingsKindRow = z.infer<typeof SettingsKindRow>
export const SettingsNotRow = z.strictObject({
  name: z.string().max(200),
  page: z.string().max(60).nullable(),
  why: z.string().max(400),
  /** The kind in which a token can read it nevertheless. */
  readAs: Kind.nullable(),
})

export const SettingsCatalogue = z.strictObject({
  kinds: z.array(SettingsKindRow),
  /** What only a person can set, on the page. */
  not: z.array(SettingsNotRow),
})
export type SettingsCatalogue = z.infer<typeof SettingsCatalogue>

/** A setting that is kept in code, for the page that shows it. */
export const ManagedSetting = z.strictObject({
  kind: Kind,
  id: ItemId,
  page: z.string().max(60),
  /** What its kind is, as in `settingsApi.kinds`. */
  title: z.string().max(300),
  /** Its name, for a person; null for one that an organisation has once, and where nothing names it. */
  name: z.string().max(400).nullable(),
  mark: SettingsMark,
  /** Whether the caller may change it, and say that it is not kept in code any more. */
  mayChange: z.boolean(),
})
export type ManagedSetting = z.infer<typeof ManagedSetting>

/** Its value is set with this. `managedByCode`: true says on the page that it is kept in code; false takes that away; left out, nothing changes about it. */
export const CreateSettingBody = z.strictObject({ value: Value, managedByCode: z.boolean().optional() })
/** Only the fields that are given change. */
export const ChangeSettingBody = z.strictObject({ value: Value, managedByCode: z.boolean().optional() })

export const CheckedSetting = z.strictObject({
  kind: Kind,
  /** Without one it is found by what names it, or it would be made. */
  id: ItemId.optional(),
  /** A name of your own for it: `@name` in another setting of the same question then stands for its id. */
  as: z.string().regex(/^[A-Za-z0-9_.-]{1,100}$/).optional(),
  value: Value.optional(),
  /** It would be deleted. */
  gone: z.literal(true).optional(),
})
export const CheckSettingsBody = z.strictObject({
  settings: z.array(CheckedSetting).max(SETTINGS_LIMITS.check),
  /** Of these kinds everything that is not named would be deleted. */
  whole: z.array(Kind).max(SETTINGS_KIND_NAMES.length).default([]),
})
export const SettingDifference = z.strictObject({
  field: z.string().max(100),
  /** Null with `isSecret`: then nobody is told either one. */
  from: z.unknown(),
  to: z.unknown(),
  isSecret: z.boolean(),
})
export const CheckedAnswer = z.strictObject({
  kind: Kind,
  id: ItemId.nullable(),
  as: z.string().max(100).nullable(),
  what: z.enum(['create', 'change', 'delete', 'nothing']),
  differences: z.array(SettingDifference),
  /** What the platform would answer: the change would be refused. */
  problem: z.strictObject({ code: z.string().max(100), message: z.string().max(1000), details: z.unknown() }).nullable(),
  /** False: it asks somebody else's service when it is written (a Git host, a warehouse), so only its form was looked at. */
  isTried: z.boolean(),
})
export type CheckedAnswer = z.infer<typeof CheckedAnswer>
export const CheckSettingsAnswer = z.strictObject({ settings: z.array(CheckedAnswer), changes: z.number().int().min(0), problems: z.number().int().min(0) })
export type CheckSettingsAnswer = z.infer<typeof CheckSettingsAnswer>

const Org = z.strictObject({ orgId: Id })
const OfKind = z.strictObject({ orgId: Id, kind: Kind })
const One = z.strictObject({ orgId: Id, kind: Kind, id: ItemId })

const scopesOf = <What extends 'read' | 'write'>(area: SettingsArea, what: What) => (area === 'company_map' ? (`company_map:${what}` as const) : (`settings_${area}:${what}` as const))
const readScopes = SETTINGS_AREAS.map((area) => scopesOf(area, 'read'))
const writeScopes = SETTINGS_AREAS.map((area) => scopesOf(area, 'write'))
export const settingsScopes = (area: SettingsArea) => ({ read: scopesOf(area, 'read'), write: scopesOf(area, 'write') }) as const satisfies Record<string, ApiTokenScope>
/** The scopes of the settings, for the page of the tokens. */
export const isSettingsScope = (scope: string): boolean => scope.startsWith('settings_')

/** Which one of them a call needs depends on its kind, and the answer names it (run.ts, `scoped`). Who writes a setting may read it too. */
const scopes = [...readScopes, ...writeScopes]
const reads = { auth: 'session_or_token', scope: 'org', scopes } as const
const writes = { auth: 'session_or_token', scope: 'org', scopes } as const
const CONFIG = '/api/v1/orgs/:orgId/config' as const
/** A set of 500 settings with their texts. */
const CHECK_BYTES = 4 * 1024 * 1024
const WRITE_BYTES = 512 * 1024
const NEVER_TWICE = 'the body can hold a secret; what is there already is answered with 409 and its id, so the same request again makes nothing twice'

export const SETTINGS_API_ROUTES = {
  'settingsApi.kinds': defineRoute({ id: 'settingsApi.kinds', method: 'GET', path: CONFIG, params: Org, response: SettingsCatalogue, ...reads }),
  'settingsApi.managed': defineRoute({ id: 'settingsApi.managed', method: 'GET', path: `${CONFIG}/managed`, params: Org, query: z.strictObject({ page: z.string().max(60).optional(), kind: Kind.optional() }), response: z.strictObject({ items: z.array(ManagedSetting) }), ...reads }),
  'settingsApi.unmark': defineRoute({ id: 'settingsApi.unmark', method: 'DELETE', path: `${CONFIG}/managed/:kind/:id`, params: One, response: z.undefined(), status: 204, ...writes }),
  'settingsApi.check': defineRoute({ id: 'settingsApi.check', method: 'POST', path: `${CONFIG}/check`, params: Org, body: CheckSettingsBody, response: CheckSettingsAnswer, maxBodyBytes: CHECK_BYTES, answerSeconds: 100, ...reads }),
  'settingsApi.list': defineRoute({
    id: 'settingsApi.list',
    method: 'GET',
    path: `${CONFIG}/:kind`,
    params: OfKind,
    query: z.strictObject({ limit: z.coerce.number().int().min(1).max(SETTINGS_LIMITS.page).default(SETTINGS_LIMITS.page), cursor: z.string().min(1).max(1_000).optional() }),
    response: SettingsItems,
    ...reads,
  }),
  'settingsApi.create': defineRoute({ id: 'settingsApi.create', method: 'POST', path: `${CONFIG}/:kind`, params: OfKind, body: CreateSettingBody, response: SettingsItem, status: 201, idempotency: { refuse: NEVER_TWICE }, maxBodyBytes: WRITE_BYTES, answerSeconds: 100, ...writes }),
  'settingsApi.get': defineRoute({ id: 'settingsApi.get', method: 'GET', path: `${CONFIG}/:kind/:id`, params: One, response: SettingsItem, ...reads }),
  'settingsApi.change': defineRoute({ id: 'settingsApi.change', method: 'PATCH', path: `${CONFIG}/:kind/:id`, params: One, body: ChangeSettingBody, response: SettingsItem, maxBodyBytes: WRITE_BYTES, answerSeconds: 100, ...writes }),
  'settingsApi.delete': defineRoute({ id: 'settingsApi.delete', method: 'DELETE', path: `${CONFIG}/:kind/:id`, params: One, response: z.undefined(), status: 204, answerSeconds: 100, ...writes }),
} as const

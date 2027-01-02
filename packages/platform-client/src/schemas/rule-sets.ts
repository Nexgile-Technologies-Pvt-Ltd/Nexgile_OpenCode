/**
 * CTL-6: named sets of rules (docs/cloud/rule-sets.md), behind `cloud.rule_sets`.
 *
 * GET    /api/v1/orgs/:orgId/rule-sets                              ruleSets.list         rules.manage   token scope rules:write
 * POST   /api/v1/orgs/:orgId/rule-sets                              ruleSets.create       rules.manage   token scope rules:write
 * PATCH  /api/v1/orgs/:orgId/rule-sets/:setId                       ruleSets.update       rules.manage   token scope rules:write
 * DELETE /api/v1/orgs/:orgId/rule-sets/:setId                       ruleSets.delete       rules.manage   token scope rules:write
 * GET    /api/v1/orgs/:orgId/rule-sets/:setId/places                ruleSets.places       rules.manage   token scope rules:write
 * POST   /api/v1/orgs/:orgId/rule-sets/:setId/places                ruleSets.give         rules.manage   token scope rules:write
 * DELETE /api/v1/orgs/:orgId/rule-sets/:setId/places/:placeId       ruleSets.take         rules.manage   token scope rules:write
 * GET    /api/v1/orgs/:orgId/rule-places                            ruleSets.candidates   rules.manage   a person only
 * GET    /api/v1/orgs/:orgId/rules-here                             ruleSets.here         org.read for what one uses oneself, rules.manage for others
 *
 * A set says only what differs from the organisation. Where several meet, the strictest counts for each single rule, and what the organisation says always
 * counts too (`joinRules` of `@nexgile/shared/rule-sets`), so a set never allows more than the organisation. `expectedVersion` is the `version` that the page
 * read: another one answers 409 `conflict` with `details: { reason: 'version_conflict', currentVersion }`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { AI_PERMISSION_MODES, AiPolicyGlob } from './ai-settings.ts'
import { BUDGET_PERIODS } from './budgets.ts'
import { BIDI_CONTROLS_MESSAGE, Id, isOneLine, noBidiControls, ONE_LINE_MESSAGE, Timestamp } from './common.ts'
import { COWORK_THREAD_DOORS } from './cowork-threads.ts'
import { MODEL_WORDS } from './model-words.ts'
import { ORG_PLUGIN_NAME } from './org-plugins.ts'
import { PREVIEW_REACHES } from './previews.ts'
import { OlderWorkspaces, RESOURCE_CLASS_NAMES } from './workspaces.ts'

export const RULE_SET_LIMITS = {
  /** Sets of an organisation. */
  sets: 200,
  /** Signs of a name, and of what a set is for. */
  name: 200,
  description: 1000,
  /** Entries of a list in a set. */
  list: 100,
  threads: 1_000,
  /** Places on a page, and how many get a set in one step. */
  page: 50,
  give: 100,
  /** What a search for a place finds. */
  found: 20,
} as const

/**
 * What a set can say, in the order of the page (what happens to the text of a message is CTL-13's, #2393). Each kind is held by a part of its own (docs/cloud/rule-sets.md names it), and
 * `apps/cloud-runner/src/rules/__tests__/rules.test.ts` fails for one that nobody holds.
 */
export const RULE_KINDS = ['models', 'mode', 'approvals', 'network', 'sources', 'skills', 'plugins', 'givenPlugins', 'secrets', 'threadsAtOnce', 'threadsADay', 'mergeWhenReady', 'sharing', 'size'] as const
export type RuleKind = (typeof RULE_KINDS)[number]

/** The rules that refuse what somebody tries. The others let it wait, ask a person first, or hold before the work begins. */
export const RULES_THAT_REFUSE = ['models', 'network', 'sources', 'skills', 'plugins', 'threadsADay', 'mergeWhenReady', 'sharing'] as const satisfies readonly RuleKind[]
export type RefusedByRules = (typeof RULES_THAT_REFUSE)[number]

/** What an agent, a terminal or a schedule does not do for a person whose roles leave the right out (CTL-3). */
export const ACTS_THAT_NEED_A_RIGHT = ['merge', 'sources', 'sign_ins', 'threads'] as const
export type RefusedByRight = (typeof ACTS_THAT_NEED_A_RIGHT)[number]

/** What a person says yes to each time, whatever the permission mode. */
export const RULE_APPROVALS = ['commands', 'push', 'pull_request', 'sources', 'web'] as const
export type RuleApproval = (typeof RULE_APPROVALS)[number]

/** What "packages" means in a rule for the network: the registries, of the hosts that every workspace starts with (`STARTING_EGRESS_HOSTS`, whose test checks this copy). */
export const PACKAGE_HOSTS: readonly string[] = ['registry.npmjs.org', 'registry.yarnpkg.com', 'pypi.org', 'files.pythonhosted.org', 'crates.io', 'static.crates.io', 'index.crates.io', 'proxy.golang.org', 'sum.golang.org']

const once = <T>(values: readonly T[]): boolean => new Set(values).size === values.length
const Globs = z.array(AiPolicyGlob).max(RULE_SET_LIMITS.list).refine(once, { message: 'names something twice' })
/** A host as a person writes it: `example.com`, `*.example.com`, with a port or without. */
export const RuleHost = z.string().trim().toLowerCase().max(253).regex(/^(?:\*\.)?(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?\.)+[a-z0-9-]{2,63}(?::[1-9][0-9]{0,4})?$/, 'must be a host such as example.com or *.example.com')
const Threads = z.number().int().min(0).max(RULE_SET_LIMITS.threads)

export const SetRules = z.strictObject({
  /** Only these models: those behind words of the organisation (**Recommended**, **Strong**, **Quick**), and names, with `*` for any signs. */
  models: z.strictObject({ words: z.array(z.enum(MODEL_WORDS)).max(MODEL_WORDS.length).refine(once), names: Globs }).optional(),
  /** The highest permission mode. */
  mode: z.enum(AI_PERMISSION_MODES).optional(),
  approvals: z.array(z.enum(RULE_APPROVALS)).min(1).max(RULE_APPROVALS.length).refine(once).optional(),
  /** Only these addresses, beside the Git host of the repositories and the services of the AI connections. */
  network: z.strictObject({ packages: z.boolean(), hosts: z.array(RuleHost).max(RULE_SET_LIMITS.list).refine(once) }).optional(),
  /** Only these sources and MCP servers. */
  sources: Globs.optional(),
  /** Only these skills. */
  skills: Globs.optional(),
  /** Only these plugins, of those that the organisation allows (CTL-14). */
  plugins: Globs.optional(),
  /** Plugins of the organisation's list (`ORG_PLUGIN_NAME`) that are always there, beside those for everybody (CTL-14). */
  givenPlugins: z.array(z.string().trim().regex(ORG_PLUGIN_NAME)).min(1).max(RULE_SET_LIMITS.list).refine(once, { message: 'names something twice' }).optional(),
  /** Only these of the secrets that the workspace gets otherwise. */
  secrets: Globs.optional(),
  threadsAtOnce: Threads.optional(),
  threadsADay: Threads.optional(),
  /** False: nobody switches on that a pull request of an agent merges when it is ready. */
  mergeWhenReady: z.literal(false).optional(),
  /** How far apps, files and chats may be shared. */
  sharing: z.enum(PREVIEW_REACHES).optional(),
  /** The largest machine. */
  size: z.enum(RESOURCE_CLASS_NAMES).optional(),
})
export type SetRules = z.infer<typeof SetRules>

/** The two sets to begin with, by the words of the page (`web.settings.ruleSets.ready.*`). */
export const READY_SETS = ['strict', 'trying'] as const
export type ReadySet = (typeof READY_SETS)[number]
export const READY_SET_RULES: Readonly<Record<ReadySet, SetRules>> = {
  strict: { mode: 'ask', approvals: ['commands', 'push', 'pull_request', 'sources', 'web'], network: { packages: true, hosts: [] }, threadsAtOnce: 4, mergeWhenReady: false, sharing: 'nobody' },
  trying: { mode: 'guarded', threadsAtOnce: 2, threadsADay: 20, mergeWhenReady: false, sharing: 'org', size: 'small' },
}

/**
 * Where a set can be given. `group`: made in the organisation, `directory`: from the company's directory; for the work of the people in it. `task`: a scheduled
 * task of a workspace. `automation`: one of Specs. `door`: everything that comes in through this door from outside.
 */
export const RULE_PLACES = ['repository', 'group', 'directory', 'workspace', 'task', 'automation', 'door'] as const
export type RulePlace = (typeof RULE_PLACES)[number]
/** The doors of threads from outside, and `address`: a message to the address of a scheduled task. */
export const RULE_DOORS = [...COWORK_THREAD_DOORS, 'address'] as const
export type RuleDoor = (typeof RULE_DOORS)[number]

const Version = z.number().int().min(1).max(2_147_483_647)
const Name = z.string().trim().min(1).max(RULE_SET_LIMITS.name).refine(isOneLine, { message: ONE_LINE_MESSAGE }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
/** Line breaks are kept, every other control character is refused. */
const Description = z.string().trim().max(RULE_SET_LIMITS.description).refine((v) => isOneLine(v.replaceAll('\n', '')), { message: 'must not contain control characters' }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
const PersonName = z.strictObject({ id: Id, name: z.string().max(200) })
/** Rules in an answer: a newer server can know a kind that whoever reads it does not. */
const GivenRules = SetRules.loose()

export const RuleSet = z.strictObject({
  id: Id,
  name: z.string().max(RULE_SET_LIMITS.name),
  description: z.string().max(RULE_SET_LIMITS.description),
  /** One of the two sets to begin with, as long as nobody gave it another name. */
  ready: z.enum(READY_SETS).nullable(),
  rules: GivenRules,
  version: Version,
  /** How many places of each kind have it, and the first few by name, for the page of the sets. */
  places: z.strictObject({ counts: z.partialRecord(z.enum(RULE_PLACES), z.number().int().min(1)), first: z.array(z.strictObject({ kind: z.enum(RULE_PLACES), name: z.string().max(400) })).max(3) }),
  createdBy: PersonName.nullable(),
  createdAt: Timestamp,
  updatedBy: PersonName.nullable(),
  updatedAt: Timestamp,
})
export type RuleSet = z.infer<typeof RuleSet>

/** What the organisation itself says for each kind, beside which a set stands: null where it says nothing, so that everything is allowed. */
export const OrganizationRules = z.strictObject({
  models: z.array(z.string().max(300)).nullable(),
  mode: z.enum(AI_PERMISSION_MODES),
  /** The hosts that it added to the usual ones. */
  network: z.strictObject({ usual: z.number().int().min(0), hosts: z.array(z.string().max(300)) }),
  sources: z.array(z.string().max(300)).nullable(),
  threadsAtOnce: z.number().int().min(0).nullable(),
  threadsADay: z.number().int().min(0).nullable(),
  sharing: z.enum(PREVIEW_REACHES),
  size: z.enum(RESOURCE_CLASS_NAMES),
})
export type OrganizationRules = z.infer<typeof OrganizationRules>

export const RuleSetList = z.strictObject({
  /** By name. */
  items: z.array(RuleSet).max(RULE_SET_LIMITS.sets),
  organization: OrganizationRules,
  limit: z.number().int().min(1),
  /** Workspaces in which an older version runs, which does not hold them all; none without a set. Absent from a platform of before. */
  older: OlderWorkspaces.optional(),
})
export type RuleSetList = z.infer<typeof RuleSetList>

/** What names a place: an id, or the word of a door. A scheduled task is named by its workspace and its own id there. */
const PlaceRef = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('repository'), id: Id }),
  z.strictObject({ kind: z.literal('group'), id: Id }),
  z.strictObject({ kind: z.literal('directory'), id: Id }),
  z.strictObject({ kind: z.literal('workspace'), id: Id }),
  z.strictObject({ kind: z.literal('automation'), id: Id }),
  z.strictObject({ kind: z.literal('task'), id: z.string().min(1).max(100), workspaceId: Id }),
  z.strictObject({ kind: z.literal('door'), id: z.enum(RULE_DOORS) }),
])
export type RulePlaceRef = z.infer<typeof PlaceRef>
const PlaceName = {
  kind: z.enum(RULE_PLACES),
  id: z.string().max(200),
  name: z.string().max(400),
  /** The workspace of a task, the owner of a workspace, how many people are in a group. */
  about: z.strictObject({ workspaceId: Id.nullable(), text: z.string().max(400).nullable(), people: z.number().int().min(0).nullable() }),
}
export const RuleSetPlace = z.strictObject({ placeId: Id, ...PlaceName, by: PersonName.nullable(), at: Timestamp })
export type RuleSetPlace = z.infer<typeof RuleSetPlace>
export const RuleSetPlaces = z.strictObject({ items: z.array(RuleSetPlace).max(RULE_SET_LIMITS.page), total: z.number().int().min(0), nextOffset: z.number().int().min(1).nullable() })
export const RulePlaceCandidate = z.strictObject({ ...PlaceName, /** It has the set already. */ has: z.boolean() })
export type RulePlaceCandidate = z.infer<typeof RulePlaceCandidate>
export const RulePlaceCandidates = z.strictObject({ found: z.array(RulePlaceCandidate).max(RULE_SET_LIMITS.found), more: z.boolean() })

export const CreateRuleSetBody = z.strictObject({ name: Name, description: Description.default(''), ready: z.enum(READY_SETS).nullable().default(null), rules: SetRules })
export const UpdateRuleSetBody = z
  .strictObject({ expectedVersion: Version, name: Name.optional(), description: Description.optional(), rules: SetRules.optional() })
  .refine((b) => b.name !== undefined || b.description !== undefined || b.rules !== undefined, { message: 'needs name, description or rules' })
/** A set that some place has is deleted only by whoever says so: 409 `rule_set_in_use` with the number of places without `evenInUse`. */
export const DeleteRuleSetQuery = z.strictObject({ expectedVersion: z.coerce.number().int().min(1).max(2_147_483_647), evenInUse: z.enum(['true', 'false']).default('false') })
export const GiveRuleSetBody = z.strictObject({ to: z.array(PlaceRef).min(1).max(RULE_SET_LIMITS.give) })
export const GiveRuleSetAnswer = z.strictObject({ given: z.number().int().min(0) })

/** Where a rule comes from: the organisation (or, for what a budget says, an exception for this person), or a set and the places through which it is here. */
export const RuleOrigin = z.discriminatedUnion('from', [
  z.strictObject({ from: z.literal('organization') }),
  z.strictObject({ from: z.literal('set'), set: z.strictObject({ id: Id, name: z.string().max(RULE_SET_LIMITS.name) }), through: z.array(z.strictObject({ kind: z.enum(RULE_PLACES), name: z.string().max(400) })).max(100) }),
])
export type RuleOrigin = z.infer<typeof RuleOrigin>

/** **What holds here?** Each kind with what holds, and everything that makes it so. */
export const RulesHere = z.strictObject({
  person: PersonName.nullable(),
  workspace: z.strictObject({ id: Id, name: z.string().max(200) }).nullable(),
  repositories: z.array(z.strictObject({ id: Id, name: z.string().max(400) })).max(200),
  rules: z.array(z.strictObject({ kind: z.enum(RULE_KINDS), value: z.unknown(), from: z.array(RuleOrigin).min(1).max(RULE_SET_LIMITS.sets + 1) })).max(RULE_KINDS.length),
  /** What the person may spend, when the organisation has a budget in money: the smallest that counts for all of their work. `exception`: their own. */
  budget: z.strictObject({ usd: z.number().min(0).nullable(), period: z.enum(BUDGET_PERIODS), isException: z.boolean() }).nullable(),
  /** When the machine of the workspace took these rules over; null: it did not yet, or it does not run. */
  heldSince: Timestamp.nullable(),
  /** The kinds of rules that this machine does not hold, because its version is too old to know them. */
  notHeld: z.array(z.string().max(60)).max(50),
})
export type RulesHere = z.infer<typeof RulesHere>

const Org = z.strictObject({ orgId: Id })
const One = z.strictObject({ orgId: Id, setId: Id })
const token = { auth: 'session_or_token', scope: 'org', scopes: ['rules:write'] } as const

export const RULE_SET_ROUTES = {
  'ruleSets.list': defineRoute({ id: 'ruleSets.list', method: 'GET', path: '/api/v1/orgs/:orgId/rule-sets', params: Org, response: RuleSetList, ...token }),
  'ruleSets.create': defineRoute({ id: 'ruleSets.create', method: 'POST', path: '/api/v1/orgs/:orgId/rule-sets', params: Org, body: CreateRuleSetBody, response: RuleSet, status: 201, idempotency: 'supported', ...token }),
  'ruleSets.update': defineRoute({ id: 'ruleSets.update', method: 'PATCH', path: '/api/v1/orgs/:orgId/rule-sets/:setId', params: One, body: UpdateRuleSetBody, response: RuleSet, ...token, idempotency: 'supported' }),
  'ruleSets.delete': defineRoute({ id: 'ruleSets.delete', method: 'DELETE', path: '/api/v1/orgs/:orgId/rule-sets/:setId', params: One, query: DeleteRuleSetQuery, response: z.undefined(), status: 204, ...token }),
  'ruleSets.places': defineRoute({
    id: 'ruleSets.places',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/rule-sets/:setId/places',
    params: One,
    query: z.strictObject({ q: z.string().trim().max(200).default(''), offset: z.coerce.number().int().min(0).max(1_000_000).default(0) }),
    response: RuleSetPlaces,
    ...token,
  }),
  'ruleSets.give': defineRoute({ id: 'ruleSets.give', method: 'POST', path: '/api/v1/orgs/:orgId/rule-sets/:setId/places', params: One, body: GiveRuleSetBody, response: GiveRuleSetAnswer, ...token, idempotency: 'supported' }),
  'ruleSets.take': defineRoute({
    id: 'ruleSets.take',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/rule-sets/:setId/places/:placeId',
    params: z.strictObject({ orgId: Id, setId: Id, placeId: Id }),
    response: z.undefined(),
    status: 204,
    ...token,
  }),
  'ruleSets.candidates': defineRoute({
    id: 'ruleSets.candidates',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/rule-places',
    params: Org,
    /** With `setId` each place says if it has that set (`has`); without one the search is for "What holds here?". */
    query: z.strictObject({ kind: z.enum(RULE_PLACES), q: z.string().trim().max(200).default(''), setId: Id.optional() }),
    response: RulePlaceCandidates,
    auth: 'session',
    scope: 'org',
  }),
  'ruleSets.here': defineRoute({
    id: 'ruleSets.here',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/rules-here',
    params: Org,
    query: z.strictObject({ userId: Id.optional(), workspaceId: Id.optional(), repositoryId: Id.optional() }),
    response: RulesHere,
    auth: 'session',
    scope: 'org',
  }),
} as const

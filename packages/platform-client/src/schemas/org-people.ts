/**
 * The people of an organisation with what each one uses (SEE-5, docs/agents/members.md): members and open invitations in one list, sorted and filtered by any
 * column, as a file, several people changed at once, and one person over the months.
 *
 * Every route needs the switch `studio.gaps.org`. Under /api/v1/orgs/:orgId/people:
 *
 * GET    /            orgs.people.list       member.role.update
 * GET    /file        orgs.people.file       member.role.update (text/csv)
 * GET    /:userId     orgs.people.get        member.role.update
 * POST   /change      orgs.people.change     member.role.update, member.remove or member.invite, by what it does
 * PUT    /shown       orgs.people.setShown   studio.runtime.manage, a person in a browser
 *
 * They are for Owners and Admins, and for whoever may change roles by a role of the organisation's own (without `member.invite` it holds no invitation). Everybody else has
 * `orgs.members.list`, with names and roles. While the organisation shows nobody what single people do
 * (`shown: false`), only the columns of `PEOPLE_COLUMNS_ALWAYS` are left, a person has no page, and no day is written down.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { ForSpreadsheet, Id } from './common.ts'
import { Invitation } from './invitations.ts'
import { MemberItem } from './members.ts'
import { ORG_ROLES, OrgRoleSchema } from './roles.ts'

export const PEOPLE_LIMITS = {
  page: 50,
  /** People changed at once. */
  chosen: 100,
  /** Filters at once: one for each column. */
  filters: 16,
  fileLines: 100_000,
  /** Things and projects named on the page of a person. */
  named: 50,
} as const

/** The time of the numbers that are about work: the last days, today with them. */
export const PEOPLE_DAYS = 30

export const PEOPLE_COLUMNS = [
  'role', 'signed_in', 'active', 'projects', 'looks_after', 'tries', 'releases', 'answers', 'tokens', 'cost', 'tasks', 'way', 'invited_by', 'since', 'ends', 'runs',
] as const
export type PeopleColumn = (typeof PEOPLE_COLUMNS)[number]
/** As long as nobody has chosen others. */
export const PEOPLE_USUAL_COLUMNS: readonly PeopleColumn[] = ['role', 'signed_in', 'projects', 'looks_after', 'tries', 'tokens', 'cost', 'way']
/** What says nothing about what somebody does. */
export const PEOPLE_COLUMNS_ALWAYS: readonly PeopleColumn[] = ['role', 'looks_after', 'invited_by', 'since', 'ends']
/** `runs` is there only when a Runtime tells Studio its use by person (docs/agents/all-runtimes.md). */
export const PEOPLE_NUMBER_COLUMNS = ['projects', 'looks_after', 'tries', 'releases', 'answers', 'tokens', 'cost', 'tasks', 'runs'] as const satisfies readonly PeopleColumn[]
export type PeopleNumberColumn = (typeof PEOPLE_NUMBER_COLUMNS)[number]

/** How somebody signs in: with the Nexgile account, a code by email, the single sign-on of the company, an app that they let in, or never but with a token. */
export const PEOPLE_WAYS = ['account', 'email_code', 'single_sign_on', 'app', 'token'] as const
export type PeopleWay = (typeof PEOPLE_WAYS)[number]
/** What the numbers above the list stand for; each is a filter. */
export const PEOPLE_GROUPS = ['members', 'active', 'never', 'ends_soon', 'seats'] as const
export type PeopleGroup = (typeof PEOPLE_GROUPS)[number]

const NUMBER = 'none|some|[1-9]\\d{0,11}\\+'
/** What a filter of a column may ask for. `over90d`: longer ago than that, or never. `unknown`: not since the days are written down. */
const RULES: Readonly<Record<PeopleColumn, string>> = {
  role: ORG_ROLES.join('|'),
  signed_in: 'today|7d|30d|90d|over30d|over90d|over365d|never|unknown',
  active: 'today|7d|30d|90d|over30d|over90d|over365d|never|unknown',
  projects: NUMBER, looks_after: NUMBER, tries: NUMBER, releases: NUMBER, answers: NUMBER, tokens: NUMBER, cost: NUMBER, tasks: NUMBER, runs: NUMBER,
  way: [...PEOPLE_WAYS, 'none'].join('|'),
  invited_by: '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|nobody',
  since: '30d|90d|365d|over365d',
  ends: 'set|30d|none',
}
export interface PeopleFilter {
  column: PeopleColumn
  rule: string
}
const RULE = Object.fromEntries(PEOPLE_COLUMNS.map((column) => [column, new RegExp(`^(?:${RULES[column]})$`)])) as Record<PeopleColumn, RegExp>
/** `tries:none,active:over90d` as filters, one for a column; or which of them says nothing. */
export function peopleFilters(where: string | undefined): { filters: PeopleFilter[]; wrong: string | null } {
  const filters: PeopleFilter[] = []
  for (const one of where ? where.split(',') : []) {
    const at = one.indexOf(':')
    const [column, rule] = [one.slice(0, at) as PeopleColumn, one.slice(at + 1)]
    if (at < 1 || !(PEOPLE_COLUMNS as readonly string[]).includes(column) || !RULE[column].test(rule) || filters.some((filter) => filter.column === column)) return { filters: [], wrong: one }
    filters.push({ column, rule })
  }
  return { filters, wrong: null }
}
export const peopleWhere = (filters: readonly PeopleFilter[]): string | undefined => (filters.length === 0 ? undefined : filters.map(({ column, rule }) => `${column}:${rule}`).join(','))

const Count = z.number().int().min(0)
const Decimal = z.string().max(60).regex(/^\d+(?:\.\d+)?$/)
const Day = z.iso.date()
const Named = z.strictObject({ userId: Id, name: z.string().max(200).nullable() })

/** What is not chosen is not there. */
export const PersonNumbers = z.strictObject({
  /** Projects of Studio that they have a right on by name, or saved something in. */
  projects: Count.optional(),
  /** Agents, sources of knowledge and documents that they look after. */
  looksAfter: z.strictObject({ agents: Count, sources: Count, documents: Count }).optional(),
  tries: Count.optional(),
  releases: Count.optional(),
  /** Answers of the assistant of Studio. */
  answers: Count.optional(),
  /** Read and written by models, in all products. */
  tokens: Count.optional(),
  costUsd: Decimal.optional(),
  /** Tasks of projects and problems of agents that were given to them and are not done. */
  tasks: Count.optional(),
  /** Runs in the connected Runtimes that tell who ran them. */
  runs: Count.optional(),
})
export type PersonNumbers = z.infer<typeof PersonNumbers>

export const PersonLine = z.strictObject({
  /** The id of the member, or of the invitation. */
  id: Id,
  /** Exactly one of the two is there. */
  member: MemberItem.nullable(),
  invitation: Invitation.nullable(),
  /** Who asked them in. Null: they came by themselves, or whoever did is gone. */
  invitedBy: Named.nullable(),
  /**
   * The last sign-in with which they came into this organisation. `never`: they have not been here. `unknown`: not since `daysSince`, and nothing is known of before.
   * Null: the organisation shows nobody what single people do.
   */
  signedIn: z.discriminatedUnion('state', [
    z.strictObject({ state: z.literal('on'), on: Day, by: z.enum(PEOPLE_WAYS).nullable() }),
    z.strictObject({ state: z.enum(['never', 'unknown']) }),
  ]).nullable(),
  /** The last day on which they, an app or a token of theirs did anything here. */
  activeOn: Day.nullable(),
  numbers: PersonNumbers,
})
export type PersonLine = z.infer<typeof PersonLine>

export const PeopleTiles = z.strictObject({
  members: Count,
  /** Invitations that nobody has taken yet, with those that are over. */
  invited: Count,
  /** Null: the organisation shows nobody what single people do. */
  active: Count.nullable(),
  never: Count.nullable(),
  /** Memberships that end by themselves in the next 30 days. */
  endsSoon: Count,
  /** Members and open invitations. `most` null: the plan has no limit. */
  seats: z.strictObject({ used: Count, most: Count.nullable() }),
})
export type PeopleTiles = z.infer<typeof PeopleTiles>

export const PeoplePage = z.strictObject({
  tiles: PeopleTiles,
  items: z.array(PersonLine).max(PEOPLE_LIMITS.page),
  /** How many the filters leave. */
  total: Count,
  /** `after` of the next page. Null: this was the last. */
  next: Count.nullable(),
  /** Whether Owners and Admins see what single people do. */
  shown: z.boolean(),
  /** The day where the organisation is, and from which day on the days of the people are known. */
  today: Day,
  daysSince: Day.nullable(),
  /** Whether a connected Runtime tells its use by person, so that the column `runs` says something. */
  hasRuns: z.boolean(),
  /** The numbers could not be read. The people are there without them. */
  withoutNumbers: z.boolean(),
})
export type PeoplePage = z.infer<typeof PeoplePage>

const List = {
  /** Text in the name or the address. */
  q: z.string().max(200).optional(),
  group: z.enum(PEOPLE_GROUPS).optional(),
  /** `<column>:<rule>`, with commas between them (`peopleFilters`): `role:editor,active:over90d,tries:none,cost:10+`. */
  where: z.string().max(600).optional(),
  sort: z.enum(['name', ...PEOPLE_COLUMNS]).default('name'),
  down: z.stringbool().default(false),
  /** Names of columns with commas between them. Left out: the usual ones. */
  columns: z.string().max(400).optional(),
}
export const PeopleQuery = z.strictObject({ ...List, after: z.coerce.number().int().min(0).max(1_000_000).default(0) })
export type PeopleQuery = z.infer<typeof PeopleQuery>
export type PeopleRequest = z.input<typeof PeopleQuery>
export const PeopleFileQuery = z.strictObject({ ...List, separator: ForSpreadsheet })

export const PersonMonth = z.strictObject({
  /** `2026-12`. */
  month: z.string().regex(/^\d{4}-\d{2}$/),
  tries: Count,
  releases: Count,
  /** How often they saved. */
  changes: Count,
  answers: Count,
  tokens: Count,
  costUsd: Decimal,
  runs: Count,
})
export type PersonMonth = z.infer<typeof PersonMonth>
export const PersonOverTime = z.strictObject({
  person: PersonLine,
  daysSince: Day.nullable(),
  hasRuns: z.boolean(),
  /** The oldest first; the last one is not over. */
  months: z.array(PersonMonth).max(12),
  /** Those that the reader may see. */
  projects: z.array(z.strictObject({ id: Id, title: z.string(), lastOn: Day.nullable() })).max(PEOPLE_LIMITS.named),
  agents: z.array(z.strictObject({ projectId: Id.nullable(), project: z.string().nullable(), name: z.string() })).max(PEOPLE_LIMITS.named),
})
export type PersonOverTime = z.infer<typeof PersonOverTime>

export const PEOPLE_DOES = ['role', 'end', 'take_out', 'remind'] as const
export type PeopleDoes = (typeof PEOPLE_DOES)[number]
export const PeopleChange = z
  .strictObject({
    does: z.enum(PEOPLE_DOES),
    /** Each with the role that was shown: who has another one by now is left as they are. */
    people: z.array(z.strictObject({ id: Id, role: OrgRoleSchema })).min(1).max(PEOPLE_LIMITS.chosen),
    /** For `role`. */
    role: OrgRoleSchema.optional(),
    /** For `end`: the last day; null for none. */
    endsOn: Day.nullable().optional(),
    /** Only says what would follow. */
    look: z.boolean().default(false),
  })
  .refine((one) => (one.does === 'role') === (one.role !== undefined), { path: ['role'], message: 'belongs to a change of the role, and to nothing else' })
  .refine((one) => (one.does === 'end') === (one.endsOn !== undefined), { path: ['endsOn'], message: 'belongs to a change of the last day, and to nothing else' })
  .refine((one) => new Set(one.people.map(({ id }) => id)).size === one.people.length, { path: ['people'], message: 'names somebody twice' })
export type PeopleChange = z.input<typeof PeopleChange>

/** Why somebody was left as they are. */
export const PEOPLE_KEPT_WHY = ['same', 'changed', 'gone', 'yourself', 'owner', 'last_owner', 'too_much', 'owner_stays', 'account_deleted', 'invited', 'member', 'no_seat', 'too_many_emails', 'no_mail', 'not_allowed'] as const
export type PeopleKeptWhy = (typeof PEOPLE_KEPT_WHY)[number]
export const PeopleChanged = z.strictObject({
  /** In the order in which they were asked for. */
  people: z.array(z.strictObject({ id: Id, name: z.string().nullable(), done: z.boolean(), why: z.enum(PEOPLE_KEPT_WHY).nullable() })).max(PEOPLE_LIMITS.chosen),
  /** Of a look only: what those who are taken out leave behind, which then nobody looks after. Null: nobody is taken out. */
  leaves: z.strictObject({ agents: Count, sources: Count, documents: Count, tasks: Count }).nullable(),
})
export type PeopleChanged = z.infer<typeof PeopleChanged>

export const PeopleShown = z.strictObject({ shown: z.boolean() })

const ofOrg = z.strictObject({ orgId: Id })
const PATH = '/api/v1/orgs/:orgId/people'
const ADMINS = { auth: 'session_or_token', scope: 'org', scopes: ['members:write'] } as const

export const ORG_PEOPLE_ROUTES = {
  'orgs.people.list': defineRoute({ ...ADMINS, id: 'orgs.people.list', method: 'GET', path: PATH, params: ofOrg, query: PeopleQuery, response: PeoplePage }),
  'orgs.people.file': defineRoute({ ...ADMINS, id: 'orgs.people.file', method: 'GET', path: `${PATH}/file`, params: ofOrg, query: PeopleFileQuery, response: { kind: 'stream', contentTypes: ['text/csv'] } }),
  'orgs.people.get': defineRoute({ ...ADMINS, id: 'orgs.people.get', method: 'GET', path: `${PATH}/:userId`, params: z.strictObject({ orgId: Id, userId: Id }), response: PersonOverTime }),
  'orgs.people.change': defineRoute({ ...ADMINS, id: 'orgs.people.change', method: 'POST', path: `${PATH}/change`, params: ofOrg, body: PeopleChange, response: PeopleChanged, idempotency: 'supported' }),
  'orgs.people.setShown': defineRoute({ auth: 'session', scope: 'org', id: 'orgs.people.setShown', method: 'PUT', path: `${PATH}/shown`, params: ofOrg, body: PeopleShown, response: PeopleShown }),
} as const

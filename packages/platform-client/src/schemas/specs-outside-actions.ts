/**
 * NXT-1: one list of what to do in all connected systems, with an approval before anything is written
 * (docs/specs/outside-actions.md; service: `apps/platform-api/src/specs/outside-actions`). Below `/orgs/:orgId/spec-projects/:projectId/outside-actions`:
 *
 * GET    /                             specs.outsideActions.lists      specs.document.read: the lists, the newest first
 * POST   /                             specs.outsideActions.look       specs.workItem.write: an agent looks what follows from a meeting, a finished run, a decision or a question (201)
 * GET    /:listId                      specs.outsideActions.get        specs.document.read: one with its entries
 * POST   /:listId/leave-out            specs.outsideActions.leaveOut   specs.workItem.write: entries that nobody wants, or that somebody wants after all
 * POST   /:listId/approve              specs.outsideActions.approve    specs.workItem.write: a yes to exactly this version of each entry; they are done with the person's own account
 * PUT    /:listId/entries/:entryId     specs.outsideActions.change     specs.workItem.write: other words for one entry
 * POST   /:listId/entries/:entryId/again      specs.outsideActions.again     specs.workItem.write: one that was not done, or of which nobody knows, waits for a yes again
 * POST   /:listId/entries/:entryId/back       specs.outsideActions.back      specs.workItem.write: what stood there before is put back
 *
 * Below `/orgs/:orgId`:
 *
 * GET    /outside-action-kinds         specs.outsideActionKinds.get    org.read: what the organisation allows
 * PUT    /outside-action-kinds         specs.outsideActionKinds.set    knowledge.connect
 * GET    /outside-action-accounts      specs.outsideActionAccounts.list      the person's own accounts in the connected systems
 * PUT    /outside-action-accounts/:connectionId   specs.outsideActionAccounts.set      asks there whose token it is, and keeps it
 * DELETE /outside-action-accounts/:connectionId   specs.outsideActionAccounts.remove
 *
 * All of them take a browser's session and no token: only a person says yes. 409 `conflict` has `details.reason`, one of `OUTSIDE_ACTION_REFUSALS`;
 * `details.entries` names the entries that were changed since they were shown.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { ConfluenceCloudCredential, KNOWLEDGE_CONNECTION_KINDS, type KnowledgeConnectionKind } from './knowledge-connections.ts'

export const OUTSIDE_ACTION_LIMITS = {
  /** Entries of one list, and those that an agent may put there at once. */
  entries: 1_000,
  found: 40,
  /** Entries that one press approves. */
  together: 50,
  listed: 50,
  titleChars: 255,
  textChars: 20_000,
  askChars: 2_000,
  /** A yes counts for so long. What was not begun by then waits again. */
  yesMinutes: 15,
  /** From this age on an entry is marked as old and not ticked. */
  oldDays: 14,
} as const
const L = OUTSIDE_ACTION_LIMITS

export const OUTSIDE_ACTION_KINDS = ['ticket_create', 'ticket_change', 'ticket_comment', 'page_change', 'feedback_answer'] as const
export type OutsideActionKind = (typeof OUTSIDE_ACTION_KINDS)[number]
/** What can be put back as it was. */
export const OUTSIDE_ACTION_KINDS_BACK = ['ticket_change', 'page_change'] as const satisfies readonly OutsideActionKind[]
/**
 * What a person's own token needs in each system for all that can be approved, as the system calls it. In a Data Center a personal
 * access token has the rights of its account.
 */
export const OUTSIDE_ACTION_RIGHTS = {
  jira_cloud: ['read:jira-work', 'write:jira-work', 'read:jira-user'],
  jira_datacenter: [],
  azure_devops: ['vso.project', 'vso.work_write'],
  github_issues: ['Metadata: Read-only', 'Issues: Read and write'],
  gitlab_issues: ['api'],
  confluence_cloud: ['read:page:confluence', 'write:page:confluence', 'read:content-details:confluence'],
  confluence_datacenter: [],
} as const satisfies Partial<Record<KnowledgeConnectionKind, readonly string[]>>
export const OUTSIDE_LIST_FROM = ['meeting', 'run', 'decision', 'question'] as const
export type OutsideListFrom = (typeof OUTSIDE_LIST_FROM)[number]
export const OUTSIDE_LIST_STATES = ['looking', 'ready', 'failed'] as const
export type OutsideListState = (typeof OUTSIDE_LIST_STATES)[number]
export const OUTSIDE_ACTION_STATES = [
  'waiting',
  'left_out',
  /** Somebody said yes, and it is done in a moment. */
  'approved',
  'doing',
  'done',
  /** It was not done, and `reason` says why. */
  'failed',
  /** The other system did not answer. The program looks there whether it was done, and never does it again by itself. */
  'unsure',
  'going_back',
  'back',
] as const
export type OutsideActionState = (typeof OUTSIDE_ACTION_STATES)[number]
/** Why an entry is as it is. */
export const OUTSIDE_ACTION_REASONS = [
  /** It is another one there than when the entry was written: what it says now is shown, and somebody says yes again. */
  'changed_there',
  'gone_there',
  /** The words that the entry changes stand there twice, or no more, or have a form in the middle. */
  'passage_gone',
  'passage_formatted',
  'title_taken',
  /** The other system said no; `words` has its sentence. */
  'refused_there',
  'no_right_there',
  'account_ended',
  'no_account',
  'connection_gone',
  'connection_paused',
  'not_reached',
  'not_allowed',
  'turned_off',
  'no_right_here',
  /** Nobody could do it within the minutes for which a yes counts. */
  'too_late',
  'person_gone',
  /** The other system did not answer, and it is not there, or not yet. */
  'not_found_there',
  'looking_there',
  /** Somebody changed it there since: nothing was put back. */
  'changed_since',
] as const
export type OutsideActionReason = (typeof OUTSIDE_ACTION_REASONS)[number]
export const OUTSIDE_ACTION_ALLOWED = ['change', 'approve', 'leave_out', 'bring_back', 'again', 'back'] as const
export type OutsideActionAllowed = (typeof OUTSIDE_ACTION_ALLOWED)[number]
/** Why nobody, or this person, cannot say yes to an entry now. */
export const OUTSIDE_ACTION_HINDRANCES = ['kind_not_allowed', 'no_account', 'account_ended', 'connection_gone', 'connection_paused', 'no_right_here'] as const
export type OutsideActionHindrance = (typeof OUTSIDE_ACTION_HINDRANCES)[number]
/** What the words of an entry rest on. The last three are another system's: nobody here said them. */
export const OUTSIDE_SOURCES = ['meeting', 'run', 'decision', 'question', 'ticket', 'page', 'feedback'] as const
export type OutsideSource = (typeof OUTSIDE_SOURCES)[number]

export const OUTSIDE_ACTION_REFUSALS = ['changed_meanwhile', 'entry_state', 'not_allowed', 'hindered', 'list_full', 'looking', 'nothing_to_look_at', 'not_yours'] as const
export type OutsideActionRefusal = (typeof OUTSIDE_ACTION_REFUSALS)[number]
/** What `specs.outside_actions.changed` says happened. */
export const OUTSIDE_ACTION_EVENTS = ['looked', 'found', 'changed', 'approved', 'left_out', 'done', 'not_done', 'back'] as const
export type OutsideActionEvent = (typeof OUTSIDE_ACTION_EVENTS)[number]

const Count = z.int().min(0)
const Person = z.object({ id: Id, name: z.string() }).nullable()
const Status = z.object({ id: z.string(), name: z.string() })

/** Exactly what is sent, letter for letter. What a kind has no use for is null. */
export const OutsideContent = z.object({
  title: z.string().nullable(),
  text: z.string().nullable(),
  /** `ticket_change`: the status that it gets. */
  status: Status.nullable(),
  /** `page_change`: the words that go, and those behind which the new ones stand. */
  was: z.string().nullable(),
  after: z.string().nullable(),
})
export type OutsideContent = z.output<typeof OutsideContent>

export const OutsideTarget = z.object({
  /** What is written to: a project that gets a ticket, a ticket, a page, or a message of Feedback. */
  what: z.enum(['project', 'ticket', 'page', 'feedback']),
  /** `SHOP-12`, `FB-7`; of a project its key. */
  key: z.string().nullable(),
  name: z.string(),
  /** The project of a ticket, the space of a page, the person who wrote a message. */
  place: z.string().nullable(),
  /** `ticket_create`: what kind of ticket. */
  type: z.string().nullable(),
  url: z.string().nullable(),
  /** Of a message of Feedback. */
  itemId: Id.nullable(),
})
export type OutsideTarget = z.output<typeof OutsideTarget>

export const OutsideAction = z.object({
  id: Id,
  kind: z.enum(OUTSIDE_ACTION_KINDS),
  /** `Jira`, `Confluence`, `Feedback`. */
  system: z.string(),
  connectionId: Id.nullable(),
  target: OutsideTarget,
  /** `ticket_create`: the project and the kind of ticket by their ids, to choose others. */
  choice: z.object({ trackerId: Id, typeId: z.string() }).nullable(),
  content: OutsideContent,
  /** What stands there, as it was last read: the title, text and status that `content` changes. */
  there: OutsideContent.nullable(),
  short: z.string(),
  why: z.string(),
  /** The words it rests on, and where they stand. */
  source: z.object({
    from: z.enum(OUTSIDE_SOURCES),
    name: z.string(),
    quote: z.string().nullable(),
    /** Of a recording. */
    second: Count.nullable(),
    heading: z.string().nullable(),
    fileId: Id.nullable(),
    url: z.string().nullable(),
  }),
  /** What happens when nobody does it. */
  ifNothing: z.string().nullable(),
  /** The words it rests on are another system's: nobody here said them. */
  askedThere: z.boolean(),
  /** Names in the text that the other system tells about it, such as `@olaf`. */
  tells: z.array(z.string()),
  state: z.enum(OUTSIDE_ACTION_STATES),
  reason: z.enum(OUTSIDE_ACTION_REASONS).nullable(),
  /** The other system's own words. */
  words: z.string().nullable(),
  version: z.int().min(1),
  /** Of exactly what is shown here: a yes sends it back. */
  digest: z.string(),
  isOld: z.boolean(),
  canGoBack: z.boolean(),
  hindrance: z.enum(OUTSIDE_ACTION_HINDRANCES).nullable(),
  /** The name of the account over there: of the person who asks, or once somebody said yes theirs. */
  account: z.string().nullable(),
  changedBy: Person,
  approvedBy: Person,
  approvedAt: Timestamp.nullable(),
  doneAt: Timestamp.nullable(),
  result: z.object({ key: z.string().nullable(), url: z.string().nullable(), isAsSeen: z.boolean().nullable() }).nullable(),
  backBy: Person,
  backAt: Timestamp.nullable(),
  createdAt: Timestamp,
  allowed: z.array(z.enum(OUTSIDE_ACTION_ALLOWED)),
})
export type OutsideAction = z.output<typeof OutsideAction>

export const OutsideListSummary = z.object({
  id: Id,
  from: z.enum(OUTSIDE_LIST_FROM),
  title: z.string(),
  ask: z.string().nullable(),
  /** The meeting, the run with its work item, or the decision, to open. */
  fileId: Id.nullable(),
  run: z.object({ id: Id, itemKey: z.string() }).nullable(),
  point: z.object({ id: Id, number: z.int() }).nullable(),
  state: z.enum(OUTSIDE_LIST_STATES),
  /** Why no agent looked, a code: `agent_not_ready`, `cost_limit`, `no_verdict`. */
  problem: z.string().nullable(),
  askedBy: Person,
  createdAt: Timestamp,
  counts: z.object({ entries: Count, waiting: Count, working: Count, done: Count, notDone: Count, leftOut: Count }),
})
export type OutsideListSummary = z.output<typeof OutsideListSummary>

export const OutsideList = OutsideListSummary.extend({
  entries: z.array(OutsideAction),
  /** What follows and cannot be done from here: a person does it. */
  rest: z.array(z.object({ words: z.string(), why: z.string() })),
  /** The projects and kinds of tickets that a new ticket can go to. */
  projects: z.array(z.object({ trackerId: Id, key: z.string(), name: z.string(), system: z.string(), types: z.array(z.object({ id: z.string(), name: z.string() })) })),
  /** Kinds that the organisation allows. */
  kinds: z.array(z.enum(OUTSIDE_ACTION_KINDS)),
  canLook: z.boolean(),
})
export type OutsideList = z.output<typeof OutsideList>
export const OutsideLists = z.object({ lists: z.array(OutsideListSummary), more: z.boolean(), kinds: z.array(z.enum(OUTSIDE_ACTION_KINDS)), canLook: z.boolean(), canAllow: z.boolean() })
export type OutsideLists = z.output<typeof OutsideLists>

export const OutsideListsQuery = z.strictObject({ before: Id.optional() })
export type OutsideListsQuery = z.input<typeof OutsideListsQuery>
const Words = (max: number) => z.string().max(max).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
const Filled = (max: number) => Words(max).refine((s) => s.trim() !== '', { message: 'must not be empty' })
export const OutsideLookBody = z.discriminatedUnion('from', [
  z.strictObject({ from: z.literal('meeting'), fileId: Id }),
  z.strictObject({ from: z.literal('run'), runId: Id }),
  z.strictObject({ from: z.literal('decision'), pointId: Id }),
  z.strictObject({ from: z.literal('question'), ask: Filled(L.askChars) }),
])
export type OutsideLookBody = z.input<typeof OutsideLookBody>
/** `version`: the one that was shown. What a kind has no use for answers 400. */
export const OutsideChangeBody = z.strictObject({
  version: z.int().min(1),
  title: Filled(L.titleChars).optional(),
  text: Filled(L.textChars).optional(),
  trackerId: Id.optional(),
  typeId: z.string().min(1).max(100).optional(),
})
export type OutsideChangeBody = z.input<typeof OutsideChangeBody>
export const OutsideApproveBody = z.strictObject({
  entries: z
    .array(z.strictObject({ id: Id, version: z.int().min(1), digest: z.string().regex(/^[0-9a-f]{64}$/) }))
    .min(1)
    .max(L.together)
    .refine((entries) => new Set(entries.map((e) => e.id)).size === entries.length, { message: 'must name each entry once' }),
})
export type OutsideApproveBody = z.input<typeof OutsideApproveBody>
export const OutsideLeaveOutBody = z.strictObject({ entryIds: z.array(Id).min(1).max(L.entries), out: z.boolean() })
export type OutsideLeaveOutBody = z.input<typeof OutsideLeaveOutBody>

export const OutsideActionKinds = z.object({ kinds: z.array(z.object({ kind: z.enum(OUTSIDE_ACTION_KINDS), isAllowed: z.boolean(), allowedBy: Person, allowedAt: Timestamp.nullable() })), canChange: z.boolean() })
export type OutsideActionKinds = z.output<typeof OutsideActionKinds>
/** `was`: the kinds that were allowed when the person looked. Only what they changed of them changes, so that two people who switch one each keep both. */
export const OutsideActionKindsBody = z.strictObject({
  kinds: z.array(z.enum(OUTSIDE_ACTION_KINDS)).max(OUTSIDE_ACTION_KINDS.length),
  was: z.array(z.enum(OUTSIDE_ACTION_KINDS)).max(OUTSIDE_ACTION_KINDS.length).optional(),
})
export type OutsideActionKindsBody = z.input<typeof OutsideActionKindsBody>

export const OutsideActionAccount = z.object({
  connectionId: Id,
  /** The connection's name here, and what it is. */
  name: z.string(),
  kind: z.enum(KNOWLEDGE_CONNECTION_KINDS),
  address: z.string().nullable(),
  /** `needed`: none was given. `ended`: the other system does not take it any more. */
  state: z.enum(['needed', 'valid', 'ended']),
  account: z.string().nullable(),
  expiresAt: Timestamp.nullable(),
  addedAt: Timestamp.nullable(),
})
export type OutsideActionAccount = z.output<typeof OutsideActionAccount>
export const OutsideActionAccounts = z.object({ accounts: z.array(OutsideActionAccount) })
export type OutsideActionAccounts = z.output<typeof OutsideActionAccounts>
export const OutsideActionAccountBody = z.strictObject({ credential: ConfluenceCloudCredential, expiresAt: Timestamp.nullable().optional() })
export type OutsideActionAccountBody = z.input<typeof OutsideActionAccountBody>

const LISTS = '/api/v1/orgs/:orgId/spec-projects/:projectId/outside-actions'
const LIST = `${LISTS}/:listId`
const ENTRY = `${LIST}/entries/:entryId`
const KINDS = '/api/v1/orgs/:orgId/outside-action-kinds'
const ACCOUNTS = '/api/v1/orgs/:orgId/outside-action-accounts'
const OrgParams = z.strictObject({ orgId: Id })
const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const ListParams = z.strictObject({ orgId: Id, projectId: Id, listId: Id })
const EntryParams = z.strictObject({ orgId: Id, projectId: Id, listId: Id, entryId: Id })
const AccountParams = z.strictObject({ orgId: Id, connectionId: Id })
const session = { auth: 'session', scope: 'org' } as const

export const SPECS_OUTSIDE_ACTION_ROUTES = {
  'specs.outsideActions.lists': defineRoute({ id: 'specs.outsideActions.lists', method: 'GET', path: LISTS, params: ProjectParams, query: OutsideListsQuery, response: OutsideLists, ...session }),
  'specs.outsideActions.look': defineRoute({ id: 'specs.outsideActions.look', method: 'POST', path: LISTS, params: ProjectParams, body: OutsideLookBody, response: OutsideList, status: 201, idempotency: 'supported', ...session }),
  'specs.outsideActions.get': defineRoute({ id: 'specs.outsideActions.get', method: 'GET', path: LIST, params: ListParams, response: OutsideList, ...session }),
  'specs.outsideActions.leaveOut': defineRoute({ id: 'specs.outsideActions.leaveOut', method: 'POST', path: `${LIST}/leave-out`, params: ListParams, body: OutsideLeaveOutBody, response: OutsideList, ...session }),
  'specs.outsideActions.approve': defineRoute({ id: 'specs.outsideActions.approve', method: 'POST', path: `${LIST}/approve`, params: ListParams, body: OutsideApproveBody, response: OutsideList, ...session }),
  'specs.outsideActions.change': defineRoute({ id: 'specs.outsideActions.change', method: 'PUT', path: ENTRY, params: EntryParams, body: OutsideChangeBody, response: OutsideAction, ...session }),
  'specs.outsideActions.again': defineRoute({ id: 'specs.outsideActions.again', method: 'POST', path: `${ENTRY}/again`, params: EntryParams, response: OutsideAction, ...session }),
  'specs.outsideActions.back': defineRoute({ id: 'specs.outsideActions.back', method: 'POST', path: `${ENTRY}/back`, params: EntryParams, response: OutsideAction, ...session }),
  'specs.outsideActionKinds.get': defineRoute({ id: 'specs.outsideActionKinds.get', method: 'GET', path: KINDS, params: OrgParams, response: OutsideActionKinds, ...session }),
  'specs.outsideActionKinds.set': defineRoute({ id: 'specs.outsideActionKinds.set', method: 'PUT', path: KINDS, params: OrgParams, body: OutsideActionKindsBody, response: OutsideActionKinds, ...session }),
  'specs.outsideActionAccounts.list': defineRoute({ id: 'specs.outsideActionAccounts.list', method: 'GET', path: ACCOUNTS, params: OrgParams, response: OutsideActionAccounts, ...session }),
  'specs.outsideActionAccounts.set': defineRoute({ id: 'specs.outsideActionAccounts.set', method: 'PUT', path: `${ACCOUNTS}/:connectionId`, params: AccountParams, body: OutsideActionAccountBody, response: OutsideActionAccount, ...session }),
  'specs.outsideActionAccounts.remove': defineRoute({ id: 'specs.outsideActionAccounts.remove', method: 'DELETE', path: `${ACCOUNTS}/:connectionId`, params: AccountParams, response: OutsideActionAccounts, ...session }),
} as const

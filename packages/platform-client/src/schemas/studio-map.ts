/**
 * The review of a project's business map (ONT-6, docs/agents/map-review.md): the objects, links, reads, rules and actions that a machine
 * or a person wrote, and what the person who is responsible decides about each of them.
 *
 * What an entry says stands in its file of the package. A decision writes that file in a new version of the project. Drafts of a machine
 * wait outside the package until somebody approves them.
 *
 * A rule whose table has variants for a region, a customer or a plan (STP-2) is one entry with the basis of the table, and each variant is one of
 * its own: `variant`, with the id `<rule>.<variant>`. They stand in one file. Whoever the approved basis names for a variant approves this one, also
 * without the right to approve anything else.
 *
 * Every decision names the content that the person saw (`seen`, its digest) and the `revision` of the entry. When one of them is not what
 * is there now, the answer is 409 `conflict` with `StudioMapConflict` as its details, and nothing changes.
 *
 * Under /api/v1/orgs/:orgId/studio/projects/:projectId/map:
 *
 * GET    /                              studio.map.list       studio.project.view
 * PATCH  /                              studio.map.settings   studio.entry.approve
 * GET    /reviewers                     studio.map.reviewers  studio.project.view
 * GET    /entries/:kind/:entryId        studio.map.get        studio.project.view
 * GET    /entries/:kind/:entryId/history studio.map.history   studio.project.view   the decisions before one of them
 * POST   /entries/:kind/:entryId        studio.map.decide     studio.project.view   and studio.entry.approve, or for a variant its owner
 * POST   /approvals                     studio.map.approve    studio.project.view   the same, for each of them
 * POST   /drafts                        studio.map.drafts     studio.package.edit
 * POST   /drafts/compare                studio.map.compare    studio.package.edit    what `/drafts` would do; it changes nothing (CNX-12)
 * GET    /source                        studio.map.source     studio.project.view    the entries of one service (CNX-12)
 * POST   /service-file                  studio.map.serviceFile studio.package.edit   reads the file of a service at an address (CNX-12)
 * POST   /checks                        studio.map.checks     studio.package.edit
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, isFlatEnough, NAME_CURSOR_CHARS, noBidiControls, Timestamp, TOO_DEEP_MESSAGE } from './common.ts'
import { STUDIO_PACKAGE_WORK, STUDIO_PROJECT_LIMITS, StudioPerson } from './studio-projects.ts'
import { studioPeople, studioRead, studioWrite } from './studio-rights.ts'
import { TimeZone } from './workspaces.ts'

export const STUDIO_MAP_LIMITS = {
  /** Entries of the map of one project, with those that wait outside the package. Those that somebody took out do not count. */
  entries: 20_000,
  /** Entries on one page of the list. */
  page: 100,
  /** What one import of drafts may have. */
  draftBytes: 32 * 1024 * 1024,
  /** Bytes of one entry. */
  entryBytes: 4 * 1024 * 1024,
  /** Characters of a reason or a note, as `PACKAGE_LIMITS.reason`. */
  note: 1_000,
  /** So many approvals of one person within so many seconds are marked. */
  fastApprovals: 50,
  fastSeconds: 120,
  /** Entries that one click may approve together. */
  together: 50,
  /** Guesses, questions and warnings of one entry. */
  points: 200,
  /** Checks of one entry, and characters of what one of them says. */
  checks: 20,
  checkNote: 2_000,
  /** Decisions of the past in the answer about one entry. */
  history: 50,
  /** What is wrong with an entry, and what changed in it, in one answer. */
  problems: 100,
  changes: 500,
  /** The file of a service that is read at an address, and how long its host may take. A larger one can be chosen as a file. */
  serviceFileBytes: 10 * 1024 * 1024,
  serviceFileSeconds: 20,
} as const
const L = STUDIO_MAP_LIMITS

/** Each of these has a file of its own in the package. */
export const STUDIO_MAP_FILE_KINDS = ['action', 'rule', 'number', 'example', 'link', 'read', 'object', 'thing', 'word', 'match'] as const
/** `variant`: what is different in a decision table for some regions, customers or plans. It stands in the file of its rule. */
export const STUDIO_MAP_KINDS = [...STUDIO_MAP_FILE_KINDS, 'variant'] as const
export type StudioMapKind = (typeof STUDIO_MAP_KINDS)[number]
/** The four states of an entry, and `removed` for one that a person took out. */
export const STUDIO_MAP_STATES = ['draft', 'tested', 'approved', 'outdated', 'removed'] as const
export type StudioMapState = (typeof STUDIO_MAP_STATES)[number]
export const STUDIO_MAP_RISKS = ['high', 'middle', 'low'] as const
export type StudioMapRisk = (typeof STUDIO_MAP_RISKS)[number]
/** Why an entry is never decided together with others: it changes something in another system, it is a rule or a number about money, it says who sees which rows, a machine guessed. */
export const STUDIO_MAP_ALONE = ['action', 'money', 'access', 'guess'] as const
export type StudioMapAlone = (typeof STUDIO_MAP_ALONE)[number]

const Count = z.number().int().min(0)
/** `refund`, and `refund.austria` for a variant of its table. */
const EntryId = z.string().min(1).max(129)
const Digest = z.string().regex(/^sha256:[0-9a-f]{64}$/)
const Revision = z.number().int().min(1)
const Version = z.number().int().min(1).max(STUDIO_PROJECT_LIMITS.versionNumber)

export const StudioMapKey = z.strictObject({ kind: z.enum(STUDIO_MAP_KINDS), id: EntryId })
export type StudioMapKey = z.infer<typeof StudioMapKey>

/** One entry as the list shows it. */
export const StudioMapItem = StudioMapKey.extend({
  title: z.string(),
  state: z.enum(STUDIO_MAP_STATES),
  risk: z.enum(STUDIO_MAP_RISKS),
  alone: z.enum(STUDIO_MAP_ALONE).nullable(),
  /** `role:finance-lead` or `person:mia@acme.test`. Null: nobody is responsible yet. */
  owner: z.string().nullable(),
  /** `database orders`, `document refund-policy.pdf`: the kind of the source and which one. */
  sources: z.array(z.string()),
  /** False: a draft that waits outside the package. */
  inPackage: z.boolean(),
  revision: Revision,
  digest: Digest.nullable(),
  updatedAt: Timestamp,
})
export type StudioMapItem = z.infer<typeof StudioMapItem>

const facet = <T extends z.ZodType>(value: T) => z.array(z.strictObject({ value, count: Count }))

export const StudioMapQuery = z.strictObject({
  /** `open`: everything that waits for a decision, which is the drafts, the tested ones and the outdated ones. */
  state: z.enum(['open', ...STUDIO_MAP_STATES, 'all']).default('open'),
  kind: z.enum(STUDIO_MAP_KINDS).optional(),
  risk: z.enum(STUDIO_MAP_RISKS).optional(),
  /** `none`: entries without an owner. */
  owner: z.string().min(1).max(300).optional(),
  source: z.string().min(1).max(1_100).optional(),
  /** Words of the title or the id. */
  search: z.string().trim().max(200).default(''),
  /** `next` of the page before. */
  after: z.string().min(1).max(NAME_CURSOR_CHARS).optional(),
  limit: z.coerce.number().int().min(1).max(L.page).default(50),
})
export type StudioMapQuery = z.input<typeof StudioMapQuery>

export const StudioMapList = z.strictObject({
  /** The version of the project that the map shows. */
  version: Version,
  entries: z.array(StudioMapItem).max(L.page),
  /** Where the next page begins, or null after the last one. */
  next: z.string().nullable(),
  /** Entries that the filters leave. */
  total: Count,
  /** How many there are of each, over the whole map. */
  states: z.record(z.enum(STUDIO_MAP_STATES), Count),
  /** How many there are of each in the chosen state, for the other filters. The 50 most frequent owners and sources. */
  facets: z.strictObject({
    kinds: facet(z.enum(STUDIO_MAP_KINDS)),
    risks: facet(z.enum(STUDIO_MAP_RISKS)),
    owners: facet(z.string().nullable()),
    sources: facet(z.string()),
  }),
  settings: z.strictObject({
    /** How many people have to approve an action that cannot be taken back. */
    peopleForFinal: z.number().int().min(1).max(3),
    /** How many people of the organisation have the right to approve. */
    approvers: Count,
  }),
  /** Whether the caller may decide. */
  mayDecide: z.boolean(),
  /** Open entries that the caller has approved as they are, and that wait for somebody else now (#2087). The riskiest first, in the order of the list. */
  approvedByYou: z.strictObject({ total: Count, keys: z.array(StudioMapKey).max(L.page) }),
})
export type StudioMapList = z.infer<typeof StudioMapList>

/** What a program counted for a guess: numbers, and keys that somebody made up in the shape of the real ones. */
export const StudioMapEvidence = z.strictObject({
  /** How sure it is, from 0 to 1. */
  sure: z.number().min(0).max(1).optional(),
  /** Of so many keys, so many have a partner. */
  keys: z.strictObject({ found: z.number().int().min(0), of: z.number().int().min(1) }).optional(),
  /** Here, on the other side, and what both become. None of these keys is there. */
  examples: z.array(z.strictObject({ here: z.string().max(300), there: z.string().max(300), common: z.string().max(300) })).max(3).optional(),
})
export type StudioMapEvidence = z.infer<typeof StudioMapEvidence>

/** What a machine could not know: a guess with its reason, a question that only a person can answer, or a warning. */
export const StudioMapPoint = z.strictObject({
  kind: z.enum(['guess', 'question', 'warning']),
  code: z.string(),
  field: z.string().optional(),
  risk: z.enum(STUDIO_MAP_RISKS),
  text: z.string(),
  value: z.unknown().optional(),
  reason: z.string().optional(),
  evidence: StudioMapEvidence.optional(),
})
export type StudioMapPoint = z.infer<typeof StudioMapPoint>

/** One field that is different. A missing side was not there. */
export const StudioMapChange = z.strictObject({ path: z.array(z.string()), before: z.unknown().optional(), after: z.unknown().optional() })
export type StudioMapChange = z.infer<typeof StudioMapChange>

/** What is missing or wrong in an entry: the field, and a sentence. */
/** `at`: the place in the text of the field where it goes wrong, counted from 1, when the mistake is at one. */
export const StudioMapProblem = z.strictObject({ path: z.array(z.string()), message: z.string(), at: z.number().int().positive().optional() })
export type StudioMapProblem = z.infer<typeof StudioMapProblem>

/**
 * Whether the caller can open the document of a source. `closed`: it was deleted, or the caller may not read it; which of the two is not
 * said. `not_kept`: this project only knows its name.
 */
export const STUDIO_MAP_SOURCE_ACCESS = ['open', 'closed', 'not_kept'] as const
export const StudioMapSource = z.strictObject({
  kind: z.string(),
  ref: z.string(),
  place: z.string().nullable(),
  /** The words of the source. Null when there are none, and when `access` is `closed`. */
  quote: z.string().nullable(),
  access: z.enum(STUDIO_MAP_SOURCE_ACCESS),
  /** The file in Knowledge, when the caller can open it. */
  file: Id.nullable(),
  /** The place of these words in the text of that file, for its address. Absent when nobody has kept it. */
  passage: Id.optional(),
  readAt: z.string().nullable(),
  /** How it was found: `key`, `match` with the share in percent, `description`, `model` with its name, or `person`. */
  foundBy: z.strictObject({ method: z.string(), share: z.number().nullable(), model: z.string().nullable() }).nullable(),
})
export type StudioMapSource = z.infer<typeof StudioMapSource>

export const STUDIO_MAP_DECISIONS = ['approve', 'reject', 'change', 'give', 'take', 'turn_down', 'bring_back', 'stop'] as const
export type StudioMapDecisionKind = (typeof STUDIO_MAP_DECISIONS)[number]

export const StudioMapDecision = z.strictObject({
  id: Id,
  decision: z.enum(STUDIO_MAP_DECISIONS),
  /** Null for a person whose account was deleted. */
  person: StudioPerson.nullable(),
  at: Timestamp,
  note: z.string(),
  digest: Digest.nullable(),
  version: Version.nullable(),
})
export type StudioMapDecision = z.infer<typeof StudioMapDecision>

/** Why the caller cannot approve this entry as it is. The page has a sentence for each. */
export const STUDIO_MAP_BLOCKS = [
  /** The role of the caller may not approve. */
  'no_right',
  /** The entry belongs to one other person. */
  'other_owner',
  /** The person that it belongs to is not in the organisation any more, or may not approve. */
  'owner_left',
  'owner_may_not',
  'no_owner',
  'no_source',
  /** Something is missing or wrong in it (`problems`). */
  'not_complete',
  /** Its last day is over. */
  'last_day_is_over',
  /** A variant whose rule is not in the package yet, or whose owner may approve only what the approved rule gives them, and it does not do so yet. */
  'rule_first',
  /** The caller has approved it already, and somebody else has to as well. */
  'you_did',
  /** It is approved, or taken out. */
  'nothing_to_approve',
] as const
export type StudioMapBlock = (typeof STUDIO_MAP_BLOCKS)[number]

export const STUDIO_MAP_DECIDES = ['all', 'variant', 'nothing'] as const
export type StudioMapDecides = (typeof STUDIO_MAP_DECIDES)[number]

export const StudioMapEntry = StudioMapItem.extend({
  /** What the entry says, field by field, without `source`, `state` and `approved`. */
  content: z.record(z.string(), z.unknown()),
  origins: z.array(StudioMapSource),
  /** The file in the package, or where it will be. */
  file: z.string(),
  /** The entries that this one names, such as the two objects of a link. `state` is null for one that the map does not have. */
  names: z.array(StudioMapKey.extend({ title: z.string().nullable(), state: z.enum(STUDIO_MAP_STATES).nullable() })),
  open: z.array(StudioMapPoint),
  /** What keeps the entry from being complete: the field, and a sentence. */
  problems: z.array(StudioMapProblem).max(L.problems),
  /** What the automatic checks said about this content. Null: nothing checked it. */
  checks: z.strictObject({ at: Timestamp, results: z.array(z.strictObject({ name: z.string(), outcome: z.enum(['passed', 'failed', 'not_run']), note: z.string().nullable() })) }).nullable(),
  outdated: z.strictObject({ at: Timestamp, reason: z.string() }).nullable(),
  /** The approval that agents work with: of this content, or of the one before it, with what changed since. `others`: who approved it before `by` did, where one person was not enough. */
  approved: z.strictObject({ by: StudioPerson.nullable(), others: z.array(StudioPerson.nullable()).max(L.history), at: Timestamp, tested: z.boolean(), note: z.string().nullable(), changes: z.array(StudioMapChange).max(L.changes) }).nullable(),
  /** The file says that somebody approved it, but nobody did so here. */
  approvalNotKnown: z.boolean(),
  /** What a machine found since a person changed or approved the entry. */
  proposals: z.array(z.strictObject({ digest: Digest, at: Timestamp, changes: z.array(StudioMapChange).max(L.changes), open: z.array(StudioMapPoint) })),
  /** Who has approved this content so far, and how many have to. */
  approvals: z.strictObject({ needed: z.number().int().min(1).max(3), given: z.array(z.strictObject({ person: StudioPerson.nullable(), at: Timestamp })) }),
  /** The person that `owner` names, when it names one. */
  ownerPerson: StudioPerson.nullable(),
  /** Why the caller cannot approve it; empty when they can. */
  blocks: z.array(z.enum(STUDIO_MAP_BLOCKS)),
  /** What a rejection does: `back` goes back to the approved content, `out` takes the entry out. */
  rejectMeans: z.enum(['back', 'out']),
  /** What the caller may decide: everything; about this variant alone, because the approved rule names them as its owner; or nothing. */
  decides: z.enum(STUDIO_MAP_DECIDES),
  /** Of a variant: what its rule says now, to see what is different. Null for every other entry, and when the rule is not there. */
  rule: z.record(z.string(), z.unknown()).nullable(),
  /** What was decided about it, the last decision first. */
  history: z.array(StudioMapDecision).max(L.history),
  /** There are older decisions: `studio.map.history` has them. */
  olderHistory: z.boolean(),
})
export type StudioMapEntry = z.infer<typeof StudioMapEntry>

export const StudioMapHistory = z.strictObject({
  /** Decisions before the one that was asked for, the last one first. */
  decisions: z.array(StudioMapDecision).max(L.history),
  /** There are older ones. */
  more: z.boolean(),
})
export type StudioMapHistory = z.infer<typeof StudioMapHistory>

const note = z.string().trim().max(L.note).refine(noBidiControls, BIDI_CONTROLS_MESSAGE)
const seen = { seen: Digest, revision: Revision }

export const StudioMapDecide = z.discriminatedUnion('decision', [
  z.strictObject({ decision: z.literal('approve'), ...seen, note: note.default('') }),
  /** `means`: what the page said that this does (`rejectMeans`). */
  z.strictObject({ decision: z.literal('reject'), revision: Revision, note: note.min(1), means: z.enum(['back', 'out']) }),
  /** The whole content, as `StudioMapEntry.content` has it. The source stays. */
  z.strictObject({ decision: z.literal('change'), revision: Revision, content: z.record(z.string().max(200), z.unknown()).refine(isFlatEnough, TOO_DEEP_MESSAGE), note: note.default('') }),
  z.strictObject({ decision: z.literal('give'), revision: Revision, owner: z.string().min(1).max(300), note: note.default('') }),
  /** Takes what a machine found (`proposals`), or turns it down. */
  z.strictObject({ decision: z.literal('take'), revision: Revision, proposal: Digest }),
  z.strictObject({ decision: z.literal('turn_down'), revision: Revision, proposal: Digest, note: note.default('') }),
  /** An entry that somebody took out is a draft again. */
  z.strictObject({ decision: z.literal('bring_back'), revision: Revision }),
  /** Takes an approval back: agents stop using the entry with the next release. */
  z.strictObject({ decision: z.literal('stop'), revision: Revision, note: note.min(1) }),
])
export type StudioMapDecide = z.input<typeof StudioMapDecide>

export const StudioMapDecided = z.strictObject({
  entry: StudioMapEntry,
  /** The version that this decision made, or null when the package is the same. */
  version: Version.nullable(),
})
export type StudioMapDecided = z.infer<typeof StudioMapDecided>

/**
 * Why nothing was decided. `changed`: the entry says something else than the person saw. `decided`: somebody decided about it meanwhile.
 * `alone`: an action, a rule about money or a guess is never approved together with others. `some`: `entries` says why for each of them.
 * Otherwise why this decision cannot be made (`STUDIO_MAP_BLOCKS`).
 */
export const STUDIO_MAP_REFUSALS = ['changed', 'decided', 'nothing_to_stop', 'no_such_owner', 'no_such_proposal', 'same_owner', 'alone', 'not_there', 'some', ...STUDIO_MAP_BLOCKS] as const
export type StudioMapRefusal = (typeof STUDIO_MAP_REFUSALS)[number]

/** `details` of 409 `conflict`. */
export const StudioMapConflict = z.strictObject({
  reason: z.enum(STUDIO_MAP_REFUSALS),
  /** The last decision about it. */
  last: StudioMapDecision.nullable().optional(),
  problems: z.array(StudioMapProblem).max(L.problems).optional(),
  /** For several entries at once: those that cannot be approved. The others are not approved either. */
  entries: z.array(StudioMapKey.extend({ reason: z.enum(STUDIO_MAP_REFUSALS) })).max(L.together).optional(),
})
export type StudioMapConflict = z.infer<typeof StudioMapConflict>

export const StudioMapSettings = z.strictObject({ peopleForFinal: z.number().int().min(1).max(3) })
export type StudioMapSettings = z.infer<typeof StudioMapSettings>
/** `was`: what the person saw. When somebody else has set something else since, the service says so and keeps that. */
export const StudioMapSet = StudioMapSettings.extend({ was: StudioMapSettings.optional() })
export type StudioMapSet = z.infer<typeof StudioMapSet>

/** Several entries that the person has seen, approved with one click: all of them or none. */
export const StudioMapApprove = z.strictObject({
  entries: z.array(StudioMapKey.extend(seen)).min(1).max(L.together).refine((entries) => new Set(entries.map(({ kind, id }) => `${kind}/${id}`)).size === entries.length, 'An entry is there twice.'),
  note: note.default(''),
})
export type StudioMapApprove = z.input<typeof StudioMapApprove>
export const StudioMapApproved = z.strictObject({ approved: z.array(StudioMapKey).max(L.together), version: Version })
export type StudioMapApproved = z.infer<typeof StudioMapApproved>

const ProgramName = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/)
const DraftPoint = StudioMapPoint.extend({ code: z.string().max(100), field: z.string().max(300).optional(), text: z.string().max(4_000), reason: z.string().max(4_000).optional() })
const DraftContent = z.looseObject({ id: z.string().max(200).optional(), title: z.string().max(400) }).refine(isFlatEnough, TOO_DEEP_MESSAGE)
const DraftEntries = z
  .array(z.strictObject({ kind: z.enum(STUDIO_MAP_FILE_KINDS), content: DraftContent, open: z.array(DraftPoint).max(L.points).optional() }))
  .min(1)
  .max(L.entries)

/**
 * What a program found, such as `draft-map` in a database of the customer. Only the words of each entry count: whoever sends a file that
 * says "approved" gets a draft. `from`: the name of the program.
 *
 * `owner` and `valid` are what the person says once for all of them, because no program can know it. They fill what an entry does not say
 * itself, also in drafts of a program that are there already. An entry that a person wrote or approved keeps its own. So does `timeZone`, by
 * which clock a day begins, in tables that agents may ask and that have a column with a time; a table that has a clock keeps it.
 *
 * `only`: places in `entries`, counted from 0, when a person takes over one after the other. The new entries that these name come along, for
 * example the object of an action. The others change nothing.
 */
export const StudioMapDrafts = z.strictObject({
  from: ProgramName,
  /** `role:finance-lead` or `person:mia@acme.test`. */
  owner: z.string().min(1).max(300).optional(),
  /** The first and the last day on which they hold. Null: there is no last day. */
  valid: z
    .strictObject({ from: z.iso.date(), until: z.iso.date().nullable() })
    .refine(({ from, until }) => until === null || from <= until, { message: 'The last day is before the first day.', path: ['until'] })
    .optional(),
  timeZone: TimeZone.optional(),
  entries: DraftEntries,
  only: z.array(z.number().int().min(0)).min(1).max(L.entries).optional(),
}).refine(({ entries, only }) => only === undefined || only.every((place) => place < entries.length), { message: '`only` names a place that `entries` does not have.', path: ['only'] })
export type StudioMapDrafts = z.input<typeof StudioMapDrafts>
export const StudioMapDrafted = z.strictObject({
  added: Count,
  /** Drafts that nobody had touched: they say now what was found last. */
  updated: Count,
  /** Found again with other words, for an entry that a person changed or approved. It waits beside the entry. */
  proposed: Count,
  unchanged: Count,
  /** Found again, but a person had taken them out. */
  stayRemoved: Count,
  /** Not taken: without a source nobody could check them, and some hold a value that no entry can have. */
  withoutSource: Count,
  notReadable: Count,
  /** The same name from different places, which only a person can tell apart. The first 50. */
  sameNames: z.array(z.strictObject({ kind: z.enum(STUDIO_MAP_KINDS), name: z.string(), ids: z.array(z.string()).max(20) })).max(50),
})
export type StudioMapDrafted = z.infer<typeof StudioMapDrafted>

/** The drafts of a program, to see what they would change before somebody takes them over. */
export const StudioMapCompare = z.strictObject({ from: ProgramName, entries: DraftEntries })
export type StudioMapCompare = z.input<typeof StudioMapCompare>
/** What becomes of a draft, in the words of `StudioMapDrafted`. */
export const STUDIO_MAP_BECOMES = ['added', 'updated', 'proposed', 'unchanged', 'stayRemoved'] as const
export type StudioMapBecomes = (typeof STUDIO_MAP_BECOMES)[number]
export const StudioMapCompared = z.strictObject({
  /** Those without a source, or with a value that no entry can have, are not there. */
  entries: z.array(StudioMapKey.extend({
    /** Its place in the list that was sent, for `only`. */
    at: Count,
    /** Of the entry that is there. Of a new one, what it would be called. */
    title: z.string(),
    becomes: z.enum(STUDIO_MAP_BECOMES),
    /** Null for a new one. */
    state: z.enum(STUDIO_MAP_STATES).nullable(),
    /** What is different from what the entry says now. */
    changes: z.array(StudioMapChange).max(L.changes),
    /** The new ones that come along with it: their places in the list. */
    brings: z.array(Count),
  })).max(L.entries),
})
export type StudioMapCompared = z.infer<typeof StudioMapCompared>

/** Every entry that came from one service, also those that somebody took out. */
export const StudioMapSourceQuery = z.strictObject({ /** How the map names the service: `ledgerly`. */ ref: z.string().min(1).max(1_000) })
export const StudioMapSourceEntries = z.strictObject({
  entries: z.array(StudioMapKey.extend({
    title: z.string(),
    state: z.enum(STUDIO_MAP_STATES),
    /** Where it stands in the file of the service: `POST /refunds`. */
    place: z.string().nullable(),
    /** The connection of a read or an action. */
    connection: z.string().nullable(),
  })),
})
export type StudioMapSourceEntries = z.infer<typeof StudioMapSourceEntries>

/** The file of a service at an address. The service of Studio reads it, because a page may not. Nothing of it is kept. */
export const StudioServiceFileRead = z.strictObject({ address: z.string().trim().min(1).max(2_000) })
export type StudioServiceFileRead = z.input<typeof StudioServiceFileRead>
export const StudioServiceFile = z.strictObject({ /** The last part of the address: `ledgerly.yaml`. */ name: z.string(), text: z.string() })
export type StudioServiceFile = z.infer<typeof StudioServiceFile>
/** Why the file at an address was not read. */
export const STUDIO_SERVICE_FILE_REFUSALS = [
  'no_address', 'not_https',
  /** A name with a password, or a parameter that is a key. It would stand in the lists of every program between here and there. */
  'key_in_address',
  /** The host is inside a network. The service of Studio never asks one. */
  'inside', 'no_such_host', 'wants_sign_in', 'web_page', 'not_there',
  /** Another status than 200: `status` says which. */
  'other_answer',
  'too_large', 'too_slow', 'too_many_hops', 'no_answer', 'not_text',
] as const
export type StudioServiceFileRefusal = (typeof STUDIO_SERVICE_FILE_REFUSALS)[number]
/** `details` of 409 `conflict`. */
export const StudioServiceFileProblem = z.strictObject({ reason: z.enum(STUDIO_SERVICE_FILE_REFUSALS), status: z.number().int().optional() })
export type StudioServiceFileProblem = z.infer<typeof StudioServiceFileProblem>

const CheckResult = z.strictObject({ name: z.string().min(1).max(100), outcome: z.enum(['passed', 'failed', 'not_run']), note: z.string().max(L.checkNote).optional() })

/**
 * What the checks of `map check` said about entries (#1460). `digest`: of what was checked. An entry that says something else by now gets no
 * result. `from`: the name of the program, and `at`: when it checked.
 */
export const StudioMapChecks = z.strictObject({
  from: ProgramName,
  at: Timestamp,
  entries: z
    .array(StudioMapKey.extend({ digest: Digest, results: z.array(CheckResult).min(1).max(L.checks) }))
    .min(1)
    .max(L.entries)
    .refine((entries) => new Set(entries.map(({ kind, id }) => `${kind}/${id}`)).size === entries.length, 'An entry is there twice.'),
})
export type StudioMapChecks = z.input<typeof StudioMapChecks>
/** Why a result was not taken. `changed`: the entry says something else now. `not_there`: the map has no such entry. `newer`: a newer result is there. */
export const STUDIO_MAP_LEFT_OUT = ['changed', 'not_there', 'newer'] as const
export const StudioMapChecked = z.strictObject({
  /** Entries for which every check passed, for which one failed, and the others: something is not known, and nothing failed. */
  passed: Count,
  failed: Count,
  notKnown: Count,
  /** How many results were not taken, and the first 50 of them. */
  leftOut: Count,
  notTaken: z.array(StudioMapKey.extend({ why: z.enum(STUDIO_MAP_LEFT_OUT) })).max(50),
})
export type StudioMapChecked = z.infer<typeof StudioMapChecked>

/** Who approved how many entries, and in which time. */
export const StudioMapReviewers = z.strictObject({
  people: z.array(
    z.strictObject({
      person: StudioPerson.nullable(),
      approved: Count,
      rejected: Count,
      changed: Count,
      first: Timestamp,
      last: Timestamp,
      /** Times in which this person approved very many within two minutes: when, and how many. */
      fast: z.array(z.strictObject({ from: Timestamp, to: Timestamp, count: Count })).max(20),
    }),
  ).max(200),
  /** False: the organisation shows nobody what single people do in Studio, so `people` has only the caller. */
  shown: z.boolean(),
  /** All of them together. `fast`: how often somebody approved very many within two minutes. */
  all: z.strictObject({ people: Count, approved: Count, rejected: Count, changed: Count, fast: Count }),
})
export type StudioMapReviewers = z.infer<typeof StudioMapReviewers>

const MAP = '/api/v1/orgs/:orgId/studio/projects/:projectId/map'
const ENTRY = `${MAP}/entries/:kind/:entryId` as const
const ofProject = z.strictObject({ orgId: Id, projectId: Id })
const ofEntry = z.strictObject({ orgId: Id, projectId: Id, kind: z.enum(STUDIO_MAP_KINDS), entryId: EntryId })

export const STUDIO_MAP_ROUTES = {
  'studio.map.list': defineRoute({ ...studioRead, id: 'studio.map.list', ...STUDIO_PACKAGE_WORK, method: 'GET', path: MAP, params: ofProject, query: StudioMapQuery, response: StudioMapList }),
  'studio.map.settings': defineRoute({ ...studioPeople('approve_rule'), id: 'studio.map.settings', ...STUDIO_PACKAGE_WORK, method: 'PATCH', repeatable: true, path: MAP, params: ofProject, body: StudioMapSet, response: StudioMapSettings }),
  'studio.map.reviewers': defineRoute({ ...studioRead, id: 'studio.map.reviewers', method: 'GET', path: `${MAP}/reviewers`, params: ofProject, response: StudioMapReviewers }),
  'studio.map.get': defineRoute({ ...studioRead, id: 'studio.map.get', ...STUDIO_PACKAGE_WORK, method: 'GET', path: ENTRY, params: ofEntry, response: StudioMapEntry }),
  /** `before`: the last decision that the caller has. */
  'studio.map.history': defineRoute({ ...studioRead, id: 'studio.map.history', method: 'GET', path: `${ENTRY}/history`, params: ofEntry, query: z.strictObject({ before: Id }), response: StudioMapHistory }),
  'studio.map.decide': defineRoute({
    ...studioPeople('approve_rule'), id: 'studio.map.decide', ...STUDIO_PACKAGE_WORK, method: 'POST', path: ENTRY, params: ofEntry, body: StudioMapDecide, response: StudioMapDecided, idempotency: 'supported', maxBodyBytes: 2 * STUDIO_PROJECT_LIMITS.fileBytes,
  }),
  'studio.map.approve': defineRoute({ ...studioPeople('approve_rule'), id: 'studio.map.approve', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${MAP}/approvals`, params: ofProject, body: StudioMapApprove, response: StudioMapApproved, idempotency: 'supported' }),
  'studio.map.drafts': defineRoute({ ...studioWrite, id: 'studio.map.drafts', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${MAP}/drafts`, params: ofProject, body: StudioMapDrafts, response: StudioMapDrafted, idempotency: 'supported', maxBodyBytes: L.draftBytes }),
  'studio.map.compare': defineRoute({ ...studioWrite, id: 'studio.map.compare', ...STUDIO_PACKAGE_WORK, method: 'POST', repeatable: true, path: `${MAP}/drafts/compare`, params: ofProject, body: StudioMapCompare, response: StudioMapCompared, maxBodyBytes: L.draftBytes }),
  'studio.map.source': defineRoute({ ...studioRead, id: 'studio.map.source', ...STUDIO_PACKAGE_WORK, method: 'GET', path: `${MAP}/source`, params: ofProject, query: StudioMapSourceQuery, response: StudioMapSourceEntries }),
  'studio.map.serviceFile': defineRoute({ ...studioWrite, id: 'studio.map.serviceFile', answerSeconds: L.serviceFileSeconds + 5, method: 'POST', repeatable: true, path: `${MAP}/service-file`, params: ofProject, body: StudioServiceFileRead, response: StudioServiceFile }),
  'studio.map.checks': defineRoute({ ...studioWrite, id: 'studio.map.checks', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${MAP}/checks`, params: ofProject, body: StudioMapChecks, response: StudioMapChecked, idempotency: 'supported', maxBodyBytes: L.draftBytes }),
} as const

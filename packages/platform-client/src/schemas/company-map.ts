/**
 * The company map (CMP-1, docs/cloud/company-map.md): one meaning of things, links, numbers and words for a whole organisation. Chats, Studio and Specs take
 * their meaning from it.
 *
 * An entry has the shape of Studio's business map (studio-map.ts), with the same states and decisions. What is different here:
 *
 * - **Who sees what.** Whoever may neither write nor approve gets the approved text of an entry and nothing else: no draft, no proposal, no count of them.
 *   Somebody who may not ask a source gets no entry that rests on it. It answers 404, as one that is not there, and no list, count, history, event or error
 *   names it. Of a thing in several sources they get the parts that they may see; `more` says that there are others, only to people who may write.
 * - **Who decides.** Writing and approving are rights of their own. Nobody approves what they wrote (`you_wrote`), except where they are alone in the organisation.
 *   Only people decide: no token reaches `decide` and `decideMany`.
 * - A program proposes with `drafts`. What it finds for an entry that a person wrote waits beside it.
 *
 * Every write names the `revision` of the entry that it read. Is it another one by now, the answer is 409 `conflict` with `CompanyMapConflict` as its details,
 * which holds the entry as it is now, and nothing changes.
 *
 * Under /api/v1/orgs/:orgId/company-map:
 *
 * GET    /                               companyMap.list        company_map.read
 * PATCH  /                               companyMap.settings    company_map.approve
 * GET    /events                         companyMap.events      company_map.read      what changed, as it happens
 * POST   /entries                        companyMap.create      company_map.write
 * GET    /entries/:kind/:entryId         companyMap.get         company_map.read
 * PUT    /entries/:kind/:entryId         companyMap.change      company_map.write
 * POST   /entries/:kind/:entryId         companyMap.decide      company_map.write or company_map.approve, by the decision
 * GET    /entries/:kind/:entryId/history companyMap.history     company_map.read
 * POST   /entries/:kind/:entryId/try     companyMap.tryEntry    company_map.write     tries the entry as it is, and keeps what came out
 * POST   /try                            companyMap.try         company_map.write     tries a content before it is saved; it keeps nothing
 * POST   /decisions                      companyMap.decideMany  the same as `decide`, for up to 50 entries: all of them or none
 * POST   /drafts                         companyMap.drafts      company_map.write
 * POST   /drafts/compare                 companyMap.compare     company_map.write     what `drafts` would do; it changes nothing
 *
 * While `cloud.company_map` is off every route answers 403 `feature_disabled`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, isFlatEnough, isOneLine, NAME_CURSOR_CHARS, noBidiControls, Timestamp, TOO_DEEP_MESSAGE } from './common.ts'
import {
  STUDIO_MAP_ALONE, STUDIO_MAP_BECOMES, STUDIO_MAP_FILE_KINDS, STUDIO_MAP_LIMITS, STUDIO_MAP_RISKS, STUDIO_MAP_STATES, StudioMapChange, StudioMapPoint, StudioMapProblem, StudioMapSource,
} from './studio-map.ts'
import { StudioPerson } from './studio-projects.ts'

export const COMPANY_MAP_LIMITS = {
  /** Entries of one map. Those that somebody took out do not count. */
  entries: 20_000,
  /** Entries on one page of the list. */
  page: 100,
  /** Entries that one click may decide together. */
  together: STUDIO_MAP_LIMITS.together,
  /** Entries that one save of the graph changes (GRF-2). Two things that are joined can have hundreds of numbers and links, and all of them change with one step. */
  saved: 1_000,
  /** Bytes of one entry, and of everything that a program sends at once. */
  entryBytes: STUDIO_MAP_LIMITS.entryBytes,
  draftBytes: STUDIO_MAP_LIMITS.draftBytes,
  /** Characters of a reason or a note. */
  note: STUDIO_MAP_LIMITS.note,
  areaChars: 60,
  searchChars: 200,
  /** Guesses, questions and warnings of one entry. */
  points: STUDIO_MAP_LIMITS.points,
  /** Checks of one entry, and characters of what one of them says. */
  checks: STUDIO_MAP_LIMITS.checks,
  checkNote: STUDIO_MAP_LIMITS.checkNote,
  /** Decisions of the past in one answer. */
  history: STUDIO_MAP_LIMITS.history,
  /** What is wrong with an entry, and what changed in it, in one answer. */
  problems: STUDIO_MAP_LIMITS.problems,
  changes: STUDIO_MAP_LIMITS.changes,
  /** Open event streams of one person, on one instance. */
  streams: 10,
} as const
const L = COMPANY_MAP_LIMITS

/**
 * The kinds of a package. Some go across sources: what a company knows in several of them (`thing`), what people say (`word`), and two lists whose
 * records are matched without a common number (`match`).
 */
export const COMPANY_MAP_KINDS = STUDIO_MAP_FILE_KINDS
export type CompanyMapKind = (typeof COMPANY_MAP_KINDS)[number]
export const COMPANY_MAP_STATES = STUDIO_MAP_STATES
export type CompanyMapState = (typeof COMPANY_MAP_STATES)[number]

const Count = z.number().int().min(0)
const EntryId = z.string().min(1).max(64)
const Digest = z.string().regex(/^sha256:[0-9a-f]{64}$/)
const Revision = z.number().int().min(1).max(2_147_483_647)
const Kind = z.enum(COMPANY_MAP_KINDS)
const line = (max: number) => z.string().trim().max(max).refine(isOneLine, { message: 'must be one line' }).refine(noBidiControls, BIDI_CONTROLS_MESSAGE)

export const CompanyMapKey = z.strictObject({ kind: Kind, id: EntryId })
export type CompanyMapKey = z.infer<typeof CompanyMapKey>

const FromProject = z.strictObject({ project: z.strictObject({ id: Id, title: z.string() }).nullable() })

/** One entry as the list shows it. */
/**
 * Why an entry is decided by itself and never together with others. `action`, `money`: what it does. `risk`: a mistake in it can do much harm. `against`: something speaks against it, a check
 * failed, or it is not right any more. `asks`: only a person knows something that it needs. `unsure`: a machine guessed, and is not sure enough. `more`: a part of it is not for this person.
 * `yours`: this person wrote it, or a part of it, so somebody else approves it.
 */
export const COMPANY_MAP_KEEPS = ['action', 'money', 'risk', 'against', 'asks', 'unsure', 'more', 'yours'] as const
export type CompanyMapKeeps = (typeof COMPANY_MAP_KEEPS)[number]

/** What the two ends of a link are called. It is called by its word, such as "belongs to", and only its ends say what it is about: "Order belongs to Customer". */
export const CompanyMapEnds = z.strictObject({ from: z.string(), to: z.string() })
export type CompanyMapEnds = z.infer<typeof CompanyMapEnds>

export const CompanyMapItem = CompanyMapKey.extend({
  title: z.string(),
  /** Of a link, where the caller sees both of its ends. */
  ends: CompanyMapEnds.optional(),
  /** Of somebody who may neither write nor approve it is always `approved` or `outdated`. */
  state: z.enum(COMPANY_MAP_STATES),
  risk: z.enum(STUDIO_MAP_RISKS),
  alone: z.enum(STUDIO_MAP_ALONE).nullable(),
  /** Why it is decided by itself and never together with others, while it waits. Null: it may go with others, or nothing waits. */
  keeps: z.enum(COMPANY_MAP_KEEPS).nullable(),
  /** `role:finance-lead` or `person:<id of the person>`. Null: nobody is responsible yet. */
  owner: z.string().nullable(),
  /** The person that `owner` names, when it names one who is there. */
  ownerPerson: StudioPerson.nullable(),
  /** `database crm`, `document refund-policy.pdf`: where it comes from, and every source that is asked for it. */
  sources: z.array(z.string()),
  /** The part of the company that it belongs to, such as "Sales". */
  area: z.string().nullable(),
  /** An approved text counts now. In a state other than `approved` it is the one before the change that waits. */
  counts: z.boolean(),
  /** Somebody wants it out of the map, and nobody has decided yet: it waits like a draft, and counts as before. Only people who write or approve are told. */
  leaving: z.boolean(),
  /** It counts, and a change waits beside it: what somebody or a program proposed. Only people who write or approve are told. */
  proposed: z.boolean(),
  revision: Revision,
  digest: Digest,
  updatedAt: Timestamp,
})
export type CompanyMapItem = z.infer<typeof CompanyMapItem>

const facet = <T extends z.ZodType>(value: T) => z.array(z.strictObject({ value, count: Count }))

/** Everybody who was responsible and is not in the organisation any more, together: nobody can tell them apart, and somebody has to give all of their entries to somebody else. */
export const COMPANY_MAP_OWNER_GONE = 'person:gone'

export const CompanyMapQuery = z.strictObject({
  /** `open`: everything that waits for a decision, which is the drafts, the tested ones, the outdated ones, and those that somebody wants out. */
  state: z.enum(['open', ...COMPANY_MAP_STATES, 'all']).default('all'),
  kind: Kind.optional(),
  risk: z.enum(STUDIO_MAP_RISKS).optional(),
  /** `none`: entries for which nobody is responsible. `person:gone` (`COMPANY_MAP_OWNER_GONE`): those whose person is not in the organisation any more. */
  owner: z.string().min(1).max(300).optional(),
  source: z.string().min(1).max(1_100).optional(),
  /** `none`: entries without an area. */
  area: z.string().min(1).max(L.areaChars).optional(),
  /** Only what the agent wrote in this piece of work (DRF-1), and of that only the entries of one of its groups. Of one that the caller may not see it is nothing, as of one that is not there. */
  draft: Id.optional(),
  group: z.string().min(1).max(200).optional(),
  /** Words of the name, the id, the description, or of what people also say for it. */
  search: z.string().trim().max(L.searchChars).default(''),
  /** `next` of the page before. */
  after: z.string().min(1).max(NAME_CURSOR_CHARS).optional(),
  limit: z.coerce.number().int().min(1).max(L.page).default(50),
})
export type CompanyMapQuery = z.input<typeof CompanyMapQuery>

/**
 * A version of the map: what counts became another thing. `at` names it, for everybody the same and for no other one. `number`: how many there were up to it. Null for whoever may not ask
 * every source, because the number would tell them how often something was approved that is not for them. A page then says the day and the time.
 */
export const CompanyMapVersionMark = z.strictObject({ at: Timestamp, number: z.number().int().min(1).nullable() })
export type CompanyMapVersionMark = z.infer<typeof CompanyMapVersionMark>

/** What the caller may do in the map. */
export const CompanyMapMay = z.strictObject({ write: z.boolean(), approve: z.boolean() })

export const CompanyMapList = z.strictObject({
  /** The last version in which something changed that the caller may see: something was approved, changed back or taken out. Null: nothing has counted yet. */
  version: CompanyMapVersionMark.nullable(),
  entries: z.array(CompanyMapItem).max(L.page),
  /** Where the next page begins, or null after the last one. */
  next: z.string().nullable(),
  /** Entries that the filters leave. Every count is one of entries that the caller may see. */
  total: Count,
  /** How many there are of each, over the whole map. */
  states: z.record(z.enum(COMPANY_MAP_STATES), Count),
  /** How many of the approved ones somebody wants out. They wait for a decision, beside the drafts, the tested and the outdated ones. */
  leaving: Count,
  /** Beside how many of the other approved ones a change waits. */
  proposed: Count,
  /** How many there are of each in the chosen state, for the other filters. The 50 most frequent owners, sources and areas. */
  facets: z.strictObject({
    kinds: facet(Kind),
    risks: facet(z.enum(STUDIO_MAP_RISKS)),
    /** `name`: how the person is called, or their address when they have not given a name. Of roles and of those who are gone there is none. */
    owners: z.array(z.strictObject({ value: z.string().nullable(), count: Count, name: z.string().max(200).optional() })),
    sources: facet(z.string()),
    areas: facet(z.string().nullable()),
  }),
  settings: z.strictObject({
    /** How many people have to approve an action that cannot be taken back. */
    peopleForFinal: z.number().int().min(1).max(3),
    /** How many people of the organisation have the right to approve. */
    approvers: Count,
    /** The caller is the only person of the organisation, and so approves what they wrote themselves. */
    alone: z.boolean(),
    /** Whether other AI tools may read the map and ask with it, each with the rights that its person gave it (USE-8). */
    otherTools: z.boolean(),
  }),
  may: CompanyMapMay,
  /** Open entries that the caller has approved as they are, and that wait for somebody else now. The riskiest first, in the order of the list. */
  approvedByYou: z.strictObject({ total: Count, keys: z.array(CompanyMapKey).max(L.page) }),
})
export type CompanyMapList = z.infer<typeof CompanyMapList>

/** `outdated`: no person, but the daily look at the sources stopped it, because a source is not as the entry says any more. */
export const COMPANY_MAP_DECISIONS = ['write', 'approve', 'reject', 'change', 'give', 'area', 'take', 'turn_down', 'stop', 'outdated', 'again', 'take_out', 'bring_back', 'back', 'want_out', 'keep'] as const
export type CompanyMapDecisionKind = (typeof COMPANY_MAP_DECISIONS)[number]

export const CompanyMapDecision = z.strictObject({
  id: Id,
  decision: z.enum(COMPANY_MAP_DECISIONS),
  /** Null for the product itself, and for a person whose account was deleted. */
  person: StudioPerson.nullable(),
  at: Timestamp,
  note: z.string(),
  digest: Digest.nullable(),
  /** The version that it made, or null: what counts is the same as before. */
  version: CompanyMapVersionMark.nullable(),
})
export type CompanyMapDecision = z.infer<typeof CompanyMapDecision>

/** Why the caller cannot approve an entry as it is. The page has a sentence for each. */
export const COMPANY_MAP_BLOCKS = [
  /** The caller has no right to approve. */
  'no_right',
  /** The caller wrote it, or a part of it, since it was approved last. */
  'you_wrote',
  /** Nobody is responsible, or the person who was is not in the organisation any more. */
  'no_owner', 'owner_left',
  'no_source',
  /** Something is missing or wrong in it (`problems`). */
  'not_complete',
  /** Its last day is over. */
  'last_day_is_over',
  /** The caller has approved it already, and somebody else has to as well. */
  'you_did',
  /** It is approved, or taken out. */
  'nothing_to_approve',
  /** There is more in it than the caller may see (`more`): somebody who may ask all of its sources has to look at it. Nor can the caller change it. */
  'more',
] as const
export type CompanyMapBlock = (typeof COMPANY_MAP_BLOCKS)[number]

const CheckResult = z.strictObject({ name: z.string().max(100), outcome: z.enum(['passed', 'failed', 'not_run']), note: z.string().max(L.checkNote).nullable() })
export type CompanyMapCheckResult = z.infer<typeof CheckResult>

export const CompanyMapEntry = CompanyMapItem.extend({
  /** What the entry says, field by field, without `source`, `state` and `approved`. Without the parts that the caller may not see (`more`). */
  content: z.record(z.string(), z.unknown()),
  origins: z.array(StudioMapSource),
  /** There is more that the caller may not see: parts of a thing in a source that they may not ask. Said only to people who may write. */
  more: z.boolean(),
  /**
   * The entries that this one names, such as the two objects of a link. `state` is null for one that the map does not have, or that does not count for the caller. `counts`: an approved text of it is in
   * use. No answer comes out of an entry that names one that does not count.
   */
  names: z.array(CompanyMapKey.extend({ title: z.string().nullable(), state: z.enum(COMPANY_MAP_STATES).nullable(), counts: z.boolean() })),
  open: z.array(StudioMapPoint),
  /** What keeps the entry from being complete: the field, and a sentence. */
  problems: z.array(StudioMapProblem).max(L.problems),
  /** What the automatic checks said about this content. Null: nothing checked it. */
  checks: z.strictObject({ at: Timestamp, results: z.array(CheckResult) }).nullable(),
  /** `reason` is empty where it can be about a part that the caller may not see. */
  outdated: z.strictObject({ at: Timestamp, reason: z.string() }).nullable(),
  /** When the code of the organisation said last what this entry is (company-map-files.ts). Null: it is not kept in code, or the caller neither writes nor approves. */
  inCode: Timestamp.nullable(),
  /** Who wants it out, and why. Null: nobody, or the caller neither writes nor approves. */
  leave: z.strictObject({ by: StudioPerson.nullable(), /** Nobody asked: its file is not in the code any more. */ byCode: z.boolean(), at: Timestamp, note: z.string() }).nullable(),
  /** The approval that counts: of this content, or of the one before it, with what changed since. `others`: who approved it before `by` did, where one person was not enough. */
  approved: z.strictObject({ by: StudioPerson.nullable(), others: z.array(StudioPerson.nullable()).max(L.history), at: Timestamp, tested: z.boolean(), note: z.string().nullable(), changes: z.array(StudioMapChange).max(L.changes) }).nullable(),
  /** Somebody gave this text from a project of Studio (CMP-5). `project` null: the caller cannot open it. */
  from: FromProject.nullable(),
  /** What a program found since a person wrote or approved the entry, or what somebody gave from another project. */
  proposals: z.array(z.strictObject({ digest: Digest, at: Timestamp, from: FromProject.nullable(), changes: z.array(StudioMapChange).max(L.changes), open: z.array(StudioMapPoint) })),
  /** Who has approved this content so far, and how many have to. */
  approvals: z.strictObject({ needed: z.number().int().min(1).max(3), given: z.array(z.strictObject({ person: StudioPerson.nullable(), at: Timestamp })) }),
  /** Why the caller cannot approve it; empty when they can. */
  blocks: z.array(z.enum(COMPANY_MAP_BLOCKS)),
  /** What a rejection does: `back` goes back to the approved content, `out` takes the entry out. */
  rejectMeans: z.enum(['back', 'out']),
  /** `all`: the caller may approve in this map. What keeps them from approving this entry now stands in `blocks`. */
  decides: z.enum(['all', 'nothing']),
  may: CompanyMapMay,
  /** What was decided about it, the last decision first. Of somebody who may neither write nor approve: only what made a version. */
  history: z.array(CompanyMapDecision).max(L.history),
  /** There are older decisions: `companyMap.history` has them. */
  olderHistory: z.boolean(),
})
export type CompanyMapEntry = z.infer<typeof CompanyMapEntry>

export const CompanyMapHistory = z.strictObject({
  /** Decisions before the one that was asked for, the last one first. */
  decisions: z.array(CompanyMapDecision).max(L.history),
  /** There are older ones. */
  more: z.boolean(),
})
export type CompanyMapHistory = z.infer<typeof CompanyMapHistory>

const note = z.string().trim().max(L.note).refine(noBidiControls, BIDI_CONTROLS_MESSAGE)
export const CompanyMapOwner = z.string().trim().min(1).max(300)
const Area = line(L.areaChars).min(1).nullable()
/** The whole content, as `CompanyMapEntry.content` has it. `source` may stand in it: where it comes from. */
const Content = z.record(z.string().max(200), z.unknown()).refine(isFlatEnough, TOO_DEEP_MESSAGE)
const seen = { seen: Digest, revision: Revision }

/**
 * A new entry by hand. Without an `id` in `content` it gets one from its name. Is the id not free, it gets the next one (`customer-2`); is it the one of an entry
 * that the caller sees, the answer is 409 with that entry (`taken`).
 */
export const CompanyMapCreate = z.strictObject({ kind: Kind, content: Content, area: Area.optional(), note: note.default('') })
export type CompanyMapCreate = z.input<typeof CompanyMapCreate>

/** The entry says this from now on. What was approved counts until somebody else approves the new text. */
export const CompanyMapChange = z.strictObject({ revision: Revision, content: Content, note: note.default('') })
export type CompanyMapChange = z.input<typeof CompanyMapChange>

export const CompanyMapDecide = z.discriminatedUnion('decision', [
  z.strictObject({ decision: z.literal('approve'), ...seen, note: note.default('') }),
  /** `means`: what the page said that this does (`rejectMeans`). */
  z.strictObject({ decision: z.literal('reject'), revision: Revision, note: note.min(1), means: z.enum(['back', 'out']) }),
  /** The same as `companyMap.change`. */
  z.strictObject({ decision: z.literal('change'), revision: Revision, content: Content, note: note.default('') }),
  /** Who is responsible: `role:finance-lead`, or `person:` and the id or the address of somebody of the organisation. */
  z.strictObject({ decision: z.literal('give'), revision: Revision, owner: CompanyMapOwner, note: note.default('') }),
  /** The part of the company that it belongs to. It changes no meaning, so nobody has to approve it. */
  z.strictObject({ decision: z.literal('area'), revision: Revision, area: Area }),
  /** Takes what a program found (`proposals`), or turns it down. */
  z.strictObject({ decision: z.literal('take'), revision: Revision, proposal: Digest }),
  z.strictObject({ decision: z.literal('turn_down'), revision: Revision, proposal: Digest, note: note.default('') }),
  /** Takes an approval back: from now on nobody gets an answer out of it, and it waits for a decision. */
  z.strictObject({ decision: z.literal('stop'), revision: Revision, note: note.min(1) }),
  /** The entry does not count any more, whatever its state. */
  z.strictObject({ decision: z.literal('take_out'), revision: Revision, note: note.default('') }),
  /** For whoever may not approve: the entry waits for somebody who takes it out, or keeps it. Until then it counts as before. */
  z.strictObject({ decision: z.literal('want_out'), revision: Revision, note: note.default('') }),
  /** It stays in the map, although somebody wanted it out. */
  z.strictObject({ decision: z.literal('keep'), revision: Revision, note: note.default('') }),
  /** An entry that somebody took out is a draft again. */
  z.strictObject({ decision: z.literal('bring_back'), revision: Revision }),
])
export type CompanyMapDecide = z.input<typeof CompanyMapDecide>

export const CompanyMapDecided = z.strictObject({
  entry: CompanyMapEntry,
  /** The version of the map that this made, or null: what counts is the same as before. */
  version: CompanyMapVersionMark.nullable(),
})
export type CompanyMapDecided = z.infer<typeof CompanyMapDecided>

const several = <T extends z.ZodRawShape>(shape: T) =>
  z.array(CompanyMapKey.extend(shape)).min(1).max(L.together).refine((entries) => new Set(entries.map((entry) => `${(entry as CompanyMapKey).kind}/${(entry as CompanyMapKey).id}`)).size === entries.length, 'An entry is there twice.')

/** Up to 50 entries that the person has seen, decided with one click: all of them or none. */
export const CompanyMapDecideMany = z.discriminatedUnion('decision', [
  /** `lead`: the one of them that the person has open, with everything that was counted for it. The others belong to it. A question or a guess in it is answered by that look, and no risk is. */
  z.strictObject({ decision: z.literal('approve'), entries: several(seen), lead: CompanyMapKey.optional(), note: note.default('') }),
  z.strictObject({ decision: z.literal('give'), entries: several({ revision: Revision }), owner: CompanyMapOwner, note: note.default('') }),
  z.strictObject({ decision: z.literal('area'), entries: several({ revision: Revision }), area: Area }),
  z.strictObject({ decision: z.literal('reject'), entries: several({ revision: Revision, means: z.enum(['back', 'out']) }), note: note.min(1) }),
  z.strictObject({ decision: z.literal('take_out'), entries: several({ revision: Revision }), note: note.default('') }),
])
export type CompanyMapDecideMany = z.input<typeof CompanyMapDecideMany>
export const CompanyMapDecidedMany = z.strictObject({ decided: z.array(CompanyMapKey).max(L.together), version: CompanyMapVersionMark.nullable() })
export type CompanyMapDecidedMany = z.infer<typeof CompanyMapDecidedMany>

/**
 * Why nothing was decided. `changed`: the entry says something else than the person saw, or another decision came first; `entry` is how it is now. `taken`: there
 * is an entry with this id. `named`: something that somebody takes out is named by another entry, which was not there when they looked. `alone`: an action, a number or a rule about money, and a guess are never approved together with others. `some`: `entries` says why
 * for each of them. Otherwise why this decision cannot be made (`COMPANY_MAP_BLOCKS`).
 */
export const COMPANY_MAP_REFUSALS = ['changed', 'taken', 'nothing_to_stop', 'nothing_to_reject', 'no_such_owner', 'no_such_proposal', 'same_owner', 'same_text', 'not_taken_out', 'taken_out', 'not_leaving', 'named', 'alone', 'not_there', 'full', 'some', 'more_people', ...COMPANY_MAP_BLOCKS] as const
export type CompanyMapRefusal = (typeof COMPANY_MAP_REFUSALS)[number]

/** `details` of 409 `conflict`. */
export const CompanyMapConflict = z.strictObject({
  reason: z.enum(COMPANY_MAP_REFUSALS),
  /** The entry as it is now, with what somebody else wrote. */
  entry: CompanyMapEntry.optional(),
  problems: z.array(StudioMapProblem).max(L.problems).optional(),
  /** For several entries at once: those that cannot be decided. The others are not decided either. */
  entries: z.array(CompanyMapKey.extend({ reason: z.enum(COMPANY_MAP_REFUSALS) })).max(L.saved).optional(),
})
export type CompanyMapConflict = z.infer<typeof CompanyMapConflict>

export const CompanyMapSettings = z.strictObject({ peopleForFinal: z.number().int().min(1).max(3), otherTools: z.boolean() })
export type CompanyMapSettings = z.infer<typeof CompanyMapSettings>
/** What is left out stays as it is. */
export const CompanyMapSettingsChange = CompanyMapSettings.partial().refine((change) => Object.keys(change).length > 0, { message: 'Nothing is named that changes.' })
export type CompanyMapSettingsChange = z.input<typeof CompanyMapSettingsChange>

/** A content that is not saved. `id`: of the entry that it would change, so that the names it has in the map count. */
export const CompanyMapTry = z.strictObject({ kind: Kind, id: EntryId.optional(), content: Content })
export type CompanyMapTry = z.input<typeof CompanyMapTry>
export const CompanyMapTried = z.strictObject({
  problems: z.array(StudioMapProblem).max(L.problems),
  /** What can be checked without asking a source. `not_run`: nobody can know it here, for example because the tables of the source were not read yet. */
  checks: z.array(CheckResult).max(L.checks),
  risk: z.enum(STUDIO_MAP_RISKS),
  alone: z.enum(STUDIO_MAP_ALONE).nullable(),
})
export type CompanyMapTried = z.infer<typeof CompanyMapTried>

const ProgramName = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/)
const DraftPoint = StudioMapPoint.extend({ code: z.string().max(100), field: z.string().max(300).optional(), text: z.string().max(4_000), reason: z.string().max(4_000).optional() })
const DraftContent = z.looseObject({ id: z.string().max(200).optional(), title: z.string().max(400) }).refine(isFlatEnough, TOO_DEEP_MESSAGE)
export const CompanyMapDraftEntries = z.array(z.strictObject({ kind: Kind, content: DraftContent, area: Area.optional(), open: z.array(DraftPoint).max(L.points).optional() })).min(1).max(L.entries)

/** The first and the last day on which something holds. Null: there is no last day. */
export const CompanyMapValid = z.strictObject({ from: z.iso.date(), until: z.iso.date().nullable() }).refine(({ from, until }) => until === null || from <= until, { message: 'The last day is before the first day.', path: ['until'] })

/**
 * What a program or an agent found. Only the words of each entry count: whoever sends a file that says "approved" gets a draft. `from`: the name of the program.
 * `owner` and `valid` are what the person says once for all of them, because no program can know it. `only`: places in `entries`, counted from 0, when a person
 * takes over one after the other. The new entries that these name come along, for example the object of a link. The others change nothing.
 */
export const CompanyMapDrafts = z.strictObject({
  from: ProgramName,
  owner: CompanyMapOwner.optional(),
  valid: CompanyMapValid.optional(),
  entries: CompanyMapDraftEntries,
  only: z.array(z.number().int().min(0)).min(1).max(L.entries).optional(),
}).refine(({ entries, only }) => only === undefined || only.every((place) => place < entries.length), { message: '`only` names a place that `entries` does not have.', path: ['only'] })
export type CompanyMapDrafts = z.input<typeof CompanyMapDrafts>
export const CompanyMapDrafted = z.strictObject({
  added: Count,
  /** Drafts of a program that nobody had touched: they say now what was found last. */
  updated: Count,
  /** Found again with other words, for an entry that a person wrote or approved. It waits beside the entry. */
  proposed: Count,
  unchanged: Count,
  /** Found again, but a person had taken them out. */
  stayRemoved: Count,
  /** Not taken: without a source nobody could check them, some hold a value that no entry can have, and some rest on a source that the caller may not ask. */
  withoutSource: Count,
  notReadable: Count,
  noSuchSource: Count,
  /** The same name from different places, which only a person can tell apart. The first 50. */
  sameNames: z.array(z.strictObject({ kind: Kind, name: z.string(), ids: z.array(z.string()).max(20) })).max(50),
})
export type CompanyMapDrafted = z.infer<typeof CompanyMapDrafted>

/** The drafts of a program, to see what they would change before somebody takes them over. */
export const CompanyMapCompare = z.strictObject({ from: ProgramName, entries: CompanyMapDraftEntries })
export type CompanyMapCompare = z.input<typeof CompanyMapCompare>
export const CompanyMapCompared = z.strictObject({
  /** Those that `drafts` would not take are not there. */
  entries: z.array(CompanyMapKey.extend({
    /** Its place in the list that was sent, for `only`. */
    at: Count,
    /** Of the entry that is there. Of a new one, what it would be called. */
    title: z.string(),
    becomes: z.enum(STUDIO_MAP_BECOMES),
    /** Null for a new one. */
    state: z.enum(COMPANY_MAP_STATES).nullable(),
    /** What is different from what the entry says now. */
    changes: z.array(StudioMapChange).max(L.changes),
    /** The new ones that come along with it: their places in the list. */
    brings: z.array(Count),
  })).max(L.entries),
})
export type CompanyMapCompared = z.infer<typeof CompanyMapCompared>

/** How many of those who look at the graph at the same time are named, and how many entries of each. */
export const COMPANY_MAP_LOOKERS = { people: 50, open: 5 } as const
/** Somebody else who looks at the graph right now (GRF-5). `open`: the entries that they have open and this person may see too, the newest first. */
export const CompanyMapLooker = z.strictObject({ id: Id, name: z.string().max(300).nullable(), open: z.array(z.string().max(300)).max(COMPANY_MAP_LOOKERS.open) })
export type CompanyMapLooker = z.infer<typeof CompanyMapLooker>

/**
 * One event of `companyMap.events`. It names an entry only to somebody who may see it, and says nothing of what it says: whoever is interested reads it.
 * `map`: more changed than can be named one by one, or who sees what. Read everything again.
 * `people`: who else looks at the graph, all of them each time. Only for a page that said that it looks too (`companyMapGraph.here`).
 */
export const CompanyMapEvent = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('entry'), kind: Kind, id: EntryId,
    /** What became of it. `hidden`: it does not count for this person any more. */
    change: z.enum(['written', 'decided', 'hidden']),
    revision: Revision.nullable(),
    /** Who did it, so that a page does not take a change of its own person for somebody else's. Null: a program, or it is not said. */
    by: Id.nullable(),
  }),
  z.strictObject({ type: z.literal('map') }),
  /** `more`: so many more people than are named. */
  z.strictObject({ type: z.literal('people'), people: z.array(CompanyMapLooker).max(COMPANY_MAP_LOOKERS.people), more: z.int().min(0) }),
])
export type CompanyMapEvent = z.infer<typeof CompanyMapEvent>

const MAP = '/api/v1/orgs/:orgId/company-map' as const
const ENTRY = `${MAP}/entries/:kind/:entryId` as const
const ofOrg = z.strictObject({ orgId: Id })
const ofEntry = ofOrg.extend({ kind: Kind, entryId: EntryId })
const reads = { auth: 'session_or_token', scopes: ['company_map:read'], scope: 'org' } as const
const proposes = { auth: 'session_or_token', scopes: ['company_map:write'], scope: 'org' } as const
/** Writing by hand and deciding: a person in front of the page, never a token. */
const people = { auth: 'session', scope: 'org' } as const

export const COMPANY_MAP_ROUTES = {
  'companyMap.list': defineRoute({ ...reads, id: 'companyMap.list', method: 'GET', path: MAP, params: ofOrg, query: CompanyMapQuery, response: CompanyMapList }),
  'companyMap.settings': defineRoute({ ...people, id: 'companyMap.settings', method: 'PATCH', path: MAP, params: ofOrg, body: CompanyMapSettingsChange, response: CompanyMapSettings }),
  /** `lastEventId`: where to go on when the `Last-Event-ID` header cannot be sent, which is a new stream after an error. `window`: what the page calls this stream, to say with it that it looks at the graph. `page`: the page itself, whose earlier stream this one takes the place of. */
  'companyMap.events': defineRoute({ ...people, id: 'companyMap.events', method: 'GET', path: `${MAP}/events`, params: ofOrg, query: z.strictObject({ lastEventId: z.string().regex(/^[0-9]{1,19}$/).optional(), window: Id.optional(), page: Id.optional() }), response: { kind: 'sse' } }),
  'companyMap.create': defineRoute({ ...people, id: 'companyMap.create', method: 'POST', path: `${MAP}/entries`, params: ofOrg, body: CompanyMapCreate, response: CompanyMapDecided, status: 201, idempotency: 'supported', maxBodyBytes: L.entryBytes }),
  'companyMap.get': defineRoute({ ...reads, id: 'companyMap.get', method: 'GET', path: ENTRY, params: ofEntry, response: CompanyMapEntry }),
  'companyMap.change': defineRoute({ ...people, id: 'companyMap.change', method: 'PUT', path: ENTRY, params: ofEntry, body: CompanyMapChange, response: CompanyMapDecided, maxBodyBytes: L.entryBytes }),
  'companyMap.decide': defineRoute({ ...people, id: 'companyMap.decide', method: 'POST', path: ENTRY, params: ofEntry, body: CompanyMapDecide, response: CompanyMapDecided, idempotency: 'supported', maxBodyBytes: L.entryBytes }),
  /** `before`: the last decision that the caller has. */
  'companyMap.history': defineRoute({ ...reads, id: 'companyMap.history', method: 'GET', path: `${ENTRY}/history`, params: ofEntry, query: z.strictObject({ before: Id.optional() }), response: CompanyMapHistory }),
  'companyMap.tryEntry': defineRoute({ ...people, id: 'companyMap.tryEntry', method: 'POST', path: `${ENTRY}/try`, params: ofEntry, body: z.strictObject({ revision: Revision }), response: CompanyMapDecided }),
  'companyMap.try': defineRoute({ ...proposes, id: 'companyMap.try', method: 'POST', path: `${MAP}/try`, params: ofOrg, body: CompanyMapTry, response: CompanyMapTried, maxBodyBytes: L.entryBytes }),
  'companyMap.decideMany': defineRoute({ ...people, id: 'companyMap.decideMany', method: 'POST', path: `${MAP}/decisions`, params: ofOrg, body: CompanyMapDecideMany, response: CompanyMapDecidedMany, idempotency: 'supported' }),
  'companyMap.drafts': defineRoute({ ...proposes, id: 'companyMap.drafts', answerSeconds: 50, method: 'POST', path: `${MAP}/drafts`, params: ofOrg, body: CompanyMapDrafts, response: CompanyMapDrafted, idempotency: 'supported', maxBodyBytes: L.draftBytes }),
  /** It shows what is written now, also drafts: for a person in front of the page. */
  'companyMap.compare': defineRoute({ ...people, id: 'companyMap.compare', answerSeconds: 50, method: 'POST', path: `${MAP}/drafts/compare`, params: ofOrg, body: CompanyMapCompare, response: CompanyMapCompared, maxBodyBytes: L.draftBytes }),
} as const

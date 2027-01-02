/**
 * The knowledge bases of an area (KBS-2, #1995): documents that many agents share. Who may do what stands in each base, and whoever has nothing
 * to do with one hears that it is not there. docs/agents/knowledge-bases.md is the page.
 */
import { MOST_OF_A_FILE } from '@nexgile/agent-runtime/files'
import { addressOfPart, type Asker, BASE_ID, type BaseRefusal, BaseRefused, type BaseView, EVERY_AGENT, type FoundInBase, type GivenDocument, giverOf, type HowItSearches, isFromThere, LONGEST_EXAMPLE, type Looked as LookedFor, mayMake, MOST_EXAMPLES, MOST_IN_A_CHANGE, MOST_LABELS, type VersionSeen, whyNotRead, workflowIn } from '@nexgile/agent-runtime/knowledge-bases'
import { sourceIn } from '@nexgile/agent-runtime/knowledge-sources'
import { dayOf } from '@nexgile/agent-runtime/ledger'
import { baseCondition, changedSettings, fixedConditions } from '@nexgile/agent-runtime/search'
import { type BaseDocumentRow, type ChangeRow, type FileRow, isWebPage, type MadeBy, type SearchSettings, type SourceOfDocument } from '@nexgile/agent-runtime/store'
import { INFORMATION_CLASSES } from '@nexgile/agent-spec/classes'
import { AGE_DAYS, type AgeSetting, askedAs, valuesOf } from '@nexgile/agent-spec/documents'
import { KIND_WORDS, typesOfWord, wordOfType } from '@nexgile/agent-spec/file-kinds'
import { DocumentFieldsSchema, PACKAGE_LIMITS, READING_LEVELS, SEARCH_WAYS, type SearchAge, SearchAgeSchema } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import { hasFeature } from '../features.ts'
import type { Caller } from '../http/caller.ts'
import { HttpError, type HttpErrorCode } from '../http/errors.ts'
import { Day, Id, Name, Question, reason, RoleName, Search, Time } from '../http/fields.ts'
import { route, type RouteContext } from '../http/routes.ts'
import { GivenFile, savedAs, viewOfFile } from '../inbox/given-file.ts'
import { CameFrom, cameFrom } from '../runs/kept-in-bases.ts'
import { rolesOf, seesAllRuns } from '../runs/may-see.ts'
import { packagesForTitles, titlesIn } from '../runs/workflow-titles.ts'
import type { Runtime } from '../runtime.ts'
import { contentOf, lengthOf, refusedFile } from './files.ts'
import { namesIn, personOf } from './people.ts'
import { classStated } from './classes.ts'

const CODES: Record<BaseRefusal, HttpErrorCode> = {
  not_there: 'not_found', not_allowed: 'forbidden', exists: 'conflict', too_many: 'too_many', too_many_files: 'too_many', area_full: 'conflict', runtime_full: 'conflict', in_use: 'conflict', has_index: 'conflict', has_graph: 'conflict', bad_file: 'bad_request', file_too_large: 'too_large', twice: 'bad_request',
  not_waiting: 'conflict', is_gone: 'conflict', no_difference: 'conflict', bad_day: 'bad_request', bad_settings: 'bad_request', changed: 'conflict', bad_question: 'bad_request', bad_place: 'bad_request', too_many_questions: 'too_many', nothing_to_measure: 'conflict', bad_source: 'bad_request', host_inside: 'bad_request', host_never: 'bad_request', bad_sign_in: 'bad_request', source_exists: 'conflict', too_many_sources: 'too_many', from_source: 'conflict', stands_outside: 'conflict', index_away: 'unavailable', index_wrong: 'conflict', system_away: 'unavailable', system_wrong: 'conflict', place_gone: 'conflict', rights_there: 'conflict', no_browser: 'unavailable', area_stopped: 'conflict', too_many_tries: 'too_many',
}
/** What the desk refuses, as an answer of this program. `reason` says to programs what it was. */
export async function asked<T>(work: Promise<T>): Promise<T> {
  try {
    return await work
  } catch (error) {
    if (error instanceof BaseRefused) throw new HttpError(CODES[error.code], error.message, { reason: error.code, ...(error.code === 'too_many_files' && { headers: { 'retry-after': '10' } }) })
    throw error
  }
}

/** Who asks: a person, or a program with an access key, which has a role as well. */
export function askerOf(caller: Caller, area: string): Asker {
  if (caller.kind !== 'person' && caller.kind !== 'access_key') throw new HttpError('not_signed_in', 'Sign in first, or send an access key.')
  return { kind: caller.kind, id: caller.id, roles: rolesOf(caller, area) }
}

const BASES = '/api/v1/areas/:area/knowledge-bases'
export const ONE = `${BASES}/:base`
export const who = { kind: 'any_role' } as const
export const feature = 'knowledge' as const
export const BasePath = z.object({ area: z.string(), base: z.string() })
const BYTES = { type: 'application/octet-stream', max: MOST_OF_A_FILE }
/** Texts of a change stand in its body. Whoever has more sends them as files. */
const MOST_IN_A_BODY = 8 * 1024 * 1024
const MOST_ROLES = 50

const roles = z.array(RoleName).max(MOST_ROLES).transform((all) => [...new Set(all)])
const Agents = z
  .array(z.string().max(PACKAGE_LIMITS.id).regex(/^(\*|[a-z][a-z0-9-]*)$/, `is not the name of a package. "${EVERY_AGENT}" stands for every package`))
  .max(200)
  .transform((all) => (all.includes(EVERY_AGENT) ? [EVERY_AGENT] : [...new Set(all)]))
/** Each by its name: who writes into a base is known, and never "every package". */
const Writers = z.array(z.string().max(PACKAGE_LIMITS.id).regex(/^[a-z][a-z0-9-]*$/, 'is not the name of a package. Each package that may bring documents has to be named')).max(200).transform((all) => [...new Set(all)])
export const BaseId = z.string().max(63).regex(BASE_ID, 'has to be like refund-rules: small letters, digits and "-", with a letter at the beginning')
const About = z.string().trim().max(2000)
const once = (all: readonly string[]): string[] => [...new Set(all)]
/** As a package names it: `label: service`. */
export const Label = z.string().max(63).regex(BASE_ID, 'has to be like customer-service: small letters, digits and "-", with a letter at the beginning')
const Labels = z.array(Label).max(MOST_LABELS).transform((all) => once(all).sort())
const Examples = z.array(z.string().trim().min(1).max(LONGEST_EXAMPLE)).max(MOST_EXAMPLES).transform(once)
const NewBase = z.strictObject({
  /** The name under which packages know it: `base: refund-rules`. It stays. */
  id: BaseId,
  title: Name,
  about: About.default(''),
  /** Packages search all bases with a label as one: `label: service`. */
  labels: Labels.default([]),
  /** Questions that this base answers. With `about` they say for which questions it is chosen when it is one of several that are searched as one. */
  examples: Examples.default([]),
  /** The role whose people stand up for what the documents say. */
  owner: RoleName,
  /** Roles that bring documents and take them out. */
  editors: roles.default([]),
  /** Roles that search and read in it. */
  searchers: roles.default([]),
  /** Packages whose agents and workflows search in it. `*`: all of the area. */
  agents: Agents.default([]),
  /** Packages whose workflows may bring documents, and take out what they have brought. Nobody at the beginning. */
  writers: Writers.default([]),
  /** A new version answers only after its owner has approved it, and agents may decide by it only then. */
  needsApproval: z.boolean().default(false),
  /** A draft that somebody tries may search in it. */
  forTests: z.boolean().default(false),
  /** So many days an old version can be opened and gone back to. */
  keepDays: z.int().min(1).max(3650).default(365),
  /** How much is read on the pages of its documents that are pictures. Null: as the area says it. Its scans are read again when it changes. */
  reading: z.enum(READING_LEVELS).nullable().default(null),
})
/** What a change does not name stays as it is. */
const ChangedBase = z
  .strictObject({ title: Name, about: About, labels: Labels, examples: Examples, owner: RoleName, editors: roles, searchers: roles, agents: Agents, writers: Writers, needsApproval: z.boolean(), reading: z.enum(READING_LEVELS).nullable(), forTests: z.boolean(), keepDays: z.int().min(1).max(3650), /** `seen` of the answer that the caller has looked at. When the base says something else by now, nothing is changed. */ seen: z.string().max(100) })
  .partial()
  .refine(({ seen: _, ...all }) => Object.values(all).some((value) => value !== undefined), 'says nothing that shall change')

export const Maker = z.object({ kind: z.enum(['person', 'access_key', 'system']), id: z.string(), /** Of a person, of the source of the base that has brought it (`source:<id>`), or of the workflow whose step has (`workflow:<package>/<id>`). Null: it was none of these, or nobody knows it here any more. */ name: z.string().nullable() })
const May = z.object({ search: z.boolean(), change: z.boolean(), set: z.boolean(), give: z.boolean(), approve: z.boolean() })
const Base = z.object({
  id: z.string(),
  title: z.string(),
  about: z.string(),
  /** Packages search all bases with a label as one. */
  labels: z.array(z.string()),
  /** Questions that it answers. With `about` they say for which questions it is chosen when several bases are searched as one. */
  examples: z.array(z.string()),
  owner: z.string(),
  editors: z.array(z.string()),
  searchers: z.array(z.string()),
  agents: z.array(z.string()),
  /** Packages whose workflows bring documents, and take out what they have brought. */
  writers: z.array(z.string()),
  needsApproval: z.boolean(),
  forTests: z.boolean(),
  keepDays: z.int(),
  /** How much is read on the pages of its documents that are pictures: only the words, everything on them, or everything where the words are not sure. Null: as the area says it. */
  reading: z.enum(READING_LEVELS).nullable(),
  /** `empty`: nothing was brought yet. `reads`: documents are being read, and what was there before answers. `waits`: a new version waits for the owner. `unreadable`: some documents could not be read, and all others answer. `ready`: all of it answers. */
  state: z.enum(['empty', 'reads', 'waits', 'unreadable', 'ready']),
  /**
   * Where its parts are searched. Null: in the database of the Runtime. `read`: the documents stand in an index that the company has already, and nobody
   * changes them here. `write`: the documents are here, and their vectors stand in an index that the Runtime has made for them, with `texts` their texts, too.
   */
  index: z.object({ use: z.enum(['read', 'write']), store: z.string(), title: z.string(), /** Null: the Runtime has not made it yet. */ index: z.string().nullable(), texts: z.boolean() }).nullable(),
  /** The version that answers. 0: there is none yet. */
  inUse: z.int(),
  /** The newest version. One that is newer than `inUse` waits for the owner. After a base with the same name was deleted, the numbers go on where they were. */
  latest: z.int(),
  /** Of the version that answers. For whoever only searches in the base: those that they may read, and nothing says that there are others. */
  documents: z.int(),
  parts: z.int(),
  /** Where its documents come from: the kinds of its sources, such as `website` and `sharepoint`, `workflows` when steps of workflows have brought some of them, and `uploads` when people or programs have. */
  from: z.array(z.string()),
  /** Documents that are still being read. 0 for whoever only searches in the base. */
  waiting: z.int(),
  /** Documents that nobody could read. 0 for whoever only searches in the base. */
  unreadable: z.int(),
  /** For whoever changes documents: with its last change, fewer of its known questions find their right part. Null: as many or more do, nobody has measured it, or the caller does not change documents. */
  worse: z.object({ /** Of the measurement. */ number: z.int(), version: z.int(), lost: z.int(), won: z.int(), /** The version is the same as before, and another model compares the meaning. */ isOfModel: z.boolean() }).nullable(),
  /** Its meaning is compared slowly: the database has no index yet for so many parts, and compares a question with each of them. Null: it is not slow. `percent`: so much is read for the index that is being built, and null when that is not counted. */
  slow: z.object({ since: Time, isBuilding: z.boolean(), percent: z.int().nullable() }).nullable(),
  /** So many of its documents were read by an older version of the Runtime, which did not read every kind of file as well. `knowledge_bases.read_again` has them read again. Null: the caller does not change the base. */
  readBefore: z.int().nullable(),
  /** What the caller may do with it. */
  may: May,
  /**
   * The agents and workflows that search in it, for whoever looks after the base or sees the whole area. `brings`: a step of this workflow puts
   * documents there or takes them out. One that also searches there stands here twice. `label`: its package does not name the base and searches all
   * bases with this label.
   */
  users: z.array(z.object({ package: z.string(), kind: z.enum(['agent', 'workflow', 'package']), id: z.string(), title: z.string(), brings: z.literal(true).optional(), label: z.string().optional() })),
  madeBy: Maker,
  madeAt: Time,
  /** Of its documents or its settings. */
  changedAt: Time,
  /** Send it along with `knowledge_bases.set`: when somebody else was faster, nothing is changed. */
  seen: z.string(),
})
/** How much the age of a document counts: half as much after so many days, and never less than `floor`. `field`: only for the day `field`, its name. */
export const Age = z.object({ days: z.int(), floor: z.number(), day: z.enum(AGE_DAYS), field: z.string().nullable() })
/** `age` of a read in a package: `{"counts": "much"}`, or `{"halfAfterDays": 90, "neverBelow": 0.2, "field": "valid from"}`. */
export const AgeInWords = z.object({
  counts: z.enum(['not_at_all', 'a_little', 'much']).nullable(),
  halfAfterDays: z.int().nullable(),
  neverBelow: z.number().nullable(),
  day: z.enum(['changed', 'made']).nullable(),
  field: z.string().nullable(),
})
type AgeWords = z.output<typeof AgeInWords>
export const inWords = (age: SearchAge): AgeWords => ({ counts: age.counts ?? null, halfAfterDays: age.half_after_days ?? null, neverBelow: age.never_below ?? null, day: age.day ?? null, field: age.field ?? null })
const ofWords = ({ counts, halfAfterDays, neverBelow, day, field }: Partial<AgeWords>): SearchAge => ({
  ...(counts && { counts }), ...(halfAfterDays != null && { half_after_days: halfAfterDays }), ...(neverBelow != null && { never_below: neverBelow }), ...(day && { day }), ...(field != null && { field }),
})
/** How much newer documents count more in one search. Left out: as the settings say it. */
export const AgeOfSearch = {
  /** As the settings of a base say it. Null: their age does not count. */
  age: changedSettings.shape.age,
  /** In place of `age`: in the words of a package, as in `{"counts": "much"}`. What it leaves out of the day is as the settings say it. */
  ageAsRead: AgeInWords.partial().superRefine((words, ctx) => SearchAgeSchema.safeParse(ofWords(words)).error?.issues.forEach(({ message }) => ctx.addIssue({ code: 'custom', message }))).optional(),
}
export const askedAge = ({ age, ageAsRead }: { age?: AgeSetting | null | undefined; ageAsRead?: Partial<AgeWords> | undefined }): { age?: SearchAge } => (ageAsRead ? { age: ofWords(ageAsRead) } : age === undefined ? {} : { age: askedAs(age) })
/** So many documents have each of the days by which their age can count. */
export const Days = z.object({ documents: z.int(), changed: z.int(), made: z.int(), fields: z.array(z.object({ name: z.string(), documents: z.int() })) })
/** How a base is searched. What each of them does stands in docs/agents/knowledge-bases.md. */
export const Searching = z.object({
  by: z.enum(SEARCH_WAYS),
  meaning: z.number(),
  limit: z.int(),
  least: z.number(),
  alike: z.enum(['keep', 'once']),
  sort: z.boolean(),
  draft: z.boolean(),
  draftUsd: z.number(),
  /** Newer documents count more: half as much after so many days, and never less than `floor`. Null: the age of a document does not count. */
  age: Age.nullable(),
  where: z.array(z.object({ field: z.string(), is: baseCondition.shape.is, values: z.array(z.string()), today: z.boolean(), orEmpty: z.boolean() })),
  length: z.int(),
  shared: z.int(),
})
const HowSearched = z.object({
  /** The number of the newest version. 0: there is none yet. */
  version: z.int(),
  /** Of the newest version, or of an empty base for its first one. */
  settings: Searching,
  /** The base is from before there were settings: what a read of a package leaves out means these. Whoever changes one of them keeps all of them. */
  isEarlier: z.boolean(),
  /** Of the version that answers, while a newer one waits for the owner. */
  answering: z.object({ version: z.int(), settings: Searching }).nullable(),
  /**
   * Documents are being read once more. `settings`: all of them, because another length of the parts is wanted. `read_again`: those that an older version
   * of the Runtime had read, for the settings of now. Until that is done, everybody finds what they found before.
   */
  rebuild: z.object({ what: z.enum(['settings', 'read_again']), settings: Searching, by: Maker, at: Time, documents: z.int(), read: z.int(), /** Read, and without their vectors yet. */ waiting: z.int() }).nullable(),
  /** So many documents were read by an older version of the Runtime, which did not read every kind of file as well: they can be read again. Null: the caller does not change the base. */
  readBefore: z.int().nullable(),
  /** What the drafted answers of this day cost. */
  drafts: z.object({ day: Day, usd: z.string(), drafts: z.int() }),
  /** Whether the area has a model for the meaning, for the second sort, and for the drafts. Without one, the setting changes nothing. `meaning` is also true when the store of the index compares it itself. */
  models: z.object({ meaning: z.boolean(), sorts: z.boolean(), drafts: z.boolean() }),
  /** Send it along with a change: when somebody else was faster, nothing is changed. */
  seen: z.string(),
})
export const Found = z.object({
  document: z.object({ name: z.string(), title: z.string(), address: z.string().nullable(), version: z.int(), /** When this version came. Null: the base does not keep it any more. */ at: Time.nullable() }),
  /** Of the part in its document, from 1. */
  number: z.int(),
  place: z.string(),
  /** Where a person reads this part in the original: below its heading on a page of a website, or the document. */
  address: z.string().nullable(),
  /** It comes from outside. */
  text: z.string(),
  by: z.enum(SEARCH_WAYS),
  /** How well it fits, from 0 to 1. For a base from before there were settings it says nothing but the order. */
  score: z.number(),
  /**
   * What the age of its document made of the score: `fits`, how well the part fits by its place, times `weight`. `day`: the one that counted, null when the
   * document has none. `place`: where it stood before that, from 1. Null: the age did not count.
   */
  aged: z.object({ fits: z.number(), weight: z.number(), day: Day.nullable(), place: z.int() }).nullable(),
  /** Its places in the list of the words and in that of the meaning, from 1. Null: it is not in that list. */
  inWords: z.int().nullable(),
  inMeaning: z.int().nullable(),
  /** How much it says the same as the question, up to 1. */
  likeness: z.number().nullable(),
  /** Names of other documents that say the same. */
  alsoIn: z.array(z.string()),
  /** The words of the question that stand in it, in some form. */
  words: z.array(z.string()),
  /** What somebody has said of this part for this question. Null: nothing, or the caller does not change documents. */
  is: z.enum(['right', 'wrong']).nullable(),
})
const NamedDocument = z.object({ name: z.string(), title: z.string(), what: z.enum(['added', 'changed', 'removed']) })
const Version = z.object({
  number: z.int(),
  /** `change`: documents came, changed or went. `back`: those of `backTo` once more. `refused`: what answered before, after the owner had refused what waited. `settings`: the same documents, searched in another way. `read_again`: `changed` of them had been read by an older version of the Runtime, and have better parts now. */
  what: z.enum(['change', 'back', 'refused', 'settings', 'read_again']),
  backTo: z.int().nullable(),
  /** So many documents came, changed or went, and so many are there. Null: the caller only searches in the base. */
  added: z.int().nullable(),
  changed: z.int().nullable(),
  removed: z.int().nullable(),
  documents: z.int().nullable(),
  parts: z.int().nullable(),
  /** A few of the documents that are different. Empty for whoever does not change documents. */
  named: z.array(NamedDocument),
  by: Maker,
  at: Time,
  /** `answers`: the one that answers now. `waits`: its owner has not said anything. `refused`: it never answers. `before`: it answered once. */
  state: z.enum(['answers', 'waits', 'refused', 'before']),
  answersFrom: Time.nullable(),
  /** What its owner has said: the last day on which agents may decide by it, or why they refused it. */
  decision: z.object({ by: Maker, at: Time, note: z.string().nullable(), until: z.string().nullable() }).nullable(),
  /** Its documents were deleted, because it is too old. */
  isGone: z.boolean(),
  /** How it is searched. Null: as the reads of the packages say it. */
  settings: Searching.nullable(),
})
const Change = z.object({
  number: z.int(),
  by: Maker,
  at: Time,
  /** Null: some of its documents are still being read. Nothing of it answers before all are. */
  endedAt: Time.nullable(),
  /** The version that it has made. Null: not yet, or nothing is different. */
  version: z.int().nullable(),
  /** Documents that it brought. */
  put: z.int(),
  /** Those of them that say the same as before. */
  same: z.int(),
  unreadable: z.int(),
  removed: z.int(),
  waiting: z.int(),
})
const Document = z.object({
  /** It names the document: the next text under it is a new version of the same one. */
  name: z.string(),
  title: z.string(),
  /** Where a person finds the original. */
  address: z.string().nullable(),
  /** When it was changed where it comes from. */
  changedOn: z.string().nullable(),
  /** When it was made there. Null: nobody has said it. */
  madeOn: z.string().nullable(),
  /** The website or the place in a document system that keeps it up to date: nobody can write another text for it here. Null: people, programs and workflows bring it. */
  source: z.object({ id: z.string(), title: z.string(), /** `website`, or the document system: `sharepoint`. */ kind: z.string(), /** Of a document system: the names of its folders there. */ folder: z.string().nullable() }).nullable(),
  /** The step of a workflow has brought it: which one, and the run. Null: people, programs or a source have. */
  cameFrom: CameFrom.nullable(),
  /** The version in which this text came. */
  version: z.int(),
  /** Of its file, as somebody gave it. */
  type: z.string(),
  /** What a person calls that. A page that a source has brought is `web`, though only its text is kept. */
  kind: z.enum(KIND_WORDS),
  bytes: z.int(),
  parts: z.int(),
  words: z.int(),
  /** What the reading noticed, in sentences for the agent, such as a picture without a text. */
  notes: z.array(z.string()),
  /** The same in codes, for people in their own language. Null: nobody wrote them down for this one. */
  noticed: z.array(z.object({ code: z.string(), count: z.int() })).nullable(),
  /** Something of the file is not in its text. */
  isInPart: z.boolean(),
  /**
   * What a program has recognised on pages that are pictures: so many of them, `on` with their numbers in a PDF or a TIFF, so many words, and how many of
   * these are not sure. `certainty` says how sure the program was of a word, from 0 to 100. Null: the text stands in the file itself.
   */
  recognised: z.object({ pages: z.int(), on: z.array(z.int()), words: z.int(), unsure: z.int(), certainty: z.number() }).nullable(),
  /** What looks like an order to a model, in a page of a website and in what a workflow has brought: `speaks_to_model`, `unseen_text`, `invisible_characters`. It goes to an agent with a mark, and never as an order. */
  marks: z.array(z.string()),
  /** `role:hr`, `person:<id>`. Null: whoever may search in the base. Not there for whoever does not change documents, and for a document that has its rights from the system that it comes from. */
  readers: z.array(z.string()).nullable().optional(),
  /** The system from which it comes says who may read it, and nobody can say it here. */
  isReadAsThere: z.boolean(),
  /** What is known about it beside its text, such as its country: what the head of its file says, and what somebody has said of it. A read can take only documents of which these fit. */
  fields: z.record(z.string(), z.array(z.string())),
  /** Of these, what somebody has said. The rest is in the file. */
  said: z.array(z.string()),
})

/** The titles of sources whose system did not say now who may read some of their documents. Those are left out. */
export const NotAsked = z.array(z.string())
/** "Rückgabe" from a Mac has other bytes than from Windows, and is the same document. */
export const DocumentName = z.string().normalize('NFC').trim().min(1).max(500).regex(/^[^\p{Cc}\p{Cs}]*$/u, 'has signs in it that nobody can see')
const Title = Name
const Address = z.url({ protocol: /^https?$/, error: 'is not the address of a page: https://intranet.example.com/rules' }).max(2000)
const ChangedOn = z.iso.datetime({ offset: true, error: 'is not a time such as 2027-01-31T08:00:00Z' }).transform((text) => new Date(text)).refine((at) => at.getUTCFullYear() >= 1 && at.getUTCFullYear() <= 9999, 'is not a time such as 2027-01-31T08:00:00Z')
const Reader = z.string().max(300).regex(/^(role:[a-z][a-z0-9-]{0,63}|person:[^\p{Cc}\p{Cs}]{1,200})$/u, 'is not a reader: role:hr, or person: and the id of a person')
const Readers = z.array(Reader).min(1, 'names nobody. Say null or "all" when whoever searches in the base may read it').max(200).transform((all) => [...new Set(all)])
const Fields = DocumentFieldsSchema.transform((fields) => Object.fromEntries(Object.entries(fields).map(([name, value]) => [name, valuesOf(value) ?? []])))
export const VersionNumber = z.coerce.number().int().min(1).max(2_147_483_647)
export const limit = (usual: number, most: number) => z.coerce.number().int().min(1).max(most).default(usual)
/** So many seconds the answer waits for the end of the reading. Most documents are read in one. */
const wait = z.coerce.number().int().min(0).max(30).default(10)
const note = z.string().trim().max(2000).nullable().default(null).transform((text) => text || null)

export type Context = Pick<RouteContext<{ area: string; base: string }>, 'runtime' | 'area' | 'caller' | 'params'>
export const at = ({ area, caller, params: { base } }: Context) => [area, askerOf(caller, area), base] as const

/** Makers with the names of the people among them. */
export async function makersIn(runtime: Runtime, area: string, all: ReadonlyArray<MadeBy | null>): Promise<(one: MadeBy) => z.input<typeof Maker>> {
  const names = await namesIn(runtime, area, all.flatMap((one) => (one?.kind === 'person' ? [one.id] : [])))
  const titles = await runtime.sourcesOfBases.titles(area, all.flatMap((one) => (one && sourceIn(one)) ?? []))
  const workflows = all.some((one) => one && workflowIn(one)) ? titlesIn(await packagesForTitles(runtime, area)).workflow : null
  const titleOf = (one: MadeBy): string | null | undefined => {
    const made = workflowIn(one)
    return made ? workflows?.(made.package, made.workflow) : titles.get(sourceIn(one) ?? '')
  }
  return ({ kind, id }) => ({ kind, id, name: (kind === 'person' ? names.get(id) : titleOf({ kind, id })) ?? null })
}
const person = (id: string): MadeBy => ({ kind: 'person', id })

async function viewsOf({ runtime, area, caller }: Pick<Context, 'runtime' | 'area' | 'caller'>, all: readonly BaseView[]): Promise<Array<z.input<typeof Base>>> {
  const maker = await makersIn(runtime, area, all.map(({ madeBy }) => madeBy))
  const hearsMore = (base: BaseView): boolean => base.may.change || base.may.set || seesAllRuns(caller, area)
  return all.map((base) => ({ ...base, madeBy: maker(base.madeBy), users: hearsMore(base) ? base.users : [] }))
}
const viewOf = async (ctx: Context, base: BaseView) => (await viewsOf(ctx, [base]))[0]!

async function changesOf({ runtime, area }: Pick<Context, 'runtime' | 'area'>, all: readonly ChangeRow[]): Promise<Array<z.input<typeof Change>>> {
  const maker = await makersIn(runtime, area, all.map(({ madeBy }) => madeBy))
  return all.map(({ madeBy, madeAt, ...change }) => ({ ...change, by: maker(madeBy), at: madeAt }))
}
/** The change once its documents are read, or as it is when the caller has waited long enough. */
async function afterReading(ctx: Context & Pick<RouteContext, 'request'>, change: ChangeRow, seconds: number) {
  const [area, asker, base] = at(ctx)
  return (await changesOf(ctx, [await asked(ctx.runtime.bases.whenRead(area, asker, base, change, seconds * 1000, ctx.request.signal))]))[0]!
}

async function versionsOf({ runtime, area }: Pick<Context, 'runtime' | 'area'>, all: readonly VersionSeen[], inUse: number): Promise<Array<z.input<typeof Version>>> {
  const maker = await makersIn(runtime, area, all.flatMap(({ madeBy, decidedBy }) => [madeBy, decidedBy === null ? null : person(decidedBy)]))
  return all.map(({ madeBy, madeAt, decidedBy, decidedAt, note: said, approvedUntil, refusedAt, ...version }) => ({
    ...version, by: maker(madeBy), at: madeAt,
    state: refusedAt ? 'refused' : version.number === inUse ? 'answers' : version.answersFrom === null ? 'waits' : 'before',
    decision: decidedBy === null ? null : { by: maker(person(decidedBy)), at: decidedAt!, note: said, until: approvedUntil },
  }))
}
/** The sources that have brought some of these documents, by the names of the documents. */
const sourcesOf = ({ runtime, area }: Pick<Context, 'runtime' | 'area'>, all: readonly BaseDocumentRow[]) => runtime.sourcesOfBases.ofDocuments(area, all.flatMap(({ name, about: { source } }) => (source ? [{ name, source }] : [])))
const documentOf = ({ name, title, about, parts, words, readers }: BaseDocumentRow, seesReaders: boolean, sources: ReadonlyMap<string, SourceOfDocument>, came: ReadonlyMap<string, z.input<typeof CameFrom>>): z.input<typeof Document> => ({
  name, title, address: about.address, changedOn: about.changedAt, madeOn: about.madeAt ?? null, version: Number(about.version), type: about.type, kind: isWebPage({ name, about }) ? 'web' : wordOfType(about.type), bytes: about.bytes, parts, words, notes: about.notes, noticed: about.noticed, isInPart: about.isInPart, recognised: about.recognised ?? null, marks: about.page?.marks ?? about.kept?.marks ?? [], source: sources.get(name) ?? null, cameFrom: came.get(name) ?? null, fields: about.fields, said: Object.keys(about.set), isReadAsThere: isFromThere(readers), ...(seesReaders && !isFromThere(readers) && { readers }),
})
export const foundOf = ({ document: { name, title, address, version, at: cameAt }, ...part }: FoundInBase): z.input<typeof Found> => ({ document: { name, title, address, version: Number(version), at: cameAt }, ...part })
/** What is left out stays as it is, and so does what was sent without a value. */
export const named = (changed: { [Name in keyof SearchSettings]?: SearchSettings[Name] | undefined }): Partial<SearchSettings> => Object.fromEntries(Object.entries(changed).filter(([, value]) => value !== undefined))
async function howOf({ runtime, area }: Pick<Context, 'runtime' | 'area'>, { rebuild, ...how }: HowItSearches): Promise<z.input<typeof HowSearched>> {
  const maker = await makersIn(runtime, area, [rebuild?.madeBy ?? null])
  return { ...how, rebuild: rebuild && { what: rebuild.what, settings: rebuild.settings, by: maker(rebuild.madeBy), at: rebuild.madeAt, documents: rebuild.documents, read: rebuild.read, waiting: rebuild.waiting } }
}
async function peopleAmong({ runtime, area }: Pick<Context, 'runtime' | 'area'>, readers: readonly string[]): Promise<Array<{ id: string; name: string | null }>> {
  const people = readers.flatMap((reader) => (reader.startsWith('person:') ? [reader.slice('person:'.length)] : []))
  const names = people.length === 0 ? new Map<string, string>() : await namesIn(runtime, area, people)
  return people.map((id) => ({ id, name: names.get(id) ?? null }))
}
const seesReaders = async (ctx: Context) => (await asked(ctx.runtime.bases.get(...at(ctx)))).may.change

export const timeZoneOf = ({ settings }: Runtime, area: string): string => settings.areas.find(({ id }) => id === area)!.timeZone
/** What somebody looks for among the documents of a version. */
const Looked = {
  /** A part of the title or of the name. */
  search: Search.transform((text) => text.normalize('NFC')).optional(),
  /** What its file is: `pdf`, `word`, `text`. */
  kind: z.enum(KIND_WORDS).optional(),
  /** `in_part`: something of the file is not in the text. `own_readers`: not everybody who searches in the base may read them. */
  only: z.enum(['in_part', 'own_readers']).optional(),
}
const lookedFor = ({ search, kind, only }: { search?: string | undefined; kind?: (typeof KIND_WORDS)[number] | undefined; only?: 'in_part' | 'own_readers' | undefined }): LookedFor => ({ words: search ?? null, types: kind === undefined ? null : typesOfWord(kind), only: only ?? null })

export const ofDocument = z.object({ name: DocumentName, version: VersionNumber.optional() })

export const knowledgeBaseRoutes = [
  // ── The bases ──────────────────────────────────────────────────────────────
  route({
    id: 'knowledge_bases.list',
    method: 'GET',
    path: BASES,
    who,
    feature,
    summary: 'The knowledge bases that the caller may see: all of them for a builder, an operator, an auditor and an administrator, and for others those in which a role of theirs is named.',
    params: z.object({ area: z.string() }),
    answer: z.object({ /** Of the area: times are shown in it. */ timeZone: z.string(), bases: z.array(Base), mayMake: z.boolean() }),
    async handle(ctx) {
      const { runtime, area, caller } = ctx
      const asker = askerOf(caller, area)
      return { timeZone: timeZoneOf(runtime, area), bases: await viewsOf(ctx, await asked(runtime.bases.list(area, asker))), mayMake: mayMake(asker) }
    },
  }),
  route({
    id: 'knowledge_bases.make',
    method: 'POST',
    path: BASES,
    who: { kind: 'roles', roles: ['administrator', 'builder'] },
    feature,
    summary: 'Makes a knowledge base, which is empty then. A package searches in it by its `id`. The record of the area names who made it.',
    params: z.object({ area: z.string() }),
    body: NewBase,
    answer: Base,
    status: 201,
    errors: ['conflict', 'too_many'],
    handle: async ({ runtime, area, caller, body, params }) => viewOf({ runtime, area, caller, params: { ...params, base: body.id } }, await asked(runtime.bases.make(area, askerOf(caller, area), body))),
  }),
  route({
    id: 'knowledge_bases.get',
    method: 'GET',
    path: ONE,
    who,
    feature,
    summary: 'One knowledge base: who may do what with it, how much is in it, and which agents and workflows search in it.',
    params: BasePath,
    answer: Base.extend({ /** Of the area: times are shown in it. */ timeZone: z.string(), /** The largest file that it takes, in bytes. */ mostOfAFile: z.int(), /** The age of a document counts by the day in this field, and in the newest version no document has one. Then all count alike. Null: some have one, or the caller does not change the base. */ withoutDays: z.string().nullable() }),
    handle: async (ctx) => {
      await ctx.runtime.areaSettings.look()
      const { withoutDays, ...base } = await asked(ctx.runtime.bases.get(...at(ctx)))
      return { ...(await viewOf(ctx, base)), timeZone: timeZoneOf(ctx.runtime, ctx.area), mostOfAFile: ctx.runtime.files.mostOf(ctx.area), withoutDays }
    },
  }),
  route({
    id: 'knowledge_bases.choices',
    method: 'GET',
    path: '/api/v1/areas/:area/knowledge-base-choices',
    who,
    feature,
    summary: 'What somebody chooses from when they make a knowledge base or say who may do what with it: the roles of the area, with the number of people who have each, and the packages, also those that nobody has activated yet. For an administrator, a builder, and the owner of a base.',
    params: z.object({ area: z.string() }),
    answer: z.object({ /** `people` 0: a base or the settings of the area name the role, and nobody has it now, or nobody of them has signed in yet. */ roles: z.array(z.object({ role: z.string(), people: z.int() })), packages: z.array(z.object({ name: z.string(), title: z.string() })) }),
    async handle({ runtime, area, caller }) {
      const used = await asked(runtime.bases.choices(area, askerOf(caller, area)))
      // a person has their roles from their first sign-in on, and the bases of a new area are made before that
      const later = Object.keys(runtime.settings.areas.find(({ id }) => id === area)!.roles).filter((role) => !used.some((one) => one.role === role))
      const roles = [...used, ...later.map((role) => ({ role, people: 0 }))].toSorted((a, b) => (a.role < b.role ? -1 : 1))
      // a package names its bases before its first release is active here, and one that a base does not know cannot always be activated
      const packages = new Map((await runtime.releases.inUseOrNew(area)).map(({ manifest: { name, title } }) => [name, title]))
      return { roles, packages: [...packages].map(([name, title]) => ({ name, title })).toSorted((a, b) => (a.name < b.name ? -1 : 1)) }
    },
  }),
  route({
    id: 'knowledge_bases.set',
    method: 'PATCH',
    path: ONE,
    who,
    feature,
    summary: 'Changes the name, the roles, the packages or the rules of a knowledge base. For its owner and an administrator; only an administrator gives it another owner. The record of the area has what was before and after.',
    params: BasePath,
    body: ChangedBase,
    answer: Base,
    errors: ['conflict'],
    async handle(ctx) {
      const { seen, ...changed } = ctx.body
      return viewOf(ctx, await asked(ctx.runtime.bases.set(...at(ctx), changed, { ...(seen !== undefined && { seen }) })))
    },
  }),
  route({
    id: 'knowledge_bases.delete',
    method: 'DELETE',
    path: ONE,
    who,
    feature,
    summary: 'Deletes a knowledge base with all of its documents, files and versions. For its owner and an administrator. While an agent or a workflow searches in it, it is refused, and the answer names them.',
    params: BasePath,
    answer: null,
    errors: ['conflict'],
    handle: (ctx) => asked(ctx.runtime.bases.remove(...at(ctx))),
  }),

  // ── Documents ──────────────────────────────────────────────────────────────
  route({
    id: 'knowledge_bases.documents',
    method: 'GET',
    path: `${ONE}/documents`,
    who,
    feature,
    summary: 'The documents of a version by their names: all of them for whoever changes documents, and for others those that they may read.',
    params: BasePath,
    query: z.object({ /** The one that answers, when it is left out. */ version: VersionNumber.optional(), ...Looked, /** `next` of the page before. */ after: z.string().min(1).max(500).optional(), limit: limit(50, 200) }),
    answer: z.object({ version: z.int(), /** So many fit, on this page and on all others. */ count: z.int(), documents: z.array(Document), next: z.string().nullable(), notAsked: NotAsked }),
    errors: ['conflict'],
    async handle(ctx) {
      const { version, after, limit: most, ...looked } = ctx.query
      const sees = await seesReaders(ctx)
      const { documents, ...found } = await asked(ctx.runtime.bases.documents(...at(ctx), { ...(version !== undefined && { version }), ...lookedFor(looked), after: after ?? null, limit: most }))
      const [sources, came] = await Promise.all([sourcesOf(ctx, documents), cameFrom(ctx, documents)])
      return { ...found, documents: documents.map((one) => documentOf(one, sees, sources, came)) }
    },
  }),
  route({
    id: 'knowledge_bases.put_document',
    method: 'PUT',
    path: `${ONE}/documents`,
    who,
    feature,
    summary: 'Brings one document: the body is its file, as PDF, Word, web page, Markdown, table or text. A document with this name gets a new version. It is read in the background, and answers when `version` of the change is there. For the owner, the editors and an administrator.',
    params: BasePath,
    query: z.object({
      /** It names the document, also when its text is another one the next time. */
      name: DocumentName,
      /** What its file is called: rules.pdf. Left out: like the document. */
      file: z.string().min(1).max(1000).optional(),
      /** Left out: what the head of a Markdown file says, else as it is now, and for a new document the name of its file. */
      title: Title.optional(),
      /** Where a person finds the original. Left out: as it is now. */
      address: Address.optional(),
      /** When it was changed where it comes from. */
      changed_on: ChangedOn.optional(),
      /** When it was made where it comes from. Left out: what its file says of itself, else as it is now. */
      made_on: ChangedOn.optional(),
      /** Who may read it: `role:hr,person:<id>`, or `all`. Left out: as before. */
      readers: z.string().max(10_000).transform((text) => (text === 'all' ? ('all' as const) : text.split(',').map((one) => one.trim()))).pipe(z.union([z.literal('all'), Readers])).optional(),
      /** What is known about it beside its text, as JSON: `{"country": ["DE", "AT"]}`. Left out: as it is now. `{}`: nothing but what its own head says. */
      fields: z.string().max(50_000).transform((text, ctx) => {
        try {
          return JSON.parse(text) as unknown
        } catch {
          ctx.addIssue({ code: 'custom', message: 'is no JSON such as {"country": "DE"}' })
          return z.NEVER
        }
      }).pipe(Fields).optional(),
      type: z.string().max(200).optional(),
      /** SHA-256 of the file, in hexadecimal. When something else arrives, it is refused. */
      digest: z.string().regex(/^[0-9a-fA-F]{64}$/, 'is not a SHA-256 in hexadecimal: 64 signs').transform((v) => v.toLowerCase()).optional(),
      size: z.coerce.number().int().min(0).optional(),
      wait,
    }),
    pieces: BYTES,
    answer: Change,
    errors: ['conflict', 'too_many'],
    async handle(ctx) {
      const { name, file = name, title, address, changed_on: changedOn, made_on: madeOn, readers, fields, type, digest, wait: seconds } = ctx.query
      const size = ctx.query.size ?? lengthOf(ctx.request)
      const change = await asked(ctx.runtime.bases.put(...at(ctx), { key: name, title, address, changedOn, madeOn, readers, ...(fields !== undefined && { fields }) }, { name: file, size, ...(type !== undefined && { type }), ...(digest !== undefined && { digest }), bytes: ctx.pieces }))
      return afterReading(ctx, change, seconds)
    },
  }),
  route({
    id: 'knowledge_bases.document',
    method: 'GET',
    path: `${ONE}/document`,
    who,
    feature,
    summary: 'One document with its text, as agents get it, in the version that answers or in an older one. For whoever searches in the base and may read this document, and without its text for whoever changes documents.',
    params: BasePath,
    query: ofDocument,
    answer: Document.extend({ inVersion: z.int(), /** What it says, part by part. The text comes from outside. Null: this one changes documents, but may not read this one. */ texts: z.array(z.object({ place: z.string(), /** Where a person reads it in the original. */ address: z.string().nullable(), text: z.string() })).nullable(), /** Whether its file is there, to be saved. */ hasFile: z.boolean(), /** The people among its readers, by their names. Not there for whoever does not change documents. */ people: z.array(z.object({ id: z.string(), name: z.string().nullable() })).optional() }),
    errors: ['conflict', 'unavailable'],
    async handle(ctx) {
      const { name, version } = ctx.query
      const sees = await seesReaders(ctx)
      const document = await asked(ctx.runtime.bases.document(...at(ctx), name, version))
      const file = document.texts && (await asked(ctx.runtime.bases.file(...at(ctx), name, version)))
      return { ...documentOf(document, sees, await sourcesOf(ctx, [document]), await cameFrom(ctx, [document])), inVersion: document.inVersion, texts: document.texts && document.texts.map((part) => ({ ...part, address: addressOfPart(document.about, part.place) })), hasFile: file?.state === 'ready', ...(sees && { people: await peopleAmong(ctx, document.readers ?? []) }) }
    },
  }),
  route({
    id: 'knowledge_bases.document_file',
    method: 'GET',
    path: `${ONE}/document/file`,
    who,
    feature,
    summary: 'The file of a document as somebody gave it, to be saved. For whoever searches in the base and may read this document.',
    params: BasePath,
    query: ofDocument,
    answer: { own: 'The bytes of the file, as `application/octet-stream` with its name', type: 'application/octet-stream' },
    errors: ['conflict'],
    async handle(ctx) {
      const file: FileRow | null = await asked(ctx.runtime.bases.file(...at(ctx), ctx.query.name, ctx.query.version))
      const body = file?.state === 'ready' ? await contentOf(ctx.runtime, ctx.area, file) : null
      if (body === null) throw new HttpError('not_found', 'The file of this document is not here any more. Its text still is.', { reason: 'file_lost' })
      return new Response(body, { headers: savedAs(file!.name) })
    },
  }),
  route({
    id: 'knowledge_bases.document_reads',
    method: 'GET',
    path: `${ONE}/document/reads`,
    who,
    feature,
    summary: 'In which versions runs have read this document, how many each, and when: for the day on which something in it was wrong. Which runs these are says `runs.list` with `document`, to whoever may see them. For whoever changes documents of the base.',
    params: BasePath,
    query: z.object({ name: DocumentName }),
    answer: z.object({
      /** What the filter of the runs takes as `document`. */
      document: z.string(),
      /** The one that was read last first. Empty: no run has read it, of those whose record is still there. Tries and tests do not count. */
      versions: z.array(z.object({ version: z.string(), runs: z.int(), /** Of them, not over yet. */ open: z.int(), first: z.iso.datetime(), last: z.iso.datetime() })),
    }),
    async handle(ctx) {
      const { document, versions } = await asked(ctx.runtime.bases.readsOf(...at(ctx), ctx.query.name))
      return { document, versions: versions.map(({ first, last, ...one }) => ({ ...one, first: first.toISOString(), last: last.toISOString() })) }
    },
  }),
  route({
    id: 'knowledge_bases.set_readers',
    method: 'PUT',
    path: `${ONE}/document/readers`,
    who,
    feature,
    summary: 'Says who may read a document from now on, in every version: a search of others does not find it, and says nothing about it. For the owner, the editors and an administrator.',
    params: BasePath,
    query: z.object({ name: DocumentName }),
    body: z.strictObject({
      /** Null: whoever may search in the base. */
      readers: Readers.nullable(),
      /** The readers that somebody has seen before. When somebody else has changed them since, nothing happens and the answer is 409 with the reason `changed`. */
      was: Readers.nullable().optional(),
    }),
    errors: ['conflict'],
    answer: null,
    handle: (ctx) => asked(ctx.runtime.bases.setReaders(...at(ctx), ctx.query.name, ctx.body.readers, ctx.body.was)),
  }),
  route({
    id: 'knowledge_bases.erase',
    method: 'DELETE',
    path: `${ONE}/document`,
    who,
    feature,
    summary: 'Takes a document out of every version for ever, with its files: what must not be kept, such as the data of a person. To take it out of the next version only, send a change with `remove`. For the owner and an administrator.',
    params: BasePath,
    query: z.object({ name: DocumentName }),
    answer: null,
    handle: (ctx) => asked(ctx.runtime.bases.erase(...at(ctx), ctx.query.name)),
  }),

  // ── Files and changes ──────────────────────────────────────────────────────
  route({
    id: 'knowledge_bases.begin_file',
    method: 'POST',
    path: `${ONE}/files`,
    who,
    feature,
    summary: 'Takes in a file for a change, or its first bytes. The answer has its number, which the change names, and says how much is here. For whoever changes documents.',
    params: BasePath,
    query: z.object({
      name: z.string().min(1).max(1000),
      /** Of the whole file, in bytes. Left out: the file is what comes with this request. */
      size: z.coerce.number().int().min(0).optional(),
      digest: z.string().regex(/^[0-9a-fA-F]{64}$/, 'is not a SHA-256 in hexadecimal: 64 signs').transform((v) => v.toLowerCase()).optional(),
      type: z.string().max(200).optional(),
      /** The class of its information, such as `protected`, where the area has rules for classes. A marking in the file can say a higher one. */
      class: z.enum(INFORMATION_CLASSES).optional(),
    }),
    pieces: BYTES,
    answer: GivenFile,
    status: 201,
    errors: ['conflict', 'too_many'],
    async handle(ctx) {
      const { runtime, area, query, request } = ctx
      const [, asker, base] = at(ctx)
      await asked(runtime.bases.mayChange(area, asker, base))
      const begun = await runtime.files.begin({ areaId: area, by: giverOf(asker), ...query, class: classStated(runtime, area, query.class), size: query.size ?? lengthOf(request), forBase: true })
      if (begun.kind === 'refused') throw refusedFile(begun)
      return afterBytes(ctx, asker, begun.file.id, 0)
    },
  }),
  route({
    id: 'knowledge_bases.go_on_with_file',
    method: 'PATCH',
    path: `${ONE}/files/:file`,
    who,
    feature,
    summary: 'Takes the next bytes of a file, which begin where the last ones ended (`received`), such as after a line that broke.',
    params: BasePath.extend({ file: Id }),
    query: z.object({ /** The place in the file at which these bytes begin. */ from: z.coerce.number().int().min(0) }),
    pieces: BYTES,
    answer: GivenFile,
    errors: ['conflict'],
    async handle(ctx) {
      const [area, asker, base] = at(ctx)
      await asked(ctx.runtime.bases.mayChange(area, asker, base))
      return afterBytes(ctx, asker, ctx.params.file, ctx.query.from)
    },
  }),
  route({
    id: 'knowledge_bases.drop_file',
    method: 'DELETE',
    path: `${ONE}/files/:file`,
    who,
    feature,
    summary: 'Deletes a file that the caller has handed in for a change and that no change names yet. One that nobody deletes goes by itself after a day.',
    params: BasePath.extend({ file: Id }),
    answer: null,
    errors: ['conflict'],
    async handle(ctx) {
      const [area, asker, base] = at(ctx)
      await asked(ctx.runtime.bases.mayChange(area, asker, base))
      const dropped = await ctx.runtime.files.drop(area, ctx.params.file, giverOf(asker))
      if (dropped.kind === 'refused') throw refusedFile(dropped)
    },
  }),
  route({
    id: 'knowledge_bases.change',
    method: 'POST',
    path: `${ONE}/changes`,
    who,
    feature,
    summary: `Brings documents and takes others out, up to ${MOST_IN_A_CHANGE} of them. All of it answers in one step, as the next version, when everything is read. What nobody can read is named under \`knowledge_bases.unreadable\`, and all the others come. For the owner, the editors and an administrator.`,
    params: BasePath,
    query: z.object({ wait }),
    maxBody: MOST_IN_A_BODY,
    body: z
      .strictObject({
        put: z
          .array(
            z
              .strictObject({ name: DocumentName, /** Left out: what the head of a Markdown file says, else as it is now, and for a new document the name of its file. */ title: Title.optional(), /** Where a person finds the original. Left out: as it is now. Null: there is none. */ address: Address.nullable().optional(), changedOn: ChangedOn.optional(), /** When it was made where it comes from. Left out: what its file says of itself, else as it is now. */ madeOn: ChangedOn.optional(), /** When the file was last changed on the computer that it comes from. It counts only when neither `changedOn` nor the file itself says when the document was changed. */ fileChangedOn: ChangedOn.optional(), readers: z.union([z.literal('all'), Readers], { error: 'is not "all", and no list of readers such as role:hr' }).optional(), /** In Markdown. */ text: z.string().min(1, 'is empty').optional(), /** The number of a file that the caller has handed in. */ file: Id.optional(), /** What is known about it beside its text: `{"country": ["DE", "AT"]}`. Left out: as it is now. `{}`: nothing but what its own head says. */ fields: Fields.optional() })
              .refine(({ text, file }) => text === undefined || file === undefined, 'has a "text" and a "file", and needs one of them. Without both, the document keeps what stands in it'),
          )
          .default([]),
        remove: z.array(DocumentName).default([]),
        /** In place of names: every document of the newest version that this finds goes, however many there are. `{}` takes out all of them. */
        removeAll: z.strictObject(Looked).optional(),
        /** The version that the caller has looked at. When one of these documents is another one by now, nothing is changed. */
        seen: z.int().min(1).max(2_147_483_647).optional(),
      })
      .refine(({ put, remove, removeAll }) => put.length + remove.length > 0 || removeAll !== undefined, 'names no document')
      .refine(({ put, remove, removeAll }) => put.length + remove.length === 0 || removeAll === undefined, 'has "removeAll" beside "put" or "remove". Send two changes')
      .refine(({ put, remove }) => put.length + remove.length <= MOST_IN_A_CHANGE, `names more than ${MOST_IN_A_CHANGE} documents. Send several changes`),
    answer: Change,
    status: 201,
    errors: ['too_many', 'conflict'],
    async handle(ctx) {
      const { put, remove, removeAll, seen } = ctx.body
      const change = await asked(ctx.runtime.bases.change(...at(ctx), { put: put.map(({ name, ...document }): GivenDocument => ({ key: name, ...document })), remove, ...(removeAll && { removeAll: lookedFor(removeAll) }), ...(seen !== undefined && { seen }) }))
      return afterReading(ctx, change, ctx.query.wait)
    },
  }),
  route({
    id: 'knowledge_bases.changes',
    method: 'GET',
    path: `${ONE}/changes`,
    who,
    feature,
    summary: 'What was brought and taken out, the newest first, with how far the reading is. For whoever changes documents.',
    params: BasePath,
    query: z.object({ /** The number of the last one of the page before. */ after: VersionNumber.optional(), limit: limit(50, 200) }),
    answer: z.object({ changes: z.array(Change) }),
    handle: async (ctx) => ({ changes: await changesOf(ctx, await asked(ctx.runtime.bases.changes(...at(ctx), { after: ctx.query.after ?? null, limit: ctx.query.limit }))) }),
  }),
  route({
    id: 'knowledge_bases.get_change',
    method: 'GET',
    path: `${ONE}/changes/:change`,
    who,
    feature,
    summary: 'One change: how many of its documents are still being read, and which version it has made.',
    params: BasePath.extend({ change: VersionNumber }),
    answer: Change,
    handle: async (ctx) => (await changesOf(ctx, [await asked(ctx.runtime.bases.getChange(...at(ctx), ctx.params.change))]))[0]!,
  }),
  route({
    id: 'knowledge_bases.unreadable',
    method: 'GET',
    path: `${ONE}/unreadable`,
    who,
    feature,
    summary: 'The documents that nobody could read, and why. One is taken off the list when it comes again, or when a change takes it out.',
    params: BasePath,
    query: z.object({ after: z.string().min(1).max(500).optional(), limit: limit(50, 200) }),
    answer: z.object({ documents: z.array(z.object({ name: z.string(), title: z.string().nullable(), /** A word for programs: `password`, `empty`, `damaged`. */ why: z.string(), message: z.string(), change: z.int(), at: Time, /** An older text of the same document is there, and is found as before. */ isThere: z.boolean() })) }),
    handle: async (ctx) => ({ documents: (await asked(ctx.runtime.bases.unreadable(...at(ctx), { after: ctx.query.after ?? null, limit: ctx.query.limit }))).map((one) => ({ ...one, message: whyNotRead(one.why) })) }),
  }),

  route({
    id: 'knowledge_bases.forget_unreadable',
    method: 'DELETE',
    path: `${ONE}/unreadable`,
    who,
    feature,
    summary: 'Takes a document off the list of those that nobody could read, or all of them when no name is said. No document changes by it: an older text of the same one stays. For whoever changes documents.',
    params: BasePath,
    query: z.object({ name: DocumentName.optional() }),
    answer: null,
    handle: (ctx) => asked(ctx.runtime.bases.forgetUnreadable(...at(ctx), ctx.query.name ?? null)),
  }),

  // ── Versions ───────────────────────────────────────────────────────────────
  route({
    id: 'knowledge_bases.versions',
    method: 'GET',
    path: `${ONE}/versions`,
    who,
    feature,
    summary: 'The versions of a knowledge base, the newest first: what each changed, who made it, since when it answered, and what its owner said.',
    params: BasePath,
    query: z.object({ /** The number of the last one of the page before. */ after: VersionNumber.optional(), limit: limit(50, 200) }),
    answer: z.object({ inUse: z.int(), versions: z.array(Version) }),
    async handle(ctx) {
      const { inUse } = await asked(ctx.runtime.bases.get(...at(ctx)))
      return { inUse, versions: await versionsOf(ctx, await asked(ctx.runtime.bases.versions(...at(ctx), { after: ctx.query.after ?? null, limit: ctx.query.limit })), inUse) }
    },
  }),
  route({
    id: 'knowledge_bases.compare',
    method: 'GET',
    path: `${ONE}/compare`,
    who,
    feature,
    summary: 'Which documents one version has other than another one: those that came, those that were changed, and those that went. A document that was only cut into other parts is the same. For whoever changes documents.',
    params: BasePath,
    query: z.object({ from: VersionNumber.or(z.literal('0').transform(() => 0)), to: VersionNumber, /** `next` of the page before. */ after: z.string().min(1).max(500).optional(), limit: limit(50, 200) }),
    answer: z.object({
      added: z.int(), changed: z.int(), removed: z.int(),
      documents: z.array(NamedDocument.extend({ /** What stands in it is another text. False: only its title, its address or what is known about it is different. */ isOtherText: z.boolean() })),
      next: z.string().nullable(),
    }),
    errors: ['conflict'],
    async handle(ctx) {
      const { from, to, after, limit: most } = ctx.query
      return asked(ctx.runtime.bases.compare(...at(ctx), { from, to, after: after ?? null, limit: most }))
    },
  }),
  route({
    id: 'knowledge_bases.approve',
    method: 'POST',
    path: `${ONE}/approve`,
    who: { kind: 'any_role', people: true },
    feature,
    summary: 'From now on this version answers, and agents may decide by it until the last day. For the owner of the base, who has read what is new in it.',
    params: BasePath,
    body: z.strictObject({ version: z.int().min(1).max(2_147_483_647), /** Left out: a year from today. */ until: Day.optional(), note }),
    answer: null,
    errors: ['conflict'],
    async handle(ctx) {
      const { version, until, note: said } = ctx.body
      personOf(ctx.caller)
      await asked(ctx.runtime.bases.approve(...at(ctx), version, { ...(until !== undefined && { until }), note: said }))
    },
  }),
  route({
    id: 'knowledge_bases.refuse',
    method: 'POST',
    path: `${ONE}/refuse`,
    who: { kind: 'any_role', people: true },
    feature,
    summary: 'Nothing of what waits ever answers. The next change builds on what answers now. For the owner of the base.',
    params: BasePath,
    body: z.strictObject({
      note: reason('is missing: say why, so that whoever brought the documents knows what to change'),
      /** The newest version that the owner has looked at. When another one has come since, nothing is refused. Left out: whatever waits. */
      version: z.int().min(1).max(2_147_483_647).optional(),
    }),
    answer: Version,
    errors: ['conflict'],
    async handle(ctx) {
      personOf(ctx.caller)
      const { note: said, version: seen } = ctx.body
      const version = await asked(ctx.runtime.bases.refuse(...at(ctx), said, { ...(seen !== undefined && { seen }) }))
      return (await versionsOf(ctx, [version], version.number))[0]!
    },
  }),
  route({
    id: 'knowledge_bases.withdraw',
    method: 'POST',
    path: `${ONE}/withdraw`,
    who,
    feature,
    summary: 'Agents do not decide any more by the version that answers. They still explain with it. For the owner of the base and an administrator.',
    params: BasePath,
    body: z.strictObject({ note }),
    answer: null,
    errors: ['conflict'],
    handle: (ctx) => asked(ctx.runtime.bases.withdraw(...at(ctx), ctx.body.note)),
  }),
  route({
    id: 'knowledge_bases.back',
    method: 'POST',
    path: `${ONE}/back`,
    who,
    feature,
    summary: 'Makes the documents of an older version the next version. For the owner, the editors and an administrator. Where new versions have to be approved, it answers at once only when its owner goes back.',
    params: BasePath,
    body: z.strictObject({ version: z.int().min(1).max(2_147_483_647) }),
    answer: Version,
    errors: ['conflict'],
    async handle(ctx) {
      const version = await asked(ctx.runtime.bases.back(...at(ctx), ctx.body.version))
      const { inUse } = await asked(ctx.runtime.bases.get(...at(ctx)))
      return (await versionsOf(ctx, [version], inUse))[0]!
    },
  }),

  // ── Search ─────────────────────────────────────────────────────────────────
  route({
    id: 'knowledge_bases.settings',
    method: 'GET',
    path: `${ONE}/settings`,
    who,
    feature,
    summary: 'How a knowledge base is searched: by words, by meaning or by both, how many parts an agent gets, the lowest score, and how its documents are cut. While a new index is being made, also how far that is.',
    params: BasePath,
    answer: HowSearched,
    handle: async (ctx) => {
      // another copy of the Runtime may have changed the models of the area a moment ago
      await ctx.runtime.areaSettings.look()
      return howOf(ctx, await asked(ctx.runtime.searching.get(...at(ctx))))
    },
  }),
  route({
    id: 'knowledge_bases.days',
    method: 'GET',
    path: `${ONE}/days`,
    who,
    feature,
    summary: 'How many documents of a knowledge base have a day by which their age can count in a search: the day they were changed, the day they were made, and each field in which days stand. Of the version that answers, or of the newest one for whoever changes the base, and only of the documents that the caller may see.',
    params: BasePath,
    answer: z.object({
      /** Null: the documents stand in an index of the company, and nobody has counted them. */
      days: Days.extend({ version: z.int() }).nullable(),
    }),
    handle: async (ctx) => ({ days: await asked(ctx.runtime.searching.days(...at(ctx))) }),
  }),
  route({
    id: 'knowledge_bases.set_settings',
    method: 'PATCH',
    path: `${ONE}/settings`,
    who,
    feature,
    summary: 'Changes how a knowledge base is searched. What is not named stays as it is. It is a new version at once; where the owner approves new versions, it waits for them. Another length of the parts reads all documents once more, and until that is done everybody finds what they found before. For the owner, the editors and an administrator.',
    params: BasePath,
    body: changedSettings.extend({ /** The one of the answer that the caller has looked at. When the settings are other ones by now, nothing is changed. */ seen: z.string().max(100).optional() }).refine(({ seen: _, ...all }) => Object.values(all).some((value) => value !== undefined), 'says nothing that shall change'),
    answer: HowSearched,
    errors: ['conflict'],
    async handle(ctx) {
      const { seen, ...changed } = ctx.body
      return howOf(ctx, await asked(ctx.runtime.searching.set(...at(ctx), named(changed), seen === undefined ? {} : { seen })))
    },
  }),
  route({
    id: 'knowledge_bases.read_again',
    method: 'POST',
    path: `${ONE}/settings/rebuild`,
    who,
    feature,
    summary: 'Has the documents read once more that an older version of the Runtime has read (`readBefore`). Until that is done, everybody finds what they found before; then those with other parts are a new version. Only for them the vectors are made again, which costs money with a model that is paid by use. Nothing happens when there is none. For the owner, the editors and an administrator.',
    params: BasePath,
    answer: HowSearched,
    handle: async (ctx) => howOf(ctx, await asked(ctx.runtime.searching.readAgain(...at(ctx)))),
  }),
  route({
    id: 'knowledge_bases.stop_rebuild',
    method: 'DELETE',
    path: `${ONE}/settings/rebuild`,
    who,
    feature,
    summary: 'Gives up the settings for which all documents are being read once more, or the reading again of those that an older version of the Runtime has read. It is searched as before. For the owner, the editors and an administrator.',
    params: BasePath,
    answer: HowSearched,
    handle: async (ctx) => howOf(ctx, await asked(ctx.runtime.searching.stopRebuild(...at(ctx)))),
  }),
  route({
    id: 'knowledge_bases.search',
    asks: true,
    method: 'POST',
    path: `${ONE}/search`,
    who,
    feature,
    summary: 'What an agent would find in the knowledge base with these words, and only what the caller may read. For the owner, the editors and those who search in it. The owner and an administrator can also see what another person finds; the record of the area says that they did.',
    params: BasePath,
    body: z.strictObject({
      question: Question,
      /** Left out: as the settings of the base say it. For a base from before there were any, by both. */
      by: z.enum(SEARCH_WAYS).optional(),
      /** Left out: as the settings say it. */
      limit: z.int().min(1).max(50).optional(),
      version: z.int().min(1).max(2_147_483_647).optional(),
      /** Other settings for this one search, for whoever may change the base. Nothing is kept. Another length of the parts cannot be tried. */
      tries: changedSettings.optional(),
      ...AgeOfSearch,
      /** What somebody else finds: `{"person": "<id>"}`, for the owner and an administrator. `nobody`: an agent that works for no person, which finds what everybody in the base may read. */
      as: z.union([z.literal('nobody'), z.strictObject({ person: Id })], { error: 'is not "nobody", and no person such as {"person": "<id>"}' }).optional(),
      /** Only documents that fit, beside the conditions of the settings: as the read of a package has them. */
      where: changedSettings.shape.where.optional(),
      /** As somebody searches who decides with it: each document gives its best part first, and no model writes a draft. */
      isForDecision: z.boolean().default(false),
    }),
    answer: z.object({
      version: z.int(),
      /** Whoever it was that was searched for may not search in this base at all. */
      mayNot: z.boolean(),
      /** The number of the known question with these words. Null: there is none, or the caller does not change documents. */
      known: z.string().nullable(),
      parts: z.array(Found),
      /** There is more than this. */
      more: z.boolean(),
      /** For a decision, no agent gets a text of this version, because the owner of the base has not approved it, or not for this day. */
      isHeld: z.boolean(),
      /** The best of those that lie under the lowest score, and how many there are. No agent gets them. */
      under: z.array(Found),
      underCount: z.int(),
      /** The lowest score that was asked for. */
      least: z.number(),
      /** They made room for others, because a better part says nearly the same. */
      alike: z.array(Found),
      /** Why only words were compared. Null: nothing was left out. */
      withoutMeaning: z.string().nullable(),
      /** Documents of this version, at most a thousand, whose meaning is still being worked out. Until then they are found by their words alone. */
      waiting: z.int(),
      /** The model that has read the best parts again. Null: nobody has. */
      sortedBy: z.string().nullable(),
      /** Why they were not read again, although the settings want it: `no_model`, `away`, `late`, `kept`. */
      notSorted: z.string().nullable(),
      /** What a model has written for this question. It is made up: nobody may take it for an answer. */
      draft: z.string().nullable(),
      /** Why there is no draft, although the settings want one: `no_model`, `no_price`, `no_money`, `away`, `late`, `kept`. */
      notDrafted: z.string().nullable(),
      /** The index of the company in which it was searched, with what that one could not do, in whole sentences. Null: in the database of the Runtime. */
      outside: z.object({ title: z.string(), index: z.string(), said: z.array(z.string()) }).nullable(),
      notAsked: NotAsked,
      /** Of a search as somebody else: the titles of the sources whose documents have the rights of their system. Of those the caller sees only what they may read there themselves. */
      onlyOwn: z.array(z.string()),
      ms: z.int(),
    }),
    errors: ['conflict', 'unavailable'],
    async handle(ctx) {
      const { version, by, limit: most, tries, question, as, where, age, ageAsRead, isForDecision } = ctx.body
      const { without, parts, under, alike, ...found } = await asked(ctx.runtime.searching.search(...at(ctx), {
        question, signal: ctx.request.signal, ...(by !== undefined && { by }), ...(most !== undefined && { limit: most }), ...(version !== undefined && { version }), ...(tries && { tries: named(tries) }), ...(as !== undefined && { as }), ...askedAge({ age, ageAsRead }), isForDecision,
        ...(where && { where: fixedConditions(where, dayOf(ctx.runtime.clock.now(), timeZoneOf(ctx.runtime, ctx.area))) }),
      }))
      return { ...found, withoutMeaning: without, parts: parts.map(foundOf), under: under.map(foundOf), alike: alike.map(foundOf) }
    },
  }),
]

async function afterBytes({ runtime, area, caller, pieces }: Pick<RouteContext, 'runtime' | 'area' | 'caller' | 'pieces'>, asker: Asker, id: string, from: number) {
  const result = await runtime.files.receive({ areaId: area, id, by: giverOf(asker), from, bytes: pieces })
  if (result.kind === 'refused') throw refusedFile(result)
  return viewOfFile(runtime, area, caller, { kind: 'start', file: result.file })
}

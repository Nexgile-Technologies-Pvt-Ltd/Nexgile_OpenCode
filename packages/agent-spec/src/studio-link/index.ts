/**
 * What a Runtime in a customer's network and Nexgile Studio say to each other (STU-12). The Runtime only calls out, over HTTPS, to the one
 * address in its settings; nobody opens a door to it.
 *
 * POST /api/v1/studio-link/pair                      a one-time code for the Runtime's public key; nobody is signed in
 * POST /api/v1/studio-link/ask                       how the Runtime is, and which list of releases it has; answers with orders and with
 *                                                    the newest list, after 25 seconds when there is nothing new
 * POST /api/v1/studio-link/numbers                   the numbers of the last days
 * POST /api/v1/studio-link/agents                    the numbers of each agent, and whether it answers; an older Studio says 404
 * POST /api/v1/studio-link/now                       what waits in each area, its budget, and how its settings stand (GRD-1); an older Studio
 *                                                    says 404
 * POST /api/v1/studio-link/proofs                    what the record of each area held on a day that proves a rule of a ready set for a
 *                                                    standard (GRD-1); an older Studio says 404
 * POST /api/v1/studio-link/use                       the use of agents on whole days, of areas that let Studio know it (SEE-4); an older
 *                                                    Studio says 404
 * POST /api/v1/studio-link/sources                   the databases of areas that let Studio know them, whether they answer, and digests that say
 *                                                    which are the same (CMP-3); an older Studio says 404
 * POST /api/v1/studio-link/source-tables             the names of the tables and columns of one of them, page by page (CMP-3)
 * POST /api/v1/studio-link/cases                     a test out of a real case, with made-up data in it, to which two people of the Runtime
 *                                                    have agreed (QUA-3); an older Studio says 404
 * POST /api/v1/studio-link/tests                     somebody of the Runtime wants the tests of a package again, because the models of an area
 *                                                    are other ones now (CNX-2); an older Studio says 404
 * GET  /api/v1/studio-link/releases/:digest          the file of a release that stands in the list
 * GET  /api/v1/studio-link/content-rules/:digest     the signed file of the newest version of the organisation's content rules (SAF-1)
 * GET  /api/v1/studio-link/mail-designs/:digest      the signed file of a design for emails that is in use (STP-3)
 * GET  /api/v1/studio-link/orders/:orderId/package   the draft that an order is about, as `packPackage` makes it, without a signature
 * GET  /api/v1/studio-link/orders/:orderId/files/:fileId   a file with which somebody tries it (FIL-1)
 * POST /api/v1/studio-link/orders/:orderId/progress  how far a try is (`tries.ts`), or a round of simulated users (`../simulate/round.ts`)
 * POST /api/v1/studio-link/orders/:orderId/answer    what came of an order
 *
 * **Every request but the first is signed** (`STUDIO_LINK_HEADERS`) with the Runtime's own key (Ed25519), over `studioLinkSignedText`: the
 * method, the path, the time, a word that is used once and the SHA-256 of the body. So a recorded request cannot be sent again or changed.
 *
 * **There are seven orders, one list and one set of rules, and nothing else** (`StudioLinkOrder`, `StudioLinkReleases`, `StudioLinkRules`).
 * Studio cannot approve, stop, activate or read anything in a Runtime: there is no message for it. The list says which releases exist; what is
 * installed and activated, the operators of the Runtime decide. The rules can only take something away: a Runtime whose settings take them
 * holds them beside its own settings, and the stricter of the two counts. Beside them stands the newest version of the organisation's content
 * rules (`contentRules`): whether the Runtime takes such versions by itself, an administrator there or its settings decide, and it takes only one
 * with the signature of a key that it trusts. The same holds for the designs of emails (`mailDesigns`), and which of them an area uses is said there. An order names a test area, and the Runtime's own settings decide whether it takes orders at all. While a
 * try runs, the person who started it answers what it asks (`said`): that reaches the made-up people of this one try, and nobody else.
 *
 * **What a Runtime tells** is `StudioLinkAsk`, `StudioLinkNumbers`, `StudioLinkAgents`, `StudioLinkNow`, `StudioLinkUse` and `StudioLinkProofDays`: its version, whether it is
 * ready, the ids of its areas, packages and agents, times and counts. Of areas whose administrators have said so (`tellsSources`), the names of their databases, tables
 * and columns come with `StudioLinkSources` and `StudioLinkSourceTables`, and no address and no row. No input and no output has a place in them, and its administrator can keep each of
 * the numbers back (`STUDIO_LINK_NUMBERS`). The name of who changed a setting, and of the people who use agents, stands in them where an administrator of the area has said so (`tellsWhoChanged`, `tellsUse`). Two messages hold more: the result of an
 * order, because somebody in Studio asked for it with a made-up case, and `StudioLinkCase` and `StudioLinkCaseSet`, tests that two people of the Runtime have looked
 * through. Studio cannot ask for one: there is no order for it. `StudioLinkTestsWanted` names a package, and nothing of a case.
 *
 * **Old and new.** A field that the other side does not know is left out of what it reads and is no error, so a field may be added at any
 * time as long as it is optional. What changes the meaning of an order gets a new number, `STUDIO_LINK_VERSION`: each side says the number
 * that it knows, and Studio never gives an order to a Runtime that is too old for it. `__tests__/messages-1.json` holds the messages of the
 * number 1, and this file has to read them for ever.
 */
import { z } from 'zod'
import { PACKAGE_LIMITS } from '../schema/limits.ts'
import { ID_PATTERN } from '../schema/text.ts'
import { GroupsOrderSchema, GroupsProgressSchema, ImproveOrderSchema, ImproveProgressSchema } from '../improve/orders.ts'
import { RoundOrderSchema, RoundProgressSchema } from '../simulate/round.ts'
import { FieldsWork, SystemWithFields } from './fields.ts'
import { KeptBackOfDay, StudioLinkQuality, Usd } from './numbers.ts'
import { TryPins } from './pins.ts'
import { StudioLinkJudgedRuns } from './judged-runs.ts'
import { known } from './known.ts'
import { StudioLinkMailDesigns, StudioLinkMailDesignsHeard } from './mail-designs.ts'
import { STUDIO_LINK_RULE_LIMITS, StudioLinkLimitNow, StudioLinkRules, StudioLinkShare } from './rules.ts'
import { TablesWork } from './tables.ts'
import { LockedAnswer, LockedText, TextKey } from './texts.ts'
import { StudioLinkFile, TryChat, TRY_LIMITS, TryProgress } from './tries.ts'

export { type FileAt, type PlaceOfFile, putFilesIn, takeFilesOut } from '../file-places/index.ts'
export * from './fields.ts'
export * from './judged-runs.ts'
export * from './run-of-try.ts'
export * from './mail-designs.ts'
export * from './numbers.ts'
export * from './proofs.ts'
export * from './rules.ts'
export * from './sources.ts'
export * from './pins.ts'
export * from './tables.ts'
export * from './texts.ts'
export * from './tries.ts'
export * from './asked-source.ts'
export * from './way.ts'
export * from './use.ts'

/** The messages of this file. 2: the order `judge`. 3: the order `tables`. 4: a try of one step alone. 5: pinned answers in a try. 6: the order `text`. 7: a chat with an agent. 8: the order `simulate`. 9: the order `classify`. 10: the order `fields`. 11: the orders `groups` and `improve`. 12: what a judge sees of the work, beside an answer. 13: no message is new, and the Runtime reads how bad a finding is in the file of a judge (EVA-2). 14: a look at one agent and at more signs, and what a change can say of a tool (EVA-7). 15: a judge that is a program, with its text and what it sees as data (EVA-5). */
export const STUDIO_LINK_VERSION = 15

export const STUDIO_LINK_LIMITS = {
  /** How long a request stays open when there is nothing new. */
  waitMs: 25_000,
  /** A pairing code works for this long. */
  codeMinutes: 15,
  /** How far the Runtime's clock may be from Studio's. */
  clockMs: 5 * 60_000,
  /** Orders that a Runtime works on at the same time. */
  atOnce: 16,
  /** Orders beside them that wait for a person, a time or an event: they do nothing meanwhile, and hold nobody up. */
  waiting: 100,
  /** Areas of a Runtime, and packages that are active in one. */
  areas: 200,
  packages: 1_000,
  /** Roles of models of an area, its databases, and its systems whose fields can be asked for. */
  models: 100,
  databases: 100,
  systems: 100,
  /** Lines of one request with numbers. A Runtime that has more sends several. */
  numbers: 1_000,
  /** Lines that Studio keeps for one Runtime and day: a package in an area is one. Five packages in each of 200 areas have room. */
  linesOfDay: 1_000,
  /** The same for the lines of agents: an agent in an area is one. */
  agentLinesOfDay: 5_000,
  /** Agents of the active packages of one area that a Runtime tells of. */
  agents: 2_000,
  agentsBytes: 2 * 1024 * 1024,
  /** What waits in 200 areas, and how 20 numbers of each stand. */
  nowBytes: 2 * 1024 * 1024,
  /** `STUDIO_LINK_PROOF_DAYS` days of areas. */
  proofsBytes: 2 * 1024 * 1024,
  /** Releases in the list. */
  releases: 2_000,
  /** The keys with which an organisation signs or has signed them, the newest ones. */
  signingKeys: 100,
  askBytes: 1024 * 1024,
  /** An order with its input, and what comes back. */
  orderBytes: 8 * 1024 * 1024,
  resultBytes: 16 * 1024 * 1024,
  /** Characters of a test out of a real case: as many as a file of a package has bytes. */
  caseChars: 1024 * 1024,
  /** Tests of one set out of real cases, and how many of them come in one message, with how many bytes. A single one can be larger than what a message usually holds. */
  setTests: 500,
  setRows: 50,
  setBytes: 4 * 1024 * 1024,
  /** Characters of what people wrote beside a case, and of one made-up value in it. */
  noteChars: 8_000,
  madeChars: 2_000,
  /** Characters of a sentence that says why an order was not done. */
  messageChars: 2_000,
  /** Answers of one order `judge`, and how often each of them is judged. */
  judgeAnswers: 500,
  judgeTimes: 10,
  /** Characters of what a judge that is a program printed for one answer, of its beginning and of its end. */
  judgePrinted: 4_000,
  /** Cases of one order `classify`. */
  classCases: 500,
} as const
const L = STUDIO_LINK_LIMITS

export const STUDIO_LINK_HEADERS = {
  id: 'x-nexgile-runtime', time: 'x-nexgile-time', nonce: 'x-nexgile-nonce', digest: 'x-nexgile-digest', signature: 'x-nexgile-signature',
} as const

/** What the signature is over. `time`: milliseconds since 1970, as sent; `digest`: the SHA-256 of the body, in hex. */
export const studioLinkSignedText = (of: { method: string; path: string; time: string; nonce: string; digest: string }): string =>
  ['nexgile-studio-link-1', of.method, of.path, of.time, of.nonce, of.digest].join('\n')

/** Why a signed request is refused (401, `details.reason`). `clock`: `details.time` is Studio's time in milliseconds. */
export const STUDIO_LINK_REFUSALS = ['runtime_unknown', 'signature_invalid', 'clock', 'replayed'] as const
export type StudioLinkRefusal = (typeof STUDIO_LINK_REFUSALS)[number]

/** `ABCD-EFGH-JKMN-PQRS`: 80 bits, without the letters that look like digits. */
export const PAIRING_CODE = /^[0-9A-HJKMNP-TV-Z]{4}(?:-[0-9A-HJKMNP-TV-Z]{4}){3}$/

/**
 * The code in what somebody typed or pasted: with small letters, with spaces or longer dashes or nothing in place of its own dashes, with an O for a zero,
 * or the whole command that Studio shows beside it. Null: there is none.
 */
export function pairingCodeIn(text: string): string | null {
  const written = text.toUpperCase().replace(/[\u200b-\u200d\u2060\ufeff]/g, '')
  const [, ...groups] = /(?<![0-9A-Z])([0-9A-Z]{4})[\s\p{Pd}]*([0-9A-Z]{4})[\s\p{Pd}]*([0-9A-Z]{4})[\s\p{Pd}]*([0-9A-Z]{4})[^0-9A-Z]*$/u.exec(written) ?? []
  const code = groups.join('-').replace(/O/g, '0').replace(/[IL]/g, '1')
  return PAIRING_CODE.test(code) ? code : null
}

const Uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
const Digest = z.string().regex(/^[0-9a-f]{64}$/)
const ProgramVersion = z.string().max(60).regex(/^\d{1,9}\.\d{1,9}\.\d{1,9}(?:[-+][0-9A-Za-z.+-]{1,40})?$/)
const LinkNumber = z.int().min(1).max(1_000)
/** The id of a package, a workflow, an agent or a test. */
const Id = z.string().max(100).regex(ID_PATTERN)
const PackageVersion = z.string().min(1).max(300).regex(/^[0-9A-Za-z.+-]+$/)
/** The id of an area in the settings of a Runtime. */
const AreaId = z.string().regex(/^[a-z][a-z0-9-]{0,62}$/)
/** A word that a program wrote: small letters, digits, `.`, `_` and `-`. A sentence or a name of a person is none. */
const Word = z.string().max(100).regex(/^[a-z][a-z0-9._-]*$/)
const Count = z.int().min(0).max(1_000_000_000)

// ── pairing ──────────────────────────────────────────────────────────────────

export const StudioLinkPair = z.object({
  code: z.string().max(19).regex(PAIRING_CODE),
  /** The Ed25519 key, its 32 bytes in base64url. The private one stays where it was made. */
  publicKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  version: ProgramVersion,
})
export type StudioLinkPair = z.infer<typeof StudioLinkPair>

/** `name` and `organization` are for the person who pairs: the Runtime shows them once, so that a wrong organisation is noticed. */
export const StudioLinkPaired = z.object({ runtimeId: Uuid, name: z.string().max(200), organization: z.string().max(200) })
export type StudioLinkPaired = z.infer<typeof StudioLinkPaired>

// ── what a Runtime tells ─────────────────────────────────────────────────────

/** What a Runtime takes, as its settings say. */
export const STUDIO_LINK_TAKES = ['releases', 'try', 'tests', 'tables', 'fields', 'rules'] as const
export type StudioLinkTakes = (typeof STUDIO_LINK_TAKES)[number]

/** The models that a program of before names like the others, although they only work for the search. */
const ROLES_OF_SEARCH: ReadonlySet<string> = new Set(['embedding', 'search-sorting'])
/** The models of an area with which an agent, a step or a question can answer. */
export const writingModels = (models: ReadonlyArray<{ role: string; model: string; writes?: boolean }>): Array<{ role: string; model: string }> =>
  models.filter(({ role, writes }) => writes ?? !ROLES_OF_SEARCH.has(role)).map(({ role, model }) => ({ role, model }))

/** US dollars for a million tokens, as somebody wrote it: "0.25". */
const PriceOfMillion = z.string().max(20).regex(/^\d{1,9}(?:\.\d{1,9})?$/)
/**
 * What an area for tests knows of one of its models, so that Studio can propose a model for a new agent (BLD-2, docs/agents/models.md#studio-proposes-one). It comes only when an
 * administrator has turned on the part `model_choice` there. What nobody has said is left out. No address, no key and no name of a connection is in it.
 */
export const StudioLinkModelFacts = z.object({
  price: z.object({ input: PriceOfMillion, output: PriceOfMillion }).optional(),
  /** The most tokens that it reads at once, and that it writes in one answer. */
  reads: Count.optional(),
  answers: Count.optional(),
  tools: z.boolean().optional(),
  pictures: z.boolean().optional(),
  /** What an administrator says of its connection, such as `eu`. */
  labels: z.array(Id).max(20),
  /** Models with the same number work through the same connection. */
  line: z.int().min(0).max(1_000),
  /** The day on which its maker turns it off. */
  ends: z.iso.date().optional(),
  /** The time until the first word, half of the calls of the last 30 days. */
  firstWordMs: Count.optional(),
})
export type StudioLinkModelFacts = z.infer<typeof StudioLinkModelFacts>

export const StudioLinkArea = z.object({
  id: AreaId,
  /** The settings mark it as an area for tests. */
  isTest: z.boolean(),
  /** Runs that did not end yet. */
  open: Count,
  active: z.array(z.object({ package: Id, version: PackageVersion, digest: Digest })).max(L.packages),
  /** The models of an area for tests, by the role that a package names. The first programs do not say it. */
  models: z.array(z.object({ role: Id, model: z.string().max(2_048), /** False: it makes vectors or pictures, or sorts what a search found, so no agent answers with it. Not there: it writes, or the program does not say it yet. */ writes: z.boolean().optional(), /** Left out: no administrator of the area lets Studio know it. */ facts: StudioLinkModelFacts.optional() })).max(L.models).optional(),
  /** What one of another currency is in US dollars, as the budgets of its agents are counted. With `facts` of its models (BLD-2). */
  rates: z.record(z.string().regex(/^[A-Z]{3}$/), PriceOfMillion).optional(),
  /** A try can begin with a file, and a question of it can be answered with one. Only of an area for tests. */
  files: z.boolean().optional(),
  /** Somebody can talk with an agent of a draft there: the area has the part `chat`. Only of an area for tests. */
  chat: z.boolean().optional(),
  /** Whether code of a draft runs there, in a sealed box: `off`, when no administrator of the area has turned it on; `not_here`, when its settings have no box. Only of an area for tests. */
  code: z.enum(['on', 'off', 'not_here']).optional(),
  /** The connections of an area for tests to databases that are there for tests, when the settings take the order `tables`. */
  databases: known(Id, L.databases).optional(),
  /** Areas with real work out of which this area for tests may improve an agent (`improvesIn` in the settings of each of them, QUA-5). */
  improves: known(AreaId, L.areas).optional(),
  /** The ready connections of an area for tests whose systems say which fields the company has, when the settings take the order `fields`. */
  systems: known(SystemWithFields, L.systems).optional(),
})
export type StudioLinkArea = z.infer<typeof StudioLinkArea>

/** The content rules of the whole organisation in this Runtime (SAF-1, `content-rules`). No word of a rule stands here, only its place in the version. */
export const StudioLinkContentRules = z.object({
  /** The version that holds there. */
  holds: z.object({ number: z.int().min(1), digest: Digest }).nullable(),
  /** The newest version of which Studio has told it. */
  heard: Digest.nullable(),
  /** Whether it takes versions of Studio by itself. Null: nobody there has decided. */
  takes: z.boolean().nullable(),
  /** Why the version that it heard of does not hold: `unknown_key`, `away`, or another word. */
  problem: Word.nullable(),
  /** What of the version that holds does not hold there, such as a kind of rule that the program does not know. `area`: only there. */
  notHeld: z.array(z.object({ what: z.string().min(1).max(300), why: Word, area: AreaId.optional() })).max(100),
})
export type StudioLinkContentRules = z.infer<typeof StudioLinkContentRules>

export const StudioLinkAsk = z.object({
  link: LinkNumber,
  version: ProgramVersion,
  takes: known(z.enum(STUDIO_LINK_TAKES), 20),
  health: z.object({
    ready: z.boolean(),
    /** The parts of the program that cannot work now, such as `engine`. */
    parts: z.array(Word).max(50),
    /** What operators have to repair, by its kind and how often. */
    troubles: z.array(z.object({ code: Word, count: Count })).max(100),
  }),
  areas: z.array(StudioLinkArea).max(L.areas),
  /** The digest of the list of releases that the Runtime has; null: none yet, or its settings do not take releases. */
  releases: Digest.nullable(),
  /** The same for what the units say (`StudioLinkRules`). Left out: the settings do not take rules, or the program is older than they are. */
  rules: Digest.nullable().optional(),
  /** Where each limit of `StudioLinkRules.limits` stands here. Not there: the settings take no rules, or the program is from before these limits and holds none. */
  limits: known(StudioLinkLimitNow, STUDIO_LINK_RULE_LIMITS.limits).optional(),
  /** How far the clock of the Runtime's server is behind Studio's, in milliseconds. The Runtime signs with Studio's time then. */
  clockBehindMs: z.int().default(0),
  /** The orders that this program works on. Nobody else gets them meanwhile. */
  busy: z.array(Uuid).max(L.atOnce),
  /**
   * The same for orders that wait for a person, a time or an event. They take no place of those that work. Not there: the program is from before
   * this. An older Studio does not read it, so more than it allows (`StudioLinkNews.waiting`) stand in `busy`.
   */
  waiting: z.array(Uuid).max(L.waiting).optional(),
  /** How many more it takes. */
  free: z.int().min(0).max(L.atOnce),
  /** The last thing that this program heard of what people said to its orders, by its number. */
  heard: z.array(z.object({ order: Uuid, number: z.int().min(1) })).max(L.atOnce + L.waiting).optional(),
  /** Not there: the program is from before the content rules of the organisation. */
  contentRules: StudioLinkContentRules.optional(),
  /** Not there: the program is from before the designs of emails, or its settings do not take them. */
  mailDesigns: StudioLinkMailDesignsHeard.optional(),
  /** With which Studio locks a text that somebody tries here (`texts.ts`). Not there: the program is from before the order `text`. */
  textKey: TextKey.optional(),
  /** Whether the request stays open until there is something new. */
  wait: z.boolean(),
})
export type StudioLinkAsk = z.infer<typeof StudioLinkAsk>

/**
 * The numbers of one package in one area on one day, whose hours are those of the area's time zone. They replace what was sent for the
 * day before, so that a request that comes twice changes nothing. Runs for tests are not in them.
 */
export const StudioLinkDay = z.object({
  day: z.iso.date(),
  area: AreaId,
  package: Id,
  started: Count,
  /** Runs that ended on this day, by how they ended. */
  done: Count,
  failed: Count,
  canceled: Count,
  overdue: Count,
  /** What the models cost that answered on this day, in US dollars. */
  costUsd: Usd,
  /** What judges said of the runs of this day. The first programs do not say it. Null: the Runtime keeps it back. */
  quality: StudioLinkQuality.nullable().optional(),
  /** What the Runtime keeps back of this line. Such a count is 0 here, which says nothing. A cost can stand here all the same: `StudioLinkNowTold`. */
  keptBack: KeptBackOfDay.optional(),
})
export type StudioLinkDay = z.infer<typeof StudioLinkDay>
export const StudioLinkNumbers = z.object({ days: z.array(StudioLinkDay).min(1).max(L.numbers) })
export type StudioLinkNumbers = z.infer<typeof StudioLinkNumbers>
/** `leftOut`: lines that had no room any more on their day (`linesOfDay`). An older Studio does not say it. */
export const StudioLinkTold = z.object({ leftOut: Count.optional() })
export type StudioLinkTold = z.infer<typeof StudioLinkTold>

/**
 * One agent on one day. A run counts for each agent that worked in it, once, on the day on which it ended first after that; one that fails, once
 * too. What the models cost counts on the day of each answer, also that of the questions of `StudioLinkAgent.asked`.
 */
export const StudioLinkAgentDay = z.object({
  day: z.iso.date(),
  area: AreaId,
  package: Id,
  agent: Id,
  runs: Count,
  failed: Count,
  costUsd: StudioLinkDay.shape.costUsd,
  /** As in `StudioLinkDay`, of the runs of this agent. Null: kept back. Not there: the program is from before it told this. */
  quality: StudioLinkQuality.nullable().optional(),
})
export type StudioLinkAgentDay = z.infer<typeof StudioLinkAgentDay>

const Moment = z.iso.datetime({ offset: true })
export const StudioLinkAgent = z.object({
  package: Id,
  agent: Id,
  /** Null: not since this Runtime counts it. */
  lastUsedAt: Moment.nullable(),
  /** What came of the question that its package has for it (`sign_of_life`), asked last. `since`: when it began to answer, or not to answer. */
  asked: z.object({ at: Moment, answers: z.boolean(), since: Moment, tookMs: Count }).nullable(),
  /** Why it did not answer, or why it is not asked: the code of a failure of a model, `price_unknown`, `too_dear`, `content_held`, `too_late`. */
  problem: z.string().max(60).regex(/^[a-z][a-z0-9_]*$/).nullable(),
  /** How many of its answers got a low mark from a judge that no look at what goes wrong has read yet (EVA-7). Only of an area whose work may be used to improve agents. */
  lowWaiting: Count.optional(),
  /**
   * How people reach it there beside the Console and the page for employees (BLD-3): `channel` in a chat program that the area has, `public`
   * without an account. Studio passes over a word that it does not know. Left out by a Runtime that does not tell it.
   */
  doors: z.array(z.string().max(40).regex(/^[a-z][a-z_]*$/)).max(10).optional(),
})
export type StudioLinkAgent = z.infer<typeof StudioLinkAgent>
/**
 * `days` replace the lines that were sent before, as in `StudioLinkNumbers`. `areas`: of each area that stands there, all agents of its active
 * packages; one that is missing is not there any more. An area that is not in the list stays as it was told last.
 */
export const StudioLinkAgents = z.object({
  days: z.array(StudioLinkAgentDay).max(L.numbers),
  areas: z.array(z.object({ id: AreaId, agents: z.array(StudioLinkAgent).max(L.agents) })).max(L.areas),
})
export type StudioLinkAgents = z.infer<typeof StudioLinkAgents>

/**
 * A test out of a real case (QUA-3), as a proposal for the project of its package. Made-up values stand in the place of all that is of a person, and
 * two people of the Runtime have agreed. The same one can come twice: `id` says which it is.
 */
export const StudioLinkCase = z.object({
  id: Uuid,
  package: Id,
  /** The release with which the case ran. */
  version: PackageVersion,
  digest: Digest,
  /** A file of `tests/`. */
  test: z.string().min(1).max(L.caseChars),
})
export type StudioLinkCase = z.infer<typeof StudioLinkCase>
/**
 * Why Studio does not take it now. The Runtime tells it again later. `package_unknown`: no project of the organisation has this package. `full`: too
 * many proposals wait there. `not_usable`: it is no test that this Studio can read.
 */
export const STUDIO_LINK_CASE_PROBLEMS = ['package_unknown', 'full', 'not_usable'] as const
export type StudioLinkCaseProblem = (typeof STUDIO_LINK_CASE_PROBLEMS)[number]
/** `problem` null: Studio has it. A word that this program does not know is a problem too. */
export const StudioLinkCaseTaken = z.object({ problem: Word.nullable() })
export type StudioLinkCaseTaken = z.infer<typeof StudioLinkCaseTaken>

/** What a person of the Runtime has said about how a case ended. `open`: nothing, so somebody has to look at it. */
export const STUDIO_LINK_SAYS = ['confirmed', 'corrected', 'wrong', 'taken_back', 'open'] as const
/**
 * Many real cases as tests in one go (EVA-6), or a part of them: like `StudioLinkCase`, with made-up values that are the same in all of them, and agreed to by two people. The set comes in parts, one
 * after the other, and each says what holds for all of it. The same part can come twice: `id` says which set it is, and the one of a row which test. Studio shows nothing of a set before `isLast`.
 */
export const StudioLinkCaseSet = z.object({
  id: Uuid,
  name: z.string().min(1).max(200),
  package: Id,
  /** How many different values of each kind became made-up ones, in how many places, and two of those that stand there now. */
  replaced: z.array(z.object({ kind: Word, values: z.int().min(0), places: z.int().min(0), made: z.array(z.string().max(100)).max(2) })).max(50),
  /** By so many days the dates of most cases moved. Null: they stay. */
  moved: z.int().nullable(),
  /** So many the whole set has. One whose case was deleted on the way does not come. */
  tests: z.int().min(1).max(L.setTests),
  rows: z.array(z.object({
    id: z.string().regex(/^[0-9a-f]{16}$/),
    /** The release with which the case ran. */
    version: PackageVersion,
    digest: Digest,
    /** A word that this program does not know means the same as `open`. */
    says: Word,
    /** What people wrote beside the case, with made-up values. */
    note: z.string().max(L.noteChars).nullable(),
    /** The made-up values that stand in it, so that whoever reads it sees which ones they are. */
    made: z.array(z.string().max(L.madeChars)).max(2_000),
    /** A file of `tests/`. */
    test: z.string().min(1).max(L.caseChars),
  })).max(L.setRows),
  isLast: z.boolean(),
})
export type StudioLinkCaseSet = z.infer<typeof StudioLinkCaseSet>

/**
 * Somebody of the Runtime wants the tests of a package again, because the models of an area are other ones now (CNX-2). Studio orders them as if
 * somebody had pressed the button there: all tests of the newest version of the project, in the area for tests that stands here, which is one of this
 * very Runtime. `id` becomes the id of the order. So the Runtime knows it again when it comes, and takes the models of the area for which it asked:
 * Studio does not hear of which area that is, and cannot ask for its models by itself. The same one can come twice.
 */
export const StudioLinkTestsWanted = z.object({
  id: Uuid,
  package: Id,
  /** The release that is active in the area with the changed models. */
  version: PackageVersion,
  digest: Digest,
  /** The area for tests. */
  area: AreaId,
})
export type StudioLinkTestsWanted = z.infer<typeof StudioLinkTestsWanted>
/**
 * Why Studio does not order them. `package_unknown`: no project of the organisation has this package. `tests_running`: those of the project run already.
 * `no_place`: the tests cannot run there, and `message` says why.
 */
export const STUDIO_LINK_TESTS_PROBLEMS = ['package_unknown', 'tests_running', 'no_place'] as const
export type StudioLinkTestsProblem = (typeof STUDIO_LINK_TESTS_PROBLEMS)[number]
/** `problem` null: Studio has ordered them. A word that this program does not know is a problem too. */
export const StudioLinkTestsTaken = z.object({ problem: Word.nullable(), message: z.string().max(L.messageChars).optional() })
export type StudioLinkTestsTaken = z.infer<typeof StudioLinkTestsTaken>

// ── what Studio answers ──────────────────────────────────────────────────────

export const STUDIO_LINK_RELEASE_STATES = ['published', 'taken_back'] as const
export const StudioLinkRelease = z.object({
  package: Id,
  version: PackageVersion,
  /** The digest of the package's files, which its statement signs. */
  digest: Digest,
  /** The SHA-256 of the file with the release, and its size. */
  file: z.object({ digest: Digest, bytes: z.int().min(1) }),
  /** `taken_back`: nothing new starts with it. */
  state: z.enum(STUDIO_LINK_RELEASE_STATES),
  /**
   * Only when these files were signed again, with the report of newer tests: the time in the signed statement of the file. A Runtime that has the release
   * with an earlier signature can take this file in its place.
   */
  signedAt: Moment.optional(),
  /** Only when it was released for tests alone, without a second person: an area for the real work takes no such release, so nobody is offered it there. */
  forTests: z.literal(true).optional(),
  /** Only when it is for some areas: those of this Runtime among them. Nobody is offered it in another one. Empty: none of this Runtime, which hears of it because it was taken back. */
  areas: z.array(AreaId).max(L.areas).optional(),
})
export type StudioLinkRelease = z.infer<typeof StudioLinkRelease>
/** A key with which the organisation signs its releases (FIN-6). The Runtime counts its id itself, and nothing here makes it trusted: two people there do. */
export const StudioLinkSigningKey = z.object({
  /** What the organisation calls it. */
  name: z.string().min(1).max(200),
  /** Its text, as `releases.keys` of the settings takes it. */
  publicKey: z.string().min(1).max(1_000),
  /** Since then another key signs. Null: this one signs now. */
  replacedAt: Moment.nullable(),
})
export type StudioLinkSigningKey = z.infer<typeof StudioLinkSigningKey>
/** The whole list, as it is now. It says what exists, and no more: an operator installs and activates. `keys`: not there from a Studio that is older than they are. */
export const StudioLinkReleases = z.object({ digest: Digest, releases: known(StudioLinkRelease, L.releases), keys: known(StudioLinkSigningKey, L.signingKeys).optional() })
export type StudioLinkReleases = z.infer<typeof StudioLinkReleases>

const order = {
  /** Also the id of the work in the Runtime: an order that is given a second time finds the run of the first. */
  id: Uuid,
  /** The first number of the messages that has all that this order needs. */
  link: LinkNumber,
  /** An area that the Runtime's settings mark as one for tests. It refuses every other. */
  area: AreaId,
}

/** The whole of what Studio can order. */
export const StudioLinkOrder = z.discriminatedUnion('do', [
  /** One run of a draft (STU-10). */
  z.object({
    do: z.literal('try'), ...order, input: z.unknown(),
    /** `step`: one step alone, with `input` in place of what it gets in its workflow. Only a step with code of the package. From the number 4 on. */
    start: z.union([z.object({ workflow: Id }), z.object({ agent: Id }), z.object({ step: z.object({ workflow: Id, step: Id }) })]),
    /** A message to the agent of `start`, which has to have `chat` in its file. `input` is empty then, and there is no `from` and no `pins`. From the number 7 on. */
    chat: TryChat.optional(),
    /** The files of `input`, whose places are empty in it. A Runtime from before #2022 does not see them, and refuses the input. */
    files: z.array(StudioLinkFile).max(TRY_LIMITS.files).optional(),
    /** The role of a model of the area (`StudioLinkArea.models`) that every agent gets in place of its own. */
    model: Id.optional(),
    /** Begins at a step: what an earlier try of the same draft did before it is taken over. `input`: what this step gets in place of its own, and `files` are those of it. */
    from: z.object({ order: Uuid, step: Id, input: z.record(z.string(), z.unknown()).optional(), files: z.array(StudioLinkFile).max(TRY_LIMITS.files).optional() }).optional(),
    /** Answers that stand there in place of a step or a system (`pins.ts`). From the number 5 on. */
    pins: TryPins.optional(),
  }),
  /**
   * The tests of a draft (EVL-1), for the report that a release needs. `tests` null: all of them. `times`: how often each one runs. `locked`:
   * cases of the project that are not in its package, in the form of a file of `tests/`; the report names each by a number only. `before`:
   * the release that runs the same cases for the comparison. The Runtime fetches it as it fetches every release.
   */
  z.object({
    do: z.literal('tests'), ...order, tests: z.array(Id).max(10_000).nullable(), times: z.int().min(1).max(20),
    locked: z.array(z.record(z.string(), z.unknown())).max(10_000).optional(),
    before: StudioLinkRelease.pick({ version: true, digest: true, file: true }).optional(),
    /** Only with the first model of each role (BLD-2): not once more with those that step in, with the levels of a role, or with one agent in the place of a team. A program that does not know it does these too. */
    alone: z.boolean().optional(),
    /** What judges could look at in these runs comes with the report. A program that does not know it sends the report alone. */
    judged: z.boolean().optional(),
  }),
  /**
   * What a judge says about answers that people have marked (QUA-1). `judge` is a file of `judges/`. Nobody runs a package for it, so there is
   * none to fetch: only the model of the area that has the role of the judge is asked. The marks stay in Studio. A Runtime that takes `try` or
   * `tests` takes it, because it asks for less than either of them.
   */
  z.object({
    do: z.literal('judge'), ...order, judge: z.record(z.string(), z.unknown()), times: z.int().min(1).max(L.judgeTimes),
    /** The text of the program, when the judge is one (`code`). It runs in the sealed box of the area, and no model is asked. From the number 15 on. */
    program: z.string().min(1).max(PACKAGE_LIMITS.scriptText).optional(),
    answers: z.array(z.object({
      /** Studio's own name for it. It comes back with the result. */
      id: z.string().min(1).max(100),
      answer: z.string(),
      input: z.string().optional(),
      /** What an agent would have been told, and what it would have read. */
      told: z.string().optional(),
      read: z.string().optional(),
      known: z.string().optional(),
      /** What a judge of the work sees beside the answer, as texts: what is known of the case, the conversation, the calls of tools, and what the searches found. From the number 12 on. */
      seen: z.object({ facts: z.string().optional(), talk: z.string().optional(), calls: z.string().optional(), searches: z.string().optional() }).optional(),
      /** What a program sees, as its function gets it (`judges/code.ts`). Without it, it gets the texts. */
      data: z.record(z.string(), z.unknown()).optional(),
    })).min(1).max(L.judgeAnswers),
  }),
  /** What is in a test database, for the entries of the business map about its tables (DAT-4). Nobody runs a package for it. */
  z.object({ do: z.literal('tables'), ...order, connection: Id, work: TablesWork }),
  /** Which fields the records of the company have in one of its systems (CNX-8). Nobody runs a package for it. From the number 10 on. */
  z.object({ do: z.literal('fields'), ...order, connection: Id, work: FieldsWork }),
  /**
   * A text that somebody tries with the content rules (SAF-2), for what only the network of the company can look for: with its own servers, and with
   * its model for subjects. `text` is locked for this Runtime and holds a `TextToTry`; `key`: for whom the answer is locked. Nobody runs a package for
   * it, and nothing of it is written down. A Runtime that takes `try` or `tests` takes it, because it asks for less than either of them. From the
   * number 6 on.
   */
  z.object({ do: z.literal('text'), ...order, key: TextKey, text: LockedText }),
  /**
   * Simulated users talk with the agents of a draft (QUA-4). Each conversation is told as soon as it is over (`RoundProgressSchema`). When the
   * order is given a second time, because the program that had it ended, `round` names the conversations that Studio has, and what they cost.
   */
  z.object({ do: z.literal('simulate'), ...order, round: RoundOrderSchema }),
  /**
   * How sure a step `classify` is of cases whose class people have marked (FLW-6), so that its scores can be set right. `step`: what decides about a
   * class, as in the package: `title`, `question`, `classes`, `model` and `votes`. The marks stay in Studio. Nobody runs a package for it: only the model
   * of the area that has the role is asked, as the step asks it. A Runtime that takes `try` or `tests` takes it. From the number 9 on.
   */
  z.object({
    do: z.literal('classify'), ...order, step: z.record(z.string(), z.unknown()),
    cases: z.array(z.object({
      /** Studio's own name for it. It comes back with the result. */
      id: z.string().min(1).max(100),
      /** What the step looks at. */
      of: z.unknown(),
    })).min(1).max(L.classCases),
  }),
  /**
   * What went wrong in the real work of the area `from`, in groups (QUA-5). The Runtime reads it and names the groups itself: names and numbers come
   * back, and no word of a case. `area` is the area for tests that the settings of `from` name. Nobody runs a package for it. From the number 11 on.
   */
  z.object({ do: z.literal('groups'), ...order, from: AreaId, groups: GroupsOrderSchema }),
  /**
   * A change of the draft that would repair one of these groups, written by a model and tried in the area for tests: with the cases of the group, whose
   * data is replaced before, and with all tests. What is known is told each time that something is over. From the number 11 on.
   */
  z.object({ do: z.literal('improve'), ...order, from: AreaId, improve: ImproveOrderSchema }),
])
export type StudioLinkOrder = z.infer<typeof StudioLinkOrder>
export type StudioLinkOrderKind = StudioLinkOrder['do']
/** What the settings of a Runtime have to take for an order of this kind: one of these. */
export const STUDIO_LINK_TAKEN_AS = { try: ['try'], tests: ['tests'], judge: ['tests', 'try'], tables: ['tables'], fields: ['fields'], text: ['tests', 'try'], simulate: ['tests'], classify: ['tests', 'try'], groups: ['tests'], improve: ['tests'] } as const satisfies Record<StudioLinkOrderKind, readonly StudioLinkTakes[]>
export const takesOrder = (takes: readonly string[], kind: StudioLinkOrderKind): boolean => STUDIO_LINK_TAKEN_AS[kind].some((one) => takes.includes(one))

/** How far an order is. A round names its conversations, a try its steps, and an improvement everything that it knows. */
export const OrderProgress = z.union([RoundProgressSchema, GroupsProgressSchema, ImproveProgressSchema, TryProgress])
export type OrderProgress = z.infer<typeof OrderProgress>

export const StudioLinkNews = z.object({
  /** Each is read by itself (`readOrder`). */
  orders: z.array(z.unknown()).max(L.atOnce),
  /** How many orders Studio takes in `waiting`. Only for a program that has it. Not there: a Studio from before this. */
  waiting: z.int().min(0).optional(),
  /** Orders of `busy` and `waiting` that nobody waits for any more: the Runtime ends their runs and answers nothing. */
  stopped: z.array(Uuid).max(L.atOnce + L.waiting),
  /** What people said to these orders, after the number that the Runtime has heard. `what` is a `TrySaid`. */
  said: z.array(z.object({ order: Uuid, number: z.int().min(1), what: z.unknown() })).max((L.atOnce + L.waiting) * TRY_LIMITS.said).optional(),
  /** The newest list, when the Runtime has another one; else null. */
  releases: StudioLinkReleases.nullable(),
  /** What the units say, when the Runtime takes rules and has others. */
  rules: StudioLinkRules.optional(),
  /** The shares of the Runtime, for one that has said `limits`: all of them each time. One with another number than the Runtime has is news. */
  shares: known(StudioLinkShare, STUDIO_LINK_RULE_LIMITS.limits).optional(),
  /** The newest signed version of the organisation's content rules, when the Runtime has heard of another one. */
  contentRules: z.object({ number: z.int().min(1), digest: Digest }).nullable().optional(),
  /** The designs of emails that are in use, all of them each time, when the Runtime has heard of other ones. */
  mailDesigns: StudioLinkMailDesigns.optional(),
})
export type StudioLinkNews = z.infer<typeof StudioLinkNews>

/** Reads one order. Null: it is of a newer Studio, and is answered with `not_understood`. `id` is null when it has not even that. */
export function readOrder(value: unknown): { id: string | null; order: StudioLinkOrder | null } {
  const read = StudioLinkOrder.safeParse(value)
  if (read.success) return { id: read.data.id, order: read.data }
  const id = z.object({ id: Uuid }).safeParse(value)
  return { id: id.success ? id.data.id : null, order: null }
}

// ── the answer of an order ───────────────────────────────────────────────────

/**
 * Why an order was not done.
 * - `not_allowed`: the Runtime's settings do not take orders of this kind;
 * - `area_unknown`, `area_not_for_tests`: there is no such area, or it is one for real work;
 * - `not_understood`, `not_supported`: the program is too old for it, or was built without this part;
 * - `package_refused`, `input_refused`: the draft cannot run, or not with this input; the message says why;
 * - `stopped`: somebody ended it in the Runtime;
 * - `could_not_run`: anything else.
 */
export const STUDIO_LINK_FAILURES = ['not_allowed', 'area_unknown', 'area_not_for_tests', 'not_understood', 'not_supported', 'package_refused', 'input_refused', 'stopped', 'could_not_run'] as const
export type StudioLinkFailure = (typeof STUDIO_LINK_FAILURES)[number]

export const StudioLinkAnswer = z.union([
  z.object({ failed: z.enum(STUDIO_LINK_FAILURES), message: z.string().max(L.messageChars) }),
  /** What the run or the tests brought. Its form belongs to the kind of the order. */
  z.object({ result: z.record(z.string(), z.unknown()) }),
])
export type StudioLinkAnswer = z.infer<typeof StudioLinkAnswer>

/** What `tests` brings: the text of the report (docs/agents/test-report.md), also when the tests failed. */
export const StudioLinkTested = z.object({ report: z.string().min(1), /** When the order asks for it. */ judged: StudioLinkJudgedRuns.optional() })
export type StudioLinkTested = z.infer<typeof StudioLinkTested>

/** What `text` brings: a `TriedText` (`../content-rules/tried.ts`), locked for the request that waits for it. */
export const StudioLinkTriedText = z.object({ locked: LockedAnswer })
export type StudioLinkTriedText = z.infer<typeof StudioLinkTriedText>

/** What `judge` brings: for each answer that was judged what the judge said, each time. */
export const StudioLinkJudged = z.object({
  /** The model that judged, as the settings of the area name it. Null: a program judged, or nobody knows it. */
  model: z.string().max(2_048).nullable(),
  /** In US dollars. */
  cost_usd: z.string().regex(/^\d{1,12}(?:\.\d{1,20})?$/),
  answers: z.array(z.object({
    id: z.string().min(1).max(100),
    said: z.array(z.object({
      /** On the scale of the judge. Null: there is no result, and the reason says why. */
      result: z.int().min(0).max(100).nullable(),
      reason: z.string().max(L.messageChars),
      /** Only of a program: the line of its file where it failed, what it printed, and how long it took, by itself and with the box around it. */
      ran: z.object({ line: z.int().min(1).nullable(), printed: z.string().max(2 * L.judgePrinted + 200), ms: z.number().min(0).nullable(), aroundMs: z.number().min(0).nullable() }).optional(),
    })).min(1).max(L.judgeTimes),
  })).max(L.judgeAnswers),
})
export type StudioLinkJudged = z.infer<typeof StudioLinkJudged>

/** What `classify` brings: for each case the class that the step gives, and its score as the model says it, before anything sets it right. */
export const StudioLinkClassified = z.object({
  /** The model of the role, as the settings of the area name it. */
  model: z.string().max(2_048).nullable(),
  /** In US dollars. */
  cost_usd: z.string().regex(/^\d{1,12}(?:\.\d{1,20})?$/),
  cases: z.array(z.object({
    id: z.string().min(1).max(100),
    /** Null: there is no result, and the reason says why. */
    said: z.object({ class: Id, score: z.string().regex(/^(?:0(?:\.\d{1,4})?|1(?:\.0{1,4})?)$/) }).nullable(),
    reason: z.string().max(L.messageChars),
  })).max(L.classCases),
})
export type StudioLinkClassified = z.infer<typeof StudioLinkClassified>

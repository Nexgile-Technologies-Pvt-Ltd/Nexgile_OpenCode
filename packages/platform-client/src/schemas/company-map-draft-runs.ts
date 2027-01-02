/**
 * DRF-1 (#2446): the agent that drafts the company map over several sources (docs/cloud/company-map-drafts.md). What it writes are entries of the map, as drafts, and people decide about
 * them there. Here is the work itself: what somebody ordered, what it did, what it cost, what it asks a person, and what it could not find out.
 *
 * Under /api/v1/orgs/:orgId/company-map/draft-runs:
 *
 * GET  /                 companyMap.draftRuns.list     company_map.read            the newest first, and what a new one can begin with
 * POST /                 companyMap.draftRuns.start    company_map.write, data.ask
 * GET  /:runId           companyMap.draftRuns.get      company_map.read
 * POST /:runId/stop      companyMap.draftRuns.stop     company_map.write           ends it. What it wrote stays
 * POST /:runId/answers   companyMap.draftRuns.answer   company_map.write, data.ask
 *
 * Every source is asked with the rights of the person who started it, as they are at that moment. A run is there only for people who may write or approve in the map and may ask each of its
 * sources: everybody else gets 404, and no hint. Only people start, stop and answer: no token does, and no agent. While `cloud.company_map` is off every route answers 403.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { COMPANY_MAP_KINDS, COMPANY_MAP_LIMITS, COMPANY_MAP_STATES, CompanyMapOwner, CompanyMapValid } from './company-map.ts'
import { STUDIO_MAP_ALONE, STUDIO_MAP_RISKS } from './studio-map.ts'
import { TimeZone } from './workspaces.ts'
import { StudioPerson } from './studio-projects.ts'

export const MAP_DRAFT_LIMITS = {
  /** Sources of one run, and areas that somebody names for it. */
  sources: 8,
  areas: 10,
  /** US dollars. */
  mostUsd: 100,
  usualUsd: 10,
  /** Questions to the model in one run. It ends at them, whatever a model costs. */
  rounds: 80,
  /** Runs on one page. */
  page: 20,
  /** Answers to choose from. "I do not know" is always one more. */
  options: 4,
  /** What a run did, left out and could not find out, in one answer. */
  leftOut: 500,
  openPoints: 200,
  questions: 50,
  entries: 2_000,
  /** DRF-3: files, folders and sources of Knowledge that somebody chooses, files that one run reads, and sentences that are shown of each. */
  paperPicks: 50,
  papers: 200,
  quotes: 3,
  /** DRF-2: numbers that one run shows, and places of one number. */
  numbers: 300,
  numberPlaces: 20,
  /** So long the run is kept after its end. Its drafts stay in the map. */
  keptDays: 90,
} as const
const L = MAP_DRAFT_LIMITS
const Count = z.number().int().min(0)

/**
 * What it did, one after the other. `isDone`: false as long as more can come.
 * `read`: the catalogue of each source. `found`: things, and those of them that several sources know. `tried`: links against the data. `named`: tables that got a name and a meaning
 * from a model. `papers`: documents that were read, sentences that stand in them word by word, and those that were thrown away because they do not. `numbers`: in how many views, and in how many
 * kept answers and often asked questions it looked for numbers, and how many it found and proposes. `rest`: what it could not find out, written down.
 */
export const CompanyMapDraftStep = z.discriminatedUnion('do', [
  /** `partly`: tables of which the person who started it may see only some rows. Everything was tried with those. */
  z.strictObject({ do: z.literal('read'), isDone: z.boolean(), sources: Count, tables: Count, columns: Count, partly: Count.optional() }),
  /** `unheard`: tables about which a source gave no answer in time. What they have in common with the other sources can be missing. */
  z.strictObject({ do: z.literal('found'), isDone: z.boolean(), things: Count, several: Count, unheard: Count.optional() }),
  z.strictObject({ do: z.literal('tried'), isDone: z.boolean(), links: Count, hold: Count, dropped: Count }),
  z.strictObject({ do: z.literal('named'), isDone: z.boolean(), tables: Count, of: Count }),
  z.strictObject({ do: z.literal('papers'), isDone: z.boolean(), papers: Count, of: Count, sentences: Count, dropped: Count }),
  z.strictObject({ do: z.literal('numbers'), isDone: z.boolean(), views: Count, others: Count, found: Count, proposed: Count }),
  z.strictObject({ do: z.literal('rest'), isDone: z.boolean(), points: Count }),
])
export type CompanyMapDraftStep = z.infer<typeof CompanyMapDraftStep>

/**
 * Why it ended, or why its agent ended before the programs did. `money`: the most that it may cost. `budget`: a budget of the organisation. `model`: the model gave no answer, or none that
 * could be read. `rules`: a rule for messages kept something from the model. `no_model`: no model is connected, or not this one. `rounds`: the agent took too long. `no_right`: its person may
 * not do this any more. `source`: a source did not answer. `day`: a source has a limit for each day, and it is reached. `full`: the map has room for no more. `lost`: it ended its program again
 * and again. `off`: the company map or the databases were switched off.
 */
export const MAP_DRAFT_WHYS = ['money', 'budget', 'model', 'rules', 'no_model', 'rounds', 'no_right', 'source', 'day', 'full', 'lost', 'off', 'broken'] as const
export type CompanyMapDraftWhy = (typeof MAP_DRAFT_WHYS)[number]

/**
 * Why a table is not proposed. `agent`: the agent left it out. `person`: somebody took it out of the map. `area`: it belongs to none of the areas. The others were decided by the programs,
 * by its name, its columns or its rows.
 */
export const MAP_DRAFT_LEFT_OUT = [
  'old', 'ready_made', 'rights', 'by_itself', 'same_as', 'technical', 'copy', 'throwaway', 'no_columns', 'odd_name', 'unreadable', 'no_right', 'too_slow', 'gone', 'failed', 'agent', 'person', 'area',
] as const
export const CompanyMapDraftLeftOut = z.strictObject({
  source: z.string(), table: z.string(), why: z.enum(MAP_DRAFT_LEFT_OUT),
  /** The table that says the same rightly. */
  instead: z.string().nullable(),
  /** What the agent wrote about it. */
  said: z.string().nullable(),
})
export type CompanyMapDraftLeftOut = z.infer<typeof CompanyMapDraftLeftOut>

/**
 * What it could not find out. `clock_unsaid`: tables with times that say no time zone, in a source of which nobody has said by which clock it writes (PRV-8). `no_key`: nothing makes the rows of a table different. `two_targets`: a column could lead to two tables. `not_unique`: a column leads to a table in which its
 * value stands in several rows. `later`: tables that nobody looked at, because there were too many. `no_answer`: questions that the source did not answer in time. `said`: in words of the agent.
 * `no_entry`: sentences of documents about tables that the map does not have. `some_rows`, `masked`, `maybe_masked`: the database itself hides rows or values from the account of the connection (PRV-6). With
 * `count` in place of `of`: so many tables or columns, because there are more than three.
 */
export const MAP_DRAFT_POINTS = ['clock_unsaid', 'some_rows', 'masked', 'maybe_masked', 'no_key', 'two_targets', 'not_unique', 'later', 'no_answer', 'said', 'no_entry'] as const
export const CompanyMapDraftPoint = z.strictObject({
  why: z.enum(MAP_DRAFT_POINTS), source: z.string().nullable(),
  /** A table or a column: `dbo.VBAK.VKGRP`. */
  of: z.string().nullable(), count: Count.nullable(), said: z.string().nullable(),
})
export type CompanyMapDraftPoint = z.infer<typeof CompanyMapDraftPoint>

/** DRF-3: a sentence of a document that is about a question, for somebody who may open the document. */
export const CompanyMapDraftQuote = z.strictObject({ quote: z.string(), place: z.string().nullable(), file: Id, name: z.string() })
export type CompanyMapDraftQuote = z.infer<typeof CompanyMapDraftQuote>

export const CompanyMapDraftQuestion = z.strictObject({
  id: Id,
  /**
   * `which_table`: two tables of one source hold the same things. `which_number`: several places count something of the same name in different ways.
   * `limit`: a number has a limit that nobody has written down, or nobody has said whether some rows count in it. The page has the sentence for these three. `agent`: in words of the agent.
   */
  asks: z.enum(['which_table', 'which_number', 'limit', 'agent']),
  text: z.string(),
  /** Why the agent asks, or for a `limit` what it asks in its own words. Empty for `which_table`, and for a limit that comes out of a document. */
  because: z.string(),
  /**
   * For `which_table`, why the first option looks better: `named_by` so many `tables`, `most_keys` it has more of them, `most_fields` it says more about each, `looked_after` rows of it still
   * change and those of the other one do not.
   */
  reasons: z.array(z.strictObject({ sign: z.enum(['named_by', 'most_keys', 'most_fields', 'looked_after', 'only_order']), tables: Count.optional() })),
  /** For `which_table`: what documents say about one of the two. It is a reason to look at, and decides nothing. Those that this person may not open are left out. */
  papers: z.array(CompanyMapDraftQuote).max(4),
  source: z.string().nullable(),
  /** For `which_number`: the `id` of a number of this run for each option. For `limit`: those that it is about. */
  numbers: z.array(z.string()).max(L.numbers),
  /**
   * For `limit`, when it is not about a number of days or an amount but about rows: the number `like` leaves out what has one of `values` as `column`, or carries this mark when `values` is null, and
   * nobody has written down whether it counts in `numbers`. The options are `out` and `in`.
   */
  rows: z.strictObject({ like: z.string(), table: z.string(), column: z.string(), values: z.array(z.string()).nullable() }).nullable(),
  /** "I do not know" is not among them. */
  options: z.array(z.strictObject({ id: z.string(), text: z.string() })).min(2).max(L.options),
  askedAt: Timestamp,
  /** The id of an option, or `unknown`. Null: nobody has answered yet. */
  answer: z.string().nullable(),
  answeredBy: StudioPerson.nullable(),
  answeredAt: Timestamp.nullable(),
})
export type CompanyMapDraftQuestion = z.infer<typeof CompanyMapDraftQuestion>
export const MAP_DRAFT_UNKNOWN = 'unknown'

/** One that it wrote, as it stands in the map now. One that is not there any more, or not for this person, is left out. */
export const CompanyMapDraftEntry = z.strictObject({
  kind: z.enum(COMPANY_MAP_KINDS), id: z.string(), title: z.string(), state: z.enum(COMPANY_MAP_STATES), risk: z.enum(STUDIO_MAP_RISKS),
  /** Why it is decided by itself, and not together with others. */
  alone: z.enum(STUDIO_MAP_ALONE).nullable(),
  /** Which sources of this draft it comes from, such as `database crm`: two systems call their customers by the same word. */
  sources: z.array(z.string()),
  /** Nobody has decided about it yet. */
  isOpen: z.boolean(),
})
export type CompanyMapDraftEntry = z.infer<typeof CompanyMapDraftEntry>
export const CompanyMapDraftGroup = z.strictObject({
  /** For the list of the entries: `GET /company-map?draft=…&group=…`. */
  id: z.string(),
  /**
   * `thing`: what several sources know, with its tables. `area`: what belongs to one part of the company. `source`: the rest of a source. `numbers`: numbers, without a title. `paper`: words out
   * of documents, without a title. In their order nothing waits for a later one.
   */
  kind: z.enum(['thing', 'area', 'source', 'numbers', 'paper']), title: z.string(), entries: z.array(CompanyMapDraftEntry),
})
export type CompanyMapDraftGroup = z.infer<typeof CompanyMapDraftGroup>

/**
 * DRF-3: what became of a document. `waiting`: not read yet. `read`. `no_text`: nobody has read a text out of it, as with a scan. `same`: another one has the same text. `not_valid`: its source,
 * or a person, says that it does not count any more. `kept`: its label keeps it from this model. `closed`: the person of the draft may not open it, or not any more. `later`: the draft ended
 * before, or its money did. `unread`: the model gave no answer that could be read.
 */
export const MAP_DRAFT_PAPER_STATES = ['waiting', 'read', 'no_text', 'same', 'not_valid', 'kept', 'closed', 'later', 'unread'] as const
export const CompanyMapDraftPaper = z.strictObject({
  /** Null, with the name and where it is from, for somebody who may not open it. */
  file: Id.nullable(), name: z.string().nullable(), from: z.string().nullable(),
  state: z.enum(MAP_DRAFT_PAPER_STATES),
  /** `2026-10-01`: from when on it holds, or when it was changed last. */
  dated: z.string().nullable(),
  /** Sentences of it beside an entry, and those that were thrown away because they do not stand in it. */
  used: Count, dropped: Count,
  /** So many newer ones say something else. */
  newer: Count,
  /** Some of its sentences, and the entry that rests on each. Empty for somebody who may not open it. */
  quotes: z.array(z.strictObject({ quote: z.string(), place: z.string().nullable(), passage: Id.nullable(), entry: z.strictObject({ kind: z.enum(COMPANY_MAP_KINDS), id: z.string(), title: z.string() }) })).max(L.quotes),
})
export type CompanyMapDraftPaper = z.infer<typeof CompanyMapDraftPaper>

/**
 * DRF-2: why a number has no try beside a place. `by_group`: the place only says it for each of several groups. `no_time`: the place counts by no time that could be read. `still_open`: all its
 * times are still going on. `no_rows`: there was nothing to count. `no_answer`: the source, or the place, gave no answer. `limit`: the limits of the source did not allow the question. `changes`: the place gives something else each time. `no_place`: it was
 * only read about, and nobody counts it there. `never_run`: a procedure could change something, so it is read and not run. `own_rows`: whoever started the run sees only some rows of its tables.
 */
export const MAP_DRAFT_NOT_TRIED = ['by_group', 'no_time', 'still_open', 'no_rows', 'no_answer', 'limit', 'changes', 'no_place', 'never_run', 'own_rows'] as const
/**
 * Why a number is not proposed, beside the codes of a translation (docs/cloud/company-map-models.md). `two_currencies`: amounts in several currencies are added up. `not_used`: its place has had no
 * line for more than a year. `no_own_value`: the source gave no answer to its formula. `differs`: it gives something else than its place. `other_there`: the map has one of this name that counts in another way. `removed`: somebody took it out of the
 * map. `not_chosen`: a person said that another one counts. `nobody_knows`: nobody could say which one counts, or where its limit is. `counts_nothing`: no row that is there fulfils its conditions.
 * `lacks_number`: it is made of another one that is not proposed.
 */
export const MAP_DRAFT_NUMBER_WHYS = ['two_currencies', 'not_used', 'no_own_value', 'differs', 'other_there', 'removed', 'not_chosen', 'nobody_knows', 'counts_nothing', 'lacks_number'] as const
export const CompanyMapDraftNumber = z.strictObject({
  /** The same for as long as its first place is there. */
  id: z.string(), title: z.string(), unit: z.string().nullable(),
  /** `proposed`: a draft of the map. `there`: the map has it already, maybe under another name. `asks`: a person has to say something first. `left`: it is not proposed. */
  state: z.enum(['proposed', 'there', 'asks', 'left']),
  /** The number of the map, for somebody who sees it. */
  entry: z.strictObject({ id: z.string(), title: z.string() }).nullable(),
  /** As the map would say it. Null: it cannot. */
  formula: z.string().nullable(), where: z.string().nullable(), day: z.string().nullable(),
  /** The source whose tables it counts. */
  source: z.string().nullable(),
  places: z.array(z.strictObject({
    /** `paper`: a document says how it is counted. `table`: a model read it out of the tables, and nobody has written it down. */
    kind: z.enum(['view', 'procedure', 'answer', 'question', 'paper', 'table']), source: z.string().nullable(),
    /** `dbo.v_sales_month`. Null for an answer and a question, and for a document that this person may not open. */
    name: z.string().nullable(), column: z.string().nullable(),
    /** The document, for somebody who may open it. */
    file: Id.nullable(),
    /** The kept answer. */
    answer: Id.nullable(),
    /** So often the same was asked. */
    times: Count.nullable(),
  })).max(L.numberPlaces),
  /**
   * What it gave for these days, and what its first place gave. Null for all: for every row that is there. Values are left out for somebody who may not see every row of its tables. `percent`: so
   * much more, or less, than the place.
   */
  tried: z.strictObject({ from: z.string().nullable(), to: z.string().nullable(), value: z.string().nullable(), there: z.string().nullable(), isSame: z.boolean().nullable(), percent: z.number().nullable() }).nullable(),
  /** Where several are called the same: how much more it gave than the first of them for the same days, in percent. Null: there is none, or nobody can say it. */
  differs: z.number().nullable(),
  /** Why nothing was compared. */
  notTried: z.enum(MAP_DRAFT_NOT_TRIED).nullable(),
  /** `name`: what the reason is about. */
  why: z.strictObject({ code: z.string().max(60), name: z.string().nullable() }).nullable(),
})
export type CompanyMapDraftNumber = z.infer<typeof CompanyMapDraftNumber>

const Summary = {
  id: Id,
  /** `waiting`: it works, or goes on in a moment. `asking`: everything that is possible without an answer is done. */
  state: z.enum(['waiting', 'asking', 'done', 'failed', 'stopped']),
  why: z.enum(MAP_DRAFT_WHYS).nullable(),
  /** It waits for this source and goes on by itself at `next`. `source`: it does not answer. `day`: it has answered as much as it may for one day. */
  pause: z.strictObject({ why: z.enum(['source', 'day']), source: z.string(), next: Timestamp }).nullable(),
  /** In whose name every source is asked. Null for a person whose account was deleted. */
  person: StudioPerson.nullable(),
  sources: z.array(z.strictObject({ key: z.string(), name: z.string() })),
  areas: z.array(z.string()),
  /** Documents that it reads. */
  paperCount: Count,
  /** Null: the programs alone. */
  model: z.string().nullable(),
  mostUsd: z.number().min(0),
  /** Null: nobody knows the price of this model. */
  usd: z.number().min(0).nullable(),
  at: Timestamp,
  endedAt: Timestamp.nullable(),
  /** So long it has worked, without the time in which it waited for a person. */
  seconds: z.number().min(0),
  /** What it wrote, and how much of it nobody has decided about yet. */
  drafts: Count,
  openDrafts: Count,
  openQuestions: Count,
}
export const CompanyMapDraftRunSummary = z.strictObject(Summary)
export type CompanyMapDraftRunSummary = z.infer<typeof CompanyMapDraftRunSummary>
export const CompanyMapDraftRun = z.strictObject({
  ...Summary,
  tokens: z.strictObject({ in: Count, out: Count }),
  /** Questions to the sources and to the model. */
  asked: z.strictObject({ sources: Count, model: Count }),
  steps: z.array(CompanyMapDraftStep),
  questions: z.array(CompanyMapDraftQuestion).max(L.questions),
  groups: z.array(CompanyMapDraftGroup),
  papers: z.array(CompanyMapDraftPaper).max(L.papers),
  numbers: z.array(CompanyMapDraftNumber).max(L.numbers),
  leftOut: z.array(CompanyMapDraftLeftOut).max(L.leftOut),
  openPoints: z.array(CompanyMapDraftPoint).max(L.openPoints),
  may: z.strictObject({ stop: z.boolean(), answer: z.boolean() }),
})
export type CompanyMapDraftRun = z.infer<typeof CompanyMapDraftRun>

export const CompanyMapDraftRuns = z.strictObject({
  runs: z.array(CompanyMapDraftRunSummary).max(L.page),
  /** Where the next page begins, or null after the last one. */
  next: Id.nullable(),
  /** What a new one can begin with. Null for somebody who may not start one. */
  start: z.strictObject({
    /** Those that this person may ask. `isReady`: a question gets to it now. `isTaken`: another run works with it. `inMap`: tables that the map has already. */
    sources: z.array(z.strictObject({ key: z.string(), name: z.string(), tables: Count, inMap: Count, isReady: z.boolean(), isTaken: z.boolean() })),
    /** Those of the map. Somebody can name another one. */
    areas: z.array(z.string()),
    /** The models of the organisation, the usual one first. `isPriced`: its costs are known, so the run can stop at the most that it may cost. Empty: only the programs can draft. */
    models: z.array(z.strictObject({ id: z.string(), isPriced: z.boolean() })),
  }).nullable(),
})
export type CompanyMapDraftRuns = z.infer<typeof CompanyMapDraftRuns>

/** A file, a folder with everything below it, or a connected source of Knowledge. Of a folder and a source what its person may open is read. */
export const CompanyMapDraftPaperPick = z.strictObject({ kind: z.enum(['file', 'folder', 'source']), id: Id })
export type CompanyMapDraftPaperPick = z.infer<typeof CompanyMapDraftPaperPick>
/** One that somebody can choose. `from`: of a file, where it is kept. `files`: of a folder or a source, how many files this person may open. */
export const CompanyMapDraftPaperChoice = z.strictObject({ kind: z.enum(['file', 'folder', 'source']), id: Id, name: z.string(), from: z.string().nullable(), files: Count.nullable() })
export type CompanyMapDraftPaperChoice = z.infer<typeof CompanyMapDraftPaperChoice>
/** In one answer. */
export const MAP_DRAFT_CHOICES = 30
const words = (chars: number) => z.string().trim().min(1).max(chars).refine((text) => !/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/.test(text), 'This text has a sign in it that nobody sees.')
export const CompanyMapDraftStart = z.strictObject({
  /** Made by whoever asks: a second request with it is the same run. */
  id: z.uuid(),
  sources: z.array(z.string().min(1).max(100)).max(L.sources).refine((keys) => new Set(keys).size === keys.length, 'Each source once.'),
  /** DRF-3: what it reads beside the sources, or alone. A model has to read it. */
  papers: z.array(CompanyMapDraftPaperPick).max(L.paperPicks).refine((picks) => new Set(picks.map(({ kind, id }) => `${kind} ${id}`)).size === picks.length, 'Each one once.').default([]),
  areas: z.array(words(COMPANY_MAP_LIMITS.areaChars)).max(L.areas).default([]),
  /** Null: the programs alone. */
  model: z.string().min(1).max(200).nullable(),
  mostUsd: z.number().min(0).max(L.mostUsd).default(L.usualUsd),
  /** Who is responsible for what it finds, and from which day on that holds: no program can know it, and nobody can approve an entry without. Usually the person who starts it, from today on. */
  owner: CompanyMapOwner.optional(),
  valid: CompanyMapValid.optional(),
  /** By which clock a day begins in every table that has times: `Europe/Berlin`. Without it that is a question at each of them, and until somebody answers it a day is one of UTC. */
  timeZone: TimeZone.optional(),
  /** In which language the agent writes: `de`. */
  language: z.string().regex(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/).default('en'),
}).superRefine(({ sources, papers, model }, ctx) => {
  if (sources.length + papers.length === 0) ctx.addIssue({ code: 'custom', path: ['sources'], message: 'Choose a source or a document.' })
  if (papers.length > 0 && model === null) ctx.addIssue({ code: 'custom', path: ['model'], message: 'Only a model can read documents. Choose one, or leave the documents out.' })
})
export type CompanyMapDraftStart = z.input<typeof CompanyMapDraftStart>

const RUNS = '/api/v1/orgs/:orgId/company-map/draft-runs' as const
const PAPERS = '/api/v1/orgs/:orgId/company-map/draft-papers' as const
const ofOrg = z.strictObject({ orgId: Id })
const ofRun = z.strictObject({ orgId: Id, runId: Id })
const people = { auth: 'session', scope: 'org' } as const

export const MAP_DRAFT_ROUTES = {
  'companyMap.draftRuns.list': defineRoute({ ...people, id: 'companyMap.draftRuns.list', method: 'GET', path: RUNS, params: ofOrg, query: z.strictObject({ before: Id.optional() }), response: CompanyMapDraftRuns }),
  /** Files, folders and sources of Knowledge with this in their name, for somebody who may start a draft. Without it the newest files. */
  'companyMap.draftRuns.papers': defineRoute({ ...people, id: 'companyMap.draftRuns.papers', method: 'GET', path: PAPERS, params: ofOrg, query: z.strictObject({ search: z.string().max(200).optional() }), response: z.strictObject({ choices: z.array(CompanyMapDraftPaperChoice).max(MAP_DRAFT_CHOICES) }) }),
  'companyMap.draftRuns.start': defineRoute({ ...people, id: 'companyMap.draftRuns.start', method: 'POST', path: RUNS, params: ofOrg, body: CompanyMapDraftStart, response: CompanyMapDraftRun }),
  'companyMap.draftRuns.get': defineRoute({ ...people, id: 'companyMap.draftRuns.get', method: 'GET', path: `${RUNS}/:runId`, params: ofRun, response: CompanyMapDraftRun }),
  'companyMap.draftRuns.stop': defineRoute({ ...people, id: 'companyMap.draftRuns.stop', method: 'POST', path: `${RUNS}/:runId/stop`, params: ofRun, body: z.strictObject({}), response: CompanyMapDraftRun }),
  'companyMap.draftRuns.answer': defineRoute({
    ...people, id: 'companyMap.draftRuns.answer', method: 'POST', path: `${RUNS}/:runId/answers`, params: ofRun, body: z.strictObject({ question: Id, answer: z.string().min(1).max(40) }), response: CompanyMapDraftRun,
  }),
} as const

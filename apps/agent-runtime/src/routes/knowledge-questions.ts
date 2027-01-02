/**
 * Testing and measuring a knowledge base (KBS-5, #1998): questions whose answer is known, how many of them find it, and what a run has found. All of
 * it is for whoever changes the documents of the base; to see what another person finds is for its owner and an administrator.
 * docs/agents/knowledge-bases.md is the page.
 */
import { AMONG, type MeasurementView, MOST_COMPARED, MOST_DRAFTED, MOST_QUESTIONS, type QuestionView } from '@nexgile/agent-runtime/knowledge-bases'
import { changedSettings } from '@nexgile/agent-runtime/search'
import { type DraftingRow, pageOf } from '@nexgile/agent-runtime/store'
import { CSV_SEPARATORS } from '@nexgile/agent-runtime/usage'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { Id, Question, Search, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { savedAs } from '../inbox/given-file.ts'
import { measuredTable, questionTable, readQuestionTable, TABLE_LANGUAGES } from '../knowledge/question-table.ts'
import { searchOfRun } from '../runs/search-of-run.ts'
import { AgeInWords, asked, at, BasePath, type Context, DocumentName, feature, inWords, limit, Maker, makersIn, named, ONE, Searching, VersionNumber, who } from './knowledge-bases.ts'
import { RunPath } from './runs.ts'

const LARGEST_TABLE = 5 * 1024 * 1024
const CSV = ['text/csv', 'application/octet-stream', 'application/json', 'text/plain', 'application/vnd.ms-excel'] as const

const Right = z.strictObject({
  /** The name of a document of the version that answers, or its title when only one is called so. */
  document: DocumentName,
  /** A piece of the text in which the answer stands. Null: anywhere in the document. */
  text: z.string().trim().min(1).max(20_000).nullable().default(null),
  /** It looks like the answer, and is none. */
  isWrong: z.boolean().default(false),
})
const KnownQuestion = z.object({
  id: Id,
  question: z.string(),
  /** `draft`: a model has written it, and it counts for nothing until a person has said that it is good. */
  state: z.enum(['known', 'draft']),
  from: z.enum(['search', 'hand', 'file', 'model']),
  /** Of a draft: whoever wanted it. */
  by: Maker,
  at: Time,
  changedAt: Time,
  marks: z.array(z.object({
    /** Of the document. */
    name: z.string(),
    title: z.string(),
    /** Where in the document: `Returns > Exceptions`. */
    place: z.string(),
    /** It comes from outside. Null: any part of the document, or the caller may not read it. */
    text: z.string().nullable(),
    isHidden: z.boolean(),
    isRight: z.boolean(),
  })),
})
const Drafting = z.object({
  wanted: z.int(),
  /** So many are there. */
  written: z.int(),
  by: Maker,
  at: Time,
  /** Null: the model still writes. */
  endedAt: Time.nullable(),
  /** Why there are fewer than wanted. `no_text`: every text of the base was looked at. `stopped`: somebody has ended it. `no_model`, `no_price`, `no_money`, `away`: the model could not write more. */
  why: z.string().nullable(),
})
const Numbers = z.object({
  /** Questions with a right part that is in this version. The numbers below are of these. */
  counted: z.int(),
  /** Their right part is among the first five. */
  among: z.int(),
  /** It is the first one. */
  first: z.int(),
  /** A part that somebody has marked as wrong is among the first five. */
  wrong: z.int(),
  /** They do not count: the document with the answer is not in this version, or says something else now. */
  gone: z.int(),
  /** They do not count: nobody has marked a right part. */
  notMarked: z.int(),
  /** While they were asked, a model did not answer. */
  lacking: z.int(),
  /** Milliseconds in which half of all searches were over, and 95 of 100. */
  p50: z.int().nullable(),
  p95: z.int().nullable(),
})
const Other = Searching.omit({ length: true, shared: true, draftUsd: true }).partial()
const Way = z.object({
  /** What is different to the settings of the base. Null: nothing, these are they. */
  tries: Other.nullable(),
  /** All of them. Null: the base is from before there were settings. */
  settings: Searching.nullable(),
  numbers: Numbers,
})
const Measurement = z.object({
  number: z.int(),
  /** Of the base. */
  version: z.int(),
  /** `changed`: another version answers, or another model for the meaning, and nobody had to ask for it. */
  why: z.enum(['asked', 'changed']),
  /** `stopped` and `failed`: it is not complete, and its numbers are of what was measured by then. */
  state: z.enum(['open', 'done', 'stopped', 'failed']),
  by: Maker,
  at: Time,
  endedAt: Time.nullable(),
  /** Known questions at its beginning. */
  questions: z.int(),
  /** Searches that are over, and all of them: each question once in each of the settings. */
  done: z.int(),
  total: z.int(),
  /** The measurement with which it was compared: the last one of another version, or of this one with another model for the meaning. Null: there is none. */
  before: z.int().nullable(),
  /** Questions whose right part was among the first five then and is not now, and the other way round. */
  lost: z.int(),
  won: z.int(),
  /** It was compared with the same version, for which another model compared the meaning. */
  isOfModel: z.boolean(),
  /** A model did not answer while it measured by itself, so it asks those questions once more, for this time. */
  again: z.int(),
  /** The settings of the base first. */
  ways: z.array(Way),
})
const Compared = z.object({ compared: z.array(z.object({ /** Names it, to take it away. */ key: z.string(), tries: Other })) })
const Found = z.object({ /** Null: the document was deleted, or the caller may not read it in the system from which it comes. */ name: z.string().nullable(), title: z.string().nullable(), part: z.int(), score: z.number(), is: z.enum(['right', 'wrong']).nullable() })
const Measured = z.object({
  id: Id,
  question: z.string(),
  /** The documents with a right part. */
  right: z.array(z.object({ /** Null: it is a document of another system, and the caller may not read it there. */ name: z.string().nullable(), title: z.string().nullable() })),
  /** What it found with each of the settings of the measurement, in their order. Null: it was not asked yet. */
  ways: z.array(z.object({
    /** Of its first right part, from 1. Null: it is not among those that an agent gets. */
    place: z.int().nullable(),
    wrongPlace: z.int().nullable(),
    /** Why it does not count: `gone`, `text_gone`, `not_marked`. */
    why: z.enum(['gone', 'text_gone', 'not_marked']).nullable(),
    /** What was missing, such as `meaning: away`. */
    lacks: z.string().nullable(),
    ms: z.int(),
    found: z.array(Found),
  }).nullable()),
})

const ONLY = ['all', 'missed', 'lost', 'won', 'gone', 'wrong'] as const
const language = z.enum(TABLE_LANGUAGES).default('en')
/** What the spreadsheet of the person takes between two cells, by the region of their computer. Without it, `semicolon` for `de` and else `comma`. */
const separator = z.enum(CSV_SEPARATORS).optional()
const MeasurementPath = BasePath.extend({ number: VersionNumber })
const QuestionPath = BasePath.extend({ question: z.uuid() })
/** Another length of the parts needs another index, and what the drafts of a day may cost says nothing about the search. */
const OtherGiven = changedSettings.omit({ length: true, shared: true, draftUsd: true }).refine((tries) => Object.values(tries).some((value) => value !== undefined), 'says nothing that is different')

async function questionsOf({ runtime, area }: Pick<Context, 'runtime' | 'area'>, all: readonly QuestionView[]): Promise<Array<z.input<typeof KnownQuestion>>> {
  const maker = await makersIn(runtime, area, all.map(({ madeBy }) => madeBy))
  return all.map(({ madeBy, madeAt, marks, ...question }) => ({ ...question, by: maker(madeBy), at: madeAt, marks: marks.map(({ passage, ...mark }) => ({ ...mark, text: passage })) }))
}
const questionOf = async (ctx: Context, one: QuestionView) => (await questionsOf(ctx, [one]))[0]!
async function draftingOf({ runtime, area }: Pick<Context, 'runtime' | 'area'>, one: DraftingRow): Promise<z.input<typeof Drafting>> {
  const maker = await makersIn(runtime, area, [one.madeBy])
  return { wanted: one.wanted, written: one.written, by: maker(one.madeBy), at: one.madeAt, endedAt: one.endedAt, why: one.why }
}
async function measurementsOf({ runtime, area }: Pick<Context, 'runtime' | 'area'>, all: readonly MeasurementView[]): Promise<Array<z.input<typeof Measurement>>> {
  const maker = await makersIn(runtime, area, all.map(({ madeBy }) => madeBy))
  return all.map(({ madeBy, madeAt, ways, ...one }) => ({ ...one, by: maker(madeBy), at: madeAt, ways: ways.map((way) => ({ ...way, tries: way.tries && named(way.tries) })) }))
}
const measurementOf = async (ctx: Context, one: MeasurementView) => (await measurementsOf(ctx, [one]))[0]!
const comparedOf = (all: ReadonlyArray<{ key: string; tries: object }>): z.input<typeof Compared> => ({ compared: all.map(({ key, tries }) => ({ key, tries: named(tries) })) })

export const knowledgeQuestionRoutes = [
  // ── Questions whose answer is known ────────────────────────────────────────
  route({
    id: 'knowledge_bases.questions',
    method: 'GET',
    path: `${ONE}/questions`,
    who,
    feature,
    summary: 'The questions of a knowledge base whose answer is known, or the drafts of a model that nobody has looked at, the newest first. For the owner, the editors and an administrator.',
    params: BasePath,
    query: z.object({ state: z.enum(['known', 'draft']).default('known'), /** A part of the question, or of the title of a document that is marked. */ search: Search.optional(), /** `next` of the page before. */ after: z.uuid().optional(), limit: limit(50, 200) }),
    answer: z.object({
      questions: z.array(KnownQuestion),
      /** So many fit, on this page and on all others. */
      count: z.int(),
      counts: z.object({ known: z.int(), /** Of the known ones, those with a right part. Only they can be measured. */ marked: z.int(), drafts: z.int(), /** Known ones and drafts together, at the most. */ most: z.int() }),
      /** The last time that a model was asked for questions. Null: never. */
      drafting: Drafting.nullable(),
      next: z.string().nullable(),
    }),
    async handle(ctx) {
      const { state, search, after, limit: most } = ctx.query
      const { questions: found, count, counts, drafting } = await asked(ctx.runtime.questionsOfBases.list(...at(ctx), { state, words: search ?? null, after: after ?? null, limit: most + 1 }))
      const { page: questions, last } = pageOf(found, most)
      return { questions: await questionsOf(ctx, questions), count, counts: { ...counts, most: MOST_QUESTIONS }, drafting: drafting && (await draftingOf(ctx, drafting)), next: last?.id ?? null }
    },
  }),
  route({
    id: 'knowledge_bases.add_question',
    method: 'POST',
    path: `${ONE}/questions`,
    who,
    feature,
    summary: `Adds a question with the places in which its answer stands. The same question again gets these places beside the ones that it has. A knowledge base can have ${MOST_QUESTIONS} questions.`,
    params: BasePath,
    body: z.strictObject({ question: Question, right: z.array(Right).max(50).default([]) }),
    answer: KnownQuestion,
    status: 201,
    errors: ['conflict', 'too_many'],
    handle: async (ctx) => questionOf(ctx, await asked(ctx.runtime.questionsOfBases.add(...at(ctx), ctx.body))),
  }),
  route({
    id: 'knowledge_bases.mark_part',
    method: 'PUT',
    path: `${ONE}/questions/mark`,
    who,
    feature,
    summary: 'Says of a part that a search has found whether it answers the question. The question is a known one from then on. The same again changes nothing.',
    params: BasePath,
    body: z.strictObject({ question: Question, document: DocumentName, version: z.int().min(1).max(2_147_483_647), /** Its number in the document, as the search says it. */ part: z.int().min(1).max(2_147_483_647), /** Null: it is neither, and what was said of it is taken back. */ is: z.enum(['right', 'wrong']).nullable() }),
    answer: z.object({ /** Null: nothing is left of it, because it was there for this mark alone. */ question: KnownQuestion.nullable() }),
    errors: ['conflict', 'too_many'],
    async handle(ctx) {
      const { question, is, ...seen } = ctx.body
      const known = await asked(ctx.runtime.questionsOfBases.mark(...at(ctx), question, seen, is))
      return { question: known && (await questionOf(ctx, known)) }
    },
  }),
  route({
    id: 'knowledge_bases.set_question',
    method: 'PATCH',
    path: `${ONE}/questions/:question`,
    who,
    feature,
    summary: 'Changes the words of a question or the places in which its answer stands, or says that a draft is good. What is left out stays as it is.',
    params: QuestionPath,
    body: z.strictObject({
      question: Question.optional(),
      /** In place of all right places that it has. Marks of wrong parts stay. */
      right: z.array(Right.omit({ isWrong: true })).max(50).optional(),
      isGood: z.literal(true).optional(),
      /** `changedAt` of the question that the caller has read. When somebody else has changed it since then, nothing is changed. */
      seen: z.iso.datetime().optional(),
    }).refine(({ seen: _, ...body }) => Object.values(body).some((value) => value !== undefined), 'says nothing that shall change'),
    answer: KnownQuestion,
    errors: ['conflict'],
    async handle(ctx) {
      const { question, right, isGood, seen } = ctx.body
      return questionOf(ctx, await asked(ctx.runtime.questionsOfBases.set(...at(ctx), ctx.params.question, { ...(question !== undefined && { question }), ...(right && { right }), ...(isGood && { isGood }), ...(seen !== undefined && { seen: new Date(seen) }) })))
    },
  }),
  route({
    id: 'knowledge_bases.remove_questions',
    method: 'POST',
    path: `${ONE}/questions/remove`,
    who,
    feature,
    summary: 'Deletes questions for ever, with everything that was measured of them, or all drafts that no person has said anything about.',
    params: BasePath,
    body: z.union([z.strictObject({ questions: z.array(z.uuid()).min(1).max(MOST_QUESTIONS) }), z.strictObject({ drafts: z.literal(true) })], { error: 'names no questions: {"questions": ["<id>"]}, or {"drafts": true}' }),
    answer: z.object({ removed: z.int() }),
    handle: async (ctx) => ({ removed: await asked(ctx.runtime.questionsOfBases.remove(...at(ctx), 'drafts' in ctx.body ? 'drafts' : ctx.body.questions)) }),
  }),
  route({
    id: 'knowledge_bases.bring_questions',
    method: 'POST',
    path: `${ONE}/questions/file`,
    who,
    feature,
    summary: 'Brings a table of questions: CSV as a spreadsheet saves it, with the columns "question", "document", "text" and "right or wrong", of which only the first one is needed. A question with several places has a row for each. All rows come but those with a mistake, and the answer names these.',
    params: BasePath,
    query: z.object({ /** `true`: the answer says what would come, and nothing is kept. */ try: z.enum(['true', 'false']).default('false').transform((text) => text === 'true') }),
    file: { type: CSV, max: LARGEST_TABLE },
    errors: ['conflict'],
    answer: z.object({
      /** Different questions that came, or would come. */
      questions: z.int(),
      rows: z.int(),
      problems: z.array(z.object({ /** Of the file, from 1. */ line: z.int(), /** `no_document`: no document of the version that answers is called so. `no_text`: this text is not in it, or the caller may not read it. */ why: z.enum(['broken', 'not_right_or_wrong', 'no_question', 'too_long', 'no_words', 'no_document', 'no_text', 'too_many']), document: z.string().nullable() })),
      isKept: z.boolean(),
    }),
    async handle(ctx) {
      const isTry = ctx.query.try
      const table = readQuestionTable(ctx.file)
      // who asks counts before what they bring
      const given = typeof table === 'string' ? [] : table.given
      const { added, problems } = await asked(ctx.runtime.questionsOfBases.addMany(...at(ctx), given, { isTry: isTry || typeof table === 'string' }))
      if (typeof table === 'string') throw new HttpError('bad_request', table, { reason: 'bad_table' })
      const all = [...table.problems, ...problems.map(({ at: row, why, document }) => ({ line: table.lines[row]!, why, document }))].toSorted((a, b) => a.line - b.line)
      return { questions: added, rows: given.length + table.problems.length, problems: all, isKept: !isTry && added > 0 }
    },
  }),
  route({
    id: 'knowledge_bases.questions_file',
    method: 'GET',
    path: `${ONE}/questions/file`,
    who,
    feature,
    summary: 'All known questions as a table that a spreadsheet opens, and that can be brought again. A text that the caller may not read is left out.',
    params: BasePath,
    query: z.object({ language, separator }),
    answer: { own: 'The table as CSV in UTF-8', type: 'application/octet-stream' },
    async handle(ctx) {
      const { questions } = await asked(ctx.runtime.questionsOfBases.list(...at(ctx), { state: 'known', limit: MOST_QUESTIONS }))
      return new Response(questionTable(questions, ctx.query.language, ctx.query.separator), { headers: savedAs(`${ctx.area}-${ctx.params.base}-questions.csv`) })
    },
  }),
  route({
    id: 'knowledge_bases.draft_questions',
    method: 'POST',
    path: `${ONE}/questions/drafting`,
    who,
    feature,
    summary: 'A model writes questions to the documents that everybody in the knowledge base may read, in the background. Each one is a draft until a person has said that it is good. What the area keeps from its models is not shown to it, and it costs what the drafts of a day may cost.',
    params: BasePath,
    body: z.strictObject({ count: z.int().min(1).max(MOST_DRAFTED).default(20) }),
    answer: Drafting,
    errors: ['conflict', 'too_many'],
    handle: async (ctx) => draftingOf(ctx, await asked(ctx.runtime.questionsOfBases.draft(...at(ctx), ctx.body.count))),
  }),
  route({
    id: 'knowledge_bases.stop_drafting',
    method: 'DELETE',
    path: `${ONE}/questions/drafting`,
    who,
    feature,
    summary: 'The model writes no more questions. The drafts that are there stay.',
    params: BasePath,
    answer: null,
    handle: async (ctx) => void (await asked(ctx.runtime.questionsOfBases.stopDrafting(...at(ctx)))),
  }),

  // ── How many of them find their answer ─────────────────────────────────────
  route({
    id: 'knowledge_bases.measured',
    method: 'GET',
    path: `${ONE}/measured`,
    who,
    feature,
    summary: 'How well a knowledge base finds what its known questions want: the newest measurement, which settings are compared, and whether the last change has made it worse. For the owner, the editors and an administrator.',
    params: BasePath,
    answer: Compared.extend({
      /** The version that answers. 0: there is none yet. */
      inUse: z.int(),
      /** It can be open, or not complete. Null: nothing was measured yet. */
      newest: Measurement.nullable(),
      /** The newest complete one, when that is another one. */
      complete: Measurement.nullable(),
      worse: z.object({ number: z.int(), version: z.int(), lost: z.int(), won: z.int(), /** The version is the same as before, and another model compares the meaning. */ isOfModel: z.boolean() }).nullable(),
      /** So many other settings can be compared at once. */
      most: z.int(),
    }),
    async handle(ctx) {
      const { newest, complete, compared, ...now } = await asked(ctx.runtime.measurements.now(...at(ctx)))
      return { ...now, ...comparedOf(compared), newest: newest && (await measurementOf(ctx, newest)), complete: complete && (await measurementOf(ctx, complete)), most: MOST_COMPARED }
    },
  }),
  route({
    id: 'knowledge_bases.compare_settings',
    method: 'PUT',
    path: `${ONE}/measured/compared`,
    who,
    feature,
    summary: 'From the next measurement on, these settings are measured beside those of the knowledge base, too. What is left out is as in the base. Nothing changes for an agent.',
    params: BasePath,
    body: OtherGiven,
    answer: Compared,
    handle: async (ctx) => comparedOf(await asked(ctx.runtime.measurements.compare(...at(ctx), named(ctx.body)))),
  }),
  route({
    id: 'knowledge_bases.compare_no_more',
    method: 'DELETE',
    path: `${ONE}/measured/compared/:key`,
    who,
    feature,
    summary: 'These settings are not measured any more. What was measured with them stays.',
    params: BasePath.extend({ key: z.string().regex(/^[0-9a-f]{12}$/, 'is not one that the list has given') }),
    answer: Compared,
    handle: async (ctx) => comparedOf(await asked(ctx.runtime.measurements.compareNoMore(...at(ctx), ctx.params.key))),
  }),
  route({
    id: 'knowledge_bases.measurements',
    method: 'GET',
    path: `${ONE}/measurements`,
    who,
    feature,
    summary: 'The last measurements, the newest first, each with the numbers of the settings of the knowledge base alone.',
    params: BasePath,
    query: z.object({ /** The number of the last one of the page before. */ after: VersionNumber.optional(), limit: limit(20, 100) }),
    answer: z.object({ measurements: z.array(Measurement) }),
    handle: async (ctx) => ({ measurements: await measurementsOf(ctx, await asked(ctx.runtime.measurements.list(...at(ctx), { before: ctx.query.after ?? null, limit: ctx.query.limit }))) }),
  }),
  route({
    id: 'knowledge_bases.measure',
    method: 'POST',
    path: `${ONE}/measurements`,
    who,
    feature,
    summary: 'Asks all known questions in the version that answers, in the background. While a measurement is open, the answer is that one. After a change it happens by itself.',
    params: BasePath,
    body: z.strictObject({ /** These settings are measured beside the others from now on, as with `knowledge_bases.compare_settings`. In one request, so that nobody has the one without the other when an answer gets lost. */ compare: OtherGiven.optional() }),
    answer: Measurement,
    status: 201,
    errors: ['conflict'],
    async handle(ctx) {
      const { measurements } = ctx.runtime
      if (ctx.body.compare) await asked(measurements.compare(...at(ctx), named(ctx.body.compare)))
      return measurementOf(ctx, await asked(measurements.start(...at(ctx))))
    },
  }),
  route({
    id: 'knowledge_bases.measurement',
    method: 'GET',
    path: `${ONE}/measurements/:number`,
    who,
    feature,
    summary: 'One measurement, and what each question found: the newest question first.',
    params: MeasurementPath,
    query: z.object({
      /** `missed`: with the settings of the base, no right part is among the first five. `lost`, `won`: what is different to the measurement before. `gone`: they do not count. `wrong`: a wrong part is among the first five. */
      only: z.enum(ONLY).default('all'),
      /** `next` of the page before. */
      after: z.uuid().optional(),
      limit: limit(50, 200),
    }),
    answer: z.object({ measurement: Measurement, questions: z.array(Measured), count: z.int(), next: z.string().nullable() }),
    async handle(ctx) {
      const { only, after, limit: most } = ctx.query
      const { measurement, questions: found, count } = await asked(ctx.runtime.measurements.questions(...at(ctx), ctx.params.number, { only, after: after ?? null, limit: most + 1 }))
      const { page: questions, last } = pageOf(found, most)
      return { measurement: await measurementOf(ctx, measurement), questions, count, next: last?.id ?? null }
    },
  }),
  route({
    id: 'knowledge_bases.stop_measuring',
    method: 'POST',
    path: `${ONE}/measurements/:number/stop`,
    who,
    feature,
    summary: 'Ends a measurement. What was measured by then stays, and says that it is not complete.',
    params: MeasurementPath,
    answer: Measurement,
    handle: async (ctx) => measurementOf(ctx, await asked(ctx.runtime.measurements.stop(...at(ctx), ctx.params.number))),
  }),
  route({
    id: 'knowledge_bases.measurement_file',
    method: 'GET',
    path: `${ONE}/measurements/:number/file`,
    who,
    feature,
    summary: `A measurement as a table that a spreadsheet opens: a row for each question in each of the settings, with the place of its right part, the time and the first ${AMONG} parts. Whoever counts the rows gets the numbers of the measurement.`,
    params: MeasurementPath,
    query: z.object({ language, separator }),
    answer: { own: 'The table as CSV in UTF-8', type: 'application/octet-stream' },
    async handle(ctx) {
      const { number, base } = ctx.params
      const { measurement, questions } = await asked(ctx.runtime.measurements.questions(...at(ctx), number, { limit: MOST_QUESTIONS }))
      return new Response(measuredTable(measurement, questions, ctx.query.language, ctx.query.separator), { headers: savedAs(`${ctx.area}-${base}-measurement-${number}.csv`) })
    },
  }),

  // ── For whom, and what a run has found ─────────────────────────────────────
  route({
    id: 'knowledge_bases.people',
    method: 'GET',
    path: `${ONE}/people`,
    who,
    feature,
    summary: 'The people of the area, for whoever wants to see what one of them finds in the knowledge base. For its owner and an administrator.',
    params: BasePath,
    query: z.object({ /** A part of the name or of the email address. */ search: Search.optional(), after: Id.optional(), limit: limit(20, 100) }),
    answer: z.object({ people: z.array(z.object({ id: z.string(), name: z.string(), /** Their roles let them search in this base. */ maySearch: z.boolean() })) }),
    async handle(ctx) {
      const { search, after, limit: most } = ctx.query
      return { people: await asked(ctx.runtime.searching.people(...at(ctx), { limit: most, ...(search !== undefined && { search }), ...(after !== undefined && { after }) })) }
    },
  }),
  route({
    id: 'knowledge_bases.search_of_run',
    method: 'GET',
    path: '/api/v1/areas/:area/runs/:run/searches/:receipt',
    who,
    feature,
    summary: 'What a run has asked a knowledge base, or several as one, so that somebody can ask the same once more: the question, the version of then, and for whom. For whoever may see what this search has answered.',
    params: RunPath.extend({ /** Of the read, as the record of the run names it. */ receipt: Id }),
    answer: z.object({
      /** Null: it was asked in several that are searched as one, the `group`. */
      base: z.string().nullable(),
      /** Null: nothing was in the base then, or it was searched in an index of the company. */
      version: z.int().nullable(),
      group: z.object({
        /** Null: the package names the bases one by one. */
        label: z.string().nullable(),
        /** Those of today that are for the caller. */
        bases: z.array(z.string()),
        /** Of those that gave an answer then, and are for the caller. */
        versions: z.record(z.string(), z.int()),
      }).nullable(),
      /** The documents stood in an index of the company, which has no versions. What stands there today may be something else. Of a group: one of its bases is searched there. */
      inIndex: z.boolean(),
      question: z.string(),
      /** What the read of the package says itself. Null: as the settings of the base say it. */
      by: Searching.shape.by.nullable(),
      limit: z.int().nullable(),
      age: AgeInWords.nullable(),
      where: Searching.shape.where,
      /** Conditions that hang on a field of the case, by the names of the fields of the documents. The record does not say which values they had. */
      whereOfCase: z.array(z.object({ field: z.string(), case: z.string() })),
      isForDecision: z.boolean(),
      /** For whom the run has asked. Null: for nobody, so it has found what everybody in the base may read. */
      person: z.object({ id: z.string(), name: z.string().nullable() }).nullable(),
      at: Time,
    }),
    errors: ['conflict'],
    async handle({ runtime, area, caller, params: { run, receipt } }) {
      const { age, ...found } = await searchOfRun(runtime, area, caller, run, receipt)
      return { ...found, age: age && inWords(age) }
    },
  }),
]

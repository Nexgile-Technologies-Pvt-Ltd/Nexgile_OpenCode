/**
 * ACR-3 (#2458): the company map for the agents of a workspace, beside the databases of data.ts and under the same rules (docs/cloud/questions-over-several-sources.md):
 *
 * POST /internal/v1/runner/data/map         runner.dataMap        what of the map this person may ask about: what fits some words, or a table by its name
 * POST /internal/v1/runner/data/ask-across  runner.dataAskAcross  one question with the names of the map, over as many sources as it needs
 * POST /internal/v1/runner/data/map-words   runner.dataMapWords   which words of a question mean several things in the map, and what this person means by one (#2465)
 *
 * The answer to a question comes as lines, as that of one database does: `wait` every few seconds while it takes, and one last line with the whole answer. A line that breaks before that gave
 * nothing, never a part, and the question is stopped then.
 *
 * What was sent to each source is not here: an agent never sees it. People open it beside the answer (schemas/data-across.ts).
 *
 * Answers accept extra fields, as every runner answer does. Browser-safe: zod only, no Node imports.
 */
import { z } from 'zod'
import { BIDI_CONTROLS_MESSAGE, noBidiControls } from '../schemas/common.ts'
import { DATA_ACROSS_LIMITS, DATA_PART_STATES } from '../schemas/data-across.ts'
import { AnswerFrom, AnswerMissing, AnswerNotCounted } from '../schemas/data-answer-rests.ts'
import { DATA_LIMITS, DATA_QUESTION_STATES } from '../schemas/data-connections.ts'
import { RUNNER_DATA_LIMITS, RunnerDataNote } from './data.ts'

/** The parts of the routes after `/internal/v1/runner/`. */
export const DATA_MAP_ROUTE = 'data/map'
export const DATA_ASK_ACROSS_ROUTE = 'data/ask-across'
export const DATA_MAP_WORDS_ROUTE = 'data/map-words'

export const RUNNER_MAP_LIMITS = {
  /** What the person asked, and words that an agent looks for. */
  wordsChars: 2_000,
  /** Tables that are read at once. */
  names: 10,
  nameChars: 300,
  /** Numbers that the words name, and things that one of them can mean. */
  meanings: 20,
  /** Words of one question that a person is asked about, and what one of them can mean. Beyond that an agent asks in its own words. */
  words: 3,
  wordMeans: 6,
  wordChars: 200,
  keyChars: 400,
  /** Of the texts of one answer. */
  textChars: 120_000,
} as const

const Text = (max: number) => z.string().trim().min(1).max(max)
const Count = z.number().min(0)

export const RunnerDataMapRequest = z.discriminatedUnion('what', [
  /** What fits these words in full, and the others by their names. */
  z.strictObject({ what: z.literal('search'), personId: z.uuid(), words: Text(RUNNER_MAP_LIMITS.wordsChars) }),
  /** These tables in full. */
  z.strictObject({ what: z.literal('read'), personId: z.uuid(), names: z.array(Text(RUNNER_MAP_LIMITS.nameChars)).min(1).max(RUNNER_MAP_LIMITS.names) }),
])
export type RunnerDataMapRequest = z.infer<typeof RunnerDataMapRequest>

export const RunnerDataMap = z.object({
  /** The tables of the map that this person may ask. 0: there is none for them, which is the same as no map. */
  tables: Count,
  /** How a question is written. Of the product, and the same for everybody. */
  rules: z.string().max(RUNNER_MAP_LIMITS.textChars),
  /** The tables, links, numbers and right examples. People of the organisation wrote these words. */
  text: z.string().max(RUNNER_MAP_LIMITS.textChars),
  /** Of the names that were asked for, those that are not there. */
  unknown: z.array(z.string().max(RUNNER_MAP_LIMITS.nameChars)).max(RUNNER_MAP_LIMITS.names),
  /** What the map says about words of the question, and about its tables. */
  notes: z.object({ items: z.array(RunnerDataNote).max(RUNNER_DATA_LIMITS.notes), isMore: z.boolean() }),
  /** Tables that stand in the map and cannot be asked from here, each group with the reason in a sentence. */
  away: z.array(z.object({ tables: z.array(z.string().max(RUNNER_MAP_LIMITS.nameChars)).max(200), why: z.string().max(1_000) })).max(50),
  /** The approved numbers that the words name (#2465). Not there from a platform of before. */
  numbers: z.array(z.object({ id: z.string().max(200), name: z.string().max(RUNNER_MAP_LIMITS.nameChars), title: z.string().max(300) })).max(RUNNER_MAP_LIMITS.meanings).optional(),
})
export type RunnerDataMap = z.infer<typeof RunnerDataMap>

export const RunnerDataMapWordsRequest = z.discriminatedUnion('what', [
  /** Which of these words nobody can tell without asking: not those that this person has settled before. */
  z.strictObject({ what: z.literal('look'), personId: z.uuid(), said: Text(RUNNER_MAP_LIMITS.wordsChars) }),
  /** What this person chose, as they were asked: the word and the `key` of one of its meanings. */
  z.strictObject({ what: z.literal('keep'), personId: z.uuid(), word: Text(RUNNER_MAP_LIMITS.wordChars), means: Text(RUNNER_MAP_LIMITS.keyChars) }),
])
export type RunnerDataMapWordsRequest = z.infer<typeof RunnerDataMapWordsRequest>

export const RunnerDataMapWords = z.object({
  several: z.array(z.object({
    word: z.string().max(RUNNER_MAP_LIMITS.wordChars),
    means: z.array(z.object({
      key: z.string().max(RUNNER_MAP_LIMITS.keyChars),
      /** Its name in a question, for the agent. */
      name: z.string().max(RUNNER_MAP_LIMITS.nameChars),
      /** For the person, in the words of the map. `about`: what sets it apart from the others. */
      title: z.string().max(300), about: z.string().max(300).nullable(),
      /** `number`, `thing`, `object` or `field`. A kind that this runner does not know is no reason not to ask. */
      kind: z.string().max(20),
    })).min(2).max(RUNNER_MAP_LIMITS.wordMeans),
  })).max(RUNNER_MAP_LIMITS.words),
  /** Of a choice: whether it was kept. False when the map has no such meaning for them any more. */
  kept: z.boolean(),
})
export type RunnerDataMapWords = z.infer<typeof RunnerDataMapWords>

export const RunnerDataAskAcross = z.strictObject({
  personId: z.uuid(),
  /** Made by the runner, so that a question that is sent twice is asked once. */
  id: z.uuid(),
  sessionId: Text(200),
  /** The chat for which this session works, when it is not the chat itself. */
  chatId: Text(200).optional(),
  /** Where the work comes from when that is outside of the app (`door:slack`), because its answer can go back there. */
  from: z.array(Text(60)).max(20).optional(),
  /** What it asks, in a few words. */
  title: Text(DATA_LIMITS.titleChars).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }).optional(),
  /** One SELECT over the names of the map. */
  question: z.string().min(1).max(DATA_ACROSS_LIMITS.questionChars),
})
export type RunnerDataAskAcross = z.infer<typeof RunnerDataAskAcross>

export const RunnerDataAcrossAnswer = z.object({
  id: z.string().max(64),
  state: z.enum(DATA_QUESTION_STATES),
  /** One of `DATA_ACROSS_REASONS`. A word that this runner does not know yet is no reason to lose the sentence. */
  reason: z.string().max(40).nullable(),
  message: z.string().max(2_000).nullable(),
  ms: Count.nullable(),
  at: z.string().max(40),
  /** In the order in which they were asked, without what was sent. */
  parts: z.array(z.object({ source: z.string().max(300).nullable(), about: z.string().max(1_000).nullable(), state: z.enum(DATA_PART_STATES), rows: Count.nullable(), bytes: Count.nullable(), usd: Count.nullable(), ms: Count.nullable() })).max(DATA_ACROSS_LIMITS.parts),
  /** The plan, one sentence for each step. */
  plan: z.array(z.string().max(2_000)).max(200),
  /** What of the map it rests on. */
  uses: z.array(z.object({
    kind: z.string().max(40), id: z.string().max(200), title: z.string().max(300),
    /** #2465: when these words were approved, in how many sources it lies, and that it is a table of a thing in this list. */
    approvedAt: z.string().max(40).optional(), sources: Count.optional(), isPart: z.literal(true).optional(),
  })).max(DATA_ACROSS_LIMITS.uses),
  /** When that version of the map was approved. */
  mapAt: z.string().max(40).nullable(),
  /** Null: there are none, because of `reason`, or they were given before. */
  rows: z
    .object({
      columns: z.array(z.object({ name: z.string().max(1_000), kind: z.string().max(40), unit: z.string().max(40).nullable(), /** The approved number that stands here as it is, by its id (#2465). */ number: z.string().max(200).nullable().optional() })).max(DATA_LIMITS.columns),
      rows: z.array(z.array(z.string().nullable())),
      isCut: z.boolean(),
      /** Sums, differences and the largest lines, which a program worked out. */
      facts: z.array(z.string().max(4_000)).max(50),
      notes: z.array(z.string().max(2_000)).max(100),
      /** ONE-5: where systems do not say the same about what stands in the rows. They are in `notes` too, for a runner that does not know this field. */
      differs: z.array(z.string().max(2_000)).max(20).optional(),
      /** ACR-6 (#2461): each source with its time and its rows, and which rows found no partner in another one. The second is in `notes` too, for a runner that does not know these fields. */
      from: z.array(AnswerFrom.strip()).max(20).optional(),
      missing: z.array(AnswerMissing.strip()).max(20).optional(),
      notCounted: z.array(AnswerNotCounted.strip()).max(20).optional(),
    })
    .nullable(),
})
export type RunnerDataAcrossAnswer = z.infer<typeof RunnerDataAcrossAnswer>

export const RunnerDataAcrossLine = z.discriminatedUnion('line', [
  z.object({ line: z.literal('wait') }),
  z.object({ line: z.literal('answer'), answer: RunnerDataAcrossAnswer }),
  /** They may not ask any database, or there is no map for them. */
  z.object({ line: z.literal('no'), why: z.enum(['no_right', 'off', 'failed']) }),
])
export type RunnerDataAcrossLine = z.infer<typeof RunnerDataAcrossLine>

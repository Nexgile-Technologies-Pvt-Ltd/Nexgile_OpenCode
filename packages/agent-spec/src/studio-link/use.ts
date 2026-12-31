/**
 * What a Runtime tells of the use of its agents, for the reports over all Runtimes of an organisation (SEE-4, docs/agents/all-runtimes.md). An area tells
 * it only when its administrators have said so (`tellsUse`), and names people only when they have said that too. A day comes as a whole and takes the place of
 * what Studio had of it. Ids, days, times and numbers: no text of a case has a place here.
 */
import { z } from 'zod'
import { ID_PATTERN } from '../schema/text.ts'
import { STUDIO_LINK_NUMBERS } from './numbers.ts'

export { TELLS_USE, type TellsUse } from './tells-use.ts'

/**
 * What the lines of a day are by. Each run and each dollar stands once in the lines of `all`, `workflow` and `release`. A run with two agents or two
 * models stands in the lines of both, so these are lines of their own, and nobody adds them up with the others.
 */
export const STUDIO_LINK_USE_OF = ['all', 'agent', 'workflow', 'release', 'model'] as const
export type StudioLinkUseOf = (typeof STUDIO_LINK_USE_OF)[number]

export const STUDIO_LINK_USE_LIMITS = {
  /** Days of one message. */
  days: 40,
  /** Lines of one day of an area. A Runtime that has more of them names no people on this day. */
  linesOfDay: 20_000,
  /** With so many lines a message goes out, and the other days come with the next one. */
  linesOfMessage: 5_000,
  /** Different times of one line. A Runtime makes them rough by up to a hundredth, so a line of any length has fewer. */
  steps: 2_000,
  bytes: 16 * 1024 * 1024,
} as const
const L = STUDIO_LINK_USE_LIMITS

const Count = z.int().min(0).max(1_000_000_000_000)
/** With all digits that the record has. */
const Sum = z.string().regex(/^\d{1,12}(?:\.\d{1,20})?$/)
const Label = z.string().max(300)

/** How long things took: the sum of all in milliseconds, and how often each time was there, from the shortest. So the times of many days and Runtimes make one middle. */
export const StudioLinkSteps = z.object({ sum: Count, steps: z.array(z.tuple([Count, z.int().min(1).max(1_000_000_000)])).max(L.steps) })
export type StudioLinkSteps = z.infer<typeof StudioLinkSteps>

/** For whom agents worked, as the reports of the Runtime say it. `people`: somebody, but the area names nobody. `nobody`: times, events and tests. */
export const StudioLinkPayer = z.object({ kind: z.enum(['person', 'key', 'gone', 'people', 'nobody']), id: Label, name: Label.nullish(), email: Label.nullish() })
export type StudioLinkPayer = z.infer<typeof StudioLinkPayer>

/** Null: the Runtime keeps it back (`studio.keepsBack`). */
export const StudioLinkUseLine = z.object({
  of: z.enum(STUDIO_LINK_USE_OF),
  /** The agent, the workflow, the version of the release, or the model without its connection. Empty: none, and always for `all`. */
  name: Label,
  package: z.string().max(100).regex(ID_PATTERN),
  /** Its id in the settings. Empty: none. */
  costCentre: Label,
  /** Left out: the area names no people here. */
  who: StudioLinkPayer.optional(),

  /** Runs that began on this day and asked a model, and all that began on it. */
  runs: Count.nullable(),
  allRuns: Count.nullable(),
  /** Conversations that began. */
  talks: Count.nullable(),
  failed: Count.nullable(),
  /** They waited for a person at least once. */
  waited: Count.nullable(),
  worked: StudioLinkSteps.nullable(),
  firstWord: StudioLinkSteps.nullable(),
  /** Null: also when the area has not said how much time these save. */
  savedMinutes: Sum.nullable(),

  /** What was used on this day. The tokens in have those of the cache in them, and the tokens out those for thinking. */
  costUsd: Sum.nullable(),
  calls: Count.nullable(),
  callsWithoutPrice: Count.nullable(),
  tokensIn: Count.nullable(),
  tokensCached: Count.nullable(),
  tokensOut: Count.nullable(),
  /** Null: also when no vendor has told any. */
  tokensThinking: Count.nullable(),

  judged: Count.nullable(),
  /** Of the scores from 1 to 5. */
  scoreSum: Sum.nullable(),
})
export type StudioLinkUseLine = z.infer<typeof StudioLinkUseLine>

export const StudioLinkUseDay = z.object({
  /** In the time zone of the area. */
  day: z.iso.date(),
  area: z.string().regex(/^[a-z][a-z0-9-]{0,62}$/),
  /** What the area lets Studio know now. */
  tells: z.enum(['numbers', 'people']),
  /** What the Runtime keeps back of this day. */
  keptBack: z.array(z.string().max(100)).max(100).transform((said) => STUDIO_LINK_NUMBERS.filter((one) => said.includes(one))),
  lines: z.array(StudioLinkUseLine).max(L.linesOfDay),
})
export type StudioLinkUseDay = z.infer<typeof StudioLinkUseDay>
export const StudioLinkUse = z.object({ days: z.array(StudioLinkUseDay).min(1).max(L.days) })
export type StudioLinkUse = z.infer<typeof StudioLinkUse>

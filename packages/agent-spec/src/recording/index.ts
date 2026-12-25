/**
 * A recording of runs (ADK-3): `nexgile-agents dev --record` writes it, and `--replay` plays it on another machine, without a key and
 * without the business systems. The Runtime and the command line both read it. docs/agents/dev.md is the page for people.
 *
 * It holds what came from outside while the runs worked: what they began with, the answers of the models and of the business systems, and what
 * people and events said. Everything else, the Runtime does again, so a package that was changed goes its new way as far as the answers fit.
 */
import { z } from 'zod'

export const RECORDING_FORMAT = 'nexgile.recording/v1'
/** So begins what a call gets for which the recording has no answer. */
export const MISFIT = 'The recording does not fit.'

/** What a run has for itself alone, by the name that stands in the recording in its place, without `${}`: a replay has others. */
export type OwnValues = Readonly<Record<string, string>>

/** `at`: when it began, `2027-01-31T09:30:00.123Z`. `inner`: runs that a step of it started, and that this work belongs to. */
export const ownValues = (run: { id: string; caseId: string; at: string }, inner: ReadonlyArray<{ workflow: string; id: string; at?: string }> = []): OwnValues => ({
  'run.id': run.id, 'run.caseId': run.caseId, 'run.startedAt': run.at,
  ...Object.fromEntries(inner.flatMap(({ workflow, id, at }) => [[`${workflow}.id`, id], ...(at === undefined ? [] : [[`${workflow}.startedAt`, at]])])),
})

/** The sign of a hidden value, `[card 1 kfzqt]`: the letters are drawn anew for each case (`content-checks/signs.ts` of the Runtime). */
const SIGN = /\[([a-z]{2,10} \d{1,9}) ([bcdfghjkmnpqrstvwxz]{5})\]/g
const LETTERS = '${letters}'

/** Puts the names in the place of the values. */
export function named<T>(value: T, own: OwnValues): T {
  let text = JSON.stringify(value)
  for (const [name, is] of Object.entries(own)) text = text.replaceAll(is, `\${${name}}`)
  return JSON.parse(text.replace(SIGN, `[$1 ${LETTERS}]`)) as T
}

/** The other way round, for the run that replays it. `letters`: those of its case, when they are known. */
export function filledIn<T>(value: T, own: OwnValues, letters: string | null = null): T {
  let text = JSON.stringify(value)
  for (const [name, is] of Object.entries(own)) text = text.replaceAll(`\${${name}}`, is)
  return JSON.parse(letters === null ? text : text.replaceAll(LETTERS, letters)) as T
}

/** The letters of the case in a text, or null when it has no sign. */
export const lettersIn = (text: string): string | null => new RegExp(SIGN.source).exec(text)?.[2] ?? null

const json = z.json()
const group = z.record(z.string(), json)

/** What the model was asked, as digests: a recording is no second copy of the package. */
const askedOfModel = z.strictObject({
  role: z.string(),
  instructions: z.string(),
  tools: z.string(),
  /** `by`: the name of the tool whose answer it is. */
  messages: z.array(z.strictObject({ role: z.enum(['user', 'assistant', 'tool']), by: z.string().optional(), digest: z.string() })),
})
const askedOfSystem = z.strictObject({ connection: z.string(), operation: group, input: group })

const call = z.discriminatedUnion('kind', [
  z.strictObject({ step: z.string(), kind: z.literal('model'), asked: askedOfModel, answer: group }),
  /** The most that the call could cost, which a limit of money is compared with. */
  z.strictObject({ step: z.string(), kind: z.literal('cost'), asked: askedOfModel, answer: group }),
  z.strictObject({ step: z.string(), kind: z.enum(['read', 'write', 'function']), asked: askedOfSystem, answer: group }),
])
/** One answer from outside. `step`: the step of the run, and before it the workflow when that is one that another workflow started. */
export type RecordedCall = z.infer<typeof call>
export type AskedOfModel = z.infer<typeof askedOfModel>
export type AskedOfSystem = z.infer<typeof askedOfSystem>

/** `by`: the address of a person. */
const said = z.discriminatedUnion('about', [
  /** Two people may have to say yes. */
  z.strictObject({ step: z.string(), about: z.literal('approval'), decisions: z.array(z.strictObject({ by: z.string(), answer: z.enum(['yes', 'no']), reason: z.string().nullable(), wanted: group.nullable() })) }),
  /** `by` and `answer` are null when nobody answered in time. */
  z.strictObject({ step: z.string(), about: z.literal('question'), by: z.string().nullable(), answer: group.nullable() }),
])
/** What people said when a step asked them. */
export type RecordedAnswer = z.infer<typeof said>

const run = z.strictObject({
  workflow: z.string(),
  /** When it began. Its replay takes this time: what `today()` is and what a rule says about it stays the same. */
  at: z.iso.datetime(),
  started_by: z.string().nullable(),
  input: group,
  calls: z.array(call),
  people: z.array(said),
  events: z.array(z.strictObject({ event: z.string(), key: z.string(), value: group })),
  /** What came of each step, in their order, to see where a replay goes another way. */
  steps: z.array(z.strictObject({ step: z.string(), result: z.string(), /** The code of what went wrong. */ problem: z.string().nullable(), output: json })),
  result: z.string(),
  output: json,
})
export type RecordedRun = z.infer<typeof run>
export type RecordedStep = RecordedRun['steps'][number]

export const RecordingSchema = z.strictObject({
  format: z.literal(RECORDING_FORMAT),
  package: z.strictObject({ name: z.string(), version: z.string() }),
  /** Those of the area that change what a run does. */
  settings: z.strictObject({ time_zone: z.string(), content: json.optional(), exchange_rates: json.optional() }),
  runs: z.array(run).min(1),
})
export type Recording = z.infer<typeof RecordingSchema>

/** A line of what the Runtime writes down while it works, for the command line that makes the recording. `run`: the one that nobody else started. */
export type TapeLine =
  | { kind: 'start'; run: string; case: string; workflow: string; input: RecordedRun['input']; at: string }
  | { kind: 'call'; run: string; call: RecordedCall }
  | { kind: 'event'; at: string; event: RecordedRun['events'][number] }

/** Reads the lines. A last one that is cut off, because the disk was full or the program was killed, is left out. */
export function tapeLines(text: string): TapeLine[] {
  return text.split('\n').flatMap((line) => {
    try {
      return line === '' ? [] : [JSON.parse(line) as TapeLine]
    } catch {
      return []
    }
  })
}

export const isSameInput = (one: Pick<RecordedRun, 'workflow' | 'input'>, other: Pick<RecordedRun, 'workflow' | 'input'>): boolean => one.workflow === other.workflow && ordered(one.input) === ordered(other.input)

/** One text for one value, whatever the order of its fields. */
export function ordered(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(ordered).join(',')}]`
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  return `{${Object.keys(value).sort().map((name) => `${JSON.stringify(name)}:${ordered((value as Record<string, unknown>)[name])}`).join(',')}}`
}

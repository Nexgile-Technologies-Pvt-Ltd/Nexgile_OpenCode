/**
 * A recording of runs (ADK-3): `nexgile-agents dev --record` writes it, and `--replay` plays it on another machine, without a key and
 * without the business systems. The Runtime and the command line both read it. docs/agents/dev.md is the page for people.
 *
 * It holds what came from outside while the runs worked: what they began with and what runs before had kept, the answers of the models and of
 * the business systems, and what people and events said. Everything else, the Runtime does again, so a package that was changed goes its new way as far as the answers fit.
 */
import { z } from 'zod'

export const RECORDING_FORMAT = 'nexgile.recording/v1'
/** So begins what a call gets for which the recording has no answer. */
export const MISFIT = 'The recording does not fit.'

/** What a run has for itself alone, by the name that stands in the recording in its place, without `${}`: a replay has others. */
export type OwnValues = Readonly<Record<string, string>>

/** A run that a step of another one started. */
export interface InnerRun {
  /** `one/3/look-again`: the step that started it, and its workflow. One inside another one has both ways: `one/3/look-again/more/tell`. */
  name: string
  id: string
  at?: string
}

/** `outer`: the name of the run whose step it is, and nothing for one that nobody else started. */
export const innerName = (outer: string, step: string, workflow: string): string => stepName(outer, `${step}/${workflow}`)
/** The step of a run in a recording, with the name of the run before it when a step of another one started that. */
export const stepName = (run: string, step: string): string => (run === '' ? step : `${run}/${step}`)

/** A file that somebody gave with an answer (#1691). `name`: `ask/letter`, the step that asked and the field. `id`: its number in this run.
 * One with which the run began has a name of `inputFileName` (FIL-1). */
export interface GivenFile {
  name: string
  id: string
}
/** What stands in a recording for the number of a file, without `${}`. */
export const nameOfFile = (name: string): string => `${name}.file`

const IN_INPUT = 'input/'
/** `input/papers/0@9f86d081884c7d65`: where it stands in the input, and how its digest begins. So the same input with another file is another input. No step has a name with `@`. */
export const inputFileName = (place: string, digest: string): string => `${IN_INPUT}${place}@${digest.slice(0, 16)}`
export const isOfInput = ({ name }: Pick<GivenFile, 'name'>): boolean => name.startsWith(IN_INPUT) && name.includes('@')

/** An input with the names of its files in the place of their numbers. `names`: by the number. */
export const withNamesOfFiles = <T>(input: T, names: ReadonlyMap<string, string>): T =>
  names.size === 0 ? input : (JSON.parse(JSON.stringify(input, (_, value: unknown) => (typeof value === 'string' && names.has(value) ? `\${${nameOfFile(names.get(value)!)}}` : value))) as T)

/** `at`: when it began, `2027-01-31T09:30:00.123Z`. `inner`: the runs that its steps started. `files`: what people gave in it. */
export const ownValues = (run: { id: string; caseId: string; at: string }, inner: readonly InnerRun[] = [], files: readonly GivenFile[] = []): OwnValues => ({
  'run.id': run.id, 'run.caseId': run.caseId, 'run.startedAt': run.at,
  ...Object.fromEntries(inner.flatMap(({ name, id, at }) => [[`${name}.id`, id], ...(at === undefined ? [] : [[`${name}.startedAt`, at]])])),
  ...Object.fromEntries(files.map(({ name, id }) => [nameOfFile(name), id])),
})

/** The sign of a hidden value, `[card 1 kfzqt]`: the letters are drawn anew for each case (`content-checks/signs.ts` of the Runtime). Behind those of a day stands what a model may read of it. */
const SIGN = /\[([a-z]{2,10} \d{1,9}(?:\.\d{1,3})?) ([bcdfghjkmnpqrstvwxz]{5})((?<=\[date [\d.]{1,13} [a-z]{5}) [^[\]\\\n"]{1,60})?\]/g
const LETTERS = '${letters}'

/** Puts the names in the place of the values. */
export const named = <T>(value: T, own: OwnValues): T => withNames(value, Object.entries(own))

/** A file that came with an answer has a number that is drawn from its run, and nobody gave it a name. */
const CAME = /\bfile-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/g
/** One word for every file that came with an answer: in a replay each of them has another number. */
export const withoutNumbers = <T>(value: T): T => JSON.parse(JSON.stringify(value).replaceAll(CAME, 'file-that-came')) as T
/** What a run asks, so that the replay asks the same: `named`, and one word for every file that came with an answer before. */
export const asAsked = <T>(value: T, own: OwnValues): T => withoutNumbers(named(value, own))

function withNames<T>(value: T, names: ReadonlyArray<readonly [name: string, is: string]>): T {
  let text = JSON.stringify(value)
  for (const [name, is] of names) text = text.replaceAll(is, `\${${name}}`)
  return JSON.parse(text.replace(SIGN, `[$1 ${LETTERS}$3]`)) as T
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
  /** `kept`: what runs before have left (docs/agents/kept-values.md). Its `connection` is the workflow. */
  z.strictObject({ step: z.string(), kind: z.enum(['read', 'write', 'function', 'kept']), asked: askedOfSystem, answer: group }),
])
/** One answer from outside. `step`: as `stepName` says it. */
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

/** `name`: as `GivenFile` says it. `file`: what the person called it. */
const recordedFile = z.strictObject({ name: z.string(), file: z.string(), type: z.string(), base64: z.base64() })
export type RecordedFile = z.infer<typeof recordedFile>

const run = z.strictObject({
  workflow: z.string(),
  /** When it began. Its replay takes this time: what `today()` is and what a rule says about it stays the same. */
  at: z.iso.datetime(),
  started_by: z.string().nullable(),
  input: group,
  calls: z.array(call),
  people: z.array(said),
  /** What they gave with their answers, and what the run began with, whole: in the answers and in the input stands the name of each. */
  files: z.array(recordedFile).optional(),
  events: z.array(z.strictObject({ event: z.string(), key: z.string(), value: group })),
  /** What came of each step, in their order, to see where a replay goes another way. */
  steps: z.array(z.strictObject({ step: z.string(), result: z.string(), /** The code of what went wrong. */ problem: z.string().nullable(), output: json })),
  result: z.string(),
  output: json,
})
export type RecordedRun = z.infer<typeof run>
export type RecordedStep = RecordedRun['steps'][number]
type Outcome = Pick<RecordedRun, 'steps' | 'result' | 'output'>

/**
 * What came of a run, as it is compared with another one. Runs that began beside each other may have begun in the same moment, and in the
 * replay not. So all of them have one name for it here.
 */
export const outcomeOf = ({ steps, result, output }: Outcome, run: Parameters<typeof ownValues>[0], inner: readonly InnerRun[], files: readonly GivenFile[] = []): Outcome =>
  withNames({ steps, result, output }, [...Object.entries(ownValues(run, inner.map(({ name, id }) => ({ name, id })), files)), ...inner.flatMap(({ at }) => (at === undefined ? [] : [['inner.startedAt', at] as const]))])

export const RecordingSchema = z.strictObject({
  format: z.literal(RECORDING_FORMAT),
  package: z.strictObject({ name: z.string(), version: z.string() }),
  /** Those of the area that change what a run does. */
  settings: z.strictObject({ time_zone: z.string(), content: json.optional(), exchange_rates: json.optional(), /** The parts of the Runtime that were on and that a run can use. */ features: z.array(z.string().max(100)).max(100).optional() }),
  runs: z.array(run).min(1),
})
export type Recording = z.infer<typeof RecordingSchema>

/** A line of what the Runtime writes down while it works, for the command line that makes the recording. `run`: the one that nobody else started. */
export type TapeLine =
  | { kind: 'start'; run: string; case: string; workflow: string; input: RecordedRun['input']; at: string }
  | { kind: 'call'; run: string; call: RecordedCall }
  /** Before a step starts another run. `id` and `name`: those of the new one. */
  | { kind: 'inner'; run: string; id: string; name: string }
  /** Before an answer with this file goes to its run, and before the line of the run that begins with it. The same field again: the one before was not taken. */
  | ({ kind: 'file'; run: string; id: string } & RecordedFile)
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

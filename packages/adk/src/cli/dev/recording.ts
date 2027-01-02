/**
 * `--record`: writes the runs of this `dev` into one file. The Runtime writes down what comes from outside, and the events of the runs say
 * what people answered and what came of each step.
 */
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { isOfInput, isSameInput, named, nameOfFile, outcomeOf, ownValues, RECORDING_FORMAT, RecordingSchema, type RecordedRun, type Recording } from '@nexgile/agent-spec/recording'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { Surroundings } from '../command.ts'
import { CommandError, fileError, wrongUse } from '../exit.ts'
import { shown } from '../folder.ts'
import { count } from '../text.ts'
import { writeWhole } from '../whole-file.ts'
import type { Place } from './place.ts'
import type { DevFile } from './settings.ts'
import { givenIn, TAPE, tapeOf, type Trace } from './traces.ts'
import { takeFile } from '../take-away.ts'

export function readRecording(given: string, { cwd }: Surroundings): Recording {
  const path = resolve(cwd, given)
  const name = shown(path, cwd)
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw wrongUse(`There is no file ${name}. "nexgile-agents dev --record ${name}" makes it.`)
    throw fileError(err, name, 'read')
  }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw wrongUse(`${name} is no recording: it is no JSON.`)
  }
  const { format } = (value ?? {}) as { format?: unknown }
  if (typeof format === 'string' && format !== RECORDING_FORMAT && format.startsWith('nexgile.recording/')) throw wrongUse(`${name} was written by a newer version of this command line (${format}). Bring yours up to date.`)
  const read = RecordingSchema.safeParse(value)
  if (read.success) return read.data
  const { path: at, message } = read.error.issues[0]!
  throw wrongUse(`${name} is no recording that this version can read${at.length === 0 ? '' : `, at ${at.join('.')}`}: ${message}`)
}

/** Where the recording goes, checked before anything starts. */
export function placeOfRecording(given: string, folder: string, { cwd }: Surroundings): { path: string; name: string; isThere: boolean } {
  const path = resolve(cwd, given)
  const name = shown(path, cwd)
  const around = dirname(path)
  if (!statSync(around, { throwIfNoEntry: false })?.isDirectory()) throw wrongUse(`There is no folder ${shown(around, cwd)} for the recording.`)
  const inside = relative(realpathSync(folder), join(realpathSync(around), path.slice(around.length)))
  if (!inside.startsWith('..') && !inside.split(/[\\/]/).some((part) => part.startsWith('.'))) throw wrongUse(`${name} would become a file of the package, and stand in each release. Write it beside the folder, such as --record ../${path.slice(around.length + 1)}.`)
  const isThere = existsSync(path)
  if (isThere) {
    try {
      readRecording(given, { cwd } as Surroundings)
    } catch {
      throw wrongUse(`${name} is there and is no recording. Take another name: nothing is written over it.`)
    }
  }
  return { path, name, isThere }
}

export const settingsToRecord = ({ value }: DevFile): Recording['settings'] => {
  const { exchangeRates } = (value.models ?? {}) as { exchangeRates?: unknown }
  const features = Array.isArray(value.features) ? PARTS_OF_RUNS.filter((name) => (value.features as unknown[]).includes(name)) : []
  return JSON.parse(JSON.stringify({ time_zone: value.timeZone ?? new Intl.DateTimeFormat().resolvedOptions().timeZone, content: value.content, exchange_rates: exchangeRates, features: features.length > 0 ? features : undefined })) as Recording['settings']
}
/** Without them the Runtime does not take a package that uses them. The others are for pages and for what comes from outside. */
const PARTS_OF_RUNS = ['a2a', 'answer_sources', 'connections', 'files', 'flows', 'knowledge', 'knowledge_facts', 'mcp', 'memory', 'models', 'organization_rules', 'questions', 'sealed_box', 'web']

export interface RecorderOptions {
  path: string
  /** As people see it. */
  name: string
  place: Place
  settings(): Recording['settings']
  /** The package of the last release. */
  package(): { pkg: AgentPackage; version: string }
  tell(line: string): void
}

export class Recorder {
  private runs: RecordedRun[] = []
  private work: Promise<void> = Promise.resolve()

  constructor(private readonly options: RecorderOptions) {
    // that of the last time
    takeFile(options.place.path(TAPE))
  }

  /** The newest run of a workflow with the same input takes the place of the one before. */
  ended(trace: Trace): void {
    const lines = tapeOf(this.options.place)
    const start = lines.find((line) => line.kind === 'start' && line.run === trace.id)
    const { tell, name } = this.options
    if (start?.kind !== 'start') return tell(`${trace.name} began before the recording, so it is not in ${name}.`)
    // a replay would wait for the person who ended it
    if (trace.result === 'canceled') return tell(`${trace.name} was ended by a person, so it is not in ${name}.`)
    const { workflow, input, at } = start
    const events = lines.flatMap((line) => (line.kind === 'event' && line.at >= at ? [line.event] : []))
    const own = { id: trace.id, caseId: start.case, at }
    const given = givenIn(lines, trace.id)
    const said = named({ people: trace.people, events }, ownValues(own, trace.inner, given))
    // an answer that was not taken may have had one more
    const inAnswers = JSON.stringify(said.people)
    const files = given.filter((one) => isOfInput(one) || inAnswers.includes(`\${${nameOfFile(one.name)}}`)).map(({ name, file, type, base64 }) => ({ name, file, type, base64 }))
    const run: RecordedRun = {
      workflow, at, started_by: trace.startedBy, input,
      calls: lines.flatMap((line) => (line.kind === 'call' && line.run === trace.id ? [line.call] : [])),
      ...said,
      ...(files.length > 0 && { files }),
      ...outcomeOf(trace, own, trace.inner, given),
    }
    this.runs = [...this.runs.filter((one) => !isSameInput(one, run)), run]
    this.work = this.work.then(() => this.write(trace))
  }

  /** Until the file is written. */
  idle(): Promise<void> {
    return this.work
  }

  private async write(trace: Trace): Promise<void> {
    const { path, name, settings, tell } = this.options
    const { pkg, version } = this.options.package()
    const recording: Recording = { format: RECORDING_FORMAT, package: { name: pkg.manifest.name, version }, settings: settings(), runs: this.runs }
    try {
      await writeWhole([{ path, bytes: new TextEncoder().encode(`${JSON.stringify(recording, null, 2)}\n`) }], 'replace', () => name)
      tell(`${trace.name} is in ${name} now, which has ${count(this.runs.length, 'run')}.`)
    } catch (err) {
      if (!(err instanceof CommandError)) throw err
      tell(err.message)
    }
  }
}

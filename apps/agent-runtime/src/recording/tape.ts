/**
 * What the Runtime writes down for a recording while runs work, and how it plays one (ADK-3). Only in development. It stands around the
 * calls to the outside, the models, the business systems and the functions, and knows from the engine which step of which run makes each.
 */
import { appendFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { asAsked, innerName, inputFileName, isSameInput, named, ordered, ownValues, RecordingSchema, stepName, tapeLines, withNamesOfFiles, type AskedOfModel, type GivenFile, type OwnValues, type RecordedCall, type RecordedRun, type Recording, type TapeLine } from '@nexgile/agent-spec/recording'
import { type TopicsByMeaning, withoutTimeTold } from '@nexgile/agent-runtime/agent-step'
import { AT_WORK, type CameAlong, type DurableEngine, type JsonObject, type ModelAnswer, type ModelClient, type ModelRequest, type ToolConnector, type ToolOutcome } from '@nexgile/agent-runtime/contracts'
import { stepAtWork } from '@nexgile/agent-runtime/engine'
import { type Files, filesStandingIn } from '@nexgile/agent-runtime/files'
import type { AroundCalls, PeopleAccess } from '@nexgile/agent-runtime/gateway'
import type { FunctionResult, Functions, InnerRuns } from '@nexgile/agent-runtime/interpreter'
import type { KeptRefusal, KeptValues } from '@nexgile/agent-runtime/kept-values'
import { type BaseDesk, baseSignal, type DoneInBase, type LookedUp, NotKept, type PlaceOfStep } from '@nexgile/agent-runtime/knowledge-bases'
import { inputDigest } from '@nexgile/agent-runtime/ledger'
import type { PostgresQuestions } from '@nexgile/agent-runtime/people'
import { innerRunId } from '@nexgile/agent-runtime/runs'
import { type FileRow, getFiles, getQuestion, getQuestionFile, getRun, loadFile, NO_WORKER, type Store } from '@nexgile/agent-runtime/store'
import { HELD_BACK } from '@nexgile/agent-runtime/workers'
import { errorWords, type Log } from '../log.ts'
import { SettingsError } from '../settings.ts'
import { misfit, Player } from './player.ts'

/** Where a call belongs. */
export interface CallPlace {
  /** The run that no other run started. */
  root: string
  step: string
  own: OwnValues
}

export interface TapeOptions {
  store: Store
  /** For those with which a run begins. */
  files: Pick<Files, 'whole' | 'whenLookedAt'>
  log: Log
  /** Where the lines go. */
  path: string
  /** What is played. Null: the calls go out, and their answers are written down. */
  play: Recording | null
}

const TAPE = 'tape.jsonl'
/** So long somebody may look into a file that a worker has just handed over. */
const LOOK_MS = 30_000
/** No answer of a system: nothing was sent, it is not done yet, or nobody waited for it, and whoever goes on with the run asks once more. */
const ASKED_AGAIN: ReadonlySet<string> = new Set(['canceled', NO_WORKER, HELD_BACK, AT_WORK])
export const tapeIn = (folder: string): string => join(folder, TAPE)

export function readRecording(path: string): Recording {
  try {
    return RecordingSchema.parse(JSON.parse(readFileSync(path, 'utf8')))
  } catch {
    throw new SettingsError([{ field: 'development.recording.play', message: 'is no file with a recording that this version can read' }])
  }
}

/**
 * `book/3/approval-1` and `book/3@end` belong to the step `book/3`, and `assess/attempt-2/clerk/1/model-1` to that call of the helper `clerk`: a
 * name with a number of its own behind it. `@kept` is no step: there the run finds what is kept. What else stands behind a step is a part of it, such as `tool-1/after-stop-2`.
 */
export const stepOf = (key: string): string => /^@?[^/@]+(?:\/\d+)*(?:\/back-\d+)?(?:(?:\/attempt-\d+)?\/[^/@]+\/\d+(?=[/@]|$))?/.exec(key)![0]

/** What the Runtime itself writes into a text for a model, and what is another one in each run: the border around data, which has a digest of it, and where a long answer is kept. */
const DRAWN = /<\/?data-[0-9a-f]{16}\b|\b(?:observation|receipt|attempt) [0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/g

/** How long the vendor took is of that moment. A replay asks no vendor, so nobody measures it there. */
function withoutTimes({ measured: _, left, ...answer }: ModelAnswer): ModelAnswer {
  if (!left) return answer
  const { measured: _ofLeft, ...rest } = left
  return { ...answer, left: rest }
}

const askedOf = ({ role, instructions, messages, tools }: ModelRequest, own: OwnValues): AskedOfModel => {
  const digest = (value: unknown): string => inputDigest(ordered(asAsked(value, own)).replaceAll(DRAWN, '')).slice(0, 16)
  return { role, instructions: digest(instructions), tools: digest(tools), messages: messages.map((message) => ({ role: message.role, ...(message.role === 'tool' ? { by: message.name } : {}), digest: digest(withoutPictures(timeless(message))) })) }
}
/** The day and the hour, which the Runtime tells an agent, are of that moment. */
const timeless = <Of extends ModelRequest['messages'][number]>(message: Of): Of => ('text' in message && typeof message.text === 'string' ? { ...message, text: withoutTimeTold(message.text) } : message)
/** The text of a page says what stands in its picture, and another setting of the area lets the picture go along or not. */
const withoutPictures = (message: ModelRequest['messages'][number]) => {
  if (message.role !== 'user') return message
  const { pictures: _, ...said } = message
  return said
}

/** `name`: as `GivenFile` has it. */
interface FileOfInput {
  name: string
  file: FileRow
}
const withNamed = (input: JsonObject, files: readonly FileOfInput[]): RecordedRun['input'] => withNamesOfFiles(input, new Map(files.map(({ name, file }) => [file.id, name])))

/** The files that came with an answer, as they stand in a line of the tape, and back. */
type Answer = Pick<ToolOutcome | FunctionResult, 'kind'> & { files?: CameAlong[] }
const eachFile = <T extends Answer>(answer: T, of: (file: CameAlong) => object): T => (answer.files ? { ...answer, files: answer.files.map(of) } : answer)
const withText = (answer: Answer): unknown => eachFile(answer, (file) => ('taken' in file ? file : { ...file, bytes: Buffer.from(file.bytes).toString('base64') }))
const withBytes = <T extends Answer>(answer: T): T => eachFile(answer, (file) => ('taken' in file ? file : { ...file, bytes: new Uint8Array(Buffer.from(String(file.bytes), 'base64')) }))

interface PlaceOfRun {
  root: string
  /** Nothing for a run that no other run started. */
  name: string
  ownOfRoot: Parameters<typeof ownValues>[0]
  /** When this run and those around it began. Others may have begun in the same moment. */
  began: ReadonlyMap<string, string>
}

export class Tape {
  private readonly player: Player | null
  private readonly places = new Map<string, Promise<PlaceOfRun>>()
  private readonly toldNames = new Set<string>()
  /** By their id: the runs that a step of another one started, with the run that nobody else started. */
  private readonly inner = new Map<string, { root: string; name: string }>()
  /** What people gave with their answers and what runs began with, by the run that nobody else started. */
  private readonly files = new Map<string, GivenFile[]>()

  constructor(private readonly options: TapeOptions) {
    this.player = options.play && new Player(options.play)
    // after a new start of the program, the runs of before go on
    for (const line of this.lines()) {
      if (line.kind === 'start') this.player?.begins(line)
      if (line.kind === 'inner') this.inner.set(line.id, { root: line.run, name: line.name })
      if (line.kind === 'file') this.gave(line.run, line)
    }
  }

  private lines(): TapeLine[] {
    try {
      return tapeLines(readFileSync(this.options.path, 'utf8'))
    } catch {
      return []
    }
  }

  private write(line: TapeLine): void {
    try {
      appendFileSync(this.options.path, `${JSON.stringify(line)}\n`)
    } catch (err) {
      // what was done is done: the run does not fail for its recording
      this.options.log.warn('recording_not_written', errorWords(err))
    }
  }

  /** Knows of each file of the input before the run begins, for the names in its first call. */
  async started({ areaId, runId, caseId, workflow, input, at }: { areaId: string; runId: string; caseId: string; workflow: string; input: JsonObject; at: Date }): Promise<void> {
    const files = await this.filesIn(areaId, input)
    for (const { name, file } of files) {
      // what a step has decrypted stays in the store, and its replay says that the file is not there
      if (file.opened) continue
      const bytes = await this.options.files.whole(areaId, file)
      // the run fails for it by itself, and so does its replay
      if (bytes) this.keepFile(runId, name, file, bytes)
    }
    const line = { kind: 'start' as const, run: runId, case: caseId, workflow, input: withNamed(input, files), at: at.toISOString() }
    this.write(line)
    this.player?.begins(line)
  }

  /** The files that an input names and that are here, with their names in a recording. In an area without them there are none. */
  private async filesIn(areaId: string, input: JsonObject): Promise<FileOfInput[]> {
    const places = filesStandingIn(input)
    if (places.size === 0) return []
    const found = await this.options.store.inArea(areaId, (tx) => getFiles(tx, [...places.keys()]), 'recording.files')
    return [...places].flatMap(([id, place]) => {
      const file = found.get(id)
      return file?.digest ? [{ name: inputFileName(place, file.digest), file }] : []
    })
  }

  private keepFile(root: string, name: string, { id, name: file, type }: Pick<FileRow, 'id' | 'name' | 'type'>, bytes: Uint8Array): void {
    this.write({ kind: 'file', run: root, id, name, file, type, base64: Buffer.from(bytes).toString('base64') })
    this.gave(root, { name, id })
  }

  /** `name`: of an event that somebody may send again, and which the runs hear once then. */
  told(event: RecordedRun['events'][number], at: Date, name?: string): void {
    if (name !== undefined && this.toldNames.has(name)) return
    if (name !== undefined) this.toldNames.add(name)
    this.write({ kind: 'event', at: at.toISOString(), event })
  }

  /** When the run of the recording with this input began. */
  async timeOf(areaId: string, { workflow, input }: { workflow: string; input: JsonObject }): Promise<Date | null> {
    const { play } = this.options
    if (!play) return null
    const run = { workflow, input: withNamed(input, await this.filesIn(areaId, input)) }
    const found = play.runs.find((one) => isSameInput(one, run))
    return found ? new Date(found.at) : null
  }

  /** Null: it is no work of a run, such as a look of the Runtime at something by itself. */
  private async place(areaId: string): Promise<CallPlace | null> {
    const at = stepAtWork()
    if (!at) return null
    let known = this.places.get(at.runId)
    if (!known) {
      this.places.set(at.runId, (known = this.placeOf(areaId, at.runId)))
      known.catch(() => this.places.delete(at.runId))
    }
    const { root, name, ownOfRoot, began } = await known
    const inner = [...this.inner].flatMap(([id, one]) => (one.root === root ? [{ id, name: one.name, at: began.get(id) }] : []))
    return { root, step: stepName(name, stepOf(at.key)), own: ownValues(ownOfRoot, inner, this.files.get(root)) }
  }

  private async placeOf(areaId: string, runId: string): Promise<PlaceOfRun> {
    const began = new Map<string, string>()
    for (let id = runId; ; ) {
      const { caseId, parentRunId, createdAt } = (await this.options.store.inArea(areaId, (tx) => getRun(tx, id), 'recording.run'))!
      const at = createdAt.toISOString()
      if (parentRunId === null) return { root: id, name: this.inner.get(runId)?.name ?? '', ownOfRoot: { id, caseId, at }, began }
      began.set(id, at)
      id = parentRunId
    }
  }

  private keep({ root, step, own }: CallPlace, call: Pick<RecordedCall, 'kind' | 'asked'> & { answer: unknown }): void {
    const { kind, asked, answer } = call
    this.write({ kind: 'call', run: root, call: { step, kind, asked, answer: named(answer, own) } as RecordedCall })
  }

  models(client: ModelClient): ModelClient {
    const { player } = this
    return {
      ...(client.takesPictures && { takesPictures: (request) => client.takesPictures!(request) }),
      ...(client.hasModel && {
        hasModel: async ({ role, ...of }) => {
          const { has } = await this.through(of.areaId, role, { does: 'has_model' }, {}, async () => ({ has: await client.hasModel!({ role, ...of }) }), () => ({ has: true }))
          return has
        },
      }),
      ...(client.levelsFor && { levelsFor: (request) => client.levelsFor!(request) }),
      // a recording answers at once
      ...(client.comesBackIn && !player && { comesBackIn: (request) => client.comesBackIn!(request) }),
      highestCost: async (request) => {
        const place = await this.place(request.areaId)
        if (!place) return client.highestCost(request)
        const asked = askedOf(request, place.own)
        if (player) return player.costOf(place, asked)
        const answer = await client.highestCost(request)
        this.keep(place, { kind: 'cost', asked, answer })
        return answer
      },
      call: async (request, signal, watch, inLine) => {
        const place = await this.place(request.areaId)
        if (!place) return client.call(request, signal, watch, inLine)
        const asked = askedOf(request, place.own)
        if (player) return player.askModel(place, asked, JSON.stringify([request.instructions, request.messages]))
        const answer = await client.call(request, signal, watch, inLine)
        // a replay is not broken off at the same moment, and nobody stands before it at the vendor
        if (answer.kind === 'failed' && (answer.code === 'canceled' || answer.inLine)) return answer
        this.keep(place, { kind: 'model', asked, answer: withoutTimes(answer) })
        return answer
      },
    }
  }

  /** What a worker handed over lies here as a file already, and the replay has another store: its bytes go into the recording. */
  private async withWhole<T extends Answer>(areaId: string, answer: T): Promise<T> {
    const taken = (answer.files ?? []).flatMap((file) => ('taken' in file ? [file.taken] : []))
    if (taken.length === 0) return answer
    const { store, files } = this.options
    const rows = await store.inArea(areaId, (tx) => getFiles(tx, taken), 'recording.files')
    const whole = new Map<string, CameAlong>()
    for (const [id, row] of rows) {
      const looked = await files.whenLookedAt(areaId, row, LOOK_MS)
      // one that was refused is refused in the replay too, because it is not there
      const bytes = looked.state === 'ready' ? await files.whole(areaId, looked) : null
      if (bytes) whole.set(id, { name: looked.name, mediaType: looked.type, bytes })
    }
    return eachFile(answer, (file) => ('taken' in file ? (whole.get(file.taken) ?? file) : file))
  }

  readonly aroundCalls: AroundCalls = async (kind, { areaId, connection, operation, input }, send) => {
    const { player } = this
    const place = await this.place(areaId)
    if (!place) return player ? { kind: 'not_sent', code: 'no_replay', message: misfit('This is no call of a run.') } : send()
    const asked = asAsked({ connection, operation, input }, place.own)
    if (player) return withBytes(player.askSystem(place, kind, asked, JSON.stringify(input)))
    const answer = await this.withWhole(areaId, await send())
    if (answer.kind === 'done' || !ASKED_AGAIN.has(answer.code)) this.keep(place, { kind, asked, answer: withText(answer) })
    return answer
  }

  functions(functions: Functions): Functions {
    const { player } = this
    return {
      call: async (call, signal) => {
        const place = await this.place(call.scope.areaId)
        if (!place) return functions.call(call, signal)
        const asked = asAsked({ connection: call.connection, operation: { function: call.function, version: call.version }, input: call.input }, place.own)
        if (player) return withBytes(player.askFunction(place, asked, JSON.stringify(call.input)))
        const answer = await this.withWhole(call.scope.areaId, await functions.call(call, signal))
        // the run waits, and asks once more
        if (answer.kind === 'done' || answer.kind === 'failed') this.keep(place, { kind: 'function', asked, answer: withText(answer) })
        return answer
      },
    }
  }

  /** The settings of an area and its search are others in a replay. `without`: what holds when nobody asked then, and the next call says that it is another one. */
  private async through<T extends object>(areaId: string, connection: string, operation: JsonObject, input: JsonObject, ask: () => Promise<T>, without: () => T): Promise<T> {
    const place = await this.place(areaId)
    if (!place) return ask()
    const asked = asAsked({ connection, operation, input }, place.own)
    if (this.player) {
      const said = this.player.askKept<T>(place, asked, JSON.stringify(input))
      return 'refused' in said ? without() : said
    }
    const answer = await ask()
    this.keep(place, { kind: 'kept', asked, answer })
    return answer
  }

  /** Who says without a model to which topics a text belongs (GRD-5). */
  topics(topics: TopicsByMeaning): TopicsByMeaning {
    return {
      has: async (areaId) => (await this.through(areaId, 'topics', { does: 'has' }, {}, async () => ({ has: await topics.has(areaId) }), () => ({ has: false }))).has,
      judge: (of, list, before, text, signal) => this.through(of.areaId, 'topics', { does: 'judge' }, { text: inputDigest(JSON.stringify([list, before, text])) }, () => topics.judge(of, list, before, text, signal), () => ({ problem: 'no_vector' as const })),
    }
  }

  /** What earlier runs have kept is from outside of this one, and what other runs change at the same time too. */
  kept(kept: KeptValues): KeptValues {
    const { player } = this
    const through = async <T extends object>(areaId: string, connection: string, operation: JsonObject, input: JsonObject, ask: () => Promise<T | KeptRefusal>): Promise<T | KeptRefusal> => {
      const place = await this.place(areaId)
      if (!place) return ask()
      const asked = asAsked({ connection, operation, input }, place.own)
      if (player) return player.askKept<T>(place, asked, JSON.stringify(input))
      const answer = await ask()
      this.keep(place, { kind: 'kept', asked, answer })
      return answer
    }
    return {
      find: (place, values) => through(place.scope.areaId, place.workflow, { does: 'find' }, Object.fromEntries(values.map(({ name, key }) => [name, key])), () => kept.find(place, values)),
      change: (place, one, deed) =>
        through(place.scope.areaId, place.workflow, { does: deed.way, name: one.name }, { key: one.key, value: deed.value, ...(deed.onlyIf !== undefined && { only_if: deed.onlyIf }) }, () => kept.change(place, one, deed)),
    }
  }

  /**
   * What steps do with knowledge bases (KNW-10): the bases of the replay are empty, and nobody reads or approves anything in them. So a run hears
   * what it heard then, also that its documents answer now.
   */
  bases(bases: BaseDesk, engine: Pick<DurableEngine, 'signal'>): BaseDesk {
    const { player } = this
    const through = async <T extends object>({ scope: { areaId } }: PlaceOfStep, base: string, does: string, input: JsonObject, ask: () => Promise<T>, isWhole: (answer: T) => boolean = () => true): Promise<T> => {
      const place = await this.place(areaId)
      if (!place) return ask()
      const asked = asAsked({ connection: base, operation: { does }, input }, place.own)
      if (player) {
        const said = player.askKept<T>(place, asked, JSON.stringify(input))
        if ('refused' in said) throw new NotKept(said.refused, said.says)
        return said
      }
      try {
        const answer = await ask()
        if (isWhole(answer)) this.keep(place, { kind: 'kept', asked, answer })
        return answer
      } catch (error) {
        // what goes better a little later is asked once more
        if (error instanceof NotKept && !error.again) this.keep(place, { kind: 'kept', asked, answer: { refused: error.code, says: error.message } })
        throw error
      }
    }
    return {
      isForTests: (areaId, base) => bases.isForTests(areaId, base),
      addressOf: (place) => bases.addressOf(place),
      look: async (place, base, keys) => (await through<{ found: LookedUp[] }>(place, base.base, 'look', { step: place.step, keys: [...keys] }, async () => ({ found: await bases.look(place, base, keys) }))).found,
      change: async (place, base, deed) => {
        const put = deed.put.map(({ key, title, fields, readers, content }) => ({ key, title, fields, readers, content: inputDigest('text' in content ? content.text : content.digest) }))
        const done = await through<DoneInBase>(place, base.base, 'change', JSON.parse(JSON.stringify({ step: place.step, put, remove: deed.remove, waits: deed.waits })) as JsonObject, () => bases.change(place, base, deed))
        if (player && deed.waits && done.result === null) await engine.signal({ runId: place.scope.runId, name: baseSignal(place.step), signalId: `${baseSignal(place.step)}:replay`, value: null })
        return done
      },
      whatBecame: async (place) => (await through<{ became: DoneInBase | null }>(place, place.id, 'what_became', { step: place.step }, async () => ({ became: await bases.whatBecame(place) }), ({ became }) => became !== null && became.result !== null)).became,
      forget: async (place) => (player ? undefined : bases.forget(place)),
    }
  }

  /** Knows of each run before it begins, and of the step that starts it. */
  runs(runs: InnerRuns): InnerRuns {
    return {
      start: (given) => {
        const { parent: { scope: { runId } }, key, workflow } = given
        const [id, outer] = [innerRunId(runId, key), this.inner.get(runId)]
        // the same step starts it once more when nobody knows whether it did
        if (!this.inner.has(id)) {
          const one = { root: outer?.root ?? runId, name: innerName(outer?.name ?? '', key, workflow) }
          this.inner.set(id, one)
          this.write({ kind: 'inner', run: one.root, id, name: one.name })
        }
        return runs.start(given)
      },
      resultOf: (areaId, runId) => runs.resultOf(areaId, runId),
      cancelAll: (areaId, parentRunId, reason) => runs.cancelAll(areaId, parentRunId, reason),
    }
  }

  private gave(root: string, { name, id }: GivenFile): void {
    this.files.set(root, [...(this.files.get(root) ?? []).filter((one) => one.name !== name), { name, id }])
  }

  /** Knows of each file before its answer goes to the run. The bytes stand in the recording, because a replay has another store. */
  questions(questions: PostgresQuestions): PostgresQuestions {
    const answer: PostgresQuestions['answer'] = async (input) => {
      await this.keepFiles(input)
      return questions.answer(input)
    }
    return Object.create(questions, { answer: { value: answer } }) as PostgresQuestions
  }

  private async keepFiles({ areaId, questionId, answer }: Parameters<PostgresQuestions['answer']>[0]): Promise<void> {
    const { store } = this.options
    for (const value of Object.values(answer ?? {})) {
      const file = typeof value === 'string' ? await store.inArea(areaId, (tx) => getQuestionFile(tx, value), 'recording.file') : null
      const bytes = file?.questionId === questionId ? await loadFile(store.objects, areaId, file) : null
      if (!file || !bytes) continue
      const { requestKey } = (await store.inArea(areaId, (tx) => getQuestion(tx, { id: questionId }), 'recording.question'))!
      const { root, name } = await this.placeOf(areaId, file.runId)
      this.keepFile(root, `${stepName(name, stepOf(requestKey))}/${file.field}`, file, bytes)
    }
  }

  /** In a replay, nobody has to connect an account of their own. */
  people(access: PeopleAccess): PeopleAccess {
    return this.player ? { look: () => Promise.resolve('ready'), ask: () => Promise.resolve({ kind: 'ready' }) } : access
  }

  /** In a replay, no run waits for an action worker: the recording has its answers. */
  worker(connector: ToolConnector): ToolConnector {
    return this.player ? (Object.create(connector, { workerFor: { value: undefined } }) as ToolConnector) : connector
  }
}

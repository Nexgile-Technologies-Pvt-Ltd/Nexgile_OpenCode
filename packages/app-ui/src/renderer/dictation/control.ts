/**
 * What stands between a microphone button and a dictation (EVR-3): who turns speech into text here, the model on this computer with its size before
 * anything is fetched, and the dictation itself (`./session`). It knows no page, so every way through it can be tried in a test.
 */
import {
  dictationDevice, DICTATION_MODELS, dictationModelBytes, dictationNames, hintNames, proposedDictationModel,
  type DictationLanguage, type DictationLanguageChoice, type DictationModelId, type DictationNames,
} from '@nexgile/shared/dictation'
import type { BrowserSpeech, ModelChoice } from './browser-speech'
import type { Capture, CaptureEvents } from './microphone'
import { DictationSession, type DictationProblem, type DictationState, type SpeechEngine, type Words } from './session'
import type { DictationSettings } from './settings'
import type { DictationConnectionWay, DictationSource, DictationWays } from './source'

export type Way = { kind: 'connection'; slug: string; name: string } | { kind: 'browser'; model: DictationModelId }

export interface ControlState {
  /** `model`: a model has to be fetched first, and the person chooses which (`models`). `on`: it listens, or writes its last words. */
  phase: 'off' | 'starting' | 'model' | 'on'
  session: DictationState | null
  ways: DictationWays | null
  way: Way | null
  /** What can run on this computer, with what is fetched for it. */
  models: ReadonlyArray<{ id: DictationModelId; bytes: number; isHere: boolean; isProposed: boolean }>
  fetching: { model: DictationModelId; loaded: number; total: number } | null
  /** The model could not be fetched. */
  modelProblem: string | null
  /** Why the last dictation ended, or did not begin. Gone with the next one. */
  problem: DictationProblem | null
}

export interface ControlDeps {
  host: { source: DictationSource; speech: BrowserSpeech }
  settings: () => DictationSettings
  change: (change: Partial<DictationSettings>) => void
  capture: (deviceId: string, events: CaptureEvents, signal: AbortSignal) => Promise<Capture>
  hasGpu: () => Promise<boolean>
  isModelHere: (choice: ModelChoice) => Promise<boolean>
  /** The languages of the person, as the browser knows them. */
  languages: () => readonly DictationLanguage[]
  onWords: (words: Words) => void
}

const OFF: ControlState = { phase: 'off', session: null, ways: null, way: null, models: [], fetching: null, modelProblem: null, problem: null }

const SILENT: readonly number[] = []

export class DictationControl {
  private state: ControlState = OFF
  private readonly listeners = new Set<() => void>()
  private readonly loudnessListeners = new Set<() => void>()
  private session: DictationSession | null = null
  private turn = 0
  private hasGpu = false
  private names: DictationNames | null = null
  private hints: readonly string[] = []

  constructor(private readonly deps: ControlDeps) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  readonly snapshot = (): ControlState => this.state

  readonly onLoudness = (listener: () => void): (() => void) => {
    this.loudnessListeners.add(listener)
    return () => this.loudnessListeners.delete(listener)
  }
  readonly loudness = (): readonly number[] => this.session?.loudness() ?? SILENT

  /** Opens the microphone, or asks which model is to be fetched where no connection listens. */
  async start(): Promise<void> {
    if (this.state.phase !== 'off') return
    const turn = ++this.turn
    this.set({ ...OFF, phase: 'starting' })
    const { host, settings } = this.deps
    void this.readNames()
    const [ways, hasGpu] = await Promise.all([
      host.source.ways().catch((): DictationWays => ({ connections: [], without: 'none' })),
      this.deps.hasGpu(),
    ])
    if (turn !== this.turn) return
    this.hasGpu = hasGpu
    const models = await this.readModels()
    if (turn !== this.turn) return
    this.set({ ways, models })
    const { way: wanted, model } = settings()
    const free = ways.connections.filter(({ end }) => !end)
    const connection = wanted?.kind === 'browser' ? undefined : free.find(({ slug }) => slug === (wanted?.kind === 'connection' ? wanted.slug : null)) ?? free[0]
    if (connection) return this.listen(turn, { kind: 'connection', slug: connection.slug, name: connection.name })
    const here = models.find(({ id, isHere }) => id === model && isHere) ?? models.find(({ isHere }) => isHere)
    if (here) return this.listen(turn, { kind: 'browser', model: here.id })
    this.set({ phase: 'model', way: { kind: 'browser', model: (models.find(({ isProposed }) => isProposed) ?? models[0])?.id ?? 'small' } })
  }

  /** The microphone off and the last words written. True when all that was said is written. */
  async stop(): Promise<boolean> {
    if (this.state.phase === 'on' && this.session) return this.session.stop()
    this.cancel()
    return false
  }

  /** Ends at once. What is written stays. */
  cancel(): void {
    this.turn += 1
    this.session?.cancel()
    this.session = null
    if (this.state.phase !== 'off') this.set(OFF)
  }

  /** Where names of the project stand in a text. */
  marks(text: string): { at: number; end: number }[] {
    return this.names?.marks(text) ?? []
  }

  clearProblem(): void {
    if (this.state.phase === 'off' && this.state.problem) this.set({ problem: null })
  }

  tryAgain(): void {
    this.session?.tryAgain()
  }

  setLanguage(language: DictationLanguageChoice): void {
    this.deps.change({ language })
    this.session?.setLanguage(language)
    void this.readModels().then((models) => { if (this.state.phase !== 'off') this.set({ models }) })
  }

  /** Speech goes to this connection from now on, also what waits. */
  useConnection({ slug, name }: DictationConnectionWay): void {
    this.deps.change({ way: { kind: 'connection', slug } })
    const way: Way = { kind: 'connection', slug, name }
    this.set({ way, modelProblem: null })
    this.session?.use(this.engineOf(way))
    if (this.state.phase === 'model') void this.listen(this.turn, way)
  }

  /** Speech is turned into text on this computer from now on; the model is fetched if it is not here. */
  async useModel(model: DictationModelId): Promise<void> {
    if (this.state.fetching) return
    const turn = this.turn
    const choice = this.choiceOf(model)
    if (!choice) return
    this.set({ modelProblem: null })
    if (!(await this.deps.isModelHere(choice))) {
      if (turn !== this.turn) return
      this.set({ fetching: { model, loaded: 0, total: dictationModelBytes(model, choice.device) } })
      try {
        await this.deps.host.speech.load(choice, (loaded, total) => { if (turn === this.turn) this.set({ fetching: { model, loaded, total } }) })
      } catch (error) {
        if (turn === this.turn) this.set({ fetching: null, modelProblem: error instanceof Error ? error.message : String(error) })
        return
      }
    }
    // Whoever closed it meanwhile has the model all the same
    this.deps.change({ way: { kind: 'browser' }, model })
    if (turn !== this.turn) return
    const way: Way = { kind: 'browser', model }
    this.set({ fetching: null, way, models: await this.readModels() })
    if (turn !== this.turn) return
    if (this.session) this.session.use(this.engineOf(way))
    else await this.listen(turn, way)
  }

  private async listen(turn: number, way: Way): Promise<void> {
    const { settings, capture, onWords } = this.deps
    const { deviceId, language } = settings()
    const session = new DictationSession({
      capture: (events, signal) => capture(deviceId, events, signal),
      engine: this.engineOf(way),
      language,
      repair: (text, spoken) => this.names?.write(text, spoken ?? 'en') ?? text,
      onWords,
      onLoudness: () => { for (const listener of this.loudnessListeners) listener() },
    })
    this.session = session
    this.set({ phase: 'on', way, session: session.snapshot(), problem: null, modelProblem: null })
    session.subscribe(() => {
      if (this.session !== session) return
      const now = session.snapshot()
      if (now.phase !== 'stopped') return this.set({ session: now })
      this.session = null
      this.turn += 1
      this.set({ ...OFF, problem: now.problem })
    })
    if (turn === this.turn) await session.start()
  }

  private engineOf(way: Way): SpeechEngine {
    const { host, languages, settings } = this.deps
    if (way.kind === 'connection') return { isMetered: true, atOnce: 2, hear: (request) => host.source.hear(way.slug, { ...request, names: this.hints }) }
    const likely = () => {
      const { language } = settings()
      return [...new Set([...(language === 'auto' ? [] : [language]), ...languages()])]
    }
    return host.speech.engine(this.choiceOf(way.model)!, { names: () => this.hints, likely })
  }

  private choiceOf(model: DictationModelId): ModelChoice | null {
    const device = dictationDevice(model, this.hasGpu)
    return device && { model, device }
  }

  private async readModels(): Promise<ControlState['models']> {
    const proposed = proposedDictationModel(this.deps.settings().language, this.hasGpu)
    return Promise.all(DICTATION_MODELS.flatMap((model) => this.choiceOf(model) ?? []).map(async (choice) => ({
      id: choice.model,
      bytes: dictationModelBytes(choice.model, choice.device),
      isHere: await this.deps.isModelHere(choice).catch(() => false),
      isProposed: choice.model === proposed,
    })))
  }

  /** The names are there when the first words are; without them the words are written as they were heard. */
  private async readNames(): Promise<void> {
    const names = await this.deps.host.source.names().catch(() => [])
    this.hints = hintNames(names)
    this.names = names.length > 0 ? dictationNames(names) : null
  }

  private set(change: Partial<ControlState>): void {
    this.state = { ...this.state, ...change }
    for (const listener of this.listeners) listener()
  }
}

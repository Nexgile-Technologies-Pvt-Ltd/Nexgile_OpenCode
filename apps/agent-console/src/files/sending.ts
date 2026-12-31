/**
 * Files on their way to the Runtime, before a run begins with them (docs/agents/files.md). A file goes in small pieces, so that the page can say how far it is, and so that
 * a line that breaks costs one piece: the Runtime says how much is there, and the file goes on behind it by itself. What a field does not take is not sent at all.
 */
import { takesType } from '@nexgile/agent-spec/file-kinds'
import { ApiError, type Answer, type CallOptions, type Client, DISK_FULL } from '../api/client.ts'
import type { NamedClass } from '../classes/words.ts'
import type { Connection } from '../state/connection.ts'
import type { Begun } from './begun.ts'

/** What a field takes. */
export interface FileLimits {
  types: readonly string[] | null
  /** In bytes. */
  most: number
  /** `most` is what the area takes, and no field asks for less. */
  isOfArea?: boolean
  /** So many bytes all files of the page may have, as they come to one start. Null: nobody counts them. */
  together?: number | null
  /** In bytes, of one that stays in the system in which it lies. Absent: the area knows no place for links. */
  mostOfLink?: number
}

/** Why a file cannot be used. The first group is what the page itself finds, and the second what the Runtime says. */
export type FileProblem =
  | 'empty' | 'too_large' | 'together' | 'kind' | 'two_kinds' | 'unreadable' | 'name'
  | 'virus' | 'changed' | 'not_looked_at' | 'not_taken' | 'lost' | 'only_whole' | 'not_given' | 'used' | 'gone' | 'too_many' | 'full' | 'runtime_full' | 'may_not' | 'way' | 'other'

export interface SentFile {
  /** Its name in this page. The number that the Runtime gives it comes later. */
  key: string
  name: string
  size: number
  /** When somebody changed it last, as the browser says. */
  changedAt: number
  /**
   * `waits`: others go first. `sends`: it is on its way. `broken`: the line or the session is gone, or the disk is full (`isNoRoom`), and it goes on by itself. `looks`: all of it is there, and the
   * Runtime looks into it. `ready`: a run can begin with it. `refused`: it cannot, and `problem` says why.
   */
  state: 'waits' | 'sends' | 'broken' | 'looks' | 'ready' | 'refused'
  /** `broken` because the disk of the Runtime is full. */
  isNoRoom: boolean
  /** So many bytes are there. */
  sent: number
  /** For so many seconds it is still on its way, by how quick its last pieces were. Null: nobody can say it yet. */
  secondsLeft: number | null
  /** The line, the session or the page was gone, and the file has gone on behind so many bytes. */
  wentOnAt: number | null
  /** A part of it was here before this page was. */
  isFromBefore: boolean
  /** The number for the input of the run. */
  id: string | null
  /** By its content. Null: nobody has looked yet. */
  type: string | null
  hasPassword: boolean
  /** Who looked for viruses and found none. */
  lookedBy: string | null
  /** Somebody handed in a link to it. `stays`: it is only there, and the Runtime reads what it needs. */
  linked: { place: string; path: string; stays: boolean } | null
  problem: FileProblem | null
  /** Of a problem that the page has no words for: the number under which the log of the Runtime has it. */
  requestId: string | null
}

interface Known extends SentFile {
  file: File
  limits: FileLimits
  gone: AbortController
  /** Ends the wait after a break. */
  goOn: (() => void) | null
  /** How quick it is, in bytes a millisecond, and from how many pieces. */
  pace: { quick: number; pieces: number } | null
}

type OnServer = Answer<'files.begin'>

/** The four questions to the Runtime that a file on its way needs. */
export interface FileWays {
  begin(file: { name: string; size: number; type?: string }): Promise<OnServer>
  goOn(id: string, from: number, bytes: Blob, options: CallOptions): Promise<OnServer>
  get(id: string, options: CallOptions): Promise<OnServer>
  drop(id: string): Promise<unknown>
}

/** For the input of a run. */
const forRun = (client: Client, area: string, classOf: FilesOnTheirWayOptions['classOf']): FileWays => ({
  begin: (query) => client('files.begin', { params: { area }, query: { ...query, ...(classOf?.() && { class: classOf() }) }, body: new Blob([]) }),
  goOn: (file, from, body, options) => client('files.go_on', { params: { area, file }, query: { from }, body }, options),
  get: (file, options) => client('files.get', { params: { area, file } }, options),
  drop: (file) => client('files.drop', { params: { area, file } }),
})

export interface FilesOnTheirWayOptions {
  client: Client
  connection: Pick<Connection, 'get' | 'onBack'>
  area: string
  /** Where they go, when it is not into the input of a run. */
  ways?: FileWays
  /** What somebody says of the class of the files that they choose from now on (GRD-3). */
  classOf?(): NamedClass['id'] | undefined
  /** Whoever takes them waits by itself for the look into them, so one is ready as soon as all of it is there. */
  isReadyWhenWhole?: boolean
  /** What looks into a file, which may come later than the page. */
  look?(): Promise<typeof import('./look-into.ts')>
  /** Where the tab remembers what is on its way, for the time after the page was closed. */
  storage?(): Pick<Storage, 'getItem' | 'setItem'>
  /** What a test does not wait for. */
  pause?(ms: number, signal: AbortSignal): Promise<void>
  now?(): number
}

/** 5 KB that only a page with files needs, and that page not before it stands there. */
const look = () => import('./look-into.ts')

/** So many files are on their way at the same time. */
const AT_ONCE = 3
/** A slow line has a small piece through in a few seconds. Many a proxy takes nothing above 1 MB. */
const PIECE = { least: 32 * 1024, first: 256 * 1024, most: 1000 * 1024 }
const [QUICK_MS, SLOW_MS] = [1500, 6000]
/** Longer than that nobody waits for the answer to one piece. */
const PIECE_MS = 90_000
const [FIRST_WAIT_MS, LONGEST_WAIT_MS] = [500, 15_000]
/** The first pieces are small, and say little about how quick the line is. */
const PIECES_FOR_PACE = 3
/** How much the last piece counts against those before it: a line that gets slower is seen after a few. */
const NEWEST = 0.25
/** A mistake inside the Runtime can pass. After so many in a row it does not. */
const MOST_MISTAKES = 5

export class FilesOnTheirWay {
  private files: ReadonlyMap<string, Known> = new Map()
  /** Whether one of the files asks what a look has found. The Runtime holds the answer back until it knows it, and a browser has only a few lines. */
  private isAsking = false
  /** Until the Runtime knows of the file before. It lists files in the order in which it heard of them, and a small one must not overtake a large one that was given first. */
  private begins: Promise<unknown> = Promise.resolve()
  private readonly listeners = new Set<() => void>()
  private count = 0
  private readonly options: Required<Omit<FilesOnTheirWayOptions, 'classOf' | 'storage'>>
  /** Null: nobody has looked into a file yet, or whoever takes them remembers by itself what is there. */
  private begun: Begun | null = null
  readonly classOf: () => NamedClass['id'] | undefined

  constructor({ classOf, storage, ...options }: FilesOnTheirWayOptions) {
    this.classOf = classOf ?? (() => undefined)
    this.options = { look, pause, now: () => performance.now(), ways: forRun(options.client, options.area, classOf), isReadyWhenWhole: false, ...options }
    void this.options.look().then(({ begunIn }) => (this.begun = options.ways ? null : begunIn(options.area, this.classOf, storage)), () => {})
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly get = (): ReadonlyMap<string, SentFile> => this.files

  /** Takes a file, and gives its key. What becomes of it is in `get`. */
  add(file: File, limits: FileLimits): string {
    const key = this.begin(file, file.size, limits)
    // whatever the look into it says, those after it go on
    void this.check(key).finally(() => this.next())
    return key
  }

  /** One that somebody has handed in as a link (`files.link`), so nothing of it goes from here. */
  addLinked(there: OnServer, limits: FileLimits): string {
    const key = this.begin(new File([], there.name), there.size, limits)
    this.change(key, { state: 'sends', linked: there.linked })
    if (there.size > (there.linked?.stays ? (limits.mostOfLink ?? Infinity) : limits.most)) {
      this.change(key, { state: 'refused', problem: 'too_large' })
      this.options.ways.drop(there.id).catch(() => {})
    } else this.heard(key, there)
    if (this.files.get(key)?.state === 'looks') void this.send(key)
    return key
  }

  private begin(file: File, size: number, limits: FileLimits): string {
    const key = `file ${++this.count}`
    this.put({ key, file, limits, name: file.name, size, changedAt: file.lastModified, state: 'waits', isNoRoom: false, sent: 0, secondsLeft: null, wentOnAt: null, isFromBefore: false, pace: null, id: null, type: null, hasPassword: false, lookedBy: null, linked: null, problem: null, requestId: null, gone: new AbortController(), goOn: null })
    return key
  }

  /** The person does not want it, or the page goes. The Runtime forgets it too. */
  remove(key: string): void {
    const file = this.files.get(key)
    if (!file) return
    file.gone.abort()
    const others = new Map(this.files)
    others.delete(key)
    this.files = others
    this.tell()
    this.begun?.forget(file.file)
    // one that a run has begun with stays: the Runtime says so. One that nobody deletes goes by itself after a day
    if (file.id !== null && file.state !== 'refused') this.options.ways.drop(file.id).catch(() => {})
    this.next()
  }

  /** The page goes. */
  removeAll(): void {
    for (const key of this.files.keys()) this.remove(key)
  }

  /** A run has begun with them, so they belong to it now. `keys`: only these. */
  handOver(keys: Iterable<string> = this.files.keys()): void {
    const others = new Map(this.files)
    for (const key of keys) {
      const file = others.get(key)
      if (file) this.begun?.forget(file.file)
      others.delete(key)
    }
    this.files = others
    this.tell()
  }

  /** What the Runtime said about it when the run should have begun. */
  refuse(key: string, problem: FileProblem): void {
    this.end(key, problem)
  }

  /** Goes on now, and does not wait until it does so by itself. */
  goOn(key: string): void {
    this.files.get(key)?.goOn?.()
  }

  /** The kind, by a look into it, and the size: nobody waits for 25 MB to hear that the file is a wrong one. */
  private async check(key: string): Promise<void> {
    const { file, limits } = this.files.get(key)!
    const problem = file.size === 0 ? 'empty' : file.size > limits.most ? 'too_large' : this.before(key) + file.size > (limits.together ?? Infinity) ? 'together' : null
    if (problem) return this.change(key, { state: 'refused', problem })
    const into = await this.options.look().catch(() => null)
    // the line is gone: the file waits for it like every other, and the Runtime looks into each one by itself
    if (into === null) return this.change(key, { type: file.type || 'application/octet-stream' })
    try {
      const { type, also, hasPassword } = await into.kindOfFile({ size: file.size, read: (from, to) => bytesOf(file, from, to) }, file.name)
      if (also !== null) return this.change(key, { state: 'refused', problem: 'two_kinds', type })
      if (!takesType(limits.types, type)) return this.change(key, { state: 'refused', problem: 'kind', type })
      this.change(key, { type, hasPassword })
    } catch {
      // a folder, or a file that was moved
      return this.change(key, { state: 'refused', problem: 'unreadable' })
    }
  }

  /** So many bytes those have that were given before it and are not refused. */
  private before(key: string): number {
    let sum = 0
    for (const file of this.files.values()) {
      if (file.key === key) break
      if (file.state !== 'refused' && !file.linked?.stays) sum += file.size
    }
    return sum
  }

  private next(): void {
    const all = [...this.files.values()]
    const free = AT_ONCE - all.filter(({ state }) => state === 'sends' || state === 'broken').length
    const waits = all.filter(({ state }) => state === 'waits')
    // one whose kind nobody knows yet is still being looked into, and those after it keep their place
    const unknown = waits.findIndex(({ type }) => type === null)
    for (const { key } of waits.slice(0, Math.max(0, Math.min(free, unknown < 0 ? waits.length : unknown)))) {
      this.change(key, { state: 'sends' })
      void this.send(key).finally(() => this.next())
    }
  }

  /** To its end, however often the line breaks. */
  private async send(key: string): Promise<void> {
    const { ways, now } = this.options
    const { file, gone: { signal } } = this.files.get(key)!
    let piece = PIECE.first
    let wait = FIRST_WAIT_MS
    let mistakes = 0
    /** Whether the page knows how much is there. */
    let isKnown = true
    let wasAway = false
    while (!signal.aborted) {
      const { id, sent, state } = this.files.get(key)!
      try {
        const before = id === null ? (this.begun?.take(file, this.files.values()) ?? null) : null
        if (before !== null) {
          const there = await this.begun!.still(file, before, () => ways.get(before, { signal, timeoutMs: PIECE_MS }))
          if (there === null) continue
          wasAway = true
          this.change(key, { isFromBefore: there.received > 0 })
          this.heard(key, there)
        } else if (id === null) {
          const begin = this.begins.then(() => (signal.aborted ? null : ways.begin({ name: file.name, size: file.size, ...(file.type !== '' && { type: file.type }) })))
          // one that is taken out holds up nobody, also while its request is still on the way
          this.begins = Promise.race([begin.catch(() => {}), new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }))])
          const begun = await begin
          if (begun === null) return
          // it was taken out meanwhile
          if (signal.aborted) return void ways.drop(begun.id).catch(() => {})
          this.begun?.keep(file, begun.id)
          this.heard(key, begun)
        } else if (state === 'looks') {
          if (!this.isAsking) {
            this.isAsking = true
            await this.ask(key, id, signal).finally(() => (this.isAsking = false))
          }
        } else if (!isKnown) {
          await this.ask(key, id, signal)
          isKnown = true
        } else {
          const bytes = await bytesOf(file, sent, Math.min(file.size, sent + piece)).catch(() => null)
          if (bytes === null) return this.end(key, 'unreadable')
          const begun = now()
          const answer = await ways.goOn(id, sent, new Blob([bytes as Uint8Array<ArrayBuffer>]), { signal, timeoutMs: PIECE_MS })
          const took = now() - begun
          this.heard(key, answer, { took, wentOnAt: wasAway && sent > 0 ? sent : null })
          wasAway = false
          if (took < QUICK_MS) piece = Math.min(piece * 2, PIECE.most)
          if (took > SLOW_MS) piece = Math.max(piece / 2, PIECE.least)
        }
        const after = this.files.get(key)
        if (!after || after.state === 'ready' || after.state === 'refused') return
        // the answer to a question alone is no sign that the next piece comes through
        if (after.sent > sent || after.state === 'looks') {
          wait = FIRST_WAIT_MS
          mistakes = 0
        }
        // the program for viruses is away, or has much to do
        if (after.state === 'looks' && state === 'looks') await this.options.pause(FIRST_WAIT_MS * 4, signal)
      } catch (error) {
        if (signal.aborted) return
        const problem = error instanceof ApiError ? problemOf(error) : null
        if (problem === 'way' && piece > PIECE.least) {
          piece = Math.max(Math.floor(piece / 2), PIECE.least)
          continue
        }
        if (problem === 'place') {
          isKnown = false
          continue
        }
        if (problem !== null) return this.end(key, id === null && problem === 'gone' ? 'may_not' : problem, (error as ApiError).requestId)
        // however long it takes until somebody has made room
        const isNoRoom = error instanceof ApiError && error.reason === DISK_FULL
        if (error instanceof ApiError && !isNoRoom && error.status >= 500 && ++mistakes >= MOST_MISTAKES) return this.end(key, 'other', error.requestId)
        isKnown = false
        wasAway = !isNoRoom
        piece = Math.max(Math.floor(piece / 2), PIECE.least)
        this.change(key, { state: 'broken', isNoRoom, isFromBefore: false, secondsLeft: null })
        await this.back(key, wait)
        wait = Math.min(wait * 2, LONGEST_WAIT_MS)
        if (!signal.aborted) this.change(key, { state: 'sends' })
      }
    }
  }

  private async ask(key: string, id: string, signal: AbortSignal): Promise<void> {
    this.heard(key, await this.options.ways.get(id, { signal, timeoutMs: PIECE_MS }))
  }

  /** Until the Runtime answers again and the person is signed in, or somebody presses the button. */
  private async back(key: string, wait: number): Promise<void> {
    const { connection, pause: stay } = this.options
    const { signal } = this.files.get(key)!.gone
    const pressed = new AbortController()
    const until = AbortSignal.any([signal, pressed.signal])
    this.change(key, { goOn: () => pressed.abort() })
    let off = (): void => {}
    const { awaySince, signedOut } = connection.get()
    const isBack = awaySince === null && !signedOut ? Promise.resolve() : new Promise<void>((resolve) => {
      off = connection.onBack(resolve)
      until.addEventListener('abort', () => resolve(), { once: true })
    })
    await Promise.all([isBack, stay(wait, until)])
    off()
    this.change(key, { goOn: null })
  }

  /** `piece`: it is the answer to one. */
  private heard(key: string, { id, state: said, received, type, hasPassword, lookedBy, problem }: OnServer, piece?: { took: number; wentOnAt: number | null }): void {
    const file = this.files.get(key)
    if (!file) return
    const pace = piece && piece.took > 0 && received > file.sent ? paceWith(file.pace, (received - file.sent) / piece.took) : file.pace
    const state = said === 'waiting' && this.options.isReadyWhenWhole ? 'ready' : said
    if (state === 'refused') return this.end(key, WHY[problem?.code ?? ''] ?? 'other')
    if (state === 'ready' && !takesType(file.limits.types, type)) return this.end(key, 'kind')
    // it goes on without this page, which can send the next one
    if (state === 'waiting' && file.state !== 'looks') setTimeout(() => this.next())
    this.change(key, { id, sent: received, state: state === 'coming' ? 'sends' : state === 'waiting' ? 'looks' : 'ready', ...(state === 'ready' && { type, hasPassword, lookedBy }),
      pace, secondsLeft: state === 'coming' && pace !== null && pace.pieces >= PIECES_FOR_PACE ? (file.size - received) / pace.quick / 1000 : null, wentOnAt: state === 'coming' ? (piece?.wentOnAt ?? file.wentOnAt) : null,
    })
  }

  private end(key: string, problem: FileProblem, requestId: string | null = null): void {
    const file = this.files.get(key)
    if (file) this.begun?.forget(file.file)
    this.change(key, { state: 'refused', problem, requestId })
  }

  private change(key: string, change: Partial<Known>): void {
    const file = this.files.get(key)
    if (file) this.put({ ...file, ...change })
  }

  private put(file: Known): void {
    this.files = new Map(this.files).set(file.key, file)
    this.tell()
  }

  private tell(): void {
    for (const listener of this.listeners) listener()
  }
}

const paceWith = (before: Known['pace'], quick: number): Known['pace'] => (before === null ? { quick, pieces: 1 } : { quick: before.quick * (1 - NEWEST) + quick * NEWEST, pieces: before.pieces + 1 })

export const isOnItsWay = ({ state }: Pick<SentFile, 'state'>): boolean => state !== 'ready' && state !== 'refused'

/** What a look of the Runtime has found, by the word of its API. */
const WHY: Readonly<Record<string, FileProblem>> = { virus: 'virus', two_kinds: 'two_kinds', changed: 'changed', not_looked_at: 'not_looked_at', not_taken: 'not_taken', lost: 'lost', only_whole: 'only_whole', not_given: 'not_given', too_large: 'too_large' }
const REASONS: Readonly<Record<string, FileProblem>> = { file_empty: 'empty', file_too_large: 'too_large', file_name: 'name', file_unknown: 'gone', file_used: 'used', too_many_files: 'too_many', area_full: 'full', runtime_full: 'runtime_full' }

/** Null: it can pass, so it is tried again. `place`: other bytes are there than the page thought. */
function problemOf({ status, code, reason }: ApiError): FileProblem | 'place' | null {
  if (code === 'too_large_on_the_way') return 'way'
  if (reason === 'other_place') return 'place'
  if (reason !== null && Object.hasOwn(REASONS, reason)) return REASONS[reason]!
  if (status === 401 || status === 429 || status >= 500) return null
  return status === 403 ? 'may_not' : status === 404 ? 'gone' : 'other'
}

async function bytesOf(file: File, from: number, to: number): Promise<Uint8Array> {
  return new Uint8Array(await file.slice(from, to).arrayBuffer())
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve()
    const timer = setTimeout(done, ms)
    function done(): void {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    signal.addEventListener('abort', done)
  })
}

/** What the Runtime says about a file when the run should begin, by the code of the field. */
const CODES: Readonly<Record<string, FileProblem>> = { file_unknown: 'gone', file_not_whole: 'lost', file_used: 'used', file_kind: 'kind', file_too_large: 'too_large', files_too_large: 'together' }
export const problemOfCode = (code: string): FileProblem => (Object.hasOwn(CODES, code) ? CODES[code]! : 'other')

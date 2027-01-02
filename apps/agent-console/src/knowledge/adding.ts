/**
 * Files on their way into a knowledge base (docs/agents/knowledge-bases.md). They belong to the Console and not to a page: whoever goes to another page while a
 * folder is being sent finds it again when they come back. Up to 200 files are one change of the base, which is sent when all of them are there, and which
 * answers in one step. A file that nobody can read holds up no other one.
 */
import { ApiError, type Answer, type Client, DISK_FULL, NO_CHANGES } from '../api/client.ts'
import { wait } from '../api/follow-stream.ts'
import { type FileLimits, type FileProblem, FilesOnTheirWay, isOnItsWay } from '../files/sending.ts'
import type { NamedClass } from '../classes/words.ts'
import type { Connection } from '../state/connection.ts'
import type { Choice, Chosen, SaidOfFile } from './choosing.ts'

/** What the Runtime takes for a base: any kind that is no program, as large as the area takes it. What it cannot read, it says afterwards. */
export const limitsOf = (most: number): FileLimits => ({ types: null, most, isOfArea: true })
/** Of one change. The Runtime takes no more documents, and holds 4 GB of files that no change has named yet. */
const MOST_AT_ONCE = { files: 200, bytes: 500 * 1024 * 1024 }

export interface AddedFile {
  key: number
  /** Of its document. */
  name: string
  size: number
  /** The largest one that the base takes. */
  most: number
  /**
   * `waits`: others go first. `sends`: it is on its way. `broken`: the line is gone, or the disk is full (`isNoRoom`), and it goes on by itself. `there`: it waits for the others. `reads`: the Runtime
   * reads it. `added`: it is in the base. `unreadable`: nobody could read it, and `why` says the reason. `refused`: it was not taken, and `problem` says why.
   */
  state: 'waits' | 'sends' | 'broken' | 'there' | 'reads' | 'added' | 'unreadable' | 'refused'
  sent: number
  isNoRoom: boolean
  problem: FileProblem | null
  why: string | null
  /** Of a problem that the page has no words for. */
  requestId: string | null
}

export interface Adding {
  files: readonly AddedFile[]
  /** So many of them are in each state. */
  count: Readonly<Record<AddedFile['state'], number>>
  /** Files of a folder that belong to the computer, and those that could not be opened. */
  leftOut: number
  lost: number
  /** So many said the same as before, so nothing is new. */
  same: number
  /** Documents that are still to be read, of all that are with the Runtime. */
  toRead: number
  /** Why it does not go on. Null: it does, or it is over. */
  error: ApiError | null
  isOver: boolean
}

/** A file that somebody has chosen, or a document out of a saved base. */
export type ToAdd = Chosen | { name: string; file: null; said: SaidOfFile }

type ChangeOfBase = Answer<'knowledge_bases.change'>
type Unreadable = Answer<'knowledge_bases.unreadable'>['documents'][number]

/** One that had arrived when the page was closed: its name and its number at the Runtime. */
export interface Arrived {
  name: string
  id: string
  size: number
  /** When it was last changed on this computer. */
  changedAt?: number
}

export interface BaseDeskOptions {
  client: Client
  connection: Pick<Connection, 'get' | 'onBack'>
  area: string
  base: string
  /** The person who is signed in. */
  me: string
  /** What outlives a page that is loaded anew. */
  storage?: () => Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
  pause?(ms: number, signal: AbortSignal): Promise<void>
}

interface Entry {
  key: number
  name: string
  size: number
  most: number
  /** Null: it had arrived when the page was closed, or it is still in the saved base of which `said` is. */
  file: File | null
  /** Of a document in a saved base: what is said with it. Never lost on the way, because it says who may read it. */
  said: SaidOfFile | null
  /** When it was last changed on this computer. Null: this is not known any more. */
  changedAt: number | null
  /** Its number at the Runtime, as soon as all of it is there. */
  id: string | null
  /** Its key among those that are on their way. */
  way: string | null
  /** `goes`: on its way. `given`: named by a change that is being sent, so nobody takes it out any more. */
  state: 'waits' | 'goes' | 'given' | 'reads' | 'added' | 'unreadable' | 'refused'
  problem: FileProblem | null
  why: string | null
  requestId: string | null
}

const EMPTY_COUNT: Adding['count'] = { waits: 0, sends: 0, broken: 0, there: 0, reads: 0, added: 0, unreadable: 0, refused: 0 }
/** A list with thousands of files is not drawn anew for each piece of one. */
const TELL_EVERY_MS = 100
const [FIRST_WAIT_MS, LONGEST_WAIT_MS] = [500, 15_000]
/** Between two looks at how far the reading is. */
const [FIRST_LOOK_MS, LONGEST_LOOK_MS] = [300, 4_000]
/** A mistake inside the Runtime can pass. After so many in a row it does not. */
const MOST_MISTAKES = 5

/** What goes along with a document of a saved base. */
const saidWith = ({ title, address, changedOn, madeOn, fields, readers }: SaidOfFile) => ({ title, address, ...(changedOn !== null && { changedOn }), ...(madeOn !== null && { madeOn }), fields, readers })

export class BaseDesk {
  /** What somebody says of the files that they choose from now on. */
  ofClass: NamedClass['id'] | null = null
  private entries: readonly Entry[] = []
  private leftOut = 0
  private lost = 0
  private same = 0
  /** By the number of each change that is being read: how many of its documents are left. */
  private readonly left = new Map<number, number>()
  private error: ApiError | null = null
  private isRunning = false
  private count = 0
  private shown: Adding | null = null
  private isOld = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private readonly never = new AbortController().signal
  private readonly listeners = new Set<() => void>()
  private readonly files: FilesOnTheirWay
  /** Files out of a saved base that are on their way. */
  private readonly opened = new WeakMap<File, SaidOfFile>()
  private readonly options: Required<BaseDeskOptions>
  /** Those of a page that was closed. */
  private before: readonly Arrived[]

  constructor(options: BaseDeskOptions) {
    this.options = { storage: () => globalThis.sessionStorage, pause: wait, ...options }
    const { client, connection, area, base } = options
    const params = { area, base }
    this.files = new FilesOnTheirWay({
      client, connection, area, isReadyWhenWhole: true, ...(options.pause && { pause: options.pause }),
      ways: {
        begin: (query, file) => client('knowledge_bases.begin_file', { params, query: { ...query, ...this.saidOf(file) }, body: new Blob([]) }),
        goOn: (file, from, body, more) => client('knowledge_bases.go_on_with_file', { params: { ...params, file }, query: { from }, body }, more),
        get: (file, more) => client('files.get', { params: { area, file } }, more),
        drop: (file) => client('knowledge_bases.drop_file', { params: { ...params, file } }),
      },
    })
    this.files.subscribe(() => this.changed())
    this.before = this.remembered()
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Null: nothing was added, or the person has seen the end of it. */
  readonly get = (): Adding | null => {
    if (this.isOld) {
      this.isOld = false
      this.shown = this.look()
    }
    return this.shown
  }

  readonly getArrived = (): readonly Arrived[] => this.before

  /** Whether something is lost when the page is closed now. */
  hasOpen(): boolean {
    return this.entries.some(({ state }) => state === 'waits' || state === 'goes' || state === 'given')
  }

  /** `most`: the largest one that the base takes. */
  add({ chosen, leftOut, lost }: Omit<Choice, 'chosen'> & { chosen: readonly ToAdd[] }, most: number): void {
    // the last ones are over, and these are new ones
    if (this.get()?.isOver) this.clear()
    this.leftOut += leftOut
    this.lost += lost
    const added = new Map(chosen.map((one) => [one.name, one]))
    // the same name once more: the later file is the one that the person means, also when the first one could not be read
    for (const old of this.entries.filter(({ state, name }) => state !== 'given' && state !== 'reads' && added.has(name))) this.forget(old)
    this.entries = [...this.entries, ...[...added.values()].map((one) => this.entryOf(one, most))]
    this.changed()
    void this.run()
  }

  /** One that is not in the base yet is not wanted. */
  takeOut(key: number): void {
    const entry = this.entries.find((one) => one.key === key)
    if (!entry || (entry.state !== 'waits' && entry.state !== 'goes' && entry.state !== 'refused')) return
    this.forget(entry)
    this.changed()
  }

  /** Nothing more is sent, and what no change has named yet is thrown away. */
  stop(): void {
    for (const entry of this.entries.filter(({ state }) => state === 'waits' || state === 'goes')) this.forget(entry)
    this.error = null
    this.changed()
  }

  /** The person has read what became of it. */
  close(): void {
    if (!this.get()?.isOver) return
    this.clear()
    this.changed()
  }

  /** Now, and not when it does so by itself. */
  goOn(): void {
    for (const { way } of this.entries) if (way !== null) this.files.goOn(way)
    this.error = null
    this.changed()
    void this.run()
  }

  /** Those that had arrived when the page was closed. */
  addArrived(): void {
    const arrived = this.before
    this.before = []
    if (this.get()?.isOver) this.clear()
    this.entries = [...this.entries, ...arrived.map(({ name, id, size, changedAt = null }): Entry => ({ ...this.entryOf({ name, file: null }, size), id, size, changedAt }))]
    this.changed()
    void this.run()
  }

  dropArrived(): void {
    const { client, area, base } = this.options
    for (const { id } of this.before) client('knowledge_bases.drop_file', { params: { area, base, file: id } }).catch(() => {})
    this.before = []
    this.remember()
    this.changed()
  }

  private entryOf({ name, file, said = null }: { name: string; file: File | null; said?: SaidOfFile | null }, most: number): Entry {
    return { key: ++this.count, name, size: said?.size ?? file?.size ?? 0, most, file, said, changedAt: file?.lastModified || null, id: null, way: null, state: 'waits', problem: null, why: null, requestId: null }
  }

  /** The class of one that is on its way, and what its bytes have to be. */
  private saidOf(file: File): { class?: NamedClass['id']; digest?: string } {
    const said = this.opened.get(file)
    const ofClass = said ? (said.class as NamedClass['id'] | null) : this.ofClass
    return { ...(ofClass !== null && { class: ofClass }), ...(said?.digest && { digest: said.digest }) }
  }

  private forget(entry: Entry): void {
    if (entry.way !== null) this.files.remove(entry.way)
    this.entries = this.entries.filter((one) => one !== entry)
  }

  private clear(): void {
    this.entries = []
    this.leftOut = this.lost = this.same = 0
    this.error = null
  }

  /** One change after the other, until nothing waits. */
  private async run(): Promise<void> {
    if (this.isRunning) return
    this.isRunning = true
    try {
      for (let batch = this.next(); batch.length > 0 && this.error === null; batch = this.next()) await this.sendTogether(batch)
    } finally {
      this.isRunning = false
      this.changed()
    }
  }

  private next(): Entry[] {
    const batch: Entry[] = []
    let bytes = 0
    for (const entry of this.entries) {
      if (entry.state !== 'waits') continue
      if (batch.length > 0 && (batch.length === MOST_AT_ONCE.files || bytes + entry.size > MOST_AT_ONCE.bytes)) break
      batch.push(entry)
      bytes += entry.size
    }
    return batch
  }

  private async sendTogether(batch: readonly Entry[]): Promise<void> {
    for (const entry of batch) entry.state = 'goes'
    for (const entry of batch) {
      // not before it is its turn: a whole base can be larger than the memory
      const file = entry.file ?? (entry.said && entry.size <= entry.most ? await this.openedFrom(entry.said) : null)
      // somebody can have taken it out meanwhile
      if (!this.entries.includes(entry)) continue
      if (file) entry.way = this.files.add(file, limitsOf(entry.most))
      else if (entry.said) Object.assign(entry, { state: 'refused', problem: entry.size > entry.most ? 'too_large' : 'unreadable' })
    }
    this.changed()
    await this.whenThere(batch)
    const known = this.files.get()
    const ready: Entry[] = []
    for (const entry of batch.filter((one) => one.state === 'goes' && this.entries.includes(one))) {
      const file = entry.way === null ? null : known.get(entry.way)
      if (file?.state === 'refused') Object.assign(entry, { state: 'refused', problem: file.problem, requestId: file.requestId })
      else ready.push(Object.assign(entry, { state: 'given', id: file?.id ?? entry.id }))
    }
    this.changed()
    if (ready.length === 0) return
    let change: ChangeOfBase
    try {
      change = await this.change(ready)
    } catch (error) {
      this.error = error as ApiError
      // what is here stays here for a day. Whoever tries once more sends it anew, because one of these files can be the reason
      for (const entry of ready) {
        if (entry.way !== null) this.files.remove(entry.way)
        Object.assign(entry, entry.file || entry.said ? { state: 'waits', way: null, id: null } : { state: 'refused', problem: 'gone' })
      }
      return
    }
    this.files.handOver(ready.flatMap(({ way }) => way ?? []))
    for (const entry of ready) entry.state = 'reads'
    this.left.set(change.number, change.waiting)
    this.changed()
    void this.read(change.number, ready)
  }

  /** Null: what it is in has changed or gone since somebody chose it. */
  private async openedFrom(said: SaidOfFile): Promise<File | null> {
    const file = await said.open().catch(() => null)
    if (file) this.opened.set(file, said)
    return file
  }

  /** Each of them is there, was refused, or is not wanted any more. */
  private whenThere(batch: readonly Entry[]): Promise<void> {
    return new Promise((resolve) => {
      const look = (): boolean => {
        const known = this.files.get()
        const isSettled = batch.every(({ way }) => {
          const file = way === null ? undefined : known.get(way)
          return file === undefined || !isOnItsWay(file)
        })
        if (isSettled) {
          off()
          resolve()
        }
        return isSettled
      }
      const off = this.files.subscribe(look)
      look()
    })
  }

  /** However often the line breaks, and once: when an answer was lost, the files say whether they belong to the base already. */
  private async change(ready: readonly Entry[]): Promise<ChangeOfBase> {
    const { client, area, base } = this.options
    // the day of the file counts only when nothing in it says when the document was changed
    const put = ready.map(({ name, id, changedAt, said }) => ({ name, file: id!, ...(changedAt !== null && { fileChangedOn: new Date(changedAt).toISOString() }), ...(said && saidWith(said)) }))
    // the page can have been closed between the change and its answer
    let mayBeDone = ready.some(({ file, said }) => file === null && said === null)
    let mistakes = 0
    for (let wait = FIRST_WAIT_MS; ; wait = Math.min(wait * 2, LONGEST_WAIT_MS)) {
      try {
        return await client('knowledge_bases.change', { params: { area, base }, query: { wait: 0 }, body: { put } }, { timeoutMs: 60_000 })
      } catch (error) {
        if (error instanceof ApiError) {
          if (mayBeDone && error.reason === 'bad_file') {
            const done = await this.lastOwn(put.length)
            if (done) return done
          }
          const canPass = error.status === 401 || error.status === 429 || error.reason === DISK_FULL || error.reason === NO_CHANGES || (error.status >= 500 && ++mistakes < MOST_MISTAKES)
          if (!canPass) throw error
          if (error.status >= 500) mayBeDone = true
        } else mayBeDone = true
        await this.back(wait)
      }
    }
  }

  private async lastOwn(put: number): Promise<ChangeOfBase | null> {
    const { client, area, base, me } = this.options
    const { changes } = await client('knowledge_bases.changes', { params: { area, base }, query: { limit: 20 } })
    return changes.find((change) => change.by.kind === 'person' && change.by.id === me && change.put === put && !this.left.has(change.number)) ?? null
  }

  /** Until the change is over: then each of its documents is in the base, or on the list of those that nobody could read. */
  private async read(number: number, entries: readonly Entry[]): Promise<void> {
    const { client, area, base, pause: stay } = this.options
    for (let wait = FIRST_LOOK_MS; ; wait = Math.min(wait * 1.5, LONGEST_LOOK_MS)) {
      await stay(wait, this.never)
      try {
        const change = await client('knowledge_bases.get_change', { params: { area, base, change: number } })
        this.left.set(number, change.waiting)
        if (change.endedAt !== null) {
          const why = change.unreadable > 0 ? new Map((await this.unreadable()).filter((one) => one.change === number).map((one) => [one.name, one.why])) : new Map<string, string>()
          for (const entry of entries) Object.assign(entry, why.has(entry.name) ? { state: 'unreadable', why: why.get(entry.name) } : { state: 'added' })
          this.same += change.same
          this.left.delete(number)
          return this.changed()
        }
        this.changed()
      } catch (error) {
        // the base is gone, or it is not for this person any more
        if (error instanceof ApiError && (error.status === 403 || error.status === 404)) {
          this.left.delete(number)
          this.error = error
          for (const entry of entries) entry.state = 'added'
          return this.changed()
        }
        await this.back(wait)
      }
    }
  }

  private async unreadable(): Promise<Unreadable[]> {
    const { client, area, base } = this.options
    const all: Unreadable[] = []
    for (;;) {
      const { documents } = await client('knowledge_bases.unreadable', { params: { area, base }, query: { limit: 200, ...(all.length > 0 && { after: all.at(-1)!.name }) } })
      all.push(...documents)
      if (documents.length < 200) return all
    }
  }

  /** Until the Runtime answers again and the person is signed in. */
  private async back(wait: number): Promise<void> {
    const { connection, pause: stay } = this.options
    const { awaySince, signedOut } = connection.get()
    let off = (): void => {}
    const isBack = awaySince === null && !signedOut ? Promise.resolve() : new Promise<void>((resolve) => (off = connection.onBack(resolve)))
    await Promise.all([isBack, stay(wait, this.never)])
    off()
  }

  private look(): Adding | null {
    if (this.entries.length === 0 && this.leftOut + this.lost === 0) return null
    const known = this.files.get()
    const count = { ...EMPTY_COUNT }
    const files = this.entries.map(({ key, name, size, most, way, id, state, problem, why, requestId }): AddedFile => {
      const file = way === null ? undefined : known.get(way)
      const now = state === 'given' ? 'there' : state !== 'goes' ? state : way === null && id === null ? 'waits' : file === undefined || file.state === 'ready' || file.state === 'looks' ? 'there' : file.state === 'refused' ? 'refused' : file.state
      count[now]++
      return { key, name, size, most, state: now, sent: state === 'waits' ? 0 : (file?.sent ?? size), isNoRoom: file?.isNoRoom ?? false, problem: problem ?? file?.problem ?? null, why, requestId: requestId ?? file?.requestId ?? null }
    })
    const open = count.waits + count.sends + count.broken + count.there + count.reads
    return { files, count, leftOut: this.leftOut, lost: this.lost, same: this.same, toRead: [...this.left.values()].reduce((sum, one) => sum + one, 0), error: this.error, isOver: open === 0 }
  }

  /** At most ten times in a second, however many pieces arrive. */
  private changed(): void {
    this.isOld = true
    if (this.timer !== null) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.remember()
      for (const listener of this.listeners) listener()
    }, TELL_EVERY_MS)
  }

  private get place(): string {
    const { me, area, base } = this.options
    return `nexgile-console.adding.${me}.${area}.${base}`
  }

  private remembered(): Arrived[] {
    try {
      const all: unknown = JSON.parse(this.options.storage().getItem(this.place) ?? '[]')
      return Array.isArray(all) ? all.filter((one): one is Arrived => typeof one?.name === 'string' && typeof one.id === 'string' && typeof one.size === 'number' && ['undefined', 'number'].includes(typeof one.changedAt)) : []
    } catch {
      return []
    }
  }

  private remember(): void {
    const known = this.files.get()
    // those of a saved base come out of its file once more, and not without what is said with them
    const arrived = this.entries.filter(({ said }) => said === null).flatMap(({ name, size, way, state, id, changedAt }): Arrived[] => {
      const file = way === null ? undefined : known.get(way)
      const number = file ? (file.state === 'ready' ? file.id : null) : id
      return (state === 'goes' || state === 'given') && number !== null ? [{ name, size, id: number, ...(changedAt !== null && { changedAt }) }] : []
    })
    try {
      const all = [...this.before, ...arrived]
      if (all.length > 0) this.options.storage().setItem(this.place, JSON.stringify(all))
      else this.options.storage().removeItem(this.place)
    } catch {
      // forbidden, or full: then a page that is loaded anew does not know them, and the Runtime deletes them after a day
    }
  }
}

/** All of a Console, by area and base. They live as long as its page does. */
export class BaseDesks {
  private readonly desks = new Map<string, BaseDesk>()
  private readonly listeners = new Set<() => void>()
  /** Another one after each change of one of them. */
  private round = 0

  constructor(private readonly options: Pick<BaseDeskOptions, 'client' | 'connection' | 'storage' | 'pause'>) {}

  of(area: string, base: string, me: string): BaseDesk {
    const key = JSON.stringify([me, area, base])
    let desk = this.desks.get(key)
    if (!desk) {
      desk = new BaseDesk({ ...this.options, area, base, me })
      desk.subscribe(() => {
        this.round++
        for (const listener of this.listeners) listener()
      })
      this.desks.set(key, desk)
    }
    return desk
  }

  /** What is being added to this base. Null: nothing, or nobody has looked at it with this page. */
  get(area: string, base: string, me: string): Adding | null {
    return this.desks.get(JSON.stringify([me, area, base]))?.get() ?? null
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  readonly getRound = (): number => this.round

  hasOpen(): boolean {
    return [...this.desks.values()].some((desk) => desk.hasOpen())
  }
}

const OF = new WeakMap<Client, BaseDesks>()

/** Those of this page. The browser asks before it closes a page from which files are still being sent. */
export function desksOf({ client, connection }: Pick<BaseDeskOptions, 'client' | 'connection'>): BaseDesks {
  let desks = OF.get(client)
  if (!desks) {
    const own = (desks = new BaseDesks({ client, connection }))
    OF.set(client, own)
    window.addEventListener('beforeunload', (event) => {
      if (own.hasOpen()) event.preventDefault()
    })
  }
  return desks
}

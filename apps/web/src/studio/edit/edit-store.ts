/**
 * Changing a project on the canvas (STU-5): each finished change is a command of `@nexgile/agent-spec/edit`, can be taken back, and is saved
 * by itself as a version. Below it is the store of the code editor (`code/code-store.ts`), which joins what two people change, keeps what is
 * not saved in this browser, and never makes two versions of one save.
 *
 * Without a network the work goes on. What is not saved is sent as soon as the service answers again.
 */
import { edit, undo, type Change, type Command, type Edited, type EditProblem } from '@nexgile/agent-spec/edit'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { joinOrAsk, type Undecided } from '@nexgile/agent-spec/merge'
import { STUDIO_PROJECT_LIMITS, type StudioSave } from '@nexgile/platform-client'
import { statusOf } from '../../shell/errors'
import { textOf, type CodeSnapshot, type CodeStore } from '../code/code-store'
import type { KeptDraft } from '../code/kept-drafts'
import type { SecretLine } from '../code/secrets'
import { isPassing, lockedOf } from '../studio-errors'

export interface EditSnapshot {
  code: CodeSnapshot
  /** What the next undo takes back and the next redo does again, in words. Null: there is none. */
  undo: string | null
  redo: string | null
  /** A save is on its way, or is about to be. */
  isSaving: boolean
  /** The service does not answer. It is tried again by itself. */
  isWaiting: boolean
  /** Somebody is writing a text that is saved when they leave it. */
  isWriting: boolean
  /** These lines look like a key or a password. Nothing is saved before the person says so. */
  secrets: readonly SecretLine[]
}

/** What the page says about the changes. `isLocked`: the person has to decide something first. */
export function saveStateOf({ code, isSaving, isWaiting, isWriting }: Pick<EditSnapshot, 'code' | 'isSaving' | 'isWaiting' | 'isWriting'>, isLocked: boolean): 'decide' | 'waiting' | 'saving' | 'notSaved' | 'saved' {
  if (isLocked) return 'decide'
  const isChanged = code.changes.size > 0
  if (isWaiting || (isWriting && !isChanged)) return 'waiting'
  // What is on its way can be taken back and done again meanwhile. Then nothing is changed here, but the service saves something else first
  if (!isChanged && !code.saving && !code.unanswered) return 'saved'
  return isSaving ? 'saving' : 'notSaved'
}

interface Done {
  change: Change
  words: string
}

/** What a person can undo and do again. The page of the project keeps it while they look at another view, such as the list of versions, and come back. */
export interface UndoHistory {
  past: readonly Done[]
  future: readonly Done[]
}
export const newHistory = (): UndoHistory => ({ past: [], future: [] })

export interface EditStoreDeps {
  code: CodeStore
  /** A version was made, or the project is not what the page shows any more. */
  onSaved(): void
  /** What was done here before, of the same project. The store writes into it. */
  history?: UndoHistory
  /** Keys and passwords in what is about to be saved. */
  secretsIn?(code: CodeSnapshot): Promise<readonly SecretLine[]>
  /** Whether a lock holds one of these files now (ORG-4), as far as the page knows. */
  isHeld?(files: readonly string[]): boolean
  /** Resolves after this time, or when `wake` is called. */
  wait?(ms: number, wake: Promise<void>): Promise<void>
}

const MOST_STEPS = 200
/** How long to wait before the next try. The last one is used from then on. */
const WAITS_MS = [1_000, 2_000, 5_000, 10_000] as const

const waitFor = (ms: number, wake: Promise<void>): Promise<void> => new Promise((resolve) => {
  const timer = setTimeout(resolve, ms)
  void wake.then(() => {
    clearTimeout(timer)
    resolve()
  })
})

export type Refused = { ok: false; problem: EditProblem }
export type TakenBack = 'done' | 'nothing' | 'changed_since'

export class EditStore {
  private snapshot: EditSnapshot
  private readonly history: UndoHistory
  /** What was done since the last version, for the list of versions. */
  private words: string[] = []
  /** How many of them are in the save whose answer never came. */
  private unanswered = { key: '', words: 0 }
  private saving: Promise<void> | null = null
  private wake: () => void = () => {}
  /** Somebody asked for a save while one was on its way: another one follows, also when that one was refused. */
  private asked = false
  /** The person has seen these lines and wants them saved. */
  private allowed = new Set<string>()
  private isOpen = false
  /** The files as the last command left them. */
  private own: PackageFiles | null = null
  private readonly listeners = new Set<() => void>()

  constructor(private readonly deps: EditStoreDeps) {
    this.history = deps.history ?? newHistory()
    this.snapshot = { code: deps.code.getSnapshot(), ...this.nextWords(), isSaving: false, isWaiting: false, isWriting: false, secrets: [] }
    deps.code.subscribe(() => this.set({ code: deps.code.getSnapshot() }))
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly getSnapshot = (): EditSnapshot => this.snapshot

  get files(): PackageFiles {
    return this.deps.code.getSnapshot().files
  }

  /** Whether these files are what this person has made of them, and not what somebody else has saved. */
  isOwn(files: PackageFiles): boolean {
    return files === this.own
  }

  async open(): Promise<void> {
    this.isOpen = true
    await this.deps.code.open()
  }

  /** The page goes away. A save that is on its way comes to its end, and what cannot be saved now stays in this browser. */
  close(): void {
    this.isOpen = false
    this.deps.code.keepNow()
    this.wake()
    void (this.saving ?? Promise.resolve()).then(() => { if (!this.isOpen) this.deps.code.close() })
  }

  /** Does one or several commands as one change, or none of them. `words` says what it is, for the list of versions and for undo. */
  do(commands: Command | readonly Command[], words: string): Edited {
    const before = this.files
    let last: Extract<Edited, { ok: true }> = { ok: true, files: before, change: new Map() }
    const change = new Map<string, { before: string | null; after: string | null }>()
    for (const command of [commands].flat() as Command[]) {
      const done = edit(last.files, command)
      if (!done.ok) return done
      for (const [path, { before: was, after }] of done.change) change.set(path, { before: change.has(path) ? change.get(path)!.before : was, after })
      last = done
    }
    if (change.size > 0) {
      this.history.past = [...this.history.past, { change, words }].slice(-MOST_STEPS)
      this.history.future = []
      this.put(textsOf(last.files, change), words)
    }
    return { ...last, change }
  }

  /**
   * A text that the person wrote in place of `from`, as one change. What somebody else has made of the same file meanwhile is joined with it,
   * and where both changed the same lines they are asked. False: the file is gone, and nothing was done.
   */
  write(path: string, from: string, text: string, words: string): boolean {
    const now = textOf(this.files, path)
    if (now === undefined) return false
    const { text: after, places } = now === from ? { text, places: [] } : joinOrAsk(path, from, now, text)
    if (after === now && places.length === 0) return true
    const change: Change = new Map([[path, { before: now, after }]])
    this.history.past = [...this.history.past, { change, words }].slice(-MOST_STEPS)
    this.history.future = []
    this.put(new Map([[path, after]]), words, places)
    return true
  }

  /** `say` makes the words for the list of versions from those of the change. */
  undo(say: (words: string) => string): TakenBack {
    const { history } = this
    const last = history.past.at(-1)
    if (!last) return 'nothing'
    history.past = history.past.slice(0, -1)
    const back = this.takeBack(last, say)
    if (back.change) history.future = [...history.future, { change: back.change, words: last.words }]
    this.tell()
    return back.how
  }

  redo(say: (words: string) => string): TakenBack {
    const { history } = this
    const last = history.future.at(-1)
    if (!last) return 'nothing'
    history.future = history.future.slice(0, -1)
    const back = this.takeBack(last, say)
    if (back.change) history.past = [...history.past, { change: back.change, words: last.words }]
    this.tell()
    return back.how
  }

  /** Taking an undo back is the redo, so both do the same. Where somebody else has changed the same since, nothing happens. */
  private takeBack({ change, words }: Done, say: (words: string) => string): { how: TakenBack; change?: Change } {
    const back = undo(this.files, change)
    if (!back.ok) return { how: 'changed_since' }
    if (back.change.size === 0) return { how: 'nothing' }
    this.put(textsOf(back.files, back.change), say(words))
    return { how: 'done', change: back.change }
  }

  /** `texts`: what stands in each file now. Null: it is gone. */
  private put(texts: ReadonlyMap<string, string | null>, words: string, places: readonly Undecided[] = []): void {
    const { code } = this.deps
    for (const [path, text] of texts) code.change(path, text, places)
    this.own = this.files
    // Back to what the version says: there is nothing to tell of
    this.words = !this.hasToSave() ? [] : [...this.words, words]
    this.tell()
    if (!this.isHeld()) this.save()
  }

  /**
   * The version that holds everything that was done here, as soon as it is there. Null: something is in the way, and the page says what: two
   * people changed the same, something looks like a password, the service refused it or does not answer.
   */
  whenSaved(): Promise<number | null> {
    return new Promise((resolve) => {
      const isGoingOn = () => this.hasToSave() && this.snapshot.isSaving && !this.snapshot.isWaiting
      // One save may end only for the next one to begin
      const look = () => queueMicrotask(() => {
        if (isGoingOn()) return
        leave()
        resolve(this.hasToSave() ? null : this.snapshot.code.base.version)
      })
      const leave = this.subscribe(look)
      look()
    })
  }

  /** A lock refused the last save and still holds what is changed: each further change would only be refused again. */
  isHeld(): boolean {
    const { refused, changes } = this.deps.code.getSnapshot()
    return lockedOf(refused) !== null && this.deps.isHeld?.([...changes.keys()]) === true
  }

  /** What is not saved, to save it somewhere else. */
  toSave(): StudioSave {
    return this.deps.code.toSave(messageOf(this.words))
  }

  /** Saves what is not saved yet. By itself after each change, and by the person after something was in the way. */
  save(): void {
    if (this.saving) {
      this.asked = true
      return this.wake()
    }
    this.asked = false
    this.set({ isSaving: true })
    this.saving = this.saveAll().finally(() => {
      this.saving = null
      this.set({ isSaving: false, isWaiting: false })
      if (this.isOpen && this.asked && this.canSave()) this.save()
    })
  }

  /** Changes, or a save whose answer never came: what it said may have been taken back since. */
  private hasToSave(): boolean {
    const { changes, unanswered } = this.deps.code.getSnapshot()
    return changes.size > 0 || unanswered !== null
  }

  private canSave(): boolean {
    const { toDecide } = this.deps.code.getSnapshot()
    return this.hasToSave() && toDecide.size === 0 && this.snapshot.secrets.length === 0
  }

  private async saveAll(): Promise<void> {
    const { code, onSaved, wait = waitFor } = this.deps
    for (let tries = 0; this.canSave();) {
      if (await this.hasSecrets()) return
      const sent = this.words
      if (await code.save(messageOf(sent), { rest: messageOf(sent.slice(this.unanswered.words)) })) {
        tries = 0
        this.words = this.words.slice(sent.length)
        this.set({ isWaiting: false })
        onSaved()
        continue
      }
      const { refused, toDecide, unanswered } = code.getSnapshot()
      if (unanswered && unanswered.key !== this.unanswered.key) this.unanswered = { key: unanswered.key, words: sent.length }
      if (toDecide.size > 0) return onSaved()
      if (!isPassing(refused) && !unanswered) {
        // The page finds out what became of the project, for example that somebody deleted or locked it
        if (statusOf(refused) === 404 || statusOf(refused) === 403 || lockedOf(refused)) onSaved()
        return
      }
      if (!this.isOpen) return
      this.set({ isWaiting: true })
      await wait(WAITS_MS[Math.min(tries++, WAITS_MS.length - 1)]!, new Promise((resolve) => { this.wake = resolve }))
    }
  }

  private async hasSecrets(): Promise<boolean> {
    const found = ((await this.deps.secretsIn?.(this.deps.code.getSnapshot())) ?? []).filter((one) => !this.allowed.has(this.lineAt(one)))
    if (found.length > 0) this.set({ secrets: found })
    return found.length > 0
  }
  private lineAt({ file, line }: SecretLine): string {
    return `${file}\n${(textOf(this.files, file) ?? '').split('\n')[line - 1]?.trim() ?? ''}`
  }

  /** The person says that these lines are no secret, or that they may be kept. */
  allowSecrets(): void {
    for (const one of this.snapshot.secrets) this.allowed.add(this.lineAt(one))
    this.set({ secrets: [] })
    this.save()
  }
  /** The person takes them out first. The next change is looked at again. */
  leaveSecrets(): void {
    this.set({ secrets: [] })
  }

  /** For the word "Saved": a text in which somebody is still writing is no change yet. */
  writing(isWriting: boolean): void {
    if (this.snapshot.isWriting !== isWriting) this.set({ isWriting })
  }

  /** Writes what is not saved into this browser now: the tab may be closed at any moment. */
  keepNow(): void {
    this.deps.code.keepNow()
  }
  /** Goes on with what an earlier visit left, and saves it. */
  async goOnWith(draft: KeptDraft): Promise<void> {
    await this.deps.code.goOnWith(draft)
    this.save()
  }
  throwAway(draft: KeptDraft): Promise<void> {
    return this.deps.code.throwAway(draft)
  }

  /** Two people changed the same place: the words of the other person come there, or the own ones stay. After the last one it is saved. */
  decidePlace(path: string, index: number, takeTheirs: boolean): void {
    const about = this.snapshot.code.toDecide.get(path)
    const text = textOf(this.files, path)
    if (about?.kind !== 'places' || text === undefined || !about.places[index]) return
    const decided = withPlace(text, about.places, index, takeTheirs)
    this.deps.code.change(path, decided.text, decided.places)
    this.save()
  }
  /** One of both deleted the file. */
  decideFile(path: string, takeTheirs: boolean): void {
    this.deps.code.decide(path, takeTheirs)
    this.save()
  }

  /** The page has the newest version. */
  follow(newest: { version: number; files: PackageFiles }): void {
    this.deps.code.follow(newest)
  }

  private nextWords(): Pick<EditSnapshot, 'undo' | 'redo'> {
    return { undo: this.history.past.at(-1)?.words ?? null, redo: this.history.future.at(-1)?.words ?? null }
  }
  private tell(): void {
    this.set(this.nextWords())
  }

  private set(next: Partial<EditSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...next }
    for (const listener of [...this.listeners]) listener()
  }
}

const textsOf = (files: PackageFiles, change: Change): ReadonlyMap<string, string | null> => new Map([...change].map(([path, { after }]) => [path, after === null ? null : textOf(files, path)!]))

/** The text after one place is decided, and where the others stand in it. */
export function withPlace(text: string, places: readonly Undecided[], index: number, takeTheirs: boolean): { text: string; places: readonly Undecided[] } {
  const { from, to, theirs } = places[index]!
  const said = takeTheirs ? theirs : text.slice(from, to)
  const longer = said.length - (to - from)
  return {
    text: text.slice(0, from) + said + text.slice(to),
    places: places.flatMap((place, at) => (at === index ? [] : [place.from >= to ? { ...place, from: place.from + longer, to: place.to + longer } : place])),
  }
}

/** Line breaks and signs that turn the writing around: a title may have them, and the list of versions does not take them. */
const NOT_IN_A_LINE = /[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu

/** The sentences of all changes that go into one version, as many as there is room for. */
export function messageOf(words: readonly string[]): string {
  let message = ''
  for (const one of new Set(words.map((sentence) => sentence.replace(NOT_IN_A_LINE, ' ').trim()))) {
    const longer = message === '' ? one : `${message} ${one}`
    if (longer.length > STUDIO_PROJECT_LIMITS.message) return message === '' ? one.slice(0, STUDIO_PROJECT_LIMITS.message) : message
    message = longer
  }
  return message
}

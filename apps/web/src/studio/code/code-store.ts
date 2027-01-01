/**
 * What a person changes in the files of a project (STU-6): the texts that are different from the version they work on, until they save
 * them all together as one new version (STU-2).
 *
 * The version they work on stays the same while they have changes, also when somebody else saves a newer one. The server joins both, or
 * refuses and changes nothing, because both changed the same. Then the changes are put onto the newest version here (`bringIn`), and the
 * person decides about each of these places before anything is saved.
 *
 * What is not saved is kept in this browser (`kept-drafts.ts`).
 */
import { createIdempotencyKey, type StudioFileProblem, type StudioSave, type StudioSaveConflict } from '@nexgile/platform-client'
import { bytesOfWords, decode, encode, isNoText, type PackageFiles, type TextFile, unreadableBecause, wordsOf } from '@nexgile/agent-spec/files'
import { joinOrAsk, type Undecided } from '@nexgile/agent-spec/merge'
import { serverNow } from '../../server-clock'
import { detailsOf, reasonOf } from '../../shell/errors'
import type { StudioClient } from '../home-store'
import { isRefused } from '../once'
import type { DraftKeeper, KeptDraft } from './kept-drafts'

export interface PackageVersion {
  version: number
  files: PackageFiles
}
/** The new text of a file, with "\n" as the only line end. Null: the file is deleted. */
export type Changes = ReadonlyMap<string, string | null>

/** Why nobody can read a file. */
export type Unreadable = Pick<StudioFileProblem, 'file' | 'message' | 'line' | 'column'>

/** What the person has to decide about a file: places in its text, or the whole file, because one of both deleted it (`theirs` null: they did). */
export type ToDecide = { kind: 'places'; places: readonly Undecided[] } | { kind: 'file'; theirs: string | null }

/** A save as it went out. */
export interface SentSave {
  key: string
  body: StudioSave
  /** What it was made on, what it changed there, and the files with that in them. */
  base: PackageVersion
  changes: Changes
  files: PackageFiles
}

export interface CodeSnapshot {
  /** The version that the changes are made on. */
  base: PackageVersion
  changes: Changes
  /** The files with the changes in them. */
  files: PackageFiles
  toDecide: ReadonlyMap<string, ToDecide>
  /** The changes of others that were put together with the person's, from the version of theirs to the one they work on now. */
  brought: { from: number; to: number } | null
  /** The newest version, when it is not the one that the person works on. */
  newer: number | null
  saving: boolean
  /**
   * A save whose answer never came, so that nobody knows whether it is a version by now. It is asked for again, as it was, before anything
   * else is saved: a save on top of it would meet its own words there, and the person would be asked about them as if they were somebody else's.
   */
  unanswered: SentSave | null
  /** Why the last save was refused or did not arrive. */
  refused: unknown
  /** Files that the server would not take, because nobody can read them. They are the reason that nothing was sent. */
  unreadable: readonly Unreadable[]
  saved: { version: number; joined: boolean; nothingNew: boolean } | null
  /** Drafts of an earlier visit, the newest first. */
  kept: readonly KeptDraft[]
  /** False: this browser keeps no copy of what is not saved. */
  keeps: boolean
}

export interface CodeStoreDeps {
  client: StudioClient
  orgId: string
  projectId: string
  keeper: DraftKeeper
  now?: () => number
  /** Each change is saved at once, so that taking one back is a change too while nobody knows whether it is a version. */
  savesByItself?: true
  /** Hands over the letters that the editor has not told of yet. Called before a text is put together with another one. */
  flush?(): void
}

/** A copy is written this long after a change, at the latest. */
const KEEP_AFTER_MS = 300
const NOTHING: Changes = new Map()
const DECIDED: CodeSnapshot['toDecide'] = new Map()

/** Whether two saves say the same, whatever their messages are. */
const isSameChange = ({ message: _, named: __, ...one }: StudioSave, { message: ___, named: ____, ...other }: StudioSave): boolean => JSON.stringify(one) === JSON.stringify(other)

const fileIn = (files: PackageFiles, path: string): TextFile | undefined => {
  const bytes = files.get(path)
  const read = bytes && decode(bytes)
  return read?.ok ? read.file : undefined
}
/**
 * What a file says, as an editor shows it. A file of a skill that is no text, such as a picture, is its bytes behind a mark (`isNoText`), so
 * it is compared, kept and saved like a text. Undefined when the package has no such file.
 */
export function textOf(files: PackageFiles, path: string): string | undefined {
  const text = fileIn(files, path)?.text
  if (text !== undefined || !files.has(path)) return text
  const words = wordsOf(files.get(path)!)
  return isNoText(words) ? words : undefined
}

/** What the person has in a file now, also when it is one that nobody can read, such as a text over the limit. */
export function textNow({ base, changes }: Pick<CodeSnapshot, 'base' | 'changes'>, path: string): string | undefined {
  const changed = changes.get(path)
  return changed === undefined ? textOf(base.files, path) : changed ?? undefined
}

/** `before` is the same version with other changes: a file that stayed as it was there is not written again. */
function withChanges(files: PackageFiles, changes: Changes, before?: CodeSnapshot): PackageFiles {
  if (changes.size === 0) return files
  const next = new Map(files)
  for (const [path, text] of changes) {
    if (text === null) next.delete(path)
    else if (before && before.changes.get(path) === text) next.set(path, before.files.get(path)!)
    // With the line ends and the byte order mark that the file has
    else next.set(path, isNoText(text) ? bytesOfWords(text) : encode(text, fileIn(files, path)))
  }
  return next
}

export class CodeStore {
  private snapshot: CodeSnapshot
  private newest: PackageVersion
  private readonly listeners = new Set<() => void>()
  /** The draft of this tab, and what lets go of it. */
  private draft: { id: string; release(): void } | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private writing: Promise<void> = Promise.resolve()
  private isClosed = false

  constructor(private readonly deps: CodeStoreDeps, base: PackageVersion) {
    this.newest = base
    this.snapshot = { base, changes: NOTHING, files: base.files, toDecide: DECIDED, brought: null, newer: null, saving: false, unanswered: null, refused: null, unreadable: [], saved: null, kept: [], keeps: true }
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly getSnapshot = (): CodeSnapshot => this.snapshot

  /** Reads what this browser kept of an earlier visit. */
  async open(): Promise<void> {
    this.isClosed = false
    try {
      const kept = await this.deps.keeper.list()
      if (!this.isClosed) this.set({ kept: this.notSaved(kept.filter(({ id, table }) => !table && id !== this.draft?.id)) })
    } catch {
      this.set({ keeps: false })
    }
  }

  /** Without the drafts that the newest version has already: the page went away before it heard that its last save had arrived. */
  private notSaved(kept: readonly KeptDraft[]): readonly KeptDraft[] {
    const { files } = this.newest
    const left = kept.filter(({ changes }) => changes.some(([path, text]) => (text ?? undefined) !== textOf(files, path)))
    for (const draft of kept) if (!left.includes(draft)) void this.deps.keeper.forget(draft.id).catch(() => undefined)
    return left
  }

  /** The page goes away. What is not saved is written before, and can be offered by another tab from then on. */
  close(): void {
    this.isClosed = true
    this.keepNow()
    const { draft } = this
    this.draft = null
    void this.writing.then(() => {
      draft?.release()
      if (this.isClosed) this.deps.keeper.close()
    })
  }

  /** The page has the newest version. Somebody who has changes stays on theirs. */
  follow(newest: PackageVersion): void {
    if (newest.version <= this.newest.version) return
    this.newest = newest
    const { changes, saving, unanswered, kept } = this.snapshot
    if (kept.length > 0) this.set({ kept: this.notSaved(kept) })
    if (changes.size === 0 && !saving && !(unanswered && this.deps.savesByItself)) this.set({ ...this.on(newest, NOTHING), unanswered: null })
    else this.set({ newer: newest.version })
  }

  /**
   * Another text for a file, a new file, or null to delete it. The text that the file has in the version takes the change away. `places`
   * are the ones in this text that are still to be decided.
   */
  change(path: string, text: string | null, places: readonly Undecided[] = []): void {
    const { base, changes, unreadable, toDecide } = this.snapshot
    const before = textOf(base.files, path)
    const next = new Map(changes)
    this.set({ saved: null, unreadable: unreadable.filter(({ file }) => file !== path) })
    if (text === before || (text === null && before === undefined)) next.delete(path)
    else next.set(path, text)
    const left = new Map(toDecide)
    if (places.length > 0) left.set(path, { kind: 'places', places })
    else if (text === null || left.get(path)?.kind === 'places') left.delete(path)
    this.changed(base, next, left)
  }

  /** The person takes the other one's answer about a whole file, or stays with theirs. */
  decide(path: string, takeTheirs: boolean): void {
    const { base, changes, toDecide } = this.snapshot
    const about = toDecide.get(path)
    if (about?.kind !== 'file') return
    const [next, left] = [new Map(changes), new Map(toDecide)]
    left.delete(path)
    if (takeTheirs) next.delete(path)
    this.changed(base, next, left)
  }

  /**
   * Puts the changes onto a newer version, the newest one that is known by default. What goes together is joined. Where both changed the
   * same, the person's own words stay and the place is one to decide.
   */
  async bringIn(version = this.newest.version): Promise<void> {
    const to = version > this.newest.version ? { version, files: await this.read(version) } : this.newest
    await this.finish()
    this.deps.flush?.()
    const { base, changes, toDecide } = this.snapshot
    if (to.version <= base.version || changes.size === 0) return
    this.put(changes, base, to, toDecide)
  }

  /** Puts changes that were made on `base` onto `to`. Without its files nobody knows what the change was: everything that is different is asked about. */
  private put(changes: Changes, base: { version: number; files: PackageFiles | null }, to: PackageVersion, toDecide: CodeSnapshot['toDecide']): void {
    const next = new Map<string, string | null>()
    const asked = new Map<string, ToDecide>()
    for (const [path, mine] of changes) {
      const [before, theirs] = [base.files === null ? undefined : textOf(base.files, path), textOf(to.files, path)]
      const open = toDecide.get(path)
      if (theirs === before) {
        next.set(path, mine)
        if (open) asked.set(path, open)
      } else if (theirs !== (mine ?? undefined)) {
        next.set(path, mine)
        if (mine === null || theirs === undefined || isNoText(mine) || isNoText(theirs)) asked.set(path, { kind: 'file', theirs: theirs ?? null })
        else {
          // What was still to decide is no change that could be joined: everything that is different is asked about
          const { text, places } = joinOrAsk(path, open ? undefined : before, theirs, mine)
          next.set(path, text)
          if (places.length > 0) asked.set(path, { kind: 'places', places })
        }
      }
    }
    this.set({ brought: { from: base.version, to: to.version }, unanswered: null })
    this.changed(to, new Map([...next].filter(([path, text]) => (text ?? undefined) !== textOf(to.files, path))), asked)
  }

  /** What a save sends: all changes, with the version that they were made on. */
  toSave(message: string, { named = false }: { named?: boolean } = {}): StudioSave {
    const { base, changes, files } = this.snapshot
    return {
      base: base.version, message, ...(named && message !== '' && { named }),
      files: [...changes].flatMap(([path, text]) => (text === null ? [] : [{ path, content: wordsOf(files.get(path)!) }])),
      deleted: [...changes].flatMap(([path, text]) => (text === null ? [path] : [])),
    }
  }

  /**
   * Makes a new version of all changes. `named`: a person wrote the message. `rest`: the message for what was changed after a save whose
   * answer never came, when that one is a version of its own. False: nothing was saved, and the snapshot says why.
   */
  async save(message: string, { named = false, rest = message }: { named?: boolean; rest?: string } = {}): Promise<boolean> {
    const { base, changes, files, saving, toDecide, unanswered } = this.snapshot
    if (saving || toDecide.size > 0) return false
    const body = this.toSave(message, { named })
    if (unanswered && !isSameChange(unanswered.body, body)) {
      const became = await this.finish()
      if (became === 'unknown') return false
      return this.snapshot.changes.size === 0 || this.save(became === 'saved' ? rest : message, { named })
    }
    if (changes.size === 0) return false
    const unreadable = [...changes].flatMap(([path, text]) => (text === null ? [] : unreadableBecause(path, files.get(path)!).slice(0, 1)))
    this.set({ unreadable, refused: null, saved: null })
    if (unreadable.length > 0) return false
    // The same key for the same save, so that a second press after a lost answer makes no second version
    const key = unanswered && JSON.stringify(unanswered.body) === JSON.stringify(body) ? unanswered.key : createIdempotencyKey()
    try {
      await this.send({ key, body, base, changes, files })
      return true
    } catch (error) {
      if (reasonOf(error) === 'same_place_changed') {
        const isIn = await this.bringIn((detailsOf(error) as StudioSaveConflict).currentVersion).then(() => this.snapshot.base.version > base.version, () => false)
        const { changes: left, toDecide: asked, base: now } = this.snapshot
        // The newest version may say the same as the person by now, or go together with it
        this.set({ saving: false, refused: isIn ? null : error, ...(isIn && left.size === 0 && { saved: { version: now.version, joined: false, nothingNew: true } }) })
        return isIn && asked.size === 0 && (left.size === 0 || this.save(message, { named }))
      }
      // The server sees more than the check above: a character that a database cannot keep
      const wrong = reasonOf(error) === 'files' ? (detailsOf(error).files as Unreadable[]) : []
      this.set({ saving: false, unreadable: wrong, refused: wrong.length > 0 ? null : error })
      return false
    }
  }

  /** Asks again what became of a save whose answer never came. `refused`: it made no version, and what it said is a change here as before. */
  private async finish(): Promise<'saved' | 'refused' | 'unknown'> {
    const { unanswered } = this.snapshot
    if (!unanswered) return 'refused'
    if (this.snapshot.saving) return 'unknown'
    this.set({ refused: null, saved: null })
    try {
      await this.send(unanswered)
      return 'saved'
    } catch (error) {
      const isKnown = isRefused(error)
      this.set({ saving: false, refused: isKnown ? null : error })
      return isKnown ? 'refused' : 'unknown'
    }
  }

  /** Sends a save, and puts what was written since onto the version that it made. */
  private async send(sent: SentSave): Promise<void> {
    const { key, body, base, changes, files } = sent
    const before = this.snapshot.unanswered
    // While the computer has no network at all nothing leaves it, so nobody has to ask what became of this one
    const staysHere = globalThis.navigator?.onLine === false && before?.key !== key
    this.set({ saving: true })
    const params = { orgId: this.deps.orgId, projectId: this.deps.projectId }
    try {
      const { version: { version }, joined, saved } = await this.deps.client.call('studio.versions.save', { params, body }, { idempotencyKey: key })
      // Nobody else saved in between, so the new version holds what stands here
      const isOwn = joined === null && version === base.version + (saved ? 1 : 0)
      const made: PackageVersion = { version, files: isOwn ? files : await this.read(version) }
      this.deps.flush?.()
      this.set({ saving: false, unanswered: null, brought: null, saved: { version, joined: joined !== null, nothingNew: !saved } })
      const { changes: now, toDecide } = this.snapshot
      if (now === changes) return this.changed(made, NOTHING)
      const further = this.since(base, changes, now, { version, files })
      if (isOwn || further.size === 0) this.changed(made, further, toDecide)
      // Written further while others saved too: what they wrote is joined with what was written since, and not with what the version has already
      else this.put(further, { version: base.version, files }, made, toDecide)
    } catch (error) {
      this.set({ unanswered: isRefused(error) ? null : staysHere ? before : sent })
      // A page that is opened again later asks for it too
      if (this.draft) this.timer ??= setTimeout(() => this.keepNow(), KEEP_AFTER_MS)
      throw error
    }
  }

  /** Goes on with a draft of an earlier visit, on the version that it was made on. When that one was put together with others, on the newest. */
  async goOnWith(draft: KeptDraft): Promise<void> {
    if (this.snapshot.changes.size > 0) return
    const known = [this.snapshot.base, this.newest].find(({ version }) => version === draft.base)
    const files = known?.files ?? (await this.read(draft.base).catch((error: unknown) => {
      if (reasonOf(error) !== 'put_together') throw error
      return null
    }))
    if (this.isClosed || this.snapshot.changes.size > 0) return
    this.release()
    this.draft = { id: draft.id, release: this.deps.keeper.hold(draft.id) }
    this.set({ kept: this.snapshot.kept.filter(({ id }) => id !== draft.id) })
    if (files === null) return this.put(new Map(draft.changes), { version: draft.base, files }, this.newest, DECIDED)
    const base: PackageVersion = known ?? { version: draft.base, files }
    if (draft.toDecide) this.set({ brought: { from: base.version, to: base.version } })
    // A text that is no change any more, because the version has it, falls away here
    this.changed(base, new Map(draft.changes.filter(([path, text]) => (text ?? undefined) !== textOf(base.files, path))), new Map(draft.toDecide))
    if (!draft.sent || draft.sent.body.base !== base.version) return
    const changes: Changes = new Map(draft.sent.changes)
    this.set({ unanswered: { key: draft.sent.key, body: draft.sent.body, base, changes, files: withChanges(base.files, changes) } })
  }

  async throwAway({ id }: KeptDraft): Promise<void> {
    this.set({ kept: this.snapshot.kept.filter((draft) => draft.id !== id) })
    await this.deps.keeper.forget(id).catch(() => undefined)
  }

  /** The person has read what the last save said. */
  seen(): void {
    this.set({ saved: null, refused: null, unreadable: [] })
  }

  /** Writes the copy of the changes now, for example because the tab may be closed at any moment. */
  keepNow(): void {
    if (this.timer === null) return
    clearTimeout(this.timer)
    this.timer = null
    const { base, changes, toDecide, unanswered } = this.snapshot
    const { keeper, now = serverNow } = this.deps
    const { draft } = this
    if (!draft) return
    const written = changes.size === 0 ? keeper.forget(draft.id) : keeper.keep({ id: draft.id, base: base.version, changes: [...changes], ...(toDecide.size > 0 && { toDecide: [...toDecide] }), ...(unanswered && { sent: { key: unanswered.key, body: unanswered.body, changes: [...unanswered.changes] } }), at: now() })
    this.writing = written.then(
      () => { if (!this.snapshot.keeps) this.set({ keeps: true }) },
      () => { if (this.snapshot.keeps) this.set({ keeps: false }) },
    )
  }

  /** `sent` is a version now, `made`. What the person wrote while it was on its way is a change of that version. */
  private since(base: PackageVersion, sent: Changes, now: Changes, made: PackageVersion): Changes {
    // Taken back meanwhile: the new version has the change, and the person wants the text from before it
    const tookBack = [...sent.keys()].filter((path) => !now.has(path)).map((path) => [path, textOf(base.files, path) ?? null] as const)
    return new Map([...now, ...tookBack].filter(([path, text]) => (text ?? undefined) !== textOf(made.files, path)))
  }

  private changed(base: PackageVersion, changes: Changes, toDecide = DECIDED): void {
    const left = [...toDecide].filter(([path]) => changes.has(path))
    this.set({ ...this.on(base, changes), toDecide: left.length > 0 ? new Map(left) : DECIDED, ...(changes.size === 0 && { brought: null }) })
    if (changes.size > 0 && !this.draft) {
      const id = crypto.randomUUID()
      this.draft = { id, release: this.deps.keeper.hold(id) }
    }
    if (this.draft) this.timer ??= setTimeout(() => this.keepNow(), KEEP_AFTER_MS)
    // Nothing is left to be offered again
    if (changes.size === 0) this.keepNow()
  }

  private on(base: PackageVersion, changes: Changes): Partial<CodeSnapshot> {
    if (base.version > this.newest.version) this.newest = base
    const { newest } = this
    // Nothing of their own holds the person on an older version
    const shown = changes.size === 0 ? newest : base
    return { base: shown, changes, files: withChanges(shown.files, changes, shown === this.snapshot.base ? this.snapshot : undefined), newer: newest.version > shown.version ? newest.version : null }
  }

  private release(): void {
    this.keepNow()
    this.draft?.release()
    this.draft = null
  }

  private async read(version: number): Promise<PackageFiles> {
    const { files } = await this.deps.client.call('studio.versions.package', { params: { orgId: this.deps.orgId, projectId: this.deps.projectId, version } })
    return new Map(files.map(({ path, content }) => [path, bytesOfWords(content)]))
  }

  private set(next: Partial<CodeSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...next }
    for (const listener of [...this.listeners]) listener()
  }
}

/**
 * A decision table while somebody edits it (STU-9): the draft with its undo and redo, and how it becomes a version while other people save
 * too.
 *
 * The version that the person works on stays the same while they have changes. When somebody else changed the same rows meanwhile, the server
 * refuses the save. Then both tables are joined here cell by cell, and the save goes on; where both wrote something else into one cell, the
 * person decides before anything is saved.
 *
 * What is not saved is kept in this browser, also when cells of it are not right yet (`code/kept-drafts.ts`).
 */
import { bytesOfWords } from '@nexgile/agent-spec/files'
import { createIdempotencyKey, type StudioSave, type StudioSaveConflict } from '@nexgile/platform-client'
import { renameInRule } from '@nexgile/agent-spec/edit'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { columnsOf, draftOf, hasNewNames, joinDrafts, newNames, readDraft, sidesOf, type BothChanged, type TableColumn, type TableDraft } from '@nexgile/agent-spec/tables'
import { serverNow } from '../../server-clock'
import { detailsOf, reasonOf } from '../../shell/errors'
import type { DraftKeeper, KeptDraft } from '../code/kept-drafts'
import type { StudioClient } from '../home-store'
import { isRefused } from '../once'
import { isSameDraft } from './edits'
import { isNew, pathOfRule, ruleIn, withTable, type RuleFile } from './rule-file'

/** A version of the project with this rule. */
export interface TableVersion extends RuleFile {
  version: number
}

export interface TableSnapshot {
  /** The version that the changes are made on. */
  base: TableVersion
  columns: readonly TableColumn[]
  draft: TableDraft
  isChanged: boolean
  canUndo: boolean
  canRedo: boolean
  /** The cells that somebody else changed too. */
  both: readonly BothChanged[]
  /** The changes of others that were put together with the person's: the version that brought them. */
  brought: number | null
  /** Columns and names that both changed. What the other person wrote holds there. */
  gaveWay: readonly string[]
  saving: boolean
  /** Why the last save was refused or did not arrive. "gone": the newest version has no such table. "taken": somebody else made a rule with the id of a new one. */
  refused: { error: unknown } | 'gone' | 'taken' | null
  saved: { version: number; joined: boolean } | null
  /** Drafts of an earlier visit, the newest first. */
  kept: readonly KeptDraft[]
  /** False: this browser keeps no copy of what is not saved. */
  keeps: boolean
}

/** A save as it went out: the table in it, and the version that it was made on. */
interface SentTable {
  key: string
  body: StudioSave
  base: TableVersion
  draft: TableDraft
  next: RuleFile
}

/** What this browser keeps of a table. */
export type KeptTable = Pick<KeptDraft, 'id' | 'base' | 'table'>

export interface TableStoreDeps {
  client: StudioClient
  orgId: string
  projectId: string
  keeper: DraftKeeper
  now?: () => number
}

const KEEP_AFTER_MS = 300
const MOST_STEPS = 200
/** Other people can save between two tries. */
const MOST_TRIES = 3

export class TableStore {
  private snapshot: TableSnapshot
  /** The draft that says the same as `base`, and the columns of `base`. */
  private clean: TableDraft
  private columns: readonly TableColumn[]
  private past: TableDraft[] = []
  private future: TableDraft[] = []
  /** Every name that a row of this table has had here. */
  private readonly ids = new Set<string>()
  private newest: TableVersion
  private readonly listeners = new Set<() => void>()
  private keeping: { id: string; release(): void } | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private writing: Promise<void> = Promise.resolve()
  /** A save whose answer never came, so that nobody knows whether it is a version by now. */
  private unanswered: SentTable | null = null
  private isClosed = false

  constructor(private readonly deps: TableStoreDeps, base: TableVersion) {
    this.newest = base
    this.clean = draftOf(base.rule)
    this.columns = columnsOf(base.rule)
    this.snapshot = { base, columns: this.columns, draft: this.clean, isChanged: false, canUndo: false, canRedo: false, both: [], brought: null, gaveWay: [], saving: false, refused: null, saved: null, kept: [], keeps: true }
    this.remember(this.clean)
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly getSnapshot = (): TableSnapshot => this.snapshot

  /** The names that a new row must not take. */
  get known(): ReadonlySet<string> {
    return this.ids
  }

  // --- Changes --------------------------------------------------------------------------------------------------------------------------

  change(draft: TableDraft): void {
    if (isSameDraft(draft, this.snapshot.draft)) return
    this.past = [...this.past, this.snapshot.draft].slice(-MOST_STEPS)
    this.future = []
    this.show(draft)
  }

  undo(): void {
    const before = this.past.at(-1)
    if (!before) return
    this.past = this.past.slice(0, -1)
    this.future = [this.snapshot.draft, ...this.future]
    this.show(before)
  }

  redo(): void {
    const [next, ...later] = this.future
    if (!next) return
    this.future = later
    this.past = [...this.past, this.snapshot.draft]
    this.show(next)
  }

  /** The person looked at a cell that both changed, and it is right as it is now. */
  settle(one: BothChanged): void {
    this.set({ both: this.snapshot.both.filter((other) => other !== one) })
  }

  /** The person has read what the last save said. */
  seen(): void {
    this.set({ saved: null, refused: null })
  }

  // --- Other people ---------------------------------------------------------------------------------------------------------------------

  /** The page has the newest version. Somebody who has changes stays on theirs, except when the table is the same in both. */
  follow(newest: TableVersion): void {
    if (newest.version <= this.newest.version) return
    this.newest = newest
    const { isChanged, saving, base } = this.snapshot
    if (saving) return
    if (!isChanged) {
      this.unanswered = null
      this.stand(newest, draftOf(newest.rule))
    }
    else if (newest.text === base.text) this.set({ base: newest })
  }

  // --- Saving ---------------------------------------------------------------------------------------------------------------------------

  /** Makes a new version with the words of the person. False: nothing was saved, because a cell is not right yet or for a reason that the snapshot says. */
  async save(message: string): Promise<boolean> {
    if (this.snapshot.saving || !this.snapshot.isChanged) return false
    this.set({ saving: true, refused: null, saved: null })
    try {
      for (let tries = 1; ; tries++) {
        const { base, draft, both, isChanged } = this.snapshot
        // What was sent before may be a version by now. This one would meet its own words there, so that one is asked for first
        if (this.unanswered && !isSameDraft(this.unanswered.draft, draft)) {
          if (await this.finish() && !this.snapshot.isChanged) return true
          continue
        }
        if (!isChanged) {
          // somebody else saved the very same before
          this.set({ saved: { version: base.version, joined: true } })
          return true
        }
        // only what is right goes out; the search for gaps and overlaps is not needed for that
        const table = both.length === 0 ? readDraft(base.rule, draft, { work: 0 }).table : null
        if (!table) return false
        // The server joins row by row and would not see that a row of somebody else has a column that has another name here, so this is done here
        if (draft.columns && !isNew(base)) {
          const newest = await this.newestNumber()
          if (newest > base.version) {
            if (await this.bringIn(newest)) continue
            return false
          }
        }
        const next = withTable(base, table, sidesOf(base.rule, draft), newNames(base.rule, draft).rows)
        try {
          const body = await this.bodyOf(base, draft, next, message)
          // The same key for the same save, so that a second press after a lost answer makes no second version
          const key = this.unanswered && JSON.stringify(this.unanswered.body) === JSON.stringify(body) ? this.unanswered.key : createIdempotencyKey()
          await this.send({ key, body, base, draft, next })
          return true
        } catch (error) {
          const reason = reasonOf(error)
          if ((reason !== 'same_place_changed' && reason !== 'put_together') || tries >= MOST_TRIES) throw error
          // The version of the table can be so old that it was put together with others. This page still has what it said
          const newest = reason === 'put_together' ? await this.newestNumber() : (detailsOf(error) as StudioSaveConflict).currentVersion
          if (!(await this.bringIn(newest))) return false
        }
      }
    } catch (error) {
      this.set({ refused: { error } })
      return false
    } finally {
      this.set({ saving: false })
      // somebody else may have saved while this one was on its way
      if (!this.snapshot.isChanged && this.newest.version > this.snapshot.base.version) this.stand(this.newest, draftOf(this.newest.rule))
    }
  }

  /** What a save sends, to save it somewhere else. Null: the table is not right yet. */
  async toSave(message: string): Promise<StudioSave | null> {
    const { base, draft, both } = this.snapshot
    const table = both.length === 0 ? readDraft(base.rule, draft, { work: 0 }).table : null
    return table && this.bodyOf(base, draft, withTable(base, table, sidesOf(base.rule, draft), newNames(base.rule, draft).rows), message)
  }

  private async bodyOf(base: TableVersion, sent: TableDraft, { rule, text }: RuleFile, message: string): Promise<StudioSave> {
    // Steps and tests that name a column or a row by the name it had
    const names = newNames(base.rule, sent)
    const others = !hasNewNames(names) ? [] : [...await renameInRule(await this.read(base.version), rule.id, names)]
    const files = [{ path: pathOfRule(rule.id), content: text }, ...others.flatMap(([path, { after }]) => (after === null ? [] : [{ path, content: after }]))]
    return { base: base.version, message, ...(message !== '' && { named: true }), files, deleted: [] }
  }

  /** Asks again what became of a save whose answer never came. False: it made no version. It throws while nobody knows. */
  private async finish(): Promise<boolean> {
    try {
      await this.send(this.unanswered!)
      return true
    } catch (error) {
      if (!isRefused(error)) throw error
      return false
    }
  }

  private async send(save: SentTable): Promise<void> {
    const { key, body, base, draft: sent, next: { rule, text } } = save
    const params = { orgId: this.deps.orgId, projectId: this.deps.projectId }
    const { version: { version }, joined } = await this.deps.client.call('studio.versions.save', { params, body }, { idempotencyKey: key }).catch((error: unknown) => {
      this.unanswered = isRefused(error) ? null : save
      if (this.keeping) this.timer ??= setTimeout(() => this.keepNow(), KEEP_AFTER_MS)
      throw error
    })
    // The server put it together with what somebody else saved, maybe in this very file: the version it made says how it reads now
    const made = joined === null ? { rule, text } : ruleIn(await this.read(version), rule.id)
    const now: TableVersion = { version, ...(made ?? { rule, text }) }
    this.unanswered = null
    this.set({ saved: { version, joined: joined !== null }, brought: null, gaveWay: [] })
    if (now.version > this.newest.version) this.newest = now
    const { draft } = this.snapshot
    if (draft === sent) return this.stand(now, draftOf(now.rule))
    // Written further meanwhile: that is a change of the version that was just made
    const further = joinDrafts({ columns: columnsOf(base.rule), draft: sent }, draft, { columns: columnsOf(now.rule), draft: draftOf(now.rule) })
    this.stand(now, further.draft, further.both)
    this.set({ gaveWay: further.gaveWay })
  }

  /** Puts the changes onto the version of somebody else. False: a person has to decide something first, or the table is gone. */
  private async bringIn(version: number): Promise<boolean> {
    const { base } = this.snapshot
    if (isNew(base)) {
      const isTaken = (await this.read(version)).has(pathOfRule(base.rule.id))
      this.set(isTaken ? { refused: 'taken' } : { base: { ...base, version } })
      return !isTaken
    }
    const theirs = version === this.newest.version ? this.newest : ruleIn(await this.read(version), this.snapshot.base.rule.id)
    if (!theirs) {
      this.set({ refused: 'gone' })
      return false
    }
    const newer: TableVersion = { version, rule: theirs.rule, text: theirs.text }
    if (version > this.newest.version) this.newest = newer
    // they changed another file
    if (newer.text === this.snapshot.base.text) this.set({ base: newer })
    else this.join(newer)
    return this.snapshot.both.length === 0
  }

  private join(newer: TableVersion, before = { columns: this.columns, draft: this.clean }): void {
    const joined = joinDrafts(before, this.snapshot.draft, { columns: columnsOf(newer.rule), draft: draftOf(newer.rule) })
    this.stand(newer, joined.draft, joined.both)
    this.set({ brought: newer.version, gaveWay: joined.gaveWay })
  }

  private async newestNumber(): Promise<number> {
    return (await this.deps.client.call('studio.projects.get', { params: { orgId: this.deps.orgId, projectId: this.deps.projectId } })).version
  }

  private async read(version: number): Promise<PackageFiles> {
    const { files } = await this.deps.client.call('studio.versions.package', { params: { orgId: this.deps.orgId, projectId: this.deps.projectId, version } })
    return new Map(files.map(({ path, content }) => [path, bytesOfWords(content)]))
  }

  // --- What this browser keeps ----------------------------------------------------------------------------------------------------------

  /** Reads what this browser kept of an earlier visit. `begun`: the person goes on with this one. */
  async open(begun?: KeptTable): Promise<void> {
    this.isClosed = false
    if (begun) this.goOnWith(begun)
    try {
      const kept = await this.deps.keeper.list()
      if (!this.isClosed) this.set({ kept: kept.filter(({ id, table }) => table?.rule === this.snapshot.base.rule.id && id !== this.keeping?.id) })
    } catch {
      this.set({ keeps: false })
    }
  }

  /** The page goes away. What is not saved is written before, and can be offered by another tab from then on. */
  close(): void {
    this.isClosed = true
    this.keepNow()
    const { keeping } = this
    this.keeping = null
    void this.writing.then(() => {
      keeping?.release()
      if (this.isClosed) this.deps.keeper.close()
    })
  }

  /** Hands a new table over to another id, because somebody else has a rule with this one now. Nothing of it is a change here any more. */
  handOver(rule: string): KeptTable {
    const { base, draft } = this.snapshot
    this.past = this.future = []
    this.show(this.clean)
    return { id: crypto.randomUUID(), base: this.newest.version, table: { rule, text: '', head: { ...base.rule, id: rule }, draft } }
  }

  /** Goes on with a draft of an earlier visit, together with what others saved since then. */
  goOnWith({ id, base: version, table }: KeptTable): void {
    if (this.snapshot.isChanged || !table) return
    const path = pathOfRule(table.rule)
    const before = table.head ? { rule: table.head, text: '' } : ruleIn(new Map([[path, new TextEncoder().encode(table.text)]]), table.rule)
    if (!before) return
    this.release()
    this.keeping = { id, release: this.deps.keeper.hold(id) }
    this.set({ kept: this.snapshot.kept.filter((draft) => draft.id !== id) })
    this.stand({ version, ...before }, table.draft)
    if (this.newest.version <= version) return
    if (this.newest.text === before.text) this.set({ base: this.newest })
    // The answer of its last save never came, and that one is a version: what was written since is a change of it
    else if (this.newest.text === table.sent?.text) this.join(this.newest, { columns: columnsOf(this.newest.rule), draft: table.sent.draft })
    else this.join(this.newest)
  }

  async throwAway({ id }: KeptDraft): Promise<void> {
    this.set({ kept: this.snapshot.kept.filter((draft) => draft.id !== id) })
    await this.deps.keeper.forget(id).catch(() => undefined)
  }

  /** Writes the copy of the changes now, for example because the tab may be closed at any moment. */
  keepNow(): void {
    if (this.timer === null) return
    clearTimeout(this.timer)
    this.timer = null
    if (!this.keeping) return
    const { isChanged, base, draft } = this.snapshot
    const { unanswered } = this
    const { keeper, now = serverNow } = this.deps
    const written = isChanged ? keeper.keep({ id: this.keeping.id, base: base.version, changes: [], table: { rule: base.rule.id, text: base.text, draft, ...(isNew(base) && { head: base.rule }), ...(unanswered && { sent: { text: unanswered.next.text, draft: unanswered.draft } }) }, at: now() }) : keeper.forget(this.keeping.id)
    this.writing = written.then(
      () => { if (!this.snapshot.keeps) this.set({ keeps: true }) },
      () => { if (this.snapshot.keeps) this.set({ keeps: false }) },
    )
  }

  private release(): void {
    this.keepNow()
    this.keeping?.release()
    this.keeping = null
  }

  // --- Inside ---------------------------------------------------------------------------------------------------------------------------

  /** Another version below the person's changes. The steps back would lead over the changes of others, so they end here. */
  private stand(base: TableVersion, draft: TableDraft, both: readonly BothChanged[] = []): void {
    const clean = draftOf(base.rule)
    const isOwn = isSameDraft(clean, this.snapshot.draft) && isSameDraft(clean, draft)
    if (!isOwn) this.past = this.future = []
    this.clean = clean
    this.columns = columnsOf(base.rule)
    this.set({ base, both })
    // the same rows as before are the same objects, so that nothing is drawn again
    this.show(isOwn ? this.snapshot.draft : draft)
  }

  private show(draft: TableDraft): void {
    this.remember(draft)
    const isChanged = !isSameDraft(draft, this.clean)
    this.set({ draft, columns: draft.columns ?? this.columns, isChanged, canUndo: this.past.length > 0, canRedo: this.future.length > 0, ...(isChanged && { saved: null }), ...(!isChanged && { both: [], brought: null, gaveWay: [] }) })
    if (isChanged && !this.keeping) {
      const id = crypto.randomUUID()
      this.keeping = { id, release: this.deps.keeper.hold(id) }
    }
    if (this.keeping) this.timer ??= setTimeout(() => this.keepNow(), KEEP_AFTER_MS)
    if (!isChanged) this.keepNow()
  }

  private remember({ rows, variants }: TableDraft): void {
    for (const { id } of rows) this.ids.add(id)
    for (const { rows: own } of variants?.of ?? []) for (const { id } of own) this.ids.add(id)
  }

  private set(next: Partial<TableSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...next }
    for (const listener of [...this.listeners]) listener()
  }
}

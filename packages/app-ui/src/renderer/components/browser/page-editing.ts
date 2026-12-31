/**
 * What the Browser panel knows of the changes by hand of one browser (SHW-5): the list that the browser's host keeps, the element that the panel is about,
 * and what the person changes meanwhile. The panel beside the page (`ElementEditor`) and the card in the chat (`PageEditsCard`) show the same.
 *
 * A change shows at once here and goes to the host after the one before it: a held arrow key makes one order at a time, with the newest value. The host
 * counts the list; when somebody else was faster, theirs comes first and what was changed here is put on top of it.
 */

import {
  editOf,
  isPageEditValue,
  pageOf,
  pathKey,
  shownValue,
  withPageEdit,
  type PageEdit,
  type PageEditLook,
  type PageEditPictures,
  type PageEdits,
  type PageEditStep,
  type PageEditToken,
  type PageEditWhat,
} from '@nexgile/shared/protocol'
import { gotNoAnswer } from '@/lib/kept-read'

/** The browser's channels, for one browser. */
export interface PageEditingApi {
  look(path: PageEditStep[] | null): Promise<PageEditLook | null>
  /** Without a list: how it is now. */
  list(rev?: number, edits?: PageEdit[]): Promise<PageEdits & { isLate?: true }>
  pictures(): Promise<PageEditPictures>
}

export interface PageEditingState {
  list: PageEdits
  /** The element that the panel is about; null when the panel is closed. */
  look: PageEditLook | null
  /** The host has not answered yet. */
  isBusy: boolean
  isSending: boolean
  /** The words of the last thing that did not work; `late`: somebody else changed the list too; `away`: no answer, and what was changed goes on later. */
  problem: { kind: 'failed'; text: string } | { kind: 'late' } | { kind: 'away' } | null
  /** What the panel's close took off the page: it can be shown again. */
  putAway: PageEdit[]
}

const EMPTY: PageEditingState = { list: { rev: 0, edits: [], states: {} }, look: null, isBusy: false, isSending: false, problem: null, putAway: [] }
const problemOf = (error: unknown): PageEditingState['problem'] => (gotNoAnswer(error) ? { kind: 'away' } : { kind: 'failed', text: error instanceof Error ? error.message : String(error) })
const saidOf = (edits: readonly PageEdit[]) => JSON.stringify(edits.map(edit => [edit.id, edit.to]))

export class PageEditing {
  private state: PageEditingState = EMPTY
  private readonly listeners = new Set<() => void>()
  /** The list as it should be, while the host still works on an older one. */
  private wanted: PageEdit[] | null = null
  /** What was changed here since the host answered last, to be put on top of somebody else's list. */
  private mine: ((edits: readonly PageEdit[]) => PageEdit[])[] = []
  private running: Promise<void> | null = null
  /** The lists that went out and got no answer: the host may have one of them all the same. */
  private readonly unanswered = new Set<string>()
  /** What the browser's state said last: the number of its list and its page. */
  private told = { rev: 0, page: '' }

  constructor(private readonly api: PageEditingApi, private readonly newId: () => string = () => crypto.randomUUID().slice(0, 8)) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  readonly now = (): PageEditingState => this.state

  private set(next: Partial<PageEditingState>): void {
    this.state = { ...this.state, ...next }
    for (const listener of [...this.listeners]) listener()
  }

  /** Reads the list again: another window changed it, or the page went on. */
  async refresh(): Promise<void> {
    if (this.running) return this.running
    if (this.wanted) return this.goOn()
    try {
      const list = await this.api.list()
      if (!this.running) this.set({ list, ...(this.state.problem?.kind === 'away' && { problem: null }) })
    } catch (error) {
      this.set({ problem: problemOf(error) })
    }
  }

  /** What got no answer is tried once more: the line is there again, or somebody presses. */
  async tryAgain(): Promise<void> {
    if (this.state.problem?.kind === 'away') await this.refresh()
  }

  /** The browser says that it has the list with this number and shows this page. */
  follow(rev: number, url: string): void {
    const page = pageOf(url)
    const isOther = page !== this.told.page
    this.told = { rev, page }
    // The element of the panel went with its page
    if (isOther && this.state.look && this.state.look.url !== page) this.set({ look: null })
    if (!this.running && (isOther || rev !== this.state.list.rev)) void this.refresh()
  }

  /** The panel is about this element now. */
  open(look: PageEditLook): void {
    this.set({ look, problem: null })
    void this.refresh()
  }

  /** The panel is about the element around this one now. */
  async openAround(): Promise<void> {
    const path = this.state.look?.around
    if (!path) return
    try {
      const look = await this.api.look(path)
      if (look && this.state.look?.around === path) this.set({ look, problem: null })
    } catch (error) {
      this.set({ problem: problemOf(error) })
    }
  }

  /** Closes the panel: the page is as the code draws it again. What was changed can be shown again until something else is changed. */
  async close(): Promise<void> {
    const { edits } = this.state.list
    this.set({ look: null, putAway: edits, problem: null })
    void this.api.look(null).catch(() => undefined)
    if (edits.length > 0) await this.change(() => [])
  }

  forget(): void {
    this.set({ putAway: [] })
  }

  async showAgain(): Promise<void> {
    const { putAway } = this.state
    this.set({ putAway: [] })
    await this.change(edits => putAway.reduce<PageEdit[]>((list, edit) => withPageEdit(list, edit), [...edits]))
  }

  private change(how: (edits: readonly PageEdit[]) => PageEdit[]): Promise<void> {
    const edits = how(this.wanted ?? this.state.list.edits)
    this.wanted = edits
    this.mine.push(how)
    this.set({ list: { ...this.state.list, edits } })
    return this.goOn()
  }

  private goOn(): Promise<void> {
    this.set({ isBusy: true, problem: null })
    return (this.running ??= this.run().finally(() => {
      this.running = null
      // Somebody else changed it right after us
      if (this.told.rev > this.state.list.rev) void this.refresh()
    }))
  }

  private async run(): Promise<void> {
    let isLate = false
    while (this.wanted) {
      const edits = this.wanted
      const mine = this.mine
      this.wanted = null
      this.mine = []
      try {
        const list = await this.api.list(this.state.list.rev, edits)
        const isOwn = this.unanswered.has(saidOf(list.edits))
        this.unanswered.clear()
        if (list.isLate) {
          // Theirs first, then what was changed here, before and since
          const again = [...mine, ...this.mine]
          this.mine = again
          this.wanted = again.reduce<PageEdit[]>((all, how) => how(all), list.edits)
          this.set({ list: { rev: list.rev, edits: this.wanted, states: list.states } })
          isLate ||= !isOwn
          continue
        }
        this.set({ list: this.wanted ? { ...list, edits: this.wanted } : list })
      } catch (error) {
        if (gotNoAnswer(error)) {
          // It stays as the person made it, and goes out again when the line is there
          this.unanswered.add(saidOf(edits))
          this.wanted ??= edits
          this.mine = [...mine, ...this.mine]
          this.set({ isBusy: false, problem: { kind: 'away' } })
          return
        }
        // Nothing of it is on the page: the list says again what is
        this.wanted = null
        this.mine = []
        const list = await this.api.list().catch(() => null)
        this.set({ ...(list && { list }), isBusy: false, problem: problemOf(error) })
        return
      }
    }
    this.set({ isBusy: false, ...(isLate && { problem: { kind: 'late' } }) })
  }

  /** The value of the element that the panel is about: what was changed, or what the code has. */
  valueOf(what: PageEditWhat): string | undefined {
    const { look, list } = this.state
    if (!look) return undefined
    const edit = editOf(list.edits, look.url, look.target.path, what)
    if (edit) return edit.to
    if (what === 'words') return look.words?.text
    if (what === 'order') return look.order && String(look.order.index)
    return look.values[what]
  }

  /** The name that the design system has for the value now. */
  tokenOf(what: PageEditWhat): string | undefined {
    const { look, list } = this.state
    if (!look || what === 'words' || what === 'order') return undefined
    const edit = editOf(list.edits, look.url, look.target.path, what)
    if (edit) return edit.toToken?.name
    return tokenFor(look, what, look.values[what] ?? '')?.name
  }

  /** Changes one thing of the element that the panel is about. */
  setValue(what: PageEditWhat, to: string, token?: PageEditToken): void {
    const { look } = this.state
    if (!look) return
    const from = what === 'words' ? look.words?.text : what === 'order' ? look.order && String(look.order.index) : look.values[what]
    if (from === undefined || (what !== 'words' && what !== 'order' && !isPageEditValue(to))) return
    const before = what === 'words' || what === 'order' ? undefined : tokenFor(look, what, from)
    // The name of the value that the code has: nothing was changed
    const value = token && before && token.name === before.name ? from : to
    const edit: PageEdit = {
      id: this.newId(), url: look.url, target: look.target, what, from, to: value,
      ...(before && { fromToken: before.name }),
      ...(token && { toToken: { name: token.name, ...(token.variable && { variable: token.variable }) } }),
    }
    void this.change(edits => withPageEdit(edits, edit))
    if (this.state.putAway.length > 0) this.set({ putAway: [] })
  }

  /** Takes back one change, or the last one. */
  takeBack(id?: string): PageEdit | undefined {
    const { edits } = this.state.list
    const edit = id === undefined ? edits.at(-1) : edits.find(one => one.id === id)
    if (edit) void this.change(all => all.filter(one => one.id !== edit.id))
    return edit
  }

  /** Whether something of the element that the panel is about was changed; Escape takes the newest of it back. */
  lastOfThis(): PageEdit | undefined {
    const { look, list } = this.state
    return look ? list.edits.findLast(edit => pageOf(edit.url) === look.url && pathKey(edit.target.path) === pathKey(look.target.path)) : undefined
  }

  /**
   * Gives the list with its pictures to `send`. Only after that went out is the page as the code draws it again and the list empty: when something fails,
   * everything is still there.
   */
  async send(send: (edits: PageEdit[], pictures: PageEditPictures) => Promise<void> | void): Promise<boolean> {
    if (this.state.isSending || this.state.list.edits.length === 0) return false
    this.set({ isSending: true, problem: null })
    try {
      await (this.wanted ? this.goOn() : this.running)
      if (this.state.problem) return false
      const { edits } = this.state.list
      const pictures = await this.api.pictures()
      await send(edits, pictures)
      this.set({ look: null, putAway: [] })
      void this.api.look(null).catch(() => undefined)
      const sent = new Set(edits.map(edit => edit.id))
      await this.change(all => all.filter(edit => !sent.has(edit.id)))
      return true
    } catch (error) {
      this.set({ problem: problemOf(error) })
      return false
    } finally {
      this.set({ isSending: false })
    }
  }
}

const KIND: Partial<Record<PageEditWhat, PageEditToken['kind']>> = {
  color: 'colour', 'background-color': 'colour', 'font-size': 'type', padding: 'spacing', margin: 'spacing', gap: 'spacing', width: 'spacing', 'border-radius': 'radius',
}
/** The names that fit a field. */
export const tokensFor = (look: PageEditLook, what: PageEditWhat): PageEditToken[] => {
  const kind = KIND[what]
  return kind ? look.tokens.filter(token => token.kind === kind) : []
}

/** The name for a value: one that the element's classes speak of, else one that the project chose, else the first. */
export function tokenFor(look: PageEditLook, what: PageEditWhat, value: string): PageEditToken | undefined {
  const same = tokensFor(look, what).filter(token => token.value.toLowerCase() === value.toLowerCase())
  if (same.length < 2) return same[0]
  const classes = (look.target.classes ?? '').split(/\s+/)
  return same.find(token => classes.some(name => name === token.name || name.endsWith(`-${token.name}`))) ?? same.find(token => !token.isScale) ?? same[0]
}

/** A change as the card says it: the value before and after, with the names where there are some. */
export function shownEdit(edit: PageEdit): { from: string; to: string } {
  return { from: edit.fromToken ?? shownValue(edit.what, edit.from), to: edit.toToken?.name ?? shownValue(edit.what, edit.to) }
}

const editings = new Map<string, PageEditing>()
/** The one of a browser: the panel and the card in the chat look at the same. */
export function pageEditingOf(instanceId: string, api: (instanceId: string) => PageEditingApi): PageEditing {
  const known = editings.get(instanceId)
  if (known) return known
  const made = new PageEditing(api(instanceId))
  editings.set(instanceId, made)
  return made
}
export const forgetPageEditing = (instanceId: string): void => { editings.delete(instanceId) }

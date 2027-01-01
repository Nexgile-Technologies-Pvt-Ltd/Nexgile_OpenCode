/**
 * DOC-3: every ```component, ```model and ```integration fence of every document in the editor shows as a card above its source. The
 * card says what the block says (`parseDesignBlock` of `@nexgile/spec-model/design-blocks`: a component's
 * responsibility, interfaces, dependencies and owner; a model's fields; what the sheet of an outside system answers, and
 * the questions it leaves open, DSI-3), read again 150 ms after the last keystroke;
 * a block that does not read shows its errors under the card, each with its line in the block. A name another block
 * of the project also defines (in any case: one of this document's, or one of the registry's other documents) shows a
 * warning on the card; the name links to the component's page. What a component depends on links to its page once the
 * project defines it, and a card says which components use it, as the registry last knew.
 *
 * The source stays the node's own text (the editor's `contentDOM`) and is always shown and editable: the card only
 * reads it, so the stored fence is what was typed, byte for byte (SPC-15), as Mermaid's preview does. The card is
 * built with `textContent` only: nothing of the block is read as markup.
 *
 * `BlockNames` is one editor's view of the names: its cards, and the registry's names of the project's other
 * documents, which the document page gives it (`DesignDocsHost`). `#` opens the picker only while it knows a name.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { EditorView, NodeView, ViewMutationRecord } from '@tiptap/pm/view'
import { DESIGN_BLOCK_LIMITS, PART_KINDS, designBlockKindOf, designBlockNameKey, integrationMissing, parseDesignBlock, type DesignBlockError, type DesignBlockKind, type DesignBlockParse, type IntegrationQuestion } from '@nexgile/spec-model/design-blocks'
import { formatNumber } from '../../format'
import { credentialsInSheet } from '@nexgile/shared/artifacts/secret-patterns'
import { blockSuggestionOf } from '@nexgile/spec-editor'
import { INTEGRATION_QUESTION_KEYS, integrationRows } from './integration-model'
import { BLOCK_ERROR_KEYS, BLOCK_KIND_KEYS, componentPlaceRows } from './links-model'

type Translate = (key: string, values?: Record<string, unknown>) => string

/** How long typing settles before the block is read again. */
export const DESIGN_BLOCK_PARSE_MS = 150

/** The room in the card of a block for what is known of its component and is not in the text (MAP-5). */
export interface CardRoom {
  /** Tells one card from another. */
  id: string
  /** The name of the component (`designBlockNameKey`). */
  key: string
  element: HTMLElement
}

/** One editor's names: its cards' and the registry's other documents' (see the file comment). */
export class BlockNames {
  readonly views = new Set<DesignBlockView>()
  private remote: ReadonlyMap<string, number> = new Map()
  private users: ReadonlyMap<string, readonly string[]> = new Map()
  private pathOfName: ((name: string) => string | null) | null = null
  private navigate: ((path: string) => void) | null = null
  private rooms: readonly CardRoom[] = []
  private readonly hearRooms = new Set<(rooms: readonly CardRoom[]) => void>()

  /** The registry's names of the project's other documents (keys, with how many blocks define each), and who uses each name. */
  setRemote(keys: ReadonlyMap<string, number>, users: ReadonlyMap<string, readonly string[]> = new Map()): void {
    this.remote = keys
    this.users = users
    this.refresh()
  }

  /** Where a name's page is, and how to go there (the document page's; none in a test). */
  setLinks(pathOf: ((name: string) => string | null) | null, navigate: ((path: string) => void) | null): void {
    this.pathOfName = pathOf
    this.navigate = navigate
    this.refresh()
  }

  pathOf(name: string): string | null {
    return this.pathOfName?.(name) ?? null
  }

  go(path: string): void {
    this.navigate?.(path)
  }

  /** Whether `#` has anything to offer: a name of the registry or of a card here. */
  hasNames(): boolean {
    if (this.remote.size > 0) return true
    for (const v of this.views) if (v.key) return true
    return false
  }

  /** How many blocks define the name: here and in the project's other documents. One that a suggestion takes out is none of them. */
  count(key: string): number {
    let here = 0
    for (const v of this.views) if (v.key === key && !v.isTakenOut) here++
    return here + (this.remote.get(key) ?? 0)
  }

  /** The components that depend on the name, as the registry last knew. */
  usersOf(key: string): readonly string[] {
    return this.users.get(key) ?? []
  }

  refresh(): void {
    for (const v of this.views) v.showNames()
    const rooms = [...this.views].flatMap((v) => (v.key === null ? [] : [{ id: v.id, key: v.key, element: v.room }]))
    if (rooms.length === this.rooms.length && rooms.every((r, i) => r.id === this.rooms[i]!.id && r.key === this.rooms[i]!.key)) return
    this.rooms = rooms
    for (const hear of this.hearRooms) hear(rooms)
  }

  /** Tells the rooms of the cards that read, now and whenever they are others. Returns how to stop. */
  onRooms(hear: (rooms: readonly CardRoom[]) => void): () => void {
    this.hearRooms.add(hear)
    hear(this.rooms)
    return () => void this.hearRooms.delete(hear)
  }
}

const names = new WeakMap<EditorView, BlockNames>()

/** The names of an editor (made the first time a card or the page asks). */
export function blockNamesOf(view: EditorView): BlockNames {
  let set = names.get(view)
  if (!set) {
    set = new BlockNames()
    names.set(view, set)
  }
  return set
}

export const isDesignBlockFence = (node: ProseMirrorNode): boolean => designBlockKindOf(String(node.attrs.info ?? '')) !== null

/**
 * The sentence of one error (an i18n key with its values): the place of a model's field, or of a thing an integration's
 * sheet says was found out, first when it is about one, and its line first when it has one.
 */
export function blockErrorText(error: DesignBlockError & { kind?: DesignBlockKind }, t: Translate): string {
  const max =
    error.code === 'tooLarge' ? DESIGN_BLOCK_LIMITS.sourceChars
    : error.code === 'tooLong' ? (error.max ?? DESIGN_BLOCK_LIMITS.textChars)
    : error.code === 'tooMany' ? (error.field === 'fields' ? DESIGN_BLOCK_LIMITS.fields : DESIGN_BLOCK_LIMITS.listItems)
    : DESIGN_BLOCK_LIMITS.nameChars
  const values = { field: error.field ?? '', message: (error.message ?? '').slice(0, 300), max: formatNumber(max), kinds: PART_KINDS.join(', ') }
  let text = t(BLOCK_ERROR_KEYS[error.code], values)
  if (error.index) text = t(error.kind === 'integration' ? 'specs.designDocs.blocks.inEntry' : 'specs.designDocs.blocks.inField', { index: error.index, text })
  return error.line ? t('specs.designDocs.blocks.atLine', { line: error.line, text }) : text
}

/** Whether a suggestion takes the block out: the one that it puts in its place stands beside it, often with the same name. */
export const isTakenOut = (node: ProseMirrorNode): boolean => blockSuggestionOf(node)?.kind === 'delete'

let made = 0

export class DesignBlockView implements NodeView {
  readonly id = `block-${++made}`
  /** What the page draws into the card (`CardRoom`). */
  readonly room: HTMLElement
  dom: HTMLElement
  contentDOM: HTMLElement
  /** The parsed name's key, or null (none, or not readable). */
  key: string | null = null
  /** A suggestion takes this block out (`isTakenOut`). */
  isTakenOut: boolean
  private name: string | null = null
  private readonly kind: DesignBlockKind
  private readonly card: HTMLElement
  private readonly title: HTMLElement
  private readonly warning: HTMLElement
  private readonly body: HTMLElement
  private readonly usedBy: HTMLElement
  private readonly errors: HTMLElement
  /** The rows of what the component depends on (their names become links once a block defines them). */
  private dependencies: HTMLElement[] = []
  private timer: ReturnType<typeof setTimeout> | null = null
  private readText: string | null = null

  constructor(
    private node: ProseMirrorNode,
    private readonly t: Translate,
    private readonly names: BlockNames,
  ) {
    this.kind = designBlockKindOf(String(node.attrs.info ?? '')) ?? 'component'
    this.dom = document.createElement('div')
    this.dom.className = 'spec-design-block'
    this.dom.setAttribute('data-design-block', this.kind)
    this.card = document.createElement('div')
    this.card.className = 'spec-design-block-card'
    this.card.setAttribute('role', 'group')
    this.card.contentEditable = 'false'
    const header = document.createElement('div')
    header.className = 'spec-design-block-header'
    const badge = document.createElement('span')
    badge.className = 'spec-design-block-kind'
    badge.textContent = t(BLOCK_KIND_KEYS[this.kind])
    this.title = document.createElement('span')
    this.title.className = 'spec-design-block-name'
    header.append(badge, this.title)
    this.warning = document.createElement('p')
    this.warning.className = 'spec-design-block-warning'
    this.warning.setAttribute('role', 'status')
    this.warning.hidden = true
    this.body = document.createElement('div')
    this.body.className = 'spec-design-block-body'
    this.usedBy = document.createElement('p')
    this.usedBy.className = 'spec-design-block-used-by'
    this.usedBy.setAttribute('data-design-block-used-by', '')
    this.room = document.createElement('div')
    this.room.className = 'spec-design-block-room'
    this.errors = document.createElement('ul')
    this.errors.className = 'spec-design-block-errors'
    this.errors.setAttribute('aria-live', 'polite')
    this.errors.setAttribute('data-design-block-errors', '')
    this.card.append(header, this.warning, this.room, this.body, this.usedBy, this.errors)
    const pre = document.createElement('pre')
    pre.setAttribute('data-type', 'spec-code')
    pre.setAttribute('data-info', String(node.attrs.info ?? ''))
    pre.className = 'spec-design-block-source'
    this.contentDOM = document.createElement('code')
    pre.append(this.contentDOM)
    this.dom.append(this.card, pre)
    this.isTakenOut = isTakenOut(node)
    names.views.add(this)
    this.read()
  }

  update(node: ProseMirrorNode): boolean {
    if (node.type !== this.node.type || designBlockKindOf(String(node.attrs.info ?? '')) !== this.kind) return false
    const changed = node.textContent !== this.node.textContent
    this.node = node
    const wasTakenOut = this.isTakenOut
    this.isTakenOut = isTakenOut(node)
    if (this.isTakenOut !== wasTakenOut) this.names.refresh()
    if (changed) {
      if (this.timer) clearTimeout(this.timer)
      this.timer = setTimeout(() => {
        this.timer = null
        this.read()
      }, DESIGN_BLOCK_PARSE_MS)
    }
    return true
  }

  /** Reads the block again and draws the card (the names of every card follow). */
  private read(): void {
    const text = this.node.textContent
    if (text === this.readText) return
    this.readText = text
    // the service reads no sheet that holds what looks like a key: the card says so at once
    const parsed = parseDesignBlock(this.kind, text, { secrets: credentialsInSheet })
    const name = parsed.ok ? parsed.block.name : parsed.name
    this.name = name && name.length > 0 ? name : null
    this.key = parsed.ok ? designBlockNameKey(parsed.block.name) : null
    this.drawBody(parsed)
    this.drawErrors(parsed)
    this.dom.setAttribute('data-design-block-state', parsed.ok ? 'ok' : 'error')
    this.card.setAttribute('aria-label', this.t('specs.designDocs.blocks.cardLabel', { kind: this.t(BLOCK_KIND_KEYS[this.kind]), name: this.name ?? this.t('specs.designDocs.blocks.noName') }))
    this.names.refresh()
  }

  /** A name as a link to its page, or as text where the page is not known. */
  private nameLink(name: string, attribute: string): HTMLElement | Text {
    const path = this.names.pathOf(name)
    if (!path) return document.createTextNode(name)
    const a = document.createElement('a')
    a.href = path
    a.textContent = name
    a.setAttribute(attribute, '')
    a.addEventListener('click', event => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      event.preventDefault()
      this.names.go(path)
    })
    return a
  }

  /**
   * What the names of the project say of this card: its own name (a link to its page when it reads and the page is
   * known), the warning of a name defined twice, what it depends on (a link where a block defines it) and who uses it.
   */
  showNames(): void {
    this.title.replaceChildren(this.key && this.name ? this.nameLink(this.name, 'data-design-block-link') : document.createTextNode(this.name ?? this.t('specs.designDocs.blocks.noName')))
    for (const li of this.dependencies) {
      const name = li.dataset.designBlockDependsOn!
      const word = li.dataset.designBlockDependsFor
      li.replaceChildren(this.names.count(designBlockNameKey(name)) > 0 ? this.nameLink(name, 'data-design-block-dependency') : document.createTextNode(name), ...(word === undefined ? [] : [document.createTextNode(`: ${word}`)]))
    }
    const users = this.key === null ? [] : this.names.usersOf(this.key)
    this.usedBy.hidden = users.length === 0
    this.usedBy.replaceChildren(
      ...(users.length === 0 ? [] : [document.createTextNode(`${this.t('specs.designDocs.blocks.usedBy')}: `), ...users.flatMap((name, i) => [...(i > 0 ? [document.createTextNode(', ')] : []), this.nameLink(name, 'data-design-block-user')])]),
    )
    const duplicate = this.key !== null && !this.isTakenOut && this.names.count(this.key) > 1
    this.warning.hidden = !duplicate
    this.warning.textContent = duplicate ? this.t('specs.designDocs.blocks.duplicate', { name: this.name ?? '' }) : ''
    if (duplicate) this.dom.setAttribute('data-design-block-duplicate', '')
    else this.dom.removeAttribute('data-design-block-duplicate')
  }

  private drawBody(parsed: DesignBlockParse): void {
    this.dependencies = []
    if (!parsed.ok) return this.body.replaceChildren()
    const block = parsed.block
    const rows: HTMLElement[] = []
    const item = (labelKey: string, value: string | string[], href: string | null = null) => {
      if (Array.isArray(value) ? value.length === 0 : !value) return
      const dt = document.createElement('dt')
      dt.textContent = this.t(labelKey)
      const dd = document.createElement('dd')
      if (Array.isArray(value)) {
        const ul = document.createElement('ul')
        for (const v of value) {
          const li = document.createElement('li')
          li.textContent = v
          ul.append(li)
        }
        dd.append(ul)
      } else if (href) {
        const a = document.createElement('a')
        a.href = href
        a.target = '_blank'
        a.rel = 'noopener noreferrer'
        a.textContent = value
        dd.append(a)
      } else dd.textContent = value
      rows.push(dt, dd)
      return dd
    }
    if (block.kind === 'component') {
      for (const row of componentPlaceRows(block, this.t)) item(row.labelKey, row.value)
      item('specs.designDocs.blocks.responsibility', block.responsibility ?? '')
      item('specs.designDocs.blocks.interfaces', block.interfaces)
      const dependsOn = item('specs.designDocs.blocks.dependsOn', block.dependsOn)
      this.dependencies = [...(dependsOn?.querySelectorAll('li') ?? [])]
      this.dependencies.forEach((li, i) => {
        li.dataset.designBlockDependsOn = block.dependsOn[i]!
        const word = block.dependsFor?.find(d => d.on === block.dependsOn[i])?.word
        if (word !== undefined) li.dataset.designBlockDependsFor = word
      })
      item('specs.designDocs.blocks.code', block.code ?? [])
      item('specs.designDocs.blocks.owner', block.owner ?? '')
      const dl = document.createElement('dl')
      dl.append(...rows)
      return this.body.replaceChildren(...(rows.length ? [dl] : []))
    }
    if (block.kind === 'integration') {
      for (const row of integrationRows(block, this.t)) item(row.labelKey, row.value, row.href)
      const dl = document.createElement('dl')
      dl.append(...rows)
      return this.body.replaceChildren(...(rows.length ? [dl] : []), ...this.openQuestions(integrationMissing(block)))
    }
    if (block.fields.length === 0) return this.body.replaceChildren()
    const table = document.createElement('table')
    const head = document.createElement('tr')
    for (const key of ['specs.designDocs.blocks.field', 'specs.designDocs.blocks.type', 'specs.designDocs.blocks.note']) {
      const th = document.createElement('th')
      th.scope = 'col'
      th.textContent = this.t(key)
      head.append(th)
    }
    const thead = document.createElement('thead')
    thead.append(head)
    const tbody = document.createElement('tbody')
    for (const f of block.fields) {
      const tr = document.createElement('tr')
      for (const v of [f.name, f.type, f.note ?? '']) {
        const td = document.createElement('td')
        td.textContent = v
        tr.append(td)
      }
      tbody.append(tr)
    }
    table.append(thead, tbody)
    this.body.replaceChildren(table)
  }

  /** What the sheet of an outside system does not answer yet: each question, after the key that answers it. */
  private openQuestions(missing: readonly IntegrationQuestion[]): HTMLElement[] {
    if (missing.length === 0) return []
    const heading = document.createElement('p')
    heading.className = 'spec-design-block-open'
    heading.textContent = this.t('specs.designDocs.integration.open')
    const list = document.createElement('ul')
    list.className = 'spec-design-block-questions'
    list.append(
      ...missing.map(key => {
        const li = document.createElement('li')
        const code = document.createElement('code')
        code.textContent = key
        li.append(code, ` ${this.t(INTEGRATION_QUESTION_KEYS[key])}`)
        li.setAttribute('data-design-block-question', key)
        return li
      }),
    )
    return [heading, list]
  }

  private drawErrors(parsed: DesignBlockParse): void {
    if (parsed.ok) return this.errors.replaceChildren()
    this.errors.replaceChildren(
      ...parsed.errors.slice(0, 20).map(e => {
        const li = document.createElement('li')
        li.textContent = blockErrorText({ ...e, kind: this.kind }, this.t)
        li.setAttribute('data-design-block-error', e.code)
        return li
      }),
    )
  }

  /** Only the source (the `contentDOM`) is the document's: the card, and the attributes set on the block, are not. */
  ignoreMutation(mutation: ViewMutationRecord): boolean {
    if (mutation.type === 'selection') return false
    return !this.contentDOM.contains(mutation.target as Node)
  }

  stopEvent(event: Event): boolean {
    return event.target instanceof Node && this.card.contains(event.target)
  }

  destroy(): void {
    if (this.timer) clearTimeout(this.timer)
    this.names.views.delete(this)
    this.names.refresh()
  }
}

export function createDesignBlockView(node: ProseMirrorNode, view: EditorView, t: Translate): DesignBlockView {
  return new DesignBlockView(node, t, blockNamesOf(view))
}

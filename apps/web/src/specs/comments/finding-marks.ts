/**
 * RVW-2: the open findings in the text of the editor. A criterion, a paragraph, a heading or the text of a cell with a
 * finding has the quiet background of its worst kind, and a chip with the word for each finding at the end of its first line; the exact
 * words are underlined with dots, when they are not all of it. In a block of code only the lines that the finding is on are marked, with the chip behind
 * them, because one block can hold a whole contract.
 *
 * A chip is a button that opens the finding. It stands first in its line for who listens, so a screen reader says "Contradicts,
 * 1 of 2" before the text. Marks are decorations: the document, its text and its Markdown stay as they are, and a copied passage does not
 * hold them.
 *
 * SOU-2: a flag that an agent raised with the page says under its line what the other place has, with **Decide**. On a page with many of them
 * (`FLAG_ROWS_MOST`), and in the cell of a table, only the chips stand at the margin, one for each kind of a line.
 *
 * DPH-5: an open question has a place of its own there, into which the page draws it (`OpenQuestions.tsx`). One at the end of a requirement stands under
 * all of it, at its width, and says nothing against its last line.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Decoration } from '@tiptap/pm/view'
import type { FindingKind } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { KIND_LOOK } from '../components/KindChip'
import { kindIcon } from '../components/kind-icons'
import { langOf } from '../text-lang'
import { isFlagged, isOpenQuestion, saysOf, type Flagged } from './flags'
import { heaviestFirst, inOrder, isDecided, type Finding } from './kinds'
import type { Translate } from './model'
import type { QuestionHosts } from './question-hosts'

export interface PlacedFinding {
  finding: Finding
  from: number
  to: number
  /** Which one of its kind it is in the document, and how many of the kind there are. */
  n: number
  of: number
}

/** What a chip says to a screen reader: the word that it shows first. */
export const chipLabel = (kind: FindingKind, n: number, of: number, t: Translate, decided = false): string => t('specs.comments.kinds.mark', { kind: chipWord(kind, decided, t), n: formatNumber(n), of })
/** The word on a chip: "Differs", and "Differs, decided" once a person said which side is right. */
const chipWord = (kind: FindingKind, decided: boolean, t: Translate): string => {
  const word = t(KIND_LOOK[kind].word)
  return decided ? t('specs.comments.kinds.decidedMark', { mark: word }) : word
}

/** A piece of the text that is marked as one: a block of text, or some lines of a block of code. */
interface Piece {
  /** The node to colour; null for lines of code. */
  node: { from: number; to: number } | null
  /** Where the text of the piece starts and ends. */
  from: number
  to: number
  /** Where its chips stand: before the text of a block, behind the first line of code. */
  chips: number
}

function piecesOf(doc: ProseMirrorNode, from: number, to: number): Piece[] {
  const pieces: Piece[] = []
  doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isTextblock) return !node.isAtom
    const start = pos + 1
    if (!node.type.spec.code) pieces.push({ node: { from: pos, to: pos + node.nodeSize }, from: start, to: start + node.content.size, chips: start })
    else {
      // an offset in the text of a block of code is one in its content: it holds nothing but text
      const text = node.textContent
      const endOfLine = (at: number) => (text.includes('\n', at) ? text.indexOf('\n', at) : text.length)
      const first = Math.max(from - start, 0)
      const last = Math.min(to - start, text.length)
      const line = first === 0 ? 0 : text.lastIndexOf('\n', first - 1) + 1
      pieces.push({ node: null, from: start + line, to: start + endOfLine(Math.max(first, last - 1)), chips: start + endOfLine(first) })
    }
    return false
  })
  return pieces
}

/** SOU-2: how the flags are shown. */
export interface FlagLook {
  hasRows: boolean
  mayDecide: boolean
  /** Where the page draws the open questions; without it they are rows as the others. */
  questions?: Pick<QuestionHosts, 'show' | 'hide'> | undefined
}

type PlacedFlag = PlacedFinding & { finding: Flagged }
const isPlacedFlag = (placed: PlacedFinding): placed is PlacedFlag => isFlagged(placed.finding)

/** A row takes the width of the text, which a cell does not have. */
function isInCell(doc: ProseMirrorNode, at: number): boolean {
  const place = doc.resolve(at)
  return Array.from({ length: place.depth }, (_, i) => place.node(i + 1)).some((node) => node.type.spec.tableRole !== undefined)
}

/** Where a question about the line `block` stands: under the whole list or passage that it is the last line of, else under the line. */
function underPassage(doc: ProseMirrorNode, block: { from: number; to: number }): { at: number; isLast: boolean } {
  const place = doc.resolve(block.from)
  if (place.depth === 0) return { at: block.to, isLast: true }
  const end = place.after(1)
  let isLast = true
  doc.nodesBetween(block.to, end, (node, pos) => {
    if (node.isTextblock && pos >= block.to) isLast = false
    return isLast
  })
  return isLast ? { at: end, isLast } : { at: block.to, isLast }
}

function questionPlace(id: string, questions: Pick<QuestionHosts, 'show' | 'hide'>): HTMLElement {
  const host = document.createElement('div')
  host.className = 'spec-open-question'
  host.contentEditable = 'false'
  host.dataset.openQuestion = id
  questions.show(id, host)
  return host
}

/** The marks of `findings`; `active` is the open one. */
export function findingDecorations(doc: ProseMirrorNode, findings: readonly PlacedFinding[], active: string | null, t: Translate, onOpen: (id: string) => void, look: FlagLook = { hasRows: false, mayDecide: false }): Decoration[] {
  const decorations: Decoration[] = []
  const pieces = new Map<string, { piece: Piece; kinds: FindingKind[]; chips: PlacedFinding[] }>()
  const { questions } = look
  for (const placed of findings) {
    const { finding, from, to } = placed
    const touched = piecesOf(doc, from, to)
    const block = touched[0]?.node
    if (questions && look.hasRows && block && isPlacedFlag(placed) && isOpenQuestion(placed.finding) && !isInCell(doc, block.from)) {
      const { at, isLast } = underPassage(doc, block)
      const { id } = finding
      decorations.push(
        Decoration.widget(at, () => questionPlace(id, questions), { side: -1, key: `open-question:${id}`, ignoreSelection: true, stopEvent: () => true, destroy: (node) => questions.hide(id, node as HTMLElement) }),
        Decoration.inline(from, to, { class: finding.id === active ? 'spec-question-words spec-finding-active' : 'spec-question-words', 'data-finding-kind': finding.kind, 'data-comment-thread': id }),
      )
      // what is asked about the whole requirement does not mark its last line
      if (!isLast) for (const piece of touched) if (piece.node) decorations.push(Decoration.node(piece.node.from, piece.node.to, { class: 'spec-finding-block', 'data-finding-worst': finding.kind }))
      continue
    }
    touched.forEach((piece, i) => {
      const key = `${piece.from}-${piece.to}`
      const at = pieces.get(key) ?? { piece, kinds: [], chips: [] }
      at.kinds.push(finding.kind)
      // the chip stands once, where the finding begins
      if (i === 0) at.chips.push(placed)
      pieces.set(key, at)
    })
    const isAll = touched.every((piece) => from <= piece.from && to >= piece.to)
    decorations.push(
      Decoration.inline(from, to, {
        class: `spec-finding-words${isAll ? '' : ' spec-finding-part'}${finding.id === active ? ' spec-finding-active' : ''}`,
        'data-finding-kind': finding.kind,
        'data-comment-thread': finding.id,
      }),
    )
  }
  const positions = new Map(findings.map((f) => [f.finding.id, f.from]))
  for (const { piece, kinds, chips } of pieces.values()) {
    const attributes = { class: piece.node ? 'spec-finding-block' : 'spec-finding-lines', 'data-finding-worst': heaviestFirst(kinds)[0]! }
    if (piece.node) decorations.push(Decoration.node(piece.node.from, piece.node.to, attributes))
    else if (piece.from < piece.to) decorations.push(Decoration.inline(piece.from, piece.to, attributes))
    if (chips.length === 0) continue
    const byId = new Map(chips.map((chip) => [chip.finding.id, chip]))
    const inTurn = inOrder(chips.map((chip) => chip.finding), positions, 'weight').map((finding) => byId.get(finding.id)!)
    const rows = look.hasRows && piece.node && !isInCell(doc, piece.node.from) ? inTurn.filter(isPlacedFlag) : []
    if (piece.node && rows.length > 0)
      decorations.push(
        Decoration.widget(piece.node.to, () => rowsElement(rows, active, t, onOpen, look.mayDecide), {
          side: -1,
          key: `flag-rows:${look.mayDecide}:${rows.map((row) => `${row.finding.id}/${row.finding.kind}/${row.finding.updatedAt}/${row.finding.suggestion?.status}/${row.n}/${row.of}/${row.finding.id === active}`).join(',')}`,
          ignoreSelection: true,
          stopEvent: () => true,
        }),
      )
    const shown = foldedByKind(inTurn.filter((chip) => !rows.some((row) => row === chip)), active)
    if (shown.length === 0) continue
    decorations.push(
      Decoration.widget(piece.chips, () => chipsElement(shown, active, t, onOpen), {
        side: piece.node ? -1 : 1,
        key: `finding-chips:${shown.map((chip) => `${chip.finding.id}/${chip.finding.kind}/${isDecided(chip.finding)}/${chip.n}/${chip.of}/${chip.finding.id === active}/${chip.others.join('+')}`).join(',')}`,
        ignoreSelection: true,
        stopEvent: () => true,
      }),
    )
  }
  return decorations
}

/** A chip that stands for several flags of a kind; `others` are those behind it, in their order. */
interface Chip extends PlacedFinding {
  others: readonly string[]
}

/** The flags of one kind in one line share a chip, which opens them one after the other; every other finding has its own. */
function foldedByKind(chips: readonly PlacedFinding[], active: string | null): Chip[] {
  const shown: Chip[] = []
  for (const chip of chips) {
    const same = isPlacedFlag(chip) ? chips.filter((one) => isPlacedFlag(one) && one.finding.kind === chip.finding.kind) : [chip]
    if (same[0] !== chip) continue
    const at = Math.max(0, same.findIndex((one) => one.finding.id === active))
    shown.push({ ...same[at]!, others: [...same.slice(at + 1), ...same.slice(0, at)].map((one) => one.finding.id) })
  }
  return shown
}

/** The flags of one line under it: the kind, what the other place says, and the button that opens the answers. */
function rowsElement(rows: readonly PlacedFlag[], active: string | null, t: Translate, onOpen: (id: string) => void, mayDecide: boolean): HTMLElement {
  const list = document.createElement('div')
  list.className = 'spec-flags'
  list.contentEditable = 'false'
  for (const { finding, n, of } of rows) {
    const name = chipLabel(finding.kind, n, of, t)
    const row = document.createElement('div')
    row.className = `spec-flag${finding.id === active ? ' spec-flag-active' : ''}`
    row.dataset.flagRow = finding.id
    row.dataset.findingKind = finding.kind
    row.setAttribute('role', 'group')
    row.setAttribute('aria-label', name)
    const chip = document.createElement('span')
    chip.className = 'spec-finding-chip spec-flag-kind'
    const word = document.createElement('span')
    word.textContent = t(KIND_LOOK[finding.kind].word)
    chip.append(kindIcon(finding.kind), word)
    const says = document.createElement('span')
    says.className = 'spec-flag-says'
    says.dir = 'auto'
    says.textContent = saysOf(finding)
    const lang = langOf(says.textContent)
    if (lang) says.lang = lang
    const button = document.createElement('button')
    button.type = 'button'
    const isToDecide = mayDecide && finding.suggestion?.status !== 'pending'
    button.className = isToDecide ? 'spec-flag-decide' : 'spec-flag-decide spec-flag-show'
    button.textContent = t(isToDecide ? 'specs.comments.flags.decide' : 'specs.comments.flags.show')
    button.dataset.findingChip = finding.id
    button.setAttribute('aria-label', t('specs.comments.kinds.of', { action: button.textContent, name }))
    button.setAttribute('aria-pressed', finding.id === active ? 'true' : 'false')
    opens(button, () => onOpen(finding.id))
    row.append(chip, says, button)
    list.append(row)
  }
  return list
}

/** A press keeps the caret where it was. */
function opens(button: HTMLButtonElement, open: () => void): void {
  button.addEventListener('mousedown', (event) => event.preventDefault())
  button.addEventListener('click', (event) => {
    event.preventDefault()
    open()
  })
}

function chipsElement(chips: readonly Chip[], active: string | null, t: Translate, onOpen: (id: string) => void): HTMLElement {
  const group = document.createElement('span')
  group.className = 'spec-finding-chips'
  group.contentEditable = 'false'
  for (const { finding, n, of, others } of chips) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'spec-finding-chip'
    button.dataset.findingChip = finding.id
    button.dataset.findingKind = finding.kind
    const decided = isDecided(finding)
    const count = others.length + 1
    const label = count > 1 ? t(KIND_LOOK[finding.kind].count, { count }) : chipLabel(finding.kind, n, of, t, decided)
    if (count > 1) button.dataset.flagsFolded = String(count)
    if (decided) button.dataset.findingDecided = ''
    button.setAttribute('aria-label', label)
    button.setAttribute('aria-pressed', finding.id === active ? 'true' : 'false')
    button.title = label
    const word = document.createElement('span')
    word.textContent = count > 1 ? label : chipWord(finding.kind, decided, t)
    button.append(kindIcon(finding.kind), word)
    // the next press opens the one after it
    opens(button, () => onOpen(finding.id === active && others[0] ? others[0] : finding.id))
    group.append(button)
  }
  return group
}

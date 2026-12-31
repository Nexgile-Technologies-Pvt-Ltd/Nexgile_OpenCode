/**
 * DGN-5: the first words of a design that has no page yet. They are typed in a plain field, and the first of them makes the page
 * (`specs.featureDesigns.begin`). While its editor opens, the person goes on typing; then what the page does not have yet goes into it.
 *
 * - The words are kept with this tab until they are in the page: a reload, a sign-in that ended and a connection that is away lose none.
 * - What the page has already is found again by its words, so nothing stands there twice, also when the answer that made the page was lost.
 * - When somebody else began the page a moment before, the words come after theirs, and nothing of theirs changes.
 */
import type { Editor } from '@tiptap/core'
import type { Node as TextNode } from '@tiptap/pm/model'
import { TextSelection } from '@tiptap/pm/state'
import { KEPT_TYPING_PREFIX } from '../../security/clear-browser-data'
import { steadyStorage, type WordStorage } from '../../shell/steady-storage'

export interface FirstWords {
  text: string
  /** What was sent to make the page, the same with each try; null before that. */
  sent: string | null
}

/** `owner`: a person in an organisation. */
const keyOf = (owner: string, featureId: string): string => `${KEPT_TYPING_PREFIX}${owner}.design.${featureId}`

export function keepFirstWords(owner: string, featureId: string, words: FirstWords | null, storage: WordStorage = steadyStorage('session')): void {
  if (words && words.text.trim() !== '') storage.setItem(keyOf(owner, featureId), JSON.stringify(words))
  else storage.removeItem(keyOf(owner, featureId))
}

export function firstWordsOf(owner: string, featureId: string, storage: WordStorage = steadyStorage('session')): FirstWords | null {
  try {
    const kept = JSON.parse(storage.getItem(keyOf(owner, featureId)) ?? 'null') as Partial<FirstWords> | null
    if (typeof kept?.text !== 'string' || kept.text.trim() === '') return null
    return { text: kept.text, sent: typeof kept.sent === 'string' ? kept.sent : null }
  } catch {
    return null
  }
}

let asked: string | null = null
/** Somebody pressed **Write it myself** on the page of the feature: the page of its design opens with the field. */
export const askFirstWords = (featureId: string | null): void => void (asked = featureId)
export const areFirstWordsAsked = (featureId: string): boolean => asked === featureId

/** Whether what is typed ends a word, so that the page can be made: a pause does the same (`PAUSE_MS`). */
export const endsWord = (text: string): boolean => /\S\s$/.test(text)
export const PAUSE_MS = 600

/** The paragraphs that a text becomes, as the server makes them: one for each line that holds something. */
export const linesOf = (text: string): string[] => text.split(/\r\n?|\n/).map((line) => line.trim()).filter((line) => line !== '')

/** The paragraphs with the caret in them: its line keeps the space that somebody has just typed, and an empty last line is a paragraph too. */
export function linesWithCaret(text: string, caret: number): { lines: string[]; at: { line: number; offset: number } } {
  const lines: string[] = []
  let at: { line: number; offset: number } | null = null
  let start = 0
  for (const raw of text.split('\n')) {
    const isHere = caret >= start && caret <= start + raw.length
    const indent = raw.length - raw.trimStart().length
    const line = isHere ? raw.slice(indent) : raw.trim()
    if (isHere) at = { line: lines.length, offset: Math.max(0, Math.min(line.length, caret - start - indent)) }
    if (line !== '' || isHere) lines.push(line)
    start += raw.length + 1
  }
  return { lines, at: at ?? { line: Math.max(0, lines.length - 1), offset: lines.at(-1)?.length ?? 0 } }
}

interface Block {
  node: TextNode
  from: number
}
/** The blocks of the first section, and where it ends; of a text without sections, all of it. */
function firstSection(doc: TextNode): { blocks: Block[]; end: number } {
  const all: Block[] = []
  doc.forEach((node, from) => all.push({ node, from }))
  const isHead = ({ node }: Block) => node.type.name === 'heading' && node.attrs.level === 2
  const first = all.findIndex(isHead)
  const next = all.findIndex((block, i) => i > first && block.node.type.name === 'heading' && Number(block.node.attrs.level) <= 2)
  const blocks = first < 0 ? all : all.slice(first + 1, next < 0 ? undefined : next)
  return { blocks, end: first >= 0 && next >= 0 ? all[next]!.from : doc.content.size }
}
const isParagraph = ({ node }: Block) => node.type.name === 'paragraph'

/** Which of these paragraphs are the lines that were sent, one after another; -1: none, or somebody changed them. */
export function sentAt(paragraphs: readonly (string | null)[], sent: readonly string[]): number {
  if (sent.length === 0) return -1
  for (let i = 0; i + sent.length <= paragraphs.length; i++) if (sent.every((line, k) => paragraphs[i + k]?.trim() === line)) return i
  return -1
}

/** Puts the words into the open page and the caret where it was in the field. */
export function putFirstWords(editor: Editor, { text, sent }: FirstWords, caret: number): void {
  const { state } = editor
  const { blocks, end } = firstSection(state.doc)
  const { lines, at } = linesWithCaret(text, caret)
  const sentLines = sent === null ? [] : linesOf(sent)
  const found = sentAt(blocks.map((block) => (isParagraph(block) ? block.node.textContent : null)), sentLines)
  const last = blocks.at(-1)
  const [from, to] =
    found >= 0 ? [blocks[found]!.from, blocks[found + sentLines.length - 1]!.from + blocks[found + sentLines.length - 1]!.node.nodeSize]
    : last && isParagraph(last) && last.node.childCount === 0 ? [last.from, last.from + last.node.nodeSize]
    : [end, end]
  const { paragraph } = state.schema.nodes
  const tr = state.tr
  // words that were taken back before the page was open leave nothing there
  const isNothing = found < 0 && text.trim() === ''
  if (isNothing) return
  if (found < 0 || lines.join('\n') !== sentLines.join('\n')) tr.replaceWith(from, to, lines.map((line) => paragraph!.create(null, line === '' ? null : state.schema.text(line))))
  let caretAt = from + 1
  for (let i = 0; i < at.line; i++) caretAt += lines[i]!.length + 2
  editor.view.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(caretAt + at.offset, tr.doc.content.size)))))
}

/**
 * SOU-3: **Look** goes to the sentence of a place in the text and marks it for some seconds. The place is found by its words: the page may have
 * changed since, and a line number says nothing in an editor.
 */
import type { Editor } from '@tiptap/core'
import type { Node as PmNode } from '@tiptap/pm/model'
import type { ValueChangePlace } from '@nexgile/platform-client'
import { placeOfHash } from '../editor/follow-place'
import { keepInSight, revealRange } from '../editor/reveal'
import { markBlock, SEARCH_HIGHLIGHT_MS } from '../search/jump-in-text'

type Place = Pick<ValueChangePlace, 'sentence' | 'at' | 'written' | 'nowText' | 'state' | 'ref' | 'heading'>
interface Range {
  from: number
  to: number
}

/** A block of text with the position of each of its signs. */
function* blocks(doc: PmNode): Generator<{ text: string; at: number[] }> {
  const found: Array<{ text: string; at: number[] }> = []
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    let text = ''
    const at: number[] = []
    node.forEach((child, offset) => {
      const from = pos + 1 + offset
      const words = child.isText ? child.text! : ' '
      for (let i = 0; i < words.length; i++) at.push(from + (child.isText ? i : 0))
      text += words
    })
    if (text.trim() !== '') found.push({ text, at })
    return false
  })
  yield* found
}

const NEAR = 24
/** Where the words of a place stand in the text now: its sentence, else the value with the words beside it, else the first place with the value. */
export function rangeOfPlace(doc: PmNode, { sentence, at, written, nowText, state }: Place): Range | null {
  const [before, after] = [sentence.slice(0, at), sentence.slice(at + written.length)]
  const values = nowText === null ? [written] : state === 'changed' ? [nowText, written] : [written, nowText]
  const all = [...blocks(doc)]
  const search = (words: string, from: number, length: number): Range | null => {
    if (words.trim() === '') return null
    for (const block of all) {
      const found = block.text.indexOf(words)
      if (found === -1) continue
      const start = block.at[found + from]
      const end = block.at[found + from + length - 1]
      if (start !== undefined && end !== undefined) return { from: start, to: end + 1 }
    }
    return null
  }
  for (const value of values) {
    const whole = search(`${before}${value}${after}`, before.length, value.length)
    if (whole) return whole
  }
  for (const value of values) {
    const [b, a] = [before.slice(-NEAR), after.slice(0, NEAR)]
    const near = search(`${b}${value}${a}`, b.length, value.length) ?? search(`${b}${value}`, b.length, value.length) ?? search(`${value}${a}`, 0, value.length)
    if (near) return near
  }
  for (const value of values) {
    const any = search(value, 0, value.length)
    if (any) return any
  }
  return null
}

const WAIT_MS = 20_000
/** The text arrives in one piece, but not at once: so long nothing is said of words that are not there. */
const MISSED_MS = 4_000
const AGAIN_MS = 150
type PlaceEditor = Pick<Editor, 'state' | 'view' | 'isDestroyed' | 'registerPlugin' | 'on' | 'off'>

/**
 * Goes there now, or as soon as the text has arrived; returns the stop. `isOpening`: the page comes with the link, so the place is held while it
 * grows. `onMissed`: the words are not in the text any more.
 */
export function goToPlace(editor: PlaceEditor, kind: string, place: Place, { isOpening = false, onMissed }: { isOpening?: boolean; onMissed?: () => void } = {}): () => void {
  let clearMark: (() => void) | null = null
  let next: ReturnType<typeof setTimeout> | null = null
  const stop = () => {
    editor.off('update', soon)
    if (next) clearTimeout(next)
    clearTimeout(end)
    clearTimeout(missed)
  }
  const look = () => {
    next = null
    if (editor.isDestroyed || editor.state.doc.textContent === '') return
    const { doc } = editor.state
    const words = rangeOfPlace(doc, place)
    // the words are gone: its requirement or its heading is the next best
    const beside = words ? null : (place.ref && placeOfHash(editor, kind, `#${encodeURIComponent(place.ref)}`)) || null
    const from = words?.from ?? beside
    if (from === null) return
    stop()
    if (!words) onMissed?.()
    clearMark = markBlock(editor, doc.resolve(from).index(0), words ? [doc.textBetween(words.from, words.to)] : [], SEARCH_HIGHLIGHT_MS)
    // the words are marked, and not selected: the next key would replace them, and the menu of a selection would cover the line below
    revealRange(editor, { from, to: from })
    if (isOpening) keepInSight(editor)
  }
  const soon = () => {
    next ??= setTimeout(look, AGAIN_MS)
  }
  const end = setTimeout(stop, WAIT_MS)
  const missed = setTimeout(() => onMissed?.(), isOpening ? MISSED_MS : AGAIN_MS)
  editor.on('update', soon)
  look()
  return () => {
    stop()
    clearMark?.()
  }
}

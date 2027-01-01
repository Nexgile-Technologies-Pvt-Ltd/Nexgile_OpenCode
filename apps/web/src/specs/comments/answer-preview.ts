/**
 * RVW-5: the answer that a person looks at, drawn into the text where it would go: what it adds in green behind the passage, what it takes
 * away struck through. Nothing of it is in the document, and who listens hears it from the answer itself.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Decoration } from '@tiptap/pm/view'
import type { CommentOffer } from '@nexgile/platform-client'
import { hasNewLines, insertPlace, N, ownWordsAt } from '@nexgile/spec-editor'
import { shownText } from '../editor/shown-text'
import type { Translate } from './model'
import { plainMarkdown } from './plain-markdown'

/** The paragraph, criterion or cell that `position` is in; the position itself where there is none. */
function endOfBlock(doc: ProseMirrorNode, position: number): number {
  const at = doc.resolve(position)
  return at.parent.isTextblock ? at.end() : position
}

/** The end of the last line before `position`, which is between two blocks. */
function endOfLineBefore(doc: ProseMirrorNode, position: number): number {
  let at = position - 1
  let node = doc.resolve(position).nodeBefore
  while (node && !node.isTextblock) {
    node = node.lastChild
    at--
  }
  return node ? at : position
}

/** Where a new line goes and what it says there: the service asks the same function (`offerWriter`), so a further criterion stands behind the last one. */
function below(doc: ProseMirrorNode, at: { from: number; to: number }, text: string): { at: number; text: string } {
  if (hasNewLines('insert', text, '')) {
    const place = insertPlace(doc, { ...at, text })
    const isTable = doc.resolve(at.to).node(1)?.type.name === N.specTable
    if (!isTable && place !== 'inline' && 'markdown' in place) return { at: endOfLineBefore(doc, place.to), text: place.markdown }
  }
  return { at: endOfBlock(doc, at.to), text }
}

/** `isOwn`: words of the person, who says nothing about the lines that they begin. */
export function previewDecorations(doc: ProseMirrorNode, { from, to }: { from: number; to: number }, { change, text: given }: Pick<CommentOffer, 'change' | 'text'>, t: Translate, isOwn = false): Decoration[] {
  const decorations: Decoration[] = []
  if (change !== 'insert') decorations.push(Decoration.inline(from, to, { class: 'spec-answer-old', 'data-answer-old': '' }))
  if (change === 'delete' || given.trim() === '') return decorations
  const text = isOwn && change === 'insert' ? ownWordsAt(doc, to, given) : given
  // what starts on a new line stands below the passage, as it will
  const isBelow = text.startsWith('\n')
  const place = isBelow ? (change === 'insert' ? below(doc, { from, to }, text) : { at: endOfBlock(doc, to), text }) : { at: to, text }
  decorations.push(
    Decoration.widget(place.at, () => previewElement(shownText(plainMarkdown(place.text), t), isBelow), {
      // before what stands behind a criterion, such as its tests
      side: isBelow ? 1 : -1,
      marks: [],
      key: `answer-preview:${change}:${place.text}`,
      ignoreSelection: true,
      stopEvent: () => true,
    }),
  )
  return decorations
}

function previewElement(text: string, isBelow: boolean): HTMLElement {
  const element = document.createElement('span')
  element.className = isBelow ? 'spec-answer-new spec-answer-below' : 'spec-answer-new'
  element.contentEditable = 'false'
  element.setAttribute('aria-hidden', 'true')
  element.dataset.answerNew = ''
  element.textContent = isBelow ? text.trim() : text
  return element
}

/**
 * RVW-5: the answer that a person looks at, drawn into the text where it would go: what it adds in green behind the passage, what it takes
 * away struck through. Nothing of it is in the document, and who listens hears it from the answer itself.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Decoration } from '@tiptap/pm/view'
import type { CommentOffer } from '@nexgile/platform-client'
import { shownText } from '../editor/shown-text'
import type { Translate } from './model'

/** Markdown as it reads in the text: without the marks of bold, italic, code, links and headings. */
export const plainMarkdown = (text: string): string =>
  text
    .replace(/(\*\*|__|`)(.+?)\1/g, '$2')
    .replace(/(?<![\w*_])([*_])(?=\S)([^*_\n]+?)(?<=\S)\1(?![\w*_])/g, '$2')
    .replace(/\[([^\]\n]+)\]\([^()\s]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')

/** The paragraph, criterion or cell that `position` is in; the position itself where there is none. */
function endOfBlock(doc: ProseMirrorNode, position: number): number {
  const at = doc.resolve(position)
  return at.parent.isTextblock ? at.end() : position
}

export function previewDecorations(doc: ProseMirrorNode, { from, to }: { from: number; to: number }, { change, text }: Pick<CommentOffer, 'change' | 'text'>, t: Translate): Decoration[] {
  const decorations: Decoration[] = []
  if (change !== 'insert') decorations.push(Decoration.inline(from, to, { class: 'spec-answer-old', 'data-answer-old': '' }))
  if (change === 'delete' || text.trim() === '') return decorations
  // what starts on a new line stands below the passage, as it will
  const isBelow = text.startsWith('\n')
  decorations.push(
    Decoration.widget(isBelow ? endOfBlock(doc, to) : to, () => previewElement(shownText(plainMarkdown(text), t), isBelow), {
      // before what stands behind a criterion, such as its tests
      side: isBelow ? 1 : -1,
      marks: [],
      key: `answer-preview:${change}:${text}`,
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

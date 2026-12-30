/**
 * A paste into a field that takes Markdown: `onPaste={pasteMarkdown}` on the text box of a comment, a part of a work item, a bug, a test case,
 * and `pasteQuestion` on the box of the agent, `pasteLines` where each line is one of its own. What the field gets is in
 * `editor/page-markdown.ts`; the page's own listener puts it in (`paste-instead.ts`), so that Undo takes back the paste as a whole and what does
 * not fit is said. Ctrl+Shift+V gives the plain text: then the browser hands over nothing else.
 */
import type { ClipboardEvent } from 'react'
import { putInstead } from '@nexgile/ui/paste-instead'
import { textForMarkdown, type FieldKind } from './editor/page-markdown'

/** Whether the caret stands in a block of code, where a text is what it is. */
const isInCode = (before: string): boolean => (before.match(/^\s{0,3}```/gm)?.length ?? 0) % 2 === 1

const pasteAs = (kind: FieldKind) => (event: ClipboardEvent<HTMLTextAreaElement>) => {
  const box = event.currentTarget
  const { clipboardData } = event
  if (event.defaultPrevented || !clipboardData || isInCode(box.value.slice(0, box.selectionStart))) return
  const plain = clipboardData.getData('text/plain')
  const text = textForMarkdown(clipboardData, kind)
  if (text === plain) return
  // a table, a list or a block of code starts on a line of its own
  const isBlock = /^(?:\||```|#{1,6} |[-*+] |\d+[.)] |> )/.test(text) && text.includes('\n')
  const before = box.value.slice(0, box.selectionStart)
  putInstead(event.nativeEvent, isBlock && before !== '' && !before.endsWith('\n') ? `\n${/^(?:\||#)/.test(text) ? '\n' : ''}${text}` : text)
}

export const pasteMarkdown = pasteAs('markdown')
export const pasteQuestion = pasteAs('question')
export const pasteLines = pasteAs('lines')

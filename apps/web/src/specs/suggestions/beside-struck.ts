/**
 * What a person writes where text is proposed for deletion is their own, in Editing too: accepting the deletion would take
 * their words with it. In the page such text is an element of its own, and the browser writes into it: in the middle of it, and
 * before it at the start of a line. ProseMirror takes typed letters out again, but not the word of an input method, which is still
 * being put together: the struck text ended up in that word, and the suggestion was gone.
 */
import { Mark, type TagParseRule } from '@tiptap/pm/model'
import { TextSelection, type Transaction } from '@tiptap/pm/state'
import type { EditorProps, EditorView } from '@tiptap/pm/view'
import { N } from '@nexgile/spec-editor'

/** The marks of what is written into `selection`: the ones of the text around it, and never that of a deletion. */
export function marksOfWriting({ $from, $to, empty }: TextSelection): Mark[] {
  return ((empty ? $from.marks() : $from.marksAcross($to)) ?? []).filter((mark) => mark.type.name !== N.suggestionDelete)
}

const isOwnElement = (mark: Mark): boolean => mark.type.spec.inclusive === false

/** Whether the marked text is a piece of one run of text, in elements that `mayStandIn` lets pass: the browser puts the word in its place well. */
function isInOneRun({ $from, $to }: TextSelection, mayStandIn: (mark: Mark) => boolean): boolean {
  return $from.sameParent($to) && $from.index() === $to.indexAfter() - 1 && $from.parent.child($from.index()).marks.every(mayStandIn)
}

/**
 * A word of an input method begins. Marked text goes before the word comes, as it would go with the word's first letter: where it
 * ends in another element than it begins, that letter stood there twice. At the caret the word gets a place outside the element that
 * the text behind the caret stands in. A word that a phone changes, letter by letter, stays what it was: part of a link, or a proposal.
 */
function giveWordItsPlace(view: EditorView, isChange: boolean): void {
  const { selection, storedMarks, tr } = view.state
  if (storedMarks || !(selection instanceof TextSelection)) return
  if (!selection.empty && isInOneRun(selection, (mark) => (isChange ? mark.type.name !== N.suggestionDelete : !isOwnElement(mark)))) return
  const own = marksOfWriting(selection)
  if (!selection.empty) tr.deleteSelection()
  const { $from } = tr.selection
  // ProseMirror gives the caret an element with exactly the marks that are stored
  if (!Mark.sameSet($from.marks(), own) || $from.nodeAfter?.marks.some((mark) => isOwnElement(mark) && !mark.isInSet(own))) tr.setStoredMarks(own)
  if (tr.docChanged || tr.storedMarksSet) view.dispatch(tr)
}

/** An input method selects the word that it is about to change, and the editor hears of it too late. Whether text is selected now. */
function selectAsInPage(view: EditorView): boolean {
  const { anchorNode, anchorOffset, focusNode, focusOffset, isCollapsed } = view.dom.ownerDocument.getSelection()!
  const { doc, selection, tr } = view.state
  if (isCollapsed || !view.dom.contains(anchorNode) || !view.dom.contains(focusNode)) return !selection.empty
  const marked = TextSelection.between(doc.resolve(view.posAtDOM(anchorNode!, anchorOffset)), doc.resolve(view.posAtDOM(focusNode!, focusOffset)))
  if (!marked.eq(selection)) view.dispatch(tr.setSelection(marked))
  return true
}

/** Calls `prepare` before an input method writes the first letters of a word, or changes one, with what it will replace as the selection. */
export function beforeWord(prepare: (view: EditorView, isChange: boolean) => void): NonNullable<EditorProps['handleDOMEvents']> {
  return {
    compositionstart(view) {
      if (!view.editable) return false
      selectAsInPage(view)
      prepare(view, false)
      return false
    },
    // The keyboard of a phone takes the word at the cursor back without a start, and often leaves it as it was
    compositionupdate(view, event) {
      if (!view.editable || view.composing || !selectAsInPage(view)) return false
      const { doc, selection: { from, to } } = view.state
      if (doc.textBetween(from, to) !== event.data) prepare(view, true)
      return false
    },
  }
}

/** `tr`, which wrote `text` at `from`, without the mark of a deletion on it; null when it has none. */
function withoutDeletion(tr: Transaction, from: number, text: string): Transaction | null {
  const struck = tr.doc.type.schema.marks[N.suggestionDelete]
  const to = from + text.length
  return struck && tr.doc.rangeHasMark(from, to, struck) ? tr.removeMark(from, to, struck) : null
}

/**
 * How the text of the editor's own page is read back while a word is put together in it. The schema knows no element for a
 * suggestion, so that no pasted text brings one; read by the schema alone, the suggestion around the word was gone.
 */
export const suggestionRules: readonly TagParseRule[] = ([['ins', N.suggestionInsert], ['del', N.suggestionDelete]] as const).map(([tag, mark]) => ({
  tag: `${tag}[data-suggestion-id]`,
  mark,
  getAttrs: (element) => ({ suggestionId: element.getAttribute('data-suggestion-id') }),
}))

/** The props of the editor for what is written beside suggestions, in every mode. */
export const besideStruck: Pick<EditorProps, 'handleTextInput' | 'handleDOMEvents'> = {
  handleTextInput(view, from, to, text) {
    if (view.composing) return false
    const tr = withoutDeletion(view.state.tr.insertText(text, from, to), from, text)
    if (tr) view.dispatch(tr.scrollIntoView())
    return tr !== null
  },
  handleDOMEvents: beforeWord(giveWordItsPlace),
}

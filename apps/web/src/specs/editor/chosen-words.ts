/**
 * Who chose the words that are selected in a document: the person, or the page for them, such as the change that a link opens or the
 * next one of a review (LIV-5). Nobody asked for anything with words that the page chose, so the small bar at selected text (PGE-2)
 * does not cover what stands above them.
 */
import type { ChainedCommands, Editor } from '@tiptap/core'

const BY_PAGE = 'specs.wordsChosenByPage'

/** Selects words for the person, as the start of a chain of commands. */
export const choosingWords = (editor: Editor, { from, to }: { from: number; to: number }): ChainedCommands => editor.chain().setTextSelection({ from, to }).setMeta(BY_PAGE, true)

export const isChosenByPage = (transaction: { getMeta(key: string): unknown }): boolean => Boolean(transaction.getMeta(BY_PAGE))

/**
 * Follows a text. `turn` is 0 while the person chose the words, and another number for each time that the page did. What others write,
 * and what the server stores, moves a selection without anybody choosing one: that changes nothing here.
 */
export function followChosenWords(editor: Editor): { turn(): number; stop(): void } {
  let turn = 0
  let turns = 0
  const follow = ({ transaction }: { transaction: { selectionSet: boolean; docChanged: boolean; getMeta(key: string): unknown } }) => {
    if (isChosenByPage(transaction)) turn = ++turns
    else if (transaction.selectionSet && !transaction.docChanged) turn = 0
  }
  editor.on('transaction', follow)
  return { turn: () => turn, stop: () => editor.off('transaction', follow) }
}

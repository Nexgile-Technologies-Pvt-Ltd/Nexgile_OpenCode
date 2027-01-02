/** Todoist reads Markdown itself, in the text of a task and in a comment. What it does not know, such as the HTML that models mix in, is written in words. */
import { isText } from './common.ts'
import type { Prepare } from './index.ts'
import { LETTERS_ONLY, meantMarkdown } from './texts/there.ts'

export const PREPARE: Readonly<Record<string, Prepare>> = {
  written: ({ input }) => ({ text: isText(input.text) ? meantMarkdown(input.text, LETTERS_ONLY) : input.text }),
}

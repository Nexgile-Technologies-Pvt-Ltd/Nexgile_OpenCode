/** The words of a passage as a list outside the document shows them. */
import { withShortReferences } from '../design-docs/code-reference-text'

/** What stands for a picture (or another inline piece without words) in the text the API gives of a passage. */
const OBJECT = /\ufffc/g

/**
 * The object character has no look of its own (a box with "OBJ" in it, or nothing at all): a picture is named instead. A reference to code
 * reads as it does on the page, `cancel-order.ts:7-14`. `beside`: the other text of a change, which is shown next to it.
 */
export function shownText(text: string, t: (key: string) => string, beside?: string): string {
  const read = withShortReferences(text, beside)
  return read.includes('\ufffc') ? read.replace(OBJECT, () => t('specs.editor.pictureInText')) : read
}

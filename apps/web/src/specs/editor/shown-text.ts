/** The words of a passage as a list outside the document shows them. */

/** What stands for a picture (or another inline piece without words) in the text the API gives of a passage. */
const OBJECT = /\ufffc/g

/** The object character has no look of its own (a box with "OBJ" in it, or nothing at all): a picture is named instead. */
export function shownText(text: string, t: (key: string) => string): string {
  return text.includes('\ufffc') ? text.replace(OBJECT, () => t('specs.editor.pictureInText')) : text
}

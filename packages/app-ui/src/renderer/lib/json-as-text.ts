/**
 * When a JSON file opens as its text in place of the tree (#1181): a link points at a line of it, or it is long. The tree
 * draws every value, and 55,000 lines of an API's description stopped the page for 20 seconds; the text draws what is
 * near the window. A long file on a few lines (`JSON.stringify` without spaces) is written out, one value a line.
 */
const LONGEST_TREE = 200_000
const FEW_LINES = 50

/** The text to show, or null for the tree. */
export function jsonAsText(content: string, line?: number): string | null {
  if (line) return content
  if (content.length <= LONGEST_TREE) return null
  if (content.split('\n', FEW_LINES + 1).length > FEW_LINES) return content
  try {
    return JSON.stringify(JSON.parse(content), null, 2)
  } catch {
    return content
  }
}

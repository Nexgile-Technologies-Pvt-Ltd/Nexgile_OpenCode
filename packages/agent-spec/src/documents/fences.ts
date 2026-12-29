/** The code blocks of a Markdown text. In them no sign means anything else, and the spaces at the beginning of a line are a part of what it says. */
/** "```json" begins one, and "```so```" in a line is a piece of code in a text. */
const BEGINS = /^\s*(`{3,}(?=[^`]*$)|~{3,})/
const ENDS = /^\s*(`{3,}|~{3,})\s*$/

/** Asked for one line after the other, from the first one on: whether it is text, begins or ends a block of code, or stands in one. */
export function fences(): (line: string) => 'text' | 'fence' | 'code' {
  let open: string | null = null
  return (line) => {
    const mark = (open === null ? BEGINS : ENDS).exec(line)?.[1]
    if (mark === undefined) return open === null ? 'text' : 'code'
    // three signs in a block that has begun with four of them are a part of it
    if (open !== null && (mark[0] !== open[0] || mark.length < open.length)) return 'code'
    open = open === null ? mark : null
    return 'fence'
  }
}

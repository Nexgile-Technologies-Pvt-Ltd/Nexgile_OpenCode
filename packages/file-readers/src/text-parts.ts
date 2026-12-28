/** A long text cut into parts of at most `size` characters (DRD-12): before a heading, else after an empty line, else after a line. */
export function cutText(text: string, size: number): string[] {
  const parts: string[] = []
  let from = 0
  while (text.length - from > size) {
    // no part is less than half as long as it may be, so that they do not become many
    const window = text.slice(from + Math.ceil(size / 2), from + size + 1)
    const heading = Math.max(...['\n# ', '\n## '].map((mark) => window.lastIndexOf(mark)))
    const [empty, line] = [window.lastIndexOf('\n\n'), window.lastIndexOf('\n')]
    let end = from + size
    if (heading >= 0) end = from + Math.ceil(size / 2) + heading + 1
    else if (empty >= 0) end = from + Math.ceil(size / 2) + empty + 2
    else if (line >= 0) end = from + Math.ceil(size / 2) + line + 1
    // not between the two halves of a character
    else if (/[\uD800-\uDBFF]/.test(text[end - 1]!)) end -= 1
    parts.push(text.slice(from, Math.min(end, from + size)))
    from = Math.min(end, from + size)
  }
  return [...parts, text.slice(from)]
}

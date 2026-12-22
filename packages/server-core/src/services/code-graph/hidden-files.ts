/**
 * Takes files the agent may not see out of an engine answer: those an ignore file names (`.nexgileignore`) and those
 * that may hold secrets. Reading them is blocked or asks first, so their code must not arrive by way of the graph.
 *
 * The engine's answers are Markdown in a few shapes (its tool tests pin them): a file's source under a line that names
 * the file, list items that name files, and numbered call paths. What is dropped is the smallest part that stands on
 * its own: the file's whole section, the list item with the lines under it, or the whole paragraph.
 */

/** The hidden files `text` mentions, longest first. */
function mentioned(text: string, hidden: readonly string[]): string[] {
  return hidden.filter(path => text.includes(path)).sort((a, b) => b.length - a.length)
}

/** Whether `line` names `path` itself, not a longer path that ends or starts with it. */
function names(line: string, path: string): boolean {
  for (let at = line.indexOf(path); at >= 0; at = line.indexOf(path, at + 1)) {
    const before = at === 0 ? '' : line[at - 1]!
    const after = line[at + path.length] ?? ''
    if (!/[\w/.@-]/.test(before) && !/[\w/-]/.test(after)) return true
  }
  return false
}

const FENCE = /^\s*```/
const SECTION = /^\*\*`[^`]+`\*\*/
const ITEM = /^[-*] /

export function withoutHiddenFiles(text: string, hidden: readonly string[]): { text: string; left: number } {
  const paths = mentioned(text, hidden)
  if (paths.length === 0) return { text, left: 0 }
  const found = new Set<string>()
  const hit = (line: string): boolean => {
    let any = false
    for (const path of paths) if (names(line, path)) { found.add(path); any = true }
    return any
  }

  const lines = text.split('\n')
  const kept: string[] = []
  for (let i = 0; i < lines.length;) {
    // Source without a file's name above it belongs to the section before, which was kept
    if (FENCE.test(lines[i]!)) {
      const end = fenceEnd(lines, i)
      kept.push(...lines.slice(i, end))
      i = end
      continue
    }
    if (lines[i]!.trim() === '') {
      kept.push(lines[i]!)
      i++
      continue
    }
    if (SECTION.test(lines[i]!)) {
      const dropped = hit(lines[i]!)
      let end = i + 1
      if (dropped) {
        // Everything up to the next section or the text after the sources, its fences included
        while (end < lines.length && !SECTION.test(lines[end]!) && !/^(?:\*\*|---)/.test(lines[end]!)) end = FENCE.test(lines[end]!) ? fenceEnd(lines, end) : end + 1
      } else {
        kept.push(lines[i]!)
      }
      i = end
      continue
    }
    // A paragraph: to the next empty line or fence
    let end = i
    while (end < lines.length && lines[end]!.trim() !== '' && !FENCE.test(lines[end]!)) end++
    const block = lines.slice(i, end)
    const items: string[][] = []
    for (const line of block) {
      if (ITEM.test(line) || items.length === 0 || !/^\s/.test(line)) items.push([line])
      else items.at(-1)!.push(line)
    }
    const bad = items.map(item => item.map(hit).some(Boolean))
    // A call path or a sentence makes no sense with a line missing; a list does
    if (items.some((item, index) => bad[index] && !ITEM.test(item[0]!))) {
      // Its source, when a fence follows directly, goes with it
      i = end < lines.length && FENCE.test(lines[end]!) ? fenceEnd(lines, end) : end
      continue
    }
    kept.push(...items.filter((_, index) => !bad[index]).flat())
    i = end
  }
  return { text: kept.join('\n').replace(/\n{3,}/g, '\n\n'), left: found.size }
}

/** The line after the fence that starts at `start`; the end of the text when it never closes. */
function fenceEnd(lines: readonly string[], start: number): number {
  let end = start + 1
  while (end < lines.length && lines[end]!.trim() !== '```') end++
  return Math.min(lines.length, end + 1)
}

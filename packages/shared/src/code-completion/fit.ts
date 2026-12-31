/**
 * Makes a model's answer fit where the cursor stands (SHW-7). Models repeat the line that somebody just wrote, close brackets that are closed already, and go
 * on with the function after this one. None of that may be shown: a suggestion holds only what is not there yet.
 */
import { CODE_COMPLETION_LIMITS } from '@nexgile/shared/protocol'

const OPENS = '([{'
const CLOSES = ')]}'

/** How many brackets a text opens and does not close, and the lowest it went on the way. Quotes are not looked at: it is a hint, not a parser. */
function balanceOf(text: string): { end: number; lowest: number } {
  let end = 0
  let lowest = 0
  for (const letter of text) {
    if (OPENS.includes(letter)) end++
    else if (CLOSES.includes(letter)) lowest = Math.min(lowest, --end)
  }
  return { end, lowest }
}

const indentOf = (line: string): number => /^[ \t]*/.exec(line)![0].replaceAll('\t', '    ').length
const hasWords = (line: string): boolean => /[\p{L}\p{N}]{2}/u.test(line)

/** The text of the answer: what stands in the tag, or in a fence, or all of it. Of one that broke off, only whole lines. */
export function insertedText(answer: string): string {
  const text = answer.replaceAll('\r\n', '\n')
  const open = /<insert>/i.exec(text)
  if (open) {
    const rest = text.slice(open.index + open[0].length)
    const close = rest.search(/<\/insert>/i)
    if (close >= 0) return rest.slice(0, close)
    const last = rest.lastIndexOf('\n')
    return last >= 0 ? rest.slice(0, last) : ''
  }
  // A closing tag alone, or another way to say that nothing comes
  if (/^\s*<\/?insert\s*\/?>\s*$/i.test(text)) return ''
  const fence = /^\s*```[^\n]*\n([\s\S]*?)\n?```\s*$/.exec(text)
  return fence ? fence[1]! : text
}

/** Without the end of `before` that the answer begins with again: the line that was typed, or the last few lines. */
function withoutTyped(text: string, before: string): string {
  const typed = before.slice(before.lastIndexOf('\n') + 1)
  const said = typed.trimStart()
  if (said.length > 1) {
    const at = text.length - text.trimStart().length
    if (text.startsWith(said, at)) return text.slice(at + said.length)
  }
  const lines = before.trimEnd().split('\n').slice(-4)
  for (let from = 0; from < lines.length; from++) {
    const tail = lines.slice(from).join('\n').trim()
    if (tail.length > 8 && text.trimStart().startsWith(`${tail}\n`)) return text.trimStart().slice(tail.length + (typed.trim() === '' ? 1 : 0))
  }
  return text
}

/** Without the lines that stand after the cursor already, wherever the answer comes to them. */
function withoutNext(text: string, after: string): string {
  const next = after.split('\n').slice(1).map(line => line.trim()).filter(Boolean).slice(0, 6)
  const first = next[0]
  if (!first) return text
  const lines = text.split('\n')
  for (let at = 0; at < lines.length; at++) {
    if (lines[at]!.trim() !== first) continue
    const rest = lines.slice(at).map(line => line.trim()).filter(Boolean)
    const same = rest.findIndex((line, index) => line !== next[index])
    const equal = same < 0 ? rest.length : same
    // A lone bracket may be the answer's own: only when nothing else follows, or when its lines go on as the file does
    if (equal === rest.length ? isTheirs(lines.slice(0, at).join('\n'), rest) : rest.slice(0, equal).some(hasWords)) return lines.slice(0, at).join('\n')
  }
  return text
}

/** The closing brackets at the end of an answer belong to the file when the answer opened none for them. */
function isTheirs(kept: string, rest: string[]): boolean {
  return rest.some(hasWords) || balanceOf(kept).end <= 0
}

/** Without what stands on the same line after the cursor: a bracket or a quote that the editor closed by itself, or the end of the line. */
function withoutRestOfLine(text: string, after: string): string {
  const rest = after.split('\n', 1)[0]!.trimEnd()
  if (!rest.trim()) return text
  const end = text.trimEnd()
  for (let length = Math.min(rest.length, end.length); length > 0; length--) {
    if (!end.endsWith(rest.slice(0, length))) continue
    const kept = end.slice(0, -length)
    // `foo(bar)` before a `)` that is the caller's: the bracket is the answer's own
    if (!hasWords(rest.slice(0, length)) && balanceOf(kept).end > 0 && balanceOf(end).end >= 0) return end
    return kept
  }
  return end
}

/** Without what comes after the end of the block that the cursor stands in. */
function withinBlock(text: string, before: string, after: string): string {
  const lines = text.split('\n')
  const typed = before.slice(before.lastIndexOf('\n') + 1)
  const mayClose = Math.max(0, balanceOf(before).end + Math.min(0, balanceOf(after).lowest))
  const inside = indentOf(typed)
  let open = 0
  for (const [at, line] of lines.entries()) {
    open += balanceOf(line).end
    if (open < -mayClose) return lines.slice(0, at).join('\n')
    // A language without brackets: a line that stands further out begins something else
    if (at > 0 && inside > 0 && line.trim() && indentOf(line) < inside && !/^[\s)\]}]/.test(line)) return lines.slice(0, at).join('\n')
  }
  return text
}

export function fitCompletion(answer: string, { before, after }: { before: string; after: string }): string {
  let text = insertedText(answer)
  if (!text.trim()) return ''
  text = withoutTyped(text, before)
  if (/[ \t]$/.test(before)) text = text.replace(/^[ \t]+/, '')
  const isInLine = /[^\s)\]}>;,"'`]/.test(after.split('\n', 1)[0]!)
  if (isInLine) text = text.split('\n', 1)[0]!
  text = withoutRestOfLine(withoutNext(text, after), after)
  text = withinBlock(text, before, after).split('\n').slice(0, CODE_COMPLETION_LIMITS.lines).join('\n').trimEnd()
  return isThere(text, after) ? '' : text
}

/** Nothing new: the suggestion is what comes next anyway. */
function isThere(text: string, after: string): boolean {
  const plain = (one: string) => one.replace(/\s+/g, ' ').trim()
  const said = plain(text)
  return said === '' || plain(after).startsWith(said)
}

/** The lines of a text as a model writes them, with the signs that Markdown has. Nothing here needs the large reader of Markdown, so a chat window can have it too. */

/** The cells of `| a | b \\| c |`. */
export const cellsOf = (line: string): string[] => line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map((cell) => cell.trim())
const ROW = /^ {0,3}\|.*\|[ \t]*$/
const UNDER_HEAD = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*(?:\|[ \t]*)?$/
/** The line under the heads of a table: a model forgets it, or gives it fewer parts than the heads have. Null: it is there, or this is no table. */
function lineUnder(head: string, next: string | undefined, before: string | undefined): string | null {
  if (!ROW.test(head) || next === undefined || (before ?? '').includes('|') || UNDER_HEAD.test(head)) return null
  const [heads, under] = [cellsOf(head).length, cellsOf(next)]
  const isLine = next.includes('|') && UNDER_HEAD.test(next)
  if (heads < 2 || (isLine ? under.length === heads : !ROW.test(next) || under.length !== heads)) return null
  return `|${Array.from({ length: heads }, (_, at) => (isLine ? (under[at] ?? '---') : '---')).join('|')}|`
}

const POINT = /^([ \t]*)([•▪‣◦∙⁃●·–—])(?:[ \t]+|(?=\p{L}|\p{N}))/u
/** Of these a text can have one at the beginning of a line that is no list. */
const DASHES = '·–—'
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/

/** A model that hangs writes the same sign until it has no room left. No reader gets through thousands of quotes in each other, and nobody sees more than these. */
export const TOO_DEEP = /^((?:[ \t]{0,4}(?:>|[-*+](?=[ \t]))){30})(?:[ \t]{0,4}(?:>|[-*+](?=[ \t])))+/m

/** `Two parts:<br>- one<br>- two`: a list in which each line ends with the tag. One dash alone can stand before a name, and `\\<br>` is no tag. */
const BROKEN_POINT = /(?<![ \t\\]|<br[ \t]{0,9}\/?>)(?:[ \t]*<br[ \t]*\/?>)+[ \t]*(?=([-*+•▪‣◦∙⁃●]|\d{1,3}[.)])[ \t]+\S)/gi
function inLines(line: string): string {
  // a cell has no other way to end a line
  if (line.includes('|') || line.includes('`')) return line
  const signs = [...line.matchAll(BROKEN_POINT)].map(([, sign]) => sign!)
  // the next entry stands as far in as this line does, and in the same quote
  const [, room, isEntry] = /^((?:[ \t]*>)*[ \t]*)((?:[-*+•▪‣◦∙⁃●]|\d{1,3}[.)])[ \t])?/.exec(line)!
  return signs.length > 1 || (signs.length > 0 && isEntry) || signs.some((sign) => sign > '~') ? line.replace(BROKEN_POINT, `\n${room}`) : line
}

/** What stands between two fences is left alone. `rewrite` gets each other line, with the lines around it. */
export function outsideOfCode(lines: readonly string[], rewrite: (line: string, at: number) => string | null): string[] {
  const written: string[] = []
  let fence: string | null = null
  for (const [at, line] of lines.entries()) {
    const [, signs, behind = ''] = FENCE.exec(line.replace(/^(?:\s*(?:[-*+>]|\d+[.)])\s)*\s*/, '')) ?? []
    if (signs !== undefined && fence === null && !(signs.startsWith('`') && behind.includes('`'))) fence = signs
    else if (fence !== null) {
      if (signs !== undefined && signs.startsWith(fence) && behind.trim() === '') fence = null
    } else {
      const line_ = rewrite(line, at)
      if (line_ !== null) written.push(line_)
      continue
    }
    written.push(line)
  }
  return written
}

/** The text without what a model puts around it, and with the signs of Markdown where it has used others. */
export function asMeant(text: string): string {
  const typed = withoutHead(withoutFence(text)).split('\n')
  const lines = /<br/i.test(text) ? outsideOfCode(typed, inLines).join('\n').split('\n') : typed
  const isPoint = (line: string | undefined, sign: string) => line !== undefined && POINT.exec(line)?.[2] === sign
  // the empty and the full circle say what is done
  const hasCircles = /^[ \t]*[○◯]/m.test(text)
  let edge: number | null = null
  return outsideOfCode(lines, (line, at) => {
    const [all, room, sign] = POINT.exec(line) ?? []
    if (sign !== undefined && !(sign === '●' && hasCircles) && (!DASHES.includes(sign) || isPoint(lines[at - 1], sign) || isPoint(lines[at + 1], sign))) {
      const deep = room!.replaceAll('\t', '    ').length
      // so far in, it would be code
      edge ??= deep >= 4 ? deep : 0
      return `${' '.repeat(Math.max(0, deep - edge))}- ${line.slice(all!.length)}`
    }
    if (line.trim() !== '' && !/^\s/.test(line)) edge = null
    const isLine = at > 0 && lineUnder(lines[at - 1]!, line, lines[at - 2])
    if (isLine && UNDER_HEAD.test(line)) return isLine
    const missing = lineUnder(line, lines[at + 1], lines[at - 1])
    if (missing && !UNDER_HEAD.test(lines[at + 1]!)) return `${line}\n${missing}`
    // what a word means, under the word
    if (/^: {1,3}\S/.test(line) && lines[at - 1]?.trim()) return line.slice(1).trimStart()
    return line.replace(TOO_DEEP, '$1').replace(/^( {0,3}#{2,6})(?=[^\s#])/, '$1 ')
  }).join('\n')
}

/** The whole text in one block of code, which says that it is Markdown. */
function withoutFence(text: string): string {
  const lines = text.trim().split('\n')
  const [, sign] = /^(`{3,}|~{3,})\s*(?:markdown|md)\s*$/i.exec(lines[0]!) ?? []
  if (sign === undefined) return text
  let isInside = false
  for (const [at, line] of lines.entries()) {
    if (at === 0) continue
    const [, signs, behind = ''] = FENCE.exec(line) ?? []
    if (!signs?.startsWith(sign)) continue
    if (behind.trim() !== '') isInside = true
    else if (isInside) isInside = false
    else return at === lines.length - 1 ? lines.slice(1, -1).join('\n') : text
  }
  // an answer that was cut has no end
  return lines.slice(1).join('\n')
}

/** What a program for websites wants to know about a page: `title: …` between two lines. */
function withoutHead(text: string): string {
  const [all, inside] = /^\s*---[ \t]*\n((?:[A-Za-z][\w -]{0,40}:(?:[ \t].*)?\n(?:(?:[ \t]+|- ).*\n)*)+)---[ \t]*(?:\n|$)/.exec(text) ?? []
  if (all === undefined) return text
  const rest = text.slice(all.length)
  const title = /^title:[ \t]*(["']?)(.+?)\1[ \t]*$/im.exec(inside!)?.[2]
  return title === undefined || /^#\s/m.test(rest) ? rest : `# ${title}\n\n${rest}`
}

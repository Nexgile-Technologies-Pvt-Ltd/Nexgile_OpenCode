/**
 * An answer while it is still being written. What is half there says nothing yet: `**The ru` is a word in bold, `| Invoice | To` the head of a table, and of
 * `[the rule](https://exam` only the words are known. Without this, a reader sees the signs of Markdown come and go in each line.
 */
import { cellsOf } from '../file-templates/as-meant.ts'
import { saysTag } from '../file-templates/html-words.ts'
import { FAR } from './inline.ts'

/** What comes next says what this line is: a point, a box, a number, a heading, a table, a line across, a footnote, or code. */
const ONLY_SIGNS = /^(?:(?:[-*+•]|\d{1,3}[.)])\s+)?(?:[-*+•]{1,3}|\d{1,3}[.)]?|\[(?:[xX ]\]?)?|#{1,6}|`{1,2}|~{1,2}|(?:`{3,}|~{3,})[^`]*|_{1,2}|={1,2}|\||\[![A-Za-z]{0,20}\]?|\[\^[^\]]*\]?:?)?$/
const isOnlySigns = (line: string): boolean => ONLY_SIGNS.test(line.trim())
const WHOLE_IN_FENCE = /^\s*(?:`{3,}|~{3,})\s*(?:markdown|md)\s*\n/i
const ROW = /^\s*\|.*\S/
const UNDER_HEAD = /^\s*\|[\s:|-]*$/
const QUOTED = /^\s*(?:> ?)+/

export function soFar(text: string): string {
  const whole = WHOLE_IN_FENCE.exec(text)?.[0]
  if (whole !== undefined) return soFar(text.slice(whole.length).replace(/\n[`~]{3,}\s*$/, ''))
  const lines = text.split('\n')
  const isCode = inCode(lines)
  const line = lines.pop()!
  // three strokes may end it
  if (isCode) return /^\s*[`~]{1,2}$/.test(line) ? lines.join('\n') : text
  const sign = QUOTED.exec(line)?.[0] ?? ''
  const last = line.slice(sign.length)
  const before = lines.map((one) => `${one}\n`).join('').replace(/\\\n$/, '\n')
  const [above, twoAbove] = [lines.at(-1) ?? '', lines.at(-2) ?? '']
  /** The line above is the head of a table, and the one below it has not come. */
  const isHead = ROW.test(above.replace(QUOTED, '')) && !UNDER_HEAD.test(above.replace(QUOTED, '')) && !twoAbove.includes('|')
  const open = formulaFrom(`${before}${line}`)
  if (open !== null) return `${`${before}${line}`.slice(0, open).trimEnd()} …`
  const head = `${before}${isHead ? `${QUOTED.exec(above)?.[0] ?? ''}${under(above.replace(QUOTED, ''))}\n` : ''}`
  if (isOnlySigns(last) || UNDER_HEAD.test(last)) return head

  const isRow = ROW.test(last)
  // only what stands in the cell that is being written
  const start = isRow ? /^.*(?<!\\)\|(?=.*\S)/.exec(last.replace(/(?<!\\)\|\s*$/, ''))![0].length : 0
  const now = `${last.slice(0, start)}${closed(last.slice(start))}`
  if (isOnlySigns(now)) return head
  return `${isRow ? head : before}${sign}${now}${isRow && !above.includes('|') ? `\n${sign}${under(now)}` : ''}`
}

const under = (head: string): string => `|${' --- |'.repeat(Math.max(1, cellsOf(head).length))}`

function inCode(lines: readonly string[]): boolean {
  let fence: string | null = null
  // the last line is not over
  for (const line of lines.slice(0, -1)) {
    const [, signs, behind = ''] = /^(?:\s*(?:[-*+>]|\d+[.)])\s)*\s*(`{3,}|~{3,})(.*)$/.exec(line) ?? []
    if (signs === undefined) continue
    if (fence === null) fence = signs.startsWith('`') && behind.includes('`') ? null : signs
    else if (signs.startsWith(fence) && behind.trim() === '') fence = null
  }
  return fence !== null
}

/** So long is no formula: somebody waits for these words. */
const LONGEST = 600
const FORMULA = new RegExp([
  `\\$\\$[^$]{1,${LONGEST}}\\$\\$`, `\\\\\\([\\s\\S]{1,${LONGEST}}?\\\\\\)`, `\\\\\\[[\\s\\S]{1,${LONGEST}}?\\\\\\]`, `\\$(?![\\s$])(?:\\\\[\\s\\S]|[^\\\\$\\n]){1,${LONGEST}}?(?<!\\s)\\$(?![\\d\\p{L}])`,
].join('|'), 'gu')
/** Where a formula begins whose end has not come. Before one sign of a dollar stands often an amount, so only one with a word of LaTeX behind it counts. */
function formulaFrom(text: string): number | null {
  const from = Math.max(0, text.length - FAR, text.lastIndexOf('\n\n'))
  const some = text.slice(from).replace(/`[^`\n]*`/g, (code) => '·'.repeat(code.length)).replace(FORMULA, (formula) => '·'.repeat(formula.length))
  const found = /\$\$|(?<!\\)\\[([]|(?<!\\)\$(?!\s|\$|\d[\d.,]*(?:\s|$))(?=[^$\n]{0,60}\\[A-Za-z]|\\?$)/.exec(some)
  return found && some.length - found.index < LONGEST ? from + found.index : null
}

const LABEL = `[^[\\]\\n]{0,${FAR}}`
/** What stands at the end and is no word yet: a sign of a source, a box, the address of a link, half a tag, and a little sign above or below the line. */
const HALF: ReadonlyArray<[RegExp, string]> = [
  [/ ?!?\[(?:s(?:o(?:u(?:r(?:c(?:e(?: \d{0,6})?)?)?)?)?)?|\^[^\]\s]{0,60}|[xX ]|)$/, ''],
  [new RegExp(`(?<!\\\\)!?\\[(${LABEL})\\](?:\\([^\\s()]{0,${FAR}}(?:\\([^\\s()]{0,${FAR}}\\)?[^\\s()]{0,${FAR}})?(?:\\s"[^"\\n]{0,200}"?)?|\\[[^\\]\\n]{0,60})$`), '$1'],
  [new RegExp(`(?<!\\\\)!?\\[(?!source \\d+\\]|\\^|[xX ]?\\]|\\d+\\])(${LABEL})\\]?$`), '$1'],
  [/<((?:https?:|mailto:)[^\s<>]{0,1500})$/, '$1'],
  [/<(?:!-{0,2}[^>]{0,300}|\/?(?:[a-z][a-z0-9]{0,9}(?:\s[^<>\n]{0,300})?)?\/?)$/i, ''],
  [/(?:\\|(?<=\p{L})~[\p{L}\p{N}]{0,4}|\^(?:[{(][^})\s]{0,8})?|(?<!\S)[$~])$/u, ''],
]

/** One line with an end for each sign that has none yet. */
function closed(line: string): string {
  const words = HALF.reduce((left, [half, rest]) => left.replace(half, rest), line)
  const open: string[] = []
  /** Up to here, nothing but the beginning of a sign stands at the end. */
  let end = words.length
  for (const sign of words.replace(FORMULA, (formula) => '·'.repeat(formula.length)).matchAll(/\\.|`+|\*{1,3}|_{1,2}|~~|<\/?[a-z][a-z0-9]{0,9}(?:\s[^<>]{0,300})?>/gi)) {
    const [raw] = sign
    if (raw.startsWith('\\') || (open.at(-1)?.startsWith('`') && raw !== open.at(-1))) continue
    if (raw.startsWith('<')) {
      const tag = saysTag(raw)
      if (tag?.is === 'begin') open.push(`</${tag.name}>`)
      else if (tag?.is === 'end' && open.includes(`</${tag.name}>`)) open.length = open.lastIndexOf(`</${tag.name}>`)
      continue
    }
    const behind = sign.index + raw.length
    const [left, right] = [words[sign.index - 1] ?? ' ', words[behind] ?? '']
    // the first part of the one that ends the words
    if (right === '' && open.at(-1)?.startsWith(raw) && open.at(-1) !== raw) {
      end = sign.index
      continue
    }
    if (raw === '***' && !open.includes(raw) && open.includes('*') && open.includes('**')) {
      open.length = Math.min(open.lastIndexOf('*'), open.lastIndexOf('**'))
      continue
    }
    const at = open.lastIndexOf(raw)
    if (at >= 0 && /\S/.test(left)) open.length = at
    // the beginning of a sign
    else if (right === '') end = sign.index
    else if (/\S/.test(right) && !(raw.startsWith('_') && /[\p{L}\p{N}]/u.test(left)) && !(raw === '*' && /[\w)]/.test(left))) open.push(raw)
  }
  const said = words.slice(0, end)
  return open.length === 0 ? said : `${said.trimEnd()}${open.toReversed().join('')}`
}

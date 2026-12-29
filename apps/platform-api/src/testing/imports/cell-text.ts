/**
 * DBR-7: the text of a cell as a test case has it. The tools keep formatted text as HTML and export it as such; what the case's
 * page draws of it stays (`**bold**`, `*italic*`, links, lists, lines), and the rest of the markup goes. A cell without markup
 * stays as it is, so that `<user name>` is not lost. Then the steps that one cell holds. Pure.
 */
import { childrenOf, isElement, isText, parseHtml, type HtmlElement, type HtmlNode } from '@nexgile/file-readers/html-dom'

const MARKUP = /<\/?(?:p|br|div|span|b|strong|i|em|u|s|ul|ol|li|table|thead|tbody|tr|td|th|a|font|h[1-6]|pre|code|img|hr|sub|sup|blockquote)(?:\s[^<>]*)?\/?>/i
const BLOCKS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'pre', 'blockquote'])
const LINES = new Set(['div', 'tr', 'hr'])
/** Their words are none of the text. */
const SILENT = new Set(['script', 'style', 'head', 'title', 'template'])
/** What the page draws in a text, and would show as signs in a title. */
const UNMARKED = new Set(['b', 'strong', 'i', 'em', 'a'])
const ADDRESS = /^https?:\/\/[^\s()]+$/i

/** `**bold**` with the spaces outside of it; the page draws a mark only within a line. */
function marked(inner: string, mark: string): string {
  const [, before, words, after] = /^(\s*)([\s\S]*\S|)(\s*)$/.exec(inner) as unknown as [string, string, string, string]
  return words === '' || /[\n*]/.test(words) ? inner : `${before}${mark}${words}${mark}${after}`
}

const insideOf = (el: HtmlElement, isPlain = false): string => childrenOf(el).map((node) => wordsOf(node, isPlain)).join('')
const itemsOf = (list: HtmlElement): HtmlElement[] => childrenOf(list).filter((el): el is HtmlElement => isElement(el) && el.localName === 'li')

function wordsOf(node: HtmlNode, isPlain: boolean): string {
  if (isText(node)) return (node as { data?: string }).data!.replace(/\s+/g, ' ')
  if (!isElement(node)) return ''
  const name = node.localName
  if (SILENT.has(name)) return ''
  if (name === 'br') return '\n'
  if (name === 'img') return node.getAttribute('alt') ?? ''
  if (name === 'ul' || name === 'ol') {
    const items = itemsOf(node).map((item, i) => `${name === 'ol' ? `${i + 1}.` : '-'} ${insideOf(item, isPlain).replace(/\s+/g, ' ').trim()}`)
    return `\n${items.join('\n')}\n`
  }
  const inner = insideOf(node, isPlain)
  if (isPlain && UNMARKED.has(name)) return inner
  if (name === 'b' || name === 'strong') return marked(inner, '**')
  if (name === 'i' || name === 'em') return marked(inner, '*')
  if (name === 'td' || name === 'th') return `${inner.trim()} `
  if (name === 'a') {
    const address = node.getAttribute('href') ?? ''
    return ADDRESS.test(address) && inner.trim() !== '' && inner.trim() !== address && !/[[\]\n]/.test(inner) ? `[${inner.trim()}](${address})` : inner
  }
  if (BLOCKS.has(name)) return `\n\n${inner}\n\n`
  return LINES.has(name) ? `\n${inner}\n` : inner
}

/** What a cell says, without its markup. `isPlain`: also without Markdown, for a title or another line that is drawn as it is. */
export function cellText(cell: string, isPlain = false): string {
  if (!MARKUP.test(cell)) return cell
  // a tool that breaks its lines with line breaks and still writes tags means both
  const html = /<(?:p|br|div|li|tr)\b/i.test(cell) ? cell : cell.replaceAll('\n', '<br>')
  return insideOf(parseHtml(`<div>${html}</div>`), isPlain)
    .replace(/(?:(?<![^\S\n])[^\S\n]+)?\n[^\S\n]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[^\S\n]{2,}/g, ' ')
    // written as numbers, `&#1;`
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .toWellFormed()
    .trim()
}

/** `1. Open`, `2) Pay`, `Step 3: Leave`; not `1.5 seconds`. */
const NUMBERED = /^\s*(?:(?:step|schritt)\s*)?(\d{1,3})\s*[.):-](?!\d)\s*(.*)$/i

/** The parts of a cell that holds several: by their numbers from `from` on when it numbers them, by its lines otherwise. */
function partsOf(text: string): { from: number | null; parts: string[] } {
  const lines = text.split('\n')
  const first = NUMBERED.exec(lines.find((l) => l.trim() !== '') ?? '')
  if (!first) return { from: null, parts: lines.map((l) => l.replace(/^\s*[-*•]\s+/, '').trim()).filter((l) => l !== '') }
  const parts: string[] = []
  let next = Number(first[1])
  for (const line of lines) {
    const m = NUMBERED.exec(line)
    // a number inside a step does not begin another one
    if (m && Number(m[1]) === next) {
      parts.push(m[2]!)
      next++
    } else if (parts.length > 0) parts[parts.length - 1] += `\n${line}`
  }
  return { from: Number(first[1]), parts: parts.map((p) => p.trim()) }
}

/**
 * The steps of a cell for the actions and one for the expected results. The results belong to the steps by their numbers; without
 * any, one for each step when there are as many, and otherwise all to the last step, where the whole test's result is seen. A cell
 * with the test data is read the same way; what belongs to no step is needed from the first on (`rest`).
 */
export function stepsOfCell(action: string, expected: string, rest: 'first' | 'last' = 'last'): Array<{ action: string; expected: string }> {
  const { from: start, parts: actions } = partsOf(action)
  if (actions.length === 0) return expected.trim() === '' ? [] : [{ action: '', expected: expected.trim() }]
  const steps = actions.map((a) => ({ action: a, expected: '' }))
  const { from, parts: results } = partsOf(expected)
  const first = from === null ? 0 : from - (start ?? 1)
  if (results.length === steps.length || (from !== null && first >= 0 && first + results.length <= steps.length)) results.forEach((r, i) => (steps[(results.length === steps.length ? 0 : first) + i]!.expected = r))
  else steps[rest === 'first' ? 0 : steps.length - 1]!.expected = expected.trim()
  return steps
}

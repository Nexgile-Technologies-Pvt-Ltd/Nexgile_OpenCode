/**
 * A page of HTML as one file (BLD-5): with its look, its title and its language in it, readable on paper and on a telephone, and right for whoever has it read
 * out. A text and a list become one here. Whatever stands in them, only words come out: nothing of it is HTML.
 */
import { type AiMark, markOfPage } from '../ai-mark/index.ts'
import { startOf } from '../cut/index.ts'
import type { Json } from '../schema/values.ts'
import { cleanHtml, type CleanOptions, escapedText, escapedValue, schemeOf, type TakenOut } from '../html/index.ts'
import { type HtmlRules, isMissing, NotWritten, textOfValue, type Writing } from './data.ts'
import { type Block, blocksOf, plainWords, runsLeft, type Words } from './markdown.ts'
import type { RowsToWrite } from './write.ts'

const LETTERS = "font:16px/1.6 system-ui,-apple-system,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif"
/** What every page gets, also one with a look of its own, before that: a picture is not wider than the page, and nothing is torn apart on paper. */
const ALWAYS = `img,svg{max-width:100%;height:auto}
@page{margin:18mm 16mm}
@media print{tr,img,svg,figure,blockquote{break-inside:avoid}h1,h2,h3,h4{break-after:avoid}thead{display:table-header-group}}`
/** The look of a page that brings none. */
const LOOK = `:root{color-scheme:light}
body{${LETTERS};max-width:46rem;margin:2rem auto;padding:0 1rem;color:#1a1c1e;background:#fff;overflow-wrap:anywhere}
h1,h2,h3,h4,h5,h6{line-height:1.25;margin:1.6em 0 .5em}h1{font-size:1.9rem;margin-top:0}h2{font-size:1.4rem}h3{font-size:1.15rem}h4,h5,h6{font-size:1rem}
a{color:#0b57a4}
.wide{overflow-x:auto;margin:1rem 0}
table{border-collapse:collapse;width:100%;overflow-wrap:normal}
th,td{border:1px solid #c6c9cc;padding:.4rem .7rem;text-align:start;vertical-align:top}
th{background:#f2f3f4}
.end{text-align:end;font-variant-numeric:tabular-nums}
.middle{text-align:center}
blockquote{margin:1rem 0;padding:.1rem 1rem;border-inline-start:4px solid #c6c9cc}
pre{overflow-x:auto;background:#f2f3f4;padding:.8rem}
hr{border:0;border-top:1px solid #c6c9cc;margin:2rem 0}
@media print{body{max-width:none;margin:0;padding:0;font-size:11pt}.wide,pre{overflow:visible}pre{white-space:pre-wrap}a[href^="http"]::after{content:" (" attr(href) ")"}}`

export interface PageParts {
  title: string
  language: string
  direction: string | null
  /** The styles and the scripts of its head, each with its tag. Empty: it gets our look. */
  head: string
  bodyTag: string
  body: string
  rules: HtmlRules
  mark: AiMark | undefined
}

/** The whole page. It asks for nothing from outside but the pictures of the hosts that the package names, wherever somebody opens it. */
export function pageOf({ title, language, direction, head, bodyTag, body, rules: { scripts = false, picturesFrom = [] }, mark }: PageParts): string {
  const policy = `default-src 'none'; style-src 'unsafe-inline'; img-src ${['data:', ...picturesFrom.map((host) => `https://${host}`)].join(' ')}${scripts ? "; script-src 'unsafe-inline'" : ''}; form-action 'none'; base-uri 'none'`
  return `<!DOCTYPE html>
<html lang="${escapedValue(language)}"${direction === null ? '' : ` dir="${direction}"`}>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="viewport" content="width=device-width, initial-scale=1">${mark ? `\n${markOfPage(mark)}` : ''}
<title>${escapedText(title)}</title>
<style>
${ALWAYS}
</style>
${/<style\b/.test(head) ? head : `<style>\n${LOOK}\n</style>${head}`}
</head>
${bodyTag}
${body}
</body>
</html>
`
}

/** Where a link of a file may lead. One without a scheme leads to where the page itself is. */
const SCHEMES: readonly (string | null)[] = ['https', 'http', 'mailto', 'tel', null]
const linkOf = (address: string): string | null => (SCHEMES.includes(schemeOf(address)) ? address.replaceAll(' ', '%20') : null)

/** Collects the pictures that a page wants and gives the ones that are there. */
export class Pictures {
  readonly needs = new Set<string>()
  private readonly there: Readonly<Record<string, string>> | undefined
  constructor(there: Writing['pictures']) {
    this.there = there
  }
  /** What stands in the page until it is looked through for the last time. `said`: the place, for a person. */
  take(value: string, said: string): string {
    const id = value.trim()
    // an address, which is looked at like that of every other picture
    if (schemeOf(id) !== null || id.startsWith('//')) return id
    if (this.there === undefined) this.needs.add(id)
    else if (!Object.hasOwn(this.there, id)) throw new NotWritten(`There is no picture “${id.length > 60 ? `${startOf(id, 60)}…` : id}” in this case that can stand in a page${said === '' ? '' : `, for ${said}`}.`)
    return `${OWN}${id}`
  }
  get(address: string): string | null {
    const id = address.startsWith(OWN) ? address.slice(OWN.length) : null
    return id !== null && this.there !== undefined && Object.hasOwn(this.there, id) ? this.there[id]! : null
  }
}
const OWN = 'picture:'

/** What may stand in a file that people get: links that lead somewhere, and pictures from the hosts that the package names. */
export const rulesOfFile = ({ picturesFrom = [] }: HtmlRules, pictures?: Pictures): Pick<CleanOptions, 'link' | 'picture' | 'wordsForPictures'> => ({
  wordsForPictures: true,
  link: linkOf,
  picture(address) {
    const own = pictures?.get(address)
    if (own) return own
    if (!/^https:/i.test(address) || !URL.canParse(address)) return null
    const { host, username, password, href } = new URL(address)
    return username === '' && password === '' && picturesFrom.includes(host) ? href : null
  },
})

export type WrittenPage = { ok: true; bytes: Uint8Array; out: TakenOut[] } | { ok: false; message: string; needs?: string[] }

/** The page as a file. What values have brought into it goes through the same list as a template does. */
export function finished(parts: Omit<PageParts, 'bodyTag' | 'body'> & { inside: string }, pictures: Pictures, isScript: CleanOptions['script'], before: readonly TakenOut[] = []): WrittenPage {
  if (pictures.needs.size > 0) return { ok: false, message: 'The pictures of the page are missing.', needs: [...pictures.needs] }
  const { bodyTag, body, out } = cleanHtml(parts.inside, { ...rulesOfFile(parts.rules, pictures), ...(isScript && { script: isScript }) })
  return { ok: true, bytes: new TextEncoder().encode(pageOf({ ...parts, bodyTag, body })), out: [...before, ...out] }
}

// --- Markdown ---------------------------------------------------------------------------------------------------------------------------------

const lines = (text: string): string => escapedText(text).replaceAll('\n', '<br>')
const directionOf = (words: readonly Words[]): string => (runsLeft(plainWords(words)) ? ' dir="rtl"' : '')

/** `pictures`: null where a picture has no place, so its words stand there. */
export function wordsInHtml(words: readonly Words[], pictures: Pictures | null): string {
  let text = ''
  for (let at = 0; at < words.length; at++) {
    const one = words[at]!
    // the words of one link belong together, also when some of them are bold
    let end = at + 1
    while (one.href !== undefined && words[end]?.href === one.href) end++
    const inside = words.slice(at, end).map((word) => letters(word, pictures)).join('')
    text += one.href === undefined ? inside : `<a href="${escapedValue(one.href)}">${inside}</a>`
    at = end - 1
  }
  return text
}
function letters({ text, bold, italic, struck, underlined, code, up, down, picture }: Words, pictures: Pictures | null): string {
  if (picture !== undefined && pictures !== null) return `<img src="${escapedValue(pictures.take(picture, `the picture “${text}”`))}" alt="${escapedValue(text)}">`
  let written = lines(picture === undefined ? text : text.trim() === '' ? '[Picture]' : `[Picture: ${text}]`)
  if (code) written = `<code>${written}</code>`
  if (up || down) written = up ? `<sup>${written}</sup>` : `<sub>${written}</sub>`
  if (underlined) written = `<u>${written}</u>`
  if (struck) written = `<del>${written}</del>`
  if (italic) written = `<em>${written}</em>`
  return bold ? `<strong>${written}</strong>` : written
}

/** `paragraph`: the tag with which a paragraph begins, when somebody has given it a look. */
export function blocksInHtml(blocks: readonly Block[], pictures: Pictures | null, paragraph = '<p>'): string {
  const written: string[] = []
  const open: Array<{ list: number; tag: 'ul' | 'ol' }> = []
  let quoted = 0
  const closeTo = (depth: number): void => {
    while (open.length > depth) written.push(`</li></${open.pop()!.tag}>`)
  }
  const quoteTo = (depth: number): void => {
    for (; quoted < depth; quoted++) written.push('<blockquote>')
    for (; quoted > depth; quoted--) written.push('</blockquote>')
  }
  const begin = (one: { list: number; isNumbered: boolean; from: number }): void => {
    const tag = one.isNumbered ? 'ol' : 'ul'
    written.push(`<${tag}${one.isNumbered && one.from !== 1 ? ` start="${one.from}"` : ''}>`)
    open.push({ list: one.list, tag })
  }
  for (const block of blocks) {
    if (block.kind === 'entry') {
      if (open.length === 0) quoteTo(0)
      closeTo(block.depth + 1)
      if (open.length === block.depth + 1 && open.at(-1)!.list !== block.list) closeTo(block.depth)
      if (open.length === block.depth + 1) written.push('</li>')
      // a list deeper than the one around it has an entry around it in each case
      while (open.length <= block.depth) {
        if (open.length < block.depth) { begin({ ...block, isNumbered: false }); written.push('<li>') } else begin(block)
      }
      written.push(`<li${directionOf(block.words)}>${wordsInHtml(block.words, pictures)}`)
      continue
    }
    closeTo('depth' in block ? block.depth : 0)
    quoteTo(block.kind === 'paragraph' && open.length === 0 ? block.quoted : 0)
    switch (block.kind) {
      case 'heading': written.push(`<h${block.level}${directionOf(block.words)}>${wordsInHtml(block.words, pictures)}</h${block.level}>`); break
      case 'paragraph': written.push(`${paragraph.replace(/>$/, () => `${/\sdir=/.test(paragraph) ? '' : directionOf(block.words)}>`)}${wordsInHtml(block.words, pictures)}</p>`); break
      case 'code': written.push(`<pre><code>${escapedText(block.text)}</code></pre>`); break
      case 'line': written.push('<hr>'); break
      case 'table': written.push(tableInHtml(block.head.map((words, at) => ({ html: wordsInHtml(words, pictures), says: plainWords(words), side: SIDES[block.sides[at] ?? 'left'] })), block.rows.map((cells) => cells.map((words) => wordsInHtml(words, pictures)))))
    }
  }
  closeTo(0)
  quoteTo(0)
  return written.join('\n').replaceAll(/\n(?=<\/li>)/g, '')
}
const SIDES = { left: '', center: 'middle', right: 'end' } as const

/** It scrolls in its own place where it is wider than a telephone, so the keyboard has to reach it, and it has the names of its columns. */
function tableInHtml(head: ReadonlyArray<{ html: string; says: string; side: string }>, rows: ReadonlyArray<readonly string[]>): string {
  const look = (at: number): string => (head[at]?.side ? ` class="${head[at].side}"` : '')
  const name = head.map(({ says }) => says.replace(/\s+/g, ' ').trim()).filter((text) => text !== '').join(', ')
  const [begin, end] = name === '' ? ['<div class="wide" tabindex="0">', '</div>'] : [`<section class="wide" tabindex="0" aria-label="${escapedValue(name)}">`, '</section>']
  return [
    begin, '<table>',
    `<thead><tr>${head.map(({ html }, at) => (html === '' ? `<td${look(at)}></td>` : `<th scope="col"${look(at)}>${html}</th>`)).join('')}</tr></thead>`,
    '<tbody>', ...rows.map((cells) => `<tr>${cells.map((cell, at) => `<td${look(at)}>${cell}</td>`).join('')}</tr>`), '</tbody>', '</table>', end,
  ].join('\n')
}

/** A page from Markdown. `isOurs`: whoever wrote the package wrote it too, so its links are links, and it can name pictures. A model gets neither. */
export function writeHtmlText(markdown: string, title: string, writing: Writing, isOurs: boolean): WrittenPage {
  return caught(() => {
    const pictures = new Pictures(writing.pictures)
    const blocks = blocksOf(markdown, { rich: isOurs })
    return finished({ title, mark: writing.mark, language: writing.language ?? 'en', direction: runsLeft(plainWords(blocks.flatMap((block) => ('words' in block ? block.words : [])).slice(0, 1))) ? 'rtl' : null, head: '', inside: `<body>\n<main>\n${blocksInHtml(blocks, isOurs ? pictures : null)}\n</main>\n</body>`, rules: { ...writing.html, scripts: false } }, pictures, undefined)
  })
}

const isObject = (value: Json | undefined): value is Record<string, Json> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** A list as a table on a page of its own. */
export function writeHtmlRows({ name, rows, fields }: RowsToWrite, writing: Writing): WrittenPage {
  return caught(() => {
    const cell = (value: Json | undefined, type: RowsToWrite['fields'][number]['type']): string => {
      if (isMissing(value)) return ''
      const text = typeof value === 'object' ? JSON.stringify(value) : textOfValue(value, type, writing)
      return runsLeft(text) ? `<bdi>${lines(text)}</bdi>` : lines(text)
    }
    const head = fields.map(({ heading, type }) => ({ html: lines(heading), says: heading, side: type.kind === 'money' || type.kind === 'decimal' || type.kind === 'whole' ? 'end' : '' }))
    const table = tableInHtml(head, (Array.isArray(rows) ? rows : []).map((row) => fields.map(({ field, type }) => cell(isObject(row) ? row[field] : undefined, type))))
    return finished({ title: name, mark: writing.mark, language: writing.language ?? 'en', direction: null, head: '', inside: `<body>\n<main>\n<h1${runsLeft(name) ? ' dir="rtl"' : ''}>${escapedText(name)}</h1>\n${table}\n</main>\n</body>`, rules: { ...writing.html, scripts: false } }, new Pictures(writing.pictures), undefined)
  })
}

export function caught(write: () => WrittenPage): WrittenPage {
  try {
    return write()
  } catch (error) {
    if (error instanceof NotWritten) return { ok: false, message: error.message }
    throw error
  }
}

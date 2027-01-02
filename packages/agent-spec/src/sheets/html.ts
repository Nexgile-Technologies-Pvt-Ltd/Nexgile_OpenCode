/** A document as a page of its own, to save it: from the parts of ../answer-text, so whatever its text says, only words come out of it. */
import { type Block, blocksOf, type Inline, TAGS, wayOf } from '../answer-text/index.ts'
import { escaped } from './escaped.ts'

const inline = (parts: readonly Inline[]): string => parts.map((part) => {
  switch (part.kind) {
    case 'text': return escaped(part.text).replaceAll('\n', '<br>')
    case 'code': return `<code>${escaped(part.text)}</code>`
    case 'source': return `<sup>[${part.number}]</sup>`
    default: return `<${TAGS[part.kind]}>${inline(part.inside)}</${TAGS[part.kind]}>`
  }
}).join('')

const way = (one: Block): string => {
  const letters = wayOf(one)
  return letters === undefined ? '' : ` dir="${letters}"`
}
/** `isWithin`: it begins on the side of the list or the quote around it, and its letters go their own way. */
function block(one: Block, isWithin = false): string {
  const words = (parts: readonly Inline[]): string => (isWithin ? `<bdi>${inline(parts)}</bdi>` : inline(parts))
  const dir = isWithin ? '' : ' dir="auto"'
  switch (one.kind) {
    case 'heading': return `<h${one.level}${dir}>${words(one.inside)}</h${one.level}>`
    case 'text': return `<p${dir}>${words(one.inside)}</p>`
    case 'quote': return `<blockquote${way(one)}>${one.blocks.map((inside) => block(inside, true)).join('')}</blockquote>`
    case 'code': return `<pre dir="ltr"><code>${escaped(one.text)}</code></pre>`
    case 'line': return '<hr>'
    case 'list': {
      const [first] = one.items
      const items = one.items.map(({ hasBox, blocks }) => `<li${hasBox ? ' style="list-style:none;margin-inline-start:-1.3em"' : ''}>${blocks.map((inside, at) => (at === 0 && inside.kind === 'text' ? `<bdi>${inline(inside.inside)}</bdi>` : block(inside, true))).join('')}</li>`).join('')
      return first?.number == null ? `<ul${way(one)}>${items}</ul>` : `<ol start="${first.number}"${way(one)}>${items}</ol>`
    }
    case 'table': {
      const look = (at: number): string => (one.atEnd?.includes(at) ? ' style="text-align:end"' : '')
      return `<table${way(one)}><thead><tr>${one.head.map((cell, at) => `<th${look(at)}><bdi>${inline(cell)}</bdi></th>`).join('')}</tr></thead><tbody>${one.rows.map((row) => `<tr>${row.map((cell, at) => `<td${look(at)}><bdi>${inline(cell)}</bdi></td>`).join('')}</tr>`).join('')}</tbody></table>`
    }
  }
}

const STYLE = 'body{font:16px/1.55 system-ui,sans-serif;max-width:46rem;margin:2rem auto;padding:0 1rem;color:#1a1c1e;background:#fff}table{border-collapse:collapse}th,td{border:1px solid #d5d7d8;padding:.3rem .6rem;text-align:start;vertical-align:top}pre{overflow:auto;background:#f4f5f5;padding:.8rem}img,svg{max-width:100%;height:auto}'
/** A whole page around something that is clean already. It asks for nothing from outside, wherever it is opened. */
export const wholePage = (title: string, body: string, language: string, style: string = STYLE): string =>
  `<!doctype html><html lang="${escaped(language)}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escaped(title)}</title><style>${style}</style></head><body>${body}</body></html>`

export const pageOfDocument = (title: string, text: string, language: string): string => wholePage(title, blocksOf(text).map((one) => block(one)).join('\n'), language)

/** A document as a page of its own, to save it: from the parts of ../answer-text, so whatever its text says, only words come out of it. */
import { type Block, blocksOf, type Inline } from '../answer-text/index.ts'
import { escaped } from './escaped.ts'

const inline = (parts: readonly Inline[]): string => parts.map((part) => {
  switch (part.kind) {
    case 'text': return escaped(part.text).replaceAll('\n', '<br>')
    case 'code': return `<code>${escaped(part.text)}</code>`
    case 'source': return `<sup>[${part.number}]</sup>`
    case 'strong': return `<strong>${inline(part.inside)}</strong>`
    case 'emphasis': return `<em>${inline(part.inside)}</em>`
    case 'struck': return `<del>${inline(part.inside)}</del>`
  }
}).join('')

function block(one: Block): string {
  switch (one.kind) {
    case 'heading': return `<h${one.level}>${inline(one.inside)}</h${one.level}>`
    case 'text': return `<p>${inline(one.inside)}</p>`
    case 'quote': return `<blockquote>${inline(one.inside)}</blockquote>`
    case 'code': return `<pre><code>${escaped(one.text)}</code></pre>`
    case 'line': return '<hr>'
    case 'list': {
      const [first] = one.items
      const items = one.items.map(({ blocks }) => `<li>${blocks.map((inside) => (inside.kind === 'text' ? inline(inside.inside) : block(inside))).join('')}</li>`).join('')
      return first?.number == null ? `<ul>${items}</ul>` : `<ol start="${first.number}">${items}</ol>`
    }
    case 'table': {
      const look = (at: number): string => (one.atEnd?.includes(at) ? ' style="text-align:right"' : '')
      return `<table><thead><tr>${one.head.map((cell, at) => `<th${look(at)}>${inline(cell)}</th>`).join('')}</tr></thead><tbody>${one.rows.map((row) => `<tr>${row.map((cell, at) => `<td${look(at)}>${inline(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table>`
    }
  }
}

const STYLE = 'body{font:16px/1.55 system-ui,sans-serif;max-width:46rem;margin:2rem auto;padding:0 1rem;color:#1a1c1e;background:#fff}table{border-collapse:collapse}th,td{border:1px solid #d5d7d8;padding:.3rem .6rem;text-align:start;vertical-align:top}pre{overflow:auto;background:#f4f5f5;padding:.8rem}img,svg{max-width:100%;height:auto}'
/** A whole page around something that is clean already. It asks for nothing from outside, wherever it is opened. */
export const wholePage = (title: string, body: string, language: string, style: string = STYLE): string =>
  `<!doctype html><html lang="${escaped(language)}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escaped(title)}</title><style>${style}</style></head><body>${body}</body></html>`

export const pageOfDocument = (title: string, text: string, language: string): string => wholePage(title, blocksOf(text).map(block).join('\n'), language)

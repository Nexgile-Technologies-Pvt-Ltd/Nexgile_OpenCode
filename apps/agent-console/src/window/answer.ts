/** What the agent says, from the parts that the reader of answers finds: nothing in it is a link, a picture or a program. It comes right behind the page (`page.ts`). */
import { type Block, blocksOf, type Inline, type Item, soFar, TAGS, wayOf } from '@nexgile/agent-spec/answer-text'
import { type Inside, make, typed } from './draw.ts'

const inline = (parts: readonly Inline[]): Inside[] =>
  parts.map((part) => {
    switch (part.kind) {
      case 'text': return typed(part.text)
      case 'code': return make('code', { translate: false }, typed(part.text))
      // what the agent has read is for the company to look at
      case 'source': return null
      default: return make(TAGS[part.kind], {}, ...inline(part.inside))
    }
  })

/** What stands within something larger begins on the side of that, and its letters go their own way. */
const own = (parts: readonly Inline[]): HTMLElement => make('bdi', {}, ...inline(parts))
const item = ({ blocks, hasBox }: Item): HTMLElement => make('li', hasBox ? { className: 'box' } : {}, ...blocks.map((one) => block(one, true)))
const row = (cells: readonly Inline[][], tag: 'th' | 'td', atEnd: readonly number[] = []): HTMLElement => make('tr', {}, ...cells.map((cell, at) => make(tag, atEnd.includes(at) ? { className: 'end' } : {}, own(cell))))

function block(one: Block, isWithin = false): HTMLElement {
  const dir = isWithin ? '' : 'auto'
  const words = (parts: readonly Inline[]): Inside[] => (isWithin ? [own(parts)] : inline(parts))
  switch (one.kind) {
    case 'text': return make('p', { dir }, ...words(one.inside))
    // it is one line of what somebody says, and no part of the page
    case 'heading': return make('p', { dir, className: 'heading' }, ...words(one.inside))
    case 'quote': return make('blockquote', { dir: wayOf(one) ?? '' }, ...one.blocks.map((inside) => block(inside, true)))
    case 'line': return make('hr')
    case 'code': return make('pre', { tabIndex: 0, dir: 'ltr' }, make('code', { translate: false }, typed(one.text)))
    case 'list': {
      const first = one.items[0]?.number ?? null
      const way = wayOf(one) ?? ''
      return first === null ? make('ul', { dir: way }, ...one.items.map(item)) : make('ol', { dir: way, start: first }, ...one.items.map(item))
    }
    // it scrolls to the side in a narrow window, so the keyboard has to reach it
    case 'table': return make('div', { className: 'table', tabIndex: 0, dir: wayOf(one) ?? '' }, make('table', {}, make('thead', {}, row(one.head, 'th', one.atEnd)), make('tbody', {}, ...one.rows.map((cells) => row(cells, 'td', one.atEnd)))))
  }
}

const SIGNS = / ?\[source \d{1,6}\]/g

/** What the agent says. `isWritten`: more of it is coming. */
export const drawn = (text: string, isWritten = false): HTMLElement[] => blocksOf((isWritten ? soFar(text) : text).replace(SIGNS, '')).map((one) => block(one))

/** Draws with the elements of the browser, and never from a text with HTML in it. */
import { type Block, blocksOf, type Inline, type Item } from '@nexgile/agent-spec/answer-text'
import { written } from '@nexgile/agent-spec/signs'
import { put } from './put.ts'

/** Without the signs that nobody sees: they could turn a word around, and a visitor cannot know what `[U+202E]` means. */
const seen = (text: string): string => written(text, () => '')

type Sets<Name extends keyof HTMLElementTagNameMap> = Partial<Omit<HTMLElementTagNameMap[Name], 'style'>>
export type Inside = Node | string | null | false

export function make<Name extends keyof HTMLElementTagNameMap>(tag: Name, set: Sets<Name> = {}, ...inside: Inside[]): HTMLElementTagNameMap[Name] {
  const made = put(document.createElement(tag), set)
  made.append(...inside.filter((one) => one !== null && one !== false))
  return made
}

/** Lines of 24 by 24. The words stand beside it, or in the name of the button around it. */
export function icon(...lines: string[]): SVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  for (const line of lines) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    path.setAttribute('d', line)
    svg.append(path)
  }
  return svg
}

const inline = (parts: readonly Inline[]): Inside[] =>
  parts.map((part) => {
    switch (part.kind) {
      case 'text': return seen(part.text)
      case 'code': return make('code', { translate: false }, seen(part.text))
      // what the agent has read is for the company to look at
      case 'source': return null
      default: return make(({ strong: 'strong', emphasis: 'em', struck: 's' } as const)[part.kind], {}, ...inline(part.inside))
    }
  })

const item = ({ blocks }: Item): HTMLElement => make('li', {}, ...blocks.map(block))
const row = (cells: readonly Inline[][], tag: 'th' | 'td'): HTMLElement => make('tr', {}, ...cells.map((cell) => make(tag, { dir: 'auto' }, ...inline(cell))))

function block(one: Block): HTMLElement {
  switch (one.kind) {
    case 'text': return make('p', { dir: 'auto' }, ...inline(one.inside))
    // it is one line of what somebody says, and no part of the page
    case 'heading': return make('p', { dir: 'auto', className: 'heading' }, ...inline(one.inside))
    case 'quote': return make('blockquote', { dir: 'auto' }, ...inline(one.inside))
    case 'line': return make('hr')
    case 'code': return make('pre', { tabIndex: 0 }, make('code', { translate: false }, seen(one.text)))
    case 'list': {
      const first = one.items[0]?.number ?? null
      return first === null ? make('ul', {}, ...one.items.map(item)) : make('ol', { start: first }, ...one.items.map(item))
    }
    // it scrolls to the side in a narrow window, so the keyboard has to reach it
    case 'table': return make('div', { className: 'table', tabIndex: 0 }, make('table', {}, make('thead', {}, row(one.head, 'th')), make('tbody', {}, ...one.rows.map((cells) => row(cells, 'td')))))
  }
}

/** `[source 3]`, also when only the beginning of it has come yet. */
const SIGNS = / ?\[source \d{1,6}\]| ?\[(?:s(?:o(?:u(?:r(?:c(?:e(?: \d{0,6})?)?)?)?)?)?)?$/g

/** What the agent says. */
export const drawn = (text: string): HTMLElement[] => blocksOf(text.replace(SIGNS, '')).map(block)

/** What somebody has typed, as it was typed. */
export const typed = seen

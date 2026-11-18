import { describe, expect, it } from 'bun:test'
import type { Element, Root } from 'hast'
import { createStreamFadeState, rehypeStreamFade } from '../rehypeStreamFade'

const text = (value: string) => ({ type: 'text' as const, value })
const el = (tagName: string, children: Element['children'], className?: string[]): Element =>
  ({ type: 'element', tagName, properties: className ? { className } : {}, children })

function run(tree: Root, state: ReturnType<typeof createStreamFadeState>): Root {
  const transform = (rehypeStreamFade as unknown as (o: { state: typeof state }) => (t: Root) => void)({ state })
  transform(tree)
  return tree
}

/** The text of every fading span, in order */
function faded(node: Root | Element): string[] {
  const out: string[] = []
  for (const child of node.children) {
    if (child.type !== 'element') continue
    const cls = child.properties?.className
    if (child.tagName === 'span' && Array.isArray(cls) && cls.some(c => String(c).startsWith('stream-fade'))) {
      out.push(child.children.map(c => (c.type === 'text' ? c.value : '')).join(''))
    } else {
      out.push(...faded(child))
    }
  }
  return out
}

describe('rehypeStreamFade', () => {
  it('fades nothing on the first render (text already there shows at once)', () => {
    const state = createStreamFadeState()
    const tree = run({ type: 'root', children: [el('p', [text('Hello there')])] }, state)
    expect(faded(tree)).toEqual([])
    expect(state.shown).toBe('Hello there'.length)
  })

  it('fades only the text new since the last render', () => {
    const state = createStreamFadeState()
    run({ type: 'root', children: [el('p', [text('Hello')])] }, state)
    const tree = run({ type: 'root', children: [el('p', [text('Hello there')]), el('p', [text('Next')])] }, state)
    expect(faded(tree)).toEqual([' there', 'Next'])
  })

  it('takes turns between the two fade classes, so a reused span fades again', () => {
    const state = createStreamFadeState()
    run({ type: 'root', children: [el('p', [text('a')])] }, state)
    const second = run({ type: 'root', children: [el('p', [text('a b')])] }, state)
    const third = run({ type: 'root', children: [el('p', [text('a b c')])] }, state)
    const classOf = (tree: Root) => ((tree.children[0] as Element).children[1] as Element).properties?.className
    expect(classOf(second)).not.toEqual(classOf(third))
  })

  it('never wraps code or math, whose renderers read their text as a string', () => {
    const state = createStreamFadeState()
    run({ type: 'root', children: [] }, state)
    const tree = run({
      type: 'root',
      children: [
        el('pre', [el('code', [text('const x = 1')])]),
        el('p', [text('see '), el('code', [text('x')]), text(' and '), el('span', [text('E=mc2')], ['katex'])]),
      ],
    }, state)
    expect(faded(tree)).toEqual(['see ', ' and '])
  })

  it('leaves whitespace between blocks alone (a span may not sit in a list or a table row)', () => {
    const state = createStreamFadeState()
    run({ type: 'root', children: [] }, state)
    const tree = run({ type: 'root', children: [el('ul', [text('\n'), el('li', [text('item')]), text('\n')])] }, state)
    expect(faded(tree)).toEqual(['item'])
    const ul = tree.children[0] as Element
    expect(ul.children.filter(c => c.type === 'element').map(c => (c as Element).tagName)).toEqual(['li'])
  })
})

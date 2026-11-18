/**
 * rehypeStreamFade - a streaming answer's new words fade in, as in Claude's apps.
 *
 * Each render, the text past what the previous render showed (counted in the rendered text, so
 * markdown syntax never shifts it) is wrapped in a `<span class="stream-fade-a|b">` whose CSS
 * fades it in (base.css). The two classes take turns render by render: React may reuse last
 * render's span for the next words, and only a changed animation name starts the fade again.
 *
 * Code (`pre`, `code`) and math are never wrapped: their renderers read their text as a string.
 * Whitespace between blocks is not wrapped either (a span may not sit in a list or a table row).
 */

import type { Plugin } from 'unified'
import type { Element, ElementContent, Root, RootContent } from 'hast'

/** What the previous render showed; kept by the Markdown that runs the plugin. */
export interface StreamFadeState {
  /** Characters of rendered text the previous render had; `Infinity` until the first render */
  shown: number
  /** Which of the two fade classes this render uses */
  flip: boolean
}

export function createStreamFadeState(): StreamFadeState {
  return { shown: Number.POSITIVE_INFINITY, flip: false }
}

const NEVER_WRAPPED = new Set(['pre', 'code', 'svg', 'math', 'script', 'style'])

function isNeverWrapped(element: Element): boolean {
  if (NEVER_WRAPPED.has(element.tagName)) return true
  const className = element.properties?.className
  return Array.isArray(className) && className.some(c => typeof c === 'string' && c.startsWith('katex'))
}

export const rehypeStreamFade: Plugin<[{ state: StreamFadeState }], Root> = ({ state }) => (tree) => {
  const from = state.shown
  const fadeClass = state.flip ? 'stream-fade-b' : 'stream-fade-a'
  let seen = 0

  const walk = (parent: Root | Element, skip: boolean): void => {
    const next: Array<RootContent | ElementContent> = []
    for (const child of parent.children) {
      if (child.type === 'text') {
        const start = seen
        seen += child.value.length
        if (skip || seen <= from || child.value.trim().length === 0) {
          next.push(child)
          continue
        }
        const cut = Math.max(0, from - start)
        if (cut > 0) next.push({ type: 'text', value: child.value.slice(0, cut) })
        next.push({
          type: 'element',
          tagName: 'span',
          properties: { className: [fadeClass] },
          children: [{ type: 'text', value: child.value.slice(cut) }],
        })
        continue
      }
      if (child.type === 'element') walk(child, skip || isNeverWrapped(child))
      next.push(child)
    }
    parent.children = next as typeof parent.children
  }

  walk(tree, false)
  state.shown = seen
  state.flip = !state.flip
}

/**
 * Arabic, Hebrew and the other scripts that run from right to left: each block of an answer whose words are in one of them gets `dir="rtl"`, so that its lines begin at the right, a full stop
 * stands at their end, the marks of a list stand before its items, and a table begins with its first column.
 *
 * Not the browser's `dir="auto"`, which goes by the first letter alone: "React يوفر…" would run from the left. Here a block goes by most of its letters, without those of code. A block inside
 * another one says so only when it is different.
 */
import type { Plugin } from 'unified'
import type { Element, Nodes, Root } from 'hast'

const SCRIPTS = '\\p{Script=Arabic}\\p{Script=Hebrew}\\p{Script=Syriac}\\p{Script=Thaana}\\p{Script=Nko}\\p{Script=Adlam}'
const RTL_LETTER = new RegExp(`[${SCRIPTS}]`, 'u')
const RTL_LETTERS = new RegExp(`(?=\\p{L})[${SCRIPTS}]`, 'gu')
const LETTERS = /\p{L}/gu
/** So much of a block's letters: a sentence in Arabic about `React Router` and GitHub Actions is still one in Arabic. */
const SHARE = 0.4

const BLOCKS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'blockquote', 'table', 'th', 'td'])
const WITHOUT_WORDS = new Set(['pre', 'code', 'svg', 'math', 'script', 'style'])

/** Whether a text can have a block that runs from the right at all: most have none, and are left alone. */
export const hasRtlLetters = (text: string): boolean => RTL_LETTER.test(text)

const count = (text: string, letters: RegExp): number => text.match(letters)?.length ?? 0

function wordsOf(node: Nodes): string {
  if (node.type === 'text') return node.value
  if (!('children' in node) || (node.type === 'element' && WITHOUT_WORDS.has(node.tagName))) return ' '
  return node.children.map(wordsOf).join('')
}

/** The direction that most letters of a text run in; undefined where it has none. */
export function directionOf(text: string): 'rtl' | 'ltr' | undefined {
  const all = count(text, LETTERS)
  return all === 0 ? undefined : count(text, RTL_LETTERS) >= all * SHARE ? 'rtl' : 'ltr'
}

export const rehypeDirection: Plugin<[], Root> = () => (tree) => {
  const walk = (parent: Root | Element, outer: 'rtl' | 'ltr'): void => {
    for (const child of parent.children) {
      if (child.type !== 'element' || WITHOUT_WORDS.has(child.tagName)) continue
      const own = (BLOCKS.has(child.tagName) && directionOf(wordsOf(child))) || outer
      if (own !== outer) child.properties = { ...child.properties, dir: own }
      walk(child, own)
    }
  }
  walk(tree, 'ltr')
}

/**
 * What Markdown cannot say of a document in which somebody types right now: the space at the end of a line, before its next word, and the empty line
 * that was just begun. A text of the whole document that is written over the live one (an import from a repository) knows nothing of them, and would take
 * them away under the cursor: "typed by " and then "hand" became "typed byhand". So a block that says the same in both stays as it stands.
 */
import { Fragment, type Node as ProseMirrorNode } from '@tiptap/pm/model'
import { N, SOURCE_ATTRS } from '../nodes.ts'

const SOURCES: ReadonlySet<string> = new Set(SOURCE_ATTRS)
const childrenOf = (node: ProseMirrorNode): ProseMirrorNode[] => Array.from({ length: node.childCount }, (_, i) => node.child(i))
const isEmptyLine = (node: ProseMirrorNode): boolean => node.type.name === N.paragraph && childrenOf(node).every((child) => child.isText && child.text!.trim() === '')

/** Whether the node holds something that Markdown does not say: most documents do not, and then nothing has to be compared. */
function hasUnsaid(node: ProseMirrorNode): boolean {
  if (node.isLeaf || node.type.spec.code) return false
  if (!node.isTextblock) return childrenOf(node).some((child) => (node.childCount > 1 && isEmptyLine(child)) || hasUnsaid(child))
  const { firstChild: first, lastChild: last } = node
  return last?.type.name === N.hardBreak || /^\s/.test(first?.text ?? '') || /\s$/.test(last?.text ?? '')
}

/** What a node says in Markdown, whatever its source was; the same string: the same words. */
function saidBy(node: ProseMirrorNode): string {
  const attrs = JSON.stringify(Object.entries(node.attrs).filter(([name]) => !SOURCES.has(name)))
  const marks = JSON.stringify(node.marks.map((mark) => mark.toJSON()))
  if (node.isText) return JSON.stringify([node.text, marks])
  const children = childrenOf(node)
  if (!node.isTextblock) return `${node.type.name}${attrs}${marks}(${children.filter((child) => !isEmptyLine(child)).map(saidBy).join()})`
  if (node.type.spec.code) return `${node.type.name}${attrs}${marks}${JSON.stringify(node.textContent)}`
  const parts = children.map((child) => ({ child, text: child.isText ? child.text! : null }))
  while (parts.length > 0 && (parts.at(-1)!.text?.trim() === '' || parts.at(-1)!.child.type.name === N.hardBreak)) parts.pop()
  while (parts[0]?.text?.trim() === '') parts.shift()
  if (parts[0]?.text) parts[0].text = parts[0].text.trimStart()
  if (parts.at(-1)?.text) parts.at(-1)!.text = parts.at(-1)!.text!.trimEnd()
  return `${node.type.name}${attrs}${marks}[${parts.map(({ child, text }) => (text === null ? saidBy(child) : JSON.stringify([text, child.marks.map((mark) => mark.toJSON())]))).join()}]`
}

/** Enough to tell which block is which; whether both say the same is asked only where something is to be kept. */
const wordsOf = (node: ProseMirrorNode): string => `${node.type.name} ${node.textContent.replace(/\s+/g, '')}`

/** Which of `a` has the words of each of `b`, in order: the common start and end first, then the first that was not taken yet. */
function partners(a: readonly string[], b: readonly string[]): number[] {
  const from = b.map(() => -1)
  let [start, aEnd, bEnd] = [0, a.length, b.length]
  while (start < aEnd && start < bEnd && a[start] === b[start]) from[start] = start++
  while (aEnd > start && bEnd > start && a[aEnd - 1] === b[bEnd - 1]) from[--bEnd] = --aEnd
  const places = new Map<string, number[]>()
  for (let i = aEnd - 1; i >= start; i--) {
    const at = places.get(a[i]!)
    if (at) at.push(i)
    else places.set(a[i]!, [i])
  }
  let last = start - 1
  for (let j = start; j < bEnd; j++) {
    const at = places.get(b[j]!)
    while (at && at.length > 0 && at.at(-1)! <= last) at.pop()
    if (at && at.length > 0) from[j] = last = at.pop()!
  }
  return from
}

/** The children of `next`, with what those of `current` hold and Markdown does not say. */
function withUnsaidOf(current: ProseMirrorNode, next: ProseMirrorNode): ProseMirrorNode[] {
  const all = childrenOf(current)
  /** The empty lines after each of the others; those at the very start are at -1. */
  const empty = new Map<number, ProseMirrorNode[]>()
  const a: ProseMirrorNode[] = []
  for (const child of all) {
    if (isEmptyLine(child)) empty.set(a.length - 1, [...(empty.get(a.length - 1) ?? []), child])
    else a.push(child)
  }
  const b = childrenOf(next).filter((child) => !isEmptyLine(child))
  // an empty line that the text has itself, as the one of an item without words, is not for here
  if (b.length !== next.childCount || b.length === 0) return childrenOf(next)
  const from = partners(a.map(wordsOf), b.map(wordsOf))
  const out: ProseMirrorNode[] = [...(from[0] === 0 ? (empty.get(-1) ?? []) : [])]
  for (const [j, block] of b.entries()) {
    let i = from[j]!
    if (i < 0) {
      // one that changed, alone between two that did not: a list of which another item changed, and somebody types in this one
      const [before, after] = [j === 0 ? -1 : from[j - 1]!, j === b.length - 1 ? a.length : from[j + 1]!]
      if ((j === 0 || before >= 0) && after === before + 2) i = before + 1
    }
    const was = a[i]
    if (!was || was.type !== block.type || !hasUnsaid(was)) out.push(block)
    else if (saidBy(was) === saidBy(block)) out.push(block.type.create(block.attrs, was.content, block.marks))
    else out.push(block.isTextblock ? block : block.type.create(block.attrs, Fragment.from(withUnsaidOf(was, block)), block.marks))
    if (was) out.push(...(empty.get(i) ?? []))
  }
  return out
}

/** `next`, with what `current` holds and Markdown does not say, wherever both say the same; `next` itself when there is nothing of that kind. */
export const withUnsaid = (current: ProseMirrorNode, next: ProseMirrorNode): ProseMirrorNode =>
  hasUnsaid(current) ? next.type.create(next.attrs, Fragment.from(withUnsaidOf(current, next)), next.marks) : next

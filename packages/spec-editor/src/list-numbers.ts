/**
 * The numbers of a numbered list as its Markdown has them. The number of a criterion is its id (`AC-MAT-001.2`), so a list may
 * count 1, 2, 5: an item then has its number of its own (`number`), and the list the one of its first item (`start`).
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { Transaction } from '@tiptap/pm/state'

/** The numbers of an ordered list's items as the serializer writes them: the first is the start, others their own or the one after. */
export function listNumbers(list: ProseMirrorNode): number[] {
  const out: number[] = []
  list.forEach((item, _offset, index) => {
    const own = item.attrs.number
    const number = index === 0 ? Number(list.attrs.start ?? 1) : Number.isInteger(own) && own >= 0 ? (own as number) : out[index - 1]! + 1
    out.push(number)
  })
  return out
}

/** Gives items of the list at `pos` other numbers (by their place in it); every other item keeps the one it has. */
export function setListNumbers(tr: Transaction, pos: number, numbers: ReadonlyMap<number, number>): void {
  const list = tr.doc.nodeAt(pos)
  if (!list) return
  const all = listNumbers(list).map((n, i) => numbers.get(i) ?? n)
  let at = pos + 1
  list.forEach((item, _offset, i) => {
    const own = item.attrs.number as number | null
    const number = all[i]!
    if (i === 0 && Number(list.attrs.start ?? 1) !== number) tr.setNodeAttribute(pos, 'start', number)
    // an item without a number of its own has the one after the item before it
    const isOwn = own !== null && own !== undefined
    if (isOwn ? own !== number : i > 0 && all[i - 1]! + 1 !== number) tr.setNodeAttribute(at, 'number', number)
    at += item.nodeSize
  })
}

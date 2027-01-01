import { SIGNS } from './from-right'

interface Taken { node: Text; plain: string; signs: Array<{ at: number; sign: string }> }

/** Takes the signs out of the marked texts. What is marked stays marked. */
function takenOut(marked: Range): Taken[] {
  const all = marked.commonAncestorContainer
  const walk = document.createTreeWalker(all, NodeFilter.SHOW_TEXT)
  const taken: Taken[] = []
  for (let node = all instanceof Text ? all : walk.nextNode() as Text | null; node; node = walk.nextNode() as Text | null) {
    const signs = [...node.data.matchAll(SIGNS)].map(({ 0: sign, index }) => ({ at: index, sign }))
    // what somebody writes, such as a document, is theirs: an editor would take the change for one of theirs
    if (signs.length === 0 || !marked.intersectsNode(node) || node.parentElement?.isContentEditable) continue
    for (const { at } of signs.toReversed()) node.deleteData(at, 1)
    taken.push({ node, plain: node.data, signs })
  }
  return taken
}

/**
 * What somebody copies from the page goes without the signs that hold a name in Arabic in its place there (`from-right.ts`): a search finds nothing with them, and
 * a server refuses a name that holds signs without a picture. The browser copies by itself, so a table stays a table in another program: the signs leave the
 * page for that moment only. Gives back what ends it.
 */
export function installPlainCopy(where: Document = document): () => void {
  const copy = (event: ClipboardEvent): void => {
    const marked = where.getSelection()
    if (event.defaultPrevented || !marked || !/[\u2068\u2069]/.test(marked.toString())) return
    const taken = Array.from({ length: marked.rangeCount }, (_, index) => takenOut(marked.getRangeAt(index))).flat()
    setTimeout(() => {
      // what has other words by now has signs of its own
      for (const { node, plain, signs } of taken) if (node.data === plain) for (const { at, sign } of signs) node.insertData(at, sign)
    })
  }
  where.addEventListener('copy', copy)
  return () => where.removeEventListener('copy', copy)
}

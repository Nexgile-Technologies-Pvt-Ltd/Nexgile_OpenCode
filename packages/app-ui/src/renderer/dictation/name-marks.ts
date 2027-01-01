/**
 * Names of the project stand out in a box while somebody dictates into it (EVR-3): whoever speaks sees at a glance that `total.ts` was understood as the
 * file. The browser paints them over the text (`::highlight(dictated-names)` in index.css); the text itself stays plain, so nothing of it is sent.
 */
const HIGHLIGHT = 'dictated-names'

export function markNames(box: HTMLElement | null, marks: (text: string) => { at: number; end: number }[]): void {
  if (typeof CSS === 'undefined' || !('highlights' in CSS)) return
  CSS.highlights.delete(HIGHLIGHT)
  if (!box) return
  const ranges: Range[] = []
  const texts = box.ownerDocument.createTreeWalker(box, NodeFilter.SHOW_TEXT)
  while (texts.nextNode()) {
    const node = texts.currentNode as Text
    for (const { at, end } of marks(node.data)) {
      const range = box.ownerDocument.createRange()
      range.setStart(node, at)
      range.setEnd(node, end)
      ranges.push(range)
    }
  }
  if (ranges.length > 0) CSS.highlights.set(HIGHLIGHT, new Highlight(...ranges))
}

export const unmarkNames = (): void => markNames(null, () => [])

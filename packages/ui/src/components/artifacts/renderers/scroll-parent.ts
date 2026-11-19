/**
 * The element a renderer scrolls in: the nearest ancestor (outside the renderer) that scrolls
 * vertically, or null for the window. The viewer scrolls the content in its own box, so an
 * IntersectionObserver must take that box as its root: with the window as root, its margin
 * never reaches past the box's edge and "near the window" means nothing.
 */
export function scrollParent(element: HTMLElement | null): HTMLElement | null {
  for (let node = element?.parentElement ?? null; node; node = node.parentElement) {
    const overflowY = getComputedStyle(node).overflowY
    if (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') return node
  }
  return null
}

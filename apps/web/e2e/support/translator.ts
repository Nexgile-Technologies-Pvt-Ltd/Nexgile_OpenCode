/**
 * What the browser's own translator does to a page (Chrome and Edge: "Translate to …"), for `page.evaluate`: each text of
 * the page goes out and two `<font>` with other words, here the same in « », come in its place; it goes on with what the
 * page adds. `insertFirst`: the new element comes before the text goes, not in one step. Parts with `translate="no"`,
 * the editors among them, stay as they are.
 */
export function translate(insertFirst: boolean): void {
  const exchange = (text: Text) => {
    const parent = text.parentNode
    if (!parent || !text.data.trim() || /^(FONT|SCRIPT|STYLE|TEXTAREA|OPTION|TITLE|TEXT|TSPAN)$/i.test(parent.nodeName) || parent.parentElement?.closest('[translate="no"]')) return
    const outer = document.createElement('font')
    outer.append(document.createElement('font'))
    outer.firstElementChild!.textContent = `«${text.data.trim()}»`
    if (!insertFirst) return void parent.replaceChild(outer, text)
    parent.insertBefore(outer, text)
    parent.removeChild(text)
  }
  const all = (root: Node) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    const texts: Text[] = root.nodeType === Node.TEXT_NODE ? [root as Text] : []
    while (walker.nextNode()) texts.push(walker.currentNode as Text)
    texts.forEach(exchange)
  }
  all(document.body)
  new MutationObserver(records => records.forEach(({ addedNodes }) => addedNodes.forEach(node => node.isConnected && all(node)))).observe(document.body, { childList: true, subtree: true })
}

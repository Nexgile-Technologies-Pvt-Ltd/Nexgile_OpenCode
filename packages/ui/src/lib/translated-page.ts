/**
 * Keeps the page working while the browser translates it (Chrome and Edge: "Translate to …").
 *
 * The translator takes the texts of the page out of it and puts `<font>` elements with other words in their place. React
 * goes on with the texts it made: a text it changes changed out of sight, so the page kept showing the old number or
 * state, and a text it took away was "not a child of this node", which ended the page with an error.
 *
 * This remembers what stands for which text. A text that changes takes its place back, and the translator, which watches
 * the page as well, translates the new words. A text that goes takes its `<font>` with it. Until a translator has put its
 * first `<font>` there, nothing of the browser is changed.
 *
 * The editors of documents and code ask translators to leave them alone (`translate="no"`), so nobody's text is changed.
 * What the page only shows and nobody may say in other words (`AS_WRITTEN`) gets that attribute here, when it is drawn: a
 * command, a path, a key, the name of a field, and the name that somebody has to type before something is deleted.
 * Somebody copies or types it, and in other words it is wrong.
 */

/**
 * Code, and everything in letters of one width, which is how the pages show such names. What has the direction of its words
 * (`dir="auto"`), or a `<pre>` without the look of code, is a text that somebody wrote: that is translated.
 */
const AS_WRITTEN = ':is(code, pre[dir="ltr"], [dir="ltr"] > pre, .font-mono:not([dir="auto"])):not([translate])'

export function installTranslatedPage(doc: Document = document): () => void {
  const view = doc.defaultView
  if (!view || typeof view.MutationObserver !== 'function') return () => {}
  const { Node: { prototype }, MutationObserver } = view
  const { insertBefore, removeChild } = prototype

  /** What stands in the page in place of a text of it. */
  const standIns = new WeakMap<Node, Element>()
  let translated = false

  /** `child`, or what stands for it, when that is what `parent` holds. */
  const placeOf = (parent: Node, child: Node): Node | null => {
    if (child.parentNode === parent) return child
    const standIn = standIns.get(child)
    return standIn?.parentNode === parent ? standIn : null
  }

  const texts = new MutationObserver((records) => {
    for (const { target } of records) {
      const standIn = standIns.get(target)
      if (!standIn?.parentNode || target.parentNode) continue
      standIns.delete(target)
      standIn.replaceWith(target)
    }
  })

  function patch(): void {
    translated = true
    prototype.removeChild = function <T extends Node>(this: Node, child: T): T {
      if (child?.parentNode === this || !(child instanceof view!.Node)) return removeChild.call(this, child) as T
      const place = placeOf(this, child)
      if (place) removeChild.call(this, place)
      // An element that the translator moved into its own. A text without a stand-in was joined with the one before it
      else if (child.parentNode) removeChild.call(child.parentNode, child)
      standIns.delete(child)
      return child
    }
    prototype.insertBefore = function <T extends Node>(this: Node, node: T, before: Node | null): T {
      return insertBefore.call(this, node, before && placeOf(this, before)) as T
    }
  }

  const keep = (root: Element): void => {
    if (root.matches(AS_WRITTEN)) return root.setAttribute('translate', 'no')
    for (const one of root.querySelectorAll(AS_WRITTEN)) one.setAttribute('translate', 'no')
  }

  const page = new MutationObserver((records) => {
    for (const { target, addedNodes, removedNodes, previousSibling, nextSibling } of records) {
      if ((target as Element).closest?.('[translate="no"]')) continue
      for (const node of addedNodes) {
        if (node.nodeType === prototype.ELEMENT_NODE) keep(node as Element)
      }
      for (const text of removedNodes) {
        if (text.nodeType !== prototype.TEXT_NODE || text.parentNode) continue
        const standIn = [...addedNodes, previousSibling, nextSibling].find((node) => node?.nodeName === 'FONT' && node.parentNode)
        if (!standIn) continue
        if (!translated) patch()
        standIns.set(text, standIn as Element)
        texts.observe(text, { characterData: true })
      }
    }
  })
  page.observe(doc.body, { childList: true, subtree: true })
  // the page may have been drawn before this came
  keep(doc.body)

  return () => {
    page.disconnect()
    texts.disconnect()
    prototype.insertBefore = insertBefore
    prototype.removeChild = removeChild
  }
}

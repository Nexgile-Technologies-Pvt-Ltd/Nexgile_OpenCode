/**
 * Edit in place on a page (ART-49 for html): finds the element the person picked in the page's
 * frame (`@nexgile/shared/artifacts/page-pick`) in the version's HTML, for `locateSelection`.
 *
 * The frame names it by its tag, its text (white space squeezed, at most 300 characters, as the
 * browser's `textContent` gives it) and which element of that tag with that text it is in the
 * document. The same three, read here from the HTML as written (node-html-parser: entities decoded,
 * the text of nested tags included, `<script>`/`<style>` kept as text, as a browser's DOM has them),
 * find it however the page nests it (a `<tbody>` the browser adds does not change an element's text).
 * The answer is the element's characters in the HTML, from its opening tag to the end of its closing
 * one: the range the agent's edits are held to.
 */
import { parse } from 'node-html-parser'
import type { PageElementLocator } from '@nexgile/shared/artifacts/selection'

const TEXT_MAX = 300

const squeeze = (text: string) => text.replace(/\s+/g, ' ').trim()

export const locatePageElement: PageElementLocator = (content, tag, text, occurrence) => {
  let root
  try {
    root = parse(content, { comment: false, blockTextElements: { script: true, noscript: true, style: true, pre: true } })
  } catch {
    return null
  }
  let n = 0
  for (const element of root.querySelectorAll(tag)) {
    if (squeeze(element.textContent).slice(0, TEXT_MAX) !== text) continue
    if (n === occurrence) {
      const [start, end] = element.range
      return end > start ? { start, end } : null
    }
    n++
  }
  return null
}

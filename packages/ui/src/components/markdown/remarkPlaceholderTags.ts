/**
 * Angle brackets that are no HTML stay text: `Welcome <serial>`, `GET /things/<thingId>`, `CompletionStage<Response>`.
 *
 * Markdown reads each of them as an HTML tag. `rehype-raw` made an element of it and `raw-html-policy.ts` removed that
 * element, keeping its (empty) content, so an answer read "Welcome " and "returns a CompletionStage". A tag whose name
 * HTML does not have is turned into text here, before any of it becomes an element. A type parameter that has the name
 * of an HTML element (`Optional<S>`, `Page<Link>`) is known by its capital and the word it stands on.
 *
 * Only text is made of HTML, never the other way round, so this step can let nothing through.
 */
import type { Plugin } from 'unified'
import type { Html, Parent, Root, RootContent, Text } from 'mdast'
import { SPEC_TASK_TAG_ELEMENT } from './remarkSpecTaskMarkers'

const HTML_ELEMENTS: ReadonlySet<string> = new Set(`
  a abbr acronym address applet area article aside audio b base basefont bdi bdo bgsound big blink blockquote body br button
  canvas caption center cite code col colgroup command content data datalist dd del details dfn dialog dir div dl dt element
  em embed fencedframe fieldset figcaption figure font footer form frame frameset h1 h2 h3 h4 h5 h6 head header hgroup hr
  html i iframe image img input ins isindex kbd keygen label legend li link listing main map mark marquee math menu menuitem
  meta meter multicol nav nextid nobr noembed noframes noscript object ol optgroup option output p param picture plaintext
  portal pre progress q rb rbc rp rt rtc ruby s samp script search section select shadow slot small source spacer span
  strike strong style sub summary sup svg table tbody td template textarea tfoot th thead time title tr track tt u ul var
  video wbr xmp markdown ${SPEC_TASK_TAG_ELEMENT}`.trim().split(/\s+/))

/** Elements only an SVG or MathML drawing has: a drawing is removed as a whole, not shown as its source. */
const DRAWING = /<(?:svg|math)[\s/>]/i
const TAG = /<\/?([a-z][^\s/>]*)[^>]*>/gi

const isPlaceholder = (name: string) => !HTML_ELEMENTS.has(name.toLowerCase())

/** Whether the word before it makes the tag a type parameter: `List<String>`, `Optional<S>`. */
function onAWord(before: RootContent | undefined): boolean {
  return before?.type === 'text' && /\w$/.test(before.value)
}

function staysText(node: Html, before: RootContent | undefined): boolean {
  const names = [...node.value.matchAll(TAG)].map(match => match[1]!)
  if (names.length === 0 || DRAWING.test(node.value)) return false
  if (names.every(isPlaceholder)) return true
  return names.length === 1 && /^<[A-Z]\w*>$/.test(node.value) && onAWord(before)
}

const asText = (node: Html): Text => ({ type: 'text', value: node.value, position: node.position })

function visit(parent: Parent): void {
  const drawing = parent.children.some(child => child.type === 'html' && DRAWING.test(child.value))
  parent.children = parent.children.map((child, index) => {
    if ('children' in child) visit(child)
    if (child.type !== 'html' || drawing || !staysText(child, parent.children[index - 1])) return child
    // Between paragraphs (a line that starts with the tag) the text needs a paragraph of its own
    const block = parent.type === 'root' || parent.type === 'listItem' || parent.type === 'blockquote' || parent.type === 'footnoteDefinition'
    return block ? { type: 'paragraph', children: [asText(child)], position: child.position } : asText(child)
  })
}

const remarkPlaceholderTags: Plugin<[], Root> = () => tree => { visit(tree) }

export default remarkPlaceholderTags

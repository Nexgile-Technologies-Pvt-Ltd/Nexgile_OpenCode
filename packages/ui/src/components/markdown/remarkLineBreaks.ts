/**
 * A new line in a chat answer is a new line on the screen.
 *
 * Markdown joins the lines of a paragraph with a space, so "one number a line" was answered with 1 to 40 beside each
 * other, and an address or a verse on one line. Chats show such lines as written, as comments on GitHub do. Documents
 * keep Markdown's own rule, because their paragraphs are often wrapped by hand: only chats ask for this
 * (`Markdown`'s `lineBreaks`).
 */
import type { Plugin } from 'unified'
import type { Parent, Root, RootContent } from 'mdast'

function withBreaks(parent: Parent): void {
  const out: RootContent[] = []
  for (const child of parent.children) {
    if (child.type !== 'text' || !child.value.includes('\n')) {
      if ('children' in child) withBreaks(child as Parent)
      out.push(child)
      continue
    }
    child.value.split(/[\t ]*\n/).forEach((line, i) => {
      if (i > 0) out.push({ type: 'break' })
      if (line) out.push({ type: 'text', value: line })
    })
  }
  parent.children = out as typeof parent.children
}

const remarkLineBreaks: Plugin<[], Root> = () => tree => withBreaks(tree)

export default remarkLineBreaks

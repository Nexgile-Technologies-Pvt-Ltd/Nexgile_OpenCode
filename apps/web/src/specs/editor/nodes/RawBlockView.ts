/**
 * Markdown the spec schema does not model (`rawBlock`: HTML blocks, tables, footnotes …) and the YAML front matter of
 * steering and product documents (`frontMatter`), shown as monospace text (SPC-03 step 2). The text goes into the page
 * as text nodes inside `<pre><code>`, so `<script>` or an `onerror` in it is only text: nothing is parsed as HTML and
 * nothing runs. A small label says what the block is. People edit a raw block as text; front matter only through the
 * Front matter panel (SPC-08 step 3), so its block cannot be typed into (`front-matter-guard.ts` refuses the rest).
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { EditorView, NodeView, ViewMutationRecord } from '@tiptap/pm/view'
import type { Translate } from './SpecTaskItemView'

/**
 * `skill-front-matter`: a skill's front matter (SSK-1), changed in the Skill tab; `language-front-matter`: that of a
 * requirements document or a bug report (LNG-3), which says its language, changed in the Checks tab.
 `frozen-front-matter`: one in a
 * release (SCP-4), which nobody changes.
 */
export type TextBlockKind = 'raw-block' | 'front-matter' | 'skill-front-matter' | 'frozen-front-matter' | 'language-front-matter'

export const TEXT_BLOCK_LABELS: Record<TextBlockKind, string> = {
  'raw-block': 'specs.editor.rawBlock.label',
  'front-matter': 'specs.editor.frontMatter.label',
  'skill-front-matter': 'specs.skills.frontMatterLabel',
  'frozen-front-matter': 'specs.releases.view.frontMatter',
  'language-front-matter': 'specs.productDocs.checks.language.frontMatterLabel',
}

/** Whether a block is one HTML comment: what a template or a person says to whoever writes the document. */
export const isComment = (text: string): boolean => /^<!--(?:(?!-->)[\s\S])*-->$/.test(text.trim())

export function createTextBlockView(kind: TextBlockKind, node: ProseMirrorNode, view: EditorView, t: Translate): NodeView {
  const doc = view.dom.ownerDocument
  const dom = doc.createElement('div')
  const frontMatter = kind !== 'raw-block'
  dom.className = `spec-text-block spec-${frontMatter ? 'front-matter' : kind}`
  dom.setAttribute('data-type', frontMatter ? 'front-matter' : kind)

  const label = doc.createElement('span')
  label.className = 'spec-text-block-label'
  label.contentEditable = 'false'

  // front matter is changed through its panel: the browser offers no caret in it
  if (frontMatter) dom.contentEditable = 'false'

  const pre = doc.createElement('pre')
  const code = doc.createElement('code')
  pre.append(code)
  dom.append(label, pre)

  const name = (of: ProseMirrorNode) => {
    const comment = kind === 'raw-block' && isComment(of.textContent)
    const words = t(comment ? 'specs.editor.rawBlock.comment' : TEXT_BLOCK_LABELS[kind])
    if (label.textContent !== words) label.textContent = words
    pre.setAttribute('aria-label', words)
    dom.setAttribute('data-comment', String(comment))
  }
  name(node)

  return {
    dom,
    contentDOM: code,
    update: next => {
      if (next.type !== node.type) return false
      name(next)
      return true
    },
    ignoreMutation: (mutation: ViewMutationRecord) => mutation.type !== 'selection' && label.contains(mutation.target as globalThis.Node),
  }
}

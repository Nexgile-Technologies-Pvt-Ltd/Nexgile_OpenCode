/**
 * The marks of a feature document's changing rules in its editor (IMP-3): after the line of a rule that an open spec
 * changes, a button "Will change with <spec>" opens its new wording beside the text. They are decorations: the
 * document's Markdown is unchanged, and a rule nobody plans to change has none.
 *
 * `useRuleMarks` reads the rules and hands them over with `setRuleMarks`; the plugin finds each rule's line
 * (`placeRules`) and maps the marks through every edit until the next reading. A line that is deleted takes its mark
 * with it.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { FeatureRuleView } from '@nexgile/platform-client'
import { editMapping } from '../editor/edit-mapping'
import { placeRules } from './model'

export interface RuleMark {
  rule: Pick<FeatureRuleView, 'id' | 'ref' | 'text'>
  /** "Will change with Raise the card limit". */
  text: string
  /** What a screen reader hears: the same, and that it opens the new wording. */
  label: string
}

export const ruleMarksKey = new PluginKey<DecorationSet>('specRuleMarks')

export type OpenRule = (ruleId: string) => void

/** The button after a changing rule. */
export function markElement(mark: RuleMark, open: OpenRule, doc: Document = document): HTMLElement {
  const el = doc.createElement('button')
  el.type = 'button'
  el.contentEditable = 'false'
  el.className = 'spec-rule-mark'
  el.setAttribute('data-rule-mark', mark.rule.id)
  el.textContent = mark.text
  el.setAttribute('aria-label', mark.label)
  // the caret stays where it was
  el.addEventListener('mousedown', (event) => event.preventDefault())
  el.addEventListener('click', (event) => {
    event.preventDefault()
    open(mark.rule.id)
  })
  return el
}

export function ruleDecorations(doc: ProseMirrorNode, marks: readonly RuleMark[], open: OpenRule): DecorationSet {
  if (marks.length === 0) return DecorationSet.empty
  const byId = new Map(marks.map((m) => [m.rule.id, m]))
  const decos = placeRules(doc, marks.map((m) => m.rule)).map(({ ruleId, pos }) => {
    const mark = byId.get(ruleId)!
    return Decoration.widget(pos, () => markElement(mark, open), { side: 1, key: `rule-mark:${ruleId}:${mark.text}`, ignoreSelection: true, stopEvent: () => true, ruleId })
  })
  return decos.length > 0 ? DecorationSet.create(doc, decos) : DecorationSet.empty
}

export function ruleMarksPlugin(open: OpenRule): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: ruleMarksKey,
    state: {
      init: () => DecorationSet.empty,
      apply: (tr, value) => {
        const marks = tr.getMeta(ruleMarksKey) as readonly RuleMark[] | undefined
        if (marks) return ruleDecorations(tr.doc, marks, open)
        return tr.docChanged ? value.map(editMapping(tr), tr.doc) : value
      },
    },
    props: { decorations: (state) => ruleMarksKey.getState(state) ?? DecorationSet.empty },
  })
}

/** The transaction that shows these marks and no others. */
export function setRuleMarks(tr: Transaction, marks: readonly RuleMark[]): Transaction {
  return tr.setMeta(ruleMarksKey, marks).setMeta('addToHistory', false)
}

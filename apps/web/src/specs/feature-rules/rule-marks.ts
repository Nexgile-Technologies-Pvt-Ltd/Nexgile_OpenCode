/**
 * The marks of a feature document's rules in its editor: after the line of a rule that an open spec changes, a button
 * "Will change with <spec>" opens its new wording beside the text (IMP-3); before it, once anybody said how far the
 * feature's rules can be relied on, the rule's state as a symbol and a word, "≈ concluded" (RUL-2); between the two what
 * became of the question whether the rule is wrong, "Will change: BUG-31" (RUL-4). They are
 * decorations: the document's Markdown is unchanged, and a copied passage does not hold them.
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
import type { RuleCertainty } from '@nexgile/spec-model/rule-certainty'
import { CERTAINTY_WORDS } from './certainty'
import { placeRules } from './rule-places'

export interface RuleMark {
  rule: Pick<FeatureRuleView, 'id' | 'ref' | 'text'>
  /** "Will change with Raise the card limit", or the word of its state. */
  text: string
  /** What a screen reader hears: the same, and that it opens the rule. */
  label: string
  /** The state the mark says (RUL-2); without it the mark says what is planned. */
  certainty?: RuleCertainty
  /** Of the words it says: read once, and the code does something else today, has another one than read. */
  symbol?: string
  /** The mark says what was decided about a rule that looks wrong (RUL-4), or that its code is (`code`). */
  decision?: 'open' | 'unknown' | 'keep' | 'fix' | 'code'
}

export const ruleMarksKey = new PluginKey<DecorationSet>('specRuleMarks')

export type OpenRule = (ruleId: string) => void

/** The button after a rule. */
export function markElement(mark: RuleMark, open: OpenRule, doc: Document = document): HTMLElement {
  const el = doc.createElement('button')
  el.type = 'button'
  el.contentEditable = 'false'
  el.className = mark.certainty ? 'spec-rule-certainty' : 'spec-rule-mark'
  el.setAttribute('data-rule-mark', mark.rule.id)
  if (mark.certainty) el.setAttribute('data-rule-certainty', mark.certainty)
  if (mark.decision) el.setAttribute('data-rule-decided', mark.decision)
  // the button's name is its `aria-label`: the symbol is not read out
  el.textContent = mark.certainty ? `${mark.symbol ?? CERTAINTY_WORDS[mark.certainty].symbol} ${mark.text}` : mark.text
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
  const byId = new Map<string, RuleMark[]>()
  for (const mark of marks) byId.set(mark.rule.id, [...(byId.get(mark.rule.id) ?? []), mark])
  // the state stands before what was decided, and that before what is planned; all after the count of a place's tests
  const decos = placeRules(doc, [...byId.values()].map((of) => of[0]!.rule)).flatMap(({ ruleId, pos }) =>
    byId.get(ruleId)!.map((mark) => Decoration.widget(pos, () => markElement(mark, open), { side: mark.certainty ? 1 : mark.decision ? 1.2 : 1.5, key: `rule-mark:${ruleId}:${mark.certainty ?? mark.decision ?? ''}:${mark.text}`, ignoreSelection: true, stopEvent: () => true, ruleId })),
  )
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

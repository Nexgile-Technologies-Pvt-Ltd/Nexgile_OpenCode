/** The states of a feature's rules as the pages show them (IMP-3): filters, words, and which line of the text a rule is. */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { FeatureRuleChange, FeatureRuleView, SpecRuleChange, SpecRuleChangeList } from '@nexgile/platform-client'
import { suggestionPartKind } from '@nexgile/spec-editor'
import { ruleKey, splitRuleRef } from '@nexgile/spec-model/feature-rules'

/** What the Rules tab lists: everything, the text as it holds now, or the rules in one state. */
export const RULE_FILTERS = ['all', 'today', 'changing', 'retired'] as const
export type RuleFilter = (typeof RULE_FILTERS)[number]

type RuleAction = SpecRuleChange['action']

/** A filter's name, and what the tab says when it finds nothing. */
export const FILTER_KEYS: Readonly<Record<RuleFilter, { name: string; none: string }>> = {
  all: { name: 'specs.rules.filter.all', none: 'specs.rules.filter.none.all' },
  today: { name: 'specs.rules.filter.today', none: 'specs.rules.filter.none.today' },
  changing: { name: 'specs.rules.filter.changing', none: 'specs.rules.filter.none.changing' },
  retired: { name: 'specs.rules.filter.retired', none: 'specs.rules.filter.none.retired' },
}
/** What a criterion does to a rule: in a list, as the mark after the rule, and as the form's choice with its hint. */
const ACTION_KEYS: Readonly<Record<RuleAction, string>> = { change: 'specs.rules.action.change', replace: 'specs.rules.action.replace', remove: 'specs.rules.action.remove' }
const MARK_KEYS: Readonly<Record<RuleAction, string>> = { change: 'specs.rules.mark.change', replace: 'specs.rules.mark.replace', remove: 'specs.rules.mark.remove' }
export const ACTION_CHOICE_KEYS: Readonly<Record<RuleAction, { name: string; hint: string }>> = {
  change: { name: 'specs.rules.link.action.change', hint: 'specs.rules.link.actionHint.change' },
  replace: { name: 'specs.rules.link.action.replace', hint: 'specs.rules.link.actionHint.replace' },
  remove: { name: 'specs.rules.link.action.remove', hint: 'specs.rules.link.actionHint.remove' },
}

export function filterRules(rules: readonly FeatureRuleView[], filter: RuleFilter): FeatureRuleView[] {
  switch (filter) {
    case 'all':
      return [...rules]
    // a changing rule holds with its words of today until its spec is finished
    case 'today':
      return rules.filter((r) => r.inText)
    case 'changing':
      return rules.filter((r) => r.state === 'changing')
    case 'retired':
      return rules.filter((r) => r.state === 'retired')
  }
}

/** How many rules each filter lists. */
export const filterCounts = (rules: readonly FeatureRuleView[]): Record<RuleFilter, number> => ({
  all: rules.length,
  today: filterRules(rules, 'today').length,
  changing: filterRules(rules, 'changing').length,
  retired: filterRules(rules, 'retired').length,
})

export interface Words {
  key: string
  values?: Record<string, unknown>
}

/** "Will change with Raise the card limit": the mark after a line of the feature. */
export function markWords(changes: readonly FeatureRuleChange[]): Words | null {
  const first = changes[0]
  if (!first) return null
  const spec = first.spec.title
  if (changes.length > 1) return { key: 'specs.rules.mark.several', values: { spec, count: changes.length - 1 } }
  if (first.state === 'finished') return { key: 'specs.rules.mark.finished', values: { spec } }
  return { key: MARK_KEYS[first.action], values: { spec } }
}

/** Where a change stands: planned, in work, or finished with the document still to follow. */
export const changeStateKey = (state: FeatureRuleChange['state']): string => ({ planned: 'specs.rules.state.planned', in_work: 'specs.rules.state.inWork', finished: 'specs.rules.state.finished' })[state]

/** Where a spec's rules stand, on its own page. */
export function specStateWords(list: Pick<SpecRuleChangeList, 'state' | 'finishedAt'>, date: (iso: string) => string): Words {
  switch (list.state) {
    case 'planned':
      return { key: 'specs.rules.spec.planned' }
    case 'in_work':
      return { key: 'specs.rules.spec.inWork' }
    case 'canceled':
      return { key: 'specs.rules.spec.canceled' }
    case 'finished':
      return list.finishedAt ? { key: 'specs.rules.spec.finishedOn', values: { date: date(list.finishedAt) } } : { key: 'specs.rules.spec.finished' }
  }
}

/** What a link says the criterion does. */
export const actionKey = (action: RuleAction): string => ACTION_KEYS[action]

/** A rule in a list or a menu: its id and its words, cut. */
export function ruleLabel(rule: { ref: string | null; text: string }, max = 120): string {
  const text = rule.ref ? `${rule.ref} ${rule.text}` : rule.text
  const chars = [...text]
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('')}…`
}

// ── a rule's line in the text ───────────────────────────────────────────────

/** A block's words as the saved text has them: without what a pending suggestion adds. */
function savedText(block: ProseMirrorNode): string {
  let text = ''
  block.forEach((node) => {
    if (node.marks.some((m) => suggestionPartKind(m) === 'insert')) return
    text += node.isText ? (node.text ?? '') : ' '
  })
  return text
}

/** A changing rule and the end of its line in the document. */
export interface RuleAnchor {
  ruleId: string
  pos: number
}

/**
 * Where the rules are in the document, in its order: by their stable id, else by their words. Two lines with the same
 * words are two rules, in the order of the text. A rule whose line someone is rewriting has no place until the text is
 * read again.
 */
export function placeRules(doc: ProseMirrorNode, rules: ReadonlyArray<Pick<FeatureRuleView, 'id' | 'ref' | 'text'>>): RuleAnchor[] {
  const waiting = rules.map((r) => ({ id: r.id, ref: r.ref, key: ruleKey(r.text) }))
  const out: RuleAnchor[] = []
  doc.descendants((node, pos) => {
    if (waiting.length === 0) return false
    if (!node.isTextblock) return true
    if (node.type.name === 'heading' || node.type.spec.code) return false
    const { ref, rest } = splitRuleRef(savedText(node).trim())
    const key = ruleKey(rest)
    if (!key && !ref) return false
    const at = waiting.findIndex((r) => (r.ref || ref ? r.ref === ref : r.key === key || r.key.startsWith(`${key} `)))
    if (at >= 0) out.push({ ruleId: waiting.splice(at, 1)[0]!.id, pos: pos + node.nodeSize - 1 })
    return false
  })
  return out
}

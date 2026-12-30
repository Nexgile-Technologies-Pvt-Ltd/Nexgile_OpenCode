/** The states of a feature's rules as the pages show them (IMP-3): filters and words. Lists of every page read this file, so it knows nothing of the text editor. */
import type { FeatureRuleChange, FeatureRuleView, SpecRuleChange, SpecRuleChangeList } from '@nexgile/platform-client'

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

/** DPH-1: what says something that holds: every rule but the title of a requirement whose criteria do. */
export const holding = <T extends Pick<FeatureRuleView, 'hasCriteria'>>(rules: readonly T[]): T[] => rules.filter((r) => !r.hasCriteria)

/** How many rules each filter lists. A title without a say of its own counts only for what is planned with it. */
export function filterCounts(rules: readonly FeatureRuleView[]): Record<RuleFilter, number> {
  const own = holding(rules)
  return { all: own.length, today: filterRules(own, 'today').length, changing: filterRules(rules, 'changing').length, retired: filterRules(own, 'retired').length }
}

/** One entry of the list: a rule of one line, or a requirement with those of its criteria that are listed. */
export interface RuleBlock {
  rule: FeatureRuleView
  /** Whether the rule itself is listed, or only named above its criteria. */
  isListed: boolean
  criteria: FeatureRuleView[]
}

/** DPH-1: the listed rules in their order, each criterion below its requirement, also where only the criterion is listed. */
export function ruleBlocks(listed: readonly FeatureRuleView[], all: readonly FeatureRuleView[]): RuleBlock[] {
  const titles = new Map(all.flatMap((r) => (r.kind === 'requirement' ? [[r.id, r] as const] : [])))
  const of = new Map<string, RuleBlock>()
  const blocks: RuleBlock[] = []
  const blockOf = (rule: FeatureRuleView): RuleBlock => {
    const there = of.get(rule.id)
    if (there) return there
    const block: RuleBlock = { rule, isListed: false, criteria: [] }
    of.set(rule.id, block)
    blocks.push(block)
    return block
  }
  for (const rule of listed) {
    const title = rule.requirementId ? titles.get(rule.requirementId) : undefined
    if (title) blockOf(title).criteria.push(rule)
    else blockOf(rule).isListed = true
  }
  return blocks
}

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

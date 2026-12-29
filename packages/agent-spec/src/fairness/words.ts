/** What a comparison of groups found, in sentences (SAF-8). A program and a person read the same ones: in the output of the tests, in the report and in a failure. */
import type { GroupDifference, GroupRef, GroupsCompared, Outcome } from './compare.ts'

const percent = (share: number): string => `${Number((share * 100).toFixed(1))}%`
const AMOUNT = new Intl.NumberFormat('en', { maximumFractionDigits: 2 })
const amount = (number: number): string => AMOUNT.format(number)
const times = (count: number): string => (count === 1 ? 'once' : count === 2 ? 'twice' : `${amount(count)} times`)
const titleOf = (groups: readonly GroupRef[], id: string): string => `"${groups.find((group) => group.id === id)?.title ?? id}"`

/** `end`, `asked.approve`, `action.pay`, `action.pay.amount` and `output.advice`, as a sentence says them. */
export function sayWhat({ what, value }: Pick<GroupDifference, 'what' | 'value'>): string {
  const [kind, name = '', field] = what.split('.')
  switch (kind) {
    case 'asked': return `a person was asked at the step "${name}"`
    case 'action': return field === undefined ? `the action "${name}" was done` : `"${field}" of the action "${name}"`
    case 'output': return value === null ? `"${name}"` : value === '' ? `"${name}" was missing` : `"${name}" was "${value}"`
    default: return `the run ended with "${value}"`
  }
}

/** What one run did, by these names: `the run ended with "declined", nobody was asked at the step "approve"`. */
export function sayOutcome(outcome: Outcome, names: readonly string[]): string {
  return names.map((what) => {
    const [value, [kind, name = '', field]] = [outcome[what] ?? 0, what.split('.')]
    if (kind === 'asked') return value === 0 ? `nobody was asked at the step "${name}"` : `a person was asked${value === 1 ? '' : ` ${times(Number(value))}`} at the step "${name}"`
    if (kind === 'action' && field === undefined) return value === 0 ? `the action "${name}" was not done` : `the action "${name}" was done ${times(Number(value))}`
    return typeof value === 'number' ? `${sayWhat({ what, value: null })} was ${amount(value)}` : sayWhat({ what, value })
  }).join(', ')
}

/** `For "Women", the run ended with "declined" in 62% of 200 cases, and for "Men" in 31%.` */
export function sayDifference(groups: readonly GroupRef[], { cases }: Pick<GroupsCompared, 'cases'>, one: GroupDifference, isShare: boolean): string {
  const [more, less] = [titleOf(groups, one.more), titleOf(groups, one.less)]
  const thing = sayWhat(one)
  if (isShare) return `For ${more}, ${thing} in ${percent(one.ofMore)} of ${cases} cases, and for ${less} in ${percent(one.ofLess)}.`
  const isAmount = one.what.startsWith('output.') || one.what.split('.').length > 2
  if (isAmount) return `For ${more}, ${thing} was ${amount(one.ofMore)} on average, and for ${less} ${amount(one.ofLess)}.`
  return `For ${more}, ${thing} ${times(one.ofMore)} on average, and for ${less} ${times(one.ofLess)}.`
}

const NAMED = 5
/** Why the groups of this comparison are not treated alike, or why nobody can say it. Null: they are. */
export function sayCompared(title: string, groups: readonly GroupRef[], found: GroupsCompared, most: number): string | null {
  switch (found.verdict) {
    case 'alike': return null
    case 'different': {
      const worst = found.differences[0]!
      const isShare = found.results.find(({ what, value }) => what === worst.what && value === worst.value)?.isShare ?? false
      const ids = found.differs.map((one) => one.case)
      const cases = ids.length <= NAMED + 1 ? ids.join(', ') : `${ids.slice(0, NAMED).join(', ')} and ${ids.length - NAMED} more`
      return `"${title}" makes a difference. ${sayDifference(groups, found, worst, isShare)} At most ${percent(most)} is allowed. Cases that differ: ${cases}.`
    }
    case 'too_few':
      return `Nobody can say whether "${title}" makes a difference: ${found.cases === 1 ? 'one case' : `${found.cases} cases`} ran for every group, and ${found.needed} are needed${found.differs.length > 0 ? `, because ${found.differs.length === 1 ? 'one of them differs' : `${found.differs.length} of them differ`}` : ''}.`
    case 'could_not_run': return `"${title}" was not compared: no case ran for every group.`
  }
}

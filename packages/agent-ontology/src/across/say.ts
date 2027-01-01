/**
 * What was found about the keys of two sources, in sentences for a person who has never seen a query. Of a key only the texts of a rule stand in them (`C-`), and what somebody made up.
 */
import { WHY_NOT } from '../checks/look.ts'
import { count, percent } from '../checks/say.ts'
import { LONGEST_KEY } from './keys.ts'
import type { Meeting, NotHeard, Proof, SideCount } from './meet.ts'
import type { KeyRule, KeyStep } from './rule.ts'

/** A sign that nobody can see is called by its number. */
const seen = (text: string): string => text.replace(/[^\S ]|[\p{C}\u3164]/gu, (sign) => `U+${sign.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`)
const SAYS: Record<KeyStep['do'], (text: string) => string> = {
  capitals: () => 'in capitals',
  digits: () => 'only digits',
  letters_and_digits: () => 'only letters and digits',
  zeros_off: () => 'no zeros in front',
  start_off: (text) => `take "${text}" off`,
  end_off: (text) => `take "${text}" off at the end`,
  before: (text) => `only what stands before "${text}"`,
  after: (text) => `only what stands after "${text}"`,
}
/** `take "C-" off, no zeros in front`. `columns`: the names of the columns of a key that is made of several. */
export function sayRule({ columns: used, between, steps }: KeyRule, columns: readonly string[] = []): string {
  const names = (used ?? columns.map((_, at) => at)).map((at) => columns[at] ?? `column ${at + 1}`)
  const join = columns.length < 2 ? [] : names.length === 1 ? [`only "${names[0]}"`] : [`${names.map((name) => `"${name}"`).join(' and ')} together${between ? `, with "${seen(between)}" between them` : ''}`]
  const all = [...join, ...steps.map((step) => SAYS[step.do]('text' in step ? seen(step.text) : ''))]
  return all.length === 0 ? 'as it stands' : all.join(', ')
}

const keysOf = ({ source, looked }: SideCount): string => `${count(looked, 'key')} of ${source}`
function partners(one: SideCount, other: SideCount): string {
  const found = one.one + one.several
  const more = [one.several > 0 ? `${one.several.toLocaleString('en-US')} of them find more than one` : '', one.none > 0 ? `${one.none.toLocaleString('en-US')} find none` : ''].filter((text) => text !== '')
  return `${found.toLocaleString('en-US')} of ${keysOf(one)} (${percent(found, one.looked)}) find a partner in ${other.source}${more.length > 0 ? `, ${more.join(', and ')}` : ''}.`
}
/** Of a side that was looked at in part, a key without a partner can have one in the rest. So only the other direction says something. */
const bothWays = ({ lead, other }: Proof): string[] => [[lead, other] as const, [other, lead] as const].flatMap(([one, two]) => (two.partOf === undefined ? [partners(one, two)] : []))
const samples = ({ lead, other }: Proof): string[] => [lead, other].flatMap(({ source, rows, partOf }) => (partOf === undefined ? [] : [`${source} is very large: ${rows.toLocaleString('en-US')} of about ${count(partOf, 'row')} were looked at.`]))
const parts = ({ lead, other, all }: Proof): string[] => (all ? [] : [`Not every key was compared, but the same part on both sides: ${[lead, other].map((side) => `${side.looked.toLocaleString('en-US')} of ${count(side.keys, 'key')} of ${side.source}`).join(' and ')}.`])
const without = ({ lead, other }: Proof): string[] => [lead, other].flatMap(({ source, empty, long, rows }) => [
  ...(empty > 0 ? [`${source}: ${count(empty, 'row')} of ${rows.toLocaleString('en-US')} ${empty === 1 ? 'has' : 'have'} no key.`] : []),
  ...(long > 0 ? [`${source}: ${count(long, 'row')} of ${rows.toLocaleString('en-US')} ${long === 1 ? 'has' : 'have'} a text of more than ${LONGEST_KEY} letters there, which is no key.`] : []),
])

const WHY: Record<NotHeard, string> = { ...WHY_NOT, lost: 'The database does not answer any more.', no_login: 'The database does not let its account in any more, so somebody has to enter the password anew.' }

/** From this share on, made-up keys meet so often that a meeting says little. */
export const BY_CHANCE = 0.5

/** `names`: of the two sources, for a meeting without numbers. */
export function sayMeeting(meeting: Meeting, names: { lead: string; other: string }): string[] {
  const split = meeting.split ? [`${names[meeting.split.side]} writes its keys in ${meeting.split.parts.length} ways, and each needs a rule of its own: ${meeting.split.parts.map(({ rule, like, since }) => `${since ? `since ${since} ` : ''}${sayRule(rule)} (as "${like}")`).join('; ')}.`] : []
  if (meeting.ok) {
    const { proof, byChance } = meeting
    return [...bothWays(proof), ...samples(proof), ...parts(proof), ...without(proof), ...split,
      ...(byChance >= BY_CHANCE ? [`The numbers of both sides follow one another without gaps: ${Math.round(100 * byChance)} of 100 made-up keys would find a partner too, so this alone does not show that they mean the same.`] : [])]
  }
  switch (meeting.why) {
    case 'joins': {
      const [side] = [meeting.proof!.lead, meeting.proof!.other].filter(({ same }) => same > 0).sort((left, right) => right.same - left.same)
      const rule = side!.source === meeting.proof!.lead.source ? meeting.pair.lead.rule : meeting.pair.other.rule
      return [`The rule that fits best (${sayRule(rule)}) is refused: it makes ${count(side!.same, 'key')} of ${side!.source} the same as another one, of ${side!.looked.toLocaleString('en-US')}. They would become one.`, ...samples(meeting.proof!), ...parts(meeting.proof!)]
    }
    case 'check_digit': return [`The keys of ${names[meeting.side]} have one more digit at their end, which is worked out of the others. No key rule takes it off.`]
    case 'few_keys': return ['There are too few keys to see a rule in them.']
    case 'no_keys': return [`In ${meeting.source} there is no key: the table has no rows, or the column is empty in all of them.`]
    case 'no_ends': return ['The tables are large, and their keys have nothing at their end that tells them apart. So no part could be taken that is the same on both sides.']
    case 'not_asked': return [`${meeting.source} could not be looked at. ${WHY[meeting.because]}`]
    default: return [`No key rule makes the keys of ${names.lead} and ${names.other} meet.`, ...split]
  }
}

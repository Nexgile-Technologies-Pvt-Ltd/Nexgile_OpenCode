/**
 * The rules of a request, before they are kept (SAF-1, SAF-8). What a set for a law adds, and who answered its questions and when, is what the server
 * says: whatever stands of that in a request counts for nothing.
 */
import { addsOf, answerOfPoint, asksPerson, findLawSet, isOlderEdition, LAW_SET_IDS, type LawSet, type LawSetId, mayNotApply, OrganizationRulesSchema, pointsOfSet, type SetAnswer, type SetInUse, type SetsInUse, withSets, type WrittenRules, WrittenRulesSchema } from '@nexgile/agent-spec/content-rules'
import type { StudioContentRulesText } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'

interface Issue {
  path: PropertyKey[]
  message: string
}
interface Hand {
  /** The person who writes now. */
  by: string
  now: number
  /** The sets of this program. Another one only in a test. */
  lawOf?(id: LawSetId): LawSet
}

/** `kept`: the draft as it was, or the newest version when somebody begins one. */
export function readWritten(written: StudioContentRulesText, kept: WrittenRules, hand: Hand): WrittenRules {
  const read = WrittenRulesSchema.safeParse(written)
  if (!read.success) throw wrong(read.error.issues)
  const { sets, ...own } = written as WrittenRules
  const stamped = sets && setsBy(sets, kept.sets ?? {}, hand)
  const rules: WrittenRules = stamped && Object.keys(stamped).length > 0 ? { ...own, sets: stamped } : own
  // each part can be right by itself, and all together too much
  const all = OrganizationRulesSchema.safeParse(withSets(rules))
  if (!all.success) throw wrong(all.error.issues)
  return rules
}

const wrong = (issues: readonly Issue[]) =>
  new ApiError('validation_failed', 'Something in these rules is wrong.', { details: issues.slice(0, 50).map(({ path, message }) => ({ path: ['rules', ...path].join('.'), message: message.slice(0, 500) })) })

function setsBy(sets: SetsInUse, kept: SetsInUse, hand: Hand): SetsInUse {
  const issues: Issue[] = []
  const stamped = LAW_SET_IDS.flatMap((id): Array<[LawSetId, SetInUse]> => {
    const [set, before] = [sets[id], kept[id]]
    return set ? [[id, setBy(id, set, before, hand, issues)]] : []
  })
  if (issues.length > 0) throw wrong(issues)
  return Object.fromEntries(stamped)
}

/**
 * What somebody can write to a rule: an answer to a question, a number of the organisation where the standard names none, or that it is not about them.
 * To a point without a rule they write what they do for it.
 */
function whyNoAnswer(law: LawSet, id: string, { says, words, on, value }: Pick<SetAnswer, 'says' | 'words' | 'on' | 'value'>, isKnown: boolean): Issue | null {
  const rule = law.rules.find((one) => one.id === id)
  const isPoint = !rule && pointsOfSet(law).some((point) => point.list === 'yours' && point.rules.length === 0 && answerOfPoint(point.id) === id)
  const isOwn = rule !== undefined && (rule.held.by === 'days' || rule.held.by === 'fact') && 'own' in rule.held && rule.held.own === true
  // an answer to a question that a newer edition does not have any more can be changed, and shows nowhere
  if (!rule && !isPoint) return isKnown ? null : { path: [], message: 'is no question of this set' }
  if (value !== undefined && !isOwn) return { path: ['value'], message: 'is not for this rule: the standard names the number itself' }
  if (value !== undefined && says !== 'yes') return { path: ['value'], message: 'stands with the answer "yes" only' }
  // an auditor of a standard asks for the reason of each one that is left out
  if (says === 'not_ours' && words === undefined && law.points) return { path: ['words'], message: 'are missing: say why this is not about you' }
  if (rule && !asksPerson(rule)) {
    if (says === 'not_ours' ? !mayNotApply(rule) : value === undefined) return { path: [], message: 'is no question of this set' }
    if (on !== undefined) return { path: ['on'], message: 'is not for this rule' }
  }
  return null
}

function setBy(id: LawSetId, set: SetInUse, before: SetInUse | undefined, { by, now, lawOf = findLawSet }: Hand, issues: Issue[]): SetInUse {
  const [law, at] = [lawOf(id), { by, at: new Date(now).toISOString() }]
  // a newer edition comes in only when somebody asks for it: a version that was approved does not change by an update of the program
  const isTakenIn = !before || (set.edition > before.edition && isOlderEdition(id, before, law))
  const base = isTakenIn ? { edition: law.edition, adds: addsOf(law), ...at } : { edition: before.edition, adds: before.adds ?? {}, by: before.by, at: before.at }
  // a day later, because it is tomorrow already where somebody sits
  const isToCome = (day: string): boolean => Date.parse(day) > now + 86_400_000
  const answers = Object.entries(set.answers ?? {}).map(([rule, { says, words = '', on, value }]) => {
    const old = before?.answers?.[rule]
    const answer = { says, ...(words.trim() !== '' && { words: words.trim() }), ...(on !== undefined && { on }), ...(value !== undefined && { value }) }
    if (old && old.says === says && (old.words ?? '') === words.trim() && old.on === on && old.value === value) return [rule, old]
    const wrong = whyNoAnswer(law, rule, answer, old !== undefined)
    if (wrong) issues.push({ path: ['sets', id, 'answers', rule, ...wrong.path], message: wrong.message })
    if (on !== undefined && isToCome(on)) issues.push({ path: ['sets', id, 'answers', rule, 'on'], message: 'is a day that is still to come' })
    return [rule, { ...answer, ...at }]
  })
  const { lawyer } = set
  const was = before?.lawyer
  if (lawyer && isToCome(lawyer.on)) issues.push({ path: ['sets', id, 'lawyer', 'on'], message: 'is a day that is still to come' })
  return {
    ...base,
    ...(answers.length > 0 && { answers: Object.fromEntries(answers) as NonNullable<SetInUse['answers']> }),
    ...(lawyer && { lawyer: was?.name === lawyer.name.trim() && was.on === lawyer.on ? was : { name: lawyer.name.trim(), on: lawyer.on, ...at } }),
  }
}

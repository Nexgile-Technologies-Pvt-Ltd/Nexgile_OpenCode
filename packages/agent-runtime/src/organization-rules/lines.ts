/** Which lines of what holds in an area come from the rules of the organisation, for the page that shows them: an area cannot make those looser. */
import { type AskedQuestion, isSameBelowText, looserMessages, FILE_EXTRAS, looserSense, looserSources, type OwnJudgedRule, SEVERITIES } from '@nexgile/agent-spec/content-rules'
import type { AreaChecks } from '../company-checks/index.ts'
import { type ContentPolicy, type HarmPolicy, type KindForPeople, NOTHING_ASKED } from '../content-checks/index.ts'
import { CONTENT_PLACES, CONTENT_SHAPES, type ContentShape, ORDER_MARKS } from '../contracts/index.ts'
import type { HeldRules } from './held.ts'

export interface RulesLines {
  /**
   * `places.input.email`, `marks.<mark>`, `checks.<id>`, `notKept.<kind>`, `hiddenAs.date`, `sources`, `messagesToOne`, `belowEmails`, `sense`, `severity.then.high`, `severity.of.email`, and `own.0`, `topics.2`, `onlyTopics.0`, `judged.questions.3` or
   * `judged.own.1`: which one of the list that holds, and `classes.protected`, because the organisation and the area can use one name for two things. A line that the area makes stricter is the area's.
   */
  from: string[]
  /** What the organisation asks for about harmful content. Null: nothing. */
  harm: Pick<HarmPolicy, 'places' | 'away'> | null
  /** What the area lets stay readable, or lets people see, and the organisation does not. It counts for nothing. */
  leftOut: { readable: string[]; shownToPeople: KindForPeople[] }
}

/** A rule in words is the same one where it says the same, in the same places: the name of the second of two gets a number when they are put together. */
const sameRule = (rule: AskedQuestion | OwnJudgedRule): string => JSON.stringify('id' in rule ? [rule.id, rule.places] : [rule.rule, rule.severity, rule.places])

/** `own`: what the settings of the area alone say. `holds`: the two together, as `above` gives them. */
export function linesOf({ content, checks }: HeldRules, own: ContentPolicy, holds: ContentPolicy): RulesLines {
  const asked: AreaChecks = checks
  const from = Object.keys(asked).map((id) => `checks.${id}`)
  if (!content) return { from, harm: null, leftOut: { readable: [], shownToPeople: [] } }
  const says = (path: string, rule: string, neutral: string, held: string): void => void (rule !== neutral && rule === held && from.push(path))
  for (const place of CONTENT_PLACES) for (const kind of CONTENT_SHAPES) says(`places.${place}.${kind}`, content.places[place][kind], NOTHING_ASKED.places[place][kind], holds.places[place][kind])
  for (const mark of ORDER_MARKS) says(`marks.${mark}`, content.marks[mark], NOTHING_ASKED.marks[mark], holds.marks[mark])
  for (const what of FILE_EXTRAS) says(`filesToOutside.${what}`, content.filesToOutside[what], NOTHING_ASKED.filesToOutside[what], holds.filesToOutside[what])
  from.push(...content.notKept.filter((kind) => !own.notKept.includes(kind)).map((kind) => `notKept.${kind}`))
  for (const kind of ['date', 'link'] as const) if (CONTENT_PLACES.some((place) => !['let_through', 'note'].includes(content.places[place][kind])) && content.hiddenAs[kind] === holds.hiddenAs[kind]) from.push(`hiddenAs.${kind}`)
  if (content.sources && holds.sources && looserSources(content.sources, holds.sources).length === 0 && looserSources(holds.sources, content.sources).length === 0) from.push('sources')
  if (content.whatWasDone && holds.whatWasDone && content.whatWasDone.below === holds.whatWasDone.below) from.push('whatWasDone')
  if (content.everyQuestion && holds.everyQuestion && content.everyQuestion.below === holds.everyQuestion.below) from.push('everyQuestion')
  if (content.messagesToOne && looserMessages(holds.messagesToOne, content.messagesToOne).length === 0) from.push('messagesToOne')
  if (content.belowEmails && holds.belowEmails && isSameBelowText(content.belowEmails, holds.belowEmails)) from.push('belowEmails')
  for (const list of ['own', 'topics'] as const) {
    const asks: readonly unknown[] = content[list]
    // one that the area has in a stricter form is not in what holds any more
    from.push(...holds[list].flatMap((rule, index) => (asks.includes(rule) ? [`${list}.${index}`] : [])))
  }
  // which of the lists, and `sense`
  from.push(...holds.onlyTopics.flatMap((list, index) => (content.onlyTopics.includes(list) ? [`onlyTopics.${index}`] : [])))
  if (content.sense && holds.sense && looserSense(content.sense, holds.sense).length === 0 && looserSense(holds.sense, content.sense).length === 0) from.push('sense')
  for (const severity of SEVERITIES) if (content.severity?.then[severity] && content.severity.then[severity] === holds.severity?.then[severity]) from.push(`severity.then.${severity}`)
  from.push(...Object.entries(content.severity?.of ?? {}).flatMap(([what, severity]) => (holds.severity?.of[what] === severity ? [`severity.of.${what}`] : [])))
  for (const list of ['questions', 'own'] as const) {
    const asks = (content.judged?.[list] ?? []).map(sameRule)
    from.push(...(holds.judged?.[list] ?? []).flatMap((rule, index) => (asks.includes(sameRule(rule)) ? [`judged.${list}.${index}`] : [])))
  }
  from.push(...new Set(content.classes.flatMap(({ rules }) => rules.map((rule) => `classes.${rule.from}`))))
  return {
    from,
    harm: content.harm && { places: content.harm.places, away: content.harm.away },
    leftOut: { readable: own.readable.filter((entry) => !holds.readable.includes(entry)), shownToPeople: own.shownToPeople.filter((kind) => !holds.shownToPeople.includes(kind)) },
  }
}

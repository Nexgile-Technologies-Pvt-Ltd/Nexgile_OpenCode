/** What the scores of real work are called on the pages (docs/agents/quality.md). */
import { daysLater } from '../agents/cost.ts'
import type { Answer } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'
import { shortDayIn, weekdayIn } from '../ui/time.ts'

export type AgentScore = Answer<'quality.list'>['agents'][number]
/** Whether a test can be made out of a run in this area. */
export type CaseTestsAre = Answer<'quality.list'>['caseTests']
export type Warning = AgentScore['warnings'][number]
export type ScoreDays = Answer<'quality.days'>
export type ScoreDay = ScoreDays['days'][number]
export type JudgedRun = Answer<'quality.runs'>['runs'][number]
export type Judgement = JudgedRun['judges'][number]

/** All judges are brought to this scale. */
export const [LOWEST, HIGHEST] = [1, 5]

export const keyOf = ({ package: name, agent }: { package: string; agent: string }): string => `${name}/${agent}`

const MINUS = '\u2212'
/** `4.6`, and with `isChange` `+0.1` or `−0.5` */
export const scoreIn = (language: Texts['language'], score: number, { isChange = false } = {}): string =>
  score.toLocaleString(language, { minimumFractionDigits: 1, maximumFractionDigits: 1, signDisplay: isChange ? 'exceptZero' : 'auto' }).replace('-', MINUS)

/** With its package where another agent has the same name. */
export function agentName({ t }: Pick<Texts, 't'>, one: AgentScore, all: readonly AgentScore[]): string {
  const name = visible(one.agentTitle ?? one.agent)
  const isAlone = all.every((other) => other === one || (other.agentTitle ?? other.agent) !== (one.agentTitle ?? one.agent))
  return isAlone ? name : t('quality.agent.of', { agent: name, package: visible(one.packageTitle ?? one.package) })
}

/** Whoever has to be looked at comes first, and the others by their names, as the Runtime gives them. */
export const byNeed = (agents: readonly AgentScore[]): AgentScore[] => agents.toSorted((a, b) => needOf(a) - needOf(b))
const needOf = ({ warnings, isUnsure }: AgentScore): number => (warnings.length > 0 ? 0 : isUnsure ? 1 : 2)

export interface Badge {
  text: string
  /** What the number is compared with, for whoever hears the page. */
  more: string | null
  tone: 'good' | 'waiting' | 'plain'
}

/** Beside the name of an agent: by how much its score changed, and whether it is under the limit. */
export function badgesOf(texts: Texts, { change, warnings, setting }: Pick<AgentScore, 'change' | 'warnings' | 'setting'>, today: string): Badge[] {
  const { t, language } = texts
  const badges: Badge[] = []
  const under = warnings.find((one) => one.why === 'under')
  if (change !== null) {
    const by = scoreIn(language, change.by, { isChange: true })
    if (change.since !== null) badges.push({ text: t('quality.change.since', { by, day: sinceIn(language, change.since, today) }), more: null, tone: 'waiting' })
    else if (change.by === 0) badges.push({ text: t('quality.change.same'), more: null, tone: under ? 'plain' : 'good' })
    else badges.push({ text: by, more: t('quality.change.week'), tone: change.by > 0 && !under ? 'good' : 'plain' })
  }
  if (under && setting?.warnUnder) badges.push({ text: t('quality.under', { limit: scoreIn(language, setting.warnUnder) }), more: null, tone: 'waiting' })
  return badges
}

/** `Monday`, and longer ago `12 Dec` */
const sinceIn = (language: Texts['language'], day: string, today: string): string => (day > daysLater(today, -7) ? weekdayIn(language, day) : shortDayIn(language, day))

/** `Warning sent on 21 Dec: …`. Somebody was told on the morning after the day that has the mark. */
export function warningText({ t, language }: Texts, warning: Warning, days: readonly ScoreDay[]): string {
  const marked = days.findLast(({ warned }) => warned === warning.why)?.day
  const what = warning.why === 'under'
    ? t('quality.warned.under', { count: warning.days, limit: scoreIn(language, warning.limit) })
    : t('quality.warned.fell', { by: scoreIn(language, warning.average - warning.before, { isChange: true }), version: visible(warning.version) })
  return marked === undefined ? t('quality.warned.now', { what }) : t('quality.warned.on', { day: shortDayIn(language, daysLater(marked, 1)), what })
}

/** Why there is no result, or not yet. */
const PROBLEMS: Readonly<Record<string, TextKey>> = {
  no_money: 'quality.problem.no_money',
  judge_away: 'quality.problem.judge_away',
  no_judge: 'quality.problem.no_judge',
  no_price: 'quality.problem.no_price',
  gone: 'quality.problem.gone',
  refused_by_rules: 'quality.problem.refused_by_rules',
  no_such_judge: 'quality.problem.no_such_judge',
  nothing_there: 'quality.problem.nothing_there',
  nothing_to_judge: 'quality.problem.nothing_to_judge',
  nobody_knows: 'quality.problem.nobody_knows',
  not_at_end: 'quality.problem.not_at_end',
  does_not_fit: 'quality.problem.does_not_fit',
  judge_is_writer: 'quality.problem.judge_is_writer',
  judge_too_long: 'quality.problem.judge_too_long',
  judge_unclear: 'quality.problem.judge_unclear',
  broken: 'quality.problem.broken',
}
export const problemText = ({ t }: Pick<Texts, 't'>, code: string | null): string => {
  if (code === null) return t('quality.problem.none')
  const key = Object.hasOwn(PROBLEMS, code) ? PROBLEMS[code] : undefined
  return key ? t(key) : t('quality.problem.other', { code })
}

/** As the judge says it: `40 %`, `no`, `2 of 5`. */
export function resultText(texts: Texts, { result, least, most, problem }: Pick<Judgement, 'result' | 'least' | 'most' | 'problem'>): string {
  const { t, language } = texts
  if (result === null) return problemText(texts, problem)
  if (least === 0 && most === 1) return t(result >= 1 ? 'quality.result.yes' : 'quality.result.no')
  if (least === 0 && most === 100) return new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 0 }).format(result / 100)
  return t('quality.result.of', { result: result.toLocaleString(language, { maximumFractionDigits: 1 }), most: most.toLocaleString(language) })
}

export const isLowResult = ({ result, goodFrom }: Pick<Judgement, 'result' | 'goodFrom'>): boolean => result !== null && result < goodFrom

/** Why nothing stands where a judge or a person has said why. Null: it stands there, or there is nothing to say. */
export function hiddenText({ t }: Pick<Texts, 't'>, words: JudgedRun['words']): string | null {
  return words === 'shown' ? null : t(words === 'hidden' ? 'quality.words.hidden' : 'quality.words.others')
}

export interface Gap {
  from: string
  to: string
  problem: string | null
  /** It is over, and nobody judges its runs any more. */
  isOver: boolean
}

/** Days on which a sample was taken and nothing was judged. Days beside each other with the same reason stand together. */
export function gapsOf(days: readonly ScoreDay[]): Gap[] {
  const gaps: Gap[] = []
  for (const { day, chosen, judged, waits, problem } of days) {
    if (chosen === 0 || judged > 0) continue
    const last = gaps.at(-1)
    const isOver = waits === 0
    if (last && last.problem === problem && last.isOver === isOver && daysLater(last.to, 1) === day) last.to = day
    else gaps.push({ from: day, to: day, problem, isOver })
  }
  return gaps
}

export const spanIn = (language: Texts['language'], { from, to }: Pick<Gap, 'from' | 'to'>): string => (from === to ? shortDayIn(language, from) : `${shortDayIn(language, from)} – ${shortDayIn(language, to)}`)

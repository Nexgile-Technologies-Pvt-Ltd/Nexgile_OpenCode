/** What the scores of real work are called on the pages (docs/agents/quality.md). */
import { rangesOf, rankOf, worseOf } from '@nexgile/agent-spec/severity'
import { daysLater } from '../agents/cost.ts'
import type { Answer } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'
import type { WhyOf } from './form.ts'
import { nounsOf, type WorkKind } from './kinds.ts'
import { nearDayIn, shortDayIn, weekdayIn } from '../ui/time.ts'

export type AgentScore = Answer<'quality.list'>['agents'][number]
/** Whether a test can be made out of a run in this area. */
export type CaseTestsAre = Answer<'quality.list'>['caseTests']
export type Warning = AgentScore['warnings'][number]
export type ScoreDays = Answer<'quality.days'>
export type ScoreDay = ScoreDays['days'][number]
export type JudgedRun = Answer<'quality.runs'>['runs'][number]
export type ReasonOfDays = ScoreDays['reasons'][number]
export type ToolOfDays = ScoreDays['tools'][number]
export type Judgement = JudgedRun['judges'][number]
export type JudgeOfEntry = NonNullable<AgentScore['setting']>['judges'][number]
/** Up to which result a finding is how bad, as the settings and a package say it. */
export type UpTo = NonNullable<JudgeOfEntry['severity']>
export type ScaleOfJudge = NonNullable<JudgeOfEntry['scale']>
/** Of a judge that is a program, with their names (EVA-5). */
export type OwnValues = NonNullable<JudgeOfEntry['values']>
const MOST_WORDS = 5
/** `0.01`, `yes`, `poison, toxic and 3 more` */
export const sayValue = ({ t }: Pick<Texts, 't'>, value: OwnValues[string]): string =>
  typeof value === 'boolean' ? t(value ? 'quality.values.yes' : 'quality.values.no') : !Array.isArray(value) ? String(value)
    : value.length <= MOST_WORDS ? value.join(', ') : t('quality.values.more', { some: value.slice(0, MOST_WORDS).join(', '), count: value.length - MOST_WORDS })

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

/** Whoever has to be looked at comes first: the most critical findings before every average. The others stand by their names, as the Runtime gives them. */
export const byNeed = (agents: readonly AgentScore[]): AgentScore[] => agents.toSorted((a, b) => b.critical - a.critical || needOf(a) - needOf(b))
const needOf = ({ warnings, isUnsure }: AgentScore): number => (warnings.length > 0 ? 0 : isUnsure ? 1 : 2)

export interface Badge {
  text: string
  /** What the number is compared with, for whoever hears the page. */
  more: string | null
  tone: 'bad' | 'good' | 'waiting' | 'plain'
}

/** Beside the name of an agent: whether something critical was found, by how much its score changed, and whether it is under the limit. */
export function badgesOf(texts: Texts, { change, critical, warnings, setting }: Pick<AgentScore, 'change' | 'critical' | 'warnings' | 'setting'>, today: string): Badge[] {
  const { t, language } = texts
  const badges: Badge[] = critical > 0 ? [{ text: t('quality.critical', { count: critical }), more: t('quality.critical.week'), tone: 'bad' }] : []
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
const sinceIn = (language: Texts['language'], day: string, today: string): string => (day > daysLater(today, -7) ? weekdayIn(language, day) : nearDayIn(language, day, today))

/** `Warning sent on 21 Dec: …`. Somebody was told on the morning after the day that has the mark. */
export function warningText({ t, language }: Texts, warning: Warning, days: readonly ScoreDay[], today?: string): string {
  const marked = days.findLast(({ warned }) => warned === warning.why)?.day
  const what = warning.why === 'under'
    ? t('quality.warned.under', { days: warning.days, score: scoreIn(language, warning.average), limit: scoreIn(language, warning.limit) })
    : t('quality.warned.fell', { by: scoreIn(language, warning.average - warning.before, { isChange: true }), version: visible(warning.version) })
  const told = warning.toolTitle === null ? what : t('quality.warned.ofTool', { tool: visible(warning.toolTitle), what })
  return marked === undefined ? t('quality.warned.now', { what: told }) : t('quality.warned.on', { day: nearDayIn(language, daysLater(marked, 1), today), what: told })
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
  no_box: 'quality.problem.no_box',
  box_away: 'quality.problem.box_away',
  code_refused: 'quality.problem.code_refused',
  code_failed: 'quality.problem.code_failed',
  code_mark: 'quality.problem.code_mark',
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

// --- How bad (EVA-2) --------------------------------------------------------------------------------------------------------------------------

/** One result of a scale, as short as it can be: `2`, `40 %`, `“no”`. */
export const markOf = (texts: Texts, scale: Pick<ScaleOfJudge, 'least' | 'most'>, result: number): string => {
  const { least, most } = scale
  if (least !== 0 || (most !== 1 && most !== 100)) return result.toLocaleString(texts.language)
  const words = resultText(texts, { result, least, most, problem: null })
  return most === 1 ? texts.t('runs.quoted', { text: words }) : words
}

/** `1 or 2 is critical, 3 is medium` */
export function severityWords(texts: Texts, upTo: UpTo, scale: ScaleOfJudge): string {
  const { t, language } = texts
  const each = rangesOf(upTo, scale).map(({ from, to, severity }) => {
    const [first, last] = [markOf(texts, scale, from), markOf(texts, scale, to)]
    return t('quality.severity.is', { mark: from === to ? first : t(to === from + 1 ? 'quality.severity.or' : 'quality.severity.to', { from: first, to: last }), severity: t(`severity.${severity}`) })
  })
  return new Intl.ListFormat(language, { type: 'unit' }).format(each)
}

/** What counts for this judge: the worse one of what the setting and the package say. */
export function howBad(texts: Texts, { severity, ofPackage, scale }: Pick<JudgeOfEntry, 'severity' | 'ofPackage' | 'scale'>): string {
  const upTo = scale && worseOf(severity, ofPackage, scale)
  return upTo && scale ? severityWords(texts, upTo, scale) : texts.t('quality.severity.unsaid')
}

/** Whether a judge fits an agent, and why, in one sentence. */
export function whyText(texts: Texts, { why, what, count }: WhyOf): string {
  const { t } = texts
  // one place or several are one sentence with a number in it
  return t(`quality.why.${why === 'searches_one' || why === 'searches_many' ? 'searches' : why}`, { what: what === null ? '' : t('runs.quoted', { text: visible(what) }), count })
}

/** What a judge found comes with the worst first, and of the same kind in the order of the settings. */
export const worstFirst = <T extends Pick<Judgement, 'severity'>>(judges: readonly T[]): T[] => judges.toSorted((a, b) => rankOf(a.severity) - rankOf(b.severity))

/** `Refunds · 12 calls judged`: so many of this kind, for whoever needs the number in a sentence. */
export const countOf = (texts: Texts, key: 'quality.card.judged' | 'quality.day.judged', kind: WorkKind, { judged, runs }: { judged: number; runs: number }): string => texts.t(key, { count: judged, runs, ofWorks: nounsOf(texts, kind, runs).ofWorks })

/** What the newest release did that the one before it did not. Null: nothing critical is new, or there is none before it. */
export function newlyCritical({ versions }: Pick<ScoreDays, 'versions'>): { version: string; before: string; found: ScoreDays['versions'][number]['found'] } | null {
  const [newest, before] = versions
  const found = newest?.found.filter(({ isNew }) => isNew) ?? []
  return newest && before && found.length > 0 ? { version: newest.version, before: before.version, found } : null
}

export const isLowResult = ({ result, goodFrom }: Pick<Judgement, 'result' | 'goodFrom'>): boolean => result !== null && result < goodFrom

/** Why nothing stands where a judge or a person has said why. Null: it stands there, or there is nothing to say. */
export function hiddenText({ t }: Pick<Texts, 't'>, { words, message }: Pick<JudgedRun, 'words'> & Partial<Pick<JudgedRun, 'message'>>): string | null {
  if (words === 'shown') return null
  // in a conversation nothing has to be read with anybody's access: what was said in it is theirs, and no role reads it
  const isOfTalk = message != null
  if (words === 'hidden') return t(isOfTalk ? 'quality.words.hidden.ofTalk' : 'quality.words.hidden')
  return t(isOfTalk ? 'quality.words.ofTalk' : 'quality.words.others')
}

/** Who does not read the words is told so once above a list, and not at each run. */
export const hiddenAbove = (texts: Pick<Texts, 't'>, runs: ReadonlyArray<Pick<JudgedRun, 'words' | 'message'>>): string[] => [...new Set(runs.flatMap((run) => (run.words === 'hidden' ? [hiddenText(texts, run)!] : [])))]

export interface Gap {
  from: string
  to: string
  problem: string | null
  /** It is over, and nobody judges its runs any more. */
  isOver: boolean
}

export interface OneRelease {
  version: string
  /** From 0 to 1, at the time of the day at which it came. */
  at: number
}
/**
 * The names of releases above a chart, each beside its line: behind it, and close to the end before it. `needs`: the room for a name, as a share of the width. Releases whose names
 * would stand on each other have one name, which counts them (`count`): their versions are in the table.
 */
export function namesOf(releases: readonly OneRelease[], needs: number): Array<OneRelease & { isAtEnd: boolean; count: number }> {
  const names: Array<OneRelease & { isAtEnd: boolean; count: number }> = []
  for (const one of releases) {
    const isAtEnd = one.at > 1 - needs
    const last = names.at(-1)
    if (last && (isAtEnd ? one.at - needs : one.at) < (last.isAtEnd ? last.at : last.at + needs)) last.count++
    else names.push({ ...one, isAtEnd, count: 1 })
  }
  return names
}

/**
 * Where the name of the limit stands, so that no score runs through it: at the end of its line, or at the start when the scores cross the limit below the end only. It is above the line
 * where the scores are below it.
 */
export function placeOfLimit(scores: ReadonlyArray<number | null>, limit: number): { isAtStart: boolean; isAbove: boolean } {
  const share = Math.ceil(scores.length / 4)
  const [start, end] = [scores.slice(0, share), scores.slice(-share)].map((part) => {
    const those = part.filter((score) => score !== null)
    const below = those.filter((score) => score < limit).length
    return { isCrossed: below > 0 && below < those.length, isAbove: those.length > 0 && those.reduce((sum, score) => sum + score, 0) / those.length < limit }
  }) as [{ isCrossed: boolean; isAbove: boolean }, { isCrossed: boolean; isAbove: boolean }]
  const isAtStart = end.isCrossed && !start.isCrossed
  return { isAtStart, isAbove: (isAtStart ? start : end).isAbove }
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

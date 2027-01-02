/** Rounds of judging (EVA-4, docs/agents/quality.md): what it is going to cost, and how the pages say what came out of it. */
import type { Answer } from '../../api/client.ts'
import type { Texts } from '../../i18n/index.ts'
import { tagOf } from '../../runs/lengths.ts'
import { HIGHEST, LOWEST, scoreIn } from '../results.ts'

export type Look = Answer<'quality_rounds.look'>
export type JudgeToChoose = Look['judges'][number]
export type RoundPage = Answer<'quality_rounds.get'>
export type Round = RoundPage['round']
export type JudgeOfRound = Round['judges'][number]
export type LeftOut = keyof Round['leftOut']

// --- What it costs --------------------------------------------------------------------------------------------------------------------------

export interface Expected {
  /** In US dollars. Null: nobody knows what one of them costs. */
  usd: number | null
  ms: number
  /** Each model once, by its name. */
  models: string[]
  /** One of them is a program, which costs nothing. */
  hasProgram: boolean
}

/** What these judges cost together, before anybody pays for it. */
export function expectedOf(judges: readonly Pick<JudgeToChoose, 'costUsd' | 'tookMs' | 'model' | 'role'>[]): Expected {
  return {
    usd: judges.reduce<number | null>((sum, { costUsd }) => (sum === null || costUsd === null ? null : sum + costUsd), 0),
    ms: judges.reduce((sum, { tookMs }) => sum + tookMs, 0),
    models: [...new Set(judges.flatMap(({ model }) => model ?? []))],
    hasProgram: judges.some(({ role }) => role === null),
  }
}

/** For how many of the runs the money of today is enough. Null: for all of them, or nobody knows it. */
export function enoughFor({ usd }: Pick<Expected, 'usd'>, left: string, runs: number): number | null {
  return usd === null || usd <= Number(left) ? null : Math.min(runs - 1, Math.max(0, Math.floor((Number(left) / usd) * runs)))
}

/** On as long as nobody has turned it: a judge of the daily sample that can be asked now. */
export const isOnAtFirst = ({ id, isOfArea, problem }: Pick<JudgeToChoose, 'id' | 'isOfArea' | 'problem'>, wanted: readonly string[] | null): boolean => problem === null && (wanted === null ? isOfArea : wanted.includes(id))

export type GroupOfJudges = 'sample' | 'own' | 'fitting' | 'others'
/** Where a judge stands in the list: those of the daily sample, those of the packages, the ready ones that fit, and all others. */
export const groupOf = ({ isOfArea, fits, judge }: Pick<JudgeToChoose, 'isOfArea' | 'fits' | 'judge'>): GroupOfJudges => (isOfArea ? 'sample' : judge.ready === undefined ? 'own' : fits === 'offered' ? 'fitting' : 'others')

// --- What came out of it --------------------------------------------------------------------------------------------------------------------

type OfScale = Pick<JudgeOfRound, 'least' | 'most'>
/** It says yes or no, or a share: then its average is one too. */
export const isShare = ({ least, most }: OfScale): boolean => least === 0 && (most === 1 || most === 100)

/** The average of a judge: `3.4`, and `71 %` of one that says yes or no, or a share. */
export const averageText = (language: Texts['language'], judge: OfScale, average: number): string =>
  isShare(judge) ? new Intl.NumberFormat(tagOf(language), { style: 'percent', maximumFractionDigits: 0 }).format((average - LOWEST) / (HIGHEST - LOWEST)) : scoreIn(language, average)

/** So much lower than what it is compared with, that somebody should look at it. */
export const MUCH_LOWER = 0.3
export const isMuchLower = (average: number | null, other: number | null): boolean => average !== null && other !== null && Math.round((other - average) * 100) >= MUCH_LOWER * 100

/** So many pieces of the work are over, of so many. */
export const doneOf = ({ pieces, waits, leftOver, gone }: Pick<Round, 'pieces' | 'waits' | 'leftOver' | 'gone'>): { done: number; all: number } => ({ done: pieces - waits - leftOver - gone, all: pieces })

/** `2 minutes more` */
export function moreText({ t, language }: Pick<Texts, 't' | 'language'>, ms: number): string {
  if (ms < 55_000) return t('rounds.more.soon')
  const [count, unit] = ms < 90 * 60_000 ? [Math.max(1, Math.round(ms / 60_000)), 'minute'] : [Math.round(ms / 3_600_000), 'hour']
  return t('rounds.more', { time: new Intl.NumberFormat(tagOf(language), { style: 'unit', unit: unit!, unitDisplay: 'long' }).format(count as number) })
}
/** `6 minutes`, for a time that nobody knows to the second. */
export function aboutText(language: Texts['language'], ms: number): string {
  const [count, unit] = ms < 90_000 ? [Math.max(1, Math.round(ms / 1000)), 'second'] : ms < 90 * 60_000 ? [Math.round(ms / 60_000), 'minute'] : [Math.round(ms / 360_000) / 10, 'hour']
  return new Intl.NumberFormat(tagOf(language), { style: 'unit', unit: unit as string, unitDisplay: 'long' }).format(count as number)
}

/** How a round stands, in a few words: `142 of 200, 2 minutes more`. */
export function stateText(texts: Texts, round: Pick<Round, 'state' | 'isEnding' | 'problem' | 'leftMs' | 'pieces' | 'waits' | 'leftOver' | 'gone'>): string {
  const { t, language } = texts
  const { done, all } = doneOf(round)
  const numbers = { count: all, done: done.toLocaleString(tagOf(language)), all: all.toLocaleString(tagOf(language)) }
  if (round.state === 'done') return t(done === all ? 'rounds.state.done' : 'rounds.state.done.part', numbers)
  if (round.state === 'stopped') return t('rounds.state.stopped', numbers)
  const of = t('rounds.state.of', numbers)
  if (round.isEnding) return `${of}, ${t('rounds.state.ending')}`
  if (round.problem !== null) return `${of}, ${t('rounds.state.waits')}`
  return round.leftMs === null ? of : `${of}, ${moreText(texts, round.leftMs)}`
}

export const LEFT_OUT = ['at_work', 'deleted', 'test', 'outside', 'no_agent', 'no_release'] as const satisfies readonly LeftOut[]
/** Why runs were left out, the most frequent reason first. */
export const leftOutOf = (leftOut: Round['leftOut']): Array<{ why: LeftOut; count: number }> => LEFT_OUT.flatMap((why) => (leftOut[why] ? [{ why, count: leftOut[why] }] : [])).toSorted((a, b) => b.count - a.count)

/** The reasons that are like no other one, as the Runtime names them. */
export const OTHERS = 'others'

/** Where Studio puts together what went wrong with the agents of a package, and proposes a change (docs/agents/improve.md). It finds the project by itself. */
export const improvePath = ({ address, runtime }: NonNullable<RoundPage['improve']['studio']>, name: string): string => `${address.replace(/\/+$/, '')}/improve-agent?${new URLSearchParams({ runtime, package: name }).toString()}`

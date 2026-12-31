/** Asks the model of an area about the test texts of its rules, one rule after the other and some texts with each request, until all are judged or somebody stops it (GRD-4). */
import { useEffect, useRef, useState } from 'react'
import { ApiError, type Answer } from '../api/client.ts'
import { API_ROUTES } from '../api/routes.ts'
import type { Texts } from '../i18n/index.ts'
import type { AreaOfMe } from '../pages/index.ts'
import { amountIn, lengthIn } from '../runs/lengths.ts'
import { useAnswer, useConsole } from '../state/console.tsx'

type Measures = Answer<'rule_measures.list'>
export type MeasuredRule = Measures['rules'][number]
export interface Measuring {
  rule: string
  /** So many of its texts were judged up to now. */
  done: number
}

const may = (route: 'rule_measures.go' | 'rule_measures.list', roles: readonly string[]): boolean => (API_ROUTES[route].roles as readonly string[]).some((role) => roles.includes(role))
export const mayMeasure = (roles: readonly string[]): boolean => may('rule_measures.go', roles)
/** An answer that got lost is asked for again: what was judged is not judged twice. */
const TRIES = 3

export interface MeasuresOfArea {
  data: Measures | undefined
  running: Measuring | null
  /** Why it ended before its time. `away`: the model gives no answer. `lost`: the Runtime gives none. */
  problem: 'away' | 'lost' | null
  error: ApiError | null
  /** The rule that was judged to its end last, since this page is open. */
  last: string | null
  go(rules: readonly string[], again?: boolean): void
  stop(): void
}
const FINE = { problem: null, error: null } as const

export function useMeasures({ id: area, roles }: Pick<AreaOfMe, 'id' | 'roles'>, name?: string): MeasuresOfArea {
  const { client } = useConsole()
  const known = useAnswer('rule_measures.list', { params: { area }, query: name === undefined ? {} : { package: name } }, { waits: !may('rule_measures.list', roles) })
  const [later, setLater] = useState<ReadonlyMap<string, MeasuredRule>>(new Map())
  const [running, setRunning] = useState<Measuring | null>(null)
  const [ended, setEnded] = useState<Pick<MeasuresOfArea, 'problem' | 'error'>>(FINE)
  const [last, setLast] = useState<string | null>(null)
  const turn = useRef(0)
  // whoever leaves the page stops it, and the texts that were judged stay judged
  useEffect(() => () => void turn.current++, [])

  async function run(rules: readonly string[], again: boolean): Promise<void> {
    const mine = ++turn.current
    const isOver = (): boolean => turn.current !== mine
    setEnded(FINE)
    setLast(null)
    for (const rule of rules) {
      setRunning({ rule, done: again ? 0 : (later.get(rule) ?? known.data?.rules.find((one) => one.rule === rule))?.measure?.of ?? 0 })
      for (let [isFirst, failures] = [again, 0]; !isOver(); ) {
        try {
          const now = await client('rule_measures.go', { params: { area }, body: { rule, ...(name !== undefined && { package: name }), ...(isFirst && { again: true }) } })
          ;[isFirst, failures] = [false, 0]
          if (isOver()) return
          const one = now.rules.find((other) => other.rule === rule)
          if (one) setLater((all) => new Map(all).set(rule, one))
          setRunning({ rule, done: one?.measure?.of ?? 0 })
          if (now.isAway) return finish({ problem: 'away', error: null })
          if (!one || (one.measure?.of ?? 0) >= one.texts) {
            setLast(rule)
            break
          }
        } catch (error) {
          if (isOver()) return
          if (error instanceof ApiError || ++failures >= TRIES) return finish(error instanceof ApiError ? { problem: null, error } : { problem: 'lost', error: null })
        }
      }
      if (isOver()) return
    }
    finish(FINE)
  }
  function finish(how: Pick<MeasuresOfArea, 'problem' | 'error'>): void {
    setRunning(null)
    setEnded(how)
    void known.refresh()
  }
  return {
    data: known.data && { ...known.data, rules: known.data.rules.map((one) => later.get(one.rule) ?? one) },
    running, ...ended, last,
    go: (rules, again = false) => void run(rules, again),
    stop() {
      turn.current++
      finish(FINE)
    },
  }
}

export interface MeasureWords {
  text: string
  more?: string
  tone: 'good' | 'bad' | 'none'
}
/** `49 of 50 texts right`, and below it what the wrong ones were, how long it took, and what it cost. */
export function measureWords({ t, language }: Pick<Texts, 't' | 'language'>, { texts, measure }: Pick<MeasuredRule, 'texts' | 'measure'>, running: Measuring | null): MeasureWords {
  if (running) return { text: t('rules.measure.runs', { done: running.done, count: texts }), tone: 'none' }
  if (measure === null) return { text: texts === 0 ? t('rules.measure.noTexts') : t('rules.measure.none'), tone: 'none' }
  const { of, right, missed, wrongAlarms, notJudged, verdict, p95Ms, costUsd } = measure
  const more = [
    ...(wrongAlarms > 0 ? [t('rules.measure.alarms', { count: wrongAlarms })] : []), ...(missed > 0 ? [t('rules.measure.missed', { count: missed })] : []), ...(notJudged > 0 ? [t('rules.measure.notJudged', { count: notJudged })] : []),
    t('rules.measure.time', { time: lengthIn(language, p95Ms) }), ...(Number(costUsd) > 0 ? [amountIn(language, costUsd)] : []),
  ].join(' · ')
  const said = t('rules.measure.right', { right, count: of })
  if (of < texts) return { text: t('rules.measure.soFar', { said, count: texts }), more, tone: 'none' }
  if (verdict === 'few') return { text: said, more: `${t('rules.measure.few')} ${more}`, tone: 'none' }
  return verdict === 'good' ? { text: said, more, tone: 'good' } : { text: t('rules.measure.weak', { said }), more, tone: 'bad' }
}

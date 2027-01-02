/** The words of a workstream's goal (AUT-7) that several parts of its page use. */
import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { shownNumber, withUnit, type Goal, type GoalMeasure, type GoalValue } from '@nexgile/shared/threads/goals'
import { hostNow } from '@nexgile/ui/host-clock'

/** Why a value does not count. */
export function useNotCounted(): (not: NonNullable<GoalValue['not']>) => string {
  const { t } = useTranslation()
  return useCallback(({ why, guard, numbers }) => {
    if (why === 'guard') return t('projectGoal.not.guard', { name: guard ?? '' })
    if (why === 'changed_meaning') return t('projectGoal.not.changedMeaning', { name: (numbers ?? []).join(', ') })
    return t(why === 'changed_measure' ? 'projectGoal.not.changedMeasure' : 'projectGoal.not.otherMeasure')
  }, [t])
}

export interface GoalWordsOf {
  /** "Measured by ci/duration.sh, middle of three": the command stands as code. */
  measure: { before: string; code?: string; after: string }
  /** "until 31 March" */
  until?: string
  /** "the number of tests must not fall" */
  guards: string[]
}

type Translate = ReturnType<typeof useTranslation>['t']

/** "the last 7 days" */
const daysOf = (t: Translate, days: number | null): string => (days === null ? t('projectGoal.days.all') : days === 1 ? t('projectGoal.days.yesterday') : t('projectGoal.days.last', { count: days, number: days }))

/** Over which days a number of the company map is asked (#2470). */
export function useNumberDays(): (days: number | null) => string {
  const { t } = useTranslation()
  return useCallback(days => daysOf(t, days), [t])
}

function measureWords(t: Translate, measure: GoalMeasure, runs: number): GoalWordsOf['measure'] {
  const middle = runs > 1 ? t(runs === 3 ? 'projectGoal.by.middle3' : 'projectGoal.by.middle5') : ''
  if (measure.kind === 'command') return { before: t('projectGoal.by.command'), code: measure.command, after: middle }
  if (measure.kind === 'check') return { before: t(measure.what === 'minutes' ? 'projectGoal.by.checkMinutes' : 'projectGoal.by.checkNumber', { name: measure.name }), after: '' }
  if (measure.kind === 'map') return { before: t('projectGoal.by.number', { name: measure.title, days: daysOf(t, measure.days) }), after: '' }
  return { before: t('projectGoal.by.source', { source: measure.source, tool: measure.tool }), after: middle }
}

export function useGoalWords(goal: Goal): GoalWordsOf {
  const { t, i18n } = useTranslation()
  return useMemo(() => {
    const day = new Intl.DateTimeFormat(i18n.resolvedLanguage, { day: 'numeric', month: 'long', ...(goal.until && goal.until.slice(0, 4) !== goal.setAt.slice(0, 4) ? { year: 'numeric' } : {}), timeZone: 'UTC' })
    return {
      measure: measureWords(t, goal.measure, goal.runs),
      ...(goal.until ? { until: t('projectGoal.until', { day: day.format(new Date(`${goal.until}T00:00:00Z`)) }) } : {}),
      guards: goal.guards.map(({ name, way, from }) => t(from === undefined
        ? way === 'not_below' ? 'projectGoal.guard.notBelow' : 'projectGoal.guard.notAbove'
        : way === 'not_below' ? 'projectGoal.guard.notBelowFrom' : 'projectGoal.guard.notAboveFrom', { name, from: from === undefined ? '' : shownNumber(from) })),
    }
  }, [t, i18n.resolvedLanguage, goal])
}

/** "under 10 min" */
export function useTargetWords(): (goal: Pick<Goal, 'way' | 'target' | 'unit'>) => string {
  const { t } = useTranslation()
  return useCallback(({ way, target, unit }) => t(way === 'under' ? 'projectGoal.under' : 'projectGoal.over', { value: withUnit(target, unit) }), [t])
}

/** "Monday, 8:00 AM", with the day of the month when it is more than a week away, and with the zone when it is not the person's own. */
export function useRoundTime(timeZone: string): (at: string) => string {
  const { i18n } = useTranslation()
  return useCallback((at: string) => {
    const isFar = Date.parse(at) - hostNow() > 6.5 * 86_400_000
    const isElsewhere = timeZone !== Intl.DateTimeFormat().resolvedOptions().timeZone
    return new Intl.DateTimeFormat(i18n.resolvedLanguage, {
      weekday: 'long', hour: 'numeric', minute: '2-digit', timeZone, ...(isFar ? { day: 'numeric', month: 'short' } : {}), ...(isElsewhere ? { timeZoneName: 'short' } : {}),
    }).format(Date.parse(at))
  }, [i18n.resolvedLanguage, timeZone])
}

/** "Mon 9:00 AM" of a summary in a channel (AUT-8), with its day when it is older than a week. */
export function useReportTime(): (at: string) => string {
  const { i18n } = useTranslation()
  return useCallback((at: string) => {
    const isOld = hostNow() - Date.parse(at) > 6.5 * 86_400_000
    return new Intl.DateTimeFormat(i18n.resolvedLanguage, { hour: 'numeric', minute: '2-digit', ...(isOld ? { day: 'numeric', month: 'short' } : { weekday: 'short' }) }).format(Date.parse(at))
  }, [i18n.resolvedLanguage])
}

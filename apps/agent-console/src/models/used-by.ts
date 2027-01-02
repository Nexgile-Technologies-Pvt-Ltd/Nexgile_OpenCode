/** Whose tests have to run again after a change of a model, and what the last ones brought, in the words of the reader (CNX-2, docs/agents/models.md#whose-tests-have-to-run-again). */
import type { TextKey, Texts } from '../i18n/index.ts'
import type { Tone } from '../runs/sentence.ts'
import { visible } from '../ui/outside.ts'
import { dateIn, momentIn } from '../ui/time.ts'
import type { ModelsOfArea, Role } from './draft.ts'

export type Used = Role['usedBy'][number]
export type LastTests = NonNullable<NonNullable<Used['tests']>['last']>

export interface Said {
  tone: Tone
  words: string
  /** A sentence of the Runtime or of Studio, which speak English. */
  more: string | null
}

export const areOpen = ({ tests }: Pick<Used, 'tests'>): boolean => tests?.last?.state === 'waiting' || tests?.last?.state === 'running'
/** They have run again since the release was made, and passed with the model that the role has now: the next release can come. */
export const havePassed = ({ tests }: Pick<Used, 'tests'>): boolean => tests?.last?.state === 'passed' && tests.last.asNow === true && !tests.last.older
/** What the next release still waits for. The model for easy requests waits for that release itself, also after the tests passed. */
export const stillAsked = (all: readonly Used[]): Used[] => all.filter((used) => used.tests !== null && used.tests.again !== null && (used.tests.again.why === 'levels' || !havePassed(used)))
/** Somebody can start them: they have to run again, nobody runs them now, and none have passed with this model yet. */
export const canStart = (used: Pick<Used, 'tests'>): boolean => used.tests !== null && used.tests.again !== null && !areOpen(used) && !havePassed(used)

/** First what a person has to do something about. */
export const inOrder = (all: readonly Used[]): Used[] => {
  const isOpen = (used: Used): number => Number(used.tests?.again != null)
  return all.toSorted((a, b) => isOpen(b) - isOpen(a))
}

/** What the report of the release says about the model of this role. */
export function reportText({ t, language }: Texts, { tests }: Pick<Used, 'tests'>, timeZone: string): Said {
  if (tests === null) return { tone: 'plain', words: t('models.used.forTests'), more: null }
  const { again, at } = tests
  const day = at === null ? '' : dateIn(language, Date.parse(at), timeZone)
  if (again === null) return { tone: 'good', words: t('models.used.asNow', { day }), more: null }
  const waits = (words: string, more: string | null = null): Said => ({ tone: 'waiting', words, more })
  if (again.why === 'no_report') return waits(t('models.used.again.noReport'))
  if (again.why === 'other_values') return waits(t('models.used.again.values', { day }))
  if (again.why === 'other_version') return waits(t('models.used.again.version', { day, was: visible(again.was ?? '') }))
  if (again.why === 'levels') return waits(t('models.used.again.levels'))
  if (again.why === 'other_model') return waits(again.was === null ? t('models.used.again.without', { day }) : t('models.used.again.model', { day, was: visible(again.was) }))
  return waits(t('models.used.again.other'), again.message)
}

/** Why Studio does not listen to this Runtime. */
const NOT_HEARD = { studio_off: 'models.used.refused.off', runtime_unknown: 'models.used.refused.unpaired', signature_invalid: 'models.used.refused.unpaired' } as const

/** Why they did not run. Another word stands there with its sentence, or with itself. */
const NOT_RUN: Readonly<Record<string, TextKey>> = {
  ...NOT_HEARD,
  not_taken: 'models.used.notRun.notTaken', lost: 'models.used.notRun.lost', stopped: 'models.used.notRun.stopped',
  studio_away: 'models.used.refused.away', studio_too_old: 'models.used.refused.tooOld', package_unknown: 'models.used.refused.unknown', not_connected: 'models.used.studio.notConnected', no_place: 'models.used.refused.noPlace', tests_running: 'models.used.refused.running',
}

/** What became of the tests that somebody of this area has started. `isActive`: the report of the active release says what they said, so nobody has to do anything with it. */
export function lastText({ t, language }: Texts, last: LastTests, place: string, timeZone: string, isActive = false): Said {
  const at = momentIn(language, Date.parse(last.endedAt ?? last.at), timeZone)
  const who = visible(last.by.name ?? t('shell.somebody'))
  if (last.state === 'waiting') return { tone: 'waiting', words: t('models.used.waiting', { who, at }), more: null }
  if (last.state === 'running') return { tone: 'waiting', words: t('models.used.running', { who, at, place: visible(place) }), more: null }
  if (last.state === 'not_run') {
    const words = Object.hasOwn(NOT_RUN, last.why ?? '') ? t(NOT_RUN[last.why!]!) : ''
    return { tone: 'bad', words: `${t('models.used.notRun', { at })}${words === '' ? '' : ` ${words}`}`, more: last.message ?? (words === '' ? last.why : null) }
  }
  const count = { right: last.right ?? 0, count: last.tests ?? 0, at, version: visible(last.version ?? '') }
  if (last.older) return { tone: 'waiting', words: t('models.used.older', count), more: null }
  if (last.ranAs) return { tone: 'waiting', words: t('models.used.ranAs', { at, was: visible(last.ranAs) }), more: null }
  if (last.asNow === false) return { tone: 'waiting', words: t('models.used.before', count), more: null }
  if (last.state === 'failed') return { tone: 'bad', words: t('models.used.failed', count), more: null }
  if (isActive && last.sameFiles) return { tone: 'good', words: t('models.used.passed', count), more: null }
  return { tone: 'good', words: `${t('models.used.passed', count)} ${t(last.sameFiles ? 'models.used.passed.same' : 'models.used.passed.next', count)}`, more: null }
}

/** Why there is no button to start them. Null: there is one. */
export function noStart({ studio, places }: ModelsOfArea['tests']): TextKey | null {
  if (studio === 'none') return 'models.used.studio.none'
  if (studio === 'not_taken') return 'models.used.studio.notTaken'
  if (studio === 'not_connected') return 'models.used.studio.notConnected'
  return places.length === 0 ? 'models.used.places.none' : null
}

/** What the Runtime calls it when it does not start them. */
export const REFUSED: Readonly<Record<string, TextKey>> = {
  ...NOT_HEARD,
  tests_running: 'models.used.refused.running', package_unknown: 'models.used.refused.unknown', no_place: 'models.used.refused.noPlace', studio_away: 'models.used.refused.away', studio_too_old: 'models.used.refused.tooOld',
  not_connected: 'models.used.studio.notConnected', not_taken: 'models.used.studio.notTaken', none: 'models.used.studio.none', for_tests: 'models.used.forTests',
}

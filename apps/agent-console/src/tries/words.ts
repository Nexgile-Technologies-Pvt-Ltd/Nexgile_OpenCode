/** What the pages say about a run that is tried again as a whole: each try, how all of them ended, and what comes next (docs/agents/tries.md). */
import type { Answer } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import type { Tone } from '../runs/sentence.ts'
import { visible } from '../ui/outside.ts'
import { failedWords } from './why.ts'

export type Series = NonNullable<Answer<'runs.tries'>['series']>
export type Try = Series['tries'][number]
const STATES: Readonly<Record<Try['state'], Tone>> = { queued: 'plain', running: 'waiting', waiting: 'waiting', paused: 'waiting', done: 'good', failed: 'bad', canceled: 'plain', overdue: 'bad' }
export const toneOfTry = ({ state }: Pick<Try, 'state'>): Tone => STATES[state]
/** `done`, `at work`: what stands behind a time. */
export const stateWords = ({ t }: Pick<Texts, 't'>, state: Try['state']): string => t(`tries.state.${state}` satisfies TextKey)

/** What stands behind the time of a try: `failed · bank was away`, `failed at “Book”`, `done`. */
export function tryWords(texts: Pick<Texts, 't'>, { state, failed, how, by }: Pick<Try, 'state' | 'failed' | 'how' | 'by'>): string {
  const { t } = texts
  const who = by === null || how === 'clock' ? null : t(how === 'now' ? 'tries.line.now' : 'tries.line.byHand', { who: by.name === null ? t('shell.somebody') : visible(by.name) })
  const step = failed?.stepTitle ?? failed?.step ?? null
  const said =
    failed === null || failed.as === 'canceled' || (failed.as === 'other' && step === null)
      ? stateWords(texts, state)
      : failed.as === 'other'
        ? failedWords(texts, { as: 'other', step, system: null })
        : t('tries.line.failed', { why: failedWords(texts, { as: failed.as, step, system: failed.system }) })
  return who === null ? said : `${said} · ${who}`
}

/** `second`, `third`: up to the last one that a schedule can ask for. After that somebody has repeated it by hand, and the number says it. */
const nth = ({ t }: Pick<Texts, 't'>, number: number): string | null => (number >= 2 && number <= 11 ? t(`tries.nth.${number}` as TextKey) : null)
function doneWords(texts: Pick<Texts, 't'>, number: number): string {
  const word = nth(texts, number)
  return word === null ? texts.t('tries.end.done.number', { count: number }) : texts.t('tries.end.done.nth', { nth: word })
}
function worksWords(texts: Pick<Texts, 't'>, number: number): string {
  const word = nth(texts, number)
  return word === null ? texts.t('tries.open.works.number', { count: number }) : texts.t('tries.open.works.nth', { nth: word })
}

export interface End {
  tone: 'good' | 'bad' | 'info' | 'none'
  text: string
}
/** How it stands with all tries of one planned time, in a few words: `done at the third try`. */
export function endWords(texts: Pick<Texts, 't'>, { state, why, tries, next, by }: Pick<Series, 'state' | 'why' | 'tries' | 'next' | 'by'>, clock: (at: string) => string): End {
  const { t } = texts
  const last = tries.at(-1)!
  switch (state) {
    case 'done': return { tone: 'good', text: last.number === 1 ? stateWords(texts, 'done') : doneWords(texts, last.number) }
    case 'runs': return { tone: 'info', text: last.number === 1 ? stateWords(texts, last.state) : last.state === 'running' ? worksWords(texts, last.number) : stateWords(texts, last.state) }
    case 'waits': return { tone: 'info', text: next === null ? stateWords(texts, last.state) : t('tries.end.waits', { at: clock(next.at) }) }
    case 'stopped': return { tone: 'none', text: why === 'by_person' ? (by === null ? t('tries.end.stopped') : t('tries.end.by_person', { who: by.name === null ? t('shell.somebody') : visible(by.name) })) : stateWords(texts, last.state === 'failed' ? 'failed' : 'canceled') }
    default: return { tone: state === 'asks' ? 'info' : 'bad', text: t(`tries.end.${why ?? 'last'}` as TextKey) }
  }
}

/** Why no try begins by itself although the setting would let one begin, for whoever has to go on: `No new run: 2 actions were done outside already. Go on from “Book”?` Null: nobody is asked. */
export function askedWords({ t }: Pick<Texts, 't'>, { state, why, tries, outside }: Pick<Series, 'state' | 'why' | 'tries' | 'outside'>): string | null {
  if (state !== 'asks') return null
  const failed = tries.at(-1)?.failed
  const step = failed?.stepTitle ?? failed?.step ?? null
  const says = why === 'unknown' ? t('tries.asks.unknown') : outside && outside.done > 0 ? t('tries.asks.changed', { count: outside.done }) : t('tries.asks.some')
  return step === null ? says : `${says} ${t('tries.asks.goOn', { step: t('runs.quoted', { text: visible(step) }) })}`
}

/** So long after its time a try that waits has something that holds it up. */
const HELD_MS = 60_000
/** What is said of a series that goes on by itself: `Next at 04:30, then at 05:30`. */
export function openWords(texts: Texts, { state, tries, next, then }: Pick<Series, 'state' | 'tries' | 'next' | 'then'>, now: number, clock: (at: string) => string): string {
  const { t, language } = texts
  if (state === 'runs' || next === null) return worksWords(texts, tries.at(-1)!.number)
  if (now - Date.parse(next.at) > HELD_MS) return t('tries.open.held', { at: clock(next.at) })
  if (then.length === 0) return t('tries.open.last', { at: clock(next.at) })
  return t('tries.open.next', { at: clock(next.at), then: new Intl.ListFormat(language === 'en' ? 'en-GB' : 'de-DE', { type: 'conjunction' }).format(then.map(clock)) })
}

/** Why a button for the tries did nothing, in the words of the page. */
const REFUSED: Readonly<Record<string, TextKey>> = { not_waiting: 'tries.refused.not_waiting', held: 'tries.refused.held', unknown: 'tries.refused.unknown', changed: 'tries.refused.changed' }
export const refusedWords = (reason: string | null): TextKey => (reason !== null && Object.hasOwn(REFUSED, reason) ? REFUSED[reason]! : 'tries.refused.over')

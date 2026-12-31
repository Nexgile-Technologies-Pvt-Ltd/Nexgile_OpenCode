/** The round of better texts (TOL-3): what it would cost before it begins, how far it is, and what became of it. */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioToolTextsFor, StudioToolTextsLook, StudioToolTextsRound } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { LoadingStatus } from '../../../shell/LoadingState'
import { SaidHere } from '../../changes/parts'
import { CARD, SECTION_TITLE } from '../../layout'
import { dollars } from '../../runtimes/runtime-words'
import { Problem } from '../parts'
import { isRunning, type TextsSnapshot } from './texts-store'
import { endedWords, textsProblem } from './words'

/** Money that is less than a cent is said as that. */
const priceOf = (usd: number): string => dollars(usd < 0.01 ? 0.01 : Math.ceil(usd * 100) / 100)

export interface BeforeRoundProps {
  look: StudioToolTextsLook
  estimate: NonNullable<TextsSnapshot['estimate']>
  /** What the person chose, in the list or in a card. */
  named: Extract<StudioToolTextsFor, unknown[]> | null
  error: unknown
  busy: boolean
  onFor(calls: StudioToolTextsFor): void
  onStart(): void
  onClose(): void
}

/** Before a round begins: for which calls, how much is asked, and what it costs. */
export function BeforeRound({ look, estimate: { calls, said }, named, error, busy, onFor, onStart, onClose }: BeforeRoundProps) {
  const { t } = useTranslation()
  const id = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])
  const choices: { key: string; calls: StudioToolTextsFor; count: number }[] = [
    ...(named ? [{ key: 'chosen', calls: named, count: named.length }] : []),
    ...(look.weak > 0 ? [{ key: 'weak', calls: 'weak' as const, count: look.weak }] : []),
    { key: 'all', calls: 'all', count: look.calls },
  ]
  const now = Array.isArray(calls) ? 'chosen' : calls
  const open = look.round?.open ?? 0
  return (
    <section aria-labelledby={id} className={CARD} data-texts-before={now} data-texts-price={said ? (said.costUsd ?? 'unknown') : 'wait'}>
      <h3 id={id} ref={heading} tabIndex={-1} className={SECTION_TITLE}>{t('studio.map.texts.round.title')}</h3>
      <fieldset className="flex min-w-0 flex-col gap-1.5" disabled={busy}>
        <legend className="mb-1.5 text-label-sm font-medium text-secondary">{t('studio.map.texts.round.for')}</legend>
        {choices.map((one) => (
          <label key={one.key} className="flex items-start gap-2 text-label">
            <input type="radio" name={`${id}-for`} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]" checked={now === one.key} onChange={() => onFor(one.calls)} data-texts-for={one.key} />
            <span className="min-w-0">{t(`studio.map.texts.round.of.${one.key}`, { count: one.count, number: formatNumber(one.count) })}</span>
          </label>
        ))}
      </fieldset>
      <SaidHere>
        {said === null && error === null && <LoadingStatus>{t('studio.map.texts.round.counting')}</LoadingStatus>}
        {said && (
          <div className="flex min-w-0 flex-col gap-1 text-label" data-texts-questions={said.questions}>
            {said.calls === 0 ? <p>{t('studio.map.texts.round.nothing')}</p> : (
              <>
                <p>
                  {t('studio.map.texts.round.asks', { count: said.calls, number: formatNumber(said.calls), questions: formatNumber(said.questions), model: said.model ?? t('studio.map.texts.round.aModel') })}{' '}
                  {said.costUsd === null ? t('studio.map.texts.round.noPrice', { most: dollars(said.mostUsd) }) : t('studio.map.texts.round.costs', { cost: priceOf(said.costUsd), most: dollars(said.mostUsd) })}
                </p>
                <p className="text-label-sm text-secondary">{t('studio.map.texts.round.sends')}</p>
              </>
            )}
            {said.written > 0 && <p className="text-label-sm text-secondary">{t('studio.map.texts.round.written', { count: said.written, number: formatNumber(said.written) })}</p>}
          </div>
        )}
      </SaidHere>
      {open > 0 && <Notice tone="info">{t('studio.map.texts.round.replaces', { count: open, number: formatNumber(open) })}</Notice>}
      <Problem error={error} problemOf={textsProblem} {...(said === null && { onRetry: () => onFor(calls) })} />
      <div className="flex flex-wrap gap-2">
        <SecondaryButton disabled={busy} onClick={onClose} data-texts-round-close="">{t('common.cancel')}</SecondaryButton>
        <PrimaryButton disabled={busy || said === null || said.calls === 0} onClick={onStart} data-texts-round-start="">{t(busy ? 'studio.map.texts.round.starting' : 'studio.map.texts.round.start')}</PrimaryButton>
      </div>
    </section>
  )
}

export interface RoundPartProps {
  round: StudioToolTextsRound
  busy: boolean
  /** Null: this person starts and stops nothing. */
  onWork: ((what: 'stop' | 'go_on' | 'measure') => void) | null
}

/** While the model works, and when it came to no end. Nothing about a round that is done. */
export function RoundPart({ round, busy, onWork }: RoundPartProps) {
  const { t } = useTranslation()
  const { asked, waiting, work } = round
  const running = isRunning(round)
  const done = asked - waiting
  const words = running ? null : endedWords(t, round)
  // said once when it ends, and not at each answer of the model
  const [seen, setSeen] = useState(running)
  if (running && !seen) setSeen(true)
  const far = useId()
  const howFar = t('studio.map.texts.round.far', { count: asked, done: formatNumber(done), number: formatNumber(asked) })
  return (
    <div className={running || words ? CARD : 'sr-only'} data-texts-round={running ? work : 'ended'} data-texts-done={done} data-texts-waiting={waiting}>
      {running && (work === 'propose' ? (
        <>
          <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-label"><span id={far}>{t('studio.map.texts.round.working')}</span> <span className="text-label-sm text-secondary tabular-nums">{howFar}</span></p>
          <div role="progressbar" aria-labelledby={far} aria-valuemin={0} aria-valuemax={asked} aria-valuenow={done} aria-valuetext={howFar} className="tool-texts-bar">
            <span style={{ width: `${asked === 0 ? 0 : (100 * done) / asked}%` }} />
          </div>
        </>
      ) : <LoadingStatus>{t('studio.map.texts.round.measuring')}</LoadingStatus>)}
      <SaidHere>
        {words && <p className="text-label" data-texts-ended={round.error ?? ''}>{words}{waiting > 0 && <> {t('studio.map.texts.round.left', { count: waiting, number: formatNumber(waiting) })}</>}</p>}
        {!running && !words && seen && <p className="sr-only">{t('studio.map.texts.round.done')}</p>}
      </SaidHere>
      {onWork && running && <div><SecondaryButton disabled={busy} onClick={() => onWork('stop')} data-texts-stop="">{t('studio.map.texts.round.stop')}</SecondaryButton></div>}
      {onWork && words && waiting > 0 && <div><PrimaryButton disabled={busy} onClick={() => onWork('go_on')} data-texts-go-on="">{t('studio.map.texts.round.goOn', { count: waiting, number: formatNumber(waiting) })}</PrimaryButton></div>}
    </div>
  )
}

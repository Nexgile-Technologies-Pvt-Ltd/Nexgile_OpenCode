/** A check while it is at work: what it does now, and what it waits for. */
import { type Ref, useLayoutEffect, useRef } from 'react'
import { useTexts } from '../state/console.tsx'
import type { Act } from '../ui/act.tsx'
import { Button } from '../ui/Button.tsx'
import { endWords, type LastProof, type Look, stepWords } from './words.ts'

export interface ProofAtWorkProps {
  heading: Ref<HTMLHeadingElement>
  system: string
  last: LastProof
  act: Act<Look>
  onStop(): void
  /** It is over, and the keyboard was in this card, which goes away. */
  onGone(): void
}

export function ProofAtWork({ heading, system, last, act, onStop, onGone }: ProofAtWorkProps) {
  const texts = useTexts()
  const { t } = texts
  const { state, now, isStopAsked, why } = last
  const card = useRef<HTMLElement>(null)
  const gone = useRef(onGone)
  gone.current = onGone
  // a button that cannot be pressed any more loses the keyboard, and nothing says so
  const had = useRef(false)
  useLayoutEffect(() => {
    const own = card.current
    return () => {
      if (had.current && (document.activeElement === document.body || own?.contains(document.activeElement))) gone.current()
    }
  }, [])
  const isLeaving = state === 'leaving'
  const doing = now?.doing == null ? null : stepWords(texts, now.doing)
  return (
    <section ref={card} onFocus={() => (had.current = true)} onBlur={({ relatedTarget }) => (had.current &&= relatedTarget === null)} aria-labelledby="running" className="space-y-3 rounded-lg border border-info/40 bg-info-tint px-4 py-4 text-label">
      <h2 id="running" ref={heading} tabIndex={-1} className="text-label-lg font-semibold">
        {t(isLeaving ? 'connections.check.leaving' : 'connections.check.running')}
      </h2>
      {isLeaving ? (
        <p>
          {why !== null && `${endWords(texts, last, system)} `}
          {t('proofs.leaving.what')}
        </p>
      ) : (
        <p className="break-words">
          {now === null ? t('connections.check.beginsSoon') : t('proofs.progress', { count: now.results.length })} {isStopAsked ? t('connections.check.stops') : doing !== null && t('connections.check.doing', { name: doing })}{' '}
          {!isStopAsked && now?.waits != null && t(`connections.check.waits.${now.waits}`, { system })}
        </p>
      )}
      {!isLeaving && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-secondary">{t('connections.check.goesOnAlone')}</p>
          <Button disabled={act.isBusy || isStopAsked} onClick={onStop}>
            {t('connections.check.stop')}
          </Button>
        </div>
      )}
      {act.trouble}
    </section>
  )
}

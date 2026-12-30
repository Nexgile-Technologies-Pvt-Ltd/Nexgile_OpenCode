/** A check while it is at work: how far it is, what it does now, what it waits for, and what it needs somebody to do over there. */
import type { AppDescription } from '@nexgile/agent-connectors/schema'
import { type Ref, useLayoutEffect, useRef } from 'react'
import { useTexts } from '../../state/console.tsx'
import type { Act } from '../../ui/act.tsx'
import { Button } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { useHeard } from '../../ui/Voice.tsx'
import { endWords, type LastCheck, type Look, nameOf, progressOf } from './words.ts'

export interface RunningProps {
  heading: Ref<HTMLHeadingElement>
  app: AppDescription
  last: LastCheck
  act: Act<Look>
  onStop(): void
  onAnswer(question: number, does: boolean): void
  /** It is over, and the keyboard was in this card, which goes away. */
  onGone(): void
}

export function Running({ heading, app, last, act, onStop, onAnswer, onGone }: RunningProps) {
  const texts = useTexts()
  const { t } = texts
  const { state, now, isStopAsked, question, why } = last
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
  const { done, count } = progressOf(app, now?.results ?? [])
  const isLeaving = state === 'leaving'
  const title = t(isLeaving ? 'connections.check.leaving' : 'connections.check.running')
  const text = now === null ? t('connections.check.beginsSoon') : t('connections.check.progress', { done, count })
  const doing = now?.doing == null ? null : nameOf(texts, app, { kind: 'action', name: now.doing })
  return (
    <section ref={card} onFocus={() => (had.current = true)} onBlur={({ relatedTarget }) => (had.current &&= relatedTarget === null)} aria-labelledby="running" className="space-y-3 rounded-lg border border-info/40 bg-info-tint px-4 py-4 text-label">
      <h2 id="running" ref={heading} tabIndex={-1} className="text-label-lg font-semibold">
        {title}
      </h2>
      {isLeaving ? (
        <p>
          {why !== null && `${endWords(texts, last, app.name)} `}
          {t('connections.check.leaving.what')}
        </p>
      ) : (
        <>
          <div role="progressbar" aria-label={title} aria-valuemin={0} aria-valuemax={count} aria-valuenow={done} aria-valuetext={text} className="h-1.5 overflow-hidden rounded-full bg-fill-selected">
            <div className="h-full bg-accent-solid motion-safe:transition-[width]" style={{ width: `${Math.round((done / count) * 100)}%` }} />
          </div>
          <p className="break-words">
            {text} {isStopAsked ? t('connections.check.stops') : doing !== null && t('connections.check.doing', { name: visible(doing) })} {!isStopAsked && now?.waits != null && t(`connections.check.waits.${now.waits}`, { system: app.name })}
          </p>
        </>
      )}
      {question && !isStopAsked && <Asked key={question.number} question={question} act={act} onAnswer={onAnswer} />}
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

function Asked({ question: { number, words, link, isAgreed }, act, onAnswer }: { question: NonNullable<LastCheck['question']>; act: Act<Look>; onAnswer(question: number, does: boolean): void }) {
  const { t, language } = useTexts()
  useHeard(() => `${t('connections.check.asked')} ${visible(words[language])}`, { when: number, isAnswer: true, isAside: true })
  return (
    <Notice title={t('connections.check.asked')}>
      <p className="mt-1 break-words">{visible(words[language])}</p>
      {link !== null && isWeb(link) && (
        <p className="mt-1">
          <a href={link} target="_blank" rel="noopener noreferrer" className="wrap-anywhere underline underline-offset-2">
            {visible(link)}
          </a>
        </p>
      )}
      {isAgreed ? (
        <p className="mt-2 font-medium">{t('connections.check.looksFor')}</p>
      ) : (
        <div className="mt-3 flex flex-wrap gap-3">
          <Button look="main" disabled={act.isBusy} onClick={() => onAnswer(number, true)}>
            {t('connections.check.asked.yes')}
          </Button>
          <Button disabled={act.isBusy} onClick={() => onAnswer(number, false)}>
            {t('connections.check.asked.no')}
          </Button>
        </div>
      )}
    </Notice>
  )
}

/** What a system gives as an address can be anything. */
export const isWeb = (address: string): boolean => URL.canParse(address) && new URL(address).protocol === 'https:'

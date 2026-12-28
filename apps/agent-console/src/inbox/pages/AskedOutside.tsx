/**
 * People outside the company who were asked too (docs/agents/outside-answers.md): how far each one is, what they were sent word for word, and for
 * who decides here a new link, or none any more.
 */
import { useRef, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { Dot } from '../../runs/pages/StateMark.tsx'
import type { Tone } from '../../runs/sentence.ts'
import type { Times } from '../../runs/times.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Lingers } from '../../ui/Lingers.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Question as Sure } from '../../ui/Question.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { Said } from '../../ui/Voice.tsx'
import { isBlocked, useSend } from '../use-send.ts'
import type { Approval } from '../words.ts'
import { Section, SendingNotice } from './parts.tsx'
import { Quote } from './Values.tsx'

type Outside = Approval['outside'][number]
type Why = NonNullable<Answer<'outside_people.renew'>['why']>
const TONES: Record<Outside['state'], Tone> = { asked: 'waiting', answered: 'good', not_needed: 'plain', taken_back: 'plain', over: 'plain', closed: 'bad', not_delivered: 'bad', not_allowed: 'bad' }

export interface AskedOutsideProps {
  area: string
  outside: Approval['outside']
  times: Times
  at: number | null
  refresh(): Promise<void>
}

export function AskedOutside({ outside, ...rest }: AskedOutsideProps) {
  const { t } = useTexts()
  if (outside.length === 0) return null
  return (
    <Section title={t('inbox.outside')}>
      <p className="mb-2 text-label text-secondary">{t('inbox.outside.more')}</p>
      <ul className="divide-y divide-subtle rounded-lg border bg-paper">
        {outside.map((one) => (
          <One key={one.id} one={one} {...rest} />
        ))}
      </ul>
    </Section>
  )
}

function One({ area, one, times, at, refresh }: Omit<AskedOutsideProps, 'outside'> & { one: Outside }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const { state: sending, send } = useSend(refresh)
  const [isAsked, setAsked] = useState(false)
  const wasAsked = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const focusOn = useFocusAfterDrawing()
  /** What was sent last, and for which link: after a lost answer, the next look at the page says whether it was done. */
  const [last, setLast] = useState<{ deed: 'renew' | 'take_back'; link: number } | null>(null)
  const [heard, setHeard] = useState<{ kind: 'renewed' | 'taken_back' | 'late' } | { kind: 'not_asked'; why: Why } | null>(null)
  const { id, name, address, state, why, until, link } = one
  const input = { params: { area, invitation: id }, body: { link } }
  const isOff = isBlocked(sending, at)
  const renew = (): Promise<void> => {
    setHeard(null)
    setLast({ deed: 'renew', link })
    return send(
      () => client('outside_people.renew', input),
      async (result) => {
        setHeard(result.outcome === 'not_asked' ? { kind: 'not_asked', why: result.why! } : { kind: result.outcome === 'done' ? 'renewed' : 'late' })
        await refresh()
      },
    )
  }
  const takeBack = (): Promise<void> => {
    setHeard(null)
    setLast({ deed: 'take_back', link })
    return send(
      () => client('outside_people.take_back', input),
      async ({ outcome }) => {
        setAsked(false)
        setHeard({ kind: outcome === 'done' ? 'taken_back' : 'late' })
        await refresh()
        focusOn(() => heading.current)
      },
    )
  }
  const became = last !== null && (last.deed === 'renew' ? link > last.link : state !== 'asked') ? 'arrived' : 'nothing'
  return (
    <li className="space-y-2 px-4 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 ref={heading} tabIndex={-1} className="min-w-0 font-semibold break-words">
          {name && <>{visible(name)} </>}
          <span className={name ? 'font-normal text-secondary' : ''}>{visible(address)}</span>
        </h3>
        <p className="inline-flex items-baseline gap-2 text-label">
          <Dot tone={TONES[state]} />
          {t(`inbox.outside.${state}`)}
        </p>
      </div>
      {why && <p className="text-label break-words">{t(`inbox.outside.why.${why}`)}</p>}
      <Steps one={one} times={times} />
      {state === 'asked' && <p className="text-label text-secondary">{t('inbox.outside.until', { at: times.moment(until) })}</p>}
      <details>
        <summary className="min-h-6 cursor-pointer text-label text-secondary pointer-coarse:min-h-11">{t('inbox.outside.words')}</summary>
        <p className="mt-1 text-label font-semibold break-words">{visible(one.subject)}</p>
        <Quote text={one.text} />
        {one.page !== one.text && (
          <>
            <p className="mt-2 text-label text-secondary">{t('inbox.outside.page')}</p>
            <Quote text={one.page} />
          </>
        )}
      </details>
      <Lingers isShown={isAsked}>
        <Sure text={t('inbox.outside.takeBack.sure', { who: visible(name ?? address) })} sure={t('inbox.outside.takeBack.now')} isSending={isOff} onSure={() => void takeBack()} onBack={() => setAsked(false)} />
      </Lingers>
      {(one.mayRenew || one.mayTakeBack) && (
        <div className={isAsked ? 'contents' : 'flex flex-wrap gap-3'}>
          {one.mayRenew && !isAsked && (
            <Button disabled={isOff} aria-label={t('inbox.outside.renew.of', { who: visible(name ?? address) })} onClick={() => void renew()}>
              {t('inbox.outside.renew')}
            </Button>
          )}
          <Lingers isShown={one.mayTakeBack && !isAsked}>
            <Button
              autoFocus={wasAsked.current}
              disabled={isOff}
              aria-label={t('inbox.outside.takeBack.of', { who: visible(name ?? address) })}
              onClick={() => {
                wasAsked.current = true
                setAsked(true)
              }}
            >
              {t('inbox.outside.takeBack')}
            </Button>
          </Lingers>
        </div>
      )}
      <Said when={heard} isAnswer className="empty:hidden">
        {heard && <Notice kind={heard.kind === 'renewed' || heard.kind === 'taken_back' ? 'good' : 'bad'}>{heard.kind === 'not_asked' ? t(`inbox.outside.why.${heard.why}`) : t(heard.kind === 'late' ? 'inbox.late' : `inbox.outside.done.${heard.kind}`)}</Notice>}
      </Said>
      <SendingNotice state={sending} at={at} sent="other" became={became} arrived={t(`inbox.outside.done.${last?.deed === 'renew' ? 'renewed' : 'taken_back'}`)} />
    </li>
  )
}

/** `28 Dec, 10:02 sent · 10:31 opened with a code · 10:33 answered`, each on a line of its own where there is little room. */
function Steps({ one: { mails, openedAt, endedAt, endedBy, state }, times }: { one: Outside; times: Times }) {
  const { t } = useTexts()
  const steps = [
    ...mails.map(({ kind, createdAt, endedAt: sentAt, result }) => ({ at: sentAt ?? createdAt, text: t(result === 'sent' ? `inbox.outside.mail.${kind}` : `inbox.outside.mail.is.${result ?? 'coming'}`) })),
    ...(openedAt ? [{ at: openedAt, text: t('inbox.outside.opened') }] : []),
    ...(endedAt && state !== 'not_allowed' ? [{ at: endedAt, text: endedBy ? t('inbox.outside.takenBack.by', { who: visible(endedBy) }) : t(`inbox.outside.${state}`) }] : []),
  ].toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at))
  if (steps.length === 0) return null
  return (
    <ul className="space-y-0.5 text-label">
      {steps.map(({ at, text }, index) => (
        <li key={index} className="break-words">
          <time dateTime={at} className="text-secondary">
            {times.moment(at)}
          </time>{' '}
          {text}
        </li>
      ))}
    </ul>
  )
}

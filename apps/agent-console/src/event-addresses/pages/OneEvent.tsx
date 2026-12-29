/** One event that arrived, with its message as long as that is kept, and in it the place that is wrong. */
import { useEffect, useRef } from 'react'
import type { Answer } from '../../api/client.ts'
import { areaPath } from '../../state/address.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { sizeOf } from '../../ui/size.ts'
import { momentIn } from '../../ui/time.ts'
import { Written } from '../../ui/Written.tsx'
import { lastOf, lineOfPlace, linesOf } from '../places.ts'
import { answerWords, whyWords } from '../words.ts'
import { eventWords } from './Arrived.tsx'
import { TakeAgain, type TakenAgain } from './TakeAgain.tsx'

export type OneArrival = Answer<'event_addresses.arrival'>
/** A long message stands there up to here, so that the page stays quick. */
const MOST_LINES = 2000

interface OneEventProps {
  area: string
  address: string
  one: OneArrival
  close(): void
  onTaken(done: TakenAgain): void
}

export function OneEvent({ area, address, one: { arrival, message, whyNoMessage, canAgain, keepDays }, close, onTaken }: OneEventProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { address: here } = useConsole()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (here.hasMoved) heading.current?.focus()
  }, [arrival.id])
  const why = whyWords(texts, arrival)
  return (
    <section aria-labelledby="one-event" className="min-w-0 rounded-lg border bg-paper p-4 text-label">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <h2 ref={heading} tabIndex={-1} id="one-event" className="text-title wrap-anywhere">
            {eventWords(texts, arrival)}
          </h2>
          <p className="text-secondary">
            <time dateTime={arrival.at}>{momentIn(language, Date.parse(arrival.at))}</time>
            {message && ` · ${sizeOf(language, message.size)}`}
            {message && ` · ${t('addresses.message.kept', { count: keepDays })}`}
          </p>
        </div>
        <Button onClick={close}>{t('schedules.close')}</Button>
      </div>
      <p className={why ? 'font-medium' : undefined}>
        {t('addresses.message.answer', { answer: answerWords(texts, { ...arrival, times: 1 }) })}
        {arrival.run && (
          <>
            {' '}
            <Link to={areaPath(area, 'runs', arrival.run.id)} className="font-medium underline underline-offset-2">
              {t('starts.form.toRun')}
            </Link>
          </>
        )}
      </p>
      {why && <Advice reason={arrival.why} />}
      {message ? <Body message={message} place={arrival.place} isMissing={arrival.why === 'missing'} /> : <p className="mt-3 text-secondary">{t(whyNoMessage === 'no_key' ? 'addresses.message.noKey' : whyNoMessage === 'over' ? 'addresses.message.over' : 'addresses.message.notKept')}</p>}
      {canAgain && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <TakeAgain area={area} address={address} arrival={arrival.id} onTaken={onTaken} />
          <p className="min-w-0 flex-1 basis-60 text-secondary">{t('addresses.again.more')}</p>
        </div>
      )}
    </section>
  )
}

const ADVICE = { wrong_signature: 'addresses.advice.wrong_signature', wrong_key: 'addresses.advice.wrong_key', old_time: 'addresses.advice.old_time', no_secret: 'addresses.advice.no_secret', no_certificate: 'addresses.advice.no_certificate', no_case_key: 'addresses.advice.no_case_key' } as const
const Advice = ({ reason }: { reason: string | null }) => {
  const { t } = useTexts()
  return reason !== null && Object.hasOwn(ADVICE, reason) ? <p className="text-secondary">{t(ADVICE[reason as keyof typeof ADVICE])}</p> : null
}

function Body({ message: { isShape, body, text, headers, type, isHidden }, place, isMissing }: { message: NonNullable<OneArrival['message']>; place: string | null; isMissing: boolean }) {
  const { t } = useTexts()
  const lines = text === null ? linesOf(body) : []
  const found = place === null ? null : lineOfPlace(lines, place)
  const names = Object.entries(headers)
  return (
    <div className="mt-3 space-y-3">
      {isShape && <Notice>{t('addresses.message.shape')}</Notice>}
      {isHidden && <p className="text-secondary">{t('addresses.message.hidden')}</p>}
      {text !== null ? (
        <Written title={t('addresses.message')} text={text} />
      ) : (
        <pre tabIndex={0} role="region" aria-label={t('addresses.message')} className="max-h-96 overflow-auto rounded-md bg-sunken p-3 font-mono text-mono-ui whitespace-pre-wrap wrap-anywhere print:max-h-none">
          {lines.slice(0, MOST_LINES).map((line, at) => {
            const isHere = found?.at === at
            return (
              <span key={at} className={isHere ? 'block bg-destructive-tint font-medium text-destructive' : 'block'}>
                {visible(line.text)}
                {isHere && `   ← ${t(isMissing || !found.isThere ? 'addresses.message.missing' : 'addresses.message.wrong', { name: visible(lastOf(place!)) })}`}
              </span>
            )
          })}
          {lines.length > MOST_LINES && <span className="block">…</span>}
        </pre>
      )}
      {names.length > 0 && (
        <details>
          <summary className="cursor-pointer py-1 underline underline-offset-2 pointer-coarse:py-3">{t('addresses.message.headers', { count: names.length })}</summary>
          <dl className="mt-1 grid gap-x-3 font-mono text-mono-ui sm:grid-cols-[max-content_minmax(0,1fr)]">
            {names.map(([name, value]) => (
              <div key={name} className="contents">
                <dt className="text-secondary wrap-anywhere">{visible(name)}</dt>
                <dd className="min-w-0 wrap-anywhere">{visible(value)}</dd>
              </div>
            ))}
          </dl>
          {type !== null && names.every(([name]) => name !== 'content-type') && <p className="mt-1">{visible(type)}</p>}
        </details>
      )}
    </div>
  )
}

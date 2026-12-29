/** What would come of what stands in the form: the next five starts by the calendar of the Runtime, the days between them that are left out, and what the first one begins with. */
import type { ReactNode } from 'react'
import type { Answer } from '../../api/client.ts'
import { useNow, useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { clockAt, shortDay } from '../clock.ts'

export type Look = Answer<'schedules.look'>

interface NextFiveProps {
  /** Null: there is nothing to ask for yet. */
  look: Look | null
  /** The form has changed since, and the answer to it is on its way. */
  isOld: boolean
  timeZone: string
  /** Why nothing can be shown, in place of it. */
  instead: ReactNode
  /** What the page calls the fields of the input. */
  nameOfField(name: string): string
}

export function NextFive({ look, isOld, timeZone, instead, nameOfField }: NextFiveProps) {
  const texts = useTexts()
  const { t, language } = texts
  const now = useNow()
  const next = look?.next ?? []
  const starts = next.filter(({ leftOut }) => leftOut === null)
  const first = starts[0]
  // the same time every day stands there once
  const clock = first && clockAt(texts, first.at, timeZone)
  const isOneTime = starts.every(({ at }) => clockAt(texts, at, timeZone) === clock)
  const input = Object.entries(look?.first?.input ?? {})
  return (
    <div data-next aria-busy={isOld} className="rounded-lg border border-subtle bg-fill-selected p-3 text-label">
      <p>
        <span id="next-five" className="font-semibold">
          {t('schedules.next.title')}
        </span>
        {isOld && <span className="ms-2 text-secondary">{t('shell.loading')}</span>}
      </p>
      {instead ?? (
        <ol aria-labelledby="next-five" className="mt-1 flex flex-wrap gap-x-2 gap-y-1">
          {next.map(({ at, leftOut }, index) => (
            <li key={at} className={`after:ms-2 after:text-secondary after:content-['·'] last:after:content-none ${leftOut ? 'text-secondary' : ''}`}>
              <time dateTime={at}>
                {shortDay(texts, at, now, timeZone)}
                {(!isOneTime || at === first?.at) && !leftOut && ` ${clockAt(texts, at, timeZone)}`}
              </time>
              {leftOut && ` ${leftOut.holiday ? t('schedules.next.holiday', { holiday: leftOut.holiday[language] }) : t('schedules.next.ownDay')}`}
              {index < next.length - 1 && <span className="sr-only">,</span>}
            </li>
          ))}
        </ol>
      )}
      {input.length > 0 && (
        <p className="mt-2 text-secondary wrap-anywhere">
          {t('schedules.next.first')} {input.map(([name, value]) => `${nameOfField(name)}: ${typeof value === 'string' ? visible(value) : visible(JSON.stringify(value))}`).join(' · ')}
        </p>
      )}
      {look?.isSameCase && look.first && <p className="mt-2 font-medium wrap-anywhere">{t('schedules.next.sameCase', { case: visible(look.first.caseKey) })}</p>}
    </div>
  )
}

/** Whether a part is on, since when, and the switch, for the row of the table and for the page of the part. */
import { type ReactNode, useState } from 'react'
import type { Language } from '../../i18n/index.ts'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { dateIn, dayOf, shortDayIn } from '../../ui/time.ts'
import { type PartNow, titlesOf, type WaitingPart } from '../words.ts'
import { BeforeOff, TurnOff, TurnOn, type TurnProps } from './Turn.tsx'

export interface StateProps extends TurnProps {
  waiting: readonly WaitingPart[]
  timeZone: string
  mayChange: boolean
}

export function StateOfPart({ waiting, timeZone, mayChange, ...turn }: StateProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { part } = turn
  const since = part.change && sinceDay(language, Date.parse(part.change.at), timeZone)
  const isProposed = waiting.some((one) => one.part === part.name)
  const canTurn = mayChange && part.fixed === null && !isProposed
  const words = wordsOfState(part, since, t)
  return (
    <div className="space-y-1">
      {part.state === 'on' && canTurn ? (
        <TurnOff label={words} {...turn} />
      ) : (
        <p className={part.state === 'on' ? 'font-medium' : canTurn && part.state === 'off' ? 'sr-only' : ''}>{part.state === 'waits' ? t('newParts.waitsFor', { parts: titlesOf(texts, part.lacks) }) : words}</p>
      )}
      {part.fixed !== null && <p className="text-secondary">{t(`newParts.fixed.${part.fixed}`)}</p>}
      {isProposed && <p className="text-secondary">{t('newParts.proposed')}</p>}
      {part.state !== 'on' && canTurn && <TurnOn {...turn} />}
      {part.state === 'waits' && canTurn && <StopWaiting {...turn} />}
    </div>
  )
}

/** `5 Jan`, and of another year `5 Jan 2026`. */
function sinceDay(language: Language, at: number, timeZone: string): string {
  const day = dayOf(at, timeZone)
  return day.slice(0, 4) === dayOf(Date.now(), timeZone).slice(0, 4) ? shortDayIn(language, day) : dateIn(language, at, timeZone)
}

function wordsOfState({ state, from }: PartNow, since: string | null, t: ReturnType<typeof useTexts>['t']): string {
  if (state === 'on') return from === 'file' ? t('newParts.on.file') : from === 'start' ? t('newParts.on.start') : since === null ? t('newParts.on') : t('newParts.on.since', { day: since })
  return since === null ? t('newParts.off') : t('newParts.off.since', { day: since })
}

/** It was turned on, and a part under it went off afterwards: whoever does not want it any more says so before that one is on again. */
function StopWaiting(turn: TurnProps): ReactNode {
  const { t } = useTexts()
  const [isOpen, setOpen] = useState(false)
  return (
    <>
      <Button aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {t('newParts.stopWaiting')}
      </Button>
      {isOpen && <BeforeOff {...turn} close={() => setOpen(false)} />}
    </>
  )
}

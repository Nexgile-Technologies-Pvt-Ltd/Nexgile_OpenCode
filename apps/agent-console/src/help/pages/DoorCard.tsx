/** One person of the support who asks to look inside, may, or could: what they would see, until when, what they looked at, and the word of an administrator of this area. */
import type { Answer } from '../../api/client.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { type Shown, useConsole, useNow, useTexts } from '../../state/console.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill, type PillTone } from '../../ui/Pill.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { aheadIn, momentIn } from '../../ui/time.ts'
import { Looks } from './Looks.tsx'

export type Door = Answer<'help_doors.list'>['doors'][number]
const TONES: Record<Door['state'], PillTone> = { asked: 'info', open: 'good', ended: 'none' }

export interface DoorCardProps {
  area: AreaOfMe
  door: Door
  known: Shown<Answer<'help_doors.list'>>
  mayDecide: boolean
  /** Where the keyboard goes when the card moves. */
  goesAway(): HTMLElement | null
}

export function DoorCard({ area, door, known, mayDecide, goesAway }: DoorCardProps) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const now = useNow()
  const { id, state, hours, isYes, withTexts } = door
  const person = visible(door.person)
  const at = (moment: string) => momentIn(language, Date.parse(moment))
  const about = `door-${id}`
  const params = { area: area.id, door: id }
  const isNow = (arrived: (one: Door) => boolean) => (): boolean => known.data?.doors.some((one) => one.id === id && arrived(one)) ?? false
  const shared = { reasonLabel: null, failed: (failure: Failure) => <Refused failure={failure} />, refresh: () => void known.refresh(), at: known.at, onDone: () => void known.refresh() }
  return (
    <li aria-labelledby={about} className={`min-w-0 space-y-2 rounded-lg border bg-paper p-4 ${state === 'asked' ? 'border-info/40' : ''}`}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <h3 id={about} className="min-w-0 font-semibold wrap-anywhere">
          {t('help.person', { name: person })}
        </h3>
        <Pill tone={TONES[state]}>{t(state === 'open' && !isYes ? 'help.state.elsewhere' : `help.state.${state}`)}</Pill>
      </div>
      <p className="wrap-anywhere">{t(door.askedBy === null ? 'help.asked.nobody' : 'help.asked', { who: visible(door.askedBy ?? ''), at: at(door.askedAt), reason: visible(door.reason) })}</p>
      <p className="text-label text-secondary">{t(withTexts ? 'help.sees.texts' : 'help.sees.numbers')}</p>
      <p className="text-label">
        {state === 'asked' && t('help.hours', { count: hours, hours: String(hours) })}
        {state === 'open' && t('help.until', { at: at(door.until!), ahead: aheadIn(language, Math.max(0, Date.parse(door.until!) - now)) })}
        {state === 'ended' && t(`help.over.${door.endedWhy ?? 'outside'}`, { at: at(door.endedAt!) })}
      </p>
      {(isYes || door.looks > 0) && <Looks area={area.id} door={door} />}
      {mayDecide && state !== 'ended' && (
        <div className="flex flex-wrap gap-3 pt-1">
          {!isYes && (
            <ReasonDialog {...shared} label={t('help.open')} named={t('help.open.of', { name: person })} look="main" title={t('help.open.title', { name: person })} confirm={t('help.open.now', { count: hours, hours: String(hours) })}
              send={() => client('help_doors.open', { params })} hasArrived={isNow((one) => one.isYes)} said={() => t('help.open.done', { name: person })} goesAway={goesAway}>
              <p className="text-label">{t(withTexts ? 'help.open.texts' : 'help.open.numbers', { area: visible(area.name) })}</p>
              <p className="text-label">{t('help.open.more')}</p>
            </ReasonDialog>
          )}
          <ReasonDialog {...shared} label={t(state === 'asked' ? 'help.refuse' : 'help.end')} named={t(state === 'asked' ? 'help.refuse.of' : 'help.end.of', { name: person })} look={state === 'asked' ? undefined : 'danger'} confirmLook="danger"
            title={t(state === 'asked' ? 'help.refuse.title' : 'help.end.title', { name: person })} confirm={t(state === 'asked' ? 'help.refuse.now' : 'help.end.now')}
            send={() => client('help_doors.close', { params })} hasArrived={isNow((one) => one.state === 'ended')} said={() => t('help.end.done', { name: person })} goesAway={goesAway}>
            <p className="text-label">{t('help.end.more')}</p>
          </ReasonDialog>
        </div>
      )}
    </li>
  )
}

function Refused({ failure: { error, isHeard } }: { failure: Failure }) {
  const { t } = useTexts()
  if (!error) return <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'help.unsure')}</Notice>
  return error.reason === 'over' ? <Notice kind="bad">{t('help.isOver')}</Notice> : <ErrorWords error={error} />
}

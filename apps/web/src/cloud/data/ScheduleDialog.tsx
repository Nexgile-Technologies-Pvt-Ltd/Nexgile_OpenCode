/** "Each Monday at 8" (WIS-5): when a kept page is asked by the clock, where the answer goes, and what happens when the database does not answer then. */
import { useId, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { DATA_WHEN_AWAY, type DataPage, type DataSchedule, type DataScheduleBody } from '@nexgile/platform-client'
import { browserTimeZone, formatNumber, timeZones, zoneName } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { FIELD, FOCUS, LABEL } from '../looks'
import { useAnswer } from '../use-answer'
import { useStep } from '../use-step'
import { dayName, type KeptPlace } from './kept'
import { Refusal } from './kept-parts'
import { NotRead } from './parts'
import { dataProblem } from './words'

type Draft = Omit<DataScheduleBody, 'id' | 'when' | 'goesTo'> & { every: 'week' | 'month'; days: number[]; monthDay: number; to: 'me' | 'chat' | 'channel'; programId: string; roomId: string }
const DAYS = [1, 2, 3, 4, 5, 6, 7] as const
const MONTH_DAYS = Array.from({ length: 28 }, (_, at) => at + 1)

function draftOf(before: DataSchedule | null): Draft {
  if (!before) return { every: 'week', days: [1], monthDay: 1, time: '08:00', timeZone: browserTimeZone() ?? 'UTC', to: 'me', programId: '', roomId: '', whenAway: 'later' }
  const { when, time, timeZone, goesTo, whenAway } = before
  return {
    every: 'days' in when ? 'week' : 'month', days: 'days' in when ? when.days : [1], monthDay: 'days' in when ? 1 : when.monthDay, time, timeZone, whenAway,
    to: goesTo.to, programId: goesTo.to === 'chat' ? (goesTo.program?.id ?? '') : '', roomId: goesTo.to === 'channel' ? (goesTo.room?.id ?? '') : '',
  }
}

export function ScheduleDialog({ place: { client, orgId }, before, isKept, keep, onSaved, onOld, onClose }: {
  place: KeptPlace
  /** Null: a new one. */
  before: DataSchedule | null
  /** Whether the answer is a page already. If not, it is kept with the schedule. */
  isKept: boolean
  /** The page, which is made now when there is none. */
  keep(): Promise<Pick<DataPage, 'id'>>
  onSaved(page: DataPage, scheduleId: string): void
  /** Somebody changed it in another window: what is chosen stays, and the next press is about the one of now. */
  onOld?(): void
  onClose(): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const [draft, setDraft] = useState(() => draftOf(before))
  const [scheduleId] = useState(() => before?.id ?? crypto.randomUUID())
  const { busy, error, run } = useStep()
  const places = useAnswer(orgId, (signal) => client.call('data.places', { params: { orgId } }, { signal }))
  const zones = useMemo(() => timeZones(draft.timeZone), [draft.timeZone])
  const change = (more: Partial<Draft>) => setDraft((last) => ({ ...last, ...more }))
  const { email = true, chats = [], rooms = [], canLink = false } = places.value ?? {}
  const program = chats.find((one) => one.id === draft.programId) ?? chats[0]
  const room = rooms.find((one) => one.id === draft.roomId)
  // the place of before is not there any more: nothing is chosen in its place by itself
  const isLost = before !== null && places.value !== null && ((draft.to === 'chat' && chats.length === 0) || (draft.to === 'channel' && draft.roomId !== '' && !room))
  const isWhole = (draft.every === 'month' || draft.days.length > 0) && /^\d\d:\d\d$/.test(draft.time) && (draft.to === 'me' || (draft.to === 'chat' ? !!program : !!room))
  const save = () => {
    if (!isWhole) return
    run(async () => {
      const { id: pageId } = await keep()
      const body = {
        when: draft.every === 'week' ? { days: draft.days } : { monthDay: draft.monthDay }, time: draft.time, timeZone: draft.timeZone, whenAway: draft.whenAway,
        goesTo: draft.to === 'me' ? { to: 'me' as const } : draft.to === 'chat' ? { to: 'chat' as const, programId: program!.id } : { to: 'channel' as const, roomId: room!.id },
      }
      const { page } = before
        ? await client.call('data.updateSchedule', { params: { orgId, pageId, scheduleId }, body: { ...body, expectedVersion: before.version, ...(before.paused === 'no_place' && { isPaused: false }) } }).catch((refused: unknown) => {
          const { isOld, gone } = dataProblem(refused)
          if (isOld && !gone) onOld?.()
          throw refused
        })
        : await client.call('data.addSchedule', { params: { orgId, pageId }, body: { ...body, id: scheduleId } })
      onSaved(page, scheduleId)
    })
  }
  return (
    <SettingsDialog
      name="data-schedule" wide scrollBody busy={busy} title={t(before ? 'web.data.clock.change' : 'web.data.clock.title')} onClose={onClose} onSubmit={save}
      description={<p>{t(isKept ? 'web.data.clock.about' : 'web.data.clock.aboutNew')}</p>}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy || !isWhole} data-save-schedule="">{t(busy ? (isKept ? 'web.data.clock.saving' : 'web.data.clock.keeping') : 'web.data.clock.save')}</PrimaryButton></>}
    >
      <div className="flex min-w-0 flex-col gap-4">
        <Group legend={t('web.data.clock.when')} name="when">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {(['week', 'month'] as const).map((every) => <Radio key={every} name={`${id}-every`} checked={draft.every === every} onChoose={() => change({ every })} value={every}>{t(`web.data.clock.every.${every}`)}</Radio>)}
          </div>
          {draft.every === 'week' ? (
            <div role="group" aria-label={t('web.data.clock.days')} className="flex flex-wrap gap-1.5" data-days="">
              {DAYS.map((day) => (
                <label key={day} className={`inline-flex min-h-9 cursor-pointer items-center rounded-md border px-2.5 text-label max-sm:min-h-11 has-focus-visible:ring-2 has-focus-visible:ring-accent ${draft.days.includes(day) ? 'border-accent bg-accent-tint font-medium text-accent' : 'border-[color:var(--border-control)] text-foreground hover:bg-fill-hover'}`}>
                  <input type="checkbox" className="sr-only" aria-label={dayName(day)} checked={draft.days.includes(day)} onChange={({ target }) => change({ days: target.checked ? [...draft.days, day].sort() : draft.days.filter((one) => one !== day) })} data-day={day} />
                  <span aria-hidden="true">{dayName(day, 'short')}</span>
                </label>
              ))}
            </div>
          ) : (
            <label className="flex flex-wrap items-center gap-2 text-label">{t('web.data.clock.monthDay')}
              <select value={draft.monthDay} onChange={({ target }) => change({ monthDay: Number(target.value) })} className={`${FIELD} h-9 max-sm:h-11`} data-month-day="">{MONTH_DAYS.map((day) => <option key={day} value={day}>{formatNumber(day)}</option>)}</select>
            </label>
          )}
          <div className="flex min-w-0 flex-wrap gap-3">
            <label className="flex flex-col gap-1.5"><span className={LABEL}>{t('web.data.clock.time')}</span><input type="time" required value={draft.time} onChange={({ target }) => change({ time: target.value.slice(0, 5) })} className={`${FIELD} h-9 max-sm:h-11`} data-time="" /></label>
            <label className="flex min-w-0 flex-1 basis-48 flex-col gap-1.5"><span className={LABEL}>{t('web.data.clock.zone')}</span>
              <select value={draft.timeZone} onChange={({ target }) => change({ timeZone: target.value })} className={`${FIELD} h-9 w-full max-sm:h-11`} data-zone="">{zones.map((zone) => <option key={zone} value={zone}>{zoneName(zone)}</option>)}</select>
            </label>
          </div>
        </Group>
        <Group legend={t('web.data.clock.where')} name="where">
          {places.error !== null && <NotRead error={places.error} reading={places.reading} onRetry={places.again} />}
          <Radio name={`${id}-to`} checked={draft.to === 'me'} onChoose={() => change({ to: 'me' })} value="me" hint={t(email ? 'web.data.clock.where.meAbout' : 'web.data.clock.where.meNoEmail')}>{t('web.data.clock.where.me')}</Radio>
          {(chats.length > 0 || draft.to === 'chat') && (
            <Radio name={`${id}-to`} checked={draft.to === 'chat'} onChoose={() => change({ to: 'chat' })} value="chat" hint={t('web.data.clock.where.chatAbout')}>{chats.length === 1 ? t('web.data.clock.where.chatIn', { program: chats[0]!.name }) : t('web.data.clock.where.chat')}</Radio>
          )}
          {draft.to === 'chat' && chats.length > 1 && (
            <select aria-label={t('web.data.clock.where.program')} value={program?.id} onChange={({ target }) => change({ programId: target.value })} className={`${FIELD} ms-6 h-9 max-w-full self-start max-sm:h-11`} data-program="">{chats.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select>
          )}
          {(rooms.length > 0 || draft.to === 'channel') && <Radio name={`${id}-to`} checked={draft.to === 'channel'} onChoose={() => change({ to: 'channel' })} value="channel" hint={t('web.data.clock.where.channelAbout')}>{t('web.data.clock.where.channel')}</Radio>}
          {draft.to === 'channel' && (
            <select aria-label={t('web.data.clock.where.which')} required value={room?.id ?? ''} onChange={({ target }) => change({ roomId: target.value })} className={`${FIELD} ms-6 h-9 max-w-full self-start max-sm:h-11`} data-room="">
              <option value="" disabled>{t('web.data.clock.where.which')}</option>
              {rooms.map((one) => <option key={one.id} value={one.id}>{`${one.name ?? t('web.data.clock.to.noName')} (${one.program}${one.isPrivate ? `, ${t('web.data.clock.where.private')}` : ''})`}</option>)}
            </select>
          )}
          {isLost && <Notice>{t('web.data.clock.where.lost')}</Notice>}
          {canLink && chats.length === 0 && <p className="text-label-sm text-secondary" data-can-link="">{t('web.data.clock.where.canLink')}</p>}
        </Group>
        <Group legend={t('web.data.clock.away')} name="away">
          {DATA_WHEN_AWAY.map((whenAway) => <Radio key={whenAway} name={`${id}-away`} checked={draft.whenAway === whenAway} onChoose={() => change({ whenAway })} value={whenAway} hint={t(`web.data.clock.away.${whenAway}About`)}>{t(`web.data.clock.away.${whenAway}`)}</Radio>)}
        </Group>
        <p className="text-label-sm text-secondary">{t('web.data.clock.rights')}</p>
        <Refusal error={error} />
      </div>
    </SettingsDialog>
  )
}

const Group = ({ legend, name, children }: { legend: string; name: string; children: ReactNode }) => <fieldset className="m-0 flex min-w-0 flex-col gap-2.5 border-0 p-0" data-group={name}><legend className="mb-2 p-0 text-label font-semibold">{legend}</legend>{children}</fieldset>

function Radio({ name, value, checked, onChoose, hint, children }: { name: string; value: string; checked: boolean; onChoose(): void; hint?: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 cursor-pointer items-start gap-2 text-label max-sm:min-h-11">
      <input type="radio" name={name} value={value} checked={checked} onChange={onChoose} className={`mt-0.5 size-4 shrink-0 accent-[var(--accent)] ${FOCUS}`} data-choice={value} />
      <span className="min-w-0 wrap-anywhere">{children}{hint && <span className="block text-label-sm text-secondary">{hint}</span>}</span>
    </label>
  )
}

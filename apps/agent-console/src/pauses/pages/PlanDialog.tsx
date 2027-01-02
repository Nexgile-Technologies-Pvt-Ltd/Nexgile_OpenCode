/** Plans a pause: once, or for each week, on the clock of the area. */
import { useRef, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import type { StopTarget } from '../../agents/words.ts'
import { dayName, WEEK } from '../../schedules/days.ts'
import { type Shown, useConsole, useNow, useTexts } from '../../state/console.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Choices, Field } from '../../ui/PageField.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { isSamePlan, NEW_PLAN, type PlanDraft, type PlanTimes, readPlan, WEEKS } from '../words.ts'

const LINE = 'flex min-h-8 items-center gap-2 pointer-coarse:min-h-11'

export function PlanDialog({ area, me, target, known }: { area: string; me: { id: string }; target: StopTarget; known: Shown<Answer<'planned_pauses.list'>> }) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const now = useNow()
  const box = useRef<HTMLDivElement>(null)
  const [draft, setDraft] = useState<PlanDraft>(NEW_PLAN)
  const [hasTried, setTried] = useState(false)
  const timeZone = known.data?.timeZone ?? 'UTC'
  const read = readPlan(draft, now, timeZone)
  const change = (more: Partial<PlanDraft>): void => setDraft({ ...draft, ...more })
  const wrongAt = (field: string) => (hasTried && 'wrong' in read && read.field === field ? t(read.wrong) : null)
  const sent = useRef<PlanTimes>({})
  const isReady = (): boolean => {
    setTried(true)
    if (!('wrong' in read)) return true
    box.current?.querySelector<HTMLElement>(`[data-field=${read.field}] input`)?.focus()
    return false
  }
  const send = (reason: string): Promise<unknown> => {
    sent.current = 'wrong' in read ? {} : read
    return client('planned_pauses.add', { params: { area }, body: { covers: target.covers as 'connection', id: target.id, reason, ...sent.current } })
  }
  const forget = (): void => {
    setDraft(NEW_PLAN)
    setTried(false)
  }
  return (
    <ReasonDialog
      label={t('pauses.plan')}
      title={t('pauses.plan.title', { what: target.name })}
      confirm={t('pauses.plan.now')}
      reasonLabel={t('pauses.plan.reason')}
      isForm
      isReady={isReady}
      send={send}
      failed={({ error, isHeard }) => (error ? <ErrorWords error={error} /> : <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'pauses.unsure')}</Notice>)}
      refresh={() => void known.refresh()}
      at={known.at}
      hasArrived={() => known.data?.plans.some((plan) => plan.by === me.id && isSamePlan(plan, target, sent.current)) ?? false}
      said={() => t('pauses.said')}
      onDone={() => {
        forget()
        void known.refresh()
      }}
    >
      <div ref={box} className="space-y-3 text-label">
        <Choices field="how" label={t('pauses.how')} error={null}>
          {(['eachWeek', 'once'] as const).map((how) => (
            <label key={how} className={LINE}>
              <input type="radio" name="pauses-how" checked={draft.how === how} onChange={() => change({ how })} />
              {t(`pauses.how.${how}`)}
            </label>
          ))}
        </Choices>
        {draft.how === 'once' ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {(['from', 'to'] as const).map((field) => (
              <Field key={field} field={field} label={t(`pauses.${field}`)} error={wrongAt(field)}>
                {(shared) => <input {...shared} type="datetime-local" value={draft[field]} onChange={(event) => change({ [field]: event.target.value })} />}
              </Field>
            ))}
          </div>
        ) : (
          <>
            <Choices field="days" label={t('pauses.days')} error={wrongAt('days')}>
              <div className="grid grid-cols-2 gap-x-4 sm:grid-cols-4">
                {WEEK.map((day) => (
                  <label key={day} className={LINE}>
                    <input type="checkbox" checked={draft.days.includes(day)} onChange={(event) => change({ days: WEEK.filter((one) => (one === day ? event.target.checked : draft.days.includes(one))) })} />
                    {dayName(language, day)}
                  </label>
                ))}
              </div>
            </Choices>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field field="clockFrom" label={t('pauses.from')} error={wrongAt('clockFrom')}>
                {(shared) => <input {...shared} type="time" value={draft.clockFrom} onChange={(event) => change({ clockFrom: event.target.value })} />}
              </Field>
              <Field field="clockTo" label={t('pauses.to')} {...(draft.clockTo !== '' && draft.clockTo <= draft.clockFrom && { hint: t('pauses.overnight') })} error={wrongAt('clockTo')}>
                {(shared) => <input {...shared} type="time" value={draft.clockTo} onChange={(event) => change({ clockTo: event.target.value })} />}
              </Field>
            </div>
            <Field field="weeks" label={t('pauses.weeks')} error={null}>
              {(shared) => (
                <select {...shared} value={draft.week} onChange={(event) => change({ week: event.target.value as PlanDraft['week'] })}>
                  {(['each', ...WEEKS] as const).map((week) => (
                    <option key={week} value={week}>
                      {t(`pauses.weeks.${week}`)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          </>
        )}
        <p className="text-secondary">{t('pauses.zone', { zone: timeZone })}</p>
      </div>
    </ReasonDialog>
  )
}

/**
 * RPL-5: the plan, or a run of it, on paper: what is printed instead of the page (`print-sheet.css`). It holds what the
 * people of the night need when Nexgile cannot be reached: how to reach each other, every step with its time, who does
 * it, how to check and undo it, and room to write down what happened.
 */
import { useTranslation } from 'react-i18next'
import type { CutoverRun } from '@nexgile/platform-client'
import type { CutoverRunState, CutoverSchedule } from '@nexgile/spec-model/cutover'
import { formatNumber, zoneName } from '../../format'
import '../components/print-sheet.css'
import { KIND_KEYS, STATE_KEYS } from './model'
import { useLength, usePersonName, type PlanClock } from './parts'

export function Sheet({ title, plan, schedule, clock, state }: { title: string; plan: Pick<CutoverRun['plan'], 'timeZone' | 'contacts' | 'steps'>; schedule: CutoverSchedule; clock: PlanClock; state?: CutoverRunState }) {
  const { t } = useTranslation()
  const length = useLength()
  const person = usePersonName()
  const number = new Map(plan.steps.map((s, n) => [s.id, formatNumber(n + 1)]))
  return (
    <div className="print-sheet hidden" data-print-sheet="switch-over">
      <h1>{title}</h1>
      <p>{t('specs.cutover.file.windowOf', { start: clock.full(schedule.start), end: clock.full(schedule.windowEnd), zone: zoneName(plan.timeZone) })}<br />{t('specs.cutover.file.ends', { end: clock.full(schedule.end) })}</p>
      {plan.contacts && <p className="whitespace-pre-wrap"><strong>{t('specs.cutover.contacts')}</strong>{'\n'}{plan.contacts}</p>}
      <table>
        <colgroup><col style={{ width: '5%' }} /><col style={{ width: '35%' }} /><col style={{ width: '16%' }} /><col style={{ width: '14%' }} /><col style={{ width: '7%' }} /><col style={{ width: '23%' }} /></colgroup>
        <thead>
          <tr>
            <th>{t('specs.cutover.file.number')}</th>
            <th>{t('specs.cutover.file.step')}</th>
            <th>{t('specs.cutover.file.when')}</th>
            <th>{t('specs.cutover.file.who')}</th>
            <th>{t('specs.cutover.file.waitsFor')}</th>
            <th>{t('specs.cutover.file.real')}</th>
          </tr>
        </thead>
        <tbody>
          {plan.steps.map((s) => {
            const is = state?.steps.get(s.id)
            return (
              <tr key={s.id}>
                <td>{number.get(s.id)}</td>
                <td>
                  <strong>{s.name}</strong>
                  {s.kind !== 'work' && <div>{t(KIND_KEYS[s.kind])}</div>}
                  {s.conditions.map((c, n) => <div key={n}>{is?.ticked.includes(n) ? '\u2611' : '\u2610'} {c}</div>)}
                  {s.check && <div className="whitespace-pre-wrap"><strong>{t('specs.cutover.step.check')}:</strong> {s.check}</div>}
                  {s.undo && <div className="whitespace-pre-wrap"><strong>{t('specs.cutover.step.undo')}:</strong> {s.undo}</div>}
                </td>
                <td><div>{clock.range(schedule.steps.get(s.id)!)}</div><div>{length(s.minutes)}</div></td>
                <td><div>{person(s.owner)}</div>{s.deputy && <div>{t('specs.cutover.file.deputy', { name: person(s.deputy) })}</div>}</td>
                <td>{[...number].flatMap(([id, n]) => (s.waitsFor.includes(id) ? [n] : [])).join(', ')}</td>
                <td>
                  {is && is.startedAt !== null && <div>{is.endedAt === null ? t('specs.cutover.run.since', { time: clock.full(is.startedAt) }) : clock.range({ start: is.startedAt, end: is.endedAt })}</div>}
                  {is && is.state !== 'done' && <div>{t(STATE_KEYS[is.state])}</div>}
                  {is?.undoneAt != null && <div>{t('specs.cutover.file.undoneAt', { time: clock.full(is.undoneAt) })}</div>}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

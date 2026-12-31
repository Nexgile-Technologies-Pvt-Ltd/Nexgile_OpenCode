/** An agent repairs what is weak (SCN-1): what will happen, and what the agent should know. One thread for each repository. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { CODE_FINDING_LIMITS as L, CODE_QUALITY_AREAS, type CodeFindingRow } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { useUnsentText } from '../../studio/unsent'
import { FIELD } from './parts'
import { Labelled } from '../Labelled'
import { useStep } from '../use-step'
import { Frame } from './SayDialogs'

export const canRepair = ({ state }: Pick<CodeFindingRow, 'state'>): boolean => state === 'new' || state === 'confirmed'

/** What our other searches find (SCN-5): its repair is proved by a number before and after, in a small pull request. */
export const isMeasured = ({ area }: Pick<CodeFindingRow, 'area'>): boolean => CODE_QUALITY_AREAS.some((one) => one === area)

/** What one thread repairs: the findings of one repository and of one kind of search, at most as many as a thread may have. */
export function repairsOf<Row extends Pick<CodeFindingRow, 'state' | 'repository' | 'area'>>(rows: readonly Row[]): Row[][] {
  const parts: Row[][] = []
  for (const of of Map.groupBy(rows.filter(canRepair), (row) => `${row.repository.id} ${isMeasured(row) ? row.area : ''}`).values()) {
    const most = isMeasured(of[0]!) ? L.perSmallRepair : L.perRepair
    for (let i = 0; i < of.length; i += most) parts.push(of.slice(i, i + most))
  }
  return parts
}

export function RepairDialog({ rows, about, onClose, onStart }: { rows: readonly CodeFindingRow[]; about: string; onClose(): void; onStart(repairs: readonly CodeFindingRow[][], note: string): Promise<void> }) {
  const { t } = useTranslation()
  const id = useId()
  const [note, setNote] = useUnsentText(`security.repair.${about}`)
  const { busy, error, run } = useStep()
  const repairs = repairsOf(rows)
  const [count, threads] = [repairs.flat().length, repairs.length]
  const isOne = rows.length === 1
  const [aboutOne, aboutMany] = rows.every(isMeasured) ? ['web.security.repair.aboutMeasured', 'web.security.repair.aboutManyMeasured'] : ['web.security.repair.about', 'web.security.repair.aboutMany']
  return (
    <Frame
      name="finding-repair" busy={busy} error={error} onClose={onClose} isOff={count === 0}
      title={isOne ? t('web.security.repair.button') : t('web.security.repair.title', { count, number: formatNumber(count) })}
      about={isOne ? t(aboutOne) : t(aboutMany, { count: threads, number: formatNumber(threads) })} save={t('web.security.repair.start')}
      onSave={() => run(async () => { await onStart(repairs, note.trim()); setNote('') })}
    >
      {count < rows.length && <p className="text-label-sm text-secondary" data-left-out={rows.length - count}>{t('web.security.repair.leftOut', { count: rows.length - count, number: formatNumber(rows.length - count) })}</p>}
      <Labelled id={`${id}-note`} label={t('web.security.repair.note')} hint={t('web.security.repair.noteHint')}>
        <textarea id={`${id}-note`} aria-describedby={`${id}-note-hint`} rows={3} dir="auto" maxLength={L.repairNote} value={note} readOnly={busy} onChange={({ target }) => setNote(target.value)} className={`${FIELD} w-full py-1.5`} data-repair-note="" />
      </Labelled>
    </Frame>
  )
}

/** An agent repairs what is weak (SCN-1): what will happen, and what the agent should know. One thread for each repository. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { CODE_FINDING_LIMITS as L, type CodeFindingRow } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { useUnsentText } from '../../studio/unsent'
import { FIELD } from './parts'
import { Labelled } from '../Labelled'
import { useStep } from '../use-step'
import { Frame } from './SayDialogs'

export const canRepair = ({ state }: Pick<CodeFindingRow, 'state'>): boolean => state === 'new' || state === 'confirmed'

/** What one thread repairs: the findings of one repository, at most as many as a thread may have. */
export function repairsOf<Row extends Pick<CodeFindingRow, 'state' | 'repository'>>(rows: readonly Row[]): Row[][] {
  const parts: Row[][] = []
  for (const of of Map.groupBy(rows.filter(canRepair), (row) => row.repository.id).values()) {
    for (let i = 0; i < of.length; i += L.perRepair) parts.push(of.slice(i, i + L.perRepair))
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
  return (
    <Frame
      name="finding-repair" busy={busy} error={error} onClose={onClose} isOff={count === 0}
      title={isOne ? t('web.security.repair.button') : t('web.security.repair.title', { count, number: formatNumber(count) })}
      about={isOne ? t('web.security.repair.about') : t('web.security.repair.aboutMany', { count: threads, number: formatNumber(threads) })} save={t('web.security.repair.start')}
      onSave={() => run(async () => { await onStart(repairs, note.trim()); setNote('') })}
    >
      {count < rows.length && <p className="text-label-sm text-secondary" data-left-out={rows.length - count}>{t('web.security.repair.leftOut', { count: rows.length - count, number: formatNumber(rows.length - count) })}</p>}
      <Labelled id={`${id}-note`} label={t('web.security.repair.note')} hint={t('web.security.repair.noteHint')}>
        <textarea id={`${id}-note`} aria-describedby={`${id}-note-hint`} rows={3} dir="auto" maxLength={L.repairNote} value={note} readOnly={busy} onChange={({ target }) => setNote(target.value)} className={`${FIELD} w-full py-1.5`} data-repair-note="" />
      </Labelled>
    </Frame>
  )
}

/** A message that waits for the morning (docs/agents/night-rest.md) goes out now, because somebody who looks after the runs says that it cannot wait. Their name and the reason stand in the record. */
import { useRef } from 'react'
import { ApiError } from '../../api/client.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'

export interface LetOutProps {
  area: string
  run: string
  /** Of the step that waits. */
  step: string
  /** When the page heard last how the run stands, and when something happened in it last. */
  at: number | null
  lastEventAt: string | null
  refresh(): void
  onDone(): void
}

export function LetOut({ area, run, step, at, lastEventAt, refresh, onDone }: LetOutProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const isLate = useRef(false)
  const before = useRef<string | null>(null)
  const send = async (reason: string): Promise<void> => {
    before.current = lastEventAt
    isLate.current = false
    try {
      await client('runs.let_out', { params: { area, run }, body: { step, reason } })
    } catch (error) {
      // it has gone out meanwhile, and the page says so when the dialog is gone
      if (!(error instanceof ApiError && error.reason === 'not_waiting')) throw error
      isLate.current = true
    }
  }
  return (
    <ReasonDialog
      label={t('runs.letOut')}
      title={t('runs.letOut.title')}
      confirm={t('runs.letOut.now')}
      reasonLabel={t('runs.letOut.reason')}
      send={send}
      failed={({ error, isHeard }) => (error ? <ErrorWords error={error} /> : <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'runs.letOut.unsure')}</Notice>)}
      refresh={refresh}
      at={at}
      hasArrived={() => lastEventAt !== before.current}
      goesAway
      said={() => t(isLate.current ? 'runs.letOut.late' : 'runs.letOut.done')}
      onDone={onDone}
    >
      <p className="text-label">{t('runs.letOut.effect')}</p>
    </ReasonDialog>
  )
}

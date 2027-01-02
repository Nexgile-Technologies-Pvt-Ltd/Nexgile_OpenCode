/** The button that changes the end of a pause that holds. */
import { useState } from 'react'
import { useConsole, useTexts } from '../../state/console.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import type { OpenStop } from '../words.ts'
import { type End, NO_END, PauseEnd } from './PauseEnd.tsx'

/** The work over there takes longer, or is done sooner. */
export function OtherEnd({ area, stop, what, of, timeZone, at, refresh }: { area: string; stop: OpenStop; what: string; of: string; timeZone: string; at: number | null; refresh(): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [{ until, isWrong }, setEnd] = useState<End>(NO_END)
  const [tried, setTried] = useState(0)
  return (
    <ReasonDialog
      label={t('agents.stop.until.change')}
      of={of}
      title={t('agents.stop.until.change.title', { what })}
      confirm={t('agents.stop.until.change.now')}
      reasonLabel={t('agents.stop.until.change.reason')}
      isForm
      onOpen={() => setTried(0)}
      isReady={() => {
        setTried(tried + 1)
        return !isWrong
      }}
      send={(reason) => client('stops.until', { params: { area, stop: stop.stopId }, body: { until, reason } })}
      failed={({ error, isHeard }) => (error ? <ErrorWords error={error} /> : <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'agents.lift.unsure')}</Notice>)}
      refresh={refresh}
      at={at}
      hasArrived={() => stop.until === until}
      said={() => t('agents.stop.until.change.done')}
      onDone={refresh}
    >
      <PauseEnd first={stop.until} timeZone={timeZone} tried={tried} onChange={setEnd} />
    </ReasonDialog>
  )
}

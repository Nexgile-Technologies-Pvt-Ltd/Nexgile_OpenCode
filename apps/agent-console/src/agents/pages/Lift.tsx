/** "Let it go on": why, and with which version the cases go on that wait, when a newer one is active than that with which they began (docs/agents/stops.md#cases-that-wait). */
import { useState } from 'react'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { stoppedPath } from '../../stopped/paths.ts'
import { todayWords, VersionWays } from '../../stopped/VersionWays.tsx'
import { mayRepeat } from '../../runs/may-repeat.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'

export interface LiftProps {
  area: Pick<AreaOfMe, 'id' | 'roles'>
  stop: string
  what: string
  /** The ids of the lines beside the button. */
  of: string
  at: number | null
  refresh(): void
}

export function Lift({ area, stop, what, of, at, refresh }: LiftProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [isOpen, setOpen] = useState(false)
  const [release, setRelease] = useState<'today' | 'same'>('today')
  const { data } = useAnswer('stops.cases', { params: { area: area.id, stop }, query: { limit: 1 } }, { waits: !isOpen })
  const old = mayRepeat(area as AreaOfMe) && data && data.today.length > 0 ? data.counts.old : 0
  return (
    <ReasonDialog
      label={t('agents.lift')}
      of={of}
      title={t('agents.lift.title', { what })}
      confirm={t('agents.lift.now')}
      reasonLabel={t('agents.lift.reason')}
      onOpen={() => { setOpen(true); setRelease('today') }}
      onClose={() => setOpen(false)}
      send={(reason) => client('stops.lift', { params: { area: area.id, stop }, body: { reason, ...(old > 0 && { waiting: release }) } })}
      failed={({ error, isHeard }) => (error ? <ErrorWords error={error} /> : <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'agents.lift.unsure')}</Notice>)}
      refresh={refresh}
      at={at}
      goesAway
      said={() => t('agents.lift.done', { what })}
      onDone={refresh}
    >
      <p className="text-label">{t('agents.lift.more')}</p>
      {old > 0 && data && (
        <>
          <p className="text-label font-medium">{t('agents.lift.old', { count: old })} <Link to={stoppedPath(area.id, stop)} className="underline underline-offset-2">{t('agents.lift.see')}</Link></p>
          <VersionWays value={release} version={todayWords(data)} onChange={setRelease} />
        </>
      )}
    </ReasonDialog>
  )
}

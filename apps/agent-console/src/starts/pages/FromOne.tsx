/** What waits for a person because one sender has sent so much (docs/agents/starts.md#one-sender-with-very-many): a line for each sender, and for an operator what becomes of it. */
import { useId, useRef } from 'react'
import type { Answer } from '../../api/client.ts'
import { areaPath } from '../../state/address.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Brought } from '../../runs/pages/Brought.tsx'
import { useTimes } from '../../runs/pages/useTimes.ts'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { ReasonDialog, type Failure } from '../../ui/ReasonDialog.tsx'
import { momentIn } from '../../ui/time.ts'

export interface FromOneProps {
  area: string
  /** Of the start. */
  id: string
  held: Answer<'starts.list'>['starts'][number]['held']
  /** They are an operator. */
  mayDecide: boolean
  at: number | null
  refresh(): void
}

export function FromOne({ held, ...rest }: FromOneProps) {
  return (
    <ul className="mt-2 space-y-2">
      {held.map((one) => <OneSender key={one.runId} one={one} {...rest} />)}
    </ul>
  )
}

function OneSender({ one: { runId, runs: count, since }, area, id: start, mayDecide, at, refresh }: Omit<FromOneProps, 'held'> & { one: FromOneProps['held'][number] }) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const line = useId()
  const times = useTimes(since, undefined)
  const canceled = useRef<Answer<'starts.sender_cancel'> | null>(null)
  const params = { area, start, run: runId }
  const shared = {
    at, refresh, onDone: refresh, goesAway: true,
    failed: ({ error, isHeard }: Failure) => (error ? <ErrorWords error={error} /> : <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'starts.sender.unsure')}</Notice>),
  }
  return (
    <li className="rounded-md border border-info/40 p-3 text-label">
      <p id={line} className="font-medium">{t('starts.sender.waits', { count, at: momentIn(language, Date.parse(since)) })}</p>
      <div className="my-2">
        <Brought area={area} run={runId} times={times} title={t('starts.sender.last')} />
      </div>
      <p>
        <Link to={areaPath(area, 'runs', runId)} aria-describedby={line} className="underline underline-offset-2">{t('starts.sender.look')}</Link>
      </p>
      {mayDecide && (
        <div className="mt-2 flex flex-wrap gap-2">
          <ReasonDialog
            {...shared} of={line} label={t('starts.sender.on')} title={t('starts.sender.on.title', { count })} confirm={t('starts.sender.on.now')} confirmLook="main" reasonLabel={t('starts.sender.on.why')}
            send={(reason) => client('starts.sender_goes_on', { params, body: { reason } })} said={() => t('starts.sender.on.done')}
          >
            <p className="text-label">{t('starts.sender.on.more')}</p>
          </ReasonDialog>
          <ReasonDialog
            {...shared} of={line} label={t('starts.sender.cancel')} title={t('starts.sender.cancel.title', { count })} confirm={t('starts.sender.cancel.now')} confirmLook="danger" reasonLabel={t('starts.sender.cancel.why')}
            send={async (reason) => void (canceled.current = await client('starts.sender_cancel', { params, body: { reason } }))}
            said={() => ((canceled.current?.left ?? 0) > 0 ? t('starts.sender.cancel.more') : t('starts.sender.cancel.done'))}
          >
            <p className="text-label">{t('starts.sender.cancel.what')}</p>
          </ReasonDialog>
        </div>
      )}
    </li>
  )
}

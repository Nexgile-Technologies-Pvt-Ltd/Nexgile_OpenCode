/** How a program follows a run, or all runs that its key has started, with one request that stays open. */
import { useId } from 'react'
import { addressOf } from '../../api/client.ts'
import { useConsole } from '../../state/console.tsx'

const RUN = '01a2…'
const line = (id: number | string, event: string, data: object): string => `id: ${String(id).padEnd(3)} event: ${event.padEnd(11)} data: ${JSON.stringify(data)}`

export function Follow({ area }: { area: string }) {
  const { address, texts: { t } } = useConsole()
  const id = useId()
  const get = (path: string, gap = '   '): string => `GET ${address.base}${path}${gap}Accept: text/event-stream`
  const one = [
    get(addressOf('runs.events', { area, run: RUN }).replace(encodeURIComponent(RUN), RUN)),
    line(7, 'step.done', { step: 'read-letter' }),
    line(8, 'run.waits', { for: 'approval', role: 'finance-lead' }),
    line(9, 'run.done', { result: 'done' }),
  ]
  const all = [
    get(addressOf('events.follow', { area }, { events: 'run.done,run.failed' }).replaceAll('%2C', ','), '\n'),
    line('b41c.52', 'run.done', { result: 'done', run: RUN }),
    line('b41c.60', 'run.failed', { result: 'failed', run: '01a3…' }),
  ]
  return (
    <section aria-labelledby={id} className="min-w-0 space-y-3 rounded-lg border bg-paper p-4">
      <h2 id={id} className="text-label-lg font-semibold">
        {t('programs.follow')}
      </h2>
      <Code label={t('programs.follow.code')} lines={one} />
      <p className="text-label text-secondary">{t('programs.follow.more')}</p>
      <h3 className="text-label font-semibold">{t('programs.follow.all')}</h3>
      <Code label={t('programs.follow.all.code')} lines={all} />
      <p className="text-label text-secondary">{t('programs.follow.all.more')}</p>
    </section>
  )
}

const Code = ({ label, lines }: { label: string; lines: readonly string[] }) => (
  <pre tabIndex={0} role="region" aria-label={label} className="overflow-x-auto rounded-md bg-sunken p-3 font-mono text-mono-ui">
    {lines.join('\n')}
  </pre>
)

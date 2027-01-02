/** Stops that somebody has taken away, at which cases wait that began with an older version. Without this line nobody would hear of those that need a decision (docs/agents/stops.md#cases-that-wait). */
import type { Answer } from '../../api/client.ts'
import { stoppedPath } from '../../stopped/paths.ts'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { coveredBy } from '../covered-by.ts'

export interface LeftOverProps {
  area: string
  over: Answer<'stops.list'>['over']
  names: ReadonlyMap<string, string>
}

export function LeftOver({ area, over, names }: LeftOverProps) {
  const texts = useTexts()
  const { t } = texts
  return (
    <ul data-over className="mb-6 max-w-3xl space-y-3">
      {over.map((stop) => (
        <li key={stop.stopId}>
          <Notice kind={stop.stuck > 0 ? 'bad' : 'info'}>
            <p id={`over-${stop.stopId}`}>{t('agents.lift.over', { what: coveredBy(texts, stop, names), count: stop.waiting })}{stop.stuck > 0 && ` ${t('agents.lift.over.stuck', { count: stop.stuck })}`}</p>
            <p><Link to={stoppedPath(area, stop.stopId)} aria-describedby={`over-${stop.stopId}`} className="font-medium underline underline-offset-2">{t('agents.lift.see')}</Link></p>
          </Notice>
        </li>
      ))}
    </ul>
  )
}

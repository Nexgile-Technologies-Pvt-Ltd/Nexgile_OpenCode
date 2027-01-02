/** On the page of a run: that somebody looks at it again, and what came of it. Nothing where nobody does. */
import { useAnswer, useTexts } from '../state/console.tsx'
import { Link } from '../ui/Link.tsx'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { recheckPath } from './paths.ts'
import { isOutcome, nameIn, type RunInRecheck, WAY } from './words.ts'

export interface RechecksOfRunProps {
  area: string
  run: string
  /** A moment as this page writes it. */
  moment(at: string): string
}

export function RechecksOfRun({ area, run, moment }: RechecksOfRunProps) {
  const texts = useTexts()
  const { t } = texts
  const { data } = useAnswer('rechecks.of_run', { params: { area, run } }, { every: 60_000 })
  if (!data || data.rechecks.length === 0) return null
  const words = (isOver: boolean, { state, decided }: RunInRecheck): string =>
    decided && isOutcome(state) ? t('rechecks.said', { outcome: t(`rechecks.state.${state}`), who: nameIn(texts, decided.by), at: moment(decided.at) }) : t(isOver ? 'rechecks.ofRun.ended' : state === 'working' ? 'rechecks.case.working' : 'rechecks.ofRun.open')
  return (
    <div data-rechecks-of-run className="my-4 max-w-3xl">
      <Notice title={t('rechecks.ofRun')}>
        <ul className="space-y-2">
          {data.rechecks.map(({ id, name, isOver, run: row }) => (
            <li key={id}>
              <Link to={recheckPath(area, id, { run })} className={WAY}><bdi>{visible(name)}</bdi></Link>
              <p>{words(isOver, row)}</p>
              {row.note !== null && <bdi className="block whitespace-pre-wrap wrap-anywhere">{visible(row.note)}</bdi>}
            </li>
          ))}
        </ul>
      </Notice>
    </div>
  )
}

/** In the window that ends runs: what they have done in other systems until now. That stays there, and nobody does the rest (#2215). Whoever ends them waits for none of this. */
import type { StopTarget } from '../../agents/words.ts'
import { type AreaOfMe, isHere } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { canBeTakenBack, inNumbers, nameOfAction, standOf } from '../behind.ts'
import { useTimes } from './useTimes.ts'

/** A window has little room, and the page of the run shows all of them afterwards. */
const MOST_NAMED = 5
const LONGEST_MS = 8000
const EVERY_MS = 5000

export interface BeforeEndProps {
  area: Pick<AreaOfMe, 'id' | 'features'>
  target: StopTarget
}

export function BeforeEnd({ area, target }: BeforeEndProps) {
  const { t } = useTexts()
  if (target.covers === 'run' && target.id !== null) return <OneRun area={area.id} run={target.id} />
  if (target.covers === 'workflow' || target.covers === 'release' || target.covers === 'area') return <ManyRuns area={area} covers={target.covers} id={target.id} />
  // it ends each run when it comes there, and nobody knows before which ones these are
  return <p>{t('runs.behind.stays')}</p>
}

function OneRun({ area, run }: { area: string; run: string }) {
  const texts = useTexts()
  const { t } = texts
  const { data: left, error } = useAnswer('runs.left', { params: { area, run } }, { every: EVERY_MS, timeoutMs: LONGEST_MS })
  const times = useTimes(left?.actions.at(-1)?.at, left?.actions[0]?.at)
  if (!left) return <p>{t(error ? 'runs.behind.unread' : 'runs.behind.looks')}</p>
  const { actions, numbers } = left
  const isThere = numbers.stand + numbers.unknown + numbers.atWork > 0
  return (
    <div data-before-end="" className="space-y-1">
      <p>{[...inNumbers(texts, numbers), ...(isThere ? [t('runs.behind.stays.one')] : [])].join(' ')}</p>
      {isThere && (
        <ul className="ms-4 list-disc">
          {actions.slice(0, MOST_NAMED).map((one) => (
            <li key={one.id} className="break-words">
              <bdi className="font-medium">{nameOfAction(one)}</bdi>
              {` · ${times.moment(one.at)} · ${canBeTakenBack(one) ? t('runs.behind.canBe.later') : (standOf(texts, one, times.moment) ?? '')}`.replace(/ · $/, '')}
            </li>
          ))}
        </ul>
      )}
      {isThere && actions.length > MOST_NAMED && <p>{t('runs.behind.older', { count: numbers.stand + numbers.unknown + numbers.atWork + numbers.takenBack - MOST_NAMED })}</p>}
    </div>
  )
}

function ManyRuns({ area, covers, id }: { area: BeforeEndProps['area']; covers: 'workflow' | 'release' | 'area'; id: string | null }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const { data, error } = useAnswer('stops.would_end', { params: { area: area.id }, query: { covers, ...(id !== null && { id }) } }, { every: EVERY_MS, timeoutMs: LONGEST_MS })
  if (!data) return <p>{t(error ? 'runs.behind.unread' : 'runs.behind.looks')}</p>
  if (data.runs === 0) return null
  const query = new URLSearchParams({ has: 'half_done', ...(id !== null && covers !== 'area' && { [covers]: id }) })
  return (
    <p data-before-end="">
      {data.begun === 0 ? t('runs.behind.many.none') : t('runs.behind.many', { count: data.begun })}{' '}
      {data.begun > 0 && isHere({ feature: 'runs' }, area) && (
        // in a page of its own: the reason that somebody has written here stays
        <a href={`${address.base}${areaPath(area.id, 'runs')}?${query}`} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-2">
          {t('runs.behind.show')}
        </a>
      )}
    </p>
  )
}

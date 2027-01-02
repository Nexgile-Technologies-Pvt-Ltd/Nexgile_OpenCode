/** On the page of a run: of which line of which list it is. Nothing where it is of none. */
import { useAnswer, useTexts } from '../state/console.tsx'
import { Link } from '../ui/Link.tsx'
import { visible } from '../ui/outside.ts'
import { listPath } from './paths.ts'
import { numberIn } from './words.ts'

export interface ListsOfRunProps { area: string; run: string }

export function ListsOfRun({ area, run }: ListsOfRunProps) {
  const texts = useTexts()
  const { t } = texts
  const { data } = useAnswer('start_lists.of_run', { params: { area, run } }, { every: 10 * 60_000 })
  if (!data || data.lists.length === 0) return null
  return (
    <ul data-lists-of-run className="my-4 max-w-3xl space-y-1 text-label">
      {data.lists.map(({ id, name, line, wasThere }) => (
        <li key={`${id} ${line}`} className="wrap-anywhere">
          {t(wasThere ? 'lists.ofRun.there' : 'lists.ofRun', { line: numberIn(texts, line) })}{' '}
          <Link to={listPath(area, id)} className="underline underline-offset-2"><bdi>{visible(name)}</bdi></Link>
        </li>
      ))}
    </ul>
  )
}

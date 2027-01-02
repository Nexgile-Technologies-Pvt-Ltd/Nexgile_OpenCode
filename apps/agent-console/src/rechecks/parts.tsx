/** What the pages about rechecks have in common: the ways between them, why something was refused, and how far one is. */
import type { ApiError } from '../api/client.ts'
import { addressOf, type Filter } from '../runs/filter.ts'
import { areaPath } from '../state/address.ts'
import { useTexts } from '../state/console.tsx'
import type { ActWords } from '../ui/act.tsx'
import { ErrorWords } from '../ui/ErrorNotice.tsx'
import { Link } from '../ui/Link.tsx'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { rechecksPath } from './paths.ts'
import { doneOf, progressText, type Recheck, refusedKey, seenOf, WAY } from './words.ts'

/** The ways back: to the runs out of which it is made, and to all rechecks. */
export function Ways({ area, runs = null }: { area: string; runs?: Filter | null }) {
  const { t } = useTexts()
  return (
    <p className="mb-3 flex flex-wrap gap-x-4 text-label">
      <Link to={areaPath(area, 'runs') + (runs === null ? '' : addressOf(runs))} className={WAY}>{t(runs === null ? 'rechecks.ways.all' : 'rechecks.ways.runs')}</Link>
      <Link to={rechecksPath(area)} className={WAY}>{t('rechecks.all')}</Link>
    </p>
  )
}

/** Why the Runtime did not do it. */
export function Refused({ error }: { error: ApiError }) {
  const { t } = useTexts()
  const key = refusedKey(error)
  if (key !== null) return <Notice kind="bad">{t(key)}</Notice>
  return error.fields.length > 0 ? <Notice kind="bad"><ul lang="en">{error.fields.map(({ message }, at) => <li key={at} className="wrap-anywhere">{visible(message)}</li>)}</ul></Notice> : <ErrorWords error={error} />
}
export const ACT_WORDS: ActWords = { unsure: 'rechecks.unsure', refused: (error) => <Refused error={error} /> }

/** How far it is, as a bar with its words above. */
export function Progress({ recheck }: { recheck: Recheck }) {
  const texts = useTexts()
  const [done, all] = [doneOf(recheck), seenOf(recheck)]
  const words = progressText(texts, recheck)
  return (
    <div data-progress className="text-label">
      <p className="tabular-nums">{words}</p>
      <div role="progressbar" aria-label={texts.t('rechecks.progress.name')} aria-valuemin={0} aria-valuemax={Math.max(all, 1)} aria-valuenow={done} aria-valuetext={words} className="mt-2 h-2 overflow-hidden rounded-full bg-fill-selected forced-colors:border">
        <div className="h-full rounded-full bg-accent-solid transition-[width] motion-reduce:transition-none forced-colors:bg-[Highlight]" style={{ width: `${all === 0 ? 0 : (done / all) * 100}%` }} />
      </div>
    </div>
  )
}

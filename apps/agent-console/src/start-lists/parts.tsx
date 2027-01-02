/** What the pages about lists of starts have in common. */
import { useTexts } from '../state/console.tsx'
import { Pill } from '../ui/Pill.tsx'
import { numberIn, progressText, seenOf, type StartList, throughOf } from './words.ts'

/** Whether it goes on, waits for somebody, or is over. One whose lines have all begun is not over for whoever reads it while their runs still work or wait. */
export function State({ list }: { list: StartList }) {
  const { t } = useTexts()
  const { state, why } = list
  const now = state !== 'over' ? state : why === 'stopped' ? 'stopped' : throughOf(list) < seenOf(list) ? 'begun' : 'over'
  const waitsForALook = state === 'held' && (why === 'first' || why === 'person')
  return <span data-state={now}><Pill tone={now === 'held' ? (waitsForALook ? 'info' : 'bad') : now === 'going' || now === 'begun' ? 'info' : why === null ? 'good' : 'none'}>{t(`lists.is.${now}`)}</Pill></span>
}

/** How far it is, as a bar with its words above. */
export function Progress({ list }: { list: StartList }) {
  const texts = useTexts()
  const [done, all] = [throughOf(list), seenOf(list)]
  const words = progressText(texts, list)
  return (
    <div data-progress className="text-label">
      <p className="tabular-nums">{words}</p>
      <div role="progressbar" aria-label={texts.t('lists.progress.name')} aria-valuemin={0} aria-valuemax={Math.max(all, 1)} aria-valuenow={done} aria-valuetext={words} className="mt-2 h-2 overflow-hidden rounded-full bg-fill-selected forced-colors:border">
        <div className="h-full rounded-full bg-accent-solid transition-[width] motion-reduce:transition-none forced-colors:bg-[Highlight]" style={{ width: `${all === 0 ? 0 : (done / all) * 100}%` }} />
      </div>
      {list.hidden > 0 && <p className="mt-2 text-secondary">{texts.t('lists.hidden', { count: list.hidden, lines: numberIn(texts, list.hidden) })}</p>}
    </div>
  )
}

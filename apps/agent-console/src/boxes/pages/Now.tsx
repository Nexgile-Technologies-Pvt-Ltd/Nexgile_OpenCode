/** How busy the boxes are. They are the same for all areas; what was broken off today is that of this one. */
import { useTexts } from '../../state/console.tsx'
import type { Box, State } from '../standing.ts'

export function Now({ state: { atWork, most, waiting, startMs }, brokenOff }: { state: State; brokenOff: Box['brokenOff'] }) {
  const { t } = useTexts()
  const facts = [
    [t('box.now.atWork'), t('box.now.atWork.of', { atWork, most })],
    [t('box.now.waiting'), t('box.now.count', { number: waiting })],
    [t('box.now.start'), startMs === null ? t('box.now.start.none') : t('box.now.start.seconds', { seconds: Math.max(0.1, Math.round(startMs / 100) / 10) })],
    [t('box.now.brokenOff'), brokenOff.length === 0 ? t('box.now.count', { number: 0 }) : brokenOff.map(({ limit, times }) => t(`box.now.brokenOff.${limit}`, { times })).join(', ')],
  ] as const
  return (
    <section aria-labelledby="box-now" className="min-w-0 rounded-lg border bg-paper p-4">
      <h2 id="box-now" className="mb-3 text-label-lg font-semibold">
        {t('box.now')}
      </h2>
      {/* two beside each other, and one alone where half of the card is too narrow for a word */}
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(max(8.5rem,50%_-_0.375rem),1fr))] gap-3">
        {facts.map(([name, value]) => (
          <div key={name} className="min-w-0 rounded-lg border border-subtle bg-fill-selected/40 px-3 py-2">
            <dt className="text-label text-secondary">{name}</dt>
            <dd className="font-semibold break-words tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

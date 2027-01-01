/** Below what agents remember: a sentence, and what an agent would get for it. */
import { useId } from 'react'
import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { CARD } from './AroundMemory.tsx'
import { Tester } from './Tester.tsx'

export function TryCard({ area }: { area: string }) {
  const { t } = useTexts()
  const id = useId()
  return (
    <section aria-labelledby={id} className={CARD}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 id={id} className="text-label-lg font-semibold">
          {t('memoryTry.title')}
        </h2>
        <Link to={areaPath(area, 'memory', 'try')} className="text-label underline underline-offset-2">
          {t('memoryTry.open')}
        </Link>
      </div>
      <Tester area={area} isInCard />
    </section>
  )
}

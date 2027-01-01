/** The case of a run goes to Studio with made-up data in the place of people, where the workflow is tried with it in front of test systems (docs/agents/case-tests.md). */
import { MakeTestButton, useMakeTest } from '../../case-tests/use-make-test.tsx'
import { testPath } from '../../case-tests/words.ts'
import { useAnswer, useTexts, useWayOn } from '../../state/console.tsx'
import { MayCome } from '../../ui/Page.tsx'
import { Dot } from '../pages/StateMark.tsx'

/** `name`: what the run is called. */
export function InStudio({ area, run, name }: { area: string; run: string; name: string }) {
  const { t } = useTexts()
  const leadOn = useWayOn()
  const known = useAnswer('quality.run', { params: { area, run } })
  const { data, at, refresh } = known
  const making = useMakeTest({ area, at, refresh, testOf: () => data?.caseTest?.id ?? null, onMade: (test) => leadOn(testPath(area, test)) })
  if (!data) return <MayCome known={known} />
  if (data.caseTest === null && !data.mayMakeTest) return null
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-1" data-in-studio="">
      <span className="flex min-w-0 flex-1 basis-40 items-baseline gap-2 break-words">
        <Dot tone="plain" />
        <span className="min-w-0">{t('repeat.card.studio')}</span>
      </span>
      <MakeTestButton name={name} run={run} caseTest={data.caseTest} may={data.mayMakeTest} making={making} pathOf={(test) => testPath(area, test)} />
      <div role="alert" className="basis-full empty:hidden">{making.failure}</div>
    </div>
  )
}

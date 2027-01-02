/** What was done in the run of a case, as its own page tells it. */
import { useId, useMemo } from 'react'
import { type AreaOfMe, isHere, maySee, seesAllRuns } from '../pages/index.ts'
import { hasFiles } from '../runs/has-files.ts'
import { Judges, Values } from '../runs/pages/RunInShort.tsx'
import { Story } from '../runs/pages/Story.tsx'
import { useRunEvents } from '../runs/pages/useRunEvents.ts'
import { useWords } from '../runs/pages/useWords.ts'
import { storyOf } from '../runs/story.ts'
import type { Times } from '../runs/times.ts'
import { areaPath } from '../state/address.ts'
import { useAnswer, useTexts } from '../state/console.tsx'
import { Notice } from '../ui/Notice.tsx'
import { Failed, KnownPart, Waiting } from '../ui/Page.tsx'

export interface DoneProps {
  area: AreaOfMe
  run: string
  times: Times
}

export function WhatWasDone({ area, run, times }: DoneProps) {
  const { t } = useTexts()
  const params = { area: area.id }
  const known = useAnswer('runs.get', { params: { ...params, run } }, { every: 30_000 })
  const conversation = useAnswer('runs.rows', { params, query: { search: run, limit: 1 } }, { every: 10 * 60_000 }).data?.rows.find((one) => one.run.id === run)?.conversation ?? null
  const isDeleted = known.data?.recordDeleted ?? false
  return (
    <KnownPart known={known} isSecond>
      {known.data && (isDeleted ? <Notice>{t('rechecks.case.deleted')}</Notice> : (
        <div className="space-y-4 text-label">
          <Values area={area.id} run={known.data} times={times} conversation={conversation} />
          <Done area={area} run={known.data} times={times} />
          {isHere({ feature: 'quality' }, area) && seesAllRuns(area.roles) && <Judges area={area.id} run={run} />}
        </div>
      ))}
    </KnownPart>
  )
}

function Done({ area, run, times }: { area: AreaOfMe; run: Parameters<typeof useWords>[1]; times: Times }) {
  const { t } = useTexts()
  const id = useId()
  const [followed, ask] = useRunEvents(area.id, run.id)
  const words = useWords(area.id, run, followed, times)
  const story = useMemo(() => storyOf(followed.events, words), [followed.events, words])
  const path = (...rest: string[]): string => areaPath(area.id, 'runs', run.id, ...rest)
  return (
    <section aria-labelledby={id}>
      <h3 id={id} className="mb-1 font-semibold">{t('rechecks.case.done')}</h3>
      {followed.error ? <Failed error={followed.error} refresh={ask} /> : !followed.isComplete ? <Waiting /> : (
        <Story
          items={story} times={times} isWhole={false} eventsPath={path('events')}
          {...(hasFiles(area) && { filePath: (file: string) => path('files', file) })}
          {...(maySee({ needs: 'actions.get' }, area.roles) && { actionPath: (receipt: string) => path('actions', receipt) })}
        />
      )}
    </section>
  )
}

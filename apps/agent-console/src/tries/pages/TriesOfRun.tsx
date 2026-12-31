/** On the page of a run that is tried again as a whole when it fails: which tries there were, what comes next, and the buttons of an operator (docs/agents/tries.md). */
import { useEffect, useId, useState } from 'react'
import type { AreaOfMe } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import { Said } from '../../ui/Voice.tsx'
import { triesSoon } from '../soon.ts'
import { EndOfTries, OpenTries, type TriesDone, TryLines } from './Tries.tsx'

export interface TriesOfRunProps {
  area: AreaOfMe
  run: string
  /** Of the area. */
  timeZone: string
  /** How the run stands: the tries are asked for anew when it is another way. */
  state: string
  /** Something was done, so the page of the run asks again too. */
  onChanged(): void
}

export function TriesOfRun({ area, run, timeZone, state, onChanged }: TriesOfRunProps) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const [done, setDone] = useState<TriesDone | null>(null)
  const known = useAnswer('runs.tries', { params: { area: area.id, run } }, { every: (last) => triesSoon(last?.series ? [last.series] : []) })
  const { refresh } = known
  useEffect(() => void refresh(), [state])
  const series = known.data?.series
  // the first run went well: nothing was tried again, so there is nothing to say
  if (known.data && (!series || (series.state === 'done' && series.tries.length === 1))) return null
  const isFirstAtWork = series?.state === 'runs' && series.tries.length === 1
  return (
    <section aria-labelledby={id} data-tries="" className="my-4 max-w-3xl rounded-lg border bg-paper p-4 text-label print:border-0 print:p-0">
      <h2 id={id} tabIndex={-1} className="mb-2 text-lg font-semibold">
        {t('tries.card')}
      </h2>
      <Said when={done} className="empty:hidden">
        {done && (
          <Notice kind="good">
            {t(done.text)}{' '}
            {done.run !== null && (
              <Link to={areaPath(area.id, 'runs', done.run)} className="font-medium underline underline-offset-2">
                {t('tries.toRun')}
              </Link>
            )}
          </Notice>
        )}
      </Said>
      <KnownPart known={known} isSecond>
        {series &&
          (isFirstAtWork ? (
            <p>{t('tries.card.planned', { count: series.times })}</p>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 basis-64">
                  <TryLines area={area.id} series={series} timeZone={timeZone} here={run} />
                </div>
                <EndOfTries area={area} series={series} timeZone={timeZone} />
              </div>
              {(series.state === 'waits' || series.state === 'runs') && (
                <div className="mt-3 print:hidden">
                  <OpenTries
                    area={area}
                    series={series}
                    timeZone={timeZone}
                    isOneOfMany={false}
                    at={known.at}
                    refresh={() => void refresh()}
                    onDone={(what) => {
                      setDone(what)
                      onChanged()
                    }}
                    heading={id}
                  />
                </div>
              )}
            </>
          ))}
      </KnownPart>
    </section>
  )
}

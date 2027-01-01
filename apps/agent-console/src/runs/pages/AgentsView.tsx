/** Where the time and the money of a run went. Who asked whom: the agents of a run and of the runs inside of it, each below the one that asked, with how it ended and what its models cost. */
import { useEffect } from 'react'
import { type AreaOfMe, isHere } from '../../pages/index.ts'
import type { Answer } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { Failed, Waiting } from '../../ui/Page.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { visible } from '../../ui/outside.ts'
import { Notice } from '../../ui/Notice.tsx'
import { OVER } from '../follow.ts'
import { nameIn, type RunEventView } from '../types.ts'
import { indentOf, moneyIn } from '../step-words.ts'
import type { Words } from '../words.ts'
import { RunTimes } from './RunTimes.tsx'
import { SentLists } from './SentLists.tsx'

type Run = Answer<'runs.get'>
type Asked = Answer<'runs.agents'>['asked'][number]
const EVERY_MS = 3000
const CELL = 'px-3 py-2 align-top'
const ENDS = ['done', 'failed', 'canceled', 'open'] as const

export function AgentsView({ area, run, events, words }: { area: AreaOfMe; run: Run; events: readonly RunEventView[]; words: Words }) {
  const { t } = useTexts()
  const lists = <SentLists area={area.id} run={run.id} events={events} words={words} />
  if (!isHere({ feature: 'models' }, area)) return <>{lists}<WhoAskedWhom area={area.id} run={run} /></>
  return (
    <>
      <RunTimes area={area} run={run} events={events} words={words} />
      {lists}
      <h2 className="mb-2 font-semibold">{t('times.who.title')}</h2>
      <WhoAskedWhom area={area.id} run={run} />
    </>
  )
}

function WhoAskedWhom({ area, run }: { area: string; run: Run }) {
  const { t, language } = useTexts()
  const { data, error, refresh, isLost } = useAnswer('runs.agents', { params: { area, run: run.id } }, OVER.has(run.state) ? {} : { every: EVERY_MS })
  // the last answer can be older than the end
  useEffect(() => void refresh(), [run.state])
  if (!data) return error ? <Failed error={error} /> : <Waiting isLost={isLost} />
  const { asked } = data
  if (!asked.some(({ kind }) => kind !== 'workflow')) return <Notice>{t('runs.agents.none')}</Notice>

  const places = new Map(asked.map((place) => [place.id, place]))
  const depthOf = ({ askedBy }: Asked): number => (askedBy === null ? 0 : depthOf(places.get(askedBy)!) + 1)
  /** The steps of the runs inside are not in the names of this run. */
  const stepIn = ({ step, workflow, package: name }: Asked): string => (name === run.package && workflow === run.workflow ? nameIn(run.names.steps, step!)?.title : undefined) ?? step!
  const nameOf = (place: Asked): string => {
    const { workflows, agents } = place.package === run.package ? run.names : (nameIn(run.names.others ?? {}, place.package) ?? { workflows: {}, agents: {} })
    if (place.kind === 'workflow') return nameIn(workflows, place.workflow) ?? place.workflow
    if (place.agent === null) return t('runs.agents.unknown')
    return nameIn(agents, place.agent) ?? place.agent
  }
  /** Whose release it works on, when it is another package than that of this run. */
  const packageOf = ({ package: name }: Asked): string | null => (name === run.package ? null : (nameIn(run.names.others ?? {}, name)?.title ?? name))
  const cost = moneyIn(language)
  const withoutPrice = asked.reduce((sum, place) => sum + place.callsWithoutPrice, 0)
  return (
    <>
      <div className="max-w-5xl overflow-x-auto rounded-lg border bg-paper" tabIndex={0} role="region" aria-label={t('runs.depth.agents')}>
        <table className="w-full min-w-xl text-left text-label">
          <thead className="border-b text-secondary">
            <tr>
              {(['who', 'times', 'ended', 'models', 'cost', 'total'] as const).map((name) => (
                <th key={name} scope="col" className={`${CELL} font-medium`}>
                  {t(`runs.agents.${name}` as TextKey)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {asked.map((place) => (
              <tr key={place.id} className="border-b border-subtle last:border-0">
                <th scope="row" className={`${CELL} min-w-48 font-normal`}>
                  <div className={indentOf(depthOf(place))}>
                    {place.askedBy !== null && <span className="sr-only">{t('runs.agents.askedBy', { who: nameOf(places.get(place.askedBy)!) })} </span>}
                    <span className="font-medium wrap-anywhere">{nameOf(place)}</span>
                    <span className="text-secondary"> · {place.kind === 'agent' ? t('runs.agents.step', { step: stepIn(place) }) : t(`runs.agents.kind.${place.kind}`)}{packageOf(place) !== null && ` · ${visible(packageOf(place)!)}`}</span>
                  </div>
                </th>
                <td className={`${CELL} tabular-nums`}>{place.times}</td>
                <td className={CELL}>{ENDS.flatMap((end) => (place[end] === 0 ? [] : [t(`runs.agents.ended.${end}`, { count: place[end] })])).join(', ')}</td>
                <td className={`${CELL} tabular-nums`}>{place.calls || ''}</td>
                <td className={`${CELL} tabular-nums`}>{place.calls === 0 ? '' : place.calls === place.callsWithoutPrice ? t('runs.agents.noPrice') : cost.format(Number(place.costUsd))}</td>
                <td className={`${CELL} tabular-nums`}>{cost.format(Number(place.totalUsd))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {withoutPrice > 0 && <p className="mt-2 text-label text-secondary">{t('runs.agents.withoutPrice', { count: withoutPrice })}</p>}
    </>
  )
}

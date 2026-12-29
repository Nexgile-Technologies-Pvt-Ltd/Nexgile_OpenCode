/** The rows of the runs that were found. Beside each other where there is room for it, and below each other on a phone. */
import type { ReactNode } from 'react'
import type { Answer } from '../../api/client.ts'
import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { amountIn, lengthIn } from '../lengths.ts'
import { nameOfRun, workflowOfRun } from '../name.ts'
import type { Times } from '../times.ts'
import { PartOf } from './PartOf.tsx'
import { StateMark } from './StateMark.tsx'
import { Waits } from './Waits.tsx'

export type ListedRun = Answer<'runs.list'>['runs'][number]

/** By the room that the list has, and not by the window: something can stand beside it. */
const COLUMNS =
  '@min-[40rem]:grid @min-[40rem]:grid-cols-[1.25rem_minmax(0,5fr)_minmax(0,4fr)_4.5rem_5rem_minmax(0,4fr)_7.75rem] @min-[40rem]:gap-x-3 @min-[46rem]:grid-cols-[1.25rem_minmax(0,5fr)_minmax(0,4fr)_6rem_7rem_minmax(0,4fr)_8rem] @min-[46rem]:gap-x-4'

export interface RunRowsProps {
  area: string
  runs: readonly ListedRun[]
  times: Times
  compared: ReadonlyMap<string, ListedRun>
  onCompared(compared: ReadonlyMap<string, ListedRun>): void
}

export function RunRows({ area, runs, times, compared, onCompared }: RunRowsProps) {
  const { t } = useTexts()
  const choose = (run: ListedRun, isChosen: boolean): void => {
    const next = new Map(compared)
    if (isChosen) next.set(run.id, run)
    else next.delete(run.id)
    onCompared(next)
  }
  return (
    <div className="@container rounded-lg border bg-paper">
      <div aria-hidden className={`hidden border-b border-subtle px-4 py-2 text-label text-secondary ${COLUMNS}`}>
        <span />
        {(['run', 'agent', 'took', 'cost', 'tools', 'state'] as const).map((name) => (
          <span key={name}>{t(`runs.find.column.${name}`)}</span>
        ))}
      </div>
      <ul className="divide-y divide-subtle">
        {runs.map((run) => (
          <Row key={run.id} area={area} run={run} times={times} isChosen={compared.has(run.id)} onChoose={(isChosen) => choose(run, isChosen)} />
        ))}
      </ul>
    </div>
  )
}

function Row({ area, run, times, isChosen, onChoose }: { area: string; run: ListedRun; times: Times; isChosen: boolean; onChoose(isChosen: boolean): void }) {
  const { t, language } = useTexts()
  const { facts } = run
  const name = visible(nameOfRun(run))
  // the one that took the longest comes first
  const [slowest, ...others] = facts?.tools ?? []
  return (
    <li className={`grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-3 px-4 py-3 ${COLUMNS}`}>
      <label className="-m-2 flex justify-center p-2 pt-2.5 pointer-coarse:-m-3 pointer-coarse:p-3">
        <input type="checkbox" className="size-4 shrink-0" checked={isChosen} aria-label={t('runs.find.choose', { run: name })} onChange={(event) => onChoose(event.target.checked)} />
      </label>
      <div className="min-w-0">
        <Link to={areaPath(area, 'runs', run.id)} className="font-medium break-words underline-offset-2 hover:underline">
          <bdi>{name}</bdi>
        </Link>
        <p className="text-label break-words text-secondary">
          <time dateTime={run.createdAt}>{times.moment(run.createdAt)}</time>
          <PartOf run={run} />
          {run.isTest && ` · ${t('runs.test')}`}
          {run.door && ` · ${t(run.door.namedCase ? 'runs.door' : 'runs.door.noCase')}`}
        </p>
        {facts && facts.tags.length > 0 && (
          <ul aria-label={t('runs.tags')} className="mt-1 flex flex-wrap gap-1">
            {facts.tags.map((tag) => (
              <li key={tag} className="max-w-full truncate rounded-full bg-fill-selected px-2 text-label">
                {visible(tag)}
              </li>
            ))}
          </ul>
        )}
        <Waits waitsFor={run.waitsFor} moment={times.moment} />
      </div>
      <dl className="col-start-2 mt-2 space-y-1 text-label @min-[40rem]:contents">
        <Cell name={t('runs.find.column.agent')}>
          {visible(workflowOfRun(t, run))} {facts?.version}
          <span className="block text-secondary">{visible(run.package)}</span>
        </Cell>
        <Cell name={t('runs.find.column.took')}>{facts?.tookMs == null ? '–' : facts.isWorking ? t('runs.find.untilNow', { time: lengthIn(language, facts.tookMs) }) : lengthIn(language, facts.tookMs)}</Cell>
        <Cell name={t('runs.find.column.cost')}>{Number(run.costUsd) === 0 ? '–' : /* a narrow column breaks it behind the currency, and never inside the number */ amountIn(language, run.costUsd).replace('\u00a0', ' ')}</Cell>
        <Cell name={t('runs.find.column.tools')}>
          {slowest ? `${visible(slowest.title ?? slowest.id)} ${lengthIn(language, slowest.tookMs)}` : '–'}
          {others.length > 0 && <span className="block text-secondary">{t('runs.find.tools.more', { count: others.length })}</span>}
        </Cell>
        <Cell name={t('runs.find.column.state')}>
          <StateMark state={run.state} />
        </Cell>
      </dl>
    </li>
  )
}

/** On a phone with its name before it. Where the columns have names, the name is there for a screen reader. */
function Cell({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-wrap gap-x-2 @min-[40rem]:block">
      <dt className="text-secondary @min-[40rem]:sr-only">
        {name}
        <span className="@min-[40rem]:hidden">:</span>
      </dt>
      <dd className="min-w-0 break-words tabular-nums">{children}</dd>
    </div>
  )
}

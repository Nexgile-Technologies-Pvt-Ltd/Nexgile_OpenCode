/** `runs/compare/<run>/<run>`: two runs side by side, what they are and how they went. */
import type { ReactNode } from 'react'
import type { Answer } from '../../api/client.ts'
import type { ConsolePageProps } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { amountIn, lengthIn } from '../find-words.ts'
import { nameOfRun } from '../name.ts'
import { StateMark } from './StateMark.tsx'
import { useTimes } from './useTimes.ts'

type Run = Answer<'runs.get'>
type Tool = NonNullable<Run['facts']>['tools'][number]

export function ComparePage({ area, rest: [, first = '', second = ''] }: Pick<ConsolePageProps, 'area' | 'rest'>) {
  const { t } = useTexts()
  const one = useAnswer('runs.get', { params: { area: area.id, run: first } })
  const other = useAnswer('runs.get', { params: { area: area.id, run: second } })
  return (
    <Page title={t('runs.compare.title')}>
      <p className="mb-4 text-label">
        <Link to={areaPath(area.id, 'runs')} className="underline underline-offset-2">
          {t('runs.compare.back')}
        </Link>
      </p>
      <KnownPart known={one.error ? one : other}>{one.data && other.data && <Both area={area.id} runs={[one.data, other.data]} />}</KnownPart>
    </Page>
  )
}

function Both({ area, runs }: { area: string; runs: readonly [Run, Run] }) {
  const { t, language } = useTexts()
  const began = runs.map(({ createdAt }) => createdAt).sort()
  const times = useTimes(began[0], began[1])
  const tools = new Map<string, Array<Tool | undefined>>()
  for (const [index, { package: name, facts }] of runs.entries()) for (const tool of facts?.tools ?? []) {
    const key = `${name} ${tool.id}`
    const both = tools.get(key) ?? [undefined, undefined]
    both[index] = tool
    tools.set(key, both)
  }
  const row = (name: string, cells: ReactNode[]) => (
    <tr key={name}>
      <th scope="row" className="px-3 py-2 text-start align-top font-normal text-secondary">
        {name}
      </th>
      {cells.map((cell, index) => (
        <td key={index} className="px-3 py-2 align-top break-words tabular-nums">
          {cell}
        </td>
      ))}
    </tr>
  )
  const each = (words: (run: Run) => ReactNode): ReactNode[] => runs.map(words)
  return (
    <>
      <div className="max-w-5xl overflow-x-auto rounded-lg border bg-paper" tabIndex={0} role="region" aria-label={t('runs.compare.title')}>
        <table className="w-full min-w-md table-fixed text-label">
          <thead className="border-b">
            <tr>
              <th scope="col" className="w-1/4 px-3 py-2">
                <span className="sr-only">{t('runs.compare.what')}</span>
              </th>
              {runs.map((run, index) => (
                <th key={index} scope="col" className="px-3 py-2 text-start font-semibold break-words">
                  <Link to={areaPath(area, 'runs', run.id)} className="underline underline-offset-2">
                    <bdi>{visible(nameOfRun(run))}</bdi>
                  </Link>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-subtle">
            {row(t('runs.head.state'), each((run) => <StateMark state={run.state} />))}
            {row(t('runs.find.column.agent'), each((run) => `${visible(run.names.workflows[run.workflow] ?? run.workflow)} ${run.release.version}`))}
            {row(t('runs.head.startedBy'), each(({ startedBy }) => visible(startedBy.name ?? startedBy.id)))}
            {row(t('runs.head.began'), each(({ createdAt }) => times.moment(createdAt)))}
            {row(t('runs.find.column.took'), each(({ facts }) => (facts?.tookMs == null ? '–' : lengthIn(language, facts.tookMs))))}
            {row(t('runs.find.column.cost'), each(({ costUsd }) => amountIn(language, costUsd)))}
            {[...tools.values()].map((both) => {
              const known = both.find((tool) => tool !== undefined)!
              return row(visible(known.title ?? known.id), both.map((tool) => (tool ? `${lengthIn(language, tool.tookMs)} · ${t('runs.compare.times', { count: tool.times })}` : '–')))
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-4 text-label text-secondary">{t('runs.head.zone', { zone: times.timeZone })}</p>
    </>
  )
}

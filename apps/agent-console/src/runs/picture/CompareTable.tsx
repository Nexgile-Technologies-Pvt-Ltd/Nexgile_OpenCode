/** What is different between two runs, before anybody looks at their steps: how they stand, how long they took, what they cost, and where they part. */
import type { ReactNode } from 'react'
import type { Answer } from '../../api/client.ts'
import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { useOpened } from '../../state/use-opened.ts'
import { Button } from '../../ui/Button.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { amountIn, lengthIn } from '../lengths.ts'
import { namesBeside } from '../name.ts'
import { StateMark } from '../pages/StateMark.tsx'
import type { Times } from '../times.ts'
import { shortened } from '../words.ts'
import type { ComparedStep, Comparison } from './compare.ts'
import { type Compared, differencesInWords, startThatDiffers } from './compare-words.ts'
import { lineOf, stateWord } from './words.ts'
import type { ComparedSide } from './use-side.ts'

type Run = Answer<'runs.get'>
type Tool = NonNullable<Run['facts']>['tools'][number]
/** So many fields of the start stand here. The step beside the picture has them all. */
const MOST_FIELDS = 5

export interface Found {
  sides: readonly [ComparedSide, ComparedSide]
  comparison: Comparison
  compared: Compared
  /** Shows a step by its id. */
  onStep(id: string): void
}

/** `bad`: the first run took much longer. */
function Chip({ look = 'usual', children }: { look?: 'usual' | 'bad'; children: ReactNode }) {
  return <span className={`inline-block rounded-md px-2 py-0.5 font-medium break-words ${look === 'bad' ? 'bg-destructive-tint text-destructive' : 'bg-info-tint'}`}>{children}</span>
}

/** `found`: null while the records are being read. */
export function CompareTable({ area, runs, times, found = null }: { area: string; runs: readonly [Run, Run]; times: Times; found?: Found | null }) {
  const { t, language } = useTexts()
  const [hasMore, setMore] = useOpened('more rows', false)
  const tools = new Map<string, Array<Tool | undefined>>()
  for (const [index, { package: name, facts }] of runs.entries()) for (const tool of facts?.tools ?? []) {
    const key = `${name} ${tool.id}`
    const both = tools.get(key) ?? [undefined, undefined]
    both[index] = tool
    tools.set(key, both)
  }
  const row = (name: string, cells: ReactNode[], difference: ReactNode = null) => (
    <tr key={name}>
      <th scope="row" className="px-3 py-2 text-start align-top font-normal break-words text-secondary">
        {name}
      </th>
      {cells.map((cell, index) => (
        <td key={index} className="px-3 py-2 align-top break-words tabular-nums">
          {cell}
        </td>
      ))}
      <td className="px-3 py-2 align-top">{difference}</td>
    </tr>
  )
  const each = (words: (run: Run, side: 0 | 1) => ReactNode): ReactNode[] => [words(runs[0], 0), words(runs[1], 1)]
  const names = namesBeside(runs, times)
  const { comparison, compared, sides, onStep } = found ?? {}
  const time = comparison?.time ?? null
  const models = sides?.map(({ soFar }) => [...new Set(soFar.times.flatMap((one) => one.models))]) ?? []
  const start = sides && compared ? startThatDiffers(compared.words, sides[0].soFar.input, sides[1].soFar.input) : []
  const calls = comparison?.calls ?? 0
  const parts = comparison?.parts ?? null
  return (
    <div className="rounded-lg border bg-paper">
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={t('picture.compare.table')}>
        <table className="w-full min-w-2xl table-fixed text-label">
          <thead className="border-b">
            <tr>
              <th scope="col" className="w-36 px-3 py-2">
                <span className="sr-only">{t('runs.compare.what')}</span>
              </th>
              {runs.map((run, index) => (
                <th key={index} scope="col" className="px-3 py-2 text-start font-semibold break-words">
                  <Link to={areaPath(area, 'runs', run.id, ...(run.door ? [] : ['picture']))} className="underline underline-offset-2">
                    <bdi>{names[index]}</bdi>
                  </Link>
                  <span className="font-normal text-secondary"> · {visible(`${run.package} ${run.release.version}`)}</span>
                </th>
              ))}
              <th scope="col" className="px-3 py-2 text-start font-semibold">
                {t('picture.compare.difference')}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-subtle">
            {row(t('runs.head.state'), each((run) => <StateMark state={run.state} />))}
            {row(
              t('runs.find.column.took'),
              each(({ facts }) => (facts?.tookMs == null ? '–' : lengthIn(language, facts.tookMs))),
              time && Math.abs(time.ms) >= 100 && <Chip look={time.ms >= 1000 ? 'bad' : 'usual'}>{t('picture.compare.longer', { step: visible(time.step.title), time: lengthIn(language, Math.abs(time.ms)), run: names[time.ms > 0 ? 0 : 1] })}</Chip>,
            )}
            {row(t('runs.find.column.cost'), each(({ costUsd }) => amountIn(language, costUsd)), calls !== 0 && <Chip>{t('picture.compare.calls.more', { count: Math.abs(calls), run: names[calls > 0 ? 0 : 1] })}</Chip>)}
            {models.some((all) => all.length > 0) && row(t('picture.compare.model'), models.map((all) => (all.length === 0 ? '–' : all.map(visible).join(', '))), models.every((all) => all.length > 0) && models[0]!.join() !== models[1]!.join() && <Chip>{t('picture.why.model')}</Chip>)}
            {start.slice(0, MOST_FIELDS).map(({ name, said }) => row(t('picture.compare.start', { field: visible(name) }), said.map((one) => (one === null ? '–' : visible(shortened(one, 120))))))}
            {sides && parts && row(t('picture.compare.way'), sides.map((side, index) => <WayOf key={index} side={side} step={parts} index={index as 0 | 1} />), <Chip>{differencesInWords(compared!, parts, 1)}</Chip>)}
            {hasMore && row(t('runs.head.workflow'), each((run) => visible(run.names.workflows[run.workflow] ?? run.workflow)))}
            {hasMore && row(t('runs.head.startedBy'), each(({ startedBy }) => visible(startedBy.name ?? startedBy.id)))}
            {hasMore && row(t('runs.head.began'), each(({ createdAt }) => times.moment(createdAt)))}
            {hasMore && [...tools.values()].map((both) => {
              const known = both.find((tool) => tool !== undefined)!
              return row(visible(known.title ?? known.id), both.map((tool) => (tool ? `${lengthIn(language, tool.tookMs)} · ${t('runs.compare.times', { count: tool.times })}` : '–')))
            })}
          </tbody>
        </table>
      </div>
      {comparison && compared && onStep && (
        <div className="space-y-1 border-t px-3 py-2 text-label" data-first-difference={comparison.first?.id ?? ''}>
          {comparison.first === null ? (
            <p>{t(comparison.start.length > 0 ? 'picture.compare.onlyStart' : 'picture.compare.nothing')}</p>
          ) : (
            <Named label={t('picture.compare.first')} step={comparison.first} compared={compared} onStep={onStep} />
          )}
          {parts && parts !== comparison.first && <Named label={t('picture.compare.parts')} step={parts} compared={compared} onStep={onStep} />}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t px-3 py-2 text-label text-secondary">
        <Button aria-expanded={hasMore} onClick={() => setMore(!hasMore)}>{t('picture.compare.more')}</Button>
        <p>{t('runs.head.zone', { zone: times.timeZone })}</p>
      </div>
    </div>
  )
}

/** `Book the refund: Waits for finance lead`, `Book the refund: Done` */
function WayOf({ side, step, index }: { side: ComparedSide; step: ComparedStep; index: 0 | 1 }) {
  const { t } = useTexts()
  const own = step.steps[index]
  if (!own) return t('picture.compare.notThere')
  const standing = side.on.standing(own)
  return `${visible(step.title)}: ${standing.state === 'done' ? stateWord(t, 'done') : visible(lineOf(side.words, side.on, own, standing))}`
}

function Named({ label, step, compared, onStep }: { label: string; step: ComparedStep; compared: Compared; onStep(id: string): void }) {
  return (
    <p className="break-words">
      <span className="text-secondary">{label}</span>{' '}
      <button type="button" onClick={() => onStep(step.id)} className="font-medium underline underline-offset-2 pointer-coarse:min-h-11">
        <bdi>{visible(step.title)}</bdi>
      </button>{' '}
      · {differencesInWords(compared, step)}
    </p>
  )
}

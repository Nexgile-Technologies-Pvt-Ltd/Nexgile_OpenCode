/**
 * `runs/compare/<run>/<run>`: two runs beside each other (#2048). Above, what is different between them, and below, both on the picture of
 * their workflow, or as a list (`?show=list`), with the values of the step that is chosen.
 */
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { withLateTexts } from '../../i18n/index.ts'
import type { AreaOfMe, ConsolePageProps } from '../../pages/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { areaPath } from '../../state/address.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { KnownPart, Page, Waiting } from '../../ui/Page.tsx'
import { mayRepeat } from '../may-repeat.ts'
import { namesBeside } from '../name.ts'
import { BothPictures } from '../picture/BothPictures.tsx'
import { BothSides } from '../picture/BothSides.tsx'
import { BothSteps } from '../picture/BothSteps.tsx'
import { compareRuns, roundsOn } from '../picture/compare.ts'
import { CompareTable } from '../picture/CompareTable.tsx'
import { firstOfBoth, type RunSide, useComparedSide, useRunSide } from '../picture/use-side.ts'
import type { AgainCardProps } from '../repeat/AgainCard.tsx'
import type { Times } from '../times.ts'
import { useTimes } from './useTimes.ts'

type Run = Answer<'runs.get'>
const AGAIN = { path: 'runs/again-card', load: async () => (await withLateTexts(import('../repeat/AgainCard.tsx'), 'picture', 'repeat', 'runs.asker', 'runs.fact', 'runs.problem', 'runs.steps')).AgainCard }

export function ComparePage({ area, rest: [, first = '', second = ''] }: Pick<ConsolePageProps, 'area' | 'rest'>) {
  const { t } = useTexts()
  const { address } = useConsole()
  const [one, other] = [useRunSide(area.id, first), useRunSide(area.id, second)]
  const runs = one.run.data && other.run.data ? ([one.run.data, other.run.data] as const) : null
  const began = runs?.map(({ createdAt }) => createdAt).sort()
  const times = useTimes(began?.[0], began?.[1])
  const names = runs && namesBeside(runs, times)
  const isList = address.query().get('show') === 'list'
  const same = runs && (runs[0].package !== runs[1].package || runs[0].workflow !== runs[1].workflow ? 'workflows' : runs[0].release.version === runs[1].release.version ? 'same' : 'releases')
  const hasPicture = runs !== null && runs.every(({ door }) => door === null)
  return (
    <Page
      title={names ? t('picture.compare.title', { one: names[0], other: names[1] }) : t('runs.compare.title')}
      above={
        <p className="mb-2 text-label">
          <Link to={areaPath(area.id, 'runs')} className="underline underline-offset-2">
            {t('runs.compare.back')}
          </Link>
        </p>
      }
      actions={hasPicture && <Shown path={areaPath(area.id, 'runs', 'compare', first, second)} isList={isList} />}
    >
      {same && <p className="-mt-3 mb-4 text-label text-secondary sm:-mt-5">{t(`picture.compare.${same}`)}</p>}
      <KnownPart known={firstOfBoth(one.run, other.run)}>{runs && <Told area={area} sides={[one, other]} runs={runs} times={times} isList={isList} hasPicture={hasPicture} />}</KnownPart>
    </Page>
  )
}

/** Both runs in words and tables, or on the picture of their workflow. */
function Shown({ path, isList }: { path: string; isList: boolean }) {
  const { t } = useTexts()
  return (
    <nav aria-label={t('runs.show.how')} className="inline-flex overflow-hidden rounded-lg border border-control text-label">
      {([['runs.show.list', true], ['runs.show.picture', false]] as const).map(([name, one]) => (
        <Link key={name} to={one ? `${path}?show=list` : path} aria-current={isList === one ? 'true' : undefined} className={`inline-flex min-h-9 items-center px-3 pointer-coarse:min-h-11 ${isList === one ? 'bg-accent-tint font-semibold text-accent' : 'bg-paper hover:bg-fill-hover'}`}>
          {t(name)}
        </Link>
      ))}
    </nav>
  )
}

interface ToldProps {
  area: AreaOfMe
  sides: readonly [RunSide, RunSide]
  runs: readonly [Run, Run]
  times: Times
  isList: boolean
  hasPicture: boolean
}

/** What the runs are is known at once. What is different between their steps is known when both records are here. */
function Told({ area, sides, runs, times, isList, hasPicture }: ToldProps): ReactNode {
  const [one, other] = sides
  const failed = one.followed.error ?? other.followed.error
  const isRead = sides.every(({ followed }) => followed.isComplete && followed.events.length > 0)
  if (runs.some(({ recordDeleted }) => recordDeleted)) return <Alone area={area.id} runs={runs} times={times} text="picture.compare.noRecord" />
  if (!hasPicture) return <Alone area={area.id} runs={runs} times={times} text="picture.compare.door" />
  if (failed) return <ErrorNotice error={failed} />
  const workflows = [one.workflow.data, other.workflow.data] as const
  if (isRead && workflows[0] && workflows[1]) return <Compared area={area} sides={sides} runs={runs} workflows={[workflows[0], workflows[1]]} times={times} isList={isList} />
  return (
    <>
      <CompareTable area={area.id} runs={runs} times={times} />
      <div className="mt-4">
        <KnownPart known={firstOfBoth(one.workflow, other.workflow)} isSecond>
          <Waiting />
        </KnownPart>
      </div>
    </>
  )
}

function Alone({ area, runs, times, text }: Pick<ToldProps, 'runs' | 'times'> & { area: string; text: 'picture.compare.noRecord' | 'picture.compare.door' }) {
  const { t } = useTexts()
  return (
    <>
      <CompareTable area={area} runs={runs} times={times} />
      <div className="mt-4 max-w-3xl">
        <Notice>{t(text)}</Notice>
      </div>
    </>
  )
}

function Compared({ area, sides: [one, other], runs, workflows, times, isList }: Omit<ToldProps, 'hasPicture'> & { workflows: readonly [Answer<'runs.picture'>, Answer<'runs.picture'>] }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const names = namesBeside(runs, times)
  const [a, b] = [useComparedSide(area.id, runs[0], names[0], one.followed, workflows[0], times), useComparedSide(area.id, runs[1], names[1], other.followed, workflows[1], times)]
  const comparison = useMemo(() => compareRuns({ on: a.on, run: a.soFar }, { on: b.on, run: b.soFar }), [a.on, b.on, a.soFar, b.soFar])
  const compared = useMemo(() => ({ names: [a.name, b.name], releases: [a.release, b.release], words: [a.words, b.words] }) as const, [a.name, b.name, a.release, b.release, a.words, b.words])
  const { steps, first, parts, time } = comparison

  const [chosen, setChosen] = useState<{ step: string; rounds: ReadonlyMap<string, number> } | null>(() => {
    const query = address.query()
    const step = steps.find(({ id }) => id === query.get('step'))
    const rounds = new Map(query.getAll('round').flatMap((text) => {
      const [, id, number] = /^(.+)\.(\d{1,9})$/.exec(text) ?? []
      return steps.some((one) => one.id === id) ? [[id!, Number(number)] as const] : []
    }))
    return step || rounds.size > 0 ? { step: step?.id ?? '', rounds } : null
  })
  // what somebody wants to see first: where they part, or where the time went, or else where anything is different
  const toSee = parts ?? (time && Math.abs(time.ms) >= 1000 ? time.step : null) ?? first ?? steps[0]
  const open = steps.find(({ id }) => id === chosen?.step) ?? toSee
  const rounds = chosen?.rounds ?? new Map<string, number>()
  const choose = (step: string, at: ReadonlyMap<string, number> = rounds): void => setChosen({ step, rounds: at })
  useEffect(() => {
    const query = new URLSearchParams()
    if (isList) query.set('show', 'list')
    if (chosen && open) query.set('step', open.id)
    for (const [id, number] of chosen?.rounds ?? []) query.append('round', `${id}.${number}`)
    const path = areaPath(area.id, 'runs', 'compare', runs[0].id, runs[1].id) + (query.size > 0 ? `?${query.toString()}` : '')
    if (address.base + path !== location.pathname + location.search) address.go(path, { replace: true })
  }, [chosen, open?.id, isList])
  const both = { sides: [a, b] as const, comparison, compared, open: open?.id ?? null, rounds, onStep: choose }
  const isPart = runs.some(({ values }) => values !== 'shown')
  return (
    <>
      <CompareTable area={area.id} runs={runs} times={times} found={both} />
      {isPart && <p className="mt-3 text-label text-secondary">{t('picture.compare.hidden')}</p>}
      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,26rem)]">
        {isList ? <BothSteps {...both} /> : <BothPictures {...both} times={times} />}
        {open && (
          <div className="grid min-w-0 content-start gap-4">
            <BothSides area={area.id} {...both} step={open} />
            {mayRepeat(area) && <OpenPage<AgainCardProps> page={AGAIN} area={area.id} sides={both.sides} step={open} chosen={[roundsOn(both.sides[0], rounds), roundsOn(both.sides[1], rounds)]} />}
          </div>
        )}
      </div>
    </>
  )
}

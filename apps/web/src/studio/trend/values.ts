/** What the chart of a project's test reports draws, without React (QUA-6): its points, its lines, their scale, and which names fit. */
import type { StudioTrendReport } from '@nexgile/platform-client'

/** What one looks at. Each has a scale of its own, so one stands in the chart at a time. */
export const MEASURES = ['right', 'judges', 'cost', 'time'] as const
export type Measure = (typeof MEASURES)[number]
/** So many versions at most. Null: all. */
export const SPANS = [12, 50, null] as const
export type Span = (typeof SPANS)[number]

/** Judges that can stand in the chart, each with a look of its own, and those that do at first. The table has all of them. */
export const DRAWN_JUDGES = 6
export const FIRST_JUDGES = 3

export interface TrendLine {
  key: string
  /** Null: there is one line, and the heading of the chart names it. */
  title: string | null
  /** One for each point. Null: a gap. */
  values: Array<number | null>
}

/** The report that counts of each version that has one, the first version first. */
export const pointsOf = (reports: readonly StudioTrendReport[], span: Span): StudioTrendReport[] => {
  const all = reports.filter(({ counts }) => counts)
  return (span === null ? all : all.slice(0, span)).reverse()
}

export const percentOf = (part: number, all: number): number | null => (all === 0 ? null : (part / all) * 100)

type Judged = NonNullable<StudioTrendReport['read']>['numbers']['judges'][number]
/** The same judge over its versions: by its file, or by its title when it stands in a test. */
export const keyOfJudge = ({ file, title }: Pick<Judged, 'file' | 'title'>): string => (file === null ? `title ${title}` : `file ${file}`)
/** Its average on its own scale, as percent of that scale: judges with other scales then fit in one chart. */
export const percentOfScale = ({ average, least, most }: Pick<Judged, 'average' | 'least' | 'most'>): number | null => (average === null || most === least ? null : ((average - least) / (most - least)) * 100)

/** The judges of these reports by their key, those of the newest report first. The title is the newest one. */
export function judgesOf(points: readonly StudioTrendReport[]): Array<{ key: string; title: string }> {
  const judges = new Map<string, string>()
  for (const { read } of points.toReversed()) for (const judge of read?.numbers.judges ?? []) if (!judges.has(keyOfJudge(judge))) judges.set(keyOfJudge(judge), judge.title)
  return [...judges].map(([key, title]) => ({ key, title }))
}

export function linesOf(points: readonly StudioTrendReport[], measure: Measure, shown: readonly string[] = []): TrendLine[] {
  const one = (value: (numbers: NonNullable<StudioTrendReport['read']>['numbers']) => number | null): TrendLine[] => [{ key: measure, title: null, values: points.map(({ read }) => (read ? value(read.numbers) : null)) }]
  switch (measure) {
    case 'right': return one(({ right, tests }) => percentOf(right, tests))
    case 'cost': return one(({ costUsd }) => costUsd)
    case 'time': return one(({ ms }) => (ms === null ? null : ms / 1000))
    case 'judges': return judgesOf(points).filter(({ key }) => shown.includes(key)).map(({ key, title }) => ({
      key, title,
      values: points.map(({ read }) => {
        const judge = read?.numbers.judges.find((of) => keyOfJudge(of) === key)
        return judge ? percentOfScale(judge) : null
      }),
    }))
  }
}

export interface Scale { from: number; to: number; ticks: number[] }

/** Percent ends at 100 and begins at a round number below the lowest value, so that a small fall can be seen. An amount begins at 0. */
export function scaleOf(lines: readonly TrendLine[], measure: Measure): Scale {
  const values = lines.flatMap((line) => line.values).filter((value) => value !== null)
  if (measure === 'right' || measure === 'judges') {
    const lowest = Math.min(100, ...values)
    const step = lowest >= 80 ? 10 : lowest >= 50 ? 25 : 50
    const from = Math.max(0, Math.min(80, Math.floor(lowest / step) * step))
    return { from, to: 100, ticks: ticksOf(from, 100, step) }
  }
  const highest = Math.max(0, ...values)
  if (highest === 0) return { from: 0, to: 1, ticks: [0, 1] }
  // three or four lines, at 1, 2, 2.5 or 5 times a power of ten
  const rough = highest / 3
  const power = 10 ** Math.floor(Math.log10(rough))
  const step = [1, 2, 2.5, 5, 10].map((times) => times * power).find((size) => size >= rough)!
  const to = step * Math.ceil(highest / step - 1e-9)
  return { from: 0, to, ticks: ticksOf(0, to, step) }
}
const ticksOf = (from: number, to: number, step: number): number[] => Array.from({ length: Math.round((to - from) / step) + 1 }, (_, index) => Number((from + index * step).toPrecision(12)))

/** Which of the names have room, the last one first: those before it only where they do not touch it. `room`: the width of each. */
export function namesThatFit(places: ReadonlyArray<{ at: number; room: number }>): Set<number> {
  const fit = new Set<number>()
  let end = Infinity
  for (let index = places.length - 1; index >= 0; index--) {
    const { at, room } = places[index]!
    if (at + room / 2 > end) continue
    fit.add(index)
    end = at - room / 2
  }
  return fit
}

/** A line in pieces: whole where it goes from a version to the next one, broken off at a gap, and dashed where other tests ran than before. */
export function piecesOf(values: ReadonlyArray<number | null>, isDashed: (index: number) => boolean): Array<{ from: number; to: number; dashed: boolean }> {
  const pieces: Array<{ from: number; to: number; dashed: boolean }> = []
  for (let index = 1; index < values.length; index++) {
    if (values[index] === null || values[index - 1] === null) continue
    const dashed = isDashed(index)
    const last = pieces.at(-1)
    if (last && last.to === index - 1 && last.dashed === dashed) last.to = index
    else pieces.push({ from: index - 1, to: index, dashed })
  }
  return pieces
}

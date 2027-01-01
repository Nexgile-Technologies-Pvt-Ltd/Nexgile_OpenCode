/**
 * What a row of the table in `specs-screen-measures.e2e.ts` says about a page, and what is wrong with one that was measured
 * (UIK-5, plan #1848). Plain module: `../../support/__tests__/screen-rows.test.ts` checks it.
 */
import type { BigProject } from './big-project.ts'

export const SIZES = { wide: { width: 1440, height: 900 }, laptop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } } as const
export type Size = keyof typeof SIZES

/** Where the content starts, in pixels, and how many controls stand above it. */
export type Numbers = readonly [first: number, controls: number]

/** What every page has to reach, at each size. */
export const TARGET: Numbers = [160, 15]

/** What a rebuilt page keeps: the start of its content, the controls above it, the rows of its list, the controls in the window. */
export type Reached = 'first' | 'controls' | 'rows' | 'shown'

export interface Row {
  /** The address under the project's. */
  path: string | ((shop: BigProject) => string)
  /** The part that people open the page for. */
  content: string
  /** What it had on 28 December 2026. A size that is missing is not measured. */
  today: Partial<Record<Size, Numbers>>
  /** Only where `TARGET` does not fit, with the reason beside it: for every size, or for those named. */
  target?: Numbers | Partial<Record<Size, Numbers>>
  reached?: readonly Reached[]
  /** The agent's panel is open beside the page. */
  agent?: true
  /** Arrives by the live connection, after the page: waited for. */
  live?: string
  /** One of the 22 places: how many presses lead there from the project's home, and how many may. */
  presses?: { today: number; target: number }
  /** A list, at 1440×900: how many rows stand whole in the window, and how many controls. */
  list?: { row: string; today: { rows: number; shown: number }; target: { rows?: number; shown?: number } }
  /** What the page keeps where `specs.full_depth` is on and the plan "Specs in full depth" (#2219) made another page of it, with the reason beside it. */
  depth?: { target: Partial<Record<Size, Numbers>> }
}

/**
 * EAS-5: the search that finds everything stands in the header of each page, where `specs.full_depth` is on. It took the place of a search in the
 * tree of the documents and of a page of its own, and it is one control more above the content of every page.
 */
const SEARCH_IN_HEADER = 1

/** The row of a page where `specs.full_depth` is on. */
export function rowInDepth(row: Row): Row {
  const more = ([first, controls]: Numbers): Numbers => [first, controls + SEARCH_IN_HEADER]
  const each = (numbers: (size: Size) => Numbers | undefined) => Object.fromEntries((Object.keys(SIZES) as Size[]).flatMap(size => { const n = numbers(size); return n ? [[size, n]] : [] }))
  return {
    ...row,
    today: each(size => row.today[size] && more(row.today[size])),
    target: each(size => row.depth?.target[size] ?? more(targetOf(row, size))),
    ...(row.list && { list: { ...row.list, today: { ...row.list.today, shown: row.list.today.shown + SEARCH_IN_HEADER }, target: { ...row.list.target, ...(row.list.target.shown !== undefined && { shown: row.list.target.shown + SEARCH_IN_HEADER }) } } }),
  }
}

export interface Measured {
  page: string
  size: Size
  first: number
  /** What the first line says. */
  line: string
  controls: string[]
  wide: string[]
  rows?: number
  shown?: number
}

/** Chromium draws a line a pixel higher on one machine than on another. */
const ROUNDING_PX = 1

const targetOf = ({ target }: Row, size: Size): Numbers => (target === undefined ? TARGET : 'length' in target ? target : (target[size] ?? TARGET))

/** The pages of a run, in the order of the table: all, or those that `asked` names (`spec, feature`). */
export function pagesOfRun(all: readonly string[], asked: string | undefined): string[] {
  const names = (asked ?? '').split(',').map(name => name.trim()).filter(name => name !== '')
  const unknown = names.filter(name => !all.includes(name))
  if (unknown.length > 0) throw new Error(`No page is called ${unknown.join(' or ')}. There are: ${all.join(', ')}`)
  return names.length === 0 ? [...all] : all.filter(name => names.includes(name))
}

/** What is wrong with a page, one sentence each; none when it keeps to its numbers. */
export function problemsOf(row: Row, measured: Measured): string[] {
  const where = `${measured.page}, ${SIZES[measured.size].width}×${SIZES[measured.size].height}`
  const [mostPixels, mostControls] = row.today[measured.size]!
  const [targetPixels, targetControls] = targetOf(row, measured.size)
  const has = (what: Reached) => row.reached?.includes(what) ?? false
  const pixels = has('first') ? targetPixels : mostPixels
  const controls = has('controls') ? targetControls : mostControls
  const problems: string[] = []
  if (measured.first > pixels + ROUNDING_PX) problems.push(`${where}: "${measured.line}" starts ${measured.first} px down, at most ${pixels}`)
  if (measured.controls.length > controls) problems.push(`${where}: ${measured.controls.length} controls above "${measured.line}", at most ${controls}:\n    ${measured.controls.join('\n    ')}`)
  if (measured.wide.length > 0) problems.push(`${where}: wider than the window: ${measured.wide.join('; ')}`)
  if (row.list && measured.rows !== undefined && measured.shown !== undefined) {
    const rows = (has('rows') ? row.list.target.rows : undefined) ?? row.list.today.rows
    const shown = (has('shown') ? row.list.target.shown : undefined) ?? row.list.today.shown
    if (measured.rows < rows) problems.push(`${where}: ${measured.rows} rows of the list in the window, at least ${rows}`)
    if (measured.shown > shown) problems.push(`${where}: ${measured.shown} controls in the window, at most ${shown}`)
  }
  return problems
}

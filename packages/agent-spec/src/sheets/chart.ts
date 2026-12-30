/**
 * A chart as lines, areas and words with their places. The page draws them with the colours of its theme, and ./svg.ts as a picture that can be saved. The
 * numbers behind the places are those of the table under the chart: nothing is worked out here but where something stands.
 */
import { type Cell, type Chart, isAmountColumn, linesOf, type Shade, SHEET_COLOURS, SHEET_LIMITS, type SheetColour, type SheetColumn, type SheetData } from './contents.ts'
import { isOfTime } from './data.ts'

export type Paint = SheetColour | 'grid' | 'axis' | 'words' | 'pale' | 'ground' | 'number'
export type Mark =
  | { kind: 'box'; x: number; y: number; width: number; height: number; paint: Paint; shade?: Shade; /** The place along the axis and the line of the chart. */ of?: [place: number, line: number] }
  | { kind: 'path'; d: string; paint: Paint; shade?: Shade; /** An area, or a line of this width. */ as: 'fill' | number; isPale?: boolean; isDashed?: boolean; of?: [place: number, line: number] }
  | { kind: 'dot'; x: number; y: number; radius: number; paint: Paint; shade?: Shade; of?: [place: number, line: number] }
  | { kind: 'words'; x: number; y: number; text: string; paint: Paint; size: number; at: 'start' | 'middle' | 'end' }

export interface ChartLine { title: string; unit: string | null; colour: SheetColour; shade?: Shade; cells: Cell[] }
export interface Drawing {
  width: number
  height: number
  marks: Mark[]
  lines: ChartLine[]
  /** What stands along the axis, and where: for the pointer, and for the arrow keys. */
  places: Array<{ label: string; from: number; to: number; cells: Cell[] }>
  /** The unit that all lines have. Null: they have several, or none. */
  unit: string | null
  /** Along which way the places lie. `round`: a pie has none. */
  way: 'across' | 'down' | 'round'
}
export type Drawn = { ok: true; drawing: Drawing } | { ok: false; why: 'no_numbers' | 'nothing_there' | 'below_zero' | 'no_axis' | 'other_units' }

/** How the words of a cell are written: the page knows the language. */
export interface ChartWords {
  cell(cell: Cell, column: Pick<SheetColumn, 'kind' | 'unit'>, isShort: boolean): string
  /** `12K` on an axis. */
  tick(value: number, isLarge: boolean): string
  rest: string
}
export interface DrawOptions { width: number; height: number; words: ChartWords }

const LETTER = 6.6
const SMALL = 12
const TOP = 14
const UNDER = 26
/** A piece of a pie that nobody sees any more goes into the rest. */
const MOST_PIECES = 11
/** Dots at a line, when there is room for them. */
const DOTS_FROM = 14
const widthOf = (text: string, size = SMALL): number => [...text].reduce((sum, letter) => sum + (letter.charCodeAt(0) > 0x2e80 ? 1.8 : 1), 0) * LETTER * (size / SMALL)
const shortened = (text: string, room: number): string => {
  if (widthOf(text) <= room) return text
  const letters = [...text]
  while (letters.length > 1 && widthOf(`${letters.join('')}…`) > room) letters.pop()
  return `${letters.join('').trimEnd()}…`
}
const at = (value: number): number => Math.round(value * 100) / 100

/** Where the lines of an axis stand: around these numbers, and always with zero. */
export function ticksOf(min: number, max: number, target = 5): number[] {
  const [low, high] = [Math.min(0, min), Math.max(0, max)]
  if (low === high) return [0, 1]
  const raw = (high - low) / target
  const power = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((nice) => nice * power).find((nice) => nice >= raw * 0.999)!
  const ticks: number[] = []
  for (let index = Math.floor(low / step + 1e-9); ticks.length < 60; index++) {
    ticks.push(Number((index * step).toPrecision(12)))
    if (index * step >= high - step * 1e-9) break
  }
  return ticks
}

interface Taken { along: number | null; lines: ChartLine[]; rows: Cell[][] }
export function linesOfChart(data: SheetData, chart: Chart): Taken {
  const { rows } = linesOf(data)
  const { columns } = data
  const named = chart.along === undefined ? -1 : columns.findIndex(({ title }) => title === chart.along)
  const first = columns.findIndex((column) => !isAmountColumn(column))
  // a chart of points goes along a number, and a table of numbers alone along its first one
  const along = named >= 0 ? named : first >= 0 ? first : columns.length > 1 ? 0 : null
  const wanted = chart.show?.map((title) => columns.findIndex((column) => column.title === title)).filter((one) => one >= 0) ?? columns.flatMap((column, one) => (isAmountColumn(column) && one !== along ? [one] : []))
  const shown = wanted.filter((one) => isAmountColumn(columns[one]!)).slice(0, SHEET_LIMITS.lines)
  const colours = paintsOf(shown.map((one) => columns[one]!.title), chart)
  return { along, rows, lines: shown.map((one, at) => ({ title: columns[one]!.title, unit: columns[one]!.unit ?? null, ...colours[at]!, cells: rows.map((row) => row[one] ?? null) })) }
}

/** The first with a colour has all of it, the next two their shades, and then it begins again. */
const shadeAfter = (before: number): { shade?: Shade } => (before % 3 === 0 ? {} : { shade: (before % 3) as Shade })
/** The colour of each name: the one that was chosen for it, or the next one that was chosen for none. "Make the bars blue" means all of them, and they stay apart by their shade. */
function paintsOf(names: readonly string[], { colours }: Chart): Array<{ colour: SheetColour; shade?: Shade }> {
  const chosen = new Set(Object.values(colours ?? {}))
  const free = [...SHEET_COLOURS.filter((colour) => !chosen.has(colour)), ...SHEET_COLOURS]
  let next = 0
  const used = new Map<SheetColour, number>()
  return names.map((name) => {
    const colour = colours && Object.hasOwn(colours, name) ? colours[name]! : free[next++ % free.length]!
    const before = used.get(colour) ?? 0
    used.set(colour, before + 1)
    return { colour, ...shadeAfter(before) }
  })
}

/** Which colour each line has, by the title of its column, and in a pie each piece, by what stands in the table. */
export function coloursOf(data: SheetData, chart: Chart): Record<string, SheetColour> {
  const { along, lines, rows } = linesOfChart(data, chart)
  const names = chart.form === 'pie' ? piecesOf(lines[0]?.cells ?? [], (line) => keyOf(rows, along, line)).parts.map(({ key }) => key) : lines.map(({ title }) => title)
  const paints = chart.form === 'pie' ? paintsOf(names, chart) : lines
  return Object.fromEntries(names.map((name, at) => [name, paints[at]!.colour]))
}
const keyOf = (rows: readonly Cell[][], along: number | null, line: number): string => (along === null ? String(line + 1) : rows[line]![along] ?? '')

const numberOf = (cell: Cell): number | null => (cell === null ? null : Number(cell))

export function drawChart(data: SheetData, chart: Chart, { width, height, words }: DrawOptions): Drawn {
  if (data.rows.length === 0) return { ok: false, why: 'nothing_there' }
  const { along, lines, rows } = linesOfChart(data, chart)
  if (lines.length === 0) return { ok: false, why: 'no_numbers' }
  if (lines.every(({ cells }) => cells.every((cell) => cell === null))) return { ok: false, why: 'nothing_there' }
  const units = new Set(lines.map(({ unit }) => unit))
  const column = along === null ? null : data.columns[along]!
  const label = (line: number, isShort: boolean): string => (column === null ? String(line + 1) : words.cell(rows[line]![along!]!, column, isShort))
  const base = { width, height, lines, unit: units.size === 1 ? lines[0]!.unit : null }
  if (chart.form === 'points') return points(data, along, { base, lines, words, rows, label })
  if (chart.form === 'pie') return pie(base, lines[0]!, { names: rows.map((_, line) => label(line, false)), keys: rows.map((_, line) => keyOf(rows, along, line)), chart, words })
  const isStacked = (chart.isStacked ?? false) && lines.length > 1
  // what is put on top of each other has to be of one kind
  if (isStacked && units.size > 1) return { ok: false, why: 'other_units' }
  const values = lines.map(({ cells }) => cells.map(numberOf))
  const edges = isStacked ? rows.flatMap((_, line) => { const all = values.map((one) => one[line] ?? 0); return [all.filter((one) => one > 0).reduce((a, b) => a + b, 0), all.filter((one) => one < 0).reduce((a, b) => a + b, 0)] }) : values.flat().filter((one) => one !== null)
  const [low, high] = [Math.min(...edges, 0), Math.max(...edges, 0)]
  if (![low, high].every(Number.isFinite)) return { ok: false, why: 'no_numbers' }
  const made: Made = { base, lines, values, isStacked, words, chart, low, high, label, unit: lines[0]!.unit }
  return { ok: true, drawing: chart.form === 'bars' ? bars(made) : upright(made, chart.form, column !== null && isOfTime(column)) }
}

interface Made {
  base: Omit<Drawing, 'marks' | 'places' | 'way'>
  lines: ChartLine[]
  values: Array<Array<number | null>>
  isStacked: boolean
  words: ChartWords
  chart: Chart
  low: number
  high: number
  label: (line: number, isShort: boolean) => string
  unit: string | null
}

/** Columns, lines and areas: the places lie beside each other. */
function upright({ base, lines, values, isStacked, words, chart, low, high, label, unit }: Made, form: 'columns' | 'line' | 'area', isTime: boolean): Drawing {
  const { width, height } = base
  const count = values[0]!.length
  const ticks = ticksOf(low, high, Math.max(2, Math.round((height - TOP - UNDER) / 52)))
  const [bottom, top] = [ticks[0]!, ticks.at(-1)!]
  const isLarge = Math.max(Math.abs(bottom), Math.abs(top)) >= 100_000
  const texts = ticks.map((tick) => words.tick(tick, isLarge))
  const left = Math.ceil(Math.max(...texts.map((text) => widthOf(text)))) + 12
  const y = (value: number): number => at(TOP + ((top - value) / (top - bottom)) * (height - TOP - UNDER))
  const slot = (width - left) / count
  const x = (place: number): number => at(left + slot * (place + 0.5))
  const marks: Mark[] = ticks.flatMap((tick, one): Mark[] => [
    { kind: 'path', d: `M${left} ${y(tick)}H${width}`, paint: tick === 0 ? 'axis' : 'grid', as: 1 },
    { kind: 'words', x: left - 8, y: y(tick) + 4, text: texts[one]!, paint: 'pale', size: SMALL, at: 'end' },
  ])

  const shorts = Array.from({ length: count }, (_, place) => label(place, true))
  const longest = Math.max(...shorts.map((text) => widthOf(text)))
  // names that do not fit are cut when there are few places, and left out when there are many
  const every = longest + 10 <= slot || (!isTime && slot >= 44) ? 1 : Math.max(1, Math.ceil((Math.min(longest, 120) + 10) / slot))
  for (let place = 0; place < count; place += every) {
    const room = slot * every - 6
    marks.push({ kind: 'words', x: Math.min(Math.max(x(place), left + Math.min(widthOf(shorts[place]!), room) / 2 - slot / 2), width - Math.min(widthOf(shorts[place]!), room) / 2), y: height - 8, text: shortened(shorts[place]!, room), paint: 'pale', size: SMALL, at: 'middle' })
  }

  const column = { kind: 'number' as const, ...(unit !== null && { unit }) }
  if (form === 'columns') {
    const across = isStacked ? 1 : lines.length
    const inside = Math.min(slot * 0.8, across * 48)
    const thick = inside / across
    const gap = thick > 6 ? 1.5 : 0
    for (let place = 0; place < count; place++) {
      let [above, below] = [0, 0]
      for (const [one, { colour, shade, cells }] of lines.entries()) {
        const value = values[one]![place]!
        if (value === null) continue
        const from = isStacked ? (value >= 0 ? above : below) : 0
        if (value >= 0) above = from + value
        else below = from + value
        const [a, b] = [y(from), y(from + value)]
        const start = left + slot * place + (slot - inside) / 2 + (isStacked ? 0 : thick * one)
        marks.push({ kind: 'box', x: at(start + gap / 2), y: Math.min(a, b), width: at(Math.max(thick - gap, 0.5)), height: at(Math.max(Math.abs(a - b), value === 0 ? 0 : 0.75)), paint: colour, ...(shade && { shade }), of: [place, one] })
        const text = words.cell(cells[place]!, column, true)
        if (chart.withNumbers && !isStacked && widthOf(text) <= Math.max(thick, slot / across) + 4) marks.push({ kind: 'words', x: at(start + thick / 2), y: value >= 0 ? b - 4 : b + 13, text, paint: 'number', size: SMALL, at: 'middle' })
      }
    }
  } else {
    const sums = Array.from({ length: count }, () => 0)
    const areas: Mark[] = []
    const drawn: Mark[] = []
    for (const [one, { colour, shade, cells }] of lines.entries()) {
      const before = [...sums]
      const heights = values[one]!.map((value, place) => (value === null ? null : isStacked ? (sums[place]! += value) : value))
      // a missing value is a gap, and no way to zero
      for (const run of runsOf(heights)) {
        const line = run.map(([place, value], index) => `${index === 0 ? 'M' : 'L'}${x(place)} ${y(value)}`).join('')
        if (form === 'area') areas.push({ kind: 'path', d: `${line}${run.toReversed().map(([place]) => `L${x(place)} ${y(isStacked ? before[place]! : 0)}`).join('')}Z`, paint: colour, ...(shade && { shade }), as: 'fill', isPale: !isStacked })
        if (run.length > 1) drawn.push({ kind: 'path', d: line, paint: colour, ...(shade && { shade }), as: 2 })
        for (const [place, value] of run) {
          if (run.length === 1 || slot >= DOTS_FROM) drawn.push({ kind: 'dot', x: x(place), y: y(value), radius: 3, paint: colour, ...(shade && { shade }), of: [place, one] })
          const text = words.cell(cells[place]!, column, true)
          if (chart.withNumbers && widthOf(text) <= slot) drawn.push({ kind: 'words', x: x(place), y: y(value) - 8, text, paint: 'number', size: SMALL, at: 'middle' })
        }
      }
    }
    // a stacked area lies under the ones below it, so that each one can be seen
    marks.push(...(isStacked ? areas.toReversed() : areas), ...drawn)
  }
  return { ...base, marks, way: 'across', places: Array.from({ length: count }, (_, place) => ({ label: label(place, false), from: at(left + slot * place), to: at(left + slot * (place + 1)), cells: lines.map(({ cells }) => cells[place]!) })) }
}

/** The parts of a line without a gap. */
function runsOf(values: ReadonlyArray<number | null>): Array<Array<[place: number, value: number]>> {
  const runs: Array<Array<[number, number]>> = []
  let isOpen = false
  for (const [place, value] of values.entries()) {
    if (value === null) { isOpen = false; continue }
    if (isOpen) runs.at(-1)!.push([place, value])
    else runs.push([[place, value]])
    isOpen = true
  }
  return runs
}

const BAR = 22
/** One bar under the other, with its whole name beside it. The picture is as high as it has to be. */
function bars({ base, lines, values, isStacked, words, chart, low, high, label, unit }: Made): Drawing {
  const { width } = base
  const count = values[0]!.length
  const across = isStacked ? 1 : lines.length
  const slot = Math.max(across * BAR, BAR) + 10
  const height = TOP + slot * count + UNDER
  const names = Array.from({ length: count }, (_, place) => label(place, false))
  const left = Math.min(Math.max(...names.map((name) => widthOf(name))) + 12, width * 0.38)
  const column = { kind: 'number' as const, ...(unit !== null && { unit }) }
  const right = chart.withNumbers && !isStacked ? Math.max(...lines.flatMap(({ cells }) => cells.map((cell) => widthOf(words.cell(cell, column, true))))) + 8 : 12
  const ticks = ticksOf(low, high, Math.max(2, Math.round((width - left - right) / 90)))
  const [from, to] = [ticks[0]!, ticks.at(-1)!]
  const isLarge = Math.max(Math.abs(from), Math.abs(to)) >= 100_000
  const x = (value: number): number => at(left + ((value - from) / (to - from)) * (width - left - right))
  const marks: Mark[] = ticks.flatMap((tick): Mark[] => [
    { kind: 'path', d: `M${x(tick)} ${TOP - 6}V${height - UNDER}`, paint: tick === 0 ? 'axis' : 'grid', as: 1 },
    { kind: 'words', x: x(tick), y: height - 8, text: words.tick(tick, isLarge), paint: 'pale', size: SMALL, at: 'middle' },
  ])
  for (let place = 0; place < count; place++) {
    const start = TOP + slot * place
    marks.push({ kind: 'words', x: left - 10, y: at(start + (slot - 10) / 2 + 4), text: shortened(names[place]!, left - 12), paint: 'words', size: SMALL, at: 'end' })
    let [above, below] = [0, 0]
    for (const [one, { colour, shade, cells }] of lines.entries()) {
      const value = values[one]![place]!
      if (value === null) continue
      const begin = isStacked ? (value >= 0 ? above : below) : 0
      if (value >= 0) above = begin + value
      else below = begin + value
      const [a, b] = [x(begin), x(begin + value)]
      const top = start + (isStacked ? 0 : one * BAR)
      marks.push({ kind: 'box', x: Math.min(a, b), y: at(top + 1), width: at(Math.max(Math.abs(a - b), value === 0 ? 0 : 0.75)), height: BAR - 2, paint: colour, ...(shade && { shade }), of: [place, one] })
      if (chart.withNumbers && !isStacked) marks.push({ kind: 'words', x: Math.max(a, b) + 6, y: at(top + BAR / 2 + 4), text: words.cell(cells[place]!, column, true), paint: 'number', size: SMALL, at: 'start' })
    }
  }
  return { ...base, height, marks, way: 'down', places: names.map((name, place) => ({ label: name, from: at(TOP + slot * place - 5), to: at(TOP + slot * (place + 1) - 5), cells: lines.map(({ cells }) => cells[place]!) })) }
}

interface Piece { places: number[]; value: number; key: string }
/** The pieces that are drawn by themselves, the largest first, and how much the small ones are together. */
function piecesOf(cells: readonly Cell[], key: (line: number) => string): { parts: Piece[]; rest: Omit<Piece, 'key'> | null } {
  const parts = cells.map(numberOf).flatMap((value, place) => (value === null || value === 0 ? [] : [{ places: [place], value, key: key(place) }])).sort((a, b) => b.value - a.value)
  if (parts.length <= MOST_PIECES + 1) return { parts, rest: null }
  const small = parts.slice(MOST_PIECES)
  return { parts: parts.slice(0, MOST_PIECES), rest: { places: small.flatMap(({ places }) => places), value: small.reduce((sum, { value }) => sum + value, 0) } }
}

/** Parts of a whole. Small ones go together, and something below zero is no part. */
function pie(base: Omit<Drawing, 'marks' | 'places' | 'way'>, line: ChartLine, { names, keys, chart, words }: { names: readonly string[]; keys: readonly string[]; chart: Chart; words: ChartWords }): Drawn {
  const values = line.cells.map(numberOf)
  if (values.some((value) => value !== null && value < 0)) return { ok: false, why: 'below_zero' }
  const sum = values.reduce<number>((all, value) => all + (value ?? 0), 0)
  if (!(sum > 0) || !Number.isFinite(sum)) return { ok: false, why: 'nothing_there' }
  const { parts, rest } = piecesOf(line.cells, (place) => keys[place]!)
  const paints = paintsOf(parts.map(({ key }) => key), chart)
  const shown: Array<{ places: number[]; value: number; name: string; colour: SheetColour; shade?: Shade }> = [...parts.map(({ value, places }, one) => ({ places, value, name: names[places[0]!]!, ...paints[one]! })), ...(rest ? [{ ...rest, name: words.rest, colour: 'grey' as const, ...shadeAfter(paints.filter(({ colour }) => colour === 'grey').length) }] : [])]
  const { width, height } = base
  const isNarrow = width < 440
  const radius = Math.min((isNarrow ? width : width * 0.5) / 2, 150, (height - 20) / 2) - 4
  const [middle, centre] = [isNarrow ? width / 2 : radius + 12, radius + 14]
  const rowsTop = isNarrow ? radius * 2 + 40 : Math.max(18, centre - (shown.length * 22) / 2 + 12)
  const start = isNarrow ? 4 : radius * 2 + 44
  const marks: Mark[] = []
  let turned = 0
  const point = (share: number): string => `${at(middle + radius * Math.sin(share * 2 * Math.PI))} ${at(centre - radius * Math.cos(share * 2 * Math.PI))}`
  for (const [one, { value, name, colour, shade }] of shown.entries()) {
    const share = value / sum
    marks.push({ kind: 'path', d: share > 0.99999 ? `M${middle} ${at(centre - radius)}A${radius} ${radius} 0 1 1 ${at(middle - 0.01)} ${at(centre - radius)}Z` : `M${middle} ${centre}L${point(turned)}A${radius} ${radius} 0 ${share > 0.5 ? 1 : 0} 1 ${point(turned + share)}Z`, paint: colour, ...(shade && { shade }), as: 'fill', of: [shown[one]!.places[0]!, 0] })
    turned += share
    const y = rowsTop + one * 22
    const amount = `${percentOf(share)} %`
    marks.push({ kind: 'box', x: start, y: y - 9, width: 10, height: 10, paint: colour, ...(shade && { shade }) })
    marks.push({ kind: 'words', x: start + 18, y, text: shortened(name, width - start - 24 - widthOf(amount) - 8), paint: 'words', size: SMALL, at: 'start' })
    marks.push({ kind: 'words', x: width - 4, y, text: amount, paint: 'number', size: SMALL, at: 'end' })
  }
  // a thin line between the pieces, for whoever does not tell two colours apart
  let line2 = 0
  if (shown.length > 1) for (const { value } of shown) { marks.push({ kind: 'path', d: `M${middle} ${centre}L${point(line2)}`, paint: 'ground', as: 1.5 }); line2 += value / sum }
  return { ok: true, drawing: { ...base, height: Math.max(centre + radius + 14, rowsTop + shown.length * 22), marks, way: 'round', places: names.map((name, place) => ({ label: name, from: 0, to: 0, cells: [line.cells[place]!] })) } }
}
const percentOf = (share: number): string => { const percent = share * 100; return percent < 0.1 ? '< 0.1' : String(Number(percent.toFixed(percent < 10 ? 1 : 0))) }

/** Each line of the table is a point: two numbers, one to the right and one up. */
function points(data: SheetData, along: number | null, { base, lines, words, rows, label }: Pick<Made, 'base' | 'lines' | 'words' | 'label'> & { rows: Cell[][] }): Drawn {
  const amounts = data.columns.flatMap((column, one) => (isAmountColumn(column) ? [one] : []))
  const right = along !== null && isAmountColumn(data.columns[along]!) ? along : amounts.find((one) => data.columns[one]!.title !== lines.at(-1)!.title)
  if (right === undefined) return { ok: false, why: 'no_axis' }
  const [across, shown] = [data.columns[right]!, lines.filter(({ title }) => title !== data.columns[right]!.title)]
  const xs = rows.map((row) => numberOf(row[right]!))
  const ys = shown.map(({ cells }) => cells.map(numberOf))
  const [allX, allY] = [xs.filter((one) => one !== null), ys.flat().filter((one) => one !== null)]
  if (allX.length === 0 || allY.length === 0) return { ok: false, why: 'nothing_there' }
  const { width, height } = base
  const [ticksX, ticksY] = [ticksOf(Math.min(...allX), Math.max(...allX), Math.max(2, Math.round(width / 110))), ticksOf(Math.min(...allY), Math.max(...allY), Math.max(2, Math.round((height - 60) / 52)))]
  const isLarge = (ticks: readonly number[]): boolean => Math.max(...ticks.map(Math.abs)) >= 100_000
  const texts = ticksY.map((tick) => words.tick(tick, isLarge(ticksY)))
  const [left, under] = [Math.ceil(Math.max(...texts.map((text) => widthOf(text)))) + 12, UNDER + 16]
  const x = (value: number): number => at(left + ((value - ticksX[0]!) / (ticksX.at(-1)! - ticksX[0]!)) * (width - left - 14))
  const y = (value: number): number => at(TOP + ((ticksY.at(-1)! - value) / (ticksY.at(-1)! - ticksY[0]!)) * (height - TOP - under))
  const marks: Mark[] = [
    ...ticksY.flatMap((tick, one): Mark[] => [{ kind: 'path', d: `M${left} ${y(tick)}H${width}`, paint: tick === 0 ? 'axis' : 'grid', as: 1 }, { kind: 'words', x: left - 8, y: y(tick) + 4, text: texts[one]!, paint: 'pale', size: SMALL, at: 'end' }]),
    ...ticksX.map((tick): Mark => ({ kind: 'words', x: x(tick), y: height - under + 18, text: words.tick(tick, isLarge(ticksX)), paint: 'pale', size: SMALL, at: 'middle' })),
    { kind: 'words', x: (left + width) / 2, y: height - 6, text: shortened(across.unit === undefined ? across.title : `${across.title} (${across.unit})`, width - left), paint: 'words', size: SMALL, at: 'middle' },
  ]
  for (const [one, { colour, shade }] of shown.entries()) for (const [place, value] of ys[one]!.entries()) if (value !== null && xs[place] !== null) marks.push({ kind: 'dot', x: x(xs[place]!), y: y(value), radius: rows.length > 300 ? 2.5 : 4, paint: colour, ...(shade && { shade }), of: [place, one] })
  const places = rows.map((row, place) => {
    const name = along !== null && along !== right ? `${label(place, false)}, ` : ''
    const [here, near] = [xs[place], rows.length > 300 ? 3 : 6]
    return { label: `${name}${across.title} ${words.cell(row[right]!, across, false)}`, from: here === null ? -1 : x(here!) - near, to: here === null ? -1 : x(here!) + near, cells: shown.map(({ cells }) => cells[place]!) }
  })
  return { ok: true, drawing: { ...base, lines: shown, marks, way: 'across', places } }
}

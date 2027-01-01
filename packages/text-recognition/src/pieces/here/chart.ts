/**
 * Reads the values of a chart from its picture: how high the bars and the points stand beside the numbers of the axis, and which part of a circle has
 * which colour. The words are read by the model for lines. What is measured is never exact, and whoever gets it hears so.
 */
import type { Colours } from '../dots.ts'
import type { Chart, ChartRow } from '../piece.ts'
import type { Line } from './lines.ts'
import { numberOf } from './numbers.ts'
import { type Box, heightOf, holds, type Ink, middleOf, type Shape, shapesIn, widthOf } from './shapes.ts'

type Colour = readonly [number, number, number]
interface Area extends Shape {
  colour: Colour
}
/** From a place on the axis to its value. */
interface Axis {
  valueAt(place: number): number
  /** The places of its first and its last number, and how far two of them are from each other. */
  from: number
  to: number
  step: number
}

/** A point on a line is smaller than this, in heights of a line of text. */
const POINT = 1.2
/** Thin lines and letters go away when so many dots are taken from each edge. */
const EDGE = 3
/** Colours that differ by less are the same one. */
const SAME_COLOUR = 46
/** So far from the paper a dot has to be to belong to a bar. */
const FROM_PAPER = 38

export interface ReadChart {
  chart: Chart
  /** 0 to 100. */
  certainty: number
  /** The lines that stand in it. */
  used: Line[]
}

type Found = Omit<ReadChart, 'used'>

export function chartIn(picture: Colours, ink: Ink, region: Box, lines: readonly Line[]): ReadChart | null {
  const size = middleOf(lines.map((line) => heightOf(line))) || 24
  // its title, its legend and the names under it can stand a little outside of what the model has found
  const wide: Box = { left: Math.max(0, region.left - size), top: Math.max(0, region.top - 3.2 * size), right: Math.min(picture.width, region.right + size), bottom: Math.min(picture.height, region.bottom + 3.5 * size) }
  const near = lines.filter((line) => holds(wide, (line.left + line.right) / 2, (line.top + line.bottom) / 2))
  const areas = areasIn(picture, wide)
  const legend = legendOf(areas, near, size)
  const big = areas.filter((area) => !legend.some((one) => one.area === area) && area.dots > 0)
  const used = (title: Line | null, { rows }: Chart) => near.filter((line) => line === title || rows.some(({ name }) => name === line.text) || numberOf(line.text) !== null || legend.some((one) => one.line === line) || (holds(region, (line.left + line.right) / 2, (line.top + line.bottom) / 2, size * 0.8) && (title === null || line.bottom > title.top + size * 0.3)))
  const pie = pieOf(big, legend, near, picture, region)
  if (pie) return { chart: pie.chart, certainty: pie.certainty, used: used(pie.title, pie.chart) }
  const title = titleOf(near, big, legend.map(({ line }) => line), size, region)
  const upright = barsOf(big, true, size)
  const lying = barsOf(big, false, size)
  const [bars, isUpright] = upright.length >= lying.length ? [upright, true] : [lying, false]
  if (bars.length >= 2 || (bars.length === 1 && near.length >= 3)) {
    const read = barsRead(bars, isUpright, near, legend, title, size, gridOf(picture, region, isUpright))
    return { ...read, used: used(title, read.chart) }
  }
  const points = pointsRead(picture, ink, region, near, legend, title, size)
  return points && { ...points, used: used(title, points.chart) }
}

/** Areas of one colour, without the letters and thin lines on the page. */
function areasIn({ data, width }: Colours, box: Box): Area[] {
  const [left, top] = [Math.floor(box.left), Math.floor(box.top)]
  const [w, h] = [Math.ceil(box.right) - left, Math.ceil(box.bottom) - top]
  const shades = new Uint32Array(256)
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) shades[data[((y + top) * width + x + left) * 3 + 1]!]!++
  let paper = 255
  for (let count = 0; paper > 0 && (count += shades[paper]!) < (w * h) / 40; paper--);
  const mask = new Uint8Array(w * h)
  const colourAt = (x: number, y: number): number => ((y + top) * width + x + left) * 3
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const at = colourAt(x, y)
      const [r, g, b] = [data[at]!, data[at + 1]!, data[at + 2]!]
      const [most, least] = [Math.max(r, g, b), Math.min(r, g, b)]
      if (paper - least > FROM_PAPER && (paper - most > 18 || most - least > 30)) mask[y * w + x] = 1
    }
  }
  const core = narrower(mask, w, h, EDGE)
  // two bars that touch have two colours: a dot whose neighbour has another one belongs to no area
  for (let y = EDGE; y < h - EDGE; y++) {
    for (let x = EDGE; x < w - EDGE; x++) {
      if (core[y * w + x] === 0) continue
      const [a, b, c, d] = [colourAt(x - 2, y), colourAt(x + 2, y), colourAt(x, y - 2), colourAt(x, y + 2)]
      if (apart(data, a, b) > SAME_COLOUR || apart(data, c, d) > SAME_COLOUR) core[y * w + x] = 0
    }
  }
  const { shapes } = shapesIn(core, w, h)
  return shapes.filter(({ dots }) => dots >= 20).map((shape) => {
    const sums = [0, 0, 0]
    const [mx, my] = [Math.floor((shape.left + shape.right) / 2), Math.floor((shape.top + shape.bottom) / 2)]
    let count = 0
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const [x, y] = [mx + dx, my + dy]
        if (x < 0 || y < 0 || x >= w || y >= h || core[y * w + x] === 0) continue
        for (let c = 0; c < 3; c++) sums[c]! += data[colourAt(x, y) + c]!
        count++
      }
    }
    const at = colourAt(shape.at % w, Math.floor(shape.at / w))
    return {
      ...shape, left: shape.left + left - EDGE, right: shape.right + left + EDGE, top: shape.top + top - EDGE, bottom: shape.bottom + top + EDGE,
      colour: count === 0 ? [data[at]!, data[at + 1]!, data[at + 2]!] : [sums[0]! / count, sums[1]! / count, sums[2]! / count],
    }
  })
}
const apart = (data: Uint8Array, a: number, b: number): number => Math.abs(data[a]! - data[b]!) + Math.abs(data[a + 1]! - data[b + 1]!) + Math.abs(data[a + 2]! - data[b + 2]!)
const differ = (a: Colour, b: Colour): number => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])

function narrower(mask: Uint8Array, width: number, height: number, by: number): Uint8Array {
  const rows = new Uint8Array(mask.length)
  for (let y = 0; y < height; y++) {
    let run = 0
    for (let x = 0; x < width; x++) {
      run = mask[y * width + x] === 1 ? run + 1 : 0
      if (run > 2 * by) rows[y * width + x - by] = 1
    }
  }
  const out = new Uint8Array(mask.length)
  for (let x = 0; x < width; x++) {
    let run = 0
    for (let y = 0; y < height; y++) {
      run = rows[y * width + x] === 1 ? run + 1 : 0
      if (run > 2 * by) out[(y - by) * width + x] = 1
    }
  }
  return out
}

interface Entry {
  name: string
  area: Area
  line: Line
}
/** A small square of a colour with a word to its right. */
function legendOf(areas: readonly Area[], lines: readonly Line[], size: number): Entry[] {
  return areas.flatMap((area) => {
    const [w, h] = [widthOf(area), heightOf(area)]
    if (w > 1.8 * size || h > 1.8 * size || w / h > 2.5 || h / w > 1.6) return []
    const middle = (area.top + area.bottom) / 2
    // the box around the word can begin at the square
    const line = lines.filter((one) => one.left > area.left - size * 0.5 && one.right > area.right + size * 0.5 && one.left - area.right < 1.6 * size && Math.abs((one.top + one.bottom) / 2 - middle) < size * 0.55).sort((a, b) => a.left - b.left)[0]
    return line ? [{ name: line.text, area, line }] : []
  })
}

/** What stands above the chart, or above everything else in it. */
function titleOf(lines: readonly Line[], areas: readonly Area[], legend: readonly Line[], size: number, region: Box): Line | null {
  const top = Math.min(region.top + size, ...areas.map((area) => area.top))
  const above = lines.filter((line) => line.bottom < Math.max(top, region.top + 1.8 * size) && !legend.includes(line) && numberOf(line.text) === null && line.text.length > 3)
  // the lowest of them: a line of the text can stand over it
  return above.sort((a, b) => b.bottom - a.bottom || b.right - b.left - (a.right - a.left))[0] ?? null
}

/** The areas that are bars: they are full, and they stand on one line. */
function barsOf(areas: readonly Area[], isUpright: boolean, size: number): Area[] {
  const full = areas.filter((area) => area.dots / Math.max(1, (widthOf(area) - 2 * EDGE) * (heightOf(area) - 2 * EDGE)) > 0.8 && widthOf(area) > 8 && heightOf(area) > 8)
  const foot = (area: Area) => (isUpright ? area.bottom : area.left)
  const best = full.map((one) => full.filter((other) => Math.abs(foot(one) - foot(other)) <= 7)).sort((a, b) => b.length - a.length)[0] ?? []
  // bars are equally thick
  const thick = (area: Area) => (isUpright ? widthOf(area) : heightOf(area))
  const usual = middleOf(best.map(thick))
  const bars = best.filter((area) => Math.abs(thick(area) - usual) <= Math.max(5, usual * 0.2))
  // the points of a line are small squares too, and some of them are equally high
  if (!bars.some((area) => widthOf(area) > POINT * size || heightOf(area) > POINT * size)) return []
  return bars.sort((a, b) => (isUpright ? a.left - b.left : a.top - b.top))
}

/** Whether a line of the grid runs through this place of the axis, and how much of it can be seen, from 0 to 1. */
type GridAt = (place: number) => number
/** `isUpright`: the axis stands, and its lines lie. */
function gridOf({ data, width, height }: Colours, region: Box, isUpright: boolean): GridAt {
  const NEAR = 5
  const [from, to] = isUpright ? [Math.max(0, Math.floor(region.left)), Math.min(width, Math.ceil(region.right))] : [Math.max(0, Math.floor(region.top)), Math.min(height, Math.ceil(region.bottom))]
  const shade = (along: number, across: number): number => {
    const at = (isUpright ? along * width + across : across * width + along) * 3
    return data[at]! + data[at + 1]! + data[at + 2]!
  }
  return (place) => {
    if (place < NEAR || place >= (isUpright ? height : width) - NEAR) return 0
    let [seen, all] = [0, 0]
    for (let across = from; across < to; across += 2, all++) {
      const here = shade(place, across)
      if (shade(place - NEAR, across) - here > 18 && shade(place + NEAR, across) - here > 18) seen++
    }
    return seen / Math.max(1, all)
  }
}

/** The numbers that stand under each other, or beside each other, and grow evenly. `gridAt`: the middle of a number is not always exactly beside its line. */
export function axisOf(lines: readonly Line[], isUpright: boolean, gridAt?: GridAt): Axis | null {
  const numbers = lines.flatMap((line) => {
    const value = numberOf(line.text)
    return value === null ? [] : [{ value, along: isUpright ? (line.top + line.bottom) / 2 : (line.left + line.right) / 2, across: isUpright ? line.right : (line.top + line.bottom) / 2, high: heightOf(line) }]
  })
  let best: Array<(typeof numbers)[number]> = []
  for (const one of numbers) {
    const beside = numbers.filter((other) => Math.abs(other.across - one.across) < one.high * 0.75).sort((a, b) => a.along - b.along)
    // the largest set that lies on one straight line: a number that was read wrongly falls out
    for (const [i, a] of beside.entries()) {
      for (const b of beside.slice(i + 1)) {
        if (a.value === b.value) continue
        const step = (b.value - a.value) / (b.along - a.along)
        const fits = beside.filter(({ value, along }) => Math.abs((value - a.value) / step + a.along - along) < one.high * 0.35)
        if (fits.length > best.length) best = fits
      }
    }
  }
  if (best.length < 3 || new Set(best.map(({ value }) => value)).size < 3) return null
  const onGrid = best.flatMap((one) => {
    let [place, most] = [0, 0.3]
    for (let near = Math.ceil(one.along - one.high * 0.45); near < one.along + one.high * 0.45; near++) {
      const seen = gridAt?.(near) ?? 0
      if (seen > most) [place, most] = [near, seen]
    }
    return most > 0.3 ? [{ ...one, along: place }] : []
  })
  if (new Set(onGrid.map(({ value }) => value)).size >= 3) best = onGrid
  const [mx, my] = [best.reduce((sum, { along }) => sum + along, 0) / best.length, best.reduce((sum, { value }) => sum + value, 0) / best.length]
  const slope = best.reduce((sum, { along, value }) => sum + (along - mx) * (value - my), 0) / best.reduce((sum, { along }) => sum + (along - mx) ** 2, 0)
  const steps = best.slice(1).map(({ along }, i) => along - best[i]!.along)
  return { valueAt: (place) => my + slope * (place - mx), from: best[0]!.along, to: best.at(-1)!.along, step: middleOf(steps) }
}

/** Not more digits than somebody can see: a hundredth of the largest value. */
function rounded(value: number, largest: number): number {
  const unit = 10 ** Math.floor(Math.log10(Math.max(largest, 1e-9)) - 2)
  const out = Math.round(value / unit) * unit
  return Number(out.toPrecision(6))
}

function barsRead(bars: readonly Area[], isUpright: boolean, lines: readonly Line[], legend: readonly Entry[], title: Line | null, size: number, gridAt: GridAt): Found {
  const foot = middleOf(bars.map((bar) => (isUpright ? bar.bottom : bar.left)))
  const texts = lines.filter((line) => line !== title && !legend.some((one) => one.line === line))
  // the names stand under the bars, or left of them
  const names = texts.filter((line) => (isUpright ? line.top > foot - size * 0.3 && line.top < foot + 3 * size : line.right < foot + size * 0.3))
  const others = texts.filter((line) => !names.includes(line))
  const axis = axisOf(isUpright ? others : texts.filter((line) => line.top > Math.max(...bars.map(({ bottom }) => bottom)) - size * 0.5), isUpright, gridAt) ?? axisOf(texts, isUpright, gridAt)
  const reach = (bar: Area) => (isUpright ? foot - bar.top : bar.right - foot)
  const longest = Math.max(...bars.map(reach))
  // a number that stands on the end of a bar is the best that there is
  const written = bars.map((bar) => {
    const [mx, my] = [(bar.left + bar.right) / 2, (bar.top + bar.bottom) / 2]
    const near = others.filter((line) => {
      const [x, y] = [(line.left + line.right) / 2, (line.top + line.bottom) / 2]
      return numberOf(line.text) !== null && (isUpright ? Math.abs(x - mx) < widthOf(bar) * 0.6 && Math.abs(line.bottom - bar.top) < size * 1.1 : Math.abs(y - my) < heightOf(bar) * 0.6 && Math.abs(line.left - bar.right) < size * 1.6)
    })
    return near.length === 1 ? numberOf(near[0]!.text) : null
  })
  const isWritten = written.filter((value) => value !== null).length >= Math.max(2, bars.length * 0.6)
  const measured = bars.map((bar) => (axis ? axis.valueAt(isUpright ? bar.top : bar.right) : null))
  const largest = Math.max(...measured.map((value) => Math.abs(value ?? 0)))
  const values = bars.map((bar, i) => {
    const [said, seen] = [written[i]!, measured[i]!]
    if (said !== null && isWritten && (seen === null || Math.abs(said - seen) <= Math.max(0.08 * largest, 0.08 * Math.abs(seen)))) return said
    return seen !== null ? rounded(seen, largest) : isWritten ? null : Math.round((reach(bar) / longest) * 100)
  })
  const scale: Chart['scale'] = axis || isWritten ? 'axis' : 'none'

  // bars of several colours: those of one place stand together
  const colours: Colour[] = []
  const kinds = bars.map(({ colour }) => {
    let at = colours.findIndex((one) => differ(one, colour) < SAME_COLOUR)
    if (at < 0) at = colours.push(colour) - 1
    return at
  })
  const named = colours.map((colour) => [...legend].sort((a, b) => differ(a.area.colour, colour) - differ(b.area.colour, colour))[0])
  const isGrouped = colours.length > 1 && (legend.length >= 2 || bars.length % colours.length === 0) && kinds.some((kind, i) => i > 0 && kind !== kinds[i - 1]) && isRegular(kinds, colours.length)
  const nameAt = (from: number, to: number): string => {
    const middle = (from + to) / 2
    const best = [...names].sort((a, b) => Math.abs(alongOf(a, isUpright) - middle) - Math.abs(alongOf(b, isUpright) - middle))[0]
    return best && Math.abs(alongOf(best, isUpright) - middle) < Math.max(to - from, size * 1.5) ? best.text : ''
  }
  const span = (list: readonly Area[]): [number, number] => (isUpright ? [Math.min(...list.map(({ left }) => left)), Math.max(...list.map(({ right }) => right))] : [Math.min(...list.map(({ top }) => top)), Math.max(...list.map(({ bottom }) => bottom))])
  const width = isGrouped ? colours.length : 1
  const rows: ChartRow[] = []
  for (let i = 0; i < bars.length; i += width) {
    const group = bars.slice(i, i + width)
    rows.push({ name: nameAt(...span(group)), values: group.map((_, k) => values[i + k]!) })
  }
  const series = isGrouped ? named.map((entry, i) => entry?.name ?? String(i + 1)) : ['']
  const areNamed = rows.filter(({ name }) => name !== '').length / rows.length
  return { chart: { form: 'bars', title: title?.text ?? '', series, rows, scale }, certainty: Math.round((scale === 'none' ? 70 : axis && isWritten ? 95 : 86) * (0.6 + 0.4 * areNamed)) }
}
const alongOf = (line: Line, isUpright: boolean): number => (isUpright ? (line.left + line.right) / 2 : (line.top + line.bottom) / 2)
/** The colours come in the same order again and again. */
const isRegular = (kinds: readonly number[], count: number): boolean => kinds.length % count === 0 && kinds.every((kind, i) => kind === kinds[i % count])

/** Lines with points: how high each colour stands over each name. */
function pointsRead(picture: Colours, ink: Ink, region: Box, lines: readonly Line[], legend: readonly Entry[], title: Line | null, size: number): Found | null {
  const texts = lines.filter((line) => line !== title && !legend.some((one) => one.line === line))
  const axis = axisOf(texts, true, gridOf(picture, region, true))
  if (!axis) return null
  const [top, bottom] = [Math.min(axis.from, axis.to), Math.max(axis.from, axis.to)]
  const numbersEnd = Math.min(...texts.filter((line) => numberOf(line.text) !== null && line.top < bottom).map(({ left }) => left))
  // its lowest number is a small one, and not always read: then the names stand one step lower
  const names = firstRow(texts.filter((line) => line.top > bottom - size * 0.5 && line.top < bottom + axis.step + 3 * size && !(numberOf(line.text) !== null && Math.abs((line.top + line.bottom) / 2 - bottom) < size * 0.4) && line.left > numbersEnd)).sort((a, b) => a.left - b.left)
  if (names.length < 2) return null
  const from = Math.min(...names.map(({ left }) => left)) - size
  // the colours of the strokes: those of the legend, or the one that is there most
  const inside: Box = { left: Math.max(region.left, from), top: top - size * 0.4, right: region.right, bottom: Math.min(...names.map((line) => line.top)) - 4 }
  const colours: Array<{ name: string; colour: Colour }> = legend.length > 0 ? legend.map(({ name, area }) => ({ name, colour: area.colour })) : [{ name: '', colour: strokeColour(picture, ink, inside, names.map((name) => (name.left + name.right) / 2)) }]
  const isGrey = colours.every(({ colour }) => Math.max(...colour) - Math.min(...colour) < 24)
  // two greys are told apart by how dark they are
  const most = Math.min(70, ...colours.flatMap(({ colour }, i) => colours.slice(i + 1).map((other) => differ(colour, other.colour) * 0.4)))
  const rows = names.map((name): ChartRow => {
    const x = (name.left + name.right) / 2
    return { name: name.text, values: colours.map(({ colour }) => {
      const y = strokeAt(picture, colour, x, inside, most)
      return y === null ? null : axis.valueAt(y)
    }) }
  })
  const largest = Math.max(...rows.flatMap(({ values }) => values.map((value) => Math.abs(value ?? 0))))
  const found = rows.flatMap(({ values }) => values).filter((value) => value !== null).length / (rows.length * colours.length)
  if (found < 0.4) return null
  return {
    chart: { form: 'lines', title: title?.text ?? '', series: colours.map(({ name }) => name), rows: rows.map(({ name, values }) => ({ name, values: values.map((value) => (value === null ? null : rounded(value, largest))) })), scale: 'axis' },
    certainty: Math.round((isGrey && colours.length > 1 ? 60 : 84) * found),
  }
}

/** Those that stand highest, and whatever stands beside them. */
function firstRow(lines: readonly Line[]): Line[] {
  const rows = lines.map((one) => lines.filter((other) => Math.abs(other.top + other.bottom - one.top - one.bottom) < heightOf(one)))
  return rows.filter((row) => row.length >= 2).sort((a, b) => middleOf(a.map(({ top }) => top)) - middleOf(b.map(({ top }) => top)))[0] ?? []
}

/** The colour of the stroke that goes over all names. Coffee has more ink, and the lines of the grid lie over each other. */
function strokeColour(picture: Colours, ink: Ink, box: Box, places: readonly number[]): Colour {
  const { data, width } = picture
  const sums = new Map<number, [number, number, number, number]>()
  for (let y = Math.floor(box.top); y < box.bottom; y++) {
    for (let x = Math.floor(box.left); x < box.right; x++) {
      if (ink.mask[y * width + x] !== 1) continue
      const at = (y * width + x) * 3
      const [r, g, b] = [data[at]!, data[at + 1]!, data[at + 2]!]
      const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5)
      const sum = sums.get(key) ?? [0, 0, 0, 0]
      sums.set(key, [sum[0] + r, sum[1] + g, sum[2] + b, sum[3] + 1])
    }
  }
  const often = [...sums.values()].sort((a, b) => b[3] - a[3]).slice(0, 12).map(([r, g, b, count]): Colour => [r / count, g / count, b / count])
  const over = (colour: Colour) => places.filter((x) => strokeAt(picture, colour, x, box, 70) !== null).length
  return often.map((colour) => ({ colour, count: over(colour) })).sort((a, b) => b.count - a.count)[0]?.colour ?? [0, 0, 0]
}

/** The middle of the ink of this colour over a place on the axis. Null: there is none, or there is more than one. */
function strokeAt({ data, width }: Colours, colour: Colour, x: number, box: Box, most: number): number | null {
  const heights: number[] = []
  for (let column = Math.round(x) - 2; column <= Math.round(x) + 2; column++) {
    const rows: number[] = []
    for (let y = Math.max(0, Math.floor(box.top)); y < box.bottom; y++) {
      const at = (y * width + column) * 3
      if (differ([data[at]!, data[at + 1]!, data[at + 2]!], colour) < most) rows.push(y)
    }
    // what hangs together. The edge of a darker stroke can have this colour too, and is thinner
    const runs: Array<{ from: number; to: number }> = []
    for (const y of rows) if (runs.length > 0 && y - runs.at(-1)!.to <= 2) runs.at(-1)!.to = y; else runs.push({ from: y, to: y })
    const [thick, second] = runs.sort((a, b) => b.to - b.from - (a.to - a.from))
    if (!thick || thick.to - thick.from > 60 || (second && second.to - second.from > 0.7 * (thick.to - thick.from))) continue
    heights.push((thick.from + thick.to) / 2)
  }
  return heights.length < 3 ? null : middleOf(heights)
}

/** Areas of several colours that make one full circle. */
function pieOf(areas: readonly Area[], legend: readonly Entry[], lines: readonly Line[], picture: Colours, region: Box): (Found & { title: Line | null }) | null {
  const large = areas.filter(({ dots }) => dots > 400)
  if (large.length < 2) return null
  const box = { left: Math.min(...large.map(({ left }) => left)), right: Math.max(...large.map(({ right }) => right)), top: Math.min(...large.map(({ top }) => top)), bottom: Math.max(...large.map(({ bottom }) => bottom)) }
  const [w, h] = [widthOf(box), heightOf(box)]
  const filled = large.reduce((sum, { dots }) => sum + dots, 0) / ((Math.PI / 4) * w * h)
  if (Math.abs(w / h - 1) > 0.12 || filled < 0.82 || filled > 1.1) return null
  // around the middle, each colour has as much of the circle as of a ring in it
  const [cx, cy] = [(box.left + box.right) / 2, (box.top + box.bottom) / 2]
  const counts = new Array<number>(large.length).fill(0)
  const steps = 1440
  for (const part of [0.45, 0.6, 0.75, 0.88]) {
    for (let i = 0; i < steps; i++) {
      const turn = (i / steps) * 2 * Math.PI
      const at = (Math.round(cy + Math.sin(turn) * part * (h / 2)) * picture.width + Math.round(cx + Math.cos(turn) * part * (w / 2))) * 3
      const here: Colour = [picture.data[at]!, picture.data[at + 1]!, picture.data[at + 2]!]
      const [best, second] = large.map(({ colour }, k) => ({ k, off: differ(colour, here) })).sort((a, b) => a.off - b.off)
      if (best!.off < SAME_COLOUR * 2 && best!.off < second!.off * 0.8) counts[best!.k]!++
    }
  }
  const all = counts.reduce((sum, count) => sum + count, 0)
  if (all === 0) return null
  const title = titleOf(lines, large, legend.map(({ line }) => line), middleOf(lines.map(heightOf)) || 24, region)
  const rows = large.map(({ colour }, k): ChartRow & { off: number } => {
    const entry = [...legend].sort((a, b) => differ(a.area.colour, colour) - differ(b.area.colour, colour))[0]
    const isIt = entry !== undefined && differ(entry.area.colour, colour) < SAME_COLOUR * 1.5
    return { name: isIt ? entry.name : '', values: [Math.round((counts[k]! / all) * 1000) / 10], off: entry ? legend.indexOf(entry) : k }
  }).sort((a, b) => a.off - b.off)
  const areNamed = rows.filter(({ name }) => name !== '').length / rows.length
  return { chart: { form: 'pie', title: title?.text ?? '', series: [''], rows: rows.map(({ name, values }) => ({ name, values })), scale: 'percent' }, certainty: Math.round(90 * (0.5 + 0.5 * areNamed)), title }
}

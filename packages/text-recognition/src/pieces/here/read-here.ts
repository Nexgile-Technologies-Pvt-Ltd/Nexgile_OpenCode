/**
 * Reads everything on a page with the small models on this machine (BLD-4). Nothing leaves it. What the first reading has found, the printed words and
 * by how much the page is turned, is given along: a line whose words stand there for sure is print.
 */
import type { PlacedWord } from '../../read-page.ts'
import { type Colours, type Cut, type Level, levelled } from '../dots.ts'
import type { Piece, PieceContent } from '../piece.ts'
import { chartIn } from './chart.ts'
import { handOf, isCrossedOut } from './hand.ts'
import { boxOf, type Line, lineAt, inOrder, placeOfBox } from './lines.ts'
import type { LineRead, Nets, PartFound } from './nets.ts'
import { numberOf } from './numbers.ts'
import { around, bandsOf, type Box, dotsIn, heightOf, holds, inkOfPage, LEAST_COLOUR, middleOf, onlyColour, partIn, settleColours, shapesIn, widthOf } from './shapes.ts'
import { signaturesIn } from './signatures.ts'
import { stampsIn } from './stamps.ts'
import { rowsOf } from './tables.ts'
import { ticksIn } from './ticks.ts'
import { likenesses } from './twins.ts'

/** The longer side of the level picture in which everything is looked for. An A4 page has 188 dots an inch then. */
const SIDE = 2_200
/** Less certain than this, a line is a smudge that looks like a few letters. */
const LEAST_LINE = 0.55
/** A line of text that only looks like a formula is asked for as one, and has to be one without a doubt. */
const LEAST_FORMULA = 0.95

export interface ReadFirst {
  /** By how many degrees the text lies turned to the right. */
  angle: number
  words: readonly Pick<PlacedWord, 'text' | 'x' | 'y' | 'w' | 'h' | 'isSure'>[]
}

export async function readHere(nets: Nets, picture: Colours, before: ReadFirst): Promise<Piece[]> {
  const page = levelled(picture, before.angle, SIDE)
  const ink = inkOfPage(page)
  const { shapes, ids } = shapesIn(ink.mask, page.width, page.height)
  settleColours(ink, shapes, ids)
  const hasColour = ink.share > LEAST_COLOUR
  const first = before.words.filter(({ text }) => text.trim() !== '').map((word) => ({ text: word.text, isSure: word.isSure, ...there(page, word) }))
  const known = first.filter(({ isSure }) => isSure)
  const parts = (await nets.parts(page)).map((part) => ({ ...part }))
  const lines = withoutSpecks(eachOnce([
    ...(await linesOn(nets, hasColour ? onlyColour(page, ink, false) : page, bandsOf(hasColour ? ink.mask.map((dot, i) => dot & (1 - ink.coloured[i]!)) : ink.mask, page.width, page.height), first)),
    ...(hasColour ? await linesOn(nets, onlyColour(page, ink, true), bandsOf(ink.coloured, page.width, page.height), null) : []),
  ]))
  const size = middleOf(lines.map(({ cut }) => cut.h)) || 30
  const alike = likenesses(shapes, ids, page.width, () => true, { least: size * 0.25, most: size * 3 })
  for (const line of lines) line.isPrint = !handOf(line, known, ink, shapes, alike)

  const pieces: Piece[] = []
  const add = (content: PieceContent, box: Box, certainty: number) => void pieces.push({ ...content, place: placeIn(page, box), certainty: Math.max(1, Math.min(99, Math.round(certainty))) })
  const free = new Set(lines)
  const take = (used: readonly Line[]) => used.forEach((line) => free.delete(line))
  const inside = (box: Box) => [...free].filter((line) => holds(box, (line.left + line.right) / 2, (line.top + line.bottom) / 2))
  const best = (kinds: ReadonlyArray<PartFound['kind']>, from: number) => {
    const out: PartFound[] = []
    for (const part of parts) if (kinds.includes(part.kind) && part.certainty >= from && !out.some((other) => partIn(part, other) > 0.5 || partIn(other, part) > 0.5)) out.push(part)
    return out
  }

  const charts = best(['chart', 'image'], 0.5)
  const tables = best(['table'], 0.5)
  for (const part of charts) {
    const read = chartIn(page, ink, part, [...free])
    if (!read) continue
    add({ kind: 'chart', chart: read.chart }, around([part, ...read.used]), read.certainty)
    take(read.used)
    part.certainty = 0
  }
  const isChart = (box: Box) => charts.some((part) => part.certainty === 0 && partIn(box, part) > 0.5)

  for (const isColoured of hasColour ? [true, false] : [false]) {
    for (const stamp of stampsIn(ink, isColoured, [...free], [...tables, ...charts.filter(({ certainty }) => certainty === 0)], size)) {
      if (isChart(stamp.box)) continue
      add({ kind: 'stamp', text: stamp.text, day: stamp.day }, stamp.box, stamp.certainty)
      take(stamp.lines)
    }
  }

  for (const part of best(['display_formula', 'inline_formula'], 0.45)) {
    if (isChart(part) || tables.some((table) => partIn(part, table) > 0.5)) continue
    const more = heightOf(part) * 0.12 + 4
    const { x, y, w, h } = placeOfBox({ left: part.left - more, right: part.right + more, top: part.top - more, bottom: part.bottom + more })
    const { latex, certainty } = await nets.formula(page, { x, y, w, h, angle: 0 })
    if (latex === '') continue
    add({ kind: 'formula', latex }, part, 100 * certainty)
    if (part.kind === 'display_formula') take(inside(part).filter((line) => partIn(line, part) > 0.6))
  }
  // a short one between other things looks like a line of text to the model for the parts, and its letters say that it is none
  for (const line of [...free]) {
    if (!line.isPrint || !isFormula(line.text) || isChart(line) || tables.some((table) => partIn(line, table) > 0.5)) continue
    const { latex, certainty } = await nets.formula(page, { ...line.cut, w: line.cut.w + 0.24 * line.cut.h + 8, h: 1.24 * line.cut.h + 8 })
    if (latex === '' || certainty < LEAST_FORMULA) continue
    add({ kind: 'formula', latex }, line, 100 * certainty)
    take([line])
  }

  for (const table of tables) {
    const cells = inside(table)
    const rows = rowsOf(cells)
    if (rows.length === 0 || Math.max(...rows.map(({ length }) => length)) < 2) continue
    add({ kind: 'table', rows }, table, 100 * middleOf(cells.map(({ certainty }) => certainty)) * (0.5 + 0.5 * table.certainty))
    take(cells)
  }

  for (const signature of signaturesIn(ink, shapes, [...free], size)) {
    add({ kind: 'signature', isThere: signature.isThere }, signature.box, signature.certainty)
    // whose name it is, nobody is told
    take([...free].filter((line) => !line.isPrint && partIn(line, signature.box) > 0.5))
  }
  for (const tick of ticksIn(ink, shapes, ids, [...free], size)) {
    if (isChart(tick.box)) continue
    add({ kind: 'tick', isOn: tick.isOn, text: tick.line.text }, tick.box, Math.min(tick.certainty, 100 * tick.line.certainty))
    // a mark that was read as a letter
    take([...free].filter((line) => line !== tick.line && line.text.length <= 2 && partIn(line, { left: tick.box.left - size, right: tick.box.right + size, top: tick.box.top - size, bottom: tick.box.bottom + size }) > 0.6))
  }
  for (const part of charts) {
    if (part.certainty === 0 || part.kind !== 'image' || part.certainty < 0.6) continue
    if (dotsIn(ink.mask, page.width, page.height, part) < 40) continue
    const words = inside(part)
    add({ kind: 'picture', text: inOrder(words).map(({ text }) => text).join(' ') }, part, 100 * part.certainty)
    take(words)
  }
  for (const line of inOrder([...free])) add(line.isPrint ? { kind: 'print', text: line.text } : { kind: 'handwriting', text: spaced(line.text), ...(isCrossedOut(line, ink) && { isCrossedOut: true }) }, line, 100 * line.certainty * sureOf(line))
  return pieces
}

/** "P = U · I" and "log10 1000 = 3": single letters, names of functions and numbers on both sides of a sign such as "=". "Total = 5" is none, and "x = 5" neither. */
export function isFormula(text: string): boolean {
  if (!/^[^=≈≠<>≤≥]+[=≈≠<>≤≥][^=≈≠<>≤≥]+$/.test(text)) return false
  const words = text.split(/[=≈≠<>≤≥+\-−–·•.×*/^()|\s]+/).filter((word) => word !== '')
  const names = words.filter((word) => /^(?:\p{L}|log|ln|sin|cos|tan|exp|lim|min|max)\d*$/u.test(word))
  return words.every((word) => names.includes(word) || /^\d+(?:,\d+)?$/.test(word)) && names.some((word) => word.length > 2 || names.length > 1)
}

/** Who writes by hand leaves little room between two words, and the model for lines misses it: a word does not go on with a large letter, or begin with a number. */
const spaced = (text: string): string => text.replace(/(\p{Ll}{2})(?=\p{Lu}\p{Ll})/gu, '$1 ').replace(/(?<![\p{L}\d])(\d+)(?=\p{L}{4})/gu, '$1 ')

/** A line of writing is as sure as its worst word: one wrong name is a wrong line. */
const sureOf = (line: Line): number => (line.isPrint ? 1 : 0.7 + 0.3 * Math.min(...line.words.map(({ certainty }) => certainty)))

/** `first`: what the first reading says of these lines. Null: they are in ink of a colour, and are read in any case. */
async function linesOn(nets: Nets, picture: Colours, bands: readonly Box[], first: readonly WordBefore[] | null): Promise<Line[]> {
  const out: Line[] = []
  const cuts: Cut[] = []
  for (const band of bands) cuts.push(...(await nets.lines(picture, band)))
  for (const cut of cuts) {
    if (cut.h < 9 || cut.w < 9) continue
    const read = (first && readBefore(cut, first)) ?? (await nets.read(picture, cut))
    if (read.certainty < LEAST_LINE || !/[\p{L}\p{N}]/u.test(read.text)) continue
    // one letter alone is more often a speck
    if (read.text.length === 1 && read.certainty < 0.8) continue
    out.push(lineAt(cut, read, first === null, await nets.hand(picture, cut)))
  }
  return out
}

type WordBefore = Box & { text: string; isSure: boolean }
/** Of a line of which the first reading is sure from one end to the other, nothing has to be read again. */
function readBefore(cut: Cut, first: readonly WordBefore[]): LineRead | null {
  const line = boxOf(cut)
  const words = first.filter((word) => holds(line, (word.left + word.right) / 2, (word.top + word.bottom) / 2)).sort((a, b) => a.left - b.left)
  if (words.length === 0 || words.some(({ isSure }) => !isSure)) return null
  // it is sure of single letters that stand in a formula too, and reads "P = U · I" as "P: U."
  if (words.length > 1 && words.every(({ text }) => text.length <= 2) && words.some(({ text }) => /\p{L}/u.test(text))) return null
  const ends = [line.left, ...words.flatMap(({ left, right }) => [left, right]), line.right]
  // a gap that is wider than two letters can be a word that it has not seen
  const isWhole = words.every((_, i) => ends[2 * i + 1]! - ends[2 * i]! < cut.h * 1.2) && line.right - words.at(-1)!.right < cut.h * 1.2 && words.reduce((sum, word) => sum + heightOf(word), 0) / words.length > cut.h * 0.3
  const at = (x: number) => Math.max(0, Math.min(1, (x - line.left) / Math.max(1, widthOf(line))))
  return isWhole ? { text: words.map(({ text }) => text).join(' '), certainty: 0.99, words: words.map(({ text, left, right }) => ({ text, from: at(left), to: at(right), certainty: 0.99 })) } : null
}

/** Ink that is neither clearly of a colour nor clearly without one is seen in both pictures: of two lines at one place, the surer one stays. */
function eachOnce(lines: readonly Line[]): Line[] {
  const out: Line[] = []
  for (const line of [...lines].sort((a, b) => b.certainty * b.text.length - a.certainty * a.text.length)) {
    const isThere = out.some((other) => other.isColoured !== line.isColoured && partIn(line, other) > 0.6 && (isPartOf(line.text, other.text) || partIn(other, line) > 0.6))
    if (!isThere) out.push(line)
  }
  return out
}
/** One sign with nothing beside, above or below it is a ring of coffee, a fold or a line of a fax. A number in a table has others around it. */
function withoutSpecks(lines: readonly Line[]): Line[] {
  return lines.filter((line) => {
    if (signsIn(line.text) > 1) return true
    const { x, y, h } = line.cut
    // the numbers of an axis stand far from each other, in one column or one row
    const isNumber = numberOf(line.text) !== null
    if (isNumber && lines.filter((other) => other !== line && numberOf(other.text) !== null && (gap(other.left, other.right, x) < h ? Math.abs(other.cut.y - y) < 8 * h : Math.abs(other.cut.y - y) < 0.5 * h)).length >= 2) return true
    return lines.some((other) => other !== line && signsIn(other.text) > 1 && heightOf(other) > 0.4 * h && heightOf(other) < 2.5 * h && ((Math.abs(other.cut.y - y) < h && gap(other.left, other.right, x) < 10 * h) || (gap(other.left, other.right, x) < h && gap(other.top, other.bottom, y) < 2.5 * h)))
  })
}
const signsIn = (text: string): number => text.replace(/[^\p{L}\p{N}]/gu, '').length
const gap = (from: number, to: number, at: number): number => Math.max(0, from - at, at - to)

/** Most letters of the shorter text come in the longer one, in their order. */
function isPartOf(short: string, long: string): boolean {
  let at = 0
  let found = 0
  for (const letter of short.toLowerCase()) {
    const next = long.toLowerCase().indexOf(letter, at)
    if (next < 0) continue
    found++
    at = next + 1
  }
  return found >= short.length * 0.7
}

/** A place of the first reading, in the level picture. */
function there(page: Level, { x, y, w, h }: { x: number; y: number; w: number; h: number }): Box {
  const [ox, oy] = page.back(0, 0)
  const turn = (page.angle * Math.PI) / 180
  const [dx, dy] = [x - ox, y - oy]
  const [u, v] = [(dx * Math.cos(turn) + dy * Math.sin(turn)) * page.scale, (dy * Math.cos(turn) - dx * Math.sin(turn)) * page.scale]
  return { left: u - (w * page.scale) / 2, right: u + (w * page.scale) / 2, top: v - (h * page.scale) / 2, bottom: v + (h * page.scale) / 2 }
}
function placeIn(page: Level, box: Box): Piece['place'] {
  const [x, y] = page.back((box.left + box.right) / 2, (box.top + box.bottom) / 2)
  return { x: Math.round(x), y: Math.round(y), w: Math.round(widthOf(box) / page.scale), h: Math.round(heightOf(box) / page.scale) }
}

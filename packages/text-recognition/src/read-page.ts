/// <reference path="./tesseract-core.d.ts" />
/** Reads one page: puts it right, reads it twice, and says of every word where it stands and whether it is sure. */
import type { TessBaseAPI } from 'tesseract.js-core/*.js'
import { provenAccounts } from './account-numbers.ts'
import { hasInk, isEmpty } from './ink.ts'
import { type Line, linesOf } from './layout.ts'
import { leftOver } from './left-over.ts'
import { marksOn } from './marks.ts'
import type { Grey } from './picture.ts'
import { angleOf, evenLight, type Frame, sheetAround, turned, waysOf, wholeFrame } from './straighten.ts'
import { openTesseract, openTurner, pgm, type Tesseract } from './tesseract.ts'
import { tidy } from './tidy.ts'
import { agreedWords, type FoundWord, lateWords, type PageWord, settledWords, wordsOfTable } from './words.ts'

export interface PlacedWord {
  text: string
  /** The middle of the word in the dots of the picture, and its size. It is turned around its middle by the `angle` of the page. */
  x: number
  y: number
  w: number
  h: number
  /** 0 to 100. */
  certainty: number
  isSure: boolean
}

export interface PageRead {
  /** Of the picture, in dots. */
  width: number
  height: number
  /** By how many degrees the text lies turned to the right in the picture. */
  angle: number
  /** In the order in which a person reads them. Each has its cells, and each cell its words. */
  lines: PlacedWord[][][]
  /** 0 to 100, how certain the words are on the whole. */
  certainty: number
  /** Nothing is printed or written on it. */
  isBlank: boolean
  /** So many things stand on it that are no printed words, such as a stamp or a note by hand. */
  marks?: number
}

/** Layout with columns (Tesseract's PSM_AUTO), and words anywhere on the page (PSM_SPARSE_TEXT). */
const LAYOUT = 3
const ANYWHERE = 11
/** The picture is one line of text (PSM_SINGLE_LINE). */
const ONE_LINE = 7
/** A page with more doubtful places than that is a bad one: the rest of them stay as they are. */
const MOST_DOUBTS = 60
/** The longer side of the picture for the first look, as an A4 page has it at 220 dots an inch. */
const LOOK_SIDE = 2600
/** The usual height of a word with a tall letter at which the engine reads best. */
const BEST_HEIGHT = 34
const MOST_SCALE = 3
/** An A4 page has 8.7 million dots at 300 dots an inch. */
const MOST_DOTS = 14_000_000
/** With less, the engine does not know which way up a page is, and it is tried out. */
const SURE_OF_TURN = 3
/** Of the words together. A page that is less certain may stand on its head. */
const HARD_TO_READ = 65

interface Engine extends Tesseract {
  turner: TessBaseAPI
}

export interface PageReader {
  read(picture: Grey): PageRead
}

const averageOf = (words: readonly FoundWord[]): number => {
  const letters = words.reduce((sum, { text }) => sum + text.length, 0)
  return letters === 0 ? 0 : words.reduce((sum, { text, certainty }) => sum + text.length * certainty, 0) / letters
}
/** How much was read, and how well. */
const worthOf = (words: readonly FoundWord[]): number => words.reduce((sum, { text, certainty }) => sum + (certainty >= HARD_TO_READ ? text.length : 0), 0)

export async function openPageReader(languages: readonly string[], dir: string | null): Promise<PageReader> {
  const tesseract = await openTesseract(languages, dir)
  const engine = { ...tesseract, turner: openTurner(tesseract) }
  return { read: (picture) => readPicture(engine, picture) }
}

/** A picture this many times as high as it is wide is no page but a long strip, such as a picture of a whole web page: it is read piece by piece. */
const STRIP = 2.2
const STRIP_LEAST_HEIGHT = 3000
/** So many times as high as it is wide is a piece of it. */
const PIECE = 1.4

function readPicture(engine: Engine, picture: Grey): PageRead {
  const { data, width, height } = picture
  if (height < STRIP * width || height < STRIP_LEAST_HEIGHT) return readPage(engine, picture)
  const cuts = [0, ...cutsOf(picture, Math.round(width * PIECE)), height]
  const pieces = cuts.slice(1).map((end, i) => {
    const top = cuts[i]!
    const read = readPage(engine, { data: data.subarray(top * width, end * width), width, height: end - top })
    const lines = read.lines.map((cells) => cells.map((cell) => cell.map((word) => ({ ...word, y: word.y + top }))))
    return { ...read, lines, letters: lines.flat(2).reduce((sum, { text }) => sum + text.length, 0) }
  })
  const letters = pieces.reduce((sum, piece) => sum + piece.letters, 0)
  return {
    width, height, angle: pieces.reduce((a, b) => (b.letters > a.letters ? b : a)).angle, lines: pieces.flatMap(({ lines }) => lines),
    certainty: letters === 0 ? 0 : pieces.reduce((sum, piece) => sum + piece.certainty * piece.letters, 0) / letters, isBlank: pieces.every(({ isBlank }) => isBlank), marks: pieces.reduce((sum, { marks = 0 }) => sum + marks, 0),
  }
}

/** Where a strip is cut: near the end of each piece, in the row where the dots differ least, which lies between two lines of text. */
function cutsOf({ data, width, height }: Grey, piece: number): number[] {
  const cuts: number[] = []
  for (let top = 0; height - top > piece * 1.3; ) {
    let [found, least] = [top + piece, Number.POSITIVE_INFINITY]
    for (let y = top + Math.round(piece * 0.8); y < top + piece * 1.1; y++) {
      let [darkest, lightest] = [255, 0]
      for (let row = y - 3; row <= y + 3; row++) for (let x = 0; x < width; x += 3) [darkest, lightest] = [Math.min(darkest, data[row * width + x]!), Math.max(lightest, data[row * width + x]!)]
      if (lightest - darkest < least) [found, least] = [y, lightest - darkest]
    }
    cuts.push(found)
    top = found
  }
  return cuts
}

/** The words of a part of the level picture, with their places in the whole. `lines` are the places to look at once more, one line each. */
function wordsIn({ core, api }: Tesseract, even: Grey, angle: number, frame: Frame, scale: number, mode: number): FoundWord[]
function wordsIn({ core, api }: Tesseract, even: Grey, angle: number, frame: Frame, scale: number, mode: number, lines: readonly Frame[]): FoundWord[][]
function wordsIn({ core, api }: Tesseract, even: Grey, angle: number, frame: Frame, scale: number, mode: number, lines?: readonly Frame[]): FoundWord[] | FoundWord[][] {
  tidy()
  const picture = turned(even, angle, scale, frame)
  core.FS.writeFile('/input', pgm(picture.data, picture.width, picture.height))
  api.SetPageSegMode(mode)
  if (api.SetImageFile(1, 0, false) !== 0) throw new Error('the picture could not be read')
  api.SetSourceResolution(300)
  const read = (): FoundWord[] => {
    if (api.Recognize(null) !== 0) throw new Error('the page could not be read')
    return wordsOfTable(api.GetTSVText(0), scale, frame)
  }
  const words = lines?.map(({ x, y, w, h }) => {
    const [left, top] = [Math.max(0, Math.floor((x - frame.x) * scale)), Math.max(0, Math.floor((y - frame.y) * scale))]
    api.SetRectangle(left, top, Math.min(picture.width - left, Math.ceil(w * scale)), Math.min(picture.height - top, Math.ceil(h * scale)))
    return read()
  }) ?? read()
  api.Clear()
  return words
}

/** How many quarters of a turn the page lies to the right, or null when there are too few words to say. */
function quartersOf({ core, turner: api }: Engine, picture: Grey): number | null {
  core.FS.writeFile('/input', pgm(picture.data, picture.width, picture.height))
  if (api.SetImageFile(1, 0, false) !== 0) return null
  const results = new core.OSResults()
  const found = api.DetectOS(results) ? { quarters: results.best_result.orientation_id, certainty: results.best_result.oconfidence } : null
  results.__destroy__()
  api.Clear()
  return found && found.certainty >= SURE_OF_TURN ? found.quarters : null
}

const nothingOn = ({ width, height }: Grey, isBlank: boolean): PageRead => ({ width, height, angle: 0, lines: [], certainty: 0, isBlank })

function readPage(engine: Engine, picture: Grey): PageRead {
  const { width, height } = picture
  tidy()
  const even = evenLight(picture)
  tidy()
  const sheet = { grey: even.data, width, height }
  if (isEmpty(sheet)) return nothingOn(picture, true)
  const lookScale = Math.min(MOST_SCALE, LOOK_SIDE / Math.max(width, height))
  const look = (angle: number) => ({ angle, words: wordsIn(engine, even, angle, wholeFrame(even, angle), lookScale, ANYWHERE) })
  const askew = angleOf(even)
  const quarters = quartersOf(engine, turned(even, askew, lookScale / 1.5))
  let first = look(quarters === null || quarters === 0 ? askew : askewAt(even, quarters))
  if (averageOf(first.words) < HARD_TO_READ) {
    // it stands on its head, or nobody could say which way it lies
    for (const other of quarters === null ? [2, 1, 3] : [quarters + 2]) {
      const tried = look(askewAt(even, other))
      if (worthOf(tried.words) > worthOf(first.words)) first = tried
    }
  }
  const { angle } = first
  const good = first.words.filter(({ text, certainty }) => certainty >= HARD_TO_READ && text.length > 1)
  const text = sheetAround(even, angle, good)
  const sizes = good.map(({ h }) => h).sort((a, b) => a - b)
  const usual = sizes[sizes.length >> 1] ?? (BEST_HEIGHT * 0.8) / lookScale
  const scale = Math.min(MOST_SCALE, Math.sqrt(MOST_DOTS / (text.w * text.h)), lookScale * 2, Math.max(lookScale * 0.6, BEST_HEIGHT / usual))
  const onSheet = first.words.filter(({ x, y, w, h }) => x + w / 2 > text.x && x + w / 2 < text.x + text.w && y + h / 2 > text.y && y + h / 2 < text.y + text.h)
  const words = agreedWords(wordsIn(engine, even, angle, text, scale, LAYOUT), onSheet)
  // the dust on an empty back looks like a full stop, and nobody has to look at that
  if (words.length === 0 || (worthOf(words) === 0 && !hasInk(sheet))) return nothingOn(picture, !hasInk(sheet))

  const { back } = waysOf(even, angle)
  const placed = ({ cells }: Line): PlacedWord[][] => cells.map((cell) => cell.map(({ text, x, y, w, h, certainty, isSure }) => {
    const [px, py] = back(x + w / 2, y + h / 2)
    return { text, x: px, y: py, w, h, certainty, isSure }
  }))
  const again = (places: readonly Frame[]) => [lookScale, scale].map((size) => wordsIn(engine, even, angle, text, size, ONE_LINE, places)) as [FoundWord[][], FoundWord[][]]
  const level = turned(even, angle, lookScale, text)
  const lost = leftOver(level, text, lookScale, words, usual).map(({ x, y, w, h }) => ({ x: x - h * 0.6, y: y - h * 0.4, w: w + h * 1.2, h: h * 1.8 }))
  if (lost.length > 0) {
    const [small, large] = again(lost)
    lost.forEach((_, i) => words.push(...lateWords(words, small[i]!, large[i]!)))
  }
  const lines = linesOf(words)
  const doubts = doubtsOf(lines)
  const [small, large] = again(doubts.map(({ place }) => place))
  doubts.forEach(({ cell, from, words: own }, i) => {
    const settled = settledWords(own, small![i]!, large![i]!)
    if (settled) cell.splice(from, own.length, ...settled)
  })
  for (const cell of lines.flatMap(({ cells }) => cells)) cell.splice(0, cell.length, ...provenAccounts(cell))
  return { width, height, angle, lines: lines.map(placed), certainty: averageOf(words), isBlank: false, marks: marksOn(level, turned(picture, angle, lookScale, text), text, lookScale, lines.flatMap(({ cells }) => cells.flat()), usual) }
}

/** Words side by side that are not sure, and the place to look at once more. */
interface Doubt {
  cell: PageWord[]
  from: number
  words: PageWord[]
  place: Frame
}

/** From the end of a cell to its start, so that new words in one place do not move the others. */
function doubtsOf(lines: readonly Line[]): Doubt[] {
  const doubts: Doubt[] = []
  for (const cell of lines.flatMap(({ cells }) => cells)) {
    for (let to = cell.length; to > 0; to--) {
      if (cell[to - 1]!.isSure) continue
      let from = to - 1
      while (from > 0 && !cell[from - 1]!.isSure) from--
      const words = cell.slice(from, to)
      const [left, top, right, bottom] = [words[0]!.x, Math.min(...words.map(({ y }) => y)), Math.max(...words.map(({ x, w }) => x + w)), Math.max(...words.map(({ y, h }) => y + h))]
      // half of the gap to the next word, so that nothing of it is seen
      const [before, after, room] = [cell[from - 1], cell[to], (bottom - top) * 0.4]
      const [toLeft, toRight] = [before ? Math.min(room, Math.max(0, left - before.x - before.w) / 2) : room, after ? Math.min(room, Math.max(0, after.x - right) / 2) : room]
      doubts.push({ cell, from, words, place: { x: left - toLeft, y: top - room / 2, w: right - left + toLeft + toRight, h: bottom - top + room } })
      to = from
    }
  }
  return doubts.slice(0, MOST_DOUBTS)
}

/** The angle of the page when it lies so many quarters to the right: the lines are looked for again, because those that stood upright gave no clear answer. */
function askewAt(even: Grey, quarters: number): number {
  const small = turned(even, quarters * 90, Math.min(1, 1400 / Math.max(even.width, even.height)))
  return quarters * 90 + angleOf(small)
}

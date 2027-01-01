/**
 * What the page about a scan or a photo works out in the browser: where a word lies on a page that is shown upright, and where a
 * value that an agent has given stands on it. The Runtime gives the words with their places (`files.page`).
 */
import type { Answer } from '../api/client.ts'

export type PageView = Answer<'files.page'>
export type WordView = PageView['lines'][number][number][number]
export type FileOfCase = Answer<'runs.files'>['files'][number]

export interface Box {
  x: number
  y: number
  width: number
  height: number
}

/** In the order in which a person reads them. */
export const wordsOf = (page: PageView): WordView[] => page.lines.flat(2)

type Sheet = Pick<PageView, 'width' | 'height' | 'angle'>

/** Turns a place on the page to where it is when the text stands upright. */
function upright({ width, height, angle }: Sheet, x: number, y: number): { x: number; y: number } {
  const turn = (-angle * Math.PI) / 180
  const [dx, dy] = [x - width / 2, y - height / 2]
  return { x: width / 2 + dx * Math.cos(turn) - dy * Math.sin(turn), y: height / 2 + dx * Math.sin(turn) + dy * Math.cos(turn) }
}

/** The part of the plane that shows the whole page when its text stands upright. */
export function boxOfPage(page: Sheet): Box {
  const corners = [[0, 0], [page.width, 0], [0, page.height], [page.width, page.height]].map(([x, y]) => upright(page, x!, y!))
  const [xs, ys] = [corners.map(({ x }) => x), corners.map(({ y }) => y)]
  const [x, y] = [Math.min(...xs), Math.min(...ys)]
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }
}

/** Words with a little of what stands around them, large enough to read them. The part is four times as wide as high at least. */
export function boxOfWords(page: Sheet, words: ReadonlyArray<Pick<WordView, 'x' | 'y' | 'w' | 'h'>>): Box {
  const sides = words.map(({ x, y, w, h }) => {
    const middle = upright(page, x, y)
    return { left: middle.x - w / 2, right: middle.x + w / 2, top: middle.y - h / 2, bottom: middle.y + h / 2 }
  })
  const [left, right] = [Math.min(...sides.map((one) => one.left)), Math.max(...sides.map((one) => one.right))]
  const [top, bottom] = [Math.min(...sides.map((one) => one.top)), Math.max(...sides.map((one) => one.bottom))]
  const room = Math.max(...words.map(({ h }) => h))
  const height = bottom - top + room * 1.6
  const width = Math.max(right - left + room * 4, height * 4)
  return { x: (left + right - width) / 2, y: (top + bottom - height) / 2, width, height }
}

/** So much of the height of a page stands there at least, so that somebody sees where on it they are. */
const LEAST_OF_PAGE = 0.3
/** The strip of the page in which all of these lie, as wide as the page. */
export function boxAround(page: Sheet, places: ReadonlyArray<Pick<WordView, 'x' | 'y' | 'w' | 'h'>>): Box {
  const whole = boxOfPage(page)
  const sides = places.map(({ x, y, h }) => {
    const middle = upright(page, x, y)
    return { top: middle.y - h / 2, bottom: middle.y + h / 2 }
  })
  const [top, bottom] = [Math.min(...sides.map((one) => one.top)), Math.max(...sides.map((one) => one.bottom))]
  const height = Math.min(whole.height, Math.max(bottom - top + whole.height * 0.08, whole.height * LEAST_OF_PAGE))
  const y = Math.min(Math.max((top + bottom - height) / 2, whole.y), whole.y + whole.height - height)
  return { ...whole, y, height }
}

/** The same around one thing, which can be as large as the page. */
export function boxOfPiece(page: Sheet, { x, y, w, h }: Pick<WordView, 'x' | 'y' | 'w' | 'h'>): Box {
  const middle = upright(page, x, y)
  const room = Math.max(8, Math.min(h * 0.4, page.height * 0.02))
  return { x: middle.x - w / 2 - room, y: middle.y - h / 2 - room, width: w + 2 * room, height: h + 2 * room }
}

/** The program was not sure of it, and nothing else on the page says it. */
export const isUnsure = ({ isSure, isReplaced }: Pick<WordView, 'isSure' | 'isReplaced'>): boolean => !isSure && !isReplaced

/** The word that lies at a place of the page, such as that of a click. */
export function wordAt(page: PageView, x: number, y: number): WordView | null {
  const turn = (-page.angle * Math.PI) / 180
  const near = wordsOf(page).flatMap((word) => {
    const [dx, dy] = [x - word.x, y - word.y]
    const [along, across] = [dx * Math.cos(turn) - dy * Math.sin(turn), dx * Math.sin(turn) + dy * Math.cos(turn)]
    // a finger does not hit a point of two millimetres
    return Math.abs(along) <= word.w / 2 + word.h / 2 && Math.abs(across) <= word.h ? [{ word, far: Math.hypot(along / (word.w + word.h), across / word.h) }] : []
  })
  return near.sort((a, b) => a.far - b.far)[0]?.word ?? null
}

/** The line in which a word stands, for somebody who does not see the picture. The first one is 1. */
export function lineOf(page: PageView, number: number): { line: number; text: string } | null {
  const index = page.lines.findIndex((cells) => cells.some((cell) => cell.some((word) => word.number === number)))
  return index < 0 ? null : { line: index + 1, text: textOfLine(page.lines[index]!) }
}
export const textOfLine = (cells: PageView['lines'][number]): string => cells.map((cell) => cell.map(({ text }) => text).filter(Boolean).join(' ')).filter(Boolean).join('   ')

/** A value that somebody has written into a form, and what it is called there. */
export interface Value {
  /** `Read the invoice › total` */
  name: string
  value: string | number
}

export interface Placed extends Value {
  /** The numbers of the words, for each place where it stands. */
  places: number[][]
  /** The numbers of the things on the page that say it, such as a note by hand or a chart (BLD-4). */
  pieces: number[]
  /** None of these words and things has to be looked at. */
  isSure: boolean
}
/** Its name on this page: a value that stands in the same places is the same one. */
export const keyOfPlaced = ({ places, pieces }: Pick<Placed, 'places' | 'pieces'>): string => [...places.map((place) => place.join(' ')), ...pieces.map((number) => `piece ${number}`)].join('|')

/** What stands in more places than that, such as a 10, says nothing about where it was read. */
const MOST_PLACES = 6
/** One sign alone stands everywhere. */
const FEWEST_SIGNS = 2
/** So few stand on many papers by chance: a 12 of a delivery note on an invoice too. */
const FEW_SIGNS = 3
/** Longer texts were written by the agent, and are not looked for. */
const MOST_SIGNS = 300
/** `1 234 567,89` in four words. */
const MOST_PARTS = 4
/** The languages in which months are looked for: those of the papers that come to a company in Europe. */
const LANGUAGES = ['en', 'de', 'fr', 'es', 'it', 'nl', 'pt', 'pl']

/** Letters and digits alone, so that a point, a gap or an accent makes no difference. */
const bare = (text: string): string => text.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

/** `704.31` for `0704.310`. */
function plain(whole: string, part = ''): string {
  const [left, right] = [whole.replace(/^0+(?=\d)/, ''), part.replace(/0+$/, '')]
  return right === '' ? left : `${left}.${right}`
}

/** The amounts that can be meant by what stands on paper: `1.250` is a thousand and more to one person, and one and a quarter to another. */
export function amountsIn(text: string): string[] {
  const digits = /\d[\d.,'’]*\d|\d/.exec(text)?.[0]
  // with a letter or a second number in it, such as `INV-2026-3464`, it is no amount
  if (digits === undefined || !/^[-+(]?(?:\p{Sc}|[A-Z]{3})?[-+]?$/u.test(text.slice(0, text.indexOf(digits))) || !/^[-)%.,;:*]*(?:\p{Sc}|[A-Z]{3})?[-)%.,;:*]*$/u.test(text.slice(text.indexOf(digits) + digits.length))) return []
  const last = Math.max(digits.lastIndexOf('.'), digits.lastIndexOf(','))
  if (last < 0) return isInThousands(digits) || !/['’]/.test(digits) ? [plain(digits.replace(/['’]/g, ''))] : []
  const [whole, part] = [digits.slice(0, last), digits.slice(last + 1)]
  const isOnly = !/[.,]/.test(whole)
  const found: string[] = []
  if ((isOnly || (!whole.includes(digits[last]!) && isInThousands(whole))) && /^\d+$/.test(part)) found.push(plain(whole.replace(/\D/g, ''), part))
  if (isInThousands(digits)) found.push(plain(digits.replace(/\D/g, '')))
  return [...new Set(found)]
}
const isInThousands = (digits: string): boolean => /^\d{1,3}(?:([.,'’])\d{3})(?:\1\d{3})*$/.test(digits) || /^\d+$/.test(digits)

/** The ways in which a day is written on paper, as `bare` leaves them. */
function writingsOf(year: string, month: string, day: string): Set<string> {
  const [m, d, y] = [String(Number(month)), String(Number(day)), year.slice(2)]
  const found = new Set([`${year}${month}${day}`, `${day}${month}${year}`, `${d}${m}${year}`, `${day}${month}${y}`, `${d}${m}${y}`])
  const at = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)))
  for (const language of LANGUAGES)
    for (const length of ['long', 'short'] as const) {
      const name = new Intl.DateTimeFormat(language, { month: length, day: 'numeric', timeZone: 'UTC' }).formatToParts(at).find(({ type }) => type === 'month')!.value
      for (const word of [bare(name), bare(name).slice(0, 3)])
        for (const one of [d, day]) for (const end of ['', ...(language === 'en' ? ['st', 'nd', 'rd', 'th'] : language === 'es' || language === 'pt' ? ['de'] : [])])
          for (const years of [year, ...(language === 'es' || language === 'pt' ? [`de${year}`] : []), y]) found.add(`${one}${end}${word}${years}`).add(`${word}${one}${end}${years}`)
    }
  return found
}

/** What is said on a page, made ready for looking for values in it. */
class Said {
  /** All words one after the other, bare. */
  readonly text: string
  /** Where each word begins in it. */
  private readonly starts = new Map<number, number>()
  private readonly ends = new Map<number, number>()
  constructor(readonly words: ReadonlyArray<{ number: number; text: string }>) {
    let text = ''
    for (const [index, word] of words.entries()) {
      const one = bare(word.text)
      if (one === '') continue
      this.starts.set(text.length, index)
      text += one
      this.ends.set(text.length, index)
    }
    this.text = text
  }
  /** Whole words alone: `12` does not stand in `2012`. */
  find(looked: string): number[][] {
    const found: number[][] = []
    for (let at = this.text.indexOf(looked); at >= 0 && found.length <= MOST_PLACES; at = this.text.indexOf(looked, at + 1)) {
      const [first, last] = [this.starts.get(at), this.ends.get(at + looked.length)]
      if (first !== undefined && last !== undefined) found.push(this.words.slice(first, last + 1).map(({ number }) => number))
    }
    return found
  }
  textAt(place: readonly number[]): string {
    return this.words.flatMap(({ number, text }) => (place.includes(number) ? text : [])).join(' ')
  }
  findAmount(looked: string): number[][] {
    const found: number[][] = []
    for (let first = 0; first < this.words.length && found.length <= MOST_PLACES; first++) {
      let text = this.words[first]!.text
      if (!/\d/.test(text)) continue
      for (let last = first; ; ) {
        if (amountsIn(text).includes(looked)) {
          found.push(this.words.slice(first, last + 1).map(({ number }) => number))
          first = last
          break
        }
        const next = this.words[++last]?.text
        // the thousands stand in words of their own
        if (next === undefined || last - first >= MOST_PARTS || !/^\d{3}(?!\d)/.test(next) || !/(?:^|\D)\d{1,3}$/.test(text)) break
        text += next
      }
    }
    return found
  }
}

/** What an agent reads behind a line with words that are not sure (`recognition/text.ts` of the Runtime). Some models copy it into what they give. */
const NOT_SURE = /\s*\[not sure: [^\]]*\]/g

type PieceOfPage = NonNullable<PageView['everything']>['pieces'][number]
/** What can be read in a thing on the page, word by word. */
function saidIn(content: PieceOfPage['content']): string {
  switch (content.kind) {
    case 'table':
      return content.rows.flat().join(' ')
    case 'chart':
      return [content.chart.title, ...content.chart.series, ...content.chart.rows.flatMap(({ name, values }) => [name, ...values.flatMap((value) => value ?? [])])].join(' ')
    case 'stamp':
      return `${content.text} ${content.day ?? ''}`
    case 'formula':
      return content.latex
    case 'signature':
      return ''
    default:
      return content.text
  }
}

/** Finds where the values stand on a page. A value that stands nowhere, or everywhere, is left out, and one that comes twice is there once. */
export function placesOf(page: PageView, values: readonly Value[]): Placed[] {
  const words = wordsOf(page)
  const byNumber = new Map(words.map((word) => [word.number, word]))
  // an agent that has read a word before a person corrected it has given what was read then
  const saids = [new Said(words)]
  if (words.some(({ corrected }) => corrected)) saids.push(new Said(words.map(({ number, text, corrected }) => ({ number, text: corrected?.was ?? text }))))
  // the same for what was found beside the words. Print that the first reading has too stands among its words
  const things = (page.everything?.pieces ?? []).flatMap(({ number, content, isSure, isUsed, corrected }) => {
    if (content.kind === 'print' && !isUsed) return []
    const texts = [...(corrected?.isGone ? [] : [saidIn(content)]), ...(corrected ? [saidIn(corrected.was)] : [])]
    return [{ number, isSure, says: texts.map((text) => new Said(text.split(/\s+/).map((word) => ({ number, text: word })))) }]
  })
  const found = new Map<string, Placed>()
  const looked = new Set<string>()
  for (const one of values) {
    if (looked.has(String(one.value))) continue
    looked.add(String(one.value))
    const places = new Map<string, number[]>()
    const value = typeof one.value === 'string' ? one.value.replace(NOT_SURE, '') : one.value
    for (const said of saids) for (const place of lookFor(said, value)) places.set(place.join(' '), place)
    // the agent says itself that it is one of the words that were not sure, so that one sign is enough
    if (value !== one.value && places.size === 0)
      for (const word of words) if ((word.corrected || !word.isSure) && bare(word.corrected?.was ?? word.text) === bare(String(value))) places.set(String(word.number), [word.number])
    const pieces = things.filter(({ says }) => says.some((said) => lookFor(said, value).length > 0))
    // what the first reading took for words there is said by the thing itself
    if (pieces.length > 0) for (const [key, place] of places) if (place.every((number) => byNumber.get(number)!.isReplaced)) places.delete(key)
    const count = places.size + pieces.length
    if (count === 0 || count > MOST_PLACES) continue
    const placed = { ...one, places: [...places.values()], pieces: pieces.map(({ number }) => number), isSure: [...places.values()].flat().every((number) => byNumber.get(number)!.isSure) && pieces.every(({ isSure }) => isSure) }
    const key = keyOfPlaced(placed)
    if (!found.has(key)) found.set(key, placed)
  }
  const all = [...found.values()]
  // a page on which none of the longer values stands is not the one from which they come, and the short ones stand there by chance
  const isLong = ({ value }: Value): boolean => bare(String(value)).length > FEW_SIGNS
  return all.some(isLong) || !values.some(isLong) ? all : []
}

function lookFor(said: Said, value: Value['value']): number[][] {
  const text = String(value).trim()
  const signs = bare(text)
  if (signs.length < FEWEST_SIGNS || text.length > MOST_SIGNS) return []
  const amount = /^[-+]?(\d+)(?:\.(\d+))?$/.exec(text)
  if (amount) {
    const looked = plain(amount[1]!, amount[2])
    // one digit alone stands everywhere, also as 7.00
    return looked.length < FEWEST_SIGNS ? [] : [...said.findAmount(looked), ...(typeof value === 'string' && amount[2] === undefined ? said.find(signs) : [])]
  }
  const [, year, month, day] = /^(\d{4})-(0[1-9]|1[0-2])-([0-2]\d|3[01])(?:T.*)?$/.exec(text) ?? []
  if (year && month && day) {
    // with the month first, a day is written with slashes: `03.04.2026` is never the 4th of March
    const american = [`${month}${day}${year}`, `${Number(month)}${Number(day)}${year}`].flatMap((writing) => said.find(writing)).filter((place) => said.textAt(place).includes('/'))
    return [...[...writingsOf(year, month, day)].flatMap((writing) => said.find(writing)), ...american]
  }
  return said.find(signs)
}

const MOST_VALUES = 1000
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** The texts and numbers in what somebody has written into a form, with the way to each: `lines › 2 › price`. */
export function valuesIn(value: unknown, nameOf: (way: readonly string[]) => string): Value[] {
  const found: Value[] = []
  const walk = (at: unknown, way: readonly string[]): void => {
    if (found.length >= MOST_VALUES || way.length > 20) return
    if (typeof at === 'string' || typeof at === 'number') found.push({ name: nameOf(way), value: at })
    else if (Array.isArray(at)) at.forEach((one, index) => walk(one, [...way, String(index + 1)]))
    else if (isObject(at)) for (const [field, one] of Object.entries(at)) walk(one, [...way, field])
  }
  walk(value, [])
  return found
}

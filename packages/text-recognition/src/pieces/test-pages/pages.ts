/**
 * The 200 made-up pages of the measurement (BLD-4), each with what stands on it: 100 delivery notes with writing, stamps, signatures and tick boxes, 40
 * reports with a chart, 40 calculations with a formula, and 20 pages with nothing but dirt. Page 17 is the same one on every machine. They are drawn when
 * they are needed, and what happens to a page on its way (it lies askew, somebody takes a photo, coffee) is in `weather.ts`.
 */
import type { Colours } from '../dots.ts'
import type { Chart, Piece, PieceContent, Place } from '../piece.ts'
import { Chance } from './chance.ts'
import formulas from './formulas.json'
import { HANDS } from './letters.ts'
import { type Colour, type Pen, Sheet } from './sheet.ts'
import { type Weather, weathered } from './weather.ts'
import { ARTICLES, CHART_WORDS, COMPANIES, dayOf, noteOf, type PageLanguage, PLACES, STAMPS, WORDS } from './words.ts'

export const TEST_PAGES = 200
export type TestPageKind = 'note' | 'chart' | 'formula' | 'empty'

export interface TestPage {
  number: number
  kind: TestPageKind
  language: PageLanguage
  /** What has happened to it. */
  weather: Weather
  picture: Colours
  /** By how many degrees it lies turned to the right in the picture. */
  angle: number
  /** What stands on it. Its places are those in the picture. Print is only named where a measurement asks for it. */
  pieces: Piece[]
}

const [WIDE, HIGH] = [1240, 1754]
const BLACK: Colour = [28, 28, 32]
const GREY: Colour = [90, 90, 96]
const INKS: readonly Colour[] = [[24, 44, 140], [30, 30, 40], [20, 60, 150], [60, 40, 110]]
const STAMP_INKS: readonly Colour[] = [[186, 30, 44], [36, 60, 170], [20, 120, 80], [120, 40, 140]]

/** 1 to 200 are those of the measurement. Those above are drawn in the same way with other words and values: to try things without learning the test by heart. */
export function testPage(number: number): TestPage {
  const chance = new Chance(number * 7919)
  const language: PageLanguage = number % 2 === 0 ? 'de' : 'en'
  const place = ((number - 1) % TEST_PAGES) + 1
  const kind: TestPageKind = place <= 100 ? 'note' : place <= 140 ? 'chart' : place <= 180 ? 'formula' : 'empty'
  const sheet = new Sheet(WIDE, HIGH, chance.of([[252, 252, 250], [249, 248, 242], [244, 245, 246]]))
  const pieces = { note: noteOn, chart: chartOn, formula: formulaOn, empty: () => [] }[kind](sheet, chance, language, number)
  return { number, kind, language, ...weathered(sheet, pieces, chance, kind === 'empty', number) }
}

/** A page beside the 200: a delivery note in English with two notes by hand in Chinese signs. */
export function testPageWithSigns(): TestPage {
  const chance = new Chance(7919)
  const sheet = new Sheet(WIDE, HIGH, [252, 252, 250])
  const print = printed(chance)
  const hand: Pen = { letters: 'signs', size: 64, colour: INKS[0]!, hand: chance }
  sheet.write('Delivery note 4711', 100, 150, print(44))
  sheet.write(`From: ${COMPANIES.en[0]}`, 100, 205, print(24, GREY))
  const pieces = ['六个木箱破损请查看', '数量合格'].map((text, i) => sure({ kind: 'handwriting', text }, sheet.write(text, 140, 420 + i * 150, hand)))
  sheet.write(WORDS.en.page, 540, 1690, print(18, GREY))
  return { number: 0, kind: 'note', language: 'en', ...weathered(sheet, pieces, chance, false, 1) }
}

/** One more: a delivery note with one thing of every kind on it, for tests that show a page, and for whoever wants to see all kinds beside each other. */
export function testPageWithEverything(): TestPage {
  const chance = new Chance(7927)
  const sheet = new Sheet(WIDE, HIGH, [252, 252, 250])
  const pen = (size: number, colour = BLACK): Pen => ({ letters: 'sans', size, colour })
  sheet.write('Delivery note 7731', 100, 150, pen(46))
  sheet.write('From: Example Lamps, Harbour Street 4', 100, 205, pen(24, GREY))
  const rows = [['Article', 'Pieces'], ['Lamp R7', '200'], ['Bulb E27', '600']]
  const [left, top, wide, high] = [100, 260, 620, 58]
  for (let i = 0; i <= rows.length; i++) sheet.line([[left, top + i * high], [left + wide, top + i * high]], 2, GREY)
  for (const x of [left, left + 420, left + wide]) sheet.line([[x, top], [x, top + rows.length * high]], 2, GREY)
  for (const [i, [article, count]] of rows.entries()) {
    sheet.write(article!, left + 18, top + (i + 0.68) * high, pen(26))
    sheet.write(count!, left + 438, top + (i + 0.68) * high, pen(26))
  }
  const table = sure({ kind: 'table', rows }, { x: left + wide / 2, y: top + (rows.length * high) / 2, w: wide, h: rows.length * high })
  const stamp = stampOf(sheet, { lines: ['RECEIVED', '11 Jan 2027'], day: '2027-01-11', colour: STAMP_INKS[0]!, angle: -9, round: 14 }, { x: 960, y: 370 })
  const text = '3 boxes wet, please look'
  const note = sure({ kind: 'handwriting', text }, sheet.write(text, 120, 560, { letters: 'hand-5', size: 58, colour: INKS[0]!, hand: chance, angle: -1.5 }))
  const isBroken = 'Is a box broken?'
  sheet.frame(115, 640, 30, 30, 3, BLACK)
  sheet.line([[118, 653], [128, 665], [148, 634]], 5, INKS[0]!)
  sheet.write(isBroken, 170, 666, pen(26))
  const tick = sure({ kind: 'tick', isOn: true, text: isBroken }, { x: 130, y: 655, w: 30, h: 30 })
  const power = formulas.find(({ latex }) => latex === 'P = U \\cdot I')!
  const formula = formulaAt(sheet, power, 130, 780, 0.036)
  sheet.write('Pieces by week', 170, 960, pen(28))
  const weeks = [40, 62, 80, 55].map((value, i) => ({ name: `W${i + 1}`, values: [value] }))
  const [axis, ground, tall] = [200, 1370, 340]
  for (let i = 0; i <= 5; i++) {
    const y = ground - (tall * i) / 5
    sheet.line([[axis, y], [axis + 560, y]], 1.4, i === 0 ? BLACK : [205, 205, 208])
    sheet.write(String(i * 20), axis - sheet.widthOf(String(i * 20), pen(22)) - 14, y + 8, pen(22))
  }
  for (const [i, { name, values: [value] }] of weeks.entries()) {
    sheet.box(axis + 30 + i * 140, ground - (tall * value!) / 100, 80, (tall * value!) / 100, [38, 140, 150])
    sheet.write(name, axis + 70 + i * 140 - sheet.widthOf(name, pen(22)) / 2, ground + 32, pen(22))
  }
  const chart = sure({ kind: 'chart', chart: { form: 'bars', title: 'Pieces by week', series: [''], rows: weeks, scale: 'axis' } }, { x: axis + 250, y: ground - tall / 2 + 5, w: 680, h: tall + 90 })
  sheet.line([[110, 1560], [560, 1560]], 2, BLACK)
  sheet.write('Signature', 110, 1594, pen(22, GREY))
  const signature = sure({ kind: 'signature', isThere: false }, { x: 335, y: 1530, w: 450, h: 90 })
  sheet.write('Page 2 of 3', 540, 1690, pen(18, GREY))
  return { number: 0, kind: 'note', language: 'en', ...weathered(sheet, [table, stamp, note, tick, formula, chart, signature], chance, false, 0) }
}

const sure = (content: PieceContent, place: Place): Piece => ({ ...content, place, certainty: 100 })

function printed(chance: Chance): (size: number, colour?: Colour) => Pen {
  const letters = chance.of(['sans', 'serif', 'sans', 'mono'] as const)
  return (size, colour = BLACK) => ({ letters, size: letters === 'mono' ? size * 0.86 : size, colour })
}

/** A small letter of one hand is half as high as that of another one with the same size. */
const HAND_SIZES: Readonly<Record<(typeof HANDS)[number], number>> = {
  'hand-1': 34, 'hand-2': 54, 'hand-3': 42, 'hand-4': 42, 'hand-5': 46, 'hand-6': 48, 'hand-7': 58, 'hand-8': 56, 'hand-9': 50, 'hand-10': 38, 'hand-11': 44, 'hand-12': 62,
}

function noteOn(sheet: Sheet, chance: Chance, language: PageLanguage, number: number): Piece[] {
  const words = WORDS[language]
  const print = printed(chance)
  const pieces: Piece[] = []
  const letters = HANDS[number % HANDS.length]!
  const hand: Pen = { letters, size: HAND_SIZES[letters] * chance.between(0.95, 1.15), colour: chance.of(INKS), hand: chance }
  sheet.write(`${words.note} ${chance.whole(1000, 9999)}`, 100, 150, print(44))
  sheet.write(`${words.from}: ${chance.of(COMPANIES[language])}`, 100, 205, print(24, GREY))
  sheet.write(`${chance.whole(10, 28)}.${chance.whole(10, 12)}.2026`, 940, 150, print(24))

  // a table: printed, and on every tenth page by hand
  const isByHand = number % 10 === 0
  const rows = [[words.article, words.pieces], ...chance.some(ARTICLES[language], chance.whole(2, 5)).map((article) => [article, String(chance.whole(1, 900))])]
  const pen = isByHand ? hand : print(26)
  const high = isByHand ? 78 : 58
  const [left, top, wide] = [100, 260, isByHand ? 720 : 1040]
  const line = (places: Array<[number, number]>) => sheet.line(isByHand ? places.map(([x, y]) => [x + chance.between(-3, 3), y + chance.between(-4, 4)]) : places, isByHand ? 3 : 2, isByHand ? hand.colour : GREY)
  for (let i = 0; i <= rows.length; i++) line([[left, top + i * high], [left + wide, top + i * high]])
  for (const x of [left, left + wide * 0.68, left + wide]) line([[x, top], [x, top + rows.length * high]])
  for (const [i, [article, count]] of rows.entries()) {
    sheet.write(article!, left + 18, top + (i + 0.68) * high, pen)
    sheet.write(count!, left + wide * 0.68 + 18, top + (i + 0.68) * high, pen)
  }
  pieces.push(sure({ kind: 'table', rows }, { x: left + wide / 2, y: top + (rows.length * high) / 2, w: wide, h: rows.length * high }))
  let y = top + rows.length * high + 60
  const sum = `${words.sum}: ${chance.whole(100, 9999)},${chance.whole(10, 99)} EUR`
  const sumAt = sheet.write(sum, 760, y, print(28))
  sheet.write(words.thanks, 100, y + 4, print(20, GREY))
  y += 90

  // what somebody wrote by hand: one or two lines, some across the print, some with a word crossed out
  const notes = number % 3 === 0 ? 2 : 1
  for (let i = 0; i < notes; i++) {
    const isAcross = number % 16 === 5 && i === 0
    const text = noteOf(chance, language)
    const at = sheet.write(text, chance.between(110, 200), isAcross ? y - 78 : y + hand.size, { ...hand, angle: chance.between(-2.5, 1.5) })
    pieces.push(sure({ kind: 'handwriting', text }, at))
    if (!isAcross) y += hand.size * 1.9
    if (number % 12 === 7 && i === 0) {
      const wrong = sheet.write(noteOf(chance, language).split(' ')[0]!, 900, y - hand.size * 0.4, hand)
      sheet.line([[wrong.x - wrong.w / 2 - 6, wrong.y + 3], [wrong.x + wrong.w / 2 + 8, wrong.y - 5]], 5, hand.colour)
      sheet.line([[wrong.x - wrong.w / 2 - 4, wrong.y - 6], [wrong.x + wrong.w / 2 + 6, wrong.y + 7]], 5, hand.colour)
    }
  }
  y += 40

  // tick boxes
  if (number % 2 === 1 || number % 4 === 0) {
    const isRound = number % 8 === 4
    for (const text of [words.whole, words.damaged, words.back]) {
      const isOn = chance.is(0.4)
      const side = 30
      if (isRound) sheet.ring(115 + side / 2, y + side / 2, side / 2, 3, BLACK)
      else sheet.frame(115, y, side, side, 3, BLACK)
      if (isOn && chance.is(0.5)) {
        sheet.line([[119, y + 5], [142, y + 27]], 5, hand.colour)
        sheet.line([[141, y + 4], [118, y + 26]], 5, hand.colour)
      } else if (isOn) sheet.line([[118, y + 13], [128, y + 25], [148, y - 6]], 5, hand.colour)
      sheet.write(text, 170, y + 26, print(26))
      pieces.push(sure({ kind: 'tick', isOn, text }, { x: 115 + side / 2, y: y + side / 2, w: side, h: side }))
      y += 56
    }
    y += 20
  }

  if (chance.is(0.55)) pieces.push(stampOn(sheet, chance, language, number % 9 === 2 ? { x: sumAt.x + 20, y: sumAt.y + 10 } : { x: chance.between(860, 960), y: chance.between(1120, 1330) }))

  // the line for the signature
  const lineY = 1540
  sheet.line([[110, lineY], [560, lineY]], 2, BLACK)
  sheet.write(words.signature, 110, lineY + 34, print(22, GREY))
  const isSigned = chance.is(0.5)
  if (isSigned) signOn(sheet, chance, hand.colour, 180, lineY - 24)
  pieces.push(sure({ kind: 'signature', isThere: isSigned }, { x: 335, y: lineY - 30, w: 450, h: 90 }))
  sheet.write(words.page, 540, 1690, print(18, GREY))
  return pieces
}

/** A made-up signature: loops and a long stroke, and no name. */
function signOn(sheet: Sheet, chance: Chance, colour: Colour, x: number, y: number): void {
  const [a, b, c] = [chance.between(0.5, 1), chance.between(0.2, 0.45), chance.between(18, 34)]
  const places = Array.from({ length: 70 }, (_, i): [number, number] => [x + i * chance.between(3.4, 4.2) + Math.sin(i * a) * 12, y - Math.sin(i * b) * c * (1 - i / 110) - Math.cos(i * a) * 12])
  sheet.line(places, 3.6, colour, 0.92)
}

function stampOn(sheet: Sheet, chance: Chance, language: PageLanguage, at: { x: number; y: number }): Piece {
  const colour = chance.of(STAMP_INKS)
  const [word, place] = [chance.of(STAMPS[language]), chance.of(PLACES[language])]
  const { written, day } = dayOf(chance, language)
  const angle = chance.between(-12, 12)
  const lines = [word, written, ...(chance.is(0.5) ? [place] : [])]
  return stampOf(sheet, { lines, day, colour, angle, round: chance.is(0.25) ? null : chance.is(0.5) ? 14 : 0 }, at)
}

/** `round`: that of its corners. Null: the stamp is a ring. */
function stampOf(sheet: Sheet, { lines, day, colour, angle, round }: { lines: readonly string[]; day: string; colour: Colour; angle: number; round: number | null }, at: { x: number; y: number }): Piece {
  const pens = lines.map((_, i): Pen => ({ letters: 'sans', size: i === 0 ? 40 : 30, colour, cover: 0.82, angle }))
  const [w, h] = [Math.max(...lines.map((line, i) => sheet.widthOf(line, pens[i]!))) + 60, 40 + lines.length * 42]
  if (round === null) for (const radius of [w * 0.62, w * 0.56]) sheet.ring(at.x, at.y, radius, 5, colour, 0.82)
  else sheet.frame(at.x - w / 2, at.y - h / 2, w, h, 6, colour, { angle, cover: 0.82, round })
  const turn = (angle * Math.PI) / 180
  for (const [i, line] of lines.entries()) {
    const [u, v] = [-sheet.widthOf(line, pens[i]!) / 2, -h / 2 + 52 + i * 42]
    sheet.write(line, at.x + u * Math.cos(turn) - v * Math.sin(turn), at.y + u * Math.sin(turn) + v * Math.cos(turn), pens[i]!)
  }
  return sure({ kind: 'stamp', text: lines.join(' '), day }, { ...at, w: round === null ? w * 1.24 : w, h: round === null ? w * 1.24 : h })
}

function formulaOn(sheet: Sheet, chance: Chance, language: PageLanguage, number: number): Piece[] {
  const words = WORDS[language]
  const print = printed(chance)
  const formula = formulas[(number - 1) % formulas.length]!
  sheet.write(`${words.calculation} ${chance.whole(1, 40)}`, 110, 170, print(40))
  sheet.write(`${words.we}:`, 110, 280, print(26))
  const scale = chance.between(0.034, 0.046)
  const y = 340
  const piece = formulaAt(sheet, formula, WIDE / 2 - (formula.width * scale) / 2, y, scale)
  const below = y + formula.height * scale + 70
  sheet.write(words.where, 110, below, print(26))
  sheet.write(words.result, 110, below + 44, print(26))
  sheet.write(words.page, 540, 1690, print(18, GREY))
  return [piece]
}

/** `x` and `y`: its left upper corner. */
function formulaAt(sheet: Sheet, { latex, path, width, height }: (typeof formulas)[number], x: number, y: number, scale: number): Piece {
  sheet.draw(path, x, y, scale, BLACK)
  return sure({ kind: 'formula', latex }, { x: x + (width * scale) / 2, y: y + (height * scale) / 2, w: width * scale, h: height * scale })
}

const BAR_COLOURS: readonly Colour[] = [[62, 110, 180], [214, 122, 48], [86, 150, 96], [150, 84, 140], [196, 172, 60]]
const FORMS = ['bars', 'lying', 'groups', 'lines', 'pie', 'bars', 'written', 'plain'] as const

function chartOn(sheet: Sheet, chance: Chance, language: PageLanguage, number: number): Piece[] {
  const { titles, months, places, years } = CHART_WORDS[language]
  const print = printed(chance)
  const words = WORDS[language]
  const form = FORMS[number % FORMS.length]!
  const title = `${chance.of(titles)} ${words.per}`
  sheet.write(`${words.report} ${chance.whole(1, 12)}/2026`, 110, 160, print(40))
  sheet.write(words.result, 110, 230, print(24))
  sheet.write(title, 170, 330, print(28))
  const colours = chance.some(BAR_COLOURS, 5)
  const isLying = form === 'lying'
  const names = isLying ? chance.some(places, chance.whole(3, 5)) : months.slice(0, chance.whole(4, form === 'groups' ? 5 : 8))
  const series = form === 'groups' || (form === 'lines' && chance.is(0.5)) ? [...years] : ['']
  const step = chance.of([5, 10, 20, 50, 100, 250])
  const steps = chance.whole(4, 6)
  const most = step * steps
  const value = () => Math.round(chance.between(0.12, 0.98) * most)
  const rows = names.map((name) => ({ name, values: series.map(value) }))
  const [left, top, wide, high] = [220, 390, 820, 460]
  const place: Place = { x: left + wide / 2 - 30, y: top + high / 2 + 10, w: wide + 160, h: high + 90 }
  if (form === 'pie') return [pieOn(sheet, chance, language, title, colours, print)]
  const hasNumbers = form !== 'plain'
  const pen = print(22)
  // the axis with its numbers, and the lines of the grid
  for (let i = 0; i <= steps; i++) {
    const text = String(i * step)
    if (isLying) {
      const x = left + (wide * i) / steps
      sheet.line([[x, top], [x, top + high]], 1.4, i === 0 ? BLACK : [205, 205, 208])
      sheet.write(text, x - sheet.widthOf(text, pen) / 2, top + high + 32, pen)
    } else if (hasNumbers) {
      const y = top + high - (high * i) / steps
      sheet.line([[left, y], [left + wide, y]], 1.4, i === 0 ? BLACK : [205, 205, 208])
      sheet.write(text, left - sheet.widthOf(text, pen) - 14, y + 8, pen)
    }
  }
  if (!hasNumbers) sheet.line([[left, top + high], [left + wide, top + high]], 2, BLACK)
  const slot = (isLying ? high : wide) / names.length
  for (const [i, { name, values }] of rows.entries()) {
    if (isLying) sheet.write(name, left - sheet.widthOf(name, pen) - 14, top + (i + 0.5) * slot + 8, pen)
    else sheet.write(name, left + (i + 0.5) * slot - sheet.widthOf(name, pen) / 2, top + high + 32, pen)
    if (form === 'lines') continue
    const thick = (slot * 0.68) / values.length
    for (const [k, one] of values.entries()) {
      const from = (i + 0.16) * slot + k * thick
      if (isLying) sheet.box(left, top + from, (wide * one) / most, thick, colours[k]!)
      else sheet.box(left + from, top + high - (high * one) / most, thick, (high * one) / most, colours[k]!)
      if (form === 'written') sheet.write(String(one), left + from + thick / 2 - sheet.widthOf(String(one), print(20)) / 2, top + high - (high * one) / most - 10, print(20))
    }
  }
  if (form === 'lines') {
    for (const [k] of series.entries()) {
      const points = rows.map(({ values }, i): [number, number] => [left + (i + 0.5) * slot, top + high - (high * values[k]!) / most])
      sheet.line(points, 4, colours[k]!)
      for (const [x, y] of points) sheet.box(x - 6, y - 6, 12, 12, colours[k]!)
    }
  }
  if (series.length > 1) {
    for (const [k, name] of series.entries()) {
      const x = left + 540 + k * 140
      sheet.box(x, 308, 22, 22, colours[k]!)
      sheet.write(name, x + 32, 328, pen)
    }
  }
  sheet.write(words.page, 540, 1690, print(18, GREY))
  const largest = Math.max(...rows.flatMap(({ values }) => values))
  const chart: Chart = {
    form: form === 'lines' ? 'lines' : 'bars', title, series, scale: hasNumbers ? 'axis' : 'none',
    rows: hasNumbers ? rows : rows.map(({ name, values }) => ({ name, values: values.map((one) => Math.round((one / largest) * 100)) })),
  }
  return [sure({ kind: 'chart', chart }, place)]
}

function pieOn(sheet: Sheet, chance: Chance, language: PageLanguage, title: string, colours: readonly Colour[], print: (size: number) => Pen): Piece {
  const names = chance.some(CHART_WORDS[language].places, chance.whole(3, 5))
  const shares = names.map(() => chance.between(1, 4))
  const all = shares.reduce((sum, one) => sum + one, 0)
  const [x, y, radius] = [480, 640, 220]
  let from = -Math.PI / 2
  const rows = names.map((name, i) => {
    const to = from + (shares[i]! / all) * 2 * Math.PI
    const steps = Math.ceil((to - from) * 40)
    sheet.area([[x, y], ...Array.from({ length: steps + 1 }, (_, k): [number, number] => [x + radius * Math.cos(from + ((to - from) * k) / steps), y + radius * Math.sin(from + ((to - from) * k) / steps)])], colours[i]!)
    from = to
    sheet.box(800, 500 + i * 56, 26, 26, colours[i]!)
    sheet.write(name, 844, 523 + i * 56, print(24))
    return { name, values: [Math.round((shares[i]! / all) * 1000) / 10] }
  })
  return sure({ kind: 'chart', chart: { form: 'pie', title, series: [''], rows, scale: 'percent' } }, { x: 610, y, w: 760, h: 480 })
}

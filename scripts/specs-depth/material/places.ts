/** Where the made-up material lies (docs/test-scenarios/depth/README.md), and where one of its words stands. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as XLSX from 'xlsx'

export const ROOT = join(import.meta.dir, '../../..')
export const MATERIAL_DIR = join(ROOT, 'docs/test-scenarios/depth')
export const SHOP_CODE_DIR = join(ROOT, 'infra/dev/fixtures/depth-shop')
export const HISTORY_FILE = join(ROOT, 'infra/dev/fixtures/depth-shop.history.json')

export const PRODUCT_IDS = ['invoice', 'shop'] as const
export type ProductId = (typeof PRODUCT_IDS)[number]

/** One place of a source, with the words that stand there. */
export interface Place {
  in: 'knowledge' | 'code' | 'tickets' | 'history'
  /** Below the folder of the product, or below the code of the shop. */
  file: string
  /** Of a text, from 1. */
  line?: number
  /** Of a transcript. */
  time?: string
  /** Of a table of Excel. */
  sheet?: string
  cell?: string
  /** The key of a ticket. */
  ticket?: string
  words: string
}

export function pathOf(product: ProductId, place: Pick<Place, 'in' | 'file'>): string {
  if (place.in === 'history') return HISTORY_FILE
  return place.in === 'code' ? join(SHOP_CODE_DIR, place.file) : join(MATERIAL_DIR, product, place.file)
}

/** The words of a picture are the ones of the page that it was made from (files.ts). */
const PICTURES: Record<string, string> = { 'sketch.png': 'sketch.html' }

const textOf = (path: string): string => readFileSync(path, 'utf8')
const withoutTags = (html: string): string => html.replace(/<style>.*?<\/style>/s, '').replaceAll(/<[^>]+>/g, '\n')

function wordsIn(product: ProductId, place: Place): string | null {
  const path = pathOf(product, place)
  if (place.sheet && place.cell) {
    const cell: unknown = XLSX.read(readFileSync(path)).Sheets[place.sheet]?.[place.cell]?.v
    return cell === undefined ? null : String(cell)
  }
  const page = PICTURES[place.file]
  if (page) return withoutTags(textOf(join(path, '..', page)))
  return place.line === undefined ? null : textOf(path).split('\n')[place.line - 1] ?? null
}

/** Why the words do not stand where the sheet says, or null when they do. */
export function wrongAt(product: ProductId, place: Place): string | null {
  const there = wordsIn(product, place)
  const at = `${place.file}${place.line ? `:${place.line}` : place.cell ? ` ${place.sheet}!${place.cell}` : ''}`
  if (there === null) return `${at} does not exist`
  if (!there.includes(place.words)) return `${at} does not say "${place.words}"`
  if (place.ticket && ticketAt(pathOf(product, place), place.line!) !== place.ticket) return `${at} is not in ${place.ticket}`
  if (place.time && timeAt(pathOf(product, place), place.line!) !== place.time) return `${at} was not said at ${place.time}`
  return null
}

/** The line on which these words stand, when it is one line only. */
export function lineOf(product: ProductId, place: Place): number {
  const lines = textOf(pathOf(product, place)).split('\n')
  const found = lines.flatMap((line, i) => (line.includes(place.words) && (!place.ticket || ticketAt(pathOf(product, place), i + 1) === place.ticket) ? [i + 1] : []))
  if (found.length !== 1) throw new Error(`"${place.words}" stands ${found.length} times in ${place.file}`)
  return found[0]!
}

const before = (path: string, line: number): string[] => textOf(path).split('\n').slice(0, line).toReversed()
const ticketAt = (path: string, line: number): string | undefined => before(path, line).flatMap(l => /"key": "(SHP-\d+)"/.exec(l)?.[1] ?? [])[0]
/** "07:05" for a cue that begins at 00:07:05. */
const timeAt = (path: string, line: number): string | undefined => before(path, line).flatMap(l => /^00:(\d\d:\d\d)\.\d{3} -->/.exec(l)?.[1] ?? [])[0]
export const timeOf = (product: ProductId, place: Place): string | undefined => timeAt(pathOf(product, place), place.line!)

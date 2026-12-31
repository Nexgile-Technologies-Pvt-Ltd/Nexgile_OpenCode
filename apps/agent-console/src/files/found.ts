/** What the page about a scan or a photo works out of everything that was found on it (BLD-4): which things are shown, where they lie, and how long until the page asks again. */
import { dayIn } from '../ui/time.ts'
import type { PageView } from './recognised.ts'

export type EverythingFound = NonNullable<PageView['everything']>
export type PieceView = EverythingFound['pieces'][number]

/** So often the page asks while something is being read. */
const SOON_MS = 3_000
const USUAL_MS = 30_000

/**
 * In the order of the page, and at the end those of which a person says that they are not there. Print that the first reading has read just as well stands
 * among the words of the page.
 */
export function piecesShown({ everything }: Pick<PageView, 'everything'>): PieceView[] {
  const all = (everything?.pieces ?? []).filter(({ content, isUsed, corrected }) => content.kind !== 'print' || isUsed || corrected !== null)
  return [...all.filter(({ corrected }) => corrected?.isGone !== true), ...all.filter(({ corrected }) => corrected?.isGone === true)]
}

/** The thing that lies at a place of the page, such as that of a click. Of several, the smallest: a note in a table is the note. */
export function pieceAt(page: Pick<PageView, 'everything' | 'angle'>, x: number, y: number): PieceView | null {
  const turn = (-page.angle * Math.PI) / 180
  const at = piecesShown(page).filter((piece) => {
    const [dx, dy] = [x - piece.x, y - piece.y]
    return piece.corrected?.isGone !== true && Math.abs(dx * Math.cos(turn) - dy * Math.sin(turn)) <= piece.w / 2 && Math.abs(dx * Math.sin(turn) + dy * Math.cos(turn)) <= piece.h / 2
  })
  return at.sort((a, b) => a.w * a.h - b.w * b.h)[0] ?? null
}

export const isComing = (state: EverythingFound['state'] | undefined): boolean => state === 'open' || state === 'reading'
export const askAgainIn = (state: EverythingFound['state'] | undefined): number => (isComing(state) ? SOON_MS : USUAL_MS)

export const sureIn = (language: string, certainty: number): string => new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 0 }).format(certainty / 100)

/** Whether a text has this day as people write it, whatever stands between its parts: then nobody has to hear it a second time. */
export const saysDay = (text: string, day: string): boolean => (['en', 'de'] as const).some((language) => ` ${plainOf(text)} `.includes(` ${plainOf(dayIn(language, day))} `))
const plainOf = (text: string): string => text.toLocaleLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ')

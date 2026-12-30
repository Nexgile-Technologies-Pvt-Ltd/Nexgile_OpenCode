/**
 * How large each box of the picture is. Nothing is measured in the page, so the same package gives the same picture on every screen, with
 * every font and before anything is drawn. The number of lines of a title is estimated a little too high, and the page cuts what is longer
 * (`-webkit-line-clamp`), so no text can leave its box. The whole text is in the side page and in the list.
 */
import { isError, type PictureLane, type PictureStep } from './picture.ts'

export const CARD = { width: 272, padX: 14, padY: 10, head: 20, titleLine: 20, line: 18, gap: 6 } as const
export const LANE = { pad: 16, titleLine: 20, line: 18, gap: 4 } as const
const MOST_TITLE_LINES = 8

/** The width of a character in parts of the font's size: a little more than Inter and the usual fonts for other scripts have. */
function widthOf(char: string): number {
  if (/\p{Mark}|\u200d|\ufe0f/u.test(char)) return 0
  if (/\p{Extended_Pictographic}|\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}|[\u3000-\u303f\uff00-\uffef]/u.test(char)) return 1.35
  if (/[mwMW@%—]/.test(char)) return 0.95
  if (/\p{Lu}/u.test(char)) return 0.74
  if (/[ijlt.,:;'!|()[\]f\- ]/.test(char)) return 0.38
  return 0.61
}

/** How many lines a text takes at the most in a box of this width, broken between words, and inside those that are longer than a line. */
export function linesOfText(text: string, width: number, size: number): number {
  let lines = 1
  let used = 0
  for (const word of text.trim().split(/\s+/)) {
    const wide = [...word].reduce((sum, char) => sum + widthOf(char), 0) * size
    const space = used === 0 ? 0 : widthOf(' ') * size
    if (used > 0 && used + space + wide > width) {
      lines++
      used = 0
    }
    if (wide > width) {
      lines += Math.ceil(wide / (width - size)) - 1
      used = width
    } else used += (used === 0 ? 0 : space) + wide
  }
  return lines
}

const titleLines = (title: string, width: number): number => Math.min(MOST_TITLE_LINES, linesOfText(title, width, 14))

/** The lines below the title: how many each fact of a step may take. The order is the one of the card. */
export type FactName = 'what' | 'limit' | 'approval' | 'when' | 'circle' | 'finding'
const WHAT_LINES: Partial<Record<string, number>> = { ask: 3, each: 2, repeat: 2, wait: 2, data: 2, classify: 2, rank: 2, improve: 3, plan: 7, computer: 2, workbench: 2 }

export function factsOf(step: PictureStep): { name: FactName; lines: number }[] {
  const facts: { name: FactName; lines: number }[] = [{ name: 'what', lines: step.known ? (WHAT_LINES[step.known] ?? 1) : 2 }]
  if (step.known === 'action') facts.push({ name: 'limit', lines: 2 }, { name: 'approval', lines: 2 })
  if (step.when) facts.push({ name: 'when', lines: 2 })
  if (step.circle) facts.push({ name: 'circle', lines: 2 })
  if (step.findings.some(isError)) facts.push({ name: 'finding', lines: 2 })
  return facts
}

export interface CardSize {
  width: number
  height: number
  titleLines: number
}

export function cardSize(step: PictureStep): CardSize {
  const lines = titleLines(step.title, CARD.width - 2 * CARD.padX)
  const facts = factsOf(step).reduce((sum, fact) => sum + CARD.gap + fact.lines * CARD.line, 0)
  return { width: CARD.width, titleLines: lines, height: 2 * CARD.padY + CARD.head + CARD.gap + lines * CARD.titleLine + facts }
}

/** The card of a step in a run: one line below the title says how it went, and at a loop another one which of its rounds are shown. */
export function runCardSize({ title, known }: Pick<PictureStep, 'title' | 'known'>): CardSize {
  const lines = titleLines(title, CARD.width - 2 * CARD.padX)
  const facts = known === 'each' || known === 'repeat' ? 2 : 1
  return { width: CARD.width, titleLines: lines, height: 2 * CARD.padY + CARD.head + CARD.gap + lines * CARD.titleLine + facts * (CARD.gap + CARD.line) }
}

/** The words above a lane. The steps of `each` and `repeat` have none: their condition stands in the head of the frame. */
export function laneHead(lane: PictureLane): { height: number; titleLines: number; whenLines: number } {
  if (lane.kind === 'body') return { height: 0, titleLines: 0, whenLines: 0 }
  const lines = lane.kind === 'branch' ? titleLines(lane.title, CARD.width) : lane.kind === 'otherwise' && lane.title ? titleLines(lane.title, CARD.width) : 1
  const whenLines = lane.when ? 2 : lane.kind === 'failure' ? 1 : 0
  return { titleLines: lines, whenLines, height: lines * LANE.titleLine + (whenLines > 0 ? LANE.gap + whenLines * LANE.line : 0) + LANE.pad }
}

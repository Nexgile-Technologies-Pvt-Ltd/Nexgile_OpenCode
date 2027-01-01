/** What the view does without a page: which step comes next by a key, what a search finds, how large the picture is shown. */
import { lookedFor } from '@nexgile/agent-spec/signs'
import type { Picture, PictureStep } from './picture.ts'

export const ZOOMS = [0.25, 0.33, 0.5, 0.67, 0.8, 1, 1.25, 1.5, 2] as const
export const clampZoom = (zoom: number): number => Math.min(ZOOMS.at(-1)!, Math.max(ZOOMS[0], zoom))
/** The next size up or down. */
export const nextZoom = (zoom: number, by: 1 | -1): number =>
  (by === 1 ? ZOOMS.find((one) => one > zoom + 0.001) : ZOOMS.findLast((one) => one < zoom - 0.001)) ?? clampZoom(zoom)
/** The whole width, but never so small at the start that nobody can read it. */
export const startZoom = (width: number, room: number): number => (room <= 0 ? 1 : Math.min(1, Math.max(0.67, room / width)))
export const fitZoom = (size: { width: number; height: number }, room: { width: number; height: number }): number =>
  clampZoom(Math.min(1, room.width / size.width, room.height / size.height))
/** What is free on a sheet of A4 or Letter, upright, below the title of a page. */
const SHEET = { width: 640, height: 780 }
/** On paper, which does not scroll: whole on one sheet, as long as that can be read. A long picture is as wide as the sheet and goes on on the next one. */
export const paperZoom = ({ width, height }: { width: number; height: number }): number => {
  const wide = Math.min(1, SHEET.width / width)
  const whole = Math.min(wide, SHEET.height / height)
  return whole >= 0.5 ? whole : wide
}

/**
 * A size of the picture for the page. The arrangement counts in the pixels of a browser with letters of the usual size; who has larger ones
 * in the browser's settings gets a larger picture.
 */
export const rem = (size: number): string => `${size / 16}rem`
/** How many pixels of the page one of the arrangement is. */
export const pixel = (): number => (Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16) / 16

/** Below this width of the window the list is shown, unless somebody asks for the picture: on a phone, and in a browser at 200%. The classes `min-[50rem]:` go with it. */
export const PICTURE_WIDTH = '50rem'

export type Move = 'next' | 'previous' | 'first' | 'last' | 'beside' | 'before'
export const MOVES: Readonly<Record<string, Move>> = { ArrowDown: 'next', ArrowUp: 'previous', Home: 'first', End: 'last', ArrowRight: 'beside', ArrowLeft: 'before' }

/**
 * Down and up go through all steps in the order of the file, so each one can be reached. Right and left go to the next lane: from a branch
 * to the one beside it, and from a step to what is done when it fails.
 */
export function moveFrom(picture: Picture, key: string | null, move: Move): string | null {
  const { steps } = picture
  if (steps.length === 0) return null
  const index = steps.findIndex((step) => step.key === key)
  if (index < 0) return steps[0]!.key
  switch (move) {
    case 'first': return steps[0]!.key
    case 'last': return steps.at(-1)!.key
    case 'next': return steps[Math.min(index + 1, steps.length - 1)]!.key
    case 'previous': return steps[Math.max(index - 1, 0)]!.key
    case 'beside':
    case 'before': return laneBeside(picture, steps[index]!, move === 'beside' ? 1 : -1) ?? key
  }
}

function laneBeside(picture: Picture, step: PictureStep, by: 1 | -1): string | null {
  const failure = step.failure?.steps[0]?.key
  if (by === 1 && failure) return failure
  for (const owner of picture.steps.toReversed()) {
    const lanes = [...owner.lanes, ...(owner.failure ? [owner.failure] : [])]
    const at = lanes.findIndex((lane) => step.key.startsWith(`${lane.key}.`))
    if (at < 0) continue
    if (owner.failure && lanes[at] === owner.failure) return by === -1 ? owner.key : null
    for (let next = at + by; next >= 0 && next < owner.lanes.length; next += by) {
      const first = owner.lanes[next]!.steps[0]
      if (first) return first.key
    }
    // The outermost branch on this side: the one around it decides
  }
  return null
}

/** The steps that a search finds, in their order. Each word has to be there. */
export function findSteps(texts: ReadonlyMap<string, string>, query: string): string[] {
  const words = lookedFor(query).split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  return [...texts].filter(([, text]) => {
    const all = lookedFor(text)
    return words.every((word) => all.includes(word))
  }).map(([key]) => key)
}

/** The keys of the steps around a step, from the outside to the inside. */
export const around = (picture: Picture, key: string): PictureStep[] => picture.steps.filter((step) => key.startsWith(`${step.key}.`))

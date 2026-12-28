/**
 * Where the browsers of a film stand (CWK-5). An application is often looked at in two sizes, a wide window and one of a phone: once both were seen they
 * stand beside each other, each with what it showed last. Two browsers of one size share its place, with their name under it.
 */

export interface Size {
  width: number
  height: number
}
export interface Box extends Size {
  x: number
  y: number
}
/** `wide`: a window of a computer or a tablet. `narrow`: one of a phone. */
export type Place = 'wide' | 'narrow'

export const FILM_SIZE: Size = { width: 1280, height: 720 }
/** The largest picture that a browser is asked for. */
export const SHOT_BOX = { maxWidth: 1280, maxHeight: 800 } as const
const EDGE = 40
const NAME_HEIGHT = 32

/** A page narrower than this (CSS pixels) is one of a phone. */
const NARROW_BELOW = 600

const even = (n: number): number => Math.max(2, Math.round(n / 2) * 2)
export const placeOf = (pageWidth: number): Place => (pageWidth < NARROW_BELOW ? 'narrow' : 'wide')

export interface FilmLayout extends Size {
  /** Each place while the other was not seen yet. */
  alone: Partial<Record<Place, Box>>
  /** Both places, once both were seen. */
  both?: Record<Place, Box>
  /** Whether a browser's name stands under its place. */
  named: boolean
}

const within = (size: Size, box: Box): Box => {
  const scale = Math.min(box.width / size.width, box.height / size.height)
  const [width, height] = [Math.round(size.width * scale), Math.round(size.height * scale)]
  return { x: Math.round(box.x + (box.width - width) / 2), y: Math.round(box.y + (box.height - height) / 2), width, height }
}

/** The film of pictures of these sizes. One browser in one size fills it. */
export function layoutOf(shots: ReadonlyArray<Size & { view: string; place: Place }>): FilmLayout {
  const largest: Partial<Record<Place, Size>> = {}
  for (const { place, width, height } of shots) {
    const now = largest[place]
    if (!now || width * height > now.width * now.height) largest[place] = { width, height }
  }
  const { wide, narrow } = largest
  const named = new Set(shots.map((shot) => shot.view)).size > 1
  const only = wide ?? narrow
  if (!only) return { ...FILM_SIZE, alone: {}, named }
  if (!named && (!wide || !narrow)) {
    const scale = Math.min(1, SHOT_BOX.maxWidth / only.width, SHOT_BOX.maxHeight / only.height)
    const size = { width: even(only.width * scale), height: even(only.height * scale) }
    return { ...size, alone: { [wide ? 'wide' : 'narrow']: { x: 0, y: 0, ...size } }, named }
  }
  const room: Box = { x: EDGE, y: EDGE, width: FILM_SIZE.width - 2 * EDGE, height: FILM_SIZE.height - 2 * EDGE - (named ? NAME_HEIGHT : 0) }
  const alone: FilmLayout['alone'] = { ...(wide ? { wide: within(wide, room) } : {}), ...(narrow ? { narrow: within(narrow, room) } : {}) }
  if (!wide || !narrow) return { ...FILM_SIZE, alone, named }
  // as high as each other, so that both fill the room together
  const ratios = { wide: wide.width / wide.height, narrow: narrow.width / narrow.height }
  const height = Math.min(room.height, (room.width - EDGE) / (ratios.wide + ratios.narrow))
  const [left, right] = [Math.round(height * ratios.wide), Math.round(height * ratios.narrow)]
  const x = Math.round((FILM_SIZE.width - left - EDGE - right) / 2)
  const y = Math.round(room.y + (room.height - height) / 2)
  return {
    ...FILM_SIZE, alone, named,
    both: { wide: { x, y, width: left, height: Math.round(height) }, narrow: { x: x + left + EDGE, y, width: right, height: Math.round(height) } },
  }
}

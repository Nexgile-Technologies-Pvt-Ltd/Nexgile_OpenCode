/**
 * IMP-7: the files of an oddity as a person names them in a form (docs/specs/oddities.md): the repository, the file, and
 * its lines as "12" or "12-20"; without lines the whole file. The server reads them and says which it cannot use.
 */
import { OPEN_POINT_LIMITS, REQUIREMENT_SOURCE_LIMITS, type OpenPointCode, type OpenPointCodeBody } from '@nexgile/platform-client'

type Translate = (key: string, values?: Record<string, unknown>) => string
type Said = { key: string; values?: Record<string, unknown> }

export interface PlaceValues {
  /** Tells one place from another while the form is open. */
  id: string
  /** `owner/name`; empty for the project's first one. */
  repository: string
  path: string
  lines: string
}
export interface PlaceFaults {
  path?: Said
  lines?: Said
}

let made = 0
export const emptyPlace = (repository = ''): PlaceValues => ({ id: `place-${++made}`, repository, path: '', lines: '' })
const linesText = (from: number | null, to: number | null) => (from === null ? '' : to === null || to === from ? String(from) : `${from}-${to}`)
export const placeOf = (code: Pick<OpenPointCode, 'repository' | 'path' | 'lineFrom' | 'lineTo'>): PlaceValues => ({ ...emptyPlace(code.repository), path: code.path, lines: linesText(code.lineFrom, code.lineTo) })

/** "12", "12-20" or "12 – 20"; null for none, undefined for something else. */
export function linesOf(text: string): { from: number; to: number } | null | undefined {
  if (text.trim() === '') return null
  const found = /^\s*(\d{1,8})(?:\s*[-–—:]\s*(\d{1,8}))?\s*$/.exec(text)
  if (!found) return undefined
  const from = Number(found[1])
  const to = found[2] === undefined ? from : Number(found[2])
  return from >= 1 && to >= from ? { from, to } : undefined
}

/** A path as a person copies it: without a leading `./` or `/`. */
const pathOf = (text: string) => text.trim().replace(/^(?:\.?\/)+/, '')
/** Nothing was typed into it: it is not sent. */
export const isEmptyPlace = (p: PlaceValues): boolean => p.path.trim() === '' && p.lines.trim() === ''

export function checkPlace(p: PlaceValues): PlaceFaults {
  if (isEmptyPlace(p)) return {}
  const faults: PlaceFaults = {}
  const path = pathOf(p.path)
  if (path === '') faults.path = { key: 'specs.oddities.place.pathMissing' }
  else if (path.length > REQUIREMENT_SOURCE_LIMITS.codePathChars || path.endsWith('/') || path.split('/').includes('..')) faults.path = { key: 'specs.oddities.place.pathWrong' }
  const lines = linesOf(p.lines)
  const max = REQUIREMENT_SOURCE_LIMITS.codeLines
  if (lines === undefined) faults.lines = { key: 'specs.oddities.place.linesWrong' }
  else if (lines && lines.to - lines.from + 1 > max) faults.lines = { key: 'specs.oddities.place.linesMany', values: { max } }
  return faults
}
export const placesSound = (places: readonly PlaceValues[]): boolean => places.every((p) => Object.keys(checkPlace(p)).length === 0)

/** The request of places that `checkPlace` finds nothing wrong with, and which place of the form each is. */
export function placeBodies(places: readonly PlaceValues[]): { code: OpenPointCodeBody[]; ids: string[] } {
  const named = places.filter((p) => !isEmptyPlace(p))
  return {
    code: named.map((p) => {
      const lines = linesOf(p.lines)
      return { ...(p.repository ? { repository: p.repository } : {}), path: pathOf(p.path), ...(lines ? { lineFrom: lines.from, lineTo: lines.to } : {}) }
    }),
    ids: named.map((p) => p.id),
  }
}
/** Whether the places say something else than those the point has. */
export const placesChanged = (places: readonly PlaceValues[], code: readonly OpenPointCode[]): boolean =>
  JSON.stringify(placeBodies(places).code) !== JSON.stringify(placeBodies(code.map(placeOf)).code)

export const mayAddPlace = (places: readonly PlaceValues[]): boolean => places.length < OPEN_POINT_LIMITS.codePlaces

/** "src/export/orders.ts, lines 2 to 4", in the reader's words. */
export function placeWords(p: Pick<OpenPointCode, 'path' | 'lineFrom' | 'lineTo'>, t: Translate): string {
  if (p.lineFrom === null) return p.path
  const to = p.lineTo ?? p.lineFrom
  return to > p.lineFrom
    ? t('specs.oddities.place.atLines', { path: p.path, from: p.lineFrom, to })
    : t('specs.oddities.place.atLine', { path: p.path, line: p.lineFrom })
}

/**
 * The words and rules of the pages of clickable designs and slides (KNW-5, docs/specs/clickable-designs.md), without React: what the
 * address says of a drawing, how its criteria are called, which numbers its comments have, what a person may upload, and the sentence of a
 * refusal.
 */
import { DRAWINGS_LIMITS, type Drawing, type DrawingComment, type DrawingDetail, type DrawingKind, type DrawingVersion } from '@nexgile/platform-client'
import { marksOfDrawing, slidesOfDrawing } from '@nexgile/spec-model/drawings'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { codeOf, detailNumber, detailString, reasonOf } from '../../shell/errors'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { fileText } from '../file-text'
import type { DrawingPin } from './bridge'
import { DRAWING_SIZES, type DrawingSize } from './sizes'

export const DRAWINGS_FLAG = 'specs.drawings'

/** The documents that can have drawings (`DRAWN_KINDS` of the service). */
export const DRAWN_KINDS: readonly SpecDocumentKind[] = ['requirements', 'bugfix', 'feature', 'design', 'system_design', 'product', 'steering']

export type T = (key: string, values?: Record<string, unknown>) => string

export const KIND_KEYS: Readonly<Record<DrawingKind, string>> = { clickable: 'specs.drawings.kind.clickable', slides: 'specs.drawings.kind.slides' }

// ---- the address ----

/** What the page shows of a drawing. It stands in the address, so a reload and a second tab show the same. */
export interface DrawingView {
  /** Null: the newest one that the person sees. */
  version: number | null
  /** Null: the one that suits it (`firstSizeOf`). */
  size: DrawingSize | null
  /** The criterion whose parts are marked. */
  criterion: string | null
  slide: number
}

export const START_VIEW: DrawingView = { version: null, size: null, criterion: null, slide: 1 }
const wholeOf = (value: string | null, max: number): number | null => (value !== null && /^\d{1,6}$/.test(value) && Number(value) >= 1 && Number(value) <= max ? Number(value) : null)

export function drawingViewOf(search: string): DrawingView {
  const query = new URLSearchParams(search)
  const size = query.get('size')
  const criterion = query.get('criterion')
  return {
    version: wholeOf(query.get('version'), 100_000),
    size: size !== null && Object.hasOwn(DRAWING_SIZES, size) ? (size as DrawingSize) : START_VIEW.size,
    criterion: criterion !== null && /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(criterion) ? criterion : null,
    slide: wholeOf(query.get('slide'), DRAWINGS_LIMITS.slides) ?? 1,
  }
}

/** The part of the address after the path: nothing of what is so anyway. What else stands in `search` stays. */
export function searchOfView(view: DrawingView, search = ''): string {
  const query = new URLSearchParams(search)
  const say = (name: string, value: string | null) => (value === null ? query.delete(name) : query.set(name, value))
  say('version', view.version === null ? null : String(view.version))
  say('size', view.size)
  say('criterion', view.criterion)
  say('slide', view.slide === 1 ? null : String(view.slide))
  const text = query.toString()
  return text ? `?${text}` : ''
}

// ---- what is known of a drawing ----

/** The version that shows: the one of the address when it is there, else the newest. */
export const shownVersion = (drawing: Pick<DrawingDetail, 'versions'>, asked: number | null): DrawingVersion => drawing.versions.find((v) => v.number === asked) ?? drawing.versions[0]!

/**
 * The size in which it opens. The screens of a requirement are tried on a phone first. A page that is of no requirement and whose parts carry
 * no criterion shows something else, such as pictures that explain a system: it needs the room of a computer (#1955).
 */
export const firstSizeOf = (drawing: Pick<Drawing, 'requirement'>, version: Pick<DrawingVersion, 'marks'>): DrawingSize => (drawing.requirement === null && version.marks.length === 0 ? 'computer' : 'phone')

/** What it draws: the requirement, or the whole document. */
export function drawnOf({ document, requirement }: Pick<Drawing, 'document' | 'requirement'>): string | null {
  if (!document) return null
  return requirement === null ? document.title : `${document.title} ${requirement}`
}

export interface ShownCriterion {
  id: string
  text: string
}
/** The criteria that the parts of this version carry, in the order of the requirement, and those that no part carries. */
export function criteriaOf(drawing: Pick<DrawingDetail, 'kind' | 'criteria'>, version: Pick<DrawingVersion, 'marks'>): { shown: ShownCriterion[]; missing: ShownCriterion[] } {
  // slides tell something: nobody expects each criterion on them
  if (drawing.kind === 'slides') return { shown: [], missing: [] }
  const marks = new Set(version.marks)
  return { shown: drawing.criteria.filter((c) => marks.has(c.id)), missing: drawing.criteria.filter((c) => !marks.has(c.id)) }
}

/** The comments in the order in which they were written, each with its number: it stays when another one is done. */
export function numberedComments(comments: readonly DrawingComment[]): Array<DrawingComment & { number: number }> {
  return comments.map((comment, i) => ({ ...comment, number: i + 1 }))
}

/** The numbers in the drawing: the comments at a place that wait for an answer, and the one that the person looks at. */
export function pinsOf(comments: ReadonlyArray<DrawingComment & { number: number }>, label: (comment: DrawingComment & { number: number }) => string, chosen: string | null): DrawingPin[] {
  return comments.flatMap((comment) => (comment.place && (comment.doneAt === null || comment.id === chosen)
    ? [{ id: comment.id, number: comment.number, label: label(comment), x: comment.place.x, y: comment.place.y, slide: comment.place.slide, isOpen: comment.doneAt === null }]
    : []))
}

// ---- a page of one's own ----

export type PageFault = 'type' | 'tooLarge' | 'empty' | 'notText' | 'gone'
export const PAGE_FAULT_KEYS: Readonly<Record<PageFault, string>> = {
  type: 'specs.drawings.upload.fault.type',
  tooLarge: 'specs.drawings.upload.fault.tooLarge',
  empty: 'specs.drawings.upload.fault.empty',
  notText: 'specs.drawings.upload.fault.notText',
  gone: 'specs.project.errors.fileGone',
}

/** What the browser can say of a file before it is sent; the service looks at the page itself. */
export function pageFault(file: Pick<File, 'name' | 'size'>): PageFault | null {
  if (!/\.html?$/i.test(file.name)) return 'type'
  if (file.size === 0) return 'empty'
  return file.size > DRAWINGS_LIMITS.htmlBytes ? 'tooLarge' : null
}

/** The text of the file, or what is wrong with it. */
export async function readPage(file: File): Promise<{ html: string } | PageFault> {
  const wrong = pageFault(file)
  if (wrong) return wrong
  try {
    const html = await fileText(file, { isPage: true })
    return html === null ? 'notText' : html.trim() === '' ? 'empty' : { html }
  } catch {
    return 'gone'
  }
}

/** How a page says that it is in UTF-8, where a browser looks for it. */
const SAYS_UTF_8 = /<meta\b[^>]*?\bcharset\s*=\s*["']?\s*utf-?8\b/i
/**
 * The page as a file for somebody's own computer. There nobody says any more that it is in UTF-8: one that does not say so itself, or that names
 * what an old program wrote it in, would show "RÃ¼ckgabe". The sign at the start of the file counts before all that, for browsers and editors.
 */
export const pageToSave = (html: string): string => (!/[\u0080-\uffff]/.test(html) || SAYS_UTF_8.test(html.slice(0, 1_000)) ? html : `\ufeff${html}`)

export const nameOfFile = (name: string): string => name.replace(/\.html?$/i, '').replace(/[_\s]+/g, ' ').trim().slice(0, DRAWINGS_LIMITS.titleChars).replace(/[\uD800-\uDBFF]$/, '')
/** A page with slides in it is slides, unless the person says otherwise. */
export const kindOfPage = (html: string): DrawingKind => (slidesOfDrawing(html) > 0 && marksOfDrawing(html).length === 0 ? 'slides' : 'clickable')

// ---- refusals ----

/** `stale`: the page shows what is not so any more, and reads again. */
export interface DrawingProblem extends SpecsProblem {
  stale?: boolean
}

const PAGE_REASONS: Readonly<Record<string, string>> = {
  empty: PAGE_FAULT_KEYS.empty,
  not_html: PAGE_FAULT_KEYS.type,
  not_text: PAGE_FAULT_KEYS.notText,
  secret: 'specs.drawings.upload.fault.secret',
  no_slides: 'specs.drawings.upload.fault.noSlides',
  too_many_slides: 'specs.drawings.upload.fault.tooManySlides',
}
const LIMIT_KEYS: Readonly<Record<string, string>> = {
  drawings_per_project: 'specs.drawings.errors.tooMany',
  drawing_versions: 'specs.drawings.errors.tooManyVersions',
  drawing_comments: 'specs.drawings.errors.tooManyComments',
}

export function drawingProblem(error: unknown): DrawingProblem {
  const code = codeOf(error)
  const reason = reasonOf(error)
  if (code === 'feature_disabled') return { key: 'specs.drawings.errors.off', stale: true }
  if (code === 'payload_too_large' || (code === 'validation_failed' && reason === 'too_large')) return { key: PAGE_FAULT_KEYS.tooLarge, values: { max: DRAWINGS_LIMITS.htmlBytes / 1024 / 1024 } }
  if (code === 'validation_failed' && reason !== undefined && Object.hasOwn(PAGE_REASONS, reason)) return { key: PAGE_REASONS[reason]!, values: { max: DRAWINGS_LIMITS.slides } }
  if (code === 'conflict' && reason === 'newer_version') return { key: 'specs.drawings.errors.newer', stale: true }
  const limit = code === 'limit_reached' ? detailString(error, 'limit') : undefined
  if (limit !== undefined && Object.hasOwn(LIMIT_KEYS, limit)) return { key: LIMIT_KEYS[limit]!, values: { max: detailNumber(error, 'max') ?? 0 } }
  const problem = specsProblem(error)
  return problem.gone || problem.notAllowed ? { ...problem, stale: true } : problem
}

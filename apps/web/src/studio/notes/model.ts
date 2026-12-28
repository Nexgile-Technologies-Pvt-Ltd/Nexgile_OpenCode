/**
 * Notes on the picture of a workflow (FLW-8, docs/agents/notes.md) without a page: where each one stands, what its card says, and the change
 * of the package that each thing a person does with one is. A note never covers a step: what would is moved aside when it is drawn, and the
 * file keeps the place that the person chose.
 */
import type { Command } from '@nexgile/agent-spec/edit'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { notesIn } from '@nexgile/agent-spec/notes'
import { filePath, NOTE_COLOURS, PACKAGE_LIMITS, type Json, type NoteColour, type NotePlace, type PackageNote } from '@nexgile/agent-spec/schema'
import { parseCommentMarkdown, type CommentBlock, type CommentInline } from '../../specs/comments/markdown'
import type { Arrangement, Box, PlacedStep, Point } from '../canvas/arrange'
import type { Picture, PictureStep } from '../canvas/picture'
import { linesOfText } from '../canvas/size'

// --- What it says --------------------------------------------------------------------------------------------------------------------------

const inWords = (parts: readonly CommentInline[]): string => parts.map((part) => {
  switch (part.type) {
    case 'break': return '\n'
    case 'image': return part.alt
    case 'mention': return `@${part.name}`
    case 'strong':
    case 'em': return part.parts ? inWords(part.parts) : part.text
    default: return part.text
  }
}).join('')
const linesOfList = ({ items, ordered }: Extract<CommentBlock, { type: 'list' }>): string[] =>
  items.flatMap(({ content, box, list }, index) => [`${ordered ? `${index + 1}.` : '•'} ${box === null ? '' : box ? '☑ ' : '☐ '}${inWords(content)}`, ...(list ? linesOfList(list) : [])])
const linesOf = (block: CommentBlock): string[] => {
  switch (block.type) {
    case 'paragraph':
    case 'heading': return inWords(block.content).split('\n')
    case 'quote': return block.blocks.flatMap(linesOf)
    case 'code': return block.text.split('\n')
    case 'table': return [block.head, ...block.rows].map((row) => row.map(inWords).join(' | '))
    case 'list': return linesOfList(block)
  }
}
/** The words of a text in Markdown, without its signs: for a card, a list and a search. */
export const plainOf = (text: string): string => parseCommentMarkdown(text).flatMap(linesOf).map((line) => line.trimEnd()).filter((line) => line !== '').join('\n')

/** The workflow on whose picture a note stands: for a link that names only the note. */
export const workflowOfNote = (files: PackageFiles, id: string | null): string | null => (id === null ? null : (notesIn(files).find((note) => note.id === id)?.at.workflow ?? null))
export const colourOf = ({ colour }: Pick<PackageNote, 'colour'>): NoteColour => colour ?? NOTE_COLOURS[0]
export const stepIdOf = ({ at }: Pick<PackageNote, 'at'>): string | null => ('step' in at ? at.step : null)
/** The step of its workflow that a note is about. Null: it stands at a free place, or the step is gone. */
export function stepOf(picture: Picture, note: Pick<PackageNote, 'at'>): PictureStep | null {
  const id = stepIdOf(note)
  return id === null ? null : (picture.steps.find((step) => step.id === id) ?? null)
}

/** Open ones first, and the newest first. */
export const forTheList = (notes: readonly PackageNote[]): PackageNote[] =>
  [...notes].sort((a, b) => Number(a.closed !== undefined) - Number(b.closed !== undefined) || (a.on === b.on ? (a.id < b.id ? 1 : -1) : a.on < b.on ? 1 : -1))

// --- Where it stands -----------------------------------------------------------------------------------------------------------------------

export const CARD_OF_NOTE = { width: 208, padX: 12, padY: 10, head: 16, line: 18, gap: 4, lines: 6 } as const
const [ASIDE, BETWEEN, EDGE] = [20, 12, 24]
/** A place far away from the steps, such as one of a file that somebody wrote by hand, would make a picture in which nobody finds anything. */
export const BEYOND = 800
/** A column of notes beside a short picture is at least so high before the next one begins. */
const COLUMN = 900

export interface PlacedNote extends Box {
  note: PackageNote
  /** What the card says, and in how many lines. */
  words: string
  lines: number
  /** From the step to the note, when it does not stand right beside it. */
  line: readonly Point[] | null
  /** It is about a step that is not there any more. */
  isGone: boolean
}
export interface PictureWithNotes {
  /** With room for the notes: never less than the picture itself. */
  width: number
  height: number
  notes: PlacedNote[]
}

export function sizeOfNote(words: string, answers: number): { width: number; height: number; lines: number } {
  const { width, padX, padY, head, line, gap, lines: most } = CARD_OF_NOTE
  const lines = Math.min(most, words.split('\n').reduce((sum, one) => sum + linesOfText(one, width - 2 * padX, 13), 0))
  return { width, lines, height: 2 * padY + head + gap + lines * line + (answers > 0 ? gap + head : 0) }
}

const right = (box: Box) => box.x + box.width
const bottom = (box: Box) => box.y + box.height
const meets = (a: Box, b: Box, room = 0) => a.x < right(b) + room && right(a) + room > b.x && a.y < bottom(b) + room && bottom(a) + room > b.y
const holds = (outer: Box, inner: Box) => inner.x >= outer.x && inner.y >= outer.y && right(inner) <= right(outer) && bottom(inner) <= bottom(outer)

/** What no note may cover: the start, each step, and the words above each lane. */
const solids = ({ start, steps, lanes }: Arrangement): Box[] => [start, ...steps, ...lanes.filter(({ lane }) => lane.kind !== 'body').map(({ x, y, width }) => ({ x, y, width, height: 44 }))]
/** The nearest place to the right of a box where it covers nothing. */
function movedAside(box: Box, taken: readonly Box[]): Box {
  let at = box
  for (;;) {
    const other = taken.find((one) => meets(at, one, BETWEEN / 2))
    if (!other) return at
    // It only ever goes to the right, so this ends
    at = { ...at, x: right(other) + BETWEEN }
  }
}

export function placeNotes(arrangement: Arrangement, picture: Picture, notes: readonly PackageNote[]): PictureWithNotes {
  const taken = solids(arrangement)
  /** The edge of a lane or of a frame may lie around a note, and not go through it. */
  const edges: Box[] = [...arrangement.lanes, ...arrangement.steps.flatMap(({ frame }) => (frame ? [frame] : []))]
  const ways: Box[] = arrangement.lines.flatMap(({ points }) => points.slice(1).map((to, index) => {
    const from = points[index]!
    return { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), width: Math.abs(to.x - from.x), height: Math.abs(to.y - from.y) }
  }))
  const byStep = new Map(arrangement.steps.map((placed) => [placed.step, placed]))
  const placed = new Map<string, PlacedNote>()
  const put = (note: PackageNote, box: Box, size: { words: string; lines: number }, more: Pick<PlacedNote, 'line' | 'isGone'>) => {
    taken.push(box)
    placed.set(note.id, { note, ...size, ...more, x: box.x, y: box.y, width: box.width, height: box.height })
  }
  const sized = notes.map((note) => {
    const words = plainOf(note.text)
    return { note, words, ...sizeOfNote(words, note.answers?.length ?? 0) }
  })

  // Where a person put one, it stays, and those at a step go around it
  for (const { note, words, lines, width, height } of sized) {
    if (!('x' in note.at)) continue
    const at = { x: Math.min(note.at.x, arrangement.width + BEYOND), y: Math.min(note.at.y, arrangement.height + BEYOND) }
    put(note, movedAside({ ...at, width, height }, taken), { words, lines }, { line: null, isGone: false })
  }

  const beside = (step: PlacedStep, size: { width: number; height: number }): Box | null =>
    [{ x: right(step) + ASIDE, y: step.y, ...size }, { x: step.x - ASIDE - size.width, y: step.y, ...size }]
      .find((box) => box.x >= 0 && !taken.some((one) => meets(box, one, BETWEEN / 2)) && !ways.some((way) => meets(box, way)) && !edges.some((edge) => meets(box, edge) && !holds(edge, box))) ?? null
  const ofSteps = sized.filter(({ note }) => 'step' in note.at).map((one) => {
    const step = stepOf(picture, one.note)
    return { ...one, step: step ? byStep.get(step)! : null }
  })
  const waiting: typeof ofSteps = []
  for (const one of ofSteps) {
    const box = one.step && beside(one.step, one)
    if (box) put(one.note, box, one, { line: null, isGone: false })
    else waiting.push(one)
  }

  // The others stand in columns to the right of everything, each as high as its step as far as there is room. A note without its step comes last.
  const edge = Math.max(arrangement.width - EDGE, ...taken.map(right))
  const limit = Math.max(arrangement.height, COLUMN)
  const columns: number[] = []
  for (const { note, step, ...one } of waiting.sort((a, b) => (a.step?.y ?? Infinity) - (b.step?.y ?? Infinity))) {
    const wanted = step?.y ?? 0
    let column = 0
    let y = wanted
    for (;; column++) {
      y = Math.max(wanted, columns[column] ?? EDGE)
      if (columns[column] === undefined || y + one.height <= limit) break
    }
    columns[column] = y + one.height + BETWEEN
    const box = { x: edge + ASIDE + column * (one.width + BETWEEN), y, width: one.width, height: one.height }
    const level = step && step.y + 20
    put(note, box, one, {
      isGone: step === null,
      line: level === null ? null : [{ x: right(step!), y: level }, { x: edge + ASIDE / 2, y: level }, { x: edge + ASIDE / 2, y: y + 18 }, { x: box.x, y: y + 18 }],
    })
  }

  const all = notes.map(({ id }) => placed.get(id)!)
  return {
    width: Math.max(arrangement.width, ...all.map((one) => right(one) + EDGE)),
    height: Math.max(arrangement.height, ...all.map((one) => bottom(one) + EDGE)),
    notes: all,
  }
}

const inRange = (at: number): number => Math.min(Math.max(Math.round(at), 0), PACKAGE_LIMITS.notePlace)
export type PlaceOnPicture = { step: string } | Point
/** The place as the file keeps it. */
export const placeIn = (workflow: string, at: PlaceOnPicture): NotePlace => ('step' in at ? { workflow, step: at.step } : { workflow, x: inRange(at.x), y: inRange(at.y) })
/** Where a note comes to lie that a person lets go: at the step under the pointer, or where its corner is. A step without an id cannot be named. */
export function droppedAt({ steps }: Arrangement, pointer: Point, corner: Point): PlaceOnPicture {
  const under = steps.find(({ x, y, width, height }) => pointer.x >= x && pointer.x <= x + width && pointer.y >= y && pointer.y <= y + height)
  return under?.step.id ? { step: under.step.id } : corner
}

// --- What a person does with it --------------------------------------------------------------------------------------------------------------

export interface Author {
  name: string
  /** The day where the person is. */
  day: string
}
const cut = (text: string, most: number): string => [...text].slice(0, most).join('')
const signed = ({ name, day }: Author) => ({ by: cut(name.replaceAll(/\s+/g, ' ').trim(), PACKAGE_LIMITS.title) || '?', on: day })
const fileOf = (id: string) => filePath('notes', id)
/** An id that nobody else gives to a note at the same moment. */
export function newNoteId(files: PackageFiles, random: () => string = () => crypto.randomUUID()): string {
  for (;;) {
    const id = `note-${random().replaceAll('-', '').slice(0, 10)}`
    if (!files.has(fileOf(id))) return id
  }
}

export const writeNote = (id: string, { text, colour, at }: { text: string; colour: NoteColour; at: NotePlace }, author: Author): Command =>
  ({ do: 'addThing', part: 'notes', id, value: { text, ...(colour !== NOTE_COLOURS[0] && { colour }), at: at as Json, ...signed(author) } })
export const answerNote = ({ id, answers }: PackageNote, text: string, author: Author): Command => {
  const answer = { text, ...signed(author) }
  return answers && answers.length > 0 ? { do: 'setField', file: fileOf(id), path: ['answers', answers.length], value: answer } : { do: 'setField', file: fileOf(id), path: ['answers'], value: [answer] }
}
export const setOfNote = ({ id }: PackageNote, field: 'text' | 'colour' | 'at', value: Json): Command => ({ do: 'setField', file: fileOf(id), path: [field], value })
export const closeNote = ({ id }: PackageNote, author: Author): Command => ({ do: 'setField', file: fileOf(id), path: ['closed'], value: signed(author) })
export const openNoteAgain = ({ id }: PackageNote): Command => ({ do: 'setField', file: fileOf(id), path: ['closed'] })
export const deleteNote = ({ id }: PackageNote): Command => ({ do: 'removeThing', part: 'notes', id })
/** Whoever wrote the text may write it anew. Others answer. */
export const isOwn = ({ by }: Pick<PackageNote, 'by'>, name: string): boolean => name.trim() !== '' && by === signed({ name, day: '' }).by

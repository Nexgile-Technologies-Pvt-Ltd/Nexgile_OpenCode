/** Reads a document of Google: its text with the marks of its blocks, and what people have written beside it. */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput } from '../../../calls/fill.ts'
import type { Json, JsonObject } from '../../../json.ts'
import { isText } from '../../common.ts'
import type { AppFunction } from '../../index.ts'
import { documentIn, linkTo, readDocument, Seen } from './engine.ts'
import { placesNamed, wordsOfPart } from './extras.ts'
import { shownOf, textOf } from './markdown.ts'
import type { Marks } from './marks.ts'
import { type Block, type Doc, paragraphsIn, partsIn, type Post, type Row, type Tab, type Thread, wordsInCell } from './model.ts'
import { findOf, hitsOf } from './text.ts'

const MOST_BESIDE = 100
const MOST_PLACES = 200

/** The mark of the block, or of the row, in which this place lies. */
function markAt(marks: Marks, tab: Tab, part: string, at: number): string | null {
  const holder = partsIn(tab).find(({ id }) => id === part)?.blocks.find((block) => block.at <= at && at < block.end)
  if (!holder) return null
  const row = holder.kind === 'table' ? holder.rows.find((one) => one.at <= at && at < one.end) : undefined
  return marks.of(row ?? holder) || null
}
export function placeOfComment(doc: Doc, marks: Marks, { anchor }: Pick<Thread, 'anchor'>): string | null {
  for (const tab of doc.tabs) for (const range of tab.anchors.get(anchor) ?? []) {
    const mark = markAt(marks, tab, range.part, range.from)
    if (mark !== null) return mark
  }
  return null
}
const said = ({ text, by, at, isMine }: Post): JsonObject => ({ text, by, at, isMine })
export const shownComment = (doc: Doc, marks: Marks, thread: Thread): JsonObject => {
  const [head, ...others] = thread.posts
  return {
    comment: thread.id, block: placeOfComment(doc, marks, thread), about: startOf(thread.quote, 500), ...said(head!), isSettled: thread.isDone,
    answers: others.filter(({ text }) => text !== '').map((post) => ({ answer: post.id, ...said(post) })),
  }
}
/** Where each proposal stands: in which block, and what it puts in and takes away. */
export function proposalsIn(doc: Doc, marks: Marks): JsonObject[] {
  const places = new Map<string, { block: string; added: string; removed: string }>()
  for (const tab of doc.tabs) for (const part of partsIn(tab)) for (const block of part.blocks) {
    const holders: Array<[Block | Row, readonly Block[]]> = block.kind === 'table' ? block.rows.map((row) => [row, row.cells.flatMap(({ blocks }) => blocks)]) : [[block, [block]]]
    for (const [holder, all] of holders) for (const { pieces } of paragraphsIn(all)) for (const piece of pieces) for (const id of piece.proposals) {
      const place = places.get(id) ?? { block: marks.of(holder), added: '', removed: '' }
      if (piece.isNew) place.added += piece.text
      else if (piece.isGone) place.removed += piece.text
      places.set(id, place)
    }
  }
  return doc.proposals.filter(({ status }) => status === 'OPEN' || status === '').map(({ id, about, posts }) => {
    const place = places.get(id)
    const [head, ...others] = posts
    return { proposal: id, block: place?.block ?? null, about: about || startOf([place?.removed && `"${place.removed.trim()}"`, place?.added && `"${place.added.trim()}"`].filter(Boolean).join(' → '), 500), by: head!.by, at: head!.at, isMine: head!.isMine, answers: others.filter(({ text }) => text !== '').map((post) => ({ answer: post.id, ...said(post) })) }
  })
}

function picturesIn(marks: Marks, tab: Tab): JsonObject[] {
  return partsIn(tab).flatMap((part) => part.blocks.flatMap((block) => {
    const holders: Array<[Block | Row, readonly Block[]]> = block.kind === 'table' ? block.rows.map((row) => [row, row.cells.flatMap(({ blocks }) => blocks)]) : [[block, [block]]]
    return holders.flatMap(([holder, all]) => paragraphsIn(all).flatMap(({ pieces }) => pieces.flatMap((piece) => {
      const picture = piece.kind === 'picture' ? tab.pictures.get(piece.id) : undefined
      return picture ? [{ picture: piece.id, block: marks.of(holder), title: picture.title, isDrawing: picture.address === null }] : []
    })))
  }))
}
export const markOfPicture = ({ doc, marks }: Seen, id: string): string | null => (doc.tabs.flatMap((tab) => picturesIn(marks, tab)).find(({ picture }) => picture === id)?.block as string | undefined) ?? null

const readText: AppFunction = async (parts) => {
  const { input } = parts
  const id = documentIn(input)
  const comments = isText(input.comments) ? input.comments : 'open'
  const doc = await readDocument(parts, id, comments !== 'none')
  const seen = new Seen(doc, input)
  const { marks } = seen
  const tabs = isText(input.tab) ? [seen.tab(input.tab)] : doc.tabs
  const from = isText(input.from) ? seen.find(input.from) : null
  if (from && !tabs.includes(from.tab)) throw new BadInput('"from" stands in another tab.')
  const { text, next } = textOf(doc, tabs, marks, { hasMarks: input.marks !== false, from: from && (from.row ?? from.block) })
  if (next !== null) parts.note('The document is longer than one answer. Read it again with "from" and the mark in "next".')
  if (doc.revision === null) parts.note('This account may only read the document, or comment on it.')
  if (tabs.some((tab) => partsIn(tab).some(({ blocks }) => paragraphsIn(blocks).some(({ bullet }) => bullet !== null && tab.lists[bullet.list]?.kind === 'boxes')))) parts.note('Google does not tell a program which boxes are ticked. All of them stand here as open.')
  const pictures = tabs.flatMap((tab) => picturesIn(marks, tab))
  const all = doc.comments.filter(({ isDone }) => comments === 'all' || !isDone)
  if (all.length > MOST_BESIDE) parts.note(`The document has ${all.length} comments. Only the newest ${MOST_BESIDE} are here.`)
  if (comments === 'open' && doc.comments.length > all.length) parts.note(`${doc.comments.length - all.length} comments are settled. "comments: all" shows them too.`)
  const around = (kind: 'headers' | 'footers') => tabs.flatMap((tab) => tab[kind].map(wordsOfPart)).filter((words) => words.trim() !== '').join('\n')
  // what decides stands before the text: a long answer is cut at its end
  return {
    document: id, title: doc.title, state: doc.revision, link: linkTo(id), next, text,
    ...(doc.tabs.length > 1 && { tabs: doc.tabs.map(({ id: tab, title, level }) => ({ tab, title, level: level + 1 })) }),
    ...(input.marks === false && around('headers') !== '' && { header: around('headers') }), ...(input.marks === false && around('footers') !== '' && { footer: around('footers') }),
    pictures, places: placesNamed({ ...doc, tabs }).map(({ tab, place }) => ({ name: place.name, block: place.ranges[0] ? markAt(marks, tab, place.ranges[0].part, place.ranges[0].from) : null })),
    ...(comments !== 'none' && { comments: all.slice(-MOST_BESIDE).map((thread) => shownComment(doc, marks, thread)), proposals: proposalsIn(doc, marks).slice(-MOST_BESIDE) }),
  } as Json
}

const findInDocument: AppFunction = async (parts) => {
  const { input } = parts
  const id = documentIn(input)
  const doc = await readDocument(parts, id)
  const seen = new Seen(doc, input)
  const { hits, isLoose } = hitsOf(seen, findOf(input.find), { ...(isText(input.tab) && { tabs: [seen.tab(input.tab)] }), anyCase: input.anyCase !== false })
  if (hits.length > 0 && isLoose) parts.note('It stands there with other quotation marks, dashes or blanks.')
  const holders = new Map<Block | Row, { tab: Tab; part: string; count: number; text: string }>()
  for (const { row, block, tab, part, paragraph } of hits) {
    const holder = row ?? block
    const one = holders.get(holder) ?? { tab, part: part.kind, count: 0, text: row ? startOf(row.cells.map(wordsInCell).join(' | ').replace(/\s+/g, ' '), 1000) : shownOf(paragraph, 1000) }
    holders.set(holder, { ...one, count: one.count + 1 })
  }
  const WHERE: Readonly<Record<string, string>> = { body: 'text', header: 'header', footer: 'footer', note: 'footnote' }
  return {
    document: id, state: doc.revision, count: hits.length,
    places: [...holders].slice(0, MOST_PLACES).map(([holder, { tab, part, count, text }]) => ({ block: seen.marks.of(holder), text, count, where: WHERE[part]!, ...(doc.tabs.length > 1 && { tab: tab.title }) })),
  } as Json
}

export const RUN: Readonly<Record<string, AppFunction>> = { 'read-document': readText, 'find-in-document': findInDocument }

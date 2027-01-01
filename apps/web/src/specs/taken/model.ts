/**
 * DPH-8: what the agent took from pictures and notes, without React: the words for a part of a picture, where the picture is, what a
 * person makes of the lists before anything is written, and what is sent.
 */
import { TAKEN_LIMITS, takenCounts, type AgentChatTakenAnswer, type PicturePart, type RequirementSource, type TakenBox, type TakenLine, type TakenLineKind, type TakenList } from '@nexgile/platform-client'
import { attachmentFileHref } from '../agent/chat/references'
import { pictureSrc as knowledgePictureSrc } from '../knowledge/FilePictures'
import { knowledgeDownloadPath } from '../knowledge/model'
import { pictureSrc as framePictureSrc } from '../sources/frame-model'

type Translate = (key: string, values?: Record<string, unknown>) => string

const PART_KEYS: Readonly<Record<TakenLineKind, string>> = {
  field: 'specs.taken.part.field',
  button: 'specs.taken.part.button',
  column: 'specs.taken.part.column',
  state: 'specs.taken.part.state',
  message: 'specs.taken.part.message',
  number: 'specs.taken.part.number',
  fact: 'specs.taken.part.fact',
}
const COUNT_KEYS: Readonly<Record<TakenLineKind, string>> = {
  field: 'specs.taken.count.field',
  button: 'specs.taken.count.button',
  column: 'specs.taken.count.column',
  state: 'specs.taken.count.state',
  message: 'specs.taken.count.message',
  number: 'specs.taken.count.number',
  fact: 'specs.taken.count.fact',
}

const short = (text: string, max: number): string => {
  const chars = [...text]
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : text
}

/** `button Approve`; what a part without a name shows stands in its place. */
export const partName = ({ kind, name, says }: Pick<PicturePart, 'kind' | 'name' | 'says'>, t: Translate): string => t(PART_KEYS[kind], { name: name || short(says, 60) })

/** `4 fields, 3 buttons, 2 messages`. */
export const countWords = (lines: readonly Pick<TakenLine, 'kind'>[], t: Translate): string => takenCounts(lines).map(({ kind, count }) => t(COUNT_KEYS[kind], { count })).join(', ')

/** `What I took from the picture, 11`. `alone`: the only picture of the card, which needs no name. */
export function listTitle(list: Pick<TakenList, 'from' | 'name' | 'page' | 'picture' | 'isPicture' | 'lines'>, alone: boolean, t: Translate): string {
  const values = { name: list.name, count: list.lines.length, page: list.page, picture: list.picture }
  if (list.from === 'message') return t('specs.taken.title.question', values)
  if (list.page !== null) return t('specs.taken.title.page', values)
  if (list.picture !== null) return t('specs.taken.title.inside', values)
  return t(list.isPicture && alone ? 'specs.taken.title.picture' : 'specs.taken.title.file', values)
}

/** Lines that are shown one by one while a list is folded: a question is asked about each, or a criterion rests on it already. */
export const standsOut = (line: Pick<TakenLine, 'unclear' | 'differs' | 'at'>): boolean => line.unclear || line.differs.length > 0 || line.at !== null

/** Lines of notes that are shown while the list is folded. A picture's are counted. */
export const FACTS_SHOWN = 3

/** The lines of a folded list, and how many are behind the button. */
export function foldedLines(list: Pick<TakenList, 'isPicture' | 'lines'>): { shown: TakenLine[]; hidden: number } {
  const first = list.isPicture ? 0 : FACTS_SHOWN
  let plain = 0
  const shown = list.lines.filter((line) => standsOut(line) || plain++ < first)
  // one line behind a button takes as much room as the button
  if (list.lines.length - shown.length <= 1) return { shown: [...list.lines], hidden: 0 }
  return { shown, hidden: list.lines.length - shown.length }
}

/** In which part of the picture the middle of a box is, for people who cannot see the mark. */
export function whereWords(box: TakenBox, t: Translate): string {
  const third = (at: number) => (at < 100 / 3 ? 0 : at < 200 / 3 ? 1 : 2)
  const keys = [
    ['specs.taken.where.topLeft', 'specs.taken.where.top', 'specs.taken.where.topRight'],
    ['specs.taken.where.left', 'specs.taken.where.middle', 'specs.taken.where.right'],
    ['specs.taken.where.bottomLeft', 'specs.taken.where.bottom', 'specs.taken.where.bottomRight'],
  ] as const
  return t(keys[third(box.y + box.height / 2)]![third(box.x + box.width / 2)]!)
}

// ── where a picture is ──────────────────────────────────────────────────────

const attached = (orgId: string, chatId: string, id: string, page: number | null): string =>
  page === null ? attachmentFileHref(orgId, chatId, { id }) : `${attachmentFileHref(orgId, chatId, { id }).slice(0, -'file'.length)}pages/${page}`

const known = (orgId: string, fileId: string, version: number, page: number | null, picture: number | null): string =>
  page !== null ? knowledgePictureSrc(orgId, fileId, `page-${page}`) : picture !== null ? knowledgePictureSrc(orgId, fileId, `number-${picture}`) : knowledgeDownloadPath(orgId, fileId, version)

/** The picture of a list, through the person's session; null for words, and for a frame, which opens in Figma. */
export function pictureOfList(orgId: string, chatId: string, list: Pick<TakenList, 'from' | 'refId' | 'version' | 'page' | 'picture' | 'isPicture'>): string | null {
  if (!list.isPicture || !list.refId) return null
  if (list.from === 'attachment') return attached(orgId, chatId, list.refId, list.page)
  return list.from === 'knowledge' ? known(orgId, list.refId, list.version ?? 1, list.page, list.picture) : null
}

/** The picture that a source of a requirement is a part of; null when this page has no way to it. */
export function pictureOfSource(orgId: string, projectId: string | null, source: Pick<RequirementSource, 'kind' | 'fileId' | 'fileVersion' | 'refId' | 'sourceRef' | 'frame' | 'part'>): string | null {
  const { part } = source
  if (!part) return null
  if (source.kind === 'knowledge') return source.fileId ? known(orgId, source.fileId, source.fileVersion ?? 1, part.page, part.picture) : null
  if (source.kind === 'attachment') return source.refId && source.sourceRef?.agentChatId ? attached(orgId, source.sourceRef.agentChatId, source.refId, part.page) : null
  const seen = source.frame?.seen
  return source.kind === 'frame' && source.frame && seen?.picture === 'here' && projectId !== null ? framePictureSrc(orgId, projectId, source.frame.frameId, seen.version) : null
}

// ── what the person makes of the lists ──────────────────────────────────────

export interface TakenDraft {
  struck: ReadonlySet<string>
  added: ReadonlyArray<{ list: string; text: string }>
  /** The words that somebody began to add to a list. */
  typing: Readonly<Record<string, string>>
  keep: boolean
}
export const newTakenDraft = (): TakenDraft => ({ struck: new Set(), added: [], typing: {}, keep: true })

export const toggled = (draft: TakenDraft, line: string): TakenDraft => {
  const struck = new Set(draft.struck)
  if (!struck.delete(line)) struck.add(line)
  return { ...draft, struck }
}
export const charsOf = (text: string): number => [...text.trim()].length

/** Why a line cannot be added now; null when it can. */
export const addFault = (draft: TakenDraft, list: string): 'empty' | 'tooLong' | 'tooMany' | null => {
  const chars = charsOf(draft.typing[list] ?? '')
  return chars === 0 ? 'empty' : chars > TAKEN_LIMITS.addedChars ? 'tooLong' : draft.added.length >= TAKEN_LIMITS.added ? 'tooMany' : null
}
export const withAdded = (draft: TakenDraft, list: string): TakenDraft =>
  addFault(draft, list) ? draft : { ...draft, added: [...draft.added, { list, text: draft.typing[list]!.replace(/\s+/g, ' ').trim() }], typing: { ...draft.typing, [list]: '' } }

/** What somebody typed and did not add yet counts as added: pressing the button means it. */
export const withTyped = (lists: readonly Pick<TakenList, 'id'>[], draft: TakenDraft): TakenDraft => lists.reduce((d, { id }) => withAdded(d, id), draft)

/** A box with words that are too long: they would be lost if the card was sent. */
export const holdsTooLong = (lists: readonly Pick<TakenList, 'id'>[], draft: TakenDraft): boolean => lists.some(({ id }) => ['tooLong', 'tooMany'].includes(addFault(draft, id) ?? ''))

/** How many criteria's worth is left: 0 means that there is nothing to write. */
export const linesLeft = (lists: readonly Pick<TakenList, 'lines'>[], draft: Pick<TakenDraft, 'struck' | 'added'>): number => lists.reduce((n, { lines }) => n + lines.filter((l) => !draft.struck.has(l.id)).length, draft.added.length)

/** The attached pictures of which something is left: the ones that can be kept for everybody. */
export const picturesToKeep = (lists: readonly TakenList[], draft: Pick<TakenDraft, 'struck' | 'added'>): number =>
  new Set(lists.filter((l) => l.from === 'attachment' && l.isPicture && (l.lines.some((line) => !draft.struck.has(line.id)) || draft.added.some((a) => a.list === l.id))).map((l) => l.refId)).size

/** What is sent. `mayKeep`: the person may add files to Knowledge. */
export function takenAnswer(lists: readonly TakenList[], typed: TakenDraft, mayKeep: boolean): AgentChatTakenAnswer {
  const draft = withTyped(lists, typed)
  return {
    struck: lists.flatMap((l) => l.lines.map((line) => line.id)).filter((id) => draft.struck.has(id)),
    added: [...draft.added],
    ...(mayKeep && picturesToKeep(lists, draft) > 0 ? { keepPictures: draft.keep } : {}),
  }
}

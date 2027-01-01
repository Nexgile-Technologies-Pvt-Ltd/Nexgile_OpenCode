/**
 * What the panel **From this meeting** (KNW-4) says and does, with no React so the tests read it directly: which files are a meeting, the
 * words of a card, what one press suggests, which lines of the text decided something, and the pages a decision can be put on.
 */
import type { TFunction } from 'i18next'
import { KNOWLEDGE_TRANSCRIPT_CONTENT_TYPES, OPEN_POINT_LIMITS, type CreateOpenPointBody, type KnowledgeFile, type KnowledgeText, type MeetingPlace, type MeetingPoint, type MeetingPointProblem, type SpecTree } from '@nexgile/platform-client'
import { clockOf, saidIn, type ShownLine } from '@nexgile/file-readers/transcript-text'
import { isDecision } from '@nexgile/spec-model/meeting-points'
import { folderPath } from '@nexgile/spec-model/spec-contents'
import { treeItems } from '../../contents/spec-tree'
import { featurePath, isDocumentKind, specPath, suggestionHref, threadHref, workItemPath, workItemsPath } from '../../paths'
import type { Span } from '../text-blocks'

/** The kill switch: without it nothing on the page speaks of what a meeting decided. */
export const MEETING_POINTS_FLAG = 'specs.meeting_points'

type SaidFile = Pick<KnowledgeFile, 'kind' | 'contentType' | 'status'> & Partial<Pick<KnowledgeFile, 'recording' | 'name'>>

/** A recording that was written down, or a transcript: its text has the times. */
export const isTranscript = (file: SaidFile): boolean => (file.recording ?? null) !== null || (KNOWLEDGE_TRANSCRIPT_CONTENT_TYPES as readonly string[]).includes(file.contentType ?? '')
/**
 * How people call the notes of a meeting. Words that also name a thing of software stand with what makes them a meeting: "protocol",
 * "session" (Sitzung), "minutes". Languages without spaces between words, and those that join them, are looked at without a border.
 */
const MEETING_NAME = new RegExp(
  [
    'meeting|besprechung|sitzungs(?:protokoll|notiz)|vergadering|notulen|会議|議事録|打ち合わせ|打合せ|会议|會議|회의',
    '(?:^|[^\\p{L}\\p{N}])(?:minutes of|workshop|kick-?off|stand-?up|retrospective|compte[ -]rendu|r[ée]union(?:es|s)?|reuni[óo]n|minuta|verbale|riunion[ei]|reuni(?:ão|ões)|m[öø]te(?:s\\p{L}*)?|spotkani[ea])(?!\\p{L})',
    '(?:^|[-–—:,(]\\s*)minutes(?!\\p{L})',
  ].join('|'),
  'iu',
)

/** One for sure: what was said is its text, or its name says so. The way to what was decided stands above its text then, not in the menu alone. */
export const isMeeting = (file: SaidFile): boolean => isTranscript(file) || MEETING_NAME.test((file.name ?? '').normalize('NFC').replaceAll('_', ' '))
/** What may come from a meeting: also typed notes and the picture of a whiteboard. For every other file the person asks. */
export const mayBeMeeting = (file: SaidFile): boolean => isMeeting(file) || file.kind === 'note' || (file.contentType ?? '').startsWith('image/')

// ── what was found ──────────────────────────────────────────────────────────

/** The cards: what was decided and still holds, with everything about one page together. */
export function decisionsIn(points: readonly MeetingPoint[]): MeetingPoint[] {
  const pages = new Map<string, MeetingPoint[]>()
  for (const point of points) {
    if (!isDecision(point.kind) || point.state === 'dropped') continue
    // a new page stands alone, as its name does
    const page = point.place?.type === 'page' ? point.place.documentId : point.id
    pages.set(page, [...(pages.get(page) ?? []), point])
  }
  return [...pages.values()].flat()
}
export const todosIn = (points: readonly MeetingPoint[]) => points.filter((p) => p.kind === 'todo' && p.state !== 'dropped')
/** What nobody decided, and what the meeting took back. */
export const talkedAbout = (points: readonly MeetingPoint[]) => points.filter((p) => p.kind === 'discussed' || p.state === 'dropped')

/**
 * What the meeting did not decide, as an open point of the project: the question, with nothing assumed yet. Who said what, and where, goes
 * with it, so the point still tells where it comes from when the file is gone; not from a `file` that not everybody can open (null).
 */
export function openPointOf(t: TFunction, point: MeetingPoint, file: string | null): CreateOpenPointBody {
  const title = (point.text || point.short).replace(/\s+/g, ' ').trim()
  const body = { kind: 'assumption', title: Array.from(title).slice(0, OPEN_POINT_LIMITS.titleChars).join('') } as const
  if (file === null) return body
  const name = point.speaker ?? t('specs.knowledge.meeting.participant')
  const said = point.second === null ? t('specs.knowledge.meeting.keptFrom', { file }) : t('specs.knowledge.meeting.keptFromAt', { file, name, time: clockOf(point.second) })
  return { ...body, note: `${said}\n${point.quote}` }
}

/** The same press may work the next time. After every other problem the point needs another place, or the meeting has to be read again. */
const TRY_AGAIN: ReadonlySet<MeetingPointProblem> = new Set<MeetingPointProblem>(['failed', 'full', 'not_allowed'])

export const mayTryAgain = (problem: MeetingPointProblem | null): boolean => problem === null || TRY_AGAIN.has(problem)

/** Nothing became of it yet, and the person can do something about it. */
export function canTake(p: MeetingPoint): boolean {
  if (!mayTryAgain(p.problem)) return false
  return p.state === 'open' || (p.state === 'asked' && p.maySuggest)
}
/** What **Suggest these changes** sends. */
export const toSuggest = (points: readonly MeetingPoint[]) => decisionsIn(points).filter((p) => p.ticked && canTake(p))
/** Another page is chosen for every decision but one that takes a statement away, and a new page whose draft was made already. */
export const canMove = (p: MeetingPoint): boolean => isDecision(p.kind) && p.kind !== 'remove' && !(p.kind === 'page' && p.place?.type === 'page') && (p.state === 'open' || (p.state === 'asked' && p.maySuggest))

// ── words ───────────────────────────────────────────────────────────────────

/** Only a time was decided: there is no statement. */
const isOnlyTime = (p: MeetingPoint) => p.text === '' && p.notBefore !== null

/** What a card says of its page: "Changes 1.2: the higher number is kept". */
export function changeWords(t: TFunction, p: MeetingPoint): string {
  const at = p.place?.type === 'page' ? p.place.at : null
  const words = { at, short: p.short, when: p.notBefore }
  switch (p.kind) {
    case 'change':
      return t(at === null ? 'specs.knowledge.meeting.change.changeAny' : 'specs.knowledge.meeting.change.change', words)
    case 'remove':
      return t(at === null ? 'specs.knowledge.meeting.change.removeAny' : 'specs.knowledge.meeting.change.remove', words)
    case 'against':
      return t(at === null ? 'specs.knowledge.meeting.change.againstAny' : 'specs.knowledge.meeting.change.against', words)
    case 'add':
      return t(isOnlyTime(p) ? 'specs.knowledge.meeting.change.time' : 'specs.knowledge.meeting.change.add', words)
    case 'page':
      return t(isOnlyTime(p) ? 'specs.knowledge.meeting.change.pageTime' : 'specs.knowledge.meeting.change.page', words)
    default:
      return p.short
  }
}

/** The name of a card: its page. */
export const titleOfPlace = (place: MeetingPlace): string => (place.type === 'phase' ? place.name : place.title)

/** Where that is: "In your tree: Basket / Basket merge", "New, under Checkout / Payment". */
export function placeWords(t: TFunction, place: MeetingPlace): string {
  if (place.type === 'phase') return t('specs.knowledge.meeting.place.phase')
  if (place.type === 'page') return t('specs.knowledge.meeting.place.page', { path: [...place.folder, place.title].join(' / ') })
  if (place.folder.length === 0) return t('specs.knowledge.meeting.place.newAtTop')
  const path = place.folder.join(' / ')
  return t(place.foldersThere < place.folder.length ? 'specs.knowledge.meeting.place.newFolder' : 'specs.knowledge.meeting.place.new', { path })
}

/** What becomes of "not before February" beside a statement. */
export function timeWords(t: TFunction, p: MeetingPoint): string | null {
  if (p.notBefore === null || (p.place?.type === 'phase' && isOnlyTime(p))) return null
  return p.phase ? t('specs.knowledge.meeting.time.phase', { when: p.notBefore, phase: p.phase.name }) : t('specs.knowledge.meeting.time.comment', { when: p.notBefore })
}

type ResultType = NonNullable<MeetingPoint['result']>['type']
/** What stands on a card once something was made of it; `done`: whatever else its state is. */
const OUTCOMES: Record<ResultType, Record<string, string> & { done: string }> = {
  suggestion: {
    done: 'specs.knowledge.meeting.done.suggestion.pending',
    accepted: 'specs.knowledge.meeting.done.suggestion.accepted',
    rejected: 'specs.knowledge.meeting.done.suggestion.rejected',
    gone: 'specs.knowledge.meeting.done.suggestion.gone',
  },
  comment: { done: 'specs.knowledge.meeting.done.comment.open', resolved: 'specs.knowledge.meeting.done.comment.resolved', gone: 'specs.knowledge.meeting.done.comment.gone' },
  page: { done: 'specs.knowledge.meeting.done.page.done', gone: 'specs.knowledge.meeting.done.page.gone' },
  work_item: { done: 'specs.knowledge.meeting.done.work_item.done', gone: 'specs.knowledge.meeting.done.work_item.gone' },
  phase: { done: 'specs.knowledge.meeting.done.phase.done', gone: 'specs.knowledge.meeting.done.phase.gone' },
}

/** What became of a card. */
export function outcomeWords(t: TFunction, p: Pick<MeetingPoint, 'state' | 'asked' | 'result' | 'doneBy'>, me: string): string | null {
  const name = (who: { id: string | null; name: string | null } | null) => who?.name ?? t('specs.knowledge.meeting.somebody')
  if (p.state === 'asked') {
    if (!p.asked) return null
    if (p.asked.who.id === me) return t('specs.knowledge.meeting.asked.you', { name: name(p.asked.by) })
    return t('specs.knowledge.meeting.asked.other', { name: name(p.asked.who) })
  }
  if (p.state !== 'done' || !p.result) return null
  const { type, status, key } = p.result
  return t(OUTCOMES[type][status] ?? OUTCOMES[type].done, { key, name: name(p.doneBy) })
}

export interface PageAddress {
  orgSlug: string
  projectKey: string
}

/** The page of a place that is there already. */
export function pageHref({ orgSlug, projectKey }: PageAddress, place: MeetingPlace | null): string | null {
  if (place?.type === 'phase') return workItemsPath(orgSlug, projectKey, 'roadmap')
  if (place?.type !== 'page') return null
  if (place.specSlug !== null) return isDocumentKind(place.kind) ? specPath(orgSlug, projectKey, place.specSlug, place.kind) : null
  return place.name === null ? null : featurePath(orgSlug, projectKey, place.name)
}

/** What the press made, on its page; null when it is gone, or the person may not open it. */
export function resultHref(at: PageAddress, p: Pick<MeetingPoint, 'result' | 'place'>): string | null {
  if (!p.result || p.result.status === 'gone') return null
  if (p.result.type === 'work_item') return p.result.key === null ? null : workItemPath(at.orgSlug, at.projectKey, p.result.key)
  const page = p.result.type === 'phase' ? workItemsPath(at.orgSlug, at.projectKey, 'roadmap') : pageHref(at, p.place)
  if (page === null) return null
  return p.result.type === 'suggestion' ? suggestionHref(page, p.result.id) : p.result.type === 'comment' ? threadHref(page, p.result.id) : page
}

// ── the lines of the text ───────────────────────────────────────────────────

/** Words of a point in a piece of text, and whose they are. */
export interface DecidedSpan extends Span {
  points: MeetingPoint[]
}

/** Where the words of these points stand in `text`, in order and never one over the other. */
export function decidedIn(text: string, points: readonly MeetingPoint[]): DecidedSpan[] {
  const found = points.flatMap((p): DecidedSpan[] => {
    const from = text.indexOf(p.quote)
    return from === -1 ? [] : [{ from, to: from + p.quote.length, points: [p] }]
  })
  const spans: DecidedSpan[] = []
  for (const span of found.sort((a, b) => a.from - b.from || a.to - b.to)) {
    const last = spans.at(-1)
    if (last && span.from < last.to) {
      last.to = Math.max(last.to, span.to)
      last.points.push(...span.points)
    } else spans.push({ ...span })
  }
  return spans
}

/** Whether what was said at `second` is in this line. In a block that has one time for all of it, `second` may be later than the line's. */
export const isAtLine = (line: ShownLine, second: number | null, blockBegins: BlockAt): boolean => second !== null && (line.isOfBlock ? blockBegins(second) : second) === line.second
/** The second at which the block begins in which something is said at this one; null before the first. */
export type BlockAt = (second: number) => number | null

/** The points whose words are said in this line. A sentence that goes on in the next turn belongs to the line in which it begins. */
export function pointsAtLine(line: ShownLine, words: string, points: readonly MeetingPoint[], blockBegins: BlockAt): MeetingPoint[] {
  return points.filter((p) => isAtLine(line, p.second, blockBegins) && (words.includes(p.quote) || (!line.isGoingOn && (p.quote.startsWith(words) || words.includes(p.quote.slice(0, 40))))))
}

/** A line with this much around the words of a decision is not marked as a whole: its words are. */
const LONG_AROUND = 160
export const isMarkedWhole = (line: Span, spans: readonly DecidedSpan[]): boolean => spans.length === 0 || line.to - line.from - spans.reduce((n, s) => n + s.to - s.from, 0) < LONG_AROUND

const TIME = /^(\d{2,}):(\d{2}):(\d{2})(?: |$)/
/** The seconds at which the block under this heading begins; null for a heading of any other text. */
export function secondOfHeading(heading: string): number | null {
  const at = TIME.exec(heading)
  return at ? Number(at[1]) * 3600 + Number(at[2]) * 60 + Number(at[3]) : null
}

/**
 * Who said the marked words, and when: the heading above them names everybody who speaks in the block, and the time at which it begins.
 * Null where the text is no transcript, or the words are not on the page.
 */
export function saidPassage({ parts, passage }: Pick<KnowledgeText, 'parts' | 'passage'>, t: TFunction): string | null {
  const heading = passage?.headingPath.at(-1)
  const part = parts.find((p) => p.part === passage?.start?.part)
  if (passage?.state !== 'marked' || passage.quote === null || heading === undefined || !part) return null
  const said = saidIn(heading, part.text, passage.quote)
  return said && t('specs.knowledge.meeting.saidBy', { name: said.speaker ?? t('specs.knowledge.meeting.participant'), time: clockOf(said.second) })
}

/** The part of the text in which somebody speaks at `second`: that of the last block that begins before. */
export function partAt(contents: ReadonlyArray<{ part: number; text: string }>, second: number): number | null {
  let part: number | null = null
  for (const heading of contents) {
    const from = secondOfHeading(heading.text)
    if (from !== null && from <= second) part = heading.part
  }
  return part
}

// ── another place ───────────────────────────────────────────────────────────

export interface PageChoice {
  documentId: string
  title: string
  folder: string[]
}

/** The pages that say what the product shall do: the first document of each spec, and the features. */
export function pagesOf(tree: Pick<SpecTree, 'specs' | 'documents' | 'features' | 'tree'>): PageChoice[] {
  const specs = treeItems(tree).flatMap(({ spec, folderId }): PageChoice[] => {
    const first = spec?.documents.find((d) => d.kind === 'requirements' || d.kind === 'bugfix')
    return first ? [{ documentId: first.id, title: spec!.title, folder: folderPath(tree.tree.folders, folderId).map((f) => f.name) }] : []
  })
  const pages = [...specs, ...tree.features.map((f): PageChoice => ({ documentId: f.id, title: f.title, folder: [] }))]
  const key = (p: PageChoice) => [...p.folder, p.title].join(' / ')
  return pages.sort((a, b) => key(a).localeCompare(key(b)))
}

export const foldersOf = (tree: Pick<SpecTree, 'tree'>): string[][] =>
  tree.tree.folders.map((f) => folderPath(tree.tree.folders, f.id).map((one) => one.name)).sort((a, b) => a.join(' / ').localeCompare(b.join(' / ')))

/** The pages with every word of the search in their name or their folders. */
export function matchingPages(pages: readonly PageChoice[], query: string): PageChoice[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return pages.filter((p) => {
    const all = [...p.folder, p.title].join(' ').toLowerCase()
    return words.every((w) => all.includes(w))
  })
}

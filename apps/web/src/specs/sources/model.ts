/**
 * What the spec page works out about the sources of requirements (TRC-1.3, docs/specs/sources.md): where each source
 * stands in the text as it is on the screen, the groups the panel lists, and the words for places, kinds and refusals.
 */
import type { CodeSourceState, ConfirmRequirementSourceBody, KnowledgeStateMark, RequirementSource, RequirementSourceCode, RequirementSourceComment, RequirementSourceKind, RequirementSourceProblem, RequirementSourceTicket } from '@nexgile/platform-client'
import { writtenFor } from '@nexgile/shared/specs/comment-author'
import { changedAgainst } from '@nexgile/spec-model/differences'
import { compareAnchorIds, findSourceAnchor, followRememberedAnchors, kindOfAnchorId, writtenAnchorId, type RememberedAnchor, type SourceAnchor } from '@nexgile/spec-model/source-anchors'
import { codeOf, detailNumber, detailString, statusOf } from '../../shell/errors'
import { sharedToCheck } from '../shared-requirements/to-check'
import { limitWords } from '../refusal-words'
import { specsProblem, type SpecsProblem } from '../specs-errors'

type Translate = (key: string, values?: Record<string, unknown>) => string

/** The documents whose places can have sources: every text of a spec or a project, not a skill or a knowledge note (a source itself). */
export const SOURCED_KINDS: ReadonlySet<string> = new Set(['requirements', 'bugfix', 'design', 'tasks', 'feature', 'system_design', 'product', 'steering'])

/** Where each source is, by its id: the ID its place has now and the place's words. */
export type SourcePlaces = ReadonlyMap<string, RememberedAnchor>

/** What is stored at a place of a text: a source, or a demand the place answers (SCP-1). */
export type StoredAtPlace = Pick<RequirementSource, 'id' | 'anchor' | 'anchorText' | 'anchorGone'>

const asStored = (source: StoredAtPlace): RememberedAnchor => ({ anchor: source.anchor, text: source.anchorText, gone: source.anchorGone })

/**
 * The places after the text changed from `before` (null: the first text) to `after`, by the rule the server stores them
 * with (`followRememberedAnchors`), so a mark never moves to a neighbour for the second until the text is stored.
 */
export function followPlaces(sources: readonly StoredAtPlace[], places: SourcePlaces, before: readonly SourceAnchor[] | null, after: readonly SourceAnchor[]): SourcePlaces {
  const moved = followRememberedAnchors(
    sources.map((s) => places.get(s.id) ?? asStored(s)),
    before ?? [],
    after,
  )
  return new Map(sources.map((s, i) => [s.id, moved[i]!]))
}

/**
 * The places once the server's list was read again. What the server says holds when the text on the screen has those
 * very words; else (it stored an older text than this one) a source stays where it was followed to.
 */
export function placesOfList(sources: readonly StoredAtPlace[], places: SourcePlaces, anchors: readonly SourceAnchor[]): SourcePlaces {
  const out = new Map<string, RememberedAnchor>()
  for (const s of sources) {
    const known = places.get(s.id)
    const found = findSourceAnchor(s.anchor, s.anchorText, anchors)
    if (!s.anchorGone && found?.text === s.anchorText) out.set(s.id, { anchor: found.id, text: found.text, gone: false })
    else if (known) out.set(s.id, known)
    else out.set(s.id, followRememberedAnchors([asStored(s)], [], anchors)[0]!)
  }
  return out
}

/** The places as the server stored them: a version's, whose text does not change. */
export const placesAsStored = (sources: readonly RequirementSource[]): SourcePlaces => new Map(sources.map((s) => [s.id, { ...asStored(s), gone: false }]))

/** Whether the server's list names every place as the screen has it; if not, it is worth reading again once the text is stored. */
export function placesStored(sources: readonly RequirementSource[], places: SourcePlaces): boolean {
  return sources.every((s) => {
    const p = places.get(s.id)
    return !p || (p.gone === s.anchorGone && (p.gone || (p.anchor === s.anchor && p.text === s.anchorText)))
  })
}

/** The sources of one place, as the panel and the marks show them. */
export interface SourceGroup<S extends StoredAtPlace = RequirementSource> {
  anchor: string
  /** The place in the text; null when the text is not read (yet). */
  place: SourceAnchor | null
  sources: S[]
}

/** The sources by place, in the order of the text; those whose place is gone from it are left out until it comes back. */
export function groupSources<S extends StoredAtPlace>(sources: readonly S[], places: SourcePlaces | null, anchors: readonly SourceAnchor[]): SourceGroup<S>[] {
  const order = new Map(anchors.map((a, i) => [a.id, i]))
  const groups = new Map<string, SourceGroup<S>>()
  for (const s of sources) {
    const at = places?.get(s.id) ?? asStored(s)
    if (at.gone) continue
    const index = order.get(at.anchor)
    const group = groups.get(at.anchor)
    if (group) group.sources.push(s)
    else groups.set(at.anchor, { anchor: at.anchor, place: index === undefined ? null : anchors[index]!, sources: [s] })
  }
  return [...groups.values()].sort((a, b) => (order.get(a.anchor) ?? Infinity) - (order.get(b.anchor) ?? Infinity) || compareAnchorIds(a.anchor, b.anchor))
}

/** REG-3: of the files a place rests on, the state that warns most: a draft, a replaced one, or one that looks like either. */
export function doubtOf(sources: readonly Pick<RequirementSource, 'documentState'>[]): KnowledgeStateMark | null {
  const marks = sources.flatMap((s) => (s.documentState && s.documentState.state !== 'valid' ? [s.documentState] : []))
  const rank = (m: KnowledgeStateMark) => (m.likely ? 2 : 0) + (m.state === 'draft' ? 0 : 1)
  return marks.sort((a, b) => rank(a) - rank(b))[0] ?? null
}

/** "Criterion 1.2", "Requirement 3", "“Payment rules”"; one of several with the same number says which one it is. */
export function placeName(anchor: Pick<SourceAnchor, 'id' | 'kind' | 'text' | 'repeated'>, t: Translate): string {
  if (anchor.kind === 'heading') return t('specs.sources.place.heading', { text: anchor.text || anchor.id.slice(1) })
  const { id, nth } = writtenAnchorId(anchor.id)
  const name = t(anchor.kind === 'criterion' ? 'specs.sources.place.criterion' : 'specs.sources.place.requirement', { id })
  return anchor.repeated ? t('specs.sources.place.nth', { place: name, n: nth }) : name
}

/** The name of a group: its place's; what its ID says when the text (yet) has no such place. */
export function groupName(group: Pick<SourceGroup, 'anchor' | 'place'>, t: Translate): string {
  if (group.place) return placeName(group.place, t)
  return placeName({ id: group.anchor, kind: kindOfAnchorId(group.anchor), text: '', ...(writtenAnchorId(group.anchor).nth > 1 ? { repeated: true as const } : {}) }, t)
}

/** The place of a source as the server has it, also when the text has it no more. */
export function placeOfSource({ anchor, anchorText }: Pick<RequirementSource, 'anchor' | 'anchorText'>): SourceAnchor {
  return { id: anchor, kind: kindOfAnchorId(anchor), text: anchorText, line: 0, endLine: 0, ...(writtenAnchorId(anchor).nth > 1 ? { repeated: true as const } : {}) }
}

export const SOURCE_KIND_KEYS: Record<RequirementSourceKind, string> = {
  knowledge: 'specs.sources.kind.knowledge',
  attachment: 'specs.sources.kind.attachment',
  web: 'specs.sources.kind.web',
  work_item: 'specs.sources.kind.workItem',
  comment: 'specs.sources.kind.comment',
  frame: 'specs.sources.kind.frame',
  config_row: 'specs.sources.kind.configRow',
  ticket: 'specs.sources.kind.ticket',
  statement: 'specs.sources.kind.statement',
  code: 'specs.sources.kind.code',
  open_point: 'specs.sources.kind.openPoint',
  change: 'specs.sources.kind.change',
  conclusion: 'specs.sources.kind.conclusion',
  measurement: 'specs.sources.kind.measurement',
  shared: 'specs.sources.kind.shared',
  observation: 'specs.sources.kind.observation',
}
/** What a source is called: a point that somebody settled is not an open one any more. */
export const kindKeyOf = ({ kind, point }: Pick<RequirementSource, 'kind' | 'point'>): string =>
  kind === 'open_point' && point && point.state !== 'open' && point.state !== 'proposed' ? 'specs.sources.kind.pointSettled' : SOURCE_KIND_KEYS[kind]
/** The kinds a form asks for, a document of the project among them (REG-1). */
export const TARGET_KIND_KEYS = { ...SOURCE_KIND_KEYS, document: 'specs.sources.kind.document' } as const

/** RUL-1: what is said of lines of code beside them; nothing while they are as they were named. */
export const CODE_STATE_KEYS: Record<CodeSourceState, string | null> = {
  unchecked: 'specs.sources.code.unchecked',
  checked: null,
  wrong: 'specs.sources.code.wrong',
  changed: 'specs.sources.code.changed',
  gone: 'specs.sources.code.gone',
}

/** JSY-3: `SHOP-14`, or `SHOP-14, comment 3`, of the name a source or a side has (`SHOP-14 #3`). */
export function ticketName(name: string, t: (key: string, values?: Record<string, unknown>) => string): string {
  const m = /^(.+) #(\d{1,9})$/.exec(name)
  return m ? t('specs.sources.ticket.comment', { ticket: m[1], number: Number(m[2]) }) : name
}

/** "Comment by Ben", or "Comment by Ben's agent" of one that a program wrote for them. */
export const commentName = (person: string, comment: RequirementSourceComment | undefined, t: Translate): string => t('specs.sources.commentBy', { name: comment ? writtenFor(person, comment, t) : person })

/** What became of the words of a ticket or a comment since they were named; nothing while they are there. */
export function ticketStateKey({ comment, state }: Pick<RequirementSourceTicket, 'comment' | 'state'>): string | null {
  if (state === 'changed') return comment === null ? 'specs.sources.ticket.changed' : 'specs.sources.ticket.commentChanged'
  if (state === 'gone') return comment === null ? 'specs.sources.ticket.gone' : 'specs.sources.ticket.commentGone'
  return null
}

/** RUL-2: why the agent concluded a rule stands with the sources of its place and is none: it is listed, not counted. */
export const isSource = (source: Pick<RequirementSource, 'kind'>): boolean => source.kind !== 'conclusion'

/** REG-4: whether a source is an assumption that nobody confirmed: `open` (or proposed by an agent), or `wrong`. Null for anything else. */
export function assumptionOf(source: Pick<RequirementSource, 'point'>): 'open' | 'wrong' | null {
  const { point } = source
  if (point?.kind !== 'assumption') return null
  return point.state === 'wrong' ? 'wrong' : point.state === 'open' || point.state === 'proposed' ? 'open' : null
}
export const ASSUMPTION_KEYS = { open: 'specs.sources.assumption.open', wrong: 'specs.sources.assumption.wrong' } as const

/** Whether a source has to be looked at: what it rested on is not there any more, is not what it was (TRC-2: of a file too; DSI-5: of a frame; DBR-2: of a cell; IMP-8: of what was measured; SGN-6: of another project's requirement), was withdrawn (TRC-3), ends soon or is over (TRC-4), or was an assumption that turned out wrong (REG-4). */
export const toCheck = (source: RequirementSource): boolean =>
  source.change !== null || source.withdrawn?.toCheck === true || source.validity?.asks != null || [source.frame?.state, source.configRow?.state, source.measurement?.state].some((state) => state === 'changed' || state === 'gone') || sharedToCheck(source) || (source.code !== null && (source.code.state === 'changed' || source.code.state === 'gone' || source.code.state === 'wrong')) || assumptionOf(source) === 'wrong'

/** Since when a source has to be looked at, as "Still right" sends it; null when there is nothing new to take over. */
export function changedAtOf({ code, change, frame, configRow, measurement, withdrawn, validity }: Pick<RequirementSource, 'change' | 'code' | 'frame' | 'configRow' | 'measurement' | 'withdrawn' | 'validity'>): string | null {
  const changed = code ?? frame ?? configRow ?? measurement ?? change
  if (changed) return changed.now ? changed.changedAt : null
  // the same words, that end soon or ended (TRC-4), or in a file that does not count any more
  return (withdrawn?.toCheck ? withdrawn.at : null) ?? validity?.asks?.since ?? withdrawn?.at ?? null
}

/** Lines that are as they were, named for words that the rule no longer has: whoever reads both may say that they do what it says now. */
export const toRename = ({ earlier, state, text }: RequirementSourceCode): boolean => earlier === true && state === 'checked' && text !== null

/** What **Still right** says of a source: of the change the person looked at, or of lines beside the words of now. Null when there is nothing to say. */
export function stillRightOf(source: RequirementSource): ConfirmRequirementSourceBody | null {
  if (source.code && toRename(source.code)) return { words: source.anchorText }
  const changedAt = changedAtOf(source)
  return changedAt === null ? null : { changedAt }
}

/** QAL-2: the number that the lines of code had with the place, and have no more since a push changed them; null when their numbers say nothing of the kind, or when a difference is known already. */
export function contraryOf({ code, anchorText, difference }: Pick<RequirementSource, 'code' | 'anchorText' | 'difference'>): { text: string; code: string } | null {
  return code?.now && code.text !== null && !difference ? changedAgainst(anchorText, code.text, code.now.text) : null
}

/** What is asked of a source: of one in a knowledge file, in the server's order, its words changed, its file was withdrawn, or what it says ends (TRC-4); of a measurement, it was measured again (IMP-8). */
export type Asked = 'change' | 'withdrawn' | 'validity' | 'measured'
export const askedOf = ({ change, withdrawn, validity, measurement }: Pick<RequirementSource, 'change' | 'withdrawn' | 'validity'> & Partial<Pick<RequirementSource, 'measurement'>>): Asked =>
  measurement ? 'measured' : change ? 'change' : withdrawn?.toCheck ? 'withdrawn' : validity?.asks ? 'validity' : withdrawn ? 'withdrawn' : 'change'

/** What stands for an entry in a file a person may not open. */
export const HIDDEN_KEYS: Record<Asked, string> = { change: 'specs.sourcesToCheck.hidden', withdrawn: 'specs.sourcesToCheck.hiddenWithdrawn', validity: 'specs.sourcesToCheck.hiddenEnds', measured: 'specs.sourcesToCheck.hidden' }

/** TRC-4: the day from which all of these sources hold, while one of them does not yet; else null. */
export function startsOn(sources: ReadonlyArray<Pick<RequirementSource, 'validity'>>): string | null {
  const days = sources.flatMap(({ validity: v }) => (v?.holds === 'not_yet' && v.from !== null ? [v.from] : []))
  return days.reduce<string | null>((last, day) => (last === null || day > last ? day : last), null)
}

/** A passage in pieces, those that the other one does not have marked. The space before a marked piece is not marked. */
export interface WordsPart {
  text: string
  changed: boolean
}

const WORDS_COMPARED = 1200
const joined = (words: readonly string[], changed: readonly boolean[]): WordsPart[] => {
  const out: WordsPart[] = []
  words.forEach((word, i) => {
    const last = out.at(-1)
    if (last && last.changed === changed[i]) last.text += word
    else if (last && changed[i]) {
      const own = word.trimStart()
      last.text += word.slice(0, word.length - own.length)
      out.push({ text: own, changed: true })
    } else out.push({ text: word, changed: changed[i]! })
  })
  return out
}

/** TRC-2: which words of two passages the other one does not have. Texts too long to compare here are shown without marks. */
export function changedWords(before: string, after: string): { before: WordsPart[]; after: WordsPart[] } {
  const wordsOf = (text: string): string[] => text.match(/\s*\S+/g) ?? []
  const a = wordsOf(before)
  const b = wordsOf(after)
  if (a.length > WORDS_COMPARED || b.length > WORDS_COMPARED) return { before: [{ text: before, changed: false }], after: [{ text: after, changed: false }] }
  const { before: was, after: now } = different(a.map((x) => x.trim()), b.map((x) => x.trim()))
  return { before: joined(a, was), after: joined(b, now) }
}

/** The groups with only the sources that have to be looked at. */
export const groupsToCheck = (groups: readonly SourceGroup[]): SourceGroup[] => groups.map((g) => ({ ...g, sources: g.sources.filter(toCheck) })).filter((g) => g.sources.length > 0)

/**
 * Pieces of code without the spaces and tabs that every line of all of them begins with: how deep the lines stand in their file says
 * nothing of a rule, and takes the room in which the words that differ are read.
 */
export function withoutSharedIndent(...texts: ReadonlyArray<string | null>): Array<string | null> {
  const lines = texts.flatMap((text) => text?.split('\n').filter((line) => line.trim() !== '') ?? [])
  let shared = /^[ \t]*/.exec(lines[0] ?? '')![0]
  for (const line of lines) while (!line.startsWith(shared)) shared = shared.slice(0, -1)
  return texts.map((text) => (text === null ? text : text.split('\n').map((line) => (line.startsWith(shared) ? line.slice(shared.length) : line.trimStart())).join('\n')))
}

/** Which lines of two pieces of code the other one does not have, in their order; spaces at the ends do not count. */
export function changedLines(before: string, after: string): { before: boolean[]; after: boolean[] } {
  const [a, b] = [before, after].map((text) => text.split('\n').map((line) => line.trim())) as [string[], string[]]
  return different(a, b)
}

/** Of two lists, what the other one does not have: all but the longest run both hold, in its order. */
function different(a: readonly string[], b: readonly string[]): { before: boolean[]; after: boolean[] } {
  const common = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) common[i]![j] = a[i] === b[j] ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!)
  const out = { before: a.map(() => true), after: b.map(() => true) }
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) {
      out.before[i++] = false
      out.after[j++] = false
    } else if (common[i + 1]![j]! >= common[i]![j + 1]!) i++
    else j++
  }
  return out
}

/** The address of a file of an import in this app (`importedFileUrl` of the server). */
const IMPORTED_FILE_RE = /^https?:\/\/[^/?#]+\/o\/[^/?#]+\/specs\/[^/?#]+\/(?:upload|database)\/[^/?#]+\?file=/

/**
 * Where an address of lines leads (`filePage` of the server): GitLab puts `/-/` before `blob`, on any host; Azure DevOps names
 * the file in the query (RPO-3.2); Bitbucket has `src` and the commit, or `browse`. Null: uploaded code and an imported
 * database, which open in this app.
 */
export function codeHost(url: string): 'GitHub' | 'GitLab' | 'Azure DevOps' | 'Bitbucket' | null {
  if (IMPORTED_FILE_RE.test(url)) return null
  if (/\/-\/blob\//.test(url)) return 'GitLab'
  if (/^[^?#]*\/_git\/[^/?#]+\?path=/.test(url)) return 'Azure DevOps'
  return /^https?:\/\/bitbucket\.org\/|\/repos\/[^/?#]+\/browse\//i.test(url) ? 'Bitbucket' : 'GitHub'
}

/** `src/billing/refund.ts:41-43`. Of a platform's export (`exported`, DBR-9) the file alone: the lines are those of its words, and the file has others. */
export const codePlace = (code: Pick<RequirementSourceCode, 'path' | 'lineFrom' | 'lineTo'>, exported = false): string =>
  exported ? code.path : `${code.path}:${code.lineFrom}${code.lineTo > code.lineFrom ? `-${code.lineTo}` : ''}`

export const SOURCE_PROBLEM_KEYS: Record<RequirementSourceProblem, string> = {
  anchor_not_found: 'specs.sources.errors.anchorNotFound',
  anchor_repeated: 'specs.sources.errors.anchorRepeated',
  anchor_unchanged: 'specs.sources.errors.refused',
  not_found: 'specs.sources.errors.notFound',
  no_text: 'specs.sources.errors.noText',
  version_not_kept: 'specs.sources.errors.versionNotKept',
  quote_not_found: 'specs.sources.errors.quoteNotFound',
  quote_too_short: 'specs.sources.errors.quoteTooShort',
  quote_too_long: 'specs.sources.errors.quoteTooLong',
  quote_missing: 'specs.sources.errors.quoteMissing',
  already_there: 'specs.sources.errors.alreadyThere',
  repository_not_connected: 'specs.sources.errors.repositoryNotConnected',
  commit_not_found: 'specs.sources.errors.commitNotFound',
  file_not_found: 'specs.sources.errors.codeFileNotFound',
  file_hidden: 'specs.sources.errors.fileHidden',
  file_too_large: 'specs.sources.errors.codeFileTooLarge',
  lines_outside: 'specs.sources.errors.linesOutside',
  lines_wrong: 'specs.sources.errors.linesWrong',
  too_many_lines: 'specs.sources.errors.tooManyLines',
  lines_too_long: 'specs.sources.errors.linesTooLong',
  test_off: 'specs.sources.code.testOff',
  link_invalid: 'specs.sources.add.linkInvalid',
  figma_file_not_chosen: 'specs.sources.errors.fileNotChosen',
  frame_not_found: 'specs.sources.errors.frameNotFound',
  frame_not_ready: 'specs.sources.errors.frameNotReady',
  frame_not_read: 'specs.sources.errors.frameNotRead',
  frame_too_large: 'specs.sources.errors.frameTooLarge',
  config_table_not_found: 'specs.sources.errors.tableNotFound',
  config_row_not_found: 'specs.sources.errors.rowNotFound',
  config_column_not_found: 'specs.sources.errors.columnNotFound',
  config_value_differs: 'specs.sources.errors.valueDiffers',
  ticket_not_found: 'specs.sources.errors.ticketNotFound',
  ticket_words_not_found: 'specs.sources.errors.ticketWordsNotFound',
  // DPH-8: an agent names lines of what it took, a person never does
  line_not_found: 'specs.sources.errors.refused',
  line_struck: 'specs.sources.errors.refused',
  line_not_agreed: 'specs.sources.errors.refused',
}

/** Why "Still right" was refused, by the reason of the conflict. */
const CONFLICT_KEYS: Readonly<Record<string, string>> = {
  changed_again: 'specs.sources.errors.changedAgain',
  no_lines: 'specs.sources.errors.noLines',
  no_passage: 'specs.sources.errors.noPassage',
  no_frame: 'specs.sources.errors.noFrame',
  no_row: 'specs.sources.errors.noRow',
  no_measurement: 'specs.sources.errors.noMeasurement',
  no_such_value: 'specs.sources.errors.noSuchValue',
  said_otherwise: 'specs.sources.errors.saidOtherwise',
  // lines that become a difference instead (difference-from-source.ts)
  place_not_found: 'specs.sources.errors.anchorNotFound',
  repository_not_connected: 'specs.sources.errors.repositoryNotConnected',
  too_many_waiting: 'specs.sources.errors.tooManyDifferences',
}

/** The words for a source that could not be added, read or taken away. */
export function sourceProblem(error: unknown): SpecsProblem {
  const code = codeOf(error)
  if (code === 'source_refused') {
    const problem = detailString(error, 'problem')
    return { key: problem && Object.hasOwn(SOURCE_PROBLEM_KEYS, problem) ? SOURCE_PROBLEM_KEYS[problem as RequirementSourceProblem] : 'specs.sources.errors.refused' }
  }
  const reason = code === 'conflict' ? detailString(error, 'reason') : undefined
  if (reason === 'removed') {
    const name = detailString(error, 'by')
    return name ? { key: 'specs.sources.errors.removedBy', values: { name } } : { key: 'specs.sources.errors.removed' }
  }
  if (reason === 'known_difference') return { key: detailString(error, 'state') === 'code_wrong' ? 'specs.sources.errors.codeIsWrong' : 'specs.sources.errors.knownDifference', values: { number: detailNumber(error, 'difference') ?? 0 } }
  if (reason && Object.hasOwn(CONFLICT_KEYS, reason)) return { key: CONFLICT_KEYS[reason]! }
  if (code === 'document_locked') return { key: 'specs.sources.errors.locked' }
  if (code === 'limit_reached') return limitWords(error) ?? { key: detailString(error, 'limit') === 'figma_frames_per_file' ? 'specs.sources.errors.framesLimit' : 'specs.sources.errors.limit', values: { max: detailNumber(error, 'max') ?? 0 } }
  if (code === 'feature_disabled') return { key: detailString(error, 'flag') === 'specs.drift_differences' ? 'specs.sources.errors.differencesOff' : 'specs.sources.errors.off' }
  return specsProblem(error)
}

/** Whether a refusal means that these sources are not for this person (or not now): nothing is shown, not an error. */
export function refusesSources(error: unknown): boolean {
  const status = statusOf(error)
  return codeOf(error) === 'feature_disabled' || status === 403 || status === 404
}

/** A long text's start, on one line, for a list or a menu. */
export function shortened(text: string, max: number): string {
  const line = Array.from(text.replace(/\s+/g, ' ').trim())
  return line.length > max ? `${line.slice(0, max - 1).join('')}…` : line.join('')
}

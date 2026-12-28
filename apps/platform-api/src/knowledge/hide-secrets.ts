/**
 * DRD-9: a line of a file that looks like a password or a key is hidden, and the rest of the file is read. Every such line
 * is `[line hidden: looks like a secret]` in what is stored, searched and given to an agent; a private key is hidden from
 * its first line to its last. The file's own bytes stay as they are, so its preview and its download show the line to the
 * people who may read it.
 *
 * The file is refused, as every file with a secret was before this, when
 * - the organisation wants that (`settings.specs.refuseSecretFiles`, the switch "Refuse files with secrets"),
 * - more than HIDDEN_PLACES_MAX places or HIDDEN_SHARE_MAX of its lines would be hidden: that is a list of secrets,
 * - the check still finds one after the lines were hidden, or
 * - it is an image: an agent looks at the image itself.
 *
 * What a person types (a note, a description, the text of a scanned page) is not hidden but refused: they can take it out.
 */
import type { OrgTx } from '@nexgile/db'
import { findSecretsInContent, maskSecretLines, NAMED_PASSWORD, namedPasswordLines, type HiddenPlace } from '@nexgile/shared/artifacts/secret-check'
import { HIDDEN_SECRET_LINE } from '@nexgile/shared/artifacts/secret-patterns'
import type { AuditSink } from '../audit/sink.ts'
import { PICTURE_WORDS, pictureWords } from '@nexgile/file-readers/pictures'
import type { ExtractResult } from './extractor.ts'
import type { FilePart } from './file-parts.ts'
import { hiddenNote, type HiddenLines } from './hidden-lines.ts'
import type { VersionRef } from './page-store.ts'
import type { SecretFinding } from './refuse.ts'

/** Places of one file that are hidden; a private key is one, however many lines it has. */
export const HIDDEN_PLACES_MAX = 20
/** The part of a file's lines with something on them that is hidden at most. */
export const HIDDEN_SHARE_MAX = 0.05

/** The file has to be refused; thrown so that nothing of its conversion stays. */
export class SecretsRefused extends Error {
  constructor(readonly finding: SecretFinding) {
    super('the file is refused for its secrets')
    this.name = 'SecretsRefused'
  }
}

export const findingOf = ({ rules, line, page }: HiddenLines): SecretFinding => ({ rule: rules[0]!, line, ...(page === undefined ? {} : { page }) })

const linesOf = ({ rules, from, to }: HiddenPlace): HiddenLines => ({ rules, line: from, ...(to > from ? { to } : {}) })

/** The first secret of a text that is stored whole or not at all. */
export function secretIn(text: string): SecretFinding | null {
  const found = findSecretsInContent(text)[0]
  return found ? { rule: found.rule, line: found.line ?? 0 } : null
}

/**
 * The first secret of a text that a person or an agent writes here (a note, a description, the text of a scanned page), a
 * password next to its name too: a file's line with one is hidden, but these words are refused, and must be as strict.
 */
export function secretInTyped(text: string): SecretFinding | null {
  const [line] = namedPasswordLines(text.split('\n'))
  return secretIn(text) ?? (line === undefined ? null : { rule: NAMED_PASSWORD.id, line })
}

/** A text with its secrets hidden; `refuse` when the check still finds one in it. */
export function hideInText(text: string): { text: string; hidden: HiddenLines[]; refuse: SecretFinding | null } {
  const masked = maskSecretLines(text, PICTURE_WORDS, { named: true })
  return { text: masked.text, hidden: masked.places.map(linesOf), refuse: secretIn(masked.text) }
}

/** Where each line begins. */
function lineStarts(text: string): number[] {
  const starts = [0]
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) starts.push(i + 1)
  return starts
}

/** The last of `starts` (ascending, the first is 0) at or before `offset`. */
function indexAt(starts: readonly number[], offset: number): number {
  let [low, high] = [0, starts.length - 1]
  while (low < high) {
    const middle = (low + high + 1) >> 1
    if (starts[middle]! <= offset) low = middle
    else high = middle - 1
  }
  return low
}

/** The name of a place in a file (a sheet, a heading), or that it is hidden: a file's notes show it. */
const safePlace = (place: string): string => (secretIn(place) ? HIDDEN_SECRET_LINE : place)

function withSafePlaces(read: ExtractResult): ExtractResult {
  const places = [...read.report.flatMap((n) => n.places), ...(read.pictures ?? []).map((p) => p.place)]
  if (!places.some((p) => secretIn(p))) return read
  return {
    ...read,
    report: read.report.map((n) => ({ ...n, places: n.places.map(safePlace) })),
    ...(read.pictures ? { pictures: read.pictures.map((p) => ({ ...p, place: safePlace(p.place) })) } : {}),
  }
}

/**
 * What the converter read, with its secrets hidden: the lines of a PDF are named by their page, and the places of its pages
 * and pictures are the ones in the new text. The same object when there is none.
 */
export function hideInFile(converted: ExtractResult): { read: ExtractResult; hidden: HiddenLines[]; refuse: SecretFinding | null } {
  const read = withSafePlaces(converted)
  const { text, hidden: found, refuse } = hideInText(read.markdown)
  const hidden = [...(read.hidden ?? []), ...found].sort((a, b) => a.line - b.line)
  if (hidden.length === 0 || refuse) return { read, hidden, refuse }
  const [before, after] = [lineStarts(read.markdown), lineStarts(text)]
  const isHidden = new Set(found.flatMap(({ line, to = line }) => Array.from({ length: to - line + 1 }, (_, i) => line - 1 + i)))
  const moved = (offset: number): number => {
    const line = indexAt(before, offset)
    return isHidden.has(line) ? after[line]! : after[line]! + offset - before[line]!
  }
  const pages = read.filePages?.starts
  const placed = !pages
    ? hidden
    : hidden.map((h): HiddenLines => {
        const page = indexAt(pages, before[h.line - 1]!)
        const above = indexAt(before, pages[page]!)
        return { rules: h.rules, line: h.line - above, ...(h.to === undefined ? {} : { to: h.to - above }), page: page + 1 }
      })
  const pictures = read.pictures?.flatMap((p) => {
    const at = isHidden.has(indexAt(before, p.at)) ? text.indexOf(pictureWords(p.number), moved(p.at)) : moved(p.at)
    return at < 0 ? [] : [{ ...p, at }]
  })
  return {
    read: { ...read, markdown: text, report: [hiddenNote(placed), ...read.report], ...(pictures ? { pictures } : {}), ...(pages ? { filePages: { ...read.filePages!, starts: pages.map(moved) } } : {}) },
    hidden: placed,
    refuse: null,
  }
}

/** A part of a long file as it is kept in the database until the whole file is read (DRD-12): without its secrets. `refuse` as in `hideInText`. */
export function keptPart(part: FilePart): { part: FilePart; refuse: SecretFinding | null } {
  const { read, hidden, refuse } = hideInFile({ ...part, report: part.notes, converterVersion: null })
  const notes = read.report.filter((n) => n.code !== 'hidden_lines')
  return { part: { ...part, markdown: read.markdown, notes, pictures: read.pictures ?? [], ...(hidden.length > 0 ? { hidden } : {}) }, refuse }
}

/** The finding to refuse a file for whose text is a list of secrets, or null. `whole`: no more of it is to come, so its share counts. */
export function tooManyHidden(text: string, hidden: readonly HiddenLines[], whole: boolean): SecretFinding | null {
  if (hidden.length === 0) return null
  const lines = text.split('\n').filter((line) => line.trim() !== '')
  const share = lines.filter((line) => line.includes(HIDDEN_SECRET_LINE)).length / lines.length
  return hidden.length > HIDDEN_PLACES_MAX || (whole && share > HIDDEN_SHARE_MAX) ? findingOf(hidden[0]!) : null
}

/** Whether the organisation refuses every file with a secret; no until an owner or admin says so. */
export async function refusesSecretFiles(tx: OrgTx): Promise<boolean> {
  const [row] = await tx.named('knowledge.refuse_secret_files')<{ enabled: unknown }>`
    select settings->'specs'->'refuseSecretFiles' as enabled from organizations where id = ${tx.orgId} and deleted_at is null`
  return row?.enabled === true
}

/** `specs.knowledge.lines_hidden`, in the transaction that stores the text; nothing when no line was hidden. */
export async function recordHidden(tx: OrgTx, audit: Pick<AuditSink, 'record'> | undefined, at: VersionRef, hidden: readonly HiddenLines[], job: string): Promise<void> {
  if (hidden.length === 0) return
  await audit?.record(
    { action: 'specs.knowledge.lines_hidden', orgId: tx.orgId, actor: { type: 'system', id: job }, target: { type: 'knowledge_file', id: at.fileId }, outcome: 'success', details: { version: at.version, hidden: hidden.map((h) => ({ ...h })) } },
    tx,
  )
}

/**
 * TRC-1: the sources of a requirement: which file (and which version of it), web page, work item, comment, attachment
 * or person's word a criterion, a requirement or another heading of a spec document rests on, with the words it quotes
 * (`requirement_sources`, migration 0151; docs/specs/sources.md).
 *
 * - `addSource` (`POST …/documents/:documentId/sources`): the place is found in the live document (with a suggestion, in
 *   the text as it would be once that is accepted), what is named is checked with the person's own rights, and a quote
 *   is looked for in the text of the file's version (`@nexgile/spec-model`'s `quoteIndex`): one that is not there is 422
 *   `source_refused` with `details.problem`, and the row keeps the file's own words. Adding needs `specs.document.edit`
 *   (never on an approved document: 409 `document_locked`), or `specs.document.suggest` for a pending suggestion the
 *   person made; the source then waits with it (`proposed`).
 * - `removeSource`: the row stays with `removed_at`, for the versions that list it. A proposed one is deleted.
 * - `listSources`, `versionSources`: every read checks the reader's rights on what is named, not on what was stored:
 *   a file (`knowledge.read` where it lives now), a work item, a comment or lines of code (a role on the project), an
 *   attachment (the chat's owner). Without them only the place, the kind and the date are answered.
 * - `followSourcesInTx` runs in `materializeInTx`: when a document's Markdown changes, each source follows its place
 *   (`followRememberedAnchors`); one whose place is gone keeps its row (`anchor_gone_at`) and comes back with it.
 * - `activateSourcesInTx`, `dropSourcesInTx`: a suggestion's sources in the transaction of its decision.
 *
 * - `confirmSource` (RUL-1.2): lines of code that a push changed are still what the place rests on: the new ones take the
 *   place of the old ones. The document's text stays, so that it can be said of an approved one too.
 *
 * RUL-1: a source of the kind `code` names lines of a connected repository. The host is asked before the transaction
 * (rule-evidence/check.ts), and what the row stores beside its place is in `requirement_source_code`
 * (rule-evidence/rows.ts). Kill switch `specs.rule_evidence`.
 *
 * RUL-2: a source of the kind `conclusion` is an agent's sentence on why it concluded a rule that no line of code says
 * (`conclusionSource`). It and lines of code keep the key of the words they were named for (`wording_key`): of other words
 * they show nothing (rule-certainty.ts). People do not name one: a person who knows confirms the rule.
 *
 * DSI-5: a source of the kind `frame` names a frame in Figma, by its link, of a file that was chosen for the project. Figma
 * is asked before the transaction (frames/service.ts); what the frame showed is in `requirement_source_frames`
 * (frames/store.ts), read by people with a role on the project. Kill switch `specs.figma_frames`.
 *
 * DBR-2: a source of the kind `config_row` names one cell of a configuration table that somebody imported: the row by the
 * values of its key, and the value it has (`requirement_source_config_rows`, config-tables/store.ts), read by people with a
 * role on the project. Kill switch `specs.config_tables`.
 *
 * DBR-3.2: a source of the kind `change` is what somebody wrote about the change of a rule's code, kept from the answer to
 * "Why?" (`rule-why/service.ts`, `changeSource`). It is read with a role on the project; while the organisation limits
 * the agent to what a person can open at the Git host (BRN-4), only by who can open the repository (`SourceReader`). It
 * is not exported: the repository of the export may be read by others.
 *
 * JSY-3: a source of the kind `ticket` names words of a ticket copied from the organisation's Jira, or of a comment of it
 * (trackers/quotes.ts), read by people with a role on the project. Kill switch `specs.tracker_comments`.
 *
 * Nothing here ever changes a document. Events: `specs.source.added`, `specs.source.removed`, `specs.source.confirmed`, `specs.source.dated`, `specs.source.meant` with ids and the kind,
 * never a name, a quote or an address. Kill switch `specs.requirement_sources`: while off nothing can be added and
 * nothing is listed; rows keep following their text.
 */
import type { Db, OrgTx } from '@nexgile/db'
import {
  COMMENT_MENTION,
  OPEN_POINT_KEY_PATTERN,
  openPointKey,
  REQUIREMENT_SOURCE_LIMITS,
  type ConfirmRequirementSourceBody,
  type CreateRequirementSourceBody,
  type KnowledgeValidityBody,
  type OpenPointKind,
  type KnowledgeOriginalPlace,
  type OpenPointState,
  type PicturePart,
  type RequirementSource,
  type RequirementSourceCode,
  type RequirementSourceComment,
  type RequirementSourceConfigRow,
  type RequirementSourceKind,
  type RequirementSourceOrigin,
  type RequirementSourceProblem,
  type RequirementSourceShared,
  type RequirementSourceTarget,
  type RequirementSourceMeasurement,
  type RequirementSourceObservation,
  type RequirementSourceTicket,
  type RequirementSourceTwoWays,
  type NamedSourceKind,
  type SourceValidity,
  type SPECS_SOURCES_ROUTES,
  type SuggestionSource,
  type SuggestionSourceRef,
} from '@nexgile/platform-client'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { decideSuggestion as decideMarks, type CollabDocAdapter, type SpecDocumentKind } from '@nexgile/spec-editor'
import {
  changedPlaces,
  findSourceAnchor,
  isAmbiguousAnchor,
  kindOfAnchorId,
  partWithAnchor,
  quoteIndex,
  resolveSourceAnchor,
  sameAnchorWords,
  sourceAnchorsOf,
  type FoundQuote,
  type QuotePassage,
  type QuoteProblem,
  type SourceAnchor,
} from '@nexgile/spec-model'
import { parseFeatureRules, ruleKey, statementsOf } from '@nexgile/spec-model/feature-rules'
import { RULE_REASON_MAX_CHARS } from '@nexgile/spec-model/rule-certainty'
import { sourceValueKey, type SourceWithValues } from '@nexgile/spec-model/source-readings'
import * as Y from 'yjs'
import { memberIdOf, scopesOf } from '../authz/authorize.ts'
import { scopesCover } from '../authz/scopes.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { Principal, RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { isReadByPerson } from '../modules/git/git-settings.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { readableKnowledgeFiles, type ReadableKnowledgeFile, type WhenUnchecked } from '../knowledge/authz.ts'
import { sectionsOf } from '../knowledge/chunker.ts'
import { countsIn, filesNotSharedWith } from '../knowledge/shared/rule.ts'
import { originalPlaces, versionKey } from '../knowledge/original-places.ts'
import { stateMarksOf } from '../knowledge/states/read.ts'
import { trustOf } from '../knowledge/trust/read.ts'
import { knowledgeFilePassages } from '../knowledge/text.ts'
import { sourcesDue } from '../knowledge/version-texts.ts'
import { eventActor, recordSpecsEvent, type SpecsEventContext } from './activity.ts'
import { personScopeCheck } from './agent-jobs/person-scope.ts'
import { documentActionsOf, effectiveRole, findLiveDocumentProject } from './authz.ts'
import { readLiveDocument } from './collab/index.ts'
import { coverageEnv } from './design-docs/routes.ts'
import { actorOf, documentResource, OWN_AUDIT, READS, sharedDocumentResource, traceProject, WRITES } from './http.ts'
import { checkCodeSources, codeRefusalText, type CodeCheckEnv, type CodeOutcome, type CodeRefusal } from './rule-evidence/check.ts'
import { documentCodeFiles } from './rule-evidence/coverage.ts'
import { codeCheckEnv } from './rule-evidence/env.ts'
import { enqueueEvidenceCheck, followNamedCode } from './rule-evidence/jobs.ts'
import { codeIdentity, codeLabel, codeOf, insertCode, type CheckedCode, takeLinesOfNow } from './rule-evidence/rows.ts'
import { enqueueFollowUp } from './shared-requirements/queue.ts'
import { confirmShared, insertSourceShared, lockSharedOf, sharedOf, usedIdentity, usedLabel, type UsedRequirement } from './shared-requirements/store.ts'
import { chosenCell, CONFIG_TABLES_FLAG, namedCell, type CellByName } from './config-tables/service.ts'
import { cellIdentity, cellLabel, cellsOfSources, insertSourceCell, lockTableOf, takeValueOfNow, type NamedCell } from './config-tables/store.ts'
import { FIGMA_FRAMES_FLAG } from './frames/read.ts'
import { checkFrame, frameDeps, type CheckedFrame, type FrameDeps } from './frames/service.ts'
import { observationsOf } from './lost-programs/store.ts'
import { askedInMeetings } from './meetings/asked.ts'
import { insertSourceMeasurement, lockMeasurementsOf, measurementsOf, takeMeasurementOfNow, type MeasuredLimit } from './measurements/store.ts'
import { frameAt, framesOf, insertSourceFrame, lockFrameOf, takeFrameOfNow, type ShownFrame } from './frames/store.ts'
import { ticketSourcesOf, ticketWords } from '../trackers/quotes.ts'
import { syncFeatureRules } from './feature-rules.ts'
import { fullDepthOf } from './full-depth.ts'
import { DESCRIPTION_NAME, writtenForProduct, type Written } from './recovery/new-product.ts'
import { nameForWordsOfNow, wordingKey } from './rule-certainty.ts'
import { changeJson, changesOf, lockFilesOf, stillHolds, takePassageOfNow, withdrawnSources, type StoredChange } from './source-changes/rows.ts'
import { knownDifferences, type KnownDifference } from './source-changes/known-differences.ts'
import { configChangesShown, frameChangesShown, knownDifferencesShown, measurementChangesShown, sharedChangesShown, sourceTwoWaysShown } from './source-changes/switch.ts'
import { answerValidity, hiddenValidity, holdsOn, setSourceValidity, validityOfSources } from './source-changes/validity.ts'
import { lockSourceDocument, replaceSourcesInTx } from './source-rows.ts'
import { keepReading, sourcesWithValues, twoWaysOfSources } from './source-two-ways.ts'
import { keepsSpeakerNames, pathWithoutNames } from './speaker-names.ts'
import { isBlockHeading, spokenOf } from './spoken-sources.ts'
import type { SpecsChangeActor } from './store.ts'
import { projectWritingStandard } from './templates.ts'
import { TWO_WAYS_FLAG } from './two-ways.ts'
import { versionResource } from './versions/store.ts'

const L = REQUIREMENT_SOURCE_LIMITS
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** The start of a comment that a list shows. */
const COMMENT_CHARS = 300

const sha256Hex = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')
const cutChars = (text: string, max: number) => Array.from(text).slice(0, max).join('')
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()
function uuidArray(ids: readonly string[]): string {
  for (const id of ids) if (!UUID.test(id)) throw new TypeError('requirement_sources: not an id')
  return `{${ids.join(',')}}`
}
/** A Postgres text[] literal. */
export const textArray = (values: readonly string[]) => `{${values.map((v) => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(',')}}`

/** 422 `source_refused`: why a source cannot be attached, for a person and for a program. */
export class SourceRefused extends ApiError {
  constructor(
    readonly problem: RequirementSourceProblem,
    /** RUL-1: where the words of a piece of code stand, and how many lines its file has. */
    readonly where: Omit<CodeRefusal, 'problem'> = {},
  ) {
    super('source_refused', problemText({ problem, ...where }), { details: { problem, ...where } })
  }
}

/** Why a source was refused, in plain words; of lines of code with where they stand. */
export const problemText = (refusal: CodeRefusal): string => ((refusal.places || refusal.lines !== undefined) && codeRefusalText(refusal)) || PROBLEM_TEXT[refusal.problem]

/** Each problem in plain words (the API's message and the agent's tools; the web app has its own strings). */
export const PROBLEM_TEXT: Readonly<Record<RequirementSourceProblem, string>> = {
  anchor_not_found: 'The document has no such criterion, requirement or heading.',
  anchor_repeated: 'The document has this number more than once, so it does not say which place is meant. Give each its own number, or name the second one as 1.2~2.',
  anchor_unchanged: 'Your text leaves this place as it was: name a place that it writes or changes (a new criterion is a numbered item under its requirement\'s Acceptance Criteria heading).',
  not_found: 'There is no such source here, or you may not open it.',
  no_text: 'The file has no text to quote (yet).',
  version_not_kept: 'The text of that version is no longer kept: quote the current version.',
  quote_not_found: 'These words are not in the text of the file.',
  quote_too_short: 'The quote is too short to prove anything: take a whole sentence.',
  quote_too_long: `The quote is longer than ${L.quoteChars} characters: take the sentence the requirement rests on.`,
  quote_missing: 'The source needs a quote.',
  already_there: 'This place has this source already.',
  repository_not_connected: 'No repository of that name is connected to the project: name it as owner/name.',
  commit_not_found: 'The repository has no such commit. Name one that was pushed, or none for the newest of the default branch.',
  file_not_found: 'The repository has no such file at that commit.',
  file_hidden: "The repository's .nexgileignore hides this file from the agent: leave it out, and do not try to read it another way.",
  file_too_large: 'The file is too large to be compared.',
  lines_outside: 'The file has fewer lines.',
  lines_wrong: 'These lines hold other code: the words are elsewhere in the file.',
  too_many_lines: `One piece of evidence has at most ${L.codeLines} lines: name the lines that decide the rule.`,
  lines_too_long: `The lines have more than ${L.codeChars} characters: name fewer of them.`,
  test_off: 'These lines stand in a test that is switched off, so they prove nothing.',
  link_invalid: 'This is not the link to a frame in Figma: select the frame there and copy the link to the selection.',
  figma_file_not_chosen: 'This file in Figma is not one of those that the project reads: an Owner or Admin of the organisation can add it in the project settings.',
  frame_not_found: 'The file in Figma has no such frame.',
  frame_not_ready: 'This frame is not marked ready for development in Figma, and the project takes only frames that are.',
  frame_not_read: 'Figma cannot be asked for this frame at the moment. Try it again later.',
  frame_too_large: 'The frame holds too much to be read: name a smaller one in it.',
  config_table_not_found: 'The project has no such configuration table: name one of read_config_tables, with its system when several have this name.',
  config_row_not_found: 'The table has no row with these values, or several: name the values of the columns that tell its rows apart.',
  config_column_not_found: 'The table has no such column, or it was left out when the table was imported.',
  config_value_differs: 'The table has another value there: read the row again and take the value it has.',
  line_not_found: 'This chat has no line of this number: name one of your lists, L4.',
  line_struck: 'The person struck this line: write nothing of it.',
  line_not_agreed: 'The person has not answered these lists: write only from lines that they agreed to, or name the file and its words.',
  ticket_not_found: 'No such ticket is copied into this project, or the copy has no comment of this number.',
  ticket_words_not_found: 'The ticket or the comment does not say these words: copy a sentence of it word for word, and name the comment it stands in.',
}

/** What a quote that was not found, or that cannot be looked for, is refused as. */
export const QUOTE_PROBLEMS: Readonly<Record<QuoteProblem, RequirementSourceProblem>> = {
  empty: 'quote_missing',
  too_short: 'quote_too_short',
  too_long: 'quote_too_long',
  not_found: 'quote_not_found',
}

// ── rights ──────────────────────────────────────────────────────────────────

/** Whose rights a read or a check uses: a person, narrowed by the scopes of their token. */
export interface SourceReader {
  userId: string
  scopes?: readonly string[] | null | undefined
  /** The Git repositories (lower-case ids) they can open at their host, when that was asked (`PersonScope.readable`); a `change` needs it while BRN-4 is on. */
  opens?: ReadonlySet<string> | null | undefined
}

export function readerOf(principal: Principal): SourceReader {
  const userId = memberIdOf(principal)
  if (!userId) throw new ApiError('unauthenticated')
  return { userId, scopes: scopesOf(principal) }
}

/** Whether the reader's token, if they came with one, may read knowledge files at all. */
export const mayReadKnowledge = (reader: SourceReader) => !reader.scopes || scopesCover(reader.scopes, 'knowledge.read')

// ── what a source names ─────────────────────────────────────────────────────

/** What a checked source stores. */
export interface CheckedSource {
  kind: RequirementSourceKind
  fileId: string | null
  fileVersion: number | null
  refId: string | null
  url: string | null
  label: string | null
  headingPath: string[]
  quote: string | null
  /** RUL-1: the lines of a source of the kind `code`. */
  code: CheckedCode | null
  /** DBR-2: the cell of a source of the kind `config_row`; null for one whose table is not here (an import). */
  cell: NamedCell | null
  /** JSY-3: the day the words are of, where they have one of their own (a comment of a ticket). */
  day?: string | null
  /** IMP-8: the measurement a target was set with, and its limit. */
  measured?: MeasuredLimit
  /** SGN-6: the requirement of another project whose text the place has, and its version. */
  shared?: UsedRequirement
  /** TRC-5: who wrote the words of a statement, and when, in the comment `refId`; RUL-5: in an interview. */
  said?: { by: string | null; at: Date }
  /** DPH-8: of a picture, the part of it that the place comes from. */
  part?: StoredPart
}

/** DPH-8: a part of a picture as its source stores it. `same`: what tells the picture from every other (its bytes, or a frame's address); nobody is shown it. */
export type StoredPart = PicturePart & { same: string }

/** What tells the parts of one picture apart. */
const partIdentity = (p: StoredPart): string => sha256Hex(JSON.stringify([p.same, p.page, p.picture, p.kind, p.name, p.says]))

const EMPTY: Omit<CheckedSource, 'kind'> = { fileId: null, fileVersion: null, refId: null, url: null, label: null, headingPath: [], quote: null, code: null, cell: null }

/** DBR-2: a cell of a configuration table as a source stores it: `refId` is the table. */
export const cellSource = (cell: NamedCell): CheckedSource => ({ ...EMPTY, kind: 'config_row', refId: cell.tableId, label: cellLabel(cell), quote: cell.value === '' ? null : cutChars(cell.value, L.quoteChars), cell })
const cellOr = (found: Awaited<ReturnType<typeof chosenCell>>) => {
  if ('refused' in found) throw new SourceRefused(found.refused)
  return cellSource(found.cell)
}

/** DSI-5: a frame in Figma as a source stores it: `refId` is its row here. */
const frameSource = (frame: CheckedFrame): CheckedSource => ({ ...EMPTY, kind: 'frame', refId: frame.id, url: frame.url, label: frame.label })

/** DPH-8: a part of a picture as a source stores it: the file, attached file or frame it is in, without words of a file. */
export const partSource = (of: Partial<CheckedSource> & { kind: 'knowledge' | 'attachment' | 'frame'; part: StoredPart }): CheckedSource => ({ ...EMPTY, ...of, ...(of.label ? { label: cutChars(oneLine(of.label), L.labelChars) } : {}) })

/** RUL-1: lines of code as a source stores them. */
export const codeSource = (code: CheckedCode): CheckedSource => ({ ...EMPTY, kind: 'code', label: codeLabel(code), code })

/** TRC-5: what a person wrote in a comment (RUL-5: or answered in an interview, `commentId` null), as a statement of the requirement: its mentions as names, on one line. */
export function saidSource({ commentId, words, by, at }: { commentId: string | null; words: string; by: string | null; at: Date }): CheckedSource {
  const statement = oneLine(redactSecretsInText(words.replace(COMMENT_MENTION, '@$1')))
  if (!statement) throw new SourceRefused('quote_missing')
  const whole = Array.from(statement).length <= L.quoteChars
  return { ...EMPTY, kind: 'statement', refId: commentId, quote: whole ? statement : `${cutChars(statement, L.quoteChars - 1)}…`, said: { by, at } }
}

/** RUL-2: why an agent concluded a rule, as a source stores it. */
export const conclusionSource = (reason: string): CheckedSource => ({ ...EMPTY, kind: 'conclusion', quote: cutChars(oneLine(redactSecretsInText(reason)), RULE_REASON_MAX_CHARS) })

/** DBR-10: what was seen on a screen of a program whose source is lost, as the source of the rule that says it. */
export const observationSource = (o: { screenId: string; program: string; screen: string; seen: string }): CheckedSource => ({ ...EMPTY, kind: 'observation', refId: o.screenId, label: cutChars(`${o.program}, ${o.screen}`, L.labelChars), quote: cutChars(o.seen, L.quoteChars) })

/** IMP-8: what was measured of today's system, as the source of the target that was set from it; `quote` says it in words. */
export const measurementSource = ({ series, limit, share }: { series: MeasuredLimit['seen'] } & Omit<MeasuredLimit, 'seen'>, quote: string): CheckedSource => ({ ...EMPTY, kind: 'measurement', label: cutChars(series.name, L.labelChars), quote, measured: { seen: series, limit, share } })

/** SGN-6: a requirement of another project as the source of the place that has its text; `refId` is the shared requirement. */
export const sharedSource = (used: UsedRequirement): CheckedSource => ({ ...EMPTY, kind: 'shared', refId: used.sharedId, label: usedLabel(used), shared: used })

/** DBR-3.2: the words that say why the code of a rule was changed: where they stand (`name`), and the day of the change. */
export const changeSource = (c: { connectionId: string | null; name: string; date: string; url: string | null; quote: string }): CheckedSource => ({
  ...EMPTY,
  kind: 'change',
  refId: c.connectionId,
  url: c.url && c.url.length <= L.urlChars ? c.url : null,
  label: `${cutChars(oneLine(c.name), L.labelChars - 13)} (${c.date.slice(0, 10)})`,
  quote: cutChars(c.quote, L.quoteChars),
})

/** Whether a place has this source, of a kind that quotes words. */
export async function hasSource(tx: OrgTx, documentId: string, anchor: string, s: CheckedSource): Promise<boolean> {
  const rows = await tx.named('specs.sources.has')<{ id: string }>`
    select id from requirement_sources
    where org_id = ${tx.orgId} and document_id = ${documentId} and anchor = ${anchor} and kind = ${s.kind} and removed_at is null and activated_at is not null
      and ref_id is not distinct from ${s.refId}::uuid and url is not distinct from ${s.url}::text and quote_sha256 = ${sha256Hex(s.quote ?? '')} limit 1`
  return rows.length > 0
}

/** What a new source can name that the database alone can check: code is read from its host (`checkCodeSources`), a frame from Figma (`checkFrame`); a cell has `checkCell`. */
export type StoredTarget = Exclude<RequirementSourceTarget, { kind: 'code' | 'frame' | 'config_row' }>

export const headingsOf = (path: readonly string[]) => path.slice(0, L.headings).map((h) => cutChars(oneLine(h), L.headingChars))

export function foundOr(found: FoundQuote | QuoteProblem): FoundQuote {
  if (typeof found === 'string') throw new SourceRefused(QUOTE_PROBLEMS[found])
  return found
}

/**
 * WHL-7: words that people wrote of the project itself as a source stores them: what somebody said, with the name of the text they stand in.
 * `by`, `at`: who answered it in Get started, and when.
 */
export const writtenSource = ({ name, headings, quote, by, at }: { name: string | null; headings: readonly string[]; quote: string; by: string | null; at: Date | null }): CheckedSource => ({
  ...EMPTY,
  kind: 'statement',
  label: name && cutChars(oneLine(name), L.labelChars),
  headingPath: headingsOf(headings),
  quote: cutChars(quote, L.quoteChars),
  ...(at ? { said: { by, at } } : {}),
})

/** The files one call quotes, each read once (an agent names many sentences of one file). */
export class QuotedFiles {
  private readonly texts = new Map<string, Promise<{ version: number; passages: readonly QuotePassage[]; find: ReturnType<typeof quoteIndex>['find'] } | null>>()
  private readonly files = new Map<string, ReadableKnowledgeFile | null>()
  private readonly attachments = new Map<string, Promise<AttachedFile | null>>()

  constructor(
    private readonly tx: OrgTx,
    private readonly reader: SourceReader,
    private readonly projectId: string,
    /** SRC-6.3: of a file whose source could not say just now who may open it. */
    private readonly whenUnchecked: WhenUnchecked = 'refuse',
  ) {}

  /** A file of the project or of the organisation that the reader may open now; null otherwise. */
  async file(fileId: string): Promise<ReadableKnowledgeFile | null> {
    await this.know([fileId])
    return this.files.get(fileId) ?? null
  }

  /** Looks up several at once, so that their source is asked once. */
  async know(fileIds: readonly string[]): Promise<void> {
    const wanted = mayReadKnowledge(this.reader) ? fileIds.filter((id) => !this.files.has(id)) : []
    if (wanted.length === 0) return
    const readable = await readableKnowledgeFiles(this.tx, this.reader.userId, wanted, { inProject: this.projectId, whenUnchecked: this.whenUnchecked })
    for (const id of wanted) this.files.set(id, readable.get(id) ?? null)
  }

  async text(fileId: string) {
    let text = this.texts.get(fileId)
    if (!text) {
      text = this.tx.readFilesAs({ userId: this.reader.userId }, () => knowledgeFilePassages(this.tx, fileId)).then((t) => (t ? { version: t.version, passages: t.passages, find: quoteIndex(t.passages).find } : null))
      this.texts.set(fileId, text)
    }
    return text
  }

  /** A file that the reader attached to one of their chats in the project, and its words; null when there is none. */
  async attached(id: string): Promise<AttachedFile | null> {
    let file = this.attachments.get(id)
    if (!file) {
      file = this.tx.named('specs.sources.attachment')<Omit<AttachedFile, 'find'> & { text: string | null }>`
        select a.id, a.chat_id as "chatId", a.name, a.content_type as "contentType", a.sha256, a.width, a.height, a.text
        from spec_agent_chat_attachments a join spec_agent_chats c on c.id = a.chat_id and c.org_id = a.org_id
        where a.org_id = ${this.tx.orgId} and a.id = ${id} and a.user_id = ${this.reader.userId} and a.status = 'ready' and c.project_id = ${this.projectId}`.then(([row]) => {
        if (!row) return null
        const { text, ...facts } = row
        return { ...facts, find: text ? quoteIndex(attachmentPassages(text)).find : null }
      })
      this.attachments.set(id, file)
    }
    return file
  }
}

/** A file attached to a chat. `find`: looks for words in its text; null for one without any, a picture above all. */
export interface AttachedFile {
  id: string
  chatId: string
  name: string
  contentType: string
  sha256: string
  width: number | null
  height: number | null
  find: ReturnType<typeof quoteIndex>['find'] | null
}

/** An attachment's text as pieces under its headings. */
function attachmentPassages(markdown: string): QuotePassage[] {
  return sectionsOf(redactSecretsInText(markdown)).flatMap((s) => {
    const heading = s.path[s.path.length - 1]
    return [...(heading ? [{ headingPath: s.path, text: heading }] : []), { headingPath: s.path, text: s.lines.join('\n') }]
  })
}

/**
 * Checks what a new source names with the reader's rights, and finds its words. Throws `SourceRefused`: a thing that is
 * not there, one of another project and one the reader may not open are all `not_found`.
 */
export async function checkSourceTarget(tx: OrgTx, reader: SourceReader, projectId: string, target: StoredTarget, files = new QuotedFiles(tx, reader, projectId)): Promise<CheckedSource & { kind: StoredTarget['kind'] }> {
  switch (target.kind) {
    case 'knowledge': {
      const file = await files.file(target.fileId)
      if (!file) throw new SourceRefused('not_found')
      const text = await files.text(target.fileId)
      if (!text) throw new SourceRefused('no_text')
      if (target.version !== undefined && target.version !== text.version) throw new SourceRefused('version_not_kept')
      const found = foundOr(text.find(target.quote, target.section))
      return { ...EMPTY, kind: 'knowledge', fileId: file.id, fileVersion: text.version, headingPath: headingsOf(found.headingPath), quote: cutChars(found.exact, L.quoteChars) }
    }
    case 'attachment': {
      const file = await files.attached(target.attachmentId)
      if (!file) throw new SourceRefused('not_found')
      if (!file.find) throw new SourceRefused('no_text')
      const found = foundOr(file.find(target.quote, target.section))
      return { ...EMPTY, kind: 'attachment', refId: target.attachmentId, label: cutChars(file.name, L.labelChars), headingPath: headingsOf(found.headingPath), quote: cutChars(found.exact, L.quoteChars) }
    }
    case 'web': {
      // the page is not read again here: the quote is what the person or the agent says it holds
      const quote = target.quote ? oneLine(redactSecretsInText(target.quote)) : ''
      if (Array.from(quote).length > L.quoteChars) throw new SourceRefused('quote_too_long')
      return { ...EMPTY, kind: 'web', url: new URL(target.url).href, label: target.title ? cutChars(oneLine(target.title), L.labelChars) : null, quote: quote || null }
    }
    case 'work_item': {
      const rows = await tx.named('specs.sources.work_item')<{ key: string }>`
        select p.key || '-' || i.number as key from work_items i join spec_projects p on p.id = i.project_id and p.org_id = i.org_id
        where i.org_id = ${tx.orgId} and i.id = ${target.workItemId} and i.project_id = ${projectId}`
      if (!rows[0] || !(await hasProjectRole(tx, reader, projectId))) throw new SourceRefused('not_found')
      return { ...EMPTY, kind: 'work_item', refId: target.workItemId, label: rows[0].key }
    }
    case 'comment': {
      const rows = await tx.named('specs.sources.comment')<{ id: string }>`
        select c.id from spec_comments c join spec_comment_threads t on t.id = c.thread_id and t.org_id = c.org_id
        join spec_documents d on d.id = t.document_id and d.org_id = t.org_id and d.deleted_at is null
        where c.org_id = ${tx.orgId} and c.id = ${target.commentId} and t.project_id = ${projectId} and c.deleted_at is null`
      if (!rows[0] || !(await hasProjectRole(tx, reader, projectId))) throw new SourceRefused('not_found')
      return { ...EMPTY, kind: 'comment', refId: target.commentId }
    }
    case 'ticket': {
      const said = (await hasProjectRole(tx, reader, projectId)) ? await ticketWords(tx, projectId, target.ticket, target) : null
      if (!said) throw new SourceRefused('ticket_not_found')
      const quoted = said.find(target.quote)
      if (quoted === 'not_found') throw new SourceRefused('ticket_words_not_found')
      const found = foundOr(quoted)
      return { ...EMPTY, kind: 'ticket', refId: said.id, url: said.url, label: said.label, headingPath: headingsOf(found.headingPath), quote: cutChars(found.exact, L.quoteChars), day: said.day }
    }
    case 'statement': {
      const statement = oneLine(redactSecretsInText(target.statement))
      if (!statement) throw new SourceRefused('quote_missing')
      return { ...EMPTY, kind: 'statement', quote: cutChars(statement, L.quoteChars) }
    }
  }
}

/** DBR-2: the cell of a configuration table that a person chose, with their role on the project. */
async function checkCell(tx: OrgTx, reader: SourceReader, projectId: string, target: Extract<RequirementSourceTarget, { kind: 'config_row' }>): Promise<CheckedSource> {
  if (!(await hasProjectRole(tx, reader, projectId))) throw new SourceRefused('config_table_not_found')
  return cellOr(await chosenCell(tx, projectId, target))
}

async function hasProjectRole(tx: OrgTx, reader: SourceReader, projectId: string): Promise<boolean> {
  const project = await findLiveDocumentProject(tx, projectId)
  return Boolean(project && (await effectiveRole(tx, { userId: reader.userId }, project)))
}

// ── what an agent names ─────────────────────────────────────────────────────

/** A source as an agent names it with a suggestion or a new document: nothing in it is checked yet. */
export interface NamedSource {
  anchor: string
  /** A knowledge file, or a file the person attached to one of their chats. */
  fileId?: string | undefined
  /** JSY-3: in place of a file, a ticket copied from Jira (`SHOP-14`), and the number of a comment of it. */
  ticket?: string | undefined
  comment?: number | undefined
  /** REG-4: in place of a file, the open point (`OP-12`) that the text goes on with: an assumption nobody confirmed. */
  point?: string | undefined
  /** WHL-4: the text says what was decided at `point`, also where that is not what somebody assumed there. Otherwise it goes on with the assumption, which holds nothing once it was wrong. */
  decided?: boolean | undefined
  /** DBR-2: in place of a file, one cell of a configuration table, with the value that was read there. */
  cell?: CellByName | undefined
  /** WHL-7: in place of a file, what people wrote of the project itself: `description`, `answers` (of the reader to questions of the agent, and in Get started), or a product page (`page:problem`). */
  written?: string | undefined
  section?: string | undefined
  quote?: string | undefined
  /** DPH-8: in place of all that, a line that the agent took from a picture or notes in a chat of this person (`L4`). */
  taken?: TakenLineRef | undefined
}

/** One that was refused: which (its place in the list), and why. */
export interface RefusedSource extends CodeRefusal {
  index: number
}

/** 422 `source_refused` for a call that names several: `details.sources` says which, by their place in the list. */
export class SourcesRefused extends ApiError {
  constructor(readonly refused: readonly RefusedSource[]) {
    super('source_refused', PROBLEM_TEXT[refused[0]!.problem], { details: { problem: refused[0]!.problem, sources: refused.map((r) => ({ index: r.index, problem: r.problem })) } })
  }
}

/** DPH-8: a line of the lists in a chat's answers. */
export interface TakenLineRef {
  chatId: string
  line: string
}
/** Such a line as a source (`specs/taken/store.ts`, `takenLinesOf`). */
export type LineSource = (ref: TakenLineRef, files: QuotedFiles) => Promise<CheckedSource>

/**
 * Checks the files and the words of named sources with the reader's rights (`checkSourceTarget`): what each came to, or
 * why it was refused. The places are found when the text is written (`placeSources`).
 */
export async function checkNamedSources(tx: OrgTx, reader: SourceReader, projectId: string, named: readonly NamedSource[], line?: LineSource): Promise<{ checked: Array<CheckedSource | null>; refused: RefusedSource[] }> {
  const files = new QuotedFiles(tx, reader, projectId)
  const written = new QuotedWritten(tx, reader, projectId)
  const checked: Array<CheckedSource | null> = []
  const refused: RefusedSource[] = []
  await files.know(named.flatMap(({ fileId }) => (fileId && UUID.test(fileId.trim()) ? [fileId.trim().toLowerCase()] : [])))
  for (const [index, source] of named.entries()) {
    try {
      if (source.taken !== undefined) {
        // only the agent of a chat has lines
        if (!line) throw new SourceRefused('line_not_found')
        checked.push(await line(source.taken, files))
        continue
      }
      if (source.point !== undefined) {
        checked.push(await checkNamedPoint(tx, projectId, source.point, source.decided))
        continue
      }
      if (source.cell !== undefined) {
        if (!configChangesShown(tx.orgId) || !(await hasProjectRole(tx, reader, projectId))) throw new SourceRefused('config_table_not_found')
        checked.push(cellOr(await namedCell(tx, projectId, source.cell)))
        continue
      }
      if (source.ticket !== undefined) {
        checked.push(await checkSourceTarget(tx, reader, projectId, { kind: 'ticket', ticket: source.ticket, ...(source.comment === undefined ? {} : { comment: source.comment }), quote: source.quote ?? '' }, files))
        continue
      }
      if (source.written !== undefined) {
        checked.push(await written.check(source.written, source.quote ?? '', source.section))
        continue
      }
      const id = (source.fileId ?? '').trim().toLowerCase()
      if (!UUID.test(id)) throw new SourceRefused('not_found')
      const quote = { quote: source.quote ?? '', ...(source.section ? { section: source.section } : {}) }
      checked.push(
        // a chat's file has an id of its own kind of row: looked for when no knowledge file has it
        (await files.file(id)) ? await checkSourceTarget(tx, reader, projectId, { kind: 'knowledge', fileId: id, ...quote }, files) : await checkSourceTarget(tx, reader, projectId, { kind: 'attachment', attachmentId: id, ...quote }, files),
      )
    } catch (err) {
      if (!(err instanceof SourceRefused)) throw err
      checked.push(null)
      refused.push({ index, problem: err.problem })
    }
  }
  return { checked, refused }
}

/** WHL-7: what people wrote of the project itself, read once for all sources of a call. */
class QuotedWritten {
  private texts: Promise<Written[]> | null = null

  constructor(
    private readonly tx: OrgTx,
    private readonly reader: SourceReader,
    private readonly projectId: string,
  ) {}

  async check(key: string, quote: string, section?: string): Promise<CheckedSource> {
    if (!fullDepthOf(this.tx.orgId) || !(await hasProjectRole(this.tx, this.reader, this.projectId))) throw new SourceRefused('not_found')
    this.texts ??= writtenForProduct(this.tx, { userId: this.reader.userId, projectId: this.projectId }, undefined, { cards: true, tree: true })
    const [written, ...more] = (await this.texts).filter((w) => w.key === key)
    if (!written) throw new SourceRefused('not_found')
    // the answers in Get started, and those about the tree
    const answers = written.said && [...written.said, ...more.flatMap((w) => w.said ?? [])]
    const passages = answers ? answers.map(({ text, question }) => ({ headingPath: question ? [question] : [], text })) : attachmentPassages(written.text)
    const found = foundOr(quoteIndex(passages).find(quote, section))
    const said = answers?.[found.passage]
    const name = said ? null : written.source.kind === 'description' ? DESCRIPTION_NAME[(await projectWritingStandard(this.tx, this.projectId)).language] : written.source.title
    return writtenSource({ name, headings: found.headingPath, quote: found.exact, by: said ? (said.by ?? this.reader.userId) : null, at: said?.at ?? null })
  }
}

/** An open point as a source: itself while it is not settled, what holds once it is. One that was dismissed holds nothing, and one that was wrong only for a text that says what was decided instead (`isDecided`). */
export async function checkNamedPoint(tx: OrgTx, projectId: string, key: string, isDecided = false): Promise<CheckedSource> {
  const number = OPEN_POINT_KEY_PATTERN.test(key.trim()) ? Number(key.trim().slice('OP-'.length)) : 0
  const [point] = await tx.named('specs.sources.named_point')<{ id: string; state: OpenPointState; decision: string | null }>`
    select id, state, decision from open_points where org_id = ${tx.orgId} and project_id = ${projectId} and number = ${number}`
  if (!point || point.state === 'dismissed' || (point.state === 'wrong' && !(isDecided && point.decision))) throw new SourceRefused('not_found')
  const as = { ...EMPTY, refId: point.id, label: openPointKey(number) }
  return point.state === 'open' || point.state === 'proposed' ? { ...as, kind: 'open_point' } : { ...as, kind: 'statement', quote: cutChars(oneLine(point.decision ?? ''), L.quoteChars) }
}

/** Sources that go with a suggestion when it is made (`suggestions.ts`), their files and words checked. */
export interface SuggestedSources {
  items: ReadonlyArray<{ anchor: string; anchorText?: string | undefined; checked: CheckedSource }>
  /** A place that is not in the text refuses the whole suggestion (`SourcesRefused`); otherwise that source is left out. */
  strict: boolean
  /** DPH-4: what stands beside each rule that the suggestion adds to a feature's page and that none of them names (`NO_SOURCE_NAMED`). */
  unnamed?: string
}

/**
 * Each source with its place in `after`, the text as it will be once the suggestion is accepted (`before`: as it is). A
 * place an agent named by itself must be one that the suggestion writes or changes: a `1.1` that its text does not have
 * as a criterion would otherwise be the `1.1` that is there already, about something else.
 */
export function placeSources(sources: SuggestedSources, before: string, after: string, kind: SpecDocumentKind): Array<{ anchor: SourceAnchor; checked: CheckedSource }> {
  const places = sourceAnchorsOf(after, kind)
  const named = sources.items.flatMap((s) => (s.anchorText === undefined ? (resolveSourceAnchor(s.anchor, places) ?? []) : []))
  const changed = changedPlaces(before, after, kind, named)
  const out: Array<{ anchor: SourceAnchor; checked: CheckedSource }> = []
  const refused: RefusedSource[] = []
  for (const [index, s] of sources.items.entries()) {
    const anchor = s.anchorText === undefined ? resolveSourceAnchor(s.anchor, places) : findSourceAnchor(s.anchor, s.anchorText, places)
    if (anchor && s.anchorText === undefined && isAmbiguousAnchor(s.anchor, anchor)) refused.push({ index, problem: 'anchor_repeated' })
    else if (anchor && s.anchorText === undefined && !changed.has(anchor.id)) refused.push({ index, problem: 'anchor_unchanged' })
    else if (anchor && (s.anchorText === undefined || sameAnchorWords(anchor.text, s.anchorText))) out.push({ anchor, checked: s.checked })
    else refused.push({ index, problem: 'anchor_not_found' })
  }
  if (sources.strict && refused.length > 0) throw new SourcesRefused(refused)
  if (sources.unnamed === undefined) return out
  const checked = conclusionSource(sources.unnamed)
  return [...out, ...addedRules(before, after, places, new Set(out.map(({ anchor }) => anchor.id))).map((anchor) => ({ anchor, checked }))]
}

/** DPH-4: the rules of a feature's page that `after` has and `before` did not, by their number and by their words, without those in `named`. */
function addedRules(before: string, after: string, places: readonly SourceAnchor[], named: ReadonlySet<string>): SourceAnchor[] {
  const was = parseFeatureRules(before)
  const [ids, words] = [new Set(was.flatMap((r) => r.ref ?? [])), new Set(was.map((r) => ruleKey(r.text)))]
  return rulesWithoutSource(after, places, named).filter((a) => !ids.has(a.id) && !words.has(ruleKey(a.whole ?? a.text)))
}

/** DPH-4: the places of the rules of a feature's page that say what holds and have none of the sources in `named`. */
export function rulesWithoutSource(markdown: string, places: readonly SourceAnchor[], named: ReadonlySet<string>): SourceAnchor[] {
  const lines = new Set(statementsOf(parseFeatureRules(markdown)).map((r) => r.line + 1))
  return places.filter((a) => a.kind !== 'heading' && lines.has(a.line) && !named.has(a.id))
}

/** Checked sources whose places were found in the whole text an agent wrote. */
export type SourceOfText = { anchor: SourceAnchor | { id: string; text: string }; checked: CheckedSource }

/**
 * A text an agent wrote becomes several suggestions (`parts`, their Markdown): which of its sources go with which one,
 * by the part that holds the source's place. `left`: those whose place no part holds (text that was there already).
 */
export function sourcesByPart(sources: readonly SourceOfText[], parts: readonly string[], kind: string): { of: (part: number) => SuggestedSources | undefined; left: number } {
  const byPart = new Map<number, SuggestedSources['items'][number][]>()
  const places = new Map<string, number>()
  let left = 0
  for (const { anchor, checked } of sources) {
    if (!places.has(anchor.id)) places.set(anchor.id, partWithAnchor({ id: anchor.id, kind: kindOfAnchorId(anchor.id), text: anchor.text }, parts, kind))
    const part = places.get(anchor.id)!
    if (part < 0) {
      left++
      continue
    }
    byPart.set(part, [...(byPart.get(part) ?? []), { anchor: anchor.id, anchorText: anchor.text, checked }])
  }
  return { of: (part) => (byPart.has(part) ? { items: byPart.get(part)!, strict: false } : undefined), left }
}

// ── rows ────────────────────────────────────────────────────────────────────

export interface SourceRow {
  id: string
  projectId: string
  documentId: string
  anchor: string
  anchorText: string
  anchorGoneAt: Date | null
  kind: RequirementSourceKind
  fileId: string | null
  fileVersion: number | null
  missingFileId: string | null
  refId: string | null
  url: string | null
  label: string | null
  headingPath: string[]
  quote: string | null
  origin: RequirementSourceOrigin
  suggestionId: string | null
  textChanged: boolean
  source: SuggestionSource
  sourceRef: SuggestionSourceRef | null
  createdBy: string | null
  createdByName: string | null
  createdAt: Date
  activatedAt: Date | null
  removedAt: Date | null
  confirmedAt: Date | null
  confirmedBy: string | null
  confirmedByName: string | null
  confirmNote: string | null
  passageRemovedAt: Date | null
  /** TRC-5: of a statement taken from a comment. */
  saidAt: Date | null
  saidByName: string | null
  /** DPH-8: the part of a picture. */
  part?: StoredPart | null
  /** #2547: what people said that a value of the quote means, by `sourceValueKey`. */
  readAs?: Record<string, string> | null
  readAsAt?: Date | null
  readAsByName?: string | null
}

export const SOURCE_COLUMNS = (tx: OrgTx) => tx.fragment`
  r.id, r.project_id as "projectId", r.document_id as "documentId", r.anchor, r.anchor_text as "anchorText", r.anchor_gone_at as "anchorGoneAt", r.kind,
  r.file_id as "fileId", r.file_version as "fileVersion", r.missing_file_id as "missingFileId", r.ref_id as "refId", r.url, r.label, r.heading_path as "headingPath", r.quote,
  r.origin, r.suggestion_id as "suggestionId", r.text_changed as "textChanged", r.source, r.source_ref as "sourceRef", r.created_by as "createdBy", u.display_name as "createdByName",
  r.created_at as "createdAt", r.activated_at as "activatedAt", r.removed_at as "removedAt",
  r.confirmed_at as "confirmedAt", r.confirmed_by as "confirmedBy", r.confirm_note as "confirmNote", r.passage_removed_at as "passageRemovedAt", (select v.display_name from users v where v.id = r.confirmed_by) as "confirmedByName", r.said_at as "saidAt", (select v.display_name from users v where v.id = r.said_by) as "saidByName", r.part,
  r.read_as as "readAs", r.read_as_at as "readAsAt", (select v.display_name from users v where v.id = r.read_as_by) as "readAsByName"`

export interface NewSource {
  /** Its id, when that says where it came from (an import); otherwise a new one. */
  id?: string
  anchor: SourceAnchor
  checked: CheckedSource
  suggestionId: string | null
  origin?: RequirementSourceOrigin
  missingFileId?: string | null
  /** RUL-2: the key of the words that lines of code or a conclusion were named for (an import); otherwise those of the place now. */
  wordingKey?: string
}

/** RUL-2, DBR-10: the kinds that say something of the rule's words, and nothing once it has others. */
const OF_WORDS: ReadonlySet<RequirementSourceKind> = new Set<RequirementSourceKind>(['code', 'conclusion', 'observation'])

/** Whether a new source waits for its suggestion's decision (one found in the note of an accepted suggestion does not). */
const proposed = (s: NewSource) => s.suggestionId !== null && s.origin !== 'note'

export type InsertedSource = { id: string } | { problem: 'already_there' | 'limit' | 'not_found'; max?: number }

/**
 * Writes sources of one document (its row locked here first: the counts and the "already there" check hold while
 * others add). Answers a row per input, or why it was left out (`not_found`: its file was deleted since it was checked).
 */
export async function insertSources(
  tx: OrgTx,
  actor: { userId: string | null; source: SpecsChangeActor['source']; sourceDetails?: SuggestionSourceRef },
  doc: { id: string; projectId: string },
  sources: readonly NewSource[],
  now: Date,
): Promise<InsertedSource[]> {
  if (sources.length === 0) return []
  const document = await lockSourceDocument(tx, doc.id)
  const fileIds = [...new Set(sources.flatMap((s) => (s.checked.fileId ? [s.checked.fileId] : [])))]
  const files = new Set(
    fileIds.length === 0
      ? []
      : // whether each is still there: who names it was checked before (SRC-6)
        (await tx.readFilesAs('platform', () => tx.named('specs.sources.lock_files')<{ id: string }>`select id from knowledge_files where org_id = ${tx.orgId} and id = any(${uuidArray(fileIds)}::uuid[]) and status <> 'deleted' order by id for key share`)).map((f) => f.id),
  )
  const have = await tx.named('specs.sources.keys')<{ anchor: string; suggestionId: string | null; active: boolean; kind: string; fileId: string | null; fileVersion: number | null; refId: string | null; url: string | null; sha: string | null; wording: string | null; part: StoredPart | null }>`
    select anchor, suggestion_id as "suggestionId", activated_at is not null as active, kind, coalesce(file_id, missing_file_id) as "fileId", file_version as "fileVersion", ref_id as "refId", url, quote_sha256 as sha, wording_key as wording, part
    from requirement_sources where org_id = ${tx.orgId} and document_id = ${doc.id} and removed_at is null`
  let total = have.length
  const perAnchor = new Map<string, number>()
  const keys = new Set<string>()
  // RUL-2: the same lines named again for other words of the rule are another source, which takes the old one's place. The criteria of a
  // feature are its rules too (DPH-1)
  const isRule = (id: string) => kindOfAnchorId(id) === 'requirement' || (document?.kind === 'feature' && kindOfAnchorId(id) === 'criterion')
  const wordings = sources.map((s) => (OF_WORDS.has(s.checked.kind) && isRule(s.anchor.id) ? (s.wordingKey ?? wordingKey(s.anchor.whole ?? s.anchor.text)) : null))
  const keyOf = (anchor: string, k: { kind: string; fileId: string | null; fileVersion: number | null; refId: string | null; url: string | null }, sha: string | null, wording: string | null) =>
    JSON.stringify([anchor, k.kind, k.fileId, k.fileVersion, k.refId, k.url, sha, wording])
  for (const h of have) {
    perAnchor.set(h.anchor, (perAnchor.get(h.anchor) ?? 0) + 1)
    // a source that waits with another suggestion may be named again: that suggestion may be rejected
    if (h.active || sources.some((s) => s.suggestionId && s.suggestionId === h.suggestionId)) {
      // one from before the words were kept with it is of any words
      for (const w of h.wording === null ? new Set([null, ...wordings]) : [h.wording]) keys.add(keyOf(h.anchor, h, h.part ? partIdentity(h.part) : h.sha, w))
    }
  }
  const out: InsertedSource[] = []
  let unchecked = false
  const named = new Set<string>()
  for (const [i, s] of sources.entries()) {
    // DSI-5: an imported frame is named by its address only
    const c = s.checked.kind === 'frame' && s.checked.refId === null ? { ...s.checked, refId: await frameAt(tx, doc.projectId, s.checked.url!, now) } : s.checked
    if (c.fileId && !files.has(c.fileId)) {
      out.push({ problem: 'not_found' })
      continue
    }
    const sha = c.code ? codeIdentity(c.code) : c.cell ? cellIdentity(c.cell) : c.shared ? usedIdentity(c.shared) : c.quote === null ? null : sha256Hex(c.quote)
    const key = keyOf(s.anchor.id, { ...c, fileId: c.fileId ?? s.missingFileId ?? null }, c.part ? partIdentity(c.part) : sha, wordings[i]!)
    if (keys.has(key)) {
      out.push({ problem: 'already_there' })
      continue
    }
    if (total >= L.perDocument || (perAnchor.get(s.anchor.id) ?? 0) >= L.perAnchor) {
      out.push({ problem: 'limit', max: total >= L.perDocument ? L.perDocument : L.perAnchor })
      continue
    }
    const id = s.id ?? Bun.randomUUIDv7()
    const ref = actor.source === 'person' || !actor.sourceDetails ? null : actor.sourceDetails
    await tx.named('specs.sources.insert')`
      insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, file_id, file_version, missing_file_id, ref_id, url, label, heading_path,
                                       quote, quote_sha256, wording_key, origin, suggestion_id, source, source_ref, created_by, created_at, activated_at, said_by, said_at, part)
      values (${id}, ${tx.orgId}, ${doc.projectId}, ${doc.id}, ${s.anchor.id}, ${s.anchor.text}, ${c.kind}, ${c.fileId}, ${c.fileVersion}, ${s.missingFileId ?? null}, ${c.refId}, ${c.url}, ${c.label},
              ${textArray(c.headingPath)}::text[], ${c.quote}, ${sha}, ${wordings[i]!}, ${s.origin ?? 'named'}, ${s.suggestionId}, ${actor.source}, ${ref as Record<string, unknown> | null}::jsonb, ${actor.userId}, ${now},
              ${proposed(s) ? null : now}, ${c.said?.by ?? null}::uuid, ${c.said?.at ?? null}, ${c.part ? JSON.stringify(c.part) : null}::text::jsonb)`
    if (c.code) await insertCode(tx, id, doc.projectId, c.code, now)
    if (c.code?.state === 'unchecked') unchecked = true
    if (c.kind === 'frame' && c.refId) await insertSourceFrame(tx, id, doc.projectId, c.refId, now)
    if (c.cell) await insertSourceCell(tx, id, doc.projectId, c.cell, now)
    if (c.measured) await insertSourceMeasurement(tx, id, doc.projectId, c.measured, now)
    if (c.shared) await insertSourceShared(tx, id, doc.projectId, c.shared)
    if (c.fileId) named.add(c.fileId)
    keys.add(key)
    total++
    perAnchor.set(s.anchor.id, (perAnchor.get(s.anchor.id) ?? 0) + 1)
    out.push({ id })
  }
  await replaceSourcesInTx(tx, doc.id, out.flatMap((o, i) => ('id' in o && !proposed(sources[i]!) ? [o.id] : [])), now)
  if (unchecked) await enqueueEvidenceCheck(tx, doc.id, now.getTime())
  await followNamedCode(tx, doc.projectId, sources.flatMap((s, i) => ('id' in out[i]! && s.checked.code ? [s.checked.code] : [])), now.getTime())
  // TRC-2: the passage each quote stands in is kept, to follow it when the file changes
  await sourcesDue(tx, [...named])
  return out
}

// ── reading ─────────────────────────────────────────────────────────────────

/** Of the project's repositories (`spec_project_repositories`), those whose changes the reader may read; null: every one (BRN-4 is off, or there is none). */
async function openedChanges(tx: OrgTx, reader: SourceReader, ids: readonly string[]): Promise<ReadonlySet<string> | null> {
  if (ids.length === 0 || !(await isReadByPerson(tx))) return null
  if (!reader.opens) return new Set()
  const rows = await tx.named('specs.sources.change_repositories')<{ id: string; repositoryId: string }>`
    select id, git_repository_id::text as "repositoryId" from spec_project_repositories where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[])`
  return new Set(rows.flatMap((r) => (reader.opens!.has(r.repositoryId.toLowerCase()) ? [r.id] : [])))
}

/** What a reader can open of the things that rows of sources name, for {@link opensSource}. */
export interface OpenNames {
  /** A role on the project; without one they read a document that was shared with them. */
  role: boolean
  /** Their token, if they came with one, may read knowledge files. */
  knowledge: boolean
  file(id: string): boolean
  /** Undefined for a comment that is gone. */
  comment(id: string): boolean | undefined
  attachment(id: string): boolean
  /** A repository of the project (`spec_project_repositories`) whose changes they may read. */
  change(id: string | null): boolean
}

/** SOU-4: a statement that is the answer to a question which a meeting left open. */
const wasAsked = (r: Pick<SourceRow, 'kind' | 'sourceRef'>): boolean => r.kind === 'statement' && r.sourceRef?.meeting === true

/** Whether a reader sees what a source is, and not only that there is one: the one rule for every place that shows sources. */
export function opensSource(r: Pick<SourceRow, 'kind' | 'fileId' | 'missingFileId' | 'passageRemovedAt' | 'label' | 'refId'>, may: OpenNames): boolean {
  switch (r.kind) {
    case 'web':
    case 'statement':
    case 'conclusion':
      return true
    case 'knowledge':
      // A file that is gone has no rights of its own: it was the project's or the organisation's, so a role on the
      // project is what reading it needed. `label` is set when a file is deleted. One that an imported spec named and
      // that is not here has what the export said of it: no name and no quote when its readers were restricted there.
      return (r.fileId !== null && may.file(r.fileId)) || (may.role && may.knowledge && (r.missingFileId !== null || r.passageRemovedAt !== null || r.label !== null))
    case 'comment':
      return (r.refId === null ? undefined : may.comment(r.refId)) ?? may.role
    case 'attachment':
      return r.refId !== null && may.attachment(r.refId)
    case 'change':
      return may.role && may.change(r.refId)
    // the rest is read by everyone with a role on the project, like the thing itself
    default:
      return may.role
  }
}

/** The words of a comment that a source shows: one line, its mentions as names. */
export function commentWords(body: string): string | null {
  const line = oneLine(body.replace(COMMENT_MENTION, '@$1'))
  if (!line) return null
  return Array.from(line).length > COMMENT_CHARS ? `${cutChars(line, COMMENT_CHARS - 1)}…` : line
}

const shownPart = ({ same: _same, ...part }: StoredPart): PicturePart => part

const atSource = (away: ReadonlyMap<string, KnowledgeOriginalPlace>, r: Pick<SourceRow, 'fileId' | 'fileVersion'>): Pick<RequirementSource, 'atSource'> => {
  const place = r.fileId && r.fileVersion !== null ? away.get(versionKey({ fileId: r.fileId, version: r.fileVersion })) : undefined
  return place ? { atSource: place } : {}
}

/** What a reader may see of each row: rights are read now, for all of them at once. */
export async function sourcesFor(tx: OrgTx, reader: SourceReader, documentId: string, projectId: string, rows: readonly SourceRow[], at?: ReadonlyMap<string, string>): Promise<RequirementSource[]> {
  if (rows.length === 0) return []
  const role = await hasProjectRole(tx, reader, projectId)
  const knowledge = mayReadKnowledge(reader)
  // TRC-2: a source as it is today; one of a past version counted with the words it had then
  const changes = at ? new Map<string, StoredChange>() : await changesOf(tx, rows.flatMap((r) => (r.kind === 'knowledge' && !r.removedAt ? [r.id] : [])))
  const withdrawals = at ? new Map<string, NonNullable<RequirementSource['withdrawn']>>() : await withdrawnSources(tx, rows.flatMap((r) => (r.kind === 'knowledge' && !r.removedAt ? [r.id] : [])))
  const validity = at ? new Map<string, SourceValidity>() : await validityOfSources(tx, rows.filter((r) => r.kind === 'knowledge' && !r.removedAt))
  // SOU-4: what was asked beside a meeting, and in which one
  const asked = await askedInMeetings(tx, projectId, rows.flatMap((r) => (wasAsked(r) && r.refId ? [r.refId] : [])))
  const named = [...rows.flatMap((r) => (r.fileId ? [r.fileId] : [])), ...[...asked.values()].map((a) => a.fileId), ...[...changes.values()].flatMap((c) => (c.now ? [c.now.fileId] : []))]
  const files = knowledge ? await readableKnowledgeFiles(tx, reader.userId, named, { countingIn: projectId }) : new Map<string, ReadableKnowledgeFile>()
  // SRC-8: of a source that is shared with other projects now, not with this one
  const notShared = await filesNotSharedWith(tx, projectId, rows.flatMap((r) => (r.fileId && !files.has(r.fileId) ? [r.fileId] : [])))
  const versions = rows.flatMap((r) => (r.fileId && r.fileVersion !== null && files.has(r.fileId) ? [{ fileId: r.fileId, version: r.fileVersion }] : []))
  const [states, levels, away] = await tx.readFilesAs({ userId: reader.userId }, async () => [await stateMarksOf(tx, [...files.keys()]), await trustOf(tx, [...files.keys()]), await originalPlaces(tx, versions)] as const)
  const refs = (kind: RequirementSourceKind) => [...new Set(rows.flatMap((r) => (r.kind === kind && r.refId ? [r.refId] : [])))]
  const items = new Map<string, { key: string; title: string }>()
  const itemIds = role ? refs('work_item') : []
  if (itemIds.length > 0) {
    const found = await tx.named('specs.sources.work_items')<{ id: string; key: string; title: string }>`
      select i.id, p.key || '-' || i.number as key, i.title from work_items i join spec_projects p on p.id = i.project_id and p.org_id = i.org_id
      where i.org_id = ${tx.orgId} and i.project_id = ${projectId} and i.id = any(${uuidArray(itemIds)}::uuid[])`
    for (const i of found) items.set(i.id, i)
  }
  const comments = new Map<string, RequirementSourceComment & { author: string | null; body: string; readable: boolean }>()
  const commentIds = refs('comment')
  if (commentIds.length > 0) {
    // a comment of this document is read by everyone who reads the document (EDT-7's shares too), others with a role
    const found = await tx.named('specs.sources.comments')<Pick<RequirementSourceComment, 'source'> & { id: string; author: string | null; sourceRef: RequirementSourceComment['sourceRef'] | null; body: string; documentId: string }>`
      select c.id, u.display_name as author, c.source, c.source_ref as "sourceRef", left(c.body, ${COMMENT_CHARS + 1}) as body, t.document_id as "documentId"
      from spec_comments c join spec_comment_threads t on t.id = c.thread_id and t.org_id = c.org_id left join users u on u.id = c.author_user_id
      where c.org_id = ${tx.orgId} and t.project_id = ${projectId} and c.id = any(${uuidArray(commentIds)}::uuid[])`
    for (const c of found) comments.set(c.id, { author: c.author, source: c.source, sourceRef: c.sourceRef ?? {}, body: c.body, readable: role || c.documentId === documentId })
  }
  const attachments = new Set<string>()
  const attachmentIds = refs('attachment')
  if (attachmentIds.length > 0) {
    const found = await tx.named('specs.sources.attachments')<{ id: string }>`
      select id from spec_agent_chat_attachments where org_id = ${tx.orgId} and user_id = ${reader.userId} and id = any(${uuidArray(attachmentIds)}::uuid[])`
    for (const a of found) attachments.add(a.id)
  }
  // code is shown to people of the project only, as snippets are, and not to those a document was shared with
  const code = role ? await codeOf(tx, rows.flatMap((r) => (r.kind === 'code' ? [r.id] : []))) : new Map<string, RequirementSourceCode>()
  const differences = !at && code.size > 0 && knownDifferencesShown(tx.orgId) ? await knownDifferences(tx, [...code.keys()]) : new Map<string, KnownDifference>()
  // the stored frames and their pictures too: a role on the project, whatever the reader may do in Figma
  const frames = role ? await framesOf(tx, rows.flatMap((r) => (r.kind === 'frame' ? [r.id] : [])), !at && frameChangesShown(tx.orgId), new Date()) : new Map<string, ShownFrame>()
  // what somebody imported of the customer's database, as the tables themselves: a role on the project
  const cells = role ? await cellsOfSources(tx, rows.flatMap((r) => (r.kind === 'config_row' ? [r.id] : [])), !at && configChangesShown(tx.orgId)) : new Map<string, RequirementSourceConfigRow>()
  // KNW-4: who said it in a meeting, where the project keeps that
  const hasNames = !rows.some((r) => r.kind === 'knowledge' && r.headingPath.length > 0) || (await keepsSpeakerNames(tx, projectId))
  // and when: of the files that this reader may open
  const spoken = await spokenOf(tx, reader.userId, rows.flatMap((r) => (r.kind === 'knowledge' && r.fileId !== null && files.has(r.fileId) && isBlockHeading(r.headingPath.at(-1)) ? [r.id] : [])))
  // so is what was measured: the page of the project shows the same values
  const measurements = role ? await measurementsOf(tx, rows.flatMap((r) => (r.kind === 'measurement' ? [r.id] : [])), !at && measurementChangesShown(tx.orgId), Boolean(at)) : new Map<string, RequirementSourceMeasurement>()
  // whoever reads the text reads where it came from, whether they may open that project or not
  const shared = role ? await sharedOf(tx, reader.userId, rows.flatMap((r) => (r.kind === 'shared' ? [r.id] : [])), !at && sharedChangesShown(tx.orgId)) : new Map<string, RequirementSourceShared>()
  // what was seen on the screens of a program whose source is lost, with its pictures: the page Programs without source
  const observations = role ? await observationsOf(tx, rows.filter((r) => r.kind === 'observation')) : new Map<string, RequirementSourceObservation>()
  const points = new Map<string, { title: string; number: number; kind: OpenPointKind; state: OpenPointState }>()
  const pointIds = role ? refs('open_point') : []
  if (pointIds.length > 0) {
    const found = await tx.named('specs.sources.open_points')<{ id: string; title: string; number: number; kind: OpenPointKind; state: OpenPointState }>`
      select id, title, number, kind, state from open_points where org_id = ${tx.orgId} and project_id = ${projectId} and id = any(${uuidArray(pointIds)}::uuid[])`
    for (const p of found) points.set(p.id, p)
  }

  const open = await openedChanges(tx, reader, role ? refs('change') : [])

  // the copied tickets are read by everyone with a role on the project
  const tickets = role ? await ticketSourcesOf(tx, projectId, rows.filter((r) => r.kind === 'ticket')) : new Map<string, RequirementSourceTicket>()

  const may: OpenNames = {
    role,
    knowledge,
    file: (id) => files.has(id),
    comment: (id) => comments.get(id)?.readable,
    attachment: (id) => attachments.has(id),
    change: (id) => open === null || (id !== null && open.has(id)),
  }

  // #2547: of the words that the reader may read, and not in a version: it shows what was written then
  const twoWays = at || !sourceTwoWaysShown(tx.orgId) ? new Map<string, RequirementSourceTwoWays>()
    : await twoWaysOfSources(tx, reader.userId, projectId, rows.flatMap((r) => (r.removedAt || !opensSource(r, may) ? [] : [r.kind === 'comment' ? { ...r, quote: commentWords(comments.get(r.refId ?? '')?.body ?? '') } : r])))

  return rows.map((r) => {
    const base = {
      id: r.id,
      documentId: r.documentId,
      anchor: at?.get(r.id) ?? r.anchor,
      anchorText: at ? '' : r.anchorText,
      anchorGone: at ? false : r.anchorGoneAt !== null,
      state: r.removedAt ? ('removed' as const) : r.activatedAt ? ('active' as const) : ('proposed' as const),
      kind: r.kind,
      createdAt: r.createdAt.toISOString(),
    }
    const full = (over: Partial<RequirementSource>): RequirementSource => ({
      ...base,
      readable: true,
      suggestionId: r.suggestionId,
      name: r.label,
      fileId: null,
      fileVersion: r.fileVersion,
      fileCurrentVersion: null,
      refId: r.refId,
      url: r.url,
      headingPath: hasNames || r.kind !== 'knowledge' ? r.headingPath : pathWithoutNames(r.headingPath),
      quote: r.quote,
      origin: r.origin,
      changedAfterNamed: r.textChanged,
      fileState: null,
      passageRemovedAt: null,
      documentState: null,
      createdBy: r.createdBy,
      createdByName: r.createdByName,
      source: r.source,
      sourceRef: r.sourceRef ?? {},
      code: null,
      frame: null,
      configRow: null,
      change: null,
      withdrawn: null,
      ...(r.part ? { part: shownPart(r.part) } : {}),
      ...(twoWays.has(r.id) ? { twoWays: twoWays.get(r.id)! } : {}),
      ...(r.saidAt ? { said: { byName: r.saidByName?.slice(0, 200) ?? null, at: r.saidAt.toISOString() } } : {}),
      confirmed: r.confirmedAt && !at ? { at: r.confirmedAt.toISOString(), by: r.confirmedBy, byName: r.confirmedByName?.slice(0, 200) ?? null, note: r.confirmNote } : null,
      ...over,
    })
    if (opensSource(r, may)) {
      switch (r.kind) {
        case 'knowledge': {
          const file = r.fileId ? files.get(r.fileId) : undefined
          const said = spoken.get(r.id)
          if (file) return full({ ...(said ? { spoken: { second: said.second, speaker: said.speaker?.slice(0, 200) ?? null } } : {}), name: file.name, fileId: file.id, fileCurrentVersion: file.currentVersion, fileState: 'here', documentState: states.get(file.id) ?? null, change: changeJson(changes.get(r.id), (id) => files.get(id)?.name, hasNames), withdrawn: withdrawals.get(r.id) ?? null, ...(validity.has(r.id) ? { validity: validity.get(r.id)! } : {}), ...(levels.has(file.id) ? { trust: levels.get(file.id)! } : {}), ...atSource(away, r) })
          if (r.missingFileId !== null) return full({ fileState: 'not_in_project' })
          // SRC-19: its original had to go, so neither its name nor its words are kept
          if (r.passageRemovedAt !== null) return full({ fileState: 'removed', passageRemovedAt: r.passageRemovedAt.toISOString() })
          return full({ fileState: 'deleted' })
        }
        case 'work_item': {
          const item = r.refId ? items.get(r.refId) : undefined
          return full({ name: item ? cutChars(`${item.key} ${item.title}`, L.labelChars) : r.label })
        }
        case 'comment': {
          const comment = r.refId ? comments.get(r.refId) : undefined
          return full({ name: comment?.author?.slice(0, 200) ?? null, quote: commentWords(comment?.body ?? ''), ...(comment ? { comment: { source: comment.source, sourceRef: comment.sourceRef } } : {}) })
        }
        case 'code': {
          const lines = code.get(r.id)
          return full(lines ? { code: lines, url: lines.url, ...(differences.has(r.id) ? { difference: differences.get(r.id)! } : {}) } : {})
        }
        case 'frame': {
          const shown = frames.get(r.id)
          // what was read went with its connection: the address stays
          return full(shown ? { ...shown, change: null } : {})
        }
        case 'config_row':
          return full({ configRow: cells.get(r.id) ?? null })
        case 'measurement': {
          const measurement = measurements.get(r.id)
          return full(measurement ? { measurement } : {})
        }
        case 'shared': {
          const from = shared.get(r.id)
          return full(from ? { shared: from } : {})
        }
        case 'observation': {
          const observation = observations.get(r.id)
          return full(observation ? { observation } : {})
        }
        case 'ticket': {
          const ticket = tickets.get(r.id)
          return full(ticket ? { ticket } : {})
        }
        case 'statement': {
          const at = r.refId ? asked.get(r.refId) : undefined
          return full(wasAsked(r) ? { asked: at && files.has(at.fileId) ? at : { fileId: null, second: null } } : {})
        }
        case 'open_point': {
          const point = r.refId ? points.get(r.refId) : undefined
          return full({ name: point ? cutChars(`${r.label} ${point.title}`, L.labelChars) : r.label, ...(point ? { point: { number: point.number, kind: point.kind, state: point.state } } : {}) })
        }
        default:
          return full({})
      }
    }
    const change = changeJson(changes.get(r.id), () => undefined)
    const withdrawn = withdrawals.get(r.id)
    const ends = hiddenValidity(validity.get(r.id))
    return { ...HIDDEN, ...base, change: change && { ...change, was: null }, withdrawn: withdrawn ? { ...withdrawn, reason: null, note: null } : null, ...(ends ? { validity: ends } : {}), ...(r.fileId && notShared.has(r.fileId) ? { notShared: true as const } : {}) }
  })
}

/** REG-3: places of a document that rest on a file which is a draft, is replaced, or looks like either of them. */
export interface RestsOn {
  draft: number
  replaced: number
  likely: number
}

/** Of each document, how many of its places rest on such files, as far as the reader may read them. */
export async function draftSourcesOf(tx: OrgTx, reader: SourceReader, documentIds: readonly string[]): Promise<Map<string, RestsOn>> {
  const out = new Map<string, RestsOn>()
  if (documentIds.length === 0 || !mayReadKnowledge(reader)) return out
  const rows = await tx.readFilesAs({ userId: reader.userId }, () => tx.named('specs.sources.files_of_documents')<{ documentId: string; anchor: string; fileId: string }>`
    select distinct r.document_id::text as "documentId", r.anchor, r.file_id::text as "fileId" from requirement_sources r
      join spec_documents d on d.org_id = r.org_id and d.id = r.document_id join knowledge_files f on f.org_id = r.org_id and f.id = r.file_id
    where r.org_id = ${tx.orgId} and r.document_id = any(${uuidArray([...documentIds])}::uuid[]) and ${countsIn(tx, tx.fragment`d.project_id`)}
      and r.activated_at is not null and r.removed_at is null and r.anchor_gone_at is null`)
  if (rows.length === 0) return out
  const readable = await readableKnowledgeFiles(tx, reader.userId, rows.map((r) => r.fileId))
  const states = await tx.readFilesAs({ userId: reader.userId }, () => stateMarksOf(tx, [...readable.keys()]))
  const places: Record<keyof RestsOn, Set<string>> = { draft: new Set(), replaced: new Set(), likely: new Set() }
  for (const r of rows) {
    const mark = states.get(r.fileId)
    if (!mark || mark.state === 'valid') continue
    const kind = mark.likely ? 'likely' : mark.state
    const place = `${r.documentId} ${r.anchor}`
    if (places[kind].has(place)) continue
    places[kind].add(place)
    const counts = out.get(r.documentId) ?? { draft: 0, replaced: 0, likely: 0 }
    counts[kind]++
    out.set(r.documentId, counts)
  }
  return out
}

/** What a reader without the right on a source gets besides its place, kind and date. */
const HIDDEN = {
  readable: false,
  suggestionId: null,
  name: null,
  fileId: null,
  fileVersion: null,
  fileCurrentVersion: null,
  refId: null,
  url: null,
  headingPath: null,
  quote: null,
  origin: null,
  changedAfterNamed: null,
  fileState: null,
  passageRemovedAt: null,
  documentState: null,
  createdBy: null,
  createdByName: null,
  source: null,
  sourceRef: null,
  code: null,
  frame: null,
  configRow: null,
  confirmed: null,
} as const

const invalidCursor = () => new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })

function decodeCursor(cursor: string | undefined): string | null {
  if (cursor === undefined) return null
  const id = /^[A-Za-z0-9_-]{1,200}$/.test(cursor) ? Buffer.from(cursor, 'base64url').toString('utf8').replace(/^r\./, '') : ''
  if (!UUID.test(id)) throw invalidCursor()
  return id
}

export interface ListSourcesInput {
  anchor?: string | undefined
  state?: 'active' | 'proposed' | 'all' | undefined
  limit?: number | undefined
  cursor?: string | undefined
}

/** A document's sources, oldest first (ids are UUIDv7, so their order is the order they were named in). */
export async function listSources(tx: OrgTx, reader: SourceReader, document: { id: string; projectId: string }, input: ListSourcesInput = {}): Promise<{ items: RequirementSource[]; nextCursor: string | null }> {
  const after = decodeCursor(input.cursor)
  const state = input.state ?? 'active'
  const limit = input.limit ?? L.page
  const rows = await tx.named('specs.sources.list')<SourceRow>`
    select ${SOURCE_COLUMNS(tx)} from requirement_sources r left join users u on u.id = r.created_by
    where r.org_id = ${tx.orgId} and r.document_id = ${document.id} and r.removed_at is null
      and (${input.anchor ?? null}::text is null or r.anchor = ${input.anchor ?? null}::text)
      and (${state}::text = 'all' or (r.activated_at is not null) = (${state}::text = 'active'))
      and (${after}::uuid is null or r.id > ${after}::uuid)
    order by r.id limit ${limit + 1}`
  const page = rows.slice(0, limit)
  const last = rows.length > limit ? page[page.length - 1] : undefined
  return { items: await sourcesFor(tx, reader, document.id, document.projectId, page), nextCursor: last ? Buffer.from(`r.${last.id}`, 'utf8').toString('base64url') : null }
}

/** The sources that counted when a version of a document was written, each at the place it had then. Null when there is no such version. */
export async function versionSources(tx: OrgTx, reader: SourceReader, versionId: string): Promise<{ projectId: string; items: RequirementSource[] } | null> {
  const versions = await tx.named('specs.sources.version')<{ documentId: string; projectId: string; sources: Array<{ id: string; a: string }> }>`
    select document_id as "documentId", project_id as "projectId", requirement_sources as sources from spec_document_versions where id = ${versionId} and org_id = ${tx.orgId}`
  const version = versions[0]
  if (!version) return null
  if (version.sources.length === 0) return { projectId: version.projectId, items: [] }
  const at = new Map(version.sources.map((s) => [s.id, s.a]))
  const rows = await tx.named('specs.sources.version_rows')<SourceRow>`
    select ${SOURCE_COLUMNS(tx)} from requirement_sources r left join users u on u.id = r.created_by
    where r.org_id = ${tx.orgId} and r.document_id = ${version.documentId} and r.id = any(${uuidArray([...at.keys()])}::uuid[])
    order by r.id`
  return { projectId: version.projectId, items: await sourcesFor(tx, reader, version.documentId, version.projectId, rows, at) }
}

// ── the document's places ───────────────────────────────────────────────────

/** A live document's text; with `accept`, as it would be once those suggestions are accepted (the document is not changed). */
export function textWithAccepted(doc: Y.Doc, adapter: CollabDocAdapter, kind: SpecDocumentKind, accept: readonly string[]): string {
  if (accept.length === 0) return adapter.toMarkdown(doc, kind)
  const copy = new Y.Doc()
  try {
    Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc))
    adapter.edit(
      copy,
      kind,
      (tr) => {
        for (const id of accept) decideMarks(tr, id, 'accept')
      },
      'requirement-sources',
    )
    return adapter.toMarkdown(copy, kind)
  } finally {
    copy.destroy()
  }
}

/** Every place of a live document a source can be attached to (with a suggestion: as if it were accepted). Null when it is gone. */
export async function livePlaces(env: Pick<RequirementSourcesEnv, 'readLiveDocument'>, orgId: string, documentId: string, suggestionId?: string | null): Promise<SourceAnchor[] | null> {
  const read = env.readLiveDocument ?? readLiveDocument
  return read(orgId, documentId, ({ doc, adapter, kind }) => sourceAnchorsOf(textWithAccepted(doc, adapter, kind, suggestionId ? [suggestionId] : []), kind))
}

// ── the service ─────────────────────────────────────────────────────────────

export interface RequirementSourcesEnv {
  db: Pick<Db, 'withOrg'>
  events: SpecsEventContext
  now: () => number
  flagEnabled?: (ctx: { orgId: string; userId: string }) => boolean
  readLiveDocument?: typeof readLiveDocument
  /** RUL-1: how lines of code are checked, and whether they can be named (`specs.rule_evidence`). */
  code: CodeCheckEnv
  codeEnabled?: (ctx: { orgId: string; userId: string }) => boolean
  /** DSI-5: how a frame in Figma is read, and whether one can be named (`specs.figma_frames`). */
  frames?: FrameDeps
  framesEnabled?: (ctx: { orgId: string; userId: string }) => boolean
  /** DBR-2: whether a cell of a configuration table can be named (`specs.config_tables`). */
  configTablesEnabled?: (ctx: { orgId: string; userId: string }) => boolean
}

export function requirementSourcesEnv(deps: AppDeps): RequirementSourcesEnv {
  return {
    db: deps.db,
    code: codeCheckEnv(deps),
    codeEnabled: (ctx) => deps.flags.isEnabled('specs.rule_evidence', ctx),
    frames: frameDeps(deps),
    framesEnabled: (ctx) => deps.flags.isEnabled(FIGMA_FRAMES_FLAG, ctx),
    configTablesEnabled: (ctx) => deps.flags.isEnabled(CONFIG_TABLES_FLAG, ctx),
    events: { audit: deps.auditSink, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) },
    now: deps.now,
    flagEnabled: (ctx) => deps.flags.isEnabled('specs.requirement_sources', ctx),
  }
}

export const sourcesOn = (env: Pick<RequirementSourcesEnv, 'flagEnabled'>, orgId: string, userId: string) => env.flagEnabled?.({ orgId, userId }) ?? true

interface SourceDocument {
  id: string
  projectId: string
  specId: string | null
}

async function readSourceDocument(tx: OrgTx, documentId: string): Promise<SourceDocument | null> {
  const rows = await tx.named('specs.sources.document')<SourceDocument>`
    select d.id, d.project_id as "projectId", d.spec_id as "specId" from spec_documents d left join specs s on s.id = d.spec_id
    where d.id = ${documentId} and d.org_id = ${tx.orgId} and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)`
  return rows[0] ?? null
}

/** Who may add or remove here: 403 or 409 `document_locked` without the right (404 when there is no such document for the caller). */
async function checkWrite(tx: OrgTx, principal: Principal, documentId: string, suggestionId: string | null): Promise<SourceDocument> {
  const access = await documentActionsOf(tx, principal, documentId)
  const doc = access ? await readSourceDocument(tx, documentId) : null
  if (!access || !doc) throw new ApiError('not_found')
  if (suggestionId === null) {
    if (access.actions.has('specs.document.edit')) return doc
    // an approved document is edited by nobody; the people who could edit it otherwise are told why
    throw new ApiError(access.locked && access.actions.has('specs.suggestion.decide') ? 'document_locked' : 'forbidden', access.locked ? 'The document is approved: reopen it to change its sources.' : undefined)
  }
  const userId = readerOf(principal).userId
  // locked against its decision, and before the document's row as a decision does: a source never joins a decided one
  const rows = await tx.named('specs.sources.suggestion')<{ author: string | null; status: string }>`
    select author_user_id as author, status from spec_suggestions where id = ${suggestionId} and org_id = ${tx.orgId} and document_id = ${documentId} for share`
  const suggestion = rows[0]
  if (!suggestion) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.suggestionId', message: 'is not a suggestion of this document' }] })
  if (suggestion.author !== userId && !access.actions.has('specs.document.edit')) throw new ApiError('forbidden')
  if (suggestion.status !== 'pending') throw new ApiError('already_decided', undefined, { details: { status: suggestion.status } })
  return doc
}

function sourceEvent(verb: 'specs.source.added' | 'specs.source.removed' | 'specs.source.confirmed' | 'specs.source.dated' | 'specs.source.meant', id: string, doc: SourceDocument, data: { kind: RequirementSourceKind; proposed: boolean }) {
  return {
    projectId: doc.projectId,
    verb,
    objectType: 'requirement_source',
    objectId: id,
    documentId: doc.id,
    ...(doc.specId ? { specId: doc.specId } : {}),
    data: { project_id: doc.projectId, document_id: doc.id, kind: data.kind, proposed: data.proposed },
  }
}

/** Records sources that were written, one event each. */
export async function recordSourcesAdded(tx: OrgTx, events: SpecsEventContext, actor: SpecsChangeActor, doc: SourceDocument, added: ReadonlyArray<{ id: string; kind: RequirementSourceKind; proposed: boolean }>): Promise<void> {
  for (const a of added) await recordSpecsEvent(tx, events, { ...sourceEvent('specs.source.added', a.id, doc, a), ...eventActor(actor), meta: actor.meta })
}

/** The lines of code one source names, or its refusal. */
function codeOr([outcome]: readonly CodeOutcome[]): CheckedSource {
  if (!outcome) throw new SourceRefused('not_found')
  if (!('refused' in outcome)) return codeSource(outcome.code)
  const { problem, ...where } = outcome.refused
  throw new SourceRefused(problem, where)
}

/** DSI-5: the frame that a link leads to, or its refusal. */
async function frameOr(env: RequirementSourcesEnv, orgId: string, projectId: string, link: string): Promise<CheckedSource> {
  if (!env.frames) throw new Error('requirement sources: no way to read a frame')
  const found = await checkFrame(env.frames, orgId, projectId, link)
  if ('refused' in found) throw new SourceRefused(found.refused)
  return frameSource(found.frame)
}

/** A person's (or their token's) new source. */
export async function addSource(env: RequirementSourcesEnv, principal: Principal, actor: SpecsChangeActor, orgId: string, documentId: string, body: CreateRequirementSourceBody): Promise<{ projectId: string; source: RequirementSource }> {
  const target = body.target
  const who = { orgId, userId: actor.userId }
  const requireOn = (flag: string, enabled: RequirementSourcesEnv['codeEnabled']) => {
    if (sourcesOn(env, orgId, actor.userId) && !(enabled?.(who) ?? true)) throw new ApiError('feature_disabled', undefined, { details: { flag } })
  }
  if (target.kind === 'code') requireOn('specs.rule_evidence', env.codeEnabled)
  if (target.kind === 'frame') requireOn(FIGMA_FRAMES_FLAG, env.framesEnabled)
  if (target.kind === 'config_row') requireOn(CONFIG_TABLES_FLAG, env.configTablesEnabled)
  const at = { anchor: body.anchor, suggestionId: body.suggestionId ?? null, replaces: body.replaces ?? null, projectRole: target.kind === 'frame' || target.kind === 'config_row' }
  return attachSource(env, principal, actor, orgId, documentId, at, async (projectId) => {
    // the host is asked outside a transaction: it may take seconds
    const read =
      target.kind === 'code'
        ? codeOr(await checkCodeSources(env.code, { orgId, projectId, userId: actor.userId, documentId }, [target]))
        : target.kind === 'frame'
          ? await frameOr(env, orgId, projectId, target.link)
          : null
    return async (tx, reader) => read ?? (target.kind === 'config_row' ? checkCell(tx, reader, projectId, target) : checkSourceTarget(tx, reader, projectId, target as StoredTarget))
  })
}

/**
 * Writes one source at a place of a document, in the place of another one there (`replaces`) when that is named. `prepare`
 * runs before the transaction that writes, what it answers in it: what the source is. `projectRole`: the person needs a role
 * on the project, not only a share of the document.
 */
export async function attachSource(
  env: RequirementSourcesEnv,
  principal: Principal,
  actor: SpecsChangeActor,
  orgId: string,
  documentId: string,
  at: { anchor: string; suggestionId: string | null; replaces?: string | null; projectRole?: boolean },
  prepare: (projectId: string) => Promise<(tx: OrgTx, reader: SourceReader) => Promise<CheckedSource>>,
): Promise<{ projectId: string; source: RequirementSource }> {
  if (!sourcesOn(env, orgId, actor.userId)) throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.requirement_sources' } })
  const { suggestionId } = at
  const { projectId } = await env.db.withOrg(
    orgId,
    async (tx) => {
      const doc = await checkWrite(tx, principal, documentId, suggestionId)
      // a person the document is shared with sees none of the project's frames and tables
      if (at.projectRole && !(await hasProjectRole(tx, readerOf(principal), doc.projectId))) throw new ApiError('forbidden')
      return doc
    },
    { userId: actor.userId, name: 'specs.sources.check' },
  )
  const places = await livePlaces(env, orgId, documentId, suggestionId)
  if (!places) throw new ApiError('not_found')
  const anchor = resolveSourceAnchor(at.anchor, places)
  if (!anchor) throw new SourceRefused('anchor_not_found')
  // the place of a source that is there is the one it has
  if (!at.replaces && isAmbiguousAnchor(at.anchor, anchor)) throw new SourceRefused('anchor_repeated')
  const check = await prepare(projectId)
  return env.db.withOrg(
    orgId,
    async (tx) => {
      // the rights again, in the transaction that writes
      const doc = await checkWrite(tx, principal, documentId, suggestionId)
      const reader = readerOf(principal)
      const checked = await check(tx, reader)
      const [made] = await insertSources(tx, actor, doc, [{ anchor, checked, suggestionId }], new Date(env.now()))
      if (!made || 'problem' in made) {
        if (made?.problem === 'limit') throw new ApiError('limit_reached', 'This document has as many sources as it may have here.', { details: { limit: 'requirement_sources', max: made.max ?? L.perDocument } })
        throw new SourceRefused(made?.problem ?? 'already_there')
      }
      await recordSourcesAdded(tx, env.events, actor, doc, [{ id: made.id, kind: checked.kind, proposed: suggestionId !== null }])
      if (at.replaces) await replaceSource(tx, env, actor, doc, { oldId: at.replaces, anchor: anchor.id })
      const rows = await readRows(tx, [made.id])
      return { projectId: doc.projectId, source: (await sourcesFor(tx, reader, doc.id, doc.projectId, rows))[0]! }
    },
    { userId: actor.userId, name: 'specs.sources.create' },
  )
}

export async function readRows(tx: OrgTx, ids: readonly string[]): Promise<SourceRow[]> {
  return tx.named('specs.sources.rows')<SourceRow>`
    select ${SOURCE_COLUMNS(tx)} from requirement_sources r left join users u on u.id = r.created_by
    where r.org_id = ${tx.orgId} and r.id = any(${uuidArray(ids)}::uuid[]) order by r.id`
}

/** TRC-3: another source was chosen for the place of `oldId`, which goes in the same transaction: the place is never without one. */
async function replaceSource(tx: OrgTx, env: RequirementSourcesEnv, actor: SpecsChangeActor, doc: SourceDocument, { oldId, anchor }: { oldId: string; anchor: string }): Promise<void> {
  const [old] = await tx.named('specs.sources.replaced')<{ kind: RequirementSourceKind }>`
    update requirement_sources set removed_at = ${new Date(env.now())}, removed_by = ${actor.userId}
    where id = ${oldId} and org_id = ${tx.orgId} and document_id = ${doc.id} and anchor = ${anchor} and kind <> 'open_point' and activated_at is not null and removed_at is null returning kind`
  if (!old) throw await removedBy(tx, doc.id, oldId)
  await recordSpecsEvent(tx, env.events, { ...sourceEvent('specs.source.removed', oldId, doc, { kind: old.kind, proposed: false }), ...eventActor(actor), meta: actor.meta })
}

/** Takes a source away: from the document's text of today, not from the versions that had it. Removing one twice is fine. */
export async function removeSource(env: RequirementSourcesEnv, principal: Principal, actor: SpecsChangeActor, orgId: string, documentId: string, sourceId: string): Promise<{ projectId: string }> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const read = async (lock: boolean) => {
        const [row] = await tx.named('specs.sources.remove_lock')<{ kind: RequirementSourceKind; suggestionId: string | null; active: boolean; removed: boolean; projectId: string }>`
          select kind, suggestion_id as "suggestionId", activated_at is not null as active, removed_at is not null as removed, project_id as "projectId"
          from requirement_sources where id = ${sourceId} and org_id = ${tx.orgId} and document_id = ${documentId} ${lock ? tx.fragment`for update` : tx.fragment``}`
        if (!row) throw new ApiError('not_found')
        return row
      }
      // the suggestion that it waits with comes first, as in a decision about that one; decided meanwhile, the source counts by now
      const { suggestionId } = await read(false)
      if (suggestionId !== null) await tx.named('specs.sources.remove_suggestion')`select 1 from spec_suggestions where id = ${suggestionId} and org_id = ${tx.orgId} for share`
      const row = await read(true)
      // what a point concerns is changed at the point, by who may change it there (REG-1)
      if (row.kind === 'open_point') throw new ApiError('forbidden', 'This is an open point: take the place off at the point itself.')
      const doc = await checkWrite(tx, principal, documentId, row.active ? null : row.suggestionId)
      if (row.removed) return { projectId: row.projectId }
      if (row.active) await tx.named('specs.sources.remove')`update requirement_sources set removed_at = ${new Date(env.now())}, removed_by = ${actor.userId} where id = ${sourceId} and org_id = ${tx.orgId}`
      else await tx.named('specs.sources.remove_proposed')`delete from requirement_sources where id = ${sourceId} and org_id = ${tx.orgId}`
      await recordSpecsEvent(tx, env.events, { ...sourceEvent('specs.source.removed', sourceId, doc, { kind: row.kind, proposed: !row.active }), ...eventActor(actor), meta: actor.meta })
      return { projectId: row.projectId }
    },
    { userId: actor.userId, name: 'specs.sources.remove' },
  )
}

/** Who may say that a place is still right: who edits the document, or could were it not approved, and has a role on the project. */
export const mayConfirmSources = (access: { actions: ReadonlySet<string>; locked: boolean }) => access.actions.has('specs.document.edit') || (access.locked && access.actions.has('specs.suggestion.decide'))

/** The person who took a source away, for one who was looking at it still. */
async function removedBy(tx: OrgTx, documentId: string, sourceId: string): Promise<ApiError> {
  const [row] = await tx.named('specs.sources.removed_by')<{ name: string | null }>`
    select u.display_name as name from requirement_sources r left join users u on u.id = r.removed_by
    where r.org_id = ${tx.orgId} and r.id = ${sourceId} and r.document_id = ${documentId} and r.removed_at is not null`
  return row ? new ApiError('conflict', 'This source was taken away meanwhile.', { details: { reason: 'removed', by: row.name?.slice(0, 200) ?? null } }) : new ApiError('not_found')
}

const CONFIRM_WORDS = {
  words: { again: 'The rule was reworded again. Look at the lines once more.', gone: 'There are no lines to read beside the rule: the code of this source is not what it was, or could not be read.', reason: 'no_lines' },
  code: { again: 'A push changed these lines again. Look at them once more.', gone: 'There are no new lines to take over: the code of this source is no longer there.', reason: 'no_lines' },
  file: { again: 'The file changed again. Look at the passage once more.', gone: 'There are no new words to take over: the passage is no longer in the file.', reason: 'no_passage' },
  withdrawn: { again: 'The file came back and was withdrawn again. Look at it once more.', gone: 'There are no new words to take over: the passage is no longer in the file.', reason: 'no_passage' },
  validity: { again: 'Another last day counts now, or it has passed meanwhile. Look at it once more.', gone: 'There are no new words to take over: the passage is no longer in the file.', reason: 'no_passage' },
  measurement: { again: 'Newer values were imported meanwhile. Look at them once more.', gone: 'There are no new values to take over.', reason: 'no_measurement' },
  frame: { again: 'The frame changed again. Look at it once more.', gone: 'There is nothing new to take over: the frame is no longer in the file.', reason: 'no_frame' },
  shared: { again: 'The project it came from changed it again, or withdrew it. Look at it once more.', gone: 'There is nothing new to take over.', reason: 'no_version' },
  config_row: { again: 'The table was imported again. Look at the value once more.', gone: 'There is nothing new to take over: the table no longer has this row or column.', reason: 'no_row' },
} as const

/** What is asked of a source in a knowledge file, the first of it that is open: its words changed, its file was withdrawn, or what it says ends. */
const askedOf = (s: Pick<RequirementSource, 'change' | 'withdrawn' | 'validity'>): 'file' | 'withdrawn' | 'validity' =>
  s.change ? 'file' : s.withdrawn?.toCheck ? 'withdrawn' : s.validity?.asks ? 'validity' : s.withdrawn ? 'withdrawn' : 'file'

/** SGN-6: the text of the place says it already, or it stays after a withdrawal; a suggestion of the new words that waits goes in the job. */
async function confirmSharedSource(tx: OrgTx, sourceId: string, changedAt: Date, at: Date): Promise<'taken' | 'again' | 'as_it_was'> {
  if (!sharedChangesShown(tx.orgId)) return 'as_it_was'
  const { said, sharedId } = await confirmShared(tx, sourceId, changedAt)
  if (said === 'taken' && sharedId) await enqueueFollowUp(tx, sharedId, at.getTime())
  return said
}

const knownDifferenceWords = ({ number, state }: KnownDifference): string =>
  state === 'code_wrong' ? `Difference ${number} says that this code is wrong. Until it is changed, its lines cannot become what the text rests on.` : `Difference ${number} is about these lines. Say there which side is right.`

/** Lines that no push changed, named for words that the rule no longer has: they do what it says now, when those are the words that the person read. */
function wordsOfNow(row: Pick<SourceRow, 'anchorText'>, { code }: RequirementSource, words: string): 'taken' | 'again' | 'as_it_was' | 'gone' {
  if (row.anchorText !== words) return 'again'
  if (!code?.earlier) return 'as_it_was'
  return code.state === 'checked' && code.text !== null ? 'taken' : 'gone'
}

/**
 * RUL-1.2, TRC-2, DSI-5, DBR-2, IMP-8, SGN-6: a person looked at lines that a push changed, at the passage of a new version of the file, at
 * what the frame shows now, at the value that a table has now or at what was measured since, and the place rests on them still; or the file was withdrawn, and what the place takes from it
 * still holds (TRC-3), or although its last day is near or over (TRC-4). Saying it twice is fine: the second answer has who said it first (`confirmed`).
 */
export async function confirmSource(env: RequirementSourcesEnv, principal: Principal, actor: SpecsChangeActor, orgId: string, documentId: string, sourceId: string, body: ConfirmRequirementSourceBody): Promise<{ projectId: string; source: RequirementSource }> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const access = await documentActionsOf(tx, principal, documentId)
      const doc = access ? await readSourceDocument(tx, documentId) : null
      if (!access || !doc) throw new ApiError('not_found')
      const reader = readerOf(principal)
      // a person the document is shared with sees neither the project's code nor its files
      if (!mayConfirmSources(access) || !(await hasProjectRole(tx, reader, doc.projectId))) throw new ApiError('forbidden')
      const read = async () => (await readRows(tx, [sourceId])).find((r) => r.documentId === documentId && r.removedAt === null)
      const named = await read()
      if (!named) throw await removedBy(tx, documentId, sourceId)
      const isCode = named.kind === 'code'
      if (isCode && !(env.codeEnabled?.({ orgId, userId: actor.userId }) ?? true)) throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.rule_evidence' } })
      const at = new Date(env.now())
      // what the lines are read beside is the text of now: the rules are not read up to it at once after a change
      if (isCode) await syncFeatureRules(tx, documentId, at)
      await lockWhatItNames(tx, named)
      // two people say it at the same moment: the second reads what the first one said
      await tx.named('specs.sources.confirm_lock')`select id from requirement_sources where org_id = ${tx.orgId} and id = ${sourceId} for update`
      const row = await read()
      if (!row) throw await removedBy(tx, documentId, sourceId)
      const [before] = await sourcesFor(tx, reader, doc.id, doc.projectId, [row])
      // nobody says of words they cannot read that they are still right
      if (!before!.readable || (before!.change?.state === 'changed' && !before!.change.now)) throw new ApiError('forbidden', 'You cannot open the file of this source.')
      if (body.changedAt === undefined && !isCode) throw new ApiError('validation_failed', 'Only lines of code are named for the words of a rule: send changedAt.')
      // these lines would become what the text rests on, while they are known to say something else
      if (before!.difference) throw new ApiError('conflict', knownDifferenceWords(before!.difference), { details: { reason: 'known_difference', difference: before!.difference.number, state: before!.difference.state } })
      const changedAt = new Date(body.changedAt ?? at)
      const about = isCode ? (body.words === undefined ? 'code' : 'words') : row.kind === 'frame' || row.kind === 'config_row' || row.kind === 'measurement' || row.kind === 'shared' ? row.kind : row.kind === 'knowledge' ? askedOf(before!) : 'file'
      const words = CONFIRM_WORDS[about]
      const said = body.words !== undefined ? wordsOfNow(row, before!, body.words)
        : isCode ? await takeLinesOfNow(tx, sourceId, changedAt, at)
        : row.kind === 'frame' ? await takeFrameOfNow(tx, sourceId, changedAt)
        : row.kind === 'config_row' ? (configChangesShown(tx.orgId) ? await takeValueOfNow(tx, sourceId, changedAt) : 'as_it_was')
        : row.kind === 'measurement' ? await takeMeasurementOfNow(tx, sourceId, changedAt)
        : row.kind === 'shared' ? await confirmSharedSource(tx, sourceId, changedAt, at)
        : row.kind !== 'knowledge' ? 'gone'
        : about === 'withdrawn' ? await stillHolds(tx, sourceId, changedAt)
        : about === 'validity' ? await holdsOn(tx, sourceId, changedAt) : await takePassageOfNow(tx, sourceId, changedAt)
      if (said === 'again') throw new ApiError('conflict', words.again, { details: { reason: 'changed_again' } })
      if (said === 'gone') throw new ApiError('conflict', words.gone, { details: { reason: words.reason } })
      if (said === 'taken') {
        // TRC-4: whoever looked at the new words saw beside them that they end
        if (row.kind === 'knowledge') await answerValidity(tx, sourceId)
        // the rule was reworded, and its code may have changed after that: the lines of now are read for the words of now
        if (isCode) await nameForWordsOfNow(tx, documentId, sourceId)
        await keepConfirmed(tx, env, actor, doc, row, body.note ?? null, at)
      }
      const now = await read()
      if (!now) throw await removedBy(tx, documentId, sourceId)
      return { projectId: doc.projectId, source: (await sourcesFor(tx, reader, doc.id, doc.projectId, [now]))[0]! }
    },
    { userId: actor.userId, name: 'specs.sources.confirm' },
  )
}

/**
 * What a source names, held before the source itself: whoever brings a new version of a file, a frame, a table, a measurement or a requirement of
 * another project has that and then asks for the sources that name it. Whoever had the source already would wait for them, and the other way round.
 */
async function lockWhatItNames(tx: OrgTx, source: Pick<SourceRow, 'id' | 'kind'>): Promise<void> {
  switch (source.kind) {
    case 'knowledge':
      return lockFilesOf(tx, source.id)
    case 'frame':
      return void (await lockFrameOf(tx, source.id))
    case 'config_row':
      return void (await lockTableOf(tx, source.id))
    case 'measurement':
      return void (await lockMeasurementsOf(tx, source.id))
    case 'shared':
      return void (await lockSharedOf(tx, source.id))
    default:
  }
}

/** Who said last that a place still rests on its source, and that they did. */
async function keepConfirmed(tx: OrgTx, env: Pick<RequirementSourcesEnv, 'events'>, actor: SpecsChangeActor, doc: SourceDocument, row: Pick<SourceRow, 'id' | 'kind' | 'activatedAt'>, note: string | null, at: Date): Promise<void> {
  // never before the withdrawal it is said of, whatever the clocks say
  await tx.named('specs.sources.confirm')`update requirement_sources set confirmed_at = greatest(${at}, (select f.withdrawn_at from knowledge_files f where f.id = requirement_sources.file_id and f.org_id = ${tx.orgId})), confirmed_by = ${actor.userId}, confirm_note = ${note} where org_id = ${tx.orgId} and id = ${row.id}`
  await recordSpecsEvent(tx, env.events, { ...sourceEvent('specs.source.confirmed', row.id, doc, { kind: row.kind, proposed: row.activatedAt === null }), ...eventActor(actor), meta: actor.meta })
}

/**
 * QAL-2: the answer to a difference between a place and the lines of a source of it said that they go together, so it is "Still right" too
 * (../drift/differences/still-right.ts). `changedAt`: the change of the lines that the answer was about. The caller knows that the person may.
 */
export async function confirmLinesByAnswer(tx: OrgTx, env: Pick<RequirementSourcesEnv, 'events' | 'now'>, actor: SpecsChangeActor, documentId: string, sourceId: string, changedAt: Date, note: string | null): Promise<boolean> {
  const doc = await readSourceDocument(tx, documentId)
  const row = doc && (await readRows(tx, [sourceId])).find((r) => r.documentId === documentId && r.removedAt === null)
  if (!doc || row?.kind !== 'code') return false
  const at = new Date(env.now())
  await syncFeatureRules(tx, documentId, at)
  if ((await takeLinesOfNow(tx, sourceId, changedAt, at)) !== 'taken') return false
  await nameForWordsOfNow(tx, documentId, sourceId)
  await keepConfirmed(tx, env, actor, doc, row, note, at)
  return true
}

/** A source as somebody may read it who may say whether it still holds: 404 and 403 as for `confirmSource`. */
export async function sourceToJudge(tx: OrgTx, principal: Principal, documentId: string, sourceId: string): Promise<{ projectId: string; source: RequirementSource }> {
  const access = await documentActionsOf(tx, principal, documentId)
  const doc = access ? await readSourceDocument(tx, documentId) : null
  if (!access || !doc) throw new ApiError('not_found')
  const reader = readerOf(principal)
  if (!mayConfirmSources(access) || !(await hasProjectRole(tx, reader, doc.projectId))) throw new ApiError('forbidden')
  const row = (await readRows(tx, [sourceId])).find((r) => r.documentId === documentId && r.removedAt === null)
  if (!row) throw await removedBy(tx, documentId, sourceId)
  return { projectId: doc.projectId, source: (await sourcesFor(tx, reader, doc.id, doc.projectId, [row]))[0]! }
}

/**
 * TRC-4: a person says from which and until which day the quoted passage holds, or with null that its file's days count.
 * Whoever may confirm a source may do so, of an approved document too: its text stays as it is.
 */
export async function dateSource(env: RequirementSourcesEnv, principal: Principal, actor: SpecsChangeActor, orgId: string, documentId: string, sourceId: string, body: KnowledgeValidityBody): Promise<{ projectId: string; source: RequirementSource }> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const access = await documentActionsOf(tx, principal, documentId)
      const doc = access ? await readSourceDocument(tx, documentId) : null
      if (!access || !doc) throw new ApiError('not_found')
      const reader = readerOf(principal)
      if (!mayConfirmSources(access) || !(await hasProjectRole(tx, reader, doc.projectId))) throw new ApiError('forbidden')
      const read = async () => {
        const row = (await readRows(tx, [sourceId])).find((r) => r.documentId === documentId && r.removedAt === null)
        if (!row) throw await removedBy(tx, documentId, sourceId)
        return { row, source: (await sourcesFor(tx, reader, doc.id, doc.projectId, [row]))[0]! }
      }
      const { row, source } = await read()
      if (!source.readable) throw new ApiError('forbidden', 'You cannot open the file of this source.')
      if (row.kind !== 'knowledge' || source.fileState !== 'here') throw new ApiError('validation_failed', undefined, { details: [{ path: 'params.sourceId', message: 'does not quote a knowledge file that is here' }] })
      if (!(await setSourceValidity(tx, actor.userId, sourceId, body, new Date(env.now())))) return { projectId: doc.projectId, source }
      await recordSpecsEvent(tx, env.events, { ...sourceEvent('specs.source.dated', sourceId, doc, { kind: row.kind, proposed: row.activatedAt === null }), ...eventActor(actor), meta: actor.meta })
      return { projectId: doc.projectId, source: (await read()).source }
    },
    { userId: actor.userId, name: 'specs.sources.validity' },
  )
}

/** #2547: a person says which of two a day or an amount of the quoted passage means. Whoever said something else before is named with `instead`. */
export async function saySourceMeans(
  env: RequirementSourcesEnv, principal: Principal, actor: SpecsChangeActor, orgId: string, documentId: string, sourceId: string, { written, value, instead }: NonNullable<ConfirmRequirementSourceBody['reading']>,
): Promise<{ projectId: string; source: RequirementSource }> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const access = await documentActionsOf(tx, principal, documentId)
      const doc = access ? await readSourceDocument(tx, documentId) : null
      if (!access || !doc) throw new ApiError('not_found')
      const reader = readerOf(principal)
      if (!mayConfirmSources(access) || !(await hasProjectRole(tx, reader, doc.projectId))) throw new ApiError('forbidden')
      if (!sourceTwoWaysShown(orgId)) throw new ApiError('feature_disabled', undefined, { details: { flag: TWO_WAYS_FLAG } })
      // two people say it at the same moment: the second reads what the first one said
      await tx.named('specs.sources.read_as_lock')`select id from requirement_sources where org_id = ${tx.orgId} and document_id = ${documentId} and removed_at is null and quote is not null order by id for update`
      const read = async () => {
        const row = (await readRows(tx, [sourceId])).find((r) => r.documentId === documentId && r.removedAt === null)
        if (!row) throw await removedBy(tx, documentId, sourceId)
        return { row, source: (await sourcesFor(tx, reader, doc.id, doc.projectId, [row]))[0]! }
      }
      const { row, source } = await read()
      if (!source.readable) throw new ApiError('forbidden', 'You cannot open the file of this source.')
      const found = source.twoWays?.values.find((one) => one.written === written && one.values.includes(value))
      if (!found) throw new ApiError('conflict', 'The passage does not say this in two ways any more. Look at it once more.', { details: { reason: 'no_such_value' } })
      if (found.meant === value) return { projectId: doc.projectId, source }
      if (found.meant !== undefined && found.meant !== instead) throw new ApiError('conflict', 'Somebody said meanwhile that it means the other one.', { details: { reason: 'said_otherwise', by: source.twoWays!.said?.byName ?? null } })
      await keepReading(tx, actor.userId, row, sourceValueKey(found), value, new Date(env.now()))
      await recordSpecsEvent(tx, env.events, { ...sourceEvent('specs.source.meant', sourceId, doc, { kind: row.kind, proposed: row.activatedAt === null }), ...eventActor(actor), meta: actor.meta })
      return { projectId: doc.projectId, source: (await read()).source }
    },
    { userId: actor.userId, name: 'specs.sources.read_as' },
  )
}

/** #2547: for the checks: the active sources of documents whose words can be read in two ways, as far as the reader may read them. */
export async function sourceValuesOf(tx: OrgTx, reader: SourceReader, projectId: string, documents: ReadonlyArray<{ id: string; kind: string }>): Promise<Array<SourceWithValues & { kind: string }>> {
  if (documents.length === 0 || !sourceTwoWaysShown(tx.orgId)) return []
  const rows = await tx.named('specs.sources.with_two_ways')<SourceRow>`
    select ${SOURCE_COLUMNS(tx)} from requirement_sources r left join users u on u.id = r.created_by
    where r.org_id = ${tx.orgId} and r.document_id = any(${uuidArray(documents.map(({ id }) => id))}::uuid[]) and r.removed_at is null and r.activated_at is not null and r.anchor_gone_at is null
      and (r.kind = 'comment' or r.quote ~ '[0-9]/[0-9]|[0-9][.,][0-9]{3}')
    order by r.id`
  const found: Array<SourceWithValues & { kind: string }> = []
  for (const { id, kind } of documents) {
    const own = rows.filter((r) => r.documentId === id)
    if (own.length > 0) found.push(...sourcesWithValues(await sourcesFor(tx, reader, id, projectId, own)).map((one) => ({ ...one, kind })))
  }
  return found
}

// ── the routes ──────────────────────────────────────────────────────────────

/** `specs.sources.toCheck` is in source-changes/to-check.ts. */
type R = Omit<typeof SPECS_SOURCES_ROUTES, 'specs.sources.toCheck' | 'specs.sources.without'>

/** One rule only: two with the same key and window share one bucket, so each read would count twice. */
const FILE_READS: readonly RateLimitRule[] = [{ key: 'user', limit: L.filesPerMinute, windowSeconds: 60 }]

export function requirementSourceHandlers(deps: AppDeps): Handlers<R> {
  const env = () => requirementSourcesEnv(deps)
  const scopeOf = personScopeCheck({ db: deps.db, git: deps.git })
  /** Reads sources; again with what the person can open at the Git host, when a `change` was hidden for want of it (BRN-4). The host is asked outside a transaction. */
  const readSources = async <T extends { projectId: string; items: RequirementSource[] } | null>(ctx: RequestContext, orgId: string, name: string, read: (tx: OrgTx, reader: SourceReader) => Promise<T>): Promise<T> => {
    const reader = readerOf(ctx.principal)
    const now = (as: SourceReader) => deps.db.withOrg(orgId, (tx) => read(tx, as), { userId: reader.userId, name })
    const first = await now(reader)
    if (!first?.items.some((s) => s.kind === 'change' && !s.readable)) return first
    const scope = await scopeOf({ orgId, projectId: first.projectId, userId: reader.userId })
    return scope ? now({ ...reader, opens: scope.readable }) : first
  }
  const on = (ctx: RequestContext, orgId: string) => sourcesOn(env(), orgId, readerOf(ctx.principal).userId)
  return {
    'specs.sources.list': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: sharedDocumentResource, transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { projectId, ...page } = await readSources(ctx, params.orgId, 'specs.sources.list', async (tx, reader) => {
          const doc = await readSourceDocument(tx, params.documentId)
          if (!doc) throw new ApiError('not_found')
          return { projectId: doc.projectId, ...(on(ctx, params.orgId) ? await listSources(tx, reader, doc, query) : { items: [], nextCursor: null }) }
        })
        traceProject(ctx, projectId)
        return page
      },
    },

    'specs.sources.create': {
      // `specs.document.edit` for a source that belongs to no suggestion: `checkWrite`
      authz: { action: 'specs.document.suggest', orgFrom: 'params.orgId', resource: sharedDocumentResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { projectId, source } = await addSource(env(), ctx.principal, actorOf(ctx), params.orgId, params.documentId, body)
        traceProject(ctx, projectId)
        return source
      },
    },

    'specs.sources.remove': {
      authz: { action: 'specs.document.suggest', orgFrom: 'params.orgId', resource: sharedDocumentResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { projectId } = await removeSource(env(), ctx.principal, actorOf(ctx), params.orgId, params.documentId, params.sourceId)
        traceProject(ctx, projectId)
        return undefined
      },
    },

    'specs.sources.validity.set': {
      // who may confirm the source: `dateSource`
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: sharedDocumentResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { projectId, source } = await dateSource(env(), ctx.principal, actorOf(ctx), params.orgId, params.documentId, params.sourceId, body)
        traceProject(ctx, projectId)
        return source
      },
    },

    'specs.sources.confirm': {
      // `specs.document.edit`, or on an approved document who could edit it otherwise: `confirmSource`
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: sharedDocumentResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { projectId, source } = body.reading
          ? await saySourceMeans(env(), ctx.principal, actorOf(ctx), params.orgId, params.documentId, params.sourceId, body.reading)
          : await confirmSource(env(), ctx.principal, actorOf(ctx), params.orgId, params.documentId, params.sourceId, body)
        traceProject(ctx, projectId)
        return source
      },
    },

    'specs.sources.codeFiles': {
      // the Git hosts are read: the decision has its own transaction, and the rows their own. File names, so with a role
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource, transaction: 'authz-only' },
      rateLimit: FILE_READS,
      audit: null,
      async handle(ctx, { params }) {
        const doc = await deps.db.withOrg(params.orgId, (tx) => readSourceDocument(tx, params.documentId), { name: 'specs.sources.code_files' })
        if (!doc) throw new ApiError('not_found')
        traceProject(ctx, doc.projectId)
        return documentCodeFiles(coverageEnv(deps), params.orgId, doc, { releasesOn: deps.flags.isEnabled('specs.code_releases', { orgId: params.orgId }) })
      },
    },

    'specs.sources.version': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: versionResource, transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const found = await readSources(ctx, params.orgId, 'specs.sources.version', (tx, reader) => versionSources(tx, reader, params.versionId))
        if (!found) throw new ApiError('not_found')
        traceProject(ctx, found.projectId)
        return { items: on(ctx, params.orgId) ? found.items : [] }
      },
    },
  }
}

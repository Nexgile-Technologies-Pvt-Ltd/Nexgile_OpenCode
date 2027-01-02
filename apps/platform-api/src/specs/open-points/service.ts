/**
 * REG-1: the changes of a project's open points (docs/specs/open-points.md): named, accepted, assigned, decided,
 * dismissed, opened again, commented and linked to what they concern.
 *
 * - **Who** (`OpenPointRights`): everyone who may comment on the project's documents adds points, comments and links; who
 *   may edit them also changes any point, assigns, decides, dismisses and opens again; a person who may only comment
 *   changes the points they added themselves while nobody decided them. The routes take a signed-in person only, so an
 *   agent, a token or an MCP client never assigns, decides or dismisses.
 * - **Sides** are checked like TRC-1's sources, with the person's own rights (`checkSides`): a quote that is not in its
 *   file or document refuses the whole point (422 `source_refused`, `details.sides`).
 * - **Assumptions** (REG-4) have no sides: the question, what the team goes on with, how to check it and what changes
 *   when it is wrong. One always has an owner: without a name, the author of the spec it concerns, else who adds or
 *   accepts it. It is confirmed or wrong. Confirmed, it is an ordinary source of its places, with date and person; wrong,
 *   its places still name it until they are changed (changes.ts).
 * - **A rule that looks wrong** (RUL-4, `behaviour`) has the rule of a feature with its lines of code and one to five sides
 *   that say otherwise. It is kept, to be fixed, or unknown for now (behaviour.ts).
 * - **An oddity** (IMP-7, `oddity`) is something the product does that looks wrong and that no rule says. It has its files
 *   instead of sides, read before the transaction that writes (oddities.ts), and is decided as a rule is. Who relies on it, its
 *   files and its date can be changed after the decision as well.
 * - **Not twice**: a point about the same passages (`samePassages`), whatever its state, answers 409
 *   `open_point_exists`; a person may add it all the same, an agent never. A sentence that was changed is another one. An assumption is the
 *   same when it asks the same question (`openQuestionKey`).
 * - **One decision**: every change of a point names the version it saw (`updatedAt`) under the point's row lock. Another
 *   one is 409 `version_conflict` with the point as it is; nothing is overwritten.
 * - **The decision becomes the source** (`placesFollowDecision`): where a point stood as the source of a criterion
 *   (`requirement_sources` of the kind `open_point`), its decision takes the place (`statement`, labelled `OP-<n>`), also
 *   in an approved document, whose text does not change. Opened again, the point is back there. The rule of a feature that
 *   is to be fixed (RUL-4) keeps the point: the feature says what the product does today, and what is right is not that.
 *
 * Every change writes a line of the history and one `specs.open_point.*` event (ids, the key, codes and counts; never a
 * title, a decision or a quote) in the caller's transaction.
 */
import type { OrgTx } from '@nexgile/db'
import {
  isOddityKind,
  isSettledPoint,
  OPEN_POINT_LIMITS,
  openQuestionKey,
  openPointKey,
  REQUIREMENT_SOURCE_LIMITS,
  type CreateOpenPointBody,
  type DecideOpenPointBody,
  type OpenPointKind,
  type OpenPointDetail,
  type OpenPointLinkBody,
  type OpenPointSideBody,
  type OpenPointSideKind,
  type OpenPointState,
  type RequirementSourceProblem,
  type SuggestionSourceRef,
  type UpdateOpenPointBody,
} from '@nexgile/platform-client'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { documentPassages, isAmbiguousAnchor, quoteIndex, resolveSourceAnchor, samePassages, sentencesTouched, sourceAnchorsOf, type Passage, type QuotePassage, type SourceAnchor } from '@nexgile/spec-model'
import { decidedDocMarkdown, isDecisionHeading } from '@nexgile/spec-model/decided-doc'
import { slugifySpecName } from '@nexgile/spec-model/spec-names'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { mayOnTests } from '../../testing/authz.ts'
import { testsOfPoint } from '../../testing/rule-sightings.ts'
import { enforceText } from '../../knowledge/personal-data/texts.ts'
import type { SpecsNotifier } from '../../notifications/producers.ts'
import { eventActor, recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import { allowedSpecsActions, findLiveProject, readsCode, type SpecsProjectRef } from '../authz.ts'
import type { CodeRefusal } from '../rule-evidence/check.ts'
import { codeLabel, codeUrl, type CheckedCode } from '../rule-evidence/rows.ts'
import { checkSourceTarget, foundOr, headingsOf, insertSources, livePlaces, PROBLEM_TEXT, QuotedFiles, recordSourcesAdded, SourceRefused, type CheckedSource, type RequirementSourcesEnv, type SourceReader } from '../requirement-sources.ts'
import type { DeputiesAt } from '../deputies/store.ts'
import { decideRule, keepRuleOfNow, requireRuleDecisions, ruleColumns, ruleThere, ruleWithCode, type RuleDecisionsEnv, type RuleWithCode } from './behaviour.ts'
import { createProjectDoc, designPlace, lockProject } from '../project-docs.ts'
import { differenceOfPoint } from '../old-specs/of-point.ts'
import { lockSourceDocument } from '../source-rows.ts'
import { touchProject, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { projectWritingStandard } from '../templates.ts'
import { notifyAssigned, notifyDecided, notifyNoLongerAsked } from './notify.ts'
import { decideOddity, oddityThere, readPlaces, requireOddities, type OdditiesEnv } from './oddities.ts'
import { insertPlaces, placesOfPoints, placeWords, samePlaces, type OddityPlace } from './oddity-rows.ts'
import { alikeOf, isOutdated, pointsLike } from './alike.ts'
import { assumptionsByQuestion, decisionDocumentOf, historyFor, holdPages, insertEvent, linksFor, lockProjectPoints, pointDocuments, pointsFor, readPoint, sideRowsOf, sourceName, specAuthorOf, type NewEvent, type OpenPointRow } from './store.ts'

const L = OPEN_POINT_LIMITS
const DAY_MS = 86_400_000

export const OPEN_POINTS_FLAG = 'specs.open_points'

export interface OpenPointsEnv extends Pick<RequirementSourcesEnv, 'db' | 'now' | 'readLiveDocument'>, RuleDecisionsEnv, OdditiesEnv {
  events: SpecsEventContext
  notifier?: SpecsNotifier | undefined
  flagEnabled?: (who: { orgId: string; userId?: string }) => boolean
  /** SGN-8: the moment at which deputies count; without it nobody stands in for anybody. */
  deputies?: (orgId: string) => DeputiesAt
}

export const openPointsOn = (env: Pick<OpenPointsEnv, 'flagEnabled'>, orgId: string, userId?: string) => env.flagEnabled?.({ orgId, ...(userId ? { userId } : {}) }) ?? true

export function requireOpenPoints(env: Pick<OpenPointsEnv, 'flagEnabled'>, orgId: string, userId?: string): void {
  if (!openPointsOn(env, orgId, userId)) throw new ApiError('feature_disabled', undefined, { details: { flag: OPEN_POINTS_FLAG } })
}

/** The UTC day of a moment, `2026-12-22`. */
export const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10)
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()
const cut = (text: string, max: number) => Array.from(text).slice(0, max).join('')
const sha256Hex = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')
const textArray = (values: readonly string[]) => `{${values.map((v) => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(',')}}`
const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

// ---- who may ----

export interface OpenPointRights {
  project: SpecsProjectRef
  comment: boolean
  edit: boolean
}

/** What a person may do with the project's points now. 404 without a role on it. */
export async function rightsOn(tx: OrgTx, reader: SourceReader, projectId: string): Promise<OpenPointRights> {
  const project = await findLiveProject(tx, projectId)
  if (!project) throw new ApiError('not_found')
  const { role, allowed } = await allowedSpecsActions(tx, { userId: reader.userId, ...(reader.scopes ? { scopes: reader.scopes } : {}) }, project)
  if (!role) throw new ApiError('not_found')
  return { project, comment: allowed.includes('document.comment'), edit: allowed.includes('document.edit') }
}

/** Whether the person may change this point: an editor, or who added it, while it waits. */
const mayChange = (rights: OpenPointRights, userId: string, point: Pick<OpenPointRow, 'createdBy' | 'source'>) => rights.edit || (rights.comment && point.createdBy === userId && point.source === 'person')

async function requireOwner(tx: OrgTx, project: SpecsProjectRef, userId: string | null | undefined): Promise<void> {
  if (!userId) return
  const { role } = await allowedSpecsActions(tx, { userId }, project)
  if (!role) throw invalid('body.ownerId', 'must be a person who can open this project')
}

/** REG-4: who an assumption goes to when nobody is named: the author of its spec while they can open the project, else the person who adds or accepts it. */
async function ownerWithout(tx: OrgTx, project: SpecsProjectRef, pointId: string, userId: string): Promise<string> {
  const author = await specAuthorOf(tx, pointId)
  if (!author || author === userId) return userId
  return (await allowedSpecsActions(tx, { userId: author }, project)).role ? author : userId
}

function requireDue(dueOn: string | null | undefined, now: number): void {
  if (!dueOn) return
  if (dueOn < dayOf(now - DAY_MS)) throw invalid('body.dueOn', 'must not be in the past')
  if (dueOn > dayOf(now + L.dueDays * DAY_MS)) throw invalid('body.dueOn', `must be within ${L.dueDays} days`)
}

// ---- sides ----

export interface CheckedSide {
  side: Omit<CheckedSource, 'kind' | 'code' | 'cell'> & { kind: OpenPointSideKind; documentId: string | null }
  datedOn: string | null
  passage: Passage
}

/** 422 `source_refused` for the sides of a point: `details.sides` says which, by their place in the list. */
export class SidesRefused extends ApiError {
  constructor(readonly refused: ReadonlyArray<{ index: number } & CodeRefusal>) {
    super('source_refused', PROBLEM_TEXT[refused[0]!.problem], { details: { problem: refused[0]!.problem, sides: refused.map((r) => ({ index: r.index, problem: r.problem })) } })
  }
}

/** What a side stands on, so that two points of the same passages are known: hashes, never the words. */
export function passageOf(source: string, words: string | null, passages: readonly QuotePassage[] = []): Passage {
  const sentences = words === null ? [] : sentencesTouched(words, passages)
  return { source, sentences: (sentences.length > 0 ? sentences : ['']).slice(0, 200).map(sha256Hex) }
}

/** DBR-7: lines of a test that says something else than a rule, compared with the file before the transaction (`checkCodeSources`). */
export interface CodeSide {
  code: CheckedCode
}
export type NewSide = OpenPointSideBody | CodeSide

async function codeSide(tx: OrgTx, projectId: string, code: CheckedCode): Promise<CheckedSide> {
  const quote = cut(code.text ?? '', L.saysChars)
  const side = { kind: 'code' as const, documentId: null, fileId: null, fileVersion: null, refId: null, url: await codeUrl(tx, projectId, code), label: codeLabel(code), headingPath: [], quote }
  return { side, datedOn: null, passage: passageOf(sourceName(side), quote) }
}

async function checkSide(tx: OrgTx, reader: SourceReader, projectId: string, body: NewSide, files: QuotedFiles): Promise<CheckedSide> {
  if ('code' in body) return codeSide(tx, projectId, body.code)
  const datedOn = body.datedOn ?? null
  const { target } = body
  if (target.kind === 'document') {
    const document = (await pointDocuments(tx, [target.documentId])).get(target.documentId)
    if (!document || document.projectId !== projectId) throw new SourceRefused('not_found')
    const [row] = await tx.named('specs.open_points.document_text')<{ markdown: string }>`select markdown from spec_documents where org_id = ${tx.orgId} and id = ${target.documentId}`
    const passages = documentPassages(redactSecretsInText(row?.markdown ?? ''))
    const found = foundOr(quoteIndex(passages).find(target.quote, target.section))
    const side = {
      kind: 'document' as const,
      documentId: target.documentId,
      fileId: null,
      fileVersion: null,
      refId: null,
      url: null,
      label: cut(oneLine(document.title), REQUIREMENT_SOURCE_LIMITS.labelChars) || null,
      headingPath: headingsOf(found.headingPath),
      quote: cut(found.exact, L.saysChars),
    }
    return { side, datedOn, passage: passageOf(sourceName(side), found.exact, passages.slice(found.passage)) }
  }
  const checked = await checkSourceTarget(tx, reader, projectId, target, files)
  const says = body.says ? cut(oneLine(redactSecretsInText(body.says)), L.saysChars) : null
  const side = { ...checked, documentId: null, quote: checked.quote ?? says }
  if (datedOn === null && checked.day) return { side, datedOn: checked.day, passage: passageOf(sourceName(side), side.quote) }
  // a page or a work item says nothing by itself; a comment is read each time
  if (side.quote === null && side.kind !== 'comment') throw new SourceRefused('quote_missing')
  if (checked.kind === 'knowledge') {
    const text = await files.text(checked.fileId!)
    const found = text?.find(checked.quote!, checked.headingPath.at(-1))
    if (text && found && typeof found !== 'string') return { side, datedOn, passage: passageOf(sourceName(side), found.exact, text.passages.slice(found.passage)) }
  }
  return { side, datedOn, passage: passageOf(sourceName(side), side.quote) }
}

/** Every side with the person's rights; those that cannot be are refused together (`SidesRefused`). */
export async function checkSides(tx: OrgTx, reader: SourceReader, projectId: string, sides: readonly NewSide[]): Promise<CheckedSide[]> {
  const files = new QuotedFiles(tx, reader, projectId)
  const out: CheckedSide[] = []
  const refused: Array<{ index: number; problem: RequirementSourceProblem }> = []
  for (const [index, body] of sides.entries()) {
    try {
      const checked = await checkSide(tx, reader, projectId, body, files)
      // the same words of the same source twice are not two sides
      if (out.some((o) => o.passage.source === checked.passage.source && o.side.quote === checked.side.quote)) refused.push({ index, problem: 'already_there' })
      else out.push(checked)
    } catch (err) {
      if (!(err instanceof SourceRefused)) throw err
      refused.push({ index, problem: err.problem })
    }
  }
  if (refused.length > 0) throw new SidesRefused(refused)
  return out
}

/**
 * The project's contradiction of the same passages, if there is one (the newest); the project's points are locked by the caller. A rule that
 * looks wrong beside one of them asks another question: its sides are only what speaks against the rule.
 */
export async function pointOfPassages(tx: OrgTx, projectId: string, sides: readonly CheckedSide[]): Promise<{ number: number; state: OpenPointState } | null> {
  const keys = [...new Set(sides.flatMap((s) => s.passage.sentences))]
  const near = await tx.named('specs.open_points.near')<{ id: string; number: number; state: OpenPointState }>`
    select p.id, p.number, p.state from open_points p where p.org_id = ${tx.orgId} and p.project_id = ${projectId} and p.kind = 'contradiction'
      and exists (select 1 from open_point_sides s where s.org_id = p.org_id and s.point_id = p.id and s.passage_keys && ${textArray(keys)}::text[])
    order by p.number desc`
  if (near.length === 0) return null
  const stored = new Map<string, Passage[]>()
  for (const s of await sideRowsOf(tx, near.map((p) => p.id))) stored.set(s.pointId, [...(stored.get(s.pointId) ?? []), { source: sourceName(s), sentences: s.sentences }])
  const mine = sides.map((s) => s.passage)
  const found = near.find((p) => samePassages(mine, stored.get(p.id) ?? []))
  return found ? { number: found.number, state: found.state } : null
}

// ---- what a point concerns ----

/** A link with its place found in the live document, before the transaction that writes. */
export type PlacedLink = OpenPointLinkBody & { place?: SourceAnchor }

/** The places the links name, found in the documents as they are now (nothing is answered of a document yet: `writeLink` checks it). */
export async function placeLinks(env: Pick<OpenPointsEnv, 'readLiveDocument'>, orgId: string, links: readonly OpenPointLinkBody[]): Promise<PlacedLink[]> {
  const places = new Map<string, SourceAnchor[] | null>()
  const out: PlacedLink[] = []
  for (const link of links) {
    if (link.anchor === undefined || !link.documentId) {
      out.push(link)
      continue
    }
    if (!places.has(link.documentId)) places.set(link.documentId, await livePlaces(env, orgId, link.documentId))
    const found = places.get(link.documentId)
    if (!found) throw new ApiError('not_found')
    const place = resolveSourceAnchor(link.anchor, found)
    if (!place) throw new SourceRefused('anchor_not_found')
    if (isAmbiguousAnchor(link.anchor, place)) throw new SourceRefused('anchor_repeated')
    out.push({ ...link, place })
  }
  return out
}

/**
 * Whether the point's outcome is what a place in this kind of document rests on from now on: a decision, or an assumption
 * that holds. RUL-4: what is right of a rule that is to be fixed is no source of a feature, which says what the product does today.
 */
const isStatement = (point: Pick<OpenPointRow, 'state' | 'verdict'>, documentKind: string): boolean =>
  point.state === 'confirmed' || (point.state === 'decided' && (point.verdict !== 'fix' || documentKind !== 'feature'))

/** What a decided point says at the places it concerns. */
export const statementOf = (point: Pick<OpenPointRow, 'number' | 'decision'>): CheckedSource => ({
  kind: 'statement',
  fileId: null,
  fileVersion: null,
  refId: null,
  url: null,
  label: openPointKey(point.number),
  headingPath: [],
  quote: cut(oneLine(point.decision ?? ''), REQUIREMENT_SOURCE_LIMITS.quoteChars),
  code: null,
  cell: null,
})
const pointAsSource = (point: Pick<OpenPointRow, 'number'>): CheckedSource => ({ ...statementOf({ number: point.number, decision: null }), kind: 'open_point', quote: null })

/** Writes one link. Null when it is there already. 404 for a spec or a document that is not a live one of the project. */
async function writeLink(tx: OrgTx, env: OpenPointsEnv, actor: SpecsChangeActor, point: OpenPointRow, link: PlacedLink, now: Date): Promise<{ to: 'spec' | 'document' | 'place'; label: string } | null> {
  if (link.specId) {
    const [spec] = await tx.named('specs.open_points.link_spec')<{ title: string }>`
      select title from specs where org_id = ${tx.orgId} and id = ${link.specId} and project_id = ${point.projectId} and deleted_at is null for key share`
    if (!spec) throw new ApiError('not_found')
    const made = await tx.named('specs.open_points.link_spec_insert')<{ id: string }>`
      insert into open_point_links (id, org_id, project_id, point_id, spec_id, created_by, created_at)
      values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${point.projectId}, ${point.id}, ${link.specId}, ${actor.userId}, ${now}) on conflict do nothing returning id`
    return made[0] ? { to: 'spec', label: spec.title } : null
  }
  const document = (await pointDocuments(tx, [link.documentId!])).get(link.documentId!)
  if (!document || document.projectId !== point.projectId) throw new ApiError('not_found')
  const title = document.specTitle ? `${document.specTitle}, ${document.title}` : document.title
  if (!link.place) {
    const made = await tx.named('specs.open_points.link_document_insert')<{ id: string }>`
      insert into open_point_links (id, org_id, project_id, point_id, document_id, created_by, created_at)
      values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${point.projectId}, ${point.id}, ${document.id}, ${actor.userId}, ${now}) on conflict do nothing returning id`
    return made[0] ? { to: 'document', label: title } : null
  }
  const checked = { ...(isStatement(point, document.kind) ? statementOf(point) : pointAsSource(point)), refId: point.id }
  const [made] = await insertSources(tx, actor, { id: document.id, projectId: point.projectId }, [{ anchor: link.place, checked, suggestionId: null }], now)
  if (made && 'problem' in made) {
    if (made.problem === 'already_there') return null
    if (made.problem === 'limit') throw new ApiError('limit_reached', 'This document has as many sources as it may have here.', { details: { limit: 'requirement_sources', max: made.max ?? REQUIREMENT_SOURCE_LIMITS.perDocument } })
    throw new ApiError('not_found')
  }
  await recordSourcesAdded(tx, env.events, actor, { id: document.id, projectId: point.projectId, specId: document.specId }, [{ id: made!.id, kind: checked.kind, proposed: false }])
  return { to: 'place', label: `${title}, ${link.place.kind === 'heading' ? link.place.text : link.place.id}` }
}

/**
 * The places a point concerns get its decision as their source, and the point back once it is open again. The earlier row
 * stays for the versions that list it. A place that is gone from its document keeps that. A suggestion that waits with
 * the point as its source (a draft that rests on an assumption) brings what became of it. A rule of a feature that is to be
 * fixed keeps the point (`isStatement`).
 */
async function placesFollowDecision(tx: OrgTx, env: OpenPointsEnv, actor: SpecsChangeActor, point: OpenPointRow, now: Date): Promise<void> {
  const settled = point.state === 'decided' || point.state === 'confirmed'
  const from = settled ? 'open_point' : 'statement'
  const next = { ...(settled ? statementOf(point) : pointAsSource(point)), refId: point.id }
  // of the feature documents only what may say the outcome
  const follow = tx.fragment`(${!settled || isStatement(point, 'feature')}::boolean or exists (select 1 from spec_documents f where f.org_id = q.org_id and f.id = q.document_id and f.kind <> 'feature'))`
  const documents = await tx.named('specs.open_points.place_documents')<{ documentId: string }>`
    select distinct q.document_id as "documentId" from requirement_sources q where q.org_id = ${tx.orgId} and q.ref_id = ${point.id} and q.kind = ${from} and q.removed_at is null and ${follow} order by q.document_id`
  for (const { documentId } of documents) await lockSourceDocument(tx, documentId)
  await tx.named('specs.open_points.waiting_places_follow')`
    update requirement_sources q set kind = ${next.kind}, label = ${next.label}, quote = ${next.quote}, quote_sha256 = ${next.quote === null ? null : sha256Hex(next.quote)}
    where q.org_id = ${tx.orgId} and q.ref_id = ${point.id} and q.kind = ${from} and q.removed_at is null and q.activated_at is null and ${follow}`
  const rows = await tx.named('specs.open_points.places_of')<{ id: string; documentId: string; specId: string | null }>`
    select q.id, q.document_id as "documentId", d.spec_id as "specId" from requirement_sources q join spec_documents d on d.org_id = q.org_id and d.id = q.document_id
    where q.org_id = ${tx.orgId} and q.ref_id = ${point.id} and q.kind = ${from} and q.removed_at is null and q.activated_at is not null and ${follow} order by q.document_id, q.id`
  for (const r of rows) {
    const id = Bun.randomUUIDv7()
    const made = await tx.named('specs.open_points.place_follows')<{ id: string }>`
      with was as (
        update requirement_sources set removed_at = ${now}, removed_by = ${actor.userId} where org_id = ${tx.orgId} and id = ${r.id} and removed_at is null
        returning anchor, anchor_text, anchor_gone_at
      )
      insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, anchor_gone_at, kind, ref_id, label, quote, quote_sha256, source, created_by, created_at, activated_at)
      select ${id}, ${tx.orgId}, ${point.projectId}, ${r.documentId}, was.anchor, was.anchor_text, was.anchor_gone_at, ${next.kind}, ${point.id}, ${next.label}, ${next.quote}, ${next.quote === null ? null : sha256Hex(next.quote)},
        ${actor.source}, ${actor.userId}, ${now}, ${now} from was
      returning id`
    if (made[0]) await recordSourcesAdded(tx, env.events, actor, { id: r.documentId, projectId: point.projectId, specId: r.specId }, [{ id, kind: next.kind, proposed: false }])
  }
}

// ---- events ----

type PointField = 'title' | 'note' | 'assumed' | 'how_to_check' | 'if_wrong' | 'relied_on_by' | 'code' | 'owner' | 'due' | 'bug' | 'wording' | 'test' | 'side'
type PointEvent =
  | { verb: 'specs.open_point.created'; data: { state: 'proposed' | 'open'; sides: number; links: number } }
  | { verb: 'specs.open_point.updated'; data: { fields: PointField[] } }
  | { verb: 'specs.open_point.decided'; data: { outcome: DecideOpenPointBody['outcome']; follows_side: boolean } }
  | { verb: 'specs.open_point.commented'; data: Record<never, never> }
  | { verb: 'specs.open_point.linked' | 'specs.open_point.unlinked'; data: { to: 'spec' | 'document' | 'place' } }

export async function record(tx: OrgTx, env: OpenPointsEnv, actor: SpecsChangeActor, point: Pick<OpenPointRow, 'id' | 'projectId' | 'number' | 'kind'>, e: PointEvent): Promise<void> {
  await recordSpecsEvent(tx, env.events, {
    projectId: point.projectId,
    verb: e.verb,
    objectType: 'open_point',
    objectId: point.id,
    ...eventActor(actor),
    data: { project_id: point.projectId, point: openPointKey(point.number), kind: point.kind, ...e.data } as never,
    meta: actor.meta,
  })
}

// ---- answers ----

/** A point with its history, as this reader may see it. */
export async function pointDetail(tx: OrgTx, reader: SourceReader, row: OpenPointRow): Promise<OpenPointDetail> {
  const point = (await pointsFor(tx, reader, row.projectId, [row]))[0]!
  const alike = await alikeOf(tx, point)
  const { tests, more } = (await mayOnTests(tx, reader.userId, row.projectId, 'tests.read')) ? await testsOfPoint(tx, row.id) : { tests: [], more: 0 }
  return {
    point,
    history: await historyFor(tx, reader, row),
    log: await decisionDocumentOf(tx, row),
    tests,
    ...(more > 0 ? { moreTests: more } : {}),
    oldDifference: await differenceOfPoint(tx, row),
    ...(alike.length > 0 ? { alike } : {}),
  }
}

const detailOf = async (tx: OrgTx, reader: SourceReader, projectId: string, number: number) => pointDetail(tx, reader, (await readPoint(tx, projectId, number))!)

/** Locks a point the caller wants to change, and before it the `pages` that the change goes on to. 404, or 409 `version_conflict` with the point as it is when it is not the one they saw. */
export async function lockedPoint(tx: OrgTx, reader: SourceReader, projectId: string, number: number, seen?: string, pages: readonly (string | undefined)[] = []): Promise<OpenPointRow> {
  const point = await readPoint(tx, projectId, number, { lock: true, pages })
  if (!point) throw new ApiError('not_found')
  if (seen !== undefined && new Date(seen).getTime() !== new Date(point.updatedAt).getTime()) {
    throw new ApiError('version_conflict', 'Someone else changed this point since you opened it; nothing was changed.', { details: { current: (await pointsFor(tx, reader, projectId, [point]))[0] } })
  }
  return point
}

const isUndecided = (state: OpenPointState): boolean => state === 'open' || state === 'proposed'

/** 409 `already_decided` for a change of a point that is decided or dismissed: it is opened again first. */
async function requireUndecided(tx: OrgTx, reader: SourceReader, point: OpenPointRow): Promise<void> {
  if (isUndecided(point.state)) return
  throw new ApiError('already_decided', 'This point is decided: open it again to change it.', { details: { status: point.state, current: (await pointsFor(tx, reader, point.projectId, [point]))[0] } })
}

/** Lines of the history a person may still add (a decision is never refused for it). */
async function requireRoom(tx: OrgTx, pointId: string): Promise<void> {
  const [row] = await tx.named('specs.open_points.events_count')<{ n: number }>`select count(*)::int as n from open_point_events where org_id = ${tx.orgId} and point_id = ${pointId}`
  if ((row?.n ?? 0) >= L.events) throw new ApiError('limit_reached', 'This point has as many lines of history as it may have.', { details: { limit: 'open_point_history', max: L.events } })
}

/** The next `updated_at`: later than the one before, also within the same millisecond. */
export const nextUpdate = (tx: OrgTx, now: Date) => tx.fragment`updated_at = greatest(${now}::timestamptz, date_trunc('milliseconds', updated_at) + interval '1 millisecond')`

// ---- the changes ----

export type NewPoint = z.output<typeof CreateOpenPointBody>

export interface CreatePointInput {
  body: Omit<NewPoint, 'links' | 'evenIfThere' | 'sides'> & { sides: readonly NewSide[]; evenIfThere?: boolean | undefined }
  links: readonly PlacedLink[]
  /** IMP-7: the files of an oddity as they were read (`readPlaces`): `body.code` is what was named, and nothing reads it here. */
  places?: readonly OddityPlace[] | undefined
  /** What an agent names waits for a person (`proposed`). */
  state: 'proposed' | 'open'
  sourceRef?: SuggestionSourceRef | undefined
  /** It is decided in the same transaction, so nobody is asked to. */
  isDecidedNow?: true | undefined
  /**
   * What an agent names: no other point asks about the same sentence of a source (alike.ts), or has decided about it; with `outdated`, none
   * said that the sentence is out of date. One that was dismissed had nothing to decide about its own two sides, and says nothing of others.
   */
  oncePerSentence?: 'any' | 'outdated' | undefined
}

export class OpenPointExists extends ApiError {
  constructor(readonly point: { number: number; state: OpenPointState }, readonly about: 'passages' | 'rule' | 'oddity' | 'sentence' = 'passages') {
    super('open_point_exists', `${openPointKey(point.number)} is about the same ${about}.`, { details: { number: point.number, state: point.state } })
  }
}

/** The point there is about a sentence of these sides: a decided one, else the one that waits. One about the same rule is `ruleThere`'s to say. */
async function askedOfSentence(tx: OrgTx, projectId: string, sides: readonly CheckedSide[], which: 'any' | 'outdated', ruleId: string | null): Promise<{ number: number; state: OpenPointState } | null> {
  const like = (await pointsLike(tx, projectId, null, sides.map((s, i) => ({ id: String(i), kind: s.side.kind, source: s.passage.source, sentences: s.passage.sentences })))).filter((l) => l.row.state !== 'dismissed' && (ruleId === null || l.row.ruleId !== ruleId))
  const all = await sideRowsOf(tx, like.map((l) => l.row.id))
  const found = like.find((l) => l.row.state === 'decided' && (which === 'any' || isOutdated(l.row, l.theirs, all.filter((s) => s.pointId === l.row.id)))) ?? (which === 'any' ? like[0] : undefined)
  return found ? { number: found.row.number, state: found.row.state } : null
}

/** A new point: its sides checked, its number given. The caller checked who may. */
export async function createPoint(tx: OrgTx, env: OpenPointsEnv, reader: SourceReader, actor: SpecsChangeActor, project: SpecsProjectRef, input: CreatePointInput): Promise<OpenPointRow> {
  const { body } = input
  const now = new Date(env.now())
  await requireOwner(tx, project, body.ownerId)
  requireDue(body.dueOn, env.now())
  const assumption = body.kind === 'assumption'
  const oddity = body.kind === 'oddity'
  if (body.kind === 'behaviour') requireRuleDecisions(env, tx.orgId, reader.userId)
  if (oddity || body.reliedOnBy) requireOddities(env, tx.orgId, reader.userId)
  const places = oddity ? (input.places ?? []) : []
  const sides = assumption || oddity ? [] : await checkSides(tx, reader, project.id, body.sides)
  await holdPages(tx, project.id, { ruleId: body.kind === 'behaviour' ? body.ruleId : null, pages: input.links.map((l) => l.documentId) })
  const { count, next, proposed } = await lockProjectPoints(tx, project.id)
  if (count >= L.perProject) throw new ApiError('limit_reached', `A project has at most ${L.perProject} open points, decided ones included.`, { details: { limit: 'open_points', max: L.perProject } })
  const rule = body.kind === 'behaviour' ? await ruleWithCode(tx, project.id, body.ruleId!, now) : null
  if (body.kind === 'behaviour' && !rule?.text) throw invalid('body.ruleId', 'must be a rule in the text of a feature of this project')
  if (rule?.hasCriteria) throw new ApiError('conflict', 'The criteria of this requirement say what holds. Ask about the one that looks wrong.', { details: { reason: 'has_criteria' } })
  if (!body.evenIfThere) {
    const there = assumption
      ? ((await assumptionsByQuestion(tx, project.id)).get(openQuestionKey(body.title)) ?? null)
      : oddity ? await oddityThere(tx, project.id, body.title, places)
      : rule ? await ruleThere(tx, rule)
      : await pointOfPassages(tx, project.id, sides)
    if (there) throw new OpenPointExists(there, oddity ? 'oddity' : rule ? 'rule' : 'passages')
    const alike = input.oncePerSentence ? await askedOfSentence(tx, project.id, sides, input.oncePerSentence, rule?.id ?? null) : null
    if (alike) throw new OpenPointExists(alike, 'sentence')
  }
  if (input.state === 'proposed' && proposed >= L.proposedPerProject) {
    throw new ApiError('limit_reached', `${L.proposedPerProject} proposed points wait for a person: somebody has to accept or dismiss some of them first.`, { details: { limit: 'open_points_proposed', max: L.proposedPerProject } })
  }
  const id = Bun.randomUUIDv7()
  const note = body.note ? await enforceText(tx, body.note, L.noteChars) : null
  const says = async (text: string | null | undefined) => (assumption && text ? enforceText(tx, text, L.assumptionChars) : null)
  const reliedOnBy = isOddityKind(body.kind) && body.reliedOnBy ? await enforceText(tx, body.reliedOnBy, L.reliedOnByChars) : null
  const about = rule ? ruleColumns(rule) : { ruleId: null, ref: null, text: null, key: null, keys: null }
  await tx.named('specs.open_points.insert')`
    insert into open_points (id, org_id, project_id, number, kind, state, title, note, assumed, how_to_check, if_wrong, rule_id, rule_ref, rule_text, rule_key, evidence_keys, relied_on_by, owner_user_id, due_on, source, source_ref, created_by, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${project.id}, ${next}, ${body.kind}, ${input.state}, ${body.title}, ${note}, ${await says(body.assumed)}, ${await says(body.howToCheck)}, ${await says(body.ifWrong)},
            ${about.ruleId}::uuid, ${about.ref}, ${about.text}, ${about.key}, ${about.keys}::text[], ${reliedOnBy}, ${body.ownerId ?? null}::uuid, ${body.dueOn ?? null}::date, ${actor.source},
            ${(input.sourceRef ?? null) as Record<string, unknown> | null}::jsonb, ${actor.userId}, ${now}, ${now})`
  for (const [i, side] of sides.entries()) await insertSide(tx, { id, projectId: project.id }, i + 1, side, now)
  if (places.length > 0) await insertPlaces(tx, { id, projectId: project.id }, places, now)
  let point = (await readPoint(tx, project.id, next))!
  const by = { userId: actor.userId, source: actor.source }
  await insertEvent(tx, point, by, { event: 'created' }, now)
  let links = rule && (await linkRule(tx, env, actor, point, rule, now)) ? 1 : 0
  for (const link of input.links) if (await writeLink(tx, env, actor, point, link, now)) links++
  // known once it is linked: whose spec it concerns. What an agent names gets its owner when a person accepts it
  if (assumption && !point.ownerId && input.state === 'open') {
    await tx.named('specs.open_points.owner')`update open_points set owner_user_id = ${await ownerWithout(tx, project, id, actor.userId)}::uuid where org_id = ${tx.orgId} and id = ${id}`
    point = (await readPoint(tx, project.id, next))!
  }
  if (point.ownerId) await insertEvent(tx, point, by, { event: 'assigned', personId: point.ownerId }, now)
  if (point.dueOn) await insertEvent(tx, point, by, { event: 'due', dueOn: point.dueOn }, now)
  await record(tx, env, actor, point, { verb: 'specs.open_point.created', data: { state: input.state, sides: sides.length, links } })
  await touchProject(tx, project.id, now)
  if (input.state === 'open' && !input.isDecidedNow) await notifyAssigned(tx, env, actor.userId, point)
  return point
}

/**
 * MAP-5, "do not touch": a new oddity that stays, added and decided in one go. `body.dueOn` is the day until which it stays. For
 * whoever may answer it (403 else): who may only comment names an oddity, and an editor decides it. Answers its number.
 */
export async function keepNewOddity(tx: OrgTx, env: OpenPointsEnv, reader: SourceReader, actor: SpecsChangeActor, project: SpecsProjectRef, input: Pick<CreatePointInput, 'links' | 'places'> & { body: NewPoint }, reason: string): Promise<number> {
  const { dueOn, ...body } = input.body
  const point = await createPoint(tx, env, reader, actor, project, { ...input, body: { ...body, dueOn: null }, state: 'open', isDecidedNow: true })
  await decidePoint(tx, env, reader, actor, project.id, point.number, { outcome: 'keep', reason, dueOn: dueOn ?? null, updatedAt: new Date(point.updatedAt).toISOString() })
  return point.number
}

/** RUL-4: the point concerns the line of its rule, or the feature as a whole where the rule has no id of its own. */
async function linkRule(tx: OrgTx, env: OpenPointsEnv, actor: SpecsChangeActor, point: OpenPointRow, rule: RuleWithCode, now: Date): Promise<boolean> {
  const [document] = await tx.named('specs.open_points.document_text')<{ markdown: string; kind: string }>`select markdown, kind from spec_documents where org_id = ${tx.orgId} and id = ${rule.documentId}`
  const place = rule.ref ? sourceAnchorsOf(document?.markdown ?? '', document?.kind ?? 'feature').find((a) => a.id === rule.ref && !a.repeated) : undefined
  if (place) {
    try {
      return (await writeLink(tx, env, actor, point, { documentId: rule.documentId, anchor: place.id, place }, now)) !== null
    } catch (err) {
      // the document has as many sources as it may
      if (!(err instanceof ApiError && err.code === 'limit_reached')) throw err
    }
  }
  return (await writeLink(tx, env, actor, point, { documentId: rule.documentId }, now)) !== null
}

/** A person's new point. */
export async function addPoint(env: OpenPointsEnv, reader: SourceReader, actor: SpecsChangeActor, orgId: string, projectId: string, body: NewPoint): Promise<OpenPointDetail> {
  requireOpenPoints(env, orgId, reader.userId)
  const run = { userId: actor.userId, name: 'specs.open_points.create' }
  const authorize = async (tx: OrgTx) => {
    const rights = await rightsOn(tx, reader, projectId)
    if (!rights.comment) throw new ApiError('forbidden')
    // who may only comment names a point; who is to decide it, and until when, is for the people who may
    if (!rights.edit && body.ownerId && body.ownerId !== reader.userId) throw new ApiError('forbidden', 'You need to be an editor of the project to assign a point to somebody else.')
    if (!rights.edit && body.keep) throw new ApiError('forbidden', 'You need to be an editor of the project to say that it stays. Add it without that, and an editor decides.')
    return rights
  }
  await env.db.withOrg(orgId, authorize, run)
  const links = await placeLinks(env, orgId, body.links ?? [])
  if (body.kind === 'oddity') requireOddities(env, orgId, reader.userId)
  const places = await readPlaces(env, { orgId, projectId, userId: reader.userId }, body.code ?? [])
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const { project } = await authorize(tx)
      const number = body.keep
        ? await keepNewOddity(tx, env, reader, actor, project, { body, links, places }, body.keep.reason)
        : (await createPoint(tx, env, reader, actor, project, { body, links, places, state: 'open' })).number
      return detailOf(tx, reader, projectId, number)
    },
    run,
  )
}

const TEXT_FIELDS = ['title', 'note', 'assumed', 'howToCheck', 'ifWrong', 'reliedOnBy'] as const
/** What may be changed of a kept or fixed one without taking the decision back. */
const AFTER_DECISION = ['reliedOnBy', 'code', 'dueOn', 'updatedAt'] as const
const FIELD_CODES: Record<(typeof TEXT_FIELDS)[number], PointField> = { title: 'title', note: 'note', assumed: 'assumed', howToCheck: 'how_to_check', ifWrong: 'if_wrong', reliedOnBy: 'relied_on_by' }

type UpdateBody = z.output<typeof UpdateOpenPointBody>

/** A person's change of a point: the files of an oddity are read first, outside of the transaction that writes. */
export async function changePoint(env: OpenPointsEnv, reader: SourceReader, actor: SpecsChangeActor, orgId: string, projectId: string, number: number, body: UpdateBody): Promise<OpenPointDetail> {
  requireOpenPoints(env, orgId, reader.userId)
  const run = { userId: actor.userId, name: 'specs.open_points.update' }
  let places: OddityPlace[] | undefined
  if (body.code !== undefined) {
    requireOddities(env, orgId, reader.userId)
    await env.db.withOrg(
      orgId,
      async (tx) => {
        const rights = await rightsOn(tx, reader, projectId)
        const point = await readPoint(tx, projectId, number)
        if (!point) throw new ApiError('not_found')
        if (!mayChange(rights, reader.userId, point)) throw new ApiError('forbidden')
        if (point.kind !== 'oddity') throw invalid('body.code', 'belongs to an oddity only')
      },
      run,
    )
    places = await readPlaces(env, { orgId, projectId, userId: reader.userId }, body.code)
  }
  return env.db.withOrg(orgId, (tx) => updatePoint(tx, env, reader, actor, projectId, number, body, places), run)
}

/** The title, the note, what an assumption says, who relies on an oddity and where it is (`places`, as it was read), the owner and the date. */
export async function updatePoint(tx: OrgTx, env: OpenPointsEnv, reader: SourceReader, actor: SpecsChangeActor, projectId: string, number: number, body: UpdateBody, places?: readonly OddityPlace[] | undefined): Promise<OpenPointDetail> {
  requireOpenPoints(env, tx.orgId, reader.userId)
  const rights = await rightsOn(tx, reader, projectId)
  const before = await lockedPoint(tx, reader, projectId, number, body.updatedAt)
  if (!mayChange(rights, reader.userId, before)) throw new ApiError('forbidden')
  const wrongLooking = isOddityKind(before.kind)
  const staysDecided = wrongLooking && before.state === 'decided' && Object.keys(body).every((k) => (AFTER_DECISION as readonly string[]).includes(k))
  if (!staysDecided) await requireUndecided(tx, reader, before)
  else if (!rights.edit) throw new ApiError('forbidden')
  if (body.reliedOnBy !== undefined || staysDecided) requireOddities(env, tx.orgId, reader.userId)
  if (!wrongLooking && body.reliedOnBy) throw invalid('body.reliedOnBy', 'belongs to what looks wrong only')
  const assumption = before.kind === 'assumption'
  for (const field of ['assumed', 'howToCheck', 'ifWrong'] as const) if (!assumption && body[field]) throw invalid(`body.${field}`, 'belongs to an assumption only')
  const textOf = async (given: string | null | undefined, was: string | null, max: number) => (given === undefined ? was : given && given !== was ? enforceText(tx, given, max) : given)
  const next = {
    title: body.title ?? before.title,
    note: await textOf(body.note, before.note, L.noteChars),
    assumed: await textOf(body.assumed, before.assumed, L.assumptionChars),
    howToCheck: await textOf(body.howToCheck, before.howToCheck, L.assumptionChars),
    ifWrong: await textOf(body.ifWrong, before.ifWrong, L.assumptionChars),
    reliedOnBy: await textOf(body.reliedOnBy, before.reliedOnBy, L.reliedOnByChars),
    ownerId: body.ownerId === undefined ? before.ownerId : body.ownerId,
    dueOn: body.dueOn === undefined ? before.dueOn : body.dueOn,
  }
  // an assumption is never nobody's
  if (assumption && next.ownerId === null && before.state === 'open') next.ownerId = await ownerWithout(tx, rights.project, before.id, actor.userId)
  const fields = TEXT_FIELDS.filter((f) => next[f] !== before[f])
  const text = fields.length > 0
  const owner = next.ownerId !== before.ownerId
  const due = next.dueOn !== before.dueOn
  const placesBefore = places === undefined ? [] : ((await placesOfPoints(tx, [before.id])).get(before.id) ?? [])
  const code = places !== undefined && !samePlaces(placesBefore, places)
  if (!text && !owner && !due && !code) return pointDetail(tx, reader, before)
  // a guest does not see which places they would take away
  if (code && !(await readsCode(tx, reader.userId, projectId))) throw new ApiError('forbidden', 'Which files an oddity is in is for members of the project.')
  if (owner) {
    if (!rights.edit && body.ownerId && body.ownerId !== reader.userId) throw new ApiError('forbidden', 'You need to be an editor of the project to assign a point to somebody else.')
    await requireOwner(tx, rights.project, next.ownerId)
  }
  if (due) requireDue(next.dueOn, env.now())
  await requireRoom(tx, before.id)
  const now = new Date(env.now())
  await tx.named('specs.open_points.update')`
    update open_points set title = ${next.title}, note = ${next.note}, assumed = ${next.assumed}, how_to_check = ${next.howToCheck}, if_wrong = ${next.ifWrong}, relied_on_by = ${next.reliedOnBy}, owner_user_id = ${next.ownerId}::uuid, due_on = ${next.dueOn}::date, ${nextUpdate(tx, now)} where org_id = ${tx.orgId} and id = ${before.id}`
  if (code) await insertPlaces(tx, before, places!, now)
  const by = { userId: actor.userId, source: actor.source }
  const lines: NewEvent[] = []
  // the words before, so that nothing said is lost
  if (text || code) lines.push({ event: 'edited', body: cut([before.title, before.note, before.assumed, before.howToCheck, before.ifWrong, before.reliedOnBy, placesBefore.map(placeWords).join('\n')].filter(Boolean).join('\n\n'), L.noteChars) })
  if (owner) lines.push({ event: 'assigned', personId: next.ownerId })
  if (due) lines.push({ event: 'due', dueOn: next.dueOn })
  for (const line of lines) await insertEvent(tx, before, by, line, now)
  await record(tx, env, actor, before, { verb: 'specs.open_point.updated', data: { fields: [...fields.map((f) => FIELD_CODES[f]), ...(code ? (['code'] as const) : []), ...(owner ? (['owner'] as const) : []), ...(due ? (['due'] as const) : [])] } })
  await touchProject(tx, projectId, now)
  const after = (await readPoint(tx, projectId, number))!
  if (owner) {
    await notifyAssigned(tx, env, actor.userId, after)
    if (after.state === 'open') await notifyNoLongerAsked(tx, env, actor.userId, before.ownerId, after)
  }
  return pointDetail(tx, reader, after)
}

/** How each kind of point ends, beside being accepted, dismissed and opened again. */
const ALWAYS = ['accepted', 'dismissed', 'reopened'] as const
const OUTCOMES_OF: Readonly<Record<OpenPointKind, { outcomes: ReadonlyArray<DecideOpenPointBody['outcome']>; message: string }>> = {
  contradiction: { outcomes: [...ALWAYS, 'decided'], message: 'a contradiction is decided or dismissed' },
  assumption: { outcomes: [...ALWAYS, 'confirmed', 'wrong'], message: 'an assumption is confirmed or wrong' },
  behaviour: { outcomes: [...ALWAYS, 'keep', 'fix', 'unknown'], message: 'a rule that looks wrong is kept, fixed or unknown' },
  oddity: { outcomes: [...ALWAYS, 'keep', 'fix', 'unknown'], message: 'an oddity is kept, fixed or unknown' },
}

/** Accepted, settled (decided, confirmed or wrong, kept or to be fixed), dismissed or opened again, by a person who may edit the project's documents. */
export async function decidePoint(tx: OrgTx, env: OpenPointsEnv, reader: SourceReader, actor: SpecsChangeActor, projectId: string, number: number, body: DecideOpenPointBody): Promise<OpenPointDetail> {
  requireOpenPoints(env, tx.orgId, reader.userId)
  const rights = await rightsOn(tx, reader, projectId)
  if (!rights.edit) throw new ApiError('forbidden')
  const before = await lockedPoint(tx, reader, projectId, number, body.updatedAt)
  const closed = !isUndecided(before.state)
  const assumption = before.kind === 'assumption'
  if (body.outcome !== 'reopened') await requireUndecided(tx, reader, before)
  else if (!closed) throw invalid('body.outcome', 'the point is open already')
  if (body.outcome === 'accepted' && before.state !== 'proposed') throw invalid('body.outcome', 'only a proposed point is accepted')
  const only = OUTCOMES_OF[before.kind]
  if (!only.outcomes.includes(body.outcome)) throw invalid('body.outcome', only.message)
  if (body.outcome === 'keep' || body.outcome === 'fix' || body.outcome === 'unknown') {
    if (before.kind === 'oddity' || ('reliedOnBy' in body && body.reliedOnBy) || (body.outcome !== 'unknown' && body.dueOn)) requireOddities(env, tx.orgId, reader.userId)
    if (before.kind === 'behaviour') requireRuleDecisions(env, tx.orgId, reader.userId)
  }
  if (body.outcome === 'dismissed' && before.state === 'open' && !body.reason) throw invalid('body.reason', 'say why there is nothing to decide')
  const reason = 'reason' in body && body.reason ? await enforceText(tx, body.reason, L.reasonChars) : null
  const now = new Date(env.now())
  const by = { userId: actor.userId, source: actor.source }
  const lines: NewEvent[] = []
  let followsSide = false
  switch (body.outcome) {
    case 'accepted': {
      const named = body.ownerId === undefined ? before.ownerId : body.ownerId
      const ownerId = named ?? (assumption ? await ownerWithout(tx, rights.project, before.id, actor.userId) : null)
      const dueOn = body.dueOn === undefined ? before.dueOn : body.dueOn
      await requireOwner(tx, rights.project, ownerId)
      if (dueOn !== before.dueOn) requireDue(dueOn, env.now())
      await tx.named('specs.open_points.accept')`
        update open_points set state = 'open', owner_user_id = ${ownerId}::uuid, due_on = ${dueOn}::date, ${nextUpdate(tx, now)} where org_id = ${tx.orgId} and id = ${before.id}`
      lines.push({ event: 'accepted' })
      if (ownerId !== before.ownerId) lines.push({ event: 'assigned', personId: ownerId })
      if (dueOn !== before.dueOn) lines.push({ event: 'due', dueOn })
      break
    }
    case 'decided': {
      const sideId = body.sideId ?? null
      if (sideId && !(await sideRowsOf(tx, [before.id])).some((s) => s.id === sideId)) throw invalid('body.sideId', 'must be a side of this point')
      followsSide = sideId !== null
      const decision = await enforceText(tx, body.decision, L.decisionChars)
      await tx.named('specs.open_points.decide')`
        update open_points set state = 'decided', chosen_side = ${sideId}::uuid, decision = ${decision}, reason = ${reason}, decided_by = ${actor.userId}, decided_at = ${now}, ${nextUpdate(tx, now)}
        where org_id = ${tx.orgId} and id = ${before.id}`
      lines.push({ event: 'decided', body: decision, reason, sideId })
      break
    }
    case 'confirmed':
    case 'wrong': {
      const holds = body.decision ? await enforceText(tx, body.decision, L.decisionChars) : before.assumed
      if (!holds) throw invalid('body.decision', 'say what holds: nobody wrote down what was assumed')
      await tx.named('specs.open_points.settle')`
        update open_points set state = ${body.outcome}, decision = ${holds}, reason = ${reason}, decided_by = ${actor.userId}, decided_at = ${now}, ${nextUpdate(tx, now)}
        where org_id = ${tx.orgId} and id = ${before.id}`
      lines.push({ event: body.outcome, body: holds, reason })
      break
    }
    case 'keep':
    case 'fix': {
      // until when it stays, or by when it is fixed: the date until which it had to be decided is over
      const dueOn = body.dueOn ?? null
      requireDue(dueOn, env.now())
      const reliedOnBy = body.reliedOnBy === undefined ? before.reliedOnBy : body.reliedOnBy && body.reliedOnBy !== before.reliedOnBy ? await enforceText(tx, body.reliedOnBy, L.reliedOnByChars) : body.reliedOnBy
      if (before.reliedOnBy && before.reliedOnBy !== reliedOnBy) lines.push({ event: 'edited', body: before.reliedOnBy })
      const decided = await (before.kind === 'oddity' ? decideOddity : decideRule)(tx, env, actor, { ...before, reliedOnBy }, body, reason!, now)
      lines.push(...decided.map((line) => (line.event === body.outcome ? { ...line, dueOn } : line)))
      await tx.named('specs.open_points.rule_decided')`
        update open_points set relied_on_by = ${reliedOnBy}, due_on = ${dueOn}::date, due_soon_for = null, ${nextUpdate(tx, now)} where org_id = ${tx.orgId} and id = ${before.id}`
      break
    }
    case 'unknown': {
      await requireOwner(tx, rights.project, body.ownerId)
      if (body.dueOn !== before.dueOn) requireDue(body.dueOn, env.now())
      await tx.named('specs.open_points.unknown')`
        update open_points set state = 'open', verdict = 'unknown', owner_user_id = ${body.ownerId}::uuid, due_on = ${body.dueOn}::date, ${nextUpdate(tx, now)} where org_id = ${tx.orgId} and id = ${before.id}`
      lines.push({ event: 'unknown', reason, personId: body.ownerId, dueOn: body.dueOn })
      break
    }
    case 'dismissed':
      if (before.kind === 'behaviour') await keepRuleOfNow(tx, before, now)
      await tx.named('specs.open_points.dismiss')`
        update open_points set state = 'dismissed', verdict = null, reason = ${reason}, decided_by = ${actor.userId}, decided_at = ${now}, ${nextUpdate(tx, now)} where org_id = ${tx.orgId} and id = ${before.id}`
      lines.push({ event: 'dismissed', reason })
      break
    case 'reopened':
      // a date that is over is reminded of again once it is set anew
      await tx.named('specs.open_points.reopen')`
        update open_points set state = 'open', chosen_side = null, decision = null, reason = null, decided_by = null, decided_at = null, changes_job_id = null, verdict = null, wording_suggestion_id = null, ${nextUpdate(tx, now)} where org_id = ${tx.orgId} and id = ${before.id}`
      lines.push({ event: 'reopened', reason })
      break
  }
  for (const line of lines) await insertEvent(tx, before, by, line, now)
  const after = (await readPoint(tx, projectId, number))!
  if (after.state === 'decided' || after.state === 'confirmed' || isSettledPoint(before.state)) await placesFollowDecision(tx, env, actor, after, now)
  await record(tx, env, actor, before, { verb: 'specs.open_point.decided', data: { outcome: body.outcome, follows_side: followsSide } })
  await touchProject(tx, projectId, now)
  if (body.outcome === 'accepted' || (body.outcome === 'unknown' && after.ownerId !== before.ownerId)) await notifyAssigned(tx, env, actor.userId, after)
  if (body.outcome === 'unknown') await notifyNoLongerAsked(tx, env, actor.userId, before.ownerId, after)
  // a proposal that nobody took over tells nobody
  else if (isSettledPoint(after.state) || (body.outcome === 'dismissed' && before.state === 'open')) await notifyDecided(tx, env, actor.userId, after)
  return pointDetail(tx, reader, after)
}

export async function commentPoint(tx: OrgTx, env: OpenPointsEnv, reader: SourceReader, actor: SpecsChangeActor, projectId: string, number: number, text: string): Promise<OpenPointDetail> {
  requireOpenPoints(env, tx.orgId, reader.userId)
  const rights = await rightsOn(tx, reader, projectId)
  if (!rights.comment) throw new ApiError('forbidden')
  const point = await lockedPoint(tx, reader, projectId, number)
  await requireRoom(tx, point.id)
  const body = await enforceText(tx, text, L.commentChars)
  const now = new Date(env.now())
  await insertEvent(tx, point, { userId: actor.userId, source: actor.source }, { event: 'comment', body }, now)
  await record(tx, env, actor, point, { verb: 'specs.open_point.commented', data: {} })
  await touchProject(tx, projectId, now)
  return pointDetail(tx, reader, point)
}

export type AddedSide = 'added' | 'there' | 'full' | 'settled'

/**
 * RUL-9: one more source that says otherwise, for a point that waits. `there`: the point has these words of this source;
 * `full`: it has as many sides as it may; `settled`: a person decided it. The caller checked that the person may name one. The
 * history says only that there is one more: who may not read the file does not learn from it what the file says.
 */
export async function addSide(tx: OrgTx, env: OpenPointsEnv, reader: SourceReader, actor: SpecsChangeActor, projectId: string, number: number, body: OpenPointSideBody): Promise<AddedSide> {
  requireOpenPoints(env, tx.orgId, reader.userId)
  const point = await lockedPoint(tx, reader, projectId, number)
  if (!isUndecided(point.state) || (point.kind !== 'behaviour' && point.kind !== 'contradiction')) return 'settled'
  const [checked] = await checkSides(tx, reader, projectId, [body])
  const { side, datedOn, passage } = checked!
  const stored = await sideRowsOf(tx, [point.id])
  if (stored.some((s) => sourceName(s) === passage.source && s.sentences.some((key) => passage.sentences.includes(key)))) return 'there'
  if (stored.length >= (point.kind === 'behaviour' ? L.ruleSidesMax : L.sidesMax)) return 'full'
  await requireRoom(tx, point.id)
  const now = new Date(env.now())
  const [last] = await tx.named('specs.open_points.last_side')<{ position: number }>`select coalesce(max(position), 0)::int as position from open_point_sides where org_id = ${tx.orgId} and point_id = ${point.id}`
  await insertSide(tx, point, last!.position + 1, { side, datedOn, passage }, now)
  await tx.named('specs.open_points.side_added')`update open_points set ${nextUpdate(tx, now)} where org_id = ${tx.orgId} and id = ${point.id}`
  await insertEvent(tx, point, { userId: actor.userId, source: actor.source }, { event: 'side' }, now)
  await record(tx, env, actor, point, { verb: 'specs.open_point.updated', data: { fields: ['side'] } })
  await touchProject(tx, projectId, now)
  return 'added'
}

async function insertSide(tx: OrgTx, point: { id: string; projectId: string }, position: number, { side, datedOn, passage }: CheckedSide, now: Date): Promise<void> {
  await tx.named('specs.open_points.side')`
    insert into open_point_sides (id, org_id, project_id, point_id, position, kind, file_id, file_version, document_id, ref_id, url, label, heading_path, quote, quote_sha256, passage_keys, dated_on, created_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${point.projectId}, ${point.id}, ${position}, ${side.kind}, ${side.fileId}, ${side.fileVersion}, ${side.documentId}, ${side.refId}, ${side.url}, ${side.label},
            ${textArray(side.headingPath)}::text[], ${side.quote}, ${side.quote === null ? null : sha256Hex(side.quote)}, ${textArray([...passage.sentences])}::text[], ${datedOn}::date, ${now})`
}

/** One more thing the point concerns; the same one twice is fine. */
export async function linkPoint(env: OpenPointsEnv, reader: SourceReader, actor: SpecsChangeActor, orgId: string, projectId: string, number: number, body: OpenPointLinkBody): Promise<OpenPointDetail> {
  requireOpenPoints(env, orgId, reader.userId)
  const run = { userId: actor.userId, name: 'specs.open_points.link' }
  const authorize = async (tx: OrgTx) => {
    if (!(await rightsOn(tx, reader, projectId)).comment) throw new ApiError('forbidden')
  }
  await env.db.withOrg(orgId, authorize, run)
  const [link] = await placeLinks(env, orgId, [body])
  return env.db.withOrg(
    orgId,
    async (tx) => {
      await authorize(tx)
      const point = await lockedPoint(tx, reader, projectId, number, undefined, [link!.documentId])
      const links = (await linksFor(tx, [point.id])).get(point.id) ?? []
      await requireRoom(tx, point.id)
      const now = new Date(env.now())
      const made = await writeLink(tx, env, actor, point, link!, now)
      if (made) {
        if (links.length >= L.links) throw new ApiError('limit_reached', `A point concerns at most ${L.links} specs, documents and places.`, { details: { limit: 'open_point_links', max: L.links } })
        await insertEvent(tx, point, { userId: actor.userId, source: actor.source }, { event: 'linked', body: cut(oneLine(made.label), L.titleChars) }, now)
        await record(tx, env, actor, point, { verb: 'specs.open_point.linked', data: { to: made.to } })
        await touchProject(tx, projectId, now)
      }
      return pointDetail(tx, reader, point)
    },
    run,
  )
}

/** Names tried for a decision document before the last one is refused as taken. */
const LOG_NAMES = 50

/** A free name for the decision document of a point, `op-12-how-long-may-a-refund-take`: its file is free too. */
async function logName(tx: OrgTx, projectId: string, point: OpenPointRow): Promise<string> {
  const key = openPointKey(point.number).toLowerCase()
  const slug = `${key}-${slugifySpecName(point.title)}`.slice(0, 58).replace(/-+$/, '')
  const names = Array.from({ length: LOG_NAMES }, (_, i) => (i === 0 ? slug : `${slug}-${i + 1}`))
  const rows = await tx.named('specs.open_points.log_names')<{ name: string }>`
    select name from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and name = any(${textArray(names)}::text[])`
  const taken = new Set(rows.map((r) => r.name))
  for (const name of names) {
    if (taken.has(name)) continue
    try {
      await designPlace(tx, projectId, name, {}, null)
      return name
    } catch (err) {
      if (!(err instanceof ApiError) || err.code !== 'export_path_taken') throw err
    }
  }
  return slug
}

/**
 * Writes a decided point to the project's decision log (DOC-3): a decision document with the question, the decision, its
 * reason and who took it, which the point concerns from then on, so the document's **Decision** names the point as its
 * source. What each side says is not copied: not everyone who reads the document may open every side. A decision that is
 * in the log already (`log`) is left as it is.
 */
export async function logDecision(tx: OrgTx, env: OpenPointsEnv, docs: SpecsContext, reader: SourceReader, actor: SpecsChangeActor, projectId: string, number: number, seen: string): Promise<OpenPointDetail> {
  requireOpenPoints(env, tx.orgId, reader.userId)
  if (!(await rightsOn(tx, reader, projectId)).edit) throw new ApiError('forbidden')
  // the new document comes from the project, which is held before the point's page (`holdPages`)
  await lockProject(tx, projectId)
  const point = await lockedPoint(tx, reader, projectId, number, seen)
  if (!isSettledPoint(point.state)) throw invalid('params.number', 'the point is not decided')
  if (await decisionDocumentOf(tx, point)) return pointDetail(tx, reader, point)
  if (((await linksFor(tx, [point.id])).get(point.id) ?? []).length >= L.links) throw new ApiError('limit_reached', `A point concerns at most ${L.links} specs, documents and places.`, { details: { limit: 'open_point_links', max: L.links } })
  await requireRoom(tx, point.id)
  const { language } = await projectWritingStandard(tx, projectId)
  const question = oneLine(point.title)
  const title = cut(question, docs.limits.maxTitleChars)
  const asked = { key: openPointKey(point.number), question: title === question ? null : question, note: point.note, decision: point.decision ?? '', reason: point.reason, byName: point.decidedByName }
  const document = await createProjectDoc(tx, docs, actor, projectId, {
    kind: 'system_design',
    scope: 'decision',
    name: await logName(tx, projectId, point),
    title,
    compose: (start) => decidedDocMarkdown(start, asked, language),
  })
  const place = sourceAnchorsOf(document.markdown, document.kind).find((a) => a.kind === 'heading' && !a.repeated && isDecisionHeading(a.text))
  const now = new Date(env.now())
  const made = await writeLink(tx, env, actor, point, { documentId: document.id, ...(place ? { anchor: place.id, place } : {}) }, now)
  if (made) {
    await insertEvent(tx, point, { userId: actor.userId, source: actor.source }, { event: 'linked', body: cut(oneLine(made.label), L.titleChars) }, now)
    await record(tx, env, actor, point, { verb: 'specs.open_point.linked', data: { to: made.to } })
  }
  return pointDetail(tx, reader, point)
}

/** Takes a link away; one that is gone already is fine. */
export async function unlinkPoint(tx: OrgTx, env: OpenPointsEnv, reader: SourceReader, actor: SpecsChangeActor, projectId: string, number: number, linkId: string): Promise<OpenPointDetail> {
  requireOpenPoints(env, tx.orgId, reader.userId)
  const rights = await rightsOn(tx, reader, projectId)
  const point = await lockedPoint(tx, reader, projectId, number)
  if (!mayChange(rights, reader.userId, point)) throw new ApiError('forbidden')
  const link = ((await linksFor(tx, [point.id])).get(point.id) ?? []).find((l) => l.id === linkId)
  if (!link) return pointDetail(tx, reader, point)
  const now = new Date(env.now())
  if (link.kind === 'place') {
    await tx.named('specs.open_points.unlink_place')`
      update requirement_sources set removed_at = ${now}, removed_by = ${actor.userId} where org_id = ${tx.orgId} and id = ${linkId} and ref_id = ${point.id} and removed_at is null`
    const document = link.document!
    const [of] = await tx.named('specs.open_points.unlink_spec')<{ specId: string | null }>`select spec_id as "specId" from spec_documents where org_id = ${tx.orgId} and id = ${document.id}`
    await recordSpecsEvent(tx, env.events, {
      projectId,
      verb: 'specs.source.removed',
      objectType: 'requirement_source',
      objectId: linkId,
      documentId: document.id,
      ...(of?.specId ? { specId: of.specId } : {}),
      data: { project_id: projectId, document_id: document.id, kind: isStatement(point, document.kind) ? 'statement' : 'open_point', proposed: false },
      ...eventActor(actor),
      meta: actor.meta,
    })
  } else await tx.named('specs.open_points.unlink')`delete from open_point_links where org_id = ${tx.orgId} and id = ${linkId} and point_id = ${point.id}`
  const name = [link.spec?.title ?? link.document?.specTitle, link.spec ? null : link.document?.title, link.anchor].filter(Boolean).join(', ')
  await insertEvent(tx, point, { userId: actor.userId, source: actor.source }, { event: 'unlinked', body: cut(oneLine(name), L.titleChars) }, now)
  await record(tx, env, actor, point, { verb: 'specs.open_point.unlinked', data: { to: link.kind } })
  await touchProject(tx, projectId, now)
  return pointDetail(tx, reader, point)
}

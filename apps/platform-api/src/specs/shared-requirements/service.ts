/**
 * SGN-6: one requirement that several projects use (docs/specs/shared-requirements.md).
 *
 * - **Published** by an owner or admin of its project: the text the live document has at that moment becomes the next version.
 *   The text of the document can change after that without anybody hearing of it; what `draft` says compares the two.
 * - **Used**: a requirement of the using document like any other, with a source of the kind `shared`. Whoever puts it in may
 *   open the publishing project; whoever reads it there does not need to.
 * - **A new version, a withdrawal**: written to the shared requirement only. How each place stands follows from it (store.ts),
 *   and the job tells of it and prepares the suggestions (job.ts).
 * - Audit entries and activity hold ids, numbers and versions, never a text, a note or a reason.
 */
import type { OrgTx } from '@nexgile/db'
import {
  SHARED_REQUIREMENT_LIMITS as LIMITS,
  type AnsweredSharedRequirement,
  type AnswerSharedRequirementBody,
  type AvailableSharedRequirements,
  type InsertedSharedRequirement,
  type InsertSharedRequirementBody,
  type PublishSharedRequirementBody,
  type SharedDifference,
  type SharedDraft,
  type SharedRequirement,
  type SharedRequirementDetail,
  type SharedRequirements,
  type SharingProblemName,
  type WithdrawSharedRequirementBody,
} from '@nexgile/platform-client'
import { parseSpecMarkdown, proposeBlockSuggestion } from '@nexgile/spec-editor'
import { sourceAnchorsOf } from '@nexgile/spec-model'
import { placedAs, requirementTextsOf, sameRequirement, type RequirementTexts } from '@nexgile/spec-model/shared-requirements'
import type { Principal } from '../../http/context.ts'
import { ApiError } from '../../http/errors.ts'
import { eventActor, recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import { documentActionsOf } from '../authz.ts'
import { readLiveDocument } from '../collab/index.ts'
import { peopleOf } from '../parity/reads.ts'
import { mayConfirmSources, sharedSource, type SuggestedSources } from '../requirement-sources.ts'
import { lockSourceDocument } from '../source-rows.ts'
import { limitReached, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { createWrittenSuggestion, decideSuggestion, type SuggestionActor, type SuggestionsEnv } from '../suggestions.ts'
import { projectWritingStandard } from '../templates.ts'
import { newRequirementAt, writeRequirement } from './change.ts'
import { enqueueFollowUp } from './queue.ts'
import * as store from './store.ts'
import { languageOfDocument, suggestText, takeBack } from './suggest.ts'

const PROBLEM_TEXT: Readonly<Record<SharingProblemName, string>> = {
  not_found: 'The document has no such requirement.',
  repeated: 'The document has two requirements with this ID, so it does not say which one is meant.',
  too_long: `A requirement for other projects has at most ${LIMITS.textChars} characters.`,
  not_only_text: 'The requirement has a picture, an embedded file or a link into this project, which people of other projects may not be able to open.',
  not_requirements: 'Only a requirement of a requirements document can be shared.',
}
const notShareable = (problem: SharingProblemName) => new ApiError('requirement_not_shareable', PROBLEM_TEXT[problem], { details: { problem } })
const conflict = (reason: string, message: string) => new ApiError('conflict', message, { details: { reason } })
const changedAgain = () => conflict('changed_again', 'The text is another one by now. Read it once more.')

// ── reading ─────────────────────────────────────────────────────────────────

/** The requirement in its own document beside the last version. */
function draftOf(row: store.ListedShared, texts: RequirementTexts | null): SharedDraft {
  const text = row.anchorGoneAt ? null : (texts?.text(row.anchor) ?? null)
  if (!texts || !text) return { state: 'gone', problem: null, changes: [], digest: null }
  const problem = texts.problem(row.anchor)
  if (problem) return { state: 'unfit', problem, changes: [], digest: null }
  const digest = store.textDigest(text)
  return sameRequirement(row.last, text) ? { state: 'same', problem: null, changes: [], digest } : { state: 'changed', problem: null, changes: store.textChanges(row.last, text), digest }
}

async function requirementsJson(tx: OrgTx, rows: readonly store.ListedShared[]): Promise<SharedRequirement[]> {
  const places = await store.placesOf(tx, rows.map((r) => r.id))
  const person = await peopleOf(tx, rows.flatMap((r) => [r.last.publishedBy, r.withdrawnBy]))
  // a document is read once, however many of its requirements are shared
  const texts = new Map<string, RequirementTexts>()
  const textsOf = ({ documentId, document }: store.ListedShared) => {
    if (documentId === null || document === null) return null
    if (!texts.has(documentId)) texts.set(documentId, requirementTextsOf(document))
    return texts.get(documentId)!
  }
  return rows.map((r) => ({
    id: r.id,
    projectId: r.projectId,
    documentId: r.documentId,
    specSlug: r.specSlug,
    specTitle: r.specTitle,
    anchor: r.anchor,
    requirementId: r.requirementId,
    title: r.title,
    version: r.version,
    publishedAt: r.last.publishedAt.toISOString(),
    publishedBy: person(r.last.publishedBy),
    withdrawn: r.withdrawnAt && { at: r.withdrawnAt.toISOString(), by: person(r.withdrawnBy), note: r.withdrawnNote },
    draft: draftOf(r, textsOf(r)),
    counts: store.countsOf(places.get(r.id) ?? []),
  }))
}

export interface Shown {
  enabled: boolean
  mayPublish: boolean
}

export async function sharedRequirementsOf(tx: OrgTx, projectId: string, shown: Shown): Promise<SharedRequirements> {
  return { ...shown, items: await requirementsJson(tx, await store.listShared(tx, projectId)) }
}

async function oneOf(tx: OrgTx, projectId: string, sharedId: string): Promise<{ row: store.ListedShared; json: SharedRequirement }> {
  const [row] = await store.listShared(tx, projectId, sharedId)
  if (!row) throw new ApiError('not_found')
  return { row, json: (await requirementsJson(tx, [row]))[0]! }
}

const differenceOf = (u: store.UseRow): SharedDifference | null => (u.differentReason === null ? null : { reason: u.differentReason, at: u.differentAt!.toISOString(), by: u.differentBy })

export async function sharedRequirementDetail(tx: OrgTx, userId: string, projectId: string, sharedId: string, shown: Shown): Promise<SharedRequirementDetail> {
  const { row, json } = await oneOf(tx, projectId, sharedId)
  // one more than an answer lists: what its last one changed is compared with it
  const versions = await store.versionsOf(tx, sharedId, LIMITS.versionsListed + 1)
  const person = await peopleOf(tx, versions.map((v) => v.publishedBy))
  const uses = await store.usesFor(tx, userId, sharedId, LIMITS.places)
  const seen = new Set(uses.map((u) => u.sourceId))
  const hidden = ((await store.placesOf(tx, [sharedId])).get(sharedId) ?? []).filter((p) => !seen.has(p.sourceId))
  return {
    ...shown,
    requirement: json,
    text: row.last.markdown,
    versions: versions.slice(0, LIMITS.versionsListed).map((v, i) => ({
      version: v.version,
      requirementId: v.id,
      title: v.title,
      note: v.note,
      publishedAt: v.publishedAt.toISOString(),
      publishedBy: person(v.publishedBy),
      changes: versions[i + 1] ? store.textChanges(versions[i + 1]!, v) : [],
    })),
    uses: uses.slice(0, LIMITS.placesListed).map((u) => {
      const state = store.stateOf(u, row)
      return {
        project: { id: u.projectId, key: u.key, name: u.name },
        documentId: u.documentId,
        specSlug: u.specSlug,
        specTitle: u.specTitle,
        anchor: u.anchor,
        title: u.title,
        version: u.version,
        state,
        changedAt: state === 'same' ? null : row.changedAt.toISOString(),
        different: differenceOf(u),
        suggested: u.suggested,
      }
    }),
    hidden: { places: hidden.length, projects: new Set(hidden.map((p) => p.projectId)).size },
  }
}

// ── the publishing side ─────────────────────────────────────────────────────

export interface SharedEnv {
  specs: SpecsContext
  suggestions: SuggestionsEnv
  /** `readLiveDocument` (tests may pass another). */
  readLiveDocument?: typeof readLiveDocument
}

function record<V extends 'specs.shared_requirement.published' | 'specs.shared_requirement.withdrawn'>(tx: OrgTx, ctx: SpecsEventContext, actor: SpecsChangeActor, verb: V, row: { id: string; projectId: string; documentId: string | null; version: number }, places: number) {
  return recordSpecsEvent(tx, ctx, {
    projectId: row.projectId,
    verb,
    objectType: 'shared_requirement',
    objectId: row.id,
    eventType: 'shared_requirements.changed',
    ...(row.documentId ? { documentId: row.documentId } : {}),
    ...eventActor(actor),
    meta: actor.meta,
    data: { project_id: row.projectId, version: row.version, places },
  } as Parameters<typeof recordSpecsEvent>[2])
}

/** The text of a requirement in its live document, and its place there; refuses one that cannot be shared. */
async function textToShare(env: SharedEnv, orgId: string, documentId: string, requirementId: string) {
  const markdown = await (env.readLiveDocument ?? readLiveDocument)(orgId, documentId, ({ doc, adapter, kind }) => adapter.toMarkdown(doc, kind))
  if (markdown === null) throw new ApiError('not_found')
  const texts = requirementTextsOf(markdown)
  const problem = texts.problem(requirementId)
  if (problem) throw notShareable(problem)
  const text = texts.text(requirementId)!
  // only one requirement of the document has this ID
  return { text, place: { anchor: text.id, anchorText: sourceAnchorsOf(markdown, 'requirements').find((a) => a.id === text.id)?.text ?? text.title } }
}

/** Publishes the text that the document has now: version 1, or the next version of one that is shared already. */
export async function publishRequirement(env: SharedEnv, actor: SpecsChangeActor, orgId: string, projectId: string, body: PublishSharedRequirementBody): Promise<SharedRequirement> {
  const run = { userId: actor.userId, name: 'specs.shared.publish' }
  const kindOf = async (tx: OrgTx) => {
    const [doc] = await tx.named('specs.shared.document')<{ kind: string }>`
      select d.kind from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
      where d.org_id = ${tx.orgId} and d.id = ${body.documentId} and d.project_id = ${projectId} and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)`
    if (!doc) throw new ApiError('not_found')
    if (doc.kind !== 'requirements') throw notShareable('not_requirements')
  }
  await env.suggestions.db.withOrg(orgId, kindOf, run)
  const { text, place } = await textToShare(env, orgId, body.documentId, body.requirementId)
  if (body.digest !== undefined && body.digest !== store.textDigest(text)) throw changedAgain()
  return env.suggestions.db.withOrg(
    orgId,
    async (tx) => {
      await kindOf(tx)
      // two people who publish the same one at once: the second one finds the version of the first
      await lockSourceDocument(tx, body.documentId)
      const there = await store.findShared(tx, body.documentId, place.anchor)
      const version = { text, note: body.note ?? null, by: actor.userId, at: atAfter(there, env.specs.now()) }
      if (!there) {
        if ((await store.countShared(tx, projectId)) >= LIMITS.perProject) throw limitReached(env.specs, 'shared_requirements', LIMITS.perProject)
        const id = await store.insertShared(tx, { projectId, documentId: body.documentId, ...place }, version)
        await record(tx, env.specs, actor, 'specs.shared_requirement.published', { id, projectId, documentId: body.documentId, version: 1 }, 0)
        return (await oneOf(tx, projectId, id)).json
      }
      if (!there.withdrawnAt && sameRequirement((await store.readVersion(tx, there.id, there.version))!, text)) throw conflict('no_change', 'The last version says the same.')
      if (there.version >= LIMITS.versions) throw limitReached(env.specs, 'shared_requirement_versions', LIMITS.versions)
      await store.addVersion(tx, there, place, version)
      const places = (await store.placesOf(tx, [there.id])).get(there.id)?.length ?? 0
      if (places > 0) await enqueueFollowUp(tx, there.id, version.at.getTime())
      await record(tx, env.specs, actor, 'specs.shared_requirement.published', { ...there, version: there.version + 1 }, places)
      return (await oneOf(tx, projectId, there.id)).json
    },
    run,
  )
}

/** Now, and in any case after the last change: each change is known by its time. */
const atAfter = (row: store.SharedRow | null, now: number) => new Date(row ? Math.max(now, row.changedAt.getTime() + 1) : now)

/** No project gets it from now on, and each place that uses it is asked whether it stays. Doing it twice is fine. */
export async function withdrawRequirement(tx: OrgTx, env: SharedEnv, actor: SpecsChangeActor, projectId: string, sharedId: string, body: WithdrawSharedRequirementBody): Promise<SharedRequirement> {
  const row = await store.readShared(tx, sharedId, 'update')
  if (!row || row.projectId !== projectId) throw new ApiError('not_found')
  if (!row.withdrawnAt) {
    const at = atAfter(row, env.specs.now())
    await store.withdrawShared(tx, sharedId, { by: actor.userId, note: body.note ?? null, at })
    const places = (await store.placesOf(tx, [sharedId])).get(sharedId)?.length ?? 0
    if (places > 0) await enqueueFollowUp(tx, sharedId, at.getTime())
    await record(tx, env.specs, actor, 'specs.shared_requirement.withdrawn', row, places)
  }
  return (await oneOf(tx, projectId, sharedId)).json
}

// ── the using side ──────────────────────────────────────────────────────────

interface UsingDocument {
  id: string
  projectId: string
  kind: string
  /** The person may write into its text. */
  mayEdit: boolean
}

/** A document that the person may suggest in, with a role on its project. */
async function usingDocument(tx: OrgTx, principal: Principal, documentId: string): Promise<UsingDocument> {
  const access = await documentActionsOf(tx, principal, documentId)
  const [doc] = await tx.named('specs.shared.using')<Omit<UsingDocument, 'mayEdit'>>`select id, project_id as "projectId", kind from spec_documents where org_id = ${tx.orgId} and id = ${documentId}`
  if (!access || !doc) throw new ApiError('not_found')
  if (!access.actions.has('specs.document.suggest')) throw new ApiError('forbidden')
  return { ...doc, mayEdit: access.actions.has('specs.document.edit') }
}

export async function availableRequirements(tx: OrgTx, principal: Principal, userId: string, documentId: string, query: string): Promise<Omit<AvailableSharedRequirements, 'enabled'>> {
  const doc = await usingDocument(tx, principal, documentId)
  if (doc.kind !== 'requirements') return { items: [], total: 0 }
  const { items, total } = await store.availableFor(tx, userId, { projectId: doc.projectId, documentId, query, limit: LIMITS.available })
  return {
    items: items.map(({ projectId, key, name, publishedAt, ...r }) => ({ ...r, project: { id: projectId, key, name }, publishedAt: publishedAt.toISOString() })),
    total,
  }
}

/** Puts a shared requirement into a document, after the last one there: into the text at once where the person may edit it, else as their suggestion. */
export async function insertRequirement(env: SharedEnv, principal: Principal, actor: SuggestionActor, orgId: string, documentId: string, body: InsertSharedRequirementBody): Promise<InsertedSharedRequirement> {
  const plan = await env.suggestions.db.withOrg(
    orgId,
    async (tx) => {
      const doc = await usingDocument(tx, principal, documentId)
      if (doc.kind !== 'requirements') throw new ApiError('validation_failed', undefined, { details: [{ path: 'params.documentId', message: 'is not a requirements document' }] })
      const project = await store.mayTake(tx, actor.userId, body.sharedId, doc.projectId)
      const shared = project && (await store.readShared(tx, body.sharedId))
      if (!project || !shared) throw new ApiError('not_found')
      if (shared.withdrawnAt) throw conflict('withdrawn', 'The requirement was withdrawn meanwhile.')
      if (shared.version !== body.version) throw changedAgain()
      const places = (await store.placesOf(tx, [shared.id])).get(shared.id)?.length ?? 0
      if (places >= LIMITS.places) throw limitReached(env.specs, 'shared_requirement_places', LIMITS.places)
      return { doc, project, shared, version: (await store.readVersion(tx, shared.id, shared.version))!, standard: await projectWritingStandard(tx, doc.projectId) }
    },
    { userId: actor.userId, name: 'specs.shared.insert' },
  )
  const { shared, version, standard } = plan
  const used = { sharedId: shared.id, version: version.version, named: { ...plan.project, requirementId: version.id, title: version.title } }
  let requirementId = ''
  // the ID and the place are known once the document is read, in the change that writes the text
  const sources: { items: Array<SuggestedSources['items'][number]>; strict: boolean } = { items: [], strict: true }
  const made = await createWrittenSuggestion(env.suggestions, actor, orgId, documentId, {
    write: (live, adapter, kind) => {
      const language = languageOfDocument(adapter.toMarkdown(live, kind), standard.language)
      const { id, level, at } = newRequirementAt(adapter.read(live, kind), standard.requirementIds, language)
      requirementId = id
      const text = placedAs(version, { id, level, language })
      sources.items = [{ anchor: id, anchorText: sourceAnchorsOf(text, 'requirements')[0]?.text ?? version.title, checked: sharedSource(used) }]
      return (tr, suggestionId) => {
        const blocks = (parseSpecMarkdown(text, kind).doc.content ?? []).map((json) => tr.doc.type.schema.nodeFromJSON(json))
        proposeBlockSuggestion(tr, { id: suggestionId, from: at, to: at, blocks })
        return true
      }
    },
    sources,
  })
  if ('skipped' in made) throw conflict('document_changed', 'The document changed meanwhile. Try again.')
  const suggestionId = made.row.id
  if (!plan.doc.mayEdit || body.asSuggestion) return { requirementId, suggestionId, accepted: false }
  try {
    await decideSuggestion(env.suggestions, actor, orgId, suggestionId, 'accept')
  } catch (err) {
    // approved meanwhile: it waits as a suggestion
    if (err instanceof ApiError && err.code === 'document_locked') return { requirementId, suggestionId, accepted: false }
    throw err
  }
  return { requirementId, suggestionId, accepted: true }
}

/** What a person says of a place of use; that the text says it already, or stays after a withdrawal, is `specs.sources.confirm`. */
export async function answerShared(env: SharedEnv, principal: Principal, actor: SuggestionActor, orgId: string, documentId: string, sourceId: string, body: AnswerSharedRequirementBody): Promise<AnsweredSharedRequirement> {
  const run = { userId: actor.userId, name: 'specs.shared.answer' }
  const { db } = env.suggestions
  /** The place with its requirement, once the person may answer of it and has seen what is there now. */
  const asked = async (tx: OrgTx) => {
    const access = await documentActionsOf(tx, principal, documentId)
    const [source] = await tx.named('specs.shared.source')<{ projectId: string; specId: string | null; anchor: string; suggestionId: string | null; author: string | null; version: number | null }>`
      select r.project_id as "projectId", d.spec_id as "specId", r.anchor, g.id as "suggestionId", g.author_user_id as author, w.suggested_version as version
      from requirement_sources r join requirement_source_shared w on w.org_id = r.org_id and w.source_id = r.id join spec_documents d on d.org_id = r.org_id and d.id = r.document_id
        left join spec_suggestions g on g.org_id = w.org_id and g.id = w.suggestion_id and g.status = 'pending'
      where r.org_id = ${tx.orgId} and r.id = ${sourceId} and r.document_id = ${documentId} and r.kind = 'shared' and r.activated_at is not null and r.removed_at is null and r.anchor_gone_at is null`
    const found = access && source ? await store.lockPlace(tx, sourceId) : null
    if (!access || !source || !found) throw new ApiError('not_found')
    if (body.answer === 'different' ? !mayConfirmSources(access) : !access.actions.has('specs.document.suggest')) throw new ApiError('forbidden')
    const { shared } = found
    const state = store.stateOf(found.place, shared)
    // the last change is the one they saw, and the place is settled about it: somebody answered while they had the question open
    if ((state === 'same' || state === 'kept') && body.changedAt !== null && new Date(body.changedAt).getTime() === shared.changedAt.getTime()) throw conflict('settled_already', 'Somebody else said meanwhile that the text stays as it is.')
    if ((body.changedAt === null ? null : new Date(body.changedAt).getTime()) !== (state === 'same' ? null : shared.changedAt.getTime())) throw changedAgain()
    const fits = body.answer === 'remove' ? shared.withdrawnAt !== null : body.answer === 'different' ? shared.withdrawnAt === null : state === 'changed' || state === 'different'
    // the reason that the other project reads already is not replaced by one of somebody who has not seen it
    if (body.answer === 'different' && state === 'different' && found.place.differentBy !== actor.userId) throw conflict('said_already', 'Somebody else said meanwhile why it is different.')
    if (!fits) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.answer', message: shared.withdrawnAt ? 'does not fit a requirement that was withdrawn' : 'does not fit how the place stands' }] })
    return { source, shared, state }
  }

  if (body.answer === 'different') {
    await db.withOrg(
      orgId,
      async (tx) => {
        const { source, shared } = await asked(tx)
        await store.setDifferent(tx, sourceId, { version: shared.version, reason: body.reason!, by: actor.userId, at: new Date(env.specs.now()) })
        await enqueueFollowUp(tx, shared.id, env.specs.now())
        await recordSpecsEvent(tx, env.specs, {
          projectId: source.projectId,
          verb: 'specs.source.different',
          objectType: 'requirement_source',
          objectId: sourceId,
          documentId,
          ...(source.specId ? { specId: source.specId } : {}),
          ...eventActor(actor),
          meta: actor.meta,
          data: { project_id: source.projectId, document_id: documentId, kind: 'shared', proposed: false },
        })
      },
      run,
    )
    return { sourceId, state: 'different', suggestionId: null }
  }

  const { source, state } = await db.withOrg(orgId, asked, run)
  if (body.answer === 'suggest') {
    const made = await suggestText(env.suggestions, orgId, sourceId, actor)
    if ('waits' in made) return { sourceId, state, suggestionId: made.waits }
    if ('settled' in made) return { sourceId, state: 'same', suggestionId: null }
    throw made.none === 'in_the_way' ? conflict('suggestion_in_the_way', 'Another suggestion changes the same words. Decide on that one first.') : changedAgain()
  }
  // the suggestion that takes the requirement out waits already
  if (source.suggestionId && source.version === null) return { sourceId, state, suggestionId: source.suggestionId }
  if (source.suggestionId) await takeBack(env.suggestions, orgId, { id: source.suggestionId, author: source.author })
  const made = await createWrittenSuggestion(env.suggestions, actor, orgId, documentId, { write: () => (tr, id, kind) => writeRequirement(tr, id, kind, source.anchor, null) })
  if ('skipped' in made) throw made.skipped === 'changed' ? changedAgain() : conflict('suggestion_in_the_way', 'Another suggestion changes the same words. Decide on that one first.')
  await db.withOrg(
    orgId,
    (tx) => tx.named('specs.shared.removal')`update requirement_source_shared set suggested_version = null, suggestion_id = ${made.row.id} where org_id = ${tx.orgId} and source_id = ${sourceId}`,
    run,
  )
  return { sourceId, state, suggestionId: made.row.id }
}

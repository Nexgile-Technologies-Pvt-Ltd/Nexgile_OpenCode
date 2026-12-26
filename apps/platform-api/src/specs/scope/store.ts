/**
 * What people say about the requirements of a project (SCP-11): importance, value, effort, who said so and what each needs;
 * the days there are; and taking the proposed cut, or taking it back.
 *
 * - **Two people at once lose nothing.** A change names only what it changes, with what stood there when the person looked:
 *   one that sorts and one that estimates the same requirement both get through, and of two that sort it the second hears
 *   409 `stale_revision`. Changes of one project run one after another, and each holds its documents' rows, so that no
 *   requirement moves in its text meanwhile.
 * - **A cut is a person's.** It is worked out again here and taken only when it is the one the person saw (`digest`). What
 *   it moved keeps the importance from before (`cut_from`) until somebody sorts it by hand.
 *
 * Every change writes one `specs.scope.*` event with ids, importances and counts, never a title or who said so.
 */
import type { OrgTx } from '@nexgile/db'
import {
  SCOPE_FIELDS,
  SCOPE_LIMITS,
  type ScopeBoard,
  type ScopeCutBody,
  type ScopeEffort,
  type ScopeFields,
  type ScopeImportance,
  type ScopeOf,
  type ScopeRequirement,
  type ScopeSettings,
  type SetScopeSettingsBody,
  type SetScopeBody,
  type SetScopePlanBody,
} from '@nexgile/platform-client'
import { sameAnchorWords } from '@nexgile/spec-model/source-anchors'
import { needsLoop, scopeMoves } from '@nexgile/spec-model/scope'
import { parseStableRequirementId } from '@nexgile/spec-model'
import type { RequirementPlaces } from '@nexgile/spec-model/source-coverage'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { requireUnchanged } from '../../http/unchanged.ts'
import { enforceText } from '../../knowledge/personal-data/texts.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { uuids } from '../demands/store.ts'
import { requirementsOf } from '../source-coverage.ts'
import { touchProject, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { keyOf, readBoard, readPlan, readRequirements, readScopeSettings, scopeSettingsOf, scopeTarget, titleOf, type ScopeDocument, type ScopeTarget } from './board.ts'
import { scopeRows, type ScopeRow } from './rows.ts'

const L = SCOPE_LIMITS

/** Changes of one project's scope, one after another: what a requirement needs is checked against all of them. */
export const lockScope = (tx: OrgTx, projectId: string) => tx.named('specs.scope.lock')`select pg_advisory_xact_lock(hashtextextended(${`requirement_scope:${projectId}`}, 0))`

export const lockDocuments = (tx: OrgTx, ids: readonly string[]) => tx.named('specs.scope.lock_documents')`
  select 1 from spec_documents where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[]) order by id for no key update`

const stale = (message: string, details: Record<string, unknown>) => new ApiError('stale_revision', message, { details })

type Place = { documentId: string; anchor: string; title: string }
export interface FoundPlace {
  document: ScopeDocument
  requirement: RequirementPlaces
}

/** The requirement a page showed: with the same words, whatever its number is by now, or with the same stable ID. */
export function findRequirement(place: Place, requirements: readonly RequirementPlaces[]): RequirementPlaces | null {
  const own = requirements.find((r) => r.id === place.anchor)
  // a caller that shows no title means the ID as it is written now
  if (place.title === '') return own ?? null
  const isSame = (r: RequirementPlaces) => titleOf(r.title) === place.title || sameAnchorWords(r.title, place.title)
  if (own && (isSame(own) || parseStableRequirementId(own.id))) return own
  const same = requirements.filter(isSame)
  return same.length === 1 ? same[0]! : null
}

/** The requirements that are named, with their documents locked: 422 for a document that is none of the project's, 409 for a requirement that is not there. */
async function findPlaces(tx: OrgTx, projectId: string, places: readonly Place[]): Promise<FoundPlace[]> {
  const ids = [...new Set(places.map((p) => p.documentId))]
  await lockDocuments(tx, ids)
  const documents = await tx.named('specs.scope.documents')<ScopeDocument>`
    select d.id, d.revision::float8 as revision, s.id as "specId", s.slug as "specSlug", s.title as "specTitle"
    from spec_documents d join specs s on s.org_id = d.org_id and s.id = d.spec_id and s.deleted_at is null
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.id = any(${uuids(ids)}::uuid[]) and d.kind = 'requirements' and d.deleted_at is null`
  const requirements = await requirementsOf(tx, documents)
  return places.map((place) => {
    const document = documents.find((d) => d.id === place.documentId)
    if (!document) throw new ApiError('validation_failed', 'The project has no such requirements document.', { details: [{ path: 'documentId', code: 'custom', message: 'is not a requirements document of the project' }] })
    const requirement = findRequirement(place, requirements.get(document.id) ?? [])
    if (!requirement) throw stale('The requirement is not there any more, or its text is not saved yet: look again in a moment.', { reason: 'requirement_gone', anchor: place.anchor })
    return { document, requirement }
  })
}

const same = (a: unknown, b: unknown) => Bun.deepEquals(a ?? null, b ?? null)

/** The row of a place; a new one, with nothing said yet, where there is none. */
async function rowOf(tx: OrgTx, actor: SpecsChangeActor, projectId: string, { document, requirement }: FoundPlace, rows: readonly ScopeRow[], at: Date): Promise<ScopeRow> {
  const row = rows.find((r) => r.documentId === document.id && r.anchor === requirement.id)
  if (row) return row
  const id = Bun.randomUUIDv7()
  await tx.named('specs.scope.insert')`
    insert into requirement_scope (id, org_id, project_id, document_id, anchor, anchor_text, decided_by, decided_at, created_at)
    values (${id}, ${tx.orgId}, ${projectId}, ${document.id}, ${requirement.id}, ${requirement.title}, ${actor.userId}, ${at}, ${at})`
  return { id, documentId: document.id, anchor: requirement.id, text: requirement.title, importance: null, value: null, effort: null, saidBy: null, cutFrom: null, decidedByName: null, decidedAt: at }
}

/** Everything one requirement of the project needs, by row; what is gone from its text is left out. */
async function allNeeds(tx: OrgTx, projectId: string): Promise<Map<string, string[]>> {
  const rows = await tx.named('specs.scope.all_needs')<{ of: string; needs: string[] }>`
    select n.requirement_id as of, array_agg(n.needs_id) as needs
    from requirement_needs n join requirement_scope a on a.org_id = n.org_id and a.id = n.requirement_id
    where n.org_id = ${tx.orgId} and a.project_id = ${projectId} group by n.requirement_id`
  return new Map(rows.map((r) => [r.of, r.needs]))
}

/** 422 `scope_need_invalid` when one of `wanted` is the requirement itself, or needs it already. */
async function addNeeds(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, row: ScopeRow, wanted: readonly ScopeRow[], at: Date): Promise<number> {
  const needs = await allNeeds(tx, projectId)
  const own = new Set(needs.get(row.id) ?? [])
  const added = [...new Map(wanted.map((w) => [w.id, w])).values()].filter((w) => !own.has(w.id))
  for (const w of added) {
    if (w.id === row.id) throw new ApiError('scope_need_invalid', 'A requirement cannot need itself.', { details: { reason: 'itself' } })
    if (needsLoop(needs, row.id, w.id)) throw new ApiError('scope_need_invalid', 'The other requirement needs this one already, directly or through others.', { details: { reason: 'loop', anchor: w.anchor } })
  }
  if (own.size + added.length > L.needs) {
    const [limit, max] = ['needs_per_requirement' as const, L.needs]
    ctx.onLimit?.(limit)
    throw new ApiError('limit_reached', `The limit ${limit} (${max}) is reached.`, { details: { limit, max } })
  }
  if (added.length > 0) {
    await tx.named('specs.scope.add_needs')`
      insert into requirement_needs (org_id, requirement_id, needs_id, created_by, created_at)
      select ${tx.orgId}, ${row.id}, unnest(${uuids(added.map((w) => w.id))}::uuid[]), ${actor.userId}, ${at}`
  }
  return added.length
}

async function removeNeeds(tx: OrgTx, row: ScopeRow, unwanted: readonly string[]): Promise<number> {
  if (unwanted.length === 0) return 0
  const gone = await tx.named('specs.scope.remove_needs')<{ id: string }>`
    delete from requirement_needs where org_id = ${tx.orgId} and requirement_id = ${row.id} and needs_id = any(${uuids(unwanted)}::uuid[]) returning needs_id as id`
  return gone.length
}

const effortColumns = (effort: ScopeEffort | null) => ({ size: effort && 'size' in effort ? effort.size : null, days: effort && 'days' in effort ? effort.days : null })

type ParsedSet = z.output<typeof SetScopeBody>

/** One requirement, as a person sorts, values or estimates it, says who said so, or what it needs. */
export async function setRequirement(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, body: ParsedSet): Promise<ScopeRequirement> {
  await lockScope(tx, projectId)
  const [own, ...others] = await findPlaces(tx, projectId, [body, ...body.addNeeds])
  const at = new Date(ctx.now())
  const rows = await scopeRows(tx, [own!, ...others].map((p) => p.document.id))
  const before = rows.find((r) => r.documentId === own!.document.id && r.anchor === own!.requirement.id)

  const set: ScopeFields = { ...body.set }
  if (set.saidBy) set.saidBy = await enforceText(tx, set.saidBy, L.saidByChars)
  const fields = SCOPE_FIELDS.filter((f) => set[f] !== undefined && !same(set[f], before?.[f]))
  for (const field of fields) {
    if (!same(body.was[field], before?.[field])) throw stale('Somebody else changed this requirement meanwhile: look at it again.', { reason: 'changed', field })
  }
  const row = fields.length > 0 || others.length > 0 || body.removeNeeds.length > 0 ? await rowOf(tx, actor, projectId, own!, rows, at) : null
  if (row && fields.length > 0) {
    const next = { importance: row.importance, value: row.value, effort: row.effort, saidBy: row.saidBy, ...set }
    const effort = effortColumns(next.effort)
    await tx.named('specs.scope.set')`
      update requirement_scope set importance = ${next.importance}, value = ${next.value}, effort_size = ${effort.size}, effort_days = ${effort.days}, said_by = ${next.saidBy},
        cut_from = case when ${fields.includes('importance')}::boolean then null else cut_from end, decided_by = ${actor.userId}, decided_at = ${at}
      where org_id = ${tx.orgId} and id = ${row.id}`
  }
  let needs = 0
  if (row) {
    const wanted: ScopeRow[] = []
    for (const other of others) {
      // one named twice, or the requirement itself: one row
      const known = [row, ...wanted, ...rows]
      wanted.push(await rowOf(tx, actor, projectId, other, known, at))
    }
    const unwanted = new Set(body.removeNeeds.map((p) => keyOf(p.documentId, p.anchor)))
    // what is no longer needed is named by where it stands now; its text may be gone, so it is looked for among the needs alone
    const current = unwanted.size > 0 ? await tx.named('specs.scope.own_needs')<{ id: string; documentId: string; anchor: string }>`
      select t.id, t.document_id as "documentId", t.anchor from requirement_needs n join requirement_scope t on t.org_id = n.org_id and t.id = n.needs_id
      where n.org_id = ${tx.orgId} and n.requirement_id = ${row.id}` : []
    needs += await removeNeeds(tx, row, current.filter((n) => unwanted.has(keyOf(n.documentId, n.anchor))).map((n) => n.id))
    needs += await addNeeds(tx, ctx, actor, projectId, row, wanted, at)
  }
  if (fields.length > 0 || needs > 0) {
    await recordSpecsEvent(tx, ctx, {
      projectId,
      verb: 'specs.scope.changed',
      objectType: 'spec_document',
      objectId: own!.document.id,
      specId: own!.document.specId,
      documentId: own!.document.id,
      eventType: 'scope.changed',
      ...eventActor(actor),
      meta: actor.meta,
      data: {
        project_id: projectId,
        fields: [...fields, ...(needs > 0 ? (['needs'] as const) : [])],
        ...(fields.includes('importance') ? { from: before?.importance ?? 'unsorted', to: set.importance ?? 'unsorted' } : {}),
      },
    })
    await touchProject(tx, projectId, at)
  }
  const { requirements } = await readRequirements(tx, [own!.document], await readScopeSettings(tx, projectId))
  return requirements.find((r) => r.anchor === own!.requirement.id)!
}

/**
 * SCP-14: these requirements of locked documents become "not now", because the goal they served is gone; what each was
 * before, by its key.
 */
export async function leaveOut(tx: OrgTx, actor: SpecsChangeActor, projectId: string, places: readonly FoundPlace[], at: Date): Promise<Map<string, ScopeImportance | 'unsorted'>> {
  const rows = await scopeRows(tx, places.map((p) => p.document.id))
  const before = new Map<string, ScopeImportance | 'unsorted'>()
  const ids: string[] = []
  for (const place of places) {
    const key = keyOf(place.document.id, place.requirement.id)
    if (before.has(key)) continue
    const row = await rowOf(tx, actor, projectId, place, rows, at)
    before.set(key, row.importance ?? 'unsorted')
    ids.push(row.id)
  }
  await setImportance(tx, actor, ids.map((id) => ({ id, importance: 'not_now' })), at)
  return before
}

/** Takes `leaveOut` back, where nobody sorted the requirement since. */
export async function takeBackIn(tx: OrgTx, actor: SpecsChangeActor, places: ReadonlyArray<{ documentId: string; anchor: string; importance: ScopeImportance | 'unsorted' }>, at: Date): Promise<void> {
  const rows = new Map((await scopeRows(tx, places.map((p) => p.documentId))).filter((r) => r.importance === 'not_now').map((r) => [keyOf(r.documentId, r.anchor), r.id]))
  await setImportance(tx, actor, places.flatMap((p) => {
    const id = rows.get(keyOf(p.documentId, p.anchor))
    return id ? [{ id, importance: p.importance === 'unsorted' ? null : p.importance }] : []
  }), at)
}

async function setImportance(tx: OrgTx, actor: SpecsChangeActor, rows: ReadonlyArray<{ id: string; importance: ScopeImportance | null }>, at: Date): Promise<void> {
  if (rows.length === 0) return
  await tx.named('specs.scope.set_importance')`
    update requirement_scope s set importance = c.importance, cut_from = null, decided_by = ${actor.userId}, decided_at = ${at}
    from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v') as c(id uuid, importance text) where s.org_id = ${tx.orgId} and s.id = c.id`
}

const ofData = (target: Pick<ScopeTarget, 'type' | 'id'>) => (target.type === 'spec' ? { spec_id: target.id } : { release_id: target.id })
const eventOf = (projectId: string, target: Pick<ScopeTarget, 'type' | 'id'>) => ({ objectType: 'spec_project', objectId: projectId, ...(target.type === 'spec' ? { specId: target.id } : {}) })

/** The days there are for a spec or a release, and a spec's date. */
export async function setPlan(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, body: SetScopePlanBody): Promise<ScopeBoard> {
  await lockScope(tx, projectId)
  const target = await scopeTarget(tx, projectId, body.of)
  const before = await readPlan(tx, target)
  // a release has its own date
  const wanted = target.type === 'release' ? { ...body.plan, until: before.until } : body.plan
  const fields = (['capacityDays', 'until'] as const).filter((f) => wanted[f] !== before[f])
  for (const field of fields) if (body.was[field] !== before[field]) throw stale('Somebody else changed the days or the date meanwhile: look at them again.', { reason: 'changed', field })
  if (fields.length > 0) {
    const at = new Date(ctx.now())
    const until = target.type === 'spec' ? wanted.until : null
    const changed = await tx.named('specs.scope.update_plan')<{ id: string }>`
      update scope_plans set capacity_days = ${wanted.capacityDays}, until_date = ${until}::date, updated_by = ${actor.userId}, updated_at = ${at}
      where org_id = ${tx.orgId} and ${target.type === 'spec' ? tx.fragment`spec_id = ${target.id}` : tx.fragment`release_id = ${target.id}`} returning id`
    if (changed.length === 0) {
      await tx.named('specs.scope.insert_plan')`
        insert into scope_plans (id, org_id, project_id, spec_id, release_id, capacity_days, until_date, updated_by, created_at, updated_at)
        values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${projectId}, ${target.type === 'spec' ? target.id : null}::uuid, ${target.type === 'release' ? target.id : null}::uuid,
          ${wanted.capacityDays}, ${until}::date, ${actor.userId}, ${at}, ${at})`
    }
    await recordSpecsEvent(tx, ctx, {
      projectId,
      verb: 'specs.scope.plan_set',
      ...eventOf(projectId, target),
      eventType: 'scope.changed',
      ...eventActor(actor),
      meta: actor.meta,
      data: { project_id: projectId, ...ofData(target), ...(wanted.capacityDays !== null ? { capacity_days: wanted.capacityDays } : {}), ...(wanted.until ? { until: wanted.until } : {}) },
    })
    await touchProject(tx, projectId, at)
  }
  return (await readBoard(tx, projectId, target, true)).board
}

/** Takes the cut the person saw, or takes the last ones back. */
export async function cutScope(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, body: ScopeCutBody): Promise<ScopeBoard> {
  await lockScope(tx, projectId)
  const first = await scopeTarget(tx, projectId, body.of)
  await lockDocuments(tx, first.documents.map((d) => d.id))
  // again, now that no text moves any more
  const target = await scopeTarget(tx, projectId, body.of)
  const at = new Date(ctx.now())
  if (body.action === 'undo') {
    const restored = await tx.named('specs.scope.undo_cut')<{ id: string }>`
      update requirement_scope set importance = nullif(cut_from, 'unsorted'), cut_from = null, decided_by = ${actor.userId}, decided_at = ${at}
      where org_id = ${tx.orgId} and document_id = any(${uuids(target.documents.map((d) => d.id))}::uuid[]) and cut_from is not null and anchor_gone_at is null returning id`
    if (restored.length > 0) await cutEvent(tx, ctx, actor, projectId, target, 'specs.scope.cut_undone', { restored: restored.length }, at)
    return (await readBoard(tx, projectId, target, true)).board
  }
  const { board, items, cut, rows } = await readBoard(tx, projectId, target, true)
  if (board.digest !== body.digest) throw stale('Something changed since you looked, so another cut fits now: look at it again.', { reason: 'changed' })
  if (board.plan.capacityDays === null) throw new ApiError('validation_failed', 'Say first how many days there are.', { details: [{ path: 'of', code: 'custom', message: 'has no capacity yet' }] })
  const moves = scopeMoves(items, cut, body.takeAlso)
  if (moves.length > 0) {
    await tx.named('specs.scope.take_cut')`
      update requirement_scope s set importance = m.importance, cut_from = nullif(coalesce(s.cut_from, s.importance, 'unsorted'), m.importance), decided_by = ${actor.userId}, decided_at = ${at}
      from jsonb_to_recordset((${{ v: moves.map((m) => ({ id: rows.get(m.key)!.id, importance: m.to })) }}::jsonb) -> 'v') as m(id uuid, importance text)
      where s.org_id = ${tx.orgId} and s.id = m.id`
    const out = moves.filter((m) => m.to === 'not_now').length
    await cutEvent(tx, ctx, actor, projectId, target, 'specs.scope.cut_taken', { left_out: out, returned: moves.length - out, capacity_days: board.plan.capacityDays }, at)
  }
  return (await readBoard(tx, projectId, target, true)).board
}

async function cutEvent<V extends 'specs.scope.cut_taken' | 'specs.scope.cut_undone'>(
  tx: OrgTx,
  ctx: SpecsContext,
  actor: SpecsChangeActor,
  projectId: string,
  target: ScopeTarget,
  verb: V,
  counts: V extends 'specs.scope.cut_taken' ? { left_out: number; returned: number; capacity_days: number } : { restored: number },
  at: Date,
): Promise<void> {
  const data = { project_id: projectId, ...ofData(target), ...counts }
  await recordSpecsEvent(tx, ctx, { projectId, verb, ...eventOf(projectId, target), eventType: 'scope.changed', ...eventActor(actor), meta: actor.meta, data } as Parameters<typeof recordSpecsEvent>[2])
  await touchProject(tx, projectId, at)
}

/** The days a size stands for in the project, and the share of "must" its boards warn at. */
export async function setSettings(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, { expected, ...settings }: SetScopeSettingsBody): Promise<ScopeSettings> {
  const [row] = await tx.named('specs.scope.settings_lock')<{ settings: unknown }>`
    select scope_settings as settings from spec_projects where org_id = ${tx.orgId} and id = ${projectId} and archived_at is null for no key update`
  if (!row) throw new ApiError('not_found')
  const before = scopeSettingsOf(row.settings)
  requireUnchanged(expected, before)
  if (same(before, settings)) return settings
  await tx.named('specs.scope.settings_set')`update spec_projects set scope_settings = ${settings}::jsonb where org_id = ${tx.orgId} and id = ${projectId}`
  await recordSpecsEvent(tx, ctx, {
    projectId,
    verb: 'specs.scope.settings_changed',
    objectType: 'spec_project',
    objectId: projectId,
    eventType: 'scope.changed',
    ...eventActor(actor),
    meta: actor.meta,
    data: { project_id: projectId, small_days: settings.days.S, medium_days: settings.days.M, large_days: settings.days.L, must_share: settings.mustShare },
  })
  await touchProject(tx, projectId, new Date(ctx.now()))
  return settings
}

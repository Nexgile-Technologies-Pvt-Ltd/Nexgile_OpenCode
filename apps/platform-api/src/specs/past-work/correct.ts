/**
 * PAS-2: what a person puts right in the past work before it is taken over: names, phases and features, two items that are one, one that is
 * two, and what they want nowhere (docs/specs/work-items.md#the-work-that-is-already-done).
 *
 * - Who corrects says which version they saw. One that somebody else changed since is refused with its name, and nothing is changed.
 * - Only what the person sees is corrected (BRN-4), and only while nothing is read: the reading would change what they look at.
 * - What a person corrected stays: no later reading joins, renames or moves it. What came of new work for it is an item of its own.
 * - What is a work item already is changed there, as any other one.
 */
import type { OrgTx } from '@nexgile/db'
import { PAST_WORK_LIMITS, statusNameKey, type CorrectPastWorkBody, type PastWorkRefusal } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { liveFeatures } from '../feature-tree.ts'
import { uuidArray } from '../work-items/rules.ts'
import { said } from './events.ts'
import { SEEN_ITEMS, WORK_OF } from './reads.ts'
import { datesFromSources, datesOfPhases, moveSources, type PastWorkRow, type Visible } from './store.ts'

const L = PAST_WORK_LIMITS
export const refused = (reason: PastWorkRefusal, message: string, details: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...details } })
const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })
export const isWorking = (p: Pick<PastWorkRow, 'state'>) => p.state === 'collecting' || p.state === 'reading' || p.state === 'phases'

interface Seen {
  id: string
  version: number
}
interface ItemSeen extends Seen {
  title: string
  phaseId: string | null
  featureId: string | null
  featureName: string | null
  workItemId: string | null
}
interface PhaseSeen extends Seen {
  name: string
  madePhaseId: string | null
}

/** Names that a refusal says, at most. */
const NAMES = 5
const changedSince = (names: readonly string[]) => refused('changed', 'Somebody else changed this since you read it. Nothing was changed.', { names: names.slice(0, NAMES) })

/** The items in the order they were named, as they are now: 404 for one that the person does not see, 409 for one that is not as they saw it. */
async function itemsAsSeen(tx: OrgTx, past: PastWorkRow, visible: Visible, seen: readonly Seen[]): Promise<ItemSeen[]> {
  const rows = await tx.named('specs.past_work.items_seen')<ItemSeen>`
    select v.id, v.version, coalesce(w.title, v.title) as title, v.phase_id as "phaseId", v.feature_id as "featureId", v.feature_name as "featureName", v.work_item_id as "workItemId"
    from ${SEEN_ITEMS(tx, past.id, visible)} v ${WORK_OF(tx)} where v.id = any(${uuidArray(seen.map((s) => s.id))}::uuid[])`
  const byId = new Map(rows.map((r) => [r.id, r]))
  // one that somebody joined with another since is not there any more: its title is not known here
  const gone = seen.filter((s) => !byId.has(s.id)).length
  if (gone > 0) throw gone === seen.length && seen.length === 1 ? new ApiError('not_found') : changedSince([])
  const items = seen.map((s) => byId.get(s.id)!)
  const stale = items.filter((item, n) => item.version !== seen[n]!.version)
  if (stale.length > 0) throw changedSince(stale.map((i) => i.title))
  const taken = items.filter((i) => i.workItemId !== null)
  if (taken.length > 0) throw refused('taken_over', 'This is a work item already: change it there.', { names: taken.slice(0, NAMES).map((i) => i.title) })
  return items
}

/** A phase of the reading in which the person sees an item. */
async function phaseThere(tx: OrgTx, past: PastWorkRow, visible: Visible, id: string): Promise<PhaseSeen> {
  const [row] = await tx.named('specs.past_work.phase_seen')<PhaseSeen>`
    select p.id, p.version, p.name, p.made_phase_id as "madePhaseId" from past_work_phases p where p.org_id = ${tx.orgId} and p.past_work_id = ${past.id} and p.id = ${id}
      and exists (select 1 from ${SEEN_ITEMS(tx, past.id, visible)} v where v.phase_id = p.id)`
  if (!row) throw new ApiError('not_found')
  return row
}
async function phaseAsSeen(tx: OrgTx, past: PastWorkRow, visible: Visible, seen: Seen): Promise<PhaseSeen> {
  const phase = await phaseThere(tx, past, visible, seen.id)
  if (phase.version !== seen.version) throw changedSince([phase.name])
  return phase
}
const requireProposed = (phase: PhaseSeen) => {
  if (phase.madePhaseId !== null) throw refused('taken_over', 'This is a phase of the project already: change it there.', { names: [phase.name] })
}
async function requireFreeName(tx: OrgTx, past: PastWorkRow, name: string, except: string | null): Promise<void> {
  const rows = await tx.named('specs.past_work.phase_names')<{ name: string }>`
    select name from past_work_phases where org_id = ${tx.orgId} and past_work_id = ${past.id} and id is distinct from ${except}::uuid`
  // two that nobody can tell apart are one
  if (rows.some((r) => statusNameKey(r.name) === statusNameKey(name))) throw refused('name_taken', 'There is a phase with this name.', { names: [name] })
}

/** What a person changed is as they want it: no reading touches it again. */
const CORRECTED = (tx: OrgTx, at: Date) => tx.fragment`corrected_at = ${at}, version = version + 1`

const ids = (of: readonly { id: string }[]) => uuidArray(of.map((o) => o.id))

async function moveTo(tx: OrgTx, items: readonly ItemSeen[], phaseId: string, at: Date): Promise<void> {
  await tx.named('specs.past_work.items_move')`update past_work_items set phase_id = ${phaseId}, gathered = true, ${CORRECTED(tx, at)} where org_id = ${tx.orgId} and id = any(${ids(items)}::uuid[])`
}

/** A phase that has nothing in it any more, not even something that was taken out, is no phase. One that was made of it keeps its own life. */
async function dropEmptyPhases(tx: OrgTx, pastWorkId: string): Promise<void> {
  await tx.named('specs.past_work.phases_empty')`
    delete from past_work_phases p where p.org_id = ${tx.orgId} and p.past_work_id = ${pastWorkId} and p.made_phase_id is null
      and not exists (select 1 from past_work_items i where i.org_id = p.org_id and i.phase_id = p.id)`
}

/** Makes one correction, or none of it. */
export async function correctPastWork(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, past: PastWorkRow, visible: Visible, body: CorrectPastWorkBody): Promise<void> {
  if (isWorking(past)) throw refused('reading_state', 'The history of the code is being read. Stop it first, or wait until it is done.', { state: past.state })
  const at = new Date(ctx.now())
  const asSeen = (seen: readonly Seen[]) => itemsAsSeen(tx, past, visible, seen)
  let items = 0
  let phases = 0
  switch (body.change) {
    case 'rename': {
      const [item] = await asSeen([body.item])
      await tx.named('specs.past_work.item_rename')`update past_work_items set title = ${body.title}, gathered = true, ${CORRECTED(tx, at)} where org_id = ${tx.orgId} and id = ${item!.id}`
      items = 1
      break
    }
    case 'join': {
      const all = await asSeen(body.items)
      const [first, ...rest] = all as [ItemSeen, ...ItemSeen[]]
      const feature = all.find((i) => i.featureName !== null)
      const phaseId = all.find((i) => i.phaseId !== null)?.phaseId ?? null
      await moveSources(tx, rest.map((i) => ({ from: i.id, to: first.id })))
      await tx.named('specs.past_work.items_join')`
        update past_work_items set title = ${body.title ?? first.title}, phase_id = ${phaseId}::uuid, feature_id = ${feature?.featureId ?? null}::uuid, feature_name = ${feature?.featureName ?? null}, gathered = true, ${CORRECTED(tx, at)}
        where org_id = ${tx.orgId} and id = ${first.id}`
      await datesFromSources(tx, [first.id])
      items = all.length
      break
    }
    case 'divide': {
      const [item] = await asSeen([body.item])
      const chosen = [...new Set(body.sources)]
      const [there] = await tx.named('specs.past_work.sources_chosen')<{ all: number; chosen: number }>`
        select count(*)::int as all, count(*) filter (where id = any(${uuidArray(chosen)}::uuid[]))::int as chosen from past_work_sources where org_id = ${tx.orgId} and item_id = ${item!.id}`
      if (there!.chosen !== chosen.length) throw invalid('body.sources', 'must be sources of this item')
      if (there!.chosen === there!.all) throw refused('one_left', 'At least one source has to stay with this item.')
      const id = Bun.randomUUIDv7()
      await tx.named('specs.past_work.item_divide')`
        insert into past_work_items (id, org_id, project_id, past_work_id, phase_id, title, feature_id, feature_name, from_at, to_at, gathered, corrected_at, taken_out_at, taken_over_at, created_at)
        select ${id}, org_id, project_id, past_work_id, phase_id, ${body.title}, feature_id, feature_name, from_at, to_at, true, ${at}, taken_out_at, taken_over_at, ${at} from past_work_items where org_id = ${tx.orgId} and id = ${item!.id}`
      await tx.named('specs.past_work.sources_divide')`update past_work_sources set item_id = ${id} where org_id = ${tx.orgId} and item_id = ${item!.id} and id = any(${uuidArray(chosen)}::uuid[])`
      await tx.named('specs.past_work.item_divided')`update past_work_items set gathered = true, ${CORRECTED(tx, at)} where org_id = ${tx.orgId} and id = ${item!.id}`
      await datesFromSources(tx, [item!.id, id])
      items = 2
      break
    }
    case 'move': {
      const all = await asSeen(body.items)
      await moveTo(tx, all, (await phaseThere(tx, past, visible, body.phase)).id, at)
      items = all.length
      break
    }
    case 'feature': {
      const all = await asSeen(body.items)
      const live = body.feature === null ? [] : await liveFeatures(tx, past.projectId)
      const { feature } = body
      const known = feature === null ? undefined : live.find((f) => ('id' in feature ? f.id === feature.id : f.title.toLowerCase() === feature.name.toLowerCase()))
      if (feature !== null && 'id' in feature && !known) throw invalid('body.feature.id', 'must be a feature of this project')
      const name = known?.title ?? (feature !== null && 'name' in feature ? feature.name : null)
      await tx.named('specs.past_work.items_feature')`
        update past_work_items set feature_id = ${known?.id ?? null}::uuid, feature_name = left(${name}, 400), gathered = true, ${CORRECTED(tx, at)} where org_id = ${tx.orgId} and id = any(${ids(all)}::uuid[])`
      items = all.length
      break
    }
    case 'take_out':
    case 'put_back': {
      const all = await asSeen(body.items)
      // the work item that was made of it may have been deleted: put back, it is taken over again with the others
      await tx.named('specs.past_work.items_out')`
        update past_work_items set taken_out_at = ${body.change === 'take_out' ? at : null}::timestamptz, taken_over_at = null, gathered = true, ${CORRECTED(tx, at)} where org_id = ${tx.orgId} and id = any(${ids(all)}::uuid[])`
      items = all.length
      break
    }
    case 'rename_phase': {
      const phase = await phaseAsSeen(tx, past, visible, body.phase)
      requireProposed(phase)
      await requireFreeName(tx, past, body.name, phase.id)
      await tx.named('specs.past_work.phase_rename')`update past_work_phases set name = ${body.name}, ${CORRECTED(tx, at)} where org_id = ${tx.orgId} and id = ${phase.id}`
      phases = 1
      break
    }
    case 'join_phases': {
      if (body.phase.id === body.with.id) throw invalid('body.with.id', 'must be another phase')
      const into = await phaseAsSeen(tx, past, visible, body.phase)
      const from = await phaseAsSeen(tx, past, visible, body.with)
      requireProposed(from)
      // its items stay as they are, so a person who has one of them open can go on
      await tx.named('specs.past_work.phase_items_move')`update past_work_items set phase_id = ${into.id} where org_id = ${tx.orgId} and phase_id = ${from.id}`
      await tx.named('specs.past_work.phase_joined')`update past_work_phases set ${CORRECTED(tx, at)} where org_id = ${tx.orgId} and id = ${into.id}`
      phases = 2
      break
    }
    case 'new_phase': {
      const all = await asSeen(body.items)
      await requireFreeName(tx, past, body.name, null)
      const id = Bun.randomUUIDv7()
      await tx.named('specs.past_work.phase_new')`
        insert into past_work_phases (id, org_id, project_id, past_work_id, name, from_at, to_at, corrected_at, created_at) values (${id}, ${tx.orgId}, ${past.projectId}, ${past.id}, ${body.name}, ${at}, ${at}, ${at}, ${at})`
      await moveTo(tx, all, id, at)
      phases = 1
      items = all.length
      break
    }
    default:
      body satisfies never
  }
  await dropEmptyPhases(tx, past.id)
  await datesOfPhases(tx, past.id)
  if (body.change === 'new_phase') {
    const [count] = await tx.named('specs.past_work.phases_count')<{ n: number }>`select count(*)::int as n from past_work_phases where org_id = ${tx.orgId} and past_work_id = ${past.id}`
    if (count!.n > L.phasesMost) throw new ApiError('limit_reached', `The limit past_work_phases (${L.phasesMost}) is reached.`, { details: { limit: 'past_work_phases', max: L.phasesMost } })
  }
  await said(tx, ctx, actor, past, 'corrected', { ...(items > 0 ? { items } : {}), ...(phases > 0 ? { phases } : {}) })
}


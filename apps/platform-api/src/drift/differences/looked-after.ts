/**
 * DFT-5: who looks after a page, "Looks after this" (docs/specs/drift-checks.md, "Who is asked").
 *
 * An editor chooses a person for a spec, a feature or a design page: the entry of `handover_things` that passing something on writes too
 * (SGN-9), so there is one answer to who looks after a spec. Without one it is the last person who agreed to the page, else who made it,
 * else whom the drift settings name. The differences of the page that nobody gave to a person follow each change.
 */
import type { OrgTx } from '@nexgile/db'
import type { LookedAfter } from '@nexgile/platform-client'
import type { z } from 'zod'
import { dropEntries, putEntries } from '../../handover/store.ts'
import { ApiError } from '../../http/errors.ts'
import { eventActor, recordSpecsEvent } from '../../specs/activity.ts'
import type { SpecsActor } from '../../specs/authz.ts'
import type { SpecsChangeActor } from '../../specs/store.ts'
import { readDriftSettings, responsibleOf } from '../settings.ts'
import type { DifferencesEnv } from './env.ts'
import { lookAgain } from './people.ts'
import { askToTell } from './queue.ts'
import { actionsOf, decidersOf, refuseUnlessMayDecide } from './rights.ts'
import { lockDifferences, readRows } from './store.ts'
import { approversOf, keepersOf } from './who.ts'

interface Page {
  id: string
  projectId: string
  specId: string | null
  of: 'spec' | 'feature' | 'design' | null
  title: string
  madeBy: string | null
  madeAt: Date | null
}

async function readPage(tx: OrgTx, documentId: string): Promise<Page | null> {
  const [page] = await tx.named('drift.differences.page')<Page>`
    select d.id::text as id, d.project_id::text as "projectId", d.spec_id::text as "specId", left(coalesce(s.title, d.title), 4000) as title,
      case when d.spec_id is not null then 'spec' when d.kind = 'feature' then 'feature' when d.kind = 'system_design' then 'design' end as of,
      coalesce(s.created_by, v.created_by)::text as "madeBy", case when s.created_by is not null then s.created_at else v.created_at end as "madeAt"
    from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
      left join lateral (select w.created_by, w.created_at from spec_document_versions w where w.org_id = d.org_id and w.document_id = d.id and w.created_by is not null order by w.created_at, w.id limit 1) v on true
    where d.org_id = ${tx.orgId} and d.id = ${documentId} and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)`
  return page ?? null
}

async function pageOf(tx: OrgTx, documentId: string): Promise<Page & { of: 'spec' | 'feature' | 'design' }> {
  const page = await readPage(tx, documentId)
  if (!page?.of) throw new ApiError('not_found')
  return { ...page, of: page.of }
}

type Answer = z.input<typeof LookedAfter>

type Candidate = { userId: string | null; why: NonNullable<Answer['why']>; at: Date | null; by?: string | null }

/** Whoever of these people looks after the page: chosen for it, else the last who agreed to it, else who made it, else whom the drift settings name. */
async function keeperAmong(tx: OrgTx, page: Page, people: ReadonlyMap<string, unknown>): Promise<Candidate | undefined> {
  const settings = await readDriftSettings(tx, page.projectId)
  const candidates: Candidate[] = [
    ...((await keepersOf(tx, [page.id])).get(page.id) ?? []).map((k) => ({ ...k, why: 'chosen' as const })),
    ...((await approversOf(tx, [page.id])).get(page.id) ?? []).map((a) => ({ ...a, why: 'agreed' as const })),
    { userId: page.madeBy, why: 'made', at: page.madeAt },
    { userId: settings && responsibleOf(settings), why: 'drift_settings', at: null },
  ]
  return candidates.find((c) => c.userId !== null && people.has(c.userId))
}

/** The account of who looks after a page, of any kind, among these people (PGE-6); null: nobody does. */
export async function keeperOf(tx: OrgTx, documentId: string, people: ReadonlyMap<string, unknown>): Promise<string | null> {
  const page = await readPage(tx, documentId)
  return page ? ((await keeperAmong(tx, page, people))?.userId ?? null) : null
}

/** Who looks after a page, for somebody who may read it. Those of a part of the project, and its guests, are not told of the others. */
export async function lookedAfter(tx: OrgTx, actor: SpecsActor, documentId: string): Promise<Answer> {
  const page = await pageOf(tx, documentId)
  const { actions, isForParts, isGuest } = await actionsOf(tx, actor, page.projectId)
  const nobody: Answer = { of: page.of, person: null, why: null, at: null, by: null, mayChange: false }
  if (isForParts || isGuest) return nobody
  const deciders = await decidersOf(tx, page.projectId)
  const found = await keeperAmong(tx, page, deciders)
  const mayChange = actions.has('document.edit')
  if (!found) return { ...nobody, mayChange }
  const person = (userId: string) => ({ userId, name: deciders.get(userId)?.name ?? null })
  return { of: page.of, person: person(found.userId!), why: found.why, at: found.at ? new Date(found.at).toISOString() : null, by: found.by ? person(found.by) : null, mayChange }
}

/** Chooses who looks after a page; null: nobody is chosen. The same choice again changes nothing. */
export async function lookAfter(tx: OrgTx, env: DifferencesEnv, actor: SpecsChangeActor, documentId: string, userId: string | null): Promise<void> {
  const page = await pageOf(tx, documentId)
  const { actions, isForParts, isGuest } = await actionsOf(tx, actor, page.projectId)
  // a page that was agreed to is locked for its text, not for who looks after it
  if (!actions.has('document.edit') || isForParts || isGuest) throw new ApiError('forbidden')
  const to = userId?.toLowerCase() ?? null
  if (to) await refuseUnlessMayDecide(tx, page.projectId, to)
  // of two people at one moment the second one sees what the first one chose
  await lockDifferences(tx, page.projectId)
  const from = (await keepersOf(tx, [page.id])).get(page.id)?.[0]?.userId ?? null
  if (from === to) return
  const at = new Date(env.now())
  const thing = { id: page.specId ?? page.id, projectId: page.projectId, title: page.title, ref: null }
  if (to) await putEntries(tx, { kind: page.of, things: [thing], state: 'kept', from, fromName: null, owner: to, changedBy: actor.userId, at })
  else await dropEntries(tx, page.of, [thing.id])
  const who = { ...eventActor(actor), ...(actor.meta ? { meta: actor.meta } : {}) }
  await recordSpecsEvent(tx, env.events, {
    projectId: page.projectId,
    verb: 'specs.looked_after.changed',
    objectType: 'spec_document',
    objectId: page.id,
    documentId: page.id,
    ...(page.specId ? { specId: page.specId } : {}),
    ...who,
    data: { project_id: page.projectId, document_id: page.id, of: page.of, from, to },
  })

  const open = await tx.named('drift.differences.of_page')<{ id: string }>`
    select d.id from drift_differences d where d.org_id = ${tx.orgId} and d.project_id = ${page.projectId} and d.state in ('open', 'asked')
      and exists (select 1 from drift_difference_places x join spec_documents t on t.org_id = x.org_id and t.id = x.document_id
        where x.org_id = d.org_id and x.difference_id = d.id and (t.id = ${page.id} or t.spec_id = ${page.specId}::uuid)) order by d.id`
  const rows = await readRows(tx, open.map((r) => r.id), { lock: true })
  const moved = await lookAgain(tx, env.events, who, page.projectId, [...rows.values()].filter((r) => r.state === 'open' || r.state === 'asked'), at, actor.userId)
  if (moved.length > 0) await askToTell(tx, page.projectId, `looked-after:${page.id}:${at.getTime()}`, env.now(), { isAtOnce: true })
}

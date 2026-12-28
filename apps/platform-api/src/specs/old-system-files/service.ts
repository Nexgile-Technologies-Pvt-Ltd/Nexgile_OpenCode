/**
 * OLD-7: publishing what an old system does (docs/specs/publish-old-system.md): asking for the files, the list of what was published,
 * what is different from the one before, and who may take a file away.
 *
 * - Everybody who reads the project publishes what they may read; `work.ts` makes the files with their rights. The same choice asked for
 *   again while its files are made is the same publishing, also when somebody else asks who may read as much.
 * - A file is for whoever may open every feature and every handbook file whose words are in it. Others see in the list that it is there
 *   and how much it holds, and publish their own.
 * - Whether files name people is a setting of the system, and only who manages the project changes it.
 */
import { createJobQueue, wholeProject, type Db, type OrgTx } from '@nexgile/db'
import { OLD_SYSTEM_FILE_LIMITS, OLD_SYSTEM_FORMS, OLD_SYSTEM_RULE_CHANGES, type OldSystemChangedRules, type OldSystemFileRules, type OldSystemFilesView, type OldSystemForm, type OldSystemHolds, type OldSystemNowBody, type OldSystemPublication, type PublishOldSystemBody } from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import type { SpecsEventContext } from '../activity.ts'
import { allowedSpecsActions, findLiveProject, type SpecsProjectRef } from '../authz.ts'
import { said } from '../old-system/events.ts'
import { readSystem, type SystemRow } from '../old-system/store.ts'
import { peopleOf } from '../parity/reads.ts'
import type { SpecsChangeActor } from '../store.ts'
import { uuidArray } from '../work-items/rules.ts'
import { areasOf, holdsNow, openFiles, seesAll, type Choice, type Parts } from './collect.ts'
import { filesOf, insertPublication, listPublications, LOST_AFTER_MS, lockPublications, namesInFiles, openPublications, readPublication, setNamesInFiles, type PublicationRow } from './store.ts'

const L = OLD_SYSTEM_FILE_LIMITS
export const MAKE_JOB = 'specs.old_system_files.make'
export const MAKE_ATTEMPTS = 3
const DAY_MS = 86_400_000

export interface OldSystemFilesViewer {
  userId: string
  enabled: boolean
  mayName: boolean
  /** Which parts of a system are switched on for them. */
  parts: Pick<Parts, 'handbook' | 'sample'>
}

export async function systemOf(tx: OrgTx, projectId: string, systemId: string): Promise<{ project: SpecsProjectRef; system: SystemRow }> {
  const project = await findLiveProject(tx, projectId)
  const system = project && (await readSystem(tx, systemId, { projectId }))
  if (!project || !system) throw new ApiError('not_found')
  return { project, system }
}

export const mayManage = async (tx: OrgTx, project: SpecsProjectRef, userId: string): Promise<boolean> => (await allowedSpecsActions(tx, { userId }, project)).allowed.includes('project.manage')

/** The chosen areas in one order; 422 when one is not of the system, or not there for the reader. */
async function choiceOf(tx: OrgTx, system: SystemRow, rules: OldSystemFileRules, areas: readonly string[] | null, path: string): Promise<Choice> {
  if (areas === null) return { rules, areas: null }
  const known = new Set((await areasOf(tx, system)).map((a) => a.id))
  const at = areas.findIndex((id) => !known.has(id))
  if (at >= 0) throw new ApiError('validation_failed', undefined, { details: [{ path: `${path}.${at}`, message: 'is not a feature of this system' }] })
  return { rules, areas: areas.toSorted() }
}

export async function holdsOfChoice(tx: OrgTx, viewer: OldSystemFilesViewer, projectId: string, systemId: string, { rules, areas }: z.output<typeof OldSystemNowBody>, at: Date): Promise<OldSystemHolds> {
  const { system } = await systemOf(tx, projectId, systemId)
  return holdsNow(tx, system, await choiceOf(tx, system, rules, areas, 'body.areas'), viewer.parts, at)
}

// ── asking for files ────────────────────────────────────────────────────────

/** Enqueues only inside the transaction that writes the row. */
const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error(`${MAKE_JOB} is enqueued in the transaction of its row only`)
    },
  }),
)

const isLost = (p: Pick<PublicationRow, 'state' | 'createdAt'>, at: Date) => (p.state === 'waiting' || p.state === 'working') && at.getTime() - p.createdAt.getTime() > LOST_AFTER_MS
const same = (a: readonly string[] | null, b: readonly string[] | null) => JSON.stringify(a) === JSON.stringify(b)

export interface Wanted extends z.output<typeof PublishOldSystemBody> {
  forms: OldSystemForm[]
}

/** `ask`: the question before restricted sources go out (TRC-9), about these features and the handbook files that are quoted. */
export async function publish(tx: OrgTx, viewer: OldSystemFilesViewer, projectId: string, systemId: string, body: Wanted, ask: (leaving: { documentIds: string[]; fileIds: string[] }) => Promise<void>, at: Date): Promise<OldSystemPublication> {
  const { system } = await systemOf(tx, projectId, systemId)
  const choice = await choiceOf(tx, system, body.rules, body.areas, 'body.areas')
  const forms = OLD_SYSTEM_FORMS.filter((f) => body.forms.includes(f))
  await lockPublications(tx, system.id)
  const { isWhole, handbookFiles } = await seesAll(tx, system, viewer.parts.handbook)
  const open = (await openPublications(tx, system.id, new Date(at.getTime() - LOST_AFTER_MS))).find(
    (p) => p.rules === choice.rules && same(p.areas, choice.areas) && same(p.forms, forms) && (p.requestedBy === viewer.userId || (isWhole && p.isWhole === true)),
  )
  if (open) return json(tx, viewer, open, at)
  const holds = await holdsNow(tx, system, choice, viewer.parts, at)
  if (holds.rules === 0 && holds.differences === 0) throw new ApiError('conflict', 'There is no rule of this choice yet.', { details: { reason: 'no_rules' } })
  if (holds.rules > L.rules) throw new ApiError('limit_reached', `At most ${L.rules} rules can be published at once. Choose areas.`, { details: { limit: 'old_system_file_rules', max: L.rules } })
  await ask({ documentIds: choice.areas === null ? (await areasOf(tx, system)).map((a) => a.id) : [...choice.areas], fileIds: handbookFiles })
  const row = await insertPublication(tx, {
    id: Bun.randomUUIDv7(),
    projectId,
    systemId: system.id,
    rules: choice.rules,
    areas: choice.areas === null ? null : [...choice.areas],
    forms,
    isWhole,
    requestedBy: viewer.userId,
    createdAt: at,
    expiresAt: new Date(at.getTime() + L.keptDays * DAY_MS),
  })
  await IN_TX.enqueue({ kind: MAKE_JOB, payload: { orgId: tx.orgId, publicationId: row.id }, maxAttempts: MAKE_ATTEMPTS }, tx)
  return json(tx, viewer, row, at)
}

// ── what was published ──────────────────────────────────────────────────────

/**
 * Of these publications those whose every feature and handbook file the reader may open. A feature that was deleted since closes nothing; a
 * handbook file that was deleted takes the files with its words along.
 */
async function openTo(tx: OrgTx, rows: readonly PublicationRow[]): Promise<Set<string>> {
  const documentIds = [...new Set(rows.flatMap((p) => p.documentIds))]
  const fileIds = [...new Set(rows.flatMap((p) => p.fileIds))]
  const live = () =>
    tx.named('specs.old_system_files.documents')<{ id: string }>`select id from spec_documents where org_id = ${tx.orgId} and id = any(${uuidArray(documentIds)}::uuid[]) and deleted_at is null`.then((r) => new Set(r.map((d) => d.id)))
  const [there, seen] = documentIds.length === 0 ? [new Set<string>(), new Set<string>()] : [await wholeProject(tx, live), await live()]
  const files = await openFiles(tx, fileIds)
  return new Set(rows.filter((p) => p.documentIds.every((id) => !there.has(id) || seen.has(id)) && p.fileIds.every((id) => files.has(id))).map((p) => p.id))
}

const changesJson = (p: Pick<PublicationRow, 'changes'>): OldSystemPublication['changes'] => p.changes && { since: p.changes.since, ...p.changes.counts }

export async function publicationsJson(tx: OrgTx, viewer: OldSystemFilesViewer, rows: readonly PublicationRow[], at: Date): Promise<OldSystemPublication[]> {
  if (rows.length === 0) return []
  const files = Map.groupBy(await filesOf(tx, rows.map((p) => p.id)), (f) => f.publicationId)
  const open = await openTo(tx, rows)
  const people = await peopleOf(tx, rows.map((p) => p.requestedBy))
  const failed = await tx.named('specs.old_system_files.failed_rules')<{ id: string; ref: string | null; document: string }>`
    select id, ref, document_id as document from feature_rules where org_id = ${tx.orgId} and id = any(${uuidArray(rows.flatMap((p) => p.failureRuleId ?? []))}::uuid[])`
  // what the reader may not see has no name here
  const features = new Map(
    (await tx.named('specs.old_system_files.area_names')<{ id: string; name: string; title: string }>`
      select id, name, title from spec_documents
      where org_id = ${tx.orgId} and id = any(${uuidArray([...new Set([...rows.flatMap((p) => p.areas ?? []), ...failed.map((r) => r.document)])])}::uuid[]) and deleted_at is null`).map((d) => [d.id, d]),
  )
  const failedRule = (id: string | null) => {
    const rule = failed.find((r) => r.id === id)
    const feature = rule && features.get(rule.document)
    return rule && feature ? { id: rule.id, ref: rule.ref, feature: feature.name } : null
  }
  return rows.map((p): OldSystemPublication => {
    const lost = isLost(p, at)
    const by = p.requestedBy === null ? null : (people(p.requestedBy) ?? null)
    return {
      id: p.id,
      number: p.number,
      state: lost ? 'failed' : p.state,
      failure: lost ? 'failed' : p.failure,
      failedRule: failedRule(p.failureRuleId),
      forms: p.forms,
      rules: p.rules,
      areas: p.areas && { count: p.areas.length, names: p.areas.flatMap((id) => features.get(id)?.title ?? []).toSorted().slice(0, 3) },
      by: by && { id: by.id, name: by.name ?? '' },
      createdAt: p.createdAt.toISOString(),
      holds: p.holds,
      changes: changesJson(p),
      check: p.check,
      files: p.expiresAt > at ? (files.get(p.id) ?? []).toSorted((a, b) => OLD_SYSTEM_FORMS.indexOf(a.form) - OLD_SYSTEM_FORMS.indexOf(b.form)).map(({ form, name, bytes, sha256 }) => ({ form, name, bytes, sha256 })) : [],
      mayDownload: open.has(p.id),
      expiresAt: p.expiresAt.toISOString(),
    }
  })
}

const json = async (tx: OrgTx, viewer: OldSystemFilesViewer, row: PublicationRow, at: Date): Promise<OldSystemPublication> => (await publicationsJson(tx, viewer, [row], at))[0]!

export async function filesView(tx: OrgTx, viewer: OldSystemFilesViewer, projectId: string, systemId: string, at: Date): Promise<OldSystemFilesView> {
  const { system } = await systemOf(tx, projectId, systemId)
  const areas = await areasOf(tx, system)
  const counts = new Map(
    (await tx.named('specs.old_system_files.rules_by_area')<{ id: string; rules: number }>`
      select document_id as id, count(*)::int as rules from feature_rules where org_id = ${tx.orgId} and document_id = any(${uuidArray(areas.map((a) => a.id))}::uuid[]) and gone_at is null group by document_id`).map((r) => [r.id, r.rules]),
  )
  return {
    enabled: viewer.enabled,
    system: { id: system.id, name: system.name },
    areas: areas.slice(0, L.areas).map((a) => ({ id: a.id, title: a.title, rules: counts.get(a.id) ?? 0 })),
    names: await namesInFiles(tx, system.id),
    mayName: viewer.mayName,
    publications: await publicationsJson(tx, viewer, await listPublications(tx, system.id, L.publications), at),
  }
}

async function publicationOf(tx: OrgTx, projectId: string, systemId: string, id: string): Promise<PublicationRow> {
  await systemOf(tx, projectId, systemId)
  const row = await readPublication(tx, id)
  if (!row || row.systemId !== systemId) throw new ApiError('not_found')
  return row
}

export const onePublication = async (tx: OrgTx, viewer: OldSystemFilesViewer, projectId: string, systemId: string, id: string, at: Date): Promise<OldSystemPublication> => json(tx, viewer, await publicationOf(tx, projectId, systemId, id), at)

/** What is different from the publishing before, in the words that the rules have today: nothing of a rule is kept here. */
export async function changedRules(tx: OrgTx, projectId: string, systemId: string, id: string): Promise<OldSystemChangedRules> {
  const row = await publicationOf(tx, projectId, systemId, id)
  const first = row.changes?.first ?? []
  const known = new Map(
    (await tx.named('specs.old_system_files.changed_rules')<{ id: string; ref: string | null; text: string; area: string; isGone: boolean }>`
      select f.id, f.ref, f.text, d.title as area, f.gone_at is not null as "isGone" from feature_rules f join spec_documents d on d.org_id = f.org_id and d.id = f.document_id
      where f.org_id = ${tx.orgId} and f.id = any(${uuidArray(first.map((c) => c.id))}::uuid[]) and d.deleted_at is null`).map((r) => [r.id, r]),
  )
  return {
    changes: changesJson(row),
    rules: first
      .toSorted((a, b) => OLD_SYSTEM_RULE_CHANGES.indexOf(a.change) - OLD_SYSTEM_RULE_CHANGES.indexOf(b.change))
      .flatMap(({ id: ruleId, change }) => {
        const rule = known.get(ruleId)
        // of a feature that the reader does not see nothing is said, not even that there is one
        return rule ? [{ change, id: ruleId, ref: rule.ref, area: rule.area, text: rule.isGone ? null : rule.text }] : []
      }),
  }
}

/** The object of a file, for whoever may open all that is in it. */
export async function objectToDownload(tx: OrgTx, projectId: string, systemId: string, id: string, form: OldSystemForm, at: Date): Promise<string> {
  const row = await publicationOf(tx, projectId, systemId, id)
  if (row.state !== 'ready') throw new ApiError('conflict', 'The files are not ready.', { details: { reason: 'object_not_ready' } })
  if (!(await openTo(tx, [row])).has(row.id)) throw new ApiError('forbidden', 'This file holds something that you may not open. Publish your own.')
  if (row.expiresAt <= at) throw new ApiError('gone', 'This file is no longer available. Publish again.')
  const file = (await filesOf(tx, [row.id])).find((f) => f.form === form)
  if (!file) throw row.forms.includes(form) ? new ApiError('gone', 'This file is no longer available. Publish again.') : new ApiError('not_found')
  return file.objectId
}

/** Whether files name the people who confirmed, graded and decided. What was made before stays as it is. */
export async function nameInFiles(tx: OrgTx, ctx: SpecsEventContext, actor: SpecsChangeActor, projectId: string, systemId: string, names: boolean, at: Date): Promise<void> {
  const { system } = await systemOf(tx, projectId, systemId)
  if (await setNamesInFiles(tx, system.id, names, at)) await said(tx, ctx, actor, system, names ? 'names_shown' : 'names_hidden')
}

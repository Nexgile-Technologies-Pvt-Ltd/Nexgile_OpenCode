/**
 * An organisation's changes to the catalogue of quality targets (SCP-5, docs/specs/quality-targets.md). The catalogue is
 * part of the product (`@nexgile/spec-model/quality-catalogue`); `quality_entries` (migration 0181) holds the
 * differences: an entry hidden, in the organisation's own words, or one of its own (its id is a UUID).
 *
 * - Who: every organisation member reads them (`org.read`), since everybody who writes a spec chooses targets with them;
 *   owners and admins change them (`org.update`).
 * - An entry in the organisation's words goes through the same checks as the product's (`qualityEntryProblems`): each
 *   sentence, its blanks filled with their examples, is a requirement the grammar reads and has no vague word, and every
 *   usual value names its source. What is wrong is answered 400 `validation_failed` with the language and the blank.
 * - Who uses them: the web app (**Choose quality targets**) and the agent's tools ({@link organisationEntries}), each
 *   joined with the product's by `organisationCatalogue`. Targets already in a document stay as they were written.
 * - Kill switch `specs.quality_targets` ({@link qualityOn}). Each change is in the audit log (`specs.quality_entry.*`)
 *   with the entry's id and the changed fields, never its words.
 */
import type { OrgTx } from '@nexgile/db'
import { SPEC_QUALITY_LIMITS, SpecQualityEntryContent, type PutSpecQualityEntryBody, type SPECS_QUALITY_ROUTES, type SpecQualityEntry } from '@nexgile/platform-client'
import { QUALITY_CATALOGUE } from '@nexgile/spec-model/quality-catalogue'
import { organisationCatalogue, qualityEntryProblems, type OrgQualityEntry, type QualityEntryProblem } from '@nexgile/spec-model/quality-entries'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { actorOf, OWN_AUDIT, READS, specsContext, WRITES } from './http.ts'
import type { SpecsChangeActor, SpecsContext } from './store.ts'
import { readSetting } from '../stored-setting.ts'

export const QUALITY_FLAG = 'specs.quality_targets'

export const qualityOn = (flags: AppDeps['flags'], orgId: string, userId?: string): boolean => flags.isEnabled(QUALITY_FLAG, { orgId, ...(userId ? { userId } : {}) })

const PRODUCT_IDS: ReadonlySet<string> = new Set(QUALITY_CATALOGUE.map((e) => e.id))

interface EntryRow {
  entryId: string
  hidden: boolean
  content: unknown
  revision: number
  updatedBy: string | null
  updatedByName: string | null
  updatedAt: Date
}

const COLUMNS = (tx: OrgTx) =>
  tx.fragment`q.entry_id as "entryId", q.hidden, q.content, q.revision, q.updated_by as "updatedBy",
    (select u.display_name from users u where u.id = q.updated_by) as "updatedByName", q.updated_at as "updatedAt"`

/** The stored words; an entry that no longer fits counts as unchanged. */
function contentOf(row: Pick<EntryRow, 'content'>): SpecQualityEntryContent | null {
  if (row.content === null) return null
  const read = readSetting(SpecQualityEntryContent, row.content).result
  return read.success ? read.data : null
}

function entryJson(row: EntryRow): SpecQualityEntry {
  return {
    entryId: row.entryId,
    hidden: row.hidden,
    entry: contentOf(row),
    revision: row.revision,
    updatedBy: row.updatedBy,
    updatedByName: row.updatedByName === null ? null : row.updatedByName.slice(0, 200),
    updatedAt: row.updatedAt.toISOString(),
  }
}

async function rowsOf(tx: OrgTx): Promise<EntryRow[]> {
  return tx.named('specs.quality.list')<EntryRow>`select ${COLUMNS(tx)} from quality_entries q where q.org_id = ${tx.orgId} order by q.created_at, q.entry_id limit 500`
}

/** The catalogue as the organisation has it: the product's entries with its changes, and its own. */
export async function organisationEntries(tx: OrgTx): Promise<OrgQualityEntry[]> {
  return organisationCatalogue((await rowsOf(tx)).map((row) => ({ entryId: row.entryId, hidden: row.hidden, entry: contentOf(row) })))
}

// ---- changes ----

/** A problem of an entry as a refusal says it: where in the entry, and in words. */
function problemDetail(problem: QualityEntryProblem): { path: string; code: string; message: string } {
  const at = 'language' in problem ? `entry.sentence.${problem.language}` : 'entry'
  const blank = 'blank' in problem ? `{${problem.blank}}` : ''
  switch (problem.code) {
    case 'no_sentence':
      return { path: 'entry.sentence', code: problem.code, message: 'has no sentence in any language' }
    case 'no_systems':
      return { path: 'entry.systems', code: problem.code, message: 'names no kind of system' }
    case 'name_missing':
      return { path: `entry.name.${problem.language}`, code: problem.code, message: 'is needed for the sentence in this language' }
    case 'name_marks':
      return { path: `entry.name.${problem.language}`, code: problem.code, message: 'must not contain _ * < > { } or :' }
    case 'example_missing':
      return { path: 'entry.blanks', code: problem.code, message: `${blank} has no example in ${problem.language}` }
    case 'example_wrong':
      return { path: 'entry.blanks', code: problem.code, message: `the example of ${blank} does not fit it in ${problem.language}` }
    case 'blank_unknown':
      return { path: at, code: problem.code, message: `uses ${blank}, which is not one of the blanks` }
    case 'blank_unused':
      return { path: at, code: problem.code, message: `does not use the blank ${blank}` }
    case 'blank_twice':
      return { path: 'entry.blanks', code: problem.code, message: `${blank} is there twice, or is the name of the system` }
    case 'brace_open':
      return { path: at, code: problem.code, message: 'has a { or } that belongs to no blank' }
    case 'not_ears':
      return { path: at, code: problem.code, message: 'is not written in the form of a requirement' }
    case 'vague':
      return { path: at, code: problem.code, message: `uses the vague word "${problem.word}"` }
    case 'finding':
      return { path: at, code: problem.code, message: problem.message }
    case 'usual_without_source':
      return { path: 'entry.usual', code: problem.code, message: 'every usual value needs its source' }
    case 'source_not_https':
      return { path: 'entry.usual', code: problem.code, message: 'the address of a source starts with https://' }
  }
}

function requireGood(entry: SpecQualityEntryContent): void {
  const problems = qualityEntryProblems(entry)
  if (problems.length > 0) throw new ApiError('validation_failed', 'The entry cannot be used as it is written.', { details: problems.slice(0, 20).map(problemDetail) })
}

/** Changes of one organisation's entries, one after another: its count and its revisions depend on them. */
async function lockEntries(tx: OrgTx): Promise<void> {
  await tx.named('specs.quality.lock')`select pg_advisory_xact_lock(hashtextextended(${`quality_entries:${tx.orgId}`}, 0))`
}

async function rowById(tx: OrgTx, entryId: string): Promise<EntryRow | null> {
  const [row] = await tx.named('specs.quality.get')<EntryRow>`select ${COLUMNS(tx)} from quality_entries q where q.org_id = ${tx.orgId} and q.entry_id = ${entryId}`
  return row ?? null
}

type EntryVerb = 'created' | 'updated' | 'reset'
type EntryField = 'hidden' | 'topic' | 'name' | 'systems' | 'question' | 'sentence' | 'blanks' | 'usual' | 'proof' | 'words'

async function record(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, verb: EntryVerb, entryId: string, hidden: boolean, fields: EntryField[] = []): Promise<void> {
  const entry = {
    orgId: tx.orgId,
    actor: { type: 'user' as const, id: actor.userId },
    target: { type: 'quality_entry' as const, id: entryId },
    outcome: 'success' as const,
    requestId: actor.meta?.requestId ?? null,
    ip: actor.meta?.ip ?? null,
    userAgent: actor.meta?.userAgent ?? null,
  }
  const of = PRODUCT_IDS.has(entryId) ? ('product' as const) : ('organisation' as const)
  if (verb === 'created') await ctx.audit.record({ ...entry, action: 'specs.quality_entry.created', details: { hidden } }, tx)
  else if (verb === 'updated') await ctx.audit.record({ ...entry, action: 'specs.quality_entry.updated', details: { of, hidden, fields } }, tx)
  else await ctx.audit.record({ ...entry, action: 'specs.quality_entry.reset', details: { of } }, tx)
}

/** An entry of the organisation's own. 400 when it cannot be used; 422 `limit_reached` past 100. */
export async function createQualityEntry(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, entry: SpecQualityEntryContent, hidden: boolean): Promise<SpecQualityEntry> {
  requireGood(entry)
  await lockEntries(tx)
  const max = SPEC_QUALITY_LIMITS.ownPerOrg
  const own = (await rowsOf(tx)).filter((r) => !PRODUCT_IDS.has(r.entryId)).length
  if (own >= max) {
    const limit = 'quality_entries_per_org'
    ctx.onLimit?.(limit)
    throw new ApiError('limit_reached', `The limit ${limit} (${max}) is reached.`, { details: { limit, max } })
  }
  const id = Bun.randomUUIDv7()
  const at = new Date(ctx.now())
  await tx.named('specs.quality.insert')`
    insert into quality_entries (org_id, entry_id, hidden, content, created_by, updated_by, created_at, updated_at)
    values (${tx.orgId}, ${id}, ${hidden}, ${entry}::jsonb, ${actor.userId}, ${actor.userId}, ${at}, ${at})`
  await record(tx, ctx, actor, 'created', id, hidden)
  return entryJson((await rowById(tx, id))!)
}

const CONTENT_FIELDS = ['topic', 'name', 'systems', 'question', 'sentence', 'blanks', 'usual', 'proof'] as const

/** What a save changes; `words`: the product's words are taken in place of the organisation's. */
function changedFields(before: EntryRow | null, entry: SpecQualityEntryContent | null, hidden: boolean): EntryField[] {
  const was = before ? contentOf(before) : null
  const fields: EntryField[] = (before?.hidden ?? false) === hidden ? [] : ['hidden']
  if (entry === null) return was === null ? fields : [...fields, 'words']
  return [...fields, ...CONTENT_FIELDS.filter((f) => was === null || !Bun.deepEquals(was[f], entry[f]))]
}

/**
 * Save what the organisation changes about an entry: hidden or shown, its own words or the product's (`entry` null).
 * 404 for an entry that neither the product nor the organisation has, 409 `stale_revision` when it changed since
 * `revision`, 400 for words that cannot be used, and for an entry of its own without any. A save that changes nothing
 * writes and records nothing.
 */
export async function putQualityEntry(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, entryId: string, body: PutSpecQualityEntryBody): Promise<SpecQualityEntry> {
  const product = PRODUCT_IDS.has(entryId)
  await lockEntries(tx)
  const row = await rowById(tx, entryId)
  if (!row && !product) throw new ApiError('not_found')
  if (!product && body.entry === null) {
    throw new ApiError('validation_failed', "An entry of the organisation's own needs its words.", { details: [{ path: 'entry', code: 'custom', message: 'is needed: the product has no words for this entry' }] })
  }
  const fields = changedFields(row, body.entry, body.hidden)
  if (row && fields.length === 0) return entryJson(row)
  if ((row?.revision ?? 0) !== body.revision) {
    throw new ApiError('stale_revision', 'Somebody changed this entry since you opened it: look at it again, then save.', { details: { revision: row?.revision ?? 0 } })
  }
  if (body.entry !== null) requireGood(body.entry)
  const at = new Date(ctx.now())
  await tx.named('specs.quality.put')`
    insert into quality_entries (org_id, entry_id, hidden, content, created_by, updated_by, created_at, updated_at)
    values (${tx.orgId}, ${entryId}, ${body.hidden}, ${body.entry}::jsonb, ${actor.userId}, ${actor.userId}, ${at}, ${at})
    on conflict (org_id, entry_id) do update
      set hidden = excluded.hidden, content = excluded.content, revision = quality_entries.revision + 1, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
  if (fields.length > 0) await record(tx, ctx, actor, 'updated', entryId, body.hidden, fields)
  return entryJson((await rowById(tx, entryId))!)
}

/** Take the organisation's change back: a product entry is as the product has it, an entry of its own is gone. 404 when there is no change. */
export async function resetQualityEntry(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, entryId: string): Promise<void> {
  await lockEntries(tx)
  const gone = await tx.named('specs.quality.reset')<{ entryId: string }>`delete from quality_entries where org_id = ${tx.orgId} and entry_id = ${entryId} returning entry_id as "entryId"`
  if (gone.length === 0) throw new ApiError('not_found')
  await record(tx, ctx, actor, 'reset', entryId, false)
}

// ---- handlers ----

export function qualityHandlers(deps: AppDeps): Handlers<typeof SPECS_QUALITY_ROUTES> {
  return {
    'specs.quality.list': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return { enabled: qualityOn(deps.flags, params.orgId, actorOf(ctx).userId), items: (await rowsOf(orgScope(ctx).tx)).map(entryJson) }
      },
    },

    'specs.quality.create': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        const made = await createQualityEntry(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), body.entry, body.hidden)
        ctx.log.info('Quality entry added', { event: 'specs.quality_entry.created', entry_id: made.entryId })
        return made
      },
    },

    'specs.quality.put': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const saved = await putQualityEntry(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.entryId, body)
        ctx.log.info('Quality entry saved', { event: 'specs.quality_entry.updated', entry_id: saved.entryId })
        return saved
      },
    },

    'specs.quality.reset': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        await resetQualityEntry(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.entryId)
        ctx.log.info('Quality entry reset', { event: 'specs.quality_entry.reset', entry_id: params.entryId })
        return undefined
      },
    },
  }
}

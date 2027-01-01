/**
 * CMP-3 (#2435): what the Runtimes of an organisation tell of the databases of their areas (`@nexgile/agent-spec/studio-link`, sources.ts), and what is kept of it
 * (told.ts reads it). A Runtime tells all of them each time, so what is missing is gone. Nothing of it becomes a source by itself.
 *
 * The digests by which the same database is known again are made in the Runtime under the secret of the organisation, which it gets here the first time it
 * tells something: signed by its own key, over HTTPS, and only when an administrator of one of its areas lets Studio know the databases there.
 */
import { createHash } from 'node:crypto'
import { STUDIO_LINK_SOURCE_LIMITS as L, type StudioLinkSources, type StudioLinkSourcesTold, type StudioLinkSourceTables, type StudioLinkSourceTablesTold } from '@nexgile/agent-spec/studio-link'
import type { OrgTx } from '@nexgile/db'
import { textArray } from '../../modules/directory/store.ts'
import type { SourcesEnv } from './env.ts'
import { secretFor } from './marks.ts'

/** What is in a database is read again after this time. */
const READ_AGAIN_MS = 24 * 3_600_000

/** What a Runtime calls the secret by: whoever has it can tell which one it is, and nobody finds it by its name. */
const nameOfSecret = (secret: Uint8Array): string => createHash('sha256').update('company-source-secret\n').update(secret).digest('base64url').slice(0, 22)

const ofRuntime = (tx: OrgTx, runtimeId: string) => tx.fragment`org_id = ${tx.orgId} and runtime_id = ${runtimeId}`

/** One message of a Runtime after the other. False: it is not there any more. */
async function hold(tx: OrgTx, runtimeId: string): Promise<boolean> {
  return (await tx.named('company_sources.hold_runtime')`select 1 from studio_runtimes where org_id = ${tx.orgId} and id = ${runtimeId} for no key update`).length > 0
}

export async function storeSources(env: Pick<SourcesEnv, 'encryptForOrg' | 'decryptForOrg' | 'now'>, tx: OrgTx, runtimeId: string, { secret: has, areas }: StudioLinkSources): Promise<StudioLinkSourcesTold> {
  if (!(await hold(tx, runtimeId))) return {}
  const at = new Date(env.now())
  if (areas.length > 0) {
    const secret = await secretFor(env, tx)
    const id = nameOfSecret(secret)
    // marks under another secret fit nothing, so the whole message comes once more
    if (has !== id) return { secret: { id, key: Buffer.from(secret).toString('base64url') } }
  }
  const mine = ofRuntime(tx, runtimeId)
  const ids = [...new Set(areas.map(({ id }) => id))]
  await tx.named('company_sources.told_areas_gone')`delete from studio_runtime_source_areas where ${mine} and area <> all(${textArray(ids)}::text[])`
  if (ids.length === 0) return {}
  await tx.named('company_sources.told_areas')`
    insert into studio_runtime_source_areas (org_id, runtime_id, area, told_at) select ${tx.orgId}, ${runtimeId}, a, ${at} from unnest(${textArray(ids)}::text[]) a
    on conflict (org_id, runtime_id, area) do update set told_at = excluded.told_at`
  // the last one of a name that came twice holds, as one statement cannot write a row twice
  const all = [...new Map(areas.flatMap(({ id: area, sources }) => sources.map(({ name, system, state, marks, atOnce }) => [`${area}\n${name}`, { area, name, system, state, exact: marks.exact, short: marks.short, here: marks.isOnlyHere, once: atOnce ?? null }] as const))).values()]
  const told = tx.fragment`jsonb_to_recordset(${JSON.stringify(all)}::text::jsonb) as n(area text, name text, system text, state text, exact text[], short text[], here boolean, once integer)`
  await tx.named('company_sources.told_gone')`delete from studio_runtime_sources s where s.org_id = ${tx.orgId} and s.runtime_id = ${runtimeId} and not exists (select 1 from ${told} where n.area = s.area and n.name = s.name)`
  // its settings lead to another database now: what was read in the one before says nothing about this one
  await tx.named('company_sources.told_others')`
    with changed as (
      update studio_runtime_sources s set contents_at = null, contents_digest = null, contents_cut = false, receiving = null from ${told}
      where s.org_id = ${tx.orgId} and s.runtime_id = ${runtimeId} and n.area = s.area and n.name = s.name and (s.system <> n.system or s.marks_exact <> n.exact) returning s.area, s.name
    )
    delete from studio_runtime_source_tables t using changed c where t.org_id = ${tx.orgId} and t.runtime_id = ${runtimeId} and t.area = c.area and t.connection = c.name`
  await tx.named('company_sources.told_now')`
    insert into studio_runtime_sources as s (org_id, runtime_id, area, name, system, state, marks_exact, marks_short, is_only_here, at_once, state_at)
    select ${tx.orgId}, ${runtimeId}, n.area, n.name, n.system, n.state, n.exact, n.short, n.here, n.once, ${at} from ${told}
    on conflict (org_id, runtime_id, area, name) do update set system = excluded.system, state_at = case when s.state = excluded.state then s.state_at else excluded.state_at end, state = excluded.state,
      marks_exact = excluded.marks_exact, marks_short = excluded.marks_short, is_only_here = excluded.is_only_here, at_once = excluded.at_once
    where (s.system, s.state, s.marks_exact, s.marks_short, s.is_only_here, s.at_once) is distinct from (excluded.system, excluded.state, excluded.marks_exact, excluded.marks_short, excluded.is_only_here, excluded.at_once)`
  const wants = await tx.named('company_sources.told_wants')<{ area: string; connection: string }>`
    select area, name as connection from studio_runtime_sources where ${mine} and state = 'ready' and (contents_at is null or contents_at <= ${new Date(at.getTime() - READ_AGAIN_MS)} or wanted_at is not null)
    order by contents_at nulls first, area, name limit ${L.connections}`
  return wants.length === 0 ? {} : { wants: wants.map((one) => ({ ...one })) }
}

/** Pages with one digest belong together, and take the place of what was there when the last one is here. A Runtime that ended in the middle begins anew. */
export async function storeSourceTables(env: Pick<SourcesEnv, 'now' | 'log'>, tx: OrgTx, runtimeId: string, { area, connection, digest, from, of, isCut, tables }: StudioLinkSourceTables): Promise<StudioLinkSourceTablesTold> {
  if (!(await hold(tx, runtimeId))) return { goOn: false }
  const at = new Date(env.now())
  const [source] = await tx.named('company_sources.told_source')<{ digest: string | null; receiving: string | null }>`
    select contents_digest as digest, receiving from studio_runtime_sources where ${ofRuntime(tx, runtimeId)} and area = ${area} and name = ${connection}`
  // another order of these messages, or the area stopped telling meanwhile
  if (!source) return { goOn: false }
  const here = tx.fragment`${ofRuntime(tx, runtimeId)} and area = ${area} and connection = ${connection}`
  const isNow = async (kept: string): Promise<{ goOn: false }> => {
    await tx.named('company_sources.told_tables_before')`delete from studio_runtime_source_tables where ${here} and contents <> ${kept}`
    await tx.named('company_sources.told_tables_now')`
      update studio_runtime_sources set contents_digest = ${kept}, contents_at = ${at}, contents_cut = ${isCut}, receiving = null, wanted_at = null where ${ofRuntime(tx, runtimeId)} and area = ${area} and name = ${connection}`
    return { goOn: false }
  }
  if (source.digest === digest) return isNow(digest)
  if (from === 0) {
    const [others] = await tx.named('company_sources.told_tables_of_others')<{ tables: number }>`
      select count(*)::int as tables from studio_runtime_source_tables where ${ofRuntime(tx, runtimeId)} and (area, connection) <> (${area}, ${connection})`
    if (others!.tables + of > L.tablesOfRuntime) {
      env.log.warn('A Runtime told of more tables than are kept of one', { event: 'company_sources.tables_left_out', org_id: tx.orgId, runtime_id: runtimeId, tables: of })
      // none of them: a part would look like all. It is not asked for again at once
      await tx.named('company_sources.told_tables_none')`delete from studio_runtime_source_tables where ${here}`
      await tx.named('company_sources.told_tables_too_many')`
        update studio_runtime_sources set contents_digest = null, contents_at = ${at}, contents_cut = true, receiving = null, wanted_at = null where ${ofRuntime(tx, runtimeId)} and area = ${area} and name = ${connection}`
      return { goOn: false }
    }
    if (source.receiving !== digest) {
      await tx.named('company_sources.told_tables_half')`delete from studio_runtime_source_tables where ${here} and contents is distinct from ${source.digest}`
      await tx.named('company_sources.told_tables_begin')`update studio_runtime_sources set receiving = ${digest} where ${ofRuntime(tx, runtimeId)} and area = ${area} and name = ${connection}`
    }
  } else if (source.receiving !== digest) return { goOn: false }
  await tx.named('company_sources.told_tables_page')`
    insert into studio_runtime_source_tables (org_id, runtime_id, area, connection, contents, schema_name, name, kind, about, row_count, columns, primary_key, refs)
    select ${tx.orgId}, ${runtimeId}, ${area}, ${connection}, ${digest}, n.schema, n.name, n.kind, n.about, n.rows, n.columns, case when jsonb_typeof(n."primaryKey") = 'array' then n."primaryKey" end, case when jsonb_typeof(n."references") = 'array' then n."references" end
    from jsonb_to_recordset(${JSON.stringify(tables)}::text::jsonb) as n(schema text, name text, kind text, about text, rows double precision, columns jsonb, "primaryKey" jsonb, "references" jsonb)
    on conflict do nothing`
  if (from + tables.length < of) return { goOn: true }
  const [kept] = await tx.named('company_sources.told_tables_here')<{ tables: number }>`select count(*)::int as tables from studio_runtime_source_tables where ${here} and contents = ${digest}`
  if (kept!.tables === of) return isNow(digest)
  // a page is missing: they are asked for once more with one of the next messages
  await tx.named('company_sources.told_tables_end')`update studio_runtime_sources set receiving = null where ${ofRuntime(tx, runtimeId)} and area = ${area} and name = ${connection}`
  return { goOn: false }
}

/** Areas that do not let Studio know their databases any more: what they told is gone at once. `tells` empty: none does, as when another program has taken the place of this Runtime. */
export async function forgetSources(tx: Pick<OrgTx, 'named'>, orgId: string, runtimeId: string, tells: readonly string[]): Promise<void> {
  await tx.named('company_sources.forget_areas')`delete from studio_runtime_source_areas where org_id = ${orgId} and runtime_id = ${runtimeId} and area <> all(${textArray(tells)}::text[])`
}

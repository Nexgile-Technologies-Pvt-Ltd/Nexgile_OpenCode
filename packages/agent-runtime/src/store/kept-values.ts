/**
 * What a workflow keeps from one run for the next one (#2084). The row of a value is held while somebody changes it, so runs that change it at
 * the same moment do it one after the other. A step of a run that comes twice finds what it has done, and does nothing more.
 */
import type { InformationClass } from '@nexgile/agent-spec/classes'
import type { Json } from '../contracts/index.ts'
import { all, one, pageSize, sqlOf, type AreaTx } from './internal.ts'

export interface KeptOwner {
  package: string
  workflow: string
  name: string
  /** What stands for the key: the first one is written, and each of them finds it. `['']`: one value for all runs. */
  keys: readonly string[]
  /** The case of a try, which keeps values of its own. */
  tryCase: string | null
}

export interface KeptRow {
  id: string
  package: string
  workflow: string
  name: string
  key: string
  value: Json
  /** How many stand in a long list. */
  entries: number
  version: number
  changedAt: Date
  until: Date
  /** Of the cases whose runs have kept it (GRD-3). */
  class: InformationClass | null
}

export type KeptWay = 'set' | 'add' | 'put' | 'forget'
export type KeptBy = { person: string; reason: string } | { runId: string; requestKey: string }

export interface KeptChange {
  version: number
  does: KeptWay
  before: Json
  after: Json
  wasThere: boolean | null
  person: string | null
  reason: string | null
  runId: string | null
  at: Date
}

/** A json null and no value are the same here: a workflow that keeps null keeps nothing. */
const json = (value: Json): string | null => (value === null ? null : JSON.stringify(value))
const listOf = (texts: readonly string[]): string => JSON.stringify(texts)

/** The value, held until the end of the transaction. Without `id`, one that is not there is not made. */
export async function holdKept(tx: AreaTx, { package: name, workflow, name: of, keys, tryCase }: KeptOwner, made: { id: string; at: Date; until: Date } | null): Promise<KeptRow | null> {
  const sql = sqlOf(tx)
  const [first] = keys
  const find = async () =>
    one(await sql<KeptRow>`
      select id, package, workflow, name, key, value, entries, version, changed_at as "changedAt", until, class from kept_values
      where area_id = ${tx.area} and package = ${name} and workflow = ${workflow} and try_case = ${tryCase ?? ''} and name = ${of}
        and key = any(array(select jsonb_array_elements_text(${listOf(keys)}::text::jsonb)))
      order by key = ${first!} desc limit 1 for update`)
  let found = await find()
  if (!found && made) {
    await sql`
      insert into kept_values (area_id, id, package, workflow, name, key, try_case, changed_at, until)
      values (${tx.area}, ${made.id}, ${name}, ${workflow}, ${of}, ${first!}, ${tryCase ?? ''}, ${made.at}, ${made.until})
      on conflict (area_id, package, workflow, try_case, name, key) do nothing`
    found = await find()
  }
  // it was found by the digest of an older key, which can leave the settings one day
  if (found && found.key !== first) await sql`update kept_values set key = ${first!} where area_id = ${tx.area} and id = ${found.id}`
  return found
}

/** What a run finds when it begins: the values of these names, without holding them. */
export async function findKept(tx: AreaTx, { package: name, workflow, tryCase }: Omit<KeptOwner, 'name' | 'keys'>, places: ReadonlyArray<Pick<KeptOwner, 'name' | 'keys'>>): Promise<KeptRow[]> {
  // each one is looked up by itself: a join would read all keys of the workflow
  return all(await sqlOf(tx)<KeptRow>`
    select found.id, found.package, found.workflow, found.name, found.key, found.value, found.entries, found.version, found."changedAt", found.until, found.class
    from jsonb_array_elements(${JSON.stringify(places.flatMap(({ name: of, keys }) => keys.map((key) => [of, key])))}::text::jsonb) one
    cross join lateral (
      select id, package, workflow, name, key, value, entries, version, changed_at as "changedAt", until, class from kept_values
      where area_id = ${tx.area} and package = ${name} and workflow = ${workflow} and try_case = ${tryCase ?? ''} and name = one->>0 and key = one->>1 limit 1
    ) found`)
}

/** How many keys have a value under this name, counted up to `most`. */
export async function countKeptKeys(tx: AreaTx, { package: name, workflow, name: of, tryCase }: Omit<KeptOwner, 'keys'>, most: number): Promise<number> {
  return one(await sqlOf(tx)<{ count: number }>`
    select count(*)::int as count from (
      select 1 from kept_values where area_id = ${tx.area} and package = ${name} and workflow = ${workflow} and try_case = ${tryCase ?? ''} and name = ${of} limit ${most}
    ) few`)!.count
}

export type KeptChangeOfStep = Pick<KeptChange, 'does' | 'before' | 'after' | 'wasThere'> & { valueId: string; runId: string }

/** What this step has done already, in the first of these runs, or else what one of the others has done last. */
export async function findKeptChangeOf(tx: AreaTx, runIds: readonly string[], requestKey: string): Promise<KeptChangeOfStep | null> {
  return one(await sqlOf(tx)<KeptChangeOfStep>`
    select c.value_id as "valueId", c.run_id as "runId", c.does, c.before, c.after, c.was_there as "wasThere"
    from jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb) with ordinality as named (id, place) join kept_changes c on c.area_id = ${tx.area} and c.run_id = named.id and c.request_key = ${requestKey}
    order by named.place = 1 desc, c.at desc, named.place limit 1`)
}

/** What the steps of a run have changed. `version`: of the value, so that the changes of several runs stand in one order. */
export async function listKeptChangesOfRun(tx: AreaTx, runId: string): Promise<Array<Pick<KeptChange, 'version' | 'before' | 'after' | 'at'> & { requestKey: string }>> {
  return all(await sqlOf(tx)<Pick<KeptChange, 'version' | 'before' | 'after' | 'at'> & { requestKey: string }>`
    select version, before, after, at, request_key as "requestKey" from kept_changes where area_id = ${tx.area} and run_id = ${runId} order by at, version`)
}

export interface NewKeptChange {
  does: KeptWay
  /** What stands there from now on. Null: nothing. */
  value: Json
  /** What the history says. */
  before: Json
  after: Json
  wasThere?: boolean
  by: KeptBy
  at: Date
  until: Date
}

/** The row has to be held. */
export async function changeKept(tx: AreaTx, { id, version }: Pick<KeptRow, 'id' | 'version'>, { does, value, before, after, wasThere, by, at, until }: NewKeptChange): Promise<void> {
  const sql = sqlOf(tx)
  await sql`
    update kept_values set value = ${json(value)}::text::jsonb, version = ${version + 1}, changed_at = ${at}, until = ${until} where area_id = ${tx.area} and id = ${id}`
  await noteChange(tx, id, version + 1, { does, before, after, wasThere, by, at })
}

async function noteChange(tx: AreaTx, id: string, version: number, { does, before, after, wasThere, by, at }: Pick<NewKeptChange, 'does' | 'before' | 'after' | 'wasThere' | 'by' | 'at'>): Promise<void> {
  const { person, reason, runId, requestKey } = { person: null, reason: null, runId: null, requestKey: null, ...by }
  await sqlOf(tx)`
    insert into kept_changes (area_id, value_id, version, does, before, after, was_there, person, reason, run_id, request_key, at)
    values (${tx.area}, ${id}, ${version}, ${does}, ${json(before)}::text::jsonb, ${json(after)}::text::jsonb, ${wasThere ?? null}, ${person}, ${reason}, ${runId}, ${requestKey}, ${at})`
}

// --- A long list, of which only digests are kept -------------------------------------------------------------------------------------------

export interface KeptEntry {
  digest: string
  until: Date
  runId: string | null
  requestKey: string | null
}

/** `digests`: the first one is written, and each of them finds the entry. */
export async function findKeptEntry(tx: AreaTx, valueId: string, digests: readonly string[]): Promise<KeptEntry | null> {
  return one(await sqlOf(tx)<KeptEntry>`
    select digest, until, run_id as "runId", request_key as "requestKey" from kept_entries
    where area_id = ${tx.area} and value_id = ${valueId} and digest = any(array(select jsonb_array_elements_text(${listOf(digests)}::text::jsonb))) order by until desc limit 1`)
}

/** The list has to be held. An entry whose time is over is put in once more. */
export async function putKeptEntry(tx: AreaTx, valueId: string, digest: string, { at, until, runId, requestKey }: { at: Date; until: Date; runId: string; requestKey: string } | { at: Date; until: Date; runId: null; requestKey: null }): Promise<void> {
  const sql = sqlOf(tx)
  await sql`
    with entry as (
      insert into kept_entries (area_id, value_id, digest, until, run_id, request_key) values (${tx.area}, ${valueId}, ${digest}, ${until}, ${runId}, ${requestKey})
      on conflict (area_id, value_id, digest) do update set until = excluded.until, run_id = excluded.run_id, request_key = excluded.request_key
      returning (xmax = 0) as "isNew"
    )
    update kept_values set entries = entries + (select count(*) from entry where "isNew"), version = version + 1, changed_at = ${at}, until = greatest(until, ${until}::timestamptz)
    where area_id = ${tx.area} and id = ${valueId}`
}

/** The list has to be held. */
export async function dropKeptEntry(tx: AreaTx, { id, version }: Pick<KeptRow, 'id' | 'version'>, digest: string | null, by: KeptBy, at: Date): Promise<void> {
  const sql = sqlOf(tx)
  await sql`
    with gone as (delete from kept_entries where area_id = ${tx.area} and value_id = ${id} and digest = ${digest} returning 1)
    update kept_values set entries = entries - (select count(*) from gone), version = ${version + 1}, changed_at = ${at} where area_id = ${tx.area} and id = ${id}`
  await noteChange(tx, id, version + 1, { does: 'forget', before: null, after: null, wasThere: digest !== null, by, at })
}

/** Makes room in a long list: takes out what is past its time. Gives how many are left. The list has to be held. */
export async function dropOldKeptEntries(tx: AreaTx, valueId: string, now: Date): Promise<number> {
  return one(await sqlOf(tx)<{ entries: number }>`
    with gone as (delete from kept_entries where area_id = ${tx.area} and value_id = ${valueId} and until <= ${now} returning 1)
    update kept_values set entries = entries - (select count(*) from gone) where area_id = ${tx.area} and id = ${valueId} returning entries`)?.entries ?? 0
}

// --- For the people of the area ------------------------------------------------------------------------------------------------------------

export interface KeptSearch {
  /** Words that stand in the name, in the workflow, in the key or in the value. */
  text?: string | null
  /** The key itself, as whoever knows it writes it: the digests of a hidden one too. */
  keys?: readonly string[]
  package?: string | null
  workflow?: string | null
  /** After the last one of the page before. */
  after?: { changedAt: Date; id: string } | null
  limit?: number
}

const pattern = (text: string): string => `%${text.replace(/[\\%_]/g, (sign) => `\\${sign}`)}%`

/** What is kept now, without what tries keep, the one that changed last first. */
export async function listKept(tx: AreaTx, now: Date, { text = null, keys = [], package: name = null, workflow = null, after = null, limit }: KeptSearch = {}): Promise<KeptRow[]> {
  const like = text === null || text === '' ? null : pattern(text)
  return all(await sqlOf(tx)<KeptRow>`
    select id, package, workflow, name, key, value, entries, version, changed_at as "changedAt", until, class from kept_values
    where area_id = ${tx.area} and try_case = '' and until > ${now} and (value is not null or entries > 0)
      and (${name}::text is null or package = ${name}) and (${workflow}::text is null or workflow = ${workflow})
      and (${like}::text is null or name ilike ${like} or workflow ilike ${like} or value::text ilike ${like} or (key ilike ${like} and key !~ '^(hidden|sha256):')
        or key in (select jsonb_array_elements_text(${listOf(keys)}::text::jsonb)))
      and (${after?.id ?? null}::text is null or (changed_at, id) < (${after?.changedAt ?? null}::timestamptz, ${after?.id ?? null}::text))
    order by changed_at desc, id desc limit ${pageSize(limit)}`)
}

/** Which workflows of the area keep something, and under which names. */
export async function listKeptNames(tx: AreaTx, now: Date): Promise<Array<{ package: string; workflow: string; name: string }>> {
  return all(await sqlOf(tx)<{ package: string; workflow: string; name: string }>`
    select distinct package, workflow, name from kept_values where area_id = ${tx.area} and try_case = '' and until > ${now} and (value is not null or entries > 0) order by 1, 2, 3 limit 5000`)
}

/** Held, so that no run changes it in between. Null: it is not there, or it belongs to a try. */
export async function getKept(tx: AreaTx, id: string): Promise<KeptRow | null> {
  return one(await sqlOf(tx)<KeptRow>`
    select id, package, workflow, name, key, value, entries, version, changed_at as "changedAt", until, class from kept_values
    where area_id = ${tx.area} and id = ${id} and try_case = '' for update`)
}

/** Who changed it, the newest first. The row does not say who put something into a long list. */
export async function listKeptChanges(tx: AreaTx, valueId: string, limit = 50): Promise<KeptChange[]> {
  return all(await sqlOf(tx)<KeptChange>`
    select version, does, before, after, was_there as "wasThere", person, reason, run_id as "runId", at from kept_changes
    where area_id = ${tx.area} and value_id = ${valueId} order by version desc limit ${pageSize(limit)}`)
}

/** With its history and everything that stands in it. */
export async function deleteKept(tx: AreaTx, id: string): Promise<void> {
  await sqlOf(tx)`delete from kept_values where area_id = ${tx.area} and id = ${id}`
}

/** Deletes what was past its time at `before`. Gives how many values and entries. */
export async function deleteOldKept(tx: AreaTx, before: Date): Promise<number> {
  const sql = sqlOf(tx)
  const entries = one(await sql<{ count: number }>`
    with gone as (delete from kept_entries where area_id = ${tx.area} and until <= ${before} returning value_id),
      less as (select value_id, count(*)::int as count from gone group by value_id),
      told as (update kept_values v set entries = v.entries - less.count from less where v.area_id = ${tx.area} and v.id = less.value_id)
    select count(*)::int as count from gone`)!.count
  const values = await sql`delete from kept_values where area_id = ${tx.area} and until <= ${before} returning id`
  return entries + values.length
}

/** The record of these runs goes, and with it what the history of a value says about them. What is kept now stays: the next run needs it. */
export async function forgetKeptChanges(tx: AreaTx, runIds: readonly string[]): Promise<void> {
  await sqlOf(tx)`delete from kept_changes where area_id = ${tx.area} and run_id = any(array(select jsonb_array_elements_text(${listOf(runIds)}::text::jsonb)))`
}

/** What a try has kept goes with its case. */
export async function forgetKeptOfTry(tx: AreaTx, caseId: string): Promise<void> {
  await sqlOf(tx)`delete from kept_values where area_id = ${tx.area} and try_case = ${caseId}`
}

/** What a try has kept, with who changed it, the newest first, and which steps have put something into a long list. */
export interface KeptOfTry extends KeptRow {
  changes: Array<Pick<KeptChange, 'does' | 'before' | 'after' | 'wasThere'> & { runId: string; requestKey: string }>
  puts: Array<{ runId: string; requestKey: string }>
}

export async function listKeptOfTry(tx: AreaTx, caseId: string): Promise<KeptOfTry[]> {
  return all(await sqlOf(tx)<KeptOfTry>`
    select id, package, workflow, name, key, value, entries, version, changed_at as "changedAt", until, class,
      (select coalesce(jsonb_agg(jsonb_build_object('does', does, 'before', before, 'after', after, 'wasThere', was_there, 'runId', run_id, 'requestKey', request_key) order by version desc), '[]')
        from kept_changes c where c.area_id = v.area_id and c.value_id = v.id and c.run_id is not null) as changes,
      (select coalesce(jsonb_agg(distinct jsonb_build_object('runId', run_id, 'requestKey', request_key)), '[]') from kept_entries e where e.area_id = v.area_id and e.value_id = v.id and e.run_id is not null) as puts
    from kept_values v where area_id = ${tx.area} and try_case = ${caseId} order by id`)
}

/** Takes the entries of one long list over into another one, but for those that these steps have put there. */
export async function copyKeptEntries(tx: AreaTx, { from, to, without, by }: { from: string; to: string; without: ReadonlyArray<{ runId: string; requestKey: string }>; by: { runId: string; requestKey: string } }): Promise<void> {
  await sqlOf(tx)`
    with entry as (
      insert into kept_entries (area_id, value_id, digest, until, run_id, request_key)
      select area_id, ${to}, digest, until, ${by.runId}, ${by.requestKey} from kept_entries
      where area_id = ${tx.area} and value_id = ${from}
        and not exists (select from jsonb_array_elements(${JSON.stringify(without)}::text::jsonb) one where one->>'runId' = run_id and one->>'requestKey' = request_key)
      returning 1
    )
    update kept_values set entries = (select count(*) from entry) where area_id = ${tx.area} and id = ${to}`
}

/** The values that runs have changed, for a test, which has an area of its own. */
export async function listKeptOfRuns(tx: AreaTx): Promise<Array<Pick<KeptRow, 'id' | 'workflow' | 'name'>>> {
  return all(await sqlOf(tx)<Pick<KeptRow, 'id' | 'workflow' | 'name'>>`
    select id, workflow, name from kept_values v where area_id = ${tx.area} and try_case = '' and (
      exists (select from kept_entries e where e.area_id = v.area_id and e.value_id = v.id and e.run_id is not null)
      or exists (select from kept_changes c where c.area_id = v.area_id and c.value_id = v.id and c.run_id is not null
        and case when c.was_there is null then c.before is distinct from c.after when c.does = 'put' then not c.was_there else c.was_there end)
    ) order by workflow, name, id`)
}

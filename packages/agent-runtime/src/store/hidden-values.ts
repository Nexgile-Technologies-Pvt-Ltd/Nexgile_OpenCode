/**
 * What the signs of the content checks stand for (SHP-3). The values come here encrypted, with a digest for each key of the
 * installation, by which the same value is found again (`../content-checks/stored-hidden-values.ts`).
 */
import type { ContentKind } from '../contracts/content.ts'
import { all, one, sqlOf, type AreaTx } from './internal.ts'

/** `moved_by`: by how many days the days of a case are moved (`content-checks/days/kept.ts`). It has no sign. */
export type HiddenKind = ContentKind | 'moved_by'

export interface HiddenValueRef {
  kind: ContentKind
  number: number
}

export interface NewHiddenValue {
  kind: ContentKind
  /** With each key of the installation, the current one first: this one is kept. */
  digests: readonly string[]
  ciphertext: Uint8Array
  keyId: string
}

export interface HiddenValueRow extends HiddenValueRef {
  tag: string
  ciphertext: Uint8Array
  keyId: string
}

/** The kinds of which one value can be written in several ways (`content-checks/persons.ts`). */
const SEVERAL: readonly ContentKind[] = ['name', 'date']
/**
 * Gives the names of people and the days their numbers, one after the other, because the same person and the same day keep one: it says for the value at `index`
 * its number, and the last number of the count then. It knows what the encrypted values say, and the database does not.
 */
export type NumberValues = (kind: ContentKind, known: readonly HiddenValueRow[], last: number) => (index: number) => { number: number; last: number }

/**
 * Those of the values that the case knows. Both lists are laid on one another and grouped, so the time grows with their length only. A file of 10,000 people hides
 * 50,000 values of a new case at once. The database has not counted them by then, takes them for a few, and in a join would compare each one with all the others:
 * that took more than a minute.
 */
async function knownValues(tx: AreaTx, caseId: string, values: readonly NewHiddenValue[]): Promise<Map<string, HiddenValueRef>> {
  const wanted = values.flatMap(({ kind, digests }) => digests.map((digest) => ({ kind, digest })))
  const rows = await sqlOf(tx)<HiddenValueRef & { digest: string }>`
    select kind, max(number) as number, digest from (
      select kind, number, digest from hidden_values where area_id = ${tx.area} and case_id = ${caseId}
      union all
      select w.kind, null, w.digest from jsonb_to_recordset(${JSON.stringify(wanted)}::text::jsonb) as w (kind text, digest text)
    ) as known_and_wanted
    group by kind, digest having count(number) > 0 and count(*) > count(number)`
  return new Map(all(rows).map(({ digest, kind, number }) => [digest, { kind, number }]))
}

/**
 * The numbers of these values in their case, in their order, and the letters of the case. A value that the case knows keeps
 * its number. `tag` is taken for a case that has no letters yet. No value may be in the list twice.
 */
export async function hideValues(
  tx: AreaTx,
  { caseId, tag, values, numberValues, at }: { caseId: string; tag: string; values: readonly NewHiddenValue[]; numberValues?: NumberValues; at: Date },
): Promise<{ tag: string; values: HiddenValueRef[] }> {
  const sql = sqlOf(tx)
  const find = (known: ReadonlyMap<string, HiddenValueRef>, value: NewHiddenValue) => value.digests.map((digest) => known.get(digest)).find((ref) => ref !== undefined)

  // mostly the case knows them all, and nobody has to wait for anybody
  let known = await knownValues(tx, caseId, values)
  if (values.length > 0 && values.every((value) => find(known, value))) {
    const signs = one(await sql<{ tag: string }>`select tag from case_signs where area_id = ${tx.area} and case_id = ${caseId}`)
    return { tag: signs!.tag, values: values.map((value) => find(known, value)!) }
  }
  // the update that changes nothing locks the row: two programs give their numbers one after the other
  const [signs] = await sql<{ tag: string; counts: string }>`
    insert into case_signs as s (area_id, case_id, tag) values (${tx.area}, ${caseId}, ${tag})
    on conflict (area_id, case_id) do update set tag = s.tag returning tag, counts::text as counts`
  known = await knownValues(tx, caseId, values)
  const counts = JSON.parse(signs!.counts) as Partial<Record<ContentKind, number>>
  const isNew = (value: NewHiddenValue) => find(known, value) === undefined
  const numbers = new Map<ContentKind, ReturnType<NumberValues>>()
  for (const kind of SEVERAL) if (numberValues && values.some((value) => value.kind === kind && isNew(value))) numbers.set(kind, numberValues(kind, await allOfKind(tx, caseId, kind), counts[kind] ?? 0))
  const added: Array<HiddenValueRef & { digest: string; ciphertext: string; keyId: string }> = []
  const refs = values.map((value, index): HiddenValueRef => {
    const old = find(known, value)
    if (old) return old
    const { number, last } = numbers.get(value.kind)?.(index) ?? { number: (counts[value.kind] ?? 0) + 1, last: (counts[value.kind] ?? 0) + 1 }
    counts[value.kind] = last
    added.push({ kind: value.kind, number, digest: value.digests[0]!, ciphertext: Buffer.from(value.ciphertext).toString('hex'), keyId: value.keyId })
    return { kind: value.kind, number }
  })
  if (added.length > 0) {
    // the personal data of the case was deleted: a sign is given, and nobody keeps what it stands for
    await sql`
      insert into hidden_values (area_id, case_id, kind, number, digest, ciphertext, key_id, hidden_at)
      select ${tx.area}, ${caseId}, v.kind, v.number, v.digest, decode(v.ciphertext, 'hex'), v."keyId", ${at}
      from jsonb_to_recordset(${JSON.stringify(added)}::text::jsonb) as v (kind text, number int, digest text, ciphertext text, "keyId" text)
      where not exists (select from cases where area_id = ${tx.area} and id = ${caseId} and data_key_destroyed_at is not null)`
    await sql`update case_signs set counts = ${JSON.stringify(counts)}::text::jsonb where area_id = ${tx.area} and case_id = ${caseId}`
  }
  return { tag: signs!.tag, values: refs }
}

async function allOfKind(tx: AreaTx, caseId: string, kind: ContentKind): Promise<HiddenValueRow[]> {
  return all(await sqlOf(tx)<HiddenValueRow>`
    select v.kind, v.number, s.tag, v.ciphertext, v.key_id as "keyId"
    from hidden_values v join case_signs s on s.area_id = v.area_id and s.case_id = v.case_id
    where v.area_id = ${tx.area} and v.case_id = ${caseId} and v.kind = ${kind} order by v.number`)
}

/** The days that a case hides, the newest first, still encrypted. */
export async function listDaysOfCase(tx: AreaTx, caseId: string, most: number): Promise<HiddenValueRow[]> {
  return all(await sqlOf(tx)<HiddenValueRow>`
    select v.kind, v.number, s.tag, v.ciphertext, v.key_id as "keyId"
    from hidden_values v join case_signs s on s.area_id = v.area_id and s.case_id = v.case_id
    where v.area_id = ${tx.area} and v.case_id = ${caseId} and v.kind = 'date' order by v.number desc limit ${most}`)
}

export type CaseMoveRow = Pick<HiddenValueRow, 'tag' | 'ciphertext' | 'keyId'>
/**
 * By how many days the days of a case are moved, still encrypted. `fresh`: taken by a case that has none yet. Null: it has none, no value of it was hidden yet,
 * or its personal data was deleted.
 */
export async function getCaseMove(tx: AreaTx, caseId: string, fresh?: { digest: string; ciphertext: Uint8Array; keyId: string; at: Date }): Promise<CaseMoveRow | null> {
  const sql = sqlOf(tx)
  if (fresh) {
    await sql`
      insert into hidden_values (area_id, case_id, kind, number, digest, ciphertext, key_id, hidden_at)
      select s.area_id, s.case_id, 'moved_by', 1, ${fresh.digest}, decode(${Buffer.from(fresh.ciphertext).toString('hex')}, 'hex'), ${fresh.keyId}, ${fresh.at} from case_signs s
      where s.area_id = ${tx.area} and s.case_id = ${caseId}
        and not exists (select from cases where area_id = ${tx.area} and id = ${caseId} and data_key_destroyed_at is not null)
      on conflict do nothing`
  }
  return one(await sql<CaseMoveRow>`
    select s.tag, v.ciphertext, v.key_id as "keyId" from hidden_values v join case_signs s on s.area_id = v.area_id and s.case_id = v.case_id
    where v.area_id = ${tx.area} and v.case_id = ${caseId} and v.kind = 'moved_by'`)
}

/** Those of the values that the case has. Grouped, as in `knownValues`: a step that writes a file of 10,000 people asks for 50,000 of them. */
export async function getHiddenValues(tx: AreaTx, caseId: string, refs: readonly HiddenValueRef[]): Promise<HiddenValueRow[]> {
  const rows = await sqlOf(tx)<HiddenValueRow>`
    select v.kind, v.number, s.tag, v.ciphertext, v."keyId" from case_signs s cross join (
      select kind, number, (array_agg(ciphertext) filter (where ciphertext is not null))[1] as ciphertext, max(key_id) as "keyId" from (
        select kind, number, ciphertext, key_id from hidden_values where area_id = ${tx.area} and case_id = ${caseId}
        union all
        select r.kind, r.number, null, null from jsonb_to_recordset(${JSON.stringify(refs)}::text::jsonb) as r (kind text, number int)
      ) as known_and_wanted
      group by kind, number having count(key_id) > 0 and count(*) > count(key_id)
    ) v
    where s.area_id = ${tx.area} and s.case_id = ${caseId}`
  return all(rows)
}

/** Deletes these values of a case. Their signs mean nothing any more, and no other value gets them. */
export async function dropHiddenValues(tx: AreaTx, caseId: string, refs: readonly HiddenValueRef[]): Promise<void> {
  await sqlOf(tx)`
    delete from hidden_values v using jsonb_to_recordset(${JSON.stringify(refs)}::text::jsonb) as r (kind text, number int)
    where v.area_id = ${tx.area} and v.case_id = ${caseId} and v.kind = r.kind and v.number = r.number`
}

/** Deletes the values of a case. Its letters and its numbers stay, so no new value gets an old sign. Returns how many. */
export async function forgetHiddenValues(tx: AreaTx, caseId: string): Promise<number> {
  return (await sqlOf(tx)`delete from hidden_values where area_id = ${tx.area} and case_id = ${caseId} returning number`).length
}

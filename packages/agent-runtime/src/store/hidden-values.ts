/**
 * What the signs of the content checks stand for (SHP-3). The values come here encrypted, with a digest for each key of the
 * installation, by which the same value is found again (`../content-checks/stored-hidden-values.ts`).
 */
import type { ContentKind } from '../contracts/content.ts'
import { all, one, sqlOf, type AreaTx } from './internal.ts'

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

/**
 * Gives the names of people their numbers, one after the other, because the same person keeps one: it says for the value at `index` its number,
 * and the last number of the count then. It knows what the encrypted names say, and the database does not.
 */
export type NumberPeople = (known: readonly HiddenValueRow[], last: number) => (index: number) => { number: number; last: number }

async function knownValues(tx: AreaTx, caseId: string, digests: readonly string[]): Promise<Map<string, HiddenValueRef>> {
  const rows = await sqlOf(tx)<HiddenValueRef & { digest: string }>`
    select kind, number, digest from hidden_values
    where area_id = ${tx.area} and case_id = ${caseId} and digest in (select jsonb_array_elements_text(${JSON.stringify(digests)}::text::jsonb))`
  return new Map(all(rows).map(({ digest, kind, number }) => [digest, { kind, number }]))
}

/**
 * The numbers of these values in their case, in their order, and the letters of the case. A value that the case knows keeps
 * its number. `tag` is taken for a case that has no letters yet. No value may be in the list twice.
 */
export async function hideValues(
  tx: AreaTx,
  { caseId, tag, values, numberPeople, at }: { caseId: string; tag: string; values: readonly NewHiddenValue[]; numberPeople?: NumberPeople; at: Date },
): Promise<{ tag: string; values: HiddenValueRef[] }> {
  const sql = sqlOf(tx)
  const digests = values.flatMap((value) => value.digests)
  const find = (known: ReadonlyMap<string, HiddenValueRef>, value: NewHiddenValue) => value.digests.map((digest) => known.get(digest)).find((ref) => ref !== undefined)

  // mostly the case knows them all, and nobody has to wait for anybody
  let known = await knownValues(tx, caseId, digests)
  if (values.length > 0 && values.every((value) => find(known, value))) {
    const signs = one(await sql<{ tag: string }>`select tag from case_signs where area_id = ${tx.area} and case_id = ${caseId}`)
    return { tag: signs!.tag, values: values.map((value) => find(known, value)!) }
  }
  // the update that changes nothing locks the row: two programs give their numbers one after the other
  const [signs] = await sql<{ tag: string; counts: string }>`
    insert into case_signs as s (area_id, case_id, tag) values (${tx.area}, ${caseId}, ${tag})
    on conflict (area_id, case_id) do update set tag = s.tag returning tag, counts::text as counts`
  known = await knownValues(tx, caseId, digests)
  const counts = JSON.parse(signs!.counts) as Partial<Record<ContentKind, number>>
  const isNew = (value: NewHiddenValue) => find(known, value) === undefined
  const people = numberPeople && values.some((value) => value.kind === 'name' && isNew(value)) ? numberPeople(await namesOf(tx, caseId), counts.name ?? 0) : null
  const added: Array<HiddenValueRef & { digest: string; ciphertext: string; keyId: string }> = []
  const refs = values.map((value, index): HiddenValueRef => {
    const old = find(known, value)
    if (old) return old
    const { number, last } = value.kind === 'name' && people ? people(index) : { number: (counts[value.kind] ?? 0) + 1, last: (counts[value.kind] ?? 0) + 1 }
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

async function namesOf(tx: AreaTx, caseId: string): Promise<HiddenValueRow[]> {
  return all(await sqlOf(tx)<HiddenValueRow>`
    select v.kind, v.number, s.tag, v.ciphertext, v.key_id as "keyId"
    from hidden_values v join case_signs s on s.area_id = v.area_id and s.case_id = v.case_id
    where v.area_id = ${tx.area} and v.case_id = ${caseId} and v.kind = 'name' order by v.number`)
}

/** Those of the values that the case has. */
export async function getHiddenValues(tx: AreaTx, caseId: string, refs: readonly HiddenValueRef[]): Promise<HiddenValueRow[]> {
  const rows = await sqlOf(tx)<HiddenValueRow>`
    select v.kind, v.number, s.tag, v.ciphertext, v.key_id as "keyId"
    from hidden_values v join case_signs s on s.area_id = v.area_id and s.case_id = v.case_id
    where v.area_id = ${tx.area} and v.case_id = ${caseId}
      and (v.kind, v.number) in (select r.kind, r.number from jsonb_to_recordset(${JSON.stringify(refs)}::text::jsonb) as r (kind text, number int))`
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

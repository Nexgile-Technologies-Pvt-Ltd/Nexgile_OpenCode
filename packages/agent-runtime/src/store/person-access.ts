/** The access of people to business systems with their own accounts, and the runs that wait for it (GTW-7). */
import type { AccessRow } from './area-access.ts'
import { all, one, sqlOf, type AreaTx } from './internal.ts'

export interface PersonAccessRow extends AccessRow {
  connection: string
  personId: string
}

type Raw = Omit<PersonAccessRow, 'sealed'> & { ciphertext: Uint8Array | null; keyId: string | null }
const toRow = ({ ciphertext, keyId, ...row }: Raw): PersonAccessRow => ({ ...row, sealed: ciphertext && keyId !== null ? { ciphertext: new Uint8Array(ciphertext), keyId } : null })

/** The person has agreed: from now on it is ready. */
export async function putPersonAccess(tx: AreaTx, access: { connection: string; personId: string; sealed: NonNullable<PersonAccessRow['sealed']>; at: Date }): Promise<void> {
  await sqlOf(tx)`
    insert into person_access (area_id, connection, person_id, state, ciphertext, key_id, connected_at, changed_at)
    values (${tx.area}, ${access.connection}, ${access.personId}, 'ready', ${access.sealed.ciphertext}, ${access.sealed.keyId}, ${access.at}, ${access.at})
    on conflict (area_id, connection, person_id) do update set
      state = 'ready', ciphertext = excluded.ciphertext, key_id = excluded.key_id, connected_at = excluded.connected_at, changed_at = excluded.changed_at`
}

/** `hold`: nobody else reads or changes it to the end of the transaction, so that two programs never use one refresh token. */
export async function getPersonAccess(tx: AreaTx, connection: string, personId: string, { hold = false }: { hold?: boolean } = {}): Promise<PersonAccessRow | null> {
  const sql = sqlOf(tx)
  // read only when it is held: the row can be another one after the wait
  if (hold) await sql`select 1 from person_access where area_id = ${tx.area} and connection = ${connection} and person_id = ${personId} for update`
  const row = one(
    await sql<Raw>`
      select connection, person_id as "personId", state, ciphertext, key_id as "keyId", connected_at as "connectedAt", changed_at as "changedAt"
      from person_access where area_id = ${tx.area} and connection = ${connection} and person_id = ${personId}`,
  )
  return row && toRow(row)
}

/** New tokens in place of the old ones, or the end of the access: then nothing of them is kept. Only for one that is ready. */
export async function changePersonAccess(tx: AreaTx, connection: string, personId: string, change: { sealed: NonNullable<PersonAccessRow['sealed']> } | { end: 'over' | 'taken_back' }, at: Date): Promise<boolean> {
  const sealed = 'sealed' in change ? change.sealed : null
  const rows = await sqlOf(tx)`
    update person_access set state = ${'end' in change ? change.end : 'ready'}, ciphertext = ${sealed?.ciphertext ?? null}, key_id = ${sealed?.keyId ?? null}, changed_at = ${at}
    where area_id = ${tx.area} and connection = ${connection} and person_id = ${personId} and state = 'ready' returning person_id`
  return rows.length > 0
}

/** With what is encrypted: a list says how it stands with each, and asks for none of them once more. */
export async function listPersonAccess(tx: AreaTx, personId: string): Promise<PersonAccessRow[]> {
  const rows = await sqlOf(tx)<Raw>`
    select connection, person_id as "personId", state, ciphertext, key_id as "keyId", connected_at as "connectedAt", changed_at as "changedAt"
    from person_access where area_id = ${tx.area} and person_id = ${personId} order by connection`
  return rows.map(toRow)
}

/** How many people have an account connected now, for each connection that anybody has. */
export async function countPersonAccess(tx: AreaTx): Promise<Map<string, number>> {
  const rows = await sqlOf(tx)<{ connection: string; people: number }>`select connection, count(*)::int as people from person_access where area_id = ${tx.area} and state = 'ready' group by connection`
  return new Map(rows.map(({ connection, people }) => [connection, people]))
}

/** Deletes the access of everybody who was turned off or has no role in the area any more. */
export async function deleteAccessOfGone(tx: AreaTx): Promise<Array<{ connection: string; personId: string }>> {
  return all(await sqlOf(tx)<{ connection: string; personId: string }>`
    delete from person_access a where a.area_id = ${tx.area}
      and not exists (select 1 from people p join area_roles r on r.person_id = p.id and r.area_id = a.area_id where p.id = a.person_id and p.deactivated_at is null)
    returning connection, person_id as "personId"`)
}

/** The question of a run that waits until this person has connected their account. */
export async function addAccessQuestion(tx: AreaTx, question: { questionId: string; connection: string; personId: string }): Promise<void> {
  await sqlOf(tx)`
    insert into access_questions (area_id, question_id, connection, person_id) values (${tx.area}, ${question.questionId}, ${question.connection}, ${question.personId}) on conflict do nothing`
}

/** The connection of which this question wants the account of a person. Null: it asks for something else. */
export async function connectionAskedFor(tx: AreaTx, questionId: string): Promise<string | null> {
  const [row] = await sqlOf(tx)<{ connection: string }>`select connection from access_questions where area_id = ${tx.area} and question_id = ${questionId}`
  return row?.connection ?? null
}

/** The open questions of runs that wait for this person to connect their account. */
export async function listAccessQuestions(tx: AreaTx, of: { connection: string; personId: string }): Promise<string[]> {
  return idsOf(await sqlOf(tx)<{ id: string }>`
    select q.id from access_questions a join questions q on q.area_id = a.area_id and q.id = a.question_id
    where a.area_id = ${tx.area} and q.state = 'open' and a.connection = ${of.connection} and a.person_id = ${of.personId} order by q.id`)
}

/** The open questions to people who were turned off or have no role in the area any more. */
export async function listAccessQuestionsOfGone(tx: AreaTx): Promise<string[]> {
  return idsOf(await sqlOf(tx)<{ id: string }>`
    select q.id from access_questions a join questions q on q.area_id = a.area_id and q.id = a.question_id
    where a.area_id = ${tx.area} and q.state = 'open'
      and not exists (select 1 from people p join area_roles r on r.person_id = p.id and r.area_id = a.area_id where p.id = a.person_id and p.deactivated_at is null)
    order by q.id`)
}

const idsOf = (rows: ReadonlyArray<{ id: string }>): string[] => rows.map(({ id }) => id)

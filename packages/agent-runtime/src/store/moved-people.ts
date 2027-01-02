/**
 * A company takes another sign-in service, or the same one gets another address (docs/agents/change-sign-in.md, #2215).
 *
 * A person is who the sign-in service says, by its number for them. Another service gives everybody another number, so each of them would be somebody new here:
 * without their roles, their work and what waits for them, and able to approve what they have asked for themselves the day before. So whoever comes for the
 * first time through the new service is looked for among the people of the one before, in the way that the settings name: by the number, when the service gives
 * everybody the same one, or by the address that both services say is theirs. In the directory of Microsoft Entra everybody has one number in all its
 * applications, so there nobody has to say anything.
 *
 * An address says least: when somebody leaves, a new colleague gets it. So it finds only who was here lately, has not left, and is the only one who has it; and
 * it counts until the day that the settings name.
 */
import { hasLeftNow, endSignInsOf } from './admin.ts'
import { all, one, partOf, sqlOf, type AdminTx } from './internal.ts'

/** The sign-in service of before. `number`: everybody has the same number at the new one. `address`: both say the same address of them, and this counts until then. */
export type FormerService = { issuer: string } & ({ people: 'number' } | { people: 'address'; until: Date })

/** Who was not here for so long is not found by their address any more: it can be somebody else's by now. */
export const LAST_HERE_MS = 180 * 86_400_000

/** Who comes through the service of today. `email`: only when the service says that it is theirs. */
export interface Arriving {
  issuer: string
  subject: string
  email: string | null
  directoryId: string | null
}

export type Found =
  | { kind: 'moved'; person: string; by: 'directory' | 'number' | 'address'; from: string; areas: string[] }
  /** Somebody of the service before has the address, and nobody can say that it is this one. So this is a new person. */
  | { kind: 'not'; why: 'left' | 'long_ago' | 'several'; from: string; people: string[] }

/**
 * Makes the person of before the one who comes now, who was never here through the service of today. Their sessions of before end. Null: they were here
 * already, or nobody of before fits. In a transaction of its own, because the record of several areas is written in it.
 */
export async function moveFormerPerson(tx: AdminTx, who: Arriving, formerly: readonly FormerService[], at: Date): Promise<Found | null> {
  const sql = sqlOf(tx)
  const part = partOf(tx)
  const { issuer, subject, email, directoryId } = who
  // two browsers of one person can come at the same moment: the second one finds them here
  await sql`select pg_advisory_xact_lock(hashtextextended(${`person ${issuer} ${subject}`}, 0))`
  if (one(await sql`select 1 from people where issuer = ${issuer} and subject = ${subject}`)) return null

  const move = async (row: { id: string; issuer: string } | null, by: 'directory' | 'number' | 'address'): Promise<Found | null> => {
    if (!row) return null
    const moved = one(await sql<{ id: string }>`update people set issuer = ${issuer}, subject = ${subject} where id = ${row.id} and issuer = ${row.issuer} returning id`)
    if (!moved) return null
    await endSignInsOf(tx, row.id, at)
    const areas = all(await sql<{ area: string }>`select distinct area_id as area from area_roles where person_id = ${row.id} order by area_id`).map(({ area }) => area)
    return { kind: 'moved', person: row.id, by, from: row.issuer, areas }
  }

  if (directoryId !== null) {
    const services = JSON.stringify([issuer, ...formerly.map((one) => one.issuer)])
    const row = one(await sql<{ id: string; issuer: string }>`
      select id, issuer from people where directory_id = ${directoryId} and issuer in (select jsonb_array_elements_text(${services}::text::jsonb)) order by last_seen_at desc nulls last, id limit 1 for update`)
    const found = await move(row, 'directory')
    if (found) return found
  }
  for (const before of formerly) {
    if (before.people === 'number') {
      const found = await move(one(await sql<{ id: string; issuer: string }>`select id, issuer from people where issuer = ${before.issuer} and subject = ${subject} for update`), 'number')
      if (found) return found
      continue
    }
    if (email === null || at >= before.until) continue
    const rows = all(await sql<{ id: string; issuer: string; hasLeft: boolean; wasHere: boolean }>`
      select p.id, p.issuer, coalesce(p.last_seen_at, p.created_at) >= ${new Date(at.getTime() - LAST_HERE_MS)} as "wasHere",
        p.deactivated_at is not null or (not exists (select from area_roles r where r.person_id = p.id) and exists (select from areas a where ${hasLeftNow(tx, part`a.id`, part`p.id`)})) as "hasLeft"
      from people p where p.issuer = ${before.issuer} and lower(p.email) = lower(${email}) and address_taken_at(p) is null order by p.id for update of p`)
    if (rows.length === 0) continue
    const not = (why: 'left' | 'long_ago' | 'several'): Found => ({ kind: 'not', why, from: before.issuer, people: rows.map(({ id }) => id) })
    if (rows.length > 1) return not('several')
    const [row] = rows
    if (row!.hasLeft) return not('left')
    if (!row!.wasHere) return not('long_ago')
    const found = await move(row!, 'address')
    if (found) return found
  }
  return null
}

/** The sessions of everybody who came through another service than this one end: nobody can ask that one any more who they are. Gives how many. */
export async function endSignInsOfOthers(tx: AdminTx, issuer: string, at: Date): Promise<number> {
  return (await sqlOf(tx)`update sign_ins s set ended_at = ${at} from people p where s.ended_at is null and s.ends_at > ${at} and p.id = s.person_id and p.issuer <> ${issuer} returning s.id`).length
}

/** The sign-in services whose people were here lately, except these. Empty, when somebody came through the one of today (`issuer`) already. */
export async function listServicesOfBefore(tx: AdminTx, { issuer, except, since }: { issuer: string; except: readonly string[]; since: Date }): Promise<Array<{ issuer: string; people: number }>> {
  return all(await sqlOf(tx)<{ issuer: string; people: number }>`
    select issuer, count(*)::int as people from people
    where coalesce(last_seen_at, created_at) >= ${since} and issuer not in (select jsonb_array_elements_text(${JSON.stringify([issuer, ...except])}::text::jsonb)) and not exists (select from people where issuer = ${issuer})
    group by issuer order by max(coalesce(last_seen_at, created_at)) desc`)
}

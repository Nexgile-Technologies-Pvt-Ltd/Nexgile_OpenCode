/**
 * The last step before a copy of the Runtime goes to another company (docs/agents/part-of-a-company.md): what is of the whole Runtime and not of an area goes out of it. Only with the login of
 * the owner of the tables, as `delete-area.ts`: the program may not delete a rule of the organisation, and so somebody who has broken into it cannot either.
 */
import { SQL } from 'bun'
import { openingError } from './errors.ts'
import { forgetPeople, type Inside } from './forget-people.ts'
import { type AdminTx, sqlOf } from './internal.ts'

export type HandedOver =
  | { kind: 'handed_over'; designs: number; rules: number; trust: number; people: number }
  /** The login of the owner leads to another Runtime, or this one was not set apart. */
  | { kind: 'another_database' | 'not_apart' }
  | { kind: 'not_the_owner' }

/** `life`: that of the installation, which no other database has. */
export async function handOverRows(ownerUrl: string, { life }: { life: string }): Promise<HandedOver> {
  const sql = new SQL(ownerUrl, { max: 1, connectionTimeout: 10 })
  const inside: Inside = <T>(work: (tx: SQL) => Promise<T>, what = '*') => sql.begin(async (tx) => {
    await tx`select set_config('agent_runtime.area_id', ${what}, true)`
    return work(tx as unknown as SQL)
  }) as Promise<T>
  try {
    const [found] = (await inside((tx) => tx`
      select life = ${life} as "isSame", apart_at is not null as "isApart", pg_has_role(c.relowner, 'usage') as "isOwner" from installation, pg_class c where c.oid = 'installation'::regclass`)) as unknown as { isSame: boolean; isApart: boolean; isOwner: boolean }[]
    if (!found?.isSame) return { kind: 'another_database' }
    if (!found.isApart) return { kind: 'not_apart' }
    if (!found.isOwner) return { kind: 'not_the_owner' }
    const gone = await inside(async (tx) => {
      const count = async (deleted: Promise<unknown>): Promise<number> => ((await deleted) as { count: number }).count
      const [rules, trust, designs] = [await count(tx`delete from organization_rules`), await count(tx`delete from studio_trust`), await count(tx`delete from mail_designs`)]
      // the next change is the first one again, and the record of each area gets it
      await tx`update areas set organization_rules = 0, studio_trust = 0 where organization_rules > 0 or studio_trust > 0`
      // nobody gives the name of an area of the other company again
      await tx`delete from areas where deleted_at is not null`
      return { rules, trust, designs }
    })
    return { kind: 'handed_over', ...gone, people: await forgetPeople(inside) }
  } catch (err) {
    throw openingError(err, 'the tables')
  } finally {
    await sql.close().catch(() => {})
  }
}

/** What a copy has beside its areas, before it goes to another company. */
export interface OfNoArea {
  designs: number
  rules: number
  trust: number
  /** All who stand in it with their name. */
  people: number
  /** The keys of the settings that were in use before it was set apart. */
  keysOfFirst: string[]
}
export async function ofNoArea(tx: AdminTx): Promise<OfNoArea> {
  const [row] = await sqlOf(tx)<Omit<OfNoArea, 'keysOfFirst'> & { keys: string }>`
    select (select count(*)::int from mail_designs) as designs, (select count(*)::int from organization_rules) as rules, (select count(*)::int from studio_trust) as trust, (select count(*)::int from people) as people,
      (select coalesce(jsonb_agg(k.name order by k.name), '[]') from encryption_keys k, installation i where coalesce(k.in_use_since, k.known_since) < i.apart_at)::text as keys`
  const { keys, ...counts } = row!
  return { ...counts, keysOfFirst: JSON.parse(keys) as string[] }
}

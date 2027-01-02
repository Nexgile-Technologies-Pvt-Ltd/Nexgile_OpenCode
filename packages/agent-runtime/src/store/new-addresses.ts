/**
 * Everybody in the company gets another email address (docs/agents/change-sign-in.md, #2215): the company has another name, or belongs to another one now.
 *
 * The sign-in service says the address of a person when they come. Until then they are written to at the address of before, and when another sign-in service comes
 * on the same day, nobody is found by their address any more. Whoever runs the Runtime has a list of both, and it says who somebody is: so only a person who has the
 * address of before, and has it alone, gets the new one, and nobody gets one that somebody else here has.
 */
import { all, sqlOf, type AdminTx } from './internal.ts'

export interface AddressChange {
  before: string
  now: string
}

/**
 * `new`: whoever has the address of before gets the new one. `has_it`: nobody has the one of before, and somebody has the new one. `nobody`: neither of them is known here.
 * `several`: two accounts of one sign-in service have the one of before, so nobody can say whose the new one is. `taken`: somebody else has the new one.
 */
export type AddressState = 'new' | 'has_it' | 'nobody' | 'several' | 'taken'
/** `people`: who has the address of before. Two, when somebody came through two sign-in services. */
export type AddressLook<C extends AddressChange = AddressChange> = C & { state: AddressState; people: Array<{ id: string; areas: string[] }> }

/** What becomes of each line, in a list that names no address twice on one side. `write`: changes it too; else everything stays as it is. */
export async function takeNewAddresses<C extends AddressChange>(tx: AdminTx, changes: readonly C[], { at, write }: { at: Date; write: boolean }): Promise<Array<AddressLook<C>>> {
  const sql = sqlOf(tx)
  const asked = JSON.stringify(changes.flatMap(({ before, now }) => [before.toLowerCase(), now.toLowerCase()]))
  // `any(array(…))`: the database goes by the index then, also when it has not counted its people yet
  const known = all(await sql<{ id: string; issuer: string; address: string; areas: string[]; isClosed: boolean }>`
    select p.id, p.issuer, lower(p.email) as address, p.deactivated_at is not null as "isClosed", array(select distinct r.area_id from area_roles r where r.person_id = p.id order by 1) as areas from people p
    where lower(p.email) = any(array(select jsonb_array_elements_text(${asked}::text::jsonb))) and p.issuer not in ('nexgile', 'visitors')
    order by p.id for update of p`)
  // whose account is closed has no part in it, and neither has somebody whose address is a colleague's by now: asked only of those who share one
  const shared = [...Map.groupBy(known, ({ issuer, address }) => `${address} ${issuer}`).values()].flatMap((those) => (those.length > 1 ? those.map(({ id }) => id) : []))
  const gone = new Set(shared.length === 0 ? [] : all(await sql<{ id: string }>`
    select p.id from people p where p.id = any(array(select jsonb_array_elements_text(${JSON.stringify(shared)}::text::jsonb))) and address_taken_at(p) is not null`).map(({ id }) => id))
  const byAddress = Map.groupBy(known.filter(({ id, isClosed }) => !isClosed && !gone.has(id)), ({ address }) => address)
  const looked = changes.map(({ ...line }): AddressLook<C> => {
    const [had, has] = [byAddress.get(line.before.toLowerCase()) ?? [], byAddress.get(line.now.toLowerCase()) ?? []]
    const isSame = line.before.toLowerCase() === line.now.toLowerCase()
    if (had.length === 0 || isSame) return { ...line, state: has.length > 0 ? 'has_it' : 'nobody', people: [] }
    return { ...line, state: new Set(had.map(({ issuer }) => issuer)).size < had.length ? 'several' : 'new', people: had.map(({ id, areas }) => ({ id, areas })) }
  })
  // somebody who gets another address themselves leaves theirs to the next one. One line that stays as it is can keep others from theirs
  for (let found = true; found; ) {
    const leave = new Set(looked.flatMap(({ state, people }) => (state === 'new' ? people.map(({ id }) => id) : [])))
    const kept = looked.filter(({ state, now }) => state === 'new' && byAddress.get(now.toLowerCase())?.some(({ id }) => !leave.has(id)))
    for (const line of kept) line.state = 'taken'
    found = kept.length > 0
  }
  if (write) {
    const rows = JSON.stringify(looked.flatMap(({ state, people, now }) => (state === 'new' ? people.map(({ id }) => ({ id, email: now })) : [])))
    await sql`update people p set email = n.email, email_since = ${at} from jsonb_to_recordset(${rows}::text::jsonb) as n(id text, email text) where p.id = n.id`
  }
  return looked
}

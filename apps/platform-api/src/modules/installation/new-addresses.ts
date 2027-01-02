/**
 * Everybody in the company gets another email address (docs/cloud/single-customer.md, "Another email address for everybody", #2215), in an installation for one
 * customer. The sign-in says the address of a person when they come. Until then the platform writes to the one of before, and when another sign-in service comes on
 * the same day, nobody is found by their address (identity/own-sign-in.ts). So whoever runs the installation gives it a list of both:
 * `bun run admin installation addresses`.
 *
 * - Only an account that has the address of before gets the new one, and none gets one that another account here has. It stays as proved as it was.
 * - An invitation that nobody has taken yet is for the new address from now on. The link in it stays the same.
 * - All of the list or nothing. Who it was stands in the audit log, by their numbers, without an address.
 */
import { readFileSync } from 'node:fs'
import { type NewAddress, readNewAddresses } from '@nexgile/agent-spec/new-addresses'
import type { Db, Tx } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'

/** `new`: the account gets it. `has_it`: nobody has the one of before, and somebody the new one. `nobody`: no account has either. `taken`: another account has the new one. */
export type AddressState = 'new' | 'has_it' | 'nobody' | 'taken'
export interface AddressesTaken {
  lines: Array<NewAddress & { state: AddressState }>
  /** Open invitations that are for a new address now, or would be. */
  invitations: number
}

/** What the command refuses, in words for whoever runs it. */
export class NewAddressesError extends Error {
  override readonly name = 'NewAddressesError'
}

/** So many people stand in one entry of the audit log. */
export const PEOPLE_IN_ONE_ENTRY = 100

/** What becomes of each line. `write`: changes it too; else everything stays as it is. */
export async function takeNewAddresses(
  db: Db,
  list: readonly NewAddress[],
  o: { write: boolean; operator: string; audit: AuditSink; now?: () => Date },
): Promise<AddressesTaken> {
  return db.system(
    'installation',
    async (tx): Promise<AddressesTaken> => {
      const asked = JSON.stringify([...new Set(list.flatMap(({ before, now }) => [before.toLowerCase(), now.toLowerCase()]))])
      // a closed account keeps its address from others, and gets no new one: whoever had it has left
      const accounts = await tx.named('installation.addresses_look')<{ id: string; address: string; is_closed: boolean }>`
        select id::text as id, lower(primary_email::text) as address, disabled_at is not null as is_closed from users
        where primary_email = any(array(select value::citext from jsonb_array_elements_text(${asked}::text::jsonb) value)) and deleted_at is null order by id for update`
      const holder = new Map(accounts.map((one) => [one.address, one]))
      const lines = list.map((line) => {
        const [had, has] = [holder.get(line.before.toLowerCase()), holder.get(line.now.toLowerCase())]
        const isNew = had !== undefined && !had.is_closed && line.before.toLowerCase() !== line.now.toLowerCase()
        return { line, id: had?.id, state: (isNew ? 'new' : has ? 'has_it' : 'nobody') as AddressState }
      })
      // an account that gets another address itself leaves its own to the next one. One that stays as it is can keep others from theirs
      for (let found = true; found; ) {
        const leave = new Set(lines.flatMap(({ state, id }) => (state === 'new' ? [id] : [])))
        const kept = lines.filter(({ state, line }) => state === 'new' && holder.has(line.now.toLowerCase()) && !leave.has(holder.get(line.now.toLowerCase())!.id))
        for (const one of kept) one.state = 'taken'
        found = kept.length > 0
      }
      const given = lines.flatMap(({ state, id, line }) => (state === 'new' ? [{ id: id!, email: line.now }] : []))
      const invited = await openInvitations(tx, list, (o.now ?? (() => new Date()))())
      if (o.write) await write(tx, given, invited, o)
      return { lines: lines.map(({ line, state }) => ({ ...line, state })), invitations: invited.length }
    },
    { name: 'installation.addresses' },
  )
}

interface Invited {
  kind: 'member' | 'guest'
  id: string
  org: string
  email: string
}

/** The invitations that are still open for an address of before, when nobody has invited the new one too. */
async function openInvitations(tx: Tx, list: readonly NewAddress[], at: Date): Promise<Invited[]> {
  const pairs = JSON.stringify(list.filter(({ before, now }) => before.toLowerCase() !== now.toLowerCase()).map(({ before, now }) => ({ before, now })))
  return await tx.named('installation.addresses_invited')<Invited>`
    with n as materialized (select before::citext as before, now from jsonb_to_recordset(${pairs}::text::jsonb) as x(before text, now text)),
      open as materialized (
        select 'member' as kind, id, org_id, null::uuid as project_id, email from invitations where accepted_at is null and revoked_at is null and expires_at > ${at}
        union all select 'guest', id, org_id, project_id, email from guest_invitations where accepted_at is null and revoked_at is null and expires_at > ${at})
    select o.kind, o.id::text as id, o.org_id::text as org, n.now as email from open o join n on n.before = o.email
    where not exists (select 1 from open other where other.kind = o.kind and other.org_id = o.org_id and other.project_id is not distinct from o.project_id and other.email = n.now::citext)
    order by o.kind, o.id`
}

async function write(tx: Tx, given: ReadonlyArray<{ id: string; email: string }>, invited: readonly Invited[], o: { operator: string; audit: AuditSink }): Promise<void> {
  if (given.length === 0 && invited.length === 0) return
  const [org] = await tx.named('installation.addresses_org')<{ id: string }>`select id::text as id from organizations where deleted_at is null and not personal order by created_at, id limit 1`
  // nobody was ever in an organisation here, so nobody has an address that counts, and no audit log could hold it
  if (!org) throw new NewAddressesError('this installation has no organisation yet')
  // two accounts can change their addresses with each other, and an address has one account at each moment
  const people = JSON.stringify(given)
  await tx.named('installation.addresses_leave')`update users set primary_email = null where id = any(array(select (value ->> 'id')::uuid from jsonb_array_elements(${people}::text::jsonb) value))`
  await tx.named('installation.addresses_give')`update users u set primary_email = n.email from jsonb_to_recordset(${people}::text::jsonb) as n(id uuid, email text) where u.id = n.id`
  const of = (kind: Invited['kind']) => JSON.stringify(invited.filter((one) => one.kind === kind))
  await tx.named('installation.addresses_invite')`update invitations i set email = n.email from jsonb_to_recordset(${of('member')}::text::jsonb) as n(id uuid, email text) where i.id = n.id`
  await tx.named('installation.addresses_invite_guests')`update guest_invitations i set email = n.email from jsonb_to_recordset(${of('guest')}::text::jsonb) as n(id uuid, email text) where i.id = n.id`
  for (let from = 0; from === 0 || from < given.length; from += PEOPLE_IN_ONE_ENTRY) {
    await o.audit.record(
      {
        action: 'installation.addresses_changed',
        orgId: org.id,
        actor: { type: 'operator', id: o.operator },
        target: { type: 'organization', id: org.id },
        outcome: 'success',
        details: { people: given.slice(from, from + PEOPLE_IN_ONE_ENTRY).map(({ id }) => id), total: given.length, invitations: invited.length },
      },
      tx,
    )
  }
}

const count = (n: number, one: string, more: string): string => (n === 1 ? `1 ${one}` : `${n} ${more}`)

/** Runs `installation addresses`; the answer is the exit code. 1: somebody of the list did not get their address. */
export async function giveNewAddresses(
  db: Db,
  { list, isSure, operator }: { list: string; isSure: boolean; operator: string },
  { io, audit, input, now }: { io: { out(line: string): void; err(line: string): void }; audit: AuditSink; input: () => Promise<string>; now?: () => Date },
): Promise<number> {
  let text: string
  try {
    text = list === '-' ? await input() : new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(list))
  } catch (err) {
    throw new NewAddressesError(`${list} cannot be read: ${err instanceof TypeError ? 'it is no text in UTF-8' : (err as Error).message}`)
  }
  const read = readNewAddresses(text)
  if (!read.ok) throw new NewAddressesError(`the list cannot be used: ${read.why}`)
  const { lines, invitations } = await takeNewAddresses(db, read.lines, { write: isSure, operator, audit, ...(now ? { now } : {}) })
  const of = (state: AddressState) => lines.filter((line) => line.state === state)
  const [given, has, nobody, taken] = [of('new').length, of('has_it').length, of('nobody').length, of('taken')]
  if (given === 0) io.out(isSure ? 'No account was changed.' : 'No account would change.')
  else io.out(isSure ? `${count(given, 'account has the new address', 'accounts have their new addresses')} now.` : `${count(given, 'account would get the new address', 'accounts would get their new addresses')}.`)
  if (invitations > 0) io.out(isSure ? `${count(invitations, 'open invitation is', 'open invitations are')} for the new address now.` : `${count(invitations, 'open invitation', 'open invitations')} would be for the new address.`)
  if (has > 0) io.out(`${count(has, 'person has', 'people have')} the new address already.`)
  if (nobody > 0) io.out(`${count(nobody, 'person', 'people')} of the list ${nobody === 1 ? 'has' : 'have'} no account here.`)
  for (const { line, before } of taken) io.err(`Line ${line}, ${before}, stays as it is: another account here has the new address already. It can be the same person, who came with it before this list was given: they stay two.`)
  if (!isSure && given + invitations > 0) io.out('Nothing was changed. To change it, give the same command with --sure.')
  return taken.length > 0 ? 1 : 0
}

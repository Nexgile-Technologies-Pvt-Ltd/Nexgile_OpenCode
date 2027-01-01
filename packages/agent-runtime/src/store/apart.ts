/**
 * What a copy of a Runtime gives up when it is set apart from the first one (docs/agents/copies.md): every key of the area, and every thread that leads out of it.
 * A copy of the database has all of it, and would read the same mailboxes, write into the same stores, and take away there what it does not know.
 * Nothing of it is asked, told or ended over there: that all belongs to the Runtime that goes on.
 */
import { type AdminTx, sqlOf } from './internal.ts'

/** What was taken away in one area, in numbers. */
export interface TakenApart {
  /** Keys of business systems, models, addresses, alerts and bots. */
  keys: number
  /** Accounts of people, and of the area, at a business system. */
  accounts: number
  /** Keys of programs, of which nobody would hear any more that they were ended. */
  programs: number
  /** Addresses that are called when something happens. */
  addresses: number
  /** Websites and document systems that a knowledge base reads again by itself. */
  sources: number
  /** People outside the company who were asked something. */
  people: number
  /** Stores and services with a copy of memories, conversations, documents or facts, and machines in an account outside. */
  places: number
}
export const NOTHING_TAKEN: TakenApart = { keys: 0, accounts: 0, programs: 0, addresses: 0, sources: 0, people: 0, places: 0 }

/** By the area. `by`: who set the copy apart. One that is asked a second time finds only what has come since. */
export async function takeApart(tx: AdminTx, { at, by }: { at: Date; by: string }): Promise<Map<string, TakenApart>> {
  const sql = sqlOf(tx)
  const taken = new Map<string, TakenApart>()
  const count = (what: keyof TakenApart, rows: readonly { area: string }[]): void => {
    for (const { area } of rows) {
      const sum = taken.get(area) ?? { ...NOTHING_TAKEN }
      sum[what]++
      taken.set(area, sum)
    }
  }

  count('keys', await sql<{ area: string }>`delete from secrets returning area_id as area`)
  count('keys', await sql<{ area: string }>`delete from channel_secrets returning area_id as area`)
  count('keys', await sql<{ area: string }>`delete from webhook_secrets returning area_id as area`)
  count('keys', await sql<{ area: string }>`delete from alert_secrets returning area_id as area`)
  count('keys', await sql<{ area: string }>`delete from event_secrets returning area_id as area`)
  count('accounts', await sql<{ area: string }>`update person_access set state = 'over', ciphertext = null, key_id = null, changed_at = ${at} where state = 'ready' returning area_id as area`)
  count('accounts', await sql<{ area: string }>`update area_access set state = 'over', ciphertext = null, key_id = null, changed_at = ${at} where state = 'ready' returning area_id as area`)
  count('programs', await sql<{ area: string }>`update access_keys set revoked_at = ${at}, revoked_by = ${by} where revoked_at is null and ends_at > ${at} returning area_id as area`)

  // whoever is called when something happens. First what waits to go there, and then the address
  await sql`update webhook_calls set state = 'not_needed', next_at = null, taken_until = null, ended_at = ${at} where state = 'waits'`
  await sql`delete from a2a_call_backs`
  await sql`delete from run_webhooks`
  count('addresses', await sql<{ area: string }>`update webhooks set off_at = ${at}, off_why = 'person', changed_at = ${at} where off_at is null and removed_at is null returning area_id as area`)
  await sql`update alert_messages set state = 'not_needed', next_at = null, taken_until = null, ended_at = ${at} where state = 'waits'`
  await sql`update use_report_sends set state = 'left_out', next_at = null, taken_until = null, ended_at = ${at} where state = 'waits'`
  await sql`delete from unsent_events`

  // nobody outside hears that the copy needs them no more: the first Runtime still waits for them
  await sql`update outside_mails set result = 'not_needed', next_at = null, ended_at = ${at} where ended_at is null`
  count('people', await sql<{ area: string }>`update outside_people set state = 'closed', next_at = null, wait_until = null, code_hash = null, session_hash = null, session_until = null, link = null, key_id = null, ended_at = ${at} where state = 'asked' returning area_id as area`)
  await sql`delete from outside_domains`

  // what lies in a store or at a service of the company or of somebody else stays there, and the copy knows nothing of it
  await sql`delete from memory_outside`
  await sql`delete from talks_outside`
  count('places', await sql<{ area: string }>`update memory_services set state = 'over', over_at = ${at} where state <> 'over' returning area_id as area`)
  count('places', await sql<{ area: string }>`delete from outside_indexes returning area_id as area`)
  count('places', await sql<{ area: string }>`delete from fact_graphs returning area_id as area`)
  count('places', await sql<{ area: string }>`delete from outside_sessions returning area_id as area`)
  await sql`delete from outside_computers`
  await sql`delete from knowledge_source_channels`
  // where an agent is signed in on a site, and what a worker got for one call
  await sql`update computers set saved = null where saved is not null`
  await sql`update worker_calls set secrets = null, secrets_key = null where secrets is not null`
  count('sources', await sql<{ area: string }>`update knowledge_sources set paused_at = ${at}, paused_by = ${by}, next_at = null where paused_at is null returning area_id as area`)
  await sql`update a2a_talks set state = 'over', look_at = null, changed_at = ${at} where state <> 'over'`
  await sql`delete from connection_checks`
  await sql`delete from connection_proofs`
  // with it, the sign-in service would go on to say in which groups somebody is
  await sql`update sign_ins set refresh_token = null where refresh_token is not null`
  return taken
}

/** Where an installation works, as its programs have said it last. Each is null when none has said it yet. */
export interface Whereabouts {
  /** The address in the browser, as the settings write it. */
  address: string | null
  /** The object store: its kind and its place, without a key. Null for a folder, too. */
  objects: string | null
  /** Since when nobody but a tester works here, and the address of the Runtime that it was copied from. */
  apart: { at: Date; from: string } | null
}

/** Null: no program has worked with this database yet. */
export async function readWhereabouts(tx: AdminTx): Promise<Whereabouts | null> {
  const [row] = await sqlOf(tx)<{ address: string | null; objects: string | null; apartAt: Date | null; apartFrom: string }>`
    select address, objects_at as objects, apart_at as "apartAt", apart_from as "apartFrom" from installation`
  return row ? { address: row.address, objects: row.objects, apart: row.apartAt && { at: row.apartAt, from: row.apartFrom } } : null
}

export async function noteWhereabouts(tx: AdminTx, { address, objects }: { address: string; objects: string | null }): Promise<void> {
  await sqlOf(tx)`update installation set address = ${address}, objects_at = ${objects} where address is distinct from ${address} or objects_at is distinct from ${objects}`
}

export async function noteApart(tx: AdminTx, { at, from }: { at: Date; from: string }): Promise<void> {
  await sqlOf(tx)`update installation set apart_at = ${at}, apart_from = ${from}`
}

/** Whether somebody with this address has signed in here since the copy was set apart. */
export async function hasSignedInSince(tx: AdminTx, email: string, since: Date): Promise<boolean> {
  return (await sqlOf(tx)`select 1 from people p join sign_ins s on s.person_id = p.id where lower(p.email) = lower(${email}) and s.started_at > ${since} limit 1`).length > 0
}

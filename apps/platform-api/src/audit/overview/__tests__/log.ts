/** A made-up audit log for the tests of the overview (SEE-6): an organisation that is two years old, and events that lie where the test wants them. */
import type { SQL } from 'bun'
import type { Db } from '@nexgile/db'
import { sealAll } from '../../sealer.ts'

export const DAY = 86_400_000
export const HOUR = 3_600_000

export interface Event {
  at: Date
  action?: string
  type?: 'user' | 'api_token' | 'runner' | 'system' | 'webhook' | 'anonymous' | 'operator'
  actor?: string | null
  target?: string | null
  targetId?: string | null
  outcome?: 'success' | 'denied' | 'failure'
  ip?: string | null
  details?: Record<string, unknown>
}

export async function madeOrg(db: Db, admin: SQL, options: { made?: Date; timeZone?: string; name?: string } = {}): Promise<string> {
  const id = Bun.randomUUIDv7()
  await db.withOrg(id, (tx) => tx.sql`insert into organizations (id, slug, name) values (${id}, ${`look-${id.slice(-10)}`}, ${options.name ?? 'Overview'})`)
  await admin`update organizations set created_at = ${options.made ?? new Date('2024-06-01T00:00:00Z')}, settings = settings || ${{ timeZone: options.timeZone ?? 'UTC' }}::jsonb where id = ${id}`
  return id
}

/** A person of the organisation, with a name. */
export async function person(admin: SQL, name: string, orgId?: string, role = 'editor'): Promise<string> {
  const id = Bun.randomUUIDv7()
  await admin`insert into users (id, primary_email, display_name) values (${id}, ${`${id}@example.test`}, ${name})`
  if (orgId) await admin`insert into memberships (org_id, user_id, role) values (${orgId}, ${id}, ${role})`
  return id
}

/** Writes the events in the order in which they are given, and seals them unless told otherwise. */
export async function write(db: Db, admin: SQL, orgId: string, events: readonly Event[], { sealed = true } = {}): Promise<string[]> {
  const rows = events.map((event) => ({
    id: Bun.randomUUIDv7(), org_id: orgId, occurred_at: event.at, actor_type: event.type ?? 'user', actor_id: event.actor ?? null, action: event.action ?? 'org.updated',
    target_type: event.target === undefined ? 'organization' : event.target, target_id: event.targetId === undefined ? orgId : event.targetId, outcome: event.outcome ?? 'success',
    ip: event.ip ?? null, details: event.details ?? {},
  }))
  for (let at = 0; at < rows.length; at += 1000) await admin`insert into audit_events ${admin(rows.slice(at, at + 1000))}`
  if (sealed) await sealAll(db, { budgetMs: 60_000 })
  return rows.map(({ id }) => id)
}

/** The same row of numbers each time, so that a test that fails fails again. */
export function dice(seed: number) {
  let state = seed
  const next = () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648
    return state / 2_147_483_648
  }
  return { next, below: (n: number) => Math.floor(next() * n), one: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!, maybe: (share: number) => next() < share }
}

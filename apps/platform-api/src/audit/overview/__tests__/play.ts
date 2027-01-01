/**
 * Plays six weeks of work into the audit log of an organisation of the local stack, with unusual things in the last one, for the browser tests of the overview
 * (SEE-6) and for whoever wants to see the page with something on it:
 *
 *   cd apps/platform-api && bun --env-file=../../infra/.env.local src/audit/overview/__tests__/play.ts <organisation> [people] [events of a week]
 *
 * It says as JSON who is who, and how many events it wrote. Never against a database that others use.
 */
import { SQL } from 'bun'
import { createDb } from '@nexgile/db'
import { countAll } from '../counting.ts'
import { DAY, dice, type Event, HOUR, person, write } from './log.ts'

const [org, howMany = '27', ofAWeek = '4000'] = process.argv.slice(2)
const url = process.env.DATABASE_SYSTEM_URL || process.env.DATABASE_URL
if (!org || !url || !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) throw new Error('Give an organisation, and the database of this machine.')

const admin = new SQL(url, { max: 1 })
const db = await createDb({ url: process.env.DATABASE_URL!, systemUrl: url, env: 'development', poolMax: 2 })
const d = dice(7)
const now = Date.now()
const GERMANY = '193.99.144.80'
const [first, second] = ['Alba Ben Carla Deniz Emre Fatma Gustav Hanna Ines Jonas Katrin Lars Mara Nils Oda Paul Quirin Rosa Sven Tara Uwe Vera Wim Xenia Yara Zoe'.split(' '), ['Arndt', 'Brückner', 'Castro', 'Dahl', 'Engel']]
const names = Array.from({ length: Number(howMany) }, (_, n) => (n === 0 ? 'Lee Sample' : `${first[n % first.length]} ${second[n % second.length]}`))
const people: string[] = []
for (const name of names) people.push(await person(admin, name, org))
const [lee, , , traveller, nightOwl] = people as [string, ...string[]]

async function token(name: string, made: number, facts: { used?: number; rested?: [number, number] } = {}): Promise<string> {
  const id = Bun.randomUUIDv7()
  const [from, until] = facts.rested ?? [null, null]
  await admin`
    insert into api_tokens (id, org_id, kind, user_id, name, display_prefix, token_hash, scopes, created_by, created_at, expires_at, last_used_at, rested_from, rested_until)
    values (${id}, ${org!}, 'personal', ${lee}, ${name}, ${`ngp_${id.slice(-4)}`}, ${crypto.getRandomValues(new Uint8Array(32))}, ${'{audit:read}'}::text[], ${lee}, ${new Date(made)}, ${new Date(now + 300 * DAY)},
      ${facts.used ? new Date(facts.used) : null}, ${from && new Date(from)}, ${until && new Date(until)})`
  return id
}
const oldExport = await token('old-export', now - 300 * DAY, { rested: [now - 216 * DAY, now - 2 * DAY] })
const logs = await token('log system', now - 200 * DAY, { used: now - 6 * HOUR })
const nightly = await token('nightly build', now - 100 * DAY, { used: now - HOUR })

const DONE = [
  ['studio.project.described', 'studio_project', 30], ['org.updated', 'organization', 8], ['secret.updated', 'secret', 6], ['preview.opened', 'studio_project', 14],
  ['studio.part.opened', 'studio_runtime', 17], ['auth.sign_in.succeeded', 'user', 15], ['studio.runtime.placed', 'studio_runtime', 6], ['member.end_changed', 'user', 4],
] as const satisfies ReadonlyArray<readonly [string, string, number]>
const chances = DONE.flatMap(([action, target, share]) => Array.from({ length: share }, () => ({ action, target })))
const events: Event[] = []
/** By the clock of UTC, from 7:00 to 18:00. */
const during = (day: number) => Math.floor(day / DAY) * DAY + (7 + d.next() * 11) * HOUR
for (let back = 41; back >= 0; back--) {
  const week = back < 7 ? 1 : 0.94
  const share = ({ 0: 0.09, 6: 0.1 } as Record<number, number>)[new Date(now - back * DAY).getUTCDay()] ?? 0.162
  for (let n = Math.round(Number(ofAWeek) * week * share); n > 0; n--) {
    const program = d.maybe(0.05)
    const outcome = d.maybe(0.002) ? 'denied' : d.maybe(0.001) ? 'failure' : 'success'
    const at = during(now - back * DAY)
    if (at < now) events.push({ at: new Date(at), actor: program ? nightly : d.one(people), type: program ? 'api_token' : 'user', ...d.one(chances), outcome, ip: GERMANY })
  }
}
const yesterday = Math.floor(now / DAY) * DAY - DAY
events.push(
  ...Array.from({ length: 34 }, (_, n): Event => ({ at: new Date(yesterday + 10 * HOUR + n * 50_000), actor: lee, action: 'authz.denied', target: 'studio_project', outcome: 'denied', ip: GERMANY })),
  { at: new Date(yesterday - DAY + 9 * HOUR), actor: traveller!, action: 'auth.sign_in.succeeded', target: 'user', ip: '193.136.0.10' },
  { at: new Date(yesterday - 2 * DAY + 15 * HOUR), actor: people[1]!, action: 'member.studio_approver_changed', target: 'user', targetId: people[2]!, details: { to: true }, ip: GERMANY },
  { at: new Date(yesterday - 2 * DAY + 16 * HOUR), actor: people[5]!, action: 'audit.exported', target: 'organization', ip: GERMANY },
  { at: new Date(yesterday - 3 * DAY + 2 * HOUR), actor: nightOwl!, action: 'secret.updated', target: 'secret', ip: GERMANY },
  { at: new Date(now - 2 * DAY), actor: oldExport, type: 'api_token', action: 'studio.part.opened', target: 'studio_runtime', ip: GERMANY },
)
events.sort((a, b) => a.at.getTime() - b.at.getTime())
await admin`update organizations set created_at = ${new Date(now - 400 * DAY)} where id = ${org}`
await write(db, admin, org, events)
await admin`insert into audit_readers (org_id, token_id, first_at, last_at, calls, usual_seconds) values (${org}, ${logs}, ${new Date(now - 30 * DAY)}, ${new Date(now - 6 * HOUR)}, 9000, 60)`
await countAll(db, new Date(), 60_000)
console.log(JSON.stringify({ lee, approver: people[2], traveller, events: events.length }))
await db.close()
await admin.close()
process.exit(0)

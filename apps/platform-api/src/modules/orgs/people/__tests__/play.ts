/**
 * Fills an organisation of the local stack with people who have worked in it for months, for the browser tests of the members (SEE-5) and for whoever wants to see the
 * page with something on it:
 *
 *   cd apps/platform-api && bun --env-file=../../infra/.env.local src/modules/orgs/people/__tests__/play.ts <organisation> <the id of its owner> [people]
 *
 * The first ones have names, days and numbers that never change; from the twentieth on they are many. It says as JSON who is who. Never against a database that others use.
 */
import { SQL } from 'bun'
import type { OrgRole, PeopleWay } from '@nexgile/platform-client'

const [org, owner, howMany = '12'] = process.argv.slice(2)
const url = process.env.DATABASE_SYSTEM_URL || process.env.DATABASE_URL
if (!org || !owner || !url || !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) throw new Error('Give an organisation, its owner, and the database of this machine.')
const admin = new SQL(url, { max: 1 })

interface Played { name: string; role: OrgRole; seen: number | null; way: PeopleWay | null; tries: number; tokens: number; agents: number; releases: number }
const one = (name: string, role: OrgRole, seen: number | null, way: PeopleWay | null, tries = 0, tokens = 0, agents = 0, releases = 0): Played => ({ name, role, seen, way, tries, tokens, agents, releases })
/** `seen`: how many days ago they were here last; null for somebody who never was. */
const PEOPLE: readonly Played[] = [
  one('Eddie Sample', 'editor', 0, 'single_sign_on', 186, 2_100_000, 4, 9), one('Mia Sample', 'editor', 1, 'single_sign_on', 41, 400_000, 1, 3), one('Lee Sample', 'editor', null, null), one('Victor Sample', 'viewer', null, null),
  one('Nora Sample', 'admin', 3, 'account', 12, 90_000, 0, 1), one('Omar Sample', 'editor', 95, 'email_code', 0, 0, 2), one('Pia Sample', 'viewer', 120, 'account'), one('Quentin Sample', 'editor', 140, 'app'),
  one('مريم الحداد', 'editor', 5, 'email_code', 7, 12_000), one('<b>Bold</b> Jürgen 🚀', 'viewer', 8, 'account'), one(`Zoë ${'long name '.repeat(19)}`.trim().slice(0, 200), 'viewer', 12, 'account'), one('Toni Token', 'editor', 2, 'token', 0, 5_000),
]
const people = Array.from({ length: Number(howMany) }, (_, n): Played & { id: string; email: string } => {
  const base = PEOPLE[n] ?? one(`Person ${String(n + 1).padStart(4, '0')}`, n % 5 === 0 ? 'viewer' : 'editor', n % 7 === 0 ? null : n % 160, n % 7 === 0 ? null : 'account', n % 40, (n % 50) * 1_000)
  const id = Bun.randomUUIDv7()
  return { ...base, id, email: `${base.name.toLowerCase().replaceAll(/[^a-z0-9]+/g, '.').replaceAll(/^\.|\.$/g, '').slice(0, 30) || 'somebody'}-${id.slice(-6)}@people.test` }
})
const day = (ago: number): string => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10)
const [project] = await admin`insert into studio_projects (id, org_id, title, version, file_count, size_bytes, stored_bytes, created_by) values (${Bun.randomUUIDv7()}, ${org}, 'Refunds', 1, 1, 1, 1, ${owner}) returning id` as [{ id: string }]

await admin.begin(async (tx) => {
  await tx`update organizations set member_days_since = ${day(200)} where id = ${org}`
  for (let from = 0; from < people.length; from += 500) {
    const rows = people.slice(from, from + 500)
    await tx`insert into users ${tx(rows.map(({ id, name, email, seen }) => ({ id, primary_email: email, display_name: name, last_sign_in_at: seen === null ? null : new Date(Date.now() - seen * 86_400_000) })))}`
    await tx`insert into memberships ${tx(rows.map(({ id, role, seen, way }, n) => ({
      org_id: org, user_id: id, role, invited_by: owner, created_at: new Date(Date.now() - (seen === null ? 29 : 190 + (n % 5)) * 86_400_000),
      signed_in_on: seen === null || way === 'token' ? null : day(seen), signed_in_by: way === 'token' ? null : way, used_on: seen === null ? null : day(seen), token_used_on: way === 'token' ? day(seen!) : null,
    })))}`
    const use = rows.flatMap(({ id, tokens }) => (tokens === 0 ? [] : [
      { org_id: org, day: day(0), meter: 'ai.tokens.input', dimension_key: `userId=${id}`, slot: 0, quantity: tokens },
      { org_id: org, day: day(0), meter: 'ai.cost_estimate_microusd', dimension_key: `userId=${id}`, slot: 0, quantity: tokens * 8 },
      ...[35, 65, 95, 130].map((ago, at) => ({ org_id: org, day: day(ago), meter: 'ai.cost_estimate_microusd', dimension_key: `userId=${id}`, slot: 0, quantity: tokens * (6 - at) })),
    ]))
    if (use.length > 0) await tx`insert into usage_daily ${tx(use)}`
    const tries = rows.flatMap(({ id, tries: number }) => (number === 0 ? [] : [1, 35, 65, 95, 130].map((ago, at) => ({ org_id: org, project_id: project.id, person_id: id, day: day(ago), kind: 'try', number: Math.ceil(number / (at + 1)) }))))
    if (tries.length > 0) await tx`insert into studio_try_days ${tx(tries)}`
  }
  const key = Bun.randomUUIDv7()
  await tx`insert into studio_signing_keys (id, org_id, name, public_key, key_id, created_at, replaced_at) values (${key}, ${org}, 'Old', 'made up', ${new Bun.CryptoHasher('sha256').update(key).digest('hex')}, now(), now())`
  for (const { id, agents, releases, tries } of people) {
    if (agents + releases + tries > 0) await tx`insert into studio_project_people (id, org_id, project_id, user_id, may, how) values (${Bun.randomUUIDv7()}, ${org}, ${project.id}, ${id}, 'change', 'added')`
    for (let n = 0; n < agents; n += 1) await tx`insert into studio_registry_notes (org_id, project_id, agent, owner_id, changed_at) values (${org}, ${project.id}, ${`agent-${id.slice(-6)}-${n}`}, ${id}, now())`
    for (let n = 0; n < releases; n += 1) {
      const at = new Date(Date.now() - (n * 17 + 1) * 86_400_000)
      await tx`
        insert into studio_releases (id, org_id, project_id, project_version, package, version, digest, state, asked_by, asked_at, asked_words, reviewed_at, reviewed_words, statement, taken_back_at, taken_back_words, published_at, signed_with, file_digest, file_bytes)
        values (${Bun.randomUUIDv7()}, ${org}, ${project.id}, 1, ${`refund-${id}`}, ${`1.${n}.0`}, ${'a'.repeat(64)}, 'taken_back', ${id}, ${at}, 'x', ${at}, 'x', 'x', ${at}, 'x', ${at}, ${key}, ${'b'.repeat(64)}, 1)`
    }
  }
})
await admin.unsafe('analyze memberships, users, usage_daily, studio_try_days')
await admin.end()
process.stdout.write(JSON.stringify({ project: project.id, people: people.slice(0, PEOPLE.length).map(({ id, name, email }) => ({ id, name, email })) }))

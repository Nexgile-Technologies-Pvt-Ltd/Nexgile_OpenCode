/**
 * CMP-5: the real platform-api is killed (`kill -9`) thirty times while a project takes an entry of the company map, another one takes the newer text of a number, and a third one gives an entry to
 * the map. Whoever got no answer sends the same request once more to the next process. Nothing is lost, and nothing is there twice.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { spawnOnDb } from '../../../../test/helpers/platform-db.ts'
import type { PlatformProcess } from '../../../../test/helpers/process.ts'
import { acceptLegalDocuments, authHeaders } from '../../../../test/helpers/sign-in.ts'
import { BASE, type Person } from '../../../../test/helpers/two-orgs.ts'
import { copiesWorld, fill, key, SMALL, type CopiesWorld } from './copies-world.ts'

const KILLS = 30

let t: CopiesWorld
let spare: Promise<Process>
interface Process { process: PlatformProcess; port: number }

async function start(): Promise<Process> {
  const process = spawnOnDb(t.m.w.t.url, { PLATFORM_ROLE: 'api', PLATFORM_PUBLIC_URL: BASE, PLATFORM_RATE_LIMIT_FACTOR: '1000' })
  return { process, port: (await process.waitForListening()).publicPort }
}
/** Null: the process went away before it answered. */
async function ask({ port }: Process, who: Person, path: string, body: unknown): Promise<{ status: number; body: any } | null> {
  try {
    const answer = await fetch(`http://127.0.0.1:${port}/api/v1/orgs/${t.m.c.orgA.id}/studio${path}`, { method: 'POST', headers: { ...authHeaders(who, BASE), 'content-type': 'application/json' }, body: JSON.stringify(body) })
    return { status: answer.status, body: await answer.json() }
  } catch {
    return null
  }
}
/** The same numbers in each run of the test (mulberry32). */
function numbers(seed: number): () => number {
  let at = seed
  return () => {
    at = (at + 0x6d2b79f5) | 0
    let n = Math.imul(at ^ (at >>> 15), 1 | at)
    n = (n + Math.imul(n ^ (n >>> 7), 61 | n)) ^ n
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296
  }
}
const word = (name: string) => `id: ${name}\ntitle: Word ${name}\ndescription: What it means here.\nstands_for: { number: turnover }\nstate: draft\nsource: { kind: person, ref: "person:x@a.test" }\nowner: role:sales\nvalid: { from: 2026-01-01, until: null }\n`
const wordFile = (name: string) => ({ path: `ontology/words/${name}.yaml`, content: word(name) })

beforeAll(async () => {
  t = await copiesWorld('map-killed')
  await t.m.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('studio.enabled', ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules`
  await fill(t)
  for (let n = 0; n < KILLS; n++) await t.m.addApproved(`word/known-${n}`, { title: `Known ${n}`, stands_for: { number: 'turnover' }, valid: { from: '2026-01-01', until: null } })
  spare = start()
  const { port } = await spare
  for (const { cookie } of [t.m.editor, t.m.owner]) await acceptLegalDocuments(`http://127.0.0.1:${port}`, cookie, { headers: { origin: BASE } })
}, 240_000)
afterAll(async () => {
  ;(await spare?.catch(() => null))?.process.kill('SIGKILL')
  await t?.m.w.close()
})

test(`${KILLS} kills: nothing is lost, and nothing is there twice`, async () => {
  const { editor, owner } = t.m
  const next = numbers(2437)
  const db = t.m.w.t.admin
  const [takes, goesOn] = [await t.project(SMALL, editor, 'Takes'), await t.project(SMALL, owner, 'Goes on')]
  const gives = await t.project([...SMALL, ...Array.from({ length: KILLS }, (_, n) => wordFile(`own-${n}`))], editor, 'Gives')
  await t.take(takes, ['number/turnover'])
  await t.take(goesOn, ['number/turnover'], {}, owner)
  const cut = { take: 0, newer: 0, give: 0 }

  for (let run = 0; run < KILLS; run++) {
    await t.change('number/turnover', { formula: `sum(amount) * ${run + 2}` })
    const seen = async (id: string, names: string[], who: Person) => { const { entries, projectVersion } = await t.effect(id, names, {}, who); return { entries: entries.map(({ kind, id: entry, at }) => ({ kind, id: entry, at })), base: projectVersion } }
    const requests: Record<keyof typeof cut, [Person, string, unknown]> = {
      take: [editor, `/projects/${takes}/company-map/take`, await seen(takes, [`word/known-${run}`], editor)],
      newer: [owner, `/projects/${goesOn}/company-map/take`, await seen(goesOn, [], owner)],
      give: [editor, `/projects/${gives}/company-map/give`, { entries: [key(`word/own-${run}`)], base: 1 }],
    }
    const now = await spare
    spare = start()
    const answers = Object.entries(requests).map(async ([name, [who, path, body]]) => [name as keyof typeof cut, await ask(now, who, path, body)] as const)
    await Bun.sleep(next() * 160)
    now.process.kill('SIGKILL')
    await now.process.exited
    const after = await spare
    for (const [name, answer] of await Promise.all(answers)) {
      let last = answer
      if (last === null) {
        cut[name] += 1
        const [who, path, body] = requests[name]
        last = await ask(after, who, path, body)
      }
      // the first request came through, and its answer was lost: the project has a newer version by it
      const isThere = name !== 'give' && last?.status === 409 && last.body.error.details.reason === 'newer_version'
      expect([run, name, isThere || last?.status === 200 ? 'done' : JSON.stringify(last).slice(0, 400)]).toEqual([run, name, 'done'])
    }
  }
  console.info(`[company map] requests without an answer in ${KILLS} kills: ${JSON.stringify(cut)}`)
  // the kills came in the middle, not all before or all after
  for (const count of Object.values(cut)) expect(count).toBeGreaterThan(3)

  // each project has one version for each step, each file says what the map says, and each word is in the map once
  expect([await t.version(takes), await t.version(goesOn), await t.version(gives)]).toEqual([KILLS + 2, KILLS + 2, 1])
  expect(await t.states(goesOn, owner)).toEqual(['number/turnover same', 'object/invoice same'])
  expect((await t.states(takes, owner)).filter((one) => one.startsWith('word/'))).toHaveLength(KILLS)
  const [drafts] = await db`select count(*)::int as n, count(*) filter (where state = 'draft')::int as drafts from company_map_entries where org_id = ${t.m.c.orgA.id} and entry_id like 'own-%'`
  expect(drafts).toEqual({ n: KILLS, drafts: KILLS })
  const uses = await db`select target_id as id, count(*)::int as n from company_map_uses where org_id = ${t.m.c.orgA.id} and part = 'studio' group by 1`
  expect(new Map(uses.map((use: any) => [use.id, use.n]))).toEqual(new Map([[takes, KILLS + 2], [goesOn, 2]]))
  expect([(await t.audits('studio.company_map.taken')).length, (await t.audits('company_map.given')).length]).toEqual([2 + 2 * KILLS, KILLS])
}, 900_000)

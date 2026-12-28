/**
 * LIB-2: the real platform-api is killed (`kill -9`) fifty times while a skill comes in, a new version of another one is written, one is
 * approved and one goes into a project. Whoever got no answer sends the same request once more to the next process. Nothing is lost, and
 * nothing is there twice.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { StudioSkill } from '@nexgile/platform-client'
import { acceptLegalDocuments, authHeaders } from '../../../../test/helpers/sign-in.ts'
import { spawnOnDb } from '../../../../test/helpers/platform-db.ts'
import type { PlatformProcess } from '../../../../test/helpers/process.ts'
import { BASE, type Person } from '../../../../test/helpers/two-orgs.ts'
import { LETTERS, byHand, skillsWorld, textOf, zipOf, type SkillsWorld } from './skills-world.ts'

const KILLS = 50
/** A project for ten of the skills: a package has a limit of its own. */
const PER_PROJECT = 10

let world: SkillsWorld
let spare: Promise<Process>
interface Process { process: PlatformProcess; port: number }

async function start(): Promise<Process> {
  const process = spawnOnDb(world.w.t.url, { PLATFORM_ROLE: 'api', PLATFORM_PUBLIC_URL: BASE, PLATFORM_RATE_LIMIT_FACTOR: '1000' })
  return { process, port: (await process.waitForListening()).publicPort }
}
/** Null: the process went away before it answered. */
async function ask({ port }: Process, who: Person, path: string, body: unknown): Promise<{ status: number; body: any } | null> {
  try {
    const answer = await fetch(`http://127.0.0.1:${port}${world.base}${path}`, { method: 'POST', headers: { ...authHeaders(who, BASE), 'content-type': 'application/json' }, body: JSON.stringify(body) })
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
    let t = Math.imul(at ^ (at >>> 15), 1 | at)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const lettersOf = (at: number) => ({ ...LETTERS, 'SKILL.md': textOf(`letters-${at}`, 'How a letter is written.', `This is number ${at}.\n`), 'examples/one.md': `Number ${at}\n` })

beforeAll(async () => {
  world = await skillsWorld('skills-killed')
  await world.flag(true)
  await world.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('studio.enabled', ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules`
  spare = start()
  const { port } = await spare
  for (const { cookie } of [world.c.members.A.editor, world.c.members.A.admin]) await acceptLegalDocuments(`http://127.0.0.1:${port}`, cookie, { headers: { origin: BASE } })
}, 120_000)
afterAll(async () => {
  ;(await spare?.catch(() => null))?.process.kill('SIGKILL')
  await world?.close()
})

test(`${KILLS} kills: nothing is lost, and nothing is there twice`, async () => {
  const { admin, editor } = world.c.members.A
  const next = numbers(2077)
  const { skill: written } = await world.taken({ title: 'Written often', name: 'written-often', given: zipOf({ ...LETTERS, 'SKILL.md': textOf('written-often', 'Written often.', 'Number 0.\n') }) })
  const ids: string[] = []
  const projects: string[] = []
  const cut = { create: 0, write: 0, decide: 0, take: 0 }

  // two before the first kill, so that each run has one to approve and one to take
  for (const at of [0, 1]) ids.push((await world.taken({ title: `Letters ${at}`, given: zipOf(lettersOf(at)) })).skill.id)
  await world.approved(ids[0]!, 1)

  for (let run = 1; run <= KILLS; run++) {
    if ((run - 1) % PER_PROJECT === 0) projects.push(await world.leave())
    const project = projects.at(-1)!
    const requests: Record<keyof typeof cut, [Person, string, unknown]> = {
      create: [editor, '/skills', { title: `Letters ${run + 1}`, given: run % 2 ? zipOf(lettersOf(run + 1)) : byHand(lettersOf(run + 1)) }],
      write: [editor, `/skills/${written.id}/versions`, { base: run, given: byHand({ 'SKILL.md': textOf('written-often', 'Written often.', `Number ${run}.\n`), [`examples/${run}.md`]: `Number ${run}\n` }, run > 1 ? [`examples/${run - 1}.md`] : []) }],
      decide: [admin, `/skills/${ids[run]}/versions/1/decide`, { decision: 'approve', seen: [] }],
      take: [editor, `/projects/${project}/texts/take`, { textId: ids[run - 1], version: 1, base: ((run - 1) % PER_PROJECT) + 1 }],
    }
    const now = await spare
    spare = start()
    const answers = Object.entries(requests).map(async ([name, [who, path, body]]) => [name as keyof typeof cut, await ask(now, who, path, body)] as const)
    await Bun.sleep(next() * 120)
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
      // the project says that it has it already when the first request came through
      const isThere = name === 'take' && last?.status === 409 && last.body.error.details.reason === 'newer_version'
      expect([run, name, isThere || [200, 201].includes(last?.status ?? 0) ? 'done' : JSON.stringify(last).slice(0, 400)]).toEqual([run, name, 'done'])
      if (name === 'create') ids.push((last!.body as StudioSkill).skill.id)
    }
  }
  console.info(`[skills] requests without an answer in ${KILLS} kills: ${JSON.stringify(cut)}`)
  // the kills came in the middle, not all before or all after
  for (const count of [cut.create, cut.write, cut.take]) expect(count).toBeGreaterThan(5)

  const skills = await world.list()
  expect(skills.map(({ title }) => title).sort()).toEqual([...Array.from({ length: KILLS + 2 }, (_, at) => `Letters ${at}`), 'Written often'].sort())
  const db = world.w.t.admin
  // every version has all of its files
  const halves: unknown[] = await db`select t.name, count(f.id)::int as files from studio_texts t left join studio_text_files f on f.text_id = t.id and f.from_version = 1 and f.to_version is null where t.name like 'letters-%' group by t.name having count(f.id) <> 4`
  expect(halves).toEqual([])
  const often = await world.get(written.id)
  expect(often.versions.map(({ version }) => version)).toEqual(Array.from({ length: Math.min(KILLS + 1, often.versions.length) }, (_, at) => KILLS + 1 - at))
  expect([often.shown.version, often.shown.text.includes(`Number ${KILLS}.`), often.shown.list.map(({ path }) => path).filter((path) => /^examples\/\d+\.md$/.test(path))]).toEqual([KILLS + 1, true, [`examples/${KILLS}.md`]])
  // the record names each of them once
  const rows: Array<{ action: string; times: number }> = await db`select action, count(*)::int as times from audit_events where org_id = ${world.A} and action in ('studio.text.written', 'studio.skill.decided', 'studio.text.taken') group by action order by action`
  expect(Object.fromEntries(rows.map(({ action, times }) => [action, times]))).toEqual({ 'studio.skill.decided': KILLS + 1, 'studio.text.taken': KILLS, 'studio.text.written': KILLS + 2 + KILLS + 1 })
  for (const [at, project] of projects.entries()) {
    const has = await Promise.all(Array.from({ length: PER_PROJECT }, (_, one) => world.has(project, ids[at * PER_PROJECT + one]!)))
    expect([at, has]).toEqual([at, has.map(() => '1')])
    const versions: Array<{ version: number }> = await db`select version from studio_versions where project_id = ${project} order by version`
    expect(versions.map(({ version }) => version)).toEqual(Array.from({ length: PER_PROJECT + 1 }, (_, one) => one + 1))
  }
}, 900_000)

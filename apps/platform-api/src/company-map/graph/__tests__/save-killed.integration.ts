/**
 * GRF-2 (#2452): the real program is killed (`kill -9`) at another moment of a save in each round. The page sends the same save once more, with its key, to the next program. Everything that
 * somebody changed is in the map once: no change is lost, none is there twice, and there is never a part of a save.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { CompanyMapGraphSaved, type CompanyMapGraphSave } from '@nexgile/platform-client'
import { spawnOnDb } from '../../../../test/helpers/platform-db.ts'
import type { PlatformProcess } from '../../../../test/helpers/process.ts'
import { acceptLegalDocuments, authHeaders } from '../../../../test/helpers/sign-in.ts'
import { BASE } from '../../../../test/helpers/two-orgs.ts'
import { type CompanyWorld, companyWorld, from, WORDS } from '../../__tests__/company-world.ts'

/** `KILLS=30` for the long run. */
const KILLS = Math.min(100, Math.max(1, Number(process.env.KILLS ?? 6)))
/** So many new entries in one save: enough that a kill falls into it. */
const MANY = 200

let m: CompanyWorld
let spare: Promise<{ process: PlatformProcess; port: number }>
const start = async () => {
  const process = spawnOnDb(m.w.t.url, { PLATFORM_ROLE: 'api', PLATFORM_PUBLIC_URL: BASE, PLATFORM_RATE_LIMIT_FACTOR: '1000' })
  return { process, port: (await process.waitForListening(60_000)).publicPort }
}
beforeAll(async () => {
  m = await companyWorld('killed')
  m.w.clock.now = Date.now()
  await m.source('CRM')
  spare = start()
  const { port } = await spare
  await acceptLegalDocuments(`http://127.0.0.1:${port}`, m.editor.cookie, { headers: { origin: BASE } })
}, 120_000)
afterAll(async () => { (await spare?.catch(() => null))?.process.kill('SIGKILL'); await m?.w.close() }, 60_000)

/** Null: the program went away before it answered, or it is still writing what the one before it began. */
async function save(port: number, key: string, body: CompanyMapGraphSave): Promise<{ status: number; text: string } | null> {
  try {
    const answer = await fetch(`http://127.0.0.1:${port}${m.url('/graph/changes')}`, { method: 'POST', headers: { ...authHeaders(m.editor, BASE), 'content-type': 'application/json', 'idempotency-key': key }, body: JSON.stringify(body) })
    return { status: answer.status, text: await answer.text() }
  } catch {
    return null
  }
}
/** As the page does it: again with the same key until there is an answer. */
async function again(port: number, key: string, body: CompanyMapGraphSave): Promise<CompanyMapGraphSaved> {
  for (let tries = 0; ; tries++) {
    const answer = await save(port, key, body)
    if (answer?.status === 200) return CompanyMapGraphSaved.parse(JSON.parse(answer.text))
    if (tries === 40) throw new Error(JSON.stringify(answer))
    await Bun.sleep(250)
  }
}
const numberOf = async (kind: string, like: string) => ((await m.w.t.admin`select count(*)::int as n from company_map_entries where org_id = ${m.c.orgA.id} and kind = ${kind} and entry_id like ${like}`)[0] as { n: number }).n

test(`${KILLS} kills while somebody saves: nothing is lost, nothing is there twice, and never a part of it`, async () => {
  const shared = await m.add('object/shared', { source: from('crm') })
  const bodyOf = (round: number | string, revision: number): CompanyMapGraphSave => ({
    entries: [
      ...Array.from({ length: MANY }, (_, n) => ({ do: 'make' as const, kind: 'object' as const, id: `r${round}-${n}`, content: { ...WORDS.object(`r${round}-${n}`), source: from('crm') } })),
      { do: 'change', kind: 'object', id: 'shared', revision, content: { ...shared.content, title: `Round ${round}` } },
    ],
  })
  const first = await spare
  const begun = performance.now()
  await again(first.port, crypto.randomUUID(), bodyOf('warm', shared.revision))
  const then = performance.now()
  let revision = (await again(first.port, crypto.randomUUID(), bodyOf('calm', shared.revision + 1))).entries.find(({ id }) => id === 'shared')!.revision
  const takes = performance.now() - then
  expect([revision, begun < then]).toEqual([shared.revision + 2, true])
  let [cut, kept] = [0, 0]
  for (let round = 1; round <= KILLS; round++) {
    const now = await spare
    spare = start()
    const key = crypto.randomUUID()
    const body = bodyOf(round, revision)
    const running = save(now.port, key, body)
    // spread over the whole time of a save, and a little beyond it
    await Bun.sleep(((round - 0.5) / KILLS) * takes * 1.2)
    now.process.kill('SIGKILL')
    const before = await running
    const there = await numberOf('object', `r${round}-%`)
    expect([0, MANY]).toContain(there)
    if (!before) { cut += 1; if (there === MANY) kept += 1 }
    // a minute later: for so long the key belongs to the program that is gone
    await m.w.t.admin`update idempotency_keys set attempt_started_at = attempt_started_at - interval '61 seconds' where state = 'in_progress'`
    const next = await spare
    const saved = await again(next.port, key, body)
    expect([round, saved.entries.length, await numberOf('object', `r${round}-%`)]).toEqual([round, MANY + 1, MANY])
    expect(saved.entries.every(({ became, was }) => became === 'draft' && was === null)).toBe(true)
    const entry = await m.entry('object/shared')
    expect([round, entry.content.title, entry.revision]).toEqual([round, `Round ${round}`, revision + 1])
    revision = entry.revision
  }
  const [{ decided, logged }] = (await m.w.t.admin`
    select (select count(*)::int from company_map_decisions where org_id = ${m.c.orgA.id}) as decided, (select count(*)::int from audit_events where org_id = ${m.c.orgA.id} and action like 'company_map.%') as logged`) as unknown as [{ decided: number; logged: number }]
  expect([decided, logged]).toEqual([1 + (KILLS + 2) * (MANY + 1), 1 + (KILLS + 2) * (MANY + 1)])
  console.info(`[graph/changes] ${KILLS} kills within ${Math.round(takes * 1.2)} ms of a save of ${MANY + 1} entries: ${cut} answers were lost, ${kept} of them after everything was written`)
  expect(cut).toBeGreaterThan(KILLS / 4)
}, 60_000 + KILLS * 20_000)

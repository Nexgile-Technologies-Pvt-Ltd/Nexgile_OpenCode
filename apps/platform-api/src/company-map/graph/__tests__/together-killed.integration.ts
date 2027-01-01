/**
 * GRF-5 (#2455): two people save different things at the same moment, each at another copy of the real program, and one copy is killed (`kill -9`) at another moment in each round. Its person's page
 * sends the same save once more, with its key, to the copy that is left. Both saves are in the map once, and somebody who looks on at the other copy hears of both.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { CompanyMapEvent, CompanyMapGraphSaved, type CompanyMapGraphSave } from '@nexgile/platform-client'
import { spawnOnDb } from '../../../../test/helpers/platform-db.ts'
import type { PlatformProcess } from '../../../../test/helpers/process.ts'
import { acceptLegalDocuments, authHeaders } from '../../../../test/helpers/sign-in.ts'
import { BASE, type Person } from '../../../../test/helpers/two-orgs.ts'
import { type CompanyWorld, companyWorld, from, WORDS } from '../../__tests__/company-world.ts'

/** `KILLS=30` for the long run. */
const KILLS = Math.min(100, Math.max(1, Number(process.env.KILLS ?? 6)))
const MANY = 60

let m: CompanyWorld
type Copy = { process: PlatformProcess; port: number }
let stays: Copy
let spare: Promise<Copy>
const start = async (): Promise<Copy> => {
  const process = spawnOnDb(m.w.t.url, { PLATFORM_ROLE: 'api', PLATFORM_PUBLIC_URL: BASE, PLATFORM_RATE_LIMIT_FACTOR: '1000' })
  return { process, port: (await process.waitForListening(60_000)).publicPort }
}
const heard: string[] = []
let isOver = false
beforeAll(async () => {
  m = await companyWorld('together')
  m.w.clock.now = Date.now()
  await m.source('CRM')
  spare = start()
  stays = await start()
  for (const person of [m.editor, m.admin, m.owner]) await acceptLegalDocuments(`http://127.0.0.1:${stays.port}`, person.cookie, { headers: { origin: BASE } })
  const stream = await fetch(`http://127.0.0.1:${stays.port}${m.url('/events')}`, { headers: { cookie: m.owner.cookie, accept: 'text/event-stream' } })
  expect(stream.status).toBe(200)
  void (async () => {
    const decoder = new TextDecoder()
    let waiting = ''
    for await (const some of stream.body as unknown as AsyncIterable<Uint8Array>) {
      const parts = (waiting + decoder.decode(some, { stream: true })).split('\n\n')
      waiting = parts.pop()!
      for (const line of parts.flatMap((part) => part.split('\n')).filter((one) => one.startsWith('data: '))) heard.push(JSON.stringify(CompanyMapEvent.parse(JSON.parse(line.slice(6)))))
    }
  })().catch(() => undefined).finally(() => { isOver = true })
}, 120_000)
afterAll(async () => {
  for (const copy of [stays, await spare?.catch(() => null)]) copy?.process.kill('SIGKILL')
  await m?.w.close()
}, 60_000)

async function save(port: number, who: Person, key: string, body: CompanyMapGraphSave): Promise<{ status: number; text: string } | null> {
  try {
    const answer = await fetch(`http://127.0.0.1:${port}${m.url('/graph/changes')}`, { method: 'POST', headers: { ...authHeaders(who, BASE), 'content-type': 'application/json', 'idempotency-key': key }, body: JSON.stringify(body) })
    return { status: answer.status, text: await answer.text() }
  } catch {
    return null
  }
}
/** As the page does it: again with the same key until there is an answer. */
async function again(who: Person, key: string, body: CompanyMapGraphSave): Promise<CompanyMapGraphSaved> {
  for (let tries = 0; ; tries++) {
    const answer = await save(stays.port, who, key, body)
    if (answer?.status === 200) return CompanyMapGraphSaved.parse(JSON.parse(answer.text))
    if (tries === 40) throw new Error(JSON.stringify(answer))
    await Bun.sleep(250)
  }
}
const numberOf = async (like: string): Promise<number> => ((await m.w.t.admin`select count(*)::int as n from company_map_entries where org_id = ${m.c.orgA.id} and entry_id like ${like}`)[0] as { n: number }).n

test(`${KILLS} kills of one of two copies while two people save: both are saved, once, and who looks on hears of both`, async () => {
  const shared = { editor: await m.add('object/of-editor', { source: from('crm') }), admin: await m.add('object/of-admin', { source: from('crm') }) }
  const bodyOf = (who: 'editor' | 'admin', round: number | string, revision: number): CompanyMapGraphSave => ({
    entries: [
      ...Array.from({ length: MANY }, (_, n) => ({ do: 'make' as const, kind: 'object' as const, id: `${who}${round}-${n}`, content: { ...WORDS.object(`${who}${round}-${n}`), source: from('crm') } })),
      { do: 'change', kind: 'object', id: `of-${who}`, revision, content: { ...shared[who].content, title: `Round ${round} of ${who}` } },
    ],
  })
  await again(m.editor, crypto.randomUUID(), bodyOf('editor', 'warm', shared.editor.revision))
  const then = performance.now()
  await again(m.admin, crypto.randomUUID(), bodyOf('admin', 'warm', shared.admin.revision))
  const takes = performance.now() - then
  let [cut, kept] = [0, 0]
  for (let round = 1; round <= KILLS; round++) {
    const gone = await spare
    spare = start()
    heard.length = 0
    const [key, other] = [crypto.randomUUID(), crypto.randomUUID()]
    const [mine, theirs] = [bodyOf('editor', round, shared.editor.revision + round), bodyOf('admin', round, shared.admin.revision + round)]
    const running = save(gone.port, m.editor, key, mine)
    const beside = again(m.admin, other, theirs)
    await Bun.sleep(((round - 0.5) / KILLS) * takes * 6)
    gone.process.kill('SIGKILL')
    const answered = await running
    const there = await numberOf(`editor${round}-%`)
    expect([0, MANY]).toContain(there)
    if (!answered) { cut += 1; if (there === MANY) kept += 1 }
    // whoever saves at the copy that is left is not stopped by what the other one was doing
    expect((await beside).entries).toHaveLength(MANY + 1)
    await m.w.t.admin`update idempotency_keys set attempt_started_at = attempt_started_at - interval '61 seconds' where state = 'in_progress'`
    expect((await again(m.editor, key, mine)).entries).toHaveLength(MANY + 1)
    expect([round, await numberOf(`editor${round}-%`), await numberOf(`admin${round}-%`)]).toEqual([round, MANY, MANY])
    for (const who of ['editor', 'admin'] as const) {
      const entry = await m.entry(`object/of-${who}`)
      expect([entry.content.title, entry.revision]).toEqual([`Round ${round} of ${who}`, shared[who].revision + round + 1])
    }
    for (const end = Date.now() + 5_000; heard.length === 0 && Date.now() < end; ) await Bun.sleep(20)
    expect([round, heard.length > 0, isOver]).toEqual([round, true, false])
  }
  const [{ decided, logged }] = (await m.w.t.admin`
    select (select count(*)::int from company_map_decisions where org_id = ${m.c.orgA.id}) as decided, (select count(*)::int from audit_events where org_id = ${m.c.orgA.id} and action like 'company_map.%') as logged`) as unknown as [{ decided: number; logged: number }]
  const all = 2 + 2 * (KILLS + 1) * (MANY + 1)
  expect([decided, logged]).toEqual([all, all])
  console.info(`[graph/changes] two people at two copies, ${KILLS} kills of one of them within ${Math.round(takes * 6)} ms: ${cut} answers were lost, ${kept} of them after everything was written`)
  expect(cut).toBeGreaterThan(KILLS / 4)
}, 60_000 + KILLS * 20_000)

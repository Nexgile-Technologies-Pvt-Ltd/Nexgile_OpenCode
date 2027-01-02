/**
 * The company map while many people and programs write in it at once, and when a server dies in the middle (CMP-1, docs/security/company-map.md: Z2). What is compared is what was answered with what
 * is there: every change that somebody was told of is in the map, once, and the numbers of the versions have no gap.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { digestOf } from '../../studio/ontology/store.ts'
import { SignedIn } from '../people.ts'
import { createEntry, decide, type Decider, type MapEnv } from '../service.ts'
import { companyWorld, from, WORDS, type CompanyWorld } from './company-world.ts'

let m: CompanyWorld
beforeAll(async () => {
  m = await companyWorld('busy')
  await m.source('CRM')
}, 120_000)
afterAll(async () => { await m?.w.close() }, 60_000)

const env = (): MapEnv => ({ audit: m.w.deps.auditSink, now: m.w.deps.now })
const decider = (who: { userId: string }): Decider => {
  const person = SignedIn.of({ principal: { kind: 'user', userId: who.userId } as never })
  return { person, viewer: { userId: who.userId, standing: { role: 'owner' }, isPerson: true }, audit: { type: 'user', id: who.userId }, meta: { requestId: null, ip: null, userAgent: null } }
}
/** A connection that was cut while it waited in the pool answers the next one with 503, "try again later": whoever reads tries again. */
async function calm<T>(read: () => Promise<T>): Promise<T> {
  for (let tries = 0; ; tries++) {
    try { return await read() } catch (error) { if (tries === 3) throw error }
  }
}
/** What the rows say that have to agree with each other, whatever happened. */
async function wrongWith(): Promise<unknown[]> {
  const sql = m.w.t.admin
  const org = m.c.orgA.id
  const wrong: unknown[] = []
  const [head] = (await sql`select version, changes::int as changes from company_maps where org_id = ${org}`) as unknown as [{ version: number; changes: number }]
  const versions = (await sql`select version from company_map_versions where org_id = ${org} order by version`) as unknown as Array<{ version: number }>
  versions.forEach(({ version }, index) => { if (version !== index + 1) wrong.push(['version', version, index + 1]) })
  if (versions.length !== head.version) wrong.push(['versions', versions.length, head.version])
  wrong.push(...((await sql`
    select e.entry_id, e.state, e.counts, t.state as text from company_map_entries e left join company_map_texts t on t.org_id = e.org_id and t.kind = e.kind and t.entry_id = e.entry_id and t.to_version is null
    where e.org_id = ${org} and e.counts is distinct from (t.entry_id is not null and t.state = 'approved')`) as unknown as unknown[]))
  // each decision has its row in the audit log, and each approval that counts its text
  const [{ decided, logged }] = (await sql`
    select (select count(*)::int from company_map_decisions where org_id = ${org}) as decided, (select count(*)::int from audit_events where org_id = ${org} and action like 'company_map.%') as logged`) as unknown as [{ decided: number; logged: number }]
  if (decided !== logged) wrong.push(['decisions and audit rows', decided, logged])
  for (const row of (await sql`select kind, content::text as content, digest from company_map_entries where org_id = ${org}`) as unknown as Array<{ kind: 'object'; content: string; digest: string }>) if ((await digestOf({ kind: row.kind, content: JSON.parse(row.content) })) !== row.digest) wrong.push(['digest', row.kind])
  return wrong
}

test('20 people make 500 changes of 10 entries at once: none is lost, and nobody writes over somebody else', async () => {
  const ids = Array.from({ length: 10 }, (_, n) => `busy-${n}`)
  for (const id of ids) await m.add(`object/${id}`, { source: from('crm', id), description: '' })
  const people = [m.editor, m.owner, m.admin]
  let refusals = 0
  const told: Record<string, string[]> = {}
  const writer = async (n: number) => {
    for (let change = 0; change < 25; change++) {
      const key = { kind: 'object' as const, id: ids[(n * 7 + change * 3) % ids.length]! }
      const line = `${n}.${change}`
      // like a page: it reads the entry, adds a line, and reads it again when somebody else was first
      for (;;) {
        const now = await m.inA(async (tx) => (await tx.named('test.read')<{ revision: number; content: string }>`select revision, content::text as content from company_map_entries where org_id = ${tx.orgId} and kind = 'object' and entry_id = ${key.id}`)[0]!)
        const content = JSON.parse(now.content) as Record<string, unknown>
        try {
          await m.inA((tx) => decide(env(), tx, decider(people[n % 3]!), key, { decision: 'change', revision: now.revision, content: { ...content, description: `${content.description} ${line}` }, note: '' }))
          ;(told[key.id] ??= []).push(line)
          break
        } catch (error) {
          expect((error as { details?: { reason?: string } }).details?.reason).toBe('changed')
          refusals++
        }
      }
    }
  }
  const started = performance.now()
  await Promise.all(Array.from({ length: 20 }, (_, n) => writer(n)))
  console.info(`500 changes by 20 writers: ${Math.round(performance.now() - started)} ms, ${refusals} were told that somebody else was first`)
  let found = 0
  for (const id of ids) {
    const lines = String((await m.entry(`object/${id}`)).content.description).trim().split(' ')
    expect(lines.toSorted()).toEqual(told[id]!.toSorted())
    found += lines.length
  }
  expect([found, refusals > 0]).toEqual([500, true])
  expect(await wrongWith()).toEqual([])
}, 110_000)

test('a server that dies in the middle of a write leaves all of it or nothing: 30 times at another moment', async () => {
  const before = await m.list('?state=all')
  const seen = { kind: 'number' as const }
  await m.addApproved('object/invoice', { source: from('crm', 'invoice') })
  let [done, lost] = [0, 0]
  for (let n = 0; n < 30; n++) {
    const id = `killed-${n}`
    const draft = await calm(() => m.inA((tx) => createEntry(env(), tx, decider(m.editor), { kind: 'number', content: { ...WORDS.number(id), id, source: from('crm', id) }, note: '' })))
    const key = { ...seen, id }
    let pid = 0
    // the connection is cut from outside, as when the process is gone
    const cut = async () => { await Bun.sleep(n * 0.7); if (pid > 0) await m.w.t.admin`select pg_terminate_backend(${pid})` }
    const work = m.inA(async (tx) => {
      pid = (await tx.named('test.pid')<{ pid: number }>`select pg_backend_pid() as pid`)[0]!.pid
      const killed = cut()
      const { version } = await decide(env(), tx, decider(m.admin), key, { decision: 'approve', seen: draft.entry.digest, revision: draft.entry.revision, note: '' })
      if (n % 2 === 0) await killed
      return version
    })
    const version = await work.catch(() => null)
    await Bun.sleep(5)
    const now = await calm(() => m.entry(`number/${id}`))
    // somebody who was told that it is approved finds it so; whoever heard nothing finds all of it or nothing, and can do it again
    if (version !== null) { done++; expect([now.state, now.counts]).toEqual(['approved', true]) }
    else if (now.state === 'draft') { lost++; expect((await calm(() => m.approve(`number/${id}`))).entry.state).toBe('approved') }
    expect(now.history.length).toBe(now.state === 'approved' ? 2 : 1)
  }
  console.info(`30 kills: ${done} writes were finished before, ${lost} left nothing and were done again`)
  expect(lost).toBeGreaterThan(5)
  expect(await wrongWith()).toEqual([])
  expect((await calm(() => m.list('?state=all'))).total).toBe(before.total + 31)
}, 110_000)

test('the same request twice does one thing', async () => {
  const id = { 'idempotency-key': crypto.randomUUID() }
  const body = { kind: 'object', content: { ...WORDS.object('once'), source: from('crm', 'once') } }
  const [one, two] = [await m.w.call(m.editor, 'POST', m.url('/entries'), body, id), await m.w.call(m.editor, 'POST', m.url('/entries'), body, id)]
  expect([one.status, two.status, two.body.entry.id]).toEqual([201, 201, one.body.entry.id])
  const draft = one.body.entry as { digest: string; revision: number; id: string }
  const approve = { decision: 'approve', seen: draft.digest, revision: draft.revision }
  const again = { 'idempotency-key': crypto.randomUUID() }
  const both = [await m.w.call(m.admin, 'POST', m.url(`/entries/object/${draft.id}`), approve, again), await m.w.call(m.admin, 'POST', m.url(`/entries/object/${draft.id}`), approve, again)]
  expect(both.map(({ status, body: { version } }) => [status, version])).toEqual([[200, both[0]!.body.version], [200, both[0]!.body.version]])
  expect(await wrongWith()).toEqual([])
})

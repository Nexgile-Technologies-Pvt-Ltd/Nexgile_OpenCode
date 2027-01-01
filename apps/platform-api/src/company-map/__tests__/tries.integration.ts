/**
 * Ways around the walls of the company map that got through once, or that nobody tried before (PRV-3, docs/security/company-map-tries.md): what the answers say beside the words of an entry, somebody who
 * writes through something else and approves as a person, and bodies that are made to keep a server busy.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { CompanyMapDecided } from '@nexgile/platform-client'
import { BASE, type Person } from '../../../test/helpers/two-orgs.ts'
import { insertToken } from '../../modules/api-tokens/store.ts'
import { companyWorld, from, WORDS, type CompanyWorld } from './company-world.ts'

let m: CompanyWorld
const THING = 'thing/customer'
beforeAll(async () => {
  m = await companyWorld('tries')
  await m.source('CRM')
  await m.source('ERP', [])
  await m.addApproved('object/customer', { source: from('crm', 'customers') }, m.owner)
  await m.addApproved('object/kna1', { source: from('erp', 'kna1') }, m.owner)
  await m.add(THING, { in: { crm: { object: 'customer', key: 'number' }, erp: { object: 'kna1', key: 'number' } }, leading: 'crm', source: from('crm') }, m.owner)
  await m.addApproved('thing/prospect', { in: { crm: { object: 'customer', key: 'number' } }, leading: 'crm', source: from('crm') }, m.owner)
  const { digest: seen, revision } = await m.entry(THING)
  await m.decide(THING, { decision: 'approve', seen, revision, note: 'The ERP calls it KUNNR' })
}, 120_000)
afterAll(async () => { await m?.w.close() }, 60_000)

describe('a thing in two sources, for somebody who may ask one of them', () => {
  const readers = (): Person[] => [m.viewer, m.editor]

  test('its digest in the list is the one of its page, so that nothing says that there is more', async () => {
    for (const who of readers()) {
      const inList = (await m.list('?state=all&kind=thing', who)).entries
      for (const { id, digest } of inList) expect([id, digest]).toEqual([id, (await m.entry(`thing/${id}`, who)).digest])
      expect(inList).toHaveLength(2)
    }
    // and who sees all of it has another one, which is the one that an approval names
    expect((await m.entry(THING)).digest).not.toBe((await m.entry(THING, m.viewer)).digest)
    expect((await m.list('?state=all&kind=thing')).entries.find(({ id }) => id === 'customer')!.digest).toBe((await m.entry(THING)).digest)
  })

  test('the digest of the whole stands in no history: with it one could try out what the other part is', async () => {
    const whole = (await m.entry(THING)).digest
    for (const who of readers()) {
      // the same for a thing of which they see everything: a digest that is missing would tell
      for (const key of [THING, 'thing/prospect']) {
        const entry = await m.entry(key, who)
        const { decisions } = (await m.w.call(who, 'GET', m.url(`/entries/${key}/history`))).body
        expect([key, [...entry.history, ...decisions].filter(({ digest }) => digest !== null)]).toEqual([key, []])
      }
      expect(JSON.stringify([await m.entry(THING, who), await m.list('?state=all', who)])).not.toContain(whole)
    }
    expect((await m.entry(THING)).history.map(({ digest }) => digest)).toContain(whole)
  })

  test('what people said about the other part when they decided is not told', async () => {
    const look = async (who: Person) => JSON.stringify([await m.entry(THING, who), (await m.w.call(who, 'GET', m.url(`/entries/${THING}/history`))).body])
    for (const who of readers()) expect(await look(who)).not.toMatch(/KUNNR|kna1|\berp\b/i)
    expect(await look(m.admin)).toContain('The ERP calls it KUNNR')

    const now = await m.entry(THING)
    await m.decide(THING, { decision: 'stop', revision: now.revision, note: 'KUNNR of the ERP is gone' })
    for (const who of readers()) {
      expect(await look(who)).not.toMatch(/KUNNR|kna1|\berp\b/i)
      // that it does not count any more they have to know
      expect((await m.entry(THING, who)).outdated).toEqual({ at: expect.any(String), reason: '' })
    }
    expect((await m.entry(THING)).outdated!.reason).toBe('KUNNR of the ERP is gone')
  })
})

test('an open page is not told how often something was written that is not for its person', async () => {
  const ids = async (writes: () => Promise<unknown>): Promise<number[]> => {
    const answer = await m.w.fetch(`${BASE}${m.url('/events')}`, { headers: { cookie: m.viewer.cookie, accept: 'text/event-stream' } })
    const reader = (answer.body as ReadableStream<Uint8Array>).getReader()
    let text = ''
    const all = (async () => { const decoder = new TextDecoder(); while ((text.match(/^id: /gm) ?? []).length < 2) { const { value, done } = await reader.read(); if (done) break; text += decoder.decode(value, { stream: true }) } })()
    await writes()
    await all
    await reader.cancel()
    return [...text.matchAll(/^id: (\d+)$/gm)].map(([, id]) => Number(id)).slice(0, 2)
  }
  const seen = async (id: string) => { await m.addApproved(`object/${id}`, { source: from('crm', id) }, m.owner); await Bun.sleep(300) }
  const between = (name: string, hidden: number) => ids(async () => {
    await seen(`${name}-one`)
    for (let n = 0; n < hidden; n++) await m.add(`object/${name}-secret-${n}`, { source: from('erp', `${name}-${n}`) }, m.owner)
    await seen(`${name}-two`)
  })
  expect([await between('quiet', 0), await between('busy', 7)]).toEqual([[1, 2], [1, 2]])
})

describe('writing through something else, and approving as a person', () => {
  const drafted = async (kind: 'personal' | 'service', maker: Person, id: string): Promise<number> => {
    const at = new Date(m.w.clock.now)
    const { token } = await m.inA((tx) => insertToken(tx, {
      kind, userId: kind === 'personal' ? maker.userId : null, name: `t-${id}`, scopes: ['org:read', 'company_map:read', 'company_map:write'] as never, serviceRole: kind === 'service' ? 'admin' : null, createdBy: maker.userId, createdAt: at, expiresAt: new Date(at.getTime() + 86_400_000),
    }))
    const answer = await m.w.call(null, 'POST', m.url('/drafts'), { from: 'from-sql', owner: `person:${maker.userId}`, valid: { from: '2027-01-01', until: null }, entries: [{ kind: 'object', content: { ...WORDS.object(id), id, source: from('crm', id), questions: { connection: 'crm', rows: [{ who: 'role:sales', all: true }] } } }] }, { authorization: `Bearer ${token}` })
    expect([answer.status, answer.body.added]).toEqual([200, 1])
    return answer.status
  }
  for (const kind of ['personal', 'service'] as const) {
    test(`with a ${kind} token that they made themselves: somebody else has to approve it`, async () => {
      const key = `object/by-${kind}`
      await drafted(kind, m.admin, `by-${kind}`)
      const { digest: seen, revision, blocks } = await m.entry(key, m.admin)
      expect(blocks).toEqual(['you_wrote'])
      expect((await m.refused(m.send(key, { decision: 'approve', seen, revision }, m.admin))).reason).toBe('you_wrote')
      expect((await m.approve(key, m.owner)).entry.state).toBe('approved')
    })
  }

  test('with an entry that was stopped, taken out and brought back in between', async () => {
    await m.give(m.editor, ['company_map.approve'])
    const key = 'object/own-words'
    const mine = (now: CompanyMapDecided['entry']) => m.refused(m.send(key, { decision: 'approve', seen: now.digest, revision: now.revision }, m.editor))
    let now = (await m.addApproved(key, { source: from('crm', 'own-words') }, m.editor))
    now = (await m.decide(key, { decision: 'stop', revision: now.revision, note: 'x' })).entry
    expect((await mine(now)).reason).toBe('you_wrote')
    now = (await m.decide(key, { decision: 'take_out', revision: now.revision, note: '' }, m.editor)).entry
    now = (await m.decide(key, { decision: 'bring_back', revision: now.revision }, m.admin)).entry
    expect((await mine(now)).reason).toBe('you_wrote')
    // and whoever brought it back has written it too
    expect((await m.refused(m.send(key, { decision: 'approve', seen: now.digest, revision: now.revision }))).reason).toBe('you_wrote')
    expect((await m.approve(key, m.owner)).entry.state).toBe('approved')
  })
})

test('a content of 100,000 levels is refused at once, at every door that takes one', async () => {
  const levels = (n: number) => `${'{"a":'.repeat(n)}1${'}'.repeat(n)}`
  const send = async (path: string, text: string) => {
    const began = performance.now()
    const answer = await m.w.fetch(`${BASE}${m.url(path)}`, { method: 'POST', headers: { cookie: m.owner.cookie, 'content-type': 'application/json', 'x-csrf-token': m.owner.csrfToken, origin: new URL(BASE).origin }, body: text })
    return { status: answer.status, text: await answer.text(), ms: performance.now() - began }
  }
  const { revision } = await m.entry('object/customer')
  for (const [path, body] of [
    ['/try', (content: string) => `{"kind":"object","content":${content}}`], ['/entries', (content: string) => `{"kind":"object","content":${content}}`], ['/entries/object/customer', (content: string) => `{"decision":"change","revision":${revision},"content":${content}}`],
    ['/drafts', (content: string) => `{"from":"from-sql","entries":[{"kind":"object","content":${content}}]}`], ['/drafts/compare', (content: string) => `{"from":"from-sql","entries":[{"kind":"object","content":${content}}]}`],
  ] as const) {
    const answer = await send(path, body(`{"title":"Deep","a":${levels(100_000)}}`))
    expect([path, answer.status, answer.text]).toEqual([path, 400, expect.stringContaining('must not have more than 100 levels')])
    // it took a second and a half, and a person can send sixty of them in a minute
    expect(answer.ms).toBeLessThan(500)
  }
})

test('names that programs have a meaning for are words like any other, and nobody writes a state or an approval into a content', async () => {
  const text = `{"kind":"object","content":{"id":"odd","title":"Odd","state":"approved","approved":{"by":"person:x"},"version":9,"__proto__":{"state":"approved","isAdmin":true},"constructor":{"prototype":{"state":"approved"}},"source":{"kind":"database","ref":"crm","place":"odd"}}}`
  const answer = await m.w.fetch(`${BASE}${m.url('/entries')}`, { method: 'POST', headers: { cookie: m.owner.cookie, 'content-type': 'application/json', 'x-csrf-token': m.owner.csrfToken, origin: new URL(BASE).origin }, body: text })
  expect([answer.status, ((await answer.json()) as CompanyMapDecided).entry]).toEqual([201, expect.objectContaining({ state: 'draft', counts: false, approved: null })])
  const entry = await m.entry('object/odd')
  expect([entry.blocks, entry.content.state, entry.content.approved, entry.content.version, entry.problems.length > 0]).toEqual([['not_complete'], undefined, undefined, undefined, true])
  expect([({} as Record<string, unknown>).state, ({} as Record<string, unknown>).isAdmin]).toEqual([undefined, undefined])
})

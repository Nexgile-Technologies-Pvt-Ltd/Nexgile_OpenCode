/** The made-up company that somebody tries the map with (PRV-5): every entry is one that the service would take, and no number is shown that nobody approved. */
import { GRAPH_KINDS } from '@nexgile/agent-ontology/graph'
import { describe, expect, test } from 'bun:test'
import type { CompanyMapEntry, CompanyMapKind } from '@nexgile/platform-client'
import { COMPANY_MAP_KINDS } from '@nexgile/platform-client'
import { ExampleCompany, QUESTIONS } from '../example/lumina'
import { companyMap } from '../map'
import { ALL } from '../place'

const ME = { id: '00000000-0000-4000-8000-00000000000e', name: 'Mara Made-up' }
const begin = () => { const company = new ExampleCompany(ME); return { company, calls: companyMap(company.client, company.orgId) } }
const answers = (company: ExampleCompany) => Object.fromEntries(QUESTIONS.map((one) => { const answer = company.answerTo(one); return [one.id, answer.is] }))
const question = (id: string) => QUESTIONS.find((one) => one.id === id)!

describe('the made-up company', () => {
  test('has entries of every kind, and each one is complete', async () => {
    const { company, calls } = begin()
    const entries: CompanyMapEntry[] = []
    for (const { kind, content } of company.memory.rows.values()) entries.push(await calls.get({ kind, id: content.id }))
    expect(new Set(entries.map(({ kind }) => kind))).toEqual(new Set(COMPANY_MAP_KINDS as readonly CompanyMapKind[]))
    for (const { kind, id, problems, origins, sources, owner, area, names } of entries) {
      expect({ kind, id, problems, hasOrigin: origins.length > 0, hasSource: sources.length > 0, hasOwner: owner !== null, hasArea: area !== null }).toEqual({ kind, id, problems: [], hasOrigin: true, hasSource: true, hasOwner: true, hasArea: true })
      // whatever an entry names is there
      expect(names.filter(({ state }) => state === null)).toEqual([])
    }
    expect(entries.filter(({ approved }) => approved && !approved.by)).toEqual([])
  })
  test('has some entries to decide, and whoever tries it may approve each of them', async () => {
    const { calls } = begin()
    const { entries, states, may, settings } = await calls.list({ ...ALL, state: 'open' }, { limit: 50 })
    expect(may).toEqual({ write: true, approve: true })
    expect(settings!.alone).toBe(true)
    expect([states.draft, states.outdated]).toEqual([12, 1])
    // beside one that counts something else was found: there is that to take over, and nothing to approve
    for (const item of entries) expect({ id: item.id, blocks: (await calls.get(item)).blocks }).toEqual({ id: item.id, blocks: item.proposed ? ['nothing_to_approve'] : [] })
    expect(entries.filter(({ proposed }) => proposed).map(({ id, state }) => [id, state])).toEqual([['product', 'approved']])
  })
  test('has as many that wait in its graph as in its list, so the number beside the name stays the same from tab to tab', async () => {
    const { company, calls } = begin()
    const signal = new AbortController().signal
    const waiting = async () => (await company.graph.read(signal)).entries.filter(({ state, leaving, proposed }) => state !== 'approved' || leaving || proposed).map(({ kind, id }) => `${kind}/${id}`).sort()
    const listed = async () => (await calls.list({ ...ALL, state: 'open' }, { limit: 50 })).entries.map(({ kind, id }) => `${kind}/${id}`).sort()
    expect((await listed()).length).toBe(14)
    expect(await waiting()).toEqual(await listed())
  })
  test('is drawn with the names of its sources', async () => {
    const { company } = begin()
    const { entries } = await company.graph.read(new AbortController().signal)
    // the graph has no box and no line for a match
    expect(entries.length).toBe([...company.memory.rows.values()].filter(({ kind }) => (GRAPH_KINDS as readonly string[]).includes(kind)).length)
    expect(new Set(entries.flatMap(({ sources }) => sources))).toEqual(new Set(['CRM', 'ERP', 'Support', 'Warehouse', 'Salesforce']))
    await company.graph.keep('none', new Map([['thing/customer', { x: 1, y: 2 }]]))
    expect((await company.graph.read(new AbortController().signal)).places.none.get('thing/customer')).toEqual({ x: 1, y: 2 })
  })
})

describe('an answer of it', () => {
  test('is there when everything that it rests on counts', () => {
    const { company } = begin()
    expect(answers(company)).toEqual({
      'turnover-november': 'answer', 'turnover-2026-by-country': 'answer', 'five-largest-customers': 'answer', 'orders-on-time-december': 'answer', 'claims-2026-by-region': 'answer',
      'margin-third-quarter': 'waiting', 'active-customers': 'waiting', 'turnover-against-target-by-region': 'waiting', 'shipping-cost-of-turnover-third-quarter': 'outdated',
      'turnover-by-person-in-charge': 'none', 'salaries-2026': 'none',
    })
  })
  test('never rests on an entry whose own page says that it gives no answer yet', async () => {
    const { company, calls } = begin()
    const waiting = new Map<string, string[]>()
    for (const { kind, state, content: { id } } of company.memory.rows.values()) {
      if (state !== 'approved') continue
      const gone = (await calls.get({ kind, id })).names.filter(({ counts }) => counts === false)
      if (gone.length > 0) waiting.set(`${kind}/${id}`, gone.map((one) => `${one.kind}/${one.id}`))
    }
    const wrong = QUESTIONS.filter((one) => company.answerTo(one).is === 'answer').flatMap(({ id, rests }) => rests.flatMap((key) => (waiting.get(key) ?? []).map((gone) => `${id}: ${key} waits for ${gone}`)))
    expect(wrong).toEqual([])
    // these wait for something that somebody still has to decide, and say so on their page
    expect([...waiting.keys()].sort()).toEqual(['link/call-account', 'link/refund-order', 'number/paid-back', 'number/returns-paid-back-on-time', 'word/return'])
  })
  test('comes with the approval, and goes when somebody takes it back', async () => {
    const { company, calls } = begin()
    const key = { kind: 'number', id: 'margin' } as const
    const draft = await calls.get(key)
    const { entry } = await calls.decide(key, { decision: 'approve', seen: draft.digest, revision: draft.revision, note: '' }, 'a')
    expect(company.answerTo(question('margin-third-quarter'))).toEqual({ is: 'answer', rows: [[null, 54907844.53]] })
    await calls.decide(key, { decision: 'stop', revision: entry.revision, note: 'Not sure any more' }, 'b')
    expect(company.answerTo(question('margin-third-quarter')).is).toBe('outdated')
  })
  test('is not the old number when somebody counts in another way now', async () => {
    const { company, calls } = begin()
    const key = { kind: 'number', id: 'turnover' } as const
    const { where } = (await calls.get(key)).content
    const change = async (over: Record<string, unknown>) => {
      const before = await calls.get(key)
      const { entry } = await calls.decide(key, { decision: 'change', revision: before.revision, content: { ...before.content, ...over }, note: '' }, crypto.randomUUID())
      return () => calls.decide(key, { decision: 'approve', seen: entry.digest, revision: entry.revision, note: '' }, crypto.randomUUID())
    }
    const approve = await change({ where: 'state = "D"' })
    // what was approved counts until somebody approves the new text
    expect(company.answerTo(question('turnover-november')).is).toBe('answer')
    await approve()
    expect(company.answerTo(question('turnover-november'))).toMatchObject({ is: 'changed', entry: { content: { id: 'turnover' } } })
    await (await change({ where, description: 'In other words' }))()
    expect(company.answerTo(question('turnover-november')).is).toBe('answer')
  })
  test('two people who try it do not meet', async () => {
    const [one, two] = [begin(), begin()]
    const key = { kind: 'word', id: 'quiet' } as const
    const { digest, revision } = await one.calls.get(key)
    await one.calls.decide(key, { decision: 'approve', seen: digest, revision, note: '' }, 'a')
    expect([(await one.calls.get(key)).state, (await two.calls.get(key)).state]).toEqual(['approved', 'draft'])
  })
})

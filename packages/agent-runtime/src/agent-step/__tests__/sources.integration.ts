/**
 * An agent that decides by approved pages (KDL-5), with the real parts around it: SharePoint's connector, the gateway, the record, the
 * questions to the owners and what they said before, on PostgreSQL. Only the model, Microsoft and the engine are made up.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { closeDocuments } from '../../connectors/sharepoint/__tests__/world.ts'
import type { Json, ModelAnswer, ModelClient, ModelRequest } from '../../contracts/index.ts'
import { type Company, company } from '../../knowledge/__tests__/company.ts'
import { InboxClockwork } from '../../people/index.ts'
import { listSourceAnswers } from '../../store/index.ts'
import { Decisions } from './deciding.ts'
import { calls, says } from './support.ts'

let w: Company
let decisions: Decisions
beforeAll(async () => {
  w = await company()
  decisions = new Decisions(w)
})
afterAll(async () => {
  await w.drop()
  await closeDocuments()
})
beforeEach(async () => {
  await w.open()
  await w.people.sql`delete from source_answers`
})

const OUTPUT: ObjectData = { type: 'object', required: ['days'], properties: { days: { type: 'integer', title: 'Days' } } }

/** Says at first what it wants, and then what it is told. A reader gives the number of days that stands in its document, and is asked by nobody else. */
class Model implements ModelClient {
  readonly read: string[] = []
  constructor(private readonly first: number, private readonly isNumber: boolean) {}
  async highestCost() {
    return { kind: 'cost' as const, usd: '0.001' }
  }
  async call({ tools, messages }: ModelRequest): Promise<ModelAnswer> {
    const last = messages.at(-1) as { text: string }
    if (tools.length === 0) {
      this.read.push(last.text)
      const found = /within (\d+) days/.exec(last.text.split('source="document')[1]!)
      return says(JSON.stringify({ days: found && { value: Number(found[1]), quote: found[0] } }))
    }
    if (messages.length === 1) return says('', calls(['find-rules', { question: 'lantern' }]))
    const days = /- days: (\d+), because/.exec(last.text)?.[1] ?? this.first
    return says(JSON.stringify({ days: this.isNumber ? Number(days) : String(days) }))
  }
}

async function decide({ first = 30, input = {}, output = OUTPUT }: { first?: number; input?: Json; output?: ObjectData } = {}) {
  const model = new Model(first, output === OUTPUT)
  return { ...(await decisions.decide({ model, output, input })), model }
}
const answer = (questionId: string, person: string, right: string) => decisions.answer(questionId, person, right)
const add = (name: string, days: number) => w.handbook.library.addFile(name, `A lantern comes back within ${days} days.`)

test('an old page that nobody has approved never gets into the answer, and the record names it with the reason', async () => {
  add('Rules.txt', 14)
  add('Old rules.txt', 30)
  await w.approve('Rules.txt')
  const run = await decide()
  expect(await run.end()).toBe('{"days":14}')
  expect(run.model.read).toHaveLength(1)
  expect(await run.thenBooks()).toEqual(['done', 1])
  expect(await run.events()).toMatchObject([{ result: 'decided', sources: [{ title: 'Rules.txt', version: '1.0', owner: 'finance-lead', until: '2030-12-31' }], fields: [{ field: 'days', value: 14 }], notUsed: [{ title: 'Old rules.txt', why: 'not_approved' }] }])
})

test('without an approved page the end is "I do not know"', async () => {
  add('Old rules.txt', 30)
  const run = await decide()
  expect(await run.end()).toBe('not_known: I do not know. No approved document says anything about it. One document was found that may not be used: nobody has approved it for decisions.')
  expect(run.model.read).toEqual([])
})

test('more approved pages than can be read: one of them may say something else, so nobody decides without it', async () => {
  for (let number = 1; number <= 11; number++) add(`Rules ${number}.txt`, number === 11 ? 30 : 14)
  for (let number = 1; number <= 11; number++) await w.approve(`Rules ${number}.txt`, { find: `Rules ${number}` })
  const run = await decide()
  expect(await run.end()).toBe('not_known: I do not know. More approved documents were found than can be read, so nobody knows whether they agree.')
  expect(await run.agentBooks()).toEqual(['waiting', 0])
})

test('an answer of free text can be compared with nothing, so what is done with it waits for a person', async () => {
  add('Rules.txt', 14)
  await w.approve('Rules.txt')
  const run = await decide({ output: { type: 'object', required: ['days'], properties: { days: { type: 'string' } } } })
  expect(await run.end()).toBe('{"days":"30"}')
  expect(await run.events()).toMatchObject([{ result: 'not_compared' }])
  expect(await run.thenBooks()).toEqual(['waiting', 0])
})

test('a page that changes after the answer and before the action: nothing is done, and the next run says that it does not know', async () => {
  add('Rules.txt', 14)
  await w.approve('Rules.txt')
  const run = await decide()
  expect(await run.end()).toBe('{"days":14}')
  w.handbook.library.change('Rules.txt', 'A lantern comes back within 15 days.')
  expect(await run.thenBooks()).toEqual(['refused data_changed', 0])
  expect(await (await decide()).end()).toContain('not_known')
})

test('a page that changes while the agent works: it searches again, decides by the new version, and the next step books without a person (#1487)', async () => {
  add('Rules.txt', 14)
  await w.approve('Rules.txt')
  const model = new Model(30, true)
  const call = model.call.bind(model)
  let searches = 0
  model.call = async (request) => {
    if (request.tools.length === 0 || request.messages.length !== 3 || searches++ > 0) return call(request)
    // it has version 1.0. Its owner writes 2.0 and approves it, and the agent looks once more
    w.handbook.library.change('Rules.txt', 'A lantern comes back within 15 days.')
    await w.approve('Rules.txt')
    return says('', calls(['find-rules', { question: 'lantern' }]))
  }
  const run = await decisions.decide({ model, output: OUTPUT, input: {} })
  expect(await run.end()).toBe('{"days":15}')
  expect(searches).toBe(1)
  expect(await run.events()).toMatchObject([{ result: 'decided', sources: [{ title: 'Rules.txt', version: '2.0' }] }])
  expect(await run.thenBooks()).toEqual(['done', 1])
})

describe('two approved pages that disagree', () => {
  beforeEach(async () => {
    add('A.txt', 14)
    add('B.txt', 30)
    await w.approve('A.txt', { owner: 'finance-lead' })
    await w.approve('B.txt', { owner: 'finance-head' })
  })

  test('both owners are asked, one is away and the other one answers, and nobody is asked again while both stay as they are', async () => {
    const run = await decide()
    const id = await run.asked()
    // Ada, Ben and Sam own one of them, and Cora the other one: all of them hear of it at once, and Otto does not
    await new InboxClockwork({ ...w.people.deps, clock: { now: w.people.clock.now, waitUntil: async () => {} } }, { mail: null }).round()
    expect(new Set((await w.people.notices(id)).map((notice) => notice.split(' ')[1]!))).toEqual(new Set(['ada', 'ben', 'sam', 'cora']))
    expect((await answer(id, 'otto', 'A.txt')).kind).toBe('refused')
    run.again()
    expect((await answer(id, 'cora', 'B.txt')).kind).toBe('taken')
    expect(await run.end()).toBe('{"days":30}')
    expect(await run.thenBooks()).toEqual(['done', 1])
    expect((await run.events()).map((event) => event.type === 'sources.compared' && [event.result, event.person])).toEqual([['conflict', null], ['decided', 'cora']])

    const next = await decide({ first: 14 })
    expect([await next.end(), await next.question()]).toEqual(['{"days":30}', null])
    // the page that was wrong is changed and approved again: what was said is about another version
    w.handbook.library.change('A.txt', 'A lantern comes back within 15 days.')
    await w.approve('A.txt', { owner: 'finance-lead' })
    const changed = await decide()
    const again = await changed.asked()
    expect((await answer(again, 'ada', 'A.txt')).kind).toBe('taken')
    expect(await changed.end()).toBe('{"days":15}')
    expect(await w.people.t.store.inArea('finance', (tx) => listSourceAnswers(tx))).toMatchObject([{ field: 'days', agent: 'refund-agent', person: 'ada', right: expect.any(String) }])
  })

  test('three runs that wait with the same question need one answer', async () => {
    const runs = await Promise.all([decide(), decide(), decide()])
    const ids = await Promise.all(runs.map((run) => run.asked()))
    expect(new Set(ids).size).toBe(3)
    expect((await answer(ids[1]!, 'cora', 'A.txt')).kind).toBe('taken')
    expect(await Promise.all(runs.map((run) => run.end()))).toEqual(Array(3).fill('{"days":14}'))
    expect(await answer(ids[0]!, 'ada', 'B.txt')).toMatchObject({ kind: 'late' })
    const counts = await w.people.sql`select count(*)::int as n from source_answers`
    expect(counts[0]).toEqual({ n: 1 })
  })

  test('the page for this country comes before the one for everywhere, and for another country only the other one holds', async () => {
    await w.approve('A.txt', { holdsFor: { country: ['DE'] } })
    const german = await decide({ input: { country: 'DE' } })
    expect(await german.end()).toBe('{"days":14}')
    expect(await german.events()).toMatchObject([{ fields: [{ said: [{ value: 14, stands: 'holds' }, { value: 30, stands: 'wider' }] }] }])
    const french = await decide({ input: { country: 'FR' } })
    expect(await french.end()).toBe('{"days":30}')
    expect(await french.events()).toMatchObject([{ notUsed: [{ title: 'A.txt', why: 'other_case' }] }])
  })
})

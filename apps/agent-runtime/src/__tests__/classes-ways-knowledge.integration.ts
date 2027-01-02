import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { handbookFiles } from '@nexgile/agent-runtime/testing'
import { unzipSync } from 'fflate'
import { type Area, AREAS, letterOf, MODEL_WAYS, openWaysWorld, SEARCH_WAYS, SECRET, type WaysWorld } from './classes-ways-world.ts'
import { fillFacts } from '@nexgile/agent-runtime/knowledge-facts'
import { FACT_KINDS, OWNER } from './knowledge-base.ts'
import type { TestCaller } from './callers.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(90_000)
/** Stands in a document with a class, and nowhere else. */
const MERLIN = 'Merlin'
const DOCUMENTS = [
  { key: 'desk', text: '# The desk\n\nThe desk answers each letter in 5 days. Part P-20 is built into unit U-1.' },
  { key: 'landing', text: `# Landing\n\nPROTECTED\n\nThe plane ${MERLIN} lands in the north. Part P-30 is built into unit U-2.\n\nPROTECTED` },
]
let w: WaysWorld
beforeAll(async () => {
  w = await openWaysWorld({
    files: handbookFiles({ base: 'letters' }), search: true, features: ['knowledge', 'knowledge_facts'],
    async before({ runtime: { bases, searching } }, area) {
      await bases.make(area, OWNER, { id: 'letters', title: 'Letters', about: '', owner: 'administrator', editors: [], searchers: ['case-officer', 'operator'], agents: ['*'], needsApproval: false, forTests: false, keepDays: 365 })
      await searching.set(area, OWNER, 'letters', { sort: true, draft: true })
      await bases.whenRead(area, OWNER, 'letters', await bases.change(area, OWNER, 'letters', { put: DOCUMENTS }), 20_000)
    },
  })
  // each area has made the vectors of what it may
  await until('the documents have their vectors', async () => AREAS.every((area) => w.hasHeard(area, 'vectors', 'answers each letter')) && w.hasHeard('sales', 'vectors', MERLIN), 9_000)
})
afterAll(() => w?.stop())

const WAYS = Object.keys(SEARCH_WAYS) as Array<keyof typeof SEARCH_WAYS>
const heard = (area: Area, word: string) => WAYS.filter((way) => w.hasHeard(area, way, word))
async function ask(area: Area, number: string, question: string): Promise<{ run: string; state: string; texts: string[] }> {
  const { status, body } = await w.ask(area, 'POST', '/workflows/ask/runs', { input: { number, question } })
  expect([area, status, body.error]).toEqual([area, 201, undefined])
  const look = async () => (await w.ask(area, 'GET', `/runs/${body.runId}`)).body
  await until(`the run of ${area} is over`, async () => ['done', 'failed', 'canceled'].includes((await look()).state))
  return { run: body.runId, state: (await look()).state, texts: (await w.ask(area, 'GET', `/runs/${body.runId}/events`)).body.events.flatMap(({ event }: any) => (event.type === 'action.done' ? event.output.map(({ text }: any) => text) : [])) }
}

test('a document with a class comes to no model that makes vectors', () => {
  expect(heard('finance', MERLIN)).toEqual([])
  expect(heard('sales', MERLIN)).toEqual(['vectors'])
})

test('the question of a case with a class comes to none of the models of the search, and it still finds what its words name', async () => {
  const question = letterOf('When does the desk answer a letter?').slice(0, 1_000)
  const [closed, open] = [await ask('finance', 'K-1', question), await ask('sales', 'K-1', question)]
  expect([closed.state, open.state]).toEqual(['done', 'done'])
  expect(heard('sales', SECRET)).toEqual(WAYS)
  expect(heard('finance', SECRET)).toEqual([])
  expect(closed.texts.join()).toContain('answers each letter in 5 days')
})

test('a question without a class finds a document with one: no model that sorts gets it, and the case has its class from then on', async () => {
  w.forget()
  const question = 'Which plane lands in the north?'
  const [closed, open] = [await ask('finance', 'K-2', question), await ask('sales', 'K-2', question)]
  expect(open.texts.join()).toContain(MERLIN)
  expect(heard('sales', MERLIN)).toEqual(['sorting'])
  expect(heard('finance', MERLIN)).toEqual([])
  expect(closed.texts.join()).toContain(MERLIN)
  expect((await w.ask('finance', 'GET', `/runs/${closed.run}/class`)).body.class.id).toBe('protected')
  expect((await w.ask('sales', 'GET', `/runs/${open.run}/class`)).body.class).toBeNull()
})

test('a reading for facts asks no model about a document with a class, and it reads the other ones', async () => {
  w.forget()
  const { store, clock, facts } = w.program.runtime
  for (const area of AREAS) {
    await store.inArea(area, (tx) => fillFacts(tx, 'letters', FACT_KINDS, [], OWNER.id, clock.now()))
    await facts.begin(area, OWNER, 'letters', { sources: null, names: null, again: true }, 1)
  }
  await until('both areas have read', () => AREAS.every((area) => w.hasHeard(area, 'draft', 'P-20') || w.hasHeard(area, 'own', 'P-20')) && w.hasHeard('sales', 'draft', MERLIN))
  await Bun.sleep(300)
  expect(heard('finance', MERLIN)).toEqual([])
  expect(MODEL_WAYS.filter((way) => w.hasHeard('finance', way, MERLIN))).toEqual(['own'])
})

test('whoever brings a document with a class that they may not see has its file until the base has it, and then those see it who may', async () => {
  const send = (words: string, more: Record<string, string>, who: TestCaller) => w.ask('finance', 'POST', `/knowledge-bases/letters/files?${new URLSearchParams({ name: 'visit.md', ...more })}`, new Blob([words], { type: 'application/octet-stream' }), who)
  const { runtime: { bases } } = w.program
  const { ada, otto, cara } = w.people.finance
  // an administrator who is no case officer looks after the base
  for (const [name, words, more, seenBy] of [['plain', 'A visit without a marking.', { class: 'protected' }, []], ['marked', letterOf('It is about a visit.'), {}, []], ['open', 'A visit for everybody.', {}, [ada, otto]]] as const) {
    const { status, body } = await send(words, more, ada)
    expect([name, status, body.error]).toEqual([name, 201, undefined])
    const change = await w.ask('finance', 'POST', '/knowledge-bases/letters/changes', { put: [{ name, file: body.id }] }, ada)
    expect([name, change.status, change.body.error]).toEqual([name, 201, undefined])
    await until('it is read', async () => (await bases.changes('finance', OWNER, 'letters', {}))[0]!.endedAt !== null)
    const reads = async (who: typeof ada) => (await w.ask('finance', 'GET', `/knowledge-bases/letters/document?name=${name}`, undefined, who)).status
    for (const who of [ada, otto]) expect([name, await reads(who)]).toEqual([name, seenBy.includes(who as never) ? 200 : 404])
    expect([name, await reads(cara)]).toEqual([name, 200])
    expect([name, (await w.ask('finance', 'GET', `/files/${body.id}`, undefined, ada)).status]).toEqual([name, seenBy.length > 0 ? 200 : 404])
  }
})

test('a knowledge base as a file has no document with a class that whoever saves it may not see, and says nothing of it', async () => {
  const { ada, cara } = w.people.finance
  const bases = '/knowledge-bases'
  const made = await w.ask('finance', 'POST', bases, { id: 'saved', title: 'Saved', owner: 'administrator', searchers: ['case-officer'], editors: ['case-officer'] }, ada)
  expect([made.status, made.body.error]).toEqual([201, undefined])
  await w.ask('finance', 'POST', `${bases}/saved/changes`, { put: [{ name: 'open', text: '# Open' }, { name: 'marked', text: letterOf('It is about a visit.') }] }, ada)
  await until('both are read', async () => (await w.program.runtime.bases.changes('finance', OWNER, 'saved', {}).catch(() => [{ endedAt: null }]))[0]?.endedAt !== null)
  const savedBy = async (who: TestCaller) => {
    const answer = await fetch(`${w.program.url}/api/v1/areas/finance${bases}/saved/whole/file`, { headers: who.headers })
    const entries = unzipSync(new Uint8Array(await answer.arrayBuffer()))
    return JSON.parse(new TextDecoder().decode(entries['knowledge-base.json'])) as { documents: Array<{ name: string; class: string | null }>; whole: Record<string, number> }
  }
  const all = await savedBy(cara)
  expect(all.documents.map(({ name, class: its }) => [name, its])).toEqual([['marked', 'protected'], ['open', null]])
  const some = await savedBy(ada)
  expect([some.documents.map(({ name }) => name), some.whole]).toEqual([['open'], { ...some.whole, documents: 1, hidden: 0, lost: 0 }])
  expect(JSON.stringify(some)).not.toContain('marked')
})

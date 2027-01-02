/**
 * Something in a document was wrong from Friday to Monday (#2215): which conversations it has touched, over HTTP and with real runs of the example "helpdesk", and the way from there to people who look
 * at each of them again (docs/agents/knowledge-bases.md, "Something in a document was wrong"). What a repeat takes over, and what runs start each other, is in `store/__tests__/documents-read.integration.ts`.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { forgetCase, getRun } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { type Heard, helpdeskIn, HelpdeskWorld, Talker, type Took, withDamage, wordsOf } from './helpdesk.ts'
import { OWNER } from './knowledge-base.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(90_000)
const BASE = 'price-lists'
const PRICES = `knowledge/${BASE}/prices`

const world = new HelpdeskWorld()
/** The price stands in the document. Whoever asks for two of them gets it from the answer before. */
world.script = ({ asked, answers, said }: Heard) => {
  const question = asked.at(-1)!
  if (/two of them/.test(question)) return `Two lamps cost ${Number(/(\d+) euros/.exec(said.at(-1)!)![1]) * 2} euros.`
  if (!/lamp/.test(question)) return 'Good morning.'
  return answers.length === 0 ? { tool: 'find-rules', input: { question: 'What does a lamp cost?' } } : `A lamp costs ${/lamp costs (\d+) euros/.exec(answers[0]!)![1]} euros.`
}
let t: TestInstallation
let program: Program
let people: Record<'olga' | 'ada' | 'ines' | 'pam' | 'nora', TestCaller>
let talkers: Record<'mia' | 'tom', Talker>

beforeAll(async () => {
  t = await createInstallation((text) => world.settings(text).replaceAll('features: [chat]', 'features: [chat, knowledge, runs]'))
  program = await t.start({ fetch: world.fetch })
  await program.runtime.bases.make('finance', OWNER, { id: BASE, title: 'Price lists', about: '', owner: 'administrator', editors: [], searchers: ['employee', 'operator'], agents: ['*'], needsApproval: false, forTests: false, keepDays: 365 })
  const release = withDamage()
  await helpdeskIn(program, { ...release, change: { ...release.change, 'connections.yaml': ['kind: documents', `kind: knowledge\n    base: ${BASE}`] } })
  people = {
    ada: await addPerson(program, 'Ada', { finance: ['administrator'] }), olga: await addPerson(program, 'Olga', { finance: ['operator'] }), ines: await addPerson(program, 'Ines', { finance: ['approver'] }),
    // she has only a role that the package names, so she hears of no document
    pam: await addPerson(program, 'Pam', { finance: ['finance-lead'] }), nora: await addPerson(program, 'Nora', { sales: ['administrator', 'operator'] }),
  }
  talkers = { mia: new Talker(() => program, await addPerson(program, 'Mia', { finance: ['employee'] })), tom: new Talker(() => program, await addPerson(program, 'Tom', { finance: ['employee'] })) }
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})

async function write(key: string, text: string | null): Promise<void> {
  const change = await program.runtime.bases.change('finance', OWNER, BASE, text === null ? { remove: [key] } : { put: [{ key, title: key, text }] })
  expect((await program.runtime.bases.whenRead('finance', OWNER, BASE, change, 30_000)).endedAt).not.toBeNull()
}
const lamp = (euros: number): string => `# Lamps\n\nA lamp costs ${euros} euros.`
async function says(who: keyof typeof talkers, text: string, before?: Took): Promise<Took & { says: string | undefined }> {
  const took = await (before ? talkers[who].send(before, text) : talkers[who].begin(text))
  return { ...took, says: wordsOf(await talkers[who].answer(took)) }
}
const ask = (who: keyof typeof people, method: string, path: string, body?: unknown) => call(program, people[who], method, `/api/v1/areas/finance${path}`, body)
const asked = (words: object): string => new URLSearchParams({ limit: '200', ...words }).toString()
const runs = async (words: object, who: keyof typeof people = 'olga'): Promise<string[]> => {
  const { status, body } = await ask(who, 'GET', `/runs?${asked(words)}`)
  expect([status, body.error]).toEqual([200, undefined])
  return body.runs.map(({ id }: { id: string }) => id).toSorted()
}
const reads = (name = 'prices', who: keyof typeof people = 'ada') => ask(who, 'GET', `/knowledge-bases/${BASE}/document/reads?name=${encodeURIComponent(name)}`)

test('a wrong price stands in a list from Friday to Monday, and every answer that it has touched is found and looked at again', async () => {
  await write('prices', lamp(49))
  const before = await says('tom', 'What does a lamp cost?')
  await write('prices', lamp(39))
  const hello = await says('mia', 'Hello')
  const price = await says('mia', 'What does a lamp cost?', hello)
  const two = await says('mia', 'And two of them?', price)
  // another document changes meanwhile, and the price list stays as it is
  await write('hotels', '# Hotels\n\nA night costs at most 120 euros.')
  const again = await says('tom', 'And what does a lamp cost today?', before)
  await write('prices', lamp(49))
  const after = await says('mia', 'What does a lamp cost today?')
  expect([before, price, two, again, after].map(({ says }) => says)).toEqual(['A lamp costs 49 euros.', 'A lamp costs 39 euros.', 'Two lamps cost 78 euros.', 'A lamp costs 39 euros.', 'A lamp costs 49 euros.'])

  // a run ends a moment after its answer
  await until('the last run is over', async () => (await ask('olga', 'GET', `/runs/${after.run}`)).body.state === 'done')

  const { document, versions } = (await reads()).body
  expect(document).toBe(PRICES)
  expect(versions).toEqual([
    { version: '4', runs: 1, open: 0, first: expect.any(String), last: expect.any(String) }, { version: '2', runs: 2, open: 0, first: expect.any(String), last: expect.any(String) },
    { version: '1', runs: 1, open: 0, first: expect.any(String), last: expect.any(String) },
  ])
  expect(versions[1].first < versions[1].last).toBeTrue()

  const ids = (...all: Took[]): string[] => all.map(({ run }) => run).toSorted()
  const wrong = { document: PRICES, documentVersion: '2' }
  expect(await runs(wrong)).toEqual(ids(price, again))
  expect(await runs({ ...wrong, documentBy: 'read' })).toEqual(ids(price, again))
  expect(await runs({ ...wrong, documentBy: 'touched' })).toEqual(ids(price, two, again))
  expect(await runs({ document: PRICES, documentVersion: '1,4' })).toEqual(ids(before, after))
  expect(await runs({ document: `knowledge/nobody/prices\n${PRICES}` })).toEqual(ids(before, price, again, after))
  expect(await runs({ ...wrong, documentBy: 'touched', not: 'document' })).toEqual(ids(before, hello, after))
  expect(await runs({ ...wrong, documentVersion: '3' })).toEqual([])
  expect(await runs({ ...wrong, documentBy: 'touched', search: 'nothing' })).toEqual([])
  expect((await ask('olga', 'GET', `/runs/numbers?${new URLSearchParams({ ...wrong, documentBy: 'touched', last: '7d' })}`)).body).toMatchObject({ runs: 3, of: 6 })

  // three people look again at what it has touched
  const filter = { ...wrong, documentBy: 'touched' }
  expect((await ask('olga', 'POST', '/rechecks/look', { filter })).body).toMatchObject({ found: 3, able: 3 })
  const { status, body: recheck } = await ask('olga', 'POST', '/rechecks', { name: 'The wrong price', why: 'The list named 39 euros from Friday to Monday.', filter })
  expect([status, recheck.runs]).toEqual([201, 3])
  const list = (await ask('ines', 'GET', `/rechecks/${recheck.id}/runs`)).body.runs
  expect(list.map(({ run }: { run: string }) => run).toSorted()).toEqual(ids(price, two, again))

  // the list is taken out, and its reads are still known
  await write('prices', null)
  expect((await reads()).body.versions.map(({ version, runs }: { version: string; runs: number }) => [version, runs])).toEqual([['4', 1], ['2', 2], ['1', 1]])

  // when the personal data of a case is deleted, nobody hears any more what its runs have read
  expect(await program.runtime.store.inArea('finance', async (tx) => forgetCase(tx, (await getRun(tx, price.run))!.caseId))).toMatchObject({ runs: expect.any(Array) })
  expect(await runs({ document: PRICES })).toEqual(ids(before, again, after))
  expect((await reads()).body.versions.map(({ version, runs }: { version: string; runs: number }) => [version, runs])).toEqual([['4', 1], ['2', 1], ['1', 1]])
  // and the list of who looks again keeps its own numbers
  expect((await ask('olga', 'GET', `/rechecks/${recheck.id}`)).body.recheck).toMatchObject({ runs: 3 })
})

test('who hears of it: whoever changes documents hears how many, and whoever sees all runs finds them', async () => {
  const wrong = { document: PRICES, documentVersion: '2' }
  for (const who of ['olga', 'ines', 'pam'] as const) expect([who, (await reads('prices', who)).status]).toEqual([who, who === 'olga' ? 403 : 404])
  expect((await reads('prices', 'nora')).status).toBe(404)
  expect(await runs(wrong, 'pam')).toEqual([])
  expect(await runs({ ...wrong, documentBy: 'touched', not: 'document' }, 'pam')).toEqual([])
  // she may search in the base, and sees her own conversations
  expect((await call(program, talkers.mia.who, 'GET', `/api/v1/areas/finance/knowledge-bases/${BASE}/document/reads?name=prices`)).status).toBe(403)
  expect((await call(program, talkers.mia.who, 'GET', `/api/v1/areas/finance/runs?${asked(wrong)}`)).body.runs ?? []).toEqual([])
  // a name that nobody knows sounds like one that nobody has read
  expect((await reads('no such list')).body).toEqual({ document: `knowledge/${BASE}/no such list`, versions: [] })
  const key = await addKey(program, 'finance', 'auditor')
  expect((await call(program, key, 'GET', `/api/v1/areas/finance/runs?${asked(wrong)}`)).body.runs).toHaveLength(1)
})

test('a question without its document is refused, and so is what is too long', async () => {
  for (const [words, field] of [[{ documentVersion: '2' }, 'documentVersion'], [{ documentBy: 'touched' }, 'documentBy'], [{ document: PRICES, documentBy: 'all' }, 'documentBy'], [{ document: 'x'.repeat(2_001) }, 'document'], [{ document: Array.from({ length: 51 }, (_, n) => `d${n}`).join('\n') }, 'document']] as const) {
    const { status, body } = await ask('olga', 'GET', `/runs?${new URLSearchParams(words as Record<string, string>)}`)
    expect([field, status, body.error.fields?.[0]?.field]).toEqual([field, 400, field])
  }
  expect((await ask('olga', 'POST', '/rechecks/look', { filter: { documentVersion: '2' } })).status).toBe(400)
})

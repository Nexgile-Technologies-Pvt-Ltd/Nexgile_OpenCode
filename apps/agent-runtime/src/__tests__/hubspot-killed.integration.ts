/**
 * HubSpot in depth (ACT-7) with the real program as processes of its own, which are killed again and again while they work: each deal gets one whole quote,
 * each contact its new value once, each newsletter goes to each reader once, and each product and each call is there once.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type FakeApps, startFakeApps } from '../../../../infra/dev/fake-apps.ts'
import { names, runsOf } from './falling-programs.ts'
import { actionWorkflow } from './google-office.ts'
import { CHANGED, free, HAS_LEVEL, hub, HUB_KEY, hubFiles, IS_OUT, NAME, NUMBER, READS } from './hubspot-office.ts'
import { LESS_THAN_A_MINUTE, ProgramsWithSystems, type SlowLine, slowLine } from './programs-with-systems.ts'

setDefaultTimeout(1_500_000)

const WORK = ['quote', 'level', 'letter', 'product', 'call'] as const
const MOST = 20
/** A look says for sure that a call never arrived. Then nothing has happened, and the step does it once more. */
const AGAIN = { retry: { attempts: 5, wait: '1s' } }
const FILES = hubFiles(
  ...READS,
  hub('quote', 'quote', 'make-quote-for-deal', 'Make a quote', { takes: ['deal', 'title', 'expiresOn', 'lines'], decides: free(['${run.caseId}'], { read: 'quotes', with: { deal: '${input.deal}' }, expect: 'len(${output}) > 0' }) }),
  hub('contact', 'level', 'change-many', 'Bring contacts up to date', { takes: ['records'], values: { object: 'contacts' }, decides: free(['${run.caseId}'], HAS_LEVEL) }),
  hub('email', 'letter', 'send-marketing-email', 'Send the newsletter', { takes: ['email'], decides: free(['${run.caseId}'], IS_OUT) }),
  hub('product', 'product', 'make-product', 'Make a product', { takes: ['name', 'number', 'price'], decides: free(['${run.caseId}'], { read: 'products', with: { number: '${input.number}' }, expect: 'len(${output}) > 0' }) }),
  hub('call', 'call', 'write-down-call', 'Write a call down', { takes: ['contact', 'title', 'minutes'], decides: free(['${run.caseId}'], { read: 'calls', with: { contact: '${input.contact}' }, expect: 'len(${output}) > 0' }) }),
  actionWorkflow('quote', { order: NAME, deal: NUMBER }, { deal: '${input.deal}', title: '${input.order}', expiresOn: '2030-04-30', lines: [{ product: '70000000001', quantity: '10', discountPercent: '5', taxRate: '101' }, { name: 'Setting up', quantity: '1.5', price: '80' }] }, AGAIN),
  actionWorkflow('level', { order: NAME, records: CHANGED }, { records: '${input.records}' }, AGAIN),
  actionWorkflow('letter', { order: NAME, email: NUMBER }, { email: '${input.email}' }, AGAIN),
  actionWorkflow('product', { order: NAME }, { name: '${input.order}', number: '${input.order}', price: '12.50' }, AGAIN),
  actionWorkflow('call', { order: NAME, contact: NUMBER }, { contact: '${input.contact}', title: '${input.order}', minutes: 5 }, AGAIN),
  ['tests/comes-back.yaml', JSON.stringify({ id: 'comes-back', title: 'A product is made', workflow: 'product', input: { order: 'one' }, must: true, expect: { actions: [{ action: 'product', times: 1 }] } })],
)

let apps: FakeApps
/** Between the programs and HubSpot, so that they fall while an answer is on its way. */
let line: SlowLine
let programs: ProgramsWithSystems
const there = () => apps.state('hubspot') as any
const order = async (command: string, input: object): Promise<any> => apps.do('hubspot', command, input as never)
/** By hand in HubSpot, and not through the line. It waits when the ten seconds are used up. */
async function byHand(path: string, body: object, method = 'POST'): Promise<any> {
  for (;;) {
    const answer = await fetch(`${apps.url}/api.hubapi.com${path}`, { method, headers: { authorization: `Bearer ${HUB_KEY.HUBSPOT_TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    if (answer.status === 429) { await Bun.sleep(1_000); continue }
    if (!answer.ok) throw new Error(`${path}: ${answer.status} ${await answer.text()}`)
    return answer.status === 204 ? null : await answer.json()
  }
}
const made = async (kind: string, properties: object, associations: object[] = []): Promise<string> => String((await byHand(`/crm/objects/2026-09/${kind}`, { properties, associations })).id)

beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  // HubSpot asks with POST too: only what changes something is worth a kill
  line = slowLine(apps.url, (method, path) => method !== 'GET' && !/\/(search|batch\/read|statuses\/batch\/read)$/.test(path))
  programs = await ProgramsWithSystems.open(line, { hubspot: { settings: { sign_in: 'key', asks_nobody: ['send-marketing-email'] }, key: HUB_KEY.HUBSPOT_TOKEN, workflows: WORK } }, FILES)
}, 60_000)
afterAll(async () => {
  await programs?.drop()
  await line?.close()
  await apps?.stop()
})

interface Work { order: string; workflow: (typeof WORK)[number]; input: object }
/** So many of each kind, and the records that they work with. `sign`: what their names begin with. */
async function worksOf(sign: string, count: number): Promise<{ all: Work[]; check(): void }> {
  const [quotes, levels, letters, products, calls] = ['Q', 'L', 'E', 'P', 'C'].map((kind) => names(`${sign}${kind}-`, count)) as [string[], string[], string[], string[], string[]]
  const kim = String(there().contacts.find((one: any) => one.email === 'kim@kunde.test').id)
  const { contacts: people } = (await order('people', { count: count * MOST, list: '11' })) as { contacts: string[] }
  const partOf = (at: number): string[] => people.slice(at * MOST, (at + 1) * MOST)
  const deals: Record<string, string> = {}
  for (const name of quotes) deals[name] = await made('deals', { dealname: name, dealstage: 'contractsent', amount: '100' }, [{ to: { id: kim }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 3 }] }])
  const emails: Record<string, string> = {}
  for (const name of letters) emails[name] = String((await byHand('/marketing/emails/2026-09/clone', { id: '60000000001', cloneName: name })).id)
  await order('requests', { again: true })
  const works = (workflow: Work['workflow'], orders: readonly string[], input: (order: string, at: number) => object): Work[] => orders.map((name, at) => ({ order: name, workflow, input: input(name, at) }))
  return {
    all: [
      ...works('quote', quotes, (name) => ({ deal: deals[name] })), ...works('level', levels, (_, at) => ({ records: partOf(at).map((record) => ({ record, values: [{ field: 'contract_level', value: at % 2 ? 'gold' : 'silver' }] })) })),
      ...works('letter', letters, (name) => ({ email: emails[name] })), ...works('product', products, () => ({})), ...works('call', calls, (_, at) => ({ contact: partOf(at)[0] })),
    ],
    check() {
      const now = there()
      const ones = Array.from({ length: count }, () => 1)
      const times = (all: any[], of: (one: any) => unknown, wanted: readonly string[]): number[] => wanted.map((name) => all.filter((one) => of(one) === name).length)
      const standing = now.quotes.filter((one: any) => one.archived !== true)
      expect(times(standing, ({ hs_title }) => hs_title, quotes)).toEqual(ones)
      // each of them is whole
      const linesOf = (id: string): number => now.line_items.filter(({ links }: any) => links.includes(`quotes/${id}`)).length
      expect(quotes.map((name) => linesOf(standing.find((one: any) => one.hs_title === name).id))).toEqual(quotes.map(() => 2))
      expect(levels.flatMap((_, at) => partOf(at).map((id) => now.contacts.find((one: any) => String(one.id) === id).contract_level))).toEqual(levels.flatMap((_, at) => partOf(at).map(() => (at % 2 ? 'gold' : 'silver'))))
      for (const name of letters) {
        const to = now.sent.filter((one: any) => String(one.email) === emails[name]).map((one: any) => one.to)
        expect([name, to.length > 0, new Set(to).size]).toEqual([name, true, to.length])
      }
      expect(times(now.products, ({ hs_sku }) => hs_sku, products)).toEqual(ones)
      expect(times(now.calls, ({ hs_call_title }) => hs_call_title, calls)).toEqual(ones)
    },
  }
}
const begin = ({ order: name, workflow, input }: Work): Promise<unknown> => programs.post(`/workflows/${workflow}/runs`, { input: { order: name, ...input } })
/** Each run is done, and nobody has to look what became of an action. */
async function whenDone(all: readonly Work[], withinMs?: number): Promise<void> {
  const states = await programs.whenOver(all.map(({ order: name }) => name), withinMs)
  const others = await Promise.all(all.filter(({ order: name }) => states[name] !== 'done').map(({ order: name, workflow }) => runsOf(programs.t, workflow, name)))
  expect(others.flat()).toEqual([])
  expect(await programs.unknown()).toEqual([])
}

test('three programs are killed more than 50 times while they make quotes, bring contacts up to date, send newsletters, make products and write calls down: each happens once', async () => {
  let [falls, runs] = [0, 0]
  // For less than a minute at a time: a call that was killed goes again after 70 seconds, and after its third time a run ends and says that nothing happened
  for (const sign of ['K', 'L', 'M', 'N', 'O', 'P']) {
    if (falls > 50) break
    const works = await worksOf(sign, 6)
    runs += works.all.length
    falls += await programs.fallWhile(26, () => Promise.all(works.all.map(async (one) => (await Bun.sleep(Math.random() * 35_000), begin(one)))), LESS_THAN_A_MINUTE)
    await whenDone(works.all, 300_000)
    works.check()
    // no contact was changed by more than one request
    expect(((await order('requests', {})) as { twice: number }).twice).toBe(0)
  }
  expect(falls).toBeGreaterThan(50)
  // else nothing was tried
  expect(line.cut.before + line.cut.after).toBeGreaterThan(5)
  console.log(`${falls} falls, ${runs} runs, ${line.cut.before} calls cut on their way, ${line.cut.after} answers cut on their way back`)
  await programs.stopAll()
})

test('the database is away for 30 seconds while they work: each thing is there once afterwards, and the program has not ended', async () => {
  const works = await worksOf('D', 2)
  const { child } = await programs.withoutDatabase(30_000, () => works.all.map(begin))
  await whenDone(works.all, 200_000)
  works.check()
  expect(child.exitCode).toBeNull()
})

test('the token of HubSpot stands neither in the log nor in a table', async () => {
  expect(await programs.keysSeen()).toEqual([])
})

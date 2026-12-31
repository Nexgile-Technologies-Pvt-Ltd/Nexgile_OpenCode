/**
 * Salesforce (ACT-6) with the real program as processes of its own, which are killed again and again while they work: each mail leaves once, each lead
 * becomes one customer, each person comes into the campaign once, each note is there once, and each record goes to its new owner.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type FakeApps, startFakeApps } from '../../../../infra/dev/fake-apps.ts'
import { names } from './falling-programs.ts'
import { actionWorkflow, FREE } from './google-office.ts'
import { LESS_THAN_A_MINUTE, ProgramsWithSystems, type SlowLine, slowLine } from './programs-with-systems.ts'
import { AT_SALES, crm, IS_HANDED_OVER, LAST_CHANGED, MAY_ASK, SALES_KEY, salesFiles, soql } from './salesforce-office.ts'

setDefaultTimeout(1_500_000)

const [NAME, NUMBER] = [{ type: 'string', maxLength: 100 }, { type: 'string', maxLength: 18 }]
const WORK = ['mail', 'turn', 'take-in', 'note', 'hand-over'] as const
/** `check`: how the program sees afterwards that it happened. `late`: Salesforce shows at once what was done, so nobody has to wait five minutes until it is said that a call did not arrive. */
const once = (check: object) => ({ key: ['${run.caseId}'], effect: 'final', undo: null, ...FREE, check: { ...check, late: '90s' } })
const FILES = salesFiles(
  soql('mail', 'mails', 'Mails to somebody', ['EmailMessageRelation', 'EmailMessage'], 'SELECT EmailMessage.Subject FROM EmailMessageRelation WHERE RelationId IN :people', ['people']),
  crm('lead', 'lead', 'read-lead', 'One lead'),
  LAST_CHANGED,
  crm('campaign', 'people', 'list-people-in-campaign', 'Who is in the campaign', { takes: ['campaign'] }),
  crm('note', 'notes', 'find-notes', 'Notes at a record', { takes: ['about'] }),
  crm('mail', 'mail', 'send-email', 'Write to somebody', { takes: ['to', 'subject', 'text'], decides: once({ read: 'mails', with: { people: '${input.to}' }, expect: 'len(${output.rows}) > 0' }) }),
  crm('lead', 'turn', 'turn-lead-into-customer', 'Make a customer of a lead', { takes: ['lead', 'opportunityName'], decides: once({ read: 'lead', with: { lead: '${input.lead}' }, expect: '${output.isConverted}' }) }),
  crm('campaign', 'take-in', 'add-to-campaign', 'Take somebody in', { takes: ['campaign', 'people'], decides: once({ read: 'people', with: { campaign: '${input.campaign}' }, expect: 'len(${output}) > 0' }) }),
  crm('note', 'note', 'make-note', 'Write a note', { takes: ['about', 'title', 'text'], decides: once({ read: 'notes', with: { about: '${input.about}' }, expect: 'len(${output}) > 0' }) }),
  crm('company', 'hand-over', 'hand-over-records', 'Hand a company over', { decides: once(IS_HANDED_OVER) }),
  actionWorkflow('mail', { order: NAME, person: NUMBER }, { to: ['${input.person}'], subject: '${input.order}', text: 'It is written.' }),
  actionWorkflow('turn', { order: NAME, lead: NUMBER }, { lead: '${input.lead}', opportunityName: '${input.order}' }),
  actionWorkflow('take-in', { order: NAME, person: NUMBER, campaign: NUMBER }, { campaign: '${input.campaign}', people: ['${input.person}'] }),
  actionWorkflow('note', { order: NAME, about: NUMBER }, { about: '${input.about}', title: '${input.order}', text: 'It is written.' }),
  actionWorkflow('hand-over', { order: NAME, company: NUMBER, owner: NUMBER }, { records: [{ record: '${input.company}', owner: '${input.owner}' }] }),
  ['tests/comes-back.yaml', JSON.stringify({ id: 'comes-back', title: 'A mail is sent', workflow: 'mail', input: { order: 'one', person: '1' }, must: true, expect: { actions: [{ action: 'mail', times: 1 }] } })],
)

let apps: FakeApps
/** Between the programs and Salesforce, so that they fall while an answer is on its way. */
let line: SlowLine
let programs: ProgramsWithSystems
const there = () => apps.state('salesforce') as any
const make = async (kind: string, fields: object): Promise<string> => ((await apps.do('salesforce', 'make', { kind, fields } as never)) as { id: string }).id

beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  line = slowLine(apps.url)
  const settings = { ...AT_SALES, ...MAY_ASK, asks_nobody: ['turn-lead-into-customer', 'hand-over-records'] }
  programs = await ProgramsWithSystems.open(line, { salesforce: { settings, key: SALES_KEY.SALESFORCE_SECRET, workflows: WORK } }, FILES)
}, 60_000)
afterAll(async () => {
  await programs?.drop()
  await line?.close()
  await apps?.stop()
})

interface Work { order: string; workflow: (typeof WORK)[number]; input: Record<string, string> }
/** So many of each kind, and the records that they work with. `sign`: what their names begin with. */
async function worksOf(sign: string, count: number): Promise<{ all: Work[]; check(): void }> {
  const [mails, customers, entries, notes, handed] = ['M', 'C', 'T', 'N', 'H'].map((kind) => names(`${sign}${kind}-`, count)) as [string[], string[], string[], string[], string[]]
  const { mia, eddie } = there().users
  const campaign = await make('Campaign', { Name: `Fair ${sign}`, IsActive: true })
  const people = Object.fromEntries(await Promise.all([...mails, ...customers, ...entries].map(async (name) => [name, await make('Lead', { LastName: name, Company: `Firm ${name}`, Email: `${name.toLowerCase()}@firm.test`, Status: 'Open - Not Contacted' })])))
  const companies = Object.fromEntries(await Promise.all([...notes, ...handed].map(async (name) => [name, await make('Account', { Name: `Company ${name}`, OwnerId: eddie })])))
  const before = there().mails.length
  const works = (workflow: Work['workflow'], orders: readonly string[], input: (order: string) => Record<string, string>) => orders.map((order) => ({ order, workflow, input: input(order) }))
  return {
    all: [
      ...works('mail', mails, (order) => ({ person: people[order] })), ...works('turn', customers, (order) => ({ lead: people[order] })), ...works('take-in', entries, (order) => ({ person: people[order], campaign })),
      ...works('note', notes, (order) => ({ about: companies[order] })), ...works('hand-over', handed, (order) => ({ company: companies[order], owner: mia })),
    ],
    check() {
      const now = there()
      const ones = Array.from({ length: count }, () => 1)
      const times = (all: any[], of: (one: any) => unknown, wanted: readonly string[]): number[] => wanted.map((name) => all.filter((one) => of(one) === name).length)
      expect(times(now.mails.slice(before), ({ subject }) => subject, mails)).toEqual(ones)
      expect(now.mails).toHaveLength(before + count)
      expect(times(now.accounts, ({ Name }) => Name, customers.map((name) => `Firm ${name}`))).toEqual(ones)
      expect(times(now.contacts, ({ LastName }) => LastName, customers)).toEqual(ones)
      expect(times(now.opportunities, ({ Name }) => Name, customers)).toEqual(ones)
      expect(times(now.members.filter(({ CampaignId }: any) => CampaignId === campaign), ({ LeadId }) => LeadId, entries.map((name) => people[name]!))).toEqual(ones)
      expect(times(now.notes, ({ Title }) => Title, notes)).toEqual(ones)
      expect(handed.map((name) => now.accounts.find(({ Id }: any) => Id === companies[name]).OwnerId)).toEqual(handed.map(() => mia))
    },
  }
}
const begin = ({ order, workflow, input }: Work): Promise<unknown> => programs.post(`/workflows/${workflow}/runs`, { input: { order, ...input } })
/** Each run is done, and nobody has to look what became of an action. */
async function whenDone(all: readonly Work[], withinMs?: number): Promise<void> {
  const states = await programs.whenOver(all.map(({ order: name }) => name), withinMs)
  expect(all.flatMap(({ order: name }) => (states[name] === 'done' ? [] : [[name, states[name]]]))).toEqual([])
  expect(await programs.unknown()).toEqual([])
}

test('three programs are killed more than 50 times while they write mails, make customers, take in people, write notes and hand companies over: each happens once', async () => {
  let [falls, runs] = [0, 0]
  // For less than a minute at a time: a call that was killed goes again after 70 seconds, and after its third time a run ends and says that nothing happened
  for (const sign of ['K', 'L', 'M', 'N', 'O', 'P']) {
    if (falls > 50) break
    const works = await worksOf(sign, 20)
    runs += works.all.length
    falls += await programs.fallWhile(26, () => Promise.all(works.all.map(async (one) => (await Bun.sleep(Math.random() * 35_000), begin(one)))), LESS_THAN_A_MINUTE)
    await whenDone(works.all, 260_000)
    works.check()
  }
  expect(falls).toBeGreaterThan(50)
  // else nothing was tried
  expect(line.cut.before + line.cut.after).toBeGreaterThan(10)
  console.log(`${falls} falls, ${runs} runs, ${line.cut.before} calls cut on their way, ${line.cut.after} answers cut on their way back`)
  await programs.stopAll()
})

test('the database is away for 30 seconds while they work: each thing is there once afterwards, and the program has not ended', async () => {
  const works = await worksOf('D', 3)
  const { child } = await programs.withoutDatabase(30_000, () => works.all.map(begin))
  await whenDone(works.all, 200_000)
  works.check()
  expect(child.exitCode).toBeNull()
})

test('neither the secret of the program nor a token of Salesforce stands in the log or in a table', async () => {
  expect(await programs.keysSeen()).toEqual([])
})

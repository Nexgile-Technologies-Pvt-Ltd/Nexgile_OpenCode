/**
 * The examples `credit-check` and `new-offer`, of which the second one calls the first (docs/agents/other-packages.md), as the active releases of an
 * area. Their two systems and their model are made up and answer over HTTP.
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { type Heard, HelpdeskWorld, type Says } from './helpdesk.ts'
import { installedRelease } from './installed-release.ts'
import { withFeatures } from './test-program.ts'
import { officesAsConnections, startTwoOffices, type TwoOffices } from './two-offices.ts'

const FIXTURES = resolve(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1')
export type Office = 'credit-check' | 'new-offer'
export const officeFiles = (name: Office): Map<string, Uint8Array> => {
  const folder = join(FIXTURES, name)
  return new Map([...new Bun.Glob('**/*').scanSync(folder)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(folder, file)))]))
}

/** Who asks the model, by what each of the three agents is told. */
export const askedBy = ({ told }: Pick<Heard, 'told'>): 'payment-reader' | 'credit-expert' | 'writer' =>
  told.includes('You read lists of payments') ? 'payment-reader' : told.includes('You say how reliable a customer is') ? 'credit-expert' : 'writer'

/** Every agent asks what it may ask once, and answers then. */
export function usualWords(heard: Heard): Says {
  const isAsked = heard.answers.length > 0
  const customerId = /C-\d+/.exec(heard.asked.join('\n'))?.[0] ?? 'C-1'
  switch (askedBy(heard)) {
    case 'payment-reader': return isAsked ? JSON.stringify({ summary: 'One bill of two came late.' }) : { tool: 'find-payments', input: { customerId } }
    case 'credit-expert': return isAsked ? JSON.stringify({ reliable: 'good', why: 'Nearly all bills were paid in time.' }) : { tool: 'payment-reader', input: { customerId } }
    case 'writer': return isAsked ? JSON.stringify({ text: 'Dear customer, here is our offer.' }) : { tool: heard.tools.find((tool) => tool.includes('credit-expert'))!, input: { customerId, question: 'How do I say when they pay?' } }
  }
}

export class OfficesWorld {
  readonly model = new HelpdeskWorld()
  readonly offices: TwoOffices = startTwoOffices()

  constructor() {
    this.model.script = usualWords
  }

  /** The settings of an area with both systems, the model, and the part `flows`. */
  settings = (text: string): string => this.withOffices(this.model.settings(text))
  settingsOfProcess = (text: string): string => this.withOffices(this.model.settingsOfProcess(text))

  private withOffices(settings: string): string {
    return settings.replace(/^ {6}ledgerly: .*\n/m, officesAsConnections(this.offices)).replace('    features: [chat]\n', '    features: [flows, chat, usage]\n')
  }

  fetch: HelpdeskWorld['fetch'] = (url, init) => (String(url).startsWith('http://127.0.0.1:') ? fetch(url, init) : this.model.fetch(url, init))

  async stop(): Promise<void> {
    await Promise.all([this.model.stop(), this.offices.stop()])
  }
}

type Change = Parameters<typeof installedRelease>[1]
export const installOffice = (program: Program, name: Office, version: string, change: Change = {}, areaId = 'finance'): Promise<string> =>
  installedRelease(program, { files: officeFiles(name), version, models: { main: 'made-up' }, ...change }, areaId)

const WORKERS = {
  'credit-check': { ledgerly: [['agent', 'credit-expert'], ['agent', 'payment-reader'], ['workflow', 'check-customer']] },
  'new-offer': { offerly: [['agent', 'writer'], ['workflow', 'new-offer']] },
} as const

/** An employee may begin an offer and works in their own name then, in both packages. */
export const FOR_EMPLOYEES: Partial<Record<Office, Change>> = {
  'credit-check': { change: { 'policies/finance.cedar': ['permit (principal == Workflow', 'permit (principal is Person, action, resource);\npermit (principal == Workflow'] } },
  'new-offer': {
    change: {
      'policies/sales.cedar': ['permit (principal == Workflow', 'permit (principal is Person, action, resource);\npermit (principal == Workflow'],
      'workflows/new-offer.yaml': ['- { id: by-hand, kind: manual }', '- { id: by-hand, kind: manual, open_to: [role:employee] }'],
    },
  },
}

/** Installs and activates both, and gives their agents and workflows what they need. The ids of the releases. */
export async function officesIn(program: Program, changes: Partial<Record<Office, Change>> = {}, areaId = 'finance'): Promise<Record<Office, string>> {
  const { releases, identities, clock } = program.runtime
  const actor = { kind: 'person', id: 'test' } as const
  const sponsor = await addPerson(program, 'Sponsor', { [areaId]: ['builder'] })
  const until = new Date(clock.now().getTime() + 30 * 86_400_000).toISOString().slice(0, 10)
  const ids = { 'credit-check': await installOffice(program, 'credit-check', '3.2.0', changes['credit-check'], areaId), 'new-offer': await installOffice(program, 'new-offer', '1.0.0', changes['new-offer'], areaId) }
  for (const name of ['credit-check', 'new-offer'] as const) {
    const result = await releases.activate({ areaId, releaseId: ids[name], actor, reason: 'For a test' })
    if (result.kind === 'refused') throw new Error(result.message)
    for (const [connection, workers] of Object.entries(WORKERS[name])) {
      for (const [kind, id] of workers) {
        const given = await identities.put(areaId, { kind, package: name, id, sponsor: sponsor.id, until, connections: { [connection]: connection } }, { kind: 'person', id: sponsor.id })
        if (given.kind === 'refused') throw new Error(given.message)
      }
    }
  }
  return ids
}

export const ENQUIRY = { customerId: 'C-1', total: '1200.00', wishes: 'Twelve chairs' }

/** Begins an offer over HTTP, as somebody at their screen does. */
export async function beginOffer(program: Program, who: TestCaller, enquiryId: string, more: object = {}, areaId = 'finance'): Promise<string> {
  const { status, body } = await call(program, who, 'POST', `/api/v1/areas/${areaId}/workflows/new-offer/runs`, { input: { ...ENQUIRY, enquiryId, ...more } })
  if (status !== 201) throw new Error(`${status} ${JSON.stringify(body)}`)
  return body.runId as string
}

/** The areas of the browser tests in which one package calls the other: one for each test, and one in which the buttons are pressed. */
export const OFFICE_AREAS = ['bazaar', 'guildhall', 'tollhouse', 'countinghouse', 'almonry', 'toolshed']
/** What a release of one of them can have that others do not take, or that they still take. */
const OTHER_RELEASES = {
  broken: { office: 'credit-check', version: '3.3.0', change: { 'workflows/check-customer.yaml': ['  onAccount: ${steps.answer.output.onAccount}\n', ''] } },
  fits: { office: 'credit-check', version: '3.4.0', change: { 'agent-package.yaml': ['title: Credit check', 'title: Credit check of all shops'] } },
  major: { office: 'credit-check', version: '4.0.0', change: { 'workflows/check-customer.yaml': ['  onAccount: ${steps.answer.output.onAccount}\n', ''] } },
  // it asks for a package that nobody has here
  alone: { office: 'new-offer', version: '1.1.0', change: { 'workflows/new-offer.yaml': ['package: credit-check', 'package: credit-bureau'] } },
} as const
export type OtherRelease = keyof typeof OTHER_RELEASES

/** Both packages for the browser tests, in the areas above. */
export class OfficesDesk {
  private readonly areas = new Map<string, Promise<{ ids: Record<Office, string>; builder: TestCaller }>>()
  readonly world = new OfficesWorld()
  readonly models = "{ main: { connection: offices, model: made-up, prices: { input: '3.00', output: '15.00' } } }"

  get connection(): string {
    return `    offices: { kind: openai-compatible, address: '${this.world.model.origin}/v1', key: none }\n`
  }

  open(program: Program, area: string): Promise<{ ids: Record<Office, string>; builder: TestCaller }> {
    if (!this.areas.has(area)) this.areas.set(area, (async () => ({ ids: await officesIn(program, {}, area), builder: await addPerson(program, 'Bob Builder', { [area]: ['builder'] }) }))())
    return this.areas.get(area)!
  }

  async offer(program: Program, area: string, enquiry: string, total: string): Promise<string> {
    return beginOffer(program, (await this.open(program, area)).builder, enquiry, { total }, area)
  }

  async release(program: Program, area: string, which: OtherRelease): Promise<string> {
    const { office, version, change } = OTHER_RELEASES[which]
    return installOffice(program, office, version, { change: change as unknown as NonNullable<Change>['change'] }, area)
  }

  stop(): Promise<void> {
    return this.world.stop()
  }
}

/** Documents for the routes about approved pages: a made-up document system behind a connection of its own, in place of SharePoint. */
import type { DocumentOutcome, FoundDocument, ToolConnector, ToolOutcome } from '@nexgile/agent-runtime/contracts'
import { type ApprovedPageRow, putApprovedPage, putConnection, putSourceAnswer } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'

export const HANDBOOK = 'made-up-handbook'
/** What the system has now. A test changes it. */
export const documents = new Map<string, FoundDocument>()
/** People for whom the system does not answer, by why it does not. */
export const refusedTo = new Map<string, string>()

const systems = new WeakSet<Program>()
const connector: ToolConnector = {
  kind: 'made-up',
  read: async ({ input, forPerson }): Promise<ToolOutcome> => {
    if (forPerson === null) throw new Error('Documents are read with the account of a person.')
    if (refusedTo.has(forPerson)) return { kind: 'refused', code: refusedTo.get(forPerson)!, message: 'A test says so.' }
    const found = [...documents.values()].filter(({ title }) => title.toLowerCase().includes(String(input.question).toLowerCase()))
    return { kind: 'done', output: [], at: new Date().toISOString(), version: null, more: false, notes: [], documents: found.map((one) => ({ ...one, parts: [] })) }
  },
  write: () => Promise.reject(new Error('Nobody writes a document.')),
  document: async ({ page, forPerson }): Promise<DocumentOutcome> => {
    if (forPerson === null) throw new Error('Documents are read with the account of a person.')
    if (refusedTo.has(forPerson)) return { kind: 'refused', code: refusedTo.get(forPerson)!, message: 'A test says so.' }
    return { kind: 'done', at: new Date().toISOString(), document: documents.get(page) ?? null, notes: [] }
  },
}

/** The connection with one document that nobody has approved. `owners`: the roles that may own pages from now on. */
export async function document(program: Program, { owners = ['finance-lead'], title = 'Returns', text = 'Fourteen days.' }: { owners?: readonly string[]; title?: string; text?: string } = {}): Promise<{ connection: string; page: string; version: string }> {
  const { connectors, settings, store, clock } = program.runtime
  if (!systems.has(program)) {
    systems.add(program)
    const of = connectors.of.bind(connectors)
    connectors.of = async (area, name) => (area === 'finance' && name === HANDBOOK ? connector : of(area, name))
    await store.inArea('finance', (tx) => putConnection(tx, { name: HANDBOOK, kind: 'sharepoint', settings: {}, by: 'test', at: clock.now() }))
  }
  const area = settings.areas.find(({ id }) => id === 'finance')!
  // the same list and no new one: the program may have read it already
  area.pageOwners.push(...owners.filter((owner) => !area.pageOwners.includes(owner)))
  const page = `file/${crypto.randomUUID()}`
  documents.set(page, { page, title, address: `https://acme.test/${page}`, version: '1.0', changedAt: '2026-12-01T08:00:00.000Z', why: null, parts: [{ place: 'Returns', text }] })
  return { connection: HANDBOOK, page, version: '1.0' }
}

/** The same, approved by somebody. */
export async function approvedPage(program: Program, { owner = 'finance-lead', text, ...more }: Partial<ApprovedPageRow> & { text?: string } = {}): Promise<{ connection: string; page: string; version: string }> {
  const name = await document(program, { owners: [owner], title: more.title, text })
  const { title, address } = documents.get(name.page)!
  const { store, clock } = program.runtime
  await store.inArea('finance', (tx) => putApprovedPage(tx, { ...name, title, address, owner, from: '2026-01-01', until: '2035-12-31', holdsFor: {}, note: null, approvedBy: 'mia', approvedAt: clock.now(), ...more }))
  return name
}

/** Somebody has said which of two sources is right. */
export async function sourceAnswer({ runtime: { store, clock } }: Program, runId: string, { owner = 'finance-lead', field = 'days' }: { owner?: string; field?: string } = {}): Promise<void> {
  const said = (title: string, value: number) => ({ title, address: `https://acme.test/${title}`, owner, quote: `within ${value} days`, value, holdsFor: {} })
  await store.inArea('finance', (tx) => putSourceAnswer(tx, { package: 'returns', agent: 'clerk', field, between: [{ key: 'handbook:a', version: '1.0' }, { key: 'handbook:b', version: '1.0' }], right: 'handbook:b', note: 'It is newer.', said: [said('Old', 30), said('New', 14)], person: 'mia', at: clock.now(), runId }))
}

export const approvalOf = (name: { connection: string; page: string; version: string }, owner = 'finance-lead') => ({ ...name, owner, from: '2026-01-01', until: '2035-12-31', holdsFor: { country: ['DE'] }, note: '' })
export const nameIn = ({ connection, page }: { connection: string; page: string }): string => new URLSearchParams({ connection, page }).toString()

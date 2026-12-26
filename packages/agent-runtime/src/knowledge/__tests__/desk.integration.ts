/** Who may approve and withdraw a document for decisions, what they see of it, and who hears of its new version (KDL-5). */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { NO_PERSON_ACCESS } from '../../connectors/failure.ts'
import { closeDocuments } from '../../connectors/sharepoint/__tests__/world.ts'
import type { Stop } from '../../contracts/index.ts'
import { sendNext } from '../../people/mail/outbox.ts'
import type { Mail } from '../../people/mail/mailer.ts'
import { listApprovedPages, listAreaEvents, listTroubles, putConnection } from '../../store/index.ts'
import { DeskRefused, type NewApproval, PageDesk, type StoredPages } from '../index.ts'
import { type Company, company, textsOf } from './company.ts'

let w: Company
let desk: PageDesk
let owners: string[]
let stop: Stop | null
beforeAll(async () => {
  w = await company()
  await w.people.give('ada', 'support-lead')
  await w.people.give('ben', 'sales-lead')
  await inFinance((tx) => Promise.all(['handbook', 'ledgerly'].map((name) => putConnection(tx, { name, kind: 'sharepoint', settings: {}, by: 'test', at: w.people.clock.now() }))))
  desk = new PageDesk({ store: w.people.t.store, clock: w.people.clock, connectors: w.parts.connectors, stops: { covering: async () => stop }, pages: w.parts.pages as StoredPages, ownersOf: (area) => (area === 'finance' ? owners : []) })
})
afterAll(async () => {
  await w.drop()
  await closeDocuments()
})
beforeEach(async () => {
  await w.open()
  owners = ['support-lead', 'sales-lead']
  stop = null
  await w.people.sql`delete from notices`
  await w.people.sql`delete from troubles`
  w.handbook.library.addFile('Rules.txt', 'A lantern comes back within 14 days.')
})

const inFinance = <T>(work: Parameters<typeof w.people.t.store.inArea<T>>[1]) => w.people.t.store.inArea('finance', work)
const rows = () => inFinance((tx) => listApprovedPages(tx))
const events = async () => (await inFinance((tx) => listAreaEvents(tx))).filter(({ type }) => type.startsWith('page.')).map(({ type, actor, details }) => ({ type, actor, details }))
const codeOf = async (work: Promise<unknown>): Promise<string> => work.then(() => 'done', (error: unknown) => (error instanceof DeskRefused ? error.code : Promise.reject(error)))
const found = async (person = 'ada', question = 'lantern') => desk.find('finance', person, 'handbook', question)
async function approval(more: Partial<NewApproval> = {}): Promise<NewApproval> {
  const [{ page, version } = { page: '', version: '' }] = (await found()).filter(({ title }) => title === 'Rules.txt')
  return { connection: 'handbook', page, version, owner: 'support-lead', from: '2026-01-01', until: '2030-12-31', holdsFor: {}, note: null, ...more }
}
const approve = async (person = 'ada', more: Partial<NewApproval> = {}) => desk.approve('finance', person, await approval(more))
const decides = async () => textsOf(await w.find(await w.newRun()))
async function mails(): Promise<Mail[]> {
  const sent: Mail[] = []
  w.people.clock.forward(3_600_000)
  const options = { address: 'https://agents.example.com', mailer: { send: async (mail: Mail) => void sent.push(mail) } }
  while ((await sendNext(w.people.deps, 'finance', options as never)) !== 'nothing');
  return sent
}

describe('approving a page', () => {
  test('its owner finds it, reads what an agent gets, and from then on agents decide with it', async () => {
    expect(await decides()).toEqual([])
    const [one] = await found()
    expect(one).toEqual({ page: one!.page, title: 'Rules.txt', address: expect.stringContaining('https://'), version: '1.0', changedAt: expect.any(String), isDraft: false, approved: null })
    const read = await desk.read('finance', 'ada', { connection: 'handbook', page: one!.page })
    expect(read).toMatchObject({ connection: 'handbook', title: 'Rules.txt', parts: [{ text: 'A lantern comes back within 14 days.' }] })
    await approve('ada', { holdsFor: {}, note: 'Checked with the lawyers.' })
    expect(await rows()).toMatchObject([{ title: 'Rules.txt', version: '1.0', owner: 'support-lead', note: 'Checked with the lawyers.', approvedBy: 'ada', newerVersion: null }])
    expect((await decides())[0]).toContain('14 days')
    expect((await found())[0]!.approved).toEqual({ version: '1.0', owner: 'support-lead', until: '2030-12-31' })
  })

  test('the record of the area names the person, the version and the days, and no title', async () => {
    const name = await approval({ holdsFor: { country: ['DE'] } })
    await desk.approve('finance', 'ada', name)
    await desk.withdraw('finance', 'ada', name)
    // the newest first
    const news = (await events()).slice(0, 2).reverse()
    const { connection, page, version, owner, from, until, holdsFor } = name
    expect(news).toEqual([
      { type: 'page.approved', actor: { kind: 'person', id: 'ada' }, details: { connection, page, version, owner, from, until, holdsFor: holdsFor as never } },
      { type: 'page.withdrawn', actor: { kind: 'person', id: 'ada' }, details: { connection, page, version, owner } },
    ])
    expect(JSON.stringify(news)).not.toContain('Rules.txt')
  })

  test('only with a role that the settings name, and only for a role that the person has now', async () => {
    const name = await approval()
    expect(await codeOf(desk.approve('finance', 'ada', { ...name, owner: 'sales-lead' }))).toBe('not_owner')
    expect(await codeOf(desk.approve('finance', 'cora', name))).toBe('not_owner')
    expect(await codeOf(desk.approve('finance', 'nobody', name))).toBe('not_owner')
    owners = ['sales-lead']
    expect(await codeOf(desk.approve('finance', 'ada', name))).toBe('not_owner')
    owners = ['support-lead']
    await w.people.take('ada', 'support-lead')
    expect([await codeOf(desk.approve('finance', 'ada', name)), await codeOf(found()), await codeOf(desk.read('finance', 'ada', name))]).toEqual(['not_owner', 'not_owner', 'not_owner'])
    await w.people.give('ada', 'support-lead')
    await w.people.sql`update people set deactivated_at = now() where id = 'ada'`
    expect(await codeOf(desk.approve('finance', 'ada', name))).toBe('not_owner')
    await w.people.sql`update people set deactivated_at = null where id = 'ada'`
    expect(await rows()).toEqual([])
  })

  test('a role that ends while the document system answers approves nothing', async () => {
    const name = await approval()
    const { connector } = w.handbook
    w.handbook.connector = (...args) => {
      const real = connector.apply(w.handbook, args)
      return { ...real, document: async (...call) => { await w.people.take('ada', 'support-lead'); return real.document!(...call) } }
    }
    expect(await codeOf(desk.approve('finance', 'ada', name))).toBe('not_owner')
    await w.people.give('ada', 'support-lead')
    expect(await rows()).toEqual([])
  })

  test('not a page of another owner: they have to withdraw it first', async () => {
    await approve()
    expect(await codeOf(approve('ben', { owner: 'sales-lead' }))).toBe('of_others')
    expect(await rows()).toMatchObject([{ owner: 'support-lead', approvedBy: 'ada' }])
    // who has both roles gives it to the other one
    await w.people.give('ada', 'sales-lead')
    await approve('ada', { owner: 'sales-lead' })
    await w.people.take('ada', 'sales-lead')
    expect(await rows()).toMatchObject([{ owner: 'sales-lead' }])
  })

  test('only the version that the person has read: another one that came meanwhile is not approved', async () => {
    const name = await approval()
    w.handbook.library.change('Rules.txt', 'A lantern comes back within 99 days.')
    expect(await codeOf(desk.approve('finance', 'ada', name))).toBe('changed')
    expect(await rows()).toEqual([])
    await approve()
    expect(await rows()).toMatchObject([{ version: '2.0' }])
  })

  test('nothing that the person may not read themselves, and nothing by a number that they made up', async () => {
    const name = await approval()
    w.handbook.library.permissions('', [{ user: w.handbook.victor } as never])
    expect(await codeOf(desk.approve('finance', 'ada', name))).toBe('not_there')
    expect(await codeOf(desk.read('finance', 'ada', name))).toBe('not_there')
    expect(await found()).toEqual([])
    for (const page of ['x', '../../sites', `${name.page}x`]) expect([page, await codeOf(desk.approve('finance', 'ada', { ...name, page }))]).toEqual([page, 'not_there'])
    expect(await rows()).toEqual([])
  })

  test('the words of a person are searched, and are no part of the call', async () => {
    expect(await found('ada', '${input.question}')).toEqual([])
    expect((await found('ada', 'lantern ${input.question}')).length).toBeLessThanOrEqual(1)
    expect(w.calls.at(-1)).toMatchObject({ operation: { search: '${input.question}' }, input: { question: 'lantern ${input.question}' }, forPerson: 'ada' })
  })

  test('what stands in the way has a name', async () => {
    const name = await approval()
    expect(await codeOf(desk.find('finance', 'ada', 'ledgerly', 'lantern'))).toBe('no_connection')
    expect(await codeOf(desk.find('finance', 'ada', 'nothing', 'lantern'))).toBe('no_connection')
    expect(await codeOf(desk.find('finance', 'ada', 'handbook', ' ! '))).toBe('not_there')
    stop = { stopId: 's' } as Stop
    expect([await codeOf(found()), await codeOf(desk.approve('finance', 'ada', name))]).toEqual(['stopped', 'stopped'])
    stop = null
    w.handbook.tokens.delete('ada')
    expect(await codeOf(found())).not.toBe('done')
    const { connector } = w.handbook
    w.handbook.connector = (...args) => ({ ...connector.apply(w.handbook, args), read: async () => ({ kind: 'not_sent', code: NO_PERSON_ACCESS, message: 'x' }), document: async () => ({ kind: 'not_known', code: 'timeout', message: 'SECRET WORDS' }) })
    expect(await codeOf(found())).toBe('needs_access')
    const failed = await desk.approve('finance', 'ada', name).catch((error: unknown) => error as DeskRefused)
    expect(failed).toMatchObject({ code: 'no_answer', message: expect.not.stringContaining('SECRET') })
    expect(await rows()).toEqual([])
  })
})

describe('the list', () => {
  test('somebody sees the pages that they own, and those who look after the area see all of them', async () => {
    await approve()
    w.handbook.library.addFile('Sales.txt', 'A lantern costs more.')
    await w.approve('Sales.txt', { owner: 'sales-lead', until: '2026-01-02' })
    await w.approve('Rules.txt', { owner: 'support-lead', from: '2030-01-01' })
    const titles = async (person: string) => (await desk.list('finance', person)).pages.map(({ title, state, mayApprove, mayWithdraw }) => [title, state, mayApprove, mayWithdraw].join(' '))
    expect(await titles('ada')).toEqual(['Rules.txt later true true'])
    expect(await titles('ben')).toEqual(['Sales.txt over true true'])
    await w.people.give('nils', 'auditor')
    expect(await titles('nils')).toEqual(['Rules.txt later false false', 'Sales.txt over false false'])
    await w.people.take('nils', 'auditor')
    expect(await titles('nils')).toEqual([])
    expect(await desk.list('finance', 'ada')).toMatchObject({ owners: ['support-lead'], connections: ['handbook'] })
    expect(await desk.list('finance', 'nils')).toEqual({ pages: [], owners: [], connections: [] })
  })

  test('withdrawing is for the owner and for an administrator, and nobody decides with the page after it', async () => {
    await approve()
    const name = await approval()
    expect((await decides()).length).toBe(1)
    expect(await codeOf(desk.withdraw('finance', 'ben', name))).toBe('not_there')
    await w.people.give('nils', 'auditor')
    expect(await codeOf(desk.withdraw('finance', 'nils', name))).toBe('not_owner')
    await w.people.take('nils', 'auditor')
    await w.people.give('nils', 'administrator')
    // also when the document system is away: withdrawing needs nobody
    stop = { stopId: 's' } as Stop
    await desk.withdraw('finance', 'nils', name)
    await w.people.take('nils', 'administrator')
    expect(await codeOf(desk.withdraw('finance', 'ada', name))).toBe('not_there')
    expect(await decides()).toEqual([])
  })
})

describe('a new version', () => {
  test('its owners get one email without a title, the page is not used, and after their yes to the new version it is', async () => {
    await approve()
    w.handbook.library.change('Rules.txt', 'A lantern comes back within 20 days.')
    await Promise.all([w.find(await w.newRun(), { use: 'explain' }), w.find(await w.newRun()), found()])
    expect((await desk.list('finance', 'ada')).pages).toMatchObject([{ state: 'newer', version: '1.0', newerVersion: '2.0' }])
    const sent = await mails()
    expect(sent.map(({ to }) => to)).toEqual(['ada@acme.test'])
    expect(sent[0]!.subject).toEndWith(': approved documents need you')
    expect(sent[0]!.text).toStartWith('Approved documents have a new version. No agent decides with them until you have looked at it and approved it.\n1 document\nhttps://agents.example.com/areas/finance/pages\n')
    expect(sent[0]!.text).not.toContain('Rules')
    await found()
    expect(await mails()).toEqual([])
    await approve()
    expect((await decides())[0]).toContain('20 days')
    expect((await desk.list('finance', 'ada')).pages).toMatchObject([{ state: 'used', newerVersion: null }])
  })

  test('a page whose last day is near says so in the list, and one that was approved for a few days does not', async () => {
    const [near] = [await w.approve('Rules.txt', { owner: 'support-lead', until: '2027-01-18', approvedAt: new Date('2026-01-18T09:00:00Z') })]
    const state = async () => (await desk.list('finance', 'ada')).pages.map((page) => [page.state, page.mayApprove, 'told' in page])
    expect(await state()).toEqual([['ends', true, false]])
    expect((await decides())[0]).toContain('14 days')
    await desk.approve('finance', 'ada', { connection: 'handbook', page: near!.page, version: '1.0', owner: 'support-lead', from: '2026-01-01', until: '2027-01-18', holdsFor: {}, note: null })
    expect(await state()).toEqual([['used', true, false]])
  })

  test('nobody gets an email about a page that was approved again or withdrawn meanwhile', async () => {
    await approve()
    w.handbook.library.change('Rules.txt', 'A lantern comes back within 20 days.')
    await found()
    await approve()
    expect(await mails()).toEqual([])
  })

  test('when nobody has the role of the owner, the operators see it', async () => {
    await w.approve('Rules.txt', { owner: 'gone-lead' })
    w.handbook.library.change('Rules.txt', 'A lantern comes back within 20 days.')
    await found()
    expect(await mails()).toEqual([])
    expect(await inFinance((tx) => listTroubles(tx))).toMatchObject([{ code: 'pages.nobody', about: { owner: 'gone-lead' }, message: expect.stringContaining('"gone-lead"') }])
  })
})

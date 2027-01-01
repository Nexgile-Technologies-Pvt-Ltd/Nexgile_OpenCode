/** The made-up Salesforce as a source of numbers (ACR-8, #2463): a company of its own, an app that only reads, records that only some people see, and what a field can be asked for. */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { type FakeApps, startFakeApps, type World } from '../../fake-apps.ts'
import { deskToken } from '../../fake-apps/desk.ts'
import { DEV_SALESFORCE } from '../../fake-apps/salesforce.ts'

const HOST = 'fabrikam.my.salesforce.com'
const DATA = '/services/data/v69.0'
const START = {
  fields: { Account: [{ name: 'Region__c', label: 'Region' }, { name: 'Partner__c', type: 'reference', to: 'Account' }], Opportunity: [{ name: 'Seats__c', type: 'int' }] },
  records: {
    Account: [{ key: 'C-1', Name: 'Lumina', Region__c: 'North' }, { key: 'C-2', Name: 'Ostlicht', Partner__c: '@C-1' }],
    Opportunity: [
      { Name: 'Lamps', AccountId: '@C-1', StageName: 'Won', IsWon: true, Amount: 0.1, Seats__c: 3, CloseDate: '2026-06-30', CreatedDate: '2026-05-31T22:30:00Z' },
      { Name: 'Cables', AccountId: '@C-2', StageName: 'Open', Amount: 0.2, CloseDate: '2026-07-31', CreatedDate: '2026-06-01T08:00:00Z' },
    ],
  },
}
let apps: FakeApps
beforeAll(async () => { apps = await startFakeApps({ port: 0 }) })
afterAll(() => apps.stop())

const asked = async (world: World, text: string, token = deskToken('salesforce', 'adam')) => {
  const answer = await fetch(`${world.at(HOST)}${DATA}/query?q=${encodeURIComponent(text)}`, { headers: { authorization: `Bearer ${token}` } })
  return { status: answer.status, body: await answer.json() as any }
}
const own = async (world: World): Promise<string> => {
  const answer = await fetch(`${world.at(HOST)}/services/oauth2/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'client_credentials', client_id: DEV_SALESFORCE.clientId, client_secret: DEV_SALESFORCE.clientSecret }) })
  return ((await answer.json()) as { access_token: string }).access_token
}

describe('a company of its own', () => {
  it('has only the records that the test gives, with its own fields and links', async () => {
    const world = apps.openWorld({ salesforce: START })
    const { body } = await asked(world, 'SELECT Name, Region__c, Partner__r.Name FROM Account ORDER BY Name')
    expect(body.records.map(({ Name, Region__c, Partner__r }: any) => [Name, Region__c, Partner__r?.Name ?? null])).toEqual([['Lumina', 'North', null], ['Ostlicht', null, 'Lumina']])
    const deals = await asked(world, 'SELECT Name, Account.Name, IsWon, Seats__c, CreatedDate FROM Opportunity ORDER BY CloseDate')
    expect(deals.body.records.map((one: any) => [one.Name, one.Account.Name, one.IsWon, one.Seats__c, one.CreatedDate])).toEqual([['Lamps', 'Lumina', true, 3, '2026-05-31T22:30:00.000+0000'], ['Cables', 'Ostlicht', false, null, '2026-06-01T08:00:00.000+0000']])
    // an amount is added up as a decimal
    expect((await asked(world, 'SELECT SUM(Amount) s FROM Opportunity')).body.records[0].s).toBe(0.3)
  })

  it('a field, a kind or a key that nobody has is a mistake of the test', () => {
    for (const wrong of [{}, { records: { Account: [{ Nope__c: 1 }] } }, { records: { Nope: [] } }, { records: { Opportunity: [{ Name: 'x', AccountId: '@nobody' }] } }, { fields: { Account: [{ name: 'X__c', type: 'text' }] }, records: {} }, { fields: { Account: [{ name: 'X__c', type: 'reference' }] }, records: {} }, { nothing: 1 }]) expect(() => apps.openWorld({ salesforce: wrong })).toThrow()
  })
})

describe('the app in its own name', () => {
  it('works as the person that the administrator has chosen, and one who only reads may write nothing', async () => {
    const world = apps.openWorld({ salesforce: START })
    const rights = async () => {
      const list = await (await fetch(`${world.at(HOST)}${DATA}/sobjects/`, { headers: { authorization: `Bearer ${await own(world)}` } })).json() as any
      return [...new Set(list.sobjects.filter(({ name }: any) => name === 'Account').flatMap(({ createable, updateable, deletable, undeletable }: any) => [createable, updateable, deletable, undeletable]))]
    }
    expect(await rights()).toEqual([true])
    await world.do('salesforce', 'program', { person: 'victor' })
    expect(await rights()).toEqual([false])
    const made = await fetch(`${world.at(HOST)}${DATA}/sobjects/Account`, { method: 'POST', headers: { authorization: `Bearer ${await own(world)}`, 'content-type': 'application/json' }, body: JSON.stringify({ Name: 'x' }) })
    expect([made.status, ((await made.json()) as any)[0].errorCode]).toEqual([403, 'INSUFFICIENT_ACCESS_OR_READONLY'])
  })

  it('of a private kind each person sees only what they own, also in a sum', async () => {
    const world = apps.openWorld({ salesforce: START })
    await world.do('salesforce', 'private', { kind: 'Opportunity' })
    const count = async (person: string) => (await asked(world, 'SELECT COUNT() FROM Opportunity', deskToken('salesforce', person))).body.totalSize
    expect([await count('adam'), await count('mia')]).toEqual([2, 0])
    await world.do('salesforce', 'private', { kind: 'Opportunity', back: true })
    expect(await count('mia')).toBe(2)
    await expect(world.do('salesforce', 'private', { kind: 'Group' })).rejects.toThrow()
  })
})

it('describe says for what a field can be asked, and a question for more is refused', async () => {
  const world = apps.openWorld({ salesforce: START })
  const { fields } = await (await fetch(`${world.at(HOST)}${DATA}/sobjects/Opportunity/describe`, { headers: { authorization: `Bearer ${deskToken('salesforce', 'adam')}` } })).json() as any
  const may = (name: string) => { const { filterable, sortable, groupable, aggregatable } = fields.find((one: any) => one.name === name); return [filterable, sortable, groupable, aggregatable] }
  expect([may('StageName'), may('Amount'), may('CreatedDate'), may('Description'), may('IsWon')]).toEqual([[true, true, true, true], [true, true, false, true], [true, true, false, true], [false, false, false, false], [true, true, true, false]])
  for (const name of ['Amount', 'CreatedDate', 'Description']) expect((await asked(world, `SELECT ${name}, COUNT(Id) FROM Opportunity GROUP BY ${name}`)).body[0].errorCode).toBe('INVALID_FIELD')
})

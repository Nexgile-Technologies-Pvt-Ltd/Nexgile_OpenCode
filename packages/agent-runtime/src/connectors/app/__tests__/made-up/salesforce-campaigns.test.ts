/** Campaigns of Salesforce against its made-up copy: many people at once, each with their own result, nobody twice, and what stands in the way. */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { MINUTE, outputOf, salesforceWorld } from './salesforce-world.ts'

const world = salesforceWorld()
const fair = (): string => world.state().campaigns[0].Id
const kim = (): string => world.state().contacts[0].Id
const make = async (kind: string, fields: JsonObject): Promise<string> => ((await world.apps.do('salesforce', 'make', { kind, fields })) as { id: string }).id
const leads = async (count: number, more: JsonObject = {}): Promise<string[]> => {
  const all: string[] = []
  for (let at = 0; at < count; at++) all.push(await make('Lead', { LastName: `Lead ${at + 1}`, Company: 'Many GmbH', Status: 'Open - Not Contacted', ...more }))
  return all
}
const membersOf = (campaign: string): any[] => world.state().members.filter((one: any) => one.CampaignId === campaign)
const personOf = (one: any): string => one.ContactId ?? one.LeadId

describe('a campaign', () => {
  test('is made once, found with its numbers and with fields of the company, changed, and deleted again', async () => {
    const again = world.tries('make-campaign', { name: `Herbst "O'Neill" & <b>`, status: 'Planned', type: 'Webinar', startsOn: '2027-10-04', endsOn: '2027-10-05', budget: '800.55', expected: '12000', currency: 'EUR', partOf: fair(), more: { Region__c: 'Süd' } })
    world.apps.fault({ fault: 'lost_answer', service: 'salesforce', method: 'POST' })
    expect((await again()).kind).toBe('not_known')
    const { campaign, link } = outputOf(await again())
    expect(outputOf(await again())).toEqual({ campaign, link })
    expect(world.state().campaigns).toHaveLength(2)
    expect(link).toBe(`https://fabrikam.lightning.force.com/lightning/r/Campaign/${campaign}/view`)
    const [found, ...others] = await world.read('find-campaigns', { words: `"O'Neill" <b>` })
    expect(others).toEqual([])
    expect(found).toMatchObject({ campaign, name: `Herbst "O'Neill" & <b>`, status: 'Planned', budget: '800.55', expected: '12000', cost: null, currency: 'EUR', isActive: false, partOf: fair(), partOfName: 'Spring fair 2027', contacts: 0, leads: 0, amount: '0' })
    expect(await world.read('find-campaigns', { partOf: fair() })).toHaveLength(1)
    await world.done('change-campaign', { campaign, isActive: true, cost: '99.90', endsOn: null })
    expect(await world.read('read-campaign', { campaign })).toMatchObject({ isActive: true, cost: '99.9', endsOn: null, startsOn: '2027-10-04', states: [{ state: 'Sent', isAnswer: false, isUsual: true }, { state: 'Responded', isAnswer: true, isUsual: false }] })
    await world.done('delete-campaign', { campaign })
    expect(world.state().campaigns).toHaveLength(1)
    expect(await world.ask('read-campaign', { campaign })).toMatchObject({ kind: 'refused', code: 'not_found' })
  })
  test('counts who is in it, who has answered and what came of it', async () => {
    const [lead] = await leads(1)
    await world.done('add-to-campaign', { campaign: fair(), people: [lead!] })
    await make('Opportunity', { Name: 'From the fair', StageName: 'Closed Won', CloseDate: '2027-04-01', Amount: 1_500.25, CampaignId: fair() })
    expect(await world.read('read-campaign', { campaign: fair() })).toMatchObject({ contacts: 1, leads: 1, answers: 1, opportunities: 1, won: 1, amount: '1500.25', amountWon: '1500.25' })
  })
  test('of a company with two currencies has its own, and with one another one is refused before anything is made', async () => {
    expect(await world.write('make-campaign', { name: 'In dollars', currency: 'USD', budget: '10' })).toMatchObject({ kind: 'not_sent', code: 'bad_input', message: expect.stringContaining('one currency') })
    await world.apps.do('salesforce', 'currency', { code: 'USD', rate: 1.25 })
    // which fields there are is kept for a day
    world.later(25 * 60 * MINUTE)
    const { campaign } = await world.done('make-campaign', { name: 'In dollars', currency: 'USD', budget: '10' })
    expect((await world.read('read-campaign', { campaign })).currency).toBe('USD')
    expect((await world.read('read-campaign', { campaign: fair() })).currency).toBe('EUR')
  })
  test('without a right to see its costs has none, and says so', async () => {
    await world.apps.do('salesforce', 'hide', { person: 'mia', field: 'Campaign.ActualCost' })
    const outcome = await world.ask('read-campaign', { campaign: fair() })
    expect(outputOf(outcome)).not.toHaveProperty('cost')
    expect((outcome as { notes: string[] }).notes.join(' ')).toContain('"cost" is missing')
  })
})

describe('people in a campaign', () => {
  test('200 at once: each is there once, also when the answer is lost, and exactly those can be taken out again', async () => {
    const all = await leads(199)
    const again = world.tries('add-to-campaign', { campaign: fair(), people: [kim(), ...all], state: 'sent' })
    world.apps.fault({ fault: 'lost_answer', service: 'salesforce', method: 'POST' })
    expect((await again()).kind).toBe('not_known')
    const output = outputOf(await again())
    // those who came in with the first try are named as new ones, and not as if they had been there
    expect(output).toEqual({ campaign: fair(), people: all, wereThere: [kim()], refused: [] })
    expect(outputOf(await again())).toEqual(output)
    expect(new Set(membersOf(fair()).map(personOf)).size).toBe(200)
    expect(membersOf(fair())).toHaveLength(200)
    // Kim keeps the state that they had
    expect(membersOf(fair()).find((one) => one.ContactId === kim()).Status).toBe('Responded')
    // the way back takes what the action has given
    const back = world.tries('take-out-of-campaign', { campaign: output.campaign, people: output.people })
    world.apps.fault({ fault: 'lost_answer', service: 'salesforce', method: 'DELETE', times: 3 })
    expect((await back()).kind).toBe('not_known')
    expect(outputOf(await back())).toEqual({ campaign: fair(), takenOut: all.map((person) => ({ person, before: 'Sent' })), wereNot: [], refused: [] })
    expect(membersOf(fair()).map(personOf)).toEqual([kim()])
  }, 30_000)
  test('a change of 200 states whose answer is lost says of each what it was before', async () => {
    const all = await leads(199)
    await world.done('add-to-campaign', { campaign: fair(), people: all })
    const again = world.tries('change-state-in-campaign', { campaign: fair(), people: [kim(), ...all], state: 'Responded' })
    world.apps.fault({ fault: 'lost_answer', service: 'salesforce', method: 'PATCH', times: 3 })
    expect((await again()).kind).toBe('not_known')
    const output = outputOf(await again())
    expect(output).toEqual({ campaign: fair(), state: 'Responded', changed: all.map((person) => ({ person, before: 'Sent' })), hadIt: [kim()], refused: [] })
    expect(membersOf(fair()).filter(({ HasResponded }) => HasResponded === true)).toHaveLength(200)
    expect((await world.read('read-campaign', { campaign: fair() })).answers).toBe(200)
  }, 30_000)
  test('one that is refused does not stop the others, and each has its reason', async () => {
    const [good, converted] = await leads(2)
    await world.apps.do('salesforce', 'change', { record: converted!, fields: { IsConverted: true } })
    const nobody = '003000000000ZZZ'
    const output = await world.done('add-to-campaign', { campaign: fair(), people: [good!, converted!, nobody, good!.slice(0, 15)] })
    expect(output).toEqual({
      campaign: fair(), people: [good!], wereThere: [],
      refused: [{ person: converted!, name: 'Lead 2', why: expect.stringContaining('become a customer') }, { person: nobody, name: null, why: expect.stringContaining('no such contact or lead') }],
    })
  })
  test('a record that somebody else writes at the moment is tried again, and one that stays busy is named', async () => {
    const all = await leads(3)
    await world.apps.do('salesforce', 'busy', { record: fair(), times: 2 })
    expect((await world.done('add-to-campaign', { campaign: fair(), people: all })).people).toEqual(all)
    const [first] = membersOf(fair()).filter(({ LeadId }) => LeadId === all[0])
    await world.apps.do('salesforce', 'busy', { record: first.Id, times: 99 })
    expect(await world.done('change-state-in-campaign', { campaign: fair(), people: all, state: 'Responded' })).toMatchObject({ changed: [{ person: all[1]! }, { person: all[2]! }], refused: [{ person: all[0]!, name: 'Lead 1', why: expect.stringContaining('exclusive access') }] })
  }, 20_000)
  test('a state that the campaign does not have is refused with those that it has, because Salesforce would take the word and count it for nothing', async () => {
    for (const action of ['add-to-campaign', 'change-state-in-campaign']) expect(await world.write(action, { campaign: fair(), people: [kim()], state: 'Attended' })).toMatchObject({ kind: 'not_sent', code: 'bad_input', message: expect.stringContaining('It has "Sent", "Responded"') })
    expect(membersOf(fair())).toHaveLength(1)
  })
  test('what is no person, no campaign, or more than 200, is refused before anything changes', async () => {
    expect(await world.write('add-to-campaign', { campaign: fair(), people: [world.state().accounts[0].Id] })).toMatchObject({ kind: 'not_sent', code: 'bad_input', message: expect.stringContaining('neither a contact nor a lead') })
    expect(await world.write('add-to-campaign', { campaign: '701000000000ZZZ', people: [kim()] })).toMatchObject({ kind: 'refused', code: 'not_found' })
    expect(await world.write('add-to-campaign', { campaign: fair(), people: ['003000000000ZZZ'] })).toMatchObject({ kind: 'not_sent', code: 'bad_input' })
    expect(await world.write('change-state-in-campaign', { campaign: fair(), people: await leads(1), state: 'Sent' })).toMatchObject({ kind: 'not_sent', code: 'bad_input', message: expect.stringContaining('None of these people is in this campaign') })
    expect(await world.write('add-to-campaign', { campaign: fair(), people: Array.from({ length: 201 }, (_, at) => `003${String(at).padStart(12, '0')}`) })).toMatchObject({ kind: 'not_sent', code: 'bad_input' })
  })
  test('whoever is no "Marketing User" hears which right is missing', async () => {
    world.as('eddie')
    expect(await world.write('add-to-campaign', { campaign: fair(), people: await leads(1) })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    expect(await world.write('make-campaign', { name: 'Not mine' })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
  })
  test('are listed with their state, by words, by state and by what they want', async () => {
    const all = await leads(3)
    const [shy] = await leads(1, { LastName: "Müller-O'Vogel", HasOptedOutOfEmail: true, Email: 'shy@many.test' })
    await world.done('add-to-campaign', { campaign: fair(), people: [...all, shy!] })
    const list = (input: JsonObject) => world.read('list-people-in-campaign', { campaign: fair(), ...input })
    expect((await list({})).map(({ person }: any) => person)).toEqual([kim(), ...all, shy!])
    expect(await list({ hasAnswered: true })).toEqual([{ person: kim(), kind: 'contact', name: 'Kim Kunde', mail: 'kim@kunde.test', companyName: 'Kunde GmbH', state: 'Responded', hasAnswered: true, answeredOn: '2027-03-31', wantsNoMail: false, addedAt: '2027-03-31T09:00:00.000Z' }])
    expect(await list({ words: "müller o'vogel" })).toMatchObject([{ person: shy!, kind: 'lead', wantsNoMail: true, companyName: 'Many GmbH', state: 'Sent' }])
    expect(await list({ state: 'Sent', wantsNoMail: false })).toHaveLength(3)
    const some = await world.ask('list-people-in-campaign', { campaign: fair() }, { operation: { app: 'salesforce', action: 'list-people-in-campaign', version: '1', limit: 2 } })
    expect(some).toMatchObject({ kind: 'done', more: true, output: [{}, {}] })
    expect(await world.ask('list-people-in-campaign', { campaign: '701000000000ZZZ' })).toMatchObject({ kind: 'refused', code: 'not_found' })
  })
  test('taking back what has put nobody in asks nobody anything, and takes nobody out', async () => {
    const { people } = await world.done('add-to-campaign', { campaign: fair(), people: [kim()] })
    expect(people).toEqual([])
    expect(await world.done('take-out-of-campaign', { campaign: fair(), people })).toEqual({ campaign: fair(), takenOut: [], wereNot: [], refused: [] })
    expect(membersOf(fair())).toHaveLength(1)
  })
})

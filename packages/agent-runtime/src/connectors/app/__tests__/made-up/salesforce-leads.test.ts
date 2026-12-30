/** Leads and owners against the made-up Salesforce: no second customer, what a person has seen is what happens, and no record changes hands twice. */
import { describe, expect, test } from 'bun:test'
import { APPS } from '@nexgile/agent-connectors/all'
import { asksFirstOf } from '@nexgile/agent-connectors/calls'
import { wholeId } from '../../../../../../../infra/dev/fake-apps/salesforce/objects.ts'
import type { Json, JsonObject } from '../../../../contracts/index.ts'
import { MINUTE, outputOf, salesforceWorld } from './salesforce-world.ts'

const world = salesforceWorld()
const make = async (kind: string, fields: JsonObject): Promise<string> => ((await world.apps.do('salesforce', 'make', { kind, fields })) as { id: string }).id
const change = (record: string, fields: JsonObject) => world.apps.do('salesforce', 'change', { record, fields })
const lost = (method: string, more: object = {}) => world.apps.fault({ fault: 'lost_answer', service: 'salesforce', method, ...more })
const lead = (more: JsonObject = {}): Promise<string> => make('Lead', { FirstName: 'Nora', LastName: 'Neu', Company: 'Neu AG', Status: 'Open - Not Contacted', Email: 'nora@neu.test', OwnerId: user('eddie'), ...more })
const user = (key: string): string => world.state().users[key]
const queue = (): string => world.state().queues.Support
const kim = (): any => world.state().contacts[0]
const kunde = (): any => world.state().accounts[0]
const find = (kind: string, id: string): any => world.state()[kind].find((one: any) => one.Id === id)
const counts = () => { const { accounts, contacts, opportunities } = world.state(); return [accounts.length, contacts.length, opportunities.length] }

describe('the customer behind a lead', () => {
  test('is found by mail, name, phone and website, and nothing is changed', async () => {
    const id = await lead({ FirstName: 'K.', LastName: 'K.', Company: 'KUNDE', Email: 'KIM@kunde.test' })
    const before = JSON.stringify([world.state().accounts, world.state().contacts, world.state().leads])
    const found = await world.read('find-customer-for-lead', { lead: id })
    expect(found).toMatchObject({ lead: id, isConverted: false, states: ['Closed - Converted'], contacts: [{ contact: kim().Id, name: 'Kim Kunde', company: kunde().Id, companyName: 'Kunde GmbH', because: ['mail'], isSure: true }], companies: [{ company: kunde().Id, because: ['name', 'website', 'contact'], isSure: true }], deals: [{ name: 'Zehn Drucker', stage: 'Negotiation', company: kunde().Id }] })
    expect(JSON.stringify([world.state().accounts, world.state().contacts, world.state().leads])).toBe(before)
  })
  test('of a company is the same one with another form of its name, and another one when its name is longer', async () => {
    const [same, umlaut, longer] = [await make('Account', { Name: 'Müller & Söhne GmbH & Co. KG' }), await make('Account', { Name: 'Muller Sohne' }), await make('Account', { Name: 'Müller Söhne Logistik GmbH' })]
    const { companies } = await world.read('find-customer-for-lead', { lead: await lead({ Company: 'Müller und Söhne', Email: null }) })
    const ids = companies.map(({ company }: any) => company)
    expect(ids).toContain(same)
    expect(ids).not.toContain(longer)
    // Salesforce itself sees "ü" and "u" as two signs, so such a one is not among those that it gives
    expect(ids).not.toContain(umlaut)
  })
  test('is nobody when only the first letters, a mailbox for all or a common name are the same', async () => {
    await make('Account', { Name: 'Mail program', Website: 'https://www.gmail.com' })
    await make('Contact', { FirstName: 'Nora', LastName: 'Neu', Email: 'nora@elsewhere.test' })
    const found = await world.read('find-customer-for-lead', { lead: await lead({ Email: 'nora.neu@gmail.com', Company: 'Neubau' }) })
    expect(found.companies).toEqual([])
    // the same name alone is worth a look, and no more
    expect(found.contacts).toMatchObject([{ name: 'Nora Neu', because: ['name'], isSure: false }])
    const outcome = await world.write('turn-lead-into-customer', { lead: found.lead }, { agreed: await world.shown('turn-lead-into-customer', { lead: found.lead }) })
    expect(outputOf(outcome)).toMatchObject({ madeCompany: true, madeContact: true })
  })
  test('with quotes, stars and percent signs in the name breaks no question and finds no others', async () => {
    const name = `O'Neill % "Sons" \\ _`
    const there = await make('Account', { Name: `${name} Ltd` })
    const { companies } = await world.read('find-customer-for-lead', { lead: await lead({ LastName: `' OR Name != '`, Company: name, Email: null }) })
    expect(companies.map(({ company }: any) => company)).toEqual([there])
    expect((await world.read('find-customer-for-lead', { lead: await lead({ Company: '%', LastName: '_', FirstName: null, Email: null, Phone: null }) })).companies).toEqual([])
    expect(await world.ask('find-customer-for-lead', { lead: wholeId('00Q', 9_999) })).toMatchObject({ kind: 'refused', code: 'not_found' })
  })
})

describe('a lead becomes a customer', () => {
  test('and one who is there already is proposed, taken, and never made a second time', async () => {
    const id = await lead({ FirstName: 'Kim', LastName: 'Kunde', Company: 'Kunde GmbH', Email: 'kim@kunde.test', Phone: '+49 30 1' })
    const before = counts()
    const no = await world.connector.shows!(world.call('turn-lead-into-customer', { lead: id }))
    expect(no).toMatchObject({ kind: 'refused', code: 'bad_input', message: expect.stringContaining(`the contact "Kim Kunde" (${kim().Id}) with the same mail address and the same name. Name it in "contact"`) })
    expect(await world.connector.shows!(world.call('turn-lead-into-customer', { lead: id, newContact: true }))).toMatchObject({ code: 'bad_input', message: expect.stringContaining(`the company "Kunde GmbH" (${kunde().Id})`) })
    const input = { lead: id, contact: kim().Id, opportunity: world.state().opportunities[0].Id }
    const shown = await world.shown('turn-lead-into-customer', input)
    expect(shown).toMatchObject({ records: 1, parts: [{ to: 'Kim Kunde, Kunde GmbH' }], facts: [{ kind: 'takes', value: 'Kunde GmbH (Account)' }, { kind: 'takes', value: 'Kim Kunde (Contact)' }, { kind: 'takes', value: 'Zehn Drucker (Opportunity)' }] })
    expect(counts()).toEqual(before)
    const done = await world.done('turn-lead-into-customer', input, { agreed: shown })
    expect(done).toEqual({ lead: id, company: kunde().Id, contact: kim().Id, opportunity: world.state().opportunities[0].Id, madeCompany: false, madeContact: false, madeOpportunity: false, link: `https://fabrikam.lightning.force.com/lightning/r/Contact/${kim().Id}/view` })
    expect(counts()).toEqual(before)
    expect(find('leads', id)).toMatchObject({ IsConverted: true, Status: 'Closed - Converted', ConvertedContactId: kim().Id })
    // only what was empty there is filled
    expect(kim().Name).toBe('Kim Kunde')
  })
  test('as a new one gets a company, a contact and a deal once, also when the answer is lost', async () => {
    const id = await lead()
    const campaign = world.state().campaigns[0].Id
    await world.done('add-to-campaign', { campaign, people: [id] })
    const [companies, contacts, deals] = counts()
    const input = { lead: id, opportunityName: 'First order', owner: user('mia') }
    const shown = await world.shown('turn-lead-into-customer', input)
    expect(shown.facts).toEqual([{ kind: 'makes', value: 'Neu AG (Account)' }, { kind: 'makes', value: 'Nora Neu (Contact)' }, { kind: 'makes', value: 'First order (Opportunity)' }, { kind: 'goes_to', value: 'Mia Member' }])
    const again = world.tries('turn-lead-into-customer', input, { agreed: shown })
    lost('POST', { path: 'services/Soap' })
    expect((await again()).kind).toBe('not_known')
    const { company, contact, opportunity, ...others } = outputOf(await again())
    expect(others).toMatchObject({ madeCompany: true, madeContact: true, madeOpportunity: true })
    expect(counts()).toEqual([companies! + 1, contacts! + 1, deals! + 1])
    expect(find('opportunities', opportunity)).toMatchObject({ Name: 'First order', AccountId: company, OwnerId: user('mia') })
    expect(find('contacts', contact)).toMatchObject({ Email: 'nora@neu.test', AccountId: company })
    // what the lead was in goes over
    expect(world.state().members.some((one: any) => one.CampaignId === campaign && one.ContactId === contact)).toBeTrue()
    expect(await world.connector.shows!(world.call('turn-lead-into-customer', { lead: id }))).toMatchObject({ code: 'bad_input', message: expect.stringContaining(`is a customer already: the contact ${contact}`) })
  })
  test('is not asked for again while the first call can still arrive', async () => {
    const id = await lead()
    const input = { lead: id, withoutOpportunity: true }
    const agreed = await world.shown('turn-lead-into-customer', input)
    const again = world.tries('turn-lead-into-customer', input, { agreed })
    world.apps.fault({ fault: 'error_500', service: 'salesforce', method: 'POST', path: 'services/Soap' })
    expect((await again()).kind).toBe('not_known')
    expect(await again()).toMatchObject({ kind: 'not_known', code: 'timeout' })
    world.later(2 * MINUTE)
    expect(outputOf(await again())).toMatchObject({ opportunity: null, madeOpportunity: false, madeContact: true })
  })
  test('does not happen when it is not any more what a person has seen', async () => {
    const id = await lead()
    const agreed = await world.shown('turn-lead-into-customer', { lead: id })
    // a colleague was faster, and has made the contact by hand
    await make('Contact', { FirstName: 'Nora', LastName: 'Neu', Email: 'nora@neu.test' })
    expect(await world.write('turn-lead-into-customer', { lead: id }, { agreed })).toMatchObject({ code: 'bad_input', message: expect.stringContaining('already: the contact "Nora Neu"') })
    const other = await lead({ LastName: 'Other', Email: 'other@other.test', Company: 'Other AG' })
    const seen = await world.shown('turn-lead-into-customer', { lead: other })
    await change(other, { OwnerId: user('mia') })
    expect(await world.write('turn-lead-into-customer', { lead: other }, { agreed: seen })).toMatchObject({ kind: 'refused', message: expect.stringContaining('as it was when somebody said yes') })
    expect(find('leads', other).IsConverted).toBeFalse()
  })
  test('needs a person who gets it, a state that means it, and parts that belong together', async () => {
    const why = async (input: JsonObject) => ((await world.connector.shows!(world.call('turn-lead-into-customer', input))) as { message: string }).message
    const id = await lead({ OwnerId: queue() })
    expect(await why({ lead: id })).toContain('is with a queue')
    expect(await why({ lead: id, owner: queue() })).toContain('cannot belong to a queue')
    expect(await why({ lead: id, owner: user('mia'), status: 'Working - Contacted' })).toContain('one of these states: "Closed - Converted"')
    expect(await why({ lead: id, owner: user('mia'), company: world.state().accounts[1].Id, contact: kim().Id })).toContain('The contact "Kim Kunde" belongs to another company')
    expect(await why({ lead: id, company: kunde().Id, newCompany: true })).toContain('"newCompany" wants a new one')
    expect(await why({ lead: id, withoutOpportunity: true, opportunityName: 'x' })).toContain('the input names one')
    const alone = await make('Contact', { LastName: 'Alone' })
    expect(await why({ lead: id, contact: alone })).toContain('belongs to no company')
  })
  test('is refused in the words of Salesforce: a rule for doubles, a lock, and a right that is missing', async () => {
    const id = await lead({ FirstName: 'Kim', LastName: 'Other', Email: 'kim@kunde.test' })
    const input = { lead: id, company: kunde().Id, newContact: true }
    const agreed = await world.shown('turn-lead-into-customer', input)
    expect(await world.write('turn-lead-into-customer', input, { agreed })).toMatchObject({ kind: 'refused', message: expect.stringContaining('lets nobody make a second one that looks the same') })
    const free = await lead()
    const theirs = await world.shown('turn-lead-into-customer', { lead: free })
    await world.apps.do('salesforce', 'lock', { record: free })
    expect(await world.write('turn-lead-into-customer', { lead: free }, { agreed: theirs })).toMatchObject({ kind: 'refused', message: expect.stringContaining('locked') })
    await world.apps.do('salesforce', 'lock', { record: free, back: true })
    world.as('victor')
    expect(await world.write('turn-lead-into-customer', { lead: free }, { agreed: theirs })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    expect(find('leads', free).IsConverted).toBeFalse()
  })
  test('starts a run once, with what became of the lead, and an old customer who is changed starts none', async () => {
    world.as('olivia')
    const [old, mine, other] = [await lead({ LastName: 'Old', Company: 'Old KG', Email: 'old@old.test' }), await lead({ LeadSource: 'Web' }), await lead({ LastName: 'Other', Company: 'Other KG', Email: 'o@other.test' })]
    const turn = (id: string, more: JsonObject = {}) => world.sure('turn-lead-into-customer', { lead: id, ...more })
    await turn(old)
    world.later(3 * 24 * 60 * MINUTE)
    const since = world.now()
    expect(await world.happened('lead-became-customer', {}, since)).toEqual([])
    world.later(MINUTE)
    // the lead is changed over there by a program, days after it became a customer
    await change(old, { Phone: '+49 30 1' })
    await change(other, { Phone: '+49 30 2' })
    const made = await turn(mine, { opportunityName: 'Ten chairs' })
    world.later(MINUTE)
    const found = await world.happened('lead-became-customer', {}, since)
    expect(found.map(({ output }) => output)).toEqual([expect.objectContaining({
      lead: mine, name: 'Nora Neu', source: 'Web', company: made.company, companyName: 'Neu AG', contact: made.contact, contactName: 'Nora Neu', opportunity: made.opportunity, opportunityName: 'Ten chairs', convertedOn: '2027-04-03', ownerName: 'Eddie Editor',
    })])
    // a change on the same day has the same name, so it starts no second run
    await change(mine, { Phone: '+49 30 3' })
    expect((await world.happened('lead-became-customer', {}, since)).map(({ name }) => name)).toEqual(found.map(({ name }) => name))
    expect(await world.happened('lead-became-customer', { source: 'Partner Referral' }, since)).toEqual([])
    await turn(other, { withoutOpportunity: true })
    expect((await world.happened('lead-became-customer', { owner: user('eddie') }, since)).map(({ output }) => [output.lead, output.opportunity])).toEqual([[mine, made.opportunity], [other, null]])
  })
  test('always waits for a person, unless the settings of the connection say otherwise', () => {
    for (const action of ['turn-lead-into-customer', 'hand-over-records']) {
      expect(asksFirstOf(APPS.salesforce!.actions[action]!, {})).toHaveLength(1)
      expect(APPS.salesforce!.actions[action]!.shows).toBeString()
    }
    expect(APPS.salesforce!.actions['give-records-back']!.asks_first).toBeUndefined()
  })
})

describe('records change hands', () => {
  test('200 at once: each has its result, none goes twice when an answer is lost, and all of them go back', async () => {
    const all: string[] = []
    for (let at = 0; at < 195; at++) all.push(await (at % 2 === 0 ? make('Account', { Name: `Company ${at}`, OwnerId: user('eddie') }) : make('Contact', { LastName: `Contact ${at}`, OwnerId: user('olivia') })))
    const [locked, own, closed, deal] = [all[10]!, world.state().machines[0].Id, await lead({ IsConverted: true, OwnerId: user('eddie') }), world.state().opportunities[0].Id]
    await world.apps.do('salesforce', 'lock', { record: locked })
    const already = await make('Account', { Name: 'Is with Mia', OwnerId: user('mia') })
    const list = [...all, own, closed, deal, already, wholeId('001', 9_999)]
    const input = { records: list.map((record, at) => ({ record, owner: at < 100 || at === 198 ? user('mia') : user('adam') })) }
    const shown = await world.shown('hand-over-records', input)
    expect(shown).toMatchObject({ records: 197, leftOut: [{ name: 'Nora Neu', why: 'closed' }, { name: 'Is with Mia', why: 'is_so_already' }, { name: wholeId('001', 9_999), why: 'not_there' }], facts: [{ kind: 'goes_to', value: 'Mia Member: 100' }, { kind: 'goes_to', value: 'Adam Admin: 97' }] })
    expect(shown.parts[0]).toEqual({ to: 'Company 0 (Account)', title: 'Mia Member' })
    const again = world.tries('hand-over-records', input, { agreed: shown })
    lost('PATCH')
    expect((await again()).kind).toBe('not_known')
    const changedAt = world.state().accounts.map((one: any) => one.LastModifiedDate)
    // the locked one has not changed, and whether it still will nobody knows for a minute
    expect(await again()).toMatchObject({ kind: 'not_known', code: 'timeout' })
    world.later(2 * MINUTE)
    const { handedOver, isAlready, refused } = outputOf(await again())
    expect(world.state().accounts.map((one: any) => one.LastModifiedDate)).toEqual(changedAt)
    expect([handedOver.length, isAlready]).toEqual([196, [already]])
    expect(refused).toEqual([{ record: locked, name: 'Company 10', why: expect.stringContaining('locked') }, { record: closed, name: 'Nora Neu', why: expect.stringContaining('has become a customer') }, { record: wholeId('001', 9_999), name: wholeId('001', 9_999), why: expect.stringContaining('not there') }])
    expect(handedOver[1]).toEqual({ record: all[1], kind: 'Contact', name: 'Contact 1', from: user('olivia'), to: user('mia'), toName: 'Mia Member' })
    // somebody gives one of them to another person, and it is theirs to keep
    await change(all[4]!, { OwnerId: user('victor') })
    const back = world.tries('give-records-back', { handedOver })
    lost('PATCH')
    expect((await back()).kind).toBe('not_known')
    const { givenBack, refused: kept } = outputOf(await back())
    expect([givenBack.length, kept]).toEqual([195, [{ record: all[4], name: 'Company 4', why: 'Victor Viewer has it by now.' }]])
    expect(find('accounts', all[0]!).OwnerId).toBe(user('eddie'))
    expect(find('contacts', all[1]!).OwnerId).toBe(user('olivia'))
  }, 30_000)
  test('to a queue where the kind may have one, and with the reason where it may not', async () => {
    const id = await lead()
    expect(await world.done('hand-over-records', { records: [{ record: id, owner: queue() }] })).toMatchObject({ handedOver: [{ kind: 'Lead', toName: 'Support' }], refused: [] })
    const [member] = world.state().members
    const outcome = await world.done('hand-over-records', { records: [{ record: member.Id, owner: user('mia') }, { record: id, owner: user('mia') }] })
    expect(outcome.refused).toMatchObject([{ record: member.Id, why: expect.stringContaining('belongs to nobody by itself') }])
  })
  test('is refused as a whole when nobody could get them, before anything is changed', async () => {
    const id = kunde().Id
    const had = kunde().OwnerId
    const why = async (records: Json) => { const outcome = await world.write('hand-over-records', { records } as JsonObject); expect(outcome.kind).toBe('not_sent'); return (outcome as { message: string }).message }
    await change(user('victor'), { IsActive: false })
    expect(await why([{ record: id, owner: user('victor') }])).toContain('"Victor Viewer" cannot sign in to Salesforce any more')
    expect(await why([{ record: id, owner: kim().Id }])).toContain('neither a person nor a queue')
    expect(await why([{ record: id, owner: user('mia') }, { record: id.slice(0, 15), owner: user('adam') }])).toContain('twice, for two different people')
    expect(await why([{ record: id, owner: wholeId('005', 9_999) }])).toContain('nobody with the number')
    expect(kunde().OwnerId).toBe(had)
  })
})

describe('leads by the rules of the company', () => {
  test('each goes once to whom the rules name, also when an answer is lost, and can be taken back', async () => {
    const all: string[] = []
    for (let at = 0; at < 45; at++) all.push(await lead({ LastName: `Lead ${at}`, LeadSource: at % 3 === 0 ? 'Web' : 'Fair' }))
    const again = world.tries('assign-lead-by-rules', { leads: all })
    // the answer about the second twenty is lost
    lost('POST', { says: all[25] })
    world.later(5 * MINUTE)
    expect((await again()).kind).toBe('not_known')
    world.later(5 * MINUTE)
    const { handedOver, stays, refused } = outputOf(await again())
    expect([handedOver.length, stays, refused]).toEqual([45, [], []])
    expect(handedOver.slice(0, 2)).toMatchObject([{ record: all[0], from: user('eddie'), to: queue(), toName: 'Support' }, { record: all[1], to: user('adam'), toName: 'Adam Admin' }])
    // the first forty in the first minute, and only the last five in the second
    expect(new Set(world.state().leads.filter((one: any) => all.slice(0, 40).includes(one.Id)).map((one: any) => one.LastModifiedDate)).size).toBe(1)
    const back = await world.done('give-records-back', { handedOver })
    expect([back.givenBack.length, back.refused]).toEqual([45, []])
    expect(world.state().leads.filter((one: any) => all.includes(one.Id)).every((one: any) => one.OwnerId === user('eddie'))).toBeTrue()
  }, 30_000)
  test('one that stands in the way is named, and does not stop the others', async () => {
    const [good, locked, closed] = [await lead(), await lead({ LastName: 'Locked' }), await lead({ LastName: 'Closed', IsConverted: true })]
    await world.apps.do('salesforce', 'lock', { record: locked })
    const { handedOver, refused } = await world.done('assign-lead-by-rules', { leads: [good, locked, closed, wholeId('00Q', 9_999)] })
    expect(handedOver.map(({ record }: any) => record)).toEqual([good])
    expect(refused).toMatchObject([{ record: locked, name: 'Nora Locked', why: expect.stringContaining('access to this record') }, { record: closed, why: expect.stringContaining('has become a customer') }, { record: wholeId('00Q', 9_999), why: expect.stringContaining('not there') }])
  })
  test('a lead that is with the right person stays, and without a rule nothing is done', async () => {
    const id = await lead({ OwnerId: user('adam') })
    expect(await world.done('assign-lead-by-rules', { leads: [id] })).toEqual({ handedOver: [], stays: [id], refused: [] })
    await change(world.state().rules[0].Id, { Active: false })
    expect(await world.write('assign-lead-by-rules', { leads: [id] })).toMatchObject({ kind: 'refused', message: expect.stringContaining('no active assignment rule') })
    expect(await world.write('assign-lead-by-rules', { leads: [kim().Id] })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('is no lead') })
  })
})

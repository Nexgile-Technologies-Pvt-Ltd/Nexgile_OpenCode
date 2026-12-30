/** Emails from Salesforce against its made-up copy: what a person has seen is what goes out, to exactly those people, and to nobody twice. */
import { createHash } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import { APPS } from '@nexgile/agent-connectors/all'
import { asksFirstOf } from '@nexgile/agent-connectors/calls'
import { TEMPLATES } from '../../../../../../../infra/dev/fake-apps/salesforce/seeds.ts'
import type { JsonObject, SentFile } from '../../../../contracts/index.ts'
import { MINUTE, outputOf, salesforceWorld } from './salesforce-world.ts'

const world = salesforceWorld()
const make = async (kind: string, fields: JsonObject): Promise<string> => ((await world.apps.do('salesforce', 'make', { kind, fields })) as { id: string }).id
const kim = (): string => world.state().contacts[0].Id
const deal = (): string => world.state().opportunities[0].Id
const lead = (at: number, more: JsonObject = {}): Promise<string> => make('Lead', { FirstName: 'Lea', LastName: `Lead ${at}`, Company: 'Many GmbH', Status: 'Open - Not Contacted', Email: `lead-${at}@many.test`, ...more })
const template = (fields: JsonObject): Promise<string> => make('EmailTemplate', { Name: 'Ours', DeveloperName: 'Ours', TemplateType: 'custom', UiType: 'Aloha', IsActive: true, FolderName: 'Sales', Subject: 'Hello', ...fields })
const mails = (): any[] => world.state().mails
/** Nobody has a word of it twice, and nobody is missing. */
const gotOne = (addresses: readonly string[]) => expect(mails().map(({ to }) => to).sort()).toEqual([...addresses].sort())
async function* inOne(bytes: Uint8Array): AsyncGenerator<Uint8Array> { yield bytes }
const words = { subject: 'Your offer', text: 'Hello,\n\nit ends on Friday.' }

describe('an email from a template', () => {
  test('goes out exactly as the person has seen it, with the values of the person, the deal and the sender', async () => {
    const input = { template: TEMPLATES.classic, to: [kim()], about: deal() }
    const shown = await world.shown('send-email-from-template', input)
    expect(shown).toMatchObject({
      as: { name: 'Mia Member', handle: 'member@acme.test' }, people: 1, leftOut: [], facts: [{ kind: 'from_template', value: 'After the fair' }, { kind: 'written_down_at', value: 'Zehn Drucker (Opportunity)' }],
      parts: [{ to: 'Kim Kunde, kim@kunde.test', title: 'Thank you for your visit, Kim', text: 'Dear Kim Kunde,\nthank you for your visit at our stand. About Zehn Drucker we will call you.\nMia Member' }],
    })
    expect(mails()).toEqual([])
    // the same question has the same answer, or the yes would not hold
    world.later(MINUTE)
    expect(await world.shown('send-email-from-template', input)).toEqual(shown)
    // whatever becomes of the template and the deal after the yes: what was seen goes out
    await world.apps.do('salesforce', 'change', { record: deal(), fields: { Name: 'Something else' } })
    expect(await world.done('send-email-from-template', input, { agreed: shown })).toEqual({ sent: [{ person: kim(), to: 'kim@kunde.test' }], leftOut: [], refused: [] })
    expect(mails()).toEqual([{ to: 'kim@kunde.test', from: 'member@acme.test', subject: shown.parts[0].title, text: '<p>Dear Kim Kunde,</p><p>thank you for your visit at our stand. About <b>Zehn Drucker</b> we will call you.</p><p>Mia Member</p>', html: true, record: deal() }])
    expect(world.state().emails.at(-1)).toMatchObject({ RelatedToId: deal(), ToAddress: 'kim@kunde.test', Status: '3' })
    expect(world.state().mail_people).toMatchObject([{ RelationId: kim(), RelationType: 'ToAddress' }])
  })
  test('of the newer pages speaks to contacts and leads alike, and has the name of the company', async () => {
    const input = { template: TEMPLATES.lightning, to: [kim(), await lead(1)] }
    const { parts } = await world.shown('send-email-from-template', input)
    expect(parts.map(({ title }: any) => title)).toEqual(['An offer for Kim', 'An offer for Lea'])
    expect(parts[1].text).toMatch(/^Hello Lea Lead 1,\nuntil the end of April you get 10 % on every printer\.\nMia Member, \S/)
    await world.done('send-email-from-template', input)
    gotOne(['kim@kunde.test', 'lead-1@many.test'])
    expect(mails()[1].text).toContain('<p>Hello Lea Lead 1,</p>')
  })
  test('with a value that somebody has typed into a form has it as text: no link and no page of theirs gets into a mail of ours', async () => {
    const bad = `<a href="https://evil.test">Click</a> & "Co"`
    const to = [await lead(1, { Company: bad })]
    const ours = await template({ Subject: 'For {!Lead.Company}', HtmlValue: '<p title="{!Lead.Company}">Dear {!Lead.Company}</p><p><a href="https://fabrikam.test/offer?a=1&amp;b=2">Our offer</a> or <a href="mailto:x@fabrikam.test">x@fabrikam.test</a></p>' })
    const { parts } = await world.shown('send-email-from-template', { template: ours, to })
    // where a link leads is there to be read
    expect(parts[0]).toMatchObject({ title: `For ${bad}`, text: `Dear ${bad}\nOur offer (https://fabrikam.test/offer?a=1&b=2) or x@fabrikam.test` })
    await world.done('send-email-from-template', { template: ours, to })
    const safe = '&lt;a href=&quot;https://evil.test&quot;&gt;Click&lt;/a&gt; &amp; &quot;Co&quot;'
    expect(mails()[0].text).toBe(`<p title="${safe}">Dear ${safe}</p><p><a href="https://fabrikam.test/offer?a=1&amp;b=2">Our offer</a> or <a href="mailto:x@fabrikam.test">x@fabrikam.test</a></p>`)
  })
  test('of text alone goes out as text, with its lines', async () => {
    await world.done('send-email-from-template', { template: TEMPLATES.text, to: [await lead(1)] })
    expect(mails()).toMatchObject([{ subject: 'We will call you', text: 'Hello Lea,\n\nwe will call you tomorrow.' }])
    expect(mails()[0]).not.toHaveProperty('html')
  })
  test('takes the files of the template with it, and the person sees their names', async () => {
    await make('Attachment', { ParentId: TEMPLATES.classic, Name: 'terms.pdf', ContentType: 'application/pdf' })
    const input = { template: TEMPLATES.classic, to: [kim()], about: deal() }
    expect((await world.shown('send-email-from-template', input)).facts).toContainEqual({ kind: 'with_files', value: 'terms.pdf' })
    await world.done('send-email-from-template', input)
    expect(mails()[0].files).toEqual(['terms.pdf'])
    expect(await world.read('read-email-template', { template: TEMPLATES.classic })).toMatchObject({ files: [{ name: 'terms.pdf' }] })
  })
  test('that only Salesforce itself can send is refused with the reason, before anybody is asked', async () => {
    const odd = await template({ HtmlValue: '<p>{!IF(Contact.FirstName="", "you", Contact.FirstName)}</p>' })
    const off = await template({ HtmlValue: '<p>Hello</p>', IsActive: false })
    const dotted = await template({ UiType: 'SFX', HtmlValue: '<p>{{#if Recipient.FirstName}}Hello{{/if}}</p>' })
    for (const [one, why] of [[TEMPLATES.page, 'Visualforce'], [TEMPLATES.letterhead, 'letterhead'], [odd, 'IF(Contact'], [off, 'not available'], [dotted, '#if']] as const) {
      expect(await world.connector.shows!(world.call('send-email-from-template', { template: one, to: [kim()] }))).toMatchObject({ kind: 'refused', code: 'bad_input', message: expect.stringContaining(why) })
      expect(await world.write('send-email-from-template', { template: one, to: [kim()] })).toMatchObject({ kind: 'not_sent', code: 'bad_input' })
      expect(await world.read('read-email-template', { template: one })).toMatchObject({ canBeSent: false, whyNot: expect.stringContaining(why) })
    }
    expect(mails()).toEqual([])
  })
  test('that needs a record, another kind of record, another kind of person or a field that is not there says so', async () => {
    const wrong = await template({ HtmlValue: '<p>{!Contact.Shoes__c}</p>' })
    const about = world.state().accounts[0].Id
    for (const [input, why] of [
      [{ template: TEMPLATES.classic, to: [kim()] }, 'Name the record in "about"'], [{ template: TEMPLATES.classic, to: [kim()], about }, '"about" is one of "Account"'],
      [{ template: TEMPLATES.text, to: [kim()] }, 'only for leads'], [{ template: wrong, to: [kim()] }, 'Contact.Shoes__c does not exist'], [{ template: TEMPLATES.lightning, to: [kim()], about: kim() }, 'no person'],
    ] as const) expect(await world.write('send-email-from-template', { ...input, to: [...input.to] })).toMatchObject({ kind: 'not_sent', code: 'bad_input', message: expect.stringContaining(why) })
    expect(await world.write('send-email-from-template', { template: '00X00000000ZZZZ', to: [kim()] })).toMatchObject({ kind: 'refused', code: 'not_found' })
    expect(mails()).toEqual([])
  })
})

describe('an email to many', () => {
  test('leaves out who wants none and whom it would not reach, and names each of them with the reason', async () => {
    const [good, shy, back, gone, bare, same] = [
      await lead(1), await lead(2, { HasOptedOutOfEmail: true }), await lead(3, { EmailBouncedReason: '550 No such user' }), await lead(4, { IsConverted: true }), await lead(5, { Email: null }), await lead(6, { Email: 'LEAD-1@many.test' }),
    ]
    const nobody = '00Q00000000ZZZZ'
    const input = { to: [kim(), good, shy, back, gone, bare, same, nobody, good.slice(0, 15)], ...words }
    const shown = await world.shown('send-email', input)
    const leftOut = [{ name: nobody, why: 'not_there' }, { name: 'Lea Lead 2', why: 'wants_none' }, { name: 'Lea Lead 3', why: 'bounced' }, { name: 'Lea Lead 4', why: 'closed' }, { name: 'Lea Lead 5', why: 'no_address' }, { name: 'Lea Lead 6', why: 'twice' }]
    expect(shown).toMatchObject({ people: 2, leftOut })
    expect(await world.done('send-email', input)).toEqual({ sent: [{ person: kim(), to: 'kim@kunde.test' }, { person: good, to: 'lead-1@many.test' }], leftOut, refused: [] })
    gotOne(['kim@kunde.test', 'lead-1@many.test'])
    expect(await world.write('send-email', { to: [shy, back], ...words })).toMatchObject({ kind: 'not_sent', code: 'bad_input', message: expect.stringContaining('want no mail, or have an address from which mail comes back') })
  })
  test('waits for a person, and to one person it does not', () => {
    const { actions } = APPS.salesforce!
    for (const [action, input] of [['send-email', words], ['send-email-from-template', { template: TEMPLATES.text }]] as const) {
      expect(asksFirstOf(actions[action]!, { ...input, to: [kim()] })).toEqual([])
      expect(asksFirstOf(actions[action]!, { ...input, to: [kim(), '003000000000009AAA'] })).toEqual(['many'])
    }
  })
  test('200 of them each get one, also when an answer is lost in the middle and the program dies', async () => {
    const all = await Promise.all(Array.from({ length: 200 }, (_, at) => lead(at)))
    const again = world.tries('send-email-from-template', { template: TEMPLATES.lightning, to: all })
    // the answer about the 61st to the 70th
    world.apps.fault({ fault: 'lost_answer', service: 'salesforce', method: 'POST', path: 'emailSimple', says: all[60]! })
    expect((await again()).kind).toBe('not_known')
    expect(mails()).toHaveLength(70)
    // each of the ten is found where Salesforce has written it down
    const { sent, refused } = outputOf(await again())
    expect(refused).toEqual([])
    expect(sent.map(({ person }: any) => person)).toEqual(all)
    gotOne(all.map((_, at) => `lead-${at}@many.test`))
    expect(outputOf(await again()).sent).toHaveLength(200)
    expect(mails()).toHaveLength(200)
  }, 30_000)
  test('a request that never came through goes out once, and only after a minute in which it could still have arrived', async () => {
    const again = world.tries('send-email', { to: [kim(), await lead(1)], ...words })
    world.apps.fault({ fault: 'error_500', service: 'salesforce', method: 'POST', path: 'emailSimple' })
    expect((await again()).kind).toBe('not_known')
    expect(await again()).toMatchObject({ kind: 'not_known', message: expect.stringContaining('nobody can say yet'), clearInMs: MINUTE })
    expect(mails()).toEqual([])
    world.later(2 * MINUTE)
    expect(outputOf(await again()).sent).toHaveLength(2)
    gotOne(['kim@kunde.test', 'lead-1@many.test'])
  })
  test('one that is refused does not stop the others, and a limit that is reached names everybody after it', async () => {
    const [good, gone] = [await lead(1), await lead(2)]
    const input = { to: [good, gone, kim()], ...words }
    const shown = await world.shown('send-email', input)
    await world.apps.do('salesforce', 'change', { record: gone, fields: { Email: null } })
    expect(await world.done('send-email', input, { agreed: shown })).toMatchObject({ sent: [{ person: good }, { person: kim() }], refused: [{ person: gone, name: 'Lea Lead 2', why: 'The recipient has no email address.' }] })
    const many = await Promise.all(Array.from({ length: 25 }, (_, at) => lead(100 + at)))
    const all = { to: many, ...words }
    const seen = await world.shown('send-email', all)
    await world.apps.do('salesforce', 'mails_left', { mails: 12 })
    const output = await world.done('send-email', all, { agreed: seen })
    expect(output.sent.map(({ person }: any) => person)).toEqual(many.slice(0, 12))
    expect(output.refused.map(({ person }: any) => person)).toEqual(many.slice(12))
    expect(output.refused[12].why).toContain('daily limit')
    // and before anybody says yes, it is said that there is not enough room for all of them
    await world.apps.do('salesforce', 'mails_left', { mails: 2 })
    expect(await world.write('send-email', all)).toMatchObject({ kind: 'not_sent', code: 'bad_input', message: expect.stringContaining('2 are left today, and this needs 25') })
  })
  test('of which nobody got one is refused as a whole, with the reason', async () => {
    const input = { to: [kim(), await lead(1)], ...words }
    const shown = await world.shown('send-email', input)
    await world.apps.do('salesforce', 'mails_left', { mails: 0 })
    expect(await world.write('send-email', input, { agreed: shown })).toMatchObject({ kind: 'refused', code: 'server_refused', message: expect.stringContaining('daily limit') })
    world.as('victor')
    expect(await world.write('send-email', input, { agreed: shown })).toMatchObject({ kind: 'refused', code: 'not_allowed', message: expect.stringContaining('permission to send') })
  })
  test('does not go out when the account may not see who wants none', async () => {
    await world.apps.do('salesforce', 'hide', { person: 'mia', field: 'Contact.HasOptedOutOfEmail' })
    expect(await world.write('send-email', { to: [kim()], ...words })).toMatchObject({ kind: 'refused', code: 'not_allowed', message: expect.stringContaining('nobody knows who wants no mail') })
    expect(mails()).toEqual([])
  })
  test('with a page of 40,000 signs for 200 people still fits into what is kept for the yes', async () => {
    const big = await template({ UiType: 'SFX', HtmlValue: `<div style="${'x'.repeat(40_000)}">Hello {{{Recipient.FirstName}}}</div>` })
    const all = await Promise.all(Array.from({ length: 200 }, (_, at) => lead(at)))
    const shown = await world.shown('send-email-from-template', { template: big, to: all })
    expect(JSON.stringify(shown).length).toBeLessThan(200_000)
    await world.done('send-email-from-template', { template: big, to: all.slice(0, 2) })
    expect(mails()[1].text).toHaveLength(40_000 + '<div style="">Hello Lea</div>'.length)
  }, 30_000)
})

describe('an email with a text of its own', () => {
  test('goes out from the address of the whole company, which has to be one', async () => {
    const input = { to: [kim()], ...words, from: 'Support@fabrikam.test' }
    expect((await world.shown('send-email', input)).as).toEqual({ name: 'Fabrikam support', handle: 'support@fabrikam.test' })
    await world.done('send-email', { ...input, from: 'support@fabrikam.test' })
    expect(mails()[0].from).toBe('support@fabrikam.test')
    expect(await world.write('send-email', { ...input, from: 'boss@fabrikam.test' })).toMatchObject({ kind: 'not_sent', code: 'bad_input', message: expect.stringContaining('There is "support@fabrikam.test"') })
  })
  test('to a lead is written down at the lead alone, because Salesforce does not write it down at a record too', async () => {
    const outcome = await world.write('send-email', { to: [await lead(1)], ...words, about: deal() })
    expect(outcome).toMatchObject({ kind: 'done', notes: [expect.stringContaining('only at the lead')] })
    expect(world.state().emails.at(-1)).not.toHaveProperty('RelatedToId')
    expect((await world.shown('send-email', { to: [await lead(2)], ...words, about: deal() })).facts).toEqual([])
  })
  test('is about a record of any kind, also one that the company has made', async () => {
    const machine = await make('Machine__c', { Name: 'X-18' })
    expect((await world.shown('send-email', { to: [kim()], ...words, about: machine })).facts).toEqual([{ kind: 'written_down_at', value: 'X-18 (Machine__c)' }])
    expect(await world.write('send-email', { to: [kim()], ...words, about: 'zzz000000000001' })).toMatchObject({ kind: 'not_sent', code: 'bad_input' })
    expect(await world.write('send-email', { to: [kim()], ...words, about: '006000000000ZZZ' })).toMatchObject({ kind: 'refused', code: 'not_found' })
  })
  test('takes files of the case with it, each brought there once', async () => {
    const bytes = Buffer.from('The offer in full')
    const files = new Map<string, SentFile>([['f-1', { id: 'f-1', name: 'offer.pdf', mediaType: 'application/pdf', size: bytes.length, digest: createHash('sha256').update(bytes).digest('hex'), read: () => inOne(bytes) }]])
    const input = { to: [kim(), await lead(1)], ...words, files: ['f-1'] }
    expect((await world.shown('send-email', input)).parts.map(({ files: own }: any) => own)).toEqual([['f-1'], ['f-1']])
    const before = world.state().files.length
    const again = world.tries('send-email', input, { files })
    world.apps.fault({ fault: 'lost_answer', service: 'salesforce', method: 'POST', path: 'emailSimple' })
    expect((await again()).kind).toBe('not_known')
    expect(outputOf(await again()).sent).toHaveLength(2)
    expect(world.state().files).toHaveLength(before + 1)
    expect(mails().map(({ files: own }) => own)).toEqual([['offer.pdf'], ['offer.pdf']])
  })
})

describe('what was somewhere else', () => {
  test('a mail that went out or came in stands at the person and the deal, once, and only what an agent has written down can go again', async () => {
    const call = world.call('write-down-email', { people: [kim()], subject: 'Offer', text: 'As we said.', at: '2027-03-30T14:05:00+02:00', about: deal() })
    world.apps.fault({ fault: 'lost_answer', service: 'salesforce', method: 'POST' })
    expect((await world.connector.write(call)).kind).toBe('not_known')
    const found = await world.connector.findWrite!(call)
    expect(found).toMatchObject({ kind: 'found', times: 1 })
    const { mail } = (found as any).output
    expect(world.state().emails.at(-1)).toMatchObject({ Id: mail, Subject: 'Offer', TextBody: 'As we said.', RelatedToId: deal(), Incoming: false, Status: '3', FromAddress: 'member@acme.test', MessageDate: '2027-03-30T12:05:00.000Z' })
    expect(world.state().mail_people).toMatchObject([{ EmailMessageId: mail, RelationId: kim(), RelationType: 'ToAddress' }])
    const { mail: answer } = await world.done('write-down-email', { people: [kim()], subject: 'Re: Offer', text: 'Yes.', at: '2027-03-30T15:00:00Z', cameIn: true })
    expect(world.state().emails.at(-1)).toMatchObject({ Incoming: true, FromAddress: 'kim@kunde.test', FromName: 'Kim Kunde', ToAddress: 'member@acme.test' })
    for (const one of [mail, answer]) await world.done('delete-written-email', { mail: one })
    // nothing has gone out
    expect(mails()).toEqual([])
    await world.done('send-email', { to: [kim()], ...words })
    const real = world.state().emails.at(-1).Id
    expect(await world.write('delete-written-email', { mail: real })).toMatchObject({ kind: 'refused', code: 'not_allowed', message: expect.stringContaining('really gone out') })
    expect(world.state().emails.at(-1).Id).toBe(real)
  })
  test('with a lead there is no other record, and a mail that came in is from one person', async () => {
    const someone = await lead(1)
    const mail = { people: [someone], subject: 'Hello', text: 'Hello', at: '2027-03-30T14:05:00Z' }
    expect(await world.write('write-down-email', { ...mail, about: deal() })).toMatchObject({ kind: 'not_sent', code: 'bad_input', message: expect.stringContaining('With a lead') })
    expect(await world.write('write-down-email', { ...mail, people: [someone, kim()], cameIn: true })).toMatchObject({ kind: 'not_sent', code: 'bad_input', message: expect.stringContaining('one person') })
    expect(await world.write('write-down-email', { ...mail, people: ['003000000000ZZZ'] })).toMatchObject({ kind: 'not_sent', code: 'bad_input', message: expect.stringContaining('nobody with the number') })
    expect(await world.write('write-down-call', { title: 'Talk', calledOn: '2027-03-30', person: someone, about: deal() })).toMatchObject({ kind: 'not_sent', code: 'bad_input' })
  })
  test('a call is a task that is done, in the state that this company has for it, and goes away again', async () => {
    const again = world.tries('write-down-call', { title: 'Price of ten printers', calledOn: '2027-03-30', seconds: 340, result: 'Wants an offer', person: kim(), about: deal() })
    world.apps.fault({ fault: 'lost_answer', service: 'salesforce', method: 'POST' })
    expect((await again()).kind).toBe('not_known')
    const { task } = outputOf(await again())
    expect(world.state().tasks.filter(({ Subject }: any) => Subject === 'Price of ten printers')).toMatchObject([{ Id: task, TaskSubtype: 'Call', CallType: 'Outbound', CallDurationInSeconds: 340, CallDisposition: 'Wants an offer', ActivityDate: '2027-03-30', Status: 'Completed', IsClosed: true, WhoId: kim(), WhatId: deal() }])
    await world.done('delete-task', { task })
    expect(world.state().tasks.some(({ Id }: any) => Id === task)).toBeFalse()
  })
  test('templates are found by words and by folder, and those that are off only when somebody asks', async () => {
    await template({ Name: 'Old offer', DeveloperName: 'Old', IsActive: false, HtmlValue: '<p>Hello</p>' })
    expect((await world.read('list-email-templates', { words: 'offer' })).map(({ name }: any) => name)).toEqual(['Spring offer'])
    expect((await world.read('list-email-templates', { words: 'offer', alsoInactive: true })).map(({ name, isActive }: any) => [name, isActive])).toEqual([['Old offer', false], ['Spring offer', true]])
    expect((await world.read('list-email-templates', { folder: 'Campaigns' })).map(({ name, isNewer }: any) => [name, isNewer])).toEqual([['Spring offer', true]])
    expect(await world.ask('list-email-templates', {}, { operation: { app: 'salesforce', action: 'list-email-templates', version: '1', limit: 2 } })).toMatchObject({ kind: 'done', more: true, output: [{}, {}] })
  })
})

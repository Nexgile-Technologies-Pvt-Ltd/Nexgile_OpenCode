/** The emails and the page in the design of the organisation, on a real PostgreSQL (STP-3): which one they get, what stays as it was, and what happens when it goes. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { Signer } from '@nexgile/agent-spec/release'
import { BelowEmails } from '../../below-emails/index.ts'
import { parseContentPolicy } from '../../content-checks/index.ts'
import type { MailDesigns } from '../../mail-designs/index.ts'
import { designFile, FRONT, GREEN, mailDesigns, RED } from '../../mail-designs/testing/index.ts'
import { newRulesKey } from '../../organization-rules/testing/index.ts'
import { MailRefused } from '../index.ts'
import { inRow } from '../../store/index.ts'
import { asks, outsideWorld, type OutsideWorld, supplier, suppliers } from './outside-world.ts'
import { HOUR, refundRequest } from './world.ts'

let o: OutsideWorld
let signer: Signer
let designs: MailDesigns
const OTTO = { kind: 'person', id: 'otto' } as const
const why = { reason: 'Our suppliers know this look.', actor: OTTO }

beforeAll(async () => {
  o = await outsideWorld()
  const key = await newRulesKey('Northwind')
  signer = key.signer
  ;({ designs } = mailDesigns({ store: o.w.t.store, clock: o.w.clock, trusted: [key.trusted] }))
  await designs.take('finance', await designFile(signer, 'suppliers', 3), OTTO)
  await designs.take('finance', await designFile(signer, 'claims', 1, RED), OTTO)
})
afterAll(() => o?.drop())
beforeEach(async () => {
  await o.clean()
  await o.w.sql`truncate mail_design_choices, mail_fronts`
  o.w.deps.outside!.designs = designs
})

const choose = async (design: string | null) => expect(await designs.choose('finance', { design, seen: (await designs.look('finance')).choice?.setAt ?? null, ...why })).toBe('done')
const at = (number: number): string => `offers-${number}@supplier.test`
const one = (change = {}, person = {}) => o.question(asks([supplier(1, person)], change))
/** The kind of each email, and its design. Without one an entry of the record has no such field, as before. */
const sentEvents = async (runId: string) => (await o.w.events(runId)).filter(({ type }) => type === 'outside.sent').map(({ details }) => [details.kind, 'design' in details ? details.design : 'as before'])
const hrefs = (html: string): string[] => [...html.matchAll(/href="([^"]+)"/g)].map(([, href]) => href!.replaceAll('&amp;', '&'))

describe('an email to somebody outside', () => {
  test('has the design that the area has chosen, with the same words, and the record says which version', async () => {
    await one()
    await o.round()
    const [plain] = o.mails.splice(0)
    expect(plain!.html).not.toContain('Northwind')
    expect(plain).not.toHaveProperty('pictures')
    await choose('suppliers')
    const { runId } = await one()
    await o.round()
    const [mail] = o.mails
    const withoutLink = (text: string) => text.replaceAll(/answer\/finance#\S+/g, 'answer/finance#…')
    expect([mail!.subject, withoutLink(mail!.text)]).toEqual([plain!.subject, withoutLink(plain!.text)])
    for (const part of ['Northwind Purchasing', 'Northwind Ltd, 1 Harbour Road', '#0b3d2e', 'Is this price right?', 'Please check the new price.', '4200.00 EUR', 'Yes, it is right', 'No, something is wrong', 'Check of a new price']) expect(mail!.html).toContain(part)
    // its logo goes with it, and nothing is loaded from anywhere
    expect(mail!.pictures).toEqual([{ cid: expect.stringContaining(mail!.id), name: 'logo.png', type: 'image/png', data: GREEN.logo!.data }])
    expect(mail!.html).toContain(`src="cid:${mail!.pictures![0]!.cid}"`)
    expect(mail!.html).not.toMatch(/src="https?:|url\(/)
    expect(await sentEvents(runId)).toEqual([['asked', { name: 'suppliers', number: 3 }]])
  })

  test('without a chosen design everything is as before, in the email and in the record', async () => {
    const { runId } = await one()
    await o.round()
    expect(await sentEvents(runId)).toEqual([['asked', 'as before']])
    const page = await o.enter(at(1))
    expect((await o.desk.page(page))!.design).toBeNull()
    expect(o.mails.map((mail) => 'pictures' in mail)).toEqual([false, false])
  })

  test('has what the company has below each email, in the language of whoever gets it, and the record has the same words', async () => {
    const text = { de: 'Northwind GmbH, HRB 12345', any: 'Northwind GmbH, Germany, HRB 12345' }
    o.w.deps.outside!.belowEmails = new BelowEmails({ isOn: () => true, policyOf: async () => parseContentPolicy({ belowEmails: { text, except: [at(3)] } }) })
    try {
      const { runId } = await one()
      await o.question(asks([supplier(2, { language: 'de' })]))
      await o.question(asks([supplier(3)]))
      await o.round()
      const last = (address: string) => o.sentTo(address).map((mail) => mail.text.trimEnd().split('\n').at(-1))
      expect([last(at(1)), last(at(2))]).toEqual([[text.any], [text.de]])
      expect(o.sentTo(at(3)).map((mail) => mail.text.includes('HRB'))).toEqual([false])
      expect(String((await o.w.events(runId)).find(({ type }) => type === 'outside.sent')!.details.text).trimEnd()).toEndWith(text.any)
      // and the email with the code too
      await o.enter(at(1))
      expect(last(at(1))).toEqual([text.any, text.any])
    } finally {
      delete o.w.deps.outside!.belowEmails
    }
  })

  test('the package names another one; one that is not here leaves the one of the area', async () => {
    await choose('suppliers')
    const claims = await one({ design: 'claims' })
    const unknown = await o.question(asks([supplier(2)], { design: 'nobody-has-it' }))
    await o.round()
    expect(o.sentTo(at(1))[0]!.html).toContain('Northwind Claims')
    expect(o.sentTo(at(2))[0]!.html).toContain('Northwind Purchasing')
    expect([await sentEvents(claims.runId), await sentEvents(unknown.runId)]).toEqual([[['asked', { name: 'claims', number: 1 }]], [['asked', { name: 'suppliers', number: 3 }]]])
  })

  test('in German it has the German words of the design', async () => {
    await choose('suppliers')
    await one({}, { language: 'de', subject: 'Stimmt dieser Preis?', text: 'Bitte prüfen Sie ihn.', button: 'Ja', no: 'Nein' })
    await o.round()
    expect(o.mails[0]!.html).toContain('Northwind Einkauf')
    expect(o.mails[0]!.html).toContain('Hafenstraße 1')
    expect(o.mails[0]!.html).toContain('lang="de"')
  })

  test('the button leads through the page in front only when the area allows it; the no, the address and the plain text never do', async () => {
    await choose('suppliers')
    await one()
    await o.round()
    expect(hrefs(o.mails.splice(0)[0]!.html!).filter((href) => !href.startsWith('https://agents.example.com/answer/finance#'))).toEqual([])
    await designs.allowFront('finance', { address: FRONT, ...why })
    await o.question(asks([supplier(2)]))
    await o.round()
    const [mail] = o.mails
    const ours = /https:\/\/agents\.example\.com\/answer\/finance#[\w.-]+/
    const links = hrefs(mail!.html!)
    const [button] = links.filter((href) => href.startsWith(FRONT))
    expect(decodeURIComponent(button!.slice(`${FRONT}#continue=`.length))).toMatch(new RegExp(`^${ours.source}$`))
    expect(links.filter((href) => href !== button).every((href) => ours.test(href) && !href.startsWith(FRONT))).toBe(true)
    expect(links.some((href) => href.endsWith('.no'))).toBe(true)
    expect(mail!.text).not.toContain('northwind.test')
    // and the way behind it asks for the code as ever
    expect((await o.desk.page(await o.enter(at(2))))!.standing).toBe('open')
  })

  test('the code, the reminder, a new link, "settled" and "taken back" have it too', async () => {
    await choose('suppliers')
    const YES = { field: 'reason', is: 'broken' }
    const asked = await o.question(asks(suppliers(4), { enough: 1, yes: YES, remindMs: 24 * HOUR, endMs: 5 * 24 * HOUR }), { people: { role: 'role:support', standInRole: null, deadline: new Date(o.w.clock.at + 10 * 24 * HOUR).toISOString(), end: new Date(o.w.clock.at + 10 * 24 * HOUR).toISOString() } as never })
    await o.round()
    const [, second, third] = await o.rows(asked)
    expect((await o.desk.renew({ areaId: 'finance', id: second!.id, number: 1, person: 'otto' })).kind).toBe('done')
    expect((await o.desk.takeBack({ areaId: 'finance', id: third!.id, number: 1, person: 'otto' })).kind).toBe('done')
    await o.round()
    o.w.clock.forward(25 * HOUR)
    await o.round()
    const page = await o.enter(at(1))
    expect((await o.desk.answer(page, { form: { reason: 'broken' } })).kind).toBe('taken')
    await o.round()
    expect(new Set((await sentEvents(asked.runId)).map(([kind]) => kind))).toEqual(new Set(['asked', 'again', 'taken_back', 'remind', 'settled']))
    expect((await sentEvents(asked.runId)).every(([, design]) => (design as { name: string }).name === 'suppliers')).toBe(true)
    // the code is among them, and none of them has a button that leads nowhere
    expect(o.mails.some(({ subject }) => /code/i.test(subject))).toBe(true)
    expect(o.mails.filter(({ html, pictures }) => !html!.includes('Northwind Purchasing') || pictures!.length !== 1)).toEqual([])
    for (const over of o.mails.filter(({ subject }) => subject.startsWith('Settled:') || /code/i.test(subject))) expect(hrefs(over.html!)).toEqual([])
  })

  test('the mail server refuses one of eight: the others have their email, and it can go to another address in the same design', async () => {
    await choose('suppliers')
    o.answers.set(at(4), new MailRefused('The mail server takes no email for them', '550'))
    const asked = await o.question(asks(suppliers(8)))
    await o.round()
    expect(o.mails.map(({ to }) => to)).toEqual([1, 2, 3, 5, 6, 7, 8].map(at))
    const refused = (await o.rows(asked)).find(({ state }) => state === 'not_delivered')!
    expect((await o.desk.add({ areaId: 'finance', about: 'question', id: asked.id, person: 'otto', asks: { email: 'new@supplier.test', name: 'New Supplier', language: 'en', group: null, insteadOf: refused.id } })).kind).toBe('done')
    await o.round()
    expect(o.sentTo('new@supplier.test')[0]!.html).toContain('Northwind Purchasing')
  })
})

describe('the page behind the button', () => {
  test('has the colours, the logo and the words of the design, before the code and after it', async () => {
    await choose('suppliers')
    await one()
    await o.round()
    const [, id, number, secret] = /answer\/finance#([\w-]+)\.(\d+)\.([\w-]+)/.exec(o.mails[0]!.text)!
    const look = { colours: { header: '#0b3d2e', headerWords: '#ffffff', button: '#1f7a4d', buttonWords: '#ffffff' }, logo: { address: `data:image/png;base64,${GREEN.logo!.data}`, alt: 'Northwind', width: 40 }, header: 'Northwind Purchasing', footer: 'Northwind Ltd, 1 Harbour Road' }
    expect((await o.desk.look({ areaId: 'finance', id: id!, number: Number(number), secret: secret! }))!.design).toEqual(look)
    // a link that nobody has made says nothing of it
    expect(await o.desk.look({ areaId: 'finance', id: id!, number: Number(number), secret: 'x'.repeat(43) })).toBeNull()
    expect((await o.desk.page(await o.enter(at(1))))!.design).toEqual(look)
  })

  test('the design is deleted while the question is open: the page and the next emails look as they always did, and the answer counts', async () => {
    await choose('claims')
    await one()
    await o.round()
    const page = await o.enter(at(1))
    expect((await o.desk.page(page))!.design).toMatchObject({ header: 'Northwind Claims', logo: null })
    expect(await designs.remove('finance', { name: 'claims', ...why })).toBe('done')
    expect((await o.desk.page(page))!.design).toBeNull()
    expect((await o.desk.answer(page, { form: { reason: 'broken' } })).kind).toBe('taken')
    await designs.take('finance', await designFile(signer, 'claims', 1, RED), OTTO)
  })
})

describe('an email to people of the area', () => {
  /** Two people have the role, so the approval of each call is asked of both. */
  const inside = async (mail?: { subject: string; text: string; design?: string; foreign?: string[] }): Promise<string> => {
    const runId = await o.w.newRun()
    return (await o.w.approvals.ask(refundRequest(o.w, runId, { ...(mail && { mail: { kinds: [], ...mail } }) }))).approvalId
  }
  /** So long that nobody got an email a moment ago. */
  const later = async () => {
    o.w.clock.forward(HOUR)
    await o.round()
    return o.mails.splice(0).filter(({ text }) => text.includes('/inbox'))
  }

  test('has the design of the area with one button, and the plain text stays what it was', async () => {
    await inside()
    const before = (await later())[0]!
    expect(before).not.toHaveProperty('html')
    await o.clean()
    await choose('suppliers')
    const id = await inside()
    const [mail] = await later()
    // another approval, an hour later
    const same = (text: string) => text.replaceAll(/[0-9a-f]{8}-[0-9a-f-]{27}|\d\d:\d\d/g, '…')
    expect(same(mail!.text)).toBe(same(before.text))
    expect(mail!.html).toContain('Northwind Purchasing')
    expect(mail!.html).toContain('An approval waits for you.')
    expect(new Set(hrefs(mail!.html!))).toEqual(new Set([`https://agents.example.com/areas/finance/inbox/${id}`]))
    // the page in front is for people outside, who have no account
    await designs.allowFront('finance', { address: FRONT, ...why })
    await o.clean()
    await inside()
    expect((await later())[0]!.html).not.toContain('northwind.test')
  })

  test('the own words of the package, and the design that it names; several things have the one of the area and lead to the inbox', async () => {
    await choose('suppliers')
    await inside({ subject: 'Refund <b>4711</b>', text: 'Please look at it.', design: 'claims' })
    const [own] = await later()
    expect(own!.html).toContain('Northwind Claims')
    // a text of a case is a text, and never HTML
    expect(own!.html).toContain('Refund &lt;b&gt;4711&lt;/b&gt;')
    expect(own!.html).not.toContain('<b>4711</b>')
    await o.clean()
    // when the object store has lost these words, the person still hears that something waits, and gets everything else
    await o.clean()
    const before = inRow.mostBytes
    inRow.mostBytes = 40
    try {
      await inside({ subject: 'Refund 4711', text: 'Please look at it.' })
    } finally {
      inRow.mostBytes = before
    }
    await o.w.t.store.objects.deleteUnder('finance/runs/')
    const without = await later()
    expect(without).toHaveLength(2)
    for (const { text } of without) expect([text.includes('An approval waits for you.'), text.includes('4711')]).toEqual([true, false])
    await o.clean()
    // nor does an address in it become a link
    await inside({ subject: 'Refund 4711', text: 'For Ada, www.evil.test: see www.partner.test.', foreign: ['www.evil.test:'] })
    const [typed] = await later()
    for (const words of [typed!.text, typed!.html!]) expect(words).toContain('For Ada, www\u200c.evil\u200c.test: see www.partner.test.')
    await o.clean()
    const ids = [await inside({ subject: 'One', text: 'First.', design: 'claims' }), await inside({ subject: 'Two', text: 'Second.', design: 'claims' })]
    const [both] = await later()
    expect(both!.html).toContain('Northwind Purchasing')
    expect(hrefs(both!.html!)).toContain('https://agents.example.com/areas/finance/inbox')
    for (const id of ids) expect(both!.html).toContain(`/inbox/${id}`)
  })

  test('with the part switched off nothing of the design is used', async () => {
    await choose('suppliers')
    const { outside } = o.w.deps
    const isOn = outside!.isOn
    outside!.isOn = () => false
    await inside({ subject: 'One', text: 'First.', design: 'claims' })
    const [mail] = await later()
    outside!.isOn = isOn
    expect(mail).not.toHaveProperty('html')
    expect(mail!.text).not.toContain('First.')
  })
})

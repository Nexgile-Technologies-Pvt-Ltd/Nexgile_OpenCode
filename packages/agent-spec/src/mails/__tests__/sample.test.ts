/** The preview of an email: the words of the package with made-up values, as Studio shows them (FLW-9). */
import { describe, expect, test } from 'bun:test'
import { readPackage } from '../../files/index.ts'
import type { AgentPackage } from '../../schema/index.ts'
import { swap } from '../../check/examples/index.ts'
import { changed, good } from '../../check/__tests__/helpers.ts'
import { sampleMail, type WhereWords } from '../index.ts'

const OFFER = 'workflows/offer.yaml'
const at = { now: new Date('2026-12-28T09:00:00Z'), timeZone: 'Europe/Berlin' }
const modelOf = (files: ReturnType<typeof good>) => {
  const read = readPackage(files)
  if (!read.ok) throw new Error(JSON.stringify(read.problems))
  return read.package.model
}
const offer = modelOf(good('offer'))
const QUESTION: WhereWords = { workflow: 'offer', step: ['steps', 1] }
const REPORT: WhereWords = { action: 'publish-report' }
const withApproval = (change: object): AgentPackage => {
  const model = structuredClone(offer)
  Object.assign(model.actions['publish-report']!.approval, change)
  return model
}

describe('the preview of an email', () => {
  test('of a question to a customer has the sentences that the Runtime writes, and values that nobody takes for true ones', () => {
    const mail = sampleMail(offer, QUESTION, 'en', at)!
    expect(mail.subject).toMatch(/^Please look at our offer \[number\] until Wednesday,? 30 December 2026$/)
    expect(mail.text).toBe('we want to deliver order [number] in two parts: 12 pumps on 4 January 2027, 12 pumps on 4 January 2027.\nIs that all right for you?')
    expect(mail.outside).toMatchObject({ to: '[contact]', greeting: 'Dear [contact name],', open: 'Open and answer' })
    // nobody can answer after twice the deadline, when the package says nothing else
    expect(mail.outside!.only).toContain('until 1 January 2027 at 10:00 CET')
    expect(mail.needs).toEqual([])
  })

  test('only working days count: the day in the words is one on which somebody is there', () => {
    const counted = structuredClone(offer)
    Object.assign(counted.workflows.offer!.steps[1]!, { clock: 'working_days' })
    // from a Thursday on, two days are over on Monday, and four on Wednesday
    const thursday = { ...at, now: new Date('2026-12-31T09:00:00Z') }
    const [mail, before] = [sampleMail(counted, QUESTION, 'en', thursday)!, sampleMail(offer, QUESTION, 'en', thursday)!]
    expect([before.subject, mail.subject].map((subject) => /until (\w+)/.exec(subject)?.[1])).toEqual(['Saturday', 'Monday'])
    expect(mail.outside!.only).toContain('until 6 January 2027 at 10:00 CET')
  })

  test('is in the language that was chosen, and in the first one when nobody has written that', () => {
    expect(sampleMail(offer, QUESTION, 'de', at)).toMatchObject({ subject: expect.stringContaining('Bitte sehen Sie sich unser Angebot [number] bis Mittwoch, 30. Dezember 2026 an'), outside: { greeting: 'Guten Tag [contact name],' } })
    for (const wanted of [null, 'fr']) expect(sampleMail(offer, QUESTION, wanted, at)).toMatchObject({ language: 'en', languages: ['en', 'de'] })
    expect(sampleMail(offer, { workflow: 'month-report', step: ['steps', 1] }, 'de', at)).toMatchObject({ language: 'en', languages: ['en'] })
  })

  test('says which values a package has to name and an area has to allow', () => {
    expect(sampleMail(offer, REPORT, 'de', at)).toMatchObject({ outside: { to: 'audit@auditor.test', greeting: 'Guten Tag Audit Office,' }, needs: [{ kind: 'amount', isNamed: true, values: ['${input.total}'] }] })
    expect(sampleMail(offer, REPORT, 'en', at)!.needs).toEqual([])
    expect(sampleMail(withApproval({ mail: { texts: { en: { subject: 'Look', text: '${input.total} and ${input.total}, ${input.month}' } } } }), REPORT, 'en', at)).toMatchObject({
      text: expect.stringMatching(/^€1,234\.50 and €1,234\.50, \[month\]$/), needs: [{ kind: 'amount', isNamed: false, values: ['${input.total}'] }],
    })
  })

  test('names no later day than the end of the link, also when the question itself is open for longer', () => {
    const sooner = structuredClone(offer)
    Object.assign((sooner.workflows.offer!.steps[1] as unknown as { outside: object }).outside, { end: '1d' })
    const mail = sampleMail(sooner, QUESTION, 'en', at)!
    expect(mail.subject).toMatch(/until Tuesday,? 29 December 2026$/)
    expect(mail.outside!.only).toContain('until 29 December 2026 at 10:00 CET')
  })

  test('has nothing around the words where only people of the area are asked', () => {
    expect(sampleMail(offer, { workflow: 'month-report', step: ['steps', 1] }, 'en', at)).toMatchObject({ outside: null, text: expect.stringContaining('names 12 approvals with €1,234.50.') })
  })

  test('shows a mistake as it is written, and everything else around it', () => {
    const files = changed('offer', swap(OFFER, 'subject: Please look at our offer ${steps.offer.output.number} until', 'subject: Please look at our offer ${steps.offer.output.nummer} until'))
    const mail = sampleMail(modelOf(files), QUESTION, 'en', at)!
    expect(mail.subject).toBe('Please look at our offer ${steps.offer.output.nummer} until ${deadline.day}')
    expect(mail.text).toContain('order [number]')
  })

  test('has the lines with values, the own words on the button and below it, how many more get one, and the end of their own links', () => {
    const suppliers = modelOf(good('price-check'))
    const mail = sampleMail(suppliers, { workflow: 'price-check', step: ['steps', 1] }, 'en', at)!
    expect(mail).toMatchObject({
      subject: 'Is this price right?', text: 'Please check the new price, so that we can order.', facts: [{ label: 'Price', value: '€1,234.50' }, { label: 'Order', value: '[number]' }],
      outside: { to: 'offers@supplier-1.test', more: 7, greeting: 'Dear Supplier 1,', open: 'Yes, it is right', no: 'No, something is wrong', reply: 'Please answer on the page. Nobody reads a reply to this email.' },
      needs: [{ kind: 'amount', isNamed: true, values: ['${steps.order.output.price}'] }],
    })
    // five days, and not twice the seven of the question
    expect(mail.outside!.only).toContain('until 2 January 2027 at 10:00 CET')
    expect(sampleMail(suppliers, { workflow: 'price-check', step: ['steps', 1] }, 'de', at)).toMatchObject({ facts: [{ label: 'Preis' }, { label: 'Auftrag' }], outside: { open: 'Ja, er stimmt', no: 'Nein, etwas ist falsch' } })
    // a link never holds longer than the question itself
    const late = structuredClone(suppliers)
    const step = late.workflows['price-check']!.steps[1]!
    Object.assign(step, { give_up: '1d' })
    expect(sampleMail(late, { workflow: 'price-check', step: ['steps', 1] }, 'en', at)!.outside!.only).toContain('until 29 December 2026 at 10:00 CET')
    expect(sampleMail(offer, QUESTION, 'en', at)).toMatchObject({ facts: [], outside: { more: 0, no: null } })
  })

  test('is not there without an email, without an approval, and where nothing stands', () => {
    expect(sampleMail(withApproval({ mail: undefined, outside: undefined }), REPORT, 'en', at)).toBeNull()
    const model = structuredClone(offer)
    model.actions['publish-report']!.approval = { when: 'never', reason: 'Nobody has to.' }
    for (const where of [REPORT, { action: 'nothing' }, { action: 'constructor' }, { workflow: 'nothing', step: ['steps', 0] }, { workflow: 'offer', step: ['steps', 0] }, { workflow: 'offer', step: ['steps', 99, 'steps', 1] }] as const) expect(sampleMail(model, where, 'en', at)).toBeNull()
  })

  test('changes nothing in the package, which stays frozen', () => expect(offer).toEqual(modelOf(good('offer'))))
})

/** The email and the people outside, with the values of a case, in the words of the example "offer" (FLW-9). */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import type { CheckedTemplate } from '@nexgile/agent-spec/expr'
import { readPackage } from '@nexgile/agent-spec/files'
import { checkPlace, placesOfAction, placesOfWorkflow } from '@nexgile/agent-spec/places'
import { type AskMail, durationMs, type NeededApproval, type Outside } from '@nexgile/agent-spec/schema'
import { ALL_TIME, answerTimes, USUAL_WEEK } from '@nexgile/agent-spec/work-times'
import type { OutsidePerson } from '../../contracts/index.ts'
import { askedWords } from '../asked-words.ts'

const FOLDER = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/offer')
const files = readdirSync(FOLDER, { recursive: true, encoding: 'utf8' }).map((path) => join(FOLDER, path)).filter((path) => statSync(path).isFile())
const read = readPackage(new Map(files.map((path) => [relative(FOLDER, path).replaceAll('\\', '/'), readFileSync(path)])))
if (!read.ok) throw new Error('The example cannot be read')
const pkg = read.package.model

type Asks = { deadline: string; mail?: AskMail; outside?: Outside }
const ask = structuredClone(pkg.workflows.offer!.steps.find(({ id }) => id === 'ask-customer')) as unknown as Asks & { question: string }
const publish = pkg.actions['publish-report']!
/** The checked words of the question, as the workflow has them. */
const atQuestion = (path: string): CheckedTemplate => {
  const place = placesOfWorkflow(pkg.workflows.offer!, pkg).find((one) => one.path.join('.') === `steps.1.${path}`)!
  const { checked } = checkPlace(place)
  if (checked?.form !== 'template') throw new Error(path)
  return checked.checked
}
const atApproval = (path: string): CheckedTemplate => {
  const { checked } = checkPlace(placesOfAction(publish, pkg).find((one) => one.path.join('.') === `approval.${path}`)!)
  if (checked?.form !== 'template') throw new Error(path)
  return checked.checked
}
const offer = { number: '4711', contact: 'j.weber@partner.test', contact_name: 'Jonas Weber', language: 'de', first_count: 10, first_day: '2027-01-05', second_count: 2, second_day: '2027-01-19', total: '8400.00', state: 'sent' }
const run = { id: 'run', caseId: 'case', startedAt: '2026-12-28T09:00:00Z', timeZone: 'Europe/Berlin' }
/** Asked so long before that its time is over then, when every hour counts. */
const endsAt = (at: string, { deadline }: { deadline: string }) => ({ askedAt: new Date(Date.parse(at) - durationMs(deadline)!), times: ALL_TIME })
const words = (change: Record<string, unknown> = {}, asks: Asks = ask) => {
  const filled = askedWords({
    asks, at: atQuestion, values: { input: { number: '4711' }, steps: { offer: { output: { ...offer, ...change } } } as never, run }, ...endsAt('2026-12-30T16:00:00Z', asks), timeZone: 'Europe/Berlin', page: 'Is it all right?', from: 'Offers',
  })
  if (!filled.ok) throw new Error(`${filled.path}: ${filled.problem.message}`)
  return filled.words
}

describe('the words of a question', () => {
  test('in the language of the person, with days and amounts as they read them, and for people here in the first one', () => {
    const { mail, outside } = words()
    expect(mail).toEqual({ subject: 'Please look at our offer 4711 until Wednesday, 30 December 2026', text: 'we want to deliver order 4711 in two parts: 10 pumps on 5 January 2027, 2 pumps on 19 January 2027.\nIs that all right for you?', kinds: [] })
    expect(outside).toMatchObject({ from: 'Offers', kinds: [], files: [], people: [{ email: 'j.weber@partner.test', name: 'Jonas Weber', language: 'de', subject: 'Bitte sehen Sie sich unser Angebot 4711 bis Mittwoch, 30. Dezember 2026 an' }] })
    expect(outside!.people[0]!.text).toContain('10 Pumpen am 5. Januar 2027')
    expect(outside!.people[0]!.page).toContain('Der Preis bleibt 8.400,00\u00a0€')
    expect(outside!.people[0]!.fields!.answer!.options).toEqual({ yes: 'Ja, das ist in Ordnung', no: 'Nein' })
  })

  test('a language that the email does not have, or none, is the first one; no name is no name; no address stays empty', () => {
    expect(words({ language: 'fr' }).outside!.people[0]!.language).toBe('en')
    expect(words({ language: undefined }).outside!.people[0]!.language).toBe('en')
    expect(words({ contact_name: undefined }).outside!.people[0]!.name).toBeNull()
    expect(words({ contact: undefined }).outside!.people[0]!.email).toBe('')
  })

  test('what looks like an address in a value is named, so that the email makes no link of it, and every other one is as before', () => {
    const { mail, outside } = words({ number: '4711 www.evil.test/pay' })
    expect([mail!.foreign, outside!.people[0]!.foreign]).toEqual([['www.evil.test/pay'], ['www.evil.test/pay']])
    expect(mail!.text).toContain('order 4711 www.evil.test/pay in two parts')
    for (const number of ['4711', 'https://offers.test/4711']) expect(JSON.stringify(words({ number }))).not.toContain('foreign')
  })

  test('a sign that nobody sees stays out of an email and hides no address there; the page has what was written', () => {
    const { mail, outside } = words({ number: '4711\u202e www.evil\u200b.test', contact_name: 'Jonas\u202e Weber', language: 'en' })
    const [jonas] = outside!.people
    expect([mail!.text, mail!.subject, jonas!.text, jonas!.subject, jonas!.name].join()).not.toMatch(/[\u202e\u200b]/)
    expect([mail!.text, jonas!.name, mail!.foreign, jonas!.foreign]).toEqual([expect.stringContaining('order 4711 www.evil.test in two parts'), 'Jonas Weber', ['www.evil.test'], ['www.evil.test']])
    expect(jonas!.page).toContain('4711\u202e www.evil\u200b.test')
    // what belongs to a word of another script, or to a picture, is no such sign
    expect(words({ contact_name: 'علی\u200cرضا 👩\u200d💻' }).outside!.people[0]!.name).toBe('علی\u200cرضا 👩\u200d💻')
  })

  test('without a page of their own they read the question', () => {
    const asks = structuredClone(ask)
    delete asks.mail!.texts.de!.page
    expect(words({}, asks).outside!.people[0]!.page).toBe('Is it all right?')
  })

  test('a subject is one line, whatever a value holds, and never longer than a title', () => {
    const { subject } = words({ number: `47\r\nBcc: all@partner.test ${'x'.repeat(500)}` }).mail!
    expect(subject).not.toMatch(/[\r\n]/)
    expect([...subject].length).toBeLessThanOrEqual(200)
  })

  test('whose link ends before the deadline of the question reads the day of their own end, and the people here that of the question', () => {
    const asks = structuredClone(ask)
    Object.assign(asks, { deadline: '5d' })
    Object.assign(asks.mail!.texts.de!, { page: 'Bis ${deadline.day}', facts: [{ label: 'Bis', value: 'b' }] })
    const daysOf = (end: string | undefined) => {
      const filled = askedWords({
        asks: { ...asks, outside: { ...asks.outside!, ...(end !== undefined && { end }) } }, at: (path) => atQuestion(/facts|page$/.test(path) ? 'mail.texts.de.subject' : path),
        values: { input: { number: '4711' }, steps: { offer: { output: offer } } as never, run }, ...endsAt('2026-12-30T16:00:00Z', asks), timeZone: 'Europe/Berlin', page: null, from: 'Offers',
      })
      if (!filled.ok) throw new Error(filled.problem.message)
      const [{ subject, page, facts }] = filled.words.outside!.people as [OutsidePerson]
      return [filled.words.mail!.subject, subject, page, facts![0]!.value].map((text) => /\d+(?=\.? (?:December|Dezember))/.exec(text)?.[0])
    }
    expect(daysOf(undefined)).toEqual(['30', '30', '30', '30'])
    expect(daysOf('4d')).toEqual(['30', '29', '29', '29'])
    expect(daysOf('36h')).toEqual(['30', '27', '27', '27'])
    // a link that is good for longer does not make the deadline later
    expect(daysOf('9d')).toEqual(['30', '30', '30', '30'])
  })

  test('only working days count: asked on a Friday with two days, it is over on Tuesday, also for the people outside', () => {
    const asks: Asks = { ...structuredClone(ask), deadline: '2d' }
    Object.assign(asks.outside!, { end: '1d' })
    const times = answerTimes('working_days', { week: USUAL_WEEK, timeZone: 'Europe/Berlin' })
    const filled = askedWords({
      asks, at: atQuestion, values: { input: { number: '4711' }, steps: { offer: { output: offer } } as never, run }, askedAt: new Date('2026-12-04T15:00:00Z'), times, timeZone: 'Europe/Berlin', page: null, from: 'Offers',
    })
    if (!filled.ok) throw new Error(filled.problem.message)
    expect(filled.words.mail!.subject).toContain('Tuesday, 8 December 2026')
    expect(filled.words.outside!.people[0]!.subject).toContain('Montag, 7. Dezember 2026')
  })

  test('nothing of the package, nothing asked; a value that is not there is named with its place', () => {
    expect(words({}, { deadline: '3d' })).toEqual({})
    expect(() => words({ first_count: undefined })).toThrow(/^mail\.texts\.en\.text: /)
  })
})

test('the words of an approval: the page, the files and the kinds that the area has to allow', () => {
  const filled = askedWords({
    asks: publish.approval as NeededApproval, at: atApproval, values: { input: { month: '2026-12', approvals: 41, total: '18200.00', report: 'file-1' }, run }, ...endsAt('2027-01-05T09:00:00Z', publish.approval as NeededApproval), timeZone: 'Europe/Berlin', page: null, from: 'Offers',
  })
  if (!filled.ok) throw new Error(filled.problem.message)
  expect(filled.words.outside).toMatchObject({ kinds: ['amount'], files: ['file-1'], people: [{ email: 'audit@auditor.test', name: 'Audit Office', language: 'de', subject: 'Der Bericht für 2026-12 wartet bis Dienstag, 5. Januar 2027 auf Sie' }] })
  expect(filled.words.outside!.people[0]!.text).toContain('zusammen 18.200,00\u00a0€')
})

describe('the lines with values, and how many have to say yes', () => {
  const asks: Asks = structuredClone(ask)
  Object.assign(asks.mail!.texts.en!, { facts: [{ label: 'Order', value: 'a' }, { label: 'Total', value: 'b' }, { label: 'Pieces', value: 'c' }], button: 'Yes, it fits', no: 'No' })
  Object.assign(asks.mail!, { design: 'customers', allow: ['amount'] })
  Object.assign(asks.outside!, { enough: 'all', yes: { field: 'answer', is: 'yes' }, remind: '2d', end: '5d' })
  Object.assign(asks.outside!.people[0]!, { group: 'Purchasing' })
  /** The checked words of the example stand for the ones of the lines, so that they are checked as everywhere. */
  const of = (change: Record<string, unknown>, value: (index: string) => string) => {
    const filled = askedWords({
      asks, at: (path) => { const line = /\.facts\.(\d)\.value$/.exec(path); return atQuestion(line ? value(line[1]!) : path) },
      values: { input: { number: '4711' }, steps: { offer: { output: { ...offer, ...change } } } as never, run }, ...endsAt('2026-12-30T16:00:00Z', asks), timeZone: 'Europe/Berlin', page: 'Is it all right?', from: 'Offers',
    })
    if (!filled.ok) throw new Error(`${filled.path}: ${filled.problem.message}`)
    return filled.words
  }

  test('stand below the text for people here, and beside the words for those outside, as each of them reads values', () => {
    const { mail, outside } = of({ language: 'en' }, () => 'outside.people.0.email')
    expect(mail!.text).toEndWith('Is that all right for you?\n\nOrder: j.weber@partner.test\nTotal: j.weber@partner.test\nPieces: j.weber@partner.test')
    expect(outside!.people[0]).toMatchObject({ facts: [{ label: 'Order', value: 'j.weber@partner.test' }, { label: 'Total' }, { label: 'Pieces' }], button: 'Yes, it fits', no: 'No', group: 'Purchasing' })
    expect(outside!.people[0]!.text).not.toContain('Order:')
    expect(outside).toMatchObject({ enough: 'all', yes: { field: 'answer', is: 'yes' }, remindMs: 2 * 86_400_000, endMs: 5 * 86_400_000, design: 'customers' })
  })

  test('a line without a value is left out, and one with a value of many lines is one line', () => {
    const { outside } = of({ language: 'en', contact_name: undefined, contact: 'a@partner.test\r\nBcc: b@partner.test' }, (index) => (index === '1' ? 'outside.people.0.name' : 'outside.people.0.email'))
    expect(outside!.people[0]!.facts).toEqual([{ label: 'Order', value: 'a@partner.test Bcc: b@partner.test' }, { label: 'Pieces', value: 'a@partner.test Bcc: b@partner.test' }])
    expect(of({ language: 'en', contact: undefined }, () => 'outside.people.0.email').outside!.people[0]).not.toHaveProperty('facts')
  })

  test('are not there for a language whose words have none, and a package of before says nothing of it all', () => {
    const { outside } = of({}, () => 'outside.people.0.email')
    expect(outside!.people[0]).toMatchObject({ language: 'de' })
    for (const name of ['facts', 'button', 'no']) expect(outside!.people[0]).not.toHaveProperty(name)
    const before = words().outside!
    for (const name of ['enough', 'yes', 'remindMs', 'endMs', 'design']) expect(before).not.toHaveProperty(name)
  })
})

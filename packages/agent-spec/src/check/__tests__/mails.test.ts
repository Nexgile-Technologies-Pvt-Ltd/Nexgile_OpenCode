/** What may stand in an email, and what people outside the company may not decide alone: each code, each way round it, and what is no mistake (FLW-9). */
import { describe, expect, test } from 'bun:test'
import { swap, type Change } from '../examples/index.ts'
import { codes, found } from './helpers.ts'

const OFFER = 'workflows/offer.yaml'
const REPORT = 'workflows/month-report.yaml'
const PUBLISH = 'ontology/actions/publish-report.yaml'
const ofMail = (...changes: [Change, ...Change[]]) => found('offer', ...changes).filter(({ code }) => /^(MAIL|OUTSIDE)_/.test(code)).map(({ code, path, message, fix }) => ({ code, at: path.join('.'), message, fix }))
const atOf = (...changes: [Change, ...Change[]]) => ofMail(...changes).map(({ code, at }) => `${code} ${at}`)
/** Other words in the English email to the customer. */
const says = (text: string) => swap(OFFER, '            Is that all right for you?\n          page: |-\n            We', `            ${text}\n          page: |-\n            We`)
const TEXT = 'steps.1.mail.texts.en.text'
const LANGUAGE = 'approval.outside.people.0.language'

describe('a value in an email', () => {
  test('is named by its kind, with the two ways to go on', () => {
    expect(ofMail(says('It costs ${steps.offer.output.total}, ${steps.offer.output.contact_name}. Call ${steps.offer.output.contact}.'))).toEqual([
      expect.objectContaining({ code: 'MAIL_VALUE', at: TEXT, message: expect.stringContaining('${steps.offer.output.contact_name} is something about a person.'), fix: expect.stringContaining('"allow: [person]"') }),
      expect.objectContaining({ code: 'MAIL_VALUE', at: TEXT, message: expect.stringContaining('${steps.offer.output.contact} is something about a person.') }),
      expect.objectContaining({ code: 'MAIL_VALUE', at: TEXT, message: expect.stringContaining('${steps.offer.output.total} is an amount.'), fix: expect.stringContaining('"allow: [amount]"') }),
    ])
  })
  test('is said once, however often it stands there', () => expect(atOf(says('It costs ${steps.offer.output.total}, so ${steps.offer.output.total}.'))).toEqual([`MAIL_VALUE ${TEXT}`]))
  test('is found inside a function too', () => expect(atOf(says('It costs ${round(decimal(${steps.offer.output.total}), 0)}.')).every((one) => one === `MAIL_VALUE ${TEXT}`)).toBe(true))
  test('of the form of an earlier step is a text, in which a name can stand', () => {
    expect(ofMail(swap(REPORT, 'text: The report names ${steps.report.output.approvals}', 'text: The report ${input.report} names ${steps.report.output.approvals}'))).toMatchObject([{ code: 'MAIL_VALUE', message: expect.stringContaining('${input.report} is a text, and a name can stand in it.') }])
  })
  test('is no mistake on the page, as a day, a count, a choice or the number of the thing', () => {
    expect(atOf(says('${steps.offer.output.first_day} ${steps.offer.output.first_count} ${steps.offer.output.state} ${steps.offer.output.number} ${input.number} ${run.started_on} ${deadline.time}'))).toEqual([])
    expect(atOf(swap(OFFER, 'The price stays ${steps.offer.output.total}. Is', 'The price stays ${steps.offer.output.total}, ${steps.offer.output.contact}. Is'))).toEqual([])
  })
  test('is no mistake where the package names its kind, and one where it names another', () => {
    const allow = (kinds: string) => swap(REPORT, 'allow: [amount]', `allow: [${kinds}]`)
    expect(atOf(allow('amount, text'))).toEqual([])
    expect(atOf(allow('person'))).toEqual(['MAIL_VALUE steps.1.mail.texts.en.text'])
  })
})

describe('somebody outside', () => {
  test('never approves alone what cannot be taken back, and may approve alone what can', () => {
    expect(ofMail(swap(PUBLISH, '  people: 2\n', '  people: 1\n'))).toMatchObject([{ code: 'OUTSIDE_ALONE', at: 'approval.outside', fix: expect.stringContaining('"people: 2"') }])
    expect(atOf(swap(PUBLISH, '  people: 2\n', ''), swap(PUBLISH, 'effect: final ', 'effect: reversible '))).toEqual([])
  })
  test('has an address, fixed or from the case', () => {
    const email = (value: string) => swap(PUBLISH, 'email: audit@auditor.test,', `email: ${value},`)
    for (const wrong of ['audit', 'audit@', '"@auditor.test"', '"audit@auditor test"', '"a@b.test, c@d.test"']) expect(atOf(email(wrong))).toEqual(['OUTSIDE_ADDRESS approval.outside.people.0.email'])
    expect(atOf(email('"audit+${input.month}@auditor.test"'))).toEqual([])
  })
  test('has an email in their language, when anybody can know it', () => {
    const language = (value: string) => swap(PUBLISH, 'language: de', `language: ${value}`)
    expect(atOf(language('en'))).toEqual([])
    expect(ofMail(language('fr'))).toMatchObject([{ code: 'OUTSIDE_LANGUAGE', at: LANGUAGE, fix: expect.stringContaining('Possible are') }])
    // a text of the case can be anything, and then the first language is taken
    expect(atOf(language('"${input.month}"'))).toEqual([])
  })
  test('opens only files that a person gave', () => {
    const files = (value: string) => swap(PUBLISH, 'files: ["${input.report}"]', `files: [${value}]`)
    for (const wrong of ['"${input.month}"', '"report.pdf"', '"see ${input.report}"', '"${input.approvals}"']) expect(atOf(files(wrong))).toEqual(['OUTSIDE_NO_FILE approval.outside.files.0'])
    expect(atOf(files('"${input.report}", "${input.month}"'))).toEqual(['OUTSIDE_NO_FILE approval.outside.files.1'])
  })
  test('gets no email that nobody has written', () => {
    expect(codes('offer', swap(OFFER, '    outside:\n      people:\n', '    outside:\n      people: []\n      peoples:\n')).length).toBeGreaterThan(0)
    const without = swap(REPORT, '    mail:\n', '    outside: { people: [{ email: a@b.test }] }\n    mails:\n')
    expect(codes('offer', without).some((one) => one.includes('outside'))).toBe(true)
  })
})

describe('a file in what somebody outside reads', () => {
  const page = (words: string) => swap(PUBLISH, 'page: This is the report of ${input.month}, with', `page: ${words} with`)
  const noFiles = swap(PUBLISH, '    files: ["${input.report}"]\n', '')
  test('has to be one that they get, else they read its number', () => {
    expect(ofMail(page('The report is ${input.report}, twice ${input.report},'), noFiles)).toEqual([
      expect.objectContaining({ code: 'OUTSIDE_FILE_UNSEEN', at: 'approval.mail.texts.en.page', message: expect.stringContaining('${input.report} is a file that they do not get.'), fix: expect.stringContaining('Write "${input.report}" into "outside.files"') }),
    ])
    expect(atOf(page('The report is ${input.report},'))).toEqual([])
    // the words of the page name no file
    expect(atOf(noFiles)).toEqual([])
  })
  // the report of the month as a file, and a question about it to the auditor
  const OUTSIDE = '    outside:\n      people:\n        - { email: audit@auditor.test }\n'
  const asks = (...rest: string[]) => found('supplier-claims', swap('workflows/claim-delivery.yaml', '        deadline: 2d\n', `        deadline: 2d\n${rest.join('').replace(/^/gm, '    ').trimEnd()}\n`)).filter(({ code }) => code === 'OUTSIDE_FILE_UNSEEN').map(({ path, message }) => `${path.at(-1)} ${/\$\{[^}]+\}/.exec(message)![0]}`)
  test('counts for the question where the page has no words of its own', () => {
    const mail = (more: string) => `    mail:\n      texts:\n        en: { subject: A letter, text: Please look at it.${more} }\n`
    expect(asks()).toEqual([])
    expect(asks(mail(''), OUTSIDE)).toEqual(['question ${steps.letter.output.file}', 'question ${steps.table.output.file}'])
    expect(asks(mail(''), OUTSIDE, '      files: ["${steps.letter.output.file}"]\n')).toEqual(['question ${steps.table.output.file}'])
    expect(asks(mail(', page: Is the letter right?'), OUTSIDE)).toEqual([])
  })
})

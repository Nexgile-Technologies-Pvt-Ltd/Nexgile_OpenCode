import { expect, test } from 'bun:test'
import type { AnswerProblemCode, InboxRefusal } from '@nexgile/agent-runtime/people'
import { LANGUAGES, LOCALES, textsOf } from '../../i18n/all.ts'
import { NO_NAMES } from '../../runs/types.ts'
import { askerOf } from '../asker.ts'
import { roleName } from '../../ui/role-name.ts'
import { limitWords, problemText, refusedText } from '../words.ts'

const en = textsOf('en')
const de = textsOf('de')
const plain = (text: string): string => text.replace(/\u00a0/g, ' ')
const NAMES = { ...NO_NAMES, tools: { 'action:book-refund': 'Book a refund' }, rules: { 'who-approves': { title: 'Who approves', notes: {} } } }
const LIMIT = { name: 'refunds/book-refund/0/agent:refunder', per: 'day', max: '5000.00', takes: '800.00', left: '5000', currency: 'EUR', until: null }

test('every reason of the Runtime for a no has a sentence of its own in each language', () => {
  const refusals: Record<InboxRefusal, true> = { came_again: true, no_later: true, not_said: true, time_wrong: true, time_over: true, time_too_late: true, not_found: true, not_here: true, not_asked: true, not_yet: true, own: true, wanted: true, kept_out: true, reason_missing: true, question_missing: true, too_long: true, bad_character: true, wanted_with_yes: true, wanted_unusable: true, said_before: true, too_many_questions: true, no_stand_in: true, answer_refused: true, content_refused: true, unknown_field: true, unknown_group: true, file_empty: true, file_too_large: true, file_kind: true, file_name: true, file_refused: true, file_not_looked_at: true, changed: true, used_before: true, said_no: true, nobody_answered: true, withdrawn: true, stopped: true }
  const fields: Record<AnswerProblemCode, true> = { unknown_field: true, missing: true, wrong_kind: true, not_an_option: true, not_possible: true, too_small: true, too_large: true, too_short: true, too_long: true, wrong_digit: true, bad_character: true, file_unknown: true, not_taken: true }
  for (const language of LANGUAGES) {
    for (const code of [...Object.keys(refusals), 'said_yes']) expect(problemText(textsOf(language), code)).toMatch(/[.]$/)
    for (const code of Object.keys(fields)) expect([language, code, Object.hasOwn(LOCALES[language], `inbox.field.${code}`)]).toEqual([language, code, true])
  }
})

test('of a text that was not taken, the words of the area stand in place of ours, and of a stop who made it', () => {
  const texts = textsOf('en')
  expect(refusedText(texts, { code: 'content_refused', message: 'This was not kept.', say: 'Please call us: 0800\u202E 123.' })).toBe('Please call us: 0800[U+202E] 123.')
  expect(refusedText(texts, { code: 'content_refused', message: 'This was not kept.' })).toBe(problemText(texts, 'content_refused'))
  expect(refusedText(texts, { code: 'stopped', message: 'Ada has stopped it.' })).toBe(`${problemText(texts, 'stopped')} Ada has stopped it.`)
  expect(refusedText(texts, null)).toBe(problemText(texts, 'answer_refused'))
})

test('a limit says what is left before and after, and that it is not enough', () => {
  const words = (more: Partial<Record<keyof typeof LIMIT, string | null>>) => Object.fromEntries(Object.entries(limitWords(en, { ...LIMIT, ...more } as typeof LIMIT)).map(([name, value]) => [name, typeof value === 'string' ? plain(value) : value]))
  expect(words({})).toEqual({ limit: 'At most EUR 5,000.00 a day, for this agent', left: 'EUR 5,000.00', after: 'EUR 4,200.00', isShort: false })
  expect(words({ left: '799.99' })).toMatchObject({ left: 'EUR 799.99', isShort: true })
  expect(words({ left: '800.00' })).toMatchObject({ after: 'EUR 0.00', isShort: false })
  expect(words({ name: 'refunds/book-refund/1/area:finance', per: 'case', max: '10', takes: '1', left: '1', currency: null })).toEqual({ limit: 'At most 10 times for each case, for the whole area', left: '1 time', after: '0 times', isShort: false })
  for (const per of ['hour', 'day', 'week', 'month', 'case']) for (const texts of [en, de]) expect(limitWords(texts, { ...LIMIT, per }).limit).not.toBe('')
})

test('who asks for a person: the action, a rule, a check of the Runtime, or that it was taken back before', () => {
  expect(askerOf(en, 'action:book-refund', NAMES)).toBe('The action “Book a refund” asks for a person.')
  expect(askerOf(en, 'rule:who-approves', NAMES)).toBe('The rule “Who approves” asks for a person.')
  expect(askerOf(en, 'action:gone', NAMES)).toBe('The action “gone” asks for a person.')
  expect(askerOf(en, 'computer:fetch', NAMES)).toBe('An agent on a computer never sends, buys, deletes or accepts anything by itself.')
  expect(askerOf(en, 'content-check', NAMES)).toStartWith('The check of the content')
  expect(askerOf(en, 'documents-check', NAMES)).toStartWith('This rests on documents')
  expect(askerOf(en, 'taken-back-check', NAMES)).toStartWith('A person has to say')
  expect(askerOf(en, 'address-check', NAMES)).toBe('An address in this request stands in nothing that the agent has read, so a person looks whether it is right.')
  expect([askerOf(en, 'died-check', NAMES), askerOf(de, 'died-check', NAMES)]).toEqual([expect.stringMatching(/^Somebody has died, as a letter behind this or one of your systems says\./), expect.stringMatching(/verstorben/)])
  expect(askerOf(en, 'phone-check', NAMES)).toStartWith('A telephone number in this request costs more than an ordinary call')
  expect([askerOf(en, 'said-no', NAMES), askerOf(de, 'said-no', NAMES)]).toEqual(['Somebody whom this is about has said no to what agents do with them.', 'Jemand, um den es hier geht, hat Nein dazu gesagt, was Agenten mit ihm tun.'])
  expect(askerOf(en, 'answered-check', NAMES)).toStartWith('Somebody else has answered the customer already')
  expect([askerOf(en, 'one-of-several-check', NAMES), askerOf(de, 'one-of-several-check', NAMES)]).toEqual(['Several records fit what was said, and this names one of them. So a person decides which one is meant.', 'Mehrere Datensätze passen zu dem, was gesagt wurde, und diese Anfrage nennt einen davon. Deshalb entscheidet ein Mensch, welcher gemeint ist.'])
  expect([askerOf(en, 'many-messages', NAMES), askerOf(de, 'many-messages', NAMES)]).toEqual(['Somebody who gets this has had many messages from agents within 24 hours.', 'Jemand, der das bekommt, hat in 24 Stunden schon viele Nachrichten von Agenten bekommen.'])
  expect([askerOf(en, 'came-back', NAMES), askerOf(de, 'came-back', NAMES)]).toEqual(['A mail to somebody who gets this came back: there is no such address.', 'Eine E-Mail an eine Person, die das bekommt, kam zurück: Diese Adresse gibt es nicht.'])
  expect([askerOf(en, 'system-check', NAMES), askerOf(de, 'system-check', NAMES)]).toEqual(['Before this change, a person always says yes first.', 'Vor dieser Änderung sagt immer zuerst ein Mensch Ja.'])
  expect(askerOf(de, 'taken-back-check', NAMES)).toStartWith('Ein Mensch muss')
  expect([askerOf(en, 'reads-alike-check', NAMES), askerOf(de, 'reads-alike-check', NAMES)]).toEqual([expect.stringContaining('its number reads like one that was done already'), expect.stringContaining('Nummer')])
})

test('a role of the Runtime has its name, and one of a package is read as words', () => {
  expect([roleName(en, 'approver'), roleName(de, 'role:auditor'), roleName(en, 'finance-lead'), roleName(en, 'constructor')]).toEqual(['“Approver”', '„Prüfung“', '“finance lead”', '“constructor”'])
})

test('one person who is asked in place of a role is no number (#2104)', () => {
  const role = 'person:01a2c148-6956-7626-8272-efe6521528eb'
  expect(en.t('inbox.decide.standIn', { role: roleName(en, role) })).toBe('You stand in for the person who was asked.')
  expect(de.t('inbox.decide.standIn', { role: roleName(de, role) })).toBe('Sie vertreten die gefragte Person.')
})

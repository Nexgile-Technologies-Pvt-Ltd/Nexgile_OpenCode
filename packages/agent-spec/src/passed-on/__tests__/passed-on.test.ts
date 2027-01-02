import { expect, test } from 'bun:test'
import { asWritten, writerOf } from '../../no-reply/index.ts'
import { greetsWriter, handsIn, holdsPassedOn, passedOn, passersIn } from '../index.ts'

const LETTER = 'Dear Eddie,\n\nI cancel my contract K-4711 as of 31 December.\n\nAnna Miller'
const mail = (text: string, more: Record<string, unknown> = {}) => ({ id: 'm-1', from: 'eddie@acme.test', fromName: 'Eddie Editor', to: ['service@acme.test'], subject: 'Fwd: My contract', sentAt: '2026-12-02T08:10:00Z', text, ...more })
const ANNA = { by: 'eddie@acme.test', byName: 'Eddie Editor', note: 'Can you take care of this?', from: 'anna@hill.test', name: 'Anna Miller', days: ['2026-11-30'], subject: 'My contract', text: LETTER }

// as the programs write it: https://support.google.com/mail, Outlook for Windows and on the web, Apple Mail, Thunderbird, Notes
test.each<[string, string, string]>([
  ['Gmail', 'Fwd: My contract', `---------- Forwarded message ---------\nFrom: Anna Miller <anna@hill.test>\nDate: Mon, 30 Nov 2026 at 23:50\nSubject: My contract\nTo: Eddie Editor <eddie@acme.test>\n\n\n${LETTER}`],
  ['Gmail in German', 'Fwd: Mein Vertrag', `---------- Weitergeleitete Nachricht ---------\nVon: Anna Miller <anna@hill.test>\nDate: Mo., 30. Nov. 2026 um 23:50 Uhr\nSubject: Mein Vertrag\nTo: Eddie Editor <eddie@acme.test>\n\n\n${LETTER}`],
  ['Outlook', 'FW: My contract', `________________________________\nFrom: Anna Miller <anna@hill.test>\nSent: Monday, November 30, 2026 11:50 PM\nTo: Eddie Editor <eddie@acme.test>\nSubject: My contract\n\n${LETTER}`],
  ['Outlook in German', 'WG: Mein Vertrag', `Von: Anna Miller <anna@hill.test>\nGesendet: Montag, 30. November 2026 23:50\nAn: Eddie Editor <eddie@acme.test>\nBetreff: Mein Vertrag\n\n${LETTER}`],
  ['Outlook in French', 'TR: Mon contrat', `De : Anna Miller <anna@hill.test>\nEnvoyé : lundi 30 novembre 2026 23:50\nÀ : Eddie Editor <eddie@acme.test>\nObjet : Mon contrat\n\n${LETTER}`],
  ['Outlook in Spanish', 'RV: Mi contrato', `De: Anna Miller <anna@hill.test>\nEnviado: lunes, 30 de noviembre de 2026 23:50\nPara: Eddie Editor <eddie@acme.test>\nAsunto: Mi contrato\n\n${LETTER}`],
  ['Outlook in Italian', 'I: Il mio contratto', `Da: Anna Miller <anna@hill.test>\nInviato: lunedì 30 novembre 2026 23:50\nA: Eddie Editor <eddie@acme.test>\nOggetto: Il mio contratto\n\n${LETTER}`],
  ['Outlook in Dutch', 'FW: Mijn contract', `Van: Anna Miller <anna@hill.test>\nVerzonden: maandag 30 november 2026 23:50\nAan: Eddie Editor <eddie@acme.test>\nOnderwerp: Mijn contract\n\n${LETTER}`],
  ['Outlook in Portuguese', 'ENC: O meu contrato', `De: Anna Miller <anna@hill.test>\nEnviado: segunda-feira, 30 de novembro de 2026 23:50\nPara: Eddie Editor <eddie@acme.test>\nAssunto: O meu contrato\n\n${LETTER}`],
  ['Outlook in Polish', 'PD: Moja umowa', `Od: Anna Miller <anna@hill.test>\nWysłano: poniedziałek, 30 listopada 2026 23:50\nDo: Eddie Editor <eddie@acme.test>\nTemat: Moja umowa\n\n${LETTER}`],
  ['Apple', 'Fwd: My contract', `Begin forwarded message:\n\n${`From: Anna Miller <anna@hill.test>\nSubject: My contract\nDate: 30 November 2026 at 23:50:11 GMT+1\nTo: Eddie Editor <eddie@acme.test>\n\n${LETTER}`.replace(/^/gmu, '> ')}`],
  ['Thunderbird', 'Fwd: My contract', `-------- Forwarded Message --------\nSubject: \tMy contract\nDate: \tMon, 30 Nov 2026 23:50:11 +0100\nFrom: \tAnna Miller <anna@hill.test>\nTo: \teddie@acme.test\n\n\n\n${LETTER}`],
  ['an old Outlook, with the address in square brackets', 'FW: My contract', `-----Original Message-----\nFrom: Anna Miller [mailto:anna@hill.test]\nSent: 30 November 2026 23:50\nTo: Eddie Editor\nSubject: My contract\n\n${LETTER}`],
  ['a name that is turned around', 'WG: Mein Vertrag', `Von: Miller, Anna <Anna@Hill.test>\nGesendet: Montag, 30. November 2026 23:50\nAn: Editor, Eddie <eddie@acme.test>\nBetreff: Mein Vertrag\n\n${LETTER}`],
])('a colleague passes the letter of a customer on: %s', (_, subject, below) => {
  const anna = { ...ANNA, subject: subject.replace(/^\p{L}+ ?: /u, '') }
  expect(passedOn(mail(`Can you take care of this?\n\n${below}`, { subject }))).toEqual(anna)
  expect(passedOn(mail(below, { subject }))).toEqual({ ...anna, note: '' })
})

const BELOW = `---------- Forwarded message ---------\nFrom: Anna Miller <anna@hill.test>\nDate: Mon, 30 Nov 2026 at 23:50\nSubject: My contract\nTo: Eddie Editor <eddie@acme.test>\n\n${LETTER}`
test('from one colleague to the next, and then to us: the first one from outside has written it', () => {
  const twice = `---------- Forwarded message ---------\nFrom: Olivia Owner <olivia@acme.test>\nDate: Tue, 1 Dec 2026 at 09:00\nSubject: Fwd: My contract\nTo: Eddie Editor <eddie@acme.test>\n\nEddie, who does this?\n\n${BELOW}`
  expect(passedOn(mail(`Can you take care of this?\n\n${twice}`))).toEqual({ ...ANNA, note: 'Can you take care of this?\n\nEddie, who does this?' })
})

test('her own older mails below her letter are no part of it', () => {
  expect(passedOn(mail(`${BELOW}\n\nOn Fri, 27 Nov 2026 at 10:00, Eddie Editor <eddie@acme.test> wrote:\n> Shall we send you a lamp?`))).toMatchObject({ note: '', days: ['2026-11-30'], text: LETTER })
})

test('a day that can be read in two ways is two days, and one that nobody can read is none', () => {
  const on = (at: string) => passedOn(mail(BELOW.replace('Mon, 30 Nov 2026 at 23:50', at)))?.days
  expect([on('03/04/2026 10:12'), on('30/11/2026 10:12'), on('5 minutes ago, at 10:12')]).toEqual([['2026-04-03', '2026-03-04'], ['2026-11-30'], []])
})

test('what is none: an answer, a letter of a colleague, and what a customer passes on', () => {
  for (const [why, one] of Object.entries({
    answer: mail(`I have answered her.\n\n${BELOW.replace('---------- Forwarded message ---------\n', '')}`, { subject: 'Re: My contract' }),
    'of a colleague': mail(BELOW.replace('anna@hill.test', 'olivia@acme.test')),
    'of a customer': mail(BELOW, { from: 'ben@lake.test' }),
    'of a customer, with a colleague of theirs in the copy': mail(BELOW, { from: 'ben@lake.test', to: ['service@acme.test', 'lea@lake.test'] }),
    'nobody says to whom it went': mail(BELOW, { to: undefined }),
    'to themselves alone': mail(BELOW, { to: ['eddie@acme.test'] }),
    'an ordinary mail': mail('Hello, can you call Anna Miller (anna@hill.test)?', { subject: 'Anna' }),
    'no address in the head': mail(BELOW.replace(' <anna@hill.test>', '')),
    'two senders': mail(BELOW, { from: ['eddie@acme.test', 'olivia@acme.test'] }),
    'no mail': 'From: Anna',
  })) expect([why, passedOn(one)]).toEqual([why, null])
})

test('whoever knows the people of the company says who belongs to it, also with the address of a daughter company or at a public provider', () => {
  const ours = new Set(['eddie@acme.test', 'eddie@gmail.com'])
  for (const from of ours) expect(passedOn(mail(BELOW, { from, to: undefined }), (one) => ours.has(one))).toMatchObject({ by: from, from: 'anna@hill.test' })
  // two people at a public provider are not of one company
  expect(passedOn(mail(BELOW, { from: 'eddie@gmail.com', to: ['service@gmail.com'] }))).toBeNull()
  expect(passedOn(mail(BELOW), (one) => one === 'anna@hill.test')).toBeNull()
})

test('a text without an end is over in a moment', () => {
  for (const text of ['From: a@b.test\nDate: 1\n'.repeat(2_000), `---------- Forwarded message ---------\n${'From: '.repeat(4_000)}`, BELOW.repeat(60), ' '.repeat(50_000), '> '.repeat(20_000)]) {
    const began = performance.now()
    passedOn(mail(text))
    expect(performance.now() - began).toBeLessThan(1_000)
  }
})

test('each of them says something', () => {
  expect(handsIn(`Can you take care of this?\n\n${BELOW}`)).toEqual(['Can you take care of this?', LETTER])
  expect([handsIn(BELOW), handsIn(LETTER), handsIn('')]).toEqual([[LETTER], [LETTER], ['']])
})

test('it counts as her letter', () => {
  const one = mail(`Can you take care of this?\n\n${BELOW}`, { sender: 'proven', isAutomatic: false, older: [] })
  expect(asWritten(one)).toEqual({ ...one, from: 'anna@hill.test', fromName: 'Anna Miller', text: LETTER })
  expect(asWritten({ mails: [one, { from: 'ben@lake.test', text: 'Hi' }] }).mails.map(({ from }) => from)).toEqual(['anna@hill.test', 'ben@lake.test'])
  expect(asWritten(one, { isWhole: true })).toMatchObject({ from: 'anna@hill.test', text: one.text })
  expect(asWritten(one, { isWhole: 'noted' })).toMatchObject({ from: 'anna@hill.test', subject: one.subject, text: one.text })
  expect(asWritten({ ...one, text: BELOW }, { isWhole: 'noted' })).toMatchObject({ from: 'anna@hill.test', subject: 'My contract', text: LETTER })
  expect(writerOf(one)).toBe('anna@hill.test')
  // where nobody says to whom it went, somebody has to know the people of the company
  const input = { from: 'eddie@acme.test', text: BELOW }
  expect(asWritten(input)).toBe(input)
  expect(asWritten(input, { isOurs: (address) => address.endsWith('@acme.test') }).from).toBe('anna@hill.test')
  expect([{ mails: [input] }, { from: '[email 1 kfzqt]', text: BELOW }, { from: 'eddie@acme.test', text: 'Hi' }, 'x', null].map((value) => holdsPassedOn(value))).toEqual([true, true, false, false, false])
  expect([passersIn({ mail: input }), passersIn({ mail: { from: 'eddie@acme.test', text: 'Hi' } }), passersIn([input, { ...input, from: 'olivia@acme.test' }])]).toEqual([['eddie@acme.test'], [], ['eddie@acme.test', 'olivia@acme.test']])
})

test('a mail of which nobody has given on the subject: it is passed on to a colleague, and an answer to its writer is none', () => {
  const text = 'Please answer.\n\nFrom: Anna Miller <anna@hill.test>\nSent: Monday, 30 November 2026 09:12\nTo: eddie@acme.test\nSubject: My lamp\n\nIt is broken.'
  const from = 'eddie@acme.test'
  expect(passedOn({ from, to: ['service@acme.test'], text })).toMatchObject({ from: 'anna@hill.test', days: ['2026-11-30'], note: 'Please answer.' })
  expect([passedOn({ from, to: ['service@acme.test'], subject: 'RE: My lamp', text }), passedOn({ from, to: ['anna@hill.test', 'service@acme.test'], text }), passedOn({ from, text }, () => true)]).toEqual([null, null, null])
})

const WRITER = { address: 'anna@hill.test', name: 'Anna Miller' }
const EDDIE = { address: 'eddie@acme.test', name: 'Eddie Editor' }
test.each([
  'Dear Anna Miller,\n\nwe have cancelled your contract.', 'Dear Ms Miller, we have cancelled your contract.', 'Hi Anna!', 'Sehr geehrte Frau Miller,\nIhr Vertrag endet.', 'Chère Madame Miller,', 'Estimada Anna:', 'Gentile Signora Miller,',
  'Beste Anna,', 'Prezada Anna,', 'Szanowna Pani Anno,', 'Subject: Your contract\n\nDear Anna,', '<p>Dear Anna,</p><p>your contract ends.</p>', 'Sehr geehrte Damen und Herren,', 'Dear Sir or Madam,', 'Dear customer,\n\nyour contract ends.',
  'Madame, Monsieur,', 'Estimado cliente:', 'Geachte heer of mevrouw,', 'Szanowni Państwo,', 'Liebe Kundin, lieber Kunde,',
])('a letter that is meant for the writer: %j', (text) => {
  expect(greetsWriter(text, WRITER, EDDIE)).toBeTrue()
})
test.each([
  'Hi Eddie,\n\nI have cancelled the contract of Anna Miller.', 'Hello Eddie, shall I write to Anna?', 'Hello,\n\nAnna Miller has no contract with this number.', 'Hallo Herr Editor, der Vertrag von Frau Miller ist gekündigt.', 'The contract of Anna Miller ends on 31 December.',
  '', 'Dear colleague,', 'Dear Eddie and Anna,', 'Dear Eddie,\n\nthis is what I would write:\n\nDear Anna Miller,',
  'Here is a draft for her:\n\nDear Anna Miller,\n\nwe have cancelled your contract.',
])('an answer to the colleague: %j', (text) => {
  expect(greetsWriter(text, WRITER, EDDIE)).toBeFalse()
})
test('without a name the address says it, and two people who are called the same are told apart by the other name', () => {
  expect([greetsWriter('Dear Anna,', { address: 'anna.miller@hill.test', name: null }, EDDIE), greetsWriter('Dear Ms Miller,', { address: 'a.miller@hill.test', name: null }, { ...EDDIE, name: null }), greetsWriter('Hi Eddie,', WRITER, { ...EDDIE, name: null })]).toEqual([true, true, false])
  const other = { address: 'anna@acme.test', name: 'Anna Editor' }
  expect([greetsWriter('Dear Anna,', WRITER, other), greetsWriter('Dear Ms Miller,', WRITER, other), greetsWriter('Dear Ms Editor,', WRITER, other)]).toEqual([false, true, false])
})

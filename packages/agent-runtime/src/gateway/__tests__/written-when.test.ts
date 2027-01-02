import { expect, test } from 'bun:test'
import type { Json } from '../../contracts/index.ts'
import { datedIn, datedText, dayOf } from '../written-when.ts'

const BERLIN = 'Europe/Berlin'
const COME = 'Please come tomorrow.'
const CAME = { writtenOn: '2027-01-04' }
/** The day that holds for each text, by its first word. */
const days = (value: Json) => datedIn(value, CAME, BERLIN).flatMap(({ text, writtenOn }) => (text.includes(' ') ? [[text.split(' ')[0], writtenOn]] : []))

test('a moment is the day that it is there, and shortly after midnight people still say "tomorrow" of the day that has begun', () => {
  expect(dayOf(new Date('2027-01-01T15:40:00Z'), BERLIN)).toEqual({ writtenOn: '2027-01-01' })
  expect(dayOf(new Date('2027-01-01T23:30:00Z'), BERLIN)).toEqual({ writtenOn: '2027-01-02', isNight: true })
  expect(dayOf(new Date('2027-01-01T23:30:00Z'), 'America/New_York')).toEqual({ writtenOn: '2027-01-01' })
  expect(dayOf(new Date('2027-01-02T03:00:00Z'), BERLIN)).toEqual({ writtenOn: '2027-01-02' })
})

test.each([
  ['the time beside it', { sentAt: '2027-01-01T15:40:00Z' }, '2027-01-01'],
  ['a time of the night in UTC, as the day over there', { sent_at: '2027-01-01T23:30:00Z' }, '2027-01-02'],
  ['a time with its own zone', { receivedDateTime: '2027-01-01T23:30:00-05:00' }, '2027-01-02'],
  ['a time without one, as the place says it', { created: '2027-01-01 23:30' }, '2027-01-01'],
  ['a day', { date: '2027-01-01' }, '2027-01-01'],
  ['the time of a mail', { date: 'Fri, 1 Jan 2027 16:40:00 +0100' }, '2027-01-01'],
  ['when it was sent counts more than when it was filed', { created_at: '2027-01-03T10:00:00Z', sent_at: '2027-01-01T10:00:00Z' }, '2027-01-01'],
  ['when it is due says nothing, and neither does when it was changed', { dueDate: '2027-01-09', updatedAt: '2027-01-03T10:00:00Z', plannedOn: '2027-01-08' }, '2027-01-04'],
  ['words, a number and something very long in the place of a time', { date: 'some day', at: 7, sentAt: `2027-01-01T15:40:00Z${' '.repeat(50)}` }, '2027-01-04'],
  ['a day that is none', { date: '2027-13-77T99:99:00Z' }, '2027-01-04'],
])('a text has the day of %s', (_, beside, day) => {
  const all = datedIn({ text: COME, ...beside } as Json, CAME, BERLIN)
  expect(all.find(({ text }) => text === COME)!.writtenOn).toBe(day)
})

test('each message of a conversation has its own, and what is around it holds for those that say none', () => {
  expect(days({ subject: 'Lamp R-1', createdAt: '2026-12-30T10:00:00Z', comments: [{ body: 'First tomorrow', created_at: '2026-12-31T10:00:00Z' }, { body: 'Second tomorrow' }, { body: 'Third tomorrow', by: { name: 'Kim Example' }, created_at: '2027-01-02T10:00:00Z' }] }))
    .toEqual([['Lamp', '2026-12-30'], ['First', '2026-12-31'], ['Second', '2026-12-30'], ['Third', '2027-01-02'], ['Kim', '2027-01-02']])
})

test('the head of an older mail says when it is from, and without one nobody knows', () => {
  const older = (head: string | null) => ({ text: 'New one', quoted: [{ head, text: COME }] }) as Json
  const ofOlder = (head: string | null) => datedIn(older(head), CAME, BERLIN).find(({ text }) => text === COME)!.writtenOn
  expect(ofOlder('Von: Kim\nGesendet: Freitag, 1. Januar 2027 16:40\nAn: Service')).toBe('2027-01-01')
  expect(ofOlder('On Fri, Jan 1, 2027 at 4:40 PM Kim <kim@example.test> wrote:')).toBe('2027-01-01')
  expect(ofOlder('Kim wrote:')).toBeNull()
  expect(ofOlder(null)).toBeNull()
})

test('the day above a letter counts more than when it came', () => {
  expect(datedText(`Hamburg, 1 January 2027\n\n${COME}`, CAME).writtenOn).toBe('2027-01-01')
  expect(datedText(COME, CAME)).toEqual({ text: COME, writtenOn: '2027-01-04' })
  expect(datedText(COME, { writtenOn: '2027-01-04', isNight: true })).toEqual({ text: COME, writtenOn: '2027-01-04', isNight: true })
})

test('a day by itself was said, and several of one kind are an offer', () => {
  const told = (value: Json) => datedIn(value, CAME, BERLIN).map(({ text }) => text)
  expect(told({ day: '2027-01-05', free: ['2027-01-05', '2027-01-06'], parts: [{ on: '2027-01-07' }, { on: '2027-01-08' }] })).toEqual(['2027-01-05'])
  expect(told([{ from: '2027-01-05T10:00:00Z' }, { from: '2027-01-05T12:00:00Z' }])).toEqual(['2027-01-05'])
  expect(told({ id: 'R-1', count: 3, is: true, none: null })).toEqual([])
  expect(datedIn(undefined, CAME, BERLIN)).toEqual([])
})

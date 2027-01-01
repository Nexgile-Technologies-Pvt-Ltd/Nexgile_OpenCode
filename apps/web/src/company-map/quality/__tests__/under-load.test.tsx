/** What the card "Under load" says (PRV-4), as somebody reads it. */
import { expect, test } from 'bun:test'
import type { MapUnderLoad } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { loadLines } from '../UnderLoad'

setupI18n()
const { t } = i18n
const none: MapUnderLoad = { days: 30, most: null, away: null, stopped: 0, largest: null }
const read = (of: Partial<MapUnderLoad>) => loadLines({ ...none, ...of }).map(({ label, text }) => `${t(label.key, label.with)}: ${t(text.key, text.with)}`.replace(/\s/g, ' '))

test('what went well, in numbers for people', () => {
  expect(read({
    most: { people: 50, answers: 240, at: '2027-01-04T08:00:00.000Z', ms: 2_900 }, away: { questions: 1_200, ms: 5_000 }, stopped: 3, largest: { rows: 5_000_000, ms: 500, memoryBytes: 262_144_000 },
  })).toEqual([
    '50 people at once: 95 of 100 answers within 2.9 sec',
    'A source did not answer: 1,200 questions, refused within 5 sec, and each said which source',
    'Stopped in the middle: 3 questions, and no half answer',
    'The most rows put together: 5,000,000 rows, 0.5 sec, 250.0 MB',
  ])
})
test('one of each, and what never happened', () => {
  expect(read({ most: { people: 1, answers: 1, at: '2027-01-04T08:00:00.000Z', ms: 12 }, away: { questions: 1, ms: 61_000 }, stopped: 1, largest: { rows: 1, ms: 0, memoryBytes: 0 } })).toEqual([
    '1 person at once: 95 of 100 answers within 0.1 sec', 'A source did not answer: 1 question, refused within 61 sec, and it said which source',
    'Stopped in the middle: 1 question, and no half answer', 'The most rows put together: 1 row, 0.1 sec, 0 bytes',
  ])
  expect(read({})).toEqual(['A source did not answer: never', 'Stopped in the middle: never'])
})

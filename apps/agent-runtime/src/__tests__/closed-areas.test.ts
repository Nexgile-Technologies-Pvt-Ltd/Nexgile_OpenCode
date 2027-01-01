import { expect, test } from 'bun:test'
import { daysOfClosed, daysToNote } from '../closed-areas.ts'

const conversations = (messageDays: number | null, summaryDays: number | null) => ({ messageDays, summaryDays }) as Parameters<typeof daysToNote>[0]['conversations']
const row = (id: string, settings: Parameters<typeof daysOfClosed>[0][number]['settings'], isClosed = true) => ({ id, name: id, timeZone: 'Asia/Tokyo', settings, createdAt: new Date(0), closedAt: isClosed ? new Date(1) : null })

test('the days of an area stand beside it, and only those that it has', () => {
  expect(daysToNote({ recordDays: 400, conversations: conversations(30, 60) })).toEqual({ recordDays: 400, messageDays: 30, summaryDays: 60 })
  expect(daysToNote({ recordDays: null, conversations: conversations(null, null) })).toEqual({})
  expect(daysToNote({ recordDays: null, conversations: conversations(30, null) })).toEqual({ messageDays: 30 })
})

test('they hold on when it is closed. What nobody has noted holds nothing', () => {
  const days = daysOfClosed([row('sales', { recordDays: 400, messageDays: 30, observationDays: 90 }), row('old', {}), row('broken', { recordDays: '400' }), row('finance', { recordDays: 10 }, false)])
  expect([...days]).toEqual([
    ['sales', { recordDays: 400, messageDays: 30, summaryDays: null }], ['old', { recordDays: null, messageDays: null, summaryDays: null }], ['broken', { recordDays: null, messageDays: null, summaryDays: null }],
  ])
})

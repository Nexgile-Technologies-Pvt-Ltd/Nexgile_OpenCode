/** Calendly against its made-up copy: free times that are still to come, links that are good once, and dates that are canceled once (CNX-6, #2014). */
import { describe, expect, test } from 'bun:test'
import { calendlyToken } from '../../../../../../../infra/dev/fake-apps.ts'
import { madeUpWorld, MINUTE } from './world.ts'

const DAY = 24 * 60 * MINUTE

describe('Calendly', () => {
  const world = madeUpWorld({ app: 'calendly', service: 'calendly', secretOf: calendlyToken, person: 'mia' })
  const { read, done, notDone, notRead, later, state } = world
  const [type, date] = [(name: string) => state().kinds.find((one: any) => one.name === name).uri as string, (kind: string) => state().dates.find((one: any) => one.kind === kind)]
  const cancel = (reason?: string) => ['cancel-date', { date: date('First talk').uri, ...(reason !== undefined && { reason }) }] as const

  test('the kinds of dates of the account, and those of the company', async () => {
    expect((await read('list-date-types', {})).map((one: any) => [one.title, one.minutes, one.isHidden])).toEqual([['First talk', 30, false], ['Repair at your place', 60, false], [null, 45, true]])
    expect(await read('list-date-types', { ofEverybody: true })).toHaveLength(4)
  })
  test('free times begin after now, whatever is asked for', async () => {
    const free = await read('find-free-times', { type: type('First talk') })
    expect([free.length > 20, free[0].at]).toEqual([true, '2027-03-31T10:00:00Z'])
    expect(await read('find-free-times', { type: type('First talk'), from: '2020-01-01T00:00:00Z', until: '2027-04-01T12:00:00+02:00' })).toHaveLength(7)
    expect(await read('find-free-times', { type: type('First talk'), from: '2027-04-03T00:00:00Z', until: '2027-04-05T00:00:00Z' })).toHaveLength(0)
    await notRead('find-free-times', { type: type('First talk'), until: '2027-03-30T00:00:00Z' }, /over/)
    await notRead('find-free-times', { type: type('First talk'), until: '2027-06-30T00:00:00Z' }, /31 days/)
    await notRead('find-free-times', { type: 'https://elsewhere.test/event_types/AAAA' }, /address that Calendly gives/)
    await notRead('find-free-times', { type: type('Delivery') }, /./, 'not_found')
  })
  test('a link for one date, and a second try does no harm', async () => {
    const { link } = await done('make-link', { type: type('First talk') })
    await world.apps.do('calendly', 'book', { link, guest: 'otto', starts: '2027-04-02T13:00:00Z' })
    expect((await read('list-dates', { mail: 'otto@northwind.test' })).at(-1)).toMatchObject({ title: 'First talk', begins: expect.stringContaining('2027-04-02T13:00:00'), state: 'booked' })
    await notDone('make-link', { type: 'First talk' }, /address that Calendly gives/)
  })
  test('the dates, in their order, with a filter, and their guests', async () => {
    expect((await read('list-dates', {})).map((one: any) => [one.title, one.guests, one.place ?? null, one.link ?? null])).toEqual([['First talk', 1, null, 'https://meet.example.test/first-talk'], ['Repair at your place', 2, 'Hafenstraße 4, Köln', null]])
    expect(await read('list-dates', { from: '2027-04-02T00:00:00Z' })).toHaveLength(1)
    expect(await read('list-dates', { state: 'canceled' })).toHaveLength(0)
    await notRead('list-dates', { ofEverybody: true }, /./, 'not_allowed')
    world.as('olivia')
    expect(await read('list-dates', { ofEverybody: true })).toHaveLength(3)
    world.as('mia')
    expect(await read('list-guests', { date: date('Repair at your place').uri })).toMatchObject([{ name: 'Otto Outside', state: 'booked', answers: [{ question: 'What is it about?', answer: 'An offer & two questions' }] }, { answers: [] }])
  })
  test('a page of the system may be smaller than was asked for', async () => {
    world.apps.fault({ fault: 'small_pages', service: 'calendly', times: 20 })
    expect(await read('list-dates', {})).toHaveLength(2)
    expect(await read('list-guests', { date: date('Repair at your place').uri })).toHaveLength(2)
  })

  test('a date is canceled once: the guests get one mail, whatever becomes of the answer', async () => {
    expect(await done(...cancel('The hall is closed'))).toMatchObject({ by: 'Mia Member', reason: 'The hall is closed' })
    expect(await done(...cancel('Another reason'))).toMatchObject({ reason: 'The hall is closed' })
    expect(state().mails).toHaveLength(1)
  })
  for (const fault of ['lost_answer', 'twice', 'error_500'] as const) test(`canceled once when the call meets "${fault}"`, async () => {
    world.apps.fault({ fault, service: 'calendly', method: 'POST' })
    const wants = world.call(...cancel())
    for (let left = 5; left > 0 && (await world.connector.write(wants)).kind !== 'done'; left--) later(2_000)
    expect([date('First talk').canceled !== null, state().mails.length]).toEqual([true, 1])
  })
  test('what is over, or belongs to somebody else, stays as it is', async () => {
    await notDone('cancel-date', { date: date('Delivery').uri }, /./, 'not_found')
    await notDone('cancel-date', { date: 'https://api.calendly.com/scheduled_events/../users/me' }, /address that Calendly gives/)
    later(30 * DAY)
    await notDone(...cancel(), /past/, 'server_refused')
  })
  test('waits as long as the header of Calendly says when a limit is used up', async () => {
    world.apps.fault({ fault: 'limit_429', service: 'calendly', retry_after: 2 })
    const began = performance.now()
    expect(await read('list-date-types', {})).toHaveLength(3)
    expect(performance.now() - began).toBeGreaterThan(1_900)
  })
})

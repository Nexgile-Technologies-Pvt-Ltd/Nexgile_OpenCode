/** The last day of an approved document comes (#1680): its owner hears of it before, and once more when no agent decides with it any more. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { sendNext } from '../../people/mail/outbox.ts'
import type { Mail } from '../../people/mail/mailer.ts'
import { peopleWorld, type PeopleWorld } from '../../people/__tests__/world.ts'
import { type AreaTx, deleteApprovedPage, listApprovedPages, listTroubles, type NewApprovedPage, noteTrouble, putApprovedPage } from '../../store/index.ts'
import { StoredPages } from '../index.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const NEAR = 'The last day of approved documents is near.'
const OVER = 'The last day of approved documents is over,'
const NEWER = 'Approved documents have a new version.'

let w: PeopleWorld
let pages: StoredPages
const inFinance = <T>(work: (tx: AreaTx) => Promise<T>) => w.t.store.inArea('finance', work)
beforeAll(async () => {
  w = await peopleWorld()
  pages = new StoredPages({ store: w.t.store, clock: w.clock })
})
afterAll(() => w?.drop())
beforeEach(async () => {
  w.clock.at = Date.parse('2027-01-04T09:00:00Z')
  await w.sql.unsafe(`delete from approved_pages; delete from notices; delete from troubles; delete from area_roles where role like '%-lead'; update people set deactivated_at = null`)
  await w.give('ada', 'legal-lead')
})

/** Approved a year before its last day. */
const approve = (page: string, more: Partial<NewApprovedPage> = {}) =>
  inFinance((tx) => putApprovedPage(tx, {
    connection: 'handbook', page, version: '1.0', title: `Secret ${page}`, address: 'https://acme.test/x', owner: 'legal-lead', from: '2026-01-31', until: '2027-01-31', holdsFor: {}, note: null, approvedBy: 'ada', approvedAt: new Date('2026-01-31T10:00:00Z'), ...more,
  }))
const seen = (page: string, version: string) => pages.seen('finance', 'handbook', [{ page, version }])
/** What is sent until an hour later. */
async function mails(): Promise<string[]> {
  const sent: Mail[] = []
  w.clock.forward(HOUR)
  const options = { address: 'https://agents.example.com', mailer: { send: async (mail: Mail) => void sent.push(mail) } }
  while ((await sendNext(w.deps, 'finance', options as never)) !== 'nothing');
  for (const { text } of sent) expect(text).not.toContain('Secret')
  return sent.map(({ to, text }) => `${to.split('@')[0]}: ${text.split('\nhttps://')[0]!.split('\n').filter((_, line) => line % 2 === 0).map((line) => /^.*?[.,](?= )/.exec(line)![0]).join(' + ')} ${[...text.matchAll(/^(\d+) documents?$/gm)].map(([, count]) => count).join('+')}`).sort()
}
const at = async (moment: string) => {
  w.clock.at = Date.parse(moment)
  await pages.round('finance')
}
const troubles = async () => (await inFinance((tx) => listTroubles(tx))).map(({ code, about, message, times }) => ({ code, owner: about.owner, message, times }))

describe('its owner', () => {
  test('hears 14 days before the last day and on the day after it, once each, by one of several programs, and by the days of the area', async () => {
    await approve('a')
    await approve('b')
    // the 17th begins at 23:00 UTC in Berlin
    await at('2027-01-16T22:59:59Z')
    expect(await mails()).toEqual([])
    w.clock.at = Date.parse('2027-01-16T23:00:00Z')
    await Promise.all(Array.from({ length: 6 }, () => pages.round('finance')))
    expect(await mails()).toEqual([`ada: ${NEAR} 2`])
    for (let day = 18; day <= 31; day++) await at(`2027-01-${day}T12:00:00Z`)
    expect(await mails()).toEqual([])
    await at('2027-01-31T22:59:59Z')
    expect(await mails()).toEqual([])
    w.clock.at = Date.parse('2027-01-31T23:00:00Z')
    await Promise.all(Array.from({ length: 6 }, () => pages.round('finance')))
    expect(await mails()).toEqual([`ada: ${OVER} 2`])
    await at('2027-06-01T00:00:00Z')
    expect(await mails()).toEqual([])
    expect(await troubles()).toEqual([])
  })

  test('hears of one that is near and one that is over in the same email, also when no program ran before', async () => {
    await approve('near', { until: '2027-02-28' })
    await approve('over')
    await approve('long', { until: '2027-12-31' })
    await at('2027-02-20T12:00:00Z')
    expect(await mails()).toEqual([`ada: ${OVER} + ${NEAR} 1+1`])
    await at('2027-03-01T12:00:00Z')
    expect(await mails()).toEqual([`ada: ${OVER} 1`])
  })

  test('hears nothing of a page that they approved again or withdrew before the email was sent', async () => {
    for (const page of ['again', 'gone', 'stays']) await approve(page)
    await at('2027-01-20T12:00:00Z')
    await approve('again', { until: '2028-01-20', approvedAt: w.clock.now() })
    await inFinance((tx) => deleteApprovedPage(tx, { connection: 'handbook', page: 'gone' }))
    expect(await mails()).toEqual([`ada: ${NEAR} 1`])
    // approved for another year: they hear of the next last day too
    await at('2028-01-06T12:00:00Z')
    expect(await mails()).toEqual([`ada: ${OVER} + ${NEAR} 1+1`])
  })

  test('hears of a new version instead of the last day, whichever of the two comes first', async () => {
    await approve('a')
    await approve('b')
    await seen('a', '2.0')
    expect(await mails()).toEqual([`ada: ${NEWER} 1`])
    await at('2027-01-20T12:00:00Z')
    expect(await mails()).toEqual([`ada: ${NEAR} 1`])
    await seen('b', '2.0')
    expect(await mails()).toEqual([`ada: ${NEWER} 1`])
    await at('2027-02-10T12:00:00Z')
    expect(await mails()).toEqual([])
  })

  test('reads what is so when the email goes out, which can be a day later', async () => {
    await approve('a')
    await at('2027-01-31T22:30:00Z')
    expect(await mails()).toEqual([`ada: ${OVER} 1`])
  })

  test('hears of one that they approved for a few days only when it is over', async () => {
    await approve('short', { until: '2027-01-14', approvedAt: w.clock.now() })
    await at('2027-01-10T12:00:00Z')
    expect(await mails()).toEqual([])
    await at('2027-01-15T12:00:00Z')
    expect(await mails()).toEqual([`ada: ${OVER} 1`])
  })
})

describe('nobody has the role of the owner', () => {
  test('the operators read it, with what is wrong now, and as soon as there is an owner they hear it and the entry is gone', async () => {
    await approve('a', { owner: 'gone-lead' })
    await approve('b', { owner: 'gone-lead' })
    await approve('mine')
    await at('2027-01-20T12:00:00Z')
    expect(await mails()).toEqual([`ada: ${NEAR} 1`])
    const said = (what: string, times: number) => [{ code: 'pages.nobody', owner: 'gone-lead', times, message: `There is nobody here who is "gone-lead", the owner of approved documents: ${what}. Give somebody this role, or withdraw these documents.` }]
    expect(await troubles()).toEqual(said('2 have their last day soon', 1))
    const [entry] = await inFinance((tx) => listTroubles(tx))
    expect(await inFinance((tx) => noteTrouble(tx, entry!.id, { by: 'ada', at: w.clock.now(), times: 1 }))).toBe(true)
    await at('2027-01-21T12:00:00Z')
    expect(await troubles()).toEqual([])
    await seen('a', '2.0')
    expect(await troubles()).toEqual(said('1 has a new version and is not used for decisions until its owner has looked at it; 1 has its last day soon', 2))
    await at('2027-02-01T12:00:00Z')
    expect(await troubles()).toEqual(said('1 has a new version and is not used for decisions until its owner has looked at it; 1 is not used for decisions any more, because its last day is over', 3))
    expect(await mails()).toEqual([`ada: ${OVER} 1`])

    await w.give('ben', 'gone-lead')
    await pages.round('finance')
    expect(await mails()).toEqual([`ben: ${NEWER} + ${OVER} 1+1`])
    expect(await troubles()).toEqual([])
  })

  test('one who heard it and left is followed by somebody who hears it too, and who hears nothing twice', async () => {
    await approve('a')
    await at('2027-01-20T12:00:00Z')
    expect(await mails()).toEqual([`ada: ${NEAR} 1`])
    await w.sql`delete from area_roles where person_id = 'ada' and role = 'legal-lead'`
    await pages.round('finance')
    expect([(await troubles()).map(({ owner }) => owner), await mails()]).toEqual([['legal-lead'], []])
    await w.give('ben', 'legal-lead')
    await pages.round('finance')
    expect([await troubles(), await mails()]).toEqual([[], [`ben: ${NEAR} 1`]])
    await w.give('ada', 'legal-lead')
    await pages.round('finance')
    expect(await mails()).toEqual([])
  })

  test('an owner who was turned off is nobody', async () => {
    await approve('a')
    await w.sql`update people set deactivated_at = now() where id = 'ada'`
    await at('2027-01-20T12:00:00Z')
    expect((await troubles()).map(({ owner }) => owner)).toEqual(['legal-lead'])
    await inFinance((tx) => deleteApprovedPage(tx, { connection: 'handbook', page: 'a' }))
    await pages.round('finance')
    expect([await troubles(), await mails()]).toEqual([[], []])
  })
})

test('new versions of several pages that several agents see at the same moment, while the program looks: each is told once, and nobody waits for the other', async () => {
  const all = Array.from({ length: 12 }, (_, index) => `p${index}`)
  for (const page of all) await approve(page, { until: '2027-12-31' })
  const versions = (order: string[]) => pages.seen('finance', 'handbook', order.map((page) => ({ page, version: '2.0' })))
  await Promise.all([versions(all), pages.round('finance'), versions(all.toReversed()), ...all.map((page) => versions([page])), pages.round('finance'), versions(all.slice(4, 9))])
  const sent = await mails()
  expect(sent.join().match(/\d+/g)!.map(Number).reduce((sum, count) => sum + count, 0)).toBe(12)
  expect((await inFinance((tx) => listApprovedPages(tx))).map(({ told, newerVersion }) => `${told} ${newerVersion}`)).toEqual(Array(12).fill('newer 2.0'))
})

test('a page that its owner approves again while the program looks is not told as before, and hears of its new last day', async () => {
  for (let round = 0; round < 10; round++) {
    w.clock.at = Date.parse('2027-02-10T12:00:00Z')
    await approve('raced')
    await Promise.all([pages.round('finance'), approve('raced', { until: '2028-02-10', approvedAt: w.clock.now() }), pages.round('finance')])
    expect(await inFinance((tx) => listApprovedPages(tx))).toMatchObject([{ until: '2028-02-10', told: null, messageId: null }])
  }
  expect(await mails()).toEqual([])
})

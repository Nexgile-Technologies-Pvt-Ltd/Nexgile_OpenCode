/** Who else looks at the graph, and what they have open (GRF-5, docs/security/company-map.md: S1 and D4): only people who look too, never an entry that is not for somebody, and nobody who is gone. */
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { COMPANY_MAP_LIMITS, CompanyMapEvent } from '@nexgile/platform-client'
import { addMember, BASE, uniqueEmail, type Person } from '../../../../test/helpers/two-orgs.ts'
import { companyWorld, from, type CompanyWorld } from '../../__tests__/company-world.ts'
import { CompanyMapStreams } from '../../events.ts'

let m: CompanyWorld
beforeAll(async () => {
  m = await companyWorld('looking')
  await m.source('CRM')
  await m.source('ERP', [])
  await m.addApproved('object/order', { source: from('crm', 'order') })
  await m.addApproved('object/salaries', { source: from('erp', 'hr.salaries') }, m.owner)
  await m.add('object/plan', { source: from('crm', 'plan') })
}, 120_000)
afterAll(async () => { await m?.w.close() }, 60_000)
const closers: Array<() => Promise<void>> = []
afterEach(async () => { for (const close of closers.splice(0)) await close() })

type People = Extract<CompanyMapEvent, { type: 'people' }>
interface Page { window: string; who: Person; told: People[]; text: string; isOver: boolean; close: () => Promise<void> }
/** What a page is told, from its line on. */
function follow(body: ReadableStream<Uint8Array>, page: Page): void {
  const reader = body.getReader()
  page.close = async () => { await reader.cancel().catch(() => undefined) }
  closers.push(page.close)
  void (async () => {
    const decoder = new TextDecoder()
    let waiting = ''
    for (;;) {
      const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true }))
      if (done) break
      waiting += decoder.decode(value, { stream: true })
      const parts = waiting.split('\n\n')
      waiting = parts.pop()!
      for (const part of parts) {
        page.text += `${part}\n`
        const data = part.split('\n').find((line) => line.startsWith('data: '))
        const event = data && CompanyMapEvent.parse(JSON.parse(data.slice(6)))
        if (event && event.type === 'people') page.told.push(event)
      }
    }
    page.isOver = true
  })()
}
const newPage = (who: Person): Page => ({ window: crypto.randomUUID(), who, told: [], text: '', isOver: false, close: () => Promise.resolve() })
async function open(who: Person): Promise<Page> {
  const page = newPage(who)
  const answer = await m.w.fetch(`${BASE}${m.url('/events')}?window=${page.window}`, { headers: { cookie: who.cookie, accept: 'text/event-stream' } })
  expect(answer.status).toBe(200)
  follow(answer.body as ReadableStream<Uint8Array>, page)
  return page
}
const here = (who: Person, body: unknown, orgId?: string) => m.w.call(who, 'PUT', m.url('/graph/here', orgId), body)
const say = async (page: Page, entry: string | null, more: object = {}): Promise<void> => expect((await here(page.who, { window: page.window, entry, ...more })).status).toBe(204)
/** Opens the graph, with this entry. */
async function look(who: Person, entry: string | null = null): Promise<Page> {
  const page = await open(who)
  await say(page, entry)
  return page
}
async function until(is: () => boolean, what: string, ms = 3_000): Promise<void> {
  for (const end = Date.now() + ms; !is(); await Bun.sleep(10)) if (Date.now() > end) throw new Error(`it did not happen in time: ${what}`)
}
const sees = (page: Page): string[] => (page.told.at(-1)?.people ?? []).map(({ id, open: entries }) => `${[['owner', m.owner], ['admin', m.admin], ['editor', m.editor], ['viewer', m.viewer]].find(([, one]) => (one as Person).userId === id)?.[0] ?? id}:${entries.join(' ')}`).sort()
const shows = (page: Page, ...people: string[]): Promise<void> => until(() => JSON.stringify(sees(page)) === JSON.stringify(people.sort()), `${people.join(', ')}; it is ${sees(page).join(', ')}`)

test('two people see each other and what each has open, within two seconds, and who only reads the list sees and is seen by nobody', async () => {
  const [admin, editor, list] = [await look(m.admin), await look(m.editor, 'object/order'), await open(m.viewer)]
  await shows(admin, 'editor:object/order')
  await shows(editor, 'admin:')
  const at = performance.now()
  await say(editor, 'object/plan')
  await shows(admin, 'editor:object/plan')
  expect(performance.now() - at).toBeLessThan(2_000)
  expect(admin.told.at(-1)!.people[0]!.name).toBeTruthy()
  // the same once more says nothing new
  const told = admin.told.length
  await say(editor, 'object/plan')
  await Bun.sleep(500)
  expect([admin.told.length, list.told]).toEqual([told, []])
  await say(editor, null)
  await shows(admin, 'editor:')
})

test('of an entry that somebody may not see they do not hear that it is open: it is as if nothing was', async () => {
  const [owner, editor, viewer] = [await look(m.owner, 'object/salaries'), await look(m.editor, 'object/plan'), await look(m.viewer)]
  await shows(owner, 'editor:object/plan', 'viewer:')
  // a closed source, and a draft for somebody who only reads
  await shows(editor, 'owner:', 'viewer:')
  await shows(viewer, 'editor:', 'owner:')
  for (const page of [editor, viewer]) expect(page.text).not.toMatch(/salar|erp/i)
  expect(viewer.text).not.toContain('plan')
  // what somebody may not see themselves they cannot have open either, whether it is there or not
  await say(editor, 'object/salaries')
  await say(viewer, 'object/there-is-none')
  await shows(owner, 'editor:', 'viewer:')
  expect(owner.text).not.toContain('there-is-none')
})

test('an entry that goes to a closed source while somebody has it open is not named any more', async () => {
  await m.addApproved('object/moves', { source: from('crm', 'moves') })
  const [viewer] = [await look(m.viewer), await look(m.owner, 'object/moves')]
  await shows(viewer, 'owner:object/moves')
  const now = await m.entry('object/moves')
  await m.decide('object/moves', { decision: 'change', revision: now.revision, content: { ...now.content, source: from('erp', 'moves'), questions: { connection: 'erp', rows: [{ who: 'role:sales', all: true }] } }, note: '' }, m.admin)
  await m.approve('object/moves', m.owner)
  await shows(viewer, 'owner:')
})

test('it is over when the page leaves the graph, closes, is not heard of, and when its person is signed out, loses the right or leaves', async () => {
  const admin = await look(m.admin)
  const first = await look(m.editor, 'object/order')
  await shows(admin, 'editor:object/order')
  await say(first, null, { gone: true })
  await shows(admin)
  await say(first, 'object/order')
  await shows(admin, 'editor:object/order')
  await first.close()
  await shows(admin)

  const guest = await m.w.signIn(uniqueEmail('guest'))
  await addMember(m.w, m.c.orgA.id, guest, 'viewer')
  await m.give(guest, ['data.ask'])
  const theirs = await look(guest, 'object/order')
  await shows(admin, `${guest.userId}:object/order`)
  // signed out somewhere else: the line ends, nothing more is told, and nobody sees them
  const [session] = await m.w.t.admin<{ id: string }[]>`select id from user_sessions where user_id = ${guest.userId} order by created_at desc limit 1`
  const before = theirs.text
  await m.w.t.admin`select pg_notify('session_revoked', ${JSON.stringify({ session_id: session!.id, user_id: guest.userId, reason: 'signed_out' })})`
  await until(() => theirs.isOver, 'the line ends')
  await shows(admin)
  await say(admin, 'object/plan')
  await say(admin, null)
  expect(theirs.text).toBe(before)

  const again = await look(guest, 'object/order')
  await shows(admin, `${guest.userId}:object/order`)
  expect((await m.w.call(m.owner, 'DELETE', `/api/v1/orgs/${m.c.orgA.id}/members/${guest.userId}`)).status).toBeLessThan(300)
  await until(() => again.isOver, 'the line ends')
  await shows(admin)
  expect((await here(guest, { window: again.window, entry: null })).status).toBe(404)
  await Bun.sleep(400)
  expect(sees(admin)).toEqual([])
})

test('whose last day is over, or who may not sign in any more, is not named, also while their page is still counted', async () => {
  const [owner, admin] = [await look(m.owner), await look(m.admin)]
  // heard of, without a line that could end: the instance that held it is gone
  const page = newPage(m.editor)
  await say(page, 'object/order')
  await shows(owner, 'admin:', 'editor:object/order')
  const db = m.w.t.admin
  const [orgId, userId] = [m.c.orgA.id, m.editor.userId]
  const over: Array<[string, () => Promise<unknown>, () => Promise<unknown>]> = [
    ['object/plan', () => db`update memberships set ends_at = now() - interval '1 minute' where org_id = ${orgId} and user_id = ${userId}`, () => db`update memberships set ends_at = null where org_id = ${orgId} and user_id = ${userId}`],
    ['object/order', () => db`update users set disabled_at = now() where id = ${userId}`, () => db`update users set disabled_at = null where id = ${userId}`],
  ]
  for (const [entry, ends, goesOn] of over) {
    await ends()
    try {
      await say(admin, entry)
      await shows(owner, `admin:${entry}`)
    } finally { await goesOn() }
    await say(admin, null)
    await shows(owner, 'admin:', 'editor:object/order')
  }
  // by itself it would be seen for a minute more, in the tests after this one too
  await say(page, null, { gone: true })
})

test('one person in several windows is one, with what each has open; not more than a few, and not themselves', async () => {
  const admin = await look(m.admin)
  const windows = [await look(m.editor, 'object/order'), await look(m.editor, 'object/plan'), await look(m.editor, 'object/order')]
  await until(() => admin.told.at(-1)?.people[0]?.open.length === 2, 'both entries')
  expect([admin.told.at(-1)!.people.length, [...admin.told.at(-1)!.people[0]!.open].sort()]).toEqual([1, ['object/order', 'object/plan']])
  await shows(windows[0]!, 'admin:')
  // windows that have no line: each of them is one, until there are too many
  const others = Array.from({ length: COMPANY_MAP_LIMITS.streams + 5 }, () => newPage(m.editor))
  for (const [n, one] of others.entries()) await say(one, n % 2 ? 'object/order' : 'object/plan')
  await shows(windows[0]!, 'admin:')
  for (const one of others) await say(one, null, { gone: true })
  await shows(admin)
})

test('twenty people at once, each opening one entry after the other: everybody hears of everybody, and not of each step', async () => {
  const people = await Promise.all(Array.from({ length: 20 }, async (_, n) => {
    const one = await m.w.signIn(uniqueEmail(`crowd-${n}`))
    await addMember(m.w, m.c.orgA.id, one, 'viewer')
    await m.give(one, ['data.ask'])
    return one
  }))
  const pages = await Promise.all(people.map((one) => look(one)))
  await until(() => pages.every((page) => page.told.at(-1)?.people.length === 19), 'all see 19 others', 10_000)
  const before = pages.map(({ told }) => told.length)
  for (let round = 0; round < 10; round++) await Promise.all(pages.map((page) => say(page, round % 2 ? 'object/order' : null)))
  await until(() => pages.every((page) => page.told.at(-1)!.people.every(({ open: entries }) => entries[0] === 'object/order')), 'all see the last one', 10_000)
  // 200 steps
  for (const [index, page] of pages.entries()) expect(page.told.length - before[index]!).toBeLessThan(40)
}, 60_000)

test('two copies of the service tell each other, and what is heard of no more goes by itself', async () => {
  const isOn = () => true
  const copies = [1, 2].map(() => new CompanyMapStreams({ db: m.w.deps.db, logger: m.w.deps.logger, isOn, looksForMs: 1_500 }))
  const at = async (copy: CompanyMapStreams, who: Person): Promise<Page> => {
    const page = newPage(who)
    follow(await m.w.deps.db.withOrg(m.c.orgA.id, (tx) => copy.open(tx, { userId: who.userId, isBack: false, window: page.window }), { userId: who.userId, name: 'test' }), page)
    return page
  }
  const [admin, editor] = [await at(copies[0]!, m.admin), await at(copies[1]!, m.editor)]
  await say(admin, null)
  await say(editor, 'object/order')
  await shows(admin, 'editor:object/order')
  await shows(editor, 'admin:')
  // the line of the editor is still open, but the page says nothing any more: a computer that sleeps
  for (let n = 0; n < 6; n++) { await Bun.sleep(400); await say(admin, null) }
  await shows(admin)
  await say(editor, 'object/order')
  await shows(admin, 'editor:object/order')
  await copies[1]!.close()
  await shows(admin)
  await copies[0]!.close()
}, 30_000)

test('nothing of it is kept, and it takes a person who may read this map', async () => {
  const window = crypto.randomUUID()
  for (const [body, field] of [[{}, 'window'], [{ window }, 'entry'], [{ window: 'mine', entry: null }, 'window'], [{ window, entry: 'order' }, 'entry'], [{ window, entry: 7 }, 'entry'], [{ window, entry: null, name: 'Somebody' }, 'name'], [{ window, entry: null, gone: false }, 'gone'], [{ window, entry: `object/${'x'.repeat(400)}` }, 'entry']] as const) {
    const answer = await here(m.viewer, body)
    expect([answer.status, answer.text.includes(field)]).toEqual([400, true])
  }
  expect((await here(m.c.members.B.owner, { window, entry: 'object/order' })).status).toBe(404)
  expect((await m.w.call(null as never, 'PUT', m.url('/graph/here'), { window, entry: null }).catch(() => ({ status: 401 }))).status).toBe(401)
  const before = await m.w.t.admin<{ n: number }[]>`select count(*)::int as n from audit_events where org_id = ${m.c.orgA.id}`
  await say(newPage(m.viewer), 'object/order')
  expect((await m.w.t.admin<{ n: number }[]>`select count(*)::int as n from audit_events where org_id = ${m.c.orgA.id}`)[0]!.n).toBe(before[0]!.n)
})

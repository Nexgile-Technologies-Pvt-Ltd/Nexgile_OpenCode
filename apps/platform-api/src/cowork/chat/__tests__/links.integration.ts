/** DOR-4 (#2309): whose an account is: links that are old, passed on, tried twice, or of another organisation. Run by `bun run test:platform` with TEST_DATABASE_URL. */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { chatWorld, hours, madeUpChat, type Account, type ChatWorld } from '../../../../test/helpers/chat-world.ts'
import { addMember, type Person } from '../../../../test/helpers/two-orgs.ts'

setDefaultTimeout(60_000)
let W: ChatWorld<ReturnType<typeof madeUpChat>>
let account: Account
let n = 0
beforeAll(async () => {
  W = await chatWorld('chatlink', madeUpChat)
}, 120_000)
afterAll(() => W?.close())
beforeEach(() => {
  account = { id: `U-${++n}`, name: 'Mia M.' }
})
const say = (text: string, by = account) => {
  W.T.w.clock.now += 1_000
  return W.hear(W.fake.write({ by, in: W.fake.own(by), text }))
}
const lastWords = (by = account) => W.fake.shown(W.fake.own(by)).at(-1)!
async function offered(by = account): Promise<string> {
  await say('link', by)
  return new URL(lastWords(by).buttons[0]!.link!).hash.slice(1)
}
const claim = (who: Person, token: string) => W.api(who, 'POST', '/chat-links/claim', { token })
const look = (who: Person, token: string) => W.api(who, 'POST', '/chat-links/look', { token })
const owners = async () => Object.fromEntries(((await W.T.w.t.admin`select outside_id as id, user_id as "by" from cowork_chat_accounts where org_id = ${W.T.A}`) as Array<{ id: string; by: string | null }>).map((r) => [r.id, r.by]))

test('a link ends after ten minutes, and a newer one ends the older one', async () => {
  const { dana } = W.T.P
  const first = await offered()
  const { code: old } = (await claim(dana, first)).body
  const second = await offered()
  expect(second).not.toBe(first)
  expect((await look(dana, first)).status).toBe(404)
  await say(old)
  expect(lastWords().text).toBe('Open the link first. The number stands on its page after you have signed in.')
  const { code } = (await claim(dana, second)).body
  W.T.w.clock.now += 11 * 60_000
  expect((await look(dana, second)).status).toBe(404)
  await say(code)
  expect(lastWords().text).toBe('This link is over. Write "link" to me for a new one.')
  expect((await owners())[account.id]).toBeNull()
})

test('wrong numbers end the link, and a new one is there only after an hour', async () => {
  const { dana } = W.T.P
  const token = await offered()
  const { code } = (await claim(dana, token)).body as { code: string }
  const wrong = code === '123456' ? '654321' : '123456'
  for (let i = 0; i < 20 && lastWords().text !== 'Wrong numbers were written too often. Ask me for a new link in one hour.'; i++) await say(wrong)
  expect(lastWords().text).toStartWith('Wrong numbers were written too often.')
  await say(code)
  expect((await owners())[account.id]).toBeNull()
  await say('link')
  expect(lastWords().buttons).toEqual([])
  W.T.w.clock.now += hours(1) + 60_000
  expect(await offered()).toMatch(/^[\w-]{20,}$/)
  const people = (await W.api(W.T.P.admin, 'GET', '/chat-people')).body.items as Array<{ accounts: Array<{ outsideId: string; state: string; refused: number }> }>
  const state = people.flatMap((p) => p.accounts).find((a) => a.outsideId === account.id)!
  expect(state.state).toBe('refused')
  expect(state.refused).toBeGreaterThan(1)
  // each is in the audit log, without the number
  const audits = (await W.T.w.t.admin`select details from audit_events where org_id = ${W.T.A} and action = 'cowork_chat.account_refused'`) as unknown[]
  expect(audits).toHaveLength(state.refused)
  expect(JSON.stringify(audits)).not.toContain(wrong)
})

test('a link that is passed on is of no use without the number from the right account; a number does not work for another account', async () => {
  const { dana, ravi } = W.T.P
  const token = await offered()
  // Ravi opens the link that was sent to Mia's account, and has a number that only that account could write
  const { code } = (await claim(ravi, token)).body
  const other = { id: `U-other-${n}`, name: 'Somebody' }
  await offered(other)
  await say(code, other)
  expect((await owners())[other.id]).toBeNull()
  expect((await owners())[account.id]).toBeNull()
  // Dana opens the same link after Ravi: the number of Ravi is worth nothing from then on
  const { code: second } = (await claim(dana, token)).body
  if (second !== code) await say(code)
  expect((await owners())[account.id]).toBeNull()
  await say(second)
  expect((await owners())[account.id]).toBe(dana.userId)
})

test('one account claimed by two people is of the first who writes the number; one person has one account in a program', async () => {
  const { dana, ravi } = W.T.P
  await W.link(W.who.ravi, ravi)
  const token = await offered()
  expect((await look(ravi, token)).body.replaces).toBe(W.who.ravi.name)
  const [a, b] = await Promise.all([claim(dana, token), claim(ravi, token)])
  expect([a.status, b.status]).toEqual([200, 200])
  const winner = ((await W.T.w.t.admin`select claimed_by as "by" from cowork_chat_accounts where outside_id = ${account.id}`) as Array<{ by: string }>)[0]!.by
  await say(winner === dana.userId ? a.body.code : b.body.code)
  expect((await owners())[account.id]).toBe(winner)
  const own = await offered({ id: 'U-second', name: 'Ravi, on the phone' })
  const { code } = (await claim(ravi, own)).body
  await say(code, { id: 'U-second', name: 'Ravi, on the phone' })
  const now = await owners()
  expect(now['U-second']).toBe(ravi.userId)
  expect(Object.values(now).filter((by) => by === ravi.userId)).toHaveLength(1)
})

test('in another organisation the link is not there, also for somebody who is in both', async () => {
  const token = await offered()
  const { P, c, w } = W.T
  const inB = (who: Person) => w.call(who, 'POST', `/api/v1/orgs/${c.orgB.id}/chat-links/claim`, { token })
  expect((await inB(P.outsider)).status).toBe(404)
  await addMember(w, c.orgB.id, P.dana, 'editor')
  expect((await inB(P.dana)).status).toBe(404)
  expect((await claim(P.outsider, token)).status).toBe(404)
  // in the right one they go on
  const { code } = (await claim(P.dana, token)).body
  await say(code)
  expect((await owners())[account.id]).toBe(P.dana.userId)
})

test('whoever leaves the organisation loses the link, starts nothing, and gets a claimed link into nothing', async () => {
  const { w, A } = W.T
  const leaver = await w.signIn(`leaver-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, leaver, 'editor')
  await W.T.workspace(leaver, [W.T.repos.app.id])
  const token = await offered()
  const { code } = (await claim(leaver, token)).body
  await say(code)
  expect((await owners())[account.id]).toBe(leaver.userId)
  const again = await offered({ id: 'U-leaver-2', name: 'L' })
  const claimed = (await claim(leaver, again)).body.code
  await w.t.admin`delete from memberships where org_id = ${A} and user_id = ${leaver.userId}`
  expect((await owners())[account.id]).toBeNull()
  const before = W.T.at.size
  await say('Repair the cart')
  expect(W.T.at.size).toBe(before)
  expect(lastWords().text).toStartWith('Connect your account first.')
  await say(claimed, { id: 'U-leaver-2', name: 'L' })
  expect((await owners())['U-leaver-2']).toBeNull()
  expect(W.errors).toEqual([])
})

test('an account that is switched off or suspended, and a member after the last day, start nothing: no sign-in stands before a chat', async () => {
  const { w, A } = W.T
  const who = await w.signIn(`off-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, who, 'editor')
  await W.T.workspace(who, [W.T.repos.app.id])
  await W.link(account, who)
  const id = who.userId
  /** Whether words of theirs start work, which is stopped again. */
  const works = async () => {
    await say('Repair the cart')
    if (!/^Repair the cart · (?:Starting|Working)/.test(lastWords().text)) return false
    await say('stop')
    return true
  }
  await say(`repo ${W.T.repos.app.name}`)
  expect(await works()).toBe(true)
  const off: Array<[on: () => Promise<unknown>, back: () => Promise<unknown>]> = [
    [() => w.t.admin`update users set disabled_at = now() where id = ${id}`, () => w.t.admin`update users set disabled_at = null where id = ${id}`],
    [() => w.t.admin`update users set suspended_at = now(), suspended_reason = 'made up', suspended_by = 'operator@a.test' where id = ${id}`,
      () => w.t.admin`update users set suspended_at = null, suspended_reason = null, suspended_by = null where id = ${id}`],
    [() => w.t.admin`update memberships set ends_at = now() - interval '1 minute' where org_id = ${A} and user_id = ${id}`,
      () => w.t.admin`update memberships set ends_at = now() + interval '1 day' where org_id = ${A} and user_id = ${id}`],
  ]
  for (const [index, [on, back]] of off.entries()) {
    await on()
    expect([index, await works()]).toEqual([index, false])
    // said once, not after every word
    if (index === 0) expect(lastWords().text).toContain('your account is switched off')
    await back()
    expect([index, await works()]).toEqual([index, true])
  }
})

test('six digits that are no answer to a link are a task like any other words', async () => {
  await W.link(account, W.T.P.dana)
  await say(`repo ${W.T.repos.app.name}`)
  const before = W.T.at.size
  await say('123456')
  expect(W.T.at.size).toBe(before + 1)
  expect(W.last().told[0]).toContain('123456')
})

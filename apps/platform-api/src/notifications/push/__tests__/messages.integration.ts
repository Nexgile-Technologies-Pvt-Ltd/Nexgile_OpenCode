/**
 * EVR-1: what reaches a phone while the app is closed, on PostgreSQL, with a push service that is as strict as the real ones and
 * opens every message. Run by `bun run test:platform push/__tests__/messages`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { onlyFromOffice } from '../../../../test/helpers/address-list.ts'
import { addMember, uniqueEmail, type Person } from '../../../../test/helpers/two-orgs.ts'
import { forgetRunnerWorkspace } from '../../../specs/agent-jobs/runner-workspace.ts'
import type { FakeBrowser } from '../../../../test/fakes/fake-push.ts'
import { PUSH_SEND } from '../sender.ts'
import { pushWorld, type PushWorld, type Shown } from './world.ts'

setDefaultTimeout(60_000)
const MINUTE = 60_000
const HOUR = 60 * MINUTE

let p: PushWorld
let anna: Person
let ws: string
let phone: FakeBrowser
beforeAll(async () => {
  p = await pushWorld('msg')
}, 120_000)
afterAll(async () => p?.close(), 60_000)

let n = 0
/** Somebody new for each test: their devices, settings and messages are their own. A Tuesday, 10:00 in Lagos, where the clocks never change. */
beforeEach(async () => {
  const day = new Date(Math.max(p.w.clock.now, Date.parse('2027-01-04T12:00:00Z')))
  day.setUTCHours(9, 0, 0, 0)
  do day.setUTCDate(day.getUTCDate() + 1)
  while (day.getUTCDay() !== 2)
  p.w.clock.now = day.getTime()
  p.waits.clear()
  p.told.length = 0
  forgetRunnerWorkspace()
  anna = await person('anna')
  ws = await p.workspace(anna)
  phone = (await p.allow(anna)).browser
})

async function person(name: string, role: 'editor' | 'viewer' = 'editor'): Promise<Person> {
  const who = await p.app.signIn(uniqueEmail(name, 'push.test'))
  await addMember(p.w, p.ctx.orgA.id, who, role)
  return who
}
const thread = () => `t-${++n}`
const shown = (b: FakeBrowser): Shown[] => [...b.screen.values()]
const titles = (b: FakeBrowser) => shown(b).map((m) => m.title)
/** The thread that a message opens. */
const threadOf = (m: { payload: unknown }) => new URLSearchParams((m.payload as Shown).path?.split('?')[1]).get('thread')
const last = (b: FakeBrowser) => b.messages.at(-1)!.payload as Shown
const read = async (who: Person, body: Record<string, unknown> = { all: true }) => expect((await p.app.call(who, 'POST', '/api/v1/me/notifications/read', body)).status).toBe(200)
const asks = (threadId: string, text = 'Should old exports be made again?', suggestions = ['No, only new', 'Yes'], id = `q-${threadId}`) => p.waits.set(threadId, { id, question: { text, suggestions } })

describe('a question', () => {
  test('is on the phone within seconds, with its first line and its two answers', async () => {
    await p.settings(anna, { shows: 'line' })
    const t = thread()
    asks(t, 'Should old exports be made **again**?\nThey take an hour.')
    await p.threadSays(ws, 'thread.needs_you', t, 'Export of the orders')
    await p.after(0)
    expect(phone.messages).toHaveLength(0)
    await p.after(1500)
    expect(phone.messages).toHaveLength(1)
    const { payload, ttl, urgency, topic, at } = phone.messages[0]!
    expect(payload).toMatchObject({ v: 1, do: 'show', title: 'Should old exports be made again? They take an hour.', body: 'Export of the orders', path: `/o/${p.ctx.orgA.slug}/agents/w/${ws}?route=projects%2Fproject%2Fshop&thread=${t}`, again: true, user: anna.userId })
    expect((payload as Shown).answers?.texts).toEqual(['No, only new', 'Yes'])
    expect((payload as Shown).answers?.said[1]).toContain('Yes')
    expect([ttl, urgency, topic]).toEqual([PUSH_SEND.ttlMs.waits / 1000 - 2, 'high', payload.tag])
    expect(at - payload.at).toBeLessThan(5000)
    // the workspace is asked with the person's own right, and never woken up for it
    const call = p.runner.calls.find((c) => c.channel === 'threads:getWait' && c.args[2] === t)!
    expect(call).toMatchObject({ service: 'push', wake: false, actingFor: { userId: anna.userId }, args: ['runner-workspace', 'shop', t] })
  })

  test('names the organisation for whoever works for several, and never where only that something waits is said (END-5)', async () => {
    const once = async () => {
      const t = thread()
      asks(t)
      await p.threadSays(ws, 'thread.needs_you', t, 'Export of the orders')
      await p.after(1500)
      return last(phone)
    }
    await p.settings(anna, { shows: 'line' })
    expect((await once()).body).toBe('Export of the orders')
    await addMember(p.w, p.ctx.orgB.id, anna, 'viewer')
    expect((await once()).body).toBe(`Export of the orders · ${p.ctx.orgA.name}`)
    await p.settings(anna, { shows: 'waits' })
    expect(JSON.stringify({ ...(await once()), path: null })).not.toContain(p.ctx.orgA.name)
    await p.settings(anna, { shows: 'line' })
    await p.w.t.admin`delete from memberships where org_id = ${p.ctx.orgB.id} and user_id = ${anna.userId}`
    expect((await once()).body).toBe('Export of the orders')
  })

  test('says only that something waits, as long as nobody chose more: no name, no title, no word of it', async () => {
    const t = thread()
    asks(t, 'Is the price of Miller secret?')
    await p.threadSays(ws, 'thread.needs_you', t, 'Prices of Miller')
    await p.after(1500)
    expect(phone.messages).toHaveLength(1)
    expect(JSON.stringify(phone.messages[0]!.payload)).not.toMatch(/Miller|secret|price/i)
    expect(last(phone).answers).toBeUndefined()
  })

  test('is in the language of the person, with what an answer says (EVR-5); in English while the switch is off', async () => {
    const speaks = async (on: boolean) => {
      await p.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('cloud.languages', ${{ enabled: on, percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules`
      await p.app.deps.flags.refresh()
    }
    await p.w.t.admin`update users set language = 'de' where id = ${anna.userId}`
    const once = async () => {
      const t = thread()
      asks(t)
      await p.threadSays(ws, 'thread.needs_you', t, 'Export')
      await p.after(1500)
      return last(phone)
    }
    try {
      await speaks(true)
      const german = await once()
      await p.settings(anna, { shows: 'line' })
      const asked = await once()
      await speaks(false)
      const english = await once()
      expect(asked.title).toBe('Should old exports be made again?')
      expect(asked.answers?.failed).not.toBe(english.answers!.failed)
      expect(asked.answers?.texts).toEqual(english.answers!.texts)
      await p.settings(anna, { shows: 'waits' })
      expect(german.title).not.toBe((await once()).title)
    } finally {
      await speaks(false)
    }
  })

  test('says only that something waits where the organisation allows no more, whatever the person chose', async () => {
    await p.settings(anna, { shows: 'line' })
    const owner = await p.app.signIn(p.ctx.members.A.owner.email)
    const set = (shows: string) => p.app.call(owner, 'PUT', `/api/v1/orgs/${p.ctx.orgA.id}/settings/push`, { shows })
    expect((await set('waits')).body).toEqual({ shows: 'waits' })
    const t = thread()
    asks(t)
    await p.threadSays(ws, 'thread.needs_you', t, 'Export of the orders')
    await p.after(1500)
    expect(JSON.stringify(last(phone))).not.toMatch(/export/i)
    expect((await set('line')).status).toBe(200)
    await p.threadSays(ws, 'thread.needs_you', t, 'Export of the orders')
    await p.after(1500)
    expect(last(phone).title).toBe('Should old exports be made again?')
    // CTL-4: nobody knows where a phone is: while people come from the organisation's addresses alone, its words stay there
    const [app, A] = [p.app, p.ctx.orgA.id]
    const says = async () => {
      await p.threadSays(ws, 'thread.needs_you', t, 'Export of the orders')
      await p.after(1500)
      return /export/i.test(JSON.stringify(last(phone)))
    }
    try {
      await onlyFromOffice(p.w, A, 'watch', [app])
      expect(await says()).toBe(true)
      await onlyFromOffice(p.w, A, 'on', [app], ['tokens'])
      expect(await says()).toBe(true)
      await onlyFromOffice(p.w, A, 'on', [app])
      expect(await says()).toBe(false)
    } finally {
      await onlyFromOffice(p.w, A, null, [app])
    }
    expect(await says()).toBe(true)
  })

  test('a workspace that cannot be asked, or an older one: the message names the thread and offers no answer', async () => {
    await p.settings(anna, { shows: 'line' })
    await p.threadSays(ws, 'thread.needs_you', thread(), 'Export of the orders')
    await p.after(1500)
    expect(`${last(phone).title} ${last(phone).body}`).toContain('Export of the orders')
    expect(last(phone).answers).toBeUndefined()
  })

  test.each([
    ['three answers', ['A', 'B', 'C']],
    ['one answer', ['A']],
    ['none', []],
    ['a long one', ['Yes', 'No, because the old exports are still being used by the shop']],
    ['the same twice', ['Yes', ' Yes ']],
    ['an empty one', ['Yes', ' ']],
  ])('a question with %s is answered in the app', async (_name, suggestions) => {
    await p.settings(anna, { shows: 'line' })
    const t = thread()
    asks(t, 'Which one?', suggestions)
    await p.threadSays(ws, 'thread.needs_you', t)
    await p.after(1500)
    expect(last(phone).title).toBe('Which one?')
    expect(last(phone).answers).toBeUndefined()
  })

  test('a command that waits to be allowed offers no answer', async () => {
    await p.settings(anna, { shows: 'line' })
    const t = thread()
    p.waits.set(t, { id: 'cmd-1', question: null })
    await p.threadSays(ws, 'thread.needs_you', t)
    await p.after(1500)
    expect(phone.messages).toHaveLength(1)
    expect(last(phone).answers).toBeUndefined()
  })

  test('the next question of the thread stands in the place of the one before', async () => {
    const t = thread()
    for (const id of ['q-1', 'q-2']) {
      asks(t, id, ['a', 'b'], id)
      await p.threadSays(ws, 'thread.needs_you', t)
      await p.after(1500)
    }
    expect(phone.messages).toHaveLength(2)
    expect(phone.screen.size).toBe(1)
    expect(last(phone).again).toBe(true)
  })

  test('two threads are two messages', async () => {
    for (const t of [thread(), thread()]) await p.threadSays(ws, 'thread.needs_you', t)
    await p.after(1500)
    expect(phone.screen.size).toBe(2)
  })
})

describe('nothing for what is over or in front of the person', () => {
  test('read within the first moment, as an open page does with what is on it', async () => {
    await p.threadSays(ws, 'thread.needs_you', thread())
    await p.after(500)
    await read(anna)
    await p.after(2000)
    expect(phone.messages).toHaveLength(0)
    expect((await p.messages(anna)).map((m) => m.why)).toEqual(['read'])
  })

  test('answered before it was sent, by what the runner says and by what the workspace says', async () => {
    const [said, asked] = [thread(), thread()]
    asks(said)
    await p.threadSays(ws, 'thread.needs_you', said)
    await p.threadSays(ws, 'thread.wait_over', said)
    p.waits.set(asked, null)
    await p.threadSays(ws, 'thread.needs_you', asked)
    await p.after(1500)
    expect(phone.messages).toHaveLength(0)
    expect((await p.messages(anna)).map((m) => `${m.status} ${m.why}`)).toEqual(['closed over', 'dropped over'])
  })

  test('200 events, half of them done before their message goes out: none of the done ones reaches the phone', async () => {
    const all = Array.from({ length: 200 }, () => thread())
    const over = new Set(all.filter((_, i) => i % 2 === 0))
    for (let from = 0; from < all.length; from += 50) {
      for (const t of all.slice(from, from + 50)) {
        asks(t, `Question of ${t}`)
        await p.threadSays(ws, 'thread.needs_you', t, `About ${t}`)
      }
      // answered in the app, by a colleague, or by the agent itself: the thread says it, or only its workspace knows
      for (const [i, t] of all.slice(from, from + 50).entries()) {
        if (!over.has(t)) continue
        if (i % 3 === 0) await p.threadSays(ws, 'thread.wait_over', t)
        else if (i % 3 === 1) await p.threadSays(ws, 'thread.finished', t)
        else p.waits.set(t, null)
      }
      await p.after(1500)
      // an hour's worth of messages is the limit
      await p.after(HOUR)
    }
    const waiting = phone.messages.filter((m) => m.urgency === 'high').map((m) => threadOf(m)!)
    expect(waiting.filter((t) => over.has(t))).toEqual([])
    expect(new Set(waiting)).toEqual(new Set(all.filter((t) => !over.has(t))))
    expect(waiting).toHaveLength(100)
  })

  test('answered after it was sent: it is taken off the phone', async () => {
    const t = thread()
    await p.threadSays(ws, 'thread.needs_you', t)
    await p.after(1500)
    expect(phone.screen.size).toBe(1)
    await p.threadSays(ws, 'thread.wait_over', t)
    await p.after(0)
    expect(phone.screen.size).toBe(0)
    expect(phone.messages.at(-1)!.payload.do).toBe('close')
    // and once only
    await p.threadSays(ws, 'thread.wait_over', t)
    await read(anna)
    await p.after(HOUR)
    expect(phone.messages).toHaveLength(2)
  })

  test('read in the app after it was sent: it is taken off every device', async () => {
    const laptop = (await p.allow(anna, { kind: 'computer', system: 'windows', browser: 'edge' })).browser
    // the second sign-in in the same session took the place of the first
    expect(laptop).toBeDefined()
    const again = await p.app.signIn(anna.email)
    const tablet = (await p.allow(again, { kind: 'tablet' })).browser
    await p.threadSays(ws, 'thread.needs_you', thread())
    await p.after(1500)
    expect([laptop.screen.size, tablet.screen.size]).toEqual([1, 1])
    await read(anna)
    await p.after(0)
    expect([laptop.screen.size, tablet.screen.size]).toEqual([0, 0])
  })

  test("Apple's devices get no message that shows nothing: the next one takes the old one away", async () => {
    await p.w.t.admin`update push_devices set service = 'apple' where user_id = ${anna.userId}`
    const [one, two] = [thread(), thread()]
    await p.threadSays(ws, 'thread.needs_you', one)
    await p.after(1500)
    await p.threadSays(ws, 'thread.wait_over', one)
    await p.after(MINUTE)
    expect(phone.messages.map((m) => m.payload.do)).toEqual(['show'])
    await p.threadSays(ws, 'thread.needs_you', two)
    await p.after(1500)
    expect(phone.messages.map((m) => m.payload.do)).toEqual(['show', 'show'])
    expect(last(phone).over).toEqual([phone.messages[0]!.payload.tag])
    expect(phone.screen.size).toBe(1)
  })

  test('at most ten a day only take something away: a browser shows a sentence of its own when there are more', async () => {
    for (let i = 0; i < 14; i++) {
      const t = thread()
      await p.threadSays(ws, 'thread.needs_you', t)
      await p.after(1500)
      await p.threadSays(ws, 'thread.wait_over', t)
      await p.after(1500)
    }
    expect(phone.messages.filter((m) => m.payload.do === 'close')).toHaveLength(PUSH_SEND.takenBackADay)
    // the next one that shows something takes the rest with it
    await p.threadSays(ws, 'thread.needs_you', thread())
    await p.after(1500)
    expect(phone.screen.size).toBe(1)
  })
})

describe('several of one kind', () => {
  test('three finished threads are one message, and reading one of them says two', async () => {
    await p.settings(anna, { shows: 'line' })
    for (const title of ['One', 'Two', 'Voucher makes the total 0.00']) {
      await p.threadSays(ws, 'thread.finished', thread(), title)
      await p.after(1500)
    }
    expect(phone.screen.size).toBe(1)
    expect(last(phone)).toMatchObject({ title: '3 threads are finished', path: '/inbox', again: false })
    expect(last(phone).body).toContain('Voucher makes the total 0.00')
    expect(last(phone).body).toContain('2')
    const [first] = last(phone).notes
    await read(anna, { ids: [first] })
    await p.after(0)
    expect(titles(phone)).toEqual(['2 threads are finished'])
    await read(anna)
    await p.after(0)
    expect(phone.screen.size).toBe(0)
  })

  test('a finished thread closes its own question', async () => {
    const t = thread()
    await p.threadSays(ws, 'thread.needs_you', t)
    await p.after(1500)
    await p.threadSays(ws, 'thread.finished', t)
    await p.after(1500)
    expect(phone.screen.size).toBe(1)
    expect(shown(phone)[0]!.title).not.toBe((phone.messages[0]!.payload as Shown).title)
  })

  test('no more than sixty in an hour; the rest are in the app', async () => {
    for (let i = 0; i < 65; i++) await p.threadSays(ws, 'thread.needs_you', thread())
    await p.after(1500)
    expect(phone.messages).toHaveLength(PUSH_SEND.perPersonHour)
    expect((await p.messages(anna)).filter((m) => m.why === 'too_many')).toHaveLength(5)
  })
})

describe('quiet hours', () => {
  const evening = () => (p.w.clock.now += 9 * HOUR + 30 * MINUTE) // 19:30

  test('from 19:00 to 7:30 nothing comes; at 7:30 one message says what still waits', async () => {
    await p.settings(anna, { quiet: true })
    evening()
    const [done, open] = [thread(), thread()]
    for (const t of [done, open]) await p.threadSays(ws, 'thread.needs_you', t)
    await p.threadSays(ws, 'thread.finished', thread())
    await p.after(1500)
    expect(phone.messages).toHaveLength(0)
    await p.threadSays(ws, 'thread.wait_over', done)
    await p.after(11 * HOUR + 58 * MINUTE)
    expect(phone.messages).toHaveLength(0)
    await p.after(2 * MINUTE)
    expect(phone.messages).toHaveLength(1)
    expect(last(phone)).toMatchObject({ path: '/inbox' })
    expect(last(phone).body).toMatch(/1.*1/)
    expect((await p.messages(anna)).map((m) => m.status)).toEqual(['closed', 'sent', 'sent'])
    await read(anna)
    await p.after(0)
    expect(phone.screen.size).toBe(0)
  })

  test('one thing that waited says itself what it is', async () => {
    await p.settings(anna, { quiet: true, shows: 'line' })
    evening()
    const t = thread()
    asks(t)
    await p.threadSays(ws, 'thread.needs_you', t)
    await p.after(12 * HOUR)
    expect(last(phone).title).toBe('Should old exports be made again?')
    expect(last(phone).answers).toBeDefined()
  })

  test('what was read or answered during the night does not come in the morning', async () => {
    await p.settings(anna, { quiet: true })
    evening()
    await p.threadSays(ws, 'thread.needs_you', thread())
    await p.after(1500)
    await read(anna)
    await p.after(12 * HOUR)
    expect(phone.messages).toHaveLength(0)
  })

  test('turned off during the night: what waited comes at once', async () => {
    await p.settings(anna, { quiet: true })
    evening()
    await p.threadSays(ws, 'thread.needs_you', thread())
    await p.after(1500)
    expect(phone.messages).toHaveLength(0)
    await p.settings(anna, { quiet: false })
    await p.after(0)
    expect(phone.messages).toHaveLength(1)
  })

  test('a weekend is quiet until Monday 7:30', async () => {
    await p.settings(anna, { quiet: true, quietWeekend: true })
    p.w.clock.now += 4 * 24 * HOUR // Saturday 10:00
    await p.threadSays(ws, 'thread.needs_you', thread())
    await p.after(1500)
    await p.after(45 * HOUR + 29 * MINUTE) // Monday 7:29
    expect(phone.messages).toHaveLength(0)
    await p.after(MINUTE)
    expect(phone.messages).toHaveLength(1)
  })
})

describe('who is told', () => {
  const pref = (who: Person, items: Array<{ type: string; channel: string; enabled: boolean }>) => p.app.call(who, 'PUT', '/api/v1/me/notification-preferences', { items: items.map((i) => ({ orgId: null, ...i })) })

  test('a kind that the person turned off, also between the event and the message', async () => {
    expect((await pref(anna, [{ type: 'thread.finished', channel: 'push', enabled: false }])).status).toBe(200)
    await p.threadSays(ws, 'thread.finished', thread())
    await p.threadSays(ws, 'thread.needs_you', thread())
    await pref(anna, [{ type: 'thread.needs_you', channel: 'push', enabled: false }])
    await p.after(1500)
    expect(phone.messages).toHaveLength(0)
    expect((await p.messages(anna)).map((m) => m.why)).toEqual(['turned_off'])
  })

  test('a type without a kind has no switch for the phone', async () => {
    const res = await pref(anna, [{ type: 'member.joined', channel: 'push', enabled: true }])
    expect(res.status).toBe(400)
  })

  test('without the notification in the app, still on the phone', async () => {
    await pref(anna, [{ type: 'thread.needs_you', channel: 'in_app', enabled: false }])
    const t = thread()
    await p.threadSays(ws, 'thread.needs_you', t)
    await p.after(1500)
    expect(phone.screen.size).toBe(1)
    expect(last(phone).notes).toEqual([])
    await p.threadSays(ws, 'thread.wait_over', t)
    await p.after(0)
    expect(phone.screen.size).toBe(0)
  })

  test('nobody who lost the workspace, the organisation or the account since', async () => {
    const [ben, cleo, dora] = [await person('ben'), await person('cleo'), await person('dora')]
    const box = await p.workspace(anna, [ben, cleo, dora])
    const theirs = await Promise.all([ben, cleo, dora].map(async (who) => (await p.allow(who)).browser))
    await p.threadSays(box, 'thread.needs_you', thread())
    await p.w.t.admin`delete from workspace_access where workspace_id = ${box} and user_id = ${ben.userId}`
    await p.w.t.admin`delete from memberships where user_id = ${cleo.userId}`
    await p.w.t.admin`update users set disabled_at = now() where id = ${dora.userId}`
    await p.after(1500)
    expect(phone.messages).toHaveLength(1)
    expect(theirs.map((b) => b.messages.length)).toEqual([0, 0, 0])
  })

  test('nobody while the switch is off, and nothing is made then', async () => {
    await p.flag(false)
    try {
      await p.threadSays(ws, 'thread.needs_you', thread())
      await p.after(1500)
      expect(await p.messages(anna)).toEqual([])
    } finally {
      await p.flag(true)
    }
  })

  test('the switch turned off between the event and the message', async () => {
    await p.threadSays(ws, 'thread.needs_you', thread())
    await p.flag(false)
    try {
      await p.after(1500)
    } finally {
      await p.flag(true)
    }
    expect(phone.messages).toHaveLength(0)
    expect((await p.messages(anna))[0]).toMatchObject({ status: 'dropped', why: 'switch' })
  })

  test('nobody after they signed out, at once; the device says so', async () => {
    const [browser] = [phone]
    expect((await p.app.call(anna, 'POST', '/api/v1/auth/sign-out', {})).status).toBeLessThan(300)
    await p.threadSays(ws, 'thread.needs_you', thread())
    await p.after(1500)
    expect(browser.messages).toHaveLength(0)
    const again = await p.app.signIn(anna.email)
    const { devices } = (await p.app.call(again, 'GET', '/api/v1/me/push')).body
    expect(devices).toMatchObject([{ isThis: false, ended: { why: 'signed_out' } }])
  })

  test('a session that ended by time: once that something waits and to sign in, then nothing', async () => {
    p.w.clock.now += 31 * 24 * HOUR
    await p.settings(anna, { shows: 'line' }).catch(() => undefined)
    const t = thread()
    asks(t, 'Is the price of Miller secret?')
    await p.threadSays(ws, 'thread.needs_you', t, 'Prices of Miller')
    await p.after(1500)
    expect(phone.messages).toHaveLength(1)
    expect(JSON.stringify(last(phone))).not.toMatch(/Miller|secret/)
    expect(last(phone).answers).toBeUndefined()
    await p.threadSays(ws, 'thread.needs_you', thread())
    await p.after(1500)
    expect(phone.messages).toHaveLength(1)
  })

  test('somebody without a device: nothing is kept', async () => {
    const ben = await person('ben')
    const box = await p.workspace(ben)
    await p.threadSays(box, 'thread.needs_you', thread())
    expect(await p.messages(ben)).toEqual([])
  })
})

describe('the push services', () => {
  test('410: the browser gave the address up, and the device is off the list', async () => {
    phone.refuses = { status: 410 }
    await p.threadSays(ws, 'thread.needs_you', thread())
    await p.after(1500)
    const { devices } = (await p.app.call(anna, 'GET', '/api/v1/me/push')).body
    expect(devices).toMatchObject([{ ended: { why: 'gone' } }])
    phone.refuses = null
    await p.threadSays(ws, 'thread.needs_you', thread())
    await p.after(HOUR)
    expect(phone.messages).toHaveLength(0)
  })

  test('429 with a time: again at that time, not before', async () => {
    phone.refuses = { status: 429, retryAfter: '120', times: 1 }
    await p.threadSays(ws, 'thread.needs_you', thread())
    await p.after(1500)
    await p.after(100_000)
    expect(phone.messages).toHaveLength(0)
    await p.after(21_000)
    expect(phone.messages).toHaveLength(1)
  })

  test('away for an hour: it comes later; answered meanwhile: it does not', async () => {
    const other = thread()
    phone.refuses = { status: 503 }
    const t = thread()
    await p.threadSays(ws, 'thread.needs_you', t)
    await p.threadSays(ws, 'thread.needs_you', other)
    for (let i = 0; i < 12; i++) await p.after(5 * MINUTE)
    await p.threadSays(ws, 'thread.wait_over', other)
    phone.refuses = null
    for (let i = 0; i < 40; i++) await p.after(5 * MINUTE)
    expect(phone.messages.map(threadOf)).toEqual([t])
  })

  test('403: not tried again, and the other device has it', async () => {
    const other = (await p.allow(await p.app.signIn(anna.email), { kind: 'computer' })).browser
    phone.refuses = { status: 403 }
    const before = p.fake.requests
    await p.threadSays(ws, 'thread.needs_you', thread())
    for (let i = 0; i < 5; i++) await p.after(HOUR)
    expect(other.messages).toHaveLength(1)
    expect(p.fake.requests - before).toBe(2)
  })

  test('a phone that was off gets one message for each thing, and nothing that is over', async () => {
    phone.online = false
    const [a, b] = [thread(), thread()]
    for (const t of [a, a, b]) {
      await p.threadSays(ws, 'thread.needs_you', t)
      await p.after(1500)
    }
    await p.threadSays(ws, 'thread.wait_over', b)
    await p.after(HOUR)
    phone.comesOnline()
    expect(phone.messages).toHaveLength(2)
    expect(phone.screen.size).toBe(1)
  })

  test('a device that never answers is taken off after twenty messages and sixty days', async () => {
    const t = () => p.threadSays(ws, 'thread.needs_you', thread())
    const again = async () => p.app.call(await p.app.signIn(anna.email), 'GET', '/api/v1/me/push')
    for (let i = 0; i < PUSH_SEND.unanswered; i++) await t()
    await p.after(1500)
    expect((await again()).body.devices[0].ended).toBeNull()
    // the session lives on, as a person who comes back every day
    p.w.clock.now += 61 * 24 * HOUR
    await p.w.t.admin`update user_sessions set last_seen_at = ${new Date(p.w.clock.now)}, idle_expires_at = ${new Date(p.w.clock.now + 24 * HOUR)}, absolute_expires_at = ${new Date(p.w.clock.now + 24 * HOUR)} where user_id = ${anna.userId}`
    await t()
    await p.after(1500)
    expect((await again()).body.devices[0].ended).toMatchObject({ why: 'unanswered' })
  })

  test('the push service answers twice, or the job runs twice: one message', async () => {
    await p.threadSays(ws, 'thread.needs_you', thread())
    await p.after(1500)
    await p.w.t.admin`update jobs set status = 'queued', attempts = 0 where kind = 'push.send' and payload->>'message_id' in (select id::text from push_messages where user_id = ${anna.userId})`
    await p.after(1500)
    expect(phone.messages).toHaveLength(1)
  })
})

describe('an answer in the message', () => {
  const press = (who: Person, m: Shown, answer: unknown = 1) => p.app.call(who, 'POST', m.answers!.to, { answer })

  async function asked(more: Person[] = []): Promise<{ t: string; box: string }> {
    const box = await p.workspace(anna, more)
    const t = thread()
    asks(t)
    await p.settings(anna, { shows: 'line' })
    await p.threadSays(box, 'thread.needs_you', t, 'Export of the orders')
    await p.after(1500)
    return { t, box }
  }

  test('reaches the thread as the person, once, and is in the audit log without its words', async () => {
    const { t, box } = await asked()
    const m = last(phone)
    expect((await press(anna, m)).body).toEqual({ state: 'sending' })
    expect((await press(anna, m, 0)).body).toEqual({ state: 'before' })
    await p.after(0)
    expect(p.told).toEqual([{ threadId: t, waitId: `q-${t}`, answer: 1, name: expect.any(String), by: { userId: anna.userId } }])
    expect((await press(anna, m, 0)).body).toEqual({ state: 'before' })
    await p.after(HOUR)
    expect(p.told).toHaveLength(1)
    const audit = (await p.w.t.admin`select actor_id, details from audit_events where action = 'workspace.question_answered' and target_id = ${box}`) as Array<Record<string, unknown>>
    expect(audit).toEqual([{ actor_id: anna.userId, details: { thread_id: t } }])
  })

  test('two people press at the same time: one answer', async () => {
    const ben = await person('ben')
    const his = (await p.allow(ben)).browser
    await p.settings(ben, { shows: 'line' })
    await asked([ben])
    const states = (await Promise.all([press(anna, last(phone), 0), press(ben, last(his), 1), press(anna, last(phone), 1)])).map((r) => r.body.state).sort()
    expect(states).toEqual(['before', 'before', 'sending'])
    await p.after(0)
    expect(p.told).toHaveLength(1)
  })

  test('the thread went on meanwhile: the person is told that it came too late', async () => {
    const { t } = await asked()
    asks(t, 'Another question?', ['a', 'b'], 'q-other')
    expect((await press(anna, last(phone))).body).toEqual({ state: 'sending' })
    await p.after(0)
    expect(p.told).toEqual([])
    expect(phone.messages).toHaveLength(2)
    expect(last(phone)).toMatchObject({ tag: phone.messages[0]!.payload.tag, again: true })
    expect(last(phone).answers).toBeUndefined()
  })

  test('taken back already: too late, and nothing goes to the thread', async () => {
    const { t, box } = await asked()
    const m = last(phone)
    await p.threadSays(box, 'thread.wait_over', t)
    expect((await press(anna, m)).body).toEqual({ state: 'too_late' })
    await p.after(HOUR)
    expect(p.told).toEqual([])
  })

  test('the workspace is away: it is tried again, and after that the person is told', async () => {
    const { t } = await asked()
    const m = last(phone)
    p.waits.delete(t)
    expect((await press(anna, m)).body).toEqual({ state: 'sending' })
    await p.after(0)
    asks(t)
    await p.after(MINUTE)
    expect(p.told).toHaveLength(1)

    const second = await asked()
    const m2 = last(phone)
    p.waits.delete(second.t)
    await press(anna, m2)
    for (let i = 0; i < 10; i++) await p.after(MINUTE)
    expect(p.told).toHaveLength(1)
    expect(last(phone).title).not.toBe(m2.title)
    expect(last(phone).tag).toBe(m2.tag)
  })

  test("nobody else's: a colleague, a stranger, a viewer, somebody without a session or without the CSRF token", async () => {
    const ben = await person('ben')
    const { box } = await asked([ben])
    const m = last(phone)
    expect((await press(ben, m)).status).toBe(404)
    expect((await press(await p.app.signIn(p.ctx.members.B.owner.email), m)).status).toBe(404)
    expect((await p.app.call(null, 'POST', m.answers!.to, { answer: 1 })).status).toBe(401)
    expect((await p.app.call({ cookie: anna.cookie, csrfToken: 'wrong' }, 'POST', m.answers!.to, { answer: 1 })).status).toBe(403)
    for (const answer of [2, -1, 0.5, 'Yes', null]) expect((await press(anna, m, answer)).status).toBe(400)
    // the right was taken away since the message came
    await p.w.t.admin`update workspaces set owner_user_id = ${ben.userId} where id = ${box}`
    await p.w.t.admin`delete from workspace_access where workspace_id = ${box} and user_id = ${anna.userId}`
    expect((await press(anna, m)).status).toBe(403)
    await p.after(HOUR)
    expect(p.told).toEqual([])
  })

  test('the right was taken away between the press and its way to the thread', async () => {
    const { box } = await asked()
    expect((await press(anna, last(phone))).body).toEqual({ state: 'sending' })
    await p.w.t.admin`delete from workspace_access where workspace_id = ${box} and user_id = ${anna.userId}`
    await p.w.t.admin`update workspaces set owner_user_id = ${p.ctx.members.A.owner.userId} where id = ${box}`
    await p.after(0)
    expect(p.told).toEqual([])
  })

  test('a message that offered no answer takes none', async () => {
    await p.settings(anna, { shows: 'waits' })
    const t = thread()
    asks(t)
    await p.threadSays(ws, 'thread.needs_you', t)
    await p.after(1500)
    const [{ id }] = (await p.w.t.admin`select id::text as id from push_messages where user_id = ${anna.userId} order by id desc limit 1`) as [{ id: string }]
    expect((await p.app.call(anna, 'POST', `/api/v1/orgs/${p.ctx.orgA.id}/push-messages/${id}/answer`, { answer: 0 })).body).toEqual({ state: 'too_late' })
  })
})

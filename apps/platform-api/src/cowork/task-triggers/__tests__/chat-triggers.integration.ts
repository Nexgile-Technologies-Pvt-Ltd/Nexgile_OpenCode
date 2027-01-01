/**
 * AUT-2 (#2349): a message in a channel of Slack or of Microsoft Teams starts a task: one with a word, or in Slack one that somebody marks with an emoji.
 * The made-up services tell what the real ones tell, and are asked what the real ones are asked.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { ShownTaskTrigger, TaskTriggerOf, TaskTriggerTried } from '@nexgile/platform-client'
import { type Account, chatWorld, type ChatFake, type ChatWorld, hours, type Room, type Spot } from '../../../../test/helpers/chat-world.ts'
import { slackChat } from '../../../../test/helpers/slack-chat.ts'
import { type TeamsChat, teamsChat } from '../../../../test/helpers/teams-chat.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import type { FlagKey } from '../../../flags/registry.ts'
import { chatEnvOf } from '../../chat/jobs.ts'
import { CHATS_JOB } from '../chats-queue.ts'
import { triggersWorld, type TriggersWorld } from './triggers-world.ts'

setDefaultTimeout(90_000)
const MINUTE = 60_000

type Message = TaskTriggerOf<'chat_message'>
type Marked = TaskTriggerOf<'chat_marked'>

for (const { name, make, title } of [
  { name: 'slack', title: 'Slack', make: slackChat as (now: () => number) => Promise<ChatFake> },
  { name: 'teams', title: 'Microsoft Teams', make: teamsChat as (now: () => number) => Promise<ChatFake> },
]) {
  describe(`a message in ${title}`, () => {
    let T: TriggersWorld
    let W: ChatWorld
    let who: ChatWorld['who']
    let n = 0
    beforeAll(async () => {
      T = await triggersWorld(`chat${name}`)
      W = await chatWorld(`chat${name}`, make, { w: T.w, c: T.c })
      // the app of the workspaces has the same chat programs as the one that hears them
      const env = chatEnvOf(T.app.deps)
      ;(env.kinds as Map<string, typeof W.fake.kind>).set(name, W.fake.kind)
      Object.assign(env.kindDeps, W.env.kindDeps)
      await flag('cloud.chat_programs', true)
      who = W.who
      for (const one of ['owner', 'admin'] as const) await W.link(who[one], T.P[one])
    }, 120_000)
    afterAll(async () => {
      await W?.close()
      await T?.close()
    })
    beforeEach(() => void (W.errors.length = 0))

    /** The app of the workspaces remembers the switches by itself. */
    async function flag(key: FlagKey, on: boolean): Promise<void> {
      await W.flag(key, on)
      await T.app.deps.flags.refresh()
      await T.app.deps.flags.refresh()
    }
    interface Place {
      room: Room
      id: string
    }
    /** A channel with the bot in it, and the owner of the workspaces, whose account is linked. */
    async function channel(o: { isClosed?: boolean; people?: Account[] } = {}): Promise<Place> {
      const room = await W.newRoom(`room-${++n}-`, o.isClosed ?? false)
      // an app comes into a team of Teams first, and then into a private channel of it
      if (o.isClosed && name === 'teams') await W.hear((W.fake as unknown as TeamsChat).does('install', { person: 'adam', in: room.name.replace(/ \/ .*/, '/General') }))
      const people = o.people ?? [who.owner]
      for (const one of people) await W.fake.moves!(one, room, true)
      // in a new channel of Slack is everybody
      if (o.isClosed) for (const one of [who.owner, who.admin]) if (!people.includes(one)) await W.fake.moves!(one, room, false)
      await W.hear(W.fake.added(room))
      return { room, id: (await W.room(room)).id }
    }
    const spot = ({ room }: Place): Spot => W.fake.thread(room, `t${++n}`)
    const choices = async (person: Person = T.P.owner, of = 'chat_rooms', q = ''): Promise<Array<{ value: string; name: string; more: string | null; system: string | null }>> => {
      const ws = await T.tasks()
      return T.must(await T.s.call(person, 'GET', `${T.s.path(ws, 't1', '/triggers/choices')}?of=${of}${q ? `&q=${encodeURIComponent(q)}` : ''}`)).choices
    }
    /** A task that waits there. The list is asked first, as the form does: it says which channels the person reads. */
    async function waits(at: Place, more: Partial<Omit<Message, 'type'>> | (Partial<Omit<Marked, 'type'>> & { marks: string[] }) = {}): Promise<{ ws: string; trigger: ShownTaskTrigger }> {
      await choices()
      const ws = await T.tasks()
      const trigger = 'marks' in more ? { type: 'chat_marked' as const, roomId: at.id, ...more } : { type: 'chat_message' as const, roomId: at.id, words: ['error'], ...more }
      const added = await T.add(ws, 't1', trigger as Message)
      T.later(1_000)
      return { ws, trigger: added }
    }
    const says = async (by: Account, at: Spot, text: string, more: Partial<Parameters<ChatFake['write']>[0]> = {}): Promise<void> => {
      T.later(1_000)
      await W.hear(W.fake.write({ by, in: at, text, aside: true, ...more }))
    }
    const titles = (ws: string): string[] => T.runs(ws).map((one) => one.title ?? '')
    const line = async (ws: string): Promise<ShownTaskTrigger> => (await T.overview(ws, 't1')).triggers![0]!
    const jobs = async (): Promise<Array<{ payload: Record<string, unknown> }>> => (await T.w.t.admin`select payload from jobs where kind = ${CHATS_JOB} and org_id = ${T.A} order by created_at`) as never

    test('with a word starts the task once, with what a run needs to know, and says why', async () => {
      const at = await channel()
      const { ws } = await waits(at, { words: ['Error', 'broken'] })
      const here = spot(at)
      await says(who.mia, here, 'The checkout is BROKEN since the release\nIt happens with every voucher & card')
      await T.settle()
      expect(titles(ws)).toEqual(['The checkout is BROKEN since the release'])
      const fields = T.fields(T.runs(ws)[0])
      expect(fields).toMatchObject({
        trigger: 'chat_message', happened: 'a message in a channel with a word', author: who.mia.name, system: name, channel: at.room.name, text: 'The checkout is BROKEN since the release\nIt happens with every voucher & card',
      })
      expect(fields.link).toMatch(/^https?:\/\//)
      expect(Math.abs(Date.parse(fields.written!) - T.w.clock.now)).toBeLessThan(MINUTE)
      const { messages } = await T.overview(ws, 't1')
      expect(messages![0]!.trigger).toMatchObject({ type: 'chat_message', number: 1, why: [{ filter: 'words', found: ['broken'] }] })
      expect(messages![0]!.trigger!.why).toHaveLength(1)
    })

    test('without a word is nobody\'s business: no job, no row, no word of it anywhere', async () => {
      const at = await channel()
      const { ws } = await waits(at)
      const [before, rows] = [(await jobs()).length, await W.events()]
      await says(who.mia, spot(at), 'Lunch at twelve?')
      expect([(await jobs()).length, await W.events()]).toEqual([before, rows])
      await says(who.mia, spot(at), 'An error-prone secret plan')
      await T.settle()
      expect(titles(ws)).toEqual(['An error-prone secret plan'])
      // the job knew its number alone
      expect(JSON.stringify(await jobs())).not.toContain('secret plan')
      expect(await W.events()).toBe(rows)
    })

    test('that is told twice, or by two programs at once, starts one run', async () => {
      const at = await channel()
      const { ws } = await waits(at)
      T.later(1_000)
      const sent = await W.fake.write({ by: who.mia, in: spot(at), text: 'An error', aside: true })
      await Promise.all([W.post(sent), W.post(sent), W.post(sent)])
      await T.settle()
      await W.post(sent)
      await T.settle()
      expect(titles(ws)).toEqual(['An error'])
    })

    test('for which two triggers of a task wait starts it once; two tasks start both', async () => {
      const at = await channel()
      await choices()
      const ws = await T.tasks(['t1', 't2'])
      for (const [task, words] of [['t1', ['checkout']], ['t1', ['error']], ['t2', ['error']]] as const) await T.add(ws, task, { type: 'chat_message', roomId: at.id, words: [...words] })
      await says(who.mia, spot(at), 'An error in the checkout')
      await T.settle()
      expect([T.runs(ws, 't1').length, T.runs(ws, 't2').length]).toEqual([1, 1])
    })

    test('that names the bot is a task by itself and starts none that waits', async () => {
      const at = await channel()
      const { ws } = await waits(at)
      await says(who.mia, spot(at), 'look at this error', { aside: false })
      await T.settle()
      expect(titles(ws)).toEqual([])
    })

    test('of a guest starts nothing', async () => {
      const at = await channel()
      const { ws } = await waits(at)
      await says({ id: `new:guest-${++n}`, name: `Gerd G${n}` }, spot(at), 'an error', { stranger: 'guest' })
      await T.settle()
      expect(titles(ws)).toEqual([])
    })

    test('that is an answer in a thread starts something only when the trigger asks for it', async () => {
      const at = await channel()
      const [plain, all] = [await waits(at), await waits(at, { replies: true })]
      const here = spot(at)
      await says(who.mia, here, 'Something is strange')
      await says(who.mia, here, 'There is an error in the log')
      await T.settle()
      expect([titles(plain.ws), titles(all.ws)]).toEqual([[], ['There is an error in the log']])
    })

    test('that was changed or deleted before it was read starts nothing; one that gets its word later neither', async () => {
      const at = await channel()
      const { ws } = await waits(at)
      T.later(1_000)
      const [a, b] = [spot(at), spot(at)]
      await W.post(await W.fake.write({ by: who.mia, in: a, text: 'an error', aside: true, key: `a${n}` }))
      await W.post(await W.fake.edit({ by: who.mia, in: a, text: 'all is well', key: `a${n}` }))
      await W.post(await W.fake.write({ by: who.mia, in: b, text: 'an error too', aside: true, key: `b${n}` }))
      await W.post(await W.fake.erase({ by: who.mia, in: b, key: `b${n}` }))
      await T.settle()
      expect(titles(ws)).toEqual([])
      const c = spot(at)
      await says(who.mia, c, 'nothing yet', { key: `c${n}` })
      await W.hear(W.fake.edit({ by: who.mia, in: c, text: 'an error now', key: `c${n}` }))
      await T.settle()
      expect(titles(ws)).toEqual([])
    })

    test('from before the trigger, or a day old, is no news', async () => {
      const at = await channel()
      T.later(1_000)
      const early = await W.fake.write({ by: who.mia, in: spot(at), text: 'an early error', aside: true })
      T.later(MINUTE)
      const { ws } = await waits(at)
      await W.post(early)
      await T.settle()
      expect(titles(ws)).toEqual([])
      T.later(1_000)
      const late = await W.fake.write({ by: who.mia, in: spot(at), text: 'a late error', aside: true, at: new Date(T.w.clock.now) })
      await W.post(late)
      T.later(hours(25))
      await T.signInAgain()
      await T.settle()
      expect(titles(ws)).toEqual([])
    })

    test('when the chat program is away the job waits and comes back', async () => {
      const at = await channel()
      const { ws } = await waits(at)
      T.later(1_000)
      await W.post(await W.fake.write({ by: who.mia, in: spot(at), text: 'an error while it was away', aside: true }))
      const world = (W.fake as unknown as Record<string, { fault(o: object): void }>)[name]!
      world.fault(name === 'slack' ? { fault: 'error_500', service: 'slack', path: '/api/conversations.replies' } : { fault: 'error_500', service: 'microsoft', path: '/v1.0/teams' })
      await T.settle({ waits: false })
      expect(titles(ws)).toEqual([])
      const [row] = (await T.w.t.admin`select attempts, run_at from jobs where kind = ${CHATS_JOB} and org_id = ${T.A} and status = 'queued'`) as unknown as Array<{ attempts: number; run_at: Date }>
      expect(row!.attempts).toBe(1)
      expect(row!.run_at.getTime()).toBeGreaterThan(T.w.clock.now)
      await T.settle()
      expect(titles(ws)).toEqual(['an error while it was away'])
    })

    test('nobody asks the chat program for a message when it is paused, or the feature is off, by then', async () => {
      const at = await channel()
      const { ws } = await waits(at)
      const pause = async (paused: boolean) => {
        const [row] = (await T.w.t.admin`select version from cowork_chat_programs where id = ${W.programId}`) as unknown as Array<{ version: number }>
        expect((await W.api(T.P.admin, 'PATCH', `/chat-programs/${W.programId}`, { paused, version: row!.version })).status).toBe(200)
      }
      for (const [off, on] of [[() => pause(true), () => pause(false)], [() => flag('cloud.start_outside', false), () => flag('cloud.start_outside', true)]] as const) {
        T.later(1_000)
        await W.post(await W.fake.write({ by: who.mia, in: spot(at), text: 'an error in between', aside: true }))
        await off()
        // it would answer with an error, and the job would wait for a better time
        const world = (W.fake as unknown as Record<string, { fault(o: object): void; clearFaults(): void }>)[name]!
        world.fault(name === 'slack' ? { fault: 'error_500', service: 'slack', path: '/api/', times: 50 } : { fault: 'error_500', service: 'microsoft', path: '/v1.0/', times: 50 })
        await T.settle({ waits: false })
        expect(((await T.w.t.admin`select count(*)::int as n from jobs where kind = ${CHATS_JOB} and org_id = ${T.A} and status = 'queued'`) as unknown as Array<{ n: number }>)[0]!.n).toBe(0)
        world.clearFaults()
        await on()
        await T.settle()
        expect(titles(ws)).toEqual([])
      }
    })

    // a channel of Teams is read once a second, and the platform waits that second
    const many = name === 'slack' ? 40 : 12
    test(`${many} messages at once start each once, or say why not`, async () => {
      const at = await channel()
      const { ws } = await waits(at)
      T.later(1_000)
      const sent = []
      for (let i = 0; i < many; i++) sent.push(await W.fake.write({ by: who.mia, in: spot(at), text: `error number ${i}`, aside: true }))
      const began = performance.now()
      const answers = await Promise.all(sent.map((one) => W.post(one)))
      expect(answers.every(({ status }) => status === 200)).toBe(true)
      expect(performance.now() - began).toBeLessThan(10_000)
      await T.settle()
      const { messages } = await T.overview(ws, 't1')
      const rows = (await T.w.t.admin`select title, state, reason from cowork_task_messages where workspace_id = ${ws}`) as unknown as Array<{ title: string; state: string; reason: string | null }>
      expect(messages!.length).toBeGreaterThan(0)
      expect(new Set(rows.map((one) => one.title)).size).toBe(many)
      expect(rows).toHaveLength(many)
      expect(rows.filter((one) => one.reason !== null).every((one) => one.reason === 'limit_hour')).toBe(true)
    })

    // ── whose rights count ──────────────────────────────────────────────────────────

    test('a closed channel is offered to those who read it there, and heard for them only as long as they do', async () => {
      const at = await channel({ isClosed: true })
      expect((await choices()).map((one) => one.value)).toContain(at.id)
      // the administrator is not in it, and in another one
      const both = await channel({ people: [who.admin] })
      const ws = await T.tasks()
      await T.own(ws, T.P.admin)
      const admins = T.must(await T.s.call(T.P.admin, 'GET', `${T.s.path(ws, 't1', '/triggers/choices')}?of=chat_rooms`)).choices.map((one: { value: string }) => one.value)
      expect([admins.includes(at.id), admins.includes(both.id)]).toEqual([false, true])
      const refused = await T.s.call(T.P.admin, 'POST', T.s.path(ws, 't1', '/triggers'), { trigger: { type: 'chat_message', roomId: at.id, words: ['error'] } })
      expect([refused.status, refused.body.error?.details?.[0]?.path]).toEqual([400, 'body.trigger.roomId'])
      const mine = await waits(at)
      if (name === 'teams') return // no bot hears what is said in a private channel of Teams
      await says(who.owner, spot(at), 'an error in here')
      await T.settle()
      expect(titles(mine.ws)).toEqual(['an error in here'])
      await W.fake.moves!(who.mia, at.room, true)
      await W.fake.moves!(who.owner, at.room, false)
      T.later(11 * MINUTE)
      await says(who.mia, spot(at), 'an error behind their back')
      await T.settle()
      expect(titles(mine.ws)).toEqual(['an error in here'])
      expect((await line(mine.ws)).problem).toBe('rights')
      // whoever sees the task, and neither reads the channel nor looks after the chat programs, is not told its name
      expect((await T.overview(mine.ws, 't1', T.P.editor)).triggers![0]).toMatchObject({ type: 'chat_message', problem: 'rights', source: null, trigger: null })
      await W.fake.moves!(who.owner, at.room, true)
      T.later(11 * MINUTE)
      await says(who.mia, spot(at), 'an error once more')
      await T.settle()
      expect(titles(mine.ws)).toEqual(['an error in here', 'an error once more'])
      expect((await line(mine.ws)).problem).toBeNull()
    })

    test('whoever has no account there chooses no channel, and a channel of another organisation is none', async () => {
      const at = await channel()
      const ws = await T.tasks()
      await T.own(ws, T.P.editor)
      expect(T.must(await T.s.call(T.P.editor, 'GET', `${T.s.path(ws, 't1', '/triggers/choices')}?of=chat_rooms`)).choices).toEqual([])
      const refused = await T.s.call(T.P.editor, 'POST', T.s.path(ws, 't1', '/triggers'), { trigger: { type: 'chat_message', roomId: at.id, words: ['error'] } })
      expect(refused.status).toBe(400)
      expect(refused.text).toContain('your account is not connected')
      const theirs = await T.s.call(T.P.owner, 'POST', T.s.path(await T.tasks(), 't1', '/triggers'), { trigger: { type: 'chat_message', roomId: crypto.randomUUID(), words: ['error'] } })
      expect([theirs.status, theirs.body.error?.details?.[0]?.path]).toEqual([400, 'body.trigger.roomId'])
    })

    test('the settings of the channel say who may start something there', async () => {
      const at = await channel()
      const { ws } = await waits(at)
      const set = async (change: object) => {
        const { version } = await W.room(at.room)
        expect((await W.api(T.P.admin, 'PATCH', `/chat-rooms/${at.id}`, { ...change, version })).status).toBe(200)
      }
      await set({ who: 'people', people: [T.P.admin.userId] })
      expect((await line(ws)).problem).toBe('rights')
      await says(who.mia, spot(at), 'an error')
      await T.settle()
      expect(titles(ws)).toEqual([])
      expect((await choices()).map((one) => one.value)).not.toContain(at.id)
      await set({ who: 'people', people: [T.P.owner.userId] })
      expect((await line(ws)).problem).toBeNull()
      await says(who.mia, spot(at), 'an error now')
      await T.settle()
      expect(titles(ws)).toEqual(['an error now'])
    })

    test('the page says why it hears nothing: paused, out of the channel, without a right, without an account, switched off', async () => {
      const at = await channel()
      const { ws } = await waits(at)
      const problem = async () => (await line(ws)).problem
      const quiet = async (text: string) => {
        await says(who.mia, spot(at), text)
        await T.settle()
        expect([text, titles(ws)]).toEqual([text, []])
      }
      const admin = T.w.t.admin
      const program = async (paused: boolean) => {
        const [row] = (await admin`select version from cowork_chat_programs where id = ${W.programId}`) as unknown as Array<{ version: number }>
        expect((await W.api(T.P.admin, 'PATCH', `/chat-programs/${W.programId}`, { paused, version: row!.version })).status).toBe(200)
      }
      expect(await problem()).toBeNull()
      await program(true)
      expect(await problem()).toBe('paused')
      await quiet('an error while it is paused')
      await program(false)
      await admin`update cowork_chat_programs set missing_rights = ${name === 'slack' ? '{channels:history}' : `{ChannelMessage.Read.Group@${at.room.id.split('/')[0]}}`}::text[] where id = ${W.programId}`
      expect(await problem()).toBe('missing_right')
      await quiet('an error without a right')
      await admin`update cowork_chat_programs set missing_rights = '{}', problem = 'login', problem_word = 'invalid_auth', problem_at = now() where id = ${W.programId}`
      expect(await problem()).toBe('not_connected')
      await admin`update cowork_chat_programs set problem = null, problem_word = null, problem_at = null where id = ${W.programId}`
      await admin`update cowork_chat_accounts set user_id = null, linked_at = null where program_id = ${W.programId} and user_id = ${T.P.owner.userId}`
      expect(await problem()).toBe('not_linked')
      await quiet('an error of nobody')
      await W.link(who.owner, T.P.owner)
      expect(await problem()).toBeNull()
      for (const key of ['cloud.chat_programs', 'cloud.start_outside'] as const) {
        await flag(key, false)
        expect([key, await problem()]).toEqual([key, 'off'])
        await flag(key, true)
      }
      await W.hear(W.fake.removed(at.room))
      expect(await problem()).toBe('not_connected')
    })

    // ── the form ──────────────────────────────────────────────────────────

    test('what is offered depends on the person: ready, their own account first, or ask', async () => {
      const ws = await T.tasks()
      const offer = async (person: Person) => T.must(await T.s.call(person, 'GET', T.s.path(ws, 't1', '/triggers/offer'))).triggers.filter((one: { type: string }) => one.type.startsWith('chat_'))
      expect(await offer(T.P.owner)).toEqual([
        { type: 'chat_message', state: 'ready', connected: [name] },
        name === 'slack' ? { type: 'chat_marked', state: 'ready', connected: ['slack'] } : { type: 'chat_marked', state: 'connect', connected: [] },
      ])
      await T.own(ws, T.P.editor)
      expect((await offer(T.P.editor)).map((one: { state: string }) => one.state)).toEqual(['link', name === 'slack' ? 'link' : 'ask'])
      await flag('cloud.chat_programs', false)
      expect(await offer(T.P.editor)).toEqual([])
      await flag('cloud.chat_programs', true)
    })

    test('the list finds a channel by a part of its name, with its workspace', async () => {
      const at = await channel()
      const found = await choices(T.P.owner, 'chat_rooms', at.room.name.slice(0, at.room.name.indexOf('/') < 0 ? undefined : at.room.name.indexOf(' /')).toUpperCase())
      // a team has its channel General too
      expect(found).toHaveLength(name === 'slack' ? 1 : 2)
      const mine = found.find((one) => one.value === at.id)!
      expect(mine).toMatchObject({ name: at.room.name, system: name })
      expect(mine.more).toBeTruthy()
      expect((await choices(T.P.owner, 'chat_rooms_marks')).length > 0).toBe(name === 'slack')
      expect(await choices(T.P.owner, 'chat_rooms', '100%_no')).toEqual([])
    })

    test('"Try it" shows the last message and what of it matches, and starts nothing', async () => {
      const at = await channel()
      await choices()
      const ws = await T.tasks()
      const tried = async (more: Partial<Message> = {}): Promise<TaskTriggerTried> => {
        // a channel of Teams is read once a second
        T.later(MINUTE)
        return T.must(await T.s.call(T.P.owner, 'POST', T.s.path(ws, 't1', '/triggers/try'), { trigger: { type: 'chat_message', roomId: at.id, words: ['error'], ...more } }))
      }
      expect(await tried()).toMatchObject({ from: 'example', at: null, starts: true })
      await says(who.mia, spot(at), 'An error in the cart')
      T.later(MINUTE)
      expect(await tried()).toMatchObject({ from: 'event', title: 'An error in the cart', starts: true, matched: [{ filter: 'words', found: ['error'] }], missed: [] })
      expect(await tried({ words: ['voucher'] })).toMatchObject({ from: 'event', starts: false, matched: [], missed: [{ filter: 'words', found: ['An error in the cart'] }] })
      await T.settle()
      expect(titles(ws)).toEqual([])
      const closed = await channel({ isClosed: true, people: [who.mia] })
      const refused = await T.s.call(T.P.owner, 'POST', T.s.path(ws, 't1', '/triggers/try'), { trigger: { type: 'chat_message', roomId: closed.id, words: ['error'] } })
      expect(refused.status).toBe(400)
    })

    if (name === 'teams') {
      test('no emoji: Teams tells a bot of those on its own messages alone', async () => {
        const at = await channel()
        await choices()
        const refused = await T.s.call(T.P.owner, 'POST', T.s.path(await T.tasks(), 't1', '/triggers'), { trigger: { type: 'chat_marked', roomId: at.id, marks: ['bug'] } })
        expect(refused.status).toBe(400)
        expect(refused.text).toContain('does not say who marks a message')
      })
      return
    }

    // ── an emoji ──────────────────────────────────────────────────────────

    const marks = async (by: Account, here: Spot, key: string, mark: string, more: { stranger?: 'guest' | 'other_company' | 'bot' } = {}): Promise<void> => {
      T.later(1_000)
      await W.hear(W.fake.mark!(by, { in: here, key, mark, ...more }))
    }

    test('that somebody marks starts the task once, whoever wrote it and however many signs it has', async () => {
      const at = await channel()
      const { ws } = await waits(at, { marks: [':bug:', 'eyes'] })
      const here = spot(at)
      await says(who.mia, here, 'Something is wrong with the vouchers', { key: 'm1' })
      await marks(who.ravi, here, 'm1', 'tada')
      await T.settle()
      expect(titles(ws)).toEqual([])
      await marks(who.dana, here, 'm1', 'bug')
      await marks(who.ravi, here, 'm1', 'eyes')
      await T.settle()
      expect(titles(ws)).toEqual(['Something is wrong with the vouchers'])
      expect(T.fields(T.runs(ws)[0])).toMatchObject({ mark: 'bug', markedBy: who.dana.name, author: who.mia.name, trigger: 'chat_marked' })
      const { messages, triggers } = await T.overview(ws, 't1')
      expect(messages![0]!.trigger!.why).toEqual([{ filter: 'marks', found: ['bug'] }])
      expect(triggers![0]!.trigger).toMatchObject({ marks: ['bug', 'eyes'] })
    })

    test('an old message that is marked today is news; a sign with another skin is the same', async () => {
      const at = await channel()
      const here = spot(at)
      await says(who.mia, here, 'An old wish', { key: 'old' })
      T.later(hours(30))
      await T.signInAgain()
      const { ws } = await waits(at, { marks: ['wave'] })
      await marks(who.dana, here, 'old', 'wave::skin-tone-3')
      await T.settle()
      expect(titles(ws)).toEqual(['An old wish'])
    })

    test('a sign of the day before yesterday is no news when it is heard of only now', async () => {
      const at = await channel()
      const { ws } = await waits(at, { marks: ['bug'] })
      const here = spot(at)
      await says(who.mia, here, 'Something is wrong', { key: 'late' })
      T.later(1_000)
      const sent = await W.fake.mark!(who.dana, { in: here, key: 'late', mark: 'bug' })
      await W.post(sent)
      T.later(hours(25))
      await T.signInAgain()
      await T.settle()
      expect(titles(ws)).toEqual([])
    })

    test('the page says it when the chat program refuses to show the message', async () => {
      const at = await channel()
      const { ws } = await waits(at)
      const { slack } = W.fake as unknown as { slack: { do(service: string, command: string, input: object): Promise<unknown>; state(service: string): { app: { scopes: string[] } } } }
      const { scopes } = slack.state('slack').app
      T.later(1_000)
      const sent = await W.fake.write({ by: who.mia, in: spot(at), text: 'an error that nobody can read', aside: true })
      await slack.do('slack', 'app', { scopes: scopes.filter((one) => one !== 'channels:history') })
      try {
        await W.post(sent)
        await T.settle()
        expect(titles(ws)).toEqual([])
        expect((await line(ws)).problem).toBe('missing_right')
      } finally {
        await slack.do('slack', 'app', { scopes })
        await T.w.t.admin`update cowork_chat_programs set missing_rights = '{}' where id = ${W.programId}`
      }
    })

    test('a sign of a guest, one that is gone again, and one on a message without the words start nothing', async () => {
      const at = await channel()
      const { ws } = await waits(at, { marks: ['bug'], words: ['checkout'] })
      const [a, b] = [spot(at), spot(at)]
      await says(who.mia, a, 'The checkout is slow', { key: 'a' })
      await says(who.mia, b, 'The lunch is slow', { key: 'b' })
      await marks({ id: `new:g${++n}`, name: `Gast ${n}` }, a, 'a', 'bug', { stranger: 'guest' })
      await marks(who.dana, b, 'b', 'bug')
      T.later(1_000)
      const sent = await W.fake.mark!(who.dana, { in: a, key: 'a', mark: 'bug' })
      const slack = (W.fake as unknown as { slack: { do(service: string, command: string, input: object): Promise<unknown> }; keyOf(account: Account): string })
      const state = (W.fake as unknown as { state(): { channels: Array<{ id: string; messages: Array<{ ts: string; text: string }> }> } }).state()
      const { ts } = state.channels.find((one) => one.id === at.room.id)!.messages.find((one) => one.text === 'The checkout is slow')!
      await slack.slack.do('slack', 'react', { person: slack.keyOf(who.dana), channel: at.room.id, ts, reaction: 'bug', remove: true })
      // the guest's is still on it, and counts for nobody
      await W.post(sent)
      await T.settle()
      expect(titles(ws)).toEqual([])
    })

    test('another program counts only where the trigger says so; what it wrote into its attachments is found', async () => {
      const at = await channel()
      const [plain, all] = [await waits(at), await waits(at, { programs: true })]
      const marked = await waits(at, { marks: ['bug'] })
      T.later(1_000)
      await W.hear(W.fake.program!('Shop errors', at.room, { key: 'p1', attachments: [{ title: 'TypeError in the cart', text: 'An error of 14 people', fields: [{ title: 'Release', value: '4.2' }] }] }))
      await T.settle()
      expect([titles(plain.ws), titles(all.ws)]).toEqual([[], ['TypeError in the cart']])
      // where nobody waits for programs, their messages are no work
      const quiet = await channel()
      await waits(quiet)
      const before = (await jobs()).length
      await W.hear(W.fake.program!('Shop errors', quiet.room, { attachments: [{ title: 'One more error' }] }))
      expect((await jobs()).length).toBe(before)
      expect(T.fields(T.runs(all.ws)[0])).toMatchObject({ author: 'Shop errors', text: 'TypeError in the cart\nAn error of 14 people\nRelease: 4.2' })
      const { messages } = await T.overview(all.ws, 't1')
      expect(messages![0]!.trigger!.why).toEqual([{ filter: 'words', found: ['error'] }, { filter: 'programs', found: ['Shop errors'] }])
      // somebody of the company looks at it and marks it
      const here = spot(at)
      await marks(who.dana, here, 'p1', 'bug')
      await T.settle()
      expect(titles(marked.ws)).toEqual(['TypeError in the cart'])
      expect(await W.events()).toBeGreaterThan(0)
      expect(JSON.stringify((await T.w.t.admin`select content, key from cowork_chat_events where program_id = ${W.programId} and content is not null`) as unknown)).not.toContain('TypeError')
    })
  })
}

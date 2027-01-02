/**
 * What must hold for a workstream that lives in a channel (AUT-8), with each chat program that has channels: the same tests run with the made-up Slack and
 * the made-up Microsoft Teams, and with the real part of the workspace behind them (`workstream-workspace.ts`). A test does what people do, and looks at
 * what they see, what the coordinator read, and what came of it.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { RunnerCallError } from '../../src/modules/runners/call-runner.ts'
import { reportsDue } from '../../src/cowork/chat/workstreams/report.ts'
import { registerWorkstreamNews } from '../../src/cowork/chat/workstreams/news.ts'
import { ApiError } from '../../src/http/errors.ts'
import { useBudgets } from '../../src/modules/usage/budget-gate.ts'
import { chatWorld, hours, type Account, type ChatFake, type ChatWorld, type Room, type Shown, type Spot } from './chat-world.ts'
import { addMember, type Person } from './two-orgs.ts'
import { workstreamWorkspaces, type Workstream, type WorkstreamWorkspaces } from './workstream-workspace.ts'

const MINUTE = 60_000
const MONDAY = { every: 'week', day: 1, at: '09:00', timeZone: 'Europe/London' } as const

export function chatWorkstreamsSuite<F extends ChatFake>(tag: string, make: (now: () => number) => F | Promise<F>): void {
  let W: ChatWorld<F>
  let R: WorkstreamWorkspaces
  let who: ChatWorld['who']
  /** Dana's, in which Adam and Olivia work too, and Ravi does not. */
  let workspace = ''
  let unwatch = () => {}
  let n = 0
  beforeAll(async () => {
    W = await chatWorld(tag, make)
    who = W.who
    for (const name of ['owner', 'admin', 'dana', 'ravi', 'viewer'] as const) await W.link(who[name], W.T.P[name])
    await W.flag('cloud.workstream_goal', true)
    R = await workstreamWorkspaces(W.T)
    unwatch = registerWorkstreamNews(W.env)
    workspace = await W.T.workspace(W.T.P.dana, [W.T.repos.app.id], { name: 'shop', editors: [W.T.P.admin, W.T.P.owner], viewers: [W.T.P.viewer] })
  }, 120_000)
  afterAll(async () => {
    unwatch()
    R?.close()
    await W?.close()
  })
  /** Weeks go by, and nobody has to sign in again. */
  const signedIn = async (): Promise<void> => {
    const until = new Date(W.T.w.clock.now + 24 * 7 * hours(24))
    await W.T.w.t.admin`update user_sessions set last_seen_at = ${new Date(W.T.w.clock.now)}, idle_expires_at = ${until}, absolute_expires_at = ${until}`
  }
  beforeEach(async () => {
    await signedIn()
    // and what an address may ask for in a minute is not used up by the test before
    W.T.w.clock.now += 2 * MINUTE
    W.errors.length = W.approvals.length = R.read.length = R.answers.length = R.toThreads.length = R.calls.length = 0
    W.answersApproval.with = 'taken'
    R.away = null
  })

  // ── what the tests say ──────────────────────────────────────────────────────────
  type Home = { id: string; version: number; held: string | null; nextAt: string; owner: { displayName: string | null } | null; lastAt: string | null; workstream: { name: string; isPaused: boolean } }
  interface Lives { of: Workstream; in: Room; roomId: string; home: Home }
  async function channel(o: { isClosed?: boolean; shows?: { reports?: boolean; code?: boolean; cost?: boolean }; who?: string } = {}): Promise<{ in: Room; roomId: string }> {
    const where = await W.newRoom(`build-${tag}-${++n}`, o.isClosed === true)
    await W.hear(W.fake.added(where))
    const { id, version } = await W.room(where)
    const { isClosed: _, ...rest } = o
    if (Object.keys(rest).length > 0) expect((await W.api(W.T.P.admin, 'PATCH', `/chat-rooms/${id}`, { ...rest, version })).status).toBe(200)
    return { in: where, roomId: id }
  }
  const connect = (roomId: string, of: Workstream, by: Person = W.T.P.admin, when: object = MONDAY) =>
    W.api(by, 'POST', '/chat-workstreams', { roomId, workspaceId: of.workspaceId, projectId: of.projectId, ...when })
  /** A workstream that lives in a channel of its own. */
  async function lives(o: Parameters<typeof channel>[0] & { name?: string; when?: object; by?: Person; also?: Lives } = {}): Promise<Lives> {
    const { name = `Faster builds ${n + 1}`, when = MONDAY, by, also, ...rest } = o
    const there = also ?? (await channel(rest))
    const of = R.workstream(workspace, name)
    const made = await connect(there.roomId, of, by, when)
    expect([made.status, made.text.slice(0, 300)]).toEqual([200, expect.any(String)])
    await flow()
    return { of, in: there.in, roomId: there.roomId, home: made.body.item as Home }
  }
  const homes = async (): Promise<Home[]> => (await W.api(W.T.P.admin, 'GET', '/chat-workstreams')).body.items as Home[]
  const home = async (l: Lives): Promise<Home> => (await homes()).find(({ id }) => id === l.home.id)!
  /** All that the workspace has to tell arrives, and the bot has said what comes of it. */
  async function flow(): Promise<void> {
    await W.settle()
    await R.news()
    await W.settle()
  }
  const says = async (by: Account, at: Spot, text: string, more: Partial<Parameters<ChatFake['write']>[0]> = {}): Promise<void> => {
    W.T.w.clock.now += 1_000
    await W.hear(W.fake.write({ by, in: at, text, ...more }))
    await flow()
  }
  const press = async (by: Account, at: Spot, shown: Shown, label: string): Promise<void> => {
    W.T.w.clock.now += 1_000
    await W.hear(W.fake.press(by, at, shown, label))
    await flow()
  }
  /** What the bot said in the channel by itself, but for its hello. */
  const begun = (room: Room): Shown[] => W.fake.begun!(room).filter(({ text }) => !text.startsWith('Hello. Name me'))
  const lastOf = (room: Room): Shown => begun(room).at(-1)!
  /** What stands below a message of the bot. */
  const below = (room: Room, root: Shown): Shown[] => W.fake.shown(W.fake.under!(room, root)).filter(({ id }) => id !== root.id)
  const labels = (one: Shown): string[] => one.buttons.map((b) => b.label)
  const all = (at: Spot): string => W.fake.shown(at).map(({ text }) => text).join('\n---\n')
  const pull = (number: number, state: 'open' | 'merged') => ({ number, repo: 'a/shop', url: `https://github.com/a/shop/pull/${number}`, state, checks: 'passing', review: 'none', at: new Date(W.T.w.clock.now).toISOString() })
  let spots = 0
  const spot = (l: Pick<Lives, 'in'>): Spot => W.fake.thread(l.in, `s${++spots}`)
  /** Time goes to the next summary of this home, and a bit further. */
  async function summary(l: Lives): Promise<Shown[]> {
    await flow()
    const before = new Set(begun(l.in).map(({ id }) => id))
    W.T.w.clock.now = Math.max(W.T.w.clock.now, Date.parse((await home(l)).nextAt) + 1_000)
    await signedIn()
    await reportsDue(W.T.w.t.db, W.env)
    await flow()
    return begun(l.in).filter(({ id }) => !before.has(id))
  }
  const later = async (ms: number): Promise<void> => {
    W.T.w.clock.now += ms
    await flow()
  }

  describe('one week in a channel', () => {
    test('its goal, two reports, an instruction, an answer, an approval and a pause; and the channel stays quiet', async () => {
      const l = await lives({ name: 'Faster builds', shows: { cost: true, code: true } })
      const { of } = l
      await R.goal(of, { title: 'Builds under ten minutes', value: 13.2 })
      await flow()
      // nothing was asked and nothing ended: that it lives here is no news for the people of the channel
      expect(begun(l.in)).toEqual([])

      const asked = spot(l)
      R.answers.push('Five builds waited for the packages. I will cache them first.')
      await says(who.dana, asked, 'how is it going?')
      expect(R.read.at(-1)).toContain('how is it going?')
      expect(W.fake.shown(asked).map(({ text }) => text.replaceAll(/\n+/g, '\n'))).toEqual(['Faster builds has read this.', 'Faster builds\nFive builds waited for the packages. I will cache them first.'])

      R.answers.push('I will leave the login tests alone this week.')
      const told = spot(l)
      await says(who.dana, told, 'Leave the login tests alone this week.')
      const [{ name: herName }] = await W.T.w.t.admin<[{ name: string }]>`select display_name as name from users where id = ${W.T.P.dana.userId}`
      expect(R.read.at(-1)).toContain(`who="${herName}"`)
      expect(R.read.at(-1)).toContain('Leave the login tests alone this week.')
      const [instruction] = R.chat(of).filter((entry) => entry.kind === 'user_message').slice(-1)
      expect(instruction).toMatchObject({ author: { id: W.T.P.dana.userId }, channel: { home: l.home.id } })

      // four of five threads end, one waits for a person
      for (const [i, title] of ['Cache the packages', 'Split the slow test', 'Drop an old step', 'Build only what changed'].entries()) {
        R.thread(of, { id: `thr_w${i}`, title, running: true, from: [`person:${W.T.P.dana.userId}`] } as never)
        await later(20 * MINUTE)
        R.finished(of, `thr_w${i}`, `${title}: done.`, { pr: pull(200 + i, i < 2 ? 'merged' : 'open') } as never)
        await flow()
      }
      const ends = begun(l.in)
      expect(ends).toHaveLength(4)
      expect(ends[0]!.text).toContain('Cache the packages')
      expect(ends[0]!.text).toContain('Faster builds')
      expect(labels(ends[0]!)[0]).toContain('pull request #200')

      R.thread(of, { id: 'thr_w9', title: 'Newer compiler', running: true, from: [`person:${W.T.P.dana.userId}`], asks: [{ id: 'ask_1', at: new Date(W.T.w.clock.now).toISOString(), kind: 'bash', tool: 'Bash', command: 'bun add -d typescript@7' }], needsYou: true } as never)
      await flow()
      const question = lastOf(l.in)
      expect(question.text).toContain('Newer compiler')
      expect(question.text).toContain('bun add -d typescript@7')
      expect(labels(question)).toContain('Approve once')
      // a word is no approval, whoever writes it
      await says(who.dana, W.fake.under!(l.in, question), 'yes', { aside: true })
      expect(below(l.in, question).at(-1)!.text).toContain('An approval is given with its button above')
      expect([W.approvals, R.toThreads]).toEqual([[], []])
      await press(who.dana, W.fake.under!(l.in, question), question, 'Approve once')
      expect(W.approvals).toEqual([{ thread: 'thr_w9', askId: 'ask_1', answer: 'approve', by: { userId: W.T.P.dana.userId } }])

      // Monday, nine o'clock
      await R.goal(of, { value: 11.2, report: 'The cache helped most.' })
      R.spent = 4.25
      R.thread(of, { id: 'thr_w9', asks: undefined, needsYou: undefined, running: true } as never)
      await later(6 * MINUTE)
      const [first, ...none] = await summary(l)
      expect(none).toEqual([])
      expect(first!.text).toContain('11.2 minutes')
      expect(first!.text).toContain('Two pull requests merged.')
      expect(first!.text).toContain('Two more threads finished.')
      expect(first!.text).toContain('The cache helped most.')
      expect(first!.text).toContain('It cost 2.75 US dollars since then.')
      // the workstream knows what was reported in its name
      expect(R.chat(of).at(-1)).toMatchObject({ kind: 'event', event: 'channel_report', channel: { home: l.home.id } })

      // one pause, and a week in which nothing happens
      const pause = spot(l)
      await says(who.admin, pause, 'pause')
      expect(all(pause)).toContain('paused Faster builds')
      expect((await home(l)).workstream.isPaused).toBe(true)
      await says(who.dana, spot(l), 'Begin with the compiler, please')
      expect(R.read).toHaveLength(2)
      expect(await summary(l)).toEqual([])
      await says(who.admin, pause, 'go on', { aside: true })
      expect(all(pause)).toContain('lets Faster builds go on')

      await R.goal(of, { value: 9.8 })
      const [second] = await summary(l)
      expect(second!.text).toMatch(/9\.8 minutes, 1\.4 less than on \d+ \w+\./)
      // four ends, one question and two summaries in a week with five threads, beside the answers to what people wrote
      expect(begun(l.in)).toHaveLength(7)
      // who steered it stands in the audit log, without a word of what they wrote
      const steered = (await W.T.audit(l.home.id)).filter(({ action }) => action === 'cowork_chat.workstream_asked')
      expect(steered.map(({ details }) => (details as { what: string }).what)).toEqual(['say', 'say', 'approve', 'pause', 'resume'])
      expect(JSON.stringify(steered)).not.toMatch(/login tests|typescript/)
      expect(W.errors).toEqual([])
    }, 60_000)
  })

  describe('who may speak with it', () => {
    test('whoever may not start work, may not work in its workspace or is nobody here hears why, and nothing gets there', async () => {
      const l = await lives()
      const words = 'Buy more machines'
      await W.T.refusals()
      const viewer = spot(l)
      await says(who.viewer, viewer, words)
      expect(all(viewer)).toContain('Your role in the organisation lets you read, and start nothing.')
      const ravi = spot(l)
      await says(who.ravi, ravi, words)
      expect(all(ravi)).toContain(`You may not work in the workspace of ${l.of.slug === '' ? '' : (await home(l)).workstream.name}`)
      const mia = spot(l)
      await says(who.mia, mia, words)
      expect(all(mia)).not.toContain('reads this')
      for (const stranger of W.fake.strangers ?? (['guest', 'other_company', 'bot'] as const)) {
        const at = spot(l)
        await says(await account(`A stranger ${stranger}`), at, words, { stranger })
        expect(all(at)).not.toContain('reads this')
      }
      // administrators read who it was: whoever has no account here is told how to connect one, and is no such record
      expect((await W.T.refusals()).map(({ said, by }) => [said, by])).toEqual([[`${W.fake.kind.door} start rights`, W.T.P.viewer.userId], [`${W.fake.kind.door} start workspace`, W.T.P.ravi.userId]])
      expect(R.read).toEqual([])
      expect(R.calls.filter(({ call }) => call.do === 'say')).toEqual([])
      expect(R.chat(l.of)).toEqual([])
    })

    test('a channel that only editors may use holds for the workstream too, and so does the switch of the organisation', async () => {
      const l = await lives({ who: 'editors' })
      await says(who.viewer, spot(l), 'Hello')
      expect(R.read).toEqual([])
      R.answers.push('Yes.')
      await says(who.dana, spot(l), 'Is the cache on?')
      expect(R.read).toHaveLength(1)
    })

    test('a pause and a press on a card need the same rights', async () => {
      const l = await lives()
      R.entry(l.of, { kind: 'decision_card', question: 'Which cache?', options: [{ label: 'The one of the runner', consequence: '' }, { label: 'Our own', consequence: '' }], recommended: 1 })
      await flow()
      const card = lastOf(l.in)
      expect(labels(card)).toEqual(['The one of the runner', 'Our own', 'Open in Cowork'])
      const at = W.fake.under!(l.in, card)
      await W.T.refusals()
      await press(who.viewer, at, card, 'Our own')
      await press(who.ravi, at, card, 'Our own')
      await says(who.ravi, spot(l), 'pause')
      const { door } = W.fake.kind
      expect((await W.T.refusals()).map(({ said, by }) => [said, by])).toEqual([[`${door} answer rights`, W.T.P.viewer.userId], [`${door} answer workspace`, W.T.P.ravi.userId], [`${door} stop workspace`, W.T.P.ravi.userId]])
      expect(R.chat(l.of).filter(({ kind }) => kind === 'decision')).toEqual([])
      expect((await home(l)).workstream.isPaused).toBe(false)
      await press(who.dana, at, card, 'Our own')
      expect(R.chat(l.of).filter(({ kind }) => kind === 'decision')).toMatchObject([{ action: 'choose', option: 1 }])
      expect(lastOf(l.in).text).toContain('chose: Our own.')
      expect(labels(lastOf(l.in))).toEqual(['Open in Cowork'])
    })
  })

  const account = async (name: string): Promise<Account> => (W.fake.person ? { id: `new:${name}`, name } : { id: `U-${name}`, name })

  describe('what belongs where', () => {
    test('two workstreams in one channel: a name says which, otherwise a button does, and the words go on by themselves', async () => {
      const one = await lives({ name: 'Faster builds' })
      const two = await lives({ name: 'Fewer red tests', also: one })
      const at = spot(one)
      await says(who.dana, at, 'What is left?')
      const which = W.fake.shown(at).at(-1)!
      expect(which.text).toContain('Which workstream is this for?')
      expect(labels(which)).toEqual(['Faster builds', 'Fewer red tests'])
      R.answers.push('Two of them are left.')
      await press(who.dana, at, which, 'Fewer red tests')
      expect(R.chat(two.of).filter(({ kind }) => kind === 'user_message')).toHaveLength(1)
      expect(R.chat(one.of)).toEqual([])
      expect(all(at)).toContain('This goes to Fewer red tests')
      expect(all(at)).toContain('Two of them are left.')
      // what follows there goes to the same one
      await says(who.dana, at, 'And the oldest?', { aside: true })
      expect(R.chat(two.of).filter(({ kind }) => kind === 'user_message')).toHaveLength(2)
      R.answers.push('The build is at ten minutes.')
      const named = spot(one)
      await says(who.dana, named, 'Faster builds: how long is it now?')
      expect(all(named)).toContain('The build is at ten minutes.')
      expect(R.chat(one.of).filter(({ kind }) => kind === 'user_message')).toHaveLength(1)
      await says(who.dana, spot(one), 'status')
    })

    test('one workstream in two channels: each hears of its work, and an answer stays where the question was', async () => {
      const one = await lives()
      const other = await channel()
      expect((await connect(other.roomId, one.of)).status).toBe(200)
      expect((await connect(other.roomId, one.of)).body).toMatchObject({ error: { details: { reason: 'lives_there' } } })
      await flow()
      R.answers.push('Only for the first one.')
      const at = spot(one)
      await says(who.dana, at, 'A question')
      expect(all(at)).toContain('Only for the first one.')
      R.thread(one.of, { id: 'thr_two', title: 'For both of them', running: true } as never)
      await later(MINUTE)
      R.finished(one.of, 'thr_two', 'Done for both.')
      await flow()
      for (const room of [one.in, other.in]) expect(begun(room).map(({ text }) => text.includes('Done for both.'))).toEqual([true])
      expect(JSON.stringify(begun(other.in))).not.toContain('Only for the first one.')
    })

    test('an answer below the end of a thread goes to that thread, with the name of who wrote it; `new` begins something of its own', async () => {
      const l = await lives()
      R.thread(l.of, { id: 'thr_a', title: 'Cache the packages', running: true } as never)
      await later(MINUTE)
      R.finished(l.of, 'thr_a', 'It is cached.')
      await flow()
      const root = lastOf(l.in)
      const at = W.fake.under!(l.in, root)
      await says(who.dana, at, 'Also for the nightly build, please', { aside: true })
      expect(R.toThreads).toMatchObject([{ threadId: 'thr_a', text: 'Also for the nightly build, please', from: expect.stringContaining('in ') }])
      expect(R.read).toEqual([])
      await later(MINUTE)
      R.finished(l.of, 'thr_a', 'The nightly build too.')
      await flow()
      expect(below(l.in, root).some(({ text }) => text.includes('The nightly build too.'))).toBe(true)
      // a conversation of its own is one as in every other channel
      const own = spot(l)
      await says(who.dana, own, 'new')
      expect(all(own)).toContain('What is the task?')
      expect(R.read).toEqual([])
    })

    test('what somebody writes in the app stays in the app, and threads from elsewhere have their own places', async () => {
      const l = await lives()
      R.answers.push('Only in the app.')
      R.inApp(l.of, 'The key is in the notes', { id: W.T.P.dana.userId, name: 'Dana' })
      R.thread(l.of, { id: 'thr_out', title: 'From the API', outside: { id: 'o1', door: 'api', person: { id: 'x', name: 'X' }, text: 'x' }, running: true } as never)
      await later(MINUTE)
      R.finished(l.of, 'thr_out', 'Nobody here asked for it.')
      await flow()
      expect(begun(l.in)).toEqual([])
    })
  })

  describe('/nexgile', () => {
    test('shows whoever types it in the channel what lives there, with a button that pauses it and lets it go on, and the channel hears of that', async () => {
      if (!W.fake.types) return
      const types = async (by: Account, room: Room | null, text: string): Promise<void> => {
        W.T.w.clock.now += 1_000
        await W.hear(await W.fake.types!(by, room, text))
        await flow()
      }
      const l = await lives({ name: 'Faster builds' })
      const own = W.fake.own(who.dana)
      const latest = () => W.fake.shown(own).at(-1)!
      const cards = () => W.fake.shown(own).filter(({ text }) => text.includes('lives in this channel')).length
      await types(who.dana, l.in, '')
      expect(latest().text).toContain('Faster builds lives in this channel. Nothing is under way.')
      expect(latest().text).toContain('Its summary comes on Mondays at 9:00 (Europe/London).')
      expect(labels(latest())).toEqual(['Pause', 'Open in Cowork'])
      expect(begun(l.in)).toEqual([])
      await types(who.dana, l.in, 'status')
      expect(cards()).toBe(2)
      expect((await home(l)).workstream.isPaused).toBe(false)
      await press(who.dana, own, latest(), 'Pause')
      expect((await home(l)).workstream.isPaused).toBe(true)
      expect(begun(l.in).map(({ text }) => text)).toEqual([expect.stringMatching(/dana.* paused Faster builds\. Nothing new begins until somebody writes “go on”\./)])
      expect(labels(latest())).toEqual(['Go on', 'Open in Cowork'])
      await press(who.dana, own, latest(), 'Go on')
      expect((await home(l)).workstream.isPaused).toBe(false)
      expect(begun(l.in).at(-1)!.text).toContain('lets Faster builds go on.')

      // who may not work with it sees it, and cannot pause it
      await types(who.ravi, l.in, '')
      const his = W.fake.own(who.ravi)
      expect(W.fake.shown(his).at(-1)!.text).toContain('Faster builds')
      if (labels(W.fake.shown(his).at(-1)!).includes('Pause')) await press(who.ravi, his, W.fake.shown(his).at(-1)!, 'Pause')
      expect((await home(l)).workstream.isPaused).toBe(false)

      // the words of the button do the same, once, and what somebody writes to the bot alone afterwards is not for the workstream
      const told = begun(l.in).length
      for (const again of [false, true]) {
        await types(who.dana, l.in, 'pause')
        expect((await home(l)).workstream.isPaused).toBe(true)
        expect(latest().text).toContain(again ? 'Faster builds is paused already.' : 'paused Faster builds.')
        expect(begun(l.in)).toHaveLength(told + 1)
      }
      await types(who.ravi, l.in, 'go on')
      expect((await home(l)).workstream.isPaused).toBe(true)
      await types(who.dana, l.in, 'go on')
      expect((await home(l)).workstream.isPaused).toBe(false)
      expect(begun(l.in).slice(told).map(({ text }) => text)).toEqual([expect.stringContaining('paused Faster builds.'), expect.stringContaining('lets Faster builds go on.')])
      expect(cards()).toBe(2)

      // elsewhere it is the command that it was
      const elsewhere = await channel()
      await types(who.dana, elsewhere.in, 'status')
      await types(who.dana, null, '')
      expect(cards()).toBe(2)
      const starts = W.T.starts.length
      await types(who.dana, l.in, `repo ${W.T.repos.app.name}`)
      await types(who.dana, l.in, 'Repair the total of the basket')
      expect(W.T.starts).toHaveLength(starts + 1)
      expect(R.read).toEqual([])
    })
  })

  describe('questions', () => {
    test('a question of a thread is answered in words in the channel, and the question says so', async () => {
      const l = await lives()
      R.thread(l.of, { id: 'thr_q', title: 'Newer compiler', running: true } as never)
      await later(MINUTE)
      R.finished(l.of, 'thr_q', 'Two versions fit.', {}, { text: 'Which version do you want?', suggestions: ['7.0', '7.1'] })
      await flow()
      const question = lastOf(l.in)
      expect(question.text).toContain('Which version do you want?')
      expect(labels(question)).toEqual(expect.arrayContaining(['7.0', '7.1']))
      const below = W.fake.under!(l.in, question)
      await says(who.dana, below, '7.1, because of the build', { aside: true })
      expect(R.toThreads).toMatchObject([{ threadId: 'thr_q', text: '7.1, because of the build' }])
      expect(labels(lastOf(l.in))).not.toContain('7.0')
    })

    test('two people press at once, and one press comes twice: one of them counts', async () => {
      const l = await lives()
      R.entry(l.of, { kind: 'decision_card', question: 'Which cache?', options: [{ label: 'The one of the runner', consequence: '' }, { label: 'Our own', consequence: '' }], recommended: 1 })
      await flow()
      const card = lastOf(l.in)
      const at = W.fake.under!(l.in, card)
      const [a, b] = [await W.fake.press(who.dana, at, card, 'Our own'), await W.fake.press(who.admin, at, card, 'The one of the runner')]
      await Promise.all([W.post(a), W.post(b), W.post(a)])
      await W.settle(5_000, { workers: 3 })
      await flow()
      expect(R.chat(l.of).filter(({ kind }) => kind === 'decision')).toHaveLength(1)
      expect(lastOf(l.in).text).toMatch(/chose: (Our own|The one of the runner)\./)
      expect(W.errors).toEqual([])
    })

    test('it suggests threads: a yes starts them, and one that was answered in the app says so', async () => {
      const l = await lives()
      const suggests = () => R.entry(l.of, { kind: 'suggested_threads', threads: [{ key: 'a', title: 'Cache the packages', task: 'Cache them', folder: '/shop' }, { key: 'b', title: 'Split the slow test', task: 'Split it', folder: '/shop' }] })
      suggests()
      await flow()
      const card = lastOf(l.in)
      expect(card.text).toContain('suggests 2 threads')
      expect(labels(card)).toEqual(['Start them', 'Not now', 'Open in Cowork'])
      await press(who.dana, W.fake.under!(l.in, card), card, 'Not now')
      expect(R.chat(l.of).filter(({ kind }) => kind === 'decision')).toMatchObject([{ action: 'dismiss' }])
      expect(lastOf(l.in).text).toContain('said no.')
      const second = suggests()
      await flow()
      expect(begun(l.in)).toHaveLength(2)
      R.entry(l.of, { kind: 'decision', cardId: second, action: 'dismiss' })
      await flow()
      expect(lastOf(l.in).text).toContain('Answered in Cowork: no.')
      expect(labels(lastOf(l.in))).toEqual(['Open in Cowork'])
    })
  })

  describe('what a channel shows', () => {
    test('code never by itself, reports only where the channel shows them, and no cost', async () => {
      const said = 'I changed this:\n\n```ts\nconst answer = 41\n```\n\nIt works.'
      const code = await lives()
      const none = await lives({ shows: { reports: false } })
      R.spent = 20
      for (const l of [code, none]) {
        R.thread(l.of, { id: 'thr_c', title: 'With code', running: true } as never)
        await later(6 * MINUTE)
        R.finished(l.of, 'thr_c', said)
        await R.goal(l.of, { value: 10, report: said })
        R.answers.push(said)
        await flow()
        await says(who.dana, spot(l), 'Show me')
      }
      const [with_, without] = [JSON.stringify([...begun(code.in), ...(await summary(code))]), JSON.stringify([...begun(none.in), ...(await summary(none))])]
      expect(with_).toContain('It works.')
      expect(without).not.toContain('It works.')
      expect(with_ + without).not.toMatch(/const answer|US dollars/)
      R.spent = 1.5
    })

    test('what each thread cost, where the channel shows it; and that does not become nothing when its chat is gone', async () => {
      const l = await lives({ shows: { cost: true } })
      const costs = async (budget: object, more: object = {}): Promise<string> => {
        R.finished(l.of, 'thr_cost', 'It works.', { budget, ...more } as never)
        await flow()
        return begun(l.in).find(({ text }) => text.includes('Counted'))!.text.trim().split('\n').at(-1)!
      }
      R.thread(l.of, { id: 'thr_cost', title: 'Counted', running: true } as never)
      await later(MINUTE)
      expect(await costs({ usd: 5, base: 5, spentUsd: 0, withoutPrice: true })).toMatch(/, cost not known\.$/)
      expect(await costs({ usd: 5, base: 5, spentUsd: 0.0041 }, { pr: pull(301, 'open') })).toMatch(/, less than 0\.01 US dollars\.$/)
      expect(await costs({ usd: 5, base: 5, spentUsd: 0.42 }, { pr: pull(302, 'open') })).toMatch(/, 0\.42 US dollars\.$/)
      expect(await costs({ usd: 5, base: 5, spentUsd: 0 }, { pr: pull(302, 'merged') })).toMatch(/, 0\.42 US dollars\.$/)
    })

    test('names that are no words: 200 characters, emoji, right to left, markup and a mention of everybody', async () => {
      const names = ['x'.repeat(200), '🚀🚀 Größer 👩‍👩‍👧', 'بناء أسرع', '<b>bold</b> *a* _b_ `c`', '<!channel> @everyone <at>all</at>']
      for (const name of names) {
        const l = await lives({ name })
        R.thread(l.of, { id: 'thr_n', title: name.slice(0, 80), running: true } as never)
        await later(MINUTE)
        R.finished(l.of, 'thr_n', name)
        await flow()
        expect(lastOf(l.in).text).toContain(name.slice(0, 60))
        await says(who.dana, spot(l), 'status')
        expect((await home(l)).workstream.name).toBe(name)
      }
      expect(W.errors).toEqual([])
    })
  })

  describe('when something is not there', () => {
    test('the channel was closed and is open now: it says nothing until somebody agrees again', async () => {
      // Teams has no way to open a private channel
      if (!W.fake.opens) return
      const l = await lives({ isClosed: true })
      await W.fake.opens(l.in)
      // nobody told the bot: it looks before it says something
      R.thread(l.of, { id: 'thr_o', title: 'A first secret', running: true } as never)
      await later(MINUTE)
      R.finished(l.of, 'thr_o', 'Not for everybody either.')
      await flow()
      expect(begun(l.in)).toEqual([])
      expect((await home(l)).held).toBe('public')
      const at = spot(l)
      await says(who.dana, at, 'Are you there?')
      expect((await home(l)).held).toBe('public')
      expect(all(at)).toContain('This channel was closed when somebody connected it')
      expect(R.read).toEqual([])
      R.thread(l.of, { id: 'thr_p', title: 'A secret of the closed channel', running: true } as never)
      await later(MINUTE)
      R.finished(l.of, 'thr_p', 'Not for everybody.')
      await flow()
      expect(await summary(l)).toEqual([])
      expect(begun(l.in)).toEqual([])
      const { id, version } = await home(l)
      expect((await W.api(W.T.P.dana, 'PATCH', `/chat-workstreams/${id}`, { takeOver: true, version })).status).toBe(403)
      expect((await W.api(W.T.P.owner, 'PATCH', `/chat-workstreams/${id}`, { takeOver: true, version })).body.item).toMatchObject({ held: null })
      // what happened meanwhile is in the summary, and is not told one by one
      expect(begun(l.in)).toEqual([])
      const [said] = await summary(l)
      expect(said!.text).toContain('A secret of the closed channel')
    })

    test('whoever connected it leaves, or may not work there any more: it says nothing until an administrator takes it over', async () => {
      const { T } = W
      const { admin: sql } = T.w.t
      const nina = await T.w.signIn(`nina-${tag}@a.test`)
      await addMember(T.w, T.A, nina, 'admin')
      const at = new Date(T.w.clock.now)
      const works = () => sql`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${workspace}, ${T.A}, ${nina.userId}, 'editor', ${T.P.dana.userId}, ${at})`
      await works()
      const l = await lives({ by: nina })
      await sql`delete from workspace_access where workspace_id = ${workspace} and user_id = ${nina.userId}`
      const lost = await home(l)
      expect(lost.held).toBe('nobody')
      // whoever may not work there cannot take it over, also as an administrator
      expect((await W.api(nina, 'PATCH', `/chat-workstreams/${lost.id}`, { takeOver: true, version: lost.version })).status).toBe(403)
      await works()
      expect((await home(l)).held).toBeNull()
      await sql`delete from memberships where org_id = ${T.A} and user_id = ${nina.userId}`
      expect(await home(l)).toMatchObject({ held: 'nobody', owner: null })
      const place = spot(l)
      await says(who.dana, place, 'Are you there?')
      expect(all(place)).toContain('Nobody looks after it here any more')
      expect(R.read).toEqual([])
      R.thread(l.of, { id: 'thr_n', title: 'Meanwhile', running: true } as never)
      await later(MINUTE)
      R.finished(l.of, 'thr_n', 'Done.')
      await flow()
      expect(begun(l.in)).toEqual([])
      const { id, version } = await home(l)
      expect((await W.api(T.P.admin, 'PATCH', `/chat-workstreams/${id}`, { takeOver: true, version })).body.item).toMatchObject({ held: null, owner: { userId: T.P.admin.userId } })
      R.answers.push('I am.')
      const again = spot(l)
      await says(who.dana, again, 'Are you there now?')
      expect(all(again)).toContain('I am.')
    })

    test('it is archived in the app, or its workspace is deleted', async () => {
      const l = await lives()
      R.archive(l.of)
      await flow()
      expect((await home(l)).held).toBe('archived')
      const at = spot(l)
      await says(who.dana, at, 'Are you there?')
      expect(all(at)).toContain('It is archived.')
      const own = await W.T.workspace(W.T.P.dana, [W.T.repos.app.id], { editors: [W.T.P.admin] })
      const [{ roomId, in: room }, of] = [await channel(), R.workstream(own, 'Of a workspace that goes')]
      const made = (await connect(roomId, of)).body.item as Home
      await flow()
      await W.T.w.t.admin`delete from workspaces where id = ${own}`
      expect((await homes()).some(({ id }) => id === made.id)).toBe(false)
      const later_ = W.fake.thread(room, 'after')
      await says(who.dana, later_, 'help')
      expect(all(later_)).not.toContain('goes to the workstream')
      expect(W.errors).toEqual([])
    })

    test.each(['it is suspended', 'its own key is refused'])('the organisation is halted, %s: nothing goes in or out, and nothing is caught up on afterwards that is old', async (why) => {
      const l = await lives()
      const halted = (is: boolean) => why === 'its own key is refused' ? W.T.w.t.admin`update organizations set key_locked_at = ${is ? new Date(W.T.w.clock.now) : null} where id = ${W.T.A}` : W.T.w.t.admin`
        update organizations set suspended_at = ${is ? new Date(W.T.w.clock.now) : null}, suspended_reason = ${is ? 'abuse' : null}, suspended_by = ${is ? 'ops@nexgile.test' : null} where id = ${W.T.A}`
      R.thread(l.of, { id: 'thr_s', title: 'Runs on', running: true } as never)
      await later(MINUTE)
      await halted(true)
      const { status } = await W.post(W.fake.write({ by: who.dana, in: spot(l), text: 'Go on with the tests' }))
      expect(status).toBe(404)
      R.finished(l.of, 'thr_s', 'Done.')
      await flow()
      expect(begun(l.in)).toEqual([])
      await halted(false)
      expect(R.read).toEqual([])
      expect(R.calls.filter(({ call }) => call.do === 'say')).toEqual([])
    })

    test('the money of the person is used up: nothing gets there, the bot says so, and later it goes on', async () => {
      const l = await lives()
      const asked: unknown[] = []
      useBudgets({
        endFor: async () => null,
        requireRoom: async (_tx, what) => {
          asked.push(what)
          throw new ApiError('quota_exceeded', undefined, { details: { limitKey: 'budget', scope: 'person', work: 'all', period: 'day', amountUsd: 5, resetsAt: '2027-01-01T00:00:00.000Z', timeZone: 'UTC' } })
        },
      })
      const at = spot(l)
      await W.T.refusals()
      try {
        await says(who.dana, at, 'Begin with the compiler')
      } finally {
        useBudgets(null)
      }
      expect(asked).toEqual([{ userId: W.T.P.dana.userId, work: 'thread' }])
      expect(all(at)).toContain('A limit of the organisation is reached')
      expect((await W.T.refusals()).map(({ said, by }) => [said, by])).toEqual([[`${W.fake.kind.door} start budget`, W.T.P.dana.userId]])
      expect(R.chat(l.of).filter(({ kind }) => kind === 'user_message')).toEqual([])
      await says(who.dana, at, 'Begin with the compiler', { aside: true })
      expect(R.read.at(-1)).toContain('Begin with the compiler')
    })

    test('somebody writes very much: after sixty messages in an hour it takes no more until later', async () => {
      const l = await lives()
      const at = spot(l)
      await says(who.dana, at, 'Message 0')
      for (let i = 1; i < 62; i++) await W.post(W.fake.write({ by: who.dana, in: at, text: `Message ${i}`, aside: true }))
      await flow()
      expect(R.chat(l.of).filter(({ kind }) => kind === 'user_message')).toHaveLength(60)
      expect(all(at)).toContain('People wrote very much to')
      await later(hours(2))
      await says(who.dana, at, 'Later', { aside: true })
      expect(R.chat(l.of).filter(({ kind }) => kind === 'user_message')).toHaveLength(61)
    }, 60_000)

    test('the bot is not in the channel any more, or is paused, and comes back', async () => {
      const l = await lives()
      await W.hear(W.fake.removed(l.in))
      expect((await home(l)).held).toBe('left')
      R.thread(l.of, { id: 'thr_l', title: 'Meanwhile', running: true } as never)
      await later(MINUTE)
      R.finished(l.of, 'thr_l', 'Done meanwhile.')
      await flow()
      expect(begun(l.in)).toEqual([])
      await W.hear(W.fake.added(l.in))
      expect((await home(l)).held).toBeNull()
      const [said] = await summary(l)
      expect(said!.text).toContain('Meanwhile')
      expect(W.errors).toEqual([])
    })

    test('its workspace does not answer: the message waits, and says so when it gives up; its AI model fails: the app says more', async () => {
      const l = await lives()
      R.away = new RunnerCallError('workspace_unavailable', 'The runner does not answer.', 'runner_unavailable')
      const at = spot(l)
      await says(who.dana, at, 'Are you there?')
      expect(all(at)).toContain('reads this')
      R.away = null
      R.answers.push('Now I am.')
      for (let i = 0; i < 12 && R.read.length === 0; i++) await W.later(2 * MINUTE)
      await flow()
      expect(R.read).toHaveLength(1)
      expect(all(at)).toContain('Now I am.')

      R.away = new RunnerCallError('workspace_unavailable', 'The runner does not answer.', 'runner_unavailable')
      const gone = spot(l)
      await says(who.dana, gone, 'And now?')
      for (let i = 0; i < 80 && !all(gone).includes('does not answer now'); i++) await W.later(30 * MINUTE)
      expect(all(gone)).toContain('does not answer now, so it did not read this')
      expect(R.read).toHaveLength(1)
      R.away = null

      R.answers.push(new Error('overloaded'), new Error('overloaded'), new Error('overloaded'))
      const failed = spot(l)
      await says(who.dana, failed, 'And the model?')
      for (let i = 0; i < 5 && !all(failed).includes('failed'); i++) await later(MINUTE)
      expect(all(failed)).toContain('could not answer: its AI model failed')
      W.errors.length = 0
    }, 60_000)

    test('the chat program is away for an hour: afterwards everything stands there once, in order, and nothing that is outdated', async () => {
      const l = await lives({ when: { ...MONDAY, every: 'day' } })
      W.fake.fail(...Array.from({ length: 4 }, () => 'away' as const))
      R.thread(l.of, { id: 'thr_1', title: 'First', running: true } as never)
      R.thread(l.of, { id: 'thr_2', title: 'Second', running: true } as never)
      await R.news()
      W.T.w.clock.now += MINUTE
      R.finished(l.of, 'thr_1', 'The first is done.')
      await R.news()
      W.T.w.clock.now += MINUTE
      R.thread(l.of, { id: 'thr_2', needsYou: true, asks: [{ id: 'ask_9', at: new Date(W.T.w.clock.now).toISOString(), kind: 'bash', tool: 'Bash', command: 'bun run build' }] } as never)
      await R.news()
      await W.settle(1_000)
      expect(begun(l.in)).toEqual([])
      // the settings say what did not go out, and to which channel
      expect((await W.api(W.T.P.admin, 'GET', `/chat-programs/${W.programId}/problems`)).body.items).toContainEqual({ at: expect.any(String), code: 'away', word: expect.anything(), room: expect.stringContaining(l.in.name) })
      // somebody answers it in the app before the channel ever heard of it
      R.thread(l.of, { id: 'thr_2', needsYou: undefined, asks: undefined, running: true } as never)
      await R.news()
      await W.later(hours(1))
      expect(begun(l.in).map(({ text }) => text.includes('The first is done.'))).toEqual([true])
      expect(W.errors).toEqual([])
    })

    test('an event that was lost, and a workspace that starts again: nothing is said twice, and nothing is missing', async () => {
      const l = await lives()
      R.thread(l.of, { id: 'thr_s', title: 'Cache the packages', running: true } as never)
      await later(MINUTE)
      R.finished(l.of, 'thr_s', 'It is cached.')
      await R.news({ lost: true })
      expect(begun(l.in)).toEqual([])
      R.restart()
      await flow()
      expect(begun(l.in)).toHaveLength(1)
      R.restart()
      await flow()
      expect(begun(l.in)).toHaveLength(1)
    })
  })

  describe('the settings', () => {
    test('whoever connects one must be able to work in its workspace; who sees and changes them; and versions', async () => {
      const [{ roomId }, of] = [await channel(), R.workstream(workspace, 'Settings')]
      const body = { roomId, workspaceId: of.workspaceId, projectId: of.projectId, ...MONDAY }
      const as = (p: Person | null, method: string, path: string, given?: unknown) => W.api(p, method, path, given).then(({ status }) => status)
      const { P } = W.T
      for (const [p, status] of [[P.dana, 403], [P.viewer, 403], [P.outsider, 404], [null, 401]] as const) {
        expect([await as(p, 'GET', '/chat-workstreams'), await as(p, 'POST', '/chat-workstreams', body), await as(p, 'GET', `/chat-workstreams/of/${workspace}`)]).toEqual([status, status, status])
      }
      // an administrator who may not work there cannot connect it, and is not told that it exists
      const ravis = R.workstream(W.T.WS.ravi, 'Of Ravi alone')
      expect(await as(P.admin, 'POST', '/chat-workstreams', { ...body, workspaceId: ravis.workspaceId, projectId: ravis.projectId })).toBe(404)
      expect(await as(P.admin, 'GET', `/chat-workstreams/of/${ravis.workspaceId}`)).toBe(404)
      for (const wrong of [{ roomId: 'x' }, { projectId: 'proj_none' }, { timeZone: 'Mars/Base' }, { at: '25:00' }, { day: 9 }, { every: 'hour' }, { more: 1 }]) expect([wrong, await as(P.admin, 'POST', '/chat-workstreams', { ...body, ...wrong })]).toEqual([wrong, 400])
      expect((await W.api(P.admin, 'GET', `/chat-workstreams/of/${workspace}`)).body.items).toContainEqual({ projectId: of.projectId, name: 'Settings', goal: null })

      const made = (await W.api(P.admin, 'POST', '/chat-workstreams', body)).body.item as Home
      const path = `/chat-workstreams/${made.id}`
      expect((await W.api(P.admin, 'PATCH', path, { every: 'day', at: '16:30', timeZone: 'America/New_York', version: 1 })).body.item).toMatchObject({ every: 'day', at: '16:30', timeZone: 'America/New_York', version: 2 })
      expect((await W.api(P.owner, 'PATCH', path, { at: '17:00', version: 1 })).body).toMatchObject({ error: { code: 'conflict', details: { reason: 'version_conflict', version: 2 } } })
      expect(await as(P.dana, 'PATCH', path, { at: '17:00', version: 2 })).toBe(403)
      expect(await as(P.outsider, 'DELETE', path)).toBe(404)
      expect(await as(P.owner, 'DELETE', path)).toBe(200)
      expect(await as(P.owner, 'DELETE', path)).toBe(404)
      await flow()
      expect(R.calls.filter(({ call }) => call.do === 'lives').at(-1)).toMatchObject({ call: { homes: [] } })
      const audit = await W.T.audit(made.id)
      expect(audit.map(({ action }) => action)).toEqual(['cowork_chat.workstream_connected', 'cowork_chat.workstream_changed', 'cowork_chat.workstream_removed'])
      expect(JSON.stringify(audit)).not.toContain('Settings')
    })

    test('taken out of the channel: what is written below its messages reaches nobody, and the channel is one like any other', async () => {
      const l = await lives()
      R.thread(l.of, { id: 'thr_r', title: 'Before', running: true } as never)
      await later(MINUTE)
      R.finished(l.of, 'thr_r', 'Done.')
      await flow()
      const root = lastOf(l.in)
      await W.api(W.T.P.admin, 'DELETE', `/chat-workstreams/${l.home.id}`)
      await flow()
      await says(who.dana, W.fake.under!(l.in, root), 'Once more, please', { aside: true })
      expect(R.toThreads).toEqual([])
      expect(R.read).toEqual([])
      R.finished(l.of, 'thr_r', 'Done again.')
      await flow()
      expect(begun(l.in)).toHaveLength(1)
    })

    test('a switch that goes off stops it, and on again it goes on', async () => {
      const l = await lives()
      for (const key of ['cloud.workstream_goal', 'cloud.chat_programs'] as const) {
        await W.flag(key, false)
        expect((await W.api(W.T.P.admin, 'GET', '/chat-workstreams')).status).toBe(403)
        await W.flag(key, true)
      }
      await W.flag('cloud.workstream_goal', false)
      R.thread(l.of, { id: 'thr_f', title: 'While it was off', running: true } as never)
      await later(MINUTE)
      R.finished(l.of, 'thr_f', 'Done.')
      await flow()
      expect(begun(l.in)).toEqual([])
      const at = spot(l)
      await says(who.dana, at, 'Which cache do we use?')
      expect(R.read).toEqual([])
      await W.flag('cloud.workstream_goal', true)
      R.answers.push('It is on.')
      await says(who.dana, spot(l), 'And now?')
      expect(R.read).toHaveLength(1)
    })
  })

  test('two hundred of them are listed in less than a second, and there is no place for one more; a workspace with a thousand workstreams names them all', async () => {
    const l = await lives()
    const { admin: sql } = W.T.w.t
    const many = (await homes()).length
    await sql`
      insert into cowork_chat_homes (id, org_id, program_id, room_id, workspace_id, project_id, name, owner_id, every, day, at, time_zone, next_at, was_private, started_at, created_at, updated_by, updated_at)
      select gen_random_uuid(), org_id, program_id, room_id, workspace_id, 'prj_many_' || i, 'Many ' || i, owner_id, every, day, at, time_zone, next_at, was_private, started_at, created_at, updated_by, updated_at
      from cowork_chat_homes, generate_series(1, ${200 - many}) i where id = ${l.home.id}`
    try {
      const started = performance.now()
      expect(await homes()).toHaveLength(200)
      expect(performance.now() - started).toBeLessThan(1_000)
      expect(await connect(l.roomId, R.workstream(workspace, 'One more'))).toMatchObject({ status: 409, body: { error: { details: { reason: 'too_many' } } } })
    } finally {
      await sql`delete from cowork_chat_homes where project_id like 'prj_many_%'`
    }
    const full = await W.T.workspace(W.T.P.dana, [W.T.repos.app.id], { editors: [W.T.P.admin] })
    for (let i = 0; i < 1_000; i++) R.workstream(full, `Workstream ${i}`)
    const from = performance.now()
    const { status, body } = await W.api(W.T.P.admin, 'GET', `/chat-workstreams/of/${full}`)
    expect([status, body.items?.length]).toEqual([200, 1_000])
    expect(performance.now() - from).toBeLessThan(1_000)
  })

  describe('its summary', () => {
    test('two processes at the same moment say it once, and nothing new is no message', async () => {
      const l = await lives({ when: { ...MONDAY, every: 'day' } })
      expect(await summary(l)).toEqual([])
      await R.goal(l.of, { value: 12 })
      await flow()
      W.T.w.clock.now = Date.parse((await home(l)).nextAt) + 1_000
      await Promise.all([reportsDue(W.T.w.t.db, W.env), reportsDue(W.T.w.t.db, W.env), reportsDue(W.T.w.t.db, W.env)])
      await flow()
      expect(begun(l.in)).toHaveLength(1)
      expect(await summary(l)).toEqual([])
      // its list says when, and not what: whoever sees it may not be able to work in the workspace
      expect(Date.parse((await home(l)).lastAt!)).toBeLessThanOrEqual(W.T.w.clock.now)
      expect(JSON.stringify(await homes())).not.toContain('12 minutes')
    })

    test('one that cannot be said keeps no other from its summary, and a halted organisation has none until it goes on', async () => {
      const admin = W.T.w.t.admin
      const [broken, fine] = [await lives({ when: { ...MONDAY, every: 'day' } }), await lives({ when: { ...MONDAY, every: 'day' } })]
      for (const { of } of [broken, fine]) await R.goal(of, { value: 12 })
      await flow()
      W.T.w.clock.now = Math.max(...(await Promise.all([broken, fine].map(async (l) => Date.parse((await home(l)).nextAt))))) + 1_000
      const id = (await home(broken)).id
      const [{ zone, next }] = (await admin`select time_zone as zone, next_at as next from cowork_chat_homes where id = ${id}`) as [{ zone: string; next: Date }]
      // the first in the order
      await admin`update cowork_chat_homes set time_zone = 'Nowhere/Never', next_at = next_at - interval '1 hour' where id = ${id}`
      const failed: unknown[] = []
      const env = { ...W.env, logger: { ...W.env.logger, error: (_said: string, fields: Record<string, unknown>) => void failed.push([fields.event, fields.home_id]) } as unknown as typeof W.env.logger }
      await admin`update organizations set key_locked_at = now() where id = ${W.T.A}`
      try {
        expect(await reportsDue(W.T.w.t.db, env)).toBe(0)
      } finally {
        await admin`update organizations set key_locked_at = null where id = ${W.T.A}`
      }
      expect(failed).toEqual([])
      expect(await reportsDue(W.T.w.t.db, env)).toBeGreaterThanOrEqual(1)
      await flow()
      expect(failed).toEqual([['cowork_chat.report_failed', id]])
      expect([begun(broken.in), begun(fine.in)].map((said) => said.length)).toEqual([0, 1])
      // repaired, it is said at the next look
      await admin`update cowork_chat_homes set time_zone = ${zone}, next_at = ${next} where id = ${id}`
      await reportsDue(W.T.w.t.db, env)
      await flow()
      expect(begun(broken.in)).toHaveLength(1)
    })

    test('below a summary one speaks with the workstream, which knows what was reported', async () => {
      const l = await lives({ when: { ...MONDAY, every: 'day' } })
      await R.goal(l.of, { value: 12 })
      await flow()
      const [said] = await summary(l)
      R.answers.push('I look at it.')
      await says(who.dana, W.fake.under!(l.in, said!), 'Why so slow?', { aside: true })
      expect(R.read.at(-1)).toContain('12 minutes')
      expect(R.read.at(-1)).toContain('Why so slow?')
      expect(below(l.in, said!).at(-1)!.text).toContain('I look at it.')
    })
  })
}

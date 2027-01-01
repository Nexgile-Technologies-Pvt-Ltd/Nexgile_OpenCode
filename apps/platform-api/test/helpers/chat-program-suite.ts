/**
 * What must hold for every chat program (DOR-4): the same tests run with the made-up one (`src/cowork/chat/__tests__/made-up.integration.ts`) and with
 * each real one, on made-up services that answer as theirs do. A test does only what people do there, and looks at what they see.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { OutsideAsk } from '@nexgile/shared/threads/outside-asks'
import { chatWorld, hours, type Account, type ChatFake, type ChatWorld, type Room, type Shown, type Spot } from './chat-world.ts'

export function chatProgramSuite<F extends ChatFake>(tag: string, make: (now: () => number) => F | Promise<F>): void {
  let W: ChatWorld<F>
  let who: ChatWorld['who']
  let n = 0
  beforeAll(async () => {
    W = await chatWorld(tag, make)
    who = W.who
    for (const name of ['owner', 'admin', 'dana', 'ravi', 'viewer'] as const) await W.link(who[name], W.T.P[name])
  }, 120_000)
  afterAll(() => W?.close())
  beforeEach(() => {
    W.errors.length = W.approvals.length = 0
    W.answersApproval.with = 'taken'
    Object.assign(W.T.instead, { start: null, send: null, read: null, inside: null })
  })

  // ── what the tests say ──────────────────────────────────────────────────────────
  /** A thread of a new channel, which has the repository `app` for its own unless `repository` says otherwise. */
  async function spot(o: { repository?: string | null; shows?: { reports?: boolean; code?: boolean; cost?: boolean }; who?: string; people?: string[]; isClosed?: boolean } = {}): Promise<{ at: Spot; in: Room; id: string }> {
    const where = await W.newRoom(`shop-${tag}-${++n}`, o.isClosed === true)
    await W.hear(W.fake.added(where))
    const { id, version } = await W.room(where)
    const { repository = W.T.repos.app.id, isClosed: _, ...rest } = o
    const saved = await W.api(W.T.P.admin, 'PATCH', `/chat-rooms/${id}`, { repositoryId: repository, ...rest, version })
    expect(saved.status).toBe(200)
    return { at: W.fake.thread(where, `t${n}`), in: where, id }
  }
  // people write one after the other
  const says = (by: Account, at: Spot, text: string, more: Partial<Parameters<ChatFake['write']>[0]> = {}) => {
    W.T.w.clock.now += 1_000
    return W.hear(W.fake.write({ by, in: at, text, ...more }))
  }
  const press = (by: Account, at: Spot, shown: Shown, label: string, fields?: Record<string, string>) => W.hear(W.fake.press(by, at, shown, label, fields))
  const shown = (at: Spot): Shown[] => W.fake.shown(at)
  const last = (at: Spot): Shown => shown(at).at(-1)!
  const texts = (at: Spot): string[] => shown(at).map((one) => one.text)
  const labels = (one: Shown): string[] => one.buttons.map((b) => b.label)
  const TASK = 'Repair the total of orders with a voucher'
  const COMMAND: OutsideAsk = { id: 'ask-1', action: 'run', what: 'bun add left-pad', reason: 'The build needs it.' }

  describe('from a mention to the end', () => {
    test('a mention starts a thread in the repository of the channel, one message follows it, and the end says what came of it', async () => {
      const { at, in: where } = await spot({ shows: { cost: true, code: true } })
      await says(who.dana, at, TASK)
      const thread = W.last()
      const row = await W.T.row(thread.outside.id)
      expect(row).toMatchObject({ door: W.fake.kind.door, actsFor: W.T.P.dana.userId, repositoryId: W.T.repos.app.id, fromName: `#${where.name}`, state: 'working' })
      expect(thread.told[0]).toContain(TASK)
      expect(shown(at)).toHaveLength(1)
      expect(last(at).text).toContain('Working')
      expect(last(at).text).toContain(`Repository ${W.T.repos.app.name}, the default of this channel.`)
      expect(labels(last(at))).toEqual(['Open in Cowork', 'Stop'])

      await W.later(3 * 60_000)
      await W.says({ plan: [{ text: 'Find the cause', state: 'done' }, { text: 'Write a test', state: 'now' }, { text: 'Repair it', state: 'waits' }], budget: { usd: 5, base: 5, spentUsd: 0.41 } as never })
      await W.later(15_000)
      expect(shown(at)).toHaveLength(1)
      expect(last(at).text).toContain('Step 2 of 3: Write a test.')
      expect(last(at).text).toContain('0.41 US dollars')
      expect(last(at).text).toMatch(/3 min/)

      thread.inside = { changes: { ok: true, what: 'changes', files: [{}, {}, {}] as never, more: false, base: 'main' } }
      await W.says({ ...W.T.report('finished', 'The total was rounded twice. I repaired it in `cart.ts` and wrote a test.'), pr: { number: 214, url: 'https://github.com/a/shop/pull/214', state: 'open', checks: 'passing' } as never })
      expect(shown(at)).toHaveLength(2)
      const end = last(at)
      expect(end.text).toContain('Finished')
      expect(end.text).toContain('The total was rounded twice.')
      expect(end.text).toContain('3 files changed')
      expect(end.text).toContain('Pull request #214 waits for a review.')
      expect(labels(end)).toEqual(['Open pull request #214', 'Review changes'])
      expect(end.buttons[1]!.link).toMatch(/[?&]thread=[^&]+&show=changes$/)
      expect(end.buttons[0]!.link).toBe('https://github.com/a/shop/pull/214')
      // merging is offered nowhere
      expect(JSON.stringify(shown(at)).toLowerCase()).not.toContain('merge')
      expect(labels(shown(at)[0]!)).toEqual(['Open in Cowork'])

      // somebody merges it at its host: the same message says so, and nobody gets a new one
      await W.says({ pr: { number: 214, url: 'https://github.com/a/shop/pull/214', state: 'merged', checks: 'passing' } as never })
      expect(shown(at)).toHaveLength(2)
      expect(last(at).id).toBe(end.id)
      expect(last(at).text).toContain('Pull request #214 was merged.')

      // it works again for so short a time that only its end is heard: what it said before stays, and the new report is a message of its own
      await W.says(W.T.report('finished', 'It stands in the notes too.'))
      expect(shown(at)).toHaveLength(3)
      expect(shown(at)[1]!.text).toContain('The total was rounded twice.')
      expect(last(at).text).toContain('It stands in the notes too.')
      expect(W.errors).toEqual([])
    })

    test('what is written below goes to the same thread; after the end it goes on, with a message of its own', async () => {
      const { at } = await spot()
      await says(who.dana, at, TASK)
      const thread = W.last()
      await says(who.dana, at, 'Look at the discounts too', { aside: true })
      expect(thread.told).toHaveLength(2)
      expect(thread.told[1]).toContain('Look at the discounts too')
      await W.says(W.T.report('finished', 'Done.'))
      await says(who.dana, at, 'And a test for it, please')
      expect(W.last()).toBe(thread)
      expect(thread.told).toHaveLength(3)
      await W.later(15_000)
      const all = texts(at)
      expect(all).toHaveLength(3)
      expect(all[1]).toContain('Finished')
      expect(all[2]).toContain('Working')
      await W.says(W.T.report('failed', 'It cannot be built.'))
      expect(texts(at)).toHaveLength(4)
    })

    test('what a channel does not show is not there: code, reports and cost', async () => {
      const said = 'I changed this:\n\n```ts\nconst answer = 41\n```\n\nIt works.'
      const code = await spot()
      await says(who.dana, code.at, TASK)
      await W.says({ ...W.T.report('finished', said), budget: { usd: 5, base: 5, spentUsd: 1.23 } as never })
      expect(last(code.at).text).toContain('It works.')
      expect(JSON.stringify(shown(code.at))).not.toMatch(/const answer|1\.23/)
      const reports = await spot({ shows: { reports: false } })
      await says(who.dana, reports.at, TASK)
      await W.says(W.T.report('finished', said))
      expect(last(reports.at).text).toContain('The report is in the app.')
      expect(JSON.stringify(shown(reports.at))).not.toContain('It works.')
      // the chat with one person shows all that this person sees in the app
      const own = W.fake.own(who.dana)
      await says(who.dana, own, 'new')
      await says(who.dana, own, `repo ${W.T.repos.app.name}`)
      await says(who.dana, own, TASK)
      await W.says({ ...W.T.report('finished', said), budget: { usd: 5, base: 5, spentUsd: 1.23 } as never })
      expect(last(own).text).toContain('const answer = 41')
      expect(last(own).text).toContain('1.23 US dollars')
    })
  })
  // ── repository ──────────────────────────────────────────────────────────
  describe('the repository', () => {
    test('a channel without one of its own: the bot asks with buttons, the choice holds for the conversation, and the task goes on by itself', async () => {
      const { at } = await spot({ repository: null })
      const before = W.T.at.size
      await says(who.dana, at, TASK)
      expect(W.T.at.size).toBe(before)
      const asked = last(at)
      expect(asked.text).toContain('In which repository should I work?')
      expect(labels(asked).sort()).toEqual([W.T.repos.api.name, W.T.repos.app.name].sort())
      // a second word meanwhile does not bring a second question
      await says(who.dana, at, 'With a test')
      expect(shown(at)).toHaveLength(1)
      await press(who.dana, at, asked, W.T.repos.app.name)
      expect(shown(at)[0]!.text).toContain(`Repository ${W.T.repos.app.name}, chosen by`)
      expect(labels(shown(at)[0]!)).toEqual([])
      expect(W.T.at.size).toBe(before + 1)
      const thread = W.last()
      expect((await W.T.row(thread.outside.id)).repositoryId).toBe(W.T.repos.app.id)
      expect(thread.told.map((text) => text.trim())).toEqual([expect.stringContaining(TASK), expect.stringContaining('With a test')])
      expect(last(at).text).not.toContain('default of this channel')
      // the button is there no more; whoever pressed it in the same moment changes nothing
      await W.hear(W.fake.press(who.owner, at, asked, W.T.repos.api.name))
      expect(shown(at)[0]!.text).toContain(W.T.repos.app.name)
      expect(W.T.at.size).toBe(before + 1)
    })

    test('"repo owner/name" chooses it for the conversation; "repo default" for the channel, by whoever may change its settings', async () => {
      const { at, id } = await spot({ repository: null })
      await says(who.dana, at, `repo ${W.T.repos.app.name}`)
      expect(last(at).text).toBe(`New work in this conversation goes to the repository ${W.T.repos.app.name}.`)
      await says(who.dana, at, 'repo some/thing')
      expect(last(at).text).toBe('I find no repository some/thing in which you may work.')
      await says(who.dana, at, TASK)
      expect((await W.T.row(W.last().outside.id)).repositoryId).toBe(W.T.repos.app.id)
      await says(who.dana, at, 'repo')
      expect(last(at).text).toContain(`This thread works in ${W.T.repos.app.name}.`)

      await says(who.viewer, at, `repo default ${W.T.repos.app.name}`)
      expect(last(at).text).toBe('You cannot set the repository of this channel: administrators and editors can.')
      await says(who.admin, at, `repo default ${W.T.repos.app.name}`)
      expect(last(at).text).toBe(`From now on, work that starts in this channel goes to the repository ${W.T.repos.app.name}.`)
      const read = await W.api(W.T.P.admin, 'GET', `/chat-rooms/${id}`)
      expect(read.body.item).toMatchObject({ repository: { id: W.T.repos.app.id, fullName: W.T.repos.app.name } })
      await says(who.admin, at, 'repo default none')
      expect((await W.api(W.T.P.admin, 'GET', `/chat-rooms/${id}`)).body.item.repository).toBeNull()
      await says(who.dana, W.fake.own(who.dana), `repo default ${W.T.repos.app.name}`)
      expect(last(W.fake.own(who.dana)).text).toContain('Only a channel has a repository of its own.')
    })
  })

  // ── who ──────────────────────────────────────────────────────────
  describe('who', () => {
    test('somebody whose account is not linked gets a link alone; nothing starts before, and then their task goes on by itself', async () => {
      const { at } = await spot()
      const { mia } = who
      const own = W.fake.own(mia)
      const before = W.T.at.size
      await says(mia, at, TASK)
      expect(texts(at)).toEqual(['Connect your account first. I have sent you a link in our own chat.'])
      expect(W.T.at.size).toBe(before)
      const link = last(own)
      expect(link.text).toStartWith('Connect your account first. Open the link')
      const url = new URL(link.buttons[0]!.link!)
      // the secret of the link is in no part of an address that a server or a log gets
      expect(url.pathname).toEndWith('/connect-chat')
      expect(url.search).toBe('')
      const token = url.hash.slice(1)
      // nobody else hears it
      expect(JSON.stringify(shown(at))).not.toContain(token)
      // more words bring no more links
      await says(mia, at, 'Please')
      expect(shown(own)).toHaveLength(1)

      const mira = await W.T.w.signIn(`mira-${tag}-${Date.now().toString(36)}@a.test`)
      const { addMember } = await import('./two-orgs.ts')
      await addMember(W.T.w, W.T.A, mira, 'editor')
      await W.T.workspace(mira, [W.T.repos.app.id])
      const looked = await W.api(mira, 'POST', '/chat-links/look', { token })
      expect(looked.body).toMatchObject({ title: W.fake.kind.title, account: mia.name, replaces: null })
      const { code } = (await W.api(mira, 'POST', '/chat-links/claim', { token })).body as { code: string }
      expect(code).toMatch(/^\d{6}$/)
      await says(mia, own, code === '000000' ? '111111' : '000000')
      expect(last(own).text).toBe('That is not the number of the page. Look at it once more.')
      expect(W.T.at.size).toBe(before)
      await says(mia, own, code)
      expect(last(own).text).toStartWith('You are connected as')
      expect(W.T.at.size).toBe(before + 1)
      const thread = W.last()
      expect(thread.told).toEqual([expect.stringContaining(TASK), expect.stringContaining('Please')])
      expect((await W.T.row(thread.outside.id)).actsFor).toBe(mira.userId)
      // it works once
      expect((await W.api(mira, 'POST', '/chat-links/look', { token })).status).toBe(404)

      await says(mia, own, 'link')
      expect(last(own).text).toContain('You are connected already')
      await says(mia, own, 'unlink')
      expect(last(own).text).toStartWith('Your account is not connected any more.')
      await says(mia, at, 'Something else')
      expect(thread.told).toHaveLength(2)
      expect(last(at).text).toBe('Connect your account first. I have sent you a link in our own chat.')
    })

    test('a guest, somebody of another company and a program are told once that they cannot start work', async () => {
      const { at } = await spot()
      const before = W.T.at.size
      for (const stranger of W.fake.strangers ?? (['guest', 'other_company', 'bot'] as const)) {
        const by = { id: `U-${stranger}-${tag}`, name: `A ${stranger}` }
        const count = shown(at).length
        await says(by, at, TASK, { stranger })
        await says(by, at, 'Hello?', { stranger })
        expect(shown(at)).toHaveLength(count + 1)
        expect(last(at).text).toBe('I cannot start work for you: only people of the company that this bot belongs to can.')
        expect(shown(W.fake.own(by))).toEqual([])
      }
      expect(W.T.at.size).toBe(before)
    })

    test('somebody who only reads starts nothing; somebody without the workspace of the thread passes nothing on, while the other does', async () => {
      const { at } = await spot()
      await W.T.refusals()
      const before = W.T.at.size
      await says(who.viewer, at, TASK)
      expect(W.T.at.size).toBe(before)
      expect(last(at).text).toBe('Your role in the organisation lets you read, and start nothing. Ask an administrator.')
      await says(who.dana, at, TASK)
      const thread = W.last()
      // Ravi has a workspace of his own, and is not in Dana's
      const count = shown(at).length
      await W.post(W.fake.write({ by: who.ravi, in: at, text: 'Delete everything' }))
      await W.post(W.fake.write({ by: who.dana, in: at, text: 'Only the total' }))
      await W.settle()
      expect(thread.told).toHaveLength(2)
      expect(thread.told[1]).toContain('Only the total')
      expect(texts(at).slice(count)).toEqual(['I cannot pass this on: you may not work in the workspace of this thread.'])
      await says(who.ravi, at, 'stop')
      expect((await W.T.row(thread.outside.id)).state).toBe('working')
      const { door } = W.fake.kind
      const [viewer, ravi, threadId] = [W.T.P.viewer.userId, W.T.P.ravi.userId, thread.outside.id]
      expect(await W.T.refusals()).toEqual([{ said: `${door} start rights`, by: viewer, threadId: null }, { said: `${door} message workspace`, by: ravi, threadId }, { said: `${door} stop workspace`, by: ravi, threadId }])
    })

    test('a channel for editors, and one for some people', async () => {
      const editors = await spot({ who: 'editors' })
      await W.T.refusals()
      await says(who.viewer, editors.at, TASK)
      expect(last(editors.at).text).toStartWith('In this channel I take work only from some people.')
      await says(who.dana, editors.at, TASK)
      expect(last(editors.at).text).toContain(TASK)
      const some = await spot({ who: 'people', people: [W.T.P.ravi.userId] })
      const before = W.T.at.size
      await says(who.dana, some.at, TASK)
      expect(W.T.at.size).toBe(before)
      // help is for everybody
      await says(who.dana, some.at, 'help')
      expect(last(some.at).text).toContain('repo default')
      await says(who.ravi, some.at, TASK)
      expect(W.T.at.size).toBe(before + 1)
      // whoever asks for help is refused nothing
      const said = `${W.fake.kind.door} start room`
      expect(await W.T.refusals()).toEqual([{ said, by: W.T.P.viewer.userId, threadId: null }, { said, by: W.T.P.dana.userId, threadId: null }])
    })

    test('somebody who left, and is linked still, starts nothing and passes nothing on', async () => {
      const { at } = await spot()
      await says(who.ravi, at, TASK)
      const threadId = W.last().outside.id
      await W.T.refusals()
      await W.T.w.t.admin`update memberships set ends_at = now() - interval '1 hour' where org_id = ${W.T.A} and user_id = ${W.T.P.ravi.userId}`
      try {
        await says(who.ravi, at, 'And the tax')
        expect(last(at).text).toBe('I cannot start work for you: you are no member of the organisation any more, or your account is switched off.')
        await says(who.ravi, at, 'help')
        await press(who.ravi, at, shown(at)[0]!, 'Stop')
        const { door } = W.fake.kind
        expect((await W.T.refusals()).map((one) => [one.said, one.by])).toEqual([[`${door} message not_member`, W.T.P.ravi.userId], [`${door} stop not_member`, W.T.P.ravi.userId]])
        expect((await W.T.row(threadId)).state).not.toBe('stopped')
      } finally {
        await W.T.w.t.admin`update memberships set ends_at = null where org_id = ${W.T.A} and user_id = ${W.T.P.ravi.userId}`
      }
    })
  })

  // ── questions and approvals ──────────────────────────────────────────────────────────
  describe('what it asks', () => {
    test('a question comes with its answers as buttons; the message says who answered what, and nobody answers twice', async () => {
      const { at } = await spot()
      await says(who.dana, at, TASK)
      const thread = W.last()
      await W.says(W.T.report('blocked', 'x', { text: 'Round up or down?', suggestions: ['Up', 'Down'] }))
      const asked = last(at)
      expect(asked.text).toContain('Round up or down?')
      expect(asked.text).toContain('can answer.')
      expect(labels(asked)).toEqual(['Up', 'Down', 'Write an answer', 'Open in Cowork'])
      await press(who.ravi, at, asked, 'Up')
      expect(thread.told).toHaveLength(1)
      expect(last(at).text).toBe('You cannot answer this: only people who may do so in the app can.')
      // both in the same moment
      await W.post(W.fake.press(who.dana, at, asked, 'Down'))
      await W.post(W.fake.press(who.owner, at, asked, 'Up'))
      await W.settle()
      expect(thread.told).toEqual([expect.anything(), 'Down'])
      const now = shown(at).find((one) => one.id === asked.id)!
      expect(now.text).toMatch(/answered: Down$/)
      expect(labels(now)).toEqual(['Open in Cowork'])
    })

    test('an answer in own words, by the field of the button or by a message; one from the app closes the question too', async () => {
      const { at } = await spot()
      await says(who.dana, at, TASK)
      const thread = W.last()
      await W.says(W.T.report('blocked', 'x', { text: 'Which tax rate?', suggestions: [] }))
      let asked = last(at)
      expect(labels(asked)).toEqual(['Write an answer', 'Open in Cowork'])
      await press(who.dana, at, asked, 'Write an answer')
      asked = shown(at).find((one) => one.id === asked.id)!
      expect(labels(asked)).toEqual(['Send', 'Open in Cowork'])
      await press(who.dana, at, asked, 'Send', { answer: '19 percent' })
      expect(thread.told.at(-1)).toBe('19 percent')
      expect(shown(at).find((one) => one.id === asked.id)!.text).toMatch(/answered: 19 percent$/)

      await W.says(W.T.report('blocked', 'x', { text: 'And abroad?', suggestions: ['None'] }))
      const second = last(at)
      expect(second.id).not.toBe(asked.id)
      await says(who.dana, at, 'None there', { aside: true })
      expect(thread.told.at(-1)).toContain('None there')
      expect(shown(at).find((one) => one.id === second.id)!.text).toContain('Answered in Cowork.')

      await W.says(W.T.report('blocked', 'x', { text: 'Really?', suggestions: ['Yes'] }))
      const third = last(at)
      await W.says({ running: true, lastReport: undefined })
      await W.later(12_000)
      expect(shown(at).find((one) => one.id === third.id)!.text).toContain('Answered in Cowork.')
      const told = thread.told.length
      await W.hear(W.fake.press(who.dana, at, third, 'Yes'))
      expect(thread.told).toHaveLength(told)

      // whoever stops the thread has not answered it
      await W.says(W.T.report('blocked', 'x', { text: 'Sure?', suggestions: ['Yes'] }))
      const fourth = last(at)
      await says(who.dana, at, 'stop')
      const closed = shown(at).find((one) => one.id === fourth.id)!
      expect(closed.text).toContain('Nobody needs to answer any more: the thread has ended.')
      expect(labels(closed)).toEqual(['Open in Cowork'])
    })

    test('an approval: only where code is shown, whole, by whoever may approve in the app, and never by a word', async () => {
      const { at } = await spot({ shows: { code: true } })
      await says(who.dana, at, TASK)
      const thread = W.last()
      await W.asksFor([COMMAND, { id: 'ask-2', action: 'edit', what: 'src/tax.ts' }])
      const asked = last(at)
      expect(asked.text).toContain('It asks to run a command:')
      expect(asked.text).toContain('bun add left-pad')
      expect(asked.text).toContain('It asks for 1 more')
      expect(labels(asked)).toEqual(['Approve once', 'Allow for this thread', 'Deny', 'Open in Cowork'])

      await says(who.dana, at, 'ok')
      expect(thread.told).toHaveLength(1)
      expect(last(at).text).toBe('An approval is given with its button above, or in the app. I did not pass this on.')
      await W.T.refusals()
      await press(who.ravi, at, asked, 'Approve once')
      await press(who.viewer, at, asked, 'Approve once')
      expect(W.approvals).toEqual([])
      const { door } = W.fake.kind
      expect((await W.T.refusals()).map((one) => [one.said, one.by])).toEqual([[`${door} answer workspace`, W.T.P.ravi.userId], [`${door} answer rights`, W.T.P.viewer.userId]])

      await W.post(W.fake.press(who.dana, at, asked, 'Approve once'))
      await W.post(W.fake.press(who.dana, at, asked, 'Deny'))
      await W.settle()
      expect(W.approvals).toEqual([{ thread: thread.outside.id, askId: 'ask-1', answer: 'approve', by: { userId: W.T.P.dana.userId } }])
      expect(shown(at).find((one) => one.id === asked.id)!.text).toMatch(/answered: Approved once$/)
      expect((await W.T.audit(thread.outside.id)).filter((a) => a.action === 'cowork_chat.approval_answered')).toEqual([
        { action: 'cowork_chat.approval_answered', actorType: 'user', actorId: W.T.P.dana.userId, details: { programId: W.programId, kind: W.fake.kind.kind, workspaceId: thread.workspaceId, answer: 'approve' } },
      ])
      // the other one stands below, with its own buttons
      const next = last(at)
      expect(next.text).toContain('src/tax.ts')
      await press(who.dana, at, next, 'Deny')
      expect(W.approvals.at(-1)).toMatchObject({ askId: 'ask-2', answer: 'deny' })
    })

    test('an approval for something that never may go out of the app, and one in a channel that shows no code, lead into the app', async () => {
      const quiet = await spot()
      await says(who.dana, quiet.at, TASK)
      await W.asksFor([COMMAND])
      expect(last(quiet.at).text).toContain('It asks for an approval that is given in the app only.')
      expect(JSON.stringify(shown(quiet.at))).not.toContain('left-pad')
      expect(labels(last(quiet.at))).toEqual(['Open in Cowork'])
      const open = await spot({ shows: { code: true } })
      await says(who.dana, open.at, TASK)
      await W.asksFor([{ id: 'ask-9', action: 'run', what: 'gh pr merge 214', inApp: true }])
      expect(labels(last(open.at))).toEqual(['Open in Cowork'])
      expect(last(open.at).text).toContain('in the app only')
      // a button of before does not help when the channel shows no code any more
      await says(who.dana, open.at, 'stop')
      const later = await spot({ shows: { code: true } })
      await says(who.dana, later.at, TASK)
      await W.asksFor([COMMAND])
      const asked = last(later.at)
      const { version } = await W.room(later.in)
      expect((await W.api(W.T.P.admin, 'PATCH', `/chat-rooms/${later.id}`, { shows: { code: false }, version })).status).toBe(200)
      await press(who.dana, later.at, asked, 'Approve once')
      expect(W.approvals).toEqual([])
      expect(last(later.at).text).toBe('This is answered in the app only.')
    })

    test('the workspace does not answer: it says so, and the button works once more; somebody was first in the app: it says that', async () => {
      const { at } = await spot({ shows: { code: true } })
      await says(who.dana, at, TASK)
      await W.asksFor([COMMAND])
      const asked = last(at)
      W.answersApproval.with = new Error('away')
      await press(who.dana, at, asked, 'Approve once')
      const now = shown(at).find((one) => one.id === asked.id)!
      expect(now.text).toContain('The workspace did not hear this answer.')
      expect(labels(now)).toContain('Approve once')
      W.answersApproval.with = 'over'
      await press(who.dana, at, now, 'Approve once')
      expect(shown(at).find((one) => one.id === asked.id)!.text).toContain('Answered in Cowork.')
      expect(W.approvals).toEqual([])
    })
  })

  // ── commands ──────────────────────────────────────────────────────────
  describe('commands', () => {
    test('help, status, stop, new', async () => {
      const { at } = await spot()
      await says(who.dana, at, 'help')
      for (const word of ['status', 'stop', 'repo', 'link', 'unlink']) expect(last(at).text).toContain(word)
      await says(who.dana, at, 'status')
      expect(last(at).text).toBe('Nothing is under way in this conversation. Give me a task.')
      await says(who.dana, at, 'stop')
      expect(last(at).text).toBe('There is nothing to stop here.')
      await says(who.dana, at, TASK)
      const thread = W.last()
      await says(who.dana, at, 'Status')
      expect(last(at).text).toContain('It works.')
      await says(who.dana, at, 'stop')
      expect((await W.T.row(thread.outside.id)).state).toBe('stopped')
      expect(texts(at).filter((text) => text.includes('Stopped:'))).toHaveLength(1)
      expect(thread.told).toHaveLength(1)
      await says(who.dana, at, 'new')
      expect(last(at).text).toBe('We begin something new. What is the task?')
      await says(who.dana, at, 'Another one')
      expect(W.last()).not.toBe(thread)
      expect(W.last().told[0]).toContain('Another one')
    })

    test('the button Stop stops it, once, and only for whoever may work there', async () => {
      const { at } = await spot()
      await says(who.dana, at, TASK)
      const thread = W.last()
      const first = shown(at)[0]!
      await W.T.refusals()
      await press(who.ravi, at, first, 'Stop')
      expect((await W.T.row(thread.outside.id)).state).toBe('working')
      expect(await W.T.refusals()).toEqual([{ said: `${W.fake.kind.door} stop workspace`, by: W.T.P.ravi.userId, threadId: thread.outside.id }])
      const raw = await W.fake.press(who.dana, at, first, 'Stop')
      await W.hear(raw)
      await W.hear(raw)
      expect((await W.T.row(thread.outside.id)).state).toBe('stopped')
      expect(texts(at).filter((text) => text.includes('Stopped:'))).toHaveLength(1)
    })

    test('a sentence that begins with a command is a task', async () => {
      const { at } = await spot()
      const before = W.T.at.size
      await says(who.dana, at, 'Stop the timer when the page closes')
      expect(W.T.at.size).toBe(before + 1)
      expect(W.last().told[0]).toContain('Stop the timer when the page closes')
    })
  })

  // ── files ──────────────────────────────────────────────────────────
  test('files and pictures go along; what is too much or no text is left out, and it is said', async () => {
    const { at } = await spot()
    const text = (name: string, content = 'a,b\n1,2\n') => ({ name, type: 'text/csv', bytes: new TextEncoder().encode(content) })
    await says(who.dana, at, TASK, { files: [text('orders.csv')] })
    expect(W.T.starts.at(-1)!.files?.map((f) => f.name)).toEqual(['orders.csv'])
    expect(shown(at)).toHaveLength(1)
    await says(who.dana, at, '', { files: [text('more.csv'), { name: 'setup.exe', type: 'application/x-msdownload', bytes: new Uint8Array([1]) }, { ...text('huge.csv'), size: 6 * 1024 * 1024 }] })
    expect(W.T.sends.at(-1)!.files?.map((f) => f.name)).toEqual(['more.csv'])
    expect(last(at).text).toStartWith('I could not take every file')
    const sends = W.T.sends.length
    await says(who.dana, at, '', { files: [{ name: 'setup.exe', type: 'application/x-msdownload', bytes: new Uint8Array([1]) }] })
    expect(W.T.sends).toHaveLength(sends)
  })

  // ── when things go wrong ──────────────────────────────────────────────────────────
  describe('the same twice, out of order and late', () => {
    test('an event that comes three times, also at the same time, does its thing once', async () => {
      const { at } = await spot()
      const before = W.T.at.size
      const raw = await W.fake.write({ by: who.dana, in: at, text: TASK })
      const answers = await Promise.all([W.post(raw), W.post(raw), W.post(raw)])
      expect(answers.map((a) => a.status)).toEqual([200, 200, 200])
      await W.settle(5_000, { workers: 4 })
      await W.hear(raw)
      expect(W.T.at.size).toBe(before + 1)
      expect(shown(at)).toHaveLength(1)
      const more = await W.fake.write({ by: who.dana, in: at, text: 'More' })
      await W.hear(more)
      await W.hear(more)
      expect(W.last().told).toHaveLength(2)
    })

    test('an answer that comes before the first message: the first one is the task, whatever comes first', async () => {
      const { at } = await spot()
      const now = W.T.w.clock.now
      const before = W.T.at.size
      const first = await W.fake.write({ by: who.dana, in: at, text: 'The first', at: new Date(now - 3_000) })
      const second = await W.fake.write({ by: who.dana, in: at, text: 'The second', at: new Date(now - 2_000) })
      await W.post(second)
      await W.post(first)
      await W.settle()
      expect(W.T.at.size).toBe(before + 1)
      expect(W.last().told).toEqual([expect.stringContaining('The first'), expect.stringContaining('The second')])
    })

    test('what was written before a stop and comes after it is not passed on; an old stop stops nothing newer', async () => {
      const { at } = await spot()
      await says(who.dana, at, TASK)
      const thread = W.last()
      const late = await W.fake.write({ by: who.dana, in: at, text: 'And this' })
      const oldStop = await W.fake.write({ by: who.dana, in: at, text: 'stop' })
      await W.later(1_000)
      await says(who.dana, at, 'stop')
      await W.hear(late)
      expect(thread.told).toHaveLength(1)
      expect(last(at).text).toStartWith('This was written before the thread was stopped')
      await says(who.dana, at, 'Go on after all')
      expect(thread.told).toHaveLength(2)
      expect((await W.T.row(thread.outside.id)).state).toBe('working')
      await W.hear(oldStop)
      expect((await W.T.row(thread.outside.id)).state).toBe('working')
    })

    test('ten minutes late it is still done; after an hour it is not, and that is said', async () => {
      const { at } = await spot()
      const before = W.T.at.size
      const raw = await W.fake.write({ by: who.dana, in: at, text: TASK, at: new Date(W.T.w.clock.now - 10 * 60_000) })
      await W.hear(raw)
      expect(W.T.at.size).toBe(before + 1)
      const other = await spot()
      await W.hear(W.fake.write({ by: who.dana, in: other.at, text: TASK, at: new Date(W.T.w.clock.now - hours(3)) }))
      expect(W.T.at.size).toBe(before + 1)
      expect(last(other.at).text).toStartWith('This reached me only after 3 hours')
    })

    test('a message that is changed or deleted before it was read counts as it is now; after that, a change is not passed on', async () => {
      const { at } = await spot()
      const raw = await W.fake.write({ by: who.dana, in: at, text: 'Delete the shop', key: `${tag}-edited` })
      await W.post(W.fake.edit({ by: who.dana, in: at, key: `${tag}-edited`, text: 'Delete the old shop' }))
      await W.post(raw)
      await W.settle()
      const thread = W.last()
      expect(thread.told[0]).toContain('Delete the old shop')
      const told = thread.told.length
      await W.hear(W.fake.edit({ by: who.dana, in: at, key: `${tag}-edited`, text: 'Keep the shop' }))
      expect(thread.told).toHaveLength(told)
      expect(last(at).text).toStartWith('You changed a message that I passed on already.')
      // one after the other, both before anybody has looked
      await W.post(W.fake.write({ by: who.dana, in: at, text: 'Also remove the basket', key: `${tag}-taken-back` }))
      await W.post(W.fake.erase({ by: who.dana, in: at, key: `${tag}-taken-back` }))
      await W.post(W.fake.write({ by: who.dana, in: at, text: 'Add a tset', key: `${tag}-typo` }))
      await W.post(W.fake.edit({ by: who.dana, in: at, key: `${tag}-typo`, text: 'Add a test' }))
      await W.settle()
      expect(thread.told.slice(told)).toEqual([expect.stringContaining('Add a test')])
    })

    test.each(['a channel', 'the chat with the bot alone'])('in %s, what somebody does with a message comes long before the message itself: what they wrote last is done, once, and nothing of what they deleted', async (which) => {
      const isAlone = which !== 'a channel'
      // somebody with whom the bot has not talked alone yet
      const by = isAlone ? who.ravi : who.dana
      const has = async (): Promise<Spot> => (isAlone ? W.fake.own(by) : (await spot()).at)
      const before = W.T.at.size
      const key = `${tag}-${which.length}`
      const [at, gone] = [await has(), await has()]
      const deleted = await W.fake.write({ by, in: gone, text: 'Delete the basket', key: `${key}-gone` })
      await W.hear(W.fake.erase({ by, in: gone, key: `${key}-gone` }))
      const count = shown(gone).length
      await W.hear(deleted)
      await W.hear(deleted)
      expect(shown(gone)).toHaveLength(count)
      W.T.w.clock.now += 1_000
      const first = await W.fake.write({ by, in: at, text: TASK, key: `${key}-first` })
      const changes: Array<Awaited<ReturnType<ChatFake['edit']>>> = []
      for (const n of [1, 2]) {
        W.T.w.clock.now += 1_000
        changes.unshift(await W.fake.edit({ by, in: at, key: `${key}-first`, text: `Repair the total in version ${n}` }))
      }
      for (const raw of [...changes, first, ...changes, first]) await W.hear(raw)
      // alone with somebody, the bot asks for the repository first
      if (isAlone) await press(by, at, last(at), W.T.repos.app.name)
      expect(W.T.at.size).toBe(before + 1)
      const { told } = W.last()
      expect(told).toHaveLength(1)
      expect(told[0]).toContain('in version 2')
    })
  })

  describe('a chat program that does not do what is asked', () => {
    test('it asks to wait, is away for a while, or its answer is lost: every message is there once', async () => {
      const { at } = await spot()
      W.fake.fail('busy', 'away', 'lost_answer')
      await says(who.dana, at, TASK)
      await W.later(5 * 60_000)
      expect(shown(at)).toHaveLength(1)
      expect(last(at).text).toContain('Working')
      W.fake.fail('away', 'busy')
      await W.says(W.T.report('finished', 'Done.'))
      await W.later(5 * 60_000)
      expect(shown(at)).toHaveLength(2)
      expect(last(at).text).toContain('Finished')
    })

    test('the bot is taken out while the thread works: the thread goes on, and whoever started it hears so alone', async () => {
      const { at, in: where, id } = await spot()
      await says(who.dana, at, TASK)
      const thread = W.last()
      W.fake.without(at, true)
      await W.hear(W.fake.removed(where))
      await W.says(W.T.report('finished', 'Done.'))
      expect((await W.T.row(thread.outside.id)).state).toBe('finished')
      expect(shown(at)).toHaveLength(1)
      const own = last(W.fake.own(who.dana))
      expect(own.text).toStartWith('I cannot write in that channel any more.')
      expect(labels(own)).toEqual(['Open in Cowork'])
      const rooms = (await W.api(W.T.P.admin, 'GET', `/chat-rooms?q=${where.name}`)).body.items as Array<{ id: string; isThere: boolean }>
      expect(rooms).toEqual([expect.objectContaining({ id, isThere: false })])
      W.fake.without(at, false)
    })

    test('a channel gets another name or is put away: its settings stay', async () => {
      const { in: where, id } = await spot()
      await W.hear(W.fake.renamed({ ...where, name: `${where.name}-new` }))
      await W.hear(W.fake.renamed({ ...where, name: `${where.name}-new`, isArchived: true }))
      expect((await W.api(W.T.P.admin, 'GET', `/chat-rooms/${id}`)).body.item).toMatchObject({ name: `${where.name}-new`, isArchived: true, repository: { id: W.T.repos.app.id } })
    })
  })

  test('a proof that is wrong or old starts nothing', async () => {
    const { at } = await spot()
    const events = await W.events()
    const raw = await W.fake.write({ by: who.dana, in: at, text: TASK })
    expect((await W.post(W.fake.forged(raw))).status).toBe(401)
    W.T.w.clock.now += (W.fake.proofLastsMs ?? 5 * 60_000) + 60_000
    expect((await W.post(raw)).status).toBe(401)
    await W.settle()
    expect(await W.events()).toBe(events)
    expect(shown(at)).toEqual([])
  })

  test('a very long report with a table, code and strange signs arrives whole, in messages that the chat program takes', async () => {
    const { at } = await spot({ shows: { code: true } })
    await says(who.dana, at, TASK)
    const row = '| `cart.ts` | <!channel> <@U123> & *stars* _under_ ~wave~ [x](javascript:alert(1)) |\n'
    const report = `# What I did\n\n| File | Note |\n| --- | --- |\n${row.repeat(200)}\n\`\`\`\nconst a = "b"\n\`\`\`\n${'Long words. '.repeat(1_500)}\n\nThe very last sentence.`
    const thread = W.last()
    thread.inside = { now: { ok: true, what: 'now', report: { text: report.slice(0, 39_000) }, asks: [] } }
    await W.says(W.T.report('finished', report.slice(0, 39_000)))
    const parts = shown(at).slice(1)
    expect(parts.length).toBeGreaterThan(1)
    expect(parts[0]!.text).toContain('Finished')
    expect(parts.map((p) => p.text).join('\n')).toContain('Long words.')
    // the buttons stand once, below the last part
    expect(parts.filter((p) => p.buttons.length > 0)).toHaveLength(1)
    expect(parts.at(-1)!.buttons.length).toBeGreaterThan(0)
    expect(W.errors).toEqual([])
  })
}

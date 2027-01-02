/**
 * What must hold for a question for a number in a chat program (USE-4, #2468): the same tests run with the made-up Slack and the made-up Microsoft Teams, a real PostgreSQL with a shop, and a model
 * that says what a test says. A test does what people do, and looks at what each of them sees.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { DbUnavailableError, type OrgTx } from '@nexgile/db'
import type { DataRowRules } from '@nexgile/platform-client'
import { type AskWorld, askWorld, count, first } from '../../src/company-map/ask/__tests__/ask-world.ts'
import { dataFull, endData, takeData } from '../../src/cowork/chat/data/store.ts'
import { chatWorld, type Account, type ChatFake, type ChatWorld, type Room, type Shown, type Spot } from './chat-world.ts'
import { addMember, type Person } from './two-orgs.ts'

const MINUTE = 60_000
export const QUESTION = 'How many customers do we have?'
/** How many customers the shop has in each city, and in both: what may stand where. */
const [BERLIN, BOTH] = ['100 customers', '200 customers']
const ME = 'Ask with my rights, only for me'
const WRONG = 'This is wrong'
const NOTE = 'Write it down as a note'

export function chatDataSuite<F extends ChatFake>(tag: string, make: (now: () => number) => F | Promise<F>, { hasPrograms, findsOwn }: {
  /** Other programs stand in the list of a channel. */
  hasPrograms: boolean
  /** The bot can look in the chat with one person whether a message of its own has arrived (docs/cloud/teams.md, "A message that came twice"). */
  findsOwn: boolean
}): void {
  let X: AskWorld
  let W: ChatWorld<F>
  let n = 0
  /** Dana may see both cities, Ravi and Nora only Berlin, Sam only Köln, and Nils has nothing that says which rows are his. Adam looks after the sources, and brings the bot into the channels. */
  let who: Record<'dana' | 'ravi' | 'nora' | 'sam' | 'nils' | 'viewer' | 'mia' | 'adam', Account>
  let P: Record<'dana' | 'ravi' | 'nora' | 'sam' | 'nils' | 'viewer' | 'adam', Person>

  const all = (name: string): DataRowRules['tables'][number] => ({ schema: 'sales', name, sees: 'all', column: null, is: null, field: null })
  const RULES = (): DataRowRules => ({ by: 'column', tables: [{ schema: 'sales', name: 'customers', sees: 'own', column: 'city', is: 'field', field: 'city' }, all('orders')] })
  const cities = async (person: Person, city: string[]): Promise<void> => void (await X.w.t.admin`
    insert into data_people (org_id, user_id, fields, updated_at) values (${X.A}, ${person.userId}, ${JSON.stringify({ city })}::text::jsonb, now()) on conflict (org_id, user_id) do update set fields = excluded.fields`)

  beforeAll(async () => {
    X = await askWorld()
    W = await chatWorld(tag, make, { w: X.w, c: X.c })
    const member = async (name: string): Promise<[Account, Person]> => {
      const [account, person] = [await somebody(name), await X.w.signIn(`${name.split(' ')[0]!.toLowerCase()}@a.test`)]
      await addMember(X.w, X.A, person, 'editor')
      await W.link(account, person)
      return [account, person]
    }
    const [nora, sam, nils] = [await member('Nora N.'), await member('Sam S.'), await member('Nils N.')]
    await W.link(W.who.dana, W.T.P.dana)
    await W.link(W.who.ravi, W.T.P.ravi)
    await W.link(W.who.viewer, W.T.P.viewer)
    who = { dana: W.who.dana, ravi: W.who.ravi, viewer: W.who.viewer, mia: W.who.mia, nora: nora[0], sam: sam[0], nils: nils[0], adam: W.who.admin }
    P = { dana: W.T.P.dana, ravi: W.T.P.ravi, viewer: W.T.P.viewer, adam: W.T.P.admin, nora: nora[1], sam: sam[1], nils: nils[1] }
    await X.x.change(X.sales.id, { rows: RULES() })
    await cities(P.dana, ['Berlin', 'Köln'])
    await cities(P.adam, ['Berlin', 'Köln'])
    for (const one of [P.ravi, P.nora]) await cities(one, ['Berlin'])
    await cities(P.sam, ['Köln'])
  }, 120_000)
  afterAll(async () => {
    await W?.close()
    await X?.close()
  }, 60_000)
  beforeEach(async () => {
    X.w.clock.now += 61 * MINUTE
    const until = new Date(X.w.clock.now + 7 * 24 * 60 * MINUTE)
    await X.w.t.admin`update user_sessions set last_seen_at = ${new Date(X.w.clock.now)}, idle_expires_at = ${until}, absolute_expires_at = ${until}`
    X.model.reset(first([count()]))
    W.errors.length = 0
  })

  const somebody = async (name: string): Promise<Account> => (W.fake.person ? W.fake.person(name) : { id: `U-${name.replace(/\W+/g, '').toLowerCase()}`, name })
  /** Who is in a channel besides the ones that a test brings there: whoever brought the bot. */
  let host: string | null = null
  const bot = () => X.w.t.db.withOrg(X.A, async (tx) => {
    const [{ channelOf }, { readProgram }] = await Promise.all([import('../../src/cowork/chat/env.ts'), import('../../src/cowork/chat/store.ts')])
    return (await channelOf(W.env, tx, (await readProgram(tx, W.programId))!))!
  })
  async function channel(people: Account[], o: { isClosed?: boolean } = {}): Promise<{ room: Room; id: string }> {
    const room = await W.newRoom(`sales-${tag}-${++n}`, o.isClosed === true, people)
    await W.hear(W.fake.added(room))
    for (const one of people) await W.fake.moves!(one, room, true)
    const there = (await (await bot()).peopleIn!(room.id, 100))!.people
    const hosts = there.filter(({ id }) => !people.some((one) => one.id === id))
    if (hosts.length > 0 && host === null) {
      host = hosts[0]!.id
      await W.link({ id: host, name: 'Adam A.' }, P.adam)
    }
    expect(hosts.map(({ id }) => id)).toEqual(host === null ? [] : [host])
    return { room, id: (await W.room(room)).id }
  }
  /** A channel that another company can read too. */
  async function shared(people: Account[]): Promise<{ room: Room; id: string }> {
    const room = await W.fake.shared!(`both-${tag}-${++n}`, people)
    await W.hear(W.fake.added(room))
    return { room, id: (await W.room(room)).id }
  }
  const says = async (by: Account, at: Spot, text: string, more: Partial<Parameters<ChatFake['write']>[0]> = {}): Promise<void> => {
    X.w.clock.now += 1_000
    await W.hear(W.fake.write({ by, in: at, text, ...more }))
  }
  const press = async (by: Account, at: Spot, shown: Shown, label: string, fields?: Record<string, string>): Promise<void> => {
    X.w.clock.now += 1_000
    await W.hear(W.fake.press(by, at, shown, label, fields))
  }
  const last = (at: Spot): Shown => W.fake.shown(at).at(-1)!
  const own = (one: Account): Spot => W.fake.own(one)
  const labels = (one: Shown): string[] => one.buttons.map(({ label }) => label)
  const words = (at: Spot): string => W.fake.shown(at).map(({ text, buttons }) => `${text} [${buttons.map(({ label }) => label).join('] [')}]`).join('\n---\n')
  let spots = 0
  const thread = (room: Room): Spot => W.fake.thread(room, `t${++spots}`)

  describe('with the bot alone', () => {
    test('a number with its period, its source and a link, with the rights of whoever asks, at once and without a workspace', async () => {
      const before = (await X.w.t.admin`select count(*)::int as n from workspaces`)[0]!.n
      for (const [one, value] of [['dana', BOTH], ['ravi', BERLIN]] as const) {
        X.model.reset(first([count()]))
        await says(who[one], own(who[one]), QUESTION)
        const answer = last(own(who[one]))
        expect(answer.text).toContain(value)
        expect(answer.text).toContain('Out of shop')
        expect(labels(answer)).toEqual(['Open', WRONG])
        const id = new URL(answer.buttons[0]!.link!).searchParams.get('question')!
        expect(answer.buttons[0]!.link).toMatch(/\/o\/[^/]+\/map\/ask\?question=/)
        // the same question is there in the app, and is counted again with the rights of whoever opens it
        X.model.reset(first([count()]))
        expect((await X.ask(undefined, { id, who: P[one] })).answer?.card?.value).toBe(value.split(' ')[0]!)
        expect((await X.ask(undefined, { id, who: P.nora })).status).toBe(404)
      }
      expect((await X.w.t.admin`select count(*)::int as n from workspaces`)[0]!.n).toBe(before)
      expect(W.errors).toEqual([])
    })
  })

  describe('in a channel', () => {
    interface Mix {
      name: string
      asks: keyof typeof who
      with: Array<keyof typeof who>
      /** What the channel reads. Null: nothing of a source, and the answer comes to the one who asked. */
      value: string | null
      part?: string
      /** What the person alone is told, with the name of whoever keeps the answer out of the channel. */
      why?: string
      strange?: 'guest' | 'other_company' | 'bot'
      before?: (at: { room: Room; id: string }) => Promise<unknown>
      after?: () => Promise<unknown>
    }
    const member = (person: () => Person, set: () => Record<string, unknown>) => async (): Promise<void> => void (await X.w.t.admin`update memberships set ${X.w.t.admin(set())} where org_id = ${X.A} and user_id = ${person().userId}`)
    let taken: Record<string, unknown> | undefined
    const MIXES: Mix[] = [
      { name: 'everybody may see all of it', asks: 'dana', with: [], value: BOTH, part: 'city Berlin and Köln' },
      { name: 'one of them may see less than whoever asks', asks: 'dana', with: ['ravi'], value: BERLIN, part: 'city Berlin' },
      { name: 'whoever asks may see less than another one', asks: 'ravi', with: ['dana'], value: BERLIN, part: 'city Berlin' },
      { name: 'two of them may see the same part', asks: 'dana', with: ['ravi', 'nora'], value: BERLIN, part: 'city Berlin' },
      { name: 'they have no row in common', asks: 'dana', with: ['ravi', 'sam'], value: null, why: 'Somebody there may not see what this needs' },
      { name: 'of one of them nobody wrote down which rows are theirs', asks: 'dana', with: ['nils'], value: null, why: 'Somebody there may not see what this needs' },
      { name: 'one of them has no right to ask sources', asks: 'dana', with: ['viewer'], value: null, why: 'Somebody there may not see what this needs' },
      { name: 'the source is not open for one of them', asks: 'dana', with: ['ravi', 'nora'], value: null, why: 'Somebody there may not see what this needs',
        before: () => X.x.change(X.sales.id, { audience: { of: 'people', people: [P.dana.userId, P.ravi.userId] } }), after: () => X.x.change(X.sales.id, { audience: { of: 'everyone', people: [] } }) },
      { name: 'one of them has not connected an account', asks: 'dana', with: ['mia'], value: null, why: 'Mia M. has not connected an account there' },
      { name: 'a guest reads along', asks: 'dana', with: ['ravi'], strange: 'guest', value: null, why: 'is a guest there' },
      { name: 'somebody of another company reads along', asks: 'dana', with: [], strange: 'other_company', value: null, why: 'people of another company read too' },
      { name: 'another program reads along', asks: 'dana', with: ['ravi'], strange: 'bot', value: null, why: 'is another program that reads along there' },
      { name: 'one of them has left the organisation', asks: 'dana', with: ['ravi'], value: null, why: 'Ravi R. has not connected an account there',
        before: async () => { [taken] = await X.w.t.admin`select * from memberships where org_id = ${X.A} and user_id = ${P.ravi.userId}`; await X.w.t.admin`delete from memberships where org_id = ${X.A} and user_id = ${P.ravi.userId}` },
        after: async () => { await X.w.t.admin`insert into memberships ${X.w.t.admin(taken!)}`; await W.link(who.ravi, P.ravi); await cities(P.ravi, ['Berlin']) } },
      { name: 'the time of one of them is over', asks: 'dana', with: ['ravi'], value: null, why: 'Ravi R. is no member of the organisation any more',
        before: member(() => P.ravi, () => ({ ends_at: new Date(Math.min(Date.now(), X.w.clock.now) - 60_000) })), after: member(() => P.ravi, () => ({ ends_at: null })) },
      { name: 'the settings of the channel show no numbers', asks: 'dana', with: ['ravi'], value: null, why: 'No numbers are shown in that channel',
        before: async ({ id, room }) => expect((await W.api(P.adam, 'PATCH', `/chat-rooms/${id}`, { shows: { data: false }, version: (await W.room(room)).version })).status).toBe(200) },
      // the source of orders is the same for everybody, whatever their city is
      { name: 'the rows are the same for everybody', asks: 'dana', with: ['ravi', 'sam', 'nils'], value: '5,000 orders' },
    ]
    for (const mix of MIXES.filter(({ strange }) => hasPrograms || strange !== 'bot')) {
      test(`who reads it: ${mix.name}`, async () => {
        const people = [who[mix.asks], ...mix.with.map((one) => who[one])]
        const at = mix.strange === 'other_company' ? await shared(people) : await channel(people)
        if (mix.strange) await W.fake.moves!({ id: `new:${mix.strange}-${++n}`, name: `Gail ${n}` }, at.room, true, mix.strange)
        await mix.before?.(at)
        const orders = count({ sql: 'select count(*) as n from sales.orders', check_sql: 'select sum(n) as n from (select customer_id, count(*) as n from sales.orders group by customer_id) by_customer', unit: 'orders', checked_how: 'As the sum of its customers' })
        const isOrders = mix.value?.endsWith('orders') === true
        // alone they are counted once more, with their own rights
        X.model.reset((got) => ({ calls: [isOrders ? orders : count()], ...(got.talk.length > 40 && { text: 'enough' }) }))
        const spot = thread(at.room)
        const before = W.fake.shown(own(who[mix.asks])).length
        try {
          await says(who[mix.asks], spot, isOrders ? 'How many orders do we have?' : QUESTION)
        } finally {
          await mix.after?.()
        }
        const there = W.fake.shown(spot)
        const alone = W.fake.shown(own(who[mix.asks])).slice(before)
        expect(there).toHaveLength(1)
        const all = words(spot)
        if (mix.value === null) {
          expect(all).toBe(`${who[mix.asks].name}, not everybody in this channel may see what this needs. So the answer comes only to you. []`)
          expect(alone).toHaveLength(1)
          expect(alone[0]!.text).toContain(mix.why!)
          expect(alone[0]!.text).toContain(mix.asks === 'dana' ? BOTH : BERLIN)
          expect(labels(alone[0]!)).toEqual(['Open', WRONG])
          expect(alone[0]!.buttons[0]!.link).not.toContain('#')
        } else {
          expect(alone).toEqual([])
          expect(all).toContain(mix.value)
          if (mix.part) expect(all).toContain(`Only what everybody in this channel may see: ${mix.part}.`)
          else expect(all).not.toContain('Only what everybody')
          expect(labels(there[0]!)).toEqual(mix.part ? [ME, 'Open', WRONG] : ['Open', WRONG])
          // the others find the words behind the link, and ask for themselves
          const { hash } = new URL(there[0]!.buttons.find(({ label }) => label === 'Open')!.link!)
          expect(new URLSearchParams(hash.slice(1)).get('ask')).toMatch(/^How many (customers|orders) do we have\?$/)
        }
        // no other number of it stands there
        expect([...all.matchAll(/[\d,.]+ (?:customers|orders)/g)].map(([one]) => one)).toEqual(mix.value === null ? [] : [mix.value])
        expect(W.errors).toEqual([])
      })
    }
  })

  // ── what the tests below say ──────────────────────────────────────────────────────────
  const ORDERS = count({ sql: 'select count(*) as n from sales.orders', check_sql: 'select sum(n) as n from (select customer_id, count(*) as n from sales.orders group by customer_id) by_customer', unit: 'orders', checked_how: 'As the sum of its customers' })
  /** The model counts the same at each question, also when it is asked once more with other rights. */
  const counts = (call = count()) => X.model.reset(() => ({ calls: [call] }))
  const asRoom = async (...people: Array<keyof typeof who>): Promise<{ room: Room; id: string; at: Spot }> => {
    const made = await channel(people.map((one) => who[one]))
    return { ...made, at: thread(made.room) }
  }
  const aloneOf = (one: keyof typeof who) => {
    const before = W.fake.shown(own(who[one])).length
    return () => W.fake.shown(own(who[one])).slice(before)
  }
  const starts = async (): Promise<number> => (await X.w.t.admin`select count(*)::int as n from cowork_threads where org_id = ${X.A}`)[0]!.n as number
  const rowsOf = async () => (await X.w.t.admin`select id, kind, content, place, sent, held_by from cowork_chat_messages where program_id = ${W.programId} and kind in ('data', 'data_note') order by position`) as Array<{ id: string; kind: string; content: Record<string, any>; place: string; sent: unknown[]; held_by: string | null }>

  describe('what somebody presses', () => {
    test('with my rights, only for me: each gets their own number, alone, and the channel stays as it is', async () => {
      const { at } = await asRoom('dana', 'ravi')
      counts()
      await says(who.dana, at, QUESTION)
      const shown = last(at)
      for (const [one, value] of [['dana', BOTH], ['ravi', BERLIN]] as const) {
        const alone = aloneOf(one)
        await press(who[one], at, shown, ME)
        expect(alone()).toHaveLength(1)
        expect(alone()[0]!.text).toContain(value)
        expect(alone()[0]!.text).toContain('counted with your own rights. Only you see this.')
        expect(labels(alone()[0]!)).toEqual(['Open', WRONG])
        // a second press a moment later asks nothing more
        await press(who[one], at, shown, ME)
        expect(alone()).toHaveLength(1)
      }
      expect(W.fake.shown(at)).toEqual([shown])
      // the same words once more, with the answer that stood alone as what came before: nothing of it is in the channel
      await says(who.ravi, at, 'And how many customers are there in Berlin?')
      expect(words(at)).not.toContain(BOTH)
      expect(W.errors).toEqual([])
    })

    test('somebody who may ask nothing here gets nothing by a press', async () => {
      const { at, room } = await asRoom('dana', 'ravi')
      counts()
      await says(who.dana, at, QUESTION)
      const [shown, asked] = [last(at), X.model.asked.length]
      const [viewer, mia] = [aloneOf('viewer'), aloneOf('mia')]
      await W.fake.moves!(who.viewer, room, true)
      await W.fake.moves!(who.mia, room, true)
      for (const one of ['viewer', 'mia'] as const) for (const label of [ME, WRONG]) await press(who[one], at, shown, label)
      expect(X.model.asked.length).toBe(asked)
      for (const text of [...viewer(), ...mia()].map((one) => one.text)) expect(text).not.toMatch(/\d+ customers|shop/)
      expect(words(at)).toContain('To ask for a number you need the role Editor')
      expect((await rowsOf()).filter(({ kind }) => kind === 'data_note')).toEqual([])
    })

    test('one of several meanings: who chose it stands there, the answer is below, and a second press is too late', async () => {
      const { at } = await asRoom('dana', 'ravi')
      X.model.reset((_, nth) => ({ calls: [nth === 1 ? ['ask_back', { question: 'Which customers?', options: ['All of them', 'Those of this year'] }] : count()] }))
      await says(who.dana, at, QUESTION)
      const asks = last(at)
      expect([asks.text, labels(asks)]).toEqual(['Which customers?', ['All of them', 'Those of this year']])
      await press(who.ravi, at, asks, 'All of them')
      await press(who.dana, at, asks, 'Those of this year')
      const now = W.fake.shown(at)
      expect(now).toHaveLength(2)
      expect(now[0]!.text).toBe('Ravi R. chose: All of them')
      expect(now[1]!.text).toContain(BERLIN)
      expect(X.model.asked.at(-1)!.talk.join('\n') + X.model.asked.at(-1)!.instructions).toContain(QUESTION)
      expect(W.errors).toEqual([])
    })

    test('this is wrong: what is right becomes a note about the source in the name of whoever wrote it, and the next answer knows it', async () => {
      const { at } = await asRoom('dana', 'ravi')
      counts()
      await says(who.dana, at, QUESTION)
      await press(who.ravi, at, last(at), WRONG)
      const form = last(at)
      expect(form.text).toContain('What is wrong?')
      await press(who.ravi, at, form, NOTE, { right: ' ' })
      expect(last(at).text).toContain('Write a sentence first.')
      // where the field itself does not hold it back
      const isHeld = await press(who.ravi, at, last(at), NOTE, { right: 'x'.repeat(601) }).then(() => false, () => true)
      if (!isHeld) expect(last(at).text).toContain('at most 600 characters')
      const right = `Customers of the test ${n} are no customers.`
      await press(who.ravi, at, last(at), NOTE, { right })
      expect(last(at).text).toContain('Ravi R. wrote down what is right about sales.customers in shop')
      const notes = await X.w.t.admin`select note, state, person_id as "personId" from data_notes where note = ${right}`
      expect(notes.map((one: object) => ({ ...one }))).toEqual([{ note: right, state: 'kept', personId: P.ravi.userId }])
      // who presses the old form again writes nothing twice
      await press(who.ravi, at, form, NOTE, { right })
      expect(await X.w.t.admin`select 1 from data_notes where note = ${right}`).toHaveLength(1)
      const before = W.fake.shown(at)[0]!
      await press(who.ravi, at, last(at), 'Ask again')
      expect(X.model.asked.at(-1)!.instructions + X.model.asked.at(-1)!.talk.join('\n')).toContain(right)
      expect(words(at)).toContain(BERLIN)
      expect(before.text).toContain(BERLIN)
      await X.w.t.admin`delete from data_notes where note = ${right}`
      expect(W.errors).toEqual([])
    })

    test('this is wrong: the agent looks why, with the rights of whoever pressed it, also below the question of somebody else, and nothing of what they wrote stays in the chat on our side', async () => {
      const { at } = await asRoom('dana', 'ravi')
      counts()
      await says(who.dana, at, QUESTION)
      const answer = last(at)
      await press(who.ravi, at, answer, WRONG)
      const form = last(at)
      await press(who.ravi, at, form, 'Send', { right: ' ', number: '' })
      expect(last(at).text).toContain('Say what is wrong, or write the right number.')
      await press(who.ravi, at, last(at), 'Send', { right: 'Too few.', number: 'twelve' })
      expect(last(at).text).toContain('with digits alone, such as 1234.5')
      const said = `Those of ${tag} who left are counted too.`
      const calledWrong = async () => (await X.w.t.admin`
        select s.said, s.right_is as "right", s.person_id as "personId", s.about_kind as "kind", s.about_id as "about", w.looker_id as "lookerId", w.state, w.id from company_wrong_said s
        join company_wrong_answers w on w.org_id = s.org_id and w.id = s.wrong_id where s.org_id = ${X.A} order by s.at`).map((one: object) => ({ ...one }))
      expect(await calledWrong()).toEqual([])
      await press(who.ravi, at, last(at), 'Send', { right: said, number: '1,200' })
      const [asked] = await X.w.t.admin`select id from company_map_asked where org_id = ${X.A} order by created_at desc limit 1`
      const [one] = await calledWrong()
      expect(one).toMatchObject({ said, right: '1200', personId: P.ravi.userId, kind: 'asked', about: asked!.id, lookerId: P.ravi.userId, state: 'looking' })
      expect(last(at).text).toContain('Ravi R. said that this is wrong. The agent looks why, and Ravi R. hears in the app what comes of it.')
      expect(JSON.stringify(last(at).buttons)).toContain(`/map/quality?wrong=${(one as { id: string }).id}`)
      // the old form twice, and the note after it, change nothing
      await press(who.ravi, at, form, 'Send', { right: said, number: '1,200' })
      await press(who.ravi, at, form, NOTE, { right: said })
      expect([(await calledWrong()).length, (await X.w.t.admin`select 1 from data_notes where note = ${said}`).length]).toEqual([1, 0])
      // whoever asked says the same: it is looked at once, with two voices
      await press(who.dana, at, answer, WRONG)
      await press(who.dana, at, last(at), 'Send', { right: '', number: '1200' })
      const both = await calledWrong() as Array<{ id: string; personId: string }>
      expect([both.map(({ personId }) => personId), new Set(both.map(({ id }) => id)).size]).toEqual([[P.ravi.userId, P.dana.userId], 1])
      const kept = JSON.stringify(await X.w.t.admin`select content, sent from cowork_chat_messages where org_id = ${X.A}`)
      expect([kept.includes(said), kept.includes('1,200'), kept.includes('"1200"')]).toEqual([false, false, false])
      await X.w.t.admin`delete from company_wrong_answers where org_id = ${X.A}`
      expect(W.errors).toEqual([])
    })

    test('this is wrong, of an answer that is old: what is left is the note, and where there is none either whoever pressed hears why, alone', async () => {
      const { at } = await asRoom('dana', 'ravi')
      counts()
      await says(who.dana, at, QUESTION)
      const answer = last(at)
      await X.w.t.admin`delete from company_map_asked where org_id = ${X.A}`
      await press(who.dana, at, answer, WRONG)
      expect([last(at).text.includes('What is right?'), labels(last(at))]).toEqual([true, ['Write it down']])
      await X.w.t.admin`update cowork_chat_messages set content = content - 'source' where org_id = ${X.A} and kind = 'data'`
      const before = W.fake.shown(at).length
      await press(who.ravi, at, answer, WRONG)
      await press(who.ravi, at, answer, WRONG)
      expect(W.fake.shown(at)).toHaveLength(before)
      expect(W.fake.shown(own(who.ravi)).filter(({ text }) => text.includes('This answer cannot be looked at any more'))).toHaveLength(1)
      expect(W.errors).toEqual([])
    })

    test('a model that does not answer is said so, and "Try again" asks once more in the same message', async () => {
      const { at } = await asRoom('dana')
      X.model.reset(() => ({ status: 500 }))
      await says(who.dana, at, QUESTION)
      expect(last(at).text).toBe('I could not answer this now. Try it again in a moment.')
      counts()
      await press(who.dana, at, last(at), 'Try again')
      expect(W.fake.shown(at)).toHaveLength(1)
      expect(last(at).text).toContain(BOTH)
    })
  })

  describe('what is a question for a number, and what is not', () => {
    test('a second question goes on from the one above it, whoever asks, and thanks are no question', async () => {
      const { at } = await asRoom('dana', 'ravi')
      counts()
      await says(who.dana, at, QUESTION)
      await says(who.ravi, at, 'and only in Berlin?')
      expect(W.fake.shown(at)).toHaveLength(2)
      expect(X.model.asked.at(-1)!.instructions + X.model.asked.at(-1)!.talk.join('\n')).toContain(QUESTION)
      const asked = X.model.asked.length
      await says(who.dana, at, 'thanks!')
      // talk of the others is never answered
      await says(who.ravi, at, 'How many customers were there last year?', { aside: true })
      expect([W.fake.shown(at).length, X.model.asked.length]).toEqual([2, asked])
      // somewhere else it is a new beginning
      const other = thread(at.room!)
      await says(who.dana, other, 'How many customers are in Berlin?')
      expect(X.model.asked.at(-1)!.instructions + X.model.asked.at(-1)!.talk.join('\n')).not.toContain('and only in Berlin?')
    })

    test('work stays work, "task:" makes it work, and "data:" a question', async () => {
      const { at, room } = await asRoom('dana')
      counts()
      const before = await starts()
      for (const text of ['Repair the total of orders with a voucher', `task: ${QUESTION}`]) {
        const spot = thread(room)
        await says(who.dana, spot, text)
        // it asks for the repository, as before
        expect(words(spot)).toContain(W.T.repos.app.name)
        expect(words(spot)).not.toContain('customers')
      }
      expect([X.model.asked.length, await starts()]).toEqual([0, before])
      await says(who.dana, at, 'data: our customers')
      expect(last(at).text).toContain(BOTH)
    })

    test('a word of the company map in a question with a time makes it a question for a number, from the moment that the map has it', async () => {
      const text = 'What did buyers bring us in 2026?'
      const map = async (person: Person, method: string, rest: string, body?: unknown) => { const got = await X.app.call(person, method, `/api/v1/orgs/${X.A}/company-map${rest}`, body); expect([got.status, got.text.slice(0, 300)]).toEqual([method === 'POST' && rest === '/entries' ? 201 : 200, expect.any(String)]); return got.body }
      const { room } = await asRoom('dana')
      counts()
      const isAsked = async (words: string): Promise<boolean> => {
        const [at, before] = [thread(room), X.model.asked.length]
        await says(who.dana, at, words)
        return X.model.asked.length > before && last(at).text.includes(BOTH)
      }
      expect(await isAsked(text)).toBe(false)
      const word = { id: 'buyer', title: 'Buyer', description: 'Who buys from us.', source: { kind: 'person', ref: 'Adam' }, owner: 'role:sales', valid: { from: '2026-01-01', until: null } }
      await map(X.P.editor, 'POST', '/entries', { kind: 'word', content: word })
      expect(await isAsked(text)).toBe(false)
      const { digest: seen, revision } = await map(X.P.admin, 'GET', '/entries/word/buyer')
      await map(X.P.admin, 'POST', '/entries/word/buyer', { decision: 'approve', seen, revision })
      expect([await isAsked(text), await isAsked('What happens when a buyer signs in twice?'), await isAsked('Repair the list of buyers of 2026')]).toEqual([true, false, false])
      await map(X.P.admin, 'POST', '/entries/word/buyer', { decision: 'take_out', revision: (await map(X.P.admin, 'GET', '/entries/word/buyer')).revision, note: '' })
      expect(await isAsked(text)).toBe(false)
    })

    test('below the work of a thread everything is for that work, also a question for a number; only "data:" is not', async () => {
      const { at, id, room } = await asRoom('dana')
      const { version } = await W.room(room)
      expect((await W.api(P.adam, 'PATCH', `/chat-rooms/${id}`, { repositoryId: W.T.repos.app.id, version })).status).toBe(200)
      counts()
      const before = await starts()
      await says(who.dana, at, 'Repair the total of orders with a voucher')
      expect(await starts()).toBe(before + 1)
      await says(who.dana, at, QUESTION)
      expect(W.last().told.at(-1)).toContain(QUESTION)
      expect([X.model.asked.length, words(at).includes('customers')]).toEqual([0, false])
      await says(who.dana, at, `data: ${QUESTION}`)
      expect(last(at).text).toContain(BOTH)
      expect(W.last().told.at(-1)).not.toContain('data:')
    })

    test('for somebody without the right, or without a source, it is what it was before; only "data:" says why', async () => {
      const viewer = aloneOf('viewer')
      counts()
      await says(who.viewer, own(who.viewer), 'data: customers')
      expect(viewer().at(-1)!.text).toContain('To ask for a number you need the role Editor')
      await X.x.change(X.sales.id, { audience: { of: 'people', people: [P.ravi.userId] } })
      try {
        const dana = aloneOf('dana')
        await says(who.dana, own(who.dana), 'data: customers')
        expect(dana().at(-1)!.text).toBe('There is no source that you may ask. Whoever looks after the sources can open one for you.')
      } finally {
        await X.x.change(X.sales.id, { audience: { of: 'everyone', people: [] } })
      }
      expect(X.model.asked).toEqual([])
    })

    test('the same message twice is answered once', async () => {
      const { at } = await asRoom('dana')
      counts()
      const raw = await W.fake.write({ by: who.dana, in: at, text: QUESTION })
      await Promise.all([W.post(raw), W.post(raw)])
      await W.settle(5_000, { workers: 4 })
      await W.hear(raw)
      expect(W.fake.shown(at)).toHaveLength(1)
      expect(X.model.asked).toHaveLength(1)
    })
  })

  describe('while it is counted', () => {
    /** Something happens when the model is asked for the nth time. */
    const meanwhile = (what: (nth: number) => Promise<unknown>) => X.model.reset(async (_, nth) => { await what(nth); return { calls: [count()] } })

    test('somebody comes in who may see less: the answer is thrown away, and counted for all of them', async () => {
      const { at, room } = await asRoom('dana')
      meanwhile(async (nth) => { if (nth === 1) await W.fake.moves!(who.ravi, room, true) })
      await says(who.dana, at, QUESTION)
      expect(last(at).text).toContain(BERLIN)
      expect(words(at)).not.toContain(BOTH)
      expect(W.fake.shown(at)).toHaveLength(1)
    })

    test('somebody comes in who may see nothing of it: it goes to the one who asked, and the channel hears no number', async () => {
      const { at, room } = await asRoom('dana')
      const alone = aloneOf('dana')
      meanwhile(async (nth) => { if (nth === 1) await W.fake.moves!(who.mia, room, true) })
      await says(who.dana, at, QUESTION)
      expect(words(at)).not.toMatch(/\d/)
      expect(alone()).toHaveLength(1)
      expect(alone()[0]!.text).toContain(BOTH)
    })

    test('people come all the time: after three times it says so, and shows nothing', async () => {
      const { at, room } = await asRoom('dana')
      const more = [who.ravi, who.nora, who.sam]
      // each of them may see what the others may
      await cities(P.sam, ['Berlin'])
      try {
        counts()
        const { ask } = W.env.data
        W.env.data.ask = async (q) => { await ask(q); const next = more.shift(); if (next) await W.fake.moves!(next, room, true) }
        try { await says(who.dana, at, QUESTION) } finally { W.env.data.ask = ask }
        expect(last(at).text).toContain('People come into this channel while I look this up')
        expect(words(at)).not.toMatch(/\d+ customers/)
        await press(who.dana, at, last(at), 'Try again')
        expect(last(at).text).toContain(BERLIN)
      } finally {
        await cities(P.sam, ['Köln'])
      }
    })

    test('the bot is taken out, or whoever asked loses their right: nothing goes out', async () => {
      const out = await asRoom('dana')
      const alone = aloneOf('dana')
      meanwhile(async () => void (await W.post(W.fake.removed(out.room)), await W.settle(0)))
      await says(who.dana, out.at, QUESTION)
      await W.later(10 * MINUTE)
      expect(words(out.at)).not.toMatch(/\d+ customers/)
      expect(alone()).toEqual([])
      const { at } = await asRoom('dana')
      meanwhile(async () => void (await X.w.t.admin`update memberships set role = 'viewer' where org_id = ${X.A} and user_id = ${P.dana.userId}`))
      try {
        await says(who.dana, at, QUESTION)
        expect(last(at).text).toBe('This question was not answered: whoever asked may not ask here any more.')
      } finally {
        await X.w.t.admin`update memberships set role = 'editor' where org_id = ${X.A} and user_id = ${P.dana.userId}`
      }
    })

    test('the right is taken away when the number is counted already, and before it goes out', async () => {
      const { at } = await asRoom('dana')
      counts()
      const { ask } = W.env.data
      const alone = aloneOf('dana')
      for (const spot of [at, own(who.dana)]) {
        W.env.data.ask = async (q) => { await ask(q); await X.w.t.admin`update memberships set role = 'viewer' where org_id = ${X.A} and user_id = ${P.dana.userId}` }
        try {
          await says(who.dana, spot, QUESTION)
          expect(last(spot).text).toBe('This question was not answered: whoever asked may not ask here any more.')
        } finally {
          W.env.data.ask = ask
          await X.w.t.admin`update memberships set role = 'editor' where org_id = ${X.A} and user_id = ${P.dana.userId}`
        }
      }
      expect(alone().filter(({ text }) => /\d+ customers/.test(text))).toEqual([])
    })

    test('the chat program does not take the answer at first: it is counted once, and shown once', async () => {
      for (const problem of ['busy', 'away', 'lost_answer'] as const) {
        const { at } = await asRoom('dana')
        // the first call is "I look it up", the next one the answer
        meanwhile(async () => W.fake.fail(problem))
        await says(who.dana, at, QUESTION)
        await W.later(5 * MINUTE)
        expect([problem, W.fake.shown(at).length, last(at).text.includes(BOTH)]).toEqual([problem, 1, true])
      }
    })

    test('the chat program asks to wait again and again, because so much is said there: the answer comes when it is its turn, and after ten minutes a sentence', async () => {
      const { at } = await asRoom('dana')
      // more often than anything else may fail
      meanwhile(async () => W.fake.fail(...Array.from({ length: 60 }, () => 'busy' as const)))
      await says(who.dana, at, QUESTION)
      await W.later(8 * MINUTE)
      expect([W.fake.shown(at).length, last(at).text.includes(BOTH), X.model.asked.length]).toEqual([1, true, 1])

      const other = await asRoom('dana')
      counts()
      meanwhile(async () => { W.fake.fail(...Array.from({ length: 60 }, () => 'busy' as const)); X.w.clock.now += 11 * MINUTE })
      await says(who.dana, other.at, QUESTION)
      await W.later(5 * MINUTE)
      expect([W.fake.shown(other.at).length, last(other.at).text]).toEqual([1, 'I could not answer this now. Try it again in a moment.'])
      await press(who.dana, other.at, last(other.at), 'Try again')
      expect(last(other.at).text).toContain(BOTH)
    })
  })

  describe('limits', () => {
    const many = async (content: object, howMany: number): Promise<void> => void (await X.w.t.admin`
      insert into cowork_chat_messages (id, org_id, program_id, place, slot, kind, content, created_at, sent_at)
      select gen_random_uuid(), ${X.A}, ${W.programId}, 'somewhere else', 'many:' || gen_random_uuid(), 'data', ${JSON.stringify(content)}::text::jsonb, ${new Date(X.w.clock.now)}, ${new Date(X.w.clock.now)}
      from generate_series(1, ${howMany})`)

    test('so many of a channel in a day, whoever asks; two at the same moment are not both the last one', async () => {
      // an hour begins
      X.w.clock.now = Math.ceil(X.w.clock.now / (60 * MINUTE)) * 60 * MINUTE + MINUTE
      const { at, room, id } = await asRoom('dana', 'ravi')
      counts()
      await many({ personId: P.nora.userId, to: 'all', roomId: id, end: { what: 'shown' } }, 199)
      const other = thread(room)
      const [one, two] = [await W.fake.write({ by: who.dana, in: at, text: QUESTION }), await W.fake.write({ by: who.ravi, in: other, text: QUESTION })]
      await Promise.all([W.post(one), W.post(two)])
      await W.settle(5_000, { workers: 4 })
      expect(X.model.asked).toHaveLength(1)
      expect([words(at), words(other)].filter((text) => text.includes('In this channel 200 questions for a number were asked in the last 24 hours'))).toHaveLength(1)
      // once an hour it says so there, and each can still ask alone
      const [full, by] = words(at).includes('In this channel 200') ? [at, who.dana] : [other, who.ravi]
      await says(by, full, 'How many customers are there?')
      expect(words(full).split('In this channel 200 questions')).toHaveLength(2)
      const alone = aloneOf('dana')
      await says(who.dana, own(who.dana), QUESTION)
      expect(alone().at(-1)!.text).toContain(BOTH)
      await W.later(25 * 60 * MINUTE)
      const latest = thread(room)
      await says(who.dana, latest, QUESTION)
      expect(last(latest).text).toContain(BERLIN)
    })

    test('two that are counted at the same moment: the second one waits until the first one stands there', async () => {
      const { id } = await asRoom('dana')
      await many({ personId: P.nora.userId, to: 'all', roomId: id, end: { what: 'shown' } }, 199)
      const at = new Date(X.w.clock.now)
      const full = (personId: string, then: (tx: OrgTx) => Promise<void> = async () => undefined) => X.w.t.db.withOrg(X.A, async (tx) => { const found = await dataFull(tx, { roomId: id, personId, at }); await then(tx); return found })
      let other: Promise<'room' | 'person' | null> | undefined
      const one = await full(P.dana.userId, async (tx) => {
        await tx.named('test.one_more')`insert into cowork_chat_messages (id, org_id, program_id, place, slot, kind, content, created_at, sent_at) values (gen_random_uuid(), ${X.A}, ${W.programId}, 'somewhere else', 'many:last', 'data', ${JSON.stringify({ personId: P.dana.userId, to: 'all', roomId: id, end: { what: 'shown' } })}::text::jsonb, ${at}, ${at})`
        other = full(P.ravi.userId)
        await Bun.sleep(300)
      })
      expect([one, await other]).toEqual([null, 'room'])
      await X.w.t.admin`delete from cowork_chat_messages where slot like 'many:%'`
    })

    test('so many of a person in a day, in every chat together, also by pressing', async () => {
      const { at } = await asRoom('ravi')
      counts()
      await says(who.ravi, at, QUESTION)
      const shown = last(at)
      await many({ personId: P.ravi.userId, to: 'me', roomId: null, end: { what: 'shown' } }, 99)
      const [alone, asked] = [aloneOf('ravi'), X.model.asked.length]
      await says(who.ravi, own(who.ravi), QUESTION)
      expect(alone().at(-1)!.text).toContain('You have asked 100 questions for a number here in the last 24 hours')
      await press(who.ravi, at, shown, ME)
      expect(X.model.asked.length).toBe(asked)
      await X.w.t.admin`delete from cowork_chat_messages where slot like 'many:%'`
    })
  })

  describe('a process that is stopped', () => {
    test('what it held is nobody else\'s for as long as an answer may take, and then it is', async () => {
      const at = new Date(X.w.clock.now)
      const after = (ms: number): Date => new Date(at.getTime() + ms)
      const [id, one, two, three] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      await X.w.t.admin`insert into cowork_chat_messages (id, org_id, program_id, place, slot, kind, content, created_at, sent, sent_version, version) values (${id}, ${X.A}, ${W.programId}, 'somewhere else', ${id}, 'data', ${JSON.stringify({ personId: P.dana.userId, to: 'me', end: null })}::text::jsonb, ${at}, '[{"id":"1","digest":"1"}]'::jsonb, 1, 1)`
      const take = async (worker: string, now: Date) => { const found = await X.w.t.db.withOrg(X.A, (tx) => takeData(tx, id, worker, now, new Date(now.getTime() + MINUTE))); return found === null || found === 'held' ? found : 'taken' }
      const end = (worker: string) => X.w.t.db.withOrg(X.A, (tx) => endData(tx, id, worker, { personId: P.dana.userId, to: 'me', end: { what: 'shown' } } as never, { isSent: true, sentId: '1', at }))
      expect([await take(one, at), await take(two, after(59_000)), await take(two, after(61_000))]).toEqual(['taken', 'held', 'taken'])
      // the first one comes back, and has nothing to say any more
      expect([await end(one), await end(two), await take(three, after(10 * MINUTE))]).toEqual([false, true, null])
      await X.w.t.admin`delete from cowork_chat_messages where id = ${id}`
    })

    test('at every step, before and after it is written down: one message with one answer, and none is lost', async () => {
      const real = W.env.db
      let [runs, twice] = [0, 0]
      const runWith = async (isForAll: boolean): Promise<void> => {
        const { room } = await asRoom('dana', ...(isForAll ? (['ravi'] as const) : (['mia'] as const)))
        for (const when of ['before', 'after'] as const) {
          for (let nth = 1; ; nth++) {
            let [count_, reached, isDead] = [0, false, false]
            W.env.db = Object.create(real, { withOrg: { value: async (orgId: string, work: never, o: { name?: string }) => {
              // a stopped process does nothing more, until another one begins with the question
              if (o?.name === 'cowork_chat.data_begin') isDead = false
              if (isDead && o?.name?.startsWith('cowork_chat.data_')) throw new Error('the process was stopped')
              const isIt = !reached && o?.name?.startsWith('cowork_chat.') === true && ++count_ === nth
              if (isIt) reached = isDead = true
              if (isIt && when === 'before') throw new Error('the process was stopped')
              const result = await real.withOrg(orgId, work, o)
              if (isIt) throw new Error('the process was stopped')
              return result
            } } }) as typeof real
            const [at, alone] = [thread(room), aloneOf('dana')]
            counts()
            X.w.clock.now += 5 * MINUTE
            const raw = await W.fake.write({ by: who.dana, in: at, text: QUESTION })
            // a chat program sends it again until somebody has taken it
            while ((await W.post(raw)).status !== 200);
            await W.settle()
            await W.later(11 * MINUTE)
            W.env.db = real
            runs++
            const said = words(at)
            // a process that was stopped after a message went out, and before that was written down, asks the chat program for it. Where it cannot, "I look it up" stands there once more
            const answers = alone().filter(({ text }) => findsOwn || text !== 'I look it up …')
            twice += alone().length - answers.length
            expect([when, nth, W.fake.shown(at).length, said.includes(isForAll ? BERLIN : 'not everybody in this channel') ? true : said, answers.length, answers.every(({ text }) => text.includes(BOTH))]).toEqual([when, nth, 1, true, isForAll ? 0 : 1, true])
            expect((await rowsOf()).filter(({ kind, content, held_by }) => kind === 'data' && (content?.end === null || held_by !== null))).toEqual([])
            await X.w.t.admin`delete from cowork_chat_messages where kind = 'data'`
            if (!reached) break
          }
        }
      }
      await runWith(true)
      await runWith(false)
      expect(runs).toBeGreaterThanOrEqual(30)
      expect(twice).toBeLessThanOrEqual(findsOwn ? 0 : 2)
      console.log(`[kills] ${runs} runs in which the process was stopped, and ${twice} times "I look it up" stood there twice`)
    }, 900_000)
  })

  test('the database of the platform is away for a moment while it is counted, and once more as the answer is written down: it holds out, and nothing is there twice', async () => {
    const real = W.env.db
    for (const people of [['dana', 'ravi'], ['dana', 'mia']] as const) {
      const { at } = await asRoom(...people)
      const alone = aloneOf('dana')
      let back = 0
      const isIn = new Set<string>()
      W.env.db = Object.create(real, { withOrg: { value: (orgId: string, work: never, o: { name?: string }) => {
        // each of its steps finds it away, for a second together
        if (o?.name?.startsWith('cowork_chat.data_') && !isIn.has(o.name)) { isIn.add(o.name); back = performance.now() + 200 }
        return performance.now() < back ? Promise.reject(new DbUnavailableError('connection', 'the database is away')) : real.withOrg(orgId, work, o)
      } } }) as typeof real
      counts()
      try {
        await says(who.dana, at, QUESTION)
      } finally {
        W.env.db = real
      }
      const isForAll = people[1] === 'ravi'
      expect(isIn.size).toBeGreaterThan(4)
      expect([people[1], W.fake.shown(at).length, (isForAll ? W.fake.shown(at) : alone()).map(({ text }) => text)]).toEqual([people[1], 1, [expect.stringContaining(isForAll ? BERLIN : BOTH)]])
      // the plan of the same question is kept, so the second time nobody asks the model
      expect(X.model.asked.length).toBeLessThanOrEqual(1)
    }
  })

  describe('what stands there', () => {
    test('the names of a source call nobody, lead nowhere and do not break the message, and nothing of it is kept', async () => {
      const bad = ['@channel', '<!here>', '<https://evil.example|press me>', '[press me](https://evil.example)', '<at>everyone</at>', '**bold** _and_ `code`', '# title', 'x'.repeat(300)]
      const names = [...bad, ...Array.from({ length: 52 }, (_, i) => `Region ${i} marker-${tag}`)]
      await X.shop.admin.query('update sales.orders set "order" = name from unnest($1::text[]) with ordinality as names(name, n) where id = n', [names])
      const { at } = await asRoom('dana')
      const sql = `select "order" as name, id as n from sales.orders where id <= ${names.length} order by id`
      counts(count({ sql, check_sql: null, no_check: 'none', label_column: 'name', row: 'all', unit: null }))
      await says(who.dana, at, 'How many orders are there by region?')
      const shown = last(at)
      expect(shown.text).toContain('marker-')
      expect(W.fake.shown(at)).toHaveLength(1)
      expect(shown.text).toMatch(/And \d+ more in the app\./)
      const state = (W.fake as unknown as { state(): unknown }).state()
      const raw = JSON.stringify(state)
      // `<at>` calls people in Teams alone, and Slack reads it as a word
      for (const live of ['"text":"@channel', '<!here>', '<https://evil.example|', ...(tag === 'dataslack' ? [] : ['<at>everyone</at>'])]) expect([live, raw.includes(live)]).toEqual([live, false])
      // beside its blocks a message of Slack has its words once more, for the phone: no Markdown is read there, and the name stands letter for letter
      const marked = JSON.stringify(state, function (this: { blocks?: unknown[] }, key, value: unknown) { return key === 'text' && this.blocks?.length ? '' : value })
      expect(marked).toContain('Region 1 marker')
      expect(marked).not.toContain('](https://evil.example)')
      // nothing of it stands in any table of ours
      const tables = (await X.w.t.admin`select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`) as Array<{ name: string }>
      const found: string[] = []
      for (const { name } of tables) if ((await X.w.t.admin.unsafe(`select 1 from "${name}" t where t::text like '%marker-${tag}%' limit 1`)).length > 0) found.push(name)
      expect(found).toEqual([])
    })

    test('several rows are drawn by the chat program itself, with the same numbers in the text', async () => {
      const names = ['North', '<!here>', '@channel', '[West](https://evil.example)']
      await X.shop.admin.query('update sales.orders set "order" = name from unnest($1::text[]) with ordinality as names(name, n) where id = n', [names])
      const { at } = await asRoom('dana')
      counts(count({ sql: 'select "order" as name, id * 10 as n from sales.orders where id <= 4 order by id', check_sql: null, no_check: 'none', label_column: 'name', row: 'all', unit: 'orders' }))
      await says(who.dana, at, 'How many orders are there by region?')
      const shown = last(at)
      for (const value of ['10 orders', '20 orders', '30 orders', '40 orders']) expect(shown.text).toContain(value)
      const raw = JSON.stringify((W.fake as unknown as { state(): unknown }).state())
      expect(raw).toContain(W.fake.kind.kind === 'slack' ? '"label":"North","value":10}' : '{"x":"North","y":10}')
      expect(raw).not.toContain('<!here>')
    })

    test('who was shown something is in the audit log, without the number; what goes to one person alone is not', async () => {
      const { at, id } = await asRoom('dana', 'ravi')
      counts(ORDERS)
      await says(who.dana, at, 'How many orders do we have?')
      const rows = (await X.w.t.admin`select actor_id as "actor", details from audit_events where action = 'cowork_chat.number_shown' and target_id = ${id}`) as Array<{ actor: string; details: Record<string, unknown> }>
      expect(rows.map((one) => ({ ...one }))).toEqual([{ actor: P.dana.userId, details: { programId: W.programId, kind: W.fake.kind.kind, question: expect.any(String), result: 'card', connection: 'shop', readers: 3, isPart: false } }])
      expect(JSON.stringify(rows)).not.toContain('5000')
      await press(who.dana, at, last(at), 'Open').catch(() => undefined)
    })
  })

  describe('the switch and the setting', () => {
    test('the setting is there for who looks after the channels, and for nobody else', async () => {
      const { id, room } = await asRoom('dana')
      const { version } = await W.room(room)
      const path = `/chat-rooms/${id}`
      expect((await W.api(P.adam, 'GET', path)).body.item.shows).toMatchObject({ data: true })
      for (const who_ of [P.dana, P.viewer]) expect((await W.api(who_, 'PATCH', path, { shows: { data: false }, version })).status).toBe(403)
      expect((await W.api(null, 'PATCH', path, { shows: { data: false }, version })).status).toBe(401)
      expect([403, 404]).toContain((await W.api(X.x.outsider, 'PATCH', path, { shows: { data: false }, version })).status)
      for (const shows of [{ data: 'no' }, { data: null }, { numbers: true }]) expect((await W.api(P.adam, 'PATCH', path, { shows, version })).status).toBe(400)
      const changed = await W.api(P.adam, 'PATCH', path, { shows: { data: false }, version })
      expect([changed.status, changed.body.item.shows]).toEqual([200, { reports: true, code: false, cost: false, data: false }])
      expect((await W.api(P.adam, 'PATCH', path, { shows: { data: true }, version })).status).toBe(409)
      const [row] = await X.w.t.admin`select details from audit_events where action = 'cowork_chat.room_changed' and target_id = ${id} order by occurred_at desc limit 1`
      expect(row!.details).toMatchObject({ showsData: false })
    })

    test('without the company map nothing is different from before', async () => {
      const { at, id, room } = await asRoom('dana')
      counts()
      await says(who.dana, at, QUESTION)
      const shown = last(at)
      await W.flag('cloud.company_map', false)
      try {
        const asked = X.model.asked.length
        const spot = thread(room)
        await says(who.dana, spot, QUESTION)
        expect(words(spot)).toContain(W.T.repos.app.name)
        await press(who.dana, at, shown, ME)
        const help = thread(room)
        await says(who.dana, help, 'help')
        expect(words(help)).not.toContain('data:')
        expect((await W.api(P.adam, 'GET', `/chat-rooms/${id}`)).body.item.shows).toEqual({ reports: true, code: false, cost: false })
        expect((await W.api(P.adam, 'PATCH', `/chat-rooms/${id}`, { shows: { data: false }, version: (await W.room(room)).version })).status).toBe(400)
        expect(X.model.asked.length).toBe(asked)
      } finally {
        await W.flag('cloud.company_map', true)
      }
      const help = thread(room)
      await says(who.dana, help, 'help')
      expect(words(help)).toContain('data:')
    })
  })
}

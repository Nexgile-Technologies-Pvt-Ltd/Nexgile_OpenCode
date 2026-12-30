/** Teams, channels, chats and who is in them at the made-up Microsoft 365 (ACT-2): made once, also when an answer is lost, changed, put back, and with a word for everything that takes its time. */
import { describe, expect, test } from 'bun:test'
import type { JsonObject, ToolOutcome } from '../../../../contracts/index.ts'
import { ADAM, EDDIE, MIA, OTTO } from './microsoft-world.ts'
import { INVOICES_CHANNEL as invoices, TEAM, teamsWorld } from './teams-world.ts'

const w = teamsWorld()
const [NORA, VICTOR] = ['nora@acme.test', 'viewer@acme.test']
const teams = (name?: string): any[] => (w.state().teams as any[]).filter((one) => name === undefined || one.name === name)
const channels = (name?: string): string[] => teams('Finance')[0].channels.map((one: any) => one.name ?? one).filter((one: string) => name === undefined || one === name)
const people = async (input: JsonObject) => (await w.out('list-members', input)).map(({ email, role }: any) => `${email} ${role}`).sort()
const says = (outcome: ToolOutcome) => (outcome as { message?: string }).message ?? ''
const done = async (action: string, input: JsonObject) => (await w.done(action, input, (w.app.actions[action]!.shows ? { agreed: await w.shown(action, input) } : {}) as never))

describe('a team', () => {
  test('is made with its first channel, changed, put back, archived and brought back', async () => {
    const { output: made } = await done('make-team', { name: ' Größe & <b> 😀 ', about: 'All about it', firstChannel: 'Orders' }) as any
    expect(made).toEqual({ team: expect.any(String), name: 'Größe & <b> 😀', isPublic: false, link: expect.stringContaining('https://teams.microsoft.com/l/team/') })
    expect(await w.out('read-team', { team: made.team })).toMatchObject({ name: 'Größe & <b> 😀', about: 'All about it', isPublic: false, channels: [{ name: 'Orders', kind: 'open' }] })
    expect(await people({ team: made.team })).toEqual([`${MIA} owner`])
    const input = { team: made.team, name: 'Adatum', about: '', may: { membersMakeChannels: false, guestsMakeChannels: false } }
    const { output: changed } = await done('change-team', input) as any
    expect(changed).toMatchObject({ before: { name: 'Größe & <b> 😀', about: 'All about it', may: { membersMakeChannels: true } }, now: { name: 'Adatum', about: '', may: { membersMakeChannels: false } } })
    expect((await w.done('change-team', input) as any).notes.join(' ')).toContain('already')
    await w.done('put-team-back', { team: made.team, before: changed.before, now: changed.now })
    expect(await w.out('read-team', { team: made.team })).toMatchObject({ name: 'Größe & <b> 😀', about: 'All about it', may: { membersMakeChannels: true } })
    await w.refused('put-team-back', { team: made.team, before: { name: 'x' }, now: changed.now }, /in the meantime/, 'version_changed')
    await done('archive-team', { team: made.team })
    expect((await w.out('read-team', { team: made.team })).isArchived).toBeTrue()
    await w.refused('change-team', { team: made.team, name: 'x' }, /archived/)
    expect((await done('archive-team', { team: made.team }) as any).notes.join(' ')).toContain('before')
    await w.done('bring-team-back', { team: made.team })
    expect((await w.out('read-team', { team: made.team })).isArchived).toBeFalse()
  })
  test('waits until it is really there, and says so when it takes longer', async () => {
    await w.tell('teams-take', { looks: 4 })
    expect(teams('Adatum')).toHaveLength(0)
    expect((await w.done('make-team', { name: 'Adatum' })).output).toMatchObject({ name: 'Adatum' })
    expect(teams('Adatum')).toMatchObject([{ isReady: true }])
    await w.tell('teams-take', { looks: 20 })
    const first = await w.ask('make-team', { name: 'Slow' })
    expect(first).toMatchObject({ kind: 'not_known' })
    expect(says(first)).toContain('longer than usual')
    // the same step again waits for the same team
    let outcome: ToolOutcome = first
    const { call } = w.callOf('make-team', { name: 'Slow' })
    for (let tries = 0; tries < 5 && outcome.kind !== 'done'; tries++) {
      w.later(60_000)
      outcome = await w.connector.write({ ...call, memory: { ...call.memory!, known: first.written } })
    }
    expect(outcome).toMatchObject({ kind: 'done', output: { name: 'Slow' } })
    expect(teams('Slow')).toHaveLength(1)
  })
  test('that Teams could not make: it says why, and the next try gives a new order', async () => {
    await w.tell('teams-take', { looks: 1, breaks: 'The company has no more room for teams.' })
    const failed = await w.ask('make-team', { name: 'Adatum' })
    expect(failed.kind).toBe('refused')
    expect(says(failed)).toContain('The company has no more room for teams.')
    await w.tell('teams-take', { looks: 1 })
    const { call } = w.callOf('make-team', { name: 'Adatum' })
    const again = await w.connector.write({ ...call, memory: { ...call.memory!, known: failed.written } })
    expect(again).toMatchObject({ kind: 'done', output: { name: 'Adatum' } })
    for (const [action, who] of [['archive-team', 'adam']] as const) {
      await w.signIn(who)
      await w.tell('teams-take', { looks: 1, breaks: 'It is locked.' })
      const { call: archive } = w.callOf(action, { team: TEAM })
      const outcome = await w.connector.write({ ...archive, agreed: await w.shown(action, { team: TEAM }) } as never)
      expect(outcome).toMatchObject({ kind: 'refused' })
      expect(says(outcome)).toContain('It is locked.')
    }
  })
  test('with a name that is there already only when somebody says so', async () => {
    await w.refused('make-team', { name: 'finance' }, /already/)
    expect((await w.done('make-team', { name: 'Finance', sameName: 'keep_both' })).output).toMatchObject({ name: 'Finance' })
    expect(teams('Finance')).toHaveLength(2)
    await w.refused('make-team', { name: '   ' }, /name/)
    await w.refused('make-team', { name: 'x', firstChannel: 'a/b' }, /cannot have \//)
    await w.refused('make-team', { name: 'x', kind: 'party' }, /one of "standard"/)
  })
  test('of others stays as it is', async () => {
    expect(await w.ask('change-team', { team: TEAM, about: 'x' })).toMatchObject({ kind: expect.stringMatching(/^(refused|not_known)$/), code: 'not_allowed' })
    const agreed = await w.shown('archive-team', { team: TEAM })
    expect(await w.ask('archive-team', { team: TEAM }, { agreed } as never)).toMatchObject({ code: 'not_allowed' })
    expect(teams('Finance')[0]).toMatchObject({ isArchived: false, about: null })
  })
})

describe('a channel', () => {
  test('open, private and shared, changed, put back and deleted', async () => {
    await w.signIn('adam')
    for (const kind of ['open', 'private', 'shared']) {
      const made = await w.out('make-channel', { team: TEAM, name: `Is ${kind}`, about: 'For it', kind })
      expect(made).toMatchObject({ channel: expect.stringMatching(new RegExp(`^${TEAM}/19:`)), name: `Is ${kind}`, kind, about: 'For it' })
    }
    const { channels: all } = await w.out('read-team', { team: TEAM })
    expect(all.map(({ name, kind }: any) => `${name} ${kind}`)).toEqual(['General open', 'Invoices open', 'Is open open', 'Is private private', 'Is shared shared'])
    const mine = all[3].channel
    const changed = await w.out('change-channel', { channel: mine, name: 'Salaries', about: '' })
    expect(changed).toEqual({ channel: mine, before: { name: 'Is private', about: 'For it' }, now: { name: 'Salaries', about: '' } })
    await w.done('put-channel-back', { channel: mine, before: changed.before, now: changed.now })
    await w.refused('put-channel-back', { channel: mine, before: { name: 'Salaries' }, now: { name: 'Another' } }, /in the meantime/, 'version_changed')
    expect(channels()).toContain('Is private')
    const shown = await w.shown('delete-channel', { channel: mine })
    expect(shown).toMatchObject({ parts: [{ title: 'Is private', text: 'For it' }], records: 1, facts: [{ kind: 'stands_in', value: 'Finance' }] })
    expect((await done('delete-channel', { channel: mine })).output).toEqual({ channel: mine, name: 'Is private' })
    expect(channels()).not.toContain('Is private')
    expect(await w.ask('delete-channel', { channel: mine }, { agreed: shown } as never)).toMatchObject({ code: 'not_found' })
  })
  test('a name that is taken, too long or with signs that Teams refuses', async () => {
    await w.refused('make-channel', { team: TEAM, name: 'invoices' }, /already/)
    for (const [name, words] of [['Sales / North', /cannot have \//], ['a'.repeat(51), /50/], ['_x', /begin/], ['x.', /end/], ['  ', /needs a name/], ['50%', /cannot have %/], ['a..b', /cannot have/]] as const) await w.refused('make-channel', { team: TEAM, name }, words)
    await w.refused('change-channel', { channel: invoices }, /what to change/)
    await w.refused('change-channel', { channel: invoices, name: 'a:b' }, /cannot have :/)
    expect((await w.done('make-channel', { team: TEAM, name: 'Größe 😀 שלום' })).output).toMatchObject({ name: 'Größe 😀 שלום' })
    // the first channel belongs to the team
    const general = (await w.out('find-channels', { words: 'finance general' }))[0].channel
    const outcome = await w.ask('delete-channel', { channel: general }, { agreed: await w.shown('delete-channel', { channel: general }) } as never)
    expect(says(outcome)).toContain('General')
    expect(channels()).toContain('General')
  })
  test('in an archived team nothing is changed', async () => {
    await w.signIn('adam')
    await done('archive-team', { team: TEAM })
    for (const [action, input] of [['make-channel', { team: TEAM, name: 'x' }], ['change-channel', { channel: invoices, name: 'x' }], ['post-in-channel', { channel: invoices, text: 'x' }]] as const) expect({ action, ...(await w.ask(action, input)) }).toMatchObject({ action, code: 'not_allowed' })
    expect(channels()).toEqual(['General', 'Invoices'])
  })
})

describe('who is in it', () => {
  test('somebody comes into a team, a private channel and a chat, and goes again', async () => {
    await w.signIn('adam')
    expect(await w.shown('add-member', { team: TEAM, person: NORA })).toMatchObject({ parts: [{ to: `Nora Nobody, ${NORA}` }], people: 1, facts: [{ value: 'Finance' }] })
    expect((await done('add-member', { team: TEAM, person: NORA })).output).toEqual({ team: TEAM, person: NORA, name: 'Nora Nobody', isOwner: false })
    expect(await people({ team: TEAM })).toContain(`${NORA} member`)
    const { channel } = await w.out('make-channel', { team: TEAM, name: 'Salaries', kind: 'private' })
    await done('add-member', { channel, person: NORA, isOwner: true })
    expect(await people({ channel })).toEqual([`${ADAM} owner`, `${NORA} owner`])
    // whoever leaves the team leaves its private channels too
    expect((await done('remove-member', { team: TEAM, person: NORA })).output).toMatchObject({ isOwner: false })
    expect(await people({ channel })).toEqual([`${ADAM} owner`])
    await w.signIn('mia')
    const { chat } = await w.out('make-chat', { people: [EDDIE, ADAM], name: 'Audit' })
    await done('add-member', { chat, person: NORA, seesBefore: true })
    expect((await people({ chat })).map((one: string) => one.split(' ')[0])).toEqual([ADAM, EDDIE, MIA, NORA].sort())
    await done('remove-member', { chat, person: NORA })
    expect(await people({ chat })).toHaveLength(3)
  })
  test('what is wrong is said before anything changes', async () => {
    await w.signIn('adam')
    const chat = w.chatNamed('Refunds')
    for (const [action, input, words] of [
      ['add-member', { team: TEAM, person: OTTO }, /Nobody in the company/], ['add-member', { team: TEAM, person: EDDIE }, /in it already/], ['add-member', { team: TEAM, person: EDDIE, isOwner: true }, /owns it not/], ['add-member', { team: TEAM, person: 'nora' }, /mail address/],
      ['add-member', { person: NORA }, /[Ss]ay/], ['add-member', { team: TEAM, channel: invoices, person: NORA }, /[Ss]ay/], ['add-member', { team: TEAM, person: NORA, seesBefore: true }, /for a chat/],
      ['remove-member', { team: TEAM, person: NORA }, /not in it/], ['remove-member', { team: TEAM, person: ADAM }, /account itself/],
    ] as Array<[string, JsonObject, RegExp]>) {
      const before = JSON.stringify(w.state().teams)
      const agreed = await w.shown(action, input).catch(() => undefined)
      const outcome = await w.ask(action, input, { ...(agreed && { agreed }) } as never)
      expect({ action, input, code: (outcome as { code?: string }).code }).toEqual({ action, input, code: 'bad_input' })
      expect(says(outcome)).toMatch(words)
      expect(JSON.stringify(w.state().teams)).toBe(before)
    }
    await w.signIn('mia')
    expect(says(await w.ask('add-member', { chat, person: ADAM, isOwner: true }, { agreed: await w.shown('add-member', { chat, person: ADAM, isOwner: true }) } as never))).toContain('Nobody owns a chat')
    // a member of the team is no owner of it
    expect(await w.ask('add-member', { team: TEAM, person: NORA }, { agreed: await w.shown('add-member', { team: TEAM, person: NORA }) } as never)).toMatchObject({ code: 'not_allowed' })
    expect(await w.ask('add-member', { channel: invoices, person: NORA }, { agreed: await w.shown('add-member', { channel: invoices, person: NORA }) } as never)).toMatchObject({ kind: 'refused' })
  })
  test('an owner can go as long as another one is there', async () => {
    await w.signIn('adam')
    await done('remove-member', { team: TEAM, person: 'owner@acme.test' })
    expect(await people({ team: TEAM })).toEqual([`${ADAM} owner`, `${EDDIE} member`, `${MIA} member`, `${VICTOR} member`].sort())
  })
  test('a chat with one person has no name, with more it can have one', async () => {
    const two = await w.out('make-chat', { people: [EDDIE] })
    expect((await w.out('make-chat', { people: [EDDIE.toUpperCase()] })).chat).toBe(two.chat)
    await w.refused('make-chat', { people: [EDDIE], name: 'x' }, /no name/)
    await w.refused('make-chat', { people: [EDDIE, OTTO] }, /Nobody in the company/)
    await w.refused('make-chat', { people: [MIA] }, /account itself/)
    const group = await w.out('make-chat', { people: [EDDIE, ADAM, MIA], name: 'Größe & <b>' })
    expect(await w.out('find-chats', { words: 'größe' })).toMatchObject([{ chat: group.chat, name: 'Größe & <b>', kind: 'group' }])
  })
})

describe('once, with the line cut at every request', () => {
  /** The same step again and again, as the Runtime does it, until it is done. */
  async function atLast(action: string, setUp: () => Promise<JsonObject>, check: (output: any, where: string) => void | Promise<void>, who = 'mia'): Promise<number> {
    let runs = 0
    for (const isDone of [false, true]) {
      for (let cut = 0; ; cut++) {
        w.apps.reset()
        await w.signIn(who)
        const input = await setUp()
        const agreed = w.app.actions[action]!.shows ? await w.shown(action, input) : undefined
        w.later(20_000)
        const { call, written } = w.callOf(action, input, { agreed } as never)
        let [passed, isBroken] = [0, false]
        w.onTheWay(async (_, send) => {
          if (isBroken || passed++ < cut) return send()
          if (isDone) await send()
          isBroken = true
          // a question goes again by itself, some moments later
          w.later(2_000)
          throw new TypeError('The line broke.')
        })
        let outcome = await w.connector.write(call)
        for (let tries = 0; outcome.kind !== 'done' && tries < 30; tries++) {
          const where = `${action}, request ${cut + 1}, ${isDone ? 'its answer is lost' : 'it never arrives'}`
          if (outcome.kind === 'refused') throw new Error(`${where}: ${JSON.stringify(outcome)}`)
          w.later(60_000)
          outcome = await w.connector.write({ ...call, memory: { ...call.memory!, known: written() } })
        }
        w.onTheWay((_, send) => send())
        if (!isBroken) break
        runs++
        const where = `${action}, request ${cut + 1}, ${isDone ? 'its answer is lost' : 'it never arrives'}`
        expect({ where, kind: outcome.kind }).toEqual({ where, kind: 'done' })
        await check((outcome as { output: unknown }).output, where)
      }
    }
    return runs
  }
  test('100 times and more, a team or a channel is there once', async () => {
    let runs = 0
    for (const looks of [0, 1, 3]) {
      for (const more of [{}, { firstChannel: 'Orders', isPublic: true }] as JsonObject[]) {
        runs += await atLast('make-team', async () => { await w.tell('teams-take', { looks }); return { name: 'Adatum', ...more } }, (output, where) => expect({ where, teams: teams('Adatum').map(({ team }) => team) }).toEqual({ where, teams: [output.team] }))
      }
      for (const kind of ['open', 'private', 'shared']) {
        runs += await atLast('make-channel', async () => { await w.tell('teams-take', { looks }); return { team: TEAM, name: 'Orders', kind } }, (output, where) => expect({ where, channels: channels('Orders'), name: output.name }).toEqual({ where, channels: ['Orders'], name: 'Orders' }))
      }
    }
    expect(runs).toBeGreaterThanOrEqual(100)
  }, 120_000)
  test('everything else about teams, channels and chats', async () => {
    const finance = () => teams('Finance')[0]
    await atLast('change-team', async () => ({ team: TEAM, about: 'Money' }), (output, where) => expect({ where, about: finance().about, before: output.before }).toEqual({ where, about: 'Money', before: { about: output.before.about } }), 'adam')
    await atLast('archive-team', async () => ({ team: TEAM }), (_, where) => expect({ where, isArchived: finance().isArchived }).toEqual({ where, isArchived: true }), 'adam')
    await atLast('bring-team-back', async () => { await done('archive-team', { team: TEAM }); return { team: TEAM } }, (_, where) => expect({ where, isArchived: finance().isArchived }).toEqual({ where, isArchived: false }), 'adam')
    await atLast('change-channel', async () => ({ channel: invoices, name: 'Bills' }), (output, where) => expect({ where, channels: channels(), before: output.before }).toEqual({ where, channels: ['General', 'Bills'], before: { name: 'Invoices' } }), 'adam')
    await atLast('delete-channel', async () => ({ channel: invoices }), (output, where) => expect({ where, channels: channels(), name: output.name }).toEqual({ where, channels: ['General'], name: 'Invoices' }), 'adam')
    await atLast('make-chat', async () => ({ people: [EDDIE, ADAM], name: 'Audit' }), (output, where) => expect({ where, chats: w.places().filter(({ name }) => name === 'Audit').map(({ id }) => id) }).toEqual({ where, chats: [output.chat] }))
    await atLast('add-member', async () => ({ team: TEAM, person: NORA }), async (_, where) => expect({ where, people: (await people({ team: TEAM })).filter((one: string) => one.startsWith(NORA)) }).toEqual({ where, people: [`${NORA} member`] }), 'adam')
    await atLast('remove-member', async () => ({ team: TEAM, person: EDDIE }), async (_, where) => expect({ where, people: (await people({ team: TEAM })).filter((one: string) => one.startsWith(EDDIE)) }).toEqual({ where, people: [] }), 'adam')
  }, 120_000)
  test('one that somebody else makes with the same name in the meantime is not taken for the own one', async () => {
    const { call, written } = w.callOf('make-channel', { team: TEAM, name: 'Orders' })
    w.onTheWay(async ([method], send) => { if (method === 'POST') throw new TypeError('The line broke.'); return send() })
    expect((await w.connector.write(call)).kind).toBe('not_known')
    w.onTheWay((_, send) => send())
    w.later(10 * 60_000)
    await w.signIn('adam')
    await w.done('make-channel', { team: TEAM, name: 'Orders', about: 'Of Adam' })
    await w.signIn('mia')
    const again = await w.connector.write({ ...call, memory: { ...call.memory!, known: written() } })
    // it is there, and nobody makes a second one with this name
    expect(channels('Orders')).toEqual(['Orders'])
    expect(['done', 'refused', 'not_known']).toContain(again.kind)
  })
})

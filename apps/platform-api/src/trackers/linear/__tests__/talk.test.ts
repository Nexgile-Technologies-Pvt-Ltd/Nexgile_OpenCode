/** DOR-8 (#2313): what an agent hears and says in an issue of the made-up Linear, in a session of its own and with comments. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { ConnectionSession } from '../../../knowledge/connections/session.ts'
import type { OwnComment, OwnStep, TicketTalk } from '../../talk.ts'
import { commentIn, linearNews, linearTalk, uuidFor } from '../talk.ts'
import { linearThere, type LinearThere } from './linear-session.ts'

let there: LinearThere
let team = ''
const APP = { clientId: 'made-up-linear-app', secret: 'made-up-linear-secret' }
beforeAll(async () => void (there = await linearThere()))
afterAll(() => there.server.stop())
beforeEach(async () => {
  there.open()
  team = await there.linear.team('SHOP', 'Web shop')
  there.linear.key('writes', { person: 'gus', scopes: ['read', 'write'] })
  app = (await linearTalk.me(byApp())).id
})
/** Of the app, once it has signed in with the right to be given issues. */
let app = ''

const byKey = (): ConnectionSession => there.session({ token: 'writes' })
/** The app, as the one that writes: it can be given issues. */
const byApp = (): ConnectionSession => there.session(APP)
const talk = (session = byApp()): TicketTalk => linearTalk.open(session, session, team)
const links = [{ label: 'Open in Cowork', url: 'https://app.nexgile.test/o/acme/agents/w/1' }]
const step = (more: Partial<OwnStep> = {}): OwnStep => ({ kind: 'status', says: 'I work on this.', news: null, ends: null, asks: false, waits: false, once: null, plan: [], links, choices: [], to: null, also: [], ...more })
const says = (more: Partial<OwnStep> = {}): OwnComment => ({ title: 'Nexgile', badge: { text: 'Working', colour: 'blue' }, note: 'this comment changes', body: 'I work on this.', step: step(more) })
const delegated = (): string => there.linear.add('SHOP', { title: 'Remind people', agent: 'acme-agents', assignee: 'mia', person: 'mia' })
const [session] = [(key: string) => there.linear.sessions(key)[0]!]
const said = (key: string, n = 0) => there.linear.sessions(key)[n]!.activities.map((a) => `${a.type}: ${a.body}`)

describe('what a webhook tells', () => {
  const news = (body: string) => linearNews(JSON.parse(body), '1')
  beforeEach(async () => void (await there.linear.hook('SHOP', 'https://app.nexgile.test/hook')))
  /** What it did itself left out: the first comment of its thread. */
  const told = async (what: () => unknown) => {
    there.linear.messages()
    there.now += 60_000
    what()
    return there.linear.messages().flatMap((m) => news(m.body)).filter((n) => n.by?.id !== app)
  }
  test('an issue is delegated and taken away, by a person; its assignee, its status and its words', async () => {
    const key = there.linear.add('SHOP', { title: 'One', assignee: 'mia' })
    const [given, ...more] = await told(() => there.linear.change(key, { agent: 'acme-agents', person: 'adam' }))
    expect(more).toEqual([])
    expect(given).toMatchObject({ kind: 'assignee', ticket: '1', to: app, from: null, by: { name: 'Adam Admin' } })
    const [taken] = await told(() => there.linear.change(key, { agent: null, person: 'adam' }))
    expect(taken).toMatchObject({ kind: 'assignee', to: null, from: app })
    expect(taken!.change).not.toBe(given!.change)
    expect((await told(() => there.linear.change(key, { assignee: 'eddie' }))).map((n) => n.kind)).toEqual(['assignee'])
    expect((await told(() => there.linear.change(key, { state: 'Done' }))).map((n) => n.kind)).toEqual(['status'])
    expect((await told(() => there.linear.change(key, { title: 'Two', text: 'More' }))).map((n) => n.kind)).toEqual(['text'])
    expect((await told(() => there.linear.remove(key))).map((n) => n.kind)).toEqual(['status'])
    expect(await told(() => there.linear.change(key, { priority: 2 }))).toEqual([])
    // in another team, in the archive or in the trash: it may be no ticket of this team any more
    for (const field of ['teamId', 'trashed', 'archivedAt']) expect([field, linearNews({ type: 'Issue', action: 'update', data: { id: app, updatedAt: '2026-12-01T10:00:00Z' }, updatedFrom: { [field]: null } }, '1').map((n) => n.kind)]).toEqual([field, ['status']])
  })
  test('an issue that is made with an agent, and one whose agent and assignee change at once', async () => {
    const [made] = await told(() => delegated())
    expect(made).toMatchObject({ kind: 'assignee', from: null, by: { name: 'Mia Member' } })
    const both = await told(() => there.linear.change('SHOP-1', { agent: null, assignee: 'eddie' }))
    expect(both.map((n) => n.kind)).toEqual(['assignee', 'assignee'])
    expect(new Set(both.map((n) => n.change)).size).toBe(2)
  })
  test('two webhooks tell the same change with the same words', async () => {
    const key = there.linear.add('SHOP', { title: 'One' })
    await there.linear.hook('SHOP', 'https://app.nexgile.test/other')
    const [a, b] = await told(() => there.linear.change(key, { agent: 'acme-agents' }))
    expect(b!.change).toBe(a!.change)
  })
  test('a comment and whom it names, and one that is changed; what is no news', async () => {
    const key = there.linear.add('SHOP', { title: 'One' })
    let id = ''
    const [comment] = await told(() => (id = there.linear.comment(key, 'https://linear.app/acme/profiles/acme-agents please, and @eddie. Not mail@example.test', { by: 'mia' })))
    expect(comment).toMatchObject({ kind: 'comment', comment: id, change: id, names: ['acme-agents', 'eddie'], by: { name: 'Mia Member' } })
    expect((await told(() => there.linear.editComment(id, 'Nobody')))[0]).toMatchObject({ change: id, names: [] })
    expect(await told(() => there.linear.deleteComment(id))).toEqual([])
    for (const body of [null, 1, {}, { data: null }, { type: 'Issue', data: { id: 'x' } }, { type: 'Issue', action: 'update', data: { id: 'x' }, updatedFrom: null }, { type: 'Project', action: 'update', data: { id: 'x' } }]) expect(linearNews(body, '1')).toEqual([])
  })
})

describe('an app that can be given issues', () => {
  test('its session shows that it works, its plan and the way to it, asks with answers to choose from, and ends with the report', async () => {
    const key = delegated()
    expect(session(key).status).toBe('pending')
    const t = talk()
    const made = await t.write('1', says(), 'row-1')
    expect(made).toEqual({ id: `session:${session(key).id}:${uuidFor('row-1').slice(0, 8)}` })
    const { id } = made as { id: string }
    expect(session(key)).toMatchObject({ status: 'active', links, plan: null })
    expect(said(key)).toEqual(['thought: I work on this.'])

    const plan = [{ text: 'Build it', state: 'now' as const }, { text: 'Test it', state: 'waits' as const }]
    expect(await t.change('1', id, says({ plan, says: 'Step 1 of 2: Build it' }), false)).toBeNull()
    expect(session(key).plan).toEqual([{ content: 'Build it', status: 'inProgress' }, { content: 'Test it', status: 'pending' }])
    expect(said(key).at(-1)).toBe('thought: Step 1 of 2: Build it')
    // the same once more says nothing new
    await t.change('1', id, says({ plan, says: 'Step 1 of 2: Build it' }), false)
    expect(said(key)).toHaveLength(2)

    // it asks: how it stands says nothing meanwhile, or the session would not wait any more
    await t.change('1', id, says({ plan, waits: true, says: 'Step 1 of 2: Build it' }), false)
    const asked = (await t.write('1', { title: 'A question:', body: 'x', step: step({ kind: 'question', asks: true, says: 'One hour or one day?', choices: ['One hour', 'One day'] }) }, 'row-2')) as { id: string }
    expect(session(key).status).toBe('awaitingInput')
    expect(session(key).activities.at(-1)).toMatchObject({ type: 'elicitation', body: 'One hour or one day?', signal: 'select', signalMetadata: { options: [{ label: 'One hour', value: 'One hour' }, { label: 'One day', value: 'One day' }] } })
    // answered in the app
    await t.change('1', asked.id, { title: 'A question:', body: 'x', step: step({ kind: 'question', news: 'The question was answered in the app.' }) }, false)
    expect(said(key).at(-1)).toBe('thought: The question was answered in the app.')

    const pull = { label: 'Pull request #7', url: 'https://github.com/a/b/pull/7' }
    await t.change('1', id, says({ plan: plan.map((p) => ({ ...p, state: 'done' as const })), says: '', ends: 'done', links: [{ label: links[0]!.label, url: 'https://app.nexgile.test/o/acme/agents/w/1/t/2' }, pull] }), false)
    expect(session(key).links).toEqual([{ label: links[0]!.label, url: 'https://app.nexgile.test/o/acme/agents/w/1/t/2' }, pull])
    const report = (await t.write('1', { title: 'Finished', body: 'x', step: step({ kind: 'report', ends: 'done', says: '**Finished**\n\nIt is there.' }) }, 'row-3')) as { id: string }
    expect(session(key).status).toBe('complete')
    // what was said stays; that the checks are green is said after it, once
    for (let i = 0; i < 2; i++) expect(await t.change('1', report.id, { title: 'Finished', body: 'x', step: step({ kind: 'report', ends: 'done', says: 'x', news: '**Checks green**' }) }, false)).toBeNull()
    expect(said(key).slice(-2)).toEqual(['response: **Finished**\n\nIt is there.', 'response: **Checks green**'])
    expect(session(key).status).toBe('complete')
    // all of it in one thread, and no comment beside it
    expect(new Set(there.linear.view(key).comments.map((c) => c.parent))).toEqual(new Set([null, session(key).comment]))
  })

  test('written twice, because the answer to the first try was lost: it stands there once', async () => {
    const key = delegated()
    const once = { title: 'Finished', body: 'x', step: step({ kind: 'report', ends: 'failed', says: 'I could not.' }) }
    const [first, second] = [await talk().write('1', once, 'row'), await talk().write('1', once, 'row')]
    expect(second).toEqual(first)
    expect(said(key)).toEqual(['error: I could not.'])
    expect(session(key).status).toBe('error')
  })

  test('named in a comment, its session is at that comment; without one it opens one of its own', async () => {
    const key = there.linear.add('SHOP', { title: 'One' })
    const comment = there.linear.comment(key, '@acme-agents add a test', { by: 'eddie' })
    const [read] = (await talk().comments('1'))!
    expect(read).toMatchObject({ externalId: comment, names: ['acme-agents'], calls: { id: session(key).id, account: app }, inThreadOf: null, program: false, author: { name: 'Eddie Editor' } })
    await talk().write('1', says(), 'row')
    expect(session(key)).toMatchObject({ comment, status: 'active' })
    there.linear.comment(key, 'And another', { by: 'eddie', parent: comment })
    const all = (await talk().comments('1'))!
    expect(all[1]).toMatchObject({ answers: comment, inThreadOf: app, body: 'And another' })
    expect(all[0]!.calls).toBeNull()

    const other = there.linear.add('SHOP', { title: 'Two' })
    await talk().write('2', says(), 'row-2')
    expect(session(other)).toMatchObject({ status: 'active', links })
    // it is found again, and not opened twice
    await talk().write('2', says(), 'row-2')
    expect(there.linear.sessions(other)).toHaveLength(1)
  })

  test('called once more while it works: it answers there, once', async () => {
    const key = delegated()
    const { id } = (await talk().write('1', says(), 'row')) as { id: string }
    there.linear.comment(key, '@acme-agents and guests?', { by: 'eddie' })
    const other = there.linear.sessions(key).find((s) => s.status === 'pending')!
    for (let i = 0; i < 2; i++) await talk().change('1', id, says({ also: [other.id] }), false)
    const after = there.linear.sessions(key).find((s) => s.id === other.id)!
    expect(after.status).toBe('complete')
    expect(after.activities.filter((a) => a.type === 'response')).toHaveLength(1)
    expect(said(key).filter((s) => s === 'thought: I work on this.')).toHaveLength(1)
  })

  test('a new round has the session that waits; a question has the one with the way to the work, whatever else is open', async () => {
    const key = delegated()
    await talk().write('1', says(), 'row')
    await talk().write('1', says({ kind: 'report', says: 'It is there.', ends: 'done' }), 'report')
    there.now += 60_000
    there.linear.comment(key, '@acme-agents and guests?', { by: 'eddie' })
    await talk().write('1', says({ says: 'I look at the guests.' }), 'row-2')
    const [first, second, ...more] = there.linear.sessions(key)
    expect(more).toEqual([])
    expect([first!.status, second!.status, second!.activities.map((a) => a.body)]).toEqual(['complete', 'active', ['I look at the guests.']])

    const other = there.linear.add('SHOP', { title: 'Two', agent: 'acme-agents', person: 'mia' })
    await talk().write('2', says(), 'row-3')
    there.now += 60_000
    there.linear.comment(other, '@acme-agents and tests?', { by: 'eddie' })
    await talk().write('2', says({ kind: 'question', says: 'Which ones?', asks: true }), 'question')
    expect(there.linear.sessions(other).map((one) => [one.status, one.activities.length])).toEqual([['awaitingInput', 2], ['pending', 0]])
  })

  test('while it waits for an answer its plan changes, and nothing says that it works', async () => {
    const key = delegated()
    const { id } = (await talk().write('1', says(), 'row')) as { id: string }
    await talk().write('1', says({ kind: 'question', says: 'Which ones?', asks: true }), 'question')
    await talk().change('1', id, says({ says: 'Step 1 of 1: a', waits: true, plan: [{ text: 'a', state: 'now' }] }), false)
    expect([session(key).status, session(key).plan, said(key)]).toEqual(['awaitingInput', [{ content: 'a', status: 'inProgress' }], ['thought: I work on this.', 'elicitation: Which ones?']])
  })

  test('the session of another agent, and one from which it was sent away, are not its own', async () => {
    const key = there.linear.add('SHOP', { title: 'One' })
    there.linear.comment(key, '@sums what is the total?', { by: 'eddie' })
    await talk().write('1', says(), 'row')
    expect(there.linear.sessions(key).map((one) => [one.agent, one.status, one.activities.length])).toEqual([['sums', 'pending', 0], ['acme-agents', 'active', 1]])
    expect((await talk().comments('1'))!.map((c) => c.calls?.account === app)).not.toContain(true)

    const away = there.linear.add('SHOP', { title: 'Two', agent: 'acme-agents', person: 'mia' })
    await talk().write('2', says(), 'row-2')
    there.linear.dismiss(away, 'mia')
    await talk().write('2', says({ kind: 'question', says: 'Which ones?', asks: true }), 'question')
    expect(said(away)).toEqual(['thought: I work on this.'])
  })

  test('that the text changed is said once, whatever else changes', async () => {
    const key = delegated()
    const { id } = (await talk().write('1', says(), 'row')) as { id: string }
    const once = { id: '2026-12-01T10:05:00Z', words: 'The text changed.' }
    for (const text of ['Step 1 of 2: a', 'Step 2 of 2: b']) await talk().change('1', id, says({ says: text, once }), false)
    expect(said(key)).toEqual(['thought: I work on this.', 'thought: The text changed.', 'thought: Step 1 of 2: a', 'thought: Step 2 of 2: b'])
  })

  test('who may not is answered in each place where they called it, and nobody else is', async () => {
    const key = delegated()
    const to = { id: await there.linear.personId('eddie'), handle: null, name: 'Eddie Editor' }
    for (const by of ['eddie', 'eddie', 'gus']) there.linear.comment(key, 'https://linear.app/acme/profiles/acme-agents do it', { by })
    const refusal: OwnComment = { title: 'Nexgile', body: '', asides: [{ to, words: 'I cannot take work from you.' }], step: step({ kind: 'refusal', says: 'I cannot take work from you.', ends: 'done', links: [], to }) }
    const answers = () => there.linear.sessions(key).map((one) => [one.status, one.activities.map((a) => a.body)])
    expect(((await talk().write('1', refusal, 'row')) as { id: string }).id).toMatch(/^activity:/)
    const no = ['complete', ['I cannot take work from you.']]
    expect(answers()).toEqual([['pending', []], no, no, ['pending', []]])
    await talk().write('1', refusal, 'row')
    expect(answers()).toEqual([['pending', []], no, no, ['pending', []]])
    // without a place of theirs it is a comment
    expect(((await talk().write('1', refusal, 'another')) as { id: string }).id).not.toMatch(/^activity:/)
    expect(there.linear.view(key).comments.filter((c) => c.body.startsWith('**Nexgile**') && c.body.includes('I cannot take work from you.'))).toHaveLength(1)
  })

  test('stopped there, and dismissed: a look tells it; a session that is silent for long gets a word', async () => {
    const key = delegated()
    const { id } = (await talk().write('1', says(), 'row')) as { id: string }
    const look = () => talk().stopped!(id, new Date(there.now))
    expect(await look()).toBeNull()
    there.now += 25 * 60_000
    expect(await look()).toBeNull()
    expect(session(key).activities.at(-1)).toMatchObject({ type: 'thought', body: 'I still work on this.', ephemeral: true })
    there.now += 60_000
    there.linear.stop(key, 'mia')
    const stop = await look()
    expect(stop).toMatchObject({ by: { name: 'Mia Member' } })
    expect(stop!.change).toMatch(/^stop:/)
    // the words of a step that come after it change nothing about it
    there.now += 1000
    await talk().change('1', id, says({ says: 'Step 2 of 2: b' }), false)
    expect((await look())!.change).toBe(stop!.change)
    there.now += 1000
    await talk().change('1', id, says({ says: 'I stopped, because somebody stopped me here.', ends: 'done' }), false)
    expect(await look()).toBeNull()
    expect(session(key).status).toBe('complete')
  })
  test('sent away there: a look tells who did it, and nothing more is written in it', async () => {
    const key = delegated()
    const { id } = (await talk().write('1', says(), 'row')) as { id: string }
    there.linear.dismiss(key, 'mia')
    const gone = await talk().stopped!(id, new Date(there.now))
    expect(gone).toEqual({ by: { id: expect.any(String) as unknown as string, name: 'Mia Member' }, change: `dismissed:${session(key).id}` })
    const before = said(key)
    expect(await talk().change('1', id, says({ says: 'Step 2 of 2: b' }), false)).toMatchObject({ gone: true })
    expect(said(key)).toEqual(before)
  })
})

describe('somebody else', () => {
  test('with the key of a person it writes comments, of which one changes', async () => {
    const key = there.linear.add('SHOP', { title: 'One', assignee: 'gus' })
    const t = talk(byKey())
    const { id } = (await t.write('1', says(), 'row')) as { id: string }
    expect(await t.write('1', says(), 'row')).toEqual({ id })
    expect(there.linear.view(key).comments.map((c) => c.body)).toEqual(['**Nexgile** · Working · _this comment changes_\n\nI work on this.'])
    expect(await t.change('1', id, { title: 'Nexgile', badge: { text: 'Finished', colour: 'green' }, body: 'Done.' }, false)).toBeNull()
    expect(there.linear.view(key).comments.map((c) => c.body)).toEqual(['**Nexgile** · Finished\n\nDone.'])
    there.linear.deleteComment(id)
    expect(await t.change('1', id, says(), false)).toMatchObject({ gone: true })
    expect(there.linear.sessions(key)).toEqual([])
  })
  test('an app that may not be given issues does the same', async () => {
    const key = there.linear.add('SHOP', { title: 'One' })
    // the app was not allowed to ask for that
    there.server.fail({ path: '/oauth/token' }, { kind: 'status', status: 400, body: { error: 'invalid_scope', error_description: 'The scope is not allowed.' } })
    const { id } = (await talk().write('1', says(), 'row')) as { id: string }
    expect([there.linear.view(key).comments.map((c) => c.id), there.linear.sessions(key)]).toEqual([[id], []])
  })
  test('who may not is named by the address of their page', async () => {
    const key = there.linear.add('SHOP', { title: 'One' })
    const id = there.linear.comment(key, 'x', { by: 'mia' })
    const author = (await talk(byKey()).comments('1'))![0]!.author!
    await talk(byKey()).write('1', { title: 'Nexgile', body: '', asides: [{ to: { id: author.id, handle: null, name: author.name! }, words: 'I cannot take work from you.' }] }, 'row')
    expect(there.linear.view(key).comments.find((c) => c.id !== id)!.body).toBe('**Nexgile**\n\nhttps://linear.app/acme/profiles/mia I cannot take work from you.')
  })
  test('an issue in the trash is gone; a key that may not write says so', async () => {
    const key = there.linear.add('SHOP', { title: 'One' })
    there.linear.key('reads', { person: 'gus', scopes: ['read'] })
    expect(await talk(there.session({ token: 'reads' })).write('1', says(), 'row')).toMatchObject({ gone: false, words: expect.any(String) })
    there.linear.remove(key)
    expect(await talk(byKey()).comments('1')).toBeNull()
    expect(await talk(byKey()).write('1', says(), 'row')).toMatchObject({ gone: true })
  })
})

test('a comment of ours: its head, its words and whom it is for', () => {
  expect(commentIn({ title: 'Finished', badge: { text: 'Checks green', colour: 'green' }, body: 'It is there.', asides: [{ to: { id: 'a', handle: null, name: 'Mia' }, words: 'No.' }] })).toBe('**Finished** · Checks green\n\nIt is there.\n\nMia No.')
  expect(uuidFor('a')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  expect(uuidFor('a', 'b')).not.toBe(uuidFor('a'))
})

describe('who gave it to whom', () => {
  const changes = async (key: string) => (await talk().changes(key.split('-')[1]!))!.map((n) => [n.kind, n.by?.name ?? null, n.kind === 'assignee' ? (n.to === null ? null : n.to === linearAgent ? 'the agent' : 'somebody') : null])
  let linearAgent = ''
  beforeEach(async () => { linearAgent = await there.linear.personId('acme-agents') })

  test('as Linear lists it, oldest first, for the delegate and the assignee', async () => {
    const key = there.linear.add('SHOP', { title: 'One', person: 'mia' })
    there.now += 10 * 60_000
    there.linear.change(key, { agent: 'acme-agents', person: 'eddie' })
    there.now += 60_000
    there.linear.change(key, { assignee: 'gus', state: 'Done', person: 'mia' })
    there.now += 60_000
    there.linear.change(key, { agent: null, person: 'mia' })
    expect(await changes(key)).toEqual([['assignee', 'Eddie Editor', 'the agent'], ['assignee', 'Mia Member', 'somebody'], ['status', 'Mia Member', null], ['assignee', 'Mia Member', null]])
  })
  test('in its first three minutes only the session says it; a session of a comment does not', async () => {
    const [given, named] = [there.linear.add('SHOP', { title: 'One', person: 'eddie', agent: 'acme-agents' }), there.linear.add('SHOP', { title: 'Two', person: 'eddie' })]
    expect(await changes(given)).toEqual([['assignee', 'Eddie Editor', 'the agent']])
    there.linear.comment(named, 'https://linear.app/acme/profiles/acme-agents do it', { by: 'mia' })
    expect(await changes(named)).toEqual([])
    // somebody else named it in the thread of a program: that is another session, and gave it nothing
    there.now += 60_000
    const program = there.linear.comment(given, 'The sum is 12.', { by: 'acme-agents' })
    there.linear.comment(given, 'https://linear.app/acme/profiles/acme-agents is that right?', { by: 'mia', parent: program })
    expect(there.linear.sessions(given)).toHaveLength(2)
    expect(await changes(given)).toEqual([['assignee', 'Eddie Editor', 'the agent']])
    there.linear.remove(named)
    expect(await talk().changes(named.split('-')[1]!)).toBeNull()
  })
})

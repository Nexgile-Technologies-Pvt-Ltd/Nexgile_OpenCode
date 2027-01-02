/**
 * The rules for messages on their way to a workspace (CTL-13), against PostgreSQL: the signed answer with which its runner gets them, beside the sets of rules or
 * without those, when it gets another one, and which running workspaces the page names because they do not hold them. And back: what was found there.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { MESSAGE_RULE_LIMITS } from '@nexgile/platform-client'
import { RULES_ANSWER_MAX_BYTES } from '@nexgile/platform-client/internal'
import { give, repository, runner, turn, workspace } from '../../rule-sets/__tests__/rules-world.ts'
import { registerMessageRuleHits } from '../hits.ts'
import { A, app, change, create, ctx, EMAIL, HERON, list, make, makeSet, openMessagesWorld, ownService, path, turnMessages, w } from './messages-world.ts'

openMessagesWorld()
let remove = () => {}
beforeAll(() => { remove = registerMessageRuleHits({ encryptForOrg: (tx, c, plaintext) => w.deps.keys.encryptForOrg(tx, c, plaintext) }) })
afterAll(() => { remove() })

async function turnSets(on: boolean): Promise<void> {
  await turn(on)
  await app.deps.flags.refresh()
  await app.deps.flags.refresh()
}
afterEach(async () => {
  await turnMessages(true)
  await turnSets(true)
})

describe('what the runner of a workspace gets', () => {
  test('each rule that is on, in order, without the address of a service, and what holds for all of them', async () => {
    const words = (await make({ name: 'Names', what: HERON, then: 'ask' })).rule
    const service = (await make({ name: 'Ours', what: ownService({ seconds: 3 }) })).rule
    await make({ name: 'Off', what: EMAIL, on: false })
    await app.call(ctx.members.A.admin, 'PUT', path('-for-all'), { expectedVersion: 0, contact: 'the desk', exceptions: ['@example.com'], excerpts: true })
    const one = await runner(await workspace())
    expect(one.registered.rulesVersion).toMatch(/^[\w-]{32}$/)
    const answer = await one.rules()
    expect(answer.messages).toEqual({
      rules: [
        { id: words.id, name: 'Names', set: null, what: { kind: 'words', words: ['Project Heron'] }, then: 'ask' },
        { id: service.id, name: 'Ours', set: null, what: { kind: 'service', seconds: 3, away: 'stop', everywhere: false }, then: null },
      ],
      contact: 'the desk', exceptions: ['@example.com'], excerpts: true,
    })
    expect(JSON.stringify((await one.ask('GET', 'rules')).body)).not.toContain('127.0.0.1')
  })

  test('another version with each change, and the same one while nothing changes', async () => {
    const { rule } = await make({ name: 'Emails', what: EMAIL })
    const one = await runner(await workspace())
    const first = await one.version()
    expect(await one.version()).toBe(first)
    const { version } = (await change(rule, { looks: { what: EMAIL, then: 'refuse' } })).body.rule as { version: number }
    const second = await one.version()
    expect(second).not.toBe(first)
    await change({ id: rule.id, version }, { on: false })
    expect(await one.version()).not.toBe(second)
    expect((await one.rules()).messages!.rules).toEqual([])
  })

  test('a rule of a set where that set holds, at its place, and not where it does not', async () => {
    const [here, elsewhere, nowhere] = [await makeSet('Strict', { mode: 'ask' }), await makeSet('Other', {}), await makeSet('Unused', {})]
    const repo = await repository()
    await give(here, [{ kind: 'repository', id: repo.id }])
    await give(elsewhere, [{ kind: 'repository', id: (await repository()).id }])
    for (const [name, set] of [['Here', here], ['Elsewhere', elsewhere], ['Nowhere', nowhere]] as const) await make({ name, what: EMAIL, setId: set.id })
    await make({ name: 'Everybody', what: HERON })
    const answer = await (await runner(await workspace(ctx.members.A.editor, [repo.id]))).rules()
    expect(answer.sets.map(({ id }) => id)).toEqual([here.id])
    expect(answer.messages!.rules.map(({ name, set }) => [name, set])).toEqual([['Here', 0], ['Everybody', null]])
  })

  test('each of the two switches alone brings its own part, and with both off there is no answer', async () => {
    const repo = await repository()
    const set = await makeSet('Strict', { mode: 'ask' })
    await give(set, [{ kind: 'repository', id: repo.id }])
    await make({ name: 'Of the set', what: EMAIL, setId: set.id })
    await make({ name: 'Everybody', what: EMAIL })
    const one = await runner(await workspace(ctx.members.A.editor, [repo.id]))
    const both = await one.version()

    await turnSets(false)
    const messages = await one.version()
    expect(messages).toEqual(expect.any(String))
    expect(messages).not.toBe(both)
    const alone = await one.rules()
    expect(alone.sets).toEqual([])
    // a set that does not count brings no rule either
    expect(alone.messages!.rules.map(({ name }) => name)).toEqual(['Everybody'])

    await turnMessages(false)
    expect(await one.version()).toBeUndefined()
    expect((await one.ask('GET', 'rules')).status).toBe(404)

    await turnSets(true)
    const sets = await one.rules()
    expect(sets.sets).toHaveLength(1)
    expect(sets).not.toHaveProperty('messages')
  })

  test('the page names a workspace that runs until its runner says that it holds them, and again when a machine that is too old took over', async () => {
    const before = (await list()).notHeld.count
    const id = await workspace()
    const one = await runner(id)
    // it says so seconds after its start: nobody is called too old before that
    expect((await list()).notHeld).toMatchObject({ count: before })
    w.clock.now += 121_000
    expect((await list()).notHeld).toMatchObject({ count: before + 1 })
    const version = (await one.version()) as string
    expect((await one.ask('POST', 'rules/held', { version, messages: true })).status).toBe(204)
    expect((await list()).notHeld).toMatchObject({ count: before })
    expect((await one.ask('POST', 'rules/held', { version })).status).toBe(204)
    expect((await list()).notHeld).toMatchObject({ count: before + 1 })
  })

  test('what all rules look for fits into one answer: more is refused, and nothing of it is kept', async () => {
    const words = (n: number) => Array.from({ length: MESSAGE_RULE_LIMITS.words }, (_, i) => `${n}-${i}-${'ж'.repeat(190)}`)
    let made = 0
    let last = await create({ name: 'Words 0', what: { kind: 'words', words: words(0) } })
    while (last.status === 201 && made < 50) last = await create({ name: `Words ${++made}`, what: { kind: 'words', words: words(made) } })
    expect([last.status, last.body.error.code, last.body.error.details]).toEqual([422, 'limit_reached', { limit: 'message_rules_bytes', max: MESSAGE_RULE_LIMITS.allBytes }])
    expect((await list()).items).toHaveLength(made)
    const { rule } = await make({ name: 'Small', what: HERON })
    expect((await change(rule, { looks: { what: { kind: 'words', words: words(99) }, then: 'hide' } })).status).toBe(422)
    expect((await change(rule, { name: 'Renamed' })).status).toBe(200)
    const one = await runner(await workspace())
    const { answer } = (await one.ask('GET', 'rules')).body as { answer: string }
    expect(answer.length).toBeLessThan(RULES_ANSWER_MAX_BYTES)
    expect((await one.rules()).messages!.rules).toHaveLength(made + 1)
  })
})

describe('what a workspace found', () => {
  const hits = async () => (await app.call(ctx.members.A.admin, 'GET', `/api/v1/orgs/${A()}/message-rule-hits?days=90`)).body as { total: number; items: Array<Record<string, unknown>> }
  const found = (rule: { id: string; name: string }, more: Record<string, unknown> = {}) => ({
    id: Bun.randomUUIDv7(), type: 'message_rule.hit', at: new Date(w.clock.now).toISOString(), userId: ctx.members.A.editor.userId, sessionId: 's-1',
    data: { ruleId: rule.id, ruleName: rule.name, kind: 'email', count: 2, outcome: 'hidden', place: 'command', excerpt: 'Mail [email 1 kfzqt] today', ...more },
  })

  test('stands in the record once, however often its runner tells it, with the person and the workspace', async () => {
    const { rule } = await make({ name: 'Emails', what: EMAIL })
    const id = await workspace(ctx.members.A.editor)
    const one = await runner(id)
    const event = found(rule)
    for (const _ of [1, 2, 3]) expect((await one.ask('POST', 'events', { events: [event, event] })).body).toEqual({ accepted: 2, rejected: [] })
    const { total, items } = await hits()
    expect(total).toBe(1)
    // nobody asked for words around it
    expect(items[0]).toMatchObject({ id: event.id, rule: { id: rule.id, name: 'Emails' }, kind: 'email', count: 2, outcome: 'hidden', place: 'command', person: { id: ctx.members.A.editor.userId }, workspace: { id }, excerpt: null })
    expect((await list()).items[0]!.week).toBe(1)
  })

  test('says what came of a question: the same line, counted once, and only for its own workspace', async () => {
    const { rule } = await make({ name: 'Emails', what: EMAIL })
    const [one, other] = [await runner(await workspace(ctx.members.A.editor)), await runner(await workspace(ctx.members.A.editor))]
    const asked = found(rule, { outcome: 'hidden_asked' })
    const tell = async (from: typeof one, event: object) => expect((await from.ask('POST', 'events', { events: [event] })).body).toEqual({ accepted: 1, rejected: [] })
    const outcomes = async () => (await hits()).items.map(({ id, outcome }) => [id, outcome])
    await tell(one, asked)
    await tell(other, found(rule, { outcome: 'let_through', of: asked.id }))
    expect(await outcomes()).toEqual([[asked.id, 'hidden_asked']])
    for (const _ of [1, 2]) await tell(one, found(rule, { outcome: 'let_through', of: asked.id }))
    expect(await outcomes()).toEqual([[asked.id, 'let_through']])
    // never back, and nothing else in its place
    for (const outcome of ['hidden_asked', 'noted', 'refused']) await tell(one, found(rule, { outcome, of: asked.id }))
    expect(await outcomes()).toEqual([[asked.id, 'let_through']])
    expect((await list()).items[0]!.week).toBe(1)
    // the question itself got lost: what came of it stands there all the same
    const lost = Bun.randomUUIDv7()
    await tell(one, found(rule, { outcome: 'let_through', of: lost }))
    expect(await outcomes()).toContainEqual([lost, 'let_through'])
  })

  test('has its words only where the organisation wants them, encrypted, and nowhere else', async () => {
    const { rule } = await make({ name: 'Emails', what: EMAIL })
    await app.call(ctx.members.A.admin, 'PUT', path('-for-all'), { expectedVersion: 0, contact: '', exceptions: [], excerpts: true })
    const one = await runner(await workspace(ctx.members.A.editor))
    const event = found(rule, { excerpt: 'Around it: a heron on the roof' })
    expect((await one.ask('POST', 'events', { events: [event] })).body).toMatchObject({ accepted: 1 })
    expect((await hits()).items[0]!.excerpt).toBe('Around it: a heron on the roof')
    const [kept] = await w.t.admin<{ payload: string; words: string }[]>`select payload::text as payload, (select encode(excerpt_encrypted, 'escape') from message_rule_hits where id = ${event.id}) as words from runner_events where id = ${event.id}`
    expect(kept!.payload).toContain('Emails')
    expect(kept!.payload + kept!.words).not.toContain('heron')
  })

  test('of a rule that is gone keeps its name, of a person who may not work there says nobody, nonsense is refused, and the value itself is left out', async () => {
    const { rule } = await make({ name: 'Emails', what: EMAIL })
    const one = await runner(await workspace(ctx.members.A.editor))
    await app.call(ctx.members.A.admin, 'DELETE', path(`/${rule.id}?expectedVersion=1`))
    const theirs = { ...found(rule), userId: ctx.members.B.owner.userId }
    const answer = await one.ask('POST', 'events', { events: [theirs, found(rule, { kind: 'smell' }), found(rule, { excerpt: 'x'.repeat(203) })] })
    expect(answer.body).toMatchObject({ accepted: 1, rejected: [{ reason: 'invalid_data' }, { reason: 'invalid_data' }] })
    expect((await hits()).items).toEqual([expect.objectContaining({ rule: { id: null, name: 'Emails' }, person: null })])
    const more = found(rule, { value: 'anna@example.com' })
    expect((await one.ask('POST', 'events', { events: [more] })).body).toMatchObject({ accepted: 1, rejected: [] })
    const [kept] = await w.t.admin<{ payload: string }[]>`select payload::text as payload from runner_events where id = ${more.id}`
    expect(kept!.payload).toContain('Emails')
    expect(kept!.payload + JSON.stringify((await hits()).items)).not.toContain('anna@example.com')
  })
})

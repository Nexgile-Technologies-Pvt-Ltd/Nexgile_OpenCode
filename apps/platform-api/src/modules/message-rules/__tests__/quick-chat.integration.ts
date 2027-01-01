/** The rules for messages in the chat that needs no workspace (CTL-13), against PostgreSQL: a provider that writes down everything that it gets. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { CoworkRulesKnown, CoworkRulesLine } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { give, group } from '../../rule-sets/__tests__/rules-world.ts'
import { A, app, B, change, ctx, EMAIL, HERON, list, make, makeSet, NAMES, openMessagesWorld, ownService, path, service, turnMessages, w, withoutNames } from './messages-world.ts'

openMessagesWorld()

interface Got { instructions: string; talk: string[] }
const model = { asked: [] as Got[] }
const line = (data: object | string) => `data: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`
const chunk = (choice: object, usage?: object) => line({ id: 'x', object: 'chat.completion.chunk', created: 1, model: 'deepseek-v4-flash', choices: [{ index: 0, ...choice }], ...(usage && { usage }) })
const textOf = (content: string | Array<{ text?: string }>): string => (typeof content === 'string' ? content : content.map((part) => part.text ?? '').join(''))
const before = globalThis.fetch
beforeAll(async () => {
  await w.t.admin`delete from org_ai_connections`
  for (const [who, orgId] of [[ctx.members.A.admin, A()], [ctx.members.B.admin, B()]] as const) {
    const made = await app.call(who, 'POST', `/api/v1/orgs/${orgId}/ai-connections`, { slug: 'quick', name: 'Quick', providerType: 'pi', presetId: 'deepseek', models: ['deepseek-v4-flash'], defaultModel: 'deepseek-v4-flash', apiKey: 'sk-made-up-0123456789abcdef', workspaceScope: 'all' })
    if (made.status !== 201) throw new Error(`The connection was not made: ${made.status} ${made.text}`)
  }
  globalThis.fetch = Object.assign(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input)
    if (url.host !== 'api.deepseek.com') return before(input, init)
    const { messages } = JSON.parse(String(init?.body ?? (await (input as Request).text()))) as { messages: Array<{ role: string; content: string | Array<{ text?: string }> }> }
    const [first, ...talk] = messages
    model.asked.push({ instructions: textOf(first!.content), talk: talk.map((one) => textOf(one.content)) })
    return new Response(chunk({ delta: { role: 'assistant', content: 'Good day' } }) + chunk({ delta: {}, finish_reason: 'stop' }, { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 }) + line('[DONE]'), { headers: { 'content-type': 'text/event-stream' } })
  }, { preconnect: before.preconnect }) as typeof fetch
})
afterAll(() => {
  globalThis.fetch = before
})
beforeEach(() => {
  model.asked = []
})
afterEach(() => turnMessages(true))

type Turns = Array<{ question: string; answer: string }>
const me = () => ctx.members.A.editor
async function say(message: string, { turns = [], rules, who = me(), orgId = A() }: { turns?: Turns; rules?: CoworkRulesKnown; who?: Person; orgId?: string } = {}): Promise<{ ruled: CoworkRulesLine | undefined; rest: Record<string, unknown>[] }> {
  const res = await app.call(who, 'POST', `/api/v1/orgs/${orgId}/ai/cowork`, { message, turns, ...(rules && { rules }) })
  if (res.status !== 200) throw new Error(`the chat answered ${res.status} ${res.text}`)
  const events = res.text.split('\n').filter(Boolean).map((one) => JSON.parse(one) as Record<string, unknown>)
  const [ruled] = events.filter((one) => 'ruled' in one) as unknown as CoworkRulesLine[]
  return { ruled, rest: events.filter((one) => !('ruled' in one)) }
}
const ANSWERED = [{ model: 'deepseek-v4-flash' }, { text: 'Good day' }, { done: true, scope: null }]
const as = <R extends CoworkRulesLine['ruled']>(ruled: CoworkRulesLine | undefined, what: R): Extract<CoworkRulesLine, { ruled: R }> => {
  if (ruled?.ruled !== what) throw new Error(`expected ${what}, got ${JSON.stringify(ruled)}`)
  return ruled as Extract<CoworkRulesLine, { ruled: R }>
}
const record = () => w.t.admin<{ rule: string; outcome: string; place: string; count: number; user: string; workspace: string | null; words: boolean }[]>`
  select rule_name as rule, outcome, place, count, user_id::text as user, workspace_id::text as workspace, excerpt_encrypted is not null as words from message_rule_hits order by id`
const one = (rule: string, outcome: string, count = 1) => ({ rule, outcome, place: 'quick_chat', count, user: me().userId, workspace: null, words: false })
async function forAll(to: { contact?: string; excerpts?: boolean }): Promise<void> {
  const { status, text } = await app.call(ctx.members.A.admin, 'PUT', path('-for-all'), { expectedVersion: (await list()).forAll.version, contact: '', exceptions: [], excerpts: false, ...to })
  if (status !== 200) throw new Error(`the settings answered ${status} ${text}`)
}
const SIGN = String.raw`\[email \d \w{5}\]`

describe('the chat that needs no workspace', () => {
  test('without the switch, and without a rule, it goes on as it was, and nothing of it is written down', async () => {
    await make({ name: 'Addresses', what: EMAIL })
    await turnMessages(false)
    expect(await say('to eva@acme.test')).toEqual({ ruled: undefined, rest: ANSWERED })
    await turnMessages(true)
    await app.call(me(), 'GET', path()) // the switch is read again
    await w.t.admin`delete from org_message_rules`
    expect(await say('to eva@acme.test')).toEqual({ ruled: undefined, rest: ANSWERED })
    expect(model.asked.map(({ talk }) => talk)).toEqual([['to eva@acme.test'], ['to eva@acme.test']])
    expect(model.asked[0]!.instructions).not.toContain('sign stands')
    expect(await record()).toEqual([])
  })

  test('hides what a rule says: the model has a sign, the browser is told what to keep, and the same value has the same sign in the whole chat', async () => {
    await make({ name: 'Addresses', what: EMAIL })
    const first = await say('Write to eva@acme.test and to tom@acme.test')
    const kept = as(first.ruled, 'kept')
    expect(kept).toMatchObject({ did: 'hid', rules: ['Addresses'] })
    expect(kept.message).toMatch(new RegExp(`^Write to ${SIGN} and to ${SIGN}$`))
    expect(first.rest).toEqual(ANSWERED)
    const [eva, tom] = [...kept.message.matchAll(new RegExp(SIGN, 'g'))].map(String)
    expect(eva).not.toBe(tom)
    const turns = [{ question: kept.message, answer: 'Good day' }]
    const second = as((await say('Again to tom@acme.test, and to ann@acme.test', { turns, rules: { key: kept.key, through: [] } })).ruled, 'kept')
    expect(second.message).toMatch(new RegExp(String.raw`^Again to ${tom!.replace(/[[\]]/g, '\\$&')}, and to \[email 3 \w{5}\]$`))
    expect(second.key).toBe(kept.key)
    expect(model.asked[1]).toEqual({ instructions: expect.stringContaining('a sign stands'), talk: [kept.message, 'Good day', second.message] })
    expect(JSON.stringify(model.asked)).not.toMatch(/eva@|tom@|ann@/)
    // nothing found in the third one, and the model is still told what the signs are
    expect((await say('And now?', { turns, rules: { key: kept.key, through: [] } })).ruled).toBeUndefined()
    expect(model.asked[2]!.instructions).toContain('a sign stands')
    expect(await record()).toEqual([one('Addresses', 'hidden', 2), one('Addresses', 'hidden', 2)])
  })

  test('another chat has other signs for the same value, so that nobody can tell from two of them that they are about the same person', async () => {
    await make({ name: 'Addresses', what: EMAIL })
    const [a, b] = [as((await say('to eva@acme.test')).ruled, 'kept'), as((await say('to eva@acme.test')).ruled, 'kept')]
    expect(a.message).not.toBe(b.message)
    expect(a.key).not.toBe(b.key)
  })

  test('what stood in the history before there was a rule is hidden too, and stands in the record once', async () => {
    const turns = [{ question: 'Who is eva@acme.test?', answer: 'eva@acme.test is Eva.' }]
    await make({ name: 'Addresses', what: EMAIL })
    const known = { key: as((await say('to tom@acme.test')).ruled, 'kept').key, through: [] }
    await w.t.admin`delete from message_rule_hits`
    for (let i = 0; i < 3; i++) expect(await say('And now?', { turns, rules: known })).toEqual({ ruled: undefined, rest: ANSWERED })
    const { talk } = model.asked.at(-1)!
    expect(talk[0]).toMatch(new RegExp(`^Who is ${SIGN}\\?$`))
    expect(talk[1]).toBe(`${talk[0]!.slice('Who is '.length, -1)} is Eva.`)
    expect(JSON.stringify(model.asked)).not.toContain('eva@')
    expect(await record()).toEqual([one('Addresses', 'hidden')])
  })

  test('asks first: nothing goes to a model, and nothing costs, until the person says what is to happen', async () => {
    await make({ name: 'Heron', what: HERON, then: 'ask' })
    const text = 'Is Project Heron late?'
    const first = await say(text)
    const asks = as(first.ruled, 'asks')
    expect(Object.keys(asks).sort()).toEqual(['asked', 'key', 'of', 'ruled', 'rules'])
    expect([asks.rules, asks.asked.length]).toEqual([['Heron'], 1])
    expect(first.rest).toEqual([])
    expect(model.asked).toEqual([])
    expect(await record()).toEqual([one('Heron', 'hidden_asked')])

    // hidden
    const hidden = as((await say(text, { rules: { key: asks.key, through: [], said: { of: asks.of, goesOn: false, asked: asks.asked } } })).ruled, 'kept')
    expect(hidden).toMatchObject({ did: 'hid', rules: ['Heron'] })
    expect(hidden.message).toMatch(/^Is \[own 1 \w{5}\] late\?$/)
    expect(model.asked.at(-1)!.talk).toEqual([hidden.message])
    expect(await record()).toEqual([one('Heron', 'hidden_asked')])

    // as it is
    const sent = as((await say(text, { rules: { key: asks.key, through: [], said: { of: asks.of, goesOn: true, asked: asks.asked } } })).ruled, 'kept')
    expect(sent).toMatchObject({ did: 'let_through', rules: ['Heron'], message: text })
    expect(model.asked.at(-1)!.talk).toEqual([text])
    expect(await record()).toEqual([one('Heron', 'let_through')])

    // for the rest of this chat too, without a word
    const known = { key: sent.key, through: sent.through }
    expect(sent.through).toEqual([expect.stringMatching(/^[\w-]{22}$/)])
    expect(await say('Project Heron again', { turns: [{ question: text, answer: 'No.' }], rules: known })).toEqual({ ruled: undefined, rest: ANSWERED })
    expect(model.asked.at(-1)!.talk).toEqual([text, 'No.', 'Project Heron again'])
    expect(await record()).toEqual([one('Heron', 'let_through')])
  })

  test('what was kept hidden before may go on as it is later: the sign stays in the history, and the message has the words', async () => {
    await make({ name: 'Heron', what: HERON, then: 'ask' })
    const text = 'Is Project Heron late?'
    const first = as((await say(text)).ruled, 'asks')
    const hidden = as((await say(text, { rules: { key: first.key, through: [], said: { of: first.of, goesOn: false, asked: first.asked } } })).ruled, 'kept')
    const turns = [{ question: hidden.message, answer: `You said: ${hidden.message}` }]
    const again = as((await say(text, { turns, rules: { key: first.key, through: [] } })).ruled, 'asks')
    expect(as((await say(text, { turns, rules: { key: again.key, through: [], said: { of: again.of, goesOn: true, asked: again.asked } } })).ruled, 'kept')).toMatchObject({ did: 'let_through', message: text })
    expect(model.asked.at(-1)!.talk).toEqual([hidden.message, `You said: ${hidden.message}`, text])
  })

  test('nobody lets something through without a line in the record: not with what the question named, made up, of other words, another chat or another person', async () => {
    await make({ name: 'Heron', what: { kind: 'words', words: ['Project Heron', 'Project Egret'] }, then: 'ask' })
    const text = 'Is Project Heron late?'
    const { key, of, asked } = as((await say(text)).ruled, 'asks')
    const said = { of, goesOn: true, asked }
    const tries: Array<[string, CoworkRulesKnown, { who?: Person; turns?: Turns }?]> = [
      [text, { key, through: asked }], [text, { key, through: ['A'.repeat(22)] }], [text, { key: `${key.slice(0, -2)}AA`, through: [], said }], [text, { key, through: [], said }, { who: ctx.members.A.admin }],
      ['Is Project Heron there?', { key, through: [], said }], [text, { key, through: [], said }, { turns: [{ question: 'x', answer: 'y' }] }], [text, { key, through: [], said: { ...said, of: Bun.randomUUIDv7() } }],
      ['Is Project Egret late?', { key, through: [], said }],
    ]
    for (const [words, rules, more] of tries) expect((await say(words, { rules, ...more })).ruled?.ruled).toBe('asks')
    expect(model.asked).toEqual([])
    expect((await record()).filter(({ outcome }) => outcome === 'let_through')).toEqual([])
    // what somebody let through is this value: another one of the same rule is asked about, and a rule that refuses the same value holds
    const { through } = as((await say(text, { rules: { key, through: [], said } })).ruled, 'kept')
    expect((await say('Project Heron, or Project Egret', { rules: { key, through } })).ruled).toMatchObject({ ruled: 'asks', asked: [expect.any(String)] })
    await make({ name: 'Never', what: { kind: 'words', words: ['Project Heron'] }, then: 'refuse' })
    expect((await say(text, { rules: { key, through } })).ruled).toEqual({ ruled: 'refused', rules: ['Never'] })
  })

  test('refuses: the rule and whom to ask, no call and no cost', async () => {
    await make({ name: 'Keys', what: { kind: 'keys' }, then: 'refuse' })
    await forAll({ contact: 'security@acme.test' })
    const { count } = (await w.t.admin<{ count: number }[]>`select count(*)::int as count from usage_events where source = 'cowork'`)[0]!
    const said = await say(`The key is ghp_${'a1B2c3D4e5F6'.repeat(3)}`)
    expect(said).toEqual({ ruled: { ruled: 'refused', rules: ['Keys'], contact: 'security@acme.test' }, rest: [] })
    expect(model.asked).toEqual([])
    expect((await w.t.admin<{ count: number }[]>`select count(*)::int as count from usage_events where source = 'cowork'`)[0]!.count).toBe(count)
    expect(await record()).toEqual([one('Keys', 'refused')])
  })

  test('a subject, and a checking service of the organisation: yes, no, another text, and away', async () => {
    await make({ name: 'Prices', what: { kind: 'subject', about: 'What a customer pays', everywhere: false }, then: 'refuse' })
    expect((await say('Our prices rise by 4 %')).ruled).toEqual({ ruled: 'refused', rules: ['Prices'] })
    expect((await say('The weather is nice')).rest).toEqual(ANSWERED)
    await w.t.admin`delete from org_message_rules`
    await make({ name: 'Ours', what: ownService() })
    expect((await say('Hello')).rest).toEqual(ANSWERED)
    expect(service.asked[0]!.body).toMatchObject({ place: 'quick_chat', person: { id: me().userId, email: me().email }, workspace: null, text: 'Hello' })
    service.answer = () => Response.json({ answer: 'no' })
    expect((await say('Hello')).ruled).toEqual({ ruled: 'refused', rules: ['Ours'] })
    service.answer = () => Response.json({ answer: 'changed', text: 'Good morning' })
    expect(as((await say('Hello')).ruled, 'kept')).toMatchObject({ did: 'hid', rules: ['Ours'], message: 'Good morning' })
    expect(model.asked.at(-1)!.talk).toEqual(['Good morning'])
    service.answer = () => new Response('', { status: 500 })
    const calls = model.asked.length
    expect((await say('Hello')).ruled).toEqual({ ruled: 'refused', rules: ['Ours'], isUnchecked: true })
    expect(model.asked).toHaveLength(calls)
    // the history is not given to it again
    service.asked = []
    service.answer = () => Response.json({ answer: 'yes' })
    await say('Third', { turns: [{ question: 'First', answer: 'Second' }] })
    expect(service.asked.map(({ body }) => body.text)).toEqual(['Third'])
  })

  test('while nobody can look for names, no message goes to a model, nor one whose history is not looked at, and the chat says that it could not be checked', async () => {
    const { rule } = await make({ name: 'People', what: NAMES })
    const turns = [{ question: 'Who is Petra Schneider?', answer: 'A colleague.' }]
    await withoutNames(async () => {
      expect(await say('Mail it to Petra Schneider')).toEqual({ ruled: { ruled: 'refused', rules: [], isUnchecked: true }, rest: [] })
      expect(model.asked).toEqual([])
    })
    await withoutNames(async () => {
      expect(await say('And now?', { turns })).toEqual({ ruled: { ruled: 'refused', rules: [], isUnchecked: true }, rest: [] })
      expect(model.asked).toEqual([])
    }, /Petra/)
    await withoutNames(async () => {
      expect((await change(rule, { looks: { what: NAMES, then: 'note' } })).status).toBe(200)
      expect((await say('Mail it to Petra Schneider', { turns })).rest).toEqual(ANSWERED)
    })
  })

  test('the rules of a set hold for the people that have it, and those of another organisation for nobody here', async () => {
    const set = await makeSet('Finance', {})
    const team = await group('Finance', [me()])
    expect((await give(set, [{ kind: 'group', id: team }])).body).toEqual({ given: 1 })
    await make({ name: 'Addresses', what: EMAIL, setId: set.id })
    expect((await say('to eva@acme.test')).ruled?.ruled).toBe('kept')
    expect((await say('to eva@acme.test', { who: ctx.members.A.admin })).ruled).toBeUndefined()
    expect((await say('to eva@acme.test', { who: ctx.members.B.admin, orgId: B() })).ruled).toBeUndefined()
  })

  test('the words around a find are kept only where the organisation wants them, and encrypted', async () => {
    await make({ name: 'Addresses', what: EMAIL })
    await forAll({ excerpts: true })
    await say('Please write to eva@acme.test today')
    expect(await record()).toEqual([{ ...one('Addresses', 'hidden'), words: true }])
    const [row] = await w.t.admin<{ all: string }[]>`select message_rule_hits::text || encode(excerpt_encrypted, 'escape') as all from message_rule_hits`
    expect(row!.all).not.toMatch(/eva@|Please/)
  })

  test('a document in the message is looked at as the message is', async () => {
    await make({ name: 'Addresses', what: EMAIL })
    const message = `Sum it up\n\nAttached document "people.csv":\n${Array.from({ length: 200 }, (_, i) => `${i},p${i}@acme.test`).join('\n')}`
    const kept = as((await say(message)).ruled, 'kept')
    expect(kept.message).toStartWith('Sum it up\n\nAttached document "people.csv":\n0,[email 1 ')
    expect(JSON.stringify(model.asked)).not.toContain('@acme.test')
    expect(await record()).toEqual([one('Addresses', 'hidden', 200)])
  })

  test('what the browser says of the rules has one shape', async () => {
    const ask = async (rules: unknown) => (await app.call(me(), 'POST', `/api/v1/orgs/${A()}/ai/cowork`, { message: 'x', turns: [], rules })).status
    const key = 'k'.repeat(43)
    expect(await ask({ key, through: [] })).toBe(200)
    for (const wrong of [{}, { key }, { key: 'short', through: [] }, { key, through: ['x'] }, { key, through: [], said: { of: 'x', goesOn: true, asked: [] } }, { key, through: [], said: { of: Bun.randomUUIDv7(), asked: [] } }, { key, through: [], more: 1 }, { key, through: Array(501).fill('A'.repeat(22)) }]) expect(await ask(wrong)).toBe(400)
  })
})

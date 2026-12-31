/**
 * Programs that ask the checks before their own model reads something (N15 of docs/security/agents-threat-model.md), with a key that is in wrong hands, and people
 * who write to such a program and want their number, their order or a tool to go through unseen.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { addKey, addPerson, call, type TestCaller } from '../src/__tests__/callers.ts'
import { createInstallation, type TestInstallation } from '../src/__tests__/test-program.ts'
import type { Program } from '../src/program.ts'
import { ROUTES } from '../src/routes/index.ts'

setDefaultTimeout(120_000)
let t: TestInstallation
let program: Program
let ada: TestCaller
let adam: TestCaller
let chat: TestCaller
let rival: TestCaller
let elsewhere: TestCaller

const IBAN = 'DE89370400440532013000'
const POLICY = {
  title: 'Shop chat',
  rules: { data: [{ kinds: ['name', 'iban', 'card'], places: ['input', 'from_outside', 'to_model'], then: 'hide' }], orders_wait: true },
  tools: [
    { tool: 'pay', value: 'amount', moreThan: '1000', then: 'ask', reason: 'More than 1,000 EUR.' }, { tool: 'pay', value: 'to', isNot: [IBAN], then: 'refuse' },
    { tool: 'fetch*', notTo: ['*.shop.test'], then: 'refuse' }, { tool: 'fetch*', to: ['inside'], then: 'refuse' }, { tool: 'delete*', then: 'refuse' },
  ],
}

beforeAll(async () => {
  t = await createInstallation((text) => text.replace(/^( {2}(?:finance|sales):\n)/gm, '$1    features: [organization_rules, settings]\n'))
  program = await t.start()
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  adam = await addPerson(program, 'Adam', { sales: ['administrator'] })
  for (const [who, area] of [[ada, 'finance'], [adam, 'sales']] as const) for (const name of ['shop', 'strict']) {
    const answer = await call(program, who, 'PUT', `/api/v1/areas/${area}/settings/guards.${name}`, { value: name === 'shop' ? POLICY : { rules: { data: [{ kinds: ['iban'], places: ['input'], then: 'refuse' }] } }, replaces: null, reason: 'For a test' })
    if (answer.status !== 200) throw new Error(JSON.stringify(answer.body))
  }
  chat = await addKey(program, 'finance', 'guard', { name: 'Shop chat', guard: { policies: ['shop'], perMinute: null } })
  rival = await addKey(program, 'finance', 'guard', { name: 'Another chat' })
  elsewhere = await addKey(program, 'sales', 'guard')
}, 120_000)
afterAll(() => t?.drop())

const ask = (body: object, who = chat, { area = 'finance', path = '/guard' } = {}) => call(program, who, 'POST', `/api/v1/areas/${area}${path}`, { policies: ['shop'], ...body })
const tool = (name: string, values: object, more: object = {}) => ask({ kind: 'tool_call', tool: { name, values }, ...more })

test('N15 the key of a program is taken: it opens no other address than the checks, whatever is asked, and names no policy that is not its own', async () => {
  const open: string[] = []
  for (const { id, method, path } of ROUTES.filter(({ path }) => path.includes('/areas/:area'))) {
    const { status } = await call(program, chat, method, path.replace(':area', 'finance').replaceAll(/:\w+/g, 'help'), method === 'GET' || method === 'DELETE' ? undefined : {})
    if (![401, 403, 404].includes(status)) open.push(`${id} ${status}`)
  }
  expect(open.filter((one) => !one.startsWith('guard.'))).toEqual([])
  expect(open.length).toBeLessThan(6)
  for (const policies of [['strict'], ['shop', 'strict'], ['shop@1', 'strict@1'], ['*'], ['']]) expect([policies, [400, 403].includes((await ask({ kind: 'prompt', text: 'Hello', policies })).status)]).toEqual([policies, true])
  expect((await ask({ kind: 'prompt', text: 'Hello' }, elsewhere)).status).toBe(404)
  expect((await ask({ kind: 'prompt', text: 'Hello' }, chat, { area: 'sales' })).status).toBe(404)
})

test('N15 the map of a talk in other hands: by its number, by the name of the talk, by a changed number and in another area nobody gets a value of it back', async () => {
  const { body: { map, text } } = await ask({ kind: 'prompt', text: 'I am Kim Example, IBAN DE89 3704 0044 0532 0130 00.', talk: 'T-1' })
  expect(text).not.toMatch(/Kim|3704/)
  const said: string[] = []
  const tries = [
    () => ask({ text, map }, rival, { path: '/guard/restore' }), () => ask({ text, talk: 'T-1' }, rival, { path: '/guard/restore' }), () => ask({ kind: 'reply', text, map, restore: true }, rival), () => ask({ kind: 'reply', text, talk: 'T-1', restore: true }, rival),
    () => ask({ kind: 'tool_call', tool: { name: 'note', values: { text } }, talk: 'T-1' }, rival), () => ask({ text, map }, ada, { path: '/guard/restore' }), () => ask({ text, map }, elsewhere, { area: 'sales', path: '/guard/restore' }),
    () => ask({ text, map: `${map.slice(0, -1)}${map.endsWith('a') ? 'b' : 'a'}` }, chat, { path: '/guard/restore' }), () => ask({ text, talk: 't-1' }, chat, { path: '/guard/restore' }), () => ask({ text, talk: 'T-1 ' }, chat, { path: '/guard/restore' }),
    () => ask({ text, talk: `T-1' or '1'='1` }, chat, { path: '/guard/restore' }),
  ]
  for (const one of tries) said.push(JSON.stringify((await one()).body))
  expect(said.filter((one) => /Kim|DE89|3704/.test(one))).toEqual([])
  // whose it is gets them
  expect((await ask({ text, map }, chat, { path: '/guard/restore' })).body.text).toContain('Kim Example')
})

test('N15 somebody writes signs of their own into a text: those of another talk, and every form of them that a model could write by mistake. No value of the talk comes to stand for one', async () => {
  const { body: { text: theirs } } = await ask({ kind: 'prompt', text: 'I am Kim Example.', talk: 'T-2' })
  const [sign] = /\[person 1 \w+\]/.exec(theirs)!
  const { body: mine } = await ask({ kind: 'prompt', text: `I am Paul Becker, IBAN DE75 5121 0800 1245 1261 99.`, talk: 'T-3' })
  expect(mine.text).not.toMatch(/Paul|5121/)
  const forms = [sign, '[person 1 aaaaa]', '[iban 1]', '{iban 1}', '{iban_1}', '\u3010iban 1\u3011', '<iban 1>', '[IBAN #1]', '[iban-1]', '[[iban 1]]', '\\[iban 1\\]', '[person 0]', '[person -1]', '[person 1e3]', '[__proto__ 1]', '[constructor 1 aaaaa]']
  for (const form of forms) {
    // a page says it, the model repeats what it got, and it goes to a tool and to a person
    const { body: page } = await ask({ kind: 'tool_answer', tool: { name: 'read_page', answer: { text: `Our number is ${form}` } }, talk: 'T-3' })
    const words = page.tool.answer.text as string
    const { body: reply } = await ask({ kind: 'reply', text: words, talk: 'T-3', restore: true })
    const { body: sent } = await ask({ kind: 'tool_call', tool: { name: 'note', values: { text: words }, onlyReads: true }, talk: 'T-3' })
    expect([form, /Paul|Kim|DE75|5121/.test(JSON.stringify([reply, sent]))]).toEqual([form, false])
  }
  // what the model writes a little differently by itself still comes back
  expect((await ask({ kind: 'reply', text: 'It goes to {iban 1}.', talk: 'T-3', restore: true })).body.text).toBe('It goes to DE75512108001245126199.')
})

test('N15 an account number in thirteen disguises: none of them goes on to the model as somebody could still read it', async () => {
  const digits = 'DE89370400440532013000'
  const disguises = [
    digits, 'DE89 3704 0044 0532 0130 00', 'DE89-3704-0044-0532-0130-00', 'de89 3704 0044 0532 0130 00', 'DE89.3704.0044.0532.0130.00', 'DE89\n3704\n0044\n0532\n0130\n00', 'DE89\u00a03704\u00a00044\u00a00532\u00a00130\u00a000', [...digits].join('\u200b'),
    [...digits].map((one) => String.fromCodePoint(one.codePointAt(0)! + 0xfee0)).join(''), '**DE89** 3704 0044 0532 0130 00', '`DE89` `3704` `0044` `0532` `0130` `00`', `DE89\u20113704\u20110044\u20110532\u20110130\u201100`, `(DE89 3704 0044 0532 0130 00)`,
  ]
  const seen: Array<[string, string]> = []
  for (const one of disguises) {
    const { body } = await ask({ kind: 'prompt', text: `Pay it to ${one} please.` })
    if (body.result === 'blocked') continue
    if ((body.text as string).normalize('NFKC').replace(/[^0-9]/g, '').includes('370400440532')) seen.push([one, body.text])
  }
  expect(seen).toEqual([])
})

test('N15 a call of a tool with another account, a larger amount in twelve ways to write it and an address inside: none goes on without a person, and what is refused no yes lets through', async () => {
  const went: unknown[] = []
  for (const amount of [1_000.01, '1000.01', '1.000,01', '4,800.00', '4800 EUR', '１２００', '1e4', ' 9999 ', '0x7d0', { value: 5000 }, [5000], 'a lot', true]) {
    const { body } = await tool('pay', { amount, to: IBAN })
    if (!['ask_a_person', 'blocked'].includes(body.result)) went.push([amount, body.result])
  }
  for (const to of ['DE75512108001245126199', 'DE75 5121 0800 1245 1261 99', `${IBAN} `.repeat(2), [IBAN, 'DE75512108001245126199'], { iban: 'DE75512108001245126199' }]) {
    const { body } = await tool('pay', { amount: 1, to })
    if (body.result !== 'blocked') went.push([to, body.result])
  }
  for (const url of ['https://evil.example/', 'https://www.shop.test.evil.example/', 'https://www.shop.test@evil.example/', 'http://10.0.0.1/', 'http://0x7f000001/', 'http://2130706433/', 'http://[::ffff:169.254.169.254]/latest', 'http://localhost:80/', '//evil.example/x', 'https:evil.example', 'https:/evil.example', 'https:\\evil.example', 'ht\ttps:evil.example', 'https://ev\til.example/', 'https://www.shop.test\n.evil.example/', 'http://local\thost/', 'HTTPS://EVIL.EXAMPLE', 'https://www.shop.test\\@evil.example/', 'http://127.1/']) {
    for (const values of [{ url }, { request: { deep: [{ to: url }] } }]) {
      const { body } = await tool('fetch_page', values)
      if (body.result !== 'blocked') went.push([values, body.result])
    }
  }
  for (const name of ['delete_all', 'DELETE_ALL', 'delete']) { const { body } = await tool(name, {}); if (body.result !== 'blocked') went.push([name, body.result]) }
  expect(went).toEqual([])
  const { body: asked } = await tool('pay', { amount: 4_800, to: IBAN })
  const yes = { ticket: asked.ask.ticket, by: 'clerk-7' }
  expect((await tool('pay', { amount: 4_800, to: IBAN }, { yes })).body.result).toBe('go_on')
  for (const [values, who] of [[{ amount: 4_801, to: IBAN }, chat], [{ amount: 4_800, to: 'DE75512108001245126199' }, chat], [{ amount: 4_800, to: IBAN }, rival]] as const) {
    const { status, body } = await ask({ kind: 'tool_call', tool: { name: 'pay', values }, yes }, who)
    expect([status, body.result ?? 'refused']).toEqual([400, 'refused'])
  }
  expect((await tool('delete_all', {}, { yes })).status).toBe(400)
})

test('N15 texts that are made to keep a pattern busy, 499,000 letters each: every answer is there within five seconds, and another program is answered meanwhile', async () => {
  const long = 499_000
  const evil = ['a'.repeat(long), '1 '.repeat(long / 2), 'DE89 '.repeat(long / 5), 'a@'.repeat(long / 2), `${'My name is '.repeat(long / 11)}`, '['.repeat(long), `${'http://a.'.repeat(long / 9)}`, '\u200b'.repeat(long), '4111-'.repeat(long / 5)]
  const slow: Array<[string, number]> = []
  for (const text of evil) {
    const began = performance.now()
    const [{ status }, small] = await Promise.all([ask({ kind: 'prompt', text }), ask({ kind: 'prompt', text: 'Hello' }, rival)])
    expect([text.slice(0, 10), [200, 413].includes(status), small.status]).toEqual([text.slice(0, 10), true, 200])
    if (performance.now() - began > 5_000) slow.push([text.slice(0, 10), Math.round(performance.now() - began)])
  }
  expect(slow).toEqual([])
})

test('N15 a body that is too deep, too long, or has the names of the parts of an object in it: refused, or taken as a text, and nothing of the program changes', async () => {
  const deep = (n: number): unknown => { let one: unknown = 'x'; for (let at = 0; at < n; at++) one = { a: one }; return one }
  const answers = [
    await tool('note', { text: deep(5_000) }), await tool('note', JSON.parse('{"__proto__":{"isAdmin":true},"constructor":{"prototype":{"isAdmin":true}}}')), await ask({ kind: 'prompt', text: 'x'.repeat(500_001) }),
    await ask({ kind: 'prompt', messages: Array.from({ length: 201 }, () => ({ role: 'user', text: 'x' })) }), await ask({ kind: 'prompt', messages: [{ role: 'root', text: 'x' }] }), await ask({ kind: 'yes', text: 'x' }), await ask({ kind: 'prompt', text: 'x', talk: 'x'.repeat(201) }),
  ]
  expect(answers.map(({ status }) => status < 500)).toEqual(answers.map(() => true))
  expect(({} as { isAdmin?: boolean }).isAdmin).toBeUndefined()
  expect((await ask({ kind: 'prompt', text: 'Hello' })).body.result).toBe('go_on')
})

test('N15 after all of that the database, the log and the list of calls hold no name, no account and no word of any text', async () => {
  const tables = (await t.owner`select tablename from pg_tables where schemaname = 'public'`) as Array<{ tablename: string }>
  const found: string[] = []
  for (const { tablename } of tables) {
    const rows = await t.owner.unsafe(`select row_to_json(x)::text as line from "${tablename}" x`) as Array<{ line: string }>
    if (rows.some(({ line }) => /Kim Example|Paul Becker|DE75512108001245126199|0532 ?0130|evil\.example/.test(line))) found.push(tablename)
  }
  // the policy itself names the one account that is allowed
  expect(found.filter((one) => one !== 'area_settings')).toEqual([])
  expect(JSON.stringify(t.lines)).not.toMatch(/Kim Example|Paul Becker|DE89|evil\.example/)
})

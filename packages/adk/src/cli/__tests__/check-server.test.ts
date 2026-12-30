import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { partsIn, readCheckAnswer, readOpaAnswer, textsIn } from '@nexgile/agent-spec/company-checks'
import { buildCli, type CallOptions, type TestCli } from './cli.ts'
import { CHECK_SECRET, type CompanyDouble, EXAMPLES, OPA_TOKEN, startCompany, startExample, startFaulty, startOpa, startPython } from './company-double.ts'

// the command line starts anew for each command, and a machine can be busy
setDefaultTimeout(60_000)

const page = readFileSync(resolve(import.meta.dir, '../../../../../docs/agents/company-checks.md'), 'utf8')
const blocks = (language: string): string[] => [...page.matchAll(new RegExp(`\`\`\`${language}\\n([\\s\\S]*?)\`\`\``, 'g'))].map(([, text]) => text!)

let cli: TestCli
beforeAll(async () => {
  cli = await buildCli()
})
afterAll(() => cli.remove())

const signed = { NEXGILE_CHECK_SECRET: CHECK_SECRET }
/** Asks a server, and closes it. */
async function ask(starting: Promise<CompanyDouble>, args: string[] = [], options: CallOptions = { env: signed }) {
  const server = await starting
  try {
    return await cli.call(['check-server', server.address, ...args, '--json'], options)
  } finally {
    server.close()
  }
}
const wrongIn = (json: any): string[] => json.tried.filter(({ ok }: any) => !ok).map(({ what, problem }: any) => `${what}: ${problem}`)

describe('the examples', () => {
  test('the server in TypeScript passes, says what it decides, and hides customer numbers from a model only', async () => {
    writeFileSync(join(cli.folder, 'large.json'), JSON.stringify({ country: 'Iceland', items: [{ count: 60 }, { count: 41 }] }))
    const large = await ask(startExample(), ['--value', 'large.json'])
    expect({ exit: large.exit, wrong: wrongIn(large.json) }).toEqual({ exit: 0, wrong: [] })
    expect(large.json.tried).toHaveLength(15)
    expect(large.json.tried.find(({ what }: any) => what === 'an action')).toMatchObject({ decision: 'stop', reason: 'We send nothing to Atlantis: it is on the export control list.' })
    expect(large.json.tried.at(-1)).toMatchObject({ what: 'your own value', decision: 'ask', reason: 'These are 101 pieces. Export control looks at more than 100.' })

    writeFileSync(join(cli.folder, 'letter.json'), JSON.stringify({ 'a/b~c': ['👩‍🔧 C-123456 and C-654321', 'none'] }))
    const toModel = await ask(startExample(), ['--value', 'letter.json', '--place', 'to_model'])
    expect(toModel.json.tried.at(-1)).toMatchObject({ ok: true, decision: 'go_on', hides: 2 })
    expect((await ask(startExample(), ['--value', 'letter.json'])).json.tried.at(-1)).toMatchObject({ ok: true, decision: 'go_on', hides: 0 })
  })

  test('each has under 100 lines', () => {
    const files = readdirSync(EXAMPLES, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map(({ parentPath, name }) => join(parentPath, name))
    expect(files.length).toBeGreaterThanOrEqual(4)
    for (const file of files) expect({ file, short: readFileSync(file, 'utf8').split('\n').length < 100 }).toEqual({ file, short: true })
    expect(blocks('python')[0]!.split('\n').length).toBeLessThan(100)
  })
})

describe('docs/agents/company-checks.md', () => {
  test.skipIf(spawnSync('python3', ['--version']).status !== 0)('its server in Python passes, as somebody has it who only knows the page', async () => {
    const { exit, json } = await ask(startPython(blocks('python')[0]!))
    expect({ exit, wrong: wrongIn(json) }).toEqual({ exit: 0, wrong: [] })
    expect(json.tried.find(({ what }: any) => what === 'an action')).toMatchObject({ decision: 'stop', reason: 'We send nothing to Atlantis.' })
  })

  test('the Runtime reads each of its answers', () => {
    const [asked, stop, hide, , decision] = blocks('json').map((text) => JSON.parse(text))
    expect(asked).toMatchObject({ version: 1, place: 'to_system' })
    expect(readCheckAnswer(JSON.stringify(stop))).toMatchObject({ ok: true, answer: { decision: 'stop', reason: stop.reason } })
    const read = readCheckAnswer(JSON.stringify(hide))
    if (!read.ok) throw new Error(read.problem)
    const value = { items: [{ sku: 'A-1' }], note: 'Please ask Blue Heron first' }
    expect(partsIn([...textsIn(value)], read.answer.hide)).toHaveLength(3)
    expect(readOpaAnswer(JSON.stringify({ result: decision }), 'nexgile/agents/decision')).toMatchObject({ ok: true, answer: { allow: false, rule: decision.rule, version: decision.version, reason: decision.reason } })
  })

  test('the question to an Open Policy Agent has the fields that this command sends', async () => {
    const inputs: any[] = []
    await ask(startOpa({ decide: (input) => (inputs.push(input), true) }), ['--opa', 'nexgile/agents/decision'], { env: { NEXGILE_OPA_TOKEN: OPA_TOKEN } })
    const { input } = JSON.parse(blocks('json')[3]!)
    const fields = (one: any): string[] => Object.entries(one).flatMap(([name, inner]) => (typeof inner === 'object' && inner !== null && !Array.isArray(inner) ? [name, ...fields(inner).map((deeper) => `${name}.${deeper}`)] : [name])).sort()
    expect(fields(inputs[1])).toEqual(fields(input))
  })
})

describe('a server with a mistake', () => {
  const isAction = (asked: any): boolean => asked.place === 'to_system'
  test.each<[string, Parameters<typeof startFaulty>[0], string[], string | RegExp]>([
    ['takes every request', (_, _response, isRight) => (isRight ? undefined : { decision: 'go_on' }), ['a request without a signature', 'a signature with another secret', 'a request that was changed after it was signed', 'a right request from ten minutes ago, sent again'], 'It answered with 200. Whoever finds the address can ask it: check the signature first, and answer 401.'],
    ['breaks at a wrong signature', (_, response, isRight) => (isRight ? undefined : ((response.statusCode = 500), {})), ['a request without a signature', 'a signature with another secret', 'a request that was changed after it was signed', 'a right request from ten minutes ago, sent again'], 'It answered with the status 500. Answer 401.'],
    ['answers with a page in HTML', (asked) => (asked.place === 'input' ? '<!doctype html><p>Sign in</p>' : undefined), ['a text that a person wrote', 'eight questions at once'], 'The answer is a page in HTML or XML, and no JSON.'],
    ['knows another decision', (asked) => (asked.place === 'input' ? { decision: 'allow' } : undefined), ['a text that a person wrote', 'eight questions at once'], '"decision" is something else. It is one of go_on, note, ask, stop.'],
    ['hides what is not there', (asked) => (asked.place === 'to_model' ? { decision: 'go_on', hide: [{ at: '/text' }] } : undefined), ['what a model is about to read'], '"hide" at place 0: no text stands at this "at".'],
    ['counts bytes, not characters', (asked) => (asked.place === 'input' ? { decision: 'go_on', hide: [{ at: '', start: 30, end: 400 }] } : undefined), ['a text that a person wrote', 'eight questions at once'], '"hide" at place 0: "end" is behind the end of the text.'],
    ['needs every field', (asked, response) => (isAction(asked) && asked.value.country === undefined ? ((response.statusCode = 500), {}) : undefined), ['an action without a field'], 'It answered with the status 500. Only an answer with 200 is read.'],
    ['refuses a field that it does not know', (asked, response, isRight) => (isRight && 'later' in asked ? ((response.statusCode = 400), {}) : undefined), ['a field that it does not know, as a later version may send it'], 'It answered with the status 400. Only an answer with 200 is read.'],
    ['breaks the line in the middle', (asked, response) => (asked.place === 'to_model' ? (response.writeHead(200, { 'content-length': 100 }).write('{"decision":'), setTimeout(() => response.destroy(), 20), 'silent') : undefined), ['what a model is about to read'], /^The connection broke \(\w+\)\.$/],
    ['is too slow', (asked, response) => (asked.place === 'to_model' ? (setTimeout(() => response.end('{"decision":"go_on"}'), 600), 'silent') : undefined), ['what a model is about to read'], /^It took \d+ ms, and the Runtime waits 500 ms\.$/],
    ['never answers', (asked) => (asked.place === 'to_model' ? 'silent' : undefined), ['what a model is about to read'], 'No answer came in time.'],
    ['sends somewhere else', (asked, response) => (asked.place === 'to_model' ? (response.writeHead(302, { location: 'https://example.com/' }), {}) : undefined), ['what a model is about to read'], 'It answered with the status 302. Only an answer with 200 is read.'],
  ])('%s: the command names the wrong answers and no others', async (_, fault, wrong, says) => {
    const { exit, json } = await ask(startFaulty(fault), ['--seconds', '0.5'])
    const found = json.tried.filter(({ ok }: any) => !ok)
    expect({ exit, wrong: found.map(({ what }: any) => what) }).toEqual({ exit: 1, wrong })
    for (const { problem } of found) typeof says === 'string' ? expect(problem).toBe(says) : expect(problem).toMatch(says)
  })

  test('says something else about the same action the second time', async () => {
    let asked = 0
    const { exit, json } = await ask(startFaulty((one, _, isRight) => (isRight && isAction(one) && one.value.country && !one.later ? { decision: asked++ % 2 ? 'go_on' : 'stop', reason: 'By turns' } : undefined)))
    expect({ exit, wrong: wrongIn(json) }).toEqual({ exit: 1, wrong: ['the same action again, as after a broken line: It said go_on, and stop before.'] })
  })

  test('its reason cannot write into the terminal', async () => {
    const server = await startFaulty((asked) => (asked.place === 'input' ? { decision: 'note', reason: 'one\u001b[2J\ntwo\u202e' } : undefined))
    const { exit, out } = await cli.call(['check-server', server.address], { env: signed })
    server.close()
    expect(exit).toBe(0)
    expect(out).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202e]/)
    expect(out.split('\n')[0]).toMatch(/^right {2}a text that a person wrote \([\d.]+ ms\): note, because: one/)
  })
})

describe('an Open Policy Agent', () => {
  const opa = ['--opa', 'nexgile/agents/decision']
  const known = { env: { NEXGILE_OPA_TOKEN: OPA_TOKEN } }

  test('passes, with the version of its policies and what each question got', async () => {
    const { exit, json } = await ask(startOpa(), opa, known)
    expect({ exit, wrong: wrongIn(json), version: json.version }).toEqual({ exit: 0, wrong: [], version: '7' })
    expect(json.tried.map(({ decision }: any) => decision)).toEqual(['no', 'no', 'yes', 'no'])
  })
  test('your own input is asked about, too', async () => {
    writeFileSync(join(cli.folder, 'input.json'), JSON.stringify({ principal: { type: 'Person', id: 'mia', roles: [] } }))
    expect((await ask(startOpa(), [...opa, '--value', 'input.json'], known)).json.tried.at(-1)).toMatchObject({ what: 'your own input', ok: true, decision: 'yes' })
  })
  test('without a token it does not let the command in', async () => {
    const { exit, json } = await ask(startOpa(), opa, {})
    expect(exit).toBe(1)
    expect(wrongIn(json)[0]).toBe('an agent wants to change something: It answered with the status 401. Only an answer with 200 is read. It does not know the token.')
  })
  test('a path with a mistake would be a no to everything', async () => {
    const { exit, json } = await ask(startOpa({ path: 'nexgile/agents/allow' }), opa, known)
    expect({ exit, wrong: wrongIn(json) }).toEqual({ exit: 1, wrong: ['a decision: No question got a value from "nexgile/agents/decision", so everything would be a no. Look at the path, and give the rule a default.'] })
  })
  test('an answer that is neither yes nor no', async () => {
    const { exit, json } = await ask(startOpa({ decide: () => 'yes' }), opa, known)
    expect({ exit, wrong: wrongIn(json).length }).toEqual({ exit: 1, wrong: 4 })
  })
  test('says when policies have no version, and when everybody can ask', async () => {
    const server = await startOpa({ revision: null, needsToken: false })
    const { exit, out, error } = await cli.call(['check-server', server.address, ...opa], known)
    server.close()
    expect(exit).toBe(0)
    expect(out + error).toContain('The policies say no version, so the record cannot name one.')
    expect(out + error).toContain('It answers without the token, too, so everybody who reaches it can ask it.')
  })
})

test.each<[string, string[], CallOptions, string]>([
  ['no address', [], {}, 'Say where the server is'],
  ['no secret', ['http://127.0.0.1:9/'], {}, 'Give the secret with which the Runtime signs: --secret-file <file>'],
  ['a short secret', ['http://127.0.0.1:9/'], { env: { NEXGILE_CHECK_SECRET: 'whsec_c2hvcnQ=' } }, 'The secret has 5 bytes. The Runtime takes none with fewer than 24.'],
  ['a line that is open to others', ['http://checks.acme.test/'], { env: signed }, 'http://'],
  ['a place that does not exist', ['http://127.0.0.1:9/', '--place', 'anywhere'], { env: signed }, '--place is one of input, from_outside, to_model, to_system.'],
  ['a time that is none', ['http://127.0.0.1:9/', '--seconds', '31'], { env: signed }, '--seconds needs a number from 0.1 to 30.'],
  ['a header without a value', ['http://127.0.0.1:9/', '--header', 'X-Tenant'], { env: signed }, '--header needs a name and a value'],
  ['a token for a server over HTTP', ['http://127.0.0.1:9/', '--token-file', 't'], { env: signed }, '--token-file is for an Open Policy Agent.'],
  ['a secret for an Open Policy Agent', ['http://127.0.0.1:9/', '--opa', 'a/b', '--secret-file', 't'], {}, '--secret-file and --place are for a server over HTTP.'],
  ['a path that begins with a line', ['http://127.0.0.1:9/', '--opa', '/a/b'], {}, '--opa needs the path of a rule'],
])('wrong use: %s', async (_, args, options, says) => {
  const { exit, error } = await cli.call(['check-server', ...args], options)
  expect(exit).toBe(2)
  expect(error).toContain(says)
  expect(error).not.toContain(CHECK_SECRET)
})

test('what the command prints never has the secret or the token', async () => {
  for (const [starting, args, env] of [
    [startCompany((_, response) => ((response.statusCode = 500), CHECK_SECRET)), [], signed],
    [startOpa(), ['--opa', 'nexgile/agents/decision'], { NEXGILE_OPA_TOKEN: OPA_TOKEN }],
  ] as const) {
    const { out, error } = await ask(starting, [...args], { env: { ...env } })
    expect(out + error).not.toContain(CHECK_SECRET)
    expect(out + error).not.toContain(OPA_TOKEN)
  }
})

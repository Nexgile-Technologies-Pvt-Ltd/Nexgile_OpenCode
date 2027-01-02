import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { buildCli, type TestCli } from './cli.ts'
import { type Change, changed, EXAMPLE_IN_PYTHON, EXAMPLE_IN_TYPESCRIPT, MEMORY_KEY, type OwnMemory, startMemory } from '../../../../../infra/dev/own-memory-example.ts'
import { MISTAKES } from './memory-double.ts'

// a service that does not show what it should is asked for ten seconds, and a machine can be busy
setDefaultTimeout(90_000)

const page = resolve(import.meta.dir, '../../../../../docs/agents/own-memory-service.md')
const blocks = (language: string): string[] => [...readFileSync(page, 'utf8').matchAll(new RegExp(`\`\`\`${language}\\n([\\s\\S]*?)\`\`\``, 'g'))].map(([, text]) => text!)

let cli: TestCli
beforeAll(async () => {
  cli = await buildCli()
})
afterAll(() => cli.remove())

const withKey = { env: { NEXGILE_MEMORY_KEY: MEMORY_KEY } }
/** Asks a service, and closes it. */
async function check(starting: Promise<OwnMemory>, args: string[] = [], options: { env?: Record<string, string> } = withKey) {
  const service = await starting
  try {
    const answer = await cli.call(['check-memory', service.address, ...args], options)
    return { ...answer, kept: service.kept() }
  } finally {
    service.close()
  }
}
const like = (...changes: Change[]): Promise<OwnMemory> => startMemory(changed(EXAMPLE_IN_TYPESCRIPT, ...changes))
const isIn = (json: any, is: string): string[] => json.checked.filter((one: any) => one.is === is).map(({ id }: any) => id)

describe('the examples of the guide', () => {
  test('the one in TypeScript passes, and nothing of the check stays there', async () => {
    const { exit, json, kept } = await check(startMemory(blocks('ts')[0]!), ['--json'])
    expect({ exit, wrong: isIn(json, 'wrong'), missing: json.missing, all: isIn(json, 'ok').length, kept }).toEqual({ exit: 0, wrong: [], missing: [], all: 15, kept: [] })
  })
  test.skipIf(spawnSync('python3', ['--version']).status !== 0)('the one in Python passes, too', async () => {
    const { exit, json, kept } = await check(startMemory(blocks('python')[0]!, 'python'), ['--json'])
    expect({ exit, wrong: isIn(json, 'wrong'), missing: json.missing, all: isIn(json, 'ok').length, kept }).toEqual({ exit: 0, wrong: [], missing: [], all: 15, kept: [] })
  })
  test('they are the files of the ADK, word for word, and each has under 100 lines', () => {
    expect(blocks('ts')[0]).toBe(EXAMPLE_IN_TYPESCRIPT)
    expect(blocks('python')[0]).toBe(EXAMPLE_IN_PYTHON)
    for (const text of [EXAMPLE_IN_TYPESCRIPT, EXAMPLE_IN_PYTHON]) expect(text.split('\n').length).toBeLessThan(100)
  })
  test.each([['typescript', EXAMPLE_IN_TYPESCRIPT], ['python', EXAMPLE_IN_PYTHON]] as const)('in %s, what cannot be written counts for nothing: a disk that is full is no mistake of the one who asks, and nothing is called deleted that would come back', async (language, text) => {
    const service = await startMemory(text, language)
    const ask = async (method: string, path: string, body?: unknown) => {
      const answer = await fetch(`${service.address}/areas/one/${path}`, { method, headers: { authorization: `Bearer ${MEMORY_KEY}` }, ...(body !== undefined && { body: typeof body === 'string' ? body : JSON.stringify(body) }) })
      const said = await answer.text()
      return { status: answer.status, json: said === '' ? null : JSON.parse(said) }
    }
    try {
      const entry = { key: 'k-1', owner: 'o-1', memory: 'm-1', text: 'Has a dog.', until: '2027-12-31T00:00:00.000Z' }
      const { id } = (await ask('POST', 'entries', entry)).json
      // a folder in the place of the file that it writes first
      mkdirSync(join(service.folder, 'memory.json.new'))
      expect([
        (await ask('POST', 'entries', { ...entry, key: 'k-2' })).status, (await ask('PUT', `entries/${id}`, { text: 'Has a cat.', until: entry.until })).status, (await ask('DELETE', `entries/${id}`)).status, (await ask('DELETE', 'owners/o-1')).status,
      ]).toEqual([500, 500, 500, 500])
      expect((await ask('GET', 'entries')).json.entries).toEqual([expect.objectContaining({ id, text: 'Has a dog.' })])
      rmSync(join(service.folder, 'memory.json.new'), { recursive: true })
      expect([(await ask('DELETE', 'owners/o-1')).status, (await ask('GET', `entries/${id}`)).status, service.kept()]).toEqual([204, 404, []])
      // and what is a mistake of the one who asks is said as one
      expect([(await ask('POST', 'entries', '{')).status, (await ask('POST', 'entries', 'null')).status]).toEqual([400, 400])
    } finally {
      service.close()
    }
  })
  test('what a person reads is short', async () => {
    const { out, exit } = await check(startMemory(EXAMPLE_IN_TYPESCRIPT))
    expect(exit).toBe(0)
    const [first, ...lines] = out.trimEnd().split('\n')
    expect(first).toMatch(/^write, find, read, change, delete, list {3}ok$/)
    expect(lines.slice(0, 3)).toEqual(['forget an owner                           ok', 'a text stays as it is                     ok', 'the same entry twice stands once          ok'])
    expect(lines.at(-1)).toMatch(/^The service does what it should\. Its slowest answer took \d+ ms\.$/)
  })
})

describe('mistakes', () => {
  test.concurrent.each(MISTAKES.map((one) => [one.name, one] as const))('a service that %s', async (_, { changes, wrong }) => {
    const { exit, json, out } = await check(like(...changes), ['--json'])
    expect({ exit, wrong: isIn(json, 'wrong').toSorted() }).toEqual({ exit: 1, wrong: wrong.toSorted() })
    for (const { problem } of json.checked.filter(({ is }: any) => is === 'wrong')) expect(problem).toMatch(/^[a-z0-9"][^\n]{10,200}$/)
    expect(out).not.toContain(MEMORY_KEY)
  })
  test('the line of a wrong key says what the service answers, and what it must answer', async () => {
    const { out } = await check(like(...MISTAKES[0]!.changes))
    expect(out).toMatch(/^wrong key +WRONG: answers 200 to "read", must be 401$/m)
    expect(out).toContain('No area can use the service like this.')
  })
})

describe('what is right, although it is another way', () => {
  test.each<[string, Change[], string[]]>([
    ['its ids are numbers', [['randomUUID()\n', 'String(entries.size + 1000)\n'], ['return [201, { id }]', 'return [201, { id: Number(id) }]'], ['? [200, one] : [404]', '? [200, { ...one, id: Number(id) }] : [404]'], ['entries: all.slice(from, from + PAGE)', 'entries: all.slice(from, from + PAGE).map((one) => ({ ...one, id: Number(one.id) }))'], ['.map(({ id, text }) => ({ id, ', '.map(({ id, text }) => ({ id: Number(id), ']], []],
    ['it gives what it finds in no order, with numbers', [['found.sort((one, other) => other.likeness - one.likeness).slice(0, most)', 'found.sort((one, other) => other.likeness - one.likeness).slice(0, most).reverse()']], []],
    ['it gives only an order, and no numbers', [['.sort((one, other) => other.likeness - one.likeness).slice(0, most)', '.sort((one, other) => other.likeness - one.likeness).slice(0, most).map(({ id }) => ({ id }))']], []],
    ['its pages have 7 entries', [['const PAGE = 100', 'const PAGE = 7']], []],
    ['it has no search', [["  'POST find'", "  'POST nothing'"]], ['find']],
    ['it cannot forget an owner', [["  'DELETE owners'", "  'DELETE nothing'"]], ['forget']],
    ['it has no list', [["    const from = Number(query.get('after') ?? 0)\n", '    if (!id) return [501]\n    const from = 0\n']], ['list', 'pages']],
    ['it has fields that nobody knows, and answers after a while', [['return [201, { id }]', 'return [201, { id, made: true, by: { whom: 1 } }]'], ['  answer(request).catch(', '  new Promise((done) => setTimeout(done, 20)).then(() => answer(request)).catch(']], []],
  ])('%s', async (_, changes, missing) => {
    const { exit, json, kept } = await check(like(...changes), ['--json'])
    expect({ exit, wrong: isIn(json, 'wrong'), missing: isIn(json, 'missing'), kept }).toEqual({ exit: 0, wrong: [], missing, kept: [] })
    expect(json.missing.map(({ call }: any) => call)).toEqual(missing.filter((id) => id !== 'pages'))
  })
})

describe('the command', () => {
  test('says when the key is not the right one, and never shows it', async () => {
    const got = await check(startMemory(EXAMPLE_IN_TYPESCRIPT), [], { env: { NEXGILE_MEMORY_KEY: 'another-key-of-somebody' } })
    expect({ exit: got.exit, out: got.out }).toEqual({ exit: 1, out: 'It does not take the key (401).\n' })
    expect(got.out + got.error).not.toContain('another-key-of-somebody')
  })
  test('takes the key out of a file', async () => {
    writeFileSync(join(cli.folder, 'memory.key'), `${MEMORY_KEY}\n`)
    expect((await check(startMemory(EXAMPLE_IN_TYPESCRIPT), ['--key-file', 'memory.key'], {})).exit).toBe(0)
  })
  test('needs a key and an address over https', async () => {
    expect(await cli.call(['check-memory', 'http://localhost:1'])).toMatchObject({ exit: 2, error: expect.stringContaining('NEXGILE_MEMORY_KEY') })
    expect(await cli.call(['check-memory', 'http://memory.acme.example'], withKey)).toMatchObject({ exit: 2, error: expect.stringContaining('Use https://') })
    expect(await cli.call(['check-memory'], withKey)).toMatchObject({ exit: 2 })
    expect(await cli.call(['check-memory', 'http://localhost:1', '--seconds', '90'], withKey)).toMatchObject({ exit: 2, error: expect.stringContaining('0.2 to 30') })
  })
  test('says that nobody is there', async () => {
    expect(await cli.call(['check-memory', 'http://localhost:1'], withKey)).toMatchObject({ exit: 4, error: expect.stringContaining('Cannot reach the service') })
  })
})

// on Windows nobody can send the Ctrl+C of a person to another program: this one would end at once, without tidying up
test.skipIf(process.platform === 'win32')('whoever stops it in the middle leaves nothing there', async () => {
  const service = await startMemory(EXAMPLE_IN_TYPESCRIPT)
  try {
    const { exit } = await cli.call(['check-memory', service.address], { ...withKey, started: (child) => {
      // it has written its long list by then
      const looks = setInterval(() => { if (service.kept().length > 40) { clearInterval(looks); child.kill('SIGINT') } }, 5)
      child.on('exit', () => clearInterval(looks))
    } })
    expect({ hasEnded: exit !== 0, kept: service.kept() }).toEqual({ hasEnded: true, kept: [] })
  } finally {
    service.close()
  }
})

test('the guide is there', () => expect(existsSync(page)).toBe(true))

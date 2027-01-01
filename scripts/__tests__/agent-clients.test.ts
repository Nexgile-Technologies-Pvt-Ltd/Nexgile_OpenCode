/** The small libraries for programs that start runs (`sdks/clients`): their made part, their size, and that each language is asked everything. */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { GUARD_EXAMPLE_KINDS, guardExample, guardRequest, memoryCall, memoryExample, PROGRAM_LIBRARIES, PROGRAM_LIBRARY_VALUES, programExample } from '@nexgile/agent-spec/program-libraries'
import { CLIENTS, madeFiles, madeNow, oldFiles, readMade } from '../agent-clients.ts'
import type { OpenApi, Wanted } from '../agent-clients/model.ts'
import { differs, filled } from '../agent-clients/match.ts'
import type { TestList } from '../agent-clients/run.ts'
import { portsForAll } from '../agent-clients/world.ts'
import { AGENTS_PORTS, agentsPorts, type PortName, portsOf } from '../agents-dev.ts'

const read = (file: string): string => readFileSync(join(CLIENTS, file), 'utf8')
const api = (): OpenApi => JSON.parse(readFileSync(join(import.meta.dir, '../../docs/agents/runtime-openapi.json'), 'utf8')) as OpenApi
const wanted = JSON.parse(read('api.json')) as Wanted
const SOURCES = { python: 'python/src/nexgile_runtime', typescript: 'typescript/src', java: 'java/src/main/java/com/nexgile/runtime', csharp: 'csharp/src' }
const MADE = /^(api\.py|api\.ts|Api\.java|Api\.cs)$/
const HANDS = { python: 'python/tests/hand.py', typescript: 'typescript/tests/hand.ts', java: 'java/src/test/java/com/nexgile/runtime/Hand.java', csharp: 'csharp/tests/Hand.cs' }

describe('the ports of agents:dev for the tests of the libraries', () => {
  const read = (ports: Awaited<ReturnType<typeof portsForAll>>) => agentsPorts(Object.fromEntries(Object.entries(ports).map(([name, port]) => [AGENTS_PORTS[name as PortName], String(port)])))

  test('are apart also where the system gives one free port after the other, as macOS does', async () => {
    let last = 49_464
    const ports = await portsForAll(async () => ++last, async () => true)
    expect(read(ports)).toEqual(ports)
  })

  test('are none that somebody has, also behind the first one of a part, and none above the last one there is', async () => {
    const [taken, given] = [new Set([50_003, 50_020, 50_021]), [50_020, ...Array.from({ length: 20 }, (_, n) => 65_535 - n), 50_000]]
    let last = 50_021
    const ports = await portsForAll(async () => given.shift() ?? ++last, async (port) => !taken.has(port))
    expect(read(ports)).toEqual(ports)
    const all = Object.keys(ports).flatMap((name) => portsOf(name as PortName, ports))
    expect(all.filter((port) => taken.has(port) || port > 65_535)).toEqual([])
    await expect(portsForAll(async () => 50_020, async () => false)).rejects.toThrow('no free ports')
  })

  test('are free on this machine', async () => {
    const ports = await portsForAll()
    expect(read(ports)).toEqual(ports)
  })
})

describe('the made part of the four libraries', () => {
  test('is what the description of the API says', () => {
    // when this fails: `bun run agents:clients`
    expect(oldFiles(madeNow(), readMade)).toEqual([])
  })

  test('changes in every language with the API', () => {
    const [changed, now] = [api(), madeNow()]
    const route = Object.values(changed.paths).flatMap((one) => Object.values(one)).find((one) => (one as { operationId?: string }).operationId === 'runs.get') as { responses: Record<string, { content: Record<string, { schema: { properties: Record<string, object>; required: string[] } }> }> }
    const { schema } = route.responses['200']!.content['application/json']!
    schema.properties.weather = { type: 'string' }
    schema.required.push('weather')
    const made = madeFiles(changed, wanted)
    expect(oldFiles(made, (file) => now.get(file)!)).toEqual([...now.keys()])
    for (const text of made.values()) expect(text).toMatch(/weather/i)
  })

  test('is not written when a route that the libraries use is gone', () => {
    const changed = api()
    for (const one of Object.values(changed.paths)) for (const [method, route] of Object.entries(one)) if ((route as { operationId?: string }).operationId === 'runs.start') delete (one as Record<string, unknown>)[method]
    expect(() => madeFiles(changed, wanted)).toThrow(/runs\.start/)
  })
})

describe('each library', () => {
  /** Without the made part, empty lines and what is said about the code. */
  const lines = (folder: string, which: RegExp): number => readdirSync(join(CLIENTS, folder)).filter((file) => /\.(py|ts|java|cs)$/.test(file) && which.test(file) && !MADE.test(file)).reduce((all, file) => {
    const text = read(`${folder}/${file}`)
    const code = file.endsWith('.py') ? text.replace(/^\s*"""[\s\S]*?"""$/gm, '').replace(/^\s*#.*$/gm, '') : text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
    return all + code.split('\n').filter((line) => line.trim() !== '').length
  }, 0)

  // 800 for runs, files and conversations, 100 for what agents remember (REM-4), and 100 for answers in pieces and tasks that call back (TLK-3)
  test.each(Object.entries(SOURCES))('is small: %s has less than 1,000 lines, and less than 100 of them for the memory', (_, folder) => {
    expect(lines(folder, /./)).toBeLessThan(1_000)
    expect(lines(folder, /^(memory|remembered)\./i)).toBeLessThan(100)
  })

  test('needs no package of somebody else', () => {
    expect(read('python/pyproject.toml')).toContain('\ndependencies = []\n')
    expect(Object.keys(JSON.parse(read('typescript/package.json')) as object).filter((name) => /dependencies/i.test(name))).toEqual([])
    expect(read('java/pom.xml')).not.toContain('<dependenc')
    expect(read('csharp/src/Nexgile.Runtime.csproj')).not.toContain('PackageReference')
  })

  test('is published by nobody by accident', () => {
    expect(read('python/pyproject.toml')).toContain('Private :: Do Not Upload')
    expect((JSON.parse(read('typescript/package.json')) as { private?: boolean }).private).toBe(true)
    expect(read('java/pom.xml')).not.toContain('distributionManagement')
  })

  test('is asked everything that stands in the one list', () => {
    const { tests } = JSON.parse(read('tests.json')) as TestList
    expect(new Set(tests.map(({ name }) => name)).size).toBe(tests.length)
    const words = [...new Set(tests.flatMap(({ steps }) => steps.flatMap((step) => step.do ?? [])))]
    expect(words.length).toBeGreaterThan(20)
    for (const [language, file] of Object.entries(HANDS)) {
      const hand = read(file)
      expect({ language, unknown: words.filter((word) => !new RegExp(`["']${word}["']|^ {2}(async )?${word}[:(]`, 'm').test(hand)) }).toEqual({ language, unknown: [] })
    }
    // what a language cannot be asked has its reason
    for (const { not = {} } of tests) for (const [language, why] of Object.entries(not)) expect([language in HANDS, why.length > 10]).toEqual([true, true])
  })
})

describe('what the list wishes', () => {
  const known = { run: { id: 'r-1' }, all: [1, 2] }
  test('is filled with what came before, as it is', () => {
    expect(filled({ a: '${run.id}', b: 'x-${run.id}', c: '${all}' }, known)).toEqual({ a: 'r-1', b: 'x-r-1', c: [1, 2] })
    expect(() => filled('${run.nothing}', known)).toThrow('run.nothing')
  })

  test.each([
    [{ a: 1 }, { a: 1, b: 2 }, true], [{ a: 1 }, { a: 2 }, false], [{ a: null }, {}, true], [{ a: 1 }, {}, false],
    [[1, 2], [1, 2], true], [[1, 2], [1, 2, 3], false], [{ $length: 2 }, [1, 2], true], [{ $length: { $least: 3 } }, [1, 2], false], [{ $length: { $most: 3 } }, [1, 2], true],
    [{ $each: { a: 1 } }, [{ a: 1, b: 2 }, { a: 1 }], true], [{ $each: { a: 1 } }, [{ a: 1 }, { a: 2 }], false], [{ $each: { a: 1 } }, [], false], [{ $has: { a: 1 } }, [{ a: 2 }, { a: 1 }], true], [{ $has: { a: 1 } }, [{ a: 2 }], false], [{ $inOrder: [1, 3] }, [1, 2, 3], true], [{ $inOrder: [3, 1] }, [1, 2, 3], false],
    [{ $matches: '^a' }, 'ab', true], [{ $matches: '^a' }, 'ba', false], [{ $matches: '1' }, 1, false], [{ $not: 200 }, 307, true], [{ $not: { $matches: 'key' } }, 'a key', false],
  ] as Array<[unknown, unknown, boolean]>)('%j against %j', (wish, came, isRight) => expect(differs(wish, came) === null).toBe(isRight))
})

describe('what the guides show', () => {
  const EXAMPLES = { python: 'python/examples', js: 'typescript/examples', java: 'java/examples', csharp: 'csharp/examples' }
  const plain = (text: string): string => text.split('\n').map((line) => line.trim()).filter(Boolean).join('\n')
  const shown = (file: string): Array<{ language: keyof typeof EXAMPLES; code: string }> =>
    [...readFileSync(file, 'utf8').matchAll(/^```(python|js|java|csharp)\n([\s\S]*?)^```$/gm)].map(([, language, code]) => ({ language: language as keyof typeof EXAMPLES, code: code! }))

  test.each(['../../docs/agents/program-libraries.md', 'python/README.md', 'typescript/README.md', 'java/README.md', 'csharp/README.md'])('stands in a program that was run: %s', (file) => {
    const all = shown(join(CLIENTS, file))
    expect(all.length).toBeGreaterThan(3)
    for (const { language, code } of all) {
      const folder = join(CLIENTS, EXAMPLES[language])
      const programs = readdirSync(folder).filter((one) => /\.(py|mjs|java|cs)$/.test(one)).map((one) => plain(readFileSync(join(folder, one), 'utf8')))
      // in one piece after another: what a program does between them is left out
      const pieces = code.split('\n\n').map(plain).filter((piece) => !/^(import|from) /.test(piece))
      const missing = pieces.filter((piece) => !programs.some((program) => program.includes(piece)))
      expect({ file, missing }).toEqual({ file, missing: [] })
    }
  })

  test.each([...PROGRAM_LIBRARIES])('and so does what the pages of Studio and the Console show: %s', (library) => {
    const inOne = (text: string): string => text.replaceAll(/\s+/g, '')
    const program = { python: 'refund.py', typescript: 'refund.mjs', java: 'Refund.java', csharp: 'Refund.cs' }[library]
    const letter = { python: '{"letterId":"letter-104"}', typescript: "{letterId:'letter-104'}", java: 'Map.of("letterId","letter-104")', csharp: 'new{letterId="letter-104"}' }[library]
    const run = inOne(readFileSync(join(CLIENTS, library, 'examples', program), 'utf8'))
    const [first, ...rest] = programExample(library).trimEnd().split('\n\n')
    for (const line of first!.split('\n')) expect(run).toContain(inOne(line))
    // the program sends a whole letter, and the page only its number: what goes in is another thing for each agent
    expect(inOne(rest.join('\n')).split(letter)).toHaveLength(2)
    expect(run).toContain(inOne(rest.join('\n')).replace(letter, library === 'csharp' ? 'Letter' : 'LETTER'))
    expect(inOne(programExample(library, 'my-area'))).toBe(inOne(programExample(library)).replace(/(area|Area)\((["'])finance/, '$1($2my-area'))
    for (const name of Object.values(PROGRAM_LIBRARY_VALUES)) expect(read(`${library}/README.md`)).toContain(name)
  })

  test.each([...PROGRAM_LIBRARIES])('and how a program has something remembered, in at most twelve lines: %s', (library) => {
    const inOne = (text: string): string => text.replaceAll(/\s+/g, '').replaceAll(',}', '}')
    const program = inOne(readFileSync(join(CLIENTS, library, 'examples', { python: 'remember.py', typescript: 'remember.mjs', java: 'Remember.java', csharp: 'Remember.cs' }[library]), 'utf8'))
    const [first, rest] = memoryExample(library).trimEnd().split('\n\n')
    for (const line of first!.split('\n')) expect(program).toContain(inOne(line))
    expect(program).toContain(inOne(rest!))
    expect(memoryExample(library).trimEnd().split('\n').length).toBeLessThanOrEqual(12)
    expect(inOne(memoryExample(library, 'my-area'))).toBe(inOne(memoryExample(library)).replace(/(area|Area)\((["'])finance/, '$1($2my-area'))
    if (library === 'python') expect(memoryExample(library)).toContain(memoryCall())
  })

  test('the short example of it has a kind that the area knows', () => {
    expect(memoryCall(['person', 'agreement', 'warranty'])).toBe(memoryCall())
    expect(memoryCall(['the "best" crates', 'warranty'])).toBe(memoryCall().replace('"agreement"', '"the \\"best\\" crates"').replace('30 days to pay', 'What your program knows'))
  })

  // the program itself runs against a real Runtime with `bun run test:clients`
  test.each([...PROGRAM_LIBRARIES])('and what the Console shows about guardrails as a service: %s', (library) => {
    const inOne = (text: string): string => text.replaceAll(/\s+/g, '').replaceAll(',)', ')')
    const program = { python: 'guard.py', typescript: 'guard.mjs', java: 'AskBefore.java', csharp: 'AskBefore.cs' }[library]
    const run = inOne(readFileSync(join(CLIENTS, library, 'examples', program), 'utf8'))
    for (const kind of GUARD_EXAMPLE_KINDS) {
      const code = guardExample(library, kind)
      const [uses, asks] = code.trimEnd().split('\n\n').map((part) => part.split('\n'))
      for (const line of [...uses!, asks![0]!]) expect(run).toContain(inOne(line))
      expect(run).toContain(inOne(asks!.slice(1).join('\n')))
      // the same values as in the request that stands beside it
      const { kind: _, ...said } = guardRequest(kind)
      JSON.stringify(said, (_name, value) => (typeof value === 'object' ? value : expect(value === true || code.includes(String(value))).toBeTrue()))
      expect(guardExample(library, kind, { area: 'my-area', policy: 'my-rules' })).toBe(code.replace('finance', 'my-area').replace('shop', 'my-rules'))
    }
  })
  test('the request for a shell is what the interface takes, and nothing in it ends its text', () => {
    for (const kind of GUARD_EXAMPLE_KINDS) {
      const code = guardExample('curl', kind, { area: 'my-area', policy: 'my-rules', address: 'https://runtime.test' })
      expect(code).toStartWith('curl https://runtime.test/api/v1/areas/my-area/guard \\\n')
      const said = /-d '([^']*)'\n$/.exec(code)?.[1]
      expect(JSON.parse(said!)).toEqual(guardRequest(kind, 'my-rules'))
    }
  })
  test('a run and its result are at most six lines', () => {
    for (const { code } of shown(join(CLIENTS, '../../docs/agents/program-libraries.md')).slice(0, 4)) expect(plain(code).split('\n').length).toBeLessThanOrEqual(6)
  })
})

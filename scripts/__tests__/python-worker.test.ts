/**
 * The worker of the kit for Python (sdks/python, ADK-5): the same tests as for the one in TypeScript, against the same program that plays
 * the Runtime, and what only a whole process of Python shows. Without `uv` nothing of it can run, and the tests say so.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { checkData, fitData, type DataSchema } from '@nexgile/agent-spec/schema'
import { companyNetwork, hasOpenssl, NAME, type CompanyNetwork } from '../../packages/adk/src/__tests__/company-network.ts'
import { PLAYED_KEY, PlayedRuntime } from '../../packages/adk/src/worker/__tests__/played-runtime.ts'
import { started, until, workerTests, type StartedWorker } from '../../packages/adk/src/worker/__tests__/worker-tests.ts'

const SDK = resolve(import.meta.dir, '../../sdks/python')
const VERSIONS = ['3.11', '3.12', '3.13', '3.14', '3.15'] as const
type Version = (typeof VERSIONS)[number]
const uv = Bun.which('uv')
if (!uv) console.warn('python-worker.test.ts: uv is not installed, so the worker of sdks/python was not tested. See https://docs.astral.sh/uv/.')

/** Each version by its own program, and not by `uv run`: a signal has to reach the worker itself. The kit has no dependencies. */
const pythons = new Map<Version, string>()
if (uv) {
  for (const version of VERSIONS) {
    const find = () => Bun.spawnSync([uv, 'python', 'find', '--no-project', version], { stderr: 'pipe' })
    if (find().exitCode !== 0) Bun.spawnSync([uv, 'python', 'install', version])
    const { exitCode, stdout, stderr } = find()
    if (exitCode !== 0) throw new Error(`uv has no Python ${version}: ${stderr.toString()}`)
    pythons.set(version, stdout.toString().trim())
  }
}

const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => /proxy|^NODE_|^SSL_|^PYTHON/i.test(name)).map(([name]) => [name, '']))
/** Functions as they are, `async` ones in a loop of the worker, and `async` ones in the loop of the program around it. */
const KINDS = { 'normal functions': {}, 'async functions': { PROBE_FUNCTIONS: 'async' }, 'async functions in a loop of the program': { PROBE_FUNCTIONS: 'async', PROBE_OWN_LOOP: '1' } }
type Kind = keyof typeof KINDS
const worker = (version: Version, kind: Kind) => (env: Record<string, string>) =>
  started([pythons.get(version)!, '-X', 'dev', '-W', 'error', join(SDK, 'tests/probe_worker.py')], { ...inherited, PYTHONPATH: join(SDK, 'src'), PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1', ...KINDS[kind], ...env })

// each kind once, and the loop, which changes the most from one version to the next, with the newest one too. All fifteen pairs run with PYTHON_WORKER=all: they take four times as long.
const PAIRS: Array<[Version, Kind]> = [['3.11', 'normal functions'], ['3.12', 'async functions'], ['3.13', 'async functions in a loop of the program'], ['3.15', 'async functions in a loop of the program']]
const kinds = Object.keys(KINDS) as Kind[]
const pairs = process.env.PYTHON_WORKER === 'all' ? VERSIONS.flatMap((version) => kinds.map((kind): [Version, Kind] => [version, kind])) : PAIRS
if (uv) for (const [version, kind] of pairs) workerTests(`Python ${version}, ${kind}`, worker(version, kind))

describe.skipIf(!uv)('the process of a worker in Python', () => {
  const folder = mkdtempSync(join(tmpdir(), 'worker-python-'))
  const all: Array<{ worker: StartedWorker; played: PlayedRuntime }> = []
  let files = 0
  afterAll(async () => {
    for (const one of all) {
      one.worker.kill('SIGKILL')
      await one.played.close()
    }
    rmSync(folder, { recursive: true, force: true })
  })
  const begin = async (kind: Kind, env: Record<string, string> = {}, { version = '3.11', silentMs = 30_000 }: { version?: Version; silentMs?: number } = {}) => {
    const played = await PlayedRuntime.start({ times: { silentMs } })
    const file = join(folder, `noted-${files++}`)
    writeFileSync(file, '')
    const one = worker(version, kind)({ NEXGILE_RUNTIME: played.address, NEXGILE_ACCESS_KEY: PLAYED_KEY, PROBE_FILE: file, ...env })
    all.push({ worker: one, played })
    return { played, worker: one, noted: () => readFileSync(file, 'utf8').trim().split('\n').filter(Boolean) }
  }

  describe.skipIf(!hasOpenssl)('in the network of a company', () => {
    let network: CompanyNetwork
    let played: PlayedRuntime
    beforeAll(async () => {
      network = await companyNetwork(folder)
      played = await PlayedRuntime.start({ certificate: network.certificate })
      network.to(played.port)
    })
    afterAll(async () => {
      await network.close()
      await played.close()
    })
    const inIt = (version: Version, env: Record<string, string>) => {
      // Python looks at the name in small letters first, as curl does
      const proxy: Record<string, string> = env.HTTPS_PROXY ? { https_proxy: env.HTTPS_PROXY } : {}
      const one = worker(version, 'normal functions')({ NEXGILE_RUNTIME: `https://${NAME}`, NEXGILE_ACCESS_KEY: PLAYED_KEY, ...proxy, ...env })
      all.push({ worker: one, played })
      return one
    }

    test.each([...VERSIONS])('it goes out through the proxy, and trusts the authority of the company (Python %s)', async (version) => {
      const one = inIt(version, { HTTPS_PROXY: network.proxy(), SSL_CERT_FILE: network.ca })
      expect(await played.when(played.add({ function: 'add', input: { a: 2, b: 3 } }).id, undefined, 10_000)).toMatchObject({ state: 'done', output: { sum: 5 } })
      expect(network.asked).toContain(`${NAME}:443`)
      // a wait for work is cut also below TLS and a proxy
      const stopped = performance.now()
      one.kill('SIGTERM')
      expect(await one.exited).toBe(143)
      expect(performance.now() - stopped).toBeLessThan(2_000)
    }, 20_000)

    test('without the authority nothing leaves, and the log says what is missing and no login', async () => {
      const before = played.requests.length
      const one = inIt('3.13', { HTTPS_PROXY: network.proxy() })
      await until(() => one.output().includes('The Runtime does not answer'))
      expect(one.output()).toContain('SSL_CERT_FILE')
      expect(one.output()).not.toContain('hidden-word')
      expect(played.requests.length).toBe(before)
      one.kill('SIGKILL')
      await one.exited
    }, 20_000)

    test('a proxy that wants a login says so in the log', async () => {
      const one = inIt('3.11', { HTTPS_PROXY: network.proxy().replace(/\/\/.*@/, '//'), SSL_CERT_FILE: network.ca })
      await until(() => one.output().includes('The Runtime does not answer'))
      expect(one.output()).toContain('the proxy refused the connection with the status 407')
      one.kill('SIGKILL')
      await one.exited
    }, 20_000)
  })

  for (const kind of ['async functions', 'async functions in a loop of the program'] as const) {
    test.concurrent(`an async function that blocks the loop: the process is ended, the log names it, and the call goes to another worker (${kind})`, async () => {
      const { played, worker, noted } = await begin(kind, { PROBE_BLOCKED_SECONDS: '12' }, { silentMs: 12_000 })
      const call = played.add({ function: 'blocks', input: { seconds: 600 }, timeoutSeconds: 600 })
      await until(() => noted().includes('blocks began'))
      // the word to the Runtime that the worker is alive does not hang on the loop
      const other = played.add({ function: 'waits', input: { seconds: 0 } })
      expect(await worker.exited).toBe(1)
      for (const one of [call, other]) expect(one).toMatchObject({ state: 'begun', begun: 1, beats: 1 })
      expect(worker.output()).toContain('A function holds up all async functions')
      expect(worker.output()).toContain('let no other async function run for 12 seconds')
      const last = JSON.parse(worker.output().trim().split('\n').at(-1)!) as Record<string, unknown>
      expect(last).toMatchObject({ level: 'error', function: 'blocks 1', stack: expect.stringContaining('while time.monotonic() < end') })
      await played.when(call.id, (one) => one.state === 'waiting', 15_000)
    }, 45_000)
  }

  test.concurrent('a normal function that calculates for ever holds nobody up, and its time is over like that of any other', async () => {
    const { played, worker } = await begin('normal functions', { PROBE_BLOCKED_SECONDS: '3' })
    const blocks = played.add({ function: 'blocks', input: { seconds: 600 }, timeoutSeconds: 5 })
    await played.when(blocks.id, (one) => one.state === 'begun')
    for (let round = 0; round < 20; round++) expect(await played.when(played.add({ function: 'add', input: { a: 1, b: round } }).id)).toMatchObject({ state: 'done' })
    expect(await played.when(blocks.id, undefined, 15_000)).toMatchObject({ state: 'failed', error: { code: 'timeout' } })
    // its place takes the next call, although its thread goes on
    const two = [1, 1].map((seconds) => played.when(played.add({ function: 'waits', input: { seconds } }).id))
    for (const call of await Promise.all(two)) expect(call).toMatchObject({ state: 'done' })
    worker.kill('SIGTERM')
    // also with a function that never ends
    expect(await worker.exited).toBe(143)
  }, 30_000)

  test.concurrent('code in C that never lets go of the lock of Python: the process is ended, and says where it was', async () => {
    const { played, worker, noted } = await begin('normal functions', { PROBE_BLOCKED_SECONDS: '3', PROBE_HOLDS: '1' }, { silentMs: 4_000 })
    const call = played.add({ function: 'holds' })
    await until(() => noted().includes('holds began'))
    expect(await worker.exited).toBe(1)
    expect(worker.output()).toMatch(/Timeout \(0:00:03\)!/)
    expect(worker.output()).toMatch(/probe_worker\.py", line \d+ in holds/)
    await played.when(call.id, (one) => one.state === 'waiting')
  }, 20_000)

  test.concurrent('a function that blocks for a while and then ends is no blocked worker', async () => {
    const { played } = await begin('async functions', { PROBE_BLOCKED_SECONDS: '4' })
    for (let round = 0; round < 3; round++) expect(await played.when(played.add({ function: 'blocks', input: { seconds: 2 } }).id)).toMatchObject({ state: 'done' })
  }, 20_000)

  for (const kind of kinds) {
    test.concurrent(`too many functions that do not end after their time: the process ends, and says which rule that is (${kind})`, async () => {
      const { played, worker } = await begin(kind, { PROBE_AT_ONCE: '1' }, { version: '3.13' })
      for (let round = 0; round < 2; round++) await played.when(played.add({ function: 'deaf', kind: 'action', input: { seconds: 600 }, timeoutSeconds: 0.2 }).id)
      expect(await worker.exited).toBe(1)
      expect(worker.output()).toContain('2 functions go on although their calls are over')
    }, 30_000)
  }

  if (process.platform !== 'win32') {
    for (const kind of kinds) {
      test.concurrent(`a second signal ends it at once, and Ctrl+C is a signal like SIGTERM (${kind})`, async () => {
        for (const [signal, code] of [['SIGTERM', 143], ['SIGINT', 130]] as const) {
          const { played, worker, noted } = await begin(kind)
          played.add({ function: 'waits', input: { seconds: 600 } })
          await until(() => noted().length === 1)
          worker.kill(signal)
          await until(() => worker.output().includes(`The worker ends: ${signal}`))
          await Bun.sleep(300)
          expect(noted()).toEqual(['waits began'])
          worker.kill('SIGTERM')
          expect(await worker.exited).toBe(143)
          const one = await begin(kind)
          await until(() => one.played.requests.length > 0)
          one.worker.kill(signal)
          expect(await one.worker.exited).toBe(code)
          expect(one.worker.output()).not.toContain('Traceback')
          expect(one.worker.output()).toContain('The worker has ended.')
        }
      }, 30_000)
    }
  }
})

test.skipIf(!uv)('the example of the page about workers is the one of the kit, and does its work', async () => {
  const example = join(SDK, 'examples/prices/worker.py')
  const page = readFileSync(resolve(import.meta.dir, '../../docs/agents/workers.md'), 'utf8').replaceAll('\r\n', '\n')
  expect(/```python\n([\s\S]*?)\n```/.exec(page)![1]!).toBe(readFileSync(example, 'utf8').replaceAll('\r\n', '\n').split('"""\n\n')[1]!.trim())
  const played = await PlayedRuntime.start({ connection: 'prices' })
  const one = started([pythons.get('3.11')!, example], { ...inherited, PYTHONPATH: join(SDK, 'src'), PYTHONDONTWRITEBYTECODE: '1', NEXGILE_RUNTIME: played.address, NEXGILE_ACCESS_KEY: PLAYED_KEY })
  try {
    const ask = (amount: string, country: string) => played.when(played.add({ function: 'computeTax', version: '1.2', input: { amount, country } }).id)
    expect(await ask('120.00', 'AT')).toMatchObject({ state: 'done', output: { tax: '24.00' } })
    expect(await ask('1.00', 'XX')).toMatchObject({ state: 'failed', error: { code: 'no_such_country', message: 'There is no tax rate for XX.', again: false } })
    expect(await ask('0.00', 'AT')).toMatchObject({ state: 'failed', error: { code: 'wrong_input', message: expect.stringContaining('amount: This is less than 0.01.') } })
    expect(one.output()).toContain('"message":"Computed a tax"')
  } finally {
    one.kill('SIGKILL')
    await one.exited
    await played.close()
  }
}, 20_000)

/** Numbers that look random and are the same in each run. */
function numbers(seed: number) {
  return (below: number) => {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0
    return (seed >>> 8) % below
  }
}

test.skipIf(!uv)('a function in Python gets and gives what the Runtime takes: both look at a value in the same way', async () => {
  const next = numbers(1418)
  const one = <T>(...choices: T[]): T => choices[next(choices.length)]!
  const often = () => next(4) !== 0
  const TEXTS: Record<string, string[]> = {
    decimal: ['0', '-0.00', '10', '10.50', '-3.25', '1.0000001', '01', '1e3', '.5', '5.', '1,00', '999999999999999999.999999', '1000000000000000000', '1.00\n', '٣', ''],
    date: ['2028-02-29', '2027-02-29', '2027-1-1', '0000-01-01', '0001-01-01', '9999-12-31', '2027-01-31\n', '2027-13-01', '2027-00-10', ''],
    'date-time': ['2027-01-31T14:30:00Z', '2027-01-31T14:30Z', '2027-01-31T14:30:00.123456789+23:59', '2027-01-31T14:30:00', '2027-01-31 14:30Z', '2027-02-30T14:30Z', '2027-01-31T24:00Z', '2027-01-31T14:30:00+24:00', '2027-01-31T14:30z'],
    time: ['14:30', '14:30:59', '14:30:59.5', '24:00', '9:15', '14:30Z', '14:30\n'],
    email: ['ada@acme.test', 'ada@acme', 'a b@acme.test', 'ada@@acme.test', 'ada@acme..test', `${'a'.repeat(65)}@acme.test`, `a@${'b'.repeat(250)}.test`, ''],
    uri: ['https://acme.test/a', 'mailto:ada@acme.test', 'acme.test', '/a', 'https://', '', 'urn:a:b'],
    file: ['file-1', ''],
    none: ['', 'a', 'ab', 'abc', '漢字', '🧾🧾', 'Größe', 'open', 'paid'],
  }
  const text = (): DataSchema => {
    const format = one(undefined, undefined, 'decimal', 'decimal', 'date', 'date-time', 'time', 'email', 'uri', 'file') as 'decimal' | undefined
    if (format === 'decimal') return { type: 'string', format, ...(next(2) && { minimum: one('0', '10.5', '-3.25') }), ...(next(2) && { maximum: one('10.50', '11', '1000') }), ...(next(3) === 0 && { sent_as: 'number' }) }
    if (format !== undefined) return { type: 'string', format }
    return { type: 'string', ...(next(3) === 0 && { enum: ['open', 'paid'] }), ...(next(3) === 0 && { minLength: next(4) }), ...(next(3) === 0 && { maxLength: 1 + next(4) }) }
  }
  const schema = (depth: number): DataSchema => {
    const made = ((): DataSchema => {
      switch (next(depth > 2 ? 5 : 8)) {
        case 0: case 1: case 2: return text()
        case 3: return { type: 'integer', ...(next(3) === 0 && { enum: [1, 2, 30] }), ...(next(2) && { minimum: next(5) - 2 }), ...(next(2) && { maximum: 2 + next(9) }) }
        case 4: return { type: 'boolean' }
        case 5: return { type: 'array', items: schema(depth + 1), ...(next(3) === 0 && { minItems: next(3) }), ...(next(3) === 0 && { maxItems: 1 + next(3) }) }
        default: {
          const names = ['a', 'b', 'c', 'Größe', '0', 'constructor'].slice(0, next(7))
          return { type: 'object', properties: Object.fromEntries(names.map((name) => [name, schema(depth + 1)])), required: names.filter(() => often()) }
        }
      }
    })()
    return next(6) === 0 ? { ...made, nullable: true } : made
  }
  /**
   * Mostly what the shape wants, and sometimes something else. Of what a function gives, two things are left to the tests in Python: `None`
   * for a field that may be missing is a missing one there, and a whole number is an exact amount.
   */
  const value = (shape: DataSchema, isGiven: boolean): unknown => {
    if (next(12) === 0) {
      return one<unknown>('text', '1.5', true, [], {}, [true], { a: true }, ...(isGiven ? [null, 1.5, 7, 2 ** 60] : []))
    }
    if (shape.nullable && next(3) === 0) return null
    switch (shape.type) {
      case 'string': return shape.sent_as === 'number' && next(2) ? one(0, 1, 10, 10.5, 10.51, 0.1, -3.25, 1e-7, 1e21, 123456.789) : one(...TEXTS[shape.format ?? 'none']!)
      case 'integer': return one(-3, 0, 1, 2, 3, 9, 10, 30, 2 ** 53 - 1, 2 ** 53)
      case 'boolean': return next(2) === 0
      case 'array': return Array.from({ length: next(4) }, () => value(shape.items, isGiven))
      case 'object': return Object.fromEntries([...Object.entries(shape.properties).filter(() => next(8) !== 0).map(([name, inside]) => [name, value(inside, isGiven)]), ...(next(8) === 0 ? [['extra', 1]] : [])])
    }
  }
  const cases = Array.from({ length: 20_000 }, (_, at) => {
    const shape = schema(0)
    return { way: at % 2 ? 'in' : 'out', shape, value: value(shape, at % 2 === 1) }
  })
  const script = `
import json, sys
from decimal import Decimal
from nexgile_adk.worker._check import Misfit, taken_in, to_give
def look(case):
    try:
        found = (taken_in if case["way"] == "in" else to_give)(case["shape"], case["value"])
        return {"ok": True, "value": found}
    except Misfit as wrong:
        return {"ok": False, "places": [list(problem.path) for problem in wrong.problems]}
json.dump([look(case) for case in json.load(sys.stdin)], sys.stdout, default=lambda amount: {"amount": str(amount)})
`
  const child = Bun.spawn([pythons.get('3.11')!, '-c', script], { env: { ...process.env, ...inherited, PYTHONPATH: join(SDK, 'src'), PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1' }, stdin: new TextEncoder().encode(JSON.stringify(cases)), stdout: 'pipe', stderr: 'pipe' })
  const [out, error, exit] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  if (exit !== 0) throw new Error(error)
  const theirs = JSON.parse(out) as Array<{ ok: true; value: unknown } | { ok: false; places: unknown }>
  /** An amount comes in as a `Decimal`. */
  const amounts = (value: unknown): unknown => JSON.parse(JSON.stringify(value), (_, inside: unknown) => (typeof inside === 'object' && inside !== null && 'amount' in inside ? inside.amount : inside))
  let right = 0
  for (const [at, { way, shape, value }] of cases.entries()) {
    // JSON has no `undefined`, and Python gets the value as JSON
    const given: unknown = JSON.parse(JSON.stringify(value))
    let ours: unknown
    if (way === 'in') {
      // as in packages/adk/src/worker/run-call.ts
      const fits = fitData(shape, given)
      const problems = [...(fits.ok ? [] : fits.problems), ...checkData(shape, given).filter(({ code }) => code === 'unknown_field')]
      ours = fits.ok && problems.length === 0 ? fits : { ok: false, places: problems.map(({ path }) => path) }
    } else {
      const fits = fitData(shape, given)
      ours = fits.ok ? fits : { ok: false, places: fits.problems.map(({ path }) => path) }
    }
    if ((ours as { ok: boolean }).ok) right++
    const look = amounts(theirs[at])
    // one lists the fields that nobody knows at the end, the other one where they stand
    for (const one of [look, ours] as Array<{ places?: unknown[] }>) one.places = one.places?.map((place) => JSON.stringify(place)).sort()
    if (!Bun.deepEquals(look, ours)) expect({ case: cases[at], python: look }).toEqual({ case: cases[at]!, python: ours })
  }
  // both kinds are there
  expect(right).toBeGreaterThan(4_000)
  expect(right).toBeLessThan(16_000)
}, 60_000)

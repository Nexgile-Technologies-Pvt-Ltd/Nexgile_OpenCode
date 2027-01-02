/** The program that measures hosted Runtimes from outside (RDY-8, `infra/hosted/measure`): what it says of a minute, what it does while the platform or its own net is away, and that nothing of it is lost. */
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseDockerfile } from '../dockerfile-rules.ts'
import { isAlive, Measure, type Settings, settingsOf, type World } from '../hosted/measure/measure.ts'
import { dockerfileProblems } from '../image-rules.ts'

const KEY = 'the-key-of-the-place-in-frankfurt-1' // gitleaks:allow: a test value, not a secret (OPS-05)
const START = Date.parse('2026-12-12T10:00:00Z')
const MINUTE = 60_000
const folders: string[] = []
afterEach(() => {
  for (const one of folders.splice(0)) rmSync(one, { recursive: true, force: true })
})
const folder = () => {
  const made = mkdtempSync(join(tmpdir(), 'measure-'))
  folders.push(made)
  return made
}

type Answer = Response | 'away' | 'slow'
interface Report {
  runtimes: Array<{ id: string; from: string; looks: string; ms: number[] }>
}
/** A platform, some Runtimes and the addresses of others, with a clock that only the program itself moves. */
function world(of: Partial<{ runtimes: number; answer(path: string, runtime: string, now: number): Answer | null; others(now: number): Answer; list(now: number): Answer | null; results(report: Report, now: number): Answer | null; ahead: number }> = {}) {
  let clock = START
  const seen: Array<{ address: string; at: number; key: string | null }> = []
  const reports: Report[] = []
  const log: Array<{ event: string; [name: string]: unknown }> = []
  const runtimes = Array.from({ length: of.runtimes ?? 1 }, (_, i) => ({ id: `r${i}`, address: `https://r${i}.eu.hosted.test` }))
  const usual = (path: string): Answer => (path === '/.nexgile/check' ? Response.json({ check: 'passed', ms: 40 }) : new Response('a page'))
  const settle = async (answer: Answer, signal: AbortSignal | null | undefined): Promise<Response> => {
    if (answer === 'away') throw new TypeError('the connection was refused')
    if (answer !== 'slow') return answer
    expect(signal).toBeInstanceOf(AbortSignal)
    throw new DOMException('The operation timed out.', 'TimeoutError')
  }
  const fake: World = {
    now: () => clock,
    sleep: async (ms) => {
      // how long it waits for the list at most. The answers here come at once, and the time of the others does not go on for it
      if (ms === 1_000) return Bun.sleep(5)
      // everybody who waits at the same time wakes at the same time
      const until = clock + Math.max(0, ms)
      await Bun.sleep(0)
      clock = Math.max(clock, until)
    },
    log: (_, event, more) => log.push({ event, ...more }),
    async fetch(address, init) {
      const url = new URL(address)
      seen.push({ address, at: clock, key: new Headers(init.headers).get('authorization') })
      if (url.host === 'platform.test') {
        if (url.pathname.endsWith('/list')) return settle(of.list?.(clock) ?? Response.json({ place: 'fra', at: new Date(clock + (of.ahead ?? 0)).toISOString(), runtimes }), init.signal)
        const report = JSON.parse(init.body as string) as Report
        const answer = of.results?.(report, clock) ?? Response.json({ taken: 1 })
        if (answer instanceof Response && answer.ok) reports.push(report)
        return settle(answer, init.signal)
      }
      if (url.host.startsWith('other')) return settle(of.others?.(clock) ?? new Response('fine'), init.signal)
      return settle(of.answer?.(url.pathname, url.host.split('.')[0]!, clock) ?? usual(url.pathname), init.signal)
    },
  }
  const settings: Settings = { platform: 'https://platform.test', key: KEY, others: ['https://other.test/', 'https://other2.test/'], state: folder() }
  /** Rounds, one after the other. */
  const minutes = async (measure: Measure, count: number) => {
    for (let i = 0; i < count; i++) {
      const at = Math.ceil(clock / MINUTE) * MINUTE
      clock = at
      await measure.minute(at)
      clock = Math.max(clock, at + 1)
    }
  }
  /** What the platform knows of one, minute by minute. */
  const known = (id = 'r0') => {
    const all = new Map<number, string>()
    for (const one of reports.flatMap((report) => report.runtimes).filter((one) => one.id === id)) [...one.looks].forEach((look, i) => look !== '.' && all.set(Date.parse(one.from) + i * MINUTE, look))
    return [...all].sort(([a], [b]) => a - b).map(([, look]) => look).join('')
  }
  return { fake, settings, seen, reports, log, minutes, known, make: () => new Measure(settings, fake), clock: () => clock }
}
const minuteOf = (now: number) => Math.floor((now - START) / MINUTE)

describe('a minute', () => {
  test('is good when the page, the health and the small run answered, and the key goes to the platform and to that run alone', async () => {
    const w = world()
    await w.minutes(w.make(), 3)
    expect(w.known()).toBe('uuu')
    expect(w.reports[0]!.runtimes).toEqual([{ id: 'r0', from: '2026-12-12T10:00:00.000Z', looks: 'u', ms: [expect.any(Number)] }])
    expect(new Set(w.seen.filter(({ key }) => key !== null).map(({ address }) => new URL(address).pathname))).toEqual(new Set(['/api/studio-hosted/places/list', '/api/studio-hosted/places/results', '/.nexgile/check']))
    // nobody else is asked as long as everything answers
    expect(w.seen.filter(({ address }) => address.includes('other'))).toEqual([])
  })

  const cases: Array<[string, (path: string) => Answer | null, string]> = [
    ['the page is away', (path) => (path === '/' ? 'away' : null), 'p'], ['the page takes too long', (path) => (path === '/' ? 'slow' : null), 'p'],
    ['the page is an error', (path) => (path === '/' ? new Response('We look after it', { status: 503 }) : null), 'p'], ['the page leads to the sign-in', (path) => (path === '/' ? new Response(null, { status: 303, headers: { location: '/sign-in' } }) : null), 'u'],
    ['the health says no', (path) => (path === '/health/ready' ? Response.json({ status: 'not_ready' }, { status: 503 }) : null), 'h'], ['everything is away', () => 'away', 'p'],
    ['the small run failed', (path) => (path === '/.nexgile/check' ? Response.json({ check: 'failed', ms: null }) : null), 'c'], ['the small run says nothing that makes sense', (path) => (path === '/.nexgile/check' ? new Response('<html>') : null), 'c'],
    ['the small run is away', (path) => (path === '/.nexgile/check' ? 'slow' : null), 'c'], ['the customer took the package of the small run out', (path) => (path === '/.nexgile/check' ? Response.json({ check: 'none', ms: null }) : null), 'n'],
    ['the Runtime is older than the small run', (path) => (path === '/.nexgile/check' ? new Response('nothing here', { status: 404 }) : null), 'n'],
  ]
  test.each(cases)('%s', async (_, answer, letter) => {
    const w = world({ answer })
    await w.minutes(w.make(), 1)
    expect(w.known()).toBe(letter)
  })

  test('has three tries, at its beginning, after ten and after twenty seconds, and only of what did not answer yet', async () => {
    const w = world({ answer: (path, _, now) => (path === '/health/ready' && now < START + 20_000 ? 'away' : null) })
    await w.minutes(w.make(), 1)
    expect(w.known()).toBe('u')
    const at = (path: string) => w.seen.filter(({ address }) => new URL(address).pathname === path && address.includes('hosted')).map((one) => one.at - START)
    expect([at('/health/ready'), at('/'), at('/.nexgile/check')]).toEqual([[0, 10_000, 20_000], [0], [0]])
    // everything is sent well within the minute
    const late = world({ answer: () => 'away' })
    await late.minutes(late.make(), 1)
    expect([late.known(), late.clock() - START]).toEqual(['p', 20_000])
  })

  test('counts for nothing when the place is cut off itself, and that is asked once for all Runtimes', async () => {
    const w = world({ runtimes: 30, answer: () => 'away', others: () => 'away' })
    await w.minutes(w.make(), 2)
    expect([w.known('r0'), w.known('r29')]).toEqual(['xx', 'xx'])
    expect(w.seen.filter(({ address }) => address === 'https://other.test/')).toHaveLength(2)
    // one of the others answers, whatever it says: then it is the Runtime
    const other = world({ answer: () => 'away', others: () => new Response(null, { status: 500 }) })
    await other.minutes(other.make(), 1)
    expect(other.known()).toBe('p')
  })

  test('one Runtime that is away does not touch the others', async () => {
    const w = world({ runtimes: 450, answer: (_, runtime) => (runtime === 'r7' ? 'slow' : null) })
    await w.minutes(w.make(), 1)
    expect([w.known('r7'), w.known('r6'), w.known('r449')]).toEqual(['p', 'u', 'u'])
  })
})

describe('what cannot be sent', () => {
  test('waits, and nothing is lost or sent as something else when the platform is away for two hours', async () => {
    const isAway = (now: number) => minuteOf(now) >= 5 && minuteOf(now) < 125
    const w = world({ list: (now) => (isAway(now) ? 'away' : null), results: (_, now) => (isAway(now) ? 'away' : null), answer: (_, __, now) => (minuteOf(now) === 60 ? 'away' : null) })
    const measure = w.make()
    await w.minutes(measure, 130)
    expect(w.known()).toBe(`${'u'.repeat(60)}p${'u'.repeat(69)}`)
    expect(measure.waiting).toBe(0)
    expect(w.log.map(({ event }) => event).filter((event) => event !== 'measure_not_sent')).toEqual(['measure_platform_away', 'measure_platform_there'])
  })

  test('is there after a restart, also when it was killed while it wrote', async () => {
    let isAway = true
    const w = world({ results: () => (isAway ? new Response(null, { status: 503 }) : null) })
    await w.minutes(w.make(), 4)
    writeFileSync(join(w.settings.state, 'kept.json.new'), '{"kept":[["r0",[[17')
    const again = w.make()
    expect(again.waiting).toBe(4)
    isAway = false
    await w.minutes(again, 1)
    expect(w.known()).toBe('uuuuu')
    writeFileSync(join(w.settings.state, 'kept.json'), 'half a fi')
    expect(w.make().waiting).toBe(0)
    expect(JSON.stringify(readdirSync(w.settings.state).map((name) => readFileSync(join(w.settings.state, name), 'utf8')))).not.toContain(KEY)
  })

  test('of more than a day and of more than a thousand Runtimes goes in parts that the platform takes', async () => {
    let isAway = true
    const w = world({ runtimes: 1_100, results: () => (isAway ? 'away' : null) })
    const measure = w.make()
    await w.minutes(measure, 3)
    isAway = false
    await w.minutes(measure, 1)
    expect(w.reports.map(({ runtimes }) => runtimes.length)).toEqual([1_000, 100])
    expect([w.known('r0'), w.known('r1099')]).toEqual(['uuuu', 'uuuu'])

    const kept = [['r0', Array.from({ length: 2_000 }, (_, i) => [START - (2_000 - i) * MINUTE, ['u', 1]])]]
    const long = world()
    writeFileSync(join(long.settings.state, 'kept.json'), JSON.stringify({ kept, runtimes: [] }))
    await long.minutes(long.make(), 1)
    expect(long.reports.map(({ runtimes }) => runtimes[0]!.looks.length)).toEqual([1_440, 561])
  })

  test('is given up after three days, and what the platform refuses does not stand in the way', async () => {
    const w = world({ results: () => 'away' })
    writeFileSync(join(w.settings.state, 'kept.json'), JSON.stringify({ kept: [['old', [[START - 4 * 24 * 60 * MINUTE, ['u', 1]]]]], runtimes: [] }))
    const measure = w.make()
    await w.minutes(measure, 1)
    expect([measure.waiting, w.log.find(({ event }) => event === 'measure_forgotten')?.minutes]).toEqual([1, 1])
    const refused = world({ results: ({ runtimes }) => (runtimes.some(({ looks }) => looks.includes('p')) ? new Response('wrong', { status: 422 }) : null), answer: (_, __, now) => (minuteOf(now) === 0 ? 'away' : null) })
    const other = refused.make()
    await refused.minutes(other, 3)
    expect([refused.known(), other.waiting, refused.log.map(({ event }) => event)]).toEqual(['uu', 0, ['measure_refused']])
  })

  test('with a key that is changed on the other side: it stays until the right one is there', async () => {
    let is = 401
    const w = world({ list: () => (is === 200 ? null : new Response(null, { status: is })), results: () => (is === 200 ? null : new Response(null, { status: is })) })
    writeFileSync(join(w.settings.state, 'kept.json'), JSON.stringify({ kept: [], runtimes: [{ id: 'r0', address: 'https://r0.eu.hosted.test' }] }))
    const measure = w.make()
    await w.minutes(measure, 2)
    expect(measure.waiting).toBe(2)
    is = 200
    await w.minutes(measure, 1)
    expect(w.known()).toBe('uuu')
  })
})

describe('the image', () => {
  const file = readFileSync(join(import.meta.dir, '../hosted/measure/Dockerfile'), 'utf8')
  test('keeps the rules of every image: digests, no root, a health, the labels. And it holds one file and no package', () => {
    expect(dockerfileProblems(file, null)).toEqual([])
    const steps = parseDockerfile(file)
    expect(steps.filter(({ keyword }) => keyword === 'COPY').map(({ args }) => args)).toEqual(['measure.ts /app/measure.ts'])
    expect(steps.filter(({ keyword }) => ['EXPOSE', 'VOLUME', 'ADD'].includes(keyword))).toEqual([])
    const program = readFileSync(join(import.meta.dir, '../hosted/measure/measure.ts'), 'utf8')
    expect([...program.matchAll(/^import .* from '(.+)'$/gm)].map(([, from]) => from).filter((from) => !from!.startsWith('node:'))).toEqual([])
    const bun = (text: string) => /oven\/bun:[\w.-]+@sha256:[0-9a-f]{64}/.exec(text)?.[0]
    expect(bun(file)).toBe(bun(readFileSync(join(import.meta.dir, '../Dockerfile.api'), 'utf8')))
  })
})

describe('the program', () => {
  test('writes no minute down while its clock is wrong, and says so once', async () => {
    for (const ahead of [20_000, -20_000]) {
      const w = world({ ahead })
      await w.minutes(w.make(), 3)
      expect([w.known(), w.log.map(({ event }) => event)]).toEqual(['', ['measure_clock_wrong']])
    }
    const near = world({ ahead: 3_000 })
    await near.minutes(near.make(), 1)
    expect(near.known()).toBe('u')
  })

  test('says every wrong setting at once, and never the key', () => {
    const good = { NEXGILE_MEASURE_PLATFORM: 'https://app.example.test/', NEXGILE_MEASURE_KEY: KEY, NEXGILE_MEASURE_OTHERS: 'https://one.test/, https://two.test/' }
    expect(settingsOf(good)).toEqual({ platform: 'https://app.example.test', key: KEY, others: ['https://one.test/', 'https://two.test/'], state: '/var/lib/nexgile-measure' })
    expect(settingsOf({ ...good, NEXGILE_MEASURE_KEY: '', NEXGILE_MEASURE_KEY_FILE: '/run/secrets/key' }, () => `${KEY}\n`).key).toBe(KEY)
    const said = (env: object) => {
      try {
        settingsOf(env as never, () => { throw new Error('ENOENT') })
        return ''
      } catch (err) {
        return (err as Error).message
      }
    }
    expect(said({}).split('\n')).toHaveLength(3)
    expect(said({ ...good, NEXGILE_MEASURE_KEY: 'too short a key' })).toBe('NEXGILE_MEASURE_KEY (or _KEY_FILE) is the key of this place: at least 32 letters, digits, - and _')
    expect(said({ ...good, NEXGILE_MEASURE_KEY: '', NEXGILE_MEASURE_KEY_FILE: '/nothing' })).toContain('cannot be read')
    for (const NEXGILE_MEASURE_PLATFORM of ['http://app.example.test', 'https://name:word@app.example.test', 'app']) expect(said({ ...good, NEXGILE_MEASURE_PLATFORM })).toContain('is an https address')
    for (const NEXGILE_MEASURE_OTHERS of ['', 'https://one.test/', 'https://one.test/a,https://one.test/b']) expect(said({ ...good, NEXGILE_MEASURE_OTHERS })).toContain('at least two addresses')
  })

  test('runs as a program: it measures at a full minute, is alive, and ends when it is told to', async () => {
    const state = folder()
    expect(isAlive(state, Date.now())).toBe(false)
    writeFileSync(join(state, 'alive'), '')
    expect([isAlive(state, Date.now()), isAlive(state, Date.now() + 4 * MINUTE)]).toEqual([true, false])
    const seen: string[] = []
    const server = Bun.serve({
      hostname: '127.0.0.1', port: 0,
      fetch(request) {
        seen.push(`${request.method} ${new URL(request.url).pathname} ${request.headers.get('authorization')?.length ?? 0}`)
        return Response.json({ place: 'fra', at: new Date().toISOString(), runtimes: [] })
      },
    })
    try {
      const at = `http://127.0.0.1:${server.port}`
      const env = { ...process.env, NEXGILE_MEASURE_PLATFORM: at, NEXGILE_MEASURE_KEY: KEY, NEXGILE_MEASURE_OTHERS: `${at}/one,http://localhost:${server.port}/two`, NEXGILE_MEASURE_STATE: state }
      const start = (what: string, more: object = {}) => Bun.spawn(['bun', join(import.meta.dir, '../hosted/measure/measure.ts'), what], { env: { ...env, ...more }, stdout: 'pipe', stderr: 'pipe' })
      const check = start('check')
      expect([await new Response(check.stdout).text(), await check.exited]).toEqual(['Everything is in order.\n', 0])
      expect(seen).toContain(`GET /api/studio-hosted/places/list ${KEY.length + 7}`)
      const wrong = start('check', { NEXGILE_MEASURE_PLATFORM: 'http://127.0.0.1:9' })
      expect([(await new Response(wrong.stdout).text()).includes('measure_platform_away'), await wrong.exited]).toEqual([true, 1])
      expect(await start('nothing').exited).toBe(2)
      expect(await start('run', { NEXGILE_MEASURE_KEY: 'x' }).exited).toBe(2)
      const run = start('run')
      await Bun.sleep(700)
      expect(await start('health').exited).toBe(1)
      run.kill('SIGTERM')
      // Windows has no such signal, and the program is simply over there. It runs in a container with Linux
      expect([await run.exited, JSON.parse(await new Response(run.stdout).text())]).toEqual([process.platform === 'win32' ? 143 : 0, expect.objectContaining({ event: 'measure_started' })])
    } finally {
      server.stop(true)
    }
  }, 30_000)
})

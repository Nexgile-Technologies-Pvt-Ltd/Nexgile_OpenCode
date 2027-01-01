/**
 * DOR-2 (#2307): the programs of docs/cloud/api-threads.md, taken out of the page word for word and run against the API on a port, each from the
 * start of a thread over its question to the pull request; and the two checks of a signature with a call as it is really sent.
 * Run by `bun run test:platform` with TEST_DATABASE_URL. It needs bash, curl, jq and python3, as the page says.
 */
import type { CoworkThread } from '@nexgile/platform-client'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { CLOCK_ENV } from '../../../../../test/helpers/process.ts'
import { BASE } from '../../../../../test/helpers/two-orgs.ts'
import { WORK_JOB } from '../../service.ts'
import { apiWorld, type ApiWorld, type Token } from './world.ts'

setDefaultTimeout(60_000)
const page = readFileSync(resolve(import.meta.dir, '../../../../../../../docs/cloud/api-threads.md'), 'utf8')
/** The code block whose first lines name the file. */
function program(name: string): string {
  const block = [...page.matchAll(/^```[a-z]*\n([\s\S]*?)^```$/gm)].map((m) => m[1]!).find((text) => text.split('\n').slice(0, 2).some((line) => /^(#|\/\/) /.test(line) && line.split(' ')[1] === name))
  if (!block) throw new Error(`the page has no ${name}`)
  return block
}

let T: ApiWorld
let ravi: Token
let folder: string
let server: ReturnType<typeof Bun.serve>
const asked: string[] = []
const REPORT = 'The test waited for the wrong price. It waits for the right one now.'
beforeAll(async () => {
  T = await apiWorld('dor2g')
  ravi = await T.token('personal', T.P.ravi, undefined, { name: 'nightly' })
  folder = mkdtempSync(join(tmpdir(), 'api-threads-'))
  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    idleTimeout: 120,
    async fetch(req) {
      const { pathname, search } = new URL(req.url)
      asked.push(`${req.method} ${pathname.split('/threads')[1]}${search}`)
      const body = req.method === 'GET' ? undefined : await req.text()
      return T.app.fetch(`${BASE}${pathname}${search}`, { method: req.method, headers: Object.fromEntries(req.headers), ...(body === undefined ? {} : { body }), signal: req.signal })
    },
  })
}, 120_000)
afterAll(async () => {
  await server?.stop(true)
  if (folder) rmSync(folder, { recursive: true, force: true })
  await T?.close()
})

/** What a program needs of the machine, and nothing of this process: no proxy between it and the port. */
const env = (more: Record<string, string>): Record<string, string> => ({
  PATH: process.env.PATH ?? '', HOME: folder, NEXGILE_API: `http://127.0.0.1:${server.port}/api/v1`, NEXGILE_ORG: T.A, NEXGILE_TOKEN: ravi.token, ...CLOCK_ENV, ...more,
})
async function run(command: string[], o: { env?: Record<string, string>; answer?: string } = {}): Promise<{ code: number; out: string; err: string }> {
  const child = Bun.spawn(command, { cwd: folder, env: env(o.env ?? {}), stdin: o.answer ? new Blob([`${o.answer}\n`]) : 'ignore', stdout: 'pipe', stderr: 'pipe' })
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  return { code, out, err }
}
async function until<R>(what: string, look: () => Promise<R | null | undefined | false>): Promise<R> {
  for (const over = performance.now() + 20_000; performance.now() < over; await Bun.sleep(20)) {
    const found = await look()
    if (found) return found
  }
  throw new Error(`never came: ${what}`)
}

/** The runner's side: the thread works, asks, gets its answer and opens its pull request. */
async function work(key: string, ends: 'finished' | 'failed'): Promise<{ thread: CoworkThread; answers: string[] }> {
  const { id } = await until('the thread', async () => ((await T.w.t.admin`select id from cowork_threads where door_key like ${`%:${key}`}`) as Array<{ id: string }>)[0])
  expect(await T.jobs(WORK_JOB, id)).toEqual([null])
  await T.say(id, T.report('blocked', 'It has a question.', { text: 'Keep the old rounding?', suggestions: ['Yes', 'No'] }))
  await until('the answer', async () => ((await T.w.t.admin`select id from cowork_thread_messages where thread_id = ${id}`) as unknown[]).length > 0)
  expect(await T.jobs(WORK_JOB, id)).toEqual([null])
  const answers = T.at.get(id)!.told.slice(1)
  await until('that it works again', async () => (await T.get('threads.read', ravi, { threadId: id })).state === 'working')
  const pr = { url: `https://github.com/${T.repos.app.name}/pull/215`, number: 215, title: 'Cart test', state: 'open', checks: 'passing', at: new Date(T.w.clock.now).toISOString() }
  await T.say(id, ends === 'finished' ? { ...T.report('finished', REPORT), pr: pr as never } : T.report('failed', 'The repository does not build.'))
  return { thread: await T.get('threads.read', ravi, { threadId: id }), answers }
}

const PROGRAMS = [
  { name: 'repair-build.sh', command: (file: string) => ['bash', file] },
  { name: 'repair-build.ts', command: (file: string) => [process.execPath, file] },
  { name: 'repair_build.py', command: (file: string) => ['python3', file] },
]

describe.each(PROGRAMS)('$name', ({ name, command }) => {
  const file = () => {
    const at = join(folder, name)
    writeFileSync(at, program(name))
    return at
  }
  const args = () => [T.repos.app.name, 'The nightly build fails in "cart.test.ts".\nFind out why, and repair it: 1 < 2 & $HOME `x` é.']

  test('starts a thread, answers its question, and prints the report and the pull request', async () => {
    asked.length = 0
    const key = `${name}-1`
    const [ran, { thread, answers }] = await Promise.all([run([...command(file()), ...args()], { env: { BUILD_ID: key, ANSWER: 'No' }, answer: 'No' }), work(key, 'finished')])
    expect(ran).toMatchObject({ code: 0 })
    expect(ran.out.trim().endsWith(`${REPORT}\nhttps://github.com/${T.repos.app.name}/pull/215`)).toBe(true)
    expect(answers).toEqual(['No'])
    expect(thread).toMatchObject({ state: 'finished', openPullRequest: true, budgetUsd: 5 })
    // the words of the shell and of JSON arrive as they were written
    expect(T.at.get(thread.id)!.told[0]).toContain(args()[1]!)
    // it waits instead of asking again and again
    expect(asked.length).toBeLessThanOrEqual(9)
    expect(asked.filter((one) => one.startsWith('GET')).every((one) => one.includes('waitFor=change&seconds=50&version='))).toBe(true)
  })

  test('ends with an error, and says why, when the thread fails and when the start is refused', async () => {
    const key = `${name}-2`
    const [ran] = await Promise.all([run([...command(file()), ...args()], { env: { BUILD_ID: key, ANSWER: 'No' }, answer: 'No' }), work(key, 'failed')])
    expect(ran.code).not.toBe(0)
    expect(ran.out).toContain('The repository does not build.')
    expect(ran.err).toContain('It failed.')
    const refused = await run([...command(file()), 'acme/nowhere', 'x'], { env: { BUILD_ID: `${name}-3` } })
    expect(refused.code).not.toBe(0)
    expect(`${refused.out}${refused.err}`).toContain('404')
    const wrong = await run([...command(file()), ...args()], { env: { NEXGILE_TOKEN: 'ngp_wrong' } })
    expect(wrong.code).not.toBe(0)
    expect(`${wrong.out}${wrong.err}`).toContain('401')
  })
})

describe('the check of a signature', () => {
  test('says yes to a call as it is sent, and no to another secret, body, id or time, in both languages', async () => {
    const { secret } = await T.host('ci.example.com')
    // the check looks at the real time
    T.w.clock.now = Date.now()
    const { id } = await T.get('threads.start', ravi, { body: { workspaceId: T.WS.ravi, task: 'Größe prüfen ✓', callbackUrl: 'https://ci.example.com/x' } })
    await T.jobs(WORK_JOB, id)
    await T.tell(id)
    const { headers, text } = T.heard.at(-1)!
    expect(text).toContain('Größe')
    const other = `whsec_${Buffer.from('of somebody else').toString('base64')}`
    const old = String(Number(headers['webhook-timestamp']) - 301)
    const cases = [
      { secret, headers, body: text, is: true },
      { secret, headers: { ...headers, 'webhook-signature': `v1,AAAA ${headers['webhook-signature']}` }, body: text, is: true },
      { secret: other, headers, body: text, is: false },
      { secret, headers, body: `${text} `, is: false },
      { secret, headers: { ...headers, 'webhook-id': 'x' }, body: text, is: false },
      { secret, headers: { ...headers, 'webhook-timestamp': old }, body: text, is: false },
      { secret, headers: { ...headers, 'webhook-signature': 'v1,' }, body: text, is: false },
    ]
    writeFileSync(join(folder, 'cases.json'), JSON.stringify(cases))
    const is = JSON.stringify(cases.map((c) => c.is))
    writeFileSync(join(folder, 'is-from-nexgile.ts'), program('is-from-nexgile.ts'))
    writeFileSync(join(folder, 'try.ts'), "import { isFromNexgile } from './is-from-nexgile.ts'\nconst cases = await Bun.file('cases.json').json()\nconsole.log(JSON.stringify(cases.map((c: any) => isFromNexgile(c.secret, new Headers(c.headers), c.body))))\n")
    writeFileSync(join(folder, 'is_from_nexgile.py'), program('is_from_nexgile.py'))
    writeFileSync(join(folder, 'try.py'), "import json\nfrom is_from_nexgile import is_from_nexgile\nprint(json.dumps([is_from_nexgile(c['secret'], c['headers'], c['body'].encode()) for c in json.load(open('cases.json'))]))\n")
    const [ts, py] = await Promise.all([run([process.execPath, 'try.ts']), run(['python3', 'try.py'])])
    expect([ts.err, ts.out.trim()]).toEqual(['', is])
    expect([py.err, JSON.stringify(JSON.parse(py.out || 'null'))]).toEqual(['', is])
  })

  test('takes ten lines of code, as the page says', () => {
    const lines = (name: string, from: RegExp) => program(name).split('\n').slice(program(name).split('\n').findIndex((line) => from.test(line)) + 1).filter((line) => line.trim() !== '' && line.trim() !== '}').length
    expect(lines('is-from-nexgile.ts', /^export function/)).toBeLessThanOrEqual(10)
    expect(lines('is_from_nexgile.py', /^def /)).toBeLessThanOrEqual(10)
  })
})

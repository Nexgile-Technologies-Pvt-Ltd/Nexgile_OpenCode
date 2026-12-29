/**
 * OPN-1: the script for build servers (`packages/platform-client/build-server/send-to-studio.sh`) runs here with the real curl against
 * platform-api on PostgreSQL. A made-up Runtime runs the tests. Run by `bun run test:platform studio/programs/__tests__/script`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { ENTRIES, HEAD } from '../../releases/__tests__/releases-world.ts'
import { REFUND } from '../../ontology/__tests__/map-world.ts'
import type { MadeUpRuntime } from '../../runtimes/__tests__/made-up-runtime.ts'
import { pipelineWorld, type PipelineWorld } from './pipeline-world.ts'

setDefaultTimeout(120_000)

const SCRIPT = join(import.meta.dir, '../../../../../../packages/platform-client/build-server/send-to-studio.sh')
let p: PipelineWorld
let runtime: MadeUpRuntime
let server: ReturnType<typeof Bun.serve>
let work: string
/** What the network does with the next requests: `lost` is an answer that never comes, after the work was done. */
let next: Array<'lost' | 'busy'> = []
const requests: string[] = []
beforeAll(async () => {
  p = await pipelineWorld('programs-script')
  runtime = await p.runtime('Test machine')
  work = mkdtempSync(join(tmpdir(), 'send-to-studio-'))
  server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    idleTimeout: 60,
    async fetch(request) {
      const { pathname, search } = new URL(request.url)
      requests.push(`${request.method} ${pathname.split('/studio')[1]}${search}`)
      const fault = next.shift()
      if (fault === 'busy') return new Response('{"error":{"code":"unavailable"}}', { status: 503, headers: { 'Retry-After': '1' } })
      const answer = await p.r.m.w.fetch(`http://localhost:8080${pathname}${search}`, { method: request.method, headers: request.headers, ...(request.method === 'POST' && { body: await request.arrayBuffer() }) })
      if (fault === 'lost') return new Response(new ReadableStream({ start: (stream) => stream.error(new Error('the line broke')) }), { headers: { 'Content-Length': '10' } })
      return answer
    },
  })
})
afterAll(async () => {
  await server?.stop(true)
  if (work) rmSync(work, { recursive: true, force: true })
  await p?.close()
})
beforeEach(async () => {
  p.r.m.w.clock.now += 61_000
  next = []
  requests.length = 0
  await runtime.news()
})

let n = 0
/** A repository with the example in `agents/refunds`, with a number of its own and with other files. */
function repository(change: Record<string, string> = {}): string {
  const root = join(work, `repository-${++n}`)
  const files = { ...Object.fromEntries(REFUND.map(({ path, content }) => [path, content])), ...change }
  files[HEAD] = files[HEAD]!.replace(/^version: .*$/m, `version: "${200 + n}.0.0"`)
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, 'agents/refunds', path)), { recursive: true })
    writeFileSync(join(root, 'agents/refunds', path), content)
  }
  return root
}
interface Ended { code: number; out: string; err: string }
async function run(cwd: string, args: string[], env: Record<string, string> = {}): Promise<Ended> {
  const program = Bun.spawn(['sh', SCRIPT, ...args], {
    cwd, stdout: 'pipe', stderr: 'pipe',
    env: { PATH: process.env.PATH!, TMPDIR: work, STUDIO_URL: `http://127.0.0.1:${server.port}/api/v1/orgs/${p.r.m.c.orgA.id}/studio`, STUDIO_TOKEN: p.build.token, ...env },
  })
  const [out, err, code] = await Promise.all([new Response(program.stdout).text(), new Response(program.stderr).text(), program.exited])
  return { code, out, err }
}
/** Answers the orders of the tests while `work` goes on, as a Runtime does. */
async function withRuntime<T>(id: () => Promise<string | null>, work: Promise<T>, failed: string[] = []): Promise<T> {
  let isOver = false
  const all = work.finally(() => { isOver = true })
  while (!isOver) {
    const project = await id()
    const { orders } = project === null ? { orders: [] } : await runtime.news()
    for (const order of orders) if (order.do === 'tests') await p.answer(runtime, order, project!, { failed })
    await Bun.sleep(100)
  }
  return all
}
const newest = async (): Promise<string | null> => (await p.r.m.w.t.admin`select id from studio_projects where org_id = ${p.r.m.c.orgA.id} order by created_at desc, id desc limit 1`)[0]?.id ?? null
const valueOf = (out: string, name: string): string => new RegExp(`^${name}: (\\S+)$`, 'm').exec(out)![1]!

describe('send-to-studio.sh', () => {
  test('makes a project, sends the package, gets the report and asks for the release; a second build goes the same way', async () => {
    const root = repository()
    const before = await newest()
    const first = await withRuntime(async () => { const id = await newest(); return id === before ? null : id }, run(root, ['agents/refunds', 'build-1', 'A lower limit\n\nand more words'], { STUDIO_UNTIL: 'tests' }))
    expect([first.err, first.code]).toEqual(['', 0])
    const id = valueOf(first.out, 'project')
    expect(first.out).toContain('report: passed')
    expect(first.out).toContain(`${ENTRIES.length} entries of the business map wait for a person in Studio`)
    const { rows } = { rows: await p.r.m.w.t.admin`select message from studio_versions where project_id = ${id} and version = 2` }
    expect(rows[0].message).toBe('A lower limit')

    // people do their part in Studio. The repository does not hear of it, and its next build goes on with what they approved
    p.A.owner = await p.r.fresh(p.A.owner)
    for (const key of ENTRIES) await p.r.m.approve(id, key, p.A.admin)
    await p.r.m.approve(id, 'action/book-refund', p.A.owner)
    await p.r.haveKey()
    const done = await withRuntime(async () => id, run(root, ['agents/refunds', 'build-2', 'Approved'], { STUDIO_PROJECT: id }))
    expect([done.err, done.code]).toEqual(['', 0])
    expect(done.out).not.toContain('wait for a person')
    const release = valueOf(done.out, 'release')
    expect(await p.progress(id, release)).toMatchObject({ step: 'asked', release: { asked: { by: { token: 'build-server' }, words: 'Approved' } } })
    // the same build again does nothing twice
    requests.length = 0
    const again = await run(root, ['agents/refunds', 'build-2', 'Approved'], { STUDIO_PROJECT: id })
    expect([again.code, again.out]).toEqual([0, done.out])
    expect((await p.r.list(id)).releases).toHaveLength(1)
    // what else somebody changed in Studio stops a build, which is told what to do
    const skill = REFUND.find(({ path }) => path === 'skills/refund-letters/SKILL.md')!
    await p.r.m.save(id, [{ ...skill, content: `${skill.content}\nBe polite.\n` }])
    const refused = await run(root, ['agents/refunds', 'build-3'], { STUDIO_PROJECT: id })
    expect([refused.code, refused.err.includes('"base"')]).toEqual([1, true])
  })

  test('a mistake ends it with 1, and names the file and the line as an editor opens them', async () => {
    const id = await p.r.m.project([])
    const workflow = REFUND.find(({ path }) => path === 'workflows/refund.yaml')!.content
    const root = repository({ 'workflows/refund.yaml': `${workflow.trimEnd()}\nsurprise: 1\n` })
    for (const until of ['check', 'release']) {
      const { code, err } = await run(root, ['agents/refunds', `mistake-${until}`], { STUDIO_PROJECT: id, STUDIO_UNTIL: until })
      expect([code, new RegExp(`^agents/refunds/workflows/refund\\.yaml:${workflow.trimEnd().split('\n').length + 1}: .*surprise`, 'm').test(err)]).toEqual([1, true])
    }
    expect(await p.version(id)).toBe(1)
  })

  test('tests that fail end it with 1 and say which, and no release is asked for', async () => {
    const id = await p.r.m.project([])
    const { code, out, err } = await withRuntime(async () => id, run(repository(), ['agents/refunds', 'failing'], { STUDIO_PROJECT: id }), ['small-refund'])
    expect([code, err.trim()]).toEqual([1, 'The tests do not allow a release.'])
    // with the first thing that was wrong, on a line of its own
    expect(out).toMatch(/report: failed\n[\s\S]*2 of 3 runs passed\n {4}why: \S.*\n/)
    expect(requests.some((one) => one.endsWith('/releases'))).toBe(false)
  })

  test('what is missing for the release is said, and ends it with 1', async () => {
    const id = await p.r.m.project([])
    const { code, err } = await withRuntime(async () => id, run(repository(), ['agents/refunds', 'early'], { STUDIO_PROJECT: id }))
    expect(code).toBe(1)
    expect(err).toContain('missing: ')
    expect(err).toContain('business map')
  })

  test('a line that breaks after the work was done, and a server that is busy: it asks again, and nothing is done twice', async () => {
    const id = await p.r.m.project([])
    next = ['busy', 'lost', 'lost']
    const { code, err } = await withRuntime(async () => id, run(repository(), ['agents/refunds', 'broken-line'], { STUDIO_PROJECT: id, STUDIO_UNTIL: 'tests' }))
    expect([code, err.includes('cannot be reached')]).toEqual([0, false])
    expect(await p.version(id)).toBe(2)
    expect(requests.filter((one) => one.endsWith('/package')).length).toBeGreaterThanOrEqual(3)
    const [orders] = await p.r.m.w.t.admin`select count(*)::int as n from studio_runtime_orders where project_id = ${id}`
    expect(orders.n).toBe(1)
  })

  test('the tests of another version run at the moment: it waits for them, and then for its own', async () => {
    const id = await p.r.m.project(REFUND)
    await p.send(id, REFUND.map((file) => (file.path === HEAD ? { ...file, content: file.content.replace(/^version: .*$/m, 'version: "90.0.0"') } : file)), { base: '1' })
    // the Runtime is busy until the script waits for it
    const isWaiting = async () => (requests.some((one) => one.startsWith('GET ')) ? id : null)
    const { code, out } = await withRuntime(isWaiting, run(repository(), ['agents/refunds', 'second'], { STUDIO_PROJECT: id, STUDIO_UNTIL: 'tests' }))
    expect([code, out.includes('waiting for the tests of another version'), out.includes('report: passed')]).toEqual([0, true, true])
  })

  test('a call that cannot work says why before it sends anything', async () => {
    const root = repository()
    const cases: Array<[string[], Record<string, string>, string]> = [
      [[], {}, 'Call it with'], [['agents/refunds'], {}, 'Call it with'], [['agents', '1'], {}, 'no agent-package.yaml in agents'], [['agents/refunds', '1'], { STUDIO_TOKEN: '' }, 'STUDIO_TOKEN is empty'],
      [['agents/refunds', '1'], { STUDIO_URL: '' }, 'STUDIO_URL is empty'], [['agents/refunds', '1'], { STUDIO_UNTIL: 'sign' }, 'not sign'], [['agents/refunds', '1'], { STUDIO_UNTIL: 'check' }, 'STUDIO_PROJECT is empty'],
    ]
    for (const [args, env, says] of cases) {
      const { code, err } = await run(root, args, env)
      expect([says, code, err.includes(says)]).toEqual([says, 2, true])
    }
    expect(requests).toEqual([])
  })

  test('a token that ended, and an address that is not Studio, are told; the token is nowhere in what it prints, and nothing stays behind', async () => {
    const root = repository()
    const ended = await run(root, ['agents/refunds', '1'], { STUDIO_TOKEN: `${p.build.token.slice(0, -3)}xxx`, STUDIO_PROJECT: crypto.randomUUID() })
    expect(ended.code).toBe(1)
    const elsewhere = await run(root, ['agents/refunds', '1'], { STUDIO_URL: `http://127.0.0.1:${server.port}/nothing`, STUDIO_PROJECT: crypto.randomUUID() })
    expect(elsewhere.code).toBe(1)
    for (const { out, err } of [ended, elsewhere]) expect(out + err).not.toContain(p.build.token.slice(4, 30))
    expect(readdirSync(work).filter((name) => name.startsWith('tmp.'))).toEqual([])
  })
})

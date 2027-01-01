/**
 * SCN-7: the runner is killed while it looks at the new code of a branch, at thirty moments, and asked again. The real program of the runner asks a real platform-api over
 * the network. Each time the lines are found all the same, and one question leaves one record, with its first lines.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { OWN, publicCodeWorld, type PublicCodeWorld, WAITING_LINE } from './world.ts'

setDefaultTimeout(240_000)
const RUNS = 30
const PROGRAM = join(import.meta.dir, '../../../../../cloud-runner/src/public-code/__tests__/gate-program.ts')
let x: PublicCodeWorld
let dir: string
let server: ReturnType<typeof Bun.serve>
let token: string

beforeAll(async () => {
  x = await publicCodeWorld('public-code-killed')
  await x.f.anew()
  await x.wants({ isOn: true, waitsForCheck: true })
  const mine = await x.workspace([x.f.repository])
  token = `runner-session:${x.f.org}:${mine}`
  dir = mkdtempSync(join(tmpdir(), 'scn7k-'))
  server = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    fetch: async (request) => x.app.request(new URL(request.url).pathname, { listener: 'internal', method: request.method, headers: Object.fromEntries(request.headers), body: await request.text() }),
  })
}, 120_000)
afterAll(async () => {
  await server?.stop(true)
  await x?.close()
  if (dir) rmSync(dir, { recursive: true, force: true })
}, 60_000)

/** A repository with a branch that has a copy between lines of its own. */
function branch(n: number): string {
  const folder = join(dir, `shop-${n}`)
  mkdirSync(folder)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: folder, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 'Dev', GIT_AUTHOR_EMAIL: 'dev@example.test', GIT_COMMITTER_NAME: 'Dev', GIT_COMMITTER_EMAIL: 'dev@example.test' } })
  git('init', '-q', '-b', 'main')
  git('commit', '-q', '--allow-empty', '-m', 'x')
  git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  git('checkout', '-q', '-b', `work-${n}`)
  writeFileSync(join(folder, 'line.ts'), `${OWN}\n${WAITING_LINE}`)
  return folder
}

const start = (folder: string) =>
  Bun.spawn([process.execPath, PROGRAM, folder, x.f.repository, `http://127.0.0.1:${server.port}`], { env: { PATH: process.env.PATH!, HOME: dir, TOKEN: token }, stdout: 'pipe', stderr: 'ignore' })
async function answerOf(program: ReturnType<typeof start>): Promise<{ refusal: string | null }> {
  const text = await new Response(program.stdout).text()
  expect(await program.exited).toBe(0)
  return JSON.parse(text.trim().split('\n').at(-1)!)
}
/** Until it has loaded its own code: before that there is nothing to kill. */
async function ready(program: ReturnType<typeof start>): Promise<void> {
  const reader = program.stdout.getReader()
  const { value } = await reader.read()
  expect(new TextDecoder().decode(value)).toContain('READY')
  reader.releaseLock()
}

test('killed at thirty moments: nothing is lost, nothing is there twice', async () => {
  const first = start(branch(0))
  await ready(first)
  const began = performance.now()
  await first.exited
  const usual = performance.now() - began
  let state = 7
  const random = () => (state = (state * 48_271) % 2_147_483_647) / 2_147_483_647
  let cutOff = 0
  await Promise.all([0, 1, 2].map(async (lane) => {
    for (let n = 1 + lane; n <= RUNS; n += 3) {
      const folder = branch(n)
      const killed = start(folder)
      await ready(killed)
      await Bun.sleep(random() * usual * 1.2)
      killed.kill('SIGKILL')
      if ((await killed.exited) !== 0) cutOff++
      expect((await answerOf(start(folder))).refusal).toContain('GPL-3.0-only')
    }
  }))
  // most of them died in the middle, or this shows nothing
  expect(cutOff).toBeGreaterThan(RUNS / 2)
  const rows = await x.rows()
  expect(rows.map((row) => row.branch).toSorted()).toEqual(Array.from({ length: RUNS + 1 }, (_, n) => `work-${n}`).toSorted())
  for (const row of rows) {
    expect(row).toMatchObject({ outcome: 'rewrite', state: 'checked' })
    if (row.branch !== 'work-0') expect(row.hits[0].lines).toHaveLength(2)
  }
})

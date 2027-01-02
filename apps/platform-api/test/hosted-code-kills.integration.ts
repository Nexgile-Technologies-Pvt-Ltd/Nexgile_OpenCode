/**
 * WIS-1 with the real program: three copies of platform-api (`main()`, the worker role) build the code indexes of one organisation while pushes come, and one after the
 * other is killed (SIGKILL) at a random place of the work: while it starts a machine, asks it, takes the file from it, puts it into the storage, or writes the row. Some
 * are held (SIGSTOP) until another one has taken their work over, and go on then. Afterwards nothing is lost and nothing was done twice.
 *
 * The clock runs 15 times as fast (helpers/fast-clock.ts), so that the claim of a killed program ends after four seconds. HOSTED_CODE_KILLS: how often one is
 * killed. 8 take a minute and a half; WIS-1 was closed after runs with 30, which take four.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HOSTED_CODE_FLAG } from '../src/code-index/hosted/env.ts'
import { openKey } from '../src/code-index/hosted/keys.ts'
import { hostedPush } from '../src/code-index/hosted/pushes.ts'
import { openSegment, segmentAt, segmentsOf } from '../src/code-index/hosted/seal.ts'
import { readFiles } from '../src/code-index/hosted/store.ts'
import { RunnerCallError } from '../src/modules/runners/call-runner.ts'
import { createFsStore } from '../src/modules/storage/local-stores.ts'
import type { Asked, Said } from './fixtures/hosted-code-process.ts'
import { fastClock } from './helpers/fast-clock.ts'
import { hostedCodeWorld, type HostedCodeWorld } from './helpers/hosted-code-world.ts'
import { APP_DIR, baseEnv, spawnPlatform, type PlatformProcess } from './helpers/process.ts'

// node starts and builds an index in most of these tests: five seconds do not last on a busy machine
setDefaultTimeout(60_000)

const KILLS = Number(process.env.HOSTED_CODE_KILLS ?? 8)
const REPOSITORIES = 6
const PROGRAMS = 3
const RATE = 15
const BUCKET = 'objects'

let h: HostedCodeWorld
let storage: string
let ticking: ReturnType<typeof setInterval>
let machines: ReturnType<typeof Bun.serve>
const from = Date.now()
const now = fastClock({ from, rate: RATE })
const programs = new Map<string, PlatformProcess>()
let stops = false
/** What is to happen to the program that asks the machines next, but `calls`. */
let aim: { calls: number; hit: (name: string, asked: Asked) => void } | null = null

beforeAll(async () => {
  storage = mkdtempSync(join(tmpdir(), 'hosted-code-kills-'))
  h = await hostedCodeWorld('hck', { store: createFsStore(storage, { baseUrl: 'http://127.0.0.1:4100', now }) })
  h.w.clock.now = now()
  ticking = setInterval(() => (h.w.clock.now = now()), 20)
  h.code.steps = ['indexing']
  await h.w.t.admin`
    insert into feature_flags (key, rules, updated_at, updated_by) values (${HOSTED_CODE_FLAG}, ${{ enabled: true, percent: 100 }}::jsonb, now(), 'ops@nexgile.test')
    on conflict (key) do update set rules = excluded.rules`
  // Each file that is stored, whoever stored it and whatever became of that program
  await h.w.t.admin`create table hosted_code_stored (repository_id uuid not null, kind text not null, commit_sha text not null, at timestamptz not null default clock_timestamp())`
  await h.w.t.admin.unsafe(`
    create function hosted_code_note() returns trigger language plpgsql security definer set search_path = public as $$
      begin insert into hosted_code_stored (repository_id, kind, commit_sha) values (new.repository_id, new.kind, new.commit_sha); return null; end $$;
    create trigger hosted_code_note after insert or update of object_id on hosted_code_files for each row when (new.object_id is not null) execute function hosted_code_note()`)
  machines = Bun.serve({ hostname: '127.0.0.1', port: 0, idleTimeout: 60, fetch: async (req) => Response.json(await answer((await req.json()) as Asked)) })
}, 60_000)

afterAll(async () => {
  stops = true
  for (const p of programs.values()) p.kill('SIGKILL')
  clearInterval(ticking)
  await machines?.stop(true)
  await h?.close()
  if (storage) rmSync(storage, { recursive: true, force: true })
}, 60_000)

async function answer(asked: Asked): Promise<Said> {
  if (aim && aim.calls-- <= 0) {
    const { hit } = aim
    aim = null
    hit(asked.name, asked)
  }
  // As far away as a machine is
  await Bun.sleep(Math.random() * 30)
  try {
    if (asked.of === 'machine') return { value: await h.code.callRunner(asked.target as never, asked.channel, asked.args, {} as never) }
    return { value: await (h.fake as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>)[asked.method]?.(...asked.args) }
  } catch (error) {
    return { error: { message: error instanceof Error ? error.message : 'error', ...(error instanceof RunnerCallError ? { reason: error.reason, detail: error.detail } : {}) } }
  }
}

function begin(name: string): void {
  const p = spawnPlatform([process.execPath, 'test/fixtures/hosted-code-process.ts'], {
    cwd: APP_DIR,
    env: baseEnv({
      NEXGILE_ENV: 'test', NEXGILE_TEST_FAKE_DB: '0', DATABASE_URL: h.w.t.url, DATABASE_POOL_MAX: '8', PLATFORM_ROLE: 'worker', RUNNER_PROVIDER: 'fake',
      OBJECT_STORAGE_DRIVER: 'fs', OBJECT_STORAGE_FS_DIR: storage, NEXGILE_TEST_NAME: name, NEXGILE_TEST_CLOCK: `${from}:${RATE}`, NEXGILE_TEST_MACHINES: machines.url.href,
    }),
  })
  programs.set(name, p)
  // A service that was killed is started again, as a cluster does it
  void p.exited.then(() => {
    if (!stops) begin(name)
  })
}

const next = (hit: (name: string, asked: Asked) => void): Promise<void> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`nobody asked a machine for a minute: ${said().slice(-1_500)}`)), 60_000)
    aim = {
      calls: Math.floor(Math.random() * 10),
      hit: (name, asked) => {
        clearTimeout(timer)
        hit(name, asked)
        resolve()
      },
    }
  })
const said = () => [...programs.values()].flatMap((p) => p.lines.filter((l) => /"level":"(warn|error|fatal)"/.test(l))).join('\n')

const wordOf = (repository: number, push: number) => `priceOf${'abcdef'[repository]}${push}`
const rows = async () => [...((await h.w.t.admin`select repository_id, state, doing, step, ask, due_at, wanted_commit, upload_id, error from hosted_code_indexes`) as Array<Record<string, any>>)]

test(`${KILLS} times a program is killed: nothing is lost, and nothing is done twice`, async () => {
  const orgId = h.ctx.orgA.id
  const repositories = await Promise.all(Array.from({ length: REPOSITORIES }, async (_, n) => ({ n, id: (await h.repository(orgId)).id, pushes: 0, commit: '', graph: Buffer.alloc(0) })))
  /** A push: what the machine finds from now on, and a moment later the message of the Git host. */
  const push = async (r: (typeof repositories)[number]) => {
    const word = wordOf(r.n, ++r.pushes)
    if (r.commit) h.code.known.add(r.commit)
    const before = r.commit
    // More than one part of an upload, and several pieces of 4 MB
    r.graph = randomBytes(9 * 1024 * 1024 + Math.floor(Math.random() * 1024))
    r.commit = await h.code.push(r.id, { 'src/price.ts': `export function ${word}(net: number) { return net * 1.${r.pushes} }\n`, 'src/shop.ts': `import { ${word} } from './price'\nexport const total = (net: number) => ${word}(net)\n` }, undefined, r.graph)
    await Bun.sleep(Math.random() * 200)
    if (before) {
      await hostedPush(h.env, {
        provider: 'github', orgId, repositoryId: r.id, event: 'push', action: null, deliveryId: `d-${r.commit}`, payload: {},
        push: { branch: 'main', tag: null, change: 'updated', forced: false, before, after: r.commit, files: [], complete: true, defaultBranch: 'main' },
      } as never)
    }
  }
  for (const r of repositories) await push(r)
  await h.sweep()
  for (let i = 0; i < PROGRAMS; i++) begin(`program-${i}`)

  let pushes = true
  const pushing = (async () => {
    while (pushes) {
      await push(repositories[Math.floor(Math.random() * REPOSITORIES)]!)
      await Bun.sleep(500 + Math.random() * 1_500)
    }
  })()
  const places: Record<string, number> = {}
  const started = performance.now()
  for (let kills = 1; kills <= KILLS; kills++) {
    await next((name, asked) => {
      const at = asked.of === 'provider' ? asked.method : asked.channel.split(':')[1]!
      places[at] = (places[at] ?? 0) + 1
      const p = programs.get(name)!
      setTimeout(() => p.kill('SIGKILL'), Math.random() * 120)
    })
    if (process.env.HOSTED_CODE_TELL) console.log(`kill ${kills} after ${Math.round(performance.now() - started)} ms`)
    if (kills % 6 !== 0) continue
    // One that is only held, for longer than its claim, and then goes on as if nothing had been
    await next((name) => {
      const p = programs.get(name)!
      p.kill('SIGSTOP')
      setTimeout(() => p.kill('SIGCONT'), 6_000)
    })
  }
  pushes = false
  await pushing
  const tookMs = performance.now() - started

  const deadline = performance.now() + 120_000
  for (let open = await rows(); open.some((r) => r.ask !== null || r.due_at !== null || r.state !== 'ready'); open = await rows()) {
    if (performance.now() > deadline) throw new Error(`still at work: ${JSON.stringify(open)}\n${said().slice(-3_000)}`)
    await Bun.sleep(250)
  }
  const settledMs = performance.now() - started - tookMs
  // The jobs that delete the bytes of the files of before
  for (const until = performance.now() + 60_000; performance.now() < until; await Bun.sleep(250)) {
    if (((await h.w.t.admin`select count(*)::int as n from objects where class = 'code_index' and state <> 'ready'`) as Array<{ n: number }>)[0]!.n === 0) break
  }

  // Nothing is lost: each repository has the files of its last push, whole
  for (const r of repositories) {
    expect((await h.files(r.id)).map((f) => [f.kind, f.commit_sha, f.object_state])).toEqual([['graph', r.commit, 'ready'], ['index', r.commit, 'ready']])
    const graph = await h.w.t.db.withOrg(orgId, async (tx) => {
      const [file] = await readFiles(tx, [r.id], 'graph')
      const sealed = Buffer.from(await new Response(await h.env.objects.read(orgId, file!.objectId)).arrayBuffer())
      const key = await openKey(h.env.keys, tx, file!)
      return Buffer.concat(Array.from({ length: segmentsOf(file!.bytes) }, (_, i) => {
        const at = segmentAt(file!.bytes, i)
        return openSegment(key, file!.bytes, i, sealed.subarray(at.from, at.from + at.length))
      }))
    })
    expect(graph.equals(r.graph)).toBe(true)
  }
  const who = { orgId, userId: null, mayOpen: true as const }
  for (const r of repositories) {
    const answer = await h.deps.hostedCode.words(who, { query: wordOf(r.n, r.pushes), waitMs: 20_000 })
    expect(answer.hits.map((hit) => hit.repositoryId)).toContain(r.id)
  }
  // Nothing was done twice: no commit was stored a second time, by whomever
  const stored = [...((await h.w.t.admin`select repository_id, kind, commit_sha, count(*)::int as n from hosted_code_stored group by 1, 2, 3`) as Array<{ repository_id: string; kind: string; commit_sha: string; n: number }>)]
  expect(stored.filter((s) => s.n > 1)).toEqual([])
  // Nothing is left in the storage: two files for each repository, and no part of an upload that nobody ends
  const kept = readdirSync(join(storage, BUCKET), { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && !e.name.startsWith('.tmp-'))
  expect(kept).toHaveLength(2 * REPOSITORIES)
  const uploads = existsSync(join(storage, '.multipart')) ? readdirSync(join(storage, '.multipart')) : []
  const withParts = uploads.filter((id) => readdirSync(join(storage, '.multipart', id)).some((name) => /^\d+$/.test(name)))
  expect(withParts).toEqual([])
  expect((await rows()).map((r) => r.upload_id)).toEqual(Array(REPOSITORIES).fill(null))

  // The others can be done with all the work before one that was started again listens for the signal to end
  for (const p of programs.values()) await p.waitFor((e) => e.event === 'listening' && e.listener === 'internal', 60_000)
  stops = true
  for (const p of programs.values()) p.kill('SIGTERM')
  expect(await Promise.all([...programs.values()].map((p) => p.exited))).toEqual(Array(PROGRAMS).fill(0))
  console.log(`[hosted-code-kills] ${KILLS} kills in ${Math.round(tookMs / 1000)} s (and ${Math.round(settledMs / 1000)} s until all was done) while asking ${JSON.stringify(places)}; ${repositories.reduce((n, r) => n + r.pushes, 0)} pushes, ${stored.length} files stored, ${uploads.length} uploads begun and never used`)
}, 600_000)

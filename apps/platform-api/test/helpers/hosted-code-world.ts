/**
 * The world of the tests of the code index on the platform (WIS-1): PostgreSQL, the runner services with the fake provider, a storage in memory, and machines that
 * answer `codebaseIndex:pack` and `codebaseIndex:packRead` as the runner does (`services/code-index/code-packs.ts`), with real files of the repositories that a test
 * makes up (`code.push`). `pass()` is one look of the worker, two seconds after the last one. The clock is the world's, so nothing waits.
 */
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import { CodebaseIndex, INDEX_FORMAT_VERSION, indexCacheFileName } from '@nexgile/shared/codebase-index'
import { writePortableIndex } from '@nexgile/shared/codebase-index/portable'
import type { CodePackAnswer, CodePackKind, CodePackPiece, CodePackReadRequest, CodePackRequest } from '@nexgile/shared/protocol'
import { createAuditSink } from '../../src/audit/sink.ts'
import { advanceIndexes } from '../../src/code-index/hosted/build.ts'
import { HOSTED_CODE_FLAG, hostedCodeEnvOf, type HostedCodeEnv } from '../../src/code-index/hosted/env.ts'
import { createHostedCodeSearch, type HostedCodeSearch } from '../../src/code-index/hosted/search/index.ts'
import { sweepIndexes, type Swept } from '../../src/code-index/hosted/sweep.ts'
import { testConfig, type PlatformConfig } from '../../src/config.ts'
import { FlagService } from '../../src/flags/flags.ts'
import { FLAGS } from '../../src/flags/registry.ts'
import { dbFlagSource } from '../../src/flags/store.ts'
import type { AppDeps } from '../../src/http/deps.ts'
import { RunnerCallError, type RunnerCallDeps } from '../../src/modules/runners/call-runner.ts'
import { createRunnerServices, type RunnerServices } from '../../src/modules/runners/index.ts'
import { FakeRunnerProvider } from '../../src/modules/runners/providers/fake.ts'
import { createMemoryStore } from '../../src/modules/storage/local-stores.ts'
import type { ObjectStore } from '../../src/modules/storage/object-store.ts'
import { createObjectsService } from '../../src/modules/storage/objects-service.ts'
import { createCapturingLogger } from '../../src/observability/logger.ts'
import { createHttpMetrics } from '../../src/observability/metrics.ts'
import { createJobQueue } from '@nexgile/db'
import { ask, build, pack } from '../../../../packages/code-graph/src/__tests__/helpers.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type TwoOrgContext } from './two-orgs.ts'

interface Pushed {
  commit: string
  files: number
  index: Buffer
  graph: Buffer | null
}
export interface AskedOfMachine {
  workspaceId: string
  kind: 'pack' | 'packRead'
  request: CodePackRequest & CodePackReadRequest
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
export const away = () => new RunnerCallError('timeout', 'the runner did not answer')

/** The machines: what the runner in them would say. */
export class CodeMachines {
  readonly asked: AskedOfMachine[] = []
  private readonly pushed = new Map<string, Pushed>()
  /** What a machine is making or has made, until it is started again (`restart`). */
  private readonly packs = new Map<string, { ask: string; asked: number; answer: CodePackAnswer | null; bytes: Buffer | null }>()
  /** What it says before a file is there, one word for each time it is asked. */
  steps: ReadonlyArray<'cloning' | 'indexing' | 'writing'> = ['cloning', 'indexing', 'writing']
  /** Said instead of the real answer; null: the real one. */
  says: (call: AskedOfMachine) => CodePackAnswer | CodePackPiece | Error | null = () => null
  constructor(private readonly runs: (workspaceId: string) => Promise<string | null>) {}

  /** What a build would find: a commit with these files. */
  async push(repositoryId: string, files: Record<string, string>, commit = sha256(crypto.getRandomValues(new Uint8Array(20))).slice(0, 40), graph: Buffer | null = Buffer.from(`graph of ${commit}`)): Promise<string> {
    this.pushed.set(repositoryId, { commit, files: Object.keys(files).length, index: await indexOf(files, commit), graph })
    return commit
  }
  /** The same commit with an index that was made elsewhere (test/load). */
  replaceIndex(repositoryId: string, index: Buffer, files: number): void {
    this.pushed.set(repositoryId, { ...this.pushed.get(repositoryId)!, index, files })
  }
  empty(repositoryId: string): void {
    this.pushed.delete(repositoryId)
  }
  restart(): void {
    this.packs.clear()
  }

  readonly callRunner: RunnerCallDeps['callRunner'] = (async (target: { workspaceId: string }, channel: string, args: readonly unknown[]) => {
    if (channel === 'workspaces:get') {
      const notRunning = await this.runs(target.workspaceId)
      if (notRunning) throw new RunnerCallError('workspace_unavailable', 'The workspace is not running', notRunning)
      return [{ id: `on-${target.workspaceId}`, rootPath: '/workspace' }]
    }
    const call: AskedOfMachine = { workspaceId: target.workspaceId, kind: channel === 'codebaseIndex:pack' ? 'pack' : 'packRead', request: args[1] as AskedOfMachine['request'] }
    this.asked.push(call)
    const notRunning = await this.runs(target.workspaceId)
    if (notRunning) throw new RunnerCallError('workspace_unavailable', 'The workspace is not running', notRunning)
    const said = this.says(call)
    if (said instanceof Error) throw said
    if (said) return said
    return call.kind === 'pack' ? this.pack(call) : this.read(call)
  }) as RunnerCallDeps['callRunner']

  private pack({ workspaceId, request }: AskedOfMachine): CodePackAnswer {
    const id = `${workspaceId}:${request.repositoryId}:${request.kind}`
    let pack = this.packs.get(id)
    if (pack?.ask !== request.ask) this.packs.set(id, (pack = { ask: request.ask, asked: 0, answer: null, bytes: null }))
    if (pack.answer) return pack.answer
    const step = this.steps[pack.asked++]
    if (step && !(request.kind === 'graph' && step === 'cloning')) return { state: 'making', step }
    const pushed = this.pushed.get(request.repositoryId)
    if (!pushed) return (pack.answer = { state: 'failed', code: 'empty' })
    if (request.commit && request.commit !== pushed.commit && request.kind === 'index' && !this.known.has(request.commit)) return (pack.answer = { state: 'failed', code: 'commit_not_found' })
    const bytes = request.kind === 'index' ? pushed.index : pushed.graph
    if (!bytes) return (pack.answer = { state: 'failed', code: 'not_available' })
    pack.bytes = bytes
    return (pack.answer = { state: 'ready', commit: pushed.commit, bytes: bytes.length, sha256: sha256(bytes), files: pushed.files, filesTotal: pushed.files, version: request.kind === 'index' ? INDEX_FORMAT_VERSION : 1 })
  }
  /** Commits of the default branch that are older than the newest one. */
  readonly known = new Set<string>()

  private read({ workspaceId, request: { repositoryId, kind, sha256: wanted, from, length } }: AskedOfMachine): CodePackPiece {
    const pack = this.packs.get(`${workspaceId}:${repositoryId}:${kind}`)
    if (!pack?.bytes || pack.answer?.state !== 'ready' || pack.answer.sha256 !== wanted) return { data: null }
    return { data: pack.bytes.subarray(from, from + length).toString('base64') }
  }
  of(kind: AskedOfMachine['kind']): AskedOfMachine[] {
    return this.asked.filter((a) => a.kind === kind)
  }
}

/** The files of a made-up repository on the disk, for as long as `work` runs. */
async function inFolder<T>(files: Record<string, string>, work: (root: string, dir: string) => Promise<T> | T): Promise<T> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'hosted-code-')))
  try {
    const root = join(dir, 'repo')
    for (const [path, text] of Object.entries({ 'README.md': '# made up\n', ...files })) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), text)
    }
    return await work(root, dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** What the index in a workspace says about these files. */
export const inWorkspace = <T>(files: Record<string, string>, work: (index: CodebaseIndex) => Promise<T> | T): Promise<T> =>
  inFolder(files, async (root) => {
    const index = new CodebaseIndex(root, { cacheDir: null, watch: false, tracked: true })
    await index.ensureReady()
    try {
      return await work(index)
    } finally {
      index.dispose()
    }
  })

/** The graph of these files as a machine sends it, and what the graph in a workspace answers to each question about uses. */
export const graphOf = (files: Record<string, string>, questions: Array<Record<string, unknown>> = []): Promise<{ graph: Buffer; answers: unknown[] }> =>
  inFolder(files, async (root, dir) => {
    const store = join(dir, 'store')
    const { last } = build({ root, store })
    if (last.type !== 'done') throw new Error(JSON.stringify(last))
    return { graph: zstdCompressSync(pack(store)), answers: (await ask(store, root, questions.map((q) => ['uses', q]))).map((text) => JSON.parse(text) as unknown) }
  })

export const indexOf = (files: Record<string, string>, commit: string): Promise<Buffer> =>
  inFolder(files, async (root, dir) => {
    const index = new CodebaseIndex(root, { cacheDir: join(dir, 'cache'), watch: false, tracked: true })
    await index.ensureReady()
    await index.save()
    index.dispose()
    const out = join(dir, 'made.nxindex')
    await writePortableIndex({ copy: join(dir, 'cache', indexCacheFileName(root)), root, out, commit })
    return readFileSync(out)
  })

export interface HostedCodeWorld {
  w: OrgsWorld
  ctx: TwoOrgContext
  env: HostedCodeEnv
  deps: AppDeps
  fake: FakeRunnerProvider
  runners: RunnerServices
  code: CodeMachines
  store: ObjectStore
  logs: ReturnType<typeof createCapturingLogger>
  /** Who has the switch on; null: everybody. */
  isOn: { orgs: ReadonlySet<string> | null }
  worker(changes?: Partial<HostedCodeEnv>): HostedCodeEnv
  /** Another copy of the service, with a disk of its own; `deps.hostedCode` is the first one. */
  copy(changes?: Partial<AppDeps>, codeIndex?: Partial<PlatformConfig['codeIndex']>): HostedCodeSearch
  /** One look of the worker, and of what follows the machines. */
  pass(env?: HostedCodeEnv): Promise<void>
  passes(n: number, env?: HostedCodeEnv): Promise<void>
  /** Looks until nothing is due before `ms` from now, at most `max` times. */
  settle(o?: { ms?: number; max?: number }): Promise<void>
  sweep(everybody?: boolean): Promise<Swept>
  repository(orgId: string, opts?: { name?: string; isPublic?: true }): Promise<{ id: string; fullName: string }>
  removeRepository(id: string): Promise<void>
  row(repositoryId: string): Promise<Record<string, any> | undefined>
  files(repositoryId: string): Promise<Array<Record<string, any>>>
  /** Bytes of this class that the storage still has a row for. */
  objects(orgId: string): Promise<number>
  close(): Promise<void>
}

export async function hostedCodeWorld(tag: string, o: { runners?: Partial<PlatformConfig['runners']>; config?: Partial<PlatformConfig>; store?: ObjectStore } = {}): Promise<HostedCodeWorld> {
  const w = await orgsWorld()
  const ctx = await twoOrgs(w, tag)
  const base = testConfig()
  const config: PlatformConfig = { ...base, ...o.config, runners: { ...base.runners, startTimeoutSeconds: 60, maxRunning: 1_000, maxRunningRunners: 1_000, maxWorkspaces: 1_000, ...o.runners } }
  const logs = createCapturingLogger({ env: 'test', version: 'test' })
  const fake = new FakeRunnerProvider()
  const auditSink = createAuditSink({ db: w.t.db, env: 'test' })
  const metrics = createHttpMetrics()
  const runners = createRunnerServices({ config, db: w.t.db, logger: logs.logger, metrics, auditSink, keys: w.deps.keys, now: () => w.clock.now, provider: fake, machines: w.deps.ownMachines.runners, inProcess: false, quota: w.deps.usage.runnerQuota })
  const code = new CodeMachines(async (id) => {
    const [ws] = (await w.t.admin`select state, desired_state from workspaces where id = ${id}`) as Array<{ state: string; desired_state: string }>
    return ws?.state === 'running' && ws.desired_state === 'running' ? null : 'not_running'
  })
  const isOn: HostedCodeWorld['isOn'] = { orgs: null }
  const flags = new FlagService({
    env: 'test', source: dbFlagSource(w.t.db), logger: logs.logger, now: () => w.clock.now, definitions: FLAGS.map((flag) => (flag.key === HOSTED_CODE_FLAG ? { ...flag, defaultOn: true } : flag)),
  })
  const store = o.store ?? createMemoryStore({ baseUrl: 'http://127.0.0.1:4100', now: () => w.clock.now })
  const objects = createObjectsService({ db: w.t.db, store, env: 'test', queue: createJobQueue(w.t.db), auditSink, now: () => w.clock.now, log: logs.logger })
  const runnerCalls = { callRunner: code.callRunner, subscribeRunner: () => { throw new Error('nobody listens to this machine') }, openConnections: () => 0, close: async () => {} } as unknown as AppDeps['runnerCalls']
  const deps = { ...w.deps, runners, runnerCalls, flags, objects, objectStore: store, auditSink, logger: logs.logger, metrics } as unknown as AppDeps
  const worker: HostedCodeWorld['worker'] = (changes = {}) => {
    const env = hostedCodeEnvOf({ ...deps, quotas: deps.usage.quotas })
    return { ...env, flagOn: (orgId) => env.flagOn(orgId) && (isOn.orgs === null || isOn.orgs.has(orgId)), momentMs: 0, ...changes }
  }
  const env = worker()
  let n = 0
  const disks: string[] = []
  const copies: HostedCodeSearch[] = []
  const copy: HostedCodeWorld['copy'] = (changes = {}, codeIndex = {}) => {
    const dir = mkdtempSync(join(tmpdir(), 'hosted-code-disk-'))
    disks.push(dir)
    const made = createHostedCodeSearch({ ...deps, config: { ...config, codeIndex: { ...config.codeIndex, dir, ...codeIndex } }, ...changes }, { threads: 2 })
    copies.push(made)
    return made
  }
  deps.hostedCode = copy()

  const pass: HostedCodeWorld['pass'] = async (by = env) => {
    w.clock.now += 2_000
    await advanceIndexes(by)
    await runners.reconciler!.pass()
  }
  return {
    w, ctx, env, deps, fake, runners, code, store, logs, isOn, worker, copy, pass,
    async passes(times, by) {
      for (let i = 0; i < times; i++) await pass(by)
    },
    async settle({ ms = 0, max = 60 } = {}) {
      for (let i = 0; i < max; i++) {
        const rows = await w.t.admin`select 1 from hosted_code_indexes where ask is not null or due_at <= ${new Date(w.clock.now + ms)} limit 1`
        if (rows.length === 0) return
        await pass()
      }
      const rows = await w.t.admin`select repository_id, state, doing, step, ask, due_at, error, workspace_id from hosted_code_indexes where ask is not null or due_at <= ${new Date(w.clock.now + ms)}`
      throw new Error(`still at work after ${max} looks: ${JSON.stringify(rows)}; ${JSON.stringify(logs.entries().filter((r) => r.level !== 'debug' && r.level !== 'info').slice(-3))}`)
    },
    sweep: (everybody = false) => sweepIndexes(env, everybody),
    async repository(orgId, opts = {}) {
      const k = ++n
      const [installation, id] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      const now = new Date(w.clock.now)
      const fullName = opts.name ?? `acct-${tag}-${k}/repo-${k}`
      await w.t.admin`
        insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
        values (${installation}, ${orgId}, 'github', ${`hci-${tag}-${k}`}, ${`acct-${tag}-${k}`}, 'organization', 'selected', ${now}, ${now})`
      await w.t.admin`
        insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
        values (${id}, ${orgId}, ${installation}, 'github', ${`hci-${tag}-${k}`}, ${fullName}, 'main', ${!opts.isPublic}, ${`https://github.com/${fullName}`}, ${`https://github.com/${fullName}.git`}, ${now})`
      return { id, fullName }
    },
    async removeRepository(id) {
      await w.t.admin`update repositories set removed_at = ${new Date(w.clock.now)} where id = ${id}`
    },
    row: async (repositoryId) => ((await w.t.admin`select * from hosted_code_indexes where repository_id = ${repositoryId}`) as Array<Record<string, any>>)[0],
    files: async (repositoryId) => [...((await w.t.admin`select f.*, o.state as object_state from hosted_code_files f left join objects o on o.id = f.object_id where f.repository_id = ${repositoryId} order by f.kind`) as Array<Record<string, any>>)],
    objects: async (orgId) => ((await w.t.admin`select count(*)::int as n from objects where org_id = ${orgId} and class = 'code_index' and state = 'ready'`) as Array<{ n: number }>)[0]!.n,
    async close() {
      for (const made of copies) await made.close()
      for (const dir of disks) rmSync(dir, { recursive: true, force: true })
      await runners.close()
      fake.close()
      await w.close()
    },
  }
}

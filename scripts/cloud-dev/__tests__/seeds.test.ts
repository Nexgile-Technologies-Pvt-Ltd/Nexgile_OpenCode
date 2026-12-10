/**
 * OPS-01 step 8: the seeds of the local cloud stack. Dependency order, `ready` skips, the marker
 * (once per data folder and version, run again after a version bump), the two phases (the
 * `backing` seeds before the host services, the others after), and the `runner-fake-llm` seed
 * against a mock runner that records the RPC calls (no services needed).
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deserializeEnvelope, serializeEnvelope } from '@nexgile/server-core/transport'
import { apiSetupMethodToConnectionSetup } from '@nexgile/app-ui/renderer/hooks/useOnboarding.ts'
import { checkSeedPhases, readMarker, runSeeds, seedOrder, seedPhase } from '../seeds.ts'
import { DEV_SERVICE_IDS } from '../services.ts'
import { RESERVED_SEED_NAMES, SEEDS, type DevSeed, type SeedContext } from '../../../infra/dev/seed/index.ts'
import { FAKE_LLM_KEY, runnerFakeLlm } from '../../../infra/dev/seed/runner-fake-llm.ts'

const temps: string[] = []
afterEach(() => { for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true }) })
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cloud-dev-seeds-'))
  temps.push(dir)
  return dir
}

function context(dataDir: string, extra: Partial<SeedContext> = {}): SeedContext & { lines: string[] } {
  const lines: string[] = []
  return {
    databaseUrl: 'postgres://nexgile:nexgile-dev@127.0.0.1:5442/nexgile',
    apiUrl: 'http://127.0.0.1:4100',
    runnerUrl: 'ws://127.0.0.1:9100',
    runnerToken: 't'.repeat(48),
    dataDir,
    repoRoot: dataDir,
    env: {},
    llm: 'fake',
    github: 'fake',
    log: (msg: string) => lines.push(msg),
    lines,
    ...extra,
  }
}

/** A seed that records its runs in `calls`. */
function seed(name: string, opts: Partial<DevSeed> & { calls?: string[]; fail?: string; skip?: string } = {}): DevSeed {
  return {
    name,
    version: opts.version ?? 1,
    dependsOn: opts.dependsOn,
    services: opts.services,
    phase: opts.phase,
    async ready() { return opts.skip ? { skip: opts.skip } : true },
    async run(ctx) {
      opts.calls?.push(name)
      ctx.log('working')
      if (opts.fail) throw new Error(opts.fail)
    },
  }
}

const allReady = async () => true

describe('order', () => {
  it('runs a seed after the seeds it depends on, registry order among equals', () => {
    const order = seedOrder([seed('c', { dependsOn: ['b'] }), seed('a'), seed('b', { dependsOn: ['a'] }), seed('d')])
    expect(order.map(s => s.name)).toEqual(['a', 'b', 'c', 'd'])
  })

  it('refuses duplicate names, unknown dependencies and cycles', () => {
    expect(() => seedOrder([seed('a'), seed('a')])).toThrow('two seeds have the same name')
    expect(() => seedOrder([seed('a', { dependsOn: ['x'] })])).toThrow('seed a depends on unknown seed x')
    expect(() => seedOrder([seed('a', { dependsOn: ['b'] }), seed('b', { dependsOn: ['a'] })])).toThrow('seed dependency cycle: a -> b -> a')
  })
})

describe('runSeeds', () => {
  it('runs each seed once per data folder and version, and again after a version bump', async () => {
    const dir = tempDir()
    const marker = join(dir, 'seeded.json')
    const calls: string[] = []
    const ctx = context(dir)
    const first = await runSeeds([seed('a', { calls }), seed('b', { calls, dependsOn: ['a'] })], ctx, { markerFile: marker, serviceReady: allReady, now: () => new Date('2026-11-29T00:00:00Z') })
    expect(first).toEqual([{ name: 'a', status: 'ran', detail: 'v1' }, { name: 'b', status: 'ran', detail: 'v1' }])
    expect(readMarker(marker)).toEqual({ a: { version: 1, at: '2026-11-29T00:00:00.000Z' }, b: { version: 1, at: '2026-11-29T00:00:00.000Z' } })
    expect(ctx.lines).toEqual(['[seed a] working', '[seed b] working'])

    const second = await runSeeds([seed('a', { calls }), seed('b', { calls, dependsOn: ['a'] })], ctx, { markerFile: marker, serviceReady: allReady })
    expect(second.map(r => r.status)).toEqual(['done', 'done'])
    expect(calls).toEqual(['a', 'b'])

    const bumped = await runSeeds([seed('a', { calls, version: 2 }), seed('b', { calls, dependsOn: ['a'] })], ctx, { markerFile: marker, serviceReady: allReady })
    expect(bumped).toEqual([{ name: 'a', status: 'ran', detail: 'v2' }, { name: 'b', status: 'done', detail: 'v1' }])
    expect(readMarker(marker).a?.version).toBe(2)
  })

  it('runs a seed again when the marker says it ran but its present check finds its data gone (or cannot tell)', async () => {
    const dir = tempDir()
    const marker = join(dir, 'seeded.json')
    const calls: string[] = []
    let present: boolean | 'throws' = true
    const checked = (): DevSeed => ({
      ...seed('buckets', { calls }),
      async present() {
        if (present === 'throws') throw new Error('connect ECONNREFUSED 127.0.0.1:9500')
        return present
      },
    })
    const ctx = context(dir)
    const opts = { markerFile: marker, serviceReady: allReady }
    expect(await runSeeds([checked(), seed('after', { calls, dependsOn: ['buckets'] })], ctx, opts)).toEqual([
      { name: 'buckets', status: 'ran', detail: 'v1' },
      { name: 'after', status: 'ran', detail: 'v1' },
    ])
    // Data still there: done, not run
    expect((await runSeeds([checked(), seed('after', { calls, dependsOn: ['buckets'] })], ctx, opts)).map(r => r.status)).toEqual(['done', 'done'])
    expect(calls).toEqual(['buckets', 'after'])

    // Removed outside cloud:reset (the marker stays): run again; the seed after it keeps its own marker
    present = false
    expect(await runSeeds([checked(), seed('after', { calls, dependsOn: ['buckets'] })], ctx, opts)).toEqual([
      { name: 'buckets', status: 'ran', detail: 'v1, its data was gone' },
      { name: 'after', status: 'done', detail: 'v1' },
    ])
    expect(calls).toEqual(['buckets', 'after', 'buckets'])
    expect(ctx.lines).toContain('[seed buckets] the data it made is gone (removed outside cloud:reset): running it again')

    // A check that cannot answer runs the seed, whose own error then says why
    present = 'throws'
    expect((await runSeeds([checked()], ctx, opts))[0]).toEqual({ name: 'buckets', status: 'ran', detail: 'v1, its data was gone' })
    expect(calls).toEqual(['buckets', 'after', 'buckets', 'buckets'])

    // Never asked when the marker does not say it ran (first start or a version bump)
    let asked = 0
    const counted: DevSeed = { ...seed('fresh', { calls, version: 1 }), async present() { asked++; return true } }
    await runSeeds([counted], ctx, opts)
    expect(asked).toBe(0)
    await runSeeds([counted], ctx, opts)
    expect(asked).toBe(1)
  })

  it('skips a seed whose code is not ready, with its reason, and the seeds that need it', async () => {
    const dir = tempDir()
    const marker = join(dir, 'seeded.json')
    const results = await runSeeds([
      seed('orgs-and-members', { skip: 'no organizations table yet (PLT-04)' }),
      seed('workspace', { dependsOn: ['orgs-and-members'] }),
      seed('other'),
    ], context(dir), { markerFile: marker, serviceReady: allReady })
    expect(results).toEqual([
      { name: 'orgs-and-members', status: 'skipped', detail: 'no organizations table yet (PLT-04)' },
      { name: 'workspace', status: 'skipped', detail: 'waits for seed orgs-and-members' },
      { name: 'other', status: 'ran', detail: 'v1' },
    ])
    expect(Object.keys(readMarker(marker))).toEqual(['other'])
  })

  it('skips a seed whose service is not running', async () => {
    const dir = tempDir()
    const asked: string[] = []
    const results = await runSeeds([seed('s', { services: ['fake-llm', 'runner'] })], context(dir), {
      markerFile: join(dir, 'seeded.json'),
      serviceReady: async (id) => { asked.push(id); return id !== 'runner' },
    })
    expect(results).toEqual([{ name: 's', status: 'skipped', detail: 'needs runner, which is not running' }])
    expect(asked).toEqual(['fake-llm', 'runner'])
  })

  it('records a failure without a marker, keeps going, and runs the seed again next time', async () => {
    const dir = tempDir()
    const marker = join(dir, 'seeded.json')
    const results = await runSeeds([seed('bad', { fail: 'boom' }), seed('after-bad', { dependsOn: ['bad'] }), seed('good')], context(dir), { markerFile: marker, serviceReady: allReady })
    expect(results).toEqual([
      { name: 'bad', status: 'failed', detail: 'boom' },
      { name: 'after-bad', status: 'skipped', detail: 'waits for seed bad' },
      { name: 'good', status: 'ran', detail: 'v1' },
    ])
    expect(readMarker(marker)).not.toHaveProperty('bad')
    const again = await runSeeds([seed('bad')], context(dir), { markerFile: marker, serviceReady: allReady })
    expect(again[0]?.status).toBe('ran')
  })

  it('treats a missing or unreadable marker as nothing seeded', () => {
    const dir = tempDir()
    expect(readMarker(join(dir, 'none.json'))).toEqual({})
    writeFileSync(join(dir, 'broken.json'), '{ not json')
    expect(readMarker(join(dir, 'broken.json'))).toEqual({})
  })
})

describe('phases', () => {
  const noServices = async () => false

  it('runs only the seeds of the phase asked for, in dependency order', async () => {
    const dir = tempDir()
    const marker = join(dir, 'seeded.json')
    const calls: string[] = []
    const seeds = [seed('svc', { calls }), seed('buckets', { calls, phase: 'backing' }), seed('svc-2', { calls, dependsOn: ['svc'] })]
    const backing = await runSeeds(seeds, context(dir), { markerFile: marker, serviceReady: noServices, phase: 'backing' })
    expect(backing).toEqual([{ name: 'buckets', status: 'ran', detail: 'v1' }])
    expect(calls).toEqual(['buckets'])
    const services = await runSeeds(seeds, context(dir), { markerFile: marker, serviceReady: allReady, phase: 'services' })
    expect(services).toEqual([{ name: 'svc', status: 'ran', detail: 'v1' }, { name: 'svc-2', status: 'ran', detail: 'v1' }])
    expect(calls).toEqual(['buckets', 'svc', 'svc-2'])
    expect(Object.keys(readMarker(marker)).sort()).toEqual(['buckets', 'svc', 'svc-2'])
    // Without a phase every seed runs, as before
    const all = await runSeeds(seeds, context(dir), { markerFile: marker, serviceReady: allReady })
    expect(all.map(r => `${r.name} ${r.status}`)).toEqual(['svc done', 'buckets done', 'svc-2 done'])
  })

  it('a services seed that depends on a backing seed runs once that seed has run, and waits when it did not', async () => {
    const dir = tempDir()
    const marker = join(dir, 'seeded.json')
    const seeds = [seed('buckets', { phase: 'backing' }), seed('uses-buckets', { dependsOn: ['buckets'] })]
    // The backing phase has not run on this data folder: the dependent waits
    const early = await runSeeds(seeds, context(dir), { markerFile: marker, serviceReady: allReady, phase: 'services' })
    expect(early).toEqual([{ name: 'uses-buckets', status: 'skipped', detail: 'waits for seed buckets' }])
    await runSeeds(seeds, context(dir), { markerFile: marker, serviceReady: noServices, phase: 'backing' })
    const later = await runSeeds(seeds, context(dir), { markerFile: marker, serviceReady: allReady, phase: 'services' })
    expect(later).toEqual([{ name: 'uses-buckets', status: 'ran', detail: 'v1' }])
  })

  it('a skipped or failed backing seed keeps its dependents waiting; a version bump runs it again before the services', async () => {
    const dir = tempDir()
    const marker = join(dir, 'seeded.json')
    const failed = await runSeeds([seed('buckets', { phase: 'backing', fail: 'CreateBucket nexgile-dev-objects failed: refused' })], context(dir), { markerFile: marker, serviceReady: noServices, phase: 'backing' })
    expect(failed).toEqual([{ name: 'buckets', status: 'failed', detail: 'CreateBucket nexgile-dev-objects failed: refused' }])
    const waiting = await runSeeds([seed('buckets', { phase: 'backing' }), seed('after', { dependsOn: ['buckets'] })], context(dir), { markerFile: marker, serviceReady: allReady, phase: 'services' })
    expect(waiting).toEqual([{ name: 'after', status: 'skipped', detail: 'waits for seed buckets' }])

    const skipped = await runSeeds([seed('buckets', { phase: 'backing', skip: 'OBJECT_STORAGE_DRIVER is local, not s3' })], context(dir), { markerFile: marker, serviceReady: noServices, phase: 'backing' })
    expect(skipped).toEqual([{ name: 'buckets', status: 'skipped', detail: 'OBJECT_STORAGE_DRIVER is local, not s3' }])

    await runSeeds([seed('buckets', { phase: 'backing' })], context(dir), { markerFile: marker, serviceReady: noServices, phase: 'backing' })
    const bumped = await runSeeds([seed('buckets', { phase: 'backing', version: 2 }), seed('after', { dependsOn: ['buckets'] })], context(dir), { markerFile: marker, serviceReady: allReady, phase: 'services' })
    // v1 on disk, v2 in the code: not done yet, so the services phase does not count it
    expect(bumped).toEqual([{ name: 'after', status: 'skipped', detail: 'waits for seed buckets' }])
    const again = await runSeeds([seed('buckets', { phase: 'backing', version: 2 })], context(dir), { markerFile: marker, serviceReady: noServices, phase: 'backing' })
    expect(again).toEqual([{ name: 'buckets', status: 'ran', detail: 'v2' }])
  })

  it('refuses a backing seed that needs a host service or a seed that runs after the host services', async () => {
    expect(() => checkSeedPhases([seed('b', { phase: 'backing', services: ['platform-api'] })])).toThrow('seed b runs before the host services, so it cannot need platform-api')
    expect(() => checkSeedPhases([seed('s'), seed('b', { phase: 'backing', dependsOn: ['s'] })])).toThrow('seed b runs before the host services, so it cannot depend on seed s, which runs after them')
    expect(() => checkSeedPhases([seed('b1', { phase: 'backing' }), seed('b2', { phase: 'backing', dependsOn: ['b1'] }), seed('s', { dependsOn: ['b2'] })])).not.toThrow()
    const dir = tempDir()
    await expect(runSeeds([seed('b', { phase: 'backing', services: ['runner'] })], context(dir), { markerFile: join(dir, 'seeded.json'), serviceReady: allReady })).rejects.toThrow('cannot need runner')
  })

  it('the bucket seed runs before the host services (platform-api stops at startup without its buckets)', () => {
    const buckets = SEEDS.find(s => s.name === 'object-storage-buckets')!
    expect(seedPhase(buckets)).toBe('backing')
    expect(buckets.services ?? []).toEqual([])
    expect(buckets.dependsOn ?? []).toEqual([])
    expect(() => checkSeedPhases(SEEDS)).not.toThrow()
    // So does the release site's bucket (DSK-04), which needs only the s3 container; every other seed runs after
    // the host services
    expect(SEEDS.filter(s => seedPhase(s) === 'backing').map(s => s.name)).toEqual(['object-storage-buckets', 'release-site', 'backup-bucket'])
    // and OPS-06's backup bucket
    expect(SEEDS.find(s => s.name === 'backup-bucket')!).toMatchObject({ phase: 'backing' })
    expect(SEEDS.find(s => s.name === 'backup-bucket')!.services ?? []).toEqual([])
    const site = SEEDS.find(s => s.name === 'release-site')!
    expect(site.services ?? []).toEqual([])
    expect(site.dependsOn ?? []).toEqual([])
  })
})

describe('development people (infra/dev/seed/users.json)', () => {
  const users = JSON.parse(readFileSync(join(import.meta.dir, '../../../infra/dev/seed/users.json'), 'utf8')) as Array<{ email: string; name: string }>

  it('lists the eight Acme and Globex people, all on the reserved .test domain', () => {
    expect(users.map(u => u.email)).toEqual([
      'owner@acme.test', 'admin@acme.test', 'editor@acme.test', 'member@acme.test', 'viewer@acme.test',
      'owner@globex.test', 'member@globex.test', 'viewer@globex.test',
    ])
    for (const u of users) {
      expect(Object.keys(u).sort()).toEqual(['email', 'name'])
      expect(u.email).toMatch(/^[a-z]+@[a-z]+\.test$/)
      expect(u.name.trim().length).toBeGreaterThan(0)
    }
  })
})

describe('registry', () => {
  it('has unique names, positive versions, known services and dependencies', () => {
    expect(new Set(SEEDS.map(s => s.name)).size).toBe(SEEDS.length)
    for (const s of SEEDS) {
      expect(Number.isInteger(s.version) && s.version > 0).toBe(true)
      for (const id of s.services ?? []) expect(DEV_SERVICE_IDS).toContain(id)
    }
    expect(() => seedOrder(SEEDS)).not.toThrow()
  })

  it('reserves the names later issues use; the seeds that landed use theirs', () => {
    expect([...RESERVED_SEED_NAMES]).toEqual(['orgs-and-members', 'github-installation', 'workspace', 'spec-project', 'spec-work-items', 'isolation-fixtures'])
    // orgs-and-members: PLT-04 (its test is apps/platform-api/test/seed-orgs-and-members.integration.ts);
    // github-installation: PLT-05 (apps/platform-api/test/seed-github-installation.integration.ts);
    // spec-project: SPC-01 (apps/platform-api/test/seed-spec-project.integration.ts);
    // spec-work-items: SPC-10 (apps/platform-api/test/seed-spec-work-items.integration.ts)
    expect(SEEDS.map(s => s.name)).toEqual(['github-fixtures', 'runner-fake-llm', 'object-storage-buckets', 'release-site', 'backup-bucket', 'orgs-and-members', 'github-installation', 'spec-project', 'spec-work-items', 'isolation-fixtures'])
    expect(SEEDS.find(s => s.name === 'github-fixtures')!.services).toEqual(['fake-github'])
    expect(SEEDS.find(s => s.name === 'github-installation')!).toMatchObject({ services: ['fake-github'], dependsOn: ['orgs-and-members', 'github-fixtures'] })
    // it runs after both seeds it needs
    const order = seedOrder(SEEDS).map(s => s.name)
    expect(order.indexOf('github-installation')).toBeGreaterThan(order.indexOf('orgs-and-members'))
    expect(order.indexOf('github-installation')).toBeGreaterThan(order.indexOf('github-fixtures'))
    // spec-project needs the people, and comes after github-installation so it can connect acme-dev/specs-demo
    expect(SEEDS.find(s => s.name === 'spec-project')!).toMatchObject({ dependsOn: ['orgs-and-members'] })
    expect(order.indexOf('spec-project')).toBeGreaterThan(order.indexOf('github-installation'))
    // spec-work-items turns the demo spec's task lines into items
    expect(SEEDS.find(s => s.name === 'spec-work-items')!).toMatchObject({ dependsOn: ['spec-project'] })
    expect(order.indexOf('spec-work-items')).toBeGreaterThan(order.indexOf('spec-project'))
  })
})

// ---------------------------------------------------------------------------
// runner-fake-llm against a mock runner
// ---------------------------------------------------------------------------

interface MockRunner { url: string; calls: Array<[string, unknown[]]>; stop(): void }

function mockRunner(answers: { workspaces?: unknown[]; connections?: unknown[]; setup?: unknown }): MockRunner {
  const calls: Array<[string, unknown[]]> = []
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(req, svr) { return svr.upgrade(req) ? undefined : new Response('no', { status: 404 }) },
    websocket: {
      message(ws, message) {
        const envelope = deserializeEnvelope(typeof message === 'string' ? message : new TextDecoder().decode(message))
        if (envelope.type === 'handshake') {
          ws.send(serializeEnvelope({ id: crypto.randomUUID(), type: 'handshake_ack', clientId: 'seed-test', protocolVersion: '1.0' }))
          return
        }
        if (envelope.type !== 'request') return
        const channel = envelope.channel!
        calls.push([channel, envelope.args ?? []])
        const result = channel === 'workspaces:get' ? answers.workspaces ?? []
          : channel === 'LLM_Connection:list' ? answers.connections ?? []
          : channel === 'settings:setupLlmConnection' ? answers.setup ?? { success: true }
          : null
        ws.send(serializeEnvelope({ id: envelope.id, type: 'response', channel, result }))
      },
    },
  })
  return { url: `ws://127.0.0.1:${server.port}`, calls, stop: () => server.stop(true) }
}

describe('runner-fake-llm', () => {
  const expectedSetup = (baseUrl: string, slug: string | null, existing: string[]) => apiSetupMethodToConnectionSetup('pi_api_key', {
    credential: FAKE_LLM_KEY, baseUrl, connectionDefaultModel: 'fake-model', models: ['fake-model'],
    piAuthProvider: 'openai', modelSelectionMode: 'userDefined3Tier', customEndpoint: { api: 'openai-completions' },
  } as never, slug, new Set(existing))

  it('skips with --llm=real', async () => {
    expect(await runnerFakeLlm.ready(context(tempDir(), { llm: 'real' }))).toEqual({ skip: '--llm=real: enter your own model key in the web app' })
    expect(await runnerFakeLlm.ready(context(tempDir()))).toBe(true)
  })

  it('uses the runner\'s own workspace, adds the OpenAI Compatible connection the screen builds and makes it the default', async () => {
    const runner = mockRunner({ workspaces: [{ id: 'ws-1', name: 'Workspace' }] })
    try {
      await runnerFakeLlm.run(context(tempDir(), { runnerUrl: runner.url, env: { NEXGILE_DEV_LLM_PORT: '4777' } }))
      const setup = expectedSetup('http://127.0.0.1:4777/v1', null, [])
      expect(runner.calls).toEqual([
        ['workspaces:get', []],
        ['LLM_Connection:list', []],
        ['settings:setupLlmConnection', [setup]],
        ['LLM_Connection:setDefault', [setup.slug]],
      ])
      expect(setup).toMatchObject({ slug: 'pi-api-key', baseUrl: 'http://127.0.0.1:4777/v1', defaultModel: 'fake-model', customEndpoint: { api: 'openai-completions' } })
    } finally {
      runner.stop()
    }
  })

  it('never creates a workspace (not offered in the cloud, RUN-10) and fails when the runner has none', async () => {
    const runner = mockRunner({})
    try {
      await expect(runnerFakeLlm.run(context(tempDir(), { runnerUrl: runner.url }))).rejects.toThrow('the runner has no workspace')
      expect(runner.calls.map(c => c[0])).toEqual(['workspaces:get'])
    } finally {
      runner.stop()
    }
  })

  it('keeps an existing workspace and updates its own connection instead of adding a second one', async () => {
    const runner = mockRunner({
      workspaces: [{ id: 'ws-1', name: 'mine' }],
      connections: [{ slug: 'pi-api-key', baseUrl: 'https://api.example.test/v1' }, { slug: 'pi-api-key-2', baseUrl: 'http://127.0.0.1:4120/v1' }],
    })
    try {
      await runnerFakeLlm.run(context(tempDir(), { runnerUrl: runner.url }))
      const channels = runner.calls.map(c => c[0])
      expect(channels).not.toContain('workspaces:create')
      const setup = runner.calls.find(c => c[0] === 'settings:setupLlmConnection')![1][0]
      expect(setup).toEqual(expectedSetup('http://127.0.0.1:4120/v1', 'pi-api-key-2', ['pi-api-key', 'pi-api-key-2']))
      expect(runner.calls.at(-1)).toEqual(['LLM_Connection:setDefault', ['pi-api-key-2']])
    } finally {
      runner.stop()
    }
  })

  it('fails with the runner error when the connection is refused', async () => {
    const runner = mockRunner({ workspaces: [{ id: 'ws-1' }], setup: { success: false, error: 'invalid base URL' } })
    try {
      await expect(runnerFakeLlm.run(context(tempDir(), { runnerUrl: runner.url }))).rejects.toThrow('settings:setupLlmConnection failed: invalid base URL')
      expect(runner.calls.map(c => c[0])).not.toContain('LLM_Connection:setDefault')
    } finally {
      runner.stop()
    }
  })

  it('the fake key is not a secret-looking value', () => {
    expect(FAKE_LLM_KEY).toBe('fake-key-for-the-local-stack')
    expect(readFileSync(join(import.meta.dir, '../../../infra/dev/seed/runner-fake-llm.ts'), 'utf8')).not.toMatch(/sk-[A-Za-z0-9]{16,}/)
  })
})

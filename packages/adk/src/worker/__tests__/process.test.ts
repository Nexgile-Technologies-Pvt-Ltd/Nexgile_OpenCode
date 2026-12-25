/** What only a whole process shows: the way through a company's network, a function that blocks everything, and how it ends. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { companyNetwork, hasOpenssl, NAME, type CompanyNetwork } from '../../__tests__/company-network.ts'
import { PLAYED_KEY, PlayedRuntime } from './played-runtime.ts'
import { started, until, type StartedWorker } from './worker-tests.ts'

const folder = mkdtempSync(join(tmpdir(), 'worker-process-'))
const probe = join(import.meta.dir, 'probe.ts')
const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => /proxy|^NODE_|^SSL_/i.test(name)).map(([name]) => [name, '']))
const ways: Record<string, (env: Record<string, string>) => StartedWorker> = {
  'Bun': (env) => started([process.execPath, probe], { ...inherited, ...env }),
  'Node.js': (env) => started(['node', join(folder, 'probe.mjs')], { ...inherited, ...env }),
}
beforeAll(async () => {
  const built = await Bun.build({ entrypoints: [probe], outdir: folder, naming: 'probe.mjs', target: 'node', format: 'esm' })
  if (!built.success) throw new AggregateError(built.logs, 'The worker could not be built')
})
afterAll(() => rmSync(folder, { recursive: true, force: true }))

for (const [way, start] of Object.entries(ways)) {
  describe(way, () => {
    const all: Array<{ worker?: StartedWorker; played: PlayedRuntime }> = []
    afterAll(async () => {
      for (const { worker, played } of all) {
        worker?.kill('SIGKILL')
        await played.close()
      }
    })

    describe.skipIf(!hasOpenssl)('in the network of a company', () => {
      let network: CompanyNetwork
      let played: PlayedRuntime
      beforeAll(async () => {
        network = await companyNetwork(folder)
        played = await PlayedRuntime.start({ certificate: network.certificate })
        network.to(played.port)
        all.push({ played })
      })
      afterAll(() => network.close())
      const begin = (env: Record<string, string>) => {
        const worker = start({ NEXGILE_RUNTIME: `https://${NAME}`, NEXGILE_ACCESS_KEY: PLAYED_KEY, ...env })
        all.push({ worker, played })
        return worker
      }

      test('it goes out through the proxy, and trusts the authority of the company', async () => {
        const worker = begin({ HTTPS_PROXY: network.proxy(), NODE_EXTRA_CA_CERTS: network.ca })
        expect(await played.when(played.add({ function: 'add', input: { a: 2, b: 3 } }).id, undefined, 10_000)).toMatchObject({ state: 'done', output: { sum: 5 } })
        expect(network.asked).toContain(`${NAME}:443`)
        worker.kill('SIGKILL')
        await worker.exited
      }, 20_000)

      test('without the authority nothing leaves, and the log says what is missing and no login', async () => {
        const before = played.requests.length
        const worker = begin({ HTTPS_PROXY: network.proxy() })
        await until(() => worker.output().includes('The Runtime does not answer'))
        expect(worker.output()).toContain('NODE_EXTRA_CA_CERTS')
        expect(worker.output()).not.toContain('hidden-word')
        expect(played.requests.length).toBe(before)
        worker.kill('SIGKILL')
        await worker.exited
      }, 20_000)
    })

    test.concurrent('a function that lets nothing else run: the process is ended, and the call goes to another worker', async () => {
      const played = await PlayedRuntime.start({ times: { silentMs: 4_000 } })
      const env = { NEXGILE_RUNTIME: played.address, NEXGILE_ACCESS_KEY: PLAYED_KEY, PROBE_BLOCKED_SECONDS: '3' }
      const worker = start(env)
      all.push({ worker, played })
      const call = played.add({ function: 'blocks', input: { seconds: 600 }, timeoutSeconds: 600 })
      expect(await worker.exited).toBeGreaterThan(0)
      expect(worker.output()).toContain('let nothing else run for 3 seconds')
      expect(call.state).not.toBe('done')
      await played.when(call.id, (one) => one.state === 'waiting')
    }, 20_000)

    test.concurrent('a function that calculates for a while and then ends is no blocked worker', async () => {
      const played = await PlayedRuntime.start()
      const worker = start({ NEXGILE_RUNTIME: played.address, NEXGILE_ACCESS_KEY: PLAYED_KEY, PROBE_BLOCKED_SECONDS: '4' })
      all.push({ worker, played })
      for (let round = 0; round < 3; round++) expect(await played.when(played.add({ function: 'blocks', input: { seconds: 2 } }).id)).toMatchObject({ state: 'done' })
    }, 20_000)

    test.concurrent('too many functions that do not end after their time: the process ends, and says which rule that is', async () => {
      const played = await PlayedRuntime.start()
      const worker = start({ NEXGILE_RUNTIME: played.address, NEXGILE_ACCESS_KEY: PLAYED_KEY, PROBE_AT_ONCE: '1' })
      all.push({ worker, played })
      for (let round = 0; round < 2; round++) await played.when(played.add({ function: 'deaf', kind: 'action', input: { seconds: 600 }, timeoutSeconds: 0.2 }).id)
      expect(await worker.exited).toBe(1)
      expect(worker.output()).toContain('2 functions go on although their calls are over')
    }, 30_000)

    test.concurrent.skipIf(process.platform === 'win32')('a second SIGTERM ends it at once', async () => {
      const played = await PlayedRuntime.start()
      const file = join(folder, `twice-${way}`)
      writeFileSync(file, '')
      const worker = start({ NEXGILE_RUNTIME: played.address, NEXGILE_ACCESS_KEY: PLAYED_KEY, PROBE_FILE: file })
      all.push({ worker, played })
      played.add({ function: 'waits', input: { seconds: 600 } })
      await until(() => readFileSync(file, 'utf8') !== '')
      worker.kill('SIGTERM')
      await until(() => worker.output().includes('The worker ends: SIGTERM'))
      worker.kill('SIGTERM')
      expect(await worker.exited).toBe(143)
    }, 20_000)
  })
}

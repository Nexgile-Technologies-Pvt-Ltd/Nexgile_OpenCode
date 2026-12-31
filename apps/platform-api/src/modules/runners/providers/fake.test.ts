/** PLT-07 step 3: FakeRunnerProvider passes the provider contract, and its failure switches work as tests rely on. */
import { afterAll, describe, expect, test } from 'bun:test'
import { contractSpec, runProviderContract } from '../provider-contract.ts'
import { runVolumeCopiesContract, type CopiesHarness } from '../volume-copies-contract.ts'
import { FakeProviderError, FakeRunnerProvider } from './fake.ts'

const contractFake = new FakeRunnerProvider()
const contractHarness = async (): Promise<CopiesHarness> => ({
  provider: contractFake,
  image: 'nexgile/runner-stub:dev',
  volume: {
    async write(ref, path, text) {
      contractFake.writeFile(contractFake.runners.get(ref)!.spec.workspaceId, path, text)
    },
    async read(ref, path) {
      return contractFake.readFile(contractFake.runners.get(ref)!.spec.workspaceId, path) ?? null
    },
  },
  cleanup: async () => contractFake.close(),
})

runProviderContract('fake', contractHarness)
runVolumeCopiesContract('fake', contractHarness)

describe('FakeRunnerProvider', () => {
  const fake = new FakeRunnerProvider({ runnerPlatformUrl: 'http://127.0.0.1:4101' })
  afterAll(() => fake.close())

  test('counts calls, answers health 200 while running and healthy, 503 otherwise', async () => {
    const spec = contractSpec('img')
    // The calls of this test: the other tests of the file share the provider and may run first (`bun test --randomize`, DSK-13)
    const before = { ...fake.calls }
    await fake.ensureVolume(spec)
    const { providerRef } = await fake.create(spec)
    await fake.start(providerRef)
    expect(fake.calls.create - before.create).toBe(1)
    expect(fake.calls.start - before.start).toBe(1)
    const status = await fake.status(providerRef)
    expect(status.phase).toBe('running')
    expect((await fetch(status.endpoint!.healthUrl)).status).toBe(200)
    fake.setHealthy(providerRef, false)
    expect((await fetch(status.endpoint!.healthUrl)).status).toBe(503)
    fake.kill(providerRef)
    expect(await fake.status(providerRef)).toMatchObject({ phase: 'failed', exitCode: 137 })
    expect(fake.runnerPlatformUrl).toBe('http://127.0.0.1:4101')
    expect(fake.reachableFromRunner('http://127.0.0.1:4110/x')).toBe('http://127.0.0.1:4110/x')
  })

  test('failNext throws that many times, failAlways until heal', async () => {
    const spec = contractSpec('img')
    fake.failNext('create', 2)
    await expect(fake.create(spec)).rejects.toBeInstanceOf(FakeProviderError)
    await expect(fake.create(spec)).rejects.toThrow('fake provider: create failed')
    expect((await fake.create(spec)).providerRef).toBe(`fake-${spec.runnerInstanceId}`)
    fake.failAlways('status')
    for (let i = 0; i < 3; i++) await expect(fake.status('x')).rejects.toBeInstanceOf(FakeProviderError)
    fake.heal('status')
    expect((await fake.status('x')).phase).toBe('absent')
  })

  test('hang keeps a call waiting until release', async () => {
    fake.hang('stop')
    let done = false
    const stopping = fake.stop('nothing', { graceSeconds: 1 }).then(() => (done = true))
    await Bun.sleep(30)
    expect(done).toBe(false)
    fake.release('stop')
    await stopping
    expect(done).toBe(true)
  })

  test('a custom endpoint points rpc and health at the test servers', async () => {
    const custom = new FakeRunnerProvider({ endpoint: (s) => ({ rpcUrl: `ws://127.0.0.1:1/${s.runnerInstanceId}`, healthUrl: 'http://127.0.0.1:1/health' }) })
    const spec = contractSpec('img')
    const { providerRef } = await custom.create(spec)
    await custom.start(providerRef)
    expect((await custom.status(providerRef)).endpoint).toEqual({ rpcUrl: `ws://127.0.0.1:1/${spec.runnerInstanceId}`, healthUrl: 'http://127.0.0.1:1/health' })
    custom.close()
  })
})

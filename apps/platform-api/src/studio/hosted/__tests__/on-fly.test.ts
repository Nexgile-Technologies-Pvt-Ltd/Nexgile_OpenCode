/**
 * A trial's machine on Fly.io (HST-1): the real way through the platform's provider, against Fly.io's Machines API in memory. The other tests have a place that knows
 * nothing of networks; this one looks at what a machine there is told, and that a machine and its gateway reach Studio and nothing else.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { allowListAnswer, readEgressRules } from '../../../../../cloud-runner/src/egress-allow-list.ts'
import * as dockerEgress from '../../../../../../infra/runner/security/docker-egress.ts'
import { FakeFlyApi } from '../../../modules/runners/providers/fly-fake-api.ts'
import { FLY_DIR, RUNNER_COMMAND } from '../../../modules/runners/providers/fly-machines-host.ts'
import { createRunnerCa } from '../../../modules/runners/providers/runner-ca.ts'
import { loadConfig } from '../../../config.ts'
import { createLogger } from '../../../observability/logger.ts'
import { trialMachinesFor } from '../index.ts'
import { machineEnv } from '../steps.ts'

const MACHINES = 'nexgile-test-trials'
const GATEWAYS = 'nexgile-test-trials-egress'
const IMAGE = `registry.fly.io/${MACHINES}@sha256:${'cd'.repeat(32)}`
const INSIDE = 'nexgile-test-api.internal'
const INSIDE_ADDRESS = 'fdaa:0:9:a7b:1:0:0:2'
const STUDIO = 'https://studio.example.com'
const folder = mkdtempSync(join(tmpdir(), 'trial-on-fly-'))
const fly = new FakeFlyApi([MACHINES, GATEWAYS])
afterAll(() => {
  void api.stop(true)
  fly.close()
  rmSync(folder, { recursive: true, force: true })
})

const ports = (list: number[]) => list.map((port) => ({ protocol: 'tcp', port }))
fly.policies.set(MACHINES, [{ id: 'p1', name: 'runner-ports', netpolSelector: { all: true }, rules: [{ action: 'allow', direction: 'egress', ports: ports([3128, 8081]) }, { action: 'allow', direction: 'ingress', ports: ports([9100, 9101]) }] }])
fly.policies.set(GATEWAYS, [{ id: 'p2', name: 'gateway-ingress', netpolSelector: { all: true }, rules: [{ action: 'allow', direction: 'ingress', ports: ports([3128]) }] }])
const ca = createRunnerCa({ commonName: 'test CA of the trials' })
writeFileSync(join(folder, 'ca.crt'), ca.certPem)
writeFileSync(join(folder, 'ca.key'), ca.keyPem)
const api = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: async (request) => fly.fetch(request.url.replace(/^http:\/\/[^/]+/, fly.url), { method: request.method, headers: request.headers, ...(request.body && { body: await request.text() }) }) })
const KEY = Buffer.alloc(32, 7).toString('base64')
// everything as an installation sets it: docs/agents/trial-runtime-operators.md
const config = loadConfig({
  NEXGILE_ENV: 'test', DATABASE_URL: 'postgres://nexgile_app:x@127.0.0.1:5442/nexgile', PLATFORM_MASTER_KEY: KEY, PLATFORM_UNSUBSCRIBE_KEY: KEY, RUNNER_DOCKER_SECURITY_DIR: resolve(import.meta.dir, '../../../../../../infra/runner/security'),
  STUDIO_TRIALS_PROVIDER: 'fly-machines', STUDIO_TRIALS_ADDRESS: 'https://trials.example.net', STUDIO_TRIALS_PLACE: 'Europe (Frankfurt)', STUDIO_TRIALS_MODEL_KEY: 'made-up-key-of-the-models', STUDIO_TRIALS_IMAGE: IMAGE,
  STUDIO_TRIALS_RUNNER_FLY_API_URL: `http://127.0.0.1:${api.port}`, STUDIO_TRIALS_RUNNER_FLY_API_TOKEN_FILE: fly.tokenFile(MACHINES), STUDIO_TRIALS_RUNNER_FLY_EGRESS_API_TOKEN_FILE: fly.tokenFile(GATEWAYS),
  STUDIO_TRIALS_RUNNER_FLY_APP: MACHINES, STUDIO_TRIALS_RUNNER_FLY_EGRESS_APP: GATEWAYS, STUDIO_TRIALS_RUNNER_FLY_REGION: 'fra', STUDIO_TRIALS_RUNNER_FLY_PLATFORM_URL: `https://${INSIDE}:8081`, STUDIO_TRIALS_RUNNER_FLY_PLATFORM_ADDRESSES: INSIDE_ADDRESS,
  STUDIO_TRIALS_RUNNER_TLS_CA_FILE: join(folder, 'ca.crt'), STUDIO_TRIALS_RUNNER_TLS_CA_KEY_FILE: join(folder, 'ca.key'),
})
const lines: string[] = []
const machines = trialMachinesFor(config, config.trials!, createLogger({ env: 'test', version: 'test', format: 'json', level: 'debug', write: (line) => void lines.push(line) }))

describe('a machine of a trial on Fly.io', () => {
  const secret = JSON.stringify({ door: 'd'.repeat(40), models: 'm'.repeat(40), code: 'made-up-code' })
  const machine = { orgId: Bun.randomUUIDv7(), spaceId: Bun.randomUUIDv7(), machineId: Bun.randomUUIDv7(), secret, env: machineEnv({ config: config.trials!, nexgileEnv: 'test', studioAddress: STUDIO }, { label: 'a'.repeat(20) }) }
  const ref = machines.refOf(machine.machineId)

  test('it is made with its volume and its gateway, and starts the program of the image as the user of the image', async () => {
    await machines.makeSpace(machine)
    expect(await machines.make(machine)).toBe(ref)
    await machines.start(ref)
    const made = fly.machineNamed(MACHINES, ref)!
    expect(made.state).toBe('started')
    expect(made.config.image).toBe(IMAGE)
    expect(made.config.processes![0]!.exec.slice(-RUNNER_COMMAND.length)).toEqual([...RUNNER_COMMAND])
    expect(made.config.processes![0]!.exec).toContain('10001')
    // its keys are in one file, and nowhere among what everybody may read
    expect(JSON.stringify([made.config.env, made.config.metadata])).not.toContain('d'.repeat(40))
    expect(made.config.files!.filter(({ raw_value }) => Buffer.from(raw_value ?? '', 'base64').toString() === secret)).toHaveLength(1)
  })

  test('Fly.io keeps no copy of its volume, which nobody could delete at the end', () => {
    expect(fly.calls.filter(({ method, path }) => method === 'POST' && path === '/volumes').map(({ body }) => body)).toEqual([expect.objectContaining({ encrypted: true, auto_backup_enabled: false })])
  })

  test('nothing is reached without the gateway, neither Studio nor the inside of the platform, which alone may call it', () => {
    const { env = {}, files = [] } = fly.machineNamed(MACHINES, ref)!.config
    expect(env.NEXGILE_TRIAL_STUDIO).toBe(STUDIO)
    expect(env.NO_PROXY).toBe(INSIDE)
    expect(env.HTTPS_PROXY).toEndWith(`:${dockerEgress.GATEWAY_PORT}`)
    // the firewall in the machine names the addresses
    const firewall = Buffer.from(files.find(({ guest_path }) => guest_path === `${FLY_DIR}/firewall.nft`)!.raw_value!, 'base64').toString()
    const out = firewall.slice(firewall.indexOf('chain output'))
    expect([...new Set([...out.matchAll(/ip6? daddr \{?\s*([0-9a-f:.]+)/g)].map(([, address]) => address!))]).toEqual([fly.machineNamed(GATEWAYS, `${ref}-egress`)!.private_ip])
    const into = firewall.slice(firewall.indexOf('chain input'), firewall.indexOf('chain output'))
    expect([...into.matchAll(/ip6? saddr ([0-9a-f:.]+) tcp/g)].map(([, address]) => address)).toEqual([INSIDE_ADDRESS])
  })

  test('the gateway lets it out to Studio, and to nobody else', () => {
    const { image, env = {} } = fly.machineNamed(GATEWAYS, `${ref}-egress`)!.config
    expect(image).toBe(IMAGE)
    const { rules, problems } = readEgressRules(env)
    expect(problems).toEqual([])
    expect(rules!.allow.map(({ text }) => text)).toEqual(['studio.example.com'])
    for (const name of ['api.anthropic.com', 'github.com', 'registry.npmjs.org', 'app.example.com', INSIDE]) expect(allowListAnswer(rules!.allow, name, 443)).toBe('not_allowed')
    expect(JSON.stringify(env)).not.toContain('m'.repeat(40))
  })

  test('at the end nothing of it is left there', async () => {
    expect((await machines.list()).map(({ spaceId }) => spaceId)).toEqual([machine.spaceId])
    await machines.stop(ref, 1)
    await machines.remove(ref)
    await machines.removeSpace(machine.spaceId)
    expect(await machines.list()).toEqual([])
    expect([...fly.machines.values()].filter(({ state }) => state !== 'destroyed')).toEqual([])
    expect([...fly.volumes.values()].filter(({ state }) => state !== 'destroyed')).toEqual([])
    // once more is not wrong
    await machines.remove(ref)
    expect(await machines.removeSpace(machine.spaceId)).toBe(0)
    for (const one of ['d'.repeat(40), 'made-up-key-of-the-models']) expect(lines.join('\n')).not.toContain(one)
  })
})

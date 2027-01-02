/**
 * OPS-01 steps 3 and 9: `NEXGILE_DEV_RUNNERS`. Host mode sets nothing but ACC-5's fake model address; provider mode gives
 * platform-api PLT-07's and SAG-09's values (a value in infra/.env.local wins) and, on Docker
 * Engine for Linux only, the address `container-gateway` listens on (`NEXGILE_DEV_CONTAINER_HOST`
 * or the bridge network's gateway); Docker Desktop and macOS need none; no gateway, or a
 * loopback or wildcard address, stops the start with the reason.
 */
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { applyRunnersMode, BREAKOUT_STACK_NETWORK, containerPorts, inspectDockerHost, isGatewayAddress } from '../runners-mode.ts'

const engine = { desktop: false, bridgeGateway: '172.17.0.1' }
const desktop = { desktop: true, bridgeGateway: '172.17.0.1' }
const RUNNER_KEYS = ['RUNNER_PROVIDER', 'RUNNER_IMAGE', 'RUNNER_DOCKER_PLATFORM_URL', 'RUNNER_DOCKER_NETWORK', 'SPECS_AGENT_MCP_URL']

describe('host mode', () => {
  it('sets none of the runner variables and no container address', () => {
    for (const env of [{} as Record<string, string>, { NEXGILE_DEV_RUNNERS: 'host' }, { NEXGILE_DEV_RUNNERS: 'host', NEXGILE_DEV_CONTAINER_HOST: '172.17.0.1' }]) {
      const r = applyRunnersMode(env, engine, 'linux')
      for (const key of [...RUNNER_KEYS, 'NEXGILE_DEV_CONTAINER_HOST']) expect(r.env[key]).toBeUndefined()
      expect(r.notes).toEqual([])
      expect(r.problems).toEqual([])
    }
  })
})

describe("ACC-5: Nexgile's own model", () => {
  it('is the fake model at the address the runner reaches it from; a value set in infra/.env.local wins', () => {
    expect(applyRunnersMode({}, engine, 'linux').env.PLATFORM_HOSTED_MODEL_FAKE_URL).toBe('http://127.0.0.1:4120/v1')
    expect(applyRunnersMode({ NEXGILE_DEV_LLM_PORT: '4220' }, engine, 'linux').env.PLATFORM_HOSTED_MODEL_FAKE_URL).toBe('http://127.0.0.1:4220/v1')
    expect(applyRunnersMode({ NEXGILE_DEV_RUNNERS: 'provider' }, desktop, 'darwin').env.PLATFORM_HOSTED_MODEL_FAKE_URL).toBe('http://host.docker.internal:4120/v1')
    expect(applyRunnersMode({ NEXGILE_DEV_RUNNERS: 'provider', PLATFORM_HOSTED_MODEL_FAKE_URL: 'http://llm.test/v1' }, engine, 'linux').env.PLATFORM_HOSTED_MODEL_FAKE_URL).toBe('http://llm.test/v1')
  })
})

describe('provider mode', () => {
  it('on Docker Engine for Linux: PLT-07\'s values, SAG-09\'s URL and the bridge gateway for container-gateway', () => {
    const r = applyRunnersMode({ NEXGILE_DEV_RUNNERS: 'provider', NEXGILE_DEV_PLATFORM_PORT: '4100', NEXGILE_DEV_PLATFORM_INTERNAL_PORT: '4101' }, engine, 'linux')
    expect(r.problems).toEqual([])
    expect(r.env.RUNNER_PROVIDER).toBe('docker')
    expect(r.env.RUNNER_IMAGE).toBe('nexgile/cloud-runner:dev')
    expect(r.env.RUNNER_DOCKER_PLATFORM_URL).toBe('http://host.docker.internal:4101')
    expect(r.env.RUNNER_DOCKER_NETWORK).toBe('nexgile-runners')
    expect(r.env.SPECS_AGENT_MCP_URL).toBe('http://host.docker.internal:4100/mcp')
    expect(r.env.RUNNER_PHONES_ON_TRIAL).toBe('made-up')
    expect(r.env.WORKSPACE_VOLUME_RETENTION_DAYS).toBe('0')
    expect(r.env.RUNNERS_ON_ONE_HOST).toBe('12')
    expect(r.env.NEXGILE_DEV_CONTAINER_HOST).toBe('172.17.0.1')
    // platform-api keeps its 127.0.0.1 listeners: container-gateway relays to them.
    expect(r.env.PLATFORM_HOST).toBeUndefined()
    expect(r.env.PLATFORM_INTERNAL_HOST).toBeUndefined()
    expect(r.notes).toEqual(['provider mode: runner containers reach host.docker.internal (172.17.0.1) through container-gateway'])
  })

  it('the stack of the break-out suite keeps the process cap of a deployed runner, or its fork bomb takes the runner with it', () => {
    const suite = applyRunnersMode({ NEXGILE_DEV_RUNNERS: 'provider', RUNNER_DOCKER_NETWORK: BREAKOUT_STACK_NETWORK }, engine, 'linux')
    expect(suite.env.RUNNERS_ON_ONE_HOST).toBe('1')
    const asked = applyRunnersMode({ NEXGILE_DEV_RUNNERS: 'provider', RUNNER_DOCKER_NETWORK: BREAKOUT_STACK_NETWORK, RUNNERS_ON_ONE_HOST: '3' }, engine, 'linux')
    expect(asked.env.RUNNERS_ON_ONE_HOST).toBe('3')
    // The name is the one that run.sh makes, and the workflow's job writes into infra/.env.local
    const root = join(import.meta.dir, '../../..')
    expect(readFileSync(join(root, 'infra/runner/breakout/run.sh'), 'utf8')).toContain(`BREAKOUT_STACK_NETWORK:-${BREAKOUT_STACK_NETWORK}}`)
    expect(readFileSync(join(root, '.github/workflows/cloud-runner.yml'), 'utf8')).toContain(`RUNNER_DOCKER_NETWORK=${BREAKOUT_STACK_NETWORK}\\n`)
  })

  it('follows moved ports, keeps values set in infra/.env.local, and uses NEXGILE_DEV_CONTAINER_HOST over the gateway', () => {
    const r = applyRunnersMode({ NEXGILE_DEV_RUNNERS: 'provider', NEXGILE_DEV_PLATFORM_PORT: '4200', NEXGILE_DEV_PLATFORM_INTERNAL_PORT: '4201', RUNNER_IMAGE: 'my/runner:test', NEXGILE_DEV_CONTAINER_HOST: '172.18.0.1' }, engine, 'linux')
    expect(r.env.RUNNER_IMAGE).toBe('my/runner:test')
    expect(r.env.RUNNER_DOCKER_PLATFORM_URL).toBe('http://host.docker.internal:4201')
    expect(r.env.SPECS_AGENT_MCP_URL).toBe('http://host.docker.internal:4200/mcp')
    expect(r.env.NEXGILE_DEV_CONTAINER_HOST).toBe('172.18.0.1')
  })

  it('on Docker Desktop and on macOS: no container-gateway', () => {
    for (const [docker, platform] of [[desktop, 'linux'], [desktop, 'darwin'], [engine, 'darwin']] as const) {
      const r = applyRunnersMode({ NEXGILE_DEV_RUNNERS: 'provider', NEXGILE_DEV_CONTAINER_HOST: '172.17.0.1' }, docker, platform)
      expect(r.problems).toEqual([])
      expect(r.env.RUNNER_PROVIDER).toBe('docker')
      expect(r.env.NEXGILE_DEV_CONTAINER_HOST).toBeUndefined()
      expect(r.notes[0]).toMatch(/^provider mode: (Docker Desktop forwards host\.docker\.internal to 127\.0\.0\.1|host\.docker\.internal is forwarded by Docker on darwin)$/)
    }
  })

  it('stops the start when there is no gateway address, or the address is loopback or a wildcard', () => {
    const none = applyRunnersMode({ NEXGILE_DEV_RUNNERS: 'provider' }, { desktop: false, bridgeGateway: null }, 'linux')
    expect(none.problems[0]).toContain('cannot find the gateway of Docker\'s bridge network')
    expect(none.problems[0]).toContain('set NEXGILE_DEV_CONTAINER_HOST')
    for (const bad of ['127.0.0.1', '0.0.0.0', 'host.docker.internal']) {
      const r = applyRunnersMode({ NEXGILE_DEV_RUNNERS: 'provider', NEXGILE_DEV_CONTAINER_HOST: bad }, engine, 'linux')
      expect(r.problems).toEqual([`provider mode: NEXGILE_DEV_CONTAINER_HOST=${bad} is not an address to listen on (give the bridge gateway, for example 172.17.0.1; never 0.0.0.0 or 127.x)`])
      expect(r.env.NEXGILE_DEV_CONTAINER_HOST).toBe(bad)
    }
  })

  it('without Docker answering: no container-gateway, and a note (the doctor reports Docker itself)', () => {
    const r = applyRunnersMode({ NEXGILE_DEV_RUNNERS: 'provider' }, null, 'linux')
    expect(r.problems).toEqual([])
    expect(r.env.NEXGILE_DEV_CONTAINER_HOST).toBeUndefined()
    expect(r.notes).toEqual(['provider mode: Docker does not answer, so container-gateway is not started'])
  })
})

describe('docker inspection and ports', () => {
  it('reads Docker Desktop and the bridge gateway from docker info and docker network inspect', () => {
    const calls: string[][] = []
    const fake = (answers: Record<string, { code: number; stdout: string }>) => (args: string[]) => { calls.push(args); return answers[args[0]!] ?? { code: 1, stdout: '' } }
    expect(inspectDockerHost(fake({ info: { code: 0, stdout: 'Ubuntu 24.04.5 LTS\n' }, network: { code: 0, stdout: '172.17.0.1 \n' } }))).toEqual({ desktop: false, bridgeGateway: '172.17.0.1' })
    expect(calls[1]).toEqual(['network', 'inspect', 'bridge', '--format', '{{range .IPAM.Config}}{{.Gateway}} {{end}}'])
    expect(inspectDockerHost(fake({ info: { code: 0, stdout: 'Docker Desktop\n' }, network: { code: 0, stdout: 'fd00::1 192.168.65.1\n' } }))).toEqual({ desktop: true, bridgeGateway: '192.168.65.1' })
    expect(inspectDockerHost(fake({ info: { code: 0, stdout: 'Ubuntu' }, network: { code: 1, stdout: '' } }))).toEqual({ desktop: false, bridgeGateway: null })
    expect(inspectDockerHost(fake({}))).toBeNull()
  })

  it('relays the runner ports of OPS-01 step 3, following moved ports', () => {
    expect(containerPorts({})).toEqual([4100, 4101, 4110, 4111, 4112, 4120, 4130, 4146])
    expect(containerPorts({ NEXGILE_DEV_LLM_PORT: '4220', NEXGILE_DEV_GITHUB_PORT: '4210' })).toEqual([4100, 4101, 4210, 4111, 4112, 4220, 4130, 4146])
  })

  it('accepts only an IPv4 gateway address', () => {
    expect(isGatewayAddress('172.17.0.1')).toBe(true)
    for (const bad of ['127.0.0.1', '0.0.0.0', '300.1.1.1', 'fd00::1', 'localhost']) expect(isGatewayAddress(bad)).toBe(false)
  })
})

/** MCH-5: the card "Docker and system packages" of a workstream's settings: its rules. What it draws is in `workspace-docker-card.isolated.ts`. */
import { describe, expect, test } from 'bun:test'
import type { ContainersState, SystemPackagesState } from '@nexgile/shared/protocol'
import { machineBytes, newSignIn, registryKey, registrySecret, showsMachine, signInProblem, typedPackages, type RegistrySignIn } from '../workspace-docker'

const GIB = 1024 ** 3
const docker = (over: Partial<ContainersState> = {}): ContainersState => ({ status: 'ready', memoryMb: 2048, diskGb: 8, diskBytes: 3.1 * GIB, ports: [], ...over })
const packages = (over: Partial<SystemPackagesState> = {}): SystemPackagesState => ({ status: 'ready', names: [], bytes: 0, ...over })
const line = (registry: string, user = 'ada', token = 'secret'): RegistrySignIn => ({ ...newSignIn(), registry, user, token })

describe('what somebody typed', () => {
  test('names of packages, also as a whole command, each once', () => {
    expect(typedPackages('libvips-dev  postgresql-client, libvips-dev')).toEqual({ names: ['libvips-dev', 'postgresql-client'] })
    expect(typedPackages(' sudo apt-get install -y --no-install-recommends g++ libpq5=17.2-1')).toEqual({ names: ['g++', 'libpq5=17.2-1'] })
    expect(typedPackages('apt install jq').names).toEqual(['jq'])
    expect(typedPackages('   ').names).toEqual([])
  })
  test('what is not a name is said, and never sent as an option', () => {
    expect(typedPackages('jq $(reboot)').wrong).toBe('$(reboot)')
    expect(typedPackages('jq ../x').wrong).toBe('../x')
    expect(typedPackages('jq -o').names).toEqual(['jq'])
    expect(typedPackages(Array.from({ length: 201 }, (_, i) => `lib${i}`).join(' ')).tooMany).toBe(true)
  })
  test('a registry by the name that Docker gives it', () => {
    for (const hub of ['docker.io', 'https://hub.docker.com/u/ada', 'INDEX.docker.io', 'registry-1.docker.io']) expect(registryKey(hub)).toBe('https://index.docker.io/v1/')
    expect(registryKey(' https://GHCR.io/acme/app ')).toBe('ghcr.io')
    expect(registryKey('registry.example.test:5000')).toBe('registry.example.test:5000')
    for (const wrong of ['', 'registry', 'two words.test', 'ghcr..', '-a.test', `${'a'.repeat(250)}.test`]) expect(registryKey(wrong)).toBeNull()
  })
  test('why a sign-in cannot be saved', () => {
    const lines = [line('ghcr.io'), line('https://ghcr.io/')]
    expect(lines.map((one) => signInProblem(one, lines))).toEqual(['twice', 'twice'])
    expect([line('x'), line('ghcr.io', 'a:b'), line('ghcr.io', ' '), line('ghcr.io', 'ada', ''), line('ghcr.io')].map((one) => signInProblem(one, [one]))).toEqual(['registry', 'user', 'user', 'token', null])
  })
  test('the secret is what Docker reads: only "auths", each with user and token in Base64, in any script', () => {
    const value = JSON.parse(registrySecret([line('docker.io', ' ada ', ' tok:en '), line('ghcr.io', 'Zoë', 'ключ')])) as { auths: Record<string, { auth: string }> }
    expect(Object.keys(value)).toEqual(['auths'])
    expect(Object.entries(value.auths).map(([key, one]) => [key, Object.keys(one), Buffer.from(one.auth, 'base64').toString()])).toEqual([
      ['https://index.docker.io/v1/', ['auth'], 'ada:tok:en'],
      ['ghcr.io', ['auth'], 'Zoë:ключ'],
    ])
  })
})

test('sizes are those of the limits: 2048 MB are 2 GB', () => {
  expect([0, 412 * 1024 ** 2, 2 * GIB, 3.14 * GIB, 200 * GIB].map((bytes) => machineBytes(bytes, 'en'))).toEqual(['0 MB', '412 MB', '2 GB', '3.1 GB', '200 GB'])
})

test('the card is not there while the organisation has neither, and before the runner answered', () => {
  expect(showsMachine(null)).toBe(false)
  expect(showsMachine({ docker: docker({ status: 'off' }), packages: packages({ status: 'off' }) })).toBe(false)
  expect(showsMachine({ docker: docker({ status: 'not-allowed' }), packages: packages() })).toBe(true)
})

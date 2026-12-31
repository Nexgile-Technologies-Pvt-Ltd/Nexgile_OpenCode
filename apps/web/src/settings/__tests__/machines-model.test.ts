/** MCH-9: what the page of own machines says, apart from React: the commands that pair a machine, its state in words, what to do about it, and the refusals. */
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { TFunction } from 'i18next'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { MachineProgramParams, PlatformApiError, type Machine, type PlatformErrorCode } from '@nexgile/platform-client'
import {
  adviceOf, awayText, cardText, chosenOf, DEFAULT_SERVER, hardwareText, isOlder, isOnItsWay, ISOLATION_KEYS, LOAD_KEYS, loadOf, machineProblem, matchesMachine, minutesLeft, PAIR_WAY_KEYS,
  PAIR_WAYS, pairCommands, pairedWith, stateOf, SYSTEM_KEYS, waitingKeys,
} from '../pages/machines-model'
import { i18n } from '../../specs/__tests__/fixtures'
import { GPU, id, key, list, machine, NOW, withCards } from './machines-fixtures'

const words = en as Record<string, string>
const t = ((k: string, values?: Record<string, unknown>) => i18n.t(k, { lng: 'en', ...values })) as unknown as TFunction
const KEY = 'NXM-7F2K-9QWD-3MXA-V8TR' // gitleaks:allow: a test value, not a secret (OPS-05)
const root = join(import.meta.dir, '../../../../..')

describe('the commands', () => {
  test('for our cloud: fetch, allow, pair; elsewhere the program is told where it belongs', () => {
    expect(pairCommands({ way: 'linux', origin: DEFAULT_SERVER, key: KEY, newestVersion: '1.8.0' })).toEqual([
      'curl -fsSLo nexgile-machine "https://app.nexgileaidynamics.com/api/v1/machines/programs/nexgile-machine-linux-$(uname -m)"',
      'chmod +x nexgile-machine',
      `sudo ./nexgile-machine pair ${KEY}`,
    ])
    expect(pairCommands({ way: 'linux', origin: 'https://code.acme.test:8443', key: KEY, newestVersion: '1.8.0' }).at(-1)).toBe(`sudo ./nexgile-machine pair ${KEY} --server https://code.acme.test:8443`)
    // nothing to fetch there: no command that can only fail
    expect(pairCommands({ way: 'linux', origin: DEFAULT_SERVER, key: KEY, newestVersion: null })).toEqual([`sudo ./nexgile-machine pair ${KEY}`])
  })

  test('the name that a machine puts in is one that the platform takes', () => {
    for (const machineSays of ['x86_64', 'aarch64']) expect(MachineProgramParams.safeParse({ name: `nexgile-machine-linux-${machineSays}` }).success).toBe(true)
  })

  test('in a container: the settings are written once, with the address of this page, and the key is used in the container', () => {
    const commands = pairCommands({ way: 'container', origin: 'https://code.acme.test', key: KEY, newestVersion: '1.8.0' })
    expect(commands.join('\n')).toContain(`[ -f /etc/nexgile-machine/settings.json ] || echo '{ "server": "https://code.acme.test" }' > /etc/nexgile-machine/settings.json`)
    expect(commands.join('\n')).toContain('nexgile/machine:1.8.0')
    expect(commands.filter((c) => c.includes(KEY))).toEqual([`docker exec nexgile-machine nexgile-machine pair ${KEY}`])
  })

  test('are ones that a shell can read, and the same as in the guide', () => {
    for (const way of PAIR_WAYS) {
      const text = pairCommands({ way, origin: 'https://code.acme.test', key: KEY, newestVersion: '1.8.0' }).join('\n')
      const read = Bun.spawnSync(['bash', '-n', '-c', text])
      expect([way, read.exitCode, read.stderr.toString()]).toEqual([way, 0, ''])
    }
    const guide = readFileSync(join(root, 'docs/cloud/own-machines.md'), 'utf8')
    for (const part of ['--restart unless-stopped --network host', '--group-add "$(stat -c %g /var/run/docker.sock)" -v /var/run/docker.sock:/var/run/docker.sock', '-v /var/lib/nexgile-machine:/var/lib/nexgile-machine -v /etc/nexgile-machine:/etc/nexgile-machine:ro', 'install -d -m 700 -o 10001 -g 10001 /var/lib/nexgile-machine']) {
      expect(guide).toContain(part)
      expect(pairCommands({ way: 'container', origin: 'https://code.acme.test', key: KEY, newestVersion: '1.8.0' }).join('\n')).toContain(part)
    }
  })

  test('the program itself connects to the address that this page leaves out', () => {
    const main = join(root, 'apps/own-machine/src/main.ts')
    expect(existsSync(main)).toBe(true)
    expect(readFileSync(main, 'utf8')).toContain(`export const DEFAULT_SERVER = '${DEFAULT_SERVER}'`)
  })

  test('a key ends in whole minutes, and the machine that used it is found', () => {
    expect(minutesLeft(key().expiresAt, NOW)).toBe(58)
    expect(minutesLeft(key().expiresAt, Date.parse(key().expiresAt) - 1)).toBe(1)
    expect(minutesLeft(key().expiresAt, Date.parse(key().expiresAt) + 5_000)).toBe(0)
    expect(pairedWith(list(), key().id)).toBeNull()
    expect(pairedWith(list({ pairings: [{ keyId: id(50), machineId: id(1) }] }), id(50))?.name).toBe('build-01')
    // it was removed again before the page looked
    expect(pairedWith(list({ items: [], pairings: [{ keyId: id(50), machineId: id(1) }] }), id(50))).toBeNull()
    expect(waitingKeys(list({ keys: [key(), key({ id: id(51) })] }), id(50)).map((k) => k.id)).toEqual([id(51)])
  })
})

describe('what it has', () => {
  test('as the target says it', () => {
    expect(hardwareText(withCards([GPU]).facts!, t, 'en')).toBe('32 processors, 126 GB, 2 TB, 1 graphics card')
    expect(hardwareText({ architecture: 'arm64', processors: 1, memoryMiB: 900, diskGiB: 40, graphicsCards: [] }, t, 'en')).toBe('1 processor, 900 MB, 40 GB')
    expect(cardText(withCards([GPU]).facts, t, 'en')).toBe('48 GB card')
    expect(cardText(withCards([GPU, { ...GPU, memoryMiB: 8_192 }]).facts, t, 'en')).toBe('2 cards with 48 GB')
    // some drivers do not say how much memory a card has
    expect(cardText(withCards([{ name: 'unknown', memoryMiB: 0 }]).facts, t, 'en')).toBe('1 graphics card')
    // one that no workspace gets does not count, unless there is no other
    const closed = { ...GPU, memoryMiB: 98_304, problem: 'Only root of this machine may open /dev/nvidia2.' }
    expect(cardText(withCards([{ ...GPU, problem: null }, closed]).facts, t, 'en')).toBe('48 GB card')
    expect(cardText(withCards([closed]).facts, t, 'en')).toBe('96 GB card')
    expect([cardText(machine().facts, t, 'en'), cardText(null, t, 'en')]).toEqual([null, null])
  })
})

describe('how it is', () => {
  const say = (m: Machine) => {
    const { tone, key: k, values } = stateOf(m, NOW, 'en')
    return [tone, t(k, values)]
  }
  const ago = (ms: number) => new Date(NOW - ms).toISOString()

  test('the state of each row, as the target shows it; what keeps it from working is said first', () => {
    expect(say(machine())).toEqual(['good', 'Works'])
    expect(say(machine({ state: 'away', awaySince: ago(12 * 60_000) }))).toEqual(['bad', 'Away for 12 min'])
    expect(say(machine({ state: 'paused' }))).toEqual(['quiet', 'Paused'])
    expect(say(machine({ state: 'paused', awaySince: ago(3 * 3_600_000 + 300_000) }))).toEqual(['bad', 'Paused, away for 3 hr 5 min'])
    expect(say(machine({ state: 'outdated' }))).toEqual(['bad', 'Program too old'])
    expect(say(machine({ isReady: false }))).toEqual(['busy', 'Getting ready'])
    expect(say(machine({ isReady: false, update: { state: 'current', version: null, at: null, problem: 'no space left on device' } }))).toEqual(['bad', 'No image yet'])
    expect(say(machine({ notice: { kind: 'clock', at: ago(0) }, isReady: false }))).toEqual(['bad', 'Clock is wrong'])
    expect(say(machine({ notice: { kind: 'full', at: ago(0) } }))).toEqual(['bad', 'Disk is full'])
    // a copy of its certificate was refused: the machine itself works
    expect(say(machine({ notice: { kind: 'copy', at: ago(0) } }))).toEqual(['good', 'Works'])
  })

  test('how long it is away', () => {
    expect([1, 45, 600, 86_399, 86_400, 5 * 86_400].map((s) => awayText(ago(s * 1000), NOW, 'en'))).toEqual(['1 sec', '45 sec', '10 min', '23 hr 59 min', '1 day', '5 days'])
    // two clocks that do not agree: never "0" and never less
    expect(awayText(ago(-5_000), NOW, 'en')).toBe('1 sec')
  })

  test('the bar shows what is used the most, and nothing of a machine that is away', () => {
    expect(loadOf(machine())).toEqual({ part: 'processors', percent: 62 })
    expect(loadOf(machine({ load: { processors: 2, memory: 88, disk: 88, diskFreeGiB: 1 } }))).toEqual({ part: 'memory', percent: 88 })
    expect(loadOf(machine({ awaySince: ago(60_000) }))).toBeNull()
    expect(loadOf(machine({ load: null }))).toBeNull()
  })

  test('the page looks often while a machine gets ready or takes a version, not while it is away', () => {
    expect([machine(), machine({ isReady: false }), machine({ update: { state: 'updating', version: '1.9.0', at: null, problem: null } }), machine({ state: 'away', isReady: false })].map(isOnItsWay)).toEqual([false, true, true, false])
  })

  test('what to do about it, each in words that exist', () => {
    const at = ago(3_600_000)
    const of = (over: Partial<Machine>, newest: string | null = '1.8.0') => adviceOf(machine(over), newest, 'en').map((a) => [a.id, a.tone, t(a.key, a.values)] as const)
    expect(of({})).toEqual([])
    const all = [
      of({ notice: { kind: 'copy', at } }), of({ notice: { kind: 'clock', at } }), of({ notice: { kind: 'full', at } }), of({ state: 'outdated' }), of({ isReady: false }),
      of({ isReady: false, update: { state: 'current', version: null, at: null, problem: 'x' } }), of({ update: { state: 'went_back', version: '1.9.0', at, problem: 'it did not start' } }),
      of({ update: { state: 'waiting', version: '1.9.0', at, problem: null } }), of({ update: { state: 'waiting', version: '1.9.0', at: null, problem: null } }),
      of({ update: { state: 'updating', version: '1.9.0', at: null, problem: null } }), of({ update: { state: 'off', version: null, at: null, problem: null } }, '1.10.0'),
    ]
    expect(all.map((a) => a.map(([one, tone]) => `${one} ${tone}`))).toEqual([['copy bad'], ['clock bad'], ['full bad'], ['outdated bad'], ['image info'], ['image bad'], ['went-back bad'], ['waiting info'], ['waiting info'], ['updating info'], ['off info']])
    for (const [, , text] of all.flat()) expect(text).not.toMatch(/web\.settings|\{\{|undefined/)
    expect(of({ update: { state: 'went_back', version: '1.9.0', at, problem: 'x' } })[0]![2]).toContain('The machine went back to 1.8.0 by itself')
    // a machine that is away is not "fetching", and one without updates of its own that is the newest has nothing to do
    expect(of({ state: 'away', awaySince: at, isReady: false })).toEqual([])
    expect(of({ update: { state: 'off', version: null, at: null, problem: null } })).toEqual([])
  })

  test('versions are compared as numbers', () => {
    expect([isOlder('1.9.0', '1.10.0'), isOlder('1.10.0', '1.9.0'), isOlder('1.8.0', '1.8.0'), isOlder('0.9.9', '1.0.0')]).toEqual([true, false, false, true])
  })
})

test('the search looks at the name, the labels, the system and the cards', () => {
  const gpu = withCards([GPU], { name: 'gpu-01', labels: ['warm'] })
  for (const text of ['GPU', 'rtx', 'warm gpu', 'debian']) expect([text, matchesMachine(gpu, text)]).toEqual([text, true])
  for (const text of ['build', 'gpu cold']) expect([text, matchesMachine(gpu, text)]).toEqual([text, false])
  expect(chosenOf([gpu], gpu.id)).toBe(gpu)
  expect(chosenOf([gpu], id(77))).toBeNull()
})

test('a refusal says what to do', () => {
  const refused = (status: number, code: PlatformErrorCode, details?: unknown) => machineProblem(new PlatformApiError({ status, code, message: 'English for a log', details, routeId: 'machines.update' }))
  expect(refused(409, 'conflict', { reason: 'name_taken' }).key).toEndWith('nameTaken')
  expect(refused(400, 'confirm_mismatch').key).toEndWith('nameMismatch')
  expect(refused(409, 'limit_reached', { what: 'keys', limit: 50 })).toEqual({ key: 'web.settings.machines.problem.tooManyKeys', values: { limit: 50 } })
  expect(refused(409, 'limit_reached', { what: 'machines', limit: 500 }).key).toEndWith('tooMany')
  expect(refused(409, 'limit_reached', { what: 'people', limit: 500 }).key).toEndWith('tooManyPeople')
  expect(refused(404, 'not_found')).toMatchObject({ key: 'web.settings.machines.problem.gone', gone: true })
  expect(refused(403, 'forbidden').notAllowed).toBe(true)
  expect(refused(403, 'feature_disabled').key).toBe('web.flags.disabled')
  for (const one of ['nameTaken', 'nameMismatch', 'tooManyKeys', 'tooMany', 'tooManyPeople', 'gone']) expect(words[`web.settings.machines.problem.${one}`]).toBeTruthy()
})

test('every system, way and part of the load has words', () => {
  for (const k of [...Object.values(SYSTEM_KEYS), ...Object.values(ISOLATION_KEYS), ...Object.values(LOAD_KEYS), ...Object.values(PAIR_WAY_KEYS)]) expect(words[k], k).toBeTruthy()
})

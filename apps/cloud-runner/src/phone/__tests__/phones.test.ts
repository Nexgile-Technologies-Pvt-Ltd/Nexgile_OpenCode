import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { PHONE_LIMITS, PHONE_MESSAGES, type PhonesState } from '@nexgile/shared/protocol'
import { LayerError } from '../../layers/layer.ts'
import { phonePlace } from '../place.ts'
import { FIRST_START_BYTES } from '../program.ts'
import { NOTES, MB, person, until, world, type World, type WorldOptions } from './support.ts'

const mia = person('mia')
const tom = person('tom')
let w: World
afterEach(async () => { await w?.end() })

const begin = async (options?: WorldOptions): Promise<PhonesState[]> => {
  w = await world(options)
  const states: PhonesState[] = []
  w.phones.onState(state => states.push(state))
  return states
}
const isUp = (id = 'phone-1') => w.phones.state().phones.find(one => one.id === id)?.status === 'running'

describe('whether there can be one', () => {
  test('without virtualisation, and on ARM, it says why', async () => {
    const place = phonePlace({ arch: 'x64', kvm: '/nowhere/kvm' })
    expect(place.reason).toContain('does not pass on the virtualisation')
    expect(phonePlace({ arch: 'arm64' }).reason).toContain('ARM')
    expect(phonePlace({ arch: 'x64', kvm: '/dev/null' })).toEqual({ reason: null, devices: ['/dev/null'], isSlow: false })
    expect(phonePlace({ arch: 'x64', kvm: '/nowhere/kvm', trial: 'without-kvm' })).toEqual({ reason: null, devices: [], isSlow: true })
    await begin({ place })
    expect(w.phones.state()).toEqual({ status: 'not-here', reason: place.reason!, phones: [] })
    await expect(w.phones.start('android-15', mia)).rejects.toThrow(place.reason!)
    expect(w.phones.facts()).toEqual({ reason: place.reason! })
  })

  test('a workspace with little memory, one whose licence nobody accepted, and one with the switch off offer none', async () => {
    await begin({ memoryMb: PHONE_LIMITS.memoryMb - 1 })
    expect(w.phones.state().status).toBe('too-small')
    await expect(w.phones.start('android-15', mia)).rejects.toThrow(PHONE_MESSAGES.tooSmall)
    await w.end()

    const states = await begin()
    w.phones.setOffer(true, false)
    expect(states.at(-1)!.status).toBe('licence')
    await expect(w.phones.start('android-15', mia)).rejects.toThrow(PHONE_MESSAGES.licence)
    expect(existsSync(join(w.folder, 'home/.android/sdk/licenses/android-sdk-license'))).toBe(false)
    w.phones.setOffer(true, true)
    expect(readFileSync(join(w.folder, 'home/.android/sdk/licenses/android-sdk-license'), 'utf8')).toBe('\n24333f8a63b6825ea9c5514f83c2829b004d1fee')

    w.phones.setOffer(false, true)
    expect(w.phones.state().status).toBe('off')
    expect(w.phones.facts()).toBeNull()
    await expect(w.phones.start('android-15', mia)).rejects.toThrow(PHONE_MESSAGES.off)
    expect(w.did).toEqual([])
  })

  test('phones that run end when the switch goes off, or the licence is taken back', async () => {
    await begin()
    await w.phones.start('android-15', mia)
    await until(() => isUp())
    w.phones.setOffer(true, false)
    await until(() => w.running.size === 0)
    expect(w.phones.state().phones).toEqual([])
  })
})

describe('a start', () => {
  test('the tools come once, and the state says how far', async () => {
    const states = await begin({ isFetched: false, fetch: async (_layer, tell) => { tell(50); await Bun.sleep(1); tell(100) } })
    await w.phones.start('android-15', mia)
    await until(() => isUp())
    expect(w.did).toEqual(['fetch android-emulator', 'fetch android-platform-tools', 'fetch android-15', 'start phone-1 android-15'])
    const percents = states.flatMap(({ phones: [one] }) => (one?.status === 'fetching' ? [one.percent!] : []))
    expect(percents).toEqual([...percents].sort((a, b) => a - b))
    expect(percents.at(-1)!).toBeGreaterThan(90)
    expect(states.some(({ phones: [one] }) => one?.status === 'starting')).toBe(true)
    expect(readlinkSync(join(w.folder, 'data/tools/system-images/android-15'))).toBe(join(w.folder, 'layers/android-15'))

    // Another system needs only its own picture. The sandbox of the phone that runs has the folder of the tools: it is still the same one
    const tools = () => [join(w.folder, 'data/tools'), join(w.folder, 'data/tools/system-images')].map(folder => statSync(folder).ino)
    const before = tools()
    await w.phones.start('android-11', mia)
    await until(() => isUp('phone-2'))
    expect(w.did.slice(4)).toEqual(['fetch android-11', 'start phone-2 android-11'])
    expect(tools()).toEqual(before)
    expect(readdirSync(join(w.folder, 'data/tools/system-images')).sort()).toEqual(['android-11', 'android-15'])
    expect(w.phones.state().phones.map(({ id, system }) => [id, system])).toEqual([['phone-1', 'android-15'], ['phone-2', 'android-11']])
    await expect(w.phones.start('android-15', mia)).rejects.toThrow(PHONE_MESSAGES.tooMany)
  })

  test.each([
    ['disk_full', 'no space left', 'has no room for the Android tools: no space left.'],
    ['not_reached', 'the proxy refused it', 'needs dl.google.com'],
    ['wrong_sum', 'got abc', 'not what Google gives out, so it was thrown away'],
  ] as const)('tools that do not come (%s): it says what to do', async (problem, message, said) => {
    await begin({ isFetched: false, fetch: () => Promise.reject(new LayerError(problem, message)) })
    await w.phones.start('android-15', mia)
    await until(() => w.phones.state().ended !== undefined)
    expect(w.phones.state()).toMatchObject({ status: 'ready', phones: [], ended: { how: 'failed', reason: expect.stringContaining(said) } })
  })

  test('without the memory or the disk for it, nothing is fetched', async () => {
    let free = PHONE_LIMITS.freeMb - 1
    let disk = 100 * 2 ** 30
    await begin({ isFetched: false, freeMemoryMb: () => free, freeDiskBytes: () => disk })
    await expect(w.phones.start('android-15', mia)).rejects.toThrow(`A phone needs 3200 MB of free memory, and this workspace has ${free} MB free. End what you do not need`)
    free = 8_000
    disk = FIRST_START_BYTES
    await expect(w.phones.start('android-15', mia)).rejects.toThrow(/needs 10\.\d GB of free disk for its start, and this workspace has 7\.2 GB free/)
    expect(w.did).toEqual([])
    expect(w.phones.state().phones).toEqual([])
  })

  test('in a workspace that never had one the free disk is read all the same', async () => {
    await begin({ freeDiskBytes: undefined })
    rmSync(join(w.folder, 'data'), { recursive: true, force: true })
    // On a machine with little room it says that, in words
    const refused = await w.phones.start('android-15', mia).then(() => '', (error: Error) => error.message)
    expect(refused).toMatch(/^$|of free disk for its start/)
    expect(existsSync(join(w.folder, 'data'))).toBe(true)
  })

  test('the memory of one that still starts is counted for the next', async () => {
    await begin({ freeMemoryMb: () => PHONE_LIMITS.freeMb * 2 - 1, bootMs: 60_000 })
    await w.phones.start('android-15', mia)
    await expect(w.phones.start('android-15', mia)).rejects.toThrow('beside the phone that runs')
  })

  test('two people press Start at the same time: one phone each at most, and never a third', async () => {
    await begin()
    const all = await Promise.allSettled([w.phones.start('android-15', mia), w.phones.start('android-15', tom), w.phones.start('android-15', tom)])
    expect(all.map(({ status }) => status)).toEqual(['fulfilled', 'fulfilled', 'rejected'])
    await until(() => isUp('phone-1') && isUp('phone-2'))
  })

  test('of two one breaks: the other goes on, and the state says that one did; one that was ended by hand is not worth a word', async () => {
    await begin()
    for (const system of ['android-15', 'android-11'] as const) await w.phones.start(system, mia)
    await until(() => isUp('phone-1') && isUp('phone-2'))
    w.die(1, 'Segmentation fault\n')
    expect(w.phones.state()).toMatchObject({ phones: [{ id: 'phone-1' }], ended: { how: 'failed' } })
    await w.phones.start('android-11', mia)
    expect(w.phones.state().ended).toBeUndefined()
    await until(() => isUp('phone-2'))
    expect(await w.phones.stop('phone-2', mia)).toMatchObject({ phones: [{ id: 'phone-1' }] })
    expect(w.phones.state().ended).toBeUndefined()
  })

  test('one that never comes up is ended and says so', async () => {
    await begin({ bootMs: 60_000, timeScale: 0.001 })
    await w.phones.start('android-15', mia)
    await until(() => w.phones.state().ended !== undefined)
    expect(w.phones.state().ended).toMatchObject({ how: 'hung', reason: expect.stringContaining('did not start in') })
    expect(w.did).toContain('stop phone-1')
  })

  test('a person who may only watch starts none', async () => {
    await begin()
    await expect(w.phones.start('android-15', person('vic', { role: 'viewer' }))).rejects.toThrow()
    expect(w.did).toEqual([])
  })
})

describe('what is on it', () => {
  test('an app that a person installs from the terminal is named, also after the next start, and no longer once it is removed', async () => {
    await begin()
    await w.phones.start('android-15', mia)
    await until(() => isUp())
    const line = () => w.phones.state().phones[0]?.installed
    expect(line()).toBeUndefined()
    await w.phones.watch('phone-1', {}, mia)
    w.running.get(0)!.shell('cmd package install -r -t -S 1', Buffer.from(readFileSync(w.apk('a.apk'))))
    await until(() => line() !== undefined)
    expect(line()).toEqual({ app: 'com.example.notes' })
    w.running.get(0)!.shell('am start -n com.example.notes/.MainActivity')
    await until(() => w.phones.state().phones[0]!.app === 'com.example.notes')

    await w.phones.stop('phone-1', mia)
    await w.phones.start('android-15', mia)
    await until(() => isUp() && line() !== undefined)
    await w.phones.watch('phone-1', {}, mia)
    w.running.get(0)!.shell('pm uninstall com.example.notes')
    await until(() => line() === undefined)
  })

  test('who watches sees which apps are there: an app is described once for each installation, and a slow phone is asked seldom', async () => {
    await begin()
    await w.phones.start('android-15', mia)
    await until(() => isUp())
    await w.phones.watch('phone-1', {}, mia)
    const phone = w.running.get(0)!
    const asked = (start: string) => phone.heard.filter(line => line.startsWith(start)).length
    phone.shell('cmd package install -r -t -S 1', Buffer.from(readFileSync(w.apk('a.apk'))))
    await until(() => w.phones.state().phones[0]?.installed !== undefined)
    const looks = asked('cmd package list')
    await until(() => asked('cmd package list') >= looks + 2)
    expect(asked('dumpsys package')).toBe(1)

    phone.slowMs = 100
    await Bun.sleep(400)
    const before = asked('cmd package list')
    await Bun.sleep(1_500)
    expect(asked('cmd package list') - before).toBeLessThanOrEqual(2)
  })
})

describe('its end', () => {
  test('nobody used it for 10 minutes: it ends, and its apps are there again at the next start', async () => {
    await begin({ hasClock: true })
    await w.phones.start('android-15', mia)
    await until(() => isUp())
    const phone = w.running.get(0)!
    expect(phone.shell('cmd package install -r -t -S 1', Buffer.from(readFileSync(w.apk('a.apk')))).out).toBe('Success\n')
    w.clock!.pass(PHONE_LIMITS.unusedMs * 0.02 - 1)
    await Bun.sleep(250)
    expect(isUp()).toBe(true)
    w.clock!.pass(2)
    await until(() => w.phones.state().phones.length === 0)
    expect(w.phones.state().ended).toEqual({ how: 'unused' })
    await until(() => w.running.size === 0)
    await w.phones.start('android-15', mia)
    await until(() => isUp())
    expect(w.running.get(0)!.shell('dumpsys package packages').out).toContain('Package [com.example.notes]')
  })

  test('Android says that it started while its services are gone: the phone waits for them', async () => {
    await begin({ isRestarting: true })
    await w.phones.start('android-15', mia)
    await until(() => w.running.has(0))
    await Bun.sleep(300)
    expect(w.phones.state().phones[0]).toMatchObject({ status: 'starting' })
    w.running.get(0)!.isRestarting = false
    await until(() => isUp())
  })

  test('a phone that holds its Wi-Fi for switched off is told to join it before it counts as on, and one that joins by itself is told nothing', async () => {
    const told = () => w.running.get(0)!.heard.filter(line => line.includes('connect-network'))
    await begin({ isRestarting: true })
    await w.phones.start('android-15', mia)
    await until(() => w.running.has(0))
    w.running.get(0)!.joinsWifi = false
    w.running.get(0)!.isRestarting = false
    await until(() => isUp(), 12_000)
    expect(w.running.get(0)!.shell('ip route get 10.0.2.2').code).toBe(0)
    expect(told()).toHaveLength(1)
    await w.end()

    await begin()
    await w.phones.start('android-15', mia)
    await until(() => isUp())
    expect(told()).toEqual([])
  }, 20_000)

  test('one that is in its Wi-Fi without a way out of it, as on a busy machine, leaves it and joins again', async () => {
    await begin()
    await w.phones.start('android-15', mia)
    await until(() => isUp())
    const phone = w.running.get(0)!
    await w.phones.act('phone-1', { do: 'network', on: false }, mia)
    phone.isWayLost = true
    await w.phones.act('phone-1', { do: 'network', on: true }, mia)
    expect(phone.shell('ip route get 10.0.2.2').code).toBe(0)
    expect(phone.heard.filter(line => line.includes('set-wifi-enabled disabled') && line.endsWith('connect-network AndroidWifi open'))).toHaveLength(1)
  })

  test('without the help of the processor Android is told once to be patient with itself, and with it never', async () => {
    await begin({ place: { reason: null, devices: [], isSlow: true }, isRestarting: true })
    await w.phones.start('android-15', mia)
    await until(() => w.running.has(0))
    await Bun.sleep(200)
    w.running.get(0)!.isRestarting = false
    await until(() => isUp())
    expect(w.running.get(0)!.asRoot).toEqual([expect.stringContaining('setprop ro.hw_timeout_multiplier 50 && ')])
    await w.end()

    await begin()
    await w.phones.start('android-15', mia)
    await until(() => isUp())
    expect(w.running.get(0)!.asRoot).toEqual([])
  })

  test('the emulator ends by itself: its last words, and another can start', async () => {
    await begin()
    await w.phones.start('android-15', mia)
    await until(() => isUp())
    w.die(0, 'INFO    | storing\nFATAL   | Not enough space to create userdata partition.\n')
    expect(w.phones.state()).toMatchObject({ phones: [], ended: { how: 'failed', reason: 'The emulator ended: Not enough space to create userdata partition.' } })
    await w.phones.start('android-15', mia)
    await until(() => isUp())
    expect(w.phones.state().ended).toBeUndefined()
  })

  test('the machine ends the emulator because its memory ran out: that is the reason, whatever it wrote before', async () => {
    await begin()
    await w.phones.start('android-15', mia)
    await until(() => isUp())
    w.die(0, 'ERROR   | HTTP proxy handshake failed\n', 'SIGKILL')
    expect(w.phones.state().ended).toMatchObject({ how: 'failed', reason: expect.stringMatching(/^The machine ended the emulator, most likely because its memory ran out\./) })
  })

  test('one that does not answer any more is ended after a minute', async () => {
    await begin()
    await w.phones.start('android-15', mia)
    await until(() => isUp())
    w.running.get(0)!.isHanging = true
    await until(() => w.phones.state().phones.length === 0)
    expect(w.phones.state().ended).toEqual({ how: 'hung', reason: 'The phone did not answer for a minute, so it was ended.' })
  })

  test('the ports of the phones are open to commands while one runs, and those of the workspace to the phones', async () => {
    await begin({ workspacePorts: async () => [3000, 8080] })
    const [ports, own] = [join(w.folder, 'files/shared'), join(w.folder, 'files/own')]
    const portsIn = (folder: string) => (readdirSync(folder, { recursive: true }) as string[]).map(name => name.split(/[\\/]/).at(-1)!).filter(name => /^\d+$/.test(name)).map(Number).sort((a, b) => a - b)
    expect(portsIn(ports)).toEqual([])
    await w.phones.start('android-15', mia)
    await until(() => isUp() && portsIn(own).length > 0)
    expect(portsIn(ports)).toEqual([5037, 5554, 5555])
    expect(portsIn(own)).toEqual([3000, 8080])
    await w.phones.stop('phone-1', mia)
    expect(portsIn(ports)).toEqual([])
    expect(portsIn(own)).toEqual([])
  })
})

describe('a person', () => {
  test('presses its buttons, and the state says how it is set', async () => {
    const states = await begin()
    await w.phones.start('android-15', mia)
    await until(() => isUp())
    const now = () => w.phones.state().phones[0]!
    expect(now()).toMatchObject({ size: { width: 720, height: 1280 }, isTurned: false, isDark: false, hasNetwork: true, language: 'en-US' })
    await w.phones.act('phone-1', { do: 'dark', on: true }, mia)
    expect(now().isDark).toBe(true)
    await w.phones.act('phone-1', { do: 'network', on: false }, mia)
    expect(now().hasNetwork).toBe(false)
    const reaches = () => w.running.get(0)!.shell('ip route get 10.0.2.2').code === 0
    expect(reaches()).toBe(false)
    await w.phones.act('phone-1', { do: 'network', on: true }, mia)
    expect(now().hasNetwork).toBe(true)
    // it finds its network a moment after flight mode is off, and is "on" only then
    expect(reaches()).toBe(true)
    await w.phones.act('phone-1', { do: 'language', language: 'de-DE' }, mia)
    expect(now().language).toBe('de-DE')
    // Android speaks it after its services started again, and only then is the phone free again
    const device = w.running.get(0)!
    expect([device.language, device.isRestarting]).toEqual(['de-DE', false])
    // the one it has already costs no start
    const began = device.asRoot.length
    await w.phones.act('phone-1', { do: 'language', language: 'de-DE' }, mia)
    expect(device.asRoot.length).toBe(began)
    await w.phones.act('phone-1', { do: 'place', latitude: -33.86, longitude: 151.2 }, mia)
    expect(w.running.get(0)!.placeNow).toEqual({ latitude: -33.86, longitude: 151.2 })
    const frames: { width: number; height: number }[] = []
    w.phones.onFrame((_client, _id, frame) => { frames.push(frame); w.phones.frameAck('phone-1', frame.seq, mia) })
    await w.phones.watch('phone-1', {}, mia)
    await until(() => frames.length > 0)
    expect([frames[0]!.width, frames[0]!.height]).toEqual([720, 1280])
    await w.phones.act('phone-1', { do: 'turn' }, mia)
    await until(() => now().isTurned && frames.at(-1)!.width === 1280)
    expect(now().size).toEqual({ width: 1280, height: 720 })
    expect(states.length).toBeGreaterThan(6)
  })

  test('sees each turn at once, also of an app that stays upright, for which the phone sends no new picture', async () => {
    await begin()
    await w.phones.start('android-15', mia)
    await until(() => isUp())
    const phone = w.running.get(0)!
    phone.shell('cmd package install -r -t', Buffer.from(JSON.stringify({ ...NOTES, stays: 0 })))
    phone.shell(`am start -W -n ${NOTES.package}/.MainActivity`)
    const frames: { width: number; height: number }[] = []
    w.phones.onFrame((_client, _id, frame) => { frames.push(frame); w.phones.frameAck('phone-1', frame.seq, mia) })
    await w.phones.watch('phone-1', {}, mia)
    for (const width of [720, 1280, 720, 1280]) {
      await until(() => frames.at(-1)?.width === width)
      expect(w.phones.state().phones[0]!.size.width).toBe(width)
      await w.phones.act('phone-1', { do: 'turn' }, mia)
    }
  })

  test('takes it over: only their input counts then, and an agent waits', async () => {
    await begin()
    await w.phones.start('android-15', mia)
    await until(() => isUp())
    w.phones.takeover('phone-1', 'take-over', mia)
    expect(w.phones.state().phones[0]!.holder).toMatchObject({ name: 'mia' })
    await expect(w.phones.act('phone-1', { do: 'dark', on: true }, tom)).rejects.toThrow('mia')
    await expect(w.phones.stop('phone-1', tom)).rejects.toThrow('mia')
    await w.phones.act('phone-1', { do: 'dark', on: true }, mia)
    w.phones.takeover('phone-1', 'give-back', mia)
    expect(w.phones.state().phones[0]!.holder).toBeUndefined()
    await w.phones.act('phone-1', { do: 'dark', on: false }, tom)
  })

  test('one that is not there any more, and one that starts, say so', async () => {
    await begin({ bootMs: 60_000 })
    await expect(w.phones.act('phone-1', { do: 'home' }, mia)).rejects.toThrow(PHONE_MESSAGES.gone)
    await w.phones.start('android-15', mia)
    await expect(w.phones.act('phone-1', { do: 'home' }, mia)).rejects.toThrow(PHONE_MESSAGES.gone)
    expect(() => w.phones.takeover('phone-1', 'take-over', mia)).toThrow(PHONE_MESSAGES.gone)
    expect(await w.phones.input('phone-2', [], mia)).toMatchObject({ accepted: false })
    // It can be ended while it starts
    await w.phones.stop('phone-1', mia)
    expect(w.phones.state()).toMatchObject({ phones: [], ended: { how: 'stopped' } })
  })

  test('its memory is said', async () => {
    await begin()
    await w.phones.start('android-15', mia)
    await until(() => w.phones.state().phones[0]?.memoryBytes === 1_500 * MB)
  })
})

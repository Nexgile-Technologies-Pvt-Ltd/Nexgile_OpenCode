/** MCH-11: an iPhone in the Phone panel and for the agents (`../ios/`), over a made-up Xcode (`fixtures/xcrun.ts`) and a made-up screen; the same with Apple's own stands in `ios-real.test.ts`, which a Mac runs. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PhoneToolChat } from '@nexgile/shared/agent/phone-tool'
import sharp from 'sharp'
import { setLogWriters } from '../../log.ts'
import { symbolOfNamedKey } from '../../screen/keys.ts'
import { startHands } from '../../screen/own/hands.ts'
import { keyOf } from '../../screen/own/keys.ts'
import { macPhones } from '../ios/index.ts'
import { crashOf, Iphone, KEYS } from '../ios/iphone.ts'
import { screenOfParts } from '../ios/parts.ts'
import type { SaidPart } from '../../screen/own/parts.ts'
import { SimctlError, whyNot } from '../ios/simctl.ts'
import type { WorkspacePhones } from '../phones.ts'
import { PhoneTool } from '../tool.ts'
import { person, until } from './support.ts'

const CALLER = person('anna')

const world = mkdtempSync(join(tmpdir(), 'made-up-xcode-'))
const file = (name: string) => join(world, name)
const program = (name: string, line: string) => { writeFileSync(file(name), `#!/bin/sh\n${line}\n`, { mode: 0o755 }); return file(name) }
const xcrun = program('xcrun', `exec ${process.execPath} ${join(import.meta.dir, 'fixtures/xcrun.ts')} ${world} "$@"`)
const plutil = program('plutil', 'for last; do :; done; if [ "$last" = - ]; then exec cat; else exec cat "$last"; fi')
const IOS = (version: string) => ({ identifier: `com.apple.CoreSimulator.SimRuntime.iOS-${version.replace('.', '-')}`, version, name: `iOS ${version}`, platform: 'iOS', isAvailable: true, supportedDeviceTypes: ['iPhone 9', 'iPhone 16', 'iPhone 16 Pro Max', 'iPad Air'].map((name) => ({ name, identifier: `com.apple.CoreSimulator.SimDeviceType.${name.replaceAll(' ', '-')}` })) })
const xcode = (more: object = {}) => writeFileSync(file('xcode.json'), JSON.stringify({ runtimes: [IOS('17.5'), { ...IOS('18.2') }, { ...IOS('19.0'), isAvailable: false }], bootMs: 0, crashes: ['com.example.broken'], ...more }))
// the phone's screen stands at 100, 50 on that of the Mac, half as large as its picture of 786 x 1704
const FRAME = { x: 100, y: 50, width: 393, height: 852 }
const at = (x: number, y: number, width: number, height: number) => ({ x: FRAME.x + x, y: FRAME.y + y, width, height })
const PARTS: SaidPart[] = [
  { role: 'AXHeading', label: 'Notes', box: at(20, 60, 100, 30) },
  { role: 'AXButton', label: 'Add', id: 'add', box: at(340, 60, 40, 30) },
  { role: 'AXTextField', label: 'Title', value: 'Milk', isFocused: true, box: at(20, 120, 300, 40) },
  { role: 'AXTextField', subrole: 'AXSecureTextField', label: 'Code', value: '••••', box: at(20, 180, 300, 40) },
  { role: 'AXGroup', box: at(0, 0, 393, 852) },
  { role: 'AXStaticText', value: 'far below', box: at(20, 2000, 300, 40) },
]
const says = (more: object = {}) => writeFileSync(file('says.json'), JSON.stringify({ why: '', width: 1440, height: 900, blue: 0, windows: [], clipboard: '', phones: { 'phone-1': { frame: FRAME, parts: PARTS }, 'phone-2': { frame: FRAME, parts: [] } }, ...more }))
const lines = (name: string) => (existsSync(file(name)) ? readFileSync(file(name), 'utf8').trim().split('\n') : [])
const app = (name: string, info: object = {}) => {
  mkdirSync(file(`${name}.app`), { recursive: true })
  writeFileSync(file(`${name}.app/Info.plist`), JSON.stringify({ CFBundleIdentifier: `com.example.${name}`, CFBundleExecutable: name, DTPlatformName: 'iphonesimulator', ...info }))
  return file(`${name}.app`)
}
const all: WorkspacePhones[] = []
let shown: string[][] = []
let simulator: ReturnType<typeof spawn> | undefined
async function phonesOn(made: object = {}, timeScale = 0.01) {
  const phones = await macPhones({
    folder: file('phones'), homeDir: world, timeScale,
    made: {
      xcrun, plutil, freeDiskBytes: () => 50 * 2 ** 30, reports: file('reports'),
      startHands: () => startHands('macos', world, [process.execPath, join(import.meta.dir, '../../screen/__tests__/fixtures/own-screen.ts'), world]),
      simulator: (args) => { shown.push(args); return (simulator = spawn('sleep', ['600'], { stdio: 'ignore' })) },
      ...made,
    },
  })
  all.push(phones)
  phones.setOffer(true, false)
  return phones
}
const chat: PhoneToolChat = { goOn: () => true, fileOf: (path) => (existsSync(path) ? path : null), filmFolder: world }

beforeAll(async () => {
  for (const [name, background] of [['light', '#ffffff'], ['dark', '#101010']] as const) await sharp({ create: { width: 1179, height: 2556, channels: 3, background } }).png().toFile(file(`${name}.png`))
})
beforeEach(() => {
  for (const name of ['did', 'asked', 'phones', 'reports']) rmSync(file(name), { recursive: true, force: true })
  shown = []
  xcode()
  says()
})
afterAll(async () => {
  await Promise.all(all.map((phones) => phones.shutdown()))
  rmSync(world, { recursive: true, force: true })
})

describe('whether there can be an iPhone', () => {
  test('without Xcode, without somebody signed in and without the consents the page says what to do, and it comes by itself', async () => {
    xcode({ runtimes: [] })
    const phones = await phonesOn()
    expect(phones.state()).toMatchObject({ status: 'not-here', systems: ['iphone'], reason: expect.stringContaining('has no Xcode with a simulator') })
    expect(phones.facts()).toEqual({ isIphone: true, reason: expect.stringContaining('no Xcode') })
    await expect(phones.start('iphone', CALLER)).rejects.toThrow('no Xcode')
    xcode()
    for (const [why, words] of [['nobody', 'nobody was signed in'], ['consent-control', 'Accessibility']] as const) {
      says({ why })
      await until(() => phones.state().reason?.includes(words) === true)
    }
    says()
    await until(() => phones.state().status === 'ready')
    // nobody has to accept Android's licence for it
    expect(phones.state()).toEqual({ status: 'ready', systems: ['iphone'], phones: [] })
    await expect(phones.start('android-15', CALLER)).rejects.toThrow('An Android phone runs in a workspace on Linux')
    phones.setOffer(false, false)
    expect(phones.state().status).toBe('off')
    expect(phones.facts()).toBeNull()
  })

  test('a Mac that was just started: nobody is told that it has no Xcode, the workspace does not wait for it, and the phones come by themselves', async () => {
    xcode({ silentMs: 5_000 })
    const began = performance.now()
    const phones = await phonesOn({}, 1)
    expect(performance.now() - began).toBeLessThan(4_800)
    expect(phones.state()).toMatchObject({ status: 'not-here', reason: expect.stringContaining('has not answered yet') })
    await expect(phones.start('iphone', CALLER)).rejects.toThrow('has not answered yet')
    await until(() => phones.state().status === 'ready', 10_000)
  }, 30_000)

  test('an Xcode that does not answer within its time is asked again', async () => {
    xcode({ silentMs: 60_000 })
    const phones = await phonesOn()
    await Bun.sleep(2_500)
    expect(phones.state()).toMatchObject({ status: 'not-here', reason: expect.stringContaining('has not answered yet') })
    xcode()
    await until(() => phones.state().status === 'ready', 10_000)
  }, 30_000)

  test('a Mac without room on its disk is told before anything starts', async () => {
    const phones = await phonesOn({ freeDiskBytes: () => 2 ** 30 })
    await expect(phones.start('iphone', CALLER)).rejects.toThrow('needs 5 GB of free disk for its start, and this Mac has 1.0 GB free')
    expect(lines('did').some((line) => line.startsWith('create'))).toBe(false)
  })
})

describe('an iPhone', () => {
  test('from its start to its end: the newest one with the newest system that is there; at its next start it is the same one', async () => {
    const phones = await phonesOn()
    await phones.start('iphone', CALLER)
    await until(() => phones.state().phones[0]?.status === 'running')
    expect(phones.state().phones[0]).toMatchObject({ id: 'phone-1', system: 'iphone', size: { width: 786, height: 1704 }, isTurned: false, isDark: false, hasNetwork: true, language: 'en-US' })
    expect(lines('did').find((line) => line.startsWith('create'))).toBe('create phone-1 com.apple.CoreSimulator.SimDeviceType.iPhone-16 com.apple.CoreSimulator.SimRuntime.iOS-18-2')
    // one program of Apple's for all phones of the workspace, which looks into the workspace's own folder
    await phones.start('iphone', CALLER)
    await until(() => phones.state().phones[1]?.status === 'running')
    expect(shown.length).toBe(1)
    expect(shown[0]).toContain(file('phones/devices'))
    await expect(phones.start('iphone', CALLER)).rejects.toThrow('Two phones run already')
    await phones.stop('phone-2', CALLER)
    await phones.stop('phone-1', CALLER)
    await until(() => lines('did').filter((line) => line.startsWith('shutdown')).length === 2)
    await phones.start('iphone', CALLER)
    await until(() => phones.state().phones[0]?.status === 'running')
    expect(lines('did').filter((line) => line.startsWith('create')).length).toBe(2)
    // somebody closes Apple's program at the Mac
    simulator!.kill()
    await until(() => phones.state().phones.length === 0)
    expect(phones.state().ended).toEqual({ how: 'failed', reason: expect.stringContaining('Apple\'s simulator was closed or ended by itself') })
  }, 20_000)

  test('one that never gets ready is ended after ten minutes, and the log has the last words of Apple', async () => {
    const said: string[] = []
    const restore = setLogWriters({ info: () => undefined, warn: () => undefined, error: (line) => said.push(line) })
    try {
      xcode({ bootError: 'Unable to lookup in current state: Booting' })
      const phones = await phonesOn({}, 0.002)
      await phones.start('iphone', CALLER)
      await until(() => phones.state().ended !== undefined)
      expect(phones.state().ended).toEqual({ how: 'hung', reason: 'The phone did not start in 1 minutes, so it was ended.' })
      expect(said.find((line) => line.includes('phone.ended'))).toContain('so it was ended. Last: Unable to lookup in current state: Booting')
    } finally {
      restore()
    }
  }, 20_000)

  test('a person touches, drags, turns the wheel and writes; its pictures come while they look', async () => {
    const phones = await phonesOn()
    await phones.start('iphone', CALLER)
    await until(() => phones.state().phones[0]?.status === 'running')
    const frames: string[] = []
    let part = 1
    phones.onFrame((clientId, id, frame) => {
      frames.push(frame.data)
      // a picture for a page is smaller than the phone's own, and places are places in it
      part = frame.width / 786
      phones.frameAck(id, frame.seq, CALLER)
    })
    await phones.watch('phone-1', undefined, CALLER)
    await until(() => frames.length === 1)
    phones.takeover('phone-1', 'take-over', CALLER)
    rmSync(file('asked'), { force: true })
    await phones.input('phone-1', [
      { kind: 'mouse', action: 'move', x: 5, y: 5 }, { kind: 'mouse', action: 'down', x: 720 * part, y: 150 * part, button: 'left' }, { kind: 'mouse', action: 'move', x: 400 * part, y: 150 * part }, { kind: 'mouse', action: 'up', x: 400 * part, y: 150 * part, button: 'left' },
      { kind: 'key', action: 'down', key: 'A', code: 'KeyA' }, { kind: 'key', action: 'down', key: 'Enter', code: 'Enter' }, { kind: 'text', text: 'Grüße' },
    ], CALLER)
    await until(() => lines('asked').at(-1) === 'key 55 up')
    expect(lines('asked')).toEqual([
      'move 460 125', 'button left down', 'move 300 125', 'move 300 125', 'button left up',
      'key 56 down', 'key 0 down', 'key 0 up', 'key 56 up', 'key 36 down', 'key 36 up', 'key 55 down', 'key 9 down', 'key 9 up', 'key 55 up',
    ])
    expect(readFileSync(file('phones/devices/phones.json'), 'utf8')).toContain('"clipboard":"Grüße"')
    await phones.act('phone-1', { do: 'dark', on: true }, CALLER)
    await until(() => frames.length >= 2)
    await until(() => phones.state().phones[0]?.isDark === true)
    await expect(phones.act('phone-1', { do: 'back' }, CALLER)).rejects.toThrow('no key to go back')
    await expect(phones.act('phone-1', { do: 'network', on: false }, CALLER)).rejects.toThrow('no flight mode')
  }, 20_000)

  test('on its side its picture, its parts and its touches turn with it', async () => {
    const phones = await phonesOn({}, 0.5)
    const tool = new PhoneTool(phones, 0.01)
    await tool.run('chat', { command: 'start' }, chat)
    rmSync(file('asked'), { force: true })
    const wide = { x: 100, y: 50, width: 852, height: 393 }
    const turned = tool.run('chat', { command: 'turn' }, chat)
    await until(() => lines('asked').includes('key 123 down'))
    says({ phones: { 'phone-1': { frame: wide, parts: [{ role: 'AXButton', label: 'Add', box: { x: 900, y: 60, width: 40, height: 30 } }] } } })
    expect((await turned).text).toBe('The phone is held on its side: 1704 x 786 pixels.')
    await until(() => phones.state().phones[0]?.isTurned === true)
    rmSync(file('asked'), { force: true })
    expect((await tool.run('chat', { command: 'snapshot; click @e1' }, chat)).text).toContain('1704 x 786 pixels')
    expect(lines('asked')[0]).toBe('move 920 75')
  }, 20_000)
})

describe('the agent', () => {
  test('installs its app, opens it, reads its screen, fills a field, touches a button and reads the log', async () => {
    const phones = await phonesOn()
    const tool = new PhoneTool(phones, 0.01)
    const run = async (command: string) => (await tool.run('chat', { command }, chat)).text
    expect(await run('--help')).toContain('install <folder.app>')
    expect(await run('--help')).not.toContain('network-state')
    expect(await run('start android-15')).toContain('An Android phone runs in a workspace on Linux')
    expect(await run('start pixel')).toBe('start: There is no phone "pixel". There are iphone.')
    expect(await run('start')).toBe('iPhone has started as phone-1, 786 x 1704 pixels. The person sees it in the Phone panel. It reaches the workspace\'s servers at localhost and their port, and nothing beyond this Mac.')
    expect(await run(`install ${app('notes')}`)).toMatch(/^Installed com\.example\.notes in \d+ s/)
    expect(await run('open com.example.notes')).toBe('Opened com.example.notes.')
    expect((await run('snapshot')).split('\n')).toEqual([
      'com.example.notes is in front, 786 x 1704 pixels.', '  @e1 [heading] "Notes"', '  @e2 [button] "Add" #add', '  @e3 [textbox] "Title" value="Milk" (focused)', '  @e4 [textbox] "Code" (password)',
    ])
    rmSync(file('asked'), { force: true })
    expect(await run('click @e2')).toContain('Touched @e2 [button] "Add" #add at 720, 150.')
    expect(await run('fill @e3 Milk')).toContain('Filled @e3')
    expect(lines('asked').slice(0, 7)).toEqual(['move 460 125', 'button left down', 'button left up', 'move 270 190', 'button left down', 'button left up', 'key 55 down'])
    expect(await run('click-at 786 10')).toContain('is not on the screen')
    expect(await run('console 20 info --app com.example.notes')).toContain('notes[411:1] started in en-US')
    expect(await run('language de-DE')).toContain('speaks de-DE')
    expect(await run('console --app com.example.notes')).toContain('started in de-DE')
    expect(await run('place 52.52 13.405')).toContain('52.52, 13.405')
    expect(await run('open notes://list')).toBe('Opened notes://list.')
    expect(await run('open https://example.test')).toContain('No app on this phone opens this address.')
    expect((await tool.run('chat', { command: 'screenshot --annotated' }, chat)).picture?.mimeType).toBe('image/jpeg')
    writeFileSync(join(readFileSync(file('phones/devices/phones.json'), 'utf8').match(/"DataContainer":"([^"]+)"/)![1]!, 'Documents', 'notes.db'), 'kept')
    expect(await run('clear com.example.notes')).toContain('as after a fresh install')
    expect(existsSync(join(readFileSync(file('phones/devices/phones.json'), 'utf8').match(/"DataContainer":"([^"]+)"/)![1]!, 'Documents', 'notes.db'))).toBe(false)
    expect(await run('uninstall com.example.notes')).toBe('Removed com.example.notes.')
    expect(await run('open com.example.notes')).toContain('There is no app "com.example.notes" on this phone')
    expect(phones.state().phones[0]?.walk).toEqual({ steps: expect.any(Number), right: expect.any(Number) })
    expect(await run('reset')).toContain('the next start is that of a new iPhone')
    await until(() => lines('did').some((line) => line.startsWith('delete')))
  }, 30_000)

  test('hears why an app cannot be installed or ended at once', async () => {
    const tool = new PhoneTool(await phonesOn(), 0.01)
    const run = async (command: string) => (await tool.run('chat', { command }, chat)).text
    await run('start')
    writeFileSync(file('app.apk'), 'x')
    expect(await run(`install ${file('app.apk')}`)).toContain('Only a folder that ends in .app')
    expect(await run(`install ${app('real', { DTPlatformName: 'iphoneos' })}`)).toContain('built for a real iPhone')
    expect(await run(`install ${app('old', { isBroken: true })}`)).toBe('install: The application’s Info.plist does not have a valid CFBundleVersion.')
    mkdirSync(file('empty.app'), { recursive: true })
    expect(await run(`install ${file('empty.app')}`)).toContain('This folder is no app')
    await run(`install ${app('broken')}`)
    const udid = /"udid":"([^"]+)"/.exec(readFileSync(file('phones/devices/phones.json'), 'utf8'))![1]!
    mkdirSync(file('reports'), { recursive: true })
    const report = (bundleID: string, of: string) => `${JSON.stringify({ app_name: 'broken', bundleID })}\n${JSON.stringify({ procPath: `/Devices/${of}/x`, exception: { type: 'EXC_BREAKPOINT', signal: 'SIGTRAP' }, asi: { 'libswiftCore.dylib': ['Notes/App.swift:12: Fatal error: no notes'] }, faultingThread: 1, threads: [{}, { frames: [{ symbol: 'start()', sourceFile: 'App.swift', sourceLine: 12 }] }] })}`
    writeFileSync(file('reports/a.ips'), report('com.example.broken', 'ANOTHER'))
    writeFileSync(file('reports/b.ips'), report('com.example.broken', udid))
    expect(await run('open com.example.broken')).toContain('Its last words:\nbroken: EXC_BREAKPOINT, SIGTRAP\nNotes/App.swift:12: Fatal error: no notes\n  at start() (App.swift:12)')
    expect(crashOf(report('com.example.broken', 'ANOTHER'), 'com.example.broken', udid)).toBeNull()
    expect(crashOf('{"bundleID":"com.example.broken"}', 'com.example.broken', udid)).toBeNull()
  }, 20_000)
})

test('a simulator that is too busy to say where its phone is, while an app starts, is asked again; one that stays so is said', async () => {
  const phone = (simulator: string) => new Iphone({
    udid: 'A', name: simulator, simctl: () => Promise.resolve(''), simulator: () => 1, alone: (work) => work(), folder: world, shape: { width: 393, height: 852 }, json: () => Promise.resolve({}), scale: 0.1,
    hands: () => (hands ??= startHands('macos', world, [process.execPath, join(import.meta.dir, '../../screen/__tests__/fixtures/own-screen.ts'), world])),
  })
  let hands: ReturnType<typeof startHands> | undefined
  says({ busy: 5 })
  expect((await phone('phone-1').screen()).elements).toHaveLength(4)
  // a phone without a window is no matter of waiting
  const began = performance.now()
  await expect(phone('phone-9').screen()).rejects.toThrow('The simulator has no window for this phone.')
  expect(performance.now() - began).toBeLessThan(2_000)
  says({ busy: 1_000_000 })
  await expect(phone('phone-1').screen()).rejects.toThrow(/^The simulator does not (answer|say where the screen of this phone is)\.$/)
  expect(performance.now() - began).toBeGreaterThan(3_000)
  await hands!.then((one) => one.end())
}, 15_000)

test('a phone that has just started takes a text when its clipboard answers at last; one whose clipboard never does says so', async () => {
  says()
  const hands = startHands('macos', world, [process.execPath, join(import.meta.dir, '../../screen/__tests__/fixtures/own-screen.ts'), world])
  const taken: string[] = []
  const phone = (late: number, why = 'Operation timed out') => new Iphone({
    udid: 'A', name: 'phone-1', simulator: () => 1, alone: (work) => work(), folder: world, shape: { width: 393, height: 852 }, json: () => Promise.resolve({}), scale: 0.01, hands: () => hands,
    simctl: async (args, options) => {
      if (args[0] !== 'pbcopy') return ''
      if (late-- > 0) throw new SimctlError(why)
      taken.push(String(options?.input))
      return ''
    },
  })
  rmSync(file('asked'), { force: true })
  await phone(3).type('Grüße')
  expect([taken, lines('asked')]).toEqual([['Grüße'], ['key 55 down', 'key 9 down', 'key 9 up', 'key 55 up']])
  // nothing is pasted that somebody copied before
  await expect(phone(Infinity).type('Grüße')).rejects.toThrow('The clipboard of the phone does not answer, so nothing was typed.')
  await expect(phone(1, 'Invalid device: A').type('Grüße')).rejects.toThrow('Invalid device: A')
  expect([taken.length, lines('asked').length]).toEqual([1, 4])
  await hands.then((one) => one.end())
}, 15_000)

test('an app that was opened while the phone was asked which ones run is in front all the same, and one that ended is not', async () => {
  const waiting: Array<() => void> = []
  let running: string[] = []
  let isHeld = true
  const phone = new Iphone({
    udid: 'A', name: 'phone-1', simulator: () => 1, alone: (work) => work(), folder: world, shape: { width: 393, height: 852 }, hands: () => Promise.reject(new Error('no screen')),
    json: () => Promise.resolve({ 'com.example.notes': {} }),
    simctl: async (args) => {
      if (args[0] === 'launch') running = ['com.example.notes']
      if (!args.includes('launchctl')) return 'light'
      const list = running.map((app, i) => `${411 + i}\t0\tUIKitApplication:${app}[1][rb-legacy]`).join('\n')
      if (isHeld) await new Promise<void>((resolve) => waiting.push(resolve))
      return list
    },
  })
  const first = phone.settings()
  await until(() => waiting.length === 1)
  await phone.open('com.example.notes')
  // started again while the list of a moment ago is still on its way
  running = []
  const second = phone.settings()
  await until(() => waiting.length === 2)
  await phone.open('com.example.notes')
  isHeld = false
  for (const go of waiting) go()
  expect([(await first).app, (await second).app]).toEqual(['com.example.notes', 'com.example.notes'])
  expect((await phone.settings()).app).toBe('com.example.notes')
  running = []
  expect((await phone.settings()).app).toBeUndefined()
})

test('what simctl says of a mistake, without what is the same in all of them', () => {
  expect(whyNot('An error was encountered processing the command (domain=com.apple.CoreSimulator.SimError, code=405):\nUnable to boot device in current state: Booted\n')).toBe('Unable to boot device in current state: Booted')
  expect(whyNot('')).toBe('')
})

test('parts outside of the screen, and those that say nothing, are left out', () => {
  const screen = screenOfParts({ frame: FRAME, parts: [...PARTS, { role: 'AXImage', box: at(0, 0, 10, 10) }, { role: 'AXCheckBox', subrole: 'AXSwitch', label: 'Loud', value: '1', isDisabled: true, box: at(-20, 300, 60, 30) }] }, { width: 786, height: 1704 }, 'a')
  expect(screen.elements.map(({ role, name }) => `${role} ${name}`)).toEqual(['heading Notes', 'button Add', 'textbox Title', 'textbox Code', 'switch Loud'])
  expect(screen.elements.at(-1)).toMatchObject({ isChecked: true, isDisabled: true, box: { left: 0, right: 80 } })
  expect(screen.elements.find(({ isPassword }) => isPassword)?.value).toBeUndefined()
})

test('a Mac has every key that the phone is said to have', () => {
  expect([...KEYS].filter((key) => keyOf('macos', symbolOfNamedKey(key)!) === null)).toEqual([])
})

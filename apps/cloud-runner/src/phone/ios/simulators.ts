/**
 * MCH-11: the iPhones of a workspace on a Mac of the organisation: Xcode's own simulator, which that Mac has or has not. In the place of Android's tools
 * (`../program.ts`) for `../phones.ts`. The phones lie in the folder of the workspace, so they go with it, and the program "Simulator" that shows them is this
 * runner's own too. Apple allows its simulator on Apple's computers alone, and only to test apps, which is what it is here for.
 *
 * It needs the screen of the Mac (`../../screen/own/`): without somebody signed in there, or without the two consents, the page says which is missing.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, statfsSync } from 'node:fs'
import { join } from 'node:path'
import type { PhoneSystem } from '@nexgile/shared/protocol'
import type { Hands } from '../../screen/own/hands.ts'
import { whyNoScreen } from '../../screen/own/server.ts'
import type { PhoneDevice } from '../device.ts'
import type { PhoneSimulator } from '../phones.ts'
import { Iphone } from './iphone.ts'
import { command, simctlIn, SimctlLate, surroundings, SimctlError, type Simctl } from './simctl.ts'

const LOOK_AGAIN_MS = 20_000
/** The first answer of a Mac that was just started, or whose Xcode is new, takes minutes. */
const LOOK_LIMIT_MS = 180_000
const BOOT_LIMIT_MS = 120_000
/** A phone of its own takes about three, and the apps come to it. */
const DISK_BYTES = 5 * 2 ** 30
const GB = 2 ** 30

/** Until Xcode says what it has. */
export const NOT_YET = 'Xcode on this Mac has not answered yet. After a start of the Mac its first answer takes a few minutes. Then the phones are here by themselves.'
export const NO_XCODE = 'This Mac has no Xcode with a simulator. Somebody who looks after it installs Xcode, opens it once and takes the part "iOS" under Settings, Components. After that the phones are here by themselves.'

interface Device { udid: string; name: string; state: string; isAvailable?: boolean; deviceTypeIdentifier?: string }
interface Runtime { identifier: string; version: string; isAvailable?: boolean; platform?: string; name: string; supportedDeviceTypes?: Array<{ identifier: string; name: string; productFamily?: string }> }

export interface SimulatorsOptions {
  /** On the volume of the workspace. */
  folder: string
  startHands: () => Promise<Hands>
  onEnded: (id: string, how: string, said: string) => void
  /** Whether there can be a phone is another answer now. */
  onReason: () => void
  timeScale?: number
  /** For the tests: a made-up Xcode, and its program that shows phones. */
  xcrun?: string
  simulator?: (args: string[]) => ChildProcess
  plutil?: string
  freeDiskBytes?: () => number
  reports?: string
}

export class Simulators implements PhoneSimulator {
  /** Why there can be no phone now; null: there can. */
  reason: string | null = NOT_YET
  private looking: Promise<void> | null = null
  private readonly ctl: Simctl
  private readonly phones = new Map<string, Device>()
  private hands: Promise<Hands> | null = null
  private shown: ChildProcess | null = null
  private queue: Promise<unknown> = Promise.resolve()
  private readonly looks: ReturnType<typeof setInterval>
  private isOver = false

  constructor(private readonly o: SimulatorsOptions) {
    mkdirSync(this.devices, { recursive: true })
    this.ctl = simctlIn(this.devices, o.xcrun)
    this.looks = setInterval(() => { if (this.reason !== null) void this.look() }, LOOK_AGAIN_MS * (o.timeScale ?? 1))
    this.looks.unref()
  }

  private get devices(): string {
    return join(this.o.folder, 'devices')
  }

  // -- Whether there can be one ----------------------------------------------------------------

  private says(reason: string | null): void {
    if (this.reason === reason) return
    this.reason = reason
    this.o.onReason()
  }

  /** One look at a time: a second one while the first still waits would only take its turn away. */
  look(): Promise<void> {
    return (this.looking ??= this.lookNow().finally(() => { this.looking = null }))
  }

  private async lookNow(): Promise<void> {
    if (this.isOver) return
    let runtime: Runtime | null = null
    try {
      runtime = await this.runtime(LOOK_LIMIT_MS * (this.o.timeScale ?? 1))
    } catch (error) {
      if (error instanceof SimctlLate) return this.isOver ? undefined : this.says(NOT_YET)
    }
    // the workspace ended while Xcode thought about it
    if (this.isOver) return
    if (!runtime) return this.says(NO_XCODE)
    try {
      const { why = '' } = await (await this.use()).ask('why')
      this.says(whyNoScreen(why, 'macos'))
    } catch (error) {
      this.says(whyNoScreen(error instanceof Error ? error.message : String(error), 'macos'))
    }
  }

  /** The newest iOS that this Xcode has. */
  private async runtime(limitMs?: number): Promise<Runtime | null> {
    const { runtimes } = JSON.parse(await this.ctl(['list', '--json', 'runtimes'], { limitMs })) as { runtimes: Runtime[] }
    const age = ({ version }: Runtime) => version.split('.').reduce((sum, part, i) => sum + Number(part) * 1000 ** -i, 0)
    return runtimes.filter((one) => one.isAvailable !== false && (one.platform === 'iOS' || /\.iOS-/.test(one.identifier))).sort((a, b) => age(b) - age(a))[0] ?? null
  }

  refuseWithoutRoom(): void {
    const free = this.o.freeDiskBytes?.() ?? (() => { const { bavail, bsize } = statfsSync(this.o.folder); return bavail * bsize })()
    if (free < DISK_BYTES) throw new Error(`A phone needs ${DISK_BYTES / GB} GB of free disk for its start, and this Mac has ${(free / GB).toFixed(1)} GB free. Remove what you do not need, or ask whoever looks after this Mac.`)
  }

  // -- The program for the mouse, the keys and what is on the screen -----------------------------------

  private use(): Promise<Hands> {
    this.hands ??= this.o.startHands().then((hands) => {
      void hands.ended.then(() => { this.hands = null })
      return hands
    }, (error: unknown) => {
      this.hands = null
      throw error
    })
    return this.hands
  }

  private readonly alone = <T>(work: () => Promise<T>): Promise<T> => {
    const mine = this.queue.then(work)
    this.queue = mine.catch(() => undefined)
    return mine
  }

  // -- Start and end -------------------------------------------------------------------------------

  private async existing(): Promise<Device[]> {
    const { devices } = JSON.parse(await this.ctl(['list', '--json', 'devices'])) as { devices: Record<string, Device[]> }
    return Object.values(devices).flat()
  }

  /** The phone of this place: the one of before, or a new one of the newest iPhone that this Xcode has. */
  private async deviceOf(id: string): Promise<Device> {
    const known = (await this.existing()).find(({ name, isAvailable }) => name === id && isAvailable !== false)
    if (known) return known
    const runtime = await this.runtime()
    if (!runtime) throw new Error(NO_XCODE)
    const number = (name: string) => Number(/^iPhone (\d+)$/.exec(name)?.[1] ?? 0)
    const kind = [...(runtime.supportedDeviceTypes ?? [])].filter(({ name }) => name.startsWith('iPhone')).sort((a, b) => number(b.name) - number(a.name))[0]
    if (!kind) throw new Error(NO_XCODE)
    const udid = (await this.ctl(['create', id, kind.identifier, runtime.identifier])).trim()
    return { udid, name: id, state: 'Shutdown', deviceTypeIdentifier: kind.identifier }
  }

  async start(id: string, _index: number, _system: PhoneSystem): Promise<void> {
    const device = await this.deviceOf(id)
    this.phones.set(id, device)
    if (device.state !== 'Booted') await this.ctl(['boot', device.udid], { limitMs: BOOT_LIMIT_MS }).catch((error: unknown) => { if (!/state: Booted/.test(String(error))) throw error })
    await this.show(device.udid)
  }

  /** Apple's program that shows the phones, one for all of this workspace: it finds each one that starts. */
  private async show(udid: string): Promise<void> {
    if (this.shown) return
    const args = ['-DeviceSetPath', this.devices, '-CurrentDeviceUDID', udid, '-ShowChrome', '0', '-ConnectHardwareKeyboard', '1', '-PasteboardAutomaticSync', '0']
    const child = this.o.simulator?.(args) ?? spawn(await this.program(), args, { stdio: 'ignore', env: surroundings() })
    this.shown = child
    const over = (how: string) => {
      if (this.shown !== child) return
      this.shown = null
      for (const one of [...this.phones.keys()]) this.o.onEnded(one, how, '')
    }
    child.once('exit', (code, signal) => over(signal ?? `exit ${code}`))
    child.once('error', (error) => over(error.message))
  }

  private async program(): Promise<string> {
    const folder = (await command(this.o.xcrun ?? '/usr/bin/xcrun', ['--find', 'simctl'])).trim().replace(/\/usr\/bin\/simctl$/, '')
    const program = join(folder, 'Applications', 'Simulator.app', 'Contents', 'MacOS', 'Simulator')
    if (!existsSync(program)) throw new Error(NO_XCODE)
    return program
  }

  /** The phone once iOS has started; null while it has not. */
  async device(index: number, onTurned: () => void): Promise<PhoneDevice | null> {
    const id = `phone-${index + 1}`
    const phone = this.phones.get(id)
    if (!phone || (await this.existing()).find(({ udid }) => udid === phone.udid)?.state !== 'Booted') return null
    await this.ctl(['bootstatus', phone.udid], { limitMs: BOOT_LIMIT_MS })
    const iphone = this.iphone(id, phone, await this.shapeOf(phone), onTurned)
    // its window, its screen and its picture are there
    await iphone.screen()
    await iphone.picture()
    return iphone
  }

  private iphone(id: string, { udid }: Device, shape: { width: number; height: number }, onTurned: () => void): Iphone {
    return new Iphone({
      udid, name: id, simctl: this.ctl, shape, folder: this.o.folder, onTurned, alone: this.alone, hands: () => this.use(),
      simulator: () => this.shown?.pid ?? 0, json: this.json,
      ...(this.o.timeScale !== undefined ? { scale: this.o.timeScale } : {}), ...(this.o.reports ? { reports: this.o.reports } : {}),
    })
  }

  private readonly json = async (plist: { file: string } | { text: string }): Promise<unknown> => {
    const program = this.o.plutil ?? '/usr/bin/plutil'
    return JSON.parse('file' in plist ? await command(program, ['-convert', 'json', '-o', '-', '--', plist.file]) : await command(program, ['-convert', 'json', '-o', '-', '--', '-'], { input: plist.text }))
  }

  /** In points, as its apps count. */
  private async shapeOf({ deviceTypeIdentifier, udid }: Device): Promise<{ width: number; height: number }> {
    const say = async (name: string) => Number((await this.ctl(['getenv', udid, name]).catch(() => '')).trim())
    const [width, height, scale] = await Promise.all([say('SIMULATOR_MAINSCREEN_WIDTH'), say('SIMULATOR_MAINSCREEN_HEIGHT'), say('SIMULATOR_MAINSCREEN_SCALE')])
    if (width > 0 && height > 0 && scale > 0) return { width: Math.round(width / scale), height: Math.round(height / scale) }
    throw new SimctlError(`Xcode does not say how large the screen of ${deviceTypeIdentifier ?? 'this phone'} is.`)
  }

  stop(id: string): void {
    const phone = this.phones.get(id)
    if (!phone) return
    this.phones.delete(id)
    void this.ctl(['shutdown', phone.udid], { limitMs: BOOT_LIMIT_MS }).catch(() => undefined)
    if (this.phones.size === 0) this.hide()
  }

  private hide(): void {
    const child = this.shown
    this.shown = null
    child?.kill('SIGTERM')
  }

  kill(): void {
    this.isOver = true
    clearInterval(this.looks)
    for (const id of [...this.phones.keys()]) this.stop(id)
    this.hide()
    void this.hands?.then((hands) => hands.end(), () => undefined)
  }

  forget(id: string): void {
    void (async () => {
      const device = (await this.existing()).find(({ name }) => name === id)
      if (!device) return
      await this.ctl(['shutdown', device.udid], { limitMs: BOOT_LIMIT_MS }).catch(() => undefined)
      await this.ctl(['delete', device.udid])
    })().catch(() => { rmSync(this.devices, { recursive: true, force: true }); mkdirSync(this.devices, { recursive: true }) })
  }

  /** The memory is the Mac's, which no workspace has for itself. */
  memoryBytes(): number {
    return 0
  }

  isKnown(): boolean {
    return true
  }

  /** An Android phone listens in its own network; here there is one for the whole Mac. */
  open(): Promise<never> {
    return Promise.reject(new Error('An iPhone has no ports of its own here.'))
  }
}

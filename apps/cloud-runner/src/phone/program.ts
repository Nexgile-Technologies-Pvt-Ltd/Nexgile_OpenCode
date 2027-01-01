/**
 * The programs behind the workspace's phones (MCH-8): the emulators and the server of the Android Debug Bridge, in one sandbox (`keeper.mjs`).
 *
 * It is the sandbox of the workspace's own engines (purpose `engine`): the way out of the workspace with its list of hosts, no secrets, the runner's files
 * hidden, the Android tools read-only, and nothing to write but the phones' own folder. It alone gets `/dev/kvm`. What the runner says to a phone goes
 * through the sandbox's inbound socket.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as pause } from 'node:timers/promises'
import type { Duplex } from 'node:stream'
import { connectThroughInbound } from '@nexgile/server-core/dev-servers/port-router'
import type { CommandLauncher } from '@nexgile/shared/sandbox/command-launcher'
import { ANDROID_SYSTEMS, isAndroid, type PhoneSystem } from '@nexgile/shared/protocol'
import { inRealFolder, putFile } from '../real-folder.ts'

const KEEPER = join(import.meta.dir, 'keeper.mjs')
const READY_LIMIT_MS = 15_000
const CONNECT_MS = 5_000
/** The keeper gives an emulator 10 seconds to put away what it has. */
const END_LIMIT_MS = 15_000
/** The phone's own memory, and its screen: that of a common phone, small enough to be drawn without a graphics card. */
export const PHONE_MEMORY_MB = 2048
export const PHONE_SCREEN = { width: 720, height: 1280 } as const
const DENSITY = 320
/** The emulator makes no smaller disk for these systems. Its file takes only what is written to it, but it wants the room to be free at the first start. */
const DISK_BYTES = 6 * 2 ** 30
export const FIRST_START_BYTES = 7_400 * 2 ** 20
const CORES = { most: 4, least: 2 }

/** The ports of the phones, by their number from 0. The last one is the emulator's own service, which is no port of a command. */
export const phonePorts = (index: number) => ({ console: 5554 + index * 2, bridge: 5555 + index * 2, service: 8554 + index }) as const
export const serialOf = (index: number): string => `emulator-${phonePorts(index).console}`

export interface PhoneProgramsOptions {
  launch: CommandLauncher
  /** The folder of the phones on the volume. */
  dataFolder: string
  /** The Android tools in one folder (`linkTools`), and the folder in which they really are. */
  tools: string
  layers: string
  /** The ports of the workspace that the phones reach. */
  ownPorts: string
  devices: readonly string[]
  isSlow: boolean
  /** Node.js or Bun, for `keeper.mjs`. */
  runtime: string
  cores: number
  onEnded: (id: string, how: string, said: string) => void
}

type News = { event: 'ready' } | { event: 'bridge_ended'; how: string; said: string } | { event: 'ended'; id: string; how: string; said: string }

export class PhonePrograms {
  private keeper: { child: ChildProcess; socket: string } | null = null
  private starting: Promise<{ child: ChildProcess; socket: string }> | null = null
  private readonly running = new Set<string>()
  /** Those that were told to end: nobody needs to hear of it. */
  private readonly ending = new Set<string>()

  constructor(private readonly o: PhoneProgramsOptions) {}

  private get home(): string {
    return join(this.o.dataFolder, 'home')
  }

  private folderOf(id: string, system: PhoneSystem): string {
    return join(this.home, 'avd', `${id}-${system}.avd`)
  }

  /** Whether this phone was started before: what is installed on it is there again. */
  isKnown(id: string, system: PhoneSystem): boolean {
    return existsSync(this.folderOf(id, system))
  }

  /** The next start is that of a new phone. */
  forget(id: string, system: PhoneSystem): void {
    inRealFolder(this.home, ['avd'], folder => rmSync(join(folder, `${id}-${system}.avd`), { recursive: true, force: true }))
  }

  /**
   * The description of a phone as the emulator reads it. What the emulator keeps beside it stays. The emulator and `adb` write in these folders too: an app that
   * came out of its phone is not to lead the runner on to other files (`../real-folder.ts`).
   */
  private describe(id: string, system: PhoneSystem): string {
    if (!isAndroid(system)) throw new Error('This system is not one of the emulator.')
    const folder = this.folderOf(id, system)
    const name = `${id}-${system}`
    inRealFolder(this.home, ['avd'], all => putFile(all, `${name}.ini`, `avd.ini.encoding=UTF-8\npath=${folder}\ntarget=android-${ANDROID_SYSTEMS[system].api}\n`))
    const settings: Record<string, string | number> = {
      'avd.ini.encoding': 'UTF-8', AvdId: name, 'PlayStore.enabled': 'false', 'abi.type': 'x86_64', 'tag.id': 'default', 'image.sysdir.1': `system-images/${system}/`,
      'hw.cpu.arch': 'x86_64', 'hw.cpu.ncore': Math.min(CORES.most, Math.max(CORES.least, Math.floor(this.o.cores / 2))), 'hw.ramSize': PHONE_MEMORY_MB, 'vm.heapSize': 256, 'disk.dataPartition.size': DISK_BYTES,
      'hw.lcd.width': PHONE_SCREEN.width, 'hw.lcd.height': PHONE_SCREEN.height, 'hw.lcd.density': DENSITY, 'hw.initialOrientation': 'portrait', showDeviceFrame: 'no',
      'hw.gpu.enabled': 'yes', 'hw.gpu.mode': 'swiftshader_indirect', 'hw.keyboard': 'yes', 'hw.mainKeys': 'no', 'hw.dPad': 'no', 'hw.sdCard': 'no',
      'hw.accelerometer': 'yes', 'hw.gps': 'yes', 'hw.battery': 'yes', 'hw.audioInput': 'no', 'hw.camera.back': 'emulated', 'hw.camera.front': 'emulated',
    }
    inRealFolder(this.home, ['avd', `${name}.avd`], (own) => {
      putFile(own, 'config.ini', Object.entries(settings).map(([key, value]) => `${key} = ${value}\n`).join(''))
      // Those of an emulator that was killed: it would take them for one that runs
      for (const lock of ['hardware-qemu.ini.lock', 'multiinstance.lock']) rmSync(join(own, lock), { recursive: true, force: true })
    })
    return name
  }

  private async ready(): Promise<{ child: ChildProcess; socket: string }> {
    if (this.keeper) return this.keeper
    this.starting ??= this.launchKeeper().finally(() => { this.starting = null })
    return this.starting
  }

  private async launchKeeper(): Promise<{ child: ChildProcess; socket: string }> {
    const { tools, layers } = this.o
    // Empty: the phone's console asks for no word. Only commands of this workspace reach it
    inRealFolder(this.home, [], folder => putFile(folder, '.emulator_console_auth_token', ''))
    const plan = await this.o.launch({
      command: this.o.runtime, args: [KEEPER, join(tools, 'platform-tools', 'adb')], purpose: 'engine', sessionId: 'phones', cwd: this.home, writable: [this.home], readable: [tools, layers],
      env: {
        PATH: '/usr/bin:/bin', LANG: 'C.UTF-8', HOME: this.home, ANDROID_USER_HOME: join(this.home, '.android'), ANDROID_AVD_HOME: join(this.home, 'avd'), ANDROID_HOME: tools, ANDROID_SDK_ROOT: tools,
        ...(this.o.isSlow ? { ANDROID_I_WANT_MY_TCG: 'yes' } : {}),
      },
      ...(this.o.devices.length > 0 ? { devices: this.o.devices } : {}),
      ports: this.o.ownPorts, inbound: { id: `ph-${randomBytes(6).toString('hex')}` },
    })
    if (!plan.inboundSocket) throw new Error('This workspace gives its commands no network of their own, so a phone has no address.')
    const child = spawn(plan.file, plan.args, { env: { ...plan.env, HOME: this.home }, stdio: ['pipe', 'pipe', 'pipe'] })
    child.stdin!.on('error', () => undefined)
    let said = ''
    child.stderr!.on('data', (chunk: Buffer) => { said = (said + chunk.toString()).slice(-2_000) })
    const keeper = { child, socket: plan.inboundSocket }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('Its sandbox did not start in time.')) }, READY_LIMIT_MS)
      const over = (how: string) => {
        clearTimeout(timer)
        reject(new Error(said.trim().slice(-300) || how))
        // One that was let go of: the phones that run now have another
        if (this.keeper !== keeper) return
        this.keeper = null
        for (const id of [...this.running]) this.ended(id, how, said)
      }
      child.once('error', error => over(error.message))
      child.once('exit', (code, signal) => over(signal ?? `exit ${code}`))
      createInterface({ input: child.stdout! }).on('line', (line) => {
        let news: News
        try {
          news = JSON.parse(line) as News
        } catch {
          return
        }
        if (news.event === 'ready') {
          clearTimeout(timer)
          this.keeper = keeper
          resolve(keeper)
        } else if (news.event === 'bridge_ended') {
          // No phone gets ready without the bridge: better a reason now than a start that never ends
          if (this.keeper === keeper) for (const id of [...this.running]) this.ended(id, news.how, `adb: ${news.said}`)
        } else this.ended(news.id, news.how, news.said)
      })
    })
  }

  private ended(id: string, how: string, said: string): void {
    if (!this.running.delete(id)) return
    if (!this.ending.delete(id)) this.o.onEnded(id, how, said)
    // The sandbox goes with the last phone
    if (this.running.size === 0) this.endKeeper()
  }

  private endKeeper(): void {
    const { keeper } = this
    this.keeper = null
    keeper?.child.stdin?.end()
    keeper?.child.kill('SIGTERM')
  }

  /** Starts the emulator of a phone; `onEnded` tells when it is over by itself. One of that name that still ends is waited for: they have the same ports and files. */
  async start(id: string, index: number, system: PhoneSystem): Promise<void> {
    for (const until = Date.now() + END_LIMIT_MS; this.running.has(id) && Date.now() < until;) await pause(100)
    if (this.running.has(id)) throw new Error('The phone before it does not end.')
    const name = this.describe(id, system)
    this.running.add(id)
    try {
      const { child } = await this.ready()
      const ports = phonePorts(index)
      const command = [
        join(this.o.tools, 'emulator', 'emulator'), '-avd', name, '-no-window', '-no-audio', '-no-boot-anim', '-no-snapshot', '-no-metrics', '-gpu', 'swiftshader_indirect',
        '-accel', this.o.isSlow ? 'off' : 'on', '-ports', `${ports.console},${ports.bridge}`, '-grpc', String(ports.service),
      ]
      child.stdin!.write(`${JSON.stringify({ do: 'start', id, command })}\n`)
    } catch (error) {
      this.running.delete(id)
      throw error
    }
  }

  stop(id: string): void {
    if (!this.running.has(id)) return
    this.ending.add(id)
    this.keeper?.child.stdin?.write(`${JSON.stringify({ do: 'stop', id })}\n`)
  }

  /** At once, without what the phones have not written yet. */
  kill(): void {
    this.keeper?.child.kill('SIGKILL')
  }

  /** A connection to a port in the sandbox. */
  async open(port: number): Promise<Duplex> {
    if (!this.keeper) throw new Error('The phone went away.')
    return connectThroughInbound(this.keeper.socket, port, CONNECT_MS)
  }

  /** What a phone takes of the workspace's memory, in bytes; without a name, everything in the sandbox. */
  memoryBytes(id?: string): number {
    const pid = this.keeper?.child.pid
    const all = pid ? below(pid) : []
    return (id ? all.filter(one => isOf(one, id)) : all).reduce((sum, one) => sum + residentOf(one), 0)
  }
}

function below(pid: number): number[] {
  try {
    const children = readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8').trim().split(/\s+/).filter(Boolean).map(Number)
    return [pid, ...children.flatMap(below)]
  } catch {
    return []
  }
}

/** The emulator of a phone has the name of that phone in its command line. */
function isOf(pid: number, id: string): boolean {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').some(word => word.startsWith(`${id}-`))
  } catch {
    return false
  }
}

function residentOf(pid: number): number {
  try {
    return Number(/^Pss:\s+(\d+) kB$/m.exec(readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8'))?.[1] ?? 0) * 1024
  } catch {
    return 0
  }
}

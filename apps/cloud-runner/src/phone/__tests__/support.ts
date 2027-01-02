/** The workspace's phones over the made-up Android (`infra/dev/fake-android`), in one process: everything but the sandbox and the emulator's own program. */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import net from 'node:net'
import { setTimeout as pause } from 'node:timers/promises'
import type { BrowserPanelCaller } from '@nexgile/server-core/handlers'
import type { PhoneToolChat } from '@nexgile/shared/agent/phone-tool'
import { serveAdb } from '../../../../../infra/dev/fake-android/adb.ts'
import { serveEmulator, type ServedPhone } from '../../../../../infra/dev/fake-android/emulator.ts'
import type { MadeUpApp } from '../../../../../infra/dev/fake-android/notes.ts'
import { MadeUpPhone } from '../../../../../infra/dev/fake-android/phone.ts'
import type { LayerDescription } from '../../layers/layer.ts'
import { ADB_PORT } from '../adb.ts'
import { phoneFiles } from '../folder.ts'
import { WorkspacePhones, type PhoneMaker, type PhonesOptions } from '../phones.ts'
import { FIRST_START_BYTES } from '../program.ts'

export const NOTES: MadeUpApp = { package: 'com.example.notes', label: 'Notes' }
export const MB = 2 ** 20

/** A time of the test's own, which goes on only when it says so. */
export class Clock {
  private at = 1_800_000_000_000
  readonly now = (): number => this.at
  pass(ms: number): void {
    this.at += ms
  }
}

export async function until(isSo: () => boolean, limitMs = 5_000): Promise<void> {
  const end = Date.now() + limitMs
  while (!isSo()) {
    if (Date.now() > end) throw new Error('It did not come to that in time')
    await pause(10)
  }
}

export interface World {
  phones: WorkspacePhones
  /** The made-up phones that run, by their number from 0. */
  running: Map<number, MadeUpPhone>
  /** What was asked of the programs. */
  did: string[]
  folder: string
  clock: Clock | null
  apk: (name: string, app?: Partial<MadeUpApp>) => string
  /** The emulator of a phone ends by itself. */
  die: (index: number, said?: string, how?: string) => void
  end: () => Promise<void>
}

export interface WorldOptions extends Partial<PhonesOptions> {
  /** The time stands still but for `clock.pass`. */
  hasClock?: boolean
  /** The tools are there from the start; otherwise they come in these steps. */
  isFetched?: boolean
  fetch?: (layer: LayerDescription, tell: (percent: number) => void) => Promise<void>
  /** From a phone's start until it can be used. */
  bootMs?: number
  /** Each phone starts without Android's services. */
  isRestarting?: boolean
}

export async function world({ hasClock = false, isFetched = true, fetch, bootMs = 0, isRestarting = false, ...options }: WorldOptions = {}): Promise<World> {
  // where it really is, as the runner judges every path that an agent names: the folder for passing files is behind a link on a Mac
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'phones-')))
  const clock = hasClock ? new Clock() : null
  const running = new Map<number, MadeUpPhone>()
  const served = new Map<number, ServedPhone>()
  const kept = new Map<string, string>()
  const bridged = new Map<number, number>()
  const did: string[] = []
  const adb = await serveAdb(0, bridged)
  let ended: (id: string, how: string, said: string) => void = () => undefined
  const indexOf = (id: string) => Number(id.slice(-1)) - 1
  const close = (id: string): boolean => {
    const index = indexOf(id)
    served.get(index)?.close()
    served.delete(index)
    bridged.delete(5554 + index * 2)
    return running.delete(index)
  }
  const programs: PhoneMaker = {
    async start(id, index, system) {
      did.push(`start ${id} ${system}`)
      const phone = new MadeUpPhone({ api: system === 'android-15' ? 35 : 30, keep: text => kept.set(`${id}-${system}`, text) })
      const before = kept.get(`${id}-${system}`)
      if (before) phone.restore(before)
      else kept.set(`${id}-${system}`, '[]')
      phone.isRestarting = isRestarting
      phone.connectMs = 50
      running.set(index, phone)
      const from = Date.now()
      const one = await serveEmulator(phone, { service: 0, bridge: 0 }, { isBooted: () => Date.now() - from >= bootMs })
      served.set(index, one)
      bridged.set(5554 + index * 2, one.bridge)
    },
    stop(id) {
      if (close(id)) did.push(`stop ${id}`)
    },
    kill() { for (const index of [...running.keys()]) close(`phone-${index + 1}`) },
    open: port => new Promise((resolve, reject) => {
      const to = port === ADB_PORT ? adb.port : served.get(port - 8554)?.service
      if (!to) return void reject(new Error('nothing listens'))
      const socket = net.connect(to, '127.0.0.1', () => resolve(socket)).on('error', reject)
    }),
    memoryBytes: id => (id === undefined ? 0 : running.has(indexOf(id)) ? 1_500 * MB : 0),
    isKnown: (id, system) => kept.has(`${id}-${system}`),
    forget: (id, system) => { did.push(`forget ${id} ${system}`); kept.delete(`${id}-${system}`) },
  }
  const there = new Set<string>()
  const layers: PhonesOptions['layers'] = {
    placeOf: layer => {
      if (!isFetched && !there.has(layer.name)) return null
      const place = join(folder, 'layers', layer.name)
      mkdirSync(place, { recursive: true })
      return place
    },
    get: async (layer, tell) => {
      did.push(`fetch ${layer.name}`)
      await fetch?.(layer, percent => tell?.({ step: 'fetching', percent }))
      there.add(layer.name)
      return join(folder, 'layers', layer.name)
    },
    bytesOf: layer => layer.archives.x64?.bytes ?? null,
    tidy: () => undefined,
  }
  mkdirSync(join(folder, 'home'), { recursive: true })
  const phones = new WorkspacePhones({
    launch: () => Promise.reject(new Error('There is no sandbox here')), files: phoneFiles(join(folder, 'files')), dataFolder: join(folder, 'data'), layers, layersFolder: join(folder, 'layers'), homeDir: join(folder, 'home'),
    place: { reason: null, devices: [], isSlow: false }, memoryMb: 8_192, freeMemoryMb: () => 7_000, freeDiskBytes: () => FIRST_START_BYTES * 3, cores: 4, runtime: process.execPath,
    toWorkspace: async () => null, workspacePorts: async () => [], timeScale: 0.02, ...(clock ? { now: clock.now } : {}),
    programs: (made) => { ended = made.onEnded; return programs },
    ...options,
  })
  phones.setOffer(true, true)
  return {
    phones, running, did, folder, clock,
    apk: (name, app = {}) => {
      const path = join(folder, name)
      writeFileSync(path, JSON.stringify({ ...NOTES, ...app }))
      return path
    },
    die: (index, said = '', how = 'exit 1') => { if (close(`phone-${index + 1}`)) ended(`phone-${index + 1}`, how, said) },
    end: async () => {
      await phones.shutdown()
      adb.close()
      rmSync(folder, { recursive: true, force: true })
    },
  }
}

/** A chat whose agent may read what is in `folder`. */
export const chatOf = (folder: string, goOn: () => boolean = () => true): PhoneToolChat => ({
  goOn, fileOf: path => (path.includes('..') ? null : join(folder, path)), filmFolder: join(folder, 'film'),
})

export const person = (sub: string, more: Partial<BrowserPanelCaller> = {}): BrowserPanelCaller => ({ clientId: `tab-of-${sub}`, sub, name: sub, role: 'editor', ...more })

/**
 * The workspace's phones (MCH-8), for the apps that it builds: up to two emulators, shared by everybody in the workspace and by the agents. This module says
 * whether there can be one and fetches what it needs; `program.ts` runs them, `android.ts` acts on one, `phone.ts` is one from its start to its end, and
 * `tool.ts` is what the agents have. docs/cloud/phone-apps.md describes the whole.
 *
 * - They are offered while the switch `cloud.phone_emulator` is on, the machine passes on its processor's virtualisation, the workspace has the memory, and a
 *   person of the organisation accepted the licence of the Android tools.
 * - The tools and the system of a phone come into the workspace when the first phone is started, once (`../layers/layer.ts`).
 * - A phone starts only when there is memory and disk for it.
 */
import { mkdirSync, statfsSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import type { Duplex } from 'node:stream'
import type { BrowserHostLog } from '@nexgile/browser-host'
import type { BrowserPanelCaller, IPhonesHost } from '@nexgile/server-core/handlers'
import type { CommandLauncher } from '@nexgile/shared/sandbox/command-launcher'
import {
  ANDROID_SYSTEMS, isAndroid, PHONE_LIMITS, PHONE_MESSAGES, PHONE_SYSTEMS, USUAL_PHONE,
  type AndroidSystem, type BrowserPanelFrame, type BrowserPanelInputResult, type BrowserPanelWatchOptions, type BrowserPanelWatchResult, type PhoneAction, type PhonesState, type PhonesStatus, type PhoneSystem,
  type PhoneTakeoverAction,
} from '@nexgile/shared/protocol'
import type { LayerDescription, Layers } from '../layers/layer.ts'
import { LayerError } from '../layers/layer.ts'
import { logEvent } from '../log.ts'
import type { ScreenFilmsOptions } from '../screen/film.ts'
import { assertMayDrive } from '../screen/takeover.ts'
import { Adb, ADB_PORT } from './adb.ts'
import { AndroidPhone, hasStarted, makePatient } from './android.ts'
import type { PhoneDevice } from './device.ts'
import { linkTools, offerTools, preparePhoneFolder, withdrawTools, type PhoneFiles } from './folder.ts'
import { EmulatorService } from './grpc.ts'
import { Phone } from './phone.ts'
import type { PhonePlace } from './place.ts'
import { forwardedPorts, PhonePorts } from './ports.ts'
import { FIRST_START_BYTES, PHONE_SCREEN, PhonePrograms, phonePorts, serialOf, type PhoneProgramsOptions } from './program.ts'
import { ANDROID_TOOLS, type AndroidTools } from './version.ts'

const SWEEP_MS = 5_000
/** How many times longer the phone may take for an answer without the help of the processor. */
const SLOW = 10
/** How often the ports of the workspace's dev servers are looked at while a phone runs: an app finds its server at them. */
const PORTS_MS = 2_000
/** What a phone needs of the disk when it was there before. */
const NEXT_START_BYTES = 1 << 30
const GB = 2 ** 30
const shownGb = (bytes: number): string => (bytes / GB).toFixed(1)

/** The programs of the phones, as this module uses them. */
export type PhoneMaker = Pick<PhonePrograms, 'start' | 'stop' | 'kill' | 'open' | 'memoryBytes' | 'isKnown' | 'forget'>

/** Xcode's simulator on a Mac of the organisation (`ios/simulators.ts`): it needs none of Android's tools and nobody's yes to their licence. */
export interface PhoneSimulator extends PhoneMaker {
  /** Why there can be no phone now; null: there can. */
  readonly reason: string | null
  refuseWithoutRoom(): void
  device(index: number, onTurned: () => void): Promise<PhoneDevice | null>
}

export interface PhonesOptions {
  launch: CommandLauncher
  files: PhoneFiles
  /** The folder of the phones on the volume (`phonesDataFolder`), and that of its layers. */
  dataFolder: string
  layers: Pick<Layers, 'placeOf' | 'get' | 'tidy' | 'bytesOf'>
  layersFolder: string
  homeDir: string
  place: PhonePlace
  /** Other tools than Google's (`trial.ts`). */
  android?: AndroidTools
  /** The workspace's memory in MB; null when it has no limit. */
  memoryMb: number | null
  /** What is free of it now, in MB. */
  freeMemoryMb: () => number
  freeDiskBytes?: () => number
  cores: number
  runtime: string
  /** A connection to a port of the workspace, and the ports that are open. */
  toWorkspace: (port: number) => Promise<Duplex | null>
  workspacePorts: () => Promise<readonly number[]>
  /** The test time scale shortens the waits (1 in production). */
  timeScale?: number
  now?: () => number
  log?: BrowserHostLog
  film?: Pick<ScreenFilmsOptions, 'dir' | 'openPage'>
  /** MCH-11: on a Mac. */
  simulator?: (options: Pick<PhoneProgramsOptions, 'onEnded'> & { onReason: () => void }) => PhoneSimulator
  /** For the tests: other programs, and another phone. */
  programs?: (options: PhoneProgramsOptions) => PhoneMaker
  device?: (index: number, onTurned: () => void) => Promise<PhoneDevice | null>
}

interface Slot {
  phone: Phone
  index: number
  /** Percent of what is fetched for it; null: nothing is. */
  fetching: number | null
  /** On a slow machine: Android was told to be patient with itself. */
  isPatient?: boolean
}

export class WorkspacePhones implements IPhonesHost {
  private readonly now: () => number
  private readonly scale: number
  private readonly programs: PhoneMaker
  private readonly simulator: PhoneSimulator | null
  /** The ports of Android's tools; an iPhone has the network of its Mac. */
  private readonly ports: PhonePorts | null
  private readonly slots = new Map<string, Slot>()
  /** The phone of each chat: two threads that try out their apps do not take each other's. */
  private readonly phoneOf = new Map<string, string>()
  private readonly stateListeners = new Set<(state: PhonesState) => void>()
  private readonly frameListeners = new Set<(clientId: string, id: string, frame: BrowserPanelFrame) => void>()
  private readonly sweeper: ReturnType<typeof setInterval>
  private on = false
  private isAccepted = false
  private ended: PhonesState['ended']
  private told = ''
  private lookedAtPorts = 0

  constructor(private readonly o: PhonesOptions) {
    this.now = o.now ?? Date.now
    this.scale = o.timeScale ?? 1
    const onEnded = (id: string, how: string, said: string) => this.programEnded(id, how, said)
    this.simulator = o.simulator?.({ onEnded, onReason: () => this.changed() }) ?? null
    if (!this.simulator) preparePhoneFolder(o.files)
    this.programs = this.simulator ?? (o.programs ?? (options => new PhonePrograms(options)))({
      launch: o.launch, dataFolder: o.dataFolder, tools: this.tools, layers: o.layersFolder, ownPorts: o.files.ownPorts, devices: o.place.devices, isSlow: o.place.isSlow, runtime: o.runtime, cores: o.cores, onEnded,
    })
    this.ports = this.simulator ? null : new PhonePorts({
      files: o.files,
      toPhones: port => this.programs.open(port),
      toWorkspace: o.toWorkspace,
      forwarded: async () => forwardedPorts(await this.bridge(0).forwards()),
    })
    this.sweeper = setInterval(() => this.sweep(), Math.max(200, SWEEP_MS * this.scale))
    this.sweeper.unref()
  }

  private get android(): AndroidTools {
    return this.o.android ?? ANDROID_TOOLS
  }

  private get tools(): string {
    return join(this.o.dataFolder, 'tools')
  }

  // -- Whether there can be one ----------------------------------------------------------

  private get reason(): string | null {
    return this.simulator ? this.simulator.reason : this.o.place.reason
  }

  private get status(): PhonesStatus {
    if (!this.on) return 'off'
    if (this.reason) return 'not-here'
    if (this.simulator) return 'ready'
    if (this.o.memoryMb !== null && this.o.memoryMb < PHONE_LIMITS.memoryMb) return 'too-small'
    return this.isAccepted ? 'ready' : 'licence'
  }

  /** The switch, and whether somebody of the organisation accepted the licence. Without either, phones that run end. */
  setOffer(on: boolean, isAccepted: boolean): void {
    if (this.on === on && this.isAccepted === isAccepted) return
    this.on = on
    this.isAccepted = isAccepted
    if (this.simulator) {
      if (!on) for (const slot of [...this.slots.values()]) this.end(slot)
    } else if (this.status === 'ready') this.giveTools(this.o.layers.placeOf(this.android.platformTools))
    else {
      if (!isAccepted) withTools(() => withdrawTools(this.o.homeDir))
      for (const slot of [...this.slots.values()]) this.end(slot)
    }
    this.changed()
  }

  /** What the commands have of Android's tools. */
  private giveTools(platformTools: string | null): void {
    withTools(() => {
      mkdirSync(this.o.dataFolder, { recursive: true })
      offerTools(this.o.homeDir, platformTools, this.o.dataFolder)
    })
  }

  /** Why none can start now, in words; null: one can. */
  unavailable(): string | null {
    const { status } = this
    return status === 'off' ? PHONE_MESSAGES.off : status === 'not-here' ? this.reason : status === 'too-small' ? PHONE_MESSAGES.tooSmall : status === 'licence' ? PHONE_MESSAGES.licence : null
  }

  /** For the agents' instructions; null: this workspace has none, and nobody needs to hear of it. */
  facts(): { reason: string | null; isIphone?: true } | null {
    return this.status === 'off' ? null : { reason: this.unavailable(), ...(this.simulator ? { isIphone: true as const } : {}) }
  }

  private refuseUnlessUsable(): void {
    const reason = this.unavailable()
    if (reason) throw new Error(reason)
  }

  // -- Their state -------------------------------------------------------------------------

  state(): PhonesState {
    const { status } = this
    const phones = [...this.slots.values()].sort((a, b) => a.index - b.index).map(({ phone, fetching }) => phone.state(fetching))
    // Beside a phone that runs, only that the other one broke is worth a word
    const tellsEnd = phones.length === 0 || this.ended?.how === 'failed' || this.ended?.how === 'hung'
    return {
      status,
      ...(this.simulator ? { systems: ['iphone' as const] } : {}),
      ...(status === 'not-here' ? { reason: this.reason! } : {}),
      phones,
      ...(this.ended && tellsEnd && status === 'ready' ? { ended: { ...this.ended } } : {}),
    }
  }

  onState(listener: (state: PhonesState) => void): void {
    this.stateListeners.add(listener)
  }

  private readonly changed = (): void => {
    const state = this.state()
    const said = JSON.stringify(state)
    if (said === this.told) return
    this.told = said
    for (const listener of this.stateListeners) listener(state)
  }

  // -- Start and end -------------------------------------------------------------------------

  private bridge(index: number): Adb {
    return new Adb(() => this.programs.open(ADB_PORT), serialOf(index), this.o.place.isSlow ? SLOW : 1)
  }

  private freeDisk(): number {
    if (this.o.freeDiskBytes) return this.o.freeDiskBytes()
    // The first start is the first that writes there
    mkdirSync(this.o.dataFolder, { recursive: true })
    const { bavail, bsize } = statfsSync(this.o.dataFolder)
    return bavail * bsize
  }

  private layersOf(system: PhoneSystem): LayerDescription[] {
    return !isAndroid(system) ? [] : [this.android.emulator, this.android.platformTools, this.android.systems[system]]
  }

  /** Whether there is room for one more, said before anything of it is fetched. */
  private refuseWithoutRoom(id: string, system: PhoneSystem): void {
    if (this.simulator) return this.simulator.refuseWithoutRoom()
    // One that starts has not taken its memory yet
    const promised = [...this.slots.values()].filter(({ phone }) => !phone.running).length * PHONE_LIMITS.freeMb
    const free = Math.floor(this.o.freeMemoryMb() - promised)
    if (free < PHONE_LIMITS.freeMb) {
      throw new Error(`A phone needs ${PHONE_LIMITS.freeMb} MB of free memory, and this workspace has ${Math.max(0, free)} MB free${this.slots.size > 0 ? ` beside the phone that runs` : ''}. End what you do not need, or give the workspace a larger size.`)
    }
    const missing = this.layersOf(system).filter(layer => this.o.layers.placeOf(layer) === null)
    const needed = missing.reduce((sum, layer) => sum + (this.o.layers.bytesOf(layer) ?? 0) + layer.unpackedBytes, 0) + (this.programs.isKnown(id, system) ? NEXT_START_BYTES : FIRST_START_BYTES)
    const disk = this.freeDisk()
    if (disk < needed) throw new Error(`A phone with ${PHONE_SYSTEMS[system].name} needs ${shownGb(needed)} GB of free disk for its start, and this workspace has ${shownGb(disk)} GB free. Remove what you do not need, or give the workspace a larger disk.`)
  }

  /** Puts a phone into the next free place and starts it; resolves with it at once, `phone.start()` with the phone that can be used. */
  private begin(system: PhoneSystem): Slot {
    this.refuseUnlessUsable()
    if (isAndroid(system) === (this.simulator !== null)) throw new Error(this.simulator ? OTHER_PHONE.onMac : OTHER_PHONE.onLinux)
    const index = Array.from({ length: PHONE_LIMITS.phones }, (_, i) => i).find(i => !this.slots.has(`phone-${i + 1}`))
    if (index === undefined) throw new Error(PHONE_MESSAGES.tooMany)
    const id = `phone-${index + 1}`
    this.refuseWithoutRoom(id, system)
    const slot: Slot = {
      index, fetching: null,
      phone: new Phone({
        id, system, now: this.now, scale: this.scale, isSlow: this.o.place.isSlow, unusedMs: PHONE_LIMITS.unusedMs,
        ...(this.o.log ? { log: this.o.log } : {}),
        ...(this.o.film ? { film: { ...this.o.film, dir: join(this.o.film.dir, id) } } : {}),
        begin: () => this.launch(slot, system),
        device: onTurned => (this.simulator ?? this.o).device?.(index, onTurned) ?? this.connect(slot, onTurned),
        end: () => this.programs.stop(id),
        changed: this.changed,
      }),
    }
    this.slots.set(id, slot)
    this.ended = undefined
    slot.phone.surface.onFrame((clientId, frame) => { for (const listener of this.frameListeners) listener(clientId, id, frame) })
    // Who asked hears of a failure through the state, and an agent through its own call
    slot.phone.start().catch((error: unknown) => this.over(slot, error instanceof Error ? error.message : String(error)))
    this.changed()
    return slot
  }

  /** Fetches what is missing, and starts the emulator. */
  private async launch(slot: Slot, system: PhoneSystem): Promise<void> {
    const layers = this.layersOf(system)
    const missing = layers.filter(layer => this.o.layers.placeOf(layer) === null)
    const all = missing.reduce((sum, layer) => sum + (this.o.layers.bytesOf(layer) ?? 0), 0)
    let before = 0
    for (const layer of missing) {
      const bytes = this.o.layers.bytesOf(layer) ?? 0
      const tell = (part: number) => {
        slot.fetching = Math.min(99, Math.floor(((before + bytes * part) / Math.max(1, all)) * 100))
        this.changed()
      }
      tell(0)
      await this.o.layers.get(layer, ({ step, percent }) => tell(step === 'fetching' ? percent / 100 : 1)).catch((error: unknown) => { throw new Error(whyNotFetched(error)) })
      before += bytes
    }
    slot.fetching = null
    // It was ended while its tools were on their way
    if (!this.slots.has(slot.phone.id)) throw new Error('The phone was ended before it started.')
    const [emulator, platformTools, image] = layers.map(layer => this.o.layers.placeOf(layer)!)
    const images = Object.fromEntries((Object.keys(ANDROID_SYSTEMS) as AndroidSystem[]).flatMap((one) => {
      const place = one === system ? image! : this.o.layers.placeOf(this.android.systems[one])
      return place ? [[join('system-images', one), place]] : []
    }))
    if (!this.simulator) {
      linkTools(this.tools, { emulator: emulator!, platformTools: platformTools!, images })
      this.giveTools(platformTools!)
    }
    this.changed()
    await this.programs.start(slot.phone.id, slot.index, system).catch((error: unknown) => {
      logEvent('phone.ended', { result: 'not_started', reason: error instanceof Error ? error.message.slice(0, 300) : String(error) }, 'error')
      throw new Error(PHONE_MESSAGES.failed)
    })
    this.openPorts()
  }

  /** The ports of the phones that run are open to the commands. */
  private openPorts(): void {
    if (!this.ports) return
    const running = [...this.slots.values()].filter(({ fetching }) => fetching === null)
    if (running.length === 0) {
      this.ports.close()
      return
    }
    this.ports.open()
    this.ports.keep([ADB_PORT, ...running.flatMap(({ index }) => [phonePorts(index).console, phonePorts(index).bridge])])
    void this.lookAtPorts()
  }

  private async lookAtPorts(): Promise<void> {
    this.lookedAtPorts = this.now()
    const open = await this.o.workspacePorts().catch(() => [])
    if (this.slots.size > 0) this.ports?.setOwn(open)
  }

  /**
   * The phone once Android has started; null, or an error, while it has not. "Started" alone is not enough: Android's services can go and come again just after
   * it, as on a busy machine, and the property says 1 all the time.
   */
  private async connect(slot: Slot, onTurned: () => void): Promise<PhoneDevice | null> {
    const { index } = slot
    const adb = this.bridge(index)
    if (await adb.state() !== 'device') return null
    if (this.o.place.isSlow && !slot.isPatient) slot.isPatient = await makePatient(adb)
    if (!(await hasStarted(adb))) return null
    const service = new EmulatorService(() => this.programs.open(phonePorts(index).service))
    const phone = new AndroidPhone(adb, service, { ...PHONE_SCREEN }, onTurned, this.o.place.isSlow ? SLOW : this.scale)
    await phone.prepare()
    if ((await phone.settings()).hasNetwork) await phone.isConnected()
    return phone
  }

  private programEnded(id: string, how: string, said: string): void {
    const slot = this.slots.get(id)
    // Its last words are for whoever runs the machine: nothing of what somebody typed is among them
    logEvent('phone.program_ended', { phone: id, how, said: said.trim().slice(-600) }, 'warn')
    if (slot) this.over(slot, this.simulator ? `Apple's simulator was closed or ended by itself (${how}).` : how === 'SIGKILL' ? KILLED : wordsOfEmulator(said) ?? `The emulator ended by itself (${how}).`)
  }

  private over(slot: Slot, reason: string): void {
    const { id } = slot.phone
    const why = slot.phone.over(reason)
    if (this.slots.get(id) !== slot) return
    this.programs.stop(id)
    this.slots.delete(id)
    for (const [sessionId, of] of this.phoneOf) if (of === id) this.phoneOf.delete(sessionId)
    this.ended = why
    this.openPorts()
    this.changed()
  }

  private sweep(): void {
    for (const slot of [...this.slots.values()]) {
      slot.phone.sweep(this.programs.memoryBytes(slot.phone.id))
      if (slot.phone.isOver) this.over(slot, '')
    }
    if (this.ports && this.slots.size > 0 && this.now() - this.lookedAtPorts >= PORTS_MS * this.scale) void this.lookAtPorts()
  }

  // -- A person --------------------------------------------------------------------------------

  private slot(id: string): Slot {
    const slot = this.slots.get(id)
    if (!slot) throw new Error(PHONE_MESSAGES.gone)
    return slot
  }

  async start(system: PhoneSystem, caller: BrowserPanelCaller): Promise<PhonesState> {
    assertMayDrive(caller, 'start it', 'phone')
    this.begin(system)
    return this.state()
  }

  async stop(id: string, caller: BrowserPanelCaller): Promise<PhonesState> {
    const slot = this.slot(id)
    slot.phone.surface.takeovers.assertMayChange(caller, 'end it')
    this.end(slot)
    return this.state()
  }

  private end(slot: Slot): void {
    slot.phone.stop('stopped')
    this.over(slot, '')
  }

  takeover(id: string, action: PhoneTakeoverAction, caller: BrowserPanelCaller): void {
    const slot = this.slots.get(id)
    if (action === 'take-over' && !slot?.phone.running) throw new Error(PHONE_MESSAGES.gone)
    slot?.phone.surface.takeovers.act(action, caller)
  }

  async act(id: string, action: PhoneAction, caller: BrowserPanelCaller): Promise<PhonesState> {
    const { phone } = this.slot(id)
    phone.surface.takeovers.assertMayChange(caller, 'press its buttons')
    if (!phone.running) throw new Error(PHONE_MESSAGES.gone)
    await phone.act(action)
    return this.state()
  }

  watch(id: string, options: BrowserPanelWatchOptions | undefined, caller: BrowserPanelCaller): Promise<BrowserPanelWatchResult> {
    const { phone } = this.slot(id)
    if (!phone.running) throw new Error(PHONE_MESSAGES.gone)
    return phone.surface.watch(options, caller)
  }

  unwatch(id: string, caller: BrowserPanelCaller): void {
    this.slots.get(id)?.phone.surface.unwatch(caller)
  }

  frameAck(id: string, seq: unknown, caller: BrowserPanelCaller): void {
    this.slots.get(id)?.phone.surface.frameAck(seq, caller)
  }

  onFrame(listener: (clientId: string, id: string, frame: BrowserPanelFrame) => void): void {
    this.frameListeners.add(listener)
  }

  releaseClient(clientId: string): void {
    for (const { phone } of this.slots.values()) phone.surface.live.releaseClient(clientId)
  }

  async input(id: string, input: unknown, caller: BrowserPanelCaller): Promise<BrowserPanelInputResult> {
    const slot = this.slots.get(id)
    return slot ? slot.phone.surface.input(input, caller) : { accepted: false, applied: 0, reason: 'unknown-instance' }
  }

  // -- The agents ---------------------------------------------------------------------------------

  /** The member wrote to a chat: its phone is the agent's again, when they had taken it from that agent. */
  messageFrom(sessionId: string, from: string | undefined): void {
    for (const { phone } of this.slots.values()) phone.surface.messageFrom(sessionId, from)
  }

  /** The chat's turn is over: its agent drives none any more. The phone stays its own until another chat needs it. */
  agentLeft(sessionId: string): void {
    for (const { phone } of this.slots.values()) phone.surface.agentLeft(sessionId)
  }

  /**
   * A phone for the agent of a chat: its own one, one that no other chat uses, or a new one. With `system`, only one that has it. Resolves with it at once;
   * it may still start.
   */
  startFor(sessionId: string, system?: PhoneSystem): { id: string; isNew: boolean } {
    this.refuseUnlessUsable()
    const suits = (slot: Slot) => !system || slot.phone.system === system
    const taken = new Set([...this.phoneOf].filter(([other]) => other !== sessionId).map(([, id]) => id))
    const mine = this.slots.get(this.phoneOf.get(sessionId) ?? '')
    const found = mine && suits(mine) ? mine : [...this.slots.values()].find(slot => suits(slot) && !taken.has(slot.phone.id))
    const slot = found ?? this.begin(system ?? (this.simulator ? 'iphone' : USUAL_PHONE))
    this.phoneOf.set(sessionId, slot.phone.id)
    return { id: slot.phone.id, isNew: !found }
  }

  /** The phone that the agent of a chat means. */
  phoneFor(sessionId: string, id?: string): Phone {
    this.refuseUnlessUsable()
    const known = id ?? this.phoneOf.get(sessionId) ?? (this.slots.size === 1 ? [...this.slots.keys()][0] : undefined)
    const slot = known === undefined ? undefined : this.slots.get(known)
    if (!slot) {
      const why = this.ended?.reason ? ` The last one ended: ${this.ended.reason}` : this.ended?.how === 'unused' ? ' The last one ended because nobody used it for 10 minutes.' : ''
      throw new Error(id ? `There is no phone "${id}".${why}` : `No phone runs for this chat. Start one with \`start\`.${why}`)
    }
    this.phoneOf.set(sessionId, slot.phone.id)
    return slot.phone
  }

  /** Percent of what is fetched for a phone; null: nothing is. */
  fetchingOf(id: string): number | null {
    return this.slots.get(id)?.fetching ?? null
  }

  /** Waits until the phone can be used, at most `limitMs`; null: it still starts. */
  async ready(id: string, limitMs: number, goOn: () => boolean): Promise<Phone | null> {
    const slot = this.slot(id)
    let failed: Error | null = null
    slot.phone.start().catch((error: unknown) => { failed = error instanceof Error ? error : new Error(String(error)) })
    const until = this.now() + limitMs
    while (!slot.phone.running) {
      if (failed) throw failed
      if (!goOn() || this.now() >= until) return null
      await pause(200)
    }
    return slot.phone
  }

  /** An agent ends the phone of its chat. */
  stopFor(sessionId: string, id?: string): void {
    const { id: known } = this.phoneFor(sessionId, id)
    this.end(this.slot(known))
  }

  /** Empties the phone of a chat: the next start is that of a new one. */
  forgetFor(sessionId: string, id?: string): PhoneSystem {
    const phone = this.phoneFor(sessionId, id)
    const { system } = phone
    this.end(this.slot(phone.id))
    this.programs.forget(phone.id, system)
    return system
  }

  // -- Its end ---------------------------------------------------------------------------------------

  get idle(): boolean {
    return this.slots.size === 0
  }

  /** The runner stops: the phones write what they have, for a moment. */
  async shutdown(): Promise<void> {
    clearInterval(this.sweeper)
    for (const slot of [...this.slots.values()]) this.end(slot)
    this.ports?.close()
    const until = Date.now() + 5_000
    while (this.programs.memoryBytes() > 0 && Date.now() < until) await pause(100)
    this.programs.kill()
  }
}

/** Commands write in the folder of their tools. What one of them put in the place of a part of it is no reason for the workspace, or for a phone, not to start. */
function withTools(change: () => void): void {
  try {
    change()
  } catch (error) {
    logEvent('phone.tools_refused', { reason: error instanceof Error ? error.message.slice(0, 300) : String(error) }, 'warn')
  }
}

const OTHER_PHONE = {
  onMac: 'On a Mac of the organisation the phones are iPhones. An Android phone runs in a workspace on Linux.',
  onLinux: 'An iPhone runs in a workspace on a Mac of the organisation only: Apple allows its simulator on no other computer.',
} as const

function whyNotFetched(error: unknown): string {
  if (!(error instanceof LayerError)) return PHONE_MESSAGES.failed
  switch (error.problem) {
    case 'disk_full': return `The disk of this workspace has no room for the Android tools: ${error.message}.`
    case 'not_reached': return `The Android tools could not be fetched: ${error.message}. The workspace needs dl.google.com, or the place that your installation names for such files.`
    case 'wrong_sum': return `What came as the Android tools is not what Google gives out, so it was thrown away: ${error.message}.`
    default: return `The Android tools could not be put into this workspace: ${error.message}.`
  }
}

/** Nobody here ends it that way without knowing why: the machine does, when its memory runs out. */
const KILLED = 'The machine ended the emulator, most likely because its memory ran out. Close what else runs in the workspace, or choose a larger size, and start the phone again.'

/** What the emulator said last, when it is worth a person's time. */
function wordsOfEmulator(said: string): string | null {
  const line = said.split('\n').map(one => /^(?:FATAL|ERROR|PANIC)\s*[|:]\s*(.+)$/.exec(one.trim())?.[1]).filter(Boolean).at(-1)
  return line ? `The emulator ended: ${line.slice(0, 300)}` : null
}

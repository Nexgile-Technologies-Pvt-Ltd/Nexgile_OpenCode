/**
 * MCH-11 (#2336): what ./worker.ts works with, whatever the system: on Linux Docker (./linux.ts), on Windows and macOS programs of an account of its own
 * (./native/native.ts).
 */
import type { MachineGraphicsCard, MachineLoad, MachineSelf } from '@nexgile/platform-client/schemas/own-machines'
import type { Doors } from './doors.ts'
import type { Identity } from './identity.ts'
import type { RunnerPrograms } from './images.ts'
import type { Log } from './log.ts'
import type { CompanyProxy, Settings } from './settings.ts'
import type { Way } from './way.ts'
import type { Machine } from './work.ts'

export interface HostOptions {
  settings: Settings
  proxy: CompanyProxy | null
  way: Way
  identity: Identity
  doors: Doors
  log: Log
}

export interface Host {
  machine: Machine
  images: RunnerPrograms
  architecture: 'x64' | 'arm64'
  self(): MachineSelf
  load(): MachineLoad
  cards: readonly MachineGraphicsCard[]
  /** Looks again at what changes seldom: cards, tools, consents. Once an hour, and whenever `isStale`. */
  look(): Promise<void>
  isStale: boolean
  /** The workspaces whose door has to be open. */
  living(): Promise<Iterable<string>>
}

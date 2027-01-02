/** A phone as the panel (`phone.ts`) and the agents' tool (`tool.ts`) use it, whoever made it: the Android emulator (`android.ts`), or Xcode's simulator on a Mac (`ios/`, MCH-11). */
import type { PhoneAction } from '@nexgile/shared/protocol'
import type { ScreenPixels } from '../screen/picture.ts'
import type { SurfaceDriver } from '../screen/surface.ts'
import type { PhoneScreen } from './tree.ts'

export interface InstalledApp {
  /** Its package's name; absent when it was there already in the same version. */
  app?: string
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

export interface PhoneDevice extends SurfaceDriver {
  /** What an app for it is: how its file or folder ends, and what an agent hears that names another. */
  readonly installs: { ending: RegExp; hint: string }
  /** As it is held now. */
  readonly size: { width: number; height: number }
  settings(): Promise<{ isDark: boolean; hasNetwork: boolean; language: string; app?: string }>
  picture(): Promise<ScreenPixels>
  /** The parts of its screen, as its accessibility service says them. */
  screen(): Promise<PhoneScreen>
  tap(x: number, y: number, how?: { isLong?: boolean; times?: number }): Promise<void>
  drag(fromX: number, fromY: number, toX: number, toY: number): Promise<void>
  key(name: string): Promise<void>
  type(text: string): Promise<void>
  clearField(chars: number): Promise<void>
  /** What it says stands in the place of "done". */
  act(action: PhoneAction): Promise<string | void>
  install(path: string): Promise<InstalledApp>
  open(app: string): Promise<void>
  openAddress(url: string): Promise<void>
  close(app: string): Promise<void>
  clear(app: string): Promise<void>
  uninstall(app: string): Promise<void>
  /** The apps that somebody installed, each with when, as text that can be put in order. */
  packages(): Promise<Map<string, string>>
  isRunning(app: string): Promise<boolean>
  /** What it said last when it crashed; null: it did not. */
  crash(app: string): Promise<string | null>
  log(options: { lines: number; level: LogLevel; app?: string }): Promise<string[]>
  answers(limitMs: number): Promise<boolean>
}

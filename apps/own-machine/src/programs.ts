/**
 * MCH-9 (#2334): the versions of this program on this machine, and which of them runs. The one that the administrator installed starts and watches the one that does
 * the work (`run`), so an update is a new file and a new start, and nothing of the system has to be changed for it.
 *
 * A new version is on trial: within `TRIAL_MS` it has to be connected to Nexgile for a while (`alive`). When it ends before, or does not get that far, the one before
 * works again. That one says so to the platform, and tries the same version `TRIES` times at most.
 */
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { compareVersions } from '../../platform-api/src/modules/own-machines/wire/release.ts'
import { writeWhole } from './identity.ts'
import { VERSION } from './version.ts'

export const TRIAL_MS = 5 * 60_000
export const TRIES = 3
/** The worker ends with it when it put a newer version in its place. */
export const NEW_VERSION = 75

const Version = z.string().regex(/^\d{1,5}\.\d{1,5}\.\d{1,5}$/)
const WentBack = z.object({ version: Version, at: z.iso.datetime(), problem: z.enum(['not_started', 'not_connected', 'signature']), tries: z.number().int() })
const State = z.object({
  /** The version that works, or is on trial. */
  version: Version,
  /** The one that it goes back to; null: the installed one. */
  before: Version.nullable(),
  onTrial: z.boolean(),
  /** How often the one on trial was started: the power may fail meanwhile. */
  starts: z.number().int(),
  wentBack: WentBack.nullable(),
})
export type ProgramState = z.infer<typeof State>
const Alive = z.object({ version: Version, at: z.iso.datetime() })

/** The program is one file with the runtime in it; from the source code it is Bun with a file. */
export const IS_PACKED = import.meta.path.startsWith('/$bunfs/') || /^[A-Z]:[/\\]~BUN[/\\]/.test(import.meta.path)
export const thisProgram = (): string[] => (IS_PACKED ? [process.execPath] : [process.execPath, Bun.main])

export class Programs {
  private readonly file: string
  constructor(private readonly folder: string) {
    this.file = join(folder, 'program.json')
  }

  /** What is written down; the installed program when that is newer, or when what is written down is not there. */
  read(): ProgramState {
    const own: ProgramState = { version: VERSION, before: null, onTrial: false, starts: 0, wentBack: null }
    let state: ProgramState
    try {
      state = State.parse(JSON.parse(readFileSync(this.file, 'utf8')))
    } catch {
      return own
    }
    if (compareVersions(state.version, VERSION) <= 0) return { ...own, wentBack: state.wentBack }
    return this.has(state.version) ? state : { ...own, wentBack: state.wentBack }
  }

  write(state: ProgramState): void {
    writeWhole(this.file, `${JSON.stringify(state, null, 2)}\n`)
  }

  pathOf(version: string): string {
    return join(this.folder, 'programs', version, process.platform === 'win32' ? 'nexgile-machine.exe' : 'nexgile-machine')
  }

  private has(version: string): boolean {
    return (statSync(this.pathOf(version), { throwIfNoEntry: false })?.size ?? 0) > 0
  }

  /** How `version` is started. */
  command(version: string): string[] {
    return version === VERSION || !this.has(version) ? thisProgram() : [this.pathOf(version)]
  }

  /** Puts a file in the place of a version. */
  put(version: string, file: string): void {
    mkdirSync(join(this.pathOf(version), '..'), { recursive: true, mode: 0o700 })
    renameSync(file, this.pathOf(version))
  }

  /** `running` made way for `version`, which has to show that it works. */
  tryNext(version: string, running: string): void {
    const { wentBack } = this.read()
    rmSync(this.aliveFile, { force: true })
    this.write({ version, before: running, onTrial: true, starts: 0, wentBack })
  }

  goBack(problem: 'not_started' | 'not_connected', now: Date): ProgramState {
    const state = this.read()
    this.write({ ...state, version: state.before ?? VERSION, before: null, onTrial: false, starts: 0 })
    this.failed(state.version, problem, now)
    return this.read()
  }

  /** `version` is of no use here, whether it ran or not. */
  failed(version: string, problem: NonNullable<ProgramState['wentBack']>['problem'], now: Date): void {
    const state = this.read()
    this.write({ ...state, wentBack: { version, at: now.toISOString(), problem, tries: (state.wentBack?.version === version ? state.wentBack.tries : 0) + 1 } })
  }

  private get aliveFile(): string {
    return join(this.folder, 'alive.json')
  }

  /** The worker has been connected for a while. */
  isAlive(): void {
    writeWhole(this.aliveFile, JSON.stringify({ version: VERSION, at: new Date().toISOString() }))
  }

  /** Whether `version` said so, after `since`. */
  saidAlive(version: string, since: Date): boolean {
    try {
      const said = Alive.parse(JSON.parse(readFileSync(this.aliveFile, 'utf8')))
      return said.version === version && Date.parse(said.at) >= since.getTime()
    } catch {
      return false
    }
  }

  /** The files of versions that nobody goes back to. */
  forget(keep: readonly string[]): void {
    let there: string[] = []
    try {
      there = readdirSync(join(this.folder, 'programs'))
    } catch {
      return
    }
    for (const version of there) {
      if (keep.includes(version)) continue
      try {
        rmSync(join(this.folder, 'programs', version), { recursive: true, force: true })
      } catch (err) {
        // a workspace without a container may still be watched by that version, and Windows keeps the file of a program that runs
        if (process.platform !== 'win32') throw err
      }
    }
  }
}

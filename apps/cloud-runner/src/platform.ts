/**
 * The runner's `PlatformServices` (RUN-10 step 6), built on server-core's headless platform:
 *
 * - `trashItem(path)` moves the item into `${NEXGILE_CONFIG_DIR}/.trash/<yyyy-mm-dd>/` (UTC), so a
 *   deleted custom mode (`modes:delete`) can be brought back instead of being gone for good. Proposed:
 *   RUN-08's daily maintenance empties days older than 30.
 * - `openPath`, `openExternal`, `showItemInFolder`, `quit` and `systemDarkMode` stay undefined: there is
 *   no screen on a runner, and handlers ask the person's tab through client capabilities instead.
 * - `logger` and `captureError` are RUN-12's: JSON lines on stdout (component `engine`), and a captured error is an
 *   `error` line with its stack (`telemetry/crash.ts`). `getLogFilePath` stays undefined: the runner writes no log file.
 */
import { cp, mkdir, rename, rm, stat } from 'node:fs/promises'
import { basename, extname, join, resolve } from 'node:path'
import { createHeadlessPlatform, type PlatformServices } from '@nexgile/server-core/runtime'
import { isInside, type RunnerConfig } from './config.ts'
import { logEvent } from './log.ts'

export const TRASH_FOLDER = '.trash'

/** `<configDir>/.trash/<yyyy-mm-dd>` for `now` (UTC). */
export function trashFolderFor(configDir: string, now = new Date()): string {
  return join(configDir, TRASH_FOLDER, now.toISOString().slice(0, 10))
}

const exists = (path: string) => stat(path).then(() => true, () => false)

/** A name in `folder` not taken yet: `name`, then `name (2).ext`, `name (3).ext`… */
async function freeName(folder: string, name: string): Promise<string> {
  if (!(await exists(join(folder, name)))) return join(folder, name)
  const ext = extname(name)
  const stem = ext ? name.slice(0, -ext.length) : name
  for (let n = 2; n < 10_000; n++) {
    const candidate = join(folder, `${stem} (${n})${ext}`)
    if (!(await exists(candidate))) return candidate
  }
  throw new Error(`the trash folder ${folder} has too many items named ${name}`)
}

export function createTrash(configDir: string, now: () => Date = () => new Date()) {
  const trashRoot = resolve(configDir, TRASH_FOLDER)
  return async function trashItem(path: string): Promise<void> {
    const source = resolve(path)
    // The trash itself, or a folder holding it, cannot go into the trash.
    if (isInside(trashRoot, source) || isInside(source, trashRoot)) throw new Error('This item cannot be moved to the trash')
    await stat(source) // throws ENOENT as shell.trashItem does
    const folder = trashFolderFor(configDir, now())
    await mkdir(folder, { recursive: true })
    const target = await freeName(folder, basename(source))
    try {
      await rename(source, target)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error
      // Another volume: copy, then remove the original.
      await cp(source, target, { recursive: true, preserveTimestamps: true, errorOnExist: true, force: false })
      await rm(source, { recursive: true, force: true })
    }
    logEvent('runner.trash', { name: basename(source), day: basename(folder) })
  }
}

export function createCloudRunnerPlatform(
  cfg: Pick<RunnerConfig, 'configDir'>,
  options: { appVersion?: string; base?: PlatformServices; logger?: PlatformServices['logger']; captureError?: (error: Error) => void } = {},
): PlatformServices {
  const base = options.base ?? createHeadlessPlatform({ appVersion: options.appVersion })
  return {
    ...base,
    trashItem: createTrash(cfg.configDir),
    ...(options.logger ? { logger: options.logger } : {}),
    ...(options.captureError ? { captureError: options.captureError } : {}),
  }
}

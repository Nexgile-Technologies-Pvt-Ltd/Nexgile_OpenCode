/**
 * Looks now and then whether the file with the settings is still the one that this program has read. The settings are read once, at the
 * start: whoever changes the file while the program works sees in the log that nothing of it holds yet. The line names the file and
 * nothing that stands in it.
 */
import { readFile } from 'node:fs/promises'
import type { Log } from './log.ts'
import type { Part } from './parts.ts'
import { digestOfSettings, type Settings } from './settings.ts'

const EVERY_MS = 5_000

export function settingsFilePart({ settings: { file, fileDigest }, log }: { settings: Pick<Settings, 'file' | 'fileDigest'>; log: Log }, everyMs = EVERY_MS): Part {
  let timer: ReturnType<typeof setTimeout> | undefined
  let isStopped = false
  let looking = Promise.resolve()
  let seen = fileDigest
  const look = async (path: string) => {
    // a file that is being replaced is not there for a moment, and somebody who takes it away changes nothing for this program
    const digest = await readFile(path, 'utf8').then(digestOfSettings, () => null)
    if (digest === null || digest === seen) return
    seen = digest
    if (digest === fileDigest) log.info('settings_file_as_before', { file: path, says: 'The file with the settings is again the one that this program works with.' })
    else log.warn('settings_file_changed', { file: path, says: 'The file with the settings was changed. Nothing of the change holds before this program is started again. The command "check" says whether the file can be read.' })
  }
  const next = (path: string) => {
    timer = setTimeout(() => {
      looking = look(path).finally(() => {
        if (!isStopped) next(path)
      })
    }, everyMs)
  }
  return {
    name: 'settings-file',
    async start() {
      if (file !== null && fileDigest !== null) next(file)
    },
    async stop() {
      isStopped = true
      clearTimeout(timer)
      await looking
    },
  }
}

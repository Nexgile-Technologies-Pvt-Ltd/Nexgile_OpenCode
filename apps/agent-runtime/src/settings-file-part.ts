/**
 * Looks now and then whether the file with the settings is still the one that this program has read. The settings are read once, at the
 * start: whoever changes the file while the program works sees in the log that nothing of it holds yet. The line names the file and
 * nothing that stands in it. At the start it also says what can be read in the file and is hardly meant (settings-doubts.ts).
 */
import { readFile } from 'node:fs/promises'
import type { Log } from './log.ts'
import type { Environment } from './models-part.ts'
import type { Part } from './parts.ts'
import { doubtsIn } from './settings-doubts.ts'
import { digestOfSettings, type Settings } from './settings.ts'

const EVERY_MS = 5_000

export function settingsFilePart({ settings: { file, fileDigest, folder }, log, env }: { settings: Pick<Settings, 'file' | 'fileDigest' | 'folder'>; log: Log; env: Environment }, everyMs = EVERY_MS, read = (path: string) => readFile(path, 'utf8')): Part {
  let timer: ReturnType<typeof setTimeout> | undefined
  let isStopped = false
  let looking = Promise.resolve()
  let seen = fileDigest
  let before: string | null = null
  const look = async (path: string) => {
    // a file that is being replaced is not there for a moment, and somebody who takes it away changes nothing for this program
    const digest = await read(path).then(digestOfSettings, () => null)
    // while somebody writes it, a part of it is there. So what is told is what two looks in a row have found
    const isWhole = digest === before
    before = digest
    if (digest === null || digest === seen || !isWhole) return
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
      if (file === null || fileDigest === null) return
      const text = await readFile(file, 'utf8').catch(() => '')
      // the secrets of connections have a line of their own, `connection_secret_missing`
      const doubts = digestOfSettings(text) === fileDigest ? doubtsIn(text, { folder, env }).filter(({ field, isMissing }) => !isMissing || !/^areas\.[^.]+\.connections\./.test(field)) : []
      for (const { field, line, message } of doubts) log.warn('setting_hardly_meant', { file, field, ...(line !== undefined && { line }), says: message })
      next(file)
    },
    async stop() {
      isStopped = true
      clearTimeout(timer)
      await looking
    },
  }
}

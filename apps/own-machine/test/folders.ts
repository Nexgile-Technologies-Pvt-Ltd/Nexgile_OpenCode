/** MCH-11 (#2336): folders and logs for the tests that run on all three systems. */
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const isWindows = process.platform === 'win32'

/** A new folder with a short path, which a Unix socket needs, and the folder of a machine. Windows has no `/tmp`: there scripts/ci.ts gives temporary files a short place. */
export const shortFolder = (name: string): string => realpathSync.native(mkdtempSync(join(isWindows ? tmpdir() : '/tmp', name)))

/** What is left of each runner without a container below `runners`: how it ended, and the end of its log and of its keeper's. */
export function wordsOfRunners(runners: string): Map<string, string> {
  const names = existsSync(runners) ? readdirSync(runners) : []
  return new Map(names.map((name) => [name, ['ended.json', 'keeper.log', 'runner.log'].flatMap((file) => {
    const path = join(runners, name, file)
    return existsSync(path) ? [`${file}: ${readFileSync(path, 'utf8').trimEnd().split('\n').slice(-25).join('\n  ')}`] : []
  }).join('\n')]))
}

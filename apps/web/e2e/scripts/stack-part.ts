/**
 * One part of the browser tests, for a job of GitHub (.github/workflows/web-e2e.yml, docs/ci.md).
 *
 *   bun apps/web/e2e/scripts/stack-part.ts 3/16 --project=chromium --grep @smoke
 *   bun apps/web/e2e/scripts/stack-part.ts 3/10 --area=cowork --project=chromium
 *
 * The files are shared out by how long they take, and what follows the part goes to `bun run test:e2e:web` as it is.
 * Playwright's own `--shard` counts tests and gives each job neighbours: on 31 December 2026 one of 24 jobs had 13
 * minutes to do and another was stopped at its 90, because the files with the longest tests stand beside each other.
 */
import { resolve } from 'node:path'
import { evenPart, readPart } from '../../../../scripts/ci/even-parts.ts'
import { watchedRun } from '../../../../scripts/ci/watched-run.ts'
import longFiles from './long-files.json'

const ROOT = resolve(import.meta.dir, '../../../..')
/** From the root of the repository, as Playwright takes a file. */
const FOLDER = 'apps/web/e2e/'

/**
 * The seconds of the files that took three minutes or longer on GitHub's machines on 31 December 2026 (run 52878227243),
 * one test after the other, in the mean of the three browsers. The 400 others that were measured took 92. A file that
 * got longer or shorter, or has gone, only makes the parts less even.
 */
export const LONG_FILES: Readonly<Record<string, number>> = longFiles
const OTHER_FILE = 92

/**
 * A part that says nothing for so long hangs: the longest test has 15 minutes. It is ended and names what it waited for. GitHub keeps no word of a job
 * that it stops at its limit itself (Firefox, part 2, on 1 January 2027, run 53078293344).
 */
const SILENT_MS = 20 * 60_000

export const secondsOf = (file: string): number => LONG_FILES[file] ?? OTHER_FILE

/** The files of one area, for a job that runs that area alone: `--area=cowork` is Cowork, Settings and the sign-in, which stand beside the folders. */
const AREAS: Readonly<Record<string, (file: string) => boolean>> = {
  // The tests of the company map were not run yet with every part of Cowork on
  cowork: (file) => !file.includes('/') && !file.startsWith('company-map'),
}

/** Every file with browser tests, from this folder. Playwright leaves out those that are not for its project (playwright.config.ts). */
export const stackFiles = (area?: string): string[] => {
  const isIn = area === undefined ? () => true : AREAS[area]
  if (!isIn) throw new Error(`No area ${JSON.stringify(area)}; there are: ${Object.keys(AREAS).join(', ')}`)
  return [...new Bun.Glob('**/*.e2e.ts').scanSync({ cwd: resolve(ROOT, FOLDER) })].map((file) => file.replaceAll('\\', '/')).filter(isIn).sort()
}

if (import.meta.main) {
  const [of, ...more] = process.argv.slice(2)
  const AREA = '--area='
  const area = more.find((word) => word.startsWith(AREA))?.slice(AREA.length)
  const options = more.filter((word) => !word.startsWith(AREA))
  const part = readPart(of)
  if (!part) {
    console.error(`The first word is the part, such as 3/16; got ${JSON.stringify(of)}`)
    process.exit(2)
  }
  const files = evenPart(stackFiles(area), part, secondsOf)
  console.log(`Part ${part.part} of ${part.parts}: ${files.length} files, about ${Math.round(files.reduce((sum, file) => sum + secondsOf(file), 0) / 60)} minutes of tests`)
  // Without a file Playwright would run all of them
  if (files.length === 0) process.exit(0)
  const { code } = await watchedRun(['bun', 'run', 'test:e2e:web', ...files.map((file) => FOLDER + file), ...options], { cwd: ROOT, silentMs: SILENT_MS })
  process.exit(code)
}

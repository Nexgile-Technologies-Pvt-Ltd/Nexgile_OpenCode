/**
 * One part of all unit tests, for a job of GitHub (docs/ci.md).
 *
 *   bun scripts/ci/unit-part.ts 2/6 [the file for the list of red test files]
 *
 * `bun run test` runs the same files one after the other in one process. That took longer than the 60 minutes of the
 * job: on 31 December 2026 it was stopped with 956 of 6,811 files done (run 52878227212), and what was red behind
 * them was seen by nobody. Here each processor takes a file at a time, each file has its own globals (`--parallel`),
 * and the jobs share the files (`--shard`).
 *
 * Some tests measure how long something takes, or wait a set time for it. Beside three others they can be red on a
 * machine that is only busy. So each red file runs once more alone, which is how all of them ran before, and that
 * counts. What was red the first time is said all the same: a test can also have found two things that meet.
 *
 * GitHub's Windows and Mac machines take several times as long for the same test as its Linux ones. In the first run that came to its end there (53222606763), 102 tests
 * on the Mac and 142 on Windows ended because their five seconds were over, and nobody saw what they had found. So a test that names no time of its own gets more there.
 *
 * A run that says nothing for ten minutes is ended and says what hung (`watchedRun`), so the red files before it are still named.
 *
 * The first part also runs the `*.isolated.ts` files (scripts/run-isolated-tests.ts), also after a red file.
 */

import { writeFileSync } from 'fs'
import { resolve } from 'path'
import { readPart } from './even-parts'
import { failingTestFiles } from './failing-test-files'
import { type Ended, watchedRun } from './watched-run'

const ROOT = resolve(import.meta.dir, '../..')
/** With more red files than this it is no matter of a busy machine, and the second look would take the job's time. */
export const MOST_AGAIN = 60

/** What a test gets on a slow machine that says nothing of its time, instead of Bun's five seconds. */
const longerOn = (platform: NodeJS.Platform): string[] => (platform === 'linux' ? [] : ['--timeout', '20000'])

const CAME_TO_ITS_END = /^Ran \d+ tests? across \d+ files?\./m

/** Runs Bun with these words, shows what it says, and keeps it. */
export type Run = (args: string[]) => Promise<Ended>

export interface PartResult {
  /** 0 when everything of this part passed, in the end. */
  code: number
  /** The files that are red. */
  red: string[]
  /** The files that were red beside others and passed alone. */
  passedAlone: string[]
}

export async function runPart({ part, parts }: { part: number; parts: number }, run: Run, platform: NodeJS.Platform = process.platform): Promise<PartResult> {
  const test = ['test', ...longerOn(platform)]
  const red: string[] = []
  const passedAlone: string[] = []
  let code = 0
  const all = await run([...test, '--parallel', `--shard=${part}/${parts}`])
  if (all.code !== 0) {
    const first = failingTestFiles(all.output)
    // Bun itself broke in the middle, or found no test: nobody knows what is red
    if (first.length === 0 || !CAME_TO_ITS_END.test(all.output)) code = all.code
    if (first.length > MOST_AGAIN) red.push(...first)
    else for (const file of first) ((await run([...test, `./${file}`])).code === 0 ? passedAlone : red).push(file)
  }
  if (part === 1) {
    const isolated = await run(['scripts/run-isolated-tests.ts'])
    if (isolated.code !== 0) {
      code ||= isolated.code
      red.push(...failingTestFiles(isolated.output))
    }
  }
  return { code: code || (red.length > 0 ? 1 : 0), red, passedAlone }
}

const runBun: Run = (args) => watchedRun([process.execPath, ...args], { cwd: ROOT })

if (import.meta.main) {
  const which = readPart(process.argv[2])
  if (!which) {
    console.error('Usage: bun scripts/ci/unit-part.ts <part>/<parts> [the file for the list of red test files], for example 2/6')
    process.exit(2)
  }
  // The tests of the Pi agent start its bundle
  const built = await runBun(['run', 'server:build:subprocess'])
  if (built.code !== 0) process.exit(built.code)
  const { code, red, passedAlone } = await runPart(which, runBun)
  for (const file of passedAlone) console.log(`${process.env.GITHUB_ACTIONS ? '::warning::' : ''}${file} was red beside other tests and passed alone.`)
  if (red.length > 0) console.log(`Red test files:\n${red.join('\n')}`)
  if (process.argv[3]) writeFileSync(process.argv[3], `${(red.length > 0 || code === 0 ? red : ['(no failing test file found in the output)']).join('\n')}\n`)
  process.exit(code)
}

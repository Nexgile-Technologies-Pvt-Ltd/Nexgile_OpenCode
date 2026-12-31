/**
 * One part of all unit tests, for a job of GitHub (docs/ci.md).
 *
 *   bun scripts/ci/unit-part.ts 2/6
 *
 * `bun run test` runs the same files one after the other in one process. That took longer than the 60 minutes of the
 * job: on 31 December 2026 it was stopped with 956 of 6,811 files done (run 52878227212), and what was red behind
 * them was seen by nobody. Here each processor takes a file at a time, each file has its own globals (`--parallel`),
 * and the jobs share the files (`--shard`).
 *
 * The first part also runs the `*.isolated.ts` files (scripts/run-isolated-tests.ts). A red test of one step does not
 * keep the other from running, so one run names everything that is red.
 */

import { resolve } from 'path'

const ROOT = resolve(import.meta.dir, '../..')

/** `2/6` as numbers, or null for anything that is no part of a whole. */
export function readPart(text: string | undefined): { part: number; parts: number } | null {
  const found = /^([1-9]\d?)\/([1-9]\d?)$/.exec(text ?? '')
  if (!found) return null
  const [part, parts] = [Number(found[1]), Number(found[2])]
  return part <= parts ? { part, parts } : null
}

/** What this part runs, in this order, each to its end. */
export function commandsOf({ part, parts }: { part: number; parts: number }): string[][] {
  return [
    ['test', '--parallel', `--shard=${part}/${parts}`],
    ...(part === 1 ? [['scripts/run-isolated-tests.ts']] : []),
  ]
}

if (import.meta.main) {
  const which = readPart(process.argv[2])
  if (!which) {
    console.error('Usage: bun scripts/ci/unit-part.ts <part>/<parts>, for example 2/6')
    process.exit(2)
  }
  const run = (args: string[]): number =>
    Bun.spawnSync([process.execPath, ...args], { cwd: ROOT, stdout: 'inherit', stderr: 'inherit', stdin: 'ignore' }).exitCode ?? 1
  // The tests of the Pi agent start its bundle
  const built = run(['run', 'server:build:subprocess'])
  if (built !== 0) process.exit(built)
  const codes = commandsOf(which).map(run)
  process.exit(codes.find((code) => code !== 0) ?? 0)
}

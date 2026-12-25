#!/usr/bin/env bun
/**
 * The run with faults by hand (GTW-8). It needs a PostgreSQL on this machine, `AGENTS_LOAD_DATABASE_URL` or `TEST_DATABASE_URL`.
 *
 *     bun run load:faults --actions 300                                       a small one, about a minute
 *     bun run load:faults --actions 11600 --stops 50 --keep                   the large one, about 15 minutes. It keeps its result in `results`
 *     bun run load:faults --actions 300 --off check                           without a protection: key, check, reservation or hiding
 *     bun run load:faults --actions 300 --through door                        the orders come from agents of another kit, through the open door
 *     bun run load:faults --restart 'pg_ctl -D <folder> -m immediate restart' restarts PostgreSQL itself, not only the way to it
 *     bun run load:faults --trouble '<command>'                               does something to PostgreSQL and undoes it, such as filling its disk
 *
 * It ends with 1 when something is wrong that nobody was told of.
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { cpus, platform, release, totalmem } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { mistakesOf } from './compare.ts'
import { PROTECTIONS, type Protection } from './protections.ts'
import { runWithFaults, type RunOptions } from './run.ts'

const { values } = parseArgs({
  options: {
    seed: { type: 'string', default: '1' },
    actions: { type: 'string', default: '300' },
    share: { type: 'string', default: '0.3' },
    stops: { type: 'string', default: '3' },
    'database-stops': { type: 'string', default: '1' },
    'system-stops': { type: 'string', default: '1' },
    runtimes: { type: 'string', default: '2' },
    'cases-at-once': { type: 'string', default: '5' },
    'agents-at-once': { type: 'string', default: '4' },
    speed: { type: 'string', default: '30' },
    off: { type: 'string' },
    through: { type: 'string', default: 'workflow' },
    restart: { type: 'string' },
    trouble: { type: 'string' },
    keep: { type: 'boolean', default: false },
  },
})
const number = (name: Exclude<keyof typeof values, 'off' | 'through' | 'restart' | 'trouble' | 'keep'>): number => {
  const value = Number(values[name])
  if (!Number.isFinite(value) || value < 0) throw new Error(`--${name} takes a number.`)
  return value
}
if (values.off !== undefined && !(values.off in PROTECTIONS)) throw new Error(`--off takes one of ${Object.keys(PROTECTIONS).join(', ')}.`)
if (values.through !== 'workflow' && values.through !== 'door') throw new Error('--through takes workflow or door.')
if (values.restart !== undefined && values.trouble !== undefined) throw new Error('--restart and --trouble do not go together.')

/** Not with `spawnSync`: the made-up company and the way to the database are in this process, and go on meanwhile. */
async function command(line: string): Promise<void> {
  const exitCode = await Bun.spawn(['sh', '-c', line], { stdin: 'ignore', stdout: 'ignore', stderr: 'inherit' }).exited
  if (exitCode !== 0) throw new Error(`The command for PostgreSQL ended with ${exitCode}.`)
}

const git = (...args: string[]): string => spawnSync('git', args, { cwd: import.meta.dir, encoding: 'utf8' }).stdout.trim()
const machine = { cpus: cpus().length, cpuModel: cpus()[0]?.model.trim() ?? 'unknown', memoryGiB: Math.round(totalmem() / 2 ** 30), os: `${platform()} ${release()}`, bun: Bun.version }
const began = new Date()
const options: RunOptions = {
  seed: number('seed'),
  actions: number('actions'),
  share: number('share'),
  stops: number('stops'),
  databaseStops: number('database-stops'),
  systemStops: number('system-stops'),
  runtimes: number('runtimes'),
  casesAtOnce: number('cases-at-once'),
  agentsAtOnce: number('agents-at-once'),
  speed: number('speed'),
  ...(values.off !== undefined && { off: values.off as Protection }),
  through: values.through,
  ...(values.restart !== undefined && { restartDatabase: () => command(values.restart!) }),
  ...(values.trouble !== undefined && { troubleDatabase: () => command(values.trouble!) }),
  log: (line) => console.log(`${new Date().toISOString().slice(11, 19)} ${line}`),
}
const result = await runWithFaults(options)
const wrong = [...mistakesOf(result.comparison), ...(result.readable.places.length > 0 ? [`readable: ${result.readable.places.join(', ')}`] : [])]
const kept = { at: began.toISOString(), commit: git('rev-parse', 'HEAD'), changedSinceCommit: git('status', '--porcelain', '--untracked-files=no') !== '', machine, wrong, ...result }
const text = `${JSON.stringify(kept, null, 2)}\n`
console.log(text)
if (values.keep) {
  const folder = join(import.meta.dir, 'results')
  mkdirSync(folder, { recursive: true })
  const file = join(folder, `${began.toISOString().slice(0, 10)}-${options.actions}-seed-${options.seed}${options.through === 'door' ? '-through-the-door' : ''}${options.off ? `-without-${options.off}` : ''}.json`)
  writeFileSync(file, text)
  console.log(`Kept in ${file}`)
}
console.log(wrong.length === 0 ? 'Nothing is wrong that nobody was told of.' : `Wrong: ${wrong.join(', ')}`)
process.exit(wrong.length === 0 ? 0 : 1)

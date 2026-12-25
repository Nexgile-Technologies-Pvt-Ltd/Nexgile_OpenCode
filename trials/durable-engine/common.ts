import { spawn, execFileSync, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { cpus, totalmem } from 'node:os'
import type { Driver } from './contract'
import { dbosDriver } from './dbos-driver'
import { temporalDriver } from './temporal-driver'

export type EngineName = 'dbos' | 'temporal' | 'temporal-node'
export const CASE_STEPS = ['1-read', '2-check', 'p-a-1', 'p-a-2', 'p-b-1', 'p-b-2', 'p-c-1', 'p-c-2', '3-decide', '4-act', '5-tell']
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
export const between = (a: number, b: number) => a + Math.random() * (b - a)
export const machine = () => `${cpus().length} x ${cpus()[0]!.model}, ${Math.round(totalmem() / 2 ** 30)} GB, ${process.platform} ${process.arch}, Bun ${Bun.version}, Node.js ${execFileSync('node', ['--version']).toString().trim()}`

export async function driverOf(engine: EngineName, options: { version?: string } = {}): Promise<Driver> {
  return engine === 'dbos' ? await dbosDriver(options) : await temporalDriver(engine)
}
export function prepareWorker(engine: EngineName, code = 'v1'): void {
  if (engine === 'dbos') return
  execFileSync('bun', ['temporal-worker.ts'], { env: { ...process.env, CODE: code, BUNDLE: '1' }, stdio: 'ignore' })
  if (engine === 'temporal-node' && !existsSync('dist/temporal-worker.mjs')) execFileSync('bun', ['build', 'temporal-worker.ts', '--target=node', '--packages=external', '--outfile', 'dist/temporal-worker.mjs'])
}
/** A test that ends early must not leave a worker behind, which would do the work of the next test. */
const children = new Set<ChildProcess>()
process.on('exit', () => { for (const child of children) child.kill('SIGKILL') })
export interface WorkerProcess { child: ChildProcess; ready: Promise<number>; stop(signal?: NodeJS.Signals): Promise<void>; log(): string }
export function startWorker(engine: EngineName, env: Record<string, string> = {}): WorkerProcess {
  const [command, args] = engine === 'dbos' ? ['bun', ['dbos-worker.ts']] : engine === 'temporal' ? ['bun', ['temporal-worker.ts']] : ['node', ['dist/temporal-worker.mjs']]
  const begun = performance.now()
  const child = spawn(command as string, args as string[], { env: { ...process.env, TASK_QUEUE: engine, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
  children.add(child)
  child.on('exit', () => children.delete(child))
  let log = ''
  const ready = new Promise<number>((resolve, reject) => {
    child.stdout!.on('data', (d) => { log += d; if (String(d).includes('ready ')) resolve(performance.now() - begun) })
    child.stderr!.on('data', (d) => { log += d })
    child.on('exit', (code) => reject(new Error(`the worker ended with ${code}: ${log.slice(-2000)}`)))
  })
  ready.catch(() => {})
  return {
    child, ready, log: () => log,
    stop: (signal = 'SIGKILL') => new Promise((resolve) => { if (child.exitCode !== null || child.signalCode) return resolve(); child.on('exit', () => resolve()); child.kill(signal) }),
  }
}
/** Resident memory of a process in MB. */
export const memoryOf = (pid: number) => Math.round(Number(execFileSync('ps', ['-o', 'rss=', '-p', String(pid)]).toString()) / 1024)
export const cpuSeconds = (pid: number) => { const f = require('node:fs').readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' '); return (Number(f[11]) + Number(f[12])) / 100 }

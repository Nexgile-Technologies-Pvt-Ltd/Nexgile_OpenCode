/**
 * A function that calculates for ever and never waits lets nothing else run in its process: not its own time limit, and not the word to
 * the Runtime that the worker is alive. So a second thread looks whether the first one still turns, and ends the process when it does
 * not. Whoever started the process starts it again: a container does this by itself.
 */
import { Worker } from 'node:worker_threads'

/** In JavaScript and as a text: the kit can be built into one file, and then there is no other file to start. */
const THREAD = `
const { workerData } = require('node:worker_threads')
const { writeSync } = require('node:fs')
const { turns, seconds, line } = workerData
let last = -1
let silent = 0
// counts its own looks and no time: a machine that slept has not been blocked
setInterval(() => {
  const now = Atomics.load(turns, 0)
  silent = now === last ? silent + 1 : 0
  last = now
  if (silent < seconds) return
  try { writeSync(2, line + '\\n') } catch {}
  process.kill(process.pid, 'SIGKILL')
}, 1000)
`

const isDebugged = (): boolean => [...process.execArgv, ...(process.env.NODE_OPTIONS ?? '').split(/\s+/)].some((arg) => arg.startsWith('--inspect'))

/** Gives the function that ends the watch. A person at a breakpoint is no blocked worker, so with a debugger there is none. */
export function watchProcess(seconds: number, line: string): () => void {
  if (seconds <= 0 || isDebugged()) return () => {}
  const turns = new Int32Array(new SharedArrayBuffer(4))
  const tick = setInterval(() => Atomics.add(turns, 0, 1), 500)
  tick.unref()
  // without the options of this process: a loader for TypeScript would be loaded a second time
  const thread = new Worker(THREAD, { eval: true, execArgv: [], env: {}, workerData: { turns, seconds, line } })
  // it holds nobody up, and when it cannot start, the worker works without it
  thread.unref()
  thread.on('error', () => {})
  return () => {
    clearInterval(tick)
    void thread.terminate()
  }
}

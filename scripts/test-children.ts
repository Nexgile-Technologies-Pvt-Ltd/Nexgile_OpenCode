/**
 * On a Mac, `bun test` can tell the end of a very short program while `spawn` of `node:child_process` still starts it
 * (https://github.com/oven-sh/bun/issues/45483, seen with 1.3.14 to 1.4.4). Nobody can listen by then: the test waits
 * for an end that was told already, and what the program wrote is thrown away. In the run 53222606763 five of 18
 * commands in an editor's terminal hung like that, and with them the tests of a list of files, of a database dump and
 * of abandoned folders.
 *
 * Bun puts the end off to the next tick, as Node.js does. But the start itself lets such ticks run. Here they wait
 * until `spawn` has answered, so whoever started the program hears of its end. Nothing else is different.
 */
import { ChildProcess } from 'node:child_process'

type Starts = { spawn(this: ChildProcess, options: unknown): unknown }

/** From here on no end of a program is told before its start has answered. Call it on a Mac. */
export function tellEndsAfterStarts(): void {
  const starts = ChildProcess.prototype as unknown as Starts
  const { spawn } = starts
  starts.spawn = function (options) {
    const { nextTick } = process
    const later: Parameters<typeof nextTick>[] = []
    let hasStarted = false
    // Bun's streams are loaded with the first program and keep the function that they find: it must go on working after the start
    process.nextTick = (...tick: Parameters<typeof nextTick>) => void (hasStarted ? nextTick(...tick) : later.push(tick))
    try {
      return spawn.call(this, options)
    } finally {
      hasStarted = true
      process.nextTick = nextTick
      for (const tick of later) nextTick(...tick)
    }
  }
}

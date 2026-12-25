#!/usr/bin/env node
/** `nexgile-agents`: runs in Node.js 22 and later, and in Bun. */
import { createInterface } from 'node:readline/promises'
import type { Surroundings } from './command.ts'
import { CommandError, EXIT } from './exit.ts'
import { run } from './run.ts'

/** Asks on the error output, so that a pipe gets the answer of the command alone. */
async function ask(question: string): Promise<string> {
  const reader = createInterface({ input: process.stdin, output: process.stderr })
  try {
    // in the middle of a question the terminal gives Ctrl+C and Ctrl+D to the reader alone, and the question would wait for ever
    const stopped = new Promise<never>((_, reject) => {
      for (const event of ['SIGINT', 'close'] as const) reader.once(event, () => reject(new CommandError(EXIT.stopped, 'stopped', 'Stopped.')))
    })
    return await Promise.race([reader.question(question), stopped])
  } catch (err) {
    // the message begins on a line of its own
    process.stderr.write('\n')
    throw err
  } finally {
    reader.close()
  }
}

const told = new AbortController()
function untilStopped(): AbortSignal {
  // the types of Bun leave the signals out
  const signals = process as NodeJS.EventEmitter
  // SIGHUP: the window of the terminal was closed. The second time ends it at once
  if (signals.listenerCount('SIGHUP') === 0) for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) signals.on(name, () => (told.signal.aborted ? process.exit(EXIT.stopped) : told.abort()))
  return told.signal
}

const around: Surroundings = { cwd: process.cwd(), env: process.env, ask: process.stdin.isTTY && process.stderr.isTTY ? ask : null, windows: process.platform === 'win32', untilStopped }
// "nexgile-agents check | head": the reader has seen enough, and that is no error
for (const stream of [process.stdout, process.stderr]) stream.on('error', (err: NodeJS.ErrnoException) => { if (err.code !== 'EPIPE') throw err })
// not `process.exit`: what was printed may still be on its way into a pipe
process.exitCode = await run(process.argv.slice(2), around, { out: (text) => void process.stdout.write(text), error: (text) => void process.stderr.write(text) })

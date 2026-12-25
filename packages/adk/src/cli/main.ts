#!/usr/bin/env node
/** `nexgile-agents`: runs in Node.js 22 and later, and in Bun. */
import { clearScreenDown, cursorTo, moveCursor } from 'node:readline'
import { createInterface, type Interface } from 'node:readline/promises'
import type { Surroundings, Typing } from './command.ts'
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

/** Where somebody types now, while the command goes on. */
let line: Interface | null = null
function listen(onLine: (text: string) => void): Typing {
  const reader = createInterface({ input: process.stdin, output: process.stderr })
  line = reader
  reader.on('line', onLine)
  // the terminal gives Ctrl+C and Ctrl+D to the reader alone
  const stop = () => void (process as NodeJS.EventEmitter).emit('SIGINT')
  const onClose = () => {
    line = null
    process.stderr.write('\n')
    stop()
  }
  reader.on('SIGINT', stop).on('close', onClose)
  return {
    prompt(text) {
      if (line !== reader) return
      reader.setPrompt(text)
      reader.prompt(true)
    },
    close() {
      if (line !== reader) return
      line = null
      reader.off('close', onClose).close()
      process.stderr.write('\n')
    },
  }
}
/** Above what the person types. */
function say(text: string): void {
  if (line) {
    moveCursor(process.stderr, 0, -line.getCursorPos().rows)
    cursorTo(process.stderr, 0)
    clearScreenDown(process.stderr)
  }
  process.stderr.write(text)
  line?.prompt(true)
}

const isTerminal = process.stdin.isTTY && process.stderr.isTTY
const around: Surroundings = { cwd: process.cwd(), env: process.env, ask: isTerminal ? ask : null, listen: isTerminal ? listen : null, windows: process.platform === 'win32', untilStopped }
// "nexgile-agents check | head": the reader has seen enough, and that is no error
for (const stream of [process.stdout, process.stderr]) stream.on('error', (err: NodeJS.ErrnoException) => { if (err.code !== 'EPIPE') throw err })
// not `process.exit`: what was printed may still be on its way into a pipe
process.exitCode = await run(process.argv.slice(2), around, { out: (text) => void process.stdout.write(text), error: say })

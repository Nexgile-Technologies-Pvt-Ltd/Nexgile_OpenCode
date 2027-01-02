#!/usr/bin/env node
/** `nexgile-agents`: runs in Node.js 22 and later, and in Bun. */
import { clearScreenDown, cursorTo, moveCursor } from 'node:readline'
import { createInterface, type Interface } from 'node:readline/promises'
import type { Surroundings, Typing } from './command.ts'
import { CommandError, EXIT, systemWords } from './exit.ts'
import { answer, NAME, type Streams } from './frame.ts'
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

/** Nobody can stand in a folder that is not there any more, and the system has no name for it then. */
function folderHere(): string | null {
  try {
    return process.cwd()
  } catch {
    return null
  }
}

const isTerminal = process.stdin.isTTY && process.stderr.isTTY
const cwd = folderHere()
const around: Surroundings = { cwd: cwd ?? '/', env: process.env, ask: isTerminal ? ask : null, listen: isTerminal ? listen : null, windows: process.platform === 'win32', untilStopped }
/** Why the answer is not where it should be: what was said first. */
let notWritten: NodeJS.ErrnoException | null = null
/** When the last of it is out, or nobody takes it. */
let out = Promise.resolve()
const print = (text: string): void => {
  out = new Promise((resolve) => process.stdout.write(text, (err) => {
    if (err) notWritten ??= err
    resolve()
  }))
}
// each write hears of it itself, and what is said beside the answer is not what was asked for
for (const stream of [process.stdout, process.stderr]) stream.on('error', () => {})
const args = process.argv.slice(2)
const streams: Streams = { out: print, error: say }
const exit = cwd === null
  ? await answer(args, around, streams, NAME, () => { throw new CommandError(EXIT.problem, 'cannot_read', 'The folder in which you are is not there any more. Go to another one, and call the command again.') })
  : await run(args, around, streams)
await out
// "nexgile-agents check | head": the reader has seen enough, and that is no error. A script that reads an empty file has to hear of it
const lost = notWritten as NodeJS.ErrnoException | null
const isLost = lost !== null && lost.code !== 'EPIPE'
if (isLost) say(`The answer could not be written: ${systemWords(lost)}.${exit === EXIT.ok ? ' What the command had to do is done.' : ''}\n`)
// not `process.exit`: something may still be on its way into a pipe
process.exitCode = isLost && exit === EXIT.ok ? EXIT.problem : exit

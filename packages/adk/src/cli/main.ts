#!/usr/bin/env node
/** `nexgile-agents`: runs in Node.js 22 and later, and in Bun. */
import { createInterface } from 'node:readline/promises'
import type { Surroundings } from './command.ts'
import { run } from './run.ts'

/** Asks on the error output, so that a pipe gets the answer of the command alone. */
async function ask(question: string): Promise<string> {
  const reader = createInterface({ input: process.stdin, output: process.stderr })
  try {
    return await reader.question(question)
  } finally {
    reader.close()
  }
}

const around: Surroundings = { cwd: process.cwd(), env: process.env, ask: process.stdin.isTTY && process.stderr.isTTY ? ask : null, windows: process.platform === 'win32' }
// "nexgile-agents check | head": the reader has seen enough, and that is no error
for (const stream of [process.stdout, process.stderr]) stream.on('error', (err: NodeJS.ErrnoException) => { if (err.code !== 'EPIPE') throw err })
// not `process.exit`: what was printed may still be on its way into a pipe
process.exitCode = await run(process.argv.slice(2), around, { out: (text) => void process.stdout.write(text), error: (text) => void process.stderr.write(text) })

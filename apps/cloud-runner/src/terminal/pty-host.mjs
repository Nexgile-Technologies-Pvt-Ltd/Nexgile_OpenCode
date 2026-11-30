// The cloud runner's PTY host (RUN-07 step 1): one Node.js 22 child process of the runner that owns
// every terminal's node-pty instance. Bun 1.3.10 cannot run an interactive shell on node-pty (its
// tty.ReadStream destroys the master on the first EAGAIN, so `bash -i` gets SIGHUP after a few ms),
// while Node can; the runner itself stays on Bun and talks to this process.
//
// Protocol: one JSON object per line.
//   in  (stdin):  {"op":"spawn","id","file","args","cwd","env","cols","rows","name"}
//                 {"op":"write","id","data"}   {"op":"resize","id","cols","rows"}
//                 {"op":"kill","id","signal"?}
//   out (stdout): {"ev":"ready","pid","node"}  (node-pty loaded; nothing else is sent before it)
//                 {"ev":"fatal","message"}      (node-pty could not be loaded; the host exits 1)
//                 {"ev":"spawned","id","pid"}   {"ev":"data","id","b64"}  (the PTY's bytes, base64)
//                 {"ev":"exit","id","exitCode","signal"?,"error"?}
//                 {"ev":"error","id"?,"message"}  (a line it could not use; it keeps running)
//
// A terminal's output is sent as the bytes the PTY gave, so a character split between two reads or an
// invalid byte reaches the runner as it was; the runner decodes each terminal's stream as UTF-8.
// When stdin ends (the runner went away) or on SIGTERM, every PTY is hung up and the host exits.

import { closeSync, constants as fsConstants, openSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
/** A line longer than this is refused (a write is at most 64 KiB, which JSON escaping can grow 6 times) */
const MAX_LINE = 1024 * 1024

const send = (message) => {
  process.stdout.write(`${JSON.stringify(message)}\n`)
}

const firstLine = (text) => String(text ?? '').split('\n')[0].slice(0, 500)

let pty
try {
  pty = require(process.env.NEXGILE_PTY_MODULE || '@lydell/node-pty')
} catch (error) {
  send({ ev: 'fatal', message: `node-pty could not be loaded: ${firstLine(error?.message)}` })
  process.exit(1)
}

/** id -> node-pty instance */
const terminals = new Map()

const clampSize = (value, fallback) => {
  const number = Number(value)
  return Number.isFinite(number) && number >= 2 ? Math.min(1000, Math.floor(number)) : fallback
}

const stringRecord = (value) => {
  const out = {}
  if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) if (typeof item === 'string') out[key] = item
  }
  return out
}

/**
 * Opens the PTY's other end (its /dev/pts/N) and keeps it until the process's exit is handled.
 * When the last process on a PTY exits, Linux can end the reading side before the last of its
 * output has been read: node-pty then loses the last few KB (seen in 1 to 4 runs in 100 of
 * `seq 1 50000`). Held open, the reading side never ends early; node-pty reads to the end and
 * reports the exit 200 ms after it (its own wait). Returns the fd, or null when it cannot open it.
 */
function holdOtherEnd(term) {
  const path = term.ptsName
  if (typeof path !== 'string' || !path.startsWith('/dev/')) return null
  try {
    return openSync(path, fsConstants.O_RDWR | fsConstants.O_NOCTTY)
  } catch {
    // The process already exited and took the PTY with it
    return null
  }
}

function spawnTerminal(message) {
  const { id } = message
  if (terminals.has(id)) {
    send({ ev: 'error', id, message: 'a terminal with this id is running' })
    return
  }
  if (typeof message.file !== 'string' || !message.file || !Array.isArray(message.args) || message.args.some(a => typeof a !== 'string')) {
    send({ ev: 'exit', id, exitCode: -1, error: 'no command to run' })
    return
  }
  let term
  try {
    term = pty.spawn(message.file, message.args, {
      name: typeof message.name === 'string' ? message.name : 'xterm-256color',
      cols: clampSize(message.cols, 120),
      rows: clampSize(message.rows, 30),
      cwd: typeof message.cwd === 'string' ? message.cwd : undefined,
      env: stringRecord(message.env),
      // Bytes, not strings: the runner decodes them
      encoding: null,
    })
  } catch (error) {
    send({ ev: 'exit', id, exitCode: -1, error: firstLine(error?.message) })
    return
  }
  terminals.set(id, term)
  const held = holdOtherEnd(term)
  send({ ev: 'spawned', id, pid: term.pid })
  term.onData((chunk) => {
    const bytes = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk
    send({ ev: 'data', id, b64: bytes.toString('base64') })
  })
  term.onExit(({ exitCode, signal }) => {
    terminals.delete(id)
    if (held !== null) {
      try {
        closeSync(held)
      } catch {
        // Already closed
      }
    }
    send({ ev: 'exit', id, exitCode, ...(signal ? { signal } : {}) })
    if (stopping && terminals.size === 0) process.exit(0)
  })
}

function handle(message) {
  if (!message || typeof message !== 'object' || typeof message.op !== 'string' || typeof message.id !== 'string' || !message.id) {
    send({ ev: 'error', message: 'a line without an op and an id' })
    return
  }
  if (message.op === 'spawn') {
    spawnTerminal(message)
    return
  }
  const term = terminals.get(message.id)
  if (!term) {
    // Typically a write or resize that crossed the terminal's exit
    send({ ev: 'error', id: message.id, message: 'no such terminal' })
    return
  }
  try {
    if (message.op === 'write') {
      if (typeof message.data === 'string' && message.data) term.write(message.data)
    } else if (message.op === 'resize') {
      term.resize(clampSize(message.cols, term.cols), clampSize(message.rows, term.rows))
    } else if (message.op === 'kill') {
      term.kill(typeof message.signal === 'string' && message.signal ? message.signal : undefined)
    } else {
      send({ ev: 'error', id: message.id, message: `unknown op ${firstLine(message.op)}` })
    }
  } catch (error) {
    // The process exited between the lookup and the call
    send({ ev: 'error', id: message.id, message: firstLine(error?.message) })
  }
}

let buffered = ''
let skipping = false
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  buffered += chunk
  for (;;) {
    const end = buffered.indexOf('\n')
    if (end < 0) break
    const line = buffered.slice(0, end)
    buffered = buffered.slice(end + 1)
    if (skipping) {
      // The end of a line that was too long
      skipping = false
      continue
    }
    if (!line.trim()) continue
    if (line.length > MAX_LINE) {
      // A long line that arrived whole
      send({ ev: 'error', message: 'a line too long' })
      continue
    }
    let message
    try {
      message = JSON.parse(line)
    } catch {
      send({ ev: 'error', message: 'a line that is not JSON' })
      continue
    }
    handle(message)
  }
  if (buffered.length > MAX_LINE) {
    send({ ev: 'error', message: 'a line too long' })
    buffered = ''
    skipping = true
  }
})

let stopping = false
function stop() {
  if (stopping) return
  stopping = true
  for (const term of terminals.values()) {
    try {
      term.kill('SIGHUP')
    } catch {
      // Already gone
    }
  }
  if (terminals.size === 0) process.exit(0)
  // A process that ignores the hang-up is killed, so none outlives the host
  setTimeout(() => {
    for (const term of terminals.values()) {
      try {
        term.kill('SIGKILL')
      } catch {
        // Already gone
      }
    }
    // Give the exits a moment to be sent, then go
    setTimeout(() => process.exit(0), 100)
  }, 500)
}

process.stdin.on('end', stop)
process.on('SIGTERM', stop)
process.on('SIGINT', stop)
process.on('SIGHUP', stop)

send({ ev: 'ready', pid: process.pid, node: process.versions.node, ...(process.versions.bun ? { bun: process.versions.bun } : {}) })

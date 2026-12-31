/**
 * What runs in the sandbox of the workspace's phones (MCH-8, docs/cloud/phone-apps.md): the server of the Android Debug Bridge, and the emulators, which so
 * have one network. The runner starts it with the first phone and ends it with the last. Orders come on standard input, news go to standard output, one JSON
 * object per line. The runner's end ends it, and with it everything in the sandbox.
 *
 * - `{ "do": "start", "id": "phone-1", "command": ["…/emulator", …] }`, answered with `{ "event": "ended", "id": …, "how": …, "said": … }` once it is over;
 * - `{ "do": "stop", "id": "phone-1" }`.
 *
 * No imports but Node.js's own: it runs outside of the runner's packages.
 */
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'

const [adb] = process.argv.slice(2)
const SAID_CHARS = 4_000
const ADB_AGAIN_MS = 500
/** How long an emulator may take to put away what the phone has not written yet. */
const END_MS = 10_000

const tell = news => process.stdout.write(`${JSON.stringify(news)}\n`)
const phones = new Map()

function serveBridge() {
  // `adb kill-server` of a command ends it, and so may a mistake of its own: the phones need it all the time
  const server = spawn(adb, ['-L', 'tcp:127.0.0.1:5037', 'nodaemon', 'server'], { stdio: 'ignore' })
  let isOver = false
  const again = () => {
    if (isOver) return
    isOver = true
    setTimeout(serveBridge, ADB_AGAIN_MS)
  }
  server.on('error', again)
  server.on('exit', again)
}

function start({ id, command }) {
  const [program, ...args] = command
  const phone = spawn(program, args, { stdio: ['ignore', 'pipe', 'pipe'] })
  phones.set(id, phone)
  let said = ''
  const listen = (chunk) => { said = (said + chunk).slice(-SAID_CHARS) }
  phone.stdout.setEncoding('utf8').on('data', listen)
  phone.stderr.setEncoding('utf8').on('data', listen)
  let isOver = false
  const ended = (how) => {
    if (isOver) return
    isOver = true
    if (phones.get(id) === phone) phones.delete(id)
    tell({ event: 'ended', id, how, said })
  }
  phone.on('error', error => ended(error.message))
  phone.on('close', (code, signal) => ended(signal ?? `exit ${code}`))
}

function stop({ id }) {
  const phone = phones.get(id)
  if (!phone) return
  phone.kill('SIGTERM')
  setTimeout(() => { if (phones.get(id) === phone) phone.kill('SIGKILL') }, END_MS).unref()
}

serveBridge()
createInterface({ input: process.stdin }).on('line', (line) => {
  const order = JSON.parse(line)
  if (order.do === 'start') start(order)
  if (order.do === 'stop') stop(order)
}).on('close', () => process.exit(0))
tell({ event: 'ready' })

/**
 * What runs in the sandbox of the workspace's phones (MCH-8, docs/cloud/phone-apps.md): the server of the Android Debug Bridge, and the emulators, which so
 * have one network. The runner starts it with the first phone and ends it with the last. Orders come on standard input, news go to standard output, one JSON
 * object per line. The runner's end ends it, and with it everything in the sandbox.
 *
 * - `{ "do": "start", "id": "phone-1", "command": ["…/emulator", …] }`, answered with `{ "event": "ended", "id": …, "how": …, "said": … }` once it is over;
 * - `{ "do": "stop", "id": "phone-1" }`.
 *
 * `{ "event": "bridge_ended", "how": …, "said": … }` tells that the server does not stay up. Nobody can use a phone without it.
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

/** So many ends in a row, each soon after its start and none by `adb kill-server`, and it does not come up. */
const BRIDGE_TRIES = 5
const BRIDGE_SOON_MS = 2_000
let failedTries = 0

function serveBridge() {
  // `adb kill-server` of a command ends it, and so may a mistake of its own: the phones need it all the time.
  // It takes `localhost` and no other name or number of this machine: https://android.googlesource.com/platform/packages/modules/adb/+/refs/heads/main/socket_spec.cpp
  const server = spawn(adb, ['-L', 'tcp:localhost:5037', 'nodaemon', 'server'], { stdio: ['ignore', 'ignore', 'pipe'] })
  const since = Date.now()
  let said = ''
  server.stderr.setEncoding('utf8').on('data', (chunk) => { said = (said + chunk).slice(-SAID_CHARS) })
  let isOver = false
  const again = (how) => {
    if (isOver) return
    isOver = true
    failedTries = how === 'exit 0' || Date.now() - since > BRIDGE_SOON_MS ? 0 : failedTries + 1
    if (failedTries === BRIDGE_TRIES) tell({ event: 'bridge_ended', how, said })
    setTimeout(serveBridge, ADB_AGAIN_MS)
  }
  server.on('error', error => again(error.message))
  server.on('close', (code, signal) => again(signal ?? `exit ${code}`))
}

/**
 * The emulator hears nothing of the sandbox's proxy. The program that makes the Wi-Fi of Android 15 would send all that its phone opens through it, also what goes to
 * the computer (10.0.2.2) and to the proxy itself, whatever `no_proxy` says, and the proxy refuses this machine. So would the emulator with its calls to itself. The
 * phone is told of the proxy by its own settings (`android.ts`).
 */
const WITHOUT_PROXY = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(https?|all|ftp)_proxy$/i.test(name)))

function start({ id, command }) {
  const [program, ...args] = command
  const phone = spawn(program, args, { stdio: ['ignore', 'pipe', 'pipe'], env: WITHOUT_PROXY })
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

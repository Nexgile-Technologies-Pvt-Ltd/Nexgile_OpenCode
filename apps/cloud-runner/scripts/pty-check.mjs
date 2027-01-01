// RUN-07 step 1 in the runner image: the terminal's PTY host (src/terminal/pty-host.mjs) under the image's
// Node.js loads node-pty and runs an interactive bash that echoes, has job control and the size it was given.
// infra/Dockerfile.runner runs it at build time (on each platform it builds) and infra/runner/smoke-test.sh in
// the running container. It prints one line with what it saw, or the reason on stderr and exits 1.
// MCH-11: also on a company's own Windows (only that Git's bash echoes: the console there draws the lines anew) and macOS.
//
//   node apps/cloud-runner/scripts/pty-check.mjs

import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const hostScript = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'terminal', 'pty-host.mjs')
const TIMEOUT_MS = 15_000
const isWindows = process.platform === 'win32'

function fail(why) {
  console.error(`pty check failed: ${why}`)
  process.exit(1)
}

if (process.versions.bun) fail(`${process.execPath} is Bun; the PTY host needs Node.js`)

let ptyVersion = 'unknown'
try {
  const entry = createRequire(hostScript).resolve('@lydell/node-pty')
  ptyVersion = JSON.parse(readFileSync(join(dirname(entry), 'package.json'), 'utf8')).version
} catch (error) {
  fail(`@lydell/node-pty is not installed next to the runner (${String(error?.message ?? error).split('\n')[0]})`)
}

const host = spawn(process.execPath, [hostScript], { stdio: ['pipe', 'pipe', 'inherit'], env: isWindows ? process.env : { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8' }, windowsHide: true })
let ready = null
let shellExit = null
let screen = ''
let buffered = ''
host.stdout.setEncoding('utf8')
host.stdout.on('data', (chunk) => {
  buffered += chunk
  for (let end = buffered.indexOf('\n'); end >= 0; end = buffered.indexOf('\n')) {
    const message = JSON.parse(buffered.slice(0, end))
    buffered = buffered.slice(end + 1)
    if (message.ev === 'ready') ready = message
    else if (message.ev === 'fatal') fail(message.message)
    else if (message.ev === 'data' && message.id === 'a') screen += Buffer.from(message.b64, 'base64').toString('utf8')
    else if (message.ev === 'exit' && message.id === 'a') shellExit = message
  }
})
const hostExited = new Promise(resolve => host.once('exit', (code, signal) => resolve({ code, signal })))
host.once('error', error => fail(`the PTY host did not start: ${error.message}`))

const send = message => host.stdin.write(`${JSON.stringify(message)}\n`)
async function waitFor(test, what) {
  const start = Date.now()
  while (!test()) {
    if (Date.now() - start > TIMEOUT_MS) fail(`no ${what} within ${TIMEOUT_MS / 1000} s; the terminal showed ${JSON.stringify(screen.slice(-400))}`)
    await new Promise(resolve => setTimeout(resolve, 20))
  }
}

await waitFor(() => ready, 'ready from the PTY host')
send({
  op: 'spawn',
  id: 'a',
  file: isWindows ? (process.env.CLAUDE_CODE_GIT_BASH_PATH ?? 'bash.exe') : '/bin/bash',
  args: ['--norc', '--noprofile', '-i'],
  cwd: isWindows ? tmpdir() : '/tmp',
  env: { ...(isWindows ? process.env : { PATH: '/usr/bin:/bin', HOME: '/tmp' }), TERM: 'xterm-256color', PS1: '$ ', LANG: 'C.UTF-8' },
  cols: 100,
  rows: 30,
})
// Each command prints a value it computes, so the typed line (echoed by the terminal) never matches
send({ op: 'write', id: 'a', data: 'echo "pty-$((40 + 2))"\r' })
await waitFor(() => (isWindows ? /pty-42/ : /pty-42\r\n/).test(screen), 'echo from bash -i')
if (!isWindows) {
  send({ op: 'write', id: 'a', data: 'sleep 30 &\r' })
  send({ op: 'write', id: 'a', data: 'jobs; echo "jobs-$((1 + 1))"\r' })
  await waitFor(() => /\[1\]\+?\s+Running\s+sleep 30 &[\s\S]*jobs-2\r\n/.test(screen), 'job listed by jobs')
  if (screen.includes('no job control')) fail('bash says it has no job control')
  send({ op: 'write', id: 'a', data: 'echo "size $(stty size)"\r' })
  await waitFor(() => /size 30 100\r\n/.test(screen), 'terminal size 30 100')
}
send({ op: 'write', id: 'a', data: isWindows ? 'exit 0\r' : 'kill %1; exit 0\r' })
await waitFor(() => shellExit, 'exit of bash')
host.stdin.end()
const { code } = await hostExited
if (shellExit.exitCode !== 0) fail(`bash exited with ${shellExit.exitCode}`)
if (code !== 0) fail(`the PTY host exited with ${code} after its stdin ended`)

console.log(
  `pty check: Node.js ${ready.node} (${process.platform}-${process.arch}), @lydell/node-pty ${ptyVersion}: ` +
  (isWindows ? 'bash -i echoed pty-42, bash exited 0, host exited 0' : 'bash -i echoed pty-42, jobs listed sleep 30 (job control), stty size 30 100, bash exited 0, host exited 0'),
)

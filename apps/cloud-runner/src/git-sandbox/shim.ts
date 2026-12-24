/**
 * RUN-21: the `git` the runner's own processes find first on `PATH` (the runner, the Pi subprocess, `gh`, the
 * terminal's PTY host). Written at start into the runner's Git sandbox folder (`/run/nexgile/git-sandbox`, else
 * `~/.nexgile/git-sandbox`), which every command's sandbox hides, so an agent's own `git` is the real one.
 *
 * Two files:
 * - `bin/git`, a POSIX shell script: it notes the working directory, moves to the sandbox folder and starts the
 *   client on the runner's Bun with `--no-env-file --config=/dev/null`. Bun reads `bunfig.toml` (and its `preload`)
 *   and `.env` from the folder it starts in, which for Git is a checkout an agent writes: the client never starts there.
 * - `git-client.mjs`: sends `{ argv, cwd, env }` to the runner's plan socket, then runs what the answer says (the
 *   real Git, or the launcher's `limit-run … bwrap … -- <real git> <argv>`) in the original folder with this process's
 *   stdin, stdout and stderr, passes SIGINT, SIGTERM, SIGHUP and SIGQUIT on, and exits with the command's code
 *   (128 + the signal's number when a signal ended it). In the sandbox the signal goes to Git itself: bubblewrap ends
 *   at once with a signal of its own and takes its processes with it, so a Git that was stopped (a time limit) had no
 *   time to remove its `index.lock`, and every later commit in that checkout failed.
 *
 * It fails closed: no socket, no answer within 30 s, an answer it cannot read or a refusal prints one `fatal:` line
 * and exits 128, and Git never runs outside the sandbox. The socket path, the real Git and the runtime are written
 * into the files, so no variable of the caller can point the client elsewhere.
 */

export const SHIM_CWD_ENV = 'NEXGILE_GIT_SHIM_CWD'
/** How long the client waits for the runner's answer. */
export const PLAN_TIMEOUT_MS = 30_000
/** How long a Git that got a signal has to remove its lock files before the sandbox is ended, too. */
export const GIT_CLEANUP_MS = 2_000
/**
 * `git --nexgile-shim-probe` (alone) prints the client's socket path and exits 0 without asking the runner: how the
 * runner checks, at start, that a synchronous spawn of `git` from its own process finds this shim (`probeSyncGit`).
 * The real Git refuses the option, so a `git` found elsewhere fails the check.
 */
export const SHIM_PROBE_FLAG = '--nexgile-shim-probe'

/** What the shim says when the runner's Git sandbox folder is missing: no runner started here (another use of the image). */
export const SHIM_NOT_RUNNING = "fatal: Git runs here only through the cloud runner's Git sandbox, which is not running (for another use of this image, start it without /opt/nexgile/git-sandbox/bin on PATH)"

/** A shell word for `value`, single-quoted. */
export function shellWord(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

/** The `bin/git` script. */
export function shimScript(opts: { dir: string; runtime: string }): string {
  const client = `${opts.dir}/git-client.mjs`
  return [
    '#!/bin/sh',
    '# RUN-21: the cloud runner\'s own Git runs in bubblewrap (apps/cloud-runner/src/git-sandbox/shim.ts). Written at start.',
    `${SHIM_CWD_ENV}=$(pwd -P 2>/dev/null) || { echo "fatal: the working folder is gone" >&2; exit 128; }`,
    `export ${SHIM_CWD_ENV}`,
    `cd ${shellWord(opts.dir)} 2>/dev/null || { echo ${shellWord(SHIM_NOT_RUNNING)} >&2; exit 128; }`,
    `exec ${shellWord(opts.runtime)} --no-env-file --config=/dev/null ${shellWord(client)} "$@"`,
    '',
  ].join('\n')
}

/** The `git-client.mjs` source. */
export function clientSource(opts: { socketPath: string; realGit: string }): string {
  return `// RUN-21: the cloud runner's Git client (apps/cloud-runner/src/git-sandbox/shim.ts). Written at start.
import { spawn } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'

const SOCKET = ${JSON.stringify(opts.socketPath)}
const REAL_GIT = ${JSON.stringify(opts.realGit)}
const TIMEOUT_MS = ${PLAN_TIMEOUT_MS}
const SIGNALS = { SIGHUP: 1, SIGINT: 2, SIGQUIT: 3, SIGTERM: 15 }

function fatal(message) {
  process.stderr.write('fatal: ' + message + '\\n')
  process.exit(128)
}

if (process.argv.length === 3 && process.argv[2] === ${JSON.stringify(SHIM_PROBE_FLAG)}) {
  process.stdout.write(SOCKET + '\\n')
  process.exit(0)
}

const cwd = process.env.${SHIM_CWD_ENV} || ''
delete process.env.${SHIM_CWD_ENV}
if (!cwd.startsWith('/')) fatal('the cloud runner could not tell where Git was started')
const argv = process.argv.slice(2)
const env = {}
for (const [name, value] of Object.entries(process.env)) if (typeof value === 'string') env[name] = value

const answer = await new Promise((resolve) => {
  let data = ''
  let opened = false
  let settled = false
  const finish = (value) => {
    if (settled) return
    settled = true
    clearTimeout(timer)
    resolve(value)
  }
  const timer = setTimeout(() => finish({ error: 'timeout' }), TIMEOUT_MS)
  const read = () => {
    const line = data.split('\\n')[0]
    try { finish(JSON.parse(line)) } catch { finish({ error: opened ? 'bad_answer' : 'no_socket' }) }
  }
  Bun.connect({
    unix: SOCKET,
    socket: {
      open(socket) { opened = true; socket.write(JSON.stringify({ v: 1, argv, cwd, env }) + '\\n') },
      data(socket, chunk) { data += chunk.toString('utf8'); if (data.includes('\\n')) { socket.end(); read() } },
      end: read,
      close: read,
      error: () => finish({ error: opened ? 'bad_answer' : 'no_socket' }),
      connectError: () => finish({ error: 'no_socket' }),
    },
  }).catch(() => finish({ error: 'no_socket' }))
})

if (answer.mode === 'refused') fatal(typeof answer.message === 'string' ? answer.message : 'the cloud runner refused this Git command')
if (answer.error === 'no_socket') fatal('Git is not available here: the cloud runner\\'s Git sandbox is not running')
if (answer.error === 'timeout') fatal('Git is not available right now: the cloud runner did not answer within ' + TIMEOUT_MS / 1000 + ' s')
let file, args, childEnv
if (answer.mode === 'direct') {
  file = REAL_GIT
  args = argv
  childEnv = env
} else if (answer.mode === 'sandbox' && typeof answer.file === 'string' && Array.isArray(answer.args) && answer.env && typeof answer.env === 'object') {
  file = answer.file
  args = answer.args
  childEnv = answer.env
} else {
  fatal('Git is not available right now: the cloud runner\\'s answer could not be read')
}

const child = spawn(file, args, { cwd, env: childEnv, stdio: 'inherit' })

// The Git the sandbox's launcher runs (the topmost one, not what that Git started)
function gitBelow(launcher) {
  const below = new Map()
  for (const entry of readdirSync('/proc')) {
    if (!/^[0-9]+$/.test(entry)) continue
    try {
      // "pid (name) state parent …": a name may hold spaces and brackets
      const stat = readFileSync('/proc/' + entry + '/stat', 'latin1')
      const end = stat.lastIndexOf(')')
      const parent = Number(stat.slice(end + 2).split(' ')[1])
      below.set(parent, [...(below.get(parent) ?? []), { pid: Number(entry), name: stat.slice(stat.indexOf('(') + 1, end) }])
    } catch {}
  }
  let level = below.get(launcher) ?? []
  while (level.length > 0) {
    const git = level.find(p => p.name === 'git')
    if (git) return git.pid
    level = level.flatMap(p => below.get(p.pid) ?? [])
  }
  return null
}

let passed = false
function pass(signal) {
  const end = () => { try { child.kill(signal) } catch {} }
  let git = null
  if (answer.mode === 'sandbox' && !passed) try { git = gitBelow(child.pid) } catch {}
  passed = true
  if (git === null) return end()
  try { process.kill(git, signal) } catch { return end() }
  setTimeout(end, ${GIT_CLEANUP_MS}).unref()
}
for (const signal of Object.keys(SIGNALS)) process.on(signal, () => pass(signal))
child.on('error', (error) => fatal('Git could not start: ' + (error && error.code ? error.code : 'error')))
child.on('exit', (code, signal) => process.exit(signal ? 128 + (SIGNALS[signal] ?? 9) : (code ?? 128)))
`
}

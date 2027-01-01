/**
 * What leads an SSH connection to a server (CLI-4, docs/cloud/ssh.md): one of these runs for each person who reaches the workspace from their own computer, in that
 * person's own sandbox, as a command of the workspace like the shell of a terminal. The runner starts it with Node.js and brings it the connections.
 *
 * - **A connection** begins with one line of the runner: the key of this start, and the one public key that may sign in on it. Then it is OpenSSH's own server
 *   (`sshd -i`), without root rights, one process for each connection. It knows no password and no other key, and reads no file of keys of the person.
 * - **A session** is `session.sh`: the variables of the workspace's terminals, then the command or a shell.
 * - **Ports** go from the person's computer into the sandbox only. The other way round (`ssh -R`) would be a way out past the workspace's network list.
 * - **The key by which one knows the workspace again** is made once for each person and stays in their folder.
 * - **Speech**: one JSON object per line, one order on standard input, news on standard output: `ready`, and from time to time what still runs here and when somebody
 *   last typed. When the runner closes standard input, this ends, and with it everything in the sandbox.
 *
 * No imports but Node.js's own: it runs outside of the runner's packages.
 */
import { execFileSync, spawn } from 'node:child_process'
import { timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

/** In the sandbox's own /tmp. `session.sh` names it, too. */
const TEMP = '/tmp/.nexgile-ssh'
/** The image's own folders, where the workspace has system folders of its own (`packages/shared/src/sandbox/system-tree.ts`). */
const IMAGE = '/opt/nexgile/image'
const LINE_MS = 5_000
const LINE_CHARS = 4_096
/** Belong to one shell, not to the next one. */
const NOT_KEPT = new Set(['_', 'OLDPWD', 'PWD', 'SHLVL', 'TERM'])

const tell = (news) => process.stdout.write(`${JSON.stringify(news)}\n`)
const quoted = (text) => `'${text.replaceAll("'", `'\\''`)}'`
const programAt = (path) => (existsSync(path) ? path : `${IMAGE}${path}`)

/** Somebody may have made the file into something else: a new one takes its place. */
function writeOwn(file, text) {
  rmSync(file, { force: true, recursive: true })
  writeFileSync(file, text, { mode: 0o600, flag: 'wx' })
}

/** The public half; the pair is made when there is none that can be read. */
function hostKey(file) {
  const read = () => {
    try {
      const line = execFileSync('/usr/bin/ssh-keygen', ['-y', '-P', '', '-f', file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000 })
      return /^ssh-ed25519 [A-Za-z0-9+/=]+/.exec(line)?.[0] ?? null
    } catch {
      return null
    }
  }
  const known = existsSync(file) ? read() : null
  if (known) return known
  for (const old of [file, `${file}.pub`]) rmSync(old, { force: true, recursive: true })
  execFileSync('/usr/bin/ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', '', '-f', file], { stdio: ['ignore', 'ignore', 'pipe'], timeout: 10_000 })
  return read()
}

const config = (host) => `
HostKey ${host}
PidFile none
UsePAM no
StrictModes no
AuthenticationMethods publickey
PubkeyAuthentication yes
PasswordAuthentication no
KbdInteractiveAuthentication no
LoginGraceTime 20
MaxAuthTries 10
MaxSessions 64
PrintMotd no
PrintLastLog no
AcceptEnv COLORTERM
AllowTcpForwarding local
AllowStreamLocalForwarding local
AllowAgentForwarding no
X11Forwarding no
PermitTunnel no
PermitUserRC no
PermitUserEnvironment no
ClientAliveInterval 60
ClientAliveCountMax 3
Subsystem sftp ${programAt('/usr/lib/openssh/sftp-server')}
ForceCommand /bin/bash ${join(dirname(fileURLToPath(import.meta.url)), 'session.sh')}
`

let count = 0
let open = 0

function serve(socket, o) {
  socket.on('error', () => socket.destroy())
  let line = ''
  const timer = setTimeout(() => socket.destroy(), LINE_MS)
  const onData = (chunk) => {
    line += chunk.toString('latin1')
    const end = line.indexOf('\n')
    if (end === -1 && line.length < LINE_CHARS) return
    clearTimeout(timer)
    socket.off('data', onData)
    socket.pause()
    let asked = null
    try {
      asked = JSON.parse(line.slice(0, end))
    } catch {
      // whoever this is, it is not the runner
    }
    const said = Buffer.from(String(asked?.door ?? ''))
    const door = Buffer.from(o.key)
    if (said.length !== door.length || !timingSafeEqual(said, door) || typeof asked.key !== 'string') return socket.destroy()
    const keys = join(TEMP, `key-${++count}`)
    writeOwn(keys, `${asked.key}\n`)
    // the runner passes nothing on before it has read this
    socket.write('OK\n', () => {
      const child = spawn(o.sshd, ['-i', '-e', '-f', join(TEMP, 'config'), '-o', `AuthorizedKeysFile=${keys}`], { stdio: [socket, socket, 'ignore'], cwd: '/' })
      open += 1
      let isOver = false
      const over = () => {
        if (isOver) return
        isOver = true
        open -= 1
        rmSync(keys, { force: true })
      }
      child.once('error', over)
      child.once('exit', over)
      // the server has the connection now
      socket.destroy()
    })
  }
  socket.on('data', onData)
  socket.resume()
}

/** What runs here beside the server and this: a job that goes on in tmux, the part of an editor that stays for a while. */
function othersNow() {
  const all = new Map()
  for (const name of readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue
    try {
      const stat = readFileSync(`/proc/${name}/stat`, 'latin1')
      const [state, parent] = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
      all.set(Number(name), { name: stat.slice(stat.indexOf('(') + 1, stat.lastIndexOf(')')), state, parent: Number(parent) })
    } catch {
      // it has ended
    }
  }
  const ours = new Set()
  for (let pid = process.pid; pid > 0 && !ours.has(pid); pid = all.get(pid)?.parent ?? 0) ours.add(pid)
  return [...all].filter(([pid, { name, state }]) => !ours.has(pid) && state !== 'Z' && !/^sshd/.test(name)).length
}

/** When somebody typed in a shell last: the system notes when a program read its terminal. */
function typedAt() {
  let last = 0
  try {
    for (const name of readdirSync('/dev/pts')) if (/^\d+$/.test(name)) last = Math.max(last, statSync(`/dev/pts/${name}`).atimeMs)
  } catch {
    // no terminal was ever opened here
  }
  return Math.round(last)
}

function start(o) {
  mkdirSync(TEMP, { recursive: true, mode: 0o700 })
  const env = Object.entries(process.env).filter(([name]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && !NOT_KEPT.has(name)).map(([name, value]) => `export ${name}=${quoted(value)}`)
  writeOwn(join(TEMP, 'env.sh'), `${env.join('\n')}\nexport NEXGILE_SSH_START=${quoted(o.folder)}\n`)
  const host = join(o.home, 'host_ed25519')
  const publicKey = hostKey(host)
  if (!publicKey) throw new Error('The key of this workspace could not be made.')
  writeOwn(join(TEMP, 'config'), config(host))
  const sshd = programAt('/usr/sbin/sshd')
  if (!existsSync(sshd)) throw new Error('There is no SSH server in this workspace.')
  const server = net.createServer({ allowHalfOpen: true, pauseOnConnect: true }, (socket) => serve(socket, { ...o, sshd }))
  server.once('error', failed)
  server.listen(o.port, '127.0.0.1', () => tell({ event: 'ready', hostKey: publicKey }))
  setInterval(() => tell({ event: 'state', open, others: othersNow(), typedAt: typedAt() }), o.lookMs)
}

function failed(error) {
  tell({ event: 'failed', why: String(error?.message ?? error).slice(0, 300) })
  process.exitCode = 1
  process.stdout.write('', () => process.exit(1))
}

const input = createInterface({ input: process.stdin })
input.once('line', (line) => {
  try {
    start(JSON.parse(line))
  } catch (error) {
    failed(error)
  }
})
input.once('close', () => process.exit(0))

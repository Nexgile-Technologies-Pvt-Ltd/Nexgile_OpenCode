/**
 * The program that copies a workspace's volume for its threads on Docker (MCH-1). `docker-copies.ts` runs the text of this
 * file with `bun -e` in a throwaway container of the runner image; it imports nothing but Bun and Node.js, and a test runs
 * it on two folders without Docker.
 *
 * It copies while the workspace works, and is exact although it does:
 *
 * 1. **Before.** It notes the time and every folder with its inode, copies what is to be copied (`cp -a --parents`, one
 *    call, so that a package manager's hard links stay links), and then follows what changed meanwhile until little is
 *    left. It says `ready` and waits. Nothing of this holds the workspace up, and the copy may still be torn.
 * 2. **The cut.** On the line `cut` it follows the changes once more. The caller holds the workspace still from before that
 *    line until the answer: every command, every Git and the program that a command runs stand still, so what the last pass
 *    reads is one moment of the disk, as after a `kill -9` of all of them. Git and databases are built to open that state:
 *    a commit is there or is not, and a journal is played back. No half-written file can be in it, because every file that
 *    changed after the copy began is read again in this pass.
 *
 * A pass reads the files' change times (ctime, which no program can set back) with one `find`: 0.6 s for 300,000 files. A
 * file that changed is copied again. A folder that changed loses what is no longer in it, and what came into it with an old
 * change time inside (a folder that was moved there) is found by its inode, and copied whole.
 *
 * In: `NEXGILE_COPY` = `{ source, target, keeps, leaves }`, and `cut` or the end of stdin (nobody waits any more: it stops).
 * Out: one JSON object a line: `{ event: 'ready' | 'cut', … }` or `{ event: 'error', code: 'no_space' | 'failed', message }`.
 */
import { lstatSync, mkdirSync, readdirSync, rmSync, statfsSync, writeFileSync } from 'node:fs'

interface Order {
  source: string
  target: string
  keeps: string[]
  leaves: string[]
}

interface Seen {
  path: string
  inode: string
  folder: boolean
  changedAt: number
}

/** A pass that follows fewer changes than this is as short as one that follows none. */
const FEW = 500
const LIVE_PASSES = 4

const order = JSON.parse(process.env.NEXGILE_COPY ?? '') as Order
const { source, target } = order
const say = (line: Record<string, unknown>): void => { process.stdout.write(`${JSON.stringify(line)}\n`) }

class CopyError extends Error {
  constructor(readonly code: 'no_space' | 'failed', message: string) {
    super(message)
  }
}

const exists = (path: string): boolean => {
  try {
    lstatSync(path)
    return true
  } catch {
    return false
  }
}

const isFolder = (path: string): boolean => {
  try {
    return lstatSync(path).isDirectory()
  } catch {
    return false
  }
}

/** Below a path that stays behind, or that path. */
const left = (path: string): boolean => order.leaves.some((leave) => path === leave || path.startsWith(`${leave}/`))
const kept = (path: string): boolean => order.keeps.some((keep) => path === keep || path.startsWith(`${keep}/`)) && !left(path)

async function run(args: string[], input?: Buffer): Promise<{ code: number; out: Buffer; err: string }> {
  const proc = Bun.spawn(args, { cwd: source, stdin: input === undefined ? 'ignore' : new Blob([input]), stdout: 'pipe', stderr: 'pipe', env: { PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', LC_ALL: 'C' } })
  const [out, err, code] = await Promise.all([new Response(proc.stdout).arrayBuffer(), new Response(proc.stderr).text(), proc.exited])
  return { code, out: Buffer.from(out), err }
}

const noSpace = (err: string): boolean => /no space left on device|disk quota exceeded/i.test(err)

/** The folders that are copied and exist now, relative to the source. */
const roots = (): string[] => order.keeps.filter((keep) => exists(`${source}/${keep}`))

/**
 * Every folder below `from`, and everything else that changed at `since` or later. A file that goes while `find` walks is
 * no error: its folder changed, and the next pass sees it.
 */
async function look(from: readonly string[], since: number | null): Promise<Seen[]> {
  if (from.length === 0) return []
  const prune = order.leaves.flatMap((leave, i) => [...(i ? ['-o'] : []), '-path', leave.replace(/[[\]*?\\]/g, '\\$&')])
  const which = since === null ? [] : ['(', '-type', 'd', '-o', '-newerct', `@${since}`, ')']
  // The names go in as bytes on stdin: an argument is text, and there may be many
  const found = await run(['find', '-files0-from', '-', ...(prune.length ? ['(', ...prune, ')', '-prune', '-o'] : []), ...which, '-printf', '%i %y %C@ %p\\0'], Buffer.from(`${from.join('\0')}\0`, 'latin1'))
  if (found.code !== 0 && !/No such file or directory/.test(found.err)) throw new CopyError('failed', `find ended with ${found.code}: ${found.err.slice(0, 300)}`)
  const seen: Seen[] = []
  // latin1 keeps a name that is no UTF-8 as its bytes
  for (const line of found.out.toString('latin1').split('\0')) {
    if (!line) continue
    const a = line.indexOf(' ')
    const b = line.indexOf(' ', a + 1)
    const c = line.indexOf(' ', b + 1)
    seen.push({ inode: line.slice(0, a), folder: line[a + 1] === 'd', changedAt: Number(line.slice(b + 1, c)), path: line.slice(c + 1) })
  }
  return seen
}

/** A path as the file system has it: `look` reads names as bytes. */
const real = (path: string): Buffer => Buffer.from(path, 'latin1')
const inTarget = (path: string): Buffer => Buffer.concat([Buffer.from(`${target}/`), real(path)])
const inSource = (path: string): Buffer => Buffer.concat([Buffer.from(`${source}/`), real(path)])

/** What a pass knows of the one before: when that began, and which folder was at which path. */
interface Before {
  startedAt: number
  folders: Map<string, string>
}

const nowOf = (): number => Date.now() / 1000

/** Copies what changed since `before`; answers how much that was, and what the next pass has to know. */
async function follow(before: Before, isFinal: boolean): Promise<{ changed: number; next: Before }> {
  const startedAt = nowOf()
  // The clock of the file system runs in steps of some milliseconds, behind the one that programs read
  const since = before.startedAt - 1
  const from = roots()
  const seen = await look(from, since)
  const folders = new Map<string, string>()
  const copy = new Set<string>()
  const whole: string[] = []
  for (const one of seen) {
    if (one.folder) folders.set(one.path, one.inode)
    if (!one.folder) copy.add(one.path)
    else if (before.folders.get(one.path) !== one.inode) whole.push(one.path)
  }
  // A folder that is new at its place, or another one than before: everything in it, whatever its change times say
  const tops = whole.sort().filter((path, i, all) => !hasParent(path, all, i))
  for (const path of tops) rmSync(inTarget(path), { recursive: true, force: true })
  for (const one of await look(tops, null)) copy.add(one.path)
  // A folder that changed: what it no longer holds goes
  const below = new Set(tops)
  for (const one of seen) {
    if (!one.folder || one.changedAt < since || below.has(one.path)) continue
    copy.add(one.path)
    const there = names(inTarget(one.path))
    if (!there.length) continue
    const here = new Set(names(inSource(one.path)))
    for (const name of there) if (!here.has(name)) rmSync(inTarget(`${one.path}/${name}`), { recursive: true, force: true })
  }
  for (const keep of order.keeps) if (!from.includes(keep) && exists(`${target}/${keep}`)) rmSync(`${target}/${keep}`, { recursive: true, force: true })
  const changed = [...copy].filter((path) => !left(path))
  // A file where a folder was, or the other way round: `tar` would not take the one for the other
  for (const path of changed) {
    const there = kindOf(inTarget(path))
    if (there !== null && there !== kindOf(inSource(path))) rmSync(inTarget(path), { recursive: true, force: true })
  }
  await archive(changed, isFinal)
  return { changed: changed.length, next: { startedAt, folders } }
}

const hasParent = (path: string, sorted: string[], i: number): boolean => {
  for (let k = i - 1; k >= 0; k--) if (path.startsWith(`${sorted[k]}/`)) return true
  return false
}

function names(path: Buffer): string[] {
  try {
    return readdirSync(path, { encoding: 'latin1' })
  } catch {
    return []
  }
}

function kindOf(path: Buffer): string | null {
  try {
    const stat = lstatSync(path)
    return stat.isDirectory() ? 'd' : stat.isSymbolicLink() ? 'l' : 'f'
  } catch {
    return null
  }
}

/** Copies these paths themselves, without what is in a folder. The POSIX format, since only that keeps the fractions of a second that Git compares. */
async function archive(paths: string[], isFinal: boolean): Promise<void> {
  if (paths.length === 0) return
  const list = `${process.env.TMPDIR ?? '/tmp'}/nexgile-copy-${process.pid}`
  writeFileSync(list, Buffer.concat(paths.sort().map((path) => Buffer.concat([real(path), Buffer.from([0])]))))
  const make = Bun.spawn(['tar', '-C', source, '--null', '--verbatim-files-from', '--no-recursion', '--numeric-owner', '--format=posix', '--pax-option=delete=atime,delete=ctime', '--warning=no-file-changed', '-T', list, '-cf', '-'], { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', env: { PATH: '/usr/local/bin:/usr/bin:/bin', LC_ALL: 'C' } })
  const take = Bun.spawn(['tar', '-C', target, '--numeric-owner', '-xpf', '-'], { stdin: make.stdout, stdout: 'ignore', stderr: 'pipe', env: { PATH: '/usr/local/bin:/usr/bin:/bin', LC_ALL: 'C' } })
  const [madeErr, tookErr, made, took] = await Promise.all([new Response(make.stderr).text(), new Response(take.stderr).text(), make.exited, take.exited])
  rmSync(list, { force: true })
  if (noSpace(tookErr)) throw new CopyError('no_space', 'no space left for the copy')
  if (took !== 0) throw new CopyError('failed', `tar could not write the copy: ${tookErr.slice(0, 300)}`)
  // While the workspace works, a file may go or grow under tar's hands: the next pass has it. In the last one nothing may.
  // tar ends with 1 when a file only changed, and says nothing of it (--warning=no-file-changed)
  if (made !== 0 && (isFinal || !(made === 1 || /No such file|file changed|shrank|removed before/i.test(madeErr)))) throw new CopyError('failed', `tar could not read the workspace: ${madeErr.slice(0, 300)}`)
}

async function first(): Promise<Before> {
  const startedAt = nowOf()
  const from = roots()
  const folders = new Map((await look(from, startedAt + 3600)).map((one) => [one.path, one.inode]))
  mkdirSync(target, { recursive: true, mode: 0o700 })
  if (from.length > 0) {
    const copied = await run(['cp', '-a', '--parents', ...from, `${target}/`])
    if (noSpace(copied.err)) throw new CopyError('no_space', 'no space left for the copy')
    // What went or changed meanwhile is no error, the next pass follows it; what cannot be read is one of its last step
    if (copied.code !== 0 && !/cannot (stat|access|open)|No such file|was replaced while|skipping file/i.test(copied.err)) throw new CopyError('failed', `cp ended with ${copied.code}: ${copied.err.slice(0, 300)}`)
  }
  for (const leave of order.leaves) rmSync(`${target}/${leave}`, { recursive: true, force: true })
  return { startedAt, folders }
}

/** Resolves with the next line of stdin, or null at its end. */
const lines = (() => {
  const reader = Bun.stdin.stream().getReader()
  let rest = ''
  return async (): Promise<string | null> => {
    for (;;) {
      const at = rest.indexOf('\n')
      if (at >= 0) {
        const line = rest.slice(0, at)
        rest = rest.slice(at + 1)
        return line
      }
      const { value, done } = await reader.read()
      if (done) return null
      rest += Buffer.from(value).toString('utf8')
    }
  }
})()

try {
  const t0 = performance.now()
  let before = await first()
  let passes = 1
  for (; passes <= LIVE_PASSES; passes++) {
    const pass = await follow(before, false)
    before = pass.next
    if (pass.changed < FEW) break
  }
  say({ event: 'ready', passes, ms: Math.round(performance.now() - t0) })
  if (await lines() !== 'cut') process.exit(3)
  const t1 = performance.now()
  const last = await follow(before, true)
  // The top folder's own files: the identity, which says whose copy it is, and what the workspace's environment gives to commands
  await archive(['.', ...['.nexgile-volume.json', '.nexgile-environment.json'].filter((name) => exists(`${source}/${name}`))], true)
  const { blocks, bfree, bsize } = statfsSync(target)
  say({ event: 'cut', changed: last.changed, ms: Math.round(performance.now() - t1), freeBytes: Number(bfree) * Number(bsize), totalBytes: Number(blocks) * Number(bsize), parents: roots().filter((root) => isFolder(`${target}/${root}`)).length })
  process.exit(0)
} catch (error) {
  say({ event: 'error', code: error instanceof CopyError ? error.code : 'failed', message: error instanceof Error ? error.message : String(error) })
  process.exit(1)
}

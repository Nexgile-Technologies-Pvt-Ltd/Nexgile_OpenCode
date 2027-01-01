/** MCH-11: ends a program and everything that it started. On Windows ../../windows/host.cs holds all of it in a job, which ends with the host; here it is asked for besides. */
import { run } from './account.ts'

/** The children of each process, and the group of each, from `ps -axo pid=,ppid=,pgid=`. */
export function familyOf(root: number, text: string): number[] {
  const rows = text.split('\n').map((line) => line.trim().split(/\s+/).map(Number)).filter((row) => row.length === 3 && !row.some(Number.isNaN)) as Array<[number, number, number]>
  const found = new Set<number>([root])
  for (let grew = true; grew; ) {
    grew = false
    for (const [pid, parent, group] of rows) {
      if (found.has(pid) || (!found.has(parent) && !found.has(group))) continue
      found.add(pid)
      grew = true
    }
  }
  // who is no longer there is not ended: its number may be another's by now
  const there = new Set(rows.map(([pid]) => pid))
  return [...found].filter((pid) => there.has(pid))
}

const kill = (pids: readonly number[]): void => {
  for (const pid of pids) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // it ended by itself
    }
  }
}

export async function endTree(pid: number): Promise<void> {
  if (process.platform === 'win32') {
    await run([`${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\taskkill.exe`, '/PID', String(pid), '/T', '/F'], { timeoutMs: 20_000 }).catch(() => null)
    return
  }
  const ps = process.platform === 'darwin' ? '/bin/ps' : 'ps'
  // one that starts another at the same moment is seen the next time
  for (let round = 0; round < 3; round++) {
    const family = familyOf(pid, (await run([ps, '-axo', 'pid=,ppid=,pgid='])).out).filter((one) => one !== process.pid)
    if (family.length === 0) return
    kill(family)
    await Bun.sleep(50)
  }
}

/** Who stands in `disk`, from `lsof -d cwd -Fpn`, and who was started with a variable that leads there, from `ps -E`. */
export function straysOf(disk: string, standing: string, started: string): number[] {
  const found = new Set<number>()
  let pid = 0
  for (const line of standing.split('\n')) {
    if (line[0] === 'p') pid = Number(line.slice(1))
    else if (line[0] === 'n' && (line.slice(1) === disk || line.startsWith(`${disk}/`, 1))) found.add(pid)
  }
  for (const line of started.split('\n')) if (line.includes(`NEXGILE_RUNNER_DATA_DIR=${disk} `) || line.includes(` HOME=${disk}/home`)) found.add(Number.parseInt(line.trim(), 10))
  return [...found].filter((one) => one > 0 && one !== process.pid)
}

/**
 * A server that a command of the agent left behind belongs to no family any more: its parent ended, and it has a group of its own. Nobody may work on the disk of a workspace
 * that stopped, so they are known by where they stand and by the environment that they were started with. On Windows the job has them all.
 */
export async function endStrays(disk: string): Promise<void> {
  if (process.platform !== 'darwin') return
  for (let round = 0; round < 3; round++) {
    const [standing, started] = await Promise.all([run(['/usr/sbin/lsof', '-w', '-n', '-P', '-d', 'cwd', '-Fpn']), run(['/bin/ps', '-axEww', '-o', 'pid=,command='])])
    const strays = straysOf(disk, standing.out, started.out)
    if (strays.length === 0) return
    kill(strays)
    await Bun.sleep(50)
  }
}

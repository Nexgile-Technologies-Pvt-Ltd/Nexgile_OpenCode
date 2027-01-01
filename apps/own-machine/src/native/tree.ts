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

export async function endTree(pid: number): Promise<void> {
  if (process.platform === 'win32') {
    await run(['taskkill.exe', '/PID', String(pid), '/T', '/F'], { timeoutMs: 20_000 }).catch(() => null)
    return
  }
  const ps = process.platform === 'darwin' ? '/bin/ps' : 'ps'
  // one that starts another at the same moment is seen the next time
  for (let round = 0; round < 3; round++) {
    const family = familyOf(pid, (await run([ps, '-axo', 'pid=,ppid=,pgid='])).out).filter((one) => one !== process.pid)
    if (family.length === 0) return
    for (const one of family) {
      try {
        process.kill(one, 'SIGKILL')
      } catch {
        // it ended by itself
      }
    }
    await Bun.sleep(50)
  }
}

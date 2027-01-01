/** For what this computer has once, while the workers of a run share it: whoever comes later waits until the one before is through. */
import { readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const LOOK_MS = 500
/** A turn without the number of its process for so long belongs to one that ended while it took it. */
const UNFINISHED_MS = 10_000

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // somebody else's process is alive as well
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** Nobody has the turn any more, although it was never given back. */
function isLeft(file: string, me: number): boolean {
  try {
    const pid = Number(readFileSync(file, 'utf8'))
    return pid > 0 ? pid === me || !isAlive(pid) : Date.now() - statSync(file).mtimeMs > UNFINISHED_MS
  } catch {
    // given back in this moment
    return false
  }
}

/** Waits for the turn and answers with what gives it back. `waits` hears at each look how long it took until now. */
export async function myTurn(name: string, waits: (ms: number) => void = () => {}, { folder = tmpdir(), pid = process.pid } = {}): Promise<() => void> {
  const file = join(folder, `nexgile-e2e-${name}`)
  const since = Date.now()
  for (;;) {
    try {
      writeFileSync(file, String(pid), { flag: 'wx' })
      return () => rmSync(file, { force: true })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
    if (isLeft(file, pid)) {
      rmSync(file, { force: true })
      continue
    }
    await sleep(LOOK_MS)
    waits(Date.now() - since)
  }
}

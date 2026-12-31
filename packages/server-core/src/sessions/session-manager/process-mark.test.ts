import { describe, expect, it } from 'bun:test'
import { readdirSync } from 'node:fs'
import { hasEnded, processIsGone, thisProcess } from './process-mark'

const probe = (runs: boolean, born: number | null) => ({ runs: () => runs, born: () => born })

describe('whether the process that wrote a file still runs', () => {
  it('goes by the number where nothing else is known', () => {
    expect(processIsGone({ pid: 4711 }, probe(true, 90))).toBe(false)
    expect(processIsGone({ pid: 4711 }, probe(false, null))).toBe(true)
    expect(processIsGone({ pid: 4711, born: 90 }, probe(true, null))).toBe(false)
  })

  it('knows that another process has the number now', () => {
    expect(processIsGone({ pid: 4711, born: 90 }, probe(true, 90))).toBe(false)
    expect(processIsGone({ pid: 4711, born: 90 }, probe(true, 91))).toBe(true)
  })

  it('takes its own number for the one of the process before', () => {
    expect(processIsGone({ pid: process.pid })).toBe(true)
    expect(processIsGone(thisProcess())).toBe(true)
  })

  it('knows a process that still runs, here the one that started this test', () => {
    expect(processIsGone({ pid: process.ppid })).toBe(false)
  })

  it.if(process.platform === 'linux')('does not take one for alive that ended and still has its number', async () => {
    // The shell becomes a program that never looks after its child
    const parent = Bun.spawn(['bash', '-c', 'sleep 0.05 & echo $!; exec sleep 30'], { stdout: 'pipe' })
    try {
      const { value } = await parent.stdout.getReader().read()
      const pid = Number(new TextDecoder().decode(value))
      for (let i = 0; i < 100 && !hasEnded(pid); i++) await Bun.sleep(20)
      expect(() => process.kill(pid, 0)).not.toThrow()
      expect(processIsGone({ pid })).toBe(true)
      expect(processIsGone({ pid: parent.pid })).toBe(false)
    } finally {
      parent.kill('SIGKILL')
      await parent.exited
    }
  })

  // The runner of a cloud workspace was number 7 before the crash and is number 6 after it, and 7 is then a thread of its own
  it.if(process.platform === 'linux')('does not take one of its own threads for the process before', () => {
    const threads = readdirSync('/proc/self/task').map(Number).filter(id => id !== process.pid)
    expect(threads.length).toBeGreaterThan(0)
    expect(thisProcess().born).toBeGreaterThan(0)
    for (const pid of threads) expect(processIsGone({ pid, born: 1 })).toBe(true)
  })
})

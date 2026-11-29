import { describe, it, expect } from 'bun:test'
import { lockHolderMatchesLock, parseProcBootTime, parseProcStatStartTicks, parseTasklistImageName, startedAfterLock } from './lock-identity.ts'

describe('parseTasklistImageName', () => {
  it('extracts the image name from a CSV data row', () => {
    expect(parseTasklistImageName('"Craft Agents.exe","1234","Console","1","150,000 K"')).toBe('Craft Agents.exe')
  })

  it('returns null for the no-tasks INFO message', () => {
    expect(parseTasklistImageName('INFO: No tasks are running which match the specified criteria.')).toBeNull()
  })

  it('returns null for empty or malformed output', () => {
    expect(parseTasklistImageName('')).toBeNull()
    expect(parseTasklistImageName('""')).toBeNull()
  })

  it('uses only the first row of multi-line output', () => {
    expect(parseTasklistImageName('"bun.exe","99","Console","1","10 K"\r\n"other.exe","100","Console","1","10 K"')).toBe('bun.exe')
  })
})

describe('lockHolderMatchesLock (#978)', () => {
  const lockWith = (execName?: string) => ({ pid: 1234, startedAt: 1_000, execName })

  it('matches on identical execName', () => {
    expect(lockHolderMatchesLock(lockWith('Craft Agents.exe'), 'Craft Agents.exe', null)).toBe(true)
  })

  it('matches execName case-insensitively', () => {
    expect(lockHolderMatchesLock(lockWith('craft agents.exe'), 'Craft Agents.EXE', null)).toBe(true)
  })

  it('matches dev shapes the legacy heuristic missed (bun holding the lock)', () => {
    expect(lockHolderMatchesLock(lockWith('bun'), 'bun', null)).toBe(true)
  })

  it('rejects a different executable even when its name contains "craft"', () => {
    // PID recycled onto e.g. a game process — must NOT keep the brick (#978)
    expect(lockHolderMatchesLock(lockWith('Craft Agents.exe'), 'minecraft-launcher', null)).toBe(false)
  })

  it('fails open when the live exec name cannot be determined', () => {
    expect(lockHolderMatchesLock(lockWith('Craft Agents.exe'), null, null)).toBe(false)
  })

  it('ignores the command line when execName is recorded', () => {
    // cmdline mentions craft, but the executable is something else → recycled PID
    expect(lockHolderMatchesLock(lockWith('Craft Agents.exe'), 'java', '/usr/bin/java -jar minecraft.jar')).toBe(false)
  })

  describe('legacy locks without execName', () => {
    it('falls back to the craft-substring heuristic on the command line', () => {
      expect(lockHolderMatchesLock(lockWith(undefined), null, '/Applications/Craft Agents.app/Contents/MacOS/Craft Agents')).toBe(true)
      expect(lockHolderMatchesLock(lockWith(undefined), null, '/usr/libexec/swcd')).toBe(false)
    })

    it('fails open when the command line cannot be read', () => {
      expect(lockHolderMatchesLock(lockWith(undefined), null, null)).toBe(false)
    })
  })
})

describe('start times from /proc (RUN-04: a PID numbered again in a new container)', () => {
  it('reads field 22 of /proc/<pid>/stat, also with spaces and parentheses in the name', () => {
    const tail = 'S 1 7 7 0 -1 4194560 2405 0 0 0 31 12 0 0 20 0 9 0 4567 512000 3000 18446744073709551615'
    expect(parseProcStatStartTicks(`7 (bun) ${tail}`)).toBe(4567)
    expect(parseProcStatStartTicks(`7 (a b) (c)) ${tail}`)).toBe(4567)
    expect(parseProcStatStartTicks('7 (bun) S 1')).toBeNull()
    expect(parseProcStatStartTicks('no parenthesis')).toBeNull()
  })

  it('reads btime from /proc/stat', () => {
    expect(parseProcBootTime('cpu  1 2 3\nintr 5\nbtime 1795931234\nprocesses 99\n')).toBe(1795931234)
    expect(parseProcBootTime('cpu 1 2 3\n')).toBeNull()
  })

  it('a process that started more than 2 s after the lock was written is not its writer', () => {
    const lock = { pid: 7, startedAt: 1_000_000, execName: 'bun' }
    expect(startedAfterLock(lock, 1_000_000 + 6_000)).toBe(true)
    // The writer starts before it writes; btime is whole seconds, so 2 s of slack
    expect(startedAfterLock(lock, 1_000_000 - 1_500)).toBe(false)
    expect(startedAfterLock(lock, 1_000_000 + 1_900)).toBe(false)
    expect(startedAfterLock(lock, null)).toBe(false)
    expect(startedAfterLock({ pid: 7, startedAt: 0 }, 5_000)).toBe(false)
  })
})

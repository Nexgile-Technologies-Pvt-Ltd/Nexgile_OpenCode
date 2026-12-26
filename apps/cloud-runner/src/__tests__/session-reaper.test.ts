/**
 * RUN-09 step 5, break-out check 12: a stopped or deleted session's commands leave nothing running
 * (session-reaper.ts). The rules run everywhere; the checks against real processes need Linux's /proc and skip
 * with a printed reason elsewhere.
 */
import { describe, expect, it } from 'bun:test'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import {
  REAP_DEADLINE_MS,
  SESSION_MARKER_VARIABLE,
  environHas,
  findLeftovers,
  parseStat,
  procFs,
  reapSession,
  sessionMarker,
  sessionReaperOverride,
  type ProcSource,
  type ReapResult,
} from '../session-reaper'

const stat = (pid: number, ppid: number, pgid: number, state = 'S', name = 'sh') => `${pid} (${name}) ${state} ${ppid} ${pgid} ${pgid} 0 -1 4194560`

/** A fake /proc: pid -> [stat line, environ] */
function fakeProc(table: Map<number, { stat: string; environ: string | null }>): ProcSource {
  return {
    pids: () => [...table.keys()],
    stat: pid => table.get(pid)?.stat ?? null,
    environ: pid => table.get(pid)?.environ ?? null,
  }
}

const ROOT = '/data/workspace'
const MARKER = sessionMarker(ROOT, '261129-young-dune')
const env = (...entries: string[]) => [...entries, ''].join('\0')

describe('sessionMarker', () => {
  it('is the NEXGILE_SESSION_DIR entry the engine gives the agent\'s subprocess', () => {
    expect(MARKER).toBe(`${SESSION_MARKER_VARIABLE}=${join(ROOT, 'sessions', '261129-young-dune')}`)
    expect(SESSION_MARKER_VARIABLE).toBe('NEXGILE_SESSION_DIR')
  })
})

describe('parseStat', () => {
  it('reads pid, state, parent and group, with spaces and parentheses in the name', () => {
    expect(parseStat(stat(42, 7, 42))).toEqual({ pid: 42, ppid: 7, pgid: 42, state: 'S' })
    expect(parseStat('99 (a (b) c) R 1 99 99 0')).toEqual({ pid: 99, ppid: 1, pgid: 99, state: 'R' })
  })

  it('refuses what is not a stat line', () => {
    for (const text of ['', 'nonsense', '12 (x', '(x) S 1 2', 'x (y) S 1 2', '5 (y) S a 2', '5 (y)']) expect(parseStat(text)).toBeNull()
  })
})

describe('environHas', () => {
  it('matches a whole entry only', () => {
    expect(environHas(env('A=1', MARKER, 'B=2'), MARKER)).toBe(true)
    // Another session whose folder starts with this one's, or the marker as part of a value
    expect(environHas(env(`${MARKER}-2`), MARKER)).toBe(false)
    expect(environHas(env(`X=${MARKER}`), MARKER)).toBe(false)
    expect(environHas('', MARKER)).toBe(false)
  })
})

describe('findLeftovers', () => {
  const RUNNER = 7
  const table = () => new Map([
    [1, { stat: stat(1, 0, 1, 'S', 'tini'), environ: env(MARKER) }],
    [RUNNER, { stat: stat(RUNNER, 1, 1, 'S', 'bun'), environ: env(MARKER) }],
    // The agent's subprocess and an MCP server: started by the runner, in its group
    [20, { stat: stat(20, RUNNER, 1, 'S', 'bun'), environ: env(MARKER) }],
    [21, { stat: stat(21, RUNNER, 1, 'S', 'mcp'), environ: env('NEXGILE_SESSION_DIR=/data/workspace/sessions/other') }],
    // A running command (its own group), and what an earlier command left (parent tini)
    [30, { stat: stat(30, 20, 30), environ: env(MARKER) }],
    [31, { stat: stat(31, 30, 30), environ: env(MARKER) }],
    [40, { stat: stat(40, 1, 33), environ: env(MARKER) }],
    [41, { stat: stat(41, 40, 33, 'Z'), environ: env(MARKER) }],
    // Another session's leftover, and one whose environment cannot be read
    [50, { stat: stat(50, 1, 50), environ: env('NEXGILE_SESSION_DIR=/data/workspace/sessions/other') }],
    [60, { stat: stat(60, 1, 60), environ: null }],
  ])

  it('finds the session\'s commands and what they left, not the runner, what it started directly, zombies or others', () => {
    const { found, protectedGroups } = findLeftovers(MARKER, RUNNER, fakeProc(table()))
    expect(found.map(s => s.pid).sort((a, b) => a - b)).toEqual([30, 31, 40])
    expect([...protectedGroups].sort((a, b) => a - b)).toEqual([0, 1])
  })

  it('protects a group the runner\'s child leads, so it is never signalled as a group', () => {
    const t = table()
    t.set(22, { stat: stat(22, RUNNER, 22, 'S', 'hook'), environ: env(MARKER) })
    t.set(23, { stat: stat(23, 22, 22), environ: env(MARKER) })
    const { found, protectedGroups } = findLeftovers(MARKER, RUNNER, fakeProc(t))
    expect(protectedGroups.has(22)).toBe(true)
    expect(found.map(s => s.pid)).toContain(23)
  })

  it('skips pids whose stat disappeared meanwhile', () => {
    const t = table()
    const source = fakeProc(t)
    const { found } = findLeftovers(MARKER, RUNNER, { ...source, pids: () => [...source.pids(), 999] })
    expect(found.map(s => s.pid)).not.toContain(999)
  })
})

describe('reapSession', () => {
  const RUNNER = 7

  it('signals each command group once and a process in a protected group by itself, until none is left', async () => {
    const t = new Map([
      [RUNNER, { stat: stat(RUNNER, 1, 1, 'S', 'bun'), environ: env(MARKER) }],
      [22, { stat: stat(22, RUNNER, 22, 'S', 'hook'), environ: env() }],
      [23, { stat: stat(23, 22, 22), environ: env(MARKER) }],
      [30, { stat: stat(30, 1, 30), environ: env(MARKER) }],
      [31, { stat: stat(31, 30, 30), environ: env(MARKER) }],
      [32, { stat: stat(32, 30, 30), environ: env(MARKER) }],
    ])
    const sent: Array<[number, string]> = []
    const result = await reapSession(MARKER, {
      runnerPid: RUNNER,
      source: fakeProc(t),
      kill: (pid, signal) => {
        sent.push([pid, signal])
        if (pid < 0) {
          for (const [p, entry] of t) if (parseStat(entry.stat)!.pgid === -pid) t.delete(p)
        } else {
          t.delete(pid)
        }
      },
      sleep: async () => {},
    })
    expect(sent).toEqual([[-30, 'SIGKILL'], [23, 'SIGKILL']])
    expect(result).toMatchObject({ signals: 2, processes: 4, passes: 1, left: 0 })
    expect(t.has(RUNNER) && t.has(22)).toBe(true)
  })

  it('keeps going while a fork bomb replaces what it ends, and stops at the deadline with what is left', async () => {
    let next = 100
    const t = new Map<number, { stat: string; environ: string | null }>()
    // Each signal ends the group, and a process outside it starts another
    const spawnOne = () => {
      const pid = next++
      t.set(pid, { stat: stat(pid, 1, pid), environ: env(MARKER) })
    }
    spawnOne()
    let clock = 0
    const result = await reapSession(MARKER, {
      runnerPid: RUNNER,
      source: fakeProc(t),
      kill: pid => {
        t.delete(-pid)
        spawnOne()
      },
      now: () => clock,
      sleep: async ms => {
        clock += ms * 50
      },
    })
    expect(result.passes).toBeGreaterThan(1)
    expect(result.left).toBe(1)
    expect(result.ms).toBeGreaterThan(REAP_DEADLINE_MS)
  })

  it('carries on when a signal fails (gone already, or not ours)', async () => {
    const t = new Map([[30, { stat: stat(30, 1, 30), environ: env(MARKER) }]])
    let calls = 0
    const result = await reapSession(MARKER, {
      runnerPid: RUNNER,
      source: fakeProc(t),
      kill: () => {
        calls++
        t.delete(30)
        throw Object.assign(new Error('ESRCH'), { code: 'ESRCH' })
      },
      sleep: async () => {},
    })
    expect(calls).toBe(1)
    expect(result).toMatchObject({ signals: 0, processes: 1, left: 0 })
  })

  it('does nothing when the session left nothing', async () => {
    const result = await reapSession(MARKER, { runnerPid: RUNNER, source: fakeProc(new Map()), kill: () => { throw new Error('no signal expected') } })
    expect(result).toMatchObject({ signals: 0, processes: 0, passes: 0, left: 0 })
  })
})

describe('sessionReaperOverride', () => {
  const ctx = (workspaceId?: string) => ({ workspaceId }) as never
  const none: ReapResult = { signals: 0, processes: 0, passes: 0, left: 0, ms: 0 }

  it('runs core\'s handler first, then reaps the session by its marker, and logs what it ended', async () => {
    const order: string[] = []
    const logged: Array<[string, ReapResult]> = []
    const handler = sessionReaperOverride({
      workspaceRoot: id => (id === 'ws' ? ROOT : null),
      log: (id, result) => logged.push([id, result]),
      reap: async marker => {
        order.push(`reap ${marker}`)
        return { ...none, signals: 1, processes: 3, passes: 1 }
      },
    })(async (_ctx, ...args) => {
      order.push(`core ${args.join(',')}`)
      return 'core-result'
    })
    expect(await handler(ctx('ws'), '261129-young-dune', true)).toBe('core-result')
    expect(order).toEqual(['core 261129-young-dune,true', `reap ${MARKER}`])
    expect(logged).toEqual([['261129-young-dune', { ...none, signals: 1, processes: 3, passes: 1 }]])
  })

  it('ends nothing in a chat that was kept because somebody has written in it', async () => {
    const reaped: string[] = []
    const handler = sessionReaperOverride({ workspaceRoot: () => ROOT, log: () => {}, reap: async marker => (reaped.push(marker), none) })(async () => ({ kept: true }))
    expect(await handler(ctx('ws'), 's1', { ifUnused: true })).toEqual({ kept: true })
    expect(reaped).toEqual([])
  })

  it('logs nothing when nothing was left', async () => {
    const logged: string[] = []
    const handler = sessionReaperOverride({ workspaceRoot: () => ROOT, log: id => logged.push(id), reap: async () => none })(async () => true)
    expect(await handler(ctx('ws'), 's1')).toBe(true)
    expect(logged).toEqual([])
  })

  it('reaps nothing without a workspace, or for a session id that is not a plain name', async () => {
    const reaped: string[] = []
    const handler = sessionReaperOverride({ workspaceRoot: () => ROOT, log: () => {}, reap: async marker => (reaped.push(marker), none) })(async () => 'ok')
    expect(await handler(ctx(undefined), 's1')).toBe('ok')
    for (const id of ['../x', 'a/b', '', 42, null]) expect(await handler(ctx('ws'), id)).toBe('ok')
    const noRoot = sessionReaperOverride({ workspaceRoot: () => null, log: () => {}, reap: async marker => (reaped.push(marker), none) })(async () => 'ok')
    expect(await noRoot(ctx('ws'), 's1')).toBe('ok')
    expect(reaped).toEqual([])
  })

  it('never fails the call when reaping fails, and does not reap when core\'s handler fails', async () => {
    let reaps = 0
    const failingReap = sessionReaperOverride({ workspaceRoot: () => ROOT, log: () => {}, reap: async () => { reaps++; throw new Error('EACCES /proc') } })
    expect(await failingReap(async () => 'ok')(ctx('ws'), 's1')).toBe('ok')
    await expect(failingReap(async () => { throw new Error('no such session') })(ctx('ws'), 's1')).rejects.toThrow('no such session')
    expect(reaps).toBe(1)
  })
})

describe('against real processes', () => {
  const skip = process.platform !== 'linux' || !existsSync('/proc/self/environ') ? `needs Linux's /proc (this is ${process.platform})` : null

  const alive = (pid: number) => {
    try {
      process.kill(pid, 0)
      return !procFs.stat(pid)?.includes(') Z ')
    } catch {
      return false
    }
  }

  async function startCommand(script: string, marker: string): Promise<number[]> {
    // As the agent's Bash starts a command: detached (its own group), the session's folder in its environment
    const child = spawn('sh', ['-c', script], { detached: true, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, [marker.split('=')[0]!]: marker.slice(marker.indexOf('=') + 1) } })
    let out = ''
    child.stdout!.on('data', chunk => (out += chunk))
    await new Promise(resolve => child.on('exit', resolve))
    await Bun.sleep(100)
    return out.trim().split(/\s+/).filter(Boolean).map(Number)
  }

  it('ends what an exited command left in the background, in its group and outside it, and nothing else', async () => {
    if (skip) {
      console.log(`skip: ${skip}`)
      return
    }
    const marker = sessionMarker('/tmp/reaper-test', `s-${process.pid}-${Date.now()}`)
    const other = sessionMarker('/tmp/reaper-test', `other-${process.pid}-${Date.now()}`)
    // Two background sleeps, one of them in a group of its own (setsid), then the command exits
    const left = await startCommand('sleep 300 & echo $!; setsid sleep 300 & echo $!; sleep 0.2', marker)
    const kept = await startCommand('sleep 300 & echo $!', other)
    expect(left).toHaveLength(2)
    expect(left.every(alive)).toBe(true)
    try {
      const found = findLeftovers(marker, process.pid).found.map(s => s.pid)
      expect(found.sort()).toEqual([...left].sort())
      const result = await reapSession(marker)
      expect(result.left).toBe(0)
      expect(result.processes).toBe(2)
      await Bun.sleep(100)
      expect(left.some(alive)).toBe(false)
      expect(kept.every(alive)).toBe(true)
    } finally {
      for (const pid of [...left, ...kept]) {
        try {
          process.kill(pid, 'SIGKILL')
        } catch {}
      }
    }
  })

  it('ends a command that keeps starting processes', async () => {
    if (skip) {
      console.log(`skip: ${skip}`)
      return
    }
    const marker = sessionMarker('/tmp/reaper-test', `spawner-${process.pid}-${Date.now()}`)
    // A loop in the background that starts a sleep every 10 ms until it is ended (at most 400)
    const [loop] = await startCommand('( i=0; while [ $i -lt 400 ]; do sleep 300 & i=$((i+1)); sleep 0.01; done ) & echo $!', marker)
    await Bun.sleep(300)
    expect(findLeftovers(marker, process.pid).found.length).toBeGreaterThan(5)
    const result = await reapSession(marker)
    expect(result.left).toBe(0)
    await Bun.sleep(200)
    expect(findLeftovers(marker, process.pid).found).toEqual([])
    expect(alive(loop!)).toBe(false)
  })
})

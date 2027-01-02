/**
 * OPS-06 step 3 on the local stack: base backups, the WAL archive and a restore to a chosen time (providers/local-pitr.ts),
 * with fake Docker and SQL. The real thing ran on local staging (docs/runbooks/dr-drill-log.md).
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { main as backupMain, parseBackupArgs } from '../backup-db.ts'
import { main as restoreMain } from '../restore-db.ts'
import { baseIdFor, LocalPitr, pgTime, type PitrDeps, type PitrRun } from '../providers/local-pitr.ts'
import { LocalDrProvider, type Runner } from '../providers/local.ts'

const PASSWORD = ['pw', '-', 'pitr', '-77'].join('')
const ADMIN_URL = `postgres://nexgile:${PASSWORD}@127.0.0.1:5442/nexgile`
const ok = (stdout = ''): PitrRun => ({ code: 0, stdout, stderr: '' })

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

interface Fake {
  deps: PitrDeps
  stack: string[][]
  docker: string[][]
  queries: string[]
  clock: { t: number }
}

/**
 * A stack whose archive holds `bases` (info.json lines), with archive_mode `mode`, archiving a closed WAL file after
 * `archiveAfter` polls, and a recovery that is promoted after `promoteAfter` polls (or stops, with `recoveryStops`).
 */
function fakeStack(o: { bases?: object[]; mode?: string; archiveAfter?: number; promoteAfter?: number; recoveryStops?: boolean; containerExists?: boolean; failBasebackup?: boolean } = {}): Fake {
  const stack: string[][] = []
  const docker: string[][] = []
  const queries: string[] = []
  const clock = { t: Date.parse('2026-12-10T12:00:00Z') }
  let archivePolls = 0
  let recoveryPolls = 0
  let bases = [...(o.bases ?? [])]
  const deps: PitrDeps = {
    user: 'nexgile',
    now: () => new Date(clock.t),
    sleep: async (ms) => {
      clock.t += ms
    },
    stackContainer: async () => 'c0ffee',
    async query(text) {
      queries.push(text)
      if (text === 'show archive_mode') return [{ archive_mode: o.mode ?? 'on' }]
      if (text.startsWith('select last_archived_wal')) {
        archivePolls++
        const done = archivePolls > (o.archiveAfter ?? 0)
        return [{ last_archived_wal: done ? '00000001000000000000000A' : '000000010000000000000009', last_archived_time: new Date(clock.t - 1000).toISOString(), last_failed_wal: o.archiveAfter === Infinity ? '00000001000000000000000A' : null, last_failed_time: null }]
      }
      if (text.includes('pg_switch_wal')) return [{ wal: '00000001000000000000000A' }]
      if (text.includes('pg_current_wal_lsn')) return [{ wal: '000000010000000000000007' }]
      return [{}]
    },
    async execInStack(args) {
      stack.push(args)
      const script = args[args.length - 1] ?? ''
      if (script.includes('info.json; do')) return ok(bases.map((b) => JSON.stringify(b)).join('\n'))
      if (script.includes('pg_basebackup')) {
        if (o.failBasebackup) return { code: 1, stdout: '', stderr: `pg_basebackup: error: connection to postgres://nexgile:${PASSWORD}@x/y failed` }
        bases.push({ id: baseIdFor(new Date(clock.t)), started_at: new Date(clock.t).toISOString(), finished_at: new Date(clock.t + 2000).toISOString(), start_wal: '000000010000000000000007' })
        return ok()
      }
      if (args[0] === 'rm') bases = bases.filter((b) => !args[2]!.endsWith((b as { id: string }).id))
      return ok()
    },
    async docker(args) {
      docker.push(args)
      if (args[0] === 'inspect') return ok('postgres:16@sha256:abc|nexgile-dev_pgbackup\n')
      if (args[0] === 'container' && args[1] === 'inspect' && args[3] === '{{.Id}}') return o.containerExists ? ok('id') : { code: 1, stdout: '', stderr: 'No such container' }
      if (args[0] === 'container' && args[1] === 'inspect') return ok(o.recoveryStops ? 'false' : 'true')
      if (args[0] === 'logs') return { code: 0, stdout: '', stderr: `FATAL:  recovery ended before configured recovery target was reached; primary_conninfo postgres://nexgile:${PASSWORD}@h/x` }
      if (args[0] === 'exec' && args.at(-1) === 'select pg_is_in_recovery()') {
        recoveryPolls++
        return ok(recoveryPolls > (o.promoteAfter ?? 1) ? 'f\n' : 't\n')
      }
      if (args[0] === 'exec' && args.at(-1) === 'select pg_last_xact_replay_timestamp()') return ok('2026-12-10 11:49:58.5+00\n')
      return ok()
    },
  }
  return { deps, stack, docker, queries, clock }
}

const base = (id: string, finished: string, wal = '000000010000000000000005') => ({ id, started_at: new Date(Date.parse(finished) - 5000).toISOString(), finished_at: finished, start_wal: wal })

describe('times and ids', () => {
  test('a time reaches PostgreSQL in its own format; base backup ids are UTC stamps', () => {
    expect(pgTime(new Date('2026-12-01T10:00:00.123Z'))).toBe('2026-12-01 10:00:00.123+00')
    expect(baseIdFor(new Date('2026-12-01T10:00:00.999Z'))).toBe('20261201T100000Z')
  })
})

describe('base backups', () => {
  test('a base backup runs pg_basebackup in the stack with its WAL, and records when it started and ended', async () => {
    const f = fakeStack()
    const b = await new LocalPitr(f.deps).takeBaseBackup()
    expect(b).toEqual({ id: '20261210T120000Z', startedAt: new Date('2026-12-10T12:00:00Z'), finishedAt: new Date('2026-12-10T12:00:02Z'), startWal: '000000010000000000000007' })
    const run = f.stack.find((a) => a.at(-1)!.includes('pg_basebackup'))!
    expect(run.slice(0, 4)).toEqual(['env', 'NEXGILE_DR_USER=nexgile', 'sh', '-c'])
    expect(run.at(-1)).toContain('-Ft -z -X fetch --checkpoint=fast')
    expect(run.at(-1)).toContain('"start_wal":"%s"')
    expect(run.at(-1)).toContain('mv "/var/lib/postgresql/backup/base/20261210T120000Z.part" "/var/lib/postgresql/backup/base/20261210T120000Z"')
  })

  test('a failed base backup leaves nothing and prints no password; without archiving there is none', async () => {
    const f = fakeStack({ failBasebackup: true })
    const err = await new LocalPitr(f.deps).takeBaseBackup().catch((e: Error) => e)
    expect(String(err)).toContain('pg_basebackup failed (exit 1)')
    expect(String(err)).not.toContain(PASSWORD)
    expect(f.stack.at(-1)).toEqual(['rm', '-rf', '/var/lib/postgresql/backup/base/20261210T120000Z.part'])
    await expect(new LocalPitr(fakeStack({ mode: 'off' }).deps).takeBaseBackup()).rejects.toThrow('does not archive its WAL (archive_mode is off)')
  })

  test('the list skips a base backup still being written and anything that is not one', async () => {
    const f = fakeStack({ bases: [base('20261210T100000Z', '2026-12-10T10:00:05Z'), { id: '../x', started_at: 'x' }, base('20261209T100000Z', '2026-12-09T10:00:05Z')] })
    const pitr = new LocalPitr(f.deps)
    expect((await pitr.listBaseBackups()).map((b) => b.id)).toEqual(['20261209T100000Z', '20261210T100000Z'])
  })

  test('pruning keeps the window: the last days, the newest older base backup, and the WAL from the oldest kept one', async () => {
    const f = fakeStack({ bases: [base('20261120T100000Z', '2026-11-20T10:00:05Z', '000000010000000000000001'), base('20261125T100000Z', '2026-11-25T10:00:05Z', '000000010000000000000003'), base('20261201T100000Z', '2026-12-01T10:00:05Z', '000000010000000000000005')] })
    const r = await new LocalPitr(f.deps).prune(14)
    expect(r).toEqual({ removedBases: ['20261120T100000Z'], walFrom: '000000010000000000000003' })
    expect(f.stack.filter((a) => a[0] !== 'sh')).toEqual([
      ['rm', '-rf', '/var/lib/postgresql/backup/base/20261120T100000Z'],
      ['pg_archivecleanup', '-x', '.gz', '/var/lib/postgresql/backup/wal', '000000010000000000000003'],
    ])
  })
})

describe('the WAL archive', () => {
  test("the stack's archive_command keeps a segment only once a base backup is there or being written", async () => {
    const compose = Bun.YAML.parse(readFileSync(join(import.meta.dir, '../../compose.yaml'), 'utf8')) as { services: { postgres: { command: string[] } } }
    const line = compose.services.postgres.command.find((c) => c.startsWith('archive_command='))!
    // written with `/`, as the shell reads it on every system
    const dir = mkdtempSync(join(tmpdir(), 'nexgile-wal-')).replaceAll('\\', '/')
    dirs.push(dir)
    for (const name of ['base', 'wal']) mkdirSync(join(dir, name))
    writeFileSync(join(dir, 'segment'), 'x'.repeat(100))
    const archived = async (file: string) => {
      const script = line.slice('archive_command='.length).replaceAll('$$', '$').replaceAll('/var/lib/postgresql/backup', dir).replaceAll('%p', `${dir}/segment`).replaceAll('%f', file)
      expect(await Bun.spawn(['sh', '-c', script], { stdout: 'inherit', stderr: 'inherit' }).exited).toBe(0)
      return readdirSync(join(dir, 'wal'))
    }
    expect(await archived('000000010000000000000001')).toEqual([])
    mkdirSync(join(dir, 'base', '20261210T120000Z.part'))
    expect(await archived('000000010000000000000002')).toEqual(['000000010000000000000002.gz'])
  })
})

describe('restore to a time', () => {
  const twoBases = () => [base('20261210T100000Z', '2026-12-10T10:00:05Z'), base('20261210T113000Z', '2026-12-10T11:30:05Z', '000000010000000000000009')]

  test('the newest base backup that ended before the time, the archive brought up to now, a throwaway container that cannot reach anything', async () => {
    const f = fakeStack({ bases: twoBases(), archiveAfter: 2, promoteAfter: 3 })
    const seen: unknown[] = []
    const r = await new LocalPitr(f.deps).restoreToTime(new Date('2026-12-10T11:50:00Z'), 'drill', async (container, last, b) => {
      seen.push(container, last?.toISOString(), b.id)
      return 'done'
    })
    expect(r).toBe('done')
    expect(seen).toEqual(['nexgile-dr-pitr-drill', '2026-12-10T11:49:58.500Z', '20261210T113000Z'])
    // A transaction commits after the time, the WAL file is closed and archived before the recovery starts
    const order = f.queries.filter((q) => q.includes('pg_current_xact_id') || q.includes('pg_switch_wal'))
    expect(order).toEqual(['select pg_current_xact_id()', 'select pg_walfile_name(pg_switch_wal()) as wal'])
    const run = f.docker.find((a) => a[0] === 'run')!
    expect(run).toContain('--network')
    expect(run[run.indexOf('--network') + 1]).toBe('none')
    expect(run).toContain('nexgile-dev_pgbackup:/var/lib/postgresql/backup:ro')
    expect(run).toContain('NEXGILE_DR_BASE=20261210T113000Z')
    expect(run).toContain('NEXGILE_DR_TARGET_TIME=2026-12-10 11:50:00.000+00')
    expect(run).toContain('postgres:16@sha256:abc')
    expect(run.at(-1)).toContain('archive_mode=off')
    expect(run.at(-1)).toContain("recovery_target_action = 'promote'")
    expect(f.docker.at(-1)).toEqual(['rm', '-f', '-v', 'nexgile-dr-pitr-drill'])
  })

  test('refused: a time in the future, before the oldest base backup ended, no base backup, archiving off, a restore of the same name running', async () => {
    await expect(new LocalPitr(fakeStack({ bases: twoBases() }).deps).restoreToTime(new Date('2026-12-10T12:00:01Z'), 'drill', async () => 0)).rejects.toThrow('is in the future')
    await expect(new LocalPitr(fakeStack({ bases: twoBases() }).deps).restoreToTime(new Date('2026-12-10T09:00:00Z'), 'drill', async () => 0)).rejects.toThrow('is before the oldest base backup ended (2026-12-10T10:00:05.000Z)')
    await expect(new LocalPitr(fakeStack().deps).restoreToTime(new Date('2026-12-10T11:00:00Z'), 'drill', async () => 0)).rejects.toThrow('no base backup to restore from yet: take one with bun infra/dr/backup-db.ts --env local')
    await expect(new LocalPitr(fakeStack({ bases: twoBases(), mode: 'off' }).deps).restoreToTime(new Date('2026-12-10T11:00:00Z'), 'drill', async () => 0)).rejects.toThrow('archive_mode is off')
    const busy = fakeStack({ bases: twoBases(), containerExists: true })
    await expect(new LocalPitr(busy.deps).restoreToTime(new Date('2026-12-10T11:00:00Z'), 'drill', async () => 0)).rejects.toThrow('a restore into drill is running already')
    expect(busy.docker.some((a) => a[0] === 'run' || a[0] === 'rm')).toBe(false)
  })

  test('a recovery that stops says why without a password, and its container is removed; so is one whose use fails', async () => {
    const f = fakeStack({ bases: twoBases(), recoveryStops: true, promoteAfter: 99 })
    const err = await new LocalPitr(f.deps).restoreToTime(new Date('2026-12-10T11:50:00Z'), 'drill', async () => 0).catch((e: Error) => e)
    expect(String(err)).toContain('the recovery to 2026-12-10T11:50:00.000Z stopped: FATAL:  recovery ended before configured recovery target was reached')
    expect(String(err)).not.toContain(PASSWORD)
    expect(f.docker.at(-1)).toEqual(['rm', '-f', '-v', 'nexgile-dr-pitr-drill'])
    const g = fakeStack({ bases: twoBases() })
    await expect(new LocalPitr(g.deps).restoreToTime(new Date('2026-12-10T11:50:00Z'), 'drill', async () => { throw new Error('pg_restore broke') })).rejects.toThrow('pg_restore broke')
    expect(g.docker.at(-1)).toEqual(['rm', '-f', '-v', 'nexgile-dr-pitr-drill'])
  })

  test('a WAL file that is never archived stops the restore before any container starts', async () => {
    const f = fakeStack({ bases: twoBases(), archiveAfter: Infinity })
    await expect(new LocalPitr(f.deps).restoreToTime(new Date('2026-12-10T11:50:00Z'), 'drill', async () => 0)).rejects.toThrow('WAL file 00000001000000000000000A was not archived within 60 s; the last failure was 00000001000000000000000A')
    expect(f.docker.some((a) => a[0] === 'run')).toBe(false)
  })
})

describe('the local provider and the commands', () => {
  function provider(o: { restoreFails?: boolean } = {}) {
    const f = fakeStack({ bases: [base('20261210T113000Z', '2026-12-10T11:30:05Z')] })
    const drDir = mkdtempSync(join(tmpdir(), 'dr-pitr-'))
    dirs.push(drDir)
    const runs: string[][] = []
    const run: Runner = async (cmd, io) => {
      runs.push(cmd)
      if (cmd.includes('pg_dump')) writeFileSync(io.stdoutFile!, 'PGDMP\u0001recovered')
      if (cmd.includes('pg_restore')) return o.restoreFails ? { code: 1, stderr: `pg_restore: error: postgres://nexgile:${PASSWORD}@h/x` } : { code: 0, stderr: '' }
      const r = cmd[0] === 'docker' && cmd[1] !== 'compose' ? await f.deps.docker(cmd.slice(1)) : cmd.includes('exec') ? await f.deps.execInStack(cmd.slice(cmd.indexOf('postgres', cmd.indexOf('-u') + 2) + 1)) : ok('c0ffee')
      return { code: r.code, stderr: r.stderr, stdout: r.stdout }
    }
    const queries: string[] = []
    const p = new LocalDrProvider({
      adminUrl: ADMIN_URL,
      drDir,
      run,
      now: f.deps.now,
      sleep: f.deps.sleep,
      query: async (q) => {
        queries.push(q)
        if (q.includes('pg_database')) return []
        return f.deps.query(q)
      },
    })
    return { p, runs, queries, drDir }
  }

  test('the recovered platform database is dumped and restored into the new database, marked with the time and base backup', async () => {
    const { p, runs, queries, drDir } = provider()
    const r = await p.restoreDatabaseToTime('local', new Date('2026-12-10T11:50:00Z'), 'drill')
    expect(r.endpoint).toBe(`postgres://nexgile:${PASSWORD}@127.0.0.1:5442/drill`)
    expect(r.lastTransactionAt?.toISOString()).toBe('2026-12-10T11:49:58.500Z')
    expect(runs.find((c) => c.includes('pg_dump'))).toEqual(['docker', 'exec', '-u', 'postgres', 'nexgile-dr-pitr-drill', 'pg_dump', '--format=custom', '--no-password', '-U', 'nexgile', '-d', 'nexgile'])
    expect(queries).toContain('create database "drill"')
    expect(queries.find((q) => q.startsWith('comment on database'))).toContain('to 2026-12-10T11:50:00.000Z from base backup 20261210T113000Z')
    expect(readdirSync(drDir)).toEqual([])
  })

  test('a restore that fails drops the new database and leaves no dump; the error has no password', async () => {
    const { p, queries, drDir } = provider({ restoreFails: true })
    const err = await p.restoreDatabaseToTime('local', new Date('2026-12-10T11:50:00Z'), 'drill').catch((e: Error) => e)
    expect(String(err)).toContain('pg_restore into drill failed (exit 1); drill was dropped again')
    expect(String(err)).not.toContain(PASSWORD)
    expect(queries).toContain('drop database if exists "drill" with (force)')
    expect(existsSync(drDir) ? readdirSync(drDir) : []).toEqual([])
  })

  test('backup-db.ts: local only, a retention of 1 to 35 days, one line a log reader can find', async () => {
    expect(parseBackupArgs(['--env', 'local'])).toEqual({ keepDays: 14, pruneOnly: false })
    expect(parseBackupArgs(['--env', 'local', '--keep-days', '3', '--prune-only'])).toEqual({ keepDays: 3, pruneOnly: true })
    for (const [argv, message] of [
      [['--env', 'staging'], 'the staging database\'s base backups are the provider\'s own'],
      [['--env', 'local', '--keep-days', '0'], '--keep-days must be a whole number from 1 to 35'],
      [['--env', 'local', '--keep-days', '2.5'], '--keep-days must be'],
    ] as Array<[string[], string]>) expect(() => parseBackupArgs(argv)).toThrow(message)
    const f = fakeStack()
    const lines: string[] = []
    let t = 0
    expect(await backupMain(['--env', 'local'], { provider: () => ({ pitr: new LocalPitr(f.deps) }), print: (l) => lines.push(l), now: () => (t += 1200) })).toBe(0)
    expect(lines).toContain('backup.base.done id=20261210T120000Z seconds=1.2')
    expect(await backupMain(['--env', 'production'], { provider: () => ({ pitr: new LocalPitr(f.deps) }), print: (l) => lines.push(l), now: () => 0 })).toBe(2)
  })

  test('restore-db.ts --list shows the window and the backups; --to prints when the last transaction restored committed', async () => {
    const { p } = provider()
    const lines: string[] = []
    let t = 0
    expect(await restoreMain(['--env', 'local', '--list'], { provider: () => p, print: (l) => lines.push(l), now: () => 0 })).toBe(0)
    expect(lines[0]).toBe('point in time: from 2026-12-10T11:30:05.000Z to 2026-12-10T11:59:59.000Z (newer times are archived when a restore asks for them)')
    expect(lines).toContain('pitr     2026-12-10T11:30:05.000Z  local  base backup 20261210T113000Z')
    expect(await restoreMain(['--env', 'local', '--to', '2026-12-10T11:50:00Z', '--target', 'drill'], { provider: () => p, print: (l) => lines.push(l), now: () => (t += 4000) })).toBe(0)
    expect(lines).toContain('the last transaction restored committed at 2026-12-10T11:49:58.500Z')
    expect(lines).toContain('dr.restore.done kind=pitr seconds=4')
    expect(lines.join('\n')).not.toContain(PASSWORD)
    expect(await restoreMain(['--env', 'local', '--list', '--target', 'x'], { provider: () => p, print: (l) => lines.push(l), now: () => 0 })).toBe(2)
  })
})

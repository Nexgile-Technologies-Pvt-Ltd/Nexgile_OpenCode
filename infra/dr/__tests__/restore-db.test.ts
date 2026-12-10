/**
 * OPS-06 step 8: `restore-db.ts`'s rules (a new target only, one source, the local stack's limits, no password printed)
 * and the local adapter's file side (dumps written and checked, a failed dump leaves nothing, volume folders copied
 * without following links). No database or Docker needed; `restore-local.test.ts` runs the real thing on the stack.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkTargetName, DrError, safeUrl, scrubUrls, withDatabase, type DrProvider } from '../provider.ts'
import { isCustomDump, LocalDrProvider, type Runner } from '../providers/local.ts'
import { main, parseArgs, type Deps } from '../restore-db.ts'

const PASSWORD = ['pa', 'ss', 'word-', '42x'].join('')
const URL_WITH_PASSWORD = `postgres://nexgile:${PASSWORD}@127.0.0.1:5442/nexgile`

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
const tempDir = () => {
  const d = mkdtempSync(join(tmpdir(), 'dr-test-'))
  dirs.push(d)
  return d
}

describe('arguments', () => {
  test('one source, a new target name, an ISO time', () => {
    expect(parseArgs(['--env', 'local', '--from-dump', 'latest', '--target', 'drill'])).toEqual({ env: 'local', target: 'drill', fromDump: 'latest', to: undefined, cleanup: false })
    expect(parseArgs(['--env=staging', '--to=2026-12-01T10:00:00Z', '--target=pitr_1']).to!.toISOString()).toBe('2026-12-01T10:00:00.000Z')
    expect(parseArgs(['--env', 'local', '--cleanup'])).toEqual({ env: 'local', target: 'drill', cleanup: true })
    const bad: Array<[string[], string]> = [
      [['--from-dump', 'latest', '--target', 'drill'], '--env must be one of'],
      [['--env', 'qa', '--from-dump', 'latest', '--target', 'drill'], '--env must be one of'],
      [['--env', 'local', '--from-dump', 'latest'], '--target is required'],
      [['--env', 'local', '--target', 'drill'], 'exactly one of --to and --from-dump'],
      [['--env', 'local', '--to', '2026-12-01T10:00:00Z', '--from-dump', 'latest', '--target', 'drill'], 'exactly one of'],
      [['--env', 'local', '--to', 'yesterday', '--target', 'drill'], 'is not an ISO time'],
      [['--env', 'local', '--cleanup', '--from-dump', 'latest'], '--cleanup takes no'],
      [['--env', 'local', '--frob'], 'unknown option --frob'],
    ]
    for (const [argv, message] of bad) {
      expect(() => parseArgs(argv)).toThrow(message)
    }
  })

  test('the target is a new database: never the platform\'s own, a test database, or a name that is not a plain identifier', () => {
    for (const name of ['nexgile', 'postgres', 'template1', 'nexgile_test_abc', 'Drill', '1drill', 'drill;drop', 'a'.repeat(64), 'dr"ill', '']) {
      expect(() => checkTargetName(name)).toThrow(DrError)
    }
    for (const name of ['drill', 'pitr_2026_12_01', 'a'.repeat(63)]) expect(() => checkTargetName(name)).not.toThrow()
  })
})

describe('URLs are never printed with their credentials', () => {
  test('safeUrl, scrubUrls and withDatabase', () => {
    expect(safeUrl(URL_WITH_PASSWORD)).toBe('postgres://127.0.0.1:5442/nexgile')
    expect(safeUrl('not a url')).toBe('<url>')
    expect(scrubUrls(`connect ${URL_WITH_PASSWORD} failed; also https://u:p@h/x`)).toBe('connect postgres://127.0.0.1:5442/nexgile failed; also https://h/x')
    expect(withDatabase(URL_WITH_PASSWORD, 'drill')).toBe(`postgres://nexgile:${PASSWORD}@127.0.0.1:5442/drill`)
  })

  test('main prints the endpoint without the password, and a provider error without it either', async () => {
    const lines: string[] = []
    const ok: DrProvider = {
      restoreDatabaseFromDump: async (_e, _k, target) => ({ endpoint: withDatabase(URL_WITH_PASSWORD, target) }),
      restoreDatabaseToTime: async () => { throw new DrError(`could not reach ${URL_WITH_PASSWORD}`) },
      restoreVolume: async () => 'snap',
      restoreObjectVersion: async () => {},
      listBackups: async () => [],
    }
    let t = 0
    const deps: Deps = { provider: () => ok, print: (l) => lines.push(l), now: () => (t += 1500) }
    expect(await main(['--env', 'local', '--from-dump', 'latest', '--target', 'drill'], deps)).toBe(0)
    expect(await main(['--env', 'staging', '--to', '2026-12-01T10:00:00Z', '--target', 'drill'], deps)).toBe(1)
    const out = lines.join('\n')
    expect(out).not.toContain(PASSWORD)
    expect(out).toContain('into drill in 1.5 s: postgres://127.0.0.1:5442/drill')
    expect(out).toContain('dr.restore.done kind=dump seconds=1.5')
    expect(out).toContain('error: could not reach postgres://127.0.0.1:5442/nexgile')
  })

  test('a hosted point-in-time restore prints how far the backups lagged (RPO), and the copy\'s own database', async () => {
    const lines: string[] = []
    const rds: DrProvider = {
      restoreDatabaseFromDump: async () => ({ endpoint: '' }),
      restoreDatabaseToTime: async () => ({ endpoint: 'postgres://nexgile-staging-drill-1.abc.us-east-2.rds.amazonaws.com:5432/nexgile', lastTransactionAt: null, backupsReachedAt: new Date('2026-12-10T03:58:40Z') }),
      restoreVolume: async () => 'snap',
      restoreObjectVersion: async () => {},
      listBackups: async () => [],
    }
    let t = 0
    const deps: Deps = { provider: () => rds, print: (l) => lines.push(l), now: () => (t += 600_000), clock: () => new Date('2026-12-10T04:00:00Z') }
    expect(await main(['--env', 'staging', '--to', '2026-12-10T03:55:00Z', '--target', 'drill_202612100400'], deps)).toBe(0)
    expect(lines).toEqual([
      'restored to 2026-12-10T03:55:00.000Z into drill_202612100400 in 600 s: postgres://nexgile-staging-drill-1.abc.us-east-2.rds.amazonaws.com:5432/nexgile',
      'the backups reached 2026-12-10T03:58:40.000Z when the restore started: 80 s behind (RPO)',
      'dr.restore.done kind=pitr seconds=600 rpo_seconds=80',
      'check it: bun infra/dr/verify-db.ts --endpoint postgres://<user>:<password>@nexgile-staging-drill-1.abc.us-east-2.rds.amazonaws.com:5432/nexgile',
    ])
  })

  test('a refused target exits 1, wrong usage exits 2 with the usage', async () => {
    const lines: string[] = []
    const refuse: DrProvider = {
      restoreDatabaseFromDump: async () => { throw new DrError('--target drill already exists; nothing was changed') },
      restoreDatabaseToTime: async () => ({ endpoint: '' }),
      restoreVolume: async () => 'snap',
      restoreObjectVersion: async () => {},
      listBackups: async () => [],
    }
    const deps: Deps = { provider: () => refuse, print: (l) => lines.push(l), now: () => 0 }
    expect(await main(['--env', 'local', '--from-dump', 'latest', '--target', 'drill'], deps)).toBe(1)
    expect(await main(['--env', 'local', '--target', 'nexgile', '--from-dump', 'latest'], deps)).toBe(2)
    expect(lines[0]).toBe('error: --target drill already exists; nothing was changed')
    expect(lines.some((l) => l.startsWith('usage: bun infra/dr/restore-db.ts'))).toBe(true)
  })
})

describe('the local adapter, without a database', () => {
  const dumpRunner = (body: string, code = 0): { run: Runner; calls: string[][] } => {
    const calls: string[][] = []
    return {
      calls,
      run: async (cmd, io) => {
        calls.push(cmd)
        if (io.stdoutFile) writeFileSync(io.stdoutFile, body)
        return { code, stderr: code ? `pg_dump: error: connection to ${URL_WITH_PASSWORD} failed` : '' }
      },
    }
  }

  test('a dump runs pg_dump in the stack\'s postgres container and is a custom-format file', async () => {
    const drDir = tempDir()
    const { run, calls } = dumpRunner('PGDMP\u0001fake archive')
    const p = new LocalDrProvider({ adminUrl: URL_WITH_PASSWORD, drDir, run, now: () => new Date('2026-12-01T10:00:00Z') })
    const file = await p.dumpDatabase()
    expect(file).toBe(join(drDir, 'nexgile-20261201T100000Z.dump'))
    expect(isCustomDump(file)).toBe(true)
    expect(calls[0]!.slice(0, 2)).toEqual(['docker', 'compose'])
    expect(calls[0]!.slice(-12)).toEqual(['-p', 'nexgile-dev', 'exec', '-T', 'postgres', 'pg_dump', '--format=custom', '--no-password', '-U', 'nexgile', '-d', 'nexgile'])
    expect(calls[0]!.join(' ')).not.toContain(PASSWORD)
  })

  test('a pg_dump that fails half-way leaves no file, and its error has no password', async () => {
    const drDir = tempDir()
    const { run } = dumpRunner('PGDMP partial', 1)
    const p = new LocalDrProvider({ adminUrl: URL_WITH_PASSWORD, drDir, run, now: () => new Date('2026-12-01T10:00:00Z') })
    const err = await p.dumpDatabase().catch((e: DrError) => e)
    expect(err).toBeInstanceOf(DrError)
    expect((err as DrError).message).not.toContain(PASSWORD)
    expect(existsSync(join(drDir, 'nexgile-20261201T100000Z.dump'))).toBe(false)
    // A "success" that wrote no archive is refused too
    const empty = new LocalDrProvider({ adminUrl: URL_WITH_PASSWORD, drDir, run: dumpRunner('').run, now: () => new Date('2026-12-01T11:00:00Z') })
    await expect(empty.dumpDatabase()).rejects.toThrow('wrote no custom-format dump')
  })

  test('--from-dump: a missing file, or one that is not a pg_dump archive, is refused', async () => {
    const dir = tempDir()
    const p = new LocalDrProvider({ adminUrl: URL_WITH_PASSWORD, drDir: dir, run: dumpRunner('').run })
    writeFileSync(join(dir, 'plain.sql'), 'create table x (id int);')
    await expect(p.resolveDump(join(dir, 'missing.dump'))).rejects.toThrow('no such file')
    await expect(p.resolveDump(join(dir, 'plain.sql'))).rejects.toThrow('is not a pg_dump custom-format file')
  })

  test('a point-in-time restore refuses a target that exists, before it touches a backup', async () => {
    const { run, calls } = dumpRunner('')
    const p = new LocalDrProvider({ adminUrl: URL_WITH_PASSWORD, drDir: tempDir(), run, query: async (q) => (q.includes('pg_database') ? [{ '?column?': 1 }] : []) })
    await expect(p.restoreDatabaseToTime('local', new Date('2026-12-01T10:00:00Z'), 'drill')).rejects.toThrow('--target drill already exists; nothing was changed')
    await expect(p.restoreDatabaseToTime('staging', new Date('2026-12-01T10:00:00Z'), 'drill')).rejects.toThrow('restores only --env local')
    expect(calls).toEqual([])
  })

  test('a local volume snapshot and restore copy the folder, keep links as links, and never overwrite', async () => {
    const root = tempDir()
    const data = join(root, 'infra', '.data')
    const vol = join(data, 'runner-1')
    mkdirSync(join(vol, 'config', 'sessions'), { recursive: true })
    writeFileSync(join(vol, 'config', 'sessions', 's1.jsonl'), '{"id":"s1"}\n')
    writeFileSync(join(root, 'outside.txt'), 'outside the volume')
    symlinkSync(join(root, 'outside.txt'), join(vol, 'link-out'))
    const p = new LocalDrProvider({ adminUrl: URL_WITH_PASSWORD, repoRoot: root, run: dumpRunner('').run, now: () => new Date('2026-12-01T10:00:00Z') })
    const id = p.snapshotFolder(vol)
    expect(id).toBe('runner-1-20261201T100000Z')
    await p.restoreVolume(id, 'ws-0001')
    const restored = join(data, 'dr', 'restored', 'ws-0001')
    expect(readFileSync(join(restored, 'config', 'sessions', 's1.jsonl'), 'utf8')).toBe('{"id":"s1"}\n')
    expect(lstatSync(join(restored, 'link-out')).isSymbolicLink()).toBe(true)
    expect(readlinkSync(join(restored, 'link-out'))).toBe(join(root, 'outside.txt'))
    await expect(p.restoreVolume(id, 'ws-0001')).rejects.toThrow('already exists; nothing was changed')
    await expect(p.restoreVolume('../../etc', 'ws-0002')).rejects.toThrow('is not a snapshot id')
    await expect(p.restoreVolume(id, '../escape')).rejects.toThrow('is not a workspace id')
    await expect(p.restoreVolume('no-such-snapshot', 'ws-0003')).rejects.toThrow('no local volume snapshot')
    expect(() => p.snapshotFolder(root)).toThrow('a local volume is a folder in infra/.data/')
    expect(() => p.snapshotFolder(join(data, 'dr'))).toThrow('a local volume is a folder in infra/.data/')
    expect((await p.listBackups('local')).map((b) => [b.kind, b.id])).toEqual([['volume', id]])
  })
})

/**
 * OPS-06 step 8: `restore-volume.ts`, `restore-object.ts` and their shared option parser, with fake providers. The
 * object restore's database check runs on PostgreSQL in `restore-object.integration.ts`.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readOptions, reportError } from '../cli.ts'
import { readLocalStackEnv, stackEnvFromFile } from '../env-file.ts'
import { DrError, type BackupEntry, type DrProvider, type VolumeRestorer } from '../provider.ts'
import { LocalDrProvider } from '../providers/local.ts'
import { main as objectMain, parseObjectArgs, refusal, type ObjectDeps } from '../restore-object.ts'
import { main as volumeMain, parseVolumeArgs, type VolumeDeps } from '../restore-volume.ts'

const ORG = '00000000-0000-7000-8000-00000000000a'
const OBJ = '0190f5d2-7c1e-7a3b-9c4d-2e5f6a7b8c9d'
const KEY = `orgs/${ORG}/knowledge/${OBJ}`
const PASSWORD = ['s3', 'cr', 'et-', '77q'].join('')

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

/** A provider that records its calls and fails every one it was not given. */
function fakeProvider(over: Partial<DrProvider> = {}): { provider: DrProvider; calls: string[] } {
  const calls: string[] = []
  const no = (name: string) => async () => {
    calls.push(name)
    throw new DrError(`${name} was not expected`)
  }
  return {
    calls,
    provider: {
      restoreDatabaseToTime: no('restoreDatabaseToTime'),
      restoreDatabaseFromDump: no('restoreDatabaseFromDump'),
      restoreVolume: no('restoreVolume'),
      restoreObjectVersion: no('restoreObjectVersion'),
      listBackups: async () => [],
      ...over,
    },
  }
}

describe('readOptions and reportError', () => {
  test('values, flags, inline values; anything else is wrong usage', () => {
    const spec = { values: ['--a', '--b'], flags: ['--f'] } as const
    expect(readOptions(['--a', '1', '--b=x=y', '--f'], spec)).toEqual({ '--a': '1', '--b': 'x=y', '--f': true })
    expect(readOptions([], spec)).toEqual({})
    for (const [argv, message] of [
      [['--a'], '--a needs a value'],
      [['--a='], '--a needs a value'],
      [['--f=yes'], 'unknown option --f'],
      [['--c', '1'], 'unknown option --c'],
      [['stray'], 'unknown option (a value without an option)'],
    ] as const) {
      expect(() => readOptions([...argv], spec)).toThrow(message)
      try {
        readOptions([...argv], spec)
      } catch (e) {
        expect((e as DrError).exitCode).toBe(2)
      }
    }
  })

  test('errors print without URL credentials; the usage only on wrong usage', () => {
    const lines: string[] = []
    expect(reportError(new Error(`connect postgres://u:${PASSWORD}@h:5432/db refused`), (l) => lines.push(l), 'USAGE')).toBe(1)
    expect(reportError(new DrError(`bad https://k:${PASSWORD}@s3/x`, 2), (l) => lines.push(l), 'USAGE')).toBe(2)
    expect(reportError('plain string', (l) => lines.push(l), 'USAGE')).toBe(1)
    expect(lines).toEqual(['error: connect postgres://h:5432/db refused', 'error: bad https://s3/x', 'USAGE', 'error: plain string'])
  })
})

describe('the local stack environment', () => {
  test('read as cloud:dev reads it: references, defaults, the repository root and the shell\'s NEXGILE_DEV_* values', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dr-env-'))
    dirs.push(dir)
    const file = join(dir, '.env.local')
    writeFileSync(file, ['# comment', 'NEXGILE_DEV_PG_PORT=5442', 'DATABASE_URL=postgres://nexgile:pw@127.0.0.1:${NEXGILE_DEV_PG_PORT}/nexgile', 'KEY_FILE=${NEXGILE_REPO_ROOT}/infra/.data/key.pem', 'BUCKET=${NEXGILE_DEV_BUCKET:-nexgile-dev-objects}', 'EMPTY=', "QUOTED='a b'"].join('\n'))
    expect(stackEnvFromFile(file, '/repo', {})).toEqual({ NEXGILE_DEV_PG_PORT: '5442', DATABASE_URL: 'postgres://nexgile:pw@127.0.0.1:5442/nexgile', KEY_FILE: '/repo/infra/.data/key.pem', BUCKET: 'nexgile-dev-objects', QUOTED: 'a b' })
    const shell = stackEnvFromFile(file, '/repo', { NEXGILE_DEV_PG_PORT: '6000', NEXGILE_DEV_BUCKET: 'other', PATH: '/bin' })
    expect([shell.DATABASE_URL, shell.BUCKET, shell.PATH]).toEqual(['postgres://nexgile:pw@127.0.0.1:6000/nexgile', 'other', undefined])
  })

  test('without infra/.env.local, or without DATABASE_URL in it, the tools say what to do', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dr-env-'))
    dirs.push(dir)
    expect(() => readLocalStackEnv(join(dir, 'missing'))).toThrow('infra/.env.local does not exist: start the local stack first (bun run cloud:dev)')
    writeFileSync(join(dir, 'no-db'), 'OTHER=1\n')
    expect(() => readLocalStackEnv(join(dir, 'no-db'))).toThrow('infra/.env.local has no DATABASE_URL')
  })
})

describe('restore-volume.ts', () => {
  test('arguments: one action; --take only locally', () => {
    expect(parseVolumeArgs(['--env', 'local', '--workspace', 'ws-1', '--snapshot', 'latest'])).toEqual({ env: 'local', action: 'restore', workspace: 'ws-1', snapshot: 'latest' })
    expect(parseVolumeArgs(['--env=production', '--list'])).toEqual({ env: 'production', action: 'list' })
    expect(parseVolumeArgs(['--env', 'local', '--take', 'infra/.data/runner-1'])).toEqual({ env: 'local', action: 'take', folder: 'infra/.data/runner-1' })
    for (const [argv, message] of [
      [['--list'], '--env must be one of'],
      [['--env', 'local'], 'give one of'],
      [['--env', 'local', '--list', '--take', 'x'], 'give one of'],
      [['--env', 'local', '--workspace', 'ws-1'], '--workspace and --snapshot go together'],
      [['--env', 'local', '--snapshot', 's'], '--workspace and --snapshot go together'],
      [['--env', 'staging', '--take', 'x'], '--take is for --env local only'],
    ] as const) {
      expect(() => parseVolumeArgs([...argv])).toThrow(message)
    }
  })

  test('latest goes to the provider, which knows the workspace\'s newest snapshot; the restore is timed and logged', async () => {
    const restored: string[][] = []
    const backups: BackupEntry[] = [
      { kind: 'volume', id: 'old', takenAt: new Date('2026-11-01T00:00:00Z'), region: 'local' },
      { kind: 'dump', id: '/x.dump', takenAt: new Date('2026-12-01T00:00:00Z'), region: 'local' },
      { kind: 'volume', id: 'newest', takenAt: new Date('2026-11-30T00:00:00Z'), region: 'local' },
      // A database snapshot (the AWS adapter lists RDS's) is never taken for a volume, however new
      { kind: 'snapshot', id: 'rds:nexgile-staging-2026-12-02', takenAt: new Date('2026-12-02T00:00:00Z'), region: 'us-east-2' },
    ]
    const { provider } = fakeProvider({ listBackups: async () => backups, restoreVolume: async (s, w) => (restored.push([s, w]), s === 'latest' ? 'newest' : s) })
    const lines: string[] = []
    let t = 0
    const deps: VolumeDeps = { provider: () => provider, print: (l) => lines.push(l), now: () => (t += 2000) }
    expect(await volumeMain(['--env', 'local', '--workspace', 'ws-1', '--snapshot', 'latest'], deps)).toBe(0)
    expect(await volumeMain(['--env', 'local', '--workspace', 'ws-2', '--snapshot', 'old'], deps)).toBe(0)
    expect(restored).toEqual([['latest', 'ws-1'], ['old', 'ws-2']])
    expect(lines.slice(0, 2)).toEqual(['restored the volume snapshot newest for workspace ws-1 in 2 s', 'dr.restore.done kind=volume seconds=2'])
    expect(await volumeMain(['--env', 'local', '--list'], deps)).toBe(0)
    expect(lines.slice(-2)).toEqual(['old  2026-11-01T00:00:00.000Z  local', 'newest  2026-11-30T00:00:00.000Z  local'])
  })

  test('no snapshot to restore, a provider refusal, an environment without a provider', async () => {
    const lines: string[] = []
    const empty = fakeProvider({ restoreVolume: async (_s, w) => { throw new DrError(`no volume snapshot of ${w} to restore`) } })
    const deps: VolumeDeps = { provider: () => empty.provider, print: (l) => lines.push(l), now: () => 0 }
    expect(await volumeMain(['--env', 'local', '--workspace', 'ws-1', '--snapshot', 'latest'], deps)).toBe(1)
    expect(await volumeMain(['--env', 'local', '--list'], deps)).toBe(0)
    expect(await volumeMain(['--env', 'local', '--take', 'infra/.data/runner-1'], deps)).toBe(1)
    expect(lines).toEqual(['error: no volume snapshot of ws-1 to restore', 'no volume snapshots', 'error: --take is not available for local'])
    const none: VolumeDeps = { ...deps, provider: (env) => { throw new DrError(`no DR provider for ${env} yet`) } }
    expect(await volumeMain(['--env', 'staging', '--list'], none)).toBe(1)
    expect(lines.at(-1)).toBe('error: no DR provider for staging yet')
  })

  test('the local adapter end to end: take, list, restore latest, refuse a second restore', async () => {
    const root = mkdtempSync(join(tmpdir(), 'dr-vol-'))
    dirs.push(root)
    const vol = join(root, 'infra', '.data', 'runner-1')
    mkdirSync(join(vol, 'config'), { recursive: true })
    writeFileSync(join(vol, 'config', 'a.json'), '{"a":1}')
    const local = new LocalDrProvider({ adminUrl: 'postgres://n:p@127.0.0.1:5442/nexgile', repoRoot: root, run: async () => ({ code: 0, stderr: '' }), now: () => new Date('2026-12-01T10:00:00Z') })
    const lines: string[] = []
    const deps: VolumeDeps = { provider: () => local, print: (l) => lines.push(l), now: () => 0 }
    expect(await volumeMain(['--env', 'local', '--take', vol], deps)).toBe(0)
    expect(await volumeMain(['--env', 'local', '--workspace', 'ws-9', '--snapshot', 'latest'], deps)).toBe(0)
    expect(readFileSync(join(root, 'infra', '.data', 'dr', 'restored', 'ws-9', 'config', 'a.json'), 'utf8')).toBe('{"a":1}')
    expect(await volumeMain(['--env', 'local', '--workspace', 'ws-9', '--snapshot', 'latest'], deps)).toBe(1)
    expect(lines).toEqual([
      'took the local volume snapshot runner-1-20261201T100000Z',
      'restored the volume snapshot runner-1-20261201T100000Z for workspace ws-9 in 0 s',
      'dr.restore.done kind=volume seconds=0',
      'error: a restored volume of ws-9 already exists; nothing was changed',
    ])
  })

  test('the local adapter restores OPS-11\'s snapshot of the workspace\'s own volume, newest first, never over one that exists', async () => {
    const root = mkdtempSync(join(tmpdir(), 'dr-vol-'))
    dirs.push(root)
    const WS = '01a2609b-fc35-722b-b80e-47f066feaa3d'
    const snap = (id: string, takenAt: string) => ({ id, volumeRef: `nexgile-ws-${WS}`, takenAt, region: 'local', reason: 'stop' })
    const NEW = 'snap-11111111-2222-4333-8444-555555555555'
    const OLD = 'snap-66666666-7777-4888-9999-000000000000'
    const restored: string[] = []
    const existing = new Set<string>()
    let loaded = 0
    const volumes: VolumeRestorer = {
      // newest first, as DockerVolumeSnapshots and the hosted providers list them
      listSnapshots: async (ref) => (ref === `nexgile-ws-${WS}` ? [snap(NEW, '2026-12-10T15:45:10Z'), snap(OLD, '2026-12-10T09:00:00Z')] : []),
      allSnapshots: async () => [snap(NEW, '2026-12-10T15:45:10Z'), snap(OLD, '2026-12-10T09:00:00Z')],
      restoreVolume: async (s, t) => {
        const ref = `nexgile-ws-${t.workspaceId}`
        if (existing.has(ref)) throw new Error('the target workspace already has a volume; a restore never overwrites one')
        existing.add(ref)
        restored.push(`${s.id} -> ${ref}`)
        return { volumeRef: ref }
      },
    }
    const local = new LocalDrProvider({ adminUrl: 'postgres://n:p@127.0.0.1:5442/nexgile', repoRoot: root, run: async () => ({ code: 0, stderr: '' }), volumes: async () => (loaded++, volumes) })
    const lines: string[] = []
    const deps: VolumeDeps = { provider: () => local, print: (l) => lines.push(l), now: () => 0 }
    expect(await volumeMain(['--env', 'local', '--workspace', WS, '--snapshot', 'latest'], deps)).toBe(0)
    expect(await volumeMain(['--env', 'local', '--workspace', WS, '--snapshot', OLD], deps)).toBe(1)
    existing.clear()
    expect(await volumeMain(['--env', 'local', '--workspace', WS, '--snapshot', OLD], deps)).toBe(0)
    expect(await volumeMain(['--env', 'local', '--workspace', WS, '--snapshot', 'snap-00000000-0000-4000-8000-000000000000'], deps)).toBe(1)
    expect(restored).toEqual([`${NEW} -> nexgile-ws-${WS}`, `${OLD} -> nexgile-ws-${WS}`])
    expect(lines).toEqual([
      `restored the volume snapshot ${NEW} for workspace ${WS} in 0 s`,
      'dr.restore.done kind=volume seconds=0',
      `error: restoring ${OLD} as nexgile-ws-${WS} failed: the target workspace already has a volume; a restore never overwrites one`,
      `restored the volume snapshot ${OLD} for workspace ${WS} in 0 s`,
      'dr.restore.done kind=volume seconds=0',
      `error: no snapshot snap-00000000-0000-4000-8000-000000000000 of nexgile-ws-${WS}`,
    ])
    // the list names what `--snapshot` takes, and whose it is
    lines.length = 0
    expect(await volumeMain(['--env', 'local', '--list'], deps)).toBe(0)
    expect(lines).toEqual([`${NEW}  2026-12-10T15:45:10.000Z  local  workspace ${WS}  stop`, `${OLD}  2026-12-10T09:00:00.000Z  local  workspace ${WS}  stop`])
    // A workspace OPS-11 never snapshotted falls back to the folder snapshots, of which there are none here
    lines.length = 0
    expect(await volumeMain(['--env', 'local', '--workspace', 'ws-without', '--snapshot', 'latest'], deps)).toBe(1)
    expect(lines).toEqual(['error: no volume snapshot of ws-without to restore'])
    // A folder snapshot by its own name never loads Docker's
    const before = loaded
    expect(await volumeMain(['--env', 'local', '--workspace', 'ws-x', '--snapshot', 'runner-1-20261201T100000Z'], deps)).toBe(1)
    expect(loaded).toBe(before)
  })
})

describe('restore-object.ts', () => {
  test('arguments: PLT-17\'s key layout, a version id, a postgres URL', () => {
    expect(parseObjectArgs(['--env', 'local', '--bucket', 'objects', '--key', KEY, '--version', 'abc123'])).toEqual({ env: 'local', bucket: 'objects', key: KEY, orgId: ORG, objectId: OBJ, version: 'abc123', database: undefined })
    for (const [argv, message] of [
      [['--bucket', 'objects', '--key', KEY, '--version', 'v'], '--env must be one of'],
      [['--env', 'local', '--key', KEY, '--version', 'v'], '--bucket is required'],
      [['--env', 'local', '--bucket', 'objects', '--version', 'v'], '--key is required'],
      [['--env', 'local', '--bucket', 'objects', '--key', KEY], '--version is required'],
      [['--env', 'local', '--bucket', 'objects', '--key', `orgs/${ORG}/../${OBJ}`, '--version', 'v'], '--key must be orgs/<orgId>/<class>/<objectId>'],
      [['--env', 'local', '--bucket', 'objects', '--key', `${KEY}/x`, '--version', 'v'], '--key must be'],
      [['--env', 'local', '--bucket', 'objects', '--key', KEY, '--version', 'a b'], 'is not an object version id'],
      [['--env', 'local', '--bucket', 'objects', '--key', KEY, '--version', 'v', '--database', `mysql://u:${PASSWORD}@h/x`], 'mysql://h/x is not a postgres:// URL'],
    ] as const) {
      expect(() => parseObjectArgs([...argv])).toThrow(message)
    }
  })

  test('only a ready object is restored: gone, deleting and no objects table mean deleted on request', () => {
    expect(refusal('ready')).toBeUndefined()
    expect(refusal('gone')).toBe('deleted on request; not restored')
    expect(refusal('deleting')).toBe('deleted on request; not restored')
    expect(refusal('no-table')).toStartWith('deleted on request; not restored (the platform database has no objects table yet (PLT-17)')
    for (const s of ['pending', 'verifying', 'rejected']) expect(refusal(s)).toBe(`the object is ${s}, not ready; not restored`)
  })

  test('main: the row is read first; a refusal copies nothing and exits 1', async () => {
    const copied: string[][] = []
    const { provider } = fakeProvider({ restoreObjectVersion: async (b, k, v) => void copied.push([b, k, v]) })
    const lines: string[] = []
    const asked: string[][] = []
    let state = 'ready'
    const deps: ObjectDeps = {
      provider: () => provider,
      localEnv: () => ({ DATABASE_URL: `postgres://nexgile:${PASSWORD}@127.0.0.1:5442/nexgile`, OBJECT_STORAGE_BUCKET: 'nexgile-dev-objects' }),
      objectState: async (url, org, obj) => {
        asked.push([url, org, obj])
        return state
      },
      print: (l) => lines.push(l),
    }
    const argv = ['--env', 'local', '--bucket', 'objects', '--key', KEY, '--version', 'v1']
    expect(await objectMain(argv, deps)).toBe(0)
    expect(copied).toEqual([['nexgile-dev-objects', KEY, 'v1']])
    expect(asked[0]!.slice(1)).toEqual([ORG, OBJ])
    for (const s of ['deleting', 'gone', 'no-table', 'rejected']) {
      state = s
      expect(await objectMain(argv, deps)).toBe(1)
    }
    expect(copied).toHaveLength(1)
    expect(lines.slice(0, 3)).toEqual([`restored version v1 of ${KEY} in nexgile-dev-objects`, 'dr.restore.done kind=object', 'error: deleted on request; not restored'])
    // Another bucket name is used as given; outside the stack a database URL is required
    state = 'ready'
    expect(await objectMain(['--env', 'local', '--bucket', 'other', '--key', KEY, '--version', 'v2'], deps)).toBe(0)
    expect(copied.at(-1)).toEqual(['other', KEY, 'v2'])
    expect(await objectMain(['--env', 'staging', '--bucket', 'objects', '--key', KEY, '--version', 'v2'], { ...deps, localEnv: () => ({}) })).toBe(2)
    expect(lines.join('\n')).not.toContain(PASSWORD)
  })
})

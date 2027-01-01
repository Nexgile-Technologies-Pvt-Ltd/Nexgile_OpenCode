/** The disk of a build, and the workspace that begins with its copy (MCH-3): marker.ts, start.ts, volume.ts `from`. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { claimVolume, VOLUME_IDENTITY_FILE, VOLUME_LEASE_FILE, VolumeClaimError } from '../../volume.ts'
import { ENVIRONMENT_MARKER, readMarker, writeMarker } from '../marker.ts'
import { environmentOf, leaveForCopy, volumeFrom } from '../start.ts'

const BUILD = '0197a000-0000-7000-8000-000000000001'
const BUILDER = '0197a000-0000-7000-8000-00000000000b'
const NEW = '0197a000-0000-7000-8000-00000000000c'
let root: string
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'environment-disk-'))
})
afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

const dirs = (dataDir: string) => ({ dataDir, configDir: join(dataDir, 'config'), homeDir: join(dataDir, 'home'), workspaceRoot: join(dataDir, 'workspace') })
const put = (path: string, text = 'x') => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

let n = 0
/** The disk of a machine that built: with `sealed` false it was killed before the end. */
function built(sealed = true): string {
  const data = join(root, String(n++))
  const d = dirs(data)
  put(join(data, VOLUME_IDENTITY_FILE), JSON.stringify({ formatVersion: 1, workspaceId: BUILDER, createdAt: '2026-12-30T10:00:00Z' }))
  put(join(d.configDir, 'config.json'), '{}')
  put(join(d.configDir, 'credentials.enc'))
  put(join(d.homeDir, '.gitconfig'))
  put(join(d.homeDir, '.nexgile-opencode', 'x'))
  put(join(d.homeDir, '.npm', '_cacache', 'a'))
  put(join(d.homeDir, '.cache', 'uv', 'b'))
  put(join(d.homeDir, '.local', 'bin', 'tool'))
  put(join(d.workspaceRoot, '.ignore'))
  put(join(d.workspaceRoot, 'acme-dev', 'shop', 'node_modules', 'c'))
  put(join(d.workspaceRoot, 'acme-dev', 'other-folder', 'd'))
  put(join(d.workspaceRoot, '.code-index', 'e'))
  if (sealed) {
    writeMarker(data, {
      buildId: BUILD, number: 4, name: 'Shop', sealedAt: '2026-12-30T10:05:00Z',
      repositories: [{ id: 'r1', fullName: 'acme-dev/shop', path: join(d.workspaceRoot, 'acme-dev', 'shop'), branch: 'main', commit: 'a'.repeat(40) }],
      variables: { NODE_ENV: 'development' }, pathBefore: ['~/bin', '/opt/x'], pathAfter: ['~/.local/bin'], ports: [{ port: 3000, label: 'Web' }],
    })
  }
  return data
}
const claim = (dataDir: string, buildId = BUILD, workspaceId = NEW) => claimVolume({ dataDir, configDir: join(dataDir, 'config'), workspaceId, runnerId: 'runner-new', from: volumeFrom({ ...dirs(dataDir), volumeFrom: { buildId, workspaceId: BUILDER } })! })
const identity = (data: string) => (JSON.parse(readFileSync(join(data, VOLUME_IDENTITY_FILE), 'utf8')) as { workspaceId: string }).workspaceId
const kept = (data: string) => {
  const d = dirs(data)
  expect(existsSync(join(d.workspaceRoot, 'acme-dev/shop/node_modules/c'))).toBe(true)
  expect(existsSync(join(d.homeDir, '.npm/_cacache/a'))).toBe(true)
  expect(existsSync(join(d.homeDir, '.cache/uv/b'))).toBe(true)
  expect(existsSync(join(d.homeDir, '.local/bin/tool'))).toBe(true)
  // What belongs to the machine of the build is gone
  expect(readdirSync(d.homeDir).sort()).toEqual(['.cache', '.local', '.npm'])
  expect(readdirSync(d.workspaceRoot)).toEqual(['acme-dev'])
  expect(readdirSync(join(d.workspaceRoot, 'acme-dev'))).toEqual(['shop'])
  expect(existsSync(d.configDir)).toBe(false)
}

describe('a workspace that begins with the disk of a build', () => {
  test('of a machine that stopped in order', async () => {
    const data = built()
    leaveForCopy(dirs(data))
    expect(existsSync(join(data, VOLUME_IDENTITY_FILE))).toBe(false)
    kept(data)
    const c = await claim(data)
    expect(c.firstStart).toBe(true)
    expect(identity(data)).toBe(NEW)
    kept(data)
    c.release()
    // The second start: it is this workspace's now, and nothing is cleared again
    put(join(data, 'config', 'mine'))
    const again = await claim(data)
    expect(again.firstStart).toBe(false)
    expect(existsSync(join(data, 'config', 'mine'))).toBe(true)
    again.release()
  })

  test('of a machine that was killed after the build was sealed', async () => {
    const data = built()
    const c = await claim(data)
    expect(c.firstStart).toBe(true)
    expect(identity(data)).toBe(NEW)
    kept(data)
    c.release()
  })

  test.each([['not finished', false, BUILD], ['of another build', true, '0197a000-0000-7000-8000-000000000009']] as const)('a disk that is %s is emptied, and the workspace begins without it', async (_name, sealed, buildId) => {
    const data = built(sealed)
    const c = await claim(data, buildId)
    expect(c.firstStart).toBe(true)
    expect(readdirSync(data).sort()).toEqual([VOLUME_LEASE_FILE, VOLUME_IDENTITY_FILE].sort())
    expect(environmentOf(dirs(data), { newDisk: true })).toBeNull()
    c.release()
  })

  test('a new empty disk needs nothing', async () => {
    const data = join(root, String(n++))
    mkdirSync(data)
    const c = await claim(data)
    expect(c.firstStart).toBe(true)
    expect(identity(data)).toBe(NEW)
    c.release()
  })

  test('the disk of a third workspace is refused, and stays as it is', async () => {
    const data = built()
    writeFileSync(join(data, VOLUME_IDENTITY_FILE), JSON.stringify({ formatVersion: 1, workspaceId: '0197a000-0000-7000-8000-0000000000ff', createdAt: 'x' }))
    await expect(claim(data)).rejects.toMatchObject({ result: 'other_workspace' })
    expect(existsSync(join(data, 'config', 'config.json'))).toBe(true)
    // And a disk with an engine's folder and no name
    rmSync(join(data, VOLUME_IDENTITY_FILE))
    await expect(claim(data)).rejects.toBeInstanceOf(VolumeClaimError)
    expect(existsSync(join(data, 'config', 'config.json'))).toBe(true)
  })

  test('without the platform saying so the disk of a build is another workspace\'s', async () => {
    const data = built()
    await expect(claimVolume({ dataDir: data, configDir: join(data, 'config'), workspaceId: NEW, runnerId: 'r' })).rejects.toMatchObject({ result: 'other_workspace' })
  })

  test('a start that is cut off at any place is done again', async () => {
    const data = built()
    // Killed in the middle: some of it is gone, the identity is still the builder's
    rmSync(join(data, 'config', 'config.json'))
    rmSync(join(data, 'home', '.gitconfig'))
    const c = await claim(data)
    expect(identity(data)).toBe(NEW)
    kept(data)
    c.release()
  })

  test('folders without the right to write are cleared too', async () => {
    const data = built()
    chmodSync(join(data, 'workspace', 'acme-dev', 'other-folder', 'd'), 0o400)
    const c = await claim(data)
    kept(data)
    c.release()
  })
})

test('the machine of a thread gets what the environment gives to its workspace (MCH-1)', async () => {
  const data = built()
  ;(await claim(data)).release()
  put(join(data, 'config', 'chat.json'), '{}')
  const thread = await claimVolume({ dataDir: data, configDir: join(data, 'config'), workspaceId: '0197a000-0000-7000-8000-0000000000dd', runnerId: 'runner-thread', copyOf: NEW })
  thread.release()
  expect(thread.firstStart).toBe(true)
  expect(existsSync(join(data, 'config'))).toBe(false)
  expect(readMarker(data)?.buildId).toBe(BUILD)
  expect(environmentOf(dirs(data), { newDisk: true })?.variables.NODE_ENV).toBe('development')
})

test('a lease in the copy is that of the machine of the build, which writes another disk', async () => {
  const data = built()
  put(join(data, VOLUME_LEASE_FILE), JSON.stringify({ runnerId: 'runner-of-the-build', heartbeatAt: new Date().toISOString() }))
  const started = performance.now()
  ;(await claim(data)).release()
  expect(performance.now() - started).toBeLessThan(2_000)
  expect(readdirSync(data).filter((name) => name.startsWith('.nexgile')).sort()).toEqual([ENVIRONMENT_MARKER, VOLUME_IDENTITY_FILE])
})

describe('what the description gives to the commands of the workspace', () => {
  test('its variables, its folders with the home folder of this machine, and the checkouts that follow once', () => {
    const data = built()
    const d = dirs(data)
    const e = environmentOf(d, { newDisk: true })!
    expect(e.variables).toEqual({ NODE_ENV: 'development', NEXGILE_ENV_PATH_BEFORE: [join(d.homeDir, 'bin'), '/opt/x'].join(delimiter), NEXGILE_ENV_PATH_AFTER: join(d.homeDir, '.local', 'bin') })
    const path = join(d.workspaceRoot, 'acme-dev', 'shop')
    expect(e.prepared.commitOf(path)).toBe('a'.repeat(40))
    expect(e.prepared.commitOf(join(d.workspaceRoot, 'acme-dev', 'web'))).toBeNull()
    e.prepared.done(path, 'b'.repeat(40))
    expect(e.prepared.commitOf(path)).toBeNull()
    // Also at the next start
    expect(environmentOf(d, { newDisk: false })!.prepared.commitOf(path)).toBeNull()
    expect(readMarker(data)!.variables).toEqual({ NODE_ENV: 'development' })
  })

  test.each([['nothing', undefined], ['no JSON', '{'], ['another format', '{"formatVersion":2}'], ['a list', '[]'], ['no build', '{"formatVersion":1,"number":1,"repositories":[]}']])('%s is no environment', (_name, text) => {
    const data = join(root, String(n++))
    mkdirSync(data)
    if (text !== undefined) writeFileSync(join(data, ENVIRONMENT_MARKER), text)
    expect(readMarker(data)).toBeNull()
    expect(environmentOf(dirs(data), { newDisk: true })).toBeNull()
  })

  test('what somebody else wrote into it counts only where it has the right form', () => {
    const data = join(root, String(n++))
    put(join(data, ENVIRONMENT_MARKER), JSON.stringify({ formatVersion: 1, buildId: BUILD, number: 1, repositories: [{ id: 1 }, null], variables: { A: 1, B: 'b' }, pathBefore: 'x', ports: [{ port: 'y' }], followed: [2, 'p'] }))
    expect(readMarker(data)).toMatchObject({ repositories: [], variables: { B: 'b' }, pathBefore: [], pathAfter: [], ports: [], followed: ['p'] })
  })
})

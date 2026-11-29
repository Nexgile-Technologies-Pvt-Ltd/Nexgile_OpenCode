/**
 * scripts/scan-volume.ts (RUN-04 step 8): the secret rules and the literal values on every file but the
 * encrypted store, files over the limit listed, never the matched text printed, exit 1 on a hit; package
 * folders searched for the literal values only.
 */
import { describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { formatHit, inPackageFolder, scanVolume } from '../../scripts/scan-volume.ts'

const SCRIPT = join(import.meta.dir, '..', '..', 'scripts', 'scan-volume.ts')
// Key shapes built from parts, so the repository holds none
const ANTHROPIC = ['sk', 'ant', 'api03', 'Q'.repeat(30)].join('-')
const AWS = ['AKIA', 'ABCDEFGHIJKLMNOP'].join('')
const LITERAL = 'run04-literal-value-5678'
const PEM_HEADER = ['-----BEGIN', 'OPENSSH', 'PRIVATE', 'KEY-----'].join(' ')

function volume(): string {
  const dir = mkdtempSync(join(tmpdir(), 'scan-volume-'))
  mkdirSync(join(dir, 'config', 'workspaces', 'w'), { recursive: true })
  mkdirSync(join(dir, 'home'), { recursive: true })
  writeFileSync(join(dir, 'config', 'credentials.enc'), `encrypted ${ANTHROPIC} ${LITERAL}`)
  writeFileSync(join(dir, 'config', 'config.json'), '{"ok": true}\n')
  writeFileSync(join(dir, 'home', '.env'), `A=1\nANTHROPIC_API_KEY=${ANTHROPIC}\n`)
  // A binary file (an SQLite page) that holds a key as written
  writeFileSync(join(dir, 'config', 'workspaces', 'w', 'db.sqlite'), Buffer.concat([Buffer.from([0, 1, 2, 0]), Buffer.from(`x ${AWS} y ${LITERAL}`)]))
  return dir
}

const run = (args: string[]) => {
  const proc = Bun.spawnSync([process.execPath, 'run', SCRIPT, ...args], { stdout: 'pipe', stderr: 'pipe' })
  return { code: proc.exitCode, out: proc.stdout.toString(), err: proc.stderr.toString() }
}

describe('scan-volume', () => {
  it('finds the rules and the literal values in every file but credentials.enc, text and binary', () => {
    const dir = volume()
    const scan = scanVolume(dir, [LITERAL])
    expect(scan.hits.map(formatHit).sort()).toEqual([
      'config/workspaces/w/db.sqlite: secret.aws-access-key (binary)',
      'config/workspaces/w/db.sqlite: value 1 (binary)',
      'home/.env: secret.api-token (line 2)',
      'home/.env: secret.sk-key (line 2)',
    ])
    expect(scan.skipped).toEqual(['config/credentials.enc'])
    expect(scan.files).toBe(3)
  })

  it('lists files over the limit without reading them, and does not follow links', () => {
    const dir = volume()
    writeFileSync(join(dir, 'home', 'big.log'), `${'x'.repeat(2048)}${ANTHROPIC}`)
    symlinkSync('/etc', join(dir, 'home', 'etc-link'))
    const scan = scanVolume(dir, [], { maxBytes: 1024 })
    expect(scan.tooLarge).toEqual([{ path: 'home/big.log', bytes: 2048 + ANTHROPIC.length }])
    expect(scan.hits.some(h => h.path.startsWith('home/etc-link'))).toBe(false)
  })

  it('searches package folders (the uv cache, node_modules, site-packages) for the literal values only, unless --all-rules', () => {
    const dir = mkdtempSync(join(tmpdir(), 'scan-volume-pkg-'))
    // As the image's uv cache seed holds cryptography's ssh.py, which names a private key header
    const cache = join(dir, 'home', '.cache', 'uv', 'archive-v0', 'x', 'cryptography')
    mkdirSync(cache, { recursive: true })
    writeFileSync(join(cache, 'ssh.py'), `_SK_START = b"${PEM_HEADER}"\n`)
    const modules = join(dir, 'workspace', 'repo', 'node_modules', 'pkg')
    mkdirSync(modules, { recursive: true })
    writeFileSync(join(modules, 'fixture.js'), `const key = '${AWS}' // ${LITERAL}\n`)
    // Not a package folder: a folder whose name only starts like one
    mkdirSync(join(dir, 'home', '.cache', 'uvx'), { recursive: true })
    writeFileSync(join(dir, 'home', '.cache', 'uvx', 'notes.txt'), `${AWS}\n`)
    const scan = scanVolume(dir, [LITERAL])
    expect(scan.hits.map(formatHit).sort()).toEqual([
      'home/.cache/uvx/notes.txt: secret.aws-access-key (line 1)',
      'workspace/repo/node_modules/pkg/fixture.js: value 1',
    ])
    expect(scan.valuesOnly).toBe(2)
    const all = scanVolume(dir, [LITERAL], { allRules: true })
    expect(all.valuesOnly).toBe(0)
    expect(all.hits.map(formatHit).sort()).toEqual([
      'home/.cache/uv/archive-v0/x/cryptography/ssh.py: secret.private-key (line 1)',
      'home/.cache/uvx/notes.txt: secret.aws-access-key (line 1)',
      'workspace/repo/node_modules/pkg/fixture.js: secret.aws-access-key (line 1)',
      'workspace/repo/node_modules/pkg/fixture.js: value 1',
    ])
    expect(inPackageFolder('a/lib/python3.12/site-packages/pandas/tests/io/test_sql.py')).toBe(true)
    expect(inPackageFolder('home/.bun/install/cache/x/index.js')).toBe(true)
    expect(inPackageFolder('home/.bun/bin/x')).toBe(false)
    expect(inPackageFolder('node_modules')).toBe(false)
    const cli = run([dir, '--value', LITERAL])
    expect(cli.code).toBe(1)
    expect(cli.err).toContain('2 files in package folders searched for the literal values only')
    expect(run([dir, '--all-rules']).out).toContain('ssh.py: secret.private-key (line 1)')
  })

  it('the command prints path and rule, never the value, and exits 1 on a hit, 0 on a clean folder, 2 on a usage error', () => {
    const dir = volume()
    const hit = run([dir, '--value', LITERAL])
    expect(hit.code).toBe(1)
    expect(hit.out).toContain('home/.env: secret.api-token (line 2)')
    expect(hit.out + hit.err).not.toContain(ANTHROPIC)
    expect(hit.out + hit.err).not.toContain(LITERAL)
    expect(hit.err).toContain('skipped (encrypted store): config/credentials.enc')
    const clean = mkdtempSync(join(tmpdir(), 'scan-volume-clean-'))
    writeFileSync(join(clean, 'notes.txt'), 'nothing here\n')
    expect(run([clean, '--value', LITERAL])).toMatchObject({ code: 0 })
    expect(run([]).code).toBe(2)
    expect(run([join(clean, 'missing')]).code).toBe(2)
    expect(run([clean, '--value']).code).toBe(2)
  })
})

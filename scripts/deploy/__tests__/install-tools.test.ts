/**
 * install-tools.sh: cosign and oras come from their Go modules at exact versions, and never with the checksum
 * database turned off. (Installing them is checked by the deploy jobs themselves; this test builds nothing.)
 */
import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const SCRIPT = join(resolve(import.meta.dir, '..'), 'install-tools.sh')
const text = readFileSync(SCRIPT, 'utf8')

describe('install-tools.sh', () => {
  test('pins cosign v3 and oras to exact versions of their Go modules', () => {
    expect(text).toMatch(/^COSIGN_MODULE="github\.com\/sigstore\/cosign\/v3\/cmd\/cosign"$/m)
    expect(text).toMatch(/^COSIGN_VERSION="v3\.\d+\.\d+"$/m)
    expect(text).toMatch(/^ORAS_MODULE="oras\.land\/oras\/cmd\/oras"$/m)
    expect(text).toMatch(/^ORAS_VERSION="v1\.\d+\.\d+"$/m)
    expect(text).not.toContain('@latest')
  })

  test('refuses to install with the checksum database off or bypassed', () => {
    const work = mkdtempSync(join(tmpdir(), 'install-tools-'))
    try {
      const bin = join(work, 'bin')
      for (const env of [{ GOSUMDB: 'off' }, { GONOSUMDB: '*' }, { GOINSECURE: '*' }, { GOFLAGS: '-insecure' }]) {
        const run = spawnSync('bash', [SCRIPT, bin], { env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env }, encoding: 'utf8' })
        expect(run.status).toBe(1)
        expect(run.stderr).toContain('the checksum database must check the modules')
      }
      // Refused before anything is made
      expect(existsSync(bin)).toBe(false)
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  })
})

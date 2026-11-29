/**
 * scripts/security/install-tool.sh (OPS-05 step 2): a scanner is installed only at its pinned version and
 * only when the download matches the recorded SHA-256 and the release's checksum file. Every case runs the
 * real script against a local server that serves a fake release (a shell script that prints a version), so
 * no real tool is downloaded or run.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createHash } from 'crypto'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'

const SCRIPT = resolve(import.meta.dir, '..', 'install-tool.sh')
const isWindows = process.platform === 'win32'

const sha256 = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex')

let dir = ''
let server: ReturnType<typeof Bun.serve> | undefined
const files = new Map<string, Uint8Array>()

/** A tar.gz that holds `name`, a shell script printing `output`. */
function fakeTarball(name: string, output: string): Uint8Array {
  const src = mkdtempSync(join(dir, 'src-'))
  writeFileSync(join(src, name), `#!/bin/sh\necho "${output}"\n`)
  chmodSync(join(src, name), 0o755)
  const out = join(dir, `${name}-${Math.random().toString(16).slice(2)}.tar.gz`)
  const result = Bun.spawnSync(['tar', '-czf', out, '-C', src, name])
  if (result.exitCode !== 0) throw new Error(`tar failed: ${result.stderr.toString()}`)
  return readFileSync(out)
}

/** Serves a gitleaks or trivy release with the given asset and checksum file. */
function publish(repo: string, version: string, entries: Record<string, Uint8Array | string>): void {
  for (const [name, data] of Object.entries(entries)) {
    files.set(`/${repo}/releases/download/v${version}/${name}`, typeof data === 'string' ? new TextEncoder().encode(data) : data)
  }
}

/** Runs the script without blocking: the fake release server answers from this same process. */
async function run(tool: string, env: Record<string, string>, binDir = mkdtempSync(join(dir, 'bin-'))) {
  const proc = Bun.spawn(['bash', SCRIPT, tool, binDir], {
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: dir, SECURITY_TOOLS_BASE_URL: `http://127.0.0.1:${server!.port}`, ...env },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  return { code, out: stdout + stderr, binDir }
}

const GITLEAKS = '8.30.1'
let gitleaksAsset: Uint8Array
let gitleaksSha = ''

describe.skipIf(isWindows)('install-tool.sh', () => {
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'install-tool-'))
    server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch(request) {
        const body = files.get(new URL(request.url).pathname)
        return body ? new Response(body) : new Response('Not Found', { status: 404 })
      },
    })

    gitleaksAsset = fakeTarball('gitleaks', GITLEAKS)
    gitleaksSha = sha256(gitleaksAsset)
    publish('gitleaks/gitleaks', GITLEAKS, {
      [`gitleaks_${GITLEAKS}_linux_x64.tar.gz`]: gitleaksAsset,
      [`gitleaks_${GITLEAKS}_checksums.txt`]: `${sha256('other')}  gitleaks_${GITLEAKS}_darwin_arm64.tar.gz\n${gitleaksSha}  gitleaks_${GITLEAKS}_linux_x64.tar.gz\n`,
    })
  })

  afterAll(() => {
    server?.stop(true)
    if (dir) rmSync(dir, { recursive: true, force: true })
  })

  it('installs the pinned version when the download matches the recorded SHA-256 and the checksum file', async () => {
    const { code, out, binDir } = await run('gitleaks', { GITLEAKS_VERSION: GITLEAKS, GITLEAKS_SHA256: gitleaksSha })
    expect(out).toContain(`Installed gitleaks ${GITLEAKS}`)
    expect(code).toBe(0)
    const installed = Bun.spawnSync([join(binDir, 'gitleaks'), 'version'])
    expect(installed.stdout.toString().trim()).toBe(GITLEAKS)
  })

  it('fails when the version does not exist (the release download gives 404)', async () => {
    const { code, out } = await run('gitleaks', { GITLEAKS_VERSION: '8.99.0', GITLEAKS_SHA256: gitleaksSha })
    expect(code).not.toBe(0)
    expect(out).toContain('cannot download')
    expect(out).toContain('does version 8.99.0 exist?')
  })

  it('fails on a checksum mismatch: the downloaded asset is not the one security.yml records', async () => {
    const version = '8.30.2'
    const tampered = fakeTarball('gitleaks', `${version} (rebuilt by someone else)`)
    publish('gitleaks/gitleaks', version, {
      [`gitleaks_${version}_linux_x64.tar.gz`]: tampered,
      // The checksum file and security.yml agree, but the asset served is another one.
      [`gitleaks_${version}_checksums.txt`]: `${gitleaksSha}  gitleaks_${version}_linux_x64.tar.gz\n`,
    })
    const { code, out, binDir } = await run('gitleaks', { GITLEAKS_VERSION: version, GITLEAKS_SHA256: gitleaksSha })
    expect(code).not.toBe(0)
    expect(out).toContain(`checksum mismatch for gitleaks_${version}_linux_x64.tar.gz`)
    expect(existsSync(join(binDir, 'gitleaks'))).toBe(false)
  })

  it('fails when the recorded SHA-256 and the release checksum file differ', async () => {
    const recorded = sha256('a different build')
    const { code, out } = await run('gitleaks', { GITLEAKS_VERSION: GITLEAKS, GITLEAKS_SHA256: recorded })
    expect(code).not.toBe(0)
    expect(out).toContain(`lists ${gitleaksSha}`)
    expect(out).toContain(`security.yml records ${recorded}`)
  })

  it('fails when the checksum file has no line for the asset, or the file is missing', async () => {
    const version = '8.30.3'
    publish('gitleaks/gitleaks', version, {
      [`gitleaks_${version}_linux_x64.tar.gz`]: gitleaksAsset,
      [`gitleaks_${version}_checksums.txt`]: `${gitleaksSha}  gitleaks_${version}_linux_arm64.tar.gz\n`,
    })
    const noLine = await run('gitleaks', { GITLEAKS_VERSION: version, GITLEAKS_SHA256: gitleaksSha })
    expect(noLine.code).not.toBe(0)
    expect(noLine.out).toContain('has 0 lines for')

    const missing = '8.30.4'
    publish('gitleaks/gitleaks', missing, { [`gitleaks_${missing}_linux_x64.tar.gz`]: gitleaksAsset })
    const noFile = await run('gitleaks', { GITLEAKS_VERSION: missing, GITLEAKS_SHA256: gitleaksSha })
    expect(noFile.code).not.toBe(0)
    expect(noFile.out).toContain('cannot download the checksum file')
  })

  it('fails when the installed program reports another version', async () => {
    const version = '8.30.5'
    const wrong = fakeTarball('gitleaks', '8.29.0')
    publish('gitleaks/gitleaks', version, {
      [`gitleaks_${version}_linux_x64.tar.gz`]: wrong,
      [`gitleaks_${version}_checksums.txt`]: `${sha256(wrong)}  gitleaks_${version}_linux_x64.tar.gz\n`,
    })
    const { code, out } = await run('gitleaks', { GITLEAKS_VERSION: version, GITLEAKS_SHA256: sha256(wrong) })
    expect(code).not.toBe(0)
    expect(out).toContain(`reports '8.29.0', not version ${version}`)
  })

  it('fails when the archive does not hold the program', async () => {
    const version = '8.30.6'
    const other = fakeTarball('something-else', version)
    publish('gitleaks/gitleaks', version, {
      [`gitleaks_${version}_linux_x64.tar.gz`]: other,
      [`gitleaks_${version}_checksums.txt`]: `${sha256(other)}  gitleaks_${version}_linux_x64.tar.gz\n`,
    })
    const { code, out } = await run('gitleaks', { GITLEAKS_VERSION: version, GITLEAKS_SHA256: sha256(other) })
    expect(code).not.toBe(0)
    expect(out).toContain('has no gitleaks')
  })

  it('installs a raw binary release (osv-scanner) and reads OSV_SCANNER_* variables', async () => {
    const version = '2.7.1'
    const binary = new TextEncoder().encode(`#!/bin/sh\necho "osv-scanner version: ${version}"\n`)
    publish('google/osv-scanner', version, {
      'osv-scanner_linux_amd64': binary,
      'osv-scanner_SHA256SUMS': `${sha256(binary)} *osv-scanner_linux_amd64\n${sha256('x')} *osv-scanner_darwin_arm64\n`,
    })
    const { code, out, binDir } = await run('osv-scanner', { OSV_SCANNER_VERSION: version, OSV_SCANNER_SHA256: sha256(binary) })
    expect(out).toContain(`Installed osv-scanner ${version}`)
    expect(code).toBe(0)
    expect(existsSync(join(binDir, 'osv-scanner'))).toBe(true)
  })

  it('refuses a missing or malformed version or SHA-256, an unknown tool and a non-local test server', async () => {
    expect((await run('trivy', { TRIVY_SHA256: gitleaksSha })).out).toContain('TRIVY_VERSION must be a version')
    expect((await run('trivy', { TRIVY_VERSION: 'latest', TRIVY_SHA256: gitleaksSha })).out).toContain('TRIVY_VERSION must be a version')
    expect((await run('trivy', { TRIVY_VERSION: '0.76.2', TRIVY_SHA256: 'abc' })).out).toContain('TRIVY_SHA256 must be the 64-character SHA-256')
    const unknown = await run('semgrep', {})
    expect(unknown.code).toBe(64)
    expect(unknown.out).toContain('usage:')
    const remote = await run('gitleaks', { GITLEAKS_VERSION: GITLEAKS, GITLEAKS_SHA256: gitleaksSha, SECURITY_TOOLS_BASE_URL: 'http://example.com' })
    expect(remote.code).not.toBe(0)
    expect(remote.out).toContain('may only name http://127.0.0.1')
  })
})

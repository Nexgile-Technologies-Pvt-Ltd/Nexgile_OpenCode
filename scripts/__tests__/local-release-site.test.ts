/**
 * scripts/release/local-release-site.ts: the stack's release site from SeaweedFS's release binary (DSK-05, DSK-16).
 * The pure parts here; NEXGILE_TEST_LOCAL_RELEASE_SITE=1 also starts the real server on Linux x64 (it downloads
 * 49 MB once into the folder given by NEXGILE_TEST_LOCAL_RELEASE_SITE_DIR, or a temporary one).
 */
import { describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { main, SEAWEEDFS_VERSION, siteEnv, start, stop, weedArchiveFor, weedArgs, WEED_ARCHIVES } from '../release/local-release-site'

const REPO = join(import.meta.dir, '..', '..')

describe('the SeaweedFS build it runs', () => {
  it('is the version of the stack s3 service', () => {
    const compose = readFileSync(join(REPO, 'infra', 'compose.yaml'), 'utf8')
    expect(compose).toContain(`image: chrislusf/seaweedfs:${SEAWEEDFS_VERSION}@sha256:`)
  })

  it('is pinned by SHA-256 for Windows (x64, and Arm through emulation) and Linux x64', () => {
    expect(weedArchiveFor('win32', 'x64')).toEqual({ archive: 'windows_amd64.zip', binary: 'weed.exe', sha256: WEED_ARCHIVES['win32-x64']!.sha256, url: `https://github.com/seaweedfs/seaweedfs/releases/download/${SEAWEEDFS_VERSION}/windows_amd64.zip` })
    expect(weedArchiveFor('win32', 'arm64').archive).toBe('windows_amd64.zip')
    expect(weedArchiveFor('linux', 'x64').binary).toBe('weed')
    for (const entry of Object.values(WEED_ARCHIVES)) expect(entry.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(() => weedArchiveFor('darwin', 'arm64')).toThrow(/No pinned SeaweedFS 4.55 build for darwin-arm64/)
  })

  it("starts weed mini as the stack's s3 service does, on this machine only", () => {
    expect(weedArgs('/d', 9600, '/d/s3.json')).toEqual(['mini', `-dir=${join('/d', 'store')}`, '-s3.port=9600', '-s3.config=/d/s3.json', '-ip=127.0.0.1', '-ip.bind=127.0.0.1', '-master.telemetry=false'])
  })
})

describe('the settings it gives publish.ts and rollout.ts', () => {
  it("are the stack's release bucket and development key", () => {
    expect(siteEnv(9600)).toEqual({
      NEXGILE_RELEASES_S3_ENDPOINT: 'http://127.0.0.1:9600',
      NEXGILE_RELEASES_S3_BUCKET: 'nexgile-dev-releases',
      NEXGILE_RELEASES_S3_ACCESS_KEY_ID: 'nexgile',
      NEXGILE_RELEASES_S3_SECRET_ACCESS_KEY: 'nexgile-dev-s3',
      NEXGILE_SITE_URL: 'http://127.0.0.1:9600/nexgile-dev-releases',
    })
    const s3 = JSON.parse(readFileSync(join(REPO, 'infra', 'dev', 's3', 's3.json'), 'utf8')) as { identities: Array<{ name: string; credentials?: Array<{ accessKey: string; secretKey: string }>; actions: string[] }> }
    expect(s3.identities.find(i => i.name === 'nexgile')!.credentials).toEqual([{ accessKey: 'nexgile', secretKey: 'nexgile-dev-s3' }])
    expect(s3.identities.find(i => i.name === 'anonymous')!.actions).toEqual(['Read:nexgile-dev-releases'])
  })

  it('refuses without a folder or with a bad port', async () => {
    const errors: string[] = []
    const original = console.error
    console.error = (line: string) => errors.push(line)
    try {
      expect(await main(['start'], () => {})).toBe(1)
      expect(await main(['start', '--data', '/tmp/x', '--port', 'abc'], () => {})).toBe(1)
    } finally {
      console.error = original
    }
    expect(errors[0]).toMatch(/^Usage: /)
    expect(errors[1]).toBe('Not a port: abc')
  })
})

describe.skipIf(process.env.NEXGILE_TEST_LOCAL_RELEASE_SITE !== '1' || process.platform !== 'linux' || process.arch !== 'x64')('the real server', () => {
  it('serves the release bucket to anyone and takes writes with the key only', async () => {
    const data = process.env.NEXGILE_TEST_LOCAL_RELEASE_SITE_DIR || mkdtempSync(join(tmpdir(), 'local-release-site-'))
    const log: string[] = []
    try {
      const env = await start(data, 9611, line => log.push(line))
      expect(log.join('\n')).toContain('nexgile-dev-releases: ')
      expect((await fetch(`${env.NEXGILE_SITE_URL}/releases/latest/latest.yml`)).status).toBe(404)
      expect((await fetch(`${env.NEXGILE_SITE_URL}?list-type=2`)).status).toBe(403)
    } finally {
      stop(data, () => {})
      if (!process.env.NEXGILE_TEST_LOCAL_RELEASE_SITE_DIR) rmSync(data, { recursive: true, force: true })
    }
  }, 180_000)
})

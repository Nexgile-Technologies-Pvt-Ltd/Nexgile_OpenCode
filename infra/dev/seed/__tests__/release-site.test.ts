/**
 * DSK-04: the `release-site` seed, the stand-in for code.nexgile.com on the stack's S3-compatible server. The settings,
 * and the seed's checks of what a request without a key may do, against a recording stand-in for the S3 client and a
 * fake fetch (the real server is covered by scripts/cloud-dev/__tests__/stack.integration.test.ts): reads of its files
 * are open, listing and writing are not, and any other answer fails the seed with what to change.
 */
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'fs'
import { join } from 'path'
import type { S3Client } from '@aws-sdk/client-s3'
import { applyReleaseSite, CHECK_KEY, DEFAULT_RELEASES_BUCKET, releaseSite, releaseSiteSettings } from '../release-site.ts'

const SETTINGS = releaseSiteSettings({ OBJECT_STORAGE_ENDPOINT: 'http://127.0.0.1:9500' })

function standIn(existing: string[] = []) {
  const calls: Array<{ name: string; input: Record<string, unknown> }> = []
  const buckets = new Set(existing)
  const client = {
    async send(command: { constructor: { name: string }; input: Record<string, unknown> }) {
      const name = command.constructor.name.replace(/Command$/, '')
      calls.push({ name, input: command.input })
      const bucket = String(command.input.Bucket)
      if (name === 'HeadBucket' && !buckets.has(bucket)) throw Object.assign(new Error('not found'), { name: 'NotFound', $metadata: { httpStatusCode: 404 } })
      if (name === 'CreateBucket') buckets.add(bucket)
      return {}
    },
  }
  return { client: client as unknown as S3Client, calls, buckets }
}

/** A fake server answering what s3.json's `anonymous` identity allows, changed by `answers`. */
function server(answers: Partial<Record<'read' | 'list' | 'write', number>> = {}) {
  const asked: string[] = []
  const fetchImpl = async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    asked.push(`${method} ${url}`)
    const status = method === 'PUT' ? (answers.write ?? 403) : url.includes('?list-type=2') ? (answers.list ?? 403) : (answers.read ?? 404)
    return new Response(null, { status })
  }
  return { fetchImpl, asked }
}

describe('release site settings', () => {
  it('is the bucket nexgile-dev-releases on the stack\'s S3 endpoint, path-style, unless the stack says otherwise', () => {
    expect(SETTINGS).toEqual({ endpoint: 'http://127.0.0.1:9500', bucket: 'nexgile-dev-releases', siteUrl: 'http://127.0.0.1:9500/nexgile-dev-releases' })
    expect(releaseSiteSettings({})).toEqual(SETTINGS)
    expect(releaseSiteSettings({ NEXGILE_DEV_S3_PORT: '9600', NEXGILE_DEV_RELEASES_BUCKET: 'other-releases' }).siteUrl).toBe('http://127.0.0.1:9600/other-releases')
    expect(releaseSiteSettings({ OBJECT_STORAGE_ENDPOINT: 'http://127.0.0.1:9500/' }).siteUrl).toBe('http://127.0.0.1:9500/nexgile-dev-releases')
  })

  it('the stack\'s s3.json lets a request without a key read that bucket only', () => {
    const config = JSON.parse(readFileSync(join(import.meta.dir, '../../s3/s3.json'), 'utf8')) as { identities: Array<{ name: string; actions: string[]; credentials?: unknown[] }> }
    const anonymous = config.identities.find(i => i.name === 'anonymous')
    expect(anonymous).toEqual({ name: 'anonymous', actions: [`Read:${DEFAULT_RELEASES_BUCKET}`] })
  })
})

describe('applying it', () => {
  it('creates the bucket and checks that files are readable, while listing and writing are refused', async () => {
    const { client, buckets } = standIn()
    const { fetchImpl, asked } = server()
    const lines: string[] = []
    expect(await applyReleaseSite(client, SETTINGS, l => lines.push(l), fetchImpl)).toEqual({ created: true })
    expect([...buckets]).toEqual(['nexgile-dev-releases'])
    expect(asked).toEqual([
      `GET http://127.0.0.1:9500/nexgile-dev-releases/${CHECK_KEY}`,
      'GET http://127.0.0.1:9500/nexgile-dev-releases?list-type=2',
      `PUT http://127.0.0.1:9500/nexgile-dev-releases/${CHECK_KEY}`,
    ])
    expect(lines).toEqual(['nexgile-dev-releases: created, the stand-in for code.nexgile.com at http://127.0.0.1:9500/nexgile-dev-releases: anyone reads its files, listing and writing need the stack\'s key'])
  })

  it('keeps a bucket that exists, with what was published to it', async () => {
    const { client, calls } = standIn(['nexgile-dev-releases'])
    expect(await applyReleaseSite(client, SETTINGS, () => {}, server().fetchImpl)).toEqual({ created: false })
    expect(calls.map(c => c.name)).toEqual(['HeadBucket'])
  })

  it('fails, naming the s3.json line, when a request without a key may not read the files', async () => {
    await expect(applyReleaseSite(standIn().client, SETTINGS, () => {}, server({ read: 403 }).fetchImpl))
      .rejects.toThrow('infra/dev/s3/s3.json must give the identity "anonymous" the action "Read:nexgile-dev-releases" (restart the s3 service after changing it)')
    await expect(applyReleaseSite(standIn().client, SETTINGS, () => {}, server({ read: 500 }).fetchImpl)).rejects.toThrow('got HTTP 500, expected 404')
  })

  it('fails when anyone may list the bucket', async () => {
    await expect(applyReleaseSite(standIn().client, SETTINGS, () => {}, server({ list: 200 }).fetchImpl)).rejects.toThrow('listing nexgile-dev-releases without a key got HTTP 200, expected 403')
  })

  it('fails when anyone may write to it, and removes what the check wrote', async () => {
    const { client, calls } = standIn()
    await expect(applyReleaseSite(client, SETTINGS, () => {}, server({ write: 200 }).fetchImpl)).rejects.toThrow('writing to nexgile-dev-releases without a key got HTTP 200, expected 403')
    expect(calls.filter(c => c.name === 'DeleteObject').map(c => c.input)).toEqual([{ Bucket: 'nexgile-dev-releases', Key: CHECK_KEY }])
  })

  it('fails when the server does not answer', async () => {
    const down = async () => { throw new Error('ECONNREFUSED') }
    await expect(applyReleaseSite(standIn().client, SETTINGS, () => {}, down)).rejects.toThrow('cannot reach http://127.0.0.1:9500 to check anonymous reads')
  })

  it('runs before the host services, needs only the s3 container, and runs again when the bucket is gone', () => {
    expect(releaseSite).toMatchObject({ name: 'release-site', phase: 'backing' })
    expect(releaseSite.services ?? []).toEqual([])
    expect(typeof releaseSite.present).toBe('function')
  })
})

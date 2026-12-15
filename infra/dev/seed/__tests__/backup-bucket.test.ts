/**
 * OPS-06 (#496): the `backup-bucket` seed, the local stand-in for the backup account's bucket, against a recording
 * stand-in for the S3 client and a fake fetch. The real server is checked by the drill in docs/cloud/backups.md
 * ("The daily dump"): SeaweedFS refuses a delete of a locked version, and backup-writer may not read or list.
 */
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'fs'
import { join } from 'path'
import type { S3Client } from '@aws-sdk/client-s3'
import { applyBackupBucket, BACKUP_WRITER, backupBucket, backupBucketSettings, DEFAULT_BACKUP_BUCKET, LOCAL_RETENTION_DAYS } from '../backup-bucket.ts'

const SETTINGS = backupBucketSettings({ OBJECT_STORAGE_ENDPOINT: 'http://127.0.0.1:9500/' })

function standIn(options: { existing?: boolean; locked?: boolean; retention?: { Mode: string; Days: number } } = {}) {
  const calls: Array<{ name: string; input: Record<string, unknown> }> = []
  let exists = options.existing ?? false
  let locked = options.locked ?? false
  let retention = options.retention
  const client = {
    async send(command: { constructor: { name: string }; input: Record<string, unknown> }) {
      const name = command.constructor.name.replace(/Command$/, '')
      calls.push({ name, input: command.input })
      if (name === 'HeadBucket' && !exists) throw Object.assign(new Error('not found'), { name: 'NotFound', $metadata: { httpStatusCode: 404 } })
      if (name === 'CreateBucket') {
        exists = true
        locked = command.input.ObjectLockEnabledForBucket === true
      }
      if (name === 'GetObjectLockConfiguration') {
        if (!locked) throw Object.assign(new Error('no lock'), { name: 'ObjectLockConfigurationNotFoundError', $metadata: { httpStatusCode: 404 } })
        return { ObjectLockConfiguration: { ObjectLockEnabled: 'Enabled', ...(retention ? { Rule: { DefaultRetention: retention } } : {}) } }
      }
      if (name === 'PutObjectLockConfiguration') retention = (command.input.ObjectLockConfiguration as { Rule: { DefaultRetention: { Mode: string; Days: number } } }).Rule.DefaultRetention
      if (name === 'GetBucketVersioning') return { Status: locked ? 'Enabled' : undefined }
      return {}
    },
  }
  return { client: client as unknown as S3Client, calls }
}

const closed = async () => new Response(null, { status: 403 })

describe('backup bucket settings', () => {
  it('is nexgile-dev-backups on the stack\'s endpoint unless the stack says otherwise', () => {
    expect(SETTINGS).toEqual({ endpoint: 'http://127.0.0.1:9500', bucket: DEFAULT_BACKUP_BUCKET })
    expect(backupBucketSettings({ NEXGILE_DEV_BACKUP_BUCKET: 'other' }).bucket).toBe('other')
  })

  it("s3.json's backup-writer may only write to that bucket, and anonymous gets nothing of it", () => {
    const config = JSON.parse(readFileSync(join(import.meta.dir, '../../s3/s3.json'), 'utf8')) as { identities: Array<{ name: string; actions: string[]; credentials?: Array<{ accessKey: string; secretKey: string }> }> }
    const writer = config.identities.find((i) => i.name === 'backup-writer')
    expect(writer).toEqual({ name: 'backup-writer', credentials: [{ accessKey: BACKUP_WRITER.accessKeyId, secretKey: BACKUP_WRITER.secretAccessKey }], actions: [`Write:${DEFAULT_BACKUP_BUCKET}`] })
    expect(config.identities.find((i) => i.name === 'anonymous')!.actions.some((a) => a.includes(DEFAULT_BACKUP_BUCKET))).toBe(false)
  })

  it('runs before the host services and needs only the s3 container', () => {
    expect(backupBucket).toMatchObject({ name: 'backup-bucket', phase: 'backing' })
    expect(backupBucket.services ?? []).toEqual([])
  })
})

describe('applying it', () => {
  it('creates the bucket with Object Lock and sets compliance retention for a day', async () => {
    const { client, calls } = standIn()
    const logs: string[] = []
    expect(await applyBackupBucket(client, SETTINGS, (m) => logs.push(m), closed)).toEqual({ created: true, warnings: [] })
    expect(calls.find((c) => c.name === 'CreateBucket')!.input).toEqual({ Bucket: DEFAULT_BACKUP_BUCKET, ObjectLockEnabledForBucket: true })
    expect(calls.find((c) => c.name === 'PutObjectLockConfiguration')!.input).toEqual({
      Bucket: DEFAULT_BACKUP_BUCKET,
      ObjectLockConfiguration: { ObjectLockEnabled: 'Enabled', Rule: { DefaultRetention: { Mode: 'COMPLIANCE', Days: LOCAL_RETENTION_DAYS } } },
    })
    expect(logs.at(-1)).toContain('Object Lock COMPLIANCE 1 day, versioning on, anonymous requests get 403')
  })

  it('keeps a bucket that is already right, without setting its retention again', async () => {
    const { client, calls } = standIn({ existing: true, locked: true, retention: { Mode: 'COMPLIANCE', Days: 1 } })
    expect(await applyBackupBucket(client, SETTINGS, () => {}, closed)).toEqual({ created: false, warnings: [] })
    expect(calls.map((c) => c.name)).not.toContain('CreateBucket')
    expect(calls.map((c) => c.name)).not.toContain('PutObjectLockConfiguration')
  })

  it('fails on a bucket made without Object Lock, saying how to start again', async () => {
    const { client } = standIn({ existing: true, locked: false })
    await expect(applyBackupBucket(client, SETTINGS, () => {}, closed)).rejects.toThrow('can only be turned on when the bucket is made: remove the bucket (bun run cloud:reset)')
  })

  it('fails when an anonymous request is not refused', async () => {
    const { client } = standIn()
    await expect(applyBackupBucket(client, SETTINGS, () => {}, async () => new Response('', { status: 200 }))).rejects.toThrow('got HTTP 200, expected 403')
  })
})

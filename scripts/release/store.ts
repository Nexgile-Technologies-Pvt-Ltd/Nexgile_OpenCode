/**
 * Where a release is published: the static host behind https://code.nexgile.com.
 *
 * - S3Store: any S3-compatible bucket (AWS S3, Cloudflare R2, Backblaze B2, MinIO).
 *   Configured with NEXGILE_RELEASES_S3_* environment variables (docs/release.md).
 * - DirectoryStore: a local folder laid out exactly like the bucket. Used for
 *   dry runs; serve the folder over HTTP and point the app at it with
 *   NEXGILE_SITE_URL to try a release before publishing it.
 */

import { copyFileSync, createReadStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'

export interface PutOptions {
  contentType: string
  cacheControl: string
}

export interface ReleaseStore {
  /** Human-readable target, for logs. */
  describe(): string
  /** Read a small object; null when it does not exist. */
  read(key: string): Promise<string | null>
  exists(key: string): Promise<boolean>
  putFile(key: string, path: string, options: PutOptions): Promise<void>
  putText(key: string, content: string, options: PutOptions): Promise<void>
  /** Server-side copy (no re-upload). */
  copy(fromKey: string, toKey: string, options: PutOptions): Promise<void>
  /** Delete one object; nothing happens when it does not exist. */
  remove(key: string): Promise<void>
}

export class DirectoryStore implements ReleaseStore {
  /** Cache headers given to each written key (dry runs check them). */
  readonly headers = new Map<string, PutOptions>()

  constructor(private readonly root: string) {}

  describe(): string {
    return `folder ${this.root}`
  }

  private resolve(key: string): string {
    if (key.split('/').some(part => part === '..' || part === '')) throw new Error(`Invalid key ${key}`)
    return join(this.root, ...key.split('/'))
  }

  async read(key: string): Promise<string | null> {
    const path = this.resolve(key)
    return existsSync(path) ? readFileSync(path, 'utf-8') : null
  }

  async exists(key: string): Promise<boolean> {
    return existsSync(this.resolve(key))
  }

  async putFile(key: string, path: string, options: PutOptions): Promise<void> {
    const target = this.resolve(key)
    mkdirSync(dirname(target), { recursive: true })
    copyFileSync(path, target)
    this.headers.set(key, options)
  }

  async putText(key: string, content: string, options: PutOptions): Promise<void> {
    const target = this.resolve(key)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, content)
    this.headers.set(key, options)
  }

  async copy(fromKey: string, toKey: string, options: PutOptions): Promise<void> {
    await this.putFile(toKey, this.resolve(fromKey), options)
  }

  async remove(key: string): Promise<void> {
    rmSync(this.resolve(key), { force: true })
    this.headers.delete(key)
  }
}

export interface S3Config {
  bucket: string
  endpoint?: string
  region: string
  accessKeyId: string
  secretAccessKey: string
  /** Key prefix inside the bucket (no leading or trailing slash), when the site is not at the bucket root. */
  prefix: string
}

/** Read the S3 settings from the environment; lists every missing variable. */
export function s3ConfigFromEnv(env: Record<string, string | undefined>): S3Config {
  const required = ['NEXGILE_RELEASES_S3_BUCKET', 'NEXGILE_RELEASES_S3_ACCESS_KEY_ID', 'NEXGILE_RELEASES_S3_SECRET_ACCESS_KEY']
  const missing = required.filter(name => !env[name]?.trim())
  if (missing.length) {
    throw new Error(`Missing release upload settings: ${missing.join(', ')} (see docs/release.md)`)
  }
  return {
    bucket: env.NEXGILE_RELEASES_S3_BUCKET!.trim(),
    endpoint: env.NEXGILE_RELEASES_S3_ENDPOINT?.trim() || undefined,
    region: env.NEXGILE_RELEASES_S3_REGION?.trim() || (env.NEXGILE_RELEASES_S3_ENDPOINT ? 'auto' : 'us-east-1'),
    accessKeyId: env.NEXGILE_RELEASES_S3_ACCESS_KEY_ID!.trim(),
    secretAccessKey: env.NEXGILE_RELEASES_S3_SECRET_ACCESS_KEY!.trim(),
    prefix: (env.NEXGILE_RELEASES_S3_PREFIX ?? '').trim().replace(/^\/+|\/+$/g, ''),
  }
}

export class S3Store implements ReleaseStore {
  private clientPromise: Promise<{ client: import('@aws-sdk/client-s3').S3Client; sdk: typeof import('@aws-sdk/client-s3') }> | null = null

  constructor(private readonly config: S3Config) {}

  describe(): string {
    const where = this.config.endpoint ? ` at ${this.config.endpoint}` : ''
    return `bucket ${this.config.bucket}${this.config.prefix ? `/${this.config.prefix}` : ''}${where}`
  }

  private key(key: string): string {
    return this.config.prefix ? `${this.config.prefix}/${key}` : key
  }

  private async s3() {
    this.clientPromise ??= import('@aws-sdk/client-s3').then(sdk => ({
      sdk,
      client: new sdk.S3Client({
        region: this.config.region,
        endpoint: this.config.endpoint,
        forcePathStyle: Boolean(this.config.endpoint),
        // Without a key the SDK's default chain applies (OPS-03's deploy role on AWS, through GitHub OIDC)
        credentials: this.config.accessKeyId ? { accessKeyId: this.config.accessKeyId, secretAccessKey: this.config.secretAccessKey } : undefined,
      }),
    }))
    return this.clientPromise
  }

  async read(key: string): Promise<string | null> {
    const { client, sdk } = await this.s3()
    try {
      const result = await client.send(new sdk.GetObjectCommand({ Bucket: this.config.bucket, Key: this.key(key) }))
      return (await result.Body?.transformToString('utf-8')) ?? null
    } catch (error) {
      if (isNotFound(error)) return null
      throw error
    }
  }

  async exists(key: string): Promise<boolean> {
    const { client, sdk } = await this.s3()
    try {
      await client.send(new sdk.HeadObjectCommand({ Bucket: this.config.bucket, Key: this.key(key) }))
      return true
    } catch (error) {
      if (isNotFound(error)) return false
      throw error
    }
  }

  async putFile(key: string, path: string, options: PutOptions): Promise<void> {
    const { client, sdk } = await this.s3()
    const { size } = await import('fs').then(fs => fs.statSync(path))
    await client.send(new sdk.PutObjectCommand({
      Bucket: this.config.bucket,
      Key: this.key(key),
      Body: createReadStream(path),
      ContentLength: size,
      ContentType: options.contentType,
      CacheControl: options.cacheControl,
    }))
  }

  async putText(key: string, content: string, options: PutOptions): Promise<void> {
    const { client, sdk } = await this.s3()
    await client.send(new sdk.PutObjectCommand({
      Bucket: this.config.bucket,
      Key: this.key(key),
      Body: content,
      ContentType: options.contentType,
      CacheControl: options.cacheControl,
    }))
  }

  async copy(fromKey: string, toKey: string, options: PutOptions): Promise<void> {
    const { client, sdk } = await this.s3()
    await client.send(new sdk.CopyObjectCommand({
      Bucket: this.config.bucket,
      Key: this.key(toKey),
      CopySource: `${this.config.bucket}/${this.key(fromKey).split('/').map(encodeURIComponent).join('/')}`,
      MetadataDirective: 'REPLACE',
      ContentType: options.contentType,
      CacheControl: options.cacheControl,
    }))
  }

  async remove(key: string): Promise<void> {
    const { client, sdk } = await this.s3()
    await client.send(new sdk.DeleteObjectCommand({ Bucket: this.config.bucket, Key: this.key(key) }))
  }
}

function isNotFound(error: unknown): boolean {
  const e = error as { name?: string; $metadata?: { httpStatusCode?: number } }
  return e?.name === 'NoSuchKey' || e?.name === 'NotFound' || e?.$metadata?.httpStatusCode === 404
}

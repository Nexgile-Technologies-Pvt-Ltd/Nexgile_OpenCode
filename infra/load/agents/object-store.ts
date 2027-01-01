/** The object store of the load test (END-4, #2214): the one of infra/compose.yaml, which speaks as S3 does, in a container of its own. Everything in it is gone when it ends. */
import { CreateBucketCommand, HeadBucketCommand, S3Client } from '@aws-sdk/client-s3'
import { join } from 'node:path'
import { Container, freePort, IMAGES, INFRA } from './container.ts'
import { until } from './installation.ts'

/** Of infra/dev/s3/s3.json, which is for machines of developers only. */
export const OBJECTS_KEY = { accessKeyId: 'nexgile', secretAccessKey: 'nexgile-dev-s3' }

export interface ObjectStore {
  address: string
  bucket: string
  /** A second one, for what is kept for a short time. */
  exportsBucket: string
  /** It is gone for so long, as when its machine loses the power, and answers again when this is over. */
  away(ms: number): Promise<void>
  close(): Promise<void>
}

export async function openObjectStore(): Promise<ObjectStore> {
  const port = await freePort()
  const container = await Container.run(`agents-objects-${crypto.randomUUID().slice(0, 8)}`, [
    '--publish', `127.0.0.1:${port}:8333`, '--volume', `${join(INFRA, 'dev/s3/s3.json')}:/etc/nexgile/s3.json:ro`, IMAGES.objects, 'mini', '-s3.config=/etc/nexgile/s3.json', '-master.telemetry=false',
  ])
  const address = `http://127.0.0.1:${port}`
  const bucket = 'agents-load'
  const exportsBucket = `${bucket}-exports`
  const client = new S3Client({ endpoint: address, region: 'us-east-1', credentials: OBJECTS_KEY, forcePathStyle: true, maxAttempts: 1 })
  const close = async (): Promise<void> => {
    client.destroy()
    await container.remove()
  }
  try {
    await until('the object store', async () => client.send(new CreateBucketCommand({ Bucket: bucket })).then(() => true, () => false), 90_000)
    await client.send(new CreateBucketCommand({ Bucket: exportsBucket }))
    const away = async (ms: number): Promise<void> => {
      await container.goneFor(ms)
      await until('the object store', async () => client.send(new HeadBucketCommand({ Bucket: bucket })).then(() => true, () => false), 90_000)
    }
    return { address, bucket, exportsBucket, away, close }
  } catch (err) {
    await close()
    throw err
  }
}

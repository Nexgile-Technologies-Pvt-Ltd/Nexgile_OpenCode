/**
 * The bucket of each hosted Runtime (RDY-6), in the service of its region that speaks S3, with a user of its own and one key. That key opens this bucket and no other one, and nothing but the machine of the
 * Runtime and the platform's encrypted row has it.
 *
 * Bucket and user have the name of the Runtime's id, so whatever a program that was stopped has made is found again, and nothing is made twice. Every call can come again: what is there already, or gone
 * already, counts as done.
 */
import { type Access, encodedPath, encodedQuery, signedAddress, signedHeaders } from './aws.ts'
import type { BucketsConfig } from './settings.ts'

const ANSWER_MS = 20_000
/** So many files at once in one request: more than that S3 refuses. */
const MOST_AT_ONCE = 1_000
const FORM = 'application/x-www-form-urlencoded; charset=utf-8'

export const bucketOf = (id: string): string => `nexgile-hosted-${id.replaceAll('-', '')}`
/** What the machine does with its key: nothing with other buckets, and nothing with this one itself. */
const rightsIn = (bucket: string): string =>
  JSON.stringify({
    Version: '2012-10-17',
    Statement: [
      { Effect: 'Allow', Action: ['s3:ListBucket', 's3:GetBucketLocation', 's3:ListBucketMultipartUploads'], Resource: [`arn:aws:s3:::${bucket}`] },
      { Effect: 'Allow', Action: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject', 's3:AbortMultipartUpload', 's3:ListMultipartUploadParts'], Resource: [`arn:aws:s3:::${bucket}/*`] },
    ],
  })

export class BucketRefused extends Error {
  override readonly name = 'BucketRefused'
  constructor(what: string, readonly code: string) {
    super(`The service for buckets refused ${what}: ${code}`)
  }
}

const plain = (xml: string): string => xml.replace(/&(amp|lt|gt|quot|apos|#x[\da-f]+|#\d+);/gi, (_, name: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[name] ?? String.fromCodePoint(/^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1))))
const inside = (xml: string, name: string): string[] => [...xml.matchAll(new RegExp(`<${name}>([^<]*)</${name}>`, 'g'))].map(([, text]) => plain(text!))
const inXml = (text: string): string => text.replace(/[&<>]/g, (one) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[one]!)

export interface Buckets {
  /** The bucket with its user, and a new key of it: the ones of before do not open it any more. */
  make(id: string): Promise<Access>
  /** An address that gives this file for so many seconds. */
  address(id: string, key: string, seconds: number, access: Access): string
  removeFile(id: string, key: string): Promise<void>
  /** Everything in it, the bucket, its user and the keys. How many files there were. */
  remove(id: string): Promise<number>
}

export function bucketsOf(config: BucketsConfig, now: () => number = Date.now, send: typeof fetch = fetch): Buckets {
  const { access, region } = config
  const ask = async (method: string, path: string, query: Record<string, string> = {}, body = ''): Promise<{ status: number; text: string }> => {
    const base = new URL(config.address)
    const whole = `${base.pathname.replace(/\/+$/, '')}${path}`
    const headers = signedHeaders({ method, host: base.host, path: whole, query, body }, access, { service: 's3', region, now: new Date(now()) })
    const text = encodedQuery(query)
    const answer = await send(`${base.origin}${whole}${text === '' ? '' : `?${text}`}`, { method, headers, ...(body !== '' && { body }), redirect: 'manual', signal: AbortSignal.timeout(ANSWER_MS) })
    return { status: answer.status, text: await answer.text() }
  }
  const must = async (what: string, ok: readonly string[], ...of: Parameters<typeof ask>): Promise<string> => {
    const { status, text } = await ask(...of)
    const code = inside(text, 'Code')[0] ?? String(status)
    if (status < 300 || ok.includes(code) || ok.includes(String(status))) return text
    throw new BucketRefused(what, code)
  }
  /** The interface of IAM. Its answers are XML, and `ok` names what is no failure here. */
  const users = async (action: string, more: Record<string, string>, ok: readonly string[] = []): Promise<string> => {
    const base = new URL(config.usersAddress)
    const path = base.pathname
    const body = encodedQuery({ Action: action, Version: '2010-05-08', ...more })
    // IAM is one service for all regions, and its requests are signed for this one
    const headers = signedHeaders({ method: 'POST', host: base.host, path, headers: { 'content-type': FORM }, body }, access, { service: 'iam', region: 'us-east-1', now: new Date(now()) })
    const answer = await send(`${base.origin}${path}`, { method: 'POST', headers, body, redirect: 'manual', signal: AbortSignal.timeout(ANSWER_MS) })
    const text = await answer.text()
    const code = inside(text, 'Code')[0] ?? String(answer.status)
    if (answer.ok || ok.includes(code)) return text
    throw new BucketRefused(action, code)
  }
  const keysOf = async (user: string): Promise<string[]> => inside(await users('ListAccessKeys', { UserName: user }, ['NoSuchEntity']), 'AccessKeyId')
  const dropKeys = async (user: string): Promise<void> => {
    for (const key of await keysOf(user)) await users('DeleteAccessKey', { UserName: user, AccessKeyId: key }, ['NoSuchEntity'])
  }

  return {
    async make(id) {
      const name = bucketOf(id)
      const where = region === 'us-east-1' ? '' : `<CreateBucketConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><LocationConstraint>${inXml(region)}</LocationConstraint></CreateBucketConfiguration>`
      await must('a new bucket', ['BucketAlreadyOwnedByYou', 'BucketAlreadyExists'], 'PUT', `/${name}`, {}, where)
      // it answers this only to its owner: a bucket of somebody else with this name is none of ours
      await must('its own bucket', [], 'GET', `/${name}`, { 'list-type': '2', 'max-keys': '1' })
      await users('CreateUser', { UserName: name }, ['EntityAlreadyExists'])
      await users('PutUserPolicy', { UserName: name, PolicyName: 'own-bucket', PolicyDocument: rightsIn(name) })
      // a key is shown once. One that was made and not written down opens nothing any more
      await dropKeys(name)
      const made = await users('CreateAccessKey', { UserName: name })
      const [accessKeyId, secretAccessKey] = [inside(made, 'AccessKeyId')[0], inside(made, 'SecretAccessKey')[0]]
      if (!accessKeyId || !secretAccessKey) throw new BucketRefused('a new key', 'no_key')
      return { accessKeyId, secretAccessKey }
    },

    address(id, key, seconds, of) {
      const base = new URL(config.address)
      return signedAddress({ origin: base.origin, path: `${base.pathname.replace(/\/+$/, '')}/${bucketOf(id)}/${encodedPath(key)}`, query: { 'response-content-disposition': 'attachment' }, seconds }, of, { region, now: new Date(now()) })
    },

    removeFile: async (id, key) => void (await must('to delete a file', ['NoSuchKey', 'NoSuchBucket', '404'], 'DELETE', `/${bucketOf(id)}/${encodedPath(key)}`)),

    async remove(id) {
      const name = bucketOf(id)
      // first the key: nobody writes any more
      await dropKeys(name)
      let files = 0
      for (;;) {
        const { status, text } = await ask('GET', `/${name}`, { 'list-type': '2', 'max-keys': String(MOST_AT_ONCE) })
        if (status === 404) break
        if (status >= 300) throw new BucketRefused('to list its files', inside(text, 'Code')[0] ?? String(status))
        const keys = [...text.matchAll(/<Contents>(.*?)<\/Contents>/gs)].map(([, one]) => inside(one!, 'Key')[0]!)
        if (keys.length === 0) break
        // one by one: S3 wants a checksum for many at once that not every service knows
        for (let i = 0; i < keys.length; i += 20) await Promise.all(keys.slice(i, i + 20).map((key) => must('to delete a file', ['NoSuchKey', '404'], 'DELETE', `/${name}/${encodedPath(key)}`)))
        files += keys.length
      }
      // files that were never written to their end cost money and hold data, too
      for (;;) {
        const { status, text } = await ask('GET', `/${name}`, { uploads: '' })
        const begun = status < 300 ? [...text.matchAll(/<Upload>(.*?)<\/Upload>/gs)].map(([, one]) => ({ key: inside(one!, 'Key')[0]!, id: inside(one!, 'UploadId')[0]! })) : []
        if (begun.length === 0) break
        for (const { key, id: upload } of begun) await must('to give up a file', ['NoSuchUpload', '404'], 'DELETE', `/${name}/${encodedPath(key)}`, { uploadId: upload })
      }
      await must('to delete the bucket', ['NoSuchBucket', '404'], 'DELETE', `/${name}`)
      await users('DeleteUserPolicy', { UserName: name, PolicyName: 'own-bucket' }, ['NoSuchEntity'])
      await users('DeleteUser', { UserName: name }, ['NoSuchEntity'])
      return files
    },
  }
}

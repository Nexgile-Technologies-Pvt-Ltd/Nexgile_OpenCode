/**
 * A service with buckets for tests (RDY-6): as much of S3 and of the interface of IAM as `buckets.ts` and the Runtime use. It knows who asks by the name of their key, and gives each user their own bucket alone.
 * The signatures themselves were tried against a real one (docs/agents/hosted-runtime-operators.md): here a request only has to have one.
 */
export interface MadeUpS3 {
  url: string
  admin: { accessKeyId: string; secretAccessKey: string }
  buckets: Map<string, Map<string, Uint8Array>>
  /** The keys of each user. */
  users: Map<string, Set<string>>
  /** The next requests that say this word fail with this status. */
  fail: Array<{ what: string; status: number }>
  asked: string[]
  /** When a file was written, by `bucket/key`. */
  written: Map<string, Date>
  stop(): void
}

const xml = (body: string, status = 200): Response => new Response(`<?xml version="1.0"?>${body}`, { status, headers: { 'content-type': 'application/xml' } })
const no = (code: string, status: number): Response => xml(`<Error><Code>${code}</Code><Message>made up</Message></Error>`, status)

/** `now`: when a file is written. */
export function madeUpS3(now: () => number = Date.now): MadeUpS3 {
  const admin = { accessKeyId: 'made-up-admin', secretAccessKey: 'made-up-admin-secret' }
  const [buckets, users, fail, asked]: [MadeUpS3['buckets'], MadeUpS3['users'], MadeUpS3['fail'], string[]] = [new Map(), new Map(), [], []]
  const uploads = new Map<string, Uint8Array[]>()
  const written: MadeUpS3['written'] = new Map()
  /** What a user may do with files, as its policy says. */
  const rights = new Map<string, string>()
  let n = 0
  const iam = (form: URLSearchParams): Response => {
    const [action, user] = [form.get('Action')!, form.get('UserName')!]
    const keys = users.get(user)
    if (action === 'CreateUser') return users.has(user) ? no('EntityAlreadyExists', 409) : (users.set(user, new Set()), xml('<CreateUserResponse/>'))
    if (!keys) return no('NoSuchEntity', 404)
    if (action === 'ListAccessKeys') return xml(`<ListAccessKeysResponse>${[...keys].map((key) => `<member><AccessKeyId>${key}</AccessKeyId></member>`).join('')}</ListAccessKeysResponse>`)
    if (action === 'CreateAccessKey') {
      const key = `key-${++n}`
      keys.add(key)
      return xml(`<CreateAccessKeyResponse><AccessKeyId>${key}</AccessKeyId><SecretAccessKey>secret-of-${key}</SecretAccessKey></CreateAccessKeyResponse>`)
    }
    if (action === 'PutUserPolicy') rights.set(user, form.get('PolicyDocument')!)
    if (action === 'DeleteAccessKey') keys.delete(form.get('AccessKeyId')!)
    if (action === 'DeleteUser') users.delete(user)
    return xml('<Done/>')
  }
  const put = (bucket: string, key: string, bytes: Uint8Array): void => {
    buckets.get(bucket)!.set(key, bytes)
    written.set(`${bucket}/${key}`, new Date(now()))
  }
  const server = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    async fetch(request) {
      const url = new URL(request.url)
      const who = /Credential=([^/]+)\//.exec(request.headers.get('authorization') ?? '')?.[1] ?? url.searchParams.get('X-Amz-Credential')?.split('/')[0]
      const [, bucket = '', ...rest] = url.pathname.split('/').map(decodeURIComponent)
      const key = rest.join('/')
      const form = url.pathname === '/' && request.method === 'POST' ? new URLSearchParams(await request.text()) : null
      const what = form ? form.get('Action')! : `${request.method} ${key === '' ? 'bucket' : key}`
      asked.push(what)
      const failing = fail.findIndex((one) => what.startsWith(one.what))
      if (failing !== -1) return no('SlowDown', fail.splice(failing, 1)[0]!.status)
      const reads = request.method === 'GET' && users.get(`${bucket}-reader`)?.has(who ?? '') === true
      if (who !== admin.accessKeyId && !reads && !users.get(bucket)?.has(who ?? '')) return no('AccessDenied', 403)
      if (key === '' && request.method !== 'GET' && !form && who !== admin.accessKeyId) return no('AccessDenied', 403)
      const does = key === '' ? null : url.searchParams.has('uploadId') && request.method === 'DELETE' ? 's3:AbortMultipartUpload' : { GET: 's3:GetObject', DELETE: 's3:DeleteObject' }[request.method] ?? 's3:PutObject'
      if (does !== null && who !== admin.accessKeyId && !(rights.get(reads ? `${bucket}-reader` : bucket) ?? '').includes(`"${does}"`)) return no('AccessDenied', 403)
      if (form) return who === admin.accessKeyId ? iam(form) : no('AccessDenied', 403)
      const files = buckets.get(bucket)
      if (key === '' && request.method === 'PUT') return files ? no('BucketAlreadyOwnedByYou', 409) : (buckets.set(bucket, new Map()), xml(''))
      if (!files) return no('NoSuchBucket', 404)
      if (key === '' && request.method === 'DELETE') return files.size > 0 ? no('BucketNotEmpty', 409) : (buckets.delete(bucket), new Response(null, { status: 204 }))
      if (key === '' && url.searchParams.has('uploads')) return xml('<ListMultipartUploadsResult/>')
      if (key === '') {
        const under = [...files.keys()].filter((one) => one.startsWith(url.searchParams.get('prefix') ?? '') && one > (url.searchParams.get('start-after') ?? '')).sort()
        const [most, from] = [Number(url.searchParams.get('max-keys') ?? 1000), Number(url.searchParams.get('continuation-token') ?? 0)]
        const more = from + most < under.length ? `<NextContinuationToken>${from + most}</NextContinuationToken>` : ''
        return xml(`<ListBucketResult>${under.slice(from, from + most).map((one) => `<Contents><Key>${one}</Key><LastModified>${(written.get(`${bucket}/${one}`) ?? new Date(now())).toISOString()}</LastModified><Size>${files.get(one)!.length}</Size></Contents>`).join('')}<IsTruncated>${more !== ''}</IsTruncated>${more}</ListBucketResult>`)
      }
      const upload = url.searchParams.get('uploadId')
      if (request.method === 'POST' && url.searchParams.has('uploads')) {
        const id = `upload-${++n}`
        uploads.set(id, [])
        return xml(`<InitiateMultipartUploadResult><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`)
      }
      if (upload !== null) {
        const parts = uploads.get(upload)
        if (!parts) return no('NoSuchUpload', 404)
        if (request.method === 'PUT') {
          parts[Number(url.searchParams.get('partNumber')) - 1] = new Uint8Array(await request.arrayBuffer())
          return new Response(null, { headers: { etag: `"${url.searchParams.get('partNumber')}"` } })
        }
        uploads.delete(upload)
        if (request.method === 'POST') put(bucket, key, new Uint8Array(Buffer.concat(parts)))
        return request.method === 'POST' ? xml('<CompleteMultipartUploadResult/>') : new Response(null, { status: 204 })
      }
      if (request.method === 'PUT') return put(bucket, key, new Uint8Array(await request.arrayBuffer())), xml('')
      if (request.method === 'DELETE') return files.delete(key), new Response(null, { status: 204 })
      const file = files.get(key)
      if (!file) return no('NoSuchKey', 404)
      // a part of it, as https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html says
      const etag = `"${Bun.hash(file).toString(16)}"`
      const same = request.headers.get('if-match')
      if (same !== null && same !== etag) return no('PreconditionFailed', 412)
      const [, from, to] = /^bytes=(\d+)-(\d+)$/.exec(request.headers.get('range') ?? '') ?? []
      if (from === undefined) return new Response(file as Uint8Array<ArrayBuffer>, { headers: { etag } })
      if (Number(from) >= file.byteLength) return no('InvalidRange', 416)
      const part = file.subarray(Number(from), Number(to) + 1) as Uint8Array<ArrayBuffer>
      return new Response(part, { status: 206, headers: { etag, 'content-range': `bytes ${from}-${Number(from) + part.byteLength - 1}/${file.byteLength}` } })
    },
  })
  return { url: `http://127.0.0.1:${server.port}`, admin, buckets, users, fail, asked, written, stop: () => void server.stop(true) }
}

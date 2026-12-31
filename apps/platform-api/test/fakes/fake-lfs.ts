/**
 * A made-up Git LFS server for the Git server fakes (PRQ-6, #2320): the batch request, locks and the files themselves, as
 * https://github.com/git-lfs/git-lfs/blob/main/docs/api/ describes them. `echoes`: how the address of a file is opened. GitLab and
 * Bitbucket Data Center put the access that the batch came with beside it; others give an access of its own for each file.
 */
import { createHash, randomBytes } from 'node:crypto'

export interface FakeLfsAnswer {
  status: number
  headers?: Record<string, string>
  body?: string | Uint8Array | object
}

export interface FakeLfs {
  /** The files, by repository and object id. */
  readonly files: Map<string, Uint8Array>
  /** `<server>/<repository>.git/info/lfs/<below>`. `may`: whether this caller may write. */
  about(repository: string, method: string, below: string, body: Uint8Array, authorization: string, may: boolean): FakeLfsAnswer
  /** One file at the address that a batch named. Null: the access is not one for it. */
  file(repository: string, method: string, oid: string, body: Uint8Array, authorization: string): FakeLfsAnswer | null
}

const TYPE = { 'content-type': 'application/vnd.git-lfs+json' }

export function createFakeLfs(o: { echoes: boolean; hrefOf(repository: string, oid: string): string }): FakeLfs {
  const files = new Map<string, Uint8Array>()
  const own = new Set<string>()
  const no = (status: number, message: string): FakeLfsAnswer => ({ status, headers: TYPE, body: JSON.stringify({ message }) })
  return {
    files,
    about(repository, method, below, body, authorization, may) {
      if (below === 'locks' && method === 'GET') return { status: 200, headers: TYPE, body: JSON.stringify({ locks: [] }) }
      if (below === 'locks/verify' && method === 'POST') return may ? { status: 200, headers: TYPE, body: JSON.stringify({ ours: [], theirs: [] }) } : no(403, 'You must have push access to verify locks')
      if (below !== 'objects/batch' || method !== 'POST') return no(404, 'Not found')
      const { operation, objects = [] } = JSON.parse(Buffer.from(body).toString()) as { operation?: string; objects?: Array<{ oid: string; size: number }> }
      if (operation !== 'upload' && operation !== 'download') return no(422, 'operation')
      if (operation === 'upload' && !may) return no(403, 'You are not allowed to push')
      const headerFor = () => {
        if (o.echoes) return { Authorization: authorization }
        const token = `RemoteAuth ${randomBytes(16).toString('hex')}`
        own.add(token)
        return { Authorization: token }
      }
      return {
        status: 200,
        headers: TYPE,
        body: JSON.stringify({
          transfer: 'basic',
          objects: objects.map(({ oid, size }) => {
            const has = files.has(`${repository}\n${oid}`)
            if (operation === 'download' && !has) return { oid, size, error: { code: 404, message: 'Object does not exist on the server' } }
            if (operation === 'upload' && has) return { oid, size }
            return { oid, size, authenticated: true, actions: { [operation]: { href: o.hrefOf(repository, oid), header: headerFor() } } }
          }),
        }),
      }
    },
    file(repository, method, oid, body, authorization) {
      if (!o.echoes && !own.has(authorization)) return null
      const key = `${repository}\n${oid}`
      if (method === 'GET') {
        const file = files.get(key)
        return file ? { status: 200, headers: { 'content-type': 'application/octet-stream' }, body: file } : no(404, 'Object does not exist on the server')
      }
      if (method !== 'PUT') return no(405, 'method')
      if (createHash('sha256').update(body).digest('hex') !== oid) return no(422, 'The file is not the one that was named')
      files.set(key, new Uint8Array(body))
      return { status: 200, headers: TYPE, body: '{}' }
    },
  }
}

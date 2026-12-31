/**
 * PRQ-6: Git LFS at the fake GitHub, as far as a push and a fetch need it (https://github.com/git-lfs/git-lfs/tree/main/docs/api, read on
 * 2026-12-30): `objects/batch` answers where each object goes, with an access of its own for that place as GitHub's does, `verify` looks
 * whether it arrived, and `locks/verify` says that nobody holds a lock. The objects stay in memory.
 */
import { createHash, randomBytes } from 'node:crypto'

const TYPE = 'application/vnd.git-lfs+json'
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': TYPE } })
const no = (status: number, message: string) => json({ message, documentation_url: 'https://docs.github.com' }, status)

export const LFS_PATH = /^(?:\/git)?\/([\w.-]+)\/([\w.-]+?)\.git\/info\/lfs(\/.*)$/

export class LargeFiles {
  readonly objects = new Map<string, Uint8Array>()
  private readonly accesses = new Map<string, { key: string; write: boolean }>()

  /** Whoever asks was let in already; `mayWrite`: they may push. */
  async answer(req: Request, fullName: string, rest: string, mayWrite: boolean, web: string): Promise<Response> {
    if (req.method === 'POST' && rest === '/locks/verify') return mayWrite ? json({ ours: [], theirs: [] }) : no(403, 'You must have push access to verify locks')
    if (req.method !== 'POST' || rest !== '/objects/batch') return no(404, 'Not Found')
    const asked = (await req.json().catch(() => null)) as { operation?: string; objects?: Array<{ oid: string; size: number }> } | null
    if (!asked?.objects || (asked.operation !== 'upload' && asked.operation !== 'download')) return no(422, 'Validation Failed')
    const isUpload = asked.operation === 'upload'
    if (isUpload && !mayWrite) return no(403, 'You must have push access to upload objects')
    return json({
      transfer: 'basic',
      objects: asked.objects.map(({ oid, size }) => {
        const key = `${fullName.toLowerCase()}/${oid}`
        const has = this.objects.has(key)
        if (isUpload && has) return { oid, size }
        if (!isUpload && !has) return { oid, size, error: { code: 404, message: 'Object does not exist' } }
        const access = `RemoteAuth ${randomBytes(16).toString('hex')}`
        this.accesses.set(access, { key, write: isUpload })
        const action = (path: string) => ({ href: `${web}/_lfs/${path}/${key}`, header: { Authorization: access }, expires_in: 3600 })
        return { oid, size, authenticated: true, actions: isUpload ? { upload: action('object'), verify: action('verify') } : { download: action('object') } }
      }),
    })
  }

  /** The places that `batch` named, which take its access only. */
  async place(req: Request, pathname: string): Promise<Response> {
    const [, what = '', key = ''] = /^\/_lfs\/(object|verify)\/(.+)$/.exec(pathname) ?? []
    const access = this.accesses.get(req.headers.get('authorization') ?? '')
    if (!access || access.key !== key) return no(403, 'Forbidden')
    if (what === 'verify') return this.objects.has(key) ? json({}) : no(404, 'Object does not exist')
    if (req.method === 'GET') return new Response(this.objects.get(key) as Uint8Array<ArrayBuffer>)
    if (req.method !== 'PUT' || !access.write) return no(403, 'Forbidden')
    const bytes = new Uint8Array(await req.arrayBuffer())
    if (createHash('sha256').update(bytes).digest('hex') !== key.split('/').at(-1)) return no(422, 'The object is another one')
    this.objects.set(key, bytes)
    return new Response(null, { status: 200 })
  }
}

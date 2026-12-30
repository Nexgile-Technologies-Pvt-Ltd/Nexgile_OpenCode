/**
 * A made-up npm registry, as strict as the real one where it matters to us (RDY-5): https://github.com/npm/registry/blob/main/docs/REGISTRY-API.md and
 * https://docs.npmjs.com/policies/unpublish. A version is there once and for all, a name with @ needs its organization, and only a person marks a version.
 */
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { untar } from '../archive.ts'
import { isTrusted, type MadeUpGitHub } from './github.ts'
import type { Shared } from './server.ts'

interface Manifest { name: string; version: string; dist: { integrity: string; shasum: string; tarball: string }; deprecated?: string; private?: boolean; [field: string]: unknown }
interface Kept { name: string; tags: Record<string, string>; versions: Record<string, Manifest>; tarballs: Map<string, Uint8Array>; readme: string }
const no = (status: number, error: string): Response => Response.json({ error }, { status })

export class MadeUpNpm {
  readonly packages = new Map<string, Kept>()
  /** The organizations at npmjs.com that belong to us. */
  scopes = new Set(['nexgile'])
  private readonly tokens = new Map<string, string>()
  constructor(private readonly shared: Shared, private readonly github: MadeUpGitHub) {}

  private get address(): string { return `${this.shared.address()}/npm` }
  /** Which package a token may publish. A person may change each. */
  private mayWrite(request: Request, name: string): 'person' | 'workflow' | null {
    const token = request.headers.get('authorization')?.replace(/^Bearer /, '') ?? ''
    if (token === this.shared.personToken) return 'person'
    return this.tokens.get(token) === name ? 'workflow' : null
  }

  async answer(request: Request, path: string): Promise<Response> {
    const exchange = /^\/-\/npm\/v1\/oidc\/token\/exchange\/package\/(.+)$/.exec(path)
    if (exchange && request.method === 'POST') {
      const claims = this.github.claimsOf(request.headers.get('authorization')?.replace(/^Bearer /, '') ?? '', `npm:${new URL(this.address).hostname}`)
      if (!isTrusted(claims)) return no(404, 'OIDC token exchange error - package not found')
      const token = `npm_${crypto.randomUUID().replaceAll('-', '')}made`
      this.tokens.set(token, decodeURIComponent(exchange[1]!))
      return Response.json({ token }, { status: 201 })
    }
    const tarball = /^\/((?:@[^/]+\/)?[^/@]+)\/-\/([^/]+)-(\d[^/]*)\.tgz$/.exec(path)
    if (tarball) {
      const bytes = this.packages.get(tarball[1]!)?.tarballs.get(tarball[3]!)
      return bytes ? new Response(bytes as Uint8Array<ArrayBuffer>, { headers: { 'content-type': 'application/octet-stream' } }) : this.shared.upstream(request, `https://registry.npmjs.org${path}`)
    }
    const name = decodeURIComponent(path.slice(1))
    const kept = this.packages.get(name)
    if (request.method === 'GET') {
      if (kept) return Response.json({ _id: name, _rev: '1-made', name, 'dist-tags': kept.tags, versions: kept.versions, readme: kept.readme, maintainers: [{ name: 'nexgile' }] })
      return /^@nexgile\//.test(name) || path.startsWith('/-/') ? no(404, 'Not found') : this.passOn(request, path)
    }
    if (request.method !== 'PUT') return no(405, 'Method not allowed')
    const who = this.mayWrite(request, name)
    if (who === null) return request.headers.has('authorization') ? no(403, 'You do not have permission to publish this package') : no(401, 'You must be logged in to publish packages.')
    const body = (await request.json()) as { name: string; access?: string; 'dist-tags': Record<string, string>; versions: Record<string, Manifest>; _attachments?: Record<string, { data: string; length: number }>; readme?: string }
    if (body.name !== name) return no(400, 'name in body does not match the address')
    return body._attachments && Object.keys(body._attachments).length > 0 ? this.publish(name, body, kept) : this.mark(who, body.versions, kept)
  }

  private publish(name: string, body: { access?: string; 'dist-tags': Record<string, string>; versions: Record<string, Manifest>; _attachments?: Record<string, { data: string; length: number }>; readme?: string }, kept: Kept | undefined): Response {
    const scope = /^@([^/]+)\//.exec(name)?.[1]
    if (scope !== undefined && !this.scopes.has(scope)) return no(404, `Scope not found`)
    if (scope !== undefined && body.access !== 'public' && !kept) return no(402, 'You must sign up for private packages')
    const [[version, manifest] = [], ...more] = Object.entries(body.versions)
    if (version === undefined || manifest === undefined || more.length > 0) return no(400, 'one version at a time')
    if (kept?.versions[version]) return no(403, `You cannot publish over the previously published versions: ${version}.`)
    if (manifest.private) return no(403, 'This package has been marked as private')
    const bytes = new Uint8Array(Buffer.from(Object.values(body._attachments!)[0]!.data, 'base64'))
    if (manifest.dist.integrity !== `sha512-${createHash('sha512').update(bytes).digest('base64')}` || manifest.dist.shasum !== createHash('sha1').update(bytes).digest('hex')) return no(400, 'the checksum is another one than that of the file')
    const inside = untar(new Uint8Array(gunzipSync(bytes)))
    const own = JSON.parse(new TextDecoder().decode(inside.get('package/package.json'))) as Manifest
    if (own.name !== name || own.version !== version) return no(400, 'package.json in the file says something else')
    const entry: Kept = kept ?? { name, tags: {}, versions: {}, tarballs: new Map(), readme: '' }
    entry.versions[version] = { ...manifest, dist: { ...manifest.dist, tarball: `${this.address}/${name}/-/${name.split('/').pop()}-${version}.tgz` } }
    entry.tarballs.set(version, bytes)
    entry.readme = body.readme ?? new TextDecoder().decode(inside.get('package/README.md'))
    // the first one gets "latest" too, whatever it was sent with
    Object.assign(entry.tags, { latest: entry.tags.latest ?? version, ...body['dist-tags'] })
    this.packages.set(name, entry)
    return Response.json({ ok: true, success: true }, { status: 201 })
  }

  /** `npm deprecate`: the whole document again, with a word at the versions. */
  private mark(who: 'person' | 'workflow', versions: Record<string, Manifest>, kept: Kept | undefined): Response {
    if (who !== 'person') return no(403, 'This token can only publish')
    if (!kept) return no(404, 'Not found')
    if (Object.keys(kept.versions).some((version) => !versions[version])) return no(403, 'a version cannot be taken away')
    for (const [version, { deprecated }] of Object.entries(versions)) if (kept.versions[version]) {
      if (deprecated) kept.versions[version]!.deprecated = deprecated
      else delete kept.versions[version]!.deprecated
    }
    return Response.json({ ok: true })
  }

  /** A package of somebody else, with the addresses of its files here: behind a mirror nobody reaches the real one. */
  private async passOn(request: Request, path: string): Promise<Response> {
    const answer = await this.shared.upstream(request, `https://registry.npmjs.org${path}`)
    if (!answer.ok || !answer.headers.get('content-type')?.includes('json')) return answer
    return new Response((await answer.text()).replaceAll('https://registry.npmjs.org/', `${this.address}/`), { headers: { 'content-type': answer.headers.get('content-type')! } })
  }
}

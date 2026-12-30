/**
 * A made-up NuGet, as strict as nuget.org where it matters to us (RDY-5): https://learn.microsoft.com/nuget/api/package-publish-resource,
 * https://learn.microsoft.com/nuget/api/package-base-address-resource and https://learn.microsoft.com/nuget/nuget-org/trusted-publishing. What it cannot show:
 * nuget.org writes its own signature into each file, so there a file has other bytes than the one that was sent.
 */
import { filesIn } from '../archive.ts'
import { isTrusted, type MadeUpGitHub } from './github.ts'
import type { Shared } from './server.ts'

interface Kept { id: string; versions: Map<string, { bytes: Uint8Array; nuspec: string; isListed: boolean }> }
const no = (status: number, why: string): Response => new Response(why, { status, statusText: why.slice(0, 120) })

export class MadeUpNuget {
  readonly packages = new Map<string, Kept>()
  /** Names that begin with these belong to us. */
  prefixes = ['nexgile.']
  private readonly keys = new Set<string>()
  constructor(private readonly shared: Shared, private readonly github: MadeUpGitHub) {}

  async answer(request: Request, path: string): Promise<Response> {
    const at = `${this.shared.address()}/nuget`
    if (path === '/v3/index.json') {
      return Response.json({ version: '3.0.0', resources: [
        { '@id': `${at}/v3-flatcontainer/`, '@type': 'PackageBaseAddress/3.0.0' }, { '@id': `${at}/v3/registration/`, '@type': 'RegistrationsBaseUrl/3.6.0' }, { '@id': `${at}/v3/registration/`, '@type': 'RegistrationsBaseUrl' }, { '@id': `${at}/api/v2/package`, '@type': 'PackagePublish/2.0.0' },
      ] })
    }
    if (path === '/api/v2/token' && request.method === 'POST') {
      const { username, tokenType } = (await request.json()) as { username?: string; tokenType?: string }
      const claims = this.github.claimsOf(request.headers.get('authorization')?.replace(/^Bearer /, '') ?? '', 'https://www.nuget.org')
      if (!isTrusted(claims) || username !== this.shared.nugetUser || tokenType !== 'ApiKey') return Response.json({ error: 'No matching trust policy owned by the user was found.' }, { status: 401 })
      const apiKey = `oy2${crypto.randomUUID().replaceAll('-', '')}`
      this.keys.add(apiKey)
      return Response.json({ tokenType: 'ApiKey', expires: new Date(Date.now() + 3_600_000).toISOString(), apiKey })
    }
    if (path === '/api/v2/package' || path === '/api/v2/package/') return request.method === 'PUT' ? this.push(request) : no(405, 'Method not allowed')
    const listed = /^\/api\/v2\/package\/([^/]+)\/([^/]+)$/.exec(path)
    if (listed) {
      if (request.headers.get('x-nuget-apikey') !== this.shared.personToken) return no(403, 'The specified API key is invalid, has expired, or does not have permission to access the specified package.')
      const found = this.packages.get(listed[1]!.toLowerCase())?.versions.get(listed[2]!.toLowerCase())
      if (!found) return no(404, 'A package with this id and version does not exist.')
      if (request.method !== 'DELETE' && request.method !== 'POST') return no(405, 'Method not allowed')
      found.isListed = request.method === 'POST'
      return new Response(null, { status: request.method === 'POST' ? 200 : 204 })
    }
    const flat = /^\/v3-flatcontainer\/([^/]+)\/(?:index\.json|([^/]+)\/([^/]+))$/.exec(path)
    if (flat) {
      const kept = this.packages.get(flat[1]!)
      if (!kept) return flat[1]!.startsWith('nexgile') ? no(404, 'Not Found') : this.shared.upstream(request, `https://api.nuget.org${path}`)
      if (flat[2] === undefined) return Response.json({ versions: [...kept.versions.keys()] })
      const found = kept.versions.get(flat[2])
      if (!found) return no(404, 'Not Found')
      return flat[3]!.endsWith('.nuspec') ? new Response(found.nuspec, { headers: { 'content-type': 'text/xml' } }) : new Response(found.bytes as Uint8Array<ArrayBuffer>)
    }
    const registration = /^\/v3\/registration\/([^/]+)\/index\.json$/.exec(path)
    const kept = registration && this.packages.get(registration[1]!)
    if (!kept) return no(404, 'Not Found')
    const items = [...kept.versions].map(([version, { nuspec, isListed }]) => ({ '@id': `${at}/v3/registration/${registration[1]}/${version}.json`, packageContent: `${at}/v3-flatcontainer/${registration[1]}/${version}/${registration[1]}.${version}.nupkg`, catalogEntry: { '@id': `${at}/catalog/${registration[1]}.${version}`, id: kept.id, version, listed: isListed, projectUrl: /<projectUrl>([^<]*)/.exec(nuspec)?.[1] ?? '' } }))
    return Response.json({ '@id': `${at}${path}`, count: 1, items: [{ '@id': `${at}${path}#page`, count: items.length, lower: items[0]!.catalogEntry.version, upper: items.at(-1)!.catalogEntry.version, items }] })
  }

  private async push(request: Request): Promise<Response> {
    const key = request.headers.get('x-nuget-apikey') ?? ''
    if (!this.keys.has(key) && key !== this.shared.personToken) return no(403, 'The specified API key is invalid, has expired, or does not have permission to access the specified package.')
    const sent = [...(await request.formData()).values()][0]
    if (!(sent instanceof Blob)) return no(400, 'The package file is missing')
    const bytes = new Uint8Array(await sent.arrayBuffer())
    const files = filesIn('a.nupkg', bytes)
    const nuspec = new TextDecoder().decode([...files].find(([name]) => /^[^/]+\.nuspec$/.test(name))?.[1])
    const tag = (name: string): string => new RegExp(`<${name}(?:\\s[^>]*)?>([^<]*)<`).exec(nuspec)?.[1] ?? ''
    const [id, version] = [tag('id'), tag('version').toLowerCase()]
    if (!this.prefixes.some((own) => id.toLowerCase().startsWith(own))) return no(409, 'The package ID is reserved.')
    for (const need of ['authors', 'description']) if (tag(need) === '') return no(400, `The package manifest is missing required metadata: ${need}`)
    if (tag('readme') !== '' && !files.has(tag('readme'))) return no(400, `The readme file '${tag('readme')}' does not exist in the package.`)
    const kept = this.packages.get(id.toLowerCase()) ?? { id, versions: new Map() }
    if (kept.versions.has(version)) return no(409, `A package with id '${id}' and version '${version}' already exists and cannot be modified.`)
    kept.versions.set(version, { bytes, nuspec, isListed: true })
    this.packages.set(id.toLowerCase(), kept)
    return new Response(null, { status: 201 })
  }
}

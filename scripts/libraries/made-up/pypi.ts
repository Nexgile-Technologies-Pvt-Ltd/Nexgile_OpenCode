/**
 * A made-up PyPI, as strict as the real one where it matters to us (RDY-5): https://docs.pypi.org/api/upload/, https://docs.pypi.org/api/index-api/ and
 * https://docs.pypi.org/trusted-publishers/. The name of a file is taken for ever, also after it was deleted, and nobody takes a version back over
 * the interface: https://docs.pypi.org/project-management/yanking/ knows only a button.
 */
import { createHash } from 'node:crypto'
import { filesIn } from '../archive.ts'
import { metadataOf } from '../check.ts'
import { isTrusted, type MadeUpGitHub } from './github.ts'
import type { Shared } from './server.ts'

interface Kept { name: string; files: Array<{ filename: string; version: string; bytes: Uint8Array; sha256: string; requires: string; at: number }>; yanked: Map<string, string>; urls: Record<string, string>; summary: string }
const no = (status: number, why: string): Response => new Response(`${status} ${why}`, { status, statusText: why.slice(0, 120).replaceAll(/[^\x20-\x7e]/g, '?') })
export const normalized = (name: string): string => name.toLowerCase().replaceAll(/[-_.]+/g, '-')
const DAY = 86_400_000
const JSON_FORM = 'application/vnd.pypi.simple.v1+json'

export class MadeUpPypi {
  readonly projects = new Map<string, Kept>()
  private readonly tokens = new Set<string>()
  constructor(private readonly shared: Shared, private readonly github: MadeUpGitHub) {}

  /** The button "Yank" of the page, which a person presses. */
  yank(name: string, version: string, reason: string): void {
    this.projects.get(name)!.yanked.set(version, reason)
  }

  /** What stands at the root of the host. */
  async atRoot(request: Request, path: string): Promise<Response | null> {
    if (path === '/_/oidc/audience') return Response.json({ audience: 'pypi' })
    if (path !== '/_/oidc/mint-token' || request.method !== 'POST') return null
    const { token } = (await request.json()) as { token: string }
    if (!isTrusted(this.github.claimsOf(token, 'pypi'))) return Response.json({ message: 'Token request failed', errors: [{ code: 'invalid-publisher', description: 'valid token, but no corresponding publisher (Publisher with matching claims was not found)' }] }, { status: 422 })
    const made = `pypi-${crypto.randomUUID().replaceAll('-', '')}`
    this.tokens.add(made)
    return Response.json({ success: true, token: made, expires: Math.floor(Date.now() / 1000) + 900 })
  }

  async answer(request: Request, path: string): Promise<Response> {
    if (path === '/legacy/' && request.method === 'POST') return this.upload(request)
    const about = /^\/pypi\/([^/]+)\/json$/.exec(path)
    if (about) {
      const kept = this.projects.get(normalized(about[1]!))
      return kept ? Response.json({ info: { name: kept.name, summary: kept.summary, project_urls: kept.urls } }) : no(404, 'Not Found')
    }
    const file = /^\/files\/([^/]+)\/([^/]+)$/.exec(path)
    if (file) {
      const found = this.projects.get(file[1]!)?.files.find(({ filename }) => filename === file[2]) ?? null
      return found ? new Response(found.bytes as Uint8Array<ArrayBuffer>) : no(404, 'Not Found')
    }
    const simple = /^\/simple\/([^/]+)\/$/.exec(path)
    if (!simple) return no(404, 'Not Found')
    const kept = this.projects.get(simple[1]!)
    if (!kept) return simple[1]!.startsWith('nexgile') ? no(404, 'Not Found') : this.passOn(request, path)
    const at = `${this.shared.address()}/pypi/files/${simple[1]}`
    if ((request.headers.get('accept') ?? '').includes(JSON_FORM)) {
      return Response.json({ meta: { 'api-version': '1.4' }, name: kept.name, versions: [...new Set(kept.files.map(({ version }) => version))], files: kept.files.map(({ filename, version, sha256, requires, bytes }) => ({ filename, url: `${at}/${filename}`, hashes: { sha256 }, 'requires-python': requires, size: bytes.length, yanked: kept.yanked.get(version) ?? false })) }, { headers: { 'content-type': JSON_FORM } })
    }
    const quoted = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('>', '&gt;')
    return new Response(`<!DOCTYPE html><html><body>${kept.files.map(({ filename, version, sha256, requires }) => `<a href="${at}/${filename}#sha256=${sha256}" data-requires-python="${quoted(requires)}"${kept.yanked.has(version) ? ` data-yanked="${quoted(kept.yanked.get(version)!)}"` : ''}>${filename}</a><br>`).join('')}</body></html>`, { headers: { 'content-type': 'text/html' } })
  }

  private async upload(request: Request): Promise<Response> {
    const [user, password] = Buffer.from(request.headers.get('authorization')?.replace(/^Basic /, '') ?? '', 'base64').toString().split(/:(.*)/s)
    if (user !== '__token__' || !(this.tokens.has(password!) || password === this.shared.personToken)) return no(403, 'Invalid or non-existent authentication information. See https://pypi.org/help/#invalid-auth for more information.')
    const form = await request.formData()
    const text = (field: string): string => String(form.get(field) ?? '')
    if (text(':action') !== 'file_upload' || text('protocol_version') !== '1') return no(400, 'Unknown protocol version.')
    const content = form.get('content')
    if (!(content instanceof Blob)) return no(400, 'Upload payload does not have a file.')
    const [filename, bytes] = [(content as File).name, new Uint8Array(await content.arrayBuffer())]
    const [name, version] = [text('name'), text('version')]
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    if (text('sha256_digest') !== sha256) return no(400, 'The digest supplied does not match a digest calculated from the uploaded file.')
    if (!filename.startsWith(`${normalized(name).replaceAll('-', '_')}-${version}`)) return no(400, `Start filename for '${name}' with '${normalized(name).replaceAll('-', '_')}'.`)
    const inside = filesIn(filename, bytes)
    const { heads } = metadataOf(new TextDecoder().decode([...inside].find(([file]) => /(\.dist-info\/METADATA|^[^/]+\/PKG-INFO)$/.test(file))?.[1]))
    if (heads.get('Name')?.[0] !== name || heads.get('Version')?.[0] !== version) return no(400, 'The metadata of the file says something else.')
    const classifiers = form.getAll('classifiers').map(String)
    const wrong = classifiers.find((one) => one.startsWith('Private ::') || !/^[A-Z][\w -]+( :: [^:]+)+$/.test(one))
    if (wrong !== undefined) return no(400, `Invalid value for classifiers. Error: Classifier '${wrong}' is not a valid classifier.`)
    if (text('license_expression') !== '' && classifiers.some((one) => one.startsWith('License ::'))) return no(400, 'License classifiers are deprecated and cannot be used with a license expression.')
    const kept = this.projects.get(normalized(name)) ?? { name, files: [], yanked: new Map<string, string>(), urls: {}, summary: '' }
    const same = kept.files.find((one) => one.filename === filename)
    if (same) return same.sha256 === sha256 ? new Response('OK') : no(400, `File already exists ('${filename}'). See https://pypi.org/help/#file-name-reuse for more information.`)
    // https://blog.pypi.org/posts/2026-07-22-releases-now-reject-new-files-after-14-days/
    const first = Math.min(...kept.files.filter((one) => one.version === version).map(({ at }) => at))
    if (Date.now() - first > 14 * DAY) return no(400, 'This release no longer takes new files.')
    kept.files.push({ filename, version, bytes, sha256, requires: text('requires_python'), at: Date.now() })
    kept.summary = text('summary')
    kept.urls = Object.fromEntries(form.getAll('project_urls').map((one) => String(one).split(', ') as [string, string]))
    this.projects.set(normalized(name), kept)
    return new Response('OK')
  }

  private async passOn(request: Request, path: string): Promise<Response> {
    const answer = await this.shared.upstream(request, `https://pypi.org${path}`)
    const type = answer.headers.get('content-type') ?? ''
    return new Response(await answer.text(), { status: answer.status, headers: { 'content-type': type } })
  }
}

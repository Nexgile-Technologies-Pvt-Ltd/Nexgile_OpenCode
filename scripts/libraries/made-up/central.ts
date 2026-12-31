/**
 * A made-up Maven Central: the portal that takes a bundle and looks at it (https://central.sonatype.org/publish/publish-portal-api/), and the
 * repository from which everybody takes it. What it asks for stands at https://central.sonatype.org/publish/requirements/. Nothing can be changed
 * or marked afterwards: https://central.sonatype.org/faq/can-i-change-a-component/
 */
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { unzipSync } from 'fflate'
import { gpgPath } from '../build.ts'
import type { Shared } from './server.ts'

type State = 'PENDING' | 'VALIDATING' | 'VALIDATED' | 'PUBLISHING' | 'PUBLISHED' | 'FAILED'
interface Deployment { id: string; name: string; isAutomatic: boolean; state: State; files: Map<string, Uint8Array>; errors: Record<string, string[]> }
const no = (status: number, message: string): Response => Response.json({ error: { message } }, { status })
const hash = (kind: 'md5' | 'sha1', bytes: Uint8Array): string => createHash(kind).update(bytes).digest('hex')

export class MadeUpCentral {
  readonly files = new Map<string, Uint8Array>()
  readonly deployments = new Map<string, Deployment>()
  /** Proved with an entry in the DNS of the domain. */
  namespaces = ['com.nexgile']
  /** The keyring with the public key that was sent to a server of keys. */
  keyring: string | null = null
  constructor(private readonly shared: Shared) {}

  async answer(request: Request, path: string): Promise<Response> {
    if (path.startsWith('/maven2/')) {
      const file = path.slice('/maven2/'.length)
      const bytes = this.files.get(file)
      if (bytes) return new Response(request.method === 'HEAD' ? null : (bytes as Uint8Array<ArrayBuffer>), { headers: { 'content-length': String(bytes.length) } })
      return file.startsWith('com/nexgile/') ? no(404, 'Not Found') : this.shared.upstream(request, `https://repo.maven.apache.org${path}`)
    }
    if (!path.startsWith('/api/v1/publisher/')) return no(404, 'Not Found')
    if (request.headers.get('authorization') !== `Bearer ${this.shared.centralToken}`) return no(401, 'Unauthorized')
    const [rest, query] = [path.slice('/api/v1/publisher'.length), new URL(request.url).searchParams]
    if (rest === '/published') return Response.json({ published: this.files.has(`${query.get('namespace')!.replaceAll('.', '/')}/${query.get('name')}/${query.get('version')}/${query.get('name')}-${query.get('version')}.pom`) })
    if (rest === '/upload' && request.method === 'POST') {
      const bundle = (await request.formData()).get('bundle')
      if (!(bundle instanceof Blob)) return no(400, 'The bundle is missing')
      const deployment: Deployment = { id: crypto.randomUUID(), name: query.get('name') ?? '', isAutomatic: query.get('publishingType') === 'AUTOMATIC', state: 'PENDING', files: new Map(Object.entries(unzipSync(new Uint8Array(await bundle.arrayBuffer()))).filter(([name]) => !name.endsWith('/'))), errors: {} }
      this.deployments.set(deployment.id, deployment)
      return new Response(deployment.id, { status: 201 })
    }
    const one = this.deployments.get(rest === '/status' ? (query.get('id') ?? '') : (/^\/deployment\/([^/]+)$/.exec(rest)?.[1] ?? ''))
    if (!one) return no(404, 'Deployment not found')
    if (rest === '/status' && request.method === 'POST') {
      await this.goOn(one)
      return Response.json({ deploymentId: one.id, deploymentName: one.name, deploymentState: one.state, purls: [], ...(one.state === 'FAILED' && { errors: one.errors }) })
    }
    if (request.method === 'POST') {
      if (one.state !== 'VALIDATED') return no(400, `Deployment is ${one.state}`)
      one.state = 'PUBLISHING'
      return new Response(null, { status: 204 })
    }
    if (request.method === 'DELETE' && ['VALIDATED', 'FAILED'].includes(one.state)) {
      this.deployments.delete(one.id)
      return new Response(null, { status: 204 })
    }
    return no(400, 'This cannot be done now')
  }

  /** One step for each question, as somebody sees it who asks again and again. */
  private async goOn(one: Deployment): Promise<void> {
    if (one.state === 'PENDING') one.state = 'VALIDATING'
    else if (one.state === 'VALIDATING') {
      one.errors = await this.mistakesIn(one.files)
      one.state = Object.keys(one.errors).length > 0 ? 'FAILED' : 'VALIDATED'
    } else if (one.state === 'VALIDATED' && one.isAutomatic) one.state = 'PUBLISHING'
    else if (one.state === 'PUBLISHING') {
      for (const [name, bytes] of one.files) this.files.set(name, bytes)
      one.state = 'PUBLISHED'
    }
  }

  private async mistakesIn(files: Deployment['files']): Promise<Deployment['errors']> {
    const errors: Record<string, string[]> = {}
    const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes).trim()
    const poms = [...files.keys()].filter((name) => name.endsWith('.pom'))
    if (poms.length === 0) return { bundle: ['Bundle has content that does NOT have a .pom file'] }
    for (const pom of poms) {
      const [folder, start] = [pom.slice(0, pom.lastIndexOf('/')), pom.slice(0, -'.pom'.length)]
      const [version, artifact, ...group] = folder.split('/').reverse()
      const component = `pkg:maven/${group.reverse().join('.')}/${artifact}@${version}`
      const say = (error: string): void => void (errors[component] = [...(errors[component] ?? []), error])
      if (!this.namespaces.some((own) => group.join('.') === own || group.join('.').startsWith(`${own}.`))) say(`Namespace '${group.join('.')}' is not allowed`)
      if (this.files.has(pom)) say(`Component with package url: '${component}' already exists`)
      const xml = text(files.get(pom)!)
      for (const part of ['name', 'description', 'url', 'licenses', 'developers', 'scm']) if (!xml.includes(`<${part}>`)) say(`Project ${part} is missing`)
      if (/SNAPSHOT/.test(version!)) say('Version cannot be a SNAPSHOT')
      for (const end of ['.jar', '-sources.jar', '-javadoc.jar']) if (!files.has(`${start}${end}`)) say(`${end === '.jar' ? 'The library' : end === '-sources.jar' ? 'Sources' : 'Javadocs'} must be provided but not found in entries`)
      for (const [name, bytes] of files) {
        if (!name.startsWith(`${folder}/`) || /\.(asc|md5|sha1|sha256|sha512)$/.test(name)) continue
        for (const kind of ['md5', 'sha1'] as const) {
          const said = files.get(`${name}.${kind}`)
          if (!said) say(`Missing ${kind} checksum for file: ${name.split('/').pop()}`)
          else if (text(said) !== hash(kind, bytes)) say(`Invalid ${kind} checksum for file: ${name.split('/').pop()}`)
        }
        const signature = files.get(`${name}.asc`)
        if (!signature) say(`Missing signature for file: ${name.split('/').pop()}`)
        else if (!(await this.isSigned(bytes, signature))) say(`Invalid signature for file: ${name.split('/').pop()}`)
      }
    }
    return errors
  }

  private async isSigned(bytes: Uint8Array, signature: Uint8Array): Promise<boolean> {
    if (this.keyring === null) return false
    const folder = mkdtempSync(join(tmpdir(), 'central-'))
    try {
      writeFileSync(join(folder, 'file'), bytes)
      writeFileSync(join(folder, 'file.asc'), signature)
      return (await Bun.spawn(['gpg', '--homedir', gpgPath(this.keyring), '--batch', '--verify', gpgPath(join(folder, 'file.asc')), gpgPath(join(folder, 'file'))], { stdout: 'ignore', stderr: 'ignore' }).exited) === 0
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  }
}

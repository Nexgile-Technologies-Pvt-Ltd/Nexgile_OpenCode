/**
 * The server for packages of the made-up company (MCH-12, `../company-network.ts`): what a company runs so that its programs get its own packages, and
 * the public ones through it. It answers the way that each tool asks:
 *
 * | Tool | Address | What it speaks |
 * | --- | --- | --- |
 * | npm | `/npm/` | https://github.com/npm/registry/blob/main/docs/REGISTRY-API.md |
 * | pip | `/pypi/simple/` | https://packaging.python.org/en/latest/specifications/simple-repository-api/ (HTML) |
 * | Maven | `/maven/` | https://maven.apache.org/repository/layout.html |
 * | NuGet | `/nuget/index.json` | https://learn.microsoft.com/en-us/nuget/api/overview (version 3) |
 *
 * It is strict: without its token nobody gets anything (401), it changes nothing (405), and a path that is not there is 404. The links in its answers
 * lead to `linksTo`, which may be another name of the same server, as it is with many. With `mirror` it passes on what it does not have itself from the
 * public server of that tool, as such servers do.
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { zipSync } from 'fflate'

export const VERSION = '1.2.0'
/** The package of the company, by its name in each tool. Its one function says the price of a thing. */
export const PACKAGE_NAMES = { npm: '@acme/prices', pip: 'acme-prices', maven: 'com.acme:prices', nuget: 'Acme.Prices' } as const
/** `/files/<n>` answers n megabytes. */
export const MOST_MEGABYTES = 4096

/** Maven Central turns down who asks often, such as machines that share an address; this is the copy of it for them (https://maven-central.storage-download.googleapis.com). */
const PUBLIC = { npm: 'https://registry.npmjs.org', maven: 'https://maven-central.storage-download.googleapis.com/maven2', nuget: 'https://api.nuget.org/v3-flatcontainer' } as const

const text = (value: string) => new TextEncoder().encode(value)
const digest = (kind: 'sha1' | 'sha256' | 'sha512', bytes: Uint8Array, as: 'hex' | 'base64' = 'hex') => createHash(kind).update(bytes).digest(as)

/** A ustar archive of these files. */
function tar(files: Readonly<Record<string, string>>): Uint8Array {
  const blocks: Uint8Array[] = []
  for (const [name, content] of Object.entries(files)) {
    const body = text(content)
    const head = Buffer.alloc(512)
    head.write(name, 0, 100)
    head.write('0000644\0', 100)
    head.write('0000000\0', 108)
    head.write('0000000\0', 116)
    head.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124)
    head.write('00000000000\0', 136)
    head.write('        0', 148)
    head.write('ustar\x0000', 257)
    head.write(`${head.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0')}\0 `, 148)
    blocks.push(head, body, new Uint8Array((512 - (body.length % 512)) % 512))
  }
  return Buffer.concat([...blocks, new Uint8Array(1024)])
}
const zip = (files: Readonly<Record<string, string | Uint8Array>>): Uint8Array => zipSync(Object.fromEntries(Object.entries(files).map(([name, content]) => [name, typeof content === 'string' ? text(content) : content])), { mtime: new Date('2026-01-01T00:00:00Z') })

const NPM_PACKAGE = { name: PACKAGE_NAMES.npm, version: VERSION, description: 'The prices of the made-up company', main: 'index.js', license: 'UNLICENSED' }
const npmTarball = gzipSync(tar({ 'package/package.json': JSON.stringify(NPM_PACKAGE, null, 2), 'package/index.js': "exports.priceOf = (thing) => (thing === 'chair' ? 49 : 10)\n" }))

const WHEEL = `acme_prices-${VERSION}-py3-none-any.whl`
const wheel = (() => {
  const info = `acme_prices-${VERSION}.dist-info`
  const files: Record<string, string> = {
    'acme_prices/__init__.py': "def price_of(thing):\n    return 49 if thing == 'chair' else 10\n",
    [`${info}/METADATA`]: `Metadata-Version: 2.1\nName: ${PACKAGE_NAMES.pip}\nVersion: ${VERSION}\nSummary: The prices of the made-up company\n`,
    [`${info}/WHEEL`]: 'Wheel-Version: 1.0\nGenerator: made up\nRoot-Is-Purelib: true\nTag: py3-none-any\n',
  }
  const record = Object.entries(files).map(([name, content]) => `${name},sha256=${digest('sha256', text(content), 'base64').replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')},${text(content).length}`)
  return zip({ ...files, [`${info}/RECORD`]: `${[...record, `${info}/RECORD,,`].join('\n')}\n` })
})()

const MAVEN = `com/acme/prices`
const mavenFiles: Readonly<Record<string, Uint8Array>> = {
  [`${MAVEN}/${VERSION}/prices-${VERSION}.pom`]: text(`<?xml version="1.0" encoding="UTF-8"?>\n<project xmlns="http://maven.apache.org/POM/4.0.0">\n  <modelVersion>4.0.0</modelVersion>\n  <groupId>com.acme</groupId>\n  <artifactId>prices</artifactId>\n  <version>${VERSION}</version>\n</project>\n`),
  [`${MAVEN}/${VERSION}/prices-${VERSION}.jar`]: zip({ 'META-INF/MANIFEST.MF': 'Manifest-Version: 1.0\r\n\r\n', 'com/acme/prices.properties': 'chair=49\n' }),
  [`${MAVEN}/maven-metadata.xml`]: text(`<?xml version="1.0" encoding="UTF-8"?>\n<metadata>\n  <groupId>com.acme</groupId>\n  <artifactId>prices</artifactId>\n  <versioning><latest>${VERSION}</latest><release>${VERSION}</release><versions><version>${VERSION}</version></versions></versioning>\n</metadata>\n`),
}

const NUGET = PACKAGE_NAMES.nuget.toLowerCase()
const nuspec = `<?xml version="1.0" encoding="utf-8"?>\n<package xmlns="http://schemas.microsoft.com/packaging/2013/05/nuspec.xsd">\n  <metadata>\n    <id>${PACKAGE_NAMES.nuget}</id>\n    <version>${VERSION}</version>\n    <authors>Acme</authors>\n    <description>The prices of the made-up company</description>\n  </metadata>\n</package>\n`
const nupkg = zip({
  [`${PACKAGE_NAMES.nuget}.nuspec`]: nuspec,
  '[Content_Types].xml': '<?xml version="1.0" encoding="utf-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="nuspec" ContentType="application/octet" /><Default Extension="txt" ContentType="text/plain" /></Types>\n',
  'content/prices.txt': 'chair=49\n',
  'lib/netstandard2.0/_._': '',
})

export interface PackageServerOptions {
  /** What the relay signs in with: `Authorization: Bearer <token>`. */
  token: string
  /** The address that its links lead to, without a path. */
  linksTo: () => string
  mirror?: boolean
  /** The folder whose files are at `/tools/<name>` (tools.ts). */
  tools?: string
}
export interface AskedFor {
  method: string
  path: string
  isKnown: boolean
}

const no = (status: number, message: string, headers: Record<string, string> = {}) => Response.json({ error: message }, { status, headers })
const bytes = (body: Uint8Array, type = 'application/octet-stream') => new Response(body as ConstructorParameters<typeof Response>[0], { headers: { 'content-type': type } })

/** So many megabytes, made while they are read. */
export function megabytes(count: number): Response {
  const block = new Uint8Array(1024 * 1024).fill(0x61)
  let left = count
  const body = new ReadableStream({
    pull(controller) {
      if (left-- > 0) controller.enqueue(block)
      else controller.close()
    },
  })
  return new Response(body, { headers: { 'content-type': 'application/octet-stream', 'content-length': String(count * block.length) } })
}

export class PackageServer {
  readonly asked: AskedFor[] = []

  constructor(private readonly o: PackageServerOptions) {}

  async answer(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const path = decodeURIComponent(url.pathname)
    const isKnown = request.headers.get('authorization') === `Bearer ${this.o.token}`
    this.asked.push({ method: request.method, path: url.pathname, isKnown })
    if (!isKnown) return no(401, 'Sign in with the token of the company', { 'www-authenticate': 'Bearer realm="packages"' })
    if (request.method !== 'GET' && request.method !== 'HEAD') return no(405, 'This server only gives', { allow: 'GET, HEAD' })
    const size = /^\/files\/(\d{1,4})$/.exec(path)
    if (size && Number(size[1]) <= MOST_MEGABYTES) return megabytes(Number(size[1]))
    const [, file] = /^\/tools\/([a-z]+\.tar\.gz)$/.exec(path) ?? []
    if (file && this.o.tools && existsSync(join(this.o.tools, file))) return new Response(Bun.file(join(this.o.tools, file)))
    const [, tool, rest = ''] = /^\/(npm|pypi|maven|nuget)\/(.*)$/.exec(path) ?? []
    const found = tool === 'npm' ? this.npm(rest) : tool === 'pypi' ? this.pypi(rest) : tool === 'maven' ? this.maven(rest) : tool === 'nuget' ? this.nuget(rest) : null
    if (found) return found
    const mirrored = tool === 'npm' || tool === 'maven' ? `${PUBLIC[tool]}/${url.pathname.slice(tool.length + 2)}` : tool === 'nuget' && rest.startsWith('flat/') ? `${PUBLIC.nuget}/${rest.slice(5)}` : null
    if (this.o.mirror && mirrored) return this.fromPublic(mirrored)
    return no(404, 'Not here')
  }

  private async fromPublic(address: string): Promise<Response> {
    const answer = await fetch(address, { headers: { accept: 'application/json, */*' } })
    const type = answer.headers.get('content-type') ?? 'application/octet-stream'
    if (!answer.ok || !type.includes('json')) return new Response(answer.body, { status: answer.status, headers: { 'content-type': type } })
    return new Response((await answer.text()).replaceAll(PUBLIC.npm, `${this.o.linksTo()}/npm`), { headers: { 'content-type': type } })
  }

  private npm(rest: string): Response | null {
    const tarball = `prices-${VERSION}.tgz`
    if (rest === `${PACKAGE_NAMES.npm}/-/${tarball}`) return bytes(npmTarball)
    if (rest !== PACKAGE_NAMES.npm) return null
    const dist = { tarball: `${this.o.linksTo()}/npm/${PACKAGE_NAMES.npm}/-/${tarball}`, shasum: digest('sha1', npmTarball), integrity: `sha512-${digest('sha512', npmTarball, 'base64')}` }
    return Response.json({ _id: PACKAGE_NAMES.npm, name: PACKAGE_NAMES.npm, 'dist-tags': { latest: VERSION }, versions: { [VERSION]: { ...NPM_PACKAGE, _id: `${PACKAGE_NAMES.npm}@${VERSION}`, dist } } })
  }

  private pypi(rest: string): Response | null {
    if (rest === `files/${WHEEL}`) return bytes(wheel)
    if (rest === 'simple/acme-prices') return new Response(null, { status: 301, headers: { location: '/pypi/simple/acme-prices/' } })
    if (rest !== 'simple/acme-prices/') return null
    return new Response(`<!DOCTYPE html>\n<html><head><meta name="pypi:repository-version" content="1.0"></head><body><a href="${this.o.linksTo()}/pypi/files/${WHEEL}#sha256=${digest('sha256', wheel)}">${WHEEL}</a></body></html>\n`, { headers: { 'content-type': 'text/html; charset=utf-8' } })
  }

  private maven(rest: string): Response | null {
    const [, file = '', sum] = /^(.*?)(?:\.(sha1|sha256))?$/.exec(rest) ?? []
    const found = Object.hasOwn(mavenFiles, file) ? mavenFiles[file]! : null
    if (!found) return null
    return sum ? new Response(digest(sum as 'sha1' | 'sha256', found)) : bytes(found, file.endsWith('.jar') ? 'application/java-archive' : 'text/xml')
  }

  private nuget(rest: string): Response | null {
    if (rest === 'index.json') return Response.json({ version: '3.0.0', resources: [{ '@id': `${this.o.linksTo()}/nuget/flat/`, '@type': 'PackageBaseAddress/3.0.0' }] })
    if (rest === `flat/${NUGET}/index.json`) return Response.json({ versions: [VERSION] })
    if (rest === `flat/${NUGET}/${VERSION}/${NUGET}.${VERSION}.nupkg`) return bytes(nupkg)
    if (rest === `flat/${NUGET}/${VERSION}/${NUGET}.nuspec`) return bytes(text(nuspec), 'application/xml')
    return null
  }
}

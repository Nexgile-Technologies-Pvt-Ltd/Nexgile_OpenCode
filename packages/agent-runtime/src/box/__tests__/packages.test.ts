import { gzipSync, zipSync } from 'fflate'
import { describe, expect, test } from 'bun:test'
import type { BenchNet, PackageSource } from '../../contracts/index.ts'
import { isAmong, needsOfMaven, PackageDoor, type PackageFetch } from '../packages.ts'

type Net = { kind: BenchNet['kind']; of?: string; name?: string; because?: string; version?: string; digest?: string; bytes?: number; why?: string | null }
const sha = (bytes: string | Uint8Array): string => `sha256:${new Bun.CryptoHasher('sha256').update(bytes).digest('hex')}`

/** A door with a mirror of these pages, and what was asked of each. */
function doorOf(pages: Record<string, string | Uint8Array | Response | (() => Response)>, sources: PackageSource[], looks?: { most: number; atOnce: number; ms: number }) {
  const asked: Array<{ url: string; login: string | null; accept: string }> = []
  const told: Net[] = []
  const fetch: PackageFetch = async (url, { headers }) => {
    asked.push({ url, login: headers.authorization ?? null, accept: headers.accept! })
    const page = pages[url]
    if (page === undefined) return new Response('no', { status: 404 })
    if (page instanceof Response) return page.clone() as Response
    if (typeof page === 'function') return page()
    return new Response(page as string, { headers: { 'content-type': typeof page === 'string' && page.startsWith('{') ? 'application/json' : 'text/html', 'content-length': String(Buffer.byteLength(page)) } })
  }
  const door = new PackageDoor({ sources, fetch, tell: (one) => void told.push(one), ...(looks && { looks }) })
  const raw = (text: string, pieces = 1): Promise<string> => new Promise((resolve) => {
    const said: Uint8Array[] = []
    const line = door.line(async (bytes) => void said.push(new Uint8Array(bytes)), () => resolve(Buffer.concat(said).toString('latin1')))
    const bytes = Buffer.from(text, 'latin1')
    for (let at = 0; at < pieces; at++) line.take(bytes.subarray(Math.floor((at * bytes.length) / pieces), Math.floor(((at + 1) * bytes.length) / pieces)))
  })
  const get = async (path: string, { method = 'GET', agent = 'curl/8' } = {}) => {
    const answer = await raw(`${method} ${path} HTTP/1.1\r\nHost: packages.box\r\nUser-Agent: ${agent}\r\nAccept: */*\r\nConnection: close\r\n\r\n`, 3)
    const end = answer.indexOf('\r\n\r\n')
    return { status: Number(answer.slice(9, 12)), words: /^HTTP\/1\.1 \d+ (.*)\r/.exec(answer)![1]!, head: answer.slice(0, end), body: Buffer.from(answer.slice(end + 4), 'latin1').toString('utf8') }
  }
  return { door, asked, told, get, raw }
}

const NPM = 'https://registry.example.com'
const npm = (only: string[] | null, more: Partial<PackageSource> = {}): PackageSource => ({ kind: 'npm', address: NPM, only, hosts: [], ...more })
/** What a registry says about a package. */
const nodePage = (name: string, versions: Record<string, { needs?: Record<string, string>; optional?: Record<string, string>; peers?: Record<string, string>; free?: string[]; at?: string }>): string =>
  JSON.stringify({ name, 'dist-tags': { latest: Object.keys(versions).at(-1) }, versions: Object.fromEntries(Object.entries(versions).map(([version, { needs, optional, peers, free = [], at }]) => [version, { name, version, ...(needs && { dependencies: needs }), ...(optional && { optionalDependencies: optional }), ...(peers && { peerDependencies: peers, peerDependenciesMeta: Object.fromEntries(free.map((one) => [one, { optional: true }])) }), dist: { tarball: at ?? `${NPM}/${name}/-/${name.replace(/^.*\//, '')}-${version}.tgz`, integrity: 'sha512-x' } }])) })
const NODE = {
  [`${NPM}/shop`]: nodePage('shop', { '1.0.0': { needs: { parts: '^1', other: 'npm:real-name@^2' }, optional: { quick: '*' }, peers: { beside: '*', perhaps: '*' }, free: ['perhaps'] } }),
  [`${NPM}/parts`]: nodePage('parts', { '1.0.0': { needs: { '@acme/deep': '^1' } } }),
  [`${NPM}/@acme%2fdeep`]: nodePage('@acme/deep', { '1.2.0': {} }),
  [`${NPM}/shop/-/shop-1.0.0.tgz`]: 'the shop', [`${NPM}/parts/-/parts-1.0.0.tgz`]: 'the parts', [`${NPM}/@acme/deep/-/deep-1.2.0.tgz`]: 'deep down',
}

describe('the names of a list', () => {
  test('a name, or a pattern for many', () => {
    for (const [name, list, is] of [
      ['left-pad', ['left-pad'], true], ['left-pad2', ['left-pad'], false], ['@acme/a', ['@acme/*'], true], ['@acme2/a', ['@acme/*'], false], ['a.b', ['a?b'], false], ['aXb', ['a.b'], false],
      ['org.apache.commons:commons-lang3', ['org.apache.commons:*'], true], ['org.apache.commonsx:a', ['org.apache.commons:*'], false], ['anything', ['*'], true],
    ] as const) expect([name, list, isAmong(name, list)]).toEqual([name, list, is])
  })
})

describe('packages of npm', () => {
  test('one of the list is given, with what it needs, and written down with its checksum', async () => {
    const { get, told, asked } = doorOf(NODE, [npm(['shop'])])
    const page = await get('/npm/shop')
    expect(page.status).toBe(200)
    // a program that asks each address as it is gets one of this door
    expect(JSON.parse(page.body).versions['1.0.0'].dist).toEqual({ tarball: 'http://packages.box/npm/shop/-/shop-1.0.0.tgz', integrity: 'sha512-x' })
    // npm itself puts this host in the place of the one of the mirror, and keeps that one in its own list
    expect(JSON.parse((await get('/npm/shop', { agent: 'npm/10.9.0 node/v22' })).body).versions['1.0.0'].dist.tarball).toBe(`${NPM}/shop/-/shop-1.0.0.tgz`)
    expect(await get('/npm/shop/-/shop-1.0.0.tgz')).toMatchObject({ status: 200, body: 'the shop', head: expect.stringContaining('Content-Length: 8') })
    expect((await get('/npm/parts')).status).toBe(200)
    expect((await get('/npm/@acme%2fdeep')).status).toBe(200)
    expect((await get('/npm/@acme/deep/-/deep-1.2.0.tgz')).body).toBe('deep down')
    expect(told).toEqual([
      { kind: 'package', of: 'npm', name: 'shop', version: '1.0.0', digest: sha('the shop'), bytes: 8, because: 'listed' },
      { kind: 'package', of: 'npm', name: '@acme/deep', version: '1.2.0', digest: sha('deep down'), bytes: 9, because: 'needed' },
    ])
    expect(asked.every(({ login }) => login === null)).toBe(true)
  })

  test('one that is not on the list never reaches the mirror, and its name neither', async () => {
    const { get, told, asked } = doorOf(NODE, [npm(['parts'])])
    const why = 'The package "secret-of-the-customer" is not on the list of the packages that may be loaded, and none of them needs it.'
    expect(await get('/npm/secret-of-the-customer')).toMatchObject({ status: 403, words: why, body: JSON.stringify({ error: why }) })
    expect((await get('/npm/shop/-/shop-1.0.0.tgz')).status).toBe(403)
    expect(told).toEqual([{ kind: 'package_refused', of: 'npm', name: 'secret-of-the-customer', why }, { kind: 'package_refused', of: 'npm', name: 'shop', why: why.replace('secret-of-the-customer', 'shop') }])
    expect(asked.map(({ url }) => url).filter((url) => /secret|shop/.test(url))).toEqual([])
  })

  test('a list with versions asks for a deep one first', async () => {
    const { get, told } = doorOf(NODE, [npm(['shop'])])
    // npm keeps the path of the address in the list, also when it is none of this door
    expect((await get('/@acme/deep/-/deep-1.2.0.tgz')).body).toBe('deep down')
    expect((await get('/artifactory/api/npm/remote/parts/-/parts-1.0.0.tgz')).body).toBe('the parts')
    // another name for a package is no package of its own
    expect((await get('/npm/other')).status).toBe(403)
    expect((await get('/npm/real-name')).status).toBe(404)
    expect((await get('/npm/quick')).status).toBe(404)
    expect((await get('/npm/beside')).status).toBe(404)
    // what somebody may have beside it, npm does not load by itself
    expect((await get('/npm/perhaps')).status).toBe(403)
    expect(told.map(({ name, because }) => [name, because])).toEqual([['@acme/deep', 'needed'], ['parts', 'needed'], ['other', undefined], ['perhaps', undefined]])
  })

  test('nobody looks for ever for whoever needs a package', async () => {
    const chain = Object.fromEntries(Array.from({ length: 50 }, (_, at) => [`${NPM}/p${at}`, nodePage(`p${at}`, { '1.0.0': { needs: { [`p${at + 1}`]: '1' } } })]))
    const { get, asked } = doorOf(chain, [npm(['p0'])], { most: 10, atOnce: 2, ms: 1000 })
    expect((await get('/npm/p9')).status).toBe(200)
    expect((await get('/npm/p40')).status).toBe(403)
    expect(asked.length).toBeLessThan(15)
  })

  test('without a list the mirror decides, and an open list for a pattern too', async () => {
    const open = doorOf(NODE, [npm(null)])
    expect((await open.get('/npm/parts/-/parts-1.0.0.tgz')).body).toBe('the parts')
    expect(open.told[0]).toMatchObject({ because: 'open' })
    const pattern = doorOf(NODE, [npm(['@acme/*'])])
    expect((await pattern.get('/npm/@acme%2fdeep')).status).toBe(200)
    expect((await pattern.get('/npm/shop')).status).toBe(403)
  })

  test('a file comes from the mirror or from a host that the area names, and the login goes to the mirror alone', async () => {
    const pages = {
      [`${NPM}/a`]: nodePage('a', { '1.0.0': { at: 'https://files.example.net/a-1.0.0.tgz' }, '2.0.0': { at: 'https://evil.example.org/a-2.0.0.tgz' }, '3.0.0': {}, '4.0.0': { at: 'http://files.example.net/a-4.0.0.tgz' } }),
      'https://files.example.net/a-1.0.0.tgz': 'from the files', 'https://evil.example.org/a-2.0.0.tgz': 'evil', 'http://files.example.net/a-4.0.0.tgz': 'not encrypted',
      [`${NPM}/a/-/a-3.0.0.tgz`]: new Response(null, { status: 302, headers: { location: 'https://evil.example.org/a-2.0.0.tgz' } }),
    }
    const { get, asked, told } = doorOf(pages, [npm(['a'], { hosts: ['files.example.net'], login: { name: 'agents', password: 'made-up' } })])
    expect((await get('/npm/a/-/a-1.0.0.tgz')).body).toBe('from the files')
    for (const version of ['2.0.0', '3.0.0']) expect(await get(`/npm/a/-/a-${version}.tgz`)).toMatchObject({ status: 502, words: 'The mirror sends to evil.example.org, and this host is not allowed.' })
    expect((await get('/npm/a/-/a-4.0.0.tgz')).status).toBe(502)
    expect(asked.filter(({ url }) => url.includes('evil'))).toEqual([])
    const login = `Basic ${Buffer.from('agents:made-up').toString('base64')}`
    for (const { url, login: sent } of asked) expect([url, sent]).toEqual([url, url.startsWith(NPM) ? login : null])
    expect(told).toHaveLength(1)
    // nothing of it is said in the box
    expect(JSON.stringify(await get('/npm/a'))).not.toContain('made-up')
  })

  test('what is no question for a package is not answered', async () => {
    const { get, raw, asked } = doorOf(NODE, [npm(null)])
    for (const path of ['/npm/-/v1/search?text=a', '/npm/', '/', '/npm/a/../b', '/npm/%2e%2e/x', '/npm/a%00b', '/npm/%zz', '/npm/a/b/c', '/simple/a', '/npm/-/npm/v1/security/advisories/bulk']) expect([path, (await get(path)).status >= 400]).toEqual([path, true])
    expect((await get('/npm/shop', { method: 'POST' })).status).toBe(405)
    expect((await get('/npm/shop', { method: 'PUT' })).words).toBe('The door for packages only gives packages. It takes nothing.')
    expect(await get('/npm/shop', { method: 'HEAD' })).toMatchObject({ status: 200, body: '' })
    for (const text of ['hello\r\n\r\n', 'GET /npm/shop\r\n\r\n', `GET /npm/${'a'.repeat(40_000)}`]) expect((await raw(text)).slice(0, 12)).toBe('HTTP/1.1 400')
    expect(asked.map(({ url }) => url)).toEqual([`${NPM}/shop`])
    expect((await get('/pypi/simple/a/')).words).toBe('No packages of PyPI may be loaded here.')
    expect((await get('/npm/none')).words).toBe('The mirror does not have it.')
  })

  test('a mirror that has too much to do is asked again', async () => {
    let times = 0
    const busy = () => (++times < 3 ? new Response('', { status: times === 1 ? 429 : 503, headers: { 'retry-after': '0' } }) : Response.json(JSON.parse(NODE[`${NPM}/parts`]!)))
    const { get } = doorOf({ [`${NPM}/parts`]: busy, [`${NPM}/shop`]: () => new Response('', { status: 503, headers: { 'retry-after': '0.1' } }) }, [npm(null)])
    expect([(await get('/npm/parts')).status, times]).toEqual([200, 3])
    expect((await get('/npm/shop')).words).toBe('The mirror has a mistake (503).')
  })

  test('a mirror that is broken, slow in the middle or does not take the login says so', async () => {
    const half = () => new Response(new ReadableStream({ start: (stream) => { stream.enqueue(Buffer.from('ha')); stream.error(new Error('gone')) } }), { headers: { 'content-length': '4' } })
    const { get, told } = doorOf({ [`${NPM}/a`]: new Response('x', { status: 500 }), [`${NPM}/b`]: new Response('x', { status: 401 }), [`${NPM}/c`]: '{ broken', [`${NPM}/d`]: nodePage('d', { '1.0.0': {} }), [`${NPM}/d/-/d-1.0.0.tgz`]: half, [`${NPM}/e`]: () => { throw new Error('no line') } }, [npm(null)])
    expect((await get('/npm/a')).words).toBe('The mirror has a mistake (500).')
    expect((await get('/npm/b')).words).toBe('The mirror does not take the login of this area.')
    expect((await get('/npm/c')).status).toBe(502)
    expect((await get('/npm/e')).words).toBe('The mirror does not answer.')
    expect((await get('/npm/d/-/d-1.0.0.tgz')).body.length).toBeLessThan(4)
    expect(told).toEqual([])
  })
})

const PYPI = 'https://pypi.example.com/simple'
const FILES = 'https://files.example.com/packages'
const pypi = (only: string[] | null): PackageSource => ({ kind: 'pypi', address: PYPI, only, hosts: ['files.example.com'] })
const about = (name: string, needs: string[]): string => `Metadata-Version: 2.1\nName: ${name}\n${needs.map((one) => `Requires-Dist: ${one}\n`).join('')}\nRequires-Dist: not-this-one\n`
const pythonPage = (files: Array<[string, Record<string, unknown>?]>): Response =>
  Response.json({ meta: { 'api-version': '1.1' }, name: 'x', files: files.map(([filename, more]) => ({ filename, url: `${FILES}/${filename}`, hashes: { sha256: 'a'.repeat(64) }, 'core-metadata': true, ...more })) }, { headers: { 'content-type': 'application/vnd.pypi.simple.v1+json' } })

/** A small archive as tar makes one. */
function tar(files: Record<string, string>): Uint8Array {
  const blocks = Object.entries(files).flatMap(([name, text]) => {
    const head = Buffer.alloc(512)
    head.write(name, 0)
    head.write(Buffer.byteLength(text).toString(8).padStart(11, '0'), 124)
    head.write('0', 156)
    const body = Buffer.alloc(Math.ceil(Buffer.byteLength(text) / 512) * 512)
    body.write(text)
    return [head, body]
  })
  return new Uint8Array(Buffer.concat([...blocks, Buffer.alloc(1024)]))
}

describe('packages of PyPI', () => {
  const PYTHON = {
    [`${PYPI}/web-kit/`]: pythonPage([['web_kit-1.0-py3-none-any.whl'], ['web_kit-2.0-py3-none-any.whl', { 'requires-python': '>=3.9' }], ['web_kit-2.0.tar.gz', { 'core-metadata': false }], ['../evil.whl']]),
    [`${FILES}/web_kit-2.0-py3-none-any.whl.metadata`]: about('web-kit', ['Url.Lib_3 (>=2)', "Colour; extra == 'nice'"]), [`${FILES}/web_kit-2.0-py3-none-any.whl`]: 'the wheel',
    [`${PYPI}/url-lib-3/`]: pythonPage([['url_lib_3-2.0-py3-none-any.whl']]), [`${FILES}/url_lib_3-2.0-py3-none-any.whl.metadata`]: about('url-lib-3', ['deeper[more]>=1']), [`${FILES}/url_lib_3-2.0-py3-none-any.whl`]: 'the second',
    [`${PYPI}/deeper/`]: pythonPage([['deeper-1.tar.gz', { 'core-metadata': false }]]), [`${FILES}/deeper-1.tar.gz`]: gzipSync(tar({ 'deeper-1/PKG-INFO': about('deeper', ['last-one']), 'deeper-1/pyproject.toml': '[build-system]\nrequires = ["flit_core >=3.2", "wheel"]\n', 'deeper-1/x.py': 'x = 1\n' })),
    [`${PYPI}/colour/`]: pythonPage([['colour-1-py3-none-any.whl', { 'core-metadata': false }]]), [`${FILES}/colour-1-py3-none-any.whl`]: zipSync({ 'colour-1.dist-info/METADATA': Buffer.from(about('colour', ['paint'])) }),
  }

  test('names are compared as PyPI does, and files come from this door', async () => {
    const { get, told } = doorOf(PYTHON, [pypi(['web-kit'])])
    const page = await get('/pypi/simple/Web_Kit/')
    expect(page.head).toContain('Content-Type: application/vnd.pypi.simple.v1+json')
    expect(JSON.parse(page.body)).toMatchObject({ name: 'web-kit', versions: ['1.0', '2.0'], files: [{}, { filename: 'web_kit-2.0-py3-none-any.whl', url: 'http://packages.box/pypi/files/web-kit/web_kit-2.0-py3-none-any.whl', hashes: { sha256: 'a'.repeat(64) }, 'requires-python': '>=3.9', 'core-metadata': true }, { filename: 'web_kit-2.0.tar.gz' }] })
    expect((await get('/pypi/files/web-kit/web_kit-2.0-py3-none-any.whl.metadata')).body).toContain('Requires-Dist: Url.Lib_3')
    expect((await get('/pypi/files/web-kit/web_kit-2.0-py3-none-any.whl')).body).toBe('the wheel')
    expect((await get('/pypi/simple/url-lib-3/')).status).toBe(200)
    expect((await get('/pypi/simple/not-this-one/')).status).toBe(403)
    expect(told[0]).toEqual({ kind: 'package', of: 'pypi', name: 'web-kit', version: '2.0', digest: sha('the wheel'), bytes: 9, because: 'listed' })
  })

  test('what a package needs is read out of it when nobody says it beside', async () => {
    const { get, told } = doorOf(PYTHON, [pypi(['deeper', 'colour'])], { most: 0, atOnce: 1, ms: 1000 })
    expect((await get('/pypi/simple/last-one/')).status).toBe(403)
    expect((await get('/pypi/files/deeper/deeper-1.tar.gz')).status).toBe(200)
    expect((await get('/pypi/files/colour/colour-1-py3-none-any.whl')).status).toBe(200)
    // the mirror of this test has none of them, but the door asks it now
    for (const name of ['last-one', 'flit-core', 'wheel', 'setuptools', 'paint']) expect([name, (await get(`/pypi/simple/${name}/`)).status]).toEqual([name, 404])
    expect(told.filter(({ kind }) => kind === 'package').map(({ name, version }) => [name, version])).toEqual([['deeper', '1'], ['colour', '1']])
  })

  test('a list with versions asks for a deep one first', async () => {
    const { get } = doorOf(PYTHON, [pypi(['web-kit'])])
    expect((await get('/pypi/simple/deeper/')).status).toBe(200)
    expect((await get('/pypi/files/url-lib-3/url_lib_3-2.0-py3-none-any.whl')).body).toBe('the second')
    expect((await get('/pypi/simple/numbers/')).status).toBe(403)
  })

  test('a part of a package that nobody has asked for brings nothing in', async () => {
    const plain = doorOf(PYTHON, [pypi(['web-kit'])])
    expect((await plain.get('/pypi/files/web-kit/web_kit-2.0-py3-none-any.whl.metadata')).body).toContain("Colour; extra == 'nice'")
    expect((await plain.get('/pypi/simple/colour/')).status).toBe(403)
    // the list names the part as pip does, and what a needed one wants with a part is wanted too
    for (const first of ['/pypi/files/web-kit/web_kit-2.0-py3-none-any.whl.metadata', '/pypi/simple/colour/']) {
      const nice = doorOf(PYTHON, [pypi(['Web_Kit[Nice]'])])
      await nice.get(first)
      expect((await nice.get('/pypi/simple/colour/')).status).toBe(200)
    }
  })

  test('an older mirror gives a page with links', async () => {
    const html = `<!DOCTYPE html><html><body><a href="../../packages/a/a-1.0-py3-none-any.whl#sha256=${'b'.repeat(64)}" data-requires-python="&gt;=3.8" data-dist-info-metadata="sha256=${'c'.repeat(64)}">a-1.0-py3-none-any.whl</a><br/><a href="${FILES}/a-0.9.tar.gz" data-yanked="broken">a-0.9.tar.gz</a><a>nothing</a></body></html>`
    const { get, asked } = doorOf({ [`${PYPI}/a/`]: html, 'https://pypi.example.com/packages/a/a-1.0-py3-none-any.whl': 'wheel of a' }, [pypi(['a'])])
    expect(JSON.parse((await get('/pypi/simple/a/')).body).files).toEqual([
      { filename: 'a-1.0-py3-none-any.whl', url: 'http://packages.box/pypi/files/a/a-1.0-py3-none-any.whl', hashes: { sha256: 'b'.repeat(64) }, 'requires-python': '>=3.8', 'core-metadata': { sha256: 'c'.repeat(64) } },
      { filename: 'a-0.9.tar.gz', url: 'http://packages.box/pypi/files/a/a-0.9.tar.gz', hashes: {}, yanked: 'broken' },
    ])
    expect((await get('/pypi/files/a/a-1.0-py3-none-any.whl')).body).toBe('wheel of a')
    expect(asked[0]!.accept).toContain('application/vnd.pypi.simple.v1+json')
  })

  test('there is no list of everything, and no strange name', async () => {
    const { get, asked } = doorOf(PYTHON, [pypi(null)])
    for (const path of ['/pypi/simple/', '/pypi/simple', '/pypi/simple/a/b', '/pypi/files/a/b/c.whl', '/pypi/files/a/x.sh', '/pypi/simple/-a/']) expect([path, (await get(path)).status >= 400]).toEqual([path, true])
    expect(asked).toEqual([])
  })
})

const MAVEN = 'https://maven.example.com/maven2'
const maven = (only: string[] | null): PackageSource => ({ kind: 'maven', address: MAVEN, only, hosts: [] })
const PARENT = `<project><modelVersion>4.0.0</modelVersion><groupId>com.example</groupId><artifactId>parent</artifactId><version>7</version>
  <properties><json.group>org.json</json.group><scala.version>2.13</scala.version></properties></project>`
const POM = `<?xml version="1.0"?><!-- <dependency><groupId>no</groupId><artifactId>comment</artifactId></dependency> --><project xmlns="http://maven.apache.org/POM/4.0.0">
  <parent><groupId>com.example</groupId><artifactId>parent</artifactId><version>7</version></parent><artifactId>shop</artifactId>
  <dependencies><dependency><groupId>\${project.groupId}</groupId><artifactId>parts</artifactId><version>1</version><exclusions><exclusion><groupId>no</groupId><artifactId>thanks</artifactId></exclusion></exclusions></dependency>
    <dependency><groupId>junit</groupId><artifactId>junit</artifactId><scope>test</scope></dependency><dependency><groupId>org.perhaps</groupId><artifactId>more</artifactId><optional>true</optional></dependency>
    <dependency><groupId>\${json.group}</groupId><artifactId>json_\${scala.version}</artifactId></dependency><dependency><groupId>org.known</groupId><artifactId>thing-\${not.known}</artifactId></dependency><dependency><groupId>\${not.known}</groupId><artifactId>all</artifactId></dependency></dependencies>
  <dependencyManagement><dependencies><dependency><groupId>org.managed</groupId><artifactId>only-a-version</artifactId></dependency><dependency><groupId>org.list</groupId><artifactId>versions</artifactId><type>pom</type><scope>import</scope></dependency></dependencies></dependencyManagement>
  <build><plugins><plugin><artifactId>maven-jar-plugin</artifactId></plugin><plugin><groupId>org.other</groupId><artifactId>builder</artifactId></plugin></plugins></build></project>`

describe('packages of Maven', () => {
  test('what a description needs', () => {
    const values = new Map()
    needsOfMaven(PARENT, values)
    expect(needsOfMaven(POM, values).sort()).toEqual(['com.example:parent', 'com.example:parts', 'org.apache.maven.plugins:maven-jar-plugin', 'org.json:json_2.13', 'org.known:thing-*', 'org.list:versions', 'org.other:builder'])
    // who only uses it does not build it
    expect(needsOfMaven(POM, values, false).sort()).toEqual(['com.example:parent', 'com.example:parts', 'org.json:json_2.13', 'org.known:thing-*', 'org.list:versions'])
    expect(needsOfMaven('<not xml', new Map())).toEqual([])
    expect(needsOfMaven('<project><properties><a>${b}</a><b>${a}</b></properties><dependencies><dependency><groupId>${a}</groupId><artifactId>x</artifactId></dependency></dependencies></project>')).toEqual([])
  })

  test('a package of the list with its parent and its parts, and the parts of Maven itself', async () => {
    const pages = {
      [`${MAVEN}/com/example/shop/2/shop-2.pom`]: POM, [`${MAVEN}/com/example/parent/7/parent-7.pom`]: PARENT, [`${MAVEN}/com/example/shop/2/shop-2.jar`]: 'the jar', [`${MAVEN}/com/example/shop/2/shop-2.jar.sha1`]: 'abc', [`${MAVEN}/com/example/parts/1/parts-1.jar`]: 'the parts',
      [`${MAVEN}/org/apache/maven/plugins/maven-metadata.xml`]: '<metadata/>', [`${MAVEN}/org/apache/maven/plugins/maven-clean-plugin/3/maven-clean-plugin-3.jar`]: 'clean', [`${MAVEN}/com/example/shop/maven-metadata.xml`]: '<metadata/>',
    }
    const { get, told, asked } = doorOf(pages, [maven(['com.example:shop'])])
    expect((await get('/maven/com/example/parts/1/parts-1.jar')).status).toBe(403)
    expect((await get('/maven/com/example/shop/2/shop-2.pom')).body).toBe(POM)
    for (const path of ['com/example/parent/7/parent-7.pom', 'com/example/shop/2/shop-2.jar', 'com/example/shop/2/shop-2.jar.sha1', 'com/example/parts/1/parts-1.jar', 'org/apache/maven/plugins/maven-metadata.xml', 'org/apache/maven/plugins/maven-clean-plugin/3/maven-clean-plugin-3.jar', 'com/example/shop/maven-metadata.xml']) expect([path, (await get(`/maven/${path}`)).status]).toEqual([path, 200])
    expect(told.map(({ name, version, because, kind }) => [kind, name, version, because])).toEqual([
      ['package_refused', 'com.example:parts', undefined, undefined], ['package', 'com.example:shop', '2', 'listed'], ['package', 'com.example:parts', '1', 'needed'], ['package', 'org.apache.maven.plugins:maven-clean-plugin', '3', 'needed'],
    ])
    const before = asked.length
    // no other name comes to the mirror, and none that is not written as one
    for (const path of ['org/evil/tool/1/tool-1.jar', 'org/evil/maven-metadata.xml', 'secret/of/customer/1/customer-1.pom', 'com/example/shop/2/other-2.jar', 'com/example/shop/2/shop 2.jar', 'a.jar', 'org/apache/mavenx/a/1/a-1.jar']) expect([path, (await get(`/maven/${encodeURI(path)}`)).status >= 400]).toEqual([path, true])
    expect(asked).toHaveLength(before)
  })
})

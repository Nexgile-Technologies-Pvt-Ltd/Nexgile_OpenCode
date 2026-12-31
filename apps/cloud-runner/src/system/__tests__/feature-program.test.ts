/**
 * MCH-5: what `infra/runner/system/feature.sh` fetches for the build of an environment, from a registry and a server made up
 * here. That real features install is tried in the image: `infra/runner/system-smoke.ts`.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const PROGRAM = join(import.meta.dir, '../../../../../infra/runner/system/feature.sh')
const digestOf = (data: string | Uint8Array) => `sha256:${createHash('sha256').update(data).digest('hex')}`

let root: string
let server: ReturnType<typeof Bun.serve>
let refusing: Bun.TCPSocketListener
let archive: Uint8Array
let manifest: string
const asked: Array<{ path: string; authorization: string | null }> = []

const archiveOf = (files: Record<string, string>): Uint8Array => {
  const dir = mkdtempSync(join(root, 'files-'))
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text)
  spawnSync('tar', ['-cf', `${dir}.tar`, '-C', dir, '.'])
  return readFileSync(`${dir}.tar`)
}
const manifestOf = (layer: Uint8Array, mediaType = 'application/vnd.devcontainers.layer.v1+tar') => JSON.stringify({ schemaVersion: 2, layers: [{ mediaType, digest: digestOf(layer), size: layer.length }] })

/** Runs it as the runner does, and gives what it printed. */
async function fetchIt(address: string, more: { env?: Record<string, string>; from?: string } = {}) {
  const folder = join(root, 'fetched')
  asked.length = 0
  const child = spawn('bash', [PROGRAM, address, folder, ...(more.from ? [more.from] : [])], { env: { PATH: process.env.PATH!, TMPDIR: root, CURL_CA_BUNDLE: join(root, 'cert.pem'), ...more.env } })
  let [out, err] = ['', '']
  child.stdout.on('data', (c: Buffer) => { out += c })
  child.stderr.on('data', (c: Buffer) => { err += c })
  const code = await new Promise((done) => child.on('close', done))
  return { code, out: out ? JSON.parse(out) as unknown : null, err: err.trim(), files: code === 0 ? readdirSync(folder).sort() : [] }
}

describe.if(process.platform === 'linux')('fetching a feature of Dev Containers', () => {
  const feature = { id: 'go', version: '1.2.3', options: { version: { default: 'latest' } } }
  const host = () => `localhost:${server.port}`

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'nx-feature-program-'))
    spawnSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost', '-keyout', join(root, 'key.pem'), '-out', join(root, 'cert.pem')])
    archive = archiveOf({ 'install.sh': 'echo hello', 'devcontainer-feature.json': JSON.stringify(feature) })
    manifest = manifestOf(archive)
    const empty = archiveOf({ 'devcontainer-feature.json': '{}' })
    server = Bun.serve({
      port: 0,
      tls: { key: readFileSync(join(root, 'key.pem')), cert: readFileSync(join(root, 'cert.pem')) },
      fetch(request) {
        const { pathname, search } = new URL(request.url)
        const authorization = request.headers.get('authorization')
        asked.push({ path: pathname + search, authorization })
        const [, , owner, , kind, what] = pathname.split('/')
        const signIn = (header: string) => new Response('{}', { status: 401, headers: { 'www-authenticate': header } })
        if (pathname === '/token') return Response.json(search.includes('private') && authorization !== 'Basic ZXZlOnNlY3JldA==' ? {} : { token: 'a-token' })
        if (pathname === '/feature.tgz') return new Response(archive)
        if (owner === 'open' || owner === 'private') {
          if (authorization !== 'Bearer a-token') return signIn(`Bearer realm="https://localhost:${server.port}/token",service="a registry",scope="x"`)
        } else if (owner === 'basic' && authorization !== 'Basic ZXZlOnNlY3JldA==') return signIn('Basic realm="x"')
        if (owner === 'broken') return new Response('', { status: 400 })
        if (kind === 'blobs') return new Response(owner === 'swapped' ? 'something else' : what === digestOf(empty) ? empty : archive)
        if (owner === 'image') return new Response(manifestOf(archive, 'application/vnd.oci.image.layer.v1.tar'))
        if (owner === 'empty') return new Response(manifestOf(empty))
        return what === '9' ? new Response('', { status: 404 }) : new Response(manifest)
      },
    })
    // The way out of a workspace that has not opened a host
    refusing = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data(socket) { socket.end('HTTP/1.1 403 Forbidden\r\n\r\n') } } })
  })
  afterAll(() => {
    void server.stop(true)
    refusing.stop(true)
    rmSync(root, { recursive: true, force: true })
  })

  test('from a registry that is open, with a token for everybody, or with a sign-in', async () => {
    const got = { code: 0, out: { digest: digestOf(manifest), feature }, err: '', files: ['devcontainer-feature.json', 'install.sh'] }
    expect(await fetchIt(`${host()}/plain/Go:1`)).toEqual(got)
    expect(asked.map((a) => a.path)).toEqual(['/v2/plain/go/manifests/1', `/v2/plain/go/blobs/${digestOf(archive)}`])
    expect(await fetchIt(`${host()}/open/go`)).toEqual(got)
    expect(asked.map((a) => a.path)).toEqual(['/v2/open/go/manifests/latest', '/token?service=a%20registry&scope=repository:open/go:pull', '/v2/open/go/manifests/latest', `/v2/open/go/blobs/${digestOf(archive)}`])
    const env = { DOCKER_AUTH_CONFIG: JSON.stringify({ auths: { [host()]: { auth: 'ZXZlOnNlY3JldA==' }, 'other.test': { auth: 'bm8=' } } }) }
    expect(await fetchIt(`${host()}/private/go:1`, { env })).toEqual(got)
    expect(await fetchIt(`${host()}/basic/go:1`, { env })).toEqual(got)
  })

  test('by its digest, and nothing else than that', async () => {
    expect(await fetchIt(`${host()}/plain/go:1@${digestOf(manifest)}`)).toMatchObject({ code: 0 })
    expect(asked[0]!.path).toBe(`/v2/plain/go/manifests/${digestOf(manifest)}`)
    const other = digestOf('other')
    expect((await fetchIt(`${host()}/plain/go@${other}`)).err).toBe(`${host()}/plain/go@${other}: its registry sent something else than what the digest names.`)
    expect((await fetchIt(`${host()}/swapped/go:1`)).err).toEndWith('its files are not what the registry says they are.')
  })

  test('from an address, and from a folder of the repository', async () => {
    expect(await fetchIt(`https://${host()}/feature.tgz`)).toEqual({ code: 0, out: { digest: digestOf(archive), feature }, err: '', files: ['devcontainer-feature.json', 'install.sh'] })
    const own = join(root, 'own')
    mkdirSync(own)
    writeFileSync(join(own, 'install.sh'), 'x')
    writeFileSync(join(own, 'devcontainer-feature.json'), '{"id":"own"}')
    expect(await fetchIt('./', { from: own })).toMatchObject({ code: 0, out: { feature: { id: 'own' } }, files: ['devcontainer-feature.json', 'install.sh'] })
    expect(await fetchIt('./', { from: join(root, 'nowhere') })).toMatchObject({ code: 1, err: './: the repository has no such folder.' })
  })

  test('what goes wrong is one sentence, and nothing stays behind', async () => {
    for (const [name, says] of [
      ['plain/go:9', 'there is no version "9" of it, or no such feature.'],
      ['private/go:1', 'its registry wants a sign-in, or there is no such feature. A sign-in is given as the secret DOCKER_AUTH_CONFIG, marked "also for builds" and named under "secrets" in .nexgile/environment.yaml.'],
      ['basic/go:1', 'its registry wants a sign-in, or there is no such feature. A sign-in is given as the secret DOCKER_AUTH_CONFIG, marked "also for builds" and named under "secrets" in .nexgile/environment.yaml.'],
      ['image/go:1', 'this is not a feature of Dev Containers.'],
      ['empty/go:1', 'it has no install.sh.'],
      ['broken/go:1', 'its registry answered 400.'],
    ] as const) expect(await fetchIt(`${host()}/${name}`)).toMatchObject({ code: 1, out: null, err: `${host()}/${name}: ${says}` })
    expect(await fetchIt('go')).toMatchObject({ code: 1, err: 'go: this is not the address of a feature.' })
    expect(readdirSync(root).filter((name) => name.startsWith('tmp.'))).toEqual([])
  })

  test('a host that is not on the list is named, and one that does not answer is worth another try', async () => {
    const env = { HTTPS_PROXY: `http://127.0.0.1:${refusing.port}`, NO_PROXY: '' }
    expect(await fetchIt('ghcr.io/devcontainers/features/go:1', { env })).toMatchObject({ code: 1, err: 'ghcr.io/devcontainers/features/go:1: this workspace does not reach ghcr.io. Whoever may change it opens it under Settings, Network access ("GitHub Container Registry").' })
    expect(await fetchIt('registry.acme.test/f/go:1', { env })).toMatchObject({ code: 1, err: 'registry.acme.test/f/go:1: this workspace does not reach registry.acme.test. Whoever may change it opens it under Settings, Network access.' })
    expect(await fetchIt('localhost:1/f/go:1')).toMatchObject({ code: 3 })
    expect(existsSync(join(root, 'fetched/install.sh'))).toBe(false)
  })
})

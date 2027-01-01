/** What the command asks and tells the four registries (RDY-5). Each is changed by its own program where it has one, and what is there already is never sent again. */
import { createHash } from 'node:crypto'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { zipSync } from 'fflate'
import { filesIn } from './archive.ts'
import { gpgPath, run } from './build.ts'
import { tokenOfRun } from './gate.ts'
import { type Library, type RegistryId, REPOSITORY_URL, type Version } from './packages.ts'

/** Where the registries are. */
export interface Places {
  npm: string
  pypi: { upload: string; simple: string; about: string }
  maven: { portal: string; repository: string; search: string | null }
  nuget: { index: string; files: string; about: string; publish: string; token: string }
  /** The real ones: what goes there stays, and gets a proof of where it was built. */
  isPublic: boolean
}
export const PUBLIC: Places = {
  npm: 'https://registry.npmjs.org',
  pypi: { upload: 'https://upload.pypi.org/legacy/', simple: 'https://pypi.org/simple/', about: 'https://pypi.org/pypi/' },
  maven: { portal: 'https://central.sonatype.com', repository: 'https://repo1.maven.org/maven2', search: 'https://central.sonatype.com/solrsearch/select' },
  nuget: { index: 'https://api.nuget.org/v3/index.json', files: 'https://api.nuget.org/v3-flatcontainer/', about: 'https://api.nuget.org/v3/registration5-gz-semver2/', publish: 'https://www.nuget.org/api/v2/package', token: 'https://www.nuget.org/api/v2/token' },
  isPublic: true,
}
/** The made-up ones of `made-up/server.ts`. */
export const placesAt = (address: string): Places => ({
  npm: `${address}/npm`,
  pypi: { upload: `${address}/pypi/legacy/`, simple: `${address}/pypi/simple/`, about: `${address}/pypi/pypi/` },
  maven: { portal: `${address}/maven`, repository: `${address}/maven/maven2`, search: null },
  nuget: { index: `${address}/nuget/v3/index.json`, files: `${address}/nuget/v3-flatcontainer/`, about: `${address}/nuget/v3/registration/`, publish: `${address}/nuget/api/v2/package`, token: `${address}/nuget/api/v2/token` },
  isPublic: false,
})

type Env = Readonly<Record<string, string | undefined>>
/** Who asks, as the environment of the job says it. Without a token of a registry the job shows the token of its run. */
export interface Keys {
  npm?: string
  pypi?: string
  /** `name:password` of a token of the portal, in Base64. Maven Central has no trusted publishing. */
  maven?: string
  nuget?: string
  nugetUser?: string
  /** The private key for the signatures of Maven Central, as text, and its password. */
  gpgKey?: string
  gpgPassword?: string
}
export const keysOf = (env: Env): Keys => ({
  npm: env.NPM_TOKEN || undefined, pypi: env.PYPI_TOKEN || undefined, nuget: env.NUGET_API_KEY || undefined, nugetUser: env.NUGET_USER || undefined, gpgKey: env.MAVEN_GPG_KEY || undefined, gpgPassword: env.MAVEN_GPG_PASSPHRASE || undefined,
  maven: env.MAVEN_CENTRAL_USERNAME && env.MAVEN_CENTRAL_PASSWORD ? Buffer.from(`${env.MAVEN_CENTRAL_USERNAME}:${env.MAVEN_CENTRAL_PASSWORD}`).toString('base64') : undefined,
})

/**
 * What a registry has of a version.
 * - `free`: nobody has the name. `new`: it is ours, without this version. `taken`: the name belongs to somebody else.
 * - `same`: every file is there, byte for byte. `partly`: some are. `other`: the version is there with something else in it.
 */
export type Standing = { is: 'free' | 'new' | 'taken' | 'same' | 'other' } | { is: 'partly'; missing: string[] }

const TRIES = 4
/** Asks again when the registry is busy. */
async function ask(url: string, init: RequestInit = {}): Promise<Response> {
  for (let tries = 1; ; tries += 1) {
    const answer = await fetch(url, { ...init, signal: AbortSignal.timeout(60_000) })
    if (tries === TRIES || (answer.status !== 429 && answer.status < 500)) return answer
    await answer.body?.cancel()
    await Bun.sleep(Math.min(Number(answer.headers.get('retry-after')) || tries, 10) * 1_000)
  }
}
const digest = (kind: string, bytes: Uint8Array, as: 'hex' | 'base64' = 'hex'): string => createHash(kind).update(bytes).digest(as)
const fail = (what: string, answer: Response): never => {
  throw new Error(`${what} could not be asked: it answers ${answer.status}`)
}
const isOurs = (address: unknown): boolean => typeof address === 'string' && address.toLowerCase().includes(REPOSITORY_URL.replace('https://', '').toLowerCase())

/** nuget.org puts its signature into each file. Without it the file holds what was sent. */
function contentsOfNupkg(bytes: Uint8Array): string {
  return [...filesIn('a.nupkg', bytes)].filter(([name]) => name !== '.signature.p7s').map(([name, inside]) => `${name} ${digest('sha256', inside)}`).sort().join('\n')
}

export async function standingOf(library: Library, version: Version, files: readonly string[], places: Places): Promise<Standing> {
  const local = files.map((path) => ({ name: basename(path), bytes: new Uint8Array(readFileSync(path)) }))
  switch (library.registry) {
    case 'npm': {
      const answer = await ask(`${places.npm}/${library.name.replace('/', '%2f')}`)
      if (answer.status === 404) return { is: 'free' }
      if (!answer.ok) fail('npm', answer)
      const { versions = {} } = (await answer.json()) as { versions?: Record<string, { repository?: { url?: string }; dist: { integrity: string } }> }
      const [there, newest] = [versions[version.text], Object.values(versions).at(-1)]
      if (newest && !isOurs(newest.repository?.url)) return { is: 'taken' }
      if (!there) return { is: 'new' }
      return { is: local.length === 0 || there.dist.integrity === `sha512-${digest('sha512', local[0]!.bytes, 'base64')}` ? 'same' : 'other' }
    }
    case 'pypi': {
      const answer = await ask(`${places.pypi.simple}${library.name}/`, { headers: { accept: 'application/vnd.pypi.simple.v1+json' } })
      if (answer.status === 404) return { is: 'free' }
      if (!answer.ok) fail('PyPI', answer)
      const page = (await answer.json()) as { files: Array<{ filename: string; hashes: { sha256: string } }> }
      const about = await ask(`${places.pypi.about}${library.name}/json`)
      if (!about.ok) fail('PyPI', about)
      const { info } = (await about.json()) as { info: { project_urls: Record<string, string> | null } }
      if (!Object.values(info.project_urls ?? {}).some(isOurs)) return { is: 'taken' }
      const there = page.files.filter(({ filename }) => filename.includes(`-${version.python}-`) || filename.endsWith(`-${version.python}.tar.gz`))
      if (there.length === 0) return { is: 'new' }
      const others = there.filter(({ filename, hashes }) => local.some(({ name, bytes }) => name === filename && digest('sha256', bytes) !== hashes.sha256))
      const missing = local.filter(({ name }) => !there.some(({ filename }) => filename === name)).map(({ name }) => name)
      return others.length > 0 ? { is: 'other' } : missing.length > 0 ? { is: 'partly', missing } : { is: 'same' }
    }
    case 'maven': {
      const [group, artifact] = library.name.split(':') as [string, string]
      const at = `${places.maven.repository}/${group.replaceAll('.', '/')}/${artifact}/${version.text}/${artifact}-${version.text}.pom`
      const answer = await ask(at)
      if (answer.ok) {
        const pom = local.find(({ name }) => name.endsWith('.pom'))
        return { is: pom === undefined || digest('sha256', pom.bytes) === digest('sha256', new Uint8Array(await answer.arrayBuffer())) ? 'same' : 'other' }
      }
      if (answer.status !== 404) {
        // it turns away whoever asks for what is not there too often, and its search still answers
        if (places.maven.search === null) fail('Maven Central', answer)
        const found = await ask(`${places.maven.search}?q=${encodeURIComponent(`g:${group} AND a:${artifact} AND v:${version.text}`)}&rows=1&wt=json`)
        if (!found.ok) fail('Maven Central', answer)
        if (((await found.json()) as { response: { numFound: number } }).response.numFound > 0) return { is: 'other' }
      }
      // the group belongs to whoever has the domain, so nobody else can take the name
      return { is: 'new' }
    }
    case 'nuget': {
      const [id, text] = [library.name.toLowerCase(), version.text.toLowerCase()]
      const answer = await ask(`${places.nuget.files}${id}/index.json`)
      if (answer.status === 404) return { is: 'free' }
      if (!answer.ok) fail('NuGet', answer)
      const about = await ask(`${places.nuget.about}${id}/index.json`)
      if (about.ok) {
        const { items } = (await about.json()) as { items: Array<{ items?: Array<{ catalogEntry: { projectUrl?: string } }> }> }
        const newest = items.at(-1)?.items?.at(-1)
        if (newest && !isOurs(newest.catalogEntry.projectUrl)) return { is: 'taken' }
      }
      if (!((await answer.json()) as { versions: string[] }).versions.includes(text)) return { is: 'new' }
      if (local.length === 0) return { is: 'same' }
      const there = await ask(`${places.nuget.files}${id}/${text}/${id}.${text}.nupkg`)
      if (!there.ok) fail('NuGet', there)
      return { is: contentsOfNupkg(new Uint8Array(await there.arrayBuffer())) === contentsOfNupkg(local[0]!.bytes) ? 'same' : 'other' }
    }
  }
}

export interface PublishOptions {
  places: Places
  keys: Keys
  env?: Env
  /** How long to wait between two questions to a registry that is still looking at the files. */
  waitMs?: number
}

const PROOF_OF_PYPI = 'pypi-attestations==0.0.32'

/** A key for this package and this run: https://docs.npmjs.com/trusted-publishers. The program of npm asks for it by itself only from 11.5.1 on, and never at a registry on this machine. */
async function keyOfNpm(address: string, name: string, env: Env): Promise<string> {
  const answer = await fetch(`${address}/-/npm/v1/oidc/token/exchange/package/${name.replace('/', '%2f')}`, { method: 'POST', headers: { authorization: `Bearer ${await tokenOfRun(`npm:${new URL(address).hostname}`, env)}` }, signal: AbortSignal.timeout(60_000) })
  if (!answer.ok) throw new Error(`npm does not trust this run (${answer.status}): ${(await answer.text()).slice(0, 500)}`)
  return ((await answer.json()) as { token: string }).token
}

/** A key for this run and a quarter of an hour: https://docs.pypi.org/trusted-publishers/using-a-publisher/ */
async function keyOfPypi(host: string, env: Env): Promise<string> {
  const { audience } = (await (await ask(`${host}/_/oidc/audience`)).json()) as { audience: string }
  const answer = await fetch(`${host}/_/oidc/mint-token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: await tokenOfRun(audience, env) }), signal: AbortSignal.timeout(60_000) })
  if (!answer.ok) throw new Error(`PyPI does not trust this run (${answer.status}): ${(await answer.text()).slice(0, 500)}`)
  return ((await answer.json()) as { token: string }).token
}

const SEND: Record<RegistryId, (library: Library, version: Version, files: string[], options: Required<Pick<PublishOptions, 'env' | 'waitMs'>> & PublishOptions) => Promise<void>> = {
  async npm(library, version, [file], { places, keys, env }) {
    const folder = mkdtempSync(join(tmpdir(), 'nexgile-npm-'))
    try {
      const host = places.npm.replace(/^https?:/, '')
      // a file of its own: the settings of a person on this machine have nothing to do with it
      writeFileSync(join(folder, 'npmrc'), `${host}/:_authToken=\${NEXGILE_NPM_TOKEN}\n`, { mode: 0o600 })
      const key = keys.npm ?? (await keyOfNpm(places.npm, library.name, env))
      const answer = await ask(`${places.npm}/${library.name.replace('/', '%2f')}`)
      const there = answer.ok ? Object.keys(((await answer.json()) as { versions: object }).versions) : []
      const isNewest = !there.some((one) => !one.includes('-') && Bun.semver.order(one, version.text) > 0)
      // whoever installs without a version gets "latest": no preview, and no repair of an older line
      const tag = version.isPreview ? 'next' : isNewest ? 'latest' : `v${version.text.split('.').slice(0, 2).join('.')}`
      await run(['npm', 'publish', file!, '--registry', `${places.npm}/`, '--access', 'public', '--tag', tag, `--provenance=${places.isPublic}`, '--ignore-scripts', '--loglevel=error', '--userconfig', join(folder, 'npmrc')], { cwd: folder, env: { ...env, NEXGILE_NPM_TOKEN: key, npm_config_cache: join(folder, 'cache') }, hide: [key] })
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  },
  async pypi(library, version, files, { places, keys, env }) {
    const folder = mkdtempSync(join(tmpdir(), 'nexgile-pypi-'))
    try {
      for (const file of files) copyFileSync(file, join(folder, basename(file)))
      const sent = files.map((file) => join(folder, basename(file)))
      // https://docs.pypi.org/attestations/producing-attestations/
      if (places.isPublic) await run(['uvx', '--from', PROOF_OF_PYPI, 'pypi-attestations', 'sign', ...sent], { cwd: folder, env })
      const attested = places.isPublic ? sent.map((file) => `${file}.publish.attestation`) : []
      const key = keys.pypi ?? (await keyOfPypi(new URL(places.pypi.upload).origin, env))
      await run(['uv', 'publish', '--no-config', '--publish-url', places.pypi.upload, '--check-url', places.pypi.simple, '--trusted-publishing', 'never', ...sent, ...attested], { cwd: folder, env: { ...env, UV_PUBLISH_TOKEN: key }, hide: [key] })
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  },
  async maven(library, version, files, { places, keys, waitMs }) {
    if (keys.maven === undefined || keys.gpgKey === undefined) throw new Error('Maven Central needs a token of the portal (MAVEN_CENTRAL_USERNAME, MAVEN_CENTRAL_PASSWORD) and a key for the signatures (MAVEN_GPG_KEY)')
    const [group, artifact] = library.name.split(':') as [string, string]
    const headers = { authorization: `Bearer ${keys.maven}` }
    const portal = async (method: string, path: string, body?: FormData): Promise<string> => {
      const answer = await fetch(`${places.maven.portal}/api/v1/publisher${path}`, { method, headers, ...(body && { body }), signal: AbortSignal.timeout(300_000) })
      if (!answer.ok) throw new Error(`Maven Central answers ${answer.status}: ${(await answer.text()).slice(0, 500)}`)
      return await answer.text()
    }
    // the repository shows a version only half an hour later, and the portal knows it at once
    if ((JSON.parse(await portal('GET', `/published?namespace=${group}&name=${artifact}&version=${encodeURIComponent(version.text)}`)) as { published: boolean }).published) return
    const bundle = await bundleOf(`${group.replaceAll('.', '/')}/${artifact}/${version.text}`, files, keys.gpgKey, keys.gpgPassword)
    const form = new FormData()
    form.set('bundle', new Blob([bundle as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }), `${artifact}-${version.text}.zip`)
    const id = (await portal('POST', `/upload?name=${encodeURIComponent(`${library.name}:${version.text}`)}&publishingType=USER_MANAGED`, form)).trim()
    for (let asked = 0; ; asked += 1) {
      const { deploymentState: state, errors } = JSON.parse(await portal('POST', `/status?id=${encodeURIComponent(id)}`)) as { deploymentState: string; errors?: Record<string, string[]> }
      if (state === 'PUBLISHED') return
      if (state === 'FAILED') {
        await portal('DELETE', `/deployment/${id}`)
        throw new Error(`Maven Central does not take it: ${Object.values(errors ?? {}).flat().join('; ')}`)
      }
      if (state === 'VALIDATED') await portal('POST', `/deployment/${id}`)
      if (asked * waitMs > 40 * 60_000) throw new Error(`Maven Central still says ${state} after 40 minutes. The deployment is ${id}: look at https://central.sonatype.com/publishing/deployments, and run this again when it is over`)
      await Bun.sleep(waitMs)
    }
  },
  async nuget(_library, _version, [file], { places, keys, env }) {
    let key = keys.nuget
    if (key === undefined) {
      if (keys.nugetUser === undefined) throw new Error('NuGet needs the name of the profile that has the policy for trusted publishing (NUGET_USER)')
      // https://learn.microsoft.com/nuget/nuget-org/trusted-publishing
      const answer = await fetch(places.nuget.token, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${await tokenOfRun('https://www.nuget.org', env)}` }, body: JSON.stringify({ username: keys.nugetUser, tokenType: 'ApiKey' }), signal: AbortSignal.timeout(60_000) })
      if (!answer.ok) throw new Error(`NuGet does not trust this run (${answer.status}): ${(await answer.text()).slice(0, 300)}`)
      key = ((await answer.json()) as { apiKey: string }).apiKey
    }
    const form = new FormData()
    form.set('package', new Blob([readFileSync(file!)], { type: 'application/octet-stream' }), basename(file!))
    const answer = await fetch(places.nuget.publish, { method: 'PUT', headers: { 'x-nuget-apikey': key, 'x-nuget-protocol-version': '4.1.0' }, body: form, signal: AbortSignal.timeout(300_000) })
    if (!answer.ok) throw new Error(`NuGet answers ${answer.status}: ${(await answer.text()).replaceAll(key, '…').slice(0, 300) || answer.statusText}`)
  },
}

/** Everything that Maven Central wants, in the folders of its repository: https://central.sonatype.org/publish/publish-portal-upload/ */
export async function bundleOf(folder: string, files: readonly string[], key: string, password = ''): Promise<Uint8Array> {
  const home = mkdtempSync(join(tmpdir(), 'nexgile-gpg-'))
  const gpg = (...args: string[]): Promise<string> => run(['gpg', '--homedir', gpgPath(home), '--batch', '--yes', '--pinentry-mode', 'loopback', '--passphrase-file', gpgPath(join(home, 'password')), ...args], { cwd: home })
  try {
    writeFileSync(join(home, 'password'), password, { mode: 0o600 })
    writeFileSync(join(home, 'key.asc'), key, { mode: 0o600 })
    await gpg('--import', gpgPath(join(home, 'key.asc')))
    const entries: Record<string, Uint8Array> = {}
    for (const file of files) {
      const [name, bytes, signature] = [basename(file), new Uint8Array(readFileSync(file)), join(home, 'signature.asc')]
      await gpg('--armor', '--detach-sign', '--output', gpgPath(signature), gpgPath(file))
      entries[`${folder}/${name}`] = bytes
      entries[`${folder}/${name}.asc`] = new Uint8Array(readFileSync(signature))
      for (const kind of ['md5', 'sha1', 'sha256', 'sha512']) entries[`${folder}/${name}.${kind}`] = new TextEncoder().encode(digest(kind, bytes))
    }
    return zipSync(entries)
  } finally {
    // the agent of gpg keeps the folder open
    Bun.spawnSync(['gpgconf', '--homedir', gpgPath(home), '--kill', 'all'], { stdout: 'ignore', stderr: 'ignore' })
    rmSync(home, { recursive: true, force: true })
  }
}

export type Sent = 'sent' | 'was there'

/** Sends one library, or finds that it is there already. A version that is there with something else in it is never replaced. */
export async function publishLibrary(library: Library, version: Version, files: string[], options: PublishOptions): Promise<Sent> {
  const standing = await standingOf(library, version, files, options.places)
  if (standing.is === 'same') return 'was there'
  if (standing.is === 'taken') throw new Error(`${library.name} belongs to somebody else at ${library.registry}`)
  if (standing.is === 'other') throw new Error(`${library.name} ${version.text} is there already, and it holds something else. A version never changes: take the next one`)
  await SEND[library.registry](library, version, files, { env: process.env, waitMs: 10_000, ...options })
  return 'sent'
}

export interface Mark {
  /** Null: nothing at this registry can say it. */
  isMarked: boolean | null
  /** What a person still has to do, or what holds there. */
  says: string
}

/** Whether a registry says that a version is wrong. */
export async function isMarkedAt(library: Library, version: Version, places: Places): Promise<boolean | null> {
  if (library.registry === 'npm') {
    const answer = await ask(`${places.npm}/${library.name.replace('/', '%2f')}`)
    return answer.ok && Boolean(((await answer.json()) as { versions: Record<string, { deprecated?: string }> }).versions[version.text]?.deprecated)
  }
  if (library.registry === 'pypi') {
    const answer = await ask(`${places.pypi.simple}${library.name}/`, { headers: { accept: 'application/vnd.pypi.simple.v1+json' } })
    if (!answer.ok) return false
    const files = ((await answer.json()) as { files: Array<{ filename: string; yanked: boolean | string }> }).files.filter(({ filename }) => filename.includes(`-${version.python}-`) || filename.endsWith(`-${version.python}.tar.gz`))
    return files.length > 0 && files.every(({ yanked }) => yanked !== false)
  }
  if (library.registry === 'maven') return null
  const answer = await ask(`${places.nuget.about}${library.name.toLowerCase()}/index.json`)
  if (!answer.ok) return false
  const { items } = (await answer.json()) as { items: Array<{ '@id': string; items?: Array<{ catalogEntry: { version: string; listed?: boolean } }> }> }
  const pages = await Promise.all(items.map(async (page) => page.items ?? ((await (await ask(page['@id'])).json()) as { items: Array<{ catalogEntry: { version: string; listed?: boolean } }> }).items))
  return pages.flat().find(({ catalogEntry }) => catalogEntry.version.toLowerCase() === version.text.toLowerCase())?.catalogEntry.listed === false
}

/** Marks a version as wrong, as far as the registry lets a program do it. What is there stays there, so that nobody's build breaks. */
export async function markWrong(library: Library, version: Version, why: string, { places, keys }: PublishOptions): Promise<Mark> {
  const isMarked = await isMarkedAt(library, version, places)
  if (isMarked) return { isMarked, says: 'is marked already' }
  switch (library.registry) {
    case 'npm': {
      if (keys.npm === undefined) return { isMarked, says: `run: npm deprecate ${library.name}@${version.text} ${JSON.stringify(why)}` }
      const folder = mkdtempSync(join(tmpdir(), 'nexgile-npm-'))
      try {
        writeFileSync(join(folder, 'npmrc'), `${places.npm.replace(/^https?:/, '')}/:_authToken=\${NEXGILE_NPM_TOKEN}\n`, { mode: 0o600 })
        await run(['npm', 'deprecate', `${library.name}@${version.text}`, why, '--registry', `${places.npm}/`, '--userconfig', join(folder, 'npmrc')], { cwd: folder, env: { NEXGILE_NPM_TOKEN: keys.npm, npm_config_cache: join(folder, 'cache') }, hide: [keys.npm] })
      } finally {
        rmSync(folder, { recursive: true, force: true })
      }
      return { isMarked: await isMarkedAt(library, version, places), says: 'npm warns whoever installs it' }
    }
    case 'pypi':
      return { isMarked, says: `PyPI lets only a person do it: https://pypi.org/manage/project/${library.name}/release/${version.python}/, Options, Yank, with the reason "${why}"` }
    case 'maven':
      return { isMarked, says: 'Maven Central changes and marks nothing. Release the next version, and the list of our own says that this one is wrong' }
    case 'nuget': {
      const page = `https://www.nuget.org/packages/${library.name}/${version.text}/Manage`
      if (keys.nuget === undefined) return { isMarked, says: `take it off the list and deprecate it at ${page}, with the reason "${why}"` }
      const answer = await fetch(`${places.nuget.publish}/${library.name}/${version.text}`, { method: 'DELETE', headers: { 'x-nuget-apikey': keys.nuget }, signal: AbortSignal.timeout(60_000) })
      if (!answer.ok) throw new Error(`NuGet answers ${answer.status}: ${(await answer.text()).replaceAll(keys.nuget, '…').slice(0, 300)}`)
      return { isMarked: await isMarkedAt(library, version, places), says: `it is on no list any more. The reason is written by a person: ${page}, Deprecation` }
    }
  }
}

/**
 * The releases of the program: which one is the newest, and one of them on this computer, unpacked and checked. They lie beside those of the desktop
 * app (docs/release.md), with one signed list of checksums for all files. The list and its signature are read before anything big is fetched, so that
 * a release that somebody else put there costs nobody a download.
 */
import { createHash } from 'node:crypto'
import { createWriteStream, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { getNexgileReleasesUrl, getNexgileUpdateFeedUrl, type NexgileUpdateChannel } from '@nexgile/shared/nexgile-services'
import type { VersionManifest } from '@nexgile/shared/version/manifest'
import { fetchSignedList } from '@nexgile/shared/version/update-verify'
import { VERSION } from '../version'

export class UpdateError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UpdateError'
  }
}

export interface Places {
  /** `linux-x64` */
  system: string
  keysDir: string
  /** A proxy that the person set in the app; those of the environment the runtime takes by itself */
  proxy?: string
  /** No byte for so long: the connection is dead */
  stallMs?: number
}

const TIMEOUT_MS = 30_000

function fetching({ proxy }: Places): typeof fetch {
  return ((url: string, init?: RequestInit) => fetch(url, { ...init, headers: { 'User-Agent': `nexgile/${VERSION}` }, ...(proxy ? { proxy } : {}) })) as typeof fetch
}

const why = (error: unknown): string => (error instanceof Error ? error.message : String(error)).replace(/[.?!\s]+$/, '')

async function read(url: string, places: Places): Promise<Response> {
  let answer: Response
  try {
    answer = await fetching(places)(url, { cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch (error) {
    throw new UpdateError(`${new URL(url).host} does not answer: ${why(error)}. Nothing was changed.`)
  }
  return answer
}

export interface Release { version: string; file: string; size: number; notes?: string }

const VERSION_WORDS = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/

/** `wanted`: a version, or the channel whose newest one it shall be. Null when there is none. */
export async function findRelease(wanted: { version: string } | { channel: NexgileUpdateChannel }, places: Places): Promise<Release | null> {
  const folder = 'version' in wanted ? `${getNexgileReleasesUrl()}/${encodeURIComponent(wanted.version)}` : getNexgileUpdateFeedUrl(wanted.channel).replace(/\/+$/, '')
  const answer = await read(`${folder}/manifest.json`, places)
  // A host that does not list its files says 403 for one that is not there
  if (answer.status === 404 || answer.status === 403) return null
  if (!answer.ok) throw new UpdateError(`${new URL(folder).host} answered ${answer.status}. Nothing was changed; try it again later.`)
  const manifest = await answer.json().catch(() => null) as Partial<VersionManifest> | null
  if (!manifest || typeof manifest.version !== 'string' || !VERSION_WORDS.test(manifest.version)) throw new UpdateError(`${new URL(folder).host} gave no list of a release. Nothing was changed.`)
  if ('version' in wanted && manifest.version !== wanted.version) throw new UpdateError(`${new URL(folder).host} gave ${manifest.version} for ${wanted.version}. Nothing was changed.`)
  const found = manifest.binaries?.[`terminal-${places.system}`]
  if (!found || !/^nexgile-[a-z0-9-]+\.(?:tar\.gz|zip)$/.test(found.filename ?? '')) {
    throw new UpdateError(`Version ${manifest.version} has no program for the terminal on ${places.system}. Nothing was changed.`)
  }
  return { version: manifest.version, file: found.filename!, size: found.size, ...(typeof manifest.notes === 'string' ? { notes: manifest.notes } : {}) }
}

/** The team stopped the newest release because of a fault: the desktop app offers it to nobody then, and nor does the program. */
export async function isStopped(channel: NexgileUpdateChannel, version: string, places: Places): Promise<boolean> {
  const [platform, arch] = places.system.split('-')
  const name = platform === 'darwin' ? 'latest-mac.yml' : platform === 'win32' ? 'latest.yml' : arch === 'x64' ? 'latest-linux.yml' : `latest-linux-${arch}.yml`
  const answer = await read(`${getNexgileUpdateFeedUrl(channel).replace(/\/+$/, '')}/${name}`, places)
  if (!answer.ok) return false
  const feed = await answer.text()
  return new RegExp(`^version: ['"]?${version.replaceAll('.', '\\.')}['"]?$`, 'm').test(feed) && /^stagingPercentage: ['"]?0['"]?$/m.test(feed)
}

const NOT_OURS = 'It may not come from Nexgile, so it is not installed. Nothing was changed.'

/** Fetches the release into `folder` and unpacks it there. Returns the folder of the program. */
export async function fetchRelease({ version, file }: Release, folder: string, places: Places, onProgress: (done: number, size: number) => void = () => {}): Promise<string> {
  const releasesUrl = getNexgileReleasesUrl()
  const list = await fetchSignedList({ version, releasesUrl, keysDir: places.keysDir, fetch: fetching(places) })
  if (!list.ok) {
    if (list.detail.startsWith('no update key')) {
      throw new UpdateError('This program was built without the key that an update is checked with, so it cannot update itself. The install script of the download page fetches the newest version.')
    }
    throw new UpdateError(list.reason === 'list-missing'
      ? `The checksums of version ${version} could not be read (${list.detail}). Nothing was changed; try it again later.`
      : `The checksums of version ${version} have no signature of ours. ${NOT_OURS}`)
  }
  const expected = list.sums.get(file)
  if (!expected) throw new UpdateError(`${file} is not in the signed list of version ${version}. ${NOT_OURS}`)

  mkdirSync(folder, { recursive: true })
  const to = join(folder, file)
  const actual = await download(`${releasesUrl}/${encodeURIComponent(version)}/${encodeURIComponent(file)}`, to, places, onProgress)
  if (actual !== expected) throw new UpdateError(`${file} is not the file of the signed list. ${NOT_OURS}`)
  await unpack(to, folder)
  return join(folder, 'nexgile')
}

async function download(url: string, to: string, places: Places, onProgress: (done: number, size: number) => void): Promise<string> {
  const { stallMs = TIMEOUT_MS } = places
  const cut = new AbortController()
  const { host } = new URL(url)
  let timer = setTimeout(() => cut.abort(), stallMs)
  const hash = createHash('sha256')
  const out = createWriteStream(to, { flags: 'wx' })
  const failed = new Promise<never>((_done, fail) => { out.on('error', fail) })
  failed.catch(() => {})
  try {
    const answer = await fetching(places)(url, { signal: cut.signal })
    if (!answer.ok || !answer.body) throw new Error(`it answered ${answer.status}`)
    const size = Number(answer.headers.get('content-length')) || 0
    let done = 0
    for await (const part of answer.body) {
      clearTimeout(timer)
      timer = setTimeout(() => cut.abort(), stallMs)
      hash.update(part)
      done += part.byteLength
      if (!out.write(part)) await Promise.race([new Promise((ready) => { out.once('drain', ready) }), failed])
      onProgress(done, size)
    }
    await Promise.race([new Promise<void>((ready) => { out.end(ready) }), failed])
    return hash.digest('hex')
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    if (code === 'ENOSPC') throw new UpdateError('There is no room on the disk for the new version. Nothing was changed.')
    if (code === 'EACCES' || code === 'EROFS') throw new UpdateError(`${to} cannot be written. Nothing was changed.`)
    throw new UpdateError(`${host} did not give the whole file: ${cut.signal.aborted ? `nothing came for ${Math.round(stallMs / 1000)} seconds` : why(error)}. Nothing was changed; try it again.`)
  } finally {
    clearTimeout(timer)
    out.destroy()
  }
}

/** Windows has a tar too, which reads zip files. A tar of somebody else in the PATH may not. */
async function unpack(file: string, folder: string): Promise<void> {
  const tar = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar'
  const made = Bun.spawn([tar, '-xf', file, '-C', folder], { stdin: 'ignore', stdout: 'ignore', stderr: 'pipe' })
  const [err, code] = await Promise.all([new Response(made.stderr).text(), made.exited])
  if (code !== 0) throw new UpdateError(`The new version could not be unpacked: ${err.trim().split('\n').at(-1) ?? `tar ended with ${code}`}. Nothing was changed.`)
}

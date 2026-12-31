/**
 * `nexgile update [version] [--check]`: the newest version, or the one that was named, in place of this one. An older one is the way back.
 *
 * The chats, keys and settings stay as they are. An engine that works goes on with the version that it began with, and the next one is new.
 */
import { accessSync, closeSync, constants, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { readEndpoint } from '@nexgile/server-core/bootstrap/engine-endpoint'
import { askForRoom } from '@nexgile/server-core/bootstrap/take-place'
import { getUpdateChannelState } from '@nexgile/shared/config'
// Reads what the organisation set on this computer, which the state of the channel then knows
import '@nexgile/shared/managed-settings'
import { getNexgileDownloadUrl, terminalInstallCommand } from '@nexgile/shared/nexgile-services'
import { compareVersions } from '@nexgile/shared/version/manifest'
import type { Args } from '../args'
import { UsageError } from '../args'
import { INSTALL } from '../engine/name'
import { installedLib, proxyOf } from '../engine/start'
import { EXIT, type ExitCode } from '../exit-codes'
import type { Output } from '../output'
import { fetchRelease, findRelease, isStopped, UpdateError, type Places, type Release } from '../update/release'
import { installedAs, versionsIn, type Installed } from '../update/place'
import { VERSION } from '../version'

/** Another way brought the program here, and only that one keeps its own book in order. */
const OTHER_WAY: Record<Exclude<Installed['kind'], 'own'>, (system: string) => string> = {
  brew: () => 'Homebrew installed this program, and updates it: brew upgrade --cask nexgile',
  winget: () => 'winget installed this program, and updates it: winget upgrade Nexgile.Terminal',
  unpacked: (system) => `This program was unpacked by hand, so it is updated by hand too: ${getNexgileDownloadUrl()} has the newest file. The install script makes one that updates itself: ${terminalInstallCommand(system.startsWith('win32') ? 'windows' : system.startsWith('darwin') ? 'macos' : 'linux')}`,
  checkout: () => 'This program runs from its source: git pull brings it up to date.',
}

export interface UpdatePlaces extends Places {
  configDir: string
  installed: Installed
}

export function placesHere(configDir: string): UpdatePlaces {
  const lib = installedLib()
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy ? undefined : proxyOf(configDir)
  const isSpared = proxy?.NO_PROXY?.split(',').some((one) => { const name = one.trim().replace(/^\*?\./, ''); return name !== '' && `.${new URL(getNexgileDownloadUrl()).hostname}`.endsWith(`.${name}`) })
  return {
    configDir,
    installed: installedAs(lib),
    system: `${process.platform}-${process.arch}`,
    keysDir: join(lib ?? '', 'resources', 'update-keys'),
    ...(proxy?.HTTPS_PROXY && !isSpared ? { proxy: proxy.HTTPS_PROXY } : {}),
  }
}

const megabytes = (bytes: number): string => `${Math.round(bytes / 1_000_000)}`

export async function update({ rest, isCheck, isJson }: Pick<Args, 'rest' | 'isCheck' | 'isJson'>, output: Output, places: UpdatePlaces): Promise<ExitCode> {
  const [named, extra] = rest
  if (extra !== undefined) throw new UsageError('nexgile update takes one version, or none for the newest.')
  const version = named?.replace(/^v/, '')
  if (version !== undefined && !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) throw new UsageError(`"${named}" is no version. One looks like this: nexgile update ${VERSION}`)
  const { installed } = places
  const { channel, updatesOff } = getUpdateChannelState()
  if (updatesOff) throw new UpdateError('Your organisation installs the versions of this program itself, so it does not update.')
  const tell = (answer: Record<string, unknown>, words: string) => { if (isJson) output.out(JSON.stringify(answer)); else output.out(words) }

  // A version that still lies here was checked when it came. So the way back needs no network, and nobody who still has that version
  const isHere = version !== undefined && installed.kind === 'own' && versionsIn(installed.root).includes(version)
  const release = isHere ? { version, file: '', size: 0 } : await findRelease(version ? { version } : { channel }, places)
  if (!release) {
    if (version) throw new UpdateError(`There is no version ${version}.`)
    tell({ version: VERSION, newest: null, isNewer: false }, `No version is published yet. This is ${VERSION}.`)
    return EXIT.done
  }
  const isNewer = compareVersions(release.version, VERSION) > 0
  const isHeldBack = !version && isNewer && await isStopped(channel, release.version, places)
  const news = release.notes ? ` ${release.notes}` : ''
  if (isCheck) {
    tell({ version: VERSION, newest: release.version, isNewer: isNewer && !isHeldBack, ...(release.notes ? { notes: release.notes } : {}) },
      isHeldBack ? `This is ${VERSION}. Version ${release.version} was stopped because of a fault, so it is not offered now.`
        : isNewer ? `Version ${release.version} is there.${news} This is ${VERSION}: nexgile update${version ? ` ${version}` : ''} changes to it.`
          : `This is ${VERSION}. ${release.version === VERSION ? 'There is no newer one.' : version ? `Version ${release.version} is older: nexgile update ${release.version} goes back to it.` : `The newest one that is published is ${release.version}.`}`)
    return EXIT.done
  }
  if (release.version === VERSION || (!version && !isNewer) || isHeldBack) {
    tell({ from: VERSION, to: VERSION }, isHeldBack ? `Version ${release.version} was stopped because of a fault. This stays ${VERSION}.` : version ? `This is ${VERSION} already.` : `This is ${VERSION}. There is no newer one.`)
    return EXIT.done
  }
  if (installed.kind !== 'own') throw new UpdateError(OTHER_WAY[installed.kind](places.system))
  await change(release, installed.root, places)
  const isBusy = await endIdleEngine(places.configDir)
  tell({ from: VERSION, to: release.version, ...(release.notes ? { notes: release.notes } : {}) },
    `${VERSION} is ${release.version} now.${news}${isBusy ? ' A chat still works with the version before; it is finished there.' : ''}\nnexgile update ${VERSION} goes back.`)
  return EXIT.done
}

/** Brings the version into its folder, unless it still lies there, and has it take the place. */
async function change(release: Release, root: string, places: UpdatePlaces): Promise<void> {
  const versions = join(root, 'versions')
  try {
    accessSync(versions, constants.W_OK)
  } catch {
    throw new UpdateError(`${root} belongs to somebody else, who has to do the update. Nothing was changed.`)
  }
  const unlock = lock(root)
  const fresh = join(versions, `.new-${process.pid}`)
  try {
    const folder = join(versions, release.version)
    if (!versionsIn(root).includes(release.version)) {
      rmSync(fresh, { recursive: true, force: true })
      mkdirSync(fresh)
      const isWatched = process.stderr.isTTY === true
      let shown = ''
      const program = await fetchRelease(release, fresh, places, (done, size) => {
        const words = `Fetching ${release.version}: ${megabytes(done)}${size ? ` of ${megabytes(size)}` : ''} MB`
        if (isWatched && words !== shown) process.stderr.write(`\r${words}`)
        shown = words
      })
      if (isWatched) process.stderr.write('\r\x1b[K')
      await run(join(program, 'bin', programFile()), ['--version'], release.version)
      rmSync(folder, { recursive: true, force: true })
      renameSync(program, folder)
    }
    await run(join(folder, 'bin', programFile()), [INSTALL])
  } finally {
    rmSync(fresh, { recursive: true, force: true })
    unlock()
  }
}

const programFile = (): string => (process.platform === 'win32' ? 'nexgile.exe' : 'nexgile')

async function run(program: string, args: string[], expected?: string): Promise<void> {
  let ended: { out: string; err: string; code: number }
  try {
    const made = Bun.spawn([program, ...args], { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
    const [out, err, code] = await Promise.all([new Response(made.stdout).text(), new Response(made.stderr).text(), made.exited])
    ended = { out, err, code }
  } catch (error) {
    throw new UpdateError(`The new version does not start on this computer (${error instanceof Error ? error.message : String(error)}). This one stays.`)
  }
  if (ended.code !== 0 || (expected && ended.out.trim() !== expected)) {
    throw new UpdateError(`The new version does not start on this computer (${ended.err.trim().split('\n').at(-1) || `it ended with ${ended.code}`}). This one stays.`)
  }
}

/** Two updates at once would unpack over each other. One that was killed holds nothing. */
function lock(root: string): () => void {
  const file = join(root, '.update')
  for (let isSecond = false; ; isSecond = true) {
    try {
      const opened = openSync(file, 'wx')
      writeSync(opened, String(process.pid))
      closeSync(opened)
      return () => rmSync(file, { force: true })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      let pid = 0
      try { pid = Number(readFileSync(file, 'utf8')) } catch { /* gone in this moment */ }
      if (isSecond || isRunning(pid)) throw new UpdateError('Another nexgile update is at work on this computer.')
      rmSync(file, { force: true })
    }
  }
}

function isRunning(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** The next chat gets the new version at once. True while a chat works: its engine ends by itself when it is done. */
async function endIdleEngine(configDir: string): Promise<boolean> {
  const at = readEndpoint(configDir)
  if (at?.kind !== 'terminal') return false
  try {
    return (await askForRoom(at, false)).working.length > 0
  } catch {
    return false
  }
}

/**
 * Where the workspace's phones have their files (MCH-8):
 *
 * - `RUNNER_PHONES_FOLDER`, for this start of the runner. What is in `shared` is in every command's sandbox, read-only (`SANDBOX_PHONES_ENV` in
 *   `@nexgile/shared/sandbox`): the open ports. `own` is for the sandbox of the phones alone: the ports of the workspace that their apps may reach.
 * - `phonesDataFolder` on the workspace's volume, hidden from every command: the Android tools (`layers`), and each phone with what is installed on it.
 * - `~/.android/sdk` for the commands: the licence, `adb`, and what a build adds.
 */
import { chmodSync, cpSync, existsSync, mkdirSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, posix } from 'node:path'
import { ANDROID_TOOLS_FOLDER, DOCKER_PORTS_FOLDER, DOCKER_PORTS_SOCKET } from '@nexgile/shared/sandbox/settings'

/** Not below `/run/nexgile`, which is small. */
export const RUNNER_PHONES_FOLDER = '/tmp/.nexgile-phones'
export const phonesDataFolder = (dataDir: string): string => posix.join(dataDir, '.phones')

/**
 * What Google's own program writes when somebody accepts the licence of the Android tools (its text is at https://developer.android.com/studio/terms): the
 * SHA-1 of the text. Android's build tools fetch what a project needs only while it is there.
 */
const LICENCE = '24333f8a63b6825ea9c5514f83c2829b004d1fee'

export interface PhoneFiles {
  root: string
  shared: string
  /** For the commands: a file for each port, and the socket behind which they are. */
  ports: string
  portsSocket: string
  /** The same for the phones: the ports of the workspace. */
  ownPorts: string
  ownPortsSocket: string
}

export function phoneFiles(root: string): PhoneFiles {
  const shared = join(root, 'shared')
  const [ports, ownPorts] = [join(shared, DOCKER_PORTS_FOLDER), join(root, 'own')]
  return { root, shared, ports, portsSocket: join(ports, DOCKER_PORTS_SOCKET), ownPorts, ownPortsSocket: join(ownPorts, DOCKER_PORTS_SOCKET) }
}

/** Empty, for this start of the runner. Made before the first command: a sandbox that runs already sees what comes into it later. */
export function preparePhoneFolder(files: PhoneFiles): void {
  rmSync(files.root, { recursive: true, force: true })
  for (const folder of [files.ports, files.ownPorts]) mkdirSync(folder, { recursive: true, mode: 0o755 })
  chmodSync(files.root, 0o700)
}

/** The Android tools of the commands: the licence that a person of the organisation accepted, and `adb` once it is there. What a build put there stays. */
export function offerTools(homeDir: string, platformTools: string | null): void {
  const sdk = join(homeDir, ANDROID_TOOLS_FOLDER)
  mkdirSync(join(sdk, 'licenses'), { recursive: true })
  writeFileSync(join(sdk, 'licenses', 'android-sdk-license'), `\n${LICENCE}`)
  const place = join(sdk, 'platform-tools')
  if (!platformTools || existsSync(place)) return
  const next = join(sdk, '.platform-tools.next')
  rmSync(next, { recursive: true, force: true })
  cpSync(platformTools, next, { recursive: true })
  renameSync(next, place)
}

/** The licence was taken back: no build fetches Android's tools any more. */
export function withdrawTools(homeDir: string): void {
  rmSync(join(homeDir, ANDROID_TOOLS_FOLDER, 'licenses', 'android-sdk-license'), { force: true })
}

function targetOf(link: string): string | null {
  try {
    return readlinkSync(link)
  } catch {
    return null
  }
}

/**
 * One folder as the emulator wants the Android tools, with links to where they are. The folder itself stays: the sandbox of the phones that run has this one,
 * and would not see another in its place.
 */
export function linkTools(folder: string, tools: { emulator: string; platformTools: string; images: Readonly<Record<string, string>> }): void {
  const links = { emulator: tools.emulator, 'platform-tools': tools.platformTools, ...tools.images }
  for (const [name, target] of Object.entries(links)) {
    const link = join(folder, name)
    if (targetOf(link) === target) continue
    mkdirSync(dirname(link), { recursive: true })
    symlinkSync(target, `${link}.new`)
    renameSync(`${link}.new`, link)
  }
}

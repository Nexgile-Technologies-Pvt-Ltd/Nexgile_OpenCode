/**
 * MCH-9 (#2334): makes and signs a release of the program for customers' machines out of `dist/machine/` (./build.ts): the folder that an installation of the platform
 * serves (`OWN_MACHINES_DIR`). docs/cloud/own-machines.md, "Releasing a version", says who does this and where the key is kept.
 *
 *     bun scripts/release.ts key <file>            makes a key: the private half into the file, the public half on the screen (for RELEASE_KEYS)
 *     bun scripts/release.ts sign --key <file> --x64 <image> [--arm64 <image>]
 *
 * `<image>`: `registry/name@sha256:…`, which machines pull; or an image of this computer's Docker, which goes into the release as a file.
 *
 * For Windows and macOS (MCH-11) there is no image: a system is in the release when its program and its runner (`nexgile-runner-<system>-<processor>.tar.gz`, which
 * ./runner-package.ts makes on a machine with that system) lie in the folder.
 */
import { createHash, generateKeyPairSync } from 'node:crypto'
import { createReadStream, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MACHINE_PROTOCOL } from '@nexgile/platform-client/schemas/own-machines'
import { readRelease, signRelease, type Release } from '../../platform-api/src/modules/own-machines/wire/release.ts'
import { version } from '../package.json'
import { OUT, TARGETS } from './build.ts'

const PULLED = /^[a-zA-Z0-9][a-zA-Z0-9._/:-]*@sha256:[0-9a-f]{64}$/

async function sha256(path: string): Promise<string> {
  const sum = createHash('sha256')
  for await (const part of createReadStream(path)) sum.update(part as Buffer)
  return sum.digest('hex')
}

/** An image of this computer as a file that `docker load` reads. */
async function archive(image: string, architecture: 'x64' | 'arm64', dir: string): Promise<{ ref: string; archive: string }> {
  const asked = Bun.spawnSync(['docker', 'image', 'inspect', '--format', '{{.Id}} {{.Architecture}}', image])
  const [id, of] = asked.stdout.toString().trim().split(' ')
  if (asked.exitCode !== 0 || !id) throw new Error(`Docker here has no image ${image}`)
  if (of !== (architecture === 'x64' ? 'amd64' : 'arm64')) throw new Error(`${image} is for ${of}`)
  const name = `nexgile-runner-linux-${architecture}.tar.gz`
  const made = Bun.spawn(['bash', '-c', 'set -o pipefail; docker save "$1" | gzip -6 > "$2"', 'bash', id, join(dir, name)], { stdout: 'ignore', stderr: 'inherit' })
  if ((await made.exited) !== 0) throw new Error(`${image} could not be saved`)
  return { ref: id, archive: name }
}

export interface ReleaseOptions {
  /** The folder with the programs; the release is written beside them. */
  dir: string
  version: string
  /** PEM. */
  privateKey: string
  images: { x64?: string; arm64?: string }
  now?: Date
}

export async function release({ dir, version, privateKey, images, now = new Date() }: ReleaseOptions): Promise<Release> {
  const made: Release = { version, protocol: MACHINE_PROTOCOL, publishedAt: now.toISOString(), files: {}, images: { x64: null, arm64: null } }
  for (const architecture of ['x64', 'arm64'] as const) {
    const image = images[architecture]
    const program = `nexgile-machine-linux-${architecture}`
    // a machine of a kind without an image would take the program and have nothing to start
    if (!image) continue
    if (!existsSync(join(dir, program))) throw new Error(`${program} is not in ${dir}: bun scripts/build.ts`)
    const from = PULLED.test(image) ? { ref: image, archive: null } : await archive(image, architecture, dir)
    made.images[architecture] = from
    for (const name of [program, from.archive]) if (name) made.files[name] = { bytes: statSync(join(dir, name)).size, sha256: await sha256(join(dir, name)) }
  }
  for (const target of Object.keys(TARGETS).filter((t) => !t.startsWith('linux-'))) {
    const names = [`nexgile-machine-${target}`, `nexgile-runner-${target}.tar.gz`]
    if (names.every((name) => existsSync(join(dir, name)))) for (const name of names) made.files[name] = { bytes: statSync(join(dir, name)).size, sha256: await sha256(join(dir, name)) }
  }
  const text = JSON.stringify(made, null, 2)
  if (Object.keys(made.files).length === 0 || !readRelease(text)) throw new Error('a release needs a program, and an image or a runner for it')
  writeFileSync(join(dir, 'release.json'), text)
  writeFileSync(join(dir, 'release.json.sig'), `${signRelease(text, privateKey)}\n`)
  return made
}

export function newReleaseKey(): { publicKey: string; privateKey: string } {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  return { publicKey: publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url'), privateKey: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString() }
}

if (import.meta.main) {
  const [command, ...rest] = process.argv.slice(2)
  const value = (name: string) => (rest.includes(`--${name}`) ? rest[rest.indexOf(`--${name}`) + 1] : undefined)
  const key = value('key')
  if (command === 'key' && rest[0]) {
    const { publicKey, privateKey } = newReleaseKey()
    writeFileSync(rest[0], privateKey, { mode: 0o600, flag: 'wx' })
    console.log(publicKey)
  } else if (command === 'sign' && key) {
    const made = await release({ dir: OUT, version, privateKey: readFileSync(key, 'utf8'), images: { x64: value('x64'), arm64: value('arm64') } })
    console.log(`${made.version}: ${Object.keys(made.files).join(', ')}\n${OUT}`)
  } else {
    console.error('bun scripts/release.ts key <file>\nbun scripts/release.ts sign --key <file> --x64 <image> [--arm64 <image>]')
    process.exit(2)
  }
}

/** A made-up host of releases, laid out as docs/release.md says, with programs of two lines that know their version. */
import { createHash, generateKeyPairSync } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { signUpdateSums, updateKeyId } from '@nexgile/shared/version/update-signature'

const SYSTEM = `${process.platform}-${process.arch}`
export const FILE = `nexgile-${SYSTEM}.tar.gz`

export interface MadeRelease {
  /** What the program says instead of its version */
  says?: string
  isSigned?: boolean
  /** Signed by somebody who is not us */
  isForged?: boolean
  notes?: string
  /** Without the program for the terminal */
  isDesktopOnly?: boolean
  /** Changes the file after its checksum was taken */
  isChanged?: boolean
}

export class ReleaseHost {
  readonly home = realpathSync(mkdtempSync(join(tmpdir(), 'nexgile-releases-')))
  readonly keysDir = join(this.home, 'keys')
  readonly requests: string[] = []
  /** The answer to a path, instead of the file */
  readonly answers = new Map<string, () => Response | Promise<Response>>()
  private readonly files = new Map<string, Buffer>()
  private readonly key = generateKeyPairSync('ed25519')
  private readonly server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: (request) => {
      const { pathname } = new URL(request.url)
      this.requests.push(pathname)
      const answer = this.answers.get(pathname)
      if (answer) return answer()
      const file = this.files.get(pathname)
      return file ? new Response(new Uint8Array(file)) : new Response('not here', { status: 404 })
    },
  })

  constructor() {
    mkdirSync(this.keysDir)
    writeFileSync(join(this.keysDir, `${updateKeyId(this.key.publicKey)}.pem`), this.key.publicKey.export({ type: 'spki', format: 'pem' }))
  }

  get url(): string { return `http://127.0.0.1:${this.server.port}/releases` }

  put(path: string, content: string | Buffer): void { this.files.set(`/releases/${path}`, Buffer.from(content)) }

  /** Programs as an archive holds them: `nexgile/bin/nexgile` with its `lib/`. */
  static program(folder: string, version: string, says = version): void {
    mkdirSync(join(folder, 'bin'), { recursive: true })
    mkdirSync(join(folder, 'lib'), { recursive: true })
    const file = join(folder, 'bin', 'nexgile')
    writeFileSync(file, `#!/bin/sh\ncase "$1" in\n  --version) echo '${says}' ;;\n  __install) shift; exec '${process.execPath}' '${join(import.meta.dir, 'install.ts')}' "$0" "$@" ;;\n  *) echo 'nexgile ${version}' ;;\nesac\n`)
    chmodSync(file, 0o755)
    writeFileSync(join(folder, 'lib', 'version.json'), JSON.stringify({ version, system: SYSTEM }))
  }

  publish(version: string, { says, isSigned = true, isForged = false, notes, isDesktopOnly = false, isChanged = false }: MadeRelease = {}): void {
    const at = join(this.home, version)
    ReleaseHost.program(join(at, 'nexgile'), version, says)
    const made = Bun.spawnSync(['tar', '-czf', join(at, FILE), '-C', at, 'nexgile'])
    if (!made.success) throw new Error(made.stderr.toString())
    const archive = readFileSync(join(at, FILE))
    const sha256 = createHash('sha256').update(archive).digest('hex')
    const sums = `${'0'.repeat(64)}  Nexgile-Code-x64.AppImage\n${isDesktopOnly ? '' : `${sha256}  ${FILE}\n`}`
    const feed = `version: ${version}\nfiles: []\n`
    const manifest = JSON.stringify({ version, ...(notes ? { notes } : {}), binaries: isDesktopOnly ? {} : { [`terminal-${SYSTEM}`]: { filename: FILE, sha256, size: archive.length } } }, null, 2)
    const key = isForged ? generateKeyPairSync('ed25519').privateKey : this.key.privateKey
    for (const folder of [version, 'latest']) {
      this.put(`${folder}/${FILE}`, isChanged ? Buffer.concat([archive, Buffer.from('x')]) : archive)
      this.put(`${folder}/SHA256SUMS`, sums)
      if (isSigned) this.put(`${folder}/SHA256SUMS.sig`, signUpdateSums(key, version, sums))
      this.put(`${folder}/manifest.json`, manifest)
      for (const name of ['latest-linux.yml', 'latest-linux-arm64.yml', 'latest-mac.yml', 'latest.yml']) this.put(`${folder}/${name}`, feed)
    }
    rmSync(at, { recursive: true })
  }

  close(): void {
    void this.server.stop(true)
    rmSync(this.home, { recursive: true, force: true })
  }
}

/** A program that was installed before, with `current` leading to it. */
export function installed(root: string, version: string): void {
  const folder = join(root, 'versions', version)
  ReleaseHost.program(folder, version)
  const made = Bun.spawnSync([join(folder, 'bin', 'nexgile'), '__install'])
  if (!made.success) throw new Error(`${made.stderr}${dirname(folder)}`)
}

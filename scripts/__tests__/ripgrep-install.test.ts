/**
 * `bun install` gets its ripgrep where the GitHub API does not answer (#1125).
 *
 * The install script of `@vscode/ripgrep` finds its program through the GitHub API. That API answers 403 without a
 * token once GitHub's hourly limit for an address is used up, and in a network that allows it for some repositories
 * only: in a Claude Code web session `bun install` ended with "postinstall script from "@vscode/ripgrep" exited with 1".
 * `patches/@vscode%2Fripgrep@<version>.patch` makes the script take the same file of the same release from its
 * download address then.
 *
 * The script runs here as `bun install` runs it, with a made-up network: no request leaves the machine.
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '..', '..')
const PACKAGE = join(ROOT, 'node_modules', '@vscode', 'ripgrep')
const WINDOWS = process.platform === 'win32'
const PROGRAM = WINDOWS ? 'rg.exe' : 'rg'
const VERSION = 'v0.0.0-made-up'
const TARGET = 'made-up-target'
const ARCHIVE = `ripgrep-${VERSION}-${TARGET}${WINDOWS ? '.zip' : '.tar.gz'}`
const CONTENT = 'a made-up program, not ripgrep\n'

const scratch = mkdtempSync(join(tmpdir(), 'ripgrep-install-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

/** A zip archive with one file that is stored as it is: what the script unpacks on Windows. */
function zipOf(name: string, data: Buffer): Buffer {
  const file = Buffer.from(name)
  const crc = Bun.hash.crc32(data)
  const local = Buffer.alloc(30)
  local.writeUInt32LE(0x04034b50, 0)
  local.writeUInt16LE(20, 4)
  local.writeUInt32LE(crc, 14)
  local.writeUInt32LE(data.length, 18)
  local.writeUInt32LE(data.length, 22)
  local.writeUInt16LE(file.length, 26)
  const central = Buffer.alloc(46)
  central.writeUInt32LE(0x02014b50, 0)
  central.writeUInt16LE(20, 4)
  central.writeUInt16LE(20, 6)
  central.writeUInt32LE(crc, 16)
  central.writeUInt32LE(data.length, 20)
  central.writeUInt32LE(data.length, 24)
  central.writeUInt16LE(file.length, 28)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(1, 8)
  end.writeUInt16LE(1, 10)
  end.writeUInt32LE(central.length + file.length, 12)
  end.writeUInt32LE(local.length + file.length + data.length, 16)
  return Buffer.concat([local, file, data, central, file, end])
}

/** The archive a release holds for one target, with a made-up program in it. */
function archive(): string {
  const folder = join(scratch, 'release')
  mkdirSync(folder, { recursive: true })
  const path = join(folder, ARCHIVE)
  if (WINDOWS) {
    writeFileSync(path, zipOf(PROGRAM, Buffer.from(CONTENT)))
    return path
  }
  writeFileSync(join(folder, PROGRAM), CONTENT)
  const packed = spawnSync('tar', ['-czf', path, '-C', folder, PROGRAM], { encoding: 'utf8' })
  if (packed.status !== 0) throw new Error(`tar failed: ${packed.stderr}`)
  return path
}

interface Outcome {
  /** Every address the script asked, in order. */
  asked: string[]
  error?: string
  /** What is in the folder the program is unpacked to. */
  program: string | null
}

const API = `https://api.github.com/repos/microsoft/ripgrep-prebuilt/releases/tags/${VERSION}`
/** The address the API names for the archive, which only a release the API listed has. */
const ASSET = 'https://api.github.com/repos/microsoft/ripgrep-prebuilt/releases/assets/1'
const FILE = `https://github.com/microsoft/ripgrep-prebuilt/releases/download/${VERSION}/${ARCHIVE}`

/**
 * Runs the package's download as its install script does, in a process of its own whose `https.get` is made up: the API
 * answers `api` when it is asked for the release, and the release's download address answers the archive, or 404 when
 * `release` is "missing".
 */
function install(name: string, network: { api: { status: number; body: string }; release: 'there' | 'missing' }): Outcome {
  const folder = join(scratch, name)
  const destDir = join(folder, 'bin')
  // The package keeps what it downloaded in the temporary folder: each run gets an empty one of its own
  const temp = join(folder, 'tmp')
  mkdirSync(destDir, { recursive: true })
  mkdirSync(temp, { recursive: true })
  const script = join(folder, 'install.cjs')
  writeFileSync(
    script,
    `const https = require('https')
const fs = require('fs')
const { Readable } = require('stream')
const network = ${JSON.stringify({ ...network, archive: archive(), file: FILE, asset: ASSET })}
const asked = []
const answer = (statusCode, body) => Object.assign(Readable.from([body]), { statusCode, headers: {} })
https.get = (options, respond) => {
  const address = 'https://' + options.hostname + options.path
  asked.push(address)
  const response = address === network.asset ? answer(200, fs.readFileSync(network.archive))
    : options.hostname === 'api.github.com' ? answer(network.api.status, Buffer.from(network.api.body))
    : address === network.file && network.release === 'there' ? answer(200, fs.readFileSync(network.archive))
    : answer(404, Buffer.from('Not Found'))
  setImmediate(() => respond(response))
  return { on() { return this } }
}
const log = console.log
console.log = () => {}
require(${JSON.stringify(join(PACKAGE, 'lib', 'download.js'))})(${JSON.stringify({ version: VERSION, target: TARGET, destDir, force: false })}).then(
  () => log(JSON.stringify({ asked })),
  error => log(JSON.stringify({ asked, error: String(error && error.message) })),
)
`,
  )
  const env: Record<string, string | undefined> = { ...process.env, TMPDIR: temp, TEMP: temp, TMP: temp }
  // No proxy: the made-up network answers every request
  for (const key of ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy', 'npm_config_https_proxy', 'npm_config_proxy']) delete env[key]
  const run = spawnSync(process.execPath, [script], { cwd: folder, env, encoding: 'utf8', timeout: 60_000 })
  const line = run.stdout.trim().split('\n').findLast(l => l.startsWith('{'))
  if (!line) throw new Error(`the install script said nothing: ${run.stdout}\n${run.stderr}`)
  const program = join(destDir, PROGRAM)
  return { ...(JSON.parse(line) as Pick<Outcome, 'asked' | 'error'>), program: existsSync(program) ? readFileSync(program, 'utf8') : null }
}

describe('the install script of @vscode/ripgrep where the GitHub API does not answer (#1125)', () => {
  it('is patched in the version that is installed', () => {
    const { version } = JSON.parse(readFileSync(join(PACKAGE, 'package.json'), 'utf8')) as { version: string }
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { patchedDependencies?: Record<string, string> }
    // A new version of the package needs the patch made again for it (bun patch @vscode/ripgrep), until the package
    // itself downloads without the API
    expect(Object.entries(pkg.patchedDependencies ?? {}).filter(([name]) => name.startsWith('@vscode/ripgrep@'))).toEqual([
      [`@vscode/ripgrep@${version}`, `patches/@vscode%2Fripgrep@${version}.patch`],
    ])
    expect(existsSync(join(ROOT, 'patches', `@vscode%2Fripgrep@${version}.patch`))).toBe(true)
  })

  it('takes the program from the release\'s download address when the API answers 403', () => {
    const outcome = install('refused', { api: { status: 403, body: '{"message":"GitHub access to this repository is not enabled for this session."}' }, release: 'there' })
    expect(outcome).toEqual({ asked: [API, FILE], program: CONTENT })
  })

  it('does the same when the API answers 429 or 500, and says what failed when the file is not there either', () => {
    expect(install('limited', { api: { status: 429, body: 'slow down' }, release: 'there' })).toEqual({ asked: [API, FILE], program: CONTENT })
    expect(install('broken', { api: { status: 500, body: '' }, release: 'there' })).toEqual({ asked: [API, FILE], program: CONTENT })
    expect(install('nowhere', { api: { status: 403, body: '{}' }, release: 'missing' })).toEqual({ asked: [API, FILE], error: 'Download failed with 404', program: null })
  })

  it('still goes through the API where it answers', () => {
    const outcome = install('answers', { api: { status: 200, body: JSON.stringify({ assets: [{ name: ARCHIVE, url: ASSET }] }) }, release: 'missing' })
    expect(outcome).toEqual({ asked: [API, ASSET], program: CONTENT })
  })
})

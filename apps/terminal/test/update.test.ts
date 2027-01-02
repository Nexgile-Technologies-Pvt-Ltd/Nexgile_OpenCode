/** `nexgile update` against a made-up host of releases: what it takes, what it refuses, and that a refusal changes nothing. */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { EMPTY_MANAGED_SETTINGS_STATE, setManagedSettingsStateForTests } from '@nexgile/shared/managed-settings'
import { parseArgs } from '../src/args'
import { update, type UpdatePlaces } from '../src/commands/update'
import type { Installed } from '../src/update/place'
import { VERSION } from '../src/version'
import { FILE, installed, ReleaseHost } from './support/release'

const NEWER = '99.0.0'
const OLDER = '0.1.0'

let host: ReleaseHost
let home: string
let root: string
const before = process.env.NEXGILE_UPDATE_URL

beforeEach(() => {
  host = new ReleaseHost()
  process.env.NEXGILE_UPDATE_URL = host.url
  home = realpathSync(mkdtempSync(join(tmpdir(), 'nexgile-update-')))
  root = join(home, 'nexgile')
  installed(root, VERSION)
  setManagedSettingsStateForTests(EMPTY_MANAGED_SETTINGS_STATE)
})
afterEach(() => {
  if (before === undefined) delete process.env.NEXGILE_UPDATE_URL
  else process.env.NEXGILE_UPDATE_URL = before
  setManagedSettingsStateForTests(null)
  host.close()
  rmSync(home, { recursive: true, force: true })
})

async function run(words: string, more: Partial<UpdatePlaces> = {}) {
  let out = ''
  const places: UpdatePlaces = { configDir: join(home, 'config'), installed: { kind: 'own', root, version: VERSION }, system: `${process.platform}-${process.arch}`, keysDir: host.keysDir, ...more }
  try {
    const code = await update(parseArgs(['update', ...words.split(' ').filter(Boolean)]), { out: (text) => { out += `${text}\n` }, note: () => {}, lines: () => {}, text: () => '', cells: 80, isTerminal: false }, places)
    return { code, out: out.trim(), error: null }
  } catch (error) {
    return { code: null, out: out.trim(), error: (error as Error).message }
  }
}

const used = () => Bun.spawnSync([join(root, 'current', 'bin', 'nexgile'), '--version']).stdout.toString().trim()
/** Nothing of a try is left behind */
const isTidy = () => !existsSync(join(root, '.update')) && readdirSync(join(root, 'versions')).every((name) => !name.startsWith('.'))
const fetched = () => host.requests.filter((path) => path.endsWith(FILE))

describe('nexgile update', () => {
  it('changes to the newest version, says what is new, and goes back without a download', async () => {
    host.publish(NEWER, { notes: 'Chats start faster.' })
    const done = await run('')
    expect(done).toMatchObject({ code: 0, error: null })
    expect(done.out).toBe(`${VERSION} is ${NEWER} now. Chats start faster.\nnexgile update ${VERSION} goes back.`)
    expect(used()).toBe(NEWER)
    expect(isTidy()).toBe(true)
    // From the folder of the version, which never changes, and not from `latest`
    expect(fetched()).toEqual([`/releases/${NEWER}/${FILE}`])
  })

  it('goes to the version that was named, also an older one, and takes one that is still here as it is', async () => {
    host.publish(OLDER)
    host.publish(NEWER)
    expect((await run(`v${OLDER}`)).error).toBeNull()
    expect(used()).toBe(OLDER)
    expect(fetched()).toHaveLength(1)
    expect((await run(OLDER, { installed: { kind: 'own', root, version: OLDER } })).error).toBeNull()
    expect(fetched()).toHaveLength(1)
  })

  it('goes back to the version that still lies here without a network, and to no other one', async () => {
    host.publish(NEWER)
    await run('')
    host.requests.length = 0
    const away = { installed: { kind: 'own', root, version: NEWER } } as const
    process.env.NEXGILE_UPDATE_URL = 'http://127.0.0.1:9/releases'
    try {
      expect(await run(VERSION, away)).toMatchObject({ code: 0, error: null })
      expect((await run(OLDER, away)).error).toContain('does not answer')
    } finally {
      process.env.NEXGILE_UPDATE_URL = host.url
    }
    expect(host.requests).toEqual([])
  })

  it('only looks with --check, and speaks JSON', async () => {
    host.publish(NEWER, { notes: 'Chats start faster.' })
    expect((await run('--check')).out).toBe(`Version ${NEWER} is there. Chats start faster. This is ${VERSION}: nexgile update changes to it.`)
    expect(JSON.parse((await run('--check --json')).out)).toEqual({ version: VERSION, newest: NEWER, isNewer: true, notes: 'Chats start faster.' })
    expect(used()).toBe(VERSION)
    expect(fetched()).toEqual([])
    expect(JSON.parse((await run('--json')).out)).toEqual({ from: VERSION, to: NEWER, notes: 'Chats start faster.' })
    expect(used()).toBe(NEWER)
  })

  it('does nothing when this is the newest one, when an older one is the newest, and before the first release', async () => {
    expect((await run('')).out).toBe(`No version is published yet. This is ${VERSION}.`)
    host.publish(VERSION)
    expect((await run('')).out).toBe(`This is ${VERSION}. There is no newer one.`)
    host.publish(OLDER)
    expect((await run('')).out).toBe(`This is ${VERSION}. There is no newer one.`)
    expect((await run('--check')).out).toContain(OLDER)
    expect(fetched()).toEqual([])
  })

  it('does not take a release that was stopped, unless it is named', async () => {
    host.publish(NEWER)
    for (const name of ['latest-linux.yml', 'latest-linux-arm64.yml', 'latest-mac.yml', 'latest.yml']) host.put(`latest/${name}`, `version: ${NEWER}\nfiles: []\nstagingPercentage: 0\n`)
    expect((await run('')).out).toContain('was stopped because of a fault')
    expect(JSON.parse((await run('--check --json')).out)).toMatchObject({ isNewer: false })
    expect(used()).toBe(VERSION)
    expect((await run(NEWER)).error).toBeNull()
    expect(used()).toBe(NEWER)
  })

  it.each([
    ['nobody signed', { isSigned: false }, 'could not be read'],
    ['somebody else signed', { isForged: true }, 'no signature of ours'],
    ['was changed after it was signed', { isChanged: true }, 'not the file of the signed list'],
    ['has no program for the terminal', { isDesktopOnly: true }, 'has no program for the terminal'],
    ['does not start', { says: 'broken' }, 'does not start on this computer'],
  ])('refuses a release that %s, and changes nothing', async (_what, release, words) => {
    host.publish(NEWER, release)
    expect((await run('')).error).toContain(words)
    expect(used()).toBe(VERSION)
    expect(isTidy()).toBe(true)
  })

  it('asks for the signed list before it fetches the program', async () => {
    host.publish(NEWER, { isForged: true })
    await run('')
    expect(fetched()).toEqual([])
  })

  it('refuses another version than the one that was named, also one that is signed', async () => {
    host.publish(NEWER)
    host.publish('98.0.0')
    host.put(`${NEWER}/manifest.json`, await (await fetch(`${host.url}/98.0.0/manifest.json`)).text())
    expect((await run(NEWER)).error).toContain(`gave 98.0.0 for ${NEWER}`)
    expect(used()).toBe(VERSION)
    expect(fetched()).toEqual([])
  })

  it('refuses the list of another version under this name', async () => {
    host.publish(NEWER)
    host.publish('98.0.0')
    const other = await (await fetch(`${host.url}/98.0.0/SHA256SUMS`)).text()
    const signature = await (await fetch(`${host.url}/98.0.0/SHA256SUMS.sig`)).text()
    host.put(`${NEWER}/SHA256SUMS`, other)
    host.put(`${NEWER}/SHA256SUMS.sig`, signature)
    expect((await run(NEWER)).error).toContain('no signature of ours')
    expect(used()).toBe(VERSION)
  })

  it('says so when it was built without a key to check with', async () => {
    host.publish(NEWER)
    mkdirSync(join(home, 'no-keys'))
    expect((await run('', { keysDir: join(home, 'no-keys') })).error).toContain('without the key')
    expect(fetched()).toEqual([])
  })

  it('gives up on a line that is dead, and on one that breaks', async () => {
    host.publish(NEWER)
    host.answers.set(`/releases/${NEWER}/${FILE}`, () => new Response(new ReadableStream({ start(stream) { stream.enqueue(new Uint8Array(1_000)) } })))
    expect((await run('', { stallMs: 200 })).error).toContain('did not give the whole file: nothing came for')
    host.answers.set(`/releases/${NEWER}/${FILE}`, () => new Response('no', { status: 503 }))
    expect((await run('')).error).toContain('answered 503')
    process.env.NEXGILE_UPDATE_URL = 'http://127.0.0.1:9/releases'
    expect((await run('')).error).toContain('does not answer')
    expect(used()).toBe(VERSION)
    expect(isTidy()).toBe(true)
  })

  it('leaves an update alone that is at work, and takes the place of one that was killed', async () => {
    host.publish(NEWER)
    writeFileSync(join(root, '.update'), String(process.pid))
    expect((await run('')).error).toContain('Another nexgile update')
    expect(used()).toBe(VERSION)
    const gone = Bun.spawnSync(['true'])
    writeFileSync(join(root, '.update'), String(gone.pid))
    mkdirSync(join(root, 'versions', '.new-1'))
    expect((await run('')).error).toBeNull()
    expect(used()).toBe(NEWER)
    expect(isTidy()).toBe(true)
  })

  it.skipIf(process.getuid?.() === 0)('says who has to do it where the folder belongs to somebody else', async () => {
    host.publish(NEWER)
    chmodSync(join(root, 'versions'), 0o555)
    expect((await run('')).error).toContain('belongs to somebody else')
    chmodSync(join(root, 'versions'), 0o755)
  })

  it('leaves a program to the one that installed it', async () => {
    host.publish(NEWER)
    for (const [kind, words] of [['brew', 'brew upgrade --cask nexgile'], ['winget', 'winget upgrade'], ['unpacked', 'install-terminal'], ['checkout', 'git pull']] as const) {
      expect((await run('', { installed: { kind } as Installed })).error).toContain(words)
      // To look is always possible
      expect((await run('--check', { installed: { kind } as Installed })).out).toContain(NEWER)
    }
    expect(fetched()).toEqual([])
  })

  it('does nothing where the organisation installs the versions itself', async () => {
    host.publish(NEWER)
    setManagedSettingsStateForTests({ ...EMPTY_MANAGED_SETTINGS_STATE, active: true, settings: { appUpdates: 'off' } })
    expect((await run('')).error).toContain('Your organisation')
    expect((await run('--check')).error).toContain('Your organisation')
    expect(host.requests).toEqual([])
  })

  it('refuses what is no version', async () => {
    expect((await run('newest')).error).toContain('is no version')
    expect((await run('1.0.0 2.0.0')).error).toContain('takes one version')
    expect((await run('../../etc')).error).toContain('is no version')
    expect((await run('7.7.7')).error).toBe('There is no version 7.7.7.')
    expect(readFileSync(join(root, 'versions', VERSION, 'lib', 'version.json'), 'utf8')).toContain(VERSION)
  })
})

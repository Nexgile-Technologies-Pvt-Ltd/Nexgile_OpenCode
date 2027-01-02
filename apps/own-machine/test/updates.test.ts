/**
 * MCH-9 (#2334): new versions: what is taken and when, what is refused, and how it goes back. The platform is a small server here that hands on what a test puts there;
 * Docker is a function that says what it was asked.
 */
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { signRelease, type Release } from '../../platform-api/src/modules/own-machines/wire/release.ts'
import { fetchFile, Images } from '../src/images.ts'
import type { LogFields } from '../src/log.ts'
import { NEW_VERSION, Programs, TRIES } from '../src/programs.ts'
import { readSettings, type Settings } from '../src/settings.ts'
import { HOPELESS, supervise } from '../src/supervisor.ts'
import { Updates } from '../src/updates.ts'
import { VERSION } from '../src/version.ts'
import { isWindows, shortFolder } from './folders.ts'

const root = shortFolder('mu-')
const pair = () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  return { publicKey: publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url'), privateKey: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString() }
}
const [ours, theirs] = [pair(), pair()]
const NEXT = '9.0.0'
const id = (c: string) => `sha256:${c.repeat(64)}`

/** What the platform hands on. `cut`: a file breaks off after so many bytes, once for each. */
const served: { release: string; signature: string; files: Record<string, Uint8Array>; cuts: number[]; asked: string[] } = { release: '', signature: '', files: {}, cuts: [], asked: [] }
const platform = Bun.serve({
  port: 0,
  development: false,
  // a line that breaks is what the test wants
  error: () => new Response(null, { status: 500 }),
  fetch(request) {
    const url = new URL(request.url)
    served.asked.push(url.pathname + url.search)
    if (url.pathname === '/api/v1/machines/release') return served.release ? Response.json({ release: served.release, signature: served.signature }) : Response.json({ error: { code: 'not_found', message: 'none' } }, { status: 404 })
    const file = served.files[url.pathname.split('/').at(-1)!]
    if (!file) return new Response(null, { status: 404 })
    const rest = file.slice(Number(url.searchParams.get('from') ?? 0))
    const cut = served.cuts.shift()
    if (cut === undefined) return new Response(rest)
    return new Response(new ReadableStream({ start: (c) => (c.enqueue(rest.slice(0, cut)), setTimeout(() => c.error(new Error('cut')), 20)) }))
  },
})
afterAll(() => (void platform.stop(true), rmSync(root, { recursive: true, force: true })))

const program = (version: string, exit = 0) => new TextEncoder().encode(`#!/bin/sh\necho ${version}\nexit ${exit}\n`)
const said = (bytes: Uint8Array) => ({ bytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') })
function serve(version: string, { file = program(version), key = ours, change = {}, archive = new Uint8Array(randomBytes(300_000)) }: { file?: Uint8Array; key?: typeof ours; change?: Partial<Release>; archive?: Uint8Array } = {}): void {
  served.files = { 'nexgile-machine-linux-x64': file, 'nexgile-runner-linux-x64.tar.gz': archive }
  const release: Release = {
    version,
    protocol: 1,
    publishedAt: '2026-12-30T10:00:00.000Z',
    files: Object.fromEntries(Object.entries(served.files).map(([name, bytes]) => [name, said(bytes)])),
    images: { x64: { ref: id('a'), archive: 'nexgile-runner-linux-x64.tar.gz' }, arm64: null },
    ...change,
  }
  served.release = JSON.stringify(release)
  served.signature = signRelease(served.release, key.privateKey)
}

let n = 0
interface World {
  settings: Settings
  programs: Programs
  images: Images
  updates: Updates
  docker: string[][]
  logs: Array<Record<string, unknown>>
  left: number
  busy: number
  /** Why an image does not start; null: it does. */
  broken: string | null
  gone: Set<string>
}
function world({ updates = {}, own = false, folder = join(root, String(n++)), now = '2026-12-30T12:00:00' }: { updates?: object; own?: boolean; folder?: string; now?: string } = {}): World {
  mkdirSync(folder, { recursive: true })
  const file = join(folder, 'settings.json')
  writeFileSync(file, JSON.stringify({ server: platform.url.origin, updates: { releaseKeys: [ours.publicKey], ...updates }, ...(own ? { image: 'company/runner:1' } : {}) }))
  // the folder of a test may have a longer path than a person may choose: on Windows it is below AppData
  const settings = { ...readSettings(file, null, 'linux'), folder }
  const w: World = { settings, programs: new Programs(folder), docker: [], logs: [], left: 0, busy: 0, broken: null, gone: new Set() } as unknown as World
  const say = (event: string, fields?: LogFields) => void w.logs.push({ event, ...fields })
  const log = { info: say, warn: say }
  const way = { server: settings.server, proxy: null, ca: null }
  const exec = async (args: readonly string[]) => {
    w.docker.push([...args])
    const ok = (stdout = '') => ({ code: 0, stdout, stderr: '' })
    if (args[0] === 'load') return ok(`Loaded image ID: ${id('a')}\n`)
    if (args[1] === 'inspect') return w.gone.has(args.at(-1)!) ? { code: 1, stdout: '', stderr: 'No such image' } : ok(`${args.at(-1)!.startsWith('sha256:') ? args.at(-1) : id('c')}\n`)
    return ok()
  }
  const tryOut = async (image: string) => {
    w.docker.push(['try', image])
    if (w.broken) throw new Error(w.broken)
  }
  w.images = new Images({ folder, exec, way, architecture: 'x64', own: settings.image, tryOut, log }, VERSION)
  w.updates = new Updates({ way, settings, programs: w.programs, images: w.images, version: VERSION, architecture: 'x64', busy: () => w.busy, leave: () => void w.left++, log, now: () => new Date(now) })
  return w
}
const lookOnce = async (w: World, byHand = false) => {
  await w.updates.look(byHand)
  w.updates.stop()
  return w.updates.state
}
beforeEach(() => Object.assign(served, { release: '', signature: '', files: {}, cuts: [], asked: [] }))

/** A file to which nothing can be written, as on a disk that is full. */
function fullDisk(): { to: string; away(): void } {
  if (existsSync('/dev/full')) {
    // every write to it is answered as by a full disk
    const to = join(root, 'no-room')
    symlinkSync('/dev/full', to)
    return { to, away: () => {} }
  }
  // A Mac has nothing of the kind, but makes a small disk of a file, and that one is filled
  const [image, disk] = [join(root, 'small.dmg'), join(root, 'small')]
  const hdiutil = (...words: string[]) => {
    const { success, stderr } = Bun.spawnSync(['hdiutil', ...words], { stdout: 'ignore' })
    if (!success) throw new Error(`hdiutil ${words[0]}: ${stderr.toString()}`)
  }
  mkdirSync(disk)
  hdiutil('create', '-size', '1m', '-fs', 'HFS+', '-volname', 'small', image)
  hdiutil('attach', '-nobrowse', '-mountpoint', disk, image)
  for (const size of [65_536, 4096, 1]) {
    try {
      for (;;) appendFileSync(join(disk, 'rest'), new Uint8Array(size))
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOSPC') throw err
    }
  }
  return { to: join(disk, 'no-room'), away: () => hdiutil('detach', '-force', disk) }
}

describe('a file of a release', () => {
  const signal = new AbortController().signal
  const way = { server: platform.url.origin, proxy: null, ca: null }
  test('goes on where the line broke, and is whole', async () => {
    serve(NEXT)
    served.cuts = [100_000, 1, 70_000]
    const to = join(root, 'whole', 'file')
    const release = JSON.parse(served.release) as Release
    await fetchFile(way, release, 'nexgile-runner-linux-x64.tar.gz', to, signal)
    expect(said(new Uint8Array(readFileSync(to)))).toEqual(release.files['nexgile-runner-linux-x64.tar.gz']!)
    expect(served.asked.map((a) => a.split('?')[1])).toEqual([undefined, 'from=100000', 'from=100001', 'from=170001'] as string[])
  }, 20_000)
  test('that was changed, is longer, or is none of the release is refused, and nothing of it stays', async () => {
    serve(NEXT)
    const release = JSON.parse(served.release) as Release
    const name = 'nexgile-machine-linux-x64'
    const to = join(root, 'changed', 'file')
    served.files[name] = program(NEXT.replace('9', '8'))
    await expect(fetchFile(way, release, name, to, signal)).rejects.toMatchObject({ code: 'signature' })
    await Bun.sleep(100)
    expect(existsSync(to)).toBe(false)
    served.files[name] = new Uint8Array(5_000)
    await expect(fetchFile(way, release, name, to, signal)).rejects.toMatchObject({ code: 'signature' })
    await expect(fetchFile(way, release, 'nexgile-machine-windows-x64', to, signal)).rejects.toMatchObject({ code: 'fetch_failed' })
  })
  // Windows makes no small disk without a driver for it
  test.skipIf(isWindows)('the disk is full in the middle of it: said as such, and the program goes on', async () => {
    serve(NEXT)
    const { to, away } = fullDisk()
    try {
      await expect(fetchFile(way, JSON.parse(served.release) as Release, 'nexgile-runner-linux-x64.tar.gz', to, signal, () => 1e9)).rejects.toMatchObject({ code: 'no_space' })
      await Bun.sleep(100)
    } finally {
      away()
    }
  }, 30_000)
  test('is not begun when the disk has no room for it, with what it is unpacked', async () => {
    serve(NEXT)
    const release = JSON.parse(served.release) as Release
    const to = join(root, 'full', 'file')
    await expect(fetchFile(way, release, 'nexgile-runner-linux-x64.tar.gz', to, signal, () => 1_400_000)).rejects.toMatchObject({ code: 'no_space' })
    await fetchFile(way, release, 'nexgile-runner-linux-x64.tar.gz', to, signal, () => 1_600_000)
  })
})

describe('the first image', () => {
  test('of this version is fetched at once, whatever the time is, tried, and kept under a name', async () => {
    serve(VERSION)
    const w = world()
    expect(w.images.current).toBeNull()
    expect(await lookOnce(w)).toEqual({ state: 'current', version: null, at: null, problem: null })
    expect(w.images.current).toBe(id('a'))
    expect(w.docker).toContainEqual(['tag', id('a'), `nexgile-machine/runner:${VERSION}`])
    expect(w.images.knows(id('a')) && !w.images.knows(id('b')) && !w.images.knows('nexgile-machine/runner')).toBe(true)
    // the next start tries it and fetches nothing
    served.asked = []
    const again = world({ folder: w.settings.folder })
    expect(again.images.current).toBeNull()
    await again.images.look()
    expect(again.images.current).toBe(id('a'))
    expect(served.asked).toEqual([])
    // somebody cleaned up
    const cleaned = world({ folder: w.settings.folder })
    cleaned.gone.add(id('a'))
    await cleaned.images.look()
    expect(cleaned.images.current).toBeNull()
  })
  test('that does not start is not used, is said, and is not fetched again each time', async () => {
    serve(VERSION)
    const w = world()
    w.broken = 'The sandbox for commands does not start in a container of this machine: no'
    await lookOnce(w)
    expect(w.images.current).toBeNull()
    expect(w.updates.imageProblem).toContain('The sandbox')
    served.asked = []
    w.broken = null
    const again = world({ folder: w.settings.folder })
    await lookOnce(again)
    expect(again.images.current).toBe(id('a'))
    expect(served.asked.filter((a) => a.includes('programs'))).toEqual([])
  })
  test("the company's own is taken as Docker has it, and never pulled", async () => {
    const w = world({ own: true })
    w.gone.add('company/runner:1')
    await lookOnce(w)
    expect(w.updates.imageProblem).toContain('docker pull company/runner:1')
    w.gone.clear()
    await w.images.look()
    expect(w.images.current).toBe(id('c'))
    expect(w.docker.some(([word]) => word === 'pull' || word === 'load')).toBe(false)
  })
})

/** The programs here are scripts of `sh`. On Windows native.integration.ts takes a real new version. */
describe.skipIf(isWindows)('a newer version', () => {
  const ready = async (options: Parameters<typeof world>[0] = {}) => {
    serve(VERSION)
    const w = world(options)
    await w.updates.look()
    served.asked = []
    return w
  }
  test('waits for the time that the company set', async () => {
    const w = await ready()
    serve(NEXT)
    expect(await lookOnce(w)).toEqual({ state: 'waiting', version: NEXT, at: new Date('2026-12-31T02:00:00').toISOString(), problem: null })
    expect(served.asked).toEqual(['/api/v1/machines/release'])
    expect(w.left).toBe(0)
  })
  test('is made ready and takes over in that time, when no work is under way', async () => {
    const w = await ready({ now: '2026-12-31T02:30:00' })
    serve(NEXT)
    w.busy = 1
    const looked = lookOnce(w)
    await Bun.sleep(600)
    expect([w.left, w.updates.state.state]).toEqual([0, 'updating'])
    w.busy = 0
    await looked
    expect(w.left).toBe(1)
    expect(w.programs.read()).toEqual({ version: NEXT, before: VERSION, onTrial: true, starts: 0, wentBack: null })
    expect(w.programs.command(NEXT)).toEqual([w.programs.pathOf(NEXT)])
    expect(w.docker.filter(([word]) => word === 'try')).toHaveLength(1)
  })
  test('is taken at once when a person asks, when the platform gives no more work, and without an image', async () => {
    const hand = await ready({ updates: { automatic: false } })
    serve(NEXT)
    expect(await lookOnce(hand)).toEqual({ state: 'off', version: NEXT, at: null, problem: null })
    const again = world({ folder: hand.settings.folder, updates: { automatic: false } })
    await lookOnce(again, true)
    expect(again.left).toBe(1)
    const old = await ready()
    serve(NEXT)
    old.updates.outdated(true)
    await old.updates.look(true)
    old.updates.stop()
    expect(old.left).toBeGreaterThan(0)
    serve(NEXT)
    const first = world()
    await lookOnce(first)
    expect(first.left).toBe(1)
  })
  test('with a signature of somebody else, or changed after it was signed, is refused and said', async () => {
    const w = await ready({ now: '2026-12-31T02:30:00' })
    serve(NEXT, { key: theirs })
    expect(await lookOnce(w)).toMatchObject({ state: 'went_back', version: null, problem: 'signature' })
    serve(NEXT)
    served.release = served.release.replace(NEXT, '9.9.9')
    await w.updates.look()
    expect(w.updates.state.problem).toBe('signature')
    // signed, and a file of it was changed on the way
    serve(NEXT)
    served.files['nexgile-machine-linux-x64'] = program(NEXT, 1)
    const file = world({ folder: w.settings.folder, now: '2026-12-31T02:30:00' })
    expect(await lookOnce(file)).toMatchObject({ state: 'went_back', version: NEXT, problem: 'signature' })
    expect(w.left + file.left).toBe(0)
  })
  test('that is older, though signed, is never taken', async () => {
    const w = await ready({ now: '2026-12-31T02:30:00' })
    serve('0.9.0')
    expect(await lookOnce(w, true)).toEqual({ state: 'current', version: null, at: null, problem: null })
    expect(w.left).toBe(0)
  })
  test('whose program or image does not start here is refused, and not tried again in the same night', async () => {
    for (const make of [() => serve(NEXT, { file: program(NEXT, 1) }), () => serve(NEXT, { file: program('9.0.1') })]) {
      const w = await ready({ now: '2026-12-31T02:30:00' })
      make()
      expect(await lookOnce(w)).toMatchObject({ state: 'went_back', version: NEXT, problem: 'not_started' })
      expect(w.left).toBe(0)
    }
    const w = await ready({ now: new Date().toISOString(), updates: { from: '12:00', to: '12:00' } })
    serve(NEXT, { change: { images: { x64: { ref: `registry.example.test/runner@${id('b')}`, archive: null }, arm64: null } } })
    w.broken = 'no'
    expect(await lookOnce(w)).toMatchObject({ state: 'went_back', version: NEXT, problem: 'not_started' })
    expect(w.docker).toContainEqual(['pull', '--quiet', `registry.example.test/runner@${id('b')}`])
    expect(w.images.current).toBe(id('a'))
    served.asked = []
    w.broken = null
    await w.updates.look()
    expect(served.asked).toEqual(['/api/v1/machines/release'])
    expect(w.updates.state.state).toBe('went_back')
  })
  test('without a key that counts nothing is taken, and the page can say so', async () => {
    serve(VERSION)
    const w = world({ updates: { releaseKeys: [] } })
    expect(await lookOnce(w)).toEqual({ state: 'off', version: null, at: null, problem: null })
    expect(w.updates.imageProblem).toContain('no key')
    expect(served.asked).toEqual([])
  })
  test('that cannot be fetched is tried again later', async () => {
    const w = await ready({ now: '2026-12-31T02:30:00' })
    serve(NEXT, { change: { files: {} } })
    expect(await lookOnce(w)).toMatchObject({ state: 'waiting', version: NEXT, problem: 'fetch_failed' })
    expect(w.programs.read().wentBack).toBeNull()
  })
})

describe('the one that watches', () => {
  type Behave = (o: { version: string; programs: Programs; exit(code: number): void }) => void
  /** Programs that do what `behave` says, each version its own; resolves when the watching ends. */
  function watched(behave: Record<string, Behave>, prepare: (programs: Programs) => void) {
    const programs = new Programs(join(root, `watch-${n++}`))
    mkdirSync(join(programs.pathOf(NEXT), '..'), { recursive: true })
    writeFileSync(programs.pathOf(NEXT), 'x')
    prepare(programs)
    const started: string[] = []
    const events: string[] = []
    const over = new AbortController()
    const say = (event: string) => void events.push(event)
    const done = supervise({
      programs,
      log: { info: say, warn: say },
      signal: over.signal,
      trialMs: 500,
      againMs: 10,
      args: ['--folder', 'f'],
      spawn(command) {
        expect(command.slice(-3)).toEqual(['work', '--folder', 'f'])
        const version = command[0] === programs.pathOf(NEXT) ? NEXT : VERSION
        started.push(version)
        let exit!: (code: number) => void
        const exited = new Promise<number>((resolve) => (exit = resolve))
        behave[version]!({ version, programs, exit })
        return { exited, kill: () => exit(143) }
      },
    })
    return { programs, started, events, over, done }
  }
  const alive: Behave = ({ version, programs }) => void setTimeout(() => writeFileSync(join(programs.pathOf('x'), '../../../alive.json'), JSON.stringify({ version, at: new Date().toISOString() })), 50)

  test('starts the new version, and keeps it once it was connected', async () => {
    let is = false
    const w = watched({ [VERSION]: ({ exit, programs }) => (is ? null : ((is = true), programs.tryNext(NEXT, VERSION), exit(NEW_VERSION))), [NEXT]: alive }, () => {})
    await Bun.sleep(800)
    expect(w.started).toEqual([VERSION, NEXT])
    expect(w.programs.read()).toEqual({ version: NEXT, before: VERSION, onTrial: false, starts: 0, wentBack: null })
    w.over.abort()
    expect(await w.done).toBe(0)
  })
  test('goes back when the new one ends, and when it finds no connection', async () => {
    const ends = watched({ [NEXT]: ({ exit }) => exit(1), [VERSION]: () => {} }, (p) => p.tryNext(NEXT, VERSION))
    const alone = watched({ [NEXT]: () => {}, [VERSION]: () => {} }, (p) => p.tryNext(NEXT, VERSION))
    await Bun.sleep(1_200)
    expect(ends.started).toEqual([NEXT, NEXT, VERSION])
    expect(ends.programs.read()).toMatchObject({ version: VERSION, onTrial: false, wentBack: { version: NEXT, problem: 'not_started', tries: 1 } })
    expect(alone.started).toEqual([NEXT, VERSION])
    expect(alone.programs.read()).toMatchObject({ version: VERSION, wentBack: { version: NEXT, problem: 'not_connected', tries: 1 } })
    for (const w of [ends, alone]) (w.over.abort(), await w.done)
  })
  test(`a version that went back ${TRIES} times is left alone`, async () => {
    serve(VERSION)
    const w = world({ now: '2027-01-20T02:30:00' })
    await w.updates.look()
    for (let i = 0; i < TRIES; i++) w.programs.failed(NEXT, 'not_connected', new Date('2027-01-02T02:00:00Z'))
    serve(NEXT)
    expect(await lookOnce(w)).toMatchObject({ state: 'went_back', version: NEXT, problem: 'not_connected' })
    expect(w.left).toBe(0)
  })
  // This one starts the version that came, as the tests of 'a newer version' do.
  test.skipIf(isWindows)('and a newer one that comes after it is taken', async () => {
    serve(VERSION)
    const w = world({ now: '2027-01-20T02:30:00' })
    await w.updates.look()
    for (let i = 0; i < TRIES; i++) w.programs.failed(NEXT, 'not_connected', new Date('2027-01-02T02:00:00Z'))
    const newer = world({ folder: w.settings.folder, now: '2027-01-20T02:30:00' })
    serve('9.0.1')
    await lookOnce(newer)
    expect(newer.left).toBe(1)
  })
  test('starts one that ended again, and ends itself when nothing can come of it', async () => {
    let starts = 0
    const w = watched({ [VERSION]: ({ exit }) => exit(++starts < 4 ? 1 : HOPELESS) }, () => {})
    expect(await w.done).toBe(HOPELESS)
    expect(starts).toBe(4)
  })
  test('an installed program that is newer than what was put there goes first', () => {
    const folder = join(root, `newer-${n++}`)
    const programs = new Programs(folder)
    mkdirSync(join(programs.pathOf('0.5.0'), '..'), { recursive: true })
    writeFileSync(programs.pathOf('0.5.0'), 'x')
    programs.write({ version: '0.5.0', before: null, onTrial: false, starts: 0, wentBack: null })
    expect(programs.read().version).toBe(VERSION)
    // what is written down and is not there
    programs.write({ version: NEXT, before: null, onTrial: false, starts: 0, wentBack: null })
    expect(programs.read().version).toBe(VERSION)
    writeFileSync(join(folder, 'program.json'), 'not json')
    expect(programs.read().version).toBe(VERSION)
  })
})

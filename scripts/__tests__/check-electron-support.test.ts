/**
 * DSK-17: scripts/check-electron-support.ts, with fixture lists and no network.
 */
import { describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  checkSupport,
  eolProblem,
  FETCH_PAUSE_MS,
  FETCH_TRIES,
  parseArgs,
  RELEASES_URL,
  runCheck,
  shippedVersion,
  supportedMajors,
  type CheckOptions,
  type Deps,
  type ElectronRelease,
} from '../check-electron-support'

const ROOT = resolve(import.meta.dir, '..', '..')
const FIXTURES = join(import.meta.dir, 'fixtures')
const NOW = new Date('2026-11-29T12:00:00Z')
/** releases.json as it was on 2026-11-29, stable releases of 38 and later plus a few prereleases. */
const RELEASES_2026_11_29 = join(FIXTURES, 'electron-releases-2026-11-29.json')

/** A day `n` days before NOW, as releases.json writes dates. */
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)

const LIST: ElectronRelease[] = [
  { version: '46.0.0-beta.1', date: daysAgo(1) },
  { version: '47.0.0-nightly.20261126', date: daysAgo(3) },
  { version: '45.5.0', date: daysAgo(5) },
  { version: '45.4.1', date: daysAgo(11) },
  { version: '44.11.6', date: daysAgo(8) },
  { version: '43.8.13', date: daysAgo(8) },
  { version: '42.11.18', date: daysAgo(20) },
  { version: '39.8.10', date: '2026-05-05' },
]

/** A folder holding `node_modules/electron/package.json` at `version`. */
function rootWith(version: string): string {
  const root = mkdtempSync(join(tmpdir(), 'electron-support-'))
  mkdirSync(join(root, 'node_modules', 'electron'), { recursive: true })
  writeFileSync(join(root, 'node_modules', 'electron', 'package.json'), JSON.stringify({ name: 'electron', version }))
  return root
}

/** Runs the check on `version` against `list` (or a failing fetch) and returns the exit code and what it printed. */
async function run(version: string, opts: Partial<CheckOptions>, list: unknown[] | Error = LIST) {
  const root = rootWith(version)
  const lines: string[] = []
  const urls: string[] = []
  const sleeps: number[] = []
  const deps: Partial<Deps> = {
    root,
    now: () => NOW,
    fetchJson: async url => {
      urls.push(url)
      if (list instanceof Error) throw list
      return list
    },
    sleep: async ms => { sleeps.push(ms) },
    log: line => lines.push(line),
    summary: () => {},
  }
  try {
    const code = await runCheck({ release: false, warn: false, ...opts }, deps)
    return { code, lines, urls, sleeps, out: lines.join('\n') }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

describe('check-electron-support', () => {
  it('a supported major passes', async () => {
    const r = await run('44.11.6', {})
    expect(r.code).toBe(0)
    expect(r.out).toContain('Electron 44.11.6 is supported')
    expect(r.urls).toEqual([RELEASES_URL])
  })

  it('an unsupported major fails with the message', async () => {
    const r = await run('39.2.7', {})
    expect(r.code).toBe(1)
    expect(r.lines).toContain('::error::Electron 39 is not supported (supported: 45, 44, 43)')
  })

  it('ignores prereleases (46.0.0-beta.1, nightlies): they are no major of their own', async () => {
    expect(supportedMajors(LIST)).toEqual([45, 44, 43])
    const r = await run('43.8.13', { release: true })
    expect(r.code).toBe(0)
    // The newest release named is the newest stable one
    expect(r.out).toContain('Newest: 45.5.0')
  })

  it('a newer patch of the same major out for 8 days fails with --release and passes without it', async () => {
    const list = [{ version: '45.5.0', date: daysAgo(8) }, { version: '45.4.1', date: daysAgo(30) }, ...LIST.slice(4)]
    const release = await run('45.4.1', { release: true }, list)
    expect(release.code).toBe(1)
    expect(release.lines).toContain(`::error::Electron 45.4.1 is behind 45.5.0, released ${daysAgo(8)}`)
    expect((await run('45.4.1', {}, list)).code).toBe(0)
  })

  it('a newer patch out for 2 days passes with --release', async () => {
    const list = [{ version: '45.5.0', date: daysAgo(2) }, { version: '45.4.1', date: daysAgo(30) }, ...LIST.slice(4)]
    const r = await run('45.4.1', { release: true }, list)
    expect(r.code).toBe(0)
    expect(r.out).toContain('Electron 45.4.1 is supported')
  })

  it('names the newest overdue release when several newer patches came out', () => {
    const list = [{ version: '45.6.0', date: daysAgo(1) }, { version: '45.5.0', date: daysAgo(9) }, { version: '45.4.2', date: daysAgo(12) }, { version: '45.4.1', date: daysAgo(30) }, ...LIST.slice(4)]
    expect(checkSupport('45.4.1', list, { release: true, now: NOW }).problems).toEqual([`Electron 45.4.1 is behind 45.5.0, released ${daysAgo(9)}`])
  })

  it('a fetch failure exits 1 with --release and 0 with a warning without it, after 3 tries 5 s apart', async () => {
    const release = await run('45.5.0', { release: true }, new Error('timed out'))
    expect(release.code).toBe(1)
    expect(release.urls).toHaveLength(FETCH_TRIES)
    expect(release.sleeps).toEqual(Array(FETCH_TRIES - 1).fill(FETCH_PAUSE_MS))
    expect(release.out).toContain('::error::Could not read the Electron releases (timed out)')
    const plain = await run('45.5.0', {}, new Error('timed out'))
    expect(plain.code).toBe(0)
    expect(plain.out).toContain('::warning::Could not read the Electron releases (timed out)')
  })

  it('--warn turns every failure into a warning and exit 0', async () => {
    const unsupported = await run('39.2.7', { warn: true, release: true })
    expect(unsupported.code).toBe(0)
    expect(unsupported.lines).toContain('::warning::Electron 39 is not supported (supported: 45, 44, 43)')
    expect((await run('45.5.0', { warn: true, release: true }, new Error('offline'))).code).toBe(0)
  })

  it('on releases.json of 2026-11-29: 39.2.7 is not supported (45, 44, 43), 45.5.0 is', async () => {
    const list = JSON.parse(readFileSync(RELEASES_2026_11_29, 'utf-8')) as ElectronRelease[]
    expect(checkSupport('39.2.7', list, { release: true, now: NOW }).problems).toEqual(['Electron 39 is not supported (supported: 45, 44, 43)', 'Electron 39.2.7 is behind 39.8.10, released 2026-05-05'])
    expect(checkSupport('45.5.0', list, { release: true, now: NOW }).problems).toEqual([])
  })

  it('reads --releases-file instead of fetching', async () => {
    const r = await run('45.5.0', { releasesFile: join(FIXTURES, 'electron-releases-unsupported.json') })
    expect(r.urls).toEqual([])
    expect(r.code).toBe(1)
    expect(r.lines).toContain('::error::Electron 45 is not supported (supported: 52, 51, 50)')
  })

  it('reads the shipped version from node_modules, else from bun.lock', () => {
    const root = rootWith('45.5.0')
    try {
      expect(shippedVersion(root)).toBe('45.5.0')
      rmSync(join(root, 'node_modules'), { recursive: true })
      writeFileSync(join(root, 'bun.lock'), '{\n  "packages": {\n    "electron": ["electron@44.11.6", "", {}, "sha512-x"],\n  }\n}\n')
      expect(shippedVersion(root)).toBe('44.11.6')
      rmSync(join(root, 'bun.lock'))
      expect(() => shippedVersion(root)).toThrow('neither installed')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
    // The repository's own: what is installed is what bun.lock resolves
    const lock = readFileSync(join(ROOT, 'bun.lock'), 'utf-8')
    expect(lock).toContain(`"electron": ["electron@${shippedVersion(ROOT)}"`)
  })

  it('end of life: less than the given days away (or passed) is a problem, further away or unknown is not', () => {
    const cycles = [{ cycle: '45', eol: '2027-04-27' }, { cycle: '44', eol: daysAgo(-30) }, { cycle: '39', eol: '2026-05-05' }, { cycle: '43', eol: false }, { cycle: '42', eol: true }]
    expect(eolProblem(45, cycles, 60, NOW)).toBeNull()
    expect(eolProblem(44, cycles, 60, NOW)).toBe(`Electron 44 reaches its end of life on ${daysAgo(-30)}, in 30 days`)
    expect(eolProblem(39, cycles, 60, NOW)).toBe('Electron 39 reached its end of life on 2026-05-05')
    expect(eolProblem(43, cycles, 60, NOW)).toBeNull()
    expect(eolProblem(42, cycles, 60, NOW)).toBe('Electron 42 has reached its end of life')
    expect(eolProblem(41, cycles, 60, NOW)).toBeNull()
  })

  it('--eol-within adds the end-of-life problem; a failed end-of-life fetch only warns', async () => {
    const root = rootWith('44.11.6')
    const lines: string[] = []
    const eolFile = join(root, 'eol.json')
    writeFileSync(eolFile, JSON.stringify([{ cycle: '44', eol: daysAgo(-20) }]))
    const deps: Partial<Deps> = { root, now: () => NOW, fetchJson: async () => LIST, sleep: async () => {}, log: l => lines.push(l), summary: () => {} }
    try {
      expect(await runCheck({ release: false, warn: false, eolWithinDays: 60, eolFile }, deps)).toBe(1)
      expect(lines).toContain(`::error::Electron 44 reaches its end of life on ${daysAgo(-20)}, in 20 days`)
      lines.length = 0
      const failingEol: Partial<Deps> = { ...deps, fetchJson: async url => { if (url === RELEASES_URL) return LIST; throw new Error('offline') } }
      expect(await runCheck({ release: false, warn: false, eolWithinDays: 60 }, failingEol)).toBe(0)
      expect(lines.some(l => l.startsWith("::warning::Could not read Electron's end-of-life dates"))).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('parses its arguments and refuses unknown ones', () => {
    expect(parseArgs([])).toEqual({ release: false, warn: false })
    expect(parseArgs(['--release', '--warn', '--releases-file', 'x.json', '--eol-within', '60', '--eol-file', 'e.json'])).toEqual({ release: true, warn: true, releasesFile: 'x.json', eolWithinDays: 60, eolFile: 'e.json' })
    expect(() => parseArgs(['--releases-file'])).toThrow('--releases-file needs a value')
    expect(() => parseArgs(['--eol-within', 'soon'])).toThrow('whole number')
    expect(() => parseArgs(['--fast'])).toThrow('Unknown argument: --fast')
  })
})

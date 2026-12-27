import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { spawnSync } from 'child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { delimiter, join } from 'path'
import { createFakeCommand, FAKE_COMMAND_SETUP_MS } from '../../../shared/src/__tests__/fake-command.ts'
import { checkGitHubCli, ghWorkingFolder, probeGhAuthStatus, type GhProbeResult } from './github-cli-check'

// THR-02 (#143): "Before you start" says whether gh is installed and signed in while a new
// project's threads open pull requests, says what to do when it is not, and Check again passes
// once it is.

const probe = (result: GhProbeResult) => async () => result

describe('checkGitHubCli', () => {
  it('names each problem', async () => {
    expect(await checkGitHubCli(null, probe({ missing: false, ok: true, output: '' }))).toMatchObject({ ok: true })
    expect(await checkGitHubCli(null, probe({ missing: true, ok: false, output: 'spawn gh ENOENT' }))).toEqual(
      expect.objectContaining({ ok: false, problem: 'gh-missing' }),
    )
    // Signed out: the step's own words say what to do, so no second line.
    const signedOut = await checkGitHubCli(null, probe({
      missing: false, ok: false, output: 'You are not logged into any GitHub hosts. To log in, run: gh auth login',
    }))
    expect(signedOut).toMatchObject({ ok: false, problem: 'gh-signed-out' })
    expect(signedOut.detail).toBeUndefined()
    // A refused token is signed out too, with gh's own words.
    const refused = await checkGitHubCli(null, probe({ missing: false, ok: false, output: 'The token in GH_TOKEN is invalid.' }))
    expect(refused).toMatchObject({ ok: false, problem: 'gh-signed-out', detail: 'The token in GH_TOKEN is invalid.' })
    expect(await checkGitHubCli(null, probe({ missing: false, ok: false, timedOut: true, output: 'killed' }))).toMatchObject({
      ok: false, problem: 'gh-error', detail: 'killed',
    })
  })

  it("does not ask gh where the app opens the requests itself, such as in a GitLab repository of a cloud workspace (#1113)", async () => {
    const folder = mkdtempSync(join(tmpdir(), 'oss-1113-gh-'))
    const asked: string[] = []
    const gh = async (cwd: string) => { asked.push(cwd); return { missing: false, ok: false, output: 'You are not logged into any GitHub hosts.' } }
    try {
      expect(await checkGitHubCli(folder, gh, async () => 'gitlab')).toMatchObject({ ok: true, requests: 'gitlab' })
      expect(await checkGitHubCli(folder, gh, async () => 'none')).toMatchObject({ ok: false, requests: 'none' })
      expect(asked).toEqual([])
      expect(await checkGitHubCli(folder, gh, async () => 'agent')).toMatchObject({ ok: false, problem: 'gh-signed-out' })
      expect(asked).toEqual([folder])
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })

  it('says that a repository without a remote has nowhere to open a pull request, though gh is signed in', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'oss-1118-gh-'))
    const signedIn = probe({ missing: false, ok: true, output: '' })
    const git = (...args: string[]) => expect(spawnSync('git', args, { cwd: folder }).status).toBe(0)
    try {
      // Not a repository yet: gh decides, as before
      expect(await checkGitHubCli(folder, signedIn)).toMatchObject({ ok: true })
      git('init', '-q')
      expect(await checkGitHubCli(folder, signedIn)).toMatchObject({ ok: false, problem: 'no-remote' })
      // Requests the app opens itself are the host's business
      expect(await checkGitHubCli(folder, signedIn, async () => 'none')).toMatchObject({ ok: false, requests: 'none' })
      git('remote', 'add', 'upstream', 'https://github.com/example/app.git')
      expect(await checkGitHubCli(folder, signedIn)).toMatchObject({ ok: true })
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })

  it('runs in the folder when it can be read, else in the home folder', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'thr02-gh-'))
    try {
      expect(ghWorkingFolder(folder, '/home/me')).toBe(folder)
      expect(ghWorkingFolder(join(folder, 'missing'), '/home/me')).toBe('/home/me')
      expect(ghWorkingFolder('relative/path', '/home/me')).toBe('/home/me')
      expect(ghWorkingFolder('', '/home/me')).toBe('/home/me')
      expect(ghWorkingFolder(undefined, '/home/me')).toBe('/home/me')
      let ranIn = ''
      await checkGitHubCli(folder, async (cwd) => { ranIn = cwd; return { missing: false, ok: true, output: '' } })
      expect(ranIn).toBe(folder)
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })
})

/**
 * A stand-in gh: signed in once the file THR02_GH_SIGNED_IN names exists, as after `gh auth login`; with
 * THR02_GH_HANGS set it never answers.
 */
const GH_SCRIPT = `import { existsSync } from 'node:fs'
const [command, sub] = process.argv.slice(2)
if (command === 'auth' && sub === 'status') {
  if (process.env.THR02_GH_HANGS) setTimeout(() => {}, 600_000)
  else if (existsSync(process.env.THR02_GH_SIGNED_IN ?? '')) { console.log('Logged in to github.com account octo'); process.exit(0) }
  else { console.error('You are not logged into any GitHub hosts. To log in, run: gh auth login'); process.exit(1) }
} else process.exit(2)
`

describe('probeGhAuthStatus with a gh on PATH', () => {
  let bin: string
  // The name the environment has it under (`Path` on Windows), so that setting it replaces the search path
  const pathKey = Object.keys(process.env).find(name => name.toUpperCase() === 'PATH') ?? 'PATH'
  let savedPath: string | undefined
  const signedIn = () => join(bin, 'signed-in')

  beforeEach(() => {
    bin = mkdtempSync(join(tmpdir(), 'thr02-bin-'))
    savedPath = process.env[pathKey]
    // Started once here: the first start of a new .exe on Windows can take seconds (the virus checker)
    spawnSync(createFakeCommand(bin, 'gh', GH_SCRIPT), ['--version'], { timeout: FAKE_COMMAND_SETUP_MS / 2 })
    process.env.THR02_GH_SIGNED_IN = signedIn()
    process.env[pathKey] = `${bin}${delimiter}${savedPath ?? ''}`
  }, FAKE_COMMAND_SETUP_MS)
  afterEach(async () => {
    process.env[pathKey] = savedPath
    delete process.env.THR02_GH_SIGNED_IN
    delete process.env.THR02_GH_HANGS
    // On Windows a gh that just ended, run in this folder, can hold it for a moment (EBUSY, Tests run 48963885083)
    for (let attempt = 0; ; attempt++) {
      try {
        rmSync(bin, { recursive: true, force: true })
        return
      } catch (error) {
        if (attempt >= 30) throw error
        await Bun.sleep(100)
      }
    }
  })

  it('says signed out, then passes on Check again after sign-in', async () => {
    expect(await checkGitHubCli(bin)).toMatchObject({ ok: false, problem: 'gh-signed-out' })
    writeFileSync(signedIn(), '')
    expect(await checkGitHubCli(bin)).toMatchObject({ ok: true })
  }, FAKE_COMMAND_SETUP_MS)

  // THR-02-14: a gh that never answers is stopped at the timeout; the check says it could not be
  // made (Create stays enabled: the dialog never waits on it to create).
  it('stops a gh that hangs and reports it as an error', async () => {
    process.env.THR02_GH_HANGS = '1'
    const started = Date.now()
    const result = await probeGhAuthStatus(tmpdir(), 500)
    expect(Date.now() - started).toBeLessThan(5_000)
    expect(result).toMatchObject({ missing: false, ok: false, timedOut: true })
    expect(await checkGitHubCli(null, async () => result)).toMatchObject({ ok: false, problem: 'gh-error' })
  })

  it('says gh is missing when it is not on PATH', async () => {
    process.env[pathKey] = join(bin, '..', 'no-such-bin')
    const result = await probeGhAuthStatus(tmpdir())
    expect(result.missing).toBe(true)
  })
})

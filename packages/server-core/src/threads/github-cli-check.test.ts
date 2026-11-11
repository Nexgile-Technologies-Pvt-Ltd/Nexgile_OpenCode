import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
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

describe('probeGhAuthStatus with a gh on PATH', () => {
  let bin: string
  let savedPath: string | undefined
  const signedIn = () => join(bin, 'signed-in')

  beforeEach(() => {
    bin = mkdtempSync(join(tmpdir(), 'thr02-bin-'))
    savedPath = process.env.PATH
    // A stand-in gh: signed in once the marker file exists, as after `gh auth login`.
    writeFileSync(join(bin, 'gh'), `#!/bin/sh
if [ "$1" = "auth" ] && [ "$2" = "status" ]; then
  if [ -f "${signedIn()}" ]; then echo "Logged in to github.com account octo"; exit 0; fi
  echo "You are not logged into any GitHub hosts. To log in, run: gh auth login" >&2; exit 1
fi
exit 2
`)
    chmodSync(join(bin, 'gh'), 0o755)
    process.env.PATH = `${bin}:${savedPath ?? ''}`
  })
  afterEach(() => {
    process.env.PATH = savedPath
    rmSync(bin, { recursive: true, force: true })
  })

  it.skipIf(process.platform === 'win32')('says signed out, then passes on Check again after sign-in', async () => {
    expect(await checkGitHubCli(bin)).toMatchObject({ ok: false, problem: 'gh-signed-out' })
    writeFileSync(signedIn(), '')
    expect(await checkGitHubCli(bin)).toMatchObject({ ok: true })
  })

  // THR-02-14: a gh that never answers is stopped at the timeout; the check says it could not be
  // made (Create stays enabled: the dialog never waits on it to create).
  it.skipIf(process.platform === 'win32')('stops a gh that hangs and reports it as an error', async () => {
    writeFileSync(join(bin, 'gh'), '#!/bin/sh\nexec sleep 600\n')
    chmodSync(join(bin, 'gh'), 0o755)
    const started = Date.now()
    const result = await probeGhAuthStatus(tmpdir(), 500)
    expect(Date.now() - started).toBeLessThan(5_000)
    expect(result).toMatchObject({ missing: false, ok: false, timedOut: true })
    expect(await checkGitHubCli(null, async () => result)).toMatchObject({ ok: false, problem: 'gh-error' })
  })

  it.skipIf(process.platform === 'win32')('says gh is missing when it is not on PATH', async () => {
    process.env.PATH = bin.replace(/[^/]+$/, 'no-such-bin')
    const result = await probeGhAuthStatus(tmpdir())
    expect(result.missing).toBe(true)
  })
})

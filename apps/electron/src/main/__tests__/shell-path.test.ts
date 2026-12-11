/**
 * DSK-12: on macOS the app takes the login shell's PATH, and keeps what the PATH it was started with adds.
 * A CI job's Bun (setup-bun puts it on the job's PATH) was lost, so the agent's runtime fell back to Electron.
 */
import { describe, expect, it } from 'bun:test'
import { mergeShellPath } from '../shell-path'

describe('mergeShellPath', () => {
  it("puts the started-with entries the shell's lacks first, then the shell's entries in their order", () => {
    expect(mergeShellPath('/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin', '/Users/runner/.bun/bin:/usr/bin:/bin'))
      .toBe('/Users/runner/.bun/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin')
    // A folder put on PATH for this start wins over the same command in the shell's folders (the e2e's fake gh
    // over the runner's /opt/homebrew/bin/gh), and entries both have keep the shell's order
    expect(mergeShellPath('/opt/homebrew/bin:/usr/bin', '/tmp/e2e/bin:/usr/bin:/opt/homebrew/bin:/tmp/e2e/more'))
      .toBe('/tmp/e2e/bin:/tmp/e2e/more:/opt/homebrew/bin:/usr/bin')
  })

  it("changes nothing when started from Finder (launchd's PATH is already in the shell's)", () => {
    const shell = '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin'
    expect(mergeShellPath(shell, '/usr/bin:/bin:/usr/sbin:/sbin')).toBe(shell)
  })

  it('keeps the started-with PATH when the shell gives none, and drops empty entries and repeats', () => {
    expect(mergeShellPath(undefined, '/a::/b:/a')).toBe('/a:/b')
    expect(mergeShellPath('', '/a')).toBe('/a')
    expect(mergeShellPath('/a::/a', undefined)).toBe('/a')
  })

  it('leaves an empty PATH as it was', () => {
    expect(mergeShellPath('', '')).toBe('')
    expect(mergeShellPath(undefined, undefined)).toBeUndefined()
  })
})

/**
 * DSK-01: verify-signature checks the app in release/mac*, inside each .dmg and
 * inside each .zip, with the command runner stubbed (no macOS tools needed).
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { checkMacDmg, checkMacZip, readAuthenticode, verifyMac, type CommandResult, type CommandRunner } from '../release/verify-signature'

const SIGNED = [
  'Executable=/x/Nexgile Code.app/Contents/MacOS/Nexgile Code',
  'CodeDirectory v=20500 size=1 flags=0x10000(runtime) hashes=1+7 location=embedded',
  'Authority=Developer ID Application: Nexgile Technologies Private Limited (TEAM123)',
  'Authority=Developer ID Certification Authority',
  'Authority=Apple Root CA',
  'Timestamp=29 Nov 2026 at 12:00:00',
  'TeamIdentifier=TEAM123',
].join('\n')
const UNSIGNED = 'Nexgile Code.app: code object is not signed at all'
const ACCEPTED = 'Nexgile Code.app: accepted\nsource=Notarized Developer ID\norigin=Developer ID Application: Nexgile Technologies Private Limited (TEAM123)'

type Where = 'release' | 'dmg' | 'zip'

/** A fake macOS: hdiutil and ditto put an app where they are asked to; codesign, spctl and stapler answer per app. */
function fakeMac(state: Partial<Record<Where, { signed?: boolean; verifies?: boolean; stapled?: boolean; accepted?: boolean }>> = {}, options: { mountFails?: boolean; detachFails?: number; emptyImage?: boolean } = {}) {
  const calls: string[] = []
  let detachFailures = options.detachFails ?? 0
  const where = (path: string): Where => (path.includes('nexgile-dmg-') ? 'dmg' : path.includes('nexgile-zip-') ? 'zip' : 'release')
  const app = (w: Where) => ({ signed: true, verifies: true, stapled: true, accepted: true, ...state[w] })
  const ok = (output = ''): CommandResult => ({ ok: true, output })
  const runner: CommandRunner = (cmd, args) => {
    calls.push(`${cmd} ${args.join(' ')}`)
    const target = args[args.length - 1]!
    if (cmd === 'hdiutil' && args[0] === 'attach') {
      if (options.mountFails) return { ok: false, output: 'hdiutil: attach failed - image not recognized' }
      const mountPoint = args[args.indexOf('-mountpoint') + 1]!
      if (!options.emptyImage) mkdirSync(join(mountPoint, 'Nexgile Code.app', 'Contents'), { recursive: true })
      return ok()
    }
    if (cmd === 'hdiutil' && args[0] === 'detach') {
      if (detachFailures-- > 0) return { ok: false, output: 'hdiutil: couldn\'t unmount "disk4" - Resource busy' }
      rmSync(target, { recursive: true, force: true })
      mkdirSync(target, { recursive: true })
      return ok()
    }
    if (cmd === 'ditto') {
      mkdirSync(join(target, 'Nexgile Code.app', 'Contents'), { recursive: true })
      return ok()
    }
    const a = app(where(target))
    if (cmd === 'codesign' && args[0] === '-dv') return ok(a.signed ? SIGNED : UNSIGNED)
    if (cmd === 'codesign') return a.verifies ? ok(`${target}: valid on disk`) : { ok: false, output: `${target}: a sealed resource is missing or invalid` }
    if (cmd === 'spctl') return ok(a.accepted ? ACCEPTED : `${target}: rejected\nsource=Unnotarized Developer ID`)
    if (cmd === 'xcrun') return a.stapled ? ok('The validate action worked!') : { ok: false, output: `${target} does not have a ticket stapled to it.` }
    throw new Error(`unexpected command ${cmd} ${args.join(' ')}`)
  }
  return { runner, calls }
}

let release: string
let scratch: string
const logs: string[] = []
const originalLog = console.log

beforeEach(() => {
  release = mkdtempSync(join(tmpdir(), 'verify-release-'))
  scratch = mkdtempSync(join(tmpdir(), 'verify-scratch-'))
  mkdirSync(join(release, 'mac-arm64', 'Nexgile Code.app', 'Contents'), { recursive: true })
  writeFileSync(join(release, 'Nexgile-Code-arm64.dmg'), 'dmg')
  writeFileSync(join(release, 'Nexgile-Code-arm64.zip'), 'zip')
  writeFileSync(join(release, 'Nexgile-Code-arm64.dmg.blockmap'), 'map')
  logs.length = 0
  console.log = (...args: unknown[]) => void logs.push(args.join(' '))
  process.env.APPLE_TEAM_ID = 'TEAM123'
})

afterEach(() => {
  console.log = originalLog
  delete process.env.APPLE_TEAM_ID
  rmSync(release, { recursive: true, force: true })
  rmSync(scratch, { recursive: true, force: true })
})

describe('verifyMac with the DMG and the ZIP', () => {
  it('passes a signed, notarized, stapled app in the folder, the DMG and the ZIP', () => {
    const mac = fakeMac()
    expect(verifyMac(release, true, mac.runner, scratch)).toEqual([])
    expect(logs).toEqual([
      expect.stringMatching(/mac-arm64[\\/]Nexgile Code\.app: signed by Developer ID Application: .*, notarized, ticket stapled$/),
      'Nexgile-Code-arm64.dmg › Nexgile Code.app: signed by Developer ID Application: Nexgile Technologies Private Limited (TEAM123), notarized, ticket stapled',
      'Nexgile-Code-arm64.zip › Nexgile Code.app: signed by Developer ID Application: Nexgile Technologies Private Limited (TEAM123), notarized, ticket stapled',
    ])
    // Mounted read-only, without opening a Finder window; unpacked with ditto
    expect(mac.calls.find(c => c.startsWith('hdiutil attach'))).toMatch(/^hdiutil attach -nobrowse -readonly -noautoopen -mountpoint .*nexgile-dmg-.* .*Nexgile-Code-arm64\.dmg$/)
    expect(mac.calls.find(c => c.startsWith('ditto'))).toMatch(/^ditto -x -k .*Nexgile-Code-arm64\.zip .*nexgile-zip-/)
    // Every mount is detached and every scratch folder removed
    expect(mac.calls.filter(c => c.startsWith('hdiutil detach'))).toHaveLength(1)
    expect(readdirSync(scratch)).toEqual([])
  })

  it('fails on an unsigned app inside the DMG of a release build', () => {
    const problems = verifyMac(release, true, fakeMac({ dmg: { signed: false } }).runner, scratch)
    expect(problems.length).toBeGreaterThan(0)
    expect(problems.every(p => p.startsWith('Nexgile-Code-arm64.dmg › Nexgile Code.app'))).toBe(true)
    expect(problems.join('\n')).toMatch(/not signed with a Developer ID Application certificate/)
  })

  it('fails on a tampered app inside the ZIP', () => {
    const problems = verifyMac(release, true, fakeMac({ zip: { verifies: false } }).runner, scratch)
    expect(problems).toEqual([expect.stringMatching(/^Nexgile-Code-arm64\.zip › Nexgile Code\.app: codesign --verify failed:\n.*sealed resource/)])
  })

  it('fails when the app in the DMG is not notarized or has no stapled ticket', () => {
    const problems = verifyMac(release, true, fakeMac({ dmg: { accepted: false, stapled: false } }).runner, scratch)
    expect(problems.join('\n')).toMatch(/dmg › Nexgile Code\.app: Gatekeeper does not accept it as notarized[\s\S]*dmg › Nexgile Code\.app: no stapled notarization ticket/)
  })

  it('reports an unsigned local build and passes without --require-signed', () => {
    const mac = fakeMac({ release: { signed: false }, dmg: { signed: false }, zip: { signed: false } })
    expect(verifyMac(release, false, mac.runner, scratch)).toEqual([])
    expect(logs).toEqual([
      expect.stringMatching(/mac-arm64[\\/]Nexgile Code\.app: unsigned \(local build\)$/),
      'Nexgile-Code-arm64.dmg › Nexgile Code.app: unsigned (local build)',
      'Nexgile-Code-arm64.zip › Nexgile Code.app: unsigned (local build)',
    ])
  })

  it('a release build needs a DMG and a ZIP next to the app', () => {
    rmSync(join(release, 'Nexgile-Code-arm64.dmg'))
    rmSync(join(release, 'Nexgile-Code-arm64.zip'))
    expect(verifyMac(release, true, fakeMac().runner, scratch)).toEqual([`No .dmg found in ${release}`, `No .zip found in ${release} (macOS updates download it)`])
    expect(verifyMac(release, false, fakeMac().runner, scratch)).toEqual([])
  })

  it('a folder without an app still fails', () => {
    rmSync(join(release, 'mac-arm64'), { recursive: true })
    expect(verifyMac(release, false, fakeMac().runner, scratch)).toEqual([`No .app found under ${release}/mac*`])
  })
})

describe('checkMacDmg', () => {
  const dmg = () => join(release, 'Nexgile-Code-arm64.dmg')

  it('reports a DMG that does not mount and leaves no mount folder', () => {
    expect(checkMacDmg(dmg(), { requireSigned: true, runner: fakeMac({}, { mountFails: true }).runner, scratch })).toEqual([
      'Nexgile-Code-arm64.dmg: could not be mounted:\nhdiutil: attach failed - image not recognized',
    ])
    expect(readdirSync(scratch)).toEqual([])
  })

  it('reports a DMG with no app inside, and still detaches it', () => {
    const mac = fakeMac({}, { emptyImage: true })
    expect(checkMacDmg(dmg(), { requireSigned: true, runner: mac.runner, scratch })).toEqual(['Nexgile-Code-arm64.dmg: no .app inside the disk image'])
    expect(mac.calls.filter(c => c.startsWith('hdiutil detach'))).toHaveLength(1)
    expect(readdirSync(scratch)).toEqual([])
  })

  it('forces the detach when the volume is busy', () => {
    const mac = fakeMac({}, { detachFails: 1 })
    expect(checkMacDmg(dmg(), { requireSigned: true, runner: mac.runner, scratch, log: () => {} })).toEqual([])
    expect(mac.calls.filter(c => c.startsWith('hdiutil detach'))).toEqual([expect.stringMatching(/^hdiutil detach (\/|[A-Z]:\\)/), expect.stringMatching(/^hdiutil detach -force /)])
    expect(readdirSync(scratch)).toEqual([])
  })

  it('never deletes through a mount that will not detach, and says so', () => {
    const mac = fakeMac({}, { detachFails: 2 })
    const problems = checkMacDmg(dmg(), { requireSigned: true, runner: mac.runner, scratch, log: () => {} })
    expect(problems).toEqual([expect.stringMatching(/^Nexgile-Code-arm64\.dmg: could not be detached from .*nexgile-dmg-/)])
    // The app is still there: nothing was removed through the mount
    const [mount] = readdirSync(scratch)
    expect(existsSync(join(scratch, mount!, 'Nexgile Code.app'))).toBe(true)
  })
})

describe('checkMacZip', () => {
  it('reports a ZIP that does not unpack and removes its folder', () => {
    const runner: CommandRunner = cmd => (cmd === 'ditto' ? { ok: false, output: 'ditto: Couldn\'t read PKZip signature' } : { ok: true, output: '' })
    expect(checkMacZip(join(release, 'Nexgile-Code-arm64.zip'), { requireSigned: true, runner, scratch })).toEqual([
      'Nexgile-Code-arm64.zip: could not be unpacked:\nditto: Couldn\'t read PKZip signature',
    ])
    expect(readdirSync(scratch)).toEqual([])
  })

  it('reports a ZIP with no app inside', () => {
    const runner: CommandRunner = () => ({ ok: true, output: '' })
    expect(checkMacZip(join(release, 'Nexgile-Code-arm64.zip'), { requireSigned: true, runner, scratch })).toEqual(['Nexgile-Code-arm64.zip: no .app inside the archive'])
  })
})

describe('readAuthenticode', () => {
  const files = ['D:\\a\\release\\Nexgile-Code-x64.exe', 'D:\\a\\release\\win-unpacked\\Nexgile Code.exe', "C:\\it's\\ffmpeg.dll"]

  it('passes the list in a file and leaves the parsed array unwrapped, so Windows PowerShell 5.1 reads each file', () => {
    let script = ''
    let listed: unknown
    const runner: CommandRunner = (cmd, args) => {
      expect(cmd).toBe('powershell')
      script = args[args.length - 1]!
      const listFile = /-LiteralPath '((?:[^']|'')+)'/.exec(script)![1]!.replace(/''/g, "'")
      listed = JSON.parse(readFileSync(listFile, 'utf8'))
      return { ok: true, output: JSON.stringify(files.map(Path => ({ Path, Status: 'Valid' }))) }
    }
    expect(readAuthenticode(files, runner, scratch)).toEqual(files.map(Path => ({ Path, Status: 'Valid' })))
    expect(listed).toEqual(files)
    // 5.1's ConvertFrom-Json sends the array as one object: @( ) around it gives a one-item list
    // that holds the whole array, every Path is that array, and no file gets its result (#395).
    expect(script).toContain('$files = Get-Content -Raw -LiteralPath ')
    expect(script).not.toMatch(/@\(\s*Get-Content/)
    expect(script).toContain('foreach ($f in $files)')
    // The list file is removed afterwards
    expect(readdirSync(scratch)).toEqual([])
  })

  it('reports PowerShell failing and output that is not JSON', () => {
    expect(readAuthenticode(files, () => ({ ok: false, output: 'boom\n' }), scratch)).toBe('Get-AuthenticodeSignature failed:\nboom')
    expect(readAuthenticode(files, () => ({ ok: true, output: 'WARNING: x' }), scratch)).toBe('Get-AuthenticodeSignature printed something that is not JSON:\nWARNING: x')
  })
})

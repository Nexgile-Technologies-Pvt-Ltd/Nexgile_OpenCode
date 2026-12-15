/**
 * DSK-01: verify-signature checks the app in release/mac*, inside each .dmg and
 * inside each .zip, with the command runner stubbed (no macOS tools needed). An
 * unsigned build's app is signed ad hoc in a scratch copy, which must verify, and
 * must not once one byte of it changed.
 */
import { afterEach, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { changeOneByte, checkMacDmg, checkMacZip, readAuthenticode, tamperTarget, verifyMac, type CommandResult, type CommandRunner } from '../release/verify-signature'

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
const ADHOC = [
  'Executable=/x/Nexgile Code.app/Contents/MacOS/Nexgile Code',
  'CodeDirectory v=20500 size=1 flags=0x2(adhoc) hashes=1+7 location=embedded',
  'Signature=adhoc',
  'TeamIdentifier=not set',
].join('\n')
/** What every fake app's app.asar holds; a copy whose app.asar differs no longer verifies. */
const ASAR = 'asar archive of the app'

/** A fake `.app` with an app.asar, as electron-builder lays one out. */
function makeApp(app: string): void {
  mkdirSync(join(app, 'Contents', 'Resources'), { recursive: true })
  writeFileSync(join(app, 'Contents', 'Resources', 'app.asar'), ASAR)
}
const ACCEPTED = 'Nexgile Code.app: accepted\nsource=Notarized Developer ID\norigin=Developer ID Application: Nexgile Technologies Private Limited (TEAM123)'

type Where = 'release' | 'dmg' | 'zip'

/** A fake macOS: hdiutil and ditto put an app where they are asked to; codesign, spctl and stapler answer per app. */
function fakeMac(state: Partial<Record<Where, { signed?: boolean; verifies?: boolean; stapled?: boolean; accepted?: boolean }>> = {}, options: { mountFails?: boolean; detachFails?: number; emptyImage?: boolean; adhocSignFails?: boolean; tamperUnnoticed?: boolean } = {}) {
  const calls: string[] = []
  // Copies signed with `codesign --force --deep --sign -`
  const adhoc = new Set<string>()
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
      if (!options.emptyImage) makeApp(join(mountPoint, 'Nexgile Code.app'))
      return ok()
    }
    if (cmd === 'hdiutil' && args[0] === 'detach') {
      if (detachFailures-- > 0) return { ok: false, output: 'hdiutil: couldn\'t unmount "disk4" - Resource busy' }
      rmSync(target, { recursive: true, force: true })
      mkdirSync(target, { recursive: true })
      return ok()
    }
    if (cmd === 'ditto' && args[0] === '-x') {
      makeApp(join(target, 'Nexgile Code.app'))
      return ok()
    }
    if (cmd === 'ditto') {
      cpSync(args[0]!, target, { recursive: true })
      return ok()
    }
    if (cmd === 'xattr') return ok()
    if (cmd === 'codesign' && args[0] === '--force') {
      if (options.adhocSignFails) return { ok: false, output: `${target}: replacing existing signature\n${target}: code object is not signed at all\nIn subcomponent: ${target}/Contents/Frameworks/x` }
      adhoc.add(target)
      return ok(`${target}: replacing existing signature`)
    }
    if (adhoc.has(target)) {
      if (args[0] === '-dv') return ok(ADHOC)
      const intact = readFileSync(join(target, 'Contents', 'Resources', 'app.asar'), 'utf8') === ASAR
      return intact || options.tamperUnnoticed
        ? ok(`${target}: valid on disk\n${target}: satisfies its Designated Requirement`)
        : { ok: false, output: `${target}: a sealed resource is missing or invalid\nfile modified: ${target}/Contents/Resources/app.asar` }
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

// GitHub's Windows runner sometimes pauses a few seconds (Tests run 48910232844: the folders of a test took 6.5 s to make or remove where it takes
// a few ms, past Bun's 5 s)
setDefaultTimeout(30_000)

let release: string
let scratch: string
const logs: string[] = []
const originalLog = console.log

beforeEach(() => {
  release = mkdtempSync(join(tmpdir(), 'verify-release-'))
  scratch = mkdtempSync(join(tmpdir(), 'verify-scratch-'))
  makeApp(join(release, 'mac-arm64', 'Nexgile Code.app'))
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

  it('an unsigned build passes without --require-signed: a copy signed ad hoc verifies, the copy with one changed byte does not, notarization is skipped', () => {
    const mac = fakeMac({ release: { signed: false }, dmg: { signed: false }, zip: { signed: false } })
    expect(verifyMac(release, false, mac.runner, scratch)).toEqual([])
    const passed = /: unsigned\. A copy signed ad hoc \(codesign --force --deep --sign -\) verifies; with byte 11 of Contents\/Resources\/app\.asar changed it is refused \(.*: a sealed resource is missing or invalid\)\. Notarization: skipped, it needs a Developer ID signature$/
    expect(logs).toEqual([
      expect.stringMatching(new RegExp(/mac-arm64[\\/]Nexgile Code\.app/.source + passed.source)),
      expect.stringMatching(new RegExp(/^Nexgile-Code-arm64\.dmg › Nexgile Code\.app/.source + passed.source)),
      expect.stringMatching(new RegExp(/^Nexgile-Code-arm64\.zip › Nexgile Code\.app/.source + passed.source)),
    ])
    // Each copy is signed with the command the ticket names, in a scratch folder, never the release's own app
    const signs = mac.calls.filter(c => c.startsWith('codesign --force'))
    expect(signs).toHaveLength(3)
    for (const sign of signs) expect(sign).toMatch(/^codesign --force --deep --sign - .*nexgile-adhoc-[^ ]*[\\/]Nexgile Code\.app$/)
    expect(mac.calls.filter(c => c.startsWith('xattr -cr ')).length).toBe(3)
    expect(readFileSync(join(release, 'mac-arm64', 'Nexgile Code.app', 'Contents', 'Resources', 'app.asar'), 'utf8')).toBe(ASAR)
    // Neither Gatekeeper nor a stapled ticket is asked about an ad hoc signature
    expect(mac.calls.some(c => c.startsWith('spctl') || c.startsWith('xcrun'))).toBe(false)
    expect(readdirSync(scratch)).toEqual([])
  })

  it('fails an unsigned build whose ad hoc copy still verifies after a byte changed', () => {
    const problems = verifyMac(release, false, fakeMac({ release: { signed: false }, dmg: { signed: false }, zip: { signed: false } }, { tamperUnnoticed: true }).runner, scratch)
    expect(problems).toEqual([
      expect.stringMatching(/mac-arm64[\\/]Nexgile Code\.app: the copy signed ad hoc still verifies with byte 11 of Contents\/Resources\/app\.asar changed$/),
      'Nexgile-Code-arm64.dmg › Nexgile Code.app: the copy signed ad hoc still verifies with byte 11 of Contents/Resources/app.asar changed',
      'Nexgile-Code-arm64.zip › Nexgile Code.app: the copy signed ad hoc still verifies with byte 11 of Contents/Resources/app.asar changed',
    ])
    expect(readdirSync(scratch)).toEqual([])
  })

  it('fails an unsigned build whose app cannot be signed ad hoc', () => {
    const problems = verifyMac(release, false, fakeMac({ release: { signed: false }, dmg: { signed: false }, zip: { signed: false } }, { adhocSignFails: true }).runner, scratch)
    expect(problems).toHaveLength(3)
    for (const problem of problems) expect(problem).toMatch(/Nexgile Code\.app: codesign --force --deep --sign - failed on a copy:\n[\s\S]*In subcomponent/)
  })

  it('an ad hoc signature fails a release build: it has no Developer ID, team, notarization or ticket', () => {
    const problems = verifyMac(release, true, fakeMac({ release: { signed: false }, dmg: { signed: false }, zip: { signed: false } }).runner, scratch)
    expect(problems.join('\n')).toMatch(/not signed with a Developer ID Application certificate/)
    expect(logs.some(line => /Notarization/.test(line))).toBe(false)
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

describe('the byte the ad hoc check changes', () => {
  it('is in app.asar, else the main executable, and changing it touches that one byte only', () => {
    const app = join(scratch, 'Nexgile Code.app')
    mkdirSync(join(app, 'Contents', 'MacOS'), { recursive: true })
    writeFileSync(join(app, 'Contents', 'MacOS', 'Nexgile Code'), Buffer.from([0, 1, 2, 3, 4, 5]))
    expect(tamperTarget(app)).toBe(join(app, 'Contents', 'MacOS', 'Nexgile Code'))
    makeApp(app)
    const asar = join(app, 'Contents', 'Resources', 'app.asar')
    expect(tamperTarget(app)).toBe(asar)
    expect(tamperTarget(join(scratch, 'Empty.app'))).toBeUndefined()

    const exe = join(app, 'Contents', 'MacOS', 'Nexgile Code')
    expect(changeOneByte(exe)).toBe(3)
    expect([...readFileSync(exe)]).toEqual([0, 1, 2, 3 ^ 0xff, 4, 5])
    const empty = join(scratch, 'empty')
    writeFileSync(empty, '')
    expect(() => changeOneByte(empty)).toThrow(/empty: no byte to change/)
  })

  it('in a signed Mach-O file is the middle of what the signature hashes, not of the file (its padding is not checked)', () => {
    // A thin 64-bit Mach-O of 400 bytes whose LC_CODE_SIGNATURE data starts at 100
    const thin = (): Buffer => {
      const b = Buffer.alloc(400)
      b.writeUInt32LE(0xfeedfacf, 0)
      b.writeUInt32LE(2, 16) // ncmds
      b.writeUInt32LE(32, 20) // sizeofcmds
      b.writeUInt32LE(0x19, 32) // LC_SEGMENT_64, skipped
      b.writeUInt32LE(16, 36)
      b.writeUInt32LE(0x1d, 48) // LC_CODE_SIGNATURE
      b.writeUInt32LE(16, 52)
      b.writeUInt32LE(100, 56) // dataoff
      b.writeUInt32LE(300, 60) // datasize
      return b
    }
    const exe = join(scratch, 'thin')
    writeFileSync(exe, thin())
    expect(changeOneByte(exe)).toBe(50)
    // A universal file: the first slice, at 4096
    const fat = Buffer.concat([Buffer.alloc(4096), thin()])
    fat.writeUInt32BE(0xcafebabe, 0)
    fat.writeUInt32BE(1, 4)
    fat.writeUInt32BE(4096, 16)
    const universal = join(scratch, 'universal')
    writeFileSync(universal, fat)
    expect(changeOneByte(universal)).toBe(4096 + 50)
    // Without a signature: the middle of the file
    const unsigned = thin()
    unsigned.writeUInt32LE(0x2, 48) // not LC_CODE_SIGNATURE
    const plain = join(scratch, 'unsigned')
    writeFileSync(plain, unsigned)
    expect(changeOneByte(plain)).toBe(200)
  })
})

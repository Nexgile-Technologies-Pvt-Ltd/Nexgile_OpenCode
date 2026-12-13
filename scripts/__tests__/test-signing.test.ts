/**
 * DSK-02: the self-signed Windows test certificate (scripts/release/test-signing.ts) and the Windows SDK signtool an
 * Arm Windows build signs with (scripts/release/signing.ts). Windows itself is faked: the PowerShell and signtool calls
 * go to a fake runner; windows-signing.yml runs the real ones on windows-latest and windows-11-arm.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findWindowsSdkSignTool, isArmWindows, planWindowsSigning, windowsSignToolEnv, type WindowsHost } from '../release/signing'
import { checkSigned, main, makeCert, makeCertScript, publisherNames, refusal, removeCertScript, signToolFor, TEST_PUBLISHER, windowsSignedTargets } from '../release/test-signing'
import type { CommandResult, WindowsCheckOptions } from '../release/verify-signature'

const REPO = join(import.meta.dir, '..', '..')
const GITHUB_HOSTED = { NEXGILE_TEST_SIGNING: '1', GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted', GITHUB_WORKFLOW_REF: 'acme/app/.github/workflows/windows-signing.yml@refs/heads/main' }
const KITS = 'C:\\Program Files (x86)\\Windows Kits\\10\\bin'

/** A Windows host whose SDK has `tools` (paths under Windows Kits\10\bin, such as 10.0.22621.0\x64). */
function host(arch: string, tools: string[], env: Record<string, string> = {}): WindowsHost {
  const files = new Set(tools.map(t => `${KITS}\\${t}\\signtool.exe`))
  return {
    platform: 'win32',
    arch,
    env,
    exists: path => files.has(path),
    list: dir => {
      if (dir !== KITS) throw new Error(`ENOENT ${dir}`)
      return [...new Set(tools.map(t => t.split('\\')[0]!)), 'arm64', 'x64']
    },
  }
}

const storePlan = () => planWindowsSigning({ NEXGILE_WIN_CERT_SHA1: 'AB'.repeat(20), NEXGILE_WIN_PUBLISHER_NAME: TEST_PUBLISHER })

describe('signtool on Arm Windows (signing.ts)', () => {
  it('knows an Arm machine, also from an x64 process emulated on it', () => {
    expect(isArmWindows(host('arm64', []))).toBe(true)
    expect(isArmWindows(host('x64', [], { PROCESSOR_ARCHITECTURE: 'AMD64', PROCESSOR_ARCHITEW6432: 'ARM64' }))).toBe(true)
    expect(isArmWindows(host('x64', [], { PROCESSOR_ARCHITECTURE: 'AMD64' }))).toBe(false)
    expect(isArmWindows({ ...host('arm64', []), platform: 'linux' })).toBe(false)
  })

  it('finds the newest SDK signtool, arm64 first, then x64', () => {
    const tools = ['10.0.19041.0\\arm64', '10.0.22621.0\\x64', '10.0.26100.0\\x86', '10.0.26100.0\\x64']
    expect(findWindowsSdkSignTool(host('arm64', tools))).toBe(`${KITS}\\10.0.19041.0\\arm64\\signtool.exe`)
    expect(findWindowsSdkSignTool(host('arm64', tools), ['x64'])).toBe(`${KITS}\\10.0.26100.0\\x64\\signtool.exe`)
    expect(findWindowsSdkSignTool(host('arm64', ['10.0.9.0\\x64', '10.0.10.0\\x64']), ['x64'])).toBe(`${KITS}\\10.0.10.0\\x64\\signtool.exe`)
    expect(findWindowsSdkSignTool(host('arm64', []))).toBeNull()
    expect(findWindowsSdkSignTool({ ...host('arm64', []), list: () => { throw new Error('ENOENT') } })).toBeNull()
  })

  it('reads Program Files (x86) from the environment', () => {
    const h: WindowsHost = { platform: 'win32', arch: 'arm64', env: { 'ProgramFiles(x86)': 'D:\\PF86' }, list: () => ['10.0.1.0'], exists: p => p === 'D:\\PF86\\Windows Kits\\10\\bin\\10.0.1.0\\x64\\signtool.exe' }
    expect(findWindowsSdkSignTool(h)).toBe('D:\\PF86\\Windows Kits\\10\\bin\\10.0.1.0\\x64\\signtool.exe')
  })

  it("sets SIGNTOOL_PATH only where electron-builder's own signtool is missing: Arm Windows, with a .pfx or a store certificate", () => {
    const tools = ['10.0.26100.0\\arm64']
    const sdk = `${KITS}\\10.0.26100.0\\arm64\\signtool.exe`
    expect(windowsSignToolEnv(storePlan(), host('arm64', tools))).toEqual({ SIGNTOOL_PATH: sdk })
    expect(windowsSignToolEnv(planWindowsSigning({ WIN_CSC_LINK: 'x.pfx', WIN_CSC_KEY_PASSWORD: 'p' }), host('arm64', tools))).toEqual({ SIGNTOOL_PATH: sdk })
    // x64 Windows: electron-builder's windows-10/x64/signtool.exe
    expect(windowsSignToolEnv(storePlan(), host('x64', tools))).toEqual({})
    // Key Vault (AzureSignTool) and Artifact Signing bring their own tools; unsigned builds sign nothing
    expect(windowsSignToolEnv(planWindowsSigning({ NEXGILE_AZURE_KEY_VAULT_URL: 'https://v.vault.azure.net' }), host('arm64', tools))).toEqual({})
    expect(windowsSignToolEnv(planWindowsSigning({ NEXGILE_AZURE_SIGNING_ENDPOINT: 'https://e' }), host('arm64', tools))).toEqual({})
    expect(windowsSignToolEnv(planWindowsSigning({}), host('arm64', tools))).toEqual({})
    // Set by hand: kept
    expect(windowsSignToolEnv(storePlan(), host('arm64', tools, { SIGNTOOL_PATH: 'C:\\tools\\signtool.exe' }))).toEqual({})
  })

  it('fails early, naming the fix, on Arm Windows with no SDK signtool', () => {
    expect(() => windowsSignToolEnv(storePlan(), host('arm64', []))).toThrow(/no Windows SDK signtool.exe was found.*SIGNTOOL_PATH/)
  })
})

describe('where the test certificate may be made', () => {
  it('only with NEXGILE_TEST_SIGNING=1, on a GitHub-hosted Windows runner, outside release.yml', () => {
    expect(refusal(GITHUB_HOSTED, 'win32')).toBeNull()
    expect(refusal({ ...GITHUB_HOSTED, NEXGILE_TEST_SIGNING: '' }, 'win32')).toMatch(/NEXGILE_TEST_SIGNING=1/)
    expect(refusal(GITHUB_HOSTED, 'linux')).toMatch(/Windows only/)
    expect(refusal({ ...GITHUB_HOSTED, RUNNER_ENVIRONMENT: 'self-hosted' }, 'win32')).toMatch(/GitHub-hosted/)
    expect(refusal({ ...GITHUB_HOSTED, GITHUB_ACTIONS: undefined as unknown as string }, 'win32')).toMatch(/GitHub-hosted/)
    expect(refusal({ ...GITHUB_HOSTED, GITHUB_WORKFLOW_REF: 'acme/app/.github/workflows/release.yml@refs/tags/v1.0.0' }, 'win32')).toMatch(/release.yml/)
  })

  it('cert and remove refuse elsewhere, and make nothing', () => {
    const errors: string[] = []
    const original = console.error
    console.error = (line: string) => errors.push(line)
    try {
      expect(main(['cert'], { NEXGILE_TEST_SIGNING: '1' }, () => {})).toBe(2)
      expect(main(['remove', '--thumbprint', 'AB'.repeat(20)], {}, () => {})).toBe(2)
    } finally {
      console.error = original
    }
    expect(errors[0]).toMatch(/^test-signing.ts cert refused: /)
    expect(errors[1]).toMatch(/^test-signing.ts remove refused: NEXGILE_TEST_SIGNING=1/)
  })

  it('release.yml never sets NEXGILE_TEST_SIGNING or runs test-signing.ts', () => {
    const text = readFileSync(join(REPO, '.github', 'workflows', 'release.yml'), 'utf8')
    expect(text).not.toContain('NEXGILE_TEST_SIGNING')
    expect(text).not.toContain('test-signing')
  })

  it('build.ts refuses a release build while NEXGILE_TEST_SIGNING=1 is set', () => {
    const build = readFileSync(join(REPO, 'scripts', 'build.ts'), 'utf8')
    expect(build).toMatch(/if \(args\.release && process\.env\.NEXGILE_TEST_SIGNING === '1'\) \{\n\s+throw new Error/)
  })
})

describe('making and removing the certificate', () => {
  it('a code signing certificate in CurrentUser\\My, trusted in LocalMachine\\Root only', () => {
    const script = makeCertScript(TEST_PUBLISHER, 'C:\\Temp\\x')
    expect(script).toContain("New-SelfSignedCertificate -Type CodeSigningCert -Subject 'CN=Nexgile Code Test Signing (not for release)' -CertStoreLocation Cert:\\CurrentUser\\My")
    expect(script).toContain('-KeyExportPolicy NonExportable')
    expect(script).toContain(`Import-Certificate -FilePath '${join('C:\\Temp\\x', 'test-signing.cer')}' -CertStoreLocation Cert:\\LocalMachine\\Root`)
    expect(script).not.toContain('CurrentUser\\Root')
    expect(makeCertScript("O'Brien", 'C:\\T')).toContain("'CN=O''Brien'")
  })

  it('reads the thumbprint PowerShell prints', () => {
    const calls: string[][] = []
    const cert = makeCert((cmd, args) => {
      calls.push([cmd, ...args])
      return { ok: true, output: 'WARNING: something\r\n{"Thumbprint":"0123456789abcdef0123456789abcdef01234567","Subject":"CN=Nexgile Code Test Signing (not for release)","NotAfter":"2026-12-12T01:00:00.0000000Z"}\r\n' }
    })
    expect(cert).toEqual({ thumbprint: '0123456789ABCDEF0123456789ABCDEF01234567', subject: `CN=${TEST_PUBLISHER}`, notAfter: '2026-12-12T01:00:00.0000000Z' })
    expect(calls[0]!.slice(0, 4)).toEqual(['powershell', '-NoProfile', '-NonInteractive', '-Command'])
  })

  it('fails with what PowerShell said', () => {
    expect(() => makeCert(() => ({ ok: false, output: 'Access is denied.' }))).toThrow(/Could not make the test certificate:\nAccess is denied./)
    expect(() => makeCert(() => ({ ok: true, output: 'not json' }))).toThrow(/not JSON/)
    expect(() => makeCert(() => ({ ok: true, output: '{"Subject":"CN=x"}' }))).toThrow(/No thumbprint/)
  })

  it('removes it from both stores, by a real thumbprint only', () => {
    const script = removeCertScript('ab'.repeat(20))
    expect(script).toContain(`Get-ChildItem Cert:\\CurrentUser\\My | Where-Object Thumbprint -eq '${'AB'.repeat(20)}' | Remove-Item`)
    expect(script).toContain(`Get-ChildItem Cert:\\LocalMachine\\Root | Where-Object Thumbprint -eq '${'AB'.repeat(20)}' | Remove-Item`)
    expect(() => removeCertScript("x'; Remove-Item C:\\")).toThrow(/Not a SHA-1 thumbprint/)
  })
})

describe('the signtool check', () => {
  let dir: string
  let scratch: string
  const SIGNTOOL = 'C:\\Kits\\signtool.exe'
  const appUpdate = (publisher: string) => `provider: generic\nurl: https://code.nexgile.com/releases/latest\npublisherName:\n  - ${publisher}\nupdaterCacheDirName: nexgile-code-updater\n`

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'test-signing-release-'))
    scratch = mkdtempSync(join(tmpdir(), 'test-signing-scratch-'))
    writeFileSync(join(dir, 'Nexgile-Code-x64.exe'), 'installer bytes '.repeat(64))
    writeFileSync(join(dir, '__uninstaller-nsis-nexgile-code.exe'), 'not shipped')
    mkdirSync(join(dir, 'win-unpacked', 'resources'), { recursive: true })
    writeFileSync(join(dir, 'win-unpacked', 'Nexgile Code.exe'), 'app bytes '.repeat(64))
    writeFileSync(join(dir, 'win-unpacked', 'resources', 'app-update.yml'), appUpdate(TEST_PUBLISHER))
  })
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
    rmSync(scratch, { recursive: true, force: true })
  })

  /** verify-signature as it answers a folder holding a changed installer (Get-AuthenticodeSignature says HashMismatch) */
  let verifyCalls: { files: string[]; options: WindowsCheckOptions }[] = []
  let verifyAnswer = (d: string) => ['Nexgile-Code-x64.exe: signature status HashMismatch (The contents of the file may have been tampered with)', `No win-unpacked/Nexgile Code.exe found in ${d}`]
  const hashMismatch = (d: string, options: WindowsCheckOptions) => {
    verifyCalls.push({ files: readdirSync(d), options })
    return verifyAnswer(d)
  }
  beforeEach(() => {
    verifyCalls = []
    verifyAnswer = (d: string) => ['Nexgile-Code-x64.exe: signature status HashMismatch (The contents of the file may have been tampered with)', `No win-unpacked/Nexgile Code.exe found in ${d}`]
  })

  /** signtool that accepts the build's own files and refuses the copies in the scratch folder, unless told otherwise */
  const signtool = (opts: { refuseOriginals?: boolean; acceptCopies?: boolean } = {}) => {
    const calls: string[][] = []
    const runner = (cmd: string, args: string[]): CommandResult => {
      calls.push([cmd, ...args])
      const file = args[args.length - 1]!
      const isCopy = file.startsWith(scratch)
      if (isCopy) return opts.acceptCopies ? { ok: true, output: 'Successfully verified' } : { ok: false, output: 'File: x\r\nSignTool Error: WinVerifyTrust returned error: 0x80096010\r\n\tThe digital signature of the object did not verify.\r\n' }
      return opts.refuseOriginals ? { ok: false, output: 'SignTool Error: A certificate chain processed, but terminated in a root certificate which is not trusted by the trust provider.' } : { ok: true, output: 'Successfully verified: x' }
    }
    return { calls, runner }
  }

  it('lists the installers (not the uninstaller copy) and the unpacked app', () => {
    expect(windowsSignedTargets(dir)).toEqual({ installers: [join(dir, 'Nexgile-Code-x64.exe')], apps: [join(dir, 'win-unpacked', 'Nexgile Code.exe')] })
  })

  it('passes: each verifies with /pa, each changed copy is refused, app-update.yml names the publisher', () => {
    const { calls, runner } = signtool()
    const log: string[] = []
    expect(checkSigned(dir, { signtool: SIGNTOOL, publisher: TEST_PUBLISHER, runner, scratch, verify: hashMismatch, log: l => log.push(l) })).toEqual([])
    expect(calls.filter(c => c.includes('/v')).map(c => c.slice(0, 3))).toEqual([[SIGNTOOL, 'verify', '/pa'], [SIGNTOOL, 'verify', '/pa']])
    expect(calls).toHaveLength(4)
    expect(log).toEqual([
      'Nexgile-Code-x64.exe: signtool verify /pa passes; a copy with byte 512 changed is refused (SignTool Error: WinVerifyTrust returned error: 0x80096010)',
      'Nexgile-Code-x64.exe: verify-signature --require-signed fails on that copy: Nexgile-Code-x64.exe: signature status HashMismatch (The contents of the file may have been tampered with)',
      'win-unpacked/Nexgile Code.exe: signtool verify /pa passes; a copy with byte 320 changed is refused (SignTool Error: WinVerifyTrust returned error: 0x80096010)',
      `win-unpacked/resources/app-update.yml: electron-updater checks updates are signed by "${TEST_PUBLISHER}"`,
    ])
    // The build's own files are untouched
    expect(readFileSync(join(dir, 'Nexgile-Code-x64.exe'), 'utf8')).toBe('installer bytes '.repeat(64))
  })

  it("release.yml's check fails on the changed installer with HashMismatch, as for a release (DSK-02 step 6)", () => {
    const { runner } = signtool()
    const log: string[] = []
    expect(checkSigned(dir, { signtool: SIGNTOOL, publisher: TEST_PUBLISHER, runner, scratch, verify: hashMismatch, log: l => log.push(l) })).toEqual([])
    // Once, for the installer only, on a folder that holds the changed copy under the installer's own name
    expect(verifyCalls).toHaveLength(1)
    expect(verifyCalls[0]!.files).toEqual(['Nexgile-Code-x64.exe'])
    expect(verifyCalls[0]!.options).toMatchObject({ requireSigned: true, publisher: TEST_PUBLISHER })
    expect(log[1]).toBe('Nexgile-Code-x64.exe: verify-signature --require-signed fails on that copy: Nexgile-Code-x64.exe: signature status HashMismatch (The contents of the file may have been tampered with)')
  })

  it('fails when verify-signature passes the changed installer, or fails it for another reason', () => {
    const { runner } = signtool()
    verifyAnswer = () => []
    expect(checkSigned(dir, { signtool: SIGNTOOL, publisher: TEST_PUBLISHER, runner, scratch, verify: hashMismatch, log: () => {} })).toEqual([
      'Nexgile-Code-x64.exe: verify-signature did not report HashMismatch for the copy with byte 512 changed (it passed)',
    ])
    verifyAnswer = () => ['Nexgile-Code-x64.exe: signed by "Someone Else", expected "Nexgile Code Test Signing (not for release)"']
    expect(checkSigned(dir, { signtool: SIGNTOOL, publisher: TEST_PUBLISHER, runner, scratch, verify: hashMismatch, log: () => {} })).toEqual([
      'Nexgile-Code-x64.exe: verify-signature did not report HashMismatch for the copy with byte 512 changed (it reported: Nexgile-Code-x64.exe: signed by "Someone Else", expected "Nexgile Code Test Signing (not for release)")',
    ])
  })

  it('fails when a changed copy still verifies', () => {
    const { runner } = signtool({ acceptCopies: true })
    expect(checkSigned(dir, { signtool: SIGNTOOL, publisher: TEST_PUBLISHER, runner, scratch, verify: hashMismatch, log: () => {} })).toEqual([
      'Nexgile-Code-x64.exe: a copy with byte 512 changed still verifies',
      'win-unpacked/Nexgile Code.exe: a copy with byte 320 changed still verifies',
    ])
  })

  it("fails with signtool's reason when the build does not verify", () => {
    const { calls, runner } = signtool({ refuseOriginals: true })
    const problems = checkSigned(dir, { signtool: SIGNTOOL, publisher: TEST_PUBLISHER, runner, scratch, verify: hashMismatch, log: () => {} })
    expect(problems[0]).toBe('Nexgile-Code-x64.exe: signtool verify /pa failed: SignTool Error: A certificate chain processed, but terminated in a root certificate which is not trusted by the trust provider.')
    expect(problems).toHaveLength(2)
    expect(calls).toHaveLength(2)
  })

  it('fails when app-update.yml names no publisher, or another one', () => {
    const { runner } = signtool()
    writeFileSync(join(dir, 'win-unpacked', 'resources', 'app-update.yml'), 'provider: generic\nurl: https://code.nexgile.com/releases/latest\n')
    expect(checkSigned(dir, { signtool: SIGNTOOL, publisher: TEST_PUBLISHER, runner, scratch, verify: hashMismatch, log: () => {} })).toEqual([
      `win-unpacked/resources/app-update.yml: publisherName does not list "${TEST_PUBLISHER}" (electron-updater would not check an update's signer)`,
    ])
    writeFileSync(join(dir, 'win-unpacked', 'resources', 'app-update.yml'), appUpdate('Someone Else'))
    expect(checkSigned(dir, { signtool: SIGNTOOL, publisher: TEST_PUBLISHER, runner, scratch, verify: hashMismatch, log: () => {} })).toHaveLength(1)
  })

  it('fails on an empty folder', () => {
    const empty = mkdtempSync(join(tmpdir(), 'test-signing-empty-'))
    try {
      expect(checkSigned(empty, { signtool: SIGNTOOL, publisher: TEST_PUBLISHER, runner: signtool().runner, scratch, verify: hashMismatch, log: () => {} })).toEqual([
        `No installer .exe in ${empty}`,
        `No win-unpacked/Nexgile Code.exe in ${empty}`,
      ])
    } finally {
      rmSync(empty, { recursive: true, force: true })
    }
  })

  it('reads publisherName as electron-builder writes it', () => {
    expect(publisherNames(appUpdate(TEST_PUBLISHER))).toEqual([TEST_PUBLISHER])
    expect(publisherNames('publisherName: One\n')).toEqual(['One'])
    expect(publisherNames('')).toEqual([])
  })

  it('uses SIGNTOOL_PATH, else the SDK signtool for this machine', () => {
    expect(signToolFor(host('x64', [], { SIGNTOOL_PATH: 'C:\\s.exe' }))).toBe('C:\\s.exe')
    expect(signToolFor(host('x64', ['10.0.1.0\\arm64', '10.0.1.0\\x64']))).toBe(`${KITS}\\10.0.1.0\\x64\\signtool.exe`)
    expect(signToolFor(host('arm64', ['10.0.1.0\\arm64', '10.0.1.0\\x64']))).toBe(`${KITS}\\10.0.1.0\\arm64\\signtool.exe`)
    expect(() => signToolFor(host('x64', []))).toThrow(/No signtool.exe/)
  })
})

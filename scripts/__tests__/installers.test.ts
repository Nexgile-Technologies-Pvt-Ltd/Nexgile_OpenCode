/**
 * Issue #88: installers for every desktop platform and architecture.
 *
 * - electron-builder.yml builds macOS x64 + arm64, Windows x64 + arm64 (per-user or
 *   per-machine NSIS), Linux x64 + arm64 as AppImage, .deb (with an AppArmor
 *   profile), .rpm and .pacman;
 * - the release workflow runs one native job per platform and architecture;
 * - the feed assembly merges / splits feeds the way electron-updater reads them;
 * - Linux packages are OpenPGP-signed (real gpg + rpmbuild when installed);
 * - install-app.sh picks the right file from a feed that lists several formats.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { spawnSync } from 'child_process'
import { createHash } from 'crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { createServer as createNetServer } from 'net'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import * as yaml from 'js-yaml'
import { collectArtifacts, linuxFeedFileName, prepareRelease, type UpdateFeed } from '../release/feed'
import {
  elfMachine,
  LINUX_INSTALL_NAME,
  LINUX_PACKAGE_FORMATS,
  linuxArtifactName,
  linuxUnpackedDir,
  missingLinuxBuildTools,
  refreshFeedChecksums,
  verifyPackagedArch,
} from '../build/linux'
import { curlDownloadArgs, ripgrepPrebuiltAsset, BUN_VERSION, getBunDownloadName } from '../build/common'
import { BUILD_MATRIX, requiredBuildsFor } from '../release/matrix'
import { planLinuxSigning, planSigning, releaseSigningArgs } from '../release/signing'
import {
  checkRpmSignature,
  exportPublicKey,
  openGpgSession,
  parseSecretKeyFingerprint,
  signLinuxPackages,
  RPM_V4_FORMAT_DEFINE,
  rpmChecksigFailed,
  rpmSignatureKeyIdsFrom,
  rpmSignatureTagsFrom,
  rpmV4SignatureKeyIds,
} from '../release/linux-signing'
import { addChecksumSignature, contentTypeFor, parseArgs, RELEASE_KEY_FILE } from '../release/publish'

const ROOT = resolve(import.meta.dir, '..', '..')
const config = yaml.load(readFileSync(join(ROOT, 'apps', 'electron', 'electron-builder.yml'), 'utf-8')) as Record<string, any>
const workflow = yaml.load(readFileSync(join(ROOT, '.github', 'workflows', 'release.yml'), 'utf-8')) as Record<string, any>

const has = (tool: string) => spawnSync('sh', ['-c', `command -v ${tool}`], { stdio: 'ignore' }).status === 0

let work: string
beforeEach(() => { work = mkdtempSync(join(tmpdir(), 'nexgile-installers-')) })
afterEach(() => { rmSync(work, { recursive: true, force: true }) })

describe('electron-builder.yml', () => {
  const targetNames = (platform: string) => (config[platform].target as Array<string | { target: string }>).map(t => (typeof t === 'string' ? t : t.target))

  it('builds the installers of every platform, one architecture per build job', () => {
    expect(targetNames('mac')).toEqual(['dmg', 'zip'])
    expect(targetNames('win')).toEqual(['nsis'])
    expect(targetNames('linux')).toEqual(['AppImage', 'deb', 'rpm', 'pacman'])
    // An arch list in a target makes electron-builder ignore --x64/--arm64 and build every arch
    for (const platform of ['mac', 'win', 'linux']) {
      for (const target of config[platform].target) expect(typeof target === 'string' || target.arch === undefined).toBe(true)
    }
  })

  it('lets Windows users install for themselves or for everyone', () => {
    expect(config.nsis).toMatchObject({ oneClick: false, perMachine: false, allowElevation: true })
  })

  it('ships only the target architecture\'s bundled uv and Bun', () => {
    const files = config.files as string[]
    expect(files).toContain('resources/bin/linux-${arch}/**/*')
    expect(files).toContain('resources/bin/darwin-${arch}/**/*')
    expect(files.some(f => /resources\/bin\/\w+-(x64|arm64)\//.test(f))).toBe(false)
    expect(config.win.extraResources).toContainEqual({ from: 'resources/bin/win32-${arch}', to: 'app/resources/bin/win32-${arch}' })
  })

  it('installs Linux packages to a folder without spaces, named "Nexgile Code" in the menu', () => {
    // A space in the install path breaks Chromium's setuid sandbox
    const script = readFileSync(join(ROOT, 'scripts', 'build', 'linux.ts'), 'utf-8')
    expect(script).toContain('`-c.productName=${LINUX_INSTALL_NAME}`')
    expect(LINUX_INSTALL_NAME).toBe('nexgile-code')
    expect(LINUX_INSTALL_NAME).not.toContain(' ')
    expect(config.linux.desktop.entry).toMatchObject({ Name: 'Nexgile Code' })
  })

  it('names the menu entry, the entry\'s window class and the windows alike, so the dock shows the running app under its icon', () => {
    // Electron takes the class of its windows from "desktopName"; the packages name the entry after the executable
    const { desktopName } = JSON.parse(readFileSync(join(ROOT, 'apps', 'electron', 'package.json'), 'utf-8')) as { desktopName?: string }
    expect(desktopName).toBe(`${config.linux.executableName}.desktop`)
    expect(config.linux.desktop.entry.StartupWMClass).toBe(config.linux.executableName)
  })

  it('names Linux packages nexgile-code with complete dependencies and the AppArmor profile', () => {
    for (const format of ['deb', 'rpm', 'pacman']) {
      expect(config[format].packageName).toBe('nexgile-code')
      expect(config[format].appArmorProfile).toBe('build/linux/apparmor-profile')
    }
    expect(config.deb.depends).toEqual(expect.arrayContaining(['libgbm1', 'libnss3', 'libsecret-1-0']))
    // The real ALSA library on Ubuntu 24.04 (t64) first: a bare "libasound2" lets apt pick a stub without its symbols
    expect(config.deb.depends).toContain('libasound2t64 | libasound2')
    expect(config.deb.depends).toContain('libgtk-3-0t64 | libgtk-3-0')
    expect(config.rpm.depends).toEqual(expect.arrayContaining(['gtk3', 'nss', '(mesa-libgbm or libgbm1)', '(alsa-lib or libasound2)']))
    expect(config.pacman.depends).toEqual(expect.arrayContaining(['gtk3', 'nss', 'mesa', 'alsa-lib']))
    // electron-builder's own pacman defaults pull in ffmpeg, re2 etc. for a system Electron
    expect(config.pacman.depends).not.toContain('ffmpeg')
  })

  it('the .deb, .rpm and .pacman use our after-remove script, and the .rpm owns its /opt folder (DSK-03)', () => {
    for (const format of ['deb', 'rpm', 'pacman']) {
      expect(config[format].afterRemove).toBe('build/linux/after-remove.sh')
    }
    // fpm lists no folders in an rpm, so rpm left the empty /opt/nexgile-code tree after an uninstall
    expect(config.rpm.fpm.slice(0, 2)).toEqual(['--directories', `/opt/${LINUX_INSTALL_NAME}`])
    // An RPM v4 package even where rpmbuild is rpm 6, so rpm 4 (RHEL 9, openSUSE Leap 16) sees its signature
    expect(config.rpm.fpm.slice(2)).toEqual(['--rpm-rpmbuild-define', RPM_V4_FORMAT_DEFINE])
    // electron-builder fills ${letters} names and throws on any it does not know
    const script = readFileSync(join(ROOT, 'apps', 'electron', 'build', 'linux', 'after-remove.sh'), 'utf-8')
    expect([...new Set(script.match(/\$\{[a-zA-Z]+\}/g))].sort()).toEqual(['${executable}', '${sanitizedProductName}'])
  })

  it('the after-remove script removes the command on an uninstall and does nothing when an upgrade removes the old version', () => {
    // Names no machine has, so the script's checks of /usr/bin and /etc/apparmor.d find nothing to remove
    const name = `nexgile-code-test-${process.pid}-${Date.now()}`
    expect(existsSync(`/usr/bin/${name}`) || existsSync(`/etc/apparmor.d/${name}`)).toBe(false)
    const dir = mkdtempSync(join(tmpdir(), 'nexgile-after-remove-'))
    try {
      const template = readFileSync(join(ROOT, 'apps', 'electron', 'build', 'linux', 'after-remove.sh'), 'utf-8')
      const script = join(dir, 'after-remove.sh')
      writeFileSync(script, template.replaceAll('${executable}', name).replaceAll('${sanitizedProductName}', name))
      const bin = join(dir, 'bin')
      mkdirSync(bin)
      const calls = join(dir, 'calls')
      writeFileSync(join(bin, 'update-alternatives'), `#!/bin/sh\necho "$*" >> '${calls}'\n`)
      chmodSync(join(bin, 'update-alternatives'), 0o755)
      const shells = ['bash', 'sh'].filter(has)
      // rpm: 0 = erase, 1 = upgrade (the old version's %postun); dpkg: remove, upgrade; pacman: the old version
      const cases: Array<[string[], boolean]> = [[['0'], true], [['1'], false], [['2'], false], [['remove'], true], [['upgrade', '0.16.0'], false],
        [['failed-upgrade'], false], [['0.15.11-1'], true], [[], true]]
      for (const shell of shells) {
        for (const [args, removes] of cases) {
          rmSync(calls, { force: true })
          const result = spawnSync(shell, [script, ...args], { encoding: 'utf-8', env: { PATH: `${bin}:${process.env.PATH}` } })
          expect([shell, args, result.status, result.stderr]).toEqual([shell, args, 0, ''])
          const called = existsSync(calls) ? readFileSync(calls, 'utf-8') : ''
          // The alternative's path, not the link: Fedora's update-alternatives refuses the link
          expect([shell, args, called]).toEqual([shell, args, removes ? `--remove ${name} /opt/${name}/${name}\n` : ''])
        }
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('has an AppArmor profile that allows user namespaces for the installed app only', () => {
    const profilePath = join(ROOT, 'apps', 'electron', 'build', 'linux', 'apparmor-profile')
    const profile = readFileSync(profilePath, 'utf-8')
    expect(profile).toContain('abi <abi/4.0>,')
    expect(profile).toContain('profile nexgile-code /opt/nexgile-code/nexgile-code flags=(unconfined) {')
    expect(profile).toContain('  userns,')
    expect(profile).toContain('include if exists <local/nexgile-code>')
    // electron-builder fills ${...} placeholders in this file; it must not contain any
    expect(profile).not.toContain('${')
    if (has('apparmor_parser')) {
      const parsed = spawnSync('apparmor_parser', ['--skip-kernel-load', '--debug', profilePath], { encoding: 'utf-8' })
      expect(parsed.status).toBe(0)
      expect(`${parsed.stdout}${parsed.stderr}`).toContain('Mode: unconfined')
      expect(parsed.stdout).toContain('userns,')
    }
  })
})

/**
 * Evaluates the part of the GitHub Actions expression syntax that release.yml's
 * runs-on and env use: ( ), ==, &&, ||, 'strings' and dotted names. `a && b`
 * gives b when a is truthy, `a || b` gives a when it is truthy, as on GitHub.
 */
function evaluate(expression: string, context: Record<string, unknown>): unknown {
  const inner = /^\$\{\{\s*([\s\S]*?)\s*\}\}$/.exec(expression.trim())?.[1] ?? expression
  const tokens = inner.match(/'(?:[^']|'')*'|==|!=|&&|\|\||\(|\)|[A-Za-z_][\w.-]*/g) ?? []
  let i = 0
  const primary = (): unknown => {
    const token = tokens[i++]!
    if (token === '(') {
      const value = or()
      i++ // )
      return value
    }
    if (token.startsWith("'")) return token.slice(1, -1).replace(/''/g, "'")
    return token.split('.').reduce<any>((value, key) => (value == null ? undefined : value[key]), context)
  }
  const equals = (): unknown => {
    let value = primary()
    while (tokens[i] === '==' || tokens[i] === '!=') {
      const negate = tokens[i++] === '!='
      // GitHub compares a missing variable as '' (vars.NAME != '' is false when NAME is unset)
      const left = value ?? ''
      const right = primary() ?? ''
      value = negate ? left !== right : left === right
    }
    return value
  }
  const and = (): unknown => {
    let value = equals()
    while (tokens[i] === '&&') { i++; const right = equals(); value = value ? right : value }
    return value
  }
  const or = (): unknown => {
    let value = and()
    while (tokens[i] === '||') { i++; const right = and(); value = value ? value : right }
    return value
  }
  return or()
}

describe('the per-user install folder in the NSIS installer (DSK-02, #595)', () => {
  // electron-builder up to 26.11 read 1024 characters from the UserProgramFiles path SHGetKnownFolderPath returns (about
  // 40), past the end of its heap block: on Windows 11 24H2 and later a fresh per-user install crashed in System.dll
  // (0xC0000005) in about 2 s, in 5 of 8 installs on windows-11-arm (#595). 26.12.0 copies it with lstrcpynW
  // (electron-builder#9769); patches/app-builder-lib@<version>.patch brings that fix to the version installed here.
  const template = () => readFileSync(join(ROOT, 'node_modules', 'app-builder-lib', 'templates', 'nsis', 'multiUser.nsh'), 'utf8')
  const installed = () => (JSON.parse(readFileSync(join(ROOT, 'node_modules', 'app-builder-lib', 'package.json'), 'utf8')) as { version: string }).version

  it('copies the known folder path with lstrcpynW instead of reading 1024 characters from it', () => {
    expect(template()).not.toContain("System::Call '*$2(&w${NSIS_MAX_STRLEN} .s)'")
    expect(template()).toContain("System::Call 'KERNEL32::lstrcpynW(w .r0, p r2, i ${NSIS_MAX_STRLEN})p'")
    // The memory is freed whenever the call returned some, as in 26.12.0
    expect(template()).toContain("${If} $2 != 0\n        System::Call 'OLE32::CoTaskMemFree(p r2)'")
  })

  it('patches the installed app-builder-lib while it is older than 26.12.0, and not once it has the fix', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { patchedDependencies?: Record<string, string> }
    const patched = Object.entries(pkg.patchedDependencies ?? {}).filter(([name]) => name.startsWith('app-builder-lib@'))
    if (Bun.semver.order(installed(), '26.12.0') < 0) {
      expect(patched).toEqual([[`app-builder-lib@${installed()}`, `patches/app-builder-lib@${installed()}.patch`]])
      expect(existsSync(join(ROOT, patched[0]![1]))).toBe(true)
    } else {
      // electron-builder has the fix: drop the patch (and its file)
      expect(patched).toEqual([])
    }
  })

  it('every image that runs bun install copies patches/, without which bun install refuses to run', () => {
    for (const name of ['Dockerfile.api', 'Dockerfile.runner', 'Dockerfile.backup']) {
      // Instructions only, without the comment lines
      const lines = readFileSync(join(ROOT, 'infra', name), 'utf8').split('\n').filter(line => !line.trimStart().startsWith('#'))
      const lockfile = lines.indexOf('COPY package.json bun.lock bunfig.toml ./')
      const patches = lines.indexOf('COPY patches/ patches/')
      const install = lines.findIndex(line => line.includes('bun install --frozen-lockfile'))
      expect(lockfile, name).toBeGreaterThanOrEqual(0)
      expect(install, name).toBeGreaterThan(lockfile)
      expect(patches, name).toBeGreaterThan(lockfile)
      expect(patches, name).toBeLessThan(install)
      // A stage that copies the manifests to another folder for an install of its own (the runner's prod-deps, whose
      // install failed with "patch file not found" in Cloud runner image run 49150778203) copies the patches with them
      const copies = lines.filter(line => /\bcp\b.*\bbun\.lock\b/.test(line))
      for (const line of copies) expect(line, name).toContain(' patches/*.patch ')
      // Any other later install is in the folder of `deps`, where the patches are: in `deps` itself (what data-across needs of
      // DuckDB) or in a stage made from it (the API's speech-package)
      const from = lines.flatMap((line, i) => (/^FROM\s/.test(line) ? [i] : []))
      for (const [i, line] of lines.entries()) {
        if (i === install || !line.includes('bun install --frozen-lockfile')) continue
        const stage = from.findLast(at => at < i)!
        const isInDeps = stage === from.findLast(at => at < install)
        const inside = lines.slice(isInDeps ? install : stage, i + 1)
        if (inside.some(l => copies.includes(l))) continue
        if (!isInDeps) expect(lines[stage], name).toMatch(/^FROM deps AS \S+$/)
        expect(inside.filter(l => /^WORKDIR\s|(?:^|[\s;(])cd\s/.test(l)), name).toEqual([])
      }
    }
  })
})

describe('release workflow', () => {
  // DSK-04: the matrix lives in scripts/release/matrix.ts, which prepare writes as a job output for build
  const matrix = BUILD_MATRIX as ReadonlyArray<{ os: string; platform: string; arch: string }>
  const buildSteps = workflow.jobs.build.steps as Array<Record<string, any>>
  const publishStep = (workflow.jobs.publish.steps as Array<Record<string, any>>).find(s => s.name === 'Publish to the update feed')!

  it('builds every platform and architecture on a native runner', () => {
    expect(workflow.jobs.build.strategy.matrix).toBe('${{ fromJSON(needs.prepare.outputs.matrix) }}')
    expect(matrix.map(m => `${m.platform}-${m.arch}`).sort()).toEqual(['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64', 'win32-arm64', 'win32-x64'])
    expect(matrix.find(m => m.platform === 'win32' && m.arch === 'arm64')!.os).toBe('windows-11-arm')
    expect(matrix.find(m => m.platform === 'linux' && m.arch === 'arm64')!.os).toBe('ubuntu-24.04-arm')
  })

  it('runs the x64 Windows build on NEXGILE_WIN_RUNNER when that variable is set, and every job on matrix.os otherwise (DSK-02)', () => {
    const runsOn = workflow.jobs.build['runs-on'] as string
    expect(runsOn).toContain('vars.NEXGILE_WIN_RUNNER')
    for (const m of matrix) {
      expect(evaluate(runsOn, { matrix: m, vars: {} })).toBe(m.os)
      expect(evaluate(runsOn, { matrix: m, vars: { NEXGILE_WIN_RUNNER: '' } })).toBe(m.os)
      expect(evaluate(runsOn, { matrix: m, vars: { NEXGILE_WIN_RUNNER: 'nexgile-signing' } })).toBe(m.platform === 'win32' && m.arch === 'x64' ? 'nexgile-signing' : m.os)
    }
  })

  it('passes NEXGILE_WIN_CERT_SHA1 (the certificate-store method) to the Windows builds only (DSK-02)', () => {
    const env = buildSteps.find(s => String(s.name).startsWith('Build'))!.env as Record<string, string>
    expect(env.NEXGILE_WIN_CERT_SHA1).toBeDefined()
    for (const m of matrix) {
      expect(evaluate(env.NEXGILE_WIN_CERT_SHA1!, { matrix: m, vars: { NEXGILE_WIN_CERT_SHA1: '0123456789ABCDEF0123456789ABCDEF01234567' } }))
        .toBe(m.platform === 'win32' ? '0123456789ABCDEF0123456789ABCDEF01234567' : '')
      expect(evaluate(env.NEXGILE_WIN_CERT_SHA1!, { matrix: m, vars: {} })).toBe('')
    }
    // The other Windows settings follow the same rule, so a macOS or Linux job never sees them
    for (const name of ['NEXGILE_WIN_PUBLISHER_NAME', 'AZURE_CLIENT_SECRET', 'WIN_CSC_LINK']) {
      expect(evaluate(env[name]!, { matrix: { platform: 'darwin' }, vars: { [name]: 'x' }, secrets: { AZURE_CLIENT_SECRET: 'x', WINDOWS_CERTIFICATE_PFX_BASE64: 'x' } })).toBe('')
    }
  })

  it('installs AzureSignTool on Windows only when the Key Vault method is set, and passes its names to the Windows builds only (DSK-02)', () => {
    const updateE2e = yaml.load(readFileSync(join(ROOT, '.github', 'workflows', 'update-e2e.yml'), 'utf-8')) as Record<string, any>
    const jobs: Array<[string, Array<Record<string, any>>, Record<string, string>]> = [
      ['release.yml', buildSteps, buildSteps.find(s => String(s.name).startsWith('Build'))!.env],
      ['update-e2e.yml', updateE2e.jobs.update.steps, updateE2e.jobs.update.env],
    ]
    for (const [file, steps, env] of jobs) {
      const install = steps.find(s => String(s.name).startsWith('Install AzureSignTool'))
      expect(install, file).toBeDefined()
      expect(install!.run).toContain('dotnet tool install --global AzureSignTool --version 7.0.1')
      // before the build that calls it
      expect(steps.indexOf(install!)).toBeLessThan(steps.findIndex(s => /^Build/.test(String(s.name))))
      const vault = { NEXGILE_AZURE_KEY_VAULT_URL: 'https://nexgile-signing.vault.azure.net' }
      for (const m of matrix) {
        expect(Boolean(evaluate(install!.if, { matrix: m, vars: vault }))).toBe(m.platform === 'win32')
        expect(Boolean(evaluate(install!.if, { matrix: m, vars: {} }))).toBe(false)
        for (const name of ['NEXGILE_AZURE_KEY_VAULT_URL', 'NEXGILE_AZURE_KEY_VAULT_CERTIFICATE']) {
          expect(env[name], `${file} ${name}`).toBeDefined()
          expect(evaluate(env[name]!, { matrix: m, vars: { [name]: 'x' } })).toBe(m.platform === 'win32' ? 'x' : '')
        }
      }
    }
  })

  it('no job of validate.yml or test.yml (which run pull request code) can run on a self-hosted runner or NEXGILE_WIN_RUNNER (DSK-02)', () => {
    for (const file of ['validate.yml', 'test.yml']) {
      const text = readFileSync(join(ROOT, '.github', 'workflows', file), 'utf-8')
      expect(text).not.toContain('NEXGILE_WIN_RUNNER')
      const jobs = (yaml.load(text) as { jobs: Record<string, Record<string, unknown>> }).jobs
      for (const [name, job] of Object.entries(jobs)) {
        const runners = JSON.stringify([job['runs-on'], (job.strategy as { matrix?: unknown } | undefined)?.matrix ?? null])
        expect({ file, job: name, selfHosted: /self-hosted|vars\./i.test(runners) }).toEqual({ file, job: name, selfHosted: false })
      }
    }
  })

  it('installs the Linux packaging tools and keeps every package', () => {
    const tools = buildSteps.find(s => String(s.name).startsWith('Install Linux packaging tools'))!
    expect(tools.if).toBe("matrix.platform == 'linux'")
    expect(tools.run).toContain('rpm libarchive-tools')
    const kept = buildSteps.find(s => s.name === 'Keep the build output')!.with.path as string
    for (const ext of ['dmg', 'zip', 'exe', 'AppImage', 'deb', 'rpm', 'pacman', 'blockmap']) expect(kept).toContain(`*.${ext}`)
    expect(kept).toContain('latest*.yml')
  })

  it('refuses to publish a release that lacks a platform, architecture or Linux format, or unsigned checksums', () => {
    expect(publishStep.env.REQUIRED_BUILDS).toBe('${{ needs.prepare.outputs.required }}')
    const required = [...requiredBuildsFor('all')]
    expect(required.sort()).toEqual([
      'darwin-arm64', 'darwin-x64',
      'linux-arm64', 'linux-arm64-deb', 'linux-arm64-pacman', 'linux-arm64-rpm',
      'linux-x64', 'linux-x64-deb', 'linux-x64-pacman', 'linux-x64-rpm',
      'win32-arm64', 'win32-x64',
    ])
    expect(publishStep.run).toContain('--require-signed-checksums')
    expect(publishStep.env.NEXGILE_LINUX_GPG_PRIVATE_KEY).toContain('secrets.NEXGILE_LINUX_GPG_PRIVATE_KEY')
  })
})

const sha512 = (b: Buffer) => createHash('sha512').update(b).digest('base64')

function fakeBuild(dir: string, feedName: string, version: string, files: string[], blockmaps = true): void {
  mkdirSync(dir, { recursive: true })
  const entries = files.map(name => {
    const body = Buffer.from(`${name} ${version} ${Math.random()}`)
    writeFileSync(join(dir, name), body)
    if (blockmaps && /\.(AppImage|exe|zip|dmg)$/.test(name)) writeFileSync(join(dir, `${name}.blockmap`), `blockmap of ${name}`)
    return { url: name, sha512: sha512(body), size: body.length }
  })
  writeFileSync(join(dir, feedName), yaml.dump({ version, files: entries, path: entries[0]!.url, sha512: entries[0]!.sha512, releaseDate: '2026-11-09T10:00:00.000Z' }))
}

const linuxFiles = (arch: string) => LINUX_PACKAGE_FORMATS.map(format => linuxArtifactName(arch as 'x64' | 'arm64', format))

function fakeSixBuilds(root: string, version: string): void {
  fakeBuild(join(root, 'build-darwin-arm64'), 'latest-mac.yml', version, ['Nexgile-Code-arm64.zip', 'Nexgile-Code-arm64.dmg'])
  fakeBuild(join(root, 'build-darwin-x64'), 'latest-mac.yml', version, ['Nexgile-Code-x64.zip', 'Nexgile-Code-x64.dmg'])
  fakeBuild(join(root, 'build-win32-x64'), 'latest.yml', version, ['Nexgile-Code-x64.exe'])
  fakeBuild(join(root, 'build-win32-arm64'), 'latest.yml', version, ['Nexgile-Code-arm64.exe'])
  fakeBuild(join(root, 'build-linux-x64'), 'latest-linux.yml', version, linuxFiles('x64'))
  fakeBuild(join(root, 'build-linux-arm64'), 'latest-linux-arm64.yml', version, linuxFiles('arm64'))
  // electron-builder's unpacked app folders are never published
  mkdirSync(join(root, 'build-linux-arm64', 'linux-arm64-unpacked'), { recursive: true })
  writeFileSync(join(root, 'build-linux-arm64', 'linux-arm64-unpacked', 'Nexgile-Code-arm64.deb'), 'not this one')
}

const REQUIRED = requiredBuildsFor('all')

describe('feeds for every platform and architecture', () => {
  it('names the Linux feed the way electron-updater looks for it', () => {
    expect(linuxFeedFileName('x64')).toBe('latest-linux.yml')
    expect(linuxFeedFileName('arm64')).toBe('latest-linux-arm64.yml')
  })

  it('prepares one release from the six builds', async () => {
    fakeSixBuilds(work, '1.3.0')
    expect([...collectArtifacts(work).binaries.keys()]).not.toContain('linux-arm64-unpacked')
    const release = await prepareRelease(work, { version: '1.3.0', releasesUrl: 'https://code.nexgile.com/releases', require: REQUIRED })

    expect(release.metadata.map(m => m.name).sort()).toEqual(['SHA256SUMS', 'latest-linux-arm64.yml', 'latest-linux.yml', 'latest-mac.yml', 'latest.yml', 'manifest.json'])
    const feed = (name: string) => yaml.load(release.metadata.find(m => m.name === name)!.content!) as UpdateFeed

    // Windows: both installers in one latest.yml (electron-updater picks the one named after process.arch)
    expect(feed('latest.yml').files.map(f => [f.url, f.arch])).toEqual([['Nexgile-Code-arm64.exe', 'arm64'], ['Nexgile-Code-x64.exe', 'x64']])
    // Linux: one feed per architecture with all four formats
    expect(feed('latest-linux.yml').files.map(f => f.url).sort()).toEqual(linuxFiles('x64').sort())
    expect(feed('latest-linux-arm64.yml').files.map(f => f.url).sort()).toEqual(linuxFiles('arm64').sort())
    expect(feed('latest-linux-arm64.yml').files.every(f => f.arch === 'arm64')).toBe(true)

    // manifest.json: the main installer per platform-arch, other Linux formats with a suffix
    expect(Object.keys(release.manifest.binaries).sort()).toEqual([...REQUIRED].sort())
    expect(release.manifest.binaries['linux-arm64']!.filename).toBe('Nexgile-Code-arm64.AppImage')
    expect(release.manifest.binaries['linux-x64-deb']!.url).toBe('https://code.nexgile.com/releases/1.3.0/Nexgile-Code-x64.deb')
    expect(release.manifest.binaries['win32-arm64']!.filename).toBe('Nexgile-Code-arm64.exe')

    const published = release.binaries.map(b => b.name)
    for (const name of [...linuxFiles('x64'), ...linuxFiles('arm64'), 'Nexgile-Code-arm64.exe', 'Nexgile-Code-arm64.exe.blockmap']) expect(published).toContain(name)
    expect(release.metadata.find(m => m.name === 'SHA256SUMS')!.content).toContain('  Nexgile-Code-arm64.pacman')
  })

  it('refuses a Linux feed that lists another architecture\'s files, and a missing format', async () => {
    fakeBuild(join(work, 'mixed'), 'latest-linux-arm64.yml', '1.3.0', ['Nexgile-Code-arm64.AppImage', 'Nexgile-Code-x64.deb'])
    await expect(prepareRelease(work, { version: '1.3.0', releasesUrl: 'https://x/releases' })).rejects.toThrow(/arm64 feed but lists Nexgile-Code-x64.deb/)
    rmSync(join(work, 'mixed'), { recursive: true })

    fakeBuild(join(work, 'linux'), 'latest-linux.yml', '1.3.0', ['Nexgile-Code-x64.AppImage', 'Nexgile-Code-x64.deb'])
    await expect(prepareRelease(work, { version: '1.3.0', releasesUrl: 'https://x/releases', require: ['linux-x64', 'linux-x64-rpm'] })).rejects.toThrow(/missing required builds: linux-x64-rpm/)
  })

  it('updates a feed after a package was signed in place', async () => {
    fakeBuild(work, 'latest-linux.yml', '1.3.0', linuxFiles('x64'))
    writeFileSync(join(work, 'Nexgile-Code-x64.rpm'), 'signed rpm, a little longer than before')
    const updated = yaml.load(await refreshFeedChecksums(readFileSync(join(work, 'latest-linux.yml'), 'utf-8'), work, ['Nexgile-Code-x64.rpm'])) as UpdateFeed
    const rpm = updated.files.find(f => f.url === 'Nexgile-Code-x64.rpm')!
    expect(rpm.sha512).toBe(sha512(readFileSync(join(work, 'Nexgile-Code-x64.rpm'))))
    expect(rpm.size).toBe(readFileSync(join(work, 'Nexgile-Code-x64.rpm')).length)
    await expect(prepareRelease(work, { version: '1.3.0', releasesUrl: 'https://x/releases' })).rejects.toThrow(/Nexgile-Code-x64.rpm: size/)
    writeFileSync(join(work, 'latest-linux.yml'), yaml.dump(updated))
    await expect(prepareRelease(work, { version: '1.3.0', releasesUrl: 'https://x/releases' })).resolves.toBeDefined()
  })

  it('serves Linux packages and signatures with their media types', () => {
    expect(contentTypeFor('Nexgile-Code-x64.deb')).toBe('application/vnd.debian.binary-package')
    expect(contentTypeFor('Nexgile-Code-x64.rpm')).toBe('application/x-rpm')
    expect(contentTypeFor('SHA256SUMS.asc')).toBe('application/pgp-signature')
    expect(parseArgs(['--artifacts', 'a', '--require-signed-checksums']).requireSignedChecksums).toBe(true)
  })
})

describe('Linux build helpers', () => {
  it('names files and folders per architecture', () => {
    expect(linuxArtifactName('arm64', 'deb')).toBe('Nexgile-Code-arm64.deb')
    expect(linuxUnpackedDir('x64')).toBe('linux-unpacked')
    expect(linuxUnpackedDir('arm64')).toBe('linux-arm64-unpacked')
    expect(missingLinuxBuildTools(() => true)).toEqual([])
    expect(missingLinuxBuildTools(tool => tool !== 'rpmbuild')[0]).toMatch(/^rpmbuild/)
    expect(missingLinuxBuildTools(tool => tool !== 'zstd')).toEqual(['zstd (apt install zstd / dnf install zstd), needed for the .pacman'])
  })

  it('downloads native programs that exist for each target', () => {
    expect(ripgrepPrebuiltAsset('linux', 'arm64', 'v15.0.1')).toBe('ripgrep-v15.0.1-aarch64-unknown-linux-musl.tar.gz')
    expect(ripgrepPrebuiltAsset('win32', 'arm64', 'v15.0.1')).toBe('ripgrep-v15.0.1-aarch64-pc-windows-msvc.zip')
    expect(ripgrepPrebuiltAsset('darwin', 'x64', 'v15.0.1')).toBe('ripgrep-v15.0.1-x86_64-apple-darwin.tar.gz')
    expect(getBunDownloadName('win32', 'arm64')).toBe('bun-windows-aarch64')
    // Bun's first release with a Windows ARM64 build
    const [major, minor, patch] = BUN_VERSION.replace('bun-v', '').split('.').map(Number)
    expect(major! * 10_000 + minor! * 100 + patch!).toBeGreaterThanOrEqual(10_310)
  })

  it('rejects a packaged app whose native programs are for another architecture', () => {
    const elf = (machine: number) => {
      const b = Buffer.alloc(64)
      b.write('\x7fELF', 0, 'latin1')
      b.writeUInt16LE(machine, 18)
      return b
    }
    const app = join(work, 'linux-arm64-unpacked')
    const files = [
      'nexgile-code',
      'resources/app/node_modules/@anthropic-ai/claude-agent-sdk-binary/claude',
      'resources/app/vendor/bun/bun',
      'resources/app/resources/bin/linux-arm64/uv',
      'resources/app/node_modules/@vscode/ripgrep/bin/rg',
    ]
    for (const file of files) {
      mkdirSync(join(app, file, '..'), { recursive: true })
      writeFileSync(join(app, file), elf(183))
    }
    expect(elfMachine(join(app, 'nexgile-code'))).toBe(183)
    expect(() => verifyPackagedArch(app, 'arm64')).not.toThrow()
    writeFileSync(join(app, 'resources/app/node_modules/@vscode/ripgrep/bin/rg'), elf(62))
    expect(() => verifyPackagedArch(app, 'arm64')).toThrow(/rg is built for ELF machine 62, not arm64/)
    expect(() => verifyPackagedArch(app, 'x64')).toThrow(/not a x64 app/)
  })
})

describe('Linux signing configuration', () => {
  it('needs the release key for a Linux release build', () => {
    const none = planLinuxSigning({})
    expect(none.method).toBe('unsigned')
    expect(() => releaseSigningArgs(none)).toThrow(/NEXGILE_LINUX_GPG_PRIVATE_KEY/)
    const signed = planSigning('linux', { NEXGILE_LINUX_GPG_PRIVATE_KEY: '-----BEGIN PGP PRIVATE KEY BLOCK-----' })
    expect(signed).toMatchObject({ method: 'gpg', missing: [] })
    expect(releaseSigningArgs(signed)).toEqual([])
  })

  it('reads the key fingerprint from gpg output', () => {
    const colons = 'sec:u:4096:1:ABCDEF0123456789:1700000000:::u:::scESC:::+:::23::0:\nfpr:::::::::0123456789ABCDEF0123456789ABCDEF01234567:\nuid:u::::1700000000::X::Nexgile Code Release <release@nexgile.com>::::::::::0:\n'
    expect(parseSecretKeyFingerprint(colons)).toBe('0123456789ABCDEF0123456789ABCDEF01234567')
    expect(parseSecretKeyFingerprint('')).toBeNull()
  })

  // rpm 6 (Ubuntu 26.04, GitHub's ubuntu-latest) signs into OPENPGP; rpm 4 refuses a query naming that tag (DSK-13)
  it('asks rpm only for the signature tags it knows: OPENPGP on rpm 6, the older ones on rpm 4', () => {
    expect(rpmSignatureTagsFrom('ARCH\nDSAHEADER\nRSAHEADER\nSIGGPG\nSIGMD5\nSIGPGP\n')).toEqual(['RSAHEADER', 'DSAHEADER', 'SIGPGP', 'SIGGPG'])
    expect(rpmSignatureTagsFrom('DSAHEADER\nOPENPGP\nRSAHEADER\nSIGGPG\nSIGPGP\n')).toEqual(['RSAHEADER', 'DSAHEADER', 'SIGPGP', 'SIGGPG', 'OPENPGP'])
  })

  it('reads a signature from an older tag or from OPENPGP, and none from (none) or nothing', () => {
    expect(rpmSignatureKeyIdsFrom('RSA/SHA256, Mon 30 Nov 2026 18:00:00 UTC, Key ID 324DC0E24A3A9AB4\n(none)\n(none)\n(none)\n')).toEqual(['324dc0e24a3a9ab4'])
    expect(rpmSignatureKeyIdsFrom('(none)\n(none)\n(none)\n(none)\niQEzBAABCAAdFiEE\n')).toEqual(['iQEzBAABCAAdFiEE'])
    expect(rpmSignatureKeyIdsFrom('(none)\n(none)\n(none)\n(none)\n(none)\n')).toEqual([])
    expect(rpmSignatureKeyIdsFrom('(none)\n(none)\n(none)\n(none)\n')).toEqual([])
  })

  // Linux packages run 46691527955: a good signature by a key whose fingerprint holds "bad" was taken for a BAD one
  it('reads rpm -K verdicts by case and whole word, not inside a fingerprint', () => {
    const good = (fingerprint: string) =>
      `/tmp/two/Nexgile-Code-x64.rpm:\n    Header OpenPGP V4 RSA/SHA512 signature, key fingerprint: ${fingerprint}: OK\n    Header SHA256 digest: OK\n    Payload SHA256 digest: OK\n`
    expect(rpmChecksigFailed(0, good('8d19103e6ba9de3188b3e0bcbadf0da2c5ef228f'))).toBe(false)
    expect(rpmChecksigFailed(0, good('8D19103E6BA9DE3188B3E0BCBADF0DA2C5EF228F'))).toBe(false)
    expect(rpmChecksigFailed(0, '/tmp/p.rpm:\n    Header V4 RSA/SHA512 Signature, key ID c5ef228f: OK\n')).toBe(false)
    expect(rpmChecksigFailed(1, good('9e4a838aa56250cb4a7ae9b91be794b4c43f0860'))).toBe(true)
    expect(rpmChecksigFailed(null, '')).toBe(true)
    for (const verdict of ['NOKEY', 'BAD', 'NOT OK', 'NOTTRUSTED', 'NOTFOUND']) {
      expect(rpmChecksigFailed(0, `/tmp/p.rpm:\n    Header V4 RSA/SHA512 Signature, key ID c5ef228f: ${verdict}\n`)).toBe(true)
    }
    expect(rpmChecksigFailed(0, '/tmp/p.rpm: digests SIGNATURES NOT OK\n')).toBe(true)
  })
})

/** A throwaway OpenPGP key, exported like the NEXGILE_LINUX_GPG_PRIVATE_KEY secret. */
function makeKey(passphrase: string): string {
  const home = mkdtempSync(join(tmpdir(), 'nexgile-test-gpg-'))
  try {
    const env = { ...process.env, GNUPGHOME: home }
    const gen = spawnSync('gpg', ['--batch', '--pinentry-mode', 'loopback', '--passphrase', passphrase, '--quick-gen-key', 'Nexgile Test Release <test@nexgile.com>', 'rsa2048', 'sign', '1d'], { env, encoding: 'utf-8' })
    if (gen.status !== 0) throw new Error(gen.stderr)
    const out = spawnSync('gpg', ['--batch', '--pinentry-mode', 'loopback', '--passphrase', passphrase, '--armor', '--export-secret-keys'], { env, encoding: 'utf-8' })
    return out.stdout
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

/** A tiny real .rpm built with rpmbuild. */
function makeRpm(dir: string, name: string): string {
  const top = join(dir, 'rpmbuild')
  mkdirSync(join(top, 'SPECS'), { recursive: true })
  writeFileSync(join(top, 'SPECS', 'test.spec'), [
    'Name: nexgile-signing-test', 'Version: 1.0', 'Release: 1', 'Summary: test', 'License: Apache-2.0', 'BuildArch: noarch',
    '%description', 'test', '%install', 'mkdir -p %{buildroot}/opt/t', 'echo hi > %{buildroot}/opt/t/hi', '%files', '/opt/t/hi', '',
  ].join('\n'))
  const built = spawnSync('rpmbuild', ['-bb', '--define', `_topdir ${top}`, '--define', RPM_V4_FORMAT_DEFINE, join(top, 'SPECS', 'test.spec')], { encoding: 'utf-8' })
  if (built.status !== 0) throw new Error(built.stderr)
  const rpm = join(dir, name)
  writeFileSync(rpm, readFileSync(join(top, 'RPMS', 'noarch', 'nexgile-signing-test-1.0-1.noarch.rpm')))
  return rpm
}

const canSign = process.platform === 'linux' && has('gpg') && has('rpmbuild') && has('rpmsign') && has('rpmkeys')

describe.skipIf(!canSign)('Linux package signing (real gpg and rpm)', () => {
  for (const passphrase of ['', 'correct horse']) {
    it(`signs the .rpm in place and checks it${passphrase ? ' (key with a passphrase)' : ''}`, async () => {
      const env = { NEXGILE_LINUX_GPG_PRIVATE_KEY: makeKey(passphrase), NEXGILE_LINUX_GPG_PASSPHRASE: passphrase || undefined }
      const rpm = makeRpm(work, 'Nexgile-Code-x64.rpm')
      expect(checkRpmSignature(rpm)).toEqual([`${rpm}: not signed`])

      expect(await signLinuxPackages(work, 'x64', env)).toEqual(['Nexgile-Code-x64.rpm'])
      const session = openGpgSession(env)
      try {
        expect(checkRpmSignature(rpm, exportPublicKey(session))).toEqual([])
      } finally {
        session.close()
      }
      // A different key does not verify it
      const other = openGpgSession({ NEXGILE_LINUX_GPG_PRIVATE_KEY: makeKey('') })
      try {
        expect(checkRpmSignature(rpm, exportPublicKey(other))[0]).toMatch(/does not verify/)
      } finally {
        other.close()
      }
    }, 120_000)
  }

  it('does nothing without a key', async () => {
    expect(await signLinuxPackages(work, 'x64', {})).toEqual([])
  })

  it('signs SHA256SUMS so `gpg --verify` accepts it with the published key', async () => {
    fakeSixBuilds(work, '1.3.0')
    const release = await prepareRelease(work, { version: '1.3.0', releasesUrl: 'https://x/releases' })
    const session = openGpgSession({ NEXGILE_LINUX_GPG_PRIVATE_KEY: makeKey('') })
    let signed
    try {
      signed = addChecksumSignature(release, session)
    } finally {
      session.close()
    }
    const file = (name: string) => signed.metadata.find(m => m.name === name)!.content!
    const check = mkdtempSync(join(tmpdir(), 'nexgile-verify-'))
    try {
      for (const name of ['SHA256SUMS', 'SHA256SUMS.asc', RELEASE_KEY_FILE]) writeFileSync(join(check, name), file(name))
      const env = { ...process.env, GNUPGHOME: join(check, 'gnupg') }
      mkdirSync(env.GNUPGHOME, { mode: 0o700 })
      expect(spawnSync('gpg', ['--batch', '--import', join(check, RELEASE_KEY_FILE)], { env }).status).toBe(0)
      expect(spawnSync('gpg', ['--batch', '--verify', join(check, 'SHA256SUMS.asc'), join(check, 'SHA256SUMS')], { env }).status).toBe(0)
      writeFileSync(join(check, 'SHA256SUMS'), file('SHA256SUMS') + 'tampered\n')
      expect(spawnSync('gpg', ['--batch', '--verify', join(check, 'SHA256SUMS.asc'), join(check, 'SHA256SUMS')], { env }).status).not.toBe(0)
    } finally {
      rmSync(check, { recursive: true, force: true })
    }
  }, 120_000)
})

// install-app.sh against a feed listing every Linux format, on x64 and (faked) arm64
const SCRIPT = join(ROOT, 'scripts', 'install-app.sh')
const bodies: Record<string, Buffer> = {}
let server: ReturnType<typeof Bun.serve> | null = null

function linuxFeed(arch: 'x64' | 'arm64'): string {
  // Packages before the AppImage, as electron-builder may order them
  const files = ['deb', 'rpm', 'pacman', 'AppImage'].map(ext => {
    const name = `Nexgile-Code-${arch}.${ext}`
    bodies[name] ??= Buffer.from(`#!/bin/sh\necho ${name}\n`)
    return `  - url: ${name}\n    sha512: ${sha512(bodies[name]!)}\n    size: ${bodies[name]!.length}\n    arch: ${arch}\n`
  })
  return `version: 1.3.0\nfiles:\n${files.join('')}path: Nexgile-Code-${arch}.deb\nsha512: ${sha512(bodies[`Nexgile-Code-${arch}.deb`]!)}\nreleaseDate: '2026-11-09T10:00:00.000Z'\n`
}

describe.skipIf(process.platform !== 'linux')('install-app.sh with every Linux format', () => {
  const requests: string[] = []
  beforeAll(() => {
    server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch(req) {
        const path = new URL(req.url).pathname
        requests.push(path)
        if (path === '/releases/latest/latest-linux.yml') return new Response(linuxFeed('x64'))
        if (path === '/releases/latest/latest-linux-arm64.yml') return new Response(linuxFeed('arm64'))
        const name = path.replace('/releases/latest/', '')
        return bodies[name] ? new Response(bodies[name]) : new Response('not found', { status: 404 })
      },
    })
  })
  afterAll(() => { server?.stop(true) })

  async function install(arch: 'x64' | 'arm64', withYq: boolean) {
    const home = mkdtempSync(join(tmpdir(), 'nexgile-install-'))
    const bin = join(home, 'fakebin')
    mkdirSync(bin)
    // Pretend to be this machine type; hide yq unless asked (both parsers must work)
    writeFileSync(join(bin, 'uname'), `#!/bin/sh\nif [ "$1" = "-m" ]; then echo ${arch === 'x64' ? 'x86_64' : 'aarch64'}; else /usr/bin/uname "$@"; fi\n`)
    chmodSync(join(bin, 'uname'), 0o755)
    const path = withYq ? `${bin}:${process.env.PATH}` : `${bin}:/usr/bin:/bin`
    requests.length = 0
    const run = Bun.spawn(['bash', SCRIPT], {
      env: { PATH: path, HOME: home, NEXGILE_RELEASES_URL: `http://127.0.0.1:${server!.port}/releases` },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const [stdout, stderr, exitCode] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text(), run.exited])
    return { home, exitCode, output: stdout + stderr }
  }

  for (const arch of ['x64', 'arm64'] as const) {
    it(`installs the ${arch} AppImage, not a package listed before it`, async () => {
      const { home, exitCode, output } = await install(arch, false)
      try {
        expect(output).toContain('Checksum verified')
        expect(exitCode).toBe(0)
        expect(requests).toEqual([`/releases/latest/${linuxFeedFileName(arch)}`, `/releases/latest/Nexgile-Code-${arch}.AppImage`])
        const appImage = join(home, '.nexgile-opencode', 'app', `Nexgile-Code-${arch}.AppImage`)
        expect(readFileSync(appImage, 'utf-8')).toContain(`Nexgile-Code-${arch}.AppImage`)
        const launcher = readFileSync(join(home, '.local', 'bin', 'nexgile-code'), 'utf-8')
        expect(launcher).toContain(`APPIMAGE_PATH="$HOME/.nexgile-opencode/app/Nexgile-Code-${arch}.AppImage"`)
        expect(output).toContain(`Nexgile-Code-${arch}.deb (Ubuntu, Debian, Mint)`)
        expect(existsSync(appImage)).toBe(true)
      } finally {
        rmSync(home, { recursive: true, force: true })
      }
    }, 30_000)
  }
})

describe('build downloads (curlDownloadArgs)', () => {
  // GitHub's release downloads answered 618 to the arm64 build twice on 2026-12-01; curl's --retry alone does not retry that
  // A raw socket server: HTTP servers refuse a status outside 100-599
  const serveFlaky = async (failures: number) => {
    let calls = 0
    const server = createNetServer(socket => {
      socket.once('data', () => {
        const body = ++calls <= failures ? 'jwt:expired' : 'the checksum list'
        const status = calls <= failures ? '618 jwt expired' : '200 OK'
        socket.end(`HTTP/1.1 ${status}\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n${body}`)
      })
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as { port: number }
    return { url: `http://127.0.0.1:${port}/SHASUMS256.txt`, calls: () => calls, stop: () => server.close() }
  }
  // Asynchronous, so this process's server can answer while curl runs
  const curl = async (args: string[]) => {
    const child = Bun.spawn(['curl', ...args], { stdout: 'ignore', stderr: 'ignore', env: { ...process.env, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1' } })
    return { status: await child.exited }
  }

  it('retries an answer curl does not count as transient, such as GitHub\'s 618', async () => {
    if (!has('curl')) { console.log('skipped: no curl on this machine'); return }
    const dir = mkdtempSync(join(tmpdir(), 'nexgile-curl-'))
    const flaky = await serveFlaky(2)
    try {
      const out = join(dir, 'SHASUMS256.txt')
      const result = await curl(curlDownloadArgs(flaky.url, out, 1))
      expect([result.status, flaky.calls()]).toEqual([0, 3])
      expect(readFileSync(out, 'utf-8')).toBe('the checksum list')
    } finally {
      flaky.stop()
      rmSync(dir, { recursive: true, force: true })
    }
  }, 20_000)

  it('the old arguments gave up at the first 618', async () => {
    if (!has('curl')) { console.log('skipped: no curl on this machine'); return }
    const dir = mkdtempSync(join(tmpdir(), 'nexgile-curl-'))
    const flaky = await serveFlaky(1)
    try {
      const result = await curl(['-fsSL', '--retry', '3', '--retry-delay', '1', '-o', join(dir, 'out'), flaky.url])
      expect([result.status === 0, flaky.calls()]).toEqual([false, 1])
    } finally {
      flaky.stop()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('every download of the build uses them', () => {
    const source = readFileSync(join(ROOT, 'scripts', 'build', 'common.ts'), 'utf-8')
    const calls = source.split('\n').filter(line => /curl[ `'"]/.test(line) && !line.trim().startsWith('*') && !line.trim().startsWith('//'))
    expect(calls.length).toBeGreaterThanOrEqual(5)
    for (const line of calls) expect(line).toMatch(/curlDownloadArgs\(/)
    expect(curlDownloadArgs('https://example.invalid/a', '/tmp/a')).toContain('--retry-all-errors')
  })
})


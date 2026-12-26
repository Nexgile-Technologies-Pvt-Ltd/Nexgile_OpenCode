/**
 * Issue #5: packaging settings the release pipeline relies on.
 */
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'fs'
import { join, resolve } from 'path'
import * as yaml from 'js-yaml'

const config = yaml.load(readFileSync(resolve(import.meta.dir, '..', '..', 'apps', 'electron', 'electron-builder.yml'), 'utf-8')) as Record<string, any>

describe('electron-builder.yml', () => {
  for (const platform of ['mac', 'win', 'linux']) {
    it(`${platform}: the platform files list does not make electron-builder package the whole source tree`, () => {
      // A platform `files` list made only of "!" exclusions makes electron-builder add "**/*".
      const files = (config[platform].files ?? []) as string[]
      if (files.length) expect(files.some(pattern => !pattern.startsWith('!'))).toBe(true)
    })
  }

  it('names installers the way the feed, the install scripts and docs expect', () => {
    expect(config.mac.artifactName).toBe('Nexgile-Code-${arch}.${ext}')
    expect(config.dmg.artifactName).toBe('Nexgile-Code-${arch}.dmg')
    expect(config.win.artifactName).toBe('Nexgile-Code-${arch}.${ext}')
    expect(config.productName).toBe('Nexgile Code')
    expect(config.linux.executableName).toBe('nexgile-code')
  })

  it('signs macOS with the hardened runtime and keeps signing settings out of the file', () => {
    expect(config.mac.hardenedRuntime).toBe(true)
    expect(config.mac.entitlements).toBe('build/entitlements.mac.plist')
    // Signing comes from the environment (scripts/release/signing.ts), never from committed settings
    expect(config.mac.identity).toBeUndefined()
    expect(config.win.azureSignOptions).toBeUndefined()
    // Only the hash: SHA-256 for every signtool method and the Key Vault hook. It is a list, which the command
    // line cannot give (a string there fails electron-builder's schema), so it is the one Windows setting here.
    expect(config.win.signtoolOptions).toEqual({ signingHashAlgorithms: ['sha256'] })
  })

  it('publishes to the Nexgile update feed', () => {
    expect(config.publish).toEqual({ provider: 'generic', url: 'https://code.nexgile.com/releases/latest' })
    // A prerelease (0.16.0-rc.1, 0.15.12-test.7) still writes latest*.yml, the files the app asks for
    expect(config.detectUpdateChannel).toBe(false)
    expect(readFileSync(join(import.meta.dir, '..', 'build', 'linux.ts'), 'utf-8')).toContain('-c.linux.artifactName=Nexgile-Code-${arch}')
  })
})

const ROOT = resolve(import.meta.dir, '..', '..')

/** The places that name the Electron the app ships, read as text (DSK-17). */
interface ElectronVersionFiles {
  packageJson: string
  builderYml: string
  installedPackageJson: string
  bunLock: string
}

/** Each place whose Electron version is not exactly `electronVersion` of electron-builder.yml. */
function electronVersionMismatches(files: ElectronVersionFiles): string[] {
  const builder = String((yaml.load(files.builderYml) as Record<string, unknown>).electronVersion ?? '')
  const declared = String((JSON.parse(files.packageJson) as { devDependencies?: Record<string, string>; dependencies?: Record<string, string> }).devDependencies?.electron
    ?? (JSON.parse(files.packageJson) as { dependencies?: Record<string, string> }).dependencies?.electron ?? '')
  const installed = String((JSON.parse(files.installedPackageJson) as { version?: string }).version ?? '')
  const locked = /^\s*"electron": \["electron@([^"]+)"/m.exec(files.bunLock)?.[1] ?? ''
  const problems: string[] = []
  if (!/^\d+\.\d+\.\d+$/.test(builder)) problems.push(`electron-builder.yml electronVersion is not an exact version: ${builder || 'missing'}`)
  if (declared !== builder) problems.push(`package.json electron is ${declared || 'missing'}, electronVersion is ${builder}`)
  if (installed !== builder) problems.push(`node_modules/electron is ${installed || 'missing'}, electronVersion is ${builder}`)
  if (locked !== builder) problems.push(`bun.lock resolves electron@${locked || 'nothing'}, electronVersion is ${builder}`)
  return problems
}

const realElectronFiles = (): ElectronVersionFiles => ({
  packageJson: readFileSync(join(ROOT, 'package.json'), 'utf-8'),
  builderYml: readFileSync(join(ROOT, 'apps', 'electron', 'electron-builder.yml'), 'utf-8'),
  installedPackageJson: readFileSync(join(ROOT, 'node_modules', 'electron', 'package.json'), 'utf-8'),
  bunLock: readFileSync(join(ROOT, 'bun.lock'), 'utf-8'),
})

describe('the Electron fuses (DSK-17)', () => {
  it('sets the four fuses docs/release.md lists, and no asar fuse while the app is not in an asar archive', () => {
    expect(config.electronFuses).toEqual({
      runAsNode: true,
      enableCookieEncryption: true,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: true,
    })
    expect(config.asar).toBe(false)
  })

  it('docs/release.md names each fuse with the value electron-builder.yml gives it', () => {
    const doc = readFileSync(resolve(import.meta.dir, '..', '..', 'docs', 'release.md'), 'utf-8')
    const section = doc.slice(doc.indexOf('### Electron fuses'), doc.indexOf('## Supported systems'))
    for (const [name, value] of Object.entries(config.electronFuses as Record<string, boolean>)) {
      expect(section).toContain(`\`${name}: ${value}\``)
    }
  })
})

describe('the Electron version (DSK-17)', () => {
  it('package.json, bun.lock, node_modules/electron and electronVersion name the same exact version', () => {
    expect(electronVersionMismatches(realElectronFiles())).toEqual([])
  })

  it('reports an electronVersion that differs, and a range in package.json', () => {
    const real = realElectronFiles()
    const version = String((yaml.load(real.builderYml) as Record<string, unknown>).electronVersion)
    const other = real.builderYml.replace(/^electronVersion: .*$/m, 'electronVersion: "44.11.6"')
    expect(electronVersionMismatches({ ...real, builderYml: other })).toEqual([
      `package.json electron is ${version}, electronVersion is 44.11.6`,
      `node_modules/electron is ${version}, electronVersion is 44.11.6`,
      `bun.lock resolves electron@${version}, electronVersion is 44.11.6`,
    ])
    const range = real.packageJson.replace(`"electron": "${version}"`, `"electron": "^${version}"`)
    expect(electronVersionMismatches({ ...real, packageJson: range })).toEqual([`package.json electron is ^${version}, electronVersion is ${version}`])
  })
})

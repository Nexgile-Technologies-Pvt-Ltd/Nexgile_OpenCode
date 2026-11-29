/**
 * Issue #5: packaging settings the release pipeline relies on.
 */
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'fs'
import { join, resolve } from 'path'
import yaml from 'js-yaml'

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
    expect(config.win.signtoolOptions).toBeUndefined()
  })

  it('publishes to the Nexgile update feed', () => {
    expect(config.publish).toEqual({ provider: 'generic', url: 'https://code.nexgile.com/releases/latest' })
    // A prerelease (0.16.0-rc.1, 0.15.12-test.7) still writes latest*.yml, the files the app asks for
    expect(config.detectUpdateChannel).toBe(false)
    expect(readFileSync(join(import.meta.dir, '..', 'build', 'linux.ts'), 'utf-8')).toContain('-c.linux.artifactName=Nexgile-Code-${arch}')
  })
})

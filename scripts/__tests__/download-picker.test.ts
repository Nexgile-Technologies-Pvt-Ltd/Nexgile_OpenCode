/**
 * The download page's picker (DSK-09 step 2): which installers code.nexgile.com/download/ offers a visitor,
 * and which manifest entries it may link at all.
 */
import { describe, expect, it } from 'bun:test'
import {
  MAC_HINT,
  PICK_MESSAGES,
  detectSystem,
  formatSize,
  groupName,
  installerEntries,
  isReleaseFolder,
  isSafeFileName,
  pickInstallers,
  releaseFileHref,
  type ManifestLike,
} from '../nexgile-site/download-picker'
import { expectedManifest, installerFileName } from '../nexgile-site/download-site'
import { requiredBuildsFor, requiredTerminalBuildsFor } from '../release/matrix'

const UA = {
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0',
  windowsFirefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:145.0) Gecko/20100101 Firefox/145.0',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  linux: 'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:145.0) Gecko/20100101 Firefox/145.0',
  linuxArm: 'Mozilla/5.0 (X11; Linux aarch64; rv:145.0) Gecko/20100101 Firefox/145.0',
  linuxArm32: 'Mozilla/5.0 (X11; Linux armv7l) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36',
  android: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  chromeos: 'Mozilla/5.0 (X11; CrOS x86_64 16033.58.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36',
  freebsd: 'Mozilla/5.0 (X11; FreeBSD amd64; rv:145.0) Gecko/20100101 Firefox/145.0',
}

/** A release's manifest as feed.ts writes it: all twelve keys, with sizes and checksums. */
function fullManifest(version = '0.16.0'): ManifestLike {
  const binaries: Record<string, unknown> = {}
  requiredBuildsFor('all').forEach((key, index) => {
    const filename = installerFileName(key)
    binaries[key] = {
      url: `https://code.nexgile.com/releases/${version}/${filename}`,
      sha256: String(index % 10).repeat(64),
      size: 100_000_000 + index,
      filename,
    }
  })
  return { version, build_time: '2026-11-30T00:00:00.000Z', build_timestamp: 0, binaries } as ManifestLike
}

const keys = (entries: { key: string }[]) => entries.map(entry => entry.key)

describe('pickInstallers: the seven cases of the issue', () => {
  it('Windows x64 gets the x64 installer', () => {
    const pick = pickInstallers({ platform: 'Win32', userAgent: UA.windows }, fullManifest())
    expect(pick.detected).toEqual({ os: 'windows', arch: 'x64' })
    expect(keys(pick.recommended)).toEqual(['win32-x64'])
    expect(pick.message).toBeUndefined()
    expect(pick.all).toHaveLength(12)
  })

  it('Windows on Arm (userAgentData architecture "arm") gets the arm64 installer, though its user agent says x64', () => {
    const pick = pickInstallers({ platform: 'Windows', architecture: 'arm', bitness: '64', userAgent: UA.windows }, fullManifest())
    expect(pick.detected).toEqual({ os: 'windows', arch: 'arm64' })
    expect(keys(pick.recommended)).toEqual(['win32-arm64'])
  })

  it('macOS gets both files, Apple silicon first, with the line on telling them apart', () => {
    const pick = pickInstallers({ platform: 'MacIntel', userAgent: UA.mac }, fullManifest())
    expect(pick.detected).toEqual({ os: 'macos' })
    expect(keys(pick.recommended)).toEqual(['darwin-arm64', 'darwin-x64'])
    expect(pick.recommended.map(entry => entry.filename)).toEqual(['Nexgile-Code-arm64.dmg', 'Nexgile-Code-x64.dmg'])
    expect(pick.macHint).toBe(true)
    expect(MAC_HINT).toContain('About This Mac')
    // The browser's architecture is not trusted on a Mac (Rosetta browsers report x86): still both
    expect(keys(pickInstallers({ platform: 'macOS', architecture: 'x86', bitness: '64', userAgent: UA.mac }, fullManifest()).recommended))
      .toEqual(['darwin-arm64', 'darwin-x64'])
  })

  it('Linux x64 gets the AppImage, .deb, .rpm and .pacman, the AppImage first', () => {
    const pick = pickInstallers({ platform: 'Linux x86_64', userAgent: UA.linux }, fullManifest())
    expect(pick.detected).toEqual({ os: 'linux', arch: 'x64' })
    expect(keys(pick.recommended)).toEqual(['linux-x64', 'linux-x64-deb', 'linux-x64-rpm', 'linux-x64-pacman'])
    expect(pick.recommended.map(entry => entry.filename))
      .toEqual(['Nexgile-Code-x64.AppImage', 'Nexgile-Code-x64.deb', 'Nexgile-Code-x64.rpm', 'Nexgile-Code-x64.pacman'])
  })

  it('Linux with aarch64 in the user agent gets the arm64 packages', () => {
    const pick = pickInstallers({ userAgent: UA.linuxArm }, fullManifest())
    expect(pick.detected).toEqual({ os: 'linux', arch: 'arm64' })
    expect(keys(pick.recommended)).toEqual(['linux-arm64', 'linux-arm64-deb', 'linux-arm64-rpm', 'linux-arm64-pacman'])
  })

  it('an unknown system gets the full list with nothing preselected', () => {
    for (const userAgent of [UA.android, UA.iphone, UA.chromeos, UA.freebsd, '']) {
      const pick = pickInstallers({ userAgent, platform: userAgent === UA.chromeos ? 'Linux x86_64' : undefined }, fullManifest())
      expect({ userAgent, detected: pick.detected, recommended: pick.recommended.length, message: pick.message })
        .toEqual({ userAgent, detected: null, recommended: 0, message: 'unknown' })
      expect(pick.all).toHaveLength(12)
    }
    expect(pickInstallers({ platform: 'Android', mobile: true, userAgent: UA.android }, fullManifest()).detected).toBeNull()
  })

  it('a manifest without the file for this system gives the full list and a message', () => {
    const manifest = fullManifest()
    const binaries = manifest.binaries as Record<string, unknown>
    delete binaries['win32-arm64']
    const pick = pickInstallers({ platform: 'Windows', architecture: 'arm', bitness: '64', userAgent: UA.windows }, manifest)
    expect(pick.recommended).toEqual([])
    expect(pick.message).toBe('missing')
    expect(PICK_MESSAGES.missing).toContain('full list')
    expect(keys(pick.all)).not.toContain('win32-arm64')
    expect(pick.all).toHaveLength(11)

    // A Linux release only (a dry run with only: linux) for a Mac
    const linuxOnly: ManifestLike = { version: '0.16.0', binaries: Object.fromEntries(Object.entries(fullManifest().binaries as object).filter(([key]) => key.startsWith('linux'))) }
    const mac = pickInstallers({ platform: 'MacIntel', userAgent: UA.mac }, linuxOnly)
    expect(mac.message).toBe('missing')
    expect(mac.macHint).toBe(false)
  })
})

describe('pickInstallers: more systems', () => {
  it('Firefox on Windows (no userAgentData) is x64', () => {
    expect(keys(pickInstallers({ platform: 'Win32', userAgent: UA.windowsFirefox }, fullManifest()).recommended)).toEqual(['win32-x64'])
  })

  it('a Windows browser that hides the processor gets x64, which also runs on Windows on Arm', () => {
    expect(detectSystem({ platform: 'Windows', userAgent: 'Mozilla/5.0 (Windows NT 10.0)' })).toEqual({ os: 'windows', arch: 'x64' })
  })

  it('Chromium on Linux reports its processor through userAgentData', () => {
    expect(detectSystem({ platform: 'Linux', architecture: 'arm', bitness: '64', userAgent: UA.linux })).toEqual({ os: 'linux', arch: 'arm64' })
    expect(detectSystem({ platform: 'Linux', architecture: 'x86', bitness: '64', userAgent: UA.linuxArm })).toEqual({ os: 'linux', arch: 'x64' })
  })

  it('32-bit processors have no build: nothing is preselected and the page says so', () => {
    for (const system of [
      { userAgent: UA.linuxArm32 },
      { platform: 'Linux i686', userAgent: 'Mozilla/5.0 (X11; Linux i686; rv:115.0) Gecko/20100101 Firefox/115.0' },
      { platform: 'Windows', architecture: 'x86', bitness: '32', userAgent: 'Mozilla/5.0 (Windows NT 10.0)' },
    ]) {
      const pick = pickInstallers(system, fullManifest())
      expect({ system, recommended: pick.recommended.length, message: pick.message }).toEqual({ system, recommended: 0, message: 'unsupported' })
    }
  })

  it('Linux without a processor in the user agent gets the x64 packages', () => {
    expect(keys(pickInstallers({ platform: 'Linux', userAgent: 'Mozilla/5.0 (X11; Linux)' }, fullManifest()).recommended)[0]).toBe('linux-x64')
  })
})

describe('manifest entries the page may link', () => {
  it('lists every key of a release in the page order: macOS, Windows, Linux x64, Linux arm64', () => {
    expect(keys(installerEntries(fullManifest()).entries)).toEqual([
      'darwin-arm64', 'darwin-x64',
      'win32-x64', 'win32-arm64',
      'linux-x64', 'linux-x64-deb', 'linux-x64-rpm', 'linux-x64-pacman',
      'linux-arm64', 'linux-arm64-deb', 'linux-arm64-rpm', 'linux-arm64-pacman',
    ])
  })

  it('skips a file name with markup or a path, and never uses the url field', () => {
    const manifest = fullManifest()
    const binaries = manifest.binaries as Record<string, Record<string, unknown>>
    binaries['win32-x64']!.filename = '<img src=x onerror=alert(1)>.exe'
    binaries['linux-x64-deb']!.filename = '../../evil.deb'
    binaries['linux-x64-rpm']!.filename = '..'
    binaries['darwin-x64']!.filename = 'Nexgile Code.dmg'
    binaries['linux-arm64-pacman'] = 'not an object' as never
    binaries['darwin-arm64']!.url = 'https://evil.example/Nexgile-Code-arm64.dmg'
    const { entries, skipped } = installerEntries(manifest)
    expect(skipped).toEqual(['darwin-x64', 'linux-arm64-pacman', 'linux-x64-deb', 'linux-x64-rpm', 'win32-x64'])
    expect(entries.map(entry => entry.filename).every(isSafeFileName)).toBe(true)
    expect(JSON.stringify(entries)).not.toContain('evil')
    // The Windows visitor whose file was skipped gets the full list and the message
    expect(pickInstallers({ platform: 'Win32', userAgent: UA.windows }, manifest).message).toBe('missing')
  })

  it('drops a size or checksum that is not one, and keeps the file', () => {
    const manifest: ManifestLike = { binaries: { 'linux-x64': { filename: 'Nexgile-Code-x64.AppImage', size: -1, sha256: '<b>' }, 'linux-x64-deb': { filename: 'Nexgile-Code-x64.deb', size: 1.5, sha256: 'A'.repeat(64) } } }
    const [appImage, deb] = installerEntries(manifest).entries
    expect(appImage).toMatchObject({ key: 'linux-x64', size: undefined, sha256: undefined })
    expect(deb).toMatchObject({ key: 'linux-x64-deb', size: undefined, sha256: 'a'.repeat(64) })
  })

  it('lists a key the page does not know under its file name, after the known ones', () => {
    const manifest: ManifestLike = { binaries: { 'linux-x64-snap': { filename: 'Nexgile-Code-x64.snap', size: 10 }, 'linux-x64': { filename: 'Nexgile-Code-x64.AppImage' } } }
    const { entries } = installerEntries(manifest)
    expect(keys(entries)).toEqual(['linux-x64', 'linux-x64-snap'])
    expect(entries[1]).toMatchObject({ label: 'Nexgile-Code-x64.snap', format: 'snap', size: 10 })
    expect(entries[1]!.os).toBeUndefined()
  })

  it('treats a missing, empty or malformed manifest as an empty list', () => {
    for (const manifest of [null, undefined, {}, { binaries: null }, { binaries: [] }, { binaries: 'x' }]) {
      expect(installerEntries(manifest as ManifestLike)).toEqual({ entries: [], skipped: [] })
      expect(pickInstallers({ userAgent: UA.linux }, manifest as ManifestLike).message).toBe('missing')
    }
  })

  it('links only a plain name in a release folder', () => {
    expect(releaseFileHref('latest', 'Nexgile-Code-x64.dmg')).toBe('/releases/latest/Nexgile-Code-x64.dmg')
    expect(releaseFileHref('beta', 'SHA256SUMS')).toBe('/releases/beta/SHA256SUMS')
    expect(releaseFileHref('0.16.0-rc.1', 'manifest.json')).toBe('/releases/0.16.0-rc.1/manifest.json')
    expect(() => releaseFileHref('latest', '../x')).toThrow()
    expect(() => releaseFileHref('latest', 'a/b')).toThrow()
    expect(() => releaseFileHref('../..', 'x')).toThrow()
    expect(() => releaseFileHref('//evil.example', 'x')).toThrow()
    expect(isReleaseFolder('0.16')).toBe(false)
    for (const name of ['', '.', '..', 'a b', 'a"b', 'a<b', 'é.dmg', 'x'.repeat(256)]) expect({ name, safe: isSafeFileName(name) }).toEqual({ name, safe: false })
  })
})

describe('the files a release has', () => {
  it('names each required key as electron-builder names the installer', () => {
    const manifest = expectedManifest('0.16.0')
    expect(Object.keys(manifest.binaries as object)).toEqual([...requiredBuildsFor('all'), ...requiredTerminalBuildsFor('all')])
    expect(installerFileName('darwin-arm64')).toBe('Nexgile-Code-arm64.dmg')
    expect(installerFileName('win32-x64')).toBe('Nexgile-Code-x64.exe')
    expect(installerFileName('linux-arm64')).toBe('Nexgile-Code-arm64.AppImage')
    expect(installerFileName('linux-x64-pacman')).toBe('Nexgile-Code-x64.pacman')
    expect(installerFileName('terminal-darwin-arm64')).toBe('nexgile-darwin-arm64.tar.gz')
    expect(installerFileName('terminal-win32-x64')).toBe('nexgile-win32-x64.zip')
    expect(() => installerFileName('linux-x64-snap')).toThrow()
    expect(() => installerFileName('terminal-linux-ia32')).toThrow()
  })

  it('lists the program for the terminal after the app of every system, and offers it to nobody first', () => {
    const manifest = expectedManifest('0.16.0')
    ;(manifest.binaries as Record<string, unknown>)['freebsd-x64'] = { filename: 'Nexgile-Code-x64.pkg' }
    for (const userAgent of Object.values(UA)) {
      const { all, recommended } = pickInstallers({ userAgent }, manifest)
      expect(recommended.filter(entry => entry.group === 'terminal')).toEqual([])
      expect(all.slice(-7).map(entry => entry.label)).toEqual([
        'macOS, Apple silicon (.tar.gz)', 'macOS, Intel (.tar.gz)', 'Windows x64 (.zip)', 'Windows on Arm (.zip)', 'Linux x64 (.tar.gz)', 'Linux arm64 (.tar.gz)', 'Nexgile-Code-x64.pkg',
      ])
      expect([...new Set(all.map(entry => groupName(entry.group)))].slice(-2)).toEqual(['The program for the terminal', 'Other files'])
    }
  })

  it('formats sizes', () => {
    expect(formatSize(391_234_567)).toBe('391 MB')
    expect(formatSize(1_234_567_890)).toBe('1.2 GB')
    expect(formatSize(840_000)).toBe('840 KB')
    expect(formatSize(12)).toBe('12 bytes')
  })
})

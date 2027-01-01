/**
 * Prepares what Homebrew, winget and npm want to know about a release, from its manifest.json. It publishes nothing: docs/release.md, "The program for
 * the terminal in package managers", says where the owner hands each of them in.
 *
 *   bun apps/terminal/scripts/package-managers.ts <manifest.json> <folder>
 *
 *     <folder>/homebrew/Casks/nexgile.rb                                 for a tap: macOS and Linux
 *     <folder>/winget/manifests/n/Nexgile/Terminal/<version>/*.yaml      for the list of winget: Windows
 *     <folder>/npm/                                                      a package that fetches the program at its first start: every system
 */
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { getNexgileSiteUrl } from '@nexgile/shared/nexgile-services'
import { SEMVER } from '../../../scripts/release/feed.ts'
import { archiveName, isSystem, manifestKey, SYSTEMS, type System } from './systems.ts'
import type { PackageFiles } from '../src/npm/launcher.ts'

const ROOT = resolve(import.meta.dir, '..', '..', '..')
const PUBLISHER = 'Nexgile'
const IDENTIFIER = `${PUBLISHER}.Terminal`
const TITLE = 'Nexgile Code for the terminal'
const SUMMARY = 'Coding agent for the terminal and for scripts'
const SCHEMA = '1.12.0'

export interface TerminalRelease { version: string; sha256: Record<System, string> }

/** The six archives of a release. Anything that is not as it should be ends it: these words go into files that others run. */
export function releaseOf(manifest: unknown): TerminalRelease {
  const { version, binaries } = (manifest ?? {}) as { version?: unknown; binaries?: Record<string, { sha256?: unknown; filename?: unknown } | undefined> }
  if (typeof version !== 'string' || !SEMVER.test(version)) throw new Error('The manifest names no version.')
  const sha256 = {} as Record<System, string>
  for (const system of Object.keys(SYSTEMS).filter(isSystem)) {
    const file = binaries?.[manifestKey(system)]
    if (file?.filename !== archiveName(system) || typeof file.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(file.sha256)) throw new Error(`The release ${version} has no program for the terminal on ${system}.`)
    sha256[system] = file.sha256
  }
  return { version, sha256 }
}

export function cask({ version, sha256 }: TerminalRelease, site = getNexgileSiteUrl()): string {
  return `cask "nexgile" do
  arch arm: "arm64", intel: "x64"
  os macos: "darwin", linux: "linux"

  version "${version}"
  sha256 arm:          "${sha256['darwin-arm64']}",
         intel:        "${sha256['darwin-x64']}",
         arm64_linux:  "${sha256['linux-arm64']}",
         x86_64_linux: "${sha256['linux-x64']}"

  url "${site}/releases/#{version}/nexgile-#{os}-#{arch}.tar.gz"
  name "${TITLE}"
  desc "${SUMMARY}"
  homepage "${site}/"

  livecheck do
    url "${site}/releases/latest/manifest.json"
    strategy :json do |json|
      json["version"]
    end
  end

  binary "nexgile/bin/nexgile"

  caveats <<~EOS
    Chats, keys and settings are in ~/.nexgile-opencode, together with those of
    the desktop app. They stay there when you uninstall this program.
  EOS
end
`
}

/** By file name. The words of these files are fixed, and versions and checksums were checked, so nothing in them needs an escape. */
export function wingetFiles({ version, sha256 }: TerminalRelease, site = getNexgileSiteUrl()): Record<string, string> {
  const head = (type: string) => `# yaml-language-server: $schema=https://aka.ms/winget-manifest.${type}.${SCHEMA}.schema.json\n\nPackageIdentifier: ${IDENTIFIER}\nPackageVersion: ${version}\n`
  const foot = (type: string) => `ManifestType: ${type}\nManifestVersion: ${SCHEMA}\n`
  const installer = (system: System) => `- Architecture: ${SYSTEMS[system].arch}\n  InstallerUrl: ${site}/releases/${version}/${archiveName(system)}\n  InstallerSha256: ${sha256[system].toUpperCase()}\n`
  return {
    [`${IDENTIFIER}.yaml`]: `${head('version')}DefaultLocale: en-US\n${foot('version')}`,
    [`${IDENTIFIER}.installer.yaml`]: `${head('installer')}MinimumOSVersion: 10.0.17763.0
InstallerType: zip
NestedInstallerType: portable
NestedInstallerFiles:
- RelativeFilePath: nexgile\\bin\\nexgile.exe
  PortableCommandAlias: nexgile
Commands:
- nexgile
Installers:
${installer('win32-x64')}${installer('win32-arm64')}${foot('installer')}`,
    [`${IDENTIFIER}.locale.en-US.yaml`]: `${head('defaultLocale')}PackageLocale: en-US
Publisher: ${PUBLISHER}
PublisherUrl: ${site}/
PublisherSupportUrl: ${site}/docs/get-help/
PrivacyUrl: ${site}/privacy/
PackageName: ${TITLE}
PackageUrl: ${site}/download/
License: Apache-2.0
Copyright: Copyright (c) 2026 Nexgile
ShortDescription: ${SUMMARY}
Description: |-
  nexgile works on the files of a folder with an AI model that you choose: as a chat in the terminal, and with "nexgile -p" in scripts.
  On a computer with the desktop app it uses the same chats, keys and settings.
Moniker: nexgile
Tags:
- agent
- cli
- coding
- terminal
${foot('defaultLocale')}`,
  }
}

const NPM_README = (site: string) => `# nexgile

${SUMMARY}: a chat in the terminal, and \`nexgile -p "task"\` for scripts.

\`\`\`sh
npm install -g @nexgile/terminal
nexgile
\`\`\`

This package is small. The program itself has about 350 MB, and the first start fetches it from ${site} into the folder of your user, checked against
the checksum in this package. \`nexgile update\` then keeps it new, or takes you back to an earlier version.

It runs on macOS, Windows and Linux with glibc, on x64 and arm64. More: ${site}/docs/
`

export async function npmPackage({ version, sha256 }: TerminalRelease, to: string, site = getNexgileSiteUrl()): Promise<void> {
  mkdirSync(join(to, 'bin'), { recursive: true })
  const files: PackageFiles = { version, sha256 }
  writeFileSync(join(to, 'files.json'), `${JSON.stringify(files, null, 2)}\n`)
  for (const name of ['install-terminal.sh', 'install-terminal.ps1']) copyFileSync(join(ROOT, 'scripts', name), join(to, name))
  copyFileSync(join(ROOT, 'LICENSE'), join(to, 'LICENSE'))
  writeFileSync(join(to, 'README.md'), NPM_README(site))
  writeFileSync(join(to, 'package.json'), `${JSON.stringify({
    name: '@nexgile/terminal',
    version,
    description: SUMMARY,
    license: 'Apache-2.0',
    homepage: `${site}/`,
    type: 'module',
    bin: { nexgile: 'bin/nexgile.js' },
    files: ['bin', 'files.json', 'install-terminal.sh', 'install-terminal.ps1'],
    engines: { node: '>=18' },
    os: ['darwin', 'linux', 'win32'],
    cpu: ['x64', 'arm64'],
    // A version for trying out never becomes what \`npm install\` takes by itself
    publishConfig: { access: 'public', ...(version.includes('-') ? { tag: 'next' } : {}) },
  }, null, 2)}\n`)
  const made = await Bun.build({ entrypoints: [join(import.meta.dir, '..', 'src', 'npm', 'bin.ts')], target: 'node', format: 'esm', banner: '#!/usr/bin/env node' })
  if (!made.success) throw new AggregateError(made.logs, 'The start file of the npm package could not be built')
  writeFileSync(join(to, 'bin', 'nexgile.js'), await made.outputs[0]!.text(), { mode: 0o755 })
}

export async function writePackages(manifest: unknown, to: string): Promise<TerminalRelease> {
  const release = releaseOf(manifest)
  rmSync(to, { recursive: true, force: true })
  // A tap has one version of a program, the one for everybody
  if (!release.version.includes('-')) {
    mkdirSync(join(to, 'homebrew', 'Casks'), { recursive: true })
    writeFileSync(join(to, 'homebrew', 'Casks', 'nexgile.rb'), cask(release))
  }
  const winget = join(to, 'winget', 'manifests', PUBLISHER[0]!.toLowerCase(), ...IDENTIFIER.split('.'), release.version)
  mkdirSync(winget, { recursive: true })
  for (const [name, text] of Object.entries(wingetFiles(release))) writeFileSync(join(winget, name), text)
  await npmPackage(release, join(to, 'npm'))
  return release
}

if (import.meta.main) {
  const [manifest, to] = process.argv.slice(2)
  if (!manifest || !to) {
    console.error('usage: bun apps/terminal/scripts/package-managers.ts <manifest.json> <folder>')
    process.exit(2)
  }
  const { version } = await writePackages(JSON.parse(readFileSync(manifest, 'utf8')), resolve(to))
  console.log(`Homebrew${version.includes('-') ? ' (not for a version for trying out)' : ''}, winget and npm: ${version} in ${to}`)
}

/** The systems that the program is built for, and how its files are called (docs/terminal/README.md, "The files of a release"). */
export const SYSTEMS = {
  'darwin-arm64': { platform: 'darwin', arch: 'arm64', bun: 'bun-darwin-arm64' },
  'darwin-x64': { platform: 'darwin', arch: 'x64', bun: 'bun-darwin-x64' },
  'win32-x64': { platform: 'win32', arch: 'x64', bun: 'bun-windows-x64-baseline' },
  'win32-arm64': { platform: 'win32', arch: 'arm64', bun: 'bun-windows-arm64' },
  'linux-x64': { platform: 'linux', arch: 'x64', bun: 'bun-linux-x64-baseline' },
  'linux-arm64': { platform: 'linux', arch: 'arm64', bun: 'bun-linux-arm64' },
} as const

export type System = keyof typeof SYSTEMS

export const isSystem = (name: string): name is System => Object.hasOwn(SYSTEMS, name)

/** One file for each system. The version stands inside and not in the name, so that a link to the newest one stays the same. */
export const archiveName = (system: System): string => `nexgile-${system}.${SYSTEMS[system].platform === 'win32' ? 'zip' : 'tar.gz'}`

export const programName = (system: System): string => (SYSTEMS[system].platform === 'win32' ? 'nexgile.exe' : 'nexgile')

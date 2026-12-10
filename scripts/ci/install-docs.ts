/**
 * The commands of the install guide (packages/agent-resources/resources/docs/installing.md), read from the guide
 * itself, for its scripted walk on clean GitHub runners (DSK-09 #377, apps/electron/e2e/install-docs.e2e.ts): the walk
 * runs the lines a person would copy, so a changed command is the command the walk runs, and a command the walk needs
 * that the guide no longer has stops it with the section's name.
 *
 * - `docBlocks(markdown)`: every fenced code block with the headings it sits under and its language.
 * - `installDocsPlan(markdown, { platform, arch, origin })`: the walk's commands for one computer: the install script's
 *   one-liner, checking a download, the OS's install and uninstall lines, the AppImage's, and removing the data. The
 *   guide's `https://code.nexgile.com` becomes `origin` (the dry run's folder served on 127.0.0.1) and its `x64` file
 *   names become `arch`'s.
 * - `installDocsWanted(env)`: whether the walk may run here. It installs into the computer's own folders and deletes the
 *   app's data folders, so only on a GitHub runner that names it (test.yml's e2e-files input, `E2E_FILES`) or with
 *   `NEXGILE_E2E_INSTALL_DOCS=1`.
 */

export interface DocBlock {
  /** The headings the block sits under, outermost first (`['Installing Nexgile Code', 'Uninstall', 'Windows']`). */
  headings: string[]
  /** The fence's language (`bash`, `powershell`), or '' */
  lang: string
  lines: string[]
}

export const GUIDE_ORIGIN = 'https://code.nexgile.com'

export class InstallDocsError extends Error {}

/** Every fenced code block of `markdown`, with its headings and language. */
export function docBlocks(markdown: string): DocBlock[] {
  const blocks: DocBlock[] = []
  const headings: string[] = []
  let open: DocBlock | null = null
  for (const line of markdown.split(/\r?\n/)) {
    const fence = /^```\s*([\w-]*)\s*$/.exec(line)
    if (fence) {
      if (open) {
        blocks.push(open)
        open = null
      } else open = { headings: [...headings], lang: fence[1] ?? '', lines: [] }
      continue
    }
    if (open) {
      open.lines.push(line)
      continue
    }
    const heading = /^(#{1,6})\s+(.+?)\s*$/.exec(line)
    if (heading) {
      const level = heading[1]!.length
      headings.length = Math.min(headings.length, level - 1)
      while (headings.length < level - 1) headings.push('')
      headings.push(heading[2]!)
    }
  }
  if (open) throw new InstallDocsError(`a code block under "${open.headings.filter(Boolean).join(' > ')}" is not closed`)
  return blocks
}

/** A line without its trailing comment (`  # …`, outside quotes) and its trailing spaces. */
export function withoutComment(line: string): string {
  let quote: string | null = null
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!
    if (quote) {
      if (c === quote) quote = null
    } else if (c === '"' || c === "'") quote = c
    else if (c === '#' && i > 0 && /\s/.test(line[i - 1]!)) return line.slice(0, i).trimEnd()
  }
  return line.trimEnd()
}

/** The trailing comment of a line (`# on macOS: …` gives `on macOS: …`), or ''. */
export function commentOf(line: string): string {
  const code = withoutComment(line)
  return line.slice(code.length).trim().replace(/^#\s*/, '')
}

/**
 * The line of a block under the heading `section` (the block's innermost heading, or `section > sub`) and language
 * `lang` that matches `pattern`, without its comment. Throws, naming the section and the pattern, when there is none.
 */
export function docLine(blocks: DocBlock[], section: string, lang: string, pattern: RegExp): string {
  const path = section.split(' > ')
  const under = blocks.filter((b) => b.lang === lang && path.every((h, i) => b.headings.filter(Boolean).slice(-path.length)[i] === h))
  for (const block of under) {
    const line = block.lines.find((l) => pattern.test(l))
    if (line !== undefined) return line.trim()
  }
  throw new InstallDocsError(`installing.md has no ${lang} line matching ${pattern} under "${section}"`)
}

export type InstallPlatform = 'darwin' | 'win32' | 'linux'
export type InstallArch = 'x64' | 'arm64'

export interface InstallDocsPlan {
  /** Download: the install script's one-liner (bash on macOS and Linux, PowerShell on Windows). */
  installScript: { shell: 'bash' | 'powershell'; command: string }
  /** Checking a download, run in the folder with the download: `gpg --import`, `gpg --verify`, then the checksum line. */
  checkDownload: string[]
  /** Windows: the PowerShell line that prints a download's SHA-256. */
  windowsHash: string | null
  /** The OS section's install commands (Windows: per user, then all users; Linux: the .deb); none on macOS (the DMG). */
  install: string[]
  /** Linux: making the AppImage executable and running it. */
  appImage: string[]
  /** The OS's uninstall commands, in the order of `install` (none on macOS: the app goes to the Trash). */
  uninstall: string[]
  /** Remove your data: the OS's command. */
  removeData: { shell: 'bash' | 'powershell'; command: string }
}

/** The guide's `x64` file name for this architecture. */
const forArch = (line: string, arch: InstallArch) => line.replace(/Nexgile-Code-x64\./g, `Nexgile-Code-${arch}.`)
const atOrigin = (line: string, origin: string) => line.split(GUIDE_ORIGIN).join(origin.replace(/\/+$/, ''))

/** The walk's commands for one computer, read from the guide. */
export function installDocsPlan(markdown: string, options: { platform: InstallPlatform; arch: InstallArch; origin: string }): InstallDocsPlan {
  const { platform, arch, origin } = options
  const blocks = docBlocks(markdown)
  const line = (section: string, lang: string, pattern: RegExp) => forArch(atOrigin(withoutComment(docLine(blocks, section, lang, pattern)), origin), arch)

  const installScript = platform === 'win32'
    ? { shell: 'powershell' as const, command: line('Download', 'powershell', /install-app\.ps1/) }
    : { shell: 'bash' as const, command: line('Download', 'bash', /install-app\.sh/) }

  // The checksum line: sha256sum, or on macOS the command its comment names
  const sumLine = docLine(blocks, 'Checking a download', 'bash', /--check/)
  let sum = withoutComment(sumLine)
  if (platform === 'darwin') {
    const mac = /on macOS:\s*(.+)$/.exec(commentOf(sumLine))?.[1]?.trim()
    if (!mac) throw new InstallDocsError('installing.md "Checking a download" names no macOS checksum command')
    sum = mac
  }
  const checkDownload = [
    line('Checking a download', 'bash', /^gpg --import/),
    line('Checking a download', 'bash', /^gpg --verify/),
    sum,
  ]
  const windowsHash = platform === 'win32' ? line('Checking a download', 'powershell', /Get-FileHash/) : null

  let install: string[] = []
  let uninstall: string[] = []
  let appImage: string[] = []
  if (platform === 'win32') {
    install = [line('Windows', 'powershell', /\/currentuser/), line('Windows', 'powershell', /\/allusers/)]
    uninstall = [line('Uninstall > Windows', 'powershell', /LOCALAPPDATA/), line('Uninstall > Windows', 'powershell', /Program Files/)]
  } else if (platform === 'linux') {
    install = [line('Linux', 'bash', /apt install/)]
    appImage = [line('Linux', 'bash', /^chmod \+x .*\.AppImage/), line('Linux', 'bash', /^\.\/.*\.AppImage/)]
    uninstall = [line('Uninstall > Linux', 'bash', /apt remove/)]
  }

  const removeData = platform === 'win32'
    ? { shell: 'powershell' as const, command: line('Remove your data', 'powershell', /^Remove-Item/) }
    : { shell: 'bash' as const, command: dataLine(blocks, platform === 'darwin' ? 'macOS' : 'Linux') }
  return { installScript, checkDownload, windowsHash, install, appImage, uninstall, removeData }
}

/** The `rm -rf` line under the `# <os>` comment of the Remove your data block. */
function dataLine(blocks: DocBlock[], os: string): string {
  for (const block of blocks.filter((b) => b.lang === 'bash' && b.headings.filter(Boolean).at(-1) === 'Remove your data')) {
    const at = block.lines.findIndex((l) => l.trim() === `# ${os}`)
    const next = at >= 0 ? block.lines[at + 1]?.trim() : undefined
    if (next?.startsWith('rm -rf ')) return next
  }
  throw new InstallDocsError(`installing.md "Remove your data" has no rm -rf line under "# ${os}"`)
}

/**
 * The folders "Remove your data" deletes, from its command: `~` and `$HOME` become `home`, `$env:X` the environment's
 * X; quoted paths keep their spaces.
 */
export function dataFolders(command: string, home: string, env: Record<string, string | undefined> = {}): string[] {
  const words: Array<{ text: string; quoted: boolean }> = []
  const re = /"([^"]*)"|'([^']*)'|([^\s,]+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(command))) words.push({ text: m[1] ?? m[2] ?? m[3]!, quoted: m[3] === undefined })
  // PowerShell: the quoted paths (the rest are Remove-Item's switches); bash: what follows `rm -rf`
  const paths = command.startsWith('Remove-Item') ? words.filter((w) => w.quoted).map((w) => w.text) : words.slice(2).map((w) => w.text)
  return paths.map((p) => p
    .replace(/^~(?=\/|$)/, home)
    .replace(/\$HOME(?=\/|$)/, home)
    .replace(/\$env:(\w+)/g, (_, name: string) => {
      const value = env[name]
      if (value === undefined) throw new InstallDocsError(`"Remove your data" uses $env:${name}, which is not set`)
      return value
    }))
}

/** Whether the walk may run here (see the header). */
export function installDocsWanted(env: Record<string, string | undefined>): boolean {
  if (env.NEXGILE_E2E_INSTALL_DOCS === '1') return true
  const named = (env.E2E_FILES ?? '').split(/\s+/).some((f) => /(^|[\\/])install-docs\.e2e\.ts$/.test(f))
  return named && env.GITHUB_ACTIONS === 'true'
}

/**
 * The folders of `HOME` a workspace's commands may write, so that a project can be built.
 *
 * A command's sandbox shows `HOME` read-only: a file there can be read later by a program of the runner, outside the
 * sandbox (`~/.bunfig.toml`, `~/.config`, a shell's start file). That also stopped every package manager and every
 * installer of a language, which keep their downloads in a folder of their own there, and only `~/.cache` existed. The
 * runner makes these folders at start and every sandbox binds them. None of them is on the runner's own PATH or read by
 * its programs; `commands.sh` of the image adds their `bin` folders to a command's PATH, last.
 */
import { existsSync, lstatSync, mkdirSync, readdirSync, readlinkSync, rmSync, symlinkSync, unlinkSync } from 'node:fs'
import { posix } from 'node:path'
import { putFile } from './real-folder.ts'

/** `infra/runner/etc/commands.sh` in the image; a runner outside it has none. */
export const COMMANDS_BASH_ENV = '/opt/nexgile/etc/commands.sh'

export const TOOL_FOLDERS: readonly string[] = Object.freeze([
  // Programs a person or the agent installs for themselves, and what they keep: `~/.local/bin`, `~/.local/share`, a JDK in
  // `~/.local/jdk`. The runner's own Python does not import from `~/.local/lib` (PYTHONNOUSERSITE in the image, which
  // `commands.sh` takes away again for commands).
  '.local',
  // Node.js, Bun and Deno
  '.npm', '.bun', '.yarn', '.deno', '.nvm', '.volta',
  // Java, Kotlin and Scala
  '.gradle', '.m2', '.sdkman', '.konan', '.ivy2', '.sbt', '.android', '.java',
  // Go, Rust, .NET
  'go', '.cargo', '.rustup', '.dotnet', '.nuget', '.templateengine', '.aspnet',
  // PHP, Ruby, Python, Elixir, Dart
  '.composer', '.gem', '.bundle', '.rbenv', '.pyenv', '.hex', '.mix', '.pub-cache',
  // Package managers for any program
  '.conda', '.mamba', '.pixi',
])

/**
 * Where Go keeps the files of a running build and `go test` the programs it links (GOTMPDIR, set by `commands.sh`). They
 * would go to /tmp, which holds 1 GB and is the workspace's memory: the tests of one package of a large project need more,
 * and end with "no space left on device".
 */
export const GO_TEMP_FOLDER = '.cache/go-tmp'

/**
 * Where `aws` puts the keys that it got for a role before it uses them (`~/.aws/cli/cache`, which nothing can change), so with the workspace's own sign-in it
 * failed. A command never sees this folder: `sensitivePaths` of the sandbox lays an empty one in its place for each command, but only where there is one.
 */
export const HIDDEN_TOOL_FOLDERS: readonly string[] = Object.freeze(['.aws'])

export function toolFolders(homeDir: string): string[] {
  return TOOL_FOLDERS.map(folder => posix.join(homeDir, folder))
}

/**
 * Makes the folders that are missing. One that cannot be made (a file has its name) is left out by the sandbox. What a
 * build that was cut off left in Go's temporary folder goes: Go removes only what a build that ended has made.
 */
export function makeToolFolders(homeDir: string, onError: FolderError = () => {}): void {
  const goTemp = posix.join(homeDir, GO_TEMP_FOLDER)
  for (const folder of [...toolFolders(homeDir), ...HIDDEN_TOOL_FOLDERS.map((name) => posix.join(homeDir, name)), goTemp]) {
    try {
      if (folder === goTemp) rmSync(folder, { recursive: true, force: true })
      mkdirSync(folder, { recursive: true, mode: 0o700 })
    } catch (error) {
      onError(folder, error)
    }
  }
}

/** What the shells of macOS read after the system's own file, when they start as login shells. */
const LOGIN_FILES = ['.zprofile', '.bash_profile'] as const

/**
 * MCH-11: on a company's own Mac a login shell does not keep the PATH that it gets. `/etc/zprofile` and `/etc/profile` run `path_helper`, which puts the folders of the system
 * and of everything that is installed there before all others. A terminal is a login shell, and the Claude program takes the PATH of its commands from one: so `gh` was that of
 * the Mac, where nobody is signed in, in place of ours. These files of the workspace's home folder, which no command can write, put what stands before the system's folders in
 * `path` there again.
 */
export function makeLoginFiles(homeDir: string, path: string, onError: FolderError = () => {}): void {
  const folders = path.split(':')
  const first = folders.slice(0, folders.indexOf('/usr/bin') === -1 ? undefined : folders.indexOf('/usr/bin')).filter(Boolean)
  if (first.length === 0) return
  const text = `# Nexgile writes this file at each start: the programs of this workspace come before those of the Mac.\nexport PATH='${first.join(':').replaceAll("'", "'\\''")}':"$PATH"\n`
  for (const name of LOGIN_FILES) {
    try {
      putFile(homeDir, name, text)
    } catch (error) {
      onError(posix.join(homeDir, name), error)
    }
  }
}

/** Where Playwright keeps the browsers it installs when nothing names another folder: the one a workspace's commands use. */
export function browsersFolder(homeDir: string): string {
  return posix.join(homeDir, '.cache', 'ms-playwright')
}

/**
 * Links the image's browsers (`/opt/ms-playwright/chromium-1243`) into {@link browsersFolder}. The image's folder is
 * read-only, so `npx playwright install` failed there for every project whose Playwright is not the image's version; and
 * a project of the same version need not download what the image has.
 */
export function linkImageBrowsers(homeDir: string, imageFolder: string, onError?: FolderError): void {
  linkImageFolders(browsersFolder(homeDir), imageFolder, /^[a-z_]+-\d+$/, onError)
}

/** Where uv keeps the Pythons it installs when nothing names another folder: the one a workspace's commands use. */
export function pythonsFolder(homeDir: string): string {
  return posix.join(homeDir, '.local', 'share', 'uv', 'python')
}

/**
 * Links the image's Python (`/opt/uv/python/cpython-3.12-linux-x86_64-gnu`) into {@link pythonsFolder}. The image's
 * folder is read-only, so `uv python install` and `uv run` failed there for every project that needs another version.
 */
export function linkImagePythons(homeDir: string, imageFolder: string, onError?: FolderError): void {
  linkImageFolders(pythonsFolder(homeDir), imageFolder, /^cpython-\d/, onError)
}

/** The headers of the image's Node.js in the form of node-gyp's own cache, one folder for each version (Dockerfile.runner). */
export const NODE_HEADERS = '/opt/nexgile/node-gyp'

/**
 * Links the headers of the image's Node.js into node-gyp's cache, where every version of node-gyp looks before it
 * downloads them from nodejs.org, which a workspace does not reach. The setting that names a folder instead
 * (`npm_config_nodedir`) made npm 11 warn at every command, and gave a project with another Node.js the wrong headers.
 */
export function linkNodeHeaders(homeDir: string, imageFolder: string = NODE_HEADERS, onError?: FolderError): void {
  linkImageFolders(posix.join(homeDir, '.cache', 'node-gyp'), imageFolder, /^\d+\.\d+\.\d+$/, onError)
}

export type FolderError = (folder: string, error: unknown) => void

/**
 * Links the image's folders with such a name into `folder`, beside what a project put there itself. Links of an earlier
 * image that lead nowhere go.
 *
 * Commands write in this folder, so nothing in it is ever run by the runner, and only links are made and removed.
 */
function linkImageFolders(folder: string, imageFolder: string, names: RegExp, onError: FolderError = () => {}): void {
  try {
    if (!existsSync(imageFolder)) return
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    // A command may have put a link to somewhere else in its place
    if (!lstatSync(folder).isDirectory()) return
    for (const name of readdirSync(folder)) {
      const path = posix.join(folder, name)
      if (lstatSync(path).isSymbolicLink() && readlinkSync(path).startsWith(`${imageFolder}/`) && !existsSync(path)) unlinkSync(path)
    }
    const present = new Set(readdirSync(folder))
    for (const name of readdirSync(imageFolder)) {
      if (names.test(name) && !present.has(name)) symlinkSync(posix.join(imageFolder, name), posix.join(folder, name))
    }
  } catch (error) {
    onError(folder, error)
  }
}

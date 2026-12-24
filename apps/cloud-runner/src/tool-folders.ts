/**
 * The folders of `HOME` a workspace's commands may write, so that a project can be built.
 *
 * A command's sandbox shows `HOME` read-only: a file there can be read later by a program of the runner, outside the
 * sandbox (`~/.bunfig.toml`, `~/.config`, a shell's start file). That also stopped every package manager and every
 * installer of a language, which keep their downloads in a folder of their own there, and only `~/.cache` existed. The
 * runner makes these folders at start and every sandbox binds them. None of them is on the runner's own PATH or read by
 * its programs; `commands.sh` of the image adds their `bin` folders to a command's PATH, last.
 */
import { mkdirSync } from 'node:fs'
import { posix } from 'node:path'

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

export function toolFolders(homeDir: string): string[] {
  return TOOL_FOLDERS.map(folder => posix.join(homeDir, folder))
}

/** Makes the folders that are missing. One that cannot be made (a file has its name) is left out by the sandbox. */
export function makeToolFolders(homeDir: string, onError: (folder: string, error: unknown) => void = () => {}): void {
  for (const folder of toolFolders(homeDir)) {
    try {
      mkdirSync(folder, { recursive: true, mode: 0o700 })
    } catch (error) {
      onError(folder, error)
    }
  }
}

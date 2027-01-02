/**
 * The folders of a workspace's home folder that its commands may write, so that a project can be built: where languages, tools and package managers
 * keep what they install and download. `apps/cloud-runner/src/tool-folders.ts` makes them at start, and says why the rest of the home folder is read-only.
 */
import { join } from 'node:path';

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
]);

export const installFolders = (homeDir: string): string[] => TOOL_FOLDERS.map(folder => join(homeDir, folder));

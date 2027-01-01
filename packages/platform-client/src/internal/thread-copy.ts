/**
 * What the copy of a workspace's volume carries when a thread gets a machine of its own (MCH-1), as paths below `/data`.
 *
 * A copy carries the code with everything that was installed for it, the caches and programs that commands keep in the
 * home folder, the system folders with the packages that were added to them (MCH-5), and the databases beside the workspace (MCH-6): which were chosen, and what is in them.
 * Their servers stand still while the copy is made, as every program does (`machine:hold`), so their files are those of a server that was killed at that moment, which it opens by its own journal;
 * what is in them of other threads goes at their first start (`side-services/one-service.ts`). Everything else stays behind, because a list of what is allowed cannot forget a file that is added later:
 * the engine's folder (chats, threads and their worktrees, the encrypted credentials, the saved sign-ins and the profiles
 * of the browser, its databases), the terminal's history, the AI programs' own folders, the runner's lease and its folders
 * of derived data, which the thread's machine makes again.
 *
 * Two places use the lists. The Docker provider leaves the rest out while it copies, so it is not in the copy at all
 * (`docker-copy-program.ts`). Fly.io and Kubernetes copy whole disks, so there the thread's runner removes the rest before
 * anything else runs on it (`apps/cloud-runner/src/volume-copy.ts`), and it does the same on a copy that Docker made.
 */

/**
 * The folders of the home folder that commands may write (`apps/cloud-runner/src/tool-folders.ts` `TOOL_FOLDERS`, whose
 * test compares the two), and the caches.
 */
export const THREAD_COPY_HOME_FOLDERS: readonly string[] = Object.freeze([
  '.cache',
  '.local',
  '.npm', '.bun', '.yarn', '.deno', '.nvm', '.volta',
  '.gradle', '.m2', '.sdkman', '.konan', '.ivy2', '.sbt', '.android', '.java',
  'go', '.cargo', '.rustup', '.dotnet', '.nuget', '.templateengine', '.aspnet',
  '.composer', '.gem', '.bundle', '.rbenv', '.pyenv', '.hex', '.mix', '.pub-cache',
  '.conda', '.mamba', '.pixi',
])

/** What is in the databases beside the workspace. A host that copies files leaves it out when it is too much to copy while the workspace stands still: then they are filled as at the beginning. */
export const THREAD_COPY_DATABASES = 'side-services/data'

/** What a copy carries. */
export const THREAD_COPY_KEEPS: readonly string[] = Object.freeze(['workspace', 'system', 'side-services/settings', THREAD_COPY_DATABASES, ...THREAD_COPY_HOME_FOLDERS.map((folder) => `home/${folder}`)])

/**
 * What the disk of an environment built ahead carries besides (MCH-3): the images of Docker that its steps fetched. A
 * thread's machine begins without them: in a workspace, containers and their volumes belong to somebody's work, and the
 * folder holds many gigabytes.
 */
export const ENVIRONMENT_COPY_KEEPS: readonly string[] = Object.freeze([...THREAD_COPY_KEEPS, 'containers'])

/**
 * What stays behind although a folder of `THREAD_COPY_KEEPS` holds it: the runner's derived folders of the workspace root,
 * and the files in which package managers keep a sign-in. A person may have signed in with one in a terminal, for
 * themselves; a thread installs with what the workspace gives it (its secrets, the gateway's rules).
 */
export const THREAD_COPY_LEAVES: readonly string[] = Object.freeze([
  'workspace/.index',
  'workspace/.code-graph',
  'workspace/.releases',
  'workspace/.agent-jobs',
  'system/etc/apt/auth.conf',
  'system/etc/apt/auth.conf.d',
  'home/.cache/go-tmp',
  'home/.cache/claude',
  'home/.cache/claude-cli-nodejs',
  'home/.cache/gh',
  'home/.cache/huggingface/token',
  'home/.cache/huggingface/stored_tokens',
  'home/.local/config/docker/config.json',
  'home/.local/share/keyrings',
  'home/.local/share/containers/auth.json',
  'home/.local/share/claude',
  'home/.local/share/opencode',
  'home/.local/share/uv/credentials',
  'home/.local/share/pnpm/auth.ini',
  'home/.local/share/python_keyring',
  'home/.local/state',
  'home/.bun/.npmrc',
  'home/.yarn/.yarnrc.yml',
  'home/.gradle/gradle.properties',
  'home/.m2/settings.xml',
  'home/.m2/settings-security.xml',
  'home/.ivy2/.credentials',
  'home/.sbt/.credentials',
  'home/.sbt/1.0/credentials.sbt',
  'home/.android/adbkey',
  'home/.android/adbkey.pub',
  'home/.cargo/credentials',
  'home/.cargo/credentials.toml',
  'home/.dotnet/corefx',
  'home/.nuget/NuGet',
  'home/.aspnet/DataProtection-Keys',
  'home/.aspnet/https',
  'home/.composer/auth.json',
  'home/.gem/credentials',
  'home/.bundle/config',
  'home/.hex/hex.config',
  'home/.pub-cache/credentials.json',
  'home/.pub-cache/pub-credentials.json',
  'home/.conda/aau_token',
  'home/.pixi/credentials.json',
])

/** The volume's identity file (`apps/cloud-runner/src/volume.ts`): it still names the workspace, which is how a runner knows a fresh copy. */
export const THREAD_COPY_IDENTITY_FILE = '.nexgile-volume.json'

/**
 * What the environment gave a workspace that began with one built ahead (MCH-3, `apps/cloud-runner/src/environment/marker.ts`):
 * its variables and folders for the PATH, no secret. A thread's commands get them too.
 */
export const THREAD_COPY_ENVIRONMENT_FILE = '.nexgile-environment.json'

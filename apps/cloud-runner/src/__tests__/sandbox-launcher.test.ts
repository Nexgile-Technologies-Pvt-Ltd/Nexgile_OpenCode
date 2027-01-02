/**
 * RUN-16 steps 2 and 3: the runner's command launcher. Every hook, thread setup command and terminal shell runs as
 * `limit-run ... bwrap ... -- <command>`, sees `NEXGILE_SANDBOX=bwrap`, gets no `NEXGILE_RUNNER_*` variable, GitHub
 * token or AI connection credential, gets the workspace's secrets (not for `lsp`), sees none of the runner's files
 * but the Git credential socket, and fails (counted, never run outside) when no sandbox can start.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { getSecretCommandEnv, setExtraCommandEnv } from '@nexgile/shared/agent/extra-env'
import { setRulesOfSessions } from '@nexgile/shared/rule-sets/in-force'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join, posix } from 'node:path'
import { detectSandboxBackend, OTHER_COMMANDS, OWN_SECRETS_ENV, OWN_SECRETS_ROOT_ENV, ownSecretsFolder, ownSecretsGrant, ownSecretsPlace, SANDBOX_DOCKER_ENV, SANDBOX_SERVICES_ENV, SANDBOX_SYSTEM_ENV, SandboxUnavailableError, SESSION_GIT_ENV, SESSION_IDENTITY_ENV, sessionGitName, sessionIdentityFolder, shellOf } from '@nexgile/shared/sandbox'
import { setSessionKeptApart } from '@nexgile/shared/agent/session-callbacks'
import { buildBaseScriptEnv, executeScriptAction } from '@nexgile/shared/automations'
import { createPage, readPageDataSnapshot, writePageData } from '@nexgile/shared/pages'
import { setCommandLauncher, type LaunchRequest } from '@nexgile/shared/sandbox/command-launcher'
import { systemsFiles } from '@nexgile/shared/sandbox/systems'
import { wordsForWindowsBash } from '@nexgile/shared/terminal/windows-bash'
import { commandDevServerRoute, createRunnerPortRouter } from '../dev-server-ports.ts'
import { commandEnv, createSandboxLauncher, hiddenFoldersOnDisk, droppedForCommands, makeHiddenFolders, ownGitSocketOf, ownSecretsDirOf, runnerHiddenPaths, sandboxEnv, sessionGitDirOf, sessionIdentityDirOf, type LaunchOutcome } from '../sandbox-launcher.ts'
import { browsersFolder, COMMANDS_BASH_ENV, GO_TEMP_FOLDER, linkImageBrowsers, linkImagePythons, linkNodeHeaders, makeToolFolders, pythonsFolder, toolFolders } from '../tool-folders.ts'
import { shortFolder } from './helpers/line-in.ts'

const dropped = new Set(['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN'])
const rules = { dropped, workspaceSecrets: () => ({ NPM_TOKEN: 'npm-secret', STRIPE_KEY: 'sk_test_x', ANTHROPIC_API_KEY: 'never-from-secrets', NEXGILE_RUNNER_X: 'never' }) }

describe('commandEnv', () => {
  const env = { PATH: '/usr/bin', HOME: '/data/home', NEXGILE_RUNNER_MODE: 'platform', NEXGILE_RUNNER_DEV_TOKEN_FILE: '/run/nexgile-dev/token', NEXGILE_RUNNERX: 'kept', ANTHROPIC_API_KEY: 'sk-ant-from-postInit', GITHUB_TOKEN: 'ghs_x', NEXGILE_GIT_CREDENTIAL_SOCKET: '/run/nexgile/git-credentials.sock' }

  it('drops every NEXGILE_RUNNER_* variable, GitHub tokens and AI credentials, and adds the workspace secrets', () => {
    for (const purpose of ['hook', 'setup', 'terminal', 'mcp', 'other'] as const) {
      expect(commandEnv(env, purpose, rules)).toEqual({ PATH: '/usr/bin', HOME: '/data/home', NEXGILE_RUNNERX: 'kept', NEXGILE_GIT_CREDENTIAL_SOCKET: '/run/nexgile/git-credentials.sock', NPM_TOKEN: 'npm-secret', STRIPE_KEY: 'sk_test_x' })
    }
  })

  it('a language server never gets the workspace secrets (RUN-04 step 3)', () => {
    // Nor do the scripts of transform_data and script_sandbox, which run in every permission mode
    // and the engine of the workspace's Docker (MCH-5), whose containers get what the person gives them
    for (const purpose of ['lsp', 'script', 'engine'] as const) expect(commandEnv(env, purpose, rules)).toEqual({ PATH: '/usr/bin', HOME: '/data/home', NEXGILE_RUNNERX: 'kept', NEXGILE_GIT_CREDENTIAL_SOCKET: '/run/nexgile/git-credentials.sock' })
  })

  it('lets a program find what `pip install` put into the home folder, which the runner\'s own Python never reads (#1243)', () => {
    const image = { ...env, PYTHONNOUSERSITE: '1' }
    for (const purpose of ['other', 'mcp', 'setup', 'hook', 'terminal'] as const) expect(commandEnv(image, purpose, rules)).not.toHaveProperty('PYTHONNOUSERSITE')
    expect(commandEnv(image, 'script', rules).PYTHONNOUSERSITE).toBe('1')
  })

  it.each([['tokens (MCH-13)', sessionIdentityDirOf, 'cloud'], ['Git access (PRQ-6)', sessionGitDirOf, 'git'], ['own secrets (CTL-8)', ownSecretsDirOf, 'own']] as const)('keeps the %s of the chats where there is room for many, in a folder that no command sees', (_what, dirOf, name) => {
    const folder = dirOf('/run/nexgile/git-credentials.sock')
    expect(folder.startsWith('/run/nexgile/')).toBe(false)
    expect(runnerHiddenPaths({ dataDir: '/data', configDir: '/data/config', homeDir: '/data/home', workspaceRoot: '/data/workspace', gitCredentialSocket: '/run/nexgile/git-credentials.sock' })).toContain(folder)
    // a runner on a developer's machine has it beside the socket, in a folder that is hidden too
    expect(dirOf('/home/dev/.nexgile/git-credentials.sock')).toBe(`/home/dev/.nexgile/${name}`)
  })

  it('names the runner\'s files and puts them in the environment for every session sandbox', () => {
    const paths = { dataDir: '/data', configDir: '/data/config', homeDir: '/data/home', workspaceRoot: '/data/workspace', gitCredentialSocket: '/run/nexgile/git-credentials.sock', tokenFiles: ['/srv/dev-token'] }
    expect(runnerHiddenPaths(paths)).toEqual(['/run/nexgile', '/run/nexgile-bootstrap', '/run/nexgile-dev', '/tmp/nexgile-screen', '/tmp/.nexgile-systems', '/tmp/.nexgile-cloud', '/tmp/.nexgile-git', '/tmp/.nexgile-own', join(tmpdir(), '.nexgile-claude'), '/tmp/.nexgile-docker', '/tmp/.nexgile-phones', '/tmp/.nexgile-services', '/tmp/.nexgile-chats-ports', '/opt/nexgile/git-sandbox', '/data/.nexgile-volume.json', '/data/.lease', '/data/containers', '/data/side-services', '/data/.phones', '/data/.nexgile-editor', '/data/.nexgile-ssh', '/data/home/.claude', '/data/home/.terminal/people', '/data/home/.nexgile', '/srv/dev-token'])
    expect(sandboxEnv(paths)).toEqual({
      NEXGILE_SANDBOX_EXTRA_HIDDEN: `/run/nexgile:/run/nexgile-bootstrap:/run/nexgile-dev:/tmp/nexgile-screen:/tmp/.nexgile-systems:/tmp/.nexgile-cloud:/tmp/.nexgile-git:/tmp/.nexgile-own:${join(tmpdir(), '.nexgile-claude')}:/tmp/.nexgile-docker:/tmp/.nexgile-phones:/tmp/.nexgile-services:/tmp/.nexgile-chats-ports:/opt/nexgile/git-sandbox:/data/.nexgile-volume.json:/data/.lease:/data/containers:/data/side-services:/data/.phones:/data/.nexgile-editor:/data/.nexgile-ssh:/data/home/.claude:/data/home/.terminal/people:/data/home/.nexgile:/srv/dev-token`,
      NEXGILE_SANDBOX_EXTRA_BINDS: '/run/nexgile/git-credentials.sock',
    })
    expect(sandboxEnv({ ...paths, sessionGitDir: '/run/nexgile/git' }).NEXGILE_SANDBOX_SESSION_GIT).toBe('/run/nexgile/git:/run/nexgile/git-credentials.sock')
    expect(sandboxEnv({ ...paths, screenSocketDir: '/tmp/.X11-unix' }).NEXGILE_SANDBOX_SCREEN).toBe('/tmp/.X11-unix')
    expect(sandboxEnv({ ...paths, dockerFolder: '/tmp/.nexgile-docker/shared' }).NEXGILE_SANDBOX_DOCKER).toBe('/tmp/.nexgile-docker/shared')
    expect(sandboxEnv({ ...paths, servicesFolder: '/tmp/.nexgile-services/shared' }).NEXGILE_SANDBOX_SERVICES).toBe('/tmp/.nexgile-services/shared')
    expect(sandboxEnv({ ...paths, chatsPortsFolder: '/tmp/.nexgile-chats-ports' }).NEXGILE_SANDBOX_CHATS_PORTS).toBe('/tmp/.nexgile-chats-ports')
    // Certificates that a machine brings are for the workspace's own system folders, and none from a folder that is hidden
    const certificates = ['/etc/ssl/certs/ca-certificates.crt', '/run/nexgile-bootstrap/rpc-ca.crt']
    expect(sandboxEnv({ ...paths, systemFolder: '/data/system' }, certificates)).toMatchObject({ NEXGILE_SANDBOX_SYSTEM: '/data/system', NEXGILE_SANDBOX_TRUSTED: certificates[0] })
    expect(sandboxEnv(paths, certificates).NEXGILE_SANDBOX_TRUSTED).toBeUndefined()
  })

  it("keeps from commands the runner's own variables, the credentials and where everybody's own secrets are", () => {
    const rules = { dropped: droppedForCommands(['ANTHROPIC_API_KEY', 'GH_TOKEN']), workspaceSecrets: () => ({}) }
    const env = { PATH: '/bin', NEXGILE_RUNNER_MODE: 'dev', ANTHROPIC_API_KEY: 'k', GH_TOKEN: 't', [OWN_SECRETS_ROOT_ENV]: '/tmp/.nexgile-own', NoDefaultCurrentDirectoryInExePath: '1' }
    for (const purpose of ['other', 'mcp', 'setup', 'hook', 'terminal', 'lsp', 'script', 'engine'] as const) expect(commandEnv(env, purpose, rules)).toEqual({ PATH: '/bin' })
  })

  it('lets commands write the tool folders of the home folder, not the home folder, and names the file their bash reads first', () => {
    const paths = { dataDir: '/data', configDir: '/data/config', homeDir: '/data/home', workspaceRoot: '/data/workspace', gitCredentialSocket: '/run/nexgile/git-credentials.sock', toolFolders: toolFolders('/data/home'), bashEnvFile: COMMANDS_BASH_ENV }
    const env = sandboxEnv(paths)
    const binds = env.NEXGILE_SANDBOX_EXTRA_BINDS!.split(':')
    expect(binds).toContain('/run/nexgile/git-credentials.sock')
    for (const folder of ['.npm', '.gradle', '.m2', '.cargo', 'go', '.local']) expect(binds).toContain(`/data/home/${folder}`)
    // What a program of the runner reads outside a sandbox stays out of a command's reach
    for (const kept of ['', '/.config', '/.claude', '/.nexgile', '/.ssh', '/.pi', '/.terminal']) expect(binds).not.toContain(`/data/home${kept}`)
    expect(env.NEXGILE_SANDBOX_BASH_ENV).toBe('/opt/nexgile/etc/commands.sh')
  })

  it('leaves out token files inside a hidden folder, so the folder looks empty in the sandbox (break-out check 17)', () => {
    const paths = { dataDir: '/data', configDir: '/data/config', homeDir: '/data/home', workspaceRoot: '/data/workspace', tokenFiles: ['/run/nexgile-bootstrap/runner-credential', '/run/nexgile-bootstrap/dev-token', '/run/nexgile-dev/token', '/run/nexgile-bootstrapped', '/srv/dev-token'] }
    const hidden = runnerHiddenPaths(paths)
    expect(hidden.filter(path => path.startsWith('/run/nexgile-bootstrap/') || path.startsWith('/run/nexgile-dev/'))).toEqual([])
    expect(hidden).toContain('/run/nexgile-bootstrap')
    expect(hidden).toContain('/run/nexgile-bootstrapped')
    expect(hidden).toContain('/srv/dev-token')
  })
})

describe('makeHiddenFolders', () => {
  it('makes each folder of the runner that commands must not see, keeps what is there, and goes on after one that cannot be made', () => {
    const data = mkdtempSync(join(tmpdir(), 'nx-hidden-folders-'))
    try {
      const paths = { dataDir: data, configDir: join(data, 'config'), homeDir: join(data, 'home'), workspaceRoot: join(data, 'workspace') }
      mkdirSync(join(data, 'side-services'), { mode: 0o700 })
      writeFileSync(join(data, 'side-services', 'kept'), 'x')
      writeFileSync(join(data, '.phones'), 'a file in its place')
      const failed: string[] = []
      makeHiddenFolders(paths, folder => failed.push(folder))
      expect(failed.map(path => path.replaceAll('\\', '/'))).toEqual([`${data.replaceAll('\\', '/')}/.phones`])
      expect(existsSync(join(data, 'side-services', 'kept'))).toBe(true)
      // Whatever is hidden on the volume tomorrow is made before the first command too: these two are files, and the first thing that a start writes
      const missing = runnerHiddenPaths(paths).filter(path => path.startsWith(data) && !existsSync(path))
      expect(missing.map(path => path.slice(data.length + 1))).toEqual(['.nexgile-volume.json', '.lease'])
      if (process.platform !== 'win32') for (const folder of hiddenFoldersOnDisk(paths)) if (!folder.endsWith('.phones')) expect([folder, (statSync(folder).mode & 0o077).toString(8)]).toEqual([folder, '0'])
    } finally {
      rmSync(data, { recursive: true, force: true })
    }
  })
})

describe('makeToolFolders', () => {
  it('makes what is missing, keeps what is there, and goes on after one that cannot be made', () => {
    const home = shortFolder('nx-tool-folders-')
    try {
      writeFileSync(join(home, '.gradle'), 'a file in its place')
      mkdirSync(join(home, '.m2'))
      writeFileSync(join(home, '.m2', 'kept'), 'x')
      const failed: string[] = []
      makeToolFolders(home, folder => failed.push(folder))
      makeToolFolders(home, () => {})
      expect(failed).toEqual([posix.join(home, '.gradle')])
      expect(existsSync(join(home, '.m2', 'kept'))).toBe(true)
      expect(toolFolders(home).every(folder => existsSync(folder))).toBe(true)
      // where `aws` keeps the keys of a role (MCH-13): commands see an empty one in its place, and so they may not have this one
      expect(existsSync(join(home, '.aws'))).toBe(true)
      expect(toolFolders(home)).not.toContain(join(home, '.aws'))
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  it.skipIf(process.platform === 'win32')('gives Go a temporary folder on the volume, empty at each start, and leaves a choice of the project alone', () => {
    const home = mkdtempSync('/tmp/nx-go-temp-')
    const goTemp = (env: Record<string, string> = {}) =>
      Bun.spawnSync(['bash', '-c', 'echo "$GOTMPDIR"'], { env: { PATH: process.env.PATH!, HOME: home, BASH_ENV: join(import.meta.dir, '../../../../infra/runner/etc/commands.sh'), ...env } }).stdout.toString().trim()
    try {
      expect(goTemp()).toBe('')
      makeToolFolders(home)
      mkdirSync(join(home, GO_TEMP_FOLDER, 'go-build123'))
      expect(goTemp()).toBe(join(home, GO_TEMP_FOLDER))
      expect(goTemp({ GOTMPDIR: '/data/workspace/tmp' })).toBe('/data/workspace/tmp')
      makeToolFolders(home)
      expect(readdirSync(join(home, GO_TEMP_FOLDER))).toEqual([])
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  it.skipIf(process.platform === 'win32')('puts the folders of the workspace\'s environment on the PATH, behind the workspace\'s own helpers and before the image\'s Node.js (MCH-3)', () => {
    const run = (env: Record<string, string>, command = 'echo "$PATH"') =>
      Bun.spawnSync(['bash', '-c', command], { env: { PATH: '/usr/bin:/bin', HOME: '/data/home', BASH_ENV: join(import.meta.dir, '../../../../infra/runner/etc/commands.sh'), ...env } }).stdout.toString().trim().split(':')
    const plain = run({})
    const path = run({ NEXGILE_ENV_PATH_BEFORE: '/data/a:/data/b', NEXGILE_ENV_PATH_AFTER: '/data/z' })
    expect(path.filter(p => !['/data/a', '/data/b', '/data/z'].includes(p))).toEqual(plain)
    expect(path.slice(path.indexOf('/data/a'), path.indexOf('/data/a') + 3)).toEqual(['/data/a', '/data/b', '/opt/nexgile/node'])
    expect(path.slice(0, 2)).toEqual(['/opt/nexgile/bin', '/app/apps/electron/dist/resources/bin'])
    expect(path.at(-1)).toBe('/data/z')
    // A shell inside a shell reads the file again and adds nothing
    expect(run({ NEXGILE_ENV_PATH_BEFORE: '/data/a:/data/b', NEXGILE_ENV_PATH_AFTER: '/data/z' }, `bash -c 'echo "$PATH"'`)).toEqual(path)
  })

  it.skipIf(process.platform === 'win32')('lets the programs of the clouds and of Kubernetes keep their settings where a command may write (MCH-5)', () => {
    const run = (env: Record<string, string> = {}) =>
      Bun.spawnSync(['bash', '-c', 'echo "$AZURE_CONFIG_DIR $CLOUDSDK_CONFIG $KUBECONFIG $AWS_CONFIG_FILE $AWS_SHARED_CREDENTIALS_FILE"'], { env: { PATH: '/usr/bin:/bin', HOME: '/data/home', BASH_ENV: join(import.meta.dir, '../../../../infra/runner/etc/commands.sh'), ...env } }).stdout.toString().trim().split(' ')
    expect(run()).toEqual(['azure', 'gcloud', 'kube/config', 'aws/config', 'aws/credentials'].map(p => `/data/home/.local/config/${p}`))
    expect(run({ KUBECONFIG: '/data/workspace/kube.yaml' })[2]).toBe('/data/workspace/kube.yaml')
  })

  it.skipIf(process.platform !== 'linux')('gives a Gradle build beside another one a home of its own that begins with the same libraries (#1111)', async () => {
    const home = mkdtempSync('/tmp/nx-gradle-')
    const shared = join(home, '.gradle')
    const beside = join(shared, 'beside', '1')
    const run = (command: string, env: Record<string, string> = {}) =>
      Bun.spawn(['bash', '-c', command], { stdout: 'pipe', stderr: 'pipe', env: { PATH: process.env.PATH!, HOME: home, BASH_ENV: join(import.meta.dir, '../../../../infra/runner/etc/commands.sh'), ...env } })
    const says = async (command: string, env?: Record<string, string>) => {
      const child = run(command, env)
      return [(await new Response(child.stdout).text()).trim(), (await new Response(child.stderr).text()).trim()]
    }
    const homeOf = 'echo "${GRADLE_USER_HOME:-shared}"; true ./gradlew test'
    try {
      // no Gradle here yet: nothing is made
      expect(await says(homeOf)).toEqual(['shared', ''])
      expect(existsSync(shared)).toBe(false)
      for (const folder of ['wrapper/dists', 'caches/modules-2/files-2.1/g', 'caches/modules-2/metadata-2.107']) mkdirSync(join(shared, folder), { recursive: true })
      writeFileSync(join(shared, 'caches/modules-2/files-2.1/g/a.jar'), 'jar')
      writeFileSync(join(shared, 'caches/modules-2/metadata-2.107/index.bin'), 'index')
      writeFileSync(join(shared, 'gradle.properties'), 'token=1')
      expect(await says(homeOf)).toEqual([shared, ''])
      // a command runs in a shell inside a shell: the inner one does not take the lock of its own command for another build
      expect(await says(`bash -c '${homeOf}'; true`)).toEqual([shared, ''])
      expect(existsSync(join(shared, 'beside'))).toBe(false)

      // `exec`: the lock stays with the program that takes the place of the shell
      const build = run('echo started; exec sleep 60 # ./gradlew build')
      const reader = build.stdout.getReader()
      await reader.read()
      expect(await says(homeOf)).toEqual([beside, ''])
      expect(await says(`bash -c '${homeOf}'; true`)).toEqual([beside, ''])
      expect(readFileSync(join(beside, 'gradle.properties'), 'utf8')).toBe('token=1')
      expect(existsSync(join(beside, 'wrapper/dists'))).toBe(true)
      const inode = (path: string) => statSync(join(path, 'caches/modules-2/files-2.1/g/a.jar')).ino
      expect(inode(beside)).toBe(inode(shared))
      // its index is a copy, because Gradle writes into it
      writeFileSync(join(beside, 'caches/modules-2/metadata-2.107/index.bin'), 'other')
      expect(readFileSync(join(shared, 'caches/modules-2/metadata-2.107/index.bin'), 'utf8')).toBe('index')
      // what only names a file of Gradle, and a home that somebody chose, stay as they are
      expect((await says('echo "${GRADLE_USER_HOME:-shared}"; true build.gradle.kts'))[0]).toBe('shared')
      expect((await says(homeOf, { GRADLE_USER_HOME: '/data/mine' }))[0]).toBe('/data/mine')

      build.kill()
      await build.exited
      expect(await says(homeOf)).toEqual([shared, ''])
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  }, 30_000)
})

describe('linkImagePythons', () => {
  // The image is Linux
  it.skipIf(process.platform === 'win32')('links the image\'s Python beside the versions a project installed', () => {
    const root = mkdtempSync('/tmp/nx-pythons-')
    try {
      const image = join(root, 'image')
      const folder = pythonsFolder(join(root, 'home'))
      for (const name of ['cpython-3.12.12-linux-x86_64-gnu', '.temp']) mkdirSync(join(image, name), { recursive: true })
      symlinkSync(join(image, 'cpython-3.12.12-linux-x86_64-gnu'), join(image, 'cpython-3.12-linux-x86_64-gnu'))
      mkdirSync(join(folder, 'cpython-3.11.14-linux-x86_64-gnu'), { recursive: true })
      const failed: string[] = []
      linkImagePythons(join(root, 'home'), image, f => failed.push(f))
      expect(readdirSync(folder).sort()).toEqual(['cpython-3.11.14-linux-x86_64-gnu', 'cpython-3.12-linux-x86_64-gnu', 'cpython-3.12.12-linux-x86_64-gnu'])
      expect(existsSync(join(folder, 'cpython-3.12-linux-x86_64-gnu'))).toBe(true)
      expect(failed).toEqual([])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('linkImageBrowsers', () => {
  // The image is Linux
  it.skipIf(process.platform === 'win32')('links the image\'s browsers beside a project\'s own, and takes away links of an earlier image', () => {
    const root = mkdtempSync('/tmp/nx-browsers-')
    try {
      const image = join(root, 'image')
      const home = join(root, 'home')
      const folder = browsersFolder(home)
      for (const name of ['chromium-1243', 'ffmpeg-1011', '.links']) mkdirSync(join(image, name), { recursive: true })
      writeFileSync(join(image, 'chromium-executable'), '/x')
      mkdirSync(join(folder, 'chromium-1260'), { recursive: true })
      symlinkSync(join(image, 'chromium-1200'), join(folder, 'chromium-1200'))
      symlinkSync('/somewhere/else', join(folder, 'firefox-1'))
      const failed: string[] = []
      linkImageBrowsers(home, image, f => failed.push(f))
      linkImageBrowsers(home, image, f => failed.push(f))
      expect(readdirSync(folder).sort()).toEqual(['chromium-1243', 'chromium-1260', 'ffmpeg-1011', 'firefox-1'])
      expect(readlinkSync(join(folder, 'chromium-1243'))).toBe(join(image, 'chromium-1243'))
      // Not where a command put a link in the folder's place
      rmSync(folder, { recursive: true })
      mkdirSync(join(root, 'other'))
      symlinkSync(join(root, 'other'), folder)
      linkImageBrowsers(home, image, f => failed.push(f))
      expect(readdirSync(join(root, 'other'))).toEqual([])
      // Outside the image there is no folder to link
      linkImageBrowsers(join(root, 'home-2'), join(root, 'none'), f => failed.push(f))
      expect(existsSync(join(root, 'home-2'))).toBe(false)
      expect(failed).toEqual([])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it.skipIf(process.platform === 'win32')('links the headers of the image\'s Node.js into node-gyp\'s cache, beside another version\'s', () => {
    const root = mkdtempSync('/tmp/nx-headers-')
    try {
      const image = join(root, 'image')
      const cache = join(root, 'home', '.cache', 'node-gyp')
      mkdirSync(join(image, '22.23.5'), { recursive: true })
      mkdirSync(join(cache, '24.1.0'), { recursive: true })
      symlinkSync(join(image, '22.10.0'), join(cache, '22.10.0'))
      linkNodeHeaders(join(root, 'home'), image)
      expect(readdirSync(cache).sort()).toEqual(['22.23.5', '24.1.0'])
      expect(readlinkSync(join(cache, '22.23.5'))).toBe(join(image, '22.23.5'))
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('a command gets the folder it can write in place of the image\'s, and a workspace\'s own value over both', () => {
    const replaced = { PLAYWRIGHT_BROWSERS_PATH: '/data/home/.cache/ms-playwright' }
    const env = { PLAYWRIGHT_BROWSERS_PATH: '/opt/ms-playwright' }
    expect(commandEnv(env, 'other', { dropped: new Set(), workspaceSecrets: () => ({}), replaced })).toEqual(replaced)
    expect(commandEnv({}, 'other', { dropped: new Set(), workspaceSecrets: () => ({}), replaced })).toEqual({})
    expect(commandEnv(env, 'other', { dropped: new Set(), workspaceSecrets: () => ({ PLAYWRIGHT_BROWSERS_PATH: '0' }), replaced })).toEqual({ PLAYWRIGHT_BROWSERS_PATH: '0' })
  })
})

describe('createSandboxLauncher with a stand-in sandbox', () => {
  const paths = { dataDir: '/data', configDir: '/data/config', homeDir: '/data/home', workspaceRoot: '/data/workspace' }
  const req = (over: Partial<LaunchRequest> = {}): LaunchRequest => ({ command: 'npm ci', shell: true, cwd: '/', env: { PATH: '/usr/bin', NEXGILE_RUNNER_MODE: 'platform' }, purpose: 'setup', ...over })

  it('gives back the sandbox of a chat\'s dev servers alone, and makes a new one for the next (#1111)', async () => {
    const made: string[] = []
    const gone: string[] = []
    const launcher = createSandboxLauncher({
      paths, env: rules, limitRun: () => [],
      createSandbox: ({ purpose, sessionId, interactive }) => {
        const name = `${purpose}:${sessionId}:${interactive}`
        made.push(name)
        return { wrapSpawn: async (file, args) => ({ file: 'bwrap', args: ['--', file, ...args], env: {}, sandboxed: true }), dispose: async () => { gone.push(name) } }
      },
    })
    for (const over of [{ sessionId: 'a' }, { sessionId: 'a', interactive: true }, { sessionId: 'b' }]) await launcher.launch(req({ purpose: 'terminal', ...over }))
    launcher.launch.release!({ purpose: 'terminal', sessionId: 'a' })
    launcher.launch.release!({ purpose: 'terminal', sessionId: 'nobody' })
    expect(gone).toEqual(['terminal:a:false'])
    await launcher.launch(req({ purpose: 'terminal', sessionId: 'a' }))
    expect(made).toEqual(['terminal:a:false', 'terminal:a:true', 'terminal:b:false', 'terminal:a:false'])
  })

  it.skipIf(process.platform === 'win32')('PRQ-6: each command has the Git access of whose it is, and the runner\'s own commands the runner\'s', async () => {
    const dir = mkdtempSync('/tmp/nx-own-git-')
    const before = process.env[SESSION_GIT_ENV]
    process.env[SESSION_GIT_ENV] = `${dir}:/run/nexgile/git-credentials.sock`
    const folderOf = (id: string) => join(dir, sessionGitName(id))
    try {
      for (const id of ['chat', shellOf('chat'), OTHER_COMMANDS]) {
        mkdirSync(folderOf(id))
        writeFileSync(join(folderOf(id), 'credentials.sock'), '')
      }
      const made = { paths, env: rules, limitRun: () => [], createSandbox: () => ({ wrapSpawn: async (f: string, a: string[]) => ({ file: 'bwrap', args: ['--', f, ...a], env: {}, sandboxed: true }), dispose: async () => {} }) }
      const launcher = createSandboxLauncher(made)
      const seen = async (over: Partial<LaunchRequest>, env: Record<string, string> = {}, from = launcher) => (await from.launch(req({ ...over, env: { PATH: '/usr/bin', NEXGILE_GIT_CREDENTIAL_SOCKET: '/run/nexgile/git-credentials.sock', ...env } }))).env
      const own = (id: string) => ({ NEXGILE_GIT_CREDENTIAL_SOCKET: `${folderOf(id)}/credentials.sock`, GIT_CONFIG_GLOBAL: `${folderOf(id)}/gitconfig`, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'include.path', GIT_CONFIG_VALUE_0: `${folderOf(id)}/command` })
      expect(await seen({ sessionId: 'chat', purpose: 'mcp' })).toMatchObject(own('chat'))
      // a dev server is the session's, the shell where people type is not
      expect(await seen({ sessionId: 'chat', purpose: 'terminal' })).toMatchObject(own('chat'))
      expect(await seen({ sessionId: 'chat', purpose: 'terminal', interactive: true })).toMatchObject(own(shellOf('chat')))
      expect(await seen({ purpose: 'setup' })).toMatchObject(own(OTHER_COMMANDS))
      // one without a folder of its own does not get the runner's
      expect(await seen({ sessionId: 'another', purpose: 'hook' })).toMatchObject(own(OTHER_COMMANDS))
      expect(await seen({ sessionId: 'chat' }, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.hooksPath', GIT_CONFIG_VALUE_0: '/hooks' })).toMatchObject({ GIT_CONFIG_COUNT: '2', GIT_CONFIG_VALUE_0: '/hooks', GIT_CONFIG_KEY_1: 'include.path' })
      const runners = { NEXGILE_GIT_CREDENTIAL_SOCKET: '/run/nexgile/git-credentials.sock' }
      expect(await seen({ sessionId: 'chat', purpose: 'script' })).toMatchObject(runners)
      expect(await seen({ sessionId: 'chat' }, {}, createSandboxLauncher({ ...made, runnersOwn: true }))).toMatchObject(runners)
      // the runner's own Git has a socket that is never made again, also in the middle of a clone; what it does for a session names the session's
      const withSockets = { ...paths, gitCredentialSocket: runners.NEXGILE_GIT_CREDENTIAL_SOCKET, ownGitSocket: ownGitSocketOf(runners.NEXGILE_GIT_CREDENTIAL_SOCKET) }
      const ownGit = createSandboxLauncher({ ...made, paths: withSockets, runnersOwn: true })
      expect(await seen({ sessionId: 'chat' }, {}, ownGit)).toMatchObject({ NEXGILE_GIT_CREDENTIAL_SOCKET: '/run/nexgile/git-credentials.sock.own' })
      expect(await seen({ sessionId: 'chat' }, { NEXGILE_GIT_CREDENTIAL_SOCKET: `${folderOf('chat')}/credentials.sock` }, ownGit)).toMatchObject({ NEXGILE_GIT_CREDENTIAL_SOCKET: `${folderOf('chat')}/credentials.sock` })
      expect(await seen({ sessionId: 'chat', purpose: 'script' }, {}, createSandboxLauncher({ ...made, paths: withSockets }))).toMatchObject(runners)
      // nobody's name counts here any more: as without all this
      rmSync(folderOf(OTHER_COMMANDS), { recursive: true })
      expect(await seen({ purpose: 'setup' })).toMatchObject(runners)
    } finally {
      if (before === undefined) delete process.env[SESSION_GIT_ENV]
      else process.env[SESSION_GIT_ENV] = before
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it.skipIf(process.platform === 'win32')('MCH-13: each command has the sign-in to the cloud accounts of whose it is, made ready before it starts, and the runner\'s own commands have none', async () => {
    const dir = mkdtempSync('/tmp/nx-cloud-')
    const before = process.env[SESSION_IDENTITY_ENV]
    process.env[SESSION_IDENTITY_ENV] = dir
    const asked: string[] = []
    // as the runner does it: the folder is there once somebody asked for it
    const signsIn = async (sessionId: string, isShell: boolean) => {
      const id = isShell ? shellOf(sessionId) : sessionId
      asked.push(id)
      if (sessionId === 'without') return
      mkdirSync(sessionIdentityFolder(dir, id), { recursive: true })
      writeFileSync(join(sessionIdentityFolder(dir, id), 'env.json'), JSON.stringify({ AWS_ROLE_ARN: `role of ${id}` }))
      writeFileSync(join(sessionIdentityFolder(dir, id), 'identity.sock'), '')
    }
    try {
      const made = { paths, env: rules, limitRun: () => [], signsIn, createSandbox: () => ({ wrapSpawn: async (f: string, a: string[]) => ({ file: 'bwrap', args: ['--', f, ...a], env: {}, sandboxed: true }), dispose: async () => {} }) }
      const launcher = createSandboxLauncher(made)
      const role = async (over: Partial<LaunchRequest>, from = launcher) => (await from.launch(req(over))).env.AWS_ROLE_ARN
      expect(await role({ sessionId: 'chat', purpose: 'mcp' })).toBe('role of chat')
      expect(await role({ sessionId: 'chat', purpose: 'terminal' })).toBe('role of chat')
      expect(await role({ sessionId: 'chat', purpose: 'terminal', interactive: true })).toBe(`role of ${shellOf('chat')}`)
      expect(await role({ sessionId: 'without', purpose: 'hook' })).toBeUndefined()
      expect(asked.splice(0)).toEqual(['chat', 'chat', shellOf('chat'), 'without'])
      for (const purpose of ['lsp', 'script', 'engine'] as const) expect(await role({ sessionId: 'chat', purpose })).toBeUndefined()
      expect(await role({ purpose: 'setup' })).toBeUndefined()
      expect(await role({ sessionId: 'chat' }, createSandboxLauncher({ ...made, runnersOwn: true }))).toBeUndefined()
      expect(asked).toEqual([])
    } finally {
      if (before === undefined) delete process.env[SESSION_IDENTITY_ENV]
      else process.env[SESSION_IDENTITY_ENV] = before
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('CTL-6: a command has the secrets that the rules of its chat allow, a terminal those for everybody who is at it', async () => {
    const strict = (secrets: string[]) => ({ rules: { secrets }, saidBy: {} })
    setExtraCommandEnv(() => ({ NPM_TOKEN: 'npm-secret', STRIPE_KEY: 'sk_test_x' }))
    setRulesOfSessions(id => id === 'chat' ? strict(['NPM_*']) : id === null ? strict(['STRIPE_KEY']) : null)
    const asked: string[] = []
    try {
      const launcher = createSandboxLauncher({
        paths, env: { ...rules, workspaceSecrets: getSecretCommandEnv }, limitRun: () => [], terminalRules: id => { asked.push(id); return strict([]) },
        createSandbox: () => ({ wrapSpawn: async (f, a) => ({ file: 'bwrap', args: ['--', f, ...a], env: {}, sandboxed: true }), dispose: async () => {} }),
      })
      const secrets = async (over: Partial<LaunchRequest>) => { const { env } = await launcher.launch(req(over)); return ['NPM_TOKEN', 'STRIPE_KEY'].filter(name => name in env) }
      expect(await secrets({ sessionId: 'chat', purpose: 'mcp' })).toEqual(['NPM_TOKEN'])
      expect(await secrets({ sessionId: 'free', purpose: 'mcp' })).toEqual(['NPM_TOKEN', 'STRIPE_KEY'])
      // The preparing of the workspace is nobody's chat
      expect(await secrets({ purpose: 'setup' })).toEqual(['STRIPE_KEY'])
      expect(asked).toEqual([])
      expect(await secrets({ sessionId: 'free', purpose: 'terminal', interactive: true })).toEqual([])
      expect(new Set(asked)).toEqual(new Set(['free']))
    } finally {
      setExtraCommandEnv(null)
      setRulesOfSessions(null)
    }
  })

  const shell = process.platform === 'win32' ? 'bash.exe' : '/bin/sh'
  it('puts limit-run in front of bwrap, and the sandbox\'s variables over the command\'s', async () => {
    const seen: Array<{ file: string; args: string[]; cwd: string }> = []
    const outcomes: LaunchOutcome[] = []
    const launcher = createSandboxLauncher({
      paths, env: rules, limitRun: () => ['/opt/nexgile/bin/limit-run', '--nproc=1792'],
      createSandbox: () => ({
        wrapSpawn: async (file, args, cwd) => { seen.push({ file, args, cwd }); return { file: 'bwrap', args: ['--unshare-pid', '--', file, ...args], env: { NEXGILE_SANDBOX: 'bwrap', TMPDIR: '/tmp' }, sandboxed: true } },
        dispose: async () => {},
      }),
      onLaunch: o => outcomes.push(o),
    })
    const plan = await launcher.launch(req())
    // Git Bash on Windows reads the line as it was written only with a space before it
    const args = wordsForWindowsBash(shell, ['-c', 'npm ci'])
    expect(seen).toEqual([{ file: shell, args, cwd: '/' }])
    expect(plan.file).toBe('/opt/nexgile/bin/limit-run')
    expect(plan.args).toEqual(['--nproc=1792', 'bwrap', '--unshare-pid', '--', shell, ...args])
    expect(plan.env).toEqual({ PATH: '/usr/bin', NPM_TOKEN: 'npm-secret', STRIPE_KEY: 'sk_test_x', NEXGILE_SANDBOX: 'bwrap', TMPDIR: '/tmp' })
    expect(outcomes).toEqual([{ purpose: 'setup', result: 'sandboxed' }])
    // Without limit-run (a host runner without one) bwrap comes first
    const bare = createSandboxLauncher({ paths, env: rules, limitRun: () => [], createSandbox: () => ({ wrapSpawn: async (f, a) => ({ file: 'bwrap', args: ['--', f, ...a], env: {}, sandboxed: true }), dispose: async () => {} }) })
    expect((await bare.launch(req({ shell: false, command: '/usr/bin/env', args: ['x'] }))).file).toBe('bwrap')
  })

  it('refuses (and counts) when no sandbox can start or the sandbox comes back off; it never runs the command outside', async () => {
    const outcomes: LaunchOutcome[] = []
    const unavailable = createSandboxLauncher({
      paths, env: rules, limitRun: () => [],
      createSandbox: () => ({ wrapSpawn: async () => { throw new SandboxUnavailableError('bwrap: setting up uid map: Permission denied') }, dispose: async () => {} }),
      onLaunch: o => outcomes.push(o),
    })
    await expect(unavailable.launch(req({ purpose: 'hook' }))).rejects.toBeInstanceOf(SandboxUnavailableError)
    const off = createSandboxLauncher({
      paths, env: rules, limitRun: () => [],
      createSandbox: () => ({ wrapSpawn: async (file, args) => ({ file, args, env: {}, sandboxed: false }), dispose: async () => {} }),
      onLaunch: o => outcomes.push(o),
    })
    await expect(off.launch(req({ purpose: 'terminal' }))).rejects.toThrow('could not turn the sandbox on')
    const broken = createSandboxLauncher({ paths, env: rules, limitRun: () => [], createSandbox: () => ({ wrapSpawn: async () => { throw new Error('mkdtemp failed') }, dispose: async () => {} }), onLaunch: o => outcomes.push(o) })
    await expect(broken.launch(req())).rejects.toThrow('mkdtemp failed')
    expect(outcomes.map(o => [o.purpose, o.result])).toEqual([['hook', 'unavailable'], ['terminal', 'unavailable'], ['setup', 'error']])
  })

  it('RUN-17: passes a dev server\'s inbound request to the sandbox and returns the socket it made; other commands ask for none', async () => {
    const extras: Array<unknown> = []
    const launcher = createSandboxLauncher({
      paths, env: rules, limitRun: () => [],
      createSandbox: () => ({
        wrapSpawn: async (f, a, _cwd, extra) => {
          extras.push(extra)
          return { file: 'bwrap', args: ['--', f, ...a], env: {}, sandboxed: true, ...(extra?.inbound ? { inboundSocket: `/run/sbx/inbound/${extra.inbound.id}/in.sock` } : {}) }
        },
        dispose: async () => {},
      }),
    })
    const devServer = await launcher.launch(req({ purpose: 'terminal', sessionId: 's1', shell: false, command: 'bash', args: ['-c', 'bun run dev'], inbound: { id: 'a1b2c3d4e5f6' } }))
    expect(devServer.inboundSocket).toBe('/run/sbx/inbound/a1b2c3d4e5f6/in.sock')
    const hook = await launcher.launch(req({ purpose: 'hook' }))
    expect(hook.inboundSocket).toBeUndefined()
    expect(extras).toEqual([{ writable: [], inbound: { id: 'a1b2c3d4e5f6' } }, { writable: [] }])
  })

  it('a command that asks for the dev servers gets a sandbox with their route, and the plan says so', async () => {
    const extras: Array<{ inbound?: { id: string } } | undefined> = []
    const routed: Array<{ sessionId: string | null; own: () => readonly string[] }> = []
    const createSandbox = () => ({
      wrapSpawn: async (f: string, a: string[], _cwd: string, extra?: { inbound?: { id: string } }) => {
        extras.push(extra)
        return { file: 'bwrap', args: ['--', f, ...a], env: {}, sandboxed: true, ...(extra?.inbound ? { inboundSocket: `/run/${extra.inbound.id}` } : {}) }
      },
      dispose: async () => {},
    })
    const devServerRoute = (sessionId: string | null, own: () => readonly string[]) => { routed.push({ sessionId, own }); return { matches: () => false, open: async () => { throw new Error('unused') } } }
    const launcher = createSandboxLauncher({ paths, env: rules, limitRun: () => [], createSandbox, devServerRoute })
    expect((await launcher.launch(req({ purpose: 'other', sessionId: 's1', devServers: true }))).devServers).toBe(true)
    expect(extras[0]?.inbound?.id).toMatch(/^[0-9a-f]{12}$/)
    expect((await launcher.launch(req({ purpose: 'other', sessionId: 's1' }))).devServers).toBeUndefined()
    expect(extras[1]?.inbound).toBeUndefined()
    // Where the runner has no route the command runs as any other
    const without = createSandboxLauncher({ paths, env: rules, limitRun: () => [], createSandbox })
    expect((await without.launch(req({ purpose: 'other', sessionId: 's1', devServers: true }))).devServers).toBeUndefined()
    expect(extras[2]?.inbound).toBeUndefined()
  })

  it('keeps one sandbox per purpose and session (and per PTY), and disposes them all', async () => {
    const created: string[] = []
    let disposed = 0
    const launcher = createSandboxLauncher({
      paths, env: rules, limitRun: () => [],
      createSandbox: key => { created.push(`${key.purpose}/${key.sessionId ?? '-'}/${key.interactive}`); return { wrapSpawn: async (f, a) => ({ file: f, args: a, env: {}, sandboxed: true }), dispose: async () => { disposed++ } } },
    })
    await launcher.launch(req({ purpose: 'hook' }))
    await launcher.launch(req({ purpose: 'hook' }))
    await launcher.launch(req({ purpose: 'hook', sessionId: 's1' }))
    await launcher.launch(req({ purpose: 'terminal', sessionId: 's1', interactive: true }))
    await launcher.launch(req({ purpose: 'terminal', sessionId: 's1', interactive: true }))
    await launcher.launch(req({ purpose: 'setup' }))
    expect(created).toEqual(['hook/-/false', 'hook/s1/false', 'terminal/s1/true', 'setup/-/false'])
    await launcher.dispose()
    expect(disposed).toBe(4)
  })
})

const backend = process.platform === 'linux' ? await detectSandboxBackend('linux') : { kind: null }
const linux = backend.kind === 'bwrap' ? describe : describe.skip

linux('createSandboxLauncher for real (bubblewrap)', () => {
  let root: string
  let socket: net.Server
  const saved = process.env.NEXGILE_SANDBOX_REQUIRED
  let paths: { dataDir: string; configDir: string; homeDir: string; workspaceRoot: string; gitCredentialSocket: string; tokenFiles: string[] }

  beforeAll(async () => {
    process.env.NEXGILE_SANDBOX_REQUIRED = '1'
    root = mkdtempSync('/var/tmp/run16-launch-')
    const data = join(root, 'data')
    paths = {
      dataDir: data,
      configDir: join(data, 'config'),
      homeDir: join(data, 'home'),
      workspaceRoot: join(data, 'workspace'),
      gitCredentialSocket: join(data, 'home', '.nexgile', 'git-credentials.sock'),
      tokenFiles: [join(root, 'dev-token')],
    }
    for (const dir of [paths.configDir, join(paths.homeDir, '.nexgile'), join(paths.homeDir, '.claude'), join(paths.workspaceRoot, 'repo')]) mkdirSync(dir, { recursive: true })
    writeFileSync(join(paths.configDir, 'config.json'), '{"secret":"CONFIG-SECRET"}')
    writeFileSync(join(paths.configDir, 'credentials.enc'), 'ENCRYPTED-CREDENTIALS')
    writeFileSync(join(data, '.lease'), 'LEASE')
    writeFileSync(join(paths.homeDir, '.claude', '.credentials.json'), 'CLAUDE-CREDENTIALS')
    writeFileSync(join(root, 'dev-token'), 'DEV-TOKEN-VALUE')
    // A stand-in for RUN-09's limit-run: it records that it ran, then runs the rest
    const limitRun = join(root, 'limit-run')
    writeFileSync(limitRun, `#!/bin/sh\necho "limit-run $1" > ${join(root, 'limit-run.log')}\nshift\nexec "$@"\n`)
    chmodSync(limitRun, 0o755)
    socket = net.createServer(s => s.on('data', () => s.end('password=ghs_from_socket\n')))
    await new Promise<void>(done => socket.listen(paths.gitCredentialSocket, done))
  })

  afterAll(async () => {
    if (saved === undefined) delete process.env.NEXGILE_SANDBOX_REQUIRED
    else process.env.NEXGILE_SANDBOX_REQUIRED = saved
    await new Promise<void>(done => socket.close(() => done()))
    rmSync(root, { recursive: true, force: true })
  })

  afterEach(() => { rmSync(join(root, 'limit-run.log'), { force: true }) })

  function run(plan: { file: string; args: string[]; env: Record<string, string> }, cwd: string): Promise<string> {
    return new Promise((done) => {
      const child = spawn(plan.file, plan.args, { cwd, env: plan.env })
      let out = ''
      child.stdout.on('data', d => { out += d })
      child.stderr.on('data', d => { out += d })
      child.on('close', () => done(out))
    })
  }

  it('CTL-8: of all that starts here only the shell of one person leads to own secrets, and each such shell has a sandbox, a sign-in and rules of its own', async () => {
    const root = mkdtempSync('/tmp/nx-own-')
    const before = process.env[OWN_SECRETS_ROOT_ENV]
    process.env[OWN_SECRETS_ROOT_ENV] = root
    const people = { [shellOf('chat:own:anna')]: 'anna', [shellOf('chat:own:ben')]: 'ben', chat: 'anna' }
    for (const [id, person] of Object.entries(people)) {
      mkdirSync(join(ownSecretsFolder(root, id), ownSecretsGrant(id, person)), { recursive: true })
      writeFileSync(join(ownSecretsFolder(root, id), 'now'), ownSecretsGrant(id, person))
    }
    const asked: string[] = []
    const launcher = createSandboxLauncher({
      paths, env: rules, limitRun: () => [],
      signsIn: async (id, isShell) => { asked.push(`signs in ${id} ${isShell}`) },
      terminalRules: (sessionId, terminalId) => { asked.push(`rules ${sessionId} ${terminalId}`); return { rules: {}, saidBy: {} } },
    })
    const where = async (over: Partial<LaunchRequest>): Promise<string | undefined> => (await launcher.launch({ command: 'true', shell: true, cwd: paths.workspaceRoot, env: { PATH: '/usr/bin' }, purpose: 'other', ...over })).env[OWN_SECRETS_ENV]
    const shell = { sessionId: 'chat', purpose: 'terminal', interactive: true } as const
    try {
      const annas = ownSecretsPlace(shellOf('chat:own:anna'), root)!
      expect([await where({ ...shell, terminalId: 'chat:own:anna' }), await where({ ...shell, terminalId: 'chat:own:ben' }), await where(shell)]).toEqual([annas, ownSecretsPlace(shellOf('chat:own:ben'), root)!, undefined] as string[])
      expect(asked.filter((one) => one.startsWith('signs in'))).toEqual(['signs in chat:own:anna true', 'signs in chat:own:ben true', 'signs in chat true'])
      expect(new Set(asked.filter((one) => one.startsWith('rules')))).toEqual(new Set(['rules chat chat:own:anna', 'rules chat chat:own:ben', 'rules chat undefined']))
      for (const purpose of ['mcp', 'hook', 'setup', 'lsp', 'script', 'terminal', 'other'] as const) expect(await where({ sessionId: 'chat', purpose })).toBeUndefined()
    } finally {
      await launcher.dispose()
      if (before === undefined) delete process.env[OWN_SECRETS_ROOT_ENV]
      else process.env[OWN_SECRETS_ROOT_ENV] = before
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('shows a person\'s editor the program and that person\'s part, and no other command any of it (SHW-6)', async () => {
    const editors = join(paths.dataDir, '.nexgile-editor')
    const [layer, eddie, mia] = [join(editors, 'layers', 'x'), join(editors, 'people', 'eddie'), join(editors, 'people', 'mia')]
    const state = join(paths.homeDir, '.config', 'code-server')
    for (const dir of [layer, state, eddie, mia, `${eddie}.mounts`]) mkdirSync(dir, { recursive: true })
    writeFileSync(join(layer, 'program'), 'PROGRAM')
    for (const one of [eddie, mia]) writeFileSync(join(one, 'settings.json'), `SETTINGS of ${one}`)
    writeFileSync(join(state, 'shared'), 'SHARED')
    const launcher = createSandboxLauncher({ paths, env: { dropped: new Set(), workspaceSecrets: () => ({}) }, limitRun: () => [] })
    const cwd = paths.workspaceRoot
    try {
      const say = `ls ${editors}/people; cat ${layer}/program ${eddie}/settings.json ${mia}/settings.json ${paths.configDir}/config.json; echo x > ${layer}/program || echo read-only; ls ${state}; echo mine > ${state}/mine`
      const editor = await launcher.launch({ command: say, shell: true, cwd, env: { ...process.env } as Record<string, string>, purpose: 'terminal', interactive: true, sessionId: 'ed-1', readable: [layer], writable: [eddie], mounts: [{ source: `${eddie}.mounts`, target: state }] })
      const said = await run(editor, cwd)
      expect(said).toContain('PROGRAM')
      expect(said).toContain(`SETTINGS of ${eddie}`)
      expect(said).not.toContain(`SETTINGS of ${mia}`)
      expect(said).not.toContain('CONFIG-SECRET')
      expect(said).toContain('read-only')
      expect(said).not.toContain('shared')
      expect(readdirSync(`${eddie}.mounts`)).toEqual(['mine'])
      expect(readdirSync(state)).toEqual(['shared'])
      const other = await launcher.launch({ command: `ls -A ${editors}; cat ${eddie}/settings.json`, shell: true, cwd, env: { ...process.env } as Record<string, string>, purpose: 'terminal', interactive: true, sessionId: 'chat-1' })
      expect(await run(other, cwd)).toMatch(/^[^\n]*No such file or directory\n$/)
      // In a folder that the sandbox writes to, an earlier command of it could have put a link to the runner's files
      symlinkSync(paths.configDir, join(eddie, 'state'))
      const mounted = launcher.launch({ command: 'true', cwd, env: {}, purpose: 'terminal', sessionId: 'ed-1', writable: [eddie], mounts: [{ source: join(eddie, 'state'), target: state }] })
      await expect(mounted).rejects.toThrow('which the sandbox writes to')
    } finally {
      await launcher.dispose()
    }
  })

  it('gives the workspace\'s own system folders, Docker and the databases to the commands of people and agents, not to the runner\'s own (MCH-5, MCH-6)', async () => {
    const [system, docker, services] = [join(paths.dataDir, 'system'), join(root, 'docker'), join(root, 'services')]
    for (const dir of [system, docker, services]) mkdirSync(dir, { recursive: true })
    writeFileSync(join(system, 'ready'), '')
    const before = [SANDBOX_SYSTEM_ENV, SANDBOX_DOCKER_ENV, SANDBOX_SERVICES_ENV].map(name => [name, process.env[name]] as const)
    Object.assign(process.env, { [SANDBOX_SYSTEM_ENV]: system, [SANDBOX_DOCKER_ENV]: docker, [SANDBOX_SERVICES_ENV]: services })
    const launchers = [false, true].map(runnersOwn => createSandboxLauncher({ paths, env: rules, limitRun: () => [], ...(runnersOwn ? { runnersOwn } : {}) }))
    try {
      const has = async (purpose: LaunchRequest['purpose'], launcher = launchers[0]!) => {
        const { args } = await launcher.launch({ command: 'true', cwd: join(paths.workspaceRoot, 'repo'), env: {}, purpose })
        return [args.includes(join(system, 'usr')), args.includes(docker), args.includes(services)]
      }
      for (const purpose of ['hook', 'setup', 'mcp', 'terminal', 'other'] as const) expect([purpose, ...await has(purpose)]).toEqual([purpose, true, true, true])
      for (const purpose of ['lsp', 'script', 'engine'] as const) expect([purpose, ...await has(purpose)]).toEqual([purpose, false, false, false])
      expect(await has('other', launchers[1])).toEqual([false, false, false])
    } finally {
      for (const [name, value] of before) {
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      }
      for (const launcher of launchers) await launcher.dispose()
      rmSync(system, { recursive: true })
    }
  })

  it('a command that began before the databases, the phones and the chats sees nothing of them when they come', async () => {
    const data = join(mkdtempSync('/var/tmp/run16-before-'), 'data')
    const own = { dataDir: data, configDir: join(data, 'config'), homeDir: join(data, 'home'), workspaceRoot: join(data, 'workspace') }
    for (const dir of [own.configDir, own.homeDir, own.workspaceRoot]) mkdirSync(dir, { recursive: true })
    makeHiddenFolders(own)
    const launcher = createSandboxLauncher({ paths: own, env: rules, limitRun: () => [] })
    try {
      const folders = hiddenFoldersOnDisk(own)
      const plan = await launcher.launch({
        command: `touch began; while [ ! -e go ]; do sleep 0.05; done; find ${folders.join(' ')} -type f; echo looked`, shell: true, cwd: own.workspaceRoot, env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: own.homeDir }, purpose: 'terminal',
      })
      const said = run(plan, own.workspaceRoot)
      for (let i = 0; i < 400 && !existsSync(join(own.workspaceRoot, 'began')); i++) await Bun.sleep(25)
      expect(existsSync(join(own.workspaceRoot, 'began'))).toBe(true)
      for (const folder of folders) {
        mkdirSync(join(folder, 'later'), { recursive: true })
        writeFileSync(join(folder, 'later', 'secret'), 'OF-SOMEBODY-ELSE')
      }
      writeFileSync(join(own.workspaceRoot, 'go'), '')
      expect(await said).toBe('looked\n')
    } finally {
      await launcher.dispose()
      rmSync(join(data, '..'), { recursive: true, force: true })
    }
  }, 30_000)

  it('a hook sees bwrap, its own processes only, no runner file or variable, the workspace secrets and the socket', async () => {
    const outcomes: LaunchOutcome[] = []
    const launcher = createSandboxLauncher({ paths, env: rules, limitRun: () => [join(root, 'limit-run'), '--nproc=512'], onLaunch: o => outcomes.push(o) })
    const cwd = join(paths.workspaceRoot, 'repo')
    const env: Record<string, string> = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: paths.homeDir, NEXGILE_RUNNER_MODE: 'platform', NEXGILE_RUNNER_CREDENTIAL_FILE: '/run/nexgile/runner-credential', ANTHROPIC_API_KEY: 'sk-ant-runner-process-env', GITHUB_TOKEN: 'ghs_leaked' }
    const script = [
      'echo "sandbox=$NEXGILE_SANDBOX network=$NEXGILE_SANDBOX_NETWORK"',
      'env | sort',
      `cat ${paths.configDir}/config.json ${paths.configDir}/credentials.enc ${paths.dataDir}/.lease ${paths.homeDir}/.claude/.credentials.json ${root}/dev-token 2>&1`,
      `ls -A ${paths.configDir} ${paths.homeDir}/.claude 2>&1`,
      `ls -A ${paths.homeDir}/.nexgile`,
      `python3 -c "import socket,sys; s=socket.socket(socket.AF_UNIX); s.connect(sys.argv[1]); s.sendall(b'get'); print('socket=' + s.recv(64).decode().strip())" ${paths.gitCredentialSocket}`,
      'echo "pids=$(ls /proc | grep -c "^[0-9]")"',
      `echo "runner-pid-visible=$(test -e /proc/${process.pid}/environ && echo yes || echo no)"`,
      'cat /proc/1/cmdline | tr "\\0" " "; echo',
      'touch made-here && echo wrote-cwd',
    ].join('; ')
    const plan = await launcher.launch({ command: script, shell: true, cwd, env, purpose: 'hook' })
    const out = await run(plan, cwd)
    expect(readFileSync(join(root, 'limit-run.log'), 'utf8')).toBe('limit-run --nproc=512\n')
    expect(out).toContain('sandbox=bwrap network=limited')
    for (const secret of ['NEXGILE_RUNNER_', 'sk-ant-runner-process-env', 'ghs_leaked', 'CONFIG-SECRET', 'ENCRYPTED-CREDENTIALS', 'LEASE', 'CLAUDE-CREDENTIALS', 'DEV-TOKEN-VALUE']) expect([secret, out.includes(secret)]).toEqual([secret, false])
    expect(out).toContain('NPM_TOKEN=npm-secret')
    expect(out).toContain('socket=password=ghs_from_socket')
    expect(out).toMatch(/\ngit-credentials\.sock\n/)
    expect(out).toContain('runner-pid-visible=no')
    // A new PID namespace: a handful of processes (bwrap's init, the shell and its commands)
    const pids = Number(/pids=(\d+)/.exec(out)?.[1])
    expect(pids).toBeGreaterThan(0)
    expect(pids).toBeLessThan(8)
    expect(out).toContain('wrote-cwd')
    expect(existsSync(join(cwd, 'made-here'))).toBe(true)
    expect(outcomes).toEqual([{ purpose: 'hook', result: 'sandboxed' }])
    await launcher.dispose()
  })

  it('a command that asked for them reaches another sandbox\'s server at localhost through its proxy; any other command does not', async () => {
    const cwd = join(paths.workspaceRoot, 'repo')
    const env = { PATH: process.env.PATH ?? '/usr/bin:/bin' }
    const sockets: Array<{ owner: string; terminalId: string; socket: string; startedAt: number }> = []
    const ports = createRunnerPortRouter({ inboundSockets: () => sockets })
    const launcher = createSandboxLauncher({
      paths, env: rules, limitRun: () => [],
      devServerRoute: (sessionId, ownSockets) => commandDevServerRoute({ ports, sessionId, ownSockets, refused: () => {} }),
    })
    const serve = `${process.execPath} -e 'Bun.serve({ port: 8123, hostname: "127.0.0.1", fetch: () => new Response("from the dev server") }); setTimeout(() => process.exit(0), 15000)'`
    const server = await launcher.launch({ command: serve, shell: true, cwd, env, purpose: 'terminal', sessionId: 's1', inbound: { id: 'a1b2c3d4e5f6' } })
    const child = spawn(server.file, server.args, { cwd, env: server.env, stdio: 'ignore' })
    try {
      sockets.push({ owner: 's1', terminalId: 't1', socket: server.inboundSocket!, startedAt: Date.now() })
      for (let i = 0; i < 100 && !(await ports.answers(8123)); i++) await new Promise(done => setTimeout(done, 100))
      const get = 'curl -s -m 5 --noproxy "" -x "$HTTP_PROXY" http://localhost:8123/ || echo refused'
      const asks = await launcher.launch({ command: get, shell: true, cwd, env, purpose: 'other', sessionId: 's1', devServers: true })
      expect(asks.devServers).toBe(true)
      expect(await run(asks, cwd)).toContain('from the dev server')
      const plain = await launcher.launch({ command: get, shell: true, cwd, env, purpose: 'other', sessionId: 's1' })
      expect(await run(plain, cwd)).not.toContain('from the dev server')
    } finally {
      child.kill('SIGKILL')
      await launcher.dispose()
    }
  }, 30_000)

  it('MCH-12: commands reach the company\'s systems under the name of their session; a script and the runner\'s own Git do not', async () => {
    const folder = join(root, 'systems')
    const files = systemsFiles(folder)
    mkdirSync(files.shared, { recursive: true })
    writeFileSync(files.list, JSON.stringify({ systems: [{ hosts: ['wiki.acme.internal'], port: 80 }] }))
    writeFileSync(files.bridge, JSON.stringify({ listeners: [], env: {}, java: '' }))
    const asked: unknown[] = []
    const door = http.createServer().on('connect', (req, s) => {
      asked.push(req.headers['x-nexgile-session'])
      s.on('error', () => undefined)
      s.write('HTTP/1.1 200 OK\r\n\r\n')
      s.once('data', () => s.end('HTTP/1.1 200 OK\r\nContent-Length: 6\r\n\r\nwiki!\n'))
    })
    await new Promise<void>(done => door.listen(files.door, done))
    const before = process.env.NEXGILE_SANDBOX_SYSTEMS
    process.env.NEXGILE_SANDBOX_SYSTEMS = folder
    const cwd = join(paths.workspaceRoot, 'repo')
    const get = async (purpose: LaunchRequest['purpose'], more: { systems?: false } = {}) => {
      const launcher = createSandboxLauncher({ paths, env: rules, limitRun: () => [], ...more })
      const env = { PATH: process.env.PATH ?? '/usr/bin:/bin' }
      const out = await run(await launcher.launch({ command: 'curl -s -m 5 http://wiki.acme.internal/', shell: true, cwd, env, purpose, sessionId: 's1' }), cwd)
      await launcher.dispose()
      return out
    }
    try {
      expect(await Promise.all([get('other'), get('terminal'), get('setup')])).toEqual(['wiki!\n', 'wiki!\n', 'wiki!\n'])
      expect(asked.sort()).toEqual(['s1', 's1', 'terminal:s1'])
      for (const out of await Promise.all([get('script'), get('other', { systems: false })])) expect(out).not.toContain('wiki!')
      expect(asked).toHaveLength(3)
    } finally {
      if (before === undefined) delete process.env.NEXGILE_SANDBOX_SYSTEMS
      else process.env.NEXGILE_SANDBOX_SYSTEMS = before
      door.close()
      door.closeAllConnections()
    }
  })

  it('without the workspace secrets for a language server', async () => {
    const launcher = createSandboxLauncher({ paths, env: rules, limitRun: () => [] })
    const cwd = join(paths.workspaceRoot, 'repo')
    const plan = await launcher.launch({ command: '/usr/bin/env', cwd, env: { PATH: process.env.PATH ?? '/usr/bin:/bin' }, purpose: 'lsp' })
    const out = await run(plan, cwd)
    expect(out).toContain('NEXGILE_SANDBOX=bwrap')
    expect(out).not.toContain('NPM_TOKEN')
    await launcher.dispose()
  })

  it('a script of transform_data writes in its session\'s data folder and sees nothing else of the runner', async () => {
    const launcher = createSandboxLauncher({ paths, env: rules, limitRun: () => [] })
    const session = join(paths.configDir, 'workspaces', 'cloud', 'sessions', 's1')
    const cwd = join(session, 'data')
    mkdirSync(cwd, { recursive: true })
    writeFileSync(join(session, 'in.csv'), 'THE-INPUT')
    const script = [
      `cat ${join(session, 'in.csv')} > out.txt; cat out.txt`,
      `cat ${join(paths.configDir, 'config.json')} ${join(paths.configDir, 'credentials.enc')} ${join(paths.dataDir, '.lease')} ${paths.tokenFiles[0]}`,
      `[ -S ${paths.gitCredentialSocket} ] && echo GIT-SIGN-IN`,
      `echo x >> ${join(session, 'in.csv')} && echo WROTE-THE-INPUT`,
      'env; ls /sys/class/net',
    ].join('\n')
    const plan = await launcher.launch({ command: script, shell: true, cwd, env: { PATH: process.env.PATH ?? '/usr/bin:/bin' }, purpose: 'script', sessionId: 's1', readable: [join(session, 'in.csv')], network: 'blocked' })
    const out = await run(plan, cwd)
    expect(out).toContain('THE-INPUT')
    expect(readFileSync(join(cwd, 'out.txt'), 'utf8')).toBe('THE-INPUT')
    for (const hidden of ['CONFIG-SECRET', 'ENCRYPTED-CREDENTIALS', 'LEASE', 'DEV-TOKEN-VALUE', 'GIT-SIGN-IN', 'WROTE-THE-INPUT', 'NPM_TOKEN']) expect(out).not.toContain(hidden)
    await launcher.dispose()
  })

  it('a script of an automation or a page reads the folder of the workspace, writes to its own folders, and sees nothing else of the runner', async () => {
    const launcher = createSandboxLauncher({ paths, env: rules, limitRun: () => [] })
    const workspaceRootPath = join(paths.configDir, 'workspaces', 'cloud')
    mkdirSync(workspaceRootPath, { recursive: true })
    const page = createPage(workspaceRootPath, { name: 'Numbers', kind: 'live' }).slug
    const before = process.env.NEXGILE_SANDBOX_REQUIRED
    process.env.NEXGILE_SANDBOX_REQUIRED = '1'
    setCommandLauncher(launcher.launch)
    const config = join(paths.configDir, 'config.json')
    const tries = [
      `for (const path of ${JSON.stringify([config, join(paths.configDir, 'credentials.enc'), join(paths.dataDir, '.lease'), paths.tokenFiles[0], `/proc/${process.pid}/environ`])}) { try { console.log(fs.readFileSync(path, 'utf8')) } catch {} }`,
      `for (const path of [process.env.NEXGILE_SCRIPT_DATA_DIR, process.env.NEXGILE_PAGE_DATA_DIR, process.env.NEXGILE_PAGE_DIR, process.env.NEXGILE_WORKSPACE_PATH]) { try { fs.writeFileSync(path + '/note.txt', 'x'); console.log('WROTE ' + path) } catch {} }`,
      // what the next reader and the next writer of the page's data would follow
      `fs.symlinkSync(${JSON.stringify(config)}, process.env.NEXGILE_PAGE_DATA_DIR + '/snapshot.json')`,
      'console.log(Object.keys(process.env).sort().join(" "))',
    ]
    writeFileSync(join(workspaceRootPath, 'try.ts'), `import fs from 'node:fs'\n${tries.join('\n')}\n`)
    try {
      const env: Record<string, string> = { ...buildBaseScriptEnv({ workspaceRootPath, page }), NEXGILE_RUNNER_CREDENTIAL_FILE: '/run/nexgile/runner-credential' }
      const ran = await executeScriptAction({ type: 'script', script: 'try.ts' }, { workspaceRootPath, env })
      expect(ran).toMatchObject({ success: true, stderr: '' })
      for (const hidden of ['CONFIG-SECRET', 'ENCRYPTED-CREDENTIALS', 'LEASE', 'DEV-TOKEN-VALUE', 'NEXGILE_RUNNER_', 'NPM_TOKEN']) expect([hidden, ran.stdout.includes(hidden)]).toEqual([hidden, false])
      expect(ran.stdout.split('\n').filter(line => line.startsWith('WROTE '))).toEqual([`WROTE ${env.NEXGILE_SCRIPT_DATA_DIR}`, `WROTE ${env.NEXGILE_PAGE_DATA_DIR}`])
      const config0 = readFileSync(config, 'utf8')
      expect((await writePageData(workspaceRootPath, page, { set: { total: 42 } })).result.kvCount).toBe(1)
      expect(readPageDataSnapshot(workspaceRootPath, page)?.kv.total).toBe(42)
      expect(readFileSync(config, 'utf8')).toBe(config0)
    } finally {
      setCommandLauncher(null)
      if (before === undefined) delete process.env.NEXGILE_SANDBOX_REQUIRED
      else process.env.NEXGILE_SANDBOX_REQUIRED = before
      await launcher.dispose()
    }
  })

  it('a script of a session kept apart sees its own folder, not the other sessions of the workspace (other people\'s chats)', async () => {
    const sessions = join(paths.configDir, 'workspaces', 'cloud', '.nexgile', 'sessions')
    const own = join(sessions, 'apart')
    mkdirSync(join(own, 'data'), { recursive: true })
    mkdirSync(join(sessions, 'other'), { recursive: true })
    writeFileSync(join(own, 'data', 'in.txt'), 'MY-OWN')
    writeFileSync(join(sessions, 'other', 'session.jsonl'), 'ANOTHER-PERSONS-CHAT')
    const launcher = createSandboxLauncher({ paths: { ...paths, workspaceRoot: join(paths.configDir, 'workspaces', 'cloud') }, env: rules, limitRun: () => [] })
    const cwd = join(own, 'data')
    const print = async (sessionId: string) => {
      const plan = await launcher.launch({ command: `cat in.txt; cat ${join(sessions, 'other', 'session.jsonl')}; ls ${sessions}`, shell: true, cwd, env: { PATH: process.env.PATH ?? '/usr/bin:/bin' }, purpose: 'script', sessionId, network: 'blocked' })
      return run(plan, cwd)
    }
    setSessionKeptApart('apart', true)
    try {
      const out = await print('apart')
      expect(out).toContain('MY-OWN')
      expect(out).not.toContain('ANOTHER-PERSONS-CHAT')
      // a session of a person's own workspace reads its others, as before
      expect(await print('plain')).toContain('ANOTHER-PERSONS-CHAT')
    } finally {
      setSessionKeptApart('apart', false)
      await launcher.dispose()
    }
  })
})

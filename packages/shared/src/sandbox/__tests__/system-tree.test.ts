/**
 * The workspace's own system folders in a command's sandbox (MCH-5, `system-tree.ts`): the mounts, and which commands get
 * them. The mount points are in the runner's image alone, so what a command sees there, and what `sudo` and `apt-get` do, is tried
 * in it (`infra/runner/system-smoke.ts`).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { buildSandboxPlan, detectSandboxBackend, SessionSandbox, type SandboxPlanInput, type SessionSandboxOptions } from '../index.ts'
import { normalizeSandboxSettings } from '../settings.ts'
import { describeSystemTree, SANDBOX_SYSTEM_ENV, SANDBOX_TRUSTED_ENV, systemTree, systemTreeArgs, trustedFiles } from '../system-tree.ts'

const TREE = { folder: '/data/system', opt: ['/opt/node'], live: ['/etc/hosts'], run: [{ path: '/run/docker.sock', target: '/tmp/.nexgile-docker/shared/docker.sock' }] }
const input = (more: Partial<SandboxPlanInput> = {}): SandboxPlanInput => ({
  backend: 'bwrap', file: 'true', args: [], cwd: '/data/workspace', writable: ['/data/workspace'], readable: [], hidden: [{ path: '/run/nexgile', isDirectory: true }], tmpDir: '/tmp/x', network: 'blocked', ...more,
})

/** The tree of the system that is mounted into a sandbox is one of Linux, or of a Mac in a test: Windows has no such paths. */
const itHere = it.skipIf(process.platform === 'win32')

describe('the mounts', () => {
  it('come right after the image, so that everything that is hidden stays hidden', () => {
    const { args } = buildSandboxPlan(input({ system: TREE }))
    const root = args.indexOf('--ro-bind')
    expect(args.slice(root, root + 3)).toEqual(['--ro-bind', '/', '/'])
    const tree = systemTreeArgs(TREE)
    expect(args.slice(root + 3, root + 3 + tree.length)).toEqual(tree)
    expect(args.indexOf('/run/nexgile')).toBeGreaterThan(args.indexOf('/run'))
    expect(args.slice(args.indexOf('/run')).slice(3, 6)).toEqual(['--symlink', '/tmp/.nexgile-docker/shared/docker.sock', '/run/docker.sock'])
    // Nothing else is different
    expect(args.toSpliced(root + 3, tree.length)).toEqual(buildSandboxPlan(input()).args)
  })

  it('are read-only where programs look, and writable on the disk alone', () => {
    const args = systemTreeArgs(TREE)
    const binds = args.flatMap((arg, at) => (arg.endsWith('bind') ? [`${arg} ${args[at + 1]} ${args[at + 2]}`] : []))
    expect(binds.filter(bind => bind.startsWith('--bind'))).toEqual(['usr', 'etc', 'var', 'opt'].map(name => `--bind /data/system/${name} /data/system/${name}`))
    for (const bind of ['/data/system/usr /usr', '/data/system/opt /opt', '/opt/node /opt/node', '/usr /opt/nexgile/image/usr', '/etc/hosts /etc/hosts']) expect(binds).toContain(`--ro-bind ${bind}`)
    // The image's own folders in /opt come after what covers /opt
    expect(binds.indexOf('--ro-bind /opt/node /opt/node')).toBeGreaterThan(binds.indexOf('--ro-bind /data/system/opt /opt'))
  })

  itHere('have the certificates that a machine of the customer brings', () => {
    const folder = mkdtempSync('/tmp/nx-system-')
    const before = process.env[SANDBOX_TRUSTED_ENV]
    const live = (files: string) => {
      process.env[SANDBOX_TRUSTED_ENV] = files
      return describeSystemTree(folder).live.filter(file => !['/etc/resolv.conf', '/etc/hosts', '/etc/hostname'].includes(file))
    }
    try {
      // stands for a file that is there on every machine, by its own path: a Mac has /etc in /private
      const file = realpathSync('/etc/passwd')
      expect(live(file)).toEqual([])
      mkdirSync(join(folder, dirname(file)), { recursive: true })
      writeFileSync(join(folder, file), '')
      expect(live(`${file}:/etc/gone.pem`)).toEqual([file])
      expect(live('')).toEqual([])
    } finally {
      if (before === undefined) delete process.env[SANDBOX_TRUSTED_ENV]
      else process.env[SANDBOX_TRUSTED_ENV] = before
      rmSync(folder, { recursive: true })
    }
  })

  it('take only certificates that were mounted into the container, in folders that a workspace has of its own', () => {
    const env = { NODE_EXTRA_CA_CERTS: '/etc/ssl/a.pem', SSL_CERT_FILE: '/etc/ssl/a.pem', PIP_CERT: '/run/b.pem', CURL_CA_BUNDLE: '/data/c.pem', GIT_SSL_CAINFO: '/etc/d.pem:/etc/shadow', PATH: '/usr/bin' }
    expect(trustedFiles(env, () => true)).toEqual(['/etc/ssl/a.pem', '/run/b.pem'])
    expect(trustedFiles(env, file => file.startsWith('/run/'))).toEqual(['/run/b.pem'])
    expect(trustedFiles({ SSL_CERT_FILE: '/etc/gone.pem' })).toEqual([])
  })

  itHere('are there once the runner says that they are ready', () => {
    const folder = mkdtempSync('/tmp/nx-system-')
    try {
      expect([systemTree(null), systemTree(''), systemTree(folder)]).toEqual([null, null, null])
      writeFileSync(join(folder, 'ready'), '')
      expect(systemTree(folder)?.folder).toBe(folder)
    } finally {
      rmSync(folder, { recursive: true })
    }
  })
})

const backend = process.platform === 'linux' ? await detectSandboxBackend('linux') : { kind: null }

describe.if(backend.kind === 'bwrap')('which commands get them', () => {
  let root: string
  const before = process.env[SANDBOX_SYSTEM_ENV]
  beforeAll(() => {
    root = mkdtempSync('/var/tmp/nx-system-sandbox-')
    mkdirSync(join(root, 'workspace'))
    mkdirSync(join(root, 'system'))
  })
  beforeEach(() => {
    writeFileSync(join(root, 'system/ready'), '')
    process.env[SANDBOX_SYSTEM_ENV] = join(root, 'system')
  })
  afterAll(() => {
    if (before === undefined) delete process.env[SANDBOX_SYSTEM_ENV]
    else process.env[SANDBOX_SYSTEM_ENV] = before
    rmSync(root, { recursive: true, force: true })
  })
  const has = async (options: Partial<SessionSandboxOptions> = {}) => {
    const sandbox = new SessionSandbox({ sessionId: 'one', homeDir: join(root, 'home'), workspaceRootPath: join(root, 'workspace'), loadSettings: () => normalizeSandboxSettings({ enabled: true, network: 'blocked' }), ...options })
    try {
      return (await sandbox.wrapSpawn('true', [], join(root, 'workspace'))).args.includes(join(root, 'system/usr'))
    } finally {
      await sandbox.dispose()
    }
  }

  it('those of the workspace, not those of a session that is kept apart, and none before they are ready', async () => {
    expect(await has()).toBe(true)
    expect(await has({ workspaceRootPath: undefined })).toBe(false)
    expect(await has({ system: () => null })).toBe(false)
    rmSync(join(root, 'system/ready'))
    expect(await has()).toBe(false)
    delete process.env[SANDBOX_SYSTEM_ENV]
    expect(await has()).toBe(false)
  })
})

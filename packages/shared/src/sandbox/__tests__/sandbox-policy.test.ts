/**
 * Sandbox settings and how each platform's sandbox is built (issue #11).
 * These are pure, so the macOS and Windows plans are checked on every platform.
 */
import { describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { ownLocalPorts } from '../own-system.ts'
import { buildSandboxPlan, buildSeatbeltProfile, CLOSED_ON_OWN_MAC, claudeSdkSupportOnLinux, javaProxyOptions, proxyEnv, seatbeltPaths, toWslPath, type SandboxPlanInput } from '../backends.ts'
import { DEFAULT_SANDBOX_SETTINGS, isHostAllowed, normalizeDomainPattern, normalizeSandboxSettings } from '../settings.ts'
import { inboundFolderName, statusFor, sensitivePaths } from '../session-sandbox.ts'
import { planClaudeSdkSandbox } from '../claude-sdk.ts'

describe('allow-list patterns', () => {
  it('normalizes what people type', () => {
    expect(normalizeDomainPattern('https://Example.com/path?q=1')).toBe('example.com')
    expect(normalizeDomainPattern(' *.GitHubUserContent.com ')).toBe('*.githubusercontent.com')
    expect(normalizeDomainPattern('registry.npmjs.org:443')).toBe('registry.npmjs.org')
    expect(normalizeDomainPattern('127.0.0.2')).toBe('127.0.0.2')
    expect(normalizeDomainPattern('[::1]:8080')).toBe('::1')
  })

  it('rejects things that are not hosts', () => {
    for (const bad of ['', '*', '*.com', 'user@evil.com', 'exa mple.com', '-bad.com', 'a..b']) {
      expect(normalizeDomainPattern(bad)).toBeNull()
    }
  })

  it('matches exact hosts and wildcard subdomains only', () => {
    const list = ['example.com', '*.githubusercontent.com']
    expect(isHostAllowed('example.com', list)).toBe(true)
    expect(isHostAllowed('EXAMPLE.com.', list)).toBe(true)
    expect(isHostAllowed('api.example.com', list)).toBe(false)
    expect(isHostAllowed('raw.githubusercontent.com', list)).toBe(true)
    expect(isHostAllowed('githubusercontent.com', list)).toBe(true)
    expect(isHostAllowed('evilgithubusercontent.com', list)).toBe(false)
    expect(isHostAllowed('example.com.evil.net', list)).toBe(false)
  })

  it('fills in defaults and drops invalid values', () => {
    expect(normalizeSandboxSettings(undefined)).toEqual(DEFAULT_SANDBOX_SETTINGS)
    expect(DEFAULT_SANDBOX_SETTINGS.enabled).toBe(false)
    expect(normalizeSandboxSettings({ enabled: true, network: 'nope', allowedDomains: ['ok.com', 'bad host', 42, 'OK.com'] })).toEqual({
      ...DEFAULT_SANDBOX_SETTINGS,
      enabled: true,
      allowedDomains: ['ok.com'],
    })
  })
})

const base: SandboxPlanInput = {
  backend: 'bwrap',
  file: 'bash',
  args: ['-c', 'echo hi'],
  cwd: '/home/me/project',
  writable: ['/home/me/project', '/home/me/.nexgile/workspaces/w/sessions/s'],
  readable: ['/home/me/.nexgile/workspaces/w'],
  hidden: [
    { path: '/home/me/.nexgile', isDirectory: true },
    { path: '/home/me/project/.ssh', isDirectory: true },
    { path: '/home/me/.netrc', isDirectory: false },
  ],
  tmpDir: '/tmp/nxsbx-s/tmp',
  network: 'open',
}

describe('Linux (bubblewrap)', () => {
  it('mounts the host read-only, hides secrets and keeps the session paths writable, shallow to deep', () => {
    const { file, args } = buildSandboxPlan(base)
    expect(file).toBe('bwrap')
    const joined = args.join(' ')
    expect(joined).toContain('--ro-bind / /')
    expect(joined).toContain('--bind /tmp/nxsbx-s/tmp /tmp')
    expect(joined).toContain('--ro-bind /dev/null /home/me/.netrc')
    const at = (needle: string) => joined.indexOf(needle)
    // The config folder is hidden first, then the workspace (read-only) and session (writable) come back inside it
    expect(at('--tmpfs /home/me/.nexgile ')).toBeLessThan(at('--ro-bind-try /home/me/.nexgile/workspaces/w /home/me/.nexgile/workspaces/w'))
    expect(at('--ro-bind-try /home/me/.nexgile/workspaces/w ')).toBeLessThan(at('--bind /home/me/.nexgile/workspaces/w/sessions/s'))
    // A secret folder inside the working directory stays hidden
    expect(at('--bind /home/me/project /home/me/project')).toBeLessThan(at('--tmpfs /home/me/project/.ssh'))
    expect(args).not.toContain('--unshare-net')
    expect(args.slice(-4)).toEqual(['--', 'bash', '-c', 'echo hi'])
  })

  it('blocked network gets an empty network namespace and no proxy', () => {
    const plan = buildSandboxPlan({ ...base, network: 'blocked' })
    expect(plan.args).toContain('--unshare-net')
    expect(plan.env.HTTPS_PROXY).toBeUndefined()
    expect(plan.env.NEXGILE_SANDBOX_NETWORK).toBe('blocked')
  })

  it('limited network starts the bridge to the session proxy before the command', () => {
    const plan = buildSandboxPlan({
      ...base,
      network: 'limited',
      egress: { kind: 'unix', socketPath: '/tmp/nxsbx-s/bridge/egress.sock', bridgeScript: '/tmp/nxsbx-s/bridge/bridge.cjs', runtime: '/opt/app/bun', runtimeEnv: {} },
    })
    expect(plan.args).toContain('--unshare-net')
    expect(plan.args.join(' ')).toContain('--bind /tmp/nxsbx-s/bridge /tmp/.nexgile-sandbox')
    const dashdash = plan.args.lastIndexOf('--')
    expect(plan.args.slice(dashdash + 1)).toEqual(['/opt/app/bun', '--no-env-file', '--config=/dev/null', '/tmp/.nexgile-sandbox/bridge.cjs', '/tmp/.nexgile-sandbox/egress.sock', '3128', 'bash', '-c', 'echo hi'])
    expect(plan.env.HTTPS_PROXY).toBe('http://127.0.0.1:3128')
    // Java reads no such variable: Gradle and Maven get the same way out as options of every JVM
    expect(plan.env.JAVA_TOOL_OPTIONS).toContain('-Dhttps.proxyHost=127.0.0.1 -Dhttps.proxyPort=3128')
    expect(plan.env.NO_PROXY).toBe('localhost,127.0.0.1,::1')
  })

  const egress = { kind: 'unix' as const, socketPath: '/tmp/nxsbx-s/bridge/egress.sock', bridgeScript: '/tmp/nxsbx-s/bridge/bridge.cjs', runtime: '/opt/app/bun', runtimeEnv: {} }

  it('RUN-17: binds a dev server\'s own inbound folder after the bridge and sets the variable inside only', () => {
    const plan = buildSandboxPlan({ ...base, network: 'limited', egress, inbound: { dir: '/tmp/nxsbx-s/inbound/a1b2c3' } })
    const args = plan.args.join(' ')
    expect(args).toContain('--bind /tmp/nxsbx-s/inbound/a1b2c3 /tmp/.nexgile-inbound --setenv NEXGILE_SANDBOX_INBOUND_SOCKET /tmp/.nexgile-inbound/in.sock --chdir')
    // After the private /tmp it sits in, and after the shared bridge folder
    expect(args.indexOf('/tmp/.nexgile-inbound')).toBeGreaterThan(args.indexOf('--bind /tmp/nxsbx-s/tmp /tmp'))
    expect(args.indexOf('/tmp/.nexgile-inbound')).toBeGreaterThan(args.indexOf('/tmp/.nexgile-sandbox'))
    expect(plan.args).not.toContain('--unsetenv')
    // Never in the environment the host spawns with: bubblewrap sets it in the sandbox
    expect(Object.keys(plan.env)).not.toContain('NEXGILE_SANDBOX_INBOUND_SOCKET')
    expect(plan.args.slice(plan.args.lastIndexOf('--') + 1)).toEqual(['/opt/app/bun', '--no-env-file', '--config=/dev/null', '/tmp/.nexgile-sandbox/bridge.cjs', '/tmp/.nexgile-sandbox/egress.sock', '3128', 'bash', '-c', 'echo hi'])
  })

  it('RUN-17: every other sandbox unsets the variable, and an inbound folder without the bridge is ignored', () => {
    const cases: SandboxPlanInput[] = [
      { ...base, network: 'limited', egress },
      { ...base, network: 'blocked', inbound: { dir: '/tmp/nxsbx-s/inbound/x' } },
      { ...base, network: 'open', inbound: { dir: '/tmp/nxsbx-s/inbound/x' } },
      { ...base, network: 'limited', egress: { kind: 'tcp', port: 4000 }, inbound: { dir: '/tmp/nxsbx-s/inbound/x' } },
    ]
    for (const input of cases) {
      const args = buildSandboxPlan(input).args.join(' ')
      expect(args).toContain('--unsetenv NEXGILE_SANDBOX_INBOUND_SOCKET --chdir')
      expect(args).not.toContain('/tmp/.nexgile-inbound')
      expect(args).not.toContain('--setenv')
    }
  })

  it('RUN-17: an inbound id becomes a folder name of letters, digits, "-" and "_", 24 at most', () => {
    expect(inboundFolderName('a1b2c3d4e5f6')).toBe('a1b2c3d4e5f6')
    expect(inboundFolderName('../../etc/passwd')).toBe('etcpasswd')
    expect(inboundFolderName('s1:task:3')).toBe('s1task3')
    expect(inboundFolderName('x'.repeat(40))).toBe('x'.repeat(24))
    expect(() => inboundFolderName('')).toThrow('An inbound socket needs an id')
    expect(() => inboundFolderName('../..')).toThrow('An inbound socket needs an id')
  })
})

describe('macOS (sandbox-exec)', () => {
  it('denies writes outside the session paths, hides secrets and allows only the proxy in limited mode', () => {
    const input: SandboxPlanInput = { ...base, backend: 'sandbox-exec', network: 'limited', egress: { kind: 'tcp', port: 40123 } }
    const profile = buildSeatbeltProfile(input)
    expect(profile).toContain('(deny file-write*)')
    expect(profile).toContain('(allow file-write* (subpath "/home/me/project") (subpath "/home/me/.nexgile/workspaces/w/sessions/s") (subpath "/tmp/nxsbx-s/tmp"))')
    expect(profile).toContain('(deny file-read* file-write* (subpath "/home/me/.nexgile") (subpath "/home/me/project/.ssh") (literal "/home/me/.netrc"))')
    // The session inside the hidden config folder is reopened after the deny
    expect(profile.indexOf('(allow file-read* (subpath "/home/me/.nexgile/workspaces/w")')).toBeGreaterThan(profile.indexOf('(deny file-read*'))
    expect(profile).toContain('(deny network-outbound (remote ip "*:*"))')
    expect(profile).toContain('(allow network-outbound (remote ip "localhost:40123"))')
    // on a person's own Mac nothing else that listens there is open
    expect(profile.split('\n').filter(line => line.includes('network'))).toHaveLength(2)
    const plan = buildSandboxPlan(input)
    expect(plan.file).toBe('sandbox-exec')
    expect(plan.env.HTTPS_PROXY).toBe('http://127.0.0.1:40123')
    // where a program in Swift finds room for what its compiler keeps: a folder that may be written
    expect(plan.env).toMatchObject({ TMPDIR: '/tmp/nxsbx-s/tmp', CLANG_MODULE_CACHE_PATH: '/tmp/nxsbx-s/tmp/clang-modules', xcrun_nocache: '1' })
  })

  it("opens localhost on a company's Mac, but for the runner's own ports, and the chat's own way out counts last (MCH-11)", () => {
    const network = (more: Partial<SandboxPlanInput>) => buildSeatbeltProfile({ ...base, backend: 'sandbox-exec', ownMac: { closedPorts: [4100, 40123], rules: [] }, ...more }).split('\n').filter(line => line.includes('network'))
    expect(network({ network: 'limited', egress: { kind: 'tcp', port: 40123 } })).toEqual([
      '(deny network-outbound (remote ip "*:*"))', '(allow network-outbound (remote ip "localhost:*"))', '(deny network-outbound (remote ip "localhost:4100") (remote ip "localhost:40123"))', '(allow network-outbound (remote ip "localhost:40123"))',
    ])
    expect(network({ network: 'limited', egress: { kind: 'tcp', port: 40123 }, ownMac: { closedPorts: [], rules: [] } })).toHaveLength(3)
    // no network is no network
    expect(network({ network: 'blocked' })).toEqual(['(deny network-outbound (remote ip "*:*"))'])
    expect(network({ network: 'open' })).toEqual([])
  })

  it('names the ports of the runner itself', () => {
    expect(ownLocalPorts({ NEXGILE_RPC_PORT: '4001', NEXGILE_HEALTH_PORT: '4002', NEXGILE_EGRESS_BROWSE_PORT: '', NEXGILE_PLATFORM_URL: 'http://127.0.0.1:4003', HTTPS_PROXY: 'http://127.0.0.1:4004', HTTP_PROXY: 'http://127.0.0.1:4004' })).toEqual([4001, 4002, 4003, 4004])
    expect(ownLocalPorts({ NEXGILE_RPC_PORT: 'x', NEXGILE_PLATFORM_URL: 'https://app.example.test:8443', HTTPS_PROXY: 'not an address', HTTP_PROXY: 'http://localhost' })).toEqual([])
  })

  it('says of the folders on the way to an open one in a hidden one that they are there, and nothing of what is in them', () => {
    const profile = (readable: string[]) => buildSeatbeltProfile({ ...base, backend: 'sandbox-exec', readable, writable: ['/home/me/project'], hidden: [{ path: '/home/me/.nexgile', isDirectory: true }] }, p => p).split('\n')
    expect(profile(['/home/me/.nexgile/worktrees/shop/apps/web']).at(-1)).toBe('(allow file-read-metadata (literal "/home/me/.nexgile/worktrees/shop/apps") (literal "/home/me/.nexgile/worktrees/shop") (literal "/home/me/.nexgile/worktrees") (literal "/home/me/.nexgile"))')
    expect(profile([]).at(-1)).toBe('(deny file-read* file-write* (subpath "/home/me/.nexgile"))')
  })

  it('closes on a company\'s Mac what this macOS knows of the ways out of the sandbox, as the last rules, whatever the network is', () => {
    for (const network of ['open', 'limited', 'blocked'] as const) {
      const lines = buildSeatbeltProfile({ ...base, backend: 'sandbox-exec', network, ownMac: { closedPorts: [], rules: CLOSED_ON_OWN_MAC } }).split('\n')
      expect(lines.slice(-CLOSED_ON_OWN_MAC.length)).toEqual([...CLOSED_ON_OWN_MAC])
      expect(buildSeatbeltProfile({ ...base, backend: 'sandbox-exec', network })).not.toMatch(/file-mount|job-creation|lsopen/)
    }
  })

  it('open network adds no network rules', () => {
    expect(buildSeatbeltProfile({ ...base, backend: 'sandbox-exec' })).not.toContain('network')
  })

  // DSK-12: Seatbelt matches resolved paths, and on macOS the temp folder (/var/folders/…) is /private/var/folders/…
  it('names the resolved path of each path next to it', () => {
    const resolvePath = (p: string) => p.startsWith('/var/') || p.startsWith('/tmp/') ? `/private${p}` : p
    const profile = buildSeatbeltProfile({
      ...base,
      backend: 'sandbox-exec',
      cwd: '/var/folders/xy/T/project',
      writable: ['/var/folders/xy/T/project', '/home/me/.nexgile/workspaces/w/sessions/s'],
      hidden: [{ path: '/var/folders/xy/T/project/.ssh', isDirectory: true }, { path: '/home/me/.netrc', isDirectory: false }],
    }, resolvePath)
    expect(profile).toContain('(allow file-write* (subpath "/var/folders/xy/T/project") (subpath "/private/var/folders/xy/T/project") (subpath "/home/me/.nexgile/workspaces/w/sessions/s") (subpath "/tmp/nxsbx-s/tmp") (subpath "/private/tmp/nxsbx-s/tmp"))')
    expect(profile).toContain('(deny file-read* file-write* (subpath "/var/folders/xy/T/project/.ssh") (subpath "/private/var/folders/xy/T/project/.ssh") (literal "/home/me/.netrc"))')
  })

  it('keeps a path that does not exist as it is, and reads links on disk', () => {
    expect(seatbeltPaths('/no/such/folder/anywhere')).toEqual(['/no/such/folder/anywhere'])
    if (process.platform === 'win32') return // a link needs Developer Mode or an elevated shell there; Seatbelt is macOS only
    const root = mkdtempSync(join(tmpdir(), 'nx-seatbelt-'))
    try {
      const real = join(root, 'real')
      mkdirSync(real)
      symlinkSync(real, join(root, 'link'))
      expect(seatbeltPaths(join(root, 'link'))).toEqual([join(root, 'link'), realpathSync(real)])
      const resolvedRoot = realpathSync(root)
      expect(seatbeltPaths(resolvedRoot)).toEqual([resolvedRoot])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('Windows (WSL2)', () => {
  it('translates drive paths', () => {
    expect(toWslPath('C:\\Users\\Me\\Project')).toBe('/mnt/c/Users/Me/Project')
    expect(toWslPath('D:\\')).toBe('/mnt/d')
  })

  it('runs the command under bubblewrap in the Linux VM; limited falls back to blocked', () => {
    const plan = buildSandboxPlan({
      ...base,
      backend: 'wsl',
      cwd: 'C:\\Users\\Me\\Project',
      writable: ['C:\\Users\\Me\\Project'],
      readable: [],
      hidden: [{ path: 'C:\\Users\\Me\\.ssh', isDirectory: true }],
      tmpDir: 'C:\\Users\\Me\\AppData\\Local\\Temp\\nxsbx\\tmp',
      network: 'limited',
    })
    expect(plan.file).toBe('wsl.exe')
    expect(plan.args.slice(0, 4)).toEqual(['--cd', '/mnt/c/Users/Me/Project', '--exec', 'bwrap'])
    const joined = plan.args.join(' ')
    expect(joined).toContain('--bind /mnt/c/Users/Me/Project /mnt/c/Users/Me/Project')
    expect(joined).toContain('--tmpfs /mnt/c/Users/Me/.ssh')
    expect(plan.args).toContain('--unshare-net')
    expect(plan.env.NEXGILE_SANDBOX_NETWORK).toBe('blocked')
    expect(plan.env.WSLENV).toContain('NEXGILE_SANDBOX_NETWORK/u')
  })
})

describe('status', () => {
  it('says why commands are not sandboxed', () => {
    const settings = normalizeSandboxSettings({ enabled: true })
    expect(statusFor(settings, { kind: 'bwrap', supportsLimitedNetwork: true })).toMatchObject({ active: true, network: 'open' })
    expect(statusFor({ ...settings, enabled: false }, { kind: 'bwrap', supportsLimitedNetwork: true })).toMatchObject({ active: false, enabled: false })
    expect(statusFor({ ...settings, requireSandbox: true }, { kind: null, supportsLimitedNetwork: false, reason: 'no bwrap' })).toMatchObject({ active: false, refusing: true, reason: 'no bwrap' })
    expect(statusFor({ ...settings, network: 'limited' }, { kind: 'wsl', supportsLimitedNetwork: false })).toMatchObject({ active: true, network: 'blocked' })
  })

  it('hides credential folders and the app data folder', () => {
    const paths = sensitivePaths('/home/me', 'linux', '/home/me/.nexgile')
    for (const p of ['/home/me/.nexgile', '/home/me/.ssh', '/home/me/.aws', '/home/me/.config/@nexgile', '/home/me/.local/share/keyrings']) {
      expect(paths).toContain(p)
    }
  })
})

describe('Claude Agent SDK Bash', () => {
  const fakeSandbox = {
    getEgressProxyPort: async () => 41000,
    pathPolicy: (cwd: string) => ({ writable: [cwd, '/s/session'], hidden: ['/home/me/.ssh'] }),
  }
  const on = normalizeSandboxSettings({ enabled: true, network: 'limited' })
  const linux = { kind: 'bwrap' as const, supportsLimitedNetwork: true }

  it('is sandboxed, and fails loudly rather than falling back, where the SDK can sandbox', async () => {
    const plan = await planClaudeSdkSandbox(fakeSandbox, ['/work'], on, { ...linux, claudeSdk: { supported: true } })
    expect(plan.disableBash).toBe(false)
    expect(plan.sandbox).toMatchObject({
      enabled: true,
      failIfUnavailable: true,
      allowUnsandboxedCommands: false,
      network: { httpProxyPort: 41000 },
      filesystem: { allowWrite: ['/work', '/s/session'], denyRead: ['/home/me/.ssh'] },
    })
  })

  it('has no Bash tool where the SDK cannot sandbox it (Linux without socat, Windows)', async () => {
    const plan = await planClaudeSdkSandbox(fakeSandbox, ['/work'], on, { ...linux, claudeSdk: { supported: false, reason: 'needs socat' } })
    expect(plan).toEqual({ disableBash: true, reason: 'needs socat' })
  })

  it('follows the Pi rules when there is no sandbox at all, and does nothing when off', async () => {
    const none = { kind: null, supportsLimitedNetwork: false, reason: 'no bwrap' }
    expect(await planClaudeSdkSandbox(fakeSandbox, ['/work'], on, none)).toEqual({ disableBash: false, reason: 'no bwrap' })
    expect(await planClaudeSdkSandbox(fakeSandbox, ['/work'], { ...on, requireSandbox: true }, none)).toEqual({ disableBash: true, reason: 'no bwrap' })
    expect(await planClaudeSdkSandbox(fakeSandbox, ['/work'], normalizeSandboxSettings({}), linux)).toEqual({ disableBash: false })
  })

  describe('whether the SDK can sandbox Bash on Linux (two probes inside a working bubblewrap)', () => {
    const ok = { ok: true, output: '' }
    // What `unshare --user --map-root-user true` says inside bubblewrap on GitHub's ubuntu-latest (Ubuntu 26.04),
    // where AppArmor gives a user namespace inside bubblewrap's no capabilities
    const restricted = { ok: false, output: 'unshare: write failed /proc/self/setgroups: Permission denied' }

    it('socat and a user namespace inside the sandbox: supported', () => {
      expect(claudeSdkSupportOnLinux(ok, ok)).toEqual({ supported: true })
    })

    it('no socat: not supported, and the reason says to install it', () => {
      const r = claudeSdkSupportOnLinux({ ok: false }, ok)
      expect(r.supported).toBe(false)
      expect(r.reason).toContain('also needs socat')
    })

    it('AppArmor keeps a user namespace inside the sandbox from working: not supported, and the reason names the cause', () => {
      const r = claudeSdkSupportOnLinux(ok, restricted)
      expect(r.supported).toBe(false)
      expect(r.reason).toContain('(unshare: write failed /proc/self/setgroups: Permission denied)')
      expect(r.reason).toContain('AppArmor')
      expect(r.reason).toContain('Claude sessions have no Bash tool while the sandbox is on')
      // Settings shows the reason as is
      expect(statusFor(on, { ...linux, claudeSdk: r })).toMatchObject({ active: true, reason: r.reason })
    })

    it('no unshare on the system tells nothing, so the SDK keeps its Bash tool', () => {
      for (const output of ['bwrap: execvp unshare: No such file or directory', 'unshare: not found']) {
        expect(claudeSdkSupportOnLinux(ok, { ok: false, output })).toEqual({ supported: true })
      }
    })

    it('socat missing wins over the namespace, since installing socat is the first step', () => {
      expect(claudeSdkSupportOnLinux({ ok: false }, restricted).reason).toContain('also needs socat')
    })

    it('a namespace failure that says nothing still gives a reason', () => {
      expect(claudeSdkSupportOnLinux(ok, { ok: false, output: '' }).reason).toContain('(no reason given)')
    })
  })

  it('Settings explains when Claude sessions have no Bash tool', () => {
    const status = statusFor(on, { ...linux, claudeSdk: { supported: false, reason: 'needs socat' } })
    expect(status).toMatchObject({ active: true, reason: 'needs socat' })
  })
})

describe('proxyEnv', () => {
  it('lets Go take a module from its repository when its proxy sends it to a host that is not allowed', () => {
    // `|` falls back after any error, Go's own default (`,`) only after "not found"
    expect(proxyEnv('http://127.0.0.1:3128', {}).GOPROXY).toBe('https://proxy.golang.org|direct')
    expect(proxyEnv('http://127.0.0.1:3128', { GOPROXY: 'https://goproxy.example.test' }).GOPROXY).toBe('https://goproxy.example.test')
  })
})

describe('javaProxyOptions', () => {
  it("names the proxy for both schemes, not for this computer, and keeps the command's own options last", () => {
    const options = javaProxyOptions('http://127.0.0.1:40123', '-Xmx1g -Dhttps.proxyPort=8080').split(' ')
    expect(options.slice(0, 5)).toEqual(['-Dhttp.proxyHost=127.0.0.1', '-Dhttp.proxyPort=40123', '-Dhttps.proxyHost=127.0.0.1', '-Dhttps.proxyPort=40123', '-Dhttp.nonProxyHosts=localhost|127.*|[::1]'])
    expect(options.slice(-2)).toEqual(['-Xmx1g', '-Dhttps.proxyPort=8080'])
    expect(javaProxyOptions('http://127.0.0.1:3128')).toEndWith('useSystemProperties=true')
  })
})

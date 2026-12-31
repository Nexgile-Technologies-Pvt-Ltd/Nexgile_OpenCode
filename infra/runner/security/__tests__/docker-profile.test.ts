/**
 * RUN-09 M1 against a real Docker host: a container started with dockerRunArgs() runs the engine's own
 * bubblewrap probe (detectSandboxBackend, packages/shared/src/sandbox/backends.ts) and gets `bwrap`, has no
 * capability, a seccomp filter and no_new_privs, gets EPERM or ENOSYS for the refused syscalls, and leaves the
 * container's mount table as it was after a sandbox.
 *
 * Needs Docker and an image with Bun 1.4.4 and bubblewrap whose user is 10001 (the runner image, or the
 * small one the cloud-runner workflow's security job builds): RUNNER_SECURITY_IMAGE=<image>. On a host with
 * AppArmor, load the profile first (sudo infra/runner/security/load-apparmor.sh). Skips with the reason
 * otherwise.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { chmodSync, mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { DEFAULT_SECCOMP_FILE, dockerHostProblems, dockerRunArgs } from '../docker-run-args.ts'

const REPO = join(import.meta.dir, '..', '..', '..', '..')
const BACKENDS = join(REPO, 'packages', 'shared', 'src', 'sandbox', 'backends.ts')
// backends.ts with everything it imports as one file, which a container reads at /probe/backends.ts
let probeDir = ''
const image = process.env.RUNNER_SECURITY_IMAGE ?? ''

function run(args: string[], timeout = 120_000): { code: number; out: string; err: string } {
  try {
    const result = Bun.spawnSync(args, { stdout: 'pipe', stderr: 'pipe', timeout })
    return { code: result.exitCode ?? -1, out: result.stdout.toString(), err: result.stderr.toString() }
  } catch (error) {
    return { code: -1, out: '', err: error instanceof Error ? error.message : String(error) }
  }
}

const info = run(['docker', 'info', '--format', '{{json .}}'])
const dockerInfo = info.code === 0 ? JSON.parse(info.out) as { SecurityOptions?: string[]; KernelVersion?: string; OperatingSystem?: string } : null
const hostAppArmor = Boolean(dockerInfo?.SecurityOptions?.some(option => option.startsWith('name=apparmor')))
const skipReason = !dockerInfo ? `Docker is not available (${info.err.trim().split('\n')[0] || 'docker info failed'})`
  : !image ? 'RUNNER_SECURITY_IMAGE is not set'
  : run(['docker', 'image', 'inspect', image]).code !== 0 ? `the image ${image} is not here`
  : ''
if (skipReason) console.log(`docker-profile: skipping the container checks: ${skipReason}`)

const network = `nexgile-run09-test-${process.pid}`

/** `docker run` with the profile's arguments, the engine's probe file and a command */
function inRunner(command: string[], extra: string[] = []): { code: number; out: string; err: string } {
  return run([
    'docker', 'run', '--rm',
    ...dockerRunArgs({ seccompFile: DEFAULT_SECCOMP_FILE, network }),
    '-v', `${join(probeDir, 'backends.ts')}:/probe/backends.ts:ro`,
    // A working folder uid 10001 can enter: a spawn from a folder it cannot open fails with EACCES
    '-w', '/tmp',
    ...extra,
    '--entrypoint', command[0]!, image, ...command.slice(1),
  ])
}

/** Syscall numbers for the refused calls, per architecture (asm/unistd_64.h and asm-generic/unistd.h) */
const SYSCALLS: Record<string, Record<string, number>> = {
  x64: { bpf: 321, perf_event_open: 298, keyctl: 250, add_key: 248, request_key: 249, kexec_load: 246, kexec_file_load: 320, init_module: 175, finit_module: 313, delete_module: 176, open_by_handle_at: 304, userfaultfd: 323, clone3: 435 },
  arm64: { bpf: 280, perf_event_open: 241, keyctl: 219, add_key: 217, request_key: 218, kexec_load: 104, kexec_file_load: 294, init_module: 105, finit_module: 273, delete_module: 106, open_by_handle_at: 265, userfaultfd: 282, clone3: 435 },
}

const SYSCALL_SCRIPT = `
import { dlopen, FFIType, read } from 'bun:ffi'
const table = ${JSON.stringify(SYSCALLS)}[process.arch]
const libc = dlopen('libc.so.6', {
  syscall: { args: [FFIType.i64, FFIType.i64, FFIType.i64, FFIType.i64, FFIType.i64, FFIType.i64, FFIType.i64], returns: FFIType.i64 },
  __errno_location: { args: [], returns: FFIType.ptr },
})
const out = {}
for (const [name, nr] of Object.entries(table)) {
  const ret = Number(libc.symbols.syscall(nr, 0, 0, 0, 0, 0, 0))
  out[name] = ret === -1 ? read.i32(libc.symbols.__errno_location(), 0) : ret
}
console.log(JSON.stringify(out))
`

describe.skipIf(Boolean(skipReason))('a container started with dockerRunArgs()', () => {
  beforeAll(() => {
    probeDir = mkdtempSync(join(tmpdir(), 'run09-probe-'))
    const built = run([process.execPath, 'build', '--target=bun', BACKENDS, '--outfile', join(probeDir, 'backends.ts')])
    if (built.code !== 0) throw new Error(`bun build: ${built.err}`)
    chmodSync(probeDir, 0o755)
    run(['docker', 'network', 'rm', network])
    const created = run(['docker', 'network', 'create', '--internal', network])
    if (created.code !== 0) throw new Error(`docker network create: ${created.err}`)
    console.log(`docker-profile: host kernel ${dockerInfo?.KernelVersion}, ${dockerInfo?.OperatingSystem}, AppArmor ${hostAppArmor ? 'on' : 'off'}`)
  })
  afterAll(() => {
    run(['docker', 'network', 'rm', network])
    rmSync(probeDir, { recursive: true, force: true })
  })

  it('passes the engine\'s bubblewrap probe (detectSandboxBackend gives bwrap)', () => {
    const result = inRunner(['bun', '-e', 'const { detectSandboxBackend } = await import("/probe/backends.ts"); console.log(JSON.stringify(await detectSandboxBackend("linux")))'])
    expect(result.err.trim()).toBe('')
    const backend = JSON.parse(result.out.trim().split('\n').pop()!) as { kind: string | null; reason?: string }
    expect(backend.reason).toBeUndefined()
    expect(backend.kind).toBe('bwrap')
  })

  it('runs as uid 10001 with no capability, no_new_privs, a seccomp filter and, where the host has it, the AppArmor profile', () => {
    const result = inRunner(['sh', '-c', 'grep -E "^(Uid|Gid|CapEff|CapBnd|CapPrm|NoNewPrivs|Seccomp):" /proc/self/status; echo "attr: $(cat /proc/self/attr/current 2>/dev/null)"'])
    expect(result.code).toBe(0)
    const fields = Object.fromEntries(result.out.trim().split('\n').map(line => line.split(/:\s*/, 2) as [string, string]))
    expect(fields.Uid!.split(/\s+/)[0]).toBe('10001')
    expect(fields.Gid!.split(/\s+/)[0]).toBe('10001')
    for (const set of ['CapEff', 'CapBnd', 'CapPrm']) expect(fields[set], set).toBe('0000000000000000')
    expect(fields.NoNewPrivs).toBe('1')
    expect(fields.Seccomp).toBe('2')
    if (hostAppArmor) expect(fields.attr).toBe('nexgile-runner (enforce)')
    else console.log('docker-profile: the host has no AppArmor, so the profile is not applied here (development only)')
  })

  it('has a read-only root, an executable /tmp and a noexec /run/nexgile', () => {
    const result = inRunner(['sh', '-c', 'touch /etc/x 2>/dev/null && echo root-writable; printf "#!/bin/sh\\necho tmp-exec\\n" > /tmp/t && chmod +x /tmp/t && /tmp/t; cp /tmp/t /run/nexgile/t && /run/nexgile/t 2>/dev/null || echo run-noexec'])
    expect(result.out.trim().split('\n')).toEqual(['tmp-exec', 'run-noexec'])
  })

  it('gets EPERM for the refused syscalls and ENOSYS for clone3', () => {
    const result = inRunner(['bun', '-e', SYSCALL_SCRIPT])
    expect(result.err.trim()).toBe('')
    const errnos = JSON.parse(result.out.trim()) as Record<string, number>
    const EPERM = 1
    const ENOSYS = 38
    for (const [name, errno] of Object.entries(errnos)) expect(errno, name).toBe(name === 'clone3' ? ENOSYS : EPERM)
  })

  it('keeps a sandbox\'s mounts inside its own namespace', () => {
    // The sandbox must start: a bwrap that fails also leaves the mount table as it was
    const script = 'before=$(md5sum < /proc/self/mountinfo); bwrap --die-with-parent --unshare-all --ro-bind / / --dev /dev --proc /proc --tmpfs /tmp --tmpfs /mnt -- sh -c "grep -q \' /mnt \' /proc/self/mountinfo && echo sandbox-ran"; echo "status=$?"; after=$(md5sum < /proc/self/mountinfo); [ "$before" = "$after" ] && echo unchanged'
    const result = inRunner(['sh', '-c', script])
    expect(result.err.trim()).toBe('')
    expect(result.out.trim().split('\n')).toEqual(['sandbox-ran', 'status=0', 'unchanged'])
  })

  it('runs the sandbox the engine builds (buildSandboxPlan): its folder writable, the rest read-only, hidden paths empty, no network', () => {
    // /data stands in for the provider's volume (the provider mounts it, dockerRunArgs does not)
    const script = `
      import { buildSandboxPlan } from '/probe/backends.ts'
      import { mkdirSync, readFileSync, writeFileSync } from 'fs'
      import { spawnSync } from 'child_process'
      for (const dir of ['/data/work', '/data/ro', '/data/hidden', '/data/tmp']) mkdirSync(dir, { recursive: true })
      writeFileSync('/data/hidden/secret', 'secret')
      writeFileSync('/data/hidden-file', 'secret')
      writeFileSync('/data/tmp/left-outside', 'x')
      const inner = [
        'echo inside > /data/work/out && echo "work=$(cat /data/work/out)"',
        'if (echo x > /data/ro/x) 2>/dev/null; then echo ro=writable; else echo ro=read-only; fi',
        'if (echo x > /etc/x) 2>/dev/null; then echo root=writable; else echo root=read-only; fi',
        'echo "hidden-dir=$(ls -A /data/hidden | wc -l)"',
        // bwrap's --ro-bind adds nodev, so the /dev/null over a hidden file reads as "Permission denied", not
        // as empty (its docs say empty); the secret stays out either way
        'echo "hidden-file=$(cat /data/hidden-file 2>/dev/null)"',
        'echo "tmp=$(ls -A /tmp)"',
        'echo "net=$(tail -n +3 /proc/net/dev | cut -d: -f1 | tr -d " " | tr "\\\\n" " ")"',
        // Its own PID namespace: process 1 is bwrap, not the container's bun
        'echo "pid1=$(cat /proc/1/comm)"',
        'echo "cwd=$(pwd)"',
      ].join('; ')
      const plan = buildSandboxPlan({
        backend: 'bwrap', file: 'sh', args: ['-c', inner], cwd: '/data/work', writable: ['/data/work'], readable: ['/data/ro'],
        hidden: [{ path: '/data/hidden', isDirectory: true }, { path: '/data/hidden-file', isDirectory: false }],
        tmpDir: '/data/tmp', network: 'blocked',
      })
      const run = spawnSync(plan.file, plan.args, { env: { ...process.env, ...plan.env }, encoding: 'utf8' })
      console.log(JSON.stringify({ code: run.status, out: run.stdout, err: run.stderr, after: readFileSync('/data/work/out', 'utf8').trim() }))
    `
    const result = inRunner(['bun', '-e', script], ['--tmpfs', '/data:rw,exec,nosuid,nodev,size=16m,uid=10001,gid=10001'])
    expect(result.err.trim()).toBe('')
    const sandbox = JSON.parse(result.out.trim().split('\n').pop()!) as { code: number; out: string; err: string; after: string }
    expect(sandbox.err.trim()).toBe('')
    expect(sandbox.code).toBe(0)
    const fields = Object.fromEntries(sandbox.out.trim().split('\n').map(line => line.split(/=(.*)/s, 2) as [string, string]))
    expect(fields).toEqual({
      work: 'inside', ro: 'read-only', root: 'read-only', 'hidden-dir': '0', 'hidden-file': '',
      // The session's own temp folder is /tmp inside
      tmp: 'left-outside', net: 'lo ', pid1: 'bwrap', cwd: '/data/work',
    })
    // The write reached the real folder
    expect(sandbox.after).toBe('inside')
  })

  it('cannot mount outside a user namespace', () => {
    const result = inRunner(['sh', '-c', 'mount -t tmpfs none /mnt 2>&1; echo "exit $?"'])
    expect(result.out).toMatch(/exit (1|32)/)
    expect(result.out).not.toContain('exit 0')
  })

  it('is on a host the profile accepts for this environment', () => {
    const scope = inRunner(['sh', '-c', 'cat /proc/sys/kernel/yama/ptrace_scope 2>/dev/null || echo none']).out.trim()
    const yamaPtraceScope = scope === 'none' ? null : Number(scope)
    console.log(`docker-profile: kernel.yama.ptrace_scope ${scope}`)
    expect(dockerHostProblems(dockerInfo!, process.env.NEXGILE_ENV ?? 'development', undefined, { yamaPtraceScope })).toEqual([])
  })
})

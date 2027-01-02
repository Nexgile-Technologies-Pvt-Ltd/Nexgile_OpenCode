/**
 * RUN-09 step 5: the limits the runner puts on the processes it starts (process-limits.ts, bin/limit-run).
 *
 * The pure rules run everywhere. The spawn checks need Linux with `prlimit` and `nice` (util-linux), and skip
 * with a printed reason without them.
 */
import { describe, expect, it } from 'bun:test'
import { spawn, spawnSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { CONTAINERS_LIMITS } from '@nexgile/shared/protocol'
import {
  AGENT_EXTRA_PIDS,
  AGENT_OOM_SCORE_ADJ,
  COMMAND_NICE,
  COMMAND_OOM_SCORE_ADJ,
  LIMIT_RUN,
  MIN_COMMAND_NPROC,
  NPROC_ENV,
  NPROC_WITHOUT_PID_LIMIT,
  OOM_STEP,
  PIDS_LIMIT_ENV,
  PIDS_MAX_FILES,
  RUNNER_RESERVED_PIDS,
  SANDBOX_NPROC_ENV,
  SANDBOX_OWN_NPROC_ENV,
  SERVICE_OOM_SCORE_ADJ,
  commandLimits,
  commandWrapper,
  countsInNamespaces,
  limitedArgv,
  readNprocHardLimit,
  readPidsMax,
  readProcessLimits,
  readUserTasks,
  sharesHostUids,
} from '../process-limits'

const LIMIT_RUN_FILE = join(import.meta.dir, '../../bin/limit-run')

function fakeFiles(files: Record<string, string>) {
  return (path: string): string => {
    if (path in files) return files[path]!
    const error = new Error(`ENOENT: ${path}`) as NodeJS.ErrnoException
    error.code = 'ENOENT'
    throw error
  }
}

const LIMITS_TEXT = (soft: string, hard: string) =>
  [
    'Limit                     Soft Limit           Hard Limit           Units     ',
    'Max cpu time              unlimited            unlimited            seconds   ',
    `Max processes             ${soft.padEnd(20)} ${hard.padEnd(20)} processes `,
    'Max open files            1048576              1048576              files     ',
    '',
  ].join('\n')

describe('readPidsMax', () => {
  it('reads cgroup v2 first', () => {
    expect(readPidsMax(fakeFiles({ '/sys/fs/cgroup/pids.max': '2048\n', '/sys/fs/cgroup/pids/pids.max': '99\n' }))).toEqual({ value: 2048, file: '/sys/fs/cgroup/pids.max' })
  })

  it('falls back to cgroup v1', () => {
    expect(readPidsMax(fakeFiles({ '/sys/fs/cgroup/pids/pids.max': '4096\n' }))).toEqual({ value: 4096, file: '/sys/fs/cgroup/pids/pids.max' })
  })

  it('reports max when the provider set no limit', () => {
    expect(readPidsMax(fakeFiles({ '/sys/fs/cgroup/pids.max': 'max\n' }))).toEqual({ value: 'max', file: '/sys/fs/cgroup/pids.max' })
  })

  it('returns null when no file can be read', () => {
    expect(readPidsMax(fakeFiles({}))).toEqual({ value: null })
  })

  it('skips a file whose text is neither a number nor max', () => {
    expect(readPidsMax(fakeFiles({ '/sys/fs/cgroup/pids.max': 'garbage', '/sys/fs/cgroup/pids/pids.max': '512' }))).toEqual({ value: 512, file: '/sys/fs/cgroup/pids/pids.max' })
    expect(readPidsMax(fakeFiles({ '/sys/fs/cgroup/pids.max': '-5' }))).toEqual({ value: null })
    expect(readPidsMax(fakeFiles({ '/sys/fs/cgroup/pids.max': '' }))).toEqual({ value: null })
  })

  it('lists the v2 file before the v1 file', () => {
    expect(PIDS_MAX_FILES).toEqual(['/sys/fs/cgroup/pids.max', '/sys/fs/cgroup/pids/pids.max'])
  })

  // OPS-11: a Kubernetes pod's PID limit is the pod's, above the container's cgroup (which reads max); the binding
  // passes the resource class's limit (kubernetes-host.ts PIDS_LIMIT_ENV, the same name)
  it("takes the runner host's NEXGILE_PIDS_LIMIT where the cgroup has none, and the lower of the two otherwise", () => {
    expect(PIDS_LIMIT_ENV).toBe('NEXGILE_PIDS_LIMIT')
    const v2 = '/sys/fs/cgroup/pids.max'
    expect(readPidsMax(fakeFiles({ [v2]: 'max\n' }), PIDS_MAX_FILES, { NEXGILE_PIDS_LIMIT: '1024' })).toEqual({ value: 1024, file: v2, host: 1024 })
    expect(readPidsMax(fakeFiles({}), PIDS_MAX_FILES, { NEXGILE_PIDS_LIMIT: ' 2048 ' })).toEqual({ value: 2048, host: 2048 })
    expect(readPidsMax(fakeFiles({ [v2]: '4096' }), PIDS_MAX_FILES, { NEXGILE_PIDS_LIMIT: '1024' })).toEqual({ value: 1024, file: v2, host: 1024 })
    expect(readPidsMax(fakeFiles({ [v2]: '512' }), PIDS_MAX_FILES, { NEXGILE_PIDS_LIMIT: '1024' })).toEqual({ value: 512, file: v2, host: 1024 })
    // Under a class limit, commands are capped 256 below it, with no problem to report
    const limits = commandLimits(readPidsMax(fakeFiles({ [v2]: 'max' }), PIDS_MAX_FILES, { NEXGILE_PIDS_LIMIT: '1024' }).value)
    expect(limits).toMatchObject({ nproc: 1024 - RUNNER_RESERVED_PIDS })
    expect(limits.problem).toBeUndefined()
  })

  it('ignores a NEXGILE_PIDS_LIMIT that is not a whole number from 1', () => {
    const v2 = '/sys/fs/cgroup/pids.max'
    for (const bad of ['', '0', '-5', '1.5', 'abc', '1e3', '0x10', '01024', '9999999999']) {
      expect([bad, readPidsMax(fakeFiles({ [v2]: 'max' }), PIDS_MAX_FILES, { NEXGILE_PIDS_LIMIT: bad })]).toEqual([bad, { value: 'max', file: v2 }])
    }
    expect(readPidsMax(fakeFiles({ [v2]: '300' }), PIDS_MAX_FILES, {})).toEqual({ value: 300, file: v2 })
  })
})

describe('readNprocHardLimit', () => {
  it('reads the hard column of Max processes', () => {
    expect(readNprocHardLimit(fakeFiles({ '/proc/self/limits': LIMITS_TEXT('500', '700') }))).toBe(700)
  })

  it('reads unlimited', () => {
    expect(readNprocHardLimit(fakeFiles({ '/proc/self/limits': LIMITS_TEXT('unlimited', 'unlimited') }))).toBe('unlimited')
  })

  it('returns null without the file or the line', () => {
    expect(readNprocHardLimit(fakeFiles({}))).toBeNull()
    expect(readNprocHardLimit(fakeFiles({ '/proc/self/limits': 'Limit Soft Hard\n' }))).toBeNull()
  })

  it('reads another process by pid', () => {
    expect(readNprocHardLimit(fakeFiles({ '/proc/42/limits': LIMITS_TEXT('10', '10') }), 42)).toBe(10)
  })
})

describe('commandLimits', () => {
  it('leaves the runner 256 PIDs below the container limit', () => {
    const limits = commandLimits(2048)
    expect(limits).toEqual({ nproc: 2048 - RUNNER_RESERVED_PIDS, agentNproc: 2048 - RUNNER_RESERVED_PIDS + AGENT_EXTRA_PIDS, nice: COMMAND_NICE, oomScoreAdj: COMMAND_OOM_SCORE_ADJ })
    expect(limits.nproc).toBe(1792)
    expect(limits.agentNproc).toBe(1920)
    expect(limits.problem).toBeUndefined()
  })

  it('uses 768 and names the problem when the container has no PID limit', () => {
    const limits = commandLimits('max')
    expect(limits.nproc).toBe(NPROC_WITHOUT_PID_LIMIT)
    expect(limits.nproc).toBe(768)
    expect(limits.problem).toContain('no PID limit')
  })

  it('uses 768 and names the problem when the limit cannot be read', () => {
    const limits = commandLimits(null)
    expect(limits.nproc).toBe(768)
    expect(limits.problem).toContain('could not be read')
  })

  it('applies the cap exactly at the smallest useful size', () => {
    expect(commandLimits(RUNNER_RESERVED_PIDS + MIN_COMMAND_NPROC)).toEqual({ nproc: MIN_COMMAND_NPROC, agentNproc: MIN_COMMAND_NPROC + 128, nice: 10, oomScoreAdj: 1000 })
  })

  it('gives commands half of a limit too small to leave the runner 256', () => {
    const limits = commandLimits(RUNNER_RESERVED_PIDS + MIN_COMMAND_NPROC - 1)
    expect(limits.nproc).toBe(Math.floor((RUNNER_RESERVED_PIDS + MIN_COMMAND_NPROC - 1) / 2))
    expect(limits.problem).toContain('leaves less than')
    expect(commandLimits(100).nproc).toBe(50)
    expect(commandLimits(1).nproc).toBe(1)
    expect(commandLimits(0).nproc).toBe(1)
  })

  it('never goes above the runner own hard limit', () => {
    expect(commandLimits(2048, 1000).nproc).toBe(1000)
    expect(commandLimits('max', 500).nproc).toBe(500)
    expect(commandLimits(2048, 5000).nproc).toBe(1792)
    expect(commandLimits(2048, 'unlimited').nproc).toBe(1792)
    expect(commandLimits(2048, null).nproc).toBe(1792)
  })

  it('without a PID limit, gives commands 768 above what the user id already runs', () => {
    // A developer's host runner: a desktop session's browsers alone can hold more than 768 threads
    const none = commandLimits(null, 63_000, 2_400)
    expect(none.nproc).toBe(2_400 + NPROC_WITHOUT_PID_LIMIT)
    expect(none.problem).toBe('the container\'s PID limit could not be read (no pids.max): commands get 768 processes above the 2400 this user id already runs')
    const max = commandLimits('max', 'unlimited', 40)
    expect(max.nproc).toBe(808)
    expect(max.problem).toContain('above the 40 this user id already runs')
    expect(commandLimits('max', 3_000, 2_400).nproc).toBe(3_000)
  })

  it('leaves a container PID limit as it is, whatever the user id runs', () => {
    expect(commandLimits(2048, 'unlimited', 5_000)).toEqual({ nproc: 1792, agentNproc: 1920, nice: 10, oomScoreAdj: 1000 })
    expect(commandLimits(100, 'unlimited', 5_000).nproc).toBe(50)
  })

  it('caps each sandbox by itself where workspaces share a machine, and nothing outside of them', () => {
    const shared = { counts: true }
    expect(commandLimits(2048, 'unlimited', 0, shared)).toEqual({ nproc: 4_194_304, agentNproc: 4_194_304, sandboxNproc: 1536, nice: 10, oomScoreAdj: 1000 })
    expect(commandLimits(4096, 'unlimited', 0, shared).sandboxNproc).toBe(3584)
    // a small workspace keeps most of its 768 for one command
    expect(commandLimits(1024, 'unlimited', 0, shared).sandboxNproc).toBe(576)
    expect(commandLimits(1024, 5_000, 0, shared)).toMatchObject({ nproc: 5_000, agentNproc: 5_000, sandboxNproc: 576 })
    expect(commandLimits(1024)).not.toHaveProperty('sandboxNproc')
  })

  it('leaves it to the limit of the container on a kernel that counts everybody together only', () => {
    expect(commandLimits(2048, 'unlimited', 0, { counts: false })).toEqual({ nproc: 4_194_304, agentNproc: 4_194_304, nice: 10, oomScoreAdj: 1000 })
    for (const kernel of ['5.14.0-570.el9.x86_64', '5.15.0-1034-aws', '6.1.0-28-amd64', '10.0.1']) expect(countsInNamespaces(kernel)).toBe(true)
    for (const kernel of ['5.13.19-2-pve', '5.4.0-150-generic', '4.18.0-553.el8_10.x86_64', '']) expect(countsInNamespaces(kernel)).toBe(false)
  })

  it('without a limit of the container there is none to share out', () => {
    expect(commandLimits('max', 'unlimited', 100, { counts: true })).toEqual(commandLimits('max', 'unlimited', 100))
  })
})

describe('a cap inside of a sandbox (MCH-9: many workspaces on one machine)', () => {
  // root is never held by it, so this is somebody without rights, whom no other program here is
  const nobody = process.getuid?.() === 0 ? { uid: 61_234, gid: 61_234 } : {}
  const run = (...argv: string[]) => spawnSync(argv[0]!, argv.slice(1), { encoding: 'utf8', cwd: '/', timeout: 20_000, ...nobody })
  // the namespaces that bubblewrap makes, which not every computer with these tests has
  const sandbox = ['unshare', '--user', '--map-current-user', '--pid', '--fork', '--mount-proc', '--']
  const capped = ['prlimit', '--nproc=60:60', 'sh', '-c']
  const canRun = process.platform === 'linux' && countsInNamespaces() && run(...sandbox, 'prlimit', '--version').status === 0

  it.skipIf(!canRun)('counts the processes of that sandbox, not those of the same user beside it, and holds a command that starts them without end', async () => {
    const beside = spawn('bash', ['-c', 'for i in {1..90}; do sleep 30 & done; echo there; wait'], { cwd: '/', stdio: ['ignore', 'pipe', 'ignore'], ...nobody, detached: true })
    try {
      await new Promise(resolve => beside.stdout.once('data', resolve))
      const one = '/bin/true && echo started'
      // as it was: the 90 beside it count, so nothing starts
      expect(run(...capped, one).stdout).toBe('')
      expect(run(...sandbox, ...capped, one).stdout).toBe('started\n')
      const many = run(...sandbox, ...capped, 'for i in $(seq 90); do sleep 1 > /dev/null & done; set -- /proc/[0-9]*; echo $#')
      // sh ends at the first one that it cannot start
      expect(many.stdout).toBe('')
      expect(many.stderr).toMatch(/fork/i)
    } finally {
      process.kill(-beside.pid!, 'SIGKILL')
    }
  }, 30_000)
})

describe('commandLimits: the agent subprocess cap (RUN-16)', () => {
  it("names the variable the session sandbox reads", async () => {
    const shared = await import('@nexgile/shared/sandbox')
    expect(SANDBOX_NPROC_ENV).toBe(shared.SANDBOX_NPROC_ENV)
    expect(SANDBOX_OWN_NPROC_ENV).toBe(shared.SANDBOX_OWN_NPROC_ENV)
  })

  it("keeps the agent's subprocess above its commands and below the runner's share", () => {
    for (const pidsMax of [2048, 4096, 512, RUNNER_RESERVED_PIDS + MIN_COMMAND_NPROC, 319, 100, 3, 1, 0]) {
      const limits = commandLimits(pidsMax)
      expect(limits.agentNproc).toBeGreaterThanOrEqual(limits.nproc)
      // The runner keeps PIDs above the agent's cap whenever the limit leaves room for both
      if (pidsMax - limits.nproc >= 2) expect(limits.agentNproc).toBeLessThan(Math.max(pidsMax, 1))
    }
    expect(commandLimits(100)).toMatchObject({ nproc: 50, agentNproc: 75 })
    expect(commandLimits(1)).toMatchObject({ nproc: 1, agentNproc: 1 })
    expect(commandLimits(0)).toMatchObject({ nproc: 1, agentNproc: 1 })
  })

  it('gives the agent 128 more without a PID limit', () => {
    expect(commandLimits('max', 'unlimited', 40)).toMatchObject({ nproc: 808, agentNproc: 808 + AGENT_EXTRA_PIDS })
    expect(commandLimits(null)).toMatchObject({ nproc: 768, agentNproc: 896 })
  })

  it("never goes above the runner's own hard limit, even when that leaves the agent no more than its commands", () => {
    expect(commandLimits(2048, 1850)).toMatchObject({ nproc: 1792, agentNproc: 1850 })
    expect(commandLimits(2048, 1000)).toMatchObject({ nproc: 1000, agentNproc: 1000 })
    expect(commandLimits('max', 3_000, 2_400)).toMatchObject({ nproc: 3_000, agentNproc: 3_000 })
  })
})

describe('readUserTasks', () => {
  const STATUS = (uid: number, threads: number | null) =>
    `Name:\tbun\nUmask:\t0022\nState:\tS (sleeping)\nUid:\t${uid}\t${uid + 1}\t${uid}\t${uid}\nGid:\t${uid}\t${uid}\t${uid}\t${uid}\n${threads === null ? '' : `Threads:\t${threads}\n`}`

  it('adds the threads of every process whose real user id matches', () => {
    const files = fakeFiles({
      '/proc/1/status': STATUS(0, 1),
      '/proc/20/status': STATUS(1000, 31),
      '/proc/21/status': STATUS(1000, 4),
      '/proc/22/status': STATUS(1001, 9),
      '/proc/23/status': STATUS(1000, null),
    })
    expect(readUserTasks(1000, files, () => ['1', '20', '21', '22', '23', 'self', 'sys', 'cpuinfo'])).toBe(31 + 4 + 1)
    expect(readUserTasks(1001, files, () => ['1', '20', '21', '22', '23'])).toBe(9)
    expect(readUserTasks(4242, files, () => ['1', '20'])).toBe(0)
  })

  it('reads the real user id, not the effective one', () => {
    // STATUS gives the effective id as uid + 1
    expect(readUserTasks(1001, fakeFiles({ '/proc/20/status': STATUS(1000, 3) }), () => ['20'])).toBe(0)
  })

  it('skips a process that ended while it was read', () => {
    expect(readUserTasks(1000, fakeFiles({ '/proc/20/status': STATUS(1000, 2) }), () => ['20', '21'])).toBe(2)
  })

  it('is null when /proc cannot be listed or there is no user id', () => {
    expect(readUserTasks(1000, fakeFiles({}), () => { throw new Error('ENOENT') })).toBeNull()
    expect(readUserTasks(null, fakeFiles({}), () => [])).toBeNull()
  })

  it('counts at least this process on Linux', () => {
    if (process.platform !== 'linux') {
      console.log('skip: /proc is Linux')
      return
    }
    expect(readUserTasks()).toBeGreaterThanOrEqual(1)
  })
})

describe('sharesHostUids', () => {
  it('is true in the initial user namespace (the whole range mapped onto itself)', () => {
    expect(sharesHostUids(fakeFiles({ '/proc/self/uid_map': '         0          0 4294967295\n' }))).toBe(true)
  })

  it('is false in a user namespace of its own (Kubernetes hostUsers: false, rootless Docker, userns-remap)', () => {
    expect(sharesHostUids(fakeFiles({ '/proc/self/uid_map': '         0     100000      65536\n' }))).toBe(false)
    expect(sharesHostUids(fakeFiles({ '/proc/self/uid_map': '     10001 1879113729          1\n' }))).toBe(false)
    // An identity map of part of the range, or more than one row, is a namespace too
    expect(sharesHostUids(fakeFiles({ '/proc/self/uid_map': '0 0 65536\n' }))).toBe(false)
    expect(sharesHostUids(fakeFiles({ '/proc/self/uid_map': '0 0 4294967295\n1 1 1\n' }))).toBe(false)
  })

  it('is null when the map cannot be read', () => {
    expect(sharesHostUids(fakeFiles({}))).toBeNull()
  })

  it('reads this process\'s own map on Linux', () => {
    if (process.platform !== 'linux') {
      console.log(`skip: /proc/self/uid_map is Linux only (this is ${process.platform})`)
      return
    }
    expect(typeof sharesHostUids()).toBe('boolean')
  })
})

describe('limitedArgv', () => {
  it('puts prlimit, nice and the OOM step in front of the command', () => {
    expect(limitedArgv(['bash', '-c', 'echo hi'], { nproc: 1792, nice: 10 })).toEqual([
      'prlimit',
      '--nproc=1792:1792',
      'nice',
      '-n',
      '10',
      'sh',
      '-c',
      OOM_STEP,
      'limit-run',
      'bash',
      '-c',
      'echo hi',
    ])
  })

  it('fails closed in the OOM step', () => {
    expect(OOM_STEP).toBe('echo 1000 > /proc/self/oom_score_adj || exit 125; exec "$@"')
  })

  it('refuses an empty command and a cap that is not a whole number from 1', () => {
    expect(() => limitedArgv([], { nproc: 10, nice: 10 })).toThrow('no command')
    for (const nproc of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => limitedArgv(['true'], { nproc, nice: 10 })).toThrow('whole number')
    }
  })
})

describe('commandWrapper', () => {
  const limits = { nproc: 100, nice: 10 }

  it('is off outside Linux', () => {
    expect(commandWrapper(limits, { platform: 'darwin' })).toEqual({ argv: null, reason: 'process limits need Linux (this is darwin)' })
    expect(commandWrapper(limits, { platform: 'win32' }).argv).toBeNull()
  })

  it('uses limit-run when the image has it', () => {
    expect(commandWrapper(limits, { platform: 'linux', isExecutable: path => path === LIMIT_RUN, which: () => null })).toEqual({ argv: [LIMIT_RUN, '--nproc=100'], via: 'limit-run' })
  })

  it("gives the agent's own process a lower score than its commands, in both ways", () => {
    expect(AGENT_OOM_SCORE_ADJ).toBeLessThan(COMMAND_OOM_SCORE_ADJ)
    expect(commandWrapper(limits, { platform: 'linux', oom: AGENT_OOM_SCORE_ADJ, isExecutable: path => path === LIMIT_RUN, which: () => null }).argv).toEqual([LIMIT_RUN, '--nproc=100', '--oom=500'])
    expect(commandWrapper(limits, { platform: 'linux', oom: AGENT_OOM_SCORE_ADJ, isExecutable: () => false, which: name => `/usr/bin/${name}` }).argv).toContain('echo 500 > /proc/self/oom_score_adj || exit 125; exec "$@"')
  })

  it('ends a command of any size before Docker with all its containers, and those before the runner', () => {
    expect(SERVICE_OOM_SCORE_ADJ + CONTAINERS_LIMITS.shareOfMemory * 1000).toBeLessThanOrEqual(COMMAND_OOM_SCORE_ADJ)
    expect(SERVICE_OOM_SCORE_ADJ).toBeGreaterThan(0)
  })

  it('falls back to the inline chain, with the tools by their path, when limit-run is missing', () => {
    const result = commandWrapper(limits, { platform: 'linux', isExecutable: () => false, which: name => (name === 'sh' ? '/bin/sh' : `/usr/bin/${name}`) })
    expect(result).toEqual({ argv: ['/usr/bin/prlimit', '--nproc=100:100', '/usr/bin/nice', '-n', '10', '/bin/sh', '-c', OOM_STEP, 'limit-run'], via: 'inline' })
  })

  it('refuses a cap that is not a whole number from 1', () => {
    expect(() => commandWrapper({ nproc: 0, nice: 10 }, { platform: 'linux', isExecutable: () => true })).toThrow('whole number')
  })

  for (const missing of ['prlimit', 'nice', 'sh']) {
    it(`names ${missing} when it is missing as well`, () => {
      const result = commandWrapper(limits, { platform: 'linux', isExecutable: () => false, which: name => (name === missing ? null : `/usr/bin/${name}`) })
      expect(result.argv).toBeNull()
      expect((result as { reason: string }).reason).toBe(`${LIMIT_RUN} is missing and ${missing} is not on PATH`)
    })
  }

  it('reads a different limit-run path', () => {
    expect(commandWrapper(limits, { platform: 'linux', limitRun: '/x/limit-run', isExecutable: path => path === '/x/limit-run' })).toEqual({ argv: ['/x/limit-run', '--nproc=100'], via: 'limit-run' })
  })
})

describe('readProcessLimits', () => {
  // A command name with spaces and parentheses, as /proc/<pid>/stat may hold
  const stat = (nice: number) => `1234 (my (odd) cmd) S 1 1234 1234 0 -1 4194560 100 0 0 0 1 2 0 0 20 ${nice} 1 0 100 1000 200 18446744073709551615`

  it('reads nice from field 19 after the command name', () => {
    const read = fakeFiles({ '/proc/1234/stat': stat(10), '/proc/1234/oom_score_adj': '1000\n', '/proc/1234/limits': LIMITS_TEXT('300', '300') })
    expect(readProcessLimits(1234, read)).toEqual({ nice: 10, oomScoreAdj: 1000, nproc: 300 })
  })

  it('reads a negative nice', () => {
    const read = fakeFiles({ '/proc/self/stat': stat(-5), '/proc/self/oom_score_adj': '-100', '/proc/self/limits': LIMITS_TEXT('unlimited', 'unlimited') })
    expect(readProcessLimits('self', read)).toEqual({ nice: -5, oomScoreAdj: -100, nproc: 'unlimited' })
  })

  it('gives null for what it cannot read', () => {
    expect(readProcessLimits(1, fakeFiles({}))).toEqual({ nice: null, oomScoreAdj: null, nproc: null })
    expect(readProcessLimits(1, fakeFiles({ '/proc/1/stat': 'nonsense', '/proc/1/oom_score_adj': 'x' }))).toEqual({ nice: null, oomScoreAdj: null, nproc: null })
  })

  it('reads this process on Linux', () => {
    if (process.platform !== 'linux') {
      console.log('skip: /proc needs Linux')
      return
    }
    const own = readProcessLimits()
    expect(Number.isInteger(own.nice)).toBe(true)
    expect(Number.isInteger(own.oomScoreAdj)).toBe(true)
    expect(own.nproc === 'unlimited' || typeof own.nproc === 'number').toBe(true)
  })
})

/** What a command reads about itself: nice, OOM score adjustment, soft and hard Max processes, and its arguments */
const SELF_REPORT =
  'set -- "$@"; n=$(cut -d" " -f19 /proc/self/stat); o=$(cat /proc/self/oom_score_adj); l=$(grep "^Max processes" /proc/self/limits | tr -s " " | cut -d" " -f3,4); printf "%s %s %s|%s\\n" "$n" "$o" "$l" "$*"'

/** `nobody`: as root the checks of what a command cannot undo run as this user id (the image runs as 10001) */
const UNPRIVILEGED_UID = 65534

/** Root may raise limits and lower its OOM score (CAP_SYS_RESOURCE), so as root the checks need setpriv */
function unprivilegedSkip(): string | null {
  if (process.getuid?.() !== 0) return null
  return Bun.which('setpriv') ? null : 'running as root without setpriv to drop to an unprivileged user id'
}

function asUnprivileged(argv: string[]): string[] {
  if (process.getuid?.() !== 0) return argv
  return ['setpriv', `--reuid=${UNPRIVILEGED_UID}`, `--regid=${UNPRIVILEGED_UID}`, '--clear-groups', '--', ...argv]
}

/** Processes whose real user id is `uid`, from /proc */
function processesOf(uid: number): number {
  let count = 0
  for (const entry of readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue
    try {
      const line = readFileSync(`/proc/${entry}/status`, 'utf8').split('\n').find(row => row.startsWith('Uid:'))
      if (line && Number(line.split(/\s+/)[1]) === uid) count++
    } catch {
      // gone meanwhile
    }
  }
  return count
}

/** Waits up to 3 s for `uid` to have no processes; false when it still has some */
function waitForNoProcesses(uid: number): boolean {
  const until = Date.now() + 3000
  while (processesOf(uid) > 0) {
    if (Date.now() > until) return false
    Bun.sleepSync(50)
  }
  return true
}

function canSpawnLimited(): string | null {
  if (process.platform !== 'linux') return 'process limits need Linux'
  for (const tool of ['prlimit', 'nice', 'sh']) if (!Bun.which(tool)) return `${tool} is not on PATH`
  return null
}

/**
 * Where the caps of the checks that run a command as this user id start (`room + offset`, offsets under 500),
 * or why there is no room. RLIMIT_NPROC counts every thread of the real user id across the kernel, and root of
 * the initial user namespace is exempt. As a normal user running the whole suite (GitHub's runner user) a cap
 * of 66 failed the command's own `$(...)` forks, so it printed nothing. So the caps sit 1000 under this
 * process's hard limit, which the user id cannot pass anyway, or 100000 above its threads when it has none.
 */
function capRoom(): number | string {
  const hard = readNprocHardLimit()
  const uid = process.getuid?.()
  if (hard === null || uid === undefined) return 'the hard Max processes limit cannot be read'
  const threads = readUserTasks(uid) ?? 0
  if (hard === 'unlimited') return threads + 100_000
  if (hard - 1000 < threads + 1000) return `user id ${uid} runs ${threads} threads, too close to its hard limit of ${hard}`
  return hard - 1000
}

/** The skip reason and the cap function of a describe block whose checks run commands as this user id */
function roomyCaps(): { skip: string | null; roomSkip: string | null; cap: (offset: number) => number } {
  const skip = canSpawnLimited()
  const room = skip ?? capRoom()
  return {
    skip,
    roomSkip: typeof room === 'string' ? room : null,
    cap: offset => (typeof room === 'number' ? room : 0) + offset,
  }
}

describe('limits applied to a real command', () => {
  const { skip, roomSkip, cap } = roomyCaps()

  it('the inline chain runs the command at nice 10, OOM score 1000 and the cap, with its arguments unchanged', () => {
    if (roomSkip) {
      console.log(`skip: ${roomSkip}`)
      return
    }
    const argv = limitedArgv(['sh', '-c', SELF_REPORT, 'self', 'a b', '$HOME', "it's"], { nproc: cap(321), nice: COMMAND_NICE })
    const run = spawnSync(argv[0]!, argv.slice(1), { encoding: 'utf8' })
    expect(run.status).toBe(0)
    expect(run.stdout.trim()).toBe(`10 1000 ${cap(321)} ${cap(321)}|a b $HOME it's`)
  })

  it('an unprivileged command cannot raise its cap, lower its nice or protect itself from the OOM killer', () => {
    const unprivileged = roomSkip ?? unprivilegedSkip()
    if (unprivileged) {
      console.log(`skip: ${unprivileged}`)
      return
    }
    const script = [
      `prlimit --pid $$ --nproc=${cap(201)}:${cap(201)} 2>/dev/null && echo raised-cap`,
      'renice -n 0 -p $$ >/dev/null 2>&1 && echo lowered-nice',
      'echo -1000 > /proc/self/oom_score_adj 2>/dev/null && echo protected',
      'echo "$(cut -d" " -f19 /proc/self/stat) $(cat /proc/self/oom_score_adj) done"',
    ].join('; ')
    const argv = asUnprivileged(limitedArgv(['sh', '-c', script], { nproc: cap(200), nice: 10 }))
    const run = spawnSync(argv[0]!, argv.slice(1), { encoding: 'utf8' })
    expect(run.status).toBe(0)
    expect(run.stdout.trim()).toBe('10 1000 done')
  })

  // Waits up to 3 s for the user id to be empty before the run and again after it: a process that ended stays
  // a zombie of that user id until PID 1 reaps it (every 2 s in some containers), and a runner an earlier file
  // stopped leaves its children to end by themselves. Both waits can take longer than Bun's 5 s (DSK-13).
  it('a command stops forking at its cap (EAGAIN), with the cap counted over the user id', () => {
    if (skip) {
      console.log(`skip: ${skip}`)
      return
    }
    if (process.getuid?.() !== 0 || !Bun.which('setpriv')) {
      console.log('skip: the cap counts every process of the user id, so this needs root and setpriv to run as a user id with no processes')
      return
    }
    if (!waitForNoProcesses(UNPRIVILEGED_UID)) {
      console.log(`skip: uid ${UNPRIVILEGED_UID} already has processes`)
      return
    }
    // The shell is 1 of 4; it starts three sleeps and the fourth fork fails
    const argv = asUnprivileged(limitedArgv(['sh', '-c', 'for i in 1 2 3 4 5 6 7 8; do echo $i; sleep 1 & done; echo all-started'], { nproc: 4, nice: 10 }))
    const run = spawnSync(argv[0]!, argv.slice(1), { encoding: 'utf8' })
    expect(run.stdout.trim().split('\n')).toEqual(['1', '2', '3', '4'])
    expect(run.stderr).toMatch(/fork/i)
    expect(run.status).not.toBe(0)
    // The sleeps it started end within a second; later runs need the user id empty again
    waitForNoProcesses(UNPRIVILEGED_UID)
  }, 10_000)

  it('the children of a limited command inherit the limits', () => {
    if (roomSkip) {
      console.log(`skip: ${roomSkip}`)
      return
    }
    const argv = limitedArgv(['sh', '-c', `sh -c '${SELF_REPORT.replace(/'/g, `'\\''`)}' child`], { nproc: cap(222), nice: 10 })
    const run = spawnSync(argv[0]!, argv.slice(1), { encoding: 'utf8' })
    expect(run.status).toBe(0)
    expect(run.stdout.trim()).toBe(`10 1000 ${cap(222)} ${cap(222)}|`)
  })

  it('keeps the process id it was spawned with', () => {
    if (roomSkip) {
      console.log(`skip: ${roomSkip}`)
      return
    }
    const argv = limitedArgv(['sh', '-c', 'echo $$'], { nproc: cap(100), nice: 10 })
    const child = Bun.spawnSync(argv, { stdout: 'pipe' })
    expect(child.exitCode).toBe(0)
    expect(Number(child.stdout.toString().trim())).toBe(child.pid)
  })

  it('passes the exit code of the command through', () => {
    if (roomSkip) {
      console.log(`skip: ${roomSkip}`)
      return
    }
    const argv = limitedArgv(['sh', '-c', 'exit 7'], { nproc: cap(100), nice: 10 })
    expect(spawnSync(argv[0]!, argv.slice(1)).status).toBe(7)
  })
})

describe('bin/limit-run', () => {
  const { skip, roomSkip, cap } = roomyCaps()
  const run = (args: string[], env: Record<string, string | undefined>) => {
    const fullEnv: Record<string, string> = { PATH: process.env.PATH ?? '/usr/bin:/bin' }
    for (const [key, value] of Object.entries(env)) if (value !== undefined) fullEnv[key] = value
    return spawnSync(LIMIT_RUN_FILE, args, { encoding: 'utf8', env: fullEnv })
  }

  it('is executable', () => {
    if (process.platform === 'win32') {
      console.log('skip: no file modes on Windows')
      return
    }
    expect(statSync(LIMIT_RUN_FILE).mode & 0o111).toBe(0o111)
  })

  it('takes the cap from --nproc over the environment, with an empty environment and a PATH without the tools', () => {
    if (roomSkip) {
      console.log(`skip: ${roomSkip}`)
      return
    }
    // An MCP server's environment is built from scratch; the command is found by its own path
    const report = '/bin/echo "$(/usr/bin/cut -d" " -f19 /proc/self/stat) $(/bin/cat /proc/self/oom_score_adj) $PATH $NEXGILE_COMMAND_NPROC"; /bin/grep "^Max processes" /proc/self/limits'
    const bare = spawnSync(LIMIT_RUN_FILE, [`--nproc=${cap(88)}`, '/bin/sh', '-c', report], { encoding: 'utf8', env: { PATH: '/nowhere' } })
    expect(bare.stderr).toBe('')
    expect(bare.status).toBe(0)
    const [first, limitsLine] = bare.stdout.trim().split('\n')
    expect(first).toBe('10 1000 /nowhere ')
    expect(limitsLine?.split(/\s+/).slice(2, 4)).toEqual([String(cap(88)), String(cap(88))])

    const both = run([`--nproc=${cap(66)}`, 'sh', '-c', SELF_REPORT, 'self'], { [NPROC_ENV]: String(cap(99)) })
    expect(both.stderr).toBe('')
    expect(both.stdout.trim()).toBe(`10 1000 ${cap(66)} ${cap(66)}|`)
  })

  it('takes another OOM score after --nproc, and refuses one that is none', () => {
    if (roomSkip) {
      console.log(`skip: ${roomSkip}`)
      return
    }
    const score = (oom: string) => run([`--nproc=${cap(60)}`, `--oom=${oom}`, 'sh', '-c', SELF_REPORT, 'self'], {})
    expect(score('500').stdout.trim()).toBe(`10 500 ${cap(60)} ${cap(60)}|`)
    for (const bad of ['', '0', '99', '1001', '-500', '5x0', '500;id']) expect({ bad, status: score(bad).status, out: score(bad).stdout }).toEqual({ bad, status: 125, out: '' })
  })

  for (const value of ['', '0', '01', 'x', '-1', '5 6']) {
    it(`refuses --nproc=${JSON.stringify(value)} with exit 125 even when the environment has a cap`, () => {
      if (skip) {
        console.log(`skip: ${skip}`)
        return
      }
      const result = run([`--nproc=${value}`, 'sh', '-c', 'echo ran'], { [NPROC_ENV]: '100' })
      expect(result.status).toBe(125)
      expect(result.stdout).toBe('')
    })
  }

  it('runs a command whose first argument looks like an option after --nproc', () => {
    if (roomSkip) {
      console.log(`skip: ${roomSkip}`)
      return
    }
    // Only the first argument is read as --nproc; the command's own arguments pass through
    const result = run([`--nproc=${cap(50)}`, 'sh', '-c', 'printf "%s|" "$@"', 'sh', '--nproc=7', '-x'], {})
    expect(result.status).toBe(0)
    expect(result.stdout).toBe('--nproc=7|-x|')
  })

  it('runs the command under the limits from the environment', () => {
    if (roomSkip) {
      console.log(`skip: ${roomSkip}`)
      return
    }
    const result = run(['sh', '-c', SELF_REPORT, 'self', 'x y', '--', '-n'], { [NPROC_ENV]: String(cap(150)) })
    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
    expect(result.stdout.trim()).toBe(`10 1000 ${cap(150)} ${cap(150)}|x y -- -n`)
  })

  for (const [label, value] of [
    ['unset', undefined],
    ['empty', ''],
    ['zero', '0'],
    ['leading zero', '0100'],
    ['negative', '-5'],
    ['not a number', '10x'],
    ['a space', '1 0'],
    ['a decimal', '1.5'],
  ] as const) {
    it(`refuses ${label} ${NPROC_ENV} with exit 125 and runs nothing`, () => {
      if (skip) {
        console.log(`skip: ${skip}`)
        return
      }
      const result = run(['sh', '-c', 'echo ran'], { [NPROC_ENV]: value })
      expect(result.status).toBe(125)
      expect(result.stdout).toBe('')
      expect(result.stderr).toContain('limit-run')
    })
  }

  it('refuses to run without a command', () => {
    if (skip) {
      console.log(`skip: ${skip}`)
      return
    }
    const result = run([], { [NPROC_ENV]: '100' })
    expect(result.status).toBe(125)
    expect(result.stderr).toContain('limit-run')
  })

  it('passes the exit code of the command through, and 127 for a missing one', () => {
    if (roomSkip) {
      console.log(`skip: ${roomSkip}`)
      return
    }
    expect(run(['sh', '-c', 'exit 3'], { [NPROC_ENV]: String(cap(100)) }).status).toBe(3)
    expect(run(['/no/such/command'], { [NPROC_ENV]: String(cap(100)) }).status).toBe(127)
  })
})

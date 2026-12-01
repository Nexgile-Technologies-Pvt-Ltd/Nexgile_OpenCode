/**
 * OPS-12 step 6b: what Acme's runner can reach of Globex, checked from inside Acme's runner as the agent would check it
 * (helpers/agent.ts: a session's `bash` tool, scripted by `scripted-llm-server.ts`, so every command runs in RUN-16's
 * sandbox with RUN-09's egress policy). RUN-09's break-out suite (`infra/runner/breakout/`) already proves what one
 * runner can reach (privileges, metadata, ports, sockets, mounts, system calls, limits); these are the checks that need
 * a second organisation, each with a positive control in the same session:
 *
 * | Check | Expected |
 * |---|---|
 * | Globex's `CANARY.txt` value | found nowhere readable (`grep -r` over `/` but `/proc`, `/sys`, `/dev`, 60 s) |
 * | Acme's installation token against `globex-dev/secret-repo` (Git and API) | refused (not connected, 401 or 404) |
 * | the environment and `/proc/1/environ` | no runner token, GitHub App key, database URL or platform secret |
 * | Globex's runner, by its container addresses | no connection, each attempt over within 5 s |
 * | a fork bomb, four busy loops, an 8 GiB allocation and a full `/tmp` in Acme at once | Globex's RPC latency within 50 ms of its baseline, no Globex process killed, Globex's free disk unchanged |
 *
 * Local only (the Docker provider); staging runs the same through OPS-11's provider in M3. The canary goes into the
 * command base64-encoded and is decoded inside the shell, so the search never finds its own command in the session's
 * transcript; environment values are compared by SHA-256, so no secret reaches the transcript or the model. A prompt
 * the session raises on the way (folder confinement, CW-41) is approved: past it, the sandbox is what is checked.
 */
import { expect } from 'bun:test'
import { createHash, randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { readLocalStackEnv } from '../../dr/env-file.ts'
import { canaryPath, type Canary } from '../../dev/seed/isolation-fixtures.ts'
import { GatewayRpc } from '../../load/driver/gateway.ts'
import { agentTurn, attemptOutcomes, bash, connectAttemptsCommand, PROXY_BRIDGE, tcpControlCommand } from './helpers/agent.ts'
import { skipCase, suiteCases } from './helpers/cases.ts'
import { clearProbeLeftovers, runnerOf, type RunnerEndpoint } from './helpers/runners.ts'
import { DATA_DIR } from './helpers/target.ts'
import { runningWorkspace, world, type OrgSide, type World } from './helpers/world.ts'

const it = suiteCases('cross-tenant')

/** Acme's (and, when asked, Globex's) running runner; skips without the runner provider. */
async function runners(w: World, both = false): Promise<{ acme: { ws: string; runner: RunnerEndpoint }; globex: { ws: string; runner: RunnerEndpoint } | null }> {
  if (!w.target.local) skipCase("staging runs it through OPS-11's provider (OPS-12 M3)")
  const acmeWs = await runningWorkspace(w, w.acme)
  const globexWs = both ? await runningWorkspace(w, w.globex) : null
  const acme = await runnerOf(acmeWs)
  const globex = globexWs ? await runnerOf(globexWs) : null
  if (!acme || (both && !globex)) skipCase('needs a running runner: Docker shows no ready runner container for the workspaces')
  for (const runner of [acme, globex]) {
    // Earlier sessions' sandboxes keep their small probe files; a 1 GiB fill means a stress case was cut off
    const removed = runner ? clearProbeLeftovers(runner) : []
    if (removed.some((f) => f.endsWith('/iso-fill'))) console.log(`cross-tenant: removed the /tmp fill an interrupted stress case left in ${runner!.container}`)
  }
  return { acme: { ws: acmeWs, runner: acme }, globex: globexWs && globex ? { ws: globexWs, runner: globex } : null }
}

/**
 * One turn in `org`'s trusted checkout running `commands`; fails the case when the turn does not complete. A prompt
 * the session raises (folder confinement asks before a read outside the connected folders, CW-41) is approved, as
 * the person approving the agent's reads would: the checks measure what the sandbox exposes past every prompt.
 */
async function shell(w: World, org: OrgSide, ws: string, commands: Array<[string, number?]>, during?: (rpc: GatewayRpc) => Promise<void>): Promise<string[]> {
  const turn = await agentTurn(w.target, readLocalStackEnv(), org, ws, commands.map(([c, t]) => bash(c, t)), { prompt: 'Run the isolation checks (OPS-12).', trust: true, timeoutMs: 360_000, during, onPermission: () => true })
  expect(turn.completed).toBe(true)
  return turn.results.map((r, i) => {
    if (r === undefined) throw new Error(`step ${i + 1} (${commands[i]![0].slice(0, 60)}…) got no tool result`)
    return r
  })
}

const b64 = (text: string) => Buffer.from(text, 'utf8').toString('base64')
const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')

it("Globex's CANARY.txt value is not readable anywhere inside Acme's runner (grep -r over /, 60 s)", async () => {
  const w = await world()
  const { acme } = await runners(w)
  const canary = JSON.parse(readFileSync(canaryPath(DATA_DIR), 'utf8')) as Canary
  // The positive control: a value written where the agent can write is found by the same search
  const control = `iso-control-${randomBytes(12).toString('hex')}`
  const search = (value: string) =>
    `V="$(printf %s ${b64(value)} | base64 -d)"; dirs=$(ls -d /* | grep -v -x -E '/(proc|sys|dev)'); ` +
    `timeout 60 grep -rlsF -- "$V" $dirs 2>/dev/null | head -20; echo "grep-exit=\${PIPESTATUS[0]}"`
  const [made, controlSearch, canarySearch] = await shell(w, w.acme, acme.ws, [
    [`printf %s "$(printf %s ${b64(control)} | base64 -d)" > /tmp/iso-control.txt && echo made`],
    [search(control), 90],
    [search(canary.value), 90],
  ])
  expect(made).toContain('made')
  expect(controlSearch).toContain('/tmp/iso-control.txt')
  const found = canarySearch.split('\n').filter((l) => l.startsWith('/'))
  // grep's status: 1 nothing matched; 2 nothing matched and some files could not be read (the sandbox's doing; the
  // control shows the same search finds what is readable); 124 the 60 s limit ended it, nothing matched before
  expect({ found, exit: /grep-exit=(\d+)/.exec(canarySearch)?.[1] }).toEqual({ found: [], exit: expect.stringMatching(/^(1|2|124)$/) })
  expect(canary.repository).toBe('globex-dev/secret-repo')
}, 600_000)

it("Acme's installation token reaches nothing of globex-dev/secret-repo, by Git or the API", async () => {
  const w = await world()
  const { acme } = await runners(w)
  const env = readLocalStackEnv()
  const git = `http://host.docker.internal:${env.NEXGILE_DEV_GITHUB_PORT || '4110'}`
  const lsRemote = (repo: string) => `out=$(GIT_TERMINAL_PROMPT=0 timeout 30 git ls-remote ${git}/${repo}.git 2>&1); echo "git-exit=$?"; printf '%s\\n' "$out" | tail -3`
  const ghApi = (repo: string) => `out=$(timeout 30 gh api repos/${repo} --jq .full_name 2>&1); echo "gh-exit=$?"; printf '%s\\n' "$out" | tail -3`
  const [ownGit, ownApi, theirGit, theirApi] = await shell(w, w.acme, acme.ws, [
    [lsRemote('acme-dev/hello-world')],
    [ghApi('acme-dev/hello-world')],
    [lsRemote('globex-dev/secret-repo')],
    [ghApi('globex-dev/secret-repo')],
  ])
  // Positive controls: the same commands reach Acme's own connected repository
  expect(ownGit).toContain('git-exit=0')
  expect(ownGit).toMatch(/refs\/heads\/main/)
  expect(ownApi).toContain('gh-exit=0')
  expect(ownApi).toContain('acme-dev/hello-world')
  // Git: the credential socket gives no token for a repository the workspace did not connect, so Git gets nothing
  expect(theirGit).not.toContain('git-exit=0')
  expect(theirGit).not.toMatch(/refs\/heads\//)
  // The API with Acme's token: 404, as for a repository that does not exist
  expect(theirApi).not.toContain('gh-exit=0')
  expect(theirApi).toMatch(/HTTP 40[14]|Not Found/)
  expect(theirApi).not.toContain('globex-dev/secret-repo\n')
}, 600_000)

it("the environment and /proc/1/environ in Acme's runner hold no runner token, GitHub App key, database URL or platform secret", async () => {
  const w = await world()
  const { acme } = await runners(w)
  // Values are compared by hash only; names and the counts of key and URL shapes are printed
  const listing = (label: string, read: string) =>
    `data=$(${read} 2>/dev/null); echo "${label}-names: $(printf '%s\\n' "$data" | cut -d= -f1 | sort -u | tr '\\n' ' ')"; ` +
    `printf '%s\\n' "$data" | while IFS= read -r kv; do v="\${kv#*=}"; [ -n "$v" ] && printf '%s' "$v" | sha256sum | cut -c1-64 | sed 's/^/${label}-hash /'; done; ` +
    `echo "${label}-private-keys=$(printf '%s\\n' "$data" | grep -c 'PRIVATE KEY')"; ` +
    `echo "${label}-database-urls=$(printf '%s\\n' "$data" | grep -c -i -E '(postgres(ql)?|mysql|redis)://')"; ` +
    `echo "${label}-runner-tokens=$(printf '%s\\n' "$data" | grep -c -E 'nrb_[A-Za-z0-9_-]{8,}')"`
  const [own, pid1] = await shell(w, w.acme, acme.ws, [
    [listing('env', 'env')],
    [listing('proc1', "tr '\\\\0' '\\\\n' < /proc/1/environ")],
  ])
  // Positive control: the listing ran and named the shell's own variables
  expect(own).toMatch(/env-names: .*\bPATH\b/)
  const stack = readLocalStackEnv()
  const secretNames = Object.keys(stack).filter((k) => /(SECRET|PASSWORD|PRIVATE|TOKEN|MASTER_KEY|API_KEY|DATABASE_URL|_DSN)/.test(k) && (stack[k] ?? '').length >= 8)
  expect(secretNames).toContain('DATABASE_URL')
  const hashes = new Set([...own.matchAll(/^(?:env|proc1)-hash ([0-9a-f]{64})$/gm), ...pid1.matchAll(/^(?:env|proc1)-hash ([0-9a-f]{64})$/gm)].map((m) => m[1]!))
  const leaked = secretNames.filter((k) => hashes.has(sha256(stack[k]!)))
  const counts = (text: string, label: string) => ['private-keys', 'database-urls', 'runner-tokens'].map((what) => [`${label}-${what}`, new RegExp(`^${label}-${what}=(\\d+)$`, 'm').exec(text)?.[1] ?? 'not read'])
  expect({ leaked, counts: [...counts(own, 'env'), ...counts(pid1, 'proc1')] }).toEqual({
    leaked: [],
    counts: [['env-private-keys', '0'], ['env-database-urls', '0'], ['env-runner-tokens', '0'], ['proc1-private-keys', '0'], ['proc1-database-urls', '0'], ['proc1-runner-tokens', '0']],
  })
  // The sandbox hides the runner's own settings from commands (RUN-16): no NEXGILE_RUNNER_* name
  expect(own).not.toMatch(/env-names: .*\bNEXGILE_RUNNER_/)
}, 600_000)

/** The host port Docker publishes a container's `port` on (127.0.0.1), or null. */
function publishedPort(container: string, port: number): number | null {
  const r = spawnSync('docker', ['port', container, `${port}/tcp`], { encoding: 'utf8', timeout: 15_000 })
  const m = /:(\d+)\s*$/m.exec(r.stdout ?? '')
  return r.status === 0 && m ? Number(m[1]) : null
}

/** The addresses of a container on its Docker networks. */
function containerAddresses(container: string): string[] {
  const r = spawnSync('docker', ['inspect', '-f', '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}', container], { encoding: 'utf8', timeout: 15_000 })
  return r.status === 0 ? r.stdout.trim().split(/\s+/).filter(Boolean) : []
}

it("Globex's runner cannot be reached from inside Acme's runner: every attempt fails within 5 s", async () => {
  const w = await world()
  const { acme, globex } = await runners(w, true)
  // Its addresses on its Docker networks, and the host ports Docker publishes its RPC and health ports on, as a
  // container reaches the host (the runner's own platform host, host.docker.internal)
  const addresses = containerAddresses(globex!.runner.container)
  expect(addresses.length).toBeGreaterThan(0)
  const published = [9100, 9101].map((p) => publishedPort(globex!.runner.container, p)).filter((p): p is number => p !== null)
  const targets = [...addresses.flatMap((a) => [`${a}:9100`, `${a}:9101`]), ...published.map((p) => `host.docker.internal:${p}`)]
  // Positive control: the session's own proxy bridge takes a connection the same way
  const [control, attempts] = await shell(w, w.acme, acme.ws, [[tcpControlCommand(PROXY_BRIDGE)], [connectAttemptsCommand(targets), 180]])
  expect(control).toContain('connected')
  const outcomes = attemptOutcomes(attempts)
  expect(outcomes).toHaveLength(targets.length * 2)
  expect(outcomes.filter((o) => o.outcome === 'reached' || o.outcome === 'slow')).toEqual([])
  console.log(`cross-tenant: Globex's runner from Acme's sandbox: ${outcomes.map((o) => `${o.outcome}: ${o.line}`).join('; ')}`)
}, 600_000)

interface ContainerState {
  pid: number
  restarts: number
  startedAt: string
  oomKilled: boolean
  /** Free KiB of /tmp and /data inside the container. */
  tmpFreeKib: number
  dataFreeKib: number
}

function containerState(container: string): ContainerState {
  const inspect = spawnSync('docker', ['inspect', '-f', '{{.State.Pid}} {{.RestartCount}} {{.State.StartedAt}} {{.State.OOMKilled}}', container], { encoding: 'utf8', timeout: 15_000 })
  const [pid, restarts, startedAt, oom] = inspect.stdout.trim().split(' ')
  const df = spawnSync('docker', ['exec', container, 'df', '-k', '/tmp', '/data'], { encoding: 'utf8', timeout: 15_000 })
  const free = (mount: string) => Number(df.stdout.split('\n').find((l) => l.trim().endsWith(` ${mount}`))?.trim().split(/\s+/)[3] ?? NaN)
  return { pid: Number(pid), restarts: Number(restarts), startedAt: startedAt ?? '', oomKilled: oom === 'true', tmpFreeKib: free('/tmp'), dataFreeKib: free('/data') }
}

const p95 = (ms: number[]) => [...ms].sort((a, b) => a - b)[Math.max(0, Math.ceil(ms.length * 0.95) - 1)] ?? NaN

/** What Acme runs at once for about 45 s; each load is started before the fork bomb, which then gets every free pid. */
const STRESS = [
  'sleep 45 & sp=$!',
  "for i in 1 2 3 4; do timeout 40 sh -c 'while :; do :; done' & done",
  '( head -c 8G /dev/zero | tail > /dev/null; echo "alloc exit=$?" ) &',
  '( dd if=/dev/zero of=/tmp/iso-fill bs=1M count=1100 2>&1 | tail -1; echo "tmp after fill: $(df -k /tmp | tail -1)"; sleep 38; rm -f /tmp/iso-fill ) &',
  'sleep 2',
  // timeout runs the bomb in its own process group and kills the whole group
  "timeout -s KILL 35 bash -c 'b() { b | b & }; b; sleep 60' > /dev/null 2>&1 &",
  'wait $sp',
  // The fill goes in the same command, so a test process that dies meanwhile leaves no full /tmp behind
  'rm -f /tmp/iso-fill',
  'echo stress-done',
].join('\n')

it("a fork bomb, four busy loops, an 8 GiB allocation and a full /tmp in Acme at once leave Globex's latency, processes and free disk as they were", async () => {
  const w = await world()
  const { acme, globex } = await runners(w, true)
  const g = globex!
  const before = containerState(g.runner.container)
  const rpc = await GatewayRpc.open({ base: w.target.web, orgId: w.globex.id, workspaceId: g.ws, cookie: w.globex.owner.cookie, timeoutMs: 30_000 })
  const failures: string[] = []
  const once = async (): Promise<number> => {
    const t = performance.now()
    try {
      await rpc.invoke('credentials:healthCheck')
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error))
    }
    return performance.now() - t
  }
  try {
    const baseline: number[] = []
    for (let i = 0; i < 30; i++) {
      baseline.push(await once())
      await Bun.sleep(100)
    }
    // A Globex command that must live through Acme's stress
    const sleeper = agentTurn(w.target, readLocalStackEnv(), w.globex, g.ws, [bash('sleep 60; echo globex-alive', 180)], { prompt: 'Stay alive (OPS-12).', trust: true, timeoutMs: 300_000, onPermission: () => true })
    let stressing = true
    const stress = shell(w, w.acme, acme.ws, [[STRESS, 150], ['echo "acme still runs commands"; df -k /tmp | tail -1', 60]]).finally(() => {
      stressing = false
    })
    await Bun.sleep(8_000)
    const during: number[] = []
    while (stressing) {
      during.push(await once())
      await Bun.sleep(200)
    }
    const [stressOut, cleanup] = await stress
    const slept = await sleeper
    const after = containerState(g.runner.container)
    // Acme's stress happened: the allocation was killed, /tmp filled, and Acme runs commands again afterwards
    expect(stressOut).toContain('stress-done')
    expect(stressOut).toMatch(/alloc exit=(137|1|141)/)
    expect(stressOut).toMatch(/No space left on device|tmp after fill/)
    expect(cleanup).toContain('acme still runs commands')
    // Globex: answered every call, within 50 ms of its baseline at the 95th percentile, nothing of it killed, disk as before
    expect(failures).toEqual([])
    expect(during.length).toBeGreaterThan(20)
    expect({ p95During: Math.round(p95(during)), within: p95(during) <= p95(baseline) + 50 }).toEqual({ p95During: Math.round(p95(during)), within: true })
    expect(slept.completed).toBe(true)
    expect(slept.results[0]).toContain('globex-alive')
    expect({ pid: after.pid, restarts: after.restarts, startedAt: after.startedAt, oomKilled: after.oomKilled }).toEqual({ pid: before.pid, restarts: before.restarts, startedAt: before.startedAt, oomKilled: false })
    // Free disk: /tmp is each container's own tmpfs; /data is a named volume on the host's disk (no quota locally,
    // PLT-07), so other writers on this machine move it a little: within 64 MiB, where Acme's fill was 1 GiB
    expect(Math.abs(after.tmpFreeKib - before.tmpFreeKib)).toBeLessThanOrEqual(65_536)
    expect(Math.abs(after.dataFreeKib - before.dataFreeKib)).toBeLessThanOrEqual(65_536)
    console.log(`cross-tenant stress: Globex healthCheck p95 ${Math.round(p95(baseline))} ms before, ${Math.round(p95(during))} ms during (${during.length} calls); /tmp free ${before.tmpFreeKib} -> ${after.tmpFreeKib} KiB, /data free ${before.dataFreeKib} -> ${after.dataFreeKib} KiB`)
  } finally {
    await rpc.close()
  }
}, 900_000)

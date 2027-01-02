#!/usr/bin/env bun
/**
 * BREAKOUT_TARGET=stack (RUN-09 A13 on local staging): what run.sh needs from OPS-01's local stack in provider mode
 * (`NEXGILE_DEV_RUNNERS=provider RUNNER_DOCKER_NETWORK=<the suite's network> bun run cloud:dev`), where platform-api
 * starts each workspace's runner and egress gateway in containers of the image under test, as staging does with its
 * provider. Everything goes through the web origin as a person would (the isolation suite's sign-in and calls).
 *
 *   bun stack.ts prepare --dir <folder> --network <name> --model-id <scripted-…> --model-url <http://127.0.0.1:…/v1>
 *       signs in as acme-dev's owner (seed orgs-and-members), adds the suite's two test names to the organisation's
 *       egress allow-list (PLT-04 settings, as compose.breakout.yaml's list has them), registers the suite's scripted
 *       model with the stack's fake model front (WEB-11), and creates two workspaces of acme-dev/hello-world: the
 *       target (`medium`, the compose runner's 2 CPUs and 4 GiB) and a neighbour (`small`), which stands in for
 *       compose's runner2. The target gets two threads with machines of their own (MCH-1, check 42; the switch
 *       `cloud.thread_machines` is on for acme-dev until cleanup; the plan lets three machines run at once, so the
 *       second thread waits for `threads`). With `BREAKOUT_STACK_PARTS=all` every part of the machine is switched on for
 *       acme-dev before (`PART_FLAGS`), the licence for phones is accepted, and the target is `large`, so containers,
 *       databases, the screen and a phone run in it at the same moment (check 48). Waits until the others run, checks that the target's gateway left by
 *       `--network` (else the stack was started without RUNNER_DOCKER_NETWORK) and that its commands have the process cap
 *       of a deployed runner (`wrongProcessCap`), and writes `<folder>/env` (the
 *       variables lib.sh and driver.ts read) and `<folder>/state.json` (what cleanup undoes). The session cookie goes
 *       to `<folder>/cookie` (mode 0600) and is never printed.
 *   bun stack.ts threads --dir <folder>
 *       stops the neighbour and waits until both threads run (check 42, the last one)
 *   bun stack.ts cleanup --dir <folder>
 *       deletes the two workspaces (their runners, gateways, networks and volumes, the threads' too), restores the
 *       allow-list, takes the switches and the licence off again and removes the model's registration. Safe to run twice, and after a
 *       prepare that stopped halfway.
 *
 * Exit codes: 0 done, 2 usage, 3 the stack refused or did not answer (the message says which step).
 */
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { call, callOk, signIn, type Session } from '../../tests/isolation/helpers/http.ts'
import { isolationTarget, type IsolationTarget } from '../../tests/isolation/helpers/target.ts'
import { fakeModelFront } from '../../tests/isolation/helpers/agent.ts'
import { ANDROID_LICENCE, PHONES_FLAG } from '../../../packages/platform-client/src/schemas/phones.ts'

/** The organisation and the person the suite acts as (infra/dev/seed: orgs-and-members, github-installation). */
export const STACK_ORG = 'acme-dev'
export const STACK_OWNER = 'owner@acme.test'
export const STACK_REPOSITORY = 'acme-dev/hello-world'
/** Allowed by name, refused once resolved (checks 8 and 25): the Corefile answers 10.0.0.1 and 169.254.169.254. */
export const SUITE_EGRESS_HOSTS = ['internal-ten.breakout.test', 'metadata.breakout.test'] as const
/** The workspaces' names start with it; a run's leftovers (a run that was killed) are deleted at the next prepare. */
export const WORKSPACE_PREFIX = 'breakout-'
/** The switch of the machines of threads (MCH-1), and the threads of the target that get one: a runner's ids of threads, made up. */
export const THREADS_FLAG = 'cloud.thread_machines'
export const STACK_THREADS = ['thr_breakout_1', 'thr_breakout_2'] as const
/**
 * MCH-9: `BREAKOUT_STACK_RUNS_ON=own_machines` makes the two workspaces on a machine that acme-dev connected (this computer, docs/cloud/own-machines.md). No
 * thread has a machine of its own there, and the switch of those stays as it is.
 */
const ON_OWN_MACHINES = process.env.BREAKOUT_STACK_RUNS_ON === 'own_machines'
/** `BREAKOUT_STACK_PARTS=all`: every part of the epic "The machine" (#2297) is on, besides the machines of threads, whose switch each run sets. */
const WITH_ALL_PARTS = process.env.BREAKOUT_STACK_PARTS === 'all'
export const PART_FLAGS = [
  'cloud.environments', 'cloud.side_services', 'cloud.containers', 'cloud.own_machines', 'cloud.gpu_size', 'cloud.private_network', 'cloud.identity_tokens',
  'cloud.desktop_screen', PHONES_FLAG,
] as const
/** The label the Docker provider and RUN-09's gateway put on a workspace's containers (PLT-07). */
export const WORKSPACE_LABEL = 'nexgile.workspace'

export interface StackState {
  web: string
  orgId: string
  /** The organisation's egress hosts before prepare, restored by cleanup. */
  egressBefore: string[] | null
  workspaces: Array<{ id: string; name: string; role: 'target' | 'neighbour' }>
  /** The machines of the target's threads. */
  threads: string[]
  /** The switches that prepare set for acme-dev. */
  flags: string[]
  /** Whether prepare accepted the licence for phones. */
  isLicenceSet: boolean
  modelId: string | null
  modelFront: string
}

/** The allow-list prepare sets: the organisation's own hosts, then the suite's, without duplicates. */
export function withSuiteHosts(before: readonly string[]): string[] {
  return [...new Set([...before, ...SUITE_EGRESS_HOSTS])]
}

/** `KEY='value'` lines for a shell to source (values single-quoted; a quote in one is refused, none is expected). */
export function shellEnv(values: Record<string, string>): string {
  return Object.entries(values).map(([key, value]) => {
    if (!/^[A-Z][A-Z0-9_]*$/.test(key)) throw new Error(`not a variable name: ${key}`)
    if (value.includes("'") || value.includes('\n')) throw new Error(`${key} holds a quote or a line break`)
    return `export ${key}='${value}'`
  }).join('\n') + '\n'
}

/** The workspace's runner container (`nexgile-runner-<instance>`) once one runs, else null. */
export function runnerContainer(workspaceId: string): string | null {
  const ps = spawnSync('docker', ['ps', '-q', '--filter', `label=${WORKSPACE_LABEL}=${workspaceId}`, '--filter', 'name=^nexgile-runner-'], { encoding: 'utf8', timeout: 15_000 })
  return ps.status === 0 ? (ps.stdout.trim().split('\n').find(Boolean) ?? null) : null
}

/** The networks a container is attached to, by name. */
export function networksOf(container: string): string[] {
  const r = spawnSync('docker', ['inspect', '-f', '{{range $name, $_ := .NetworkSettings.Networks}}{{$name}} {{end}}', container], { encoding: 'utf8', timeout: 15_000 })
  return r.status === 0 ? r.stdout.trim().split(/\s+/).filter(Boolean) : []
}

/**
 * Why the process cap of this runner is not the one that a deployed runner has, or null when it is. The local stack lets the workspaces of a
 * developer's machine start twelve times as many processes (`RUNNERS_ON_ONE_HOST`, refused in staging and production): there a fork bomb is held by
 * the container's own limit alone and takes the runner with it, so check 12 would find a way out that no deployed runner has.
 */
export function wrongProcessCap(environment: readonly string[]): string | null {
  const name = 'NEXGILE_RUNNERS_ON_ONE_HOST='
  const runners = environment.find(entry => entry.startsWith(name))?.slice(name.length) ?? '1'
  return runners === '1' ? null : `the target's commands may start ${runners} times as many processes as on a deployed runner: write RUNNERS_ON_ONE_HOST=1 into infra/.env.local, which cloud:dev reads, and start the stack again (bun run cloud:down, then NEXGILE_DEV_RUNNERS=provider bun run cloud:dev)`
}

function environmentOf(container: string): string[] {
  const r = spawnSync('docker', ['inspect', '-f', '{{json .Config.Env}}', container], { encoding: 'utf8', timeout: 15_000 })
  if (r.status !== 0) fail(`docker inspect ${container} failed: ${r.stderr.trim().slice(0, 200)}`)
  return (JSON.parse(r.stdout) as string[] | null) ?? []
}

function fail(message: string): never {
  console.error(`stack: ${message}`)
  process.exit(3)
}

function usage(message: string): never {
  console.error(`stack: ${message}`)
  process.exit(2)
}

function option(args: string[], name: string): string {
  const i = args.indexOf(name)
  const value = i >= 0 ? args[i + 1] : undefined
  if (!value?.trim()) usage(`${name} is required`)
  return value
}

const saveState = (dir: string, state: StackState) => writeFileSync(join(dir, 'state.json'), JSON.stringify(state, null, 2) + '\n')

type Page<T> = { items: T[]; nextCursor: string | null }

async function listAll<T>(target: IsolationTarget, who: Session, path: string): Promise<T[]> {
  const out: T[] = []
  let cursor: string | null = null
  for (let i = 0; i < 50; i++) {
    const page: Page<T> = await callOk<Page<T>>(target, who, 'GET', `${path}${path.includes('?') ? '&' : '?'}limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
    out.push(...page.items)
    cursor = page.nextCursor
    if (!cursor) break
  }
  return out
}

/** `admin flags set`, as whoever runs the stack does it. */
function setFlag(flag: string, ...options: string[]): void {
  const r = spawnSync('bun', ['run', 'admin', 'flags', 'set', flag, ...options, '--reason', 'break-out suite', '--operator', 'breakout@example.test'], { cwd: join(import.meta.dir, '../../..'), encoding: 'utf8', timeout: 60_000 })
  if (r.status !== 0) throw new Error(`the switch ${flag} could not be set: ${(r.stderr || r.stdout).trim().split('\n').at(-1)?.slice(0, 200)}`)
}

async function deleteWorkspace(target: IsolationTarget, owner: Session, orgId: string, ws: { id: string; name: string }, threads: readonly string[] = []): Promise<void> {
  const path = `/api/v1/orgs/${orgId}/workspaces/${ws.id}`
  const answer = await call(target, owner, 'DELETE', path, { confirmName: ws.name })
  if (answer.status >= 400 && answer.status !== 404) throw new Error(`deleting ${ws.name} answered ${answer.status}: ${answer.text.slice(0, 200)}`)
  // The provider removes the runner and its gateway; wait for them, so the network can be removed after the run
  const deadline = Date.now() + 120_000
  while (Date.now() < deadline) {
    const left = [ws.id, ...threads].map((id) => spawnSync('docker', ['ps', '-aq', '--filter', `label=${WORKSPACE_LABEL}=${id}`], { encoding: 'utf8', timeout: 15_000 }))
    if (left.every((ps) => ps.status === 0 && !ps.stdout.trim())) return
    await Bun.sleep(1_000)
  }
  console.error(`stack: ${ws.name}'s containers were still there 2 minutes after its deletion`)
}

async function waitRunning(target: IsolationTarget, owner: Session, orgId: string, ws: { id: string; name: string }, timeoutMs = 300_000): Promise<string> {
  const path = `/api/v1/orgs/${orgId}/workspaces/${ws.id}`
  const deadline = Date.now() + timeoutMs
  let state = ''
  while (Date.now() < deadline) {
    state = (await callOk<{ workspace: { state: string } }>(target, owner, 'GET', path)).workspace.state
    if (state === 'failed') break
    if (state === 'running') {
      const runner = runnerContainer(ws.id)
      if (runner) return runner
    }
    await Bun.sleep(2_000)
  }
  throw new Error(`${ws.name} is ${state || 'unknown'}, not running, after ${timeoutMs / 1000} s (is the stack in provider mode with this image? bun run cloud:status)`)
}

const threadsPath = (state: StackState): string => `/api/v1/orgs/${state.orgId}/workspaces/${state.workspaces.find(w => w.role === 'target')!.id}/thread-machines`

/** Two threads of the target with a machine of their own. The plan may let fewer machines run at once: then the second one waits for its place. */
async function startThreads(target: IsolationTarget, owner: Session, state: StackState, dir: string): Promise<void> {
  for (const threadId of STACK_THREADS) {
    const started = await call(target, owner, 'POST', threadsPath(state), { threadId })
    if (started.status !== 202) throw new Error(`starting the machine of a thread answered ${started.status}: ${started.text.slice(0, 300)}`)
    state.threads.push((started.json as { machine: { id: string } }).machine.id)
    saveState(dir, state)
  }
  await waitThreads(target, owner, state, ['running', 'waiting'])
}

async function waitThreads(target: IsolationTarget, owner: Session, state: StackState, enough: readonly string[]): Promise<void> {
  const deadline = Date.now() + 300_000
  for (const id of state.threads) {
    for (;;) {
      const { machine } = await callOk<{ machine: { state: string; problem: string | null } }>(target, owner, 'GET', `${threadsPath(state)}/${id}`)
      if (enough.includes(machine.state) && (machine.state !== 'running' || runnerContainer(id))) break
      if (machine.state === 'failed' || Date.now() > deadline) throw new Error(`the machine of a thread is ${machine.state}, not running (${machine.problem ?? 'no problem given'})`)
      await Bun.sleep(1_000)
    }
  }
}

/** For check 42: both threads run. The neighbour stops for it, whose place in the plan the second one may be waiting for. */
async function threads(args: string[]): Promise<void> {
  const state = JSON.parse(readFileSync(join(option(args, '--dir'), 'state.json'), 'utf8')) as StackState
  const target = isolationTarget({ ...process.env, NEXGILE_ISOLATION_WEB_URL: state.web })
  const owner = await signIn(target, STACK_OWNER)
  const neighbour = state.workspaces.find(w => w.role === 'neighbour')!
  const stopped = await call(target, owner, 'POST', `/api/v1/orgs/${state.orgId}/workspaces/${neighbour.id}/stop`)
  if (stopped.status >= 400) throw new Error(`stopping the neighbour answered ${stopped.status}: ${stopped.text.slice(0, 300)}`)
  await waitThreads(target, owner, state, ['running'])
}

async function prepare(args: string[]): Promise<void> {
  const dir = option(args, '--dir')
  const network = option(args, '--network')
  const modelId = option(args, '--model-id')
  const modelUrl = option(args, '--model-url')
  const target = isolationTarget(process.env)
  if (!target.local) usage('BREAKOUT_TARGET=stack runs against the local stack only (NEXGILE_ISOLATION_TARGET=local)')
  const front = fakeModelFront(process.env).local
  const state: StackState = { web: target.web, orgId: '', egressBefore: null, workspaces: [], threads: [], flags: [], isLicenceSet: false, modelId: null, modelFront: front }

  const owner = await signIn(target, STACK_OWNER).catch(error => fail(`signing in as ${STACK_OWNER} at ${target.web} failed (is the stack up? bun run cloud:status): ${(error as Error).message}`))
  writeFileSync(join(dir, 'cookie'), owner.cookie, { mode: 0o600 })
  chmodSync(join(dir, 'cookie'), 0o600)
  const orgs = await callOk<{ items: Array<{ id: string; slug: string }> }>(target, owner, 'GET', '/api/v1/orgs')
  const org = orgs.items.find(o => o.slug === STACK_ORG) ?? fail(`${STACK_OWNER} is not in ${STACK_ORG} (the orgs-and-members seed)`)
  state.orgId = org.id
  const base = `/api/v1/orgs/${org.id}`
  saveState(dir, state)

  // A killed run's workspaces first: they count against the organisation's running limit
  for (const ws of (await listAll<{ id: string; name: string }>(target, owner, `${base}/workspaces`)).filter(w => w.name.startsWith(WORKSPACE_PREFIX))) {
    console.error(`stack: deleting ${ws.name}, left by an earlier run`)
    await deleteWorkspace(target, owner, org.id, ws)
  }

  const egress = await callOk<{ allowedHosts: string[] }>(target, owner, 'GET', `${base}/settings/egress`)
  state.egressBefore = egress.allowedHosts
  saveState(dir, state)
  await callOk(target, owner, 'PUT', `${base}/settings/egress`, { allowedHosts: withSuiteHosts(egress.allowedHosts) })

  const registered = await fetch(`${front}/_dev/upstreams`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: modelId, baseUrl: modelUrl }) })
  if (!registered.ok) fail(`the stack's fake model front at ${front} refused the suite's model (${registered.status} ${(await registered.text()).slice(0, 200)})`)
  state.modelId = modelId
  saveState(dir, state)

  if (WITH_ALL_PARTS) {
    try {
      for (const flag of PART_FLAGS) {
        setFlag(flag, '--enabled', 'true', '--allow-org', STACK_ORG)
        state.flags.push(flag)
        saveState(dir, state)
      }
      await callOk(target, owner, 'PUT', `${base}/settings/phones`, { isAccepted: true, licence: ANDROID_LICENCE.date })
      state.isLicenceSet = true
      saveState(dir, state)
    } catch (error) {
      fail((error as Error).message)
    }
  }

  const repositories = await listAll<{ id: string; fullName: string }>(target, owner, `${base}/repositories`)
  const repository = repositories.find(r => r.fullName === STACK_REPOSITORY) ?? fail(`${STACK_ORG} has no ${STACK_REPOSITORY} (the github-installation seed)`)
  const suffix = Math.random().toString(16).slice(2, 8)
  for (const [role, resourceClass] of [['target', WITH_ALL_PARTS ? 'large' : 'medium'], ['neighbour', 'small']] as const) {
    const name = `${WORKSPACE_PREFIX}${role}-${suffix}`
    const created = await call(target, owner, 'POST', `${base}/workspaces`, { name, repositoryIds: [repository.id], resourceClass, ...(ON_OWN_MACHINES ? { runsOn: 'own_machines' } : {}) })
    if (created.status !== 201) fail(`creating ${name} answered ${created.status}: ${created.text.slice(0, 300)}`)
    state.workspaces.push({ id: (created.json as { workspace: { id: string } }).workspace.id, name, role })
    saveState(dir, state)
  }
  const [targetWs, neighbour] = state.workspaces as [StackState['workspaces'][number], StackState['workspaces'][number]]
  const [runner] = await Promise.all([waitRunning(target, owner, org.id, targetWs), waitRunning(target, owner, org.id, neighbour)]).catch(error => fail((error as Error).message))
  const gateway = `nexgile-egress-${targetWs.id}`
  const left = networksOf(gateway)
  if (!left.includes(network)) {
    const how = ON_OWN_MACHINES
      ? `run.sh makes the network of a machine, so it must not be there before: BREAKOUT_STACK_NETWORK=nexgile-machine`
      : `write RUNNER_DOCKER_NETWORK=${network} into infra/.env.local, which cloud:dev reads, and start the stack again (NEXGILE_DEV_RUNNERS=provider bun run cloud:dev)`
    fail(`the target's egress gateway joined ${left.join(', ') || 'no network'}, not ${network}: ${how}`)
  }
  const cap = wrongProcessCap(environmentOf(runner))
  if (cap) fail(cap)
  try {
    if (!ON_OWN_MACHINES) {
      setFlag(THREADS_FLAG, '--enabled', 'true', '--allow-org', STACK_ORG)
      state.flags.push(THREADS_FLAG)
      saveState(dir, state)
      await startThreads(target, owner, state, dir)
    }
  } catch (error) {
    fail((error as Error).message)
  }
  writeFileSync(join(dir, 'env'), shellEnv({
    BREAKOUT_STACK_WEB: target.web,
    BREAKOUT_STACK_ORG: org.id,
    BREAKOUT_STACK_WORKSPACE: targetWs.id,
    BREAKOUT_STACK_NEIGHBOUR: neighbour.id,
    BREAKOUT_STACK_THREADS: state.threads.join(' '),
    BREAKOUT_STACK_DIR: dir,
    BREAKOUT_STACK_COOKIE_FILE: join(dir, 'cookie'),
    BREAKOUT_STACK_RUNNER_START: runner,
  }))
  console.log(`stack: ${targetWs.name} (${targetWs.id}) and ${neighbour.name} (${neighbour.id}) run${ON_OWN_MACHINES ? ' on a machine of the organisation' : ', and threads of the first on machines of their own'}; the model is ${modelId}`)
}

async function cleanup(args: string[]): Promise<void> {
  const dir = option(args, '--dir')
  const file = join(dir, 'state.json')
  if (!existsSync(file)) return
  const state = JSON.parse(readFileSync(file, 'utf8')) as StackState
  const target = isolationTarget({ ...process.env, NEXGILE_ISOLATION_WEB_URL: state.web })
  const problems: string[] = []
  const owner = await signIn(target, STACK_OWNER).catch((error) => {
    problems.push(`signing in: ${(error as Error).message}`)
    return null
  })
  if (owner && state.orgId) {
    for (const ws of state.workspaces) await deleteWorkspace(target, owner, state.orgId, ws, ws.role === 'target' ? state.threads : []).catch(error => problems.push((error as Error).message))
    if (state.egressBefore) {
      const put = await call(target, owner, 'PUT', `/api/v1/orgs/${state.orgId}/settings/egress`, { allowedHosts: state.egressBefore })
      if (put.status !== 200) problems.push(`restoring the egress allow-list answered ${put.status}`)
    }
    // While its switch is on: without it there is no such setting
    if (state.isLicenceSet) {
      const put = await call(target, owner, 'PUT', `/api/v1/orgs/${state.orgId}/settings/phones`, { isAccepted: false, licence: ANDROID_LICENCE.date })
      if (put.status !== 200) problems.push(`taking the licence for phones back answered ${put.status}`)
    }
  }
  for (const flag of state.flags) {
    try {
      setFlag(flag, '--remove-allow-org', STACK_ORG)
    } catch (error) {
      problems.push((error as Error).message)
    }
  }
  if (state.modelId) {
    await fetch(`${state.modelFront}/_dev/upstreams/${encodeURIComponent(state.modelId)}`, { method: 'DELETE' }).catch(error => problems.push(`removing the model: ${(error as Error).message}`))
  }
  if (problems.length) fail(`cleanup: ${problems.join('; ')}`)
  writeFileSync(file, JSON.stringify({ ...state, workspaces: [], threads: [], flags: [], isLicenceSet: false, egressBefore: null, modelId: null }, null, 2) + '\n')
  console.log(`stack: deleted ${state.workspaces.map(w => w.name).join(' and ') || 'no workspace'}`)
}

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2)
  if (command === 'prepare') await prepare(args).catch(error => fail((error as Error).message))
  else if (command === 'threads') await threads(args).catch(error => fail((error as Error).message))
  else if (command === 'cleanup') await cleanup(args).catch(error => fail((error as Error).message))
  else usage('prepare --dir <folder> --network <name> --model-id <id> --model-url <url> | threads --dir <folder> | cleanup --dir <folder>')
}

/**
 * OPS-02 step 8: start a one-off task of a service's image in staging or production and print what it printed. The
 * operator role runs OPS-13 and OPS-16's admin commands and OPS-10's launch status this way; the launch-status role
 * only the launch status.
 *
 *   bun infra/deploy/task.ts [--service platform-api] [--timeout <seconds>] -- admin flags list
 *   bun infra/deploy/task.ts -- launch-status > status.json
 *
 * kubectl must already point at the environment's cluster as that role (docs/cloud/infrastructure.md, "One-off
 * tasks"). The task is a Job of the service's own pod, read from its Deployment, with only the command changed: no
 * probe, hook or port, run once, stopped after --timeout (default and most 3600 s), removed a day after it ends. The
 * cluster's admission policy (api-service's task-policy.yaml.tftpl) refuses any other Job from these roles, so this is
 * the only shape that runs. The task's output goes to stdout, this script's own lines to stderr. Exit code 0 when the
 * task succeeded, 1 when it failed, was refused or timed out, 2 for wrong usage.
 */
import { spawnSync } from 'node:child_process'

/** What a task may run: `admin <args>` (OPS-13, OPS-16) or `launch-status` (OPS-10), from the image's WORKDIR. */
export const TASKS = {
  admin: { command: ['bun', 'src/admin/cli.ts'], args: true },
  'launch-status': { command: ['bun', 'scripts/launch-status.ts'], args: false },
} as const

export const MAX_TIMEOUT_SECONDS = 3600
/** A finished task's Job (and its log) is removed a day later. */
export const TTL_SECONDS = 86_400

export class TaskError extends Error {
  constructor(
    message: string,
    readonly exitCode: 1 | 2 = 1,
  ) {
    super(message)
    this.name = 'TaskError'
  }
}

type Json = Record<string, unknown>
export interface Container extends Json {
  name: string
  image: string
}
export interface Deployment {
  metadata: { name: string; namespace: string }
  spec: { template: { metadata?: Json; spec: Json & { containers: Container[] } } }
}

/** `admin flags list` → the command and its arguments; refuses anything that is not a task. */
export function taskCommand(words: string[]): { command: string[]; args: string[] } {
  const [name, ...rest] = words
  if (!name) throw new TaskError('name the task after --: admin <arguments> or launch-status', 2)
  const task = TASKS[name as keyof typeof TASKS]
  if (!task) throw new TaskError(`unknown task ${JSON.stringify(name)}: admin <arguments> or launch-status`, 2)
  if (!task.args && rest.length > 0) throw new TaskError(`${name} takes no arguments`, 2)
  return { command: [...task.command], args: rest }
}

/** A Job name, unique enough and within Kubernetes' 63 characters: <service>-task-<UTC time>-<4 hex>. */
export function taskName(service: string, now: Date, random: () => number = Math.random): string {
  const stamp = now.toISOString().replace(/[-:T]/g, '').slice(0, 14)
  const suffix = Math.floor(random() * 0x10000).toString(16).padStart(4, '0')
  return `${service.slice(0, 63 - '-task-'.length - 14 - 5)}-task-${stamp}-${suffix}`
}

/** The fields a task's container never has: each could run something besides the command, or take traffic. */
const DROPPED_CONTAINER_FIELDS = ['livenessProbe', 'readinessProbe', 'startupProbe', 'lifecycle', 'ports', 'restartPolicy', 'restartPolicyRules']

/** The service pod's labels, strings only (a malformed template contributes nothing). */
function podTemplateLabels(deployment: Deployment): Record<string, string> {
  const labels = (deployment.spec.template.metadata as { labels?: unknown } | undefined)?.labels
  if (!labels || typeof labels !== 'object' || Array.isArray(labels)) return {}
  return Object.fromEntries(Object.entries(labels as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string'))
}

/**
 * The Job for a task: the Deployment's pod (its image, identity, environment, secrets, hosts and limits) with only the
 * command changed, labelled as the service's task (never as the service, so the service never routes to it).
 */
export function buildTaskJob(deployment: Deployment, opts: { service: string; name: string; command: string[]; args: string[]; timeoutSeconds: number }): Json {
  const pod = deployment.spec.template.spec
  if (pod.containers.length !== 1) throw new TaskError(`${deployment.metadata.name} has ${pod.containers.length} containers; a task runs exactly one`)
  if (!Number.isInteger(opts.timeoutSeconds) || opts.timeoutSeconds < 1 || opts.timeoutSeconds > MAX_TIMEOUT_SECONDS) {
    throw new TaskError(`--timeout must be a whole number of seconds from 1 to ${MAX_TIMEOUT_SECONDS}`, 2)
  }
  const container: Json = { ...pod.containers[0]!, command: opts.command }
  for (const field of DROPPED_CONTAINER_FIELDS) delete container[field]
  if (opts.args.length > 0) container.args = opts.args
  else delete container.args
  // The service's spread constraints select the service's pods; a task is one pod of its own.
  const { topologySpreadConstraints: _spread, ...podSpec } = pod
  const labels = { 'app.kubernetes.io/name': `nexgile-${opts.service}-task`, 'app.kubernetes.io/part-of': 'nexgile-cloud' }
  // The pod keeps the service pod's other labels: on Azure, `azure.workload.identity/use` is what gives a pod the
  // service's identity. Its name is always the task's, so no Service or NetworkPolicy of the service selects it.
  const podLabels = { ...podTemplateLabels(deployment), ...labels }
  return {
    apiVersion: 'batch/v1',
    kind: 'Job',
    metadata: { name: opts.name, namespace: deployment.metadata.namespace, labels },
    spec: {
      backoffLimit: 0,
      activeDeadlineSeconds: opts.timeoutSeconds,
      ttlSecondsAfterFinished: TTL_SECONDS,
      template: { metadata: { labels: podLabels }, spec: { ...podSpec, restartPolicy: 'Never', containers: [container] } },
    },
  }
}

export interface Kubectl {
  /** Runs kubectl; stdout, stderr and the exit status. */
  run(args: string[], input?: string): { status: number; stdout: string; stderr: string }
  sleep(ms: number): Promise<void>
}

export const systemKubectl: Kubectl = {
  run(args, input) {
    const r = spawnSync('kubectl', args, { encoding: 'utf-8', input, maxBuffer: 64 * 1024 * 1024 })
    if (r.error) throw new TaskError(`kubectl could not run: ${r.error.message}`)
    return { status: r.status ?? 1, stdout: r.stdout, stderr: r.stderr }
  },
  sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
}

/** How a Job ended, from its conditions; null while it runs. */
export function jobOutcome(job: { status?: { conditions?: { type: string; status: string; reason?: string; message?: string }[] } }): { ok: boolean; reason: string } | null {
  for (const c of job.status?.conditions ?? []) {
    if (c.status !== 'True') continue
    if (c.type === 'Complete' || c.type === 'SuccessCriteriaMet') return { ok: true, reason: 'completed' }
    if (c.type === 'Failed' || c.type === 'FailureTarget') return { ok: false, reason: [c.reason, c.message].filter(Boolean).join(': ') || 'failed' }
  }
  return null
}

interface ClusterEvent { reason?: string; message?: string; lastTimestamp?: string | null; eventTime?: string | null; involvedObject?: { name?: string } }

/** What the cluster complains about while the pod of a Job does not run: an image that is not there, no machine with room, a secret without a value. */
export function complaints(events: { items?: ClusterEvent[] }, job: string): string[] {
  const at = (event: ClusterEvent) => event.lastTimestamp ?? event.eventTime ?? ''
  const own = (events.items ?? []).filter(event => event.involvedObject?.name?.startsWith(`${job}-`) && event.message && !event.message.startsWith('Error: '))
  return [...new Set(own.sort((a, b) => at(a).localeCompare(at(b))).map(event => `${event.reason}: ${event.message!.replace(/\s+/g, ' ').slice(0, 400)}`))]
}
/** So many looks at a Job lie between two looks at what the cluster complains about: 20 seconds. */
const LOOKS = 10

export interface Said {
  out(text: string): void
  err(line: string): void
}

/** Starts a Job (`buildTaskJob`), waits until it ends and hands on what it printed. `created` runs once the cluster took it. True when it succeeded. */
export async function runJob(job: Json, what: string, command: string, io: Said, kubectl: Kubectl = systemKubectl, now: () => Date = () => new Date(), created?: (job: { name: string; uid: string }) => void): Promise<boolean> {
  const { name, namespace } = job.metadata as { name: string; namespace: string }
  const { activeDeadlineSeconds } = job.spec as { activeDeadlineSeconds: number }
  const made = kubectl.run(['create', '--filename', '-', '--output', created ? 'json' : 'name'], JSON.stringify(job))
  if (made.status !== 0) throw new TaskError(`the cluster refused the task: ${made.stderr.trim()}`)
  created?.({ name, uid: (JSON.parse(made.stdout) as { metadata: { uid: string } }).metadata.uid })
  io.err(`${what} started in ${namespace}: ${command}`)

  // Until the Job ends; activeDeadlineSeconds ends it at the latest, and the cluster marks it failed.
  const deadline = now().getTime() + (activeDeadlineSeconds + 120) * 1000
  let outcome: { ok: boolean; reason: string } | null = null
  const told = new Set<string>()
  for (let look = 1; !outcome; look++) {
    const r = kubectl.run(['get', 'job', name, '--namespace', namespace, '--output', 'json'])
    if (r.status === 0) outcome = jobOutcome(JSON.parse(r.stdout))
    if (!outcome && now().getTime() > deadline) outcome = { ok: false, reason: 'no result within the timeout' }
    if (!outcome && look % LOOKS === 0) {
      const events = kubectl.run(['get', 'events', '--namespace', namespace, '--field-selector', 'type=Warning,involvedObject.kind=Pod', '--output', 'json'])
      // whoever may not read them waits without a word, as before
      for (const line of events.status === 0 ? complaints(JSON.parse(events.stdout), name) : []) {
        if (!told.has(line)) io.err(`  the cluster says: ${line}`)
        told.add(line)
      }
    }
    if (!outcome) await kubectl.sleep(2000)
  }
  const logs = kubectl.run(['logs', `job/${name}`, '--namespace', namespace])
  if (logs.status === 0) io.out(logs.stdout)
  else io.err(`could not read the task's output: ${logs.stderr.trim()}`)
  io.err(`${what} ${outcome.ok ? 'completed' : `failed: ${outcome.reason}`}`)
  return outcome.ok
}

export async function runTask(
  argv: string[],
  io: Said,
  kubectl: Kubectl = systemKubectl,
  now: () => Date = () => new Date(),
): Promise<0 | 1 | 2> {
  try {
    // `bun task.ts -- admin …` arrives without the `--`: Bun keeps the first one for itself when nothing stands before it
    const isTaskFirst = argv.length > 0 && !argv[0]!.startsWith('-')
    const split = isTaskFirst ? 0 : argv.indexOf('--')
    const options = split < 0 ? argv : argv.slice(0, split)
    const words = isTaskFirst ? argv : split < 0 ? [] : argv.slice(split + 1)
    let service = 'platform-api'
    let timeoutSeconds = MAX_TIMEOUT_SECONDS
    for (let i = 0; i < options.length; i++) {
      const o = options[i]!
      if (o !== '--service' && o !== '--timeout') throw new TaskError(`unknown option ${o}`, 2)
      const value = options[++i]
      if (value === undefined) throw new TaskError(`${o} needs a value`, 2)
      if (o === '--service') service = value
      else timeoutSeconds = Number(value)
    }
    if (!/^[a-z][a-z0-9-]{0,40}$/.test(service)) throw new TaskError('--service must be an api-service name (platform-api)', 2)
    const { command, args } = taskCommand(words)
    const namespace = `nexgile-${service}`

    const got = kubectl.run(['get', 'deployment', service, '--namespace', namespace, '--output', 'json'])
    if (got.status !== 0) throw new TaskError(`cannot read the ${service} Deployment in ${namespace}: ${got.stderr.trim()}`)
    const name = taskName(service, now())
    const job = buildTaskJob(JSON.parse(got.stdout) as Deployment, { service, name, command, args, timeoutSeconds })

    return (await runJob(job, `task ${name}`, [...command, ...args].join(' '), io, kubectl, now)) ? 0 : 1
  } catch (err) {
    const e = err instanceof TaskError ? err : new TaskError(err instanceof Error ? err.message : String(err))
    io.err(`error: ${e.message}`)
    if (e.exitCode === 2) io.err('usage: bun infra/deploy/task.ts [--service platform-api] [--timeout <seconds>] -- admin <arguments> | launch-status')
    return e.exitCode
  }
}

if (import.meta.main) {
  const code = await runTask(process.argv.slice(2), { out: text => process.stdout.write(text), err: line => console.error(line) })
  process.exit(code)
}

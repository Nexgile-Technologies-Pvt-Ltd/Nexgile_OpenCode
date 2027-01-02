/**
 * infra/deploy/task.ts (OPS-02 step 8): the one-off task an operator or the launch-status role starts, built from the
 * service's own Deployment. A fake kubectl stands in for the cluster; scripts/__tests__/task-policy.test.ts runs the
 * same Jobs through the cluster's admission policy on a real API server.
 */
import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { buildTaskJob, jobOutcome, type Kubectl, MAX_TIMEOUT_SECONDS, runTask, taskCommand, taskName, TaskError, TTL_SECONDS } from '../task.ts'
import { IMAGE, NAMESPACE, serviceDeployment } from './service-deployment.ts'

type JobShape = {
  metadata: { name: string; namespace: string; labels: Record<string, string> }
  spec: {
    backoffLimit: number
    activeDeadlineSeconds: number
    ttlSecondsAfterFinished: number
    template: { metadata: { labels: Record<string, string>; annotations?: unknown }; spec: Record<string, unknown> & { containers: Record<string, unknown>[] } }
  }
}

const build = (command = ['bun', 'src/admin/cli.ts'], args = ['flags', 'list'], timeoutSeconds = 3600) =>
  buildTaskJob(serviceDeployment(), { service: 'platform-api', name: 'platform-api-task-20261210010203-abcd', command, args, timeoutSeconds }) as unknown as JobShape

describe('taskCommand', () => {
  test('admin takes its arguments; launch-status none', () => {
    expect(taskCommand(['admin', 'flags', 'set', 'x', '--reason', 'r b'])).toEqual({ command: ['bun', 'src/admin/cli.ts'], args: ['flags', 'set', 'x', '--reason', 'r b'] })
    expect(taskCommand(['launch-status'])).toEqual({ command: ['bun', 'scripts/launch-status.ts'], args: [] })
  })

  test('refuses an unknown task, a missing one and arguments to launch-status, as wrong usage', () => {
    for (const words of [[], ['sh', '-c', 'cat /run/secrets/DATABASE_URL'], ['bun'], ['launch-status', '--verbose']]) {
      expect(() => taskCommand(words)).toThrow(TaskError)
      try {
        taskCommand(words)
      } catch (e) {
        expect((e as TaskError).exitCode).toBe(2)
      }
    }
  })
})

describe('taskName', () => {
  test('<service>-task-<UTC time>-<4 hex>, within 63 characters even for a long service name', () => {
    const at = new Date('2026-12-10T01:02:03.456Z')
    expect(taskName('platform-api', at, () => 0.5)).toBe('platform-api-task-20261210010203-8000')
    const long = taskName('a'.repeat(41), at, () => 0)
    expect(long.length).toBeLessThanOrEqual(63)
    expect(long).toMatch(/^a+-task-20261210010203-0000$/)
  })
})

describe('buildTaskJob', () => {
  test("keeps the service's image, identity, environment, secrets, hosts and limits, and changes only the command", () => {
    const job = build()
    const own = serviceDeployment().spec.template.spec
    const pod = job.spec.template.spec
    const c = pod.containers[0]!
    expect(c.image).toBe(IMAGE)
    expect(c.command).toEqual(['bun', 'src/admin/cli.ts'])
    expect(c.args).toEqual(['flags', 'list'])
    for (const f of ['env', 'volumeMounts', 'securityContext', 'resources', 'imagePullPolicy', 'name']) expect(c[f]).toEqual(own.containers[0]![f])
    for (const f of ['serviceAccountName', 'automountServiceAccountToken', 'securityContext', 'nodeSelector', 'tolerations', 'volumes', 'enableServiceLinks']) expect(pod[f]).toEqual(own[f])
  })

  test('drops every probe, port and hook, and the spread constraints that select the service', () => {
    const deployment = serviceDeployment()
    // A container restart policy and its rules (Kubernetes 1.34's ContainerRestartRules) would restart the command.
    Object.assign(deployment.spec.template.spec.containers[0]!, { lifecycle: { preStop: { exec: { command: ['sleep', '5'] } } }, restartPolicy: 'Always', restartPolicyRules: [{ action: 'Restart', exitCodes: { operator: 'In', values: [42] } }] })
    const job = buildTaskJob(deployment, { service: 'platform-api', name: 'platform-api-task-20261210010203-abcd', command: ['bun', 'src/admin/cli.ts'], args: [], timeoutSeconds: 60 }) as unknown as JobShape
    const c = job.spec.template.spec.containers[0]!
    for (const f of ['livenessProbe', 'readinessProbe', 'startupProbe', 'lifecycle', 'ports', 'restartPolicy', 'restartPolicyRules']) expect(c).not.toHaveProperty(f)
    expect(job.spec.template.spec).not.toHaveProperty('topologySpreadConstraints')
  })

  test('is labelled as the task, never as the service, and has no annotations', () => {
    const job = build()
    const labels = { 'app.kubernetes.io/name': 'nexgile-platform-api-task', 'app.kubernetes.io/part-of': 'nexgile-cloud' }
    expect(job.spec.template.metadata).toEqual({ labels })
    expect(job.metadata).toEqual({ name: 'platform-api-task-20261210010203-abcd', namespace: NAMESPACE, labels })
  })

  test("keeps the service pod's other labels (Azure's workload identity), never its name", () => {
    const deployment = serviceDeployment()
    deployment.spec.template.metadata = {
      labels: { 'app.kubernetes.io/name': 'nexgile-platform-api', 'app.kubernetes.io/part-of': 'something-else', 'azure.workload.identity/use': 'true', odd: 7 },
    }
    const job = buildTaskJob(deployment, { service: 'platform-api', name: 'platform-api-task-20261210010203-abcd', command: ['bun', 'src/admin/cli.ts'], args: [], timeoutSeconds: 60 }) as unknown as JobShape
    expect(job.spec.template.metadata).toEqual({
      labels: { 'app.kubernetes.io/name': 'nexgile-platform-api-task', 'app.kubernetes.io/part-of': 'nexgile-cloud', 'azure.workload.identity/use': 'true' },
    })
    expect(job.metadata.labels).toEqual({ 'app.kubernetes.io/name': 'nexgile-platform-api-task', 'app.kubernetes.io/part-of': 'nexgile-cloud' })
    for (const metadata of [undefined, {}, { labels: null }, { labels: ['x'] }, { labels: 'x' }]) {
      const d = serviceDeployment()
      d.spec.template.metadata = metadata as never
      const j = buildTaskJob(d, { service: 'platform-api', name: 'n', command: ['bun', 'x'], args: [], timeoutSeconds: 10 }) as unknown as JobShape
      expect(j.spec.template.metadata).toEqual({ labels: { 'app.kubernetes.io/name': 'nexgile-platform-api-task', 'app.kubernetes.io/part-of': 'nexgile-cloud' } })
    }
  })

  test('runs once, never restarts, stops at the timeout and is removed a day after it ends', () => {
    const job = build(undefined, undefined, 120)
    expect(job.spec.backoffLimit).toBe(0)
    expect(job.spec.activeDeadlineSeconds).toBe(120)
    expect(job.spec.ttlSecondsAfterFinished).toBe(TTL_SECONDS)
    expect(job.spec.template.spec.restartPolicy).toBe('Never')
  })

  test('a task without arguments has no args field', () => {
    expect(build(['bun', 'scripts/launch-status.ts'], []).spec.template.spec.containers[0]).not.toHaveProperty('args')
  })

  test('does not change the Deployment it was built from', () => {
    const d = serviceDeployment()
    const before = JSON.stringify(d)
    buildTaskJob(d, { service: 'platform-api', name: 'n', command: ['bun', 'x'], args: [], timeoutSeconds: 10 })
    expect(JSON.stringify(d)).toBe(before)
  })

  test('refuses a timeout outside 1 to 3600 seconds, and a Deployment with more than one container', () => {
    for (const t of [0, -1, MAX_TIMEOUT_SECONDS + 1, 1.5, Number.NaN]) expect(() => build(undefined, undefined, t)).toThrow('--timeout must be a whole number of seconds from 1 to 3600')
    const two = serviceDeployment()
    two.spec.template.spec.containers.push({ name: 'sidecar', image: IMAGE })
    expect(() => buildTaskJob(two, { service: 'platform-api', name: 'n', command: ['bun', 'x'], args: [], timeoutSeconds: 10 })).toThrow('a task runs exactly one')
  })
})

describe('jobOutcome', () => {
  test('complete, failed with its reason, or still running', () => {
    expect(jobOutcome({ status: { conditions: [{ type: 'Complete', status: 'True' }] } })).toEqual({ ok: true, reason: 'completed' })
    expect(jobOutcome({ status: { conditions: [{ type: 'SuccessCriteriaMet', status: 'True' }] } })).toEqual({ ok: true, reason: 'completed' })
    expect(jobOutcome({ status: { conditions: [{ type: 'Failed', status: 'True', reason: 'DeadlineExceeded', message: 'Job was active longer than specified deadline' }] } })).toEqual({
      ok: false,
      reason: 'DeadlineExceeded: Job was active longer than specified deadline',
    })
    expect(jobOutcome({ status: { conditions: [{ type: 'Failed', status: 'False' }] } })).toBeNull()
    expect(jobOutcome({})).toBeNull()
  })
})

/** A cluster that answers each kubectl call from a script and records the calls. */
function fakeKubectl(answers: { get?: number; create?: { status: number; stderr?: string }; job?: object[]; logs?: { status: number; stdout?: string; stderr?: string } }) {
  const calls: { args: string[]; input?: string }[] = []
  const jobs = [...(answers.job ?? [])]
  const kubectl: Kubectl = {
    run(args, input) {
      calls.push({ args, input })
      if (args[0] === 'get' && args[1] === 'deployment') return answers.get === 1 ? { status: 1, stdout: '', stderr: 'Error from server (Forbidden): deployments.apps "platform-api" is forbidden' } : { status: 0, stdout: JSON.stringify(serviceDeployment()), stderr: '' }
      if (args[0] === 'create') return { status: answers.create?.status ?? 0, stdout: 'job.batch/x', stderr: answers.create?.stderr ?? '' }
      if (args[0] === 'get' && args[1] === 'job') return { status: 0, stdout: JSON.stringify(jobs.length > 1 ? jobs.shift() : jobs[0]), stderr: '' }
      if (args[0] === 'logs') return { status: answers.logs?.status ?? 0, stdout: answers.logs?.stdout ?? '', stderr: answers.logs?.stderr ?? '' }
      return { status: 1, stdout: '', stderr: 'unexpected' }
    },
    sleep: () => Promise.resolve(),
  }
  return { kubectl, calls }
}

const io = () => {
  const out: string[] = []
  const err: string[] = []
  return { out, err, io: { out: (t: string) => out.push(t), err: (l: string) => err.push(l) } }
}
const done = { status: { conditions: [{ type: 'Complete', status: 'True' }] } }
const running = { status: { active: 1 } }
const at = () => new Date('2026-12-10T01:02:03Z')

describe('runTask', () => {
  test("creates the Job from the service's Deployment, waits for it and prints its output to stdout", async () => {
    const { kubectl, calls } = fakeKubectl({ job: [running, running, done], logs: { status: 0, stdout: '{"stage":"internal"}\n' } })
    const o = io()
    expect(await runTask(['--', 'launch-status'], o.io, kubectl, at)).toBe(0)
    expect(o.out).toEqual(['{"stage":"internal"}\n'])
    expect(calls[0]!.args).toEqual(['get', 'deployment', 'platform-api', '--namespace', 'nexgile-platform-api', '--output', 'json'])
    const created = JSON.parse(calls[1]!.input!) as JobShape
    expect(created.spec.template.spec.containers[0]!.command).toEqual(['bun', 'scripts/launch-status.ts'])
    expect(created.metadata.name).toMatch(/^platform-api-task-20261210010203-[0-9a-f]{4}$/)
    expect(calls.filter(c => c.args[0] === 'get' && c.args[1] === 'job')).toHaveLength(3)
    expect(o.err.at(-1)).toMatch(/completed$/)
  })

  test("a failed task exits 1 with the cluster's reason, after printing what it printed", async () => {
    const failed = { status: { conditions: [{ type: 'Failed', status: 'True', reason: 'BackoffLimitExceeded', message: 'Job has reached the specified backoff limit' }] } }
    const { kubectl } = fakeKubectl({ job: [failed], logs: { status: 0, stdout: 'error: --reason is required\n' } })
    const o = io()
    expect(await runTask(['--', 'admin', 'flags', 'kill', 'x'], o.io, kubectl, at)).toBe(1)
    expect(o.out).toEqual(['error: --reason is required\n'])
    expect(o.err.at(-1)).toContain('failed: BackoffLimitExceeded: Job has reached the specified backoff limit')
  })

  test("a refusal by the cluster's policy exits 1 and says why", async () => {
    const { kubectl, calls } = fakeKubectl({ create: { status: 1, stderr: 'The jobs "x" is invalid: : ValidatingAdmissionPolicy denied request' } })
    const o = io()
    expect(await runTask(['--', 'admin', 'beta', 'list'], o.io, kubectl, at)).toBe(1)
    expect(o.err[0]).toContain('the cluster refused the task: The jobs "x" is invalid')
    expect(calls.some(c => c.args[0] === 'logs')).toBe(false)
  })

  test('a role that cannot read the Deployment exits 1 before creating anything', async () => {
    const { kubectl, calls } = fakeKubectl({ get: 1 })
    const o = io()
    expect(await runTask(['--', 'launch-status'], o.io, kubectl, at)).toBe(1)
    expect(o.err[0]).toContain('cannot read the platform-api Deployment in nexgile-platform-api')
    expect(calls).toHaveLength(1)
  })

  test('says once what the cluster complains about while the pod does not start, and nothing of other pods', async () => {
    const { kubectl, calls } = fakeKubectl({ job: [...Array<object>(35).fill(running), done] })
    const o = io()
    const event = (pod: string, reason: string, message: string, lastTimestamp: string) => ({ reason, message, lastTimestamp, involvedObject: { name: pod } })
    const run = kubectl.run
    kubectl.run = (args, input) => {
      if (args[1] !== 'events') return run(args, input)
      calls.push({ args, input })
      const job = (JSON.parse(calls[1]!.input!) as JobShape).metadata.name
      const first = [event(`${job}-x1`, 'FailedScheduling', '0/3 nodes are available:\n 3 had untolerated taint.', '2026-12-10T01:02:10Z'), event('platform-api-77b45-zz', 'BackOff', 'Back-off restarting', '2026-12-10T01:02:11Z')]
      const later = [event(`${job}-x1`, 'Failed', 'Error: ImagePullBackOff', '2026-12-10T01:02:40Z'), event(`${job}-x1`, 'Failed', 'Failed to pull image "x": not found', '2026-12-10T01:02:39Z')]
      const asked = calls.filter(c => c.args[1] === 'events').length
      if (asked === 3) return { status: 1, stdout: '', stderr: 'Error from server (Forbidden): events is forbidden' }
      return { status: 0, stdout: JSON.stringify({ items: asked === 1 ? first : [...later, ...first] }), stderr: '' }
    }
    expect(await runTask(['--', 'launch-status'], o.io, kubectl, at)).toBe(0)
    expect(o.err.filter(line => line.includes('the cluster says'))).toEqual(['  the cluster says: FailedScheduling: 0/3 nodes are available: 3 had untolerated taint.', '  the cluster says: Failed: Failed to pull image "x": not found'])
    expect(calls.filter(c => c.args[1] === 'events')).toHaveLength(3)
  })

  test('a task that never ends is reported once the timeout and two minutes have passed', async () => {
    let t = Date.parse('2026-12-10T01:02:03Z')
    const clock = () => new Date((t += 61_000))
    const { kubectl } = fakeKubectl({ job: [running], logs: { status: 0, stdout: '' } })
    const o = io()
    expect(await runTask(['--timeout', '60', '--', 'launch-status'], o.io, kubectl, clock)).toBe(1)
    expect(o.err.at(-1)).toContain('failed: no result within the timeout')
  })

  test('wrong usage exits 2 with the usage line, before calling the cluster', async () => {
    for (const argv of [[], ['sh'], ['--', 'sh'], ['--service'], ['--service', 'Platform_API', '--', 'launch-status'], ['--timeout', '7200', '--', 'launch-status'], ['--other', 'x', '--', 'launch-status']]) {
      const { kubectl, calls } = fakeKubectl({})
      const o = io()
      expect({ argv, code: await runTask(argv, o.io, kubectl, at) }).toEqual({ argv, code: 2 })
      expect(o.err.at(-1)).toStartWith('usage: bun infra/deploy/task.ts')
      if (!argv.includes('7200')) expect(calls).toHaveLength(0)
    }
  })

  // Bun keeps a `--` that stands first for itself, so the command of the documents arrives without it.
  // The made-up kubectl is a script of a shell, which Windows starts by no name
  test.skipIf(process.platform === 'win32').each([
    ['--', 'admin', 'flags', 'list'],
    ['--service', 'platform-api', '--', 'admin', 'flags', 'list'],
    ['admin', 'flags', 'list', '--', 'more'],
  ])('typed as the documents say it, it is understood: %s %s %s %s', (...typed) => {
    const folder = mkdtempSync(join(tmpdir(), 'nexgile-task-'))
    writeFileSync(join(folder, 'kubectl'), '#!/bin/sh\necho "asked: $*" >&2; exit 1\n', { mode: 0o755 })
    const ran = spawnSync(process.execPath, [resolve(import.meta.dir, '..', 'task.ts'), ...typed], { encoding: 'utf8', env: { ...process.env, PATH: `${folder}:${process.env.PATH}` } })
    rmSync(folder, { recursive: true })
    expect([ran.status, ran.stderr.trim()]).toEqual([1, 'error: cannot read the platform-api Deployment in nexgile-platform-api: asked: get deployment platform-api --namespace nexgile-platform-api --output json'])
  })

  test('--service picks another api-service and its namespace', async () => {
    const { kubectl, calls } = fakeKubectl({ job: [done] })
    await runTask(['--service', 'knowledge-extract', '--', 'launch-status'], io().io, kubectl, at)
    expect(calls[0]!.args).toEqual(['get', 'deployment', 'knowledge-extract', '--namespace', 'nexgile-knowledge-extract', '--output', 'json'])
  })
})

// The weekly Launch check's status job (OPS-10; its step comes with OPS-02 step 8). Workflow files are pushed by Aryan
// (#580 F), so this checks the job once it is there.
type Step = { name?: string; run?: string; uses?: string; if?: string; with?: Record<string, unknown>; env?: Record<string, string> }
type WorkflowJob = { needs?: string; if?: string; environment?: string; permissions?: Record<string, string>; steps: Step[] }
const LAUNCH_CHECK = join(resolve(import.meta.dir, '..', '..', '..'), '.github', 'workflows', 'launch-check.yml')
const launchCheck = existsSync(LAUNCH_CHECK) ? (Bun.YAML.parse(readFileSync(LAUNCH_CHECK, 'utf-8')) as { jobs: Record<string, WorkflowJob> }) : null
const statusJob = launchCheck?.jobs.status
if (!statusJob) console.log('task: launch-check.yml has no status job yet (the patch on #416 waits for Aryan, #580 F); its checks are skipped')

describe('the weekly Launch check runs the launch status as a task', () => {
  test.skipIf(!statusJob)('as the launch-status role, in production-launch-status only, with the keys kept inside one step', () => {
    const job = statusJob!
    expect(job.environment).toBe('production-launch-status')
    expect(job.permissions).toEqual({ contents: 'read', 'id-token': 'write' })
    const step = job.steps.find(s => s.run?.includes('infra/deploy/task.ts'))!
    expect(step.env).toEqual({ ROLE_ARN: '${{ vars.NEXGILE_LAUNCH_STATUS_ROLE_ARN }}', AWS_REGION: "${{ vars.NEXGILE_PRODUCTION_AWS_REGION || 'us-east-2' }}" })
    expect(step.run).toContain('aws sts assume-role-with-web-identity --role-arn "$ROLE_ARN"')
    expect(step.run).toContain('bun infra/deploy/task.ts --timeout 600 -- launch-status > status.json')
    for (const secret of ['$token', '$AWS_SECRET_ACCESS_KEY', '$AWS_SESSION_TOKEN']) expect(step.run).toContain(`echo "::add-mask::${secret}"`)
    expect(JSON.stringify(launchCheck!.jobs)).not.toContain('GITHUB_ENV')
  })

  test.skipIf(!statusJob)("hands status.json to every product's gate, which still runs when the status job did not", () => {
    const gate = launchCheck!.jobs.gate!
    expect(gate.needs).toBe('status')
    expect(gate.if).toBe('${{ !cancelled() }}')
    const get = gate.steps.find(s => s.uses?.startsWith('actions/download-artifact@'))!
    expect(get.if).toBe("needs.status.result == 'success'")
    expect(get.with).toEqual({ name: 'launch-status' })
    expect(gate.steps.findIndex(s => s === get)).toBeLessThan(gate.steps.findIndex(s => s.run?.includes('launch:check')))
  })
})

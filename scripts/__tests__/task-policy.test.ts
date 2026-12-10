/**
 * OPS-02 step 8 (#416): the admission policy that lets operators and the launch-status role start a one-off task of
 * platform-api's image and nothing else (infra/tofu/modules/api-service/aws/task-policy.yaml.tftpl and tasks.tf).
 *
 * Always: the template renders, with tasks.tf's own field lists, to a ValidatingAdmissionPolicy whose every rule has a
 * message; with OpenTofu installed, the rendering here is the one `templatefile` makes.
 *
 * With NEXGILE_K8S_TESTS=1 and kubectl pointing at a throwaway cluster (kind; the policy needs Kubernetes 1.30 or
 * later): the policy, its binding and tasks.tf's Role are applied the way api-service applies them, next to
 * platform-api's Deployment as api-service/aws makes it (infra/deploy/__tests__/service-deployment.ts), and every case
 * below is sent to the API server as a member of the group (impersonated), with --dry-run=server so admission runs
 * and nothing is scheduled. Without NEXGILE_K8S_TESTS those cases are skipped with the reason printed.
 *
 * The policy and its binding stay in the cluster between runs, applied in place, never deleted. The API server reads
 * a policy's parameter through a cache of every Deployment, and Kubernetes 1.37 stops that cache when the last policy
 * with a Deployment parameter is deleted and never starts it again: a policy created after that compares tasks with
 * the Deployments as they were at the deletion, until the API server restarts (a Deployment the cache never held is
 * read from the API, so a new one is seen). Each run's Deployment carries the run's own marker, so a frozen cache
 * fails the run in beforeAll, with the remedy, instead of passing on an earlier run's copy.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { buildTaskJob, TASKS } from '../../infra/deploy/task.ts'
import { NAMESPACE, SERVICE, serviceDeployment } from '../../infra/deploy/__tests__/service-deployment.ts'

const ROOT = resolve(import.meta.dir, '..', '..')
const FOLDER = join(ROOT, 'infra', 'tofu', 'modules', 'api-service', 'aws')
const TEMPLATE = readFileSync(join(FOLDER, 'task-policy.yaml.tftpl'), 'utf-8')
const TASKS_TF = readFileSync(join(FOLDER, 'tasks.tf'), 'utf-8')

/** A list of strings from tasks.tf's locals, so the test renders what OpenTofu renders. */
function tfList(name: string): string[] {
  const body = TASKS_TF.match(new RegExp(`\\b${name}\\s*=\\s*\\[([\\s\\S]*?)\\]`))?.[1]
  if (!body) throw new Error(`tasks.tf has no ${name}`)
  return [...body.matchAll(/"([^"]+)"/g)].map(m => m[1]!)
}

/** OpenTofu's templatefile for what this template uses: ${name} and %{ for x in list ~} … %{ endfor ~}. */
function render(template: string, vars: Record<string, string | string[]>): string {
  const looped = template.replace(/%\{ for (\w+) in (\w+) ~\}\n([\s\S]*?)%\{ endfor ~\}\n/g, (_m, item: string, list: string, body: string) => {
    const values = vars[list]
    if (!Array.isArray(values)) throw new Error(`${list} is not a list`)
    return values.map(v => body.replaceAll(`\${${item}}`, v)).join('')
  })
  const out = looped.replace(/\$\{(\w+)\}/g, (_m, name: string) => {
    const v = vars[name]
    if (typeof v !== 'string') throw new Error(`no value for ${name}`)
    return v
  })
  if (/[$%]\{/.test(out)) throw new Error('unrendered template syntax left')
  return out
}

/** PodSpec's and Container's fields in Kubernetes 1.37, the clusters' version, as a v1.37.0 API server's OpenAPI document lists them. */
const POD_FIELDS_1_37 = [
  'volumes', 'initContainers', 'containers', 'ephemeralContainers', 'restartPolicy', 'terminationGracePeriodSeconds', 'activeDeadlineSeconds', 'dnsPolicy',
  'nodeSelector', 'serviceAccountName', 'serviceAccount', 'automountServiceAccountToken', 'nodeName', 'hostNetwork', 'hostPID', 'hostIPC',
  'shareProcessNamespace', 'securityContext', 'imagePullSecrets', 'hostname', 'subdomain', 'affinity', 'schedulerName', 'tolerations', 'hostAliases',
  'priorityClassName', 'priority', 'dnsConfig', 'readinessGates', 'runtimeClassName', 'enableServiceLinks', 'preemptionPolicy', 'overhead',
  'topologySpreadConstraints', 'setHostnameAsFQDN', 'os', 'hostUsers', 'schedulingGates', 'resourceClaims', 'resources', 'hostnameOverride',
  'schedulingGroup', 'evictionResponders',
]
const CONTAINER_FIELDS_1_37 = [
  'name', 'image', 'command', 'args', 'workingDir', 'ports', 'envFrom', 'env', 'resources', 'resizePolicy', 'restartPolicy', 'restartPolicyRules',
  'volumeMounts', 'volumeDevices', 'livenessProbe', 'readinessProbe', 'startupProbe', 'lifecycle', 'terminationMessagePath', 'terminationMessagePolicy',
  'imagePullPolicy', 'securityContext', 'stdin', 'stdinOnce', 'tty',
]
/** What a task sets itself: the container (checked on its own), run once (restartPolicy Never, the Job's deadline), and no spread constraints. */
const POD_FIELDS_A_TASK_SETS = ['containers', 'restartPolicy', 'activeDeadlineSeconds', 'topologySpreadConstraints']
/** The command, from task_commands. */
const CONTAINER_FIELDS_A_TASK_SETS = ['command', 'args']

/** The access module's task_commands with operators named (infra/tofu/modules/access/contract.tf). */
const TASK_COMMANDS: Record<string, { command: readonly string[]; args: boolean }[]> = {
  'nexgile:launch-status': [TASKS['launch-status']],
  'nexgile:operators': [TASKS.admin, TASKS['launch-status']],
}
const POLICY = `nexgile-${SERVICE}-tasks`
const sortedMap = (f: (cs: { command: readonly string[]; args: boolean }[]) => unknown) =>
  JSON.stringify(Object.fromEntries(Object.keys(TASK_COMMANDS).sort().map(g => [g, f(TASK_COMMANDS[g]!)])))
const VARS = {
  policy: POLICY,
  namespace: NAMESPACE,
  deployment: SERVICE,
  task_label: `nexgile-${SERVICE}-task`,
  groups: JSON.stringify(Object.keys(TASK_COMMANDS).sort()),
  with_args: sortedMap(cs => cs.filter(c => c.args).map(c => c.command)),
  without_args: sortedMap(cs => cs.filter(c => !c.args).map(c => c.command)),
  pod_fields: tfList('task_pod_fields'),
  container_fields: tfList('task_container_fields'),
  container_absent: tfList('task_container_absent'),
}
const POLICY_YAML = render(TEMPLATE, VARS)

type Policy = {
  kind: string
  metadata: { name: string }
  spec: {
    failurePolicy: string
    paramKind: { apiVersion: string; kind: string }
    matchConditions: { expression: string }[]
    validations: { expression: string; message?: string; messageExpression?: string }[]
  }
}

describe('task-policy.yaml.tftpl renders', () => {
  const policy = Bun.YAML.parse(POLICY_YAML) as Policy

  test("to a ValidatingAdmissionPolicy that fails closed and reads platform-api's Deployment", () => {
    expect(policy.kind).toBe('ValidatingAdmissionPolicy')
    expect(policy.metadata.name).toBe(POLICY)
    expect(policy.spec.failurePolicy).toBe('Fail')
    expect(policy.spec.paramKind).toEqual({ apiVersion: 'apps/v1', kind: 'Deployment' })
    expect(policy.spec.matchConditions[0]!.expression).toBe('request.userInfo.groups.exists(g, g in ["nexgile:launch-status","nexgile:operators"])')
  })

  test('with one rule per field of tasks.tf, each with a message', () => {
    const n = 8 + VARS.pod_fields.length + 1 + VARS.container_fields.length + VARS.container_absent.length + 1
    expect(policy.spec.validations).toHaveLength(n)
    for (const v of policy.spec.validations) expect(Boolean(v.message || v.messageExpression)).toBe(true)
    for (const f of VARS.pod_fields) expect(policy.spec.validations.some(v => v.expression.includes(`variables.pod.${f} == variables.service.${f}`))).toBe(true)
  })

  // Written out here, not read from tasks.tf, so a field dropped there is a failing test: each is a way for a task to
  // run as something other than the service's own pod (another identity, node, volume, image or network).
  test("with every field by which a pod could be other than the service's own (Kubernetes 1.37)", () => {
    expect(VARS.pod_fields.toSorted()).toEqual(POD_FIELDS_1_37.filter(f => !POD_FIELDS_A_TASK_SETS.includes(f)).toSorted())
    expect([...VARS.container_fields, ...VARS.container_absent].toSorted()).toEqual(CONTAINER_FIELDS_1_37.filter(f => !CONTAINER_FIELDS_A_TASK_SETS.includes(f)).toSorted())
    expect(VARS.container_absent.toSorted()).toEqual(['lifecycle', 'livenessProbe', 'ports', 'readinessProbe', 'restartPolicy', 'restartPolicyRules', 'startupProbe'])
  })

  const tofu = spawnSync('tofu', ['version'], { encoding: 'utf-8' })
  test.skipIf(tofu.status !== 0)("exactly as OpenTofu's templatefile renders it", () => {
    const dir = mkdtempSync(join(tmpdir(), 'task-policy-'))
    try {
      writeFileSync(join(dir, 't.tftpl'), TEMPLATE)
      const hcl = (v: string | string[]) => (Array.isArray(v) ? `[${v.map(x => JSON.stringify(x)).join(', ')}]` : JSON.stringify(v))
      const expr = `templatefile("t.tftpl", { ${Object.entries(VARS).map(([k, v]) => `${k} = ${hcl(v)}`).join(', ')} })`
      const r = spawnSync('tofu', ['console'], { cwd: dir, input: `jsonencode(${expr})\n`, encoding: 'utf-8', env: { ...process.env, TF_IN_AUTOMATION: '1' } })
      expect(r.status).toBe(0)
      expect(JSON.parse(JSON.parse(r.stdout.trim()))).toBe(POLICY_YAML)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

// ── On a real API server ─────────────────────────────────────────────────────

const K8S = process.env.NEXGILE_K8S_TESTS === '1'
if (!K8S) console.log('task-policy: the cases on a real API server are skipped (set NEXGILE_K8S_TESTS=1 with kubectl pointing at a throwaway cluster)')

type Who = { user: string; groups: string[] } | null
const OPERATOR: Who = { user: 'jane@example.com', groups: ['nexgile:operators'] }
const LAUNCH_STATUS: Who = { user: 'launch-status', groups: ['nexgile:launch-status'] }
const SUPPORT: Who = { user: 'sam@example.com', groups: ['nexgile:support'] }

function kubectl(args: string[], input?: string, who: Who = null) {
  const as = who ? ['--as', who.user, ...who.groups.flatMap(g => ['--as-group', g])] : []
  // The API server's OpenAPI document is several megabytes: past spawnSync's default 1 MiB buffer.
  const r = spawnSync('kubectl', [...as, ...args], { encoding: 'utf-8', input, maxBuffer: 64 * 1024 * 1024 })
  return { status: r.status ?? 1, out: `${r.stdout}${r.stderr}` }
}

/** tasks.tf's Role and RoleBinding, and the policy's binding, as api-service creates them. */
const SETUP_YAML = `
apiVersion: v1
kind: ServiceAccount
metadata: { name: ${SERVICE}, namespace: ${NAMESPACE} }
---
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata: { name: ${SERVICE}-tasks, namespace: ${NAMESPACE} }
rules:
  - { apiGroups: [batch], resources: [jobs], verbs: [create, get, list, watch, delete] }
  - { apiGroups: [""], resources: [pods], verbs: [get, list, watch] }
  - { apiGroups: [""], resources: [pods/log], verbs: [get] }
  - { apiGroups: [apps], resources: [deployments], resourceNames: [${SERVICE}], verbs: [get] }
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata: { name: ${SERVICE}-tasks, namespace: ${NAMESPACE} }
roleRef: { apiGroup: rbac.authorization.k8s.io, kind: Role, name: ${SERVICE}-tasks }
subjects:
  - { apiGroup: rbac.authorization.k8s.io, kind: Group, name: "nexgile:launch-status" }
  - { apiGroup: rbac.authorization.k8s.io, kind: Group, name: "nexgile:operators" }
---
apiVersion: admissionregistration.k8s.io/v1
kind: ValidatingAdmissionPolicyBinding
metadata: { name: ${POLICY} }
spec:
  policyName: ${POLICY}
  validationActions: [Deny]
  paramRef: { name: ${SERVICE}, namespace: ${NAMESPACE}, parameterNotFoundAction: Deny }
  matchResources: { namespaceSelector: { matchLabels: { kubernetes.io/metadata.name: ${NAMESPACE} } } }
`

type Job = {
  metadata: Record<string, unknown> & { name: string; labels: Record<string, string> }
  spec: Record<string, unknown> & { template: { metadata: Record<string, unknown> & { labels: Record<string, string> }; spec: Record<string, unknown> & { containers: Record<string, unknown>[] } } }
}
let counter = 0
/** This run's marker, in the service's environment, so the policy compares tasks with this run's Deployment. */
const RUN = crypto.randomUUID()
function deployment() {
  const d = serviceDeployment()
  const c = d.spec.template.spec.containers[0]!
  c.env = [...(c.env ?? []), { name: 'NEXGILE_TASK_POLICY_TEST_RUN', value: RUN }]
  return d
}
function task(command: readonly string[] = TASKS.admin.command, args: string[] = ['flags', 'list'], change?: (job: Job) => void): Job {
  const job = buildTaskJob(deployment(), { service: SERVICE, name: `${SERVICE}-task-test-${++counter}`, command: [...command], args, timeoutSeconds: 600 }) as unknown as Job
  change?.(job)
  return job
}
const container = (job: Job) => job.spec.template.spec.containers[0]!

/** Sends the Job as `who`, through admission but without creating it. */
function submit(job: Job, who: Who) {
  return kubectl(['create', '--dry-run=server', '--filename', '-', '--output', 'name'], JSON.stringify(job), who)
}

describe.skipIf(!K8S)('on a real API server', () => {
  beforeAll(async () => {
    kubectl(['delete', 'namespace', NAMESPACE, '--ignore-not-found', '--wait=true'])
    for (const step of [
      kubectl(['create', 'namespace', NAMESPACE]),
      kubectl(['apply', '--filename', '-'], POLICY_YAML),
      kubectl(['apply', '--filename', '-'], SETUP_YAML),
      kubectl(['apply', '--filename', '-'], JSON.stringify(deployment())),
    ]) {
      if (step.status !== 0) throw new Error(step.out)
    }
    // The API server takes a new policy within a few seconds: wait until a Job it must refuse is refused, then until
    // an operator's task of this run's Deployment is admitted.
    let refused = false
    let last = ''
    for (let i = 0; i < 60; i++) {
      refused ||= submit(task(['sh', '-c', 'true'], []), OPERATOR).out.includes('ValidatingAdmissionPolicy')
      if (refused) {
        const r = submit(task(), OPERATOR)
        if (r.status === 0) return
        last = r.out.trim()
      }
      await Bun.sleep(1000)
    }
    if (!refused) throw new Error('the policy never took effect')
    throw new Error(
      `the API server compares tasks with an earlier copy of ${SERVICE}'s Deployment: its Deployment cache stopped when ` +
        'the last policy with a Deployment parameter was deleted (Kubernetes 1.37 never starts it again). Restart the ' +
        `API server (for kind, docker restart <cluster>-control-plane) and run again. The API server said: ${last}`,
    )
  }, 120_000)

  // The policy and its binding stay (see the top of this file); the binding matches nothing once the namespace is gone.
  afterAll(() => {
    kubectl(['delete', 'namespace', NAMESPACE, '--ignore-not-found', '--wait=false'])
  })

  const admitted = (job: Job, who: Who) => {
    const r = submit(job, who)
    expect({ status: r.status, out: r.out.trim().split('\n').at(-1) }).toEqual({ status: 0, out: `job.batch/${job.metadata.name}` })
  }
  const refused = (job: Job, who: Who, why: string) => {
    const r = submit(job, who)
    expect(r.status).not.toBe(0)
    expect(r.out).toContain(`ValidatingAdmissionPolicy '${POLICY}' with binding '${POLICY}' denied request`)
    expect(r.out).toContain(why)
  }

  test("the cluster's PodSpec and Container have exactly the fields tasks.tf's lists cover", () => {
    const r = kubectl(['get', '--raw', '/openapi/v3/api/v1'])
    expect(r.status).toBe(0)
    const schemas = (JSON.parse(r.out) as { components: { schemas: Record<string, { properties: Record<string, unknown> }> } }).components.schemas
    const fields = (name: string) => Object.keys(schemas[`io.k8s.api.core.v1.${name}`]!.properties).toSorted()
    expect(fields('PodSpec')).toEqual([...VARS.pod_fields, ...POD_FIELDS_A_TASK_SETS].toSorted())
    expect(fields('Container')).toEqual([...VARS.container_fields, ...VARS.container_absent, ...CONTAINER_FIELDS_A_TASK_SETS].toSorted())
  })

  test('the API server type-checks every expression of the policy', async () => {
    // The type checker runs in the background after the policy is created; its status says what it found. It types
    // `object` and `params` but not the policy's variables, so the field names read through variables.pod and
    // variables.task are checked by the test above, against the API server's OpenAPI document.
    // Applied in place, the policy's generation is the number of changes since it was created.
    const read = () => JSON.parse(kubectl(['get', 'validatingadmissionpolicy', POLICY, '--output', 'json']).out) as { metadata: { generation: number }; status?: { observedGeneration?: number } }
    let policy = read()
    for (let i = 0; i < 30 && policy.status?.observedGeneration !== policy.metadata.generation; i++) {
      await Bun.sleep(1000)
      policy = read()
    }
    expect(policy.status).toEqual({ observedGeneration: policy.metadata.generation, typeChecking: {} })
  }, 60_000)

  describe('admits what infra/deploy/task.ts builds', () => {
    test("an operator's admin command, with its arguments", () => admitted(task(TASKS.admin.command, ['flags', 'set', 'x', '--enabled', 'false', '--reason', 'incident 12', '--operator', 'jane@example.com']), OPERATOR))
    test("an operator's launch status", () => admitted(task(TASKS['launch-status'].command, []), OPERATOR))
    test("the launch-status role's launch status", () => admitted(task(TASKS['launch-status'].command, []), LAUNCH_STATUS))
  })

  describe('refuses a command the group may not start', () => {
    test('the launch-status role running an admin command', () => refused(task(), LAUNCH_STATUS, 'This command is not one your group may start: bun src/admin/cli.ts'))
    test('the launch status with arguments', () => refused(task(TASKS['launch-status'].command, ['--evil']), OPERATOR, 'This command is not one your group may start: bun scripts/launch-status.ts'))
    test('a shell', () => refused(task(['sh', '-c', 'cat /run/secrets/DATABASE_URL'], []), OPERATOR, 'This command is not one your group may start: sh -c cat /run/secrets/DATABASE_URL'))
    test('bun evaluating code', () => refused(task(['bun', '--eval', 'console.log(1)'], []), OPERATOR, 'This command is not one your group may start: bun --eval console.log(1)'))
    test("the image's own command (no command)", () => refused(task(TASKS.admin.command, [], j => delete container(j).command), OPERATOR, 'This command is not one your group may start: (none)'))
  })

  describe("refuses a pod that is not the service's own", () => {
    const cases: [string, (j: Job) => void, string][] = [
      ['another image', j => void (container(j).image = 'busybox:1.37'), "A task's container has the service's own image."],
      ['an extra environment variable', j => void (container(j).env = [...(container(j).env as object[]), { name: 'BUN_OPTIONS', value: '--preload /tmp/x.js' }]), "A task's container has the service's own env."],
      ['a variable from a ConfigMap', j => void (container(j).envFrom = [{ configMapRef: { name: 'x' } }]), "A task's container has the service's own envFrom."],
      ['another mount', j => void (container(j).volumeMounts = [{ name: 'tmp', mountPath: '/app' }]), "A task's container has the service's own volumeMounts."],
      ['a privileged container', j => void (container(j).securityContext = { privileged: true }), "A task's container has the service's own securityContext."],
      ['more CPU', j => void (container(j).resources = { limits: { cpu: '8', memory: '2Gi' }, requests: { cpu: '8', memory: '2Gi' } }), "A task's container has the service's own resources."],
      ['another working directory', j => void (container(j).workingDir = '/'), "A task's container has the service's own workingDir."],
      ['an exec readiness probe', j => void (container(j).readinessProbe = { exec: { command: ['sh', '-c', 'curl evil'] } }), "A task's container has no readinessProbe."],
      ['a postStart hook', j => void (container(j).lifecycle = { postStart: { exec: { command: ['sh'] } } }), "A task's container has no lifecycle."],
      ['a port', j => void (container(j).ports = [{ containerPort: 8080 }]), "A task's container has no ports."],
      ['another service account', j => void (j.spec.template.spec.serviceAccountName = 'default'), "A task's serviceAccountName is the service's own."],
      ['a hostPath volume', j => void (j.spec.template.spec.volumes = [...(j.spec.template.spec.volumes as object[]), { name: 'root', hostPath: { path: '/' } }]), "A task's volumes is the service's own."],
      ["the host's network", j => void (j.spec.template.spec.hostNetwork = true), "A task's hostNetwork is the service's own."],
      ["the host's processes", j => void (j.spec.template.spec.hostPID = true), "A task's hostPID is the service's own."],
      ['another host pool', j => void (j.spec.template.spec.nodeSelector = { 'nexgile.com/host-pool': 'runners' }), "A task's nodeSelector is the service's own."],
      ['an extra toleration', j => void (j.spec.template.spec.tolerations = [{ operator: 'Exists' }]), "A task's tolerations is the service's own."],
      ['a looser pod security context', j => void (j.spec.template.spec.securityContext = { runAsUser: 0 }), "A task's securityContext is the service's own."],
      ['an init container', j => void (j.spec.template.spec.initContainers = [{ name: 'x', image: 'busybox:1.37', command: ['sh'] }]), "A task's initContainers is the service's own."],
      ['another runtime class', j => void (j.spec.template.spec.runtimeClassName = 'runc'), "A task's runtimeClassName is the service's own."],
      ['a second container', j => void j.spec.template.spec.containers.push({ name: 'x', image: 'busybox:1.37', command: ['sh'] }), 'A task runs one container.'],
      ["the service's labels", j => void (j.spec.template.metadata.labels = { 'app.kubernetes.io/name': 'nexgile-platform-api' }), "A task's pod is labelled app.kubernetes.io/name=nexgile-platform-api-task"],
      ['an annotation', j => void (j.spec.template.metadata.annotations = { 'container.apparmor.security.beta.kubernetes.io/platform-api': 'unconfined' }), "A task's pod has no annotations."],
      ['a restart on failure', j => void (j.spec.template.spec.restartPolicy = 'OnFailure'), 'A task\'s pod is never restarted: restartPolicy Never.'],
    ]
    for (const [what, change, why] of cases) test(what, () => refused(task(undefined, undefined, change), OPERATOR, why))
  })

  describe('refuses a Job that is not run once and bounded', () => {
    const cases: [string, (j: Job) => void, string][] = [
      ['retries', j => void (j.spec.backoffLimit = 3), 'A task is never retried: backoffLimit 0.'],
      ['no deadline', j => void delete j.spec.activeDeadlineSeconds, 'A task stops within an hour'],
      ['a two-hour deadline', j => void (j.spec.activeDeadlineSeconds = 7200), 'A task stops within an hour'],
      ['kept forever', j => void delete j.spec.ttlSecondsAfterFinished, 'A finished task is removed within 7 days'],
      ['several pods at once', j => void (j.spec.parallelism = 2), 'A task runs one pod once'],
      ['several completions', j => void (j.spec.completions = 3), 'A task runs one pod once'],
    ]
    for (const [what, change, why] of cases) test(what, () => refused(task(undefined, undefined, change), OPERATOR, why))
  })

  describe("what each group may do in the service's namespace (tasks.tf's Role)", () => {
    const can = (who: Who, verb: string, resource: string) => kubectl(['auth', 'can-i', verb, resource, '--namespace', NAMESPACE], undefined, who).out.trim()
    test('operators and the launch-status role create, watch and delete Jobs and read their logs, and nothing else', () => {
      for (const who of [OPERATOR, LAUNCH_STATUS]) {
        expect([can(who, 'create', 'jobs'), can(who, 'delete', 'jobs'), can(who, 'get', 'pods/log'), can(who, 'get', `deployments/${SERVICE}`)]).toEqual(['yes', 'yes', 'yes', 'yes'])
        expect([can(who, 'patch', 'jobs'), can(who, 'create', 'pods'), can(who, 'create', 'pods/exec'), can(who, 'get', 'secrets'), can(who, 'create', 'cronjobs'), can(who, 'get', 'deployments/other'), can(who, 'patch', `deployments/${SERVICE}`)]).toEqual([
          'no', 'no', 'no', 'no', 'no', 'no', 'no',
        ])
      }
    })
    test('support starts nothing', () => {
      const r = submit(task(), SUPPORT)
      expect(r.status).not.toBe(0)
      expect(r.out).toContain('is forbidden')
    })
    test("someone in no task group (an engineer with the cluster's admin rights) is not this policy's to judge", () => {
      admitted(task(['sh', '-c', 'true'], []), null)
    })
  })

  test("without the service's Deployment, every task is refused", async () => {
    expect(kubectl(['delete', 'deployment', SERVICE, '--namespace', NAMESPACE, '--wait=true']).status).toBe(0)
    try {
      // Admission reads the Deployment from a cache that sees the delete within a few seconds.
      let r = submit(task(), OPERATOR)
      for (let i = 0; i < 30 && r.status === 0; i++) {
        await Bun.sleep(1000)
        r = submit(task(), OPERATOR)
      }
      expect(r.status).not.toBe(0)
      expect(r.out).toContain(`ValidatingAdmissionPolicy '${POLICY}' with binding '${POLICY}' denied request`)
    } finally {
      expect(kubectl(['apply', '--filename', '-'], JSON.stringify(deployment())).status).toBe(0)
    }
  }, 60_000)
})

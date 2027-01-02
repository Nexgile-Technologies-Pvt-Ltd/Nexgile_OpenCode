/**
 * SHP-1 (#1437): infra/agent-runtime/chart. What Helm makes of it, and the whole of it in a cluster of its own, with a made-up company
 * (infra/agent-runtime/kind) that has the rules of a strict one: no pod with rights, no image from outside its registry, a database that
 * lets nobody in without encryption, and a certificate authority of its own.
 *
 *   docker build -f infra/Dockerfile.agent-runtime -t nexgile/agent-runtime:dev .
 *   kind create cluster --name agents --config infra/agent-runtime/kind/cluster.yaml
 *   NEXGILE_KIND_TESTS=agents bun test ./infra/tests/agent-runtime-chart.test.ts     # the name of the cluster
 *
 * With gVisor in the cluster (sh infra/agent-runtime/kind/gvisor.sh agents) and the image nexgile/agent-box:dev, programs run there in sealed boxes, too.
 *
 * With the image nexgile/agent-office:dev, a file of an old Office program is read there, too.
 *
 * The network of kind enforces no rules where the kernel has no NFT_QUEUE, and one test fails then. infra/agent-runtime/kind/cluster.yaml
 * says how to run it with another network.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { FORM_LIMITS } from '../../packages/agent-runtime/src/people/form.ts'
import { parseOfficeSettings } from '../../apps/agent-runtime/src/office-settings.ts'
import { parseBoxesSettings } from '../../apps/agent-runtime/src/boxes-settings.ts'
import { generateKeys } from '../../packages/agent-spec/src/release/index.ts'
import { missingFor } from '../agent-runtime/compose/files.ts'
import { DEV_LEDGERLY } from '../dev/fake-business.ts'
import { ROOT } from '../image-rules.ts'

// the first start of Helm reads the whole program from a disk that has just built an image: 5 seconds were not enough on GitHub
setDefaultTimeout(30_000)

const HERE = join(ROOT, 'infra/agent-runtime')
const CHART = join(HERE, 'chart')
const CLUSTER = process.env.NEXGILE_KIND_TESTS ?? ''
const IMAGE = process.env.NEXGILE_IMAGE_AGENT_RUNTIME || 'nexgile/agent-runtime:dev'

const BOX_IMAGE = process.env.NEXGILE_IMAGE_AGENT_BOX || 'nexgile/agent-box:dev'
const OFFICE_IMAGE = process.env.NEXGILE_IMAGE_AGENT_OFFICE || 'nexgile/agent-office:dev'
const hasOfficeImage = CLUSTER !== '' && spawnSync('docker', ['image', 'inspect', OFFICE_IMAGE]).status === 0
const hasGvisor = CLUSTER !== '' && spawnSync('kubectl', ['--context', `kind-${CLUSTER}`, 'get', 'runtimeclass', 'gvisor']).status === 0

interface Result { status: number | null; stdout: string; stderr: string }
const run = (command: string, args: string[], input?: string): Result => spawnSync(command, args, { encoding: 'utf8', input, maxBuffer: 64 << 20 })
/** The words of a command that has to work. */
function must(command: string, args: string[], input?: string): string {
  const { status, stdout, stderr } = run(command, args, input)
  if (status !== 0) throw new Error(`${command} ${args.join(' ')}\n${stdout}${stderr}`)
  return stdout
}

interface Resource {
  kind: string
  metadata: { name: string; annotations?: Record<string, string> }
  spec?: any
  data?: Record<string, string>
}

/** What the made-up company in the cluster needs beside the image of the Runtime. */
const COMPANY = ['infra/dev', 'infra/agent-runtime', 'packages/server-core/src/account/__tests__', 'packages/server-core/src/office/x509.ts', 'packages/ui/src/styles', 'packages/agent-runtime/examples', 'apps/agent-runtime/src/__tests__/browser.ts']

const folder = mkdtempSync(join(tmpdir(), 'agent-runtime-chart-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))
writeFileSync(join(folder, 'boxes-key'), randomBytes(32).toString('hex'))
const SETTINGS = join(HERE, 'kind/runtime.yaml')
/** The least that an installation has to say. */
/** The name service of a cluster, and one that each machine has for itself: its pods, and its addresses at NodeLocal DNSCache, LocalDNS of Azure and Cloud DNS of Google. */
const NAMES = [...['kube-dns', 'node-local-dns'].map((app) => ({ namespaceSelector: {}, podSelector: { matchLabels: { 'k8s-app': app } } })), ...['169.254.20.10', '169.254.10.10', '169.254.10.11', '169.254.169.254'].map((address) => ({ ipBlock: { cidr: `${address}/32` } }))]
const LEAST = { image: { repository: 'registry.acme.test/nexgile/agent-runtime', digest: `sha256:${'0'.repeat(64)}` }, migration: { ownerSecret: { name: 'agents-owner' } }, network: { targets: [{ name: 'database', to: [{ ipBlock: { cidr: '10.20.0.0/24' } }], ports: [5432] }] } }

function values(more: object): string {
  const file = join(folder, `values-${crypto.randomUUID()}.yaml`)
  writeFileSync(file, JSON.stringify(more))
  return file
}

/** In `--set-file settings=<path>`, Helm takes a `\` for the sign that goes before a comma, so a path of Windows needs `/`. */
function render(more: object, args = ['--set-file', `settings=${SETTINGS}`]): { resources: Resource[]; problem: string } {
  const { status, stdout, stderr } = run('helm', ['template', 'agents', CHART, '--namespace', 'agents', '--values', values(more), ...args.map((arg) => (/^settings=[A-Z]:\\/.test(arg) ? arg.replaceAll('\\', '/') : arg))])
  if (status !== 0) return { resources: [], problem: stderr }
  return { resources: stdout.split(/^---$/m).map((text) => Bun.YAML.parse(text) as Resource | null).filter((one) => one !== null), problem: '' }
}
/** What an installation adds for sealed boxes, and its settings with the line that names their service. */
const BOXES = { enabled: true, image: { repository: 'registry.acme.test/nexgile/agent-box', digest: `sha256:${'1'.repeat(64)}` }, keySecret: { name: 'agents-files' } }
const WITH_BOXES = join(folder, 'with-boxes.yaml')
writeFileSync(WITH_BOXES, `${readFileSync(SETTINGS, 'utf8')}boxes: { address: "http://agents-boxes:4160", requireTls: false, key: { file: /run/secrets/agents/boxes-key } }\n`)
/** What an installation adds for files of old Office programs. */
const OFFICE = { enabled: true, image: { repository: 'registry.acme.test/nexgile/agent-office', digest: `sha256:${'2'.repeat(64)}` }, keySecret: { name: 'agents-files' } }
const WITH_OFFICE = join(folder, 'with-office.yaml')
writeFileSync(WITH_OFFICE, `${readFileSync(SETTINGS, 'utf8')}office: { address: "http://agents-office:4170", requireTls: false, key: { file: /run/secrets/agents/office-key } }\n`)
const find = (resources: Resource[], kind: string, name = 'agents'): Resource => {
  const found = resources.find((one) => one.kind === kind && one.metadata.name === name)
  if (!found) throw new Error(`There is no ${kind} ${name}.`)
  return found
}

test('the image of the made-up company has every file that its programs load', () => {
  expect(missingFor(readdirSync(join(HERE, 'kind')).filter((file) => file.endsWith('.ts')).map((file) => `infra/agent-runtime/kind/${file}`), COMPANY)).toEqual([])
})

describe.skipIf(Bun.which('helm') === null)('what Helm makes of the chart', () => {
  test('every pod runs without rights, with a file system that is only read, and with limits', () => {
    const { resources } = render(LEAST)
    const pods = [find(resources, 'Deployment').spec.template.spec, find(resources, 'Job', 'agents-migrate').spec.template.spec, find(resources, 'Pod', 'agents-test').spec]
    for (const pod of pods) {
      expect(pod).toMatchObject({ automountServiceAccountToken: false, securityContext: { runAsNonRoot: true, runAsUser: 10001, seccompProfile: { type: 'RuntimeDefault' } } })
      for (const container of pod.containers) {
        expect(container.securityContext).toEqual({ allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: ['ALL'] } })
        expect(container.resources.limits.memory).toBeString()
        // its last words say why it ended
        expect(container.terminationMessagePolicy).toBe('FallbackToLogsOnError')
        expect(container.image).toBe(`registry.acme.test/nexgile/agent-runtime@sha256:${'0'.repeat(64)}`)
      }
    }
  })

  test('the Runtime alone may write into a temporary folder, for the tests of a draft', () => {
    const { resources } = render(LEAST)
    const [runtime, migration] = [find(resources, 'Deployment').spec.template.spec, find(resources, 'Job', 'agents-migrate').spec.template.spec]
    expect(runtime.containers[0].volumeMounts).toContainEqual({ name: 'temporary', mountPath: '/tmp' })
    // it goes with the pod, and cannot fill the disk of the machine
    expect(runtime.volumes).toContainEqual({ name: 'temporary', emptyDir: { sizeLimit: '1Gi' } })
    expect(migration.containers[0].volumeMounts.map((one: { mountPath: string }) => one.mountPath)).toEqual(['/etc/nexgile-agents'])
  })

  test('two replicas on two machines, which are asked whether they live and whether they can work', () => {
    const { spec } = find(render(LEAST).resources, 'Deployment')
    const [container] = spec.template.spec.containers
    expect(spec).toMatchObject({ replicas: 2, strategy: { rollingUpdate: { maxSurge: 1, maxUnavailable: 0 } } })
    expect(spec.template.spec.topologySpreadConstraints.map((one: { topologyKey: string }) => one.topologyKey)).toEqual(['kubernetes.io/hostname', 'topology.kubernetes.io/zone'])
    expect([container.livenessProbe.httpGet.path, container.readinessProbe.httpGet.path]).toEqual(['/health/live', '/health/ready'])
    // docs/agents/runtime.md: 40 seconds for the end, after the 5 in which nothing new comes any more
    expect(spec.template.spec.terminationGracePeriodSeconds).toBeGreaterThanOrEqual(45)
  })

  test('in maintenance, one pod waits for commands and nothing of the Runtime works beside it', () => {
    const { spec } = find(render({ ...LEAST, maintenance: true }).resources, 'Deployment')
    const [container] = spec.template.spec.containers
    // "Recreate": the pods that worked are gone before this one comes
    expect(spec).toMatchObject({ replicas: 1, strategy: { type: 'Recreate' } })
    expect(spec.strategy.rollingUpdate).toBeUndefined()
    expect(container).toMatchObject({ command: ['sleep', 'infinity'], volumeMounts: expect.arrayContaining([expect.objectContaining({ mountPath: '/etc/nexgile-agents' })]) })
    for (const name of ['args', 'ports', 'livenessProbe', 'readinessProbe', 'startupProbe', 'lifecycle']) expect(container[name]).toBeUndefined()
  })

  test('only the task of the migration gets the login of the owner', () => {
    const { resources } = render(LEAST)
    const holders = resources.filter((one) => JSON.stringify(one).includes('agents-owner')).map(({ kind, metadata }) => `${kind} ${metadata.name}`)
    expect(holders).toEqual(['Job agents-migrate'])
    expect(find(resources, 'Job', 'agents-migrate').metadata.annotations?.['helm.sh/hook']).toBe('pre-install,pre-upgrade')
    expect(render({ ...LEAST, migration: { enabled: false } }).resources.some(({ kind }) => kind === 'Job')).toBe(false)
  })

  test('where agents search by meaning, a task beside the work builds the indexes that take long', () => {
    const settings = (features: string): string => {
      const file = join(folder, `features-${crypto.randomUUID()}.yaml`)
      writeFileSync(file, readFileSync(SETTINGS, 'utf8').replace('    forTests: true\n', `    forTests: true\n    features: ${features}\n`))
      return `settings=${file}`
    }
    const tasks = (more: object, features: string) => {
      const { resources, problem } = render(more, ['--set-file', settings(features)])
      expect(problem).toBe('')
      return resources.filter(({ metadata }) => metadata.name === 'agents-indexes')
    }
    for (const features of ['[knowledge]', '[runs, memory]']) expect(tasks(LEAST, features).map(({ kind }) => kind)).toEqual(['NetworkPolicy', 'CronJob'])
    const [policy, task] = tasks(LEAST, '[knowledge]')
    // an upgrade of the chart does not wait for it, and two are never at it
    expect(task!.metadata.annotations).toBeUndefined()
    expect(task!.spec).toMatchObject({ schedule: '*/10 * * * *', concurrencyPolicy: 'Forbid' })
    const pod = task!.spec.jobTemplate.spec.template
    expect(pod.metadata.labels).toMatchObject(policy!.spec.podSelector.matchLabels)
    expect(pod.spec.containers[0]).toMatchObject({
      args: ['migrate', '--indexes'], env: [{ name: 'NEXGILE_AGENTS_DATABASE_OWNER_URL', valueFrom: { secretKeyRef: { name: 'agents-owner', key: 'url' } } }],
      securityContext: { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: ['ALL'] } },
    })
    expect(pod.spec.volumes).toContainEqual({ name: 'settings', configMap: { name: 'agents' } })
    // nobody asks for it, or somebody does it by hand, or works on the database
    expect(tasks(LEAST, '[runs]')).toEqual([])
    expect(tasks({ ...LEAST, migration: { ...LEAST.migration, indexes: { enabled: false } } }, '[knowledge]')).toEqual([])
    expect(tasks({ ...LEAST, migration: { enabled: false } }, '[knowledge]')).toEqual([])
    expect(tasks({ ...LEAST, maintenance: true }, '[knowledge]')).toEqual([])
    expect(tasks({ ...LEAST, network: { enabled: false } }, '[knowledge]').map(({ kind }) => kind)).toEqual(['CronJob'])
  })

  test('the network lets it reach what is named and the name service, and nothing else', () => {
    const { resources } = render({ ...LEAST, network: { ...LEAST.network, from: [{ namespaceSelector: { matchLabels: { name: 'way-in' } } }] } })
    const out = [{ to: NAMES, ports: [{ protocol: 'UDP', port: 53 }, { protocol: 'TCP', port: 53 }] }, { to: [{ ipBlock: { cidr: '10.20.0.0/24' } }], ports: [{ protocol: 'TCP', port: 5432 }] }]
    expect(find(resources, 'NetworkPolicy').spec).toMatchObject({ policyTypes: ['Ingress', 'Egress'], egress: out })
    expect(find(resources, 'NetworkPolicy').spec.ingress[0].from[0]).toEqual({ namespaceSelector: { matchLabels: { name: 'way-in' } } })
    expect(find(resources, 'NetworkPolicy', 'agents-migrate').spec).toMatchObject({ policyTypes: ['Ingress', 'Egress'], egress: out })
    expect(render({ ...LEAST, network: { enabled: false } }).resources.some(({ kind }) => kind === 'NetworkPolicy')).toBe(false)
  })

  test('other settings make other pods, and they stand in the cluster as they are in the file', () => {
    const file = join(folder, 'other.yaml')
    writeFileSync(file, `${readFileSync(SETTINGS, 'utf8')}# one more line\n`)
    const [one, other] = [render(LEAST), render(LEAST, ['--set-file', `settings=${file}`])].map(({ resources }) => resources)
    const sum = (resources: Resource[]) => find(resources, 'Deployment').spec.template.metadata.annotations['checksum/settings']
    expect(sum(one!)).not.toBe(sum(other!))
    expect(find(one!, 'ConfigMap').data!['runtime.yaml']!.trim()).toBe(readFileSync(SETTINGS, 'utf8').trim())
  })

  /** Where the numbers of a made-up project of OpenShift begin: each project has 10,000 of its own. */
  const ITS_NUMBERS = 1_000_650_000
  /**
   * What the rules `restricted-v2` of OpenShift, which hold for everybody who is no administrator there, have against a pod
   * (docs.redhat.com: "Managing security context constraints"). What a pod leaves out, OpenShift fills in from the numbers of the project.
   */
  function againstOpenShift({ securityContext: own = {}, volumes = [], ...pod }: any): string[] {
    const wrong: string[] = []
    const see = (isWrong: boolean, what: string) => void (isWrong && wrong.push(what))
    const isItsOwn = (user: number | undefined) => user === undefined || (user >= ITS_NUMBERS && user < ITS_NUMBERS + 10_000)
    see(!isItsOwn(own.runAsUser), `runAsUser ${own.runAsUser}`)
    see(own.fsGroup !== undefined && own.fsGroup !== ITS_NUMBERS, `fsGroup ${own.fsGroup}`)
    see(own.seLinuxOptions !== undefined || own.sysctls !== undefined, 'seLinuxOptions or sysctls')
    see(![undefined, 'RuntimeDefault'].includes(own.seccompProfile?.type), `seccomp ${own.seccompProfile?.type}`)
    for (const one of ['hostNetwork', 'hostPID', 'hostIPC']) see(pod[one] === true, one)
    for (const { name, ...kind } of volumes) see(!['configMap', 'downwardAPI', 'emptyDir', 'persistentVolumeClaim', 'projected', 'secret', 'csi', 'ephemeral'].includes(Object.keys(kind)[0]!), `the volume ${name}`)
    for (const { name, securityContext: its = {}, ports = [] } of [...(pod.initContainers ?? []), ...pod.containers]) {
      see(!isItsOwn(its.runAsUser), `runAsUser ${its.runAsUser} of ${name}`)
      see(its.privileged === true || its.allowPrivilegeEscalation === true, `rights of ${name}`)
      see((its.capabilities?.add ?? []).some((right: string) => right !== 'NET_BIND_SERVICE'), `capabilities of ${name}`)
      see(ports.some((port: { hostPort?: number }) => port.hostPort !== undefined), `a port of the machine for ${name}`)
    }
    return wrong
  }
  const everyPod = (resources: Resource[]) => resources.flatMap(({ kind, metadata: { name }, spec }) => {
    const pod = kind === 'Pod' ? spec : kind === 'CronJob' ? spec.jobTemplate.spec.template.spec : spec?.template?.spec
    return pod ? [{ name: `${kind} ${name}`, pod }] : []
  })

  test('with Cilium: each pod that asks for names may ask the machine itself too, at the port 53 alone, and nobody else gets a way out by it', () => {
    const all = { ...LEAST, office: OFFICE }
    const settings = ['--set-file', `settings=${WITH_OFFICE}`]
    const own = (more: object) => render({ ...all, network: { ...LEAST.network, ...more } }, settings).resources.filter(({ kind }) => kind === 'CiliumNetworkPolicy')
    expect(own({})).toEqual([])
    expect(own({ enabled: false, cilium: true })).toEqual([])
    const made = own({ cilium: true })
    expect(made.map(({ metadata }) => [metadata.name, metadata.annotations?.['helm.sh/hook'] ?? null])).toEqual([['agents', null], ['agents-migrate', 'pre-install,pre-upgrade']])
    for (const { spec } of made) expect(spec.egress).toEqual([{ toEntities: ['host'], toPorts: [{ ports: [{ port: '53', protocol: 'UDP' }, { port: '53', protocol: 'TCP' }] }] }])
    // each part whose own rule lets it ask for names, and no other: a file of old Office that takes LibreOffice over asks nobody
    const partsOf = ({ spec }: Resource): string[] => spec.endpointSelector.matchExpressions.flatMap(({ key, values }: { key: string; values: string[] }) => (key === 'app.kubernetes.io/component' ? values : []))
    const asking = render({ ...all, network: { ...LEAST.network, cilium: true } }, settings).resources.filter(({ kind, spec }) => kind === 'NetworkPolicy' && JSON.stringify(spec.egress ?? []).includes('"port":53}')).map(({ spec }) => spec.podSelector.matchLabels['app.kubernetes.io/component'])
    expect(asking.filter((part) => !made.flatMap(partsOf).includes(part))).toEqual([])
    expect(made.flatMap(partsOf).sort()).toEqual(['boxes', 'indexes', 'migrate', 'runtime', 'test'])
  })

  test('on OpenShift: no pod names a number of its own, and each may ask the name service there', () => {
    const file = join(folder, 'with-both.yaml')
    writeFileSync(file, `${readFileSync(WITH_BOXES, 'utf8')}${readFileSync(WITH_OFFICE, 'utf8').trimEnd().split('\n').at(-1)}\n`)
    const all = { ...LEAST, boxes: BOXES, office: OFFICE, folder: { existingClaim: 'files' } }
    const args = ['--set-file', `settings=${file}`]
    const elsewhere = render(all, args)
    expect(elsewhere.problem).toBe('')
    const names = everyPod(elsewhere.resources).map(({ name }) => name)
    expect(names).toEqual(expect.arrayContaining(['Deployment agents', 'Job agents-migrate', 'Pod agents-test', 'Deployment agents-boxes', 'Deployment agents-office']))
    // the checker sees what OpenShift would say
    for (const { pod } of everyPod(elsewhere.resources)) expect(againstOpenShift(pod)).toEqual(['runAsUser 10001', 'fsGroup 10001'])
    expect(JSON.stringify(elsewhere.resources)).not.toContain('5353')

    // the cluster says that it is one, or the installation does
    const there = render(all, [...args, '--api-versions', 'security.openshift.io/v1'])
    expect(there.problem).toBe('')
    expect(render({ ...all, openshift: true }, args)).toEqual(there)
    expect(render({ ...all, openshift: false }, [...args, '--api-versions', 'security.openshift.io/v1'])).toEqual(elsewhere)
    expect(everyPod(there.resources).map(({ name, pod }) => [name, againstOpenShift(pod)])).toEqual(names.map((name) => [name, []]))
    for (const { pod } of everyPod(there.resources)) expect(pod.securityContext).toEqual({ runAsNonRoot: true, seccompProfile: { type: 'RuntimeDefault' } })

    // the way in: with the certificate of the cluster where none is named, and with enough time for an answer
    const wayIn = (more: object, ...words: string[]) => find(render({ ...LEAST, ingress: { enabled: true, host: 'agents.apps.acme.test', ...more } }, ['--set-file', `settings=${SETTINGS}`, ...words]).resources, 'Ingress')
    const OPENSHIFT = ['--set', 'openshift=true']
    expect([wayIn({}).spec.tls, wayIn({}).metadata.annotations]).toEqual([undefined, undefined])
    expect([wayIn({}, ...OPENSHIFT).spec.tls, wayIn({}, ...OPENSHIFT).metadata.annotations]).toEqual([[{}], { 'haproxy.router.openshift.io/timeout': '100s' }])
    const own = wayIn({ tlsSecret: 'agents-tls', annotations: { 'haproxy.router.openshift.io/timeout': '5m', own: 'word' } }, ...OPENSHIFT)
    expect([own.spec.tls, own.metadata.annotations]).toEqual([[{ hosts: ['agents.apps.acme.test'], secretName: 'agents-tls' }], { 'haproxy.router.openshift.io/timeout': '5m', own: 'word' }])

    // its name service listens at another port, and a rule counts the port of the pod
    const asks = (resources: Resource[]) => resources.filter(({ kind, spec }) => kind === 'NetworkPolicy' && JSON.stringify(spec.egress ?? []).includes('"port":53}'))
    expect(asks(there.resources).map(({ metadata }) => metadata.name)).toEqual(asks(elsewhere.resources).map(({ metadata }) => metadata.name))
    expect(asks(there.resources).length).toBeGreaterThanOrEqual(4)
    for (const { spec } of asks(there.resources)) {
      expect(spec.egress[0]).toEqual({
        to: [...NAMES, { namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'openshift-dns' } } }],
        ports: [53, 5353].flatMap((port) => [{ protocol: 'UDP', port }, { protocol: 'TCP', port }]),
      })
    }
  })

  test('a way in over the Gateway API: a route to the service, at which the gateway sets no end to an answer', () => {
    const routes = (gateway: object, ...words: string[]) => render({ ...LEAST, gateway }, ['--set-file', `settings=${SETTINGS}`, ...words])
    expect(routes({}).resources.filter(({ kind }) => kind === 'HTTPRoute')).toEqual([])
    const parents = [{ name: 'company', namespace: 'gateways', sectionName: 'https' }]
    const { resources, problem } = routes({ enabled: true, host: 'agents.example.com', parents, annotations: { own: 'word' } })
    expect(problem).toBe('')
    const route = find(resources, 'HTTPRoute')
    expect(route.metadata.annotations).toEqual({ own: 'word' })
    expect(route.spec).toEqual({
      parentRefs: parents, hostnames: ['agents.example.com'],
      rules: [{ matches: [{ path: { type: 'PathPrefix', value: '/' } }], timeouts: { request: '0s' }, backendRefs: [{ name: 'agents', port: 80 }] }],
    })
    expect(find(resources, 'Service').spec.ports).toEqual([{ name: 'http', port: 80, targetPort: 'http' }])
    expect(resources.some(({ kind }) => kind === 'Ingress')).toBe(false)

    // a gateway that does not know the field, another end, a path, and another port of the service
    expect(find(routes({ enabled: true, host: 'x.test', parents, timeouts: null }).resources, 'HTTPRoute').spec.rules[0]).not.toHaveProperty('timeouts')
    const other = find(routes({ enabled: true, host: 'x.test', parents, path: '/agents', timeouts: { request: '11m' } }, '--set', 'service.port=8080').resources, 'HTTPRoute').spec.rules[0]
    expect([other.timeouts, other.matches[0].path.value, other.backendRefs[0].port]).toEqual([{ request: '11m' }, '/agents', 8080])

    // both at once while an installation moves from one way to the other
    const both = render({ ...LEAST, ingress: { enabled: true, host: 'x.test' }, gateway: { enabled: true, host: 'x.test', parents } }, ['--set-file', `settings=${SETTINGS}`]).resources
    expect(both.filter(({ kind }) => ['Ingress', 'HTTPRoute'].includes(kind)).map(({ kind }) => kind).sort()).toEqual(['HTTPRoute', 'Ingress'])

    expect(routes({ enabled: true, host: 'x.test' }).problem).toContain('gateway.parents is missing')
    expect(routes({ enabled: true, parents }).problem).toContain('gateway.host is missing')
    expect(routes({ enabled: true, host: 'x.test', parents: [{ namespace: 'gateways' }] }).problem).toContain('name')
  })

  test('the choices of an installation: roles of a cloud, an own registry, own authorities, files, a folder, a way in', () => {
    const { resources, problem } = render({
      ...LEAST,
      image: { ...LEAST.image, pullSecrets: ['registry'] },
      serviceAccount: { annotations: { 'eks.amazonaws.com/role-arn': 'arn:aws:iam::123456789012:role/agents' } },
      podLabels: { 'azure.workload.identity/use': 'true' },
      extraAuthorities: { configMap: 'authorities' },
      secrets: { env: ['agents-env'], files: [{ secret: 'agents-files', path: '/run/secrets/agents' }] },
      folder: { existingClaim: 'values' },
      ingress: { enabled: true, host: 'agents.example.com', tlsSecret: 'agents-tls', className: 'nginx' },
    })
    expect(problem).toBe('')
    const deployment = find(resources, 'Deployment').spec.template
    for (const pod of [deployment, find(resources, 'Job', 'agents-migrate').spec.template]) {
      expect(pod.spec.imagePullSecrets).toEqual([{ name: 'registry' }])
      const [container] = pod.spec.containers
      expect(container.envFrom).toEqual([{ secretRef: { name: 'agents-env' } }])
      expect(container.env).toContainEqual({ name: 'NODE_EXTRA_CA_CERTS', value: '/etc/nexgile-agents-authorities/ca.pem' })
      expect(container.volumeMounts.map((one: { mountPath: string }) => one.mountPath)).toEqual([...(pod === deployment ? ['/tmp'] : []), '/etc/nexgile-agents', '/etc/nexgile-agents-authorities', '/run/secrets/agents', '/var/lib/nexgile-agents'])
      expect(pod.spec.volumes.map((one: { name: string }) => one.name).sort()).toEqual(container.volumeMounts.map((one: { name: string }) => one.name).sort())
    }
    expect(find(resources, 'Deployment').spec.template.metadata.labels['azure.workload.identity/use']).toBe('true')
    expect(find(resources, 'ServiceAccount').metadata.annotations).toEqual({ 'eks.amazonaws.com/role-arn': 'arn:aws:iam::123456789012:role/agents' })
    expect(find(resources, 'Ingress').spec).toMatchObject({ ingressClassName: 'nginx', tls: [{ hosts: ['agents.example.com'], secretName: 'agents-tls' }] })
  })

  test('the examples of the guide are complete: the settings pass "check", and the chart takes the choices', async () => {
    const guide = readFileSync(join(ROOT, 'docs/agents/install.md'), 'utf8')
    const example = (name: string) => new RegExp(`^\`\`\`yaml\n(# ${name}\n[\\s\\S]*?)^\`\`\`$`, 'm').exec(guide)![1]!
    const files = join(folder, 'guide')
    mkdirSync(files)
    writeFileSync(join(files, 'release.pub'), (await generateKeys()).public_key)
    writeFileSync(join(files, 'ledgerly-key'), 'a made-up key')
    writeFileSync(join(files, 'runtime.yaml'), example('runtime.yaml').replaceAll('/run/secrets/agents', files))
    // the entries of the Secret "agents-env" in the guide
    const env = { DATABASE_URL: 'postgres://agents_program:x@database.example.com:5432/nexgile_agents?sslmode=verify-full', SIGN_IN_SECRET: 'x', ENCRYPTION_KEY: randomBytes(32).toString('base64') }
    for (const name of Object.keys(env)) expect(guide).toContain(`--from-literal=${name}=`)
    const { status, stderr } = spawnSync(process.execPath, [join(ROOT, 'apps/agent-runtime/src/main.ts'), 'check', '--settings', join(files, 'runtime.yaml')], { encoding: 'utf8', env: { PATH: process.env.PATH, ...env } })
    expect({ status, stderr }).toEqual({ status: 0, stderr: '' })

    const chosen = Bun.YAML.parse(example('my-values.yaml')) as object
    const { resources, problem } = render({ ...chosen, image: LEAST.image }, ['--set-file', `settings=${join(files, 'runtime.yaml')}`])
    expect(problem).toBe('')
    expect(resources.map(({ kind }) => kind)).toEqual(expect.arrayContaining(['Deployment', 'HTTPRoute', 'Job', 'NetworkPolicy', 'ServiceAccount']))
    expect(find(resources, 'HTTPRoute').spec).toMatchObject({ hostnames: ['agents.example.com'], rules: [{ timeouts: { request: '0s' } }] })

    // the other ways in of the guide: each comes through the chart, and with the sizes and times that the Runtime needs (#1540). Kubernetes takes texts only
    const way = (part: string) => {
      const values = Bun.YAML.parse(blocks.find((block) => block.includes(part))!) as { network?: object }
      const made = render({ ...LEAST, ...values, network: { ...LEAST.network, ...values.network } }, ['--set-file', `settings=${SETTINGS}`])
      expect(made.problem).toBe('')
      return made.resources
    }
    const blocks = [...guide.matchAll(/^```yaml\n([\s\S]*?)^```$/gm)].map(([, text]) => text!)
    const most = `${FORM_LIMITS.fileBytes / 1024 / 1024}m`
    expect(find(way('nginx.org/proxy-read-timeout: 100s\n  host'), 'Ingress').metadata.annotations).toEqual({ 'nginx.org/client-max-body-size': most, 'nginx.org/proxy-read-timeout': '100s' })
    expect(guide).toContain(`body: { maxSize: ${most} }`)
    for (const text of [`\`nginx.ingress.kubernetes.io/proxy-body-size: ${most}\``, '`nginx.ingress.kubernetes.io/proxy-read-timeout: "100"`']) expect(guide).toContain(text)
    const alb = way('className: alb')
    expect(find(alb, 'Ingress').spec).toMatchObject({ ingressClassName: 'alb', rules: [{ host: 'agents.example.com' }] })
    expect(find(alb, 'Ingress').metadata.annotations).toMatchObject({ 'alb.ingress.kubernetes.io/load-balancer-attributes': 'idle_timeout.timeout_seconds=100' })
    expect(find(alb, 'NetworkPolicy').spec.ingress[0].from.slice(0, 2)).toEqual([{ ipBlock: { cidr: '10.0.0.0/20' } }, { ipBlock: { cidr: '10.0.16.0/20' } }])
    const google = way('kubernetes.io/ingress.class: gce')
    expect(find(google, 'Service').metadata.annotations).toEqual({ 'cloud.google.com/backend-config': '{"default": "agents"}' })
  }, 30_000)

  /** The settings with the part `grpc` behind them. */
  const withGrpc = (part: string): string[] => {
    const path = join(folder, `grpc-${crypto.randomUUID()}.yaml`)
    writeFileSync(path, `${readFileSync(SETTINGS, 'utf8')}grpc: ${part}\n`)
    return ['--set-file', `settings=${path}`]
  }
  const portsOf = (resources: Resource[]) => find(resources, 'Deployment').spec.template.spec.containers[0].ports as Array<{ name: string; containerPort: number }>
  const GRPC = '{ listen: "0.0.0.0:5443", tls: { certificate: /run/secrets/agents/grpc.crt, key: /run/secrets/agents/grpc.key } }'

  test('the gRPC interface is off, and then no port of it is there', () => {
    const { resources } = render(LEAST)
    expect(portsOf(resources)).toEqual([{ name: 'http', containerPort: 4150 }])
    expect(resources.filter(({ kind }) => kind === 'Service').map(({ metadata }) => metadata.name)).toEqual(['agents'])
    expect(JSON.stringify(resources)).not.toContain('grpc')
  })

  test('with "grpc" in the settings: the port that stands there, a Service of its own, and only who is named may call it', () => {
    const erp = { namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'erp' } } }
    const front = { namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'ingress-nginx' } } }
    const from = (resources: Resource[]) => find(resources, 'NetworkPolicy').spec.ingress as Array<{ ports: Array<{ port: string }>; from?: unknown[] }>
    const { resources, problem } = render({ ...LEAST, network: { ...LEAST.network, from: [front] }, grpc: { from: [erp] } }, withGrpc(GRPC))
    expect(problem).toBe('')
    expect(portsOf(resources)).toEqual([{ name: 'http', containerPort: 4150 }, { name: 'grpc', containerPort: 5443 }])
    expect(find(resources, 'Service', 'agents-grpc').spec).toEqual({ type: 'ClusterIP', selector: find(resources, 'Service').spec.selector, ports: [{ name: 'grpc', port: 4443, targetPort: 'grpc' }] })
    expect(from(resources).map((rule) => [rule.ports[0]!.port, rule.from?.[0]])).toEqual([['http', front], ['grpc', erp]])
    // whoever names nobody of its own has the rule of the Console
    expect(from(render({ ...LEAST, network: { ...LEAST.network, from: [front] } }, withGrpc(GRPC)).resources)[1]!.from).toEqual([front])
    expect(from(render(LEAST, withGrpc(GRPC)).resources)[1]).toEqual({ ports: [{ protocol: 'TCP', port: 'grpc' }] } as never)
    // nothing of the rest is another one
    const others = (all: Resource[]) => all.filter(({ kind, metadata }) => !['ConfigMap', 'Deployment', 'NetworkPolicy'].includes(kind) && metadata.name !== 'agents-grpc').map(({ kind, metadata }) => `${kind} ${metadata.name}`)
    expect(others(resources)).toEqual(others(render(LEAST).resources))
  })

  test('the gRPC interface behind a mesh, for clients that spread their calls, and what would not work', () => {
    const service = (more: object, part: string) => find(render({ ...LEAST, grpc: { service: more } }, withGrpc(part)).resources, 'Service', 'agents-grpc').spec
    expect(service({ headless: true }, '{ listen: "[::]:4443", tls: in_front }')).toMatchObject({ clusterIP: 'None', type: 'ClusterIP', ports: [{ port: 4443, appProtocol: 'kubernetes.io/h2c' }] })
    expect(service({ type: 'LoadBalancer', port: 443 }, GRPC)).toMatchObject({ type: 'LoadBalancer', ports: [{ port: 443 }] })
    expect(render({ ...LEAST, grpc: { service: { type: 'LoadBalancer', headless: true } } }, withGrpc(GRPC)).problem).toContain('goes with the type ClusterIP alone')
    for (const listen of ['', 'listen: "127.0.0.1:4443", ', 'listen: "localhost:4443", ', 'listen: "[::1]:4443", ']) expect(render(LEAST, withGrpc(`{ ${listen}tls: in_front }`)).problem).toContain('nobody outside of the pod could reach it. Write \"listen: 0.0.0.0:4443\"')
  })

  test('sealed boxes are off, and then nothing of them is there', () => {
    expect(render(LEAST).resources.map((one) => JSON.stringify(one)).filter((text) => /box/.test(text))).toEqual([])
    // the settings may name a service that somebody else looks after
    expect(render(LEAST, ['--set-file', `settings=${WITH_BOXES}`]).resources.map(({ kind }) => kind)).not.toContain('Role')
  })

  test('with sealed boxes: a service that may make pods in a name space of theirs and nowhere else, and boxes without any network', () => {
    const settings = { most: 20, limits: { seconds: 30 }, unreachable: [{ name: 'the database', host: 'db.example.com', port: 5432 }] }
    const { resources, problem } = render({ ...LEAST, image: { ...LEAST.image, pullSecrets: ['registry'] }, boxes: { ...BOXES, settings, nodeSelector: { boxes: 'yes' }, tolerations: [{ key: 'boxes', operator: 'Exists' }], targets: [{ name: 'the sites', to: [{ ipBlock: { cidr: '0.0.0.0/0' } }], ports: [443] }] } }, ['--set-file', `settings=${WITH_BOXES}`])
    expect(problem).toBe('')
    expect(find(resources, 'Namespace', 'agents-boxes').metadata).toMatchObject({ labels: { 'pod-security.kubernetes.io/enforce': 'restricted' } })
    expect((find(resources, 'Role', 'agents-boxes') as unknown as { rules: unknown }).rules).toEqual([{ apiGroups: [''], resources: ['pods'], verbs: ['create', 'get', 'list', 'delete'] }, { apiGroups: [''], resources: ['pods/attach'], verbs: ['create', 'get'] }])
    for (const kind of ['Role', 'RoleBinding']) expect((find(resources, kind, 'agents-boxes').metadata as { namespace?: string }).namespace).toBe('agents-boxes')
    expect(resources.filter(({ kind }) => kind.startsWith('ClusterRole'))).toEqual([])
    const [ofBoxes, ofService] = resources.filter(({ kind, metadata }) => kind === 'NetworkPolicy' && metadata.name === 'agents-boxes').sort((one) => ((one.metadata as { namespace?: string }).namespace ? -1 : 1))
    expect(ofBoxes!.spec).toEqual({ podSelector: {}, policyTypes: ['Ingress', 'Egress'] })
    expect(ofService!.spec.ingress).toEqual([{ ports: [{ protocol: 'TCP', port: 'boxes' }], from: [{ podSelector: { matchLabels: { 'app.kubernetes.io/name': 'nexgile-agents', 'app.kubernetes.io/instance': 'agents', 'app.kubernetes.io/component': 'runtime' } } }] }])
    expect(ofService!.spec.egress.slice(1)).toEqual([{ ports: [{ protocol: 'TCP', port: 443 }, { protocol: 'TCP', port: 6443 }] }, { to: [{ ipBlock: { cidr: '0.0.0.0/0' } }], ports: [{ protocol: 'TCP', port: 443 }] }])
    expect(find(resources, 'NetworkPolicy').spec.egress.at(-1)).toEqual({ to: [{ podSelector: { matchLabels: { 'app.kubernetes.io/name': 'nexgile-agents', 'app.kubernetes.io/instance': 'agents', 'app.kubernetes.io/component': 'boxes' } } }], ports: [{ protocol: 'TCP', port: 4160 }] })

    // it alone gets a right in the cluster, and none of the Secrets but its key
    const service = find(resources, 'Deployment', 'agents-boxes').spec
    expect(service).toMatchObject({ replicas: 1, strategy: { type: 'Recreate' } })
    expect(service.template.spec).toMatchObject({ automountServiceAccountToken: true, serviceAccountName: 'agents-boxes', securityContext: { runAsNonRoot: true } })
    expect(service.template.spec.containers[0]).toMatchObject({ args: ['boxes', 'serve'], securityContext: { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: ['ALL'] } } })
    expect(service.template.spec.containers[0].envFrom).toBeUndefined()
    expect(service.template.spec.volumes.filter((one: { secret?: unknown }) => one.secret)).toEqual([{ name: 'key', secret: { secretName: 'agents-files', defaultMode: expect.any(Number), items: [{ key: 'boxes-key', path: 'key' }] } }])
    expect(find(resources, 'Deployment').spec.template.spec.automountServiceAccountToken).toBe(false)

    // the program reads the settings that the chart writes for it
    const read = parseBoxesSettings(find(resources, 'ConfigMap', 'agents-boxes').data!['boxes.yaml']!.replace('/run/secrets/boxes/key', join(folder, 'boxes-key')), { file: 'boxes.yaml', folder, env: {} })
    expect(read).toMatchObject({ image: `${BOXES.image.repository}@${BOXES.image.digest}`, name: 'agents-boxes', most: 20, warm: 2, limits: { seconds: 30 }, unreachable: [{ what: 'the database' }], maker: { kind: 'kubernetes', namespace: 'agents-boxes', runtimeClass: 'gvisor', nodeSelector: { boxes: 'yes' }, tolerations: [{ key: 'boxes' }], pullSecrets: ['registry'] } })
  })

  test('with a browser: the same service makes boxes of a second image, and nobody gets a new right', () => {
    const image = { repository: 'registry.acme.test/nexgile/agent-browser', digest: `sha256:${'3'.repeat(64)}` }
    const all = (more: object) => render({ ...LEAST, boxes: { ...BOXES, settings: { network: { proxy: 'http://proxy.example.com:3128' } } }, ...more }, ['--set-file', `settings=${WITH_BOXES}`])
    const settingsOf = (resources: Resource[]) => parseBoxesSettings(find(resources, 'ConfigMap', 'agents-boxes').data!['boxes.yaml']!.replace('/run/secrets/boxes/key', join(folder, 'boxes-key')), { file: 'boxes.yaml', folder, env: {} })
    const [without, both] = [all({}), all({ browser: { enabled: true, image, settings: { most: 6, limits: { seconds: 60 } } } })]
    expect([without.problem, both.problem]).toEqual(['', ''])
    expect(settingsOf(without.resources).browser).toBeNull()
    expect(settingsOf(both.resources)).toMatchObject({ image: `${BOXES.image.repository}@${BOXES.image.digest}`, browser: { image: `${image.repository}@${image.digest}`, most: 6, limits: { seconds: 60 } }, network: { proxy: 'http://proxy.example.com:3128' } })
    // apart from its settings, and what tells its pod of them, everything is the same
    const others = ({ resources }: typeof both) => resources.filter(({ kind }) => kind !== 'ConfigMap').map((one) => JSON.stringify(one).replaceAll(/"checksum\/settings":"[0-9a-f]+"/g, ''))
    expect(others(both)).toEqual(others(without))
    expect(all({ browser: { enabled: true, image: {} } }).problem).toContain('browser.image.repository is missing')
    expect(all({ browser: { enabled: true, image: { repository: 'r' } } }).problem).toContain('browser.image.digest is missing')
    expect(render({ ...LEAST, browser: { enabled: true, image } }).problem).toContain('boxes.enabled is not')
    // computers that stay open come from the same image, so nothing new is named
    expect(settingsOf(both.resources).computers).toBeNull()
    expect(settingsOf(all({ browser: { enabled: true, image }, computers: { enabled: true, settings: { most: 3 } } }).resources).computers).toMatchObject({ most: 3, limits: { seconds: 5400 } })
    expect(all({ computers: { enabled: true } }).problem).toContain('browser.enabled is not')
  })

  test('with workbenches: the same service makes them from the images that are named, and nobody gets a new right', () => {
    const image = (name: string, nth: number) => ({ repository: `registry.acme.test/nexgile/agent-workbench-${name}`, digest: `sha256:${String(nth).repeat(64)}` })
    const all = (more: object) => render({ ...LEAST, boxes: BOXES, ...more }, ['--set-file', `settings=${WITH_BOXES}`])
    const settingsOf = (resources: Resource[]) => parseBoxesSettings(find(resources, 'ConfigMap', 'agents-boxes').data!['boxes.yaml']!.replace('/run/secrets/boxes/key', join(folder, 'boxes-key')), { file: 'boxes.yaml', folder, env: {} })
    const [without, both] = [all({}), all({ workbenches: { enabled: true, images: { general: image('general', 4), node: image('node', 5), java: { repository: 'registry.acme.test/java', tag: 'trial' } }, settings: { most: 6, processors: 1, limits: { memoryMb: 2048 } } } })]
    expect([without.problem, both.problem]).toEqual(['', ''])
    expect(settingsOf(without.resources).workbenches).toBeNull()
    expect(settingsOf(both.resources).workbenches).toMatchObject({ images: { general: `registry.acme.test/nexgile/agent-workbench-general@sha256:${'4'.repeat(64)}`, node: `registry.acme.test/nexgile/agent-workbench-node@sha256:${'5'.repeat(64)}`, java: 'registry.acme.test/java:trial' }, most: 6, processors: 1, limits: { memory: 2048 * 1024 * 1024 } })
    expect(Object.keys(settingsOf(both.resources).workbenches!.images).sort()).toEqual(['general', 'java', 'node'])
    const others = ({ resources }: typeof both) => resources.filter(({ kind }) => kind !== 'ConfigMap').map((one) => JSON.stringify(one).replaceAll(/"checksum\/settings":"[0-9a-f]+"/g, ''))
    expect(others(both)).toEqual(others(without))
    // what is missing
    expect(all({ workbenches: { enabled: true } }).problem).toContain('workbenches.images names no repository')
    expect(all({ workbenches: { enabled: true, images: { python: { repository: 'r' } } } }).problem).toContain('workbenches.images.python.digest is missing')
    expect(all({ workbenches: { enabled: true, images: { ruby: image('ruby', 6) } } }).problem).toContain('ruby')
    expect(render({ ...LEAST, workbenches: { enabled: true, images: { general: image('general', 4) } } }).problem).toContain('boxes.enabled is not')
  })

  test('sealed boxes: what is missing, and what would not be safe', () => {
    const problem = (boxes: object, settings = WITH_BOXES) => render({ ...LEAST, boxes: { ...BOXES, ...boxes } }, ['--set-file', `settings=${settings}`]).problem
    expect(problem({})).toBe('')
    expect(problem({ image: {} })).toContain('boxes.image.repository is missing')
    expect(problem({ image: { repository: 'r' } })).toContain('boxes.image.digest is missing')
    expect(problem({ keySecret: {} })).toContain('boxes.keySecret.name is missing')
    expect(problem({ namespace: { name: 'agents' } })).toContain('a name space of their own')
    expect(problem({}, SETTINGS)).toContain('the settings of the Runtime do not name the service')
    expect(problem({ settings: { key: 'x' } })).toContain('key')
    expect(render({ ...LEAST, boxes: { ...BOXES, namespace: { name: 'elsewhere', create: false } } }, ['--set-file', `settings=${WITH_BOXES}`]).resources.map(({ kind }) => kind)).not.toContain('Namespace')
  })

  test('while the key of a service is changed, its pod gets both, its program reads both, and afterwards only the new one is left', () => {
    writeFileSync(join(folder, 'key-of-before'), randomBytes(32).toString('hex'))
    for (const { service, more, runtime, read } of [
      { service: 'boxes', more: BOXES, runtime: WITH_BOXES, read: parseBoxesSettings },
      { service: 'office', more: OFFICE, runtime: WITH_OFFICE, read: parseOfficeSettings },
    ]) {
      const made = (keySecret: object) => {
        const { resources, problem } = render({ ...LEAST, [service]: { ...more, keySecret } }, ['--set-file', `settings=${runtime}`])
        expect(problem).toBe('')
        const text = find(resources, 'ConfigMap', `agents-${service}`).data![`${service}.yaml`]!
        const { metadata, spec } = find(resources, 'Deployment', `agents-${service}`).spec.template
        return {
          entries: spec.volumes.find(({ name }: { name: string }) => name === 'key').secret.items,
          sum: metadata.annotations['checksum/settings'],
          settings: read(text.replace(`/run/secrets/${service}/key`, join(folder, 'boxes-key')).replace(`/run/secrets/${service}/old-key`, join(folder, 'key-of-before')), { file: `${service}.yaml`, folder, env: {} }),
        }
      }
      const [changing, over] = [made({ name: 'agents-files', key: 'new-key', oldKey: 'first-key' }), made({ name: 'agents-files', key: 'new-key' })]
      expect(changing.entries).toEqual([{ key: 'new-key', path: 'key' }, { key: 'first-key', path: 'old-key' }])
      expect(over.entries).toEqual([{ key: 'new-key', path: 'key' }])
      const [now, before] = ['boxes-key', 'key-of-before'].map((file) => readFileSync(join(folder, file), 'utf8'))
      expect([changing.settings, over.settings]).toMatchObject([{ key: now, oldKey: before }, { key: now, oldKey: null }])
      // other settings, other pods: so the service starts again for both steps, and nobody has to remember it
      expect(changing.sum).not.toBe(over.sum)
    }
  })

  test('the service for files of old Office programs is off, and then nothing of it is there', () => {
    expect(render(LEAST).resources.map((one) => JSON.stringify(one)).filter((text) => /office/i.test(text))).toEqual([])
    expect(render(LEAST, ['--set-file', `settings=${WITH_OFFICE}`]).resources.map(({ metadata }) => metadata.name)).not.toContain('agents-office')
  })

  test('with it: a service that has its own key and no other secret, that only the Runtime reaches, and that reaches nothing', () => {
    const { resources, problem } = render({ ...LEAST, image: { ...LEAST.image, pullSecrets: ['registry'] }, secrets: { env: ['agents'], files: [{ secret: 'agents-files', path: '/run/secrets/agents' }] }, office: { ...OFFICE, atOnce: 4, replicas: 2 } }, ['--set-file', `settings=${WITH_OFFICE}`])
    expect(problem).toBe('')
    const { spec } = find(resources, 'Deployment', 'agents-office')
    const pod = spec.template.spec
    expect(spec.replicas).toBe(2)
    expect(pod).toMatchObject({ automountServiceAccountToken: false, imagePullSecrets: [{ name: 'registry' }], securityContext: { runAsNonRoot: true, runAsUser: 10001, seccompProfile: { type: 'RuntimeDefault' } } })
    expect(pod.containers).toHaveLength(1)
    const [container] = pod.containers
    expect(container).toMatchObject({ image: `${OFFICE.image.repository}@${OFFICE.image.digest}`, args: ['office', 'serve'], securityContext: { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: ['ALL'] } } })
    expect(container.resources.limits.memory).toBeString()
    // the key alone: neither the variables nor the files of the Runtime
    expect([container.env, container.envFrom]).toEqual([undefined, undefined])
    expect(pod.volumes).toEqual([{ name: 'temporary', emptyDir: { sizeLimit: '2Gi' } }, { name: 'settings', configMap: { name: 'agents-office' } }, { name: 'key', secret: { secretName: 'agents-files', defaultMode: expect.any(Number), items: [{ key: 'office-key', path: 'key' }] } }])

    const component = (one: string) => ({ podSelector: { matchLabels: { 'app.kubernetes.io/name': 'nexgile-agents', 'app.kubernetes.io/instance': 'agents', 'app.kubernetes.io/component': one } } })
    expect(find(resources, 'NetworkPolicy', 'agents-office').spec).toEqual({ ...component('office'), policyTypes: ['Ingress', 'Egress'], ingress: [{ ports: [{ protocol: 'TCP', port: 'office' }], from: [component('runtime')] }] })
    expect(find(resources, 'NetworkPolicy').spec.egress.at(-1)).toEqual({ to: [component('office')], ports: [{ protocol: 'TCP', port: 4170 }] })
    // the service is in front of its own pods, and the Runtime's in front of the Runtime's
    expect(find(resources, 'Service', 'agents-office').spec).toEqual({ selector: component('office').podSelector.matchLabels, ports: [{ name: 'office', port: 4170, targetPort: 'office' }] })
    expect(find(resources, 'Service').spec.selector['app.kubernetes.io/component']).toBe('runtime')

    // the program reads the settings that the chart writes for it
    const read = parseOfficeSettings(find(resources, 'ConfigMap', 'agents-office').data!['office.yaml']!.replace('/run/secrets/office/key', join(folder, 'boxes-key')), { file: 'office.yaml', folder, env: {} })
    expect(read).toMatchObject({ listen: { host: '0.0.0.0', port: 4170 }, atOnce: 4 })
  })

  test('files of old Office programs: what is missing', () => {
    const problem = (office: object, settings = WITH_OFFICE) => render({ ...LEAST, office: { ...OFFICE, ...office } }, ['--set-file', `settings=${settings}`]).problem
    expect(problem({})).toBe('')
    expect(problem({ image: {} })).toContain('office.image.repository is missing')
    expect(problem({ image: { repository: 'r' } })).toContain('office.image.digest is missing')
    expect(problem({ keySecret: {} })).toContain('office.keySecret.name is missing')
    expect(problem({}, SETTINGS)).toContain('the settings of the Runtime do not name the service')
    expect(problem({ atOnce: 33 })).toContain('atOnce')
    expect(problem({ port: 1 })).toContain('port')
  })

  test('says what is missing, and does not take a word that it does not know', () => {
    expect(render({ ...LEAST, image: {} }).problem).toContain('image.repository is missing')
    expect(render({ ...LEAST, image: { repository: 'r' } }).problem).toContain('image.digest is missing')
    expect(render({ ...LEAST, migration: {} }).problem).toContain('migration.ownerSecret.name is missing')
    expect(render({ ...LEAST, network: {} }).problem).toContain('network.targets is empty')
    expect(render(LEAST, []).problem).toContain('settings are missing')
    expect(render({ ...LEAST, replica: 3 }).problem).toContain('replica')
    expect(render({ ...LEAST, image: { ...LEAST.image, digest: 'latest' } }).problem).toContain('digest')
    expect(render({ ...LEAST, secrets: { files: [{ secret: 'one' }] } }).problem).toContain('path')
  })
})

describe.skipIf(CLUSTER === '')(`in the cluster "${CLUSTER}" of kind (NEXGILE_KIND_TESTS)`, () => {
  const kubectl = (...args: string[]) => run('kubectl', ['--context', `kind-${CLUSTER}`, ...args])
  const mustKubectl = (args: string[], input?: string) => must('kubectl', ['--context', `kind-${CLUSTER}`, ...args], input)
  const helm = (...args: string[]) => run('helm', ['--kube-context', `kind-${CLUSTER}`, '--namespace', 'agents', ...args])
  const word = () => randomBytes(24).toString('hex')
  const secrets = { owner: word(), program: word(), postgres: word(), signIn: word(), key: randomBytes(32).toString('base64'), s3: word() }

  /** What an administrator writes: nothing but names of what they have made before. */
  const CHOICES = {
    image: { repository: 'registry.acme.test/nexgile/agent-runtime', tag: 'test', pullPolicy: 'Never' },
    migration: { ownerSecret: { name: 'agents-owner' } },
    secrets: { env: ['agents-env'], files: [{ secret: 'agents-files', path: '/run/secrets/agents' }] },
    extraAuthorities: { configMap: 'authorities' },
    network: {
      targets: [{ name: 'the company', to: [{ namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'acme' } } }], ports: [5432, 8333, 8451, 8452, 8453] }],
      from: [{ namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'acme' } } }],
    },
  }
  const install = (more: object = {}, settings = SETTINGS) => helm('upgrade', '--install', 'agents', CHART, '--values', values(CHOICES), '--values', values(more), '--set-file', `settings=${settings}`, '--wait', '--timeout', '150s')
  /** The replicas that are there and do not end. */
  const runtimes = (): string[] =>
    (JSON.parse(mustKubectl(['-n', 'agents', 'get', 'pods', '-l', 'app.kubernetes.io/component=runtime', '-o', 'json'])).items as Array<{ metadata: { name: string; deletionTimestamp?: string }; status: { phase: string } }>)
      .filter(({ metadata, status }) => !metadata.deletionTimestamp && status.phase === 'Running')
      .map(({ metadata }) => metadata.name)
  const secret = (namespace: string, name: string, entries: Record<string, string>) =>
    mustKubectl(['apply', '-f', '-'], JSON.stringify({ apiVersion: 'v1', kind: 'Secret', metadata: { name, namespace }, stringData: entries }))

  beforeAll(async () => {
    const [name] = must('kubectl', ['config', 'get-contexts', `kind-${CLUSTER}`, '-o', 'name']).split('\n')
    if (name !== `kind-${CLUSTER}`) throw new Error(`There is no cluster "${CLUSTER}" of kind.`)
    kubectl('delete', 'namespace', 'agents', 'acme', '--ignore-not-found', '--wait')

    // the images, under the names of the company's own registry: what a machine of the cluster does not have, it could not get
    const context = join(folder, 'company')
    for (const path of COMPANY) {
      mkdirSync(dirname(join(context, path)), { recursive: true })
      cpSync(join(ROOT, path), join(context, path), { recursive: true })
    }
    writeFileSync(join(context, 'Dockerfile'), `FROM ${IMAGE}\nCOPY . /app/\nWORKDIR /app/infra/agent-runtime/kind\n`)
    // a build even where nothing is added: "kind load" takes no image that names other processors, whose files are not here
    const build = (name: string, from: string, input?: string) => must('docker', ['build', '--quiet', '--provenance=false', '--tag', `registry.acme.test/${name}:test`, from], input)
    build('company', context)
    const image = (file: string, what: RegExp) => what.exec(readFileSync(join(ROOT, file), 'utf8'))![0]
    const others = { postgres: image('infra/agent-runtime/compose.yaml', /postgres:16@sha256:[0-9a-f]{64}/), seaweedfs: image('infra/compose.yaml', /chrislusf\/seaweedfs:\S+@sha256:[0-9a-f]{64}/), 'nexgile/agent-runtime': IMAGE, ...(hasGvisor && { 'nexgile/agent-box': BOX_IMAGE }), ...(hasOfficeImage && { 'nexgile/agent-office': OFFICE_IMAGE }) }
    for (const [name, from] of Object.entries(others)) build(name, '-', `FROM ${from}\n`)
    must('kind', ['load', 'docker-image', '--name', CLUSTER, ...['company', ...Object.keys(others)].map((one) => `registry.acme.test/${one}:test`)])

    const openssl = (...args: string[]) => must('openssl', args)
    const at = (file: string) => join(folder, file)
    openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=Acme test authority', '-keyout', at('ca.key'), '-out', at('ca.pem'), '-addext', 'keyUsage=critical,keyCertSign')
    openssl('req', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=acme', '-keyout', at('server.key'), '-out', at('server.csr'))
    writeFileSync(at('names'), 'subjectAltName=DNS:*.acme.svc.cluster.local\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n')
    openssl('x509', '-req', '-in', at('server.csr'), '-CA', at('ca.pem'), '-CAkey', at('ca.key'), '-CAcreateserial', '-days', '2', '-extfile', at('names'), '-out', at('server.pem'))
    const text = (file: string) => readFileSync(at(file), 'utf8')

    // pods with any right are refused in the place where the Runtime is installed, and nothing talks to anything that no rule names
    const closed = { apiVersion: 'networking.k8s.io/v1', kind: 'NetworkPolicy', metadata: { name: 'closed', namespace: 'agents' }, spec: { podSelector: {}, policyTypes: ['Ingress', 'Egress'] } }
    mustKubectl(['apply', '-f', '-'], [{ apiVersion: 'v1', kind: 'Namespace', metadata: { name: 'acme' } }, { apiVersion: 'v1', kind: 'Namespace', metadata: { name: 'agents', labels: { 'pod-security.kubernetes.io/enforce': 'restricted' } } }, closed].map((one) => JSON.stringify(one)).join('\n---\n'))
    const release = await generateKeys()
    const url = (login: 'owner' | 'program') => `postgres://agents_${login}:${secrets[login]}@database.acme.svc.cluster.local:5432/nexgile_agents?sslmode=verify-full`
    secret('acme', 'tls', { 'tls.crt': text('server.pem'), 'tls.key': text('server.key'), 'ca.crt': text('ca.pem') })
    secret('acme', 'database', { 'postgres-password': secrets.postgres, 'owner-password': secrets.owner, 'program-password': secrets.program })
    secret('acme', 's3', { 's3.json': JSON.stringify({ identities: [{ name: 'agents', credentials: [{ accessKey: 'agents', secretKey: secrets.s3 }], actions: ['Read:agents', 'Write:agents', 'List:agents'] }] }) })
    secret('acme', 'company', { 'sign-in-secret': secrets.signIn, 'release.key': release.private_key })
    secret('agents', 'agents-owner', { url: url('owner') })
    secret('agents', 'agents-env', { DATABASE_URL: url('program'), ENCRYPTION_KEY: secrets.key, SIGN_IN_SECRET: secrets.signIn, S3_ACCESS_KEY_ID: 'agents', S3_SECRET_ACCESS_KEY: secrets.s3 })
    secret('agents', 'agents-files', { 'release.pub': release.public_key, 'ledgerly-key': DEV_LEDGERLY.apiKeys.clerk, 'boxes-key': randomBytes(32).toString('hex'), 'office-key': randomBytes(32).toString('hex') })
    mustKubectl(['-n', 'agents', 'create', 'configmap', 'authorities', `--from-file=ca.pem=${at('ca.pem')}`])
    writeFileSync(at('closed.sh'), `printf 'local all all trust\\nhostssl all all all scram-sha-256\\n' > "$PGDATA/pg_hba.conf"\n`)
    mustKubectl(['-n', 'acme', 'create', 'configmap', 'database', `--from-file=1.sh=${join(HERE, 'compose/logins.sh')}`, `--from-file=2.sh=${at('closed.sh')}`])
    mustKubectl(['-n', 'acme', 'apply', '-f', join(HERE, 'kind/company.yaml')])
    for (const name of ['database', 's3', 'company']) mustKubectl(['-n', 'acme', 'rollout', 'status', `deployment/${name}`, '--timeout=120s'])
    mustKubectl(['-n', 'acme', 'exec', 'deployment/s3', '--', 'sh', '-c', 'echo "s3.bucket.create -name agents" | weed shell'])
  }, 600_000)

  /** Runs load.ts in the company. `during` happens some seconds after the work began. */
  async function load(name: string, count: number, firstInvoice: number, during: () => void): Promise<Record<string, unknown>> {
    const { template } = JSON.parse(mustKubectl(['-n', 'acme', 'get', 'deployment', 'company', '-o', 'json'])).spec
    const [container] = template.spec.containers
    const { readinessProbe: _, ...rest } = container
    const pod = { ...template.spec, restartPolicy: 'Never', containers: [{ ...rest, command: ['bun', 'load.ts', String(count), String(firstInvoice)] }] }
    mustKubectl(['-n', 'acme', 'apply', '-f', '-'], JSON.stringify({ apiVersion: 'v1', kind: 'Pod', metadata: { name }, spec: pod }))
    const words = () => kubectl('-n', 'acme', 'logs', name).stdout
    const until = async (what: string, seconds: number) => {
      for (const end = Date.now() + seconds * 1000; !words().includes(what); await Bun.sleep(300)) {
        const phase = kubectl('-n', 'acme', 'get', 'pod', name, '-o', 'jsonpath={.status.phase}').stdout
        if (Date.now() > end || phase === 'Failed') throw new Error(`"${what}" did not come: ${words().slice(-3000)}\n${kubectl('-n', 'agents', 'logs', '-l', 'app.kubernetes.io/component=runtime', '--tail', '20').stdout}`)
      }
    }
    await until('The load begins.', 60)
    await Bun.sleep(4000)
    during()
    await until('REPORT ', 240)
    return JSON.parse(/^REPORT (.*)$/m.exec(words())![1]!)
  }

  /** What the finance system has booked for these invoices. */
  function refunds(firstInvoice: number, count: number): { booked: number; bookedTwice: number } {
    const words = mustKubectl(['-n', 'acme', 'exec', 'deployment/company', '--', 'bun', 'load.ts', 'refunds', String(count), String(firstInvoice)])
    return JSON.parse(/^REPORT (.*)$/m.exec(words)![1]!)
  }

  test('installs in one command, although nobody has rights, no image comes from outside and the network is closed', () => {
    const { status, stdout, stderr } = install()
    expect({ status, stderr: status === 0 ? '' : `${stderr}${kubectl('-n', 'agents', 'describe', 'pods').stdout}` }).toEqual({ status: 0, stderr: '' })
    expect(stdout).toContain('rollout status deployment/agents')
    expect(runtimes()).toHaveLength(2)
    const nodes = mustKubectl(['-n', 'agents', 'get', 'pods', '-l', 'app.kubernetes.io/component=runtime', '-o', 'jsonpath={.items[*].spec.nodeName}']).split(' ')
    expect(new Set(nodes).size).toBe(2)
    expect(helm('test', 'agents', '--timeout', '60s')).toMatchObject({ status: 0, stdout: expect.stringMatching(/Phase: +Succeeded/) })
  }, 200_000)

  test('reaches what is named, and nothing else', () => {
    const reach = (namespace: string, from: string, address: string) =>
      kubectl('-n', namespace, 'exec', `deployment/${from}`, '--', 'bun', '--no-env-file', '--config=/app/program.toml', '-e', `fetch(${JSON.stringify(address)}, { signal: AbortSignal.timeout(3000), tls: { rejectUnauthorized: false } }).then(() => console.log('answer'), () => console.log('closed'))`).stdout.trim()
    const [model, sameMachine, controlPlane] = ['https://company.acme.svc.cluster.local:8453/v1', 'https://company.acme.svc.cluster.local:8450/health/live', 'https://kubernetes.default.svc.cluster.local/version'] as const
    // whoever has no such rules reaches all three. When the Runtime does too, the network of this cluster enforces no rules at all: that of
    // kind needs a kernel with NFT_QUEUE
    for (const address of [model, sameMachine, controlPlane]) expect([address, reach('acme', 'company', address)]).toEqual([address, 'answer'])
    for (const [address, what] of [[model, 'answer'], [sameMachine, 'closed'], [controlPlane, 'closed']]) expect([address, reach('agents', 'agents', address!)]).toEqual([address, what])
  }, 60_000)

  test.skipIf(!hasGvisor)('programs run in sealed boxes: a pod in gVisor for each, whose service reaches nothing else, and takes away what it left behind', async () => {
    const boxes = { enabled: true, image: { repository: 'registry.acme.test/nexgile/agent-box', tag: 'test' }, keySecret: { name: 'agents-files' }, settings: { most: 3, warm: 1, unreachable: [{ name: 'the database', host: 'database.acme.svc.cluster.local', port: 5432 }] } }
    expect(install({ boxes }, WITH_BOXES).stderr).toBe('')
    const agents = (...words: string[]) => kubectl('-n', 'agents', 'exec', 'deployment/agents', '--', 'sh', '-c', words.join(' '))
    const untilItWorks = async () => {
      for (const end = Date.now() + 60_000; agents('nexgile-agent-runtime boxes state').status !== 0; await Bun.sleep(1000)) if (Date.now() > end) throw new Error(`${agents('nexgile-agent-runtime boxes state').stdout}${kubectl('-n', 'agents-boxes', 'get', 'events').stdout}`)
      return agents('nexgile-agent-runtime boxes state').stdout
    }
    expect(await untilItWorks()).toMatch(/Their walls: gVisor, a kernel of its own\.[^]*: 20 of 20 ways out are closed\./)
    const program = `import os, socket\ntry: socket.create_connection(("database.acme.svc.cluster.local", 5432), timeout=2); print("reached")\nexcept OSError: print("closed")\nprint(sum(float(line.split(",")[1]) for line in open("sums.csv")))\nopen("sum.txt", "w").write("done")`
    const tried = agents(`printf 'a,1.5\\nb,2\\n' > /tmp/sums.csv; printf '%s' '${program}' > /tmp/sum.py; nexgile-agent-runtime boxes try /tmp/sum.py --file /tmp/sums.csv --out /tmp/out && cat /tmp/out/sum.txt`)
    expect(tried).toMatchObject({ status: 0, stdout: 'closed\n3.5\ndone' })

    // its rights end at its own name space, and nobody but the Runtime reaches it
    const may = (namespace: string, ...what: string[]) => kubectl('--namespace', namespace, 'auth', 'can-i', ...what, '--as', 'system:serviceaccount:agents:agents-boxes').stdout.trim()
    expect([may('agents-boxes', 'create', 'pods'), may('agents', 'create', 'pods'), may('agents', 'delete', 'pods'), may('agents', 'get', 'secrets'), may('agents-boxes', 'get', 'secrets'), may('agents', 'create', 'pods/attach')]).toEqual(['yes', 'no', 'no', 'no', 'no', 'no'])
    const reach = `fetch("http://agents-boxes.agents.svc.cluster.local:4160/health/live", { signal: AbortSignal.timeout(3000) }).then((r) => console.log(r.status), () => console.log("closed"))`
    expect(['agents', 'acme'].map((namespace) => kubectl('-n', namespace, 'exec', `deployment/${namespace === 'acme' ? 'company' : 'agents'}`, '--', 'bun', '--no-env-file', '--config=/app/program.toml', '-e', reach).stdout.trim())).toEqual(['200', 'closed'])

    // as a crash does it: nobody takes its boxes away, and the next one does
    const names = () => mustKubectl(['-n', 'agents-boxes', 'get', 'pods', '--output', 'name']).trim().split('\n')
    const before = names()
    mustKubectl(['-n', 'agents', 'delete', 'pod', '-l', 'app.kubernetes.io/component=boxes', '--force', '--grace-period=0'])
    mustKubectl(['-n', 'agents', 'rollout', 'status', 'deployment/agents-boxes', '--timeout=60s'])
    await untilItWorks()
    for (const end = Date.now() + 40_000; names().some((name) => before.includes(name)) && Date.now() < end; ) await Bun.sleep(500)
    expect(names().filter((name) => before.includes(name))).toEqual([])
  }, 300_000)

  test.skipIf(!hasOfficeImage)('a file of an old Office program is read by a service that only the Runtime reaches, and that reaches nothing', () => {
    const office = { enabled: true, image: { repository: 'registry.acme.test/nexgile/agent-office', tag: 'test' }, keySecret: { name: 'agents-files' } }
    expect(install({ office }, WITH_OFFICE).stderr).toBe('')
    const inside = (command: string, input?: Uint8Array) => spawnSync('kubectl', ['--context', `kind-${CLUSTER}`, '-n', 'agents', 'exec', '-i', 'deployment/agents', '--', 'sh', '-c', command], { encoding: 'utf8', input })
    expect(inside('nexgile-agent-runtime office state').stdout).toContain('The service for files of old Office programs works.')
    const old = readFileSync(join(ROOT, 'packages/file-readers/src/__tests__/fixtures/old-office/terms.doc'))
    expect(inside('cat > /tmp/terms.doc && nexgile-agent-runtime office try /tmp/terms.doc', old)).toMatchObject({ status: 0, stdout: expect.stringContaining('Refunds within 30 days of the purchase.') })

    const reach = (namespace: string, from: string, address: string) =>
      kubectl('-n', namespace, 'exec', `deployment/${from}`, '--', 'bun', '--no-env-file', '--config=/app/program.toml', '-e', `fetch(${JSON.stringify(address)}, { signal: AbortSignal.timeout(3000), tls: { rejectUnauthorized: false } }).then(() => console.log('answer'), () => console.log('closed'))`).stdout.trim()
    const [service, model] = ['http://agents-office.agents.svc.cluster.local:4170/health/live', 'https://company.acme.svc.cluster.local:8453/v1']
    expect([reach('agents', 'agents', service), reach('acme', 'company', service), reach('agents', 'agents-office', model)]).toEqual(['answer', 'closed', 'closed'])
    // the Runtime's own secrets are not there
    expect(kubectl('-n', 'agents', 'exec', 'deployment/agents-office', '--', 'sh', '-c', 'env | cut -d= -f1; ls /run/secrets').stdout).not.toMatch(/DATABASE|ENCRYPTION|SECRET|S3|agents/)
  }, 200_000)

  test('a replica that is killed under load: no run is lost, no refund is booked twice, and nobody waits longer than 10 seconds', async () => {
    const [killed] = runtimes()
    // as a crash does it: Kubernetes hears of it afterwards, and still sends requests there
    const crash = () => {
      const { spec, status } = JSON.parse(mustKubectl(['-n', 'agents', 'get', 'pod', killed!, '-o', 'json']))
      const container = status.containerStatuses[0].containerID.replace('containerd://', '')
      const pid = must('docker', ['exec', spec.nodeName, 'crictl', 'inspect', '--output', 'go-template', '--template', '{{.info.pid}}', container]).trim()
      must('docker', ['exec', spec.nodeName, 'kill', '-9', pid])
    }
    const report = await load('load-1', 150, 1, crash)
    console.log('one of two replicas killed:', JSON.stringify(report))
    expect(report).toMatchObject({ runs: 150, states: { done: 150 }, booked: 150, bookedTwice: 0 })
    expect(report.longestMs).toBeLessThan(10_000)
    expect(mustKubectl(['-n', 'agents', 'get', 'pod', killed!, '-o', 'jsonpath={.status.containerStatuses[0].restartCount}'])).toBe('1')
  }, 330_000)

  test('a mistake in the settings: the update stops, the pod says which line it is, and the old version works on', () => {
    const file = join(folder, 'mistake.yaml')
    writeFileSync(file, readFileSync(SETTINGS, 'utf8').replace('timeZone: Europe/Berlin', 'timeZone: Berlin'))
    const line = readFileSync(file, 'utf8').split('\n').findIndex((one) => one.includes('timeZone: Berlin')) + 1
    const before = runtimes()
    const { status, stderr } = install({}, file)
    expect({ status, stderr }).toEqual({ status: 1, stderr: expect.stringContaining('agents-migrate') })
    const lastWords = (component: string, state: string) => mustKubectl(['-n', 'agents', 'get', 'pods', '-l', `app.kubernetes.io/component=${component}`, '-o', `jsonpath={.items[*].status.containerStatuses[*].${state}}`])
    const words = lastWords('migrate', 'state.terminated.message')
    expect(words).toContain('areas.finance.timeZone')
    expect(words).toContain(String(line))
    // it was not tried again: the setting would be as wrong as before
    expect(lastWords('migrate', 'state.terminated.exitCode')).toBe('2')
    expect(runtimes().sort()).toEqual(before.sort())

    // without the task, the pod of the program says the same
    const { status: again } = helm('upgrade', 'agents', CHART, '--values', values(CHOICES), '--set', 'migration.enabled=false', '--set-file', `settings=${file}`, '--wait', '--timeout', '20s')
    expect(again).toBe(1)
    expect(lastWords('runtime', 'lastState.terminated.message') + lastWords('runtime', 'state.terminated.message')).toContain('areas.finance.timeZone')
    expect(runtimes()).toEqual(expect.arrayContaining(before))
  }, 200_000)

  test('one replica only, which is killed under load: its runs wait and come to their end, each once', async () => {
    expect(install({ replicas: 1 }).stderr).toBe('')
    const [only, ...more] = runtimes()
    expect(more).toEqual([])
    const report = await load('load-2', 60, 501, () => mustKubectl(['-n', 'agents', 'delete', 'pod', only!, '--force', '--grace-period=0', '--wait=false']))
    console.log('the only replica killed:', JSON.stringify(report))
    expect(report).toMatchObject({ runs: 60, states: { done: 60 }, booked: 60, bookedTwice: 0 })
  }, 400_000)

  test('the restore of docs/agents/restore.md, step by step: the database goes back to the middle of the work, and no refund is booked a second time', async () => {
    const database = (script: string) => mustKubectl(['-n', 'acme', 'exec', 'deployment/database', '--', 'sh', '-ec', script])
    const runtime = (...words: string[]) => kubectl('-n', 'agents', 'exec', 'deployment/agents', '--', 'nexgile-agent-runtime', ...words)
    const open = () => runtime('recovery', 'open', '--area', 'finance', '--reason', 'Compared with the list of refunds.')
    const times: Record<string, number> = {}
    const step = async (name: string, work: () => unknown): Promise<void> => {
      const from = performance.now()
      await work()
      times[name] = Math.round((performance.now() - from) / 100) / 10
    }
    // the copy is taken while letters come in, and all of them are paid afterwards
    const before = await load('load-3', 60, 801, () => database('pg_dump --username postgres --format custom --file /var/lib/postgresql/data/copy nexgile_agents'))
    expect(before).toMatchObject({ runs: 60, states: { done: 60 }, booked: 60, bookedTwice: 0 })
    await Bun.sleep(11_000)

    await step('1 stop the Runtime', () => {
      mustKubectl(['-n', 'agents', 'scale', 'deployment/agents', '--replicas', '0'])
      mustKubectl(['-n', 'agents', 'wait', '--for=delete', 'pod', '-l', 'app.kubernetes.io/component=runtime', '--timeout=90s'])
    })
    await step('2 bring back the database', () => database('createdb --username postgres --owner agents_owner restored && pg_restore --username postgres --dbname restored --exit-on-error /var/lib/postgresql/data/copy'))
    await step('3 name the new database', () => {
      const url = (login: 'owner' | 'program') => `postgres://agents_${login}:${secrets[login]}@database.acme.svc.cluster.local:5432/restored?sslmode=verify-full`
      for (const [name, entry] of [['agents-owner', { url: url('owner') }], ['agents-env', { DATABASE_URL: url('program') }]] as const) mustKubectl(['-n', 'agents', 'patch', 'secret', name, '--patch', JSON.stringify({ stringData: entry })])
    })
    let looked = ''
    await step('4 look at it', () => {
      expect(install({ maintenance: true }).stderr).toBe('')
      looked = mustKubectl(['-n', 'agents', 'exec', 'deployment/agents', '--', 'nexgile-agent-runtime', 'recovery', 'check'])
    })
    expect(looked).toContain('finance: everything is there.')
    const openRuns = Number(/(\d+) open runs?, of which/.exec(looked)![1])
    // otherwise the copy was not taken in the middle
    expect(openRuns).toBeGreaterThan(0)
    await step('6 start the Runtime', () => expect(install().stderr).toBe(''))
    expect(runtimes()).toHaveLength(2)
    expect(mustKubectl(['-n', 'agents', 'logs', '-l', 'app.kubernetes.io/component=runtime', '--tail=-1'])).toContain('database_came_back')

    await step('7 what an operator does', async () => {
      expect(runtime('recovery', 'status').stdout).toContain('no action leaves: the database came back from a backup')
      // new work comes in meanwhile, and it waits
      const after = await load('load-4', 20, 901, () => {
        expect(database(`psql --username postgres --dbname restored --tuples-only --no-align --command "select count(*) from recovery_questions where saw <> 'not_there'"`).trim()).toBe('0')
        for (const end = Date.now() + 60_000; open().status !== 0; Bun.sleepSync(2_000)) if (Date.now() > end) throw new Error(`The area could not be opened: ${open().stderr}`)
      })
      expect(after).toMatchObject({ runs: 20, states: { done: 20 }, booked: 20, bookedTwice: 0 })
    })
    const states = () => database('psql --username postgres --dbname restored --tuples-only --no-align --command "select state, count(*) from runs group by state"').trim()
    for (const end = Date.now() + 60_000; /running|waiting/.test(states()) && Date.now() < end; ) await Bun.sleep(1_000)
    expect(states()).toMatch(/^done\|\d+$/)
    // every invoice of the first time once more: whatever the Runtime forgot, the finance system has each refund once
    expect(refunds(801, 60)).toEqual({ booked: 60, bookedTwice: 0 })
    expect(runtime('record', 'check', '--area', 'finance')).toMatchObject({ status: 0 })
    console.log('the restore of the guide, in seconds:', JSON.stringify({ ...times, openRuns }))
  }, 600_000)

  test('takes everything away again, and leaves the Secrets that it did not make', () => {
    expect(helm('uninstall', 'agents', '--wait').status).toBe(0)
    // its last steps get the time that they need
    mustKubectl(['-n', 'agents', 'wait', '--for=delete', 'pod', '-l', 'app.kubernetes.io/instance=agents', '--timeout=60s'])
    const left = mustKubectl(['-n', 'agents', 'get', 'all,configmap,secret,networkpolicy,serviceaccount,poddisruptionbudget,job', '-o', 'name']).trim().split('\n').sort()
    expect(left).toEqual(['configmap/authorities', 'configmap/kube-root-ca.crt', 'networkpolicy.networking.k8s.io/closed', 'secret/agents-env', 'secret/agents-files', 'secret/agents-owner', 'serviceaccount/default'])
  }, 120_000)
})

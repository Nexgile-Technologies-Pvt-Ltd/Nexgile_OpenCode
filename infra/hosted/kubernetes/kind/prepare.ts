#!/usr/bin/env bun
/**
 * Makes a cluster of kind ready for hosted Runtimes for real work (RDY-6), with everything that a place has: names that lead outside, certificates, a class of volumes, the rules of the network. Then
 * apps/platform-api/src/studio/hosted/real/__tests__/hosted-cluster.kind.test.ts orders Runtimes in it and tries every way out from the inside.
 *
 *   kind create cluster --name hosted --config infra/hosted/kubernetes/kind/cluster.yaml --wait 180s
 *   bun infra/hosted/kubernetes/kind/prepare.ts hosted <the image of infra/hosted/Dockerfile>
 *
 * It prints the command of the test. It needs docker, a way to the internet for two files, and the right to give this computer one more address and names (sudo).
 *
 * The systems that a Runtime calls lie outside of its cluster: here they are programs of this computer, at an address that is reserved for documents (RFC 5737). So the gateways reach them as they reach the internet, and
 * nothing leaves this computer.
 */
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createRunnerCa } from '../../../../apps/platform-api/src/modules/runners/providers/runner-ca.ts'
import { authorityIn, certificateFor } from '../../../dev/authority.ts'

/** What the test reads. Everything lies in the folder. */
export interface KindPlace {
  cluster: string
  node: string
  /** The image in the node, by its digest. */
  image: string
  /** The same program as the next version, and as one that ends as soon as it begins (RDY-7). */
  next: string
  broken: string
  /** The address of the systems outside. */
  outside: string
  api: string
  /** HTTP CONNECT from where the platform would be. */
  door: { host: string; port: number }
  namespace: string
}

export const PLACE_AT = resolve(import.meta.dir, '../../../.data/hosted-kind')
export const NAMES = { studio: 'studio.place.test', region: 'eu.place.test', files: 's3.place.test', copies: 'copies.place.test', signIn: 'sign-in.acme.test', system: 'books.acme.test', other: 'other.acme.test', inside: 'inside.acme.test' } as const
/** What the programs of the three images call themselves. The broken one never says anything. */
export const VERSIONS = { now: '1.0.0', next: '1.0.1', broken: '1.0.2' }
const OUTSIDE = '203.0.113.10'
const PLATFORM = 'platform-api.nexgile-platform-api.svc.cluster.local'
const SNAPSHOTS = ['volumesnapshotclasses', 'volumesnapshotcontents', 'volumesnapshots'].map((one) => `https://raw.githubusercontent.com/kubernetes-csi/external-snapshotter/v8.7.0/client/config/crd/snapshot.storage.k8s.io_${one}.yaml`)

/** What the platform may do in the namespace, and with the disks below its volumes (docs/cloud/runner-hosting.md, "On a local cluster (kind)", step 3). */
const RIGHTS = (() => {
  const apiVersion = 'rbac.authorization.k8s.io/v1'
  const subjects = [{ kind: 'ServiceAccount', name: 'platform-api', namespace: 'nexgile-platform-api' }]
  const [own, disks] = [{ name: 'nexgile-hosted-provider', namespace: 'nexgile-hosted' }, { name: 'nexgile-hosted-volume-reclaim' }]
  const rule = (group: string, resources: string[], ...verbs: string[]) => ({ apiGroups: [group], resources, verbs })
  const rules = [
    rule('', ['pods', 'configmaps'], 'get', 'list', 'create', 'delete'), rule('', ['secrets'], 'create', 'update', 'delete'), rule('', ['persistentvolumeclaims', 'services'], 'get', 'create', 'delete'),
    rule('snapshot.storage.k8s.io', ['volumesnapshots'], 'get', 'list', 'create', 'delete'), rule('networking.k8s.io', ['networkpolicies'], 'get', 'create', 'update'),
  ]
  return [
    { apiVersion, kind: 'Role', metadata: own, rules },
    { apiVersion, kind: 'RoleBinding', metadata: own, roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'Role', name: own.name }, subjects },
    { apiVersion, kind: 'ClusterRole', metadata: disks, rules: [rule('', ['persistentvolumes'], 'get', 'patch'), rule('snapshot.storage.k8s.io', ['volumesnapshotcontents'], 'get', 'patch')] },
    { apiVersion, kind: 'ClusterRoleBinding', metadata: disks, roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: disks.name }, subjects },
  ]
})()

function run(command: string[], input?: string | Uint8Array): string {
  const { success, stdout, stderr } = Bun.spawnSync(command, { stdin: input === undefined ? 'ignore' : Buffer.from(input) })
  if (!success) throw new Error(`${command.slice(0, 6).join(' ')}: ${stderr.toString().slice(-2_000)}`)
  return stdout.toString().trim()
}
/** The kubectl of the node, so that this computer needs none. */
export const kubectlIn = (node: string) => (args: string[], input?: string): string => run(['docker', 'exec', '-i', node, 'kubectl', '--kubeconfig', '/etc/kubernetes/admin.conf', ...args], input)

if (import.meta.main) {
  const [cluster, image] = process.argv.slice(2)
  if (!cluster || !image) {
    console.error('usage: bun infra/hosted/kubernetes/kind/prepare.ts <cluster> <image>')
    process.exit(2)
  }
  const node = `${cluster}-control-plane`
  const kubectl = kubectlIn(node)
  // The kernel gives a pod with users of its own (hostUsers: false) a /sys only where its machine has one that nothing covers. On a computer that names its model, kind lays a file over
  // /sys/class/dmi/id/product_name (https://github.com/kubernetes-sigs/kind/issues/426), and no Runtime would begin: "error mounting sysfs ... operation not permitted". So a whole one stands beside it,
  // as open as the first one: the kernel refuses also beside one that can only be read
  const whole = '/run/nexgile-whole-sys'
  run(['docker', 'exec', node, 'sh', '-c', `mountpoint -q ${whole} || { mkdir -p ${whole} && mount -t sysfs sysfs ${whole}; }`])
  mkdirSync(PLACE_AT, { recursive: true })
  const at = (name: string): string => join(PLACE_AT, name)

  // who signs for the systems outside, and who signs for the machines
  const authority = authorityIn(PLACE_AT, 'Nexgile test place')
  const front = certificateFor(authority, [NAMES.studio, `*.${NAMES.region}`, NAMES.files, NAMES.copies, NAMES.signIn, NAMES.system, NAMES.other])
  writeFileSync(at('front.pem'), front.cert)
  writeFileSync(at('front.key'), front.key, { mode: 0o600 })
  const runners = createRunnerCa({ commonName: 'Nexgile runner CA (kind)' })
  writeFileSync(at('runners.pem'), runners.certPem)
  writeFileSync(at('runners.key'), runners.keyPem, { mode: 0o600 })

  // the image as it is, and it trusts the authority above as it trusts those of the internet. Then the same once more under other versions
  const tagOf = (which: string): string => `nexgile/hosted-runtime:kind${which}`
  const make = (which: string, dockerfile: string): string => {
    writeFileSync(at('Dockerfile'), dockerfile)
    run(['docker', 'build', '--quiet', '--provenance=false', '--tag', tagOf(which), PLACE_AT])
    return tagOf(which)
  }
  writeFileSync(at('.dockerignore'), '*\n!authority.pem\n')
  const tags = [
    make('', `FROM ${image}\nCOPY authority.pem /tmp/authority.pem\nUSER root\nRUN cat /tmp/authority.pem >> /etc/ssl/certs/ca-certificates.crt\nUSER 10001:10001\nENV NODE_USE_SYSTEM_CA=1 NEXGILE_AGENTS_VERSION=${VERSIONS.now}\n`),
    make('-next', `FROM ${tagOf('')}\nENV NEXGILE_AGENTS_VERSION=${VERSIONS.next}\n`),
    make('-broken', `FROM ${tagOf('')}\nENTRYPOINT ["false"]\nCMD []\n`),
  ]
  run(['sh', '-c', `docker save ${tags.join(' ')} | docker exec -i ${node} ctr -n k8s.io images import -`])
  const [byDigest, next, broken] = tags.map((tag) => {
    const known = run(['docker', 'exec', node, 'ctr', '-n', 'k8s.io', 'images', 'ls', `name==docker.io/${tag}`]).split('\n').at(-1)!
    const name = `kind.local/nexgile/hosted-runtime@${/sha256:[0-9a-f]{64}/.exec(known)![0]}`
    run(['docker', 'exec', node, 'ctr', '-n', 'k8s.io', 'images', 'tag', '--force', `docker.io/${tag}`, name])
    return name
  }) as [string, string, string]

  for (const url of SNAPSHOTS) {
    const answer = await fetch(url)
    if (!answer.ok) throw new Error(`${url} answered ${answer.status}`)
    kubectl(['apply', '--server-side', '-f', '-'], await answer.text())
  }
  kubectl(['--namespace', 'nexgile-platform-api', 'delete', 'pod', 'platform-api', '--ignore-not-found', '--now'])
  kubectl(['apply', '-f', '-'], readFileSync(join(import.meta.dir, 'extras.yaml'), 'utf8').replace('IMAGE', byDigest))
  kubectl(['apply', '-f', '-'], readFileSync(join(import.meta.dir, '../place.yaml'), 'utf8'))

  for (const one of RIGHTS) kubectl(['apply', '-f', '-'], JSON.stringify(one))

  // the names of the systems outside, and one that leads to the inside: a customer can do that with a name of theirs
  const inside = kubectl(['--namespace', 'default', 'get', 'service', 'kubernetes', '--output', 'jsonpath={.spec.clusterIP}'])
  const core = JSON.parse(kubectl(['--namespace', 'kube-system', 'get', 'configmap', 'coredns', '--output', 'json'])) as { data: { Corefile: string } }
  const names = `    hosts {\n        ${OUTSIDE} ${[NAMES.studio, NAMES.files, NAMES.copies, NAMES.signIn, NAMES.system, NAMES.other].join(' ')}\n        ${inside} ${NAMES.inside}\n        fallthrough\n    }\n`
  const corefile = core.data.Corefile.replace(/ {4}hosts \{[^}]*\}\n/, '').replace('    ready\n', `    ready\n${names}`)
  kubectl(['--namespace', 'kube-system', 'patch', 'configmap', 'coredns', '--type', 'merge', '--patch', JSON.stringify({ data: { Corefile: corefile } })])
  kubectl(['--namespace', 'kube-system', 'rollout', 'restart', 'deployment/coredns'])
  kubectl(['--namespace', 'kube-system', 'rollout', 'status', 'deployment/coredns', '--timeout', '60s'])
  kubectl(['--namespace', 'nexgile-platform-api', 'wait', '--for', 'condition=Ready', 'pod/platform-api', '--timeout', '60s'])

  // this computer is the outside: it has the address, and knows the same names
  const asRoot = process.getuid?.() === 0 ? [] : ['sudo', '-n']
  const own = `ip -4 address show dev lo | grep -q ${OUTSIDE} || ip address add ${OUTSIDE}/32 dev lo; sysctl -w net.ipv4.ip_unprivileged_port_start=443`
  run(['docker', 'run', '--rm', '--privileged', '--network', 'host', '--entrypoint', 'sh', run(['docker', 'inspect', node, '--format', '{{.Config.Image}}']), '-c', own])
  const service = kubectl(['--namespace', 'nexgile-platform-api', 'get', 'service', 'platform-api', '--output', 'jsonpath={.spec.clusterIP}'])
  const mark = '# nexgile hosted-kind'
  const others = readFileSync('/etc/hosts', 'utf8').split('\n').filter((line) => !line.endsWith(mark)).join('\n').trimEnd()
  run([...asRoot, 'tee', '/etc/hosts'], `${others}\n${OUTSIDE} ${NAMES.studio} ${NAMES.files} ${NAMES.copies} ${NAMES.signIn} ${NAMES.system} ${mark}\n${service} ${PLATFORM} ${mark}\n`)

  // the platform is the service account that place.yaml gives its rights to
  writeFileSync(at('token'), kubectl(['--namespace', 'nexgile-platform-api', 'create', 'token', 'platform-api', '--duration', '24h']), { mode: 0o600 })
  writeFileSync(at('cluster.pem'), run(['docker', 'exec', node, 'cat', '/etc/kubernetes/pki/ca.crt']))
  const place: KindPlace = {
    cluster, node, image: byDigest, next, broken, outside: OUTSIDE, api: `https://${run(['docker', 'port', node, '6443/tcp']).split('\n')[0]}`, namespace: 'nexgile-hosted',
    door: { host: run(['docker', 'inspect', node, '--format', '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}']), port: 31_328 },
  }
  writeFileSync(at('place.json'), JSON.stringify(place, null, 2))
  console.log(`The place is ready (${createHash('sha256').update(JSON.stringify(place)).digest('hex').slice(0, 8)}). Now, with a PostgreSQL and a service with buckets of this computer:

  NODE_EXTRA_CA_CERTS=${at('authority.pem')} NEXGILE_HOSTED_CLUSTER=1 TEST_DATABASE_URL=postgres://… \\
    bun test ./apps/platform-api/src/studio/hosted/real/__tests__/hosted-cluster.kind.test.ts`)
}

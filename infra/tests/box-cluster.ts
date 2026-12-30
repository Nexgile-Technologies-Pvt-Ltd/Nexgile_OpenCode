/** Boxes in a cluster of kind, for the tests of the two images of a box (agent-box.test.ts, agent-browser.test.ts). It needs helm, kind and kubectl. */
import { expect } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { type BoxMaker, KubernetesBoxes, type MakerOptions } from '../../packages/agent-runtime/src/box/index.ts'
import { ROOT } from '../image-rules.ts'

const run = (command: string, args: string[], input = '') => spawnSync(command, args, { input, encoding: 'utf8', maxBuffer: 32 << 20 })

export interface ClusterBoxes { maker: BoxMaker; /** The machines hold the memory of a box from the outside: gvisor.sh says where they cannot. */ holdsMemory: boolean; /** Takes the rule that closes the network of the boxes away, and gives it back. */ rule(isThere: boolean): void; left(): string; end(): void }

/**
 * Pods with the rules, the rights and the name space that the chart makes, and nothing else of it.
 * `as`: the name of `image` in the cluster. `left`: the pods that are still there.
 */
export function clusterBoxes({ cluster: name, release, image, as, ...options }: Omit<MakerOptions, 'installation'> & { cluster: string; release: string; as: string }): ClusterBoxes {
  const kubectl = (args: string[], input?: string): string => {
    const { status, stdout, stderr } = run('kubectl', ['--context', `kind-${name}`, ...args], input)
    if (status !== 0) throw new Error(`kubectl ${args.join(' ')}\n${stderr}`)
    return stdout
  }
  const values = { image: { repository: 'x', tag: 'x' }, settings: 'boxes: {}', migration: { enabled: false }, network: { enabled: false }, boxes: { enabled: true, image: { repository: 'x', tag: 'x' }, keySecret: { name: 'x' } } }
  const made = run('helm', ['template', release, join(ROOT, 'infra/agent-runtime/chart'), '--namespace', release, '--values', '-'], JSON.stringify(values))
  if (made.status !== 0) throw new Error(made.stderr)
  const boxes = `${release}-boxes`
  const parts = made.stdout.split(/^---$/m).map((text) => Bun.YAML.parse(text) as { kind: string; metadata: { namespace?: string } } | null)
  const rules = parts.filter((one) => one && (one.kind === 'Namespace' || one.metadata.namespace === boxes))
  expect(rules.map((one) => one!.kind).sort()).toEqual(['Namespace', 'NetworkPolicy', 'Role', 'RoleBinding'])
  const own = [{ apiVersion: 'v1', kind: 'Namespace', metadata: { name: release } }, { apiVersion: 'v1', kind: 'ServiceAccount', metadata: { name: boxes, namespace: release } }]
  kubectl(['apply', '-f', '-'], [...own, ...rules].map((one) => JSON.stringify(one)).join('\n---\n'))
  // one image for one processor: "kind load" takes no other
  for (const [command, args, input] of [['docker', ['build', '--quiet', '--provenance=false', '--tag', as, '-'], `FROM ${image}\n`], ['kind', ['load', 'docker-image', '--name', name, as]]] as const) {
    const { status, stderr } = run(command, [...args], input)
    if (status !== 0) throw new Error(stderr)
  }
  const { cluster } = JSON.parse(kubectl(['config', 'view', '--minify', '--raw', '--output', 'json'])).clusters[0]
  const token = kubectl(['--namespace', release, 'create', 'token', boxes, '--duration', '1h']).trim()
  const api = { address: cluster.server as string, token: async () => token, ca: Buffer.from(cluster['certificate-authority-data'], 'base64').toString() }
  const [node = ''] = run('kind', ['get', 'nodes', '--name', name]).stdout.split('\n')
  return {
    maker: new KubernetesBoxes({ ...options, image: as, installation: release, namespace: boxes, runtimeClass: 'gvisor', requests: { memory: 64 * 1024 * 1024, processors: 0.1 }, api }),
    holdsMemory: run('docker', ['exec', node, 'test', '-e', '/usr/local/bin/runsc-here']).status === 1,
    rule: (isThere) => {
      const rule = JSON.stringify(rules.find((one) => one!.kind === 'NetworkPolicy'))
      kubectl(isThere ? ['apply', '-f', '-'] : ['delete', '-f', '-'], rule)
    },
    left: () => kubectl(['--namespace', boxes, 'get', 'pods', '--output', 'name']).trim(),
    end: () => void kubectl(['delete', 'namespace', release, boxes, '--wait=false']),
  }
}

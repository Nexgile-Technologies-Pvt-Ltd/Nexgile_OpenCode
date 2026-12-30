/**
 * The namespace of the hosted Runtimes for real work in a cluster (RDY-6, infra/hosted/kubernetes/place.yaml): its rules close what the gateway refuses, once more and from the outside.
 * apps/platform-api/src/studio/hosted/real/__tests__/hosted-cluster.kind.test.ts tries them.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { addressRefusal } from '../../apps/cloud-runner/src/egress-allow-list.ts'
import { ROOT } from '../image-rules.ts'
import { GATEWAY_PORT } from '../runner/security/docker-egress.ts'

interface Peer { ipBlock?: { cidr: string; except: string[] }; podSelector?: { matchLabels: Record<string, string> }; namespaceSelector?: object }
interface Policy { kind: string; metadata: { name: string; namespace: string }; spec: { podSelector: { matchLabels?: Record<string, string> }; policyTypes: string[]; ingress?: Array<{ from: Peer[]; ports: unknown[] }>; egress?: Array<{ to: Peer[]; ports: unknown[] }> } }

const objects = readFileSync(join(ROOT, 'infra/hosted/kubernetes/place.yaml'), 'utf8').split(/^---$/m).map((text) => Bun.YAML.parse(text) as Policy)
const policies = new Map(objects.filter(({ kind }) => kind === 'NetworkPolicy').map((one) => [one.metadata.name, one.spec]))
const names = (peer: Peer) => peer.podSelector?.matchLabels['app.kubernetes.io/name']

describe('infra/hosted/kubernetes/place.yaml', () => {
  test('whatever has no rule of its own has no network', () => {
    expect(policies.get('nexgile-hosted-nothing')).toEqual({ podSelector: {}, policyTypes: ['Ingress', 'Egress'] })
    expect([...policies.values()].map(({ policyTypes }) => policyTypes)).toEqual([...policies].map(() => ['Ingress', 'Egress']))
  })

  test('a machine calls a gateway and nothing else, and the platform alone calls it', () => {
    const { ingress = [], egress = [] } = policies.get('nexgile-hosted-machine')!
    expect(egress.map(({ to, ports }) => [to.map(names), ports])).toEqual([[['nexgile-egress-gateway'], [{ protocol: 'TCP', port: GATEWAY_PORT }]]])
    expect(ingress.map(({ from, ports }) => [from, ports])).toEqual([[
      [{ namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'nexgile-platform-api' } }, podSelector: { matchLabels: { 'app.kubernetes.io/name': 'nexgile-platform-api' } } }],
      [{ protocol: 'TCP', port: 9100 }, { protocol: 'TCP', port: 9101 }],
    ]])
  })

  test('a gateway goes outside alone, with every port that a customer may allow, and asks the names of the cluster', () => {
    const { ingress, egress = [] } = policies.get('nexgile-hosted-gateway')!
    // who may call it says the rule that the platform makes with each volume
    expect(ingress).toBeUndefined()
    expect(egress).toHaveLength(2)
    const [outside, dns] = egress
    expect(outside!.ports).toEqual([{ protocol: 'TCP', port: 1, endPort: 65_535 }])
    expect(dns!.to.map(({ podSelector }) => podSelector!.matchLabels)).toEqual([{ 'k8s-app': 'kube-dns' }])
    expect(outside!.to).toHaveLength(1)
    const { cidr, except } = outside!.to[0]!.ipBlock!
    expect(cidr).toBe('0.0.0.0/0')
    // the same ranges as in the gateway itself: each number at the edge of one is refused by both, or by neither
    const numberOf = (text: string): number => text.split('.').reduce((sum, part) => sum * 256 + Number(part), 0)
    const textOf = (number: number): string => [24, 16, 8, 0].map((bits) => Math.floor(number / 2 ** bits) % 256).join('.')
    const ranges = except.map((one) => one.split('/')).map(([base, bits]) => [numberOf(base!), numberOf(base!) + 2 ** (32 - Number(bits)) - 1] as const)
    const isClosed = (number: number): boolean => ranges.some(([first, last]) => number >= first && number <= last)
    const edges = [...ranges.flatMap(([first, last]) => [first - 1, first, last, last + 1]), ...Array.from({ length: 4_096 }, (_, n) => n * 2 ** 20 + 77)].filter((one) => one >= 0 && one < 2 ** 32)
    expect(edges.filter((one) => isClosed(one) !== (addressRefusal(textOf(one)) !== null)).map(textOf)).toEqual([])
  })
})

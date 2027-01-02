/**
 * SHP-1 (#1437): .github/workflows/agents-release.yml publishes the Runtime for customers. Nothing is pushed that was not tested and
 * scanned, everything that is pushed is signed, and the chart names the images by their digests (infra/agent-runtime/release.ts).
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import * as yaml from 'js-yaml'
import { imageList, WORKBENCHES, writeChart } from '../../infra/agent-runtime/release.ts'

const ROOT = resolve(import.meta.dir, '../..')
const read = (file: string) => readFileSync(join(ROOT, file), 'utf8')

interface Step { name?: string; run?: string; uses?: string; with?: Record<string, unknown>; env?: Record<string, string> }
interface Workflow {
  on: Record<string, unknown>
  permissions: Record<string, string>
  env: Record<string, string>
  jobs: Record<string, { if?: string; needs?: string; permissions?: Record<string, string>; strategy?: { matrix: { include: Array<Record<string, string>> } }; steps: Step[] }>
}
const load = (file: string) => yaml.load(read(file)) as Workflow
const workflow = load('.github/workflows/agents-release.yml')
const { check, image, release } = workflow.jobs as Record<'check' | 'image' | 'release', Workflow['jobs'][string]>
const names = (job: { steps: Step[] }) => job.steps.map(({ name }) => name)
const step = (job: { steps: Step[] }, name: string) => job.steps.find((one) => one.name === name)!

describe('the workflow', () => {
  test('is started by a person, on main only, and each job may do no more than it needs', () => {
    expect(Object.keys(workflow.on)).toEqual(['workflow_dispatch'])
    expect(check.if).toBe("${{ github.ref == 'refs/heads/main' }}")
    expect([image.needs, release.needs]).toEqual(['check', 'image'])
    expect(workflow.permissions).toEqual({ contents: 'read' })
    expect([check, image, release].map((job) => job.permissions)).toEqual([
      { contents: 'read', packages: 'read' },
      { contents: 'read', packages: 'write' },
      { contents: 'read', packages: 'write', 'id-token': 'write' },
    ])
  })

  test('builds each image for both processors, on a machine of their own kind', () => {
    const machines = [{ arch: 'amd64', runner: 'ubuntu-24.04' }, { arch: 'arm64', runner: 'ubuntu-24.04-arm' }]
    expect(image.strategy!.matrix.include).toEqual([
      ...machines.map((machine) => ({ image: 'agent-runtime', dockerfile: 'infra/Dockerfile.agent-runtime', ...machine })),
      ...machines.map((machine) => ({ image: 'agent-box', dockerfile: 'infra/agent-runtime/box/Dockerfile', ...machine })),
      ...machines.map((machine) => ({ image: 'agent-browser', dockerfile: 'infra/agent-runtime/browser/Dockerfile', ...machine })),
      ...machines.map((machine) => ({ image: 'agent-office', dockerfile: 'infra/Dockerfile.agent-runtime', build_args: 'OFFICE=libreoffice', ...machine })),
      ...WORKBENCHES.flatMap((name) => machines.map((machine) => ({ image: `agent-workbench-${name}`, dockerfile: 'infra/agent-runtime/workbench/Dockerfile', build_args: `TOOLS=${name}`, ...machine }))),
    ])
    expect(String(step(image, 'Build').with!['build-args'])).toContain('${{ matrix.build_args }}')
    // what is built stands under names of its own, so that no image gets the digest of another one
    for (const name of ['SBOM (CycloneDX)', 'Push by digest']) expect(step(image, name).run).toContain('-${{ matrix.image }}-${{ matrix.arch }}')
  })

  test('pushes only what was tested and scanned, and signs what it pushed', () => {
    const order = names(image)
    for (const before of ['Release rules', 'Vulnerability scan', 'SBOM (CycloneDX)']) expect(order.indexOf(before)).toBeLessThan(order.indexOf('Push by digest'))
    expect(order.indexOf('Release rules')).toBeGreaterThan(order.indexOf('Build'))
    expect(step(image, 'Build').with).toMatchObject({ push: false, file: '${{ matrix.dockerfile }}' })
    const sign = 'Sign the images and attest their SBOMs (keyless)'
    const chart = 'The chart, with the images by their digests'
    expect(names(release).slice(-4)).toEqual(['Each image for both processors', sign, chart, 'Keep the chart, the list of images and the SBOMs'])
    expect(step(release, sign).run).toMatch(/for name in agent-runtime agent-box agent-browser agent-office agent-workbench-general agent-workbench-python agent-workbench-node agent-workbench-java; do\s+cosign sign --yes --recursive "\$\(cat "release\/ref-\$name"\)"[\s\S]*cosign attest --yes --type cyclonedx/)
    expect(step(release, chart).run).toContain('cosign sign --yes "$REGISTRY/charts/nexgile-agents@$digest"')
  })

  test('tries the ways out of a box in gVisor before an image of one is pushed', () => {
    const order = names(image)
    expect(order.indexOf('gVisor for the sealed box')).toBeLessThan(order.indexOf('Release rules'))
    expect((step(image, 'gVisor for the sealed box') as { if?: string }).if).toBe("${{ matrix.image == 'agent-box' || matrix.image == 'agent-browser' || startsWith(matrix.image, 'agent-workbench-') }}")
    expect(step(image, 'gVisor for the sealed box').run).toBe('sudo sh infra/agent-runtime/box/install-gvisor.sh')
    expect(step(image, 'Release rules').env).toMatchObject({ NEXGILE_IMAGE_ONLY: '${{ matrix.image }}', NEXGILE_IMAGE_AGENT_BOX: '${{ env.TAG }}', NEXGILE_IMAGE_AGENT_BROWSER: '${{ env.TAG }}', NEXGILE_BOX_GVISOR: "${{ (matrix.image == 'agent-box' || matrix.image == 'agent-browser' || startsWith(matrix.image, 'agent-workbench-')) && '1' || '' }}" })
    for (const name of WORKBENCHES) expect(step(image, 'Release rules').env![`NEXGILE_IMAGE_AGENT_WORKBENCH_${name.toUpperCase()}`]).toBe('${{ env.TAG }}')
  })

  test('scans with the same tools and stops at the same findings as the release of the cloud', () => {
    const cloud = load('.github/workflows/cloud-deploy.yml')
    expect(workflow.env).toMatchObject({ SYFT_IMAGE: cloud.env.SYFT_IMAGE!, TRIVY_IMAGE: cloud.env.TRIVY_IMAGE! })
    const gate = (one: Workflow) => /image --scanners .*/.exec(step(Object.values(one.jobs).find((job) => names(job).includes('Vulnerability scan'))!, 'Vulnerability scan').run!)![0]
    expect(gate(workflow)).toBe(gate(cloud))
  })

  test('the guide tells customers to check exactly this identity', () => {
    const guide = read('docs/agents/install.md')
    expect(guide).toContain('https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/.github/workflows/agents-release.yml@refs/heads/main')
    expect(guide).toContain(`oci://${workflow.env.REGISTRY}/charts/nexgile-agents`)
  })
})

describe('the chart of a release', () => {
  const out = mkdtempSync(join(tmpdir(), 'agents-release-'))
  afterAll(() => rmSync(out, { recursive: true, force: true }))
  const digest = (one: string) => `sha256:${one.repeat(64)}`
  const runtime = { image: `ghcr.io/acme/agent-runtime@${digest('a')}`, parts: { 'linux/amd64': digest('b'), 'linux/arm64': digest('c') } }
  const box = { image: `ghcr.io/acme/agent-box@${digest('d')}`, parts: { 'linux/amd64': digest('e'), 'linux/arm64': digest('f') } }
  const browser = { image: `ghcr.io/acme/agent-browser@${digest('3')}`, parts: { 'linux/amd64': digest('4'), 'linux/arm64': digest('5') } }
  const office = { image: `ghcr.io/acme/agent-office@${digest('0')}`, parts: { 'linux/amd64': digest('1'), 'linux/arm64': digest('2') } }
  const workbenches = Object.fromEntries(WORKBENCHES.map((name, nth) => [name, { image: `ghcr.io/acme/agent-workbench-${name}@${digest(String(6 + nth))}`, parts: { 'linux/amd64': digest('a'), 'linux/arm64': digest('b') } }])) as Record<(typeof WORKBENCHES)[number], typeof runtime>
  const made = { version: '1.4.0', runtime, box, browser, office, workbenches }

  test('names each image by its digest, and says which images there are', () => {
    const folder = writeChart(made, out)
    const text = (file: string) => readFileSync(join(folder, file), 'utf8')
    expect(yaml.load(text('Chart.yaml'))).toMatchObject({ name: 'nexgile-agents', version: '1.4.0', appVersion: '1.4.0' })
    const values = yaml.load(text('values.yaml')) as { image: object; boxes: { enabled: boolean; image: object }; browser: { enabled: boolean; image: object }; office: { enabled: boolean; image: object }; workbenches: { enabled: boolean; images: object } }
    expect(values.image).toMatchObject({ repository: 'ghcr.io/acme/agent-runtime', digest: digest('a') })
    expect(values.boxes).toMatchObject({ enabled: false, image: { repository: 'ghcr.io/acme/agent-box', digest: digest('d') } })
    expect(values.browser).toMatchObject({ enabled: false, image: { repository: 'ghcr.io/acme/agent-browser', digest: digest('3') } })
    expect(values.office).toMatchObject({ enabled: false, image: { repository: 'ghcr.io/acme/agent-office', digest: digest('0') } })
    expect(values.workbenches).toMatchObject({ enabled: false, images: Object.fromEntries(WORKBENCHES.map((name, nth) => [name, { repository: `ghcr.io/acme/agent-workbench-${name}`, digest: digest(String(6 + nth)) }])) })
    expect(text('images.txt').split('\n').filter((line) => line && !line.startsWith('#'))).toEqual([runtime.image, box.image, browser.image, office.image, ...WORKBENCHES.map((name) => workbenches[name].image)])
    for (const part of ['agent-runtime@' + digest('b'), 'agent-runtime@' + digest('c'), 'agent-box@' + digest('e'), 'agent-box@' + digest('f'), 'agent-browser@' + digest('4'), 'agent-browser@' + digest('5'), 'agent-office@' + digest('1'), 'agent-office@' + digest('2')]) expect(text('images.txt')).toContain(`ghcr.io/acme/${part}`)
    // apart from the sixteen lines with the images it is the chart that was tested
    expect(text('templates/deployment.yaml')).toBe(read('infra/agent-runtime/chart/templates/deployment.yaml'))
    const lines = read('infra/agent-runtime/chart/values.yaml').split('\n')
    expect(text('values.yaml').split('\n').filter((line, n) => line !== lines[n])).toHaveLength(16)
  })

  test('takes no image without a digest, and no word that is no version', () => {
    for (const which of ['runtime', 'box', 'browser', 'office'] as const) {
      expect(() => writeChart({ ...made, [which]: { ...made[which], image: 'ghcr.io/acme/agent-runtime:1.4.0' } }, out)).toThrow('by its digest')
      expect(() => writeChart({ ...made, [which]: { ...made[which], parts: { 'linux/arm64': '' } } }, out)).toThrow('linux/arm64')
    }
    for (const name of WORKBENCHES) expect(() => writeChart({ ...made, workbenches: { ...workbenches, [name]: { ...workbenches[name], image: 'ghcr.io/acme/x:1' } } }, out)).toThrow('by its digest')
    expect(() => writeChart({ ...made, version: 'latest' }, out)).toThrow('no version')
    expect(imageList(made)).not.toContain(':latest')
  })

  test('is made by the words of the workflow', () => {
    const words = step(release, 'The chart, with the images by their digests').run!
    const folder = mkdtempSync(join(tmpdir(), 'agents-release-words-'))
    try {
      const all = image.strategy!.matrix.include
      mkdirSync(join(folder, 'release'))
      for (const { image: name, arch } of all) {
        writeFileSync(join(folder, 'release', `digest-${name}-${arch}`), digest(arch === 'amd64' ? 'a' : 'b'))
        writeFileSync(join(folder, 'release', `ref-${name}`), `ghcr.io/acme/${name}@${digest('c')}`)
      }
      const script = words.slice(0, words.indexOf('cp release/chart')).replace('infra/agent-runtime/release.ts', join(ROOT, 'infra/agent-runtime/release.ts').replaceAll('\\', '/'))
      const { status, stderr } = spawnSync('bash', ['-euc', script], { cwd: folder, encoding: 'utf8', env: { ...process.env, VERSION: '1.4.0' } })
      expect([status, stderr]).toEqual([0, ''])
      const list = readFileSync(join(folder, 'release/chart/nexgile-agents/images.txt'), 'utf8')
      for (const name of new Set(all.map(({ image: one }) => one))) for (const part of [`ghcr.io/acme/${name}@${digest('c')}`, `linux/amd64  ghcr.io/acme/${name}@${digest('a')}`, `linux/arm64  ghcr.io/acme/${name}@${digest('b')}`]) expect(list).toContain(part)
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })
})

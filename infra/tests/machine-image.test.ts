/**
 * MCH-9 (#2334): infra/Dockerfile.machine, the image of the program that a customer runs on a machine of its own, under the release rules of OPS-03
 * (infra/image-rules.ts) and OPS-14 (infra/image-notices.ts), and what the guide for administrators (docs/cloud/own-machines.md) says of it: its user, its two
 * folders, its command, no port.
 *
 *   docker build -f infra/Dockerfile.machine --build-arg GIT_SHA=$(git rev-parse HEAD) -t nexgile/machine:dev .
 *   NEXGILE_IMAGE_TESTS=1 bun test ./infra/tests/machine-image.test.ts
 *
 * It is not in infra/images.json yet, as the relay: that list and the matrix of cloud-ci.yml change together, and publishing it is a step on #2294.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { chmodSync, chownSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import machine from '../../apps/own-machine/package.json'
import { parseDockerfile, workspaceManifests } from '../dockerfile-rules.ts'
import { NOTICE_DIR, noticeDockerfileProblems } from '../image-notices.ts'
import { dockerfileProblems, inspectProblems, ROOT, type InspectedImage } from '../image-rules.ts'

const FILE = 'infra/Dockerfile.machine'
const text = readFileSync(join(ROOT, FILE), 'utf8')
const guide = readFileSync(join(ROOT, 'docs/cloud/own-machines.md'), 'utf8')
const steps = parseDockerfile(text)
const ONLY = process.env.NEXGILE_IMAGE_ONLY
const ENABLED = process.env.NEXGILE_IMAGE_TESTS === '1' && (!ONLY || ONLY === 'machine')
const IMAGE = process.env.NEXGILE_IMAGE_MACHINE || 'nexgile/machine:dev'

describe(FILE, () => {
  test('manifests, digests, non-root numeric USER, HEALTHCHECK, OCI labels (the rules of every image)', () => {
    expect(dockerfileProblems(text, workspaceManifests(ROOT))).toEqual([])
  })

  test("the notices: the collector's stage, /usr/share/doc/nexgile, the Debian packages last, the four OCI labels", () => {
    expect(noticeDockerfileProblems(text, 'apps/own-machine')).toEqual([])
  })

  test('the same Bun as the other images, two programs and nothing else, no port and no volume of its own', () => {
    const bun = (file: string) => [...readFileSync(join(ROOT, file), 'utf8').matchAll(/oven\/bun:[\w.-]+@sha256:[0-9a-f]{64}/g)].map((m) => m[0])
    expect(new Set([...bun(FILE), ...bun('infra/Dockerfile.api')]).size).toBe(1)
    const last = steps.filter((s) => s.stage === steps.findLast((i) => i.keyword === 'FROM')!.stage)
    expect(last.filter((s) => s.keyword === 'COPY').map((s) => s.args)).toEqual(['--from=docker /usr/local/bin/docker /usr/local/bin/docker', '--from=build /out/nexgile-machine /usr/local/bin/nexgile-machine', `--from=notices /licenses/ ${NOTICE_DIR}/`])
    expect(steps.filter((s) => ['EXPOSE', 'VOLUME', 'ADD'].includes(s.keyword))).toEqual([])
  })

  test("the guide's command, user and folders are the image's", () => {
    const user = steps.findLast((s) => s.keyword === 'USER')!.args.split(':')[0]!
    for (const line of [`install -d -m 700 -o ${user} -g ${user} /var/lib/nexgile-machine`, '--network host', '-v /var/run/docker.sock:/var/run/docker.sock', '-v /var/lib/nexgile-machine:/var/lib/nexgile-machine', '-v /etc/nexgile-machine:/etc/nexgile-machine:ro']) {
      expect([line, guide.includes(line), text.includes(line)]).toEqual([line, true, true])
    }
  })
})

describe.skipIf(!ENABLED)(`the built image (NEXGILE_IMAGE_TESTS=1, ${IMAGE})`, () => {
  const docker = (...args: string[]) => spawnSync('docker', args, { encoding: 'utf8' })
  const folder = mkdtempSync('/tmp/nxm-image-')
  afterAll(() => rmSync(folder, { recursive: true, force: true }))

  test('not root, HEALTHCHECK, OCI labels, no open port', () => {
    const inspect = docker('image', 'inspect', IMAGE)
    expect(inspect.status).toBe(0)
    const image = (JSON.parse(inspect.stdout) as Array<InspectedImage & { Config: { ExposedPorts?: unknown } }>)[0]!
    expect(inspectProblems(image, process.env.NEXGILE_IMAGE_REVISION ? { expectedRevision: process.env.NEXGILE_IMAGE_REVISION } : {})).toEqual([])
    expect(image.Config.ExposedPorts).toBeUndefined()
  }, 60_000)

  test('says its version, and reads neither code nor variables from the folder that it is started in', () => {
    writeFileSync(join(folder, 'bunfig.toml'), 'preload = ["./other.ts"]\n')
    writeFileSync(join(folder, 'other.ts'), "console.log('the other code ran')\n")
    writeFileSync(join(folder, '.env'), 'HTTPS_PROXY=http://other.test\n')
    chmodSync(folder, 0o755)
    expect(docker('run', '--rm', '-v', `${folder}:/shared:ro`, '-w', '/shared', IMAGE, 'nexgile-machine', 'version').stdout.trim()).toBe(machine.version)
  }, 60_000)

  test("as the guide's command starts it, it speaks with the machine's Docker, and says what is missing", () => {
    writeFileSync(join(folder, 'settings.json'), JSON.stringify({ server: 'https://nexgile.example.test' }))
    chmodSync(join(folder, 'settings.json'), 0o644)
    const state = mkdtempSync('/tmp/nxm-state-')
    chownSync(state, 10001, 10001)
    try {
      const run = docker('run', '--rm', '--network', 'host', '--group-add', String(statSync('/var/run/docker.sock').gid), '-v', '/var/run/docker.sock:/var/run/docker.sock', '-v', `${state}:${state}`, '-v', `${folder}:/etc/nexgile-machine:ro`, IMAGE, 'nexgile-machine', 'check', '--folder', state)
      expect(run.stdout).toMatch(/✓ Docker \d+/)
      expect(run.stdout).toContain('This machine is not paired yet')
      expect(run.status).toBe(1)
    } finally {
      rmSync(state, { recursive: true, force: true })
    }
  }, 60_000)
})

/**
 * SRC-10 (#913): infra/Dockerfile.relay, the image of the relay that a customer runs inside their network, under the release rules
 * of OPS-03 (infra/image-rules.ts) and OPS-14 (infra/image-notices.ts), and what the guide for administrators
 * (docs/specs/connect-relay.md) says of it: its user, its two folders, its command, no port.
 *
 *   docker build -f infra/Dockerfile.relay --build-arg GIT_SHA=$(git rev-parse HEAD) -t nexgile/relay:dev .
 *   NEXGILE_IMAGE_TESTS=1 bun test ./infra/tests/relay-image.test.ts
 *
 * It is not in infra/images.json yet, because that list and the matrix of cloud-ci.yml change together: the two lines and the
 * workflow that publishes the relay are a step on #1104.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import relay from '../../apps/relay/package.json'
import { parseDockerfile, workspaceManifests } from '../dockerfile-rules.ts'
import { NOTICE_DIR, noticeDockerfileProblems } from '../image-notices.ts'
import { dockerfileProblems, inspectProblems, ROOT, type InspectedImage } from '../image-rules.ts'

const FILE = 'infra/Dockerfile.relay'
const text = readFileSync(join(ROOT, FILE), 'utf8')
const guide = readFileSync(join(ROOT, 'docs/specs/connect-relay.md'), 'utf8')
const steps = parseDockerfile(text)
// as backup-image.test.ts: a job of cloud-ci.yml builds one image and names it
const ONLY = process.env.NEXGILE_IMAGE_ONLY
const ENABLED = process.env.NEXGILE_IMAGE_TESTS === '1' && (!ONLY || ONLY === 'relay')
const IMAGE = process.env.NEXGILE_IMAGE_RELAY || 'nexgile/relay:dev'

describe(FILE, () => {
  test('manifests, digests, non-root numeric USER, HEALTHCHECK, OCI labels (the rules of every image)', () => {
    expect(dockerfileProblems(text, workspaceManifests(ROOT))).toEqual([])
  })

  test("the notices: the collector's stage, /usr/share/doc/nexgile, the Debian packages last, the four OCI labels", () => {
    expect(noticeDockerfileProblems(text, 'apps/relay')).toEqual([])
  })

  test('the same Bun as the other images, one file and no node_modules, no port and no volume of its own', () => {
    const bun = (file: string) => [...readFileSync(join(ROOT, file), 'utf8').matchAll(/oven\/bun:[\w.-]+@sha256:[0-9a-f]{64}/g)].map((m) => m[0])
    expect(new Set([...bun(FILE), ...bun('infra/Dockerfile.api')]).size).toBe(1)
    const last = steps.filter((s) => s.stage === steps.findLast((i) => i.keyword === 'FROM')!.stage)
    expect(last.filter((s) => s.keyword === 'COPY').map((s) => s.args)).toEqual(['--from=build /out/relay.js /app/relay.js', `--from=notices /licenses/ ${NOTICE_DIR}/`])
    expect(steps.filter((s) => ['EXPOSE', 'VOLUME', 'ADD'].includes(s.keyword))).toEqual([])
  })

  test("the guide's command, user and folders are the image's", () => {
    const user = steps.findLast((s) => s.keyword === 'USER')!.args.split(':')[0]!
    expect(guide).toContain(`It runs as the user ${user}`)
    const env = Object.fromEntries(steps.filter((s) => s.keyword === 'ENV').flatMap((s) => [...s.args.matchAll(/(\w+)=(\S+)/g)].map((m) => [m[1], m[2]])))
    expect(env).toEqual({ NEXGILE_RELAY_CONFIG: '/etc/nexgile-relay/relay.json', NEXGILE_RELAY_STATE: '/var/lib/nexgile-relay' })
    for (const mounted of ['-v /etc/nexgile-relay:/etc/nexgile-relay:ro', '-v nexgile-relay:/var/lib/nexgile-relay', 'docker exec nexgile-relay nexgile-relay check']) expect(guide).toContain(mounted)
    // a named volume takes its owner from the folder in the image
    expect(text).toContain(`install -d -m 700 -o ${user} -g ${user} /var/lib/nexgile-relay`)
  })
})

describe.skipIf(!ENABLED)(`the built image (NEXGILE_IMAGE_TESTS=1, ${IMAGE})`, () => {
  const docker = (...args: string[]) => spawnSync('docker', args, { encoding: 'utf8' })
  const volume = `nexgile-relay-test-${process.pid}`
  const folder = mkdtempSync(join(tmpdir(), 'relay-image-'))
  afterAll(() => {
    docker('rm', '-f', volume)
    docker('volume', 'rm', '-f', volume)
    rmSync(folder, { recursive: true, force: true })
  })

  test('not root, HEALTHCHECK, OCI labels, no open port', () => {
    const inspect = docker('image', 'inspect', IMAGE)
    expect(inspect.status).toBe(0)
    const image = (JSON.parse(inspect.stdout) as Array<InspectedImage & { Config: { ExposedPorts?: unknown } }>)[0]!
    expect(inspectProblems(image, process.env.NEXGILE_IMAGE_REVISION ? { expectedRevision: process.env.NEXGILE_IMAGE_REVISION } : {})).toEqual([])
    expect(image.Config.ExposedPorts).toBeUndefined()
  }, 60_000)

  test('says its version, and without a file which one is missing', () => {
    expect(docker('run', '--rm', IMAGE, 'nexgile-relay', 'version').stdout.trim()).toBe(relay.version)
    const none = docker('run', '--rm', IMAGE)
    expect(none.status).toBe(2)
    expect(none.stdout).toContain('/etc/nexgile-relay/relay.json')
    expect(docker('run', '--rm', IMAGE, 'grep', '-c', '^Package: ldapts$', `${NOTICE_DIR}/THIRD_PARTY_LICENSES.txt`).stdout.trim()).toBe('1')
  }, 60_000)

  test('takes over neither code nor settings from the folder that it is started in', () => {
    writeFileSync(join(folder, 'bunfig.toml'), 'preload = ["./other.ts"]\n')
    writeFileSync(join(folder, 'other.ts'), "console.log('the other code ran')\n")
    writeFileSync(join(folder, '.env'), 'NEXGILE_RELAY_CONFIG=/etc/other.json\n')
    chmodSync(folder, 0o755)
    const run = (...args: string[]) => docker('run', '--rm', '-v', `${folder}:/shared:ro`, '-w', '/shared', IMAGE, 'nexgile-relay', ...args)
    expect(run('version').stdout.trim()).toBe(relay.version)
    expect(run('check').stdout).not.toContain('other')
  }, 60_000)

  test("runs as the guide's command starts it: healthy with a file that is only read, its state in a volume, nothing that listens", async () => {
    writeFileSync(join(folder, 'relay.json'), JSON.stringify({ server: 'https://nexgile.example.test', hosts: [], sources: [] }))
    chmodSync(folder, 0o755)
    chmodSync(join(folder, 'relay.json'), 0o644)
    const run = docker('run', '-d', '--name', volume, '--read-only', '--tmpfs', '/tmp', '--cap-drop', 'ALL', '--network', 'none', '-v', `${folder}:/etc/nexgile-relay:ro`, '-v', `${volume}:/var/lib/nexgile-relay`, IMAGE)
    expect([run.status, run.stderr]).toEqual([0, ''])
    const deadline = Date.now() + 20_000
    while (docker('exec', volume, 'nexgile-relay', 'health').status !== 0 && Date.now() < deadline) await Bun.sleep(300)
    expect(docker('exec', volume, 'nexgile-relay', 'health').status).toBe(0)
    const check = docker('exec', volume, 'nexgile-relay', 'check')
    expect(check.stdout).toContain('This relay is not paired yet')
    // state 0A is a socket that listens, in either family
    expect(docker('exec', volume, 'sh', '-c', "cat /proc/net/tcp /proc/net/tcp6 2>/dev/null | awk '$4 == \"0A\"' | wc -l").stdout.trim()).toBe('0')
    const began = Date.now()
    expect(docker('stop', '-t', '10', volume).status).toBe(0)
    expect(Date.now() - began).toBeLessThan(9_000)
    expect(docker('logs', volume).stdout).toContain('relay.stopped')
  }, 90_000)
})

/**
 * infra/hosted/Dockerfile (RDY-6; docs/agents/hosted-runtime-operators.md): the machine of a hosted Runtime for real work. The platform starts it as it starts a runner, so it has the
 * user, the place and the command of the runner's image, and what infra/runner/security/fly-init.sh needs. Everything that its program imports is in it, and nothing of a trial.
 *
 *   bun test ./infra/tests/hosted-image.test.ts
 *   NEXGILE_IMAGE_TESTS=1 NEXGILE_IMAGE_HOSTED=<the built image> bun test ./infra/tests/hosted-image.test.ts
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { RUNNER_COMMAND, RUNNER_WORKDIR } from '../../apps/platform-api/src/modules/runners/providers/fly-machines-host.ts'
import { createRunnerCa, RunnerCaIssuer } from '../../apps/platform-api/src/modules/runners/providers/runner-ca.ts'
import { parseDockerfile, safetyProblems, type Instruction } from '../dockerfile-rules.ts'
import { ROOT } from '../image-rules.ts'
import { GATEWAY_COMMAND, GATEWAY_WORKDIR } from '../runner/security/docker-egress.ts'

const read = (file: string): string => readFileSync(join(ROOT, file), 'utf8')
const text = read('infra/hosted/Dockerfile')
const steps = parseDockerfile(text)
const runner = parseDockerfile(read('infra/Dockerfile.runner'))
const runtime = parseDockerfile(read('infra/Dockerfile.agent-runtime'))
const last = (list: Instruction[], keyword: string) => list.findLast((one) => one.keyword === keyword)?.args
/** One file, made before the build, with everything that it imports: the one that the trials have too. */
const GATEWAY = 'infra/hosted/dist/egress-gateway.ts'

/** The files and folders of the repository that a COPY takes from the build's context. */
const copied = (list: Instruction[]) => list.filter(({ keyword, args }) => keyword === 'COPY' && !args.startsWith('--')).flatMap(({ args }) => args.split(' ').slice(0, -1).map((one) => one.replace(/\/$/, '')))
const has = (places: string[], file: string) => places.some((one) => file === one || file.startsWith(`${one}/`))

/** Every file of the repository that a program needs, by its imports. */
function needs(entry: string, found = new Set<string>()): Set<string> {
  if (found.has(entry)) return found
  found.add(entry)
  if (!/\.tsx?$/.test(entry)) return found
  const { imports } = new Bun.Transpiler({ loader: entry.endsWith('x') ? 'tsx' : 'ts' }).scan(read(entry).replace(/^#!.*/, ''))
  for (const { path } of imports) if (path.startsWith('.')) needs(relative(ROOT, join(ROOT, dirname(entry), path)), found)
  return found
}

describe('infra/hosted/Dockerfile', () => {
  test('digests, a user that is not root, no secret and nothing that everybody may write', () => {
    expect(safetyProblems(steps)).toEqual([])
  })

  test("the user, the place and the command are the runner's: the platform names them itself where it starts a machine", () => {
    expect(last(steps, 'USER')).toBe(last(runner, 'USER')!)
    expect(last(steps, 'WORKDIR')).toBe(RUNNER_WORKDIR)
    expect(last(steps, 'WORKDIR')).toBe(GATEWAY_WORKDIR)
    expect(JSON.parse(last(steps, 'ENTRYPOINT')!)).toEqual([...RUNNER_COMMAND])
    expect(text).toContain(`echo "import '/app/infra/hosted/index.ts'" > ${RUNNER_COMMAND.at(-1)}`)
    expect(steps.find(({ args }) => args.startsWith(GATEWAY))?.args).toBe(`${GATEWAY} ${GATEWAY_COMMAND.at(-1)}`)
    // one gateway, bundled in one way
    expect(text).toContain(`bun build apps/cloud-runner/src/egress-gateway.ts --target=bun --outfile ${GATEWAY}`)
  })

  test('what the first process of a machine calls is in it', () => {
    const install = /apt-get install -y --no-install-recommends ([^;]+);/.exec(steps.find(({ keyword }) => keyword === 'RUN')!.args)![1]!.split(' ')
    for (const one of ['nftables', 'tini', 'ca-certificates']) expect(install).toContain(one)
  })

  test("PostgreSQL is where the program looks for it, and the same as in staging's own database", () => {
    const [, major] = /^postgres:(\d+)\./.exec(last(steps, 'FROM')!)!
    expect(read('apps/agent-runtime/src/hosted/machine.ts')).toContain(`'/usr/lib/postgresql/${major}/bin'`)
    expect(read('infra/fly/staging/db/Dockerfile')).toContain(last(steps, 'FROM')!)
  })

  test('every file that the program imports is in the image, the build gets nothing else, and nothing of the made-up systems of a trial is there', () => {
    const here = copied(steps)
    const files = [...needs('infra/hosted/index.ts')]
    expect(files.length).toBeGreaterThan(50)
    expect(files.filter((file) => !has(here, file) && !has(copied(runtime), file) && !file.endsWith('/package.json'))).toEqual([])
    expect(files.filter((file) => file.includes('trial-systems') || file.startsWith('infra/dev/') || file.endsWith('/trial/machine.ts'))).toEqual([])
    expect(text).not.toContain('trial-systems')
    const allowed = read('infra/hosted/Dockerfile.dockerignore').split('\n').filter((line) => line !== '' && !line.startsWith('#'))
    expect(allowed).toEqual(['*', ...here.map((place) => `!${place}`)])
    for (const place of here) expect({ place, there: place === GATEWAY || existsSync(join(ROOT, place)) }).toEqual({ place, there: true })
  })
})

// as relay-image.test.ts: a job that builds one image names it
const ONLY = process.env.NEXGILE_IMAGE_ONLY
const IMAGE = process.env.NEXGILE_IMAGE_HOSTED || 'nexgile/hosted-runtime:dev'
describe.skipIf(process.env.NEXGILE_IMAGE_TESTS !== '1' || (!!ONLY && ONLY !== 'hosted'))(`the built image (NEXGILE_IMAGE_TESTS=1, ${IMAGE})`, () => {
  const docker = (...args: string[]) => spawnSync('docker', args, { encoding: 'utf8' })
  const name = `nexgile-hosted-test-${process.pid}`
  const folder = mkdtempSync(join(tmpdir(), 'hosted-image-'))
  const door = 'd'.repeat(43)
  afterAll(() => {
    docker('rm', '-f', name)
    docker('volume', 'rm', '-f', name)
    rmSync(folder, { recursive: true, force: true })
  })

  test("what the platform's first process on Fly.io calls is in it, and the user that it names", () => {
    const { stdout } = docker('run', '--rm', '--network', 'none', '--entrypoint', 'sh', IMAGE, '-c', 'for p in nft setpriv mountpoint mount stat dd getent mktemp; do command -v $p >/dev/null || echo "$p is missing"; done; getent passwd 10001 | cut -d: -f1,3,4,6')
    expect(stdout).toBe('nexgile:10001:10001:/data/home\n')
  }, 60_000)

  test('it runs without a network, a right or a file system that it can change, begins its database when it is told what it is, and has it again after a crash; no key is on the volume', async () => {
    const ca = createRunnerCa({ commonName: 'test of the hosted image' })
    const [certFile, keyFile] = [join(folder, 'ca.crt'), join(folder, 'ca.key')]
    writeFileSync(certFile, ca.certPem)
    writeFileSync(keyFile, ca.keyPem)
    const { certPem, keyPem } = await new RunnerCaIssuer({ certFile, keyFile }).issue({ runnerInstanceId: Bun.randomUUIDv7(), dnsName: 'localhost', validHours: 1 }, { signal: AbortSignal.timeout(10_000) })
    const [seed, key] = [randomBytes(32).toString('base64url'), randomBytes(32).toString('base64')]
    const spec = {
      generation: 1, isPaused: false, address: `https://${'a'.repeat(20)}.eu.hosted.example.com`, seed, encryptionKeys: [{ id: 'k1', key }], bucket: null, signIn: null, studio: { address: 'https://studio.example.com', code: null, keys: [] },
      settings: 'areas:\n  service:\n    name: Service\n    timeZone: Europe/Berlin\n    roles: { administrator: { groups: [admins] } }\n', secrets: {},
    }
    for (const [file, content] of [['rpc.crt', certPem], ['rpc.key', keyPem], ['given', JSON.stringify({ door })], ['spec', JSON.stringify(spec)]] as const) writeFileSync(join(folder, file), content, { mode: 0o444 })
    chmodSync(folder, 0o755)
    const env = { NEXGILE_ENV: 'production', NEXGILE_RUNNER_CREDENTIAL_FILE: '/given/given', NEXGILE_RPC_TLS_CERT: '/given/rpc.crt', NEXGILE_RPC_TLS_KEY: '/given/rpc.key', NEXGILE_RPC_PORT: '9100', NEXGILE_HEALTH_PORT: '9101' }
    const start = () => {
      docker('rm', '-f', name)
      const run = docker('run', '-d', '--name', name, '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--pids-limit', '1024', '--memory', '2g', '--cpus', '1', '--tmpfs', '/tmp:size=64m,mode=1777',
        '-v', `${name}:/data`, '-v', `${folder}:/given:ro`, ...Object.entries(env).flatMap(([key, value]) => ['-e', `${key}=${value}`]), IMAGE)
      expect([run.status, run.stderr]).toEqual([0, ''])
    }
    const ask = (path: string, init = '', key = door) =>
      docker('exec', name, 'bun', '-e', `const r = await fetch('https://localhost:9100${path}', { ${init} headers: { 'x-nexgile-door': '${key}' }, tls: { rejectUnauthorized: false } }).catch(() => null); console.log(r?.status, r ? await r.text() : '')`).stdout.trim()
    const until = async (path: string, init: string, wanted: string): Promise<string> => {
      const began = Date.now()
      for (;;) {
        const said = ask(path, init)
        if (said.includes(wanted)) return said
        if (Date.now() - began > 60_000) throw new Error(`${said}\n${docker('logs', name).stdout.slice(-2_000)}`)
        await Bun.sleep(200)
      }
    }
    const tell = `method: 'PUT', body: await Bun.file('/given/spec').text(),`
    start()
    expect(await until('/.nexgile/state', '', '200')).toContain('"generation":0,"database":false,"answers":false')
    expect(ask('/.nexgile/state', '', 'x'.repeat(43))).toBe('403 Forbidden')
    expect(ask('/.nexgile/spec', tell)).toBe('200 {"generation":1,"problems":[]}')
    await until('/.nexgile/state', '', '"generation":1,"database":true,"answers":false')
    // nobody can sign in yet, so nobody comes in
    expect(ask('/')).toBe('503 Not ready')
    expect(docker('exec', name, 'sh', '-c', 'touch /app/x 2>&1; id -u').stdout).toContain('Read-only file system\n10001')
    docker('kill', '-s', 'KILL', name)
    start()
    await until('/.nexgile/spec', tell, '200')
    await until('/.nexgile/state', '', '"generation":1,"database":true')
    const found = docker('exec', name, 'sh', '-c', `grep -rlF -e '${seed}' -e '${key}' -e '${door}' /data; echo done`).stdout
    expect(found).toBe('done\n')
    expect(docker('stop', '-t', '30', name).status).toBe(0)
    expect(docker('inspect', name, '--format', '{{.State.ExitCode}}').stdout.trim()).toBe('0')
  }, 200_000)
})

/**
 * infra/trial/Dockerfile (HST-1; docs/agents/trial-runtime-operators.md): the machine of a trial. The platform starts it as it starts a runner, so it has the user,
 * the place and the command of the runner's image, and what infra/runner/security/fly-init.sh needs. Everything that its program imports is in it.
 *
 *   bun test ./infra/tests/trial-image.test.ts
 *   NEXGILE_IMAGE_TESTS=1 NEXGILE_IMAGE_TRIAL=<the built image> bun test ./infra/tests/trial-image.test.ts
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { RUNNER_COMMAND, RUNNER_WORKDIR } from '../../apps/platform-api/src/modules/runners/providers/fly-machines-host.ts'
import { createRunnerCa, RunnerCaIssuer } from '../../apps/platform-api/src/modules/runners/providers/runner-ca.ts'
import { TRIAL_BASE, TRIAL_SYSTEMS } from '../../packages/agent-spec/src/trial/index.ts'
import { parseDockerfile, safetyProblems, type Instruction } from '../dockerfile-rules.ts'
import { ROOT } from '../image-rules.ts'
import { GATEWAY_COMMAND, GATEWAY_WORKDIR } from '../runner/security/docker-egress.ts'

const read = (file: string): string => readFileSync(join(ROOT, file), 'utf8')
const text = read('infra/trial/Dockerfile')
const steps = parseDockerfile(text)
const runner = parseDockerfile(read('infra/Dockerfile.runner'))
const runtime = parseDockerfile(read('infra/Dockerfile.agent-runtime'))
const last = (list: Instruction[], keyword: string) => list.findLast((one) => one.keyword === keyword)?.args

/** One file each, made before the build, with everything that they import. */
const GATEWAY = 'infra/trial/dist/egress-gateway.ts'
const SYSTEMS = 'infra/trial/dist/systems.ts'
/** What they are asked for. A knowledge base the trial makes itself, from the documents of the release. */
const MADE_UP = TRIAL_SYSTEMS.filter((one) => one !== TRIAL_BASE)
const BUNDLES = [GATEWAY, SYSTEMS]
/** Which command of the Dockerfile's first lines makes it, and what it makes. */
function bundle(file: string, folder: string): string {
  const command = [...text.matchAll(/^#\s+(bun build .+)$/gm)].map(([, one]) => one!).find((one) => one.endsWith(` --outfile ${file}`))!
  const out = join(folder, file.split('/').at(-1)!)
  const made = Bun.spawnSync(command.replace(file, out).split(' '), { cwd: ROOT, stderr: 'pipe' })
  expect([made.exitCode, made.exitCode === 0 ? '' : made.stderr.toString()]).toEqual([0, ''])
  return out
}

/** The files and folders of the repository that a COPY takes from the build's context. */
const copied = (list: Instruction[]) => list.filter(({ keyword, args }) => keyword === 'COPY' && !args.startsWith('--')).flatMap(({ args }) => args.split(' ').slice(0, -1).map((one) => one.replace(/\/$/, '')))
const has = (places: string[], file: string) => places.some((one) => file === one || file.startsWith(`${one}/`))

/** Every file of the repository that a program needs, by its imports. What is a bundle in the image needs nothing. */
function needs(entry: string, found = new Set<string>()): Set<string> {
  if (found.has(entry)) return found
  found.add(entry)
  if (!/\.tsx?$/.test(entry) || entry === 'infra/dev/trial-systems.ts') return found
  const { imports } = new Bun.Transpiler({ loader: entry.endsWith('x') ? 'tsx' : 'ts' }).scan(read(entry).replace(/^#!.*/, ''))
  for (const { path } of imports) if (path.startsWith('.')) needs(relative(ROOT, join(ROOT, dirname(entry), path)), found)
  return found
}

describe('infra/trial/Dockerfile', () => {
  test('digests, a user that is not root, no secret and nothing that everybody may write', () => {
    expect(safetyProblems(steps)).toEqual([])
  })

  test("the user, the place and the command are the runner's: the platform names them itself where it starts a machine", () => {
    expect(last(steps, 'USER')).toBe(last(runner, 'USER')!)
    expect(last(steps, 'WORKDIR')).toBe(RUNNER_WORKDIR)
    expect(JSON.parse(last(steps, 'ENTRYPOINT')!)).toEqual([...RUNNER_COMMAND])
    expect(text).toContain(`echo "import '/app/infra/trial/index.ts'" > ${RUNNER_COMMAND.at(-1)}`)
  })

  test('what the first process of a machine calls is in it', () => {
    const install = /apt-get install -y --no-install-recommends ([^;]+);/.exec(steps.find(({ keyword }) => keyword === 'RUN')!.args)![1]!.split(' ')
    for (const one of ['nftables', 'tini', 'ca-certificates']) expect(install).toContain(one)
  })

  test("PostgreSQL is where the program looks for it, and the same as in staging's own database", () => {
    const [, major] = /^postgres:(\d+)\./.exec(last(steps, 'FROM')!)!
    expect(read('apps/agent-runtime/src/trial/machine.ts')).toContain(`'/usr/lib/postgresql/${major}/bin'`)
    expect(read('infra/fly/staging/db/Dockerfile')).toContain(last(steps, 'FROM')!)
  })

  test('every file that the program imports is in the image: its own, or in the image of the Runtime', () => {
    const here = copied(steps)
    const files = [...needs('infra/trial/index.ts')].filter((file) => file !== 'infra/dev/trial-systems.ts')
    expect(files.length).toBeGreaterThan(50)
    expect(steps.find(({ args }) => args.startsWith(SYSTEMS))?.args).toBe(`${SYSTEMS} /app/infra/dev/trial-systems.ts`)
    expect(files.filter((file) => !has(here, file) && !has(copied(runtime), file) && !file.endsWith('/package.json'))).toEqual([])
    // and the build gets each of them, and nothing else of the repository
    const allowed = read('infra/trial/Dockerfile.dockerignore').split('\n').filter((line) => line !== '' && !line.startsWith('#'))
    expect(allowed[0]).toBe('*')
    expect(allowed.slice(1).every((line) => line.startsWith('!'))).toBe(true)
    const globs = allowed.slice(1).map((line) => new Bun.Glob(line.slice(1)))
    for (const file of files.filter((one) => has(here, one))) expect({ file, sent: globs.some((glob) => glob.match(file)) }).toEqual({ file, sent: true })
    for (const file of ['infra/.env.local', 'infra/dev/staging-db.env', 'infra/dev/fly-workspaces.env']) expect(globs.some((glob) => glob.match(file))).toBe(false)
    for (const place of here) expect({ place, there: BUNDLES.includes(place) || existsSync(join(ROOT, place)) }).toEqual({ place, there: true })
  })

  test('the gateway of a machine is in it too: one file, where the platform starts it, and it lets nothing out but what it was told', async () => {
    expect(steps.find(({ args }) => args.startsWith(GATEWAY))?.args).toBe(`${GATEWAY} ${GATEWAY_COMMAND.at(-1)}`)
    expect(last(steps, 'WORKDIR')).toBe(GATEWAY_WORKDIR)
    const folder = mkdtempSync(join(tmpdir(), 'trial-gateway-'))
    try {
      const file = bundle(GATEWAY, folder)
      // a folder with nothing beside it: whatever it still needed would be missing
      const free = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
      const { port } = free
      free.stop(true)
      const gateway = Bun.spawn(['bun', 'run', '--no-install', file], {
        cwd: folder, stdout: 'ignore', stderr: 'pipe',
        env: { PATH: process.env.PATH ?? '', NEXGILE_ENV: 'test', NEXGILE_EGRESS_HOST: '127.0.0.1', NEXGILE_EGRESS_PORT: String(port), NEXGILE_EGRESS_WORKSPACE_ID: 'w1', NEXGILE_EGRESS_ALLOWED_DOMAINS: 'studio.invalid', NEXGILE_EGRESS_ONLY_LISTED: '1' },
      })
      try {
        // written by hand: `fetch` goes around a proxy for the hosts that NO_PROXY of this computer names
        const ask = (host: string) =>
          new Promise<number>((resolve, reject) => {
            const asked = request({ host: '127.0.0.1', port, method: 'CONNECT', path: `${host}:443`, headers: { host: `${host}:443` } })
            asked.once('connect', ({ statusCode }, socket) => (socket.destroy(), resolve(statusCode!)))
            asked.once('response', (answer) => (answer.resume(), resolve(answer.statusCode!)))
            asked.once('error', reject)
            asked.end()
          })
        for (let i = 0; i < 100 && !(await ask('api.anthropic.com').catch(() => 0)); i++) await Bun.sleep(50)
        for (const host of ['api.anthropic.com', 'github.com', 'registry.npmjs.org', '169.254.169.254']) expect({ host, status: await ask(host) }).toEqual({ host, status: 403 })
        // this one it would let through, but nobody has that name
        expect(await ask('studio.invalid')).toBe(502)
      } finally {
        gateway.kill()
        await gateway.exited
      }
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  }, 20_000)

  test('so are the made-up systems: with nothing beside them each one answers, and begins anew where it is asked for again', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'trial-systems-'))
    try {
      bundle(SYSTEMS, folder)
      writeFileSync(join(folder, 'try.ts'), `
        import { startSystems } from './systems.ts'
        const systems = await startSystems()
        const wanted = ${JSON.stringify(MADE_UP)}.map((system) => ({ name: system, system, begins: null }))
        const urlsOf = (made) => made.map(({ connection: { settings } }) => settings.url ?? settings.made_up)
        const [first, second] = [urlsOf(await systems.connect(wanted)), urlsOf(await systems.connect(wanted))]
        // whatever it says about a page that nobody knows: somebody is there
        const there = await Promise.all(second.map((url) => fetch(url).then(({ status }) => status < 500 && status > 0)))
        await systems.stop()
        console.log(JSON.stringify({ there, anew: first.every((url, i) => url !== second[i]), here: second.every((url) => new URL(url).hostname === '127.0.0.1') }))`)
      const tried = Bun.spawnSync(['bun', 'run', '--no-install', join(folder, 'try.ts')], { cwd: folder, stderr: 'pipe', env: { PATH: process.env.PATH ?? '', NO_PROXY: '127.0.0.1,localhost' } })
      expect([tried.exitCode, tried.stderr.toString().slice(0, 1_000)]).toEqual([0, ''])
      expect(JSON.parse(tried.stdout.toString())).toEqual({ there: MADE_UP.map(() => true), anew: true, here: true })
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  }, 20_000)
})

// as relay-image.test.ts: a job that builds one image names it
const ONLY = process.env.NEXGILE_IMAGE_ONLY
const IMAGE = process.env.NEXGILE_IMAGE_TRIAL || 'nexgile/trial-runtime:dev'
describe.skipIf(process.env.NEXGILE_IMAGE_TESTS !== '1' || (!!ONLY && ONLY !== 'trial'))(`the built image (NEXGILE_IMAGE_TESTS=1, ${IMAGE})`, () => {
  const docker = (...args: string[]) => spawnSync('docker', args, { encoding: 'utf8' })
  const name = `nexgile-trial-test-${process.pid}`
  const folder = mkdtempSync(join(tmpdir(), 'trial-image-'))
  const door = 'd'.repeat(40)
  afterAll(() => {
    docker('rm', '-f', name)
    docker('volume', 'rm', '-f', name)
    rmSync(folder, { recursive: true, force: true })
  })

  test("what the platform's first process on Fly.io calls is in it, and the user that it names", () => {
    const { stdout } = docker('run', '--rm', '--network', 'none', '--entrypoint', 'sh', IMAGE, '-c', 'for p in nft setpriv mountpoint mount stat dd getent mktemp; do command -v $p >/dev/null || echo "$p is missing"; done; getent passwd 10001 | cut -d: -f1,3,4,6')
    expect(stdout).toBe('nexgile:10001:10001:/data/home\n')
  }, 60_000)

  test('it runs without a network, a right or a file system that it can change, is ready in a minute, and has what was in it after a stop and after a crash', async () => {
    // its certificate comes from where a runner's does
    const ca = createRunnerCa({ commonName: 'test of the trial image' })
    const [certFile, keyFile] = [join(folder, 'ca.crt'), join(folder, 'ca.key')]
    writeFileSync(certFile, ca.certPem)
    writeFileSync(keyFile, ca.keyPem)
    const { certPem, keyPem } = await new RunnerCaIssuer({ certFile, keyFile }).issue({ runnerInstanceId: Bun.randomUUIDv7(), dnsName: 'localhost', validHours: 1 }, { signal: AbortSignal.timeout(10_000) })
    for (const [file, content] of [['rpc.crt', certPem], ['rpc.key', keyPem], ['given', JSON.stringify({ door, models: 'm'.repeat(40), code: null })]] as const) writeFileSync(join(folder, file), content, { mode: 0o444 })
    chmodSync(folder, 0o755)
    const env = {
      NEXGILE_ENV: 'production', NEXGILE_RUNNER_CREDENTIAL_FILE: '/given/given', NEXGILE_RPC_TLS_CERT: '/given/rpc.crt', NEXGILE_RPC_TLS_KEY: '/given/rpc.key', NEXGILE_RPC_PORT: '9100', NEXGILE_HEALTH_PORT: '9101',
      NEXGILE_TRIAL_ADDRESS: `https://${'a'.repeat(20)}.trials.example.com`, NEXGILE_TRIAL_STUDIO: 'https://studio.example.com', NEXGILE_TRIAL_MODELS: 'main=claude-sonnet-5-6:2:10',
    }
    const start = () => {
      docker('rm', '-f', name)
      const run = docker('run', '-d', '--name', name, '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--pids-limit', '1024', '--memory', '2g', '--cpus', '1', '--tmpfs', '/tmp:size=64m,mode=1777',
        '-v', `${name}:/data`, '-v', `${folder}:/given:ro`, ...Object.entries(env).flatMap(([key, value]) => ['-e', `${key}=${value}`]), IMAGE)
      expect([run.status, run.stderr]).toEqual([0, ''])
    }
    const ask = (path: string, key = door) =>
      docker('exec', name, 'bun', '-e', `const r = await fetch('https://localhost:9100${path}', { headers: { 'x-nexgile-door': '${key}' }, tls: { rejectUnauthorized: false } }).catch(() => null); console.log(r?.status, r ? await r.text() : '')`).stdout.trim()
    const ready = async (): Promise<number> => {
      const began = Date.now()
      while (!ask('/.nexgile/state').includes('"answers":true')) {
        if (Date.now() - began > 60_000) throw new Error(docker('logs', name).stderr.slice(-2_000))
        await Bun.sleep(200)
      }
      return Date.now() - began
    }
    start()
    const first = await ready()
    expect(ask('/')).toStartWith('200 <!DOCTYPE html>')
    expect(ask('/', 'x'.repeat(40))).toBe('403 Forbidden')
    expect(docker('exec', name, 'sh', '-c', 'touch /app/x 2>&1; id -u').stdout).toContain('Read-only file system\n10001')
    const keys = docker('exec', name, 'cat', '/data/trial/keys.json').stdout
    expect(docker('stop', '-t', '30', name).status).toBe(0)
    expect(docker('inspect', name, '--format', '{{.State.ExitCode}}').stdout.trim()).toBe('0')
    start()
    const awake = await ready()
    docker('kill', '-s', 'KILL', name)
    start()
    await ready()
    expect(docker('exec', name, 'cat', '/data/trial/keys.json').stdout).toBe(keys)
    console.log(`the image of a trial: ready after ${first} ms, awake again after ${awake} ms`)
  }, 200_000)
})

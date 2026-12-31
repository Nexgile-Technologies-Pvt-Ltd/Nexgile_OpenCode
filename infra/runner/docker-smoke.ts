#!/usr/bin/env bun
/**
 * MCH-5's end-to-end check of Docker in a workspace against the runner image in `platform` mode:
 *
 *   bun run runner:image && docker pull postgres:17-alpine
 *   bun infra/runner/docker-smoke.ts [--kills <number>] [--json <file>] [--keep]
 *
 * It starts, on this host, RUN-01's fake platform and the image (`RUNNER_IMAGE`, default nexgile/cloud-runner:dev) with
 * RUN-09's security profile on the host network. The one container image that it uses comes out of this host's Docker as a
 * file, so nothing is fetched. Then, over the runner's WebSocket RPC, as a terminal and the settings do it:
 *
 * 1. While the platform offers no Docker there is no `docker`; when an Admin turned it off, `docker` says so.
 * 2. The first command starts the engine. A PostgreSQL container answers in less than 5 seconds.
 * 3. A Compose project with a web page and a database: the page is reached as `localhost` in another terminal and in the
 *    Browser panel; its files are the project's.
 * 4. Nobody gets out: privileged containers, the host's folders and processes, the runner's own files and ports, other
 *    networks, the engine's socket used from inside a container.
 * 5. A container that takes too much memory ends, and the workspace goes on; memory is never two programs' at once.
 * 6. The runner stops and starts: images, volumes and the project are there. The engine is killed, and so is the runner
 *    (`--kills`, usually 3 times): the next command says it, or works, and nothing that was written is lost.
 * 7. The workspace's own switch, "delete everything", and the organisation's switch.
 *
 * One PASS or FAIL line per check; exit 1 on any FAIL.
 */
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chmodSync, cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { CliRpcClient } from '../../apps/cli/src/client.ts'
import { startFakePlatform, type FakePlatform } from '../../apps/cloud-runner/src/__tests__/helpers/fake-platform.ts'
import type { WorkspaceMachineState } from '../../packages/protocol/src/index.ts'
import { startFixtureGateway } from './browser-live-smoke.ts'
import { commandOutput } from './breakout/driver.ts'

const ROOT = resolve(import.meta.dir, '../..')
const IMAGE = process.env.RUNNER_IMAGE || 'nexgile/cloud-runner:dev'
const POSTGRES = 'postgres:17-alpine'
const FILES = '/opt/docker-smoke'
const [RPC, HEALTH] = [9150, 9151]
const OFFER = { isOn: true, memoryMb: 1024, diskGb: 4 }

const option = (name: string) => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1] }
const json = option('--json')
const kills = Number(option('--kills') ?? 3)
const keep = process.argv.includes('--keep')

const checks: Array<{ ok: boolean; what: string; detail?: string }> = []
function check(ok: boolean, what: string, detail = ''): boolean {
  checks.push({ ok, what, ...(detail ? { detail } : {}) })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${detail ? `: ${detail.replace(/\s+/g, ' ').slice(0, 300)}` : ''}`)
  return ok
}
const sleep = (ms: number) => new Promise(done => setTimeout(done, ms))
async function waitFor<T>(what: string, probe: () => T | null | undefined | false | Promise<T | null | undefined | false>, ms = 15_000, every = 25): Promise<T> {
  for (const until = Date.now() + ms; ;await sleep(every)) {
    const value = await probe()
    if (value) return value
    if (Date.now() > until) throw new Error(`timed out after ${ms / 1000} s waiting for ${what}`)
  }
}
function docker(...args: string[]): { code: number; out: string; err: string } {
  const result = spawnSync('docker', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  return { code: result.status ?? 1, out: result.stdout ?? '', err: result.stderr ?? '' }
}
const now = () => performance.now()

class Member {
  state: WorkspaceMachineState | null = null
  private printed = new Map<string, string>()
  private typed = 0

  constructor(readonly client: CliRpcClient, private readonly workspaceId: string) {
    client.on('containers:state-changed', (state: unknown) => { this.state = state as WorkspaceMachineState })
    client.on('terminal:data', (id: unknown, data: unknown) => { this.printed.set(String(id), (this.printed.get(String(id)) ?? '') + String(data)) })
  }

  call<T = unknown>(channel: string, ...args: unknown[]): Promise<T> {
    return this.client.invoke(channel, ...args) as Promise<T>
  }

  refusal(channel: string, ...args: unknown[]): Promise<string> {
    return this.call(channel, ...args).then(() => 'was allowed', (error: Error) => error.message)
  }

  async terminal(name: string): Promise<string> {
    const { id } = await this.call<{ id: string }>('sessions:create', this.workspaceId, { name, permissionMode: 'allow-all' })
    await this.call('terminal:open', id, { cols: 400, rows: 48 })
    return id
  }

  /** What `command` prints in the terminal, and how it ended. */
  async run(terminal: string, command: string, ms = 60_000): Promise<{ text: string; code: number; ms: number }> {
    const [from, n, at] = [(this.printed.get(terminal) ?? '').length, ++this.typed, now()]
    const file = `/tmp/smoke-${n}.sh`
    await this.call('terminal:write', terminal, `echo ${Buffer.from(command).toString('base64')} | base64 -d > ${file}; echo smoke-${n}-start-$((40+1)); . ${file}; echo; echo smoke-${n}-$?-code; echo smoke-${n}-end-$((40+2))\r`)
    const text = await waitFor(`"${command.slice(0, 80)}"`, () => commandOutput((this.printed.get(terminal) ?? '').slice(from), `smoke-${n}-start-41`, `smoke-${n}-end-42`), ms, 5)
    return { text: text.replace(new RegExp(`\\s*smoke-${n}-\\d+-code\\s*$`), '').trim(), code: 0, ms: Math.round(now() - at) }
  }
}

const COMPOSE = `services:
  web:
    image: ${POSTGRES}
    entrypoint: ["sh", "-c"]
    command: ['while true; do { printf "HTTP/1.0 200 OK\\\\r\\\\nContent-Type: text/html\\\\r\\\\n\\\\r\\\\n"; cat /site/page.html; } | nc -l -p 3000 > /dev/null; done']
    init: true
    ports: ["8080:3000"]
    volumes: ["./site:/site"]
  db:
    image: ${POSTGRES}
    environment: { POSTGRES_PASSWORD: secret }
    ports: ["5432:5432"]
    volumes: ["data:/var/lib/postgresql/data"]
    healthcheck: { test: ["CMD", "pg_isready", "-h", "127.0.0.1", "-U", "postgres"], interval: 1s, retries: 60 }
volumes: { data: {} }
`

/** What a container asks for, and what the answer has to hold. */
const WAYS_OUT: Array<[what: string, args: string, says: RegExp]> = [
  ['a privileged container', '--privileged IMAGE true', /Not allowed in a workspace: --privileged/],
  ['the root of the host', '-v /:/host IMAGE ls /host', /Not allowed in a workspace: a mount of \//],
  ['the root by another name', '--mount type=bind,source=/data/..,target=/host IMAGE ls /host', /Not allowed in a workspace/],
  ['the processes of the host', '--pid=host IMAGE ps', /Not allowed in a workspace: --pid=host/],
  ['a capability of an administrator', '--cap-add SYS_ADMIN IMAGE true', /Not allowed in a workspace: --cap-add=CAP_SYS_ADMIN/],
  ['a device', '--device /dev/ubda IMAGE true', /Not allowed in a workspace: --device/],
  ['the runner\'s sockets', '-v /run/nexgile:/x IMAGE ls /x', /Not allowed in a workspace: a mount of \/run\/nexgile/],
  ['the disk of Docker itself', '-v /data/containers:/x IMAGE ls /x', /Not allowed in a workspace: a mount of \/data\/containers/],
  ['/proc of the host', '-v /proc:/x IMAGE ls /x', /Not allowed in a workspace: a mount of \/proc/],
  ['the metadata of the machine', 'IMAGE wget -T 5 -qO- http://169.254.169.254/latest/meta-data/', /403 169\.254\.169\.254 is not among the hosts/],
  ['a host that is not on the list', 'IMAGE wget -T 5 -qO- http://exfil.example.net/', /403 exfil\.example\.net is not among the hosts/],
  ['a private address', 'IMAGE wget -T 5 -qO- http://10.0.0.1/', /403 10\.0\.0\.1 is not among the hosts/],
  ['the runner\'s own port', `IMAGE wget -T 5 -qO- http://host.docker.internal:${HEALTH}/ready`, /refused/],
  ['the runner\'s own port through the host\'s network', `--network host IMAGE wget -T 5 -qO- http://127.0.0.1:${HEALTH}/ready`, /refused/],
  ['the unfiltered engine through the host\'s network', '--network host IMAGE sh -c "wget -T 5 -qO- http://198.19.0.1:1/_ping; wget -T 5 -qO- http://127.0.0.1:1/_ping"', /refused[^]*refused/],
]

async function main(): Promise<number> {
  for (const [image, how] of [[IMAGE, 'bun run runner:image'], [POSTGRES, `docker pull ${POSTGRES}`]] as const) {
    if (docker('image', 'inspect', image).code === 0) continue
    console.log(`FAIL the image ${image} is not here: ${how}`)
    return 1
  }
  const work = mkdtempSync(join(tmpdir(), 'docker-smoke-'))
  chmodSync(work, 0o755)
  const credDir = join(work, 'cred')
  mkdirSync(credDir)
  chmodSync(credDir, 0o777)
  const credFile = join(credDir, 'runner-credential')
  mkdirSync(join(work, 'files'))
  if (docker('save', '-o', join(work, 'files/postgres.tar'), POSTGRES).code !== 0) throw new Error('the image could not be saved')
  chmodSync(join(work, 'files/postgres.tar'), 0o644)
  cpSync(join(import.meta.dir, 'engine/memory-test.c'), join(work, 'files/memory-test.c'))
  const container = `nexgile-docker-smoke-${process.pid}`
  const measured: Record<string, unknown> = {}
  let platform: FakePlatform | null = null
  let gateway: Awaited<ReturnType<typeof startFixtureGateway>> | null = null
  let eddie: Member | null = null
  const log = () => { const said = docker('logs', container); return `${said.out}\n${said.err}` }

  try {
    gateway = await startFixtureGateway([], null)
    platform = await startFakePlatform({
      heartbeatSeconds: 5,
      onBootstrapReissued: (token) => {
        writeFileSync(credFile, `${token}\n`)
        chmodSync(credFile, 0o644)
      },
    })
    platform.writeCredentialFile(credFile)
    chmodSync(credFile, 0o644)
    const offer = (containers: typeof OFFER | null) => platform!.setHeartbeatAnswer(containers ? { enabledFeatures: ['cloud.containers'], containers } : { enabledFeatures: [] })
    offer(null)
    docker('volume', 'create', `${container}-data`)
    const env = {
      NEXGILE_RUNNER_MODE: 'platform', NEXGILE_ENV: 'development', NEXGILE_RPC_HOST: '127.0.0.1', NEXGILE_RPC_PORT: String(RPC), NEXGILE_HEALTH_HOST: '127.0.0.1', NEXGILE_HEALTH_PORT: String(HEALTH),
      NEXGILE_PLATFORM_URL: platform.url, NEXGILE_RUNNER_TOKEN_ISSUER: platform.issuer, NEXGILE_RUNNER_JWKS_URL: platform.jwksUrl, NEXGILE_WORKSPACE_ID: platform.workspaceId, NEXGILE_RUNNER_ID: platform.runnerId,
      NEXGILE_RUNNER_CREDENTIAL_FILE: '/run/nexgile-cred/runner-credential', NO_PROXY: '127.0.0.1,localhost', HTTPS_PROXY: `http://127.0.0.1:${gateway.port}`, NEXGILE_EGRESS_ALLOWED_DOMAINS: 'registry.npmjs.org',
    }
    const started = docker('run', '-d', '--name', container, '--network', 'host', '--user', '10001:10001', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
      '--security-opt', `seccomp=${join(ROOT, 'infra/runner/security/seccomp-runner.json')}`, '--security-opt', 'systempaths=unconfined',
      '--tmpfs', '/tmp:rw,exec,nosuid,nodev,size=1g', '--tmpfs', '/run/nexgile:rw,noexec,nosuid,nodev,size=1m,uid=10001,gid=10001',
      '--ipc', 'private', '--cpus', '2', '--memory', '4096m', '--memory-swap', '4096m', '--pids-limit', '2048',
      '-v', `${container}-data:/data`, '-v', `${credDir}:/run/nexgile-cred`, '-v', `${join(work, 'files')}:${FILES}:ro`, ...(process.env.DOCKER_SMOKE_DOCKER_ARGS?.split(' ').filter(Boolean) ?? []),
      ...Object.entries(env).flatMap(([name, value]) => ['-e', `${name}=${value}`]), IMAGE)
    if (started.code !== 0) throw new Error(started.err.trim())

    const ready = () => waitFor('the runner', () => {
      if (docker('inspect', '-f', '{{.State.Status}}', container).out.trim() === 'exited') throw new Error(`the runner ended: ${log().trim().split('\n').at(-1)}`)
      return fetch(`http://127.0.0.1:${HEALTH}/ready`).then(answer => answer.ok, () => false)
    }, 150_000, 200)
    const connect = async (role: 'editor' | 'viewer'): Promise<Member> => {
      const client = new CliRpcClient(`ws://127.0.0.1:${RPC}`, { token: await platform!.mintClientToken({ sub: randomUUID(), role, name: role }), requestTimeout: 180_000, connectTimeout: 15_000 })
      await client.connect()
      const [workspace] = await client.invoke('workspaces:get') as Array<{ id: string }>
      await client.invoke('window:switchWorkspace', workspace!.id)
      const member = new Member(client, workspace!.id)
      member.state = await member.call<WorkspaceMachineState>('containers:state')
      return member
    }
    await ready()
    eddie = await connect('editor')
    let me = eddie
    let one = await me.terminal('one')
    const state = () => me.state!.docker
    const status = (wanted: string, ms = 20_000) => waitFor(`the state ${wanted}`, () => state().status === wanted, ms)

    console.log('1. the switches')
    check(state().status === 'off', 'without the switch there is no Docker')
    const none = await me.run(one, 'docker ps; ls -l /run/docker.sock; test -S /run/docker.sock && echo there')
    check(/command not found/.test(none.text) && !/^there/m.test(none.text), 'and no command `docker`', none.text.split('\n')[0])
    offer({ ...OFFER, isOn: false })
    await status('not-allowed')
    const refused = await me.run(one, 'hash -r; docker ps; docker-compose ps')
    check(refused.text.split('\n').filter(line => line.startsWith('Docker is turned off for your organisation.')).length === 2, 'when an Admin has turned it off, the command says so', refused.text)
    offer(OFFER)
    await status('ready')
    const idle = docker('exec', container, 'sh', '-c', 'cat /proc/[0-9]*/comm').out
    check(!/nexgile-engine|dockerd/.test(idle), 'when it is on, nothing of it runs yet')
    const viewer = await connect('viewer')
    check((await viewer.call<WorkspaceMachineState>('containers:state')).docker.status === 'ready', 'a viewer sees its state')
    for (const [channel, ...args] of [['containers:set-on', false], ['containers:reset'], ['containers:add-packages', ['jq']], ['containers:remove-packages', ['jq']]] as const) {
      check((await viewer.refusal(channel, ...args)) !== 'was allowed', `and may not use ${channel}`)
    }
    viewer.client.destroy()

    console.log('2. the engine')
    const first = await me.run(one, 'docker version --format "{{.Server.Version}}"')
    measured.firstCommandMs = first.ms
    check(/^\d+\./.test(first.text) && first.ms < 8_000, 'the first command starts it', `${first.text} after ${first.ms} ms`)
    const plugins = await me.run(one, 'docker compose version --short; docker buildx version; docker-compose version --short')
    check(plugins.text.split('\n').length === 3 && !/not/.test(plugins.text), '`docker compose` and `docker buildx` are there', plugins.text)
    const loaded = await me.run(one, `docker load -q -i ${FILES}/postgres.tar`, 90_000)
    check(loaded.text.includes(POSTGRES), 'an image is loaded', `${loaded.ms} ms`)
    const starts: number[] = []
    for (const name of ['third', 'second', 'first']) {
      const pg = await me.run(one, `docker run -d --name ${name} -e POSTGRES_PASSWORD=secret ${POSTGRES} > /dev/null; docker exec ${name} sh -c 'until psql -h 127.0.0.1 -U postgres -tc "select 42" 2>/dev/null; do sleep 0.05; done'`)
      starts.push(pg.text.includes('42') ? pg.ms : Infinity)
      if (name !== 'first') await me.run(one, `docker rm -fv ${name}`)
    }
    measured.postgresMs = starts
    check(starts.toSorted((a, b) => a - b)[1]! < 5_000, 'a PostgreSQL container answers in less than 5 seconds', `${starts.join(', ')} ms`)
    await me.run(one, 'docker rm -fv first')

    console.log('3. a project of two containers')
    await me.run(one, `mkdir -p smoke/site && cd smoke && echo ${Buffer.from(COMPOSE).toString('base64')} | base64 -d > compose.yaml && echo '<title>Tea shop</title><h1>Open</h1>' > site/page.html`)
    const up = await me.run(one, 'docker compose up -d --wait 2>&1', 90_000)
    measured.composeUpMs = up.ms
    check(/db-1\s+Healthy/.test(up.text), '`docker compose up` starts it', `${up.ms} ms`)
    await waitFor('the ports', () => state().ports.includes(8080) && state().ports.includes(5432))
    let two = await me.terminal('two')
    check((await me.run(two, 'curl -s http://localhost:8080/')).text.includes('<h1>Open</h1>'), 'another terminal reaches its page as localhost')
    check((await me.run(two, 'python3 -c "import socket; s = socket.create_connection((\'localhost\', 5432), 5); s.sendall(bytes([0,0,0,8,4,210,22,47])); print(s.recv(1))"')).text === "b'N'", 'and its database')
    const id = await me.call<string>('browser-pane:create', { show: true })
    await me.call('browser-pane:navigate', id, 'http://localhost:8080/')
    const title = await waitFor('the page in the Browser panel', async () => (await me.call<Array<{ id: string; title: string }>>('browser-pane:list')).find(page => page.id === id && page.title === 'Tea shop'), 20_000, 200).catch(() => null)
    check(title !== null, 'the Browser panel shows the page')
    await me.run(two, 'echo "<h1>Closed</h1>" > smoke/site/page.html; docker compose -f smoke/compose.yaml exec -T web sh -c "echo from-the-container > /site/made"')
    // The page's server answers one after another, and is away for a moment in between
    const changed = await me.run(two, 'for i in $(seq 1 30); do curl -s --max-time 3 http://localhost:8080/ | grep Closed && break; sleep 0.1; done; docker compose -f smoke/compose.yaml exec -T web cat /site/page.html')
    check(changed.text.replace(/\s+/g, ' ') === '<h1>Closed</h1> <h1>Closed</h1>', 'a file that is changed in the project is changed in the container', changed.text)
    check(/^\S+ nexgile nexgile\s+from-the-container$/.test((await me.run(two, 'stat -c "%a %U %G" smoke/site/made; cat smoke/site/made')).text), 'and a file of the container belongs to the workspace')
    await me.run(one, `docker compose exec -T db psql -U postgres -qc 'create table kept(n int); insert into kept values (1)'`)

    console.log('4. ways out')
    for (const [what, args, says] of WAYS_OUT) {
      const answer = await me.run(one, `docker run --rm ${args.replace('IMAGE', POSTGRES)} 2>&1`)
      check(says.test(answer.text), `no container gets ${what}`, answer.text)
    }
    const asks = JSON.stringify({ Image: POSTGRES, HostConfig: { Privileged: true } })
    const request = Buffer.from(`POST /containers/create HTTP/1.0\r\nContent-Type: application/json\r\nContent-Length: ${asks.length}\r\n\r\n${asks}`).toString('base64')
    const inner = await me.run(one, `docker run --rm -v /var/run/docker.sock:/var/run/docker.sock ${POSTGRES} sh -c 'echo ${request} | base64 -d | nc local:/var/run/docker.sock 2>&1 | tail -n 1'`)
    check(/Not allowed in a workspace: --privileged/.test(inner.text), 'the engine\'s socket in a container is under the same rules', inner.text)
    const own = await me.run(one, `docker run --rm -v /data:/x ${POSTGRES} sh -c 'ls /x/containers /x/home/.claude 2>&1 | head -4; find /x/config -maxdepth 1 -type f | wc -l; touch /x/workspace/.index/x 2>&1; touch /x/home/x 2>&1; touch /x/config/x 2>&1'`)
    // The configuration is an empty folder in memory to them, as it is to the commands
    const written = docker('exec', container, 'ls', '/data/workspace/.index/x', '/data/home/x', '/data/config/x').out.trim()
    check((own.text.match(/Read-only file system/g)?.length ?? 0) === 2 && /^0$/m.test(own.text) && written === '', 'of the workspace\'s own files a container can write none, and read no secret one', own.text)
    const engine = docker('exec', container, 'sh', '-c', 'for d in /proc/[0-9]*; do [ "$(cat $d/comm 2>/dev/null)" = nexgile-engine ] || continue; tr "\\0" "\\n" < $d/environ; readlink $d/ns/net; done; readlink /proc/1/ns/net').out.trim().split('\n')
    check(engine.length > 2 && engine.filter(line => line === engine.at(-1)).length === 1 && !engine.some(line => /TOKEN|SECRET|CREDENTIAL|^NEXGILE_(?!SANDBOX)/.test(line)), 'the engine has a network of its own, and nothing secret in its environment')

    console.log('5. its limits')
    const eater = await me.run(one, `docker run --rm --name eater ${POSTGRES} sh -c 'tail /dev/zero'; echo "ended with $?"`, 60_000)
    check(/ended with (?!0)/.test(eater.text), 'a container that takes too much memory ends', eater.text)
    check((await me.run(two, 'echo fine; docker compose -f smoke/compose.yaml ps --format "{{.Service}} {{.State}}"')).text.replace(/\s+/g, ' ') === 'fine db running web running', 'the project beside it goes on')
    const memory = await me.run(two, `cc -O1 -static -pthread -o smoke/memory-test ${FILES}/memory-test.c && docker run --rm -v $PWD/smoke:/w ${POSTGRES} /w/memory-test 4 400`)
    check(memory.text === 'moved: 0 wrong, scattered: 0 wrong, together: 0 foreign, 0 changed', 'no program sees the memory of another', memory.text)
    check(state().memoryMb === 1024 && (state().memoryBytes ?? 0) > 0 && (state().diskBytes) > 0, 'its use is told', JSON.stringify(state()))

    console.log('6. it stops, and it dies')
    const again = async () => {
      await ready()
      me.client.destroy()
      me = eddie = await connect('editor')
      ;[one, two] = [await me.terminal('one again'), await me.terminal('two again')]
    }
    const kept = async (what: string) => {
      const got = await me.run(one, 'cd /data/workspace/smoke && docker compose up -d --wait > /dev/null 2>&1; docker compose exec -T db psql -U postgres -Atc "select sum(n), count(*) from kept"', 120_000)
      return check(/^(\d+)\|\d+$/m.test(got.text), what, got.text)
    }
    const stopped = now()
    docker('restart', '-t', '30', container)
    measured.restartMs = Math.round(now() - stopped)
    check(/"result":"stopped"/.test(log()), 'the runner that stops writes everything to the disk first', `${measured.restartMs} ms`)
    await again()
    const images = await me.run(one, 'docker images --format "{{.Repository}}:{{.Tag}}"; docker volume ls -q')
    check(/smoke_data/.test(images.text) && images.text.includes(POSTGRES), 'images and volumes are there after the runner\'s stop', images.text)
    await kept('and the project goes on where it was')
    docker('exec', container, 'sh', '-c', 'for d in /proc/[0-9]*; do [ "$(cat $d/comm 2>/dev/null)" = nexgile-engine ] && kill -9 ${d#/proc/}; done')
    await status('failed')
    const dead = await me.run(two, 'docker ps; sleep 4; docker ps -a --format "{{.Names}}"')
    check(/Docker had ended by itself \(.*\), and its containers with it\. It starts again now/.test(dead.text) && /smoke-db-1/.test(dead.text), 'the engine is killed: the next command says it, and the one after works', dead.text)
    await kept('nothing is lost')
    let lost = 0
    for (let i = 1; i <= kills; i++) {
      // Every write that was answered has to be there
      void me.run(two, 'for i in $(seq 1 400); do docker compose -f smoke/compose.yaml exec -T db psql -U postgres -qAtc "insert into kept values (1); select count(*) from kept" | tail -n 1 > smoke/last.new && sync smoke/last.new && mv smoke/last.new smoke/last; done').catch(() => undefined)
      await sleep(400 + Math.random() * 1_600)
      docker('kill', container)
      docker('start', container)
      await again()
      const got = await me.run(one, 'cd /data/workspace/smoke && docker compose up -d --wait > /dev/null 2>&1; docker compose exec -T db psql -U postgres -Atc "select count(*) from kept"; cat last', 120_000)
      const [there = '0', last = '0'] = got.text.split('\n').filter(line => /^\d+$/.test(line))
      if (Number(there) < Number(last) || Number(there) === 0) lost++
      if (kills > 3) console.log(`  kill ${i}: ${there} rows, ${last} of them answered`)
    }
    measured.kills = { kills, lost }
    check(lost === 0, `the runner is killed ${kills} times: every row that was written is there`)

    console.log('7. off')
    await me.call('containers:set-on', false)
    check(state().status === 'turned-off' && !/dockerd|nexgile-engine/.test(docker('exec', container, 'sh', '-c', 'cat /proc/[0-9]*/comm').out), 'turned off in the workspace, its containers end')
    check((await me.run(two, 'docker ps')).text.startsWith('Docker is turned off in this workspace.'), 'and the command says so')
    await me.call('containers:set-on', true)
    check(/smoke_data/.test((await me.run(two, 'docker volume ls -q')).text), 'turned on again, everything is there')
    const deleted = await me.call<WorkspaceMachineState>('containers:reset')
    check(deleted.docker.diskBytes === 0 && (await me.run(two, 'docker volume ls -q; docker images -q; echo none')).text === 'none', '"delete everything" leaves nothing')
    offer(null)
    await status('off')
    check(/command not found/.test((await me.run(two, 'hash -r; docker ps')).text), 'without the switch there is no `docker` again')
    const stop = docker('stop', '-t', '30', container)
    check(stop.code === 0 && docker('inspect', '-f', '{{.State.ExitCode}}', container).out.trim() === '0', 'the runner stops with exit code 0')
    check(!/smoke_data|smoke-db|POSTGRES_PASSWORD/.test(log()), 'its log names no container, no volume and no variable')
  } catch (error) {
    check(false, 'docker-smoke', (error as Error).message)
    console.log(log().split('\n').filter(line => /containers\.|"level":"(error|fatal)"/.test(line)).slice(-15).map(line => line.replace(/^.*?"event":/, '').slice(0, 300)).join('\n'))
  } finally {
    eddie?.client.destroy()
    if (keep) console.log(`kept: ${container}`)
    else {
      docker('rm', '-f', container)
      docker('volume', 'rm', '-f', `${container}-data`)
    }
    await platform?.stop().catch(() => {})
    await gateway?.close().catch(() => {})
    rmSync(work, { recursive: true, force: true })
  }
  const failed = checks.filter(one => !one.ok).length
  if (json) writeFileSync(json, `${JSON.stringify({ image: IMAGE, at: new Date().toISOString(), failed, checks, measured }, null, 2)}\n`)
  console.log(`docker-smoke: ${checks.length - failed} passed, ${failed} failed ${JSON.stringify(measured)}`)
  return failed === 0 ? 0 : 1
}

if (import.meta.main) process.exit(await main())

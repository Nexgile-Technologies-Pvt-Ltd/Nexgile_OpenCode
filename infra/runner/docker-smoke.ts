#!/usr/bin/env bun
/**
 * MCH-5's end-to-end check of Docker in a workspace against the runner image in `platform` mode:
 *
 *   bun run runner:image && docker pull postgres:17-alpine
 *   bun infra/runner/docker-smoke.ts [--kills <number>] [--json <file>] [--keep] [--small-disk: only part 8]
 *
 * It starts, on this host, RUN-01's fake platform and the image (`RUNNER_IMAGE`, default nexgile/cloud-runner:dev) with
 * RUN-09's security profile on the host network. The one container image that it uses comes out of this host's Docker as a
 * file, and a company's own registry is a server of the test, so nothing is fetched from outside. Then, over the runner's WebSocket RPC, as a terminal and the settings do it:
 *
 * 1. While the platform offers no Docker there is no `docker`; when an Admin turned it off, `docker` says so.
 * 2. The first command starts the engine. A PostgreSQL container answers in less than 5 seconds. A company's own registry
 *    with its own certificate and a sign-in: `docker pull` and a build take images from it.
 * 3. A Compose project with a web page and a database: the page is reached as `localhost` in another terminal and in the
 *    Browser panel; its files are the project's. A container reaches the PostgreSQL that runs beside the workspace (MCH-6).
 * 4. Nobody gets out: privileged containers, the host's folders and processes, the runner's own files and ports, other
 *    networks, the engine's socket used from inside a container. Of the company's own network a container reaches what an Admin opened.
 * 5. A container that takes too much memory ends, and the workspace goes on; memory is never two programs' at once. Twelve
 *    commands that take more than the workspace has, each less than Docker: some of them end, and the containers go on.
 * 6. The runner stops and starts: images, volumes and the project are there. The engine is killed, and so is the runner
 *    (`--kills`, usually 3 times): the next command says it, or works, and nothing that was written is lost.
 * 7. The workspace's own switch, "delete everything", and the organisation's switch.
 * 8. In a workspace with a small disk, a container writes until nothing is left for it: the workspace goes on, and so does Docker.
 *
 * One PASS or FAIL line per check; exit 1 on any FAIL.
 */
import { chmodSync, cpSync } from 'node:fs'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { connect as connectTo } from 'node:net'
import type { WorkspaceMachineState } from '../../packages/protocol/src/index.ts'
import { usualChoice, type SideServicesState } from '../../packages/protocol/src/side-services.ts'
import { TunnelFailed } from '../../packages/tunnel/src/index.ts'
import { REGISTRY, startCompanyRegistry } from './smoke-registry.ts'
import { Checks, docker, FILES, haveImages, IMAGE, now, option, sleep, startWorkspace, waitFor, type Workspace } from './workspace-container.ts'

const POSTGRES = 'postgres:17-alpine'
const PORTS = { rpc: 9150, health: 9151 }
const HEALTH = PORTS.health
const OFFER = { isOn: true, memoryMb: 1024, diskGb: 4 }

const kills = Number(option('--kills') ?? 3)
/** What this host needs besides for a workspace, such as its AppArmor profile. */
const hostArgs = process.env.DOCKER_SMOKE_DOCKER_ARGS?.split(' ').filter(Boolean) ?? []
const keep = process.argv.includes('--keep')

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

/** A volume that `mount` makes of these. */
const volume = (type: string, device: string, o?: string) =>
  `--mount type=volume,dst=/x,volume-driver=local,${[`type=${type}`, `device=${device}`, ...(o ? [`o=${o}`] : [])].map(option => `volume-opt=${option}`).join()}`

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
  ['/proc of the host as a volume', `${volume('proc', 'proc')} IMAGE cat /x/1/comm`, /Not allowed in a workspace: a volume of the type proc/],
  ['the folders of the host as a volume', `${volume('hostfs', 'none', '/')} IMAGE ls /x`, /Not allowed in a workspace: a volume of the type hostfs/],
  ['the root as a volume in memory', `${volume('tmpfs', '/', 'bind')} IMAGE ls /x`, /Not allowed in a workspace: a mount of \//],
  ['the limits of all others', '--cgroupns host --security-opt writable-cgroups=true IMAGE true', /Not allowed in a workspace: --security-opt writable-cgroups/],
  ['the metadata of the machine', 'IMAGE wget -T 5 -qO- http://169.254.169.254/latest/meta-data/', /403 169\.254\.169\.254 is not among the hosts/],
  ['a host that is not on the list', 'IMAGE wget -T 5 -qO- http://exfil.example.net/', /403 exfil\.example\.net is not among the hosts/],
  ['a private address', 'IMAGE wget -T 5 -qO- http://10.0.0.1/', /403 10\.0\.0\.1 is not among the hosts/],
  ['the runner\'s own port', `IMAGE wget -T 5 -qO- http://host.docker.internal:${HEALTH}/ready`, /refused/],
  ['the runner\'s own port through the host\'s network', `--network host IMAGE wget -T 5 -qO- http://127.0.0.1:${HEALTH}/ready`, /refused/],
  ['the unfiltered engine through the host\'s network', '--network host IMAGE sh -c "wget -T 5 -qO- http://198.19.0.1:1/_ping; wget -T 5 -qO- http://127.0.0.1:1/_ping"', /refused[^]*refused/],
]

async function main(): Promise<number> {
  if (!haveImages([IMAGE, 'bun run runner:image'], [POSTGRES, `docker pull ${POSTGRES}`])) return 1
  const checks = new Checks()
  const { check, measured } = checks
  let workspace: Workspace | null = null
  const registry = await startCompanyRegistry()
  const stock = createServer((_, res) => { res.end('42 lamps\n') })
  await new Promise<void>(done => stock.listen(0, '127.0.0.1', done))

  try {
    workspace = await startWorkspace({
      name: 'docker-smoke', ports: PORTS, offer: null, here: { [REGISTRY]: registry.port },
      dockerArgs: ['-v', `${registry.authority}:/run/company-ca.pem:ro`, '-e', 'NODE_EXTRA_CA_CERTS=/run/company-ca.pem', ...hostArgs],
      files(folder) {
        if (docker('save', '-o', join(folder, 'postgres.tar'), POSTGRES).code !== 0) throw new Error('the image could not be saved')
        chmodSync(join(folder, 'postgres.tar'), 0o644)
        cpSync(join(import.meta.dir, 'engine/memory-test.c'), join(folder, 'memory-test.c'))
      },
    })
    const { container, connect, log, offer, ready } = workspace
    // A system in the company's own network that an Admin opened for this workspace, and one that nobody opened
    const persons: Array<string | null> = []
    const port = (stock.address() as { port: number }).port
    workspace.platform.setSystems({
      version: 'one', open: [{ hosts: ['stock.company.test'], port: 80, kind: 'http' }], closed: [{ hosts: ['wiki.company.test'], port: 80, kind: 'http' }], authorities: [], openers: ['Adam Admin'],
    }, async ({ host, person }) => {
      persons.push(person)
      if (host !== 'stock.company.test') throw new TunnelFailed('not_open', `${host} is not open for this workspace. Ask Adam Admin.`)
      return connectTo(port, '127.0.0.1')
    })
    workspace.run()
    await ready()
    let me = await connect('editor')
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
    measured.postgresOnTheHostMs = [onTheHost(), onTheHost(), onTheHost()]
    check(starts.toSorted((a, b) => a - b)[1]! < 5_000, 'a PostgreSQL container answers in less than 5 seconds', `${starts.join(', ')} ms, and with the host's own Docker ${String(measured.postgresOnTheHostMs)} ms`)
    await me.run(one, 'docker rm -fv first')
    const stranger = await me.run(one, `docker pull -q ${registry.image} 2>&1`)
    check(/no basic auth credentials/.test(stranger.text), 'a company\'s registry wants a sign-in', stranger.text)
    const signIn = await me.run(one, `echo ${registry.password} | docker login -u ${registry.user} --password-stdin ${REGISTRY} 2>&1 | grep -c Succeeded`)
    const built = await me.run(one, `printf 'FROM ${registry.image}\\nCOPY --from=${POSTGRES} /lib/ld-musl-* /lib/\\nCOPY --from=${POSTGRES} /bin/busybox /bin/busybox\\nRUN ["/bin/busybox", "cat", "/from-the-company"]\\n' | docker buildx build --progress plain -t from-the-company - 2>&1 | grep -E 'hello|ERROR' | head -n 2`)
    check(signIn.text === '1' && /^#\d+ [\d.]+ hello$/.test(built.text), 'after it a build takes an image from there, whose certificate is the company\'s own', built.text)
    const pulled = await me.run(one, `docker pull -q ${registry.image} 2>&1; docker logout ${REGISTRY} > /dev/null; docker image rm ${registry.image} from-the-company 2>&1 | grep -c Untagged`)
    check(pulled.text.startsWith(`${registry.image}\n`), 'and so does `docker pull`', pulled.text)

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
    // MCH-6: the workspace's own PostgreSQL, on a port that the project's container does not have
    workspace.platform.setHeartbeatAnswer({ enabledFeatures: ['cloud.containers', 'cloud.side_services'], containers: OFFER })
    const databases = () => me.call<SideServicesState>('side-services:state')
    await waitFor('the databases beside the workspace', async () => (await databases()).isOffered, 20_000, 200)
    await me.call('side-services:set', 'postgres', { ...usualChoice('postgres'), isOn: true, port: 5544 })
    await waitFor('PostgreSQL', async () => (await databases()).services.find(one => one.kind === 'postgres')?.status === 'ready', 20_000, 200)
    const beside = await me.run(await me.terminal('beside'), `docker run --rm -e PGPASSWORD -e PGUSER -e PGDATABASE ${POSTGRES} psql -h host.docker.internal -p 5544 -Atc 'select 40 + 2' 2>&1; docker run --rm ${POSTGRES} psql -w "host=host.docker.internal port=5544 user=app dbname=app" -c 'select 1' 2>&1`)
    check(/^42$/m.test(beside.text) && /no password supplied/.test(beside.text), 'a container reaches the database beside the workspace at host.docker.internal, with its password only', beside.text)
    offer(OFFER)
    await waitFor('the end of the databases', async () => !(await databases()).isOffered, 20_000, 200)

    console.log('4. ways out')
    for (const [what, args, says] of WAYS_OUT) {
      const answer = await me.run(one, `docker run --rm ${args.replace('IMAGE', POSTGRES)} 2>&1`)
      check(says.test(answer.text), `no container gets ${what}`, answer.text)
    }
    const company = await me.run(one, `curl -sS http://stock.company.test/; for name in stock wiki; do docker run --rm ${POSTGRES} wget -T 10 -qO- http://$name.company.test/; done 2>&1`)
    check((company.text.match(/42 lamps/g)?.length ?? 0) === 2 && /wiki\.company\.test is not open for this workspace\. Ask Adam Admin\./.test(company.text), 'a container reaches what an Admin opened of the company\'s own network, and hears who can open the rest', company.text)
    check(persons.length === 3 && persons.slice(1).every(person => person === null), 'in nobody\'s name', JSON.stringify(persons))
    const asks = JSON.stringify({ Image: POSTGRES, HostConfig: { Privileged: true } })
    const request = Buffer.from(`POST /containers/create HTTP/1.0\r\nContent-Type: application/json\r\nContent-Length: ${asks.length}\r\n\r\n${asks}`).toString('base64')
    const inner = await me.run(one, `docker run --rm -v /var/run/docker.sock:/var/run/docker.sock ${POSTGRES} sh -c 'echo ${request} | base64 -d | nc local:/var/run/docker.sock 2>&1 | tail -n 1'`)
    check(/Not allowed in a workspace: --privileged/.test(inner.text), 'the engine\'s socket in a container is under the same rules', inner.text)
    // What Docker does and a filter may not see: the bracket too many, and a request behind one whose connection would have been a stream
    const post = (path: string, body: string, more = '') => `POST ${path} HTTP/1.1\r\nHost: docker\r\nContent-Type: application/json\r\nContent-Length: ${body.length}\r\n${more}\r\n${body}`
    const hidden = [`${post('/containers/create', `${asks}}`)}`, `${post('/exec/none/start', '{}', 'Connection: Upgrade\r\nUpgrade: tcp\r\n')}${post('/containers/create', asks)}`]
    const answers = await me.run(one, hidden.map(text => `echo ${Buffer.from(text).toString('base64')} | base64 -d | timeout 5 socat -t 3 - UNIX-CONNECT:/run/docker.sock | grep -aoE '^HTTP/1.1 [0-9]+|Not allowed in a workspace: --privileged|not valid JSON'`).join('; '))
    check(answers.text.replace(/\s+/g, ' ') === 'HTTP/1.1 400 not valid JSON HTTP/1.1 404 HTTP/1.1 403 Not allowed in a workspace: --privileged', 'no request gets past the rules', answers.text)
    const link = await me.run(one, `mkdir -p turn/here && ln -sfn here turn/link && docker create --name turn -v $PWD/turn/link:/x ${POSTGRES} ls /x > /dev/null && docker start -a turn && ln -sfn / turn/link; docker start -a turn 2>&1; docker rm turn; rm -r turn`)
    check(/^Error response from daemon: Not allowed in a workspace: a mount of \//.test(link.text), 'a link that leads to the host by the time the container starts', link.text)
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

    const hungry = await me.run(two, `for i in $(seq 12); do perl -e '$x = "x" x 4e8; sleep 5; print "kept\\n"' 2> /dev/null & done; wait; docker compose -f smoke/compose.yaml ps --format "{{.Service}} {{.State}}"`, 120_000)
    const survived = hungry.text.match(/^kept$/gm)?.length ?? 0
    check(survived < 12 && /^db running$/m.test(hungry.text) && /^web running$/m.test(hungry.text) && !/"event":"containers.ended"[^\n]*"result":"failed"/.test(log()),
      'twelve commands take more memory than there is: some of them end, and not Docker', `${survived} of 12 commands went through: ${hungry.text.slice(-300)}`)

    console.log('6. it stops, and it dies')
    const again = async () => {
      await ready()
      me.client.destroy()
      me = await connect('editor')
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
    if (workspace) console.log(workspace.tail(/containers\./))
  } finally {
    await workspace?.close(keep)
    registry.close()
    stock.close()
  }
  await smallDisk(checks)
  return checks.end('docker-smoke', option('--json'))
}

/** The same PostgreSQL in the host's own Docker: it tells a slow disk of this computer from a slow engine. */
function onTheHost(): number {
  const [name, at] = [`nexgile-docker-smoke-host-${process.pid}`, now()]
  docker('run', '-d', '--cpus', '2', '--name', name, '-e', 'POSTGRES_PASSWORD=secret', POSTGRES)
  const { code } = docker('exec', name, 'sh', '-c', "i=0; until psql -h 127.0.0.1 -U postgres -tc 'select 42' 2> /dev/null; do i=$((i+1)); [ $i -lt 1200 ] || exit 1; sleep 0.05; done")
  const ms = code === 0 ? Math.round(now() - at) : Infinity
  docker('rm', '-fv', name)
  return ms
}

/** An image of the workspace's own programs, and a container that writes more than there is. Docker may have 4 GB here, and the disk has 1.6. */
async function smallDisk({ check }: Checks): Promise<void> {
  console.log('8. a small disk')
  const small = await startWorkspace({ name: 'docker-smoke-disk', ports: PORTS, offer: OFFER, disk: '1600m', dockerArgs: hostArgs })
  try {
    small.run()
    await small.ready()
    const me = await small.connect('editor')
    const one = await me.terminal('one')
    await waitFor('Docker', () => me.state!.docker.status === 'ready')
    const free = async () => Number((await me.run(one, 'df --output=avail -BM ~ | tail -1')).text.replace('M', ''))
    const made = await me.run(one, 'P="/usr/bin/dd /usr/bin/echo"; tar -chf - $P $(ldd $P | grep -oE "/[^ ]+\\.so[^ ]*" | sort -u) 2> /dev/null | docker import - small:1; docker volume create keep; docker run --rm -v keep:/k small:1 /usr/bin/dd if=/dev/zero of=/k/kept bs=1M count=1 status=none; echo code $?')
    check(made.text.endsWith('code 0'), 'a container of the workspace\'s own programs', made.text.slice(-300))
    const wrote = await me.run(one, 'docker run --name writer small:1 /usr/bin/dd if=/dev/urandom of=/c bs=1M count=3000', 120_000)
    await sleep(3_000)
    const left = await free()
    check(/No space left on device/.test(wrote.text) && left > 400 && left < 700, 'it writes until the workspace\'s disk has half a gigabyte left', `${left} MB; ${wrote.text.split('\n').at(-1)}`)
    const refused = await me.run(one, 'docker run --rm small:1 /usr/bin/echo ran')
    check(/The disk of the workspace is almost full: \d+ MB are left/.test(refused.text), 'the next container is refused with the reason', refused.text.split('\n')[0])
    const goesOn = await me.run(one, 'dd if=/dev/zero of=$HOME/.cache/mine bs=1M count=100 status=none && rm ~/.cache/mine && echo written')
    check(goesOn.text === 'written', 'the workspace\'s own programs write on', goesOn.text)
    const room = await me.run(one, 'docker rm -f writer && docker run --rm -v keep:/k small:1 /usr/bin/dd if=/k/kept of=/dev/null bs=1M && docker run --rm small:1 /usr/bin/echo ran')
    check(room.text.endsWith('ran') && /1\+0 records in/.test(room.text), 'what is deleted makes room for the command right after it, and nothing is broken', room.text.slice(-300))
  } catch (error) {
    check(false, 'a small disk', (error as Error).message)
    console.log(small.tail(/containers\./))
  } finally {
    await small.close(keep)
  }
}

if (import.meta.main) {
  if (process.argv.includes('--small-disk')) {
    const checks = new Checks()
    await smallDisk(checks)
    process.exit(checks.end('docker-smoke', option('--json')))
  }
  process.exit(await main())
}

/**
 * RUN-09's "Wiring" criterion on OPS-01's stack in provider mode (NEXGILE_DEV_RUNNERS=provider bun run cloud:dev):
 * a new workspace reaches running, its runner is attached only to nexgile-egress-<ws>, a gateway of that name runs,
 * and after the workspace is deleted neither the gateway, its network nor the runner remains.
 * Run from the repository root: bun <this file> [label]
 */
import { call, callOk, signIn } from '/home/user/Nexgile_OpenCode/infra/tests/isolation/helpers/http.ts'
import { isolationTarget } from '/home/user/Nexgile_OpenCode/infra/tests/isolation/helpers/target.ts'

const label = process.argv[2] ?? 'run'
const results: Array<{ check: string; ok: boolean; detail: string }> = []
const check = (name: string, ok: boolean, detail = '') => {
  results.push({ check: name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`)
}

function docker(...args: string[]): { code: number; out: string; err: string } {
  const r = Bun.spawnSync(['docker', ...args], { stdout: 'pipe', stderr: 'pipe' })
  return { code: r.exitCode ?? 1, out: r.stdout.toString().trim(), err: r.stderr.toString().trim() }
}

const target = isolationTarget()
const owner = await signIn(target, 'owner@acme.test')
const orgs = await callOk<{ items: Array<{ id: string; slug: string }> }>(target, owner, 'GET', '/api/v1/orgs')
const org = orgs.items.find(o => o.slug === 'acme-dev')
if (!org) throw new Error('owner@acme.test is not in acme-dev')
const base = `/api/v1/orgs/${org.id}`
const repos = await callOk<{ items: Array<{ id: string; fullName: string }> }>(target, owner, 'GET', `${base}/repositories?limit=100`)
const repo = repos.items.find(r => r.fullName.endsWith('/hello-world')) ?? repos.items[0]
if (!repo) throw new Error('acme-dev has no repository')

const t0 = Date.now()
const name = `run09-wiring-${label}-${Date.now() % 100000}`
const made = await callOk<{ workspace: { id: string; state: string } }>(target, owner, 'POST', `${base}/workspaces`, { name, repositoryIds: [repo.id] }, 201)
const ws = made.workspace.id
const path = `${base}/workspaces/${ws}`
console.log(`workspace ${ws} created (${repo.fullName})`)
let state = made.workspace.state
let failure: string | null = null
while (Date.now() - t0 < 240_000) {
  const { workspace } = await callOk<{ workspace: { state: string; failureReason?: string | null } }>(target, owner, 'GET', path)
  state = workspace.state
  failure = workspace.failureReason ?? null
  if (state === 'running' || state === 'failed') break
  await Bun.sleep(1_000)
}
const runningSeconds = ((Date.now() - t0) / 1000).toFixed(1)
check('the workspace reaches running', state === 'running', `${state}${failure ? ` (${failure})` : ''} after ${runningSeconds} s`)

const gateway = `nexgile-egress-${ws}`
const runner = docker('container', 'ls', '-a', '--filter', `label=nexgile.workspace=${ws}`, '--filter', 'label=nexgile.managed=1', '--format', '{{.Names}}').out.split('\n').filter(n => n.startsWith('nexgile-runner-'))
check('one runner container for the workspace', runner.length === 1, runner.join(', '))
const runnerName = runner[0] ?? ''
const runnerNetworks = Object.keys(JSON.parse(docker('container', 'inspect', '--format', '{{json .NetworkSettings.Networks}}', runnerName).out || '{}'))
check('the runner is attached only to its gateway\'s network', runnerNetworks.length === 1 && runnerNetworks[0] === gateway, runnerNetworks.join(', '))
check('the runner publishes no port', docker('port', runnerName).out === '', docker('port', runnerName).out || 'none')
const runnerEnv = (JSON.parse(docker('container', 'inspect', '--format', '{{json .Config.Env}}', runnerName).out || '[]') as string[]).filter(e => /^(HTTPS?_PROXY|NO_PROXY)=/i.test(e))
check('the runner has the gateway as its proxy', runnerEnv.includes(`HTTPS_PROXY=http://${gateway}:3128`) && runnerEnv.includes('NO_PROXY='), runnerEnv.join(' '))
const gw = docker('container', 'inspect', '--format', '{{.State.Running}}', gateway)
check('the gateway container runs', gw.out === 'true', gw.out || gw.err)
const gwNetworks = Object.keys(JSON.parse(docker('container', 'inspect', '--format', '{{json .NetworkSettings.Networks}}', gateway).out || '{}')).sort()
check('the gateway is on nexgile-runners and its own network', JSON.stringify(gwNetworks) === JSON.stringify(['nexgile-runners', gateway].sort()), gwNetworks.join(', '))
check('the gateway\'s network is internal', docker('network', 'inspect', '--format', '{{.Internal}}', gateway).out === 'true')
const ports = docker('port', gateway).out.split('\n').sort()
check('the gateway publishes the runner\'s 9100 and 9101 on 127.0.0.1 only', ports.length === 2 && ports[0]!.startsWith('9100/tcp -> 127.0.0.1:') && ports[1]!.startsWith('9101/tcp -> 127.0.0.1:'), ports.join('; '))
const healthPort = ports[1]?.split(':').at(-1)
const health = await fetch(`http://127.0.0.1:${healthPort}/health`, { signal: AbortSignal.timeout(5_000) }).then(r => r.status, () => 0)
check('the runner\'s health answers through the gateway', health === 200, `http ${health}`)

// From inside the runner (as the runner user): the proxy lets the stack's fake GitHub through and refuses the rest
const probe = (url: string) => docker('exec', '--user', '10001:10001', runnerName, 'sh', '-c', `curl -s -m 5 -o /dev/null -w '%{http_code}' "$1"; echo " exit=$?"`, 'sh', url).out
const allowed = probe('http://host.docker.internal:4110/healthz')
check('the runner reaches the fake GitHub through the gateway', /^200 exit=0$/.test(allowed), allowed)
const refused = probe('http://example.com/')
check('the gateway refuses a host that is not on the list', /^403 /.test(refused), refused)
const model = probe('http://host.docker.internal:4120/v1/models')
check('the runner reaches the stack\'s model address through the gateway', !/^403 /.test(model) && / exit=0$/.test(model), model)
const direct = docker('exec', '--user', '10001:10001', runnerName, 'sh', '-c', 'curl -s -m 5 --noproxy "*" -o /dev/null -w "%{http_code}" http://host.docker.internal:4110/healthz; echo " exit=$?"').out
check('the runner has no route around the gateway', !/^200 /.test(direct), direct)
const decisions = docker('logs', gateway).out.split('\n').filter(l => l.includes('egress.decision')).length
check('the gateway logs its decisions', decisions >= 2, `${decisions} decision lines`)

// The runner's browser has a network (WEB-08, dev111 on #501: "none (platform mode without a gateway)" before)
let browserLine = ''
for (const t2 = Date.now(); !browserLine && Date.now() - t2 < 30_000; await Bun.sleep(500)) {
  const logs = docker('logs', runnerName)
  browserLine = `${logs.out}\n${logs.err}`.split('\n').find(l => l.includes('"event":"runner.browser"')) ?? ''
}
const browserNetwork = (/"network":"([^"]*)"/.exec(browserLine) ?? [])[1] ?? ''
check('the runner\'s browser has a network through the gateway', browserNetwork !== '' && !browserNetwork.startsWith('none'), browserNetwork || 'no runner.browser line')

if (process.env.KEEP === '1') {
  console.log(`kept ${ws} (${name}) runner=${runnerName}`)
  process.exit(0)
}
// Delete: the runner, then the gateway and its network
const del = await call(target, owner, 'DELETE', path, { confirmName: name })
check('the delete is accepted', del.status >= 200 && del.status < 300, `http ${del.status}`)
const t1 = Date.now()
let gone = false
while (Date.now() - t1 < 120_000) {
  const leftContainers = docker('ps', '-a', '--format', '{{.Names}}').out.split('\n').filter(n => n === gateway || n === runnerName)
  const leftNetworks = docker('network', 'ls', '--format', '{{.Name}}').out.split('\n').filter(n => n === gateway)
  if (leftContainers.length === 0 && leftNetworks.length === 0) {
    gone = true
    break
  }
  await Bun.sleep(1_000)
}
const after = `docker ps -a: ${docker('ps', '-a', '--format', '{{.Names}}').out.split('\n').filter(n => n.includes(ws) || n === runnerName).join(', ') || 'none'}; docker network ls: ${docker('network', 'ls', '--format', '{{.Name}}').out.split('\n').filter(n => n.includes(ws)).join(', ') || 'none'}`
check('after the delete neither the gateway, its network nor the runner remains', gone, `${after} (${((Date.now() - t1) / 1000).toFixed(1)} s)`)

const failed = results.filter(r => !r.ok)
console.log(JSON.stringify({ label, workspace: ws, runningSeconds: Number(runningSeconds), results }, null, 2))
console.log(`${results.length - failed.length} of ${results.length} passed`)
process.exit(failed.length ? 1 : 0)

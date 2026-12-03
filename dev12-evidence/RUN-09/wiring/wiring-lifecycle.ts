/**
 * RUN-09 wiring, the lifecycle on OPS-01's stack in provider mode: a stopped workspace keeps its gateway; a start
 * reuses it (same container id) with the new runner on its network; platform-api restarted while the workspace runs
 * still finds the runner (the gateway's ports are read, not remembered); delete removes all of it.
 * Run from the repository root: bun <this file>
 */
import { call, callOk, signIn } from '/home/user/Nexgile_OpenCode/infra/tests/isolation/helpers/http.ts'
import { isolationTarget } from '/home/user/Nexgile_OpenCode/infra/tests/isolation/helpers/target.ts'
import { readFileSync, writeFileSync } from 'node:fs'

const LOG = process.argv[2]!
const results: Array<{ check: string; ok: boolean; detail: string }> = []
const check = (name: string, ok: boolean, detail = '') => {
  results.push({ check: name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`)
}
const docker = (...args: string[]) => {
  const r = Bun.spawnSync(['docker', ...args], { stdout: 'pipe', stderr: 'pipe' })
  return { code: r.exitCode ?? 1, out: r.stdout.toString().trim(), err: r.stderr.toString().trim() }
}

const target = isolationTarget()
let owner = await signIn(target, 'owner@acme.test')
const org = (await callOk<{ items: Array<{ id: string; slug: string }> }>(target, owner, 'GET', '/api/v1/orgs')).items.find(o => o.slug === 'acme-dev')!
const base = `/api/v1/orgs/${org.id}`
const repo = (await callOk<{ items: Array<{ id: string; fullName: string }> }>(target, owner, 'GET', `${base}/repositories?limit=100`)).items.find(r => r.fullName.endsWith('/hello-world'))!
const name = `run09-lifecycle-${Date.now() % 100000}`
const ws = (await callOk<{ workspace: { id: string } }>(target, owner, 'POST', `${base}/workspaces`, { name, repositoryIds: [repo.id] }, 201)).workspace.id
const path = `${base}/workspaces/${ws}`
const gateway = `nexgile-egress-${ws}`

async function waitState(want: string, ms = 180_000): Promise<string> {
  const t0 = Date.now()
  let state = ''
  while (Date.now() - t0 < ms) {
    const r = await call(target, owner, 'GET', path)
    if (r.status === 401) owner = await signIn(target, 'owner@acme.test')
    else if (r.status === 200) {
      state = (JSON.parse(r.text) as { workspace: { state: string } }).workspace.state
      if (state === want || state === 'failed') break
    }
    await Bun.sleep(1_000)
  }
  return `${state} after ${((Date.now() - t0) / 1000).toFixed(1)} s`
}
const runnerOf = () => docker('container', 'ls', '-a', '--filter', `label=nexgile.workspace=${ws}`, '--format', '{{.Names}} {{.State}}').out.split('\n').filter(l => l.startsWith('nexgile-runner-'))
const networksOf = (c: string) => Object.keys(JSON.parse(docker('container', 'inspect', '--format', '{{json .NetworkSettings.Networks}}', c).out || '{}'))
const gatewayId = () => docker('container', 'inspect', '--format', '{{.Id}} {{.State.Running}}', gateway).out

check('running', (await waitState('running')).startsWith('running '), await waitState('running', 1))
const firstGateway = gatewayId()
const firstRunner = runnerOf()[0]?.split(' ')[0] ?? ''

// Stop: the runner stops, the gateway stays
const stop = await call(target, owner, 'POST', `${path}/stop`)
check('stop accepted', stop.status < 300, `http ${stop.status}`)
const stopped = await waitState('stopped')
check('the workspace stops', stopped.startsWith('stopped '), stopped)
check('the gateway stays while the workspace is stopped', gatewayId() === firstGateway, gatewayId())

// Start: a woken runner, the same gateway
const start = await call(target, owner, 'POST', `${path}/start`)
check('start accepted', start.status < 300, `http ${start.status}`)
const again = await waitState('running')
check('the workspace runs again', again.startsWith('running '), again)
check('the same gateway container serves it', gatewayId() === firstGateway, gatewayId())
const running = runnerOf().filter(l => l.endsWith(' running')).map(l => l.split(' ')[0]!)
check('one running runner, on the gateway\'s network only', running.length === 1 && JSON.stringify(networksOf(running[0]!)) === JSON.stringify([gateway]), `${running.join(', ')} on ${running[0] ? networksOf(running[0]).join(', ') : '-'} (first runner ${firstRunner})`)

// platform-api restarted while the workspace runs (bun --watch restarts it on a change of its entry)
const listening = () => (Bun.spawnSync(['grep', '-c', '"event":"listening","listener":"internal"', LOG]).stdout.toString().trim())
// A content change restarts it (a touch does not); the file is put back at once, which restarts it again
const ENTRY = '/home/user/Nexgile_OpenCode/apps/platform-api/src/index.ts'
const original = readFileSync(ENTRY, 'utf8')
const before = Number(listening())
const t0 = Date.now()
try {
  writeFileSync(ENTRY, `${original}\n`)
  while (Number(listening()) <= before && Date.now() - t0 < 90_000) await Bun.sleep(500)
} finally {
  writeFileSync(ENTRY, original)
}
const mid = Number(listening())
while (Number(listening()) <= mid && Date.now() - t0 < 180_000) await Bun.sleep(500)
check('platform-api restarted', Number(listening()) >= before + 2, `${Number(listening()) - before} restarts in ${((Date.now() - t0) / 1000).toFixed(1)} s`)
await Bun.sleep(3_000)
const health = docker('port', gateway, '9101/tcp').out.split(':').at(-1)
const h = await fetch(`http://127.0.0.1:${health}/health`, { signal: AbortSignal.timeout(5_000) }).then(r => r.status, () => 0)
check('after the restart the runner still answers through the gateway', h === 200, `http ${h} on 127.0.0.1:${health}`)
const stillRunning = await waitState('running', 20_000)
check('after the restart the workspace still reads running', stillRunning.startsWith('running '), stillRunning)
const stop2 = await call(target, owner, 'POST', `${path}/stop`)
const stopped2 = await waitState('stopped')
check('after the restart, stop works', stop2.status < 300 && stopped2.startsWith('stopped '), `http ${stop2.status}, ${stopped2}`)
const start2 = await call(target, owner, 'POST', `${path}/start`)
const again2 = await waitState('running')
check('after the restart, start works through the same gateway', start2.status < 300 && again2.startsWith('running ') && gatewayId() === firstGateway, `${again2}, gateway ${gatewayId() === firstGateway ? 'same' : 'changed'}`)

// The organisation's egress hosts change: the next start gets a new gateway with them, on the same network
const allowedOf = () => (JSON.parse(docker('container', 'inspect', '--format', '{{json .Config.Env}}', gateway).out || '[]') as string[]).find(e => e.startsWith('NEXGILE_EGRESS_ALLOWED_DOMAINS=')) ?? ''
const egressPath = `${base}/settings/egress`
const saved = await callOk<{ allowedHosts?: string[] }>(target, owner, 'GET', egressPath)
const hostsBefore = saved.allowedHosts ?? []
const networkId = docker('network', 'inspect', '--format', '{{.Id}}', gateway).out
const extraHost = `run09-${Date.now() % 100000}.example.org`
try {
  const put = await call(target, owner, 'PUT', egressPath, { allowedHosts: [...hostsBefore, extraHost] })
  check('the organisation\'s egress hosts change', put.status === 200, `http ${put.status}: ${put.text.slice(0, 120)}`)
  const stop3 = await call(target, owner, 'POST', `${path}/stop`)
  const stopped3 = await waitState('stopped')
  const start3 = await call(target, owner, 'POST', `${path}/start`)
  const again3 = await waitState('running')
  check('after the change the workspace runs again', stop3.status < 300 && start3.status < 300 && stopped3.startsWith('stopped ') && again3.startsWith('running '), `${stopped3}; ${again3}`)
  const replaced = gatewayId()
  check('a new gateway with the new host, on the same internal network', replaced !== firstGateway && replaced.endsWith(' true') && allowedOf().includes(extraHost) && docker('network', 'inspect', '--format', '{{.Id}}', gateway).out === networkId, `${replaced.slice(0, 12)}…, list ${allowedOf().includes(extraHost) ? 'has' : 'lacks'} ${extraHost}`)
  const running3 = runnerOf().filter(l => l.endsWith(' running')).map(l => l.split(' ')[0]!)
  check('the new runner is on the new gateway\'s network only and answers', running3.length === 1 && JSON.stringify(networksOf(running3[0]!)) === JSON.stringify([gateway]), running3.join(', '))
} finally {
  await call(target, owner, 'PUT', egressPath, { allowedHosts: hostsBefore })
}

// Delete
const del = await call(target, owner, 'DELETE', path, { confirmName: name })
check('delete accepted', del.status === 202, `http ${del.status}`)
const t1 = Date.now()
while (Date.now() - t1 < 120_000 && (docker('container', 'inspect', gateway).code === 0 || docker('network', 'inspect', gateway).code === 0 || runnerOf().length > 0)) await Bun.sleep(1_000)
check('after the delete no gateway, network or runner is left', docker('container', 'inspect', gateway).code !== 0 && docker('network', 'inspect', gateway).code !== 0 && runnerOf().length === 0, `${((Date.now() - t1) / 1000).toFixed(1)} s`)

console.log(JSON.stringify({ workspace: ws, results }, null, 2))
const failed = results.filter(r => !r.ok).length
console.log(`${results.length - failed} of ${results.length} passed`)
process.exit(failed ? 1 : 0)

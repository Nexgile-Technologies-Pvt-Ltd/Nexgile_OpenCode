#!/usr/bin/env bun
/**
 * Measures the machines of threads (MCH-1) on the local stack, with real workspace containers: how long a thread waits for its machine, how long its
 * workspace cannot write meanwhile, and what is left when machines are killed at random places.
 *
 *   bun scripts/thread-machines-eval/run.ts start [--runs=20] [--gb=2] [--files=20000]
 *   bun scripts/thread-machines-eval/run.ts kill  [--runs=30] [--gb=0.2] [--files=2000]
 *
 * `start` gives a workspace of that size one thread after another and takes the time from the request to the first command in the thread's machine.
 * Meanwhile a program in the workspace writes every few milliseconds and keeps its longest pause. `kill` kills a container somewhere between the
 * request and the running machine (the copying one, the thread's machine or the workspace's) and looks that the thread gets one machine with all the
 * files, and that nothing stays in Docker or in the database.
 *
 * The stack must run with containers (`bun run runner:image`, then `NEXGILE_DEV_RUNNERS=provider bun run cloud:dev --detach`). It needs no model. Docs:
 * docs/cloud/workspaces-and-runners.md, "A machine for a thread".
 */
import { execFile, execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { setFlag } from '../../apps/web/e2e/support/admin.ts'
import { fakeGithubHelpers, signedInRequestContext } from '../../apps/web/e2e/support/fixtures.ts'
import { platformClient } from '../../apps/web/e2e/support/platform.ts'
import { stackPaths } from '../cloud-dev/paths.ts'
import { writeJson } from '../oss-harness/coverage.ts'
import { percentile, reachOf, type Kill } from './numbers.ts'

const OWNER = 'owner@acme.test'
const FLAG = 'cloud.thread_machines'
const LONGEST_MS = 5 * 60_000
/** Where the copy of a workspace's disk is made (`docker-copies.ts`), and the machines (`docker.ts`). */
const COPYING = 'nexgile-copying-'
const MACHINE = 'nexgile-runner-'

const run = promisify(execFile)
const say = (line: string): void => console.log(`[thread-machines-eval] ${line}`)
const option = (name: string, or: number): number => Number(process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? or)
const docker = (...args: string[]): string => execFileSync('docker', args, { encoding: 'utf8' }).trim()
const lines = (text: string): string[] => text.split('\n').map((line) => line.trim()).filter(Boolean)
const machineOf = (id: string): string => lines(docker('ps', '-q', '--filter', `label=nexgile.workspace=${id}`, '--filter', `name=^${MACHINE}`))[0] ?? ''
const inside = async (container: string, script: string): Promise<string> => (await run('docker', ['exec', '--user', '10001:10001', container, 'bash', '-c', script], { encoding: 'utf8', maxBuffer: 1 << 26 })).stdout.trim()
/** Containers, volumes and networks of these ids, and the copies of the workspace. */
const leftOf = (ids: readonly string[], workspaceId: string): string[] => {
  const all = lines([docker('ps', '-a', '--format', '{{.Names}}'), docker('volume', 'ls', '-q'), docker('network', 'ls', '--format', '{{.Name}}')].join('\n'))
  const copies = [...lines(docker('volume', 'ls', '-q', '--filter', `label=nexgile.workspace=${workspaceId}`, '--filter', 'label=nexgile.volume-copy=1')), ...all.filter((name) => name.startsWith(COPYING))]
  return [...new Set([...all.filter((name) => ids.some((id) => name.includes(id))), ...copies])]
}

async function until<T>(what: string, ask: () => Promise<T | null | false>, everyMs = 200): Promise<T> {
  for (const end = performance.now() + LONGEST_MS; ;) {
    const answer = await ask()
    if (answer) return answer
    if (performance.now() > end) throw new Error(`${what}: not within ${LONGEST_MS / 60_000} minutes`)
    await Bun.sleep(everyMs)
  }
}

async function main(): Promise<void> {
  const mode = process.argv[2]
  if (mode !== 'start' && mode !== 'kill') throw new Error('say start or kill')
  const isKill = mode === 'kill'
  const [runs, gb, files] = [option('runs', isKill ? 30 : 20), option('gb', isKill ? 0.2 : 2), option('files', isKill ? 2_000 : 20_000)]
  const suffix = Date.now().toString(36).slice(-6)
  const { request } = await signedInRequestContext(OWNER)
  const github = fakeGithubHelpers()
  const account = `threads-eval-${suffix}`
  const api = platformClient(request)
  // A person may create few organisations: `--org=<slug>` takes one of an earlier run
  const wanted = process.argv.find((a) => a.startsWith('--org='))?.slice('--org='.length)
  const org = wanted ? (await api.call('orgs.list', {})).items.find((o) => o.slug === wanted) : (await api.call('orgs.create', { body: { name: `Threads ${suffix}`, slug: account } })).org
  if (!org) throw new Error(`no organisation ${wanted}`)
  const { slug } = org
  const results: Record<string, unknown>[] = []
  let ws: { orgId: string; workspaceId: string } | null = null
  try {
    const { repositories } = await github.helpers.installApp({ id: org.id, slug, name: org.name, owner: { email: OWNER, userId: '' } }, { account, repositories: ['hello-world'] })
    await setFlag(FLAG, '--enabled', 'true', '--allow-org', slug)
    const { workspace } = await api.call('workspaces.create', { params: { orgId: org.id }, body: { name: 'eval', repositoryIds: repositories.map((r) => r.id) } })
    const params = (ws = { orgId: org.id, workspaceId: workspace.id })
    const running = (): Promise<string> => until('the workspace runs', async () => (await api.call('workspaces.get', { params })).workspace.state === 'running' && machineOf(workspace.id))
    let home = await running()
    await until('its repository is there', async () => (await inside(home, `ls /data/workspace/${account}/hello-world/.git/HEAD 2> /dev/null || true`)) !== '')
    // Many small files as packages are, and the rest of the size in large ones
    const small = Math.min(files, Math.floor((gb * 1024 ** 3) / 8192))
    const large = Math.max(0, Math.ceil((gb * 1024 ** 3 - small * 8192) / (64 * 1024 ** 2)))
    await inside(home, `node -e ${quoted(`const fs = require('fs'), crypto = require('crypto'); const at = '/data/workspace/eval'
      for (let i = 0; i < ${small}; i++) { const dir = at + '/node_modules/p' + (i % 500); if (i < 500) fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(dir + '/' + i + '.js', crypto.randomBytes(8192)) }
      for (let i = 0; i < ${large}; i++) fs.writeFileSync(at + '/large-' + i, crypto.randomBytes(64 * 1024 * 1024))`)}`)
    // The runner of a machine that starts looks at the repositories and the folders of its own (`THREAD_COPY_LEAVES`), which changes files of theirs
    const listing = `cd /data/workspace && find eval ${account} -path '*/.git' -prune -o -type f ! -name beat.log -printf '%p %s %T@\\n' | sort`
    const history = `export PATH=/usr/bin:/bin; cd /data/workspace/${account}/hello-world && git rev-parse HEAD && git status --porcelain && git fsck --no-progress`
    say(`a workspace with ${await inside(home, 'du -sh /data/workspace | cut -f1')} in ${await inside(home, 'find /data/workspace -type f | wc -l')} files; ${runs} times "${mode}"`)
    // A write every 5 ms, with the longest pause so far: what a program of the workspace notices of a copy
    const beat = `const fs = require('fs'); let last = performance.now(), longest = 0; setInterval(() => { fs.appendFileSync('/data/workspace/eval/beat.log', '.'); const now = performance.now(); longest = Math.max(longest, now - last); last = now }, 5); setInterval(() => { fs.writeFileSync('/tmp/longest', String(Math.round(longest))) }, 100); process.on('SIGUSR2', () => { longest = 0 })`
    const startBeat = async (): Promise<void> => { docker('exec', '-d', '--user', '10001:10001', home, 'node', '-e', beat); await Bun.sleep(1_000) }
    if (!isKill) await startBeat()

    for (let i = 0; i < runs; i++) {
      const before = isKill ? [await inside(home, listing), await inside(home, history)] : []
      if (!isKill) await inside(home, `pkill -USR2 -f '[b]eat.log'; sleep 0.3`)
      const threadId = `thr_eval_${suffix}_${i}`
      const from = performance.now()
      const { machine } = await api.call('threadMachines.start', { params, body: { threadId } })
      const one = { ...params, machineId: machine.id }
      const kill: Kill | null = isKill ? await killSomewhere(i, machine.id, workspace.id) : null
      let container = ''
      const now = await until(`run ${i + 1}: the machine of the thread`, async () => {
        const { machine: seen } = await api.call('threadMachines.get', { params: one })
        if (seen.state === 'failed') {
          // A person presses Start again, or another thread does
          await api.call('threadMachines.start', { params, body: { threadId } })
          return null
        }
        container = seen.state === 'running' ? machineOf(machine.id) : ''
        return container ? seen : null
      }, 100)
      await inside(container, `ls /data/workspace/${account}/hello-world`)
      const seconds = Math.round((performance.now() - from) / 100) / 10
      const result: Record<string, unknown> = { seconds, readySeconds: now.readySeconds }
      if (kill) {
        if (kill.at === 'workspace') home = await running()
        const [files, commits, machines] = [await inside(container, listing), await inside(container, history), lines(docker('ps', '-q', '--filter', `label=nexgile.workspace=${machine.id}`, '--filter', `name=^${MACHINE}`)).length]
        Object.assign(result, { killed: kill.at, afterMs: kill.afterMs, isComplete: files === before[0] && commits === before[1], machines })
        const seen = new Set(before[0]!.split('\n'))
        for (const line of files.split('\n').filter((l) => !seen.has(l)).slice(0, 5)) say(`other than before: ${line}`)
      } else {
        await Bun.sleep(300)
        result.longestPauseMs = Number(await inside(home, 'cat /tmp/longest'))
      }
      await api.call('threadMachines.end', { params: one, body: { now: true } })
      const left = await until(`run ${i + 1}: nothing is left`, async () => {
        const isGone = await api.call('threadMachines.get', { params: one }).then(() => false, (error: { status?: number }) => error.status === 404)
        return isGone && leftOf([machine.id], workspace.id).length === 0 ? [] : null
      }, 500).catch(() => leftOf([machine.id], workspace.id))
      Object.assign(result, { left })
      results.push(result)
      say(`${i + 1}/${runs}: ${Object.entries(result).map(([key, value]) => `${key} ${Array.isArray(value) ? value.length : String(value)}`).join(', ')}`)
      writeJson(join(stackPaths().dataDir, 'thread-machines-eval', `${mode}-${suffix}.json`), { gb, files, results })
    }

    const seconds = results.map((r) => r.seconds as number)
    say(`from the request to the first command: median ${percentile(seconds, 50)} s, p95 ${percentile(seconds, 95)} s, longest ${Math.max(...seconds)} s`)
    if (isKill) say(`${results.filter((r) => r.isComplete && r.machines === 1).length} of ${runs} got one machine with every file; killed: ${reachOf(results as never)}`)
    else say(`longest pause of the program that writes in the workspace: ${Math.max(...results.map((r) => r.longestPauseMs as number))} ms`)
    say(`left in Docker: ${results.reduce((n, r) => n + (r.left as string[]).length, 0)}`)
  } finally {
    if (ws) await api.call('workspaces.delete', { params: ws, body: { confirmName: 'eval' } }).catch(() => {})
    if (ws) say(`the disk of the workspace stays for some days, as every deleted workspace's: docker volume ls | grep ${ws.workspaceId}`)
    await setFlag(FLAG, '--remove-allow-org', slug).catch(() => {})
    await github.dispose()
    await request.dispose()
  }
  process.exit(0)
}

/** Kills a container at a moment that differs from run to run: each kind in turn, some milliseconds after it is there. */
async function killSomewhere(i: number, machineId: string, workspaceId: string): Promise<Kill> {
  const at = (['copying', 'machine', 'workspace'] as const)[i % 3]!
  const afterMs = Math.round(Math.random() * (at === 'copying' ? 500 : 4_000))
  const find = (): string => at === 'copying' ? lines(docker('ps', '-q', '--filter', `name=^${COPYING}`))[0] ?? '' : machineOf(at === 'machine' ? machineId : workspaceId)
  const container = await until(`a container to kill (${at})`, async () => find(), 20)
  await Bun.sleep(afterMs)
  // It may have ended by itself by now: then nothing was killed, and the run says so
  const isKilled = await run('docker', ['kill', container]).then(() => true, () => false)
  return { at: isKilled ? at : 'nothing', afterMs }
}

const quoted = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`

if (import.meta.main) await main()

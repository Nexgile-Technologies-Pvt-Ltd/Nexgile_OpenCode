/**
 * `nexgile-agents dev` with real containers (ADK-3, #1417): the image of the Runtime and PostgreSQL, from an empty folder to a finished
 * run. And `nexgile-agents test` (EVL-1, #1423). NEXGILE_IMAGE_TESTS=1 as for agent-runtime-image.test.ts. What needs no Docker is in
 * apps/agent-runtime/src/__tests__/dev*.ts and test-command.integration.ts.
 */
import { spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { networkInterfaces, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { writeScriptPackage } from '../../apps/agent-runtime/src/__tests__/script-package'
import { startScriptedModel } from '../../apps/agent-runtime/src/package-tests/__tests__/scripted-model'
import { startVendors, type Vendors } from '../../packages/agent-runtime/src/testing/vendors'
import { DEV_LEDGERLY, startFakeBusiness } from '../dev/fake-business'

const ROOT = resolve(import.meta.dir, '../..')
const ONLY = process.env.NEXGILE_IMAGE_ONLY
const ENABLED = process.env.NEXGILE_IMAGE_TESTS === '1' && (!ONLY || ONLY === 'agent-runtime')
const IMAGE = process.env.NEXGILE_IMAGE_AGENT_RUNTIME || 'nexgile/agent-runtime:dev'
const BOX_IMAGE = process.env.NEXGILE_IMAGE_AGENT_BOX || 'nexgile/agent-box:dev'
const hasBoxImage = ENABLED && spawnSync('docker', ['image', 'inspect', BOX_IMAGE]).status === 0
const READY = /^A saved file is in use for the next run\./

const docker = (...args: string[]) => spawnSync('docker', args, { encoding: 'utf8' })

describe.skipIf(!ENABLED)(`nexgile-agents dev with containers (NEXGILE_IMAGE_TESTS=1, ${IMAGE})`, () => {
  let root: string
  let command: string
  let vendors: Vendors
  const ids = new Set<string>()
  const running = new Set<{ kill(signal?: number | NodeJS.Signals): void }>()

  const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^NEXGILE_|proxy|_API_KEY$/i.test(name))) as Record<string, string>
  const start = (folder: string, options: string[], env: Record<string, string> = {}, what: 'dev' | 'test' = 'dev') => {
    const child = Bun.spawn(['node', command, what, folder, ...options], { cwd: root, env: { ...inherited, NEXGILE_DEBUG: '1', NEXGILE_DEV_IMAGE: IMAGE, ...env }, stdout: 'pipe', stderr: 'pipe' })
    running.add(child)
    let said = ''
    const read = async (stream: ReadableStream<Uint8Array>) => {
      const decoder = new TextDecoder()
      for await (const part of stream) said += decoder.decode(part, { stream: true })
    }
    const isRead = Promise.all([read(child.stdout), read(child.stderr)])
    const id = () => (JSON.parse(readFileSync(join(root, folder, `.nexgile/${options.includes('--replay') ? 'replay' : what}/keys.json`), 'utf8')) as { id: string }).id
    let from = 0
    return {
      child, id,
      ended: child.exited.then(async (exit) => (await isRead, exit)),
      read: () => said,
      async line(wanted: RegExp): Promise<RegExpExecArray> {
        for (const end = Date.now() + 90_000; ; await Bun.sleep(20)) {
          const found = new RegExp(wanted, 'm').exec(said.slice(from))
          if (found) {
            ids.add(id())
            from += found.index + found[0].length
            return found
          }
          if (Date.now() > end || child.exitCode !== null) throw new Error(`Nobody has read ${wanted}:\n${said}`)
        }
      },
    }
  }
  const containers = (id: string, all = true): string[] => docker('ps', ...(all ? ['--all'] : []), '--filter', `label=nexgile-agents.dev=${id}`, '--format', '{{.Names}}').stdout.split('\n').filter(Boolean).sort()
  const hasVolume = (id: string): boolean => docker('volume', 'inspect', `nexgile-dev-${id}-database`).status === 0
  const until = async (isSo: () => boolean): Promise<void> => {
    for (const end = Date.now() + 20_000; !isSo(); await Bun.sleep(100)) if (Date.now() > end) throw new Error('It did not become so.')
  }
  const init = (name: string) => expect(spawnSync('node', [command, 'init', name], { cwd: root, env: inherited }).status).toBe(0)
  const model = () => ['--model', 'made-up', '--model-service', `${vendors.address}/v1`]
  const says = (topic: string) => vendors.plan({ kind: 'text', text: [JSON.stringify({ topic })] })

  beforeAll(async () => {
    // a path that has to be written with care
    root = realpathSync(mkdtempSync(join(tmpdir(), 'agents, dev ü ')))
    const built = Bun.spawnSync(['bun', join(ROOT, 'packages/adk/scripts/build.ts'), join(root, '.command')])
    command = built.stdout.toString().trim()
    if (!built.success || command === '') throw new Error(built.stderr.toString())
    vendors = await startVendors()
    expect(docker('image', 'inspect', IMAGE).status).toBe(0)
  }, 60_000)
  afterAll(async () => {
    for (const child of running) child.kill('SIGKILL')
    for (const id of ids) {
      docker('rm', '--force', ...['boxes', 'database', 'runtime', 'check'].map((what) => `nexgile-dev-${id}-${what}`))
      docker('volume', 'rm', '--force', `nexgile-dev-${id}-database`)
    }
    await vendors?.close()
    if (root) rmSync(root, { recursive: true, force: true })
  }, 60_000)

  test('from an empty folder to a finished run, and Ctrl+C leaves no container and no process; the next start goes on, and --forget deletes the rest', async () => {
    const begin = performance.now()
    init('one')
    says('refund')
    const dev = start('one', [...model(), '--run', 'broken-lamp'])
    await dev.line(new RegExp(`^Runtime: http://127\\.0\\.0\\.1:\\d+, the image ${RegExp.escape(IMAGE)}, container nexgile-dev-[0-9a-f]{12}-runtime\\.`))
    const [link] = await dev.line(/http:\/\/127\.0\.0\.1:(\d+)\/sign-in\/development\?key=\S+/)
    await dev.line(/^L-1: done, after .*\{"topic":"refund"\}$/)
    console.log(`From "init" to the first finished run, with both images on the machine: ${((performance.now() - begin) / 1000).toFixed(1)} s`)
    // the Console is in the image
    expect(dev.read()).not.toContain('The Console is not built')
    expect(await (await fetch(new URL('/', link))).text()).toContain('<title>Nexgile Console</title>')
    const id = dev.id()
    expect(containers(id)).toEqual([`nexgile-dev-${id}-database`, `nexgile-dev-${id}-runtime`])

    says('other')
    const file = join(root, 'one/agents/reader.yaml')
    writeFileSync(file, readFileSync(file, 'utf8').replace('max_model_calls: 3', 'max_model_calls: 2'))
    await dev.line(/^one \S+ is active, after \d+\.\d s: /)
    await dev.line(/^L-1: done, after .*\{"topic":"other"\}$/)

    dev.child.kill('SIGINT')
    expect(await dev.ended).toBe(0)
    expect(containers(id)).toEqual([])
    expect(spawnSync('pgrep', ['-f', `nexgile-dev-${id}`], { encoding: 'utf8' }).stdout).toBe('')

    const again = start('one', model())
    expect((await again.line(/http:\/\/127\.0\.0\.1:(\d+)\/sign-in\/development\?key=\S+/))[0]).toBe(link!)
    expect(again.read()).toMatch(/^one \S+ is active, as before\.$/m)
    again.child.kill('SIGINT')
    expect(await again.ended).toBe(0)
    expect(hasVolume(id)).toBe(true)
    expect(await start('one', ['--forget']).ended).toBe(0)
    expect([hasVolume(id), containers(id)]).toEqual([false, []])
  }, 180_000)

  test('a recording is made and replayed with containers, and the replay leaves neither one nor its database', async () => {
    init('recorded')
    says('refund')
    const dev = start('recorded', [...model(), '--run', 'broken-lamp', '--record', 'lamp.json'])
    await dev.line(/^L-1 is in lamp\.json now, which has 1 run\.$/)
    dev.child.kill('SIGINT')
    expect(await dev.ended).toBe(0)
    const seen = vendors.seen.length
    const replay = start('recorded', ['--replay', 'lamp.json'])
    await replay.line(/^Replayed 1 run: as in the recording\.$/)
    const id = replay.id()
    expect([id === dev.id(), hasVolume(id), containers(id).length, vendors.seen.length]).toEqual([false, true, 2, seen])
    replay.child.kill('SIGINT')
    expect(await replay.ended).toBe(0)
    expect([hasVolume(id), containers(id)]).toEqual([false, []])
  }, 120_000)

  test('whoever kills it leaves no container either', async () => {
    init('killed')
    const dev = start('killed', model())
    await dev.line(READY)
    const id = dev.id()
    expect(containers(id, false)).toHaveLength(2)
    dev.child.kill('SIGKILL')
    await dev.ended
    await until(() => containers(id).length === 0)
  }, 120_000)

  test('an image that nobody has: it says so, and what else there is', async () => {
    init('without')
    const dev = start('without', model(), { NEXGILE_DEV_IMAGE: 'localhost:9/no/such:1' })
    expect(await dev.ended).toBe(1)
    expect(dev.read()).toMatch(/Docker could not download localhost:9\/no\/such:1: .+\. Name another one with --image, or start the Runtime as a program with --program\./)
    expect(containers(dev.id())).toEqual([])
  }, 120_000)

  test('the tests of a package run in the image, with a database in a container, and neither stays', async () => {
    const [systems, model] = [await startFakeBusiness({ port: 0 }), startScriptedModel()]
    try {
      cpSync(join(ROOT, 'packages/agent-runtime/examples/refund'), join(root, 'refund'), { recursive: true })
      writeFileSync(join(root, 'refund/.nexgile-dev.yaml'), `connections:
  ledgerly:
    kind: http
    settings: { url: "${systems.urls.ledgerly}", sign_in: { header: X-Api-Key } }
    secret: { env: LEDGERLY_KEY }
    test: { worlds: "${systems.url}/_dev/worlds", system: ledgerly }
models:
  connections: { own: { kind: openai-compatible, address: "${model.url}", key: none } }
  roles: { main: { connection: own, model: made-up, prices: { input: "1.00", output: "2.00" } } }
`)
      const report = join(root, 'refund.report.json')
      const tests = start('refund', ['--report', report, '--runs', '1'], { LEDGERLY_KEY: DEV_LEDGERLY.apiKeys.clerk }, 'test')
      await tests.line(/^passed \S+, \d+\.\d s$/)
      const id = tests.id()
      expect(containers(id)).toEqual([`nexgile-dev-${id}-database`, `nexgile-dev-${id}-runtime`])
      const exit = await tests.ended
      expect([exit, exit === 0 ? '' : tests.read()]).toEqual([0, ''])
      expect(tests.read()).toMatch(/^(\d+) tests: \1 passed, 0 failed, 0 could not run\.$/m)
      expect(JSON.parse(readFileSync(report, 'utf8'))).toMatchObject({ result: 'passed' })
      expect([hasVolume(id), containers(id)]).toEqual([false, []])

      rmSync(report)
      const stopped = start('refund', ['--report', report], { LEDGERLY_KEY: DEV_LEDGERLY.apiKeys.clerk }, 'test')
      await stopped.line(/^passed /)
      stopped.child.kill('SIGINT')
      expect(await stopped.ended).toBe(130)
      expect([hasVolume(id), containers(id), existsSync(report)]).toEqual([false, [], false])
      expect(((await (await fetch(`${systems.url}/_dev/worlds`)).json()) as { worlds: unknown[] }).worlds).toEqual([])
    } finally {
      await Promise.all([systems.stop(), model.stop()])
    }
  }, 180_000)

  // the scripts of a package need the image of the boxes beside that of the Runtime
  test.skipIf(!hasBoxImage)('scripts run in sealed boxes that a third container makes, and none of them stays, also when somebody kills the command', async () => {
    writeScriptPackage(join(root, 'scripts'))
    const env = { NEXGILE_DEV_BOX_IMAGE: BOX_IMAGE }
    const boxes = (id: string) => docker('ps', '--all', '--filter', `name=dev-${id}`, '--format', '{{.Names}}').stdout.split('\n').filter(Boolean)
    const tests = start('scripts', [], env, 'test')
    await tests.line(/^Sealed boxes for scripts: /)
    await tests.line(/^passed /)
    const id = tests.id()
    expect(containers(id)).toEqual([`nexgile-dev-${id}-boxes`, `nexgile-dev-${id}-database`, `nexgile-dev-${id}-runtime`])
    const exit = await tests.ended
    expect([exit, exit === 0 ? '' : tests.read()]).toEqual([0, ''])
    expect(tests.read()).toContain('3 tests: 3 passed, 0 failed, 0 could not run.')
    expect([hasVolume(id), boxes(id)]).toEqual([false, []])

    const dev = start('scripts', [], env)
    await dev.line(/^Sealed boxes for scripts: /)
    await dev.line(READY)
    dev.child.kill('SIGKILL')
    await until(() => boxes(dev.id()).length === 0)
  }, 180_000)

  // Docker Desktop runs the containers in a machine of its own. A script stands before the real Docker: it has that name, and gives the
  // machine outside under the same name. What listens on 127.0.0.1 here is not reached from there, so it listens a second time
  test.skipIf(process.platform !== 'linux')('in the way of Docker Desktop: the Runtime, the database and the model are reached from one side and from the other', async () => {
    init('desktop')
    // the address itself and not "host-gateway": Docker 28.0.4, which GitHub's machines have, no longer knows that word once it has read its settings again,
    // which it does when gVisor is put beside it
    const outside = networkInterfaces().docker0?.find(({ family }) => family === 'IPv4')?.address
    expect(outside).toBeDefined()
    const real = Bun.which('docker')!
    const bin = join(root, 'bin')
    spawnSync('mkdir', [bin])
    writeFileSync(join(bin, 'docker'), `#!/bin/bash
case "$1" in
  info) printf 'Docker Desktop\\n[]\\n';;
  port) ${real} "$@" | sed 's/0\\.0\\.0\\.0/127.0.0.1/';;
  run) shift; args=(); for one in "$@"; do [ "$one" = 127.0.0.1::5432 ] && one=0.0.0.0::5432; args+=("$one"); done
    exec ${real} run --add-host host.docker.internal:${outside} "\${args[@]}";;
  *) exec ${real} "$@";;
esac
`)
    chmodSync(join(bin, 'docker'), 0o755)
    const { port } = new URL(vendors.address)
    const second = Bun.serve({ hostname: outside!, port: Number(port), fetch: (request) => fetch(new Request(request.url.replace(/^http:\/\/[^/]+/, vendors.address), request)) })
    try {
      says('delivery')
      const dev = start('desktop', [...model(), '--run', 'broken-lamp'], { PATH: `${bin}:${process.env.PATH}` })
      const [, , at] = await dev.line(/http:\/\/(127\.0\.0\.1):(\d+)\/sign-in\/development\?key=\S+/)
      await dev.line(/^L-1: done, after .*\{"topic":"delivery"\}$/)
      const id = dev.id()
      expect(docker('inspect', '--format', '{{json .NetworkSettings.Ports}}', `nexgile-dev-${id}-runtime`).stdout.trim()).toBe(`{"4150/tcp":[{"HostIp":"127.0.0.1","HostPort":"${at}"}]}`)
      dev.child.kill('SIGINT')
      expect(await dev.ended).toBe(0)
      expect(containers(id)).toEqual([])
    } finally {
      await second.stop(true)
    }
  }, 180_000)
})

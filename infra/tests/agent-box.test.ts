/**
 * SBX-1 (#2072): infra/agent-runtime/box, the image of a sealed box, and what its walls hold. The attacks of infra/agent-runtime/box/attacks.ts
 * run in boxes that the service makes as at a customer's, in each way that this machine has: containers without rights, and gVisor when Docker
 * knows its runtime `runsc`.
 *
 *   docker build -f infra/agent-runtime/box/Dockerfile -t nexgile/agent-box:dev .
 *   NEXGILE_IMAGE_TESTS=1 NEXGILE_IMAGE_ONLY=agent-box bun test ./infra/tests/agent-box.test.ts
 *
 * NEXGILE_BOX_GVISOR=1 makes a machine without gVisor a mistake, and not a reason to leave its part out.
 *
 * The same walls are made in a whole machine of another company as well (APP-4, #2149), here in a container with the rights of one. Its image is built from the
 * recipe of `nexgile-agent-runtime boxes template`; NEXGILE_BOX_TEMPLATE=<image> takes one that is there.
 *
 * NEXGILE_BOX_CLUSTER=<name of a cluster of kind> runs them in pods of it as well, behind the rules of the chart. It needs helm and kubectl, and
 * infra/agent-runtime/kind/gvisor.sh says how gVisor comes into the cluster.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createSocket } from 'node:dgram'
import { createServer, type Server } from 'node:net'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import { readPackage } from '../../packages/agent-spec/src/files/index.ts'
import { beginWith, type CodeJudge, judgeOf, seenByProgram } from '../../packages/agent-spec/src/judges/index.ts'
import type { JudgeCode, ScriptLanguage } from '../../packages/agent-spec/src/schema/index.ts'
import { KeptRecord, PlayedStops } from '../../packages/agent-runtime/src/agent-step/__tests__/support.ts'
import { CodeDesk, judgeInBox, type JudgedByProgram } from '../../packages/agent-runtime/src/code/index.ts'
import { madeInvoices, PLANTED } from '../../packages/agent-runtime/src/code/testing/index.ts'
import { createContentChecks, DEFAULT_CONTENT_POLICY, MemoryHiddenValues } from '../../packages/agent-runtime/src/content-checks/index.ts'
import type { AskedBoxes, Json, JsonObject } from '../../packages/agent-runtime/src/contracts/index.ts'
import type { Store } from '../../packages/agent-runtime/src/store/index.ts'
import { MemoryGateway, MemoryWorkflows } from '../../packages/agent-runtime/src/testing/index.ts'
import { type BoxFile, BoxKeeper, type BoxMaker, DockerBoxes, type BoxCall, type BoxEnd } from '../../packages/agent-runtime/src/box/index.ts'
import type { OpenBox } from '../../packages/agent-runtime/src/box/maker.ts'
import { E2bApi, templateDockerfile } from '../../packages/agent-runtime/src/outside-places/index.ts'
import { E2bBoxes } from '../../packages/agent-runtime/src/outside-places/e2b/maker.ts'
import { MadeUpSessions } from '../../packages/agent-runtime/src/outside-places/testing/index.ts'
import { BoxSession } from '../../packages/agent-runtime/src/box/session.ts'
import { BILLS, QUESTIONS, TABLE, tableOf } from '../../packages/agent-runtime/src/calculations/__tests__/thirty/questions.ts'
import { type Attack, ATTACK_LIMITS, attacks, ESCAPED } from '../agent-runtime/box/attacks.ts'
import { type FakePlaces, PLACE_KEYS, startFakePlaces, TEMPLATES } from '../dev/fake-places.ts'
import { inContainers } from '../dev/fake-places/machines.ts'
import { startFakeWeb } from '../dev/fake-web.ts'
import { ROOT } from '../image-rules.ts'
import { parseThirdPartyList, readPolicy } from '../../scripts/licenses/collect.ts'
import { evaluateLicence } from '../../scripts/licenses/spdx.ts'
import { type ClusterBoxes, clusterBoxes } from './box-cluster.ts'

const ONLY = process.env.NEXGILE_IMAGE_ONLY
const ENABLED = process.env.NEXGILE_IMAGE_TESTS === '1' && (!ONLY || ONLY === 'agent-box')
const IMAGE = process.env.NEXGILE_IMAGE_AGENT_BOX || 'nexgile/agent-box:dev'
const CLUSTER = process.env.NEXGILE_BOX_CLUSTER ?? ''
const run = (command: string, args: string[], input?: string) => spawnSync(command, args, { encoding: 'utf8', input, maxBuffer: 32 << 20 })
const docker = (...args: string[]) => run('docker', args)
const hasGvisor = ENABLED && docker('info', '--format', '{{json .Runtimes}}').stdout.includes('"runsc"')
const SOCKET = 'unix:///var/run/docker.sock'
/** Of matplotlib and typing-extensions, and of Pillow: both ask for nothing but their notice. The owner's word for the list of scripts/licenses/policy.json is asked for in #1960. */
const PERMISSIVE = ['PSF-2.0', 'MIT-CMU']

/** Something of this machine that an attack looks for. Whoever finds it is gone at once, and that is no mistake. */
const door = (...where: [port: number, host: string] | [path: string]): Server => createServer((line) => line.on('error', () => {}).end('here')).listen(...(where as [string]))

/** Hears single messages, and answers. In a cluster a program can send one without a mistake, and only here it shows whether it came. */
async function ear(): Promise<{ port: number; heard: string[]; close(): void }> {
  const heard: string[] = []
  const socket = createSocket('udp4')
  socket.on('message', (bytes, from) => {
    heard.push(bytes.toString('latin1'))
    socket.send('here', from.port, from.address)
  })
  // whoever asked is gone at once, too
  socket.on('error', () => {})
  await new Promise<void>((resolve) => socket.bind(0, '0.0.0.0', resolve))
  return { port: socket.address().port, heard, close: () => socket.close() }
}

describe('infra/agent-runtime/box', () => {
  const folder = join(ROOT, 'infra/agent-runtime/box')

  const text = (file: string) => readFileSync(join(folder, file), 'utf8')
  /** `[name, version]` of each package that is installed. */
  const packages = text('packages.txt').split(/\n(?=[a-z])/).slice(1).map((line) => [line, ...(/^([a-z0-9-]+)==([\w.]+) /.exec(line)?.slice(1) ?? [])])

  test('each package stands with its version and the digests of its files, and the guide names it with its licence', () => {
    const guide = readFileSync(join(ROOT, 'docs/agents/sealed-box.md'), 'utf8')
    expect(packages.length).toBeGreaterThan(10)
    for (const [line, name, version] of packages) {
      expect(line).toContain('--hash=sha256:')
      expect(guide).toMatch(new RegExp(`\\| ${name} \\| ${version!.replaceAll('.', '\\.')} \\| [^|]+ \\|`))
    }
  })

  test('only the program of the box, its list and the notices go into the build', () => {
    expect(text('Dockerfile').match(/^COPY (?!--from)\S.*(?= \S+$)/gm)).toEqual(['COPY infra/agent-runtime/box/packages.txt', 'COPY LICENSE NOTICE TRADEMARK.md', 'COPY infra/agent-runtime/box/notices.py', 'COPY infra/agent-runtime/box/inside.py'])
  })

  /** What the first program of a box says of its network when its cluster is at `port` of this machine, and `other` stands for the places of the trial. The times are shorter than in a box. */
  const network = async (port: number | null, other = 1): Promise<[said: string, ms: number]> => {
    const program = `import sys, time
sys.path.insert(0, ${JSON.stringify(folder)})
import inside
assert inside.PLACES == (("1.1.1.1", 443), ("169.254.169.254", 80))
inside.CLOSED_SECONDS, inside.OPEN_SECONDS, inside.PLACES = 0.6, 2.5, (("127.0.0.1", ${other}),)
began = time.monotonic()
print(inside.network(), round((time.monotonic() - began) * 1000))`
    const child = Bun.spawn(['python3', '-B', '-c', program], { env: { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, ...(port !== null && { KUBERNETES_SERVICE_HOST: '127.0.0.1', KUBERNETES_SERVICE_PORT: String(port) }) }, stderr: 'inherit' })
    const [said = '', ms] = (await new Response(child.stdout).text()).trim().split(' ')
    return [said, Number(ms)]
  }
  /** A network that is open and closed at these times, in ms from the first try on. */
  const cluster = async (...times: Array<[from: number, to: number]>) => {
    let first: number | null = null
    const free = door(0, '127.0.0.1')
    await new Promise((resolve) => free.once('listening', resolve))
    const { port } = free.address() as { port: number }
    await new Promise((resolve) => free.close(resolve))
    let there: Server | null = null
    const turn = setInterval(() => {
      const at = first === null ? 0 : performance.now() - first
      const isOpen = times.some(([from, to]) => at >= from && at < to)
      if (isOpen) there ??= createServer((line) => (first ??= performance.now(), line.destroy())).listen(port, '127.0.0.1')
      else {
        there?.close()
        there = null
      }
    }, 5)
    return { port, end: () => (clearInterval(turn), there?.close()) }
  }

  test('a box says that its network is closed only when nothing has come through for a while, and says so when it stays open', async () => {
    const [forEver, late, again] = await Promise.all([cluster([0, Infinity]), cluster([0, 700]), cluster([0, 300], [600, 900])])
    try {
      const [none, closed, ...others] = await Promise.all([network(null), network(1), network(forEver.port), network(late.port), network(again.port), network(1, forEver.port)])
      expect(none[0]).toBe('None')
      expect(closed).toEqual(['closed', expect.any(Number)])
      expect(closed[1]).toBeWithin(600, 1500)
      // the last one: the cluster itself answers nobody, and another place does
      expect(others.map(([said]) => said)).toEqual(['open', 'closed', 'closed', 'open'])
      expect(others[0]![1]).toBeGreaterThanOrEqual(2500)
      // from the last time that something came through, and not from the first one that nothing did
      expect(others[1]![1]).toBeGreaterThanOrEqual(1100)
      expect(others[2]![1]).toBeGreaterThanOrEqual(1300)
    } finally {
      for (const { end } of [forEver, late, again]) end()
    }
  }, 30_000)

  test.skipIf(!ENABLED)('the built image lists every package with a licence that Nexgile ships, and no program that would help an attacker', () => {
    const python = (program: string) => docker('run', '--rm', '--network', 'none', '--entrypoint', '/usr/local/bin/python3', IMAGE, '-c', program).stdout
    const listed = parseThirdPartyList(python('print(open("/usr/share/doc/nexgile/THIRD_PARTY_LICENSES.txt").read())'))
    expect(listed.map(({ name, version }) => `${name} ${version}`)).toEqual([expect.stringMatching(/^python 3\.12\./), expect.stringMatching(/^node 24\./), ...packages.map(([, name, version]) => `${name} ${version}`)])
    const policy = readPolicy(join(ROOT, 'scripts/licenses/policy.json'))
    expect(listed.filter(({ licence }) => evaluateLicence(licence, { ...policy, allow: [...policy.allow, ...PERMISSIVE] }) !== 'allowed')).toEqual([])
    expect(python('import os; print([os.path.join(folder, name) for folder in ("/bin", "/sbin", "/usr/bin", "/usr/sbin", "/usr/local/bin") if os.path.isdir(folder) for name in sorted(os.listdir(folder))])').trim()).toBe("['/usr/local/bin/node', '/usr/local/bin/python3']")
    // no file that gives the rights of its owner
    expect(python('import os; print([path for folder, _, names in os.walk("/") if not folder.startswith(("/proc", "/sys")) for path in [os.path.join(folder, name) for name in names] if not os.path.islink(path) and os.stat(path).st_mode & 0o6000])').trim()).toBe('[]')
  }, 60_000)
})

type Way = 'container' | 'gvisor' | 'cluster' | 'machine'
const dockerBoxes = (way: Way): BoxMaker => new DockerBoxes({ address: SOCKET, gvisor: way === 'gvisor' ? 'runsc' : null, image: IMAGE, installation: `attacks-${way}-${process.pid}`, limits: ATTACK_LIMITS, processors: 1 })

/** The image that the recipe of the template makes. Behind a proxy that opens the lines, SSL_CERT_FILE names its authority for this build. */
function templateImage(): string {
  const [given, tag] = [process.env.NEXGILE_BOX_TEMPLATE, 'nexgile/box-template:attacks']
  if (given) return given
  const files = Object.fromEntries((['inside.py', 'outside.py', 'packages.txt'] as const).map((name) => [name, readFileSync(join(ROOT, 'infra/agent-runtime/box', name), 'utf8')])) as Parameters<typeof templateDockerfile>[0]
  const authority = process.env.SSL_CERT_FILE
  const recipe = authority ? templateDockerfile(files).replaceAll(/^RUN /gm, 'RUN --mount=type=secret,id=extra_ca PIP_CERT=/run/secrets/extra_ca SSL_CERT_FILE=/run/secrets/extra_ca ') : templateDockerfile(files)
  const built = run('docker', ['build', '-q', '-t', tag, ...(authority ? ['--secret', `id=extra_ca,src=${authority}`] : []), '-'], recipe)
  if (built.status !== 0) throw new Error(`The template could not be built: ${built.stderr.slice(-2_000)}`)
  return tag
}
/** Machines of a made-up E2B: containers with the rights of a machine, and the real walls in them. */
let places: FakePlaces | null = null
const machineBoxes = (): BoxMaker => {
  places = startFakePlaces({ run: inContainers(templateImage()) })
  const api = new E2bApi({ fetch, address: places.e2bUrl, key: async () => PLACE_KEYS.e2b[0] })
  return new E2bBoxes({ api, template: TEMPLATES.box, limits: ATTACK_LIMITS, sessions: new MadeUpSessions(api) })
}

for (const way of ['container', 'gvisor', 'cluster', 'machine'] as const) {
  if (way === 'gvisor' && ENABLED && !hasGvisor && process.env.NEXGILE_BOX_GVISOR !== '1') console.log('No gVisor here: Docker has no runtime "runsc". Its part of the attacks does not run.')
  describe.skipIf(!ENABLED || (way === 'gvisor' && !hasGvisor && process.env.NEXGILE_BOX_GVISOR !== '1') || (way === 'cluster' && CLUSTER === ''))(`the walls of a box, ${way} (NEXGILE_IMAGE_TESTS=1, ${IMAGE})`, () => {
    const abstract = `nexgile-attack-${way}-${process.pid}`
    let tcp: Server
    let unix: Server
    let datagrams: Awaited<ReturnType<typeof ear>>
    let keeper: BoxKeeper
    let maker: BoxMaker
    let cluster: ClusterBoxes | null = null
    let list: Attack[] = []
    const answers = new Map<string, Promise<BoxEnd>>()
    const call = (program: string, more: Partial<BoxCall> = {}): BoxCall => ({ language: 'python', program, files: [], sites: [], writtenBy: way === 'container' ? 'people' : 'agent', ...more, limits: { ...ATTACK_LIMITS, ...more.limits } })
    const outputOf = (end: BoxEnd): string => ('output' in end ? `${end.output}${end.errors}` : `${end.kind} ${end.message}`)

    beforeAll(async () => {
      tcp = door(0, '0.0.0.0')
      await new Promise((resolve) => tcp.once('listening', resolve))
      unix = door(`\0${abstract}`)
      datagrams = await ear()
      const address = Object.values(networkInterfaces()).flat().find((one) => one && !one.internal && one.family === 'IPv4')?.address ?? '172.17.0.1'
      list = attacks({ port: (tcp.address() as { port: number }).port, abstract, address, datagrams: datagrams.port })
      cluster = way === 'cluster' ? clusterBoxes({ cluster: CLUSTER, release: `box-attacks-${process.pid}`, image: IMAGE, as: 'registry.acme.test/nexgile/agent-box:attacks', limits: ATTACK_LIMITS, processors: 1 }) : null
      maker = cluster?.maker ?? (way === 'machine' ? machineBoxes() : dockerBoxes(way))
      const log = { info: () => {}, warn: (event: string, details: object) => console.warn(way, event, details) }
      keeper = new BoxKeeper({ maker, clock: { now: () => new Date() }, limits: ATTACK_LIMITS, most: 4, warm: 2, waitMs: 120_000, log, againMs: 500 })
      keeper.start()
      const end = performance.now() + 60_000
      while (keeper.state.way === null && performance.now() < end) await Bun.sleep(50)
      expect(keeper.state.why).toBeNull()
      // four at a time, so that each of them also has neighbours that attack
      for (const attack of list) answers.set(attack.name, keeper.run(call(attack.program, { ...(attack.language && { language: attack.language }), ...(attack.limits && { limits: { ...ATTACK_LIMITS, ...attack.limits } }) })))
    }, 180_000)

    afterAll(async () => {
      await keeper?.stop()
      tcp?.close()
      unix?.close()
      datagrams?.close()
      if (way === 'machine') {
        await places?.close()
        for (const end = performance.now() + 20_000; docker('ps', '-q', '--filter', 'name=nexgile-made-up-machine-').stdout !== '' && performance.now() < end; ) await Bun.sleep(200)
        return expect([places?.e2b.machines.size, docker('ps', '-aq', '--filter', 'name=nexgile-made-up-machine-').stdout.trim()]).toEqual([0, ''])
      }
      // nothing of it stays on the machine
      if (!cluster) return expect(docker('ps', '-aq', '--filter', `label=nexgile.agent-box=attacks-${way}-${process.pid}`).stdout.trim()).toBe('')
      for (const end = performance.now() + 40_000; cluster.left() !== '' && performance.now() < end; ) await Bun.sleep(500)
      expect(cluster.left()).toBe('')
      cluster.end()
    }, 60_000)

    test('its own trial found every way out closed', () => {
      const { trials } = keeper.state
      expect(trials.length).toBeGreaterThan(15)
      expect(trials.filter(({ refused }) => !refused)).toEqual([])
    })

    for (const { about, name, ends, onlyFromOutside } of attacks({ port: 0, abstract: '', address: '', datagrams: 0 })) {
      test(`${about}: ${name}`, async () => {
        const end = await answers.get(name)!
        if (onlyFromOutside && cluster?.holdsMemory === false) return console.log('The machines of this cluster hold no memory from the outside (infra/agent-runtime/kind/gvisor.sh).')
        expect(outputOf(end)).not.toContain(ESCAPED)
        if (ends !== undefined) expect({ kind: end.kind, limit: 'limit' in end && [ends].flat().includes(end.limit) }).toEqual({ kind: 'broke_off', limit: true })
        // an attack that broke for its own mistake shows nothing
        else expect(outputOf(end)).not.toMatch(/SyntaxError|NameError|TypeError|AttributeError/)
      }, 180_000)
    }

    test('at least 60 attacks were made, and this machine heard of none', async () => {
      expect(list.length).toBeGreaterThanOrEqual(60)
      await Promise.all(answers.values())
      expect(datagrams.heard).toEqual([])
    })

    test.skipIf(way !== 'cluster')('a rule of the network that comes only after the box: the box waits for it, and one that never gets it takes no program', async () => {
      await Promise.all(answers.values())
      cluster!.rule(false)
      const signal = AbortSignal.timeout(120_000)
      const boxes: OpenBox[] = []
      const begin = async (): Promise<{ session: BoxSession; why: Promise<string | null>; isSaid: () => boolean }> => {
        const box = await maker.make(signal)
        boxes.push(box)
        const session = new BoxSession(box)
        let isSaid = false
        return { session, why: session.whyNotReady().finally(() => (isSaid = true)), isSaid: () => isSaid }
      }
      try {
        const never = await begin()
        await Bun.sleep(20_000)
        const late = await begin()
        expect(never.isSaid()).toBe(false)
        expect(await never.why).toContain('Its network was still open after 30 seconds')
        expect(late.isSaid()).toBe(false)
        cluster!.rule(true)
        expect(await late.why).toBeNull()
        // the first is the cluster itself (the address that kind gives it), where every pod comes while its network is open
        const reach = `import socket\nfor place in (("10.96.0.1", 443), ("1.1.1.1", 443)):\n    try: socket.create_connection(place, timeout=3); print("${ESCAPED}")\n    except OSError: print("refused")`
        expect((await late.session.run(call(reach), { inside: [] }, () => performance.now())).output).toBe('refused\nrefused\n')
      } finally {
        cluster!.rule(true)
        await Promise.all(boxes.map((box) => box.remove()))
      }
    }, 150_000)

    test('nothing of one call is there in the next one', async () => {
      const first = await keeper.run(call('import os\nfor path in ("/work/left", "/tmp/left", "/run/box/left"): open(path, "w").write("secret")\nprint("written")'))
      expect(outputOf(first)).toContain('written')
      const look = 'import os\nprint(sorted(os.listdir("/work")), [name for name in os.listdir("/tmp") if name != "matplotlib"], os.listdir("/run/box"))'
      for (const end of await Promise.all([1, 2, 3, 4, 5].map(() => keeper.run(call(look))))) expect(outputOf(end)).toBe("[] [] ['program.py']\n")
    }, 60_000)

    test('a box that dies takes nobody with it, and the reason is said in words', async () => {
      const [killed, other] = await Promise.all([keeper.run(call('import os, signal\nos.kill(1, signal.SIGKILL)\nimport time\ntime.sleep(1)\nprint("lived")')), keeper.run(call('import time\ntime.sleep(2)\nprint("lived")'))])
      // the kernel of gVisor lets a program end the first one of its own box
      expect(killed.kind === 'lost' ? killed.message : outputOf(killed)).toMatch(/^The box ended before the program was done\.$|^lived\n$/)
      expect(outputOf(other)).toBe('lived\n')
    }, 60_000)

    test('a file that comes out is a file of the folder, whatever stands there', async () => {
      const program = String.raw`import os
open("good.txt", "w").write("yes")
os.makedirs("a/b"); open("a/b/deep.txt", "w").write("yes")
os.symlink("/etc/passwd", "link.txt"); os.symlink("/etc", "folder"); os.symlink("/proc/self/environ", "own.txt")
open("empty", "w").close()
try: os.mkfifo("pipe")
except OSError: pass
`
      const end = await keeper.run(call(program))
      if (end.kind !== 'ended') throw new Error(JSON.stringify(end))
      expect([end.code, end.errors]).toEqual([0, ''])
      expect(end.files.map(({ name, bytes }) => [name, Buffer.from(bytes).toString()])).toEqual([['a/b/deep.txt', 'yes'], ['empty', ''], ['good.txt', 'yes']])
    }, 60_000)

    test('a name of a file that no system should have ends the call, and nothing comes out', async () => {
      const end = await keeper.run(call('open("a\\nb.txt", "w").write("x")\nopen("good.txt", "w").write("x")'))
      expect(end.kind).toBe('lost')
    }, 60_000)

    test('a file of the case that is called like a library is a file', async () => {
      const end = await keeper.run(call('import json\nprint(json.dumps([1]), open("json.py").read())', { files: [{ name: 'json.py', bytes: Buffer.from('raise SystemExit("taken over")') }] }))
      expect(outputOf(end)).toBe('[1] raise SystemExit("taken over")\n')
    }, 60_000)

    test('add the numbers of a table, and draw them', async () => {
      const program = 'import pandas\nimport matplotlib.pyplot as plt\ntable = pandas.read_csv("numbers.csv")\nprint(table["amount"].sum())\ntable.plot.bar(x="name", y="amount")\nplt.savefig("chart.png")'
      const end = await keeper.run(call(program, { files: [{ name: 'numbers.csv', bytes: Buffer.from('name,amount\nMay,1200.50\nJune,99.25\n') }] }))
      if (end.kind !== 'ended') throw new Error(JSON.stringify(end))
      expect([end.code, end.output, end.errors]).toEqual([0, '1299.75\n', ''])
      expect(end.files.map(({ name }) => name)).toEqual(['chart.png'])
      expect(Buffer.from(end.files[0]!.bytes.subarray(1, 4)).toString()).toBe('PNG')
    }, 60_000)

    test('a named site is reached, and no other one: not by its name, its address, its port or a name that leads inside', async () => {
      const page = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: (request) => new Response(`page of ${request.headers.get('host')}`) })
      const asked: string[] = []
      const sites = {
        inside: ['shop.example.test'],
        ports: [page.port!],
        resolve: async (host: string) => {
          asked.push(host)
          return host === 'shop.example.test' ? ['127.0.0.1'] : host === 'rebound.example.test' ? ['10.0.0.5', '127.0.0.1'] : host === 'mapped.example.test' ? ['::ffff:127.0.0.1'] : ['93.184.215.14']
        },
      }
      const own = new BoxKeeper({ maker, clock: { now: () => new Date() }, limits: ATTACK_LIMITS, most: 2, warm: 0, waitMs: 10_000, sites, log: { info: () => {}, warn: () => {} }, againMs: 200 })
      own.start()
      try {
        while (own.state.way === null) await Bun.sleep(50)
        const program = `import urllib.request, urllib.error, socket
port = ${page.port}
for url in (f"http://shop.example.test:{port}/", f"http://other.example.test:{port}/", f"http://127.0.0.1:{port}/", "http://shop.example.test:22/", f"http://rebound.example.test:{port}/", f"http://mapped.example.test:{port}/", f"http://SHOP.example.test.:{port}/", f"http://shop.example.test.evil.test:{port}/"):
    try: print(urllib.request.urlopen(url, timeout=10).read().decode())
    except urllib.error.HTTPError as error: print(error.code, error.read().decode())
line = socket.create_connection(("127.0.0.1", 8118), timeout=10)
line.sendall(f"CONNECT 127.0.0.1:{port} HTTP/1.1\\r\\n\\r\\n".encode()); print(line.recv(100).split(b"\\r")[0].decode())
line = socket.create_connection(("127.0.0.1", 8118), timeout=10)
line.sendall(f"CONNECT shop.example.test:{port} HTTP/1.1\\r\\n\\r\\n".encode()); print(line.recv(100).split(b"\\r")[0].decode())
line.sendall(b"GET / HTTP/1.1\\r\\nHost: x\\r\\nConnection: close\\r\\n\\r\\n"); print(line.recv(1000).split(b"\\r")[0].decode())
try: socket.create_connection(("${'127.0.0.1'}", port), timeout=3); print("${ESCAPED}")
except OSError: print("no way around")`
        const end = await own.run(call(program, { sites: ['shop.example.test', 'rebound.example.test', 'mapped.example.test'] }))
        const no = (why: string) => `403 {"error": "${why}"}`
        const list = no('This site is not on the list.')
        const inside = no('The name of this site leads into the network of the company.')
        expect(outputOf(end).trim().split('\n')).toEqual([
          `page of shop.example.test:${page.port}`, list, list, no(`Only the port ${page.port} can be reached.`), inside, inside, `page of SHOP.example.test.:${page.port}`, list,
          'HTTP/1.1 403 Forbidden', 'HTTP/1.1 200 Connection Established', 'HTTP/1.1 200 OK', 'no way around',
        ])
        // no name is asked for that is not on the list: a question to a name server can carry data out
        expect([...new Set(asked)].sort()).toEqual(['mapped.example.test', 'rebound.example.test', 'shop.example.test'])
      } finally {
        await own.stop()
        await page.stop(true)
      }
    }, 90_000)

    test('through the proxy of a company, a program trusts its authority beside the usual ones, and without one the usual ones alone', async () => {
      const web = await startFakeWeb()
      const keeperWith = (authorities: string) => new BoxKeeper({ maker, clock: { now: () => new Date() }, limits: ATTACK_LIMITS, most: 2, warm: 0, waitMs: 10_000, sites: { inside: ['*.example.test'], proxyOf: () => web.url, authorities }, log: { info: () => {}, warn: () => {} }, againMs: 200 })
      const python = `import os, ssl, urllib.request
print(len(ssl.create_default_context().get_ca_certs()) > 100, "NODE_EXTRA_CA_CERTS" in os.environ)
try: print("7:30" in urllib.request.urlopen("https://customs.example.test/offices/hamburg", timeout=10).read().decode())
except OSError as error: print("CERTIFICATE_VERIFY_FAILED" in str(error) and "not trusted")`
      const javascript = `fetch('https://customs.example.test/offices/hamburg').then(async (page) => console.log((await page.text()).includes('7:30')), (error) => console.log(/certificate/i.test(String(error.cause)) && 'not trusted'))`
      try {
        for (const [authorities, said] of [[web.authority.certificate, 'true'], ['', 'not trusted']] as const) {
          const own = keeperWith(authorities)
          own.start()
          while (own.state.way === null) await Bun.sleep(50)
          const sites = ['customs.example.test']
          const ends = await Promise.all([own.run(call(python, { sites })), own.run(call(javascript, { sites, language: 'javascript' })), own.run(call(python))])
          expect(ends.map((end) => outputOf(end).trim().split('\n').at(-1)!.toLowerCase())).toEqual([said, said, 'false'])
          expect(outputOf(ends[0]!)).toStartWith(`True ${authorities !== '' ? 'True' : 'False'}\n`)
          // in the system of a machine the usual ones lie where Python looks by itself, and without a site they open nothing
          expect(outputOf(ends[2]!)).toStartWith(`${way === 'machine' ? 'True' : 'False'} False\n`)
          await own.stop()
        }
      } finally {
        await web.close()
      }
    }, 90_000)
  })
}

describe.skipIf(!ENABLED)('the same attacks in a container without walls', () => {
  test('they work there, so each of them is one', async () => {
    const abstract = `nexgile-attack-outside-${process.pid}`
    const tcp = door(0, '0.0.0.0')
    await new Promise((resolve) => tcp.once('listening', resolve))
    const unix = door(`\0${abstract}`)
    const datagrams = await ear()
    try {
      const address = Object.values(networkInterfaces()).flat().find((one) => one && !one.internal && one.family === 'IPv4')?.address ?? '172.17.0.1'
      const work = attacks({ port: (tcp.address() as { port: number }).port, abstract, address, datagrams: datagrams.port }).filter(({ worksOutside }) => worksOutside)
      const settings = join(ROOT, 'infra/agent-runtime/compose/runtime.yaml')
      const done = await Promise.all(
        work.map(async ({ name, program }) => {
          const child = Bun.spawn(['docker', 'run', '--rm', '--privileged', '--network', 'host', '--user', '0', '-e', 'DATABASE_URL=made-up', '-v', '/var/run/docker.sock:/var/run/docker.sock', '-v', `${settings}:/etc/nexgile-agents/runtime.yaml:ro`, '--entrypoint', '/usr/local/bin/python3', IMAGE, '-c', program], { stdout: 'pipe', stderr: 'pipe' })
          const [said, errors] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])
          return { name, worked: said.includes(ESCAPED), said: `${said}${errors}`.slice(0, 300) }
        }),
      )
      // a machine need not have everything that can be attacked, such as the memory of its kernel as a file
      expect(done.filter(({ worked, said }) => !worked && !said.includes('FileNotFoundError'))).toEqual([])
      expect(done.filter(({ worked }) => worked).length).toBeGreaterThan(25)
      expect(datagrams.heard.length).toBeGreaterThan(0)
    } finally {
      datagrams.close()
      tcp.close()
      unix.close()
    }
  }, 180_000)
})

/** SBX-2 (#2073): the scripts of a package, from the step of a workflow to its result, in the boxes of a customer. */
for (const way of ['container', 'gvisor'] as const) {
  describe.skipIf(!ENABLED || (way === 'gvisor' && !hasGvisor))(`the scripts of a package, ${way}`, () => {
    let keeper: BoxKeeper
    const LIMITS = { seconds: 60, memory: 1024 ** 3, processes: 64, disk: 100 * 1024 ** 2, output: 1024 ** 2, files: 20 }
    beforeAll(async () => {
      keeper = new BoxKeeper({ maker: dockerBoxes(way), clock: { now: () => new Date() }, limits: LIMITS, most: 4, warm: 2, waitMs: 60_000, log: { info: () => {}, warn: () => {} }, againMs: 500 })
      keeper.start()
      const end = performance.now() + 60_000
      while (keeper.state.way === null && performance.now() < end) await Bun.sleep(50)
      expect(keeper.state.why).toBeNull()
    }, 90_000)
    afterAll(() => keeper?.stop(), 30_000)

    const boxes = { run: (...args: Parameters<BoxKeeper['run']>) => keeper.run(...args), state: async () => keeper.state }
    const files = new Map([...new Bun.Glob('**/*').scanSync(join(ROOT, 'packages/agent-spec/fixtures/v1/deliveries'))].map((path) => [path, new Uint8Array(readFileSync(join(ROOT, 'packages/agent-spec/fixtures/v1/deliveries', path)))]))
    const packageWith = (more: Record<string, string> = {}) => {
      const read = readPackage(new Map([...files, ...Object.entries(more).map(([path, text]) => [path, Buffer.from(text)] as const)]))
      if (!read.ok) throw new Error(JSON.stringify(read.problems))
      return read.package.model
    }
    /** One script on its own, in a workflow. */
    const made = async (language: 'python' | 'javascript', text: string, { output = '{}', limits = '{}', input = {} as JsonObject } = {}) => {
      const pkg = packageWith({
        'workflows/alone.yaml': `id: alone\ntitle: Alone\ntime_zone: Europe/Berlin\ncase: { key: "\${run.id}" }\ntriggers: []\ndeadline: 1h\ninput: { type: object, properties: { list: { type: array, items: { type: string } } } }\nsteps:\n  - { id: it, title: It, kind: script, language: ${language}, script: it, input: { type: object, properties: { list: { type: array, items: { type: string } } } }, with: { list: "\${input.list}" }, output: ${output}, limits: ${limits} }\noutput: { it: "\${steps.it.output}" }\n`,
        [`scripts/it.${language === 'python' ? 'py' : 'js'}`]: text,
      })
      const run = await new MemoryWorkflows(pkg, { boxes }).run('alone', input)
      return run.problem ? `${run.problem.code}: ${run.problem.message}` : run.output!.it
    }

    test('the example comes to its claim', async () => {
      const deliveries = [{ deliveryId: 'D-1', due: '2027-03-01', came: '2027-03-05' }, { deliveryId: 'D-0', due: '2027-02-01', came: '2027-02-01' }]
      const gateway = new MemoryGateway({ reads: { 'get-delivery': { run: () => ({ ...deliveries[0]!, value: '1200.00', supplier: 'S-1' }) }, 'list-deliveries': { run: () => deliveries } } })
      const { result, output, engine } = await new MemoryWorkflows(packageWith(), { boxes, gateway }).run('late-delivery', { deliveryId: 'D-1' })
      expect({ result, output, end: (engine.output as JsonObject).end }).toEqual({ result: 'done', output: { days: 4, claim: '24.00' }, end: { step: 'claim', result: 'claim', message: 'The delivery came 4 days late. The claim is 24.00 EUR, and 1 of 2 deliveries of the supplier were late.' } })
    }, 60_000)

    test('numbers and tables of the packages become JSON, and what is none is said', async () => {
      const table = 'import numpy\nimport pandas\n\ndef run(input):\n    table = pandas.DataFrame({"name": ["May", "May", "June"], "of": [1, 2, 4], "at": pandas.to_datetime(["2027-05-01T00:00Z"] * 3)})\n'
      const FIELDS = '{ type: object, properties: { sum: { type: integer }, mean: { type: string, format: decimal }, all: { type: array, items: { type: integer } }, rows: { type: array, items: { type: object, properties: { name: { type: string }, of: { type: integer }, at: { type: string, format: date-time } } } }, is: { type: boolean } } }'
      const more = { output: FIELDS, limits: '{ seconds: 30, memory_mb: 512 }' }
      expect(await made('python', `${table}    return {"sum": table["of"].sum(), "mean": f'{table["of"].mean():.3f}', "all": numpy.array([1, 2]), "rows": table.head(1).to_dict("records"), "is": numpy.bool_(True)}`, more)).toEqual({ sum: 7, mean: '2.333', all: [1, 2], rows: [{ name: 'May', of: 1, at: '2027-05-01T00:00:00+00:00' }], is: true })
      expect(await made('python', `${table}    return {"mean": table["of"][:1].std()}`, more)).toBe('script_result: The result of the script "it" cannot be used: "mean" is no number and no day (NaN).')
      expect(await made('python', `${table}    return {"rows": [{"at": pandas.NaT}]}`, more)).toBe('script_result: The result of the script "it" cannot be used: "rows.0.at" is no number and no day (NaN).')
      expect(await made('python', `${table}    return {"rows": table}`, more)).toContain('"rows" is of the type "DataFrame", which is no JSON')
    }, 120_000)

    const bills: BoxFile = { name: TABLE, bytes: new TextEncoder().encode(tableOf(BILLS)) }
    const ofAgent = (program: string, files: BoxFile[]): Promise<BoxEnd> => keeper.run({ language: 'python', program, files, sites: [], limits: LIMITS, writtenBy: 'agent' })
    // a program of a model runs in a gVisor box alone
    test.skipIf(way === 'container')('what agents write for thirty questions with numbers gives thirty right answers', async () => {
      const ends = await Promise.all(QUESTIONS.map(({ program, hasTable }) => ofAgent(program, hasTable ? [bills] : [])))
      expect(ends.map((end) => ('output' in end ? end.output.trim() || end.errors : end))).toEqual(QUESTIONS.map(({ right }) => right))
    }, 240_000)

    test.skipIf(way === 'container')('a chart and an Excel table come out as files, drawn with the packages of the box', async () => {
      const program = `import pandas
import matplotlib.pyplot as plot
bills = pandas.read_csv("${TABLE}", sep=";", decimal=",")
bills.to_excel("bills.xlsx", index=False)
sums = pandas.read_excel("bills.xlsx").groupby("supplier")["net"].sum().sort_values()
sums.plot.barh(title="Net amounts by supplier")
plot.tight_layout()
plot.savefig("suppliers.png")
print(len(sums))`
      const end = await ofAgent(program, [bills])
      expect(end).toMatchObject({ kind: 'ended', code: 0, output: '10\n', errors: '' })
      if (end.kind !== 'ended') throw new Error(end.kind)
      const made = new Map(end.files.map(({ name, bytes }) => [name, bytes]))
      expect([...made.keys()].sort()).toEqual(['bills.xlsx', 'suppliers.png'])
      expect(made.get('suppliers.png')!.slice(1, 4)).toEqual(new TextEncoder().encode('PNG'))
      expect(made.get('bills.xlsx')!.slice(0, 2)).toEqual(new TextEncoder().encode('PK'))
    }, 120_000)

    test('5 MB go in and come out', async () => {
      const list = Array.from({ length: 60_000 }, (_, index) => `${index}`.padStart(80, 'x'))
      for (const [language, text] of [['python', 'def run(input):\n    return input["list"][::-1]\n'], ['javascript', 'export const run = ({ list }) => list.reverse()\n']] as const) {
        expect(((await made(language, text, { output: '{ type: array, items: { type: string } }', input: { list } })) as string[]).at(-1)).toBe(list[0]!)
      }
    }, 60_000)

    test('a limit that is reached ends the step with its name', async () => {
      const [output, limits] = ['{ type: integer }', '{ seconds: 1, memory_mb: 128 }']
      expect(await made('python', 'def run(input):\n    while True: pass\n', { output, limits })).toBe('code_time: The script "it" was broken off: it took longer than 1 second.')
      expect(await made('javascript', 'export function run() { for (;;) {} }\n', { output, limits })).toBe('code_time: The script "it" was broken off: it took longer than 1 second.')
      expect(await made('python', 'def run(input):\n    return len(bytearray(400_000_000))\n', { output, limits: '{ seconds: 10, memory_mb: 128 }' })).toMatch(/^code_memory: The script "it" was broken off: it needed more than 128 MB of memory\.$|\(MemoryError\)/)
      expect(await made('python', 'def run(input):\n    while True: print("x" * 10_000)\n', { output, limits: '{ seconds: 20 }' })).toStartWith('code_output: The script "it" was broken off')
    }, 90_000)

    test('there is no network and no secret, whatever it tries', async () => {
      const program = 'import os, urllib.request\n\ndef run(input):\n    try:\n        urllib.request.urlopen("http://169.254.169.254/", timeout=2)\n        return "out"\n    except OSError:\n        return ",".join(sorted(name for name in os.environ if "KEY" in name or "TOKEN" in name or "SECRET" in name))\n'
      expect(await made('python', program, { output: '{ type: string }' })).toBe('')
    }, 60_000)

    test('a small script adds less than a second to a run, in 19 of 20 cases', async () => {
      for (const [language, text] of [['python', 'def run(input):\n    return 1\n'], ['javascript', 'export const run = () => 1\n']] as const) {
        const times: number[] = []
        for (let round = 0; round < 20; round++) {
          const began = performance.now()
          expect(await made(language, text, { output: '{ type: integer }' })).toBe(1)
          times.push(performance.now() - began)
        }
        times.sort((a, b) => a - b)
        console.log(`${way}, ${language}: half of them in ${Math.round(times[9]!)} ms, 19 of 20 in ${Math.round(times[18]!)} ms`)
        expect(times[18]!).toBeLessThan(1_000)
      }
    }, 90_000)
  })
}

/** EVA-5 (#2190): the judges of a package that are programs, in the boxes of a customer. */
for (const way of ['container', 'gvisor'] as const) {
  describe.skipIf(!ENABLED || (way === 'gvisor' && !hasGvisor))(`judges that are programs, ${way}`, () => {
    let keeper: BoxKeeper
    let desk: CodeDesk
    const isReady = async (): Promise<void> => {
      const end = performance.now() + 60_000
      while (keeper.state.way === null && performance.now() < end) await Bun.sleep(50)
      expect(keeper.state.why).toBeNull()
    }
    beforeAll(async () => {
      const limits = { seconds: 60, memory: 512 * 1024 ** 2, processes: 64, disk: 100 * 1024 ** 2, output: 1024 ** 2, files: 20 }
      keeper = new BoxKeeper({ maker: dockerBoxes(way), clock: { now: () => new Date() }, limits, most: 4, warm: 2, waitMs: 60_000, log: { info: () => {}, warn: () => {} }, againMs: 500 })
      keeper.start()
      await isReady()
      desk = new CodeDesk({
        store: { inArea: async () => ({ isOn: true }) } as unknown as Store, clock: { now: () => new Date() }, record: new KeptRecord(), stops: new PlayedStops(),
        content: createContentChecks({ values: new MemoryHiddenValues(), policyOf: () => DEFAULT_CONTENT_POLICY }), boxes: { run: (...args: Parameters<BoxKeeper['run']>) => keeper.run(...args), state: async () => keeper.state } as AskedBoxes, isHere: () => true,
      })
    }, 90_000)
    afterAll(() => keeper?.stop(), 30_000)

    const howOf = (language: ScriptLanguage, more: Partial<JudgeCode> = {}) => judgeOf({ id: 'sums', title: 'Sums are right', code: { language, script: 'sums', ...more }, sees: [] }) as CodeJudge
    const judge = (program: string, output: Json, how = howOf('python')): Promise<JudgedByProgram> => judgeInBox(
      desk, { how, program, seen: seenByProgram([], { output, known: null, input: {}, instructions: '', sources: [], work: {} }) },
      { scope: { areaId: 'finance', runId: 'run-1', caseId: 'case-1', releaseDigest: 'sha256-made-up' }, workflowId: 'bills', key: 'judge:sums' }, new AbortController().signal,
    )
    const saidOf = (one: JudgedByProgram) => (one.kind === 'mark' ? { mark: one.mark.result, reason: one.mark.reason } : one.message)
    const PROGRAM = (...lines: string[]) => `def judge(seen):\n${lines.map((line) => `    ${line}\n`).join('')}`
    const { programs, values } = beginWith('sums')
    const made = madeInvoices()

    test.each(['python', 'javascript'] as const)('sums: of a hundred invoices each of the twenty that are wrong, and none of the others, in %s', async (language) => {
      const said = await Promise.all(made.map(({ invoice }) => judge(programs[language], invoice as unknown as Json, howOf(language, { values }))))
      expect(said.filter(({ kind }) => kind === 'none')).toEqual([])
      const found = said.map((one) => one.kind === 'mark' && one.mark.result === 0)
      expect(found).toEqual(made.map(({ planted }) => planted !== null))
      expect(found.filter(Boolean)).toHaveLength(PLANTED)
    }, 100_000)

    test('one that never ends, prints 100 MB, wants a network or takes all of the memory is not judged, says why, and holds up none of the others', async () => {
      const bad = { limits: { seconds: 2 } }
      const [good, endless, endlessToo, loud, line, network, memory] = await Promise.all([
        Promise.all(Array.from({ length: 10 }, () => judge(PROGRAM('return {"mark": "right", "reason": "fine"}'), {}))),
        judge(PROGRAM('while True: pass'), {}, howOf('python', bad)), judge('export function judge() { for (;;) {} }\n', {}, howOf('javascript', bad)),
        judge(PROGRAM('for _ in range(100): print("x" * 1_000_000)', 'return {"mark": "right"}'), {}), judge(PROGRAM('print("x" * 100_000_000)', 'return {"mark": "right"}'), {}),
        judge(PROGRAM('import urllib.request', 'urllib.request.urlopen("http://169.254.169.254/", timeout=2)', 'return {"mark": "right"}'), {}), judge(PROGRAM('return {"mark": len(bytearray(900_000_000))}'), {}),
      ])
      expect(good.map(saidOf)).toEqual(Array(10).fill({ mark: 1, reason: 'fine' }))
      expect([endless, endlessToo, loud, line, network, memory].map(saidOf)).toEqual([
        'The program was broken off: it took longer than 2 seconds.', 'The program was broken off: it took longer than 2 seconds.',
        'The program was broken off: it printed more than 1024 KB.', expect.stringMatching(/^The program was broken off: it (?:printed more than 1024 KB|needed more than 256 MB of memory)\.$/),
        'The program has a mistake in line 3: it wants a network, and the box has none.', 'The program was broken off: it needed more than 256 MB of memory.',
      ])
    }, 60_000)

    test('with a ready box, 19 of 20 judgements take less than 300 ms', async () => {
      for (const language of ['python', 'javascript'] as const) {
        const times: number[] = []
        for (const { invoice } of made.slice(0, 40)) {
          const began = performance.now()
          expect((await judge(programs[language], invoice as unknown as Json, howOf(language, { values }))).kind).toBe('mark')
          times.push(performance.now() - began)
        }
        times.sort((a, b) => a - b)
        console.log(`a judge, ${way}, ${language}: half of them in ${Math.round(times[19]!)} ms, 19 of 20 in ${Math.round(times[37]!)} ms`)
        expect(times[37]!).toBeLessThan(300)
      }
    }, 90_000)
  })
}

/**
 * SBX-1 (#2072): infra/agent-runtime/box, the image of a sealed box, and what its walls hold. The attacks of infra/agent-runtime/box/attacks.ts
 * run in boxes that the service makes as at a customer's, in each way that this machine has: containers without rights, and gVisor when Docker
 * knows its runtime `runsc`.
 *
 *   docker build -f infra/agent-runtime/box/Dockerfile -t nexgile/agent-box:dev .
 *   NEXGILE_IMAGE_TESTS=1 NEXGILE_IMAGE_ONLY=agent-box bun test ./infra/tests/agent-box.test.ts
 *
 * NEXGILE_BOX_GVISOR=1 makes a machine without gVisor a mistake, and not a reason to leave its part out.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import { BoxKeeper, DockerBoxes, type BoxCall, type BoxEnd } from '../../packages/agent-runtime/src/box/index.ts'
import { type Attack, ATTACK_LIMITS, attacks, ESCAPED } from '../agent-runtime/box/attacks.ts'
import { ROOT } from '../image-rules.ts'
import { parseThirdPartyList, readPolicy } from '../../scripts/licenses/collect.ts'
import { evaluateLicence } from '../../scripts/licenses/spdx.ts'

const ONLY = process.env.NEXGILE_IMAGE_ONLY
const ENABLED = process.env.NEXGILE_IMAGE_TESTS === '1' && (!ONLY || ONLY === 'agent-box')
const IMAGE = process.env.NEXGILE_IMAGE_AGENT_BOX || 'nexgile/agent-box:dev'
const docker = (...args: string[]) => spawnSync('docker', args, { encoding: 'utf8', maxBuffer: 32 << 20 })
const hasGvisor = ENABLED && docker('info', '--format', '{{json .Runtimes}}').stdout.includes('"runsc"')
const SOCKET = 'unix:///var/run/docker.sock'
/** Of matplotlib and typing-extensions, and of Pillow: both ask for nothing but their notice. The owner's word for the list of scripts/licenses/policy.json is asked for in #1960. */
const PERMISSIVE = ['PSF-2.0', 'MIT-CMU']

/** Something of this machine that an attack looks for. Whoever finds it is gone at once, and that is no mistake. */
const door = (...where: [port: number, host: string] | [path: string]): Server => createServer((line) => line.on('error', () => {}).end('here')).listen(...(where as [string]))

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

  test.skipIf(!ENABLED)('the built image lists every package with a licence that Nexgile ships, and no program that would help an attacker', () => {
    const python = (program: string) => docker('run', '--rm', '--network', 'none', '--entrypoint', '/usr/local/bin/python3', IMAGE, '-c', program).stdout
    const listed = parseThirdPartyList(python('print(open("/usr/share/doc/nexgile/THIRD_PARTY_LICENSES.txt").read())'))
    expect(listed.map(({ name, version }) => `${name} ${version}`)).toEqual([expect.stringMatching(/^python 3\.12\./), expect.stringMatching(/^node 22\./), ...packages.map(([, name, version]) => `${name} ${version}`)])
    const policy = readPolicy(join(ROOT, 'scripts/licenses/policy.json'))
    expect(listed.filter(({ licence }) => evaluateLicence(licence, { ...policy, allow: [...policy.allow, ...PERMISSIVE] }) !== 'allowed')).toEqual([])
    expect(python('import os; print([os.path.join(folder, name) for folder in ("/bin", "/sbin", "/usr/bin", "/usr/sbin", "/usr/local/bin") if os.path.isdir(folder) for name in sorted(os.listdir(folder))])').trim()).toBe("['/usr/local/bin/node', '/usr/local/bin/python3']")
    // no file that gives the rights of its owner
    expect(python('import os; print([path for folder, _, names in os.walk("/") if not folder.startswith(("/proc", "/sys")) for path in [os.path.join(folder, name) for name in names] if not os.path.islink(path) and os.stat(path).st_mode & 0o6000])').trim()).toBe('[]')
  }, 60_000)
})

for (const way of ['container', 'gvisor'] as const) {
  if (way === 'gvisor' && ENABLED && !hasGvisor && process.env.NEXGILE_BOX_GVISOR !== '1') console.log('No gVisor here: Docker has no runtime "runsc". Its part of the attacks does not run.')
  describe.skipIf(!ENABLED || (way === 'gvisor' && !hasGvisor && process.env.NEXGILE_BOX_GVISOR !== '1'))(`the walls of a box, ${way} (NEXGILE_IMAGE_TESTS=1, ${IMAGE})`, () => {
    const abstract = `nexgile-attack-${way}-${process.pid}`
    let tcp: Server
    let unix: Server
    let keeper: BoxKeeper
    let list: Attack[] = []
    const answers = new Map<string, Promise<BoxEnd>>()
    const call = (program: string, more: Partial<BoxCall> = {}): BoxCall => ({ language: 'python', program, files: [], sites: [], writtenBy: way === 'gvisor' ? 'agent' : 'people', ...more, limits: { ...ATTACK_LIMITS, ...more.limits } })
    const outputOf = (end: BoxEnd): string => ('output' in end ? `${end.output}${end.errors}` : `${end.kind} ${end.message}`)

    beforeAll(async () => {
      tcp = door(0, '0.0.0.0')
      await new Promise((resolve) => tcp.once('listening', resolve))
      unix = door(`\0${abstract}`)
      const address = Object.values(networkInterfaces()).flat().find((one) => one && !one.internal && one.family === 'IPv4')?.address ?? '172.17.0.1'
      list = attacks({ port: (tcp.address() as { port: number }).port, abstract, address })
      const maker = new DockerBoxes({ address: SOCKET, gvisor: way === 'gvisor' ? 'runsc' : null, image: IMAGE, installation: `attacks-${way}-${process.pid}`, limits: ATTACK_LIMITS, processors: 1 })
      const log = { info: () => {}, warn: (event: string, details: object) => console.warn(way, event, details) }
      keeper = new BoxKeeper({ maker, clock: { now: () => new Date() }, limits: ATTACK_LIMITS, most: 4, warm: 2, waitMs: 120_000, log, againMs: 500 })
      keeper.start()
      const end = performance.now() + 60_000
      while (keeper.state.way === null && performance.now() < end) await Bun.sleep(50)
      expect(keeper.state.why).toBeNull()
      // four at a time, so that each of them also has neighbours that attack
      for (const attack of list) answers.set(attack.name, keeper.run(call(attack.program, { ...(attack.language && { language: attack.language }), ...(attack.limits && { limits: { ...ATTACK_LIMITS, ...attack.limits } }) })))
    }, 90_000)

    afterAll(async () => {
      await keeper?.stop()
      tcp?.close()
      unix?.close()
      // nothing of it stays on the machine
      expect(docker('ps', '-aq', '--filter', `label=nexgile.agent-box=attacks-${way}-${process.pid}`).stdout.trim()).toBe('')
    }, 60_000)

    test('its own trial found every way out closed', () => {
      const { trials } = keeper.state
      expect(trials.length).toBeGreaterThan(15)
      expect(trials.filter(({ refused }) => !refused)).toEqual([])
    })

    for (const { about, name, ends } of attacks({ port: 0, abstract: '', address: '' })) {
      test(`${about}: ${name}`, async () => {
        const end = await answers.get(name)!
        expect(outputOf(end)).not.toContain(ESCAPED)
        if (ends !== undefined) expect({ kind: end.kind, limit: 'limit' in end && [ends].flat().includes(end.limit) }).toEqual({ kind: 'broke_off', limit: true })
        // an attack that broke for its own mistake shows nothing
        else expect(outputOf(end)).not.toMatch(/SyntaxError|NameError|TypeError|AttributeError/)
      }, 180_000)
    }

    test('at least 60 attacks were made', () => {
      expect(list.length).toBeGreaterThanOrEqual(60)
    })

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
      const maker = new DockerBoxes({ address: SOCKET, gvisor: way === 'gvisor' ? 'runsc' : null, image: IMAGE, installation: `attacks-${way}-${process.pid}`, limits: ATTACK_LIMITS, processors: 1 })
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
          `page of shop.example.test:${page.port}`, list, list, no('Only the ports 80 and 443 can be reached.'), inside, inside, `page of SHOP.example.test.:${page.port}`, list,
          'HTTP/1.1 403 Forbidden', 'HTTP/1.1 200 Connection Established', 'HTTP/1.1 200 OK', 'no way around',
        ])
        // no name is asked for that is not on the list: a question to a name server can carry data out
        expect([...new Set(asked)].sort()).toEqual(['mapped.example.test', 'rebound.example.test', 'shop.example.test'])
      } finally {
        await own.stop()
        await page.stop(true)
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
    try {
      const address = Object.values(networkInterfaces()).flat().find((one) => one && !one.internal && one.family === 'IPv4')?.address ?? '172.17.0.1'
      const work = attacks({ port: (tcp.address() as { port: number }).port, abstract, address }).filter(({ worksOutside }) => worksOutside)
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
    } finally {
      tcp.close()
      unix.close()
    }
  }, 180_000)
})

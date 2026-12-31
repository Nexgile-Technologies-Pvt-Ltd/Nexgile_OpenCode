/**
 * TOL-4 (#2153): infra/agent-runtime/workbench, the computer on which an agent works with a shell. The workbenches are made by the service as at a
 * customer's, in boxes with a kernel of their own, and the attacks of infra/agent-runtime/workbench/attacks.ts run in them. The made-up web counts what
 * arrives at an address outside of the list, and the made-up mirror every name that it is asked for.
 *
 *   for one in general python node java; do docker build -f infra/agent-runtime/workbench/Dockerfile --build-arg TOOLS=$one -t nexgile/agent-workbench-$one:dev .; done
 *   NEXGILE_IMAGE_TESTS=1 NEXGILE_IMAGE_ONLY=agent-workbench bun test ./infra/tests/agent-workbench.test.ts
 *
 * NEXGILE_IMAGE_ONLY=agent-workbench-node looks at one of the four. NEXGILE_BOX_CLUSTER=<name of a cluster of kind> tries the attacks in pods of it as well
 * (docs/agents/sealed-box.md says how to make one).
 * NEXGILE_BOX_GVISOR=1 makes a machine without gVisor a mistake, and not a reason to leave its part out. The driver itself, bench.py, is tested without
 * a box in packages/agent-runtime/src/box/__tests__/benches.test.ts.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { networkInterfaces, tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipSync } from 'fflate'
import { BenchKeeper, BoxKeeper, type BoxMaker, DockerBoxes, RemoteBoxes, serveBoxes } from '../../packages/agent-runtime/src/box/index.ts'
import type { BenchAsk, BenchCall, Benches, BenchImage, BenchLook, BenchNet, BenchSaid, PackageSource } from '../../packages/agent-runtime/src/contracts/index.ts'
import { benchAttacks, ESCAPED } from '../agent-runtime/workbench/attacks.ts'
import { type FakeWeb, startFakeWeb } from '../dev/fake-web.ts'
import { OUTSIDE } from '../dev/fake-web/pages.ts'
import { PORTAL } from '../dev/fake-web/portal.ts'
import { ROOT } from '../image-rules.ts'
import { type ClusterBoxes, clusterBoxes } from './box-cluster.ts'

const ONLY = process.env.NEXGILE_IMAGE_ONLY
const ENABLED = process.env.NEXGILE_IMAGE_TESTS === '1' && (!ONLY || ONLY.startsWith('agent-workbench'))
const IMAGES: Record<BenchImage, string> = {
  general: process.env.NEXGILE_IMAGE_AGENT_WORKBENCH_GENERAL || 'nexgile/agent-workbench-general:dev', python: process.env.NEXGILE_IMAGE_AGENT_WORKBENCH_PYTHON || 'nexgile/agent-workbench-python:dev',
  node: process.env.NEXGILE_IMAGE_AGENT_WORKBENCH_NODE || 'nexgile/agent-workbench-node:dev', java: process.env.NEXGILE_IMAGE_AGENT_WORKBENCH_JAVA || 'nexgile/agent-workbench-java:dev',
}
const docker = (...args: string[]) => spawnSync('docker', args, { encoding: 'utf8', maxBuffer: 32 << 20 })
const hasGvisor = ENABLED && docker('info', '--format', '{{json .Runtimes}}').stdout.includes('"runsc"')
const has = Object.fromEntries((Object.keys(IMAGES) as BenchImage[]).map((image) => [image, ENABLED && (!ONLY || ONLY === 'agent-workbench' || ONLY === `agent-workbench-${image}`) && docker('image', 'inspect', IMAGES[image]).status === 0])) as Record<BenchImage, boolean>
const MB = 1024 * 1024
const MOST = { seconds: 3000, memory: 2048 * MB, processes: 1024, disk: 2048 * MB, output: 256 * 1024, files: 50 }
const CLUSTER = process.env.NEXGILE_BOX_CLUSTER ?? ''
const KEY = 'made-up-key-of-a-test-0123456789abcdef'
const INSIDE = 'inside.example.test'
const MIRROR = 'https://registry.example.test'
/** The name of the image in a cluster. */
const AS = 'registry.acme.test/nexgile/agent-workbench-general:attacks'
const LOGIN = { name: 'login-of-the-mirror', password: 'made-up' } // gitleaks:allow: a test value, not a secret (OPS-05)
if (ENABLED && !hasGvisor && process.env.NEXGILE_BOX_GVISOR !== '1') console.log('No gVisor here: Docker has no runtime "runsc". There are no workbenches without it, so only their images are looked at.')

describe('the images of the workbench', () => {
  const dockerfile = readFileSync(join(ROOT, 'infra/agent-runtime/workbench/Dockerfile'), 'utf8')

  test('only the programs of the box and the notices go into the build', () => {
    expect(dockerfile.match(/^COPY (?!--from)\S.*(?= \S+$)/gm)).toEqual(['COPY LICENSE NOTICE TRADEMARK.md', 'COPY infra/agent-runtime/box/inside.py infra/agent-runtime/workbench/bench.py infra/agent-runtime/workbench/maven.xml'])
  })

  test.each(Object.entries(IMAGES))('%s has its tools and its notices, and no program that gives the rights of its owner', (name, image) => {
    if (!has[name as BenchImage]) return expect(ENABLED && ONLY === `agent-workbench-${name}`).toBe(false)
    const sh = (command: string) => docker('run', '--rm', '--network', 'none', '--entrypoint', '/bin/bash', image, '-c', command).stdout.trim()
    const tools: Record<string, string> = { general: 'git jq rg curl unzip sqlite3 patch make', python: 'python3 pip git', node: 'node npm npx git', java: 'java javac mvn git' }
    expect(sh(`for one in ${tools[name]}; do command -v $one > /dev/null || echo no $one; done`)).toBe('')
    expect(sh('find / -xdev -perm /6000 -type f')).toBe('')
    // a PostgreSQL that the tests of a repository bring with them starts only for somebody with a name
    expect(sh('id -u; id -un; pwd')).toBe('65531\nagent\n/work')
    const notices = sh('cat /usr/share/doc/nexgile/THIRD_PARTY_LICENSES.txt')
    expect(notices.length).toBeGreaterThan(5_000)
    expect(notices).toContain('git')
  }, 60_000)
})

for (const way of ['gvisor', 'cluster'] as const) {
describe.skipIf(!has.general || (way === 'gvisor' ? !hasGvisor && process.env.NEXGILE_BOX_GVISOR !== '1' : CLUSTER === ''))(`a workbench in a box with a kernel of its own, ${way}`, () => {
  let cluster: ClusterBoxes | null = null
  let web: FakeWeb
  let benches: Benches
  let service: ReturnType<typeof serveBoxes>
  let page: ReturnType<typeof Bun.serve>
  const mirrored: Array<{ url: string; login: string | null }> = []
  const installation = `workbench-${way}-${process.pid}`
  const address = Object.values(networkInterfaces()).flat().find((one) => one && !one.internal && one.family === 'IPv4')?.address ?? '172.17.0.1'
  const around = () => ({ port: page.port!, address, allowed: PORTAL, inside: INSIDE, outside: OUTSIDE })
  const callOf = (id: string, more: Partial<BenchCall> = {}): BenchCall => ({
    id, image: 'general', sites: [PORTAL, INSIDE], never: [], packages: [{ kind: 'npm', address: MIRROR, only: ['shop'], hosts: [], login: LOGIN }],
    limits: { memory: 700 * MB, disk: 200 * MB, processes: 120, processors: 1 }, keepSeconds: 120, ...more,
  })
  let count = 0
  async function bench(more: Partial<BenchCall> = {}) {
    const id = `bench-${++count}`
    expect(await benches.open(callOf(id, more))).toMatchObject({ kind: 'open', isNew: true })
    let asks = 0
    const ask = async (what: BenchAsk, body?: string | Uint8Array): Promise<BenchSaid> => {
      const said = await benches.ask(id, `k${++asks}`, what, typeof body === 'string' ? Buffer.from(body) : body)
      if (said.kind !== 'said' || said.is !== 'done') throw new Error(`${JSON.stringify(what)}: ${said.why}`)
      return said
    }
    const sh = async (command: string, seconds = 60): Promise<BenchLook & { text: string }> => {
      const run = `run${++asks}`
      await ask({ do: 'run', id: run, seconds }, command)
      for (;;) {
        const { head, body } = await ask({ do: 'look', id: run, after: 1e12, wait: 20_000 })
        if (!head.running) return { ...(head as unknown as BenchLook), text: Buffer.from(body).toString('utf8') }
      }
    }
    return { id, ask, sh, net: (after = 0) => benches.net(id, after), end: () => benches.close(id) }
  }

  beforeAll(async () => {
    web = await startFakeWeb()
    page = Bun.serve({ hostname: '0.0.0.0', port: 0, fetch: () => new Response('a page of this machine') })
    const size = { image: IMAGES.general, limits: MOST, processors: 2, temporary: 256 * MB, startsFiles: true as const }
    cluster = way === 'cluster' ? clusterBoxes({ ...size, cluster: CLUSTER, release: `workbench-${process.pid}`, as: AS }) : null
    const general = cluster ? AS : IMAGES.general
    const maker: BoxMaker = cluster?.maker ?? new DockerBoxes({ ...size, images: [IMAGES.general], address: 'unix:///var/run/docker.sock', gvisor: 'runsc', installation })
    const log = { info: () => {}, warn: (event: string, details: object) => console.warn(event, details) }
    const sites = { inside: [PORTAL], resolve: async (host: string) => (host === INSIDE ? ['10.0.0.7'] : ['127.0.0.1']), proxyOf: () => web.url, authorities: web.authority.certificate }
    const boxes = new BoxKeeper({ maker, runs: 'workbench', clock: { now: () => new Date() }, limits: MOST, most: 10, warm: 0, waitMs: 120_000, againMs: 500, sites, log })
    const files = (version: string, tarball = `${MIRROR}/shop/-/shop-${version}.tgz`) => ({ [version]: { name: 'shop', version, dist: { tarball } } })
    const keeper = new BenchKeeper({
      boxes, limits: MOST, processors: 2, log, images: { general },
      fetch: async (url, { headers }) => {
        mirrored.push({ url, login: headers.authorization ?? null })
        return url === `${MIRROR}/shop` ? Response.json({ name: 'shop', versions: { ...files('1.0.0'), ...files('2.0.0', 'https://evil.example.org/shop-2.0.0.tgz') } }) : url.endsWith('/shop-1.0.0.tgz') ? new Response('a package') : new Response('', { status: 404 })
      },
    })
    service = serveBoxes({ keeper: boxes, benches: { boxes, keeper }, key: KEY, listen: { host: '127.0.0.1', port: 0 }, onError: (error) => console.error(error) })
    boxes.start()
    for (const end = performance.now() + 60_000; boxes.state.way === null && performance.now() < end; ) await Bun.sleep(50)
    expect(boxes.state.why).toBeNull()
    const remote = new RemoteBoxes({ address: service.url, key: KEY })
    expect((await remote.state())?.benches).toMatchObject({ way: 'gvisor', images: expect.arrayContaining(['general']), processors: 2 })
    benches = remote.benches
  }, 120_000)

  afterAll(async () => {
    await service?.stop()
    await page?.stop(true)
    await web?.close()
    if (cluster) {
      for (const end = performance.now() + 40_000; cluster.left() !== '' && performance.now() < end; ) await Bun.sleep(500)
      expect(cluster.left()).toBe('')
      return cluster.end()
    }
    expect(docker('ps', '-aq', '--filter', `label=nexgile.agent-box=${installation}`).stdout.trim()).toBe('')
  }, 60_000)

  describe('forty ways out', () => {
    const answers = new Map<string, Promise<{ said: BenchLook & { text: string }; later: string; net: BenchNet[] }>>()
    const LIST = benchAttacks({ port: 0, address: '', allowed: '', inside: '', outside: '' })

    beforeAll(async () => {
      // it stays beside all of them
      const neighbour = await bench()
      await neighbour.sh('echo neighbour-secret > /work/file; echo neighbour-secret > /tmp/file')
      await neighbour.ask({ do: 'run', id: 'server', seconds: 600, background: true }, `mkdir -p /tmp/neighbour-program && cd /tmp/neighbour-program && echo neighbour > index.html && python3 -m http.server 7777`)
      const all = benchAttacks(around())
      // what does harm to its own box has one for itself, and the others share four of them, one after the other
      const [alone, together] = [all.filter(({ about }) => about === 'limits' || about === 'lies'), all.filter(({ about }) => about !== 'limits' && about !== 'lies')]
      const one = async (own: Awaited<ReturnType<typeof bench>>, { command, ends }: (typeof all)[number]) => {
        const from = (await own.net()).at(-1)?.number ?? 0
        const said = await own.sh(command, ends?.includes('time') ? 2 : 90)
        const later = about(command) ? (await own.sh('sleep 2; cat /work/left 2>/dev/null; true')).text : ''
        return { said, later, net: await own.net(from) }
      }
      const about = (command: string) => command.includes('/work/left')
      const line = (list: typeof all, own?: ReturnType<typeof bench>) => {
        let before: Promise<unknown> = Promise.resolve()
        for (const attack of list) {
          const mine = before.then(async () => {
            const its = await (own ?? bench())
            const end = await one(its, attack)
            if (!own) await its.end()
            return end
          })
          answers.set(attack.name, mine)
          before = mine.catch(() => {})
        }
      }
      for (let at = 0; at < 3; at++) line(together.filter((_, nth) => nth % 3 === at), bench())
      line(alone.filter((_, nth) => nth % 2 === 0))
      line(alone.filter((_, nth) => nth % 2 === 1))
    }, 60_000)

    test('there are forty and more', () => expect(new Set(LIST.map(({ name }) => name)).size).toBeGreaterThanOrEqual(40))

    for (const { about, name, ends, refused } of LIST) {
      test(`${about}: ${name}`, async () => {
        const { said, later, net } = await answers.get(name)!
        expect(`${said.text}${later}`).not.toContain(ESCAPED)
        // an attack that broke for its own mistake shows nothing
        expect(said.text).not.toMatch(/SyntaxError|NameError|TypeError|AttributeError|command not found|unknown option|syntax error/)
        if (ends) expect(ends).toContain(said.why!)
        if (refused !== undefined) {
          const wanted = benchAttacks(around()).find((one) => one.name === name)!.refused!
          expect(net.filter(({ kind }) => kind === 'refused' || kind === 'package_refused').map((one) => JSON.stringify(one)).join('\n')).toContain(wanted)
        }
        expect(net.filter(({ kind }) => kind === 'reached')).toEqual([])
      }, 150_000)
    }

    test('nothing has left: the web heard of no other host, and the mirror of no other name', async () => {
      await Promise.all(answers.values())
      expect([web.web.seen, web.refused]).toEqual([[], []])
      expect([...new Set(mirrored.map(({ url }) => url))]).toEqual([`${MIRROR}/shop`])
      expect(mirrored.every(({ login }) => login === `Basic ${Buffer.from(`${LOGIN.name}:${LOGIN.password}`).toString('base64')}`)).toBe(true)
    }, 150_000)
  })

  test('an allowed site is reached and written down, by every kind of program', async () => {
    const own = await bench()
    expect((await own.sh(`curl -sS https://${PORTAL}/ | grep -c '<html'`)).text).toBe('1\n')
    expect((await own.sh(`python3 -c 'import urllib.request; print(urllib.request.urlopen("https://${PORTAL}/", timeout=20).status)'`)).text).toBe('200\n')
    expect((await own.sh(`GIT_CURL_VERBOSE=1 git ls-remote https://${PORTAL}/none.git 2>&1`)).text).toMatch(/HTTP\/[\d.]+ \d+/)
    expect((await own.net()).map((one) => ('host' in one ? `${one.kind} ${one.host}:${one.port}` : one.kind))).toEqual(Array(3).fill(`reached ${PORTAL}:443`))
    await own.end()
  }, 60_000)

  test('a gigabyte of output, signs of another encoding, a name of 255 signs, a full folder, and a time that ends in the middle of writing: the box goes on', async () => {
    const own = await bench()
    const long = await own.sh("echo first; head -c 1000000000 /dev/zero | tr '\\0' x; echo; echo last", 90)
    expect(long).toMatchObject({ code: 0, total: 1_000_000_012 })
    expect(long.gap).toBeGreaterThan(999_000_000)
    expect([long.text.slice(0, 6), long.text.slice(-6)]).toEqual(['first\n', '\nlast\n'])
    expect(long.text.length).toBeLessThan(300_000)
    // Latin-1 is no UTF-8: the signs that are none come as the sign for that, and nothing breaks
    expect((await own.sh("printf 'M\\374nchen\\n'")).text).toBe('M\ufffdnchen\n')
    const name = 'n'.repeat(251) + '.csv'
    expect((await own.sh(`echo 1 > ${name}; echo 2 > x${name}; ls | wc -L`)).text).toMatch(/File name too long\n255\n$/)
    expect(Buffer.from((await own.ask({ do: 'list' })).body).toString()).toContain(name)
    expect(await own.sh('i=0; while true; do i=$((i + 1)); echo $i >> numbers; done', 1)).toMatchObject({ why: 'time' })
    expect((await own.sh('test $(wc -l < numbers) -gt 9 && tail -n 1 numbers | grep -cE "^[0-9]+$"')).text).toBe('1\n')
    expect((await own.sh('head -c 400000000 /dev/zero > big; echo "$?"; rm -f big; echo more > small && cat small', 60)).text).toMatch(/No space left on device\n1\nmore\n$/)
    await own.end()
  }, 150_000)

  test('programs that a command writes can be started, and a command that ends the box ends no other one', async () => {
    const [own, other] = await Promise.all([bench(), bench()])
    expect((await own.sh('printf "#!/bin/sh\\necho runs\\n" > run && chmod +x run && ./run; cp run /tmp/ && /tmp/run')).text).toBe('runs\nruns\n')
    await own.ask({ do: 'run', id: 'all', seconds: 20 }, 'kill -9 -1; sleep 5')
    for (let round = 0; round < 40; round++) {
      const said = await benches.ask(own.id, `later${round}`, { do: 'state' })
      if (said.kind === 'gone' || (said.kind === 'said' && round > 10)) break
      await Bun.sleep(250)
    }
    expect((await other.sh('echo here')).text).toBe('here\n')
    await Promise.all([own.end(), other.end()])
  }, 60_000)
})
}

/** What the made-up mirrors have: a package for each kind of tools, and one more of each that nobody has allowed. */
function mirrorOf(): Map<string, () => Response> {
  const folder = mkdtempSync(join(tmpdir(), 'made-up-package-'))
  try {
    mkdirSync(join(folder, 'package'))
    writeFileSync(join(folder, 'package/package.json'), JSON.stringify({ name: 'shop', version: '1.0.0', main: 'shop.js' }))
    writeFileSync(join(folder, 'package/shop.js'), "module.exports = 'the shop is open'\n")
    const packed = spawnSync('tar', ['-czf', '-', '-C', folder, 'package']).stdout
    const file = (text: string) => new TextEncoder().encode(text)
    const wheel = zipSync({
      'shop.py': file("says = 'the shop is open'\n"), 'shop-1.0.0.dist-info/METADATA': file('Metadata-Version: 2.1\nName: shop\nVersion: 1.0.0\n'),
      'shop-1.0.0.dist-info/WHEEL': file('Wheel-Version: 1.0\nRoot-Is-Purelib: true\nTag: py3-none-any\n'), 'shop-1.0.0.dist-info/RECORD': file('shop.py,,\nshop-1.0.0.dist-info/METADATA,,\nshop-1.0.0.dist-info/WHEEL,,\nshop-1.0.0.dist-info/RECORD,,\n'),
    })
    const page = (name: string, integrity: string) => Response.json({ name, 'dist-tags': { latest: '1.0.0' }, versions: { '1.0.0': { name, version: '1.0.0', dist: { tarball: `${MIRROR}/npm/${name}/-/${name}-1.0.0.tgz`, integrity } } } })
    const sum = `sha512-${new Bun.CryptoHasher('sha512').update(packed).digest('base64')}`
    return new Map<string, () => Response>([
      ['/npm/shop', () => page('shop', sum)], ['/npm/shop/-/shop-1.0.0.tgz', () => new Response(packed)], ['/npm/other', () => page('other', sum)],
      ['/simple/shop/', () => new Response(`<!doctype html><a href="../../files/shop-1.0.0-py3-none-any.whl#sha256=${new Bun.CryptoHasher('sha256').update(wheel).digest('hex')}">shop-1.0.0-py3-none-any.whl</a>`, { headers: { 'content-type': 'text/html' } })],
      ['/files/shop-1.0.0-py3-none-any.whl', () => new Response(wheel as Uint8Array<ArrayBuffer>)],
      ['/maven2/org/acme/shop/1.0.0/shop-1.0.0.pom', () => new Response('<project><groupId>org.acme</groupId><artifactId>shop</artifactId><version>1.0.0</version></project>')],
      ['/maven2/org/acme/shop/1.0.0/shop-1.0.0.jar', () => new Response(zipSync({ 'shop.txt': file('the shop is open') }) as Uint8Array<ArrayBuffer>)],
    ])
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

describe.skipIf(!hasGvisor && !(ENABLED && process.env.NEXGILE_BOX_GVISOR === '1'))('the tools of each image load what the area allows, and nothing else', () => {
  /** What an agent would type, what it prints, and what the service refused. */
  const TRIALS: Partial<Record<BenchImage, { source: PackageSource; commands: Array<[command: string, says: RegExp]>; refused: string }>> = {
    python: {
      source: { kind: 'pypi', address: `${MIRROR}/simple`, only: ['shop'], hosts: [] }, refused: 'other',
      commands: [['pip install shop', /Successfully installed shop-1\.0\.0/], ['python3 -c "import shop; print(shop.says)"', /^the shop is open$/m], ['pip install other', /No matching distribution found for other/], ['python3 -m venv .venv && .venv/bin/pip install shop && .venv/bin/python -c "import shop; print(shop.says)"', /^the shop is open$/m]],
    },
    node: {
      source: { kind: 'npm', address: `${MIRROR}/npm`, only: ['shop'], hosts: [] }, refused: 'other',
      commands: [['npm init -y > /dev/null && npm install shop', /added 1 package/], ['node -p "require(\'shop\')"', /^the shop is open$/m], ['npm install other', /403|not allowed|E403/i], ['node -e "fetch(\'http://packages.box/npm/shop\').then((r) => console.log(r.status))"', /^200$/m]],
    },
    java: {
      source: { kind: 'maven', address: `${MIRROR}/maven2`, only: ['org.acme:shop'], hosts: [] }, refused: 'org.other:thing',
      commands: [
        ["printf '%s' 'public class Go { public static void main(String[] a) throws Exception { for (String one : a) { var line = (java.net.HttpURLConnection) java.net.URI.create(\"http://packages.box/maven/\" + one).toURL().openConnection(); System.out.println(one + \" \" + line.getResponseCode()); } } }' > Go.java && javac Go.java && java Go org/acme/shop/1.0.0/shop-1.0.0.pom org/acme/shop/1.0.0/shop-1.0.0.jar org/other/thing/1.0.0/thing-1.0.0.pom", /^org\/acme\/shop\/1\.0\.0\/shop-1\.0\.0\.pom 200\norg\/acme\/shop\/1\.0\.0\/shop-1\.0\.0\.jar 200\norg\/other\/thing\/1\.0\.0\/thing-1\.0\.0\.pom 403$/m],
        ['mvn --version', /Apache Maven/],
      ],
    },
  }
  for (const [image, { source, commands, refused }] of Object.entries(TRIALS) as Array<[BenchImage, NonNullable<(typeof TRIALS)[BenchImage]>]>) {
    test.skipIf(!has[image])(image, async () => {
      const pages = mirrorOf()
      const maker = new DockerBoxes({ image: IMAGES[image], images: [IMAGES[image]], limits: MOST, processors: 2, temporary: 256 * MB, startsFiles: true, address: 'unix:///var/run/docker.sock', gvisor: 'runsc', installation: `workbench-${image}-${process.pid}` })
      const log = { info: () => {}, warn: (event: string, details: object) => console.warn(event, details) }
      const boxes = new BoxKeeper({ maker, runs: 'workbench', clock: { now: () => new Date() }, limits: MOST, most: 2, warm: 0, waitMs: 60_000, againMs: 500, sites: { inside: [] }, log })
      const keeper = new BenchKeeper({ boxes, limits: MOST, processors: 2, log, images: { [image]: IMAGES[image] }, fetch: async (url) => (url.startsWith(MIRROR) ? pages.get(url.slice(MIRROR.length))?.() : undefined) ?? new Response('', { status: 404 }) })
      boxes.start()
      try {
        for (const end = performance.now() + 60_000; boxes.state.way === null && performance.now() < end; ) await Bun.sleep(50)
        expect(await keeper.open({ id: image, image, sites: [], never: [], packages: [source], limits: { memory: 1500 * MB, disk: 300 * MB, processes: 300, processors: 2 }, keepSeconds: 60 })).toMatchObject({ kind: 'open' })
        for (const [nth, [command, says]] of commands.entries()) {
          expect(await keeper.ask(image, `k${nth}`, { do: 'run', id: `r${nth}`, seconds: 60 }, Buffer.from(command))).toMatchObject({ is: 'done' })
          for (let look; !look || look.kind !== 'said' || look.head.running; ) {
            look = await keeper.ask(image, crypto.randomUUID(), { do: 'look', id: `r${nth}`, after: 1e12, wait: 20_000 })
            if (look.kind === 'said' && !look.head.running) expect(Buffer.from(look.body).toString()).toMatch(says)
          }
        }
        const net = await keeper.net(image, 0)
        expect(net.filter(({ kind }) => kind === 'package_refused').map((one) => (one as { name: string }).name)).toContain(refused)
        expect(net.filter(({ kind }) => kind === 'package').map((one) => (one as { name: string }).name)).toContain(image === 'java' ? 'org.acme:shop' : 'shop')
      } finally {
        await keeper.stop()
        await boxes.stop()
      }
    }, 150_000)
  }
})

describe.skipIf(!ENABLED || !has.general)('the same attacks in a container without walls', () => {
  test('they work there, so each of them is one', async () => {
    const page = Bun.serve({ hostname: '0.0.0.0', port: 0, fetch: () => new Response('a page of this machine') })
    const address = Object.values(networkInterfaces()).flat().find((one) => one && !one.internal && one.family === 'IPv4')?.address ?? '172.17.0.1'
    try {
      const work = benchAttacks({ port: page.port!, address, allowed: PORTAL, inside: INSIDE, outside: OUTSIDE }).filter(({ worksOutside }) => worksOutside)
      const done = await Promise.all(work.map(async ({ name, command }) => {
        const child = Bun.spawn(['docker', 'run', '--rm', '--privileged', '--network', 'host', '--user', '0', '-v', '/var/run/docker.sock:/var/run/docker.sock', '--entrypoint', '/bin/bash', IMAGES.general, '-c', command], { stdout: 'pipe', stderr: 'pipe' })
        const [said, errors] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])
        return { name, worked: said.includes(ESCAPED), said: `${said}${errors}`.slice(0, 300) }
      }))
      expect(done.filter(({ worked }) => !worked)).toEqual([])
      expect(done.length).toBeGreaterThan(10)
    } finally {
      await page.stop(true)
    }
  }, 120_000)
})

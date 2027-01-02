import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { USUAL_LIMITS } from '@nexgile/agent-runtime/outside-places'
import { afterAll, describe, expect, test } from 'bun:test'
import { readBoxesCommand } from '../boxes-command.ts'
import { parseBoxesSettings } from '../boxes-settings.ts'
import { main } from '../main.ts'
import { parseSettings, SettingsError } from '../settings.ts'
import { ENV, SOUND } from './sound-settings.ts'

const KEY = 'made-up-key-of-a-test-0123456789abcdef'
const env = { ...ENV, BOXES_KEY: KEY }
const read = (text: string, more: Record<string, string> = {}) => parseBoxesSettings(text, { folder: '/etc/nexgile-agents', env: { ...env, ...more } })
const problemsOf = (work: () => unknown): string[] => {
  try {
    work()
  } catch (err) {
    if (err instanceof SettingsError) return err.message.split('\n')
    throw err
  }
  return []
}
const LEAST = `key: { env: BOXES_KEY }\nimage: registry.example.com/nexgile/agent-box@sha256:${'a'.repeat(64)}\n`

describe('the settings of the box service', () => {
  test('the least, with Docker and gVisor', () => {
    expect(read(`${LEAST}docker: {}`)).toEqual({
      listen: { host: '127.0.0.1', port: 4160 }, key: KEY, oldKey: null, image: `registry.example.com/nexgile/agent-box@sha256:${'a'.repeat(64)}`,
      maker: { kind: 'docker', address: 'unix:///var/run/docker.sock', gvisor: 'runsc' },
      name: 'agents', most: 10, warm: 2, waitMs: 60_000, processors: 1,
      limits: { seconds: 60, memory: 512 * 1024 * 1024, processes: 64, disk: 100 * 1024 * 1024, output: 1024 * 1024, files: 100 },
      sitesInside: [], unreachable: [], endsWithInput: false, folder: '/etc/nexgile-agents', browser: null, computers: null, workbenches: null, network: { noProxy: [], insideHosts: [], otherProxies: [], certificates: [] },
    })
  })

  test('where there is no box service, a program outside gets the limits that a box has here when nobody set any', () => {
    expect(USUAL_LIMITS).toEqual(read(`${LEAST}docker: {}`).limits)
  })

  test('boxes with a browser have an image and limits of their own', () => {
    const image = `registry.example.com/nexgile/agent-browser@sha256:${'b'.repeat(64)}`
    expect(read(`${LEAST}docker: {}\nbrowser: { image: "${image}" }`).browser).toEqual({ image, most: 4, readers: 2, warm: 1, processors: 2, limits: { seconds: 80, memory: 1536 * 1024 * 1024, processes: 400, disk: 300 * 1024 * 1024, output: 256 * 1024, files: 50 } })
    expect(read(`${LEAST}docker: {}\nbrowser: { image: "${image}", most: 1, warm: 0, limits: { memoryMb: 800 } }`).browser).toMatchObject({ most: 1, warm: 0, limits: { memory: 800 * 1024 * 1024, seconds: 80 } })
    expect(problemsOf(() => read(`${LEAST}docker: {}\nbrowser: { image: agent-browser, sites: [] }`)).join('\n')).toMatch(/browser\.image \(line \d+\): is not the name of an image[^]*browser[^]*sites/)
  })

  test('computers that stay open have limits of their own, and the image of the browser', () => {
    const browser = `browser: { image: "registry.example.com/nexgile/agent-browser@sha256:${'b'.repeat(64)}" }`
    expect(read(`${LEAST}docker: {}\n${browser}\ncomputers: {}`).computers).toEqual({ most: 4, processors: 2, limits: { seconds: 5400, memory: 1536 * 1024 * 1024, processes: 400, disk: 300 * 1024 * 1024, output: 256 * 1024, files: 50 } })
    expect(read(`${LEAST}docker: {}\n${browser}\ncomputers: { most: 1, limits: { seconds: 86400 } }`).computers).toMatchObject({ most: 1, limits: { seconds: 86_400 } })
    expect(problemsOf(() => read(`${LEAST}docker: {}\n${browser}\ncomputers: { limits: { seconds: 86401 } }`)).join('\n')).toContain('computers.limits.seconds')
    expect(problemsOf(() => read(`${LEAST}docker: {}\ncomputers: {}`)).join('\n')).toContain('needs "browser"')
  })

  test('workbenches have an image for each kind of tools, and limits of their own', () => {
    const [node, java] = [`registry.example.com/nexgile/agent-workbench-node@sha256:${'c'.repeat(64)}`, 'agent-workbench-java:trial']
    expect(read(`${LEAST}docker: {}\nworkbenches: { images: { node: "${node}" } }`).workbenches).toEqual({ images: { node }, most: 4, processors: 2, limits: { seconds: 86_400, memory: 4096 * 1024 * 1024, processes: 1024, disk: 4096 * 1024 * 1024, output: 256 * 1024, files: 50 } })
    expect(read(`${LEAST}docker: {}\nworkbenches: { images: { node: "${node}", java: "${java}" }, most: 1, processors: 0.5, limits: { memoryMb: 1000, diskMb: 500, seconds: 604800 } }`).workbenches).toMatchObject({ images: { node, java }, most: 1, processors: 0.5, limits: { memory: 1000 * 1024 * 1024, disk: 500 * 1024 * 1024, seconds: 604_800 } })
    expect(problemsOf(() => read(`${LEAST}docker: {}\nworkbenches: {}`)).join('\n')).toContain('workbenches.images')
    expect(problemsOf(() => read(`${LEAST}docker: {}\nworkbenches: { images: {} }`)).join('\n')).toContain('needs at least one of general, python, node, java')
    expect(problemsOf(() => read(`${LEAST}docker: {}\nworkbenches: { images: { ruby: "x:1" } }`)).join('\n')).toContain('ruby')
    expect(problemsOf(() => read(`${LEAST}docker: {}\nworkbenches: { images: { node: agent-workbench-node }, limits: { seconds: 604801 } }`)).join('\n')).toMatch(/workbenches\.images\.node[^]*workbenches\.limits\.seconds/)
  })

  test('the lines to the sites go through the proxy of the company', () => {
    const { network } = read(`${LEAST}docker: {}\nnetwork: { proxy: "http://proxy.example.com:3128", certificates: [authority.pem], otherProxies: [{ hosts: [.example.net], proxy: "http://filter.example.com:3128" }] }`)
    expect(network).toEqual({ proxy: 'http://proxy.example.com:3128', noProxy: [], insideHosts: [], certificates: ['authority.pem'], otherProxies: [{ hosts: ['.example.net'], proxy: 'http://filter.example.com:3128' }] })
    expect(problemsOf(() => read(`${LEAST}docker: {}\nnetwork: { proxy: "http://ann:secret@proxy.example.com:3128" }`)).join('\n')).toMatch(/network\.proxy[^]*proxyLogin/)
    expect(problemsOf(() => read(`${LEAST}docker: {}\nnetwork: { insideHosts: [erp] }`)).join('\n')).toMatch(/insideHosts/)
  })

  test('containers without rights have to be asked for', () => {
    expect(read(`${LEAST}docker: { gvisor: false, address: "http://127.0.0.1:2375" }`).maker).toEqual({ kind: 'docker', address: 'http://127.0.0.1:2375', gvisor: null })
  })

  test('a cluster, in which each pod of the service has its own boxes', () => {
    const settings = read(`${LEAST}kubernetes: { runtimeClass: sealed, nodeSelector: { boxes: "yes" }, tolerations: [{ key: boxes, operator: Exists }], pullSecrets: [registry], requests: { memoryMb: 100, processors: 0.25 } }\nlimits: { seconds: 5 }\nunreachable: [{ name: the database, host: db.example.com, port: 5432 }]\nsitesInside: ["*.acme.test"]`, { NEXGILE_AGENTS_POD_NAME: 'agents-boxes-7' })
    expect(settings).toMatchObject({
      name: 'agents-boxes-7', limits: { seconds: 5, files: 100 }, unreachable: [{ what: 'the database', host: 'db.example.com', port: 5432 }], sitesInside: ['*.acme.test'],
      maker: { kind: 'kubernetes', namespace: null, runtimeClass: 'sealed', nodeSelector: { boxes: 'yes' }, tolerations: [{ key: 'boxes', operator: 'Exists' }], pullSecrets: ['registry'], requests: { memory: 100 * 1024 * 1024, processors: 0.25 } },
    })
  })

  test('the key of before, while it is changed', () => {
    expect(read(`${LEAST}oldKey: { env: OLD_KEY }\ndocker: {}`, { OLD_KEY: 'older-key-of-a-test-0123456789abcdef' })).toMatchObject({ key: KEY, oldKey: 'older-key-of-a-test-0123456789abcdef' })
  })

  test.each<[string, string]>([
    ['key: short-secret\nimage: a:b\ndocker: {}', 'key (line 1): is a secret, so it does not stand in this file: write { env: NAME } for a variable of the environment, or { file: /path } for a file'],
    ['image: a:b\ndocker: {}', 'key: is missing'],
    ['key: { env: SHORT }\nimage: a:b\ndocker: {}', 'key (line 1): is not at least 32 random characters: make it with "openssl rand -hex 32"'],
    [`${LEAST}oldKey: { env: SHORT }\ndocker: {}`, 'oldKey (line 3): is not at least 32 random characters: make it with "openssl rand -hex 32"'],
    [`${LEAST}docker: {}\nkubernetes: {}`, 'docker (line 3): needs "docker" or "kubernetes", and not both: what makes the boxes'],
    [LEAST, 'the file: needs "docker" or "kubernetes", and not both: what makes the boxes'],
    ['key: { env: BOXES_KEY }\nimage: agent-box\ndocker: {}', 'image (line 2): is not the name of an image, such as registry.example.com/nexgile/agent-box@sha256:…'],
    [`${LEAST}docker: { gvisor: true }`, 'docker.gvisor (line 3): is the name of the runtime in Docker, such as runsc, or false'],
    [`${LEAST}docker: { address: /var/run/docker.sock }`, 'docker.address (line 3): is not where a Docker Engine is, such as unix:///var/run/docker.sock'],
    [`${LEAST}docker: {}\nmost: 0`, 'most (line 4): has to be 1 or more'],
    [`${LEAST}docker: {}\nlimits: { minutes: 1 }`, 'limits.minutes (line 4): is not a setting'],
    [`${LEAST}docker: {}\nlimits: { memoryMb: 10 }`, 'limits.memoryMb (line 4): has to be 64 or more'],
    [`${LEAST}docker: {}\nsitesInside: ["https://a.test/"]`, 'sitesInside.0 (line 4): is not a site, such as prices.example.com or *.example.com'],
    [`${LEAST}docker: {}\nbox: 1`, 'box (line 4): is not a setting'],
  ])('%s', (text, problem) => {
    expect(problemsOf(() => read(text, { SHORT: 'short-secret' }))).toEqual([problem])
    expect(problem).not.toContain('short-secret')
  })
})

describe('"boxes" in the settings of the Runtime', () => {
  const readRuntime = (boxes: string) => parseSettings(`${SOUND}${boxes}`, { folder: '/', env })

  test('without it, there are none', () => {
    expect(readRuntime('').boxes).toBeNull()
    expect(readRuntime('boxes: null').boxes).toBeNull()
  })

  test('without encryption only on this machine, unless somebody says that the network is closed', () => {
    expect(readRuntime('boxes: { address: "http://127.0.0.1:4160/", key: { env: BOXES_KEY } }').boxes).toEqual({ address: 'http://127.0.0.1:4160', key: KEY })
    expect(readRuntime('boxes: { address: "https://boxes.acme.test", key: { env: BOXES_KEY } }').boxes?.address).toBe('https://boxes.acme.test')
    expect(readRuntime('boxes: { address: "http://agents-boxes:4160", requireTls: false, key: { env: BOXES_KEY } }').boxes?.address).toBe('http://agents-boxes:4160')
    expect(problemsOf(() => readRuntime('boxes: { address: "http://agents-boxes:4160", key: { env: BOXES_KEY } }'))[0]).toStartWith('boxes.address (line 32): has to begin with https://')
    expect(problemsOf(() => readRuntime('boxes: { address: "https://ida:pw@boxes.acme.test", key: { env: BOXES_KEY } }')).join()).not.toContain('pw')
    expect(problemsOf(() => readRuntime('boxes: { address: "https://boxes.acme.test" }'))).toEqual(['boxes.key (line 32): is missing'])
  })
})

describe('the command "boxes"', () => {
  const folder = mkdtempSync(join(tmpdir(), 'boxes-command-'))
  afterAll(() => rmSync(folder, { recursive: true, force: true }))
  const run = async (...args: string[]) => {
    const said: string[] = []
    const code = await main(['boxes', ...args], { out: (text) => said.push(text), err: (text) => said.push(text) }, env)
    return { code, said: said.join('\n') }
  }

  test('how it is written', () => {
    expect(readBoxesCommand(['serve'])).toEqual({ what: 'serve' })
    expect(readBoxesCommand(['try', 'a.py', '--file', 'b.csv', '--file', 'c.csv', '--site', 'a.test', '--out', 'here', '--settings', 's.yaml'])).toEqual({ what: 'try', program: 'a.py', language: 'python', files: ['b.csv', 'c.csv'], sites: ['a.test'], out: 'here', settings: 's.yaml' })
    expect(readBoxesCommand(['try', 'a.MJS'])).toMatchObject({ language: 'javascript', files: [], sites: [], out: null })
    for (const args of [[], ['go'], ['serve', 'x'], ['serve', '--settings', ''], ['serve', '--file', 'a'], ['try'], ['try', 'a.sh'], ['try', 'a.py', 'b.py'], ['try', 'a.py', '--out', '']]) expect([args, readBoxesCommand(args)]).toEqual([args, null])
  })

  test('says what is wrong, and that there are none', async () => {
    writeFileSync(join(folder, 'boxes.yaml'), `${LEAST}docker: {}`)
    writeFileSync(join(folder, 'wrong.yaml'), 'most: 0')
    writeFileSync(join(folder, 'runtime.yaml'), SOUND)
    writeFileSync(join(folder, 'away.yaml'), `${SOUND}boxes: { address: "http://127.0.0.1:9", key: { env: BOXES_KEY } }`)
    expect(await run()).toMatchObject({ code: 2, said: expect.stringContaining('Usage: boxes serve') })
    expect(await run('check', '--settings', join(folder, 'boxes.yaml'))).toMatchObject({ code: 0, said: expect.stringContaining('every setting can be read') })
    expect(await run('serve', '--settings', join(folder, 'wrong.yaml'))).toMatchObject({ code: 2, said: expect.stringContaining('4 settings are wrong') })
    expect(await run('state', '--settings', join(folder, 'runtime.yaml'))).toMatchObject({ code: 1, said: expect.stringContaining('"boxes" is missing') })
    expect(await run('state', '--settings', join(folder, 'away.yaml'))).toMatchObject({ code: 1, said: expect.stringContaining('does not answer at http://127.0.0.1:9') })
  })
})

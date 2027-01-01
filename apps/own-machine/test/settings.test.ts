/** MCH-9 (#2334): the settings of a machine, whom it trusts and through which proxy it goes. */
import { afterAll, expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { rootCertificates } from 'node:tls'
import { gatewayVariables } from '../src/egress.ts'
import { mayKeep } from '../src/identity.ts'
import { certificatesOf, folderOf, isLocal, Problem, proxyFor, readSettings, takeProxy, updateWindow } from '../src/settings.ts'
import { isWindows } from './folders.ts'

const dir = mkdtempSync(join(tmpdir(), 'machine-settings-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
const read = (value: unknown, folder = '/var/lib/nexgile-machine') => {
  const file = join(dir, 'settings.json')
  writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value))
  // what is said of containers is for Linux, on whatever system this runs
  return readSettings(file, folder, 'linux')
}
const problemOf = (value: unknown, folder?: string): string => {
  try {
    read(value, folder)
  } catch (err) {
    if (err instanceof Problem) return err.message
    throw err
  }
  return 'none'
}
const server = 'https://app.example.test'

test('only the address is needed; everything else has a value that is safe', () => {
  const s = read({ server: `${server}/` })
  expect(s).toMatchObject({ server, labels: [], isolation: 'container', limits: {}, graphics: {}, phones: false, network: { reach: [], windows: [], macos: [] }, updates: { automatic: true, from: '02:00', to: '05:00', releaseKeys: [] } })
  expect(s.image).toBeUndefined()
  expect(isLocal(s)).toBe(false)
  expect(gatewayVariables(s, null)).toEqual([['NEXGILE_EGRESS_MACHINE_NETWORKS', '']])
})

test('the image that came with the program counts where the company names none of its own', () => {
  process.env.NEXGILE_MACHINE_IMAGE = ' nexgile/cloud-runner:2027.1.0 '
  try {
    expect(read({ server }).image).toBe('nexgile/cloud-runner:2027.1.0')
    expect(read({ server, image: 'acme/runner:3' }).image).toBe('acme/runner:3')
    process.env.NEXGILE_MACHINE_IMAGE = '--privileged'
    expect(problemOf({ server })).toBe('NEXGILE_MACHINE_IMAGE is not the name of an image: --privileged')
  } finally {
    delete process.env.NEXGILE_MACHINE_IMAGE
  }
  expect(read({ server }).image).toBeUndefined()
})

test('a folder that keeps nothing is named before the key is used, and one that does has nothing more in it', () => {
  const folder = join(dir, 'kept')
  mayKeep(folder)
  expect(readdirSync(folder)).toEqual([])
  writeFileSync(join(dir, 'no-folder'), '')
  expect(() => mayKeep(join(dir, 'no-folder/below'))).toThrow(isWindows
    ? /no-folder\\below keeps nothing \((?:ENOTDIR|EEXIST|ENOENT)\)\. It has to be a folder on a disk of this machine in which the administrators and the system may write\.$/
    : /no-folder\/below keeps nothing \((?:ENOTDIR|EEXIST)\)\. It has to belong to the user \d+ that runs this program: install -d -m 700 -o \d+ -g \d+ /)
})

test('what is wrong is named with its place, and never with its value', () => {
  const secret = 'http://user:s3cret@proxy.example.test:3128'
  for (const [value, says] of [
    [{}, '"server" is missing'],
    [{ server: 'http://app.example.test' }, '"server" is not an address that begins with https://'],
    [{ server: 'https://app.example.test/nexgile' }, '"server" is not'],
    [{ server: 'https://me:pw@app.example.test' }, '"server" is not'],
    [{ server, srever: 1 }, '"srever" is not a setting'],
    [{ server, network: { reach: ['8.8.8.0/24'] } }, '"network.reach.0" is not a private network'],
    [{ server, network: { reach: ['169.254.0.0/16'] } }, '"network.reach.0" is not a private network'],
    [{ server, network: { windows: ['10.20.0.5'] } }, '"network.windows.0" is not a private network'],
    [{ server, network: { only: ['https://git.example.test/x'] } }, '"network.only.0" is not a host'],
    [{ server, network: { onyl: [] } }, '"network.onyl" is not a setting'],
    [{ server, updates: { from: '25:00' } }, '"updates.from" is not a time'],
    [{ server, updates: { automatic: 'yes' } }, '"updates.automatic" has to be a boolean'],
    [{ server, labels: 'gpu' }, '"labels" has to be a list'],
    [{ server, labels: ['a b'] }, '"labels.0"'],
    [{ server, proxy: secret.replace('http:', 'socks5:') }, '"proxy" is not a proxy such as'],
    [{ server, isolation: 'none' }, '"isolation"'],
    [{ server, limits: { processors: 0 } }, '"limits.processors"'],
    [{ server, limits: { memoryGiB: 1.5 } }, '"limits.memoryGiB"'],
    [{ server, limits: { memory: 4 } }, '"limits.memory" is not a setting'],
    [{ server, runtime: 'a;b' }, '"runtime" is not'],
    [{ server, image: '--privileged' }, '"image" is not'],
    [{ server, phones: 'yes' }, '"phones" has to be a boolean'],
    [{ server, phones: true, isolation: 'microvm' }, '"phones" is only for "isolation": "container"'],
    [{ server, graphics: { devices: ['0'] } }, '"graphics.devices.0" is not the name of a device'],
    [{ server, graphics: { devices: ['/dev/nvidia0'] } }, '"graphics.devices.0" is not the name of a device'],
    [{ server, graphics: { devices: [{ device: 'nvidia.com/gpu=0,rw' }] } }, '"graphics.devices.0.device" is not the name of a device'],
    [{ server, graphics: { devices: Array.from({ length: 17 }, () => 'nvidia.com/gpu=0') } }, '"graphics.devices"'],
    [{ server, graphics: { libraries: { image: 'acme/cuda' } } }, '"graphics.libraries.folder" is missing'],
    [{ server, graphics: { libraries: { image: 'acme/cuda', folder: '/a,readonly=false' } } }, '"graphics.libraries.folder" is not a folder of an image'],
    [{ server, graphics: { libraries: { image: 'acme/cuda', folder: '/' } } }, '"graphics.libraries.folder" is not a folder of an image'],
    [{ server, certificates: 'ca.pem' }, '"certificates" is not a path from the root'],
    ['{', 'is not JSON'],
    ['null', 'has to be a object'],
  ] as const) {
    const said = problemOf(value)
    expect([value, said]).toEqual([value, expect.stringContaining(says)])
    expect(said).not.toContain('s3cret')
  }
  expect(() => readSettings(join(dir, 'nothing.json'), isWindows ? 'C:\\x' : '/var/lib/x')).toThrow('There is no')
})

test('on Windows and macOS the file may name a folder on another disk, and nothing that speaks of containers (MCH-11)', () => {
  const file = join(dir, 'settings.json')
  const folderIn = (folder: string | undefined, system: 'linux' | 'windows' | 'macos', given: string | null = null) => {
    writeFileSync(file, JSON.stringify({ server, folder }))
    try {
      return readSettings(file, given, system).folder
    } catch (err) {
      return (err as Error).message
    }
  }
  expect(folderIn('D:\\Nexgile', 'windows')).toBe('D:\\Nexgile')
  expect(folderIn(undefined, 'windows')).toBe('C:\\ProgramData\\Nexgile\\machine')
  expect(folderIn('/Volumes/Work/nexgile', 'macos')).toBe('/Volumes/Work/nexgile')
  // what the command says counts more
  expect(folderIn('/Volumes/Work/nexgile', 'macos', '/opt/other')).toBe('/opt/other')
  for (const wrong of ['D:\\', '\\\\server\\share', 'D:\\Our Work', `D:\\${'a'.repeat(45)}`]) expect([wrong, folderIn(wrong, 'windows')]).toEqual([wrong, expect.stringContaining(wrong.startsWith('D') ? 'such as D:\\Nexgile' : 'path from the root')])
  for (const wrong of ['/', '/Volumes/Our Work']) expect([wrong, folderIn(wrong, 'macos')]).toEqual([wrong, expect.stringContaining('The folder has to be')])
  expect(folderIn('/srv/nexgile', 'linux')).toContain('"folder" is only for machines with Windows and macOS')
  for (const [name, value] of [['isolation', 'container'], ['phones', false], ['graphics', {}], ['runtime', 'runc']] as const) {
    writeFileSync(file, JSON.stringify({ server, [name]: value }))
    expect(() => readSettings(file, null, 'windows')).toThrow(`"${name}" is only for machines with Linux`)
    expect(readSettings(file, null, 'linux').folder).toBe('/var/lib/nexgile-machine')
  }
  writeFileSync(file, JSON.stringify({ server, network: { windows: ['10.20.0.5/32'] } }))
  expect(readSettings(file, null, 'windows').network.windows).toEqual(['10.20.0.5/32'])
  for (const other of ['linux', 'macos'] as const) expect(() => readSettings(file, null, other)).toThrow('"network.windows" is only for machines with Windows')
  writeFileSync(file, JSON.stringify({ server, network: { macos: ['10.20.0.5/32'] } }))
  expect(readSettings(file, null, 'macos').network.macos).toEqual(['10.20.0.5/32'])
  for (const other of ['linux', 'windows'] as const) expect(() => readSettings(file, null, other)).toThrow('"network.macos" is only for machines with macOS')
  // a command that needs the folder alone does not guess when the file cannot be read: "remove" would look in the wrong place
  writeFileSync(file, '{')
  expect(() => folderOf(file, 'macos')).toThrow('is not JSON')
  expect(folderOf(file, 'linux')).toBe('/var/lib/nexgile-machine')
  expect(folderOf(join(dir, 'none.json'), 'macos')).toBe('/opt/nexgile-machine')
})

test('the folder is short enough for a socket below it, and no option of Docker', () => {
  for (const folder of ['relative', `/${'a'.repeat(45)}`, '/var/lib/a,readonly', '/var/lib/a b']) expect(problemOf({ server }, folder)).toContain('The folder has to be')
})

test('the proxy of the settings goes before that of the environment, and neither stays in the environment', () => {
  const env = () => ({ HTTPS_PROXY: 'http://env.example.test:3128', http_proxy: 'http://other.example.test', NO_PROXY: 'git.example.test', PATH: '/bin' }) as unknown as NodeJS.ProcessEnv
  const one = env()
  expect(takeProxy({}, one)).toEqual({ url: 'http://env.example.test:3128', noProxy: 'git.example.test' })
  expect(Object.keys(one)).toEqual(['NO_PROXY', 'PATH'])
  expect(takeProxy({ proxy: 'http://file.example.test:8080', noProxy: '' }, env())).toEqual({ url: 'http://file.example.test:8080', noProxy: '' })
  expect(takeProxy({}, { HTTPS_PROXY: 'proxy.example.test:3128' } as unknown as NodeJS.ProcessEnv)?.url).toBe('http://proxy.example.test:3128')
  expect(takeProxy({}, {} as NodeJS.ProcessEnv)).toBeNull()
  expect(() => takeProxy({}, { ALL_PROXY: 'socks5://user:s3cret@p.example.test' } as unknown as NodeJS.ProcessEnv)).toThrow(/^(?!.*s3cret).*called with http/)
})

test('an address that NO_PROXY names is reached directly', () => {
  const proxy = (noProxy: string) => proxyFor(server, { url: 'http://p.example.test', noProxy })
  expect(proxy('')).toBe('http://p.example.test')
  for (const noProxy of ['*', 'app.example.test', '.example.test', 'other.test, example.test', 'app.example.test:443']) expect([noProxy, proxy(noProxy)]).toEqual([noProxy, null])
  for (const noProxy of ['app.example.test:8443', 'ample.test', 'x.app.example.test']) expect([noProxy, proxy(noProxy)]).toEqual([noProxy, 'http://p.example.test'])
})

test("the company's certificates come beside the well-known ones; a file without one is said", () => {
  const file = join(dir, 'company.pem')
  writeFileSync(file, `a line before\n${rootCertificates[0]}\n\n${rootCertificates[1]}\n`)
  expect(certificatesOf({ certificates: file })).toHaveLength(rootCertificates.length + 2)
  expect(certificatesOf({})).toBeNull()
  writeFileSync(file, 'nothing')
  expect(() => certificatesOf({ certificates: file })).toThrow('holds no certificate')
  expect(() => certificatesOf({ certificates: join(dir, 'none.pem') })).toThrow('ENOENT')
})

test('the time for updates: a night, over midnight, and the whole day', () => {
  const at = (text: string) => new Date(`2026-12-30T${text}:00`)
  const look = (from: string, to: string, now: string) => updateWindow({ updates: { from, to, automatic: true, releaseKeys: [] } }, at(now))
  expect(look('02:00', '05:00', '01:59')).toEqual({ isOpen: false, next: at('02:00') })
  expect(look('02:00', '05:00', '02:00').isOpen).toBe(true)
  expect(look('02:00', '05:00', '05:00')).toEqual({ isOpen: false, next: new Date('2026-12-31T02:00:00') })
  for (const [now, isOpen] of [['21:59', false], ['22:00', true], ['23:59', true], ['00:00', true], ['03:59', true], ['04:00', false]] as const) expect([now, look('22:00', '04:00', now).isOpen]).toEqual([now, isOpen])
  for (const now of ['00:00', '11:59', '12:00', '23:59']) expect(look('12:00', '12:00', now).isOpen).toBe(true)
})

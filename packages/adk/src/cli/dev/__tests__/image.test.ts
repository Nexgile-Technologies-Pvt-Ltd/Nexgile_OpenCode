/** The Runtime as an image: what Docker is asked for. infra/tests/agent-runtime-dev.test.ts runs real containers. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Surroundings } from '../../command.ts'
import type { Docker } from '../docker.ts'
import { imageLauncher, imageOf, portsHere, variablesIn } from '../image.ts'
import { openPlace, type Place } from '../place.ts'
import { openProgram } from '../program.ts'
import { readDevFile, runtimeSettings } from '../settings.ts'

let folder: string
let place: Place
const around = (env: Record<string, string> = {}): Surroundings => ({ cwd: folder, env, ask: null, windows: false, listen: null, untilStopped: () => new AbortController().signal })
beforeAll(async () => {
  // Windows takes no name with a "
  folder = realpathSync(mkdtempSync(join(tmpdir(), process.platform === 'win32' ? "dev, 'image' " : 'dev, "image" ')))
  mkdirSync(join(folder, 'pkg'))
  place = await openPlace(join(folder, 'pkg'), around())
})
afterAll(() => rmSync(folder, { recursive: true, force: true }))

test('the ports of this machine that the settings name, wherever they stand', () => {
  const settings = {
    address: 'http://127.0.0.1:4170', listen: '127.0.0.1:4170',
    network: { proxy: 'http://localhost:3128', noProxy: ['localhost'] },
    models: { connections: { mine: { address: 'http://127.0.0.1:11434/v1' }, far: { address: 'https://api.example.test:8443/v1' } } },
    areas: { development: { connections: {
      ledger: { settings: { url: 'http://[::1]:8080/a?b=1' } }, plain: { settings: { url: 'http://localhost/x' } }, secure: { settings: { url: 'https://127.0.0.2' } },
      books: { settings: { system: 'postgresql', host: '127.0.0.1' } }, sales: { settings: { system: 'sqlserver', host: 'localhost' } }, own: { settings: { host: 'localhost', port: 15432 } }, there: { settings: { host: 'db.example.test', port: 5 } },
      words: { settings: { text: 'ask localhost:77', list: ['http://127.0.0.1:9001', 'no address'] } },
    } } },
  }
  expect(portsHere(settings, ['postgres://a:b@127.0.0.1:32768/x', undefined, 'http://proxy.example.test:1'], 4170)).toEqual([80, 443, 1433, 3128, 5432, 8080, 9001, 11434, 15432, 32768])
  expect(portsHere({}, [], 4170)).toEqual([])
})

test('the variables that the settings name, and nothing else of the environment', () => {
  expect(variablesIn({ a: { key: { env: 'ONE' } }, b: [{ env: 'TWO' }, { env: 'ONE' }], c: { env: 'no name', more: 1 }, d: { env: 7 } })).toEqual(['ONE', 'TWO'])
})

test('which image: the option, the variable, or the published one, and never an option of Docker', () => {
  expect(imageOf('a/b:1', around({ NEXGILE_DEV_IMAGE: 'c' }))).toBe('a/b:1')
  expect(imageOf(undefined, around({ NEXGILE_DEV_IMAGE: 'c@sha256:ab' }))).toBe('c@sha256:ab')
  expect(imageOf(undefined, around({ NEXGILE_DEV_IMAGE: '' }))).toMatch(/^ghcr\.io\/nexgile-technologies-pvt-ltd\/agent-runtime:\d+\.\d+\.\d+$/)
  for (const wrong of ['--privileged', '', 'a b', 'a\n']) expect(() => imageOf(wrong, around())).toThrow('--image takes the name of an image')
})

describe('the container', () => {
  const asked: string[][] = []
  const needed: Array<[string, string | undefined]> = []
  const docker = (info: string): Docker => ({
    ask: (args) => (asked.push([...args]), Promise.resolve({ exit: 0, out: info, error: '', isMissing: false })),
    need: (image, otherwise) => (needed.push([image, otherwise]), Promise.resolve()),
    remove: () => Promise.resolve(),
    forget: () => Promise.resolve(),
    labels: ['--label', 'nexgile-agents.dev=x'],
  })
  const commandOf = async (info: string, what: 'check' | 'run' | 'test', env: Record<string, string> = {}, more?: readonly string[], workerKey: string | null = null) => {
    writeFileSync(join(folder, 'key one.txt'), 'the-key')
    writeFileSync(join(folder, 'pkg/.nexgile-dev.yaml'), 'connections: { ledger: { kind: http, settings: { url: "http://127.0.0.1:8080", sign_in: bearer }, secret: { file: "../key one.txt" } }, other: { kind: http, settings: { url: "http://127.0.0.1:4150", sign_in: bearer }, secret: { env: OTHER_KEY } }, gone: { secret: { file: ./gone.txt } } }\n')
    const launcher = imageLauncher('some/image:1', () => docker(info), place, around({ PATH: '/bin', OTHER_KEY: 'other-key', ...env }))
    const { text, env: made } = runtimeSettings(place, readDevFile(place.folder, undefined, around()), { port: 4170, database: { ownerUrl: 'postgres://o:owner-word@127.0.0.1:32768/x', programUrl: 'postgres://p:program-word@127.0.0.1:32768/x' }, model: null, roles: [], around: around(), workerKey, seen: launcher.seen })
    return { launcher, text, ...(await launcher.command(what, 'runtime.yaml', text, made, more)) }
  }
  const valuesOf = (args: readonly string[], option: string) => args.flatMap((arg, at) => (arg === option ? [args[at + 1]!] : []))

  test('has the files and the variables of the settings alone, and no secret is in its command', async () => {
    const { file, args, env, text, launcher } = await commandOf('Some Linux\n[]', 'run', { HTTPS_PROXY: 'http://proxy.example.test:3128', AWS_SECRET: 'not-yours' })
    expect(file).toBe('docker')
    expect(args.slice(0, 5)).toEqual(['run', '--rm', '--interactive', '--pull', 'never'])
    expect(valuesOf(args, '--name')).toEqual([`nexgile-dev-${place.keys.id}-runtime`])
    expect(valuesOf(args, '--env')).toEqual(['NEXGILE_DEV_PROGRAM_URL', 'NEXGILE_DEV_OWNER_URL', 'NEXGILE_DEV_ENCRYPTION_KEY', 'NEXGILE_DEV_KEY', 'OTHER_KEY', 'HTTPS_PROXY'])
    expect(env.NEXGILE_DEV_OWNER_URL).toContain('owner-word')
    for (const secret of ['owner-word', 'program-word', 'other-key', 'the-key', 'not-yours', place.keys.development, place.keys.encryption]) expect(args.join('\n')).not.toContain(secret)
    // a comma and a quotation mark in a path, as Docker reads them; a file that is not there would become a folder of root
    const doubled = folder.replaceAll('"', '""')
    expect(valuesOf(args, '--mount')).toEqual([`type=bind,"src=${doubled}/pkg/.nexgile/dev","dst=/nexgile-dev"`, `type=bind,"src=${doubled}/key one.txt","dst=/nexgile-files${doubled}/key one.txt",readonly`])
    expect(JSON.parse(text).areas.development.connections.ledger.secret).toEqual({ file: `/nexgile-files${folder}/key one.txt` })
    expect(launcher.words(`The file /nexgile-files${folder}/key one.txt cannot be read`)).toBe(`The file ${folder}/key one.txt cannot be read`)
    expect(needed.at(-1)).toEqual(['some/image:1', 'Name another one with --image, or start the Runtime as a program with --program'])
  })

  test.skipIf(process.platform !== 'linux')('on Linux it has the network of the machine', async () => {
    const { args } = await commandOf('Some Linux\n[name=seccomp]', 'run')
    expect(args.slice(args.indexOf('--network'))).toEqual(['--network', 'host', '--security-opt', 'label=disable', 'some/image:1', 'run', '--settings', '/nexgile-dev/runtime.yaml'])
    expect(args).not.toContain('--publish')
  })

  test('in the machine of Docker Desktop, a program beside it carries the connections, and only this machine reaches it', async () => {
    const { args } = await commandOf('Docker Desktop\n[]', 'run')
    expect(args).not.toContain('--network')
    // 4150 is a business system here
    expect(valuesOf(args, '--publish')).toEqual(['127.0.0.1:4170:4151'])
    expect(args.slice(-4)).toEqual([expect.stringContaining('[["0.0.0.0",4151,"127.0.0.1",4170],["127.0.0.1",4150,"host.docker.internal",4150],["127.0.0.1",8080,"host.docker.internal",8080],["127.0.0.1",32768,"host.docker.internal",32768]]'), 'run', '--settings', '/nexgile-dev/runtime.yaml'])
    // to look at the settings needs no port
    const check = await commandOf('Docker Desktop\n[]', 'check')
    expect(check.args).not.toContain('--publish')
    expect(valuesOf(check.args, '--name')).toEqual([`nexgile-dev-${place.keys.id}-check`])
    expect(check.args.slice(-3)).toEqual(['check', '--settings', '/nexgile-dev/runtime.yaml'])
  })

  test('for the tests of a package it takes what they need, reaches the systems of this machine, and nobody reaches it', async () => {
    const more = ['--package', 'package.tar.gz', '--runs', '3']
    const { args } = await commandOf('Docker Desktop\n[]', 'test', {}, more)
    expect(args).not.toContain('--publish')
    expect(valuesOf(args, '--name')).toEqual([`nexgile-dev-${place.keys.id}-runtime`])
    expect(args.slice(-8)).toEqual([expect.stringContaining('["127.0.0.1",8080,"host.docker.internal",8080]'), 'test', '--settings', '/nexgile-dev/runtime.yaml', ...more])
    if (process.platform === 'linux') expect((await commandOf('Some Linux\n[]', 'test', {}, more)).args.slice(-8)).toEqual(['some/image:1', 'test', '--settings', '/nexgile-dev/runtime.yaml', ...more])
  })

  test('the worker with the functions of a package reaches the Runtime of its tests, from this machine alone, and its key is not in the command', async () => {
    const { args, env } = await commandOf('Docker Desktop\n[]', 'test', {}, ['--package', 'package.tar.gz'], 'nxr_the-key-of-the-worker')
    expect(valuesOf(args, '--publish')).toEqual(['127.0.0.1:4170:4151'])
    expect(valuesOf(args, '--env')).toContain('NEXGILE_DEV_WORKER_KEY')
    expect([env.NEXGILE_DEV_WORKER_KEY, args.join('\n').includes('nxr_')]).toEqual(['nxr_the-key-of-the-worker', false])
    expect((await commandOf('Docker Desktop\n[]', 'check', {}, [], 'nxr_the-key-of-the-worker')).args).not.toContain('--publish')
  })

  test('the service that makes sealed boxes is a container of its own: only it reaches Docker, only this machine reaches it, and its key is not in the command', async () => {
    const boxesOf = async (info: string, address: string) => imageLauncher('some/image:1', () => docker(info), place, around({ PATH: '/bin', OTHER_KEY: 'other-key' })).boxes('boxes.yaml', 4220, address, { NEXGILE_DEV_BOXES_KEY: 'the-key-of-the-boxes' })
    const { args, env, listen, socket } = await boxesOf('Docker Desktop\n[]', 'unix:///Users/me/.docker/run/docker.sock')
    expect([listen, socket]).toEqual(['0.0.0.0:4160', 'unix:///var/run/docker.sock'])
    expect(valuesOf(args, '--name')).toEqual([`nexgile-dev-${place.keys.id}-boxes`])
    expect(valuesOf(args, '--publish')).toEqual(['127.0.0.1:4220:4160'])
    expect(valuesOf(args, '--env')).toEqual(['NEXGILE_DEV_BOXES_KEY'])
    expect([env.NEXGILE_DEV_BOXES_KEY, args.join('\n').includes('the-key-of')]).toEqual(['the-key-of-the-boxes', false])
    expect(args).toEqual(expect.arrayContaining(['--read-only', '--cap-drop', 'ALL', 'no-new-privileges', '--rm', '--interactive']))
    const doubled = folder.replaceAll('"', '""')
    expect(valuesOf(args, '--mount')).toEqual(['type=bind,"src=/var/run/docker.sock",dst=/var/run/docker.sock', `type=bind,"src=${doubled}/pkg/.nexgile/dev/boxes.yaml",dst=/etc/nexgile-agents/boxes.yaml,readonly`])
    expect(args.slice(-5)).toEqual(['some/image:1', 'boxes', 'serve', '--settings', '/etc/nexgile-agents/boxes.yaml'])
  })

  test.skipIf(process.platform !== 'linux')('on Linux it gets the socket that the command of Docker itself uses', async () => {
    const { args } = await imageLauncher('some/image:1', () => docker('Some Linux\n[]'), place, around()).boxes('boxes.yaml', 4220, 'unix:///run/user/7/docker.sock', {})
    expect(valuesOf(args, '--mount')[0]).toBe('type=bind,"src=/run/user/7/docker.sock",dst=/var/run/docker.sock')
  })

  test('the certificates of a company go in with it', async () => {
    writeFileSync(join(folder, 'ca.pem'), 'x')
    const { args } = await commandOf('Some Linux\n[]', 'run', { NODE_EXTRA_CA_CERTS: 'ca.pem' })
    expect(valuesOf(args, '--env')).toContain(`NODE_EXTRA_CA_CERTS=/nexgile-files${folder}/ca.pem`)
    expect(valuesOf(args, '--mount').at(-1)).toEndWith('/ca.pem",readonly')
  })

  test('a file has its own path in the container, also one of Windows', () => {
    const { seen } = imageLauncher('some/image:1', () => docker(''), place, around())
    expect(['/home/me/key.txt', 'C:\\Users\\Me\\key.txt', '\\\\server\\share\\key.txt'].map(seen)).toEqual(['/nexgile-files/home/me/key.txt', '/nexgile-files/C/Users/Me/key.txt', '/nexgile-files/server/share/key.txt'])
  })

  test.skipIf(process.platform === 'win32')('a port that somebody took in the same moment is told apart from another end', async () => {
    const ends = async (words: string) => {
      writeFileSync(join(folder, 'docker'), `#!/bin/sh\necho "${words}" >&2\necho >&2\necho "Run 'docker run --help' for more information" >&2\nexit 125\n`)
      chmodSync(join(folder, 'docker'), 0o755)
      const program = openProgram(imageLauncher('some/image:1', () => docker('Docker Desktop\n[]'), place, around({ PATH: `${folder}:/usr/bin:/bin` })), place)
      return program.start('{"address":"http://127.0.0.1:9"}', {}, 'http://127.0.0.1:9', new AbortController().signal).then(() => null, (err: unknown) => err)
    }
    expect(await ends('docker: Error response from daemon: Bind for 127.0.0.1:4170 failed: port is already allocated')).toMatchObject({ code: 'port_taken' })
    expect(await ends('docker: Error response from daemon: invalid mount config')).toMatchObject({ code: 'runtime_failed', message: expect.stringContaining('The Runtime ended by itself with 125: docker: Error response from daemon: invalid mount config.') })
  })

  test.skipIf(process.platform === 'win32')('a container that Docker does not start says why, and not only where the help of Docker is', async () => {
    const checked = async (exit: number, words: string) => {
      writeFileSync(join(folder, 'docker'), `#!/bin/sh\necho "${words}" >&2\necho >&2\necho "Run 'docker run --help' for more information" >&2\nexit ${exit}\n`)
      chmodSync(join(folder, 'docker'), 0o755)
      const program = openProgram(imageLauncher('some/image:1', () => docker('Docker Desktop\n[]'), place, around({ PATH: `${folder}:/usr/bin:/bin` })), place)
      return program.check('{"address":"http://127.0.0.1:9"}', {}).then(() => '', (err: unknown) => (err as Error).message)
    }
    expect(await checked(125, 'docker: Error response from daemon: invalid mount config')).toBe('The Runtime did not start: docker: Error response from daemon: invalid mount config')
    expect(await checked(125, 'docker: invalid reference format')).toBe('The Runtime did not start: docker: invalid reference format')
    expect(await checked(125, '')).toBe('The Runtime did not start: it ended with 125')
    expect(await checked(1, 'Something else')).toBe('The Runtime could not read its settings: Something else')
  })

  test('a Docker without the rights of root is refused with what helps', async () => {
    await expect(commandOf('Some Linux\n[name=seccomp name=rootless]', 'run')).rejects.toThrow('Docker runs without the rights of root here, and its containers do not reach 127.0.0.1 of this machine. Start the Runtime as a program: --program')
  })
})

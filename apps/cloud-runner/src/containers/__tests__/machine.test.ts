import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WorkspaceMachineState } from '@nexgile/shared/protocol'
import { CONTAINERS_MESSAGES } from '../containers.ts'
import { clearPorts, dockerDiskFolder, dockerFiles, engineInstalled, offerPrograms, prepareFolder } from '../folder.ts'
import { whyNoContainers, WorkspaceMachine } from '../index.ts'
import { noMachine } from '../none.ts'

const OFFER = { isOn: true, memoryMb: 3072, diskGb: 12 }
let root: string
let machines: WorkspaceMachine[]

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'machine-')))
  machines = []
  for (const folder of ['config', 'data', 'workspace', 'home/client/cli-plugins']) mkdirSync(join(root, folder), { recursive: true })
  for (const program of ['docker', 'cli-plugins/docker-compose']) writeFileSync(join(root, 'home/client', program), '#!/bin/sh\necho real\n', { mode: 0o755 })
  writeFileSync(join(root, 'system'), `#!/bin/bash\ncd ${root}/data/system && mkdir -p etc usr/{bin,lib,lib64} var/lib bin opt && touch etc/{hosts,hostname,resolv.conf,passwd} usr/bin/{bash,env,cat}\nfor name in $(ls -d /opt/*/ 2> /dev/null); do mkdir -p ".$name"; done\n`, { mode: 0o755 })
})
afterEach(async () => {
  for (const machine of machines) await machine.shutdown()
  rmSync(root, { recursive: true, force: true })
})

const files = () => dockerFiles(join(root, 'docker'))
function make(hasPlatform = true): WorkspaceMachine {
  const machine = new WorkspaceMachine({
    launch: async ({ command, args = [], env }) => !args.includes('machine') ? { file: command === '/bin/bash' ? 'true' : command, args, env } : ({ file: process.execPath, args: [join(import.meta.dir, 'fake-engine.ts'), ...args.slice(args.indexOf('machine'))], env: { ...process.env, ...env } as Record<string, string> }),
    dataDir: join(root, 'data'), configDir: join(root, 'config'), homeDir: join(root, 'data/home'), workspaceRoot: join(root, 'workspace'),
    memoryMb: 8192, commandNproc: null, extraCertificates: undefined, hasPlatform, timeScale: 0.01,
    // The image's program for packages; `system/__tests__` has its tests
    packages: { program: join(root, 'system') },
    containers: { unsupported: null, folder: join(root, 'docker'), home: join(root, 'home'), program: '/engine' },
  })
  machines.push(machine)
  return machine
}
const ask = (path: string) => new Promise<void>((resolve, reject) => {
  const socket = connect(files().socket)
  socket.on('error', reject)
  socket.on('data', () => undefined)
  socket.on('close', () => resolve())
  socket.write(`GET ${path} HTTP/1.1\r\nHost: docker\r\n\r\n`)
})

describe('Docker as the runner has it', () => {
  it('has none until the platform offers it, and tells each change', async () => {
    const machine = make()
    await machine.prepare()
    const told: WorkspaceMachineState[] = []
    machine.onState(state => told.push(state))
    expect(machine.state().docker.status).toBe('off')
    machine.onHeartbeat(undefined)
    expect(told).toEqual([])
    machine.onHeartbeat(OFFER)
    expect(machine.state()).toMatchObject({ docker: { status: 'ready', memoryMb: 3072, diskGb: 12 }, packages: { status: 'working' } })
    expect(told.at(-1)).toEqual(machine.state())
    // Packages are files of the workspace: they are there with the feature, whatever the organisation says about Docker
    machine.onHeartbeat({ ...OFFER, isOn: false })
    expect(machine.state().docker.status).toBe('not-allowed')
    expect(machine.state().packages.status).not.toBe('off')
    machine.onHeartbeat(undefined)
    expect(machine.state()).toMatchObject({ docker: { status: 'off' }, packages: { status: 'off' } })
  })

  it('keeps the offer for its next start, and writes it only when it changed', async () => {
    const first = make()
    first.onHeartbeat(OFFER)
    const file = join(root, 'config/containers-offer.json')
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(OFFER)
    writeFileSync(file, `${JSON.stringify(OFFER)}   `)
    first.onHeartbeat({ ...OFFER })
    expect(readFileSync(file, 'utf8')).toEndWith('   ')
    await first.shutdown()
    const second = make()
    await second.prepare()
    // The first command after the start has both, before any heartbeat
    expect(second.state()).toMatchObject({ docker: { status: 'ready' }, packages: { status: 'ready' } })
    await second.shutdown()
    writeFileSync(file, 'half a fi')
    const third = make()
    await third.prepare()
    expect(third.state()).toMatchObject({ docker: { status: 'off' }, packages: { status: 'off' } })
  })

  it('is there without a platform, as on a developer\'s machine', async () => {
    const machine = make(false)
    await machine.prepare()
    expect(machine.state().docker.status).toBe('ready')
  })

  it('gives the port router one socket while the engine runs', async () => {
    const machine = make()
    machine.onHeartbeat(OFFER)
    expect(machine.inboundSockets()).toEqual([])
    await ask('/ports/8080,5432')
    expect(machine.inboundSockets()).toMatchObject([{ owner: 'docker', terminalId: 'docker', socket: files().portsSocket }])
    const off = await machine.setOn(false)
    expect(off.docker.status).toBe('turned-off')
    expect(machine.inboundSockets()).toEqual([])
    expect((await machine.setOn(true)).docker.status).toBe('ready')
  })

  it('deletes everything when it is asked to', async () => {
    const machine = make()
    machine.onHeartbeat(OFFER)
    await ask('/usage/2')
    const disk = join(dockerDiskFolder(join(root, 'data')), 'docker.img')
    expect(existsSync(disk)).toBe(true)
    expect((await machine.reset()).docker).toMatchObject({ status: 'ready', diskBytes: 0 })
    expect(existsSync(disk)).toBe(false)
  })

  it('says why a machine cannot have it', () => {
    expect(whyNoContainers('arm64', () => true)).toBe(CONTAINERS_MESSAGES.processor)
    expect(whyNoContainers('x64', () => false)).toBe(CONTAINERS_MESSAGES.image)
    expect(whyNoContainers('x64', () => true)).toBeNull()
  })

  it('is nothing in a runner whose commands have no sandbox', () => {
    const none = noMachine()
    expect(none.state()).toMatchObject({ docker: { status: 'off' }, packages: { status: 'off' } })
    for (const ask of [() => none.setOn(true), () => none.reset(), () => none.addPackages(['jq']), () => none.removePackages(['jq'])]) expect(ask).toThrow('no Docker')
  })
})

describe('the folder of Docker', () => {
  it('starts empty, and only the runner sees what is not shared', () => {
    mkdirSync(join(root, 'docker/shared'), { recursive: true })
    writeFileSync(join(root, 'docker/shared/old'), '')
    prepareFolder(files())
    expect(existsSync(join(root, 'docker/shared/old'))).toBe(false)
    writeFileSync(join(files().ports, '8080'), '')
    clearPorts(files())
    expect(existsSync(join(files().ports, '8080'))).toBe(false)
  })

  it('has `docker` as the offer says: the program, the reason, or nothing', () => {
    prepareFolder(files())
    const run = (name: string) => Bun.spawnSync([join(files().bin, name), 'ps'])
    offerPrograms(files(), { from: join(root, 'home/client') })
    expect(run('docker').stdout.toString()).toBe('real\n')
    expect(run('docker-compose').stdout.toString()).toBe('real\n')
    offerPrograms(files(), { refuse: 'It\'s "off"; $(id) `id`.' })
    const refused = run('docker')
    expect([refused.exitCode, refused.stderr.toString()]).toEqual([125, 'It\'s "off"; $(id) `id`.\n'])
    expect(readFileSync(join(root, 'home/client/docker'), 'utf8')).toContain('real')
    offerPrograms(files(), null)
    expect(existsSync(join(files().bin, 'docker'))).toBe(false)
  })

  it('knows an image that has the engine', () => {
    expect(engineInstalled(join(root, 'home'))).toBe(false)
    mkdirSync(join(root, 'home/bin'))
    for (const name of ['linux', 'nexgile-engine', 'dockerd']) writeFileSync(join(root, 'home/bin', name), '')
    expect(engineInstalled(join(root, 'home'))).toBe(true)
  })
})

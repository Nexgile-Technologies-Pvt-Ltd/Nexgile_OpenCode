import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import type { ContainersState } from '@nexgile/shared/protocol'
import type { LaunchRequest } from '@nexgile/shared/sandbox/command-launcher'
import { CONTAINERS_MESSAGES, WorkspaceContainers, type WorkspaceContainersOptions } from '../containers.ts'
import { onLogEvent } from '../../log.ts'
import { whyEnded } from '../engine.ts'
import { dockerFiles } from '../folder.ts'

const FAKE = join(import.meta.dir, 'fake-engine.ts')
const OFFER = { isOn: true, memoryMb: 2048, diskGb: 8 }

let root: string
let asked: LaunchRequest[]
let all: WorkspaceContainers[]
let clock: number

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'containers-')))
  asked = []
  all = []
  clock = 1_000_000
  mkdirSync(join(root, 'work/acme/shop'), { recursive: true })
  mkdirSync(join(root, 'home/client/cli-plugins'), { recursive: true })
  writeFileSync(join(root, 'home/client/docker'), '#!/bin/sh\necho real "$@"\n', { mode: 0o755 })
  writeFileSync(join(root, 'home/client/cli-plugins/docker-compose'), '#!/bin/sh\necho compose\n', { mode: 0o755 })
})

afterEach(async () => {
  for (const one of all) await one.shutdown()
  rmSync(root, { recursive: true, force: true })
})

const disk = (name = '') => join(root, 'disk', name)
const files = () => dockerFiles(join(root, 'docker'))

function make(options: Partial<WorkspaceContainersOptions> = {}): WorkspaceContainers {
  const made = new WorkspaceContainers({
    launch: async (request) => {
      asked.push(request)
      const args = request.args ?? []
      return { file: process.execPath, args: [FAKE, ...args.slice(args.indexOf('machine'))], env: { ...process.env, ...request.env } as Record<string, string> }
    },
    unsupported: null, memoryMb: 8192, commandNproc: 4096, diskFolder: disk(), settingsFile: join(root, 'containers.json'),
    workspaceRoot: join(root, 'work'), writable: [join(root, 'worktrees')],
    folder: join(root, 'docker'), home: join(root, 'home'), program: '/engine', now: () => clock, timeScale: 0.01,
    ...options,
  })
  all.push(made)
  return made
}

function ask(path = '/containers/json'): Promise<{ status: number; body: { message?: string; settings?: Record<string, unknown> } | null }> {
  return new Promise((resolve, reject) => {
    const socket = connect(files().socket)
    let text = ''
    socket.on('error', reject)
    socket.on('data', chunk => { text += chunk.toString() })
    socket.on('close', () => {
      const [head = '', body = ''] = text.split('\r\n\r\n')
      resolve({ status: Number(head.split(' ')[1] ?? 0), body: body ? JSON.parse(body) as { message?: string } : null })
    })
    socket.write(`GET ${path.replaceAll(' ', '%20')} HTTP/1.1\r\nHost: docker\r\n\r\n`)
  })
}

const run = (name: string) => spawnSync(join(files().bin, name), ['ps'], { encoding: 'utf8' })
const until = async (done: () => boolean) => {
  for (let i = 0; i < 400 && !done(); i++) await Bun.sleep(10)
  expect(done()).toBe(true)
}

/** A computer with Windows has no Docker of a workspace (docs/cloud/own-machines-windows-macos.md), and these tests use programs, links and file rights of Linux. What the others try is right there, too. */
const notOnWindows = it.skipIf(process.platform === 'win32')

describe('whether there is Docker', () => {
  it('has nothing until the platform offers it: no program, no socket', () => {
    const containers = make()
    expect(containers.state().status).toBe('off')
    expect(readdirSync(files().bin)).toEqual([])
    expect(existsSync(files().socket)).toBe(false)
  })

  notOnWindows('offers the program and the socket, and starts nothing by itself', async () => {
    const containers = make()
    containers.setOffer(OFFER)
    await until(() => existsSync(files().socket))
    expect(containers.state()).toEqual({ status: 'ready', memoryMb: 2048, diskGb: 8, diskBytes: 0, ports: [] })
    expect(run('docker').stdout).toBe('real ps\n')
    expect(run('docker-compose').stdout).toBe('compose\n')
    expect(asked).toEqual([])
  })

  notOnWindows.each([
    ['not allowed', { isOn: false }, {}, 'not-allowed', CONTAINERS_MESSAGES.notAllowed],
    ['the wrong processor', {}, { unsupported: CONTAINERS_MESSAGES.processor }, 'unsupported', CONTAINERS_MESSAGES.processor],
    ['too little memory', {}, { memoryMb: 700 }, 'too-small', CONTAINERS_MESSAGES.tooSmall(512)],
  ] as const)('says why there is none: %s', (_name, offer, options, status, reason) => {
    const containers = make(options)
    containers.setOffer({ ...OFFER, ...offer })
    expect(containers.state()).toMatchObject({ status, reason })
    const said = run('docker')
    expect(said.stderr).toBe(`${reason}\n`)
    expect(said.status).toBe(125)
    expect(existsSync(files().socket)).toBe(false)
  })

  it('takes everything back when the platform offers it no more', async () => {
    const containers = make()
    containers.setOffer(OFFER)
    await until(() => existsSync(files().socket))
    await ask()
    containers.setOffer(null)
    expect(containers.state().status).toBe('off')
    expect(existsSync(files().socket)).toBe(false)
    expect(readdirSync(files().bin)).toEqual([])
    await until(() => existsSync(disk('stopped')))
  })

  notOnWindows('is turned off and on in the workspace, and stays so over a restart of the runner', async () => {
    const containers = make()
    containers.setOffer(OFFER)
    containers.setTurnedOn(false)
    expect(containers.state()).toMatchObject({ status: 'turned-off', reason: CONTAINERS_MESSAGES.turnedOff })
    expect(run('docker').stderr).toBe(`${CONTAINERS_MESSAGES.turnedOff}\n`)
    await containers.shutdown()
    const next = make()
    next.setOffer(OFFER)
    expect(next.state().status).toBe('turned-off')
    next.setTurnedOn(true)
    expect(next.state().status).toBe('ready')
    expect(run('docker').stdout).toBe('real ps\n')
  })

  it('never gets more than its part of the workspace\'s memory', () => {
    const containers = make({ memoryMb: 2048 })
    containers.setOffer({ ...OFFER, memoryMb: 16_384 })
    expect(containers.state().memoryMb).toBe(1228)
  })
})

/** Docker in a workspace needs Linux (docs/cloud/own-machines-windows-macos.md). */
describe.skipIf(process.platform !== 'linux')('the engine', () => {
  it('starts with the first command, once for all that come at the same time, in a sandbox of its own', async () => {
    writeFileSync(join(root, 'disk-made'), '')
    mkdirSync(disk(), { recursive: true })
    writeFileSync(disk('behave'), 'slow')
    const containers = make()
    const told: ContainersState[] = []
    containers.onState(state => told.push(state))
    containers.setOffer(OFFER)
    await until(() => existsSync(files().socket))
    const answers = await Promise.all([ask(), ask('/containers/json'), ask()])
    expect(answers.map(answer => answer.status)).toEqual([200, 200, 200])
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({
      command: '/usr/bin/prlimit', args: ['--nproc=3696:3696', '/engine', 'machine'], purpose: 'engine', cwdReadOnly: true,
      writable: [join(root, 'work'), join(root, 'worktrees'), disk(), files().engine, files().ports], readable: ['.index', '.code-graph', '.releases', '.agent-jobs'].map(name => join(root, 'work', name)),
    })
    expect(answers[0]!.body!.settings).toMatchObject({ kernel: join(root, 'home/bin/linux'), disk: disk('docker.img'), diskMiB: 8192, memoryMiB: 2048, proxy: 'http://127.0.0.1:3128', sockets: files().engine, ports: files().ports })
    expect(told.map(state => state.status).filter((status, i, list) => status !== list[i - 1])).toEqual(['ready', 'starting', 'running'])
    expect(containers.state().diskBytes).toBeGreaterThan(0)
  })

  it('says with the command why it could not start, and the next command tries again', async () => {
    mkdirSync(disk(), { recursive: true })
    writeFileSync(disk('behave'), 'fail there is not enough space on the workspace\'s disk')
    const containers = make()
    containers.setOffer(OFFER)
    await until(() => existsSync(files().socket))
    const refused = await ask()
    expect(refused.status).toBe(503)
    expect(refused.body!.message).toBe('Docker could not start in this workspace: there is not enough space on the workspace\'s disk')
    expect(containers.state()).toMatchObject({ status: 'failed', reason: 'there is not enough space on the workspace\'s disk' })
    rmSync(disk('behave'))
    expect((await ask()).status).toBe(200)
    expect(containers.state()).toMatchObject({ status: 'running' })
    expect(containers.state().reason).toBeUndefined()
  })

  it('tells the next command that it had ended by itself, and starts again meanwhile', async () => {
    const containers = make()
    containers.setOffer(OFFER)
    await until(() => existsSync(files().socket))
    await ask('/ports/8080')
    await until(() => containers.state().ports.length > 0)
    await ask('/die/it had no memory left').catch(() => null)
    await until(() => containers.state().status === 'failed')
    expect(containers.state().ports).toEqual([])
    expect(readdirSync(files().ports)).toEqual([])
    // Docker's client asks first whether anybody is there, and shows nothing of the answer
    expect(await ask('/v1.57/_ping')).toEqual({ status: 200, body: null })
    const said = await ask('/v1.57/containers/json')
    expect(said.status).toBe(503)
    expect(said.body!.message).toBe('Docker had ended by itself (it had no memory left), and its containers with it. It starts again now: run the command once more.')
    expect((await ask()).status).toBe(200)
    expect(readFileSync(disk('starts'), 'utf8')).toBe('xx')
  })

  it('writes the last words of the small machine into the log, and tells a person the sentence alone', async () => {
    const seen: Array<Record<string, unknown>> = []
    const forget = onLogEvent((event, fields) => { if (event === 'containers.ended') seen.push(fields) })
    try {
      const containers = make()
      containers.setOffer(OFFER)
      await until(() => existsSync(files().socket))
      const words = 'the small machine ended\nkernel: exit status 1\nKernel panic - not syncing: \u001b[1mAttempted to kill init!'
      await ask(`/die/${encodeURIComponent(words)}`).catch(() => null)
      await until(() => containers.state().status === 'failed')
      expect(containers.state().reason).toBe('the small machine ended')
      writeFileSync(disk('behave'), `fail ${words}`)
      expect((await ask()).body!.message).toStartWith('Docker had ended by itself (the small machine ended), and')
      expect((await ask()).body!.message).toBe('Docker could not start in this workspace: the small machine ended')
      const lastWords = 'kernel: exit status 1\nKernel panic - not syncing: [1mAttempted to kill init!'
      expect(seen).toContainEqual({ result: 'failed', reason: 'the small machine ended', lastWords })
      expect(seen).toContainEqual({ result: 'not_started', reason: 'the small machine ended', lastWords })
    } finally {
      forget()
    }
  })

  it('says in words that the system ended it, which does so when a workspace has no memory left', async () => {
    const containers = make()
    containers.setOffer(OFFER)
    await until(() => existsSync(files().socket))
    await ask('/killed').catch(() => null)
    await until(() => containers.state().status === 'failed')
    expect((await ask()).body!.message).toBe('Docker had ended by itself (most likely the workspace had no memory left), and its containers with it. It starts again now: run the command once more.')
  })

  it('tells one of two commands that come at once, and answers the other', async () => {
    const containers = make()
    containers.setOffer(OFFER)
    await until(() => existsSync(files().socket))
    await ask('/die/no reason').catch(() => null)
    await until(() => containers.state().status === 'failed')
    expect((await Promise.all([ask(), ask()])).map(answer => answer.status).sort()).toEqual([200, 503])
  })

  it('tells which ports are open and offers their socket to the port router', async () => {
    const containers = make()
    containers.setOffer(OFFER)
    await until(() => existsSync(files().socket))
    await ask()
    expect(containers.portsSocket()).toBeNull()
    await ask('/ports/8080,5432')
    await until(() => containers.state().ports.length === 2)
    expect(containers.state().ports).toEqual([8080, 5432])
    expect(containers.portsSocket()).toEqual({ socket: files().portsSocket, startedAt: clock })
  })

  it('ends ten minutes after the last command when no container runs, and not before', async () => {
    const containers = make({ timeScale: 1 / 25 })
    containers.setOffer(OFFER)
    await until(() => existsSync(files().socket))
    await ask('/usage/1')
    await until(() => containers.state().containers === 1)
    clock += 3 * 600_000 / 25
    await Bun.sleep(450)
    expect(containers.state().status).toBe('running')
    await ask('/usage/0')
    await until(() => containers.state().containers === 0)
    // The command's connection is closed
    await Bun.sleep(50)
    clock += 599_000 / 25
    await Bun.sleep(450)
    expect(containers.state().status).toBe('running')
    clock += 2_000 / 25
    await until(() => containers.state().status === 'ready')
    expect(existsSync(disk('stopped'))).toBe(true)
    expect((await ask()).status).toBe(200)
  })

  it('stays while a command listens to it', async () => {
    const containers = make()
    containers.setOffer(OFFER)
    await until(() => existsSync(files().socket))
    await ask('/usage/0')
    const events = connect(files().socket)
    events.write('GET /hold HTTP/1.1\r\n\r\n')
    await Bun.sleep(100)
    clock += 600_000
    await Bun.sleep(450)
    expect(containers.state().status).toBe('running')
    events.destroy()
    await Bun.sleep(50)
    clock += 600_000
    await until(() => containers.state().status === 'ready')
  })

  it('takes new limits with its next start, once nothing runs in it', async () => {
    const containers = make()
    containers.setOffer(OFFER)
    await until(() => existsSync(files().socket))
    await ask('/usage/0')
    await until(() => containers.state().containers === 0)
    containers.setOffer({ ...OFFER, memoryMb: 1024 })
    await until(() => containers.state().status === 'ready')
    expect((await ask()).body!.settings).toMatchObject({ memoryMiB: 1024 })
  })

  it('deletes images, containers and volumes when asked, also while it runs', async () => {
    const containers = make()
    containers.setOffer(OFFER)
    await until(() => existsSync(files().socket))
    await ask()
    expect(existsSync(disk('docker.img'))).toBe(true)
    await containers.reset()
    expect(existsSync(disk('docker.img'))).toBe(false)
    expect(containers.state()).toMatchObject({ status: 'ready', diskBytes: 0 })
    expect((await ask()).status).toBe(200)
  })

  it('gives Docker one file with the system\'s certificates, the runner\'s own and those of the relays that are there', async () => {
    writeFileSync(join(root, 'extra.pem'), 'EXTRA')
    writeFileSync(join(root, 'relays.pem'), 'RELAYS\n')
    const containers = make({ extraCertificates: ['extra.pem', 'none.pem', 'relays.pem'].map(name => join(root, name)) })
    containers.setOffer(OFFER)
    await until(() => existsSync(files().socket))
    const file = (await ask()).body!.settings!.certificates as string
    expect(readFileSync(file, 'utf8')).toContain('BEGIN CERTIFICATE')
    expect(readFileSync(file, 'utf8').endsWith('\nEXTRA\nRELAYS\n')).toBe(true)
  })

  it('starts again by itself when containers ran as the runner stopped, and not otherwise', async () => {
    const first = make()
    first.setOffer(OFFER)
    await until(() => existsSync(files().socket))
    await ask('/usage/1')
    await until(() => first.state().containers === 1)
    await first.shutdown()
    const second = make()
    second.setOffer(OFFER)
    await second.goOn()
    expect(second.state().status).toBe('running')
    await until(() => existsSync(files().socket))
    await ask('/usage/2')
    await ask('/usage/0')
    await until(() => second.state().containers === 0)
    await second.shutdown()
    const third = make()
    third.setOffer(OFFER)
    await third.goOn()
    expect(third.state().status).toBe('ready')
  })

  it('writes everything to the disk when the runner stops', async () => {
    const containers = make()
    containers.setOffer(OFFER)
    await until(() => existsSync(files().socket))
    await ask()
    await containers.shutdown()
    expect(readFileSync(disk('stopped'), 'utf8')).toBe('as asked')
    expect(existsSync(files().socket)).toBe(false)
  })
})

it('keeps a sentence of the engine\'s last words', () => {
  expect(whyEnded('\u001b[31mThe disk is full.\u001b[0m\nKernel panic - not syncing\n')).toBe('[31mThe disk is full. [0m')
  expect(whyEnded('  \n')).toBe('')
})

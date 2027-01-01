/** The shells of people who come with SSH (CLI-4): one sandbox for each, when it starts, and when it ends. Without a sandbox and without an SSH server: those are in ssh.test.ts. */
import { afterAll, afterEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import { TUNNEL_LIMITS } from '@nexgile/platform-client'
import { SSH_DOOR_PORT } from '@nexgile/platform-client/internal'
import type { CommandLauncher, LaunchRequest } from '@nexgile/shared/sandbox/command-launcher'
import { groupsFile, IDLE_MS, LONGEST_MS, MOST_PEOPLE, PersonShells, type PersonShellsOptions, sandboxOf, usersFile, type Entered } from '../shells.ts'

const EDDIE = { holder: '0b8f3f1e-1111-4111-8111-111111111111', person: '0b8f3f1e-1111-4111-8111-111111111111', host: 'shop-demo' }
const MIA = { ...EDDIE, holder: '0b8f3f1e-2222-4222-8222-222222222222', person: '0b8f3f1e-2222-4222-8222-222222222222' }
const TOKEN = { holder: '0b8f3f1e-3333-4333-8333-333333333333', person: null, host: 'shop-demo' }
const KEY = 'ssh-ed25519 AAAAkey'
const FAKE_DOOR = join(import.meta.dir, 'fixtures', 'fake-door.mjs')

const dir = mkdtempSync(join(tmpdir(), 'nx-sh-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
const places = new Set<PersonShells>()
afterEach(async () => {
  await Promise.all([...places].map((one) => one.shutdown()))
  places.clear()
})

let round = 0
function place(more: Partial<PersonShellsOptions> = {}, env: Record<string, string> = {}) {
  const root = join(dir, String(++round))
  const [workspaceRoot, configDir, homeDir] = [join(root, 'workspace'), join(root, 'config'), join(root, 'home')]
  for (const path of [workspaceRoot, join(configDir, 'worktrees'), homeDir]) mkdirSync(path, { recursive: true })
  const launched: LaunchRequest[] = []
  const released: string[] = []
  const asked: number[] = []
  const signedIn: Array<[string, string | null]> = []
  let clock = Date.now()
  const state = join(root, 'state.json')
  const launch: CommandLauncher = Object.assign(async (request: LaunchRequest) => {
    launched.push(request)
    const inboundSocket = join(root, `${launched.length}.sock`)
    return { file: request.command, args: request.args!, env: { PATH: process.env.PATH!, FAKE_DOOR_SOCKET: inboundSocket, FAKE_DOOR_FILE: state, ...env }, inboundSocket }
  }, { release: ({ sessionId }: { sessionId?: string }) => { released.push(sessionId!) } })
  const shells = new PersonShells({
    launch, dataDir: root, configDir, homeDir, workspaceRoot, node: Bun.which('node')!, env: () => ({ PATH: process.env.PATH, LANG: 'C.UTF-8' }), isOn: () => true, door: FAKE_DOOR,
    ports: { attempt: async (port) => { asked.push(port); return { result: 'no_listener' } } },
    personGit: { shellOpened: async (sandbox, person) => { signedIn.push([sandbox, person]) } },
    // a look each 100 ms, by a clock that the test moves
    timeScale: 1 / 300, now: () => clock, ...more,
  })
  places.add(shells)
  return { shells, launched, released, asked, signedIn, root, homeDir, state, pass: (ms: number) => { clock += ms / 300 } }
}

const until = async (isSo: () => boolean, what: string) => {
  for (const end = Date.now() + 8_000; !isSo();) {
    if (Date.now() > end) throw new Error(`${what} did not happen`)
    await Bun.sleep(10)
  }
}
const there = (entered: Entered): Exclude<Entered, { no: unknown }> => {
  if ('no' in entered) throw new Error(`no: ${entered.no}`)
  return entered
}
const hear = (stream: Duplex): Promise<string> => new Promise((resolve) => stream.once('data', (data) => resolve(String(data))))

describe('a person\'s shells', () => {
  it('start with the first connection, as a command of the workspace\'s terminals in the person\'s name, and take the next ones', async () => {
    const { shells, launched, signedIn, root, homeDir } = place({ startFolder: () => '/w/shop-demo' })
    const one = there(await shells.ssh(EDDIE, KEY))
    expect(await hear(one.stream)).toBe('hello AAAAkey\n')
    expect(one).toMatchObject({ hostKey: 'ssh-ed25519 AAAAhost', user: usersFile(readFileSync('/etc/passwd', 'utf8'), homeDir).user })
    const two = there(await shells.ssh(EDDIE, 'ssh-ed25519 AAAAother'))
    expect(await hear(two.stream)).toBe('hello AAAAother\n')
    expect(launched).toHaveLength(1)
    const own = join(root, '.nexgile-ssh', 'people', EDDIE.holder)
    expect(launched[0]).toMatchObject({ purpose: 'terminal', interactive: true, sessionId: sandboxOf(EDDIE.holder), writable: [join(root, 'config', 'worktrees'), join(own, 'own')], env: { NEXGILE_SSH_HOST: 'shop-demo', HISTFILE: join(own, 'own', 'bash_history'), HOME: homeDir } })
    // What is mounted in the home folder or in /etc lies outside of what the sandbox can write: a link in its place would lead anywhere
    for (const { source } of launched[0]!.mounts!) expect([source, source.startsWith(`${join(own, 'own')}/`), existsSync(source)]).toEqual([source, false, true])
    expect(launched[0]!.mounts!.filter(({ isReadOnly }) => isReadOnly).map(({ target }) => target)).toEqual(['/etc/passwd', '/etc/group'])
    expect(signedIn).toEqual([[sandboxOf(EDDIE.holder), EDDIE.person]])
    expect(shells.count()).toEqual({ people: 1, lines: 2 })
  })

  it('are one sandbox for each person, and a service token\'s are nobody\'s', async () => {
    const { shells, launched, signedIn } = place()
    await Promise.all([shells.ssh(EDDIE, KEY), shells.ssh(EDDIE, KEY), shells.ssh(MIA, KEY), shells.ssh(TOKEN, KEY)].map(async (one) => there(await one)))
    expect(launched.map(({ sessionId }) => sessionId).sort()).toEqual([EDDIE, MIA, TOKEN].map(({ holder }) => sandboxOf(holder)).sort())
    expect([EDDIE, MIA, TOKEN].map(({ holder }) => shells.personOf(sandboxOf(holder)))).toEqual([EDDIE.person, MIA.person, null])
    expect(signedIn.find(([sandbox]) => sandbox === sandboxOf(TOKEN.holder))).toEqual([sandboxOf(TOKEN.holder), null])
    expect(shells.personOf('a-chat')).toBeNull()
    expect(shells.inboundSockets().map(({ owner, except }) => [owner, except])).toEqual([EDDIE, MIA, TOKEN].map(({ holder }) => [`ssh-${holder}`, [SSH_DOOR_PORT]]))
  })

  it('find the secrets of their person, and a service token\'s nobody\'s (CTL-8)', async () => {
    const heard: string[] = []
    const ownSecrets = { isOn: true, shellOpens: async (key: string, sandbox: string, person: string) => { heard.push(`opens ${key} ${sandbox} ${person}`) }, shellClosed: (key: string) => { heard.push(`closed ${key}`) } }
    const { shells, launched } = place({ ownSecrets })
    const { stream, line } = there(await shells.ssh(EDDIE, KEY))
    there(await shells.ssh(TOKEN, KEY))
    const his = sandboxOf(EDDIE.holder)
    expect(heard).toEqual([`opens ${his} ${his} ${EDDIE.person}`])
    expect(launched.map(({ env }) => String(env!.PROMPT_COMMAND).includes('NEXGILE_OWN_SECRETS'))).toEqual([true, false])
    stream.destroy()
    // the platform says that they may not be there any more
    line.over(true)
    await until(() => heard.length === 2, 'the end of the shell')
    expect(heard[1]).toBe(`closed ${his}`)
    const off = place({ ownSecrets: { ...ownSecrets, isOn: false } })
    there(await off.shells.ssh(EDDIE, KEY))
    expect(JSON.stringify(off.launched[0]!.env)).not.toContain('OWN_SECRETS')
  })

  it('say why when they cannot start, and start at the next try', async () => {
    const env: Record<string, string> = { FAKE_DOOR_FAILS: '1' }
    const { shells, launched } = place({}, env)
    expect(await shells.ssh(EDDIE, KEY)).toEqual({ no: 'failed' })
    expect(shells.count()).toEqual({ people: 0, lines: 0 })
    delete env.FAKE_DOOR_FAILS
    // the launcher of the test keeps the object: the second start has no reason to fail
    Object.assign(env, { FAKE_DOOR_FAILS: '' })
    there(await shells.ssh(EDDIE, KEY))
    expect(launched).toHaveLength(2)
  })

  it('are refused when the switch is off, when a person has too many connections, and when too many people have some', async () => {
    let isOn = false
    const { shells } = place({ isOn: () => isOn })
    expect(await shells.ssh(EDDIE, KEY)).toEqual({ no: 'off' })
    isOn = true
    const lines = await Promise.all(Array.from({ length: TUNNEL_LIMITS.perPerson }, async () => there(await shells.ssh(EDDIE, KEY))))
    expect(await shells.ssh(EDDIE, KEY)).toEqual({ no: 'too_many' })
    there(await shells.ssh(MIA, KEY))
    lines[0]!.line.over()
    there(await shells.ssh(EDDIE, KEY))
    const others = Array.from({ length: MOST_PEOPLE - 2 }, (_, i) => ({ holder: `0b8f3f1e-4444-4444-8444-${String(i).padStart(12, '0')}`, person: null, host: 'w' }))
    await Promise.all(others.map(async (one) => there(await shells.ssh(one, KEY))))
    expect(await shells.ssh(TOKEN, KEY)).toEqual({ no: 'too_many' })
    isOn = false
    expect(await shells.applySwitch()).toBe(MOST_PEOPLE)
    expect(shells.count()).toEqual({ people: 0, lines: 0 })
  }, 30_000)

  it('end when nobody was there for half an hour, later when something still runs, and never while somebody is connected', async () => {
    const { shells, state, pass, released } = place()
    const { stream, line } = there(await shells.ssh(EDDIE, KEY))
    writeFileSync(state, '{"others":1,"typedAt":0}')
    await Bun.sleep(150)
    pass(LONGEST_MS * 2)
    await Bun.sleep(250)
    expect(shells.count().people).toBe(1)
    stream.destroy()
    line.over()
    // a job in tmux goes on
    pass(IDLE_MS * 2)
    await Bun.sleep(250)
    expect(shells.count().people).toBe(1)
    pass(LONGEST_MS)
    await until(() => shells.count().people === 0 && released.length === 1, 'the end after the longest time')
    writeFileSync(state, '{"others":0,"typedAt":0}')
    there(await shells.ssh(EDDIE, KEY)).line.over()
    pass(IDLE_MS / 2)
    await Bun.sleep(250)
    expect(shells.count().people).toBe(1)
    pass(IDLE_MS)
    await until(() => shells.count().people === 0, 'the end after half an hour')
    await until(() => released.length === 2, 'the sandboxes are taken away')
  })

  it('end at once with their person\'s last connection when that one may not be there any more, whatever still runs', async () => {
    const { shells, state } = place()
    writeFileSync(state, '{"others":3,"typedAt":0}')
    const [laptop, desktop] = [there(await shells.ssh(EDDIE, KEY)), there(await shells.ssh(EDDIE, KEY))]
    there(await shells.ssh(MIA, KEY))
    await Bun.sleep(100)
    // signed out on one computer, and still there with the other one
    laptop.line.over(true)
    await Bun.sleep(100)
    expect(shells.count().people).toBe(2)
    const ended = new Promise<void>((resolve) => desktop.stream.once('end', () => resolve()))
    desktop.stream.resume()
    desktop.line.over(true)
    await ended
    expect(shells.count()).toEqual({ people: 1, lines: 1 })
  })

  it('tell every connection why they end', async () => {
    const heard: string[] = []
    let isOn = true
    const { shells } = place({ isOn: () => isOn })
    const watched = async (name: string) => there(await shells.ssh(EDDIE, KEY)).line.onGone((why) => heard.push(`${name} ${why}`))
    await watched('one')
    await watched('two')
    isOn = false
    await shells.applySwitch()
    isOn = true
    await watched('three')
    await shells.shutdown()
    expect(heard).toEqual(['one off', 'two off', 'three workspace_stopped'])
    expect(await shells.ssh(EDDIE, KEY)).toEqual({ no: 'off' })
  })

  it('start again with other variables of the workspace or under its new name, when nobody is there and nothing runs', async () => {
    const variables: Record<string, string> = { A: '1' }
    const { shells, launched, state } = place({ variables: () => variables })
    const first = there(await shells.ssh(EDDIE, KEY))
    variables.A = '2'
    // somebody is there: the second connection has the variables of the first one
    const second = there(await shells.ssh(EDDIE, KEY))
    expect(launched).toHaveLength(1)
    for (const { line, stream } of [first, second]) { stream.destroy(); line.over() }
    writeFileSync(state, '{"others":1,"typedAt":0}')
    await Bun.sleep(150)
    there(await shells.ssh(EDDIE, KEY)).line.over()
    expect(launched).toHaveLength(1)
    writeFileSync(state, '{"others":0,"typedAt":0}')
    await Bun.sleep(150)
    there(await shells.ssh(EDDIE, KEY)).line.over()
    expect(launched).toHaveLength(2)
    there(await shells.ssh({ ...EDDIE, host: 'shop' }, KEY))
    expect(launched.map(({ env }) => env?.NEXGILE_SSH_HOST)).toEqual(['shop-demo', 'shop-demo', 'shop'])
  })

  it('count as use of the workspace when somebody connects, types or moves bytes, and not when a window is only open', async () => {
    const { shells, state, pass } = place()
    const while_ = 15 * 60_000 / 300
    const { line } = there(await shells.ssh(EDDIE, KEY))
    expect(shells.active(while_)).toBe(1)
    pass(20 * 60_000)
    line.bytes(500, 2_000)
    await Bun.sleep(250)
    expect(shells.active(while_)).toBe(0)
    line.bytes(20_000, 0)
    await until(() => shells.active(while_) === 1, 'many bytes')
    pass(20 * 60_000)
    expect(shells.active(while_)).toBe(0)
    writeFileSync(state, JSON.stringify({ others: 1, typedAt: Date.now() + 60_000 }))
    await until(() => shells.active(while_) === 1, 'a key that was pressed')
  })
})

describe('the ports of a workspace', () => {
  const servers: net.Server[] = []
  afterEach(() => { for (const one of servers.splice(0)) one.close() })
  const listen = async () => {
    const server = net.createServer((socket) => socket.end('here'))
    servers.push(server)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    return (server.address() as net.AddressInfo).port
  }

  it('are the ones of the person\'s own sandbox first, then those of the others', async () => {
    const port = await listen()
    const { shells, asked } = place({ whatIs: (one) => (one === port ? 'postgres' : null) })
    const own = there(await shells.port(EDDIE, port))
    expect([await hear(own.stream), own.what, asked]).toEqual(['here', 'postgres', []])
    expect(await shells.port(EDDIE, 1)).toEqual({ no: 'nothing_there' })
    expect(asked).toEqual([1])
    expect(shells.count().lines).toBe(1)
  })

  it('come from another sandbox through the port router, with its limit, and never the port of the SSH server', async () => {
    const far = net.connect({ port: await listen(), host: '127.0.0.1' })
    let isFull = false
    const orders: unknown[] = []
    const { shells, launched } = place({ ports: { attempt: async (_port, order) => { orders.push(order); return isFull ? { result: 'limit' } : { result: 'ok', stream: far, owner: 'a-chat' } } } })
    expect(await shells.port(EDDIE, SSH_DOOR_PORT)).toEqual({ no: 'nothing_there' })
    expect(launched).toHaveLength(0)
    expect(there(await shells.port(EDDIE, 1))).toMatchObject({ what: 'program', stream: far })
    expect(orders).toEqual([{ isKept: true, attemptMs: expect.any(Number) }])
    isFull = true
    expect(await shells.port(EDDIE, 1)).toEqual({ no: 'too_many' })
  })
})

describe('who one is in there', () => {
  it('is the runner\'s user with a shell, under the name that the image has for it, or one of ours', () => {
    const image = 'root:x:0:0:root:/root:/bin/bash\nnexgile:x:10001:10001::/data/home:/usr/sbin/nologin\n'
    expect(usersFile(image, '/data/home', 10001, 10001)).toEqual({ user: 'nexgile', text: 'root:x:0:0:root:/root:/bin/bash\nnexgile:x:10001:10001::/data/home:/bin/bash\n' })
    expect(usersFile(image, '/data/home', 12345, 0).text).toBe('root:x:0:0:root:/root:/bin/bash\nnexgile:x:12345:0::/data/home:/bin/bash\n')
    expect(groupsFile('root:x:0:\ntty:x:5:\nnexgile:x:10001:\n')).toBe('root:x:0:\nnexgile:x:10001:\n')
  })
})

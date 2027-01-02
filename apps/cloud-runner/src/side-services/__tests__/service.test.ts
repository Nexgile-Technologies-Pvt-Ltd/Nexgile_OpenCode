/** What becomes of the databases beside a workspace when somebody chooses, connects, empties, or something breaks (MCH-6). The servers themselves are tried in the runner's image. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RunnerEvent, SideServiceChangedData } from '@nexgile/platform-client/internal'
import { sideDatabaseName, usualChoice, type SideServiceChoice, type SideServiceKind, type SideServicesState } from '@nexgile/shared/protocol'
import { SideServices, type SideServicesOptions } from '../service.ts'
import { FakeEngine } from './fake-engine.ts'

let root: string
let did: string[]
let told: unknown[][]
let engines: Partial<Record<SideServiceKind, FakeEngine>>
let isOffered: boolean
let scripts: string[]
const running: SideServices[] = []

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'side-services-')))
  did = []
  told = []
  engines = {}
  isOffered = true
  scripts = []
  mkdirSync(join(root, 'workspace/acme/shop/db'), { recursive: true })
  mkdirSync(join(root, 'worktrees/th_1'), { recursive: true })
  writeFileSync(join(root, 'workspace/acme/shop/db/seed.sql'), 'one\ntwo\n')
})
afterEach(async () => {
  for (const one of running.splice(0)) await one.shutdown()
  rmSync(root, { recursive: true, force: true })
})

async function serve(over: Partial<SideServicesOptions> = {}): Promise<SideServices> {
  const services = new SideServices({
    launch: (() => { throw new Error('nothing is launched here') }) as unknown as SideServicesOptions['launch'],
    dataDir: join(root, 'data'), workspaceId: 'ws-1', workspaceRoot: join(root, 'workspace'), worktrees: join(root, 'worktrees'), root: join(root, 'run'), home: join(root, 'home'),
    isOffered: () => isOffered, unsupported: null, containerPorts: () => [6379],
    runScript: async (path, folder, _signal, say) => { scripts.push(`${path} ${folder}`); say('filled by hand') },
    // As the platform reads it
    tell: (event) => {
      const { type, userId, data } = RunnerEvent.parse(event)
      expect(type).toBe('side_service.changed')
      const { service, change, version } = SideServiceChangedData.parse(data)
      told.push([service, change, version, userId])
    },
    engine: (kind, options) => (engines[kind] = new FakeEngine(options, did)),
    ...over,
  })
  running.push(services)
  await services.prepare()
  return services
}
const chosen = (kind: SideServiceKind, over: Partial<SideServiceChoice> = {}): SideServiceChoice => ({ ...usualChoice(kind), isOn: true, ...over })
const stateOf = (services: SideServices, kind: SideServiceKind) => services.state().services.find(one => one.kind === kind)!
async function until(services: SideServices, kind: SideServiceKind, status: string): Promise<ReturnType<typeof stateOf>> {
  for (let i = 0; i < 400; i++) {
    const state = stateOf(services, kind)
    if (state.status === status) return state
    await Bun.sleep(5)
  }
  throw new Error(`${kind} is ${stateOf(services, kind).status} and not ${status}`)
}
/** What a command's bridge asks. The answer, or `closed`; the line stays open until `over`. */
function ask(question: string): Promise<{ answer: string; over(): void }> {
  return new Promise((resolve) => {
    const socket = connect({ path: join(root, 'run/shared/ports/ports.sock') })
    socket.on('error', () => undefined)
    socket.once('data', data => resolve({ answer: data.toString().trim(), over: () => socket.destroy() }))
    socket.once('close', () => resolve({ answer: 'closed', over: () => undefined }))
    socket.write(question)
  })
}
const shared = (name: string) => join(root, 'run/shared', name)
const variables = () => JSON.parse(readFileSync(shared('variables.json'), 'utf8')) as Record<string, string>
const TH1 = sideDatabaseName('th_1')

describe('choosing', () => {
  test('nothing is on at first: no port, no variable, no file', async () => {
    const services = await serve()
    expect(services.state().services.map(one => [one.kind, one.status, one.isOn, one.bytes])).toEqual([['postgres', 'off', false, 0], ['mysql', 'off', false, 0], ['redis', 'off', false, 0]])
    expect(readdirSync(shared('ports'))).toEqual(['ports.sock'])
    expect(existsSync(shared('variables.json'))).toBe(false)
    expect((await ask('PORT 5432 app\n')).answer).toBe('closed')
    expect(existsSync(join(root, 'data'))).toBe(false)
  })

  test('one that is on is made, filled, and found by commands; the person and the version are told, and never a password', async () => {
    const services = await serve()
    services.set('postgres', chosen('postgres', { fill: 'db/seed.sql', variables: ['SHOP_DB'] }), 'u-1')
    const state = await until(services, 'postgres', 'ready')
    expect(state).toMatchObject({ version: '16', port: 5432, filled: { path: 'db/seed.sql' }, names: ['SHOP_DB', 'DATABASE_URL', 'PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE'] })
    expect(state.filled!.error).toBeUndefined()
    expect(engines.postgres!.read('app')).toBe('one\ntwo\n')
    expect(readdirSync(shared('ports')).sort()).toEqual(['5432', 'ports.sock'])
    const { PGPASSWORD, SHOP_DB } = variables()
    expect(PGPASSWORD).toMatch(/^[0-9a-f]{48}$/)
    expect(SHOP_DB).toBe(`postgresql://app:${PGPASSWORD}@127.0.0.1:5432/{database}`)
    expect(JSON.stringify([services.state(), services.log('postgres'), services.running(), told])).not.toContain(PGPASSWORD!)
    expect(told).toEqual([['postgres', 'on', '16', 'u-1']])
    // The settings hold them: nobody else on the machine reads the file
    if (process.platform !== 'win32') expect(statSync(join(root, 'data/side-services/settings/services.json')).mode & 0o777).toBe(0o600)
  })

  test('a script fills it as a command of the checkout that has it', async () => {
    writeFileSync(join(root, 'workspace/acme/shop/db/seed.sh'), 'echo')
    const services = await serve()
    services.set('mysql', chosen('mysql', { fill: 'acme/shop/db/seed.sh' }))
    await until(services, 'mysql', 'ready')
    expect(scripts).toEqual([`${join(root, 'workspace/acme/shop/db/seed.sh')} ${join(root, 'workspace/acme/shop')}`])
    expect(services.log('mysql')).toContain('filled by hand')
  })

  test('while a script fills it, the script itself is connected; a thread waits for its end, and has what came of it', async () => {
    writeFileSync(join(root, 'workspace/acme/shop/db/seed.sh'), '')
    let theirs: Promise<{ answer: string; over(): void }> | null = null
    let isAnswered = false
    let own = ''
    await (await serve({
      runScript: async () => {
        own = (await ask('PORT 5432 app\n')).answer
        theirs = ask(`PORT 5432 ${TH1}\n`)
        void theirs.then(() => { isAnswered = true })
        await Bun.sleep(50)
        expect(isAnswered).toBe(false)
        engines.postgres!.write('app', 'from the script')
      },
    })).set('postgres', chosen('postgres', { fill: 'acme/shop/db/seed.sh' }))
    for (let i = 0; i < 400 && !isAnswered; i++) await Bun.sleep(5)
    expect(own).toStartWith('AT ')
    expect((await theirs!).answer).toStartWith('AT ')
    expect(engines.postgres!.read(TH1)).toBe('from the script\n')
  })

  test('a file that stops in the middle leaves an empty database, and its line is said; the next one that is named fills it', async () => {
    writeFileSync(join(root, 'workspace/acme/shop/db/bad.sql'), `${'fine\n'.repeat(299)}WRONG here\n`)
    const services = await serve()
    services.set('postgres', chosen('postgres', { fill: 'db/bad.sql' }))
    expect((await until(services, 'postgres', 'ready')).filled).toMatchObject({ path: 'db/bad.sql', error: 'line 300: WRONG here' })
    expect(engines.postgres!.read('app')).toBe('')
    services.set('postgres', chosen('postgres', { fill: 'db/seed.sql' }))
    for (let i = 0; i < 200 && stateOf(services, 'postgres').filled?.path !== 'db/seed.sql'; i++) await Bun.sleep(5)
    expect(engines.postgres!.read('app')).toBe('one\ntwo\n')
    // There is something in it now: a file that is named later waits until somebody empties it
    writeFileSync(join(root, 'workspace/acme/shop/db/other.sql'), 'three\n')
    services.set('postgres', chosen('postgres', { fill: 'db/other.sql' }))
    await Bun.sleep(50)
    expect(engines.postgres!.read('app')).toBe('one\ntwo\n')
    services.empty('postgres', 'u-2')
    for (let i = 0; i < 200 && stateOf(services, 'postgres').filled?.path !== 'db/other.sql'; i++) await Bun.sleep(5)
    expect(engines.postgres!.read('app')).toBe('three\n')
    expect(told.at(-1)).toEqual(['postgres', 'emptied', '16', 'u-2'])
  })

  test('a file that is not there, that is a folder, or that a link leads out of the workspace to, fills nothing', async () => {
    writeFileSync(join(root, 'secret'), 'secret\n')
    const { symlinkSync } = await import('node:fs')
    symlinkSync(join(root, 'secret'), join(root, 'workspace/acme/shop/db/link.sql'))
    const services = await serve()
    for (const fill of ['db/no.sql', 'acme/shop', 'db/link.sql']) {
      services.set('redis', chosen('redis', { fill }))
      services.empty('redis')
      for (let i = 0; i < 200 && stateOf(services, 'redis').filled?.path !== fill; i++) await Bun.sleep(5)
      expect(stateOf(services, 'redis').filled!.error).toBe(`There is no file ${fill} in the workspace.`)
      expect(engines.redis!.read('app')).toBe('')
    }
  })

  test('what cannot be is refused in words, and changes nothing', async () => {
    const services = await serve()
    services.set('redis', chosen('redis', { port: 5432 }))
    for (const [choice, words] of [[{}, 'Another database has this port.'], [{ port: 80 }, 'from 1024 to 65535'], [{ version: '9' }, 'no such version'], [{ port: 5433, fill: '../x' }, 'without “..”'], [{ port: 5433, variables: ['PATH'] }, 'none that decides how programs run']] as Array<[Partial<SideServiceChoice>, string]>) {
      expect(() => services.set('postgres', chosen('postgres', choice))).toThrow(words)
    }
    expect(stateOf(services, 'postgres').status).toBe('off')
    expect(told).toHaveLength(1)
  })

  test('two people at the same moment: the second one is told, and nothing is overwritten', async () => {
    const services = await serve()
    const seen = usualChoice('postgres')
    services.set('postgres', chosen('postgres'), 'u-1', seen)
    expect(() => services.set('postgres', { ...seen, port: 5999 }, 'u-2', seen)).toThrow('Somebody else changed PostgreSQL meanwhile.')
    expect(stateOf(services, 'postgres')).toMatchObject({ isOn: true, port: 5432 })
    services.set('postgres', chosen('postgres', { port: 5999 }), 'u-2', chosen('postgres'))
    expect(stateOf(services, 'postgres').port).toBe(5999)
    // The same once more is no change, for nobody
    services.set('postgres', chosen('postgres', { port: 5999 }), 'u-2')
    expect(told.map(one => one[1])).toEqual(['on', 'changed'])
  })

  test('a container with the same port is named', async () => {
    const services = await serve()
    services.set('redis', chosen('redis'))
    expect(stateOf(services, 'redis').sharesPort).toBe(true)
    services.set('redis', chosen('redis', { port: 6380 }))
    expect(stateOf(services, 'redis').sharesPort).toBeUndefined()
  })

  test('turned off: the server ends, commands find nothing, and the data is there when it is turned on again', async () => {
    const services = await serve()
    services.set('postgres', chosen('postgres', { fill: 'db/seed.sql' }))
    await until(services, 'postgres', 'ready')
    engines.postgres!.write('app', 'mine')
    services.set('postgres', { ...chosen('postgres', { fill: 'db/seed.sql' }), isOn: false })
    await until(services, 'postgres', 'off')
    expect(readdirSync(shared('ports'))).toEqual(['ports.sock'])
    expect(existsSync(shared('variables.json'))).toBe(false)
    // Whoever turns it on sees it start, at once, and not that it sleeps
    expect(services.set('postgres', chosen('postgres', { fill: 'db/seed.sql' })).services[0]!.status).toBe('starting')
    await until(services, 'postgres', 'ready')
    expect((await ask('PORT 5432 app\n')).answer).toStartWith('AT ')
    expect(engines.postgres!.read('app')).toBe('one\ntwo\nmine\n')
  })

  test('the answer says already that it starts when it is emptied or gets a file; another name for its address stops nobody', async () => {
    const services = await serve()
    services.set('postgres', chosen('postgres'))
    await until(services, 'postgres', 'ready')
    expect(services.set('postgres', chosen('postgres', { variables: ['SHOP_DB'] })).services[0]!.status).toBe('ready')
    expect(services.set('postgres', chosen('postgres', { fill: 'db/seed.sql' })).services[0]!.status).toBe('starting')
    expect((await until(services, 'postgres', 'ready')).filled?.path).toBe('db/seed.sql')
    expect(services.empty('postgres').services[0]!.status).toBe('starting')
    expect((await until(services, 'postgres', 'ready')).filled?.path).toBe('db/seed.sql')
    services.set('postgres', { ...chosen('postgres', { fill: 'db/seed.sql' }), isOn: false })
    await until(services, 'postgres', 'off')
    expect(services.empty('postgres').services[0]!.status).toBe('off')
  })
})

describe('connecting', () => {
  test('each thread has its own, made once from the main one; what they do in it nobody else sees', async () => {
    const services = await serve()
    services.set('postgres', chosen('postgres', { fill: 'db/seed.sql' }))
    await until(services, 'postgres', 'ready')
    const answers = await Promise.all([ask(`PORT 5432 ${TH1}\n`), ask(`PORT 5432 ${TH1}\n`), ask('PORT 5432 app\n')])
    expect(new Set(answers.map(one => one.answer))).toEqual(new Set([`AT ${join(root, 'run/shared/run/postgres-16/socket')}`]))
    expect(did.filter(one => one.startsWith('copyMain'))).toEqual([`copyMain ${TH1}`])
    engines.postgres!.write(TH1, 'migrated')
    expect(engines.postgres!.read('app')).toBe('one\ntwo\n')
    expect(stateOf(services, 'postgres').threads).toBe(1)
    // Somebody dropped it: it stays away
    await engines.postgres!.drop(TH1)
    await ask(`PORT 5432 ${TH1}\n`)
    expect(did.filter(one => one.startsWith('copyMain'))).toHaveLength(1)
    for (const one of answers) one.over()
  })

  test('nonsense, and a port that nobody has, are closed at once', async () => {
    const services = await serve()
    services.set('redis', chosen('redis'))
    await until(services, 'redis', 'ready')
    for (const question of ['PORT 5432 app\n', 'PORT 6379 postgres\n', 'PORT 6379 app;drop\n', 'PORT 06379 app\n', 'PORT 6379 app extra\n', 'GET / HTTP/1.1\n', '\n', `PORT 6379 app_${'x'.repeat(300)}\n`]) expect([question, (await ask(question)).answer]).toEqual([question, 'closed'])
  })

  test('a server that does not start is told in one line, and the next connection tries again', async () => {
    const services = await serve()
    services.set('postgres', chosen('postgres'))
    await until(services, 'postgres', 'ready')
    await engines.postgres!.stop()
    engines.postgres!.breaks.set('start', 'No space left\non device')
    expect((await ask('PORT 5432 app\n')).answer).toBe('NO postgres No space left on device')
    expect(stateOf(services, 'postgres')).toMatchObject({ status: 'failed', reason: 'No space left\non device' })
    await Bun.sleep(1_050)
    expect((await ask('PORT 5432 app\n')).answer).toStartWith('AT ')
    expect(stateOf(services, 'postgres').status).toBe('ready')
  })

  test('nobody used it for a while: it sleeps, and the next connection wakes it; one that is connected keeps it awake', async () => {
    // 15 minutes become 90 ms
    const services = await serve({ timeScale: 0.0001 })
    services.set('postgres', chosen('postgres'))
    await until(services, 'postgres', 'ready')
    const one = await ask('PORT 5432 app\n')
    await Bun.sleep(250)
    expect(stateOf(services, 'postgres').status).toBe('ready')
    one.over()
    await until(services, 'postgres', 'asleep')
    expect(did.at(-1)).toBe('stop')
    const again = await ask('PORT 5432 app\n')
    expect(again.answer).toStartWith('AT ')
    expect(did.at(-1)).toBe('start')
    again.over()
  })

  test('a crash is in the log with its reason, and it starts again by itself; not for ever', async () => {
    const services = await serve()
    services.set('postgres', chosen('postgres'))
    await until(services, 'postgres', 'ready')
    for (let i = 0; i < 5; i++) {
      const { starts } = engines.postgres!
      engines.postgres!.crash('it was ended by SIGKILL')
      await Bun.sleep(20)
      expect(engines.postgres!.starts).toBe(starts + (i < 3 ? 1 : 0))
    }
    expect(services.log('postgres').join('\n')).toContain('Nexgile: it was ended by SIGKILL\nNexgile: it starts again.')
    expect(stateOf(services, 'postgres').status).toBe('failed')
  })
})

describe('what stays', () => {
  test('the choice, the passwords and the data, after the runner started again', async () => {
    const first = await serve()
    first.set('postgres', chosen('postgres', { fill: 'db/seed.sql', port: 5555 }))
    await until(first, 'postgres', 'ready')
    engines.postgres!.write('app', 'mine')
    const { PGPASSWORD } = variables()
    await first.shutdown()
    did = []
    const second = await serve()
    expect(stateOf(second, 'postgres')).toMatchObject({ isOn: true, port: 5555, status: 'asleep' })
    expect(variables().PGPASSWORD).toBe(PGPASSWORD!)
    expect((await ask('PORT 5555 app\n')).answer).toStartWith('AT ')
    expect(did).toEqual(['start'])
    expect(engines.postgres!.read('app')).toBe('one\ntwo\nmine\n')
  })

  test('on the disk of another workspace: the data, with passwords of its own', async () => {
    const first = await serve()
    first.set('postgres', chosen('postgres', { fill: 'db/seed.sql' }))
    await until(first, 'postgres', 'ready')
    const { PGPASSWORD } = variables()
    await first.shutdown()
    did = []
    await serve({ workspaceId: 'ws-2' })
    expect(variables().PGPASSWORD).not.toBe(PGPASSWORD!)
    expect(readFileSync(join(root, 'data/side-services/settings/services.json'), 'utf8')).not.toContain(PGPASSWORD!)
    expect((await ask('PORT 5432 app\n')).answer).toStartWith('AT ')
    expect(did).toEqual(['setPasswords', 'start'])
    expect(engines.postgres!.read('app')).toBe('one\ntwo\n')
  })

  test('the disk was copied for the machine of a thread: what somebody added is there, and the databases of the other threads are not', async () => {
    const about = join(root, 'data/side-services/data/postgres/about.json')
    const [TH2, TH3] = [sideDatabaseName('th_2'), sideDatabaseName('th_3')]
    const first = await serve()
    first.set('postgres', chosen('postgres', { fill: 'db/seed.sql' }))
    await until(first, 'postgres', 'ready')
    engines.postgres!.write('app', 'three')
    for (const thread of [TH1, TH2]) await ask(`PORT 5432 ${thread}\n`)
    await first.shutdown()
    const copied = JSON.parse(readFileSync(about, 'utf8')) as Record<string, unknown>
    // The runner is killed after it has begun with them, or not
    for (const change of [{}, { workspaceId: 'ws-2', strangers: [TH1, TH2] }]) {
      writeFileSync(about, JSON.stringify({ ...copied, ...change }))
      for (const thread of [TH1, TH2]) writeFileSync(join(root, 'data/side-services/data/postgres/16/databases', thread), 'theirs\n')
      did = []
      const services = await serve({ workspaceId: 'ws-2' })
      if ('strangers' in change) await engines.postgres?.setPasswords()
      expect((await ask(`PORT 5432 ${TH3}\n`)).answer).toStartWith('AT ')
      expect(did.filter(one => !one.startsWith('setPasswords'))).toEqual(['start', `drop ${TH1}`, `drop ${TH2}`, `copyMain ${TH3}`])
      expect(engines.postgres!.read('app')).toBe('one\ntwo\nthree\n')
      expect(engines.postgres!.read(TH3)).toBe('one\ntwo\nthree\n')
      expect(stateOf(services, 'postgres')).toMatchObject({ status: 'ready', threads: 1, filled: { path: 'db/seed.sql' } })
      await services.shutdown()
    }
  })

  test('killed while it was made, filled or copied: the same step begins again', async () => {
    const about = join(root, 'data/side-services/data/postgres/about.json')
    const first = await serve()
    first.set('postgres', chosen('postgres', { fill: 'db/seed.sql' }))
    await until(first, 'postgres', 'ready')
    await ask(`PORT 5432 ${TH1}\n`)
    await first.shutdown()
    const whole = JSON.parse(readFileSync(about, 'utf8')) as Record<string, unknown>
    const again = async (change: object) => {
      writeFileSync(about, JSON.stringify({ ...whole, ...change }))
      did = []
      const services = await serve()
      const { answer } = await ask(`PORT 5432 ${TH1}\n`)
      expect(answer).toStartWith('AT ')
      expect(engines.postgres!.read('app')).toBe('one\ntwo\n')
      expect(engines.postgres!.read(TH1)).toBe('one\ntwo\n')
      await services.shutdown()
      return did.map(one => one.split(' ')[0])
    }
    expect(await again({ made: false })).toEqual(['create', 'fill', 'copyMain', 'stop'])
    expect(await again({ filling: true })).toEqual(['start', 'emptyMain', 'fill', 'stop'])
    expect(await again({ threads: { [TH1]: 'copying' } })).toEqual(['start', 'drop', 'copyMain', 'stop'])
  })

  test('a settings file that is broken, or from a newer image, stops nothing', async () => {
    const file = join(root, 'data/side-services/settings/services.json')
    mkdirSync(join(root, 'data/side-services/settings'), { recursive: true })
    for (const text of ['', '{', '[]', '{"services":{"postgres":{"isOn":true,"port":"x"},"mongo":{"isOn":true}}}']) {
      writeFileSync(file, text)
      const services = await serve()
      expect(services.state().services.map(one => one.status)).toEqual(['off', 'off', 'off'])
      await services.shutdown()
    }
    writeFileSync(file, JSON.stringify({ workspaceId: 'ws-1', passwords: { app: 'a', admin: 'b' }, services: { postgres: chosen('postgres', { version: '99' }) } }))
    await serve()
    expect((await ask('PORT 5432 app\n')).answer).toBe('NO postgres This runner has no PostgreSQL 99. Its data stays for the one that has it.')
  })

  test('another version takes everything along; when that does not go through, the older one goes on with all of it', async () => {
    const data = join(root, 'data/side-services/data/postgres')
    // The first try to go over to 18 stops when all of it is there already
    let isBroken = true
    const services = await serve({
      engine: (kind, options) => {
        const engine = new FakeEngine(options, did)
        if (options.version === '18' && isBroken) engine.breaks.set('takeFrom', 'type "abstime" does not exist')
        return (engines[kind] = engine)
      },
    })
    services.set('postgres', chosen('postgres', { fill: 'db/seed.sql' }))
    await until(services, 'postgres', 'ready');
    (await ask(`PORT 5432 ${TH1}\n`)).over()
    services.set('postgres', chosen('postgres', { version: '18', fill: 'db/seed.sql' }))
    expect(await until(services, 'postgres', 'failed')).toMatchObject({ version: '16', reason: 'The data stays in version 16, because it did not go over to 18: type "abstime" does not exist' })
    expect(readdirSync(data).sort()).toEqual(['16', 'about.json'])
    // The one of 16 answers, also after the runner started again
    await services.shutdown()
    isBroken = false
    const again = await serve()
    expect(stateOf(again, 'postgres').version).toBe('16')
    expect((await ask(`PORT 5432 ${TH1}\n`)).answer).toContain('postgres-16')
    expect(engines.postgres!.read(TH1)).toBe('one\ntwo\n')

    again.set('postgres', chosen('postgres', { version: '18', fill: 'db/seed.sql' }))
    expect(await until(again, 'postgres', 'ready')).toMatchObject({ version: '18', threads: 1 })
    expect((await ask(`PORT 5432 ${TH1}\n`)).answer).toContain('postgres-18')
    expect([engines.postgres!.read('app'), engines.postgres!.read(TH1)]).toEqual(['one\ntwo\n', 'one\ntwo\n'])
    expect(readdirSync(data).sort()).toEqual(['18', 'about.json'])
    expect(did.filter(one => one.startsWith('fill'))).toHaveLength(1)
  })

  test('the databases of threads that are gone go', async () => {
    const services = await serve({ timeScale: 0.0001 })
    services.set('redis', chosen('redis'))
    await until(services, 'redis', 'ready')
    const gone = sideDatabaseName('th_gone')
    const [mine, theirs, main] = [await ask(`PORT 6379 ${TH1}\n`), await ask(`PORT 6379 ${gone}\n`), await ask('PORT 6379 app\n')]
    theirs.over()
    // Every ten minutes: 60 ms here
    for (let i = 0; i < 200 && stateOf(services, 'redis').threads > 1; i++) await Bun.sleep(5)
    expect(await engines.redis!.has(gone)).toBe(false)
    expect(await engines.redis!.has(TH1)).toBe(true)
    mine.over()
    main.over()
  })
})

describe('the switch of the organisation', () => {
  test('off: nothing is shown, nothing can be chosen, and what ran ends; on again: as before', async () => {
    const services = await serve()
    const states: SideServicesState[] = []
    services.onState(state => { states.push(state) })
    services.set('postgres', chosen('postgres', { fill: 'db/seed.sql' }))
    await until(services, 'postgres', 'ready')
    isOffered = false
    // Before anybody looked, too
    expect((await ask('PORT 5432 app\n')).answer).toBe('closed')
    services.look()
    expect(services.state()).toEqual({ isOffered: false, services: [] })
    expect(services.running()).toBeNull()
    expect(() => services.set('redis', chosen('redis'))).toThrow('This organisation has no databases beside its workspaces.')
    expect(() => services.empty('postgres')).toThrow('This organisation has no databases beside its workspaces.')
    expect((await ask('PORT 5432 app\n')).answer).toBe('closed')
    expect(existsSync(shared('variables.json'))).toBe(false)
    for (let i = 0; i < 200 && engines.postgres!.isRunning; i++) await Bun.sleep(5)
    expect(engines.postgres!.isRunning).toBe(false)
    for (let i = 0; i < 200 && states.at(-1)?.isOffered !== false; i++) await Bun.sleep(5)
    expect(states.at(-1)).toEqual({ isOffered: false, services: [] })
    isOffered = true
    services.look()
    expect((await ask('PORT 5432 app\n')).answer).toStartWith('AT ')
    expect(engines.postgres!.read('app')).toBe('one\ntwo\n')
    expect(services.running()).toMatchObject([{ kind: 'postgres', name: 'PostgreSQL', version: '16', port: 5432 }])
  })

  test('a machine that cannot have them says why at each', async () => {
    const services = await serve({ unsupported: 'The runner of this workspace has no databases.' })
    expect(services.state().services.map(one => [one.status, one.reason])).toEqual(Array.from({ length: 3 }, () => ['unsupported', 'The runner of this workspace has no databases.']))
    expect(() => services.set('redis', chosen('redis'))).toThrow('The runner of this workspace has no databases.')
    expect(services.running()).toBeNull()
    expect(await services.whyNot()).toBe('The runner of this workspace has no databases.')
  })
})

describe('for the build of an environment', () => {
  test('waits for the first answer of the platform, and says so when the organisation has none', async () => {
    isOffered = false
    const services = await serve({ timeScale: 0.005 })
    setTimeout(() => { isOffered = true }, 60)
    expect(await services.whyNot()).toBeNull()
    isOffered = false
    expect(await services.whyNot(10_000)).toBe('This organisation has no databases beside its workspaces.')
  })

  test('they are there and filled when it goes on, and what they print is heard', async () => {
    const services = await serve()
    const heard: string[] = []
    await services.have({ postgres: { version: '18', fill: 'db/seed.sql' }, redis: {} }, line => { heard.push(line) })
    expect(services.state().services.map(one => [one.kind, one.status, one.version])).toEqual([['postgres', 'ready', '18'], ['mysql', 'off', '8.4'], ['redis', 'ready', '7']])
    expect(heard.join('\n')).toMatch(/PostgreSQL 18 is ready after \d+ ms[^]*db\/seed\.sql fills it[^]*Redis 7 is ready/)
  })

  test('a file that does not go through, and a wrong choice, end the step with the name of the database', async () => {
    writeFileSync(join(root, 'workspace/acme/shop/db/bad.sql'), 'WRONG\n')
    const services = await serve()
    await expect(services.have({ mysql: { fill: 'db/bad.sql' } })).rejects.toThrow('MySQL: db/bad.sql: line 1: WRONG')
    await expect(services.have({ postgres: { port: 3306 } })).rejects.toThrow('PostgreSQL: Another database has this port.')
  })

  test('stopped in the middle: it ends', async () => {
    const services = await serve({ runScript: (_path, _folder, signal) => new Promise((_resolve, reject) => { signal.addEventListener('abort', () => reject(new Error('ended')), { once: true }) }) })
    writeFileSync(join(root, 'workspace/acme/shop/db/seed.sh'), 'sleep 1000')
    const work = new AbortController()
    const step = services.have({ postgres: { fill: 'db/seed.sh' } }, () => undefined, work.signal)
    await until(services, 'postgres', 'filling')
    work.abort(new Error('The build was stopped.'))
    await expect(step).rejects.toThrow('The build was stopped.')
  })
})

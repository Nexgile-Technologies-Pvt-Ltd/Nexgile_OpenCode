/** CTL-8: the runner's side of people's own secrets, with the real bash and the image's real `commands.sh`, and a platform that answers as the real one does. */
import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RunnerPersonalSecretsRequest } from '@nexgile/platform-client/internal'
import { createSecretMask } from '@nexgile/shared/agent/secret-output'
import { CHANGED_SECRETS_ENV, changedSecretsFolder, changedSecretsPlace, OWN_SECRETS_ENV, ownSecretsKnown, ownSecretsNote, ownSecretsPlace, shellOf } from '@nexgile/shared/sandbox'
import { PlatformApiError, type PlatformApi } from '../../platform-api.ts'
import { PROMPT_WITH_OWN_SECRETS } from '../../terminal.ts'
import { onlyVariables, shellText } from '../files.ts'
import { AWAY_MS, OwnSecrets } from '../index.ts'

const COMMANDS = resolve(import.meta.dir, '../../../../../infra/runner/etc/commands.sh')
const ANNA = '01890000-0000-7000-8000-00000000000a'
const BEN = '01890000-0000-7000-8000-00000000000b'

const cleanups: Array<() => void> = []
afterEach(() => {
  for (const clean of cleanups.splice(0)) clean()
})

function made(options: { timeScale?: number } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'own-secrets-'))
  const world = {
    of: { [ANNA]: { DATABASE_PASSWORD: 'anna-pass-word-1' }, [BEN]: { DATABASE_PASSWORD: 'ben-pass-word-2' } } as Record<string, Record<string, string>>,
    nextEnd: null as string | null,
    isHere: true,
    /** What the platform does instead of answering. */
    instead: null as null | (() => Promise<never>),
    /** What happens while it answers. */
    meanwhile: null as null | (() => void),
    /** For whom each session works now. */
    works: { chat: ANNA, other: BEN } as Record<string, string | null>,
    everybodys: {} as Record<string, string>,
    ruledOut: [] as string[],
    asked: [] as string[],
    changed: [] as string[],
    left: [] as string[],
    clock: 1_800_000_000_000,
  }
  const api: PlatformApi = {
    baseUrl: 'http://platform.test',
    async call<T>({ route, token, body, schema }: Parameters<PlatformApi['call']>[0]): Promise<T> {
      expect([route, token]).toEqual(['personal-secrets', 'nrs_x'])
      const { person } = RunnerPersonalSecretsRequest.parse(body)
      world.asked.push(person)
      if (world.instead) return world.instead()
      world.meanwhile?.()
      return schema!.parse({ version: 'ps_x', env: { ...world.of[person] }, nextEnd: world.nextEnd, isHere: world.isHere }) as T
    },
  }
  const own = new OwnSecrets({
    root: join(home, 'own'), api, token: () => 'nrs_x',
    personOf: (id) => world.works[id] ?? null,
    everybodys: () => world.everybodys,
    ruledOut: (names) => names.filter((name) => world.ruledOut.includes(name)),
    changed: (key) => { world.changed.push(key) },
    left: (person) => { world.left.push(person) },
    timeScale: options.timeScale ?? 1,
    now: () => world.clock,
  })
  cleanups.push(() => { own.stop(); rmSync(home, { recursive: true, force: true }) })

  /** What a new bash of the session prints, as the sandbox starts it: only the folder of the person of now, and commands.sh first. */
  const run = (key: string, script: string, env: Record<string, string> = {}) => {
    const place = ownSecretsPlace(key, own.root)
    const child = Bun.spawnSync(['bash', '-c', script], { env: { PATH: process.env.PATH!, HOME: home, BASH_ENV: COMMANDS, ...world.everybodys, ...(place ? { [OWN_SECRETS_ENV]: place } : {}), ...env } })
    return { out: child.stdout.toString().trimEnd(), err: child.stderr.toString().trimEnd() }
  }
  const says = (key: string, name = 'DATABASE_PASSWORD') => run(key, `printf %s "\${${name}-none}"`).out
  return { own, world, home, run, says }
}

const settle = () => Bun.sleep(20)
const down = async (): Promise<never> => { throw new PlatformApiError('personal-secrets', 503, 'unavailable', 'the store is away') }

/** Nobody has secrets of their own on a computer with Windows (docs/cloud/own-machines-windows-macos.md), and these tests read them as bash on Linux does. What the others try is right there, too. */
const notOnWindows = test.skipIf(process.platform === 'win32')

describe('whose secrets a command has', () => {
  notOnWindows('two people have the same name with their own values, and work of nobody has none', async () => {
    const { own, says } = made()
    own.onHeartbeat('ps_1')
    expect(await own.turnBegins('chat')).toEqual({ names: ['DATABASE_PASSWORD'], missing: [] })
    expect(await own.turnBegins('other')).toEqual({ names: ['DATABASE_PASSWORD'], missing: [] })
    expect(await own.turnBegins('of an event')).toBeNull()
    expect([says('chat'), says('other'), says('of an event')]).toEqual(['anna-pass-word-1', 'ben-pass-word-2', 'none'])
    expect(own.commandEnv('chat')).toMatchObject({ [OWN_SECRETS_ENV]: ownSecretsPlace('chat', own.root)! })
    expect(own.commandEnv('of an event')).not.toHaveProperty(OWN_SECRETS_ENV)
  })

  notOnWindows('nobody but the runner itself can read the folder', async () => {
    const { own } = made()
    own.onHeartbeat('ps_1')
    await own.turnBegins('chat')
    for (const path of [own.root, ownSecretsPlace('chat', own.root)!]) expect(statSync(path).mode & 0o777).toBe(0o700)
    expect(statSync(join(ownSecretsPlace('chat', own.root)!, 'env.sh')).mode & 0o777).toBe(0o600)
    expect(statSync(join(own.root, 'known.json')).mode & 0o777).toBe(0o600)
  })

  notOnWindows('somebody else writes into the running turn: the value is gone before anything else happens', async () => {
    const { own, world, says } = made()
    own.onHeartbeat('ps_1')
    await own.turnBegins('chat')
    const before = ownSecretsPlace('chat', own.root)!
    own.turnChanged('chat')
    expect(says('chat')).toBe('anna-pass-word-1')
    world.works.chat = null
    own.turnChanged('chat')
    // also at the place that a program of before still knows
    expect([says('chat'), existsSync(join(before, 'env.sh')), ownSecretsPlace('chat', own.root)]).toEqual(['none', false, null])
  })

  notOnWindows('the next turn of somebody else has another folder, and what the first one left running sees nothing in its own', async () => {
    const { own, world, says } = made()
    own.onHeartbeat('ps_1')
    await own.turnBegins('chat')
    const annas = ownSecretsPlace('chat', own.root)!
    own.turnEnded('chat')
    world.works.chat = BEN
    await own.turnBegins('chat')
    const bens = ownSecretsPlace('chat', own.root)!
    expect([bens === annas, existsSync(annas), says('chat')]).toEqual([false, false, 'ben-pass-word-2'])
  })

  notOnWindows('between two turns nothing lies there, and the folder stays the same for the next one of the same person', async () => {
    const { own, says } = made({ timeScale: 0.005 })
    own.onHeartbeat('ps_1')
    await own.turnBegins('chat')
    const place = own.commandEnv('chat')
    own.turnEnded('chat')
    // a command that was started at the very end still has them
    expect(says('chat')).toBe('anna-pass-word-1')
    await Bun.sleep(150)
    expect(says('chat')).toBe('none')
    expect(readFileSync(join(ownSecretsPlace('chat', own.root)!, 'env.sh'), 'utf8')).not.toContain('anna')
    await own.turnBegins('chat')
    expect([own.commandEnv('chat'), says('chat')]).toEqual([place, 'anna-pass-word-1'])
  })

  notOnWindows('a turn that begins soon after the last one is not ended with it, and somebody else is never waited for', async () => {
    const { own, world, says } = made({ timeScale: 0.005 })
    own.onHeartbeat('ps_1')
    await own.turnBegins('chat')
    own.turnEnded('chat')
    await own.turnBegins('chat')
    await Bun.sleep(150)
    expect(says('chat')).toBe('anna-pass-word-1')
    own.turnEnded('chat')
    world.works.chat = BEN
    const begins = own.turnBegins('chat')
    expect(says('chat')).toBe('none')
    await begins
    await Bun.sleep(150)
    expect(says('chat')).toBe('ben-pass-word-2')
  })

  notOnWindows('a program that goes on after its turn keeps what it began with, in every shell that it starts, until it is taken away', async () => {
    const { own, world, run } = made({ timeScale: 0.005 })
    world.of[ANNA] = { DATABASE_PASSWORD: 'anna-pass-word-1', OTHER: 'anna-other-1' }
    world.everybodys = { OTHER: 'of-everybody' }
    own.onHeartbeat('ps_1')
    await own.turnBegins('chat')
    /** What a shell has that a program of the turn starts now: it comes with the program's variables. */
    const began = JSON.parse(run('chat', `printf '{"DATABASE_PASSWORD":"%s","OTHER":"%s","NEXGILE_OWN_STATE":"%s"}' "$DATABASE_PASSWORD" "$OTHER" "$NEXGILE_OWN_STATE"`).out) as Record<string, string>
    const later = () => run('chat', 'echo "${DATABASE_PASSWORD-none} ${OTHER-none}"', began).out
    own.turnEnded('chat')
    await Bun.sleep(150)
    expect(later()).toBe('anna-pass-word-1 anna-other-1')
    // one of them ends, and then the switch goes off
    world.of[ANNA] = { DATABASE_PASSWORD: 'anna-pass-word-1' }
    own.onHeartbeat('ps_2')
    await settle()
    expect(later()).toBe('anna-pass-word-1 of-everybody')
    own.onHeartbeat(undefined)
    expect(later()).toBe('none of-everybody')
  })

  test('somebody comes in while the platform is asked: the turn begins without', async () => {
    const { own, world, says } = made()
    own.onHeartbeat('ps_1')
    const begins = own.turnBegins('chat')
    world.works.chat = null
    expect([await begins, says('chat')]).toEqual([null, 'none'])
  })

  test('a shell that closes while the platform is asked leaves nothing behind', async () => {
    const { own, world } = made()
    own.onHeartbeat('ps_1')
    world.instead = async () => { own.shellClosed('chat'); return down() }
    await own.shellOpens('chat', 'chat', ANNA)
    expect(world.asked).toEqual([ANNA])
    expect(ownSecretsPlace(shellOf('chat'), own.root)).toBeNull()
    expect(readdirSync(own.root, { withFileTypes: true }).filter((one) => one.isDirectory())).toEqual([])
  })

  test('a person without any has no folder in a chat', async () => {
    const { own, world } = made()
    world.of[ANNA] = {}
    own.onHeartbeat('ps_1')
    expect(await own.turnBegins('chat')).toEqual({ names: [], missing: [] })
    expect(own.commandEnv('chat')).not.toHaveProperty(OWN_SECRETS_ENV)
  })

  test('a deleted chat leaves nothing behind', async () => {
    const { own, world } = made()
    own.onHeartbeat('ps_1')
    await own.turnBegins('chat')
    await own.shellOpens('chat:own:a', 'chat', ANNA)
    own.forget('chat')
    expect(readdirSync(own.root)).toEqual(['known.json'])
    // and for a person who has nothing open here any more, nobody asks
    const asked = world.asked.length
    own.onHeartbeat('ps_2')
    await settle()
    expect(world.asked.length).toBe(asked)
  })
})

describe('the values', () => {
  notOnWindows('come through as they are: line breaks, quotes, signs of the shell, 60 KB, and nothing', async () => {
    const values = { LINES: '-----BEGIN KEY-----\nabc\n\ndef\n', QUOTES: `it's "so" \`id\` $(id) $HOME \\n %s !!`, LARGE: 'x'.repeat(60 * 1024), EMPTY: '', EMOJI: 'grüße 🗝️', EQUAL: 'a=b=c' }
    const { own, world, run } = made()
    world.of[ANNA] = values
    own.onHeartbeat('ps_1')
    await own.turnBegins('chat')
    const { out } = run('chat', `for name in ${Object.keys(values).join(' ')}; do printf '%s\\0' "\${!name-none}"; done`)
    expect(out.split('\0').slice(0, -1)).toEqual(Object.values(values))
  })

  test('a name that would change the shell, or a value that no variable can hold, never gets into the file', () => {
    expect(onlyVariables({ GOOD: '1', PATH: '/x', BASH_ENV: '/x', PROMPT_COMMAND: 'id', HTTPS_PROXY: 'http://x', 'A;id': '1', NUL: 'a\0b' })).toEqual({ GOOD: '1' })
  })

  notOnWindows('the own one counts more than the workspace\'s of the same name, and the workspace\'s comes back when it ends', async () => {
    const { own, world, says, run } = made()
    world.everybodys = { DATABASE_PASSWORD: 'everybodys-pass' }
    own.onHeartbeat('ps_1')
    await own.shellOpens('t', 'chat', ANNA)
    const file = join(ownSecretsPlace(shellOf('t'), own.root)!, 'env.sh')
    // a shell that is open, at two prompts, with the change between them
    const first = readFileSync(file, 'utf8')
    world.of[ANNA] = {}
    own.onHeartbeat('ps_2')
    await settle()
    const second = readFileSync(file, 'utf8')
    const { out } = run('nothing', `${first}\necho "$DATABASE_PASSWORD"\n${second}\necho "$DATABASE_PASSWORD"`)
    expect(out.split('\n')).toEqual(['anna-pass-word-1', 'everybodys-pass'])
    expect(says(shellOf('t'))).toBe('everybodys-pass')
  })

  notOnWindows('what a command sets for itself stays, also in a bash inside it', async () => {
    const { own, run } = made()
    own.onHeartbeat('ps_1')
    await own.turnBegins('chat')
    expect(run('chat', 'DATABASE_PASSWORD=mine bash -c \'echo "$DATABASE_PASSWORD"\'; bash -c \'echo "$DATABASE_PASSWORD"\'').out.split('\n')).toEqual(['mine', 'anna-pass-word-1'])
  })

  notOnWindows('as long as nothing is different a shell hears nothing, whatever it set for itself, and the same person goes on with the same file', async () => {
    const { own, world } = made()
    own.onHeartbeat('ps_1')
    await own.shellOpens('chat', 'chat', ANNA)
    await own.turnBegins('other')
    const files = [shellOf('chat'), 'other'].map((key) => join(ownSecretsPlace(key, own.root)!, 'env.sh'))
    const now = () => files.map((file) => `${statSync(file).ino} ${readFileSync(file, 'utf8')}`)
    const [before, heard] = [now(), world.changed.length]
    own.onHeartbeat('ps_2')
    await settle()
    await own.turnBegins('other')
    expect(world.asked.length).toBeGreaterThan(2)
    expect([now(), world.changed.length]).toEqual([before, heard])
  })

  test('a variable that only a project gives is not taken away from a command that starts', () => {
    const text = shellText({ env: {}, missing: [], before: ['OF_THE_PROJECT'], everybodys: {} })
    expect(text).toContain('[ -z "${NEXGILE_OWN_STATE:-}" ] || unset -v OF_THE_PROJECT')
  })

  notOnWindows('those that a set of rules takes away are not there, and come back with the rules', async () => {
    const { own, world, says } = made()
    world.of[ANNA] = { DATABASE_PASSWORD: 'anna-pass-word-1', DEPLOY_KEY: 'anna-deploy-key' }
    world.ruledOut = ['DEPLOY_KEY']
    own.onHeartbeat('ps_1')
    expect(await own.turnBegins('chat')).toEqual({ names: ['DATABASE_PASSWORD'], missing: [] })
    expect(says('chat', 'DEPLOY_KEY')).toBe('none')
    world.ruledOut = ['DATABASE_PASSWORD']
    own.rulesChanged()
    expect([says('chat'), says('chat', 'DEPLOY_KEY')]).toEqual(['none', 'anna-deploy-key'])
  })

  test('everything that was handed out is known for the results of tools, whoever\'s it was, also after it changed', async () => {
    const { own, world } = made()
    own.onHeartbeat('ps_1')
    await own.turnBegins('chat')
    await own.turnBegins('other')
    world.of[ANNA] = { DATABASE_PASSWORD: 'anna-pass-word-9' }
    own.onHeartbeat('ps_2')
    await settle()
    expect(ownSecretsKnown(own.root)).toEqual([['DATABASE_PASSWORD', 'anna-pass-word-1'], ['DATABASE_PASSWORD', 'ben-pass-word-2'], ['DATABASE_PASSWORD', 'anna-pass-word-9']])
    // the same array while nothing is new: the mask is made once
    expect(ownSecretsKnown(own.root)).toBe(ownSecretsKnown(own.root))
    expect(own.mask('a anna-pass-word-1 b ben-pass-word-2 c anna-pass-word-9')).toBe('a [secret DATABASE_PASSWORD] b [secret DATABASE_PASSWORD] c [secret DATABASE_PASSWORD]')
    expect(createSecretMask(ownSecretsKnown(own.root))!(Buffer.from('anna-pass-word-1').toString('base64'))).toBe('[secret DATABASE_PASSWORD]')
  })
})

describe('current within a minute', () => {
  notOnWindows('a new value, a new name and one that ended count for the next command, in a chat and in a shell that is open', async () => {
    const { own, world, run, says } = made()
    own.onHeartbeat('ps_1')
    await own.turnBegins('chat')
    await own.shellOpens('t', 'chat', ANNA)
    world.of[ANNA] = { API_TOKEN: 'anna-api-token' }
    own.onHeartbeat('ps_2')
    await settle()
    for (const key of ['chat', shellOf('t')]) expect([says(key), says(key, 'API_TOKEN')]).toEqual(['none', 'anna-api-token'])
    // the shell's prompt, before and after, in one shell that goes on
    expect(run(shellOf('t'), `export NEXGILE_OWN_STATE=old DATABASE_PASSWORD=anna-pass-word-1; ${PROMPT_WITH_OWN_SECRETS}; echo "\${DATABASE_PASSWORD-none} $API_TOKEN"`).out).toBe('none anna-api-token')
  })

  test('the same version asks nothing again; a turn a while later does', async () => {
    const { own, world } = made()
    own.onHeartbeat('ps_1')
    await own.turnBegins('chat')
    own.onHeartbeat('ps_1')
    await own.turnBegins('chat')
    expect(world.asked).toEqual([ANNA])
    world.clock += 11_000
    await own.turnBegins('chat')
    expect(world.asked).toEqual([ANNA, ANNA])
  })

  notOnWindows('one that ends is gone at that moment, also when the platform does not answer then', async () => {
    const { own, world, run } = made()
    world.nextEnd = new Date(world.clock + 200).toISOString()
    own.onHeartbeat('ps_1')
    await own.turnBegins('chat')
    world.instead = down
    world.clock += 1_000
    await own.turnBegins('chat')
    const { out, err } = run('chat', 'echo "${DATABASE_PASSWORD-none}"')
    expect([out, err]).toEqual(['none', "nexgile: your own secret DATABASE_PASSWORD is not here right now, because Nexgile's service does not answer. This goes on without."])
  })

  test('at the moment that one ends the platform is asked what is left, without a word from it; for a chat that is gone by then, nobody asks', async () => {
    const { own, world } = made()
    own.onHeartbeat('ps_1')
    world.nextEnd = new Date(world.clock - 400).toISOString()
    await own.turnBegins('chat')
    world.nextEnd = null
    world.meanwhile = () => own.forget('other')
    for (let i = 0; i < 100 && world.asked.length < 2; i++) await settle()
    expect(world.asked).toEqual([ANNA, ANNA])
    world.nextEnd = new Date(world.clock - 400).toISOString()
    expect(await own.turnBegins('other')).toBeNull()
    world.instead = async () => { own.forget('other'); return down() }
    expect(await own.turnBegins('other')).toBeNull()
    const asked = world.asked.length
    await Bun.sleep(300)
    expect(world.asked.length).toBe(asked)
  })

  notOnWindows('the platform cannot say what is new: nothing is given in place of it, and the command names what is missing', async () => {
    const { own, world, run, says } = made()
    own.onHeartbeat('ps_1')
    await own.turnBegins('chat')
    world.instead = down
    own.onHeartbeat('ps_2')
    await settle()
    expect(run('chat', 'echo "${DATABASE_PASSWORD-none}"; bash -c "true"')).toEqual({ out: 'none', err: expect.stringContaining('your own secret DATABASE_PASSWORD is not here right now') })
    // said once, not again by each bash inside
    expect(run('chat', 'bash -c "bash -c true"').err.split('\n')).toHaveLength(1)
    expect(await own.turnBegins('chat')).toEqual({ names: [], missing: ['DATABASE_PASSWORD'] })
    world.instead = null
    own.onHeartbeat('ps_2')
    await settle()
    expect(says('chat')).toBe('anna-pass-word-1')
  })

  notOnWindows('the platform takes too long to say what is new: the turn begins without, and has it when the answer comes', async () => {
    // a quarter of the time: the wait for the answer ends long before the time without a heartbeat
    const { own, world, says } = made({ timeScale: 0.25 })
    own.onHeartbeat('ps_1')
    await own.turnBegins('chat')
    let answers = () => {}
    const slow = new Promise<void>((done) => { answers = done })
    world.of[ANNA] = { DATABASE_PASSWORD: 'anna-pass-word-new' }
    world.instead = async () => { await slow; world.instead = null; return down() }
    own.onHeartbeat('ps_2')
    expect(await own.turnBegins('chat')).toEqual({ names: [], missing: ['DATABASE_PASSWORD'] })
    expect(says('chat')).toBe('none')
    answers()
    for (let i = 0; i < 100 && says('chat') === 'none'; i++) await settle()
    expect(says('chat')).toBe('anna-pass-word-new')
  }, 20_000)

  test('it is switched off while the platform is asked, and then the answer fails: nobody asks again', async () => {
    const { own, world, says } = made({ timeScale: 0.001 })
    own.onHeartbeat('ps_1')
    await own.turnBegins('chat')
    let fails = () => {}
    const slow = new Promise<void>((done) => { fails = done })
    world.instead = async () => { await slow; return down() }
    own.onHeartbeat('ps_2')
    own.onHeartbeat(undefined)
    const asked = world.asked.length
    fails()
    await Bun.sleep(150)
    expect(world.asked).toHaveLength(asked)
    expect(says('chat')).toBe('none')
  })

  notOnWindows('the platform fails, and its heartbeats say that nothing changed: what is there is still right', async () => {
    const { own, world, says } = made()
    own.onHeartbeat('ps_1')
    await own.turnBegins('chat')
    world.instead = down
    world.clock += 60_000
    expect(await own.turnBegins('chat')).toEqual({ names: ['DATABASE_PASSWORD'], missing: [] })
    expect(says('chat')).toBe('anna-pass-word-1')
  })

  notOnWindows('the new value cannot be written, because the disk is full: nothing is given, never the one of before, and it is there once there is room', async () => {
    const { own, world, says } = made()
    own.onHeartbeat('ps_1')
    await own.turnBegins('chat')
    expect(says('chat')).toBe('anna-pass-word-1')
    // what stands where the new file is written to, as a full disk does
    const next = join(ownSecretsPlace('chat', own.root)!, 'env.sh.next')
    mkdirSync(next)
    world.of[ANNA] = { DATABASE_PASSWORD: 'anna-pass-word-3' }
    own.onHeartbeat('ps_2')
    await settle()
    expect(says('chat')).toBe('none')
    rmdirSync(next)
    own.onHeartbeat('ps_3')
    await settle()
    expect(says('chat')).toBe('anna-pass-word-3')
  })

  notOnWindows('nobody knows whether the person has any: it is said, without a name', async () => {
    const { own, world, run } = made()
    world.instead = down
    own.onHeartbeat('ps_1')
    expect(await own.turnBegins('chat')).toEqual({ names: [], missing: null })
    expect(run('chat', 'true').err).toBe("nexgile: your own secrets are not here right now, because Nexgile's service does not answer. This goes on without.")
  })

  notOnWindows('no heartbeat for more than a minute: everything is taken back, and comes back with the next one', async () => {
    const { own, says } = made({ timeScale: 0.01 })
    own.onHeartbeat('ps_1')
    await own.turnBegins('chat')
    await own.shellOpens('t', 'chat', ANNA)
    expect(says('chat')).toBe('anna-pass-word-1')
    await Bun.sleep(AWAY_MS * 0.01 + 100)
    expect([says('chat'), says(shellOf('t'))]).toEqual(['none', 'none'])
    own.onHeartbeat('ps_1')
    await settle()
    expect([says('chat'), says(shellOf('t'))]).toEqual(['anna-pass-word-1', 'anna-pass-word-1'])
  })

  test('who has no place in the workspace any more is reported, and has nothing', async () => {
    const { own, world, says } = made()
    own.onHeartbeat('ps_1')
    await own.shellOpens('t', 'chat', ANNA)
    Object.assign(world, { of: {}, isHere: false })
    own.onHeartbeat('ps_2')
    await settle()
    expect([world.left, says(shellOf('t'))]).toEqual([[ANNA], 'none'])
  })

  test('somebody whose shell is open is looked after every five minutes, also without a change', async () => {
    const { own, world } = made()
    own.onHeartbeat('ps_1')
    await own.shellOpens('t', 'chat', ANNA)
    world.clock += 6 * 60_000
    own.onHeartbeat('ps_1')
    await settle()
    expect(world.asked).toEqual([ANNA, ANNA])
  })
})

describe('the switch', () => {
  test('without a version nobody has anything, and nothing is asked or written', async () => {
    const { own, world, says } = made()
    own.onHeartbeat(undefined)
    expect([own.isOn, await own.turnBegins('chat'), says('chat'), OWN_SECRETS_ENV in own.commandEnv('chat')]).toEqual([false, null, 'none', false])
    await own.shellOpens('t', 'chat', ANNA)
    expect([world.asked, readdirSync(own.root)]).toEqual([[], []])
  })

  notOnWindows('it goes off while people work: a command that starts has nothing, a shell loses it at its next prompt, and both get it back', async () => {
    const { own, says, run } = made()
    own.onHeartbeat('ps_1')
    await own.turnBegins('chat')
    await own.shellOpens('t', 'chat', ANNA)
    own.onHeartbeat(undefined)
    expect([says('chat'), says(shellOf('t'))]).toEqual(['none', 'none'])
    expect(run(shellOf('t'), `export NEXGILE_OWN_STATE=old DATABASE_PASSWORD=anna-pass-word-1; ${PROMPT_WITH_OWN_SECRETS}; echo "\${DATABASE_PASSWORD-none}"`).out).toBe('none')
    own.onHeartbeat('ps_1')
    await settle()
    expect(says(shellOf('t'))).toBe('anna-pass-word-1')
  })

  test('the organisation forbids them between two heartbeats: the platform knows of none, and nothing is kept', async () => {
    const { own, world, says } = made()
    own.onHeartbeat('ps_1')
    await own.turnBegins('chat')
    world.instead = async () => { throw new PlatformApiError('personal-secrets', 404, 'not_found', 'no such route') }
    world.clock += 11_000
    expect(await own.turnBegins('chat')).toEqual({ names: [], missing: [] })
    expect(says('chat')).toBe('none')
  })

  test('the runner stops: nothing is left, and what an earlier run left is deleted at the start', async () => {
    const { own, home, world } = made()
    own.onHeartbeat('ps_1')
    await own.turnBegins('chat')
    own.stop()
    expect(existsSync(own.root)).toBe(false)
    // a heartbeat that was under way brings nothing back, and what ends afterwards is no mistake
    own.onHeartbeat('ps_2')
    for (const id of ['chat', 'nobody-knows-it']) { own.turnEnded(id); own.shellClosed(id) }
    await settle()
    expect([own.isOn, world.asked, existsSync(own.root)]).toEqual([false, [ANNA], false])
    mkdirSync(join(own.root, 'old'), { recursive: true })
    const again = new OwnSecrets({ root: join(home, 'own'), api: null!, token: () => '', personOf: () => null, everybodys: () => ({}), ruledOut: () => [] })
    expect(readdirSync(again.root)).toEqual([])
  })
})

test('what a sign-in to a cloud leaves room for: the names of the place, and word when they change', async () => {
  const { own, world } = made()
  world.of[ANNA] = { AWS_ACCESS_KEY_ID: 'made-up-id-of-anna' }
  own.onHeartbeat('ps_1')
  await own.turnBegins('chat')
  expect([own.valuesOf('chat'), own.valuesOf('other'), world.changed]).toEqual([{ AWS_ACCESS_KEY_ID: 'made-up-id-of-anna' }, {}, ['chat']])
})

describe('what the agent hears', () => {
  test('names and never a value; what is missing; and that they are gone', () => {
    const note = ownSecretsNote({ names: ['A_KEY', 'B_KEY'], missing: ['C_KEY'] }, false)!
    expect(note).toContain('`A_KEY`, `B_KEY`')
    expect(note).toContain('does not answer: `C_KEY`')
    expect(ownSecretsNote({ names: [], missing: null }, false)).toContain('if they have any')
    expect(ownSecretsNote(null, false)).toBeNull()
    expect(ownSecretsNote({ names: [], missing: [] }, false)).toBeNull()
    expect(ownSecretsNote(null, true)).toContain('no secrets of one person any more')
  })
})

describe('a secret of the workspace itself changes while a chat works (LST, #2305)', () => {
  /** A chat whose program began with what was there then. */
  function working(secrets: Record<string, string>, key = 'of an event', plain: Record<string, string> = {}) {
    const all = made()
    all.world.everybodys = { ...plain, ...secrets }
    let current = secrets
    const begins = () => {
      all.own.agentBegins(key)
      const began = { PATH: process.env.PATH!, HOME: all.home, BASH_ENV: COMMANDS, ...all.world.everybodys, ...all.own.commandEnv(key) }
      return (script: string, env: Record<string, string> = {}) => {
        const child = Bun.spawnSync(['bash', '-c', script], { env: { ...began, ...env } })
        expect(child.stderr.toString()).toBe('')
        return child.stdout.toString()
      }
    }
    const change = (after: Record<string, string>) => {
      const before = current
      current = after
      all.world.everybodys = { ...plain, ...after }
      all.own.everybodysChanged(before, after)
    }
    return { ...all, begins, change, command: begins() }
  }
  const TOKEN = 'printf %s "${DEPLOY_TOKEN-none}"'

  notOnWindows('its next command has the new value, whatever is in it, also after the second change; a deleted one is gone, and one that is new is there', () => {
    const { command, change } = working({ DEPLOY_TOKEN: 'old-deploy-1', KEPT: 'kept-value-1' })
    expect(command(TOKEN)).toBe('old-deploy-1')
    const odd = `new $(id) 'it' "is" \`x\` \\ | ) ;; esac\nline 2`
    change({ DEPLOY_TOKEN: odd, KEPT: 'kept-value-1', ADDED: 'added-value-1' })
    expect([command(TOKEN), command('printf %s "$ADDED"'), command('printf %s "$KEPT"')]).toEqual([odd, 'added-value-1', 'kept-value-1'])
    // also in what the command starts
    expect(command("env -u BASH_ENV sh -c 'printf %s \"$DEPLOY_TOKEN\"'")).toBe(odd)
    change({ DEPLOY_TOKEN: 'new-deploy-3', KEPT: 'kept-value-1' })
    expect([command(TOKEN), command('printf %s "${ADDED-none}"')]).toEqual(['new-deploy-3', 'none'])
    change({ KEPT: 'kept-value-1' })
    expect(command(TOKEN)).toBe('none')
    change({ DEPLOY_TOKEN: 'old-deploy-1', KEPT: 'kept-value-1' })
    expect(command(TOKEN)).toBe('old-deploy-1')
  })

  notOnWindows('a value that the project, a hook or the command itself gives under that name stays', () => {
    const { command, change } = working({ DEPLOY_TOKEN: 'old-deploy-1' })
    change({ DEPLOY_TOKEN: 'new-deploy-2', REGION: 'from-the-workspace' })
    expect([command(TOKEN, { DEPLOY_TOKEN: 'the-projects-own' }), command('printf %s "$REGION"', { REGION: 'the-projects-own' })]).toEqual(['the-projects-own', 'the-projects-own'])
    expect(command(`export DEPLOY_TOKEN=for-this-one; bash -c '${TOKEN}'`)).toBe('for-this-one')
    change({})
    expect(command(TOKEN, { DEPLOY_TOKEN: 'the-projects-own' })).toBe('the-projects-own')
  })

  notOnWindows("a plain variable of the workspace's environment gives way to a secret of its name, and comes back when that is deleted", () => {
    const { own, command, change } = working({}, 'of an event', { DEPLOY_TOKEN: 'a-plain-one' })
    expect(command(TOKEN)).toBe('a-plain-one')
    change({ DEPLOY_TOKEN: 'new-deploy-2' })
    expect(command(TOKEN)).toBe('new-deploy-2')
    change({})
    expect(command(TOKEN)).toBe('a-plain-one')
    // it is no secret
    expect(own.mask('a-plain-one new-deploy-2')).toBe('a-plain-one [secret DEPLOY_TOKEN]')
  })

  notOnWindows("a person's own secret of the same name still wins, and without it the workspace's new one is there", async () => {
    const { own, world, command, change } = working({ DATABASE_PASSWORD: 'of-the-workspace-1' }, 'chat')
    own.onHeartbeat('ps_1')
    await own.turnBegins('chat')
    const withOwn = { [OWN_SECRETS_ENV]: ownSecretsPlace('chat', own.root)! }
    const PASSWORD = 'printf %s "${DATABASE_PASSWORD-none}"'
    change({ DATABASE_PASSWORD: 'of-the-workspace-2' })
    expect(command(PASSWORD, withOwn)).toBe('anna-pass-word-1')
    world.works.chat = null
    own.turnChanged('chat')
    expect(command(PASSWORD, withOwn)).toBe('of-the-workspace-2')
  })

  notOnWindows('a program that begins anew finds nothing of before: it cannot read a secret that was deleted', () => {
    const { own, begins, change } = working({ DEPLOY_TOKEN: 'old-deploy-1' })
    change({ DEPLOY_TOKEN: 'new-deploy-2' })
    change({})
    const file = join(changedSecretsFolder(own.root, 'of an event'), 'env.sh')
    expect(existsSync(file)).toBe(true)
    const again = begins()
    expect([existsSync(file), again(TOKEN)]).toEqual([false, 'none'])
    change({ DEPLOY_TOKEN: 'back-again-3' })
    expect(again(TOKEN)).toBe('back-again-3')
  })

  notOnWindows('one that the rules of the chat keep from it is not in its file, also when the rule comes later', () => {
    const { own, world, command, change } = working({ DEPLOY_TOKEN: 'old-deploy-1' })
    const file = () => readFileSync(join(changedSecretsFolder(own.root, 'of an event'), 'env.sh'), 'utf8')
    world.ruledOut = ['PRODUCTION_KEY']
    change({ DEPLOY_TOKEN: 'new-deploy-2', PRODUCTION_KEY: 'of-production-1' })
    expect([command('printf %s "${PRODUCTION_KEY-none}"'), file().includes('of-production-1'), file().includes('new-deploy-2')]).toEqual(['none', false, true])
    world.ruledOut = ['PRODUCTION_KEY', 'DEPLOY_TOKEN']
    own.rulesChanged()
    expect([file().includes('PRODUCTION_KEY'), file().includes('DEPLOY_TOKEN')]).toEqual([false, false])
  })

  notOnWindows('the old and the new value are known for the results of tools, nobody else can read the file, and a deleted chat leaves nothing', () => {
    const { own, change } = working({ DEPLOY_TOKEN: 'old-deploy-1' })
    change({ DEPLOY_TOKEN: 'new-deploy-2' })
    expect(own.mask('a old-deploy-1 b new-deploy-2')).toBe('a [secret DEPLOY_TOKEN] b [secret DEPLOY_TOKEN]')
    const place = changedSecretsPlace('of an event', own.root)!
    expect([statSync(place).mode & 0o777, statSync(join(place, 'env.sh')).mode & 0o777]).toEqual([0o700, 0o600])
    own.forget('of an event')
    expect(changedSecretsPlace('of an event', own.root)).toBeNull()
  })

  notOnWindows('the folder that a program knows stays the same one, so that no change starts it again by itself', () => {
    const { own, change } = working({ DEPLOY_TOKEN: 'old-deploy-1' })
    const before = own.commandEnv('of an event')
    expect(before).toEqual({ [CHANGED_SECRETS_ENV]: changedSecretsPlace('of an event', own.root)! })
    change({ DEPLOY_TOKEN: 'new-deploy-2' })
    own.agentBegins('of an event')
    expect(own.commandEnv('of an event')).toEqual(before)
  })
})

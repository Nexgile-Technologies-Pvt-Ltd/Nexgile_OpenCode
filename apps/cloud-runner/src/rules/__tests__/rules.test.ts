/** CTL-6 (#2386): the runner holds the signed rules of its workspace: genuine ones only, over restarts, and more of them rather than fewer when it cannot know. */
import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createLocalJWKSet, type CryptoKey, exportJWK, generateKeyPair, SignJWT } from 'jose'
import { RULE_KINDS, type RuleKind } from '@nexgile/platform-client'
import { RULES_ANSWER_TYPE, rulesAudience, type RulesAnswer } from '@nexgile/platform-client/internal'
import { heldBackBy, mayNotMergeItself, threadsADay } from '@nexgile/server-core/threads/rules'
import { getSecretCommandEnv, setExtraCommandEnv } from '@nexgile/shared/agent/extra-env'
import { approvalByRules, refusedByRules, skillAllowedByRules, sourceAllowedByRules } from '@nexgile/shared/agent/rule-checks'
import { isModelAllowed, isPermissionModeAllowed } from '@nexgile/shared/managed-settings/match'
import { getRuntimeManagedSettings } from '@nexgile/shared/managed-settings/runtime'
import { forChat, hostAllowedByRules, rulesOfSession, rulesOfWork, saidBySets, setRulesOfSessions, sharingRefusal } from '@nexgile/shared/rule-sets/in-force'
import { judgePlugins, setPluginRuleSource } from '@nexgile/shared/plugins/rules'
import { HELD_KINDS, type HeldRules } from '@nexgile/shared/rule-sets/join'
import { atomicWriteJson } from '../../atomic-json.ts'
import type { LocalKeySet } from '../../jwks.ts'
import { gitHostsOf } from '../git-hosts.ts'
import { type MessageRulesHere, NOT_KNOWN_YET, setsFor, WorkspaceRules, type WorkspaceRulesOptions } from '../index.ts'

const [ORG, WS, OWNER, ERIN, MIA, AUTOMATION] = Array.from({ length: 6 }, () => Bun.randomUUIDv7()) as [string, string, string, string, string, string]
const ISSUER = 'https://app.example.test'
const HOUR = 3_600_000

let ours: { publicKey: CryptoKey; privateKey: CryptoKey }
let next: typeof ours
let theirs: typeof ours
const keySet = async (...pairs: Array<[string, typeof ours]>): Promise<LocalKeySet> => createLocalJWKSet({ keys: await Promise.all(pairs.map(async ([kid, { publicKey }]) => ({ ...(await exportJWK(publicKey)), kid, alg: 'EdDSA' }))) })
beforeAll(async () => { [ours, next, theirs] = await Promise.all([1, 2, 3].map(() => generateKeyPair('EdDSA', { extractable: true }))) as [typeof ours, typeof ours, typeof ours] })

const SETS: RulesAnswer['sets'] = [
  { id: Bun.randomUUIDv7(), name: 'Payments', rules: { mode: 'ask', network: ['registry.npmjs.org'] } },
  { id: Bun.randomUUIDv7(), name: 'Outside help', rules: { mode: 'safe', threadsAtOnce: 2 } },
  { id: Bun.randomUUIDv7(), name: 'Nightly', rules: { threadsAtOnce: 1, models: ['quick-1'] } },
  { id: Bun.randomUUIDv7(), name: 'Owners', rules: { threadsADay: 9 } },
]
const CONTENT = (over: Partial<RulesAnswer> = {}): Omit<RulesAnswer, 'iat' | 'exp'> => ({
  org: ORG, ws: WS, owner: OWNER, version: 'v1', sets: SETS, here: [{ set: 0, through: [{ kind: 'repository', name: 'acme/pay' }] }],
  people: [{ id: ERIN, sets: [1] }, { id: OWNER, sets: [3] }], tasks: [{ id: 'nightly', sets: [2] }], automations: [{ id: AUTOMATION, sets: [2] }], doors: [{ id: 'chat', sets: [1, 2] }], ...over,
})

let dir: string
let now: number
let platform: {
  content: Omit<RulesAnswer, 'iat' | 'exp'>
  /** Instead of what the platform would answer. */
  answer: (() => Promise<string>) | null
  down: boolean
  asked: number
  told: unknown[]
}
let changes: number
let of: Record<string, string[]>
let all: WorkspaceRules[]
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nx-rules-'))
  now = Date.UTC(2026, 11, 31, 12)
  platform = { content: CONTENT(), answer: null, down: false, asked: 0, told: [] }
  changes = 0
  of = {}
  all = []
})
afterEach(() => {
  setRulesOfSessions(null)
  for (const one of all) one.stop()
  rmSync(dir, { recursive: true, force: true })
})

const sign = (content: object, { by = ours, kid = 'k1', iat = Math.floor(now / 1000), typ = RULES_ANSWER_TYPE, iss = ISSUER, aud = rulesAudience(WS), alg = 'EdDSA' }: { by?: typeof ours; kid?: string; iat?: number; typ?: string; iss?: string; aud?: string; alg?: string } = {}) =>
  new SignJWT({ ...content, iss, aud, iat, exp: iat + 24 * 3600 }).setProtectedHeader({ alg, kid, typ }).sign(by.privateKey)

async function runner(over: Partial<WorkspaceRulesOptions> = {}) {
  const keys = await keySet(['k1', ours])
  const rules = new WorkspaceRules({
    api: {
      call: async ({ method, route, body, schema }) => {
        if (platform.down) throw new Error('GET rules: network')
        if (method === 'POST') { platform.told.push([route, body]); return undefined as never }
        platform.asked++
        return schema!.parse({ answer: await (platform.answer ?? (() => sign(platform.content)))() })
      },
    },
    token: () => 'nrs_x', file: join(dir, 'rules.json'), keys: { keySet: async () => keys, refetchForUnknownKid: async () => null }, issuer: ISSUER, workspaceId: WS,
    repositories: () => ['https://github.com/acme/pay.git', 'https://git.acme.test:8443/x/y.git'], comesFrom: (id) => of[id] ?? [], changed: () => { changes++ }, startWaitMs: 200, now: () => now, ...over,
  })
  all.push(rules)
  setRulesOfSessions(rules.ofSession, rules.ofWork)
  return rules
}

describe('which sets hold', () => {
  test('those of the workspace for everything in it, and for work those of whom and what it comes from', async () => {
    const rules = await runner()
    await rules.begin('v1')
    expect(rulesOfWork([`person:${MIA}`])).toEqual({ rules: { mode: 'ask', network: expect.arrayContaining(['registry.npmjs.org', 'github.com', 'api.github.com', 'git.acme.test:8443']) }, saidBy: { mode: ['Payments'], network: ['Payments'] } })
    expect(rulesOfWork([`person:${ERIN}`, 'task:nightly'])!.rules).toMatchObject({ mode: 'safe', threadsAtOnce: 1, models: ['quick-1'] })
    expect(rulesOfWork([`person:${ERIN}`, 'task:nightly'])!.saidBy).toMatchObject({ mode: ['Outside help'], threadsAtOnce: ['Nightly'], models: ['Nightly'] })
    // Nobody known is behind it: the owner of the workspace is
    expect(rulesOfWork([])!.rules.threadsADay).toBe(9)
    expect(rulesOfWork([`automation:${AUTOMATION}`])!.rules).toMatchObject({ threadsADay: 9, threadsAtOnce: 1 })
    expect(rulesOfWork([`person:${MIA}`, 'door:chat'])!.rules).toMatchObject({ mode: 'safe', threadsAtOnce: 1 })
    expect(rulesOfWork([`person:${MIA}`, 'door:chat'])!.rules.threadsADay).toBeUndefined()
    // What is of nobody's chat: the settings of the workspace, a person's terminal
    expect(rulesOfSession(null)).toMatchObject({ mode: 'ask' })
    expect(rulesOfSession(null).threadsADay).toBeUndefined()

    // Who is behind a chat changes from message to message
    of.s1 = [`person:${MIA}`]
    expect([rulesOfSession('s1').mode, saidBySets('s1', 'mode')]).toEqual(['ask', ' (set of rules: Payments)'])
    of.s1 = [`person:${MIA}`, `person:${ERIN}`]
    expect([rulesOfSession('s1').mode, saidBySets('s1', 'mode')]).toEqual(['safe', ' (set of rules: Outside help)'])
  })

  test('at a terminal those of the chat and of everybody who sits there', async () => {
    const rules = await runner()
    of.s1 = [`person:${MIA}`]
    expect(rules.atTerminal('s1', [ERIN]).rules).toEqual({})
    await rules.begin('v1')
    expect([[], [MIA], [MIA, ERIN]].map((people) => rules.atTerminal('s1', people).rules.mode)).toEqual(['ask', 'ask', 'safe'])
    // Nobody is known: the owner of the workspace is behind it
    expect(rules.atTerminal('new', []).rules.threadsADay).toBe(9)
  })

  test('a source that nobody names, or that is written strangely, adds nothing and breaks nothing', () => {
    const content = CONTENT()
    for (const from of ['', ':', 'person:', 'nobody', 'person', 'task:', 'constructor:x', '__proto__:x', 'door:__proto__']) expect(setsFor(content, [from, `person:${MIA}`])).toEqual([0])
    expect(setsFor({ ...content, here: [] }, null)).toEqual([])
  })

  test('its Git hosts are never cut off, and nothing beside them is let through', async () => {
    const rules = await runner()
    await rules.begin('v1')
    of.s1 = [`person:${MIA}`]
    const reach = (host: string, port = 443) => hostAllowedByRules(rulesOfSession('s1'), host, port)
    expect([reach('registry.npmjs.org'), reach('github.com'), reach('codeload.github.com'), reach('git.acme.test', 8443)]).toEqual([true, true, true, true])
    expect([reach('git.acme.test'), reach('gist.github.com'), reach('example.com'), reach('evil-github.com')]).toEqual([false, false, false, false])
    expect(gitHostsOf(['https://bitbucket.org/a/b.git', 'no address', 'git@github.com:a/b.git', ''])).toEqual(['bitbucket.org', 'api.bitbucket.org'])
    // a company's own GitHub has its interface at another name, and only the repositories from there need it
    const own = { 'acme.ghe.com': ['api.acme.ghe.com'], 'localhost:4110': ['localhost:4112'] }
    expect(gitHostsOf(['https://ACME.ghe.com/acme/pay.git'], own)).toEqual(['acme.ghe.com', 'api.acme.ghe.com'])
    expect(gitHostsOf(['http://localhost:4110/acme/pay.git'], own)).toEqual(['localhost:4110', 'localhost:4112'])
    expect(gitHostsOf(['https://git.acme.test/x/y.git', 'https://localhost:4111/x/y.git'], own)).toEqual(['git.acme.test', 'localhost:4111'])
  })

  test('without the switch, or with a platform that does not know it, there are none, and what was kept goes', async () => {
    const rules = await runner()
    writeFileSync(join(dir, 'rules.json'), '{}')
    await rules.begin(undefined)
    expect([rulesOfSession('s1'), rulesOfWork(['door:chat']), existsSync(join(dir, 'rules.json')), platform.asked]).toEqual([{}, null, false, 0])
    // It is switched on while the workspace runs, and off again
    await rules.onHeartbeat('v1')
    expect([rulesOfSession('s1').mode, changes]).toEqual(['ask', 1])
    await rules.onHeartbeat(undefined)
    expect([rulesOfSession('s1'), existsSync(join(dir, 'rules.json')), changes]).toEqual([{}, false, 2])
    await rules.onHeartbeat(undefined)
    expect(changes).toBe(2)
  })

  test('the switch comes on while people work: nothing of their work is refused until the answer is there; without one for a minute, all of it', async () => {
    const rules = await runner()
    await rules.begin(undefined)
    const held = () => [rulesOfSession('s1').mode, rulesOfWork([])?.rules.threadsAtOnce]
    let send = () => {}
    platform.answer = async () => { await new Promise<void>((resolve) => { send = resolve }); return sign(platform.content) }
    const first = rules.onHeartbeat('v1')
    await Bun.sleep(5)
    expect(held()).toEqual([undefined, undefined])
    send()
    await first
    expect([...held(), changes]).toEqual(['ask', undefined, 1])

    // The same where the platform says that there are rules and does not give them
    await rules.onHeartbeat(undefined)
    platform.down = true
    await rules.onHeartbeat('v1')
    now += 59_000
    await rules.onHeartbeat('v1')
    expect([...held(), changes]).toEqual([undefined, undefined, 2])
    now += 2_000
    await rules.onHeartbeat('v1')
    expect([...held(), changes]).toEqual(['safe', 0, 3])
    await rules.onHeartbeat('v1')
    expect(changes).toBe(3)
    Object.assign(platform, { down: false, answer: null })
    await rules.onHeartbeat('v1')
    expect([...held(), changes]).toEqual(['ask', undefined, 4])

    // One that is not genuine is no reason to wait
    await rules.onHeartbeat(undefined)
    platform.answer = async () => sign(platform.content, { by: theirs })
    await rules.onHeartbeat('v1')
    expect([...held(), changes]).toEqual(['safe', 0, 6])
  })

  test('an answer without a set says nothing of anything', async () => {
    platform.content = CONTENT({ sets: [], here: [], people: [], tasks: [], automations: [], doors: [] })
    await (await runner()).begin('v1')
    expect([rulesOfSession('s1'), rulesOfWork(['door:chat'])]).toEqual([{}, null])
  })
})

describe('a change', () => {
  test('holds with the next heartbeat, is told to the platform once, and asks nothing while nothing changed', async () => {
    const rules = await runner()
    await rules.begin('v1')
    for (let i = 0; i < 5; i++) await rules.onHeartbeat('v1')
    expect([platform.asked, platform.told, changes]).toEqual([1, [['rules/held', { version: 'v1' }]], 1])
    platform.content = CONTENT({ version: 'v2', here: [{ set: 1, through: [] }] })
    await rules.onHeartbeat('v2')
    expect([rulesOfSession(null).mode, platform.asked, changes, platform.told.at(-1)]).toEqual(['safe', 2, 2, ['rules/held', { version: 'v2' }]])
  })

  test('holds on a full disk, too; what was kept before goes, and the new one is written as soon as there is room', async () => {
    let isFull = false
    const write: WorkspaceRulesOptions['write'] = (path, data) => { if (isFull) throw new Error('ENOSPC: no space left on device'); atomicWriteJson(path, data) }
    const file = join(dir, 'rules.json')
    const rules = await runner({ write })
    await rules.begin('v1')
    isFull = true
    platform.content = CONTENT({ version: 'v2', here: [{ set: 1, through: [] }] })
    await rules.onHeartbeat('v2')
    expect([rulesOfSession(null).mode, platform.told.at(-1), existsSync(file)]).toEqual(['safe', ['rules/held', { version: 'v2' }], false])
    // A start now, without the platform: not the looser rules of before
    platform.down = true
    await (await runner({ write, startWaitMs: 5 })).begin('v2')
    expect(rulesOfWork([])!.because).toContain('has not got its rules yet')
    platform.down = false
    setRulesOfSessions(rules.ofSession, rules.ofWork)
    isFull = false
    await rules.onHeartbeat('v2')
    expect([existsSync(file), platform.asked]).toEqual([true, 2])
    platform.down = true
    await (await runner({ write })).begin('v2')
    expect(rulesOfSession(null).mode).toBe('safe')
  })

  test('two heartbeats at the same moment ask once', async () => {
    const rules = await runner()
    await Promise.all([rules.begin('v1'), rules.onHeartbeat('v1'), rules.onHeartbeat('v1')])
    expect(platform.asked).toBe(1)
  })

  test('its signature is made new before a day is over, and nothing else happens then', async () => {
    const rules = await runner()
    await rules.begin('v1')
    now += 5 * HOUR
    await rules.onHeartbeat('v1')
    expect(platform.asked).toBe(1)
    now += 2 * HOUR
    await rules.onHeartbeat('v1')
    expect([platform.asked, changes, platform.told.length]).toEqual([2, 1, 1])
    now += 23 * HOUR
    expect(rulesOfWork([`person:${MIA}`])!.because).toBeUndefined()
  })
})

describe('when the platform is away', () => {
  test('what was known holds, also after a restart; after a day all sets count for everybody, and the refusals say why', async () => {
    await (await runner()).begin('v1')
    platform.down = true
    const again = await runner()
    await again.begin('v2')
    expect(rulesOfWork([`person:${MIA}`])).toMatchObject({ rules: { mode: 'ask' }, saidBy: { mode: ['Payments'] } })
    now += 23 * HOUR
    await again.onHeartbeat('v2')
    expect(rulesOfWork([`person:${MIA}`])!.rules.mode).toBe('ask')
    now += 2 * HOUR
    of.s1 = [`person:${MIA}`]
    expect(rulesOfSession('s1')).toMatchObject({ mode: 'safe', threadsAtOnce: 1, threadsADay: 9, models: ['quick-1'] })
    expect(saidBySets('s1', 'mode')).toBe(' (set of rules: Outside help; the platform has not answered for a day, so all sets of rules count)')
    expect(rulesOfSession(null).mode).toBe('safe')
    // and back
    platform.down = false
    platform.content = CONTENT({ version: 'v2' })
    await again.onHeartbeat('v2')
    expect([rulesOfSession('s1').mode, saidBySets('s1', 'mode')]).toEqual(['ask', ' (set of rules: Payments)'])
  })

  test('with nothing known nothing is allowed until an answer comes, and a start does not wait for ever', async () => {
    const waits = Promise.withResolvers<string>()
    platform.answer = () => waits.promise
    const rules = await runner()
    const started = Date.now()
    await rules.begin('v1')
    expect(Date.now() - started).toBeLessThan(2_000)
    const closed = rulesOfSession('s1')
    expect(closed).toMatchObject({ models: [], mode: 'safe', network: [], sources: [], skills: [], threadsAtOnce: 0, threadsADay: 0, mergeWhenReady: false, sharing: 'nobody' })
    // A kind that is added later belongs in it too
    expect(Object.keys(closed).sort()).toEqual([...RULE_KINDS].sort())
    expect(hostAllowedByRules(rulesOfSession('s1'), 'github.com', 443)).toBe(false)
    expect(saidBySets('s1', 'mode')).toBe(' (this workspace has not got its rules yet, so nothing is allowed)')
    waits.resolve(await sign(platform.content))
    await rules.onHeartbeat('v1')
    expect(rulesOfSession('s1').mode).toBe('ask')
  })

  test('the platform hears what is held with a later heartbeat when it did not the first time', async () => {
    let refuses = true
    const rules = await runner({ api: { call: async ({ method, body }) => {
      if (method === 'GET') return { answer: await sign(platform.content) } as never
      if (refuses) throw new Error('500')
      platform.told.push(body)
      return undefined as never
    } } })
    await rules.begin('v1')
    refuses = false
    await rules.onHeartbeat('v1')
    await rules.onHeartbeat('v1')
    expect(platform.told).toEqual([{ version: 'v1' }])
  })
})

describe('an answer that is not genuine', () => {
  const forged: Array<[string, () => Promise<string>, string]> = [
    ['signed by somebody else', () => sign(CONTENT({ sets: [], here: [] }), { by: theirs }), 'changed'],
    ['with a key that nobody knows', () => sign(CONTENT(), { by: theirs, kid: 'k9' }), 'changed'],
    ['changed on the way', async () => { const [head, , signature] = (await sign(CONTENT())).split('.'); return [head, Buffer.from(JSON.stringify({ ...CONTENT({ sets: [], here: [] }), iss: ISSUER, aud: rulesAudience(WS), iat: Math.floor(now / 1000), exp: Math.floor(now / 1000) + 9 })).toString('base64url'), signature].join('.') }, 'changed'],
    ['without a signature', async () => `${Buffer.from('{"alg":"none"}').toString('base64url')}.${(await sign(CONTENT())).split('.')[1]}.`, 'changed'],
    ['another of our tokens', () => sign(CONTENT(), { typ: 'nexgile-runner-access+jwt' }), 'changed'],
    ['from another platform', () => sign(CONTENT(), { iss: 'https://other.example.test' }), 'changed'],
    ['for another workspace', () => sign(CONTENT(), { aud: rulesAudience(MIA) }), 'other_workspace'],
    ['with another workspace in it', () => sign(CONTENT({ ws: MIA })), 'other_workspace'],
    ['no token at all', async () => 'hello', 'changed'],
    ['without what it should say', () => sign({ version: 'v2' }), 'changed'],
    ['from before the one that is held', () => sign(CONTENT({ version: 'v0', sets: [], here: [] }), { iat: Math.floor(now / 1000) - 3_600 }), 'too_old'],
  ]
  for (const [what, make, refused] of forged) {
    test(`${what}: it is not taken, all sets that are known count, and the platform hears it`, async () => {
      const rules = await runner()
      await rules.begin('v1')
      platform.answer = make
      await rules.onHeartbeat('v2')
      await rules.onHeartbeat('v2')
      expect(rulesOfWork([`person:${MIA}`])).toMatchObject({ rules: { mode: 'safe', threadsAtOnce: 1 }, because: 'the last rules that arrived were not genuine, so all sets of rules count' })
      expect(platform.told.slice(1)).toEqual([['rules/held', { version: 'v1', refused }]])
      expect(changes).toBe(2)
      platform.answer = null
      platform.content = CONTENT({ version: 'v2' })
      await rules.onHeartbeat('v2')
      expect(rulesOfWork([`person:${MIA}`])!.rules.mode).toBe('ask')
      expect(platform.told.at(-1)).toEqual(['rules/held', { version: 'v2' }])
    })
  }

  test('older than a day by the clock of the runner is not taken either', async () => {
    platform.answer = () => sign(CONTENT(), { iat: Math.floor(now / 1000) - 25 * 3600 })
    await (await runner()).begin('v1')
    expect([rulesOfSession('s1').mode, platform.told]).toEqual(['safe', [['rules/held', { version: 'none', refused: 'too_old' }]]])
  })

  test('the two copies of the platform may have clocks that differ a little', async () => {
    const rules = await runner()
    await rules.begin('v1')
    platform.answer = () => sign(CONTENT({ version: 'v2' }), { iat: Math.floor(now / 1000) - 5 })
    await rules.onHeartbeat('v2')
    expect(platform.told.at(-1)).toEqual(['rules/held', { version: 'v2' }])
  })

  test('a file that somebody changed, or that is another workspace\'s, is not used', async () => {
    const first = await runner()
    await first.begin('v1')
    const file = join(dir, 'rules.json')
    const kept = readFileSync(file, 'utf8')
    platform.down = true
    for (const text of [kept.replace(/\.[^.]+\./, `.${Buffer.from(JSON.stringify(CONTENT({ sets: [], here: [] }))).toString('base64url')}.`), '{', '{"answer":7}', '', JSON.stringify({ answer: await sign(CONTENT(), { aud: rulesAudience(MIA) }) })]) {
      writeFileSync(file, text)
      const rules = await runner()
      await rules.begin('v1')
      expect(rulesOfSession('s1')).toMatchObject({ mode: 'safe', models: [] })
    }
    writeFileSync(file, kept)
    await (await runner()).begin('v1')
    expect(rulesOfSession('s1').mode).toBe('ask')
  })

  test('the platform has a new key: it is asked for; and while no key can be had nothing is said about an answer', async () => {
    const both = await keySet(['k1', ours], ['k2', next])
    const one = await keySet(['k1', ours])
    let has: LocalKeySet | null = one
    const rules = await runner({ keys: { keySet: async () => has, refetchForUnknownKid: async () => both } })
    await rules.begin('v1')
    platform.answer = () => sign(CONTENT({ version: 'v2' }), { by: next, kid: 'k2' })
    await rules.onHeartbeat('v2')
    expect(platform.told.at(-1)).toEqual(['rules/held', { version: 'v2' }])
    has = null
    await rules.onHeartbeat('v3')
    expect(rulesOfWork([`person:${MIA}`])).toMatchObject({ rules: { mode: 'ask' } })
    expect(platform.told).toHaveLength(2)
  })
})

/** The plugins of the chat, with whether each is used: one that lies there, and one of the organisation's that only some get (CTL-14). */
const pluginsOfChat = (): Record<string, boolean> => {
  setPluginRuleSource({ rules: () => ({ which: 'all', organization: 'Acme', plugins: [{ id: 'p', name: 'depot', standing: 'allowed', description: '', version: null, number: 1, contentHash: 'x' }], forbidden: [], forbiddenMarketplaces: [] }), copyOf: () => null })
  try {
    return Object.fromEntries(forChat('s1', () => judgePlugins('/w', [{ name: 'own', path: '/w/plugins/own' }], {})).map(({ name, enabled }) => [name, enabled]))
  } finally {
    setPluginRuleSource(null)
  }
}

/** For each kind: a set that says it, and something that the engine does without it and refuses with it. What the platform holds is in `hold.integration.ts`. */
const HELD: Record<RuleKind, { says: HeldRules; lets: () => boolean } | 'platform'> = {
  models: { says: { models: ['quick-*'] }, lets: () => isModelAllowed(getRuntimeManagedSettings('s1'), 'large-1') },
  mode: { says: { mode: 'ask' }, lets: () => isPermissionModeAllowed(getRuntimeManagedSettings('s1'), 'guarded') },
  approvals: { says: { approvals: ['push'] }, lets: () => approvalByRules({ toolName: 'Bash', input: { command: 'git push' }, sessionId: 's1', workspaceRootPath: '/w' }, () => false) === null },
  network: { says: { network: ['registry.npmjs.org'] }, lets: () => refusedByRules({ toolName: 'WebFetch', input: { url: 'https://example.org/' }, sessionId: 's1', workspaceRootPath: '/w' }) === undefined },
  sources: { says: { sources: ['tickets'] }, lets: () => sourceAllowedByRules('s1', '/w', { config: { slug: 'chat', name: 'Chat', type: 'mcp', mcp: { transport: 'http', url: 'https://chat.example.test/mcp' } } }) },
  skills: { says: { skills: ['review'] }, lets: () => skillAllowedByRules('s1', 'deploy') },
  secrets: { says: { secrets: ['NPM_*'] }, lets: () => 'DB_URL' in forChat('s1', getSecretCommandEnv) },
  threadsAtOnce: { says: { threadsAtOnce: 1 }, lets: () => heldBackBy(of.s1!, () => 1) === undefined },
  threadsADay: { says: { threadsADay: 0 }, lets: () => threadsADay(of.s1!) === null },
  mergeWhenReady: { says: { mergeWhenReady: false }, lets: () => mayNotMergeItself(of.s1!) === undefined },
  sharing: { says: { sharing: 'workspace' }, lets: () => sharingRefusal(of.s1!, 'org') === undefined },
  size: 'platform',
  plugins: { says: { plugins: ['review-*'] }, lets: () => pluginsOfChat().own === true },
  givenPlugins: { says: { givenPlugins: ['depot'] }, lets: () => !('depot' in pluginsOfChat()) },
}

describe('no kind is shown that nobody holds', () => {
  afterEach(() => setExtraCommandEnv(null))
  test.each(RULE_KINDS.filter((kind) => HELD[kind] !== 'platform'))('%s: refused where a set says it, for the workspace and for the person, and only there', async (kind) => {
    const { says, lets } = HELD[kind] as Exclude<(typeof HELD)[RuleKind], 'platform'>
    setExtraCommandEnv(() => ({ NPM_TOKEN: 'n', DB_URL: 'd' }))
    of.s1 = [`person:${ERIN}`]
    const set = { id: Bun.randomUUIDv7(), name: 'One', rules: { ...says } }
    const rules = await runner()
    const given = async (version: string, over: Partial<RulesAnswer>) => {
      platform.content = CONTENT({ version, sets: [set], here: [], people: [], tasks: [], automations: [], doors: [], ...over })
      await rules.onHeartbeat(version)
      return lets()
    }
    expect([await given('none', {}), await given('person', { people: [{ id: ERIN, sets: [0] }] }), await given('other', { people: [{ id: MIA, sets: [0] }] }), await given('here', { here: [{ set: 0, through: [] }] })])
      .toEqual([true, false, true, false])
    // The switch goes off
    await rules.onHeartbeat(undefined)
    expect(lets()).toBe(true)
  })
})

describe('the rules for messages', () => {
  const rule = (name: string, set: number | null, what: object = { kind: 'keys' }) => ({ id: Bun.randomUUIDv7(), name, set, what: what as { kind: string }, then: 'hide' as const })
  const MESSAGES = { rules: [rule('Keys', null), rule('Ours', 0, { kind: 'words', words: ['Heron'] }), rule('Theirs', 1, { kind: 'words', words: ['Stork'] })], contact: 'security@acme.test', exceptions: ['Acme'], excerpts: false }
  const names = (rules: ReturnType<WorkspaceRules['messagesOf']>) => (rules === null || rules === NOT_KNOWN_YET ? rules : rules.rules.map(({ name }) => name))
  const looks = { looksAtMessages: () => true }

  test('count for the work that their set holds for, all of them for work that nobody can name, and none without the switch', async () => {
    const rules = await runner(looks)
    expect(rules.messagesOf([])).toBeNull()
    platform.content = CONTENT({ messages: MESSAGES })
    await rules.begin('v1')
    expect([names(rules.messagesOf([`person:${MIA}`])), names(rules.messagesOf([`person:${ERIN}`])), names(rules.messagesOf(null))]).toEqual([['Keys', 'Ours'], ['Keys', 'Ours', 'Theirs'], ['Keys', 'Ours', 'Theirs']])
    const mia = rules.messagesOf([`person:${MIA}`]) as MessageRulesHere
    expect(mia).toMatchObject({ contact: 'security@acme.test', exceptions: ['Acme'], excerpts: false })
    // the same rules have the same key, others another one
    expect((rules.messagesOf(['person:somebody', `person:${MIA}`]) as MessageRulesHere).key).toBe(mia.key)
    expect((rules.messagesOf(null) as MessageRulesHere).key).not.toBe(mia.key)
    platform.content = CONTENT({ version: 'v2' })
    await rules.onHeartbeat('v2')
    expect(rules.messagesOf(null)).toBeNull()
  })

  test('while nobody knows them nothing goes to a model, and after a day without the platform all of them count', async () => {
    platform.down = true
    const rules = await runner(looks)
    await rules.begin('v1')
    expect([rules.messagesOf([]), rules.messagesOf(null)]).toEqual([NOT_KNOWN_YET, NOT_KNOWN_YET])
    platform.down = false
    platform.content = CONTENT({ messages: MESSAGES })
    await rules.onHeartbeat('v1')
    now += 25 * HOUR
    expect(names(rules.messagesOf([`person:${MIA}`]))).toEqual(['Keys', 'Ours', 'Theirs'])
  })

  test('the platform hears that they hold only where every one is known and requests are looked at', async () => {
    let isLookedAt = false
    platform.content = CONTENT({ messages: MESSAGES })
    const rules = await runner({ looksAtMessages: () => isLookedAt })
    await rules.begin('v1')
    isLookedAt = true
    await rules.onHeartbeat('v1')
    await rules.onHeartbeat('v1')
    // one of a newer platform, and a service: its address stays with the platform
    const service = rule('Ours to ask', null, { kind: 'service', seconds: 5, away: 'stop', everywhere: false })
    platform.content = CONTENT({ version: 'v2', messages: { ...MESSAGES, rules: [...MESSAGES.rules, service] } })
    await rules.onHeartbeat('v2')
    platform.content = CONTENT({ version: 'v3', messages: { ...MESSAGES, rules: [...MESSAGES.rules, rule('Smells', null, { kind: 'smell', of: 'gas' })] } })
    await rules.onHeartbeat('v3')
    expect(platform.told.map((one) => (one as [string, unknown])[1])).toEqual([{ version: 'v1' }, { version: 'v1', messages: true }, { version: 'v2', messages: true }, { version: 'v3' }])
    expect(names(rules.messagesOf(null))).toEqual(['Keys', 'Ours', 'Theirs'])
  })
})

describe('what the organisation says about plugins', () => {
  const PLUGINS = { stamp: 7, allowed: 'list' as const, organization: 'Acme', plugins: [], forbidden: [], forbiddenMarketplaces: [] }

  test('is held and told with its stamp, is not known before the first answer, and is nothing without the switch', async () => {
    const rules = await runner()
    expect(rules.plugins()).toBeNull()
    platform.down = true
    await rules.begin('v1')
    expect([rules.plugins(), rules.givenPlugins()]).toEqual(['unknown', []])
    platform.down = false
    platform.content = CONTENT({ plugins: PLUGINS, sets: SETS.map((set, n) => (n === 1 ? { ...set, rules: { givenPlugins: ['depot'] } } : set)) })
    await rules.onHeartbeat('v1')
    expect([rules.plugins(), rules.givenPlugins()]).toEqual([PLUGINS, ['depot']])
    expect(platform.told).toEqual([['rules/held', { version: 'v1', plugins: 7 }]])
    now += 48 * HOUR
    expect(rules.plugins()).toEqual(PLUGINS)
    platform.content = CONTENT({ version: 'v2' })
    await rules.onHeartbeat('v2')
    expect([rules.plugins(), rules.givenPlugins()]).toEqual([null, []])
    await rules.onHeartbeat(undefined)
    expect(rules.plugins()).toBeNull()
  })

  test('said in a way that this version does not know, no plugin is used, the other rules hold, and the platform hears it', async () => {
    platform.content = CONTENT({ plugins: { ...PLUGINS, allowed: 'after-lunch' } } as never)
    const rules = await runner()
    await rules.begin('v1')
    expect([rules.plugins(), rulesOfSession(null).mode]).toEqual(['unknown', 'ask'])
    expect(platform.told).toEqual([['rules/held', { version: 'v1', unknown: ['plugins'] }]])
  })
})

describe('a platform that is newer', () => {
  test('a kind of rule that this version does not know is named, and the others hold', async () => {
    platform.content = CONTENT({ here: [{ set: 0, through: [] }], sets: [{ id: Bun.randomUUIDv7(), name: 'New', rules: { mode: 'ask', weather: 'sunny', sharing: 'neighbours', 'z<b>': 1 } as never }], people: [], tasks: [], automations: [], doors: [{ id: 'letterbox', sets: [0] }], more: 'x' } as never)
    await (await runner()).begin('v1')
    expect(rulesOfSession(null)).toEqual({ mode: 'ask' })
    expect(platform.told).toEqual([['rules/held', { version: 'v1', unknown: ['sharing', 'weather', 'z<b>'] }]])
  })

  test('every kind that a set can say today is one that this version knows', () => {
    expect([...HELD_KINDS].sort()).toEqual([...RULE_KINDS].sort())
  })
})

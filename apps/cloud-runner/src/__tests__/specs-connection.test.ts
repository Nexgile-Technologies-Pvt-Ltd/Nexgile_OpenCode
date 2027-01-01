/** The specs of the workspace's repositories, the runner's half (CWK-1): what is asked when, how long an access lives, where it is. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SPECS_ACCESS_TTL_SECONDS } from '@nexgile/platform-client/internal'
import { resetDisabledFeatures, setDisabledFeatures } from '../disabled-features.ts'
import { setLogWriters } from '../log.ts'
import { createPlatformApi } from '../platform-api.ts'
import { COWORK_SPECS_FEATURE, createSpecsConnection, SPECS_NONE_MS, SPECS_STATUS_MS, SPECS_UNREACHABLE_MS, TURN_PERSONS_KEPT, turnPersonsStore, type SpecsConnection } from '../specs-connection.ts'

const ANA = '01890000-0000-7000-8000-00000000000a'
const BEN = '01890000-0000-7000-8000-00000000000b'
const HERE = { workspaceId: 'ws' }
const PROJECT = { id: '01890000-0000-7000-8000-0000000000f1', key: 'SHOP', name: 'Storefront checkout', path: '/o/acme-dev/specs/SHOP', repositories: ['acme-dev/shop'] }

describe('the specs of a workspace', () => {
  let configDir: string
  let clock: number
  let asked: Array<{ userId: string; call: boolean; authorization: string | null }>
  let answer: (body: { userId: string; call: boolean }) => Response | Promise<Response>
  let lines: string[]
  let restoreLog: () => void
  let specs: SpecsConnection

  const given = (body: { call: boolean }, extra: Record<string, unknown> = {}) => Response.json({
    state: 'on', offBy: null, projects: [PROJECT],
    access: body.call ? { url: 'https://specs.example.test/mcp', token: `nga_secret-access-number-${asked.length}`, expiresAt: new Date(clock + SPECS_ACCESS_TTL_SECONDS * 1000).toISOString() } : null,
    ...extra,
  })
  const connection = () => createSpecsConnection({
    api: createPlatformApi({
      baseUrl: 'https://platform.example.test', retries: 1, sleep: async () => {},
      fetch: async (url, init) => {
        expect(url).toBe('https://platform.example.test/internal/v1/runner/specs-access')
        const body = JSON.parse(String(init.body)) as { userId: string; call: boolean }
        asked.push({ ...body, authorization: new Headers(init.headers).get('authorization') })
        return answer(body)
      },
    }),
    token: () => 'nrs_session', configDir, now: () => clock,
  })
  const calls = () => asked.filter(a => a.call).length

  beforeEach(() => {
    configDir = mkdtempSync(join(tmpdir(), 'specs-connection-'))
    clock = Date.parse('2026-01-05T09:00:00Z')
    asked = []
    answer = given
    lines = []
    restoreLog = setLogWriters({ info: line => lines.push(line), warn: line => lines.push(line), error: line => lines.push(line) })
    specs = connection()
  })
  afterEach(() => {
    specs.stop()
    resetDisabledFeatures()
    restoreLog()
    rmSync(configDir, { recursive: true, force: true })
  })

  it('asks for a person, with the runner’s own token, and again only after half a minute', async () => {
    expect(await specs.specsOf(ANA, HERE)).toEqual({ state: 'on', offBy: null, projects: [PROJECT] })
    clock += SPECS_STATUS_MS - 1
    await specs.specsOf(ANA, HERE)
    expect(asked).toEqual([{ userId: ANA, call: false, authorization: 'Bearer nrs_session' }])
    clock += 1
    await specs.specsOf(ANA, HERE)
    expect(asked).toHaveLength(2)
  })

  it('while a person knows nothing, a project that was connected just now is there after five seconds', async () => {
    const before = answer
    answer = () => Response.json({ state: 'none', offBy: null, projects: [], access: null })
    expect((await specs.specsOf(ANA, HERE)).state).toBe('none')
    answer = before
    clock += SPECS_NONE_MS - 1
    expect((await specs.specsOf(ANA, HERE)).state).toBe('none')
    clock += 1
    expect((await specs.specsOf(ANA, HERE)).state).toBe('on')
    expect(asked).toHaveLength(2)
  })

  it('one question for two chats that begin together, and one for each person', async () => {
    await Promise.all([specs.specsOf(ANA, HERE), specs.specsOf(ANA, HERE), specs.specsOf(BEN, HERE)])
    expect(asked.map(a => a.userId)).toEqual([ANA, BEN])
    const [one, two] = await Promise.all([specs.accessOf(ANA), specs.accessOf(ANA)])
    expect(one).toEqual(two)
    expect((await specs.accessOf(BEN)).token).not.toBe(one.token)
    expect(calls()).toBe(2)
  })

  describe('the access', () => {
    it('is used until a minute of its fifteen is left, and never renewed while no call needs it', async () => {
      const first = await specs.accessOf(ANA)
      clock += 13 * 60_000
      expect(await specs.accessOf(ANA)).toEqual(first)
      clock += 60_000
      const second = await specs.accessOf(ANA)
      expect(second.token).not.toBe(first.token)
      // A night in which nobody writes: nothing is asked for, and the next call has a new one
      clock += 10 * 3_600_000
      expect(calls()).toBe(2)
      expect((await specs.accessOf(ANA)).token).not.toBe(second.token)
      expect(calls()).toBe(3)
    })

    it('lives an hour at most, whatever the call', () => {
      expect(SPECS_ACCESS_TTL_SECONDS).toBeLessThanOrEqual(3600)
    })

    it('is given up when the server refused it, and what the person knows is asked again', async () => {
      await specs.specsOf(ANA, HERE)
      const first = await specs.accessOf(ANA)
      specs.refused(ANA, 'nga_another-one')
      expect(await specs.accessOf(ANA)).toEqual(first)
      specs.refused(ANA, first.token)
      expect((await specs.accessOf(ANA)).token).not.toBe(first.token)
      const before = asked.length
      specs.refused(ANA, 'nga_another-one')
      await specs.specsOf(ANA, HERE)
      expect(asked.length).toBe(before + 1)
    })

    it('is none for a person who may open none of the projects, in words that do not say that there is one', async () => {
      answer = () => Response.json({ state: 'none', offBy: null, projects: [], access: null })
      expect(await specs.specsOf(BEN, HERE)).toEqual({ state: 'none', offBy: null, projects: [] })
      const error = await specs.accessOf(BEN).then(() => null, (e: Error) => e)
      expect(error?.message).toBe('Nexgile Specs is not available for this work. Go on without it.')
    })

    it('of a person who was removed is dropped with the next answer', async () => {
      await specs.accessOf(ANA)
      answer = () => Response.json({ state: 'none', offBy: null, projects: [], access: null })
      clock += SPECS_STATUS_MS
      expect((await specs.specsOf(ANA, HERE)).state).toBe('none')
      await expect(specs.accessOf(ANA)).rejects.toThrow('not available')
    })

    it('is in no file, no environment and no line of the log', async () => {
      const { token } = await specs.accessOf(ANA)
      await specs.specsOf(ANA, HERE)
      specs.refused(ANA, token)
      specs.setOn('ws', false)
      const files = readdirSync(configDir, { recursive: true, encoding: 'utf8' }).map(f => join(configDir, f)).filter(f => statSync(f).isFile())
      expect(files.length).toBeGreaterThan(0)
      for (const text of [...files.map(f => readFileSync(f, 'utf8')), JSON.stringify(process.env), lines.join('\n')]) {
        expect(text).not.toContain('nga_')
        expect(text).not.toContain('nrs_session')
      }
    })
  })

  describe('when the platform does not answer', () => {
    it('the turn begins without them after one retry, nobody waits again for half a minute, and then they are back', async () => {
      answer = () => new Response('bad gateway', { status: 502 })
      expect((await specs.specsOf(ANA, HERE)).state).toBe('unreachable')
      expect(asked).toHaveLength(2)
      expect((await specs.specsOf(BEN, HERE)).state).toBe('unreachable')
      expect(asked).toHaveLength(2)
      answer = given
      clock += SPECS_UNREACHABLE_MS
      expect((await specs.specsOf(BEN, HERE)).state).toBe('on')
      await expect(specs.accessOf(BEN)).resolves.toMatchObject({ url: 'https://specs.example.test/mcp' })
    })

    it('a call says that it does not answer', async () => {
      answer = () => { throw new TypeError('fetch failed') }
      await expect(specs.accessOf(ANA)).rejects.toThrow('does not answer just now')
    })

    it('an answer that is none of the platform’s is no answer', async () => {
      answer = () => Response.json({ state: 'on', projects: 'all of them' })
      expect((await specs.specsOf(ANA, HERE)).state).toBe('unreachable')
    })

    it('a person whom the platform does not take for one has nothing, and keeps nobody else from it', async () => {
      answer = body => body.userId === ANA ? given(body) : Response.json({ error: { code: 'validation_failed', message: 'no' } }, { status: 400 })
      expect((await specs.specsOf('automation', HERE)).state).toBe('none')
      expect((await specs.specsOf(ANA, HERE)).state).toBe('on')
    })
  })

  describe('switched off', () => {
    it('by the operator: at once, without a question, and what was given is dropped', async () => {
      let heard = 0
      specs.onChanged(() => { heard++ })
      await specs.accessOf(ANA)
      expect(specs.isOffered()).toBe(true)
      setDisabledFeatures([COWORK_SPECS_FEATURE])
      setDisabledFeatures([COWORK_SPECS_FEATURE, 'cloud.terminal'])
      expect(heard).toBe(1)
      expect(specs.isOffered()).toBe(false)
      const before = asked.length
      expect(await specs.specsOf(ANA, HERE)).toEqual({ state: 'off', offBy: 'operator', projects: [] })
      await expect(specs.accessOf(ANA)).rejects.toThrow('switched off')
      expect(asked).toHaveLength(before)
      setDisabledFeatures([])
      expect(heard).toBe(2)
      expect((await specs.specsOf(ANA, HERE)).state).toBe('on')
    })

    it('by the organisation: the platform says so', async () => {
      answer = () => Response.json({ state: 'off', offBy: 'organisation', projects: [], access: null })
      expect(await specs.specsOf(ANA, HERE)).toEqual({ state: 'off', offBy: 'organisation', projects: [] })
    })

    it('for this workspace: kept over a restart, and on again', async () => {
      specs.setOn('ws', false)
      specs.setOn('ws', false)
      expect(await specs.specsOf(ANA, HERE)).toEqual({ state: 'off', offBy: 'workspace', projects: [] })
      specs.stop()
      specs = connection()
      expect(await specs.specsOf(ANA, HERE)).toEqual({ state: 'off', offBy: 'workspace', projects: [] })
      expect(specs.isOffered()).toBe(false)
      expect(asked).toEqual([])
      specs.setOn('ws', true)
      expect((await specs.specsOf(ANA, HERE)).state).toBe('on')
    })

    it('while the platform is being asked: the answer of before is not used', async () => {
      let release = () => {}
      const wait = new Promise<void>(resolve => { release = resolve })
      answer = async body => { await wait; return given(body) }
      const status = specs.specsOf(ANA, HERE)
      const access = specs.accessOf(ANA)
      setDisabledFeatures([COWORK_SPECS_FEATURE])
      release()
      expect((await status).state).toBe('off')
      await expect(access).rejects.toThrow('not available')
      setDisabledFeatures([])
      const before = calls()
      await specs.accessOf(ANA)
      expect(calls()).toBe(before + 1)
    })

    it('a file that cannot be read counts as off, and says so in the log', async () => {
      writeFileSync(join(configDir, 'cowork-specs.json'), '{ "on": tr')
      specs.stop()
      specs = connection()
      expect(await specs.specsOf(ANA, HERE)).toEqual({ state: 'off', offBy: 'workspace', projects: [] })
      expect(lines.join('\n')).toContain('unreadable')
    })
  })

  it('tells the screen when what a person knows changed, not at every answer', async () => {
    let heard = 0
    const stop = specs.onChanged(() => { heard++ })
    await specs.specsOf(ANA, HERE)
    clock += SPECS_STATUS_MS
    await specs.specsOf(ANA, HERE)
    expect(heard).toBe(0)
    answer = body => given(body, { projects: [PROJECT, { ...PROJECT, id: BEN, key: 'PAY', name: 'Payments', path: '/o/acme-dev/specs/PAY' }] })
    clock += SPECS_STATUS_MS
    await specs.specsOf(ANA, HERE)
    expect(heard).toBe(1)
    stop()
    specs.setOn('ws', false)
    expect(heard).toBe(1)
  })
})

describe('for whom each chat works, over a restart', () => {
  let configDir: string
  beforeEach(() => { configDir = mkdtempSync(join(tmpdir(), 'turn-persons-')) })
  afterEach(() => rmSync(configDir, { recursive: true, force: true }))

  it('is read back as it was written, with a mode that only the runner reads', () => {
    const store = turnPersonsStore(configDir)
    store.write('one', { turn: [ANA], worksFor: null })
    store.write('two', { turn: [ANA, null], worksFor: BEN })
    store.write('two', null)
    store.write('three', null)
    expect(turnPersonsStore(configDir).read('one')).toEqual({ turn: [ANA], worksFor: null })
    expect(turnPersonsStore(configDir).read('two')).toBeUndefined()
    if (process.platform !== 'win32') expect(statSync(join(configDir, 'turn-persons.json')).mode & 0o777).toBe(0o600)
  })

  it('keeps the chats that worked last', () => {
    const many = Object.fromEntries(Array.from({ length: TURN_PERSONS_KEPT }, (_, i) => [`chat-${i}`, { turn: [ANA], worksFor: null }]))
    writeFileSync(join(configDir, 'turn-persons.json'), JSON.stringify(many))
    const store = turnPersonsStore(configDir)
    store.write('chat-0', { turn: [BEN], worksFor: null })
    store.write('new', { turn: [ANA], worksFor: null })
    expect(store.read('chat-0')?.turn).toEqual([BEN])
    expect(store.read('chat-1')).toBeUndefined()
    expect(store.read('new')).toBeDefined()
  })

  it('a file that cannot be read is nobody', () => {
    writeFileSync(join(configDir, 'turn-persons.json'), '{"one":{"turn":"ana"}}')
    expect(turnPersonsStore(configDir).read('one')).toBeUndefined()
  })
})

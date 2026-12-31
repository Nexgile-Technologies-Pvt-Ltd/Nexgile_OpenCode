/** SCN-7: what the runner hears about the check, and what it does when nobody answers. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPublicCodeConnection } from '../connection.ts'
import type { PlatformApi } from '../../platform-api.ts'

const REPOSITORY = '01980000-0000-7000-8000-000000000001'
function platform(answer: (route: string) => unknown) {
  const calls: Array<{ route: string; token?: string | undefined; body: unknown }> = []
  const api = { call: async ({ route, token, body, schema }: { route: string; token?: string; body: unknown; schema: { parse(v: unknown): unknown } }) => { calls.push({ route, token, body }); return schema.parse(answer(route)) } } as unknown as PlatformApi
  return { api, calls }
}

describe('the connection', () => {
  it('asks once in a while what the organisation chose, for each repository', async () => {
    let now = 0
    const { api, calls } = platform(() => ({ isOn: true, service: false, waits: true }))
    const c = createPublicCodeConnection({ api, checkApi: api, token: () => 'short-lived', now: () => now })
    expect(await c.choice(REPOSITORY)).toMatchObject({ isOn: true, service: false, waits: true })
    await c.choice(REPOSITORY)
    expect(calls).toEqual([{ route: 'public-code', token: 'short-lived', body: { repositoryId: REPOSITORY } }])
    now += 21_000
    await c.choice(REPOSITORY)
    expect(calls).toHaveLength(2)
  })

  it('goes on with the last answer while nobody answers, and says null when there was none', async () => {
    let [now, isAway] = [0, true]
    const { api } = platform(() => { if (isAway) throw new Error('connection refused'); return { isOn: true, service: true } })
    const c = createPublicCodeConnection({ api, checkApi: api, token: () => 't', now: () => now })
    expect(await c.choice(REPOSITORY)).toBeNull()
    isAway = false
    expect((await c.choice(REPOSITORY))!.service).toBe(true)
    isAway = true
    now += 60_000
    expect((await c.choice(REPOSITORY))!.isOn).toBe(true)
  })

  it('a check without an answer, or with one in another shape, is no check', async () => {
    const request = { repositoryId: REPOSITORY, branch: 'b', files: [] }
    for (const answer of [() => { throw new Error('504') }, () => ({ state: 'checked', outcome: 'free' }), () => 'ok', () => null]) {
      const { api } = platform(answer)
      expect(await createPublicCodeConnection({ api, checkApi: api, token: () => 't' }).check(request as never)).toBeNull()
    }
  })

  it('lines that nobody takes hold nothing up', async () => {
    const { api } = platform(() => { throw new Error('away') })
    await createPublicCodeConnection({ api, checkApi: api, token: () => 't' }).lines({ checkId: REPOSITORY, lines: [], pullRequest: null })
  })
})

describe('for the next runner of the workspace', () => {
  let dir: string
  let file: string
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'scn7f-')); file = join(dir, 'public-code.json') })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  const away = () => platform(() => { throw new Error('away') }).api
  const connect = (api: PlatformApi) => createPublicCodeConnection({ api, checkApi: api, token: () => 'short-lived', file })

  it('what the organisation chose is known also when the platform is away from the start', async () => {
    await connect(platform(() => ({ isOn: true, service: false, waits: true })).api).choice(REPOSITORY)
    expect(readFileSync(file, 'utf8')).not.toContain('short-lived')
    expect(await connect(away()).choice(REPOSITORY)).toEqual({ isOn: true, service: false, waits: true })
    expect(await connect(away()).choice('01980000-0000-7000-8000-000000000002')).toBeNull()
  })

  it('it is asked all the same, and a new choice takes the place of the old one', async () => {
    await connect(platform(() => ({ isOn: true, service: false, waits: true })).api).choice(REPOSITORY)
    const { api, calls } = platform(() => ({ isOn: false, service: false }))
    expect((await connect(api).choice(REPOSITORY))!.isOn).toBe(false)
    expect(calls).toHaveLength(1)
    expect((await connect(away()).choice(REPOSITORY))!.isOn).toBe(false)
  })

  it('a file that is broken, or holds something else, is as if there was none', async () => {
    for (const text of ['{"0198', 'null', '[1]', JSON.stringify({ [REPOSITORY]: { isOn: 'yes' } }), '']) {
      writeFileSync(file, text)
      expect(await connect(away()).choice(REPOSITORY)).toBeNull()
    }
    // and a place where nobody can write holds nothing up
    const { api } = platform(() => ({ isOn: true, service: false }))
    expect((await createPublicCodeConnection({ api, checkApi: api, token: () => 't', file: join(dir, 'gone', 'x.json') }).choice(REPOSITORY))!.isOn).toBe(true)
  })
})

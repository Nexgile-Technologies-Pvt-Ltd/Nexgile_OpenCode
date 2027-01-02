/** CTL-9: what is left of an organisation whose key was taken away, or does not answer: nothing that anybody can read, and nothing that runs. And how it comes back. */
import { describe, expect, test } from 'bun:test'
import { createJobQueue } from '@nexgile/db'
import { type AnyRouteDef, EVERYDAY_TOKEN_SCOPES, ROUTES } from '@nexgile/platform-client'
import { callWith, mintToken } from '../../../../test/helpers/api-tokens.ts'
import { A, app, B, BEAT, ctx, provider, runner, w, workspace } from '../../rule-sets/__tests__/rules-world.ts'
import { openCloudWorld } from '../../cloud-sign-ins/__tests__/cloud-world.ts'
import { HOLDS_MOST_MS } from '../held.ts'
import { watchAll } from '../watch.ts'
import { atCloud, eachWithoutKey, errorOf, giveBack, hear, keyAt, keyEvents, keyPath, openText, owner, putFile, readFile, sealText, see, signInAgain, underOwnKey, work } from './key-world.ts'

openCloudWorld()
eachWithoutKey()

const MINUTE = 60_000
/** What the worker does each minute, and twenty seconds later for a key that refused. */
async function minute(): Promise<void> {
  w.clock.now += MINUTE
  const again: string[] = []
  await watchAll(app.deps.customerKeys, async (orgId) => again.push(orgId), () => false)
  if (again.length > 0) {
    w.clock.now += 20_000
    await work(/^customer_keys\.watch_again$/)
    await watchAll(app.deps.customerKeys, async () => undefined, () => false)
  }
  await hear()
}
const lockedAt = async () => (await w.t.admin<{ at: Date | null }[]>`select key_locked_at as at from organizations where id = ${A()}`)[0]!.at
const wanted = async (workspaceId: string) => {
  const [row] = await w.t.admin<{ state: string; reason: string }[]>`select desired_state as state, desired_reason as reason from workspaces where id = ${workspaceId}`
  return [row!.state, row!.reason]
}
const routes = Object.values(ROUTES as Record<string, AnyRouteDef & { id: string }>)
const fill = (path: string, values: Record<string, string>) => path.replace(/:([A-Za-z]+)/g, (_, one: string) => encodeURIComponent(values[one] ?? '01999999-0000-7000-8000-0000000000ff'))

describe('the right is taken away', () => {
  test('after 15 minutes nothing of the organisation can be read, over every kind, and the others notice nothing', async () => {
    // Amazon's own program signs each request with the clock of the machine, which no test turns
    await underOwnKey('google')
    const workspaceId = await workspace()
    const machine = await runner(workspaceId)
    const secret = await sealText('a secret')
    const theirs = await sealText('of globex', B())
    const file = await putFile(Buffer.from('words of a file'))
    const link = (await app.deps.objects.downloadUrl(A(), file.id)).url
    const token = await mintToken(w, A(), owner(), EVERYDAY_TOKEN_SCOPES)
    expect((await callWith(app, token, 'GET', `/api/v1/orgs/${A()}`)).status).toBe(200)
    expect(await (await app.request(new URL(link).pathname)).text()).toBe('words of a file')

    atCloud('google', { standing: 'off' })
    const from = w.clock.now
    while (w.clock.now - from < 14 * MINUTE) await minute()
    await signInAgain()
    expect((await lockedAt())!.getTime() - from).toBeLessThanOrEqual(2 * MINUTE)

    // secrets, files and the links to them
    await expect(openText(secret)).rejects.toMatchObject({ reason: 'own_key_refused' })
    await expect(readFile(file.id)).rejects.toMatchObject({ reason: 'own_key_refused' })
    const [row] = await w.t.admin<{ bucket: 'objects'; key: string }[]>`select bucket, key from objects where id = ${file.id}`
    expect(Buffer.from(await new Response(await app.deps.objectStore.get(row!.bucket, row!.key)).arrayBuffer()).toString('latin1')).not.toContain('words')
    expect(errorOf(JSON.parse(`{"status":403,"body":${await (await app.request(new URL(link).pathname)).text()}}`))).toMatchObject({ code: 'own_key_refused' })

    // texts, people and records: every address of the organisation, for its Owner and for a token. A wrong body is refused before anything is looked up
    const open: string[] = []
    let refused = 0
    for (const route of routes) {
      if (!route.path.startsWith('/api/v1/')) continue
      const isOfOne = /:(orgId|workspaceId)\b/.test(route.path)
      // of several organisations at once, such as all my work: this one is missing there
      if (!isOfOne && (route.method !== 'GET' || route.path.includes(':'))) continue
      const answer = await app.call(owner(), route.method, fill(route.path, { orgId: A(), workspaceId }), route.method === 'GET' || route.method === 'DELETE' ? undefined : {})
      if ((answer.body as { error?: { code?: string } } | null)?.error?.code === 'own_key_refused') refused += 1
      else if (isOfOne ? answer.status < 400 : answer.text.includes(workspaceId)) open.push(`${route.method} ${route.path}`)
    }
    expect(open).toEqual(['GET /api/v1/orgs/:orgId/customer-key'])
    expect(refused).toBeGreaterThan(1_000)
    expect((await callWith(app, token, 'GET', `/api/v1/orgs/${A()}`)).body).toMatchObject({ error: { code: 'own_key_refused' } })

    // nothing of it runs
    expect(await wanted(workspaceId)).toEqual(['stopped', 'own_key'])
    expect((await machine.ask('POST', 'heartbeat', BEAT)).status).toBeOneOf([401, 403, 409])

    // the others
    expect((await app.call(ctx.members.B.editor, 'GET', `/api/v1/orgs/${B()}/workspaces`)).status).toBe(200)
    expect(await openText(theirs, B())).toBe('of globex')
  }, 60_000)

  test('also in a copy of the service that hears nothing and with a watch that stands still, it is over after 15 minutes', async () => {
    for (const cloud of ['google', 'azure'] as const) {
      await underOwnKey(cloud)
      const secret = await sealText('a secret')
      const file = await putFile(Buffer.from('words'))
      expect(await openText(secret)).toBe('a secret')
      await readFile(file.id)
      atCloud(cloud, { standing: 'off' })
      let last = 0
      for (let at = 1; at <= 20; at++) {
        w.clock.now += MINUTE
        for (const read of [() => openText(secret), () => readFile(file.id)]) await read().then(() => (last = at), () => undefined)
      }
      expect([cloud, last]).toEqual([cloud, expect.any(Number)])
      expect(last).toBeLessThanOrEqual(15)
      atCloud(cloud, { standing: 'on' })
      w.clock.now += 6_000
      expect(await openText(secret)).toBe('a secret')
      await signInAgain()
      await giveBack()
      await work()
      expect((await app.call(owner(), 'DELETE', keyPath(`?version=${(await see()).key!.version}`))).status).toBe(200)
    }
  })

  test('its work waits as it is, and goes on when the key is back; so do its machines', async () => {
    await underOwnKey('google')
    const workspaceId = await workspace()
    await runner(workspaceId)
    const queue = createJobQueue(w.t.db)
    const KIND = 'test.customer_keys'
    for (const orgId of [A(), B()]) await queue.enqueue({ kind: KIND, orgId, payload: {} })
    atCloud('google', { standing: 'gone' })
    await minute()
    expect(await lockedAt()).not.toBeNull()
    expect(await wanted(workspaceId)).toEqual(['stopped', 'own_key'])
    expect((await queue.claim('test', [KIND], 10, 60)).map(({ orgId }) => orgId)).toEqual([B()])
    // nobody can start one meanwhile, nor make a new one
    await signInAgain()
    expect(errorOf(await app.call(owner(), 'POST', `/api/v1/orgs/${A()}/workspaces/${workspaceId}/start`))).toMatchObject({ code: 'own_key_refused' })

    atCloud('google', { standing: 'on' })
    await minute()
    expect(await lockedAt()).toBeNull()
    expect((await wanted(workspaceId))[0]).toBe('running')
    expect((await queue.claim('test', [KIND], 10, 60)).map(({ orgId }) => orgId)).toEqual([A()])
    expect((await keyEvents()).slice(-2).map(([action]) => action)).toEqual(['locked', 'unlocked'])
  })

  test('a machine that a person stopped before stays stopped', async () => {
    await underOwnKey('google')
    const workspaceId = await workspace()
    await runner(workspaceId)
    await signInAgain()
    expect((await app.call(ctx.members.A.editor, 'POST', `/api/v1/orgs/${A()}/workspaces/${workspaceId}/stop`)).status).toBeLessThan(300)
    atCloud('google', { standing: 'leaving' })
    await minute()
    atCloud('google', { standing: 'on' })
    await minute()
    expect((await wanted(workspaceId))[0]).toBe('stopped')
  })

  test('the Owners get one email that says so, and nobody else gets any', async () => {
    await underOwnKey('google')
    const from = new Date(w.clock.now)
    atCloud('google', { standing: 'off' })
    for (let i = 0; i < 3; i++) await minute()
    const told = await w.t.admin<{ user_id: string; type: string }[]>`select user_id::text, type from notifications where org_id = ${A()} and created_at >= ${from}`
    expect(told.map(({ user_id: id, type }) => [id, type])).toEqual([[owner().userId, 'customer_key.locked']])
  })
})

describe('the key does not answer', () => {
  const away = (cloud: 'google' | 'azure' = 'google') => atCloud(cloud, { failing: { times: 100_000, status: 503 } })
  const back = (cloud: 'google' | 'azure' = 'google') => atCloud(cloud, { failing: null })
  const page = async () => (await app.call(ctx.members.A.editor, 'GET', `/api/v1/orgs/${A()}/workspaces`)).status

  test('what is in memory goes on for ten minutes, then nobody is let in; when it answers, all goes on', async () => {
    for (const cloud of ['google', 'azure'] as const) {
      await underOwnKey(cloud)
      const secret = await sealText('a secret')
      expect(await openText(secret)).toBe('a secret')
      away(cloud)
      for (let at = 1; at <= 9; at++) {
        await minute()
        expect([cloud, at, await openText(secret).catch((error: Error) => error.message), await lockedAt()]).toEqual([cloud, at, 'a secret', null])
      }
      expect((await see()).key).toMatchObject({ state: 'in_use', trouble: { what: 'no_answer', isLocked: false } })
      await signInAgain()
      expect(await page()).toBe(200)
      for (let at = 10; at <= 12; at++) await minute()
      expect(await lockedAt()).not.toBeNull()
      await expect(openText(secret)).rejects.toMatchObject({ reason: 'own_key_no_answer' })
      expect(await page()).toBe(403)
      back(cloud)
      await minute()
      expect(await lockedAt()).toBeNull()
      expect(await openText(secret)).toBe('a secret')
      expect(await page()).toBe(200)
      await giveBack()
      await work()
      expect((await app.call(owner(), 'DELETE', keyPath(`?version=${(await see()).key!.version}`))).status).toBe(200)
    }
  })

  test('too many calls are no refusal, and two minutes of it are not noticed', async () => {
    await underOwnKey('google')
    const secret = await sealText('a secret')
    await openText(secret)
    atCloud('google', { failing: { times: 100_000, status: 429 } })
    for (let at = 1; at <= 2; at++) await minute()
    expect(await openText(secret)).toBe('a secret')
    back()
    await minute()
    expect((await see()).key).toMatchObject({ trouble: null })
    expect((await keyEvents()).some(([action]) => action === 'locked')).toBe(false)
  })
})

describe('links to files that only the platform can open', () => {
  const bytes = new Uint8Array(150_000).map((_, i) => i % 251)
  const linkOf = async (id: string) => new URL((await app.deps.objects.downloadUrl(A(), id)).url).pathname

  test('a whole file and a range of it, for as long as the link says', async () => {
    await underOwnKey('google')
    const link = await linkOf((await putFile(bytes)).id)
    const whole = await app.request(link)
    expect([whole.status, whole.headers.get('content-length'), whole.headers.get('content-disposition')]).toEqual([200, '150000', expect.stringContaining('everything.zip')])
    expect(new Uint8Array(await whole.arrayBuffer())).toEqual(bytes)
    for (const [range, from, to] of [['bytes=0-9', 0, 10], ['bytes=65530-65545', 65_530, 65_546], ['bytes=149990-', 149_990, 150_000], ['bytes=-5', 149_995, 150_000]] as const) {
      const part = await app.request(link, { headers: { range } })
      expect([range, part.status, part.headers.get('content-range')]).toEqual([range, 206, `bytes ${from}-${to - 1}/150000`])
      expect(new Uint8Array(await part.arrayBuffer())).toEqual(bytes.slice(from, to))
    }
    expect((await app.request(link, { headers: { range: 'bytes=150000-' } })).status).toBe(416)
    for (const wrong of [`${link.slice(0, -3)}abc`, `${link}x`, '/api/v1/sealed-files/nothing']) expect((await app.request(wrong)).status).toBe(404)
    expect((await app.request(link, { method: 'PUT', body: bytes, headers: { 'content-type': 'application/zip' } })).status).toBe(404)
    w.clock.now += 25 * 60 * MINUTE
    expect((await app.request(link)).status).toBe(404)
  })

  test('a link from before the change-over, and one from before it was turned back, are not worth more than they were', async () => {
    const file = await putFile(Buffer.from('words'))
    await underOwnKey('google')
    const link = await linkOf(file.id)
    expect(await (await app.request(link)).text()).toBe('words')
    await giveBack()
    await work()
    // the file lies open in the storage again: this kind of link has nothing to open
    expect((await app.request(link)).status).toBe(404)
  })

  test('the key is not there: the link says so, and opens again with it', async () => {
    await underOwnKey('google')
    const link = await linkOf((await putFile(Buffer.from('words'))).id)
    atCloud('google', { standing: 'off' })
    await minute()
    const shut = await app.request(link)
    expect([shut.status, await shut.json()]).toMatchObject([403, { error: { code: 'own_key_refused' } }])
    atCloud('google', { standing: 'on' })
    await minute()
    expect(await (await app.request(link)).text()).toBe('words')
  })
})

describe('what it costs', () => {
  test('a secret opens as fast as before while the key is in memory, and the key is asked once for all of them', async () => {
    await underOwnKey('google')
    const secrets = await Promise.all(Array.from({ length: 200 }, (_, i) => sealText(`secret ${i}`)))
    await openText(secrets[0]!)
    const asked = keyAt('google').records.length
    const times: number[] = []
    await w.t.db.withOrg(A(), async (tx) => {
      for (const { id, value } of secrets) {
        const from = performance.now()
        await app.deps.keys.keyring.decrypt(tx, { label: 'test', id }, value as never)
        times.push(performance.now() - from)
      }
    })
    times.sort((a, b) => a - b)
    console.info(`[customer key] a secret with the key in memory: median ${times[100]!.toFixed(2)} ms, p95 ${times[190]!.toFixed(2)} ms`)
    expect(times[190]!).toBeLessThan(5)
    expect(keyAt('google').records.length).toBe(asked)
    // and with nothing in memory, twenty that want it at once do not ask twenty times: each connection to the database once at most
    app.deps.keys.keyring.clear()
    await Promise.all(secrets.slice(0, 20).map((one) => openText(one)))
    expect(keyAt('google').records.length).toBeLessThanOrEqual(asked + 10)
    expect(keyAt('google').records.at(-1)).toMatchObject({ use: 'unwrap', refused: null, context: expect.stringContaining(A()) })
  })

  // all organisations share the connections to the database, and whoever opens a data key holds one
  test('a key service that says nothing holds up its own organisation alone', async () => {
    await underOwnKey('google')
    const secret = await sealText('a secret')
    app.deps.keys.keyring.clear()
    atCloud('google', { slowMs: 4_000 })
    const asked = keyAt('google').records.length
    const from = performance.now()
    const tries = Array.from({ length: 60 }, () => openText(secret).then(() => 'opened', (error: { reason?: string }) => error.reason))
    await Bun.sleep(50)
    await w.t.db.withOrg(B(), (tx) => tx.sql`select 1`)
    expect(performance.now() - from).toBeLessThan(HOLDS_MOST_MS + 1_000)
    // those who came first waited for a moment; the others did not wait again, each for as long
    expect(new Set(await Promise.all(tries))).toEqual(new Set(['own_key_no_answer']))
    expect(performance.now() - from).toBeLessThan(HOLDS_MOST_MS + 1_500)
    // what came too late for them is there for the next one
    const later = Date.now() + 10_000
    while ((await openText(secret).catch(() => null)) === null && Date.now() < later) await Bun.sleep(100)
    expect(await openText(secret)).toBe('a secret')
    expect(keyAt('google').records.length).toBeLessThanOrEqual(asked + 10)
  }, 30_000)
})

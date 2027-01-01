/**
 * The own name of a customer for their hosted Runtime (RDY-6): the entry that leads it here, the certificate from an authority that speaks ACME, the listener that shows it, and what happens when one of them is not
 * as it should be. The authority is made up and strict (`made-up-authority.ts`), and everything else is the real program.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { X509Certificate } from 'node:crypto'
import { connect, type ConnectionOptions } from 'node:tls'
import { certificateFor, newCertificateKey } from '../acme.ts'
import { workOnDomain } from '../domains.ts'
import { hostedWorld, type HostedWorld } from './hosted-world.ts'
import { type MadeUpAuthority, madeUpAuthority } from './made-up-authority.ts'

const DAY = 86_400_000
const NAME = 'agents.acme.test'
const PAGE = { accept: 'text/html', 'sec-fetch-dest': 'document' }
let all: HostedWorld
let authority: MadeUpAuthority
beforeAll(async () => {
  authority = madeUpAuthority(() => all?.w.clock.now ?? Date.now())
  all = await hostedWorld({ config: { certificates: { directory: authority.directory, contact: 'certificates@nexgile.test', port: 0, host: '127.0.0.1', isTold: false, authority: authority.ca } } })
  authority.look = async (name, token) => {
    const said = await all.front(`http://${name}/.well-known/acme-challenge/${token}`)
    return said?.status === 200 ? said.text() : null
  }
}, 120_000)
afterAll(async () => {
  await all?.close()
  authority?.stop()
})
afterEach(async () => {
  await all.clear()
  Object.assign(authority, { days: 90 })
  authority.asked.length = 0
  authority.fail.length = 0
})

const admin = () => all.c.members.A.admin
const domainOf = async (who = admin(), org = all.c.orgA.id) => (await all.look(who, org)).hosted!.domain
const rowOf = async (id: string) => (await all.w.t.admin`select * from studio_hosted_domains where hosted_id = ${id}`)[0]
const targetOf = async (who = admin(), org = all.c.orgA.id) => {
  const hosted = (await all.look(who, org)).hosted!
  return hosted.domain?.target ?? new URL(hosted.address).hostname
}
const work = async (id: string) => {
  const row = await rowOf(id)
  await all.later(Math.max(0, (row?.next_at.getTime() ?? 0) - all.w.clock.now))
  return workOnDomain(all.domains!, id)
}
/** With the name in use. */
async function named(): Promise<string> {
  const id = await all.ready()
  all.leads.set(NAME, [await targetOf()])
  await all.ok('PUT', '/domain', { was: 1, domain: NAME }, admin())
  await work(id)
  expect((await all.ok('POST', '/domain/use', { was: 2, use: true }, admin())).hosted!.address).toBe(`https://${NAME}`)
  await all.settle(id)
  await Bun.sleep(1_100)
  await all.ownNames!.look()
  return id
}
/** What the listener shows whoever asks for this name. */
const shown = (name: string, more: ConnectionOptions = {}): Promise<{ certificate: X509Certificate; isTrusted: boolean } | null> =>
  new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port: all.ownNames!.port!, servername: name, ca: authority.ca, rejectUnauthorized: false, ...more }, () => {
      const { raw } = socket.getPeerCertificate()
      resolve(raw ? { certificate: new X509Certificate(raw), isTrusted: socket.authorized } : null)
      socket.destroy()
    })
    socket.on('error', () => resolve(null))
  })
/** As a browser goes there. Whether the certificate is trusted is `shown`'s matter: the clock of these tests runs ahead of the one of TLS. */
const go = (path: string, init: RequestInit = {}) => fetch(`https://127.0.0.1:${all.ownNames!.port}${path}`, { redirect: 'manual', keepalive: false, ...init, tls: { rejectUnauthorized: false, serverName: NAME }, headers: { host: NAME, ...(init.headers as object) } } as RequestInit)

test('the entry, the proof, the certificate, and people come by the own name', async () => {
  const id = await all.ready()
  const target = await targetOf()
  expect((await all.look()).offer.ownDomains).toBe(true)
  // nothing leads there yet
  let { hosted } = await all.ok('PUT', '/domain', { was: 1, domain: NAME }, admin())
  expect(hosted!.domain).toEqual({ name: NAME, state: 'waiting', target, problem: null, lookedAt: null, validUntil: null })
  await work(id)
  expect(await domainOf()).toMatchObject({ state: 'waiting', problem: 'nowhere', lookedAt: new Date(all.w.clock.now).toISOString() })
  expect((await all.call('POST', '/domain/use', { was: 2, use: true }, admin())).body.error.details).toEqual({ reason: 'domain_not_ready' })
  // to somebody else
  all.leads.set(NAME, ['shop.acme.test'])
  await work(id)
  expect(await domainOf()).toMatchObject({ state: 'waiting', problem: 'elsewhere' })
  expect(authority.asked).toEqual([])
  // the customer writes the entry, and says so
  all.leads.set(NAME, ['agents.cdn.acme.test', target])
  await all.ok('POST', '/domain/look', {}, admin())
  await work(id)
  expect(await domainOf()).toEqual({ name: NAME, state: 'ready', target, problem: null, lookedAt: expect.any(String), validUntil: expect.any(String) })
  const kept = await rowOf(id)
  expect(new X509Certificate(kept.certificate).subjectAltName).toBe(`DNS:${NAME}`)
  for (const column of ['key_encrypted', 'account_encrypted']) expect(Buffer.from(kept[column]).toString('latin1')).not.toContain('PRIVATE KEY')
  expect(await all.w.t.admin`select 1 from studio_hosted_challenges`).toHaveLength(0)
  // it is ready, and nobody comes by it before somebody says so: the sign-in service has to know it first
  expect((await all.look()).hosted!.address).toContain(target)
  const told = all.volumes.get(id)!.told.length
  hosted = (await all.ok('POST', '/domain/use', { was: 2, use: true }, admin())).hosted
  expect(hosted).toMatchObject({ address: `https://${NAME}`, redirectAddress: `https://${NAME}/sign-in/callback`, domain: { state: 'used' } })
  await all.settle(id)
  expect(all.volumes.get(id)!.told.length).toBe(told + 1)
  expect(all.volumes.get(id)!.told.at(-1)!.address).toBe(`https://${NAME}`)

  await Bun.sleep(1_100)
  await all.ownNames!.look()
  const page = await go('/areas?x=1', { headers: PAGE })
  expect([page.status, await page.text()]).toEqual([200, expect.stringContaining('a page of')])
  expect(all.came.at(-1)).toMatchObject({ path: '/areas?x=1' })
  // the address of ours leads people there, and programs that know it go on
  const old = await all.front(`http://${target}/areas?x=1`, { headers: PAGE })!
  expect([old.status, old.headers.get('location')]).toEqual([307, `https://${NAME}/areas?x=1`])
  expect((await all.front(`http://${target}/api/v1/runs`, { method: 'POST', body: '{}' })!).status).toBe(200)
  const plain = await all.front(`http://${NAME}/areas?x=1`, { headers: PAGE })!
  expect([plain.status, plain.headers.get('location')]).toEqual([308, `https://${NAME}/areas?x=1`])

  // back to ours, and without the name
  await all.ok('POST', '/domain/use', { was: 3, use: false }, admin())
  await all.settle(id)
  expect(all.volumes.get(id)!.told.at(-1)!.address).toBe(`http://${target}`)
  await Bun.sleep(1_100)
  const away = await go('/areas', { headers: PAGE })
  expect([away.status, away.headers.get('location')]).toEqual([307, `http://${target}/areas`])
  hosted = (await all.ok('PUT', '/domain', { was: 4, domain: null }, admin())).hosted
  expect(hosted!.domain).toBeNull()
  await Bun.sleep(1_100)
  await all.ownNames!.look()
  expect(all.ownNames!.port).toBeNull()
  const actions = (await all.w.t.admin`select action, details from audit_events where target_id = ${id} and action like 'studio.hosted.domain%' order by occurred_at, id`).map((one: { action: string }) => one.action)
  expect(actions).toEqual(['studio.hosted.domain_changed', 'studio.hosted.domain_used', 'studio.hosted.domain_used', 'studio.hosted.domain_changed'])
}, 60_000)

describe('the listener', () => {
  test('shows each name its own certificate, and changes it without a break', async () => {
    const id = await named()
    const first = await shown(NAME)
    expect([first!.certificate.subjectAltName, first!.isTrusted]).toEqual([`DNS:${NAME}`, true])
    expect(await shown(NAME, { minVersion: 'TLSv1.1', maxVersion: 'TLSv1.1' })).toBeNull()
    // somebody who works while the certificate changes
    let isOver = false
    const seen: number[] = []
    const busy = Array.from({ length: 4 }, async () => {
      while (!isOver) seen.push((await go('/areas', { headers: PAGE }).catch(() => ({ status: 0 }))).status)
    })
    const { port } = all.ownNames!
    await all.later(61 * DAY)
    await work(id)
    await Bun.sleep(1_100)
    await all.ownNames!.look()
    await Bun.sleep(200)
    isOver = true
    await Promise.all(busy)
    const second = await shown(NAME)
    expect(all.ownNames!.port).toBe(port)
    expect(second!.certificate.serialNumber).not.toBe(first!.certificate.serialNumber)
    expect(seen.length).toBeGreaterThan(20)
    expect([...new Set(seen)]).toEqual([200])
  }, 60_000)

  test('says nothing about others to whoever asks for a name that nobody has', async () => {
    await named()
    const stranger = await fetch(`https://127.0.0.1:${all.ownNames!.port}/areas`, { headers: { host: 'nobody.acme.test' }, tls: { rejectUnauthorized: false } } as RequestInit)
    expect(stranger.status).toBe(404)
    expect(await stranger.text()).not.toContain('acme.test')
  }, 60_000)
})

describe('the certificate', () => {
  test('is made anew when a third of its time is left, and the one of before is used until then', async () => {
    const id = await named()
    const { valid_until: until, certificate } = await rowOf(id)
    const orders = () => authority.asked.filter((what) => what === 'finalize').length
    expect(orders()).toBe(1)
    for (let day = 0; day < 59; day++) {
      await all.later(DAY)
      await workOnDomain(all.domains!, id)
    }
    expect([orders(), (await rowOf(id)).certificate === certificate]).toEqual([1, true])
    await all.later(2 * DAY)
    // the authority is away first
    authority.fail.push({ what: 'order', as: 503 })
    await workOnDomain(all.domains!, id)
    expect(await domainOf()).toMatchObject({ state: 'used', problem: 'authority_away', validUntil: until.toISOString() })
    await work(id)
    expect(orders()).toBe(2)
    expect(await domainOf()).toMatchObject({ state: 'used', problem: null })
    expect((await rowOf(id)).valid_until.getTime()).toBeGreaterThan(until.getTime())
    // the account of before is used again
    expect(new Set((await all.w.t.admin`select account_encrypted from studio_hosted_domains`).map((one: { account_encrypted: Uint8Array }) => Buffer.from(one.account_encrypted).toString('hex'))).size).toBe(1)
  }, 60_000)

  test('that cannot be made anew is said ten days before its end, once', async () => {
    const id = await named()
    const { valid_until: until } = await rowOf(id)
    const told = async () => (await all.w.t.admin`select distinct user_id from notifications where type = 'studio.hosted.needs_you' and payload ->> 'why' = 'certificate' and payload ->> 'hostedId' = ${id}`).length
    await all.later(until.getTime() - 12 * DAY - all.w.clock.now)
    authority.fail.push(...Array.from({ length: 100 }, () => ({ what: 'order', as: 'rateLimited' })))
    await work(id)
    expect([(await domainOf())!.problem, await told()]).toEqual(['refused', 0])
    while (all.w.clock.now < until.getTime() - 9 * DAY) await work(id)
    expect([(await domainOf())!.problem, await told()]).toEqual(['not_renewed', 2])
    const { told_at: once } = await rowOf(id)
    await work(id)
    expect((await rowOf(id)).told_at).toEqual(once)
    // the authority is asked a few times a day, not again and again
    expect(authority.asked.filter((what) => what === 'order').length).toBeLessThan(20)
    authority.fail.length = 0
    await work(id)
    expect(await domainOf()).toMatchObject({ problem: null, state: 'used' })
    expect((await rowOf(id)).told_at).toBeNull()
  }, 60_000)

  test('is refused when the proof is not there, and the reason of the authority is kept', async () => {
    const { look } = authority
    const keys = { account: newCertificateKey(), certificate: newCertificateKey() }
    const at = { directory: authority.directory, contact: null, ca: authority.ca }
    authority.look = async () => null
    await expect(certificateFor(at, NAME, keys, async () => {})).rejects.toMatchObject({ name: 'AuthorityRefused', code: 'connection' })
    authority.look = async (_name, token) => `${token}.somebody-else`
    await expect(certificateFor(at, NAME, keys, async () => {})).rejects.toMatchObject({ name: 'AuthorityRefused', code: 'unauthorized' })
    let answer = ''
    authority.look = async () => answer
    // a number that is too old is no mistake
    authority.fail.push(...Array.from({ length: 5 }, () => ({ what: 'order' as const, as: 'badNonce' })), { what: 'finalize', as: 'badNonce' })
    const chain = await certificateFor(at, NAME, keys, async (_token, one) => void (answer = one))
    expect(new X509Certificate(chain).checkPrivateKey((await import('node:crypto')).createPrivateKey(keys.certificate))).toBe(true)
    for (const what of ['directory', 'account', 'order', 'authorization', 'challenge', 'finalize', 'certificate']) {
      authority.fail.push({ what, as: 500 })
      await expect(certificateFor(at, NAME, keys, async (_token, one) => void (answer = one))).rejects.toMatchObject({ name: 'AuthorityAway' })
    }
    await expect(certificateFor({ ...at, directory: 'http://localhost:1/directory' }, NAME, keys, async () => {})).rejects.toMatchObject({ name: 'AuthorityAway' })
    await expect(certificateFor({ ...at, ca: null }, NAME, keys, async () => {})).rejects.toMatchObject({ name: 'AuthorityAway' })
    authority.look = look
  }, 60_000)
})

describe('whose name it is', () => {
  test('says the entry: two ask for the same one, and only the one whom it leads to gets it', async () => {
    const { owner } = all.c.members.B
    const org = all.c.orgB.id
    const mine = await all.ready()
    const theirs = await all.ready({}, owner, org)
    all.leads.set(NAME, [await targetOf()])
    await all.ok('PUT', '/domain', { was: 1, domain: NAME }, owner, org)
    await all.ok('PUT', '/domain', { was: 1, domain: NAME }, admin())
    await work(theirs)
    await work(mine)
    expect([(await domainOf())!.state, (await domainOf(owner, org))!.state, (await domainOf(owner, org))!.problem]).toEqual(['ready', 'waiting', 'elsewhere'])
    await all.ok('POST', '/domain/use', { was: 2, use: true }, admin())
    await all.settle(mine)
    // the entry is changed to the other one: then it is theirs, and ours goes back to its own address
    all.leads.set(NAME, [await targetOf(owner, org)])
    await work(theirs)
    expect((await domainOf(owner, org))!.state).toBe('ready')
    expect(await domainOf()).toMatchObject({ state: 'waiting', problem: 'elsewhere' })
    expect((await all.look()).hosted!.address).toStartWith('http://')
    await all.settle(mine)
    expect(all.volumes.get(mine)!.told.at(-1)!.address).toStartWith('http://')
    // and back again: the certificate of before is still good
    const asked = authority.asked.length
    all.leads.set(NAME, [await targetOf()])
    await work(mine)
    expect([(await domainOf())!.state, (await domainOf(owner, org))!.state, authority.asked.length]).toEqual(['ready', 'waiting', asked])
  }, 60_000)

  test('whoever takes the name away in the moment in which another one proves it does not wait for that one while that one waits for them', async () => {
    const { owner } = all.c.members.B
    const org = all.c.orgB.id
    const mine = await named()
    const theirs = await all.ready({}, owner, org)
    await all.ok('PUT', '/domain', { was: 1, domain: NAME }, owner, org)
    all.leads.set(NAME, [await targetOf(owner, org)])
    const row = await rowOf(theirs)
    await all.later(Math.max(0, row!.next_at.getTime() - all.w.clock.now))
    let proves: Promise<unknown> | undefined
    // as the page does it: the Runtime first, and then its name
    const gone = await all.w.t.admin.begin(async (tx) => {
      await tx`select id from studio_hosted where id = ${mine} for no key update`
      proves = workOnDomain(all.domains!, theirs)
      for (let look = 0; ; look++) {
        const [{ n }] = (await tx`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`) as [{ n: number }]
        if (n > 0) break
        if (look > 500) throw new Error('Nobody waits for the Runtime')
        await Bun.sleep(10)
      }
      const rows = (await tx`delete from studio_hosted_domains where hosted_id = ${mine} returning name`) as unknown[]
      return { rows: rows.length }
    })
    await proves
    expect(gone).toEqual({ rows: 1 })
    expect((await domainOf(owner, org))!.state).toBe('ready')
  }, 60_000)

  test('one that people use stays when nobody can say where it leads, or when its entry is wrong for a while', async () => {
    const id = await named()
    all.leads.set(NAME, null)
    await work(id)
    expect(await domainOf()).toMatchObject({ state: 'used', problem: null })
    all.leads.set(NAME, [])
    await work(id)
    expect(await domainOf()).toMatchObject({ state: 'used', problem: 'elsewhere' })
    expect((await go('/areas', { headers: PAGE })).status).toBe(200)
    all.leads.set(NAME, [await targetOf()])
    await work(id)
    expect(await domainOf()).toMatchObject({ state: 'used', problem: null })
  }, 60_000)

  test('none of ours, and no text that is no name', async () => {
    await all.ready()
    for (const domain of ['x.eu.hosted.localhost', 'eu.hosted.localhost', 'localhost', '10.0.0.1', 'https://agents.acme.test', 'agents.acme.test/x', '*.acme.test', 'agents', '-a.acme.test', `${'a'.repeat(64)}.test`]) {
      expect([domain, (await all.call('PUT', '/domain', { was: 1, domain }, admin())).status]).toEqual([domain, 400])
    }
    expect((await all.ok('PUT', '/domain', { was: 1, domain: 'Agents.ACME.test' }, admin())).hosted!.domain!.name).toBe(NAME)
  }, 60_000)

  test('an end takes it away with its certificate', async () => {
    const id = await named()
    await all.ok('POST', '/end', { hostedId: id })
    await all.run(id, 'ended')
    expect(await rowOf(id)).toBeUndefined()
    await Bun.sleep(1_100)
    await all.ownNames!.look()
    expect(all.ownNames!.port).toBeNull()
    expect(await workOnDomain(all.domains!, id)).toBeNull()
  }, 60_000)
})

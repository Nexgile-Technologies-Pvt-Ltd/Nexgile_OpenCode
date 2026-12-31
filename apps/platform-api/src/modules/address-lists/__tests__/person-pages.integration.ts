/**
 * CTL-4 (#2384): the pages of a person that show something of several organisations, from an address that one of them did not list: messages, files and
 * the export of their data. The other ones are tested where their rows are made: test/handoff-films (runs), studio/tries try-place, question-sets
 * (guests), test/setup-handovers, test/person-git and person-sources.
 */
import { createHash } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { HOME, OFFICE, onlyFromOffice } from '../../../../test/helpers/address-list.ts'
import { addMember, BASE, type OrgsWorld, orgsWorld, type Person, type TwoOrgContext, twoOrgs } from '../../../../test/helpers/two-orgs.ts'
import { auditMetricsFor } from '../../../audit/sink.ts'
import { MetricsRegistry } from '../../../observability/metrics.ts'
import { runExport } from '../../../privacy/export-job.ts'
import { privacyMetricsFor } from '../../../privacy/metrics.ts'

setDefaultTimeout(30_000)

let w: OrgsWorld
let c: TwoOrgContext
/** In both organisations. */
let both: Person
const [A, B] = [() => c.orgA.id, () => c.orgB.id]
const from = (ip: string, method: string, path: string, body?: unknown, who = both) => w.call(who, method, `/api/v1/me${path}`, body, { 'x-test-ip': ip })
const list = (mode: 'watch' | 'on' | null, orgId = A()) => onlyFromOffice(w, orgId, mode, [w])

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'pages')
  both = await w.signIn('both@pages.test')
  await addMember(w, A(), both, 'editor')
  await addMember(w, B(), both, 'editor')
})
afterAll(async () => {
  await w?.deps.notificationStreams.close()
  await w?.close()
})
beforeEach(async () => {
  await list(null)
  await list(null, B())
  await w.t.admin`delete from notifications where user_id = ${both.userId}`
  w.clock.now += 61_000
})

async function message(orgId: string): Promise<string> {
  await w.t.db.withOrg(orgId, (tx) =>
    w.deps.notifier.notify(tx, { type: 'workspace.failed', orgId, recipients: [both.userId], payload: { workspaceId: Bun.randomUUIDv7(), workspaceName: 'Secret plan', reason: 'crash_loop' }, dedupeKey: Bun.randomUUIDv7() }),
  )
  const [row] = (await w.t.admin`select id from notifications where user_id = ${both.userId} and org_id = ${orgId} order by created_at desc, id desc limit 1`) as Array<{ id: string }>
  return row!.id
}

describe('messages', () => {
  const listed = async (ip: string, query = '') => ((await from(ip, 'GET', `/notifications${query}`)).body.items as Array<{ id: string }>).map(({ id }) => id).sort()
  const count = async (ip: string, query = '') => (await from(ip, 'GET', `/notifications/unread-count${query}`)).body.count as number

  test('of an organisation that is not reached from here are not shown, not counted and not changed; those of the others are', async () => {
    const [secret, open] = [await message(A()), await message(B())]
    await list('watch')
    expect([await listed(HOME), await count(HOME)]).toEqual([[secret, open].sort(), 2])
    await list('on')
    expect([await listed(HOME), await listed(HOME, `?orgId=${A()}`), await listed(HOME, '?unreadOnly=true')]).toEqual([[open], [], [open]])
    expect([await count(HOME), await count(HOME, `?orgId=${A()}`)]).toEqual([1, 0])
    expect((await from(HOME, 'GET', '/notifications')).text).not.toContain(A())
    expect((await from(HOME, 'POST', '/notifications/read', { ids: [secret] })).body).toEqual({ updated: 0 })
    expect((await from(HOME, 'POST', `/notifications/${secret}/archive`)).status).toBe(404)
    // "all of them" are those that they see
    expect((await from(HOME, 'POST', '/notifications/read', { all: true })).body).toEqual({ updated: 1 })
    expect([await listed(OFFICE), await count(OFFICE)]).toEqual([[secret, open].sort(), 1])
    expect((await from(OFFICE, 'POST', `/notifications/${secret}/archive`)).status).toBeLessThan(300)
  })

  test('an open stream carries nothing of it from the moment on that the list counts, and the rest goes on', async () => {
    const stream = async (ip: string) => {
      const res = await w.fetch(`${BASE}/api/v1/me/notifications/stream`, { headers: { cookie: both.cookie, 'x-test-ip': ip } })
      expect(res.status).toBe(200)
      const reader = res.body!.pipeThrough(new TextDecoderStream() as never).getReader() as ReadableStreamDefaultReader<string>
      let text = ''
      const isOver = (async () => {
        for (;;) {
          const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true }))
          if (done) return
          text += value
        }
      })()
      return {
        text: () => text,
        async has(what: string) {
          for (const end = Date.now() + 5_000; !text.includes(what); await Bun.sleep(10)) if (Date.now() > end) throw new Error(`the stream does not say ${what}: ${text}`)
        },
        close: () => reader.cancel().then(() => isOver),
      }
    }
    const [home, office] = [await stream(HOME), await stream(OFFICE)]
    const before = await message(A())
    await home.has(before)
    await office.has(before)
    await list('on')
    const [secret, open] = [await message(A()), await message(B())]
    // the stream is in the order of the messages: once the later one is there, the other one would be
    await home.has(open)
    await office.has(secret)
    expect(home.text()).not.toContain(secret)
    // what opens now neither begins with it nor counts it
    const late = await stream(HOME)
    await late.has('event: unread')
    expect(late.text()).toContain('"count":1')
    expect(late.text()).not.toContain(secret)
    await Promise.all([home, office, late].map((one) => one.close()))
  })
})

describe('files', () => {
  const sha = (body: string) => createHash('sha256').update(body).digest('hex')
  async function file(orgId: string): Promise<string> {
    const body = 'what nobody else reads'
    const { object, upload } = await w.t.db.withOrg(
      orgId,
      (tx) => w.deps.objects.createUpload(tx, { orgId, class: 'dev_demo', fileName: 'plan.txt', contentType: 'text/plain', sizeBytes: body.length, sha256: sha(body), createdBy: both.userId }),
      { userId: both.userId },
    )
    expect((await w.fetch(upload.url, { method: 'PUT', headers: upload.headers, body })).status).toBe(200)
    await w.t.admin`update objects set state = 'ready', ready_at = now() where id = ${object.id}`
    return object.id
  }
  const seconds = (link: { expiresAt: string }) => Math.round((Date.parse(link.expiresAt) - w.clock.now) / 1000)

  test('a link is not given from there, and one that is given works for a minute at most', async () => {
    const id = await file(A())
    const link = (ip: string) => w.call(both, 'GET', `/api/v1/orgs/${A()}/objects/${id}/download-url`, undefined, { 'x-test-ip': ip })
    const usual = seconds((await link(HOME)).body)
    expect(usual).toBeGreaterThan(60)
    await list('watch')
    expect(seconds((await link(HOME)).body)).toBe(usual)
    await list('on')
    expect((await link(HOME)).body.error.code).toBe('address_refused')
    const given = await link(OFFICE)
    expect(seconds(given.body)).toBeLessThanOrEqual(60)
    expect(await (await w.fetch(given.body.url)).text()).toBe('what nobody else reads')
    w.clock.now += 61_000
    expect((await w.fetch(given.body.url)).status).toBe(403)
  })
})

describe('the export of everything about a person', () => {
  test('holds something of each organisation: it is not given while one of them is not reached from here, and then for a minute', async () => {
    const asked = await from(OFFICE, 'POST', '/export')
    expect(asked.status).toBe(202)
    const id = asked.body.exportId as string
    const { auditSink, logger, objects, runnerCalls, runners } = w.deps
    const registry = new MetricsRegistry()
    const made = await runExport(
      { db: w.t.db, config: w.config, logger, auditSink, auditMetrics: auditMetricsFor(registry), now: () => w.clock.now, objects, runnerCalls, runners, metrics: privacyMetricsFor(registry) },
      { export_id: id, user_id: both.userId },
      { orgId: null, attempt: 1, maxAttempts: 3, log: logger, signal: new AbortController().signal },
    )
    expect(made.status).toBe('ready')
    const [row] = (await w.t.admin`select object_id as object from data_exports where id = ${id}`) as Array<{ object: string }>
    const usual = await from(HOME, 'GET', `/export/${id}`)
    expect(Date.parse(usual.body.urlExpiresAt) - w.clock.now).toBeGreaterThan(60_000)
    expect((await from(HOME, 'GET', `/objects/${row!.object}/download-url`)).status).toBe(200)
    await list('on', B())
    const refused = await from(HOME, 'GET', `/export/${id}`)
    expect([refused.body.error.code, refused.body.error.details.organisation]).toEqual(['address_refused', c.orgB.name])
    expect((await from(HOME, 'GET', `/objects/${row!.object}/download-url`)).body.error.code).toBe('address_refused')
    const [page, link] = [await from(OFFICE, 'GET', `/export/${id}`), await from(OFFICE, 'GET', `/objects/${row!.object}/download-url`)]
    for (const [answer, until] of [[page, page.body.urlExpiresAt], [link, link.body.expiresAt]] as const) {
      expect(answer.status).toBe(200)
      expect(Date.parse(until) - w.clock.now).toBeLessThanOrEqual(60_000)
    }
    // somebody else hears that there is none
    expect((await from(HOME, 'GET', `/export/${id}`, undefined, c.members.A.viewer)).body.error.code).toBe('not_found')
    // and that they have one is about their account
    expect((await from(HOME, 'GET', '/export')).body.exports.map((one: { exportId: string }) => one.exportId)).toContain(id)
  })
})

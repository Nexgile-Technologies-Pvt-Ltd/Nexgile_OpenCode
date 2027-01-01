/**
 * CTL-4 (#2384): the addresses of previews (SHW-1) from an address that the organisation did not list: people and guests with the password, pages, sockets
 * and answers that are open already. The way is the real one, up to an app of this test (test/helpers/previews-world.ts), behind one proxy.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { PREVIEW_RULES } from '@nexgile/platform-client'
import { HOME, OFFICE, onlyFromOffice } from '../../../../test/helpers/address-list.ts'
import { CHAT, PAGE, PORT, previewsWorld, type PreviewsWorld, type Shared } from '../../../../test/helpers/previews-world.ts'

setDefaultTimeout(30_000)
const PASSWORD = 'correct horse battery'

let all: PreviewsWorld
let shared: Shared
let open: Shared
let pass: string
const people = () => all.ctx.members.A
const list = (mode: 'off' | 'watch' | 'on' | null) => onlyFromOffice(all.w, all.ctx.orgA.id, mode, [all.app])
const from = (ip: string | null): Record<string, string> => (ip === null ? {} : { 'x-forwarded-for': ip })
const go = (path: string, ip: string | null, cookie = pass, of = shared, headers: Record<string, string> = {}) => all.go(of, path, { cookie, headers: { ...PAGE, 'sec-fetch-site': 'none', ...from(ip), ...headers } })
const unlock = (ip: string) => all.app.call(null, 'POST', '/api/v1/previews/unlock', { name: open.name, password: PASSWORD, seen: true, path: '/' }, from(ip))

beforeAll(async () => {
  all = await previewsWorld({ config: { trustProxyHops: 1 }, more: { recheckMs: 200, answerMs: 3_000 } })
  const { viewer } = people()
  const workspaceId = await all.workspace({ access: [[viewer, 'viewer']] })
  for (const [i, chat] of [CHAT, 'open-to-all'].entries()) {
    all.chats.add(chat)
    all.listening.push({ owner: chat, port: PORT + i, at: all.appPort })
  }
  const allowed = await all.app.call(people().admin, 'PUT', `/api/v1/orgs/${all.ctx.orgA.id}/preview-rules`, { ...PREVIEW_RULES, owners: 'public' })
  if (allowed.status !== 200) throw new Error(allowed.text)
  shared = await all.share(workspaceId)
  open = await all.share(workspaceId, { port: PORT + 1, sessionId: 'open-to-all', audience: 'public', password: PASSWORD })
  pass = (await all.enter(shared, viewer)).cookie
}, 60_000)
afterAll(() => all?.close())
beforeEach(async () => {
  await list(null)
  all.seen.length = 0
})

describe('a preview, from an address that the organisation did not list', () => {
  test('opens for nobody: with a pass from before, and with a new visit, which says why', async () => {
    expect((await go('/', HOME)).status).toBe(200)
    await list('watch')
    expect((await go('/', HOME)).status).toBe(200)
    await list('on')
    all.seen.length = 0
    // at once, although the door knows this pass from a moment ago
    for (const ip of [HOME, null, 'nonsense']) {
      const refused = await go('/', ip)
      expect([refused.status, refused.headers.get('location')]).toEqual([303, expect.stringMatching(new RegExp(`/previews/${shared.name}$`))])
      expect((await go('/data.json', ip, pass, shared, { accept: 'application/json', 'sec-fetch-dest': 'empty', 'sec-fetch-mode': 'cors' })).status).toBe(401)
    }
    // what the caller writes in front of the proxy's word does not count
    expect((await go('/', `${OFFICE}, ${HOME}`)).status).toBe(303)
    expect(all.seen).toEqual([])
    expect((await go('/', OFFICE)).status).toBe(200)
    // the phone goes from the office's network to its own, and back
    expect([(await go('/', HOME)).status, (await go('/', OFFICE)).status]).toEqual([303, 200])
    // both at the same moment, when nothing is known of the pass any more: the refusal at home is not the answer for the office
    all.w.clock.now += 60_000
    expect((await Promise.all([go('/', HOME), go('/', OFFICE)])).map(({ status }) => status)).toEqual([303, 200])

    const visit = (ip: string) => all.app.call(people().viewer, 'POST', '/api/v1/me/previews/open', { name: shared.name, seen: true }, from(ip))
    const away = await visit(HOME)
    expect([away.status, away.body.error.code, away.body.error.details]).toEqual([403, 'address_refused', { organisation: all.ctx.orgA.name, address: HOME, ask: 'Ask the IT desk.', wayBack: false }])
    expect((await visit(OFFICE)).body.state).toBe('open')
  })

  test('whoever tries the address of a preview first stands in the audit log, once an hour', async () => {
    const THERE = '203.0.113.181'
    const { viewer } = people()
    const denied = async () => ((await all.w.t.admin`select action, actor_id, details from audit_events where org_id = ${all.ctx.orgA.id} and host(ip) = ${THERE} order by occurred_at`) as Array<{ action: string; actor_id: string; details: object }>).map(({ action, actor_id, details }) => [action, actor_id, details])
    await list('on')
    const visit = () => all.app.call(viewer, 'POST', '/api/v1/me/previews/open', { name: shared.name, seen: true }, from(THERE))
    const row = ['authz.denied', viewer.userId, { action: 'workspace.list', reason: 'address_refused' }]
    expect((await visit()).status).toBe(403)
    expect(await denied()).toEqual([row])
    expect([(await visit()).status, (await all.app.call(viewer, 'GET', `/api/v1/orgs/${all.ctx.orgA.id}`, undefined, from(THERE))).status]).toEqual([403, 403])
    expect(await denied()).toEqual([row])
  })

  test('opens for no guest with the password either; with a wrong one nobody hears of a list', async () => {
    const code = new URL((await unlock(HOME)).body.url as string)
    const entered = await go(`${code.pathname}${code.search}`, HOME, '', open)
    const guest = entered.headers.getSetCookie()[0]!.split(';')[0]!
    expect((await go('/', HOME, guest, open)).status).toBe(200)
    await list('on')
    expect((await go('/', HOME, guest, open)).status).toBe(303)
    expect((await go('/', OFFICE, guest, open)).status).toBe(200)
    const refused = await unlock(HOME)
    expect([refused.status, refused.body.error.code, refused.body.error.details]).toEqual([403, 'address_refused', { organisation: all.ctx.orgA.name, address: HOME, ask: 'Ask the IT desk.', wayBack: false }])
    const wrong = await all.app.call(null, 'POST', '/api/v1/previews/unlock', { name: open.name, password: 'not this one', seen: true }, from(HOME))
    expect([wrong.status, wrong.body.error.details]).toEqual([403, { reason: 'wrong_password' }])
    expect((await unlock(OFFICE)).status).toBe(200)
  })

  test('an open socket and an answer that still comes end within seconds; those from the office stay', async () => {
    await list('watch')
    const socketFrom = async (ip: string) => {
      const socket = all.socket(shared, '/echo', { cookie: pass, headers: from(ip) })
      await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject })
      return socket
    }
    const says = (socket: WebSocket) => new Promise<string>((resolve) => { socket.onmessage = ({ data }) => resolve(String(data)); socket.send('still?') })
    const [atHome, atOffice] = [await socketFrom(HOME), await socketFrom(OFFICE)]
    const [eventsAtHome, eventsAtOffice] = [await go('/events', HOME), await go('/events', OFFICE)].map((answer) => answer.body!.getReader())
    for (const reader of [eventsAtHome!, eventsAtOffice!]) expect(new TextDecoder().decode((await reader.read()).value)).toContain('first')
    expect([await says(atHome), await says(atOffice)]).toEqual(['still?', 'still?'])
    const closed = new Promise<number>((resolve) => { atHome.onclose = ({ code }) => resolve(code) })
    const ended = eventsAtHome!.read().then(({ done }) => done, () => true)
    await list('on')
    expect(await closed).toBe(1008)
    expect(await ended).toBe(true)
    expect(await says(atOffice)).toBe('still?')
    const isOpen = await Promise.race([eventsAtOffice!.read().then(() => false, () => false), Bun.sleep(600).then(() => true)])
    expect(isOpen).toBe(true)
    // and no new one from there
    const refused = all.socket(shared, '/echo', { cookie: pass, headers: from(HOME) })
    expect(await new Promise<string>((resolve) => { refused.onopen = () => resolve('open'); refused.onclose = () => resolve('refused') })).toBe('refused')
    atOffice.close()
    await eventsAtOffice!.cancel()
  })

  test('switched off for the installation, everybody comes in as before', async () => {
    await list('on')
    expect((await go('/', HOME)).status).toBe(303)
    await list(null)
    expect((await go('/', HOME)).status).toBe(200)
  })
})

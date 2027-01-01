/** Who hears of findings, when, and what of them (EVA-8, all/news.ts, all/digest.ts, all/told.ts, all/chats.ts). Needs TEST_DATABASE_URL. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { STUDIO_FINDING_LIMITS, StudioChatAdded, StudioChatTried, StudioFindingChat, StudioFindingsTold, type StudioToldFixed, type StudioToldSet, StudioWrongLook } from '@nexgile/platform-client'
import { addMember, type Person, uniqueEmail } from '../../../../../test/helpers/two-orgs.ts'
import type { FlagService } from '../../../../flags/flags.ts'
import { REAL_AREA } from '../../../runtimes/__tests__/made-up-runtime.ts'
import { DAY_MS, findingsWorld, type FindingsWorld, type Groups, HOUR_MS } from '../../__tests__/findings-world.ts'
import { improveEnv } from '../../routes.ts'
import { setChatRulesForTests } from '../chats.ts'
import { tellOfFindings, type Told } from '../digest.ts'

const MINUTE = 60_000
let w: FindingsWorld
const db = () => w.j.m.w.t.admin
const clock = () => w.j.m.w.clock
beforeAll(async () => void (w = await findingsWorld('findingstold')), 180_000)
afterAll(async () => {
  setChatRulesForTests(null)
  await w?.close()
})
beforeEach(async () => {
  for (const table of ['studio_findings', 'studio_finding_choices', 'studio_finding_chats', 'notification_rules', 'notification_preferences', 'notifications', 'email_outbox']) await db().unsafe(`delete from ${table}`)
  // the message of the day is an email, unless somebody wants it on the page of notices too: that is where these tests read it
  for (const { userId } of Object.values(w.A)) await db()`insert into notification_preferences (user_id, org_id, type, channel, enabled) values (${userId}, ${w.org}, 'studio.findings.digest', 'in_app', true)`
  setChatRulesForTests(null)
  await w.anew()
})

const refunds = { agent: 'refunds' }
const letters = { agent: 'letters' }
const critical = { kind: 'tool', worst: 'critical' } as const
const SECRET = 'The sum of Mrs Miller is wrong'

const tell = (): Promise<Told> => {
  const { deps, t } = w.j.m.w
  return tellOfFindings({ ...improveEnv(deps), db: t.db, publicUrl: 'https://studio.example.test', notifier: deps.notifier, logger: { warn: (message, fields) => void console.error(message, fields) }, enabled: () => true })
}
interface Notice {
  type: string
  who: string
  payload: Record<string, any>
}
const notices = (type = '%'): Promise<Notice[]> => db()`select type, user_id::text as who, payload from notifications where org_id = ${w.org} and type like ${type} and type like 'studio.finding%' order by created_at, user_id`
const emails = (): Promise<Array<{ type: string; who: string }>> => db()`select template as type, user_id::text as who from email_outbox where org_id = ${w.org} and template like 'studio.finding%' order by created_at`
const mine = async (who: Person): Promise<StudioFindingsTold> => StudioFindingsTold.parse(await w.j.ok(who, 'GET', '/findings/told'))
const choose = async (who: Person, over: (now: StudioToldSet) => Partial<StudioToldSet>): Promise<StudioFindingsTold> => {
  const { mine: now } = await mine(who)
  const told = StudioFindingsTold.parse(await w.j.ok(who, 'PUT', '/findings/told', { ...now, ...over(now) }))
  clock().now += MINUTE
  return told
}
/** The clock goes to the next time that it is so late, in UTC. */
async function until(hour: number, minutes = 0): Promise<void> {
  const at = new Date(clock().now)
  at.setUTCHours(hour, minutes, 0, 0)
  await w.after((at.getTime() > clock().now ? at.getTime() : at.getTime() + DAY_MS) - clock().now)
}
const OFF = { inApp: false, email: false }

describe('at once', () => {
  test('a critical finding goes to whoever looks after it, in the moment of the look, and says what, how often and where, and not a word of the case', async () => {
    const all = [w.group(SECRET, [1, 3], refunds, critical), w.group('Another one', [1], refunds, critical), w.group('Only high', [2], refunds)]
    await w.look(all)
    const { id } = (await w.finding(SECRET)).finding
    // the project is Eddie's, and nobody else answers for the agent
    expect(await notices()).toEqual([{
      type: 'studio.finding.critical', who: w.A.editor.userId,
      payload: { projectId: w.project, name: expect.any(String), findingId: id, agent: 'Refunds', severity: 'critical', kind: 'tool', cases: 4, runs: expect.any(Number), more: 1, isBack: false },
    }])
    expect(await emails()).toEqual([{ type: 'studio.finding.critical', who: w.A.editor.userId }])
    expect(JSON.stringify([await notices(), await db()`select * from email_outbox`, await db()`select * from jobs`])).not.toContain('Miller')
    // the same again is not new
    await w.look(all)
    expect(await notices()).toHaveLength(1)
  })

  test('the person to whom it was given comes before whoever answers for the agent, and that one before whoever made the project', async () => {
    await w.j.ok(w.A.owner, 'POST', '/registry/notes', { agents: [{ projectId: w.project, agent: 'refunds', revision: 0 }], owner: { kind: 'person', id: w.A.admin.userId } })
    const mistake = w.group('It writes to the wrong table', [2], refunds)
    await w.look([mistake, w.group('Something else', [1], refunds, critical)])
    expect((await notices()).map(({ who }) => who)).toEqual([w.A.admin.userId])
    const { finding } = await w.finding('It writes to the wrong table')
    await w.j.ok(w.A.editor, 'POST', `/projects/${w.project}/improve/findings/${finding.id}/give`, { to: w.A.viewer.userId, timeZone: 'UTC', version: finding.version })
    expect((await notices('studio.finding.given')).map(({ who, payload }) => [who, payload.until, payload.actorName !== null])).toEqual([[w.A.viewer.userId, null, true]])
    // it becomes critical
    await w.after(DAY_MS)
    await w.look([{ ...w.group('It writes to the wrong table', [2, 5], refunds, critical), id: mistake.id }])
    expect((await notices('studio.finding.critical')).map(({ who }) => who)).toEqual([w.A.admin.userId, w.A.viewer.userId])
  })

  test('one that came back is told, and one that nobody looks after goes to those who manage the project', async () => {
    const mistake = w.group('It writes to the wrong table', [2], refunds)
    await w.look([mistake])
    const { finding } = await w.finding('It writes to the wrong table')
    await w.say(finding.id, { state: 'repaired' })
    await db()`update studio_projects set created_by = ${w.j.m.c.members.B.owner.userId} where id = ${w.project}`
    await w.after(2 * DAY_MS)
    await w.look([{ ...w.group('It writes to the wrong table', [3], refunds), id: mistake.id }])
    const told = await notices('studio.finding.back')
    expect(told.map(({ who }) => who).sort()).toEqual([w.A.owner.userId, w.A.admin.userId].sort())
    expect(told[0]!.payload).toMatchObject({ isBack: true, findingId: finding.id })
    expect(await notices('studio.finding.critical')).toEqual([])
  })

  test('whoever wants to hear of all agents hears of those that they see, and of no other', async () => {
    await choose(w.A.viewer, () => ({ ofAll: true }))
    await w.look([w.group('One', [1], refunds, critical)])
    expect((await notices()).map(({ who }) => who).sort()).toEqual([w.A.editor.userId, w.A.viewer.userId].sort())
    await w.anew()
    await w.j.ok(w.A.editor, 'PUT', `/projects/${w.project}/access`, { access: 'people', was: 'everyone' })
    await db()`delete from notifications`
    const { version } = await w.j.files(w.project).catch(() => ({ version: 1 }))
    expect(version).toBe(1)
    await w.look([w.group('Two', [1], refunds, critical)])
    expect((await notices()).map(({ who }) => who)).toEqual([w.A.editor.userId])
  })
})

describe('once a day', () => {
  test('at eight, one message however many agents, with what is new, and none when nothing is', async () => {
    await w.look([w.group('One', [1], refunds), w.group('Two', [3], refunds), w.group('Three', [2], letters)])
    const other = w.project
    await db()`update studio_projects set title = 'Other project' where id = ${other}`
    expect(await tell()).toMatchObject({ people: 0 })
    await until(7, 59)
    expect(await tell()).toMatchObject({ people: 0 })
    clock().now += MINUTE
    expect(await tell()).toMatchObject({ people: 1, failed: 0 })
    const [told, ...more] = await notices('studio.findings.digest')
    expect(more).toEqual([])
    expect(told).toMatchObject({ who: w.A.editor.userId, payload: { every: 'day', ofAll: false, fresh: 3, back: 0, proposals: 0, late: 0, moreAgents: 0, moreOpen: 0 } })
    expect(told!.payload.agents).toEqual([
      { name: 'Other project', agent: 'Refunds', open: 2, worst: expect.any(String) }, { name: 'Other project', agent: 'Letters', open: 1, worst: expect.any(String) },
    ])
    expect(JSON.stringify(told)).not.toMatch(/One|Two|Three/)
    // in the same hour, from two programs at once
    clock().now += MINUTE
    expect(await Promise.all([tell(), tell()])).toMatchObject([{ people: 0 }, { people: 0 }])
    // a day on which nothing is new
    await until(8)
    expect(await tell()).toMatchObject({ people: 0 })
    expect(await notices('studio.findings.digest')).toHaveLength(1)
  })

  test('two programs at the same moment send it once', async () => {
    await w.look([w.group('One', [1], refunds)])
    await until(8)
    const all = await Promise.all([tell(), tell(), tell(), tell()])
    expect(all.reduce((n, { people }) => n + people, 0)).toBe(1)
    expect(await notices('studio.findings.digest')).toHaveLength(1)
    expect((await emails()).filter(({ type }) => type === 'studio.findings.digest')).toHaveLength(1)
  })

  test('what waits is said again after a week, and a day that is over counts', async () => {
    await w.look([w.group('One', [1], refunds)])
    const { finding } = await w.finding('One')
    await w.j.ok(w.A.editor, 'POST', `/projects/${w.project}/improve/findings/${finding.id}/give`, { until: new Date(clock().now + 2 * DAY_MS).toISOString().slice(0, 10), timeZone: 'UTC', version: finding.version })
    const days: number[] = []
    for (let day = 1; day <= 12; day++) {
      await until(8)
      if ((await tell()).people > 0) days.push(day)
    }
    // the first morning it is new; the day is over on the third; after a week more it still waits
    expect(days).toEqual([1, 3, 10])
    expect((await notices('studio.findings.digest')).map(({ payload }) => [payload.fresh, payload.late])).toEqual([[1, 0], [0, 1], [0, 1]])
  })

  test('in the time zone and at the hour of each person, and once a week for whoever wants it so', async () => {
    await choose(w.A.viewer, ({ digest }) => ({ ofAll: true, digest: { ...digest, atHour: 7, timeZone: 'Asia/Tokyo' } }))
    await choose(w.A.admin, ({ digest }) => ({ ofAll: true, digest: { ...digest, every: 'week', atHour: 9, timeZone: 'America/New_York' } }))
    await w.look([w.group('One', [1], refunds)])
    const who: string[] = []
    // an hour at a time for eight days, from a Tuesday on
    for (let hour = 0; hour < 8 * 24; hour++) {
      await until(new Date(clock().now + HOUR_MS).getUTCHours())
      await tell()
      const all = await notices('studio.findings.digest')
      for (const one of all.slice(who.length)) who.push(`${one.who === w.A.viewer.userId ? 'Tokyo' : one.who === w.A.admin.userId ? 'New York' : 'UTC'} ${new Date(clock().now).toISOString().slice(11, 16)} ${new Date(clock().now).getUTCDay()}`)
    }
    // 7 in Tokyo is 22 of the day before; 9 in New York is 13 or 14
    expect(who.toSorted()).toEqual([expect.stringMatching(/^New York 1[34]:00 1$/), 'Tokyo 22:00 2', 'UTC 08:00 3'])
  }, 60_000)

  test('sixty agents are one message, and it names the ten worst', async () => {
    const files = [{ path: 'agent-package.yaml', content: 'format: nexgile.agents/v1\nname: refund\nversion: 0.1.0\ntitle: Many\ndescription: Many agents.\nowner: role:refund-lead\n' }, ...Array.from({ length: 60 }, (_, nth) => ({
      path: `agents/agent-${nth}.yaml`, content: `id: agent-${nth}\ntitle: Agent ${nth}\ndescription: One of many.\ninstructions: |\n  Say what stands in the form.\nmodel: main\nmode: read_only\n`,
    }))]
    await w.anew(files)
    await w.look(Array.from({ length: 60 }, (_, nth) => w.group(`Mistake ${nth}`, [1 + (nth % 5)], { agent: `agent-${nth}` })))
    await until(8)
    await tell()
    const told = await notices('studio.findings.digest')
    expect(told).toHaveLength(1)
    expect(told[0]!.payload).toMatchObject({ fresh: 60, moreAgents: 50 })
    expect(told[0]!.payload.agents).toHaveLength(10)
  })
})

describe('each person chooses, and the organisation fixes', () => {
  test('nothing for whoever turned all of it off, until the organisation fixes the critical ones', async () => {
    const off = await choose(w.A.editor, ({ digest }) => ({ critical: OFF, back: OFF, given: OFF, digest: { ...digest, ...OFF } }))
    expect(off.mine).toMatchObject({ critical: OFF, back: OFF, given: OFF, digest: OFF, version: 1 })
    await w.look([w.group('One', [1], refunds, critical)])
    await until(8)
    await tell()
    expect([await notices(), await emails()]).toEqual([[], []])

    const fixed: StudioToldFixed = { critical: { inApp: true, email: true }, back: OFF, given: OFF, digest: OFF }
    expect(StudioFindingsTold.parse(await w.j.ok(w.A.owner, 'PUT', '/findings/told/fixed', fixed)).fixed).toEqual(fixed)
    expect(await mine(w.A.editor)).toMatchObject({ mine: { critical: OFF }, fixed, maySet: false })
    await w.look([w.group('Another one', [1], letters, critical)])
    expect((await notices()).map(({ type, who }) => [type, who])).toEqual([['studio.finding.critical', w.A.editor.userId]])
    expect(await emails()).toEqual([{ type: 'studio.finding.critical', who: w.A.editor.userId }])
    // twice the same is one row in the record
    await w.j.ok(w.A.owner, 'PUT', '/findings/told/fixed', fixed)
    expect([...await db()`select details from audit_events where org_id = ${w.org} and action = 'studio.findings.told_fixed'`]).toEqual([{ details: { fixed: ['critical:in_app', 'critical:email'] } }])
    // and off again: what the person chose holds
    await w.j.ok(w.A.owner, 'PUT', '/findings/told/fixed', { ...fixed, critical: OFF })
    await w.look([w.group('A third one', [1], letters, critical)])
    expect(await notices()).toHaveLength(1)
  })

  test('the switches of the page of notices are the same ones, and a fixed one says so there', async () => {
    await choose(w.A.viewer, ({ digest }) => ({ digest: { ...digest, email: false } }))
    const prefs = await w.j.m.w.call(w.A.viewer, 'GET', '/api/v1/me/notification-preferences')
    expect([prefs.status, prefs.text.includes('studio.findings.digest')]).toEqual([200, true])
    await w.j.ok(w.A.owner, 'PUT', '/findings/told/fixed', { critical: { inApp: false, email: true }, back: OFF, given: OFF, digest: OFF })
    expect((await w.j.m.w.call(w.A.viewer, 'GET', '/api/v1/me/notification-preferences')).body.fixed).toEqual([{ orgId: w.org, type: 'studio.finding.critical', channel: 'email' }])
    expect((await w.j.m.w.call(w.j.m.c.members.B.owner, 'GET', '/api/v1/me/notification-preferences')).body.fixed ?? []).toEqual([])
  })

  test('two people fix different ones at the same time, and both hold', async () => {
    const IN_APP = { inApp: true, email: false }
    const was: StudioToldFixed = { critical: OFF, back: OFF, given: OFF, digest: OFF }
    await w.j.ok(w.A.owner, 'PUT', '/findings/told/fixed', { ...was, critical: IN_APP, was })
    // the second one still has the page on which nothing was fixed
    const both = StudioFindingsTold.parse(await w.j.ok(w.A.admin, 'PUT', '/findings/told/fixed', { ...was, back: IN_APP, was })).fixed
    expect(both).toEqual({ ...was, critical: IN_APP, back: IN_APP })
    // the other way of the same news is another one too
    expect(StudioFindingsTold.parse(await w.j.ok(w.A.admin, 'PUT', '/findings/told/fixed', { ...was, critical: { inApp: false, email: true }, was })).fixed).toEqual({ ...both, critical: { inApp: true, email: true } })
    // what was seen and is turned off goes, and nothing else
    expect(StudioFindingsTold.parse(await w.j.ok(w.A.owner, 'PUT', '/findings/told/fixed', { ...was, was: { ...was, critical: IN_APP } })).fixed).toEqual({ ...both, critical: { inApp: false, email: true } })
    const rows = (await db()`select details from audit_events where org_id = ${w.org} and action = 'studio.findings.told_fixed' order by id`) as unknown as Array<{ details: { fixed: string[] } }>
    expect(rows.slice(-4).map(({ details }) => details.fixed)).toEqual([['critical:in_app'], ['critical:in_app', 'back:in_app'], ['critical:in_app', 'critical:email', 'back:in_app'], ['critical:email', 'back:in_app']])
    await w.j.refused(w.A.owner, 'PUT', '/findings/told/fixed', { ...was, was: { critical: OFF } }, 400, 'validation_failed')
    // a program that does not say what it saw sets all of them
    expect(StudioFindingsTold.parse(await w.j.ok(w.A.owner, 'PUT', '/findings/told/fixed', was)).fixed).toEqual(was)
  })

  test('two tabs: the second one is told, and the same twice is no mistake', async () => {
    const { mine: now } = await mine(w.A.viewer)
    expect(now).toMatchObject({ digest: { every: 'day', atHour: 8, timeZone: 'UTC' }, ofAll: false, version: 0 })
    await w.j.ok(w.A.viewer, 'PUT', '/findings/told', { ...now, ofAll: true })
    expect(StudioFindingsTold.parse(await w.j.ok(w.A.viewer, 'PUT', '/findings/told', { ...now, ofAll: true })).mine.version).toBe(1)
    await w.j.refused(w.A.viewer, 'PUT', '/findings/told', { ...now, digest: { ...now.digest, every: 'week' } }, 409, 'conflict')
    for (const wrong of [{ digest: { ...now.digest, atHour: 24 } }, { digest: { ...now.digest, timeZone: 'Mars/Base' } }, { digest: { ...now.digest, every: 'hour' } }, { critical: true }, { more: 1 }]) {
      await w.j.refused(w.A.viewer, 'PUT', '/findings/told', { ...now, version: 1, ...wrong }, 400, 'validation_failed')
    }
    for (const who of [w.A.viewer, w.A.editor]) await w.j.refused(who, 'PUT', '/findings/told/fixed', { critical: OFF, back: OFF, given: OFF, digest: OFF }, 403, 'forbidden')
  })

  test('whoever had the message of today does not get another one today because they chose a later hour', async () => {
    await choose(w.A.viewer, ({ digest }) => ({ ofAll: true, digest: { ...digest, atHour: 8 } }))
    await w.look([w.group('One', [1], refunds)])
    await until(8)
    await tell()
    const count = async () => (await notices('studio.findings.digest')).filter(({ who }) => who === w.A.viewer.userId).length
    expect(await count()).toBe(1)
    await choose(w.A.viewer, ({ digest }) => ({ digest: { ...digest, atHour: 20 } }))
    await w.look([w.group('Two', [1], refunds)])
    await until(20)
    await tell()
    expect(await count()).toBe(1)
    await until(20)
    await tell()
    expect(await count()).toBe(2)
  })
})

describe('chats and addresses of one’s own', () => {
  interface Call {
    url: string
    headers: Record<string, string>
    body: any
  }
  const calls: Call[] = []
  let answers: Array<number | 'away' | 'elsewhere'> = []
  const network = (address = '93.184.216.34') => {
    calls.length = 0
    answers = []
    setChatRulesForTests({
      resolve: async () => [address],
      fetch: async (url, init) => {
        const next = answers.shift() ?? 200
        if (next === 'away') throw new TypeError('nobody answers')
        calls.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) })
        return next === 'elsewhere' ? new Response(null, { status: 302, headers: { location: 'https://other.example.test/' } }) : new Response('ok', { status: next })
      },
    })
  }
  const TEAMS = 'https://example.webhook.office.com/workflows/a-secret-path?sig=a-secret-sign'
  const add = async (over: object = {}, who = w.A.owner): Promise<StudioChatAdded> =>
    StudioChatAdded.parse(await w.j.ok(who, 'POST', '/findings/chats', { kind: 'teams', address: TEAMS, name: 'Finance agents', tells: ['critical', 'back', 'digest'], ...over }, 201))

  test('a critical one arrives within the minute, without a word of the case, and the address is never shown', async () => {
    network()
    const { chat, secret } = await add()
    expect([secret, chat]).toEqual([null, { ...chat, host: 'example.webhook.office.com', unit: null, atHour: 8, timeZone: 'UTC', isOn: true, version: 1, workedAt: null, problem: null }])
    await w.look([w.group(SECRET, [1, 3], refunds, critical)])
    expect(await tell()).toMatchObject({ sent: 1, failed: 0 })
    expect(calls.map(({ url }) => url)).toEqual([TEAMS])
    const card = calls[0]!.body.attachments[0]
    expect([card.contentType, card.content.type]).toEqual(['application/vnd.microsoft.card.adaptive', 'AdaptiveCard'])
    expect(JSON.stringify(card)).toContain('Refunds')
    expect(card.content.actions[0].url).toStartWith('https://studio.example.test/o/')
    expect(JSON.stringify(calls)).not.toContain('Miller')
    expect((await mine(w.A.viewer)).chats[0]).toMatchObject({ workedAt: expect.any(String), problem: null })
    // once
    expect(await tell()).toMatchObject({ sent: 0 })
    const said = JSON.stringify([await mine(w.A.owner), await db()`select * from audit_events where org_id = ${w.org}`, await db()`select * from studio_finding_sends`, await db()`select name, host from studio_finding_chats`])
    expect(said).not.toContain('a-secret')
    expect([...await db()`select action, details from audit_events where org_id = ${w.org} and action like 'studio.finding_chat%'`]).toEqual([
      { action: 'studio.finding_chat.added', details: { kind: 'teams', title: 'Finance agents', host: 'example.webhook.office.com', tells: ['critical', 'back', 'digest'], isOn: true } },
    ])
  })

  test('the same chat twice from the same person is a press after a lost answer: one chat, with the secret that it has', async () => {
    network()
    const desk = { kind: 'webhook', address: 'https://desk.example.test/in?key=1', name: 'Desk', tells: ['digest', 'critical'] }
    const first = await add(desk)
    expect(await add({ ...desk, tells: ['critical', 'digest'] })).toEqual(first)
    // another address at the same host, another name, and other news are other chats
    for (const other of [{ address: 'https://desk.example.test/in?key=2' }, { name: 'Desk 2' }, { tells: ['digest'] }]) expect((await add({ ...desk, ...other })).chat.id).not.toBe(first.chat.id)
    const ids = async () => (await mine(w.A.owner)).chats.length
    expect(await ids()).toBe(4)
    // one that somebody has changed since, and a later press, are no second press
    await w.j.ok(w.A.owner, 'PATCH', `/findings/chats/${first.chat.id}`, { version: 1, isOn: false })
    const third = await add(desk)
    expect([third.chat.id === first.chat.id, third.secret === first.secret, await ids()]).toEqual([false, false, 5])
    clock().now += 11 * MINUTE
    expect((await add(desk)).chat.id).not.toBe(third.chat.id)
  })

  test('the message of the day, for a chat of Slack and for an address of one’s own that is signed', async () => {
    network()
    await add({ kind: 'slack', address: 'https://hooks.slack.com/services/T0/B0/x', name: 'Slack' })
    const { secret } = await add({ kind: 'webhook', address: 'https://desk.example.test/in', name: 'Desk', tells: ['digest'] })
    expect(secret).toStartWith('whsec_')
    await w.look([w.group('One', [1], refunds), w.group('Two', [2], letters)])
    await until(8)
    expect(await tell()).toMatchObject({ chats: 2, sent: 2 })
    const slack = calls.find(({ url }) => url.includes('slack'))!
    const desk = calls.find(({ url }) => url.includes('desk'))!
    expect(slack.body.blocks[0]).toMatchObject({ type: 'section', text: { type: 'plain_text' } })
    expect(desk.body).toMatchObject({ type: 'studio.findings.digest', data: { fresh: 2, agents: [{ agent: expect.any(String) }, { agent: expect.any(String) }] } })
    expect(Object.keys(desk.headers).map((name) => name.toLowerCase())).toEqual(expect.arrayContaining(['webhook-id', 'webhook-timestamp', 'webhook-signature']))
    await until(8)
    expect(await tell()).toMatchObject({ chats: 0, sent: 0 })
  })

  test('an organisation that has Studio off keeps nobody else from hearing, however much is due in it', async () => {
    network()
    await add()
    await w.look([w.group('One', [1], refunds)])
    await until(8)
    const other = w.j.m.c.orgB.id
    await db().begin(async (tx) => {
      // only what the questions read is there
      await tx`set local session_replication_role = replica`
      await tx`insert into studio_finding_choices (org_id, user_id, every, at_hour, time_zone) select ${other}, gen_random_uuid(), 'day', 0, 'UTC' from generate_series(1, 450)`
      await tx`
        insert into studio_finding_chats (org_id, id, kind, name, host, address_encrypted, tells, at_hour, time_zone, set_at)
        select ${other}, gen_random_uuid(), 'teams', 'Chat ' || n, 'example.test', '\\x00', '{digest}', 0, 'UTC', now() from generate_series(1, 450) n`
      await tx`
        insert into studio_finding_sends (org_id, id, chat_id, what, dedupe_key, made_at, payload, next_at)
        select ${other}, gen_random_uuid(), gen_random_uuid(), 'digest', 'left-' || n, now(), '{}', '2020-01-01' from generate_series(1, 450) n`
    })
    try {
      const { deps, t } = w.j.m.w
      const told = await tellOfFindings({ ...improveEnv(deps), db: t.db, publicUrl: 'https://studio.example.test', notifier: deps.notifier, logger: { warn: (message, fields) => void console.error(message, fields) }, enabled: (orgId) => orgId !== other })
      expect([told.people > 0, told.chats, told.sent, told.failed]).toEqual([true, 1, 1, 0])
      expect(calls).toHaveLength(1)
    } finally {
      for (const table of ['studio_finding_choices', 'studio_finding_sends', 'studio_finding_chats']) await db().unsafe(`delete from ${table} where org_id = '${other}'`)
    }
  })

  test('nobody takes it: it is tried again for some hours, and once it arrives nothing comes twice', async () => {
    network()
    await add()
    await w.look([w.group('One', [1], refunds, critical)])
    answers = ['away', 503, 429]
    expect(await tell()).toMatchObject({ sent: 0, failed: 1 })
    expect((await mine(w.A.owner)).chats[0]!.problem).toMatchObject({ why: 'not_reached' })
    expect(await tell()).toMatchObject({ sent: 0, failed: 0 })
    for (const wait of [1, 5]) {
      clock().now += wait * MINUTE
      expect(await tell()).toMatchObject({ sent: 0, failed: 1 })
    }
    expect((await mine(w.A.owner)).chats[0]!.problem).toMatchObject({ why: 'failed' })
    clock().now += 30 * MINUTE
    expect(await tell()).toMatchObject({ sent: 1, failed: 0 })
    expect((await mine(w.A.owner)).chats[0]!.problem).toBeNull()
    const ids = await db()`select tries, payload, sent_at is not null as sent from studio_finding_sends`
    expect(ids).toEqual([{ tries: 4, payload: null, sent: true }])
  })

  test('an address into a private network, one that leads elsewhere and one that is gone are named, and are not tried again', async () => {
    for (const [address, answer, why] of [['10.0.0.7', 200, 'not_allowed'], ['169.254.169.254', 200, 'not_allowed'], ['93.184.216.34', 'elsewhere', 'moved'], ['93.184.216.34', 410, 'gone']] as const) {
      await db()`delete from studio_finding_chats`
      network(address)
      answers = [answer]
      const { chat } = await add({ tells: ['critical'] })
      expect(StudioChatTried.parse(await w.j.ok(w.A.owner, 'POST', `/findings/chats/${chat.id}/test`))).toEqual({ problem: why })
      if (why === 'not_allowed') expect(calls).toEqual([])
      answers = [answer]
      await w.runtime.news()
      await w.look([w.group(`One ${address} ${why}`, [1], refunds, critical)])
      expect(await tell()).toMatchObject({ failed: 1 })
      clock().now += 13 * HOUR_MS
      expect(await tell()).toMatchObject({ sent: 0, failed: 0 })
    }
    await w.j.refused(w.A.owner, 'POST', '/findings/chats', { kind: 'teams', address: 'http://example.test/', name: 'x', tells: ['back'] }, 400, 'validation_failed')
  })

  test('nothing of a project that only some people see, and nothing of another unit', async () => {
    network()
    const unit = async (name: string): Promise<string> => (await w.j.ok(w.A.owner, 'POST', '/units', { name, parentId: null }, 201)).unit.id
    const [finance, sales] = [await unit('Finance of chats'), await unit('Sales of chats')]
    await add({ name: 'No unit' })
    await add({ name: 'Finance', unitId: finance, address: 'https://finance.example.test/' })
    await add({ name: 'Sales', unitId: sales, address: 'https://sales.example.test/' })
    await w.j.ok(w.A.owner, 'PUT', `/projects/${w.project}/unit`, { unitId: finance, was: null })
    await w.look([w.group('One', [1], refunds, critical)])
    await tell()
    expect(calls.map(({ url }) => url)).toEqual(['https://finance.example.test/'])
    await w.j.ok(w.A.owner, 'PUT', `/projects/${w.project}/access`, { access: 'people', was: 'everyone' })
    await w.look([w.group('Two', [1], letters, critical)], {})
    await until(8)
    await tell()
    expect(calls).toHaveLength(1)
  })

  test('who may look after them, a second person in the same moment, and at most twenty', async () => {
    network()
    for (const who of [w.A.viewer, w.A.editor]) await w.j.refused(who, 'POST', '/findings/chats', { kind: 'teams', address: TEAMS, name: 'x', tells: ['back'] }, 403, 'forbidden')
    const { chat } = await add()
    const at = `/findings/chats/${chat.id}`
    const changed = StudioFindingChat.parse(await w.j.ok(w.A.admin, 'PATCH', at, { isOn: false, name: 'Ä 😀 <b>x</b>', version: 1 }))
    expect(changed).toMatchObject({ isOn: false, name: 'Ä 😀 <b>x</b>', version: 2, tells: ['critical', 'back', 'digest'] })
    await w.j.refused(w.A.owner, 'PATCH', at, { name: 'Mine', version: 1 }, 409, 'conflict')
    await w.look([w.group('One', [1], refunds, critical)])
    expect(await tell()).toMatchObject({ sent: 0 })
    for (const wrong of [{ tells: [] }, { tells: ['all'] }, { tells: ['back', 'back'] }, { atHour: 24 }, { timeZone: 'x' }, { address: 'no address' }, { name: '' }, { name: 'x'.repeat(81) }, { unitId: crypto.randomUUID() }, { more: 1 }]) {
      await w.j.refused(w.A.owner, 'PATCH', at, { version: 2, ...wrong }, 400, 'validation_failed')
    }
    for (const who of [w.A.viewer, w.A.editor]) for (const [method, rest] of [['PATCH', at], ['DELETE', at], ['POST', `${at}/test`]] as const) await w.j.refused(who, method, rest, method === 'PATCH' ? { version: 2 } : undefined, 403, 'forbidden')
    await Promise.all(Array.from({ length: 19 }, (_, nth) => add({ name: `Chat ${nth}` })))
    await w.j.refused(w.A.owner, 'POST', '/findings/chats', { kind: 'teams', address: TEAMS, name: 'x', tells: ['back'] }, 409, 'conflict')
    await w.j.ok(w.A.owner, 'DELETE', at, undefined, 204)
    await w.j.refused(w.A.owner, 'DELETE', at, undefined, 404, 'not_found')
  }, 30_000)
})

test('nobody hears twice of a person who left, and nothing at all with the switch off', async () => {
  const gone = await w.j.m.w.signIn(uniqueEmail('gone-told'))
  await addMember(w.j.m.w, w.org, gone, 'viewer')
  await choose(gone, () => ({ ofAll: true }))
  await db()`delete from memberships where org_id = ${w.org} and user_id = ${gone.userId}`
  await w.look([w.group('One', [1], refunds, critical)])
  await until(8)
  await tell()
  expect((await notices()).filter(({ who }) => who === gone.userId)).toEqual([])
  const { deps, t } = w.j.m.w
  await w.look([w.group('Two', [1], refunds)])
  await until(8)
  expect(await tellOfFindings({ ...improveEnv(deps), db: t.db, publicUrl: 'https://studio.example.test', notifier: deps.notifier, logger: { warn: () => undefined }, enabled: () => false })).toEqual({ people: 0, chats: 0, sent: 0, failed: 0 })
  expect(STUDIO_FINDING_LIMITS.page).toBeGreaterThan(0)
})

test('with the switch off nobody hears at once either: what was found is kept, and the next one after it is on again is told', async () => {
  const { flags } = w.j.m.w.deps
  const isEnabled = flags.isEnabled.bind(flags)
  const before = (await notices()).length
  try {
    StudioWrongLook.parse(await w.j.ok(w.A.editor, 'POST', `/projects/${w.project}/improve/looks`, { runtimeId: w.runtime.id, area: REAL_AREA.id, days: 14, usd: '1.50' }, 201))
    const order = await w.order<Groups>('groups')
    flags.isEnabled = ((key, subject) => key !== 'studio.gaps.qua' && isEnabled(key, subject)) satisfies FlagService['isEnabled']
    await w.found(order, [w.group('While it is off', [1], refunds, critical)])
  } finally {
    flags.isEnabled = isEnabled
  }
  expect((await notices()).length).toBe(before)
  expect((await w.finding('While it is off')).finding.severity).toBe('critical')
  await w.look([w.group('On again', [1], refunds, critical)])
  expect((await notices()).length).toBeGreaterThan(before)
})

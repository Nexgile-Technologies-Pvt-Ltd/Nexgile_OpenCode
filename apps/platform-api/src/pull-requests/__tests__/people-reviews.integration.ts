/** PRQ-5: what a person writes about a pull request in Nexgile: their drafts, who may do what, their own pull requests, and everything that can go wrong on the way to the host. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { PULL_REQUEST_REVIEW_LIMITS as L } from '@nexgile/platform-client'
import { callWith, mintToken } from '../../../test/helpers/api-tokens.ts'
import { firstTimes, whileDbAway } from '../../../test/helpers/db-away.ts'
import { talkingHost, type TalkingHost } from '../../../test/helpers/talking.ts'
import type { Person } from '../../../test/helpers/two-orgs.ts'
import { findingMark } from '../../review/host.ts'
import type { ExportPartContext } from '../../privacy/index.ts'
import { personalPart } from '../privacy.ts'
import { HostAway } from '../talk/host.ts'
import { peopleReviewsWorld, type PeopleReviewsWorld } from './people-reviews-world.ts'

let x: PeopleReviewsWorld
let host: TalkingHost
let there: Awaited<ReturnType<PeopleReviewsWorld['at']>>
const lines = (n: number, over: Record<number, string> = {}) => `${Array.from({ length: n }, (_, i) => over[i + 1] ?? `line ${i + 1}`).join('\n')}\n`
const CHANGED = { 'src/orders.ts': lines(12, { 3: 'new 3', 4: 'new 4' }), 'src/state.ts': 'one\ntwo\nthree\n' }
beforeAll(async () => {
  x = await peopleReviewsWorld()
  host = await talkingHost('GitHub')
  host.git.write('main', { 'src/orders.ts': lines(12) })
  there = await x.at(host)
}, 120_000)
afterAll(async () => {
  await x?.close()
  await host?.stop()
}, 60_000)
beforeEach(() => {
  Object.assign(x.state, { around: undefined, identity: 'person', refused: [] })
  // the made-up hosts have the clock of the machine
  x.w.clock.now = Date.now()
})
const opened = async (who?: Person) => {
  const number = await host.open({ branch: `review-${Bun.randomUUIDv7().slice(-8)}`, title: 'Orders have a state', files: CHANGED })
  return { number, vera: x.on(there.id, number, who) }
}
const reason = (res: { body: any }) => res.body.error?.details?.reason
const AT = (head: string) => ({ head, place: { path: 'src/orders.ts', side: 'new', from: 3, to: 3 }, lines: ['new 3'], before: 'line 2', after: 'new 4' })

describe('drafts', () => {
  test('they stay, one version after the other; a second tab is told instead of overwriting, and nobody else sees them', async () => {
    const { number, vera } = await opened()
    expect(await vera.review()).toMatchObject({ version: 0, body: '', drafts: [], sending: null, may: { comment: true, approve: true, merge: true, repair: true, ask: true }, repairs: [] })
    const id = await vera.comment('src/orders.ts', 'new', 3, 3, 'Why?')
    // the same request once more, whose answer was lost
    const body = { body: 'Why?', version: 0, at: AT(vera.head()) }
    expect((await vera.call('PUT', `/review/drafts/${id}`, body)).body).toEqual({ version: 1 })
    expect((await vera.call('PUT', `/review/drafts/${id}`, { body: 'Why not?', version: 1 })).body).toEqual({ version: 2 })
    const second = await vera.call('PUT', `/review/drafts/${id}`, { body: 'From the other tab', version: 1 })
    expect([second.status, reason(second)]).toEqual([409, 'changed'])
    expect((await vera.call('PUT', '/review', { body: 'The text', version: 0 })).body).toEqual({ version: 1 })
    expect(reason(await vera.call('PUT', '/review', { body: 'From the other tab', version: 0 }))).toBe('changed')
    const shown = await vera.review()
    expect([shown.body, shown.drafts]).toMatchObject(['The text', [{ id, version: 2, body: 'Why not?', place: { path: 'src/orders.ts', side: 'new', from: 3, to: 3 }, isLost: false, replyTo: null, words: null, repair: null }]])

    const mia = x.on(there.id, number, x.P.admin)
    expect(await mia.review()).toMatchObject({ body: '', drafts: [] })
    expect((await mia.call('PUT', `/review/drafts/${id}`, { body: 'Mine now', version: 2 })).status).toBe(404)
    expect((await mia.call('PUT', `/review/drafts/${id}`, body)).status).toBe(404)
    expect((await mia.call('DELETE', `/review/drafts/${id}`)).status).toBe(404)
    expect((await vera.call('DELETE', `/review/drafts/${id}`)).status).toBe(204)
    expect((await vera.call('DELETE', `/review/drafts/${id}`)).status).toBe(404)
  })

  test('two tabs at the same moment: one wins, the other is told', async () => {
    const { vera } = await opened()
    const id = await vera.comment('src/orders.ts', 'new', 3, 3, 'One')
    const both = await Promise.all(['A', 'B'].map((body) => vera.call('PUT', `/review/drafts/${id}`, { body, version: 1 })))
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    const texts = await Promise.all(['A', 'B'].map((body) => vera.call('PUT', '/review', { body, version: 0 })))
    expect(texts.map((r) => r.status).sort()).toEqual([200, 409])
  })

  test('what is wrong is said with its field', async () => {
    const { vera } = await opened()
    const at = AT(vera.head())
    const put = (body: unknown, id = Bun.randomUUIDv7()) => vera.call('PUT', `/review/drafts/${id}`, body)
    for (const [body, field] of [
      [{ body: '', version: 0, at }, 'body.body'], [{ body: '  \n', version: 0, at }, 'body.body'], [{ body: 'x'.repeat(L.bodyChars + 1), version: 0, at }, 'body.body'], [{ version: 0, at }, 'body.body'], [{ body: 7, version: 0, at }, 'body.body'],
      [{ body: 'x', version: 0 }, 'body.at'], [{ body: 'x', version: 0, at: { ...at, lines: ['new 3', 'more'] } }, 'body.at'], [{ body: 'x', version: 0, at: { ...at, place: { ...at.place, from: 5, to: 4 } } }, 'body.at'],
      [{ body: 'x', version: 0, at, more: 1 }, 'body'], [{ body: 'x', version: 0, at: { ...at, place: { ...at.place, from: 400, to: 400 } } }, 'body.at.place'], [{ body: 'x', version: 0, at: { ...at, place: { ...at.place, path: 'src/other.ts' } } }, 'body.at.place'],
      [{ body: 'x', version: 0, at: { head: vera.head(), replyTo: '123456' } }, 'body.at.replyTo'],
    ] as const) {
      const res = await put(body)
      expect([res.status, res.body.error.code, JSON.stringify(res.body.error.details).includes(field)]).toEqual([400, 'validation_failed', true])
    }
    expect((await put({ body: 'x', version: 3 })).status).toBe(404)
    expect((await vera.review()).drafts).toEqual([])
  })

  test('a comment that somebody was writing when a commit came: its lines are found in the new one', async () => {
    const { number, vera } = await opened()
    const before = vera.head()
    await host.driver.push(number, { 'src/orders.ts': `first\n${lines(12, { 3: 'new 3', 4: 'new 4' })}` }, 'One more')
    const id = Bun.randomUUIDv7()
    expect((await vera.call('PUT', `/review/drafts/${id}`, { body: 'Why?', version: 0, at: AT(before) })).status).toBe(200)
    expect((await vera.review()).drafts).toMatchObject([{ id, place: { from: 4, to: 4 }, marked: { from: 3, head: before }, isLost: false }])
  })

  test('at most two hundred', async () => {
    const { vera } = await opened()
    await vera.comment('src/orders.ts', 'new', 3, 3, 'First')
    await x.w.t.admin`
      insert into pull_request_drafts (id, org_id, pull_request_id, user_id, path, side, line_from, line_to, print, head_sha, body, created_at, updated_at)
      select gen_random_uuid(), org_id, pull_request_id, user_id, path, side, line_from, line_to, print, head_sha, 'Again ' || n, created_at, updated_at from pull_request_drafts, generate_series(2, ${L.drafts}) n where body = 'First' and head_sha = ${vera.head()}`
    expect((await vera.review()).drafts).toHaveLength(L.drafts)
    const res = await vera.call('PUT', `/review/drafts/${Bun.randomUUIDv7()}`, { body: 'One more', version: 0, at: AT(vera.head()) })
    expect([res.status, reason(res)]).toEqual([409, 'too_many'])
  })
})

describe('who may do what', () => {
  const WAY = { way: 'merge' }
  const writes = (head: string, id = Bun.randomUUIDv7()) => [
    ['PUT', '/review', { body: 'x', version: 0 }], ['PUT', `/review/drafts/${id}`, { body: 'x', version: 0, at: AT(head) }], ['DELETE', `/review/drafts/${id}`, undefined],
    ['POST', '/review/send', { head, decision: 'comment', asMe: false, version: 0, drafts: [] }], ['POST', '/merge', { head, ...WAY }], ['POST', '/repairs', { head, about: { kind: 'draft', draftId: id } }],
  ] as const

  test('a Viewer reads what was said and writes nothing', async () => {
    const { number, vera } = await opened(x.P.viewer)
    expect(await vera.review()).toMatchObject({ may: { comment: false, approve: false, merge: false, repair: false, ask: true } })
    expect((await vera.talk()).ways).toEqual([])
    for (const [method, rest, body] of writes(vera.head())) expect([rest, (await vera.call(method, rest, body)).status]).toEqual([rest, 403])
    expect(host.standing(number)).toEqual([])
  })

  test('nobody of another organisation, no token and nobody without a sign-in; a token with the right scope reads the conversations', async () => {
    const { number, vera } = await opened()
    const head = vera.head()
    const at = (rest: string) => `/api/v1/orgs/${x.A}/repositories/${there.id}/pull-requests/${number}${rest}`
    const all = [['GET', `/talk?head=${head}`, undefined], ['GET', `/review?head=${head}`, undefined], ['GET', '/questions', undefined], ...writes(head)] as const
    const [good, poor] = [await mintToken(x.w, x.A, x.P.editor, ['pull_requests:read']), await mintToken(x.w, x.A, x.P.editor, ['repos:read'])]
    for (const [method, rest, body] of all) {
      const answers = [
        (await x.api.call(x.outsider, method, at(rest), body)).status, (await x.api.call(null, method, at(rest), body)).status,
        (await callWith(x.api, good, method, at(rest), body)).status,
      ]
      expect([rest, ...answers]).toEqual([rest, 404, 401, rest.startsWith('/talk') ? 200 : 401])
    }
    const refused = await callWith(x.api, poor, 'GET', at(`/talk?head=${head}`))
    expect([refused.status, JSON.stringify(refused.body)]).toEqual([403, expect.stringContaining('pull_requests:read')])
  })

  test('whoever loses the right between the button and the host: nothing more is done in their name', async () => {
    const who = await x.member('editor', 'goes')
    const third = await talkingHost('GitLab')
    third.git.write('main', { 'src/orders.ts': lines(12) })
    const account = await x.at(third, [[who, 'vera']])
    const number = await third.open({ branch: 'review-leaves', title: 'Orders have a state', files: CHANGED })
    const goes = x.on(account.id, number, who)
    await goes.comment('src/orders.ts', 'new', 3, 3, 'Too late')
    expect((await goes.press('comment')).status).toBe(202)
    await x.w.t.admin`update memberships set role = 'viewer' where org_id = ${x.A} and user_id = ${who.userId}`
    await x.send()
    expect((await goes.review()).sending).toMatchObject({ state: 'stopped', problem: 'no_right' })
    await x.w.t.admin`update memberships set role = 'editor' where org_id = ${x.A} and user_id = ${who.userId}`
    expect((await goes.press('comment')).status).toBe(202)
    await x.w.t.admin`delete from memberships where org_id = ${x.A} and user_id = ${who.userId}`
    await x.send()
    expect(third.standing(number)).toEqual([])
    await third.stop()
    expect(Number((await x.w.t.admin<Array<{ n: number }>>`select count(*)::int as n from pull_request_drafts where user_id = ${who.userId}`)[0]!.n)).toBe(0)
  })

  test('the repository is closed to them between the button and the host: nothing is sent, and it goes when it is open again', async () => {
    const { number, vera } = await opened()
    await vera.comment('src/orders.ts', 'new', 3, 3, 'Too late')
    expect((await vera.press('comment')).status).toBe(202)
    const only = (isOn: boolean) => x.w.t.admin`insert into org_git_settings (org_id, agent_reads_person_access) values (${x.A}, ${isOn}) on conflict (org_id) do update set agent_reads_person_access = ${isOn}`
    await only(true)
    try {
      await x.send()
      expect(host.standing(number)).toEqual([])
      expect((await vera.call('GET', `/review?head=${vera.head()}`)).status).toBe(404)
    } finally {
      await only(false)
    }
    expect((await vera.review()).sending).toMatchObject({ state: 'stopped', problem: 'no_access', there: 0 })
    expect((await vera.press('comment')).status).toBe(202)
    await x.send()
    expect(host.standing(number).map((c) => c.body)).toEqual(['Too late'])
  })

  test('our bot decides nothing, also when a review says that it shall', async () => {
    const { number, vera } = await opened()
    await vera.comment('src/orders.ts', 'new', 3, 3, 'Fine')
    expect((await vera.press('approve', false)).body.error).toMatchObject({ code: 'validation_failed', details: [{ path: 'body.asMe' }] })
    expect((await vera.press('approve')).status).toBe(202)
    // no route writes this
    await x.w.t.admin`update pull_request_own_reviews set as_person = false where org_id = ${x.A} and state = 'waiting' and user_id = ${x.P.editor.userId}`
    await x.send()
    expect([host.standing(number), host.verdict(number, 'vera'), (await vera.review()).sending]).toMatchObject([[], null, { state: 'stopped', problem: 'account' }])
  })

  test('with the switch off the routes are not there, and what waits is not sent', async () => {
    const { number, vera } = await opened()
    await vera.comment('src/orders.ts', 'new', 3, 3, 'Waits')
    expect((await vera.press('comment')).status).toBe(202)
    await x.flag(false)
    for (const [method, rest, body] of [['GET', `/review?head=${vera.head()}`, undefined], ...writes(vera.head())] as const) expect((await vera.call(method, rest, body)).body.error.code).toBe('feature_disabled')
    await x.send()
    await x.flag(true)
    expect([host.standing(number), (await vera.review()).sending!.problem]).toEqual([[], 'no_right'])
  })
})

describe('their own pull request', () => {
  const allow = (who: Person, approveOwn: boolean) => x.w.call(who, 'PUT', `/api/v1/orgs/${x.A}/git/settings`, { approveOwn })
  test('nobody approves what they or an agent of theirs opened, unless the organisation lets them', async () => {
    const { number, vera } = await opened()
    const olaf = x.on(there.id, number, x.P.owner)
    expect((await olaf.review()).me).toMatchObject({ own: 'author', mayApproveOwn: false })
    const refused = await olaf.press('approve')
    expect([refused.status, refused.body.error.details]).toEqual([409, { reason: 'own', because: 'author' }])
    // a comment on it is no decision
    await olaf.say('Please look.')
    expect((await olaf.press('comment')).status).toBe(202)
    await x.send()

    // what an agent opened for somebody is theirs too, and their colleague may approve it
    const [workspaceId, threadId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    await x.w.t.admin`insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, provider) values (${workspaceId}, ${x.A}, 'Pulls', ${x.P.editor.userId}, 'interactive', 'stopped', 'stopped', 'fake')`
    await x.w.t.admin`
      insert into cowork_threads (id, org_id, workspace_id, repository_id, acts_for, door, door_key, title, workspace_choice, budget_usd, state, pr_url, pr_number, created_at)
      values (${threadId}, ${x.A}, ${workspaceId}, ${there.id}, ${x.P.editor.userId}, 'app', ${threadId}, 'Do it', 'named', 5, 'working', 'https://github.com/x', ${number}, '2020-01-01')`
    expect((await vera.review()).me).toMatchObject({ own: 'agent', mayApproveOwn: false })
    expect((await vera.press('approve')).body.error.details).toEqual({ reason: 'own', because: 'agent' })
    // also what a chat in their workspace wrote and our program opened (`chats.ts`)
    await x.w.t.admin`delete from cowork_threads where id = ${threadId}`
    expect((await vera.review()).me).toMatchObject({ own: null })
    const byChat = (isPrograms: boolean) => x.w.t.admin`update pull_requests set agent_workspace_id = ${workspaceId}, by_program = ${isPrograms} where org_id = ${x.A} and repository_id = ${there.id} and number = ${number}`
    await byChat(true)
    expect((await vera.review()).me).toMatchObject({ own: 'agent', mayApproveOwn: false })
    expect((await vera.press('approve')).body.error.details).toEqual({ reason: 'own', because: 'agent' })
    // one in the name of a person who works in the workspace of somebody else is that person's, and the other may approve it
    await byChat(false)
    expect((await vera.review()).me).toMatchObject({ own: null })
    expect((await olaf.review()).me).toMatchObject({ own: 'author', mayApproveOwn: false })

    expect((await allow(x.P.editor, true)).status).toBe(403)
    expect((await allow(x.P.owner, true)).body.approveOwn).toBe(true)
    expect((await allow(x.P.owner, true)).status).toBe(200)
    expect((await x.audited(x.A, 'git.settings_changed')).map(([, d]) => d.approve_own).filter((v) => v !== undefined)).toEqual([true])
    expect((await olaf.review()).me).toMatchObject({ own: 'author', mayApproveOwn: true })
    // the host has its own rule, and says so in its words
    expect((await olaf.press('approve')).status).toBe(202)
    // a host that says no is not asked again: the person hears it at once
    expect(await x.send()).toBe(1)
    expect((await olaf.review()).sending).toMatchObject({ state: 'stopped', problem: 'refused', part: 'decision', words: expect.stringMatching(/own pull request/i) })

    // the rule changes between the button and the host
    expect((await olaf.press('approve')).status).toBe(202)
    expect((await allow(x.P.owner, false)).body.approveOwn).toBe(false)
    expect(await x.send()).toBe(1)
    expect((await olaf.review()).sending).toMatchObject({ state: 'stopped', problem: 'own' })
  })
})

describe('sending', () => {
  test('pressed twice, and in two tabs: it goes once', async () => {
    const { number, vera } = await opened()
    await vera.comment('src/orders.ts', 'new', 3, 3, 'Once')
    const both = await Promise.all([vera.press('comment'), vera.press('comment')])
    expect(both.map((r) => [r.status, reason(r) ?? null]).sort()).toEqual([[202, null], [409, 'being_sent']])
    await x.send()
    expect(host.standing(number).map((c) => c.body)).toEqual(['Once'])
  })

  test('what the page did not show is not sent, and nothing is sent empty', async () => {
    const { vera } = await opened()
    // the page of an older commit hears it before anything is written on it
    const old = await vera.call('GET', `/review?head=${'e'.repeat(40)}`)
    expect([old.status, old.body.error.details]).toEqual([409, { reason: 'head_moved', head: vera.head() }])
    const empty = await vera.press('comment')
    expect([empty.status, reason(empty)]).toEqual([409, 'nothing_to_send'])
    expect(reason(await vera.press('ask_for_changes'))).toBe('nothing_to_send')
    const id = await vera.comment('src/orders.ts', 'new', 3, 3, 'One')
    const body = { head: vera.head(), decision: 'comment', asMe: true, version: 0 }
    for (const drafts of [[], [{ id, version: 2 }], [{ id: Bun.randomUUIDv7(), version: 1 }], [{ id, version: 1 }, { id: Bun.randomUUIDv7(), version: 1 }]]) expect(reason(await vera.call('POST', '/review/send', { ...body, drafts }))).toBe('changed')
    expect(reason(await vera.call('POST', '/review/send', { ...body, version: 5, drafts: [{ id, version: 1 }] }))).toBe('changed')
    expect((await vera.call('POST', '/review/send', { ...body, head: 'e'.repeat(40), drafts: [{ id, version: 1 }] })).body.error.details).toEqual({ reason: 'head_moved', head: vera.head() })
  })

  test('the database is away in the middle: what stands at the host is noted, and nothing goes twice', async () => {
    const { number, vera } = await opened()
    await vera.comment('src/orders.ts', 'new', 3, 3, 'One')
    await vera.say('And a text')
    expect((await vera.press('approve')).status).toBe(202)
    const refused = await whileDbAway(x.w.t.db, firstTimes(2, 'pull_requests.review_tries', 'pull_requests.review_stands', 'pull_requests.review_end', 'pull_requests.review_parts'), async () => void (await x.send()))
    expect(new Set(refused).size).toBe(4)
    expect((await vera.review()).sending).toMatchObject({ state: 'sent', there: 1 })
    expect([host.standing(number).length, host.messages(number), host.verdict(number, 'vera')]).toEqual([1, 1, 'approved'])
  }, 60_000)

  test('a program that stops in the middle: another one goes on where it was, and whoever looks at the page wakes it', async () => {
    const { number, vera } = await opened()
    await vera.comment('src/orders.ts', 'new', 3, 3, 'One')
    expect((await vera.press('approve')).status).toBe(202)
    // the review is at the host, and the program is gone before it could write that down
    const gone = new Error('gone')
    const refused = await whileDbAway(x.w.t.db, (name) => (['pull_requests.review_stands', 'pull_requests.review_stop'].includes(name) ? gone : false), async () => void (await x.work('pull_requests.send_review').catch(() => {})))
    expect(refused.length).toBeGreaterThan(0)
    expect(host.verdict(number, 'vera')).toBe('approved')
    expect((await vera.review()).sending!.state).toBe('sending')
    expect(await x.work('pull_requests.send_review')).toBe(0)
    x.w.clock.now += 4 * 60_000
    // the other copy of the service
    x.makeApp()
    expect((await vera.review()).sending!.state).toBe('sending')
    expect(await x.send()).toBe(1)
    expect((await vera.review()).sending).toMatchObject({ state: 'sent', there: 1 })
    expect([host.standing(number).length, host.messages(number)]).toEqual([1, 1])
  }, 60_000)

  test('two approvals are needed: the merge is refused in the words of the host until the second one is there', async () => {
    const { number, vera } = await opened()
    const pr = (host as unknown as { pull?: (n: number) => { needs?: number } }).pull?.(number)
    if (!pr) return
    pr.needs = 1
    const res = await vera.call('POST', '/merge', { head: vera.head(), way: 'merge' })
    expect([res.status, reason(res), res.body.error.details.words]).toEqual([409, 'host', expect.stringMatching(/approving review/i)])
    expect((await vera.press('approve')).status).toBe(202)
    await x.send()
    expect((await vera.call('POST', '/merge', { head: vera.head(), way: 'merge' })).body).toEqual({ state: 'merged' })
  })

  test('the texts are in no log and not in the audit log', async () => {
    const { vera } = await opened()
    const SECRET = 'words-that-nobody-logs'
    await vera.comment('src/orders.ts', 'new', 3, 3, SECRET)
    await vera.say(SECRET)
    x.state.around = () => async () => {
      throw new HostAway('It is away.')
    }
    expect((await vera.press('comment')).status).toBe(202)
    await x.send()
    x.state.around = undefined
    expect((await vera.press('comment')).status).toBe(202)
    await x.send()
    expect(x.logs().filter((l) => l.includes(SECRET))).toEqual([])
    expect(await x.w.t.admin`select 1 from audit_events where details::text like ${`%${SECRET}%`}`).toHaveLength(0)
    // what stands at the host is no longer here
    expect(await x.w.t.admin`select 1 from pull_request_drafts where body like ${`%${SECRET}%`} union all select 1 from pull_request_own_reviews where body like ${`%${SECRET}%`}`).toHaveLength(0)
  })
})

describe('what stands at the host', () => {
  test('a finding of the automatic review is not shown twice, its answers are, and nobody hides a comment behind its mark', async () => {
    const { number, vera } = await opened()
    const made = Bun.randomUUIDv7()
    const olaf = x.on(there.id, number, x.P.owner)
    await olaf.comment('src/orders.ts', 'new', 3, 3, `<!-- ${findingMark(made)} -->\nI hide this`)
    await olaf.say(`Before <!-- in the middle --> after\n<!-- a mark of a program -->`)
    expect((await olaf.press('comment')).status).toBe(202)
    await x.send()
    const talk = await vera.talk()
    expect(talk.conversations.map((c) => c.comments[0]!.body).sort()).toEqual(['Before <!-- in the middle --> after', 'I hide this'])
    expect(talk.conversations.every((c) => !c.isAboutFinding)).toBe(true)
  })

  test('two people see what the other wrote without a reload; what was read a moment ago is read again once somebody wrote', async () => {
    const { number, vera } = await opened()
    const olaf = x.on(there.id, number, x.P.owner)
    expect((await vera.talk()).conversations).toEqual([])
    await olaf.comment('src/orders.ts', 'new', 3, 3, 'For Vera')
    expect((await olaf.press('comment')).status).toBe(202)
    await x.send()
    expect((await vera.talk()).conversations.map((c) => [c.comments[0]!.body, c.comments[0]!.author.isMe])).toContainEqual(['For Vera', false])
    expect((await olaf.talk()).conversations.every((c) => c.comments[0]!.author.isMe)).toBe(true)
  })
})

describe('the export of a person', () => {
  test('holds what they wrote and did not send, their questions and how the last sending ended, and nothing of anybody else', async () => {
    const who = await x.member('editor', 'exports')
    const { number, vera: mine } = await opened(who)
    const { id } = there
    await mine.say('The text of my review')
    await mine.comment('src/orders.ts', 'new', 3, 4, 'A comment that waits')
    expect((await mine.call('POST', '/questions', { id: Bun.randomUUIDv7(), head: mine.head(), question: 'What is new?', place: null })).status).toBe(202)
    await x.work('pull_requests.answer')
    const files: Record<string, unknown[]> = {}
    const counts: Record<string, number> = {}
    const run = (userId: string) => personalPart({ db: x.w.t.db, userId, archive: { addRedactedJson: (name: string, rows: unknown[]) => void (files[name] = rows) }, count: (name: string, n: number) => void (counts[name] = n) } as unknown as ExportPartContext)
    await run(who.userId)
    expect(files['pull-request-reviews.json']).toMatchObject([{ orgId: x.A, repositoryId: id, number, text: 'The text of my review', state: 'writing', notSent: [{ text: 'A comment that waits', path: 'src/orders.ts', side: 'new', fromLine: 3, toLine: 4 }] }])
    expect(files['pull-request-questions.json']).toMatchObject([{ number, question: 'What is new?', answer: { text: 'Yes.' } }])
    expect(counts).toMatchObject({ pullRequestReviews: 1, pullRequestQuestions: 1, pullRequestRepairsAsked: 0 })
    expect(JSON.stringify(files)).not.toContain('"cursor"')
    await run(x.P.viewer.userId)
    expect(JSON.stringify(files)).not.toContain('my review')
  })
})

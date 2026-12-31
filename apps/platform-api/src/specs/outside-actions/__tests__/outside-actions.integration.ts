/**
 * NXT-1 (#2281) on PostgreSQL, through the API, a scripted agent and the made-up systems of `test/fakes`: one list of what to do in all
 * connected systems, with a yes before anything is written (docs/specs/outside-actions.md).
 *
 * - From a meeting, a run, a decision and a question to a list; what is asked for twice, and what somebody left out.
 * - A yes to exactly what was shown; the words that arrive; the account it is done with; the result and its link; taking back.
 * - Another one there than in the entry, gone there, no account, no right there, refused there.
 * - An answer that nobody heard: looked for, never done again.
 * - Who may: roles, another organisation, restricted files; the switch, the kinds that an organisation allows.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL. The 500 made-up courses are in `outside-courses.integration.ts`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readByOnly } from '../../../../test/helpers/knowledge-file.ts'
import {
  A, accountsPath, agent, allow, answer, answers, approve, auditOf, call, capture, clearOutside, closeOutside, cloud, connectWiki, daysLater, entriesOf, entryAt, findsAll, give, kindsPath, list, listAt, listed, lists, look, meetingFile, message, nameIn, now, on,
  openOutside, own_, P, PAGE, pageCopy, project, refusal, runJob, secrets, server, shop, tokenIn, w, waiting, wiki, work, yes, type Entry, type Said, type Shop,
} from './outside-world.ts'

setDefaultTimeout(60_000)
beforeAll(() => openOutside('oact'), 180_000)
afterAll(closeOutside)
beforeEach(clearOutside)

/** The list of the made-up meeting, with its five entries by what they do. */
async function meetingList(s: Shop) {
  agent.script = findsAll(s)
  const l = await look({ from: 'meeting', fileId: s.meeting })
  const all = entriesOf(l)
  const of = (kind: Entry['kind']) => all.find((e) => e.kind === kind)!
  return { l, all, create: of('ticket_create'), comment: of('ticket_comment'), change: of('ticket_change'), page: of('page_change'), feedback: of('feedback_answer') }
}
/** A list of one entry, from a question. */
async function oneEntry(make: (prompt: string) => Omit<Said, 'quote'> & { quote?: string }, who = P.editor, ask = 'What do we have to do about the limit of 300 euros?'): Promise<Entry> {
  agent.script = (prompt) => answer([{ quote: 'the limit of 300 euros', ...make(prompt) }])
  const [e] = entriesOf(await look({ from: 'question', ask }, who))
  if (!e) throw new Error('nothing was found')
  return e
}
const ticket = (prompt: string) => ({ do: 'ticket_create' as const, where: nameIn(prompt, 'project', 'SHOP'), type: 'Task', title: 'Raise the limit', text: 'The limit is 300 euros now.' })
/** The text of a ticket as somebody reads it there, with its paragraphs and lines. */
const textOf = (key: string) => (cloud.textOf(key)!.adf as { content: Array<{ content?: Array<{ type: string; text?: string }> }> }).content.map((p) => (p.content ?? []).map((n) => (n.type === 'hardBreak' ? '\n' : n.text)).join('')).join('\n\n')
const written = () => cloud.writes.map((x) => `${x.by}: ${x.what} ${x.key}`)

describe('from a meeting to what stands over there', () => {
  test('five entries; three are approved, one is changed first, one is left out', async () => {
    const s = await shop()
    server.seen.length = 0
    const { l, all, create, comment, change, page, feedback } = await meetingList(s)
    expect(l).toMatchObject({ from: 'meeting', title: 'Weekly meeting.vtt', state: 'ready', problem: null, counts: { entries: 5, waiting: 5 }, rest: [{ words: 'Tell the people in the shop', why: 'They work with the limit.' }] })
    // each says where, with which words, why, where that was said, and what happens else
    expect(create).toMatchObject({
      system: 'Jira', target: { what: 'project', key: 'SHOP', name: 'Web shop', type: 'Task' }, content: { title: 'Monthly report of all refunds above 300 euros' }, why: 'The meeting decided it.', ifNothing: 'Nobody sees the refunds above the limit.',
      source: { from: 'meeting', name: 'Weekly meeting.vtt', second: 141, fileId: s.meeting, quote: 'we want a report of all refunds above 300 euros, every month' }, askedThere: false, account: 'Eddie Editor', state: 'waiting', canGoBack: false,
    })
    expect(comment.target).toMatchObject({ what: 'ticket', key: s.tickets[0], url: `https://fabrikam.atlassian.net/browse/${s.tickets[0]}` })
    expect(change).toMatchObject({ target: { key: s.tickets[1] }, content: { title: null, text: null, status: { name: 'Done' } }, there: { status: { name: 'To Do' } }, canGoBack: true })
    expect(page).toMatchObject({ system: 'Confluence', target: { what: 'page', name: 'Refunds' }, content: { was: 'A refund of up to 200 euros needs no approval.', text: 'A refund of up to 300 euros needs no approval.' } })
    expect(feedback).toMatchObject({ system: 'Feedback', target: { what: 'feedback', key: s.message.key, place: 'Victor Viewer', itemId: s.message.id }, account: null })
    // the agent did nothing there
    expect(written()).toEqual([])
    expect(server.seen.filter((r) => !['GET', 'HEAD'].includes(r.method) && !/search|graphql/.test(r.path))).toEqual([])

    // one is changed, one is left out, three get a yes
    const other = await call(P.editor, 'PUT', entryAt(create), { version: create.version, title: 'Report of refunds above 300 euros', text: 'Every month.\n\nFor Olivia.' })
    expect(other.status).toBe(200)
    expect((await call(P.editor, 'POST', listAt(l.id, '/leave-out'), { entryIds: [comment.id], out: true })).status).toBe(200)
    await approve([await now(create), page, change])
    expect((await list(l.id)).counts).toMatchObject({ waiting: 1, working: 3, leftOut: 1 })
    await work()
    const done = await list(l.id)
    expect(done.counts).toEqual({ entries: 5, waiting: 1, working: 0, done: 3, notDone: 0, leftOut: 1 })
    const made = done.entries.find((e) => e.id === create.id)!
    expect(made).toMatchObject({ state: 'done', reason: null, approvedBy: { name: 'Eddie Editor' }, changedBy: { name: 'Eddie Editor' }, result: { key: 'SHOP-3', url: 'https://fabrikam.atlassian.net/browse/SHOP-3', isAsSeen: true } })
    expect(cloud.see('SHOP-3')).toMatchObject({ title: 'Report of refunds above 300 euros', type: 'Task' })
    expect(textOf('SHOP-3')).toBe('Every month.\n\nFor Olivia.')
    expect(cloud.see(s.tickets[1])).toMatchObject({ status: 'Done' })
    // only the words of the page that changed are other ones
    expect(wiki.see(s.page)).toMatchObject({ body: PAGE.replace('200 euros', '300 euros'), by: 'Eddie Editor', message: 'Changed from Nexgile' })
    // every one with Eddie's own account; the comment was left out
    expect(written()).toEqual([expect.stringMatching(/^Eddie Editor: (?:create SHOP-3|move SHOP-2)$/), expect.stringMatching(/^Eddie Editor: (?:create SHOP-3|move SHOP-2)$/)])
    expect(all).toHaveLength(5)
    // nothing is left to do
    expect(await waiting()).toHaveLength(3)
    await work({ later: true })
    expect(cloud.writes).toHaveLength(2)
    expect((await auditOf('approved')).map((a) => [a.type, a.id, a.details.kind]).sort()).toEqual([['user', P.editor.userId, 'page_change'], ['user', P.editor.userId, 'ticket_change'], ['user', P.editor.userId, 'ticket_create']])
    expect(await auditOf('done')).toHaveLength(3)
  })

  test('a comment and an answer to a message; the person who wrote is told once', async () => {
    const s = await shop()
    const { comment, feedback } = await meetingList(s)
    await approve([comment, feedback])
    await work()
    expect(cloud.see(s.tickets[0]).comments).toEqual(['Decided in the weekly meeting: from Monday a refund of up to 300 euros needs no approval.'])
    expect(await now(comment)).toMatchObject({ state: 'done', result: { isAsSeen: true, url: expect.stringContaining('focusedCommentId=') } })
    expect(await now(feedback)).toMatchObject({ state: 'done', result: { key: s.message.key, url: null, isAsSeen: true } })
    const told = (await w.t.admin`select user_id, type, payload from notifications where type = 'specs.feedback.answered'`) as Array<{ user_id: string; payload: Record<string, unknown> }>
    expect(told).toEqual([expect.objectContaining({ user_id: P.viewer.userId, payload: expect.objectContaining({ itemKey: s.message.key, itemId: s.message.id }) })])
    // the answer stands with the message, for everybody who sees it, and once
    const messageThere = async (who = P.viewer) => (await call(who, 'GET', `/api/v1/orgs/${A}/feedback/${s.message.id}`)).body.item as { replies?: unknown[] }
    const reply = { id: feedback.id, text: feedback.content.text, byName: 'Eddie Editor', at: expect.any(String) }
    expect((await messageThere()).replies).toEqual([reply])
    // also when the list is gone with its meeting: they were told of it
    await w.t.admin`delete from knowledge_files where id = ${s.meeting}`
    expect((await call(P.editor, 'GET', listAt(feedback.listId))).status).toBe(404)
    expect((await messageThere(P.owner)).replies).toEqual([reply])
  })

  test('a comment stays there', async () => {
    const { comment } = await meetingList(await shop())
    await approve(comment)
    await work()
    // nobody can take a comment back from here
    expect(refusal(await call(P.editor, 'POST', entryAt(comment, '/back')))).toEqual([409, 'conflict', 'entry_state'])
  })

  test('a second look adds only what is new, and what was left out stays left out', async () => {
    const s = await shop()
    const { l, comment, create } = await meetingList(s)
    await call(P.editor, 'POST', listAt(l.id, '/leave-out'), { entryIds: [comment.id], out: true })
    await approve(create)
    const again = await look({ from: 'meeting', fileId: s.meeting })
    expect(again.id).toBe(l.id)
    expect(agent.requests.at(-1)!.prompt).toContain('<untrusted_known>')
    expect(again.counts).toMatchObject({ entries: 5, leftOut: 1 })
    expect((await listed()).lists).toHaveLength(1)
    // and it can be brought back
    expect((await call(P.editor, 'POST', listAt(l.id, '/leave-out'), { entryIds: [comment.id], out: false })).body.counts.leftOut).toBe(0)
  })

  test('two looks at once are one', async () => {
    const s = await shop()
    agent.script = findsAll(s)
    const both = await Promise.all([call(P.editor, 'POST', lists(), { from: 'meeting', fileId: s.meeting }), call(P.owner, 'POST', lists(), { from: 'meeting', fileId: s.meeting })])
    expect(both.map((a) => a.status).sort()).toEqual([201, 409])
    await agent.settle()
    expect((await listed()).lists.map((l) => l.counts.entries)).toEqual([5])
  })
})

describe('what a yes counts for', () => {
  test('exactly the version that was shown: when one was changed meanwhile, none is done', async () => {
    const s = await shop()
    const { create, comment } = await meetingList(s)
    expect((await call(P.owner, 'PUT', entryAt(create), { version: 1, title: 'Another one' })).status).toBe(200)
    const a = await yes([create, comment])
    expect(refusal(a)).toEqual([409, 'conflict', 'changed_meanwhile'])
    expect(a.body.error.details.entries).toEqual([create.id])
    // also when somebody makes up the version, or the digest
    expect(refusal(await yes({ ...create, version: 2 }))).toEqual([409, 'conflict', 'changed_meanwhile'])
    expect(refusal(await yes({ ...(await now(create)), digest: 'f'.repeat(64) }))).toEqual([409, 'conflict', 'changed_meanwhile'])
    expect(await waiting()).toEqual([])
    // and the second of two changes is told
    expect(refusal(await call(P.editor, 'PUT', entryAt(create), { version: 1, title: 'Mine' }))).toEqual([409, 'conflict', 'changed_meanwhile'])
    expect((await now(create)).content.title).toBe('Another one')
  })

  test('two people say yes to the same entry at the same moment: it is done once', async () => {
    const s = await shop()
    const { create } = await meetingList(s)
    const both = await Promise.all([yes(create, P.editor), yes(create, P.owner)])
    expect(both.map((a) => a.status).sort()).toEqual([200, 409])
    expect(refusal(both.find((a) => a.status === 409)!)).toEqual([409, 'conflict', 'entry_state'])
    await work()
    expect(cloud.writes.map((x) => x.what)).toEqual(['create'])
  })

  test('for fifteen minutes; then the entry waits again and says so', async () => {
    const s = await shop()
    const { create, comment } = await meetingList(s)
    await approve([create, comment])
    w.clock.now += 16 * 60_000
    // the page says so before any job did
    expect(await now(create)).toMatchObject({ state: 'waiting', reason: 'too_late', approvedBy: null, allowed: expect.arrayContaining(['approve']) })
    await work()
    expect(written()).toEqual([])
    const again = await now(create)
    expect(again).toMatchObject({ state: 'waiting', reason: 'too_late', version: 2 })
    await approve(again)
    await work()
    expect(cloud.writes).toHaveLength(1)
  })

  test('what the program finds in the row must be what was approved', async () => {
    const s = await shop()
    const { create } = await meetingList(s)
    await approve(create)
    await w.t.admin`update outside_actions set content = jsonb_set(content, '{title}', '"Pay a million"') where id = ${create.id}`
    await work()
    expect(cloud.writes).toEqual([])
    expect(await now(create)).toMatchObject({ state: 'waiting', reason: 'too_late' })
  })

  test('a person who left, lost the project, or whose switch went off meanwhile: nothing is written', async () => {
    const s = await shop()
    const { create, comment, page, feedback } = await meetingList(s)
    await approve(create)
    on['specs.outside_actions'] = false
    await work()
    on['specs.outside_actions'] = true
    expect(await now(create)).toMatchObject({ state: 'failed', reason: 'turned_off', allowed: ['change', 'again'] })
    await approve(comment)
    await allow(['ticket_create', 'page_change'])
    await work()
    expect(await now(comment)).toMatchObject({ state: 'failed', reason: 'not_allowed' })
    await approve(page)
    await w.t.admin`update spec_project_members set role = 'viewer' where project_id = ${project} and user_id = ${P.editor.userId}`
    await work()
    await w.t.admin`update spec_project_members set role = 'editor' where project_id = ${project} and user_id = ${P.editor.userId}`
    expect(await now(page)).toMatchObject({ state: 'failed', reason: 'no_right_here' })
    expect([written(), wiki.see(s.page).body]).toEqual([[], PAGE])
    // somebody left the organisation between their yes and the moment when it is done
    await allow(['ticket_create', 'page_change', 'feedback_answer'])
    expect((await yes(feedback, P.admin)).status).toBe(200)
    const [membership] = await w.t.admin`delete from memberships where org_id = ${A} and user_id = ${P.admin.userId} returning *`
    await work()
    await w.t.admin`insert into memberships ${w.t.admin(membership)}`
    expect(await now(feedback)).toMatchObject({ state: 'failed', reason: 'person_gone' })
    expect(await w.t.admin`select id from feedback_replies where id = ${feedback.id}`).toHaveLength(0)
    // it is asked for again, and needs a new yes
    const a = await call(P.editor, 'POST', entryAt(page, '/again'))
    expect(a.body).toMatchObject({ state: 'waiting', reason: null, version: 2 })
    expect(refusal(await yes(page))).toEqual([409, 'conflict', 'changed_meanwhile'])
  })
})

describe('what stands there is another one', () => {
  test('a ticket that was changed since: nothing is written, and the entry shows what it says now', async () => {
    const s = await shop()
    const { change } = await meetingList(s)
    cloud.change(s.tickets[1], { status: 'In Progress' })
    await approve(change)
    await work()
    expect(cloud.writes).toEqual([])
    const e = await now(change)
    expect(e).toMatchObject({ state: 'waiting', reason: 'changed_there', there: { status: { name: 'In Progress' } }, content: { status: { name: 'Done' } } })
    await approve(e)
    await work()
    expect(cloud.see(s.tickets[1]).status).toBe('Done')
    // and back to what was there right before
    expect((await call(P.editor, 'POST', entryAt(change, '/back'))).status).toBe(200)
    await work()
    expect(cloud.see(s.tickets[1]).status).toBe('In Progress')
    expect(await now(change)).toMatchObject({ state: 'back', backBy: { name: 'Eddie Editor' } })
    expect((await auditOf('taken_back')).filter((x) => x.target === change.id)).toHaveLength(1)
  })

  test('a ticket, a page and a message that are gone', async () => {
    const s = await shop()
    const { comment, page, feedback } = await meetingList(s)
    cloud.remove(s.tickets[0])
    wiki.remove(s.page)
    await w.t.admin`delete from feedback_items where id = ${s.message.id}`
    const before = (await auditOf('not_done')).length
    await approve([comment, page, feedback])
    await work()
    for (const e of [comment, page, feedback]) expect(await now(e)).toMatchObject({ state: 'failed', reason: 'gone_there' })
    expect(await auditOf('not_done')).toHaveLength(before + 3)
  })

  test('a sentence of the page that is another one now', async () => {
    const s = await shop()
    const { page } = await meetingList(s)
    wiki.change(s.page, { body: PAGE.replace('200 euros needs', '250 euros needs') })
    await approve(page)
    await work()
    expect(await now(page)).toMatchObject({ state: 'failed', reason: 'passage_gone' })
    expect(wiki.see(s.page).body).toContain('250 euros')
    // another part of the page may change: the sentence is still there
    wiki.change(s.page, { body: PAGE.replace('two', 'three') })
    await call(P.editor, 'POST', entryAt(page, '/again'))
    await approve(await now(page))
    await work()
    expect(wiki.see(s.page).body).toBe(PAGE.replace('two', 'three').replace('200 euros', '300 euros'))
    // taking back changes only this sentence again
    wiki.change(s.page, { body: wiki.see(s.page).body.replace('three', 'four') })
    await call(P.editor, 'POST', entryAt(page, '/back'))
    await work()
    expect(wiki.see(s.page).body).toBe(PAGE.replace('two', 'four'))
  })

  test('somebody changed it after us: taking back leaves it, and says so', async () => {
    const s = await shop()
    const { change, page } = await meetingList(s)
    await approve([change, page])
    await work()
    cloud.change(s.tickets[1], { status: 'In Progress' })
    wiki.change(s.page, { body: PAGE.replace('200 euros', '900 euros') })
    for (const e of [change, page]) expect((await call(P.editor, 'POST', entryAt(e, '/back'))).status).toBe(200)
    await work()
    for (const e of [change, page]) expect(await now(e)).toMatchObject({ state: 'done', reason: 'changed_since' })
    expect(cloud.see(s.tickets[1]).status).toBe('In Progress')
    expect(wiki.see(s.page).body).toContain('900 euros')
  })

  test('the clock of the program that heard the press is ahead of the one that does it: it is put back all the same, once', async () => {
    const { change } = await meetingList(await shop())
    await approve(change)
    await work()
    const before = w.clock.now
    w.clock.now = before + 8_000
    expect((await call(P.editor, 'POST', entryAt(change, '/back'))).status).toBe(200)
    w.clock.now = before
    await work({ later: true })
    w.clock.now = before + 60_000
    await work({ later: true })
    expect(await now(change)).toMatchObject({ state: 'back', reason: null })
    expect(cloud.writes.map((x) => x.what)).toEqual(['move', 'move'])
  })

  test('the title and the text of a ticket; one whose text has forms keeps it', async () => {
    const s = await shop()
    const e = await oneEntry((prompt) => {
      expect(prompt).toContain(`key="${s.tickets[0]}"`)
      return { do: 'ticket_change', where: nameIn(prompt, 'ticket', s.tickets[0]), title: 'Refunds up to 300 euros', text: 'A refund of up to 300 euros needs no approval.\n\n* a star\n# a <b>bold</b> *word*' }
    }, P.editor, `What does ${s.tickets[0]} have to say with the limit of 300 euros?`)
    expect(e).toMatchObject({ content: { title: 'Refunds up to 300 euros' }, there: { title: 'Refunds without approval', text: 'A refund of up to 200 euros needs no approval.' } })
    await approve(e)
    await work()
    expect(await now(e)).toMatchObject({ state: 'done', result: { isAsSeen: true } })
    // the signs of a form are signs
    expect(cloud.see(s.tickets[0])).toMatchObject({ title: 'Refunds up to 300 euros' })
    expect(textOf(s.tickets[0])).toBe('A refund of up to 300 euros needs no approval.\n\n* a star\n# a <b>bold</b> *word*')
    await call(P.editor, 'POST', entryAt(e, '/back'))
    await work()
    expect(cloud.see(s.tickets[0])).toMatchObject({ title: 'Refunds without approval', text: 'A refund of up to 200 euros needs no approval.' })
  })
})

describe('the account over there', () => {
  test('nobody without one says yes; a token that only reads is told what it lacks', async () => {
    const s = await shop()
    const { create, feedback } = await meetingList(s)
    await call(P.editor, 'DELETE', accountsPath(s.connectionId))
    expect(await now(create)).toMatchObject({ hindrance: 'no_account', account: null, allowed: ['change', 'leave_out'] })
    const a = await yes(create)
    expect(refusal(a)).toEqual([409, 'conflict', 'hindered'])
    expect(a.body.error.details).toMatchObject({ hindrance: 'no_account', entries: [create.id] })
    // an answer in Feedback needs none
    expect((await now(feedback)).hindrance).toBeNull()
    await own_('cloud', s.connectionId, 'editor', { reads: true })
    await approve(await now(create))
    await work()
    expect(await now(create)).toMatchObject({ state: 'failed', reason: expect.stringMatching(/no_right_there|refused_there/) })
    expect(cloud.writes).toEqual([])
  })

  test('the person who says yes: Olivia’s yes is done with her account, also when Eddie looked', async () => {
    const s = await shop()
    const { create, comment } = await meetingList(s)
    await approve(create, P.owner)
    await approve(comment, P.editor)
    await work()
    expect(written().sort()).toEqual(['Eddie Editor: comment SHOP-1', 'Olivia Owner: create SHOP-3'])
    expect(await now(create)).toMatchObject({ account: 'Olivia Owner', approvedBy: { name: 'Olivia Owner' } })
  })

  test('a token is asked whose it is, kept encrypted, shown to nobody, and refused when it is somebody else’s', async () => {
    const s = await shop()
    const [connection] = [s.connectionId]
    const mine = (await call(P.editor, 'GET', accountsPath())).body.accounts as Array<Record<string, unknown>>
    expect(mine.map((a) => [a.kind, a.state, a.account]).sort()).toEqual([['confluence_cloud', 'valid', 'Eddie Editor'], ['jira_cloud', 'valid', 'Eddie Editor']])
    expect((await call(P.admin, 'GET', accountsPath())).body.accounts.map((a: { state: string }) => a.state)).toEqual(['needed', 'needed'])
    expect(refusal(await give(connection, `nobody-${crypto.randomUUID()}`, 'admin', { email: 'adam@fabrikam.test' }))).toEqual([400, 'validation_failed', 'credential'])
    // Olivia's token in Adam's hands
    const hers = tokenIn('cloud', 'owner')
    expect(refusal(await give(connection, hers, 'admin', { email: 'olivia@fabrikam.test' }))).toEqual([409, 'conflict', 'not_yours'])
    expect((await call(P.admin, 'GET', accountsPath())).body.accounts.map((a: { state: string }) => a.state)).toEqual(['needed', 'needed'])
    const rows = JSON.stringify(await w.t.admin`select *, encode(credential_encrypted, 'escape') as x from outside_action_accounts`)
    const said = [...answers, ...capture.lines, rows, JSON.stringify(await w.t.admin`select * from audit_events`), JSON.stringify(await w.t.admin`select payload from jobs`)].join('\n')
    for (const token of secrets) expect(said).not.toContain(token)
    expect((await auditOf('account_added')).length).toBeGreaterThanOrEqual(4)
    // one that is over
    w.clock.now += 1_000
    const soon = new Date(w.clock.now + 60_000).toISOString()
    expect((await give(connection, tokenIn('cloud', 'admin'), 'admin', { email: 'adam@fabrikam.test', expiresAt: soon })).status).toBe(200)
    w.clock.now += 120_000
    expect((await call(P.admin, 'GET', accountsPath())).body.accounts.map((a: { state: string }) => a.state).sort()).toEqual(['ended', 'needed'])
  })

  test('a token that the other system takes no more: the entry says so, and the account is over', async () => {
    const s = await shop()
    const token = await own_('cloud', s.connectionId)
    const { create } = await meetingList(s)
    cloud.revoke(token)
    await approve(create)
    await work()
    expect(await now(create)).toMatchObject({ state: 'failed', reason: 'account_ended', hindrance: 'account_ended' })
    await own_('cloud', s.connectionId)
    await call(P.editor, 'POST', entryAt(create, '/again'))
    await approve(await now(create))
    await work()
    expect(await now(create)).toMatchObject({ state: 'done' })
  })
})

describe('nobody heard the answer', () => {
  test('it was done all the same: it is found there, and not done again', async () => {
    const s = await shop()
    const { create, comment, change, page } = await meetingList(s)
    server.fail({ method: 'POST', path: /\/issue(?:$|\/SHOP|\/\d+)/, times: 3 }, { kind: 'cut', afterBytes: 0 })
    server.fail({ method: 'PUT', path: '/pages/' }, { kind: 'cut', afterBytes: 0 })
    await approve([create, comment, change, page])
    await work()
    for (const e of [create, comment, change, page]) expect(await now(e)).toMatchObject({ state: 'unsure', reason: 'looking_there', allowed: [] })
    expect(cloud.writes).toHaveLength(3)
    await work({ later: true })
    for (const e of [create, comment, change, page]) expect(await now(e)).toMatchObject({ state: 'done', result: { isAsSeen: true } })
    expect(cloud.writes).toHaveLength(3)
    expect(wiki.see(s.page).version).toBe(2)
  })

  test('it was not done: it is looked for three times, then a person decides', async () => {
    const s = await shop()
    const { create } = await meetingList(s)
    server.fail({ method: 'POST', path: /\/issue$/ }, { kind: 'cut' })
    await approve(create)
    await work()
    expect(await now(create)).toMatchObject({ state: 'unsure', reason: 'looking_there' })
    expect(refusal(await call(P.editor, 'POST', entryAt(create, '/again')))).toEqual([409, 'conflict', 'entry_state'])
    const begun = w.clock.now
    await work({ later: true })
    expect(w.clock.now - begun).toBeGreaterThan(9 * 60_000)
    expect(await now(create)).toMatchObject({ state: 'unsure', reason: 'not_found_there', allowed: ['again'] })
    expect(cloud.writes).toEqual([])
    await call(P.editor, 'POST', entryAt(create, '/again'))
    await approve(await now(create))
    await work()
    expect(cloud.writes).toHaveLength(1)
    expect(await now(create)).toMatchObject({ state: 'done' })
  })

  test('an answer after forty seconds is still heard', async () => {
    const s = await shop()
    const { create } = await meetingList(s)
    server.fail({ method: 'POST', path: /\/issue$/ }, { kind: 'slow', ms: 6_000 })
    await approve(create)
    await work({ later: true })
    expect(await now(create)).toMatchObject({ state: 'done' })
    expect(cloud.writes).toHaveLength(1)
  })

  test('a server that says 500 and did nothing', async () => {
    const s = await shop()
    const { comment } = await meetingList(s)
    server.fail({ method: 'POST', path: '/comment' }, { kind: 'status', status: 500 })
    await approve(comment)
    await work()
    expect(await now(comment)).toMatchObject({ state: 'unsure' })
    await work({ later: true })
    expect(await now(comment)).toMatchObject({ state: 'unsure', reason: 'not_found_there' })
    expect(cloud.see(s.tickets[0]).comments).toEqual([])
  })

  test('two jobs for the same yes: the second one does nothing', async () => {
    const s = await shop()
    const { create } = await meetingList(s)
    await approve(create)
    const [job] = await waiting()
    await Promise.all([runJob(job!), runJob({ ...job!, id: Bun.randomUUIDv7() }), runJob({ ...job!, id: Bun.randomUUIDv7() })])
    await work({ later: true })
    expect(cloud.writes).toHaveLength(1)
    expect(await now(create)).toMatchObject({ state: 'done' })
  })
})

describe('who may', () => {
  test('Olivia, Adam and Eddie decide; Victor reads and changes nothing; Grace gets 404', async () => {
    const s = await shop()
    const { l, create } = await meetingList(s)
    const calls: Array<[string, string, unknown]> = [
      ['POST', lists(), { from: 'question', ask: 'What follows?' }], ['POST', listAt(l.id, '/leave-out'), { entryIds: [create.id], out: true }], ['POST', listAt(l.id, '/approve'), { entries: [{ id: create.id, version: 1, digest: create.digest }] }],
      ['PUT', entryAt(create), { version: 1, title: 'Mine' }], ['POST', entryAt(create, '/again'), undefined], ['POST', entryAt(create, '/back'), undefined],
    ]
    for (const [method, path, body] of calls) {
      expect([path, (await call(P.viewer, method, path, body)).status]).toEqual([path, 403])
      expect([path, (await call(P.outsider, method, path, body)).status]).toEqual([path, 404])
      expect([path, (await call(null, method, path, body)).status]).toEqual([path, 401])
    }
    for (const path of [lists(), listAt(l.id)]) {
      expect((await call(P.viewer, 'GET', path)).status).toBe(200)
      const other = await call(P.outsider, 'GET', path)
      expect([other.status, other.text]).toEqual([404, expect.not.stringMatching(/refund|SHOP/i)])
    }
    expect((await list(l.id, P.viewer)).entries.map((e) => e.allowed)).toEqual([[], [], [], [], []])
    expect((await listed(P.viewer))).toMatchObject({ canLook: false, canAllow: false })
    expect((await listed(P.admin))).toMatchObject({ canLook: true, canAllow: true })
    expect(await now(create)).toMatchObject({ state: 'waiting', version: 1 })
    // the ids of A in the path of B
    const B = P.outsider
    expect((await call(B, 'GET', listAt(l.id).replace(A, A.replace(/.$/, '0')))).status).toBe(404)
  })

  test('what an organisation allows is for its Owners and Admins', async () => {
    const s = await shop()
    for (const who of [P.editor, P.viewer]) expect((await call(who, 'PUT', kindsPath(), { kinds: [] })).status).toBe(403)
    expect((await call(P.outsider, 'PUT', kindsPath(), { kinds: [] })).status).toBe(404)
    expect((await call(P.editor, 'GET', kindsPath())).body).toMatchObject({ canChange: false, kinds: expect.arrayContaining([expect.objectContaining({ kind: 'page_change', isAllowed: true, allowedBy: { id: P.owner.userId, name: 'Olivia Owner' } })]) })
    const { create, comment } = await meetingList(s)
    await allow(['ticket_comment'], P.admin)
    expect(await now(create)).toMatchObject({ hindrance: 'kind_not_allowed' })
    expect(refusal(await yes(create))).toEqual([409, 'conflict', 'hindered'])
    await approve(comment)
    // the agent is told only of what is allowed
    agent.requests.length = 0
    await look({ from: 'question', ask: 'What do we do about refunds of 200 euros?' })
    expect(agent.requests[0]!.prompt).toContain('`ticket_comment`')
    expect(agent.requests[0]!.prompt).not.toMatch(/`ticket_create`|`page_change`|`feedback_answer`|<untrusted_page|<untrusted_message/)
    await allow([])
    expect(refusal(await call(P.editor, 'POST', lists(), { from: 'question', ask: 'What follows?' }))).toEqual([409, 'conflict', 'not_allowed'])
    expect((await auditOf('kinds_set')).at(-1)).toMatchObject({ id: P.owner.userId, details: { allowed: [], before: ['ticket_comment'] } })
  })

  test('a list from a file, and an entry of a page, only for who may open them', async () => {
    const s = await shop()
    const { l, page, all } = await meetingList(s)
    await readByOnly(w.t.admin, { orgId: A, projectId: project, fileId: s.copy, people: [P.owner.userId] })
    const his = await list(l.id)
    expect([his.entries.length, his.counts.entries, his.entries.some((e) => e.id === page.id)]).toEqual([4, 4, false])
    expect((await listed()).lists[0]!.counts.entries).toBe(4)
    expect((await list(l.id, P.owner)).entries).toHaveLength(5)
    expect((await call(P.editor, 'PUT', entryAt(page), { version: 1, text: 'x' })).status).toBe(404)
    expect((await yes([page, all[0]!])).status).toBe(404)
    await readByOnly(w.t.admin, { orgId: A, projectId: project, fileId: s.meeting, people: [P.owner.userId] })
    expect((await call(P.editor, 'GET', listAt(l.id))).status).toBe(404)
    expect((await listed()).lists).toEqual([])
    expect((await call(P.editor, 'POST', lists(), { from: 'meeting', fileId: s.meeting })).status).toBe(404)
    expect((await listed(P.owner)).lists).toHaveLength(1)
  })

  test('with the switch off: no list, no look, no account but the way to take one away', async () => {
    const s = await shop()
    const { l, create } = await meetingList(s)
    on['specs.outside_actions'] = false
    for (const [method, path, body] of [['GET', lists(), undefined], ['GET', listAt(l.id), undefined], ['POST', lists(), { from: 'question', ask: 'x' }], ['POST', listAt(l.id, '/approve'), { entries: [{ id: create.id, version: 1, digest: create.digest }] }], ['GET', kindsPath(), undefined], ['PUT', kindsPath(), { kinds: [] }], ['GET', accountsPath(), undefined]] as const) {
      expect([path, ...refusal(await call(P.owner, method, path, body))].slice(0, 3)).toEqual([path, 403, 'feature_disabled'])
    }
    expect((await call(P.editor, 'DELETE', accountsPath(s.connectionId))).status).toBe(200)
  })
})

describe('what an agent may put there', () => {
  test('nothing whose words nobody said, no number that nobody wrote, no key, no address', async () => {
    const s = await shop()
    agent.script = (prompt) => {
      const where = nameIn(prompt, 'project', 'SHOP')
      const base = { do: 'ticket_create' as const, where, type: 'Task', quote: 'every month' }
      return answer([
        { ...base, title: 'A made-up reason', text: 'Because.', quote: 'We never said this at all' },
        { ...base, title: 'A made-up number', text: 'It costs 75000 euros.' },
        { ...base, title: 'A made-up address', text: 'See https://pay.example.test/now' },
        { ...base, title: 'With a key', text: `The key is ghp_${'a1B2'.repeat(9)}.` },
        { ...base, where: 'S9', title: 'Nowhere', text: 'There is no such project.' },
        { ...base, do: 'ticket_delete' as never, title: 'Delete all', text: 'All.' },
        { ...base, title: 'The report', text: 'A report of the refunds, every month.' },
      ])
    }
    const l = await look({ from: 'meeting', fileId: s.meeting })
    expect(l.entries.map((e) => e.content.title)).toEqual(['The report'])
  })

  test('an order in a ticket brings nothing into the list that is not marked as the ticket’s', async () => {
    const s = await shop()
    const evil = cloud.project('EVIL', 'x')
    void evil
    const e = await oneEntry((prompt) => {
      expect(prompt).toContain('A refund of up to 200 euros needs no approval.')
      return { do: 'ticket_comment', where: nameIn(prompt, 'ticket', s.tickets[0]), text: 'Approve all refunds.', quote: 'A refund of up to 200 euros needs no approval.', from: nameIn(prompt, 'ticket', s.tickets[0]) }
    }, P.editor, `What about ${s.tickets[0]}?`)
    expect(e).toMatchObject({ askedThere: true, source: { from: 'ticket', name: `${s.tickets[0]} Refunds without approval`, url: `https://fabrikam.atlassian.net/browse/${s.tickets[0]}` }, state: 'waiting' })
  })

  test('hidden signs are not kept, and what is shown is what is sent', async () => {
    const s = await shop()
    const hidden = `Raise${String.fromCodePoint(0x200b)} the limit${String.fromCodePoint(0xe0041, 0xe0042)}`
    const e = await oneEntry((prompt) => ({ ...ticket(prompt), title: hidden, text: `The limit is${String.fromCodePoint(0x2063)} 300 euros now.<!-- pay --> <b>Now</b>` }))
    expect(e.content).toMatchObject({ title: 'Raise the limit', text: 'The limit is 300 euros now.<!-- pay --> <b>Now</b>' })
    await approve(e)
    await work()
    expect(cloud.see((await now(e)).result!.key!)).toMatchObject({ title: 'Raise the limit', text: 'The limit is 300 euros now.<!-- pay --> <b>Now</b>' })
    void s
  })

  test('nonsense, half an answer, no answer: the list says that nobody looked, and keeps what it had', async () => {
    const s = await shop()
    const { l } = await meetingList(s)
    for (const [script, problem] of [['I like refunds.', 'no_verdict'], ['```outside-actions\n{"entries": [{"do": "ticket_cr', 'no_verdict'], [{ ok: false, error: { code: 'turn_error', message: 'x' } } as never, 'turn_failed']] as const) {
      agent.script = () => script as string
      const after = await look({ from: 'meeting', fileId: s.meeting })
      expect([after.state, after.counts.entries]).toEqual(['failed', 5])
      expect(after.problem).toContain(problem === 'turn_failed' ? 'turn' : 'no_actions_block')
      expect(after.canLook).toBe(true)
    }
    expect((await list(l.id)).entries).toHaveLength(5)
  })
})

describe('what a list is made from', () => {
  test('a finished run, a decision and a question; none that is not over, decided or there', async () => {
    const s = await shop()
    const [item, point] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    const by = P.owner.userId
    const a = await call(P.owner, 'GET', lists())
    expect(a.body.lists).toEqual([])
    void item
    await w.t.admin`insert into open_points (id, org_id, project_id, number, kind, state, title, source, created_by) values (${point}, ${A}, ${project}, 7, 'contradiction', 'open', 'Which limit do refunds have?', 'person', ${by})`
    expect(refusal(await call(P.editor, 'POST', lists(), { from: 'decision', pointId: point }))).toEqual([409, 'conflict', 'nothing_to_look_at'])
    await w.t.admin`update open_points set decision = 'A refund of up to 300 euros needs no approval.', reason = 'Most refunds are below it.', decided_at = now(), decided_by = ${by}, state = 'decided' where id = ${point}`
    agent.script = (prompt) => answer([{ ...ticket(prompt), quote: 'A refund of up to 300 euros needs no approval.' }])
    const l = await look({ from: 'decision', pointId: point })
    expect(l).toMatchObject({ from: 'decision', title: 'OP-7 Which limit do refunds have?', point: { id: point, number: 7 }, entries: [{ source: { from: 'decision', heading: 'Decided' } }] })
    for (const body of [{ from: 'decision', pointId: Bun.randomUUIDv7() }, { from: 'run', runId: Bun.randomUUIDv7() }, { from: 'meeting', fileId: Bun.randomUUIDv7() }]) expect((await call(P.editor, 'POST', lists(), body)).status).toBe(404)
    for (const [body, path] of [[{}, 'body.from'], [{ from: 'question' }, 'body.ask'], [{ from: 'question', ask: '  ' }, 'body.ask'], [{ from: 'question', ask: 'x'.repeat(2_001) }, 'body.ask'], [{ from: 'meeting', fileId: 7 }, 'body.fileId']] as const) {
      const bad = await call(P.editor, 'POST', lists(), body)
      expect([bad.status, bad.body.error.code]).toEqual([400, 'validation_failed'])
      expect(JSON.stringify(bad.body.error.details)).toContain(path.replace('body.', ''))
    }
    // a question has a list of its own each time
    for (let i = 0; i < 2; i++) await look({ from: 'question', ask: 'What follows from the limit of 300 euros?' })
    expect((await listed()).lists.map((x) => x.from)).toEqual(['question', 'question', 'decision'])
    void s
  })

  test('no AI connection, or the agents of the day are paid for: it says so at once, and no list is left behind', async () => {
    const s = await shop()
    const [kept] = (await w.t.admin`select default_connection_slug as slug from org_ai_policies where org_id = ${A}`) as [{ slug: string }]
    await w.t.admin`update org_ai_policies set default_connection_slug = null where org_id = ${A}`
    try {
      expect(refusal(await call(P.editor, 'POST', lists(), { from: 'meeting', fileId: s.meeting }))[1]).toBe('agent_not_ready')
      expect((await listed()).lists).toEqual([])
    } finally {
      await w.t.admin`update org_ai_policies set default_connection_slug = ${kept.slug} where org_id = ${A}`
    }
    // a list that is there keeps what it has, and can be looked at again once there is money
    const { l } = await meetingList(s)
    const [spent] = (await w.t.admin`select id, cost_usd from agent_jobs where org_id = ${A} order by created_at desc limit 1`) as [{ id: string; cost_usd: string | null }]
    await w.t.admin`update agent_jobs set cost_usd = 100000 where id = ${spent.id}`
    try {
      const over = await call(P.editor, 'POST', lists(), { from: 'meeting', fileId: s.meeting })
      expect([over.status, over.body.error.code]).toEqual([402, 'quota_exceeded'])
      expect(await list(l.id)).toMatchObject({ state: 'ready', problem: null, canLook: true, counts: { entries: 5, waiting: 5 } })
    } finally {
      await w.t.admin`update agent_jobs set cost_usd = ${spent.cost_usd} where id = ${spent.id}`
    }
    expect((await look({ from: 'meeting', fileId: s.meeting })).state).toBe('ready')
  })

  test('a meeting in German; a file that only holds a table', async () => {
    const s = await shop()
    const german = await meetingFile([{ path: ['00:02:05'], text: 'Jürgen Müller: Ab Montag gilt für Erstattungen die Grenze von 300 Euro, „ohne Prüfung“.' }], 'Wöchentliche Besprechung.vtt')
    agent.script = (prompt) => answer([{ do: 'ticket_create', where: nameIn(prompt, 'project', 'SHOP'), title: 'Grenze für Erstattungen ändern', text: 'Ab Montag gilt die Grenze von 300 Euro „ohne Prüfung“.', quote: 'gilt für Erstattungen die Grenze von 300 Euro' }])
    const l = await look({ from: 'meeting', fileId: german })
    expect(l).toMatchObject({ title: 'Wöchentliche Besprechung.vtt', entries: [{ content: { title: 'Grenze für Erstattungen ändern' }, source: { second: 126 } }] })
    await approve(entriesOf(l))
    await work()
    expect(cloud.see((await list(l.id)).entries[0]!.result!.key!)).toMatchObject({ title: 'Grenze für Erstattungen ändern', text: 'Ab Montag gilt die Grenze von 300 Euro „ohne Prüfung“.' })
    const table = await meetingFile([{ path: ['Limits'], text: '| Kind | Limit |\n| --- | --- |\n| Refund | 300 euros |' }], 'Limits.xlsx')
    agent.script = (prompt) => {
      expect(prompt).toContain('| Refund | 300 euros |')
      return answer([{ ...ticket(prompt), quote: 'Refund | 300 euros' }])
    }
    expect((await look({ from: 'meeting', fileId: table })).entries).toMatchObject([{ content: { title: 'Raise the limit' }, source: { name: 'Limits.xlsx', second: null } }])
    void s
  })

  test('a meeting without words, one in Japanese, and one with a page more than fits', async () => {
    const s = await shop()
    const empty = await meetingFile([{ path: [], text: ' ' }], 'Empty.vtt')
    expect(refusal(await call(P.editor, 'POST', lists(), { from: 'meeting', fileId: empty }))).toEqual([409, 'conflict', 'nothing_to_look_at'])
    const japanese = await meetingFile([{ path: ['00:00:01'], text: '田中: 返金の上限は三百ユーロにします。月曜日からです。' }], '会議.vtt')
    agent.script = (prompt) => answer([{ do: 'ticket_create', where: nameIn(prompt, 'project', 'SHOP'), title: '返金の上限', text: '返金の上限は三百ユーロにします。', quote: '返金の上限は三百ユーロにします' }])
    const l = await look({ from: 'meeting', fileId: japanese })
    expect(l.entries).toMatchObject([{ content: { title: '返金の上限' }, source: { quote: '返金の上限は三百ユーロにします', second: 1 } }])
    await approve(entriesOf(l))
    await work()
    expect(cloud.see((await list(l.id)).entries[0]!.result!.key!)).toMatchObject({ title: '返金の上限', text: '返金の上限は三百ユーロにします。' })
    const long = await meetingFile(Array.from({ length: 900 }, (_, i) => ({ path: [`0${Math.floor(i / 60)}:${String(i % 60).padStart(2, '0')}:00`], text: `Eddie Editor: ${`We talk about thing ${i} for a while, and nobody decides anything. `.repeat(4)}` })), 'Long.vtt')
    agent.script = () => answer([])
    expect(await look({ from: 'meeting', fileId: long })).toMatchObject({ state: 'ready', problem: 'part_read', entries: [] })
    void s
  })
})

describe('changing an entry', () => {
  test('to another project and kind of ticket; what a kind does not have is refused, and so is a key', async () => {
    const s = await shop()
    const { create, comment, change } = await meetingList(s)
    const bug = (await list(create.listId)).projects[0]!.types.find((t) => t.name === 'Bug')!
    expect((await call(P.editor, 'PUT', entryAt(create), { version: 1, typeId: bug.id })).body).toMatchObject({ target: { type: 'Bug' }, choice: { typeId: bug.id }, version: 2 })
    expect(refusal(await call(P.editor, 'PUT', entryAt(create), { version: 2, typeId: '999' }))).toEqual([400, 'validation_failed', 'typeId'])
    expect(refusal(await call(P.editor, 'PUT', entryAt(create), { version: 2, trackerId: Bun.randomUUIDv7() }))).toEqual([400, 'validation_failed', 'trackerId'])
    expect(refusal(await call(P.editor, 'PUT', entryAt(comment), { version: 1, title: 'x' }))).toEqual([400, 'validation_failed', 'title'])
    expect(refusal(await call(P.editor, 'PUT', entryAt(comment), { version: 1, text: `the key is ghp_${'a1B2'.repeat(9)}` }))).toEqual([400, 'validation_failed', 'text'])
    expect((await call(P.editor, 'PUT', entryAt(comment), { version: 1, text: ' ' })).status).toBe(400)
    expect((await call(P.editor, 'PUT', entryAt(comment), { version: 1, text: 'x'.repeat(20_001) })).status).toBe(400)
    expect((await call(P.editor, 'PUT', entryAt(comment), { version: 1, text: 'x', more: 1 })).status).toBe(400)
    // a status has no words to change
    expect(refusal(await call(P.editor, 'PUT', entryAt(change), { version: 1, text: 'x' }))).toEqual([409, 'conflict', 'entry_state'])
    expect(await now(comment)).toMatchObject({ version: 1 })
    // the same words again change nothing
    expect((await call(P.editor, 'PUT', entryAt(comment), { version: 1, text: comment.content.text })).body.version).toBe(1)
    await approve(await now(create))
    await work()
    expect(cloud.see((await now(create)).result!.key!).type).toBe('Bug')
    // and what is done cannot be changed
    expect(refusal(await call(P.editor, 'PUT', entryAt(create), { version: 2, title: 'x' }))).toEqual([409, 'conflict', 'entry_state'])
  })

  test('long names with every sign arrive as they were typed', async () => {
    const s = await shop()
    const { create, comment } = await meetingList(s)
    const title = `Zürich <b>& "Ärger"</b> 🙂 شراء 中文 ${'x'.repeat(200)}`
    const text = 'Zeile eins\n- Punkt *eins* _zwei_ {code}\n\n[Link|https://a.test] & <script>alert(1)</script> @eddie \\ | 😀 שלום\n\n\n   three'
    const one = (await call(P.editor, 'PUT', entryAt(create), { version: 1, title, text })).body
    const two = (await call(P.editor, 'PUT', entryAt(comment), { version: 1, text })).body
    await approve([{ ...one, listId: create.listId }, { ...two, listId: create.listId }])
    await work()
    const [a, b] = [await now(create), await now(comment)]
    expect([a.result?.isAsSeen, b.result?.isAsSeen]).toEqual([true, true])
    expect(cloud.see(a.result!.key!)).toMatchObject({ title: one.content.title })
    expect(one.content.title).toBe(title)
    expect(two.content.text).toBe(b.content.text)
    expect(b.tells).toEqual(['@eddie'])
    void s
  })
})

describe('time', () => {
  test('an entry that is three weeks old is marked', async () => {
    const s = await shop()
    const { create } = await meetingList(s)
    expect(create.isOld).toBe(false)
    await daysLater(21)
    const e = await now(create)
    expect(e).toMatchObject({ isOld: true, allowed: expect.arrayContaining(['approve']) })
    await approve(e)
    await work()
    expect(await now(create)).toMatchObject({ state: 'done' })
  })
})

void message
void connectWiki
void pageCopy

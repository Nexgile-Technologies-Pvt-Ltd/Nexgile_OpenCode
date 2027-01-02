/**
 * JSY-2.2 (#1091) against PostgreSQL and the made-up Jiras (`test/fakes/fake-jira.ts`): changes of work items get to their
 * tickets.
 *
 * - The test that sends nothing, Start with a token that may write, and Stop between two changes.
 * - Each field, in Jira Cloud and in Data Center; what somebody changed in Jira is put right with a comment, five times.
 * - Refused: the workflow, a field it wants, a value; kept with Jira's words, tried again. Limited: Jira asks to wait. Down
 *   for an hour, and for a week. A process that ends between sending and noting it.
 * - 1,000 changes at once, each ticket's in order.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { answeredOrWaiting } from '../../../../test/helpers/at-once.ts'
import { switchOff } from '../../../../test/helpers/switched-off.ts'
import { A, app, call, capture, clear, closeWorld, cloud, openWorld, own, P, project, reader, server, tokens, w } from '../../__tests__/trackers-world.ts'
import { TRACKER_SEND_JOB } from '../queue.ts'
import { startDueSends } from '../send.ts'
import { clearItems, history, itemPath, patch, read, set, settings, syncPath } from '../../sync/__tests__/sync-world.ts'
import { changesOf, HERE, minutes, queued, runJob, sending, sendDeps, sends, settle, shop, start, started, stop, ticketPath, told, writerIn, writerTokens } from './send-world.ts'

setDefaultTimeout(60_000)
beforeAll(() => openWorld('ksend'), 120_000)
afterAll(closeWorld)
beforeEach(async () => {
  await clear()
  await clearItems()
  sending.on = true
})

const cancel = (key: string) => app.call(P.owner, 'POST', `${itemPath(key)}/cancel`, {})
const retryItem = (key: string) => app.call(P.editor, 'POST', ticketPath(key, '/retry'))
const retryAll = (id: string) => app.call(P.owner, 'POST', `${syncPath(id)}/retry`)
const sendNow = (id: string) => runJob({ id: crypto.randomUUID(), org_id: A, kind: TRACKER_SEND_JOB, payload: { trackerId: id, failures: 0 }, run_at: new Date(), attempts: 0 })

describe('a test, Start and Stop', () => {
  test('nothing is sent before Start; the page says what would be; then it is, once', async () => {
    writerIn(cloud)
    const { id, keys, items } = await shop([{ title: 'Refunds', status: 'To Do' }, { title: 'Pay later' }], { status: 'nexgile', title: 'nexgile' })
    expect((await patch(items[0]!, { title: 'Refunds within 14 days', status: 'in_progress' })).status).toBe(200)
    await settle()
    expect(cloud.writes).toEqual([])
    expect(await told(id)).toEqual([`${keys[0]} status: To Do > In Progress`, `${keys[0]} title: Refunds > Refunds within 14 days`])
    expect((await settings(id)).sending).toMatchObject({ on: false, waiting: 2, writer: null, sentAt: null, problem: null, enabled: true })
    expect((await read(items[0]!)).ticket).toMatchObject({ sends: ['status', 'title'], sending: false, sets: [], problems: [] })

    const sync = await started(id)
    expect(sync.sending).toMatchObject({ on: true, writer: { setBy: expect.any(String), expiresAt: null } })
    expect(await settle()).toContain('done')
    expect(cloud.see(keys[0]!)).toMatchObject({ title: 'Refunds within 14 days', status: 'In Progress', comments: [] })
    expect(cloud.writes).toEqual([{ key: keys[0]!, what: 'edit', said: 'summary', by: 'Nexgile Writer' }, { key: keys[0]!, what: 'move', said: 'In Progress', by: 'Nexgile Writer' }])
    expect(await told(id)).toEqual([])
    expect((await settings(id)).sending).toMatchObject({ on: true, waiting: 0, sentAt: expect.any(String) })
    expect((await read(items[0]!)).ticket).toMatchObject({ sending: true, problems: [] })
    // Jira tells of the change, and nothing goes round
    await minutes(id, 12)
    expect(cloud.writes).toHaveLength(2)
    expect(await history(items[0]!, 'tracker')).toEqual([])
  })

  test('RPL-9: in a project whose system was switched off nothing starts and nothing is tried again; Stop is taken', async () => {
    writerIn(cloud)
    const { id, keys } = await shop([{ title: 'Refunds' }], { title: 'nexgile' })
    await started(id)
    await settle()
    const turnOn = await switchOff(w.t.admin, A, project)
    try {
      const writes = cloud.writes.length
      for (const answer of [await start(id), await retryAll(id)]) expect([answer.status, answer.body.error.code, answer.body.error.details]).toEqual([403, 'forbidden', { reason: 'project_read_only' }])
      cloud.change(keys[0]!, { title: 'Changed there' })
      await minutes(id, 12)
      expect(cloud.writes).toHaveLength(writes)
      expect((await settings(id)).sending!.on).toBe(true)
      expect((await stop(id)).sending!.on).toBe(false)
      expect((await start(id)).status).toBe(403)
    } finally {
      await turnOn()
    }
    expect((await started(id)).sending!.on).toBe(true)
  })

  test('before the two are kept in step the test says what the first sending would be, and one Start turns both on', async () => {
    const { id, keys, items } = await shop([{ title: 'Refunds', status: 'In Progress', item: { title: 'Refunds within 14 days' } }, { title: 'Pay later' }, { title: 'Gift cards', item: { title: 'Gift cards for friends', status: 'ready' } }], {}, 'cloud', false)
    expect(await told(id)).toEqual([])
    const titles = [`${keys[0]} title: Refunds > Refunds within 14 days`, `${keys[2]} title: Gift cards > Gift cards for friends`]
    expect((await told(id, ['title'])).toSorted()).toEqual(titles)
    expect((await told(id, ['status', 'title'])).filter((line) => line.includes('title')).toSorted()).toEqual(titles)
    // looking stores nothing
    expect(await settings(id)).toMatchObject({ on: false, pairs: { all: 0 }, sending: { on: false, waiting: 0 }, owners: { title: 'none' } })
    expect((await app.call(P.owner, 'GET', `${syncPath(id)}/changes?sends=phase`)).status).toBe(400)

    const sync = { on: true, owners: { title: 'nexgile', status: 'jira' } }
    // what is refused leaves everything as it was: the token, a right that only the new choice needs, and Start with both kept apart
    expect((await start(id, { credential: { token: `nobody-${crypto.randomUUID()}` }, sync })).status).toBe(400)
    writerIn(cloud, { without: ['TRANSITION_ISSUES'] })
    const lacks = await start(id, { credential: { token: writerTokens.cloud }, sync: { on: true, owners: { status: 'nexgile' } } })
    expect([lacks.status, lacks.body.error.details[0].rights]).toEqual([400, ['TRANSITION_ISSUES']])
    writerIn(cloud)
    const apart = await start(id, { credential: { token: writerTokens.cloud }, sync: { on: false, owners: { title: 'nexgile' } } })
    expect([apart.status, apart.body.error.details]).toEqual([409, { reason: 'sync_off' }])
    expect(await settings(id)).toMatchObject({ on: false, sending: { on: false, writer: null }, owners: { title: 'none', status: 'none' } })
    expect(cloud.writes).toEqual([])

    expect(await started(id, { credential: { token: writerTokens.cloud }, sync })).toMatchObject({ on: true, sending: { on: true }, owners: { title: 'nexgile', status: 'jira' } })
    await settle()
    expect(keys.map((key) => cloud.see(key).title)).toEqual(['Refunds within 14 days', 'Pay later', 'Gift cards for friends'])
    expect(cloud.writes.map((write) => write.what)).toEqual(['edit', 'edit'])
    expect(await read(items[0]!)).toMatchObject({ title: 'Refunds within 14 days', status: 'in_progress', ticket: { sends: ['title'], sets: ['status'], sending: true } })
    // the choice of a field is looked at before it is saved here, too: of a field that Jira set nothing is known
    expect(await told(id, ['title'])).toEqual([])
    expect(await told(id, ['title', 'dueDate'])).toEqual([])
    // off again, the pairs that are there are the ones that would be sent; following the tickets again does not send again
    await set(id, { on: false })
    expect((await settings(id)).sending).toMatchObject({ on: false, writer: { setBy: expect.any(String) } })
    await patch(items[1]!, { title: 'Pay in 30 days' })
    expect(await told(id, ['title'])).toEqual([`${keys[1]} title: Pay later > Pay in 30 days`])
    await set(id, { on: true })
    await settle()
    expect(cloud.see(keys[1]!).title).toBe('Pay later')
    await started(id, {})
    await settle()
    expect(cloud.see(keys[1]!).title).toBe('Pay in 30 days')
  })

  test('Stop counts before the next call, also between two calls for one ticket, and leaves both sides as they are', async () => {
    writerIn(cloud)
    const { id, keys, items } = await shop([{ title: 'One' }, { title: 'Two' }, { title: 'Three' }], { status: 'nexgile', title: 'nexgile' })
    await started(id)
    await settle()
    for (const [i, key] of items.entries()) await patch(key, { title: `Better ${i + 1}`, status: 'in_progress' })
    // the first ticket gets its title, and before its status is sent a person presses Stop
    const ways = server.fail({ method: 'GET', path: '/transitions' }, { kind: 'slow', ms: 400 })
    const job = settle()
    while (cloud.writes.length === 0) await Bun.sleep(5)
    await stop(id)
    expect(await job).toContain('stopped')
    ways()
    expect(cloud.writes).toEqual([{ key: keys[0]!, what: 'edit', said: 'summary', by: 'Nexgile Writer' }])
    expect(keys.map((k) => [cloud.see(k).title, cloud.see(k).status])).toEqual([['Better 1', 'To Do'], ['Two', 'To Do'], ['Three', 'To Do']])
    expect((await Promise.all(items.map((k) => read(k)))).map((d) => [d.title, d.status])).toEqual([['Better 1', 'in_progress'], ['Better 2', 'in_progress'], ['Better 3', 'in_progress']])
    await minutes(id, 11)
    expect(cloud.writes).toHaveLength(1)
    expect((await settings(id)).sending).toMatchObject({ on: false, writer: { expiresAt: null } })
    // what was not sent is still shown, and goes with the next Start, which needs no new token
    expect(await told(id)).toHaveLength(5)
    await started(id, {})
    await settle()
    expect(keys.map((k) => [cloud.see(k).title, cloud.see(k).status])).toEqual([1, 2, 3].map((n) => [`Better ${n}`, 'In Progress']))
    expect(cloud.see(keys[0]!).comments).toEqual([])
  })

  test('who sets a field counts before the next call too: what Jira sets from now on is not written over, and the rest goes on at once (#2506)', async () => {
    writerIn(cloud)
    const { id, keys, items } = await shop([{ title: 'One' }, { title: 'Two' }, { title: 'Three' }], { status: 'nexgile', title: 'nexgile' })
    await started(id)
    await settle()
    for (const [i, key] of items.entries()) await patch(key, { title: `Better ${i + 1}`, status: 'in_progress' })
    const ways = server.fail({ method: 'GET', path: '/transitions' }, { kind: 'slow', ms: 400 })
    const job = settle()
    while (cloud.writes.length === 0) await Bun.sleep(5)
    await set(id, { owners: { title: 'jira' } })
    const outcomes = await job
    ways()
    await settle()
    expect(keys.map((k) => [cloud.see(k).title, cloud.see(k).status, cloud.see(k).comments])).toEqual([['Better 1', 'In Progress', []], ['Two', 'In Progress', []], ['Three', 'In Progress', []]])
    expect((await Promise.all(items.map((k) => read(k)))).map((d) => [d.title, d.status])).toEqual([['Better 1', 'in_progress'], ['Two', 'in_progress'], ['Three', 'in_progress']])
    // the turn of before ended, and the one right behind it sent the rest
    expect(outcomes.slice(0, 2)).toEqual(['stopped', 'done'])
    const before = cloud.writes.length
    await minutes(id, 6)
    expect(cloud.writes).toHaveLength(before)
  })

  test('the kill switch counts before the next call; once on again everything is sent', async () => {
    writerIn(cloud)
    const { id, keys, items } = await shop([{ title: 'One' }], { title: 'nexgile' })
    await started(id)
    await settle()
    sending.on = false
    await patch(items[0]!, { title: 'Better' })
    await minutes(id, 6)
    expect(cloud.writes).toEqual([])
    sending.on = true
    await minutes(id, 1)
    expect(cloud.see(keys[0]!).title).toBe('Better')
  })

  test('the kill switch counts between two calls for one ticket too', async () => {
    writerIn(cloud)
    const { id, keys, items } = await shop([{ title: 'One' }], { status: 'nexgile', title: 'nexgile' })
    await started(id)
    await settle()
    await patch(items[0]!, { title: 'Better', status: 'in_progress' })
    const ways = server.fail({ method: 'GET', path: '/transitions' }, { kind: 'slow', ms: 400 })
    const job = settle()
    while (cloud.writes.length === 0) await Bun.sleep(5)
    sending.on = false
    await job
    ways()
    expect(cloud.see(keys[0]!)).toMatchObject({ title: 'Better', status: 'To Do' })
    sending.on = true
    await minutes(id, 6)
    expect(cloud.see(keys[0]!)).toMatchObject({ title: 'Better', status: 'In Progress', comments: [] })
  })
})

describe('each field', () => {
  const text = 'It goes back **within 14 days**.\n\n- by card\n- by voucher'
  for (const of of ['cloud', 'own'] as const) {
    test(`${of}: every field gets to its ticket, and back to empty`, async () => {
      const jira = of === 'cloud' ? cloud : own
      writerIn(jira)
      const mia = jira.person('Mia at Jira', 'mia@fabrikam.test', { username: 'mia.m' })
      const { id, keys, items } = await shop([{ title: 'Refunds', assignee: mia }, { title: 'Second' }], HERE, of)
      await set(id, { people: [{ accountId: of === 'cloud' ? mia.accountId : mia.key, userId: P.editor.userId }] })
      await settle()
      await started(id, { credential: { token: writerTokens[of] } })
      await settle()
      // an empty field here takes nothing away the first time
      expect(jira.see(keys[0]!)).toMatchObject({ assignee: 'Mia at Jira', priority: 'Medium' })
      expect(jira.writes).toEqual([])

      expect((await patch(items[1]!, { title: 'Pay back', status: 'done', priority: 'urgent', assigneeId: P.editor.userId, dueDate: '2027-03-01', labels: ['shop', 'needs care'], description: { purpose: text } })).status).toBe(200)
      await settle()
      const there = jira.see(keys[1]!)
      expect(there).toMatchObject({ title: 'Pay back', status: 'Done', resolution: 'Done', priority: 'Highest', assignee: 'Mia at Jira', due: '2027-03-01', comments: [] })
      expect(there.labels.toSorted()).toEqual(['needs-care', 'shop'])
      expect(there.text).toBe(of === 'cloud' ? 'It goes back within 14 days.by cardby voucher' : 'It goes back *within 14 days*.\n\n* by card\n* by voucher')
      expect((await read(items[1]!)).ticket?.problems).toEqual([])
      expect(await told(id)).toEqual([])
      const calls = jira.writes.length
      await minutes(id, 6)
      expect(jira.writes).toHaveLength(calls)

      expect((await patch(items[1]!, { status: 'in_progress', assigneeId: null, dueDate: null, labels: [], priority: 'none', description: { purpose: '' } })).status).toBe(200)
      await settle()
      // a priority of None says nothing: Jira has no word for it that is sure
      expect(jira.see(keys[1]!)).toMatchObject({ status: 'In Progress', resolution: null, assignee: null, due: null, labels: [], priority: 'Highest', text: null })
      expect((await read(items[1]!)).ticket?.problems).toEqual([])
      expect(await told(id)).toEqual([])
    })
  }

  test('a title that Jira cannot hold is cut there and stays whole here; a text of another writing is the same after the way there and back', async () => {
    writerIn(cloud)
    const { id, keys, items } = await shop([{ title: 'One' }], { title: 'nexgile', purpose: 'nexgile' })
    await started(id)
    const long = `${'Ä'.repeat(280)} 🧾`
    await patch(items[0]!, { title: long, description: { purpose: '# Rückgabe\n\n返金は14日以内 [here](https://shop.example.test/a)\n\n1. one\n2. two' } })
    await settle()
    expect(cloud.see(keys[0]!).title).toBe(`${'Ä'.repeat(254)}…`)
    await minutes(id, 12)
    expect(cloud.writes).toHaveLength(1)
    expect((await read(items[0]!)).title).toBe(long)
  })

  test('statuses: the one a person chose, the nearest one, and canceled where Jira has no status for it', async () => {
    writerIn(cloud)
    cloud.status('In Review', 'indeterminate')
    cloud.workflow([{ to: 'To Do' }, { to: 'In Progress' }, { to: 'In Review' }, { to: 'Done', resolution: 'must' }])
    const { id, keys, items } = await shop([{ title: 'One' }, { title: 'Two', status: 'In Progress' }], { status: 'nexgile' })
    await started(id)
    await settle()
    const go = async (i: number, body: Record<string, unknown>) => {
      expect((await patch(items[i]!, body)).status).toBe(200)
      await settle()
      const { status, resolution } = cloud.see(keys[i]!)
      return [status, resolution]
    }
    // each has one of the same meaning; a ticket that is To Do is backlog and ready alike
    expect(await go(0, { status: 'ready' })).toEqual(['To Do', null])
    expect(await go(0, { status: 'in_review' })).toEqual(['In Review', null])
    // no word for Blocked: the ticket stays where it is while it is open
    expect(await go(0, { status: 'blocked', blockedReason: 'Waiting for the bank' })).toEqual(['In Review', null])
    expect(await go(0, { status: 'done' })).toEqual(['Done', 'Done'])
    expect(await go(0, { status: 'blocked', blockedReason: 'It came back' })).toEqual(['In Progress', null])
    expect((await settings(id)).sending.statuses.map((s) => [s.from, s.to?.name ?? null, s.decided])).toEqual([['backlog', 'To Do', false], ['ready', 'To Do', false], ['blocked', 'In Progress', false], ['in_progress', 'In Progress', false], ['in_review', 'In Review', false], ['done', 'Done', false], ['canceled', 'Done', false]])
    // canceled: Done, with a resolution that says it was not built
    expect((await cancel(items[1]!)).status).toBe(200)
    await settle()
    expect(cloud.see(keys[1]!)).toMatchObject({ status: 'Done', resolution: "Won't Do" })
    // a person says which one
    const review = (await settings(id)).statuses.find((s) => s.name === 'In Review')!.id
    await set(id, { statuses: [{ from: 'blocked', to: review }] })
    await settle()
    expect(cloud.see(keys[0]!).status).toBe('In Review')
    expect((await settings(id)).sending.statuses.find((s) => s.from === 'blocked')).toEqual({ from: 'blocked', to: { id: review, name: 'In Review' }, decided: true })
  })
})

describe('changed on both sides', () => {
  test("the owner's value ends up on both sides, the other one in the history and in a comment; five times in an hour, then Nexgile gives up", async () => {
    writerIn(cloud)
    const sam = cloud.person('Sam', 'sam@fabrikam.test')
    const { id, keys, items } = await shop([{ title: 'One' }], { status: 'nexgile', title: 'jira' })
    await started(id)
    await settle()
    // within one minute, on both sides
    cloud.change(keys[0]!, { status: 'Done', title: 'One, better', by: sam })
    await patch(items[0]!, { status: 'in_progress' })
    await minutes(id, 6)
    expect(cloud.see(keys[0]!)).toMatchObject({ status: 'In Progress', title: 'One, better' })
    expect(await read(items[0]!)).toMatchObject({ status: 'in_progress', title: 'One, better' })
    expect(cloud.see(keys[0]!).comments).toHaveLength(1)
    expect(cloud.see(keys[0]!).comments[0]).toContain('Status: it was “Done” here and is “In Progress” again.')
    expect(cloud.see(keys[0]!).comments[0]).toContain(items[0]!)
    expect((await history(items[0]!, 'tracker')).toSorted()).toEqual([`putRight: {"field":"status","value":"Done"} > {"field":"status","value":"In Progress"} (${keys[0]})`, `title: "One" > "One, better" (${keys[0]})`])

    // a rule in Jira that puts it back each time
    for (let i = 0; i < 8; i++) {
      cloud.change(keys[0]!, { status: 'To Do', by: sam })
      await minutes(id, 5)
    }
    const { comments, status } = cloud.see(keys[0]!)
    expect([comments.length, status]).toEqual([6, 'To Do'])
    expect((await read(items[0]!)).ticket?.problems).toEqual([{ field: 'status', code: 'changed_back', value: 'To Do' }])
    // a person who mended the rule tries again, on the item or on the page of the project
    expect((await retryItem(items[0]!)).status).toBe(200)
    await settle()
    expect(cloud.see(keys[0]!).status).toBe('In Progress')
    expect((await read(items[0]!)).ticket?.problems).toEqual([])
    for (let i = 0; i < 6; i++) {
      cloud.change(keys[0]!, { status: 'To Do', by: sam })
      await minutes(id, 5)
    }
    expect((await read(items[0]!)).ticket?.problems).toEqual([{ field: 'status', code: 'changed_back', value: 'To Do' }])
    expect((await retryAll(id)).status).toBe(200)
    await settle()
    expect(cloud.see(keys[0]!).status).toBe('In Progress')
    // an hour later it is put right again, and so is a new value of the item at once
    await patch(items[0]!, { status: 'in_review' })
    await settle()
    expect(cloud.see(keys[0]!).status).toBe('In Progress')
    expect((await read(items[0]!)).ticket?.problems).toEqual([])
  })

  test('Jira cannot be reached just when a ticket is put right: a minute later it is, with the comment, the history and the count', async () => {
    writerIn(cloud)
    const { id, keys, items } = await shop([{ title: 'One' }], { status: 'nexgile', title: 'nexgile' })
    await started(id)
    await patch(items[0]!, { status: 'in_progress' })
    await settle()
    for (let i = 1; i <= 7; i++) {
      cloud.change(keys[0]!, { status: 'To Do' })
      // the change is read, and the writing fails once
      server.fail({ method: 'POST', path: '/transitions', times: 1 }, { kind: 'status', status: 503 })
      await minutes(id, 7)
      expect([i, cloud.see(keys[0]!).status, cloud.see(keys[0]!).comments.length]).toEqual(i <= 5 ? [i, 'In Progress', i] : [i, 'To Do', 5])
    }
    expect((await history(items[0]!, 'tracker')).filter((h) => h.startsWith('putRight'))).toHaveLength(5)
    expect((await read(items[0]!)).ticket?.problems).toEqual([{ field: 'status', code: 'changed_back', value: 'To Do' }])
  })
})

describe('refused', () => {
  test("the workflow, a field that it wants, a value: kept on the pair with Jira's words, the rest is sent, and it is tried again", async () => {
    writerIn(cloud)
    cloud.workflow([{ to: 'To Do' }, { to: 'In Progress', refuses: 'Only the lead can start work.' }, { to: 'Done', needs: [{ id: 'customfield_10900', name: 'Root cause' }] }])
    const { id, keys, items } = await shop([{ title: 'One' }, { title: 'Two' }, { title: 'Three' }], { status: 'nexgile', title: 'nexgile', dueDate: 'nexgile' })
    await started(id)
    await settle()
    cloud.refuse('duedate', 'The due date is not on this screen.')
    await patch(items[0]!, { title: 'Better 1', status: 'in_progress', dueDate: '2027-03-01' })
    await patch(items[1]!, { title: 'Better 2', status: 'done' })
    await patch(items[2]!, { title: 'Better 3' })
    await settle()
    expect(keys.map((k) => [cloud.see(k).title, cloud.see(k).status])).toEqual([['Better 1', 'To Do'], ['Better 2', 'To Do'], ['Better 3', 'To Do']])
    const problems = async () => Promise.all(items.map(async (k) => (await read(k)).ticket?.problems))
    expect(await problems()).toEqual([
      [{ field: 'dueDate', code: 'refused', value: 'The due date is not on this screen.' }, { field: 'status', code: 'refused', value: 'Only the lead can start work.' }],
      [{ field: 'status', code: 'needs_field', value: 'Root cause' }],
      [],
    ])
    // nothing is lost here
    expect((await read(items[0]!))).toMatchObject({ status: 'in_progress', dueDate: '2027-03-01' })
    const list = await changesOf(id)
    expect(list.problems.map((p) => [p.item.key, p.ticket.key, p.field, p.code])).toEqual([[items[0]!, keys[0]!, 'dueDate', 'refused'], [items[0]!, keys[0]!, 'status', 'refused'], [items[1]!, keys[1]!, 'status', 'needs_field']])
    expect((await settings(id)).pairs).toMatchObject({ problems: 2 })
    expect((await settings(id)).sending.waiting).toBe(0)

    // it is not asked again every minute
    const asked = server.seen.length
    await minutes(id, 10)
    expect(cloud.writes.filter((x) => x.what !== 'edit')).toEqual([])
    expect(server.seen.slice(asked).filter((r) => r.method === 'PUT' || r.path.includes('/transitions'))).toEqual([])
    // the workflow is mended, and a person tries again
    cloud.workflow([{ to: 'To Do' }, { to: 'In Progress' }, { to: 'Done' }])
    cloud.refuse('duedate', null)
    const a = await retryItem(items[0]!)
    expect(a.status).toBe(200)
    await settle()
    expect(cloud.see(keys[0]!)).toMatchObject({ status: 'In Progress', due: '2027-03-01' })
    expect(await problems()).toMatchObject([[], [{ code: 'needs_field' }], []])
    expect((await retryAll(id)).status).toBe(200)
    await settle()
    expect(cloud.see(keys[1]!).status).toBe('Done')
    expect(await problems()).toEqual([[], [], []])
  })

  test('tried again while the tracker says that the ticket has changed: neither waits for the other (#2487)', async () => {
    writerIn(cloud)
    const { id, keys, items } = await shop([{ title: 'One' }], { dueDate: 'nexgile' })
    await started(id)
    await settle()
    cloud.refuse('duedate', 'The due date is not on this screen.')
    await patch(items[0]!, { dueDate: '2027-03-01' })
    await settle()
    expect((await read(items[0]!)).ticket?.problems).toMatchObject([{ field: 'dueDate', code: 'refused' }])
    cloud.refuse('duedate', null)
    let again: ReturnType<typeof retryAll>
    await w.t.admin.begin(async (tx) => {
      await tx`set local lock_timeout = '500ms'`
      // as a message of the tracker: what was heard, and then the pair of its ticket
      await tx`select 1 from tracker_sync where tracker_id = ${id} for update`
      again = retryAll(id)
      expect(await answeredOrWaiting(w, again)).toBe('waiting')
      await tx`select 1 from tracker_links where tracker_id = ${id} for no key update`
    })
    expect((await again!).status).toBe(200)
    await settle()
    expect(cloud.see(keys[0]!).due).toBe('2027-03-01')
  })

  test('no word there: a status, a priority, an account, and no way to the status', async () => {
    writerIn(cloud)
    cloud.priorities(['P1', 'P2'])
    cloud.workflow([{ from: 'To Do', to: 'In Progress' }, { from: 'In Progress', to: 'Done' }])
    const { id, keys, items } = await shop([{ title: 'One', priority: 'P2' }], { status: 'nexgile', priority: 'nexgile', assignee: 'nexgile' })
    await started(id)
    await patch(items[0]!, { status: 'done', priority: 'urgent', assigneeId: P.editor.userId })
    await settle()
    expect((await read(items[0]!)).ticket?.problems).toEqual([{ field: 'assignee', code: 'no_account', value: expect.any(String) }, { field: 'priority', code: 'no_priority', value: null }, { field: 'status', code: 'no_transition', value: 'Done' }])
    expect(cloud.writes).toEqual([])
    // what the settings say then is enough
    await set(id, { priorities: [{ name: 'P1', to: 'urgent' }] })
    await settle()
    expect(cloud.see(keys[0]!).priority).toBe('P1')
    expect((await read(items[0]!)).ticket?.problems.map((p) => p.field)).toEqual(['assignee', 'status'])
  })
})

describe('limited, and away', () => {
  test('Jira asks to wait: nothing is sent before the time it named, and nothing is lost or sent twice', async () => {
    writerIn(cloud)
    const { id, keys, items } = await shop([{ title: 'One' }, { title: 'Two' }], { title: 'nexgile' })
    await started(id)
    await settle()
    await patch(items[0]!, { title: 'Better 1' })
    await patch(items[1]!, { title: 'Better 2' })
    server.fail({ method: 'PUT', path: '/issue/', skip: 1 }, { kind: 'status', status: 429, retryAfter: 240 })
    const from = w.clock.now
    expect(await settle({ later: false })).toEqual(['waiting', 'off'])
    expect(cloud.writes).toHaveLength(1)
    const { sending: state } = await settings(id)
    expect(state).toMatchObject({ on: true, problem: 'too_many_requests' })
    expect(Date.parse(state.waitsUntil!) - from).toBeGreaterThanOrEqual(240_000)
    // neither a change, nor a person, nor the schedule goes before it
    await patch(items[0]!, { title: 'Better still' })
    await retryAll(id)
    await settle({ later: w.clock.now + 10_000 })
    w.clock.now += 200_000
    await settle({ later: w.clock.now + 10_000 })
    expect(cloud.writes).toHaveLength(1)
    await settle()
    expect(w.clock.now - from).toBeGreaterThanOrEqual(240_000)
    expect(keys.map((k) => cloud.see(k).title)).toEqual(['Better still', 'Better 2'])
    expect(cloud.writes).toHaveLength(3)
    expect((await settings(id)).sending).toMatchObject({ problem: null, waitsUntil: null, waiting: 0 })
  })

  test('away for an hour, and for a week: afterwards both sides are the same again, once', async () => {
    writerIn(cloud)
    const { id, keys, items } = await shop([{ title: 'One' }, { title: 'Two' }, { title: 'Three' }], { status: 'nexgile', title: 'nexgile', priority: 'jira' })
    await started(id)
    await settle()
    for (const length of [60, 7 * 24 * 60]) {
      const writes = cloud.writes.length
      const back = server.fail({ times: Number.POSITIVE_INFINITY }, { kind: 'status', status: 503 })
      await patch(items[0]!, { title: `After ${length}`, status: 'in_progress' })
      await patch(items[0]!, { status: 'in_review' })
      await patch(items[0]!, { status: 'done' })
      cloud.change(keys[1]!, { priority: 'High', title: 'Somebody else' })
      const until = w.clock.now + length * 60_000
      const signIn = async () => {
        // nobody's sign-in lasts for a week
        if (length > 60) for (const who of [P.owner, P.editor]) Object.assign(who, await app.signIn(who.email))
      }
      // a week is walked through in long steps
      while (w.clock.now < until) {
        w.clock.now += length > 60 ? 6 * 3_600_000 : 60_000
        await minutes(id, 1)
      }
      await signIn()
      expect((await settings(id)).sending).toMatchObject({ problem: 'unreachable', waiting: 1 })
      expect(cloud.writes).toHaveLength(writes)
      back()
      await minutes(id, 12)
      expect(cloud.see(keys[0]!)).toMatchObject({ title: `After ${length}`, status: 'Done' })
      expect(cloud.see(keys[1]!)).toMatchObject({ title: 'Two', priority: 'High' })
      expect(await read(items[1]!)).toMatchObject({ title: 'Two', priority: 'high' })
      // the title and the status of the one, the title of the other with its comment
      expect(cloud.writes.slice(writes).map((x) => `${x.key} ${x.what}`).toSorted()).toEqual([`${keys[0]} edit`, `${keys[0]} move`, `${keys[1]} comment`, `${keys[1]} edit`].filter((x) => length === 60 || x !== `${keys[0]} move`))
      expect((await settings(id)).sending).toMatchObject({ problem: null, waiting: 0 })
      cloud.change(keys[1]!, { priority: 'Low' })
      await minutes(id, 6)
    }
    expect(cloud.keys('SHOP')).toHaveLength(3)
    // ninety times all that a minute brings
  }, 240_000)

  test('a process that ends after Jira took the change blames nobody in Jira, and sends nothing twice', async () => {
    writerIn(cloud)
    const { id, keys, items } = await shop([{ title: 'One' }], { title: 'nexgile', status: 'nexgile' })
    await started(id)
    await settle()
    await patch(items[0]!, { title: 'Better', status: 'in_progress' })
    // the edit arrives, and its answer does not
    server.fail({ method: 'PUT', path: '/issue/' }, { kind: 'cut', afterBytes: 0 })
    await settle()
    expect(cloud.see(keys[0]!)).toMatchObject({ title: 'Better', status: 'In Progress', comments: [] })
    await minutes(id, 6)
    expect(cloud.see(keys[0]!).comments).toEqual([])
    expect(await history(items[0]!, 'tracker')).toEqual([])
    expect((await settings(id)).sending.waiting).toBe(0)
  })

  test('nor when the work item was changed once more before the next look', async () => {
    writerIn(cloud)
    const { id, keys, items } = await shop([{ title: 'One' }], { title: 'nexgile' })
    await started(id)
    await settle()
    await patch(items[0]!, { title: 'Better' })
    // the edit arrives, its answer does not, and a person changes the title again
    server.fail({ method: 'PUT', path: '/issue/' }, { kind: 'cut', afterBytes: 0 })
    let looks = 0
    await settle({
      before: async (job) => {
        if (job.kind === TRACKER_SEND_JOB && ++looks === 2) await patch(items[0]!, { title: 'Best' })
      },
    })
    await minutes(id, 6)
    expect(cloud.see(keys[0]!)).toMatchObject({ title: 'Best', comments: [] })
    expect(await history(items[0]!, 'tracker')).toEqual([])
  })

  test('a fault of ours with one ticket keeps no other back, is counted and logged without words, and is over once it is mended', async () => {
    writerIn(cloud)
    const { id, keys, items } = await shop([{ title: 'One' }, { title: 'Two' }, { title: 'Three' }], { title: 'nexgile' })
    await started(id)
    await settle()
    await w.t.admin`update tracker_links set known = '{"title": null}'::jsonb where tracker_id = ${id} and key = ${keys[0]!}`
    await Promise.all(items.map((key) => patch(key, { title: `${key} now` })))
    const [before, lines] = [sends.get({ result: 'failed' }), capture.lines.length]
    await minutes(id, 5)
    expect(keys.map((k) => cloud.see(k).title)).toEqual(['One', `${items[1]} now`, `${items[2]} now`])
    expect(sends.get({ result: 'failed' })).toBeGreaterThan(before)
    const said = capture.lines.slice(lines).filter((l) => JSON.stringify(l).includes('trackers.send_error'))
    expect(said.length).toBeGreaterThan(0)
    expect(JSON.stringify(said)).not.toMatch(new RegExp(`${keys[0]}|One|${items[0]} now`))
    // the page still answers
    expect(await told(id)).toEqual([])
    await w.t.admin`update tracker_links set known = '{}'::jsonb where tracker_id = ${id}`
    await minutes(id, 1)
    expect(cloud.see(keys[0]!).title).toBe(`${items[0]} now`)
  })

  test('two jobs at once: one sends, the other leaves', async () => {
    writerIn(cloud)
    const { id, items } = await shop([{ title: 'One' }], { title: 'nexgile' })
    await started(id)
    await settle()
    await patch(items[0]!, { title: 'Better' })
    const slow = server.fail({ method: 'PUT', path: '/issue/' }, { kind: 'slow', ms: 200 })
    const outcomes = await Promise.all([sendNow(id), sendNow(id), sendNow(id)])
    slow()
    expect(outcomes.toSorted()).toEqual(['done', 'off', 'off'])
    expect(cloud.writes).toHaveLength(1)
  })

  test('a token that ends or is taken away: said on the page, nothing is lost, a new one goes on', async () => {
    writerIn(cloud)
    const { id, keys, items } = await shop([{ title: 'One' }], { title: 'nexgile' })
    await started(id)
    await settle()
    cloud.revoke(writerTokens.cloud)
    await patch(items[0]!, { title: 'Better' })
    expect(await settle({ later: false })).toEqual(['stopped'])
    expect((await settings(id)).sending).toMatchObject({ on: true, problem: 'credential_refused', waiting: 1 })
    // reading goes on
    cloud.change(keys[0]!, { priority: 'High' })
    await minutes(id, 6)
    expect((await start(id, {})).status).toBe(400)
    writerIn(cloud)
    await started(id)
    await settle()
    expect(cloud.see(keys[0]!).title).toBe('Better')
    expect((await settings(id)).sending).toMatchObject({ problem: null, waiting: 0 })
  })

  test('LST: the connection itself is refused: what waits is sent as soon as it has a new token, and not a quarter of an hour later', async () => {
    writerIn(cloud)
    const { id, keys, items } = await shop([{ title: 'One' }], { title: 'nexgile' })
    await started(id)
    await settle()
    cloud.revoke(tokens.cloud)
    w.clock.now += 60_000
    await patch(items[0]!, { title: 'Better' })
    expect(await settle({ later: false })).toEqual(['stopped'])
    expect((await settings(id)).sending).toMatchObject({ on: true, problem: 'credential_refused', waiting: 1 })
    const [{ connection }] = (await w.t.admin`select connection_id as connection from tracker_projects where id = ${id}`) as [{ connection: string }]
    await w.t.admin`update knowledge_connections set state = 'failing', last_error_code = 'credential_refused' where id = ${connection}`
    const renewed = `made-up-renewed-${crypto.randomUUID()}`
    cloud.token(renewed, { account: reader.cloud, scopes: ['read:jira-work', 'read:jira-user'] })
    expect((await call(P.owner, 'PUT', `/api/v1/orgs/${A}/knowledge-connections/${connection}/credential`, { credential: { token: renewed } })).status).toBe(200)
    expect((await settle({ later: false }))[0]).toBe('done')
    expect(cloud.see(keys[0]!).title).toBe('Better')
    expect((await settings(id)).sending).toMatchObject({ problem: null, waiting: 0 })
  })
})

describe('many', () => {
  test('more projects that send than one look takes: none of them waits for ever behind those with nothing to send', async () => {
    writerIn(cloud)
    const { id: tracker, items } = await shop([{ title: 'The last in the order' }], HERE)
    await started(tracker)
    await settle()
    const first = (n: number) => `00000000-0000-7000-8000-00000000000${n}`
    for (const n of [1, 2, 3, 4, 5]) {
      await w.t.admin`insert into tracker_projects select (jsonb_populate_record(null::tracker_projects, to_jsonb(p) || jsonb_build_object('id', ${first(n)}::text, 'external_id', ${`none-${n}`}::text))).* from tracker_projects p where id = ${tracker}`
      await w.t.admin`insert into tracker_sync select (jsonb_populate_record(null::tracker_sync, to_jsonb(s) || jsonb_build_object('tracker_id', ${first(n)}::text, 'hook_id', null, 'hook_secret', null, 'hook_made_at', null))).* from tracker_sync s where tracker_id = ${tracker}`
    }
    try {
      await patch(items[0]!, { title: 'Another title' })
      await w.t.admin`delete from jobs where kind = ${TRACKER_SEND_JOB}`
      let looks = 0
      while ((await startDueSends(sendDeps(), { db: w.t.db, log: w.deps.logger, now: () => new Date(w.clock.now) }, 1)) === 0) expect(++looks).toBeLessThan(1_000)
      expect(await queued()).toBe(1)
    } finally {
      await w.t.admin`delete from tracker_projects where id = any(${[1, 2, 3, 4, 5].map(first)}::uuid[])`
    }
    await settle()
  })

  test("1,000 changes at once: sent within Jira's limits, and each ticket's in order", async () => {
    writerIn(cloud)
    const failed = sends.get({ result: 'failed' })
    const { id, keys, items } = await shop(Array.from({ length: 200 }, (_, i) => ({ title: `Ticket ${i + 1}` })), { status: 'nexgile', title: 'nexgile' })
    await started(id)
    await settle()
    // five changes of each item, while the job is at it, and Jira asks to wait now and then
    for (const skip of [30, 90, 200]) server.fail({ method: 'PUT', path: '/issue/', skip }, { kind: 'status', status: 429, retryAfter: 20 })
    const changing = (async () => {
      for (const status of ['ready', 'in_progress', 'in_review', 'in_progress', 'done']) {
        // a person changes 60 a minute at most
        for (let from = 0; from < items.length; from += 50) {
          w.clock.now += 60_000
          const answers = await Promise.all(items.slice(from, from + 50).map((key, i) => patch(key, { title: `${status} ${from + i + 1}`, status })))
          expect(answers.every((a) => a.status === 200)).toBe(true)
        }
      }
    })()
    const seen: string[][] = keys.map(() => [])
    while ((await Promise.race([changing.then(() => 'over'), Bun.sleep(1).then(() => 'on')])) === 'on') await settle()
    await settle()
    await minutes(id, 1)
    for (const x of cloud.writes) if (x.what === 'move') seen[keys.indexOf(x.key)]!.push(x.said)
    expect(keys.filter((k, i) => cloud.see(k).status !== 'Done' || cloud.see(k).title !== `done ${i + 1}`)).toEqual([])
    // never back: To Do, In Progress, Done
    const rank = ['To Do', 'In Progress', 'Done']
    expect(seen.filter((moves) => moves.some((m, i) => i > 0 && rank.indexOf(m) < rank.indexOf(moves[i - 1]!)))).toEqual([])
    expect(seen.every((moves) => moves.at(-1) === 'Done')).toBe(true)
    // somebody's comment is on none of them: nobody changed anything in Jira
    expect(cloud.writes.filter((x) => x.what === 'comment')).toEqual([])
    expect((await settings(id)).sending).toMatchObject({ waiting: 0, problem: null })
    expect(sends.get({ result: 'failed' })).toBe(failed)
  }, 180_000)
})

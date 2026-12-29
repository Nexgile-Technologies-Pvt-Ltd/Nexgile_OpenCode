/** Linear against its made-up copy: the common list, and what only Linear has. */
import { describe, expect, test } from 'bun:test'
import { linearKey } from '../../../../../../../infra/dev/fake-apps.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import { deskTests } from './desk-tests.ts'
import { madeUpWorld, MINUTE } from './world.ts'

const FAILS = 'ENG-2'
const issue = (state: any, key: string) => state.issues.find((one: any) => one.issue === key)

describe('the common list', () => {
  deskTests({
    app: 'linear', service: 'linear', secret: linearKey('eddie'), account: 'Eddie Editor', searchKnowsMs: 2 * MINUTE, changesSay: 'mutation',
    find: (words) => ['find-issues', { words, team: 'ENG' }],
    oneMore: (title) => ['issue', { title, team: 'ENG' }],
    named: ({ title }) => String(title),
    make: (title) => ['make-issue', { team: 'ENG', title }],
    number: 'issue',
    count: (state, title) => state.issues.filter((one: any) => one.title === title).length,
    read: () => ['read-issue', { issue: FAILS }],
    change: () => ['change-issue', { issue: FAILS, priority: 'low' }],
    meddle: (apps) => apps.do('linear', 'change', { issue: FAILS, title: 'It is gone.' }),
    holdsVersion: true,
    answer: (_, text) => ['write-comment', { issue: FAILS, text }],
    sentOut: (state) => issue(state, FAILS).comments.map((one: any) => one.body),
    tricky: ['vip OR payment', 'team:PAY', 'Salaries of January', 'payments "zebra', '-zebra payments zebra'],
  })
})

describe('only Linear', () => {
  const world = madeUpWorld({ app: 'linear', service: 'linear', secretOf: linearKey, person: 'eddie', changesSay: 'mutation' })
  const { read, answered, done, good, notDone, notRead, lost, later, state, entries, write } = world
  const there = (key: string) => issue(state(), key)

  describe('a new issue', () => {
    test('has everything that was given, and its text comes back as it was written', async () => {
      const text = '# Printers\n\nThe new ones are **here**.\n\n- Laser 300\n- Ink 20\n\n| Floor | Count |\n| --- | --- |\n| 2 | 4 |\n\n```ts\nconst a = "[Mia](mention:mia)"\n```\n\nAsk [Mia](mention:MEMBER@acme.test).'
      const made = await done('make-issue', { team: 'engineering', title: ' New printers ', text, state: 'in progress', labels: ['feature', 'area/invoices', 'customer: kunde gmbh'], assignee: '@Mia', priority: 'high', estimate: 4, due: '2027-05-01', project: 'pay with an invoice', cycle: 'Spring', parent: 'eng-1' })
      expect(made).toEqual({ issue: 'ENG-4', link: 'https://linear.app/acme/issue/ENG-4/new-printers' })
      expect(there('ENG-4')).toMatchObject({ title: 'New printers', state: 'In Progress', labels: ['Feature', 'Invoices', 'Customer: Kunde GmbH'], assignee: 'mia', by: 'eddie', priority: 2, estimate: 3, due: '2027-05-01', project: 'Pay with an invoice', cycle: 13, parent: 'ENG-1' })
      expect(there('ENG-4').text).toContain('Ask https://linear.app/acme/profiles/mia.')
      expect(there('ENG-4').text).toContain('const a = "[Mia](mention:mia)"')
      const back = await read('read-issue', { issue: 'ENG-4' })
      expect(back.text).toBe(text.replace('- Laser', '* Laser').replace('- Ink', '* Ink').replace('[Mia](mention:MEMBER@acme.test)', '[@mia](mention:mia)'))
      expect(back).toMatchObject({ team: 'ENG', stage: 'doing', author: 'eddie', assigneeName: 'Mia Member', priority: 'high', cycle: 13, parent: 'ENG-1', isInTrash: false })
    })
    test('that names something that is not there is told what is there, before anything is made', async () => {
      for (const [input, words] of [
        [{ labels: ['Checkuot', 'Bug'] }, /"Checkuot" in the team ENG.*"Checkout"/], [{ labels: ['Area'] }, /group of labels/], [{ labels: ['On call'] }, /"On call"/], [{ state: 'Doing' }, /"Backlog", "Todo", "In Progress"/], [{ state: 'Waiting' }, /"Waiting" in the team ENG/],
        [{ project: 'New salaries' }, /no project "New salaries"/], [{ cycle: '99' }, /"current" or "next"/], [{ assignee: 'otto' }, /nobody called "otto"/], [{ text: 'Hello [Zoe](mention:zoe)' }, /nobody called "zoe"/], [{ parent: 'one' }, /"parent".*ENG-12/],
      ] as Array<[JsonObject, RegExp]>) await notDone('make-issue', { team: 'ENG', title: 'x', ...input }, words)
      await notDone('make-issue', { team: 'PAY', title: 'x' }, /no team "PAY".*"ENG", "OPS"|no team "PAY".*"OPS", "ENG"/)
      await notDone('make-issue', { team: 'ENG', title: 'x', parent: 'PAY-1' }, /./, 'not_found')
      expect(there('ENG-4')).toBeUndefined()
    }, 30_000)
    test('is there once, whatever becomes of the answer, and whoever has put it away since then', async () => {
      const { found, again } = await lost('make-issue', { team: 'ENG', title: 'Once' })
      expect(found).toMatchObject({ kind: 'found', times: 1, output: { issue: 'ENG-4' } })
      // it has gone to another team, and into the trash
      await world.apps.do('linear', 'change', { issue: 'ENG-4', team: 'OPS' })
      expect(await again()).toMatchObject({ kind: 'found', output: { issue: 'OPS-2' } })
      await world.apps.do('linear', 'delete', { issue: 'OPS-2' })
      expect(await again()).toMatchObject({ kind: 'found', output: { issue: 'OPS-2' } })
      // the same call arrives two times on the way, and only the second answer comes back: it says that the number is taken
      world.apps.fault({ fault: 'twice', service: 'linear', says: 'mutation' })
      expect(await done('make-issue', { team: 'ENG', title: 'Twice' })).toMatchObject({ issue: 'ENG-5' })
      expect(state().issues.filter((one: any) => one.title === 'Twice')).toHaveLength(1)
    })
    test('of the least goes to the first state of the team, and a team is found by its key first', async () => {
      expect(await done('make-issue', { team: 'OPS', title: 'Least' })).toMatchObject({ issue: 'OPS-2' })
      expect(await read('read-issue', { issue: 'OPS-2' })).toMatchObject({ state: 'Triage', stage: 'triage', text: null, assignee: null, cycle: null, labels: [], priority: 'none' })
    })
  })

  describe('a change', () => {
    test('touches only what is named, and empties what is null', async () => {
      const before = there(FAILS)
      await done('change-issue', { issue: FAILS, title: 'It fails' })
      expect(there(FAILS)).toEqual({ ...before, title: 'It fails' })
      await done('change-issue', { issue: FAILS, assignee: null, due: null, estimate: null, project: null, cycle: null, parent: null, labels: [], priority: 'none', text: null })
      expect(there(FAILS)).toMatchObject({ title: 'It fails', text: null, assignee: null, due: null, estimate: null, project: null, cycle: null, parent: null, labels: [], priority: 0 })
      expect(await read('read-issue', { issue: FAILS })).toMatchObject({ text: null, assignee: null, assigneeName: null, due: null, parent: null })
    })
    test('adds to the text, and does not lose what is there', async () => {
      const before = there(FAILS).text as string
      await done('change-issue', { issue: FAILS, addText: '- Adam has **called**, [Adam](mention:adam).' })
      expect(there(FAILS).text).toBe(`${before.trimEnd()}\n\n* Adam has **called**, https://linear.app/acme/profiles/adam.`)
      const { found, again } = await lost('change-issue', { issue: FAILS, addText: '- Only *once*' })
      expect(found).toMatchObject({ kind: 'found', times: 1 })
      expect(there(FAILS).text.match(/once/g)).toHaveLength(1)
      // the text is another one now, so nobody can say that it is there
      await world.apps.do('linear', 'change', { issue: FAILS, text: 'Mia wrote this.' })
      expect(await again()).toMatchObject({ kind: 'not_found' })
    })
    test('of labels adds and takes away, and a new one of a group takes the place of the one before', async () => {
      const { notes } = await good('change-issue', { issue: FAILS, addLabels: ['Invoices', 'feature'], removeLabels: ['BUG', 'not there'] })
      expect(there(FAILS).labels.toSorted()).toEqual(['Feature', 'Invoices'])
      expect(notes!.join()).toContain('"Checkout"')
      await notDone('change-issue', { issue: FAILS, labels: ['Bug'], addLabels: ['Feature'] }, /not both/)
      await notDone('change-issue', { issue: FAILS, labels: ['Checkout', 'Invoices'] }, /exclusive|Validation/, 'server_refused')
    })
    test('to another team gives it a new key, and it is still found with the one before', async () => {
      expect(await done('change-issue', { issue: FAILS, team: 'ops', labels: ['On call'] })).toEqual({ issue: 'OPS-2' })
      expect(await read('read-issue', { issue: FAILS })).toMatchObject({ issue: 'OPS-2', team: 'OPS', state: 'Todo', labels: ['On call'] })
      const { found } = await lost('change-issue', { issue: 'ENG-3', team: 'OPS' })
      expect(found).toMatchObject({ kind: 'found', output: { issue: 'OPS-3' } })
    })
    test('of the size says which one Linear has taken, and finds it again after a lost answer', async () => {
      const { notes, output } = await good('change-issue', { issue: FAILS, estimate: 11 })
      expect([output, notes!.join()]).toEqual([{ issue: FAILS }, expect.stringContaining('nearest one: 13')])
      expect((await lost('change-issue', { issue: FAILS, estimate: 7 })).found).toMatchObject({ kind: 'found' })
      expect(there(FAILS).estimate).toBe(8)
    })
    test('of somebody else in between is kept', async () => {
      for (const [action, input] of [['change-issue', { issue: FAILS, text: 'Eddie wrote this.' }], ['delete-issue', { issue: FAILS }]] as const) {
        const { version } = await answered('read-issue', { issue: FAILS })
        later(2_000)
        await world.apps.do('linear', 'change', { issue: FAILS, person: 'mia', title: `Mia was faster than ${action}` })
        await notDone(action, input, /Read it again/, 'version_changed', { expectVersion: version })
      }
    })
    test('that says nothing, or two things at once, is not sent', async () => {
      await notDone('change-issue', { issue: FAILS }, /Say what to change/)
      await notDone('change-issue', { issue: FAILS, addLabels: [] }, /Say what to change/)
      await notDone('change-issue', { issue: FAILS, text: 'a', addText: 'b' }, /not both/)
      await notDone('change-issue', { issue: 'ENG 2', title: 'x' }, /ENG-12/)
      await notDone('change-issue', { issue: 'ENG-1', parent: FAILS }, /./, 'server_refused')
    })
    test('of the state goes into every state of the team, and says which ones there are', async () => {
      expect(await done('move-issue', { issue: FAILS, to: 'in review' })).toEqual({ state: 'In Review', stage: 'doing' })
      expect((await lost('move-issue', { issue: FAILS, to: 'Done' })).found).toMatchObject({ kind: 'found', output: { state: 'Done', stage: 'done' } })
      expect(await read('read-issue', { issue: FAILS })).toMatchObject({ state: 'Done', closedAt: '2027-03-31T09:00:00.000Z' })
      await notDone('move-issue', { issue: FAILS, to: 'Ready' }, /no state "Ready" in the team ENG.*"In Review"/)
      await world.apps.do('linear', 'state', { team: 'ENG', name: 'Todo', to: 'Ready' })
      expect(await done('move-issue', { issue: FAILS, to: 'Ready' })).toEqual({ state: 'Ready', stage: 'open' })
      // nothing to do is done
      expect(await done('move-issue', { issue: FAILS, to: 'ready' })).toEqual({ state: 'Ready', stage: 'open' })
    })
    test('puts an issue into the trash and takes it out again', async () => {
      expect((await lost('delete-issue', { issue: 'ENG-3' })).found).toMatchObject({ kind: 'found' })
      expect(await read('read-issue', { issue: 'ENG-3' })).toMatchObject({ isInTrash: true })
      expect((await read<any[]>('find-issues', { team: 'ENG' })).map((one) => one.issue)).not.toContain('ENG-3')
      expect((await lost('restore-issue', { issue: 'ENG-3' })).found).toMatchObject({ kind: 'found' })
      expect(there('ENG-3').in_trash).toBe(false)
    })
  })

  describe('comments, links and relations', () => {
    test('all comments are read, however many there are, the oldest or the newest first', async () => {
      for (let more = 0; more < 230; more++) {
        later(10)
        await world.apps.do('linear', 'comment', { issue: 'ENG-3', text: `Number ${more}` })
      }
      const all = await read<any[]>('read-comments', { issue: 'ENG-3' }, { limit: 500 })
      expect(all.map((one) => one.text)).toEqual(Array.from({ length: 230 }, (_, at) => `Number ${at}`))
      const newest = await answered('read-comments', { issue: 'ENG-3', newestFirst: true }, { limit: 40 })
      expect((newest.output as any[]).map((one) => one.text)).toEqual(Array.from({ length: 40 }, (_, at) => `Number ${229 - at}`))
      expect(newest.more).toBeTrue()
    }, 30_000)
    test('an answer stands in the thread of the comment, also when that is an answer itself', async () => {
      const [first, second] = await read<any[]>('read-comments', { issue: FAILS })
      expect([second.answerTo, second.text]).toEqual([first.comment, 'Only with a card, [@eddie](mention:eddie)?'])
      await done('write-comment', { issue: FAILS, text: 'Yes, [@Adam Admin](mention:adam).', answerTo: second.comment })
      expect(there(FAILS).comments.at(-1)).toMatchObject({ parent: first.comment, body: 'Yes, https://linear.app/acme/profiles/adam.', by: 'eddie' })
      await notDone('write-comment', { issue: 'ENG-3', text: 'x', answerTo: first.comment }, /another issue/)
      await notDone('write-comment', { issue: FAILS, text: 'x', answerTo: '7c1a4f5e-0000-4000-8000-000000000000' }, /no comment/)
      await notDone('write-comment', { issue: FAILS, text: 'x', answerTo: 'first' }, /number of one that was read/)
    })
    test('the same words are said twice when two cases say them, and once when one case is not sure', async () => {
      await done('write-comment', { issue: FAILS, text: 'Done.' })
      expect((await lost('write-comment', { issue: FAILS, text: 'Done.' })).found).toMatchObject({ kind: 'found', times: 1 })
      expect(there(FAILS).comments.filter((one: any) => one.body === 'Done.')).toHaveLength(2)
    })
    test('a comment of ours is deleted, and one of somebody else is not', async () => {
      const { comment } = await done('write-comment', { issue: FAILS, text: 'A mistake' })
      expect((await lost('delete-comment', { comment })).found).toMatchObject({ kind: 'found' })
      await notDone('delete-comment', { comment }, /no comment with this number/)
      const [first] = there(FAILS).comments
      await notDone('delete-comment', { comment: first.id }, /Only the author/, 'not_allowed')
    })
    test('a link is added once, and one that somebody else has added stays what it is', async () => {
      const link = 'https://desk.acme.test/tickets/12?a=1&b=2'
      const { found } = await lost('add-link', { issue: FAILS, link, title: 'Ticket 12' })
      expect(found).toMatchObject({ kind: 'found', times: 1 })
      expect(there(FAILS).links.map((one: any) => one.title)).toEqual(['Incident 7', 'Ticket 12'])
      await notDone('add-link', { issue: FAILS, link: 'https://status.acme.test/incidents/7', title: 'Mine' }, /already/)
      const { number } = (found as unknown as { output: { number: string } }).output
      expect((await lost('remove-link', { number })).found).toMatchObject({ kind: 'found' })
      await notDone('remove-link', { number }, /any more/)
    })
    test('a relation is seen from both sides, and ends', async () => {
      const { relation } = await done('relate-issues', { issue: 'ENG-1', kind: 'blocked_by', to: 'ENG-3' })
      expect((await read('read-issue', { issue: 'ENG-1' })).relations).toMatchObject([{ relation, kind: 'blocked_by', issue: 'ENG-3' }])
      expect((await read('read-issue', { issue: 'ENG-3' })).relations).toContainEqual({ relation, kind: 'blocks', issue: 'ENG-1', title: 'Payments for shops', state: 'In Progress' })
      await notDone('relate-issues', { issue: 'ENG-3', kind: 'blocks', to: 'ENG-1' }, /already/)
      await notDone('relate-issues', { issue: 'ENG-3', kind: 'related', to: 'eng-3' }, /itself/)
      expect((await lost('unrelate-issues', { issue: 'ENG-1', relation })).found).toMatchObject({ kind: 'found' })
      await notDone('unrelate-issues', { issue: 'ENG-1', relation }, /any more/)
      expect((await lost('relate-issues', { issue: 'ENG-1', kind: 'duplicate', to: 'ENG-3' })).found).toMatchObject({ kind: 'found' })
      expect(there('ENG-1').state).toBe('Duplicate')
    })
  })

  describe('a question', () => {
    const keys = async (input: JsonObject) => (await read<any[]>('find-issues', input)).map((one) => one.issue)
    test('takes every field together, and each alone', async () => {
      for (const [input, wanted] of [
        [{}, ['OPS-1', 'ENG-2', 'ENG-3', 'ENG-1']], [{ team: 'ENG', stage: ['open'] }, ['ENG-2']], [{ stage: ['done', 'doing'] }, ['ENG-3', 'ENG-1']], [{ state: 'todo' }, ['ENG-2']], [{ state: 'Todo', stage: ['done'] }, []], [{ assignee: 'Mia Member' }, ['ENG-2', 'ENG-3']],
        [{ author: 'member@globex.test' }, ['OPS-1']], [{ labels: ['Bug', 'Checkout'] }, ['ENG-2']], [{ labels: ['Bug', 'Feature'] }, []], [{ cycle: 'current' }, ['ENG-2']], [{ cycle: '13' }, []], [{ project: 'Pay with an invoice' }, ['ENG-1']], [{ parent: 'ENG-1' }, ['ENG-2']], [{ dueBefore: '2027-04-14' }, []], [{ dueBefore: '2027-04-15' }, ['ENG-2']],
        [{ madeSince: '2027-03-20T00:00:00Z' }, ['OPS-1']], [{ priority: 'urgent', assignee: 'mia', words: 'error 500' }, ['ENG-2']], [{ words: 'too', team: 'ENG' }, ['ENG-2']],
      ] as Array<[JsonObject, string[]]>) expect({ input, found: await keys(input) }).toEqual({ input, found: wanted })
    }, 30_000)
    test('about something that is not there says so, and does not find everything', async () => {
      await notRead('find-issues', { state: 'Doing' }, /no state "Doing"/)
      await notRead('find-issues', { labels: ['nothing'] }, /no label "nothing"/)
      await notRead('find-issues', { team: 'SALES' }, /no team "SALES"/)
      await notRead('find-issues', { assignee: 'zoe' }, /nobody called/)
      await notRead('find-issues', { parent: 'ENG-99' }, /./, 'not_found')
    })
    test('finds what somebody has who is not there any more, and gives them nothing new', async () => {
      await world.apps.do('linear', 'member', { person: 'mia', has_left: true })
      expect(await keys({ assignee: 'mia' })).toEqual(['ENG-2', 'ENG-3'])
      await notDone('change-issue', { issue: 'ENG-1', assignee: 'mia' }, /nobody called "mia"/)
      expect(await read<any[]>('find-people', { words: 'mia' })).toEqual([])
    })
    test('sees only what the account sees', async () => {
      expect(await keys({ words: 'salaries' })).toEqual([])
      await notRead('read-issue', { issue: 'PAY-1' }, /./, 'not_found')
      expect((await read<any[]>('find-teams', {})).map((one) => one.team).toSorted()).toEqual(['ENG', 'OPS'])
      world.as('olivia')
      expect(await keys({ words: 'salaries' })).toEqual(['PAY-1'])
      expect(await read('find-teams', { words: 'pay' })).toMatchObject([{ team: 'PAY', isPrivate: true }])
      expect((await read<any[]>('find-people', { team: 'PAY' })).map((one) => one.person).toSorted()).toEqual(['adam', 'olivia'])
    }, 30_000)
    test('goes on over many pages', async () => {
      for (let more = 0; more < 230; more++) await world.apps.do('linear', 'issue', { title: `One of many ${more}`, team: 'OPS' })
      const all = await answered('find-issues', { team: 'OPS' }, { limit: 500 })
      expect([(all.output as any[]).length, all.more]).toEqual([231, false])
      const some = await answered('find-issues', { team: 'OPS' }, { limit: 120 })
      expect([(some.output as any[]).length, some.more]).toEqual([120, true])
      world.apps.fault({ fault: 'small_pages', service: 'linear', size: 7, times: 1_000 })
      expect((await answered('find-issues', { team: 'OPS' }, { limit: 500 })).output).toHaveLength(231)
    }, 30_000)
    test('of a team tells what an issue there can have, and of a file its bytes', async () => {
      expect(await read('read-team', { team: 'Operations' })).toMatchObject({ team: 'OPS', estimates: null, cycles: [], states: [{ state: 'Triage', stage: 'triage' }, { state: 'Backlog' }, { state: 'Todo' }, { state: 'Waiting' }, { state: 'Done' }, { state: 'Canceled' }] })
      const team = await read('read-team', { team: 'ENG' })
      expect(team.labels.map((one: any) => [one.group, one.label]).toSorted()).toEqual([[null, 'Bug'], [null, 'Customer: Kunde GmbH'], [null, 'Feature'], ['Area', 'Checkout'], ['Area', 'Invoices']])
      expect([team.projects, team.cycles.map((one: any) => [one.cycle, one.isCurrent]).toSorted()]).toEqual([['Pay with an invoice'], [[12, true], [13, false]]])
      const [link] = /https:\/\/uploads[^)]+/.exec((await read('read-issue', { issue: FAILS })).text)!
      expect(await read('read-file', { link })).toMatchObject({ name: 'error.png', bytes: 70 })
      expect(await read('read-file', { link, name: 'page.png' })).toMatchObject({ name: 'page.png' })
      for (const wrong of ['https://uploads.linear.app.evil.test/a/b', 'https://uploads.linear.app/', 'http://uploads.linear.app/a/b', 'https://uploads.linear.app/a?b=c']) await notRead('read-file', { link: wrong }, /address of a file|names no file/)
      await notRead('read-file', { link: 'https://uploads.linear.app/a/../b' }, /./)
      await notRead('read-file', { link: `${link}0` }, /./, 'not_found')
    })
  })

  describe('a start', () => {
    test('hears of what others did, and of nothing that this account did itself', async () => {
      later(5 * MINUTE)
      await done('make-issue', { team: 'ENG', title: 'By the agent' })
      await done('change-issue', { issue: 'ENG-3', title: 'Changed by the agent' })
      await done('write-comment', { issue: 'ENG-3', text: 'By the agent' })
      await done('move-issue', { issue: 'ENG-1', to: 'Done' })
      const { apps } = world
      await apps.do('linear', 'issue', { title: 'By Mia', person: 'mia', team: 'OPS' })
      await apps.do('linear', 'comment', { issue: FAILS, text: 'By Mia, https://linear.app/acme/profiles/eddie', person: 'mia' })
      await apps.do('linear', 'change', { issue: FAILS, person: 'mia', state: 'In Review', priority: 3, labels: ['Bug', 'Invoices'], assignee: null })
      expect((await entries('issue-made')).map((one) => one.title)).toEqual(['By Mia'])
      expect((await entries('issue-made', { team: 'ENG', alsoOwn: true })).map((one) => one.title)).toEqual(['By the agent'])
      expect(await entries('comment-written')).toMatchObject([{ issue: FAILS, team: 'ENG', by: 'mia', text: 'By Mia, [@eddie](mention:eddie)' }])
      expect(await entries('comment-written', { team: 'OPS' })).toEqual([])
      expect(await entries('issue-moved')).toMatchObject([{ issue: FAILS, from: 'Todo', state: 'In Review', stage: 'doing', by: 'mia' }])
      expect(await entries('issue-moved', { state: 'Done' })).toEqual([])
      expect(await entries('issue-moved', { stage: 'done', alsoOwn: true })).toMatchObject([{ issue: 'ENG-1', state: 'Done' }])
      const [change, ...rest] = await entries('issue-changed')
      expect([rest, change.changes]).toEqual([[], [{ field: 'assignee', from: 'mia', to: null }, { field: 'priority', from: 'urgent', to: 'medium' }, { field: 'labels', from: 'Checkout', to: null }, { field: 'labels', from: null, to: 'Invoices' }]])
      expect(await entries('issue-changed', { alsoOwn: true, team: 'ENG' })).toHaveLength(2)
    }, 30_000)
    test('names each change once, also of an issue that went to another team in between', async () => {
      const { apps } = world
      await apps.do('linear', 'issue', { title: 'Wanders', person: 'mia' })
      const name = async () => ((await world.happened('issue-made', {})) as unknown as { entries: Array<{ name: string }> }).entries.map((one) => one.name)
      const [first] = await name()
      await apps.do('linear', 'change', { issue: 'ENG-4', person: 'mia', team: 'OPS' })
      expect(await name()).toEqual([first!])
    })
    test('misses nothing of an issue that was changed very often, and of many issues', async () => {
      for (let more = 0; more < 130; more++) {
        later(2_000)
        await world.apps.do('linear', 'change', { issue: FAILS, person: 'mia', title: `Name ${more}` })
      }
      for (let more = 0; more < 45; more++) await world.apps.do('linear', 'issue', { title: `Many ${more}`, person: 'mia' })
      const all = await entries('issue-changed')
      expect(new Set(all.map((one) => one.changes[0].to)).size).toBe(130)
      expect(await entries('issue-made')).toHaveLength(45)
    }, 30_000)
  })

  test('a program that has signed in for itself has no name that somebody can call, and does not start itself', async () => {
    const form = new URLSearchParams({ grant_type: 'client_credentials', client_id: 'made-up-linear-app', client_secret: 'made-up-linear-secret', scope: 'read,write' })
    const answer = await (await fetch(`${world.apps.url}/api.linear.app/oauth/token`, { method: 'POST', body: form })).json() as { access_token: string; scope: string }
    expect(answer.scope).toBe('read write')
    const { createAppConnector } = await import('../../index.ts')
    const { attemptOf } = await import('@nexgile/agent-connectors/testing')
    const connector = createAppConnector({ now: () => world.time, connectionOf: async () => ({ settings: { app: 'linear', sign_in: { program: { client_id: 'made-up-linear-app' } }, made_up: world.apps.url }, secret: 'made-up-linear-secret' }) })
    expect(await connector.account('office', 'mine', null)).toMatchObject({ ok: true, name: 'Acme Agents' })
    expect(await connector.write(world.call('make-issue', { team: 'ENG', title: 'From the app' }, { attemptId: attemptOf(9, world.time) }))).toMatchObject({ kind: 'done', output: { issue: 'ENG-4' } })
    expect(await read('read-issue', { issue: 'ENG-4' })).toMatchObject({ author: null, authorName: 'Acme Agents' })
    const made = async (chosen: JsonObject) => (await connector.happened({ areaId: 'office', connection: 'mine', app: 'linear', start: 'issue-made', version: '1', chosen, since: new Date(world.time.getTime() - MINUTE), until: world.time, limit: 10, timeoutMs: 9_000 } as never) as unknown as { entries: unknown[] }).entries.length
    expect([await made({}), await made({ alsoOwn: true })]).toEqual([0, 1])
  })

  test('too many calls in an hour wait as long as Linear says', async () => {
    const asked = { method: 'POST', headers: { authorization: linearKey('eddie'), 'content-type': 'application/json' }, body: JSON.stringify({ query: '{ viewer { id } }' }) }
    for (let left = 2_500; left > 0; left -= 100) await Promise.all(Array.from({ length: 100 }, () => fetch(`${world.apps.url}/api.linear.app/graphql`, asked)))
    expect(await write('move-issue', { issue: FAILS, to: 'Done' })).toMatchObject({ code: 'too_many_calls' })
    expect(there(FAILS).state).toBe('Todo')
  }, 30_000)
})

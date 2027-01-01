/**
 * DOR-7 (#2312) against PostgreSQL, the made-up Jiras and the made-up runner: a ticket is assigned to the agent, or a comment mentions it, and
 * everything that follows stands in the ticket. The same for Jira Cloud and Data Center.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { assign, close, comment, commentsOf, fresh, jiraText, lastThread, later, open, ours, P, report, results, runs, says, shop, T, w } from './world.ts'

setDefaultTimeout(60_000)
beforeAll(() => open('agents'), 120_000)
afterAll(close)
beforeEach(fresh)

const PLAN = [{ text: 'Build the reminder', state: 'now' as const }, { text: 'Send it an hour after the cart is left', state: 'waits' as const }, { text: 'Add tests', state: 'waits' as const }]

for (const of of ['cloud', 'own'] as const) {
  describe(of === 'cloud' ? 'Jira Cloud' : 'Jira Data Center', () => {
    test('assigned: it says so, shows its plan, asks, takes the answer from a comment, and ends with the report and the pull request', async () => {
      const s = await shop({ of })
      const key = s.p.addTicket({ title: 'Remind people of a cart they left', text: jiraText('Send one mail when a cart was left.', 'Not to guests.'), by: s.ann })
      await comment(s, key, 'Marketing asked for this twice.', s.stranger)
      await assign(s, key, s.agent)

      const [run, ...more] = await runs()
      expect(more).toEqual([])
      expect(run).toMatchObject({ how: 'assigned', state: 'working', round: 1, asked_by: P.editor.userId, acts_for: P.editor.userId, title: `${key}: Remind people of a cart they left`, thread_state: 'working' })
      const start = T.starts.at(-1)!
      expect(start).toMatchObject({ door: 'ticket', from: key, person: { id: P.editor.userId }, repository: T.repos.app.name, openPullRequest: true, tellPlan: true, permissionMode: 'guarded' })
      expect(start.url).toEndWith(`/browse/${key}`)
      expect(start.task).toStartWith(`The ticket ${key} was assigned to you. Do the work that it describes.`)
      const along = JSON.stringify(start)
      for (const words of ['Send one mail when a cart was left.', 'Not to guests.', 'Marketing asked for this twice.']) expect(along).toContain(words)
      // one comment, with the way to the thread
      expect(ours(s, key)).toHaveLength(1)
      expect(ours(s, key)[0]).toContain('I work on this.')
      expect(JSON.stringify(s.jira.commentsOf(key).at(-1)!.text)).toContain('/agents/w/')

      await says({ plan: PLAN })
      await later(6 * 60_000)
      expect(ours(s, key)).toHaveLength(1)
      for (const words of ['Working', 'Build the reminder', 'Add tests', 'Step 1 of 3']) expect(ours(s, key)[0]).toContain(words)

      await says(report('The mail is ready.', 'blocked', { text: 'After how long is a cart left: one hour or one day?', suggestions: ['One hour', 'One day'] }))
      expect(ours(s, key)).toHaveLength(2)
      expect(ours(s, key)[1]).toContain('After how long is a cart left: one hour or one day?')
      expect(ours(s, key)[0]).toContain('I have a question: see my comment below.')

      await comment(s, key, 'One hour, please.')
      expect(lastThread().told.at(-1)).toBe('One hour, please.')
      expect(ours(s, key)).toHaveLength(2)

      await says({ plan: PLAN.map((p) => ({ ...p, state: 'done' as const })) })
      await says({ ...report('Carts are reminded after one hour. Guests get no mail.'), pr: { number: 512, url: `https://github.com/${T.repos.app.name}/pull/512`, state: 'open', checks: 'passing' } as never })
      await later(2 * 60_000)
      const all = ours(s, key)
      expect(all).toHaveLength(3)
      expect(all[0]).toContain('3 of 3 steps done')
      expect(all[0]).toContain('Finished')
      expect(all[2]).toContain('Carts are reminded after one hour. Guests get no mail.')
      expect(all[2]).toContain('#512')
      expect(JSON.stringify(s.jira.commentsOf(key).at(-1)!.text)).toContain('/pull/512')
      expect((await runs()).map((r) => [r.state, r.thread_state])).toEqual([['ended', 'finished']])
      expect(await results()).toEqual(['assignee: started', 'comment: told'])
    })

    test('mentioned in a ticket that somebody else works on: it works on that, and the assignee stays', async () => {
      const s = await shop({ of })
      const key = s.p.addTicket({ title: 'The total is wrong', assignee: s.stranger, by: s.stranger })
      await comment(s, key, ['', s.agent, ' add a test for a cart with a voucher'])
      const [run] = await runs()
      expect(run).toMatchObject({ how: 'mentioned', state: 'working', asked_by: P.editor.userId })
      expect(T.starts.at(-1)!.task).toContain('add a test for a cart with a voucher')
      expect(T.starts.at(-1)!.task).not.toContain('Nexgile Writer')
      expect(s.jira.see(key).assignee).toBe(s.stranger.name)
      expect(ours(s, key)[0]).toContain('I work on this.')
      expect(commentsOf(s, key)).toHaveLength(2)

      // it changed nothing: its answer waits for no pull request, and does not speak of one
      const asked = w.clock.now
      const { lastReport, ...over } = report('Such a test is there already.')
      await says({ ...over, lastReport: { ...lastReport!, report: { ...lastReport!.report, appChecks: [{ kind: 'no_change', note: 'Its folder holds no change.' }] } } })
      expect(w.clock.now - asked).toBeLessThan(10_000)
      expect(ours(s, key)).toHaveLength(2)
      expect(ours(s, key)[0]).toContain('Finished')
      expect(ours(s, key)[1]).toContain('Such a test is there already.')
      expect(ours(s, key)[1]).not.toContain('pull request')

      // the same when its runner has put the thread away, because nothing of it is left to look at
      await comment(s, key, ['', s.agent, ' and for two vouchers?'])
      const again = w.clock.now
      await says(report('That one too.'))
      expect(ours(s, key)).toHaveLength(3)
      await says({ resolvedAt: new Date(w.clock.now).toISOString() })
      expect(w.clock.now - again).toBeLessThan(10_000)
      expect(ours(s, key)).toHaveLength(4)
      expect(ours(s, key)[3]).toContain('That one too.')
      expect(ours(s, key)[3]).not.toContain('pull request')
    })
  })
}

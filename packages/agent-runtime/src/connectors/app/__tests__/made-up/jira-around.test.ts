/** What stands around an issue in Jira: links, pages, hours, whoever watches, and a notice (ACT-4, #2138). */
import { describe, expect, test } from 'bun:test'
import { JIRAS, jiraWorld } from './jira-world.ts'
import { MINUTE } from './world.ts'

describe.each(JIRAS)('$app', (kind) => {
  const { isCloud } = kind
  const world = jiraWorld(kind)
  const { read, done, notDone, does, who, issue, state, shown, write, call, fault, untilDone, later } = world

  describe('links', () => {
    test('two issues are linked in the words that people read, from both sides, and never twice in the same way', async () => {
      const kinds = await read('list-kinds-of-link', {})
      expect(kinds).toContainEqual({ kind: 'Blocks', relation: 'blocks', otherWay: 'is blocked by' })
      const made = await done('link-issues', { issue: 'PAY-1', relation: 'is blocked by', other: 'PAY-4' })
      expect(made).toMatchObject({ issue: 'PAY-1', relation: 'is blocked by', other: 'PAY-4', isNew: true })
      expect(await done('link-issues', { issue: 'PAY-1', relation: 'Is Blocked By', other: 'PAY-4' })).toEqual({ ...made, isNew: false })
      // the same link, said from the other side
      expect(await done('link-issues', { issue: 'PAY-4', relation: 'blocks', other: 'PAY-1' })).toMatchObject({ link: made.link, isNew: false })
      // the other way round it is another link
      expect((await done('link-issues', { issue: 'PAY-4', relation: 'is blocked by', other: 'PAY-1' })).isNew).toBe(true)
      expect((await read('read-links', { issue: 'PAY-1' })).links.map((one: any) => [one.relation, one.issue]).toSorted()).toEqual([['blocks', 'PAY-4'], ['is blocked by', 'PAY-4']])
      expect(await done('remove-link', { issue: 'PAY-1', link: made.link })).toEqual({})
      await notDone('remove-link', { issue: 'PAY-1', link: made.link }, /has no link/)
    })
    test('five runs that link the same two at once make one link', async () => {
      const all = await Promise.all(Array.from({ length: 5 }, () => write('link-issues', { issue: 'PAY-1', relation: 'relates to', other: 'PAY-4' })))
      expect(all.map(({ kind: end }) => end)).toEqual(Array(5).fill('done'))
      expect((await read('read-links', { issue: 'PAY-1' })).links).toHaveLength(1)
    })
    test('a link that Jira does not have, one with itself, and one to an issue that nobody sees change nothing', async () => {
      await notDone('link-issues', { issue: 'PAY-1', relation: 'destroys', other: 'PAY-2' }, /no link "destroys" here\. It has: .*"blocks", "is blocked by"/)
      await notDone('link-issues', { issue: 'PAY-1', relation: 'blocks', other: 'PAY-1' }, /with itself/)
      await notDone('link-issues', { issue: 'PAY-1', relation: 'blocks', other: 'STAFF-1' }, /./, 'not_found')
      await does('turned_off', { what: ['links'] })
      await notDone('link-issues', { issue: 'PAY-1', relation: 'blocks', other: 'PAY-2' }, /linking is currently disabled/, 'server_refused')
    })
    test('a page outside stands there once, with new words when it is linked again', async () => {
      const page = { issue: 'PAY-2', url: 'https://docs.acme.test/payments', title: 'How a payment is made' }
      const made = await done('link-page', page)
      expect(made.isNew).toBe(true)
      expect(await done('link-page', { ...page, title: 'Payments', about: 'Every bank' })).toMatchObject({ link: made.link, title: 'Payments', isNew: false })
      expect((await read('read-links', { issue: 'PAY-2' })).pages).toEqual([{ link: made.link, relation: null, title: 'Payments', url: page.url, about: 'Every bank' }])
      // what the call does not name stays
      await done('link-page', { ...page, title: 'Payments again', relation: 'explained in' })
      await done('link-page', { ...page, title: 'Payments' })
      expect((await read('read-links', { issue: 'PAY-2' })).pages).toEqual([{ link: made.link, relation: 'explained in', title: 'Payments', url: page.url, about: 'Every bank' }])
      await notDone('link-page', { ...page, url: 'javascript:alert(1)' }, /whole address/)
      expect(await done('remove-link', { issue: 'PAY-2', link: made.link })).toEqual({})
      expect((await read('read-links', { issue: 'PAY-2' })).pages).toEqual([])
    })
  })

  describe('hours', () => {
    test('are written as people write them, with the day and the time zone of the person', async () => {
      const at = { issue: 'PAY-2', startedAt: '2027-03-29T08:00:00Z' }
      for (const [time, minutes] of [['2h 30m', 150], ['2h30m', 150], ['90m', 90], ['1.5h', 90], ['1,5 h', 90], ['1d', 480], ['1w 1d', 2_880]] as const) expect([time, (await done('write-work-log', { ...at, time })).minutes]).toEqual([time, minutes])
      for (const time of ['', '2', '2 hours of work', '-1h', '0m', '1h 1h', '2:30']) await notDone('write-work-log', { ...at, time }, /"time" has to be|least/)
      // a day has no hour: it begins there where the person of the account lives
      const { startedAt } = await done('write-work-log', { issue: 'PAY-2', time: '1h', day: '2027-03-30' })
      // nine in the morning in Berlin, two days after its clocks were changed
      expect(startedAt).toBe('2027-03-30T07:00:00.000Z')
    })
    test('without a time they end now, and that is the moment of the first call also when it has to go again', async () => {
      const began = new Date(world.time.getTime() - 60 * MINUTE).toISOString()
      const wants = call('write-work-log', { issue: 'PAY-2', time: '1h' })
      fault({ fault: 'error_500', method: 'POST', path: '/worklog', times: 1 })
      expect((await world.connector.write(wants)).kind).toBe('not_known')
      later(5 * MINUTE)
      expect((await untilDone(wants)).outcome.output.startedAt).toBe(began)
    })
    test('of one day are found, and only the own ones change and go', async () => {
      const mine = await done('write-work-log', { issue: 'PAY-2', time: '1h', startedAt: '2027-03-29T08:00:00Z', text: 'Mine **alone**' })
      const { work } = await does('log_work', { issue: 'PAY-2', minutes: 30, text: 'Theirs', person: 'eddie' })
      expect((await read('read-work-logs', { issue: 'PAY-2' })).map((one: any) => [one.byName, one.minutes]).toSorted()).toEqual([['Eddie Editor', 30], ['Mia Member', 60]])
      expect((await read('read-work-logs', { issue: 'PAY-2', since: '2027-03-29T00:00:00Z', until: '2027-03-30T00:00:00Z' })).map((one: any) => one.log)).toEqual([mine.log])
      await notDone('change-work-log', { issue: 'PAY-2', log: String(work), time: '8h' }, /of somebody else/, 'not_allowed')
      await notDone('delete-work-log', { issue: 'PAY-2', log: String(work) }, /of somebody else/, 'not_allowed')
      const changed = await done('change-work-log', { issue: 'PAY-2', log: mine.log, time: '3h', text: 'Longer' })
      expect(changed).toMatchObject({ minutes: 180, text: 'Longer', startedAt: '2027-03-29T08:00:00.000Z', before: { minutes: 60 } })
      await notDone('change-work-log', { issue: 'PAY-2', log: mine.log }, /nothing here does/)
      expect(await done('delete-work-log', { issue: 'PAY-2', log: mine.log })).toEqual({})
      await does('turned_off', { what: ['work'] })
      expect((await write('write-work-log', { issue: 'PAY-2', time: '1h' })).kind).toBe('refused')
    })
  })

  describe('people', () => {
    test('watch an issue once, and somebody who may not see it does not', async () => {
      const editor = await who('editor')
      await done('add-watcher', { issue: 'PAY-2', person: 'editor@acme.test' })
      expect(await done('add-watcher', { issue: 'PAY-2', person: editor })).toEqual({ issue: 'PAY-2', person: editor })
      const { count, watchers } = await read('list-watchers', { issue: 'PAY-2' })
      expect([count, watchers.filter((one: any) => one.name === 'Eddie Editor').length]).toEqual([watchers.length, 1])
      await done('remove-watcher', { issue: 'PAY-2', person: editor })
      expect(state().watchers['PAY-2']).not.toContain('Eddie Editor')
      await notDone('add-watcher', { issue: 'PAY-2', person: 'nobody@acme.test' }, /knows nobody/)
    })
    test('get a notice after a yes that names them all, once, and it says when mail is off', async () => {
      const wants = { issue: 'PAY-2', text: 'It is repaired.\nPlease look at it.', to: ['reporter', 'watchers'], people: ['editor@acme.test'] }
      expect(JSON.stringify(await shown('tell-about-issue', wants))).toContain('Eddie Editor')
      const told = await done('tell-about-issue', wants)
      expect(told.people).toContain('Eddie Editor')
      expect(state().notices).toHaveLength(1)
      expect(state().notices[0]).toMatchObject({ issue: 'PAY-2', text: wants.text })
      await notDone('tell-about-issue', { issue: 'PAY-2', text: 'x' }, /who hears of it/)
      await does('turned_off', { what: ['mail'] })
      expect((await write('tell-about-issue', wants)).kind).toBe('refused')
      expect(state().notices).toHaveLength(1)
    })
  })
  test('the issue itself is as it was', async () => {
    const before = JSON.stringify([issue('PAY-2').title, issue('PAY-2').state])
    await done('link-page', { issue: 'PAY-2', url: 'https://docs.acme.test/x', title: isCloud ? 'Cloud' : 'Own' })
    expect(JSON.stringify([issue('PAY-2').title, issue('PAY-2').state])).toBe(before)
  })
})

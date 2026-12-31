/** Projects, versions and fifty issues at once in Jira, and the fields that a company has made (ACT-4, #2138). */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { JIRAS, jiraWorld } from './jira-world.ts'
import { MINUTE } from './world.ts'

const story = (place: number, more: object = {}) => ({ kind: 'Story', title: `Story ${place}`, ...more })

describe.each(JIRAS)('$app', (kind) => {
  const world = jiraWorld(kind)
  /** Olivia administers this Jira. */
  const boss = jiraWorld(kind, { person: 'olivia' })
  const { read, done, notDone, notRead, does, who, issue, state, version, write, untilDone, later, call, fault, inOneRun } = world
  const titled = (words: string) => state().issues.filter((one: any) => one.title.startsWith(words))

  describe('fifty issues at once', () => {
    test('three that cannot be made are named with their reason, the others are there, and the second try makes only the three', async () => {
      const wrong: Record<number, object> = { 7: { kind: 'Feature' }, 21: { labels: ['two words'] }, 50: { parent: 'PAY-999' } }
      const all = Array.from({ length: 50 }, (_, place) => story(place + 1, wrong[place + 1]))
      const run = inOneRun()
      const make = async (issues: object[]) => {
        const outcome = await run('make-issues', { project: 'PAY', issues } as unknown as JsonObject)
        if (outcome.kind !== 'done') throw new Error(JSON.stringify(outcome))
        return outcome.output as any
      }
      const first = await make(all)
      expect([first.made, first.there, first.refused]).toEqual([47, 0, 3])
      const refused = first.issues.filter((one: any) => one.issue === null)
      expect(refused.map((one: any) => one.number)).toEqual([7, 21, 50])
      for (const [index, words] of [/no type "Feature"/, /no space/, /^parent: Could not find issue/].entries()) expect(refused[index].reason).toMatch(words)
      expect(titled('Story ')).toHaveLength(47)
      // the agent corrects the three and sends the whole list once more
      const second = await make(all.map((_, place) => story(place + 1)))
      expect([second.made, second.there, second.refused]).toEqual([3, 47, 0])
      expect(second.issues.filter((one: any) => one.isNew).map((one: any) => one.number)).toEqual([7, 21, 50])
      expect(new Set(second.issues.map((one: any) => one.issue)).size).toBe(50)
      expect(titled('Story ')).toHaveLength(50)
    })
    test('two of the same in one list are two, and none is made when none of them can be', async () => {
      const { made, issues } = await done('make-issues', { project: 'PAY', issues: [story(1), story(1)] })
      expect([made, new Set(issues.map((one: any) => one.issue)).size]).toEqual([2, 2])
      // the same run asks for a third one: the two that are there are found again, each as itself
      const run = inOneRun()
      const three = async (count: number) => ((await run('make-issues', { project: 'PAY', issues: Array.from({ length: count }, () => story(9)) })) as { output: any }).output
      expect((await three(2)).made).toBe(2)
      const again = await three(3)
      expect([again.made, again.there, new Set(again.issues.map((one: any) => one.issue)).size]).toEqual([1, 2, 3])
      await notDone('make-issues', { project: 'PAY', issues: [story(2, { kind: 'Feature' }), story(3, { labels: ['a b'] })] }, /None of them can be made\. 1\. "Story 2": .*2\. "Story 3": /)
      await notDone('make-issues', { project: 'PAY', issues: Array.from({ length: 51 }, (_, place) => story(place)) }, /./)
      expect(titled('Story ')).toHaveLength(5)
    })
    test('an answer that is lost fifty times leaves each issue there once', async () => {
      for (let round = 1; round <= 50; round++) {
        const issues = [story(1, { title: `Round ${round}: a` }), story(2, { title: `Round ${round}: b` })]
        // every second time Jira has done nothing, and in the others it has made them
        fault({ fault: round % 2 === 0 ? 'error_500' : 'lost_answer', method: 'POST', path: '/issue/bulk', times: 1 })
        const { outcome } = await untilDone(call('make-issues', { project: 'PAY', issues }))
        expect([round, outcome.kind, (outcome.output as any).issues.length]).toEqual([round, 'done', 2])
        expect(titled(`Round ${round}: `)).toHaveLength(2)
      }
      expect(titled('Round ')).toHaveLength(100)
    }, 60_000)
  })

  describe('the fields of a company', () => {
    test('are taken by the name that people see, and each kind is checked before anything is sent', async () => {
      const fields: JsonObject[] = [{ field: 'Severity', value: 'Critical' }, { field: 'machine', value: 'Printer / Ink' }, { field: 'Reviewer', value: 'editor@acme.test' }, { field: 'Regions', values: ['Nord', 'Süd'] }]
      const { issues } = await done('make-issues', { project: 'PAY', issues: [{ kind: 'Bug', title: 'With all', fields }] })
      expect(issues[0].reason).toBeNull()
      const stored = JSON.stringify(issue(issues[0].issue))
      for (const word of ['Critical', 'Ink', 'Nord', 'Süd']) expect(stored).toContain(word)
      const wrong: Array<[JsonObject, RegExp]> = [
        [{ field: 'Severity', value: 'Terrible' }, /"Severity" has to be one of "Low"/], [{ field: 'Colour', value: 'red' }, /no field "Colour"/], [{ field: 'Severity', values: ['Low', 'High'] }, /takes one value/],
        [{ field: 'Regions', values: ['Nord', 'Mars'] }, /"Regions" has to be/], [{ field: 'Severity' }, /Say what stands in "Severity"/], [{ field: 'Priority', value: 'High' }, /stands in "priority" here/],
      ]
      const all = await write('make-issues', { project: 'PAY', issues: wrong.slice(0, 5).map(([field], place) => ({ kind: 'Bug', title: `Wrong ${place + 1}`, fields: [field] })) })
      const { code, message } = all as { code: string; message: string }
      expect([code, message]).toEqual(['bad_input', expect.stringContaining('None of them can be made') as unknown as string])
      for (const [index, [, words]] of wrong.slice(0, 5).entries()) expect(message.split(/ (?=\d\. "Wrong)/)[index + 1]).toMatch(words)
      await notDone('make-issues', { project: 'PAY', issues: [{ kind: 'Bug', title: 'x', fields: [wrong[5]![0]] }] }, wrong[5]![1])
      expect(titled('Wrong')).toEqual([])
    })
    test('that a type needs are named with their choices', async () => {
      const { made, issues } = await done('make-issues', { project: 'HELP', issues: [{ kind: 'Incident', title: 'Without' }, { kind: 'Incident', title: 'With', fields: [{ field: 'Urgency', value: 'Today' }] }] })
      expect(made).toBe(1)
      expect(issues[0].reason).toMatch(/needs "Urgency", one of "Today", "This week"/)
      expect(issue(issues[1].issue).title).toBe('With')
    })
  })

  describe('versions', () => {
    test('are made, changed, released with what is open in the next one, and opened again', async () => {
      const made = await done('make-version', { project: 'PAY', name: '1.2', about: 'Cards', startsOn: '2027-04-15', releasesOn: '2027-05-14' })
      expect(made).toMatchObject({ project: 'PAY', name: '1.2', state: 'open', isLate: false })
      await notDone('make-version', { project: 'PAY', name: ' 1.2 ' }, /has a version "1\.2" already/)
      await notDone('make-version', { project: 'PAY', name: '1.3', startsOn: '2027-05-15', releasesOn: '2027-05-14' }, /has to come before/)
      const released = await done('release-version', { project: 'PAY', version: '1.1', day: '2027-03-30', openTo: '1.2' })
      expect(released).toMatchObject({ name: '1.1', releasedOn: '2027-03-30', movedTo: '1.2' })
      expect(released.open.map((one: any) => one.issue).toSorted()).toEqual(['PAY-2', 'PAY-3'])
      expect((await read('list-versions', { project: 'PAY', state: 'released' })).map((one: any) => one.name)).toContain('1.1')
      // it is over, and says since when
      await notDone('release-version', { project: 'PAY', version: '1.1' }, /released already, on 2027-03-30/)
      expect(await done('reopen-version', { project: 'PAY', version: '1.1' })).toMatchObject({ name: '1.1' })
      expect(await done('change-version', { project: 'PAY', version: '1.1', isArchived: true })).toMatchObject({ state: 'archived', before: { state: 'open' } })
      await notDone('release-version', { project: 'PAY', version: '1.1' }, /put away/)
      await notDone('release-version', { project: 'PAY', version: '9.9' }, /no "9\.9" among the versions/)
      expect(await version('1.2')).toBe(made.version)
      // what was open really stands in the next one, which nobody has to believe the answer for
      later(MINUTE)
      const next = await done('release-version', { project: 'PAY', version: '1.2', day: '2027-05-14' })
      expect([next.open.map((one: any) => one.issue).toSorted(), next.movedTo]).toEqual([['PAY-2', 'PAY-3'], null])
    })
    test('a start tells once that one was released', async () => {
      const look = world.looking('version-released', { project: 'PAY' })
      expect(await look()).toEqual([])
      await does('version', { project: 'PAY', name: '1.1', released: true, day: '2027-03-30' })
      later(MINUTE)
      expect((await look()).map((one) => one.name)).toEqual(['1.1'])
      expect(await look()).toEqual([])
    })
  })

  describe('projects', () => {
    test('what a project has is read in its own words, also in one that a team manages', async () => {
      expect((await read('list-kinds-of-issue', { project: 'PAY' })).map((one: any) => one.kind)).toEqual(expect.arrayContaining(['Epic', 'Story', 'Bug', 'Task']))
      expect((await read('list-states', { project: 'PAY', kind: 'Bug' })).map((one: any) => one.state)).toEqual(expect.arrayContaining(['To Do', 'In Progress', 'Done']))
      expect((await read('list-components', { project: 'PAY' })).map((one: any) => one.component)).toEqual(expect.arrayContaining(['Invoices', 'Checkout']))
      expect((await read('list-results', {})).map((one: any) => one.result)).toContain('Done')
      await notRead('list-states', { project: 'PAY', kind: 'Feature' }, /no type "Feature"/)
      await notRead('list-versions', { project: 'STAFF' }, /./, 'not_found')
    })
    test('only an administrator makes one, and nobody makes a second one with the same key', async () => {
      await notDone('make-project', { project: 'SHOP', name: 'Shop', kind: 'scrum' }, /administer/, 'not_allowed')
      const lead = await boss.who('editor')
      const made = await boss.done('make-project', { project: 'SHOP', name: 'Shop', kind: 'scrum', about: 'All that we sell', lead })
      expect(made).toMatchObject({ project: 'SHOP', name: 'Shop', about: 'All that we sell', lead, leadName: 'Eddie Editor' })
      await boss.notDone('make-project', { project: 'SHOP', name: 'Shop two', kind: 'kanban' }, /is a project "SHOP" already/)
      await boss.notDone('make-project', { project: 'shop-2', name: 'Shop two', kind: 'kanban' }, /key of the new project/)
      await boss.notDone('make-project', { project: 'SHOPB', name: 'Shop two', kind: 'a zoo' }, /no such kind of project here\. There is /)
      expect(await boss.done('change-project', { project: 'SHOP', name: 'Shops', newIssuesGoTo: 'lead' })).toMatchObject({ name: 'Shops', newIssuesGoTo: 'lead', lead, before: { name: 'Shop' } })
    })
  })

  test('the time zone and the words of a person do not change what is stored', async () => {
    const { issues } = await done('make-issues', { project: 'PAY', issues: [story(1, { due: '2027-04-30', assignee: await who('member'), text: '**Now**' })] })
    expect(issue(issues[0].issue)).toMatchObject({ due: '2027-04-30' })
    expect((await write('make-issues', { project: 'NOPE', issues: [story(1)] })).kind).toBe('refused')
  })
})

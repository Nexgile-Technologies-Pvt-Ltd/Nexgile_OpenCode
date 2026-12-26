/** SGN-4.2: the sums of a programme, the page the numbers write by themselves, and what a page may not say. */
import { describe, expect, test } from 'bun:test'
import { addNumbers, itemsInAll, knownNumbers, linkTargets, noNumbers, unknownNumbers, unprovenSentences, weekText, type ProjectNumbers, type WeekNumbers } from '../programme-week.ts'

const numbers = (n: Partial<{ approved: number; phases: number; points: number; done: number; blocked: number; canceled: number; failed: number; tests: number; late: number }>): ProjectNumbers => ({
  phases: { approved: n.approved ?? 0, total: n.phases ?? 0 },
  openPoints: n.points ?? 0,
  items: { backlog: 1, ready: 0, blocked: n.blocked ?? 0, in_progress: 2, in_review: 0, done: n.done ?? 0, canceled: n.canceled ?? 0 },
  tests: { failed: n.failed ?? 0, total: n.tests ?? 0 },
  lateRequests: n.late ?? 0,
})
const PAY = { id: 'p1', name: 'Payments', numbers: numbers({ approved: 3, phases: 9, points: 4, done: 12, blocked: 2, canceled: 5, failed: 1, tests: 30, late: 0 }) }
const TAX = { id: 'p2', name: 'Tax 2027 [old]', numbers: numbers({ approved: 1, phases: 1, points: 1, done: 0, tests: 1, failed: 0, late: 1 }) }
const week = (projects: WeekNumbers['projects'], over: Partial<WeekNumbers> = {}): WeekNumbers => ({ projects, silent: 0, releases: [], ...over })
const page = (now: WeekNumbers, before: WeekNumbers | null = null) =>
  weekText({ now, before: before && { numbers: before, day: '16 December 2026' }, projectHref: (id) => `/o/a/specs/T/programme#${id}`, releaseHref: (id) => `/o/a/specs/T/programme/releases/${id}` })

describe('sums', () => {
  test('of nothing is nothing, of several is each number added, and nothing given is changed', () => {
    expect(addNumbers([])).toEqual(noNumbers())
    const before = structuredClone(PAY.numbers)
    expect(addNumbers([PAY.numbers, TAX.numbers, PAY.numbers])).toEqual({
      phases: { approved: 7, total: 19 },
      openPoints: 9,
      items: { backlog: 3, ready: 0, blocked: 4, in_progress: 6, in_review: 0, done: 24, canceled: 10 },
      tests: { failed: 2, total: 61 },
      lateRequests: 1,
    })
    expect(PAY.numbers).toEqual(before)
  })

  test('canceled items are no work that is left or done', () => {
    expect(itemsInAll(PAY.numbers)).toBe(17)
  })
})

describe('the page the numbers write', () => {
  test('the first one: the sum, each project with a link, the releases, and no word of a change', () => {
    const text = page(week([PAY, TAX], { silent: 1, releases: [{ id: 'r1', name: 'June', date: '2027-06-01', ready: 1, projects: 3 }] }))
    expect(text).toContain('2 projects publish their numbers. Together: 4 of 10 phases approved, 5 open points, 12 of 20 work items done, 2 blocked, 1 of 31 tests failed, 1 late dependency.')
    expect(text).toContain('- [Payments](/o/a/specs/T/programme#p1): 3 of 9 phases approved, 4 open points, 12 of 17 work items done, 2 blocked, 1 of 30 tests failed, 0 late dependencies.')
    expect(text).toContain('- [Tax 2027 \\[old\\]](/o/a/specs/T/programme#p2): 1 of 1 phase approved, 1 open point,')
    expect(text).toContain('1 project keeps its numbers to itself and is not counted.')
    expect(text).toContain('- [June](/o/a/specs/T/programme/releases/r1), planned for 2027-06-01: 1 of 3 projects are ready.')
    expect(text).not.toContain('since')
  })

  test('the next one says what changed, up and down, and nothing where nothing did', () => {
    const old = { ...PAY, numbers: numbers({ approved: 1, phases: 9, points: 6, done: 12, blocked: 0, failed: 1, tests: 28, late: 0 }) }
    const text = page(week([PAY, TAX]), week([old, TAX]))
    expect(text).toContain('[Payments](/o/a/specs/T/programme#p1): 3 of 9 phases approved (+2), 4 open points (-2), 12 of 17 work items done, 2 blocked (+2), 1 of 30 tests failed, 0 late dependencies.')
    expect(text).toContain('Together: 4 of 10 phases approved (+2), 5 open points (-2)')
    expect(text).toContain('The changes in brackets are those since 16 December 2026.')
  })

  test('a project that joined or left makes no change of the sum', () => {
    expect(page(week([PAY, TAX]), week([PAY]))).toContain('Together: 4 of 10 phases approved, 5 open points')
    expect(page(week([PAY, TAX]), week([PAY]))).toContain('1 late dependency, new on this page.')
    expect(page(week([PAY]), week([PAY, TAX]))).toContain('Together: 3 of 9 phases approved, 4 open points')
  })

  test('what it writes, it may say: every sentence proven, every number known', () => {
    const old = { ...PAY, numbers: numbers({ approved: 1, phases: 9, points: 60 }) }
    for (const [now, before] of [
      [week([]), null],
      [week([], { silent: 3 }), week([PAY])],
      [week([PAY, TAX], { silent: 2, releases: [{ id: 'r1', name: 'June 2027', date: '2027-06-01', ready: 0, projects: 4 }] }), null],
      [week([PAY, TAX]), week([old, TAX], { releases: [{ id: 'r1', name: 'June 2027', date: null, ready: 4, projects: 4 }] })],
    ] as const) {
      const text = page(now, before)
      expect(unprovenSentences(text)).toEqual([])
      expect(unknownNumbers(text, knownNumbers(now, before), ['Payments', 'Tax 2027 [old]', 'June 2027'])).toEqual([])
    }
  })
})

describe('sentences without a number or a link', () => {
  test('are found in paragraphs, items and quotes, each as it is written', () => {
    const text = [
      '# Weekly state',
      '',
      '4 points are open. Everything is on track! We go on,',
      'as planned.',
      '',
      '- Payments is late.',
      '- [Payments](/x) is late.',
      '1. The bank said no.',
      '> Nobody knows why.',
      '',
      '## Is this fine?',
    ].join('\n')
    expect(unprovenSentences(text)).toEqual(['Everything is on track!', 'We go on, as planned.', 'Payments is late.', 'The bank said no.', 'Nobody knows why.', 'Is this fine?'])
  })

  test('a list mark, an address and a heading prove nothing; numbers of other scripts and tables are fine', () => {
    expect(unprovenSentences('12. It is fine.')).toEqual(['It is fine.'])
    expect(unprovenSentences('See https://example.com/a.b?c=d. ٣ نقاط مفتوحة.')).toEqual([])
    expect(unprovenSentences('| Project | State |\n| --- | --- |\n| Payments | good |\n\n---\n\n***')).toEqual([])
    expect(unprovenSentences('Everything is **fine**, see [the list](/o/a/b.c(d)/e). It is.')).toEqual(['It is.'])
    // a sentence does not pass for the number or the link the next one begins with
    expect(unprovenSentences('The team did well. 1 test failed.')).toEqual(['The team did well.'])
    expect(unprovenSentences('All is well! [Payments](../a) has news. "Good." 3 are open.')).toEqual(['All is well!', '"Good."'])
    expect(unprovenSentences('It took approx. 3 days, i.e. 2 more than No. 4, and ca. 5 before.')).toEqual([])
    expect(unprovenSentences('Good. '.repeat(50))).toHaveLength(20)
  })
})

test('where links lead', () => {
  expect(linkTargets('[a](/o/a/specs/T) and [b](<https://x.test/y> "t"), ![c](/d.png), <https://z.test> https://q.test/1')).toEqual(['/o/a/specs/T', 'https://x.test/y', '/d.png', 'https://z.test', 'https://q.test/1'])
})

describe('numbers nobody counted', () => {
  const now = week([PAY, TAX], { silent: 1, releases: [{ id: 'r1', name: 'June', date: null, ready: 1, projects: 3 }] })
  const before = week([{ ...PAY, numbers: numbers({ approved: 1, phases: 9, points: 11 }) }])
  const unknown = (text: string) => unknownNumbers(text, knownNumbers(now, before), ['Payments', 'Tax 2027 [old]', 'Phase 88'])

  test('counted now, counted then, the difference, a share and how many projects are known', () => {
    expect(unknown('4 points are open, 7 fewer than the 11 of last week. 33% of the phases of Payments are approved, 2 more. 3 projects.')).toEqual([])
    expect(unknown('41 points are open, 99% done and 1,250 tests.')).toEqual(['41', '99%', '1250'])
    expect(unknown('41 and 41 again.')).toEqual(['41'])
  })

  test('dates, keys, list marks, addresses and names are none', () => {
    expect(unknown('43. On 2027-01-05, 23 December 2026, March 31, 2027 and in May 2028: [PAY-912](/o/a/45) of Tax 2027 \\[old\\], OP-77 and Phase 88.')).toEqual([])
    expect(unknown('Tax 2028 is new.')).toEqual(['2028'])
  })

  test('a part has to be the part of its whole: 0 was counted and 10 too, but not 0 of 10', () => {
    // both together: 4 of 10 phases approved, 1 of 31 tests failed, 12 of 20 work items done
    expect(unknown('0 of 10 phases are approved.')).toEqual(['0 of 10 phases'])
    expect(unknown('**0** of the **10** phases are approved, 4 of 31 tests failed, 4 of 10 work items are done.')).toEqual(['0 of 10 phases', '4 of 31 tests', '4 of 10 work items'])
    expect(unknown('4 of 10 phases are approved, 6 of the 10 phases are not, 1 of 9 phases was last week. 1 of 31 tests failed, 30 of 31 test cases did not.')).toEqual([])
    expect(unknown('12 of 20 work items are done, 6 of 20 work items are in progress or blocked, 0 of 3 work items of Tax 2027 [old] are done.')).toEqual([])
    expect(unknown('41 of 10 phases')).toEqual(['41'])
  })
})

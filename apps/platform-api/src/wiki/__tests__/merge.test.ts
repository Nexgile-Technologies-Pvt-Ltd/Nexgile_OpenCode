import { describe, expect, test } from 'bun:test'
import type { SectionChange } from '../changes.ts'
import type { KeptLines } from '../lines.ts'
import { atCommit, changedByPerson, isSamePage, partsAnew, rangeAfter, wholeAnew, type MergeSection } from '../merge.ts'

const AT = new Date('2027-01-05T10:00:00Z')
const LATER = new Date('2027-01-06T10:00:00Z')
const line = (path: string, from: number, to = from): KeptLines => ({ path, from, to, blob: 'b', print: 'p' })
const agent = (heading: string, body = `${heading} text`): MergeSection => ({ id: heading, heading, body, lines: [], byHand: false, writtenBy: null, writtenAt: AT, isRemoved: false, look: null })
const person = (heading: string, over: Partial<MergeSection> = {}): MergeSection => ({ ...agent(heading, `${heading} by hand`), byHand: true, writtenBy: 'eddie', ...over })
const fresh = (heading: string, body = `${heading} new`) => ({ heading, body, lines: [line('n.ts', 1)] })
const shape = (sections: readonly MergeSection[]) => sections.map((s) => `${s.heading}${s.byHand ? '*' : ''}${s.isRemoved ? '-' : ''}: ${s.body}`)

describe('the lines of a part at a new commit', () => {
  const change = (over: Partial<SectionChange>): SectionChange => ({ id: 'x', lines: [], moved: [], changed: [], stale: over.changed ?? [], offer: null, ...over })
  const commit = { sha: 'c2', before: 'c1', at: LATER }

  test('moved lines are named anew in the text', () => {
    const section = { ...agent('A', 'It pays [[a.ts:3-5]].'), lines: [line('a.ts', 3, 5)] }
    const now = atCommit(section, change({ lines: [line('a.ts', 7, 9)], moved: [{ from: { path: 'a.ts', from: 3, to: 5 }, to: { path: 'a.ts', from: 7, to: 9 } }] }), commit)
    expect(now).toMatchObject({ body: 'It pays [[a.ts:7-9]].', lines: [{ from: 7, to: 9 }], look: null })
  })

  test('a part of a person whose lines changed wants a look, and keeps them as they were', () => {
    const section = person('A', { body: 'It pays [[a.ts:3-5]].', lines: [line('a.ts', 3, 5)] })
    const now = atCommit(section, change({ changed: [{ path: 'a.ts', from: 3, to: 5 }] }), commit)
    expect(now.look).toEqual({ commit: 'c2', at: LATER, offer: null })
    expect(now.lines).toEqual([{ ...line('a.ts', 3, 5), at: 'c1' }])
    expect(now.body).toBe(section.body)
    // it is asked about once, however often the code changes after that
    const again = atCommit(now, change({ changed: [{ path: 'a.ts', from: 3, to: 5 }] }), { sha: 'c3', before: 'c2', at: new Date() })
    expect(again.look!.commit).toBe('c2')
    expect(again.lines[0]!.at).toBe('c1')
  })

  test('one without lines wants it when somebody says so, one that was taken away never', () => {
    expect(atCommit(person('A'), change({}), commit, true).look).not.toBeNull()
    expect(atCommit(person('A'), change({}), commit).look).toBeNull()
    expect(atCommit(person('A', { isRemoved: true, body: '' }), change({}), commit, true).look).toBeNull()
  })
})

describe('a whole page anew', () => {
  test('parts of a person stay in their place, one that they took away stays away', () => {
    const current = [agent('Intro'), person('Rules'), agent('Pay'), person('Gone', { isRemoved: true, body: '' }), agent('Mail'), person('Notes')]
    const page = wholeAnew(current, [fresh('Intro'), fresh('Gone'), fresh('Pay'), fresh('Refund')], LATER)
    expect(shape(page)).toEqual(['Intro: Intro new', 'Rules*: Rules by hand', 'Gone*-: ', 'Pay: Pay new', 'Notes*: Notes by hand', 'Refund: Refund new'])
  })

  test('the agent never writes a part that a person wrote: its text is an offer when the code changed, else nothing', () => {
    const look = { commit: 'c2', at: AT, offer: null }
    expect(wholeAnew([person('Rules')], [fresh('rules')], LATER)).toEqual([person('Rules')])
    expect(wholeAnew([person('Rules', { look })], [fresh('Rules')], LATER)[0]!.look!.offer!.body).toBe('Rules new')
  })

  test('a part with the same words keeps its address and its time', () => {
    const [kept] = wholeAnew([agent('A', 'same')], [fresh('A', 'same')], LATER)
    expect(kept).toMatchObject({ id: 'A', writtenAt: AT })
    expect(wholeAnew([agent('A', 'old')], [fresh('A', 'new')], LATER)[0]).toMatchObject({ id: 'A', writtenAt: LATER })
  })
})

describe('some parts anew', () => {
  test('only the ones that were asked for change, whatever the answer has', () => {
    const current = [agent('A'), agent('B'), person('C', { look: { commit: 'c2', at: AT, offer: null } }), person('D')]
    const page = partsAnew(current, new Set(['B', 'C']), [fresh('A'), fresh('B'), fresh('C'), fresh('D')], LATER)
    expect(shape(page)).toEqual(['A: A text', 'B: B new', 'C*: C by hand', 'D*: D by hand'])
    expect(page[2]!.look!.offer!.body).toBe('C new')
    expect(page[0]).toBe(current[0]!)
  })

  test('a part with nothing left to say goes, a new one comes last, one with another heading keeps its place', () => {
    const current = [agent('A'), agent('B'), agent('C')]
    expect(shape(partsAnew(current, new Set(['A']), [], LATER))).toEqual(['B: B text', 'C: C text'])
    expect(shape(partsAnew(current, new Set(['A']), [fresh('A'), fresh('New')], LATER))).toEqual(['A: A new', 'B: B text', 'C: C text', 'New: New new'])
    expect(shape(partsAnew(current, new Set(['B']), [fresh('B, but better')], LATER))).toEqual(['A: A text', 'B, but better: B, but better new', 'C: C text'])
  })

  test('nothing new is the same page', () => {
    const current = [agent('A'), person('B')]
    expect(isSamePage(current, partsAnew(current, new Set(['A']), [fresh('A', 'A text')], LATER))).toBe(true)
    expect(isSamePage(current, partsAnew(current, new Set(['A']), [fresh('A')], LATER))).toBe(false)
  })
})

describe('a person changes the page', () => {
  const who = { userId: 'eddie', at: LATER }
  const current = [agent('', 'First.'), agent('Pay'), agent('Mail')]

  test('only the part with other words is theirs', () => {
    const page = changedByPerson(current, [{ heading: '', text: 'First.' }, { heading: 'Pay', text: 'We pay twice.' }, { heading: 'Mail', text: 'Mail  text\n' }], who)
    expect(page.map((s) => [s.heading, s.byHand, s.isNew])).toEqual([['', false, false], ['Pay', true, true], ['Mail', false, false]])
    expect(page[1]).toMatchObject({ id: 'Pay', writtenBy: 'eddie', writtenAt: LATER })
  })

  test('another heading, another order, a new part', () => {
    const page = changedByPerson(current, [{ heading: 'Mail', text: 'Mail text' }, { heading: 'Payment', text: 'Pay text' }, { heading: '', text: 'First.' }, { heading: 'Notes', text: 'x' }], who)
    expect(page.map((s) => [s.id, s.heading, s.byHand])).toEqual([['Mail', 'Mail', false], ['Pay', 'Payment', true], ['', '', false], [page[3]!.id, 'Notes', true]])
  })

  test('a part of the agent that is taken away is remembered, one of a person is gone, and one that comes back is there again', () => {
    const page = changedByPerson([agent('Pay'), person('Notes')], [{ heading: 'Other', text: 'x' }], who)
    expect(shape(page)).toEqual(['Other*: x', 'Pay*-: '])
    expect(shape(changedByPerson(page, [{ heading: 'Other', text: 'x' }, { heading: 'Pay', text: 'back' }], who))).toEqual(['Other*: x', 'Pay*: back'])
  })
})

describe('where changed lines went', () => {
  const before = ['import a', 'export function pay() {', '  ask(1)', '  wait()', '}', 'export function end() {']
  test('between the lines around them that are still there', () => {
    expect(rangeAfter({ from: 2, to: 5 }, before, ['// new', 'import a', 'export function pay() {', '  ask(2)', '  log()', '  wait()', '}', 'export function end() {'])).toEqual({ from: 3, to: 7 })
    expect(rangeAfter({ from: 3, to: 3 }, before, before.map((l) => l.replace('ask(1)', 'ask(9)')))).toEqual({ from: 3, to: 3 })
    expect(rangeAfter({ from: 1, to: 6 }, before, ['other'])).toEqual({ from: 1, to: 1 })
    expect(rangeAfter({ from: 3, to: 3 }, before, ['import a', 'export function pay() {', '  wait()', '}'])).toBeNull()
    expect(rangeAfter({ from: 1, to: 1 }, before, [])).toBeNull()
  })
})

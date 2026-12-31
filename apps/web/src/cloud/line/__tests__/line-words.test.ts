/** TIM-4: the words of the line: the place, why it waits, in about how long it starts. */
import { describe, expect, test } from 'bun:test'
import { en } from '../../../specs/__tests__/fixtures'
import { aboutWords, kindWords, placeWords, sinceWords, startWords, titleWords, waitsAt, waitsOf, whyWords, workPlace, workspaceWords, type Waits } from '../line-words'
import { AT, busy, lineOf, waiting, working } from './fixtures'

const plain = (s: string) => s.replace(/[\u2066-\u2069]/g, '')
const of = (over: Partial<Waits> = {}): Waits => ({ ...waitsOf(lineOf(), waiting()), ...over })

describe('what a card says', () => {
  test('the words of the plan: place, how many are busy, in about how long', () => {
    const waits = of()
    expect(titleWords('request', waits, en, 'en')).toBe('Your request waits in line: place 2')
    expect(titleWords('other', waits, en, 'en')).toBe('Your other request waits in line: place 2')
    expect(whyWords(waits, en, 'en')).toBe('3 of 3 workspaces are busy.')
    expect(startWords(waits, en, 'en')).toBe('It starts by itself, in about 6 minutes.')
    expect(placeWords(waits, en, 'en')).toBe('Place 2 of 2 in line')
  })

  test('why it waits: one workspace, a plan that was lowered, no machine, somebody else first, and what a page does not know', () => {
    expect(whyWords(of({ running: 1, max: 1 }), en, 'en')).toBe('The only workspace is busy.')
    expect(whyWords(of({ running: 3, max: 1 }), en, 'en')).toBe('3 workspaces run, and your plan allows 1 at once.')
    expect(whyWords(of({ reason: 'capacity' }), en, 'en')).toBe('All machines are busy now.')
    expect(whyWords(of({ reason: 'turn' }), en, 'en')).toBe('Requests that came before it go first.')
    expect(whyWords(of({ max: null }), en, 'en')).toBe('All workspaces are busy.')
    expect(whyWords(null, en, 'en')).toBe('All workspaces are busy.')
  })

  test('without a place, as with the switch turned off meanwhile, it still says that it starts by itself', () => {
    expect([titleWords('work', null, en, 'en'), startWords(null, en, 'en')]).toEqual(['This work waits in line', 'It starts by itself.'])
    expect(titleWords('workspace', waitsAt({ id: AT, place: 1, waiting: 4, aboutSeconds: 20 }), en, 'en')).toBe('This workspace waits in line: place 1')
  })

  test('an estimate has no seconds, never says 0 minutes, and is in hours when it is long', () => {
    expect([0, 59].map((s) => startWords(of({ aboutSeconds: s }), en, 'en'))).toEqual(['It starts by itself, in less than a minute.', 'It starts by itself, in less than a minute.'])
    expect([60, 89, 90, 1_800, 5_399, 5_400, 90_000].map((s) => aboutWords(s, 'en'))).toEqual(['1 minute', '1 minute', '2 minutes', '30 minutes', '2 hours', '2 hours', '25 hours'])
    expect(aboutWords(360, 'de')).toBe('6 Minuten')
  })

  test('large numbers are written as the language writes them', () => {
    expect(titleWords('request', of({ place: 1_000 }), en, 'de')).toContain('1.000')
  })
})

describe('what goes on in a workspace', () => {
  const now = Date.parse(AT) + 5 * 60_000
  test('the project, whose it is, and how long it runs; names stand apart', () => {
    expect(workPlace(working({ person: { userId: AT, displayName: 'Mia' } as never }), now, en, 'en').map(plain)).toEqual(['Shop', 'Mia', 'for 5 minutes'])
    expect(workPlace(working({ mine: true }), now, en, 'en').map(plain)).toEqual(['Shop', 'You', 'for 5 minutes'])
    expect(workPlace(working({ project: null }), Date.parse(AT), en, 'en')).toEqual(['started just now'])
    // the clock of this computer is behind
    expect(sinceWords(AT, Date.parse(AT) - 60_000, en, 'en')).toBe('started just now')
  })

  test('a workspace whose work is not told is what it is: rests, works, or somebody has it', () => {
    expect(workspaceWords(busy({ work: [] }), en)).toBe('An agent works')
    expect(workspaceWords(busy({ of: 'build', work: [] }), en)).toBe('An environment is built')
    expect(workspaceWords(busy({ of: 'build', state: 'rests', work: [] }), en)).toBe('An environment is built')
    expect(workspaceWords(busy({ work: [], state: 'rests' }), en)).toBe('Workspace of an agent')
    expect(workspaceWords(busy({ of: 'studio', work: [] }), en)).toBe("Studio's assistant works")
    expect(workspaceWords(busy({ of: 'person', work: [], name: null }), en)).toBe("Somebody's workspace in Cowork")
    expect(workspaceWords(busy({ of: 'person', work: [], name: 'checkout' }), en)).toBe('checkout')
    expect(plain(workspaceWords(busy({ of: 'thread', work: [], name: 'checkout' }), en))).toBe('Machine of a thread in checkout')
    expect(workspaceWords(busy({ of: 'thread', work: [], name: null }), en)).toBe("Machine of a thread in somebody's workspace")
  })

  test('a thread that wants a machine of its own is not called a workspace', () => {
    expect([kindWords('cowork', en, { type: 'thread_machine', workspaceId: AT, machineId: AT }), kindWords('cowork', en, { type: 'workspace', workspaceId: AT })]).toEqual(['Machine of a thread', 'Workspace in Cowork'])
  })

  test('a kind of work that this page does not know yet is work of an agent', () => {
    expect([kindWords('draft', en), kindWords('from-next-year' as never, en)]).toEqual(['Draft', 'Work of an agent'])
  })
})

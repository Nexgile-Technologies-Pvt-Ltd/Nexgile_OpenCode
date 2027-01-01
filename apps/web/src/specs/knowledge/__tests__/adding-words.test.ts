/** EAS-4: what the list says: the state of each file, how many are how far, what needs somebody, and how long it takes. */
import { describe, expect, test } from 'bun:test'
import { PERSONAL_DATA_KINDS, type KnowledgeFile, type KnowledgePersonalData } from '@nexgile/platform-client'
import { en } from '../../__tests__/fixtures'
import { addedOf, countsOf, donePercent, folderWords, headingOf, needGroups, needOf, phaseOf, replacedIn, sampleOf, sharedAbove, stateWords, timeLeft } from '../adding/entry-words'
import type { AddEntry } from '../adding/line'
import { decisionFor } from '../adding/decide-all'
import { knowledgeFile } from './fixtures/adding-server'

let next = 0
const entry = (over: Partial<Omit<AddEntry, 'file'>> & { file?: Partial<KnowledgeFile> | null } = {}): AddEntry => {
  const { file, ...rest } = over
  return { id: ++next, name: 'a.md', path: null, size: 100, state: 'sent', percent: 0, problem: null, refused: null, sameAs: null, isUpdate: false, extent: null, isBeingRead: false, ...rest, file: file === undefined || file === null ? null : knowledgeFile(file) }
}
const words = (e: AddEntry) => {
  const { words: said } = stateWords(e)
  return en(said.key, said.values)
}
const waits = () => entry({ file: { status: 'processing' } })

describe('a file that takes the place of another', () => {
  const both = (e: AddEntry, replaced?: ReadonlySet<number>) => {
    const { phase, words: said, also } = stateWords(e, replaced)
    return [phase, en(said.key, said.values), also && en(also.key, also.values)]
  }
  const extent = { unit: 'words', count: 9 } as const

  test('says that it is a new version, once it is read', () => {
    expect(both(entry({ isUpdate: true, extent, file: { status: 'ready' } }))).toEqual(['done', '9 words', 'a new version of the file with this name'])
    expect(both(entry({ extent, file: { status: 'ready' } }))).toEqual(['done', '9 words', null])
    // what somebody has to do comes first, and what is on its way is not a version yet
    expect(both(entry({ isUpdate: true, file: { status: 'held' } }))[2]).toBeNull()
    expect(both(entry({ isUpdate: true, state: 'sending', percent: 40 }))[2]).toBeNull()
  })

  test('two of one list with the same name: the first says that the later one replaced it, not what the later one holds', () => {
    const file = { id: 'prices', status: 'ready' } as const
    const [first, other, second] = [entry({ extent, file }), entry({ extent, file: { id: 'other', status: 'ready' } }), entry({ isUpdate: true, extent, file })]
    const replaced = replacedIn([first, other, second])
    expect([...replaced]).toEqual([first.id])
    expect(both(first, replaced)).toEqual(['out', 'replaced by a later file with the same name', null])
    expect(both(other, replaced)).toEqual(['done', '9 words', null])
    expect(both(second, replaced)[2]).toBe('a new version of the file with this name')
    // a third one: only the last stands
    const third = entry({ isUpdate: true, file })
    expect([...replacedIn([first, second, third])]).toEqual([first.id, second.id])
    // one that was here already, or was not taken, has no file of its own
    expect(replacedIn([entry({ state: 'same' }), entry({ state: 'refused' }), entry({ state: 'waits' })]).size).toBe(0)
  })
})

describe('beside the title', () => {
  test('all of them while they are added; once it is over only those that arrived', () => {
    const [read, refused, failed, same] = [entry({ file: { status: 'ready' } }), entry({ state: 'refused', refused: { for: 'type' } }), entry({ state: 'failed' }), entry({ state: 'same' })]
    expect(addedOf([read, refused, same, waits()])).toEqual({ isWorking: true, count: 3, bytes: 300 })
    expect(addedOf([read, refused, failed, same])).toEqual({ isWorking: false, count: 1, bytes: 100 })
    expect(addedOf([refused, same])).toEqual({ isWorking: false, count: 0, bytes: 0 })
  })
})

describe('one file', () => {
  test('says how far it is, and what it holds once it is read', () => {
    expect(words(entry({ state: 'looking' }))).toBe('is being looked at')
    expect(words(entry({ state: 'waits' }))).toBe('waits')
    expect(words(entry({ state: 'sending', percent: 40 }))).toBe('40% sent')
    expect(words(entry({ state: 'stopped' }))).toBe('not sent')
    expect(words(entry({ state: 'same' }))).toBe('was here already')
    expect(words(waits())).toBe('waits')
    expect(words(entry({ file: { status: 'processing' }, isBeingRead: true }))).toBe('is being read')
    expect(words(entry({ file: { status: 'ready' } }))).toBe('ready')
    expect(words(entry({ file: { status: 'ready' }, extent: { unit: 'pages', count: 12 } }))).toBe('12 pages')
    expect(words(entry({ file: { status: 'ready' }, extent: { unit: 'words', count: 12_345 } }))).toBe('12,345 words')
    expect(words(entry({ file: { status: 'ready' }, extent: { unit: 'sheets', count: 1 } }))).toBe('1 sheet')
  })

  test('says what it needs, with a reason and what helps', () => {
    const long = (e: AddEntry) => {
      const { long: said } = needOf(e)!
      return en(said.key, said.values)
    }
    const locked = entry({ file: { status: 'failed', failedReason: 'needs_password', name: 'locked.pdf', contentType: 'application/pdf' } })
    expect([phaseOf(locked), words(locked), long(locked)]).toEqual(['need', 'has a password', 'It has a password. Nothing of it was read.'])
    const large = entry({ state: 'refused', size: 61 * 1024 * 1024, refused: { for: 'size', maxBytes: 50 * 1024 * 1024 } })
    expect([words(large), long(large)]).toEqual(['larger than 50 MB', '61 MB, the most is 50 MB. Split it, or add the text of it.'])
    const held = entry({ file: { status: 'held' } })
    expect([words(held), needOf(held)!.kind]).toEqual(['has personal data', 'personal'])
    expect(words(entry({ state: 'refused', refused: { for: 'type' } }))).toBe('of another type')
    expect(words(entry({ state: 'refused', refused: { for: 'empty' } }))).toBe('empty')
    const lost = entry({ state: 'failed', problem: { key: 'specs.knowledge.adding.notArrived' } })
    expect([words(lost), needOf(lost)!.canTryAgain]).toEqual(['was not sent', true])
    const unread = entry({ file: { status: 'failed', failedReason: 'convert_error' } })
    expect([words(unread), needOf(unread)!.canTryAgain]).toEqual(['could not be read', true])
    expect(needOf(waits())).toBeNull()
  })
})

describe('all of them', () => {
  const list = [...Array.from({ length: 57 }, () => entry({ file: { status: 'ready' } })), ...Array.from({ length: 4 }, () => entry({ file: { status: 'processing' }, isBeingRead: true })), ...Array.from({ length: 27 }, waits), entry({ file: { status: 'failed', failedReason: 'needs_password', contentType: 'application/pdf' } }), entry({ state: 'refused', refused: { for: 'size', maxBytes: 50 } }), entry({ state: 'same' })]
  test('are counted as the drawing says, and those that were here already are not', () => {
    expect(countsOf(list)).toMatchObject({ all: 90, done: 57, reading: 4, waits: 27, need: 2, out: 1 })
    const head = headingOf({ entries: list, pause: null })
    expect(en(head.key, head.values)).toBe('Reading 61 of 90')
    expect(donePercent(list)).toBe(Math.floor((59 * 100 + 4 * 75 + 27 * 50) / 90))
  })
  test('the heading says what is going on, from the first look to the end', () => {
    const head = (entries: AddEntry[], pause: 'stopped' | null = null) => {
      const said = headingOf({ entries, pause })
      return en(said.key, said.values)
    }
    expect(head([])).toBe('No file is being added')
    expect(head([entry({ state: 'looking' }), entry({ state: 'looking' })])).toBe('Looking at 2 files')
    expect(head([entry({ state: 'sending', percent: 10 }), entry({ state: 'waits' })])).toBe('Sending 1 of 2')
    expect(head([waits(), waits()])).toBe('Reading 2 of 2')
    expect(head([entry({ file: { status: 'ready' } }), entry({ file: { status: 'ready' } })])).toBe('All 2 files are ready')
    expect(head([entry({ file: { status: 'ready' } }), entry({ file: { status: 'held' } })])).toBe('1 of 2 files are ready')
    expect(head([entry({ file: { status: 'ready' } }), entry({ state: 'stopped' })], 'stopped')).toBe('Stopped: 1 of 2 files are ready')
  })
  test('what needs somebody is in groups: a decision about what is here first, what was not taken last', () => {
    expect(needGroups([...list, entry({ file: { status: 'held' } }), entry({ file: { status: 'held' } })]).map((g) => [g.kind, g.entries.length])).toEqual([['personal', 2], ['password', 1], ['size', 1]])
  })
})

describe('how long it takes', () => {
  test('nobody says it before the pace is known; then the slower of sending and reading counts', () => {
    expect(timeLeft([])).toBeNull()
    expect(timeLeft([{ at: 0, bytesLeft: 100, filesLeft: 10 }, { at: 2_000, bytesLeft: 50, filesLeft: 9 }])).toBeNull()
    expect(timeLeft([{ at: 0, bytesLeft: 100, filesLeft: 10 }, { at: 10_000, bytesLeft: 50, filesLeft: 9 }])).toBe(90_000)
    expect(timeLeft([{ at: 0, bytesLeft: 100, filesLeft: 10 }, { at: 10_000, bytesLeft: 0, filesLeft: 5 }])).toBe(10_000)
    // nothing moved in the last minute
    expect(timeLeft([{ at: 0, bytesLeft: 100, filesLeft: 10 }, { at: 1_000, bytesLeft: 0, filesLeft: 5 }, { at: 100_000, bytesLeft: 0, filesLeft: 5 }])).toBeNull()
  })
  test('a sample counts what is still to be sent and still to be read', () => {
    expect(sampleOf([entry({ state: 'sending', percent: 25 }), entry({ state: 'waits' }), waits(), entry({ file: { status: 'ready' } }), entry({ state: 'same' })], 7)).toEqual({ at: 7, bytesLeft: 175, filesLeft: 3 })
  })
})

describe('one decision for the personal data of many files', () => {
  const policy = (rest: 'ask' | 'delete' | 'allow') => Object.fromEntries(PERSONAL_DATA_KINDS.map((kind) => [kind, rest])) as KnowledgePersonalData['policy']
  const EMAILS = { kind: 'email' as const, count: 3, columns: [], lines: [4] }
  const data = (over: Partial<KnowledgePersonalData> = {}) => ({ version: 2, findings: [EMAILS], policy: policy('ask'), canHide: true, ...over })
  test('is for each file what its own rules allow, with the version that was decided about', () => {
    expect(decisionFor(data(), 'discard', '')).toEqual({ decision: 'discard', version: 2 })
    expect(decisionFor(data(), 'hide', '')).toMatchObject({ decision: 'store', version: 2, hide: ['email'], leaveOut: [] })
    expect(decisionFor(data(), 'keep', 'The customers agreed to it in writing.')).toMatchObject({ decision: 'store', version: 2, hide: [], leaveOut: [], reason: 'The customers agreed to it in writing.' })
  })
  test('is none where it is not possible: nothing can be hidden in a PDF, and to keep them needs a reason', () => {
    expect(decisionFor(data({ canHide: false }), 'hide', '')).toBeNull()
    expect(decisionFor(data(), 'keep', '')).toBeNull()
    expect(decisionFor(data({ canHide: false }), 'discard', '')).not.toBeNull()
  })
})

test('the folder of each file is said without what stands above all of them', () => {
  const said = (paths: string[][]) => paths.map((path) => folderWords(path, sharedAbove(paths)))
  expect(said([['Handbook', 'Contracts'], ['Handbook', 'Mail', '2026'], ['Handbook']])).toEqual(['Contracts', 'Mail / 2026', 'Handbook'])
  // files that were chosen by themselves have none
  expect(said([[], ['Handbook', 'Contracts'], ['Handbook', 'Contracts']])).toEqual(['', 'Contracts', 'Contracts'])
  expect(said([['Handbook', 'Contracts'], ['Forms', 'Contracts']])).toEqual(['Handbook / Contracts', 'Forms / Contracts'])
  expect(said([['Handbook']])).toEqual(['Handbook'])
  expect(said([[], []])).toEqual(['', ''])
})

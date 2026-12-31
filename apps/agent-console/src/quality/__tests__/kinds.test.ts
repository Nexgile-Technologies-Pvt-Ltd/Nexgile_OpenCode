import { describe, expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { kindIn, nounsOf, onlyIn, type Sample, sampleRows, shareText, WORK_KINDS, type WorkKind } from '../kinds.ts'

const sample = (kind: WorkKind, covers: WorkKind[], more: object = {}): Sample => ({ kind, covers, percent: 5, atLeast: 20, ...more }) as unknown as Sample
const rows = (does: WorkKind[], ...samples: Sample[]) => sampleRows({ does, samples }).map(({ kind, isBoth, sample }) => [kind, isBoth, sample?.kind ?? null])

describe('the kind that an address says', () => {
  test('is one of the four, or nobody chose', () => {
    expect(WORK_KINDS.map((kind) => kindIn(new URLSearchParams({ kind })))).toEqual([...WORK_KINDS])
    for (const query of ['', 'kind=', 'kind=Run', 'kind=runs', 'kind=constructor']) expect(kindIn(new URLSearchParams(query))).toBeUndefined()
    expect([onlyIn(new URLSearchParams('only=failed')), onlyIn(new URLSearchParams('only=all'))]).toEqual(['failed', undefined])
  })
})

describe('what is judged of an agent', () => {
  test('runs and answers in one line where the agent does both, and by its name where it does one', () => {
    expect(rows(['run', 'answer'], sample('run', ['run', 'answer']))).toEqual([['run', true, 'run']])
    expect(rows(['run'], sample('run', ['run', 'answer']))).toEqual([['run', false, 'run']])
    expect(rows(['answer'], sample('run', ['run', 'answer']))).toEqual([['answer', false, 'run']])
  })
  test('what is not judged stands there too, and what it does not do any more as long as it is set', () => {
    expect(rows(['answer', 'talk', 'call'], sample('talk', ['talk']))).toEqual([['answer', false, null], ['talk', false, 'talk'], ['call', false, null]])
    expect(rows(['run'], sample('run', ['run', 'answer']), sample('call', ['call']))).toEqual([['run', false, 'run'], ['call', false, 'call']])
    expect(rows([], sample('run', ['run', 'answer']))).toEqual([['run', true, 'run']])
    expect(rows(['run', 'answer'], sample('run', ['run']), sample('answer', ['answer']))).toEqual([['run', false, 'run'], ['answer', false, 'answer']])
  })
})

describe('how much of it', () => {
  const [en, de] = [textsOf('en'), textsOf('de')]
  test('is said with the share, the least, or both', () => {
    expect([[5, 20], [5, 0], [0, 20], [0, 0]].map(([percent, atLeast]) => shareText(en, sample('run', ['run'], { percent, atLeast })))).toEqual(['5%, at least 20', '5%', 'at least 20', 'only with a bad mark or a repair'])
    expect([[5, 20], [5, 0], [0, 20]].map(([percent, atLeast]) => shareText(en, sample('call', ['call'], { percent, atLeast })))).toEqual(['5% of each tool, 20 or more', '5% of each tool', 'each tool, 20 or more'])
    expect(shareText(de, sample('run', ['run'], { percent: 0.5, atLeast: 1000 }))).toMatch(/^0,5.%, mindestens 1\.000$/)
  })
  test('German has two cases for the same word', () => {
    expect([nounsOf(de, 'call'), nounsOf(de, 'call', 1)]).toMatchObject([{ works: 'Aufrufe', ofWorks: 'Aufrufen' }, { works: 'Aufruf' }])
    expect(nounsOf(en, 'talk')).toMatchObject({ works: 'conversations', Works: 'Conversations', ofWorks: 'conversations' })
  })
})

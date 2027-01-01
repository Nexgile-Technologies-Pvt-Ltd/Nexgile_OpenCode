/** DPH-7: the card "6 features have a second page with the same name", its dialog, and the old address of a spec that was joined. */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { FeaturePairs, PAIR_REASONS, PAIR_USES, PlatformApiError, type FeaturePair, type JoinedFeature, type PairReason } from '@nexgile/platform-client'
import { en as t, render, textOf } from '../../__tests__/fixtures'
import { SENTENCE_LIMIT, TITLE_LIMIT } from '../../components/piece-text'
import { movedAddress } from '../moved-address'
import { alongWords, reasonWords, refusedWords } from '../pair-words'
import { canJoin, PairsBody, type PairsViewProps } from '../PairsDialog'
import { REFUSED_MEANWHILE, refusedFor, runEach, type Refused } from '../pairs-run'
import { cardKey, pairsCard } from '../useFeaturePairs'

const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const pair = (n: number, over: Partial<FeaturePair> = {}): FeaturePair => ({
  featureId: id(n), featureName: `part-${n}`, featureTitle: `Part ${n}`, specId: id(100 + n), specSlug: `part-${n}`, specTitle: `Part ${n}`,
  reasons: [], isBegun: false, counts: { requirements: 5, comments: 2, items: 1, tests: 0 }, approval: null, ...over,
})
const joined = (n: number, over: Partial<JoinedFeature> = {}): JoinedFeature => ({
  joinId: id(200 + n), featureId: id(n), featureName: `part-${n}`, featureTitle: `Part ${n}`, specSlug: `part-${n}`, specTitle: `Part ${n}`,
  joinedAt: '2026-12-31T10:00:00.000Z', until: '2027-01-30T10:00:00.000Z', isBeingTakenBack: false, ...over,
})
const listOf = (pairs: FeaturePair[], done: JoinedFeature[] = []): FeaturePairs => FeaturePairs.parse({ pairs, total: pairs.length, joined: done, joinedTotal: done.length })
const isWhole = (text: string) => expect(text).not.toMatch(/specs\.|common\.|\{\{|undefined/)

describe('one after the other', () => {
  const conflict = (details: Record<string, unknown>) => new PlatformApiError({ code: 'conflict', message: 'no', status: 409, details })
  const steps = () => {
    const said: string[] = []
    const stop = { after: Infinity }
    return {
      said, stop,
      steps: {
        onStart: (one: string) => void said.push(`start ${one}`),
        onDone: (one: string) => void said.push(`done ${one}`),
        onRefused: (one: string, why: Refused) => void said.push(`refused ${one} ${'reasons' in why ? why.reasons.map((r) => r.reason).join() : why.meanwhile}`),
        isStopped: () => said.filter((s) => s.startsWith('done')).length >= stop.after,
      },
    }
  }

  test('each is begun when the one before is done', async () => {
    const run = steps()
    let open = 0
    expect(await runEach(['a', 'b', 'c'], async () => {
      expect(++open).toBe(1)
      await Bun.sleep(1)
      open--
    }, run.steps)).toBeNull()
    expect(run.said).toEqual(['start a', 'done a', 'start b', 'done b', 'start c', 'done c'])
  })
  test('what is refused for one of them keeps no other back', async () => {
    const run = steps()
    expect(await runEach(['a', 'b', 'c'], async (one) => {
      if (one === 'b') throw conflict({ reason: 'suggestions', reasons: [{ reason: 'suggestions', count: 2 }, { reason: 'two_designs' }] })
      if (one === 'c') throw conflict({ reason: 'being_written' })
    }, run.steps)).toBeNull()
    expect(run.said).toEqual(['start a', 'done a', 'start b', 'refused b suggestions,two_designs', 'start c', 'refused c being_written'])
  })
  test('stopped after the second: the third is not begun', async () => {
    const run = steps()
    run.stop.after = 2
    expect(await runEach(['a', 'b', 'c', 'd'], async () => {}, run.steps)).toBeNull()
    expect(run.said).toEqual(['start a', 'done a', 'start b', 'done b'])
  })
  test('no connection, no right and what nobody knows end the run', async () => {
    for (const error of [new PlatformApiError({ code: 'network', message: 'offline', status: 0 }), new PlatformApiError({ code: 'forbidden', message: 'no', status: 403 }), new PlatformApiError({ code: 'not_found', message: 'gone', status: 404 }), conflict({ reason: 'something_new' }), new Error('broken')]) {
      const run = steps()
      expect(await runEach(['a', 'b'], async () => { throw error }, run.steps)).toEqual({ error })
      expect(run.said).toEqual(['start a'])
    }
  })
  test('every reason of the server is known, and nothing else is taken for one', () => {
    for (const reason of PAIR_REASONS) expect(refusedFor(conflict({ reason }))).toEqual({ reasons: [{ reason }] })
    for (const reason of REFUSED_MEANWHILE) expect(refusedFor(conflict({ reason }))).toEqual({ meanwhile: reason })
    expect(refusedFor(conflict({ reason: 'signed', reasons: ['x', null, { reason: 'x' }] }))).toEqual({ reasons: [{ reason: 'signed' }] })
    expect(refusedFor(conflict({}))).toBeNull()
  })
})

describe('the words', () => {
  test('every reason says what helps, with numbers and names', () => {
    for (const reason of PAIR_REASONS) {
      for (const count of [1, 3]) {
        const words = reasonWords(t, { reason, count, uses: [...PAIR_USES] } as PairReason)
        isWhole(words)
        expect(words).toMatch(/^[A-Z0-9].*\.$/)
        if (['building', 'suggestions', 'rule_changes', 'tasks'].includes(reason)) expect(words).toContain(String(count))
      }
    }
    expect(reasonWords(t, { reason: 'used', uses: ['release', 'goals'] })).toBe('The second page is used by a release and a goal. Take it out there first.')
    for (const meanwhile of REFUSED_MEANWHILE) isWhole(refusedWords(t, { meanwhile })[0]!)
  })
  test('what goes along: only what is there', () => {
    expect(alongWords(t, { requirements: 1, comments: 0, items: 0, tests: 0 })).toBe('1 requirement')
    expect(alongWords(t, { requirements: 1200, comments: 1, items: 2, tests: 1 })).toBe('1,200 requirements, 1 comment, 2 work items, and 1 test case')
    isWhole(alongWords(t, { requirements: 0, comments: 0, items: 0, tests: 0 }))
  })
})

describe('the card', () => {
  const pressed: string[] = []
  const card = (list: FeaturePairs) => pairsCard(list, { open: () => void pressed.push('open'), close: () => void pressed.push('close') }, t)
  test('says how many, in words that fit, and opens what goes where', () => {
    expect(card(listOf([]))).toBeNull()
    for (const n of [1, 6, 200]) {
      const one = card(listOf(Array.from({ length: n }, (_, i) => pair(i))))!
      expect(one.title).toBe(n === 1 ? '1 feature has a second page with the same name' : `${n} features have a second page with the same name`)
      for (const [text, limit] of [[one.title, TITLE_LIMIT], [one.text, SENTENCE_LIMIT]] as const) {
        isWhole(text)
        expect(text.length).toBeLessThanOrEqual(limit)
      }
      expect(one.kind).toBe('info')
    }
    card(listOf([pair(1)]))!.main.onPress!()
    expect(pressed).toEqual(['open'])
  })
  test('after joining it says until when it can be taken back: the first day on which one of them ends', () => {
    const one = card(listOf([], [joined(1, { until: '2027-01-30T10:00:00.000Z' }), joined(2, { until: '2027-01-12T10:00:00.000Z' })]))!
    expect(one).toMatchObject({ kind: 'done', title: '2 features were joined with their second pages' })
    expect(one.text).toContain('12')
    expect(one.title.length).toBeLessThanOrEqual(TITLE_LIMIT)
  })
  test('closed for what it says: another pair, or another join, is a new card', () => {
    const lists = [listOf([pair(1)]), listOf([pair(1), pair(2)]), listOf([], [joined(1)]), listOf([], [joined(2), joined(1)])]
    expect(new Set(lists.map((list) => cardKey(id(1), list))).size).toBe(4)
    expect(cardKey(id(1), lists[0]!)).not.toBe(cardKey(id(2), lists[0]!))
  })
})

describe('the dialog', () => {
  const show = (list: FeaturePairs, over: Partial<PairsViewProps> = {}) => render(createElement(PairsBody, { orgSlug: 'acme', projectKey: 'SHOP', list, run: null, ended: null, refused: new Map(), problem: null, onStart: () => {}, ...over }))

  test('each pair with both pages, what goes along, and a button of its own as long as there is another one', () => {
    const markup = show(listOf([pair(1), pair(2, { approval: 'given' }), pair(3, { approval: 'asked', isBegun: true })]))
    isWhole(textOf(markup))
    expect(markup.match(/data-pair-join=/g)).toHaveLength(3)
    expect(markup).toContain('href="/o/acme/specs/SHOP/features/part-1"')
    expect(markup).toContain('href="/o/acme/specs/SHOP/s/part-1/requirements"')
    expect(textOf(markup)).toContain('5 requirements, 2 comments, and 1 work item')
    expect(textOf(markup)).toContain('The second page is approved.')
    expect(textOf(markup)).toContain('stopped in the middle')
    expect(show(listOf([pair(1)]))).not.toContain('data-pair-join=')
  })
  test('one that cannot be joined says why, and has no button', () => {
    const list = listOf([pair(1), pair(2), pair(3, { reasons: [{ reason: 'building', count: 2 }, { reason: 'signed' }] })])
    const markup = show(list)
    expect(list.pairs.filter(canJoin)).toHaveLength(2)
    expect(markup.match(/data-pair-join=/g)).toHaveLength(2)
    expect(markup).toContain('data-pair="part-3" data-pair-state="apart"')
    expect(textOf(markup)).toContain('2 work items are being built.')
    expect(markup).toContain('data-pair-against="2"')
  })
  test('while it works: how far it is, and each row says where it stands', () => {
    const list = listOf([pair(1), pair(2), pair(3)])
    const markup = show(list, { run: { way: 'join', ids: [id(101), id(102), id(103)], done: new Set([id(101)]), now: id(102), isStopping: false } })
    expect(textOf(markup)).toContain('1 of 3 joined')
    expect([...markup.matchAll(/data-pair-mark="(\w+)"/g)].map((m) => m[1])).toEqual(['done', 'now', 'waits'])
    expect(markup).not.toContain('data-pair-join=')
  })
  test('afterwards: what was done, and what kept one back stands at its row', () => {
    const some = show(listOf([pair(2)], [joined(1)]), { ended: { way: 'join', done: 1, of: 2 }, refused: new Map([[id(102), { meanwhile: 'being_written' }]]) })
    expect(textOf(some)).toContain('1 of 2 joined. The others are as they were.')
    expect(textOf(some)).toContain('Somebody is writing on the second page.')
    expect(textOf(show(listOf([], [joined(1), joined(2)]), { ended: { way: 'join', done: 2, of: 2 } }))).toContain('2 features are joined with their second pages.')
    expect(textOf(show(listOf([pair(1)]), { ended: { way: 'back', done: 1, of: 1 } }))).toContain('1 feature has its two pages again.')
  })
  test('those that were joined can be taken back, one or all', () => {
    const two = show(listOf([], [joined(1), joined(2, { isBeingTakenBack: true })]))
    isWhole(textOf(two))
    expect(two).toContain('data-pairs-back-all="2"')
    expect(two.match(/data-joined-back=/g)).toHaveLength(2)
    expect(textOf(two)).toContain('Taking this back was stopped in the middle.')
    expect(show(listOf([], [joined(1)]))).not.toContain('data-pairs-back-all')
  })
  test('nothing to join says so', () => expect(show(listOf([]))).toContain('data-pairs-none'))
  test('a name is shown as it was typed', () => {
    const name = `<b>Größe</b> 🎈 ${'ש'.repeat(150)}`
    const markup = show(listOf([pair(1, { featureTitle: name })]))
    expect(markup).toContain('&lt;b&gt;Größe&lt;/b&gt; 🎈')
    expect(markup).toContain('dir="auto"')
  })
})

describe('the old address', () => {
  const to = { featureId: id(1), featureName: 'matching', featureTitle: 'Matching', design: { id: id(2), name: 'matching-inside' }, places: { '2': 'REQ-MAT-002', '2.1': 'AC-MAT-002.1', introduction: 'overview', übersicht: 'overview' } }
  const gone = (movedTo?: unknown) => new PlatformApiError({ code: 'not_found', message: 'gone', status: 404, ...(movedTo ? { details: { movedTo } } : {}) })
  const at = { orgSlug: 'acme', projectKey: 'SHOP', documentKind: null, search: '', hash: '' }

  test('leads to the feature, and to its design from the design', () => {
    expect(movedAddress(gone(to), at)).toBe('/o/acme/specs/SHOP/features/matching')
    expect(movedAddress(gone(to), { ...at, documentKind: 'requirements' })).toBe('/o/acme/specs/SHOP/features/matching')
    expect(movedAddress(gone(to), { ...at, documentKind: 'tasks' })).toBe('/o/acme/specs/SHOP/features/matching')
    expect(movedAddress(gone(to), { ...at, documentKind: 'design', hash: '#2' })).toBe('/o/acme/specs/SHOP/design/matching-inside#2')
    expect(movedAddress(gone({ ...to, design: null }), { ...at, documentKind: 'design' })).toBe('/o/acme/specs/SHOP/features/matching')
  })
  test('with the comment and the place that it named', () => {
    const search = `?thread=${id(7)}`
    for (const [hash, there] of [['#2', '#REQ-MAT-002'], ['#2.1', '#AC-MAT-002.1'], ['#introduction', '#overview'], [`#${encodeURIComponent('übersicht')}`, '#overview'], ['#words-we-use', '#words-we-use'], ['#%E0%A4%A', '#%E0%A4%A'], ['', ''], ['#toString', '#toString']] as const) {
      expect(movedAddress(gone(to), { ...at, search, hash })).toBe(`/o/acme/specs/SHOP/features/matching${search}${there}`)
    }
  })
  test('any other answer is no move', () => {
    for (const error of [gone(), gone('x'), gone({}), new Error('x'), null]) expect(movedAddress(error, at)).toBeNull()
  })
})

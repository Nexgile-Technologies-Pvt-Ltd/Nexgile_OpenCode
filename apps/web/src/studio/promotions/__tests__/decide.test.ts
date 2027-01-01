/** Deciding about a place that two branches changed, without the code (BLD-9): 60 places over every kind of file of a package, and what each of them says. */
import { describe, expect, test } from 'bun:test'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { StudioPromotionConflict } from '@nexgile/platform-client'
import { stepTitles } from '../../changes/comparison'
import { besideOf, decisionOf, fieldName, keyOf, placeOf, shownOf, stepOf, withDecision, type Around, type Shown } from '../decide'
import { conflictsOf, FILES, modelOf, SAMPLES, seen, withSample } from './conflicts'

setupI18n()
const aroundOf = (files: ReadonlyMap<string, string> = FILES): Around => { const model = modelOf(files); return { t: i18n.t, model, titles: stepTitles(model) } }

/** What a person reads of the two sides, or null when they would have to open the files. */
function readOf(shown: Shown): { theirs: string; mine: string } | null {
  if (shown.form === 'files') return null
  if (shown.form === 'gone') return { theirs: shown.by === 'theirs' ? 'gone' : 'kept', mine: shown.by === 'mine' ? 'gone' : 'kept' }
  if (shown.form === 'text') return { theirs: shown.theirs, mine: shown.mine }
  if (shown.form === 'row') return { theirs: Object.values(shown.theirs).join(' | '), mine: Object.values(shown.mine).join(' | ') }
  return { theirs: shown.lines.map(({ name, theirs }) => `${name}: ${theirs ?? 'nothing'}`).join('\n'), mine: shown.lines.map(({ name, mine }) => `${name}: ${mine ?? 'nothing'}`).join('\n') }
}
/** Signs of YAML, JSON and templates, which nobody has to read here. */
const CODE = /[{}]|\[["\w]|\$\{|: null\b|\bexpr\b|\.ya?ml\b|^\s*- /m

describe('60 places that two branches changed', () => {
  const all = SAMPLES.map((sample, at) => ({ sample, at, conflicts: conflictsOf(sample, at), around: aroundOf(withSample(sample, sample[3])) }))

  test('each of the samples is a conflict', () => {
    expect(all).toHaveLength(60)
    expect(all.filter(({ conflicts }) => conflicts.length === 0).map(({ at }) => at)).toEqual([])
  })

  test('at least 95 of 100 say where they are and what each of the two says, in words', () => {
    const inCode = all.flatMap(({ at, conflicts, around }) => conflicts.flatMap((conflict) => {
      const [place, read] = [placeOf(conflict, around), readOf(shownOf(conflict, around))]
      const isClear = place.length > 0 && place.every((name) => name.trim() !== '' && !CODE.test(name)) && read !== null && read.theirs !== read.mine && !CODE.test(read.theirs) && !CODE.test(read.mine)
      return isClear ? [] : [{ at, place, read }]
    }))
    expect(inCode.slice(3)).toEqual([])
  })

  test('a row of a decision table is shown as this row, with both values', () => {
    const rows = all.filter(({ sample: [file], conflicts }) => file.startsWith('ontology/rules/') && conflicts[0]!.path.at(-2) === 'rows' && conflicts[0]!.what === 'value')
    expect(rows.length).toBeGreaterThan(4)
    for (const { conflicts: [conflict], around } of rows) {
      const shown = shownOf(conflict!, around)
      expect(shown.form).toBe('row')
      if (shown.form !== 'row') continue
      expect(shown.apart.size).toBeGreaterThan(0)
      for (const name of shown.apart) expect(shown.theirs[name]).not.toBe(shown.mine[name])
      for (const { name } of shown.columns.filter(({ name }) => !shown.apart.has(name))) expect(shown.theirs[name]).toBe(shown.mine[name]!)
    }
  })

  test('two places have two keys, and the same place with other words is another one', () => {
    const conflicts = all.flatMap((one) => one.conflicts)
    expect(new Set(conflicts.map(keyOf)).size).toBe(conflicts.length)
    expect(keyOf({ ...conflicts[0]!, seen: seen(9_999) })).not.toBe(keyOf(conflicts[0]!))
  })
})

const conflict = (more: Partial<StudioPromotionConflict>): StudioPromotionConflict => ({ file: 'workflows/refund.yaml', path: [], what: 'value', seen: seen(1), ...more })

describe('one place', () => {
  const around = aroundOf()

  test('a decision replaces the one about the same place, also when that was about other words', () => {
    const [one, other] = [conflict({ path: ['timeout'], theirs: '1h', mine: '2h' }), conflict({ path: ['title'], theirs: 'A', mine: 'B' })]
    const both = withDecision(withDecision([], decisionOf(one, 'mine')), decisionOf(other, 'theirs'))
    expect(both.map(({ take }) => take)).toEqual(['mine', 'theirs'])
    const changed = withDecision(both, decisionOf({ ...one, seen: seen(2) }, 'theirs'))
    expect(changed.map(({ path, seen: words, take }) => [path[0], words, take])).toEqual([['title', seen(1), 'theirs'], ['timeout', seen(2), 'theirs']])
    // the second paragraph with the same first line is a place of its own
    expect(withDecision(changed, decisionOf({ ...one, nth: 1 }, 'mine'))).toHaveLength(3)
  })

  test('only what was decided about other places of the same file changes the words around a place', () => {
    const [one, beside, elsewhere] = [conflict({ path: ['title'] }), conflict({ path: ['about'] }), conflict({ file: 'rules/other.yaml', path: ['title'] })]
    const all = [decisionOf(one, 'mine'), decisionOf(beside, 'theirs'), decisionOf(elsewhere, 'mine')]
    expect(besideOf(all, one)).toEqual([decisionOf(beside, 'theirs')])
    // also a decision about other words that stood in this place before
    expect(besideOf([decisionOf({ ...one, seen: seen(2) }, 'mine')], one)).toEqual([])
    expect(besideOf(all, { ...one, nth: 1 })).toEqual([decisionOf(one, 'mine'), decisionOf(beside, 'theirs')])
  })

  test('names of fields are words, and what somebody named stays as it is', () => {
    expect([fieldName('max_model_calls'), fieldName('title'), fieldName('letterId'), fieldName('A_1')]).toEqual(['max model calls', 'title', 'letterId', 'A_1'])
  })

  test('says what is not there any more, and does not guess about what is too long or a comment', () => {
    expect(shownOf(conflict({ what: 'deleted_by_them', mine: 'x' }), around)).toEqual({ form: 'gone', by: 'theirs' })
    expect(shownOf(conflict({ what: 'deleted_by_me', theirs: 'x' }), around)).toEqual({ form: 'gone', by: 'mine' })
    for (const more of [{ long: true as const, theirs: 'a', mine: 'b' }, { what: 'comment' as const, theirs: '# a', mine: '# b' }, { what: 'file' as const }, {}]) expect(shownOf(conflict(more), around)).toEqual({ form: 'files' })
  })

  test('a list of things without names is compared one by one, and one of another length as a whole', () => {
    const two = [{ to: 'a', if: true }, { to: 'b', if: false }]
    expect(shownOf(conflict({ path: ['next'], theirs: two, mine: [two[0]!, { to: 'c', if: false }] }), around)).toEqual({ form: 'differences', lines: [{ name: '2 › to', theirs: 'b', mine: 'c' }] })
    const shown = shownOf(conflict({ path: ['next'], theirs: two, mine: [two[0]!] }), around)
    expect(shown.form === 'differences' && shown.lines).toHaveLength(1)
  })

  test('what one of them does not have says nothing, and is not the word "null"', () => {
    const shown = shownOf(conflict({ path: ['limits'], theirs: { steps: 5 }, mine: { steps: 5, minutes: 10 } }), around)
    expect(shown).toEqual({ form: 'differences', lines: [{ name: 'minutes', theirs: null, mine: '10' }] })
  })

  test('the step around a place is known for a workflow alone', () => {
    expect(stepOf({ file: 'workflows/refund.yaml', path: ['steps', 'approve', 'title'] })).toEqual({ workflow: 'refund', step: 'approve' })
    expect(stepOf({ file: 'workflows/refund.yaml', path: ['title'] })).toBeNull()
    expect(stepOf({ file: 'agents/letter-reader.yaml', path: ['steps', 'a'] })).toBeNull()
  })

  test('a place in a file that is of no part of a package has the names as they stand', () => {
    expect(placeOf(conflict({ file: 'notes/readme.txt', path: ['first_line'] }), around)).toEqual(['notes/readme.txt', 'first line'])
  })
})

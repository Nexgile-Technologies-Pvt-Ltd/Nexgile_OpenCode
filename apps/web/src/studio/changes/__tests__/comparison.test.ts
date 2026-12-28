/** What the page of a comparison shows (STU-7), without a page: its address, the order of the sentences, the words on the steps, and the lines. */
import { describe, expect, test } from 'bun:test'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { readPackage } from '@nexgile/agent-spec/files'
import type { StudioChange, StudioComparison } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { lookAt } from '@nexgile/agent-spec/files'
import { pictureOf } from '@nexgile/agent-picture'
import { comparisonPath, countOf, cutLine, deletedSteps, filePairs, filterSections, holdsLine, hunksOf, pairOf, sectionsOf, stepMarks, stepTitles, workflowPairs, type Side } from '../comparison'
import { textOf } from '../sentences'
import { ACTION, AGENT, change, moved, otherSteps, raisedLimit, refund, WORKFLOW, type TextFiles } from './made-up'

setupI18n()
const { t } = i18n
const encoder = new TextEncoder()
const open = (files: TextFiles) => {
  const bytes = new Map(Object.entries(files).map(([path, text]) => [path, encoder.encode(text)]))
  return { ...readPackage(bytes).package, bytes }
}

function compare(before: TextFiles, after: TextFiles) {
  const [was, is] = [open(before), open(after)]
  const changes: StudioChange[] = describeChanges(was, is).changes.map(({ path: _, ...one }) => ({ ...one, line: {}, by: [2], sure: true, touches: 0 }))
  const count = (risk: string) => changes.filter((one) => one.risk === risk).length
  const comparison = { from: 1, to: 2, changes, total: { riskier: count('riskier'), unclear: count('unclear'), neutral: count('neutral'), safer: count('safer') } } as StudioComparison
  return { was, is, changes, comparison, sections: sectionsOf(comparison, t, stepTitles(is.model)) }
}

describe('the address', () => {
  const pair = (query: string) => pairOf(new URLSearchParams(query), 9)
  test('two versions, one with nothing, and one with the newest', () => {
    expect(pair('from=3&to=7')).toEqual({ from: 3, to: 7 })
    expect(pair('from=7&to=3')).toEqual({ from: 7, to: 3 })
    expect(pair('from=4&to=4')).toEqual({ from: 4, to: 4 })
    expect(pair('to=1')).toEqual({ from: null, to: 1 })
    expect(pair('from=3')).toEqual({ from: 3, to: 9 })
  })
  test('without two versions, or with something else in their place, it is the list', () => {
    for (const query of ['', 'show=files', 'from=&to=', 'from=abc&to=7', 'from=3&to=abc', 'to=0', 'to=-1', 'to=1.5', 'to=1000001', 'from=1e3&to=2', 'to=%201', 'to=99999999999999999999']) expect(pair(query), query).toBeNull()
  })
  test('what is made is read again, and the first form has the short address', () => {
    const path = comparisonPath('acme', 'p', { from: 3, to: 7, form: 'files', file: 'a b/ü.yaml', line: '12', side: null })
    expect(path).toBe('/o/acme/studio/projects/p/versions?from=3&to=7&show=files&file=a+b%2F%C3%BC.yaml&line=12')
    expect(pair(path.split('?')[1]!)).toEqual({ from: 3, to: 7 })
    expect(comparisonPath('acme', 'p', { from: null, to: 1 })).toBe('/o/acme/studio/projects/p/versions?to=1')
  })
})

describe('the sections', () => {
  const files = change(raisedLimit(change(refund(), ACTION, ['deadline: 48h', 'deadline: 24h'], ['stand_in: role:finance-head', 'stand_in: role:cfo'])), 'agent-package.yaml', ['title:', 'title: New'])
  const { comparison, sections } = compare(refund(), files)

  test('what is riskier or cannot be judged stands first, and the changes of one file stand together', () => {
    expect(sections.map(({ name }) => name)).toEqual(['riskier', 'neutral', 'safer'])
    const risks = sections.map(({ groups }) => [...new Set(groups.flatMap(({ entries }) => entries.map((entry) => entry.change.risk)))])
    expect(risks[0]!.every((risk) => risk === 'riskier' || risk === 'unclear')).toBe(true)
    expect(risks[1]!.every((risk) => risk === 'neutral')).toBe(true)
    expect(risks[2]!.every((risk) => risk === 'safer')).toBe(true)
    const [first] = sections[0]!.groups
    expect(first!.title).toBe('Action Book a refund')
    expect(textOf(first!.entries[0]!.sentence)).toContain('8,000.00')
    for (const { groups } of sections) expect(new Set(groups.map(({ file }) => file)).size).toBe(groups.length)
  })
  test('nothing is lost: every change stands in one section, and the totals count also those that were not sent', () => {
    expect(countOf(sections)).toBe(comparison.changes.length)
    const cut = sectionsOf({ ...comparison, total: { riskier: 5_000, unclear: 7, neutral: 3, safer: 2 } }, t, () => new Map())
    expect(cut.map(({ total }) => total)).toEqual([5_007, 3, 2])
  })
  test('the search looks at the sentence, its place, the file and who made it, and wants every word', () => {
    const found = (query: string) => countOf(filterSections(sections, query, () => 'Olivia Owner by hand'))
    expect(found('')).toBe(countOf(sections))
    expect(found('   ')).toBe(countOf(sections))
    expect(found('8,000.00')).toBe(1)
    expect(found('LIMIT raised')).toBe(1)
    expect(found('book-refund.yaml')).toBeGreaterThan(1)
    expect(found('olivia')).toBe(countOf(sections))
    expect(found('8,000.00 nothing-like-this')).toBe(0)
  })
})

describe('the words on the steps', () => {
  const look = (before: TextFiles, after: TextFiles, side: Side, id = 'refund') => {
    const { was, is, changes } = compare(before, after)
    const pairs = workflowPairs(was.bytes, is.bytes, changes)
    const pair = pairs.find((one) => one.id === id)!
    const model = side === 'before' ? was : is
    const path = `workflows/${pair[side]}.yaml`
    const markOf = stepMarks(pair, was.model, is.model, changes, side)!
    const marks = pictureOf(path, lookAt(model.bytes, path)!.value, []).steps.map((step) => [step.id, markOf(step)?.mark ?? null] as const)
    return { pairs, marks: Object.fromEntries(marks.filter(([, mark]) => mark !== null)), deleted: deletedSteps(pair, was.model, is.model, changes) }
  }
  test('new, changed and deleted steps, each on the side that has them', () => {
    const [before, after] = [refund(), otherSteps(refund())]
    expect(look(before, after, 'after')).toMatchObject({ marks: { 'cool-down': 'new', 'ask-finance': 'changed' }, deleted: 1 })
    expect(look(before, after, 'after').marks).toEqual({ 'cool-down': 'new', 'ask-finance': 'changed' })
    expect(look(before, after, 'before').marks).toEqual({ booked: 'deleted', 'ask-finance': 'changed' })
    // and the same the other way round
    expect(look(after, before, 'after').marks).toEqual({ booked: 'new', 'ask-finance': 'changed' })
  })
  test('a step that went to another place, and one that was changed there too', () => {
    const marks = look(refund(), moved(refund()), 'after').marks
    expect(Object.values(marks)).toEqual(['moved'])
    const [id] = Object.keys(marks)
    expect(['invoice', 'read-letter']).toContain(id!)
    const both = change(moved(refund()), WORKFLOW, ['title: Look at the invoice', 'title: Read the invoice'], ['title: Read the letter', 'title: Look at the letter'])
    expect(look(refund(), both, 'after').marks[id!]).toBe('movedChanged')
  })
  test('a step is the same, but its action, agent or rule says something else', () => {
    expect(look(refund(), raisedLimit(refund()), 'after').marks).toEqual({ book: 'uses' })
    expect(look(refund(), change(refund(), AGENT, ['title:', 'title: New']), 'before').marks).toEqual({ 'read-letter': 'uses' })
  })
  test('another id is no new step', () => {
    const files = change(refund(), WORKFLOW, ['id: booked', 'id: refund-booked'])
    const { was, is, changes } = compare(refund(), files)
    expect(changes.map(({ key, kind }) => `${key}.${kind}`)).toContain('step.renamed')
    const [pair] = workflowPairs(was.bytes, is.bytes, changes)
    expect(stepMarks(pair!, was.model, is.model, changes, 'after')!({ id: 'refund-booked', known: 'end', value: {} })?.mark).toBe('changed')
    expect(stepMarks(pair!, was.model, is.model, changes, 'before')!({ id: 'booked', known: 'end', value: {} })?.mark).toBe('changed')
    expect(deletedSteps(pair!, was.model, is.model, changes)).toBe(0)
  })
  test('a new step inside a new branch is new, and one that went into it is not', () => {
    const files = change(refund(), WORKFLOW, ['    otherwise:\n', '      - id: small\n        title: Small amounts\n        when: decimal(${steps.read-letter.output.amount}) < 5\n        steps:\n          - { id: note-it, title: Write it down, kind: end, result: noted, message: You hear from us. }\n    otherwise:\n'])
    expect(look(refund(), files, 'after').marks).toEqual({ allowed: 'changed', 'note-it': 'new' })
  })
  test('workflows of one side only, with another file name, and the changed ones first', () => {
    const other = 'id: another\ntitle: Another\ntime_zone: UTC\ncase: { key: "${input.id}", keep: 1d }\ntriggers: [{ id: by-hand, kind: manual }]\ninput: { type: object, properties: { id: { type: string } }, required: [id] }\ndeadline: 1d\nsteps:\n  - { id: only, title: Only, kind: end, result: done }\n'
    const added = { ...refund(), 'workflows/another.yaml': other }
    expect(look(refund(), added, 'after', 'another')).toMatchObject({ marks: { only: 'new' }, deleted: 0, pairs: [{ id: 'another', before: null, after: 'another' }, { id: 'refund', before: 'refund', after: 'refund', changes: 0 }] })
    expect(look(added, refund(), 'before', 'another')).toMatchObject({ marks: { only: 'deleted' }, deleted: 1 })
    // "Another" has no change and stands after the changed one, whatever its title
    const { was, is, changes } = compare(added, otherSteps(added))
    expect(workflowPairs(was.bytes, is.bytes, changes)).toEqual([
      { id: 'refund', title: 'Refund a customer', before: 'refund', after: 'refund', changes: changes.length },
      { id: 'another', title: 'Another', before: 'another', after: 'another', changes: 0 },
    ])
    const { [WORKFLOW]: text, ...rest } = refund()
    const renamed = { ...rest, 'workflows/pay-back.yaml': text!.replace('id: refund\n', 'id: pay-back\n') }
    const { pairs, marks } = look(refund(), renamed, 'before', 'pay-back')
    expect(pairs).toHaveLength(1)
    expect(pairs[0]).toMatchObject({ before: 'refund', after: 'pay-back' })
    expect(marks).toEqual({})
  })
  test('a file with a mistake: the workflow is there, and nobody says what happened to its steps', () => {
    const broken = change(refund(), WORKFLOW, ['deadline: 10d', 'deadline: soon'])
    for (const [before, after] of [[broken, refund()], [refund(), broken], [broken, broken]] as const) {
      const { was, is, changes } = compare(before, after)
      const [pair] = workflowPairs(was.bytes, is.bytes, changes)
      expect(pair).toMatchObject({ before: 'refund', after: 'refund', title: 'Refund a customer' })
      expect([stepMarks(pair!, was.model, is.model, changes, 'after'), deletedSteps(pair!, was.model, is.model, changes)]).toEqual([null, 0])
    }
  })
  test('nothing before: every step is new', () => {
    const { marks } = look({}, refund(), 'after')
    expect(new Set(Object.values(marks))).toEqual(new Set(['new']))
    expect(Object.keys(marks)).toHaveLength(8)
  })
})

describe('the files', () => {
  const info = (path: string, sha: string) => ({ path, sizeBytes: 1, sha256: sha.repeat(64), since: 1 })
  test('only those with another content, by their names', () => {
    expect(filePairs([info('b', '1'), info('a', '1'), info('same', '1')], [info('b', '2'), info('same', '1'), info('c', '1')])).toEqual([{ path: 'a', what: 'deleted' }, { path: 'b', what: 'changed' }, { path: 'c', what: 'new' }])
    expect(filePairs([], [])).toEqual([])
  })
  test('the lines that are different with three around them, and how many were left out', () => {
    const lines = Array.from({ length: 40 }, (_, index) => `line ${index + 1}`)
    const after = lines.with(19, 'another line 20')
    const hunks = hunksOf(lines.join('\n'), after.join('\n'))
    expect(hunks.map(({ hidden, lines }) => [hidden, lines.length])).toEqual([[true, 16], [false, 8], [true, 17]])
    expect(hunks[1]!.lines.map(({ kind, text }) => `${kind} ${text}`)).toEqual(['same line 17', 'same line 18', 'same line 19', 'removed line 20', 'added another line 20', 'same line 21', 'same line 22', 'same line 23'])
    expect(hunks.flatMap(({ lines }) => lines)).toHaveLength(41)
    expect([holdsLine(hunks[0]!, 'after', 3), holdsLine(hunks[1]!, 'before', 20), holdsLine(hunks[2]!, 'after', 3)]).toEqual([true, true, false])
  })
  test('a few lines between two places are shown, new and deleted files are whole, and other line ends are no other line', () => {
    const around = (middle: number) => hunksOf(['x', ...Array(middle).fill('same'), 'y'].join('\n'), ['X', ...Array(middle).fill('same'), 'Y'].join('\n'))
    expect(around(6).every(({ hidden }) => !hidden)).toBe(true)
    expect(around(9).every(({ hidden }) => !hidden)).toBe(true)
    expect(around(10).filter(({ hidden }) => hidden).map(({ lines }) => lines.length)).toEqual([4])
    expect(hunksOf('', 'a\nb\n')).toEqual([{ hidden: false, lines: [{ kind: 'added', text: 'a', newNo: 1 }, { kind: 'added', text: 'b', newNo: 2 }] }])
    expect(hunksOf('a\n', '').flatMap(({ lines }) => lines.map(({ kind }) => kind))).toEqual(['removed'])
    expect(hunksOf('a\r\nb', 'a\nb\n').flatMap(({ lines }) => lines).every(({ kind }) => kind === 'same')).toBe(true)
    expect(hunksOf('', '')).toEqual([])
  })
  test('of a very long line the part is shown that is different', () => {
    const long = (word: string) => `${'a'.repeat(9_000)}${word}${'b'.repeat(9_000)}`
    const [hunk] = hunksOf(`one\n${long('old')}\n`, `two\n${long('new')}\n`)
    const { lines } = hunk!
    expect(lines.map(({ kind }) => kind)).toEqual(['removed', 'removed', 'added', 'added'])
    const shown = (index: number) => {
      const { from, to } = cutLine(lines, index)
      return lines[index]!.text.slice(from, to)
    }
    expect([shown(0), shown(2)]).toEqual(['one', 'two'])
    expect([shown(1).length, shown(3).length]).toEqual([5_000, 5_000])
    expect(shown(1).slice(200, 203)).toBe('old')
    expect(shown(3).slice(200, 203)).toBe('new')
    // at the end of the line, without a partner, and on both sides the same
    const end = hunksOf(`${'a'.repeat(6_000)}x`, `${'a'.repeat(6_000)}y`)[0]!.lines
    expect(cutLine(end, 1)).toEqual({ from: 1_001, to: 6_001 })
    expect(cutLine(hunksOf('', 'c'.repeat(6_000))[0]!.lines, 0)).toEqual({ from: 0, to: 5_000 })
    expect(cutLine(hunksOf('c'.repeat(6_000), 'c'.repeat(6_000))[0]!.lines, 0)).toEqual({ from: 0, to: 5_000 })
  })
  test('30,000 lines take less than a second', () => {
    const text = Array.from({ length: 30_000 }, (_, index) => `value: ${index}`)
    const begun = performance.now()
    const hunks = hunksOf(text.join('\n'), text.with(3, 'x').with(29_000, 'y').join('\n'))
    expect(performance.now() - begun).toBeLessThan(1_000)
    expect(hunks.flatMap(({ lines }) => lines).filter(({ kind }) => kind === 'removed').length).toBeGreaterThan(0)
  })
})

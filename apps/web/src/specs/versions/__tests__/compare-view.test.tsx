/**
 * SPC-06 step 6: the compare view: the rendered view marks removed blocks (struck through, `-`) and added ones (`+`);
 * the lines view is a side-by-side table; marks are read out as words, never only by colour; the stats line; next and
 * previous change stay within the changes.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { render, textOf } from '../../__tests__/fixtures'
import { gutterOf, hunkRows, lineMarks, markedBlocks, statsLine, stepChange, wordMarks } from '../compare-model'
import { CompareBody } from '../CompareView'
import { compare } from './fixtures'

const noop = () => undefined

describe('the model', () => {
  test('marked blocks: the removed blocks of from, then the added blocks of to, with the line each starts on', () => {
    const hunk = compare().hunks[0]!
    expect(markedBlocks(hunk)).toEqual([
      { change: 'removed', text: 'The shopper pays by card.', line: 3, parts: [{ text: 'The shopper pays by ', changed: false }, { text: 'card.', changed: true }] },
      { change: 'added', text: 'The shopper pays by card or by bank transfer.', line: 3, parts: [{ text: 'The shopper pays by ', changed: false }, { text: 'card or by bank transfer.', changed: true }] },
      { change: 'added', text: 'A receipt is sent by email.', line: 5 },
    ])
  })

  test('marked blocks of a list: only the criterion that changed is marked, in its place among those that did not', () => {
    const [first, last] = ['1. WHEN a shopper pays THEN it is booked', '3. WHILE it waits it is shown']
    const [before, after] = ['2. IF the bank refuses it', '2. IF the bank refuses it, within 2 minutes']
    const hunk = {
      ...compare().hunks[0]!,
      from: { startLine: 8, lineCount: 4, blocks: [`${first}\n${before}\n${last}\n`] },
      to: { startLine: 9, lineCount: 4, blocks: [`${first}\n${after}\n${last}\n`] },
      lines: [
        { kind: 'same' as const, oldNo: 8, newNo: 9, text: first! },
        { kind: 'removed' as const, oldNo: 9, text: before! },
        { kind: 'added' as const, newNo: 10, text: after! },
        { kind: 'same' as const, oldNo: 10, newNo: 11, text: last! },
        { kind: 'same' as const, oldNo: 11, newNo: 12, text: '' },
      ],
    }
    expect(markedBlocks(hunk)).toEqual([
      { change: 'same', text: first!, line: 9 },
      { change: 'removed', text: before!, line: 9, parts: [{ text: '2. IF the bank refuses ', changed: false }, { text: 'it', changed: true }] },
      { change: 'added', text: after!, line: 10, parts: [{ text: '2. IF the bank refuses ', changed: false }, { text: 'it, within 2 minutes', changed: true }] },
      { change: 'same', text: last!, line: 11 },
    ])
    const html = render(createElement(CompareBody, { compare: compare({ hunks: [hunk] }), onBack: noop }))
    expect(textOf(html.match(/<del.*?<\/del>/g)!.join(''))).toBe(before!)
    expect(textOf(html)).toContain(`${first} - Removed ${before} + Added ${after} ${last}`)
  })

  test('side-by-side rows pair a removed line with the added one in its place', () => {
    const rows = hunkRows(compare().hunks[0]!)
    expect(rows[0]).toMatchObject({ kind: 'changed', left: { text: 'The shopper pays by card.' }, right: { text: 'The shopper pays by card or by bank transfer.' } })
    expect(rows.some((r) => r.kind === 'added' && !r.left && r.right?.text === 'A receipt is sent by email.')).toBe(true)
  })

  test('stats, or the same text', () => {
    expect(statsLine(compare())).toEqual({ key: 'specs.versions.compare.stats', values: { added: 1, removed: 0, changed: 1, blocks: 1 } })
    expect(statsLine(compare({ hunks: [] })).key).toBe('specs.versions.compare.same')
    // the places Previous and Next change go through ("Change 1 of 2"), however many blocks one holds
    const one = compare()
    expect(statsLine({ hunks: [one.hunks[0]!, one.hunks[0]!], stats: { ...one.stats, changedBlocks: 11 } }).values.blocks).toBe(2)
  })

  test('next and previous change stay within the changes', () => {
    expect(stepChange(-1, 3, 1)).toBe(0)
    expect(stepChange(-1, 3, -1)).toBe(2)
    expect(stepChange(2, 3, 1)).toBe(2)
    expect(stepChange(0, 3, -1)).toBe(0)
    expect(stepChange(1, 3, 1)).toBe(2)
    expect(stepChange(-1, 0, 1)).toBe(-1)
  })

  test('gutters: + added, - removed, the words to read out; a changed line is removed on the left and added on the right', () => {
    expect(gutterOf('added', 'right')).toEqual({ mark: '+', labelKey: 'specs.versions.compare.added' })
    expect(gutterOf('removed', 'left')).toEqual({ mark: '-', labelKey: 'specs.versions.compare.removed' })
    expect(gutterOf('changed', 'left').mark).toBe('-')
    expect(gutterOf('changed', 'right').mark).toBe('+')
    expect(gutterOf('same', 'left')).toEqual({ mark: ' ', labelKey: null })
  })
})

describe('the words that changed', () => {
  const LONG = 'Release managers can change a recorded freeze, and every creation and change goes into the log of changes. Only they create or change freezes.'
  const NEWER = LONG.replace('creation and change goes', 'creation, change and removal goes')
  const marked = (parts: readonly { text: string; changed: boolean }[] | undefined) => (parts ?? []).filter((part) => part.changed).map((part) => part.text.trim())
  const lines = (removed: string[], added: string[]) => ({
    ...compare().hunks[0]!,
    from: { startLine: 5, lineCount: removed.length, blocks: removed.map((text) => `${text}\n`) },
    to: { startLine: 5, lineCount: added.length, blocks: added.map((text) => `${text}\n`) },
    lines: [...removed.map((text, i) => ({ kind: 'removed' as const, oldNo: 5 + i, text })), ...added.map((text, i) => ({ kind: 'added' as const, newNo: 5 + i, text }))],
  })

  test('a long paragraph with a few other words: only these are marked, on both sides, and no word is lost', () => {
    const { removed, added } = wordMarks([LONG], [NEWER])
    expect(marked(removed.get(0))).toEqual(['creation and'])
    expect(marked(added.get(0))).toEqual(['creation,', 'and removal'])
    expect(added.get(0)!.map((part) => part.text).join('')).toBe(NEWER)
    expect(removed.get(0)!.map((part) => part.text).join('')).toBe(LONG)
  })

  test('a new paragraph above the changed one: the changed one is found, and the new one has no marks', () => {
    const { removed, added } = wordMarks([LONG], ['A freeze has a start, an end and a reason that everybody can read.', NEWER])
    expect([...removed.keys()]).toEqual([0])
    expect([...added.keys()]).toEqual([1])
  })

  test('two texts that have little in common are not one text that was changed; nor is an empty line', () => {
    expect(wordMarks(['The shopper pays by card.'], ['Refunds take three working days.']).added.size).toBe(0)
    expect(wordMarks([''], ['']).added.size).toBe(0)
    expect(wordMarks([LONG], []).removed.size).toBe(0)
  })

  test('two paragraphs that changed keep their order, also when the texts are alike', () => {
    const { removed, added } = wordMarks(['The first freeze ends at 6.', 'The second freeze ends at 8.'], ['The first freeze ends at 7.', 'The second freeze ends at 9.'])
    expect([marked(removed.get(0)), marked(removed.get(1))]).toEqual([['6.'], ['8.']])
    expect([marked(added.get(0)), marked(added.get(1))]).toEqual([['7.'], ['9.']])
  })

  test('a text of many thousand words opens at once, without marks where they would take too long', () => {
    const big = Array.from({ length: 200 }, (_, i) => `${LONG.replaceAll('freeze', `freeze${i}`)} `.repeat(20))
    const started = performance.now()
    const { removed } = wordMarks(big, big.map((text) => `${text}more`))
    expect(performance.now() - started).toBeLessThan(2000)
    expect(removed.size).toBeLessThan(200)
  })

  test('both views show the marks, and name the numbers of their lines', () => {
    const hunk = lines([LONG], ['A freeze has a start, an end and a reason that everybody can read.', NEWER])
    expect([...lineMarks(hunk).left.keys()]).toEqual([5])
    expect([...lineMarks(hunk).right.keys()]).toEqual([6])
    expect(markedBlocks(hunk).map((block) => [block.change, marked(block.parts)])).toEqual([['removed', ['creation and']], ['added', []], ['added', ['creation,', 'and removal']]])
    for (const initialMode of ['rendered', 'lines'] as const) {
      const html = render(createElement(CompareBody, { compare: compare({ hunks: [hunk] }), onBack: noop, initialMode }))
      expect(html.match(/<mark[^>]*>[^<]*/g)?.map((mark) => mark.replace(/<[^>]*>/, ''))).toEqual(['creation and', 'creation,', 'and removal'])
      expect(textOf(html)).toContain('every creation, change and removal goes')
    }
  })
})

describe('the view', () => {
  test('rendered: the title names both sides; removed text is struck and read out as Removed, added text as Added', () => {
    const html = render(createElement(CompareBody, { compare: compare(), onBack: noop }))
    expect(textOf(html)).toContain('Shared with the client compared with Current')
    expect(textOf(html)).toContain('Lines added: 1. Removed: 0. Changed: 1. Places changed: 1.')
    expect(html).toContain('<del')
    expect(html).toContain('<ins')
    expect(html).toMatch(/data-compare-gutter="-"[^>]*>-<\/span><span class="sr-only">Removed <\/span>/)
    expect(html).toMatch(/data-compare-gutter="\+"[^>]*>\+<\/span><span class="sr-only">Added <\/span>/)
    expect(html).toContain('role="radiogroup"')
    expect(html).toContain('aria-checked="true" class="rounded-md border px-2 py-1 text-label-sm border-accent font-medium" data-compare-mode-option="rendered"')
    expect(html).toContain('data-compare-hunk="0"')
    expect(html).toContain('aria-label="Change 1 of 1"')
  })

  test('lines: a table with headers for the screen reader and line numbers on both sides', () => {
    const html = render(createElement(CompareBody, { compare: compare(), onBack: noop, initialMode: 'lines' }))
    expect(html).toContain('data-compare-lines=""')
    expect(html).toContain('<th scope="col">Line before</th>')
    expect(html).toContain('data-compare-row="changed"')
    expect(html).toContain('data-compare-row="added"')
    expect(textOf(html)).toContain('A receipt is sent by email.')
  })

  test('the same text: no changes, and next and previous are off', () => {
    const html = render(createElement(CompareBody, { compare: compare({ hunks: [], stats: { addedLines: 0, removedLines: 0, changedLines: 0, changedBlocks: 0 } }), onBack: noop }))
    expect(textOf(html)).toContain('The two versions have the same text.')
    expect(html).not.toContain('data-compare-hunk')
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-compare-next=""/)
  })

  test('an unnamed version is named by its kind and time', () => {
    const html = render(createElement(CompareBody, { compare: compare({ from: { versionId: '00000000-0000-4000-8000-00000000f001', kind: 'auto', name: null, revision: 3, createdAt: '2026-12-01T09:00:00.000Z', lineCount: 5 } }), onBack: noop }))
    expect(textOf(html)).toMatch(/Automatic version, .+ compared with Current/)
  })
})

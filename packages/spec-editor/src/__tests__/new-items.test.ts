/** A line that a person suggested with Enter below a list item, accepted: an item of its own, whatever else waits there. */
import { describe, expect, test } from 'bun:test'
import { EditorState } from '@tiptap/pm/state'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { parseSpecMarkdown, serializeSpecDoc } from '../codec.ts'
import { applyUndo, reopenPlaces, undoPlaces } from '../decision-undo.ts'
import { newItemsOf } from '../new-items.ts'
import { specSchema } from '../schema.ts'
import { decideSuggestion, proposeSuggestion, suggestionsIn, type SuggestionDecision } from '../suggestions.ts'

function open(lines: readonly string[], kind: 'requirements' | 'tasks' = 'requirements'): EditorState {
  const schema = specSchema(kind)
  return EditorState.create({ schema, doc: schema.nodeFromJSON(parseSpecMarkdown(['# A document', '', ...lines, ''].join('\n'), kind).doc) })
}
const CRITERIA = ['1. WHEN a guest rings THE SYSTEM SHALL open', '2. WHEN nobody rings THE SYSTEM SHALL wait', '3. WHEN it is late THE SYSTEM SHALL ring softly']

/** Where `words` stand, over the borders of marked text. */
function place(doc: ProseMirrorNode, words: string): { from: number; to: number } {
  let found: { from: number; to: number } | null = null
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    const at = node.textBetween(0, node.content.size, undefined, '\ufffc').indexOf(words)
    if (at >= 0) found ??= { from: pos + 1 + at, to: pos + 1 + at + words.length }
    return false
  })
  if (!found) throw new Error(`no "${words}"`)
  return found
}
/** Suggests `text` in the place of `words`, or behind them when it begins with them. */
function suggest(state: EditorState, id: string, words: string, text: string): EditorState {
  const tr = state.tr
  const at = place(state.doc, words)
  if (text.startsWith(words)) proposeSuggestion(tr, { id, kind: 'insert', from: at.to, to: at.to, text: text.slice(words.length) })
  else proposeSuggestion(tr, { id, kind: 'replace', ...at, text })
  return state.apply(tr)
}
function decide(state: EditorState, id: string, decision: SuggestionDecision = 'accept'): EditorState {
  const tr = state.tr
  expect(decideSuggestion(tr, id, decision, true)).toBe(true)
  tr.doc.check()
  return state.apply(tr)
}
const linesOf = (state: EditorState) => serializeSpecDoc(state.doc).replace(/\n+$/, '').split('\n').slice(2)
/** The list after `text` was suggested behind `words` and accepted. */
const after = (lines: readonly string[], words: string, text: string) => linesOf(decide(suggest(open(lines), 's', words, words + text), 's'))
/** The marks and first letters of the items that `id` adds. */
const itemsOf = (state: EditorState, id: string) => newItemsOf(state.doc, suggestionsIn(state.doc, id).get(id)!).map(({ at, mark }) => `${mark} ${state.doc.textBetween(at, at + 6)}`)

describe('a line suggested at the end of an item', () => {
  test('is a criterion of its own with the next number; while it waits, and when it is rejected, the text is as it was', () => {
    const waiting = suggest(open(CRITERIA), 's', 'ring softly', 'ring softly\nWHEN a link is copied THE SYSTEM SHALL say so')
    expect(itemsOf(waiting, 's')).toEqual(['4. WHEN a'])
    expect(linesOf(waiting)).toEqual(CRITERIA)
    expect(linesOf(decide(waiting, 's'))).toEqual([...CRITERIA, '4. WHEN a link is copied THE SYSTEM SHALL say so'])
    expect(linesOf(decide(waiting, 's', 'reject'))).toEqual(CRITERIA)
  })

  test('in the middle it stands where it was written, and every criterion keeps its number', () => {
    expect(after(CRITERIA, 'SHALL open', '\nWHEN x THE SYSTEM SHALL y')).toEqual([CRITERIA[0]!, '4. WHEN x THE SYSTEM SHALL y', CRITERIA[1]!, CRITERIA[2]!])
  })

  test('several lines are several items in their order; empty ones are none, and a mark that was typed or pasted is not doubled', () => {
    expect(after(CRITERIA, 'ring softly', ' and why\n\n4. WHEN x THE SYSTEM SHALL y\nPlain words\n')).toEqual([CRITERIA[0]!, CRITERIA[1]!, `${CRITERIA[2]} and why`, '4. WHEN x THE SYSTEM SHALL y', '5. Plain words'])
    expect(after(['- one', '- two'], 'two', '\n- three\n• four\n* five')).toEqual(['- one', '- two', '- three', '- four', '- five'])
    expect(itemsOf(suggest(open(CRITERIA), 's', 'softly', 'once\n\n- first one\nsecond one'), 's')).toEqual(['4. first ', '5. second'])
    expect(itemsOf(suggest(open(['- one', '- two']), 's', 'one', 'one\nfurther'), 's')).toEqual(['• furthe'])
    expect(itemsOf(suggest(open(['1. Open', '2. Save']), 's', 'Open', 'Open\nWrite some'), 's')).toEqual(['2. Write '])
    // an item without a list mark keeps what looks like one in its middle
    expect(after(['- one'], 'one', '\ntwo - 3. three')).toEqual(['- one', '- two - 3. three'])
  })

  test('a line that says for whom the rule holds or what differs stays below it; one that only looks like it does not', () => {
    const typed = (words: string, more: string, ...italic: string[]) =>
      italic.reduce((state, line) => {
        const at = place(state.doc, line)
        return state.apply(state.tr.addMark(at.from, at.to, state.schema.marks.italic!.create()))
      }, suggest(open(CRITERIA), 's', words, words + more))
    const rule = 'WHEN x THE SYSTEM SHALL y'
    for (const line of ['Variants: DE, AT', 'Value: Days: 14; DE: 30', 'Varianten: nicht CH']) {
      const waiting = typed('SHALL open', `\n${line}`, line)
      expect(itemsOf(waiting, 's')).toEqual([])
      expect(linesOf(decide(waiting, 's'))).toEqual([CRITERIA[0]!, `   _${line}_`, ...CRITERIA.slice(1)])
    }
    // both, and a further rule below them
    const [mark, value] = ['Variants: DE', 'Value: Days: 14; DE: 30']
    expect(linesOf(decide(typed('ring softly', `\n${mark}\n${value}\n${rule}`, mark, value), 's'))).toEqual([...CRITERIA, `   _${mark}_`, `   _${value}_`, `4. ${rule}`])
    // written as in the Markdown
    expect(itemsOf(suggest(open(CRITERIA), 's', 'softly', 'softly\n_Variants: DE_'), 's')).toEqual([])
    // without the slanted letters it says nothing about variants, and neither do other slanted words
    expect(after(['- Name: x'], 'Name: x', '\nValue: 5')).toEqual(['- Name: x', '- Value: 5'])
    expect(linesOf(decide(typed('ring softly', '\nOther words', 'Other words'), 's'))).toEqual([...CRITERIA, '4. _Other words_'])
  })

  test('a list of steps goes on counting as it does for Enter', () => {
    expect(after(['1. Open', '2. Save'], 'Save', '\nClose')).toEqual(['1. Open', '2. Save', '3. Close'])
  })

  test('a list in the item, and what belongs to a criterion, stay with it', () => {
    expect(after(['- one', '  - inner', '- two'], 'one', '\nnew')).toEqual(['- one', '  - inner', '- new', '- two'])
    expect(after(['- one', '  - inner', '- two'], 'inner', '\nnew')).toEqual(['- one', '  - inner', '  - new', '- two'])
expect(after([CRITERIA[0]!, '   - ring twice', CRITERIA[1]!], 'SHALL open', '\nWHEN x THE SYSTEM SHALL y')).toEqual([CRITERIA[0]!, '   - ring twice', '3. WHEN x THE SYSTEM SHALL y', CRITERIA[1]!])
  })

  test('with a correction of the last words it is both', () => {
    const state = decide(suggest(open(CRITERIA), 's', 'softly', 'once\nWHEN x THE SYSTEM SHALL y'), 's')
    expect(linesOf(state)).toEqual([CRITERIA[0]!, CRITERIA[1]!, '3. WHEN it is late THE SYSTEM SHALL ring once', '4. WHEN x THE SYSTEM SHALL y'])
  })
})

describe('in a list whose criteria carry quality targets, and in the steps of a task', () => {
  const TARGET = '   - _Quality target: 95 percent within 2 seconds_'
  const MIXED = [CRITERIA[0]!, TARGET, CRITERIA[1]!, CRITERIA[2]!, TARGET]
  const added = 'WHEN x THE SYSTEM SHALL y'

  test('a new criterion stands below the one above it and its target, and every criterion keeps its number', () => {
    expect(after(MIXED, 'SHALL open', `\n${added}`)).toEqual([...MIXED.slice(0, 2), `4. ${added}`, ...MIXED.slice(2)])
    expect(after(MIXED, 'SHALL wait', ` long\n\n2. ${added}\nWHEN v THE SYSTEM SHALL w`)).toEqual([...MIXED.slice(0, 2), `${MIXED[2]} long`, `4. ${added}`, '5. WHEN v THE SYSTEM SHALL w', ...MIXED.slice(3)])
    expect(after(MIXED, 'ring softly', `\n${added}`)).toEqual([...MIXED, `4. ${added}`])
    expect(itemsOf(suggest(open(MIXED), 's', 'ring softly', `ring softly\n${added}`), 's')).toEqual(['4. WHEN x'])
  })

  test('a line that goes on with the criterion stays in it', () => {
    expect(after(MIXED, 'SHALL open', '\nAND THE SYSTEM SHALL log it')).toEqual([`${MIXED[0]} AND THE SYSTEM SHALL log it`, ...MIXED.slice(1)])
  })

  test('blank lines between the criteria are between the new ones too', () => {
    const loose = MIXED.slice(0, 3).flatMap((line, i) => (i === 0 ? [line] : [line, ''])).slice(0, -1)
    expect(after(loose, 'SHALL open', `\n${added}`)).toEqual([...loose.slice(0, 3), `3. ${added}`, '', loose[3]!])
    expect(after(loose, 'SHALL wait', `\n${added}\nmore`)).toEqual([...loose, '', `3. ${added}`, '', '4. more'])
  })

  test('steps of a task get their bullet, or the next number, below what is indented under them; another task is left alone', () => {
    const PLAN = ['- [ ] 1. Build the bell', '  - Take the plan', '    - The blue one', '  - Order the parts', '  - _Requirements: 1.1_', '- [ ] 2. Test it', '  1. Ring once', '     - _Quality target: loud_', '  2. Ring twice', '- [ ] 3. Sell it', '  1. Ask Ana', '  2. Ask Ben']
    const change = (words: string, more: string) => linesOf(decide(suggest(open(PLAN, 'tasks'), 's', words, words + more), 's'))
    expect(change('Take the plan', '\nCheck it')).toEqual([...PLAN.slice(0, 3), '  - Check it', ...PLAN.slice(3)])
    expect(change('Ring once', '\nListen\nWrite it down')).toEqual([...PLAN.slice(0, 8), '  2. Listen', '  3. Write it down', '  4. Ring twice', ...PLAN.slice(9)])
  })

  test('undone, the document is as before, and only what was added is put back', () => {
    for (const words of ['SHALL open', 'SHALL wait', 'ring softly']) {
      const waiting = suggest(open(MIXED), 's', words, `${words}\n${added}`)
      const accepted = decide(waiting, 's')
      const tr = accepted.tr
      applyUndo(tr, undoPlaces(waiting.doc, 's', ['s'], new Set(['s']))!)
      expect(linesOf(accepted.apply(tr))).toEqual(MIXED)
      const decided = waiting.tr
      decideSuggestion(decided, 's', 'accept', true)
      const again = accepted.tr
      applyUndo(again, reopenPlaces(decided, ['s'])!)
      expect(again.doc.eq(waiting.doc)).toBe(true)
    }
  })
})

describe('a whole line that is suggested to go', () => {
  const TARGET = '   - _Quality target: 95 percent within 2 seconds_'
  const MIXED = [CRITERIA[0]!, TARGET, CRITERIA[1]!, CRITERIA[2]!]
  const gone = (lines: readonly string[], words: string, kind: 'requirements' | 'tasks' = 'requirements') => {
    const state = open(lines, kind)
    const tr = state.tr
    proposeSuggestion(tr, { id: 's', kind: 'delete', ...place(state.doc, words) })
    return state.apply(tr)
  }
  const PLAN = ['- [ ] 1. Build the bell', '  - Take the plan', '    - The blue one', '  - Order the parts', '  - _Requirements: 1.1_', '- [ ] 2. Test it', '  - _Requirements: 1.2_']

  test.each([
    ['a criterion, and its target with it', MIXED, 'WHEN a guest rings THE SYSTEM SHALL open', 'requirements', MIXED.slice(2)],
    ['a criterion between others', MIXED, 'WHEN nobody rings THE SYSTEM SHALL wait', 'requirements', [MIXED[0]!, MIXED[1]!, MIXED[3]!]],
    ['a step of a task', PLAN, 'Order the parts', 'tasks', PLAN.filter((line) => !line.includes('Order'))],
    ['a task without steps', PLAN, 'Test it', 'tasks', PLAN.slice(0, 5)],
  ] as const)('goes when it is accepted: %s', (_what, lines, words, kind, left) => {
    const waiting = gone(lines, words, kind)
    expect(linesOf(decide(waiting, 's', 'reject'))).toEqual([...lines])
    const accepted = decide(waiting, 's')
    expect(linesOf(accepted)).toEqual([...left])
    // and undone it is there again, with what went along
    const tr = accepted.tr
    const places = undoPlaces(waiting.doc, 's')!
    applyUndo(tr, places)
    expect(linesOf(accepted.apply(tr))).toEqual([...lines])
    expect(places[0]!.before.childCount).toBe(lines.length - left.length)
    const decided = waiting.tr
    decideSuggestion(decided, 's', 'accept', true)
    const again = accepted.tr
    const reopened = reopenPlaces(decided, ['s'])!
    applyUndo(again, reopened)
    expect(again.doc.eq(waiting.doc)).toBe(true)
    expect(reopened[0]!.before.childCount).toBe(lines.length - left.length)
  })

  test('a step with others below it, and a task with steps, keep their line: what stands below would belong to somebody else', () => {
    expect(linesOf(decide(gone(PLAN, 'Take the plan', 'tasks'), 's'))).toEqual(PLAN.map((line) => (line.includes('Take') ? '  -' : line)))
    expect(linesOf(decide(gone(PLAN, 'Build the bell', 'tasks'), 's'))).toEqual(PLAN.map((line) => (line.includes('Build') ? '- [ ] 1. ' : line)))
  })

  test('the only criterion goes with its list', () => {
    expect(linesOf(decide(gone(['Text', '', MIXED[0]!, TARGET, '', 'More'], 'WHEN a guest rings THE SYSTEM SHALL open'), 's'))).toEqual(['Text', '', 'More'])
  })
})

describe('a line that stays in its item', () => {
  test.each([
    ['goes on with the criterion', CRITERIA, 'ring softly', '\nAND THE SYSTEM SHALL log it'],
    ['is the second half of a criterion', ['1. WHEN it rings'], 'it rings', '\nTHE SYSTEM SHALL open'],
    ['is the THEN of a criterion in German', ['1. WENN es klingelt'], 'es klingelt', '\nDANN MUSS das System öffnen'],
    ['begins with spaces', ['- one'], 'one', '\n  two'],
    ['is the second half of one in French', ['1. QUAND il sonne'], 'il sonne', '\nALORS le système DOIT ouvrir'],
    ['is the second half of one that begins with S’', ["1. S'il sonne"], 'il sonne', '\nle système DOIT ouvrir'],
  ])('%s', (_what, lines, words, text) => {
    const waiting = suggest(open(lines), 's', words, words + text)
    expect(itemsOf(waiting, 's')).toEqual([])
    const accepted = decide(waiting, 's')
    expect(accepted.doc.child(1).childCount).toBe(lines.length)
    expect(accepted.doc.child(1).lastChild!.textContent).toEndWith(words + text)
  })

  test('that a program wrote in Markdown, where one line break goes on with the item', () => {
    const tr = suggest(open(CRITERIA), 's', 'ring softly', 'ring softly\nfor a while').tr
    decideSuggestion(tr, 's', 'accept')
    expect(serializeSpecDoc(tr.doc)).toEndWith('3. WHEN it is late THE SYSTEM SHALL ring softly\n   for a while\n')
  })

  test('in the middle of an item, in a paragraph and in a heading there is no item to make', () => {
    expect(after(['- one two'], 'one', '\nnew')).toEqual(['- one', '  new two'])
    expect(after(['one'], 'one', '\ntwo')).toEqual(['one', 'two'])
  })
})

describe('other suggestions at the same place', () => {
  const two = () => {
    const first = suggest(open(CRITERIA), 'a', 'ring softly', 'ring softly\nWHEN a THE SYSTEM SHALL b')
    return suggest(first, 'b', 'SHALL b', 'SHALL b\nWHEN c THE SYSTEM SHALL d')
  }
  test('two people each write a criterion below the last one: whichever is accepted first, both are criteria, and a number that was given stays', () => {
    const [a, b] = ['WHEN a THE SYSTEM SHALL b', 'WHEN c THE SYSTEM SHALL d']
    const firstA = decide(two(), 'a')
    expect(linesOf(firstA)).toEqual([...CRITERIA, `4. ${a}`])
    expect(linesOf(decide(firstA, 'b'))).toEqual([...CRITERIA, `4. ${a}`, `5. ${b}`])
    expect(linesOf(decide(firstA, 'b', 'reject'))).toEqual([...CRITERIA, `4. ${a}`])
    const firstB = decide(two(), 'b')
    expect(linesOf(firstB)).toEqual([...CRITERIA, `4. ${b}`])
    expect(linesOf(decide(firstB, 'a'))).toEqual([...CRITERIA, `5. ${a}`, `4. ${b}`])
    expect(linesOf(decide(firstB, 'a', 'reject'))).toEqual([...CRITERIA, `4. ${b}`])
  })

  test('the criterion above it is deleted by another one: the new one stays, whichever is accepted first', () => {
    const add = suggest(open(CRITERIA), 'add', 'ring softly', 'ring softly\nWHEN x THE SYSTEM SHALL y')
    const tr = add.tr
    const { from, to } = place(add.doc, 'WHEN it is late THE SYSTEM SHALL ring softly')
    proposeSuggestion(tr, { id: 'gone', kind: 'delete', from, to })
    const both = add.apply(tr)
    expect(linesOf(decide(decide(both, 'add'), 'gone'))).toEqual([CRITERIA[0]!, CRITERIA[1]!, '4. WHEN x THE SYSTEM SHALL y'])
    expect(linesOf(decide(decide(both, 'gone'), 'add')).at(-1)).toContain('WHEN x THE SYSTEM SHALL y')
  })

  test('undone, the document is as before it was accepted, and it can wait again', () => {
    const waiting = suggest(open(CRITERIA), 's', 'ring softly', 'ring softly and why\nWHEN x THE SYSTEM SHALL y\nWHEN v THE SYSTEM SHALL w')
    const accepted = decide(waiting, 's')
    const tr = accepted.tr
    applyUndo(tr, undoPlaces(waiting.doc, 's', ['s'], new Set(['s']))!)
    expect(serializeSpecDoc(tr.doc)).toBe(serializeSpecDoc(open(CRITERIA).doc))
    const decided = waiting.tr
    decideSuggestion(decided, 's', 'accept', true)
    const again = accepted.tr
    applyUndo(again, reopenPlaces(decided, ['s'])!)
    expect(again.doc.eq(waiting.doc)).toBe(true)
    expect(suggestionsIn(again.doc).get('s')).toMatchObject({ inserted: ' and why\nWHEN x THE SYSTEM SHALL y\nWHEN v THE SYSTEM SHALL w' })
  })
})

test('any lines at the ends of any items, with and without targets, decided in any order: each accepted one is an item with a number of its own, the others leave nothing (400 lists)', () => {
  /** The lines without the targets, each of which must stand below its criterion. */
  const criteriaOf = (state: EditorState, seed: number) => {
    const all = linesOf(state)
    all.forEach((line, i) => {
      const target = /^ +- _Quality target: t(\d+)_$/.exec(line)
      if (target) expect([seed, all[i - 1]]).toEqual([seed, expect.stringMatching(new RegExp(`^\\d+\\. WHEN e${target[1]} `))])
    })
    return all.filter((line) => !line.includes('_Quality target'))
  }
  for (let seed = 1; seed <= 400; seed++) {
    let a = seed
    const pick = (n: number) => {
      a = (a * 48271) % 2147483647
      return a % n
    }
    const count = 1 + pick(4)
    const lines = Array.from({ length: count }, (_, i) => `${i + 1}. WHEN e${i} THE SYSTEM SHALL r${i}`)
    const targets = seed > 200 ? lines.filter(() => pick(2) > 0) : []
    let state = open(lines.flatMap((line, i) => (targets.includes(line) ? [line, `   - _Quality target: t${i}_`] : [line])))
    const texts = new Map<string, string[]>()
    for (let n = 0; n < 1 + pick(4); n++) {
      const words = Array.from({ length: 1 + pick(3) }, (_, k) => `WHEN s${n}k${k} THE SYSTEM SHALL t${n}k${k}`)
      // below a criterion, or below a line that waits there
      const waiting = [...texts.values()].flat()
      const under = waiting.length > 0 && pick(2) ? waiting[pick(waiting.length)]! : `THE SYSTEM SHALL r${pick(count)}`
      const { to } = place(state.doc, under)
      // between the lines of one suggestion it belongs to that one
      const { nodeBefore, nodeAfter } = state.doc.resolve(to)
      if (nodeAfter && nodeBefore!.marks.length > 0 && nodeAfter.marks[0]?.eq(nodeBefore!.marks[0]!)) continue
      const tr = state.tr
      proposeSuggestion(tr, { id: `n${n}`, kind: 'insert', from: to, to, text: `\n${words.join('\n')}` })
      state = state.apply(tr)
      texts.set(`n${n}`, words)
    }
    // all of them at once, and then one of them undone
    const all = [...texts.keys()]
    const one = all[pick(all.length)]!
    const together = state.tr
    for (const id of all) decideSuggestion(together, id, 'accept', true)
    applyUndo(together, undoPlaces(state.doc, one, all, new Set(all))!)
    const left = criteriaOf(state.apply(together), seed).map((line) => line.replace(/^\d+\. /, ''))
    expect([seed, left.sort()]).toEqual([seed, [...lines.map((line) => line.replace(/^\d+\. /, '')), ...all.filter((id) => id !== one).flatMap((id) => texts.get(id)!)].sort()])
    const accepted = new Set<string>()
    const kept: string[] = []
    for (const id of [...texts.keys()].sort(() => pick(3) - 1)) {
      const isAccepted = pick(3) > 0
      const waiting = state
      state = decide(state, id, isAccepted ? 'accept' : 'reject')
      if (!isAccepted) continue
      accepted.add(id)
      kept.push(...texts.get(id)!)
      const undone = state.tr
      applyUndo(undone, undoPlaces(waiting.doc, id, [id], accepted)!)
      const rejected = waiting.tr
      decideSuggestion(rejected, id, 'reject')
      expect([seed, undone.doc.eq(rejected.doc)]).toEqual([seed, true])
    }
    const items = criteriaOf(state, seed).map((line) => /^(\d+)\. (.*)$/.exec(line)!)
    expect([seed, items.map((item) => item[2]!).sort()]).toEqual([seed, [...lines.map((line) => line.replace(/^\d+\. /, '')), ...kept].sort()])
    expect([seed, new Set(items.map((item) => item[1])).size]).toEqual([seed, items.length])
    for (const line of lines) expect(linesOf(state)).toContain(line)
    expect([seed, linesOf(state).filter((line) => line.includes('_Quality target')).length]).toEqual([seed, targets.length])
  }
})

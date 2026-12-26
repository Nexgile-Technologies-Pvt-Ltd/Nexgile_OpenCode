/** SGN-6: a suggestion that turns blocks into others is as small as the change. */
import { describe, expect, test } from 'bun:test'
import { EditorState } from '@tiptap/pm/state'
import { proposeBlocksChange } from '../block-changes.ts'
import { findQuoteInDoc } from '../collab/adapter.ts'
import { decideSuggestion, parseSpecMarkdown, proposeSuggestion, serializeSpecDoc, suggestionsIn } from '../index.ts'
import { specSchema } from '../schema.ts'

const ID = '0192a000-0000-7000-8000-000000000001'
const nodesOf = (markdown: string) => specSchema('requirements').nodeFromJSON(parseSpecMarkdown(markdown, 'requirements').doc)

/** Suggests that `was` becomes `now`; what the suggestion says, and the text once it is accepted or rejected. */
function change(was: string, now: string, numbersStay = false) {
  const doc = nodesOf(was)
  const wanted = nodesOf(now)
  const start = () => {
    const tr = EditorState.create({ doc }).tr
    proposeBlocksChange(tr, { id: ID, from: 0, to: doc.content.size, blocks: wanted.children, numbersStay })
    return tr
  }
  const s = suggestionsIn(start().doc, ID).get(ID)!
  const after = (decision: 'accept' | 'reject') => {
    const tr = start()
    decideSuggestion(tr, ID, decision)
    return serializeSpecDoc(tr.doc, { eol: '\n', finalNewline: true })
  }
  return { parts: s.parts.length, whole: s.parts.some((p) => p.block), deleted: s.deleted, inserted: s.inserted, pending: serializeSpecDoc(start().doc, { eol: '\n', finalNewline: true }), accepted: after('accept'), rejected: after('reject') }
}

describe('proposeBlocksChange', () => {
  const list = (n: string, more = '') => `1. WHEN a person sets a password THE SYSTEM SHALL refuse one with fewer than ${n} characters.\n2. THE SYSTEM SHALL say why.${more}\n`

  test('one number in a list of criteria is the number alone', () => {
    const c = change(list('12'), list('14'))
    expect(c).toMatchObject({ whole: false, deleted: '12', inserted: '14', pending: list('12'), accepted: list('14'), rejected: list('12') })
  })

  test('whole words, whatever letters the two have in common', () => {
    for (const [was, now] of [['11', '111'], ['sign-in', 'sign-on'], ['1.25', '1.35'], ['déjà', 'delà'], ['パスワード', 'パスコード'], ['fifteen', 'sixteen']] as const) {
      const c = change(`At ${was}, no more.\n`, `At ${now}, no more.\n`)
      expect(c).toMatchObject({ whole: false, deleted: was, inserted: now, accepted: `At ${now}, no more.\n`, rejected: `At ${was}, no more.\n` })
    }
  })

  test('a path is one word, from its first folder to its ending', () => {
    for (const [was, now] of [['src/billing/invoice.ts', 'src/billing/invoices.ts'], ['src/pay.ts', 'src/sales/pay.ts'], ['src/web.ts', 'octo-org/web//src/web.ts'], ['20 km/h', '20 km/s']] as const) {
      const c = change(`See #[[file:${was}]], it says so.\n`, `See #[[file:${now}]], it says so.\n`)
      const [deleted, inserted] = [was.split(' ').at(-1)!, now.split(' ').at(-1)!]
      expect(c).toMatchObject({ whole: false, deleted, inserted, accepted: `See #[[file:${now}]], it says so.\n`, rejected: `See #[[file:${was}]], it says so.\n` })
    }
  })

  test('words that come or go', () => {
    expect(change('One two.\n', 'One and two.\n')).toMatchObject({ whole: false, deleted: '', accepted: 'One and two.\n' })
    expect(change('One and two.\n', 'One two.\n')).toMatchObject({ whole: false, inserted: '', accepted: 'One two.\n' })
    expect(change('One.\n', 'One. Two 🔐.\n')).toMatchObject({ whole: false, accepted: 'One. Two 🔐.\n' })
  })

  test('each of two suggestions in one list marks its own words, and is decided alone', () => {
    const both = [list('14'), list('12').replace('say why', 'say how')]
    const suggested = () => {
      const doc = nodesOf(list('12'))
      const tr = EditorState.create({ doc }).tr
      for (const [i, now] of both.entries()) proposeBlocksChange(tr, { id: `s${i}`, from: 0, to: tr.doc.content.size, blocks: nodesOf(now).children })
      return tr
    }
    const waiting = suggestionsIn(suggested().doc)
    expect([...waiting.values()].map((s) => [s.id, s.deleted, s.inserted, s.parts.some((p) => p.block)])).toEqual([['s0', '12', '14', false], ['s1', 'why', 'how', false]])
    const decided = (first: 'accept' | 'reject', second: 'accept' | 'reject') => {
      const tr = suggested()
      decideSuggestion(tr, 's1', second)
      decideSuggestion(tr, 's0', first)
      return serializeSpecDoc(tr.doc, { eol: '\n', finalNewline: true })
    }
    expect(decided('accept', 'reject')).toBe(both[0]!)
    expect(decided('reject', 'accept')).toBe(both[1]!)
    expect(decided('accept', 'accept')).toBe(list('14').replace('say why', 'say how'))
    expect(decided('reject', 'reject')).toBe(list('12'))
  })

  test('two criteria that change are two pieces of one suggestion', () => {
    const c = change(list('12'), list('14').replace('say why', 'say how'))
    expect(c).toMatchObject({ parts: 4, whole: false, accepted: list('14').replace('say why', 'say how'), rejected: list('12') })
  })

  test('items that come at the end of a list are these items alone', () => {
    const third = '\n3. THE SYSTEM SHALL log it.'
    expect(change(list('12'), list('12', third))).toMatchObject({ parts: 1, deleted: '', inserted: 'THE SYSTEM SHALL log it.', pending: list('12'), accepted: list('12', third), rejected: list('12') })
    expect(change(list('12'), list('14', `${third}\n4. THE SYSTEM SHALL tell the person.`))).toMatchObject({
      deleted: '12', inserted: '14\nTHE SYSTEM SHALL log it.\nTHE SYSTEM SHALL tell the person.', accepted: list('14', `${third}\n4. THE SYSTEM SHALL tell the person.`), rejected: list('12'),
    })
    expect(change('- One.\n- Two.\n\nMore.\n', '- One.\n- Two.\n- Three.\n\nMore.\n')).toMatchObject({ deleted: '', inserted: 'Three.', accepted: '- One.\n- Two.\n- Three.\n\nMore.\n' })
  })

  test('items that were accepted one after the other are lists of their own, and one in the Markdown', () => {
    const third = '\n3. THE SYSTEM SHALL log it.'
    const doc = nodesOf(list('12'))
    const accepted = EditorState.create({ doc }).tr
    proposeBlocksChange(accepted, { id: ID, from: 0, to: doc.content.size, blocks: nodesOf(list('12', third)).children })
    decideSuggestion(accepted, ID, 'accept')
    expect([accepted.doc.childCount, serializeSpecDoc(accepted.doc, { eol: '\n', finalNewline: true })]).toEqual([2, list('12', third)])
    const again = '0192a000-0000-7000-8000-000000000002'
    const tr = EditorState.create({ doc: accepted.doc }).tr
    proposeBlocksChange(tr, { id: again, from: 0, to: tr.doc.content.size, blocks: nodesOf(list('14', `${third.replace('log it', 'write it down')}\n4. THE SYSTEM SHALL stop.`)).children })
    expect(suggestionsIn(tr.doc, again).get(again)).toMatchObject({ deleted: '12\nlog it', inserted: '14\nwrite it down\nTHE SYSTEM SHALL stop.' })
    decideSuggestion(tr, again, 'accept')
    expect(serializeSpecDoc(tr.doc, { eol: '\n', finalNewline: true })).toBe(list('14', `${third.replace('log it', 'write it down')}\n4. THE SYSTEM SHALL stop.`))
  })

  test('lists with notes and lists of tasks too, with the blank lines they have', () => {
    const criteria = (limit: string, more = '') => `1. WHEN a run starts THE SYSTEM SHALL finish within ${limit}.\n\n   _Quality target: Time of a run_\n${more}`
    const second = '\n2. THE SYSTEM SHALL keep a log.\n\n   _Quality target: Growth_\n'
    expect(change(criteria('10 minutes'), criteria('12 minutes', second))).toMatchObject({ deleted: '10', inserted: '12\nTHE SYSTEM SHALL keep a log.\nQuality target: Growth', pending: criteria('10 minutes'), accepted: criteria('12 minutes', second) })
    const tasks = '- [ ] 1. Read the file\n  - _Requirements: 1.1_\n- [x] 2. Write it\n'
    expect(change(tasks, `${tasks}- [ ] 3. Test it\n`)).toMatchObject({ parts: 1, deleted: '', accepted: `${tasks}- [ ] 3. Test it\n` })

    // accepted one after the other they are two lists in the document, and the very same text changes nothing
    const both = EditorState.create({ doc: nodesOf(criteria('10 minutes')) }).tr
    proposeBlocksChange(both, { id: ID, from: 0, to: both.doc.content.size, blocks: nodesOf(criteria('10 minutes', second)).children })
    decideSuggestion(both, ID, 'accept')
    const again = '0192a000-0000-7000-8000-000000000003'
    const write = (markdown: string) => {
      const tr = EditorState.create({ doc: both.doc }).tr
      proposeBlocksChange(tr, { id: again, from: 0, to: tr.doc.content.size, blocks: nodesOf(markdown).children })
      return suggestionsIn(tr.doc, again).get(again)
    }
    expect(both.doc.childCount).toBe(2)
    expect(write(criteria('10 minutes', second))).toBeUndefined()
    expect(write(criteria('10 minutes', second.replace('a log', 'a list')))).toMatchObject({ deleted: 'log', inserted: 'list' })
  })

  const five = ['WHEN an operator pauses a contract THE SYSTEM SHALL stop the monthly fee.', 'THE SYSTEM SHALL keep the number.', 'IF the contract is locked THEN THE SYSTEM SHALL refuse the pause.', 'THE SYSTEM SHALL write the pause to the bill.', 'THE SYSTEM SHALL tell the subscriber.']
  const numbered = (items: readonly string[], between = '\n', from = 1) => `${items.map((item, i) => `${from + i}. ${item}`).join(between)}\n`
  const instalments = 'WHILE a phone is paid in instalments THE SYSTEM SHALL go on with them.'

  test('a new criterion in the middle comes at the end, so that the ones after it keep the numbers that tests and tasks name', () => {
    for (const between of ['\n', '\n\n']) {
      const now = numbered([...five.slice(0, 2), instalments, ...five.slice(2)], between)
      const c = change(numbered(five, between), now, true)
      expect(c).toMatchObject({ parts: 1, deleted: '', inserted: instalments, pending: numbered(five, between), accepted: numbered([...five, instalments], between), rejected: numbered(five, between) })
      // two of them, in the order they were written, beside words that change in another one
      const more = change(numbered(five, between), numbered(['THE SYSTEM SHALL ask first.', five[0]!, five[1]!.replace('number', 'SIM card'), instalments, ...five.slice(2)], between), true)
      expect(more).toMatchObject({ deleted: 'number', inserted: 'SIM card\nTHE SYSTEM SHALL ask first.\n' + instalments, accepted: numbered([five[0]!, five[1]!.replace('number', 'SIM card'), ...five.slice(2), 'THE SYSTEM SHALL ask first.', instalments], between) })
    }
  })

  test('a new rule between rules that have an ID comes at the end too, and steps of a sequence keep their order', () => {
    const rules = '- REQ-PAY-001: A refund has a number.\n- REQ-PAY-002: A refund is logged.\n'
    expect(change(rules, rules.replace('- REQ-PAY-002', '- REQ-PAY-003: A refund is counted.\n- REQ-PAY-002'), true)).toMatchObject({ whole: true, deleted: '', inserted: 'REQ-PAY-003: A refund is counted.', accepted: `${rules}- REQ-PAY-003: A refund is counted.\n` })
    for (const [was, now] of [
      ['1. Open the app.\n2. Pay.\n', '1. Open the app.\n2. Sign in.\n3. Pay.\n'],
      ['- One.\n- Two.\n', '- One.\n- Between.\n- Two.\n'],
    ] as const) {
      expect(change(was, now, true)).toMatchObject({ accepted: now, rejected: was, deleted: was.trim().replace(/^(?:\d\.|-) /gm, '') })
    }
  })

  test('an item that goes is struck through alone, and the others keep their numbers', () => {
    const left = `1. ${five[0]}\n2. ${five[1]}\n4. ${five[3]}\n5. ${five[4]}\n`
    // the numbers of the text that is suggested may close the gap or not
    for (const now of [left, numbered(five.filter((_, i) => i !== 2))]) {
      expect(change(numbered(five), now)).toMatchObject({ parts: 1, whole: false, deleted: five[2], inserted: '', pending: numbered(five), accepted: left, rejected: numbered(five) })
    }
    expect(change(numbered(five), numbered([five[0]!, five[1]!, five[3]!.replace('bill', 'invoice'), five[4]!, instalments]))).toMatchObject({
      deleted: `${five[2]}\nbill`, inserted: `invoice\n${instalments}`, accepted: `${left.replace('bill', 'invoice')}6. ${instalments}\n`,
    })
    expect(change('- One.\n- Two **and** three.\n  - Below.\n- Four.\n', '- One.\n- Four.\n')).toMatchObject({ whole: false, deleted: 'Two and three.\nBelow.', accepted: '- One.\n- Four.\n' })
  })

  test('the first criterion of a list that goes on with another one goes alone, and the ones after it keep their numbers', () => {
    // two lists that stand next to each other, as after a suggestion of its own that added the second one: one in the Markdown
    const two = () => {
      const [a, b] = [nodesOf(numbered(five.slice(0, 2))).child(0), nodesOf(numbered(five.slice(2), '\n', 3)).child(0)]
      return EditorState.create({ doc: specSchema('requirements').topNodeType.create(null, [a, b]) }).tr
    }
    const md = (tr: ReturnType<typeof two>) => serializeSpecDoc(tr.doc, { eol: '\n', finalNewline: true }).replace('\n\n', '\n')
    expect(md(two())).toBe(numbered(five))
    const left = `1. ${five[0]}\n2. ${five[1]}\n4. ${five[3]}\n5. ${five[4]}\n`
    const tr = two()
    proposeBlocksChange(tr, { id: ID, from: 0, to: tr.doc.content.size, blocks: nodesOf(left).children, numbersStay: true })
    expect(suggestionsIn(tr.doc, ID).get(ID)).toMatchObject({ deleted: five[2], inserted: '' })
    decideSuggestion(tr, ID, 'accept')
    expect(md(tr)).toBe(left)
    // and the next change of one word there is that word alone
    const next = left.replace('bill', 'invoice')
    proposeBlocksChange(tr, { id: ID, from: 0, to: tr.doc.content.size, blocks: nodesOf(next).children, numbersStay: true })
    expect(suggestionsIn(tr.doc, ID).get(ID)).toMatchObject({ deleted: 'bill', inserted: 'invoice' })
    decideSuggestion(tr, ID, 'accept')
    expect(md(tr)).toBe(next)
  })

  test('a person who takes the first criterion out leaves the others their numbers; the steps of a sequence begin at 1 again', () => {
    for (const [items, from, left] of [
      [five, 1, `2. ${five[1]}\n3. ${five[2]}\n4. ${five[3]}\n5. ${five[4]}\n`],
      [five.slice(3), 7, `8. ${five[4]}\n`],
      [['Open the app.', 'Pay.'], 1, '1. Pay.\n'],
    ] as const) {
      const doc = nodesOf(numbered(items, '\n', from))
      const decided = (decision: 'accept' | 'reject') => {
        const tr = EditorState.create({ doc }).tr
        // the words of the first item: list, item and paragraph open before them
        proposeSuggestion(tr, { id: ID, kind: 'delete', from: 3, to: 3 + items[0]!.length })
        decideSuggestion(tr, ID, decision)
        return serializeSpecDoc(tr.doc, { eol: '\n', finalNewline: true })
      }
      expect([decided('accept'), decided('reject')]).toEqual([left, numbered(items, '\n', from)])
    }
  })

  test('a list whose first item remembers another number than the one it has is still compared by its words', () => {
    // what documents have in which the first criterion of a list went before
    const [a, b] = [nodesOf(numbered(five.slice(0, 2))).child(0), nodesOf(numbered(five.slice(2), '\n', 4)).child(0)]
    const wrong = b.type.create({ ...b.attrs, start: 3 }, b.content)
    for (const lists of [[a, wrong], [wrong]]) {
      const tr = EditorState.create({ doc: specSchema('requirements').topNodeType.create(null, lists) }).tr
      const was = serializeSpecDoc(tr.doc, { eol: '\n', finalNewline: true })
      const now = was.replace('bill', 'invoice')
      proposeBlocksChange(tr, { id: ID, from: 0, to: tr.doc.content.size, blocks: nodesOf(now).children, numbersStay: true })
      expect(suggestionsIn(tr.doc, ID).get(ID)).toMatchObject({ deleted: 'bill', inserted: 'invoice' })
      decideSuggestion(tr, ID, 'accept')
      expect(serializeSpecDoc(tr.doc, { eol: '\n', finalNewline: true })).toBe(now)
    }
  })

  test('more than words is the whole block: a new item in the middle, the first number of a list, a mark, a level, a link', () => {
    for (const [was, now] of [
      [list('12'), list('12').replace('2. THE SYSTEM', '2. THE SYSTEM SHALL log it.\n3. THE SYSTEM')],
      [list('12'), `1. ${list('12').split('2. ')[1]!}`],
      ['One two three.\n', 'One **two** three.\n'],
      ['One two.\n', 'One two and **three**.\n'],
      ['### A\n', '#### A\n'],
      ['See [a](https://a.test).\n', 'See [a](https://b.test).\n'],
      ['One.\n', '- One.\n'],
      ['One.\n', 'One.\n\nTwo.\n'],
    ] as const) {
      const c = change(was, now)
      expect([was, c.whole, c.accepted, c.rejected]).toEqual([was, true, now, was])
    }
  })

  test('words inside a mark keep it', () => {
    expect(change('At least **12 characters** long.\n', 'At least **14 characters** long.\n')).toMatchObject({ whole: false, deleted: '12', inserted: '14', accepted: 'At least **14 characters** long.\n' })
  })

  describe('a passage quoted from the Markdown while a word of it waits as a suggestion', () => {
    const WAITS = '0192a000-0000-7000-8000-000000000009'
    const sentence = 'THE SYSTEM SHALL refuse a password with fewer than 12 characters.'
    /** `12` waits to become `14`; the place of the quoted words. */
    const pending = (exact: string) => {
      const doc = nodesOf(`1. ${sentence}\n\nAt least 14 more.\n`)
      const tr = EditorState.create({ doc }).tr
      proposeBlocksChange(tr, { id: WAITS, from: 0, to: doc.child(0).nodeSize, blocks: [nodesOf(`1. ${sentence.replace('12', '14')}\n`).child(0)] })
      return { tr, found: findQuoteInDoc(tr.doc, { exact, prefix: '', suffix: '' }) }
    }

    test('is found, with what the suggestion adds inside it; and what the suggestion adds is found too', () => {
      const { tr, found } = pending('fewer than 12 characters')
      expect(found.count).toBe(1)
      expect(tr.doc.textBetween(found.from!, found.to!)).toBe('fewer than 1214 characters')
      // as it reads once the suggestion is accepted: the same place
      expect(pending('fewer than 14 characters').found).toEqual(found)
      expect(pending('fewer than 13 characters').found).toEqual({ count: 0 })
      expect([pending('1214').found.count, pending('14').found.count, pending('12').found.count]).toEqual([1, 2, 1])
    })

    test('another suggestion there and the one that waits can be decided in any order', () => {
      const other = 'THE SYSTEM SHALL say no.'
      for (const decisions of [[[ID, 'accept'], [WAITS, 'accept']], [[WAITS, 'accept'], [ID, 'accept']], [[WAITS, 'reject'], [ID, 'accept']], [[ID, 'reject'], [WAITS, 'accept']], [[ID, 'reject'], [WAITS, 'reject']]] as const) {
        const { tr, found } = pending(sentence)
        proposeSuggestion(tr, { id: ID, kind: 'replace', from: found.from!, to: found.to!, text: other })
        for (const [id, decision] of decisions) decideSuggestion(tr, id, decision)
        const accepted = new Set<string>(decisions.filter(([, d]) => d === 'accept').map(([id]) => id))
        const wanted = accepted.has(ID) ? other : accepted.has(WAITS) ? sentence.replace('12', '14') : sentence
        expect([decisions, serializeSpecDoc(tr.doc, { eol: '\n', finalNewline: true })]).toEqual([decisions, `1. ${wanted}\n\nAt least 14 more.\n`])
      }
    })
  })

  describe('a table', () => {
    const table = (...rows: string[]) => ['| Code | When |', '| --- | --- |', ...rows, ''].join('\n')
    const [late, early, twice] = ['| `LATE` | after 90 days |', '| `EARLY` | before the day |', '| `TWICE` | paid already |']

    test('a row that goes is this row alone, and the others stay as they are', () => {
      expect(change(table(late, early, twice), table(late, twice))).toMatchObject({
        parts: 1, deleted: 'EARLY | before the day', inserted: '', pending: table(late, early, twice), accepted: table(late, twice), rejected: table(late, early, twice),
      })
      expect(change(table(late, early), table())).toMatchObject({ parts: 2, inserted: '', accepted: table(), rejected: table(late, early) })
    })

    test('a row that comes is this row alone, wherever it stands', () => {
      for (const now of [[early, late, twice], [late, early, twice], [late, twice, early]]) {
        expect(change(table(late, twice), table(...now))).toMatchObject({ parts: 1, deleted: '', inserted: 'EARLY | before the day', pending: table(late, twice), accepted: table(...now), rejected: table(late, twice) })
      }
      // written with other spaces, and a cell without words
      expect(change(table(late), table(late, early, '| | x |'))).toMatchObject({ parts: 2, inserted: 'EARLY | before the day\n | x', accepted: table(late, early, '|  | x |'), rejected: table(late) })
    })

    test('a table written in another style keeps it while a row waits, and when the row is declined', () => {
      for (const written of ['|Code|When|\n|---|:-:|\n|`LATE`|after 90 days|\n|`TWICE`|paid already|\n', 'Code    | When\n--------|--------------\n`LATE`  | after 90 days\n`TWICE` | paid already\n']) {
        const line = (words: string) => written.split('\n').find((l) => l.includes(words))! + '\n'
        expect(change(written, written + line('TWICE').replace('TWICE', 'NONE'))).toMatchObject({ parts: 1, pending: written, rejected: written })
        expect(change(written, written.replace(line('LATE'), ''))).toMatchObject({ parts: 1, pending: written, rejected: written })
      }
    })

    test('rows that come and go beside a cell that changes are one suggestion', () => {
      const now = table(late.replace('90', '60'), twice, '| `NONE` | no train |')
      const c = change(table(late, early, twice), now)
      expect(c).toMatchObject({ pending: table(late, early, twice), accepted: now, rejected: table(late, early, twice) })
      expect([c.deleted, c.inserted]).toEqual(['90\nEARLY | before the day', '60\nNONE | no train'])
    })

    test('a table with other columns is suggested whole', () => {
      const wider = '| Code | When | Why |\n| --- | --- | --- |\n| `LATE` | after 90 days | x |\n'
      expect(change(table(late), wider)).toMatchObject({ whole: true, accepted: wider, rejected: table(late) })
    })

    test('suggestions beside each other in one table are decided alone, and its other rows can still be quoted', () => {
      const suggested = () => {
        const doc = nodesOf(table(late, early, twice))
        const tr = EditorState.create({ doc }).tr
        const { from, to } = findQuoteInDoc(doc, { exact: 'paid already', prefix: '', suffix: '' })
        proposeSuggestion(tr, { id: 'cell', kind: 'replace', from: from!, to: to!, text: 'was paid' })
        proposeBlocksChange(tr, { id: 'goes', from: 0, to: tr.doc.content.size, blocks: nodesOf(table(late, twice)).children })
        proposeBlocksChange(tr, { id: 'comes', from: 0, to: tr.doc.content.size, blocks: nodesOf(table(late, early, twice, '| `NONE` | no train |')).children })
        return tr
      }
      const { doc } = suggested()
      expect(suggestionsIn(doc).size).toBe(3)
      expect(serializeSpecDoc(doc, { eol: '\n', finalNewline: true })).toBe(table(late, early, twice))
      expect(findQuoteInDoc(doc, { exact: 'after 90 days', prefix: '', suffix: '' }).count).toBe(1)
      for (const order of [['cell', 'goes', 'comes'], ['comes', 'goes', 'cell'], ['goes', 'cell', 'comes']]) {
        for (const reject of [null, ...order]) {
          const tr = suggested()
          for (const id of order) expect(decideSuggestion(tr, id, id === reject ? 'reject' : 'accept')).toBe(true)
          const rows = [late, ...(reject === 'goes' ? [early] : []), reject === 'cell' ? twice : twice.replace('paid already', 'was paid'), ...(reject === 'comes' ? [] : ['| `NONE` | no train |'])]
          expect(serializeSpecDoc(tr.doc, { eol: '\n', finalNewline: true })).toBe(table(...rows))
        }
      }
    })

    test('a row goes with the last of its words, and stays while another cell has some', () => {
      const without = (exact: string) => {
        const doc = nodesOf(table(late, early, twice))
        const tr = EditorState.create({ doc }).tr
        const { from, to } = findQuoteInDoc(doc, { exact, prefix: '', suffix: '' })
        proposeSuggestion(tr, { id: ID, kind: 'delete', from: from!, to: to! })
        decideSuggestion(tr, ID, 'accept')
        return serializeSpecDoc(tr.doc, { eol: '\n', finalNewline: true })
      }
      expect(without('EARLY\nbefore the day')).toBe(table(late, twice))
      expect(without('EARLY\nbefore the day\nTWICE\npaid already')).toBe(table(late))
      expect(without('before the day')).toBe(table(late, '| `EARLY` |  |', twice))
      expect(without('Code\nWhen')).toBe(table(late, early, twice).replace('| Code | When |', '|  |  |'))
    })
  })
})

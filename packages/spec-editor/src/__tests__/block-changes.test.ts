/** SGN-6: a suggestion that turns blocks into others is as small as the change. */
import { describe, expect, test } from 'bun:test'
import { EditorState } from '@tiptap/pm/state'
import { proposeBlocksChange } from '../block-changes.ts'
import { decideSuggestion, parseSpecMarkdown, serializeSpecDoc, suggestionsIn } from '../index.ts'
import { specSchema } from '../schema.ts'

const ID = '0192a000-0000-7000-8000-000000000001'
const nodesOf = (markdown: string) => specSchema('requirements').nodeFromJSON(parseSpecMarkdown(markdown, 'requirements').doc)

/** Suggests that `was` becomes `now`; what the suggestion says, and the text once it is accepted or rejected. */
function change(was: string, now: string) {
  const doc = nodesOf(was)
  const wanted = nodesOf(now)
  const start = () => {
    const tr = EditorState.create({ doc }).tr
    proposeBlocksChange(tr, { id: ID, from: 0, to: doc.content.size, blocks: wanted.children })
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

  test('words that come or go', () => {
    expect(change('One two.\n', 'One and two.\n')).toMatchObject({ whole: false, deleted: '', accepted: 'One and two.\n' })
    expect(change('One and two.\n', 'One two.\n')).toMatchObject({ whole: false, inserted: '', accepted: 'One two.\n' })
    expect(change('One.\n', 'One. Two 🔐.\n')).toMatchObject({ whole: false, accepted: 'One. Two 🔐.\n' })
  })

  test('two criteria that change are two pieces of one suggestion', () => {
    const c = change(list('12'), list('14').replace('say why', 'say how'))
    expect(c).toMatchObject({ parts: 4, whole: false, accepted: list('14').replace('say why', 'say how'), rejected: list('12') })
  })

  test('more than words is the whole block: another item, a mark, a level, a link', () => {
    for (const [was, now] of [
      [list('12'), list('12', '\n3. THE SYSTEM SHALL log it.')],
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
})

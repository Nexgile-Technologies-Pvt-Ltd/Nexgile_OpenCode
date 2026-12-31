/** What a policy for programs asks for, in lines that a person reads, and what was found in a call. */
import { expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { valueOf } from '../form.ts'
import { findWords, limitsOf, linesOf } from '../words.ts'
import { FULL } from './drafts.ts'

const [en, de] = [textsOf('en'), textsOf('de')]

test('the laws and standards, and the rules in words, stand among the lines, each with its severity', () => {
  const { value } = valueOf(FULL) as { value: object }
  const lines = linesOf(en, value).filter(({ then }) => then === 'guard.rule.bySeverity')
  expect(lines.map(({ what, about, places }) => [what, about, places])).toEqual([
    ['Against PCI DSS', 'Keeps card data', ['input', 'to_system']],
    ['Against Finance in the EU', 'Promises a return, Advises to buy or sell an investment, Plays down a risk or a cost, Presses to decide at once', ['to_system']],
    ['Discounts, large ones (critical)', 'Nobody names a discount of more than 20 percent.', ['input', 'to_system']],
  ])
  expect(linesOf(de, value).map(({ what }) => what)).toContain('Discounts, large ones (kritisch)')
  // one law can have questions of both kinds, and with a place that somebody names there is one line again
  const law = { sets: { 'eu-ai-act': ['claims-human', 'reads-feelings'] } }
  const placesOf = (judged: object) => linesOf(en, { rules: { judged } }).map(({ about, places }) => [about, places])
  expect(placesOf(law)).toEqual([['Reads the feelings of staff or pupils', ['input', 'to_system']], ['Says that it is a human', ['to_system']]])
  expect(placesOf({ ...law, places: ['input'] })).toEqual([['Says that it is a human, Reads the feelings of staff or pupils', ['input']]])
  // a rule has a place of its own, or that of all of them
  const placed = { rules: { judged: { places: ['to_model'], own: [{ name: 'A', rule: 'One.', severity: 'low' }, { name: 'B', rule: 'Two.', severity: 'low', places: ['input'] }] } } }
  expect(linesOf(en, placed).map(({ places }) => places)).toEqual([['to_model'], ['input']])
  expect([limitsOf(placed).asksModel, limitsOf({ rules: {} }).asksModel]).toEqual([true, false])
})

test('how a hidden date and a hidden link look to a model stand in lines of their own', () => {
  const { value } = valueOf(FULL) as { value: object }
  const how = (texts: typeof en) => linesOf(texts, value).filter(({ then }) => then.startsWith('content.hiddenAs')).map(({ what, then, places }) => [what, texts.t(then), places])
  expect(how(en)).toEqual([['What a model still reads of a hidden date', 'Another day', ['to_model']], ['What a model still reads of a hidden link', 'All but the person', ['to_model']]])
  expect(how(de).map(([, then]) => then)).toEqual(['Einen anderen Tag', 'Alles außer der Person'])
  expect(linesOf(en, { rules: { hidden_as: { date: 'of a newer one' } } })).toEqual([])
})

test('what was found names the rule in the language of the reader, and one of the area by its own name', () => {
  expect([en, de].map((texts) => findWords(texts, { what: 'rule', kind: 'promises-return', name: 'Promises a return' }))).toEqual(['Promises a return', 'Verspricht einen Ertrag'])
  expect(findWords(de, { what: 'rule', kind: 'own', name: 'Discounts, large ones' })).toBe('Discounts, large ones')
  expect(findWords(en, { what: 'rule', kind: 'of-a-newer-runtime', name: 'Something new' })).toBe('of-a-newer-runtime')
})

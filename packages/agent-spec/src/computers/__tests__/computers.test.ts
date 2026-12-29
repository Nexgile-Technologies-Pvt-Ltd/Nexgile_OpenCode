import { expect, test } from 'bun:test'
import { checkData } from '../../schema/data-check.ts'
import type { ObjectData } from '../../schema/index.ts'
import { alwaysAsked, outputOfComputer } from '../index.ts'

test('what costs money, deletes something or accepts terms is always asked about, in the languages of the portals', () => {
  for (const words of ['Order', 'Order now', 'Buy', 'Pay 12.40', 'Place your order', 'Jetzt kaufen', 'Zahlungspflichtig bestellen', 'Commander', 'Comprar', 'Afrekenen']) expect([words, alwaysAsked(words)]).toEqual([words, 'buy'])
  for (const words of ['Delete', 'Remove article', 'Cancel my order', 'Löschen', 'Stornieren', 'Supprimer', 'Eliminar']) expect([words, alwaysAsked(words)]).toEqual([words, 'delete'])
  for (const words of ['Accept', 'I agree', 'Accept all terms', 'Ich stimme den Bedingungen zu', "J'accepte", 'Unterschreiben']) expect([words, alwaysAsked(words)]).toEqual([words, 'terms'])
  for (const words of ['Search', 'Next page', 'Show orders', 'Suchen', 'Weiter', 'Filter', 'Payments of last year', 'Rechercher', '', 'Undeleted']) expect([words, alwaysAsked(words)]).toEqual([words, null])
})

test('its output is the answer of the agent, with the files of its folder', () => {
  const answer: ObjectData = { type: 'object', properties: { prices: { type: 'integer' } }, required: ['prices'] }
  const { properties, required } = outputOfComputer({ output: answer })
  expect(properties.result).toBe(answer)
  expect(required).toEqual(['result', 'files'])
  expect(checkData(outputOfComputer({ output: answer }), { result: { prices: 40 }, files: [] })).toMatchObject([])
  expect(checkData(outputOfComputer({ output: answer }), { result: { prices: 40 } })).not.toHaveLength(0)
})

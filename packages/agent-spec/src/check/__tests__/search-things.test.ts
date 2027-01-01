/** A search in a knowledge base that says of which customers of the map a document is (USE-11, #2475). */
import { expect, test } from 'bun:test'
import { readPackage } from '../../files/index.ts'
import { placesOfRead } from '../../places/index.ts'
import { answeringConnectionsOf, connectionsOfRead, SearchReadCallSchema } from '../../schema/index.ts'
import { filesWith, searchOf, swap } from '../examples/index.ts'
import { checkPackage } from '../index.ts'
import { good } from './helpers.ts'

const files = filesWith(good('one-customer'), { code: 'search', name: 'a good one' }, searchOf('customer', 'crm'))

test('a search names a thing and the source of its leading part, and nothing is wrong with it', () => {
  expect(checkPackage(files).findings).toEqual([])
})

test('whoever searches needs the right to the source of the customer too, and the documents are the answer', () => {
  const read = readPackage(files).package.model.reads['find-contracts']!
  expect(connectionsOfRead(read)).toEqual(['contracts', 'crm'])
  expect(answeringConnectionsOf(read)).toEqual(['contracts'])
  expect(placesOfRead(read).map(({ path }) => path.join('.'))).toEqual(['call.search', 'call.about'])
})

test('only a knowledge base looks for them', () => {
  const ofPackage = filesWith(files, { code: 'search', name: 'elsewhere' }, [swap('connections.yaml', 'kind: knowledge\n    title: Our contracts\n    base: contracts\n    access: person', 'kind: sharepoint\n    title: Our contracts\n    access: person'), swap('ontology/reads/find-contracts.yaml', 'things:', 'limit: 5, things:')])
  expect(checkPackage(ofPackage).findings.map(({ code, path }) => [code, path.join('.')])).toContainEqual(['WRONG_CONNECTION', 'call.things'])
})

test.each([
  [{ things: ['customer'] }, 'things'],
  [{ across: ['crm'] }, 'across'],
  [{ about: '${input.customer}' }, 'about'],
  [{ things: ['customer', 'customer'], across: ['crm'] }, 'things.1'],
])('one without the other is a mistake: %j', (more, path) => {
  const { error } = SearchReadCallSchema.safeParse({ search: '${input.question}', ...more })
  expect(error?.issues.map((issue) => issue.path.join('.'))).toContain(path)
})

test('a search without things is what it was', () => {
  expect(SearchReadCallSchema.parse({ search: '${input.question}', limit: 5 })).toEqual({ search: '${input.question}', limit: 5 })
})

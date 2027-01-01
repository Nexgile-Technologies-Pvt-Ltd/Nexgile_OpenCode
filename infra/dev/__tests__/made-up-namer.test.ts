import { expect, test } from 'bun:test'
import { newNamesIn, questionAbout, type WhatIsGone } from '../../../apps/platform-api/src/company-map/watch/new-names.ts'
import { madeUpNames, NAMER_FAKE_MODEL, playMadeUpNamer } from '../made-up-namer.ts'

const column = (name: string) => ({ name, type: 'varchar(80)', isNew: true })
const GONE: WhatIsGone = {
  source: 'ERP',
  columns: new Map([['dbo.KNA1', [
    { id: '1', column: 'LAND1', type: 'varchar(3)', used: [], there: [column('COUNTRY'), column('REGION')] },
    { id: '2', column: 'ZZ7', type: 'varchar(3)', used: [], there: [column('COUNTRY'), column('REGION')] },
  ]]]),
  tables: [{ id: '3', table: 'dbo.INVOICE_OLD', columns: ['ID'], used: [], there: [{ table: 'dbo.BILLS', columns: ['ID'], isNew: true }, { table: 'dbo.RETURNS', columns: ['ID'], isNew: true }] }],
}

test('the question of the platform gets an answer that the platform reads: what means the same, and nothing about the rest', () => {
  const { message } = questionAbout(GONE)
  const answer = playMadeUpNamer({ model: NAMER_FAKE_MODEL, messages: [{ role: 'system', content: 'You look.' }, { role: 'user', content: message }] } as never) as { content: string }
  expect([...newNamesIn(answer.content, GONE)!]).toEqual([['1', { is: 'COUNTRY', because: 'language' }], ['3', { is: 'dbo.BILLS', because: 'language' }]])
})
test('another question is for another model', () => {
  for (const message of ['Is it so?', '{"found":[]}', '[]', '']) expect(madeUpNames(message)).toBeNull()
  expect(playMadeUpNamer({ model: 'fake-model', messages: [{ role: 'user', content: questionAbout(GONE).message }] } as never)).toBeUndefined()
})

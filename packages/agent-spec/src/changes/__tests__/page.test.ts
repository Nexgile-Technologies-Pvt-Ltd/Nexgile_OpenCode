/** The page docs/agents/changes.md: its example is a change as it really comes, and it names every kind and risk. */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { example, bytes, textOf } from '../../files/__tests__/helpers.ts'
import { readPackage } from '../../files/index.ts'
import { CHANGE_KINDS, RISKS, describeChanges } from '../index.ts'

const page = readFileSync(resolve(import.meta.dir, '../../../../../docs/agents/changes.md'), 'utf8')

test('the example is a change as it comes', () => {
  const refund = example('v1/refund')
  const path = 'workflows/refund.yaml'
  const edit = (change: (text: string) => string) => readPackage(new Map(refund).set(path, bytes(change(textOf(refund, path))))).package
  const step = '  - { id: first, title: First, kind: read, read: get-invoice, with: { invoiceId: "${input.invoiceId}" } }\n'
  const { changes } = describeChanges(edit((text) => text.replace('deadline: 48h', 'deadline: 24h')), edit((text) => text.replace('\nsteps:\n', `\nsteps:\n${step}`)))
  const shown = JSON.parse(/```json\n([\s\S]*?)```/.exec(page)![1]!)
  expect(changes.find(({ key }) => key === 'step.deadline')).toEqual(shown)
})

test('it names every kind and every risk', () => {
  for (const word of [...CHANGE_KINDS, ...RISKS]) expect(page).toContain(`\`${word}\``)
})

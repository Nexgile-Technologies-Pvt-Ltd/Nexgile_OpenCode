import { expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { functionsOf } from '../index.ts'

const output = { type: 'object', properties: { tax: { type: 'string' } }, required: ['tax'] }
const code = (id: string, more: object = {}) => ({ id, title: id, kind: 'code', connection: 'prices', function: 'computeTax', version: '1.2', with: {}, output, ...more })
const pkg = (more: Partial<Record<keyof AgentPackage, unknown>>) => ({ reads: {}, actions: {}, workflows: {}, ...more }) as unknown as AgentPackage

test('the functions of the reads, of the actions and of every step, each of them once', () => {
  const found = functionsOf(
    pkg({
      reads: {
        'get-order': { connection: 'shop', call: { function: 'getOrder', version: '1' }, output },
        'get-invoice': { connection: 'ledger', call: { method: 'GET', path: '/invoices/{id}' }, output },
        // another read may use the same function
        'get-order-again': { connection: 'shop', call: { function: 'getOrder', version: '1' }, output },
      },
      actions: { book: { connection: 'shop', call: { function: 'book', version: '2' }, key_sent_as: 'none' } },
      workflows: {
        one: {
          steps: [
            code('first'),
            { id: 'which', kind: 'choose', branches: [{ when: 'true', steps: [code('inside', { version: '1.3' })] }], otherwise: { steps: [code('else', { connection: 'other' })] } },
          ],
        },
        two: { steps: [code('same'), { id: 'done', kind: 'end', result: 'done' }] },
      },
    }),
  )
  expect(found.map(({ connection, name, version, kind }) => `${connection} ${name}@${version} ${kind}`)).toEqual([
    'shop getOrder@1 read', 'shop book@2 action', 'prices computeTax@1.2 read', 'prices computeTax@1.3 read', 'other computeTax@1.2 read',
  ])
  expect(found[0]!.outputSchema).toEqual(output)
  expect(found[1]!.outputSchema).toBeNull()
})

test('a package without any needs none', () => {
  expect(functionsOf(pkg({ reads: { a: { connection: 'ledger', call: { method: 'GET', path: '/' } } } }))).toEqual([])
})

/** A rule on the page "Which rules ask people most": it has the name that the package gives it, whatever asks (docs/agents/approvals.md, "A rule that asks too often"). */
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Answer } from '../../api/client.ts'
import '../../i18n/all.ts'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { OneRule } from '../pages/AskedOften.tsx'

type Rule = Answer<'approvals.asked_often'>['rules'][number]
const RULE: Rule = {
  package: 'orders', packageTitle: 'Orders', workflow: 'order', workflowTitle: 'Order from a supplier', rule: 'action:book-refund', title: 'Book a refund', when: 'decimal(${input.amount}) >= 500',
  asked: 1, yes: 0, no: 0, wanted: 0, nobody: 0, withdrawn: 0, waiting: 1, amounts: [],
}

function read(change: Partial<Rule>): string {
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  return renderToStaticMarkup(
    <ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory: createMemory(), window })}>
      <OneRule rule={{ ...RULE, ...change }} />
    </ConsoleProvider>,
  ).replace(/<[^>]*>/g, ' ').replaceAll(/\s+/g, ' ').trim()
}

test('an action, a rule and a check have the sentence of the page of an approval', () => {
  expect(read({})).toStartWith('The action “Book a refund” asks for a person. Orders · Order from a supplier')
  expect(read({})).toContain('1 still waits.')
  expect(read({ rule: 'rule:who-approves', title: 'Who approves' })).toStartWith('The rule “Who approves” asks for a person.')
  expect(read({ rule: 'content-check', title: null, when: null })).toStartWith('The check of the content')
})

test('a package that says no name is called by its ids', () => {
  expect(read({ title: null, packageTitle: null, workflowTitle: null })).toStartWith('The action “book-refund” asks for a person. orders · order')
  expect(read({ rule: 'action:constructor', title: null })).toStartWith('The action “constructor” asks for a person.')
})

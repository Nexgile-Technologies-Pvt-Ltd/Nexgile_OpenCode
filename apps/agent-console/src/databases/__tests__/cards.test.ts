import { expect, test } from 'bun:test'
import { connectionForms } from '@nexgile/agent-runtime/connectors'
import { cardsOf, databasesOf } from '../cards.ts'

test('the cards are the databases that a Runtime knows, and no system with documents and no search index', () => {
  const { forms } = connectionForms()
  expect(new Set(forms.filter(({ system }) => system !== null).map(({ kind }) => kind)).size).toBeGreaterThan(1)
  const cards = cardsOf([...databasesOf(forms).keys()])
  // each has words of its own for how somebody signs in: one without them is no database, or a new one that this page has to learn
  expect(cards.filter(({ ways }) => ways === null)).toEqual([])
  expect(cards.map(({ systems: [first] }) => first)).toEqual(['postgresql', 'sqlserver', 'oracle', 'mysql', 'snowflake', 'databricks', 'bigquery', 'redshift', 'mongodb', 'dynamodb'])
})

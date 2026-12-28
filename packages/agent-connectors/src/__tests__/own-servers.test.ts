/** A system that a company can also run on its own servers has two descriptions. A package that works with one of them works with the other. */
import { expect, test } from 'bun:test'
import { readApp } from '../../scripts/read.ts'
import type { AppDescription } from '../schema/index.ts'

/** The same without what only a person reads, and without the addresses of the vendor's documents. */
const bare = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(bare)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).filter(([name, inner]) => !['docs', 'about', 'words'].includes(name) && !(name === 'title' && (typeof inner === 'string' || 'en' in (inner as object)))).map(([name, inner]) => [name, bare(inner)]))
}
const seen = ({ actions, starts = {} }: AppDescription) => ({
  actions: Object.fromEntries(Object.entries(actions).map(([name, { version, input, output, repeat, record, undo, own_fields, holds_version }]) => [name, bare({ version, input, output, repeat, record, undo, own_fields, holds_version })])),
  starts: Object.fromEntries(Object.entries(starts).map(([name, { version, input, output, only }]) => [name, bare({ version, input, output, only })])),
})

test.each([['jira', 'jira-data-center'], ['confluence', 'confluence-data-center']])('%s and %s have the same actions and starts, with the same input and output', (cloud, own) => {
  const [one, other] = [seen(readApp(cloud)), seen(readApp(own))]
  expect(Object.keys(one.actions).length).toBeGreaterThan(0)
  expect(other).toEqual(one)
})

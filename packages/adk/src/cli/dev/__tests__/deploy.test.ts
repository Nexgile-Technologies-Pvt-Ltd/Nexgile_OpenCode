import { expect, test } from 'bun:test'
import { parse } from 'yaml'
import { exampleFor } from '../deploy.ts'

test('a connection that is missing gets an example of its kind, and a ready one the example of its system', () => {
  expect(parse(exampleFor({ kind: 'app', app: 'todoist' }))).toEqual({ kind: 'app', settings: { app: 'todoist', sign_in: 'key' }, secret: { env: 'TODOIST_KEY' } })
  for (const kind of ['a2a', 'http', 'mcp', 'sql'] as const) expect(parse(exampleFor({ kind }))).toMatchObject({ kind, settings: expect.any(Object) })
  // a system that this version does not know, and a connection that the package does not name
  for (const given of [{ kind: 'app', app: 'toString' } as const, undefined]) expect(parse(exampleFor(given))).toMatchObject({ kind: 'http' })
  expect(exampleFor({ kind: 'app', app: 'todoist' })).not.toContain('\n')
})

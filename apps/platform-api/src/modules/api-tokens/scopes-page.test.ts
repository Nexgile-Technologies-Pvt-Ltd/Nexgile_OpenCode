/** docs/cloud/api-tokens.md lists every scope a token can have, with the lowest role the token dialog shows for it. */
import { expect, test } from 'bun:test'
import { API_TOKEN_SCOPES } from '@nexgile/platform-client'

test('the page about API tokens has a row for each scope', async () => {
  const page = await Bun.file(new URL('../../../../../docs/cloud/api-tokens.md', import.meta.url)).text()
  const rows = new Map([...page.matchAll(/^\| `([a-z_]+:[a-z]+)` \|.*\| ([a-z]+)[^|]*\|$/gm)].map((m) => [m[1]!, m[2]!]))
  expect(Object.fromEntries(rows)).toEqual(Object.fromEntries(API_TOKEN_SCOPES.map((s) => [s.scope, s.minRole])))
})

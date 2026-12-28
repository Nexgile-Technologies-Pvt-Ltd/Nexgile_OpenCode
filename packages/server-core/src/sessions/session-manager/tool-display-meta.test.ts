import { expect, test } from 'bun:test'
import type { LoadedSource } from '@nexgile/shared/sources'
import { resolveToolDisplayMeta } from './tool-display-meta'

const source = (slug: string, name: string) => ({ config: { slug, name } }) as unknown as LoadedSource

test('a call to the specs that a chat has by itself has their name in the chat; the workspace\'s own source keeps its own (CWK-1)', async () => {
  const call = 'mcp__nexgile-specs__get_work_item'
  expect(await resolveToolDisplayMeta(call, {}, '/none', [])).toEqual({ displayName: 'Nexgile Specs', category: 'source' })
  expect(await resolveToolDisplayMeta(call, {}, '/none', [source('nexgile-specs', 'Our specs')])).toMatchObject({ displayName: 'Our specs' })
  expect(await resolveToolDisplayMeta('mcp__other__get_work_item', {}, '/none', [])).toBeUndefined()
})

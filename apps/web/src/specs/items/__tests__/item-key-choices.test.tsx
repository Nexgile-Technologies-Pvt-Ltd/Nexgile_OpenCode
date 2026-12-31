/** WLK-6: "Waits for" and "Part of" offer the items of the project by key and title. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { findItemKeys, KEY_CHOICES, KeyOptions } from '../ItemKeyChoices'

const SCOPE = { orgId: 'org', projectId: 'project', projectKey: 'HIRE' }

function clientOf(items: Array<{ key: string; title: string }> = []) {
  const asked: Array<Record<string, unknown>> = []
  const call = async (route: string, input: { params: unknown; query: Record<string, unknown> }) => {
    asked.push({ route, params: input.params, ...input.query })
    return { items, nextCursor: null }
  }
  return { asked, client: { call } as unknown as Pick<SpecsClient, 'call'> }
}

describe('what a field for a key offers', () => {
  test('asks for the items whose title has the words, without the canceled ones', async () => {
    const { asked, client } = clientOf([{ key: 'HIRE-6', title: 'Reserve a tool' }])
    expect(await findItemKeys(client, SCOPE, '  reserve ')).toEqual([{ key: 'HIRE-6', title: 'Reserve a tool' }])
    expect(asked).toEqual([{ route: 'specs.workItems.list', params: { orgId: 'org', projectId: 'project' }, q: 'reserve', status: ['backlog', 'ready', 'blocked', 'in_progress', 'in_review', 'done'], sort: ['-updated_at'], fields: ['title'], limit: KEY_CHOICES }])
  })

  test('nothing written, or the beginning of a key: the items of the project', async () => {
    const { asked, client } = clientOf()
    for (const words of ['', '   ', 'h', 'HIRE', 'hire-']) await findItemKeys(client, SCOPE, words)
    expect(asked.map((one) => 'q' in one)).toEqual([false, false, false, false, false])
    for (const words of ['HIRE-6', '6', 'hired']) await findItemKeys(client, SCOPE, words)
    expect(asked.slice(5).map((one) => one.q)).toEqual(['HIRE-6', '6', 'hired'])
  })

  test('sends nothing that the server refuses: no control characters, 200 at most', async () => {
    const { asked, client } = clientOf()
    await findItemKeys(client, SCOPE, 'a\u0000b\tc')
    await findItemKeys(client, SCOPE, 'x'.repeat(500))
    expect(asked.map((one) => one.q)).toEqual(['a b c', 'x'.repeat(200)])
  })

  test('the item itself, and what it waits for already, is not offered', () => {
    const html = renderToStaticMarkup(<KeyOptions id="keys" except={['HIRE-1', 'HIRE-2']} items={[{ key: 'HIRE-1', title: 'Show' }, { key: 'HIRE-2', title: 'Charge' }, { key: 'HIRE-6', title: 'Reserve <a> tool' }, { key: 'HIRE-7' }]} />)
    expect(html).toBe('<datalist id="keys" data-item-key-choices=""><option value="HIRE-6" label="HIRE-6 Reserve &lt;a&gt; tool"></option><option value="HIRE-7" label="HIRE-7"></option></datalist>')
  })
})

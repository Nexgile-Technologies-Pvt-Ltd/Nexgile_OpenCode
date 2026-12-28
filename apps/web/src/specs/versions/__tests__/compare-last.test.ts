/** PGE-2: Compare with the last version, from the menu of a document: which two are shown, and that there may be none yet. */
import { afterEach, describe, expect, test } from 'bun:test'
import { compareWithLast } from '../compare-last'
import { setVersionView, versionViewOf } from '../store'
import { DOC, fakeClient, ORG, version } from './fixtures'

const at = { orgId: ORG, documentId: DOC }
afterEach(() => setVersionView(DOC, { kind: 'live' }))

const shown = async (versions: ReturnType<typeof version>[], revision: number) => {
  const client = fakeClient({ 'specs.versions.list': () => ({ items: versions, nextCursor: null }), 'specs.document.get': () => ({ revision }) })
  return { answer: await compareWithLast(client, at), view: versionViewOf(DOC), calls: client.calls }
}

describe('Compare with the last version', () => {
  test('somebody wrote after the newest version: from it to the text as it is now', async () => {
    const newest = version({ revision: 5 })
    const { answer, view, calls } = await shown([newest, version({ revision: 2 })], 7)
    expect(answer).toBe(true)
    expect(view).toMatchObject({ kind: 'compare', from: newest.id })
    // two versions are enough, however old the document is
    expect(calls.find((call) => call.id === 'specs.versions.list')!.req).toMatchObject({ query: { limit: 2 } })
  })

  test('nobody did: from the version before it', async () => {
    const newest = version({ revision: 5 })
    const before = version({ revision: 2, createdAt: '2026-12-01T09:00:00.000Z' })
    expect((await shown([newest, before], 5)).view).toMatchObject({ kind: 'compare', from: before.id, to: newest.id })
  })

  test('no version yet: it says so, and the text stays on the screen', async () => {
    expect(await shown([], 1)).toMatchObject({ answer: false, view: { kind: 'live' } })
  })
})

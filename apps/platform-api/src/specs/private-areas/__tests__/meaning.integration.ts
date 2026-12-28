/**
 * KNW-3 on PostgreSQL with pgvector: the search by meaning finds what somebody keeps for themselves for that person alone, though it is
 * the nearest of all. Skipped on a server without the extension, as knowledge-meaning.integration.ts is.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { serverHasVector } from '@nexgile/db/src/testing.ts'
import { fillMeaning, meaningOf, pretendMeaning } from '../../../../test/helpers/pretend-meaning.ts'
import { vectorLiteral } from '../../../knowledge/embed/fill.ts'
import { privateWorld, SECRET, type PrivateWorld, type Who } from './world.ts'

setDefaultTimeout(60_000)
const vector = await serverHasVector()
const model = pretendMeaning()

let p: PrivateWorld

beforeAll(async () => {
  if (!vector) return
  p = await privateWorld({ deps: { embedder: model } })
}, 120_000)
afterAll(() => p?.close(), 60_000)

const search = async (who: Who, q: string) =>
  ((await p.app.call(p.P[who], 'GET', p.of(p.project.id, `/knowledge/search?${new URLSearchParams({ q, limit: '20' })}`))).body.hits as Array<{ name: string; match?: string; private?: true }>).map((h) => `${h.name} ${h.match}${h.private ? ' private' : ''}`)

describe.skipIf(!vector)('the search by meaning', () => {
  test('finds a private page for its person alone, one by one and by the index over all vectors', async () => {
    const { pia, lead } = p.P
    await p.upload(lead, p.project.id, 'everybody.md', '# Refunds\n\nA refund needs a receipt.')
    const area = await p.areaOf(pia)
    // the words of the question are in none of hers: only their meaning is
    await p.upload(pia, area, `${SECRET}.md`, '# Costs\n\n## Ceiling\n\nWe reimburse at most 80 euros a night.')
    await p.runJobs()
    const before = await search('eddie', 'refund')
    expect(await fillMeaning(p.w, model)).toBe(2)

    expect((await search('pia', 'refund')).sort()).toEqual([`${SECRET}.md meaning private`, 'everybody.md both'])
    for (const who of ['owner', 'admin', 'lead', 'eddie'] as const) expect([who, await search(who, 'refund')]).toEqual([who, ['everybody.md both']])
    expect(before).toEqual(['everybody.md words'])

    // the function itself, asked for her area and for the project, by each of them
    const question = vectorLiteral(meaningOf('refund'))
    const names = (userId: string, projectId: string) =>
      p.w.t.db.withOrg(
        p.A,
        async (tx) => {
          const by = (exact: number) => tx.sql<{ name: string }>`select name from knowledge_search_meaning(${model.model}, ${question}::real[], true, ${projectId}::uuid, 50, 0::real, '{}'::text[], null::text, ${exact})`
          return [await by(10_000), await by(0)].map((rows) => rows.map((r) => r.name))
        },
        { userId },
      )
    expect(await names(pia.userId, area)).toEqual([[`${SECRET}.md`], [`${SECRET}.md`]])
    expect(await names(p.P.owner.userId, area)).toEqual([[], []])
    expect(await names(p.P.owner.userId, p.project.id)).toEqual([['everybody.md'], ['everybody.md']])
  })
})

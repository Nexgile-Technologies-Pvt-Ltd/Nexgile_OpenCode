/**
 * OPN-1 on PostgreSQL through platform-api: a program reads long lists page by page, and makes nothing twice when it asks again with the same
 * key. Run by `bun run test:platform studio/programs/__tests__/pages`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { StudioProjectList, StudioVersionList } from '@nexgile/platform-client'
import type { Answer } from '../../../../test/helpers/two-orgs.ts'
import { REFUND } from '../../ontology/__tests__/map-world.ts'
import { pipelineWorld, type PipelineWorld } from './pipeline-world.ts'

setDefaultTimeout(120_000)

let p: PipelineWorld
const made: string[] = []
beforeAll(async () => {
  p = await pipelineWorld('programs-pages')
  for (let n = 0; n < 7; n++) {
    // two of them changed at the very same moment, so the id decides
    if (n !== 3) p.r.m.w.clock.now += 61_000
    made.push((await p.call(p.build, 'POST', '/projects', { title: `Project ${n}` })).body.id)
  }
})
afterAll(() => p?.close())
beforeEach(() => {
  p.r.m.w.clock.now += 61_000
})

const listed = async (query: string): Promise<StudioProjectList> => StudioProjectList.parse((await p.call(p.build, 'GET', `/projects${query}`)).body)
async function allPages(limit: number, query = ''): Promise<string[][]> {
  const pages: string[][] = []
  for (let cursor: string | null = ''; cursor !== null;) {
    const page: StudioProjectList = await listed(`?limit=${limit}${cursor && `&cursor=${cursor}`}${query}`)
    pages.push(page.projects.map(({ id }) => id))
    cursor = page.nextCursor
  }
  return pages
}

describe('the projects in pages', () => {
  test('of every size hold each project once, in the order of the whole list', async () => {
    const whole = await listed('')
    expect([whole.projects.length, whole.nextCursor]).toEqual([7, null])
    const ids = whole.projects.map(({ id }) => id)
    expect([...ids].sort()).toEqual([...made].sort())
    for (const limit of [1, 2, 3, 6, 7, 8, 500]) {
      const pages = await allPages(limit)
      expect([limit, pages.flat()]).toEqual([limit, ids])
      expect(pages.length).toBe(Math.max(1, Math.ceil(7 / limit)))
    }
  })

  test('hold only what the person of the token sees, and the deleted ones have pages of their own', async () => {
    const [hidden, gone, second] = made as [string, string, string]
    await p.r.m.w.t.admin`update studio_projects set access = 'people' where id = ${hidden}`
    const viewer = await p.token(p.A.viewer, ['studio:read'])
    const seen = StudioProjectList.parse((await p.call(viewer, 'GET', '/projects?limit=6')).body)
    expect([seen.projects.length, seen.nextCursor, seen.projects.some(({ id }) => id === hidden)]).toEqual([6, null, false])
    for (const id of [gone, second]) expect((await p.call(p.build, 'DELETE', `/projects/${id}`)).status).toBeLessThan(300)
    expect(new Set((await allPages(1, '&deleted=true')).flat())).toEqual(new Set([gone, second]))
    expect((await allPages(2)).flat()).toHaveLength(5)
  })

  test('refuse a cursor that nobody made here, and a page of nothing or of too many', async () => {
    const refused = async (query: string) => {
      const { status, body }: Answer = await p.call(p.build, 'GET', `/projects${query}`)
      return [status, body.error?.code, body.error?.details?.[0]?.path]
    }
    for (const cursor of ['x', 'bm90LWEtY3Vyc29y', '%00', '']) expect([cursor, ...(await refused(`?cursor=${cursor}`))]).toEqual([cursor, 400, 'validation_failed', 'query.cursor'])
    for (const limit of ['0', '501', '-1', 'x', '1.5']) expect([limit, ...(await refused(`?limit=${limit}`))]).toEqual([limit, 400, 'validation_failed', 'query.limit'])
  })
})

test('a thousand versions are read page by page, and each page is there quickly', async () => {
  const id = made[5]!
  const [{ org }] = await p.r.m.w.t.admin`select org_id as org from studio_projects where id = ${id}`
  await p.r.m.w.t.admin`
    insert into studio_versions (org_id, project_id, version, made_by, created_by, message, based_on, file_count, size_bytes, changed_count)
    select ${org}, ${id}, n, 'person', ${p.A.editor.userId}, 'Build ' || n, n - 1, 0, 0, 0 from generate_series(2, 1000) n`
  await p.r.m.w.t.admin`update studio_projects set version = 1000 where id = ${id}`
  const seen: number[] = []
  const times: number[] = []
  for (let before: number | undefined = undefined; ;) {
    const from = performance.now()
    const page: StudioVersionList = StudioVersionList.parse((await p.call(p.build, 'GET', `/projects/${id}/versions?limit=100${before === undefined ? '' : `&before=${before}`}`)).body)
    times.push(performance.now() - from)
    seen.push(...page.versions.map(({ version }) => version))
    if (!page.more) break
    before = page.versions.at(-1)!.version
  }
  expect(seen).toEqual(Array.from({ length: 1_000 }, (_, n) => 1_000 - n))
  expect(times.sort((a, b) => a - b)[Math.floor(times.length * 0.95)]).toBeLessThan(1_000)
})

test('making tests again with the same key makes them once', async () => {
  const id = await p.r.m.project(REFUND)
  const key = { 'idempotency-key': crypto.randomUUID() }
  const make = () => p.call(p.build, 'POST', `/projects/${id}/tests/made`, { base: 1 }, key)
  const first = await make()
  expect([first.status, first.text.slice(0, 300)]).toEqual([200, expect.any(String)])
  const version = await p.version(id)
  const again = await make()
  expect([again.status, again.body, again.headers.get('idempotent-replayed'), await p.version(id)]).toEqual([200, first.body, 'true', version])
})

/**
 * DPH-7 on PostgreSQL, through HTTP: a project from before with 20 features that have a second page of the same name each. After joining all of
 * them no link of the project leads nowhere (issue #2242, "Links that lead nowhere after joining 20 pairs: 0"), and nothing of the specs is left behind.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { joinWorld, type JoinWorld } from './join-world.ts'
import { good, PAY, requirementsOf, SHIP } from './one-page-world.ts'

setDefaultTimeout(180_000)

const PAIRS = 20
let o: JoinWorld
beforeAll(async () => {
  o = await joinWorld('onepagemany')
}, 120_000)
afterAll(() => o?.close(), 60_000)

test('twenty pairs: every link and every old address leads to a page that is there', async () => {
  const projectId = await o.project()
  const made: Array<{ feature: string; spec: { id: string; slug: string; requirementsId: string }; design: string; title: string }> = []
  for (let i = 0; i < PAIRS; i++) {
    if (i % 12 === 0) o.nextHour()
    const title = `Part ${String(i + 1).padStart(2, '0')}`
    const { feature, spec } = await o.pair(projectId, title)
    const docs = await o.documentsOf(spec.id)
    await o.write(docs.design, `# Design: ${title}\n\n## Overview\n\nOne table for ${title}.\n`, 'design')
    made.push({ feature, spec, design: docs.design, title })
  }
  o.nextHour()
  // each spec leads to the next one, to its criteria and its design; a page of the project leads to all of them, and to the features
  const at = (slug: string, file = 'requirements') => `specs/${slug}/${file}.md`
  for (const [i, m] of made.entries()) {
    const next = made[(i + 1) % PAIRS]!
    await o.write(m.spec.requirementsId, `${requirementsOf(m.title, [PAY, SHIP])}\n## Glossary\n\n- **Order**: see [the next one](../${next.spec.slug}/requirements.md#requirement-2-choose-an-address), [its design](../${next.spec.slug}/design.md) and [its page](../../features/${next.title.toLowerCase().replace(' ', '-')}.md).\n`, 'requirements')
    await o.comment(m.spec.requirementsId, `Which cards in ${m.title}?`, 'charge the card once')
  }
  const map = await o.feature(projectId, 'Map', `# Map\n\n## Overview\n\n${made.map((m) => `- [${m.title}](../${at(m.spec.slug)}), [how](../${at(m.spec.slug, 'design')})`).join('\n')}\n`, 'map')
  const counted = async () =>
    ((await o.w.t.admin`
      select count(*)::int as links, count(*) filter (where l.target_document_id is null or t.deleted_at is not null or s.deleted_at is not null)::int as nowhere
      from spec_document_links l join spec_documents d on d.id = l.document_id and d.deleted_at is null left join specs ds on ds.id = d.spec_id
        left join spec_documents t on t.id = l.target_document_id left join specs s on s.id = t.spec_id
      where l.project_id = ${projectId} and l.kind = 'document' and ds.deleted_at is null`) as Array<{ links: number; nowhere: number }>)[0]
  const all = { links: PAIRS * 5, nowhere: 0 }
  // the links of a text are read just after it is stored
  const settled = async () => {
    for (let i = 0; i < 100 && !Bun.deepEquals(await counted(), all); i++) await Bun.sleep(50)
    return counted()
  }
  expect(await settled()).toEqual(all)

  const list = await o.listOf(projectId)
  expect([list.total, list.pairs.flatMap((p) => p.reasons)]).toEqual([PAIRS, []])
  const began = performance.now()
  const took: number[] = []
  for (const p of list.pairs) {
    const from = performance.now()
    good(await o.join(projectId, p.featureId, p.specId))
    took.push(performance.now() - from)
  }
  console.log(`20 pairs in ${Math.round(performance.now() - began)} ms, the slowest in ${Math.round(Math.max(...took))} ms`)

  expect(await settled()).toEqual(all)
  // the same when the pages are written again, so that each link is looked up by its path
  for (const id of [map, ...made.map((m) => m.feature)]) await o.write(id, `${(await o.markdownOf(id)).trimEnd()}\n\nRead again.\n`)
  await Bun.sleep(1000)
  expect(await settled()).toEqual(all)

  for (const m of made) {
    const { movedTo } = (await o.bySlug(projectId, m.spec.slug)).body.error.details
    expect(movedTo.featureId).toBe(m.feature)
    for (const id of [movedTo.featureId, movedTo.design.id]) good(await o.call(o.P.viewer, 'GET', `/documents/${id}`))
    const talk = good(await o.call(o.P.viewer, 'GET', `/documents/${m.feature}/comment-threads`)).body.items as Array<{ orphanedAt: string | null }>
    expect(talk.map((t) => t.orphanedAt)).toEqual([null])
  }
  // nothing that people made hangs on a page that is put away
  const left = (await o.w.t.admin`
    select 'comments' as what from spec_comment_threads t join spec_documents d on d.id = t.document_id where t.project_id = ${projectId} and d.deleted_at is not null
    union all select 'items' from work_items i join specs s on s.id = i.spec_id where i.project_id = ${projectId} and s.deleted_at is not null
    union all select 'sources' from requirement_sources r join spec_documents d on d.id = r.document_id where r.project_id = ${projectId} and d.deleted_at is not null
    union all select 'found' from spec_search_chunks c join specs s on s.id = c.spec_id where c.project_id = ${projectId} and s.deleted_at is not null`) as unknown[]
  expect([...left]).toEqual([])
  const numbers = (await Promise.all(made.map((m) => o.markdownOf(m.feature)))).flatMap((text) => [...new Set(text.match(/REQ-[A-Z0-9]+-\d{3}(?=:)/g))])
  expect([numbers.length, new Set(numbers).size]).toEqual([PAIRS * 2, PAIRS * 2])
})

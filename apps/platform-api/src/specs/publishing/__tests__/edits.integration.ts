/**
 * SRC-18 (#921) against PostgreSQL and the made-up Confluence (`test/fakes/`): what somebody changed in the text of a published
 * page comes back as suggestions and comments in its document, once, and nobody's change is written over before it was decided
 * or 14 days passed.
 *
 * - The main ways run for Confluence Cloud and Confluence Data Center, whose requests for an older version differ.
 * - What is decided in the document is decided for the page: accepted, refused, resolved, taken back there, opened again.
 * - What must make nothing: a change of layout, the same change again, a version of our own whose answer got lost.
 * - What goes wrong: an older version that is gone, no answer, a change while a page is written, a credential in the text.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { switchOff } from '../../../../test/helpers/switched-off.ts'
import { PUBLISHING_LIMITS, type ProjectPublishing, type SpecCommentThread, type Suggestion } from '@nexgile/platform-client'
import {
  A, app, approve, audits, call, capture, clear, closeWorld, good, jobs, library, newSpec, openWorld, orgPath, P, pages, pageThere, project, projectPath, publication, publicationPath, publications, publishing, reopen, run, server, w, wikis, write, writes,
  type Phase, type Spec, type WikiKind,
} from './publishing-world.ts'

setDefaultTimeout(60_000)
beforeAll(() => openWorld('edits'), 120_000)
afterAll(async () => {
  const rows = (await w.t.admin`select details::text as details from audit_events where org_id = ${A} and action like 'specs.publishing.%'`) as Array<{ details: string }>
  const kept = [...rows.map((r) => r.details), ...capture.lines, ...app.lines, ...w.lines].join('\n')
  for (const text of ['falcon', 'heron', '45 days', 'Refunds', 'fabrikam', 'Wanda']) expect([text, kept.split('\n').find((l) => l.includes(text))]).toEqual([text, undefined])
  await closeWorld()
}, 60_000)
beforeEach(clear)

const DAY = 24 * 3_600_000
const REFUNDS = `# Requirements: Refunds

## Requirements

### Requirement 1: Refund a card

The customer can return the falcon within 30 days.

A refund is paid within 5 days, to the same card.

- By post
- In a shop

| Country | Days |
| --- | --- |
| Austria | 14 |
| Belgium | 30 |
`

const RULES = Array.from({ length: 90 }, (_, i) => `Rule ${i} of the shop allows ${i + 100} parcels.`)

/** A spec whose requirements are approved and published, and can be edited again. */
async function published(kind: WikiKind = 'confluence_cloud', markdown = REFUNDS, open = true): Promise<{ spec: Spec; id: string }> {
  await publishing(kind)
  const spec = await newSpec('Refunds', { requirements: markdown })
  await approve(spec)
  expect(await run()).toEqual({ published: 1 })
  if (open) {
    await reopen(spec)
    // the page says now that a newer version is being worked on
    expect(await run()).toEqual({ published: 1 })
  }
  return { spec, id: (await pages(spec))[1]!.external_id }
}

/** Somebody changes the page there: each pair is a text and what it says now. */
async function changes(kind: WikiKind, id: string, pairs: ReadonlyArray<readonly [string, string]>, by = 'Wanda Writer'): Promise<string> {
  let { body } = (await pageThere(kind, id))!
  for (const [from, to] of pairs) {
    expect([from, body.split(from).length - 1]).toEqual([from, 1])
    body = body.replace(from, () => to)
  }
  wikis[kind].change(id, { body, by: wikis[kind].person(by, `${by.split(' ')[0]!.toLowerCase()}@fabrikam.test`) })
  return body
}
const bodyOf = async (kind: WikiKind, id: string) => (await pageThere(kind, id))!.body
/** One run of the job on the next day, when the pages are looked at though nothing was approved. */
const tomorrow = () => {
  w.clock.now += DAY
  return run()
}

const suggestions = async (spec: Spec, phase: Phase = 'requirements', status = 'pending') => good(await w.call(P.editor, 'GET', orgPath(`/documents/${spec.docs[phase]}/suggestions?status=${status}`))).body.items as Suggestion[]
const comments = async (spec: Spec, phase: Phase = 'requirements', status = 'open') => good(await w.call(P.editor, 'GET', orgPath(`/documents/${spec.docs[phase]}/comment-threads?status=${status}`))).body.items as SpecCommentThread[]
const decide = async (id: string, decision: 'accept' | 'reject') => good(await w.call(P.editor, 'POST', orgPath(`/suggestions/${id}/${decision}`)))
const resolve = async (id: string) => good(await w.call(P.editor, 'POST', orgPath(`/comment-threads/${id}/resolve`)))
const said = (thread: SpecCommentThread) => thread.comments[0]!.body
const markdownOf = async (spec: Spec, phase: Phase = 'requirements') => ((await w.t.admin`select markdown from spec_documents where id = ${spec.docs[phase]}`) as Array<{ markdown: string }>)[0]!.markdown
const inDocument = async (spec: Spec, text: string) => {
  for (const end = Date.now() + 5000; !(await markdownOf(spec)).includes(text); await Bun.sleep(20)) if (Date.now() > end) throw new Error('the document does not say it')
}

describe.each(['confluence_cloud', 'confluence_datacenter'] as const)('%s', (kind) => {
  test('a changed number is one suggestion at its paragraph; accepted, the document and the next publication say it', async () => {
    const { spec, id } = await published(kind)
    const theirs = await changes(kind, id, [['within 30 days', 'within 45 days']])
    server.forget()
    expect(await tomorrow()).toEqual({ edited: 1 })
    const [made, ...more] = await suggestions(spec)
    expect(more).toEqual([])
    expect(made).toMatchObject({ kind: 'replace', beforeText: '30', afterText: '45', source: 'automation', sourceRef: { automationName: 'Confluence', publishedPage: true } })
    expect(made!.quote.prefix).toEndWith('return the falcon within ')
    const { url } = (await pages(spec))[1]!
    expect(made!.note).toBe(`Edited in Confluence, by someone in Confluence.\n${url}`)
    expect(JSON.stringify(made)).not.toContain('Wanda')
    expect(await comments(spec)).toEqual([])
    const state = await publication(spec)
    expect(state).toMatchObject({ state: 'edited', edits: { open: 1, until: new Date(w.clock.now + PUBLISHING_LIMITS.editDays * DAY).toISOString() }, nextTryAt: null, problem: null })

    // nothing writes over it meanwhile: it cannot be approved with an open suggestion, and an Admin who publishes it again waits
    expect((await w.call(P.owner, 'POST', orgPath(`/specs/${spec.id}/phases/requirements/approve`), { revision: 1 })).body.error.code).toBe('pending_suggestions')
    good(await call(P.owner, 'POST', publicationPath(spec), {}), 202)
    expect(await run()).toEqual({ edited: 1 })
    expect(writes()).toEqual([])
    expect(await bodyOf(kind, id)).toBe(theirs)

    await decide(made!.id, 'accept')
    await inDocument(spec, 'within 45 days')
    expect(await publication(spec)).toMatchObject({ state: 'waiting', edits: null })
    // what is approved says 30 still, and the page says what the document will say: it stays as it is
    expect(await run()).toEqual({ published: 1 })
    expect(await bodyOf(kind, id)).toBe(theirs)
    expect(await publication(spec)).toMatchObject({ state: 'published', edits: null })
    expect(await tomorrow()).toEqual({ looked: 1 })
    expect(await bodyOf(kind, id)).toBe(theirs)

    await approve(spec)
    expect(await run()).toEqual({ published: 1 })
    expect(await bodyOf(kind, id)).toContain('return the falcon within 45 days')
    expect(await bodyOf(kind, id)).not.toContain('A newer version is being worked on')
    expect(await tomorrow()).toEqual({ looked: 1 })
    expect(await suggestions(spec)).toEqual([])
    expect((await audits('edits_found')).at(-1)).toEqual({ project_id: project, kind, suggestions: 1, comments: 0 })
  })

  test('a project whose system was switched off: its page is not looked at, nothing is suggested and nothing is written there; opened again, it goes on', async () => {
    const { spec, id } = await published(kind)
    const open = await switchOff(w.t.admin, A, project)
    const theirs = await changes(kind, id, [['within 30 days', 'within 45 days']])
    expect(await tomorrow()).toEqual({})
    await w.t.admin`update spec_publications set due_at = ${new Date(w.clock.now)} where spec_id = ${spec.id}`
    expect(await run()).toEqual({})
    expect(await suggestions(spec)).toEqual([])
    expect(await bodyOf(kind, id)).toBe(theirs)
    await open()
    expect(await run()).toEqual({ edited: 1 })
    expect(await suggestions(spec)).toHaveLength(1)
  })

  test('refused, the page says the approved text again, and the same change is not suggested twice', async () => {
    const { spec, id } = await published(kind)
    const before = await bodyOf(kind, id)
    await changes(kind, id, [['within 30 days', 'within 45 days']])
    // found right before a publication, not only once a day
    good(await call(P.owner, 'POST', publicationPath(spec), {}), 202)
    expect(await run()).toEqual({ edited: 1 })
    const [made] = await suggestions(spec)
    for (let day = 0; day < 3; day++) {
      // somebody saves the page again, without another change of the text
      wikis[kind].change(id, {})
      expect(await tomorrow()).toEqual({ edited: 1 })
    }
    expect((await suggestions(spec)).map((s) => s.id)).toEqual([made!.id])
    expect((await publication(spec)).edits).toMatchObject({ open: 1 })

    await decide(made!.id, 'reject')
    expect(await run()).toEqual({ published: 1 })
    expect(await bodyOf(kind, id)).toBe(before)
    expect(await publication(spec)).toMatchObject({ state: 'published', edits: null })
    expect(await tomorrow()).toEqual({ looked: 1 })
    expect(await suggestions(spec)).toEqual([])

    // somebody insists: the page said the approved text again since, so it is asked again
    await changes(kind, id, [['within 30 days', 'within 45 days']])
    expect(await tomorrow()).toEqual({ edited: 1 })
    const [again] = await suggestions(spec)
    expect(again).toMatchObject({ beforeText: '30', afterText: '45' })
    expect(again!.id).not.toBe(made!.id)
  })

  test('an approved document gets a comment at the paragraph that asks to open the phase again; then it is a suggestion', async () => {
    const { spec, id } = await published(kind, REFUNDS, false)
    const theirs = await changes(kind, id, [['within 30 days', 'within 45 days'], ['paid within 5 days', 'paid within 7 days']])
    expect(await tomorrow()).toEqual({ edited: 1 })
    expect(await suggestions(spec)).toEqual([])
    const threads = await comments(spec)
    expect(threads).toHaveLength(2)
    const first = threads.find((t) => said(t).includes('falcon'))!
    expect(first.anchor).toMatchObject({ type: 'range', quote: { exact: '30' } })
    expect(said(first)).toStartWith('Edited in Confluence, by someone in Confluence.\nIt said “The customer can return the falcon within 30 days.”. Now it says “The customer can return the falcon within 45 days.”.\nThis document is approved. Reopen it to get the change as a suggestion')
    expect(said(first)).toEndWith(`\n[Open the page in Confluence](${(await pages(spec))[1]!.url})`)
    expect(await publication(spec)).toMatchObject({ state: 'edited', edits: { open: 2 } })

    await reopen(spec)
    expect(await run()).toEqual({ edited: 1 })
    expect((await suggestions(spec)).map((s) => [s.beforeText, s.afterText]).sort()).toEqual([['30', '45'], ['5', '7']])
    expect(await comments(spec)).toEqual([])
    const resolved = await comments(spec, 'requirements', 'resolved')
    expect(resolved).toHaveLength(2)
    expect(resolved[0]!.comments.at(-1)!.body).toBe('The document can be edited again. The change is a suggestion now.')
    expect(await bodyOf(kind, id)).toBe(theirs)

    // one of the two is accepted, so the page is written again, with the approved text
    const [a, b] = await suggestions(spec)
    await decide(a!.id, 'accept')
    expect(await run()).toEqual({})
    await decide(b!.id, 'reject')
    expect(await run()).toEqual({ published: 1 })
    expect(await bodyOf(kind, id)).toContain('within 30 days')
    expect(await bodyOf(kind, id)).toContain('within 5 days')
  })

  test('nobody decided within 14 days: the page is written again; what was suggested stays', async () => {
    const { spec, id } = await published(kind)
    const before = await bodyOf(kind, id)
    const theirs = await changes(kind, id, [['within 30 days', 'within 45 days']])
    expect(await tomorrow()).toEqual({ edited: 1 })
    for (let day = 1; day < PUBLISHING_LIMITS.editDays; day++) expect([day, await tomorrow()]).toEqual([day, { edited: 1 }])
    expect(await bodyOf(kind, id)).toBe(theirs)
    expect(await tomorrow()).toEqual({ published: 1 })
    expect(await bodyOf(kind, id)).toBe(before)
    expect(await suggestions(spec)).toHaveLength(1)
    expect(await publication(spec)).toMatchObject({ state: 'published', edits: null })
    expect(capture.lines.filter((l) => l.includes('specs.published_page_overdue'))).not.toHaveLength(0)
    expect(await tomorrow()).toEqual({ looked: 1 })

    // what comes next has its own 14 days, and the old suggestion is still there to be decided
    await changes(kind, id, [['within 5 days', 'within 8 days']])
    expect(await tomorrow()).toEqual({ edited: 1 })
    expect((await suggestions(spec)).map((x) => x.afterText).sort()).toEqual(['45', '8'])
    expect(await publication(spec)).toMatchObject({ state: 'edited', edits: { open: 1, until: new Date(w.clock.now + PUBLISHING_LIMITS.editDays * DAY).toISOString() } })
  })
})

test("a decision on everything one person suggested leaves out what came from the page, though that person's record holds it", async () => {
  const { spec, id } = await published()
  await changes('confluence_cloud', id, [['within 30 days', 'within 45 days']])
  expect(await tomorrow()).toEqual({ edited: 1 })
  const [made] = await suggestions(spec)
  const decideAll = async (body: Record<string, unknown>) => good(await w.call(P.editor, 'POST', orgPath(`/documents/${spec.docs.requirements}/suggestions/decide`), { decision: 'reject', ...body })).body
  expect(await decideAll({ authorUserId: made!.authorUserId })).toEqual({ decided: [], skipped: [] })
  expect((await suggestions(spec)).map((s) => s.id)).toEqual([made!.id])
  expect((await decideAll({ source: 'automation' })).decided).toHaveLength(1)
})

test('a change of layout only makes nothing, and the next approval writes over it', async () => {
  const { spec, id } = await published()
  const before = await bodyOf('confluence_cloud', id)
  await changes('confluence_cloud', id, [
    ['The customer can return the falcon within 30 days.', 'The <strong>customer</strong> can return   the <em>falcon</em> within 30 days.'],
    ['<h3>Requirement 1: Refund a card</h3>', '<ac:structured-macro ac:name="panel"><ac:rich-text-body><h2>Requirement 1: Refund a card</h2></ac:rich-text-body></ac:structured-macro><hr/>'],
  ])
  expect(await tomorrow()).toEqual({ looked: 1 })
  expect(await suggestions(spec)).toEqual([])
  expect(await comments(spec)).toEqual([])
  expect(await publication(spec)).toMatchObject({ state: 'published', edits: null })
  await approve(spec)
  expect(await run()).toEqual({ published: 1 })
  await reopen(spec)
  expect(await run()).toEqual({ published: 1 })
  expect(await bodyOf('confluence_cloud', id)).toBe(before)
})

test('a list, a cell of a table, new and removed paragraphs, two changes in one paragraph: each is a suggestion at its place', async () => {
  const { spec, id } = await published()
  await changes('confluence_cloud', id, [
    ['By post', 'By courier'],
    ['>30<', '>60<'],
    ['<p>A refund is paid within 5 days, to the same card.</p>', ''],
    ['</table>', '</table><p>Nobody pays for the parcel.</p><h2>Not in July</h2>'],
    ['The customer can return the falcon within 30 days.', 'A customer can return the falcon within 45 days.'],
  ])
  expect(await tomorrow()).toEqual({ edited: 1 })
  const made = await suggestions(spec)
  expect(made.map((s) => [s.kind, s.beforeText, s.afterText]).sort()).toEqual(
    [
      ['replace', 'post', 'courier'],
      ['replace', '30', '60'],
      ['replace', 'The', 'A'],
      ['replace', '30', '45'],
      ['delete', expect.stringContaining('A refund is paid within 5 days'), ''],
      ['insert', '', expect.stringMatching(/Nobody pays for the parcel\.\s+Not in July/)],
    ].sort() as never,
  )
  expect(await comments(spec)).toEqual([])
  for (const s of made) await decide(s.id, 'accept')
  await inDocument(spec, 'Not in July')
  const text = await markdownOf(spec)
  expect(text).toContain('A customer can return the falcon within 45 days.\n\n- By courier\n')
  expect(text).toEndWith('\n\nNobody pays for the parcel.\n\n## Not in July\n')
  expect(text).toMatch(/\| Belgium \| 60 +\|/)
  expect(text).not.toContain('same card')
  // what was accepted is what the page says, and with the next approval nothing of it is left to compare
  await approve(spec)
  expect(await run()).toEqual({ published: 1 })
  expect(await tomorrow()).toEqual({ looked: 1 })
  expect(await suggestions(spec)).toEqual([])
})

test('the text of a task, behind its box and its number', async () => {
  await publishing()
  const spec = await newSpec('Refunds', { requirements: REFUNDS, design: '# Design: Refunds\n\n## Overview\n\nA gate.\n', tasks: '# Implementation Plan: Refunds\n\n- [ ] 1. Build the gate\n  - [x] 1.1 Order 30 bricks\n  - [ ] 1.2 Paint the gate\n- [ ]* 2. Test the gate\n' })
  for (const phase of ['requirements', 'design', 'tasks'] as const) await approve(spec, phase)
  expect(await run()).toEqual({ published: 1 })
  await reopen(spec, 'tasks')
  expect(await run()).toEqual({ published: 1 })
  const { external_id } = (await pages(spec)).at(-1)!
  await changes('confluence_cloud', external_id, [['Order 30 bricks', 'Order 45 bricks'], ['Paint the gate', 'Paint the gate twice'], ['Test the gate', 'Try the gate']])
  expect(await tomorrow()).toEqual({ edited: 1 })
  expect(await comments(spec, 'tasks')).toEqual([])
  const made = await suggestions(spec, 'tasks')
  expect(made.map((s) => [s.kind, s.beforeText, s.afterText]).sort()).toEqual([['insert', '', ' twice'], ['replace', '30', '45'], ['replace', 'Test', 'Try']])
  for (const s of made) await decide(s.id, 'accept')
  for (const end = Date.now() + 5000; !(await markdownOf(spec, 'tasks')).includes('- [ ]* 2. Try the gate') && Date.now() < end; ) await Bun.sleep(20)
  expect(await markdownOf(spec, 'tasks')).toBe('# Implementation Plan: Refunds\n\n- [ ] 1. Build the gate\n  - [x] 1.1 Order 45 bricks\n  - [ ] 1.2 Paint the gate twice\n- [ ]* 2. Try the gate\n')
})

test('the page emptied, with emoji in the document wherever a quote may be cut', async () => {
  const lines = Array.from({ length: 12 }, (_, i) => `${'🛒'.repeat(28 + i)}${'x'.repeat(i % 3)} Rule ${i}`)
  const { spec, id } = await published('confluence_cloud', `# Requirements: Refunds\n\n## Requirements\n\n${lines.join('\n\n')}\n`, false)
  const before = await bodyOf('confluence_cloud', id)
  wikis.confluence_cloud.change(id, { body: ' ' })
  expect(await tomorrow()).toEqual({ edited: 1 })
  const threads = await comments(spec)
  // each paragraph and heading at its place, and what stands above the text in a comment on the document
  expect(threads.map((c) => c.anchor.type).sort()).toEqual(['document', ...Array(lines.length + 2).fill('range')])
  for (const c of threads) await resolve(c.id)
  expect(await run()).toEqual({ published: 1 })
  expect(await bodyOf('confluence_cloud', id)).toBe(before)
})

test('very many changes: 50 suggestions, then 20 comments at their paragraphs, and one comment for the rest', async () => {
  const { spec, id } = await published('confluence_cloud', `# Requirements: Refunds\n\n## Requirements\n\n${RULES.join('\n\n')}\n`)
  await changes('confluence_cloud', id, RULES.map((line, i) => [`${i + 100} parcels`, `${i + 500} parcels`] as const))
  expect(await tomorrow()).toEqual({ edited: 1 })
  expect(await suggestions(spec)).toHaveLength(50)
  const threads = await comments(spec)
  expect(threads.filter((c) => c.anchor.type === 'range')).toHaveLength(20)
  const rest = threads.filter((c) => c.anchor.type === 'document').map(said)
  expect(rest).toHaveLength(1)
  expect(rest[0]!.match(/It said “/g)).toHaveLength(8)
  expect(rest[0]).toContain('12 more changes are not listed here.')
  expect(await publication(spec)).toMatchObject({ edits: { open: 90 } })
  // the next day, what has a comment of its own is suggested, too
  expect(await tomorrow()).toEqual({ edited: 1 })
  expect((await suggestions(spec)).length).toBe(70)
  expect((await comments(spec)).map(said)).toEqual(rest)
  expect(await publication(spec)).toMatchObject({ edits: { open: 90 } })
})

test('a long page that says something else altogether: one comment says how much was changed', async () => {
  const { spec, id } = await published('confluence_cloud', `# Requirements: Refunds\n\n${RULES.join('\n\n')}\n`)
  wikis.confluence_cloud.change(id, { body: Array.from({ length: 5000 }, (_, i) => `<p>${`word${i} of nonsense `.repeat(4)}</p>`).join('') })
  expect(await tomorrow()).toEqual({ edited: 1 })
  expect(await suggestions(spec)).toEqual([])
  expect((await comments(spec)).map((c) => said(c).split('\n')[1])).toEqual([expect.stringMatching(/^5,0\d\d changes were made\. The history of the page in Confluence shows them\.$/)])
})

test('what has no place in the document is one comment on it that quotes what was changed; resolved, the page is written again', async () => {
  const { spec, id } = await published()
  // the paragraphs are other ones by now
  await write(spec, '# Requirements: Refunds\n\n## Requirements\n\nNothing is refunded.\n')
  const before = await bodyOf('confluence_cloud', id)
  await changes('confluence_cloud', id, [['within 30 days', 'within 45 days'], ['paid within 5 days', 'paid within 7 days']])
  expect(await tomorrow()).toEqual({ edited: 1 })
  expect(await suggestions(spec)).toEqual([])
  const [thread, ...more] = await comments(spec)
  expect(more).toEqual([])
  expect(thread!.anchor).toEqual({ type: 'document' })
  for (const text of ['Now it says “The customer can return the falcon within 45 days.”', 'Now it says “A refund is paid within 7 days, to the same card.”', 'then resolve this comment']) expect(said(thread!)).toContain(text)
  expect((await publication(spec)).edits).toMatchObject({ open: 2 })
  await resolve(thread!.id)
  expect(await run()).toEqual({ published: 1 })
  expect(await bodyOf('confluence_cloud', id)).toBe(before)
})

test('the title of a page, the lines above its text and the page of the spec: comments on the documents, and the pages go back', async () => {
  const { spec, id } = await published()
  const [index] = await pages(spec)
  const [front, page] = [await pageThere('confluence_cloud', index!.external_id), await pageThere('confluence_cloud', id)]
  wikis.confluence_cloud.change(id, { title: 'Refunds, new rules' })
  await changes('confluence_cloud', index!.external_id, [['Do not edit here.', 'Ask Wanda before you do.']])
  expect(await tomorrow()).toEqual({ edited: 1 })
  expect(await suggestions(spec)).toEqual([])
  const threads = await comments(spec)
  expect(threads.map((t) => t.anchor.type)).toEqual(['document', 'document'])
  const all = threads.map(said).join('\n')
  expect(all).toContain('The page is called “Refunds, new rules” now. It was “Refunds: Requirements”.')
  expect(all).toContain('Now it says “Published from Specs. Ask Wanda before you do. Open in Specs”')
  for (const t of threads) await resolve(t.id)
  expect(await run()).toEqual({ published: 1 })
  expect(await pageThere('confluence_cloud', id)).toMatchObject({ title: page!.title, body: page!.body })
  expect((await pageThere('confluence_cloud', index!.external_id))!.body).toBe(front!.body)
})

test('what somebody takes back there is taken back here: the suggestion, and the comment on an approved document', async () => {
  const { spec, id } = await published()
  const before = await bodyOf('confluence_cloud', id)
  await changes('confluence_cloud', id, [['within 30 days', 'within 45 days'], ['By post', 'By courier']])
  expect(await tomorrow()).toEqual({ edited: 1 })
  expect(await suggestions(spec)).toHaveLength(2)
  await changes('confluence_cloud', id, [['within 45 days', 'within 30 days']])
  expect(await tomorrow()).toEqual({ edited: 1 })
  expect((await suggestions(spec)).map((s) => s.afterText)).toEqual(['courier'])
  expect((await suggestions(spec, 'requirements', 'decided')).map((s) => [s.afterText, s.status])).toEqual([['45', 'withdrawn']])
  await changes('confluence_cloud', id, [['By courier', 'By post']])
  server.forget()
  expect(await tomorrow()).toEqual({ looked: 1 })
  expect(await suggestions(spec)).toEqual([])
  // the page says what we wrote: nothing has to be written again
  expect(writes()).toEqual([])
  expect(await publication(spec)).toMatchObject({ state: 'published', edits: null })

  await approve(spec)
  expect(await run()).toEqual({ published: 1 })
  await changes('confluence_cloud', id, [['within 30 days', 'within 45 days']])
  expect(await tomorrow()).toEqual({ edited: 1 })
  expect(await comments(spec)).toHaveLength(1)
  await changes('confluence_cloud', id, [['within 45 days', 'within 30 days']])
  expect(await tomorrow()).toEqual({ looked: 1 })
  expect(await comments(spec)).toEqual([])
  expect((await comments(spec, 'requirements', 'resolved'))[0]!.comments.at(-1)!.body).toBe('The page in Confluence does not say this any more.')
  await reopen(spec)
  expect(await run()).toEqual({ published: 1 })
  expect(await bodyOf('confluence_cloud', id)).toBe(before)
})

test('changed again while the first change waits: the new words are suggested, the old suggestion is taken back', async () => {
  const { spec, id } = await published()
  await changes('confluence_cloud', id, [['within 30 days', 'within 45 days']])
  expect(await tomorrow()).toEqual({ edited: 1 })
  await changes('confluence_cloud', id, [['within 45 days', 'within 60 days']])
  expect(await tomorrow()).toEqual({ edited: 1 })
  expect((await suggestions(spec)).map((s) => s.afterText)).toEqual(['60'])
  // one that was accepted, and then changed once more there
  await decide((await suggestions(spec))[0]!.id, 'accept')
  await inDocument(spec, 'within 60 days')
  await changes('confluence_cloud', id, [['By post', 'By courier']])
  expect(await run()).toEqual({ edited: 1 })
  expect((await suggestions(spec)).map((s) => s.afterText)).toEqual(['courier'])
})

test('a comment that is deleted decides it, too; and the documents of a spec wait for each other', async () => {
  await publishing()
  const spec = await newSpec('Refunds', { requirements: REFUNDS, design: '# Design: Refunds\n\n## Overview\n\nThe heron opens the gate at six.\n' })
  await approve(spec)
  await approve(spec, 'design')
  expect(await run()).toEqual({ published: 1 })
  const [, requirements, design] = await pages(spec)
  await changes('confluence_cloud', requirements!.external_id, [['5 days', '7 days']])
  // the other document is changed and approved: its page waits
  await reopen(spec, 'design')
  await write(spec, '# Design: Refunds\n\n## Overview\n\nThe heron opens the gate at nine.\n', 'design')
  await approve(spec, 'design')
  server.forget()
  expect(await run()).toEqual({ edited: 1 })
  expect(writes()).toEqual([])
  // an Admin sees on the project's settings which spec waits
  const settings = good(await call(P.owner, 'GET', projectPath())).body as ProjectPublishing
  expect(settings.attention).toMatchObject([{ state: 'edited' }])
  const [thread] = await comments(spec)
  expect(said(thread!)).toContain('Now it says “A refund is paid within 7 days, to the same card.”')
  await w.t.admin`delete from spec_comment_threads where id = ${thread!.id}`
  expect(await run()).toEqual({ published: 1 })
  expect(await bodyOf('confluence_cloud', requirements!.external_id)).toContain('5 days')
  expect(await bodyOf('confluence_cloud', design!.external_id)).toContain('at nine')
})

test('a version of ours whose answer got lost is nobody’s change', async () => {
  const { spec, id } = await published()
  await approve(spec)
  await run()
  const { version, body, title } = (await pageThere('confluence_cloud', id))!
  // as if the run had ended right after the page was written
  await w.t.admin`update published_pages set external_version = ${String(version - 1)}, content_hash = ${'0'.repeat(64)} where external_id = ${id}`
  expect(await tomorrow()).toEqual({ looked: 1 })
  expect(await comments(spec)).toEqual([])
  await reopen(spec)
  expect(await run()).toEqual({ published: 1 })
  expect(await pageThere('confluence_cloud', id)).toMatchObject({ title, version: version + 1, body: expect.not.stringContaining(body) })
})

test('the version that we wrote is gone there: one comment says that something was changed', async () => {
  const { spec, id } = await published()
  await changes('confluence_cloud', id, [['within 30 days', 'within 45 days']])
  server.fail({ path: 'version=', times: Infinity }, { kind: 'status', status: 404 })
  expect(await tomorrow()).toEqual({ edited: 1 })
  expect(await suggestions(spec)).toEqual([])
  expect((await comments(spec)).map((t) => [t.anchor.type, said(t).split('\n')[1]])).toEqual([['document', 'Nexgile cannot tell what was changed. The history of the page in Confluence shows it.']])
  expect(await tomorrow()).toEqual({ edited: 1 })
  expect(await comments(spec)).toHaveLength(1)
  // it can be read after all
  server.clearFaults()
  expect(await tomorrow()).toEqual({ edited: 1 })
  expect(await comments(spec)).toEqual([])
  expect((await suggestions(spec)).map((s) => s.afterText)).toEqual(['45'])
})

test('somebody changes the page while it is written: their change is not lost', async () => {
  const { spec, id } = await published()
  await write(spec, REFUNDS.replace('5 days', '6 days'))
  await approve(spec)
  let theirs = ''
  const wiki = wikis.confluence_cloud
  const { handle } = wiki
  wiki.handle = async (request) => {
    if (!theirs && request.method === 'PUT' && request.url.pathname.endsWith(`/${id}`)) {
      theirs = 'soon'
      theirs = await changes('confluence_cloud', id, [['within 30 days', 'within 45 days']])
    }
    return handle(request)
  }
  expect(await run()).toEqual({ edited: 1 })
  expect(await bodyOf('confluence_cloud', id)).toBe(theirs)
  expect(await run()).toEqual({ edited: 1 })
  const threads = await comments(spec)
  expect(threads).toHaveLength(1)
  expect(said(threads[0]!)).toContain('within 45 days')
})

test('a text that looks like a credential is in no comment', async () => {
  const { spec, id } = await published('confluence_cloud', REFUNDS, false)
  const secret = `ghp_${'A1b2C3d4'.repeat(5).slice(0, 36)}`
  await changes('confluence_cloud', id, [['within 30 days', `within 30 days, key ${secret}`]])
  expect(await tomorrow()).toEqual({ edited: 1 })
  expect(await suggestions(spec)).toEqual([])
  const threads = await comments(spec)
  expect(threads.map((t) => said(t).split('\n')[1])).toEqual(['What was changed is not shown here, because it looks like a password, a key or personal data. The history of the page in Confluence shows it.'])
  expect(JSON.stringify(threads)).not.toContain(secret)
  expect(capture.lines.join('\n')).not.toContain(secret)
})

test('a page that cannot be read when it is only looked at is no failed publication', async () => {
  const { spec, id } = await published()
  server.fail({ path: id }, { kind: 'status', status: 500 })
  expect(await tomorrow()).toEqual({ looked: 1 })
  expect(await publication(spec)).toMatchObject({ state: 'published', problem: null })
  server.clearFaults()
  await changes('confluence_cloud', id, [['within 30 days', 'within 45 days']])
  expect(await tomorrow()).toEqual({ edited: 1 })
  // and while somebody has to decide it stays so
  server.fail({ path: id }, { kind: 'status', status: 500 })
  expect(await tomorrow()).toEqual({ looked: 1 })
  expect(await publication(spec)).toMatchObject({ state: 'edited', edits: { open: 1 } })
})

test('the switch is off: nobody looks, and the next publication writes over it; on again, changes are found again', async () => {
  const { spec, id } = await published()
  jobs.edits = false
  await changes('confluence_cloud', id, [['within 30 days', 'within 45 days']])
  server.forget()
  expect(await tomorrow()).toEqual({ looked: 1 })
  expect(server.seen).toEqual([])
  await approve(spec)
  expect(await run()).toEqual({ published: 1 })
  expect(await bodyOf('confluence_cloud', id)).toContain('within 30 days')
  expect(await comments(spec)).toEqual([])
  jobs.edits = true
  await changes('confluence_cloud', id, [['within 30 days', 'within 45 days']])
  expect(await tomorrow()).toEqual({ edited: 1 })
  expect(await comments(spec)).toHaveLength(1)
})

test('an Admin takes the spec out while a change waits; a file in SharePoint is written over as before', async () => {
  const { spec, id } = await published()
  const theirs = await changes('confluence_cloud', id, [['within 30 days', 'within 45 days']])
  expect(await tomorrow()).toEqual({ edited: 1 })
  good(await call(P.owner, 'DELETE', publicationPath(spec)))
  expect(await run()).toEqual({})
  expect(await tomorrow()).toEqual({ looked: 1 })
  expect(await bodyOf('confluence_cloud', id)).toBe(theirs)
  expect(await publication(spec)).toMatchObject({ state: 'off', edits: null })

  await clear()
  await publishing('sharepoint')
  const other = await newSpec('Refunds', { requirements: REFUNDS })
  await approve(other)
  expect(await run()).toEqual({ published: 1 })
  library.change('Specs/Refunds - Requirements.pdf', 'by hand')
  expect(await tomorrow()).toEqual({})
  expect(await comments(other)).toEqual([])
})

test('results are counted', async () => {
  const { id } = await published()
  await changes('confluence_cloud', id, [['within 30 days', 'within 45 days']])
  const before = publications.get({ result: 'edited' })
  await tomorrow()
  expect(publications.get({ result: 'edited' })).toBe(before + 1)
})

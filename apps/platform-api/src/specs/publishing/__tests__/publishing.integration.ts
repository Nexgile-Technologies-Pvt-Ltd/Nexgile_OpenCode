/**
 * SRC-17 (#920) against PostgreSQL and the made-up document systems (`test/fakes/`), over HTTP: what was approved is a page in
 * the one place that was chosen, and stays the same page with each approval.
 *
 * - Every test of what is on the pages runs for Confluence Cloud and Confluence Data Center; SharePoint gets PDFs.
 * - What goes wrong: a page deleted there, a credential that does not work any more or may write elsewhere now, a wait that is
 *   asked for, no answer, a title that is taken, a file that is open, two runs at once, an approval while it is published.
 * - Who may do what, the refusals of a place, the kill switch, sources that only some people can read.
 * - No title, text, address or credential is in a log line, an audit row or an answer that ought not to have it.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { attachmentUrl, type PublishTargetKind } from '@nexgile/platform-client'
import { pdfFile } from '../../../doc-files/__tests__/pdf-files.ts'
import { PIXEL } from '../../../doc-files/__tests__/template-fixtures.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import {
  A, addTarget, ADDRESS, answers, app, approve, audits, c, call, capture, clear, closeWorld, connections, errorOf, good, graph, jobs, keyOf, library, mayWrite, newProject, newSpec, openWorld, P, pageCalled, pages, pageThere, project,
  projectPath, publication, publicationPath, publishing, publishTo, reopen, run, server, space, targetBody, targetsPath, TEXT, TOKEN, w, wikis, write, writes, type Spec, orgPath,
} from './publishing-world.ts'

setDefaultTimeout(60_000)
beforeAll(() => openWorld('publ'), 120_000)
afterAll(async () => {
  const rows = (await w.t.admin`select action, details::text as details from audit_events where org_id = ${A} and action like 'specs.publishing.%'`) as Array<{ action: string; details: string }>
  const queued = (await w.t.admin`select payload::text as payload from jobs where kind like 'specs.publish%' or kind = 'specs.activity.publishing'`) as Array<{ payload: string }>
  const kept = [...rows.map((r) => r.details), ...queued.map((r) => r.payload), ...capture.lines, ...app.lines, ...w.lines].join('\n')
  expect(new Set(rows.map((r) => r.action.replace('specs.publishing.', ''))).size).toBeGreaterThanOrEqual(9)
  for (const text of ['falcon', 'Pay by card', 'fabrikam', 'Approved specs', 'Sales', TOKEN]) expect([text, kept.split('\n').find((l) => l.includes(text))]).toEqual([text, undefined])
  expect(answers.join('\n')).not.toContain(TOKEN)
  await closeWorld()
}, 60_000)
beforeEach(clear)

/** The day of an approval: its row has the database's own time. */
const today = () => new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'Europe/Berlin' }).format(new Date())
const HOUR = 3_600_000

describe.each(['confluence_cloud', 'confluence_datacenter'] as const)('%s', (kind) => {
  /** The spec's pages as they are read there, its own first. */
  const at = async (spec: Spec) => Promise.all((await pages(spec)).map((r) => pageThere(kind, r.external_id)))

  test('a phase that "Finish approval" ended has its version and its people; approvals of the next text add nothing to them', async () => {
    await publishing(kind)
    const spec = await newSpec()
    const policy = async (required: number) => good(await w.call(P.owner, 'PATCH', orgPath(`/specs/${spec.id}/approval-policy`), { approverRoles: ['owner', 'admin'], required }))
    await policy(2)
    const first = await approve(spec)
    await policy(1)
    good(await w.call(P.owner, 'POST', orgPath(`/specs/${spec.id}/phases/requirements/finish`), {}))
    expect(await run()).toEqual({ published: 1 })
    const shown = (await publication(spec)).documents[0]!
    expect(shown).toMatchObject({ version: first, approvals: 1, newerVersion: false })
    expect((await at(spec))[1]!.body).toContain(`version ${shown.version}, approved on ${today()} by 1 person`)

    await reopen(spec)
    await policy(2)
    good(await w.call(P.admin, 'POST', orgPath(`/specs/${spec.id}/phases/requirements/approve`), { revision: shown.version }))
    expect(await run()).toEqual({ published: 1 })
    expect((await publication(spec)).documents[0]).toMatchObject({ version: shown.version, approvals: 1, newerVersion: true })
    expect((await at(spec))[1]!.body).toContain('by 1 person')
  })

  test('after the approval of the requirements their page is there with version, date and link; the next approval changes the same page', async () => {
    const target = await publishing(kind)
    const spec = await newSpec()
    expect((await publication(spec)).state).toBe('nothing')
    const first = await approve(spec)
    const approved = today()
    expect((await publication(spec, P.viewer)).state).toBe('waiting')
    // one run of the job, which comes every 15 seconds
    expect(await run()).toEqual({ published: 1 })
    const rows = await pages(spec)
    expect(rows.map((r) => [r.phase, r.title])).toEqual([[null, 'Pay by card'], ['requirements', 'Pay by card: Requirements']])
    for (const r of rows) expect(wikis[kind].pathOf(r.external_id)).toEqual(['Home', r.title])
    const [index, page] = await at(spec)
    expect(page!.body).toContain(`version ${first}, approved on ${approved} by 1 person`)
    expect(page!.body).toContain(`<a href="https://app.nexgile.test/o/${c.orgA.slug}/specs/${await keyOf()}/s/${spec.slug}/requirements"`)
    expect(page!.body).toContain('<h3>Requirement 1: Pay by card</h3>')
    expect(page!.body).toContain('The falcon lands at noon.')
    expect(page!.body).not.toContain('A newer version is being worked on')
    expect(index!.body).toContain('ri:content-title="Pay by card: Requirements"')
    expect(index!.body).toContain(approved)
    const shown = await publication(spec, P.viewer)
    expect(shown).toMatchObject({
      state: 'published', problem: null, allowed: [], target: { id: target.id, kind, state: 'ok', place: { name: 'Approved specs' } },
      documents: [{ kind: 'requirements', title: 'Pay by card: Requirements', version: first, approvals: 1, newerVersion: false, url: rows[1]!.url }], url: rows[0]!.url,
    })
    expect(shown.documents[0]!.url).toContain(rows[1]!.external_id)

    // nothing changed: nothing is asked for
    server.forget()
    expect(await run()).toEqual({})
    expect(server.requests).toBe(0)

    await reopen(spec)
    expect(await run()).toEqual({ published: 1 })
    const [, worked] = await at(spec)
    expect(worked!.body).toContain('A newer version is being worked on')
    expect(worked!.body).toContain(`version ${first}, approved on ${approved} by 1 person`)
    expect((await publication(spec)).documents[0]).toMatchObject({ version: first, approvals: 1, newerVersion: true })

    // a draft is not published
    await write(spec, `${TEXT}\nThe gate opens at six.\n`)
    expect(await run()).toEqual({})
    expect((await at(spec))[1]!.body).not.toContain('The gate opens at six.')

    w.clock.now += 24 * HOUR
    const second = await approve(spec)
    expect(second).toBeGreaterThan(first)
    expect(await run()).toEqual({ published: 1 })
    const [, after] = await at(spec)
    expect((await pages(spec)).map((r) => r.external_id)).toEqual(rows.map((r) => r.external_id))
    expect(after!.body).toContain('The gate opens at six.')
    expect(after!.body).toContain(`version ${second}, approved on ${today()} by 1 person`)
    expect(after!.body).not.toContain('A newer version is being worked on')
    expect(after!.version).toBeGreaterThan(page!.version)
    // the page of the project's home and the spec's two: nothing else was made
    expect(wikis[kind].pageCount()).toBe(3)
    expect((await audits('published')).slice(-3)).toEqual([
      { project_id: project, kind, documents: 1, made: 2, changed: 2 },
      { project_id: project, kind, documents: 1, made: 0, changed: 2 },
      { project_id: project, kind, documents: 1, made: 0, changed: 2 },
    ])
  })

  test('tables, lists, a drawing, a picture and links between the documents survive', async () => {
    await publishing(kind)
    const links = '\n\n## Notes\n\nSee [the design](design.md), [the next one](tasks.md) and [the rule](https://example.org/rule).\n\n| Card | Fee |\n| --- | --- |\n| A | 1 |\n\n- one\n  - two\n\n```mermaid\nflowchart LR\n  A[Pay] --> B[Done]\n```\n'
    const spec = await newSpec('Fees', { requirements: `${TEXT}${links}`, design: '# Design: Pay\n\n## Overview\n\nBack to [the rules](requirements.md).\n' })
    const picture = await aPicture(spec.docs.requirements)
    await write(spec, `${TEXT}${links}\n![A card](${attachmentUrl(A, picture)})\n`)
    await approve(spec)
    expect(await run()).toEqual({ published: 1 })
    let [, requirements] = await at(spec)
    expect(requirements!.body).toMatch(/<table[^>]*>.*<th[^>]*>.*Card.*<td[^>]*>.*A.*<\/table>/s)
    expect(requirements!.body).toMatch(/<ul>\s*<li>.*one.*<ul>\s*<li>.*two/s)
    const drawings = [...requirements!.body.matchAll(/ri:filename="([^"]+)"/g)].map((m) => m[1]!)
    expect(drawings).toHaveLength(2)
    expect(requirements!.body).toContain('href="https://example.org/rule"')
    // the design is not there yet: the link leads to the web app
    const web = `https://app.nexgile.test/o/${c.orgA.slug}/specs/${await keyOf()}/s/${spec.slug}`
    expect(requirements!.body).toContain(`<a href="${web}/design"`)

    await approve(spec, 'design')
    expect(await run()).toEqual({ published: 1 })
    let design: Awaited<ReturnType<typeof pageThere>>
    ;[, requirements, design] = await at(spec)
    expect(requirements!.body).toMatch(/<ac:link>\s*<ri:page ri:content-title="Fees: Design"[^>]*\/>.*the design.*<\/ac:link>/s)
    expect(requirements!.body).toContain(`<a href="${web}/tasks"`)
    expect(design!.body).toMatch(/<ri:page ri:content-title="Fees: Requirements"/)
    // the pictures were attached once
    expect(writes().filter((path) => path.includes('attachment'))).toHaveLength(2)
  })

  test('a page that was deleted there is told, and made again only when an Admin asks', async () => {
    await publishing(kind)
    const spec = await newSpec()
    await approve(spec)
    await run()
    const [, gone] = await pages(spec)
    wikis[kind].status(gone!.external_id, 'trashed')
    await reopen(spec)
    server.forget()
    expect(await run()).toEqual({ failed: 1 })
    expect(await publication(spec)).toMatchObject({ state: 'failed', problem: 'page_deleted', nextTryAt: null })
    expect(writes()).toEqual([])
    w.clock.now += 24 * HOUR
    // its other pages are looked at once a day all the same (SRC-18)
    expect(await run()).toEqual({ looked: 1 })
    expect(await publication(spec)).toMatchObject({ state: 'failed', problem: 'page_deleted', nextTryAt: null })
    expect(writes()).toEqual([])

    for (const who of [P.editor, P.viewer]) expect(errorOf(await call(who, 'POST', publicationPath(spec), {}))[0]).toBe(403)
    expect(good(await call(P.admin, 'POST', publicationPath(spec), {}), 202).body).toMatchObject({ state: 'waiting', problem: null })
    expect(await run()).toEqual({ published: 1 })
    const [index, page] = await pages(spec)
    expect(page!.external_id).not.toBe(gone!.external_id)
    expect((await pageThere(kind, page!.external_id))!.body).toContain('The falcon lands at noon.')
    expect((await pageThere(kind, index!.external_id))!.body).toContain('Pay by card: Requirements')
    // the row of the old one stays, so that a sync leaves it out also when it comes back
    expect(await w.t.admin`select 1 from published_pages where external_id = ${gone!.external_id} and spec_id is null`).toHaveLength(1)
  })

  test('a credential that was taken back: the place says so, nothing is tried, and a new one publishes what is due', async () => {
    const target = await publishing(kind)
    const [spec, other] = [await newSpec(), await newSpec('Refunds')]
    await approve(spec)
    wikis[kind].revoke(TOKEN)
    expect(await run()).toEqual({ failed: 1 })
    expect(await publication(spec)).toMatchObject({ state: 'failed', problem: 'target_failing', targetProblem: 'credential_refused', nextTryAt: null, target: { state: 'failing' } })
    await approve(other)
    server.forget()
    expect(await run()).toEqual({ failed: 1 })
    expect(server.requests).toBe(0)
    expect((await call(P.owner, 'GET', targetsPath())).body.targets).toMatchObject([{ id: target.id, state: 'failing', problem: 'credential_refused', projects: 1 }])

    const next = `another-${TOKEN}`
    expect(errorOf(await call(P.owner, 'PUT', targetsPath(`/${target.id}/credential`), { credential: { token: next } }))).toEqual([400, 'validation_failed', 'credential_refused'])
    mayWrite(kind, ['SPECS'], next)
    expect(good(await call(P.owner, 'PUT', targetsPath(`/${target.id}/credential`), { credential: { token: next } })).body.target).toMatchObject({ state: 'ok', problem: null })
    expect((await publication(spec)).state).toBe('waiting')
    expect(await run()).toEqual({ published: 2 })
    expect((await pages(other)).map((r) => r.title)).toEqual(['Refunds', 'Refunds: Requirements'])
  })

  test('a credential that may write in another space too: refused when it is added, and stopped on the day it was given more', async () => {
    mayWrite(kind, ['SPECS', 'SALES'])
    const refused = await call(P.owner, 'POST', targetsPath(), targetBody(kind))
    expect(errorOf(refused)).toEqual([400, 'validation_failed', 'writes_elsewhere'])
    expect(refused.body.error.details[0]).toMatchObject({ path: 'credential', places: ['Sales'] })
    expect((await call(P.owner, 'GET', targetsPath())).body.targets).toEqual([])
    expect((await audits('target_refused')).at(-1)).toEqual({ kind, reason: 'writes_elsewhere', operation: 'add', places: 1 })

    mayWrite(kind, ['SPECS'])
    const target = await publishing(kind)
    const spec = await newSpec()
    await approve(spec)
    expect(await run()).toEqual({ published: 1 })
    mayWrite(kind, ['SPECS', 'SALES'])
    await reopen(spec)
    w.clock.now += 24 * HOUR
    const before = writes().length
    expect(await run()).toEqual({ failed: 1 })
    expect(writes().slice(before)).toEqual([])
    expect(await publication(spec)).toMatchObject({ state: 'failed', problem: 'target_failing', targetProblem: 'writes_elsewhere' })
    expect((await call(P.owner, 'GET', targetsPath())).body.targets).toMatchObject([{ problem: 'writes_elsewhere', elsewhere: ['Sales'] }])

    mayWrite(kind, ['SPECS'])
    expect(good(await call(P.admin, 'POST', targetsPath(`/${target.id}/check`))).body.target).toMatchObject({ state: 'ok', elsewhere: [] })
    expect(await run()).toEqual({ published: 1 })
  })

  test('a title that another page has gets the key of the project; that page stays as it is', async () => {
    const theirs = space[kind].addPage({ title: 'Pay by card: Requirements', body: '<p>Theirs</p>' })
    await publishing(kind)
    const spec = await newSpec()
    await approve(spec)
    expect(await run()).toEqual({ published: 1 })
    const key = await keyOf()
    expect((await pages(spec)).map((r) => r.title)).toEqual(['Pay by card', `Pay by card: Requirements (${key})`])
    expect(await pageThere(kind, theirs)).toMatchObject({ body: '<p>Theirs</p>', version: 1 })
    expect((await at(spec))[0]!.body).toContain(`ri:content-title="Pay by card: Requirements (${key})"`)
    // free again: the page keeps its name, so that links to it go on working
    wikis[kind].remove(theirs)
    await reopen(spec)
    expect(await run()).toEqual({ published: 1 })
    expect((await pages(spec))[1]!.title).toBe(`Pay by card: Requirements (${key})`)
  })

  /** The connection ends after the page was made, and before we hear of it. */
  const loseAnswer = (skip = 0) => server.fail({ method: 'POST', path: /\/(api\/v2\/pages|rest\/api\/content)$/, skip }, { kind: 'cut', afterBytes: 0 })
  /** The next run, when the place is asked again. */
  const again = async () => {
    w.clock.now += 5 * 60_000
    return run()
  }

  test('a page whose answer got lost is the one that is used, each of them', async () => {
    await publishing(kind)
    const spec = await newSpec()
    await approve(spec)
    for (const known of [0, 1]) {
      loseAnswer()
      expect(await again()).toEqual({ failed: 1 })
      expect(await publication(spec)).toMatchObject({ state: 'failed', problem: 'unreachable' })
      expect(await pages(spec)).toHaveLength(known)
      expect(wikis[kind].pageCount()).toBe(2 + known)
    }
    expect(await again()).toEqual({ published: 1 })
    // with the home page of the space
    expect(wikis[kind].pageCount()).toBe(3)
    expect((await at(spec)).map((p) => [p!.title, p!.version])).toEqual([['Pay by card', 2], ['Pay by card: Requirements', 2]])
    expect((await at(spec))[1]!.body).toContain('The falcon lands at noon.')
    expect((await w.t.admin`select 1 from spec_publications where spec_id = ${spec.id} and asked is null`).length).toBe(1)
  })

  test('... also when the spec has another name and another approval by then', async () => {
    await publishing(kind)
    const spec = await newSpec()
    await approve(spec)
    loseAnswer(1)
    expect(await again()).toEqual({ failed: 1 })
    good(await w.call(P.owner, 'PATCH', orgPath(`/specs/${spec.id}`), { title: 'Pay with a card' }))
    await reopen(spec)
    expect(await again()).toEqual({ published: 1 })
    expect(wikis[kind].pageCount()).toBe(3)
    expect((await at(spec)).map((p) => p!.title)).toEqual(['Pay with a card', 'Pay with a card: Requirements'])
    expect((await at(spec))[1]!.body).toContain('A newer version is being worked on')
  })

  test('... but never one that somebody else made, wrote in or has: ours gets the key', async () => {
    await publishing(kind)
    const spec = await newSpec()
    await approve(spec)
    const link = `<p>See <a href="https://studio.test/o/x">Open in Nexgile</a></p>`
    const theirs = space[kind].addPage({ title: 'Pay by card', body: link })
    // what gets lost is "this title is taken"
    loseAnswer()
    expect(await again()).toEqual({ failed: 1 })
    // taken, with the key behind it, and then its document
    loseAnswer(2)
    expect(await again()).toEqual({ failed: 1 })
    const lost = (await pageCalled(kind, 'Pay by card: Requirements'))!
    wikis[kind].change(lost, { body: '<p>Somebody writes here already.</p>' })
    expect(await again()).toEqual({ published: 1 })
    const key = await keyOf()
    expect((await at(spec)).map((p) => p!.title)).toEqual([`Pay by card (${key})`, `Pay by card: Requirements (${key})`])
    expect(await pageThere(kind, theirs)).toMatchObject({ body: link, version: 1 })
    expect(await pageThere(kind, lost)).toMatchObject({ body: '<p>Somebody writes here already.</p>', version: 2 })
  })

  test('... nor the one of a spec with the same name in another project, which says nothing but its first lines yet either', async () => {
    const target = await publishing(kind)
    const other = await newProject('Other shop')
    await publishTo(target.id, 'all', other)
    const specs = [await newSpec(), await newSpec('Pay by card', undefined, other)]
    await approve(specs[0]!)
    loseAnswer()
    expect(await again()).toEqual({ failed: 1 })
    const first = (await pageCalled(kind, 'Pay by card'))!
    await approve(specs[1]!)
    await w.t.admin`update spec_publications set due_at = ${new Date(w.clock.now + HOUR)} where spec_id = ${specs[0]!.id}`
    await w.t.admin`update spec_publications set due_at = ${new Date(w.clock.now)} where spec_id = ${specs[1]!.id}`
    loseAnswer()
    expect(await again()).toEqual({ failed: 1 })
    await w.t.admin`update spec_publications set due_at = ${new Date(w.clock.now)}`
    expect(await again()).toEqual({ published: 2 })
    const key = await keyOf(other)
    expect([(await pages(specs[0]!)).map((r) => r.title), (await pages(specs[1]!)).map((r) => r.title)]).toEqual([
      ['Pay by card', 'Pay by card: Requirements'],
      [`Pay by card (${key})`, `Pay by card: Requirements (${key})`],
    ])
    expect((await pages(specs[0]!))[0]!.external_id).toBe(first)
    expect(wikis[kind].pageCount()).toBe(5)
  })

  test('while what is changed there is not brought back, it is written over with the approved text at the next approval', async () => {
    jobs.edits = false
    await publishing(kind)
    const spec = await newSpec()
    await approve(spec)
    await run()
    const [, page] = await pages(spec)
    wikis[kind].change(page!.external_id, { body: '<p>by hand</p>' })
    expect(await run()).toEqual({})
    good(await call(P.owner, 'POST', publicationPath(spec), {}), 202)
    expect(await run()).toEqual({ published: 1 })
    expect((await pageThere(kind, page!.external_id))!.body).toContain('The falcon lands at noon.')
  })

  test('only a page that says something else now is written, and one that somebody changed there', async () => {
    jobs.edits = false
    await publishing(kind)
    const spec = await newSpec('Fees', { requirements: TEXT, design: '# Design: Pay\n\n## Overview\n\nThe gate opens at six.\n' })
    await approve(spec)
    await approve(spec, 'design')
    expect(await run()).toEqual({ published: 1 })
    const [, requirements] = await at(spec)
    const { external_id } = (await pages(spec))[1]!
    await reopen(spec, 'design')
    expect(await run()).toEqual({ published: 1 })
    expect(await pageThere(kind, external_id)).toEqual(requirements)
    expect((await audits('published')).at(-1)).toMatchObject({ documents: 2, made: 0, changed: 2 })

    wikis[kind].change(external_id, { body: '<p>by hand</p>' })
    await approve(spec, 'design')
    expect(await run()).toEqual({ published: 1 })
    expect((await audits('published')).at(-1)).toMatchObject({ documents: 2, made: 0, changed: 3 })
    expect((await pageThere(kind, external_id))!.body).toBe(requirements!.body)
  })
})

describe('sharepoint', () => {
  const files = () => library.fileIds().length

  test('each approved document is a PDF in the folder, with links between them; the next approval changes the same file', async () => {
    await publishing('sharepoint')
    const spec = await newSpec('Fees', { requirements: `${TEXT}\nSee [the design](design.md).\n`, design: '# Design: Pay\n\n## Overview\n\nBack to [the rules](requirements.md).\n' })
    await approve(spec)
    expect(await run()).toEqual({ published: 1 })
    await approve(spec, 'design')
    expect(await run()).toEqual({ published: 1 })
    const rows = await pages(spec)
    expect(rows.map((r) => [r.phase, r.title, r.external_id])).toEqual([
      ['requirements', 'Fees - Requirements.pdf', library.idOf('Specs/Fees - Requirements.pdf')],
      ['design', 'Fees - Design.pdf', library.idOf('Specs/Fees - Design.pdf')],
    ])
    expect(rows[0]!.system).toBe(`sharepoint:${library.id}`)
    const shown = await publication(spec, P.viewer)
    expect(shown).toMatchObject({ state: 'published', url: null, target: { kind: 'sharepoint', place: { name: 'Specs' } }, documents: [{ kind: 'requirements', title: 'Fees - Requirements.pdf' }, { kind: 'design' }] })
    expect(shown.documents[0]!.url).toMatch(/^https:\/\/fabrikam\.sharepoint\.com\//)
    const text = await textOfPdf(rows[0]!.external_id)
    expect(text).toContain('The falcon lands at noon.')
    expect(await linksOfPdf(rows[0]!.external_id)).toContain(rows[1]!.url)
    expect(await linksOfPdf(rows[1]!.external_id)).toContain(rows[0]!.url)
    expect(files()).toBe(2)

    server.forget()
    expect(await run()).toEqual({})
    await reopen(spec, 'design')
    expect(await run()).toEqual({ published: 1 })
    // only the one that says something else now
    expect(writes().filter((c) => c.startsWith('PUT'))).toHaveLength(1)
    expect(await textOfPdf(rows[1]!.external_id)).toContain('A newer version is being worked on')
    expect(await textOfPdf(rows[0]!.external_id)).not.toContain('A newer version is being worked on')
    expect((await pages(spec)).map((r) => r.external_id)).toEqual(rows.map((r) => r.external_id))
  })

  test('a file whose answer got lost is the one that is used; one of the same name that somebody else put there stays', async () => {
    await publishing('sharepoint')
    const spec = await newSpec()
    await approve(spec)
    const lose = () => server.fail({ method: 'PUT', path: 'conflictBehavior=fail' }, { kind: 'cut', afterBytes: 0 })
    lose()
    expect(await run()).toEqual({ failed: 1 })
    expect([await pages(spec), files()]).toEqual([[], 1])
    const id = library.idOf('Specs/Pay by card - Requirements.pdf')
    await write(spec, TEXT.replace('noon', 'dusk'))
    await reopen(spec)
    await approve(spec)
    w.clock.now += 5 * 60_000
    expect(await run()).toEqual({ published: 1 })
    expect((await pages(spec)).map((r) => [r.external_id, r.title])).toEqual([[id, 'Pay by card - Requirements.pdf']])
    expect(files()).toBe(1)
    expect(await textOfPdf(id)).toContain('The falcon lands at dusk.')

    library.addFile('Specs/Fees - Requirements.pdf', 'theirs')
    const fees = await newSpec('Fees')
    await approve(fees)
    lose()
    expect(await run()).toEqual({ failed: 1 })
    w.clock.now += 5 * 60_000
    expect(await run()).toEqual({ published: 1 })
    expect((await pages(fees)).map((r) => r.title)).toEqual([`Fees - Requirements (${await keyOf()}).pdf`])
    expect(files()).toBe(3)
  })

  test('a file that somebody has open is tried again; one that was deleted is told', async () => {
    await publishing('sharepoint')
    const spec = await newSpec()
    await approve(spec)
    expect(await run()).toEqual({ published: 1 })
    library.checkOut('Specs/Pay by card - Requirements.pdf', graph.person('Mia', 'mia@fabrikam.test'))
    await reopen(spec)
    expect(await run()).toEqual({ failed: 1 })
    const waiting = await publication(spec)
    expect([waiting.state, waiting.problem]).toEqual(['failed', 'locked'])
    expect(await run()).toEqual({})
    library.publish('Specs/Pay by card - Requirements.pdf')
    w.clock.now = Date.parse(waiting.nextTryAt!)
    expect(await run()).toEqual({ published: 1 })
    library.remove('Specs/Pay by card - Requirements.pdf')
    await approve(spec)
    expect(await run()).toEqual({ failed: 1 })
    expect(await publication(spec)).toMatchObject({ problem: 'page_deleted' })
  })
})

describe('what may pass by itself', () => {
  test('a wait that the system asks for holds all specs of the place, and then all are published', async () => {
    await publishing()
    const [one, two] = [await newSpec('One'), await newSpec('Two')]
    await approve(one)
    await approve(two)
    server.fail({ method: 'POST' }, { kind: 'status', status: 429, retryAfter: 120 })
    expect(await run()).toEqual({ waiting: 1 })
    server.clearFaults()
    server.forget()
    expect(await run()).toEqual({})
    expect(server.requests).toBe(0)
    expect((await Promise.all([one, two].map((s) => publication(s)))).map((p) => [p.state, p.problem]).sort()).toEqual([['failed', 'too_many_requests'], ['waiting', null]])
    w.clock.now += 120_000
    expect(await run()).toEqual({ published: 2 })
  })

  test('no answer: tried again, later each time and then every hour for about three days; then it waits for a person', async () => {
    await publishing()
    const spec = await newSpec()
    await approve(spec)
    server.fail({ method: 'POST', times: Infinity }, { kind: 'status', status: 503 })
    const waits: number[] = []
    for (let i = 0; i < 100; i++) {
      expect(await run()).toEqual({ failed: 1 })
      const now = await publication(spec)
      expect(now).toMatchObject({ state: 'failed', problem: 'unreachable' })
      if (now.nextTryAt === null) break
      waits.push(Date.parse(now.nextTryAt) - w.clock.now)
      w.clock.now = Date.parse(now.nextTryAt)
    }
    expect(waits.slice(0, 8)).toEqual([0.5, 1, 2, 4, 8, 16, 32, 60].map((minutes) => minutes * 60_000))
    expect(waits.at(-1)).toBe(HOUR)
    expect(waits.reduce((a, b) => a + b, 0) / (24 * HOUR)).toBeWithin(2.9, 3.1)
    server.clearFaults()
    w.clock.now += 10 * HOUR
    expect(await run()).toEqual({})
    good(await call(P.owner, 'POST', publicationPath(spec), {}), 202)
    expect(await run()).toEqual({ published: 1 })
    // the pages that a broken run made are the ones that are used
    expect(wikis.confluence_cloud.pageCount()).toBe(3)
  })

  test('no answer, and several specs are due: one of them asks for all, and a check that finds the place again makes them due', async () => {
    const target = await publishing()
    const specs = [await newSpec('One'), await newSpec('Two'), await newSpec('Three')]
    for (const spec of specs) await approve(spec)
    server.fail({ method: 'POST', times: Infinity }, { kind: 'status', status: 503 })
    expect(await run()).toEqual({ failed: 1 })
    const due = (await w.t.admin`select state, due_at from spec_publications order by state`) as Array<{ state: string; due_at: Date }>
    expect(due.map((d) => d.state)).toEqual(['failed', 'waiting', 'waiting'])
    expect(new Set(due.map((d) => d.due_at.getTime())).size).toBe(1)
    server.clearFaults()
    expect(await run()).toEqual({})
    good(await call(P.owner, 'POST', targetsPath(`/${target.id}/check`), {}))
    expect(await run()).toEqual({ published: 3 })
  })

  test('two runs at once publish a spec once; an approval that comes meanwhile is published after it', async () => {
    await publishing()
    const spec = await newSpec()
    await approve(spec)
    const both = await Promise.all([run(), run()])
    expect(both.reduce((all, r) => all + (r.published ?? 0), 0)).toBe(1)
    expect(wikis.confluence_cloud.pageCount()).toBe(3)

    await reopen(spec)
    // while its pages are written, somebody approves again
    server.fail({ method: 'PUT', times: Infinity }, { kind: 'slow', ms: 1000 })
    const running = run()
    for (const seen = writes().length; writes().length === seen; ) await Bun.sleep(20)
    const later = await approve(spec)
    expect(await running).toEqual({ published: 1 })
    server.clearFaults()
    await run()
    expect((await publication(spec)).documents[0]).toMatchObject({ version: later, newerVersion: false })
  })

  test('a new credential while a spec is published with the old one: the run fails with the old one, and the next one publishes', async () => {
    const target = await publishing()
    const spec = await newSpec()
    await approve(spec)
    const next = `another-${TOKEN}`
    mayWrite('confluence_cloud', ['SPECS'], next)
    // the first page is being written when somebody takes the old credential back there and gives the new one here
    server.fail({ method: 'POST', times: 1 }, { kind: 'slow', ms: 1500 })
    const asked = server.seen.length
    const running = run()
    while (!server.seen.slice(asked).some((r) => r.method === 'POST')) await Bun.sleep(20)
    wikis.confluence_cloud.revoke(TOKEN)
    good(await call(P.owner, 'PUT', targetsPath(`/${target.id}/credential`), { credential: { token: next } }))
    expect(await running).toEqual({ failed: 1 })
    expect(await publication(spec)).toMatchObject({ state: 'waiting', problem: null, target: { state: 'ok' } })
    // nobody has to approve it or to press anything once more
    expect(await run()).toEqual({ published: 1 })
    expect(await publication(spec)).toMatchObject({ state: 'published', problem: null })
    expect(await run()).toEqual({})
  })
})

describe('what a project publishes', () => {
  test('every spec: those that are approved already are published at once; none; and the counts', async () => {
    const [approved, draft] = [await newSpec('Done'), await newSpec('Draft')]
    await approve(approved)
    expect(await run()).toEqual({})
    expect(await publication(approved)).toMatchObject({ target: null, state: 'off', allowed: [] })
    const target = await addTarget()
    expect(good(await call(P.viewer, 'GET', projectPath())).body).toEqual({ enabled: true, target: null, specs: 'all', published: 0, toLookAt: 0, attention: [], targets: [], allowed: [] })
    expect(good(await call(P.admin, 'GET', projectPath())).body).toMatchObject({ target: null, targets: [{ id: target.id, name: target.name, state: 'ok' }], allowed: ['manage'] })
    expect(await publishTo(target.id)).toMatchObject({ target: { id: target.id }, specs: 'all', published: 0 })
    expect((await audits('project_changed')).at(-1)).toEqual({ target_id: target.id, specs: 'all', marked: 1 })
    expect(await publication(draft)).toMatchObject({ state: 'nothing', allowed: ['publish'] })
    expect(await run()).toEqual({ published: 1 })
    expect(good(await call(P.viewer, 'GET', projectPath())).body).toMatchObject({ published: 1, toLookAt: 0, targets: [] })
    // the same choice again changes nothing
    const count = (await audits('project_changed')).length
    await publishTo(target.id)
    expect(await audits('project_changed')).toHaveLength(count)

    expect(await publishTo(null)).toMatchObject({ target: null })
    await reopen(approved)
    expect(await run()).toEqual({})
    expect(wikis.confluence_cloud.pageCount()).toBe(3)
  })

  test('a phase that was skipped has no page: nobody reads the hints of its template', async () => {
    await publishing()
    const spec = await newSpec('Pay later', {})
    await approve(spec)
    expect(await run()).toEqual({ nothing: 1 })
    expect(await pages(spec)).toEqual([])
    expect(await publication(spec)).toMatchObject({ state: 'nothing', documents: [] })
    // the design is written: it is published, and the skipped requirements are not listed beside it
    await write(spec, '# Design\n\n## Overview\n\nThe falcon keeps the bill.\n', 'design')
    await approve(spec, 'design')
    expect(await run()).toEqual({ published: 1 })
    expect((await pages(spec)).map((p) => p.phase)).toEqual([null, 'design'])
    // the requirements are written after all
    await reopen(spec)
    await write(spec, TEXT)
    await approve(spec)
    expect(await run()).toEqual({ published: 1 })
    expect((await pages(spec)).map((p) => p.phase)).toEqual([null, 'requirements', 'design'])
  })

  test('chosen specs only: one that an Admin published is published after each approval, the others are not', async () => {
    const target = await addTarget()
    await publishTo(target.id, 'chosen')
    const [one, two] = [await newSpec('One'), await newSpec('Two')]
    await approve(one)
    await approve(two)
    expect(await run()).toEqual({})
    expect(await publication(one)).toMatchObject({ state: 'off', target: { id: target.id }, allowed: ['publish'] })
    good(await call(P.owner, 'POST', publicationPath(one), {}), 202)
    expect(await run()).toEqual({ published: 1 })
    await reopen(one)
    await reopen(two)
    expect(await run()).toEqual({ published: 1 })
    // taken out: the pages stay as they are
    expect(good(await call(P.owner, 'DELETE', publicationPath(one))).body).toMatchObject({ state: 'off', documents: [{ kind: 'requirements' }] })
    await approve(one)
    expect(await run()).toEqual({})
    expect((await pageThere('confluence_cloud', (await pages(one))[1]!.external_id))!.body).toContain('A newer version is being worked on')
    expect([(await audits('asked')).at(-1), (await audits('stopped')).at(-1)]).toEqual([{ project_id: project, limited_sources: 0 }, { project_id: project }])
    // all of them: not the one that was taken out by hand
    expect((await publishTo(target.id)).toLookAt).toBe(0)
    expect((await audits('project_changed')).at(-1)).toMatchObject({ specs: 'all', marked: 1 })
  })

  test('nothing to publish, no place, and a place of another organisation', async () => {
    const spec = await newSpec()
    expect(errorOf(await call(P.owner, 'POST', publicationPath(spec), {}))).toEqual([409, 'conflict', 'no_target'])
    const target = await addTarget()
    await publishTo(target.id)
    expect(errorOf(await call(P.owner, 'POST', publicationPath(spec), {}))).toEqual([409, 'conflict', 'nothing_approved'])
    expect(errorOf(await call(P.owner, 'PUT', projectPath(), { targetId: crypto.randomUUID(), specs: 'all', timeZone: 'UTC' })).slice(0, 2)).toEqual([400, 'validation_failed'])
    expect(errorOf(await call(P.owner, 'PUT', projectPath(), { targetId: target.id, specs: 'all', timeZone: 'Mars/Base' })).slice(0, 2)).toEqual([400, 'validation_failed'])
  })

  test('one changes the place and another which specs: both stay, and turning it off keeps nothing', async () => {
    const [first, second] = [await addTarget(), await addTarget()]
    await publishTo(first.id)
    const save = async (who: typeof P.owner, body: object) => good(await call(who, 'PUT', projectPath(), { timeZone: 'UTC', ...body })).body as { target: { id: string } | null; specs: string }
    expect(await save(P.owner, { targetId: second.id })).toMatchObject({ target: { id: second.id }, specs: 'all' })
    expect(await save(P.admin, { specs: 'chosen' })).toMatchObject({ target: { id: second.id }, specs: 'chosen' })
    expect(await save(P.owner, { targetId: first.id })).toMatchObject({ target: { id: first.id }, specs: 'chosen' })
    expect(await save(P.owner, { targetId: null })).toMatchObject({ target: null, specs: 'all' })
    // which specs says nothing while there is no place
    expect(await save(P.admin, { specs: 'chosen' })).toMatchObject({ target: null, specs: 'all' })
    expect(errorOf(await call(P.owner, 'PUT', projectPath(), { timeZone: 'UTC' })).slice(0, 2)).toEqual([400, 'validation_failed'])
  })

  test('a spec that is in the trash, and a project that is archived, are published no more', async () => {
    await publishing()
    const spec = await newSpec()
    await approve(spec)
    await w.t.admin`update specs set deleted_at = now() where id = ${spec.id}`
    expect(await run()).toEqual({})
    expect((await call(P.owner, 'GET', publicationPath(spec))).status).toBe(404)
    await w.t.admin`update specs set deleted_at = null where id = ${spec.id}`
    await w.t.admin`update spec_projects set archived_at = now() where id = ${project}`
    expect(await run()).toEqual({})
    await w.t.admin`update spec_projects set archived_at = null where id = ${project}`
    expect(await run()).toEqual({ published: 1 })
  })
})

test('sources that only some people can read: it asks, and publishes only what a person said yes to', async () => {
  await publishing()
  const spec = await newSpec()
  await limitedSource(spec)
  await approve(spec)
  expect(await run()).toEqual({ asks: 1 })
  expect(await publication(spec, P.viewer)).toMatchObject({ state: 'asks', limitedSources: 1, documents: [], allowed: [] })
  expect(good(await call(P.viewer, 'GET', projectPath())).body).toMatchObject({ toLookAt: 1, attention: [{ slug: spec.slug, title: spec.name, state: 'asks' }] })
  expect(wikis.confluence_cloud.pageCount()).toBe(1)
  // a plain Publish now asks again; a yes to another number is none
  good(await call(P.owner, 'POST', publicationPath(spec), {}), 202)
  expect(await run()).toEqual({ asks: 1 })
  expect(errorOf(await call(P.owner, 'POST', publicationPath(spec), { acceptLimitedSources: 2 }))).toEqual([409, 'conflict', 'sources_changed'])
  good(await call(P.owner, 'POST', publicationPath(spec), { acceptLimitedSources: 1 }), 202)
  expect(await run()).toEqual({ published: 1 })
  expect((await audits('asked')).at(-1)).toEqual({ project_id: project, limited_sources: 1 })

  // the words around a version that is there need no new yes; a version with another such source does
  await limitedSource(spec)
  await reopen(spec)
  expect(await run()).toEqual({ published: 1 })
  await write(spec, `${TEXT}\nThe gate opens at six.\n`)
  await approve(spec)
  expect(await run()).toEqual({ asks: 1 })
  expect(await publication(spec)).toMatchObject({ state: 'asks', limitedSources: 2, documents: [{ kind: 'requirements' }] })
})

test('a yes to limited sources is for one place: when the project publishes elsewhere, where others read, it asks again', async () => {
  const first = await publishing()
  const spec = await newSpec()
  await limitedSource(spec)
  await approve(spec)
  good(await call(P.owner, 'POST', publicationPath(spec), { acceptLimitedSources: 1 }), 202)
  expect(await run()).toEqual({ published: 1 })
  // another setting of the same place keeps it
  await publishTo(first.id, 'chosen')
  await reopen(spec)
  await write(spec, `${TEXT}\nThe gate opens at seven.\n`)
  await approve(spec)
  expect(await run()).toEqual({ published: 1 })

  await publishing('sharepoint')
  expect(await run()).toEqual({ asks: 1 })
  expect(await publication(spec)).toMatchObject({ state: 'asks', limitedSources: 1, documents: [] })
  // what is in the first place already is there
  await publishTo(first.id)
  expect(await run()).toEqual({ unchanged: 1 })
})

describe('the places', () => {
  test('one that works is added once, with its credential nowhere to be read; its name is free only once', async () => {
    const target = await addTarget('confluence_cloud', { name: 'Wiki of specs' })
    expect(target).toMatchObject({ kind: 'confluence_cloud', name: 'Wiki of specs', state: 'ok', place: { name: 'Approved specs' }, address: ADDRESS.confluence_cloud, credential: 'token', problem: null, elsewhere: [], projects: 0 })
    expect(JSON.stringify(target)).not.toContain(TOKEN)
    expect((await audits('target_added')).at(-1)).toEqual({ kind: 'confluence_cloud', sign_in: 'token', expires_at: null })
    expect(errorOf(await call(P.owner, 'POST', targetsPath(), targetBody('confluence_datacenter', { name: 'wiki OF specs' }))).slice(0, 2)).toEqual([409, 'name_taken'])
    const [row] = (await w.t.admin`select t::text as row, encode(credential_encrypted, 'escape') as credential from publish_targets t where id = ${target.id}`) as Array<{ row: string; credential: string }>
    expect(`${row!.row}\n${row!.credential}`).not.toContain(TOKEN)
  })

  test('what is refused names the field and the reason, and nothing is stored', async () => {
    const asked = async (kind: PublishTargetKind, over: Record<string, unknown>) => {
      const a = await call(P.owner, 'POST', targetsPath(), targetBody(kind, over))
      return [a.status, a.body.error?.details?.[0]?.path, a.body.error?.details?.[0]?.reason]
    }
    expect(await asked('confluence_cloud', { place: 'NOWHERE' })).toEqual([400, 'place', 'places_closed'])
    expect(await asked('confluence_cloud', { address: 'https://127.0.0.1' })).toEqual([400, 'address', expect.any(String)])
    expect(await asked('confluence_cloud', { credential: { token: 'made-up-and-wrong' } })).toEqual([400, 'credential', 'credential_refused'])
    expect(await asked('confluence_datacenter', { credentialExpiresAt: new Date(w.clock.now - 1000).toISOString() })).toEqual([400, 'credential', 'credential_expired'])
    expect(await asked('sharepoint', { credential: { secret: 'made-up-and-wrong' } })).toEqual([400, 'credential', expect.any(String)])
    expect(await asked('sharepoint', { place: 'https://fabrikam.sharepoint.com/sites/handbook/Nothing' })).toEqual([400, 'place', 'places_closed'])
    mayWrite('confluence_cloud', [])
    expect(await asked('confluence_cloud', {})).toEqual([400, 'credential', 'place_read_only'])
    expect((await call(P.owner, 'GET', targetsPath())).body.targets).toEqual([])
  })

  test('an end date that passes stops it; a limit of places; and how often an organisation may try', async () => {
    const target = await addTarget('confluence_cloud', { credentialExpiresAt: new Date(w.clock.now + HOUR).toISOString() })
    await publishTo(target.id)
    const spec = await newSpec()
    await approve(spec)
    w.clock.now += 2 * HOUR
    expect(await run()).toEqual({ failed: 1 })
    expect(await publication(spec)).toMatchObject({ problem: 'target_failing', targetProblem: 'credential_expired', target: { state: 'expired' } })
    for (let i = 1; i < 10; i++) await addTarget()
    expect(errorOf(await call(P.owner, 'POST', targetsPath(), targetBody('confluence_cloud')))).toEqual([422, 'limit_reached', 'publish_targets'])
    let last = 0
    for (let i = 0; i < 60 && last !== 429; i++) {
      w.clock.now += 2100
      last = (await call(P.owner, 'POST', targetsPath(`/${target.id}/check`))).status
    }
    expect(last).toBe(429)
  })

  test('removed: the credential is gone, the projects publish nowhere, and the pages stay', async () => {
    const target = await publishing()
    const spec = await newSpec()
    await approve(spec)
    await run()
    expect((await call(P.owner, 'DELETE', targetsPath(`/${target.id}`))).status).toBe(204)
    expect((await audits('target_removed')).at(-1)).toMatchObject({ kind: 'confluence_cloud', projects: 1 })
    expect(await publication(spec)).toMatchObject({ target: null, state: 'off' })
    await reopen(spec)
    expect(await run()).toEqual({})
    expect(wikis.confluence_cloud.pageCount()).toBe(3)
    expect(await w.t.admin`select 1 from published_pages where target_id is null and org_id = ${A}`).toHaveLength(2)
    expect((await call(P.owner, 'DELETE', targetsPath(`/${target.id}`))).status).toBe(404)
  })

  test('who may do what', async () => {
    const target = await publishing()
    const spec = await newSpec()
    const status = async (who: (typeof P)[keyof typeof P] | null, method: string, path: string, body?: unknown) => (await call(who, method, path, body)).status
    const choice = { targetId: target.id, specs: 'all', timeZone: 'UTC' }
    for (const who of [P.editor, P.viewer]) {
      expect(await status(who, 'GET', targetsPath())).toBe(403)
      expect(await status(who, 'POST', targetsPath(), targetBody('confluence_cloud'))).toBe(403)
      expect(await status(who, 'POST', targetsPath(`/${target.id}/check`))).toBe(403)
      expect(await status(who, 'PUT', targetsPath(`/${target.id}/credential`), { credential: { token: 'made-up-and-wrong' } })).toBe(403)
      expect(await status(who, 'DELETE', targetsPath(`/${target.id}`))).toBe(403)
      expect(await status(who, 'PUT', projectPath(), choice)).toBe(403)
      expect(await status(who, 'DELETE', publicationPath(spec))).toBe(403)
      expect(await status(who, 'GET', publicationPath(spec))).toBe(200)
    }
    for (const who of [P.outsider, null]) {
      const no = who ? 404 : 401
      for (const [method, path, body] of [['GET', targetsPath()], ['GET', projectPath()], ['PUT', projectPath(), choice], ['GET', publicationPath(spec)], ['POST', publicationPath(spec), {}], ['DELETE', publicationPath(spec)]] as const) expect(await status(who, method, path, body)).toBe(no)
    }
    // the own organisation's address with another one's ids
    const theirs = c.orgB.id
    expect(await status(P.outsider, 'GET', publicationPath(spec, theirs))).toBe(404)
    expect(await status(P.outsider, 'GET', projectPath(project, theirs))).toBe(404)
    expect(await status(P.outsider, 'POST', targetsPath(`/${target.id}/check`, theirs))).toBe(404)
    expect(await status(P.outsider, 'DELETE', targetsPath(`/${target.id}`, theirs))).toBe(404)
    expect((await call(P.outsider, 'GET', targetsPath('', theirs))).body.targets).toEqual([])
    const [own] = (await w.t.admin`select id from spec_projects where org_id = ${theirs} limit 1`) as Array<{ id: string }>
    if (own) expect(await status(P.outsider, 'PUT', projectPath(own.id, theirs), choice)).toBe(400)
  })
})

test('the kill switch: nothing is added, checked or published; what is there is shown and can be removed; on again, what is due is published', async () => {
  const target = await publishing()
  const spec = await newSpec()
  await approve(spec)
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.publishing', { enabled: false }]])), logger: app.deps.logger })
  await flags.start()
  const off = w.app({ deps: { knowledgeConnections: connections, flags } })
  jobs.on = false
  server.forget()
  for (const [method, path, body] of [
    ['POST', targetsPath(), targetBody('confluence_cloud')], ['POST', targetsPath(`/${target.id}/check`)], ['PUT', targetsPath(`/${target.id}/credential`), { credential: { token: 'made-up-and-wrong' } }],
    ['PUT', projectPath(), { targetId: target.id, specs: 'chosen', timeZone: 'UTC' }], ['POST', publicationPath(spec), {}],
  ] as const) expect([path, ...errorOf(await call(P.owner, method, path, body, off))]).toEqual([path, 403, 'feature_disabled', 'specs.publishing'])
  expect(await run()).toEqual({})
  expect(server.requests).toBe(0)
  expect(good(await call(P.owner, 'GET', publicationPath(spec), undefined, off)).body).toMatchObject({ enabled: false, state: 'waiting' })
  expect(good(await call(P.owner, 'GET', targetsPath(), undefined, off)).body).toMatchObject({ enabled: false, targets: [{ id: target.id }] })
  jobs.on = true
  expect(await run()).toEqual({ published: 1 })
  expect(good(await call(P.owner, 'PUT', projectPath(), { targetId: null, specs: 'all', timeZone: 'UTC' }, off)).body).toMatchObject({ target: null })
  expect((await call(P.owner, 'DELETE', targetsPath(`/${target.id}`), undefined, off)).status).toBe(204)
})

// ── helpers ──────────────────────────────────────────────────────────────────

/** A ready picture of the document, in storage. */
async function aPicture(documentId: string): Promise<string> {
  const id = Bun.randomUUIDv7()
  const object = await w.deps.objects.putFromServer({ orgId: A, class: 'spec_attachment', fileName: 'card.png', contentType: 'image/png', body: PIXEL, createdBy: P.owner.userId })
  await w.t.admin`
    insert into spec_attachments (id, org_id, project_id, target_type, target_id, document_id, name, content_type, size_bytes, sha256, object_id, status, width, height, created_by, ready_at)
    values (${id}, ${A}, ${project}, 'document', ${documentId}, ${documentId}, 'card.png', 'image/png', ${PIXEL.length}, ${'a'.repeat(64)}, ${object.id}, 'ready', 1, 1, ${P.owner.userId}, now())`
  return id
}

/** A source of the requirements in a copied file whose readers are those it has at its source. */
async function limitedSource(spec: Spec): Promise<void> {
  const file = Bun.randomUUIDv7()
  await w.t.admin`insert into knowledge_files (id, org_id, project_id, name, kind, current_version, status, created_by, access_state, access_reason) values (${file}, ${A}, ${project}, ${`Terms ${file}.md`}, 'note', 1, 'ready', ${P.owner.userId}, 'unknown', 'not_read_yet')`
  await w.t.admin`insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, file_id, file_version, quote, quote_sha256, origin, source, activated_at, created_by)
    values (${Bun.randomUUIDv7()}, ${A}, ${project}, ${spec.docs.requirements}, '1', 'Pay', 'knowledge', ${file}, 1, 'Terms', encode(sha256('Terms'), 'hex'), 'named', 'person', now(), ${P.owner.userId})`
}

/** A file of the library, read as a PDF. */
const pdfOf = async (id: string) => pdfFile(library.contentOf(id))
const textOfPdf = async (id: string) => (await pdfOf(id)).text
const linksOfPdf = async (id: string) => (await pdfOf(id)).pages.flatMap((p) => p.links)

/**
 * EAS-5 (#2279) on PostgreSQL: one search over the pages, the files of Knowledge, the messages of Feedback and the names of things, through
 * `specs.search.everywhere`. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { SEARCH_EVERYWHERE_LIMITS, SEARCH_TABS } from '@nexgile/platform-client'
import { callWith, mintToken } from '../../../../../test/helpers/api-tokens.ts'
import { readByOnly } from '../../../../../test/helpers/knowledge-file.ts'
import { addMember } from '../../../../../test/helpers/two-orgs.ts'
import { countOf, idOf, markedOf, newId, searchWorld, type Made, type SearchWorld } from './world.ts'

setDefaultTimeout(60_000)

let s: SearchWorld
beforeAll(async () => {
  s = await searchWorld('evr')
}, 120_000)
afterAll(() => s?.close())

const requirements = (title: string, ...criteria: string[]) =>
  `# Requirements: ${title}\n\n## Introduction\n\nWords.\n\n## Requirements\n\n### Requirement 1: ${title}\n\n#### Acceptance Criteria\n\n${criteria.map((text, i) => `${i + 1}. ${text}`).join('\n')}\n`

/** A sentence in a requirement, a file and a message of one project. */
async function inThree(p: Made, word: string) {
  await s.write(p.docs.requirements!, requirements('Approve an invoice', 'WHEN the invoice is open THE SYSTEM SHALL show it.', `WHEN the ${word} deputy approves an invoice THE SYSTEM SHALL keep both names.`))
  const file = await s.file(p.projectId, `${word} handbook.pdf`, [{ path: ['Holidays'], text: 'Nothing of it here.' }, { path: ['Approvals', 'While away'], text: `While somebody is away, the ${word} deputy approves an invoice up to 5,000 euros.` }])
  const message = await s.message(p.projectId, 'Who approves?', `Yesterday the ${word} deputy approves an invoice and nobody was told.`)
  return { file, message }
}

describe('one search finds the words everywhere', () => {
  test('a sentence in a requirement, a file and a message: all three, with where they are and the words marked', async () => {
    const p = await s.project('Osmium shop')
    const { file, message } = await inThree(p, 'osmium')
    const page = await s.search(s.owner, 'osmium deputy approves', { projectId: p.projectId })
    expect(page.total).toBe(3)
    expect(page.tabs.map((t) => [t.tab, t.count])).toEqual([['requirements', 1], ['designs', 0], ['knowledge', 1], ['feedback', 1], ['work', 0], ['tests', 0], ['comments', 0], ['skills', 0]])
    expect(new Set(page.items.map(idOf))).toEqual(new Set([p.docs.requirements!, file, message.id]))
    expect([page.missing, page.notChecked, page.nextCursor, page.instead, page.partly]).toEqual([[], [], null, undefined, undefined])
    for (const item of page.items) expect([item.kind, markedOf(item).map((x) => x.toLowerCase()).filter((x) => ['osmium', 'deputy', 'approves'].includes(x)).length >= 3]).toEqual([item.kind, true])
    const org = `/o/${s.c.orgA.slug}/specs/${p.key}`
    const [requirement] = page.items.filter((i) => i.kind === 'passage')
    expect(requirement).toMatchObject({ tab: 'requirements', criterion: '1.2', hit: { documentKind: 'requirements', projectKey: p.key, url: `${org}/s/sign-in/requirements?place=1.2` } })
    const [inFile] = page.items.filter((i) => i.kind === 'knowledge')
    expect(inFile).toMatchObject({ tab: 'knowledge', projectKey: p.key, passages: 1, hit: { fileId: file, headingPath: ['Approvals', 'While away'], name: 'osmium handbook.pdf' } })
    expect(inFile!.url).toBe(`${org}/knowledge/${file}?passage=${inFile!.hit.passage}`)
    const [said] = page.items.filter((i) => i.kind === 'feedback')
    expect(said).toMatchObject({ tab: 'feedback', key: message.key, title: 'Who approves?', status: 'new', source: 'member', url: `${org}/feedback/${message.key}` })
  })

  test('each result has its passage as it stands there, with the words marked in it', async () => {
    const p = await s.project('Around')
    await inThree(p, 'caesium')
    const long = `${'Everybody who approves names a deputy. '.repeat(60)}\n\nOnly the **caesium** ledger is locked at night.\n\n${'The rest is as before. '.repeat(60)}`
    await s.file(p.projectId, 'Ledger.docx', [{ path: ['Nights'], text: long }])
    const page = await s.search(s.owner, 'caesium', { projectId: p.projectId })
    expect(page.items).toHaveLength(4)
    for (const item of page.items) {
      const around = item.kind === 'named' ? undefined : item.around
      expect([item.kind, around?.marks.map(([from, to]) => around.text.slice(from, to).toLowerCase())]).toEqual([item.kind, ['caesium']])
      expect(around!.text.length).toBeLessThanOrEqual(SEARCH_EVERYWHERE_LIMITS.aroundChars)
    }
    const [ledger] = page.items.filter((i) => i.kind === 'knowledge').filter((i) => i.hit.name === 'Ledger.docx')
    expect(ledger!.around!.text).toContain('Only the caesium ledger is locked at night.')
    expect(ledger!.snippet.text.length).toBeLessThanOrEqual(320)
    expect(ledger!.snippet.text).toContain('caesium ledger')
    const [handbook] = page.items.filter((i) => i.kind === 'knowledge').filter((i) => i.hit.name !== 'Ledger.docx')
    expect(handbook!.around!.text).toBe('While somebody is away, the caesium deputy approves an invoice up to 5,000 euros.')
  })

  test('a project that is typed is the one that is chosen: the same results, with the files that its organisation shares', async () => {
    const p = await s.project('Typed')
    const beside = await s.project('Not typed')
    await inThree(p, 'strontium')
    await inThree(beside, 'strontium')
    const shared = await s.file(null, 'strontium rules.pdf', [{ path: ['Rules'], text: 'Everywhere the strontium deputy approves an invoice.' }])
    const [typed, chosen] = [await s.search(s.owner, `strontium project:${p.key.toLowerCase()}`), await s.search(s.owner, 'strontium', { projectId: p.projectId })]
    expect(typed.items.map(idOf)).toEqual(chosen.items.map(idOf))
    expect([typed.total, typed.items.some((i) => idOf(i) === shared)]).toEqual([4, true])
    expect((await s.search(s.owner, `strontium project:${p.key} project:${beside.key}`)).total).toBeGreaterThan(4)
  })

  test('each tab alone has the same count, and its own results', async () => {
    const p = await s.project('Tabs')
    await inThree(p, 'thallium')
    for (const tab of SEARCH_TABS) {
      if (tab === 'code') continue
      const page = await s.search(s.owner, 'thallium deputy', { projectId: p.projectId, tab })
      const expected = { requirements: 1, knowledge: 1, feedback: 1 }[tab as string] ?? 0
      expect([tab, page.items.length, page.items.every((i) => i.tab === tab), countOf(page, tab), page.total]).toEqual([tab, expected, true, expected, 3])
    }
  })
})

/** The counts that are not zero. */
const counts = (page: { tabs: Array<{ tab: string; count: number }> }) => Object.fromEntries(page.tabs.filter((t) => t.count > 0).map((t) => [t.tab, t.count]))

describe('who finds what', () => {
  test('a private project: nothing and no count for a member without a role on it, everything with one', async () => {
    const p = await s.project('Hidden')
    await inThree(p, 'yttrium')
    const { editor } = s.c.members.A
    expect(await s.search(editor, 'yttrium deputy')).toMatchObject({ total: 0, items: [] })
    expect((await s.app.call(editor, 'GET', `/api/v1/orgs/${s.A}/specs-search/everywhere?q=yttrium&projectId=${p.projectId}`)).status).toBe(404)
    await s.w.t.admin`insert into spec_project_members (org_id, project_id, user_id, role) values (${s.A}, ${p.projectId}, ${editor.userId}, 'viewer')`
    expect(counts(await s.search(editor, 'yttrium deputy'))).toEqual({ requirements: 1, knowledge: 1, feedback: 1 })
    expect(await s.search(s.c.members.B.owner, 'yttrium deputy', {}, { orgId: s.c.orgB.id })).toMatchObject({ total: 0, items: [] })
    expect((await s.app.call(s.c.members.B.owner, 'GET', `/api/v1/orgs/${s.A}/specs-search/everywhere?q=yttrium`)).status).toBe(404)
  })

  test('a file that only named people may open is neither shown nor counted, also not to an owner', async () => {
    const p = await s.project('Closed files', { visibility: 'organisation' })
    const { file } = await inThree(p, 'gallium')
    const { viewer, editor } = s.c.members.A
    await readByOnly(s.w.t.admin, { orgId: s.A, projectId: p.projectId, fileId: file, people: [viewer.userId] })
    expect(counts(await s.search(viewer, 'gallium deputy'))).toEqual({ requirements: 1, knowledge: 1, feedback: 1 })
    for (const who of [editor, s.owner]) {
      const page = await s.search(who, 'gallium deputy')
      expect(counts(page)).toEqual({ requirements: 1, feedback: 1 })
      expect([page.total, JSON.stringify(page).includes('handbook'), page.notChecked]).toEqual([2, false, []])
      // its name alone tells nothing either
      expect((await s.search(who, 'gallium handbook')).total).toBe(0)
    }
  })

  test('somebody with a role on a part of a project finds no file, no message and no name of it', async () => {
    const p = await s.project('Parts')
    await inThree(p, 'scandium')
    const partner = await s.w.signIn(`evr-part-${Date.now().toString(36)}@a.test`)
    await addMember(s.w, s.A, partner, 'editor')
    await s.w.t.admin`insert into spec_project_area_members (org_id, project_id, user_id, role, created_at, updated_at) values (${s.A}, ${p.projectId}, ${partner.userId}, 'editor', now(), now())`
    expect(await s.search(partner, 'scandium deputy')).toMatchObject({ total: 0, items: [] })
  })

  test('a token: no message and no name; files only with the scope of Knowledge', async () => {
    const p = await s.project('Tokens')
    await inThree(p, 'indium')
    const q = `/api/v1/orgs/${s.A}/specs-search/everywhere?q=indium+deputy`
    const tabsOf = async (scopes: string[]) => {
      const res = await callWith(s.app, await mintToken(s.w, s.A, s.owner, scopes as never), 'GET', q)
      return [res.status, res.body.total, res.body.tabs.map((t: { tab: string }) => t.tab)]
    }
    expect(await tabsOf(['specs:read'])).toEqual([200, 1, ['requirements', 'designs', 'work', 'tests', 'comments', 'skills']])
    expect(await tabsOf(['specs:read', 'knowledge:read'])).toEqual([200, 2, ['requirements', 'designs', 'knowledge', 'work', 'tests', 'comments', 'skills']])
    expect((await callWith(s.app, await mintToken(s.w, s.A, s.owner, ['knowledge:read']), 'GET', q)).status).toBe(403)
  })

  test('with the switch off the route is not there, and a place that is switched off has no tab', async () => {
    const p = await s.project('Switches')
    await inThree(p, 'cadmium')
    const off = await s.withFlags({ 'specs.full_depth': false })
    expect((await off.call(s.owner, 'GET', `/api/v1/orgs/${s.A}/specs-search/everywhere?q=cadmium`)).status).toBe(403)
    expect((await off.call(s.owner, 'GET', `/api/v1/orgs/${s.A}/spec-projects/${p.projectId}/code-search?q=cadmium`)).status).toBe(403)
  })
})

describe('the order', () => {
  test('All: a kind with many hits leaves room for the others, and a tab goes on over its pages', async () => {
    const p = await s.project('Many')
    const { message } = await inThree(p, 'rhodium')
    for (let i = 0; i < 25; i++) await s.message(p.projectId, `Message ${i}`, `The rhodium basket of customer ${i} is empty.`)
    const all = await s.search(s.owner, 'rhodium', { projectId: p.projectId })
    expect(counts(all)).toEqual({ requirements: 1, knowledge: 1, feedback: 26 })
    expect(new Set(all.items.slice(0, 3).map((i) => i.tab))).toEqual(new Set(['requirements', 'knowledge', 'feedback']))
    expect(all.items.filter((i) => i.tab === 'feedback').length).toBe(10)
    expect(all.nextCursor).toBeNull()
    const seen: string[] = []
    let cursor: string | null = null
    let pages = 0
    do {
      const page = await s.search(s.owner, 'rhodium', { projectId: p.projectId, tab: 'feedback', limit: '10', ...(cursor ? { cursor } : {}) })
      seen.push(...page.items.map(idOf))
      cursor = page.nextCursor
      pages += 1
    } while (cursor && pages < 9)
    expect([pages, seen.length, new Set(seen).size, seen.includes(message.id)]).toEqual([3, 26, 26, true])
  })

  test('the words as they were typed before other forms of them, and what holds before what is replaced or retired', async () => {
    const p = await s.project('Order')
    const forms = await s.file(p.projectId, 'forms.md', [{ path: ['A'], text: 'Deputies of ruthenium approved invoices, and an invoice is approved by a deputy.' }])
    const exact = await s.file(p.projectId, 'exact.md', [{ path: ['B'], text: 'The ruthenium deputy approves it.' }])
    const old = await s.file(p.projectId, 'old.md', [{ path: ['C'], text: 'The ruthenium deputy approves it.' }])
    await s.w.t.admin`update knowledge_files set superseded_by = ${exact} where id = ${old}`
    const page = await s.search(s.owner, 'ruthenium deputy approves', { projectId: p.projectId, tab: 'knowledge' })
    expect(page.items.map(idOf)).toEqual([exact, forms, old])
    expect(page.items.map((i) => 'past' in i && i.past === true)).toEqual([false, false, true])
  })

  test('only what is not older than some days', async () => {
    const p = await s.project('Ages')
    await inThree(p, 'palladium')
    const now = s.w.clock.now
    await s.message(p.projectId, 'Old', 'The palladium deputy of long ago.', { at: new Date(now - 90 * 86_400_000) })
    expect(counts(await s.search(s.owner, 'palladium', { projectId: p.projectId })).feedback).toBe(2)
    expect(counts(await s.search(s.owner, 'palladium', { projectId: p.projectId, since: '30' })).feedback).toBe(1)
  })
})

describe('by key and name, and half typed', () => {
  test('the key of a message, the name of a file whose text does not say it, and a theme', async () => {
    const p = await s.project('Names')
    const message = await s.message(p.projectId, 'The button is grey', 'I cannot press it.')
    await s.message(p.projectId, 'Another', `See ${message.key}, it is the same.`)
    for (const q of [message.key, message.key.toLowerCase(), message.key.replace('-', ' ')]) expect(idOf((await s.search(s.owner, q, { projectId: p.projectId })).items[0]!)).toBe(message.id)
    const file = await s.file(p.projectId, 'Tellurium guide.pdf', [{ path: ['One'], text: 'Words about something else.' }])
    const theme = newId()
    await s.w.t.admin`insert into feedback_themes (id, org_id, project_id, number, title) values (${theme}, ${s.A}, ${p.projectId}, 1, 'Tellurium wishes')`
    const page = await s.search(s.owner, 'tellurium', { projectId: p.projectId })
    expect(counts(page)).toEqual({ knowledge: 1, feedback: 1 })
    expect(page.items.map((i) => [i.kind, i.tab, idOf(i)])).toEqual([['named', 'knowledge', file], ['named', 'feedback', theme]].sort((a, b) => page.items.findIndex((i) => idOf(i) === a[2]) - page.items.findIndex((i) => idOf(i) === b[2])))
    expect((await s.search(s.owner, 'tellurium', { projectId: p.projectId, tab: 'feedback' })).items.map(idOf)).toEqual([theme])
  })

  test('a file with the words in its name and in its text is one hit, and comes first', async () => {
    const p = await s.project('Once')
    const other = await s.file(p.projectId, 'other.md', [{ path: ['One'], text: 'The molybdenum handbook is on the shelf: molybdenum handbook.' }])
    const file = await s.file(p.projectId, 'Molybdenum handbook.pdf', [{ path: ['One'], text: 'This handbook speaks of molybdenum.' }])
    const page = await s.search(s.owner, 'molybdenum handbook', { projectId: p.projectId })
    expect([page.total, page.items.map((i) => [i.kind, idOf(i)])]).toEqual([2, [['knowledge', file], ['knowledge', other]]])
  })

  test('the last word half typed; a word that nobody wrote gets the nearest one; most of the words when they are asked for', async () => {
    const p = await s.project('Typing')
    await inThree(p, 'praseodymium')
    expect(counts(await s.search(s.owner, 'deputy praseody', { projectId: p.projectId }))).toEqual({ requirements: 1, knowledge: 1, feedback: 1 })
    await s.w.t.admin`insert into feedback_themes (id, org_id, project_id, number, title) values (${newId()}, ${s.A}, ${p.projectId}, 1, 'Praseodymium invoices')`
    const wrong = await s.search(s.owner, 'prasoedymium', { projectId: p.projectId })
    expect([wrong.total, wrong.instead]).toEqual([0, 'praseodymium'])
    // a word that stands in the texts and in no title is no mistake
    expect((await s.search(s.owner, 'deputy prasoedymium', { projectId: p.projectId })).instead).toBe('deputy praseodymium')
    expect((await s.search(s.owner, 'quokka prasoedymium', { projectId: p.projectId })).instead).toBeUndefined()
    expect((await s.search(s.owner, 'praseodymium deputy zirconium elephant', { projectId: p.projectId })).total).toBe(0)
    const some = await s.search(s.owner, 'praseodymium deputy zirconium elephant', { projectId: p.projectId, partly: 'true' })
    expect([some.partly, counts(some)]).toEqual([true, { requirements: 1, knowledge: 1, feedback: 1 }])
  })

  test.each(['""', '-', '%%%', "'; drop table specs; --", '(', '<b>', ' ', 'the', '\u0000x', 'project:NOPE x', 'a'.repeat(200)])('odd words are no mistake: %p', async (q) => {
    const res = await s.app.call(s.owner, 'GET', `/api/v1/orgs/${s.A}/specs-search/everywhere?${new URLSearchParams({ q })}`)
    expect([200, 400]).toContain(res.status)
  })

  test('filters and a place speak of documents, comments and items: no file and no message', async () => {
    const p = await s.project('Filters')
    await inThree(p, 'hafnium')
    for (const q of ['hafnium in:documents', 'hafnium kind:requirements', 'hafnium spec:sign-in']) expect(counts(await s.search(s.owner, q, { projectId: p.projectId }))).toEqual({ requirements: 1 })
    expect(counts(await s.search(s.owner, `hafnium project:${p.key}`))).toEqual({ requirements: 1, knowledge: 1, feedback: 1 })
  })
})

describe('an index that gives no answer', () => {
  test('the others still answer, and the page says which are missing; both away is an error', async () => {
    const p = await s.project('Broken')
    await inThree(p, 'cerium')
    const away = (name: string) => s.w.t.admin.unsafe(`alter function ${name} rename to ${name}_away`)
    const back = (name: string) => s.w.t.admin.unsafe(`alter function ${name}_away rename to ${name}`)
    await away('knowledge_search_places')
    try {
      const page = await s.search(s.owner, 'cerium deputy', { projectId: p.projectId })
      expect([counts(page), page.missing]).toEqual([{ requirements: 1, feedback: 1 }, ['knowledge']])
      await away('spec_search_everywhere')
      try {
        expect((await s.app.call(s.owner, 'GET', `/api/v1/orgs/${s.A}/specs-search/everywhere?q=cerium`)).status).toBeGreaterThanOrEqual(500)
      } finally {
        await back('spec_search_everywhere')
      }
    } finally {
      await back('knowledge_search_places')
    }
    await away('spec_search_everywhere')
    try {
      const page = await s.search(s.owner, 'cerium deputy', { projectId: p.projectId })
      expect([counts(page), page.missing?.toSorted()]).toEqual([{ knowledge: 1 }, ['comments', 'designs', 'feedback', 'requirements', 'skills', 'tests', 'work']])
    } finally {
      await back('spec_search_everywhere')
    }
    expect((await s.search(s.owner, 'cerium deputy', { projectId: p.projectId })).missing).toEqual([])
  })
})

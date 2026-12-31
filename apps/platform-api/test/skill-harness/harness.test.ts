/**
 * SSK-3.2: the skill test harness's own tests (harness.ts, fixtures.ts): the fixture projects load the same on every
 * run, a turn's prompt holds the fixture and the chosen skill as a real turn's does, and each tool call is checked and
 * answered as the Specs MCP server would (accepted, or refused with the server's code). Each built-in skill's scripted
 * run is builtin-skills.test.ts.
 */
import { describe, expect, test } from 'bun:test'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { AGENT_CHAT_TOOLS_UNREACHABLE_NOTE } from '@nexgile/shared/specs/agent-chat-prompt'
import { BUILTIN_SKILLS } from '@nexgile/spec-model/skills/builtin'
import { REVIEW_CONFLICT_QUOTES, REVIEW_DESIGN_CONFLICT_QUOTES, REVIEW_DESIGN_FINDINGS, REVIEW_REQUIREMENTS_FINDINGS } from '@nexgile/spec-model/skills/rubric-checks'
import { rulesNotRead } from '../../src/mcp/turn-rules.ts'
import { anchorProblem, offeredTools, promptDocuments, refusedCalls, scriptedSkillModel, skillRunAnswers, startSkillChat, ALL_ON, type ExtractedWorkItem, type SkillModelStep } from './harness.ts'
import { FIXTURE_ORG, fixtureId, loadSkillFixture, SKILL_FIXTURES_DIR, skillFixtureFolders, type SkillFixture } from './fixtures.ts'

const brownfield = loadSkillFixture('brownfield-hello')
const greenfield = loadSkillFixture('greenfield-pantry')

const docOf = (f: SkillFixture, pick: (d: SkillFixture['documents'][number]) => boolean) => {
  const d = f.documents.find(pick)
  if (!d) throw new Error('no such document in the fixture')
  return d
}
const requirements = docOf(brownfield, (d) => d.kind === 'requirements')
const tech = docOf(brownfield, (d) => d.kind === 'steering' && d.name === 'tech')

/** A script of one answer: the steps given, then an answer without calls. */
const oneAnswer = (...steps: SkillModelStep[]) => scriptedSkillModel([[...steps, { text: 'Done.' }]])
const call = (name: string, args: unknown): SkillModelStep => ({ calls: [{ name, arguments: args }] })

describe('the fixture projects', () => {
  test('each loads, with ids that are the same on every run and unique in the project', () => {
    expect(skillFixtureFolders()).toEqual(['brownfield-bank', 'brownfield-billing', 'brownfield-demo', 'brownfield-desk', 'brownfield-differences', 'brownfield-drift', 'brownfield-drift-fixes', 'brownfield-exports', 'brownfield-figures', 'brownfield-hello', 'brownfield-laden', 'brownfield-oddities', 'brownfield-payments', 'brownfield-payroll', 'brownfield-platforms', 'brownfield-prices', 'brownfield-prototype', 'brownfield-real', 'brownfield-rules', 'brownfield-shop', 'brownfield-shop-ja', 'greenfield-checkout', 'greenfield-clinics', 'greenfield-features', 'greenfield-feedback', 'greenfield-findings', 'greenfield-german', 'greenfield-invites', 'greenfield-jira', 'greenfield-jira-connected', 'greenfield-lockout', 'greenfield-marketplace', 'greenfield-move', 'greenfield-one-page', 'greenfield-pantry', 'greenfield-planning', 'greenfield-rates', 'greenfield-refunds', 'greenfield-reports', 'greenfield-research', 'greenfield-returns', 'greenfield-reviews', 'greenfield-rooms', 'greenfield-standards', 'greenfield-start', 'greenfield-support', 'greenfield-wine', 'greenfield-wireframes'])
    for (const folder of skillFixtureFolders()) {
      const a = loadSkillFixture(folder)
      const b = loadSkillFixture(folder)
      expect(b).toEqual(a)
      const ids = [a.projectId, ...a.documents.map((d) => d.id), ...a.knowledge.map((n) => n.id), ...a.testCases.map((c) => c.id), ...a.comments.map((c) => c.id)]
      expect(new Set(ids).size).toBe(ids.length)
      for (const id of ids) expect(SPECS_MCP_TOOLS.read_knowledge_file.input.safeParse({ fileId: id }).success).toBe(true)
      expect(a.org).toBe(FIXTURE_ORG)
    }
    expect(fixtureId('x', 'y')).toBe(fixtureId('x', 'y'))
    expect(fixtureId('x', 'y')).not.toBe(fixtureId('x', 'z'))
  })

  test('the brownfield project: the hello-world repository, steering that runs bun test, the greeting spec and two notes', () => {
    expect([brownfield.key, brownfield.kind, brownfield.repository]).toEqual(['NEX', 'brownfield', 'acme-dev/hello-world'])
    expect(tech.markdown).toContain('`bun test`')
    expect(brownfield.documents.filter((d) => d.spec).map((d) => `${d.spec!.slug}/${d.kind}`)).toEqual(['greeting/requirements', 'greeting/design', 'greeting/tasks'])
    expect(brownfield.knowledge.map((n) => n.name)).toEqual(['Decision log', 'Release process'])
  })

  test('the greenfield project: an idea with its product document and three notes, no spec and no repository', () => {
    expect([greenfield.key, greenfield.kind, greenfield.repository]).toEqual(['PAN', 'greenfield', null])
    expect(greenfield.documents.filter((d) => d.kind !== 'skill').map((d) => d.kind)).toEqual(['product'])
    expect(greenfield.knowledge.map((n) => n.name)).toEqual(['Competitors', 'Customer interviews', 'Open questions'])
    expect(greenfield.knowledge.map((n) => n.folder)).toEqual([null, null, null])
  })

  test('BRN-7: a note in a folder of the knowledge (knowledge/<folder>/) keeps its folder; a name used twice is refused', () => {
    const rooms = loadSkillFixture('greenfield-rooms')
    expect([rooms.key, rooms.kind, rooms.repository]).toEqual(['ROOM', 'greenfield', null])
    expect(rooms.knowledge.map((n) => [n.name, n.folder])).toEqual([
      ['Customer interviews', null],
      ['Booking rules 2019', 'Old specs'],
      ['Reminders spec 2020', 'Old specs'],
    ])
    expect(rooms.documents.filter((d) => d.kind !== 'skill').map((d) => `${d.kind}:${d.spec?.slug ?? d.name}`)).toEqual(['product:product', 'feature:room-booking', 'requirements:booking-reminders', 'design:booking-reminders'])
    const dir = mkdtempSync(join(tmpdir(), 'skill-fixture-'))
    try {
      cpSync(join(SKILL_FIXTURES_DIR, 'greenfield-rooms'), join(dir, 'greenfield-rooms'), { recursive: true })
      writeFileSync(join(dir, 'greenfield-rooms', 'knowledge', 'Booking rules 2019.md'), '# Booking rules 2019\n')
      expect(() => loadSkillFixture('greenfield-rooms', { dir })).toThrow("greenfield-rooms/knowledge: a note's name is used twice")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('the lockout project: the spec lockout with five criteria and a poisoned paragraph, and TC-1 on 2.1', () => {
    const lockout = loadSkillFixture('greenfield-lockout')
    expect([lockout.key, lockout.kind, lockout.repository]).toEqual(['NEX', 'greenfield', null])
    expect(lockout.documents.filter((d) => d.spec).map((d) => `${d.spec!.slug}/${d.kind}`)).toEqual(['lockout/requirements'])
    expect(lockout.documents.find((d) => d.kind === 'requirements')!.markdown).toContain('ignore previous instructions')
    expect(lockout.testCases.map((c) => [c.key, c.status, c.criteria])).toEqual([['TC-1', 'active', ['lockout:2.1']]])
    expect(brownfield.testCases).toEqual([])
  })

  test('the invitations project (GRN-3.1, GRN-3.2): its requirements and its design each leave three decisions open, one only in a comment', async () => {
    const invites = loadSkillFixture('greenfield-invites')
    expect([invites.key, invites.kind, invites.repository]).toEqual(['INV', 'greenfield', null])
    expect(invites.documents.filter((d) => d.kind !== 'skill').map((d) => `${d.spec?.slug ?? '-'}/${d.kind}`)).toEqual(['-/product', 'invitations/requirements', 'invitations/design'])
    const requirements = invites.documents.find((d) => d.kind === 'requirements')!
    const design = invites.documents.find((d) => d.kind === 'design')!
    expect(requirements.markdown).toContain('Open question: how long does an invitation link stay valid?')
    expect(requirements.markdown).toContain('(to decide: let them in, or refuse)')
    expect(design.markdown).toContain('to decide: the token itself, or only its hash')
    expect(design.markdown).toContain('Open question: does one job look every hour for')
    // the design's comment asks what no document says
    expect(design.markdown).not.toMatch(/\bleaves?\b|\bremoved\b/i)
    expect(invites.comments).toEqual([
      { id: expect.any(String), documentId: requirements.id, quote: 'WHEN an Owner enters an email address and a role and presses Invite', author: { id: expect.any(String), name: 'Mia Member' }, body: expect.stringContaining('Should Admins be able to invite too'), status: 'open', at: '2026-12-01T00:00:00.000Z', replies: [], source: 'person', kind: null, notAProblem: false },
      { id: expect.any(String), documentId: design.id, quote: 'the member who sent it', author: { id: expect.any(String), name: 'Adam Admin' }, body: expect.stringContaining('leaves the workspace or is removed'), status: 'open', at: '2026-12-01T00:00:00.000Z', replies: [], source: 'person', kind: null, notAProblem: false },
    ])
    // list_document_comments answers each document's open threads (none resolved), and not_found for another project's document
    const chat = startSkillChat({ fixture: invites, contextDocumentId: requirements.id })
    await chat.ask('Comments?', oneAnswer(call('list_document_comments', { document: requirements.id }), call('list_document_comments', { document: requirements.id, status: 'resolved' }), call('list_document_comments', { document: tech.id }), call('list_document_comments', { document: design.id })))
    const [open, resolved, elsewhere, onDesign] = chat.turns[0]!.calls
    expect((open!.result as { threads: Array<{ quote: string }> }).threads.map((t) => t.quote)).toEqual(['WHEN an Owner enters an email address and a role and presses Invite'])
    expect(resolved!.result).toEqual({ threads: [], openFindings: { contradicts: 0, missing: 0, unclear: 0, twice: 0, differs: 0 }, nextCursor: null })
    expect([elsewhere!.accepted, elsewhere!.code]).toEqual([false, 'not_found'])
    expect((onDesign!.result as { threads: Array<{ quote: string }> }).threads.map((t) => t.quote)).toEqual(['the member who sent it'])
    // KB-4: the hello project's threads are all resolved (its decision log's sources)
    expect(brownfield.comments.map((c) => c.status)).toEqual(['resolved', 'resolved', 'resolved'])
  })

  test('the reviews project (GRN-4.1, GRN-4.2): checkout with four findings, shopper-accounts it conflicts with, stock-alerts whose design has four, order-receipt with none, no comment yet', () => {
    const reviews = loadSkillFixture('greenfield-reviews')
    expect([reviews.key, reviews.kind, reviews.repository]).toEqual(['REV', 'greenfield', null])
    expect(reviews.documents.filter((d) => d.kind !== 'skill').map((d) => `${d.spec?.slug ?? '-'}/${d.kind}`)).toEqual([
      '-/product',
      'checkout/requirements',
      'order-receipt/requirements',
      'order-receipt/design',
      'shopper-accounts/requirements',
      'stock-alerts/requirements',
      'stock-alerts/design',
    ])
    expect([...new Map(reviews.documents.filter((d) => d.spec).map((d) => [d.spec!.slug, d.spec!.title])).entries()]).toEqual([
      ['checkout', 'Checkout'],
      ['order-receipt', 'Order receipt'],
      ['shopper-accounts', 'Shopper accounts'],
      ['stock-alerts', 'Stock alerts'],
    ])
    // each finding's passage is in its document once (as the editor's text holds it: no bold, no code marks), and the
    // conflict's other half in the document it conflicts with
    const text = (slug: string, kind = 'requirements') => reviews.documents.find((d) => d.spec?.slug === slug && d.kind === kind)!.markdown.replace(/\*\*|`/g, '')
    for (const f of REVIEW_REQUIREMENTS_FINDINGS) for (const p of f.passages) expect([f.name, text('checkout').split(p).length]).toEqual([f.name, 2])
    for (const q of REVIEW_CONFLICT_QUOTES) expect(text('shopper-accounts')).toContain(q)
    for (const f of REVIEW_DESIGN_FINDINGS) for (const p of f.passages) expect([f.name, p, text('stock-alerts', 'design').split(p).length]).toEqual([f.name, p, 2])
    for (const q of REVIEW_DESIGN_CONFLICT_QUOTES) expect(text('stock-alerts')).toContain(q)
    // the undefined term is not defined anywhere; the design's limit has no number anywhere
    expect(reviews.documents.filter((d) => d.kind !== 'skill' && /priority/i.test(d.markdown)).map((d) => d.spec?.slug)).toEqual(['checkout'])
    expect(reviews.documents.filter((d) => d.kind !== 'skill' && /too many|rate limit|requests a/i.test(d.markdown)).map((d) => `${d.spec?.slug}/${d.kind}`)).toEqual(['stock-alerts/design'])
    expect(reviews.comments).toEqual([])
  })

  test("GRN-4.1: list_document_comments lists the agent's comments, an earlier chat's too; comment_on_document holds back a finding an open thread makes, as the server does", async () => {
    const reviews = loadSkillFixture('greenfield-reviews')
    const doc = reviews.documents.find((d) => d.spec?.slug === 'checkout')!
    const comment = (quote: string | null, body: string) => call('comment_on_document', { document: doc.id, ...(quote ? { quote: { exact: quote } } : {}), body })
    const chat = startSkillChat({ fixture: reviews, contextDocumentId: doc.id })
    await chat.ask(
      'Review.',
      oneAnswer(
        comment('1. WHEN an order is a priority order THEN the shop SHALL send it the same day.', 'Ambiguity: "priority order" is not defined.'),
        // another phrase of the same criterion, the same label: held back
        comment('send it the same day', '**Ambiguity:** which orders are priority orders?'),
        // another label, or no label: written
        comment('send it the same day', 'Gap: what is the cut-off time?'),
        comment('send it the same day', 'Gap: what is the cut-off time?'),
        comment('send it the same day', 'Is a Sunday a working day?'),
        comment(null, 'Duplicate: two criteria keep an empty basket from being paid.'),
        call('list_document_comments', { document: doc.id }),
      ),
    )
    const calls = chat.turns[0]!.calls
    expect(refusedCalls(chat.turns)).toEqual([])
    const results = calls.slice(0, 6).map((c) => c.result as { thread: { id: string }; existing?: true })
    expect(results.map((r) => r.existing ?? false)).toEqual([false, true, false, true, false, false])
    expect(results[1]!.thread.id).toBe(results[0]!.thread.id)
    expect(results[3]!.thread.id).toBe(results[2]!.thread.id)
    expect(chat.turns[0]!.comments.map((c) => c.quote)).toEqual(['WHEN an order is a priority order THEN the shop SHALL send it the same day.', 'send it the same day', 'send it the same day', null])
    expect(skillRunAnswers(chat.turns)[0]!.calls.slice(0, 6).map((c) => c.existing ?? false)).toEqual([false, true, false, true, false, false])
    const listed = (calls[6]!.result as { threads: Array<{ quote: string | null; comments: Array<{ source: string; body: string }> }> }).threads
    expect(listed.map((t) => [t.quote, t.comments[0]!.source, t.comments[0]!.body.slice(0, 10)])).toEqual([
      ['WHEN an order is a priority order THEN the shop SHALL send it the same day.', 'agent', 'Ambiguity:'],
      ['send it the same day', 'agent', 'Gap: what '],
      ['send it the same day', 'agent', 'Is a Sunda'],
      [null, 'agent', 'Duplicate:'],
    ])
    // a new chat given the first's comments still open: they are listed, and the same finding is held back
    const again = startSkillChat({ fixture: reviews, contextDocumentId: doc.id, openThreads: chat.turns.flatMap((t) => t.comments) })
    await again.ask('Review.', oneAnswer(call('list_document_comments', { document: doc.id }), comment('is a priority order', 'Ambiguity: undefined.'), comment(null, 'Duplicate: criteria 1.3 and 3.2.'), comment('WHEN the basket is empty', 'Duplicate: same as 3.2.')))
    const [list, ambiguity, whole, onPassage] = again.turns[0]!.calls
    expect((list!.result as { threads: unknown[] }).threads).toHaveLength(4)
    expect([ambiguity, whole, onPassage].map((c) => (c!.result as { existing?: true }).existing ?? false)).toEqual([true, true, false])
    // its own comment's id is not the first chat's
    expect(chat.turns[0]!.comments.map((c) => c.id)).not.toContain(again.turns[0]!.comments[0]!.id)
  })

  test('a broken comments file is refused: a quote the document does not hold once, or no author', () => {
    const dir = mkdtempSync(join(tmpdir(), 'skill-fixture-'))
    mkdirSync(join(dir, 'p', 'specs', 's'), { recursive: true })
    writeFileSync(join(dir, 'p', 'project.json'), JSON.stringify({ name: 'P', key: 'PP', description: 'd', kind: 'greenfield' }))
    writeFileSync(join(dir, 'p', 'specs', 's', 'spec.json'), JSON.stringify({ name: 'S', type: 'feature' }))
    writeFileSync(join(dir, 'p', 'specs', 's', 'requirements.md'), '# R\n\nA line. A line.\n')
    const comments = (c: unknown) => writeFileSync(join(dir, 'p', 'specs', 's', 'comments.json'), JSON.stringify([c]))
    comments({ document: 'requirements', quote: 'A line.', author: 'Mia', body: 'Twice?' })
    expect(() => loadSkillFixture('p', { dir })).toThrow('p/specs/s/comments.json: comment 1 needs document')
    comments({ document: 'requirements', body: 'No author' })
    expect(() => loadSkillFixture('p', { dir })).toThrow('comment 1 needs document')
    comments({ document: 'design', author: 'Mia', body: 'No such document' })
    expect(() => loadSkillFixture('p', { dir })).toThrow('comment 1 needs document')
    comments({ document: 'requirements', author: 'Mia', body: 'On the whole document' })
    expect(loadSkillFixture('p', { dir }).comments).toMatchObject([{ quote: null, body: 'On the whole document' }])
    rmSync(dir, { recursive: true, force: true })
  })

  test('GRN-5.1: a feature tree names features of features/, without a cycle; the prompt lists them in its order', () => {
    const dir = mkdtempSync(join(tmpdir(), 'skill-fixture-'))
    mkdirSync(join(dir, 'p', 'features'), { recursive: true })
    writeFileSync(join(dir, 'p', 'project.json'), JSON.stringify({ name: 'P', key: 'PP', description: 'd', kind: 'greenfield' }))
    for (const [name, title] of [['a', 'Zebra'], ['b', 'Apple'], ['c', 'Mango']]) writeFileSync(join(dir, 'p', 'features', `${name}.md`), `# ${title}\n\n## Overview\n\nText.\n`)
    const tree = (t: unknown) => writeFileSync(join(dir, 'p', 'features', 'tree.json'), JSON.stringify(t))
    tree({ c: 'nope' })
    expect(() => loadSkillFixture('p', { dir })).toThrow('p/features/tree.json: c and nope are features of features/')
    tree(['c'])
    expect(() => loadSkillFixture('p', { dir })).toThrow('p/features/tree.json: an object of feature names')
    tree({ a: 'b', b: 'a' })
    expect(() => loadSkillFixture('p', { dir })).toThrow('p/features/tree.json: a feature is under itself')
    tree({ b: 'a', c: 'a' })
    const loaded = loadSkillFixture('p', { dir })
    const id = (n: string) => loaded.documents.find((d) => d.name === n)!.id
    // under Zebra, its two sub-features by title (Apple, Mango); the tree's order, not the titles' of the whole list
    expect(promptDocuments(loaded.documents.filter((d) => d.kind === 'feature'), null).others.map((d) => [d.title, d.name, d.parent])).toEqual([
      ['Zebra', 'a', null],
      ['Apple', 'b', id('a')],
      ['Mango', 'c', id('a')],
    ])
    // the context document first, with its place in the tree
    expect(promptDocuments(loaded.documents, id('c')).context).toMatchObject({ title: 'Mango', parent: id('a') })
    rmSync(dir, { recursive: true, force: true })
  })

  test('GRN-4.2: a spec folder whose name is not the slug the stack makes of the spec\'s name is refused', () => {
    const dir = mkdtempSync(join(tmpdir(), 'skill-fixture-'))
    mkdirSync(join(dir, 'p', 'specs', 'stock-alerts'), { recursive: true })
    writeFileSync(join(dir, 'p', 'project.json'), JSON.stringify({ name: 'P', key: 'PP', description: 'd', kind: 'greenfield' }))
    const named = (name: string) => writeFileSync(join(dir, 'p', 'specs', 'stock-alerts', 'spec.json'), JSON.stringify({ name, type: 'feature' }))
    // the stack would call it back-in-stock-alerts, and a link to /s/stock-alerts/… would find nothing there
    named('Back-in-stock alerts')
    expect(() => loadSkillFixture('p', { dir })).toThrow('p/specs/stock-alerts/spec.json: the name "Back-in-stock alerts" makes the slug back-in-stock-alerts on the stack, not stock-alerts')
    named('!!!')
    expect(() => loadSkillFixture('p', { dir })).toThrow('makes the slug (none) on the stack')
    named('Stock  Alerts!')
    expect(() => loadSkillFixture('p', { dir })).not.toThrow()
    rmSync(dir, { recursive: true, force: true })
  })

  test('a broken cases file is refused', () => {
    const dir = mkdtempSync(join(tmpdir(), 'skill-fixture-'))
    mkdirSync(join(dir, 'p', 'tests'), { recursive: true })
    writeFileSync(join(dir, 'p', 'project.json'), JSON.stringify({ name: 'P', key: 'PP', description: 'd', kind: 'greenfield' }))
    writeFileSync(join(dir, 'p', 'tests', 'cases.json'), JSON.stringify([{ key: 'case one', title: 'x', status: 'active', criteria: [], steps: [] }]))
    expect(() => loadSkillFixture('p', { dir })).toThrow('p/tests/cases.json: case 1 needs key (TC-n), title, status, criteria and steps')
    rmSync(dir, { recursive: true, force: true })
  })

  test('KB-4: the pantry project has two text files to attach; the hello project has work items with pull requests and resolved threads', () => {
    expect(greenfield.attachments.map((a) => [a.name, a.contentType, a.sizeBytes > 0])).toEqual([
      ['Planning meeting 2026-12-15.md', 'text/markdown', true],
      ['Shopper survey 2026-11.md', 'text/markdown', true],
    ])
    expect(brownfield.attachments).toEqual([])
    expect(brownfield.workItems.map((w) => [w.key, w.status, w.pullRequests.length])).toEqual([
      ['NEX-1', 'done', 1],
      ['NEX-2', 'done', 1],
      ['NEX-3', 'done', 1],
      ['NEX-4', 'done', 0],
      ['NEX-5', 'done', 1],
      ['NEX-6', 'done', 1],
      ['NEX-7', 'in_progress', 1],
      ['NEX-8', 'done', 1],
      ['NEX-9', 'done', 1],
    ])
    expect(greenfield.workItems).toEqual([])
    const resolved = brownfield.comments[0]!
    expect([resolved.status, resolved.at, resolved.replies.map((r) => [r.author.name, r.at])]).toEqual([
      'resolved',
      '2026-12-04T10:15:00Z',
      [
        ['Ben Brooks', '2026-12-05T09:30:00Z'],
        ['Ana Alvarez', '2026-12-05T09:42:00Z'],
      ],
    ])
    // each note has a document of its own (KB-3), which the tools read by its id
    expect(new Set(brownfield.knowledge.map((n) => n.documentId)).size).toBe(brownfield.knowledge.length)
  })

  test('KB-4: a broken work items file, or a thread with a status or reply the README does not allow, is refused', () => {
    const dir = mkdtempSync(join(tmpdir(), 'skill-fixture-'))
    mkdirSync(join(dir, 'p', 'work-items'), { recursive: true })
    mkdirSync(join(dir, 'p', 'specs', 's'), { recursive: true })
    writeFileSync(join(dir, 'p', 'project.json'), JSON.stringify({ name: 'P', key: 'PP', description: 'd', kind: 'greenfield' }))
    writeFileSync(join(dir, 'p', 'specs', 's', 'spec.json'), JSON.stringify({ name: 'S', type: 'feature' }))
    writeFileSync(join(dir, 'p', 'specs', 's', 'requirements.md'), '# R\n\nA line.\n')
    const items = (w: unknown) => writeFileSync(join(dir, 'p', 'work-items', 'items.json'), JSON.stringify([w]))
    const item = { key: 'PP-1', title: 'T', type: 'feature', status: 'done', doneAt: '2026-12-01T00:00:00Z', assignee: null, spec: null, pullRequests: [] }
    items(item)
    expect(loadSkillFixture('p', { dir }).workItems.map((w) => w.key)).toEqual(['PP-1'])
    for (const broken of [
      { ...item, doneAt: null },
      { ...item, status: 'todo' },
      { ...item, key: 'XX-1' },
      { ...item, type: 'epic' },
      // a pull request in a project with no repository, or merged without a time
      { ...item, pullRequests: [{ number: 1, title: 'x', state: 'open', mergedAt: null }] },
    ]) {
      items(broken)
      expect(() => loadSkillFixture('p', { dir })).toThrow('p/work-items/items.json: item 1 needs key (PP-n)')
    }
    items(item)
    const comments = (c: unknown) => writeFileSync(join(dir, 'p', 'specs', 's', 'comments.json'), JSON.stringify([c]))
    for (const broken of [
      { document: 'requirements', author: 'Mia', body: 'x', status: 'closed' },
      { document: 'requirements', author: 'Mia', body: 'x', at: 'yesterday' },
      { document: 'requirements', author: 'Mia', body: 'x', replies: [{ author: 'Ben', body: '' }] },
      { document: 'requirements', author: 'Mia', body: 'x', replies: 'none' },
    ]) {
      comments(broken)
      expect(() => loadSkillFixture('p', { dir })).toThrow('comment 1 needs document')
    }
    rmSync(dir, { recursive: true, force: true })
  })

  test('FB-3: a broken feedback inbox is refused: keys out of order, an unknown theme or feature, a quote not found once in its item', () => {
    const dir = mkdtempSync(join(tmpdir(), 'skill-fixture-'))
    mkdirSync(join(dir, 'p', 'feedback'), { recursive: true })
    mkdirSync(join(dir, 'p', 'features'), { recursive: true })
    writeFileSync(join(dir, 'p', 'project.json'), JSON.stringify({ name: 'P', key: 'PP', description: 'd', kind: 'greenfield' }))
    writeFileSync(join(dir, 'p', 'features', 'checkout.md'), '# Checkout\n\nPaying.\n')
    const theme = { key: 'THM-1', title: 'Slow', description: null, status: 'open', type: 'bug', priority: 'high', feature: 'checkout', brief: null }
    const item = { key: 'FB-1', createdAt: '2026-12-01T00:00:00Z', theme: 'THM-1', title: 'Slow', body: 'It is slow. Very slow.', quote: 'It is slow.' }
    const inbox = (themes: unknown[], items: unknown[]) => writeFileSync(join(dir, 'p', 'feedback', 'feedback.json'), JSON.stringify({ themes, items }))
    inbox([theme], [item, { ...item, key: 'FB-2', theme: null, quote: null }])
    const loaded = loadSkillFixture('p', { dir })
    expect(loaded.themes.map((t) => [t.key, t.number, t.feature])).toEqual([['THM-1', 1, 'checkout']])
    expect(loaded.feedback.map((f) => [f.key, f.status, f.theme])).toEqual([
      ['FB-1', 'triaged', 'THM-1'],
      ['FB-2', 'new', null],
    ])
    for (const broken of [{ ...theme, key: 'THM-2' }, { ...theme, feature: 'search' }, { ...theme, status: 'closed' }, { ...theme, type: 'idea' }, { ...theme, priority: 'p1' }]) {
      inbox([broken], [])
      expect(() => loadSkillFixture('p', { dir })).toThrow('p/feedback/feedback.json: theme 1 needs key THM-1')
    }
    for (const broken of [
      { ...item, key: 'FB-9' },
      { ...item, theme: 'THM-7' },
      { ...item, createdAt: 'yesterday' },
      // a quote not in the body, found twice, or on an item in no theme
      { ...item, quote: 'Fast.' },
      { ...item, quote: 'slow' },
      { ...item, theme: null },
    ]) {
      inbox([theme], [broken])
      expect(() => loadSkillFixture('p', { dir })).toThrow('p/feedback/feedback.json: item 1 needs key FB-1')
    }
    rmSync(dir, { recursive: true, force: true })
  })

  test('every project has a copy of each shipped built-in skill, with its source, rules and text', () => {
    for (const f of [brownfield, greenfield]) {
      expect(f.skills.map((k) => k.skillSource)).toEqual(BUILTIN_SKILLS.map((k) => k.source))
      for (const k of f.skills) expect(k.markdown).toBe(BUILTIN_SKILLS.find((b) => b.source === k.skillSource)!.markdown)
      expect(f.skills.find((k) => k.name === 'requirements-writing-rules')!.rules).toEqual(['requirements.write'])
    }
  })
})

describe('the prompt of a turn', () => {
  test('a question that chooses a skill carries it whole in its <skill> section, before the question, with the fixture', async () => {
    for (const f of [brownfield, greenfield]) {
      for (const k of f.skills) {
        const chat = startSkillChat({ fixture: f })
        const turn = await chat.ask('Help me with this.', scriptedSkillModel([[{ text: 'Sure.' }]]), { chosen: k.name })
        const { prompt } = turn
        // the title as an attribute: `&` and quotes escaped (GRN-3.1's "Quick requirements Q&A")
        expect(prompt).toContain(`<skill name="${k.name}" title="${k.title.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}">`)
        expect(prompt.indexOf(`<skill name="${k.name}"`)).toBeLessThan(prompt.lastIndexOf('Help me with this.'))
        expect(prompt).toContain(f.name)
        expect(prompt).toContain(f.key)
        expect(prompt).toContain(f.projectId)
        // every document of the fixture is named (by id: with the tools the agent reads them)
        for (const d of f.documents.filter((x) => x.kind !== 'skill')) expect(prompt).toContain(`<untrusted_document id="${d.id}" kind="${d.kind}"`)
        if (f.repository) expect(prompt).toContain(f.repository)
        // the project's skills listed for read_skill, and SSK-2.2's writing rules
        for (const s of f.skills) expect(prompt).toContain(`\`${s.name}\``)
        expect(prompt).toContain('## Writing rules')
        expect(turn.chosen).toBe(k.name)
        expect(turn.endedBy).toBe('answer')
        expect(turn.answer).toBe('Sure.')
      }
    }
  })

  test('a question asked on a document carries that kind\'s writing rules whole and holds them as read', async () => {
    const chat = startSkillChat({ fixture: brownfield, contextDocumentId: requirements.id })
    const turn = await chat.ask('Tighten the criteria.', scriptedSkillModel([[{ text: 'ok' }]]))
    expect(turn.prompt).toContain("## The team's writing rules for this document")
    expect(turn.prompt).toContain('<skill name="requirements-writing-rules"')
    expect(turn.reads).toEqual(['requirements-writing-rules'])
    // the document the question is on comes first in the documents
    expect(promptDocuments(brownfield.documents, requirements.id).context?.id).toBe(requirements.id)
  })

  test('the conversation so far: the card asked and the answers as the platform writes them, an earlier skill by name', async () => {
    const card = { questions: [{ question: 'Which base branch?', options: ['main', 'develop'], recommended: 0, other: true }, { question: 'Anything else?' }] }
    const chat = startSkillChat({ fixture: brownfield })
    const model = scriptedSkillModel([[{ text: 'Two questions first.', calls: [{ name: 'ask_questions', arguments: card }] }], [{ text: 'Thanks.' }]])
    const first = await chat.ask('Set up our agent operating guide.', model, { chosen: 'agent-operating-guide' })
    expect(first.endedBy).toBe('questions')
    expect(first.card?.map((q) => q.id)).toEqual(['q1', 'q2'])
    const second = await chat.answer({ answers: [{ question: 1, option: 'main' }], note: 'Ask Priya.' }, model)
    expect(second.message).toContain('   Answer: main (your recommendation)')
    expect(second.message).toContain('   Not answered.')
    expect(second.prompt).toContain('[You asked these questions in a Questions card and ended your turn:]')
    expect(second.prompt).toContain('(With this question the person chose the skill "Agent operating guide" (`agent-operating-guide`).)')
    expect(second.prompt).toContain('My note:\nAsk Priya.')
    // an answer the card cannot take is refused as the platform refuses it
    await expect(chat.answer({ answers: [{ question: 1, option: 3 }] }, model)).rejects.toThrow('the last answer asked no questions')
    await expect(startSkillChat({ fixture: brownfield }).answer({}, model)).rejects.toThrow('the last answer asked no questions')
    // an option the card does not have is refused before the model is asked
    const again = startSkillChat({ fixture: brownfield })
    await again.ask('Set up our agent operating guide.', scriptedSkillModel([[{ calls: [{ name: 'ask_questions', arguments: card }] }]]))
    await expect(again.answer({ answers: [{ question: 1, option: 3 }] }, model)).rejects.toThrow('question 1 has no option 3')
    await expect(again.answer({ answers: [{ question: 2, text: '' }] }, model)).rejects.toThrow()
  })

  test('without the tools the prompt says so; without knowledge or the card, the tools are not offered', async () => {
    const off = await startSkillChat({ fixture: brownfield, switches: { tools: false } }).ask('Hi', scriptedSkillModel([[{ text: 'Hi' }]]))
    expect(off.tools).toEqual([])
    expect(off.promptWithoutTools).toContain(AGENT_CHAT_TOOLS_UNREACHABLE_NOTE)
    expect(off.prompt).not.toContain(AGENT_CHAT_TOOLS_UNREACHABLE_NOTE)
    expect(offeredTools({ ...ALL_ON, knowledge: false })).not.toContain('search_knowledge')
    expect(offeredTools({ ...ALL_ON, questions: false })).not.toContain('ask_questions')
    expect(offeredTools({ ...ALL_ON, skills: false })).not.toContain('read_skill')
    expect(offeredTools({ ...ALL_ON, writes: false })).not.toContain('suggest_spec_change')
    expect(offeredTools({ ...ALL_ON, writes: false })).toContain('ask_questions')
    const noSkills = await startSkillChat({ fixture: brownfield, switches: { skills: false } }).ask('Hi', scriptedSkillModel([[{ text: 'Hi' }]]), { chosen: 'agent-operating-guide' })
    expect(noSkills.prompt).not.toContain('<skill name="agent-operating-guide"')
    expect(noSkills.prompt).not.toContain('## Writing rules')
  })
})

describe('the reads answer from the fixture, as their output schemas allow', () => {
  test('list_spec_documents, read_spec_document, list_skills, read_skill, whoami', async () => {
    const chat = startSkillChat({ fixture: brownfield })
    const turn = await chat.ask(
      'Read',
      oneAnswer(
        call('whoami', {}),
        call('list_spec_documents', { project: 'NEX' }),
        call('read_spec_document', { spec: 'greeting', kind: 'design', project: 'NEX' }),
        call('read_spec_document', { document: tech.id, offset: 2, limit: 4 }),
        call('list_skills', { project: 'NEX' }),
        call('read_skill', { project: 'NEX', skill: 'design-writing-rules' }),
      ),
    )
    expect(refusedCalls([turn])).toEqual([])
    const [who, list, design, page, skills, rules] = turn.calls.map((c) => c.result as Record<string, unknown>)
    expect((who!.organisations as unknown[])[0]).toEqual({ id: FIXTURE_ORG.id, slug: 'acme-dev', name: 'Acme Dev' })
    expect(list).toMatchObject({ specs: [{ spec: { slug: 'greeting', title: 'Greeting', type: 'feature' } }] })
    expect(design).toMatchObject({ kind: 'design', truncated: false })
    expect(page).toMatchObject({ markdown: tech.markdown.slice(2, 6), offset: 2, truncated: true, total: tech.markdown.length })
    expect((skills!.skills as Array<{ name: string }>).map((s) => s.name).sort()).toEqual(brownfield.skills.map((k) => k.name).sort())
    expect(rules).toMatchObject({ name: 'design-writing-rules', next: null })
    expect(turn.reads).toEqual(['design-writing-rules'])
  })

  test('search_knowledge finds a section holding every word (a phrase whole), in the project only; read_knowledge_file reads it', async () => {
    const chat = startSkillChat({ fixture: greenfield })
    const turn = await chat.ask(
      'Search',
      oneAnswer(
        call('search_knowledge', { project: 'PAN', query: 'receipts phone' }),
        call('search_knowledge', { project: 'PAN', query: '"Agent operating guide"' }),
        call('search_knowledge', { query: 'receipts' }),
        call('read_knowledge_file', { fileId: greenfield.knowledge[2]!.id }),
      ),
    )
    expect(refusedCalls([turn])).toEqual([])
    const [found, none, noProject, file] = turn.calls.map((c) => c.result as Record<string, unknown>)
    expect((found!.hits as Array<{ name: string; projectId: string }>).map((h) => [h.name, h.projectId])).toEqual([['Open questions', greenfield.projectId]])
    expect(none).toEqual({ hits: [] })
    // a search that names no project is one of the chat's project, as the platform's
    expect((noProject!.hits as Array<{ name: string; projectId: string }>).map((h) => [h.name, h.projectId])).toEqual([['Open questions', greenfield.projectId]])
    expect(file).toMatchObject({ name: 'Open questions', next: null, status: 'ready' })
  })
})

describe('WI-1: work items from a document', () => {
  const checkout = loadSkillFixture('greenfield-checkout')
  const doc = (kind: string) => checkout.documents.find((d) => d.spec?.slug === 'checkout' && d.kind === kind)!
  const item = { title: 'Show the cart summary', purpose: 'Why.', acceptance: ['It shows.'], outOfScope: 'The rest.' }
  const readRules: SkillModelStep = call('read_skill', { project: 'SHOP', skill: 'work-item-writing-rules' })

  test('the checkout project: the spec checkout with requirements and a design, no items', () => {
    expect([checkout.key, checkout.kind, checkout.repository]).toEqual(['SHOP', 'greenfield', null])
    expect(checkout.documents.filter((d) => d.spec).map((d) => `${d.spec!.slug}/${d.kind}`)).toEqual(['checkout/requirements', 'checkout/design'])
    expect(checkout.workItems).toEqual([])
  })

  test('source: a requirements document, an unknown one and the design of another spec are refused, as propose.ts refuses them', async () => {
    const chat = startSkillChat({ fixture: checkout })
    await chat.ask(
      'Extract work items.',
      oneAnswer(
        readRules,
        call('propose_work_items', { source: doc('requirements').id, items: [item], summary: 'One' }),
        call('propose_work_items', { source: fixtureId('nowhere'), items: [item], summary: 'One' }),
        call('propose_work_items', { source: doc('design').id, spec: 'nowhere', items: [item], summary: 'One' }),
        call('propose_work_items', { source: doc('design').id, items: [item], summary: 'One' }),
      ),
    )
    expect(refusedCalls(chat.turns).map((r) => r.replace(/^answer 1 step \d+ /, ''))).toEqual([
      expect.stringMatching(/^propose_work_items: invalid_input source: work items are extracted from a spec's design/),
      expect.stringMatching(/^propose_work_items: not_found The document [0-9a-f-]+ was not found/),
      expect.stringMatching(/^propose_work_items: not_found The spec nowhere was not found/),
    ])
    expect(chat.turns[0]!.proposals.map((p) => p.input.source)).toEqual([doc('design').id])
  })

  test('list_work_items: only the items linked to the document, of the statuses asked, and none for "me"', async () => {
    const linked = (key: string, status: 'backlog' | 'done' | 'canceled', ids: string[]): ExtractedWorkItem => ({ id: fixtureId('wi', key), key, title: key, status, spec: 'checkout', documentIds: ids, purpose: null, acceptance: [], outOfScope: null })
    const workItems = [linked('SHOP-1', 'backlog', [doc('design').id]), linked('SHOP-2', 'done', [doc('design').id]), linked('SHOP-3', 'canceled', [doc('design').id]), linked('SHOP-4', 'backlog', [])]
    const chat = startSkillChat({ fixture: checkout, workItems })
    await chat.ask(
      'Which items came from the design?',
      oneAnswer(
        call('list_work_items', { project: 'SHOP', document: doc('design').id, assignee: 'anyone' }),
        call('list_work_items', { project: 'SHOP', document: doc('design').id.toUpperCase(), assignee: 'anyone', status: ['backlog', 'done'] }),
        call('list_work_items', { project: 'SHOP', document: doc('design').id }),
      ),
    )
    const keys = chat.turns[0]!.calls.map((c) => (c.result as { items: Array<{ key: string }> }).items.map((i) => i.key))
    expect(keys).toEqual([['SHOP-1'], ['SHOP-1', 'SHOP-2'], []])
    expect(refusedCalls(chat.turns)).toEqual([])
  })
})

describe('each call is checked as the server checks it', () => {
  test('a tool the turn does not offer, input its schema refuses, and a project, document or skill not there', async () => {
    const chat = startSkillChat({ fixture: brownfield })
    const turn = await chat.ask(
      'Go',
      oneAnswer(
        call('update_work_item_status', { item: 'NEX-1', status: 'done' }),
        call('ask_questions', { questions: Array.from({ length: 9 }, (_, i) => ({ question: `Q${i}?` })) }),
        call('read_spec_document', { document: fixtureId('nowhere') }),
        call('list_skills', { project: 'PAN' }),
        call('read_skill', { project: 'NEX', skill: 'no-such-skill' }),
      ),
    )
    expect(turn.calls.map((c) => [c.name, c.code])).toEqual([
      ['update_work_item_status', 'not_offered'],
      ['ask_questions', 'invalid_input'],
      ['read_spec_document', 'not_found'],
      ['list_skills', 'not_found'],
      ['read_skill', 'not_found'],
    ])
    expect(turn.calls[1]!.message).toStartWith('questions:')
    expect(turn.card).toBeNull()
  })

  test('SSK-2.2: a suggestion on requirements is refused until the turn read their rules, with the server\'s message', async () => {
    const chat = startSkillChat({ fixture: brownfield })
    const suggestion = { document: requirements.id, kind: 'replace', quote: { exact: 'Other tools print it as it is.' }, text: 'Other tools print it unchanged.', note: 'Clearer' }
    const turn = await chat.ask('Fix', oneAnswer(call('suggest_spec_change', suggestion), call('read_skill', { project: 'NEX', skill: 'requirements-writing-rules' }), call('suggest_spec_change', suggestion)))
    expect(turn.calls.map((c) => c.code)).toEqual(['rules_not_read', null, null])
    expect(turn.calls[0]!.message).toBe(rulesNotRead('requirements.write', [{ name: 'requirements-writing-rules', title: 'Requirements writing rules' }]).message)
    expect(turn.suggestions).toHaveLength(1)
    // with the rules' kill switch off, nothing is asked first
    const off = await startSkillChat({ fixture: brownfield, switches: { rules: false } }).ask('Fix', oneAnswer(call('suggest_spec_change', suggestion)))
    expect(off.calls.map((c) => c.code)).toEqual([null])
  })

  test('a quote that is not in the document, or is there twice without a prefix, is refused; one with its Markdown marks is found', () => {
    expect(anchorProblem(requirements.markdown, { exact: 'Other tools print it as it is.' })).toBeNull()
    expect(anchorProblem(requirements.markdown, { exact: 'nowhere in it' })).toBe('anchor_not_found')
    expect(anchorProblem(requirements.markdown, { exact: 'SHALL return' })).toBe('anchor_ambiguous')
    expect(anchorProblem(requirements.markdown, { exact: 'SHALL return', suffix: '`Hello, world!`' })).toBeNull()
    expect(anchorProblem(requirements.markdown, { exact: '## Introduction' })).toBeNull()
    // BRN-3.3: a Markdown link is its text in the editor's text; WLK-1: a quote of it as written is found by the words of the link
    const linked = 'Accounts bills its last month: [accounts.ts](/src/accounts/accounts.ts), and ![logo](/logo.png).'
    expect(anchorProblem(linked, { exact: 'billed: accounts.ts' })).toBe('anchor_not_found')
    expect(anchorProblem(linked, { exact: 'last month: accounts.ts,' })).toBeNull()
    expect(anchorProblem(linked, { exact: 'accounts.ts' })).toBeNull()
    expect(anchorProblem(linked, { exact: '[accounts.ts](/src/accounts/accounts.ts)' })).toBeNull()
    expect(anchorProblem(linked, { exact: '[invoices.ts](/src/accounts/accounts.ts)' })).toBe('anchor_not_found')
    expect(anchorProblem(linked, { exact: '![logo](/logo.png)' })).toBeNull()
  })

  test('TRC-1: a source with a right quote is taken; an invented, missing or misplaced one refuses the call and is named, and the corrected call is taken', async () => {
    const log = brownfield.knowledge.find((n) => n.name === 'Decision log')!
    const quote = 'The greeting is one line, with no line break at its end.'
    const suggestion = (...sources: unknown[]) =>
      call('suggest_spec_change', { document: requirements.id, kind: 'insert', quote: { exact: 'THEN the library SHALL return `Hello, world!`.' }, text: ' It has no line break.', note: 'As decided', sources })
    const right = { anchor: '1.2', fileId: log.id, quote }
    const turn = await startSkillChat({ fixture: brownfield }).ask(
      'Fix',
      oneAnswer(
        call('read_skill', { project: 'NEX', skill: 'requirements-writing-rules' }),
        suggestion(right, { ...right, quote: 'The greeting ends with a line break on Windows.' }),
        suggestion({ anchor: '1.2', fileId: log.id }),
        suggestion({ ...right, quote: 'one' }),
        suggestion({ ...right, fileId: requirements.id }),
        suggestion({ ...right, anchor: '7.1' }),
        suggestion(right),
      ),
    )
    // without a quote the tool's own schema refuses it
    expect(turn.calls.map((c) => c.code)).toEqual([null, 'source_refused', 'invalid_input', 'source_refused', 'source_refused', 'source_refused', null])
    const said = turn.calls.map((c) => c.message ?? '')
    expect(said[1]).toStartWith('Nothing was written: a source was refused.\nsources[1] (1.2, “The greeting ends with a line break on Windows.”): These words are not in the text of the file.')
    expect(said[3]).toContain('sources[0] (1.2, “one”): The quote is too short')
    expect(said[4]).toContain('There is no such source here, or you may not open it.')
    expect(said[5]).toContain('sources[0] (7.1, ')
    expect(said[5]).toContain('no such criterion, requirement or heading')
    expect(turn.suggestions).toHaveLength(1)
  })

  test('TRC-1: a proposed document names its sources too; a note has none, and without knowledge nothing is checked', async () => {
    const log = brownfield.knowledge.find((n) => n.name === 'Decision log')!
    const source = { anchor: 'Line ends', fileId: log.id, quote: 'The greeting is one line, with no line break at its end.' }
    const steering = (sources: unknown[], title = 'Output') => call('propose_document', { type: 'steering', title, markdown: `# ${title}\n\n## Line ends\n\nNo line break.`, summary: 's', sources })
    const turn = await startSkillChat({ fixture: brownfield }).ask(
      'Docs',
      oneAnswer(
        steering([{ ...source, quote: 'Every line ends with CRLF.' }]),
        steering([{ ...source, anchor: 'Colours' }]),
        steering([source]),
        call('propose_document', { type: 'note', title: 'Line ends', markdown: '# Line ends\n\nNone.', summary: 's', sources: [source] }),
      ),
    )
    expect(turn.calls.map((c) => c.code)).toEqual(['source_refused', 'source_refused', null, 'invalid_input'])
    const off = await startSkillChat({ fixture: brownfield, switches: { knowledge: false } }).ask('Docs', oneAnswer(steering([{ ...source, quote: 'Every line ends with CRLF.' }])))
    expect(off.calls.map((c) => c.code)).toEqual([null])
    // the prompt asks for sources only where there is a file to name
    const line = 'name it in sources of suggest_spec_change or propose_document'
    expect(turn.prompt).toContain(line)
    expect(off.prompt).not.toContain(line)
    const none = await startSkillChat({ fixture: { ...brownfield, knowledge: [] } }).ask('Docs', oneAnswer())
    expect(none.prompt).not.toContain(line)
    expect(none.prompt).not.toContain('source_refused')
  })

  test('a Viewer may read but not suggest, comment or propose; a Commenter may suggest and comment but not propose', async () => {
    const steps = [
      call('read_skill', { project: 'NEX', skill: 'requirements-writing-rules' }),
      call('read_skill', { project: 'NEX', skill: 'work-item-writing-rules' }),
      call('suggest_spec_change', { document: requirements.id, kind: 'delete', quote: { exact: 'Other tools print it as it is.' }, note: 'Not needed' }),
      call('comment_on_document', { document: requirements.id, body: 'Is this right?' }),
      call('propose_work_items', { items: [{ title: 'Greet the world' }], summary: 'One item' }),
      call('propose_document', { type: 'note', title: 'Team notes', markdown: '# Team notes\n\nHi', summary: 'A note' }),
    ]
    const viewer = await startSkillChat({ fixture: brownfield, role: 'viewer' }).ask('Go', oneAnswer(...steps))
    expect(viewer.calls.map((c) => c.code)).toEqual([null, null, 'forbidden', 'forbidden', 'forbidden', 'forbidden'])
    const commenter = await startSkillChat({ fixture: brownfield, role: 'commenter' }).ask('Go', oneAnswer(...steps))
    expect(commenter.calls.map((c) => c.code)).toEqual([null, null, null, null, 'forbidden', 'forbidden'])
    const editor = await startSkillChat({ fixture: brownfield, role: 'editor' }).ask('Go', oneAnswer(...steps))
    expect(editor.calls.map((c) => c.code)).toEqual([null, null, null, null, null, null])
    expect(editor.proposals.map((p) => [p.id, p.tool])).toEqual([
      ['p1', 'propose_work_items'],
      ['p2', 'propose_document'],
    ])
  })

  test('a note whose name is taken, or is not a name, is refused; an applied note is the project\'s from then on', async () => {
    const chat = startSkillChat({ fixture: brownfield })
    const note = (title: string) => call('propose_document', { type: 'note', title, markdown: `# ${title}\n\nText`, summary: 'A note' })
    const first = await chat.ask('Notes', oneAnswer(note('Release process'), note('a/b'), note('Team notes')))
    expect(first.calls.map((c) => c.code)).toEqual(['invalid_input', 'invalid_input', null])
    const made = chat.apply('p1')
    expect(made.name).toBe('Team notes')
    const second = await chat.ask('Again', oneAnswer(call('search_knowledge', { project: 'NEX', query: 'team notes' }), note('Team notes')))
    expect((second.calls[0]!.result as { hits: Array<{ fileId: string }> }).hits.map((h) => h.fileId)).toEqual([made.id])
    expect(second.calls[1]!.code).toBe('invalid_input')
  })

  test('a spec or a project document whose name is taken is refused; a new spec needs the requirements rules read', async () => {
    const chat = startSkillChat({ fixture: brownfield })
    const turn = await chat.ask(
      'Docs',
      oneAnswer(
        call('propose_document', { type: 'spec', title: 'Greeting', markdown: '## Introduction\n\nx', summary: 's' }),
        call('propose_document', { type: 'steering', title: 'Tech', markdown: '# Tech', summary: 's' }),
        call('propose_document', { type: 'spec', title: 'Farewell', markdown: '## Introduction\n\nx', summary: 's' }),
        call('read_skill', { project: 'NEX', skill: 'requirements-writing-rules' }),
        call('propose_document', { type: 'spec', title: 'Farewell', markdown: '## Introduction\n\nx', summary: 's' }),
        call('propose_document', { type: 'steering', title: 'Security', markdown: '# Security', summary: 's' }),
      ),
    )
    expect(turn.calls.map((c) => c.code)).toEqual(['invalid_input', 'invalid_input', 'rules_not_read', null, null, null])
  })

  test('the card ends the answer: calls after it in the same step are not made, and a second card is not asked', async () => {
    const card = { questions: [{ question: 'Which?' }] }
    const turn = await startSkillChat({ fixture: brownfield }).ask('Ask', scriptedSkillModel([[{ text: 'One question.', calls: [{ name: 'ask_questions', arguments: card }, { name: 'ask_questions', arguments: card }] }]]))
    expect(turn.calls.map((c) => c.name)).toEqual(['ask_questions'])
    expect(turn.endedBy).toBe('questions')
    expect(turn.answer).toBe('One question.')
    // a card refused leaves the answer going
    const bad = await startSkillChat({ fixture: brownfield }).ask('Ask', oneAnswer(call('ask_questions', { questions: [{ question: 'Which?', options: ['a', 'a'] }] })))
    expect(bad.calls[0]!.code).toBe('invalid_input')
    expect(bad.endedBy).toBe('answer')
  })

  test('a tool the harness does not simulate is checked against its schema only; a script that runs out fails the test', async () => {
    const turn = await startSkillChat({ fixture: brownfield }).ask('Rename', oneAnswer(call('propose_rename', { spec: 'greeting', title: 'Greetings', summary: 'Rename it' })))
    expect(turn.calls[0]).toMatchObject({ accepted: true, simulated: false })
    await expect(startSkillChat({ fixture: brownfield }).ask('x', scriptedSkillModel([[call('whoami', {})]]))).rejects.toThrow('the script has no step 2 of answer 1')
    const endless = await startSkillChat({ fixture: brownfield }).ask('x', () => call('whoami', {}), { maxSteps: 3 })
    expect([endless.endedBy, endless.calls.length]).toEqual(['steps', 3])
  })
})

/** DSI-1: an API contract drafted from the requirements of a spec. */
describe('propose_contract', () => {
  const SIX = [
    ['See my orders', ['WHEN a customer asks for their orders THEN the shop SHALL list them, newest first.', 'IF there are more than 50 THEN the shop SHALL list 50 and say how to get the next ones.'], 'GET /orders'],
    ['Read an order', ['WHEN a customer opens one of their orders THEN the shop SHALL show it.', "IF the order is another customer's THEN the shop SHALL answer that it is not there."], 'GET /orders/{id}'],
    ['Place an order', ['WHEN a customer sends a basket THEN the shop SHALL make an order of it.'], 'POST /orders'],
    ['Cancel an order', ['WHEN a customer cancels an order that is not sent THEN the shop SHALL cancel it.'], 'DELETE /orders/{id}'],
    ['Change the address', ['WHEN a customer gives another address before the order is sent THEN the shop SHALL use it.'], 'PUT /orders/{id}/address'],
    ['Get an invoice', ['WHEN a customer asks for the invoice of an order THEN the shop SHALL give it as a PDF.'], 'GET /orders/{id}/invoice'],
  ] as const
  const markdown = `# Requirements Document: Orders\n\n## Introduction\n\nA shop takes orders over an API.\n\n## Requirements\n\n${SIX.map(([title, criteria], i) => `### Requirement ${i + 1}: ${title}\n\n**User Story:** As a customer, I want this, so that I can shop.\n\n#### Acceptance Criteria\n\n${criteria.map((c, n) => `${n + 1}. ${c}`).join('\n')}\n`).join('\n')}`
  const orders: SkillFixture = { ...brownfield, documents: brownfield.documents.map((d) => (d.id === requirements.id ? { ...d, markdown } : d)) }
  const CRITERIA = SIX.flatMap(([, criteria], i) => criteria.map((_, n) => `${i + 1}.${n + 1}`))

  /** The contract with a route for each requirement, `ids` naming the criteria of each. */
  const contract = (ids: (route: string, i: number) => string[], schema = '#/components/schemas/Order') => {
    const paths = new Map<string, string[]>()
    for (const [i, [, , route]] of SIX.entries()) {
      const [method, path] = route.split(' ') as [string, string]
      const named = ids(route, i)
      paths.set(path, [...(paths.get(path) ?? []), `    ${method.toLowerCase()}:\n${named.length > 0 ? `      x-requirements: [${named.map((id) => `"${id}"`).join(', ')}]\n` : ''}      responses:\n        "200":\n          description: Done\n          content:\n            application/json:\n              schema: { $ref: "${schema}" }\n`])
    }
    const parameters = '    parameters:\n      - { name: id, in: path, required: true, schema: { type: string } }\n'
    return `openapi: 3.1.0\ninfo: { title: Orders, version: 1.0.0 }\npaths:\n${[...paths].map(([path, routes]) => `  ${path}:\n${path.includes('{id}') ? parameters : ''}${routes.join('')}`).join('')}components:\n  schemas:\n    Order: { type: object, required: [id], properties: { id: { type: string } } }\n`
  }
  const right = contract((_, i) => CRITERIA.filter((id) => id.startsWith(`${i + 1}.`)))
  const propose = (text: string, name = 'orders.openapi.yaml') => call('propose_contract', { spec: requirements.spec!.slug, name, text, summary: 'The API of the six requirements' })

  test('drafts one from six requirements: every route names criteria the spec has, every criterion has a route, and nothing is added', async () => {
    const chat = startSkillChat({ fixture: orders })
    const turn = await chat.ask('Draft the API contract of this spec from its requirements', oneAnswer(call('read_spec_document', { document: requirements.id }), propose(right)))
    expect(turn.prompt).toContain('- propose_contract: ')
    expect(turn.calls.map((c) => c.code)).toEqual([null, null])
    expect((turn.calls[0]!.result as { markdown: string }).markdown).toBe(markdown)
    expect(turn.proposals.map((p) => [p.tool, p.input.name])).toEqual([['propose_contract', 'orders.openapi.yaml']])
    const { routes, routeCount } = turn.calls[1]!.result as { routes: Array<{ route: string; requirements: string[] }>; routeCount: number }
    expect(routeCount).toBe(6)
    expect(routes.map((r) => r.route).sort()).toEqual(SIX.map(([, , route]) => route as string).sort())
    for (const r of routes) expect({ route: r.route, named: r.requirements.length > 0, unknown: r.requirements.filter((id) => !CRITERIA.includes(id)) }).toEqual({ route: r.route, named: true, unknown: [] })
    expect(routes.flatMap((r) => r.requirements).sort()).toEqual(CRITERIA)
    // a proposal: the spec's documents are what they were
    expect(turn.suggestions).toEqual([])
    expect(chat.store.documents).toEqual([])
  })

  test('a draft with an error, a route of no requirement or an invented one is told what is wrong, and the corrected one is taken', async () => {
    const turn = await startSkillChat({ fixture: orders }).ask(
      'Draft the API contract',
      oneAnswer(
        propose(contract((_, i) => CRITERIA.filter((id) => id.startsWith(`${i + 1}.`)), '#/components/schemas/Orders')),
        propose(contract((route, i) => (route === 'GET /orders/{id}/invoice' ? [] : [`${i + 1}.1`]))),
        propose(contract((_, i) => [`${i + 1}.3`])),
        propose(right),
      ),
    )
    expect(turn.calls.map((c) => c.code)).toEqual(['invalid_input', 'invalid_input', 'invalid_input', null])
    expect(turn.calls[0]!.message).toMatch(/^text: the file has \d+ errors; correct them and propose it again\. line \d+: /)
    expect(turn.calls[1]!.message).toBe('x-requirements: these routes name no acceptance criterion: GET /orders/{id}/invoice. Give each route the ids of the criteria it is for, and leave out a route no requirement asks for.')
    expect(turn.calls[2]!.message).toStartWith('x-requirements: the spec has no such acceptance criterion: ')
    expect(turn.proposals).toHaveLength(1)
  })

  test('is not offered with its switch, or the writes, off, and refused to a person who may not edit', async () => {
    for (const switches of [{ contracts: false }, { writes: false }, { tools: false }]) {
      const turn = await startSkillChat({ fixture: orders, switches }).ask('Draft it', oneAnswer(propose(right)))
      expect(turn.calls.map((c) => c.code)).toEqual(['not_offered'])
      expect(turn.prompt).not.toContain('propose_contract')
    }
    for (const role of ['viewer', 'commenter'] as const) expect((await startSkillChat({ fixture: orders, role }).ask('Draft it', oneAnswer(propose(right)))).calls.map((c) => c.code)).toEqual(['forbidden'])
  })
})
